import { Vector3 } from "three";
import { leftOf, type RoadGraph, type Segment } from "./roads";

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
