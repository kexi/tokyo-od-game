import { Vector3 } from "../gpu";
import { haversineMeters } from "../geo/ellipsoid";
import type { LocalFrame } from "../geo/frame";
import { isExpressway } from "../world/roadClass";
import type { RoadGraph, Segment } from "../world/roads";

/**
 * Matching a 都営バス pattern's shape (GTFS shapes.txt, network.json `line`) onto the road graph the
 * game has round the player, one junction at a time (knowledge/transit-route-match.md). The bus is a
 * traffic car (TrafficAI.adopt) whose pilot asks `chooseExit` whenever the traffic looks a road on
 * (CarPilot.next): which road leaving the junction follows the shape, and how far along the shape
 * that road ends. Pure: nothing here logs, reads a clock or keeps state but the per-graph indices
 * (keyed by the graph object, so a new graph never sees an old one's).
 *
 * Why match at run time and not bake segment ids or a polyline fitted to GSI: the graph is rebuilt
 * as the player moves (setGraph re-keys segments by their points), and a GSI-fitted line would be a
 * redistribution of tile-derived shapes (licensing-decisions.md). Why not drive the shape itself:
 * it is a centreline that strays 25 m or more from the road on 1.4 % of its length, and the graph
 * gives keep-left, the signals and the turns for free.
 */

/** Mean distance (m) from a road's samples to the shape at which the road still follows it. */
export const CORRIDOR_M = 15;
/** How far (m) from the shape a road may be to put a bus on it (attach). */
export const ATTACH_M = 25;
/** How far (m) on the road must follow the shape for an attach to hold. */
export const ATTACH_AHEAD_M = 60;
/** Where attach tries again when the road at m does not follow: m − 20, m − 40. */
const ATTACH_BACK_M = [0, 20, 40];
/** Where an exit is sampled after the junction (m along the road). */
const PROBE_AT_M = [10, 20, 30, 40];
/** Roads beyond the exit a probe may run into when the exit is shorter than its samples. */
const PROBE_DEPTH = 3;
/** The shape window of a sample d m after the junction: [atM − 15, atM + d + 60]. */
const WINDOW_BACK_M = 15;
const WINDOW_AHEAD_M = 60;
/** A sample may project this far behind the previous one and still count as going on (m). */
const MONOTONE_SLACK_M = 2;
/**
 * What a sample a path misses (it stops at a dead end first) counts as (m). Why twice the corridor:
 * at CORRIDOR_M a stub whose few samples lay on the shape still passed (an 18 m dead end scored
 * 14.5), and the bus then turned round in it and bridged round the block (36701-3; in a third of
 * the windows the U-turns went 399 → 288 and the losses 949 → 723). A dead end 30 m or more along
 * the shape still passes (three samples on it and one missing: 9.0 m with the samples at 2 m), on
 * purpose: it is a road the shape runs on, such as the ground street up to the foot of an elevated
 * bridge the game does not lay, and the bus is lost at its end either way.
 */
const MISSING_SAMPLE_M = 2 * CORRIDOR_M;
/**
 * A sample d m on must project at least 0.5 × d − 10 m past atM. Why: monotone alone lets a path
 * stand still along the shape, and at a junction of short links (GSI draws a corner as a triangle
 * of 11 m roads) a path round the triangle stayed within 1 m of the shape's junction point for all
 * four samples, so the walk went round it for ever (48201-2 at 5,722 m).
 */
const PROGRESS_RATE = 0.5;
const PROGRESS_SLACK_M = 10;
/** The longest road path (m) a bridge may take back to the shape. */
export const BRIDGE_REACH_M = 400;
/** How near (m) the shape a bridge must come back, and how far past atM it must land. */
export const BRIDGE_RETURN_M = 8;
const BRIDGE_SKIP_M = 30;
/** A bridge's landing: its road within 45° of the shape's heading there. */
const BRIDGE_ALIGN = Math.cos(Math.PI / 4);
/** Sample step (m) of a bridge's roads, and the most roads it pops. */
const BRIDGE_STEP_M = 10;
const BRIDGE_MAX_POPS = 4000;
/** An attach's road within 45° of the shape's heading. */
const ATTACH_ALIGN = Math.cos(Math.PI / 4);
/** Within this of the shape's end a failed choice is the terminus, not a loss (m). */
const TERMINUS_M = 60;
/** A junction this near the graph's outline, or a shape leaving it, is the graph's edge (m). */
const EDGE_M = 40;
/** Step (m) of the walk that follows the shape distance along one long road (trackM). */
const TRACK_STEP_M = 25;

/** A pattern's shape in a graph's frame, with the distance along it as network.json measures it. */
export type RouteLine = {
  /** Local x and z (frame of the graph) of each point. */
  readonly x: Float64Array;
  readonly z: Float64Array;
  /** Distance along the line at each point (m, haversine: the measure of Pattern.stopM). */
  readonly m: Float64Array;
  readonly length: number;
};

/** One road of a matched route, and the shape distance (m) at the junction it ends at. */
export type RouteStep = { seg: Segment; dir: 1 | -1; endM: number };

/** Where a bus goes on: `s` m along `seg` in its travel direction, `m` along the shape. */
export type Attachment = RouteStep & { s: number; m: number; distM: number };

/**
 * The roads after a junction: one (the exit that follows the shape) or, bridged, the whole path back
 * to the shape for the pilot to replay. `meanDistM` is the chosen exit's mean distance to the shape
 * (a bridge: its landing distance); `pathM` a bridge's road length and `landM` where it lands.
 */
export type RouteLeg = {
  kind: "leg";
  steps: RouteStep[];
  bridged: boolean;
  meanDistM: number;
  pathM: number;
  landM: number;
};

/**
 * No road follows the shape on from the junction: its end ("terminus"), the graph's outline
 * ("edge": the road goes on out of the loaded tiles; not a loss, nothing to log), or "lost" (the
 * graph has no road near the shape here: transit_route_lost).
 */
export type RouteEnd = { kind: "end"; reason: "terminus" | "edge" | "lost" };

export type ExitChoice = RouteLeg | RouteEnd;

/** A pattern's [lat, lon] points (decodeLine) in a graph's frame. */
export function routeLine(points: ReadonlyArray<readonly [number, number]>, frame: LocalFrame): RouteLine {
  const n = points.length;
  const x = new Float64Array(n);
  const z = new Float64Array(n);
  const m = new Float64Array(n);
  const v = new Vector3();
  for (let i = 0; i < n; i++) {
    const [lat, lon] = points[i];
    frame.toLocal(lat, lon, frame.origin.h, v);
    x[i] = v.x;
    z[i] = v.z;
    if (i > 0) m[i] = m[i - 1] + haversineMeters(points[i - 1][0], points[i - 1][1], lat, lon);
  }
  return { x, z, m, length: n > 0 ? m[n - 1] : 0 };
}

/** The point of the shape `m` along, and its unit heading there. */
export function lineAt(line: RouteLine, m: number): { x: number; z: number; tx: number; tz: number } {
  const n = line.m.length;
  const d = Math.min(Math.max(m, 0), line.length);
  let i = firstPieceFrom(line, d);
  // A zero-length piece has no heading: take the next one that has.
  while (i < n - 2 && line.m[i + 1] - line.m[i] < 1e-6) i++;
  const span = line.m[i + 1] - line.m[i];
  const t = span > 1e-6 ? Math.min(1, Math.max(0, (d - line.m[i]) / span)) : 0;
  const ex = line.x[i + 1] - line.x[i];
  const ez = line.z[i + 1] - line.z[i];
  const len = Math.hypot(ex, ez) || 1;
  return { x: line.x[i] + ex * t, z: line.z[i] + ez * t, tx: ex / len, tz: ez / len };
}

/** The index of the piece (i, i + 1) of the shape that holds distance m (the first such). */
function firstPieceFrom(line: RouteLine, m: number): number {
  const n = line.m.length;
  let lo = 0;
  let hi = n - 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const isBefore = line.m[mid + 1] < m;
    if (isBefore) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo);
}

/**
 * The nearest point to (x, z) of the shape between mLo and mHi: its distance along and away.
 * Only inside the window: a shape that comes back the same way (04001-3 retraces 4.5 km) has a
 * second pass on the same road, which the window keeps out.
 */
export function nearestOnLine(
  line: RouteLine,
  x: number,
  z: number,
  mLo: number,
  mHi: number,
): { m: number; dist: number } {
  const n = line.m.length;
  const lo = Math.max(0, mLo);
  const hi = Math.min(line.length, mHi);
  let best = { m: lo, dist: Infinity };
  for (let i = firstPieceFrom(line, lo); i < n - 1 && line.m[i] <= hi; i++) {
    const m0 = line.m[i];
    const span = line.m[i + 1] - m0;
    const ex = line.x[i + 1] - line.x[i];
    const ez = line.z[i + 1] - line.z[i];
    const len2 = ex * ex + ez * ez;
    // The piece's own part inside the window, as fractions of it.
    const t0 = span > 1e-9 ? Math.max(0, (lo - m0) / span) : 0;
    const t1 = span > 1e-9 ? Math.min(1, (hi - m0) / span) : 1;
    const isOutside = t0 > t1;
    if (isOutside) continue;
    const raw = len2 > 1e-9 ? ((x - line.x[i]) * ex + (z - line.z[i]) * ez) / len2 : 0;
    const t = Math.min(t1, Math.max(t0, raw));
    const dist = Math.hypot(line.x[i] + ex * t - x, line.z[i] + ez * t - z);
    const isNearer = dist < best.dist;
    if (isNearer) best = { m: m0 + span * t, dist };
  }
  return best;
}

// ---------- the graph's roads as a bus may drive them ----------

type Trav = { seg: Segment; dir: 1 | -1 };

const endNodeOf = (seg: Segment, dir: 1 | -1) => (dir === 1 ? seg.to : seg.from);

/**
 * A road a bus may take in that direction: a street (not the 都市高速's main lines and ramps:
 * isExpressway) and not against its one-way. Why streets only: a ramp climbing beside the street it
 * leaves can follow the shape for 40 m, and of the 4,379 km of shape measured only 2.1 km has no
 * street but an expressway line within 15 m (knowledge/transit-route-match.md).
 *
 * Why not `seg.closed` (JARTIC 通行禁止 in force at the game's hour): the shape is the road the bus
 * really drives, so it is the ground truth; a real closure's plate often exempts 路線バス, which
 * JARTIC's vehicle field does not carry; and the traffic's own routing (graph.exits) does not read
 * `closed` either. With it, the share matched on a weekday clock fell from 96.0 % to 95.2–95.3 %
 * (Fable's review). Whether the closures on the shapes do exempt the buses is unconfirmed.
 */
function isDrivable(seg: Segment, dir: 1 | -1): boolean {
  const isAllowedWay = seg.oneway === 0 || seg.oneway === dir;
  return isAllowedWay && !isExpressway(seg.line);
}

/**
 * The roads leaving `node` a bus may take, but `cameFrom`: unless it is the only road there and
 * `turnAtDeadEnd` (the bridge may turn round in a dead end; a probe may not, or a 2 m stub beside the
 * junction, in and back out, scored nearer the shape than the road straight on).
 */
function onward(graph: RoadGraph, node: number, cameFrom: number | null, turnAtDeadEnd = true): Trav[] {
  const ids = graph.nodes.get(node) ?? [];
  const others = ids.filter((id) => id !== cameFrom);
  const list = others.length > 0 || !turnAtDeadEnd ? others : ids;
  const out: Trav[] = [];
  for (const id of list) {
    const seg = graph.segments[id];
    const isLoop = seg.from === node && seg.to === node;
    if (isLoop) {
      if (isDrivable(seg, 1)) out.push({ seg, dir: 1 });
      continue;
    }
    const dir: 1 | -1 = seg.from === node ? 1 : -1;
    if (isDrivable(seg, dir)) out.push({ seg, dir });
  }
  return out;
}

const POS = new Vector3();
const DIR = new Vector3();

/** The point `s` m along a road in its travel direction, and the heading (into POS and DIR). */
function along(graph: RoadGraph, seg: Segment, dir: 1 | -1, s: number): void {
  graph.sample(seg, dir === 1 ? s : seg.length - s, POS, DIR);
  if (dir === -1) DIR.negate();
}

/** Where a node is (the end of one of its roads). */
function nodePoint(graph: RoadGraph, node: number): { x: number; z: number } | null {
  const id = graph.nodes.get(node)?.[0];
  const isUnknown = id === undefined;
  if (isUnknown) return null;
  const seg = graph.segments[id];
  const p = seg.from === node ? seg.pts[0] : seg.pts[seg.pts.length - 1];
  return { x: p.x, z: p.z };
}

// ---------- per-graph indices ----------

type Outline = { minX: number; maxX: number; minZ: number; maxZ: number };
const outlines = new WeakMap<RoadGraph, Outline>();

/**
 * The box round every street of the graph (its loaded tiles, near enough). Streets only: the
 * expressway's decks are joined from 1.3 km round the player (GRAPH_RADIUS_M), farther than the
 * 3 × 3 street tiles, and with them in the box a street ending at the tiles' edge was "lost" (84 of
 * 1,415 ends of walks out to the edge, Fable's review).
 */
function outlineOf(graph: RoadGraph): Outline {
  let box = outlines.get(graph);
  if (box) return box;
  box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const seg of graph.segments) {
    if (isExpressway(seg.line)) continue;
    for (const p of seg.pts) {
      box.minX = Math.min(box.minX, p.x);
      box.maxX = Math.max(box.maxX, p.x);
      box.minZ = Math.min(box.minZ, p.z);
      box.maxZ = Math.max(box.maxZ, p.z);
    }
  }
  outlines.set(graph, box);
  return box;
}

const insideBy = (box: Outline, x: number, z: number, margin: number) =>
  x >= box.minX + margin && x <= box.maxX - margin && z >= box.minZ + margin && z <= box.maxZ - margin;

const GRID_M = 50;
const grids = new WeakMap<RoadGraph, Map<string, number[]>>();

/** Segment ids by the 50 m cells their pieces pass (for attach). */
function gridOf(graph: RoadGraph): Map<string, number[]> {
  let grid = grids.get(graph);
  if (grid) return grid;
  grid = new Map();
  for (const seg of graph.segments) {
    const cells = new Set<string>();
    for (let i = 1; i < seg.pts.length; i++) {
      const a = seg.pts[i - 1];
      const b = seg.pts[i];
      const steps = Math.max(1, Math.ceil(a.distanceTo(b) / (GRID_M / 2)));
      for (let k = 0; k <= steps; k++) {
        const x = a.x + ((b.x - a.x) * k) / steps;
        const z = a.z + ((b.z - a.z) * k) / steps;
        cells.add(`${Math.floor(x / GRID_M)},${Math.floor(z / GRID_M)}`);
      }
    }
    for (const key of cells) {
      const list = grid.get(key);
      if (list) list.push(seg.id);
      else grid.set(key, [seg.id]);
    }
  }
  grids.set(graph, grid);
  return grid;
}

function segmentsNear(graph: RoadGraph, x: number, z: number, r: number): Segment[] {
  const grid = gridOf(graph);
  const ids = new Set<number>();
  for (let cx = Math.floor((x - r) / GRID_M); cx <= Math.floor((x + r) / GRID_M); cx++)
    for (let cz = Math.floor((z - r) / GRID_M); cz <= Math.floor((z + r) / GRID_M); cz++)
      for (const id of grid.get(`${cx},${cz}`) ?? []) ids.add(id);
  return [...ids].map((id) => graph.segments[id]);
}

// ---------- probing a road ahead ----------

/**
 * How well the road from `start` (`s` m along it) follows the shape from `atM`: the best mean
 * distance (m) over the paths through up to PROBE_DEPTH roads beyond it, sampled `at` m on, each
 * sample against the window [atM − 15, atM + d + 60], none behind the one before
 * (MONOTONE_SLACK_M) and none lagging (PROGRESS_RATE). Infinity: no path follows. A path that stops short (a dead end) counts each
 * sample it misses as MISSING_SAMPLE_M, so a short stub never passes or beats the road that goes on; a sample past
 * the shape's end is left out.
 */
function probe(graph: RoadGraph, line: RouteLine, atM: number, start: Trav, s: number, at: number[]): number {
  const wanted = at.filter((d) => atM + d <= line.length + WINDOW_BACK_M);
  const hasNothingToSample = wanted.length === 0;
  if (hasNothingToSample) return Infinity;
  let best = Infinity;
  const dists: number[] = [];
  const ms: number[] = [];
  const walk = (t: Trav, from: number, walked: number, depth: number): void => {
    const taken = dists.length;
    const room = t.seg.length - from;
    while (dists.length < wanted.length) {
      const d = wanted[dists.length];
      const local = d - walked;
      const isBeyond = local > room;
      if (isBeyond) break;
      along(graph, t.seg, t.dir, from + local);
      const hit = nearestOnLine(line, POS.x, POS.z, atM - WINDOW_BACK_M, atM + d + WINDOW_AHEAD_M);
      const prev = ms.length > 0 ? ms[ms.length - 1] : -Infinity;
      const goesBack = hit.m < prev - MONOTONE_SLACK_M;
      const lags = hit.m - atM < PROGRESS_RATE * d - PROGRESS_SLACK_M;
      if (goesBack || lags) {
        dists.length = taken;
        ms.length = taken;
        return;
      }
      dists.push(hit.dist);
      ms.push(hit.m);
    }
    const isDone = dists.length === wanted.length;
    const next =
      isDone || depth >= PROBE_DEPTH ? [] : onward(graph, endNodeOf(t.seg, t.dir), t.seg.id, false);
    if (isDone || next.length === 0) {
      const missing = wanted.length - dists.length;
      const sum = dists.reduce((a, b) => a + b, 0) + missing * MISSING_SAMPLE_M;
      const mean = sum / wanted.length;
      const hasSample = dists.length > 0;
      if (hasSample && mean < best) best = mean;
    } else {
      for (const n of next) walk(n, 0, walked + room, depth + 1);
    }
    dists.length = taken;
    ms.length = taken;
  };
  walk(start, s, 0, 0);
  return best;
}

/**
 * The shape distance at the end of a road driven from `s` (shape distance `fromM` there): followed
 * every TRACK_STEP_M so that a long road never jumps to a later pass of the shape, and never less
 * than fromM. Exported for the pilot: after setGraph re-keys its road, the current road's end on
 * the shape is this from where the bus stands (its s and the shape distance it had there).
 */
export function trackM(
  graph: RoadGraph,
  line: RouteLine,
  t: { seg: Segment; dir: 1 | -1 },
  s: number,
  fromM: number,
): number {
  let m = fromM;
  for (let at = s; at < t.seg.length;) {
    const step = Math.min(TRACK_STEP_M, t.seg.length - at);
    at += step;
    along(graph, t.seg, t.dir, at);
    const hit = nearestOnLine(line, POS.x, POS.z, m - WINDOW_BACK_M, m + step + WINDOW_AHEAD_M);
    m = Math.max(m, hit.m);
  }
  return m;
}

// ---------- attach ----------

/**
 * Where a bus `m` along the shape goes on the graph: the road within ATTACH_M of the shape's point,
 * heading its way (one-way allowing), whose next ATTACH_AHEAD_M follow the shape (probe); the
 * nearest such, the closer-following breaking ties. When none does, the same at m − 20 and m − 40
 * (a junction just ahead can leave the point between roads). Null: the graph has no road here.
 */
export function attach(graph: RoadGraph, line: RouteLine, m: number): Attachment | null {
  const at = [10, 20, 30, 40, 50, ATTACH_AHEAD_M];
  for (const back of ATTACH_BACK_M) {
    const mm = Math.max(0, m - back);
    const p = lineAt(line, mm);
    let best: { score: number; att: Attachment } | null = null;
    for (const seg of segmentsNear(graph, p.x, p.z, ATTACH_M)) {
      POS.set(p.x, 0, p.z);
      const on = graph.nearestOn(seg, POS);
      const isFar = on.dist > ATTACH_M;
      if (isFar) continue;
      for (const dir of [1, -1] as const) {
        if (!isDrivable(seg, dir)) continue;
        const s = dir === 1 ? on.s : seg.length - on.s;
        along(graph, seg, dir, s);
        const isAligned = DIR.x * p.tx + DIR.z * p.tz >= ATTACH_ALIGN;
        if (!isAligned) continue;
        const mean = probe(graph, line, mm, { seg, dir }, s, at);
        const follows = mean <= CORRIDOR_M;
        if (!follows) continue;
        const score = on.dist + mean;
        const isBetter = best === null || score < best.score;
        if (!isBetter) continue;
        const endM = trackM(graph, line, { seg, dir }, s, mm);
        best = { score, att: { seg, dir, s, m: mm, endM, distM: on.dist } };
      }
    }
    if (best) return best.att;
  }
  return null;
}

// ---------- choosing the exit ----------

/**
 * The road after the junction `endNode`, reached `atM` along the shape: of `options` (the exits the
 * traffic offers: graph.exits less the hairpins), the one whose samples 10–40 m on (into the roads
 * beyond, up to 3 deep, where it is shorter) lie nearest the shape, on average CORRIDOR_M or less
 * and never going back along it. When no option does, every road a bus may take from the node
 * (a turn the traffic calls a hairpin, a U-turn at a dead end). Then a bridge: the shortest road
 * path within BRIDGE_REACH_M that comes back within BRIDGE_RETURN_M of the shape, at least 30 m past
 * atM and no farther on than the path allows, heading its way. Otherwise the end of the route
 * (RouteEnd). `last`, the road arrived on (CarPilot.next has it), keeps the bus from going back to
 * where it came from without going on along the shape (bestExit) and the bridge from a U-turn.
 *
 * Asked by the pilot for every junction ahead of the bus (CarPilot.next). The answer depends on the
 * graph's roads and their one-way in force (setClock rewrites it in the same graph), the shape, atM
 * and `last`, so the pilot may keep it (RouteMemo, keyed by graph, shape, road arrived on and atM, and
 * dropped by sync when the one-way rules change), the ends included: TrafficAI asks a car standing at
 * a dead end again each time it looks.
 */
export function chooseExit(
  graph: RoadGraph,
  line: RouteLine,
  atM: number,
  endNode: number,
  options: readonly Segment[],
  last: { seg: Segment; dir: 1 | -1 },
): ExitChoice {
  const offered: Trav[] = [];
  for (const seg of options) {
    const dir: 1 | -1 = seg.from === endNode ? 1 : -1;
    if (isDrivable(seg, dir)) offered.push({ seg, dir });
  }
  const cameFrom = last.dir === 1 ? last.seg.from : last.seg.to;
  const best =
    bestExit(graph, line, atM, offered, cameFrom) ??
    bestExit(graph, line, atM, otherExits(graph, endNode, offered), cameFrom);
  if (best) {
    return {
      kind: "leg",
      steps: [{ seg: best.t.seg, dir: best.t.dir, endM: best.endM }],
      bridged: false,
      meanDistM: best.mean,
      pathM: best.t.seg.length,
      landM: atM,
    };
  }
  const isTerminus = line.length - atM < TERMINUS_M;
  if (isTerminus) return { kind: "end", reason: "terminus" };
  const box = outlineOf(graph);
  const ahead = lineAt(line, atM + WINDOW_AHEAD_M);
  const leavesGraph = !insideBy(box, ahead.x, ahead.z, -CORRIDOR_M);
  if (leavesGraph) return { kind: "end", reason: "edge" };
  const bridge = bridgeFrom(graph, line, atM, endNode, last.seg.id);
  if (bridge) return bridge;
  const here = nodePoint(graph, endNode);
  const isAtEdge = here === null || !insideBy(box, here.x, here.z, EDGE_M);
  return { kind: "end", reason: isAtEdge ? "edge" : "lost" };
}

/**
 * The exit nearest the shape of `exits` (probe), with the shape distance at its end. An exit back to
 * the node the bus came from (`cameFrom`: a U-turn, or the other of GSI's two lines drawn over one
 * road) must go on along the shape by half its length: where the shape loops round a station's
 * rotary (葛西駅, 65001-1) its own other side lies within the window, and the bus went back and forth
 * between the two lines for ever.
 */
function bestExit(
  graph: RoadGraph,
  line: RouteLine,
  atM: number,
  exits: readonly Trav[],
  cameFrom: number | null,
): { t: Trav; mean: number; endM: number } | null {
  let best: { t: Trav; mean: number; endM: number } | null = null;
  for (const t of exits) {
    const mean = probe(graph, line, atM, t, 0, PROBE_AT_M);
    const follows = mean <= CORRIDOR_M;
    const isBetter = follows && (best === null || mean < best.mean);
    if (!isBetter) continue;
    const endM = trackM(graph, line, t, 0, atM);
    const isBack = endNodeOf(t.seg, t.dir) === cameFrom;
    const isStanding = isBack && endM - atM < 0.5 * t.seg.length;
    if (isStanding) continue;
    best = { t, mean, endM };
  }
  return best;
}

/** The roads a bus may take from the node that the traffic did not offer. */
function otherExits(graph: RoadGraph, node: number, offered: readonly Trav[]): Trav[] {
  const ids = new Set(offered.map((t) => `${t.seg.id}:${t.dir}`));
  return onward(graph, node, null).filter((t) => !ids.has(`${t.seg.id}:${t.dir}`));
}

// ---------- bridging ----------

/**
 * The shortest road path from `node` (BRIDGE_REACH_M at most) back to the shape: a point of it
 * within BRIDGE_RETURN_M of the shape between atM + 30 and atM + 30 + 1.5 × the path so far + 60,
 * on a road heading within 45° of the shape there (Dijkstra on the roads, by their start), not
 * starting by turning round in `cameFrom` (a U-turn mid-street: 288 → 59 in a third of the windows)
 * unless it is the only road there. The window's far end keeps a shape that comes back the same
 * way (04001-3) from landing on its return.
 */
function bridgeFrom(
  graph: RoadGraph,
  line: RouteLine,
  atM: number,
  node: number,
  cameFrom: number | null,
): RouteLeg | null {
  type Item = { cost: number; t: Trav; prev: number };
  const items: Item[] = [];
  const settled = new Map<string, number>();
  const heap: number[] = [];
  const push = (it: Item) => {
    const key = `${it.t.seg.id}:${it.t.dir}`;
    const known = settled.get(key);
    const isWorse = known !== undefined && known <= it.cost;
    if (isWorse) return;
    settled.set(key, it.cost);
    items.push(it);
    heapPush(heap, items.length - 1, (i) => items[i].cost);
  };
  for (const t of onward(graph, node, cameFrom)) push({ cost: 0, t, prev: -1 });
  let pops = 0;
  while (heap.length > 0 && pops++ < BRIDGE_MAX_POPS) {
    const index = heapPop(heap, (i) => items[i].cost);
    const it = items[index];
    const key = `${it.t.seg.id}:${it.t.dir}`;
    const isStale = settled.get(key) !== it.cost;
    if (isStale) continue;
    const landing = landingOn(graph, line, atM, it);
    if (landing) return legOf(graph, line, atM, items, index, landing);
    const next = it.cost + it.t.seg.length;
    const isTooFar = next > BRIDGE_REACH_M;
    if (isTooFar) continue;
    for (const t of onward(graph, endNodeOf(it.t.seg, it.t.dir), it.t.seg.id))
      push({ cost: next, t, prev: index });
  }
  return null;
}

function landingOn(
  graph: RoadGraph,
  line: RouteLine,
  atM: number,
  it: { cost: number; t: Trav },
): { s: number; m: number; dist: number } | null {
  const { seg, dir } = it.t;
  for (let s = 0; ; s = Math.min(seg.length, s + BRIDGE_STEP_M)) {
    const pathM = it.cost + s;
    const isTooFar = pathM > BRIDGE_REACH_M;
    if (isTooFar) return null;
    along(graph, seg, dir, s);
    const lo = atM + BRIDGE_SKIP_M;
    const hi = lo + 1.5 * pathM + WINDOW_AHEAD_M;
    const hit = nearestOnLine(line, POS.x, POS.z, lo, hi);
    const isNear = hit.dist <= BRIDGE_RETURN_M;
    if (isNear) {
      const t = lineAt(line, hit.m);
      const isAligned = DIR.x * t.tx + DIR.z * t.tz >= BRIDGE_ALIGN;
      if (isAligned) return { s, m: hit.m, dist: hit.dist };
    }
    const isEnd = s >= seg.length;
    if (isEnd) return null;
  }
}

/**
 * The bridge's steps: the roads to the landing, each given a shape distance in proportion to the
 * road walked (the bus is off the shape there: its reference position runs on as the path does),
 * and the landing road followed from the landing on.
 */
function legOf(
  graph: RoadGraph,
  line: RouteLine,
  atM: number,
  items: ReadonlyArray<{ cost: number; t: Trav; prev: number }>,
  last: number,
  landing: { s: number; m: number; dist: number },
): RouteLeg {
  const chain: Array<{ cost: number; t: Trav }> = [];
  for (let i = last; i >= 0; i = items[i].prev) chain.push(items[i]);
  chain.reverse();
  const pathM = items[last].cost + landing.s;
  const rate = pathM > 1e-6 ? (landing.m - atM) / pathM : 0;
  const steps: RouteStep[] = chain.map(({ cost, t }, k) => {
    const isLanding = k === chain.length - 1;
    const endM = isLanding
      ? trackM(graph, line, t, landing.s, landing.m)
      : atM + rate * (cost + t.seg.length);
    return { seg: t.seg, dir: t.dir, endM };
  });
  return { kind: "leg", steps, bridged: true, meanDistM: landing.dist, pathM, landM: landing.m };
}

function heapPush(heap: number[], v: number, key: (v: number) => number): void {
  heap.push(v);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    const isOrdered = key(heap[parent]) <= key(heap[i]);
    if (isOrdered) break;
    [heap[parent], heap[i]] = [heap[i], heap[parent]];
    i = parent;
  }
}

function heapPop(heap: number[], key: (v: number) => number): number {
  const top = heap[0];
  const tail = heap.pop()!;
  const isEmpty = heap.length === 0;
  if (isEmpty) return top;
  heap[0] = tail;
  let i = 0;
  for (;;) {
    const l = i * 2 + 1;
    const r = l + 1;
    let least = i;
    if (l < heap.length && key(heap[l]) < key(heap[least])) least = l;
    if (r < heap.length && key(heap[r]) < key(heap[least])) least = r;
    const isSettled = least === i;
    if (isSettled) return top;
    [heap[least], heap[i]] = [heap[i], heap[least]];
    i = least;
  }
}

// ---------- remembering the answers ----------

/**
 * What the answers of a graph depend on besides its roads: each segment's one-way in force, which
 * RoadGraph.setClock rewrites (main.ts, every 5 s of the game's clock) without making a new graph.
 * A hash over the segments in order; O(segments), so the pilot takes it once an update (RouteMemo.sync),
 * not once a question.
 */
export function rulesStamp(graph: RoadGraph): number {
  let h = graph.segments.length;
  for (const seg of graph.segments) h = (Math.imul(h, 31) + seg.oneway + 2) | 0;
  return h;
}

type MemoOfGraph = { stamp: number; byLine: WeakMap<RouteLine, Map<string, ExitChoice>> };

/**
 * The pilot's memory of chooseExit's answers, ends included (TrafficAI does not remember a null from
 * CarPilot.next and asks a car at a dead end again each time it looks). Kept per graph object and per
 * RouteLine (one pattern's shape in that graph's frame, so two patterns never share an answer): a new
 * graph (setGraph) starts empty, since its segments are new and a road missing from the old one may be
 * loaded now. `sync(graph)`, once an update before asking, forgets a graph's answers when its one-way
 * rules changed (rulesStamp; setClock keeps the graph). The key is the road arrived on and atM to the
 * metre (a shape that passes the same road twice reaches it at two distances).
 *
 * Not here: a bus coming round to the same road at the same distance again (a loop the matcher
 * should not make) gets the remembered answer, an end included; the pilot (PR E) watches its own
 * progress for that.
 */
export class RouteMemo {
  private byGraph = new WeakMap<RoadGraph, MemoOfGraph>();

  /**
   * Forgets the graph's answers if its one-way rules changed since they were kept; true when it did,
   * so the pilot can drop what it holds from them too (the rest of a bridge's roads). Call it after
   * RoadGraph.setClock in the frame (main.ts runs setClock after transit.update): called before, it
   * misses the change for that one frame.
   */
  sync(graph: RoadGraph): boolean {
    const known = this.byGraph.get(graph);
    if (!known) return false;
    const stamp = rulesStamp(graph);
    const isChanged = stamp !== known.stamp;
    if (isChanged) this.byGraph.set(graph, { stamp, byLine: new WeakMap() });
    return isChanged;
  }

  get(
    graph: RoadGraph,
    line: RouteLine,
    last: { seg: Segment; dir: 1 | -1 },
    atM: number,
  ): ExitChoice | undefined {
    return this.byGraph.get(graph)?.byLine.get(line)?.get(memoKey(last, atM));
  }

  set(
    graph: RoadGraph,
    line: RouteLine,
    last: { seg: Segment; dir: 1 | -1 },
    atM: number,
    choice: ExitChoice,
  ): void {
    let known = this.byGraph.get(graph);
    if (!known) {
      known = { stamp: rulesStamp(graph), byLine: new WeakMap() };
      this.byGraph.set(graph, known);
    }
    let map = known.byLine.get(line);
    if (!map) {
      map = new Map();
      known.byLine.set(line, map);
    }
    map.set(memoKey(last, atM), choice);
  }
}

const memoKey = (last: { seg: Segment; dir: 1 | -1 }, atM: number) =>
  `${last.seg.id}:${last.dir}:${Math.round(atM)}`;
