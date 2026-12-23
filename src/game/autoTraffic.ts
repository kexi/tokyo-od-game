import { Vector3 } from "../gpu/math";
import type { RoadGraph, Segment } from "../world/roads";
import type { Approach, TrafficControl } from "../world/trafficControl";
import { carriagewayWidth } from "../world/laneChange";
import type { Route } from "./navigation";

/**
 * 自動運転と他の交通: what the self-driving car makes of the vehicles round it. A vehicle stopped
 * ahead is either part of a queue (for a signal, a 一時停止, a junction, a jam: it will move, so
 * wait behind it) or a blockage (a parked car, a car that has stood with nothing in front of it for
 * a while: pass it where the law allows, 第17条第5項第3号). Plus the 車間距離 (第26条), the places
 * where passing is not allowed (第30条), the look at oncoming and following traffic before moving
 * across (第17条第5項・第26条の2第2項・第28条第4項), yielding at junctions (第36条・第37条・第43条)
 * and not entering a junction or a crosswalk it could not leave (第50条).
 */

/** A road user the driver can see, from the traffic and parking systems (read-only). */
export type DriveObstacle = {
  position: Vector3;
  /**
   * vehicle: in traffic (it may move off); parked: left at the kerb (it will not); person: on foot;
   * rider: a bicycle at the left edge of the carriageway (第18条第1項), passed within the lane by
   * kerbPass.ts (AutoDriver.kerbRiders) and never taken for a stalled car.
   */
  kind: "vehicle" | "parked" | "person" | "rider";
  /** Forward speed (m/s) and heading (atan2(x, z)). */
  speed?: number;
  heading?: number;
  /** Half its length: 2.25 m for a car, more for a bus or a truck. */
  halfLength?: number;
  /**
   * Half its body's width (m): a rider's (RIDER_HALF_WIDTH 0.3 when absent), a traffic car's from
   * its model (a bus 1.245 m; OTHER_WIDTH_HALF when absent).
   */
  halfWidth?: number;
  /** A rider stopped at the edge to let the car by (第27条第2項): passed at YIELD_PASS's speed. */
  yielding?: boolean;
  /** The same thing from one look to the next (its scene object), to time how long it has stood. */
  key?: object;
  /**
   * Who it is (traffic car, kerbside parked car, the player's car, the robotaxi, a patrol), for
   * the log only (autopilot_front_pick). Why not fold it into `kind`: kind is what the driving
   * reads (moves off or not), and a patrol or the robotaxi drives like traffic.
   */
  source?: DriveSource;
};

/** Who a vehicle in a driver's look is (DriveObstacle.source), for the log only. */
export type DriveSource = "traffic" | "parked" | "player" | "robotaxi" | "patrol";

/**
 * Half the length of a traffic model (vehicleModels.ts kinds, null: an ordinary car), from the
 * measured glb sizes (knowledge/large-vehicles-blender.md, police-vehicles-blender.md).
 */
export function halfLengthOf(kind: string | null): number {
  const halves: Record<string, number> = {
    bus: 5.25,
    truck10t: 6,
    truck8t: 4.4,
    motorbike: 1.05,
    patrol: 2.47,
    unmarked: 2.47,
    shirobai: 1.08,
    // bicycle.glb's length 1.85 m (design .qa/realism-design/bicycles-strollers.md §3.2).
    bicycle: 0.93,
  };
  return (kind && halves[kind]) || 2.25;
}

/** A 横断歩道 across a street: the street, the distance along it, the place. */
export type CrossingRef = { seg: Segment; s: number; pos: Vector3 };

/** An obstacle placed on the route: route distance of its centre and offset left of the driven path. */
export type Seen = {
  o: DriveObstacle;
  at: number;
  lateral: number;
  half: number;
  /** Speed along the route (+ the same way, − oncoming). */
  along: number;
  /** Seconds it has stood still (0 while moving). */
  stoppedFor: number;
  /** How much further across the path its body reaches than an ordinary car lined up (widthBeyond). */
  wide: number;
};

export const OWN_HALF = 2.15;
export const OWN_WIDTH_HALF = 0.92;
const OTHER_WIDTH_HALF = 0.95;

/**
 * How much further across the path a vehicle's body reaches than an ordinary car lined up with it
 * (m, 0 or more): its box (half length `half`, half width) turned by its heading against the path's
 * direction `dir` at its place, less OTHER_WIDTH_HALF. The bands that look for a vehicle in the
 * car's lane (IN_LANE, the front's band) test its centre and are sized for that ordinary car; they
 * are widened by this. Why: at 三原橋 (2026-12) a bus (2.49 m wide) 6° off the car's line, its centre
 * just over 1.7 m across, was out of the band while its back corner was in front of the car's nose,
 * and the autopilot drove into it at 27 km/h with nothing ahead. 0 for people, riders (kerbPass.ts
 * weighs their width) and vehicles of no heading, so an ordinary car lined up is looked at as before.
 */
export function widthBeyond(o: DriveObstacle, half: number, dir: Vector3): number {
  const isBody = o.kind === "vehicle" || o.kind === "parked";
  if (!isBody || o.heading === undefined) return 0;
  const hx = Math.sin(o.heading);
  const hz = Math.cos(o.heading);
  const along = Math.abs(hx * dir.x + hz * dir.z);
  const across = Math.abs(hx * dir.z - hz * dir.x);
  const reach = half * across + (o.halfWidth ?? OTHER_WIDTH_HALF) * along;
  return Math.max(0, reach - OTHER_WIDTH_HALF);
}

/** 側方間隔 kept to a parked or stopped car when passing (m between the bodies). */
export const SIDE_GAP = 0.6;
/** In our lane: closer to the path than our half width + theirs (and a little). */
export const IN_LANE = 1.7;
/** A junction box reaches at least this far either side of its node (m); wider crossing roads widen it. */
export const BOX_HALF_MIN_M = 3;
/** 停止時の車間 behind a car in a queue, and behind one that may have to be passed (room to pull out). */
export const QUEUE_GAP = 2.5;
export const PASS_GAP = 6;
/** Standing this long with nothing ahead of it to wait for: stalled (故障・事故・停車) — a blockage. */
export const STALL_SECONDS = 10;
/** 第30条第3号: no passing in a junction, at a crosswalk, or within 30 m before them. */
export const NO_PASS_BEFORE = 30;
const REACTION = 0.75; // s
const FOLLOW_DECEL = 4; // m/s², a firm stop
const PASS_SPEED = 4.5; // m/s while beside the obstacle (16 km/h: 側方間隔 is small)

/** Lined up with the path or the street: the heading's dot with its direction over this. */
export const LINED_UP = 0.5;
/** Slower than this (m/s) the car stands: for passing() and for the slant of the front's band. */
export const STANDING_SPEED = 0.3;
/**
 * How far back along the path the nose's drift across it is measured from (m). Why not shorter:
 * 3–5 m take in the passing drift at a turn's entry and exit (0.8–1.0 s later through the turns of
 * the D4 v2 trial; 8 m is the shortest at 0.3 s or under). Why not longer: 12 m notices a car
 * leaving its path 6.7 m later (a 6° slant leaves a car 52 m on only 0.3 m over a stopping distance).
 */
export const DRIFT_SPAN_M = 8;
/**
 * The least run along the path a drift is taken over (m); shorter, the last value holds. Why not
 * longer: a slant from the start is noticed that much later (0.5 m costs T-f7 0.5 m of its gap).
 * Why not shorter: over a few centimetres a sway of the nose is a large drift (the heading's slant,
 * the smaller of the two, holds it while the heading is along the path).
 */
export const DRIFT_MIN_M = 0.5;

/**
 * How far the heading points across the path per metre along it (left +), from the heading and
 * the path's direction at the nose: 0 in a pass (its 1.95 m band counts on the nose being out
 * already) and when the car is not lined up with the path (LINED_UP or under, as traffic()'s
 * isAligned), when it turns across the street or manoeuvres and a slope along the path says nothing.
 */
export function slantOnPath(heading: Vector3, pathDir: Vector3, isPassing: boolean): number {
  const alongPath = heading.x * pathDir.x + heading.z * pathDir.z;
  const isLinedUp = alongPath > LINED_UP;
  if (isPassing || !isLinedUp) return 0;
  // Left of travel (dx, dz) is (dz, −dx), as placeOnRoute's lateral.
  const acrossPath = heading.x * pathDir.z - heading.z * pathDir.x;
  return acrossPath / alongPath;
}

/**
 * The slant the front's band sweeps by (D4 v2): the smaller of the heading's slant (slantOnPath)
 * and the nose's drift across the path (NoseDrift), when both point the same way; 0 when they
 * point apart, either is 0, or the car stands. Why not the heading alone (#125): a car following a
 * bend of its path heads off the path's tangent though its nose stays on the line, and the band
 * took in cars beside the turn (37 of 131 ordinary turns stood for good). Why not the drift alone:
 * after the car is back on its line the drift of the 8 m behind lingers, and when slow a sway of
 * the nose is a large drift. Why 0 while standing and not the last slant: standing, neither
 * changes, and a car taken in by them could not be let go.
 */
export function frontSlant(headingSlant: number, drift: number, isStanding: boolean): number {
  if (isStanding) return 0;
  const isSameWay = headingSlant * drift > 0;
  if (!isSameWay) return 0;
  return Math.abs(headingSlant) < Math.abs(drift) ? headingSlant : drift;
}

/**
 * The nose's drift across the path per metre along it (left +), over the last DRIFT_SPAN_M: from
 * the newest place noted that far back or more (the oldest while the car has not come that far),
 * held at its last value over runs under DRIFT_MIN_M, 0 after a reset. A place more than
 * DRIFT_MIN_M back along the path from the last starts afresh. The driver resets it while standing,
 * on a new route or place, and when its look did not run the update before.
 */
export class NoseDrift {
  private readonly at: number[] = [];
  private readonly lateral: number[] = [];
  private drift = 0;

  get value(): number {
    return this.drift;
  }

  reset(): void {
    this.at.length = 0;
    this.lateral.length = 0;
    this.drift = 0;
  }

  /** Notes the nose `at` m along the path and `lateral` m across it; returns the drift. */
  note(at: number, lateral: number): number {
    const last = this.at.length - 1;
    const isBack = last >= 0 && at < this.at[last] - DRIFT_MIN_M;
    if (isBack) this.reset();
    // Drop the places older than the newest one DRIFT_SPAN_M back or more.
    let drop = 0;
    while (drop + 1 < this.at.length && this.at[drop + 1] <= at - DRIFT_SPAN_M) drop++;
    if (drop > 0) {
      this.at.splice(0, drop);
      this.lateral.splice(0, drop);
    }
    const run = this.at.length > 0 ? at - this.at[0] : 0;
    const isFarEnough = run >= DRIFT_MIN_M;
    if (isFarEnough) this.drift = (lateral - this.lateral[0]) / run;
    const newest = this.at.length - 1;
    const hasMoved = newest < 0 || at > this.at[newest] + 1e-4;
    if (hasMoved) {
      this.at.push(at);
      this.lateral.push(lateral);
    }
    return this.drift;
  }
}

/**
 * Whether a vehicle `lateral` m across the path, `ahead` m on from the nose, may be the car in front
 * (第26条): across between where the nose is now (`own`) and where it heads to by then (`own` +
 * `ahead` × `slant`), with the band on both sides. With no slant: `own` ± band, the test before D4.
 * Why the whole stretch between and not where it heads alone: a car turning back to its path would
 * lose one near its lateral now. Why not the two bands alone: far on they part, and the car passes
 * through the gap between them. Why across the path and not straight along the heading: round a
 * bend the heading leaves the street, the path does not (it would take in parked and oncoming cars).
 * The same holds for the slant itself: it is frontSlant's (the heading's slant alone, #125, also
 * swept across the street in turns and bends). It is the test before D4 only with no slant.
 */
export function isInFrontBand(
  lateral: number,
  own: number,
  slant: number,
  ahead: number,
  band: number,
): boolean {
  const reach = Math.max(0, ahead) * slant;
  // As the middle and half width of the stretch: with no slant this is |lateral − own| < band to
  // the last bit, the same float test as before.
  const middle = own + reach / 2;
  return Math.abs(lateral - middle) < band + Math.abs(reach) / 2;
}

/**
 * 第26条: the gap to the car ahead must let us stop if it stops suddenly — reaction plus braking,
 * v·0.75 s + v²/(2·4 m/s²): 37 m at 50 km/h (the textbook "speed − 15" is 35 m), 13 m at 25 km/h.
 * Returns the fastest speed (m/s) whose stopping distance fits in `gap` metres.
 */
export function followSpeed(gap: number): number {
  if (gap <= 0) return 0;
  const a = FOLLOW_DECEL;
  return Math.max(0, -a * REACTION + Math.sqrt(a * a * REACTION * REACTION + 2 * a * gap));
}

/** Route distance and signed offset (left +) of `p` on the driven path within [from, to]. */
export function placeOnRoute(
  route: Pick<Route, "points" | "cum">,
  p: Vector3,
  from: number,
  to: number,
  /** A path index near `from` (the driver's progress), to start the search from. */
  hint = 1,
): { at: number; lateral: number; dir: Vector3; dist: number } | null {
  let best: { at: number; lateral: number; d: number; i: number } | null = null;
  let i = Math.max(1, Math.min(hint, route.cum.length - 1));
  while (i > 1 && route.cum[i - 1] > from) i--;
  while (i < route.cum.length - 1 && route.cum[i] < from) i++;
  for (; i < route.points.length && route.cum[i - 1] <= to; i++) {
    const a = route.points[i - 1];
    const b = route.points[i];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const len = Math.hypot(ex, ez);
    if (len < 1e-6) continue;
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * ex + (p.z - a.z) * ez) / (len * len)));
    const cx = a.x + ex * t;
    const cz = a.z + ez * t;
    const d = Math.hypot(p.x - cx, p.z - cz);
    if (best && d >= best.d) continue;
    // Left of travel (dx, dz) is (dz, −dx) in this frame.
    const lateral = ((p.x - cx) * ez - (p.z - cz) * ex) / len;
    best = { at: route.cum[i - 1] + (route.cum[i] - route.cum[i - 1]) * t, lateral, d, i };
  }
  if (!best) return null;
  const a = route.points[best.i - 1];
  const b = route.points[best.i];
  // `dist` > |lateral|: the point lies off either end of the window, not beside the path.
  return { at: best.at, lateral: best.lateral, dir: b.clone().sub(a).setY(0).normalize(), dist: best.d };
}

/** A junction on the route ahead: where it is (route distance of its node), its half size. */
export type JunctionAhead = {
  at: number;
  node: number;
  pos: Vector3;
  /** Half the width of the widest crossing street: the box is at ± this from the node. */
  half: number;
  /** Arriving street and direction. */
  inSeg: Segment;
  inDir: Vector3;
  /** Other streets at the node (for priority, 第36条). */
  others: Segment[];
  /** Signalled for us (交通整理の行われている交差点). */
  signalled: boolean;
};

/** A junction's own stop line (not a 単路 crossing's in front of it). */
const isJunctionLine = (ap: Approach): boolean => ap.site === "junction";

/** How near (m, centre to the path) a vehicle's course may come to the turn still to drive. */
export const TURN_CROSS_CLEAR = 3;
/** Lined up with the turn's path (crossesTurn): the heading's dot with its direction over this. */
const TURN_LINED_UP = 0.9;

/**
 * Whether a vehicle moving through a junction crosses the stretch of a right turn the car has still
 * to drive: it is across the path now, or its course straight on at its speed comes within
 * TURN_CROSS_CLEAR of it within `horizon` s. Not one lined up with the path where it is and on it
 * (TURN_LINED_UP, IN_LANE): that is a car in front, followed by the front's band. Why its course
 * and not only the cars facing the car (AutoDriver.oncoming, heading within 45° of straight at it,
 * 第37条): at 三原橋 (2026-12) a car came straight across from the narrow street on the left (out
 * of its 一時停止 without yielding to the wide street, the traffic's side) while the autopilot
 * waited for the oncoming cars; it moved off once they had gone and met the crossing car at up to
 * 14 km/h in the street both went into. crossing() (第36条) lets it be: the wide street has
 * priority. Defensive, as a driver keeps a look out for one who does not yield. A car from the other
 * way turning left faces across once into its turn, and is let by the same way. Why straight on
 * and not its curve: the look has its heading and speed only; a car turning sweeps its course
 * across the turn's path while it turns, which is when it has to be let by.
 */
export function crossesTurn(
  path: readonly Vector3[],
  o: { position: Vector3; heading: number; speed: number },
  horizon: number,
): boolean {
  if (path.length < 2 || o.speed < 0.5) return false;
  const hx = Math.sin(o.heading);
  const hz = Math.cos(o.heading);
  const nearest = (x: number, z: number) => {
    let best = Infinity;
    let at = 0;
    path.forEach((p, i) => {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < best) {
        best = d;
        at = i;
      }
    });
    return { d: best, i: at };
  };
  const now = nearest(o.position.x, o.position.z);
  const a = path[Math.min(now.i, path.length - 2)];
  const b = path[Math.min(now.i, path.length - 2) + 1];
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const isLinedUp = (hx * (b.x - a.x) + hz * (b.z - a.z)) / len > TURN_LINED_UP;
  if (isLinedUp && now.d < IN_LANE) return false;
  if (now.d < TURN_CROSS_CLEAR) return true;
  for (let t = 0.25; t <= horizon + 1e-9; t += 0.25) {
    const reach = o.speed * t;
    if (nearest(o.position.x + hx * reach, o.position.z + hz * reach).d < TURN_CROSS_CLEAR) return true;
  }
  return false;
}

/** Junctions (nodes of three or more streets) on the route between `from` and `to`. */
export function junctionsAhead(
  route: Route,
  graph: RoadGraph,
  control: TrafficControl,
  from: number,
  to: number,
): JunctionAhead[] {
  const out: JunctionAhead[] = [];
  for (let k = 1; k < route.steps.length; k++) {
    const at = route.stepStart[k];
    if (at < from) continue;
    if (at > to) break;
    const prev = route.steps[k - 1];
    const node = prev.dir === 1 ? prev.seg.to : prev.seg.from;
    const ids = graph.nodes.get(node) ?? [];
    if (ids.length < 3) continue;
    const others = ids
      .map((id) => graph.segments[id])
      .filter((s) => s !== prev.seg && s !== route.steps[k].seg);
    const half = Math.max(BOX_HALF_MIN_M, ...others.map((s) => s.line.width / 2));
    const pos = prev.dir === 1 ? prev.seg.pts[prev.seg.pts.length - 1] : prev.seg.pts[0];
    const before = prev.dir === 1 ? prev.seg.pts[prev.seg.pts.length - 2] : prev.seg.pts[1];
    const inDir = pos.clone().sub(before).setY(0).normalize();
    // The stop line of a signal for this approach stands just before the box.
    const travelEnd = route.stepEntry[k - 1] + (at - route.stepStart[k - 1]);
    // Only the junction's own stop lines: a 単路 crossing's in front of it (nearer) would hide
    // them, and does not signal the junction itself.
    const stop = control.nextStop(prev.seg, prev.dir, Math.max(0, travelEnd - 40), isJunctionLine);
    const signalled = stop !== null && stop.approach.kind === "signal" && stop.dist < 45;
    out.push({ at, node, pos, half, inSeg: prev.seg, inDir, others, signalled });
  }
  return out;
}

/** Crosswalks across the route's streets between `from` and `to` (route distance, exact). */
export const crossingsAhead = (
  route: Route,
  crossings: readonly CrossingRef[],
  from: number,
  to: number,
): number[] => crosswalksOnRoute(route, crossings, from, to).map((c) => c.at);

/** The same with the crosswalk itself, nearest first. */
export function crosswalksOnRoute<C extends CrossingRef>(
  route: Route,
  crossings: readonly C[],
  from: number,
  to: number,
): Array<{ at: number; crossing: C }> {
  const out: Array<{ at: number; crossing: C }> = [];
  for (const c of crossings) {
    route.steps.forEach((st, k) => {
      if (st.seg !== c.seg) return;
      const travel = st.dir === 1 ? c.s : st.seg.length - c.s;
      const at = route.stepStart[k] + (travel - route.stepEntry[k]);
      const end = k + 1 < route.stepStart.length ? route.stepStart[k + 1] : route.length;
      const isOnStep = at >= route.stepStart[k] - 0.5 && at <= end + 0.5;
      if (isOnStep && at >= from && at <= to) out.push({ at, crossing: c });
    });
  }
  return out.toSorted((a, b) => a.at - b.at);
}

export type Verdict =
  | { kind: "clear" }
  /** Moving along ahead of us, or stopped for a reason: wait behind it. */
  | { kind: "queue"; leader: Seen }
  /** Stopped with nothing to wait for (parked, stalled): pass all of `chain` if the law allows. */
  | { kind: "blockage"; leader: Seen; chain: Seen[] }
  /** Stopped, reason unknown yet: wait well back (room to pull out) and watch. */
  | { kind: "unsure"; leader: Seen };

/**
 * What the nearest vehicle in our lane ahead is doing. Stopped vehicles are followed forward to
 * the head of their line. A parked head (and a line of parked cars) is a blockage at once: it will
 * not move, wherever it stands. Otherwise a head stopped at a red/yellow light or a 一時停止, near a
 * junction or a crosswalk, or behind a person, makes a queue; one that has stood STALL_SECONDS with
 * none of those is stalled, and the line a blockage once all of it has stood that long (cars waiting
 * behind a parked car do not pass it here, so they stay put too). Anything moving along with us is
 * traffic to follow.
 */
export function judgeAhead(
  inLane: readonly Seen[],
  isWaitingPoint: (at: number) => boolean,
  people: readonly number[],
): Verdict {
  const leader = inLane[0];
  if (!leader) return { kind: "clear" };
  const isMoving = (s: Seen) => s.o.kind !== "parked" && s.along > 1;
  if (isMoving(leader)) return { kind: "queue", leader };
  const chain: Seen[] = [leader];
  for (const next of inLane.slice(1)) {
    const head = chain[chain.length - 1];
    const gap = next.at - next.half - (head.at + head.half);
    if (gap > 12) break;
    // Traffic moving off ahead of the line: a jam that is clearing.
    if (isMoving(next)) return { kind: "queue", leader };
    chain.push(next);
  }
  const head = chain[chain.length - 1];
  // A line with a rider in it is a queue: a standing bicycle waits (a signal, a car ahead of it) and
  // is never passed as a stalled car nor given up behind (AutoDriver hands the riders at the edge to
  // kerbRiders before this; one left here is in the middle of the lane). Why not only keep it out of
  // the stalled test: the line then falls through to "unsure", and whenBlocked gives up after 60 s.
  const hasRider = chain.some((s) => s.o.kind === "rider");
  if (hasRider) return { kind: "queue", leader };
  const isLineStuck = chain.every((s) => s.o.kind === "parked" || s.stoppedFor >= STALL_SECONDS);
  const isAllParked = chain.every((s) => s.o.kind === "parked");
  if (isAllParked) return { kind: "blockage", leader, chain };
  const isPersonAhead = people.some((at) => at > head.at && at - head.at < head.half + 8);
  if (isPersonAhead || isWaitingPoint(head.at + head.half)) return { kind: "queue", leader };
  if (isLineStuck) return { kind: "blockage", leader, chain };
  return { kind: "unsure", leader };
}

export type PassPlan = {
  /** Lateral shift (m, negative = to the right) that clears the line by SIDE_GAP. */
  shift: number;
  /** Route distance where the car can turn back in: past the head with the rear clear. */
  endAt: number;
};

/**
 * Whether and how to pass a blockage (第17条第5項第3号: 障害のため左側部分を通行することが
 * できないとき, はみ出しはできるだけ少なく), checking what the game can model:
 * - 第30条: not in a junction, at a crosswalk, or within 30 m before them (applied to stalled and
 *   parked vehicles alike: the conservative reading), nor round a corner of the route;
 * - the body stays on the carriageway after the shift;
 * - 第17条第5項・第28条第4項: oncoming traffic clear for the whole pass with time to spare, and
 *   nothing stopped in the way on the right;
 * - 第26条の2第2項・第29条: no vehicle coming up from behind (or already passing) where it moves to.
 * Returns why not, or the plan.
 */
export function passPlan(args: {
  at: number;
  speed: number;
  chain: readonly Seen[];
  others: readonly Seen[];
  junctions: readonly JunctionAhead[];
  crossings: readonly number[];
  route: Route;
  /** Offset of the lane we drive in, left of the centreline (m), and the street there. */
  laneOffset: number;
  seg: Segment;
}): PassPlan | { why: "place" | "corner" | "width" | "oncoming" | "behind" } {
  const { at, chain, others, route, seg } = args;
  const head = chain[chain.length - 1];
  const shift = Math.min(
    0,
    Math.min(...chain.map((s) => s.lateral)) - (OTHER_WIDTH_HALF + OWN_WIDTH_HALF + SIDE_GAP),
  );
  const endAt = head.at + head.half + OWN_HALF + 2;
  // The whole pass: from pulling out (now) to being back in the lane (~10 m after endAt).
  const passEnd = endAt + 10;
  const isInZone = (start: number, end: number) => at < end && passEnd > start;
  const isNearJunction = args.junctions.some((j) => isInZone(j.at - j.half - NO_PASS_BEFORE, j.at + j.half));
  const isNearCrossing = args.crossings.some((c) => isInZone(c - 2 - NO_PASS_BEFORE, c + 2));
  if (isNearJunction || isNearCrossing) return { why: "place" };
  // 道路の曲がり角付近 (第30条第1号): any turn or a bend sharper than a gentle curve.
  const isCorner = route.corners.some(
    (c) => c.from < passEnd && c.to > at && (c.kind !== "bend" || c.radius < 60),
  );
  if (isCorner) return { why: "corner" };
  // The body's right edge after the shift must stay on the carriageway (a margin to the kerb).
  const rightEdge = args.laneOffset + shift - OWN_WIDTH_HALF;
  if (rightEdge < -carriagewayWidth(seg) / 2 + 0.3) return { why: "width" };
  // Band we sweep while beside the line: our centre at `shift` from the path.
  const lo = shift - OWN_WIDTH_HALF - OTHER_WIDTH_HALF - 0.3;
  const hi = shift + OWN_WIDTH_HALF + OTHER_WIDTH_HALF + 0.3;
  const isInBand = (s: Seen) => s.lateral > lo && s.lateral < hi;
  // Time for the pass: signal 3 s, out, beside, signal 3 s, back (施行令 第21条).
  const seconds = 6 + (passEnd - at) / PASS_SPEED;
  for (const s of others) {
    if (chain.includes(s)) continue;
    const isOncoming = s.along < -0.5;
    if (isOncoming && s.at > at) {
      // It must still be beyond the end of the pass when we are done, with 20 m to spare.
      const reach = s.at - -s.along * seconds;
      if (reach < passEnd + 20) return { why: "oncoming" };
      continue;
    }
    // Stopped or slow (a person too) where we would drive: no way through.
    const isInTheWay = isInBand(s) && s.at > at - OWN_HALF && s.at < passEnd + 5 && s.along < PASS_SPEED;
    if (isInTheWay) return { why: "oncoming" };
    // Coming up behind on the right faster than we will be (第26条の2第2項), or passing already (第29条).
    const isBehind = isInBand(s) && s.at < at && s.at > at - 50 && s.along > args.speed + 0.5;
    if (isBehind) return { why: "behind" };
  }
  return { shift, endAt };
}
