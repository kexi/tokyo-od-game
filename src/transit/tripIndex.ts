import {
  cumulativeM,
  decodeLine,
  haversineM,
  tripId,
  type ToeiBusNetwork,
  type ToeiBusTimetable,
} from "./data";
import { stopSeconds, tooFastStretches } from "./schedule";

/**
 * The bundled 都営バス data laid out for the ledger (ledger.ts) and the live join (live.ts): each
 * pattern's line decoded with its distances, each profile's stop times and too-fast stretches, the
 * trips by trip_id and the patterns by shape. Built once when the data is loaded (about 60,000 trips,
 * 34,000 line points, 8,400 profiles).
 */

export type IndexedPattern = {
  /** network.patterns[i].id. */
  id: string;
  shape: string;
  /** The HUD's line for a bus of the pattern: the route's name and the headsign. */
  note: string;
  stops: readonly number[];
  stopM: readonly number[];
  /** The decoded line, [lat, lon] in degrees, and each point's distance along it (m). */
  points: ReadonlyArray<readonly [number, number]>;
  pointM: readonly number[];
  /** The profile most trips of the pattern run (the live join's guess when only the pattern is known). */
  modalProfile: number;
};

export type IndexedProfile = {
  pattern: number;
  /** Each stop's time after the first stop (s, schedule.ts stopSeconds). */
  seconds: readonly number[];
  /** seconds' last value: the trip's length (s). */
  endS: number;
  tooFast: readonly boolean[];
};

export type IndexedTrip = { service: number; profile: number; startMin: number };

export type TripIndex = {
  network: ToeiBusNetwork;
  timetable: ToeiBusTimetable;
  patterns: IndexedPattern[];
  profiles: IndexedProfile[];
  /** The longest trip of each service (s): how far back a service day's trips can still be running. */
  longestS: number[];
  /** Trips by GTFS trip_id (data.ts tripId). */
  trips: Map<string, IndexedTrip>;
  /** Pattern indices by shape_id (a shape has one pattern, a few have two: "<shape>~2"). */
  patternsByShape: Map<string, number[]>;
  /** Pole indices by stop_id ("0636-06"). */
  poles: Map<string, number>;
};

export function buildTripIndex(network: ToeiBusNetwork, timetable: ToeiBusTimetable): TripIndex {
  const runs = timetable.profiles.map(() => 0);
  for (const list of timetable.trips) {
    for (let k = 0; k < list.length; k += 2) runs[list[k]]++;
  }
  const modal = network.patterns.map(() => ({ profile: -1, runs: -1 }));
  timetable.profiles.forEach(([pattern], i) => {
    const best = modal[pattern];
    const isMoreRun = runs[i] > best.runs;
    if (isMoreRun) modal[pattern] = { profile: i, runs: runs[i] };
  });
  const patterns = network.patterns.map((p, i): IndexedPattern => {
    const points = decodeLine(p.line);
    return {
      id: p.id,
      shape: p.shape,
      note: `${network.routes[p.route] ?? ""} ${p.headsign}`.trim(),
      stops: p.stops,
      stopM: p.stopM,
      points,
      pointM: cumulativeM(points),
      modalProfile: modal[i].profile,
    };
  });
  const straightM = network.patterns.map((p) =>
    p.stops.slice(1).map((pole, k) => {
      const [, aLat, aLon] = network.poles[p.stops[k]];
      const [, bLat, bLon] = network.poles[pole];
      return haversineM(aLat, aLon, bLat, bLon);
    }),
  );
  const profiles = timetable.profiles.map(([pattern, deltas]): IndexedProfile => {
    const stopM = network.patterns[pattern].stopM;
    const seconds = stopSeconds(stopM, deltas, straightM[pattern]);
    return { pattern, seconds, endS: seconds[seconds.length - 1], tooFast: tooFastStretches(stopM, deltas) };
  });
  const trips = new Map<string, IndexedTrip>();
  const longestS = timetable.trips.map((list, service) => {
    let longest = 0;
    for (let k = 0; k + 1 < list.length; k += 2) {
      const profile = list[k];
      const startMin = list[k + 1];
      longest = Math.max(longest, profiles[profile].endS);
      const shape = network.patterns[profiles[profile].pattern].shape;
      trips.set(tripId(shape, timetable.services[service], startMin), { service, profile, startMin });
    }
    return longest;
  });
  const patternsByShape = new Map<string, number[]>();
  network.patterns.forEach((p, i) => {
    const list = patternsByShape.get(p.shape) ?? [];
    list.push(i);
    patternsByShape.set(p.shape, list);
  });
  const poles = new Map(network.poles.map(([id], i) => [id, i] as const));
  return { network, timetable, patterns, profiles, longestS, trips, patternsByShape, poles };
}

/** The point (lat, lon) `m` along a pattern's line, clamped to its ends. */
export function pointAlong(pattern: IndexedPattern, m: number): [number, number] {
  const { points, pointM } = pattern;
  const last = points.length - 1;
  const isBeforeStart = m <= 0;
  if (isBeforeStart) return [points[0][0], points[0][1]];
  const isPastEnd = m >= pointM[last];
  if (isPastEnd) return [points[last][0], points[last][1]];
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const isReached = pointM[mid] <= m;
    if (isReached) lo = mid;
    else hi = mid;
  }
  const span = pointM[hi] - pointM[lo];
  const share = span > 0 ? (m - pointM[lo]) / span : 0;
  const [aLat, aLon] = points[lo];
  const [bLat, bLon] = points[hi];
  return [aLat + share * (bLat - aLat), aLon + share * (bLon - aLon)];
}

/**
 * Where a bus of `pattern` is drawn on the map, `share` of the way through the stretch from stop
 * `stop`: on the line, or in a too-fast stretch on the straight line between the two poles (the
 * shape there runs kilometres the timetable has no minutes for).
 */
export function mapPoint(
  index: TripIndex,
  pattern: number,
  stop: number,
  share: number,
  m: number,
  isTooFast: boolean,
): [number, number] {
  const p = index.patterns[pattern];
  if (!isTooFast) return pointAlong(p, m);
  const poles = index.network.poles;
  const [, aLat, aLon] = poles[p.stops[stop]];
  const [, bLat, bLon] = poles[p.stops[stop + 1]];
  return [aLat + share * (bLat - aLat), aLon + share * (bLon - aLon)];
}
