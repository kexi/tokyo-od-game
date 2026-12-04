import { log, warn } from "../log";
import {
  busClockMs,
  clockJumpKind,
  clockLeapMs,
  jstOf,
  type ClockJumpKind,
  type ClockReading,
  type ClockSample,
} from "./busClock";
import { addDays, calendarSpan, servicesOn } from "./calendar";
import { tripId } from "./data";
import { FEED_FRESH_MS, feedAgeS, joinLive, MISMATCH_SHARE, type JoinCounts, type LiveFeed } from "./live";
import { AFTER_END_S, BEFORE_START_S, isTripLive, placeAt, type Phase } from "./schedule";
import { mapPoint, type TripIndex } from "./tripIndex";

/**
 * The 都営バス ledger: from the bus clock and the source (the timetable, or the live feed in リアル時刻),
 * the trips running and each one's reference position along its pattern's line (design §3.2,
 * knowledge/transit-buses.md). It runs about once a second for all ~800 trips; the near buses that
 * TrafficAI drives (PR E's pilot) are pulled towards their entry's `m`.
 *
 * - timetableEntries and joinLive (live.ts) are pure: the same clock and data give the same entries.
 * - reassign and isSpawnable are the rules for the buses shown when the bus clock jumps (the hour
 *   turns at 60×) or the source changes: one-to-one onto new trips of the same pattern within
 *   REASSIGN_M, and no new bus within SPAWN_GAP_M of one shown on the same pattern.
 * - TransitLedger keeps what has to outlive one update (the last clock, the source, the warnings
 *   given once) and writes the logs. It reads no clock: the times come in.
 *
 * Why not keep the ledger wholly pure (the caller holding the last clock, the source and the flags):
 * a jump is found only by comparing with the last update, a source change only against the last
 * source, and "once a session" warnings need a memory. Handed to PR E's Transit, those four pieces
 * of state and the rules for logging them would sit in transit.ts beside the meshes and the polling,
 * where they cannot be tested without the scene. The class holds only that memory; everything it
 * decides is done by the pure functions above, which the tests call directly.
 */

export type LedgerSource = "timetable" | "live";

export type LedgerEntry = {
  /**
   * Stable while the trip runs: its GTFS trip_id ("08501-1-09-170-0756") from either source, so a
   * bus shown keeps its trip across a change of source; "bus:<owl:sameAs>" for a live bus joined by
   * its pattern only.
   */
  id: string;
  source: LedgerSource;
  /** Index into network.patterns (and TripIndex.patterns). */
  pattern: number;
  /** Index into timetable.profiles: the trip's, or the pattern's most-run one for a pattern-only join. */
  profile: number;
  /**
   * The reference position along the pattern's line (m). null on a stretch too fast for the timetable
   * (schedule.ts): follow no reference there; the trip comes back with a reference at the next stop.
   */
  m: number | null;
  /** The stop last reached (the bus is between it and the next). */
  stop: number;
  phase: Phase;
  /** Where to put the bus on the map (on the line; between the poles on a too-fast stretch). */
  lat: number;
  lon: number;
  /** The HUD's line: the live feed's odpt:note, or the route's name and the headsign. */
  note: string;
};

/** A bus shown (TrafficAI's car under PR E's pilot), as reassign sees it. */
export type ShownBus = {
  /** The id of the entry it follows now. */
  id: string;
  pattern: number;
  /** Where the bus itself is along its pattern's line (m), not its old reference; null if unknown. */
  m: number | null;
};

export type Reassignment = {
  /** Buses that follow a trip now: the bus's old entry id and the entry it follows. */
  kept: Array<{ busId: string; entryId: string }>;
  /** Buses with no trip: they run on without a reference and leave once out of sight. */
  detached: string[];
};

/** A bus shown may take a new trip of its pattern whose reference is at most this far from it (m). */
export const REASSIGN_M = 600;
/** No new bus within this distance of one shown on the same pattern (m). */
export const SPAWN_GAP_M = 300;

/**
 * The trips the timetable has running at the bus clock `busMs`: the service day of today, and of
 * yesterday for trips past 24:00 (startMin may pass 1440). `expired` says the calendar has run out.
 */
export function timetableEntries(
  index: TripIndex,
  busMs: number,
): { entries: LedgerEntry[]; expired: boolean } {
  const { ymd, s } = jstOf(busMs);
  const entries: LedgerEntry[] = [];
  let expired = false;
  for (const [day, t] of [
    [addDays(ymd, -1), s + 86_400],
    [ymd, s],
  ] as const) {
    const serviceDay = servicesOn(index.timetable, day);
    expired ||= serviceDay.expired && day === ymd;
    for (const service of serviceDay.services) entriesOfService(index, service, t, entries);
  }
  return { entries, expired };
}

/** Appends the trips of `service` running `t` seconds into its service day. */
function entriesOfService(index: TripIndex, service: number, t: number, out: LedgerEntry[]): void {
  const list = index.timetable.trips[service];
  const earliestS = t - index.longestS[service] - AFTER_END_S;
  // The first trip leaving at or after earliestS (the list is by startMin).
  let lo = 0;
  let hi = list.length / 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const isBefore = list[mid * 2 + 1] * 60 < earliestS;
    if (isBefore) lo = mid + 1;
    else hi = mid;
  }
  const name = index.timetable.services[service];
  for (let k = lo * 2; k + 1 < list.length; k += 2) {
    const profile = list[k];
    const startS = list[k + 1] * 60;
    const isNotYet = startS - t > BEFORE_START_S;
    if (isNotYet) break;
    const prepared = index.profiles[profile];
    const isLive = isTripLive(startS, prepared.endS, t);
    if (!isLive) continue;
    const patternIndex = prepared.pattern;
    const pattern = index.patterns[patternIndex];
    const place = placeAt(pattern.stopM, prepared.seconds, prepared.tooFast, t - startS);
    const [lat, lon] = mapPoint(index, patternIndex, place.stop, place.share, place.m, place.tooFast);
    out.push({
      id: tripId(pattern.shape, name, list[k + 1]),
      source: "timetable",
      pattern: patternIndex,
      profile,
      m: place.tooFast ? null : place.m,
      stop: place.stop,
      phase: place.phase,
      lat,
      lon,
      note: pattern.note,
    });
  }
}

export type SourceReason = "preset_clock" | "no_feed" | "feed_stale" | "feed_unjoined" | "feed_fresh";

/**
 * Which source the ledger follows: the live feed only in リアル時刻, while its newest record is at most
 * FEED_FRESH_MS old and at least one record joins; otherwise the timetable.
 */
export function chooseSource(
  isRealTime: boolean,
  feed: LiveFeed | null,
  busMs: number,
  joined: number,
): { source: LedgerSource; reason: SourceReason } {
  if (!isRealTime) return { source: "timetable", reason: "preset_clock" };
  const dateMs = feed?.dateMs ?? null;
  if (dateMs === null) return { source: "timetable", reason: "no_feed" };
  const isStale = busMs - dateMs > FEED_FRESH_MS;
  if (isStale) return { source: "timetable", reason: "feed_stale" };
  const hasJoined = joined > 0;
  if (!hasJoined) return { source: "timetable", reason: "feed_unjoined" };
  return { source: "live", reason: "feed_fresh" };
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The buses shown onto the entries after a jump of the bus clock or a change of source, one to one:
 * first a bus whose own trip is still running within REASSIGN_M of it, then the nearest remaining
 * trip of its pattern within REASSIGN_M (ties by id, so the result does not depend on the order).
 * A trip is taken by one bus at most; the buses left over are detached.
 */
export function reassign(shown: readonly ShownBus[], entries: readonly LedgerEntry[]): Reassignment {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const taken = new Set<string>();
  const kept: Reassignment["kept"] = [];
  const open: ShownBus[] = [];
  const isNear = (bus: ShownBus, entry: LedgerEntry) =>
    bus.m !== null &&
    entry.m !== null &&
    entry.pattern === bus.pattern &&
    Math.abs(entry.m - bus.m) <= REASSIGN_M;
  for (const bus of shown) {
    const own = byId.get(bus.id);
    const isOwnNear = own !== undefined && isNear(bus, own) && !taken.has(own.id);
    if (isOwnNear) {
      taken.add(own.id);
      kept.push({ busId: bus.id, entryId: own.id });
      continue;
    }
    open.push(bus);
  }
  const pairs: Array<{ bus: ShownBus; entry: LedgerEntry; d: number }> = [];
  for (const bus of open) {
    for (const entry of entries) {
      const isCandidate = !taken.has(entry.id) && isNear(bus, entry);
      if (isCandidate) pairs.push({ bus, entry, d: Math.abs((entry.m as number) - (bus.m as number)) });
    }
  }
  pairs.sort((a, b) => a.d - b.d || byText(a.bus.id, b.bus.id) || byText(a.entry.id, b.entry.id));
  const placed = new Set<string>();
  for (const { bus, entry } of pairs) {
    const isFree = !placed.has(bus.id) && !taken.has(entry.id);
    if (!isFree) continue;
    placed.add(bus.id);
    taken.add(entry.id);
    kept.push({ busId: bus.id, entryId: entry.id });
  }
  const detached = open.filter((bus) => !placed.has(bus.id)).map((bus) => bus.id);
  return { kept, detached };
}

/**
 * Whether a bus may be brought in for `entry`: it has a reference, has not reached its last stop,
 * no bus shown follows it already (wherever that bus is: one 300–600 m behind its own trip would
 * otherwise get a twin), and no bus shown on its pattern is within SPAWN_GAP_M of it (shown buses
 * include the detached).
 */
export function isSpawnable(entry: LedgerEntry, shown: readonly ShownBus[]): boolean {
  const hasReference = entry.m !== null && entry.phase !== "arrived";
  if (!hasReference) return false;
  const isShown = shown.some((bus) => bus.id === entry.id);
  if (isShown) return false;
  return !shown.some(
    (bus) =>
      bus.pattern === entry.pattern && bus.m !== null && Math.abs(bus.m - (entry.m as number)) < SPAWN_GAP_M,
  );
}

export type LedgerFrame = {
  /** The bus clock (epoch ms) the entries are for. */
  busMs: number;
  source: LedgerSource;
  entries: LedgerEntry[];
  /**
   * The bus clock jumped since the last update: call TransitLedger.reassign with the buses shown.
   * fromH and toH are the hours (JST) either side; a minute wrap has fromH = toH, hence `kind`;
   * leapS is the bus clock's step beyond the world clock's (s).
   */
  jump: { kind: ClockJumpKind; fromH: number; toH: number; leapS: number } | null;
  /** The live join's counts when a fresh feed was joined, else null. */
  counts: JoinCounts | null;
};

/**
 * The ledger over a session. update() once a second (wall clock) with the clock and the last good
 * feed gives the entries; reassign() after a jump or a change of source places the buses shown.
 *
 * Logs: transit_source_changed when the source changes (and on the first update),
 * transit_feed_mismatch (once) when more than MISMATCH_SHARE of the fresh records fail the join,
 * transit_calendar_expired (once) when the day is past the calendar, transit_clock_jump on reassign
 * after a jump.
 */
export class TransitLedger {
  private last: ClockSample | null = null;
  private source: LedgerSource | null = null;
  private hasWarnedMismatch = false;
  private hasWarnedExpired = false;

  constructor(private readonly index: TripIndex) {}

  update(clock: ClockReading, feed: LiveFeed | null): LedgerFrame {
    const busMs = busClockMs(clock);
    const sample: ClockSample = { busMs, worldMs: clock.worldMs, isRealTime: clock.isRealTime };
    const kind = clockJumpKind(this.last, sample);
    const jump =
      kind !== null && this.last
        ? {
            kind,
            fromH: jstOf(this.last.busMs).h,
            toH: jstOf(busMs).h,
            leapS: Math.round(clockLeapMs(this.last, sample) / 1000),
          }
        : null;
    this.last = sample;

    const ageS = feedAgeS(feed, busMs);
    const isFreshFeed = clock.isRealTime && feed !== null && ageS !== null && ageS * 1000 <= FEED_FRESH_MS;
    const live = isFreshFeed ? joinLive(this.index, feed, busMs) : null;
    if (live) this.checkMismatch(live.counts);
    const choice = chooseSource(
      clock.isRealTime,
      feed,
      busMs,
      live ? live.counts.joined + live.counts.byPattern : 0,
    );
    const entries = choice.source === "live" && live ? live.entries : this.fromTimetable(busMs);

    const isSourceChanged = choice.source !== this.source;
    if (isSourceChanged) {
      this.source = choice.source;
      log("transit_source_changed", {
        source: choice.source,
        reason: choice.reason,
        buses: entries.length,
        joined: live?.counts.joined ?? 0,
        byPattern: live?.counts.byPattern ?? 0,
        dropped: live?.counts.dropped ?? 0,
        stale: live?.counts.stale ?? 0,
        feedAgeS: ageS === null ? null : Math.round(ageS),
        clockH: jstOf(busMs).h,
      });
    }
    return { busMs, source: choice.source, entries, jump, counts: live?.counts ?? null };
  }

  /**
   * The buses shown onto `frame`'s entries (the module's reassign), after a jump of the bus clock or a
   * change of source; logs transit_clock_jump when the frame jumped.
   */
  reassign(shown: readonly ShownBus[], frame: LedgerFrame): Reassignment {
    const result = reassign(shown, frame.entries);
    if (frame.jump) {
      log("transit_clock_jump", {
        kind: frame.jump.kind,
        fromH: frame.jump.fromH,
        toH: frame.jump.toH,
        leapS: frame.jump.leapS,
        kept: result.kept.length,
        detached: result.detached.length,
      });
    }
    return result;
  }

  private fromTimetable(busMs: number): LedgerEntry[] {
    const { entries, expired } = timetableEntries(this.index, busMs);
    const isFirstExpiry = expired && !this.hasWarnedExpired;
    if (isFirstExpiry) {
      this.hasWarnedExpired = true;
      warn("transit_calendar_expired", {
        ymd: jstOf(busMs).ymd,
        calendarEnd: calendarSpan(this.index.timetable).end,
      });
    }
    return entries;
  }

  private checkMismatch(counts: JoinCounts): void {
    const judged = counts.buses - counts.stale;
    const share = judged > 0 ? counts.dropped / judged : 0;
    const isMismatch = share > MISMATCH_SHARE && !this.hasWarnedMismatch;
    if (!isMismatch) return;
    this.hasWarnedMismatch = true;
    warn("transit_feed_mismatch", {
      buses: counts.buses,
      joined: counts.joined,
      byPattern: counts.byPattern,
      dropped: counts.dropped,
      stale: counts.stale,
      share: Math.round(share * 1000) / 1000,
    });
  }
}
