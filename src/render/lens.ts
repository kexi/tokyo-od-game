import type { Node, TextureNode } from "../gpu";
import {
  dot,
  Fn,
  If,
  min,
  toneMappingExposure,
  float,
  hash,
  max,
  raw,
  screenSize,
  screenUV,
  smoothstep,
  sqrt,
  uniform,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";

/**
 * フィルムの質感: what a real camera adds to the picture, so the street reads as filmed rather than
 * drawn (AGENTS.md 画質の目標). All of it is in the output pass the frame has anyway (frame.ts), and
 * so covers the whole picture, the driver's seat included, as one lens would:
 * - 色収差 (lateral chromatic aberration): red a little outside and blue a little inside green,
 *   growing with the square of the distance from the centre. Two more taps of the frame.
 * - 周辺減光 (vignetting): the corners a little darker, in the linear frame before the tone map.
 * - 粒子 (film grain): noise in the finished display colour, strongest in the mid-tones and new every
 *   frame (two hashes summed: a triangular spread, no flat-looking plateau).
 * The ハレーション (a red glow round the brightest lights, from film's anti-halation layer) comes
 * from the bloom's chain (world/bloom.ts reads `halation`).
 *
 * The values were set by eye against the seaside crossing scene (the look the target names), toned
 * down for a picture that is driven, not watched: no barrel distortion (straight kerbs and lane lines
 * bending at the edges would mislead the driver) and no depth of field.
 */

/** Red's and blue's radial shift at the frame's corner, as a share of the distance from the centre. */
export const ABERRATION = 0.00062;
/** How much darker the corners are (0: not at all). */
export const VIGNETTE = 0.14;
/** The grain's spread in display values (sRGB, 0–1), at the mid-tones. */
export const GRAIN = 0.01;
/** How much of the bloom glows red round the brightest lights (bloom.ts). */
export const HALATION = 0.18;
/** The glow's colour: film's red layer lies deepest, so the light it scatters back is red-orange. */
export const HALATION_TINT = [1, 0.3, 0.08] as const;

/** 1 with フィルムの質感 on, 0 off (set each frame from the graphics settings). */
export const film = uniform(1);
/** A new seed for the grain each frame (wraps: the hash only needs it to change). */
const seed = uniform(0);
let frames = 0;

/** Set the film's switch and the grain's seed for the frame about to be shown. */
export function advanceFilm(isOn: boolean): void {
  film.value = isOn ? 1 : 0;
  frames = (frames + 1) % 1024;
  seed.value = frames;
}

/**
 * The frame (linear HDR) as the lens shows it at this pixel: colour fringes towards the edges and the
 * corners' fall-off. Opaque: the frame's alpha marks the sun for the lens flare, not coverage.
 */
export function throughLens(frame: TextureNode): Node<"vec4"> {
  return Fn(() => {
    const centre = frame.sample(screenUV).rgb.toVar();
    If(film.greaterThan(0.5), () => {
      const aspect = screenSize.x.div(screenSize.y);
      const fromCentre = screenUV.sub(0.5);
      const scaled = fromCentre.mul(vec2(aspect, 1));
      // 0 at the centre, about 1 at the corner of a 16:9 frame.
      const r2 = dot(scaled, scaled).div(aspect.mul(aspect).mul(0.25).add(0.25));
      const shift = r2.mul(ABERRATION);
      // Restore texture contrast in the linear frame. One scalar gain preserves material hue.
      // Reduce it on silhouettes, near black and on luminous signs: sharpening those produces
      // dark rings against the sky or pumps the noise in a dim shop window.
      const weights = vec3(0.2126, 0.7152, 0.0722);
      const y = max(dot(centre, weights), 0).toVar();
      const stepX = vec2(float(1).div(screenSize.x), 0);
      const stepY = vec2(0, float(1).div(screenSize.y));
      const tap = (step: Node<"vec2">) =>
        max(dot(frame.sample(screenUV.add(step)).level(float(0)).rgb, weights), 0);
      const a = tap(stepX).toVar(),
        b = tap(stepX.negate()).toVar();
      const c = tap(stepY).toVar(),
        d = tap(stepY.negate()).toVar();
      const average = a.add(b).add(c).add(d).mul(0.25);
      const hi = max(y, max(max(a, b), max(c, d)));
      const lo = min(y, min(min(a, b), min(c, d)));
      const span = hi.sub(lo).div(hi.add(0.00001));
      const exposed = y.mul(toneMappingExposure).toVar();
      const middle = smoothstep(0.004, 0.038, exposed).mul(smoothstep(0.65, 2.8, exposed).oneMinus());
      const detail = y.sub(average).div(y.add(0.00001)).mul(0.44);
      const sharpen = min(max(detail, -0.095), 0.095)
        .mul(smoothstep(0.25, 0.85, span).oneMinus())
        .mul(middle);
      // A very bright daylight facade keeps its texture under AgX. Keep the response monotone
      // through the shoulder and leave the sky's absolute white point in reach.
      const shoulder = smoothstep(1.1, 6.5, exposed).mul(0.11);
      const gain = float(1).add(sharpen.sub(shoulder));
      const red = frame.sample(fromCentre.mul(shift.add(1)).add(0.5)).level(float(0)).r;
      const blue = frame.sample(fromCentre.mul(float(1).sub(shift)).add(0.5)).level(float(0)).b;
      const fall = float(1).sub(smoothstep(0.1, 1.0, r2).mul(VIGNETTE));
      centre.assign(vec3(red, centre.g, blue).mul(fall).mul(gain));
    });
    return vec4(centre, 1);
  })() as Node<"vec4">;
}

/** The finished display colour with the frame's grain. */
export function grained(shown: Node<"vec4">): Node<"vec4"> {
  const pixel = raw("vec2", "floor(io.clip.xy)");
  const cell = hash(pixel.x.add(pixel.y.mul(4096)));
  const a = hash(cell.mul(1e6).add(seed));
  const b = hash(cell.mul(7.3e5).add(seed.mul(3)).add(517));
  const noise = a.add(b).sub(1);
  const level = dot(shown.rgb.saturate(), vec3(0.2126, 0.7152, 0.0722));
  const weight = sqrt(level)
    .mul(0.65)
    .add(0.35)
    .mul(float(1).sub(level.mul(0.6)));
  const grain = noise.mul(weight).mul(GRAIN).mul(film);
  return vec4(max(shown.rgb.add(grain), vec3(0)), shown.a) as Node<"vec4">;
}
