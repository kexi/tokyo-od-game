import {
  HalfFloatType,
  NoBlending,
  type Camera,
  type DirectionalLight,
  type Node,
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  type SpotLight,
  type Texture,
  type TextureNode,
  Vector2,
  Vector3,
  Vector4,
  type WebGPURenderer,
} from "../gpu";
import {
  atan,
  cos,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
  If,
  int,
  inverseSqrt,
  length,
  log,
  Loop,
  max,
  min,
  mix,
  pow,
  screenSize,
  screenUV,
  select,
  smoothstep,
  sqrt,
  sunVisibility,
  tan,
  texture,
  uniform,
  uniformArray,
  vec2,
  vec3,
  vec4,
  DepthNode,
} from "../gpu/shader";
import { GRAPHICS } from "../device";
import type { GraphicsSettings } from "../graphics";
import type { StreetPass } from "../render/frame";
import { HALF_MAX } from "../render/shaderMath";
import { HAZE_G } from "./airModel";
import { ATMOSPHERE, FOG_UNIFORMS } from "./atmosphere";
import { cityEast, cityOrigin, citySouth } from "./cityOrigin";
import { alike, averageOffsets, metresAhead, offsetNode } from "./viewDepth";
import { luminaireNode, STREET_LIGHT_UNIFORMS } from "./streetLights";

/**
 * 光の筋と灯りのにじみ: the light the air near the eye scatters, where the haze of atmosphere.ts cannot
 * know it. That haze is worked out per surface as if the sun shone on the whole view ray and no
 * lamp stood in it. Here the ray is marched through the first couple of hundred metres:
 * - by day, through the sun's shadow map: lit air between the buildings and beside the decks shows as
 *   shafts, and the air in their shade loses the sunlight the haze gave it;
 * - by night, the street lamps, signals and car lamps of the streets' own list (streetLights.ts) glow
 *   in the air round them, and the player's headlamps throw their beams.
 * How strong all of it is follows the air's own extinction: faint on a clear night, wide in the rain.
 *
 * A street pass of the frame (render/frame.ts), the first, so that the bloom picks the glow up. It
 * is marched at a fraction of the picture's size with a 4 × 4 pattern of offsets, averaged over that
 * pattern, and laid on the street by depth so that a pole's edge stays sharp.
 *
 * Why not a froxel volume (a 3D grid of the view, as large engines keep): it takes compute or 3D
 * render targets, which src/gpu has not, and one more texture in every material, of which the
 * streets' already use most of the sixteen a stage may bind.
 */

/** How far (m) the air is marched for the sun: the shadow map reaches 140 m from the player. */
export const SHAFT_REACH = 140;
/** From here (m) on the streets' own haze fades out towards SHAFT_REACH. */
export const SHAFT_FADE_FROM = 80;
/**
 * The meteorological visibility (m) of the air down in the streets, at most: exhaust, dust and
 * the moisture off the road make it hazier than the airport's. **Look value**, by eye: at the
 * 25 km of a clear day 140 m of air scatter 2 % of what the horizon does, and no shaft shows.
 */
export const STREET_VISIBILITY = 4000;
/** The same at night, for the lamps' glow. **Look value**. */
export const NIGHT_VISIBILITY = 9000;
/**
 * How much of the haze's sunlight the shade takes back. **Look value**: all of it is right for light
 * scattered once, but a street in the shade also gets what the lit air over it scatters on; with all
 * of it gone, an evening street lost its gold and only looked darker (丸の内 and 銀座, on the Mac).
 */
export const SHADE_TAKEN = 0.4;
/** The lamps' glow over the physical light. **Look value**. */
const GLOW_GAIN = 1.5;
/** The phase function's even share, beside the haze's forward peak: what lights a shaft seen from the side. */
export const EVEN_SHARE = 0.35;
/** The headlamps' beams over the physical light of the scene's spotlights. **Look value**. */
const BEAM_GAIN = 3;
/** How near (m) to a lamp's centre a ray is taken to pass at least: its lens. */
const LENS_RADIUS = 0.25;
/** Radiance under which a lamp's glow is not worked out, and from which it is whole. */
const GLOW_FROM = 0.0012;
const GLOW_FULL = 0.004;
/** The first metres (m) of a headlamp's march, and how far it goes. */
const BEAM_FROM = 0.6;
const BEAM_REACH = 90;
type Mode = Exclude<GraphicsSettings["streetAir"], "off">;
/** 画質 › 光の筋と灯りのにじみ: the picture's size over the march's, and the samples a ray takes. */
export const MODES: Record<Mode, { divisor: number; shaft: number; glow: number; beam: number }> = {
  high: { divisor: 2, shaft: 20, glow: 4, beam: 12 },
  low: { divisor: 4, shaft: 12, glow: 3, beam: 8 },
};

/** How much of the streets' own haze is left `x` metres away (0–1). */
export function shaftFade(x: number): number {
  const t = Math.min(1, Math.max(0, (x - SHAFT_FADE_FROM) / (SHAFT_REACH - SHAFT_FADE_FROM)));
  return 1 - t * t * (3 - 2 * t);
}

/**
 * What the air at a point adds to the haze already drawn, as a share of the haze's own sunlight there: `extra` is
 * the streets' haze over the weather's (streetHaze), `lit` the sun's visibility: `extra` in the
 * sun, −SHADE_TAKEN in the shade (the haze's sunlight, taken back).
 */
export function shaftWeight(lit: number, extra: number, fade: number): number {
  return extra * fade * lit - SHADE_TAKEN * (1 - lit);
}

/** The streets' haze over the weather's, as a multiple of the latter: 0 once the weather's own is thicker. */
export function streetHaze(extinction: number, visibility: number): number {
  return Math.max(0, 3.912 / visibility / Math.max(extinction, 1e-9) - 1);
}

/** Excess extinction near the pavement. Cap the local layer separately from the
 * visibility already integrated by the distant atmosphere. */
export function mistExtinction(extinction: number, openness: number) {
  const damp = Math.max(0, extinction - 3.912 / 14000);
  return Math.min(0.0032, damp * 1.15) * openness;
}

type F = Node<"float">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

function quadMaterial(name: string, fragment: V4): NodeMaterial {
  const m = new NodeMaterial();
  m.name = `street-air-${name}`;
  m.fragmentNode = fragment;
  m.blending = NoBlending;
  m.depthTest = false;
  m.depthWrite = false;
  m.fog = false;
  return m;
}
const airTarget = () => new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });

export type AirLights = {
  sun: DirectionalLight;
  /** Whether the sun's shadow map is drawn (画質 影). */
  hasShadows: boolean;
  /** How much of the sky is open over the camera, 0 deep in a tunnel (Environment.openness). */
  openness: number;
  street?: number;
  moment?: number;
  headlamps: readonly SpotLight[];
};

const tmp = new Vector3();
const luma = (v: Vector3) => 0.2126 * v.x + 0.7152 * v.y + 0.0722 * v.z;

export class StreetAir implements StreetPass {
  readonly name = "air";
  readonly readsDepth = true;
  private camera: Camera | null = null;
  private lights: AirLights | null = null;
  private hasSun = false;
  private hasLamps = false;
  private hasBeams = false;
  private readonly size = new Vector2();
  private readonly raw = airTarget();
  private readonly smooth = airTarget();
  private readonly depth: DepthNode;
  // The camera the street was drawn with: a full-screen pass has none of its own. A view ray one
  // metre deep is ahead + right·x + up·y at the picture's x, y (−1 to 1).
  private readonly eye = uniform(new Vector3());
  private readonly right = uniform(new Vector3());
  private readonly up = uniform(new Vector3());
  private readonly ahead = uniform(new Vector3());
  /** The projection's depth terms: metres = y / (depth + x). */
  private readonly lens = uniform(new Vector2(0, 1));
  /** Picture pixels per pixel of the march. */
  private readonly divisor = uniform(2);
  /** Samples of a ray: the shafts', a lamp's, the beams'. */
  private readonly steps = uniform(new Vector3());
  /** The haze's sunlight (× its phase), 0 in the dark. */
  private readonly sunlight = uniform(new Vector3());
  /** The weather's extinction at the eye's height (1/m), by colour. */
  private readonly haze = uniform(new Vector3());
  /** streetHaze by day and by night. */
  private readonly extra = uniform(new Vector2());
  /** Street elevation, wind phase and the low layer's excess extinction. */
  private readonly mist = uniform(new Vector3());
  /** The headlamps: xyz and reach; where they point and the cosine of the cone's edge; colour and the inner cosine. */
  private readonly beamAt = [new Vector4(), new Vector4()];
  private readonly beamAim = [new Vector4(), new Vector4()];
  private readonly beamColour = [new Vector4(), new Vector4()];
  private readonly beams = uniform(0);
  private readonly beamDecay = uniform(1);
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
    this.smoothQuad = new QuadMesh(quadMaterial("smooth", this.buildSmooth()));
  }

  /** The air's light as the last frame had it, and in alpha how deep each ray went (m). */
  get target(): RenderTarget {
    return this.smooth;
  }

  /** This frame's lights and the camera the street is about to be drawn with. */
  update(camera: Camera, lights: AirLights): void {
    this.camera = camera;
    this.lights = lights;
    const { fogHazeLight } = ATMOSPHERE;
    this.sunlight.value.copy(fogHazeLight).multiplyScalar(lights.openness);
    this.hasSun = lights.hasShadows && luma(this.sunlight.value) > 1e-3;
    const { x: lamps, y: glints } = STREET_LIGHT_UNIFORMS.stState.value;
    this.hasLamps = lamps + glints > 0;
    this.hasBeams = lights.headlamps.some((l) => l.intensity > 0);
    const extinction =
      lights.street === undefined ? 0 : mistExtinction(ATMOSPHERE.fogHaze.y, lights.openness);
    const phase = ((lights.moment ?? 0) % 576000) * ((2 * Math.PI) / 576000);
    this.mist.value.set(lights.street ?? 0, phase, extinction);
  }

  /** Nothing under a dry overcast sky by day (in the rain the cars' lamps are lit), nor with 画質 なし: the street's depth is not kept then. */
  isActive(): boolean {
    if (GRAPHICS.settings.streetAir === "off" || !this.camera) return false;
    return this.hasSun || this.hasLamps || this.hasBeams || this.mist.value.z > 0;
  }

  /** Built even where nothing is lit yet: the lamps come on in the middle of a drive. */
  async precompile(): Promise<void> {
    const r = this.renderer;
    r.setRenderTarget(this.raw);
    const march = r.compileAsync(this.marchQuad, this.marchQuad.camera);
    r.setRenderTarget(this.smooth);
    await Promise.all([march, r.compileAsync(this.smoothQuad, this.smoothQuad.camera)]);
  }

  prepare(_street: Texture): void {
    const setting = GRAPHICS.settings.streetAir;
    if (setting === "off" || !this.camera || !this.lights) return;
    const mode = MODES[setting];
    this.renderer.getDrawingBufferSize(this.size);
    const width = Math.max(1, Math.ceil(this.size.x / mode.divisor));
    const height = Math.max(1, Math.ceil(this.size.y / mode.divisor));
    this.raw.setSize(width, height);
    this.smooth.setSize(width, height);
    this.divisor.value = mode.divisor;
    this.steps.value.set(mode.shaft, mode.glow, mode.beam);
    this.placeCamera(this.camera);
    this.placeAir();
    this.placeBeams(this.lights.headlamps);
    this.marchQuad.sun = this.hasSun ? this.lights.sun : null;
    if (!this.hasSun) this.sunlight.value.set(0, 0, 0);
    this.renderer.setRenderTarget(this.raw);
    this.marchQuad.render(this.renderer);
    this.renderer.setRenderTarget(this.smooth);
    this.smoothQuad.render(this.renderer);
  }

  private placeCamera(camera: Camera): void {
    const world = camera.matrixWorld.elements;
    const p = camera.projectionMatrix.elements;
    this.eye.value.set(world[12], world[13], world[14]);
    this.right.value.set(world[0], world[1], world[2]).multiplyScalar(1 / p[0]);
    this.up.value.set(world[4], world[5], world[6]).multiplyScalar(1 / p[5]);
    this.ahead.value.set(-world[8], -world[9], -world[10]);
    this.lens.value.set(p[10], p[14]);
  }

  private placeAir(): void {
    const { fogHaze, fogAtmo } = ATMOSPHERE;
    const thinning = Math.exp(-Math.max(0, this.eye.value.y - fogAtmo.z) / fogAtmo.y);
    this.haze.value.copy(fogHaze).multiplyScalar(thinning);
    // The streets' own haze lies in the streets: a camera high over them looks through less of it.
    this.extra.value.set(streetHaze(fogHaze.y, STREET_VISIBILITY), streetHaze(fogHaze.y, NIGHT_VISIBILITY));
  }

  private placeBeams(headlamps: readonly SpotLight[]): void {
    const lit = headlamps.filter((l) => l.intensity > 0).slice(0, this.beamAt.length);
    this.beams.value = lit.length;
    for (const [i, lamp] of lit.entries()) {
      const from = tmp.setFromMatrixPosition(lamp.matrixWorld);
      const at = this.beamAt[i].set(from.x, from.y, from.z, lamp.distance);
      const aim = tmp.setFromMatrixPosition(lamp.target.matrixWorld);
      aim.set(aim.x - at.x, aim.y - at.y, aim.z - at.z).normalize();
      this.beamAim[i].set(aim.x, aim.y, aim.z, Math.cos(lamp.angle));
      const { r, g, b } = lamp.color;
      const inner = Math.cos(lamp.angle * (1 - lamp.penumbra));
      this.beamColour[i].set(r * lamp.intensity, g * lamp.intensity, b * lamp.intensity, inner);
      this.beamDecay.value = lamp.decay;
    }
  }

  /** The street under the air's light: brighter in lit air, darker in shaded air, never below black. */
  build(street: TextureNode): V4 {
    return Fn(() => {
      const base = street.sample(screenUV).toVar();
      const here = this.metres(this.depth.load(floor(screenUV.mul(screenSize)))).toVar();
      // The four pixels of the march around this one, weighed by how near they are on the picture
      // and in depth: beside a pole the air behind it is not taken for the air in front.
      const count = screenSize.div(this.divisor);
      const at = screenUV.mul(count).sub(0.5).toVar();
      const corner = floor(at).toVar();
      const part = fract(at).toVar();
      const sum = vec4(0).toVar();
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const texel = this.smoothTexture
          .sample(corner.add(vec2(dx + 0.5, dy + 0.5)).div(count))
          .level(float(0));
        const near = (dx ? part.x : part.x.oneMinus()).mul(dy ? part.y : part.y.oneMinus());
        const air = texel.toVar();
        // A twig thinner than the march's pixels has only the sky beside it: of the light along that
        // longer way it gets its own share.
        const share = min(min(here, SHAFT_REACH).div(max(min(air.w, SHAFT_REACH), 0.1)), 1);
        // The floor: with sky here and walls all round, the four's own average, not none.
        const weight = near.add(1e-3).mul(alike(air.w, here).add(1e-4));
        sum.addAssign(vec4(air.rgb.mul(share), 1).mul(weight));
      }
      const light = sum.rgb.div(max(sum.w, 1e-6));
      const through = base.rgb.toVar();
      If(this.mist.z.greaterThan(0), () => {
        const ray = this.viewRay(screenUV);
        const reach = min(here.mul(length(ray)), SHAFT_REACH);
        const delta = ray.mul(reach.div(length(ray))).toVar();
        // Three midpoints for the slow-changing extinction. Keep the full-resolution
        // depth here so the fog behind a sign or a windscreen pillar stays behind it.
        const column = this.density(this.eye.add(delta.mul(1 / 6)))
          .add(this.density(this.eye.add(delta.mul(0.5))))
          .add(this.density(this.eye.add(delta.mul(5 / 6))));
        const transmission = exp(column.mul(reach).mul(this.mist.z).div(-3));
        through.assign(mix(FOG_UNIFORMS.around, base.rgb, transmission));
      });
      return vec4(min(max(through.add(light), vec3(0)), vec3(HALF_MAX)), base.a);
    })();
  }

  private viewRay(uv: Node<"vec2">) {
    return this.ahead
      .add(this.right.mul(uv.x.mul(2).sub(1)))
      .add(this.up.mul(uv.y.mul(-2).add(1)))
      .toVar();
  }

  /** Two crossing fronts of mist, in the city's frame. Integer wave numbers
   * make the 576 m origin wrap and the wind clock wrap continuous. */
  private density(point: V3) {
    const x = dot(cityEast, point)
      .add(cityOrigin.x)
      .mul((2 * Math.PI) / 576);
    const z = dot(citySouth, point)
      .add(cityOrigin.z)
      .mul((2 * Math.PI) / 576);
    const height = point.y.sub(this.mist.x).toVar();
    const low = smoothstep(0.5, 17, height).oneMinus();
    const gust = cos(x.mul(5).add(z.mul(3)).add(height.mul(0.21)).sub(this.mist.y.mul(5)));
    const wake = cos(z.mul(11).sub(x.mul(3)).sub(height.mul(0.35)).add(this.mist.y.mul(3)));
    return low.mul(gust.mul(0.32).add(wake.mul(0.18)).add(0.52));
  }

  private localHaze(point: V3, haze: F) {
    const local = haze.toVar();
    If(this.mist.z.greaterThan(0), () => {
      local.addAssign(this.density(point).mul(this.mist.z));
    });
    return local;
  }

  /** How far ahead of the camera (m) a depth lies. */
  private metres(depth: F): F {
    return metresAhead(depth, this.lens);
  }

  /** The average over the sixteen offsets of the march, of the pixels at one depth. */
  private buildSmooth(): V4 {
    return Fn(() => averageOffsets(this.rawTexture))();
  }

  private buildMarch(): V4 {
    return Fn(() => {
      const pixel = floor(screenUV.mul(screenSize)).toVar();
      const depth = this.metres(this.depth.load(pixel.mul(this.divisor))).toVar();
      // The ray through the picture's pixel whose depth was read.
      const uv = pixel.mul(this.divisor).add(0.5).div(screenSize.mul(this.divisor));
      const ray = this.viewRay(uv);
      const perMetre = length(ray).toVar();
      const direction = ray.div(perMetre).toVar();
      const distance = depth.mul(perMetre).toVar();
      const offset = offsetNode(pixel).toVar();
      const light = vec3(0).toVar();
      If(this.sunlight.y.greaterThan(0), () => {
        light.addAssign(this.shafts(direction, distance, offset));
      });
      const { stState } = STREET_LIGHT_UNIFORMS;
      If(stState.x.add(stState.y).add(this.beams).greaterThan(0), () => {
        // One extinction for all colours: a lamp's glow keeps the lamp's colour.
        const haze = this.haze.y.mul(this.extra.y.add(1)).toVar();
        light.addAssign(this.lampGlow(direction, distance, offset, haze));
        light.addAssign(this.beamLight(direction, distance, offset, haze));
      });
      return vec4(light, depth);
    })();
  }

  /** The haze's sunlight along the ray, by the shadow map (shaftWeight). */
  private shafts(direction: V3, distance: F, offset: F): V3 {
    const reach = min(distance, SHAFT_REACH).toVar();
    const step = reach.div(this.steps.x).toVar();
    const extra = this.extra.x;
    const sum = float(0).toVar();
    // Thicker air shades itself: what is left of the light on its way to the eye.
    const thickness = this.haze.y.mul(extra.add(1)).toVar();
    const opticalDepth = float(0).toVar();
    Loop({ start: int(0), end: this.steps.x.toInt(), type: "int", condition: "<" }, ({ i }) => {
      const x = i.toFloat().add(offset).mul(step).toVar();
      const point = this.eye.add(direction.mul(x)).toVar();
      const lit = sunVisibility(point).toVar();
      const local = this.localHaze(point, thickness);
      const layer = local.sub(thickness).div(max(this.haze.y, 1e-7));
      const fade = smoothstep(SHAFT_FADE_FROM, SHAFT_REACH, x).oneMinus();
      const weight = extra.add(layer).mul(fade).mul(lit).sub(lit.oneMinus().mul(SHADE_TAKEN));
      const depth = opticalDepth.add(local.mul(offset).mul(step));
      sum.addAssign(weight.mul(exp(depth.negate())));
      opticalDepth.addAssign(local.mul(step));
    });
    const phase = phaseNode(dot(direction, FOG_UNIFORMS.sun));
    return this.sunlight.mul(this.haze).mul(phase).mul(sum.mul(step));
  }

  /**
   * The lamps' light scattered to the eye. The samples are spread evenly by the angle they are seen
   * under from the lamp (equiangular sampling), which takes the 1/d² of its light out of the sum: a few of
   * them give the glow close to a lamp and far from it alike.
   */
  private lampGlow(direction: V3, distance: F, offset: F, haze: F): V3 {
    const { stState, stLight, stColor } = STREET_LIGHT_UNIFORMS;
    const lamps = stState.x.toInt().toVar();
    const count = this.steps.y;
    const total = vec3(0).toVar();
    Loop({ start: int(0), end: stState.x.add(stState.y).toInt(), type: "int", condition: "<" }, ({ i }) => {
      const source = stLight.element(i).toVar();
      const colour = stColor.element(i).toVar();
      const to = source.xyz.sub(this.eye).toVar();
      const along = dot(to, direction).toVar();
      const aside = sqrt(max(dot(to, to).sub(along.mul(along)), LENS_RADIUS * LENS_RADIUS)).toVar();
      const strength = source.w.mul(haze).div(aside).toVar();
      If(strength.greaterThan(GLOW_FROM), () => {
        const from = atan(along.negate().div(aside)).toVar();
        const span = atan(distance.sub(along).div(aside)).sub(from).toVar();
        const isLamp = i.lessThan(lamps);
        const sum = float(0).toVar();
        Loop({ start: int(0), end: count.toInt(), type: "int", condition: "<" }, ({ i: k }) => {
          const angle = from.add(span.mul(k.toFloat().add(offset).div(count))).toVar();
          const away = aside.div(max(cos(angle), 1e-3)).toVar();
          // tan by the angle's sine and cosine: x = along + aside · tan(angle).
          const x = along.add(aside.mul(tan(angle))).toVar();
          const toLamp = to.sub(direction.mul(x)).div(away).toVar();
          const drop = toLamp.y.mul(away);
          // A deck's lamp lights its deck and not the street under it (streetLights.ts lightDepth).
          const isReached = colour.w.lessThanEqual(0).or(drop.lessThan(colour.w));
          const shape = select(isLamp, select(isReached, luminaireNode(toLamp.y), float(0)), float(1));
          const local = this.localHaze(this.eye.add(direction.mul(x)), haze);
          const left = exp(local.mul(x.add(away)).negate());
          sum.addAssign(
            shape
              .mul(local)
              .mul(left)
              .mul(phaseNode(dot(toLamp, direction))),
          );
        });
        const whole = smoothstep(GLOW_FROM, GLOW_FULL, strength);
        total.addAssign(colour.xyz.mul(source.w.div(aside).mul(span).mul(sum.div(count)).mul(whole)));
      });
    });
    return total.mul(GLOW_GAIN);
  }

  /** The player's headlamps in the air ahead, sampled closer together near the eye. */
  private beamLight(direction: V3, distance: F, offset: F, haze: F): V3 {
    const at = uniformArray<"vec4">(this.beamAt, "vec4");
    const aim = uniformArray<"vec4">(this.beamAim, "vec4");
    const colour = uniformArray<"vec4">(this.beamColour, "vec4");
    const total = vec3(0).toVar();
    If(this.beams.greaterThan(0), () => {
      const count = this.steps.z;
      const ratio = max(min(distance, BEAM_REACH).div(BEAM_FROM), 1).toVar();
      Loop({ start: int(0), end: count.toInt(), type: "int", condition: "<" }, ({ i }) => {
        const x = pow(ratio, i.toFloat().add(offset).div(count)).mul(BEAM_FROM).toVar();
        const point = this.eye.add(direction.mul(x)).toVar();
        const local = this.localHaze(point, haze);
        const left = exp(local.mul(x).negate()).mul(x).mul(local).toVar();
        Loop({ start: int(0), end: this.beams.toInt(), type: "int", condition: "<" }, ({ i: k }) => {
          const lamp = at.element(k).toVar();
          const pointing = aim.element(k).toVar();
          const light = colour.element(k).toVar();
          const to = lamp.xyz.sub(point).toVar();
          const away = max(length(to), 0.3).toVar();
          const toLamp = to.div(away).toVar();
          // The spotlight as the surfaces are lit by it (src/gpu/program.ts).
          const cone = smoothstep(pointing.w, light.w, dot(toLamp, pointing.xyz).negate());
          const near = away.div(lamp.w);
          const near2 = near.mul(near);
          const window = max(near2.mul(near2).oneMinus(), 0);
          const gain = cone.mul(window).mul(window).div(pow(away, this.beamDecay));
          total.addAssign(light.xyz.mul(gain.mul(left).mul(phaseNode(dot(toLamp, direction)))));
        });
      });
      total.mulAssign(log(ratio).div(count).mul(BEAM_GAIN));
    });
    return total;
  }
}

/** The haze's phase function by the cosine between the light's way and the way to the eye, with EVEN_SHARE of it even. */
function phaseNode(c: F): F {
  const g2 = HAZE_G * HAZE_G;
  const x = float(1 + g2).sub(c.mul(2 * HAZE_G));
  const forward = inverseSqrt(x)
    .div(x)
    .mul((1 - g2) / (4 * Math.PI));
  return mix(forward, float(1 / (4 * Math.PI)), EVEN_SHARE);
}
