import { afterEach, describe, expect, it } from "vitest";
import { onLogLine, type LogEntry } from "../src/log";
import { chooseSource, TransitLedger } from "../src/transit/ledger";
import {
  FEED_FRESH_MS,
  joinLive,
  parseFeed,
  poleIdOf,
  shapeOf,
  STALE_RECORD_MS,
  stopsBetween,
  tripIdOf,
  type LiveFeed,
  type OdptBus,
} from "../src/transit/live";
import { buildTripIndex } from "../src/transit/tripIndex";
import { jstMs, smallNetwork, smallTimetable } from "./transitFixture";

/**
 * The live 都営バス feed joined to the bundled data (src/transit/live.ts) and the ledger's choice of
 * source (ledger.ts). What these guarantee: ODPT's ids map to GTFS's; a record joins by its trip,
 * else by its pattern, else is dropped; a pole called twice is found by the pair from → to; the
 * reference never passes `to`; stale records and a stale feed are not used, and the ledger falls back
 * to the timetable with the same trip ids; a feed that mostly fails the join is warned about once.
 */

const lines: LogEntry[] = [];
let stop: (() => void) | null = null;
const capture = () => {
  lines.length = 0;
  stop = onLogLine((_, entry) => lines.push(entry));
};
afterEach(() => {
  stop?.();
  stop = null;
});

const network = smallNetwork();
const index = buildTripIndex(network, smallTimetable());
/** Monday 2026-12-07 in Japan. */
const at = (h: number, mi: number, s = 0) => jstMs(2026, 12, 7, h, mi, s);
const iso = (ms: number) => new Date(ms).toISOString();

/** "0003-01" → odpt.BusstopPole:Toei.Pole3.3.1 (the feed's own spelling: no zero padding). */
const odptPole = (i: number) => `odpt.BusstopPole:Toei.Pole${i + 1}.${i + 1}.1`;

type RecordSpec = {
  bus: string;
  trip?: string | null;
  shape?: string;
  from: number;
  to: number;
  fromMs: number;
};
function record({ bus, trip, shape, from, to, fromMs }: RecordSpec): OdptBus {
  const [route, branch] = (shape ?? "99999-9").split("-");
  return {
    "owl:sameAs": `odpt.Bus:Toei.To01.${bus}`,
    "dc:date": iso(fromMs + 30_000),
    "odpt:note": `都０１ ${bus}`,
    "odpt:busTimetable": trip === null ? null : `odpt.BusTimetable:Toei.To01.${trip ?? "nope"}`,
    "odpt:busroutePattern": `odpt.BusroutePattern:Toei.To01.${Number(route)}.${branch}`,
    "odpt:fromBusstopPole": odptPole(from),
    "odpt:toBusstopPole": odptPole(to),
    "odpt:fromBusstopPoleTime": iso(fromMs),
  };
}
const feedOf = (records: OdptBus[], dateMs: number): LiveFeed => ({ records, dateMs, invalid: 0 });
/** A reading of the clocks in リアル時刻 (the bus clock is the game moment). */
const clock = (ms: number, worldMs: number) => ({ gameMs: ms, worldMs, isRealTime: true });

describe("ODPT ids → GTFS ids", () => {
  it("takes the trip_id after the last dot of odpt:busTimetable", () => {
    expect(tripIdOf("odpt.BusTimetable:Toei.T01.08501-1-09-170-0756")).toBe("08501-1-09-170-0756");
    expect(tripIdOf("odpt.BusTimetable:Toei.To07.60101-1-65-170-0912")).toBe("60101-1-65-170-0912");
    expect(tripIdOf(null)).toBeNull();
  });

  it("pads odpt:busroutePattern's route to 5 digits for the shape_id", () => {
    expect(shapeOf("odpt.BusroutePattern:Toei.T01.8501.1")).toBe("08501-1");
    expect(shapeOf("odpt.BusroutePattern:Toei.To07.60101.1")).toBe("60101-1");
    expect(shapeOf("odpt.BusroutePattern:Toei.To07")).toBeNull();
  });

  it("pads odpt:BusstopPole's stop and pole to 4 and 2 digits for the stop_id", () => {
    expect(poleIdOf("odpt.BusstopPole:Toei.ShibuyaStation.636.6")).toBe("0636-06");
    expect(poleIdOf("odpt.BusstopPole:Toei.Sakaigawa.565.4")).toBe("0565-04");
    expect(poleIdOf(undefined)).toBeNull();
  });

  it("parses a response record by record: the newest dc:date, and the rows that do not fit counted", () => {
    const good = record({ bus: "A", trip: "00001-1-W-0800", from: 1, to: 2, fromMs: at(8, 2) });
    const feed = parseFeed([good, { "owl:sameAs": 5 }, { ...good, "dc:date": iso(at(8, 9)) }]);
    expect(feed.records).toHaveLength(2);
    expect(feed.invalid).toBe(1);
    expect(feed.dateMs).toBe(at(8, 9));
    expect(parseFeed({ error: "x" })).toEqual({ records: [], dateMs: null, invalid: 0 });
  });
});

describe("joinLive: the three stages and the poles", () => {
  it("joins by the trip: the entry carries the trip_id, as the timetable's does", () => {
    const fromMs = at(8, 2);
    const join = joinLive(
      index,
      feedOf([record({ bus: "A", trip: "00001-1-W-0800", from: 1, to: 2, fromMs })], fromMs),
      fromMs,
    );
    expect(join.counts).toMatchObject({ buses: 1, joined: 1, byPattern: 0, dropped: 0, stale: 0 });
    expect(join.entries[0]).toMatchObject({
      id: "00001-1-W-0800",
      source: "live",
      pattern: 0,
      stop: 1,
      phase: "running",
    });
    expect(join.entries[0].m).toBeCloseTo(network.patterns[0].stopM[1], 6);
    expect(join.entries[0].note).toBe("都０１ A");
  });

  it("falls back to the pattern by its shape, choosing the pattern that has the pair of poles", () => {
    // P0 → P2 is consecutive only in "00001-1~2" (which skips P1); the trip id is unknown.
    const fromMs = at(8, 2);
    const join = joinLive(
      index,
      feedOf(
        [record({ bus: "B", trip: "00001-1-W-0959", shape: "00001-1", from: 0, to: 2, fromMs })],
        fromMs,
      ),
      fromMs,
    );
    expect(join.counts).toMatchObject({ joined: 0, byPattern: 1, dropped: 0 });
    expect(join.entries[0]).toMatchObject({
      id: "bus:odpt.Bus:Toei.To01.B",
      pattern: 1,
      stop: 0,
      profile: 1,
    });
  });

  it("joins by the pattern when the record has no trip at all", () => {
    const fromMs = at(8, 2);
    const join = joinLive(
      index,
      feedOf([record({ bus: "C", trip: null, shape: "00001-1", from: 3, to: 4, fromMs })], fromMs),
      fromMs,
    );
    expect(join.counts.byPattern).toBe(1);
    expect(join.entries[0]).toMatchObject({ pattern: 0, stop: 3, profile: 0 });
  });

  it("drops a record with neither a known trip nor a pattern that has its poles", () => {
    const fromMs = at(8, 2);
    const records = [
      record({ bus: "D", trip: "77777-1-W-0800", shape: "77777-1", from: 1, to: 2, fromMs }),
      record({ bus: "E", trip: null, shape: "00001-1", from: 2, to: 0, fromMs }),
    ];
    const join = joinLive(index, feedOf(records, fromMs), fromMs);
    expect(join.counts).toMatchObject({ buses: 2, dropped: 2 });
    expect(join.entries).toEqual([]);
  });

  it("finds a pole called twice by the pair from → to", () => {
    // 00002-1 runs P0 → P1 → P2 → P1 → P0.
    expect(stopsBetween([0, 1, 2, 1, 0], 1, 2)).toEqual([1]);
    expect(stopsBetween([0, 1, 2, 1, 0], 1, 0)).toEqual([3]);
    const out = record({ bus: "F", trip: "00002-1-W-0820", from: 1, to: 2, fromMs: at(8, 22) });
    const back = record({ bus: "G", trip: "00002-1-W-0820", from: 1, to: 0, fromMs: at(8, 26) });
    expect(joinLive(index, feedOf([out], at(8, 22)), at(8, 22)).entries[0].stop).toBe(1);
    expect(joinLive(index, feedOf([back], at(8, 26)), at(8, 26)).entries[0].stop).toBe(3);
  });

  it("puts a bus whose from and to are its last pole at its last stop, arrived", () => {
    const fromMs = at(8, 8);
    const join = joinLive(
      index,
      feedOf([record({ bus: "H", trip: "00001-1-W-0800", from: 5, to: 5, fromMs })], fromMs),
      fromMs,
    );
    expect(join.entries[0]).toMatchObject({ stop: 5, phase: "arrived" });
    expect(join.entries[0].m).toBeCloseTo(network.patterns[0].stopM[5], 6);
  });

  it("moves the reference from `from` at the stretch's scheduled pace and never past `to`", () => {
    // Profile 0's stretch P1 → P2 is 2 minutes.
    const fromMs = at(8, 2);
    const feed = feedOf([record({ bus: "A", trip: "00001-1-W-0800", from: 1, to: 2, fromMs })], fromMs);
    const [m1, m2] = [network.patterns[0].stopM[1], network.patterns[0].stopM[2]];
    expect(joinLive(index, feed, fromMs + 60_000).entries[0].m).toBeCloseTo((m1 + m2) / 2, 6);
    expect(joinLive(index, feed, fromMs + 120_000).entries[0].m).toBeCloseTo(m2, 6);
    expect(joinLive(index, feed, fromMs + 600_000).entries[0].m).toBeCloseTo(m2, 6);
  });

  it("does not use a record that left `from` longer than STALE_RECORD_MS ago", () => {
    const fromMs = at(8, 2);
    const feed = feedOf([record({ bus: "A", trip: "00001-1-W-0800", from: 1, to: 2, fromMs })], fromMs);
    expect(joinLive(index, feed, fromMs + STALE_RECORD_MS - 1000).counts.stale).toBe(0);
    const late = joinLive(index, feed, fromMs + STALE_RECORD_MS + 1000);
    expect(late.counts).toMatchObject({ stale: 1, joined: 0 });
    expect(late.entries).toEqual([]);
  });
});

describe("the ledger's source: live while fresh, the timetable otherwise", () => {
  it("chooses live only in リアル時刻 with a fresh feed that joins", () => {
    const feed = feedOf([], at(8, 0));
    expect(chooseSource(false, feed, at(8, 0), 5)).toEqual({ source: "timetable", reason: "preset_clock" });
    expect(chooseSource(true, null, at(8, 0), 0)).toEqual({ source: "timetable", reason: "no_feed" });
    expect(chooseSource(true, feed, at(8, 0) + FEED_FRESH_MS + 1, 5)).toEqual({
      source: "timetable",
      reason: "feed_stale",
    });
    expect(chooseSource(true, feed, at(8, 0), 0)).toEqual({ source: "timetable", reason: "feed_unjoined" });
    expect(chooseSource(true, feed, at(8, 0) + FEED_FRESH_MS, 5)).toEqual({
      source: "live",
      reason: "feed_fresh",
    });
  });

  it("shows only the feed's buses while live, and hands them to the timetable's trips of the same id when the feed goes stale", () => {
    capture();
    const ledger = new TransitLedger(index);
    // 08:20: the timetable runs 00001-1-W-0815 (P1 → P2 from 08:18 to 08:21) and 00002-1-W-0820;
    // the feed has only 0815, last read at 08:19:00.
    const feedMs = at(8, 19);
    const feed = feedOf(
      [record({ bus: "A", trip: "00001-1-W-0815", from: 1, to: 2, fromMs: at(8, 18, 30) })],
      feedMs,
    );
    const timetableNow = ledger.update(clock(at(8, 20), 0), null);
    expect(timetableNow.source).toBe("timetable");
    expect(timetableNow.entries.map((e) => e.id).toSorted()).toEqual(["00001-1-W-0815", "00002-1-W-0820"]);

    const liveFrame = ledger.update(clock(at(8, 20, 1), 1000), feed);
    expect(liveFrame.source).toBe("live");
    expect(liveFrame.entries.map((e) => e.id)).toEqual(["00001-1-W-0815"]);

    const staleFrame = ledger.update(clock(feedMs + FEED_FRESH_MS + 1000, 62_000), feed);
    expect(staleFrame.source).toBe("timetable");
    expect(staleFrame.entries.map((e) => e.id)).toContain("00001-1-W-0815");

    const changes = lines.filter((l) => l.event === "transit_source_changed");
    expect(changes.map((l) => [l.source, l.reason])).toEqual([
      ["timetable", "no_feed"],
      ["live", "feed_fresh"],
      ["timetable", "feed_stale"],
    ]);
    expect(changes[1]).toMatchObject({ buses: 1, joined: 1, dropped: 0, feedAgeS: 61, clockH: 8 });
    expect(lines.filter((l) => l.event === "log_schema_invalid")).toEqual([]);
  });

  it("warns once when more than a fifth of a fresh feed fails the join, and not at a tenth", () => {
    capture();
    const fromMs = at(8, 2);
    // Joined by pattern, so each record is its own bus (two records of one trip: the second is dropped).
    const good = (i: number) =>
      record({ bus: `G${i}`, trip: null, shape: "00001-1", from: 1, to: 2, fromMs });
    const bad = (i: number) =>
      record({ bus: `B${i}`, trip: "77777-1-W-0800", shape: "77777-1", from: 1, to: 2, fromMs });
    const reading = (worldMs: number) => clock(fromMs + 10_000, worldMs);

    const fine = new TransitLedger(index);
    fine.update(reading(0), feedOf([...Array.from({ length: 9 }, (_, i) => good(i)), bad(0)], fromMs));
    expect(lines.filter((l) => l.event === "transit_feed_mismatch")).toEqual([]);

    const mismatched = new TransitLedger(index);
    const feed = feedOf([...Array.from({ length: 7 }, (_, i) => good(i)), bad(0), bad(1), bad(2)], fromMs);
    mismatched.update(reading(0), feed);
    mismatched.update(reading(1000), feed);
    const warnings = lines.filter((l) => l.event === "transit_feed_mismatch");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ buses: 10, dropped: 3, share: 0.3 });
  });

  it("warns once when the calendar has expired and keeps the timetable running", () => {
    capture();
    const ledger = new TransitLedger(index);
    const frame = ledger.update(clock(jstMs(2028, 1, 3, 8, 1), 0), null);
    ledger.update(clock(jstMs(2028, 1, 3, 8, 1, 1), 1000), null);
    expect(frame.entries.map((e) => e.id)).toContain("00001-1-W-0800");
    const expired = lines.filter((l) => l.event === "transit_calendar_expired");
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({ ymd: 20280103, calendarEnd: 20271231 });
  });
});
