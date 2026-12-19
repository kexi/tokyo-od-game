import RAPIER from "@dimforge/rapier3d-compat";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Group, Object3D, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it } from "vitest";
import { parseCsv } from "../scripts/csv";
import {
  addDaytimeDensity,
  normalizeTownName,
  readDaytimeTable,
  ringsAreaKm2,
  rowFor,
  TOWN_ALIASES,
  townKey,
  type DaytimeTable,
} from "../scripts/daytimePopulation";
import { AreaIndex, type AreaFile } from "../src/geo/areas";
import { MassiveBody } from "../src/physics/massContacts";
import {
  blendedBase,
  crowdAt,
  crowdCap,
  CrowdPlanner,
  dayWeight,
  extraWitnesses,
  legacyCrowd,
  RAIN_SHARE,
  type CrowdInput,
  type CrowdTown,
} from "../src/world/crowdVolume";
import type { HumanModel } from "../src/world/human";
import { type Pedestrian, Pedestrians, profileFor } from "../src/world/pedestrians";

const ROOT = join(import.meta.dirname, "..");
/** public/data/areas.json as shipped: every town has its `dd`. */
type ShippedTown = AreaFile["towns"][number] & { dd: number };
const areas = JSON.parse(readFileSync(join(ROOT, "public", "data", "areas.json"), "utf8")) as Omit<
  AreaFile,
  "towns"
> & { towns: ShippedTown[] };
const SCALES = [0.5, 1, 1.4];
/** The game's night preset starts at 21:30 (environment.ts), its day preset near noon. */
const NIGHT_PRESET_H = 21.5;
const NOON_H = 12;

/** A town's two densities as the game ships them (public/data/areas.json). */
function town(ward: string, name: string): CrowdTown {
  const w = areas.wards.indexOf(ward);
  const t = areas.towns.find((x) => x.w === w && x.n === name);
  if (!t) throw new Error(`no ${ward} ${name} in areas.json`);
  return { ward, town: name, density: t.d, dayDensity: t.dd };
}
const MARUNOUCHI_1 = town("千代田区", "丸の内一丁目");
const KOENJI_MINAMI_2 = town("杉並区", "高円寺南二丁目");

const at = (place: CrowdTown, hour: number, more: Partial<CrowdInput> = {}) =>
  crowdAt({ ...place, hour, raining: false, crowdScale: 1, ...more });

/** JST clock time `h:m` on a day, as Environment.nowMs gives it. */
const jstMs = (h: number, m = 0) => Date.UTC(2026, 11, 3, h - 9, m);

/** Towns with no extra witness at an hour on 「普通」 (crowdScale 1). */
/**
 * The 23 wards' towns: the counts below were weighed on them. 千葉市中央区's (the chiba-chuo play
 * region, after them in areas.json) have the residents' density for the daytime one.
 */
const TOKYO_TOWNS = areas.towns.filter((t) => t.w < 23);
const noneAt = (hour: number, raining: boolean) =>
  TOKYO_TOWNS.filter(
    (t) => extraWitnesses(crowdAt({ density: t.d, dayDensity: t.dd, hour, raining, crowdScale: 1 })) === 0,
  ).length;

/** areas.json without its daytime density, as it was before the field. */
const withoutDd = (): AreaFile => ({
  ...areas,
  towns: areas.towns.map(({ dd: _dd, ...rest }) => rest),
});

describe("the street crowd by the hour (crowdVolume.ts)", () => {
  it("by day an office district (丸の内一丁目) is busier than a residential one (高円寺南二丁目)", () => {
    for (const crowdScale of SCALES) {
      for (const hour of [10, NOON_H, 15, 17]) {
        expect(at(MARUNOUCHI_1, hour, { crowdScale })).toBeGreaterThan(
          at(KOENJI_MINAMI_2, hour, { crowdScale }),
        );
      }
    }
  });

  it("by night the order is reversed: from the game's night preset (21:30) through 3:00", () => {
    for (const crowdScale of SCALES) {
      for (const hour of [NIGHT_PRESET_H, 23, 0, 3]) {
        expect(at(KOENJI_MINAMI_2, hour, { crowdScale })).toBeGreaterThan(
          at(MARUNOUCHI_1, hour, { crowdScale }),
        );
      }
    }
  });

  it("at 3:00 a town whose day and night densities are alike (高円寺南二丁目) has about 30 % of its noon crowd", () => {
    for (const crowdScale of [1, 1.4]) {
      const ratio = at(KOENJI_MINAMI_2, 3, { crowdScale }) / at(KOENJI_MINAMI_2, NOON_H, { crowdScale });
      expect(ratio).toBeGreaterThan(0.25);
      expect(ratio).toBeLessThan(0.35);
    }
    // Equal densities: only the hour's activity changes it (0.26 at 3時台 against 0.91 at 12時台).
    const same = { ward: "", town: "", density: 20_000, dayDensity: 20_000 };
    expect(at(same, 3, { crowdScale: 1.4 }) / at(same, NOON_H, { crowdScale: 1.4 })).toBeCloseTo(
      0.26 / 0.91,
      1,
    );
  });

  it("rain thins the crowd to 0.7 of the dry one (to the nearest person)", () => {
    expect(RAIN_SHARE).toBe(0.7);
    for (const place of [MARUNOUCHI_1, KOENJI_MINAMI_2]) {
      for (const hour of [3, 8, NOON_H, NIGHT_PRESET_H]) {
        const dry = crowdAt({ ...place, hour, raining: false, crowdScale: 1 });
        const wet = crowdAt({ ...place, hour, raining: true, crowdScale: 1 });
        // Below the cap, both are round(base × activity × crowdScale) with and without × 0.7.
        const isUnderCap = dry < crowdCap(1);
        if (isUnderCap) expect(Math.abs(wet - dry * RAIN_SHARE)).toBeLessThanOrEqual(1);
        expect(wet).toBeLessThan(dry);
      }
    }
  });

  // 20 s: 3,287 towns × 48 hours × 3 scales, slower than the 5 s default on a machine busy with other runs.
  it(
    "never asks for more people than the old formula could: every town, hour, weather and crowdScale",
    { timeout: 20_000 },
    () => {
      for (const crowdScale of SCALES) {
        const oldTop = legacyCrowd(Infinity, crowdScale);
        expect(crowdCap(crowdScale)).toBe(oldTop);
        for (const t of areas.towns) {
          for (let hour = 0; hour < 24; hour += 0.5) {
            const n = crowdAt({ density: t.d, dayDensity: t.dd, hour, raining: false, crowdScale });
            expect(n).toBeLessThanOrEqual(oldTop);
          }
        }
      }
      expect(crowdCap(1.4)).toBe(62);
    },
  );

  it("the day's weight runs from 0 at the quietest hour (3時台) to 1 at the busiest (17時台)", () => {
    expect(dayWeight(3)).toBe(0);
    expect(dayWeight(17)).toBe(1);
    // The bases mixed by it: all night's at 3:00, all day's at 17:00.
    expect(blendedBase(26, 201_218, 3)).toBeCloseTo(14, 5);
    expect(blendedBase(26, 201_218, 17)).toBeCloseTo(50, 5);
  });

  it("the old formula (kept for ?traffic=full) gives the crowds measured before: 銀座 29, 高円寺南 62 at ×1.4", () => {
    expect(legacyCrowd(town("中央区", "銀座四丁目").density, 1.4)).toBe(29);
    expect(legacyCrowd(KOENJI_MINAMI_2.density, 1.4)).toBe(62);
    expect(legacyCrowd(MARUNOUCHI_1.density, 1)).toBe(18);
  });
});

describe("when the target is worked out again (CrowdPlanner, main.ts updateCrowd)", () => {
  it("only when the town, the clock's minute, the rain or crowdScale changes", () => {
    const planner = new CrowdPlanner(false);
    const noon = jstMs(12);
    expect(planner.next(KOENJI_MINAMI_2, noon, false, 1)).toBe(at(KOENJI_MINAMI_2, NOON_H));
    // The same minute, nothing else changed: nothing to do (locate calls it twice a second).
    expect(planner.next(KOENJI_MINAMI_2, noon + 30_000, false, 1)).toBeNull();
    // The next minute.
    expect(planner.next(KOENJI_MINAMI_2, noon + 60_000, false, 1)).toBe(at(KOENJI_MINAMI_2, 12 + 1 / 60));
    // The rain begins.
    expect(planner.next(KOENJI_MINAMI_2, noon + 60_000, true, 1)).toBe(
      at(KOENJI_MINAMI_2, 12 + 1 / 60, { raining: true }),
    );
    // The graphics' crowdScale is changed.
    expect(planner.next(KOENJI_MINAMI_2, noon + 60_000, true, 1.4)).toBe(
      at(KOENJI_MINAMI_2, 12 + 1 / 60, { raining: true, crowdScale: 1.4 }),
    );
    // Another town.
    expect(planner.next(MARUNOUCHI_1, noon + 60_000, true, 1.4)).toBe(
      at(MARUNOUCHI_1, 12 + 1 / 60, { raining: true, crowdScale: 1.4 }),
    );
    expect(planner.next(MARUNOUCHI_1, noon + 90_000, true, 1.4)).toBeNull();
  });

  it("under ?traffic=full keeps the old resident-only crowd at any hour and in any weather", () => {
    const planner = new CrowdPlanner(true);
    for (const [ms, raining] of [
      [jstMs(12), false],
      [jstMs(3), false],
      [jstMs(21, 30), true],
    ] as const) {
      expect(planner.next(KOENJI_MINAMI_2, ms, raining, 1.4)).toBe(62);
    }
  });
});

describe("the witnesses beyond those drawn (extraWitnesses, main.ts witnessesAround)", () => {
  it("one per 12 of the crowd's target: 3 at noon in 丸の内一丁目 on 「普通」", () => {
    expect(extraWitnesses(at(MARUNOUCHI_1, NOON_H))).toBe(3);
    expect(extraWitnesses(11)).toBe(0);
    expect(extraWitnesses(12)).toBe(1);
  });

  it("none in nearly every town at 3:00, and in most at 21:30 in the rain, on 「普通」 (as intended)", () => {
    expect(TOKYO_TOWNS.length).toBe(3149);
    // 3148 of 3149: the one left is the densest residents' town, whose crowd is 12 at 3:00.
    expect(noneAt(3, false)).toBe(3148);
    expect(noneAt(NIGHT_PRESET_H, true)).toBe(2305);
    expect(noneAt(NIGHT_PRESET_H, false)).toBe(274);
    expect(noneAt(NOON_H, false)).toBe(0);
  });
});

describe("the daytime density in areas.json (scripts/daytimePopulation.ts)", () => {
  const header = [
    "オリジナル地域階層コード／区市町村（市区町村コード）",
    "地域階層フラグ値",
    "表側表章地域（階層別）／町・大字相当階層の地域名称",
    "表側表章地域（階層別）／丁目・小字等階層の地域名称",
    "昼間人口（人）",
    "常住人口（人）",
  ];
  /** A 0.01° square at 35.7°N (about 1 km²), as an areas.json ring. */
  const square = [[13965000, 3570000, 1000, 0, 0, 1000, -1000, 0]];
  const SQUARE_KM2 = ringsAreaKm2(square);
  // tests/fixtures/daytime-towns.csv: the 23 wards' ward rows (30) and unit rows (41, 50) of
  // tj20zv1100.csv, in the six columns daytimePopulation.ts reads.
  const fixture = parseCsv(readFileSync(join(ROOT, "tests", "fixtures", "daytime-towns.csv"), "utf8"));
  const table = readDaytimeTable(fixture);

  it("reads a ring's area: a 0.01° square at 35.7°N is 1.113 × 0.904 km²", () => {
    expect(SQUARE_KM2).toBeCloseTo(1.1132 * 1.1132 * Math.cos((35.705 * Math.PI) / 180), 3);
    // A hole (the other way round) is taken out.
    const holed = [...square, [13965250, 3570250, 0, 500, 500, 0, 0, -500]];
    expect(ringsAreaKm2(holed)).toBeCloseTo(SQUARE_KM2 * 0.75, 3);
  });

  it("writes the 丁目 the census spells in kanji and the table in full-width digits the same way", () => {
    expect(normalizeTownName("丸の内一丁目")).toBe(normalizeTownName("丸の内１丁目"));
    expect(normalizeTownName("西新宿二十三丁目")).toBe("西新宿23丁目");
    expect(normalizeTownName("西新宿十丁目")).toBe("西新宿10丁目");
    expect(normalizeTownName("市谷砂土原町十二丁目")).toBe("市谷砂土原町12丁目");
    expect(normalizeTownName("霞ヶ関一丁目")).toBe(normalizeTownName("霞ケ関１丁目"));
  });

  it("joins every one of the 3,141 census towns: 3,135 with a 昼間人口, 6 whose row has '-', none unmatched", () => {
    const stats = addDaytimeDensity(withoutDd(), table);
    expect(stats).toMatchObject({ towns: 3141, joined: 3135, missing: 6, unmatched: 0 });
    expect(stats.missingNames).toEqual([
      "108 木場4丁目",
      "111 ふるさとの浜辺公園",
      "111 令和島",
      "121 入谷町,舎人町",
      "121 古千谷1丁目",
      "123 堀江町",
    ]);
    expect(stats.unmatchedNames).toEqual([]);
    // The units' 昼間人口 add up to the 23 wards' total less the estimate's rounding (区部 12,346,348).
    const unitsDay = [...table.towns.values()].reduce((s, r) => s + (r.day ?? 0), 0);
    expect(unitsDay).toBe(12_346_328);
  });

  it("joins the 11 towns the two sources name differently through TOWN_ALIASES, not the ward's ratio", () => {
    expect(Object.keys(TOWN_ALIASES).length).toBe(11);
    for (const key of Object.keys(TOWN_ALIASES)) {
      // Not under its own name, but through the alias.
      expect(table.towns.get(key)).toBeUndefined();
      expect(rowFor(table, key)).toBeDefined();
    }
    // The table's 昼間人口 over the polygons' area, where the ward's ratio gave 7,618 and 448,556.
    expect(town("新宿区", "戸塚町").dayDensity).toBe(234_294);
    expect(town("千代田区", "三崎町一丁目").dayDensity).toBe(83_652);
    expect(town("新宿区", "四谷").dayDensity).toBe(22_499);
    expect(town("千代田区", "神田多町").dayDensity).toBe(78_579);
    // Without the normalisation and the aliases (the names as each source writes them) most would not join.
    const raw = new Set(fixture.slice(1).map((r) => `${r[0]}|${r[1] === "50" ? r[3] : r[2]}`));
    const rawJoined = new Set(
      areas.towns.filter((t) => raw.has(`${t.w + 101}|${t.n}`)).map((t) => `${t.w}|${t.n}`),
    );
    expect(rawJoined.size).toBeLessThan(1000);
  });

  it("the shipped areas.json's dd is what the script makes of the table (every town, exactly)", () => {
    const file = withoutDd();
    addDaytimeDensity(file, table);
    expect(file.towns.map((t) => t.dd)).toEqual(areas.towns.map((t) => t.dd));
  });

  it("falls back to residents × the ward's day/night ratio for a row of '-' and for a name in neither", () => {
    const rows = [
      header,
      ["101", "30", "", "", "1000", "100"], // the ward: day / night = 10
      ["101", "40", "丸の内", "", "500", "5"], // a town with 丁目 under it: not a unit
      ["101", "50", "丸の内", "丸の内１丁目", "300", "3"],
      ["101", "50", "丸の内", "丸の内２丁目", "-", "-"],
      ["101", "41", "隼町", "", "200", "20"],
      ["101", "50", "神田三崎町", "神田三崎町１丁目", "100", "27"],
    ];
    const small: DaytimeTable = readDaytimeTable(rows);
    expect(small.wardRatio.get(101)).toBe(10);
    expect(small.towns.size).toBe(4);
    const file: AreaFile = {
      source: "test",
      wards: ["千代田区"],
      towns: [
        { w: 0, n: "丸の内一丁目", d: 3, b: [0, 0, 0, 0], r: square },
        { w: 0, n: "丸の内二丁目", d: 7, b: [0, 0, 0, 0], r: square },
        { w: 0, n: "架空町一丁目", d: 40, b: [0, 0, 0, 0], r: square },
        // One name in two polygons: the row's people over both areas.
        { w: 0, n: "隼町", d: 20, b: [0, 0, 0, 0], r: square },
        { w: 0, n: "隼町", d: 20, b: [0, 0, 0, 0], r: square },
        // The census's name for 神田三崎町１丁目 (TOWN_ALIASES).
        { w: 0, n: "三崎町一丁目", d: 27, b: [0, 0, 0, 0], r: square },
      ],
    };
    const stats = addDaytimeDensity(file, small);
    expect(stats).toMatchObject({ towns: 5, joined: 3, missing: 1, unmatched: 1 });
    expect(stats.missingNames).toEqual(["101 丸の内2丁目"]);
    expect(stats.unmatchedNames).toEqual(["101 架空町1丁目"]);
    const dd = file.towns.map((t) => t.dd);
    expect(dd[0]).toBe(Math.round(300 / SQUARE_KM2));
    expect(dd[1]).toBe(70); // "-": 7 × 10
    expect(dd[2]).toBe(400); // in neither: 40 × 10
    expect(dd[3]).toBe(Math.round(200 / (2 * SQUARE_KM2)));
    expect(dd[4]).toBe(dd[3]);
    expect(dd[5]).toBe(Math.round(100 / SQUARE_KM2)); // through the alias
    // The new field sits after d, the rest as it was (the file's diff is the field alone).
    expect(Object.keys(file.towns[0])).toEqual(["w", "n", "d", "dd", "b", "r"]);
  });

  it("an areas.json from before the field (a cached copy) gives the residents' density by day too, not NaN", () => {
    const index = new AreaIndex({
      source: "test",
      wards: ["杉並区"],
      towns: [{ w: 0, n: "高円寺南二丁目", d: 22_529, b: [13965000, 3570000, 13966000, 3571000], r: square }],
    });
    const hit = index.lookup(35.705, 139.655);
    expect(hit).toMatchObject({ density: 22_529, dayDensity: 22_529 });
    const crowd = crowdAt({
      density: hit?.density ?? 0,
      dayDensity: hit?.dayDensity ?? 0,
      hour: NOON_H,
      raining: false,
      crowdScale: 1,
    });
    expect(Number.isInteger(crowd) && crowd > 0).toBe(true);
  });

  it("the shipped areas.json has a daytime density on every town, and 丸の内一丁目 far above its residents", () => {
    for (const t of areas.towns) expect(Number.isInteger(t.dd) && t.dd >= 0).toBe(true);
    expect(MARUNOUCHI_1.dayDensity).toBeGreaterThan(100_000);
    expect(MARUNOUCHI_1.density).toBeLessThan(100);
    expect(townKey(101, "丸の内一丁目")).toBe("101|丸の内1丁目");
  });
});

/** A person with the joints of human.glb and no meshes (as tests/witnessPhones.test.ts). */
function person(peds: Pedestrians, x: number, z: number, id: number): Pedestrian {
  const root = new Group();
  const body = new Group();
  root.add(body);
  const limb = () => {
    const upper = new Group();
    const lower = new Group();
    upper.add(lower);
    body.add(upper);
    return [upper, lower] as const;
  };
  const [armR, foreR] = limb();
  const [armL, foreL] = limb();
  const [legR, shinR] = limb();
  const [legL, shinL] = limb();
  const model: HumanModel = {
    root,
    body,
    legs: [legR, legL],
    shins: [shinR, shinL],
    arms: [armR, armL],
    forearms: [foreR, foreL],
    umbrella: new Group(),
  };
  root.position.set(x, 0, z);
  const p: Pedestrian = {
    profile: profileFor(id),
    object: root,
    model,
    heading: 0,
    speed: 0,
    phase: 0,
    state: "walk",
    stateTime: 0,
    filmFor: 0,
    phone: null,
    body: null,
    groundCheck: 0,
    walk: null,
    blocked: 0,
    mass: new MassiveBody(60, 1.5, 5.9, "person"),
  };
  peds.list.push(p);
  return p;
}

/** Pedestrians on open ground in a real world (whoever is within 70 m of the focus gets a body). */
function street(isSeen: (p: Vector3) => boolean): Pedestrians {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const peds = new Pedestrians(
    new Scene(),
    world,
    () => 0,
    () => false,
  );
  peds.isSeen = isSeen;
  return peds;
}
/** The same, taking one off every frame the crowd is over its target (no delay, no pace). */
function eagerStreet(isSeen: (p: Vector3) => boolean): Pedestrians {
  const peds = street(isSeen);
  peds.trimDelayS = 0;
  peds.trimIntervalS = 0;
  return peds;
}
const FOCUS = new Vector3(0, 0, 0);
const DT = 1 / 30;
/** Frames of 1/30 s with the player standing at FOCUS. */
function run(peds: Pedestrians, frames: number): void {
  for (let i = 0; i < frames; i++) peds.update(DT, FOCUS, FOCUS, 0, new Vector3(0, 0, 1));
}
const seconds = (s: number) => Math.round(s / DT);

describe("thinning the crowd when its target drops (Pedestrians.trimToCrowd)", () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  it("takes off the farthest unseen people first, down to the target", () => {
    const peds = eagerStreet(() => false);
    const near = person(peds, 80, 0, 1);
    const mid = person(peds, 120, 0, 2);
    person(peds, 160, 0, 3);
    peds.crowd = 1;
    run(peds, 1);
    expect(peds.list).toEqual([near, mid]);
    run(peds, 1);
    expect(peds.list).toEqual([near]);
    run(peds, 5);
    expect(peds.list).toEqual([near]);
  });

  it("waits 10 s over the target, then takes off one a second (not one a frame)", () => {
    const peds = street(() => false);
    for (let i = 0; i < 6; i++) person(peds, 80 + i * 10, 0, 30 + i);
    peds.crowd = 0;
    run(peds, seconds(9.9));
    expect(peds.list.length).toBe(6);
    run(peds, seconds(0.2));
    expect(peds.list.length).toBe(5);
    run(peds, seconds(0.9));
    expect(peds.list.length).toBe(5);
    run(peds, seconds(0.2));
    expect(peds.list.length).toBe(4);
    run(peds, seconds(3));
    expect(peds.list.length).toBe(1);
  });

  it("a short step over a town's border and back takes nobody off (the wait starts again)", () => {
    const peds = street(() => false);
    for (let i = 0; i < 4; i++) person(peds, 80 + i * 10, 0, 40 + i);
    // 8 s in a quieter town, back for a moment, 8 s there again: never 10 s on end.
    peds.crowd = 0;
    run(peds, seconds(8));
    peds.crowd = 4;
    run(peds, 1);
    peds.crowd = 0;
    run(peds, seconds(8));
    expect(peds.list.length).toBe(4);
  });

  it("never takes off anyone in the camera's view, however far over the target", () => {
    const peds = eagerStreet(() => true);
    for (let i = 0; i < 4; i++) person(peds, 80 + i * 30, 0, 10 + i);
    peds.crowd = 0;
    run(peds, 30);
    expect(peds.list.length).toBe(4);
  });

  it("keeps the unseen within 30 m (where new people appear)", () => {
    const peds = eagerStreet(() => false);
    person(peds, 0, 20, 20);
    peds.crowd = 0;
    run(peds, 30);
    expect(peds.list.length).toBe(1);
  });

  it("keeps those talking, filming, dodging, fallen or hurt, and takes the one walking", () => {
    const peds = eagerStreet(() => false);
    const states = ["talk", "film", "dodge", "fallen", "injured"] as const;
    const kept = states.map((state, i) => {
      // The farthest of all, so each would be the first taken off if its state did not keep it.
      const p = person(peds, 0, 200 + i * 10, 50 + i);
      p.state = state;
      if (state === "film") {
        p.phone = new Object3D();
        p.filmFor = 60;
      }
      return p;
    });
    const walking = person(peds, 0, 100, 60);
    peds.crowd = 0;
    // One frame: the states may end by themselves later (a fall is over in 3.8 s).
    run(peds, 1);
    expect(peds.list).not.toContain(walking);
    expect(peds.list).toEqual(kept);
  });

  it("takes nobody off with trimsToCrowd off (?traffic=full), however long over the target", () => {
    const peds = street(() => false);
    peds.trimsToCrowd = false;
    for (let i = 0; i < 3; i++) person(peds, 80 + i * 10, 0, 70 + i);
    peds.crowd = 0;
    run(peds, seconds(30));
    expect(peds.list.length).toBe(3);
  });
});
