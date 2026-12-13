import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  aggregate,
  HOURS,
  readIntersection,
  readSection,
  readTrack,
  renderTable,
} from "../scripts/bicycle-volume";
import {
  ALL_BICYCLE_HOURLY,
  allBicycleShapeAt,
  pavementBicycleCap,
  pavementBicycleChance,
  ROADWAY_BICYCLE_HOURLY,
  ROADWAY_BICYCLE_SCALE,
  roadwayBicycleShapeAt,
  roadwayBicycleTarget,
  streetBicycles,
} from "../src/world/bicycleVolume";
import {
  ALL_BICYCLE_SHAPE,
  BICYCLE_TRACK_12H,
  BICYCLE_TRACK_INTERSECTIONS,
  FOUR_WHEEL_BY_HOUR,
  FOUR_WHEEL_SHAPE,
  MOTORBIKE_BY_HOUR,
  MPD_HOURS,
  MPD_INTERSECTIONS,
  MPD_SECTIONS,
  PAVEMENT_BICYCLE_BY_HOUR,
  ROADWAY_BICYCLE_BY_HOUR,
  ROADWAY_BICYCLE_PER_CAR_PCT,
  ROADWAY_BICYCLE_PER_CAR_SPREAD,
  ROADWAY_BICYCLE_SHAPE,
  ROADWAY_SHARE_SPREAD,
  SECTION_FOUR_WHEEL_12H,
  SECTION_ROADWAY_BICYCLE_12H,
} from "../src/world/bicycleVolumeTable";
import {
  BICYCLE_RAIN_SHARE,
  BICYCLES_PER_CAR,
  STREET_LIFE_ASSUMPTIONS,
} from "../src/world/streetLifeAssumptions";

const FIXTURE = join(import.meta.dirname, "fixtures", "mpd");
const fixture = (name: string) => readFileSync(join(FIXTURE, name), "utf8");
const intersection = (id: string) =>
  readIntersection(fixture(`kousaten_0${id}_houkou.csv`), fixture(`kousaten_0${id}_jitensya.csv`));
/** The synthetic fixture: 3 intersections and 1 section, every count doubled at 8時台 (index 1). */
const FIXTURE_INTERSECTIONS = () => ["201", "202", "203"].map(intersection);
const FIXTURE_SECTIONS = () => [readSection(fixture("syuyoudanmen_3001.csv"))];
const FIXTURE_TRACKS = () => [readTrack(fixture("kousaten_0203_jitensyadou.csv"))];
/** A 12-hour list with `normal` in every hour and twice that at 8時台. */
const hours = (normal: number) => HOURS.map((h) => (h === 8 ? 2 * normal : normal));
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** The caps of QUALITY.maxAiCars for the graphics' 「少ない・普通・多い」 (src/device.ts TRAFFIC). */
const CAPS = { few: 10, normal: 22, many: 34 };
/** QUALITY.crowdScale for the same three. */
const CROWD_SCALES = { few: 0.5, normal: 1, many: 1.4 };
/** A game time (ms) at a JST clock reading. */
const jstMs = (hh: number, mm = 0) =>
  new Date(`2026-12-04T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+09:00`).getTime();

describe("reading the police CSVs (scripts/bicycle-volume.ts, on tests/fixtures/mpd)", () => {
  it("sums only the hourly 流入計 rows: the outflows, the 12時間計 rows and the 全方向計 rows are not added again", () => {
    // Hand sums of the fixture: 201 has 50 + 40 cars an hour, 202 twice that, 203 three times; bicycles
    // on the roadway 2 / 6 / 3 and on the pavement 6 / 2 / 9 an hour. Adding the outflow rows as well
    // would double the cars, adding the 12時間計 rows would double everything, adding 全方向計 would
    // double the bicycles.
    const [a, b, c] = FIXTURE_INTERSECTIONS();
    expect(a.fourWheel).toEqual(hours(90));
    expect(b.fourWheel).toEqual(hours(180));
    expect(c.fourWheel).toEqual(hours(270));
    expect(a.motorbike).toEqual(hours(9));
    expect([a.roadway, b.roadway, c.roadway]).toEqual([hours(2), hours(6), hours(3)]);
    expect([a.pavement, b.pavement, c.pavement]).toEqual([hours(6), hours(2), hours(9)]);
    expect(a).toMatchObject({ id: "201", name: "架空一丁目", station: "甲" });
  });

  it("pools the intersections into the hand-summed 12-hour totals", () => {
    const s = aggregate(FIXTURE_INTERSECTIONS(), FIXTURE_SECTIONS());
    expect(s.intersections).toBe(3);
    expect(s.stations).toEqual(["乙", "甲"].sort());
    expect(sum(s.fourWheel)).toBe(7020);
    expect(sum(s.motorbike)).toBe(702);
    expect(sum(s.roadway)).toBe(143);
    expect(sum(s.pavement)).toBe(221);
    expect(s.fourWheel).toEqual(hours(540));
  });

  it("gives each intersection's roadway ratio and roadway share as linear quantiles", () => {
    // Per intersection: roadway ÷ cars 2.22 / 3.33 / 1.11 %, roadway ÷ bicycles 25 / 75 / 25 %.
    const s = aggregate(FIXTURE_INTERSECTIONS(), FIXTURE_SECTIONS());
    expect(s.roadwayPerCarPct.median).toBeCloseTo(200 / 90, 10);
    expect(s.roadwayPerCarPct.p10).toBeCloseTo(100 / 90 + 0.2 * (100 / 90), 10);
    expect(s.roadwayPerCarPct.p90).toBeCloseTo(200 / 90 + 0.8 * (100 / 90), 10);
    expect(s.roadwaySharePct).toEqual({ p10: 25, median: 25, p90: 65 });
  });

  it("reads the sections' hourly rows of both directions, not 昼12時間計 or the 車種構成比 with its −", () => {
    const s = aggregate(FIXTURE_INTERSECTIONS(), FIXTURE_SECTIONS());
    expect(s.sections).toBe(1);
    expect(s.sectionFourWheel).toBe(2600);
    expect(s.sectionRoadway).toBe(182);
  });

  it("reports an intersection whose 全方向計 is not the inflows' sum, and still sums the inflows", () => {
    const s = aggregate(FIXTURE_INTERSECTIONS(), FIXTURE_SECTIONS());
    expect(s.wholeDisagrees).toEqual(["203"]);
    expect(intersection("203").roadway).toEqual(hours(3));
  });

  it("sums a car inflow's outflow rows where its 流入計 is 0 or missing, and reports the intersection", () => {
    // 202's inflow B has a 流入計 of 0 in every hour (the shape of 509 池袋六ツ又) and 203's inflow B has
    // no 流入計 row at all (6001's 側道): the cars of both still come to 80 × 2 and 40 × 3 an hour from their
    // outflow rows, so the totals of the first test hold.
    const [a, b, c] = FIXTURE_INTERSECTIONS();
    expect(a.carInflowDisagrees).toEqual([]);
    expect(b.carInflowDisagrees).toEqual(["B 西"]);
    expect(c.carInflowDisagrees).toEqual(["B 西"]);
    expect(b.fourWheel).toEqual(hours(180));
    expect(c.motorbike).toEqual(hours(27));
    const s = aggregate(FIXTURE_INTERSECTIONS(), FIXTURE_SECTIONS());
    expect(s.carInflowDisagrees).toEqual(["202", "203"]);
  });

  it("stops when a bicycle 流入計 is not its outflows' sum: the pavement is not in the outflow rows to fill it in", () => {
    const jitensya = fixture("kousaten_0201_jitensya.csv").replace(
      " 201,架空一丁目,甲通りＸ乙通り,R6/11,甲,A 北,1東,9,1,-,-",
      " 201,架空一丁目,甲通りＸ乙通り,R6/11,甲,A 北,1東,9,2,-,-",
    );
    expect(jitensya).not.toBe(fixture("kousaten_0201_jitensya.csv"));
    expect(() => readIntersection(fixture("kousaten_0201_houkou.csv"), jitensya)).toThrow(/outflows' sum/);
  });

  it("keeps the 自転車道 (jitensyadou.csv) apart: counted across the track, added to neither roadway nor pavement", () => {
    const tracks = FIXTURE_TRACKS();
    expect(tracks[0]).toEqual({ id: "203", bicycles: hours(4) });
    const withTrack = aggregate(FIXTURE_INTERSECTIONS(), FIXTURE_SECTIONS(), tracks);
    const without = aggregate(FIXTURE_INTERSECTIONS(), FIXTURE_SECTIONS());
    expect(withTrack).toMatchObject({ tracks: 1, trackBicycles: 52 });
    expect(withTrack.roadway).toEqual(without.roadway);
    expect(withTrack.pavement).toEqual(without.pavement);
  });

  it("stops on another survey's rows, so a newer file under the same name cannot slip in", () => {
    const houkou = fixture("kousaten_0201_houkou.csv").replaceAll("R6/11", "R8/11");
    expect(() => readIntersection(houkou, fixture("kousaten_0201_jitensya.csv"))).toThrow(/R6\/11/);
  });

  it("stops when a 12時間計 row does not equal its hours (a row lost or read twice)", () => {
    const jitensya = fixture("kousaten_0201_jitensya.csv").replace(
      " 201,架空一丁目,甲通りＸ乙通り,R6/11,甲,A 北,流入計,9,2,3,5",
      " 201,架空一丁目,甲通りＸ乙通り,R6/11,甲,A 北,流入計,9,3,3,6",
    );
    expect(jitensya).not.toBe(fixture("kousaten_0201_jitensya.csv"));
    expect(() => readIntersection(fixture("kousaten_0201_houkou.csv"), jitensya)).toThrow(/12時間計/);
  });
});

describe("the table is reproducible", () => {
  it("renders the same bytes from the same CSVs, whatever order the intersections come in", () => {
    const forward = FIXTURE_INTERSECTIONS();
    const once = renderTable(aggregate(forward, FIXTURE_SECTIONS()));
    const again = renderTable(aggregate(FIXTURE_INTERSECTIONS(), FIXTURE_SECTIONS()));
    const reversed = renderTable(aggregate([...forward].reverse(), FIXTURE_SECTIONS()));
    expect(again).toBe(once);
    expect(reversed).toBe(once);
  });

  it("holds shapes and ratios that follow from its own hourly counts (not edited by hand)", () => {
    const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
    const shape = (xs: readonly number[]) => xs.map((v) => round(v / Math.max(...xs), 2));
    const all = ROADWAY_BICYCLE_BY_HOUR.map((v, h) => v + PAVEMENT_BICYCLE_BY_HOUR[h]);
    expect(ROADWAY_BICYCLE_SHAPE).toEqual(shape(ROADWAY_BICYCLE_BY_HOUR));
    expect(ALL_BICYCLE_SHAPE).toEqual(shape(all));
    expect(FOUR_WHEEL_SHAPE).toEqual(shape(FOUR_WHEEL_BY_HOUR));
    expect(ROADWAY_BICYCLE_PER_CAR_PCT).toEqual(
      ROADWAY_BICYCLE_BY_HOUR.map((v, h) => round((100 * v) / FOUR_WHEEL_BY_HOUR[h], 1)),
    );
  });

  it("renders the committed table's numbers again from them (the generator and the file agree)", () => {
    // The summary the committed table was rendered from, read back from its exports: rendering it must
    // give the same numbers in the same places (oxfmt only reflows the lists, so compare without spaces
    // and trailing commas).
    const committed = readFileSync(
      join(import.meta.dirname, "..", "src", "world", "bicycleVolumeTable.ts"),
      "utf8",
    );
    const header = /policed by (\d+) stations/.exec(committed);
    const disagree = /全方向計 differs .*地点番号 ([\d, ]+)\)/.exec(committed);
    const carDisagree = /流入計 is missing .*地点番号 ([\d, ]+)\)/.exec(committed);
    const rendered = renderTable({
      intersections: MPD_INTERSECTIONS,
      stations: Array.from({ length: Number(header?.[1]) }, (_, i) => String(i)),
      wholeDisagrees: (disagree?.[1] ?? "").split(", "),
      carInflowDisagrees: (carDisagree?.[1] ?? "").split(", "),
      sections: MPD_SECTIONS,
      fourWheel: [...FOUR_WHEEL_BY_HOUR],
      motorbike: [...MOTORBIKE_BY_HOUR],
      roadway: [...ROADWAY_BICYCLE_BY_HOUR],
      pavement: [...PAVEMENT_BICYCLE_BY_HOUR],
      roadwayPerCarPct: ROADWAY_BICYCLE_PER_CAR_SPREAD,
      roadwaySharePct: ROADWAY_SHARE_SPREAD,
      sectionFourWheel: SECTION_FOUR_WHEEL_12H,
      sectionRoadway: SECTION_ROADWAY_BICYCLE_12H,
      tracks: BICYCLE_TRACK_INTERSECTIONS,
      trackBicycles: BICYCLE_TRACK_12H,
    });
    const squash = (text: string) => text.replace(/\s+/g, "").replace(/,\]/g, "]");
    expect(squash(rendered)).toBe(squash(committed));
  });
});

describe("the committed table (令和6年11月調査) holds the design's figures (§1.3)", () => {
  it("pools 91 intersections and 11 sections over 7–18時台", () => {
    expect(MPD_INTERSECTIONS).toBe(91);
    expect(MPD_SECTIONS).toBe(11);
    expect(MPD_HOURS).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  });

  it("has the four 12-hour totals: 四輪 4,215,630, 二輪 266,703, roadway bicycles 95,315, pavement 288,734", () => {
    // 四輪 and 二輪 with 509 and 6001 summed from their outflow rows (the design's first figures, 4,173,392
    // and 262,662, took their 流入計 as it was).
    expect(sum(FOUR_WHEEL_BY_HOUR)).toBe(4_215_630);
    expect(sum(MOTORBIKE_BY_HOUR)).toBe(266_703);
    expect(sum(ROADWAY_BICYCLE_BY_HOUR)).toBe(95_315);
    expect(sum(PAVEMENT_BICYCLE_BY_HOUR)).toBe(288_734);
  });

  it("has the hourly shapes (roadway and all bicycles 8時台 = 1, cars 17時台 = 1) and the hourly ratio", () => {
    expect(ROADWAY_BICYCLE_SHAPE).toEqual([
      0.64, 1, 0.72, 0.53, 0.47, 0.57, 0.51, 0.49, 0.55, 0.66, 0.83, 0.94,
    ]);
    expect(ALL_BICYCLE_SHAPE).toEqual([0.72, 1, 0.72, 0.6, 0.58, 0.64, 0.61, 0.61, 0.67, 0.79, 0.93, 0.88]);
    expect(FOUR_WHEEL_SHAPE).toEqual([0.91, 0.95, 0.95, 0.95, 0.94, 0.91, 0.91, 0.94, 0.97, 0.98, 1, 0.92]);
    expect(ROADWAY_BICYCLE_PER_CAR_PCT).toEqual([2.3, 3.4, 2.5, 1.8, 1.6, 2, 1.8, 1.7, 1.8, 2.2, 2.7, 3.3]);
  });

  it("keeps the 2 自転車道 counts (518 亀戸駅前, 6008 晴海大橋南詰: 7,540 over 12 hours) out of the totals above", () => {
    expect(BICYCLE_TRACK_INTERSECTIONS).toBe(2);
    expect(BICYCLE_TRACK_12H).toBe(7540);
  });

  it("has the ratios: roadway ÷ cars 2.26 %, all ÷ cars 9.1 %, roadway share 24.8 %, sections 7.0 %", () => {
    const roadway = sum(ROADWAY_BICYCLE_BY_HOUR);
    const pavement = sum(PAVEMENT_BICYCLE_BY_HOUR);
    const cars = sum(FOUR_WHEEL_BY_HOUR);
    expect((100 * roadway) / cars).toBeCloseTo(2.26, 2);
    expect((100 * (roadway + pavement)) / cars).toBeCloseTo(9.11, 2);
    expect((100 * roadway) / (roadway + pavement)).toBeCloseTo(24.8, 1);
    expect((100 * SECTION_ROADWAY_BICYCLE_12H) / SECTION_FOUR_WHEEL_12H).toBeCloseTo(7.0, 1);
  });

  it("has the spread over the intersections: ratio median 1.8 % (p10 0.3, p90 5.5), share median 20 % (p10 5, p90 57)", () => {
    expect(ROADWAY_BICYCLE_PER_CAR_SPREAD.median).toBeCloseTo(1.8, 1);
    expect(ROADWAY_BICYCLE_PER_CAR_SPREAD.p10).toBeCloseTo(0.3, 1);
    expect(ROADWAY_BICYCLE_PER_CAR_SPREAD.p90).toBeCloseTo(5.54, 2);
    expect(Math.round(ROADWAY_SHARE_SPREAD.median)).toBe(20);
    expect(Math.round(ROADWAY_SHARE_SPREAD.p10)).toBe(5);
    expect(Math.round(ROADWAY_SHARE_SPREAD.p90)).toBe(57);
  });
});

describe("the time-of-day shape over 24 hours (bicycleVolume.ts)", () => {
  it("keeps the counted hours 7–18時台 as the table has them", () => {
    MPD_HOURS.forEach((h, k) => {
      expect(ROADWAY_BICYCLE_HOURLY[h]).toBe(ROADWAY_BICYCLE_SHAPE[k]);
      expect(ALL_BICYCLE_HOURLY[h]).toBe(ALL_BICYCLE_SHAPE[k]);
    });
  });

  it("fills the uncounted night with the assumed values: 0.10 at 0時, 0.05 at 1–4時, 0.10 at 5時, 0.30 at 6時", () => {
    expect(ROADWAY_BICYCLE_HOURLY.slice(0, 7)).toEqual([0.1, 0.05, 0.05, 0.05, 0.05, 0.1, 0.3]);
    expect(ALL_BICYCLE_HOURLY.slice(0, 7)).toEqual([0.1, 0.05, 0.05, 0.05, 0.05, 0.1, 0.3]);
  });

  it("goes down in a straight line from each shape's own 18時台 to 0時's 0.10", () => {
    for (const [table, at18] of [
      [ROADWAY_BICYCLE_HOURLY, 0.94],
      [ALL_BICYCLE_HOURLY, 0.88],
    ] as const) {
      for (let h = 19; h <= 23; h++) expect(table[h]).toBeCloseTo(at18 + (0.1 - at18) * ((h - 18) / 6), 10);
    }
    expect(ROADWAY_BICYCLE_HOURLY[21]).toBeCloseTo(0.52, 10);
  });

  it("stays within 0–1 at every minute and is 1 at 8:00", () => {
    for (let m = 0; m < 24 * 60; m++) {
      for (const v of [roadwayBicycleShapeAt(m / 60), allBicycleShapeAt(m / 60)]) {
        expect(v).toBeGreaterThan(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
    expect(roadwayBicycleShapeAt(8)).toBe(1);
  });

  it("reads between the hours linearly, each hour's value standing at h:00 (as the traffic's hourlyAt)", () => {
    expect(roadwayBicycleShapeAt(7.5)).toBeCloseTo((0.64 + 1) / 2, 10);
    expect(roadwayBicycleShapeAt(23.5)).toBeCloseTo((ROADWAY_BICYCLE_HOURLY[23] + 0.1) / 2, 10);
  });
});

describe("the roadway bicycles' target", () => {
  it("is 1 / 2 / 3 at 8:00 in fine weather for the graphics' 少ない / 普通 / 多い", () => {
    const at8 = (maxCars: number) => roadwayBicycleTarget({ maxCars, hour: 8, raining: false });
    expect([at8(CAPS.few), at8(CAPS.normal), at8(CAPS.many)]).toEqual([1, 2, 3]);
  });

  it("is 0 at 3:00 on every graphics setting", () => {
    for (const maxCars of Object.values(CAPS)) {
      expect(roadwayBicycleTarget({ maxCars, hour: 3, raining: false })).toBe(0);
    }
  });

  it("follows the statistics: the scale is 1 (利用者の決定: not doubled), and 2 would double the 多い peak", () => {
    expect(ROADWAY_BICYCLE_SCALE).toBe(1);
    expect(roadwayBicycleTarget({ maxCars: CAPS.many, hour: 8, raining: false, scale: 2 })).toBe(5);
  });

  it("is round(maxCars × 0.08 × shape × rain): at 8:00 in the rain 1 / 1 / 2", () => {
    expect(BICYCLES_PER_CAR.value).toBe(0.08);
    expect(BICYCLE_RAIN_SHARE.value).toBe(0.65);
    const rain8 = (maxCars: number) => roadwayBicycleTarget({ maxCars, hour: 8, raining: true });
    expect([rain8(CAPS.few), rain8(CAPS.normal), rain8(CAPS.many)]).toEqual([1, 1, 2]);
    for (const maxCars of Object.values(CAPS)) {
      for (let m = 0; m < 24 * 60; m += 15) {
        const hour = m / 60;
        const expected = Math.round(maxCars * 0.08 * roadwayBicycleShapeAt(hour) * 0.65);
        expect(roadwayBicycleTarget({ maxCars, hour, raining: true })).toBe(expected);
      }
    }
  });

  it("never asks more in the rain than in fine weather", () => {
    for (let m = 0; m < 24 * 60; m += 15) {
      const fine = roadwayBicycleTarget({ maxCars: CAPS.many, hour: m / 60, raining: false });
      const wet = roadwayBicycleTarget({ maxCars: CAPS.many, hour: m / 60, raining: true });
      expect(wet).toBeLessThanOrEqual(fine);
    }
  });
});

describe("the pavement bicycles", () => {
  it("are drawn with chance 0.2 × the all-bicycles shape × rain (0.2 at 8:00, 0.13 in the rain)", () => {
    expect(pavementBicycleChance(8, false)).toBeCloseTo(0.2, 10);
    expect(pavementBicycleChance(8, true)).toBeCloseTo(0.13, 10);
    expect(pavementBicycleChance(12, false)).toBeCloseTo(0.2 * 0.64, 10);
  });

  it("are capped at 2 / 3 / 4 at once for the crowdScale of 少ない / 普通 / 多い", () => {
    const caps = Object.values(CROWD_SCALES).map(pavementBicycleCap);
    expect(caps).toEqual([2, 3, 4]);
  });
});

describe("?traffic=full puts no bicycle on the street (streetBicycles)", () => {
  it("gives 0 riders, a chance of 0 and a cap of 0 at the bicycles' busiest hour", () => {
    const full = streetBicycles({
      ms: jstMs(8),
      raining: false,
      maxCars: CAPS.many,
      crowdScale: CROWD_SCALES.many,
      isFullTraffic: true,
    });
    expect(full).toEqual({ roadwayTarget: 0, pavementChance: 0, pavementCap: 0 });
  });

  it("gives the same values as the parts without the flag, reading the game clock as JST", () => {
    const at = (hh: number, mm: number, raining: boolean) =>
      streetBicycles({
        ms: jstMs(hh, mm),
        raining,
        maxCars: CAPS.normal,
        crowdScale: CROWD_SCALES.normal,
        isFullTraffic: false,
      });
    expect(at(8, 0, false)).toEqual({
      roadwayTarget: 2,
      pavementChance: pavementBicycleChance(8, false),
      pavementCap: 3,
    });
    expect(at(17, 30, true).roadwayTarget).toBe(
      roadwayBicycleTarget({ maxCars: CAPS.normal, hour: 17.5, raining: true }),
    );
    expect(at(3, 0, false).roadwayTarget).toBe(0);
  });
});

describe("the assumptions are kept apart from the counted values (streetLifeAssumptions.ts)", () => {
  it("keeps the bicycles' entries in the list (a merge with the strollers' entries must not drop one)", () => {
    expect(Object.keys(STREET_LIFE_ASSUMPTIONS)).toContain("bicycles");
    expect(Object.keys(STREET_LIFE_ASSUMPTIONS.bicycles)).toEqual(
      expect.arrayContaining([
        "BICYCLES_PER_CAR",
        "BICYCLE_RAIN_SHARE",
        "NIGHT_BICYCLE_SHAPE",
        "PAVEMENT_BICYCLE_SHARE",
        "PAVEMENT_BICYCLES_PER_CROWD_SCALE",
      ]),
    );
    expect(STREET_LIFE_ASSUMPTIONS.bicycles.BICYCLES_PER_CAR).toBe(BICYCLES_PER_CAR);
    expect(STREET_LIFE_ASSUMPTIONS.bicycles.BICYCLE_RAIN_SHARE).toBe(BICYCLE_RAIN_SHARE);
  });

  it("says of every assumption that it is unverified, and why", () => {
    for (const [name, entry] of Object.entries(STREET_LIFE_ASSUMPTIONS.bicycles)) {
      expect(entry.verified, name).toBe(false);
      expect(entry.reason.length, name).toBeGreaterThan(10);
    }
  });

  it("puts the 8時台 ratio above the counted flow ratio (3.4 %): a density is the flow × car speed ÷ bicycle speed ≥ 1", () => {
    expect(BICYCLES_PER_CAR.value * 100).toBeGreaterThan(ROADWAY_BICYCLE_PER_CAR_PCT[1]);
  });
});
