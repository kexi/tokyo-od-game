import { z } from "zod";
import type { LedgerEntry } from "./ledger";
import { jstOf } from "./busClock";
import { SCHEDULED_MPS } from "./data";
import { mapPoint, type TripIndex } from "./tripIndex";

/**
 * The live 都営バス feed (ODPT's key-free odpt:Bus, polled every 30 s) joined to the bundled data
 * (design §3.2, knowledge/transit-buses.md).
 *
 * A record says a bus left pole `from` at `fromBusstopPoleTime` and is heading for pole `to`, on the
 * trip `busTimetable` of the pattern `busroutePattern`. The ODPT ids end in the GTFS ones:
 *
 * - odpt.BusTimetable:Toei.To07.60101-1-65-170-0912 → trip_id 60101-1-65-170-0912 (after the last ".")
 * - odpt.BusroutePattern:Toei.To07.60101.1 → shape_id 60101-1 (the last two fields, the first to 5 digits)
 * - odpt.BusstopPole:Toei.Sakaigawa.565.4 → stop_id 0565-04 (the last two fields, to 4 and 2 digits)
 *
 * The join has three stages: the trip by its trip_id; failing that, the pattern by its shape with the
 * profile most of its trips run; failing that, the record is dropped. The poles are found as the pair
 * from → to, since a pattern may call at a pole twice. The reference position runs from `from` towards
 * `to` at the stretch's scheduled pace and stops at `to` until the next record moves the bus on.
 *
 * Nothing here reads a clock: the bus clock (busClock.ts, the wall clock in リアル時刻) comes in.
 */

/** The feed is used while its newest record is at most this old (4 polls of 30 s). */
export const FEED_FRESH_MS = 120_000;
/** A record that left its `from` pole longer ago than this is not used (the most measured was 601 s). */
export const STALE_RECORD_MS = 900_000;
/** More records than this share failing the join means the feed and the bundled data disagree. */
export const MISMATCH_SHARE = 0.2;

const odptId = z.string().nullish();

/** The fields of an odpt:Bus record the join reads; the rest are kept but not checked. */
export const OdptBusSchema = z.looseObject({
  "owl:sameAs": z.string(),
  "dc:date": odptId,
  "odpt:note": odptId,
  "odpt:busTimetable": odptId,
  "odpt:busroutePattern": odptId,
  "odpt:fromBusstopPole": odptId,
  "odpt:toBusstopPole": odptId,
  "odpt:fromBusstopPoleTime": odptId,
});
export type OdptBus = z.infer<typeof OdptBusSchema>;

export type LiveFeed = {
  records: OdptBus[];
  /** The newest dc:date in the feed (epoch ms), null when none parses. */
  dateMs: number | null;
  /** Records that did not match OdptBusSchema. */
  invalid: number;
};

/** A fetched odpt:Bus response, checked record by record. */
export function parseFeed(json: unknown): LiveFeed {
  const rows = Array.isArray(json) ? json : [];
  const records: OdptBus[] = [];
  let invalid = 0;
  let dateMs: number | null = null;
  for (const row of rows) {
    const parsed = OdptBusSchema.safeParse(row);
    if (!parsed.success) {
      invalid++;
      continue;
    }
    records.push(parsed.data);
    const date = Date.parse(parsed.data["dc:date"] ?? "");
    const isNewer = Number.isFinite(date) && (dateMs === null || date > dateMs);
    if (isNewer) dateMs = date;
  }
  return { records, dateMs, invalid };
}

/** The trip_id an odpt:BusTimetable id ends in, or null. */
export function tripIdOf(busTimetable: string | null | undefined): string | null {
  const isMissing = !busTimetable;
  if (isMissing) return null;
  const tail = busTimetable.slice(busTimetable.lastIndexOf(".") + 1);
  return tail.length > 0 ? tail : null;
}

/** The shape_id an odpt:BusroutePattern id names ("…To07.60101.1" → "60101-1"), or null. */
export function shapeOf(busroutePattern: string | null | undefined): string | null {
  const parts = busroutePattern?.split(".") ?? [];
  const isTooShort = parts.length < 3;
  if (isTooShort) return null;
  const [route, branch] = parts.slice(-2);
  const isNumeric = /^\d+$/.test(route) && /^\d+$/.test(branch);
  if (!isNumeric) return null;
  return `${route.padStart(5, "0")}-${branch}`;
}

/** The stop_id an odpt:BusstopPole id names ("…Sakaigawa.565.4" → "0565-04"), or null. */
export function poleIdOf(pole: string | null | undefined): string | null {
  const parts = pole?.split(".") ?? [];
  const isTooShort = parts.length < 3;
  if (isTooShort) return null;
  const [stop, pole2] = parts.slice(-2);
  const isNumeric = /^\d+$/.test(stop) && /^\d+$/.test(pole2);
  if (!isNumeric) return null;
  return `${stop.padStart(4, "0")}-${pole2.padStart(2, "0")}`;
}

/**
 * The stops k of a pattern where the bus is between stop k and k + 1 by the poles `from` → `to`:
 * consecutive stops with those poles. When `to` is the same pole as `from` (the bus has reached its
 * last stop) or unknown, every stop at `from`.
 */
export function stopsBetween(stops: readonly number[], from: number, to: number | null): number[] {
  const found: number[] = [];
  const isAtPole = to === null || to === from;
  for (let k = 0; k < stops.length; k++) {
    const isFrom = stops[k] === from;
    if (!isFrom) continue;
    const isPair = isAtPole || stops[k + 1] === to;
    if (isPair) found.push(k);
  }
  return found;
}

export type JoinCounts = {
  /** Records in the feed. */
  buses: number;
  /** Joined by their trip. */
  joined: number;
  /** Joined by their pattern only. */
  byPattern: number;
  /** Neither: no trip and no pattern with the pair of poles. */
  dropped: number;
  /** Left `from` longer ago than STALE_RECORD_MS (or never said when). */
  stale: number;
};

export type LiveJoin = { entries: LedgerEntry[]; counts: JoinCounts };

/** How a record finds its pattern and profile, or null. */
type Match = { pattern: number; profile: number; stop: number; tripId: string | null };

/** The stop of `candidates` whose scheduled time is nearest the record's (by the trip's own start). */
function nearestInTime(
  index: TripIndex,
  profile: number,
  candidates: number[],
  intoTripS: number | null,
): number {
  const isPlain = candidates.length === 1 || intoTripS === null;
  if (isPlain) return candidates[0];
  const seconds = index.profiles[profile].seconds;
  let best = candidates[0];
  for (const k of candidates) {
    const isNearer = Math.abs(seconds[k] - intoTripS) < Math.abs(seconds[best] - intoTripS);
    if (isNearer) best = k;
  }
  return best;
}

function matchRecord(index: TripIndex, record: OdptBus, fromMs: number): Match | null {
  const from = index.poles.get(poleIdOf(record["odpt:fromBusstopPole"]) ?? "");
  const isFromUnknown = from === undefined;
  if (isFromUnknown) return null;
  const toId = poleIdOf(record["odpt:toBusstopPole"]);
  const to = toId === null ? null : (index.poles.get(toId) ?? null);
  const id = tripIdOf(record["odpt:busTimetable"]);
  const trip = id === null ? undefined : index.trips.get(id);
  if (trip !== undefined) {
    const pattern = index.profiles[trip.profile].pattern;
    const candidates = stopsBetween(index.patterns[pattern].stops, from, to);
    const hasPair = candidates.length > 0;
    if (hasPair) {
      // Seconds into the trip by the record's own `from` time, in the day of the trip's start.
      const fromS = jstOf(fromMs).s;
      const startS = trip.startMin * 60;
      const intoTripS = (((fromS - startS) % 86_400) + 86_400) % 86_400;
      const stop = nearestInTime(index, trip.profile, candidates, intoTripS);
      return { pattern, profile: trip.profile, stop, tripId: id };
    }
  }
  const shape = shapeOf(record["odpt:busroutePattern"]);
  // Without the trip's times, a bus "at" a pole (from = to) is taken at its last call there: the feed
  // says so of buses that reached their last stop.
  const isAtPole = to === null || to === from;
  for (const pattern of index.patternsByShape.get(shape ?? "") ?? []) {
    const candidates = stopsBetween(index.patterns[pattern].stops, from, to);
    const hasPair = candidates.length > 0;
    const profile = index.patterns[pattern].modalProfile;
    const isUsable = hasPair && profile >= 0;
    if (isUsable)
      return { pattern, profile, stop: candidates[isAtPole ? candidates.length - 1 : 0], tripId: null };
  }
  return null;
}

/**
 * The entries of a feed at the bus clock `busMs`: one per record that joins and is not stale. A bus
 * joined by its trip carries the trip_id as its id, the same as the timetable's entry for the trip,
 * so a bus shown keeps its trip when the source changes; a bus joined by its pattern only is
 * "bus:<owl:sameAs>".
 */
export function joinLive(index: TripIndex, feed: LiveFeed, busMs: number): LiveJoin {
  const counts: JoinCounts = { buses: feed.records.length, joined: 0, byPattern: 0, dropped: 0, stale: 0 };
  const entries: LedgerEntry[] = [];
  const seen = new Set<string>();
  for (const record of feed.records) {
    const fromMs = Date.parse(record["odpt:fromBusstopPoleTime"] ?? "");
    const isStale = !Number.isFinite(fromMs) || busMs - fromMs > STALE_RECORD_MS;
    if (isStale) {
      counts.stale++;
      continue;
    }
    const match = matchRecord(index, record, fromMs);
    if (match === null) {
      counts.dropped++;
      continue;
    }
    const id = match.tripId ?? `bus:${record["owl:sameAs"]}`;
    // Two records naming one trip (a bus swapped mid-trip): the first wins, the second is dropped.
    const isDuplicate = seen.has(id);
    if (isDuplicate) {
      counts.dropped++;
      continue;
    }
    seen.add(id);
    if (match.tripId === null) counts.byPattern++;
    else counts.joined++;
    entries.push(liveEntry(index, match, id, record, (busMs - fromMs) / 1000));
  }
  return { entries, counts };
}

/** A joined record's entry, `sinceFromS` seconds after it left its `from` pole. */
function liveEntry(
  index: TripIndex,
  match: Match,
  id: string,
  record: OdptBus,
  sinceFromS: number,
): LedgerEntry {
  const pattern = index.patterns[match.pattern];
  const profile = index.profiles[match.profile];
  const { stop } = match;
  const last = pattern.stops.length - 1;
  const hasArrived = stop >= last;
  const startM = pattern.stopM[stop];
  const gapM = hasArrived ? 0 : pattern.stopM[stop + 1] - startM;
  const scheduledS = hasArrived ? 0 : profile.seconds[stop + 1] - profile.seconds[stop];
  // A stretch with no scheduled time (stops at one spot) is covered at the median scheduled speed.
  const stretchS = scheduledS > 0 ? scheduledS : gapM / SCHEDULED_MPS;
  const share = stretchS > 0 ? Math.min(1, Math.max(0, sinceFromS / stretchS)) : 1;
  const m = startM + share * gapM;
  const tooFast = !hasArrived && profile.tooFast[stop] === true;
  const [lat, lon] = mapPoint(index, match.pattern, stop, share, m, tooFast);
  return {
    id,
    source: "live",
    pattern: match.pattern,
    profile: match.profile,
    m: tooFast ? null : m,
    stop,
    phase: hasArrived ? "arrived" : "running",
    lat,
    lon,
    note: record["odpt:note"] ?? pattern.note,
  };
}

/** The feed's age at the bus clock (s), or null with no feed. */
export function feedAgeS(feed: LiveFeed | null, busMs: number): number | null {
  const dateMs = feed?.dateMs ?? null;
  return dateMs === null ? null : (busMs - dateMs) / 1000;
}
