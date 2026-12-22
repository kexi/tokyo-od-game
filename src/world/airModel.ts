import { type Rgb, SKY_SATURATION, skyShown, WARM_POWER, WARM_SATURATION } from "./skyLight";

/**
 * The air over Tokyo as a scattering medium, in numbers (no renderer), after Hillaire 2020 ("A
 * Scalable and Production Ready Sky and Atmosphere Rendering Technique"): molecules (Rayleigh), haze
 * (Mie, from the observed visibility) and ozone (absorption only), single scattering along the ray
 * and all further orders as one isotropic term (the multiple-scattering table below).
 *
 * Two users: skyView.ts marches the same medium on the GPU for the sky's picture, and atmosphere.ts
 * takes `airlight` for the haze between the eye and the city. Both read one medium, so the far city
 * fades into the very colour the sky has behind it. tests/airModel.test.ts holds the closed forms
 * here to a brute-force integral.
 *
 * Units: metres, and the scene's radiance (SUN_ABOVE_AIR is the sun's light before the air).
 */

/** Earth's mean radius and the height where the air is taken to end (m). */
export const EARTH_RADIUS = 6_371_000;
export const AIR_TOP = 100_000;

/** Rayleigh scattering at sea level (1/m) for red, green and blue (680, 550, 440 nm), Bruneton 2017. */
export const RAYLEIGH: Rgb = { r: 5.802e-6, g: 13.558e-6, b: 33.1e-6 };
/** Rayleigh's scale height (m). */
export const RAYLEIGH_HEIGHT = 8000;
/**
 * Ozone's absorption at its densest (1/m): what makes the twilight sky blue. Green is Bruneton 2017's.
 * Its red (0.65e-6) is for 680 nm, past the Chappuis band, and leaves the blue hour magenta; a screen's
 * red is near 610 nm, where the band peaks, so red and blue are the band's averages over the screen's
 * primaries (our estimate from the band's shape, about 1.25 and 0.1 of the green).
 */
export const OZONE: Rgb = { r: 2.3e-6, g: 1.881e-6, b: 0.2e-6 };
/** Ozone's layer: densest at OZONE_CENTRE, falling linearly to nothing OZONE_HALF above and below. */
export const OZONE_CENTRE = 25_000;
export const OZONE_HALF = 15_000;
/** The least squared cosine at which a ray crosses it (see ozoneAbove). */
export const OZONE_LEVEL = 7e-4;
/** The haze's forward scattering (Henyey–Greenstein's g) and the share of its extinction it scatters. */
export const HAZE_G = 0.76;
export const HAZE_ALBEDO = 0.92;
/** The haze's extinction against its green one: Ångström's exponent 1.3 (fine urban aerosol)… */
export const HAZE_TINT: Rgb = { r: 0.759, g: 1, b: 1.337 };
/** The ground's albedo (a city from above). */
export const GROUND_ALBEDO = 0.15;

type Rgb3 = [number, number, number];
const CHANNELS = [0, 1, 2] as const;
const asRgb = (v: Rgb3): Rgb => ({ r: v[0], g: v[1], b: v[2] });
const list = (c: Rgb): Rgb3 => [c.r, c.g, c.b];
const rayleigh = list(RAYLEIGH);
const ozone = list(OZONE);

/** The medium for one weather: the haze's extinction at the ground (1/m, by channel) and scale height. */
export type Air = { haze: Rgb3; hazeHeight: number };

/**
 * The air whose green extinction at the ground is `extinction` (Koschmieder's σ₀, molecules and haze
 * together). `grey` 0: the haze's colour is HAZE_TINT's; 1: none (rain and fog drops).
 */
export function airFor(extinction: number, hazeHeight: number, grey: number): Air {
  const haze = Math.max(extinction - RAYLEIGH.g, 1e-7);
  const at = (c: number) => haze * (c + (1 - c) * grey);
  return { haze: [at(HAZE_TINT.r), at(HAZE_TINT.g), at(HAZE_TINT.b)], hazeHeight };
}

/** exp(z²)·erfc(z) for z ≥ 0 within 0.7 %: exact at 0, and 1/(z√π) far out. */
export function erfcx(z: number): number {
  const a = 2 - (2 - 4 / Math.PI) / Math.pow(1 + z, 1.25);
  return 2 / Math.sqrt(Math.PI) / (z + Math.sqrt(z * z + a));
}

/**
 * Air mass from height h along a ray whose zenith angle has cosine μ ≥ 0, for a density
 * exp(−h/H): the path's column in units of H·exp(−h/H) (Chapman's function), 1 overhead.
 */
const chapman = (x: number, mu: number) => Math.sqrt((Math.PI * x) / 2) * erfcx(mu * Math.sqrt(x / 2));

/** The column (m, at sea level's density) of an exp(−h/H) layer from h to space along μ. */
export function layerColumn(h: number, mu: number, height: number): number {
  const r = EARTH_RADIUS + h;
  const up = height * Math.exp(-h / height) * chapman(r / height, Math.abs(mu));
  if (mu >= 0) return up;
  // Down to the lowest point of the ray and up again: twice the level ray from there, less the part
  // behind.
  const low = r * Math.sqrt(1 - mu * mu);
  const level = height * Math.exp(-(low - EARTH_RADIUS) / height) * chapman(low / height, 0);
  return 2 * level - up;
}

/** The ozone above h along μ ≥ 0 (m, at its densest): a thin shell at OZONE_CENTRE, as much as is left. */
function ozoneAbove(h: number, mu: number): number {
  const s = (EARTH_RADIUS + Math.min(h, OZONE_CENTRE)) / (EARTH_RADIUS + OZONE_CENTRE);
  // The floor is the slant of a level ray inside the layer, which is not thin to it.
  const slant = 1 / Math.sqrt(Math.max(1 - s * s * (1 - mu * mu), OZONE_LEVEL));
  const above = Math.min(1, Math.max(0, (OZONE_CENTRE + OZONE_HALF - h) / (2 * OZONE_HALF)));
  return OZONE_HALF * slant * above * above * (3 - 2 * above);
}

/**
 * The column of ozone (m, at its densest) from h to space along μ. A ray that dips below the horizon,
 * as the sun's to the high air after sunset, crosses the layer going down and coming up: that long way
 * through it is what makes the blue hour blue.
 */
export function ozoneColumn(h: number, mu: number): number {
  if (mu >= 0) return ozoneAbove(h, mu);
  const low = (EARTH_RADIUS + h) * Math.sqrt(1 - mu * mu) - EARTH_RADIUS;
  return 2 * ozoneAbove(Math.max(low, 0), 0) - ozoneAbove(h, -mu);
}

/** How much of the sun's light reaches height h, the sun's zenith cosine μ there; 0 in Earth's shadow. */
export function sunThrough(air: Air, h: number, mu: number): Rgb3 {
  // Held at 0: rounding can take μ a hair past −1.
  const isShadowed = mu < 0 && (EARTH_RADIUS + h) * Math.sqrt(Math.max(0, 1 - mu * mu)) < EARTH_RADIUS;
  if (isShadowed) return [0, 0, 0];
  const molecules = layerColumn(h, mu, RAYLEIGH_HEIGHT);
  const haze = layerColumn(h, mu, air.hazeHeight);
  const o3 = ozoneColumn(h, mu);
  const at = (c: 0 | 1 | 2) => Math.exp(-(rayleigh[c] * molecules + air.haze[c] * haze + ozone[c] * o3));
  return [at(0), at(1), at(2)];
}

/** Rayleigh's phase function (1/sr) at the cosine of the angle from the sun. */
export const rayleighPhase = (c: number) => (3 / (16 * Math.PI)) * (1 + c * c);
/** The haze's (Henyey–Greenstein). */
export const hazePhase = (c: number) =>
  (1 - HAZE_G * HAZE_G) / (4 * Math.PI * Math.pow(1 + HAZE_G * HAZE_G - 2 * HAZE_G * c, 1.5));

/** The medium at a height: scattering by kind and the whole extinction, by channel (1/m). */
function mediumAt(air: Air, h: number) {
  const molecules = Math.exp(-h / RAYLEIGH_HEIGHT);
  const haze = Math.exp(-h / air.hazeHeight);
  const o3 = Math.max(0, 1 - Math.abs(h - OZONE_CENTRE) / OZONE_HALF);
  const scatterR: Rgb3 = [0, 0, 0];
  const scatterM: Rgb3 = [0, 0, 0];
  const extinction: Rgb3 = [0, 0, 0];
  for (const c of CHANNELS) {
    scatterR[c] = rayleigh[c] * molecules;
    scatterM[c] = air.haze[c] * haze * HAZE_ALBEDO;
    extinction[c] = scatterR[c] + air.haze[c] * haze + ozone[c] * o3;
  }
  return { scatterR, scatterM, extinction };
}

/** How far a ray from height h along μ goes before space, or the ground (m). */
export function rayLength(h: number, mu: number): { length: number; isGround: boolean } {
  const r = EARTH_RADIUS + h;
  const b = r * mu;
  const toGround = b * b - (r * r - EARTH_RADIUS * EARTH_RADIUS);
  const isGround = mu < 0 && toGround >= 0;
  if (isGround) return { length: Math.max(0, -b - Math.sqrt(toGround)), isGround };
  const top = EARTH_RADIUS + AIR_TOP;
  return { length: -b + Math.sqrt(Math.max(0, b * b - (r * r - top * top))), isGround };
}

/**
 * The table of all scattering after the first (Hillaire's Ψ), per unit of sunlight above the air: by the
 * sun's zenith cosine (columns) and the height (rows). It changes only with the weather's haze.
 */
export const MULTI = { columns: 24, rows: 8, top: 40_000 } as const;
/** Column 0–1 of a sun cosine: fine about the horizon, where the light changes fastest. */
export const multiU = (mu: number) => 0.5 + 0.5 * Math.sign(mu) * Math.sqrt(Math.abs(mu));
const multiMu = (u: number) => Math.sign(u - 0.5) * (2 * u - 1) ** 2;
/** Row 0–1 of a height: fine near the ground. */
export const multiV = (h: number) => Math.sqrt(Math.min(1, Math.max(0, h) / MULTI.top));

const MULTI_POLAR = 6;
const MULTI_AZIMUTH = 3;
const MULTI_STEPS = 10;

/** One row of the table (rgb triples): split so that a weather change costs a row a frame. */
export function multiRow(air: Air, row: number): Float32Array {
  const out = new Float32Array(MULTI.columns * 3);
  const h = Math.max(1, (row / (MULTI.rows - 1)) ** 2 * MULTI.top);
  for (let i = 0; i < MULTI.columns; i++) {
    const muSun = multiMu(i / (MULTI.columns - 1));
    const sinSun = Math.sqrt(1 - muSun * muSun);
    const second: Rgb3 = [0, 0, 0];
    const share: Rgb3 = [0, 0, 0];
    for (let p = 0; p < MULTI_POLAR; p++) {
      const mu = 1 - (2 * (p + 0.5)) / MULTI_POLAR;
      const sin = Math.sqrt(1 - mu * mu);
      for (let a = 0; a < MULTI_AZIMUTH; a++) {
        const x = sin * Math.cos((Math.PI * (a + 0.5)) / MULTI_AZIMUTH);
        addPath(air, h, mu, x, muSun, sinSun, second, share);
      }
    }
    const directions = MULTI_POLAR * MULTI_AZIMUTH;
    for (const c of CHANNELS) out[i * 3 + c] = second[c] / directions / (1 - share[c] / directions);
  }
  return out;
}

/**
 * Along one direction (μ up, x towards the sun's azimuth): the light scattered once towards the
 * start as if isotropic, the ground's bounce, and the share of light that scatters on the way.
 */
function addPath(
  air: Air,
  h: number,
  mu: number,
  x: number,
  muSun: number,
  sinSun: number,
  light: Rgb3,
  share: Rgb3,
): void {
  const { length, isGround } = rayLength(h, mu);
  const r = EARTH_RADIUS + h;
  const through: Rgb3 = [1, 1, 1];
  let before = 0;
  for (let i = 1; i <= MULTI_STEPS; i++) {
    const end = length * (i / MULTI_STEPS) ** 2;
    const t = (before + end) / 2;
    const step = end - before;
    before = end;
    const here = Math.sqrt(r * r + t * t + 2 * r * mu * t);
    const m = mediumAt(air, here - EARTH_RADIUS);
    const sunMu = (r * muSun + t * (mu * muSun + x * sinSun)) / here;
    const sun = sunThrough(air, here - EARTH_RADIUS, sunMu);
    for (const c of CHANNELS) {
      const scatter = m.scatterR[c] + m.scatterM[c];
      const kept = Math.exp(-m.extinction[c] * step);
      const lit = (through[c] * scatter * (1 - kept)) / m.extinction[c];
      light[c] += (lit * sun[c]) / (4 * Math.PI);
      share[c] += lit;
      through[c] *= kept;
    }
  }
  if (!isGround) return;
  const sunMu = (r * muSun + length * (mu * muSun + x * sinSun)) / EARTH_RADIUS;
  if (sunMu <= 0) return;
  const sun = sunThrough(air, 0, sunMu);
  for (const c of CHANNELS) light[c] += (through[c] * sun[c] * sunMu * GROUND_ALBEDO) / Math.PI;
}

/** The whole table (rgb triples, rows from the ground up). */
export function multiTable(air: Air): Float32Array {
  const out = new Float32Array(MULTI.columns * MULTI.rows * 3);
  for (let row = 0; row < MULTI.rows; row++) out.set(multiRow(air, row), row * MULTI.columns * 3);
  return out;
}

/** The table read as the shader's texture is (bilinear). */
export function multiAt(table: Float32Array, h: number, muSun: number): Rgb3 {
  const x = multiU(muSun) * (MULTI.columns - 1);
  const y = multiV(h) * (MULTI.rows - 1);
  const x0 = Math.min(MULTI.columns - 2, Math.floor(x));
  const y0 = Math.min(MULTI.rows - 2, Math.floor(y));
  const at = (i: number, j: number, c: number) => table[(j * MULTI.columns + i) * 3 + c] ?? 0;
  const read = (c: 0 | 1 | 2) => {
    const low = at(x0, y0, c) * (1 - x + x0) + at(x0 + 1, y0, c) * (x - x0);
    const high = at(x0, y0 + 1, c) * (1 - x + x0) + at(x0 + 1, y0 + 1, c) * (x - x0);
    return low * (1 - y + y0) + high * (y - y0);
  };
  return [read(0), read(1), read(2)];
}

/**
 * What the air itself shines with near the eye, however much of it there is (radiance per unit of
 * sunlight): the haze between the eye and a far wall takes this colour in the end. Towards a direction
 * at cosine c from the sun it is molecules·rayleighPhase(c) + haze·hazePhase(c) + around.
 *
 * Why a closed form and not a volume texture (Hillaire's aerial perspective): within the 30 km that
 * are drawn, near the ground, the medium and its light hardly change along the ray, and there the
 * integral is this times 1 − exp(−τ). It costs the materials no texture and no pass.
 */
export type Airlight = { molecules: Rgb; haze: Rgb; around: Rgb };

export function airlight(air: Air, table: Float32Array, h: number, muSun: number): Airlight {
  const m = mediumAt(air, h);
  const sun = sunThrough(air, h, muSun);
  const further = multiAt(table, h, muSun);
  const by = (f: (c: 0 | 1 | 2) => number) => asRgb([f(0), f(1), f(2)]);
  return {
    molecules: by((c) => (sun[c] * m.scatterR[c]) / m.extinction[c]),
    haze: by((c) => (sun[c] * m.scatterM[c]) / m.extinction[c]),
    around: by((c) => (further[c] * (m.scatterR[c] + m.scatterM[c])) / m.extinction[c]),
  };
}

/** Steps of the sky's march (the shader's too): quadratic, so the first ones are ~1 km long. */
export const SKY_STEPS = 32;

/**
 * The sky's radiance per unit of sunlight from height h, along μ (its cosine from the zenith) at
 * cosine c from the sun, and what comes through the whole air there (green).
 */
export function skyRadiance(
  air: Air,
  table: Float32Array,
  h: number,
  mu: number,
  muSun: number,
  c: number,
  steps = SKY_STEPS,
): { light: Rgb; through: number } {
  const { length } = rayLength(h, Math.max(mu, 0));
  const r = EARTH_RADIUS + h;
  const up = Math.max(mu, 0);
  const light: Rgb3 = [0, 0, 0];
  const through: Rgb3 = [1, 1, 1];
  const phaseR = rayleighPhase(c);
  const phaseM = hazePhase(c);
  let before = 0;
  for (let i = 1; i <= steps; i++) {
    const end = length * (i / steps) ** 2;
    const t = (before + end) / 2;
    const step = end - before;
    before = end;
    const here = Math.sqrt(r * r + t * t + 2 * r * up * t);
    const height = here - EARTH_RADIUS;
    const m = mediumAt(air, height);
    const sunMu = (r * muSun + t * c) / here;
    const sun = sunThrough(air, height, sunMu);
    const further = multiAt(table, height, sunMu);
    for (const k of CHANNELS) {
      const source =
        sun[k] * (m.scatterR[k] * phaseR + m.scatterM[k] * phaseM) +
        further[k] * (m.scatterR[k] + m.scatterM[k]);
      const kept = Math.exp(-m.extinction[k] * step);
      light[k] += (through[k] * source * (1 - kept)) / m.extinction[k];
      through[k] *= kept;
    }
  }
  return { light: asRgb(light), through: through[1] };
}

/** The sky's light on level ground per unit of sunlight (irradiance), from a coarse sweep of the dome. */
export function skyIrradiance(air: Air, table: Float32Array, muSun: number): Rgb {
  const polar = 8;
  const azimuth = 6;
  const sinSun = Math.sqrt(1 - muSun * muSun);
  const sum: Rgb3 = [0, 0, 0];
  for (let p = 0; p < polar; p++) {
    // Even in sin²: each ring brings the same share of the cosine-weighted dome.
    const mu = Math.sqrt(1 - (p + 0.5) / polar);
    const sin = Math.sqrt(1 - mu * mu);
    for (let a = 0; a < azimuth; a++) {
      const c = mu * muSun + sin * sinSun * Math.cos((Math.PI * (a + 0.5)) / azimuth);
      const { light } = skyRadiance(air, table, 0, mu, muSun, c, 16);
      sum[0] += light.r;
      sum[1] += light.g;
      sum[2] += light.b;
    }
  }
  const k = Math.PI / (polar * azimuth);
  return { r: sum[0] * k, g: sum[1] * k, b: sum[2] * k };
}

/**
 * The sun's light before the air, in the scene's units: with it, the light that comes through the
 * air of a clear day with the sun at 50° is the DirectionalLight's (skyLight.ts sunIntensity, 4.8), so
 * the sky stands in its true proportion to the ground the sun lights.
 */
export const SUN_ABOVE_AIR = 6.8;
/** The clear day the adaptation is worked out for: 25 km visibility, haze 1.1 km high. */
const CLEAR = { extinction: 3.912 / 25_000, hazeHeight: 1100 } as const;
const NOON = 50;
/** Below this the sun lights no air worth drawing (and the ratio of two tiny numbers is no gain). */
const LAST_LIGHT = -9;

/** How warm a colour is, 0 (white or blue) – 1 (a low sun's red). */
export const WARM = { from: 0.2, to: 0.9 } as const;

/**
 * A clear-sky colour as it is shown, its luminance kept (the shader's too): a blue one SKY_SATURATION
 * times as far from grey; a low sun's by WARM_SATURATION and WARM_POWER, as the eye adapts to it.
 */
export function shownColour(c: Rgb): Rgb {
  const grey = luminance(c);
  if (grey <= 0) return { r: 0, g: 0, b: 0 };
  const share = Math.min(1, Math.max(0, ((c.r - c.b) / (c.r + c.b) - WARM.from) / (WARM.to - WARM.from)));
  const warm = share * share * (3 - 2 * share);
  const saturation = SKY_SATURATION + (WARM_SATURATION - SKY_SATURATION) * warm;
  const power = 1 + (WARM_POWER - 1) * warm;
  const at = (v: number) => Math.pow(Math.max(0, 1 + (v / grey - 1) * saturation), power);
  const shown = { r: at(c.r), g: at(c.g), b: at(c.b) };
  const scale = grey / luminance(shown);
  return { r: shown.r * scale, g: shown.g * scale, b: shown.b * scale };
}

const luminance = (c: Rgb) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const sinDeg = (deg: number) => Math.sin((deg * Math.PI) / 180);
let clear: { air: Air; table: Float32Array; noon: number } | null = null;
const gains = new Map<number, number>();

/** The adaptation at a whole degree of elevation: kept, for each is a sweep of the dome (~1 ms). */
function gainAt(degree: number): number {
  const known = gains.get(degree);
  if (known !== undefined) return known;
  if (!clear) {
    const air = airFor(CLEAR.extinction, CLEAR.hazeHeight, 0);
    const table = multiTable(air);
    clear = { air, table, noon: luminance(skyIrradiance(air, table, sinDeg(NOON))) };
  }
  const light = luminance(skyIrradiance(clear.air, clear.table, sinDeg(degree))) / clear.noon;
  const gain = skyShown(degree) / light;
  gains.set(degree, gain);
  return gain;
}

/**
 * How far the eye (or a camera) has opened up for a clear sky with the sun at this elevation, 1 at 50°:
 * the sky's true light falls a thousandfold to −6°, and this lifts it to skyShown(). Only the sun's
 * elevation counts, not the weather, so a hazy evening still is a dull one.
 */
export function skyAdaptation(elevation: number): number {
  const at = Math.min(90, Math.max(LAST_LIGHT, elevation));
  const from = Math.min(89, Math.floor(at));
  const t = at - from;
  return Math.exp(Math.log(gainAt(from)) * (1 - t) + Math.log(gainAt(from + 1)) * t);
}
