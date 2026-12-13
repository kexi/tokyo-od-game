/**
 * Copies of three r186's ACES, AgX and PBR Neutral tone maps (nodes/display/ToneMappingFunctions.js), as the
 * WebGPU renderer runs them: linear sRGB radiance and exposure in, linear display colour out.
 */
import { Matrix3, Vector3 } from "../src/gpu";

type Rgb = [number, number, number];

// ACES: mat3() with nine numbers is new Matrix3(…), which takes rows; the fit's
// denominator is v·((v + 0.4329510)·0.983729) + 0.238081 as the TSL writes it.
const ACES_IN = new Matrix3(0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777);
const ACES_OUT = new Matrix3(
  1.60475,
  -0.53108,
  -0.07367,
  -0.10208,
  1.10813,
  -0.00605,
  -0.00327,
  -0.07276,
  1.07602,
);
const rrtAndOdtFit = (v: number) =>
  (v * (v + 0.0245786) - 0.000090537) / (v * ((v + 0.432951) * 0.983729) + 0.238081);
export function aces(c: readonly number[], exposure: number): Rgb {
  const v = new Vector3(c[0], c[1], c[2]).multiplyScalar(exposure).divideScalar(0.6).applyMatrix3(ACES_IN);
  const out = new Vector3(rrtAndOdtFit(v.x), rrtAndOdtFit(v.y), rrtAndOdtFit(v.z)).applyMatrix3(ACES_OUT);
  return [out.x, out.y, out.z].map((x) => Math.min(Math.max(x, 0), 1)) as Rgb;
}

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
/** A matrix given as three's mat3(vec3, vec3, vec3): columns. */
const mul = (columns: readonly Rgb[], v: readonly number[]): Rgb =>
  [0, 1, 2].map((r) => columns[0][r] * v[0] + columns[1][r] * v[1] + columns[2][r] * v[2]) as Rgb;

const TO_SRGB: Rgb[] = [
  [1.6605, -0.1246, -0.0182],
  [-0.5876, 1.1329, -0.1006],
  [-0.0728, -0.0083, 1.1187],
];
const TO_2020: Rgb[] = [
  [0.6274, 0.0691, 0.0164],
  [0.3293, 0.9195, 0.088],
  [0.0433, 0.0113, 0.8956],
];
const INSET: Rgb[] = [
  [0.856627153315983, 0.137318972929847, 0.11189821299995],
  [0.0951212405381588, 0.761241990602591, 0.0767994186031903],
  [0.0482516061458583, 0.101439036467562, 0.811302368396859],
];
const OUTSET: Rgb[] = [
  [1.1271005818144368, -0.1413297634984383, -0.14132976349843826],
  [-0.11060664309660323, 1.157823702216272, -0.11060664309660294],
  [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405],
];
const MIN_EV = -12.47393;
const MAX_EV = 4.026069;

export function agx(c: readonly number[], exposure: number): Rgb {
  const light = mul(
    INSET,
    mul(
      TO_2020,
      c.map((x) => x * exposure),
    ),
  );
  const curved = light.map((v) => {
    const x = clamp01((Math.log2(Math.max(v, 1e-10)) - MIN_EV) / (MAX_EV - MIN_EV));
    const x2 = x * x;
    const x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  });
  const linear = mul(OUTSET, curved).map((x) => Math.pow(Math.max(0, x), 2.2));
  return mul(TO_SRGB, linear).map(clamp01) as Rgb;
}

export function neutral(radiance: readonly number[], exposure: number): Rgb {
  const start = 0.8 - 0.04;
  const c = radiance.map((x) => x * exposure);
  const x = Math.min(...c);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  const raised = c.map((v) => v - offset);
  const peak = Math.max(...raised);
  if (peak < start) return raised as Rgb;
  const d = 1 - start;
  const newPeak = 1 - (d * d) / (peak + d - start);
  const g = 1 - 1 / (0.15 * (peak - newPeak) + 1);
  return raised.map((v) => {
    const scaled = (v * newPeak) / peak;
    return scaled + (newPeak - scaled) * g;
  }) as Rgb;
}
