// The 都営バス data the game's buses will run on (knowledge/toei-bus-gtfs.md), derived from the GTFS feed
// into public/data/toei-bus/{meta,network,timetable}.json (schemas: src/transit/data.ts).
//
// 1. Read ToeiBus-GTFS.zip (ODPT's public API, 東京都交通局・公共交通オープンデータ協議会, CC BY 4.0) from
//    .cache/gtfs, downloading it once; GTFS_ZIP=<zip> reads a copy of your own (the same zip as
//    scripts/bus-hours.ts, scripts/gtfs.ts). Its SHA-256 goes into meta.json; feed_info.txt must name
//    東京都交通局 as the publisher.
// 2. Drop the trips without a shape, then the shapes with not one point inside the 23 wards
//    (public/data/areas.json) and their trips.
// 3. A pattern is one shape with one sequence of poles. Nearly every shape has one; the few with two
//    (trips that skip a pole, or end at another pole of the stop) give the most-run sequence the
//    shape_id as its id and the others "<shape_id>~2". Each pattern keeps its shape_id, which
//    trip_ids and ODPT's odpt:BusroutePattern spell. A profile is a pattern with the minutes between
//    its stops; each trip is its profile and the minute it leaves the first stop.
// 4. The line's length is haversine; each stop is projected onto the line no earlier than the stop
//    before it (placeStops: the least cost over the candidates, distance from the line plus gaps that
//    stray from the straight-line distance between poles, so a pole passed twice gets the right pass).
//    Stretches too fast for the timetable are logged (toei_bus_too_fast).
//
// Run: pnpm exec tsx scripts/toei-bus.ts   (just make-toei-bus-data)
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { Source } from "../src/data/schema.ts";
import { AreaIndex, type AreaFile } from "../src/geo/areas.ts";
import { log, warn } from "../src/log.ts";
import {
  TOEI_BUS_DIR,
  ToeiBusMetaSchema,
  ToeiBusNetworkSchema,
  ToeiBusTimetableSchema,
  toeiBusProblems,
  tripClock,
  type Pattern,
  type Pole,
  type ToeiBusMeta,
  type ToeiBusNetwork,
  type ToeiBusTimetable,
} from "../src/transit/data.ts";
import { gtfsTable, minutesOf, readToeiBusGtfs, type GtfsRow } from "./gtfs.ts";
import { unzip } from "./shapefile.ts";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "public", TOEI_BUS_DIR);

/**
 * The credit as the CKAN dataset page gives it (title, provider name, licence; read 2026-12-04).
 * credits.ts and knowledge/licensing-decisions.md give the wording on screen.
 */
export const TOEI_BUS_SOURCE: Source = {
  id: "odpt-toei-bus-gtfs",
  title: "東京都交通局 バス関連情報",
  publisher: "東京都交通局・公共交通オープンデータ協議会",
  url: "https://ckan.odpt.org/dataset/b_bus_gtfs_jp-toei",
  license: "CC BY 4.0",
};
/** feed_info.txt feed_publisher_name of the feed this script was written for. */
const PUBLISHER = "東京都交通局";

/** A stop farther than this from its pattern's line is logged (toei_bus_stop_far); p99 is ~22 m. */
export const STOP_FAR_M = 50;
/** Stretches of the line within this of a stop are its candidate places. */
const CANDIDATE_M = 150;
/**
 * The along-line gap between two stops may run to DETOUR_RATIO × their straight-line distance +
 * DETOUR_SLACK_M (streets are not straight; a stop's projection may be off by ~20 m) before it costs
 * anything; beyond that it costs LONG_WEIGHT metres of distance from the line per e-fold. A gap
 * shorter than the straight-line distance by more than SHORT_SLACK_M is impossible and costs
 * SHORT_WEIGHT per metre.
 *
 * Why the logarithm: where the line itself runs long between two stops (04001-3 goes back along its
 * outbound street for 3.9 km between poles 355 m apart), a cost per metre is the same wherever the
 * excess lands, so it moved a stop off its right pass to share the excess with its neighbour. The
 * logarithm makes one long gap cheaper than two stretched ones.
 */
const DETOUR_RATIO = 1.5;
const DETOUR_SLACK_M = 200;
/**
 * The timetable widens the free allowance to (minutes + 1) × 60 s at TIME_MPS (22 km/h; the scheduled
 * speed's p90 is 15 km/h), so a gap that the minutes explain costs nothing.
 */
const TIME_MPS = 6;
const LONG_WEIGHT = 50;
const SHORT_SLACK_M = 60;
const SHORT_WEIGHT = 0.2;
/**
 * And a light pull towards gaps in proportion to the minutes: TIME_FIT_WEIGHT metres per e-fold
 * between the gap and (minutes + 0.5) × 60 s at the scheduled speed's median (3.4 m/s, 12.3 km/h).
 * Light, so it only breaks near-ties. Why: 16401-2 runs a 550 m spur at pole 1125-02, with 2 minutes
 * before the pole and 5 after; both sides of the spur are 5 m from the pole, and only the minutes
 * say the spur comes after the stop.
 */
const TIME_FIT_WEIGHT = 5;
const SCHEDULED_MPS = 3.4;
/**
 * A stretch whose distance needs more than this over its scheduled minutes + 1 (the most a minute
 * timetable allows) is logged (toei_bus_too_fast). 波01 really covers 2,867 m in 2 minutes through the
 * tunnel (57 km/h by this measure); a misplaced stop gives 70 km/h or more.
 */
export const TOO_FAST_KMH = 65;

const EARTH_M = 6_371_008.8;
const RAD = Math.PI / 180;

export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * RAD;
  const dLon = (lon2 - lon1) * RAD;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Cumulative haversine distance (m) at each point of a [lat, lon] line. */
export function cumulativeM(line: ReadonlyArray<readonly [number, number]>): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) {
    out.push(out[i - 1] + haversineM(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]));
  }
  return out;
}

type Placed = { m: number; distM: number };

/**
 * What a gap along the line of `gapM` costs between two stops `straightM` apart and `minutes` apart in
 * the timetable, or with no timetable when `minutes` is undefined (see DETOUR_RATIO, TIME_MPS,
 * TIME_FIT_WEIGHT).
 */
export function gapCost(gapM: number, straightM: number, minutes?: number): number {
  const hasMinutes = minutes !== undefined;
  const byStreetM = DETOUR_RATIO * straightM + DETOUR_SLACK_M;
  const allowedM = hasMinutes ? Math.max(byStreetM, (minutes + 1) * 60 * TIME_MPS) : byStreetM;
  const longRatio = gapM / allowedM;
  const shortBy = straightM - SHORT_SLACK_M - gapM;
  const fitM = hasMinutes ? (minutes + 0.5) * 60 * SCHEDULED_MPS : 0;
  const fit = hasMinutes ? TIME_FIT_WEIGHT * Math.abs(Math.log((gapM + 50) / (fitM + 50))) : 0;
  return LONG_WEIGHT * Math.max(0, Math.log(longRatio)) + SHORT_WEIGHT * Math.max(0, shortBy) + fit;
}

/**
 * Each stop's distance along the line, never decreasing. Candidates per stop are the local nearest
 * points of the line within CANDIDATE_M (and the nearest point overall). The chosen ones have the least
 * cost among the non-decreasing choices: each stop's distance from the line, plus gapCost for each gap
 * that strays from the straight-line distance between the two poles. Planar metres around the line's
 * first point for the projection, haversine for the distance along.
 *
 * Why not the nearest point ahead of the previous stop: a loop that passes a pole twice would
 * take the later pass for the first call and squeeze every stop after it to the end.
 * Why not the distance from the line alone: a line that goes out and comes back along the same street
 * passes a pole twice at the same distance (04001-3's 2364-01, 10.5 m at 4,695 and 5,268 m), and the
 * tie went to the far pass, leaving 3,894 m for 2 minutes after it.
 */
export function placeStops(
  line: ReadonlyArray<readonly [number, number]>,
  stops: ReadonlyArray<readonly [number, number]>,
  /** Minutes from each stop to the next (the pattern's most-run profile); none when unknown. */
  minutes: readonly number[] = [],
): Placed[] {
  const cum = cumulativeM(line);
  const lat0 = line[0][0];
  const ky = EARTH_M * RAD;
  const kx = ky * Math.cos(lat0 * RAD);
  const xy = line.map(([lat, lon]) => [(lon - line[0][1]) * kx, (lat - lat0) * ky] as const);
  const pointAt = (m: number): readonly [number, number] => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < m) i++;
    const span = cum[i] - cum[i - 1];
    const t = span > 0 ? Math.min(1, Math.max(0, (m - cum[i - 1]) / span)) : 0;
    return [xy[i - 1][0] + (xy[i][0] - xy[i - 1][0]) * t, xy[i - 1][1] + (xy[i][1] - xy[i - 1][1]) * t];
  };

  const candidatesOf = (lat: number, lon: number): Placed[] => {
    const px = (lon - line[0][1]) * kx;
    const py = (lat - lat0) * ky;
    const segments: Placed[] = [];
    for (let i = 1; i < xy.length; i++) {
      const [ax, ay] = xy[i - 1];
      const dx = xy[i][0] - ax;
      const dy = xy[i][1] - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const distM = Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
      segments.push({ m: cum[i - 1] + (cum[i] - cum[i - 1]) * t, distM });
    }
    // Every local minimum of the distance within CANDIDATE_M, so a small loop that passes the pole
    // twice inside one stretch keeps both passes.
    const out: Placed[] = [];
    let best: Placed | null = null;
    segments.forEach((s, i) => {
      const isBest = !best || s.distM < best.distM;
      if (isBest) best = s;
      const isNear = s.distM <= CANDIDATE_M;
      const isBelowPrev = i === 0 || s.distM <= segments[i - 1].distM;
      const isBelowNext = i === segments.length - 1 || s.distM < segments[i + 1].distM;
      const isLocalMin = isNear && isBelowPrev && isBelowNext;
      if (isLocalMin) out.push(s);
    });
    const nearest = best as Placed | null;
    const lacksNearest = nearest !== null && !out.some((c) => c.m === nearest.m);
    if (lacksNearest) out.push(nearest);
    return out;
  };

  type Node = Placed & { cost: number; from: number };
  const cheapest = (nodes: readonly Node[]) =>
    nodes.reduce((at, node, j) => (node.cost < nodes[at].cost ? j : at), 0);
  const layers: Node[][] = [];
  stops.forEach(([lat, lon], k) => {
    const candidates = candidatesOf(lat, lon);
    const isFirst = k === 0;
    if (isFirst) {
      layers.push(candidates.map((c) => ({ ...c, cost: c.distM, from: -1 })));
      return;
    }
    const prev = layers[k - 1];
    const straightM = haversineM(stops[k - 1][0], stops[k - 1][1], lat, lon);
    const minutesBefore = minutes[k - 1] as number | undefined;
    const bestBefore = (m: number) => {
      let from = -1;
      let cost = Infinity;
      for (let j = 0; j < prev.length; j++) {
        const isBehind = prev[j].m <= m + 1e-9;
        if (!isBehind) continue;
        const c = prev[j].cost + gapCost(m - prev[j].m, straightM, minutesBefore);
        const isCheaper = c < cost;
        if (isCheaper) {
          from = j;
          cost = c;
        }
      }
      return { from, cost };
    };
    let layer: Node[] = candidates.flatMap((c) => {
      const { from, cost } = bestBefore(c.m);
      const isReachable = from >= 0;
      return isReachable ? [{ ...c, cost: cost + c.distM, from }] : [];
    });
    const isStuck = layer.length === 0;
    if (isStuck) {
      // Every place of this stop lies behind every place of the one before: hold at the cheapest.
      const from = cheapest(prev);
      const [x, y] = pointAt(prev[from].m);
      const distM = Math.hypot((lon - line[0][1]) * kx - x, (lat - lat0) * ky - y);
      layer = [
        {
          m: prev[from].m,
          distM,
          cost: prev[from].cost + gapCost(0, straightM, minutesBefore) + distM,
          from,
        },
      ];
    }
    layers.push(layer);
  });

  const placed: Placed[] = Array.from({ length: stops.length });
  let at = cheapest(layers[layers.length - 1]);
  for (let k = layers.length - 1; k >= 0; k--) {
    const node = layers[k][at];
    placed[k] = { m: node.m, distM: node.distM };
    at = node.from;
  }
  return placed;
}

export type GtfsTables = {
  feedInfo: GtfsRow[];
  calendar: GtfsRow[];
  calendarDates: GtfsRow[];
  routes: GtfsRow[];
  trips: GtfsRow[];
  stops: GtfsRow[];
  shapes: GtfsRow[];
  stopTimes: GtfsRow[];
};

export function readTables(files: Map<string, Buffer>): GtfsTables {
  return {
    feedInfo: gtfsTable(files, "feed_info.txt"),
    calendar: gtfsTable(files, "calendar.txt"),
    calendarDates: gtfsTable(files, "calendar_dates.txt"),
    routes: gtfsTable(files, "routes.txt"),
    trips: gtfsTable(files, "trips.txt"),
    stops: gtfsTable(files, "stops.txt"),
    shapes: gtfsTable(files, "shapes.txt"),
    stopTimes: gtfsTable(files, "stop_times.txt"),
  };
}

export type StopFar = { patternId: string; stopId: string; stopIndex: number; distM: number };

export type BuildCounts = {
  trips: number;
  tripsWithoutShape: number;
  shapes: number;
  shapesOutside: number;
  tripsOutside: number;
  stopTimes: number;
};

export type Built = {
  network: ToeiBusNetwork;
  timetable: ToeiBusTimetable;
  counts: BuildCounts;
  /** Every stop's distance from its line (m), for the knowledge doc's spread. */
  stopDistM: number[];
  far: StopFar[];
  tooFast: TooFast[];
};

const round1 = (v: number) => Math.round(v * 10) / 10;
const micro = (deg: number) => Math.round(deg * 1e6);
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Mon..Sun columns of calendar.txt → the bit of Date#getDay() (Sunday 0). */
const DAY_BITS: Array<[string, number]> = [
  ["sunday", 0],
  ["monday", 1],
  ["tuesday", 2],
  ["wednesday", 3],
  ["thursday", 4],
  ["friday", 5],
  ["saturday", 6],
];

/**
 * The network and the timetable from the GTFS tables. `inWards(lat, lon)` says whether a point is in
 * the 23 wards. Throws when the feed breaks an assumption the data relies on (a shape whose trips run
 * on different routes, a trip_id that is not shape-service-HHMM, a stop time missing or going back).
 */
export function buildToeiBus(tables: GtfsTables, inWards: (lat: number, lon: number) => boolean): Built {
  const shapePoints = new Map<string, Array<[number, number, number]>>();
  for (const r of tables.shapes) {
    const list = shapePoints.get(r.shape_id) ?? [];
    list.push([Number(r.shape_pt_sequence), Number(r.shape_pt_lat), Number(r.shape_pt_lon)]);
    shapePoints.set(r.shape_id, list);
  }
  const lines = new Map<string, Array<[number, number]>>();
  for (const [id, list] of shapePoints) {
    list.sort((a, b) => a[0] - b[0]);
    lines.set(
      id,
      list.map(([, lat, lon]) => [lat, lon]),
    );
  }
  const outside = new Set(
    [...lines].flatMap(([id, line]) => (line.some(([la, lo]) => inWards(la, lo)) ? [] : [id])),
  );

  const counts: BuildCounts = {
    trips: tables.trips.length,
    tripsWithoutShape: 0,
    shapes: lines.size,
    shapesOutside: outside.size,
    tripsOutside: 0,
    stopTimes: tables.stopTimes.length,
  };
  const kept = new Map<string, GtfsRow>();
  for (const t of tables.trips) {
    const hasShape = t.shape_id !== "" && lines.has(t.shape_id);
    if (!hasShape) {
      counts.tripsWithoutShape++;
      continue;
    }
    const isOutside = outside.has(t.shape_id);
    if (isOutside) {
      counts.tripsOutside++;
      continue;
    }
    kept.set(t.trip_id, t);
  }

  const calls = new Map<string, Array<[number, number, string]>>();
  for (const r of tables.stopTimes) {
    const isDropped = !kept.has(r.trip_id);
    if (isDropped) continue;
    const time = r.departure_time || r.arrival_time;
    const hasNoTime = !time;
    if (hasNoTime) throw new Error(`${r.trip_id}: stop ${r.stop_sequence} has no time`);
    const list = calls.get(r.trip_id) ?? [];
    list.push([Number(r.stop_sequence), minutesOf(time), r.stop_id]);
    calls.set(r.trip_id, list);
  }

  type Draft = {
    shape: string;
    route: string;
    stops: string[];
    trips: number;
    headsigns: Map<string, number>;
    /** Trips per "minutes between stops" ("1,2,0,…"), to place the stops by the most-run one. */
    deltas: Map<string, number>;
  };
  const drafts = new Map<string, Draft>();
  const routeOfShape = new Map<string, string>();
  type TripDraft = { draft: string; service: string; deltas: number[]; start: number };
  const tripDrafts: TripDraft[] = [];
  for (const [tripId, t] of kept) {
    const list = calls.get(tripId) ?? [];
    const isTooShort = list.length < 2;
    if (isTooShort) throw new Error(`${tripId}: fewer than 2 stop times`);
    list.sort((a, b) => a[0] - b[0]);
    const stops = list.map((c) => c[2]);
    const route = routeOfShape.get(t.shape_id) ?? t.route_id;
    const isOtherRoute = route !== t.route_id;
    if (isOtherRoute) throw new Error(`shape ${t.shape_id}: trip ${tripId} on another route`);
    routeOfShape.set(t.shape_id, route);
    const key = `${t.shape_id}|${stops.join(",")}`;
    const d = drafts.get(key) ?? {
      shape: t.shape_id,
      route,
      stops,
      trips: 0,
      headsigns: new Map(),
      deltas: new Map(),
    };
    drafts.set(key, d);
    d.trips++;
    d.headsigns.set(t.trip_headsign, (d.headsigns.get(t.trip_headsign) ?? 0) + 1);
    const deltas = list.slice(1).map((c, k) => c[1] - list[k][1]);
    const isBackwards = deltas.some((x) => x < 0);
    if (isBackwards) throw new Error(`${tripId}: stop times go back`);
    d.deltas.set(deltas.join(","), (d.deltas.get(deltas.join(",")) ?? 0) + 1);
    const start = list[0][1];
    const spelled = `${t.shape_id}-${t.service_id}-${tripClock(start)}`;
    const isMisspelt = spelled !== tripId;
    if (isMisspelt) throw new Error(`${tripId}: not shape-service-HHMM (${spelled})`);
    tripDrafts.push({ draft: key, service: t.service_id, deltas, start });
  }

  const stopRows = new Map(tables.stops.map((s) => [s.stop_id, s]));
  const poleIds = [...new Set([...drafts.values()].flatMap((d) => d.stops))].toSorted(byText);
  const poleIndex = new Map(poleIds.map((id, i) => [id, i]));
  const poles: Pole[] = poleIds.map((id) => {
    const s = stopRows.get(id);
    const isUnknown = s === undefined;
    if (isUnknown) throw new Error(`stop ${id} is not in stops.txt`);
    return [id, Number(s.stop_lat), Number(s.stop_lon)];
  });

  const routeRows = new Map(tables.routes.map((r) => [r.route_id, r]));
  const routeIds = [...new Set([...drafts.values()].map((d) => d.route))].toSorted(byText);
  const routeIndex = new Map(routeIds.map((id, i) => [id, i]));
  const routes = routeIds.map((id) => {
    const r = routeRows.get(id);
    return r?.route_short_name || r?.route_long_name || id;
  });

  const far: StopFar[] = [];
  const stopDistM: number[] = [];
  // By shape, then the most-run sequence of poles first: that one's id is the shape_id, the rest
  // "<shape_id>~2", "~3" (a few shapes have trips that skip a pole or end at another pole of the stop).
  const keys = [...drafts.keys()].toSorted((a, b) => {
    const da = drafts.get(a)!;
    const db = drafts.get(b)!;
    return byText(da.shape, db.shape) || db.trips - da.trips || byText(a, b);
  });
  const patternIndex = new Map(keys.map((key, i) => [key, i]));
  const rankOf = new Map<string, number>();
  const patterns: Pattern[] = keys.map((key) => {
    const d = drafts.get(key)!;
    const rank = (rankOf.get(d.shape) ?? 0) + 1;
    rankOf.set(d.shape, rank);
    const id = rank === 1 ? d.shape : `${d.shape}~${rank}`;
    const line = lines.get(d.shape)!;
    const mostRun = [...d.deltas].toSorted((a, b) => b[1] - a[1] || byText(a[0], b[0]))[0][0];
    const placed = placeStops(
      line,
      d.stops.map((s) => {
        const p = poles[poleIndex.get(s)!];
        return [p[1], p[2]] as const;
      }),
      mostRun.split(",").map(Number),
    );
    placed.forEach((p, k) => {
      stopDistM.push(p.distM);
      const isFar = p.distM > STOP_FAR_M;
      if (isFar) far.push({ patternId: id, stopId: d.stops[k], stopIndex: k, distM: round1(p.distM) });
    });
    const encoded: number[] = [];
    let lat = 0;
    let lon = 0;
    for (const [la, lo] of line) {
      encoded.push(micro(la) - lat, micro(lo) - lon);
      lat = micro(la);
      lon = micro(lo);
    }
    // The most common headsign: every trip of a shape shares one in the feeds seen so far.
    const headsign = [...d.headsigns].toSorted((a, b) => b[1] - a[1] || byText(a[0], b[0]))[0][0];
    return {
      id,
      shape: d.shape,
      route: routeIndex.get(d.route)!,
      headsign,
      line: encoded,
      stops: d.stops.map((s) => poleIndex.get(s)!),
      // Rounding keeps the order: round() never decreases.
      stopM: placed.map((p) => round1(p.m)),
    };
  });

  // The services that have trips, wherever they are defined: some (01-179) are only in calendar_dates.
  const services = [...new Set(tripDrafts.map((t) => t.service))].toSorted(byText);
  const serviceIndex = new Map(services.map((s, i) => [s, i]));

  const calendar = tables.calendar
    .filter((r) => serviceIndex.has(r.service_id))
    .map((r): [number, number, number, number] => {
      const mask = DAY_BITS.reduce((m, [day, bit]) => {
        const runs = r[day] === "1";
        return runs ? m | (1 << bit) : m;
      }, 0);
      return [serviceIndex.get(r.service_id)!, mask, Number(r.start_date), Number(r.end_date)];
    })
    .toSorted((a, b) => a[0] - b[0] || a[2] - b[2]);

  const exceptionSets = new Map<string, [Set<number>, Set<number>]>();
  for (const r of tables.calendarDates) {
    const service = serviceIndex.get(r.service_id);
    const hasNoTrips = service === undefined;
    if (hasNoTrips) continue;
    const entry = exceptionSets.get(r.date) ?? [new Set<number>(), new Set<number>()];
    const isAdded = r.exception_type === "1";
    entry[isAdded ? 0 : 1].add(service);
    exceptionSets.set(r.date, entry);
  }
  const exceptions: ToeiBusTimetable["exceptions"] = {};
  for (const date of [...exceptionSets.keys()].toSorted(byText)) {
    const [added, removed] = exceptionSets.get(date)!;
    exceptions[date] = [[...added].toSorted((a, b) => a - b), [...removed].toSorted((a, b) => a - b)];
  }

  const profileKeys = new Map<string, [number, number[]]>();
  for (const t of tripDrafts) {
    const pattern = patternIndex.get(t.draft)!;
    profileKeys.set(`${pattern}:${t.deltas.join(",")}`, [pattern, t.deltas]);
  }
  const profiles = [...profileKeys.values()].toSorted((a, b) => {
    const isOtherPattern = a[0] !== b[0];
    if (isOtherPattern) return a[0] - b[0];
    const k = a[1].findIndex((x, i) => x !== b[1][i]);
    return k < 0 ? 0 : a[1][k] - b[1][k];
  });
  const profileIndex = new Map(profiles.map(([p, deltas], i) => [`${p}:${deltas.join(",")}`, i]));
  const perService: Array<Array<[number, number]>> = services.map(() => []);
  const tripsOfProfile = profiles.map(() => 0);
  for (const t of tripDrafts) {
    const profile = profileIndex.get(`${patternIndex.get(t.draft)}:${t.deltas.join(",")}`)!;
    perService[serviceIndex.get(t.service)!].push([profile, t.start]);
    tripsOfProfile[profile]++;
  }
  const trips = perService.map((list) => list.toSorted((a, b) => a[1] - b[1] || a[0] - b[0]).flat());

  return {
    network: { poles, routes, patterns },
    timetable: { services, calendar, exceptions, profiles, trips },
    counts,
    stopDistM,
    far,
    tooFast: tooFastStretches(patterns, poles, profiles, tripsOfProfile),
  };
}

export type TooFast = {
  patternId: string;
  fromStopId: string;
  toStopId: string;
  stopIndex: number;
  gapM: number;
  /** The fewest scheduled minutes for the stretch among the pattern's profiles, in seconds. */
  scheduledS: number;
  /** gapM over (those minutes + 1): the slowest speed the minute timetable allows. */
  speedKmh: number;
  trips: number;
};

/**
 * Stretches between two stops whose stopM gap is too long for the timetable (TOO_FAST_KMH): a stop
 * placed on the wrong pass of the line shows up here. One per pattern and stretch, with the trips of
 * the profiles that are too fast on it.
 */
export function tooFastStretches(
  patterns: readonly Pattern[],
  poles: readonly Pole[],
  profiles: ReadonlyArray<readonly [number, readonly number[]]>,
  tripsOfProfile: readonly number[],
): TooFast[] {
  const found = new Map<string, TooFast>();
  profiles.forEach(([pattern, deltas], i) => {
    const p = patterns[pattern];
    deltas.forEach((minutes, k) => {
      const gapM = p.stopM[k + 1] - p.stopM[k];
      const speedKmh = (gapM / ((minutes + 1) * 60)) * 3.6;
      const isTooFast = speedKmh > TOO_FAST_KMH;
      if (!isTooFast) return;
      const key = `${pattern}:${k}`;
      const seen = found.get(key);
      const isFaster = !seen || speedKmh > seen.speedKmh;
      const entry: TooFast = isFaster
        ? {
            patternId: p.id,
            fromStopId: poles[p.stops[k]][0],
            toStopId: poles[p.stops[k + 1]][0],
            stopIndex: k,
            gapM: round1(gapM),
            scheduledS: minutes * 60,
            speedKmh: round1(speedKmh),
            trips: seen?.trips ?? 0,
          }
        : seen;
      entry.trips += tripsOfProfile[i];
      found.set(key, entry);
    });
  });
  return [...found.values()];
}

/** meta.json for a feed: its version, dates and SHA-256. */
export function metaOf(tables: GtfsTables, sha256: string, generatedAt: string): ToeiBusMeta {
  const info = tables.feedInfo.at(0);
  const hasNoInfo = info === undefined;
  if (hasNoInfo) throw new Error("no row in feed_info.txt");
  const isOtherPublisher = info.feed_publisher_name !== PUBLISHER;
  if (isOtherPublisher)
    throw new Error(`feed_info publisher is ${info.feed_publisher_name}, not ${PUBLISHER}`);
  return {
    generatedAt,
    feedVersion: info.feed_version,
    feedStart: Number(info.feed_start_date),
    feedEnd: Number(info.feed_end_date),
    sha256,
    source: TOEI_BUS_SOURCE,
  };
}

async function main(): Promise<void> {
  const zip = await readToeiBusGtfs();
  const sha256 = createHash("sha256").update(zip).digest("hex");
  const tables = readTables(unzip(zip));
  const meta = ToeiBusMetaSchema.parse(metaOf(tables, sha256, new Date().toISOString()));
  const areas = new AreaIndex(
    JSON.parse(readFileSync(join(ROOT, "public", "data", "areas.json"), "utf8")) as AreaFile,
  );
  const built = buildToeiBus(tables, (lat, lon) => areas.lookup(lat, lon) !== null);
  log("toei_bus_gtfs_read", { feedVersion: meta.feedVersion, sha256, ...built.counts });
  for (const f of built.far) warn("toei_bus_stop_far", f);
  for (const f of built.tooFast) warn("toei_bus_too_fast", f);

  const network = ToeiBusNetworkSchema.parse(built.network);
  const timetable = ToeiBusTimetableSchema.parse(built.timetable);
  const problems = toeiBusProblems(network, timetable);
  const isInconsistent = problems.length > 0;
  if (isInconsistent) throw new Error(`inconsistent data:\n${problems.slice(0, 20).join("\n")}`);

  await mkdir(OUT, { recursive: true });
  const bytes: Record<string, number> = {};
  const gzipBytes: Record<string, number> = {};
  for (const [name, value] of [
    ["meta.json", meta],
    ["network.json", network],
    ["timetable.json", timetable],
  ] as const) {
    const text = JSON.stringify(value);
    await writeFile(join(OUT, name), text);
    const written = await readFile(join(OUT, name));
    bytes[name] = written.length;
    gzipBytes[name] = gzipSync(written, { level: 9 }).length;
  }
  log("toei_bus_data_written", {
    feedVersion: meta.feedVersion,
    patterns: network.patterns.length,
    profiles: timetable.profiles.length,
    trips: timetable.trips.reduce((n, list) => n + list.length / 2, 0),
    poles: network.poles.length,
    routes: network.routes.length,
    services: timetable.services.length,
    stopsFar: built.far.length,
    stretchesTooFast: built.tooFast.length,
    bytes,
    gzipBytes,
  });
}

// Only when run as a script: the tests import the builders above with a small feed of their own.
const isEntry = !!process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename;
if (isEntry) await main();
