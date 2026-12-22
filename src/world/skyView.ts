import {
  Data3DTexture,
  DataUtils,
  HalfFloatType,
  NoBlending,
  type Node,
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  Vector3,
  type WebGPURenderer,
} from "../gpu";
import {
  abs,
  acos,
  asin,
  clamp,
  cos,
  dot,
  exp,
  float,
  Fn,
  int,
  inverseSqrt,
  length,
  Loop,
  max,
  mix,
  pow,
  screenUV,
  select,
  sign,
  sin,
  smoothstep,
  sqrt,
  texture,
  texture3D,
  uniform,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import {
  type Air,
  AIR_TOP,
  EARTH_RADIUS,
  HAZE_ALBEDO,
  HAZE_G,
  MULTI,
  multiRow,
  multiTable,
  OZONE,
  OZONE_CENTRE,
  OZONE_HALF,
  OZONE_LEVEL,
  RAYLEIGH,
  RAYLEIGH_HEIGHT,
  SKY_STEPS,
  WARM,
} from "./airModel";
import { type Rgb, SKY_SATURATION, WARM_POWER, WARM_SATURATION } from "./skyLight";

/**
 * The clear sky's picture: the air of airModel.ts marched on the GPU into a small texture by azimuth
 * from the sun and elevation (Hillaire 2020's sky-view table), which the sky dome and the environment
 * map's sky sample. Drawn before the world, and only when the sun, the haze or the eye's height has
 * moved: about twice a second under the game's clock, which turns the sun by 0.04° a second.
 *
 * Why not march in the dome's own shader: 32 steps for every sky pixel, at full resolution and
 * MSAA, for a picture this smooth. Why not a transmittance texture as Hillaire has: layerColumn's closed
 * form is within 1 % of the integral, and it takes any haze without drawing anything again.
 *
 * The shader's functions below are airModel.ts's, line for line (sunThrough, layerColumn, erfcx,
 * skyRadiance); a change goes into both. `just check-webgpu` compares the two on the GPU.
 */
type F = Node<"float">;
type V2 = Node<"vec2">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

export const SKY_VIEW = { width: 192, height: 108 } as const;
/** The multiple-scattering table is stored this many times larger, clear of half float's small end. */
const MULTI_SCALE = 64;

const rgb = (c: Rgb) => vec3(c.r, c.g, c.b);

const erfcx = (z: F): F =>
  float(2 / Math.sqrt(Math.PI)).div(
    z.add(sqrt(z.mul(z).add(float(2).sub(float(2 - 4 / Math.PI).div(pow(z.add(1), 1.25)))))),
  );

/** airModel.ts layerColumn: `r` the distance from Earth's centre, `h` the height, both in metres. */
function layerColumn(r: F, h: F, mu: F, height: F): F {
  const x = r.div(height);
  const chapman = sqrt(x.mul(Math.PI / 2)).mul(erfcx(abs(mu).mul(sqrt(x.mul(0.5)))));
  const up = height.mul(exp(h.negate().div(height))).mul(chapman);
  // Held at the ground: below it the sun is behind the Earth (sunThrough), and the power would overflow.
  const low = max(r.mul(sqrt(max(float(1).sub(mu.mul(mu)), 0))), EARTH_RADIUS);
  const level = height
    .mul(exp(low.sub(EARTH_RADIUS).negate().div(height)))
    .mul(sqrt(low.div(height).mul(Math.PI / 2)));
  return select(mu.greaterThanEqual(0), up, level.mul(2).sub(up));
}

function ozoneAbove(h: F, mu: F): F {
  // 1 − s² in factors (s the ratio of the radii), as a 32-bit float needs it.
  const shell = EARTH_RADIUS + OZONE_CENTRE;
  const below = max(float(OZONE_CENTRE).sub(h), 0).div(shell);
  const s = float(1).sub(below);
  const cos2 = below.mul(s.add(1)).add(s.mul(s).mul(mu).mul(mu));
  const slant = inverseSqrt(max(cos2, OZONE_LEVEL));
  const above = smoothstep(
    0,
    1,
    float(OZONE_CENTRE + OZONE_HALF)
      .sub(h)
      .div(2 * OZONE_HALF),
  );
  return slant.mul(above).mul(OZONE_HALF);
}

function ozoneColumn(r: F, h: F, mu: F): F {
  const low = max(r.mul(sqrt(max(float(1).sub(mu.mul(mu)), 0))).sub(EARTH_RADIUS), 0);
  const above = ozoneAbove(h, abs(mu));
  return select(mu.greaterThanEqual(0), above, ozoneAbove(low, float(0)).mul(2).sub(above));
}

/** airModel.ts shownColour. */
function shownColour(c: V3): V3 {
  const luma = vec3(0.2126, 0.7152, 0.0722);
  const grey = max(dot(c, luma), 1e-9);
  const warm = smoothstep(WARM.from, WARM.to, c.r.sub(c.b).div(max(c.r.add(c.b), 1e-9)));
  const saturated = max(
    c
      .div(grey)
      .sub(1)
      .mul(mix(SKY_SATURATION, WARM_SATURATION, warm))
      .add(1),
    vec3(0),
  );
  const shown = pow(saturated, vec3(mix(1, WARM_POWER, warm))).toVar();
  return shown.mul(grey.div(max(dot(shown, luma), 1e-9)));
}

/** The state the table was drawn for. */
type Drawn = { muSun: number; light: number; height: number; haze: number; hazeHeight: number };

const isMoved = (a: number, b: number, share: number) => Math.abs(a - b) > share * Math.max(a, b);

export class SkyView {
  /** rgb: the sky's radiance (the scene's units); a: what comes through the whole air (green). */
  readonly target = new RenderTarget(SKY_VIEW.width, SKY_VIEW.height, {
    type: HalfFloatType,
    depthBuffer: false,
  });
  /** Unit vector to the sun. */
  readonly sun = uniform(new Vector3(0, 1, 0));
  private readonly picture = texture(this.target.texture);
  private readonly light = uniform(0);
  private readonly height = uniform(0);
  private readonly haze = uniform(new Vector3());
  private readonly hazeHeight = uniform(1000);
  private readonly multi = new Data3DTexture(
    new Uint16Array(MULTI.columns * MULTI.rows * 4),
    MULTI.columns,
    MULTI.rows,
    1,
  );
  private readonly quad: QuadMesh;
  /** The table of further scattering (airModel.ts), and the one being made row by row. */
  table: Float32Array | null = null;
  private tableAir: Air | null = null;
  private pending: { air: Air; rows: Float32Array; next: number } | null = null;
  private drawn: Drawn | null = null;
  /** Draws so far (to check the rate in the console). */
  draws = 0;

  constructor() {
    this.multi.type = HalfFloatType;
    const material = new NodeMaterial();
    material.name = "sky-view";
    material.fragmentNode = this.build();
    material.blending = NoBlending;
    material.depthTest = false;
    material.depthWrite = false;
    material.fog = false;
    this.quad = new QuadMesh(material);
  }

  /**
   * Bring the further-scattering table to this air: at once when there is none or the air jumped (a
   * replay's moment), else a row a frame while the weather turns (the whole table is ~10 ms).
   */
  prepare(air: Air): Float32Array {
    const of = this.tableAir;
    const isJump = !of || isMoved(of.haze[1], air.haze[1], 0.3);
    if (isJump || !this.table) {
      this.pending = null;
      this.install(air, multiTable(air));
      return this.table!;
    }
    const isOld = isMoved(of.haze[1], air.haze[1], 0.04) || isMoved(of.hazeHeight, air.hazeHeight, 0.04);
    if (isOld) this.pending ??= { air, rows: new Float32Array(this.table.length), next: 0 };
    const p = this.pending;
    if (!p) return this.table;
    p.rows.set(multiRow(p.air, p.next), p.next * MULTI.columns * 3);
    p.next++;
    if (p.next === MULTI.rows) {
      this.pending = null;
      this.install(p.air, p.rows);
    }
    return this.table;
  }

  private install(air: Air, table: Float32Array): void {
    this.table = table;
    this.tableAir = air;
    const data = this.multi.image.data;
    for (let i = 0; i < MULTI.columns * MULTI.rows; i++) {
      for (let c = 0; c < 3; c++)
        data[i * 4 + c] = DataUtils.toHalfFloat((table[i * 3 + c] ?? 0) * MULTI_SCALE);
      data[i * 4 + 3] = DataUtils.toHalfFloat(1);
    }
    this.multi.needsUpdate = true;
    this.drawn = null;
  }

  /**
   * Draw the sky again if it has moved: `sun` the unit vector to it, `light` the sunlight above the air
   * in the scene's units, `height` the eye's (m). Call prepare() first.
   */
  update(renderer: WebGPURenderer, air: Air, sun: Vector3, light: number, height: number): void {
    this.sun.value.copy(sun);
    const now = { muSun: sun.y, light, height, haze: air.haze[1], hazeHeight: air.hazeHeight };
    const old = this.drawn;
    const isSame =
      old !== null &&
      // 0.02° of sun.
      Math.abs(old.muSun - now.muSun) < 3.5e-4 &&
      Math.abs(old.height - now.height) < 10 &&
      !isMoved(old.light, light, 0.005) &&
      !isMoved(old.haze, now.haze, 0.005) &&
      !isMoved(old.hazeHeight, now.hazeHeight, 0.005);
    if (isSame) return;
    this.drawn = now;
    this.light.value = light;
    this.height.value = Math.min(Math.max(height, 1), 10_000);
    this.haze.value.set(...air.haze);
    this.hazeHeight.value = air.hazeHeight;
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    renderer.setRenderTarget(target);
    this.draws++;
  }

  /** The sky towards a unit vector (the horizon's for one below it): radiance, and what comes through. */
  at(direction: V3): V4 {
    const flat = direction.xz.div(max(length(direction.xz), 1e-5));
    const sunFlat = this.sun.xz.div(max(length(this.sun.xz), 1e-5));
    const azimuth = acos(clamp(dot(flat, sunFlat), -1, 1)).div(Math.PI);
    const elevation = asin(clamp(direction.y, 0, 1)).div(Math.PI / 2);
    // A level of its own, so that it may be read inside a branch.
    return this.picture.sample(vec2(azimuth, sqrt(elevation))).level(float(0)) as V4;
  }

  /** What reaches a height from the sun at zenith cosine `mu` (airModel.ts sunThrough). */
  private sunThrough(r: F, h: F, mu: F): V3 {
    const molecules = layerColumn(r, h, mu, float(RAYLEIGH_HEIGHT));
    const haze = layerColumn(r, h, mu, this.hazeHeight);
    const depth = rgb(RAYLEIGH)
      .mul(molecules)
      .add(this.haze.mul(haze))
      .add(rgb(OZONE).mul(ozoneColumn(r, h, mu)));
    const low = r.mul(sqrt(max(float(1).sub(mu.mul(mu)), 0)));
    const isLit = select(mu.lessThan(0).and(low.lessThan(EARTH_RADIUS)), float(0), float(1));
    return exp(depth.negate()).mul(isLit);
  }

  private multiAt(h: F, mu: F): V3 {
    const u = sign(mu)
      .mul(sqrt(abs(mu)))
      .mul(0.5)
      .add(0.5);
    const v = sqrt(clamp(h.div(MULTI.top), 0, 1));
    const texel = (at: F, size: number) => at.mul((size - 1) / size).add(0.5 / size);
    const at = vec3(texel(u, MULTI.columns), texel(v, MULTI.rows), 0.5);
    return texture3D(this.multi).sample(at).level(float(0)).rgb.div(MULTI_SCALE);
  }

  /** airModel.ts skyRadiance at each texel. */
  private build(): V4 {
    return Fn(() => {
      const at = screenUV as V2;
      const azimuth = at.x.mul(Math.PI);
      const elevation = at.y.mul(at.y).mul(Math.PI / 2);
      const up = sin(elevation).toVar();
      const muSun = this.sun.y;
      const sinSun = sqrt(max(float(1).sub(muSun.mul(muSun)), 0));
      const c = up
        .mul(muSun)
        .add(cos(elevation).mul(sinSun).mul(cos(azimuth)))
        .toVar();
      const r = this.height.add(EARTH_RADIUS).toVar();
      const b = r.mul(up);
      // top² − r², in factors: the squares are past what a 32-bit float tells apart.
      const rest = float(AIR_TOP)
        .sub(this.height)
        .mul(r.add(EARTH_RADIUS + AIR_TOP));
      const whole = rest.div(b.add(sqrt(b.mul(b).add(rest)))).toVar();
      const phaseR = c
        .mul(c)
        .add(1)
        .mul(3 / (16 * Math.PI))
        .toVar();
      const g2 = HAZE_G * HAZE_G;
      const phaseM = float((1 - g2) / (4 * Math.PI))
        .div(pow(float(1 + g2).sub(c.mul(2 * HAZE_G)), 1.5))
        .toVar();
      const light = vec3(0).toVar();
      const through = vec3(1).toVar();
      Loop({ start: int(0), end: int(SKY_STEPS), type: "int", condition: "<" }, ({ i }) => {
        const from = i.toFloat().div(SKY_STEPS);
        const to = i.toFloat().add(1).div(SKY_STEPS);
        const step0 = whole.mul(from.mul(from));
        const step1 = whole.mul(to.mul(to));
        const t = step0.add(step1).mul(0.5);
        const size = step1.sub(step0);
        const rise = t.mul(t).add(r.mul(up).mul(t).mul(2));
        const here = sqrt(r.mul(r).add(rise));
        // The height from the rise, not from here − R (a metre is the last bit of a 32-bit float there).
        const h = this.height.add(rise.div(here.add(r))).toVar();
        const molecules = exp(h.negate().div(RAYLEIGH_HEIGHT));
        const haze = this.haze.mul(exp(h.negate().div(this.hazeHeight)));
        const o3 = max(float(1).sub(abs(h.sub(OZONE_CENTRE)).div(OZONE_HALF)), 0);
        const scatterR = rgb(RAYLEIGH).mul(molecules);
        const scatterM = haze.mul(HAZE_ALBEDO);
        const extinction = scatterR.add(haze).add(rgb(OZONE).mul(o3));
        const sunMu = r.mul(muSun).add(t.mul(c)).div(here).toVar();
        const sun = this.sunThrough(here, h, sunMu);
        const source = sun
          .mul(scatterR.mul(phaseR).add(scatterM.mul(phaseM)))
          .add(this.multiAt(h, sunMu).mul(scatterR.add(scatterM)));
        const kept = exp(extinction.mul(size).negate());
        light.addAssign(through.mul(source).mul(float(1).sub(kept)).div(extinction));
        through.mulAssign(kept);
      });
      return vec4(shownColour(light).mul(this.light), through.y);
    })();
  }

  dispose(): void {
    this.target.dispose();
    this.multi.dispose();
    this.quad.material.dispose();
  }
}
