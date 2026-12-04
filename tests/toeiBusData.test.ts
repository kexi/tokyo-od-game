import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildToeiBus,
  gapCost,
  haversineM,
  metaOf,
  placeStops,
  readTables,
  STOP_FAR_M,
  tooFastStretches,
  type GtfsTables,
} from "../scripts/toei-bus";
import {
  decodeLine,
  TOEI_BUS_DIR,
  TOEI_BUS_FILES,
  ToeiBusMetaSchema,
  ToeiBusNetworkSchema,
  ToeiBusTimetableSchema,
  TOO_FAST_KMH,
  toeiBusProblems,
  tripClock,
} from "../src/transit/data";

const DIR = join(import.meta.dirname, "..", "public", TOEI_BUS_DIR);
/** GitHub Pages serves each file whole; 1.5 MB keeps one fetch per file reasonable (design §3.8). */
const MAX_BYTES = 1_500_000;

const csv = (rows: string[]) => Buffer.from(`﻿${rows.join("\r\n")}\r\n`);

/**
 * A feed small enough to read: a straight 1.1 km route north (S1-1) whose middle pole stands ~72 m
 * off the line, a square loop that starts and ends at the same pole (S2-1), a shape south of the
 * wards (S3-1), a trip without a shape, a service that exists only in calendar_dates (H), a trip
 * past midnight and a trip of S1-1 that skips the middle pole.
 */
function fixture(overrides: Partial<Record<string, string[]>> = {}): GtfsTables {
  const files: Record<string, string[]> = {
    "feed_info.txt": [
      "feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date,feed_version",
      "東京都交通局,https://www.kotsu.metro.tokyo.jp/,ja,20261201,20291201,20261201_000000",
    ],
    "calendar.txt": [
      "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date",
      "W,1,1,1,1,1,0,0,20261201,20291201",
      "S,0,0,0,0,0,1,0,20261201,20291201",
    ],
    "calendar_dates.txt": ["service_id,date,exception_type", "W,20261231,2", "H,20261231,1"],
    "routes.txt": [
      "route_id,agency_id,route_short_name,route_long_name,route_type",
      "R1,A,都０１,,3",
      "R2,A,,環状,3",
    ],
    "stops.txt": [
      "stop_id,stop_name,stop_lat,stop_lon",
      "P1,一,35.680000,139.700000",
      "P2,二,35.685000,139.700800",
      "P3,三,35.690000,139.700000",
      "L1,角,35.680000,139.710000",
      "L2,東,35.680000,139.712000",
      "L3,北東,35.682000,139.712000",
      "Q1,南,35.000000,139.700000",
      "Q2,南二,35.001000,139.700000",
    ],
    "shapes.txt": [
      "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence",
      // Out of order on purpose: the sequence, not the row order, makes the line.
      "S1-1,35.685000,139.700000,3",
      "S1-1,35.680000,139.700000,1",
      "S1-1,35.682500,139.700000,2",
      "S1-1,35.687500,139.700000,4",
      "S1-1,35.690000,139.700000,5",
      "S2-1,35.680000,139.710000,1",
      "S2-1,35.680000,139.712000,2",
      "S2-1,35.682000,139.712000,3",
      "S2-1,35.682000,139.710000,4",
      "S2-1,35.680000,139.710000,5",
      "S3-1,35.000000,139.700000,1",
      "S3-1,35.001000,139.700000,2",
    ],
    "trips.txt": [
      "route_id,service_id,trip_id,trip_headsign,shape_id",
      "R1,W,S1-1-W-0800,三,S1-1",
      "R1,W,S1-1-W-0830,三,S1-1",
      "R1,W,S1-1-W-2410,三,S1-1",
      "R1,W,S1-1-W-0900,三,S1-1",
      "R1,H,S1-1-H-0900,三,S1-1",
      "R2,W,S2-1-W-0700,角,S2-1",
      "R1,W,S3-1-W-0700,南二,S3-1",
      "R1,W,X-W-0700,三,",
    ],
    "stop_times.txt": [
      "trip_id,arrival_time,departure_time,stop_id,stop_sequence",
      "S1-1-W-0800,08:00:00,08:00:00,P1,1",
      "S1-1-W-0800,08:02:00,08:02:00,P2,2",
      "S1-1-W-0800,08:05:00,08:05:00,P3,3",
      "S1-1-W-0830,08:30:00,08:30:00,P1,1",
      // Rows out of stop_sequence order: sorted by the number, not the text ("10" < "2").
      "S1-1-W-0830,08:35:00,08:35:00,P3,10",
      "S1-1-W-0830,08:32:00,08:32:00,P2,2",
      "S1-1-W-2410,24:10:00,24:10:00,P1,1",
      "S1-1-W-2410,24:12:00,24:12:00,P2,2",
      "S1-1-W-2410,24:15:00,24:15:00,P3,3",
      // The same shape skipping the middle pole: a second pattern of S1-1.
      "S1-1-W-0900,09:00:00,09:00:00,P1,1",
      "S1-1-W-0900,09:05:00,09:05:00,P3,3",
      "S1-1-H-0900,09:00:00,09:00:00,P1,1",
      "S1-1-H-0900,09:03:00,09:03:00,P2,2",
      "S1-1-H-0900,09:06:00,09:06:00,P3,3",
      "S2-1-W-0700,07:00:00,07:00:00,L1,1",
      "S2-1-W-0700,07:02:00,07:02:00,L2,2",
      "S2-1-W-0700,07:03:00,07:03:00,L3,3",
      "S2-1-W-0700,07:06:00,07:06:00,L1,4",
      "S3-1-W-0700,07:00:00,07:00:00,Q1,1",
      "S3-1-W-0700,07:02:00,07:02:00,Q2,2",
      "X-W-0700,07:00:00,07:00:00,P1,1",
      "X-W-0700,07:05:00,07:05:00,P3,2",
    ],
    ...overrides,
  };
  return readTables(new Map(Object.entries(files).map(([name, rows]) => [name, csv(rows ?? [])])));
}

const inWards = (lat: number) => lat > 35.5;

describe("the builder (scripts/toei-bus.ts) on a small GTFS feed", () => {
  const built = buildToeiBus(fixture(), inWards);
  const { network, timetable } = built;

  it("drops the trips without a shape and the shapes (and trips) outside the 23 wards", () => {
    expect(built.counts).toEqual({
      trips: 8,
      tripsWithoutShape: 1,
      shapes: 3,
      shapesOutside: 1,
      tripsOutside: 1,
      stopTimes: 22,
    });
    expect(network.patterns.map((p) => p.shape)).toEqual(["S1-1", "S1-1", "S2-1"]);
    expect(network.poles.map((p) => p[0])).toEqual(["L1", "L2", "L3", "P1", "P2", "P3"]);
  });

  it("writes files the schemas accept and that are consistent across them", () => {
    expect(() => ToeiBusNetworkSchema.parse(network)).not.toThrow();
    expect(() => ToeiBusTimetableSchema.parse(timetable)).not.toThrow();
    expect(toeiBusProblems(network, timetable)).toEqual([]);
  });

  it("keeps each shape's points in shape_pt_sequence order, as 1e-6 degree deltas", () => {
    const s1 = network.patterns[0];
    expect(decodeLine(s1.line)).toEqual([
      [35.68, 139.7],
      [35.6825, 139.7],
      [35.685, 139.7],
      [35.6875, 139.7],
      [35.69, 139.7],
    ]);
    expect(s1.line.slice(0, 4)).toEqual([35_680_000, 139_700_000, 2500, 0]);
  });

  it("names the route by its short name (long name, then id, when empty) and keeps the headsign", () => {
    expect(network.routes).toEqual(["都０１", "環状"]);
    expect(network.patterns.map((p) => [p.route, p.headsign])).toEqual([
      [0, "三"],
      [0, "三"],
      [1, "角"],
    ]);
  });

  it("gives a shape's most-run sequence of poles the shape_id and the others <shape_id>~2", () => {
    expect(network.patterns.map((p) => p.id)).toEqual(["S1-1", "S1-1~2", "S2-1"]);
    const poleIds = (k: number) => network.patterns[k].stops.map((s) => network.poles[s][0]);
    expect(poleIds(0)).toEqual(["P1", "P2", "P3"]);
    expect(poleIds(1)).toEqual(["P1", "P3"]);
    expect(network.patterns[1].line).toEqual(network.patterns[0].line);
  });

  it("places each stop along its line, never behind the stop before", () => {
    const [s1, , s2] = network.patterns;
    const len = haversineM(35.68, 139.7, 35.69, 139.7);
    expect(s1.stopM[0]).toBe(0);
    expect(s1.stopM[1]).toBeCloseTo(len / 2, 0);
    expect(s1.stopM[2]).toBeCloseTo(len, 0);
    // The loop calls at L1 first and last: the last call is the end of the line, not its start.
    expect(s2.stops[0]).toBe(s2.stops[3]);
    expect(s2.stopM[0]).toBe(0);
    expect(s2.stopM[3]).toBeGreaterThan(700);
    for (const p of network.patterns) {
      expect(p.stopM.every((m, k) => k === 0 || m >= p.stopM[k - 1])).toBe(true);
    }
  });

  it("reports a pole farther than STOP_FAR_M from its line", () => {
    expect(built.far).toHaveLength(1);
    expect(built.far[0]).toMatchObject({ patternId: "S1-1", stopId: "P2", stopIndex: 1 });
    expect(built.far[0].distM).toBeGreaterThan(STOP_FAR_M);
    expect(built.far[0].distM).toBeLessThan(80);
    // Every stretch of the small feed fits its minutes.
    expect(built.tooFast).toEqual([]);
  });

  it("folds trips with the same minutes between stops into one profile per pattern", () => {
    expect(timetable.profiles).toEqual([
      [0, [2, 3]],
      [0, [3, 3]],
      [1, [5]],
      [2, [2, 1, 3]],
    ]);
    for (const [pattern, deltas] of timetable.profiles) {
      expect(deltas).toHaveLength(network.patterns[pattern].stops.length - 1);
    }
  });

  it("lists each service's trips by start minute, past midnight beyond 1440", () => {
    expect(timetable.services).toEqual(["H", "W"]);
    expect(timetable.trips).toEqual([
      [1, 540],
      [3, 420, 0, 480, 0, 510, 2, 540, 0, 1450],
    ]);
    expect(tripClock(1450)).toBe("2410");
  });

  it("keeps the calendar with a Date#getDay() mask, and the services that only calendar_dates adds", () => {
    // S has no trips, so it is not written; H has no calendar row but trips and an exception.
    expect(timetable.calendar).toEqual([[1, 0b0111110, 20261201, 20291201]]);
    expect(timetable.exceptions).toEqual({ "20261231": [[0], [1]] });
  });

  it("stops when a shape's trips run on different routes", () => {
    const tables = fixture();
    for (const t of tables.trips) if (t.trip_id === "S1-1-W-0830") t.route_id = "R2";
    expect(() => buildToeiBus(tables, inWards)).toThrow(/on another route/);
  });

  it("stops when a trip_id is not shape-service-HHMM", () => {
    const tables = fixture();
    for (const r of tables.stopTimes) {
      if (r.trip_id === "S1-1-W-0800" && r.stop_sequence === "1") r.departure_time = "07:59:00";
    }
    expect(() => buildToeiBus(tables, inWards)).toThrow(/not shape-service-HHMM/);
  });

  it("checks the feed's publisher for meta.json", () => {
    const meta = metaOf(fixture(), "0".repeat(64), "2026-12-04T00:00:00.000Z");
    expect(ToeiBusMetaSchema.parse(meta)).toMatchObject({
      feedVersion: "20261201_000000",
      feedStart: 20261201,
      feedEnd: 20291201,
    });
    const other = fixture({
      "feed_info.txt": [
        "feed_publisher_name,feed_start_date,feed_end_date,feed_version",
        "どこかのバス,20261201,20291201,x",
      ],
    });
    expect(() => metaOf(other, "0".repeat(64), "2026-12-04T00:00:00.000Z")).toThrow(/publisher/);
  });
});

/** [lat, lon] of a point `x` m east and `y` m north of 35.68, 139.70. */
const at = (x: number, y: number): [number, number] => [
  35.68 + y / 111_195,
  139.7 + x / (111_195 * Math.cos((35.68 * Math.PI) / 180)),
];

describe("placeStops", () => {
  it("holds a stop at the place of the stop before when every place of it lies behind", () => {
    const line: Array<[number, number]> = [
      [35.68, 139.7],
      [35.69, 139.7],
    ];
    const placed = placeStops(line, [
      [35.689, 139.7],
      [35.681, 139.7],
    ]);
    expect(placed[1].m).toBe(placed[0].m);
    expect(placed[1].distM).toBeGreaterThan(800);
  });

  // A street run out 1 km east and back 10 m to the north (04001-3): pole X stands between the two
  // passes, 5.5 m from the outbound one and 4.5 m from the return, so the distance from the line
  // alone takes the return pass.
  const outAndBack = [at(0, 0), at(1000, 0), at(1000, 10), at(0, 10)];
  const outAndBackStops = [at(0, -2), at(450, -2), at(600, 5.5), at(200, 12)];

  it("puts a pole passed twice by an out-and-back line on the pass its neighbours agree with", () => {
    const placed = placeStops(outAndBack, outAndBackStops);
    expect(placed[2].distM).toBeCloseTo(5.5, 0);
    // Out at 600 m (150 m after the pole before, which stands 150 m away), not back at 1,410 m.
    expect(placed[2].m).toBeCloseTo(600, -1);
    expect(placed[3].m).toBeCloseTo(1810, -1);
  });

  it("still takes the outbound pass when the timetable gives the next stretch the time for the far end", () => {
    const placed = placeStops(outAndBack, outAndBackStops, [1, 0, 4]);
    expect(placed[2].m).toBeCloseTo(600, -1);
  });

  // A line that loops round a block within 150 m of pole P, passing it at 50 m and again at 295 m,
  // with pole R on the far side of the loop between the two passes.
  const loop = [at(0, 0), at(0, 100), at(60, 100), at(60, 40), at(-5, 40), at(-5, 300)];
  const loopStops = [at(2, 0), at(63, 70), at(3, 50), at(-8, 280)];

  it("keeps both passes of a small loop as candidates, so a pole after the loop takes the second", () => {
    const placed = placeStops(loop, loopStops);
    expect(placed[1].m).toBeCloseTo(190, -1);
    // The first pass (50 m, 3 m away) lies behind R; the second (295 m, 8 m away) is the stop.
    expect(placed[2].m).toBeCloseTo(295, -1);
    expect(placed[2].distM).toBeCloseTo(8, 0);
    expect(placed[3].m).toBeGreaterThan(placed[2].m);
  });

  it("prices a gap by how far it strays from the straight line and the minutes", () => {
    expect(gapCost(300, 250)).toBe(0);
    expect(gapCost(2000, 250)).toBeGreaterThan(gapCost(1000, 250));
    // One long gap costs less than two stretched ones with the same total excess.
    expect(gapCost(4467, 355) + gapCost(188, 187)).toBeLessThan(gapCost(3894, 355) + gapCost(761, 187));
    // A gap the minutes explain costs nothing beyond the light pull to the minutes.
    expect(gapCost(1500, 250, 5)).toBeLessThan(gapCost(1500, 250));
    // Shorter than the straight line is impossible.
    expect(gapCost(400, 400)).toBe(0);
    expect(gapCost(100, 400)).toBeGreaterThan(40);
  });
});

/** A two-stop pattern whose stops lie `gapM` apart along its line. */
const twoStopPattern = (gapM: number) => ({
  id: "X-1",
  shape: "X-1",
  route: 0,
  headsign: "",
  line: [0, 0, 1, 1],
  stops: [0, 1],
  stopM: [0, gapM],
});

describe("tooFastStretches", () => {
  const poles: Array<[string, number, number]> = [
    ["A", 35.68, 139.7],
    ["B", 35.69, 139.7],
  ];

  it("reports a stretch longer than its minutes + 1 allow at TOO_FAST_KMH, with the trips", () => {
    const found = tooFastStretches([twoStopPattern(2380)], poles, [[0, [1]]], [15]);
    expect(found).toEqual([
      {
        patternId: "X-1",
        fromStopId: "A",
        toStopId: "B",
        stopIndex: 0,
        gapM: 2380,
        scheduledS: 60,
        speedKmh: 71.4,
        trips: 15,
      },
    ]);
    expect(found[0].speedKmh).toBeGreaterThan(TOO_FAST_KMH);
  });

  it("lets 波01's tunnel stretch through (2,867 m in 2 minutes)", () => {
    expect(tooFastStretches([twoStopPattern(2867)], poles, [[0, [2]]], [176])).toEqual([]);
  });

  it("adds up the trips of every too-fast profile of the same stretch", () => {
    const found = tooFastStretches(
      [twoStopPattern(3000)],
      poles,
      [
        [0, [1]],
        [0, [0]],
        [0, [5]],
      ],
      [3, 4, 9],
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ scheduledS: 0, trips: 7 });
  });
});

const read = (name: string): unknown => JSON.parse(readFileSync(join(DIR, name), "utf8"));

describe("the shipped data (public/data/toei-bus)", () => {
  const meta = ToeiBusMetaSchema.parse(read("meta.json"));
  const network = ToeiBusNetworkSchema.parse(read("network.json"));
  const timetable = ToeiBusTimetableSchema.parse(read("timetable.json"));

  it("keeps every file within 1.5 MB", () => {
    for (const name of TOEI_BUS_FILES) {
      expect(existsSync(join(DIR, name)), name).toBe(true);
      expect(statSync(join(DIR, name)).size, name).toBeLessThanOrEqual(MAX_BYTES);
    }
  });

  it("names its feed and credit", () => {
    expect(meta.source.license).toBe("CC BY 4.0");
    expect(meta.source.publisher).toBe("東京都交通局・公共交通オープンデータ協議会");
    expect(meta.feedStart).toBeLessThanOrEqual(meta.feedEnd);
  });

  it("has stopM never decreasing within each pattern, one per stop", () => {
    for (const p of network.patterns) {
      expect(p.stopM, p.id).toHaveLength(p.stops.length);
      const back = p.stopM.findIndex((m, k) => k > 0 && m < p.stopM[k - 1]);
      expect(back, p.id).toBe(-1);
    }
  });

  it("has one gap per pair of stops in every profile", () => {
    for (const [pattern, deltas] of timetable.profiles) {
      expect(deltas.length).toBe(network.patterns[pattern].stops.length - 1);
    }
  });

  it("has unique keys and indices in range across the two files", () => {
    expect(toeiBusProblems(network, timetable)).toEqual([]);
  });
});
