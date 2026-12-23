import {
  type Camera,
  HalfFloatType,
  type Node,
  NoBlending,
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  type Texture,
  type TextureNode,
  Vector2,
  Vector3,
  type WebGPURenderer,
} from "../gpu";
import {
  abs,
  acos,
  atan,
  clamp,
  cross,
  DepthNode,
  dot,
  float,
  floor,
  Fn,
  fract,
  If,
  int,
  Loop,
  max,
  min,
  mix,
  normalize,
  pow,
  screenSize,
  screenUV,
  select,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { GRAPHICS } from "../device";
import type { GraphicsSettings } from "../graphics";
import type { StreetPass } from "../render/frame";
import { HALF_MAX } from "../render/shaderMath";
import { sceneExposure } from "../render/toneMap";
import { averageOffsets, fromMarch, metresAhead, offsetNode, SKY_DEPTH } from "./viewDepth";

/**
 * 街の映り込み (screen-space reflections): the materials reflect the sky's map alone, so a wet road
 * between buildings shone with a sky that the buildings hide, and neither the lit shops nor the cars
 * ahead lay in it. A street pass puts what the picture itself shows in the reflection's place
 * (AGENTS.md 画質の目標: wet and dry, rough and smooth told apart).
 *
 * How:
 * 1. While the street is drawn, every opaque lit material leaves in the frame's alpha how much of the
 *    reflected sky it took (1 − that share: src/gpu/program.ts, WebGPURenderer.marksMirrors). Rough
 *    things take next to none, so only wet roads, glass and what else is glossy are worked on.
 * 2. For those, at half the picture's size, the reflected ray is followed over the frame's depth. Where
 *    it meets something in the picture, the difference between that light and the sky's map there is
 *    kept; where it leaves the picture or meets only sky, nothing changes.
 * 3. The street gets that difference times its share. So the sky's reflection is exchanged for the
 *    street's, not added to it. The share is the strongest colour's: the others' is worked out from the
 *    colour the pixel was drawn in (buildTint), and what the passes before this one have since taken
 *    off the sky's reflection is not taken again. Why not go by the share alone: blue paint lost all
 *    its red, and a tinted glass front went black (on the Mac, 2026-12-24).
 *
 * Rough surfaces: ground is tilted towards and away from the eye by the pattern of offsets the march
 * has anyway, which draws the lights on a wet road out into upright streaks, as it is seen. Why the
 * ground alone: walls and car bodies reflect by their glass and clear coat, and on a curved body the
 * tilts do not average out: it showed them as blocks of four pixels.
 * The bodies of vehicles are now left out altogether (game/carPaint.ts bodyMirrorsSky): even one ray a
 * pixel goes astray there, as which way they face is read from the depth.
 *
 * What says that it shines (untonemapped.ts SHINES) is not reflected: the wet road's own shading has the
 * lamps' streaks already (streetLights.ts), and the arrows of the route guidance are not there to be
 * reflected. A ray goes on past them; where it ends on their edge, what stands beside them is taken.
 */

type Mode = Exclude<GraphicsSettings["streetMirror"], "off">;
/** 画質 › 街の映り込み: places looked at along a ray, before the last one is made exact. */
export const STEPS: Record<Mode, number> = { high: 20, low: 12 };
const REFINE = 4;
const DIVISOR = 2;
/** How far (m) a ray is followed, and how far off surfaces still reflect: whole to the first, none from the second. */
const REACH = 120;
const FADE_FROM = 90;
const FADE_TO = 160;
/** Smoothness (0–1) under which a surface is left as it is, and from which it reflects wholly. */
const SMOOTH_FROM = 0.3;
const SMOOTH_FULL = 0.5;
/** How far things are taken to reach behind what the depth shows of them (m; and a share of how far off they are). */
const THICK = 0.8;
const THICK_SHARE = 0.03;
/** The brightest exposed light taken from the picture: a lone glint would sparkle in the road. */
const BRIGHTEST = 12;
/** How far a rough surface is tilted, over its roughness squared. **Look value**: a streak a few times as long as wide. */
const TILT = 1.6;
/** How squarely a surface faces up (the cosine) for it to be ground: not to the first, wholly from the second. */
const GROUND_FROM = 0.8;
const GROUND_FULL = 0.95;
/** The most of a pixel's light that is taken from it: what is dark in the reflection still has its colour. */
const MOST_TAKEN = 0.85;
/** Where something that is not reflected is looked past: this far to its sides, of the picture's height. */
const BESIDE = [0.03, -0.03, 0.08, -0.08];

/** How far up and down the picture a rough surface's light is spread (pixels of the march at 540 of them, over the roughness squared). */
const STREAK = 110;
/** Places to each side the spreading reads. */
const STREAK_TAPS = 4;
/** How sharply two surfaces are told apart, on the relative difference of their depths squared (viewDepth.ts). */
const SAME_SURFACE = 1500;

type F = Node<"float">;
type V2 = Node<"vec2">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/**
 * How smooth a surface is (0–1) from the share of the sky it reflects and how squarely it is seen
 * (`facing`: the cosine to the eye): the inverse of the materials' Fresnel term for plain (not metal)
 * things. Mirror glass and metal reflect more than that and come out as smooth.
 */
export function smoothness(share: number, facing: number): number {
  const grazing = (1 - facing) ** 5;
  return Math.min(Math.max((share - 0.02) / (0.97 * grazing + 0.03), 0), 1);
}

function quadMaterial(name: string, fragment: V4): NodeMaterial {
  const m = new NodeMaterial();
  m.name = `street-mirror-${name}`;
  m.fragmentNode = fragment;
  m.blending = NoBlending;
  m.depthTest = false;
  m.depthWrite = false;
  m.fog = false;
  return m;
}
const lightTarget = () => new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });

export class StreetMirror implements StreetPass {
  readonly name = "street-mirror";
  readonly readsDepth = true;
  readonly readsMirrors = true;
  private camera: Camera | null = null;
  private sky: Texture | null = null;
  private readonly size = new Vector2();
  private readonly raw = lightTarget();
  private readonly even = lightTarget();
  private readonly smooth = lightTarget();
  /** What of the share each colour reflects (paint and tinted glass colour it), and in alpha how deep the pixel lies (m). */
  private readonly tint = lightTarget();
  private readonly depth: DepthNode;
  private readonly right = uniform(new Vector3());
  private readonly up = uniform(new Vector3());
  private readonly back = uniform(new Vector3());
  /** Half the view's width and height one metre ahead. */
  private readonly spread = uniform(new Vector2(1, 1));
  private readonly lens = uniform(new Vector2(0, 1));
  private readonly divisor = uniform(DIVISOR);
  private readonly steps = uniform(STEPS.high);
  private readonly exposure = uniform(1);
  /** The sky map's intensity, and its last mip. */
  private readonly skyLight = uniform(new Vector2(1, 0));
  private readonly street: TextureNode;
  private readonly skyMap: TextureNode;
  private readonly rawTexture = texture(this.raw.texture);
  private readonly evenTexture = texture(this.even.texture);
  private readonly smoothTexture = texture(this.smooth.texture);
  private readonly tintTexture = texture(this.tint.texture);
  private readonly tintQuad: QuadMesh;
  /** The street as it was drawn, before the passes ahead of this one shaded it. Why safe: `prepare` alone reads it, before the last pass writes there. */
  private readonly drawn: TextureNode;
  private readonly marchQuad: QuadMesh;
  private readonly evenQuad: QuadMesh;
  private readonly smoothQuad: QuadMesh;

  constructor(
    private readonly renderer: WebGPURenderer,
    street: RenderTarget,
  ) {
    this.depth = new DepthNode(street);
    this.drawn = texture(street.texture);
    // Stand-ins until the first frame.
    this.street = texture(this.smooth.texture);
    this.skyMap = texture(this.smooth.texture);
    this.marchQuad = new QuadMesh(quadMaterial("march", this.buildMarch()));
    this.tintQuad = new QuadMesh(quadMaterial("tint", this.buildTint()));
    this.evenQuad = new QuadMesh(quadMaterial("even", Fn(() => averageOffsets(this.rawTexture))() as V4));
    this.smoothQuad = new QuadMesh(quadMaterial("streak", this.buildStreak()));
  }

  /** What each pixel's reflection was changed by in the last frame, and in alpha how deep it lay (m). */
  get target(): RenderTarget {
    return this.smooth;
  }

  /** The camera the street is about to be drawn with, and the sky its materials reflect (null: the studio's). */
  update(camera: Camera, sky: Texture | null, intensity: number): void {
    this.camera = camera;
    this.sky = sky;
    this.skyLight.value.x = intensity;
  }

  isActive(): boolean {
    return GRAPHICS.settings.streetMirror !== "off" && this.camera !== null && this.sky !== null;
  }

  async precompile(): Promise<void> {
    const r = this.renderer;
    r.setRenderTarget(this.raw);
    const march = r.compileAsync(this.marchQuad, this.marchQuad.camera);
    r.setRenderTarget(this.even);
    const even = r.compileAsync(this.evenQuad, this.evenQuad.camera);
    r.setRenderTarget(this.tint);
    const tint = r.compileAsync(this.tintQuad, this.tintQuad.camera);
    r.setRenderTarget(this.smooth);
    await Promise.all([march, even, tint, r.compileAsync(this.smoothQuad, this.smoothQuad.camera)]);
  }

  prepare(street: Texture): void {
    const setting = GRAPHICS.settings.streetMirror;
    if (setting === "off" || !this.camera || !this.sky) return;
    const r = this.renderer;
    r.getDrawingBufferSize(this.size);
    const width = Math.max(1, Math.ceil(this.size.x / DIVISOR));
    const height = Math.max(1, Math.ceil(this.size.y / DIVISOR));
    this.raw.setSize(width, height);
    this.even.setSize(width, height);
    this.smooth.setSize(width, height);
    this.tint.setSize(width, height);
    this.steps.value = STEPS[setting];
    this.exposure.value = sceneExposure(r);
    this.street.value = street;
    this.skyMap.value = this.sky;
    const { width: across } = this.sky.image as { width: number };
    this.skyLight.value.y = Math.floor(Math.log2(across));
    this.placeCamera(this.camera);
    r.setRenderTarget(this.raw);
    this.marchQuad.render(r);
    r.setRenderTarget(this.tint);
    this.tintQuad.render(r);
    r.setRenderTarget(this.even);
    this.evenQuad.render(r);
    r.setRenderTarget(this.smooth);
    this.smoothQuad.render(r);
  }

  private placeCamera(camera: Camera): void {
    const world = camera.matrixWorld.elements;
    const p = camera.projectionMatrix.elements;
    this.right.value.set(world[0], world[1], world[2]);
    this.up.value.set(world[4], world[5], world[6]);
    this.back.value.set(world[8], world[9], world[10]);
    this.spread.value.set(1 / p[0], 1 / p[5]);
    this.lens.value.set(p[10], p[14]);
  }

  /** The street with its own light in its reflections. */
  build(street: TextureNode): V4 {
    return Fn(() => {
      const base = street.sample(screenUV).toVar();
      const here = metresAhead(this.depth.load(floor(screenUV.mul(screenSize))), this.lens).toVar();
      const share = clamp(base.a.oneMinus(), 0, 1).toVar();
      const isStreet = here.lessThan(SKY_DEPTH * 0.5).toVar();
      const light = base.rgb.toVar();
      If(isStreet.and(share.greaterThan(0.01)), () => {
        const change = fromMarch(this.smoothTexture, here, this.divisor).toVar();
        const tint = fromMarch(this.tintTexture, here, this.divisor);
        light.assign(max(light.add(change.mul(tint).mul(share)), light.mul(1 - MOST_TAKEN)));
      });
      // The share has been used: from here the alpha marks only the sun (0) and the lamps (2) again.
      const mark = select(isStreet, max(base.a, 1), base.a);
      return vec4(clamp(light, vec3(0), vec3(HALF_MAX)), mark);
    })() as V4;
  }

  /** The place (view space, m) of what the picture shows at a whole pixel of the march. */
  private placeAt(pixel: V2): V3 {
    const full = clamp(pixel, vec2(0, 0), screenSize.sub(1)).mul(this.divisor).toVar();
    const ahead = metresAhead(this.depth.load(full), this.lens).toVar();
    const uv = full.add(0.5).div(screenSize.mul(this.divisor));
    const across = vec2(uv.x.mul(2).sub(1), uv.y.mul(-2).add(1)).mul(this.spread);
    return vec3(across.mul(ahead), ahead.negate()).toVar() as V3;
  }

  /** The pixel of the march at which a place (view space) lies. */
  private pixelOf(place: V3): V2 {
    const at = place.xy.div(this.spread).div(place.z.negate());
    return vec2(at.x.mul(0.5).add(0.5), at.y.mul(-0.5).add(0.5)).mul(screenSize) as V2;
  }

  /** The sky's light from a direction (view space), as the materials reflect it (program.ts environment). */
  private skyFrom(way: V3, roughness: F): V3 {
    const d = normalize(this.right.mul(way.x).add(this.up.mul(way.y)).add(this.back.mul(way.z))).toVar();
    const at = vec2(
      atan(d.z, d.x)
        .div(2 * Math.PI)
        .add(0.5),
      acos(clamp(d.y, -1, 1)).div(Math.PI),
    );
    return this.skyMap.sample(at).level(roughness.mul(this.skyLight.y)).rgb.mul(this.skyLight.x) as V3;
  }

  /** The way a surface faces (view space), from the pixels beside it (contactShade.ts facing). */
  private facing(pixel: V2, here: V3): V3 {
    const nearness = float(1).div(here.z).toVar();
    const slope = (dx: number, dy: number) => {
      const beside = (way: number) => {
        const next = this.placeAt(pixel.add(vec2(dx * way, dy * way)) as V2);
        const second = this.placeAt(pixel.add(vec2(2 * dx * way, 2 * dy * way)) as V2);
        const bend = abs(float(2).div(next.z).sub(float(1).div(second.z)).sub(nearness)).toVar();
        const to = next.sub(here).mul(way).toVar();
        return { to, bend: select(dot(to, to).lessThan(1e-12), float(1e9), bend).toVar() };
      };
      const after = beside(1);
      const before = beside(-1);
      return select(after.bend.lessThan(before.bend), after.to, before.to).toVar();
    };
    return normalize(cross(slope(0, 1), slope(1, 0))) as V3;
  }

  /** The share of the sky's light a pixel of the march reflects, as its material left it. */
  private shareAt(pixel: V2): F {
    return clamp(this.own(this.street, pixel).a.oneMinus(), 0, 1);
  }

  /** A pixel of the march in the picture: the very one its depth is read at, not mixed with what lies beside its edge. */
  private own(picture: TextureNode, pixel: V2): V4 {
    const uv = pixel.mul(this.divisor).add(0.5).div(screenSize.mul(this.divisor));
    return picture.sample(uv).level(float(0)) as V4;
  }

  /** smoothness in the shader. */
  private smoothnessOf(share: F, facing: F): F {
    const grazing = pow(clamp(facing, 0, 1).oneMinus(), float(5));
    return clamp(share.sub(0.02).div(grazing.mul(0.97).add(0.03)), 0, 1);
  }

  /**
   * The light of rough surfaces spread up and down the picture, as a wet road draws it out: the march's
   * sixteen tilts alone left steps in it. Smooth ones (puddles, glass) keep what they have.
   */
  private buildStreak(): V4 {
    return Fn(() => {
      const pixel = floor(screenUV.mul(screenSize)).toVar() as V2;
      const at = (y: F) =>
        this.evenTexture.sample(screenUV.add(vec2(0, y.div(screenSize.y)))).level(float(0));
      const own = at(float(0)).toVar();
      const light = own.rgb.toVar();
      If(own.w.lessThan(FADE_TO), () => {
        const here = this.placeAt(pixel);
        const toEye = normalize(here.negate());
        const share = this.shareAt(pixel);
        const facing = this.facing(pixel, here).toVar() as V3;
        const rough = this.smoothnessOf(share, dot(facing, toEye)).oneMinus().toVar();
        const apart = rough
          .mul(rough)
          .mul(this.groundOf(facing))
          .mul(STREAK / STREAK_TAPS)
          .mul(screenSize.y.div(540))
          .toVar();
        If(apart.greaterThan(0.4), () => {
          // 1/depth runs evenly along the road: its slope, from the gentler side, tells the rest of it from what stands on it.
          const nearness = float(1).div(own.w).toVar();
          const down = float(1)
            .div(at(float(1)).w)
            .sub(nearness)
            .toVar();
          const up = nearness.sub(float(1).div(at(float(-1)).w)).toVar();
          const slope = select(abs(down).lessThan(abs(up)), down, up).toVar();
          const sum = vec4(own.rgb, 1).toVar();
          for (let k = -STREAK_TAPS; k <= STREAK_TAPS; k++) {
            if (k === 0) continue;
            const y = apart.mul(k).toVar();
            const texel = at(y).toVar();
            const off = float(1)
              .div(texel.w)
              .sub(nearness.add(slope.mul(y)))
              .mul(own.w);
            const same = float(1).div(off.mul(off).mul(SAME_SURFACE).add(1));
            sum.addAssign(vec4(texel.rgb, 1).mul(same.mul(Math.exp(-((k / STREAK_TAPS) ** 2) * 2))));
          }
          light.assign(sum.rgb.div(sum.w));
        });
      });
      return vec4(light, own.w);
    })() as V4;
  }

  /**
   * The share each pixel left is its strongest colour's. How: no colour can have reflected more of the
   * sky than the pixel was drawn with, so blue paint shows by its little red that it reflects little of it.
   */
  private buildTint(): V4 {
    return Fn(() => {
      const pixel = floor(screenUV.mul(screenSize)).toVar() as V2;
      const here = this.placeAt(pixel);
      const ahead = here.z.negate().toVar();
      const share = this.shareAt(pixel).toVar();
      const tint = vec3(1).toVar();
      const depth = float(SKY_DEPTH).toVar();
      If(share.greaterThan(0.025).and(ahead.lessThan(FADE_TO)), () => {
        depth.assign(ahead);
        const facing = this.facing(pixel, here).toVar() as V3;
        const toEye = normalize(here.negate()).toVar() as V3;
        const square = dot(facing, toEye).toVar();
        const way = facing.mul(square.mul(2)).sub(toEye) as V3;
        const sky = this.skyFrom(way, this.smoothnessOf(share, square).oneMinus()).mul(share);
        const drawn = this.own(this.drawn, pixel).rgb;
        tint.assign(min(drawn.div(max(sky, vec3(1e-4))), vec3(1)));
      });
      return vec4(tint, depth);
    })() as V4;
  }

  /** How far a surface (view space) is ground (0–1), which alone is rough and wet at once. */
  private groundOf(facing: V3): F {
    const upward = dot(facing, vec3(this.right.y, this.up.y, this.back.y));
    return smoothstep(GROUND_FROM, GROUND_FULL, upward);
  }

  private buildMarch(): V4 {
    return Fn(() => {
      const pixel = floor(screenUV.mul(screenSize)).toVar() as V2;
      const here = this.placeAt(pixel);
      const ahead = here.z.negate().toVar();
      const share = this.shareAt(pixel).toVar();
      const change = vec3(0).toVar();
      // A pixel that reflects nothing is no neighbour for the average: it stands at no depth of the street's.
      const depth = float(SKY_DEPTH).toVar();
      If(share.greaterThan(0.025).and(ahead.lessThan(FADE_TO)), () => {
        const facing = this.facing(pixel, here).toVar() as V3;
        const toEye = normalize(here.negate()).toVar() as V3;
        const even = this.smoothnessOf(share, dot(facing, toEye)).toVar();
        If(even.greaterThan(SMOOTH_FROM), () => {
          depth.assign(ahead);
          const strength = smoothstep(SMOOTH_FROM, SMOOTH_FULL, even)
            .mul(smoothstep(FADE_FROM, FADE_TO, ahead).oneMinus())
            .toVar();
          change.assign(this.reflected(pixel, here, facing, toEye, even.oneMinus().toVar()).mul(strength));
        });
      });
      return vec4(change, depth);
    })() as V4;
  }

  /** What the picture shows where the reflected ray ends, less the sky's light from there; 0 where it shows nothing. */
  private reflected(pixel: V2, here: V3, facing: V3, toEye: V3, roughness: F): V3 {
    const offset = offsetNode(pixel).toVar();
    const along = fract(offset.mul(7).add(0.13)).toVar();
    // Tilted to and from the eye by up to the roughness (squared: what the materials' lobes go by).
    const lean = normalize(toEye.sub(facing.mul(dot(toEye, facing))).add(vec3(0, 0, 1e-4))).toVar();
    const tilt = offset
      .sub(0.5)
      .mul(2 * TILT)
      .mul(roughness.mul(roughness))
      .mul(this.groundOf(facing));
    const tilted = normalize(facing.add(lean.mul(tilt))).toVar();
    const way = tilted.mul(dot(tilted, toEye).mul(2)).sub(toEye).toVar() as V3;
    // The ray must leave the surface, tilted or not.
    way.assign(normalize(way.add(facing.mul(max(float(0.01).sub(dot(way, facing)), 0)))));
    const start = here.add(facing.mul(here.z.negate().mul(0.002).add(0.01))).toVar();
    // Towards the eye no further than just before it.
    const reach = select(
      way.z.greaterThan(0),
      min(start.z.negate().sub(0.6).div(max(way.z, 1e-4)), REACH),
      float(REACH),
    );
    const end = start.add(way.mul(max(reach, 0.01))).toVar() as V3;
    const from = this.pixelOf(start as V3).toVar() as V2;
    const line = this.pixelOf(end).sub(from).toVar() as V2;
    // Only as far as the picture goes: the steps are for what can be found.
    const room = (o: F, d: F, most: F) =>
      select(d.greaterThan(0), most.sub(o), o.negate()).div(select(abs(d).lessThan(1e-3), float(1e-3), d));
    const share = clamp(
      min(room(from.x, line.x, screenSize.x), room(from.y, line.y, screenSize.y)),
      0,
      1,
    ).toVar();
    // 1/depth runs evenly along the line on the picture.
    const [near, far] = [float(1).div(start.z.negate()).toVar(), float(1).div(end.z.negate()).toVar()];
    const rayDepth = (t: F) => float(1).div(mix(near, far, t));
    const shownDepth = (t: F) => this.placeAt(floor(from.add(line.mul(t))) as V2).z.negate();
    const found = float(0).toVar();
    const isFront = float(1).toVar();
    const before = float(0).toVar();
    const after = float(0).toVar();
    const beside = float(0).toVar();
    Loop({ start: int(0), end: this.steps.toInt(), type: "int", condition: "<" }, ({ i }) => {
      If(found.lessThan(0.5), () => {
        // Closer together at first: what stands on the road meets its reflection there.
        const k = i.toFloat().add(along).add(0.1).div(this.steps.add(0.1));
        const t = pow(k, float(1.6)).mul(share).toVar();
        const isBehind = rayDepth(t).greaterThan(shownDepth(t)).toVar();
        // How: where the ray goes from before to behind what is shown, the crossing is made exact first.
        // On a surface that runs on, the two depths meet there; behind the edge of something near they
        // stay apart, and the ray goes on. Why not judge the step itself: along the far side of a street
        // one step passes metres of wall, and every other ray went through it.
        If(isBehind.and(isFront.greaterThan(0.5)), () => {
          after.assign(t);
          Loop({ start: int(0), end: int(REFINE), type: "int", condition: "<" }, () => {
            const middle = before.add(after).mul(0.5).toVar();
            const isPast = rayDepth(middle).greaterThan(shownDepth(middle)).toVar();
            after.assign(select(isPast, middle, after));
            before.assign(select(isPast, before, middle));
          });
          const ray = rayDepth(after).toVar();
          const isMet = ray.sub(shownDepth(after)).lessThan(ray.mul(THICK_SHARE).add(THICK));
          // On past what is not reflected: the ray looks for what stands behind it.
          const place = from.add(line.mul(after)).div(screenSize);
          const isPassed = this.street.sample(place).level(float(0)).a.greaterThan(1.05);
          found.assign(select(isMet.and(isPassed.not()), float(1), float(0)));
          beside.assign(before);
        });
        isFront.assign(select(isBehind, float(0), float(1)));
        If(isFront.greaterThan(0.5), () => {
          before.assign(t);
        });
      });
    });
    const change = vec3(0).toVar();
    // Gone behind something and never seen again: what lies beside its edge is the likeliest there.
    const isLost = found.lessThan(0.5).and(isFront.lessThan(0.5)).toVar();
    after.assign(select(isLost, beside, after));
    If(found.greaterThan(0.5).or(isLost), () => {
      const at = from.add(line.mul(after)).div(screenSize).toVar();
      const seen = this.street.sample(at).level(float(0)).toVar();
      for (const aside of BESIDE)
        If(seen.a.greaterThan(1.05), () => {
          const across = float(aside).mul(screenSize.y.div(screenSize.x));
          seen.assign(this.street.sample(at.add(vec2(across, 0))).level(float(0)));
        });
      const most = max(seen.r, max(seen.g, seen.b)).mul(this.exposure);
      const light = max(seen.rgb, vec3(0)).mul(min(float(BRIGHTEST).div(max(most, 1e-4)), 1));
      // Near the picture's edge the reflection gives way to the sky's before it breaks off.
      const inside = min(at.x, at.x.oneMinus()).mul(12).min(min(at.y, at.y.oneMinus()).mul(8)).clamp(0, 1);
      const isLamp = smoothstep(1.1, 1.4, seen.a);
      // A ray back towards the eye meets the backs of things, which the picture does not show.
      const forward = smoothstep(0.3, 0.75, way.z).oneMinus();
      const sure = inside.mul(isLamp.oneMinus()).mul(forward);
      // The passes before this one took their shade off the sky's reflection too: that much less is left of it.
      const drawn = this.own(this.drawn, pixel).rgb;
      const now = this.own(this.street, pixel).rgb;
      const left = min(now.div(max(drawn, vec3(1e-5))), vec3(1));
      change.assign(light.sub(this.skyFrom(way, roughness).mul(left)).mul(sure));
    });
    return change as V3;
  }
}
