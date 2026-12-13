// Narrow two-way streets driven one way at a time (#194).
//
// On a two-way street whose two lanes' centres lie closer than the traffic's look takes a car in
// (TrafficAI.look's band, 2.2 m either side of its line), every car coming the other way is "the car
// in front": two traffic cars meeting there stopped face to face and waited for each other for good
// (#186: 53 % of the cars standing 40 s or more at 高円寺南 were such pairs and the queues behind them).
// Such streets are run as one lane: the stretch between two junctions (a "run" of such pieces joined
// end to end with nothing else at the joints) is entered only while no car is in it, or has claimed it,
// going the other way (TrafficAI.singleFileWait).
import { runOf } from "./laneLinks";
import { laneCentreOffset } from "./laneChange";
import { classOf } from "./roadClass";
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
