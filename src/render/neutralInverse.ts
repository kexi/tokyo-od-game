import type { Node } from "three/webgpu";
import { float, max, min, select, sqrt, vec3 } from "three/tsl";

/**
 * The inverse of three r186's NeutralToneMapping (Khronos PBR Neutral,
 * nodes/display/ToneMappingFunctions.js). Forward, with s = 0.76, d = 1 − s, the darkest channel x:
 *   offset = x < 0.08 ? x − 6.25x² : 0.04;  c −= offset;  p = max(c);  p < s: done;
 *   n = 1 − d² / (p + d − s);  c ·= n / p;  g = 1 − 1 / (0.15·(p − n) + 1);  c = mix(c, n, g).
 * Every step has a closed inverse: the peak shown is n, so p = s − d + d² / (1 − n), g follows, then
 * the mix, the scale and the offset are undone.
 *
 * Out of gamut: towards white the mix pales a colour, so a saturated one cannot be shown at full
 * brightness: its darkest channel over its brightest, m, must be at least g. It is darkened to the
 * brightest it can be shown at with its own hue and saturation (the red lamp (255, 42, 26) as
 * (238, 39, 24)). Why not keep the brightness and pale it, as the ACES inverse does: the two are about
 * as far off (OKLab ΔE 0.03), and a darker red is still the statute's red.
 */
const START = 0.76;
const D = 1 - START;
const PALE = 0.15;
/** The brightest exposed peak drawn, for white (which n reaches only at infinity; this is 254.8). */
const PEAK_MAX = 60;

type Rgb = readonly [number, number, number];

/** The brightest peak n shown for a colour whose darkest channel is `m` of its brightest. */
function peakShown(m: number): number {
  // g ≤ m ⇔ p − n ≤ m / (1 − m) / PALE = L; with u = 1 − n: u² − (L + 2d)u + d² = 0, its smaller root.
  const q = m / Math.max(1 - m, 1e-4) / PALE + 2 * D;
  const u = (2 * D * D) / (q + Math.sqrt(Math.max(q * q - 4 * D * D, 0)));
  return 1 - Math.max(u, (D * D) / (PEAK_MAX + D - START));
}

/** The exposed radiance whose Neutral is `display` (linear sRGB, 0…1), darkened where it must be. */
export function neutralInverse(display: Rgb): [number, number, number] {
  const peak = Math.max(...display, 1e-9);
  const n = Math.min(peak, peakShown(Math.min(...display) / peak));
  const shown = display.map((x) => (x * n) / peak);
  const p = n < START ? n : START - D + (D * D) / (1 - n);
  const g = 1 - 1 / (PALE * (p - n) + 1);
  const c = shown.map((x) => Math.max((((x - g * n) / (1 - g)) * p) / n, 0));
  const low = Math.min(...c);
  const x = low < 0.04 ? Math.sqrt(low / 6.25) : low + 0.04;
  return c.map((v) => v + x - low) as [number, number, number];
}

type V3 = Node<"vec3">;

/** neutralInverse() in the shader. */
export function neutralInverseNode(display: V3): V3 {
  const peak = max(display.x, max(display.y, max(display.z, 1e-9))).toVar();
  const m = min(display.x, min(display.y, display.z)).div(peak);
  const q = m
    .div(max(m.oneMinus(), 1e-4))
    .div(PALE)
    .add(2 * D)
    .toVar();
  const u = float(2 * D * D).div(q.add(sqrt(max(q.mul(q).sub(4 * D * D), 0))));
  const n = min(peak, max(u, (D * D) / (PEAK_MAX + D - START)).oneMinus()).toVar();
  const p = select(
    n.lessThan(START),
    n,
    float(D * D)
      .div(n.oneMinus())
      .add(START - D),
  ).toVar();
  // 1 − g.
  const kept = float(1).div(p.sub(n).mul(PALE).add(1)).toVar();
  const c = max(
    display.mul(n.div(peak)).sub(n.mul(kept.oneMinus())).div(kept).mul(p.div(n)),
    vec3(0),
  ).toVar();
  const low = min(c.x, min(c.y, c.z)).toVar();
  const x = select(low.lessThan(0.04), sqrt(low.div(6.25)), low.add(0.04));
  return c.add(x.sub(low)) as V3;
}
