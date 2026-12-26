import type { Vector3 } from "../gpu";
import { isPatrolStreet } from "../world/roadClass";
import { isInForce } from "../world/regulations";
import type { RoadGraph, Segment } from "../world/roads";
import type { RouteWorld } from "./drivingRoute";
import { turnBit } from "./navigation";

type StreetSpot = { seg: Segment; pos: Vector3; along: Vector3; ahead: number };
type Search = {
  min: number;
  max: number;
  width: number;
  /** Clear space before and after the spot (m), including any signs and cones. */
  before: number;
  after: number;
  oncoming: boolean;
};

/**
 * Follow the most direct legal continuation of a surface street. Starting at the next junction
 * skips the whole stretch in front of the driver; at a dead end exits() even doubles back.
 */
export function patrolRoadAhead(
  graph: RoadGraph,
  from: Vector3,
  forward: Vector3,
  search: Search,
  rules: RouteWorld | null,
): StreetSpot | null {
  const hit = graph.locate(from, 20);
  const isStreet = hit && isPatrolStreet(hit.seg.line) && !hit.seg.closed;
  if (!isStreet) return null;
  let seg = hit.seg;
  const offRoad = graph.nearestOn(seg, from).dist > seg.line.width / 2 + 1;
  if (offRoad) return null;
  let dir: 1 | -1 = hit.dir.dot(forward) >= 0 ? 1 : -1;
  const wrongWay = seg.oneway !== 0 && seg.oneway !== dir;
  if (wrongWay) return null;
  let entry = -(dir === 1 ? hit.s : seg.length - hit.s);
  const visited = new Set<number>();
  while (entry < search.max && visited.size < 30) {
    visited.add(seg.id);
    const first = Math.max(search.min, entry + search.before);
    const last = Math.min(search.max, entry + seg.length - search.after);
    const hasRoom = first <= last && seg.line.width >= search.width;
    const canStand = hasRoom && (!search.oncoming || seg.oneway === 0);
    if (canStand) {
      const ahead = Math.min(last, Math.max(first, search.min + 20));
      const s = dir === 1 ? ahead - entry : seg.length - (ahead - entry);
      const sample = graph.sample(seg, s);
      const offset = sample.pos.clone().sub(from).setY(0);
      // On a road that folds back, the unit could materialise right beside the car.
      const isAhead = offset.dot(forward) > 0 && offset.length() > search.min * 0.8;
      if (isAhead) return { seg, pos: sample.pos, along: sample.dir.multiplyScalar(dir), ahead };
    }
    entry += seg.length;
    const node = dir === 1 ? seg.to : seg.from;
    const into = graph.sample(seg, dir === 1 ? seg.length : 0).dir.multiplyScalar(dir);
    const bans = rules?.turnRules.filter(
      (r) => r.node === node && r.approach === seg && r.dir === dir && isInForce(r, rules.clock),
    );
    let best: Segment | null = null;
    let score = -0.2;
    for (const next of graph.exits(node, seg.id)) {
      const isOpen = !visited.has(next.id) && !next.closed && isPatrolStreet(next.line);
      if (!isOpen) continue;
      const out = next.from === node ? 1 : -1;
      const heading = graph.sample(next, out === 1 ? 0 : next.length).dir.multiplyScalar(out);
      const isBanned = bans?.some((r) => !(r.mask & turnBit(into, heading)));
      const alignment = into.dot(heading);
      if (isBanned || alignment <= score) continue;
      best = next;
      score = alignment;
    }
    if (!best) return null;
    seg = best;
    dir = seg.from === node ? 1 : -1;
  }
  return null;
}
