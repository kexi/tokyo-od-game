import { describe, expect, it } from "vitest";
import {
  isPlazaFloorLit,
  MAX_PLAZAS,
  nearestPlazas,
  PLAZA_CORE,
  plazaLux,
  plazaShare,
  STATION_PLAZA,
  STATION_WALL_FALLOFF_M,
  stationTier,
  stationWallLux,
  type StationTier,
} from "../src/world/stationLight";
import {
  BUILT_GROUND_LUX,
  groundNightLux,
  wallNightLux,
  wallSpillLux,
  WALL_FOOT_LUX,
} from "../src/world/nightSpill";
import { FAR_LUX } from "../src/world/streetLights";

describe("which stations have a lit 駅前広場", () => {
  it("makes a terminal of three operators or more, a hub of a JR line meeting another", () => {
    expect(stationTier("JR東日本・JR東海・東京メトロ")).toBe("terminal"); // 東京駅
    expect(stationTier("JR東日本・東京メトロ・都営・小田急")).toBe("terminal"); // 新宿駅
    expect(stationTier("東京メトロ・都営・東武")).toBe("terminal");
    expect(stationTier("JR東日本・千葉都市モノレール")).toBe("major"); // 千葉駅
    expect(stationTier("JR東日本・東京メトロ")).toBe("major"); // 有楽町駅
  });

  it("gives other surface stations, and those with no operator known, a local plaza", () => {
    expect(stationTier("京成")).toBe("general"); // 京成千葉駅
    expect(stationTier("JR東日本")).toBe("general");
    expect(stationTier("東急")).toBe("general");
    expect(stationTier("東京メトロ・東急")).toBe("general");
    expect(stationTier(null)).toBe("general");
    expect(stationTier("")).toBe("general");
  });

  it("gives subway, new-transit and monorail stops none", () => {
    expect(stationTier("東京メトロ")).toBeNull();
    expect(stationTier("都営")).toBeNull();
    expect(stationTier("東京メトロ・都営")).toBeNull();
    expect(stationTier("ゆりかもめ")).toBeNull();
    expect(stationTier("千葉都市モノレール")).toBeNull(); // 市役所前駅
  });
});

describe("a plaza's light", () => {
  it("is full out to the core, fades smoothly to nothing at the radius", () => {
    const R = 200;
    expect(plazaShare(0, R)).toBe(1);
    expect(plazaShare(R * PLAZA_CORE, R)).toBe(1);
    expect(plazaShare(R * 0.75, R)).toBeCloseTo(0.5, 9);
    expect(plazaShare(R, R)).toBe(0);
    expect(plazaShare(R * 3, R)).toBe(0);
    let last = 1;
    for (let d = 0; d <= R; d += 5) {
      expect(plazaShare(d, R)).toBeLessThanOrEqual(last);
      last = plazaShare(d, R);
    }
  });

  it("keeps the levels inside JIS Z 9110-1979's ranges for station plazas, a hub brighter and wider", () => {
    const { terminal, major, general } = STATION_PLAZA.value;
    // 駅前広場・空港広場（交通量大）10〜75 lx, 駅前広場（一般）2〜30 lx.
    for (const hub of [terminal, major]) {
      expect(hub.lux).toBeGreaterThanOrEqual(10);
      expect(hub.lux).toBeLessThanOrEqual(75);
    }
    expect(terminal.radius).toBeGreaterThan(major.radius);
    expect(major.lux).toBeGreaterThanOrEqual(10);
    expect(major.lux).toBeLessThanOrEqual(75);
    expect(general.lux).toBeGreaterThanOrEqual(2);
    expect(general.lux).toBeLessThanOrEqual(30);
    expect(major.lux).toBeGreaterThan(general.lux);
    expect(major.radius).toBeGreaterThan(general.radius);
    expect(plazaLux(0, "major")).toBe(major.lux);
    expect(plazaLux(major.radius, "major")).toBe(0);
  });

  it("reaches 千葉駅's east plaza (105 m east of its point) in full, 東京駅's 丸の内 plaza out to 行幸通り", () => {
    expect(plazaLux(105, "major")).toBe(STATION_PLAZA.value.major.lux);
    // The plaza's west end on 行幸通り is 212 m from 東京駅's point: still most of the level.
    expect(plazaLux(212, "terminal")).toBeGreaterThan(STATION_PLAZA.value.terminal.lux * 0.8);
    expect(plazaLux(120, "terminal")).toBe(STATION_PLAZA.value.terminal.lux);
  });

  it("lights the ground at least as the plaza's level, never less than the street lamps do", () => {
    const { major } = STATION_PLAZA.value;
    expect(groundNightLux(1, 0)).toBe(BUILT_GROUND_LUX);
    expect(groundNightLux(1, major.lux)).toBe(major.lux);
    expect(groundNightLux(0, major.lux)).toBe(major.lux);
    // Brighter than the paving beside a lit street, so the plaza reads as one.
    expect(major.lux).toBeGreaterThan(FAR_LUX.paving);
  });

  it("lights the station's ground floor more than the street's lamps, and little above it", () => {
    const { major } = STATION_PLAZA.value;
    expect(stationWallLux(0, major.lux)).toBe(major.lux);
    expect(stationWallLux(0, major.lux)).toBeGreaterThan(2 * WALL_FOOT_LUX);
    expect(stationWallLux(-2, major.lux)).toBe(major.lux);
    expect(stationWallLux(STATION_WALL_FALLOFF_M * 2, major.lux)).toBeLessThan(major.lux * 0.15);
    // The brighter of the street's and the station's, not their sum.
    expect(wallNightLux(0, 1, major.lux)).toBe(Math.max(wallSpillLux(0, 1), major.lux));
    expect(wallNightLux(30, 0, major.lux)).toBe(wallSpillLux(30, 0));
    expect(wallNightLux(5, 0.5, 0)).toBe(wallSpillLux(5, 0.5));
  });

  it("lights the ground storey round a hub and a local station's exit, not the whole town", () => {
    const { major, general } = STATION_PLAZA.value;
    expect(isPlazaFloorLit(plazaLux(150, "major"))).toBe(true);
    expect(isPlazaFloorLit(plazaLux(major.radius * 0.95, "major"))).toBe(false);
    expect(isPlazaFloorLit(plazaLux(40, "general"))).toBe(true);
    expect(isPlazaFloorLit(plazaLux(general.radius * 0.95, "general"))).toBe(false);
    expect(isPlazaFloorLit(0)).toBe(false);
  });
});

describe("the shader's nearest plazas", () => {
  const tiers: StationTier[] = ["general", "major", "general", "general", "major", "general"];
  const xs = [100, 400, 0, 2000, -900, 60];
  const zs = [0, 0, 1000, 0, 0, 30];
  const stations = tiers.map((tier) => ({ tier }));

  it("picks at most MAX_PLAZAS, nearest edge first (a hub's wide plaza before a nearer small one)", () => {
    const picked = nearestPlazas(xs, zs, stations, 0, 0);
    expect(picked.length).toBe(MAX_PLAZAS);
    const gap = (i: number) => Math.hypot(xs[i], zs[i]) - STATION_PLAZA.value[tiers[i]].radius;
    for (let k = 1; k < picked.length; k++) expect(gap(picked[k])).toBeGreaterThanOrEqual(gap(picked[k - 1]));
    // The hub 400 m off (edge at 150 m) comes before the local station 1 km off.
    expect(picked).toContain(1);
    expect(picked).not.toContain(3);
    expect(picked[0]).toBe(5);
  });

  it("returns what there is when there are fewer stations", () => {
    expect(nearestPlazas([5], [5], [{ tier: "major" }], 0, 0)).toEqual([0]);
    expect(nearestPlazas([], [], [], 0, 0)).toEqual([]);
  });
});
