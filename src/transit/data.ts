import { z } from "zod";
import { SourceSchema } from "../data/schema";
import { haversineMeters } from "../geo/ellipsoid";

/**
 * The 都営バス data derived from its GTFS feed at build time (scripts/toei-bus.ts, just
 * make-toei-bus-data) and served from public/data/toei-bus (knowledge/toei-bus-gtfs.md).
 *
 * - meta.json: which feed it came from and its credit.
 * - network.json: the poles (標柱 = GTFS stop_id), the routes and the patterns. A pattern is one GTFS
 *   shape with one sequence of poles. A trip_id is `${pattern.shape}-${service}-${HHMM of its first
 *   stop}`, and ODPT's odpt:BusroutePattern "Toei.T01.8501.1" is the shape "08501-1". Nearly every
 *   shape has one sequence, and its pattern's `id` is the shape_id; a shape with more (trips that skip
 *   a pole, or end at another pole of the stop) gives the most-run one the shape_id and the others
 *   "08501-1~2", "~3".
 * - timetable.json: the calendar, and the trips of each service compressed to time profiles (the
 *   minutes between stops of one pattern) plus the minute each trip leaves its first stop.
 *
 * Tuples and indices rather than objects keep ~59,000 trips and ~45,000 shape points small. The
 * schedule, the bus clock, the live feed's join and the ledger (src/transit/) read them; nothing in
 * the game is wired to them yet.
 */

/** The folder under the site's base URL. */
export const TOEI_BUS_DIR = "data/toei-bus";
export const TOEI_BUS_FILES = ["meta.json", "network.json", "timetable.json"] as const;

/** A date as the integer YYYYMMDD (GTFS's own form). */
const ymd = z.number().int().min(19700101).max(99991231);
const index = z.number().int().nonnegative();

export const ToeiBusMetaSchema = z.strictObject({
  generatedAt: z.string(),
  /** feed_info.txt feed_version ("20261203_030901"). */
  feedVersion: z.string(),
  feedStart: ymd,
  feedEnd: ymd,
  /** SHA-256 of the zip the files were made from. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  source: SourceSchema,
});
export type ToeiBusMeta = z.infer<typeof ToeiBusMetaSchema>;

/** [stop_id, lat, lon]: a pole (標柱) such as "0636-06". */
export const PoleSchema = z.tuple([z.string(), z.number(), z.number()]);
export type Pole = z.infer<typeof PoleSchema>;

export const PatternSchema = z
  .strictObject({
    /** Unique: the shape_id, or "<shape_id>~2" for a shape's less-run sequence of poles. */
    id: z.string(),
    /** The GTFS shape_id (what trip_ids and odpt:BusroutePattern spell). */
    shape: z.string(),
    /** Index into network.routes. */
    route: index,
    headsign: z.string(),
    /**
     * The shape in integer millionths of a degree, delta-encoded:
     * [lat0, lon0, lat1 − lat0, lon1 − lon0, …] (decodeLine).
     */
    line: z.array(z.number().int()).min(4),
    /** Indices into network.poles, in the order the buses call (a pole may come twice). */
    stops: z.array(index).min(2),
    /** Each stop's distance along the line (m, haversine), never decreasing. */
    stopM: z.array(z.number().nonnegative()),
  })
  .refine((p) => p.line.length % 2 === 0, "line holds lat/lon pairs")
  .refine((p) => p.stopM.length === p.stops.length, "one stopM per stop");
export type Pattern = z.infer<typeof PatternSchema>;

export const ToeiBusNetworkSchema = z.strictObject({
  poles: z.array(PoleSchema),
  /** route_short_name of each GTFS route ("都０１（Ｔ０１）"). */
  routes: z.array(z.string()),
  patterns: z.array(PatternSchema),
});
export type ToeiBusNetwork = z.infer<typeof ToeiBusNetworkSchema>;

/**
 * [service, dowMask, startYmd, endYmd] from calendar.txt. Bit d of dowMask is the day
 * `Date#getDay() === d` (bit 0 Sunday … bit 6 Saturday), so weekdays are 0b0111110 = 62.
 */
export const CalendarRowSchema = z.tuple([index, z.number().int().min(0).max(127), ymd, ymd]);
/** [pattern, minutes from each stop to the next] (length = stops − 1). */
export const ProfileSchema = z.tuple([index, z.array(z.number().int().nonnegative())]);

export const ToeiBusTimetableSchema = z.strictObject({
  /** GTFS service_id ("01-170"), including those that appear only in calendar_dates.txt. */
  services: z.array(z.string()),
  calendar: z.array(CalendarRowSchema),
  /** calendar_dates.txt by "YYYYMMDD": [services added that day, services removed]. */
  exceptions: z.record(z.string().regex(/^\d{8}$/), z.tuple([z.array(index), z.array(index)])),
  profiles: z.array(ProfileSchema),
  /**
   * One flat list per service (same index as `services`): [profile, startMin, profile, startMin, …],
   * by startMin. startMin is minutes after midnight of the service day and may pass 1440.
   */
  trips: z.array(z.array(index)),
});
export type ToeiBusTimetable = z.infer<typeof ToeiBusTimetableSchema>;

export type ToeiBusData = { meta: ToeiBusMeta; network: ToeiBusNetwork; timetable: ToeiBusTimetable };

/** A pattern's line as [lat, lon] in degrees. */
export function decodeLine(line: readonly number[]): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let lat = 0;
  let lon = 0;
  for (let i = 0; i + 1 < line.length; i += 2) {
    lat += line[i];
    lon += line[i + 1];
    points.push([lat / 1e6, lon / 1e6]);
  }
  return points;
}

/** HHMM of a trip_id from its start minute ("0756", past midnight "2410"). */
export function tripClock(startMin: number): string {
  const h = String(Math.floor(startMin / 60)).padStart(2, "0");
  const m = String(startMin % 60).padStart(2, "0");
  return `${h}${m}`;
}

/** The GTFS trip_id of a trip: `${shape}-${service_id}-${HHMM}` ("08501-1-09-170-0756"). */
export function tripId(shape: string, service: string, startMin: number): string {
  return `${shape}-${service}-${tripClock(startMin)}`;
}

/**
 * The stopM distances are haversine on the game's sphere (src/geo/ellipsoid.ts haversineMeters, mean
 * radius 6,371,008.8 m), the same as every other distance in the game (the minimap, PR C's route
 * match). Named haversineM / EARTH_M here as the build has always called them.
 */
export { haversineMeters as haversineM, MEAN_EARTH_M as EARTH_M } from "../geo/ellipsoid";

/** Cumulative haversine distance (m) at each point of a [lat, lon] line. */
export function cumulativeM(line: ReadonlyArray<readonly [number, number]>): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) {
    out.push(out[i - 1] + haversineMeters(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]));
  }
  return out;
}

/**
 * The median scheduled speed of the 都営バス (12.3 km/h, knowledge/toei-bus-gtfs.md): what the build
 * fits stop gaps to, and what the schedule gives stops that share the last minute of a trip.
 */
export const SCHEDULED_MPS = 3.4;

/**
 * A stretch whose distance needs more than this over its scheduled minutes + 1 (the most a minute
 * timetable allows) is too fast for the timetable: the build logs it (toei_bus_too_fast) and the
 * ledger follows no reference along it (src/transit/schedule.ts). 波01 really covers 2,867 m in 2
 * minutes through the tunnel (57 km/h by this measure); a misplaced stop or a shape that disagrees
 * with the timetable gives 70 km/h or more.
 */
export const TOO_FAST_KMH = 65;

/** The slowest speed (km/h) a gap of `gapM` scheduled `minutes` apart allows: gapM over (minutes + 1). */
export function stretchKmh(gapM: number, minutes: number): number {
  return (gapM / ((minutes + 1) * 60)) * 3.6;
}

/** Whether a stretch of `gapM` scheduled `minutes` apart is too fast for the timetable (TOO_FAST_KMH). */
export function isTooFast(gapM: number, minutes: number): boolean {
  return stretchKmh(gapM, minutes) > TOO_FAST_KMH;
}

/**
 * What the schemas cannot see across the two files: indices in range, stopM never decreasing, a
 * profile per stop gap, and unique keys (pole, pattern, service, profile, and the trip key
 * shape + service + start minute that a trip_id spells). Empty when the data is consistent.
 */
export function toeiBusProblems(network: ToeiBusNetwork, timetable: ToeiBusTimetable): string[] {
  const problems: string[] = [];
  const duplicates = (what: string, keys: string[]) => {
    const seen = new Set<string>();
    for (const key of keys) {
      const isDuplicate = seen.has(key);
      if (isDuplicate) problems.push(`duplicate ${what} ${key}`);
      seen.add(key);
    }
  };
  duplicates(
    "pole",
    network.poles.map((p) => p[0]),
  );
  duplicates(
    "pattern",
    network.patterns.map((p) => p.id),
  );
  duplicates("service", timetable.services);
  duplicates(
    "profile",
    timetable.profiles.map(([pattern, deltas]) => `${pattern}:${deltas.join(",")}`),
  );

  network.patterns.forEach((p, i) => {
    const isRouteUnknown = p.route >= network.routes.length;
    if (isRouteUnknown) problems.push(`pattern ${p.id}: route ${p.route} out of range`);
    const unknownStop = p.stops.find((s) => s >= network.poles.length);
    const hasUnknownStop = unknownStop !== undefined;
    if (hasUnknownStop) problems.push(`pattern ${p.id}: pole ${unknownStop} out of range`);
    const back = p.stopM.findIndex((m, k) => k > 0 && m < p.stopM[k - 1]);
    const goesBack = back >= 0;
    if (goesBack) problems.push(`pattern ${p.id} (#${i}): stopM decreases at stop ${back}`);
  });
  timetable.profiles.forEach(([pattern, deltas], i) => {
    const p = network.patterns[pattern];
    const isPatternUnknown = p === undefined;
    if (isPatternUnknown) {
      problems.push(`profile ${i}: pattern ${pattern} out of range`);
      return;
    }
    const isWrongLength = deltas.length !== p.stops.length - 1;
    if (isWrongLength) problems.push(`profile ${i}: ${deltas.length} gaps for ${p.stops.length} stops`);
  });
  const services = timetable.services.length;
  for (const [service] of timetable.calendar) {
    const isServiceUnknown = service >= services;
    if (isServiceUnknown) problems.push(`calendar: service ${service} out of range`);
  }
  for (const [date, [added, removed]] of Object.entries(timetable.exceptions)) {
    const unknown = [...added, ...removed].find((s) => s >= services);
    const hasUnknown = unknown !== undefined;
    if (hasUnknown) problems.push(`exceptions ${date}: service ${unknown} out of range`);
  }
  const isTripListShort = timetable.trips.length !== services;
  if (isTripListShort) problems.push(`${timetable.trips.length} trip lists for ${services} services`);
  const tripKeys: string[] = [];
  timetable.trips.forEach((list, service) => {
    const isOddLength = list.length % 2 !== 0;
    if (isOddLength) problems.push(`trips of service ${service}: odd length`);
    for (let k = 0; k + 1 < list.length; k += 2) {
      const profile = timetable.profiles[list[k]];
      const isProfileUnknown = profile === undefined;
      if (isProfileUnknown) {
        problems.push(`trips of service ${service}: profile ${list[k]} out of range`);
        continue;
      }
      const isOutOfOrder = k >= 2 && list[k + 1] < list[k - 1];
      if (isOutOfOrder) problems.push(`trips of service ${service}: not by start minute at ${k / 2}`);
      const pattern = network.patterns[profile[0]];
      tripKeys.push(tripId(String(pattern?.shape), timetable.services[service], list[k + 1]));
    }
  });
  duplicates("trip", tripKeys);
  return problems;
}
