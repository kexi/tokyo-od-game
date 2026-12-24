// How much of the 都営バス patterns' shapes the route matcher (src/transit/routeMatch.ts) follows on
// the game's own street graph (knowledge/transit-route-match.md; the passing bar of design §3.1:
// 95 % passes, 80–95 % passes with the stretches left to the ledger, under 80 % stops the design).
//
// Every z16 tile a shape crosses is a window: the graph round it is built as the worker builds it
// (scripts/gameStreets.ts: GSI's 3 × 3 tiles round it from the cache, the expressway joined in, the
// regulations applied) and each pattern crossing it is walked as a pilot would drive it: attach at
// 150 m before the shape enters the tile, then chooseExit at every junction (with the exits the
// traffic offers: graph.exits less the hairpins), and after a loss attach again 20 m on. Each shape
// metre is counted in the window of the tile it lies in only, so the 3 × 3 graph gives it a tile of
// roads on every side, as the game's graph does round the player.
//
// The verdict is not the matcher's own: every road the walk drives is sampled each 2 m and a 10 m bin
// of the shape counts as matched only where a sample within CORRIDOR_M projects onto it (inside the
// step's own shape window). A bridge's stretch counts as bridged. Bins left are classed (no street
// near, one-way against, near the shape's end, road present but not followed) and joined into
// stretches. Windows with a tile missing from the cache are unmeasured, not passed or failed.
//
// Run: pnpm exec tsx scripts/qa/toei-bus-match.ts [--cache <dir>] [--out <file>] [--only <ids>]
//        [--every <n>] [--clock off|weekday-08|weekday-14] [--fetch] (just check-toei-bus-match)
// One toei_bus_route_matched line; the details in --out (default .qa/toei-bus-match/result.json).
// Exit code 1 on the verdict "stop" or "unmeasured" (no tile read), a step that breaks the graph
// (not joined, against one-way) or a walk, in its window or out of it, that stops going on along the
// shape.
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { Vector3 } from "../../src/gpu";
import { ST, STATION_STRIDE } from "../../src/expressway/format.ts";
import { haversine } from "../../src/expressway/geo.ts";
import { haversineMeters } from "../../src/geo/ellipsoid.ts";
import { AreaIndex, type AreaFile } from "../../src/geo/areas.ts";
import { LocalFrame } from "../../src/geo/frame.ts";
import { tileXToLon, tileYToLat } from "../../src/geo/tiles.ts";
import { gameClock } from "../../src/time/ruleTime.ts";
import { log } from "../../src/log.ts";
import { decodeLine, ToeiBusNetworkSchema } from "../../src/transit/data.ts";
import {
  attach,
  chooseExit,
  CORRIDOR_M,
  nearestOnLine,
  routeLine,
  type RouteLine,
} from "../../src/transit/routeMatch.ts";
import { expresswayRoadInput } from "../../src/world/expresswayRoads.ts";
import { isExpressway } from "../../src/world/roadClass.ts";
import type { RoadGraph, RoadLine, Segment } from "../../src/world/roads.ts";
import { ROAD_TILE_ZOOM, roadLinesOfTile } from "../../src/world/roadTiles.ts";
import { stitchTileSeams } from "../../src/world/tileSeams.ts";
import { readExpresswayFiles } from "../expresswayFiles.ts";
import { DATA_DIR, gameStreetGraph, regulationReader, roadTileOf } from "../gameStreets.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const cacheDir = flag("cache") ?? join(ROOT, ".cache", "gsi-vector");
const outFile = flag("out") ?? join(ROOT, ".qa", "toei-bus-match", "result.json");
const only = flag("only")?.split(",") ?? null;
/** Every n-th window only (a quick look; the verdict wants 1). */
const every = Number(flag("every") ?? 1);
/** Read the GSI tiles missing from the cache from GSI (and keep them there). */
const isFetch = args.includes("--fetch");
/**
 * The game's clock the regulations are judged at (RoadGraph.setClock, as main.ts does every 5 s):
 * "off" leaves each one-way rule in force all day (gameStreetGraph), "weekday-08" / "weekday-14" set
 * a Wednesday (2026-12-02, no 祝日) at 08:00 / 14:00, when timed one-way rules and closures differ.
 */
const CLOCKS = { off: null, "weekday-08": 8 * 60, "weekday-14": 14 * 60 } as const;
type ClockName = keyof typeof CLOCKS;
const clockArg = flag("clock") ?? "off";
const isKnownClock = (name: string): name is ClockName => name in CLOCKS;
if (!isKnownClock(clockArg)) throw new Error(`--clock ${clockArg}: one of ${Object.keys(CLOCKS).join(", ")}`);
const clockFlag: ClockName = clockArg;
const clockMinutes: number | null = CLOCKS[clockFlag];

/** Shape bins (m). */
const BIN_M = 10;
/** The walk starts this far before the shape enters the window's tile (m). */
const LEAD_M = 150;
/** After a loss or a failed attach, the walk tries again this far on (m). */
const RETRY_M = 20;
/** Road sample step of the verdict (m). */
const VERIFY_STEP_M = 2;
/** A bin this near a shape's start or end is "near-end" (the 29 poles 50 m+ off the line). */
const NEAR_END_M = 100;
/** The decks the game joins round a point (expresswayDeck.ts GRAPH_RADIUS_M). */
const GRAPH_RADIUS_M = 1300;
/** The pattern stretches design §3.1 asks about (PR A's two too-fast stretches). */
const WATCH = [
  { pattern: "04001-3", from: "2364-01", to: "0004-01" },
  { pattern: "01201-2", from: "0218-01", to: "0217-01" },
];

const started = performance.now();
const network = ToeiBusNetworkSchema.parse(
  JSON.parse(await readFile(join(DATA_DIR, "toei-bus", "network.json"), "utf8")),
);
const areas = new AreaIndex(JSON.parse(await readFile(join(DATA_DIR, "areas.json"), "utf8")) as AreaFile);
const xwFiles = readExpresswayFiles();
const xwRuns = [
  ...new Map([...xwFiles.tiles.values()].flatMap((t) => t.runs).map((r) => [r.id, r])).values(),
];
const regulationsAround = regulationReader();

type Bin = 0 | 1 | 2 | 3 | 4; // 0 not reached, 1 matched, 2 bridged, 3 tile missing, 4 outside the wards
type PatternState = {
  id: string;
  points: Array<[number, number]>;
  length: number;
  /** z16 tile key of each bin. */
  binTile: string[];
  state: Uint8Array;
  /** The class of each unmatched bin (index into CLASSES), set when its window is walked. */
  cls: Int8Array;
};
const CLASSES = [
  "no-street",
  "elevated-only",
  "expressway-only",
  "against-oneway",
  "near-end",
  "road-not-followed",
] as const;

const patterns: PatternState[] = [];
const tilesUsed = new Map<string, Set<number>>();
for (const p of network.patterns) {
  if (only && !only.includes(p.id)) continue;
  const points = decodeLine(p.line);
  const m = [0];
  for (let i = 1; i < points.length; i++) m.push(m[i - 1] + haversineM(points[i - 1], points[i]));
  const length = m[m.length - 1];
  const bins = Math.ceil(length / BIN_M);
  const binTile: string[] = [];
  let k = 0;
  for (let b = 0; b < bins; b++) {
    const mid = Math.min(length, (b + 0.5) * BIN_M);
    while (k < m.length - 2 && m[k + 1] < mid) k++;
    const span = m[k + 1] - m[k];
    const t = span > 0 ? (mid - m[k]) / span : 0;
    const lat = points[k][0] + (points[k + 1][0] - points[k][0]) * t;
    const lon = points[k][1] + (points[k + 1][1] - points[k][1]) * t;
    const [x, y] = roadTileOf(lon, lat);
    binTile.push(`${x}-${y}`);
  }
  const index = patterns.length;
  patterns.push({
    id: p.id,
    points,
    length,
    binTile,
    state: new Uint8Array(bins),
    cls: new Int8Array(bins).fill(-1),
  });
  for (const key of new Set(binTile)) {
    const set = tilesUsed.get(key) ?? new Set<number>();
    set.add(index);
    tilesUsed.set(key, set);
  }
}

/** The measure of Pattern.stopM and routeLine (scripts/toei-bus.ts haversineM). */
function haversineM(a: readonly [number, number], b: readonly [number, number]): number {
  return haversineMeters(a[0], a[1], b[0], b[1]);
}

/** A tile is in the game's world when a point of a 5 × 5 grid over it lies in a ward. */
function tileInWards(x: number, y: number): boolean {
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 5; j++) {
      const lon = tileXToLon(x + (i + 0.5) / 5, ROAD_TILE_ZOOM);
      const lat = tileYToLat(y + (j + 0.5) / 5, ROAD_TILE_ZOOM);
      if (areas.lookup(lat, lon)) return true;
    }
  return false;
}

type TileRoads = { lines: RoadLine[]; elevated: number[][] };
// GSI tiles, kept for the rows still to come only (5,030 tiles parsed at once would not fit).
const tileCache = new Map<string, TileRoads | null>();
async function roadsOf(x: number, y: number): Promise<TileRoads | null> {
  const key = `${x}-${y}`;
  const has = tileCache.has(key);
  if (has) return tileCache.get(key)!;
  const file = join(cacheDir, `${ROAD_TILE_ZOOM}-${key}.pbf`);
  let bytes = await readFile(file).catch(() => null);
  // --fetch: a tile not in the cache is read from GSI once and kept (an empty file remembers a 404),
  // as scripts/expresswayFeetProbe.ts does. Tile by tile, only those missing.
  const isToFetch = bytes === null && isFetch;
  if (isToFetch) {
    const url = `https://cyberjapandata.gsi.go.jp/xyz/experimental_bvmap/${ROAD_TILE_ZOOM}/${x}/${y}.pbf`;
    const res = await fetch(url);
    const isAbsent = res.status === 404;
    if (!res.ok && !isAbsent) throw new Error(`${url}: HTTP ${res.status}`);
    bytes = isAbsent ? Buffer.alloc(0) : Buffer.from(await res.arrayBuffer());
    await mkdir(cacheDir, { recursive: true });
    await writeFile(file, bytes);
  }
  if (bytes === null) {
    tileCache.set(key, null);
    return null;
  }
  const tile = bytes.length === 0 ? null : new VectorTile(new Pbf(new Uint8Array(bytes)));
  const roads = {
    lines: tile ? roadLinesOfTile(tile, x, y) : [],
    elevated: tile ? elevatedOf(tile, x, y) : [],
  };
  tileCache.set(key, roads);
  return roads;
}

/**
 * GSI's centrelines above the ground (lvOrder ≥ 1: the big bridges and the street overpasses), which
 * the game does not lay (roadLinesOfTile): [lon0, lat0, lon1, lat1, …] each. Only to class bins.
 */
function elevatedOf(tile: VectorTile, x: number, y: number): number[][] {
  const layer = tile.layers.road;
  if (!layer) return [];
  const out: number[][] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const p = f.properties as Record<string, number>;
    const isElevatedCentreline = Math.floor(p.ftCode / 100) === 27 && (p.lvOrder ?? 0) > 0 && f.type === 2;
    if (!isElevatedCentreline) continue;
    for (const ring of f.loadGeometry())
      out.push(
        ring.flatMap((pt) => [
          tileXToLon(x + pt.x / layer.extent, ROAD_TILE_ZOOM),
          tileYToLat(y + pt.y / layer.extent, ROAD_TILE_ZOOM),
        ]),
      );
  }
  return out;
}

/** Whether a local point lies within CORRIDOR_M of one of the window's elevated GSI lines. */
function nearElevated(elevated: Array<Array<{ x: number; z: number }>>, x: number, z: number): boolean {
  for (const pts of elevated)
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const len2 = ex * ex + ez * ez;
      const t = len2 > 1e-9 ? Math.min(1, Math.max(0, ((x - a.x) * ex + (z - a.z) * ez) / len2)) : 0;
      const isNear = Math.hypot(a.x + ex * t - x, a.z + ez * t - z) <= CORRIDOR_M;
      if (isNear) return true;
    }
  return false;
}

type Timing = { attach: number[]; exit: number[]; bridged: number[]; end: number[] };
const timing: Timing = { attach: [], exit: [], bridged: [], end: [] };
const counts = {
  windows: 0,
  windowsUnmeasured: 0,
  windowsOutsideWards: 0,
  attaches: 0,
  attachFailed: 0,
  exits: 0,
  bridges: 0,
  bridgedM: 0,
  outsideOptions: 0,
  uTurns: 0,
  ends: { terminus: 0, edge: 0, lost: 0 },
  brokenSteps: 0,
  stalls: 0,
  clockTurnedOneway: 0,
  clockClosed: 0,
};
/** How the walks out of their windows ended (walkOut). */
const outward = { terminus: 0, edge: 0, lost: 0, stalled: 0, lostNearEdge: 0 };
/** The box round the window graph's streets (as routeMatch's outline), for lostNearEdge. */
let streetBox = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
function streetBoxOf(graph: RoadGraph) {
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const seg of graph.segments) {
    if (!isStreet(seg)) continue;
    for (const p of seg.pts) {
      box.minX = Math.min(box.minX, p.x);
      box.maxX = Math.max(box.maxX, p.x);
      box.minZ = Math.min(box.minZ, p.z);
      box.maxZ = Math.max(box.maxZ, p.z);
    }
  }
  return box;
}
/** Whether the junction a road ends at lies within `m` of a side of the street box. */
function nearBoxSide(step: { seg: Segment; dir: 1 | -1 }, node: number, m: number): boolean {
  const p = step.seg.from === node ? step.seg.pts[0] : step.seg.pts[step.seg.pts.length - 1];
  const b = streetBox;
  return Math.min(p.x - b.minX, b.maxX - p.x, p.z - b.minZ, b.maxZ - p.z) < m;
}
type Place = { pattern: string; m: number; lat: number; lon: number };
const lostAt: Place[] = [];
/** How far along the shape each bridge jumps (landM − atM, m): the bridged bins are the matcher's own claim. */
const bridgeJumps: number[] = [];
const uTurnAt: Place[] = [];
const stallAt: Place[] = [];
const lostNearEdgeAt: Place[] = [];
const placeOf = (p: PatternState, m: number): Place => {
  const [lat, lon] = latLonAt(p, m);
  return {
    pattern: p.id,
    m: Math.round(m),
    lat: Math.round(lat * 1e6) / 1e6,
    lon: Math.round(lon * 1e6) / 1e6,
  };
};

const isStreet = (seg: Segment) => !isExpressway(seg.line);
const V = new Vector3();

/** The exits the traffic offers at the end of `last` (TrafficAI.upcoming: no hairpins). */
function trafficOptions(graph: RoadGraph, last: { seg: Segment; dir: 1 | -1 }, endNode: number): Segment[] {
  const { dir: arriving } = sampleDir(graph, last.seg, last.dir, last.seg.length);
  const ax = arriving.x;
  const az = arriving.z;
  return graph.exits(endNode, last.seg.id).filter((seg) => {
    const dir: 1 | -1 = seg.from === endNode ? 1 : -1;
    const { dir: d } = sampleDir(graph, seg, dir, 0);
    return d.x * ax + d.z * az > -0.5;
  });
}

function sampleDir(graph: RoadGraph, seg: Segment, dir: 1 | -1, s: number) {
  const out = graph.sample(seg, dir === 1 ? s : seg.length - s);
  if (dir === -1) out.dir.negate();
  return out;
}

type Driven = { seg: Segment; dir: 1 | -1; fromS: number; m0: number; m1: number };

/** Marks the bins the driven roads cover within CORRIDOR_M, and the bridged spans. */
function verify(
  graph: RoadGraph,
  line: RouteLine,
  p: PatternState,
  lo: number,
  hi: number,
  driven: Driven[],
  bridges: Array<[number, number]>,
): void {
  for (const d of driven) {
    for (let s = d.fromS; s <= d.seg.length + 1e-6; s += VERIFY_STEP_M) {
      const { pos } = sampleDir(graph, d.seg, d.dir, Math.min(s, d.seg.length));
      const hit = nearestOnLine(line, pos.x, pos.z, d.m0 - 30, d.m1 + 30);
      const isNear = hit.dist <= CORRIDOR_M;
      if (!isNear) continue;
      const b = Math.floor(hit.m / BIN_M);
      const isInside = hit.m >= lo && hit.m < hi && b < p.state.length;
      if (isInside) p.state[b] = 1;
    }
  }
  for (const [a, z] of bridges)
    for (let b = Math.floor(Math.max(a, lo) / BIN_M); b * BIN_M < Math.min(z, hi) && b < p.state.length; b++)
      if (p.state[b] === 0) p.state[b] = 2;
}

/** Why an unmatched bin is unmatched (CLASSES). */
function classify(
  graph: RoadGraph,
  elevated: Array<Array<{ x: number; z: number }>>,
  line: RouteLine,
  p: PatternState,
  b: number,
): number {
  const m = (b + 0.5) * BIN_M;
  const isNearEnd = m < NEAR_END_M || p.length - m < NEAR_END_M;
  if (isNearEnd) return CLASSES.indexOf("near-end");
  const { x, z, tx, tz } = lineAtLocal(line, m);
  V.set(x, 0, z);
  const street = graph.nearest(V, CORRIDOR_M, isStreet);
  if (!street) {
    const any = graph.nearest(V, CORRIDOR_M);
    if (any) return CLASSES.indexOf("expressway-only");
    return CLASSES.indexOf(nearElevated(elevated, x, z) ? "elevated-only" : "no-street");
  }
  // A street there: is any within the corridor drivable the shape's way?
  let drivable = false;
  for (const seg of graph.segments) {
    if (!isStreet(seg)) continue;
    const on = graph.nearestOn(seg, V);
    if (on.dist > CORRIDOR_M) continue;
    const { dir } = graph.sample(seg, on.s);
    const way: 1 | -1 = dir.x * tx + dir.z * tz >= 0 ? 1 : -1;
    const isAllowed = seg.oneway === 0 || seg.oneway === way;
    if (isAllowed) {
      drivable = true;
      break;
    }
  }
  return CLASSES.indexOf(drivable ? "road-not-followed" : "against-oneway");
}

function lineAtLocal(line: RouteLine, m: number) {
  const n = line.m.length;
  let i = 0;
  while (i < n - 2 && line.m[i + 1] < m) i++;
  const span = line.m[i + 1] - line.m[i];
  const t = span > 0 ? Math.min(1, Math.max(0, (m - line.m[i]) / span)) : 0;
  const ex = line.x[i + 1] - line.x[i];
  const ez = line.z[i + 1] - line.z[i];
  const len = Math.hypot(ex, ez) || 1;
  return { x: line.x[i] + ex * t, z: line.z[i] + ez * t, tx: ex / len, tz: ez / len };
}

function latLonAt(p: PatternState, m: number): [number, number] {
  let acc = 0;
  for (let i = 1; i < p.points.length; i++) {
    const d = haversineM(p.points[i - 1], p.points[i]);
    if (acc + d >= m) {
      const t = d > 0 ? (m - acc) / d : 0;
      return [
        p.points[i - 1][0] + (p.points[i][0] - p.points[i - 1][0]) * t,
        p.points[i - 1][1] + (p.points[i][1] - p.points[i - 1][1]) * t,
      ];
    }
    acc += d;
  }
  return p.points[p.points.length - 1];
}

/** Walks one pattern through the bins [lo, hi) of a window, as a pilot would drive it. */
function walk(graph: RoadGraph, line: RouteLine, p: PatternState, lo: number, hi: number): void {
  const driven: Driven[] = [];
  const bridges: Array<[number, number]> = [];
  let m = Math.max(0, lo - LEAD_M);
  while (m < hi) {
    let t0 = performance.now();
    const att = attach(graph, line, m);
    timing.attach.push(performance.now() - t0);
    counts.attaches++;
    if (!att) {
      counts.attachFailed++;
      m += RETRY_M;
      continue;
    }
    driven.push({ seg: att.seg, dir: att.dir, fromS: att.s, m0: att.m, m1: att.endM });
    let cur: { seg: Segment; dir: 1 | -1; endM: number } = att;
    let lastProgress = cur.endM;
    let still = 0;
    let ended = false;
    while (cur.endM < hi) {
      const endNode = cur.dir === 1 ? cur.seg.to : cur.seg.from;
      const options = trafficOptions(graph, cur, endNode);
      t0 = performance.now();
      const choice = chooseExit(graph, line, cur.endM, endNode, options, cur);
      const took = performance.now() - t0;
      if (choice.kind === "end") {
        timing.end.push(took);
        counts.ends[choice.reason]++;
        if (choice.reason === "lost") lostAt.push(placeOf(p, cur.endM));
        ended = true;
        break;
      }
      (choice.bridged ? timing.bridged : timing.exit).push(took);
      counts.exits++;
      if (choice.bridged) {
        counts.bridges++;
        counts.bridgedM += choice.landM - cur.endM;
        bridgeJumps.push(choice.landM - cur.endM);
        bridges.push([cur.endM, choice.landM]);
      }
      const first = choice.steps[0];
      const isOffered = options.some((seg) => seg === first.seg);
      if (!isOffered && !choice.bridged) counts.outsideOptions++;
      const isUTurn = first.seg === cur.seg;
      if (isUTurn) {
        counts.uTurns++;
        uTurnAt.push(placeOf(p, cur.endM));
      }
      let node = endNode;
      let m0 = cur.endM;
      for (const step of choice.steps) {
        const start = step.dir === 1 ? step.seg.from : step.seg.to;
        const isAllowed = step.seg.oneway === 0 || step.seg.oneway === step.dir;
        const isBroken = start !== node || !isAllowed;
        if (isBroken) counts.brokenSteps++;
        driven.push({ seg: step.seg, dir: step.dir, fromS: 0, m0, m1: step.endM });
        node = step.dir === 1 ? step.seg.to : step.seg.from;
        m0 = step.endM;
      }
      cur = choice.steps[choice.steps.length - 1];
      // A route that turns round without going on along the shape (a loop the shape never makes).
      const isProgress = cur.endM > lastProgress + 1;
      still = isProgress ? 0 : still + 1;
      lastProgress = Math.max(lastProgress, cur.endM);
      const isStalled = still > 20 || driven.length > 4000;
      if (isStalled) {
        counts.stalls++;
        stallAt.push(placeOf(p, cur.endM));
        ended = true;
        break;
      }
    }
    if (!ended) {
      walkOut(graph, line, p, cur);
      break;
    }
    m = Math.max(m, cur.endM) + RETRY_M;
  }
  verify(graph, line, p, lo, hi, driven, bridges);
}

/**
 * From the end of a window's walk on, out of the window: the walk goes on (no new attach) until the
 * route ends, and how it ends is counted (outward). Out here the graph's edge is near: an end there
 * must say "edge", not "lost" (the outline counts streets only). Not timed, not counted as matched.
 */
function walkOut(
  graph: RoadGraph,
  line: RouteLine,
  p: PatternState,
  from: { seg: Segment; dir: 1 | -1; endM: number },
): void {
  let cur = from;
  let lastProgress = cur.endM;
  let still = 0;
  for (let k = 0; k < 2000; k++) {
    const endNode = cur.dir === 1 ? cur.seg.to : cur.seg.from;
    const choice = chooseExit(graph, line, cur.endM, endNode, trafficOptions(graph, cur, endNode), cur);
    if (choice.kind === "end") {
      outward[choice.reason]++;
      const isLost = choice.reason === "lost";
      const isNearEdge = isLost && nearBoxSide(cur, endNode, 100);
      if (isNearEdge) {
        outward.lostNearEdge++;
        lostNearEdgeAt.push(placeOf(p, cur.endM));
      }
      return;
    }
    cur = choice.steps[choice.steps.length - 1];
    const isProgress = cur.endM > lastProgress + 1;
    still = isProgress ? 0 : still + 1;
    lastProgress = Math.max(lastProgress, cur.endM);
    if (still > 20) break;
  }
  outward.stalled++;
}

// ---------- the windows ----------

const windowKeys = [...tilesUsed.keys()]
  .map((k) => k.split("-").map(Number) as [number, number])
  .toSorted((a, b) => a[1] - b[1] || a[0] - b[0])
  .filter((_, i) => i % every === 0);
const measuredKeys = new Set(windowKeys.map(([x, y]) => `${x}-${y}`));
let row = -Infinity;
for (const [cx, cy] of windowKeys) {
  // Rows above the one before are no longer needed.
  if (cy !== row) {
    for (const key of tileCache.keys()) if (Number(key.split("-")[1]) < cy - 1) tileCache.delete(key);
    row = cy;
  }
  const key = `${cx}-${cy}`;
  const users = [...tilesUsed.get(key)!];
  const inWards = tileInWards(cx, cy);
  if (!inWards) {
    counts.windowsOutsideWards++;
    for (const i of users) markBins(patterns[i], key, 4);
    continue;
  }
  const ofTiles: RoadLine[] = [];
  const elevatedLonLat: number[][] = [];
  let isMissing = false;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const roads = await roadsOf(cx + dx, cy + dy);
      if (roads === null) {
        isMissing = true;
        continue;
      }
      ofTiles.push(...roads.lines);
      elevatedLonLat.push(...roads.elevated);
    }
  if (isMissing) {
    counts.windowsUnmeasured++;
    for (const i of users) markBins(patterns[i], key, 3);
    continue;
  }
  const streets = stitchTileSeams(ofTiles);
  counts.windows++;
  const lon = tileXToLon(cx + 0.5, ROAD_TILE_ZOOM);
  const lat = tileYToLat(cy + 0.5, ROAD_TILE_ZOOM);
  const near = xwFiles.chunks.filter((c) => {
    for (let i = 0; i < c.st.length; i += STATION_STRIDE)
      if (haversine(lon, lat, c.st[i + ST.lon], c.st[i + ST.lat]) <= GRAPH_RADIUS_M) return true;
    return false;
  });
  const frame = new LocalFrame(lat, lon, 0);
  const { graph } = gameStreetGraph(
    streets,
    expresswayRoadInput(near, xwRuns, (_la, _lo, h) => h),
    frame,
    await regulationsAround(cx, cy),
  );
  const isClocked = clockMinutes !== null;
  const onewayBefore = graph.segments.map((s) => s.oneway);
  if (isClocked) graph.setClock(gameClock(2026, 12, 2, clockMinutes));
  // How many roads the clock turned (one-way on or off) and closed, to show the clock bit at all.
  counts.clockTurnedOneway += graph.segments.filter((s, i) => s.oneway !== onewayBefore[i]).length;
  counts.clockClosed += graph.segments.filter((s) => s.closed).length;
  streetBox = streetBoxOf(graph);
  const elevated = elevatedLonLat.map((coords) => {
    const pts: Array<{ x: number; z: number }> = [];
    for (let k = 0; k + 1 < coords.length; k += 2) {
      frame.toLocal(coords[k + 1], coords[k], 0, V);
      pts.push({ x: V.x, z: V.z });
    }
    return pts;
  });
  for (const i of users) {
    const p = patterns[i];
    const line = routeLine(p.points, frame);
    for (const [b0, b1] of runsOf(p, key)) {
      walk(graph, line, p, b0 * BIN_M, Math.min(p.length, (b1 + 1) * BIN_M));
      for (let b = b0; b <= b1; b++) if (p.state[b] === 0) p.cls[b] = classify(graph, elevated, line, p, b);
    }
  }
  if (counts.windows % 200 === 0)
    process.stderr.write(
      `${counts.windows} windows, ${Math.round((performance.now() - started) / 1000)} s\n`,
    );
}

function markBins(p: PatternState, key: string, state: Bin): void {
  for (let b = 0; b < p.binTile.length; b++) if (p.binTile[b] === key) p.state[b] = state;
}

/** The runs [b0, b1] of a pattern's bins in a tile. */
function runsOf(p: PatternState, key: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let b = 0; b < p.binTile.length; b++) {
    if (p.binTile[b] !== key) continue;
    const isContinuing = out.length > 0 && out[out.length - 1][1] === b - 1;
    if (isContinuing) out[out.length - 1][1] = b;
    else out.push([b, b]);
  }
  return out;
}

// ---------- the numbers ----------

let measured = 0;
let matched = 0;
let bridged = 0;
let unmeasured = 0;
let outsideWards = 0;
const byClass = Object.fromEntries(CLASSES.map((c) => [c, 0])) as Record<(typeof CLASSES)[number], number>;
type Stretch = {
  pattern: string;
  fromM: number;
  toM: number;
  lengthM: number;
  cls: string;
  lat: number;
  lon: number;
};
const stretches: Stretch[] = [];
const perPattern: Array<{ id: string; measuredM: number; coveredShare: number }> = [];
for (const p of patterns) {
  let pm = 0;
  let pc = 0;
  let run: { b0: number; cls: number } | null = null;
  const flush = (b: number) => {
    if (!run) return;
    const fromM = run.b0 * BIN_M;
    const toM = b * BIN_M;
    const [lat, lon] = latLonAt(p, (fromM + toM) / 2);
    stretches.push({
      pattern: p.id,
      fromM,
      toM,
      lengthM: toM - fromM,
      cls: CLASSES[run.cls] ?? "unwalked",
      lat: Math.round(lat * 1e6) / 1e6,
      lon: Math.round(lon * 1e6) / 1e6,
    });
    run = null;
  };
  for (let b = 0; b < p.state.length; b++) {
    const isMeasured = measuredKeys.has(p.binTile[b]);
    const st = p.state[b];
    if (!isMeasured || st >= 3) {
      if (st === 3) unmeasured += BIN_M;
      if (st === 4) outsideWards += BIN_M;
      flush(b);
      continue;
    }
    measured += BIN_M;
    pm += BIN_M;
    if (st === 1) matched += BIN_M;
    if (st === 2) bridged += BIN_M;
    if (st !== 0) {
      pc += BIN_M;
      flush(b);
      continue;
    }
    const cls = p.cls[b];
    const name = CLASSES[cls];
    if (name) byClass[name] += BIN_M;
    const isSame = run !== null && run.cls === cls;
    if (!isSame) {
      flush(b);
      run = { b0: b, cls };
    }
  }
  flush(p.state.length);
  if (pm > 0) perPattern.push({ id: p.id, measuredM: pm, coveredShare: round3(pc / pm) });
}

const watched = WATCH.map((w) => {
  const pattern = network.patterns.find((p) => p.id === w.pattern);
  const p = patterns.find((q) => q.id === w.pattern);
  if (!pattern || !p) return { ...w, found: false };
  const poleIds = pattern.stops.map((s) => network.poles[s][0]);
  const k = poleIds.findIndex((id, i) => id === w.from && poleIds[i + 1] === w.to);
  const fromM = pattern.stopM[k];
  const toM = pattern.stopM[k + 1];
  let total = 0;
  let covered = 0;
  for (let b = Math.floor(fromM / BIN_M); b * BIN_M < toM && b < p.state.length; b++) {
    if (p.state[b] >= 3) continue;
    total++;
    if (p.state[b] === 1 || p.state[b] === 2) covered++;
  }
  const own = stretches.filter((s) => s.pattern === w.pattern && s.toM > fromM && s.fromM < toM);
  return {
    ...w,
    found: true,
    fromM: Math.round(fromM),
    toM: Math.round(toM),
    measuredM: total * BIN_M,
    coveredShare: total > 0 ? round3(covered / total) : null,
    patternShare: perPattern.find((q) => q.id === w.pattern)?.coveredShare ?? null,
    stretches: own,
  };
});

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function stats(list: number[]) {
  const s = list.toSorted((a, b) => a - b);
  const at = (q: number) =>
    s.length === 0 ? 0 : Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))] * 1000);
  const mean = s.length === 0 ? 0 : Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 1000);
  return { calls: s.length, meanUs: mean, p50Us: at(0.5), p95Us: at(0.95), p99Us: at(0.99), maxUs: at(1) };
}

const covered = matched + bridged;
const share = measured > 0 ? covered / measured : 0;
// Nothing measured (an empty or missing tile cache) is no verdict at all, not a "stop".
const isUnmeasured = measured === 0;
const verdict = isUnmeasured
  ? "unmeasured"
  : share >= 0.95
    ? "pass"
    : share >= 0.8
      ? "pass-with-gaps"
      : "stop";
const longest = stretches.toSorted((a, b) => b.lengthM - a.lengthM);
const result = {
  measuredM: measured,
  matchedM: matched,
  bridgedM: bridged,
  unmeasuredM: unmeasured,
  outsideWardsM: outsideWards,
  coveredShare: round3(share),
  matchedShare: round3(measured > 0 ? matched / measured : 0),
  verdict,
  byClass,
  clock: clockFlag,
  counts,
  outward,
  cost: {
    attach: stats(timing.attach),
    exit: stats(timing.exit),
    bridged: stats(timing.bridged),
    end: stats(timing.end),
  },
  watched,
  worstPatterns: perPattern.toSorted((a, b) => a.coveredShare - b.coveredShare).slice(0, 40),
  longestStretches: longest.slice(0, 200),
  longestByClass: Object.fromEntries(
    CLASSES.map((c) => [c, longest.filter((s) => s.cls === c).slice(0, 30)]),
  ),
  bridgeJumpM: {
    count: bridgeJumps.length,
    p50: Math.round(quantile(bridgeJumps, 0.5)),
    p95: Math.round(quantile(bridgeJumps, 0.95)),
    max: Math.round(quantile(bridgeJumps, 1)),
    over200: bridgeJumps.filter((j) => j > 200).length,
    over400: bridgeJumps.filter((j) => j > 400).length,
  },
  stretchLengths: {
    count: stretches.length,
    over100: stretches.filter((s) => s.lengthM > 100).length,
    over500: stretches.filter((s) => s.lengthM > 500).length,
  },
  lost: lostAt,
  uTurns: uTurnAt.slice(0, 300),
  stalls: stallAt.slice(0, 300),
  lostNearEdge: lostNearEdgeAt,
  seconds: Math.round((performance.now() - started) / 1000),
};
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, `${JSON.stringify(result, null, 1)}\n`);
log("toei_bus_route_matched", {
  patterns: patterns.length,
  clock: clockFlag,
  outwardEnds: outward,
  windows: counts.windows,
  windowsUnmeasured: counts.windowsUnmeasured,
  measuredM: measured,
  matchedM: matched,
  bridgedM: bridged,
  coveredShare: result.coveredShare,
  matchedShare: result.matchedShare,
  verdict,
  byClassM: byClass,
  lost: counts.ends.lost,
  bridges: counts.bridges,
  exitP50Us: result.cost.exit.p50Us,
  exitP99Us: result.cost.exit.p99Us,
  out: outFile,
  seconds: result.seconds,
});

function quantile(list: number[], q: number): number {
  const s = list.toSorted((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

// A failing verdict, or a walk that broke the graph's rules or went round for ever, fails the recipe.
const isFailed =
  verdict === "stop" || isUnmeasured || counts.brokenSteps > 0 || counts.stalls > 0 || outward.stalled > 0;
if (isFailed) process.exitCode = 1;
