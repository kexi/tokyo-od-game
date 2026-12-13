import { Vector3 } from "../gpu";
import { leftOf, type RoadGraph, type Segment } from "./roads";
import { CREASES } from "./meshCreases";
import type { GridOf } from "./terrainSurface";

/** Metres between cross-sections; dense enough to hug the terrain mesh. */
export const RIBBON_STEP = 2.5;
/** A mitre at most twice the width: a sharper corner (> 120°) is cut off rather than spiked. */
const MITER_COS_MIN = 0.5;

/**
 * One cross-section of a strip: centre, the direction it is square to, how much it is widened (the
 * mitre), and how much of that each side keeps (1, less on the inside of a turn tighter than the
 * strip is wide: `lateralAt`).
 */
/** How far the markings lie above the street ribbons' asphalt (m). */
export const PAINT_LIFT = 0.025;

/**
 * How far PLATEAU's asphalt lies above the streets' ribbons (m): on top of them, where both are
 * drawn, and under the markings (PAINT_LIFT above the ribbons).
 */
export const ROAD_AREA_RAISE = 0.012;

export type RibbonRow = {
  s: number;
  pos: Vector3;
  dir: Vector3;
  miter: number;
  keepL: number;
  keepR: number;
};

/** Where a point `lateral` metres left of the centreline (right negative) sits across a row. */
export function lateralAt(row: RibbonRow, lateral: number): number {
  return lateral * row.miter * (lateral > 0 ? row.keepL : row.keepR);
}

/**
 * Cross-sections of a strip from s0 to s1: at most RIBBON_STEP apart, and one at every point of the
 * centreline between, set along the bisector of the two pieces and widened by 1 / cos(half the
 * turn) (a mitre), so both edges turn the corner without a notch on the outside or a fold on the
 * inside. Between points a section is square to its piece. The surface draws its strips on these
 * rows and the shape rule S2 (shapeRules/rules.ts) reads the asphalt's edges off the same rows.
 * Why a module of its own: roadSurface.ts loads textures and WebGPU nodes, which Node tools cannot.
 */
export function ribbonRows(
  graph: RoadGraph,
  seg: Segment,
  s0: number,
  s1: number,
  /** How far the strip reaches left and right of the centreline (m, ≥ 0); 0 keeps no side in check. */
  reach: { left: number; right: number } = { left: 0, right: 0 },
): RibbonRow[] {
  const breaks = [s0];
  for (let i = 1; i < seg.cum.length - 1; i++)
    if (seg.cum[i] > s0 + 1e-6 && seg.cum[i] < s1 - 1e-6) breaks.push(seg.cum[i]);
  breaks.push(s1);
  const rows: RibbonRow[] = [];
  const push = (s: number) => {
    const { pos, dir } = graph.sample(seg, s);
    const i = seg.cum.indexOf(s);
    const isPoint = i > 0 && i < seg.cum.length - 1;
    if (!isPoint) {
      rows.push({ s, pos: pos.clone(), dir: dir.clone(), miter: 1, keepL: 1, keepR: 1 });
      return;
    }
    const a = new Vector3()
      .subVectors(seg.pts[i], seg.pts[i - 1])
      .setY(0)
      .normalize();
    const c = new Vector3()
      .subVectors(seg.pts[i + 1], seg.pts[i])
      .setY(0)
      .normalize();
    const mid = new Vector3().addVectors(a, c);
    const isReversal = mid.lengthSq() < 1e-6;
    if (isReversal) {
      rows.push({ s, pos: pos.clone(), dir: a, miter: 1, keepL: 1, keepR: 1 });
      return;
    }
    mid.normalize();
    rows.push({
      s,
      pos: seg.pts[i].clone(),
      dir: mid,
      miter: 1 / Math.max(MITER_COS_MIN, mid.dot(a)),
      keepL: 1,
      keepR: 1,
    });
  };
  push(s0);
  for (let k = 1; k < breaks.length; k++) {
    const a = breaks[k - 1];
    const z = breaks[k];
    const n = Math.max(1, Math.ceil((z - a) / RIBBON_STEP));
    for (let j = 1; j <= n; j++) push(j === n ? z : a + ((z - a) * j) / n);
  }
  keepEdgesForward(rows, reach.left, 1);
  keepEdgesForward(rows, reach.right, -1);
  return rows;
}

/** Less than this (m) is rounding, not a fold. */
const EPS_M = 1e-6;
/** Sections closer than this (m) have no direction between them: no edge can fold there. */
const STILL_M = 0.01;

/**
 * Unit direction from one section's centre to the next's, or null where they are less than
 * STILL_M apart: between two points of a centreline drawn a few millimetres apart the direction is
 * rounding, and judging a fold by it made the result hang on the last bit of the input.
 */
export function stepAlong(a: RibbonRow, b: RibbonRow): Vector3 | null {
  const d = new Vector3().subVectors(b.pos, a.pos).setY(0);
  return d.lengthSq() < STILL_M * STILL_M ? null : d.normalize();
}

/**
 * On the inside of a turn tighter than the strip is wide, an edge `reach` metres out would run
 * backwards between two sections and the strip fold over itself (S2, shapeRules). Sections draw
 * that side in (keepL / keepR) just as far as keeps each edge point from going back past the one
 * before it: forwards, a section after the last; then backwards, the section before, where even a
 * section drawn in to its centre would still be behind (the centre advanced less than the edge
 * before ran ahead). The side's inner points scale with it and so go back no more than the edge.
 * Why not drop the folding sections: the other side, outside the turn, would then cut the corner.
 */
function keepEdgesForward(rows: RibbonRow[], reach: number, side: 1 | -1): void {
  const hasNoReach = reach <= 0;
  if (hasNoReach || rows.length < 2) return;
  const key = side === 1 ? "keepL" : "keepR";
  const reachOf = (r: RibbonRow) => leftOf(r.dir, side * reach * r.miter, new Vector3());
  const edgeOf = (r: RibbonRow) => r.pos.clone().add(reachOf(r).multiplyScalar(r[key]));
  const alongOf = (i: number) => stepAlong(rows[i - 1], rows[i]);
  for (let i = 1; i < rows.length; i++) {
    const along = alongOf(i);
    if (!along) continue;
    const r = rows[i];
    const base = new Vector3()
      .subVectors(r.pos, edgeOf(rows[i - 1]))
      .setY(0)
      .dot(along);
    const slope = reachOf(r).dot(along);
    // Only a side reaching back (slope < 0) folds less when drawn in; one reaching ahead cannot help.
    // Both are judged past EPS_M: a side square to the step (slope 0) right after a section this
    // pass has just drawn in (base 0) is no fold, and rounding must not make it one.
    const isFixable = base + slope * r[key] < -EPS_M && slope < -EPS_M;
    if (isFixable) r[key] = Math.min(r[key], Math.max(0, base / -slope));
  }
  for (let i = rows.length - 1; i >= 1; i--) {
    const along = alongOf(i);
    if (!along) continue;
    const r = rows[i - 1];
    const base = new Vector3().subVectors(edgeOf(rows[i]), r.pos).setY(0).dot(along);
    const slope = reachOf(r).dot(along);
    const isFixable = base - slope * r[key] < -EPS_M && slope > EPS_M;
    if (isFixable) r[key] = Math.min(r[key], Math.max(0, base / slope));
  }
}

/**
 * `rows` with a row added wherever the line `lateral` m left of the centreline crosses one of the
 * drawn ground's creases between two rows (meshCreases.ts: a whole i, j or i + j of the grid), and
 * at each of `alsoAt` (the street asphalt's own rows, ribbonRows over the whole segment). The ground
 * is flat between its creases and the street's asphalt straight between its rows, so a narrow strip
 * (a painted line) laid on these rows at lineBase bends wherever either does; on its own rows alone
 * it ran straight over a ridge, under the asphalt (shape rule L5). An added row is square to its
 * piece of the centreline.
 */
export function rowsOnCreases(
  graph: RoadGraph,
  seg: Segment,
  rows: readonly RibbonRow[],
  lateral: number,
  gridOf: GridOf,
  alsoAt: readonly number[] = [],
): RibbonRow[] {
  if (rows.length === 0) return [];
  const left = new Vector3();
  const gridAt = (row: RibbonRow) => {
    leftOf(row.dir, lateralAt(row, lateral), left);
    return gridOf(row.pos.x + left.x, row.pos.z + left.z);
  };
  const out: RibbonRow[] = [rows[0]];
  let g0 = gridAt(rows[0]);
  for (let k = 1; k < rows.length; k++) {
    const a = rows[k - 1];
    const b = rows[k];
    const g1 = gridAt(b);
    const ss: number[] = [];
    for (const crease of CREASES) {
      const f0 = crease(g0.i, g0.j);
      const f1 = crease(g1.i, g1.j);
      for (let w = Math.floor(Math.min(f0, f1)) + 1; w < Math.max(f0, f1); w++) {
        const t = (w - f0) / (f1 - f0);
        if (t > CREASE_T_MIN && t < 1 - CREASE_T_MIN) ss.push(a.s + t * (b.s - a.s));
      }
    }
    const gap = (b.s - a.s) * CREASE_T_MIN;
    for (const s of alsoAt) if (s > a.s + gap && s < b.s - gap) ss.push(s);
    for (const s of ss.toSorted((x, y) => x - y)) {
      const { pos, dir } = graph.sample(seg, s);
      out.push({ s, pos: pos.clone(), dir: dir.clone(), miter: 1, keepL: a.keepL, keepR: a.keepR });
    }
    out.push(b);
    g0 = g1;
  }
  return out;
}

/** A crease this near a row (share of the gap) is left to the row: no sliver of a piece. */
const CREASE_T_MIN = 1e-3;

/** Where a strip's point `lateral` m left of the centreline on `row` lies (x, z). */
function pointOn(row: RibbonRow, lateral: number, out: Vector3): Vector3 {
  leftOf(row.dir, lateralAt(row, lateral), out);
  return out.set(row.pos.x + out.x, 0, row.pos.z + out.z);
}
const scratch = new Vector3();

/**
 * The street asphalt's height `lateral` m left of the centreline at `s`: straight between the two
 * of its rows (`street`, ribbonRows over the whole segment) round s, each at the ground there (its
 * cut across the width is not followed). Null where the ground is not loaded.
 */
export function streetChord(
  street: readonly RibbonRow[],
  s: number,
  lateral: number,
  heightAt: (x: number, z: number) => number | null,
): number | null {
  if (street.length < 2) return null;
  // The first row at or past s (binary search), kept off the ends so a and b both exist.
  let lo = 0;
  let hi = street.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (street[mid].s >= s) hi = mid;
    else lo = mid + 1;
  }
  hi = Math.max(1, hi);
  const a = street[hi - 1];
  const b = street[hi];
  const heights = rowHeights(street, lateral, heightAt);
  const ha = heights[hi - 1];
  const hb = heights[hi];
  if (ha === null || hb === null) return null;
  const t = b.s > a.s ? Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s))) : 0;
  return ha + t * (hb - ha);
}

/**
 * The ground under each of a street's rows `lateral` m left of its centreline, read once per row
 * and lateral: a line asks for them at every vertex (lineBase), and its two edges and every piece
 * of a dashed line share them.
 */
function rowHeights(
  street: readonly RibbonRow[],
  lateral: number,
  heightAt: (x: number, z: number) => number | null,
): Array<number | null> {
  let cached = rowHeightCache.get(street);
  if (!cached || cached.heightAt !== heightAt) {
    cached = { heightAt, byLateral: new Map() };
    rowHeightCache.set(street, cached);
  }
  let heights = cached.byLateral.get(lateral);
  if (!heights) {
    heights = street.map((r) => {
      const p = pointOn(r, lateral, scratch);
      return heightAt(p.x, p.z);
    });
    cached.byLateral.set(lateral, heights);
  }
  return heights;
}
const rowHeightCache = new WeakMap<
  readonly RibbonRow[],
  { heightAt: (x: number, z: number) => number | null; byLateral: Map<number, Array<number | null>> }
>();

/**
 * The height a painted strip's point `lateral` m left of the centreline on `row` sits PAINT_LIFT
 * above: the ground there, or the street's asphalt (streetChord) where that runs higher (in a sag
 * between its rows). Null where the ground is not loaded.
 */
export function lineBase(
  row: RibbonRow,
  lateral: number,
  heightAt: (x: number, z: number) => number | null,
  street: readonly RibbonRow[],
): number | null {
  const p = pointOn(row, lateral, scratch);
  const ground = heightAt(p.x, p.z);
  if (ground === null) return null;
  const asphalt = streetChord(street, row.s, lateral, heightAt);
  return asphalt === null ? ground : Math.max(ground, asphalt);
}
