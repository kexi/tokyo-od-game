import type { Node, TextureNode } from "../gpu";
import {
  dot,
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
export const ABERRATION = 0.0025;
/** How much darker the corners are (0: not at all). */
export const VIGNETTE = 0.22;
/** The grain's spread in display values (sRGB, 0–1), at the mid-tones. */
export const GRAIN = 0.018;
/** How much of the bloom glows red round the brightest lights (bloom.ts). */
export const HALATION = 0.3;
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
  const aspect = screenSize.x.div(screenSize.y);
  const fromCentre = screenUV.sub(0.5);
  const scaled = fromCentre.mul(vec2(aspect, 1));
  // 0 at the centre, about 1 at the corner of a 16:9 frame.
  const r2 = dot(scaled, scaled).div(aspect.mul(aspect).mul(0.25).add(0.25));
  const shift = r2.mul(ABERRATION).mul(film);
  const centre = frame.sample(screenUV);
  const red = frame.sample(fromCentre.mul(shift.add(1)).add(0.5)).r;
  const blue = frame.sample(fromCentre.mul(float(1).sub(shift)).add(0.5)).b;
  const fall = float(1).sub(smoothstep(0.1, 1.0, r2).mul(VIGNETTE).mul(film));
  return vec4(vec3(red, centre.g, blue).mul(fall), 1) as Node<"vec4">;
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
