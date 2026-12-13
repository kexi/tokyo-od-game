import { Matrix3 } from "three";
import type { Node } from "three/webgpu";
import { clamp, exp2, mat3, max, pow, vec3 } from "three/tsl";

/**
 * The inverse of three r186's AgXToneMapping (nodes/display/ToneMappingFunctions.js):
 *   AgX(c) = clamp(TO_SRGB · max(OUTSET · contrast(log(INSET · TO_2020 · c · exposure)), 0)^2.2),
 *   log(v) = clamp((log2(max(v, 1e-10)) − MIN_EV) / (MAX_EV − MIN_EV)).
 * Every step but the contrast is undone exactly. The contrast is a polynomial of degree 6 with no
 * closed inverse; it rises all the way from 0 to 1 (its slope is never under 0.1), so Newton's method
 * from a power curve near the inverse gets there in three steps (within 2·10⁻⁶ of the wanted value).
 * Why not a fitted polynomial for the inverse: its error (~10⁻³) is a quarter of a display step, and
 * Newton costs three evaluations on the few pixels a lamp covers.
 *
 * Out of gamut: what AgX shows as a saturated colour is a light outside sRGB (a signal's LEDs are), a
 * radiance with a negative channel. Clamped to 0, the red lamp (255, 42, 26) would show as
 * (242, 120, 99): much worse than ACES, which reaches it. So the radiance is given signed, and the
 * lamps' material writes it signed into the half-float frame (render/untonemapped.ts). Rounded to half
 * floats there, the lamps come back within 0.4 of a display step.
 */

/** Rows of a matrix three builds from columns. */
const columns = (...c: [number, number, number][]): Matrix3 =>
  new Matrix3().set(c[0][0], c[1][0], c[2][0], c[0][1], c[1][1], c[2][1], c[0][2], c[1][2], c[2][2]);
const TO_2020 = columns([0.6274, 0.0691, 0.0164], [0.3293, 0.9195, 0.088], [0.0433, 0.0113, 0.8956]);
const TO_SRGB = columns([1.6605, -0.1246, -0.0182], [-0.5876, 1.1329, -0.1006], [-0.0728, -0.0083, 1.1187]);
const INSET = columns(
  [0.856627153315983, 0.137318972929847, 0.11189821299995],
  [0.0951212405381588, 0.761241990602591, 0.0767994186031903],
  [0.0482516061458583, 0.101439036467562, 0.811302368396859],
);
const OUTSET = columns(
  [1.1271005818144368, -0.1413297634984383, -0.14132976349843826],
  [-0.11060664309660323, 1.157823702216272, -0.11060664309660294],
  [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405],
);
const FROM_SRGB = TO_SRGB.clone().invert();
const FROM_OUTSET = OUTSET.clone().invert();
/** (INSET · TO_2020)⁻¹. */
const FROM_INSET = INSET.clone().multiply(TO_2020).invert();
const MIN_EV = -12.47393;
const MAX_EV = 4.026069;
/** agxDefaultContrastApprox's coefficients, from x⁰ to x⁶. */
const CONTRAST = [-0.00232, 0.1191, 0.4298, -6.868, 31.96, -40.14, 15.5] as const;
/** Its value at 1: the whitest AgX shows (254.6 of 255). */
export const AGX_WHITE = CONTRAST.reduce((s, k) => s + k, 0);
const GUESS = { from: 0.16, power: 0.65 };
const NEWTON_STEPS = 3;

type Rgb = readonly [number, number, number];
const apply = (m: Matrix3, v: Rgb): [number, number, number] => {
  const e = m.elements;
  return [
    e[0] * v[0] + e[3] * v[1] + e[6] * v[2],
    e[1] * v[0] + e[4] * v[1] + e[7] * v[2],
    e[2] * v[0] + e[5] * v[1] + e[8] * v[2],
  ];
};

const contrast = (x: number) => CONTRAST.reduceRight((s, k) => s * x + k, 0);
const slope = (x: number) => CONTRAST.reduceRight((s, k, i) => (i > 0 ? s * x + k * i : s), 0);

/** The contrast's input for its output `y` (0 … AGX_WHITE): the shader's steps, for the tests. */
export function agxContrastInverse(y: number): number {
  const want = Math.min(Math.max(y, 0), AGX_WHITE);
  let x = GUESS.from + 0.9 * (1 - GUESS.from) * Math.pow(want, GUESS.power);
  for (let i = 0; i < NEWTON_STEPS; i++) x = Math.min(Math.max(x - (contrast(x) - want) / slope(x), 0), 1);
  return x;
}

/** The exposed radiance whose AgX is `display` (linear sRGB, 0…1); a channel may be negative. */
export function agxInverse(display: Rgb): [number, number, number] {
  const shown = apply(FROM_SRGB, display).map((x) => Math.pow(Math.max(x, 0), 1 / 2.2)) as unknown as Rgb;
  const light = apply(FROM_OUTSET, shown).map((y) =>
    Math.pow(2, agxContrastInverse(y) * (MAX_EV - MIN_EV) + MIN_EV),
  ) as unknown as Rgb;
  return apply(FROM_INSET, light);
}

type V3 = Node<"vec3">;

/** agxInverse() in the shader. */
export function agxInverseNode(display: V3): V3 {
  const polynomial = (x: V3, ks: readonly number[]): V3 =>
    ks.reduceRight<V3 | null>((s, k) => (s === null ? vec3(k) : s.mul(x).add(k)), null) as V3;
  const slopes = CONTRAST.map((k, i) => k * i).slice(1);
  const shown = pow(max(mat3(FROM_SRGB).mul(display), vec3(0)), vec3(1 / 2.2)) as V3;
  const want = clamp(mat3(FROM_OUTSET).mul(shown), vec3(0), vec3(AGX_WHITE)).toVar() as V3;
  let x = pow(want, vec3(GUESS.power))
    .mul(0.9 * (1 - GUESS.from))
    .add(GUESS.from)
    .toVar() as V3;
  for (let i = 0; i < NEWTON_STEPS; i++) {
    const step = polynomial(x, CONTRAST).sub(want).div(polynomial(x, slopes));
    x = clamp(x.sub(step), vec3(0), vec3(1)).toVar() as V3;
  }
  return mat3(FROM_INSET).mul(exp2(x.mul(MAX_EV - MIN_EV).add(MIN_EV))) as V3;
}
