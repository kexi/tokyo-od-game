import { Vector3 } from "../gpu";
import { cornerPath, deflection } from "../game/drivePath";
import { leftOf } from "./roads";

/**
 * The path a traffic vehicle drives through a turn at a junction (道路交通法 第34条), for TrafficAI's
 * pure pursuit to aim along: from its lane, round an arc tangent to the two lane lines, into the next
 * road's lane. Without it the target ran up the lane to the node and jumped to the next lane's start,
 * behind the car on a left turn, and a bus swung up to 3.7 m over the centre line (knowledge/
 * transit-buses.md「左折の後の振れ」).
 *
 * - 左折 (第1項): the arc hugs the kerb as tight as the vehicle turns (cornerPath's kerb radius, or
 *   the vehicle's own tightest arc when larger). A long vehicle whose inner side would cut the kerb
 *   corner first moves right within its half of the road (never its centre over the centre line),
 *   as a bus driver does where the corner is tight.
 * - 右折 (第2項): from near the centre line (あらかじめ…中央に寄り), an arc passing just inside the
 *   junction centre. A long vehicle whose front corner would swing over the far kerb ends its arc
 *   nearer the centre line and moves back to its lane after it. A bus or a lorry does so only between
 *   carriageways of 14 m or more (LARGE_RIGHT_MIN_CARRIAGEWAY).
 * - 右折 out of a one-way street (第4項): from its right edge.
 *
 * Geometry is shared with the autopilot's path (cornerPath); the lanes, the room and the vehicle are
 * the traffic's. Why not the autopilot's whole Route (drivePath.ts drivePath): a traffic car
 * picks its road one junction at a time (at random or by its pilot) and has no planned route, keeps
 * one line each way (no lanes to change into), and building a Route per car per junction would cost
 * far more than one arc. Why not a separate arc of its own: the radii and the 第34条 rules (kerb
 * hugging, 1.2 m inside the centre, the one-way case) are the autopilot's, and two copies would drift.
 */

/** Turns smaller than this keep the lane line (pure pursuit rounds them within the lane). */
export const TURN_MIN = (45 * Math.PI) / 180;
/** Larger ones are U-turns, which the traffic does not make at a junction. */
const TURN_MAX = (150 * Math.PI) / 180;
/**
 * How tight the vehicle is asked to turn, as a share of its steering lock: drive() lets pure pursuit
 * ask for 0.9 of it before reaching further, and the way into the arc wants a little more than the
 * arc itself.
 */
const LOCK_SHARE = 0.85;
/** Clear of the kerb corner and the far kerb beyond the geometry (pure pursuit cuts in a little). */
const KERB_MARGIN = 0.3;
/** The centre this far left of the centre line at most when it moves over for a tight corner. */
const CENTRE_MARGIN = 0.15;
/** Sideways metres per metre of travel when it moves over before or after the arc. */
const TAPER_SLOPE = 0.15;
/** A right turn's line before it: this far left of the centre line beyond half the vehicle (第34条第2項). */
const HUG_MARGIN = 0.3;
/**
 * The exit is checked for a bend this far past where the path rejoins its lane: the car aims past the
 * path's end (pure pursuit's reach), and an exit folding there pulled a car 1.05 m over its centre line
 * (the review's probe at 銀座, 4.3 → 7.5 m).
 */
const BEND_BEYOND = 8;
/**
 * A bus or a lorry turns right on an arc only between carriageways this wide or wider (m).
 * Why not on narrower ones (the decision on the review): on the real graph round 銀座四丁目, at 24
 * right turns between roads of 7.5 m and more, the 10t crossed the centre line more than before at
 * 10 of them by over 0.3 m (0.36 → 3.39 m at worst) and the bus at 2 (0.13 → 2.9 m), while none of
 * the 6 between roads of 14 m and more got worse. Its tightest arc does not fit a narrower junction
 * from beside the centre line, and the old way (on its lane to the node) crossed less there.
 * Why not tune the right-turn arc for them instead: no line it can start from keeps both the centre
 * line and the far kerb (knowledge/turn-paths.md「弧では両立できない所」).
 */
export const LARGE_RIGHT_MIN_CARRIAGEWAY = 14;

export type TurnVehicle = {
  wheelbase: number;
  width: number;
  /** Half its length (m), from its centre (the rear axle is wheelbase / 2 behind the centre). */
  half: number;
  /** Its steering lock (rad). */
  lock: number;
  /** A bus or a lorry (LARGE_RIGHT_MIN_CARRIAGEWAY). */
  isLarge: boolean;
  /**
   * A bicycle at the left edge (PR B3, 第34条第1項「できる限り道路の左側端に沿つて」): its left turn's
   * arc as tight as it turns (under the car's MIN_RADIUS) between its lines, which it does not move
   * off to keep its inner side off the kerb corner. Why not the car's 6 m: laid between lines 0.35 m
   * in from the kerbs, a 6 m arc would cut 2 m into the corner the game draws square (by its geometry);
   * its own 2.6 m cut 0.4 m (Node).
   * Why not moved off its line as a bus is: on a 9 m road the move put the rider's centre 0.5 m into
   * the traffic's lane past the corner; moved out only to keep its body on the carriageway (no margin
   * past that), the cars coming along the road it turned onto slowed to a walk for it in 3 of 32
   * runs and a 9 m street onto a 9 m road overlapped in 3 of 64 (Node, the review's T junction).
   */
  hugsKerb?: boolean;
};

export type TurnRoad = {
  /** The traffic's lane centre, metres left of the centreline. */
  offset: number;
  /** Half the carriageway (centreline to kerb). */
  half: number;
  oneway: boolean;
  /** How much of the road there is to start or end the turn on (m). */
  room: number;
  /** The lane point (unshifted) `m` metres from the node along this road, and its travel direction. */
  lane(m: number): { pos: Vector3; dir: Vector3 };
};

export type TurnPath = {
  kind: "left" | "right";
  radius: number;
  /** Route distances from the node (m; − before it): where the path leaves and rejoins the lanes. */
  start: number;
  end: number;
  /** …and where the arc itself begins and ends (the moves over lie outside these). */
  arcStart: number;
  arcEnd: number;
  /** The path's points, and the length along it to each (from 0 to `total`). */
  points: Vector3[];
  len: number[];
  total: number;
  /** How far right of its lane the path has already moved the car at each point (m, ≥ 0). */
  right: number[];
};

/** The vehicle's tightest arc for its rear axle as drive() steers it (m). */
export function turnRadius(v: TurnVehicle): number {
  return v.wheelbase / (LOCK_SHARE * Math.tan(v.lock));
}

/** How far the centre runs outside the rear axle's arc of radius r (m). */
const centreOut = (v: TurnVehicle, r: number) => Math.hypot(r, v.wheelbase / 2) - r;

/**
 * How far the rear axle's line must stay from the kerb lines for the inner side not to cut the kerb
 * corner: the corner lies (R − g) / sin(φ/2) from the arc's centre (φ the corner's inside angle) and
 * the inner side, between the axles, R − W/2 from it.
 */
const innerClear = (v: TurnVehicle, r: number, theta: number) => {
  const sinHalf = Math.sin((Math.PI - Math.abs(theta)) / 2);
  return r - sinHalf * (r - v.width / 2) + KERB_MARGIN;
};

/** How far the outer front corner swings outside the rear axle's arc of radius r (m). */
const outerSwing = (v: TurnVehicle, r: number) =>
  Math.hypot(r + v.width / 2, v.wheelbase / 2 + v.half) - r + KERB_MARGIN;

/**
 * The furthest right of its centreline a line may go (m left of it; negative: right): on a two-way
 * road its centre stays CENTRE_MARGIN left of the centre line, on a one-way road its side clear of
 * the right kerb.
 */
const rightmost = (road: TurnRoad, v: TurnVehicle, r: number) =>
  road.oneway ? -(road.half - v.width / 2 - KERB_MARGIN) : centreOut(v, r) + CENTRE_MARGIN;

/**
 * Whether the lane turns off `dir` by TURN_MIN or more within `reach` m of the node; with `side`
 * (+1 left, −1 right), only a turn off to that side counts.
 */
const bendsWithin = (road: TurnRoad, dir: Vector3, reach: number, side = 0) => {
  for (let m = 0.5; m <= Math.min(reach, road.room); m += 0.5) {
    const laneDir = road.lane(m).dir;
    const isOff = laneDir.dot(dir) < Math.cos(TURN_MIN);
    const isOnSide = side === 0 || Math.sign(deflection(dir, laneDir)) === side;
    if (isOff && isOnSide) return true;
  }
  return false;
};

/**
 * The turn from the approach (`inDir` its way into `node`) to the exit (`outDir` its way out), for
 * this vehicle; null where it is no turn (under 45°, a U-turn), there is no room for an arc, a road
 * bends by 45° or more where the path would lie, or a bus or a lorry turns right off a narrow road
 * (LARGE_RIGHT_MIN_CARRIAGEWAY). The lanes then meet as before.
 */
export function turnPath(
  node: Vector3,
  inDir: Vector3,
  outDir: Vector3,
  into: TurnRoad,
  out: TurnRoad,
  v: TurnVehicle,
): TurnPath | null {
  const theta = deflection(inDir, outDir);
  const isTurn = Math.abs(theta) >= TURN_MIN && Math.abs(theta) <= TURN_MAX;
  if (!isTurn) return null;
  const kind = theta > 0 ? "left" : "right";
  const isNarrow = Math.min(into.half, out.half) * 2 < LARGE_RIGHT_MIN_CARRIAGEWAY;
  const isLargeOffNarrow = kind === "right" && v.isLarge && isNarrow;
  if (isLargeOffNarrow) return null;
  const minRadius = turnRadius(v);
  let radius = minRadius;
  let path: ReturnType<typeof cornerPath> = null;
  let inLine = into.offset;
  let outLine = out.offset;
  // Twice: the lines it moves over to depend on the radius, and a line moved over can widen it.
  for (let pass = 0; pass < 2; pass++) {
    const isLeft = kind === "left";
    if (isLeft) {
      const need = v.hugsKerb ? 0 : innerClear(v, radius, theta);
      inLine = Math.max(rightmost(into, v, radius), Math.min(into.offset, into.half - need));
      outLine = Math.max(rightmost(out, v, radius), Math.min(out.offset, out.half - need));
    } else {
      const hug = into.oneway ? rightmost(into, v, radius) : v.width / 2 + HUG_MARGIN;
      inLine = Math.min(into.offset, Math.max(hug, rightmost(into, v, radius)));
      const swing = outerSwing(v, radius);
      outLine = Math.max(rightmost(out, v, radius), Math.min(out.offset, out.half - swing));
    }
    const taperIn = Math.abs(into.offset - inLine) / TAPER_SLOPE;
    const taperOut = Math.abs(out.offset - outLine) / TAPER_SLOPE;
    path = cornerPath({
      kind,
      centre: node,
      inDir,
      outDir,
      inOffset: inLine,
      outOffset: outLine,
      inHalf: into.half,
      outHalf: out.half,
      fromOneWay: kind === "right" && into.oneway,
      maxBack: Math.max(0, into.room - taperIn),
      maxAhead: Math.max(0, out.room - taperOut),
      minRadius,
      radiusFloor: v.hugsKerb ? 0 : undefined,
    });
    if (!path) return null;
    radius = path.radius;
  }
  if (!path) return null;
  const taperIn = Math.min(Math.abs(into.offset - inLine) / TAPER_SLOPE, Math.max(0, into.room - path.back));
  const taperOut = Math.min(Math.abs(out.offset - outLine) / TAPER_SLOPE, Math.max(0, out.room - path.ahead));
  // The arc lies on the lane lines run straight from the node, the moves over on the real lanes. A
  // road bending where the path lies folds the two apart (the review: an approach with an 88° vertex
  // 13.7 m before the node folded the path by 163°, and a 10t ran 21 m off the carriageway). Why no
  // arc there rather than drawing it onto the bent lane (as drivePath.ts joins its curves): an arc
  // bent by 45° or more is no longer the turn the arc was fitted for, and the old way (the lanes
  // meeting at the node) follows the real lanes; blending at gentler bends was tried and did not
  // lower what the 52 left turns round 銀座四丁目 crossed (the bus's median 0.41 → 0.42 m).
  // The exit counts only where it bends on round the way the car turns. Why not either way (as the
  // approach): an exit bending back the other way does not fold the path, and without its arc a car
  // turning left there crossed 2.07 m over the exit's centre line (0 with it, tests/trafficTurnArc).
  const isInBent = bendsWithin(into, inDir, path.back + taperIn);
  const isOutBent = bendsWithin(out, outDir, path.ahead + taperOut + BEND_BEYOND, Math.sign(theta));
  if (isInBent || isOutBent) return null;
  const points: Vector3[] = [];
  const right: number[] = [];
  const inRight = Math.max(0, into.offset - inLine);
  const outRight = Math.max(0, out.offset - outLine);
  // Moving over before the arc: the lane, drawn right by a smooth ramp up to the arc's line.
  const ramp = (t: number) => t * t * (3 - 2 * t);
  for (let m = taperIn; m > 0; m -= 1) {
    const at = into.lane(path.back + m);
    const share = ramp(1 - m / taperIn);
    points.push(
      at.pos
        .clone()
        .setY(0)
        .add(leftOf(at.dir, (inLine - into.offset) * share)),
    );
    right.push(inRight * share);
  }
  const arcLen: number[] = [0];
  for (let i = 1; i < path.points.length; i++) {
    const a = path.points[i - 1];
    const b = path.points[i];
    arcLen.push((arcLen.at(-1) ?? 0) + Math.hypot(b.x - a.x, b.z - a.z));
  }
  const arcTotal = Math.max(1e-6, arcLen.at(-1) ?? 0);
  path.points.forEach((p, i) => {
    points.push(p.clone().setY(0));
    const f = arcLen[i] / arcTotal;
    right.push(inRight + (outRight - inRight) * f);
  });
  // Moving back to its lane after it.
  const steps = Math.ceil(taperOut);
  for (let i = 1; i <= steps; i++) {
    const m = Math.min(taperOut, i);
    const at = out.lane(path.ahead + m);
    const share = ramp(1 - m / taperOut);
    points.push(
      at.pos
        .clone()
        .setY(0)
        .add(leftOf(at.dir, (outLine - out.offset) * share)),
    );
    right.push(outRight * share);
  }
  const kept: Vector3[] = [];
  const keptRight: number[] = [];
  const len: number[] = [];
  points.forEach((p, i) => {
    const last = kept.at(-1);
    const step = last ? Math.hypot(p.x - last.x, p.z - last.z) : 0;
    const isRepeat = last !== undefined && step < 1e-3;
    if (isRepeat) return;
    kept.push(p);
    keptRight.push(right[i]);
    len.push((len.at(-1) ?? 0) + step);
  });
  const isTooShort = kept.length < 2;
  if (isTooShort) return null;
  return {
    kind,
    radius: path.radius,
    start: -(path.back + taperIn),
    end: path.ahead + taperOut,
    arcStart: -path.back,
    arcEnd: path.ahead,
    points: kept,
    len,
    total: len.at(-1) ?? 0,
    right: keptRight,
  };
}

/**
 * The point `l` metres along the path (clamped to its ends), its direction there, and how far right of
 * its lane the path has already moved the car there (m).
 */
export function pointOnTurn(path: TurnPath, l: number): { pos: Vector3; dir: Vector3; right: number } {
  const { len, points } = path;
  let lo = 0;
  let hi = len.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const isBefore = len[mid] <= l;
    if (isBefore) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  const t = Math.max(0, Math.min(1, (l - len[lo]) / Math.max(1e-6, len[hi] - len[lo])));
  const dir = b.clone().sub(a).setY(0);
  const size = dir.length();
  return {
    pos: a.clone().lerp(b, t),
    dir: size > 1e-9 ? dir.divideScalar(size) : new Vector3(0, 0, 1),
    right: path.right[lo] + (path.right[hi] - path.right[lo]) * t,
  };
}

/** How far along the path the point nearest `p` lies (m, 0 to `total`). */
export function alongTurn(path: TurnPath, p: Vector3): number {
  const { len, points } = path;
  let best = Number.POSITIVE_INFINITY;
  let at = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const seg2 = ex * ex + ez * ez;
    const t = seg2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.z - a.z) * ez) / seg2)) : 0;
    const dist = Math.hypot(a.x + ex * t - p.x, a.z + ez * t - p.z);
    const isNearer = dist < best;
    if (isNearer) {
      best = dist;
      at = len[i] + (len[i + 1] - len[i]) * t;
    }
  }
  return at;
}
