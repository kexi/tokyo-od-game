import type { KerbCutDown } from "./kerbCutDowns";
import { CROSSING_TACTILE, CUT_DOWN_FLAT } from "./streetAssumptions";

/**
 * 視覚障害者誘導用ブロック at the 横断歩道's ends (knowledge/sidewalk-rules.md): on each side of a
 * crossing, where its 歩道 begins (KerbCutDown.begins, kerbCutDowns.ts), a row of
 * 点状ブロック (warning) parallel to the kerb, set back from it, and a short line of 線状ブロック (bars
 * pointing across the street) leading from its middle into the 歩道 (CROSSING_TACTILE). Blocks are
 * 30 cm squares (JIS T 9251), yellow (道路移動等円滑化基準 第34条). Pavements lays those wholly on its
 * paving (pavements.ts), at the paving's height.
 */

/** A block's side (m): 30 cm squares (JIS T 9251). */
export const TACTILE_BLOCK = 0.3;

export type TactileKind = "dots" | "bars";

/** One block: its centre (local x, z), the way across the street into the 歩道 (unit), its kind. */
export type TactileBlock = { x: number; z: number; ax: number; az: number; kind: TactileKind };

/** The blocks at both ends of one crossing's cut-down. */
export function crossingBlocks(c: KerbCutDown): TactileBlock[] {
  const { setBack, rows, halfWidth, guide } = CROSSING_TACTILE.value;
  const out: TactileBlock[] = [];
  const along = Math.floor((halfWidth + 1e-9) / TACTILE_BLOCK - 0.5);
  const begins = c.begins ?? [c.flat[0] - CUT_DOWN_FLAT.value, c.flat[1] - CUT_DOWN_FLAT.value];
  for (const [side, begin] of [
    [1, begins[0]],
    [-1, begins[1]],
  ] as const) {
    // Into the 歩道, across the street: +(dz, −dx) on the first side.
    const [ax, az] = [side * c.dz, -side * c.dx];
    const at = (a: number, b: number, kind: TactileKind) =>
      out.push({ x: c.x + a * c.dx + b * ax, z: c.z + a * c.dz + b * az, ax, az, kind });
    for (let r = 0; r < rows; r++)
      for (let k = -along; k <= along; k++)
        at(k * TACTILE_BLOCK, begin + setBack + (r + 0.5) * TACTILE_BLOCK, "dots");
    for (let g = 0; g < guide; g++) at(0, begin + setBack + (rows + g + 0.5) * TACTILE_BLOCK, "bars");
  }
  return out;
}

/** A block's four corners (x, z), round it: (−u, −v), (+u, −v), (+u, +v), (−u, +v), u along the kerb, v into the 歩道. */
export function blockCorners(b: TactileBlock): Array<[number, number]> {
  const h = TACTILE_BLOCK / 2;
  // u along the kerb, v across the street (into the 歩道).
  const [ux, uz] = [-b.az, b.ax];
  return [
    [b.x - ux * h - b.ax * h, b.z - uz * h - b.az * h],
    [b.x + ux * h - b.ax * h, b.z + uz * h - b.az * h],
    [b.x + ux * h + b.ax * h, b.z + uz * h + b.az * h],
    [b.x - ux * h + b.ax * h, b.z - uz * h + b.az * h],
  ];
}
