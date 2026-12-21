import type { Vector3 } from "../gpu";
import {
  type XwEntrance,
  isSupportedMeta,
  ST,
  STATION_STRIDE,
  type XwChunk,
  type XwMeta,
  type XwTile,
  type XwTileRun,
} from "../expressway/format";
import { haversine } from "../expressway/geo";
import { routeName } from "./roadNames";
import { laneCentreOffset } from "../world/laneChange";
import { isExpressway, sourceOf, structureOf } from "../world/roadClass";
import { leftOf, type RoadGraph, type Segment } from "../world/roads";

/**
 * 移動 to the expressway (?expressway): the named places of the published decks as warp spots,
 * each anchored on a deck (a main line where there is one), and where on that deck a car is put.
 *
 * The names are only the facilities' own names in the data (OSM `name` of a ramp, the entrance's
 * name with 入口, a route's name), each through the name layer (roadNames.ts routeName: an
 * operator's name before it is taken off, a name still naming one is dropped), never an
 * operator's name or mark (AGENTS.md).
 */
export type XwWarpSpot = {
  /** 「汐留入口」「芝公園出口」「都心環状線」. */
  name: string;
  role: "entrance" | "exit" | "route";
  /** The chunk (`<run>:<k>`) the car is put on: the main line at the ramp's 分合流 where it has one. */
  xid: string;
  /** The point on that chunk's centreline (its station nearest the anchor). */
  lat: number;
  lon: number;
  /** That station's distance along its run (m). */
  runS: number;
  /** The 分合流 the spot was placed from (the main line's run and its distance there), or null. */
  junction: { run: string; s: number } | null;
  /**
   * An entrance's ramp where it leaves the street (the tile's `entrances` record of that name): 移動
   * from the list puts the car on the street before it (entranceLanding), the deck point above
   * staying the fallback. Absent on exits, routes and an entrance with no record.
   */
  approach?: EntranceEnd;
};

/** An entrance ramp's ground end: its run, the point, and the heading up the ramp (rad, as h0). */
export type EntranceEnd = Pick<XwEntrance, "run" | "lon" | "lat" | "heading">;

/**
 * How many runs a ramp's chain is followed through to its main line: seams (a ramp cut into runs
 * where its structure changes: 汐留入口 23705286 → 45068172) and ramps branching off ramps.
 */
const MAX_CHAIN_HOPS = 6;
/**
 * Where an entrance's car is put: this far down the main line from the 合流 (m), on the main line
 * proper (the ramp's deck lies along it for tens of metres before the nose).
 */
export const MERGE_TRAIL_M = 50;
/**
 * Where an exit's car is put: this far up the main line before the 分流 (m), so that it can still
 * change lanes and take the exit. Why not at the 分流 itself: a car put there faces past it, and
 * 2 m off a segment's end (deckLanding) can already be beyond the nose.
 */
export const EXIT_LEAD_M = 200;
/**
 * How far from a ramp's main-side end a main line is taken as the one it would meet when its chain
 * reaches no 分合流 in the data. Why not any distance: a ramp far from every main line would send
 * the car to another road than the one named (tests/expresswayWarp.test.ts holds it).
 */
export const OPEN_END_REACH_M = 100;

/**
 * The other names a spot is found by in 移動's search (warp.ts searchPlaces reads `aka`): 高速 / 都市高速 /
 * expressway, whatever the language in force. Why named here: the Mac edition's list reads the same
 * words at build time (native/ExpresswayRules.cmake).
 */
export const EXPRESSWAY_AKA = "高速道路 都市高速 expressway";

type Station = { chunk: XwChunk; s: number; lon: number; lat: number };

/** Metres between two points. */
function metresBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  return haversine(a.lon, a.lat, b.lon, b.lat);
}

function stationsOf(chunk: XwChunk): Station[] {
  const st = chunk.st;
  const out: Station[] = [];
  for (let i = 0; i + STATION_STRIDE <= st.length; i += STATION_STRIDE)
    out.push({ chunk, s: st[i + ST.s], lon: st[i + ST.lon], lat: st[i + ST.lat] });
  return out;
}

/**
 * The warp spots of the tiles: one per name, the entrances and exits first (in the tiles' order),
 * then the routes. A ramp with no name and an entrance with a null name give none: no name is
 * made up for them.
 */
export function expresswaySpots(tiles: readonly XwTile[]): XwWarpSpot[] {
  const chunksByRun = new Map<string, XwChunk[]>();
  const runs = new Map<string, XwTileRun>();
  const entranceNames = new Map<string, string>();
  const entranceEnds = new Map<string, EntranceEnd>();
  for (const tile of tiles) {
    for (const r of tile.runs) if (!runs.has(r.id)) runs.set(r.id, r);
    for (const c of tile.chunks) {
      const list = chunksByRun.get(c.run) ?? [];
      const isNew = !list.some((x) => x.id === c.id);
      if (isNew) list.push(c);
      chunksByRun.set(c.run, list);
    }
    for (const e of tile.entrances ?? []) {
      const name = e.name ? routeName(`${e.name}入口`) : null;
      if (!name) continue;
      entranceNames.set(e.run, name);
      // Why by the name and not the spot's run: the spot is made from whichever run of the chain
      // comes first with the name (汐留入口 is also 45068172's chunk name), not the one on the ground.
      if (!entranceEnds.has(name))
        entranceEnds.set(name, { run: e.run, lon: e.lon, lat: e.lat, heading: e.heading });
    }
  }
  for (const list of chunksByRun.values()) list.sort((a, b) => a.k - b.k);

  /** The station of `run` nearest its own distance `s` (a run's s counts on across its chunks). */
  const stationAt = (run: string, s: number): Station | null => {
    const all = (chunksByRun.get(run) ?? []).flatMap(stationsOf);
    if (all.length === 0) return null;
    return all.reduce((best, x) => (Math.abs(x.s - s) < Math.abs(best.s - s) ? x : best));
  };
  const middleOf = (run: string): Station | null => {
    const all = (chunksByRun.get(run) ?? []).flatMap(stationsOf);
    return all.length === 0 ? null : all[Math.floor(all.length / 2)];
  };
  const mainStations = [...chunksByRun]
    .filter(([runId]) => runs.get(runId)?.cls === "expressway")
    .flatMap(([, list]) => list.flatMap(stationsOf));
  /** The main-line station nearest a ramp's station within OPEN_END_REACH_M, or null. */
  const nearestMain = (p: Station): Station | null => {
    let best: Station | null = null;
    let bestD = OPEN_END_REACH_M;
    for (const x of mainStations) {
      const d = metresBetween(p, x);
      const isNearer = d < bestD;
      if (!isNearer) continue;
      best = x;
      bestD = d;
    }
    return best;
  };
  /** The run a ramp's chain goes on in, through a seam: after its end (entrance), before its start (exit). */
  const seamNext = (run: XwTileRun, role: "entrance" | "exit"): XwTileRun | null => {
    for (const r of runs.values()) {
      const isAfter = role === "entrance" && r.start.kind === "seam" && r.start.parent === run.id;
      const isBefore = role === "exit" && r.end.kind === "seam" && r.end.parent === run.id;
      if (isAfter || isBefore) return r;
    }
    return null;
  };
  type Anchor = { at: Station; junction: { run: string; s: number } | null };
  /**
   * Where a ramp's car goes: the ramp's chain is followed (seams, ramps off ramps) to its 合流
   * (entrance: its end's junction) or 分流 (exit: its start's junction) with a main line, and the
   * car put MERGE_TRAIL_M after the 合流 or EXIT_LEAD_M before the 分流. Without one in the data,
   * the main line nearest the chain's main-side end within OPEN_END_REACH_M; else the ramp's
   * middle.
   */
  const anchorOf = (run: XwTileRun, role: "entrance" | "exit"): Anchor | null => {
    let current = run;
    for (let hop = 0; hop < MAX_CHAIN_HOPS; hop++) {
      const end = role === "exit" ? current.start : current.end;
      const isJunction = end.kind === "junction" && end.parent !== undefined && end.parentS !== undefined;
      const parent = isJunction ? runs.get(end.parent!) : undefined;
      const isOnMain = parent?.cls === "expressway";
      if (isOnMain) {
        const s = role === "entrance" ? end.parentS! + MERGE_TRAIL_M : end.parentS! - EXIT_LEAD_M;
        const at = stationAt(parent!.id, s);
        if (at) return { at, junction: { run: parent!.id, s: end.parentS! } };
        break;
      }
      const next = parent ?? seamNext(current, role);
      if (!next) break;
      current = next;
    }
    const own = (chunksByRun.get(current.id) ?? []).flatMap(stationsOf);
    const mainSide = role === "exit" ? own[0] : own.at(-1);
    const near = mainSide ? nearestMain(mainSide) : null;
    const at = near ?? middleOf(current.id);
    return at ? { at, junction: null } : null;
  };

  const spots: XwWarpSpot[] = [];
  const seen = new Set<string>();
  const add = (name: string, role: XwWarpSpot["role"], anchor: Anchor | null) => {
    const isTaken = seen.has(name) || anchor === null;
    if (isTaken) return;
    seen.add(name);
    const { at, junction } = anchor;
    const approach = role === "entrance" ? entranceEnds.get(name) : undefined;
    spots.push({
      name,
      role,
      xid: at.chunk.id,
      lat: at.lat,
      lon: at.lon,
      runS: at.s,
      junction,
      ...(approach ? { approach } : {}),
    });
  };
  for (const [runId, list] of chunksByRun) {
    const run = runs.get(runId);
    const isRamp = run?.cls === "ramp";
    if (!run || !isRamp) continue;
    const name = entranceNames.get(runId) ?? routeName(list.find((c) => c.name)?.name);
    if (!name) continue;
    // Why by the name and not by the ends: an 出口's start is its 分流 from the main line, an
    // 入口's end its 合流, and the name says which the facility is even where an end is open.
    const role = name.endsWith("出口") ? "exit" : "entrance";
    add(name, role, anchorOf(run, role));
  }
  // A route: the middle of its longest run in the data (the main line, not a ramp).
  const routeRuns = new Map<string, { run: string; n: number }>();
  for (const [runId, list] of chunksByRun) {
    const isMain = runs.get(runId)?.cls === "expressway";
    const name = routeName(list.find((c) => c.name)?.name);
    if (!isMain || !name) continue;
    const best = routeRuns.get(name);
    const isLonger = !best || list.length > best.n;
    if (isLonger) routeRuns.set(name, { run: runId, n: list.length });
  }
  for (const [name, { run }] of routeRuns) {
    const at = middleOf(run);
    add(name, "route", at ? { at, junction: null } : null);
  }
  return spots;
}

/**
 * Every tile of the published decks, read without the decks' loader (ExpresswayDecks.loadTile
 * registers chunks, cuts the ground and tells the entrance listeners: the list needs none of it).
 * Null when there is no data, or data of a format the decks do not read.
 */
export async function fetchExpresswayTiles(
  base: string,
  get: typeof fetch = fetch,
): Promise<XwTile[] | null> {
  const meta = await get(`${base}data/expressway/meta.json`)
    .then((r) => (r.ok ? (r.json() as Promise<XwMeta>) : null))
    .catch(() => null);
  // Data the decks will not read (ExpresswayDecks.loadMeta): no decks, so no spots to land on.
  if (!meta || !isSupportedMeta(meta)) return null;
  const tiles = await Promise.all(
    meta.tiles.map((key) =>
      get(`${base}data/expressway/${key}.json`)
        .then((r) => (r.ok ? (r.json() as Promise<XwTile>) : null))
        .catch(() => null),
    ),
  );
  return tiles.filter((t) => t !== null);
}

/**
 * A car is kept this far off a segment's ends (m): a spot's landing (deckLanding), R back onto a
 * deck (main.ts placeOnStreet) and an entrance's (entranceLanding).
 */
export const END_CLEARANCE_M = 2;

/**
 * Where on chunk `xid` a car is put for a spot at local point `p`: the graph's segment of that
 * chunk (a chunk can be cut into several at nodes) nearest p, kept END_CLEARANCE_M off its ends.
 * Null while the graph has none of it that `accept` takes (not built yet, or no collider).
 */
export function deckLanding(
  graph: Pick<RoadGraph, "segments" | "nearestOn">,
  xid: string,
  p: Vector3,
  accept: (seg: Segment) => boolean,
): { seg: Segment; s: number } | null {
  let best: { seg: Segment; s: number; dist: number } | null = null;
  for (const seg of graph.segments) {
    const isChunk = seg.line.xid === xid && accept(seg);
    if (!isChunk) continue;
    const on = graph.nearestOn(seg, p);
    const isNearer = best === null || on.dist < best.dist;
    if (isNearer) best = { seg, s: on.s, dist: on.dist };
  }
  if (!best) return null;
  const s = Math.min(best.seg.length - END_CLEARANCE_M, Math.max(END_CLEARANCE_M, best.s));
  return { seg: best.seg, s };
}

/**
 * A car on a deck at (seg, s) in lane `lane` (0: the left one), facing the way the chunk runs: the
 * point on the deck's surface (y is the surface, the caller adds the ride height) and the yaw.
 * Null where the surface is unknown. The one way of putting a car on a deck (main.ts placeOnStreet,
 * the 移動 to the expressway, debug.expressway.place).
 */
export function deckPose(
  graph: Pick<RoadGraph, "sample" | "surfaceY">,
  seg: Segment,
  s: number,
  lane = 0,
): { at: Vector3; yaw: number; surfaceY: number } | null {
  const { pos, dir } = graph.sample(seg, s);
  const y = graph.surfaceY(seg, s);
  if (y === null) return null;
  const at = pos.add(leftOf(dir, laneCentreOffset(seg, lane))).setY(y);
  return { at, yaw: Math.atan2(dir.x, dir.z), surfaceY: y };
}

/**
 * How far before the street's junction J with an entrance's connector an entrance's car is put (m):
 * time to see the ramp ahead and turn in. Less where the connector is long, so that the way from the
 * car to the ramp's foot stays within APPROACH_REACH_M, but never under MIN_APPROACH_M.
 */
export const APPROACH_M = 40;
/**
 * The most way from the car to the ramp's foot (along the street to J, then the connector, m). Why:
 * the place chosen should be the one in view; 汐留入口's connector is about 32 m long, and 40 m before
 * its J put the car 72 m from the foot (headless check, 2026-12-10).
 */
export const APPROACH_REACH_M = 55;
/** The least way before J an entrance's car is put (m): room to turn in from the lane. */
export const MIN_APPROACH_M = 15;
/** A ramp's deck end is taken as its ground end within this of the entrance's point (m). */
const GROUND_END_REACH_M = 5;
/**
 * How far from the ground end the street is looked for along the connectors and the ramp's own
 * foot (m): joinExpressway's connector can follow GSI's at-grade line (rule (a)) for some way.
 */
const CONNECTOR_REACH_M = 300;
/**
 * How far up its own deck from the ground end a ramp is walked for a street (m): a street crossing
 * the foot is joined to it there (joinExpressway's rule (c)); one under the deck further up is not.
 */
const FOOT_REACH_M = 60;
/** How many street pieces back from J the approach point is looked for. */
const MAX_BACK_HOPS = 8;
/** A street piece is followed back from J only as straight on as this (deg): not round a corner. */
const STRAIGHT_ON_DEG = 30;

/**
 * Where an entrance's car is put, best first: `approach` on the street that comes into the
 * connector's street end J, APPROACH_M before J and facing it; `connector` on the connector's
 * street end facing the ramp (no street at J that a car may come in by); `ramp` on the ramp's deck
 * near its ground end (no connector: joinExpressway's ramp_unattached). `sign` is the way the car
 * faces along the segment (1: along its points).
 */
export type EntranceLanding = {
  kind: "approach" | "connector" | "ramp";
  seg: Segment;
  s: number;
  sign: 1 | -1;
  /**
   * The lane to put the car in: the left one, or the right one (by the centre line) where the way
   * onto the connector at J is a right turn (第34条第2項: a right turn is made from the centre side).
   * Why not always the left: 芝公園入口 is a right turn off a three-lane street, and a car put in the
   * left lane 40 m before had to cross two lanes to make it (the autopilot gave up there).
   */
  lane: "left" | "right";
};
/**
 * The narrowest street a car is put on (m, the GSI width): one lane of it (main.ts isLaneWide). Why
 * exported: the Mac edition reads it at build time (native/ExpresswayRules.cmake).
 */
export const LANE_WIDE_M = 4;
/** Past this the way onto the connector at J is a turn (deg), not straight on. */
const TURN_DEG = 30;

/**
 * A ramp's at-grade connector (joinExpressway): a line of the expressway's class (ramp) from OSM
 * with no chunk, on the ground. Why not by its node ids: the page's graph keeps only numbers.
 */
function isConnector(seg: Segment): boolean {
  const line = seg.line;
  return (
    line.xid === undefined && isExpressway(line) && sourceOf(line) === "osm" && structureOf(line) === "ground"
  );
}

/** s clamped END_CLEARANCE_M off a segment's ends (its middle if it is shorter than twice that). */
function keptOffEnds(seg: Segment, s: number): number {
  const isShort = seg.length < END_CLEARANCE_M * 2;
  if (isShort) return seg.length / 2;
  return Math.min(seg.length - END_CLEARANCE_M, Math.max(END_CLEARANCE_M, s));
}

/**
 * Where an entrance's car goes (EntranceLanding), from ramp `run`'s ground end at local point `p`:
 * the deck segment of the run with an end within GROUND_END_REACH_M of p gives the ground end's
 * node; from it the ramp path (connectors against their way, and the run's own deck segments up
 * the ramp: a street crossing inside the foot joins there, joinExpressway's rule (c)) is walked
 * nearest first to the first node a street `isStreet` takes meets: J. Of J's streets, the one a car
 * may drive into J by (its one-way) turning least onto the path there, APPROACH_M before J (less on
 * a long connector: APPROACH_REACH_M). Null while the run's deck is
 * not in the graph, or with neither connector nor a deck `isDeck` takes (no collider yet).
 */
export function entranceLanding(
  graph: Pick<RoadGraph, "segments" | "nodes" | "sample">,
  run: string,
  p: Vector3,
  isStreet: (seg: Segment) => boolean,
  isDeck: (seg: Segment) => boolean,
): EntranceLanding | null {
  const byId = new Map(graph.segments.map((seg) => [seg.id, seg]));
  const isOwnDeck = (seg: Segment) => seg.line.xid?.split(":")[0] === run;
  const flat = (v: Vector3) => Math.hypot(v.x - p.x, v.z - p.z);
  let groundEnd: { node: number; seg: Segment } | null = null;
  let bestD = GROUND_END_REACH_M;
  for (const seg of graph.segments) {
    if (!isOwnDeck(seg)) continue;
    for (const [node, pt] of [
      [seg.from, seg.pts[0]],
      [seg.to, seg.pts[seg.pts.length - 1]],
    ] as const) {
      const d = flat(pt);
      const isNearer = d < bestD;
      if (!isNearer) continue;
      bestD = d;
      groundEnd = { node, seg };
    }
  }
  if (!groundEnd) return null;

  /** The way along `seg` from node `node` (unit, at that end). */
  const leaving = (seg: Segment, node: number) => {
    const isFrom = seg.from === node;
    const { dir } = graph.sample(seg, isFrom ? 0 : seg.length);
    return isFrom ? dir : dir.multiplyScalar(-1);
  };
  const isPathSeg = (seg: Segment) => isConnector(seg) || isOwnDeck(seg);
  /**
   * The point `before` metres back from the end of `seg` that a car driving `sign` along it comes to:
   * on it, or on the street it comes from (the straightest one a car may drive in by, within
   * STRAIGHT_ON_DEG). Why not cut at the segment's start: the graph cuts a wide street at every
   * crossing (芝公園入口's J has an 11.5 m piece before it), and a car put 2 m off its start stood in
   * the crossing behind.
   */
  const backFrom = (seg: Segment, sign: 1 | -1, before: number) => {
    let cur = { seg, sign };
    let left = before;
    for (let hop = 0; hop < MAX_BACK_HOPS; hop++) {
      const fits = left <= cur.seg.length - END_CLEARANCE_M;
      if (fits) break;
      const node = cur.sign === 1 ? cur.seg.from : cur.seg.to;
      // The way the car goes on from that node, along cur.
      const onward = leaving(cur.seg, node);
      let next: { seg: Segment; sign: 1 | -1; turn: number } | null = null;
      for (const id of graph.nodes.get(node) ?? []) {
        const cand = byId.get(id);
        const isCandidate =
          cand !== undefined &&
          cand !== cur.seg &&
          cand.from !== cand.to &&
          !isPathSeg(cand) &&
          isStreet(cand);
        if (!isCandidate) continue;
        const candSign: 1 | -1 = cand.to === node ? 1 : -1;
        const isAllowed = candSign === 1 ? cand.oneway !== -1 : cand.oneway !== 1;
        if (!isAllowed) continue;
        const arriving = leaving(cand, node).multiplyScalar(-1);
        const turn = Math.acos(Math.max(-1, Math.min(1, arriving.dot(onward))));
        const isStraight = turn <= (STRAIGHT_ON_DEG * Math.PI) / 180;
        const isBetter = isStraight && (next === null || turn < next.turn);
        if (isBetter) next = { seg: cand, sign: candSign, turn };
      }
      if (!next) break;
      left -= cur.seg.length;
      cur = { seg: next.seg, sign: next.sign };
    }
    const s = cur.sign === 1 ? cur.seg.length - left : left;
    return { seg: cur.seg, s: keptOffEnds(cur.seg, s), sign: cur.sign };
  };
  // Nearest first over the ramp path: each node with the way a car goes on from it up the ramp.
  type Visit = { node: number; dist: number; onward: Vector3 };
  const seen = new Set<number>([groundEnd.node]);
  const queue: Visit[] = [{ node: groundEnd.node, dist: 0, onward: leaving(groundEnd.seg, groundEnd.node) }];
  let streetEnd: { seg: Segment; node: number; dist: number } | null = null;
  while (queue.length > 0) {
    queue.sort((a, b) => a.dist - b.dist);
    const at = queue.shift()!;
    const here = (graph.nodes.get(at.node) ?? []).map((id) => byId.get(id)).filter((x) => x !== undefined);
    let best: { seg: Segment; sign: 1 | -1; turn: number; isRight: boolean } | null = null;
    for (const seg of here) {
      const isCandidate = !isPathSeg(seg) && isStreet(seg) && seg.from !== seg.to;
      if (!isCandidate) continue;
      // Coming into J along the street: its end at J, driven that way by its one-way.
      const sign: 1 | -1 = seg.to === at.node ? 1 : -1;
      const isAllowed = sign === 1 ? seg.oneway !== -1 : seg.oneway !== 1;
      if (!isAllowed) continue;
      const arriving = leaving(seg, at.node).multiplyScalar(-1);
      const turn = Math.acos(Math.max(-1, Math.min(1, arriving.dot(at.onward))));
      const isBetter = best === null || turn < best.turn;
      if (!isBetter) continue;
      // Seen from above (x east, z south), positive is a turn to the right.
      const isRight = arriving.x * at.onward.z - arriving.z * at.onward.x > 0;
      best = { seg, sign, turn, isRight };
    }
    if (best) {
      const before = Math.max(MIN_APPROACH_M, Math.min(APPROACH_M, APPROACH_REACH_M - at.dist));
      const isRightTurn = best.isRight && best.turn > (TURN_DEG * Math.PI) / 180;
      const lane = isRightTurn ? ("right" as const) : ("left" as const);
      return { kind: "approach", ...backFrom(best.seg, best.sign, before), lane };
    }
    for (const seg of here) {
      const other = seg.from === at.node ? seg.to : seg.from;
      const dist = at.dist + seg.length;
      const isConn = isConnector(seg);
      // Connectors are walked back from the ramp to the street (a car goes up them the other way);
      // the run's deck only up from its ground end, within its foot, never on to the main line.
      const isUpOwnDeck = isOwnDeck(seg) && seg.from === at.node && dist <= FOOT_REACH_M;
      const isWalked = (isConn || isUpOwnDeck) && !seen.has(other) && dist <= CONNECTOR_REACH_M;
      if (!isWalked) continue;
      seen.add(other);
      const onward = isConn ? leaving(seg, other) : graph.sample(seg, seg.length).dir;
      queue.push({ node: other, dist, onward });
      const isFarther = isConn && (streetEnd === null || dist > streetEnd.dist);
      if (isFarther) streetEnd = { seg, node: other, dist };
    }
  }
  if (streetEnd) {
    // The connector's street end, facing up it towards the ramp.
    const { seg, node } = streetEnd;
    const sign: 1 | -1 = seg.from === node ? 1 : -1;
    const s = sign === 1 ? END_CLEARANCE_M : seg.length - END_CLEARANCE_M;
    return { kind: "connector", seg, s: keptOffEnds(seg, s), sign, lane: "left" };
  }
  const deck = groundEnd.seg;
  const isUp = deck.from === groundEnd.node;
  if (!isDeck(deck) || !isUp) return null;
  return { kind: "ramp", seg: deck, s: keptOffEnds(deck, END_CLEARANCE_M), sign: 1, lane: "left" };
}
