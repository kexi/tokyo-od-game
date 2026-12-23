import {
  type Camera,
  type DirectionalLight,
  HalfFloatType,
  type HemisphereLight,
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
  clamp,
  cos,
  cross,
  DepthNode,
  dot,
  float,
  floor,
  Fn,
  fract,
  If,
  int,
  length,
  Loop,
  max,
  min,
  mix,
  normalize,
  screenSize,
  screenUV,
  select,
  sin,
  smoothstep,
  sunVisibility,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { GRAPHICS } from "../device";
import type { GraphicsSettings } from "../graphics";
import type { StreetPass } from "../render/frame";
import { sceneExposure } from "../render/toneMap";
import { alike, averageOffsets, metresAhead, offsetNode, SKY_DEPTH } from "./viewDepth";

/**
 * 隙間の陰 (ambient occlusion): the skylight that things standing close keep off each other — under a
 * car, where a wall meets the pavement, between the bars of a fence. The street's materials take the
 * whole sky wherever they are, so without it things seem to float (AGENTS.md 画質の目標).
 *
 * A street pass of the frame (render/frame.ts), the first: the air (streetAir.ts) and the bloom lie
 * over the shade, not under it. From the frame's depth alone, at half the picture's size:
 * 1. For each pixel its place and its facing are read from the depth, and in a few directions round
 *    it the horizon is looked for: how far up the things within RADIUS stand. What is left of the sky
 *    between the horizons, weighed by the facing, is the share of the skylight that arrives (GTAO:
 *    Jiménez et al. 2016, "Practical Realtime Strategies for Accurate Indirect Occlusion").
 * 2. The directions are turned by the 4 × 4 pattern of viewDepth.ts and averaged over it.
 * 3. The street is multiplied by it, by depth, so that nothing's shade spills over its edge.
 *
 * Only the skylight is held off, not the sun: the street is drawn already with both, so the sun's
 * share of each pixel is worked out from the shadow map, the facing and the two lights' strengths,
 * and that share is left alone. Why not in the materials, where the two lights are still apart: the
 * depth is not there until the street has been drawn, and a depth pass before it would draw the town twice.
 */

/** How far (m) things keep the sky off each other. Look value: a car's belly and a doorway, not a street. */
export const RADIUS = 1.6;
/** How much of the shade is laid on. Look value: the seaside scene's (0.85). */
export const STRENGTH = 0.85;
/** The radius on the picture (pixels of the march) under which no shade is worked out, and from which it is whole. */
const FADE_FROM = 2.5;
const FADE_FULL = 7;
/** The radius on the picture at most: right before the eye the samples would lie too far apart. */
const MAX_PIXELS = 90;
/**
 * The sun's light over the sky's on a surface square to the sun, per unit of the lights' own ratio.
 * Set so that a clear winter day's road is 4.9 times as bright in the sun as in the shade, as the
 * game shows it and the photo of 千葉駅東口 does (knowledge/chiba-lookdev.md): the hemisphere light is
 * only part of the skylight, the sky's map the rest.
 */
export const SUN_OVER_SKY = 0.82;
/** Exposed light from which a pixel is taken to shine by itself (a lamp, a signal): no shade on it. */
const SHINES_FROM = 1.5;
const SHINES_FULL = 4;
/**
 * How far (m) a thing must stand out of the surface before it holds the sky off, and from which it
 * does so wholly. The road's paint is drawn 2.5 cm above the asphalt (ribbon.ts PAINT_LIFT): with a
 * shade along its edge the lines looked like boards laid on the road.
 */
const STANDS_FROM = 0.03;
const STANDS_FULL = 0.09;
/**
 * How much further (×, over 1) a thing counts for lying nearer the eye or further from it than the
 * pixel. The depth shows only the front of things, and all behind it is taken as solid: a pole laid a
 * band as wide as RADIUS on the wall behind it. (XeGTAO's "thin occluder compensation".)
 */
const THIN = 1.5;
/** How far (m) off its surface a pixel asks the shadow map: half the march's pixel is another place. */
const SHADOW_OFFSET = 0.12;

type Mode = Exclude<GraphicsSettings["contactShade"], "off">;
/** 画質 › 隙間の陰: the picture's size over the march's, the directions and the samples to each side. */
export const MODES: Record<Mode, { divisor: number; slices: number; steps: number }> = {
  high: { divisor: 2, slices: 3, steps: 4 },
  low: { divisor: 2, slices: 2, steps: 3 },
};

type F = Node<"float">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/** The sun's light over the sky's, for lights of these luminances. */
export function sunRatio(sun: number, sky: number): number {
  return (SUN_OVER_SKY * sun) / Math.max(sky, 1e-4);
}

/**
 * What is left of a pixel's light: `open` is the share of the sky it sees, `sunlight` the sun's
 * light on it over the whole sky's (0 in the shade).
 */
export function leftOfLight(open: number, sunlight: number): number {
  return 1 - (STRENGTH * (1 - open)) / (1 + sunlight);
}

function quadMaterial(name: string, fragment: V4): NodeMaterial {
  const m = new NodeMaterial();
  m.name = `contact-shade-${name}`;
  m.fragmentNode = fragment;
  m.blending = NoBlending;
  m.depthTest = false;
  m.depthWrite = false;
  m.fog = false;
  return m;
}
const shadeTarget = () => new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
const luma = (c: { r: number; g: number; b: number }) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

export type ShadeLights = {
  sun: DirectionalLight;
  sky: HemisphereLight;
  /** Whether the sun's shadow map is drawn (画質 影). */
  hasShadows: boolean;
};

export class ContactShade implements StreetPass {
  readonly name = "contact-shade";
  readonly readsDepth = true;
  private camera: Camera | null = null;
  private lights: ShadeLights | null = null;
  private readonly size = new Vector2();
  private readonly raw = shadeTarget();
  private readonly smooth = shadeTarget();
  private readonly depth: DepthNode;
  // The camera the street was drawn with: a full-screen pass has none of its own.
  private readonly eye = uniform(new Vector3());
  private readonly right = uniform(new Vector3());
  private readonly up = uniform(new Vector3());
  private readonly back = uniform(new Vector3());
  /** Half the view's width and height one metre ahead. */
  private readonly spread = uniform(new Vector2(1, 1));
  /** The projection's depth terms (viewDepth.ts metresAhead). */
  private readonly lens = uniform(new Vector2(0, 1));
  /** Picture pixels per pixel of the march. */
  private readonly divisor = uniform(2);
  /** The directions, and the samples to each side of one. */
  private readonly counts = uniform(new Vector2(1, 1));
  private readonly toSun = uniform(new Vector3(0, 1, 0));
  private readonly sunOverSky = uniform(0);
  private readonly exposure = uniform(1);
  private readonly rawTexture = texture(this.raw.texture);
  private readonly smoothTexture = texture(this.smooth.texture);
  private readonly marchQuad: QuadMesh;
  private readonly smoothQuad: QuadMesh;

  constructor(
    private readonly renderer: WebGPURenderer,
    street: RenderTarget,
  ) {
    this.depth = new DepthNode(street);
    this.marchQuad = new QuadMesh(quadMaterial("march", this.buildMarch()));
    this.marchQuad.receiveShadow = true;
    this.smoothQuad = new QuadMesh(quadMaterial("smooth", Fn(() => averageOffsets(this.rawTexture))() as V4));
  }

  /** What was left of each pixel's light in the last frame (red), and how deep it lay (alpha, m). */
  get target(): RenderTarget {
    return this.smooth;
  }

  /** This frame's lights and the camera the street is about to be drawn with. */
  update(camera: Camera, lights: ShadeLights): void {
    this.camera = camera;
    this.lights = lights;
  }

  isActive(): boolean {
    return GRAPHICS.settings.contactShade !== "off" && this.camera !== null;
  }

  async precompile(): Promise<void> {
    const r = this.renderer;
    r.setRenderTarget(this.raw);
    const march = r.compileAsync(this.marchQuad, this.marchQuad.camera);
    r.setRenderTarget(this.smooth);
    await Promise.all([march, r.compileAsync(this.smoothQuad, this.smoothQuad.camera)]);
  }

  prepare(_street: Texture): void {
    const setting = GRAPHICS.settings.contactShade;
    if (setting === "off" || !this.camera || !this.lights) return;
    const mode = MODES[setting];
    const r = this.renderer;
    r.getDrawingBufferSize(this.size);
    const width = Math.max(1, Math.ceil(this.size.x / mode.divisor));
    const height = Math.max(1, Math.ceil(this.size.y / mode.divisor));
    this.raw.setSize(width, height);
    this.smooth.setSize(width, height);
    this.divisor.value = mode.divisor;
    this.counts.value.set(mode.slices, mode.steps);
    this.exposure.value = sceneExposure(r);
    this.placeCamera(this.camera);
    this.placeLights(this.lights);
    r.setRenderTarget(this.raw);
    this.marchQuad.render(r);
    r.setRenderTarget(this.smooth);
    this.smoothQuad.render(r);
  }

  private placeCamera(camera: Camera): void {
    const world = camera.matrixWorld.elements;
    const p = camera.projectionMatrix.elements;
    this.right.value.set(world[0], world[1], world[2]);
    this.up.value.set(world[4], world[5], world[6]);
    this.back.value.set(world[8], world[9], world[10]);
    this.eye.value.set(world[12], world[13], world[14]);
    this.spread.value.set(1 / p[0], 1 / p[5]);
    this.lens.value.set(p[10], p[14]);
  }

  private placeLights({ sun, sky, hasShadows }: ShadeLights): void {
    this.toSun.value.copy(sun.position).sub(sun.target.position).normalize();
    this.sunOverSky.value = sunRatio(sun.intensity * luma(sun.color), sky.intensity * luma(sky.color));
    // Without a shadow map everything facing the sun is drawn sunlit, as visibility() reads then.
    this.marchQuad.sun = hasShadows ? sun : null;
  }

  /** The street with the skylight that does not arrive taken off. */
  build(street: TextureNode): V4 {
    return Fn(() => {
      const base = street.sample(screenUV).toVar();
      const here = metresAhead(this.depth.load(floor(screenUV.mul(screenSize))), this.lens).toVar();
      // The four pixels of the march round this one, by how near they are on the picture and in depth.
      const count = screenSize.div(this.divisor);
      const at = screenUV.mul(count).sub(0.5).toVar();
      const corner = floor(at).toVar();
      const part = fract(at).toVar();
      const sum = vec2(0, 0).toVar();
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const texel = this.smoothTexture
          .sample(corner.add(vec2(dx + 0.5, dy + 0.5)).div(count))
          .level(float(0))
          .toVar();
        const near = (dx ? part.x : part.x.oneMinus()).mul(dy ? part.y : part.y.oneMinus());
        const weight = near.add(1e-3).mul(alike(texel.w, here).add(1e-4));
        sum.addAssign(vec2(texel.r, 1).mul(weight));
      }
      const left = sum.x.div(max(sum.y, 1e-6));
      const brightest = max(base.r, max(base.g, base.b)).mul(this.exposure);
      const shining = smoothstep(SHINES_FROM, SHINES_FULL, brightest);
      return vec4(base.rgb.mul(mix(left, 1, shining)), base.a);
    })() as V4;
  }

  /** The place (view space, m) of what the picture shows at a whole pixel of the march. */
  private placeAt(pixel: Node<"vec2">): V3 {
    const inside = clamp(pixel, vec2(0, 0), screenSize.sub(1)).toVar();
    const full = inside.mul(this.divisor).toVar();
    const ahead = metresAhead(this.depth.load(full), this.lens).toVar();
    const uv = full.add(0.5).div(screenSize.mul(this.divisor));
    const across = vec2(uv.x.mul(2).sub(1), uv.y.mul(-2).add(1)).mul(this.spread);
    return vec3(across.mul(ahead), ahead.negate()).toVar() as V3;
  }

  private buildMarch(): V4 {
    return Fn(() => {
      const pixel = floor(screenUV.mul(screenSize)).toVar();
      const here = this.placeAt(pixel);
      const ahead = here.z.negate().toVar();
      // RADIUS on the picture, in pixels of the march.
      const reach = float(RADIUS).div(ahead.mul(this.spread.y).mul(2)).mul(screenSize.y).toVar();
      const fade = smoothstep(FADE_FROM, FADE_FULL, reach).toVar();
      const left = float(1).toVar();
      If(fade.greaterThan(0).and(ahead.lessThan(SKY_DEPTH * 0.5)), () => {
        const facing = this.facing(pixel, here);
        const open = this.openSky(pixel, here, facing, min(reach, MAX_PIXELS).toVar());
        const outward = this.right
          .mul(facing.x)
          .add(this.up.mul(facing.y))
          .add(this.back.mul(facing.z))
          .toVar();
        const place = this.eye
          .add(this.right.mul(here.x))
          .add(this.up.mul(here.y))
          .add(this.back.mul(here.z))
          .add(outward.mul(SHADOW_OFFSET));
        const sunlight = max(dot(outward, this.toSun), 0).mul(this.sunOverSky).mul(sunVisibility(place));
        // leftOfLight.
        left.assign(float(1).sub(open.oneMinus().mul(STRENGTH).mul(fade).div(sunlight.add(1))));
      });
      return vec4(left, 0, 0, ahead);
    })() as V4;
  }

  /**
   * The way a surface faces (view space), from the places of the pixels beside it: on each axis the
   * side whose next two pixels lie in one line with this one, so that an edge's pixel takes its own
   * side's facing. (The side merely nearer in depth was wrong at the road's paint: seen from a car,
   * the step down off it lies nearer in depth than the paint's own next pixel.)
   */
  private facing(pixel: Node<"vec2">, here: V3): V3 {
    // 1/depth runs evenly across a flat surface on the picture.
    const nearness = float(1).div(here.z).toVar();
    const slope = (dx: number, dy: number) => {
      const step = vec2(dx, dy);
      const beside = (way: number) => {
        const next = this.placeAt(pixel.add(step.mul(way)));
        const second = this.placeAt(pixel.add(step.mul(2 * way)));
        const bend = abs(float(2).div(next.z).sub(float(1).div(second.z)).sub(nearness)).toVar();
        const to = next.sub(here).mul(way).toVar();
        // At the picture's edge one side is the pixel itself (placeAt keeps inside): no slope to read.
        return { to, bend: select(dot(to, to).lessThan(1e-12), float(1e9), bend).toVar() };
      };
      const after = beside(1);
      const before = beside(-1);
      return select(after.bend.lessThan(before.bend), after.to, before.to).toVar();
    };
    // Down the picture is −y: the cross product in this order points at the eye.
    const n = normalize(cross(slope(0, 1), slope(1, 0))).toVar();
    return n as V3;
  }

  /** The share of the sky (0–1, cosine-weighted) that the things within RADIUS leave open. */
  private openSky(pixel: Node<"vec2">, here: V3, facing: V3, reach: F): F {
    const toEye = normalize(here.negate()).toVar();
    const offset = offsetNode(pixel).toVar();
    // The same sixteen values in another order, for how far along the samples lie.
    const along = fract(offset.mul(7)).toVar();
    const [slices, steps] = [this.counts.x, this.counts.y];
    const sum = float(0).toVar();
    Loop({ start: int(0), end: slices.toInt(), type: "int", condition: "<" }, ({ i }) => {
      const angle = i.toFloat().add(offset).div(slices).mul(Math.PI).toVar();
      const way = vec2(cos(angle), sin(angle)).toVar();
      // The slice: the plane through the eye's ray and this direction on the picture.
      const ahead = vec3(way.x, way.y, 0).toVar();
      const inSlice = ahead.sub(toEye.mul(dot(ahead, toEye))).toVar();
      const axis = normalize(cross(ahead, toEye)).toVar();
      const flat = facing.sub(axis.mul(dot(facing, axis))).toVar();
      const size = max(length(flat), 1e-4).toVar();
      const cosine = clamp(dot(flat, toEye).div(size), 0, 1).toVar();
      const tilt = acos(cosine)
        .mul(select(dot(inSlice, flat).lessThan(0), float(-1), float(1)))
        .toVar();
      const arc = float(0).toVar();
      for (const side of [1, -1]) {
        // The surface's own horizon: nothing below it counts.
        const lowest = cos(tilt.add((side * Math.PI) / 2)).toVar();
        const highest = lowest.toVar();
        Loop({ start: int(0), end: steps.toInt(), type: "int", condition: "<" }, ({ i: k }) => {
          // Closer together near the pixel, where a gap's shade is made; a pixel away at least.
          const t = k.toFloat().add(along).div(steps).toVar();
          const away = max(t.mul(t).mul(reach), 1).mul(side);
          const place = this.placeAt(floor(pixel.add(0.5).add(vec2(way.x, way.y.negate()).mul(away))));
          const to = place.sub(here).toVar();
          const distance = max(length(to), 1e-4).toVar();
          const height = dot(to.div(distance), toEye);
          // Things further than RADIUS hold nothing off, and the nearer ones less and less towards it.
          // Nor does the pixel itself, which is read again past the picture's edge.
          const apart = length(to.mul(vec3(1, 1, 1 + THIN)));
          const near = select(distance.lessThan(1e-3), float(1), clamp(apart.div(RADIUS), 0, 1));
          const stands = smoothstep(STANDS_FROM, STANDS_FULL, dot(to, facing));
          highest.assign(max(highest, mix(lowest, height, near.mul(near).oneMinus().mul(stands))));
        });
        const horizon = acos(clamp(highest, -1, 1))
          .mul(side)
          .toVar();
        const twice = horizon.mul(2);
        arc.addAssign(
          cosine
            .add(twice.mul(sin(tilt)))
            .sub(cos(twice.sub(tilt)))
            .mul(0.25),
        );
      }
      sum.addAssign(size.mul(arc));
    });
    return clamp(sum.div(slices), 0, 1);
  }
}
