import { Vector3 } from "../gpu/math";
import type { LocalFrame } from "../geo/frame";
import { CROSSING_LAYOUT, DEFAULT_BARRIER } from "./levelCrossingAssumptions";
import type { CrossingGear } from "./levelCrossingCycle";
import { crossingClass, type LevelCrossingRow } from "./levelCrossingData";
import { isOnGround } from "./roadClass";
import type { RoadGraph, Segment } from "./roads";

/**
 * A 踏切 of public/data/level-crossings.json placed on the game's streets (pure: the drawing
 * levelCrossings.ts, the traffic control's approaches and the tests read it).
 *
 * Rules:
 * - P1 The crossing goes on every ground street within MATCH_M of its middle that runs within
 *   MATCH_DEG of the OSM road's line and that its tracks cross (GSI's centrelines and OSM's are drawn
 *   apart; a divided road has two). None: not placed. Rows whose barriers overlap on one segment are
 *   one crossing.
 * - P2 Each track crosses the street's centreline where its OSM line meets it; a way of tracks=2 is
 *   two tracks CROSSING_LAYOUT.trackSpacing apart. A track within MIN_SIN of the street's own line
 *   (a road running beside the railway) is left out: it does not cross.
 * - P3 The barriers (遮断桿) stand across the street CROSSING_LAYOUT.barrierFromTrack beyond the
 *   outer tracks, measured square to the track and taken where the track is nearest across the whole
 *   carriageway (a skew crossing's barriers stand further out).
 * - P4 The stop line (停止線, 第33条第1項 「踏切の直前」) is CROSSING_LAYOUT.stopBeforeBarrier before
 *   each barrier. Where it would fall off the street's segment (the street is split at a junction
 *   just before), it goes on the segment that runs straight on across that node; with none, that
 *   direction gets no stop line (counted).
 * - P5 Gear by kind (crossingClass): 第1種 arms and alarm, 第3種 alarm, 第4種 neither.
 * - P6 One placement per crossing per line of street (oneOfEach): a street split at a node inside the
 *   crossing, or drawn twice, keeps the placement that sits furthest inside its segment.
 */
export type PlacedTrack = {
  /** Where it crosses the centreline, along the segment (m from its start). */
  s: number;
  /** Unit direction of the track (level). */
  dir: Vector3;
  /** sin of the angle between track and street (clamped to MIN_SIN). */
  sin: number;
};

export type PlacedCrossing = {
  row: LevelCrossingRow;
  id: string;
  kind: 1 | 3 | 4;
  gear: CrossingGear;
  seg: Segment;
  /** Middle along the segment (m from its start). */
  s: number;
  /** Centreline point at `s` (y 0). */
  centre: Vector3;
  /** Unit direction of the segment at `s` (from → to). */
  roadDir: Vector3;
  tracks: PlacedTrack[];
  /** The barriers along the segment: before (smaller s) and after. */
  barrierLo: number;
  barrierHi: number;
  /**
   * The stop line of each direction that has one: on `seg` (this crossing's, or the street straight
   * on before it, P4), `at` the distance along that travel.
   */
  stops: Array<{ seg: Segment; dir: 1 | -1; at: number }>;
  /**
   * Road traffic here obeys a traffic signal (a signal's stop line on the same street just before):
   * 第33条第1項ただし書, no stop of its own and no cycle (trafficControl.ts sets it).
   */
  signalled: boolean;
};

/** How far (m) from the crossing's middle a street may be. */
export const MATCH_M = 12;
/** How far (degrees) the street may run from the OSM road's line. */
export const MATCH_DEG = 30;
/** A track crossing the street at less than this sin (about 20°) does not cross it. */
export const MIN_SIN = 0.35;

const isStreet = (seg: Segment) => isOnGround(seg.line) && !seg.line.bridge && !seg.line.tunnel;

/** The crossing's gear from its kind (P5). */
export function gearOf(row: LevelCrossingRow): { kind: 1 | 3 | 4; gear: CrossingGear } {
  const kind = DEFAULT_BARRIER.value
    ? crossingClass(row)
    : crossingClass({ ...row, barrier: row.barrier ?? "no" });
  return { kind, gear: { hasArms: kind === 1, hasAlarm: kind !== 4 } };
}

export type PlaceCounts = { placed: number; noStreet: number; noTrack: number; noStop: number };

/** The segment that goes straight on from `seg` across its end `node` (within 30°), or null. */
function straightOn(graph: RoadGraph, seg: Segment, node: number): { seg: Segment; dir: 1 | -1 } | null {
  const atEnd = seg.to === node;
  const n = seg.pts.length;
  const [a, b] = atEnd ? [seg.pts[n - 2], seg.pts[n - 1]] : [seg.pts[1], seg.pts[0]];
  const out = new Vector3(b.x - a.x, 0, b.z - a.z).normalize(); // leaving seg across the node
  let best: { seg: Segment; dir: 1 | -1; cos: number } | null = null;
  for (const id of graph.nodes.get(node) ?? []) {
    const other = graph.segments[id];
    if (other === seg || other.pts.length < 2 || !isStreet(other)) continue;
    const m = other.pts.length;
    const isFrom = other.from === node;
    const [p, q] = isFrom ? [other.pts[0], other.pts[1]] : [other.pts[m - 1], other.pts[m - 2]];
    const away = new Vector3(q.x - p.x, 0, q.z - p.z).normalize();
    const cos = away.dot(out);
    if (cos < Math.cos(Math.PI / 6) || (best && cos <= best.cos)) continue;
    // Travelling toward the crossing on `other`: into the node.
    best = { seg: other, dir: isFrom ? -1 : 1, cos };
  }
  return best && { seg: best.seg, dir: best.dir };
}

/** One row on one segment (P2–P3), or null where no track crosses it there. */
function placeOn(
  graph: RoadGraph,
  row: LevelCrossingRow,
  seg: Segment,
  at: Vector3,
  local: (lon: number, lat: number) => Vector3,
): { tracks: PlacedTrack[]; barrierLo: number; barrierHi: number } | null {
  const { trackSpacing, barrierFromTrack } = CROSSING_LAYOUT.value;
  const near = graph.nearestOn(seg, at);
  const { pos: c, dir: rd } = graph.sample(seg, near.s);
  const tracks: PlacedTrack[] = [];
  for (const t of row.tracks) {
    const a = local(t.line[0], t.line[1]);
    const b = local(t.line[2], t.line[3]);
    const dir = b.clone().sub(a).setY(0).normalize();
    const cross = rd.x * dir.z - rd.z * dir.x;
    const sinAbs = Math.abs(cross);
    if (sinAbs < MIN_SIN) continue;
    // Where the track's line meets the centreline (c + rd·u): solve c + rd·u = a + dir·v.
    const wx = a.x - c.x;
    const wz = a.z - c.z;
    const u = (wx * dir.z - wz * dir.x) / cross;
    const offsets =
      t.count <= 1 ? [0] : Array.from({ length: t.count }, (_, i) => (i - (t.count - 1) / 2) * trackSpacing);
    // Tracks side by side, `off` apart square to the track: along the street that is off / sin.
    for (const off of offsets) tracks.push({ s: near.s + u + off / sinAbs, dir: dir.clone(), sin: sinAbs });
  }
  const kept = dedupeTracks(tracks).filter((t) => t.s > 0 && t.s < seg.length);
  if (kept.length === 0) return null;
  const half = seg.line.width / 2;
  // P3: per track, the barrier's distance along the street: square-to-track clearance over sin, and
  // the skew across the half width (cot · half).
  const reachOf = (t: PlacedTrack) =>
    barrierFromTrack / t.sin + (half * Math.sqrt(1 - t.sin * t.sin)) / t.sin;
  return {
    tracks: kept,
    barrierLo: Math.min(...kept.map((t) => t.s - reachOf(t))),
    barrierHi: Math.max(...kept.map((t) => t.s + reachOf(t))),
  };
}

/**
 * One track where two cross the street within TRACK_SAME_M of each other running the same way: the
 * same track reached through two nodes of one crossing (a divided road's two carriageways).
 */
function dedupeTracks(tracks: readonly PlacedTrack[]): PlacedTrack[] {
  const out: PlacedTrack[] = [];
  for (const t of tracks.toSorted((p, q) => p.s - q.s)) {
    const isSame = out.some((o) => Math.abs(o.s - t.s) < TRACK_SAME_M && Math.abs(o.dir.dot(t.dir)) > 0.95);
    if (!isSame) out.push(t);
  }
  return out;
}

/**
 * P6: one placement of a crossing that landed on several segments in one line: a street split at a
 * node inside the crossing, or GSI drawing the same street twice (a tile seam). Two placements whose
 * middles lie on one line (within SAME_LINE_M across, SAME_SPAN_M along, the streets within
 * MATCH_DEG) are one: the one the crossing sits furthest inside its segment is kept, the others'
 * tracks and barriers moved onto it along its line. A divided road's
 * two carriageways (5 m or more apart) keep theirs.
 */
function oneOfEach<C extends { seg: Segment; tracks: PlacedTrack[]; lo: number; hi: number }>(
  graph: RoadGraph,
  placed: readonly C[],
): C[] {
  const inside = (c: C) => Math.min(c.lo, c.seg.length - c.hi);
  const order = placed.toSorted((a, b) => inside(b) - inside(a) || a.seg.id - b.seg.id);
  const cosMatch = Math.cos((MATCH_DEG * Math.PI) / 180);
  const frameOf = (c: C) => {
    const s = (c.lo + c.hi) / 2;
    return { s, centre: pointOn(graph, c.seg, s, 0), dir: graph.sample(c.seg, clampS(c.seg, s)).dir.clone() };
  };
  const kept: Array<{ c: C; s: number; centre: Vector3; dir: Vector3 }> = [];
  for (const c of order) {
    const f = frameOf(c);
    const twin = kept.find((k) => {
      const dx = f.centre.x - k.centre.x;
      const dz = f.centre.z - k.centre.z;
      const along = Math.abs(dx * k.dir.x + dz * k.dir.z);
      const across = Math.abs(dx * k.dir.z - dz * k.dir.x);
      const isParallel = Math.abs(f.dir.dot(k.dir)) > cosMatch;
      return isParallel && across < SAME_LINE_M && along < SAME_SPAN_M;
    });
    if (!twin) {
      kept.push({ c, ...f });
      continue;
    }
    // The twin's tracks and barriers, moved onto the kept one's segment (along its line).
    const onKept = (seg: Segment, s: number) => {
      const p = pointOn(graph, seg, s, 0);
      return twin.s + (p.x - twin.centre.x) * twin.dir.x + (p.z - twin.centre.z) * twin.dir.z;
    };
    const moved = c.tracks.map((t) => ({ ...t, s: onKept(c.seg, t.s) }));
    twin.c.tracks = dedupeTracks([...twin.c.tracks, ...moved]);
    const ends = [onKept(c.seg, c.lo), onKept(c.seg, c.hi)];
    twin.c.lo = Math.min(twin.c.lo, ...ends);
    twin.c.hi = Math.max(twin.c.hi, ...ends);
  }
  return kept.map((k) => k.c);
}

const SAME_LINE_M = 2.5;
const SAME_SPAN_M = 12;

/** Two tracks this close (m, along the street) and parallel are one. */
const TRACK_SAME_M = 1.5;

/**
 * The crossings of `rows` near the graph (within `reach` m of the frame's origin), placed (P1–P5):
 * on every parallel street within MATCH_M that its tracks cross (a divided road's two lines), and
 * placements whose barriers overlap on one segment made one.
 */
export function placeLevelCrossings(
  graph: RoadGraph,
  frame: LocalFrame,
  rows: readonly LevelCrossingRow[],
  reach = 1500,
): { crossings: PlacedCrossing[]; counts: PlaceCounts } {
  const counts: PlaceCounts = { placed: 0, noStreet: 0, noTrack: 0, noStop: 0 };
  const local = (lon: number, lat: number) => {
    const v = frame.toLocal(lat, lon, frame.origin.h);
    v.y = 0;
    return v;
  };
  const cosMatch = Math.cos((MATCH_DEG * Math.PI) / 180);
  const bySeg = new Map<
    Segment,
    Array<{ row: LevelCrossingRow; tracks: PlacedTrack[]; lo: number; hi: number }>
  >();
  for (const row of rows) {
    const at = local(row.at[0], row.at[1]);
    if (Math.hypot(at.x, at.z) > reach) continue;
    const ra = local(row.road[0], row.road[1]);
    const rb = local(row.road[2], row.road[3]);
    const osmDir = rb.clone().sub(ra).setY(0).normalize();
    let isNearStreet = false;
    let isPlaced = false;
    for (const seg of graph.groundSegmentsNear(at, MATCH_M)) {
      if (!isStreet(seg)) continue;
      const near = graph.nearestOn(seg, at);
      if (near.dist > MATCH_M) continue;
      const { dir } = graph.sample(seg, near.s);
      if (Math.abs(dir.dot(osmDir)) <= cosMatch) continue;
      isNearStreet = true;
      const placed = placeOn(graph, row, seg, at, local);
      if (!placed) continue;
      isPlaced = true;
      const list = bySeg.get(seg) ?? [];
      list.push({ row, tracks: placed.tracks, lo: placed.barrierLo, hi: placed.barrierHi });
      bySeg.set(seg, list);
    }
    if (!isNearStreet) counts.noStreet++;
    else if (!isPlaced) counts.noTrack++;
  }
  type Candidate = { seg: Segment; row: LevelCrossingRow; tracks: PlacedTrack[]; lo: number; hi: number };
  const candidates: Candidate[] = [];
  for (const [seg, list] of bySeg) {
    // Overlapping barrier spans on one segment are one crossing (the first row's, by id).
    list.sort((a, b) => a.lo - b.lo);
    const merged: Candidate[] = [];
    for (const p of list) {
      const last = merged.at(-1);
      const isOverlap = last !== undefined && p.lo <= last.hi;
      if (!isOverlap) {
        merged.push({ ...p, seg, tracks: [...p.tracks] });
        continue;
      }
      last.tracks = dedupeTracks([...last.tracks, ...p.tracks]);
      last.hi = Math.max(last.hi, p.hi);
      if (p.row.id.localeCompare(last.row.id, "en", { numeric: true }) < 0) last.row = p.row;
    }
    candidates.push(...merged);
  }
  const crossings: PlacedCrossing[] = [];
  const { stopBeforeBarrier } = CROSSING_LAYOUT.value;
  for (const m of oneOfEach(graph, candidates)) {
    const seg = m.seg;
    const { gear, kind } = gearOf(m.row);
    const stops: PlacedCrossing["stops"] = [];
    const forward = m.lo - stopBeforeBarrier;
    const backward = seg.length - (m.hi + stopBeforeBarrier);
    const stopFor = (dir: 1 | -1, at: number) => {
      if (at >= 0.5) return stops.push({ seg, dir, at });
      // P4: off the segment, onto the street straight on across its end node.
      const node = dir === 1 ? seg.from : seg.to;
      const on = straightOn(graph, seg, node);
      const onAt = on ? on.seg.length + at : -1;
      if (on && onAt >= 0.5) return stops.push({ seg: on.seg, dir: on.dir, at: onAt });
      counts.noStop++;
      return 0;
    };
    if (seg.line.oneway !== -1) stopFor(1, forward);
    if (seg.line.oneway !== 1) stopFor(-1, backward);
    const s = (m.lo + m.hi) / 2;
    crossings.push({
      row: m.row,
      id: m.row.id,
      kind,
      gear,
      seg,
      s,
      centre: pointOn(graph, seg, s, 0),
      roadDir: graph.sample(seg, clampS(seg, s)).dir.clone(),
      tracks: m.tracks,
      barrierLo: m.lo,
      barrierHi: m.hi,
      stops,
      signalled: false,
    });
  }
  counts.placed = crossings.length;
  crossings.sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }) || a.seg.id - b.seg.id);
  return { crossings, counts };
}

const clampS = (seg: Segment, s: number) => Math.min(Math.max(s, 0), seg.length);

/**
 * Whether the move from `prev` to `cur` ends inside the crossing's span on its street (between the
 * barriers, within the street's width + 1 m): the car is on the 踏切.
 */
export function isOnCrossing(c: PlacedCrossing, p: Vector3, graph: RoadGraph): boolean {
  const near = graph.nearestOn(c.seg, p);
  const isWithin = near.s >= c.barrierLo && near.s <= c.barrierHi;
  return isWithin && Math.abs(near.lateral) <= c.seg.line.width / 2 + 1;
}

/**
 * The point at along-distance `s` and `lateral` metres left of the segment's direction (y 0). Past
 * either end, on along the end's direction (a crossing's barrier can stand just past its segment's
 * node: the street goes on there).
 */
export function pointOn(graph: RoadGraph, seg: Segment, s: number, lateral: number): Vector3 {
  const clamped = Math.min(Math.max(s, 0), seg.length);
  const { pos, dir } = graph.sample(seg, clamped);
  const past = s - clamped;
  return new Vector3(pos.x + dir.x * past + dir.z * lateral, 0, pos.z + dir.z * past - dir.x * lateral);
}

/** A vehicle this slow (m/s) in the room beyond a 踏切 is standing there (第50条第2項). */
export const STANDING_MS = 1.5;

/**
 * 第50条第2項: whether a vehicle stands in the room a car of length `carLength` needs beyond the 踏切
 * (from the far barrier to a car's length and 2 m on), on its side of the street, for one
 * travelling `travel` (unit, level) through it. `others`: positions, their headings' speeds (m/s).
 */
export function isRoomBeyondBlocked(
  c: PlacedCrossing,
  travel: Vector3,
  carLength: number,
  others: ReadonlyArray<{ position: Vector3; speed: number }>,
): boolean {
  const halfSpan = (c.barrierHi - c.barrierLo) / 2;
  const half = c.seg.line.width / 2;
  const isOneWay = c.seg.line.oneway !== 0;
  const ex = c.centre.x + travel.x * halfSpan;
  const ez = c.centre.z + travel.z * halfSpan;
  return others.some(({ position, speed }) => {
    if (Math.abs(speed) >= STANDING_MS) return false;
    const dx = position.x - ex;
    const dz = position.z - ez;
    const along = dx * travel.x + dz * travel.z;
    // Left of the travel, from the centreline: its own half of a two-way street, all of a one-way.
    const left = dx * travel.z - dz * travel.x;
    const isInLane = left < half + 0.5 && left > (isOneWay ? -half - 0.5 : -1);
    // Its middle up to a car's length and 2 m beyond the barrier, or still on the crossing.
    return along > -halfSpan * 2 && along < carLength + 2 && isInLane;
  });
}
