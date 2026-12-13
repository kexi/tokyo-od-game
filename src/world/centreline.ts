import { Vector3 } from "../gpu";
import { SHAPE_LIMITS } from "./shapeRules/limits";

/**
 * GSI's centrelines are coarse polylines (median 17 m between points in 丸の内〜銀座, 2026-12-09):
 * a curve is a run of chords whose points lie on the road, so the chords cut inside it and every
 * point is a kink. `smoothCentreline` draws a curve through the same points instead: a cubic
 * Hermite span between each pair, tangent at a point along the bisector of its two chords, so the
 * span bulges out by about the arc's sagitta (a 20° turn between 17 m chords: 0.74 m, the same as
 * the circle through the points). The end points stay where they are, so junctions and the lines
 * that meet there do not move.
 *
 * A turn sharper than `SHAPE_LIMITS.hardCornerDeg` is a real corner (an L-shaped street, a crank),
 * not a digitised curve: it stays sharp, and the spans either side end along their own chord.
 *
 * Spans are cut into pieces of about `SHAPE_LIMITS.smoothTurnStepDeg` of turn each (more where a
 * span turns unevenly, until no piece turns more than 1.5 steps), and into no more than the chord
 * over `SHAPE_LIMITS.smoothMinPieceM`, so a straight span stays one piece and a tight one is not
 * drawn in a few long kinked pieces (S1, shapeRules/rules.ts).
 */
export function smoothCentreline(
  pts: readonly Vector3[],
  /** Unit tangent at the first point, pointing along the line (else the first chord's direction). */
  startTangent: Vector3 | null = null,
  /** Unit tangent at the last point, pointing along the line (else the last chord's direction). */
  endTangent: Vector3 | null = null,
): Vector3[] {
  const n = pts.length;
  if (n < 2) return pts.map((p) => p.clone());
  const chord = (i: number) => new Vector3().subVectors(pts[i + 1], pts[i]).setY(0);
  const len: number[] = [];
  const dir: Vector3[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const c = chord(i);
    len.push(c.length());
    dir.push(c.lengthSq() > 1e-12 ? c.normalize() : new Vector3());
  }
  // Tangents on both sides of each point: equal at a soft point, the chords' own at a hard one.
  const before = Array.from({ length: n }, () => new Vector3());
  const after = Array.from({ length: n }, () => new Vector3());
  before[0] = after[0] = (startTangent ?? dir[0]).clone();
  before[n - 1] = after[n - 1] = (endTangent ?? dir[n - 2]).clone();
  for (let i = 1; i < n - 1; i++) {
    const turn = turnDeg(dir[i - 1], dir[i]);
    const isHard = turn > SHAPE_LIMITS.hardCornerDeg || len[i - 1] < 1e-6 || len[i] < 1e-6;
    if (isHard) {
      before[i] = dir[i - 1].clone();
      after[i] = dir[i].clone();
    } else {
      const t = new Vector3().addVectors(dir[i - 1], dir[i]).normalize();
      before[i] = t;
      after[i] = t.clone();
    }
  }
  // A free end (a junction, a dead end) runs on as the curve does: the next point's tangent
  // mirrored in the chord, so a curve meeting a junction reaches it along the curve and not along
  // the chord (which would bend the span the other way first: an S).
  const isSoft = (i: number) => before[i].equals(after[i]);
  if (!startTangent && n > 2 && isSoft(1)) before[0] = after[0] = mirrored(after[1], dir[0]);
  if (!endTangent && n > 2 && isSoft(n - 2))
    before[n - 1] = after[n - 1] = mirrored(before[n - 2], dir[n - 2]);
  const out: Vector3[] = [pts[0].clone()];
  for (let i = 0; i + 1 < n; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const d = len[i];
    const ta = after[i];
    const tb = before[i + 1];
    const turn = turnDeg(ta, dir[i]) + turnDeg(dir[i], tb);
    const byLength = Math.max(1, Math.floor(d / SHAPE_LIMITS.smoothMinPieceM));
    let pieces = Math.max(1, Math.min(Math.ceil(turn / SHAPE_LIMITS.smoothTurnStepDeg), byLength));
    // The span leaves its chord by at most (|sin α| + |sin β|) · 4/27 of the tangents' length (α, β
    // the ends' angles off the chord): a long span between two slight bends would bow metres off
    // the road, so its tangents are shortened to keep that within smoothMaxBulgeM. The curve still
    // leaves each point along the tangent, and turns closer to the points.
    const bulge = ((sinOff(ta, dir[i]) + sinOff(dir[i], tb)) * d * 4) / 27;
    const reach = bulge > SHAPE_LIMITS.smoothMaxBulgeM ? (d * SHAPE_LIMITS.smoothMaxBulgeM) / bulge : d;
    let span = hermiteSpan(a, b, reach, ta, tb, pieces);
    // A Hermite span does not turn evenly (an S, a tight end), so the count from the total turn can
    // leave one piece turning far more than the step: add pieces until none does, as far as the
    // shortest piece allows.
    while (pieces < byLength && worstTurn(a, span, b, ta, tb) > 1.5 * SHAPE_LIMITS.smoothTurnStepDeg) {
      pieces = Math.min(byLength, Math.ceil(pieces * 1.5));
      span = hermiteSpan(a, b, reach, ta, tb, pieces);
    }
    out.push(...span, b.clone());
  }
  return out;
}

/** Tangent t mirrored in the unit chord direction d. */
function mirrored(t: Vector3, d: Vector3): Vector3 {
  return d
    .clone()
    .multiplyScalar(2 * t.dot(d))
    .sub(t)
    .normalize();
}

/** |sin| of the angle between two unit directions in the XZ plane. */
function sinOff(a: Vector3, b: Vector3): number {
  return Math.abs(a.x * b.z - a.z * b.x);
}

/** The inner points of a cubic Hermite span a → b (tangents of length d along unit ta, tb) in `pieces`. */
function hermiteSpan(a: Vector3, b: Vector3, d: number, ta: Vector3, tb: Vector3, pieces: number): Vector3[] {
  const out: Vector3[] = [];
  for (let k = 1; k < pieces; k++) {
    const t = k / pieces;
    const h00 = 2 * t ** 3 - 3 * t ** 2 + 1;
    const h10 = t ** 3 - 2 * t ** 2 + t;
    const h01 = -2 * t ** 3 + 3 * t ** 2;
    const h11 = t ** 3 - t ** 2;
    out.push(
      new Vector3(
        h00 * a.x + h10 * d * ta.x + h01 * b.x + h11 * d * tb.x,
        0,
        h00 * a.z + h10 * d * ta.z + h01 * b.z + h11 * d * tb.z,
      ),
    );
  }
  return out;
}

/**
 * The largest turn along a sampled span: between its pieces, and twice the turn of an end piece
 * off the end's tangent (the point there turns by about that much, half from each side).
 */
function worstTurn(a: Vector3, inner: readonly Vector3[], b: Vector3, ta: Vector3, tb: Vector3): number {
  const pts = [a, ...inner, b];
  const dirs = pts.slice(1).map((q, k) => new Vector3().subVectors(q, pts[k]).setY(0).normalize());
  let worst = 2 * Math.max(turnDeg(ta, dirs[0]), turnDeg(dirs[dirs.length - 1], tb));
  for (let k = 1; k < dirs.length; k++) worst = Math.max(worst, turnDeg(dirs[k - 1], dirs[k]));
  return worst;
}

/** Unsigned angle between two unit directions in the XZ plane, degrees. */
export function turnDeg(a: Vector3, b: Vector3): number {
  const cross = a.x * b.z - a.z * b.x;
  const dot = a.x * b.x + a.z * b.z;
  return (Math.abs(Math.atan2(cross, dot)) * 180) / Math.PI;
}
