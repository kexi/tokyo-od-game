import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addDays, calendarSpan, servicesOn } from "../src/transit/calendar";
import {
  TOEI_BUS_DIR,
  ToeiBusNetworkSchema,
  ToeiBusTimetableSchema,
  TOO_FAST_KMH,
  isTooFast,
  stretchKmh,
} from "../src/transit/data";
import { timetableEntries } from "../src/transit/ledger";
import {
  AFTER_END_S,
  BEFORE_START_S,
  isTripLive,
  placeAt,
  stopSeconds,
  tooFastStretches,
} from "../src/transit/schedule";
import { buildTripIndex } from "../src/transit/tripIndex";
import { tooFastStretches as tooFastStretchesOfBuild } from "../scripts/toei-bus";
import { jstMs, smallNetwork, smallTimetable } from "./transitFixture";

/**
 * The 都営バス calendar (src/transit/calendar.ts), the timetable position (schedule.ts) and the
 * ledger's timetable entries (ledger.ts timetableEntries). What these guarantee: the services of a
 * day follow calendar.txt, calendar_dates and the 祝日 rule; a trip's reference position never goes
 * back, gives stops that share a minute their place by distance, and exists only from 120 s before
 * its first stop to 20 s after its last; a stretch too fast for the timetable gives no reference.
 */

describe("servicesOn: the services of a service day", () => {
  const timetable = smallTimetable();
  const names = (ymd: number) => servicesOn(timetable, ymd).services.map((s) => timetable.services[s]);

  it("runs the weekday, Saturday and Sunday rows on their days", () => {
    expect(names(20261207)).toEqual(["W"]); // Monday
    expect(names(20261211)).toEqual(["W"]); // Friday
    expect(names(20261205)).toEqual(["S"]); // Saturday
    expect(names(20261206)).toEqual(["U"]); // Sunday
  });

  it("applies calendar_dates: removes and adds services on their day only", () => {
    expect(names(20261231)).toEqual(["X"]); // Thursday: W removed, X added
    expect(names(20261230)).toEqual(["W"]);
  });

  it("runs the Sunday services on a 祝日 without calendar_dates (成人の日 2027-01-11, a Monday)", () => {
    const day = servicesOn(timetable, 20270111);
    expect(day.holiday).toBe(true);
    expect(day.weekday).toBe(1);
    expect(day.runsAs).toBe(0);
    expect(names(20270111)).toEqual(["U"]);
  });

  it("follows calendar_dates and not the Sunday rule on a 祝日 that has them (元日 2027-01-01, a Friday)", () => {
    const day = servicesOn(timetable, 20270101);
    expect(day.holiday).toBe(true);
    expect(day.hasExceptions).toBe(true);
    expect(names(20270101)).toEqual(["W", "X"]);
  });

  it("past the calendar's end, keeps running by weekday and says it has expired", () => {
    const monday = servicesOn(timetable, 20280103);
    expect(monday.expired).toBe(true);
    expect(names(20280103)).toEqual(["W"]);
    expect(names(20280108)).toEqual(["S"]);
    expect(names(20280109)).toEqual(["U"]);
    expect(servicesOn(timetable, 20271231).expired).toBe(false);
  });

  it("before the calendar's start, runs by weekday without calling it expired", () => {
    const day = servicesOn(timetable, 20261130);
    expect(day.expired).toBe(false);
    expect(names(20261130)).toEqual(["W"]);
  });

  it("steps dates across months and years (addDays)", () => {
    expect(addDays(20261231, 1)).toBe(20270101);
    expect(addDays(20270301, -1)).toBe(20270228);
    expect(addDays(20280301, -1)).toBe(20280229);
  });
});

describe("stopSeconds and placeAt: the reference position by the timetable", () => {
  it("puts a minute's first stop at the minute and the stops sharing it by distance to the next node", () => {
    // Stops 0, 1, 2 at minute 0, stop 3 at minute 2: 1 and 2 at 100 and 300 of 600 m → 20 s and 60 s.
    expect(stopSeconds([0, 100, 300, 600], [0, 0, 2])).toEqual([0, 20, 60, 120]);
  });

  it("reaches stops that share the last minute at the median scheduled speed (3.4 m/s)", () => {
    expect(stopSeconds([0, 340, 680], [1, 0])).toEqual([0, 60, 160]);
  });

  it("never goes back, from waiting at the first stop to arriving at the last", () => {
    const stopM = [0, 120, 120, 500, 900, 905, 1400];
    const deltas = [1, 0, 2, 0, 0, 3];
    const seconds = stopSeconds(stopM, deltas);
    const flags = tooFastStretches(stopM, deltas);
    let last = -Infinity;
    for (let t = -60; t <= seconds[seconds.length - 1] + 60; t += 0.5) {
      const place = placeAt(stopM, seconds, flags, t);
      expect(place.m).toBeGreaterThanOrEqual(last);
      last = place.m;
    }
    expect(placeAt(stopM, seconds, flags, -1)).toMatchObject({ m: 0, phase: "waiting", stop: 0 });
    expect(placeAt(stopM, seconds, flags, 1e6)).toMatchObject({ m: 1400, phase: "arrived", stop: 6 });
  });

  it("passes a stop sharing a minute at its distance's share of the node span", () => {
    // Stop 1 (100 m of 600 m) is reached at 20 s; at 10 s the bus is halfway to it.
    const seconds = stopSeconds([0, 100, 300, 600], [0, 0, 2]);
    expect(placeAt([0, 100, 300, 600], seconds, [false, false, false], 10)).toMatchObject({ m: 50, stop: 0 });
    expect(placeAt([0, 100, 300, 600], seconds, [false, false, false], 90)).toMatchObject({
      m: 450,
      stop: 2,
    });
  });

  it("flags a stretch too fast for its minutes and shares the node span by the poles' straight distance there", () => {
    // 04001-3 in feed 20261204: 187 m to the next pole, then 4,467 m along the shape where the poles are
    // 355 m apart, both in one 2-minute span.
    const stopM = [0, 187, 187 + 4467];
    const deltas = [0, 2];
    expect(tooFastStretches(stopM, deltas)).toEqual([false, true]);
    const byLine = stopSeconds(stopM, deltas);
    const byPoles = stopSeconds(stopM, deltas, [187, 355]);
    expect(byLine[1]).toBeLessThan(5); // 187 m in under 5 s: 140 km/h
    expect(byPoles[1]).toBeCloseTo((187 / (187 + 355)) * 120, 6);
    expect(placeAt(stopM, byPoles, [false, true], 80).tooFast).toBe(true);
    expect(placeAt(stopM, byPoles, [false, true], 20).tooFast).toBe(false);
  });

  it("uses one too-fast rule with the build: gapM over (minutes + 1) above TOO_FAST_KMH", () => {
    expect(stretchKmh(2867, 2)).toBeCloseTo(57.3, 1); // 波01's tunnel: real, not flagged
    expect(isTooFast(2867, 2)).toBe(false);
    expect(isTooFast(2380, 1)).toBe(true); // 01201-2: 71.4 km/h
    expect(isTooFast((TOO_FAST_KMH / 3.6) * 60 + 1, 0)).toBe(true);
  });

  it("keeps a trip from BEFORE_START_S before its first stop to AFTER_END_S after its last", () => {
    expect(isTripLive(1000, 600, 1000 - BEFORE_START_S)).toBe(true);
    expect(isTripLive(1000, 600, 1000 - BEFORE_START_S - 1)).toBe(false);
    expect(isTripLive(1000, 600, 1600 + AFTER_END_S)).toBe(true);
    expect(isTripLive(1000, 600, 1600 + AFTER_END_S + 1)).toBe(false);
  });
});

describe("timetableEntries: the trips running at the bus clock", () => {
  const index = buildTripIndex(smallNetwork(), smallTimetable());
  const ids = (ms: number) => timetableEntries(index, ms).entries.map((e) => e.id);

  it("lists a trip from 120 s before its first stop, waiting there, to 20 s after its last", () => {
    // 00001-1-W-0800 runs profile 0: 8 minutes, 08:00–08:08 on Monday 2026-12-07.
    expect(ids(jstMs(2026, 12, 7, 7, 57, 59))).not.toContain("00001-1-W-0800");
    const waiting = timetableEntries(index, jstMs(2026, 12, 7, 7, 58, 0)).entries.find(
      (e) => e.id === "00001-1-W-0800",
    );
    expect(waiting).toMatchObject({ phase: "waiting", m: 0, stop: 0, source: "timetable" });
    const arrived = timetableEntries(index, jstMs(2026, 12, 7, 8, 8, 20)).entries.find(
      (e) => e.id === "00001-1-W-0800",
    );
    expect(arrived?.phase).toBe("arrived");
    expect(ids(jstMs(2026, 12, 7, 8, 8, 21))).not.toContain("00001-1-W-0800");
  });

  it("gives the pattern's place and the HUD's line, on the line's own coordinates", () => {
    const entry = timetableEntries(index, jstMs(2026, 12, 7, 8, 1, 0)).entries.find(
      (e) => e.id === "00001-1-W-0800",
    );
    const network = smallNetwork();
    const half = network.patterns[0].stopM[1] / 2;
    expect(entry?.m).toBeCloseTo(half, 6);
    expect(entry?.stop).toBe(0);
    expect(entry?.note).toBe("都０１ 五丁目");
    expect(entry?.lat).toBeCloseTo(35.6815, 4);
    expect(entry?.lon).toBeCloseTo(139.7, 6);
  });

  it("finds a trip past 24:00 on the next calendar day, from the day before's services", () => {
    // 00001-1-W-2410 is Monday 2026-12-07's service, running at 00:10 on Tuesday the 8th.
    expect(ids(jstMs(2026, 12, 8, 0, 12))).toContain("00001-1-W-2410");
    // Saturday 00:12 belongs to Friday's service day, which runs W too.
    expect(ids(jstMs(2026, 12, 12, 0, 12))).toContain("00001-1-W-2410");
    // Sunday 00:12 belongs to Saturday's (S only): no W trip.
    expect(ids(jstMs(2026, 12, 13, 0, 12))).not.toContain("00001-1-W-2410");
  });

  it("runs Sunday trips on a 祝日 without calendar_dates", () => {
    expect(ids(jstMs(2027, 1, 11, 11, 42))).toEqual(["00001-1-U-1140"]);
  });

  it("says the calendar has expired past its end", () => {
    expect(timetableEntries(index, jstMs(2028, 1, 3, 8, 1)).expired).toBe(true);
    expect(timetableEntries(index, jstMs(2028, 1, 3, 8, 1)).entries.map((e) => e.id)).toContain(
      "00001-1-W-0800",
    );
    expect(timetableEntries(index, jstMs(2027, 12, 31, 8, 1)).expired).toBe(false);
  });
});

/**
 * The bundled data changes each time it is rebuilt (just make-toei-bus-data), so these check the
 * shape of what the schedule makes of it, not today's numbers (knowledge/toei-bus-gtfs.md 落とし穴 2).
 * The stretches flagged in feed 20261204 and the fastest reference are in knowledge/transit-buses.md.
 */
describe("the bundled data (public/data/toei-bus) under the schedule", () => {
  const dir = join(import.meta.dirname, "..", "public", TOEI_BUS_DIR);
  const network = ToeiBusNetworkSchema.parse(JSON.parse(readFileSync(join(dir, "network.json"), "utf8")));
  const timetable = ToeiBusTimetableSchema.parse(
    JSON.parse(readFileSync(join(dir, "timetable.json"), "utf8")),
  );
  const index = buildTripIndex(network, timetable);
  /** "<pattern id>:<stop index>" of every flagged stretch of every profile. */
  const flagged = new Set<string>();
  index.profiles.forEach((p) =>
    p.tooFast.forEach((isFast, k) => {
      if (isFast) flagged.add(`${index.patterns[p.pattern].id}:${k}`);
    }),
  );

  it("flags the same stretches as the build logs (one too-fast rule: scripts/toei-bus.ts tooFastStretches)", () => {
    const tripsOfProfile = timetable.profiles.map(() => 0);
    const logged = tooFastStretchesOfBuild(
      network.patterns,
      network.poles,
      timetable.profiles,
      tripsOfProfile,
    );
    expect([...flagged].toSorted()).toEqual(logged.map((f) => `${f.patternId}:${f.stopIndex}`).toSorted());
  });

  it("never makes the reference jump: every stretch with length takes time", () => {
    for (const p of index.profiles) {
      const stopM = index.patterns[p.pattern].stopM;
      for (let k = 0; k + 1 < stopM.length; k++) {
        const hasLength = stopM[k + 1] - stopM[k] > 0;
        if (hasLength) expect(p.seconds[k + 1] - p.seconds[k]).toBeGreaterThan(0);
      }
    }
  });

  it("gives no reference along a flagged stretch and a map point between its two poles", () => {
    const profile = index.profiles.findIndex((p) => p.tooFast.includes(true));
    if (profile < 0) return; // a feed with no flagged stretch: nothing to check
    const p = index.profiles[profile];
    const stretch = p.tooFast.indexOf(true);
    const service = timetable.trips.findIndex((list) => list.some((v, k) => k % 2 === 0 && v === profile));
    const list = timetable.trips[service];
    const startMin = list[list.findIndex((v, k) => k % 2 === 0 && v === profile) + 1];
    // A day the service runs on, within a year of the feed's start.
    let day = calendarSpan(timetable).start;
    for (let n = 0; n < 366 && !servicesOn(timetable, day).services.includes(service); n++)
      day = addDays(day, 1);
    expect(servicesOn(timetable, day).services).toContain(service);
    const midS = (p.seconds[stretch] + p.seconds[stretch + 1]) / 2;
    const [y, mo, d] = [Math.floor(day / 10000), Math.floor(day / 100) % 100, day % 100];
    const ms = jstMs(y, mo, d, 0) + (startMin * 60 + midS) * 1000;
    const entry = timetableEntries(index, ms).entries.find(
      (e) => e.pattern === p.pattern && e.profile === profile && e.stop === stretch,
    );
    expect(entry).toBeDefined();
    expect(entry?.m).toBeNull();
    const stops = index.patterns[p.pattern].stops;
    const [, aLat, aLon] = network.poles[stops[stretch]];
    const [, bLat, bLon] = network.poles[stops[stretch + 1]];
    expect(entry?.lat).toBeCloseTo((aLat + bLat) / 2, 4);
    expect(entry?.lon).toBeCloseTo((aLon + bLon) / 2, 4);
  });

  it("measures each line at least as long as its last stop (map points never run off the line)", () => {
    for (const p of index.patterns) {
      expect(p.stopM[p.stopM.length - 1] - p.pointM[p.pointM.length - 1]).toBeLessThan(0.5);
    }
  });
});
