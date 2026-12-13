import { afterEach, describe, expect, it } from "vitest";
import { onLogLine, type LogEntry } from "../src/log";
import {
  busClockMs,
  CLOCK_JUMP_MS,
  clockJumpKind,
  HOUR_MS,
  isClockJump,
  jstOf,
  type ClockSample,
} from "../src/transit/busClock";
import {
  isSpawnable,
  reassign,
  REASSIGN_M,
  SPAWN_GAP_M,
  TransitLedger,
  type LedgerEntry,
  type ShownBus,
} from "../src/transit/ledger";
import { buildTripIndex } from "../src/transit/tripIndex";
import { jstMs, periodicData } from "./transitFixture";
import { sourceFiles } from "./sourceCode";

/**
 * The bus clock (src/transit/busClock.ts) and what happens to the buses shown when it jumps
 * (ledger.ts reassign, isSpawnable, TransitLedger). What these guarantee: in リアル時刻 the bus clock
 * is the game moment; at 60× it runs at 1× and jumps only when the hour turns (or the world clock's
 * minutes wrap); after a jump the buses shown take trips of their own pattern one to one, so
 * repeating the reassignment does not add buses; and src/transit/ reads no clock of its own.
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

/** A sample of the bus clock and the world clock (リアル時刻 unless said). */
const at = (busMs: number, worldMs: number, isRealTime = true): ClockSample => ({
  busMs,
  worldMs,
  isRealTime,
});

describe("busClockMs: the moment the timetable is read at", () => {
  it("is the game moment itself in リアル時刻", () => {
    for (const gameMs of [0, jstMs(2026, 12, 4, 8, 9, 30), jstMs(2027, 1, 1, 23, 59, 59) + 999]) {
      expect(busClockMs({ gameMs, worldMs: 123_456, isRealTime: true })).toBe(gameMs);
    }
  });

  it("at 60× takes the hour from the game moment (JST) and the minutes from the world clock", () => {
    const gameMs = jstMs(2026, 12, 4, 17, 48, 10);
    const worldMs = 5 * HOUR_MS + 12 * 60_000 + 34_000; // 12:34 into an hour
    expect(busClockMs({ gameMs, worldMs, isRealTime: false })).toBe(jstMs(2026, 12, 4, 17, 12, 34));
  });

  it("at 60× moves 1 s a tick while the game moment moves 60 s, and jumps only when the hour turns or the minutes wrap", () => {
    // 08:59:30 JST; the world clock 59:30 into its hour: the hour turns at tick 1, 61, 121 and the
    // world clock's minutes wrap at tick 30 (3,600 s → 0).
    let gameMs = jstMs(2026, 12, 4, 8, 59, 30);
    let worldMs = 3_570_000;
    let prev: ClockSample | null = null;
    const jumps: Array<[number, string | null]> = [];
    for (let tick = 0; tick <= 150; tick++) {
      const busMs = busClockMs({ gameMs, worldMs, isRealTime: false });
      const sample = { busMs, worldMs, isRealTime: false };
      if (isClockJump(prev, sample)) jumps.push([tick, clockJumpKind(prev, sample)]);
      else if (prev) expect(busMs - prev.busMs).toBe(1000);
      prev = sample;
      gameMs += 60_000;
      worldMs += 1000;
    }
    expect(jumps).toEqual([
      [1, "hour_turn"],
      [30, "minute_wrap"],
      [61, "hour_turn"],
      [121, "hour_turn"],
    ]);
  });

  it("calls a mode change and a tab left in the background a jump, but not a page under load", () => {
    expect(isClockJump(null, at(0, 0))).toBe(false);
    expect(isClockJump(at(0, 0), at(1000, 1000, false))).toBe(true);
    // 300 ms frames: the wall clock moves 1 s while the world moves 0.17 s.
    expect(isClockJump(at(0, 0), at(1000, 170))).toBe(false);
    // Two minutes in the background: the wall clock moves on, the world does not.
    expect(isClockJump(at(0, 0), at(120_000, 50))).toBe(true);
    expect(isClockJump(at(0, 0), at(CLOCK_JUMP_MS, 0))).toBe(false);
  });

  it("names each jump, so a minute wrap (fromH = toH) is not read as no jump", () => {
    expect(clockJumpKind(at(0, 0), at(1000, 1000))).toBeNull();
    expect(clockJumpKind(null, at(0, 0))).toBeNull();
    expect(clockJumpKind(at(0, 0), at(1000, 1000, false))).toBe("mode_change");
    expect(clockJumpKind(at(0, 0, false), at(HOUR_MS + 1000, 1000, false))).toBe("hour_turn");
    expect(clockJumpKind(at(0, 0, false), at(-HOUR_MS + 1000, 1000, false))).toBe("minute_wrap");
    // A preset chosen (夕方 from 朝: about 10 hours) and a tab in the background in リアル時刻.
    expect(clockJumpKind(at(0, 0, false), at(10 * HOUR_MS, 1000, false))).toBe("other");
    expect(clockJumpKind(at(0, 0), at(HOUR_MS, 0))).toBe("other");
  });

  it("reads the date and time in Japan without the machine's time zone", () => {
    // 2026-12-04 15:00 UTC is midnight in Japan.
    expect(jstOf(Date.UTC(2026, 11, 4, 14, 59, 59))).toEqual({ ymd: 20261204, s: 86_399, h: 23 });
    expect(jstOf(Date.UTC(2026, 11, 4, 15, 0, 0))).toEqual({ ymd: 20261205, s: 0, h: 0 });
    expect(jstOf(jstMs(2027, 1, 1, 9, 30))).toEqual({ ymd: 20270101, s: 9.5 * 3600, h: 9 });
  });
});

const entry = (id: string, pattern: number, m: number | null): LedgerEntry => ({
  id,
  source: "timetable",
  pattern,
  profile: 0,
  m,
  stop: 0,
  phase: "running",
  lat: 0,
  lon: 0,
  note: "",
});

/** A reassignment as sorted "bus>trip" pairs. */
const pairsOf = (r: ReturnType<typeof reassign>) => r.kept.map((k) => `${k.busId}>${k.entryId}`).toSorted();

describe("reassign: the buses shown onto the new trips", () => {
  it("keeps a bus on its own trip while that is within REASSIGN_M, before matching the others", () => {
    const shown: ShownBus[] = [
      { id: "a", pattern: 0, m: 1000 },
      { id: "b", pattern: 0, m: 1100 },
    ];
    // b's own trip "b" is 400 m off; "x" is nearer to both, and a takes it.
    const result = reassign(shown, [entry("b", 0, 1500), entry("x", 0, 1050)]);
    expect(result.kept).toEqual(
      expect.arrayContaining([
        { busId: "b", entryId: "b" },
        { busId: "a", entryId: "x" },
      ]),
    );
    expect(result.detached).toEqual([]);
  });

  it("matches one to one by distance on the same pattern, within REASSIGN_M, and detaches the rest", () => {
    const shown: ShownBus[] = [
      { id: "a", pattern: 0, m: 1000 },
      { id: "b", pattern: 0, m: 1010 },
      { id: "c", pattern: 1, m: 1000 },
      { id: "d", pattern: 0, m: 5000 },
    ];
    const result = reassign(shown, [entry("x", 0, 1020), entry("y", 1, 1000 + REASSIGN_M + 1)]);
    expect(result.kept).toEqual([{ busId: "b", entryId: "x" }]);
    expect(result.detached.toSorted()).toEqual(["a", "c", "d"]);
  });

  it("gives the same result whatever order the buses and trips come in", () => {
    const shown: ShownBus[] = [
      { id: "a", pattern: 0, m: 1000 },
      { id: "b", pattern: 0, m: 1400 },
      { id: "c", pattern: 0, m: 1800 },
    ];
    const entries = [entry("x", 0, 1200), entry("y", 0, 1600), entry("z", 0, 2000)];
    expect(pairsOf(reassign(shown, entries))).toEqual(
      pairsOf(reassign(shown.toReversed(), entries.toReversed())),
    );
  });

  it("brings in no bus without a reference, at its last stop, or within SPAWN_GAP_M of one shown on its pattern", () => {
    const shown: ShownBus[] = [{ id: "a", pattern: 0, m: 1000 }];
    expect(isSpawnable(entry("n", 0, null), shown)).toBe(false);
    expect(isSpawnable({ ...entry("e", 0, 3000), phase: "arrived" }, shown)).toBe(false);
    expect(isSpawnable(entry("x", 0, 1000 + SPAWN_GAP_M - 1), shown)).toBe(false);
    expect(isSpawnable(entry("x", 0, 1000 + SPAWN_GAP_M), shown)).toBe(true);
    expect(isSpawnable(entry("x", 1, 1000), shown)).toBe(true);
  });

  it("does not bring in a trip a bus shown already follows, however far behind it the bus is", () => {
    // Bus "a" is 450 m behind its own trip (beyond SPAWN_GAP_M, within REASSIGN_M): no twin.
    const shown: ShownBus[] = [{ id: "a", pattern: 0, m: 1000 }];
    expect(isSpawnable(entry("a", 0, 1450), shown)).toBe(false);
    expect(isSpawnable(entry("b", 0, 1450), shown)).toBe(true);
  });
});

/**
 * The buses shown follow their trip exactly between jumps (a perfect pilot) and are never taken
 * away; after each jump the ledger reassigns them and brings in the spawnable trips. `useReassign`
 * false is the game without reassign: every bus loses its trip and every trip is brought in.
 */
function run(useReassign: boolean): { counts: number[]; trips: number[]; renamed: number } {
  // 20 poles 4 minutes apart (76 minutes a trip), every 12 minutes: each hour repeats the last. The
  // bus clock starts at 09:04:30 and gains a minute an hour (60 ticks of the world clock), to
  // 14:09:30: no trip starts waiting (xx:10) or leaves the ledger (xx:04:20) in between, so the
  // timetable has the same number of trips at every jump.
  const { network, timetable } = periodicData(20, 12);
  const ledger = new TransitLedger(buildTripIndex(network, timetable));
  let gameMs = jstMs(2026, 12, 7, 9, 0, 30);
  let worldMs = 4.5 * 60_000;
  const read = () => ledger.update({ gameMs, worldMs, isRealTime: false }, null);
  let frame = read();
  const withReference = () => frame.entries.filter((e) => e.m !== null && e.phase !== "arrived");
  let shown: ShownBus[] = withReference().map((e) => ({ id: e.id, pattern: e.pattern, m: e.m }));
  const counts = [shown.length];
  const trips = [shown.length];
  let renamed = 0;
  for (let jump = 0; jump < 5; jump++) {
    // Tick a second at a time until the hour turns (60 ticks at 60×).
    do {
      gameMs += 60_000;
      worldMs += 1000;
      frame = read();
      const byId = new Map(frame.entries.map((e) => [e.id, e]));
      if (!frame.jump) shown = shown.map((b) => ({ ...b, m: byId.get(b.id)?.m ?? b.m }));
    } while (!frame.jump);
    if (useReassign) {
      const result = ledger.reassign(shown, frame);
      const next = new Map(result.kept.map((k) => [k.busId, k.entryId]));
      renamed += result.kept.filter((k) => k.busId !== k.entryId).length;
      shown = shown.map((b) => ({ ...b, id: next.get(b.id) ?? `detached:${b.id}` }));
      for (const e of frame.entries) {
        const isTaken = shown.some((b) => b.id === e.id);
        if (!isTaken && isSpawnable(e, shown)) shown.push({ id: e.id, pattern: e.pattern, m: e.m });
      }
    } else {
      shown = shown.map((b) => ({ ...b, id: `detached:${b.id}` }));
      for (const e of frame.entries) {
        if (e.m !== null && e.phase !== "arrived") shown.push({ id: e.id, pattern: e.pattern, m: e.m });
      }
    }
    counts.push(shown.length);
    trips.push(withReference().length);
  }
  return { counts, trips, renamed };
}

describe("TransitLedger at 60×: the hour turns five times", () => {
  it("keeps the number of buses shown through five reassignments, each bus onto a new trip", () => {
    capture();
    const { counts, trips, renamed } = run(true);
    expect(counts[0]).toBeGreaterThan(3);
    expect(new Set(trips)).toEqual(new Set([counts[0]]));
    expect(counts).toEqual(trips);
    expect(renamed).toBeGreaterThanOrEqual(counts[0] * 5);
    const jumps = lines.filter((l) => l.event === "transit_clock_jump");
    expect(jumps).toHaveLength(5);
    expect(jumps[0]).toMatchObject({
      kind: "hour_turn",
      fromH: 9,
      toH: 10,
      leapS: 3600,
      kept: counts[0],
      detached: 0,
    });
    expect(lines.filter((l) => l.event === "log_schema_invalid")).toEqual([]);
  });

  it("would add the trips' buses at every jump without reassign (what the test above rules out)", () => {
    const { counts } = run(false);
    expect(counts[5]).toBeGreaterThan(counts[0] * 5);
  });
});

describe("src/transit/ reads no clock of its own (source check)", () => {
  it("calls neither Date.now(), performance.now() nor new Date() without a time", () => {
    const files = sourceFiles("src").filter((f) => f.path.startsWith("src/transit/"));
    expect(files.map((f) => f.path)).toContain("src/transit/ledger.ts");
    const reads = files
      .map(
        (f) =>
          [f.path, f.code.match(/\b(?:performance|Date)\.now\(\)|new Date\(\s*\)/g)?.length ?? 0] as const,
      )
      .filter(([, n]) => n > 0);
    expect(reads).toEqual([]);
  });
});
