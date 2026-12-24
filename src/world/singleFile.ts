// Narrow two-way streets driven one way at a time (#194).
//
// On a two-way street whose two lanes' centres lie closer than the traffic's look takes a car in
// (TrafficAI.look's band, 2.2 m either side of its line), every car coming the other way is "the car
// in front": two traffic cars meeting there stopped face to face and waited for each other for good
// (#186: 53 % of the cars standing 40 s or more at 高円寺南 were such pairs and the queues behind them).
// Such streets are run as one lane: the stretch between two junctions (a "run" of such pieces joined
// end to end with nothing else at the joints) is entered only while no car is in it, or has claimed it,
// going the other way (TrafficAI.singleFileWait).
//
// The cars outside the traffic keep to the same rule, and the traffic counts them: the self-driving ones
// (AutoDriver.singleFileCap) claim and wait as the traffic does, and the player's car driven by hand
// counts where it is and where it is about to go in (guestEntry). Before, the traffic drove in
// against the player's car and the two stood face to face for good (西新宿, 2026-12).
import { runOf } from "./laneLinks";
import { carriagewayWidth, laneCentreOffset } from "./laneChange";
import { classOf } from "./roadClass";
import type { Vector3 } from "../gpu/math";
import type { RoadGraph, Segment } from "./roads";

/**
 * How far either side of its line the traffic's look takes another car in (m): TrafficAI.look's
 * band and lane line. Two lanes whose centres are nearer than this are one lane to the traffic.
 */
export const LOOK_BAND_M = 2.2;

/**
 * One stretch of single-file street between its two ends (node ids; the same node twice for a loop,
 * an end with nothing beyond for a dead end): its pieces, and for each the way along it toward `ends[1]`.
 */
export type SingleFileRun = {
  id: number;
  ends: [number, number];
  /** Each piece of the run and the way (1: along its coordinates, −1 against) that heads to ends[1]. */
  toB: Map<Segment, 1 | -1>;
  /** Its length (m), the pieces' lengths summed. */
  length: number;
};

/** Which end of its run a car driving `dir` along `seg` heads for (0: ends[0], 1: ends[1]). */
export const headingIn = (run: SingleFileRun, seg: Segment, dir: 1 | -1): 0 | 1 =>
  run.toB.get(seg) === dir ? 1 : 0;

/**
 * Whether the traffic drives `seg` as one lane: a street drawn two-way (its line, whatever one-way
 * applies at this hour) whose two lane centres are closer than the look's band. Why the line's one-way
 * and not the hour's (Segment.oneway): the runs are worked out once per graph, and a street one-way
 * only in the school hours is two-way the rest of the day; while it is one-way no car comes the
 * other way on it, and the wait asks the hour's one-way (TrafficAI.singleFileWait).
 */
export function isSingleFile(seg: Segment): boolean {
  const isStreet = runOf(seg) === null && classOf(seg.line) === "street";
  if (!isStreet || seg.line.oneway !== 0) return false;
  return 2 * laneCentreOffset(seg, 0, 1) < LOOK_BAND_M;
}

/**
 * The single-file runs of a graph, by piece. Two pieces are one run where they meet at a node with
 * nothing else at it (a bend, a tile seam); a junction (three or more pieces), a dead end or a
 * wider street ends a run.
 */
export function singleFileRuns(graph: RoadGraph): Map<Segment, SingleFileRun> {
  const bySeg = new Map<Segment, SingleFileRun>();
  // The other piece at a node joining exactly two, when it is single-file too.
  const onwardAt = (node: number, from: Segment): Segment | null => {
    const ids = graph.nodes.get(node) ?? [];
    if (ids.length !== 2) return null;
    const other = graph.segments[ids[0] === from.id ? ids[1] : ids[0]];
    const isJoined = other !== undefined && other !== from && isSingleFile(other);
    return isJoined ? other : null;
  };
  for (const seed of graph.segments) {
    if (bySeg.has(seed) || !isSingleFile(seed)) continue;
    const run: SingleFileRun = { id: seed.id, ends: [seed.from, seed.to], toB: new Map(), length: 0 };
    const add = (seg: Segment, dir: 1 | -1) => {
      run.toB.set(seg, dir);
      run.length += seg.length;
      bySeg.set(seg, run);
    };
    add(seed, 1);
    // Toward ends[1]: on from the seed's end, each piece entered at `node` heads away from it.
    let node = seed.to;
    let from = seed;
    for (let next = onwardAt(node, from); next && !run.toB.has(next); next = onwardAt(node, from)) {
      const dir: 1 | -1 = next.from === node ? 1 : -1;
      add(next, dir);
      node = dir === 1 ? next.to : next.from;
      from = next;
    }
    run.ends[1] = node;
    // Toward ends[0]: back from the seed's start, each piece entered at `node` heads to ends[1] toward it.
    node = seed.from;
    from = seed;
    for (let next = onwardAt(node, from); next && !run.toB.has(next); next = onwardAt(node, from)) {
      const dir: 1 | -1 = next.to === node ? 1 : -1;
      add(next, dir);
      node = dir === 1 ? next.from : next.to;
      from = next;
    }
    run.ends[0] = node;
  }
  return bySeg;
}

/** A run taken one way: which end it is driven toward. */
export type RunClaim = { run: SingleFileRun; heading: 0 | 1 };

/**
 * What a vehicle holds of the single-file runs. `claims`: the runs ahead it has claimed, for the way it
 * goes. `mouthWait`: the runs it stands waiting at a mouth to enter (the first and those joined on to
 * it), and since when (the traffic's clock); null: not waiting. `wants`: every run on its way it has
 * looked at, claimed or not. `isWorkingFree`: it is at a manoeuvre (切り返し, backing off a wall), and
 * may need the room behind it.
 */
export type SingleFileUser = {
  claims: RunClaim[];
  wants: RunClaim[];
  mouthWait: { runs: RunClaim[]; since: number } | null;
  isWorkingFree?: boolean;
};

/** The runs of the graph and who is in or has claimed them, for the vehicles outside the traffic. */
export type SingleFileBook = {
  runs: ReadonlyMap<Segment, SingleFileRun>;
  /** The traffic's clock (s), for `mouthWait.since`. */
  now: () => number;
  /** Whether someone other than `user` is in `run`, or goes first into it, the other way (TrafficAI.isOpposed). */
  isOpposed: (user: SingleFileUser, run: SingleFileRun, heading: 0 | 1, since: number) => boolean;
  /**
   * Whether `user`, in `here` already, may wait at its end for the runs `ahead`: nobody it would wait for
   * is coming into `here` against it (TrafficAI.isWaitingInsideSafe).
   */
  isWaitingInsideSafe: (user: SingleFileUser, here: RunClaim, ahead: readonly RunClaim[]) => boolean;
};

/**
 * A vehicle outside the traffic, as the runs count it: where it is, the way it faces, its speed (m/s),
 * and what it holds when it drives itself (`user`; null: driven by hand, nobody knows where to).
 */
export type SingleFileGuest = {
  position: Vector3;
  forward: Vector3;
  speed: number;
  user: SingleFileUser | null;
};

/**
 * How far ahead (m of route from the car's centre) runs joined end to end are claimed as one, and the
 * route chosen ahead through them (TrafficAI.singleFileWait). Past it a car goes on as before: from
 * inside a run, it claims what is free. Why not further (#255 took up to 8 roads ahead): a claim made
 * far ahead held the run's other mouth for a car not yet there, and at 高円寺南 (Node, seeds 37–38)
 * cars waited at mouths 103 times against 8 (27 of them 40 s or more, the longest 421 s), 16 of the 21
 * that headed such a queue held only by a claim of a car still on another road.
 */
export const SINGLE_FILE_CHAIN_M = 120;

/**
 * A run a car enters on its way: how far on (m from its centre to the mouth), at which of the steps
 * given, and in which group of runs joined end to end.
 */
export type RunEntry = RunClaim & { at: number; step: number; group: number };

/** The runs entered along `steps` (the roads after `here`, whose end is `toEnd` m on), in order. */
export function runEntries(
  runs: ReadonlyMap<Segment, SingleFileRun>,
  here: Segment,
  toEnd: number,
  steps: ReadonlyArray<{ seg: Segment; dir: 1 | -1 }>,
): RunEntry[] {
  const entries: RunEntry[] = [];
  let at = toEnd;
  let prev = runs.get(here) ?? null;
  let group = 0;
  steps.forEach((step, i) => {
    const run = runs.get(step.seg) ?? null;
    const isOffRuns = run === null;
    if (isOffRuns && entries.length > 0) group++;
    const isEntry = run !== null && run !== prev && step.seg.oneway === 0;
    if (isEntry) entries.push({ run, heading: headingIn(run, step.seg, step.dir), at, step: i, group });
    prev = run;
    at += step.seg.length;
  });
  return entries;
}

/**
 * One look of `user` at the runs ahead (`entries`): claims those it may enter, or says at which mouth
 * it has to wait, and how far on its stop line there is (null: it need not). Runs joined on to the first
 * one (through a junction with no other road between) are claimed with it, all or none.
 * - `reach`: how far ahead it looks for a stop line (m); `lineAt`: where that line is for a mouth
 *   (waitLine).
 * - `isGoingOn`: whether it goes in all the same, claiming what is free (in a run already, where it
 *   cannot wait).
 * - `isCommitted`: whether it could no longer stop at that line (m from its centre); it then claims the
 *   runs as it goes in.
 * TrafficAI.singleFileWait has the reasons.
 */
export function stepSingleFile(
  user: SingleFileUser,
  entries: readonly RunEntry[],
  look: {
    reach: number;
    now: number;
    isGoingOn: (joined: readonly RunEntry[]) => boolean;
    isOpposed: (run: SingleFileRun, heading: 0 | 1, since: number) => boolean;
    lineAt: (mouth: RunEntry) => number;
    isCommitted: (stopAt: number) => boolean;
  },
): number | null {
  const was = user.mouthWait;
  user.mouthWait = null;
  user.wants = entries.map(({ run, heading }) => ({ run, heading }));
  const isClaimed = (e: RunClaim) => user.claims.some((k) => k.run === e.run && k.heading === e.heading);
  // The claims still ahead on its route; the rest given up.
  const kept = user.claims.filter((k) => entries.some((e) => e.run === k.run && e.heading === k.heading));
  user.claims.length = 0;
  user.claims.push(...kept);
  const first = entries[0];
  // By the stop line and not the mouth: turning in off a 40 m road the line is 20 m short of it, and looked
  // for by the mouth it came into the look already too near to stop at.
  const stopAt = first ? look.lineAt(first) : Infinity;
  const isNear = first !== undefined && stopAt < look.reach;
  if (!isNear) return null;
  const isInChain = (e: RunEntry) => e === first || e.at < SINGLE_FILE_CHAIN_M;
  const joined = entries.filter((e) => e.group === first.group && isInChain(e) && !isClaimed(e));
  if (joined.length === 0) return null;
  // Since when it waits (now: it does not), against cars come to wait at the other mouths before it.
  const since = was?.since ?? look.now;
  const isFree = (e: RunEntry) => !look.isOpposed(e.run, e.heading, since);
  const isAllFree = joined.every(isFree);
  if (isAllFree || look.isGoingOn(joined)) {
    user.claims.push(...joined.filter((e) => isAllFree || isFree(e)));
    return null;
  }
  const mouth = joined[0];
  const line = mouth === first ? stopAt : look.lineAt(mouth);
  if (look.isCommitted(line)) {
    user.claims.push(...joined);
    return null;
  }
  const isSameWait = was !== null && was.runs[0].run === mouth.run && was.runs[0].heading === mouth.heading;
  const waited = joined.map((e) => ({ run: e.run, heading: e.heading }));
  user.mouthWait = { runs: waited, since: isSameWait ? was.since : look.now };
  return line;
}

/** Turning into a run, the least room (m) left past its own half width for the car coming out. */
const TURN_IN_ROOM_M = 2.5;

type Step = { seg: Segment; dir: 1 | -1 };

/**
 * How far either side of the node between `before` and `into` the carriageways crossing the way there
 * reach along it (m; 0: none crosses): half of each road's width, by the angle it meets the way at.
 */
function crossedHalf(graph: RoadGraph, before: Segment, into: Step): number {
  const node = into.dir === 1 ? into.seg.from : into.seg.to;
  let half = 0;
  for (const id of graph.nodes.get(node) ?? []) {
    const x = graph.segments[id];
    const isOther = x !== undefined && x !== into.seg && x !== before;
    if (isOther) half = Math.max(half, (carriagewayWidth(x) / 2) * sinAt(graph, node, before, x));
  }
  return half;
}

/** The sine of the angle two roads meet at (0: in line). */
function sinAt(graph: RoadGraph, node: number, a: Segment, b: Segment): number {
  const wayAt = (seg: Segment) => graph.sample(seg, seg.from === node ? 0 : seg.length).dir;
  const u = wayAt(a);
  const v = wayAt(b);
  return Math.abs(u.x * v.z - u.z * v.x);
}

/**
 * Where a car `length` m long stops to wait for a run (m of route from its centre to its stop line):
 * `toEnd` m to the end of `here`, then along `steps`, the run entered at the start of steps[mouth]. Short
 * of the mouth by the carriageways that cross its way there, at least 1 m; turning into the run, clear of
 * it for the car coming out. And with its body in no junction before that one: standing there it would
 * hold whoever comes out of the other street, and be held by them.
 * Why by the angle (2026-12): half the widest other road was taken, and coming along a 40 m road that goes
 * on past the mouth that was 20 m. Why the junctions before: at 西新宿 two mouths lie 10.6 m apart on
 * such a road; a car waiting for the one stood before the other, the car coming out of that one for it,
 * and the autopilot turning right for both.
 */
export function waitLine(
  graph: RoadGraph,
  here: Segment,
  toEnd: number,
  steps: readonly Step[],
  mouth: number,
  length: number,
): number {
  const before = (k: number) => (k === 0 ? here : steps[k - 1].seg);
  let nodeAt = toEnd;
  for (let k = 0; k < mouth; k++) nodeAt += steps[k].seg.length;
  const into = steps[mouth];
  const node = into.dir === 1 ? into.seg.from : into.seg.to;
  const isTurningIn = sinAt(graph, node, before(mouth), into.seg) > 0.5;
  const turnIn = isTurningIn ? carriagewayWidth(into.seg) / 2 + TURN_IN_ROOM_M : 0;
  let line = nodeAt - Math.max(1, turnIn, crossedHalf(graph, before(mouth), into));
  for (let k = mouth - 1; k >= 0; k--) {
    nodeAt -= steps[k].seg.length;
    const half = crossedHalf(graph, before(k), steps[k]);
    const isBodyIn = half > 0 && line - length < nodeAt + half;
    if (isBodyIn) line = nodeAt - Math.max(1, half);
  }
  return line;
}

/** A guest this far off a run's centreline (m) past its half width is not in it. */
const GUEST_BESIDE_M = 0.5;
/** A guest going in: lined up with the run within this (cos 37°) and this far across it (m)… */
const GUEST_LINED_UP = 0.8;
const GUEST_ACROSS_M = 2.5;
/** …moving (m/s), this near its mouth (m) or no longer able to stop short of it at this braking (m/s²). */
const GUEST_MOVING_MPS = 1;
const GUEST_NEAR_M = 6;
const GUEST_BRAKING = 3;

/**
 * The run a vehicle outside the traffic is in, or is about to drive into, and the end it heads for; null:
 * none. In: on a piece of it, by the way it faces. About to: moving, lined up with the run past its mouth
 * and too near to be counted on to stop. Why not the road it stands on alone: a car driven by hand turning
 * in at 20 km/h was counted 6 m after the traffic's car at the other end had gone in.
 * Why not where the navigation would take it: whoever drives by hand need not follow it.
 */
export function guestEntry(
  runs: ReadonlyMap<Segment, SingleFileRun>,
  graph: RoadGraph,
  guest: Pick<SingleFileGuest, "position" | "forward" | "speed">,
): RunClaim | null {
  const { position, forward, speed } = guest;
  const hit = graph.locate(position, 25);
  if (!hit) return null;
  const facing = hit.dir.x * forward.x + hit.dir.z * forward.z;
  const dir: 1 | -1 = facing >= 0 ? 1 : -1;
  const here = runs.get(hit.seg);
  const isBeside = Math.abs(hit.lateral) > hit.seg.line.width / 2 + GUEST_BESIDE_M;
  if (here) {
    const isIn = hit.seg.oneway === 0 && !isBeside;
    return isIn ? { run: here, heading: headingIn(here, hit.seg, dir) } : null;
  }
  if (speed < GUEST_MOVING_MPS) return null;
  const reach = Math.max(GUEST_NEAR_M, (speed * speed) / (2 * GUEST_BRAKING) + GUEST_NEAR_M);
  // The mouths at either end of the road it is on.
  for (const node of [hit.seg.from, hit.seg.to]) {
    for (const id of graph.nodes.get(node) ?? []) {
      const seg = graph.segments[id];
      const run = runs.get(seg);
      if (!run || seg.oneway !== 0) continue;
      const into: 1 | -1 = seg.from === node ? 1 : -1;
      const mouth = graph.sample(seg, into === 1 ? 0 : seg.length);
      const ax = mouth.dir.x * into;
      const az = mouth.dir.z * into;
      const dx = mouth.pos.x - position.x;
      const dz = mouth.pos.z - position.z;
      const toMouth = dx * ax + dz * az;
      const across = Math.abs(dx * az - dz * ax);
      const isLinedUp = forward.x * ax + forward.z * az > GUEST_LINED_UP && across < GUEST_ACROSS_M;
      const isGoingIn = isLinedUp && toMouth > -GUEST_NEAR_M && toMouth < reach;
      if (isGoingIn) return { run, heading: headingIn(run, seg, into) };
    }
  }
  return null;
}
