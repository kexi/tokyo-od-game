import type { Vector3 } from "../gpu";
import type { AppliedRegulations } from "./regulations";
import { isEnterable } from "./roadClass";
import { crosswalkBack, gapsOf, junctionClearance, MARKING } from "./roadMarkings";
import type { RoadGraph, Segment } from "./roads";

type Incoming = { seg: Segment; dir: 1 | -1 };
type Entry = Incoming & { node: number; bearing: Vector3 };
type Leg = Incoming & { downstream: number };
const STRAIGHT = Math.cos(Math.PI / 6);

/** A cut in the same road, never a branch, a wrong-way entrance or a corner. */
function upstream(graph: RoadGraph, leg: Leg, bearing: Vector3): Leg | null {
  const { seg, dir } = leg;
  const node = dir === 1 ? seg.from : seg.to;
  const ends = graph.nodes.get(node);
  const isCut = ends?.length === 2;
  if (!isCut) return null;
  const other = graph.segments[ends[0] === seg.id ? ends[1] : ends[0]];
  const toward = other.to === node ? 1 : -1;
  const wrongWay = other.oneway !== 0 && other.oneway !== toward;
  const blocked = wrongWay || other.closed || !isEnterable(other.line);
  if (blocked) return null;
  const sample = graph.sample(other, toward === 1 ? other.length - 0.5 : 0.5);
  const bendsAway = sample.dir.dot(bearing) * toward < STRAIGHT;
  if (bendsAway) return null;
  return { seg: other, dir: toward, downstream: leg.downstream + seg.length };
}

/**
 * The head faces the junction entry, but the stop line can be several short map links earlier.
 * Distances for the stop and the crosswalk are measured back from the same real junction.
 */
export function junctionStop(graph: RoadGraph, regs: AppliedRegulations, entry: Entry) {
  const clearance = junctionClearance(graph, entry.node, entry.seg);
  const fromNode = clearance + 5;
  const reach = fromNode + 15;
  const legs: Leg[] = [];
  let leg: Leg | null = { seg: entry.seg, dir: entry.dir, downstream: 0 };
  let walk: number | null = null;
  while (leg && leg.downstream < reach) {
    const current: Leg = leg;
    const { seg, dir, downstream } = current;
    const revisited = legs.some((l) => l.seg === seg);
    if (revisited) break;
    legs.push(leg);
    let surveyed: number | null = null;
    for (const line of regs.stopLines) {
      const matches = line.seg === seg && line.dir === dir && line.at >= 1 && line.at <= seg.length;
      if (!matches) continue;
      const distance = downstream + seg.length - line.at;
      const nearer = distance >= 2 && distance <= reach && (surveyed === null || line.at > surveyed);
      if (nearer) surveyed = line.at;
    }
    if (surveyed !== null) return { ...leg, before: legs.slice(0, -1), at: surveyed, clearance };
    if (walk === null) {
      const back = crosswalkBack(graph, seg, dir, regs, reach - downstream);
      if (back !== null) walk = downstream + back;
    }
    const reachesNextCut: boolean = downstream + seg.length < reach;
    if (!reachesNextCut) break;
    leg = upstream(graph, current, entry.bearing);
  }

  // Without a survey, leave 2 m before the nearer edge of the crosswalk.
  const clearWalk = walk === null ? 0 : walk + MARKING.crosswalkDepth / 2 + 2;
  const wanted = Math.max(fromNode, clearWalk);
  for (const [i, part] of legs.entries()) {
    const { seg, dir, downstream } = part;
    const back = Math.max(wanted - downstream, 0);
    const tooShort = seg.length - back < 1;
    if (tooShort) continue;
    const safe = outsideOtherRoads(graph, seg, dir, back);
    if (safe === null) continue;
    return { ...part, before: legs.slice(0, i), at: seg.length - safe, clearance };
  }
  return null;
}

/**
 * A guessed stop line `back` m before the node traffic on `seg` travelling `dir` heads into, moved
 * back out of any other road's carriageway it lies in (crossingGaps: the short links of a big
 * junction, or a main road whose guess reaches over a side road's) to 1 m before that carriageway.
 * Null where that leaves no room on this segment.
 */
function outsideOtherRoads(graph: RoadGraph, seg: Segment, dir: 1 | -1, back: number): number | null {
  const gaps = gapsOf(graph, seg, []);
  let moved = back;
  for (;;) {
    const s = dir === 1 ? seg.length - moved : moved;
    const gap = gaps.find(([a, b]) => s >= a && s <= b);
    if (!gap) return moved;
    // Away from the node: towards s = 0 for traffic along the coordinates, else towards the end.
    moved = dir === 1 ? seg.length - (gap[0] - 1) : gap[1] + 1;
    if (moved > seg.length - 1) return null;
  }
}
