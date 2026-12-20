import { describe, expect, it } from "vitest";
import {
  isPlazaFloorLit,
  MAX_PLAZAS,
  plazaBoxLux,
  STATION_PLAZA,
  STATION_WALL_FALLOFF_M,
  StationPlazas,
  stationTier,
  stationWallLux,
} from "../src/world/stationLight";
import { PLAZA_EDGE_M, type PlazaBox, type PlazaRow } from "../src/world/stationPlazaAreas";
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

/** An axis-aligned box of half extents hx, hz round (cx, cz). */
const box = (cx: number, cz: number, hx: number, hz: number): PlazaBox => ({
  cx,
  cz,
  hx,
  hz,
  cos: 1,
  sin: 0,
});

describe("a plaza's light", () => {
  it("keeps the levels inside JIS Z 9110-1979's ranges for station plazas, a hub brighter and wider", () => {
    const { terminal, major, general } = STATION_PLAZA.value;
    // 駅前広場・空港広場（交通量大）10〜75 lx, 駅前広場（一般）2〜30 lx.
    for (const hub of [terminal, major]) {
      expect(hub.lux).toBeGreaterThanOrEqual(10);
      expect(hub.lux).toBeLessThanOrEqual(75);
    }
    expect(terminal.radius).toBeGreaterThan(major.radius);
    expect(general.lux).toBeGreaterThanOrEqual(2);
    expect(general.lux).toBeLessThanOrEqual(30);
    expect(major.lux).toBeGreaterThan(general.lux);
    expect(major.radius).toBeGreaterThan(general.radius);
  });

  it("is the plaza's level inside its box and out to the edge's band, nothing past it", () => {
    const { full, end } = PLAZA_EDGE_M.value;
    const b = box(0, 0, 40, 20);
    expect(plazaBoxLux(b, 20, 0, 0)).toBe(20);
    expect(plazaBoxLux(b, 20, 40 + full, 0)).toBe(20);
    expect(plazaBoxLux(b, 20, 0, 20 + (full + end) / 2)).toBeCloseTo(10, 9);
    expect(plazaBoxLux(b, 20, 40 + end, 0)).toBe(0);
    // Past a corner, by the distance to the corner.
    expect(plazaBoxLux(b, 20, 40 + end * 0.75, 20 + end * 0.75)).toBe(0);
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

  it("lights the ground storey facing the plaza (across a road from it too), not the next block", () => {
    const { major, general } = STATION_PLAZA.value;
    const b = box(0, 0, 50, 50);
    // A shop front 15 m past the area's edge (across the rotary's lanes) is lit, one 30 m off is not.
    expect(isPlazaFloorLit(plazaBoxLux(b, major.lux, 65, 0))).toBe(true);
    expect(isPlazaFloorLit(plazaBoxLux(b, major.lux, 80, 0))).toBe(false);
    expect(isPlazaFloorLit(plazaBoxLux(b, general.lux, 55, 0))).toBe(true);
    expect(isPlazaFloorLit(plazaBoxLux(b, general.lux, 75, 0))).toBe(false);
    expect(isPlazaFloorLit(0)).toBe(false);
  });
});

/** A square area of side 2·h m round (x, z) m east and north of (35.65, 139.9). */
const square = (id: string, x: number, z: number, h: number, tier: PlazaRow["tier"] = "major"): PlazaRow => {
  const ring: number[] = [];
  for (const [dx, dz] of [
    [-h, -h],
    [h, -h],
    [h, h],
    [-h, h],
  ])
    ring.push(139.9 + (x + dx) / 90_400, 35.65 + (z + dz) / 110_950);
  return {
    id,
    kind: "pedestrian",
    station: "駅",
    tier,
    at: [139.9 + x / 90_400, 35.65 + z / 110_950],
    ring,
  };
};
/** The test's frame: x east, z south (as the game's), metres from `origin`. */
const frame = (ox: number, oz: number) => (lat: number, lon: number) => ({
  x: (lon - 139.9) * 90_400 - ox,
  z: -((lat - 35.65) * 110_950) + oz,
});

describe("the shader's plaza boxes", () => {
  it("lights the plazas' boxes in the frame, a local station's dimmer, and nothing far from them", () => {
    const plazas = new StationPlazas();
    plazas.setAreas([square("a", 0, 0, 30), square("b", 300, 0, 20, "general")]);
    expect(plazas.count).toBe(2);
    plazas.update(1, frame(0, 0), 0, 0);
    expect(plazas.levelAt(0, 0)).toBeCloseTo(STATION_PLAZA.value.major.lux, 6);
    expect(plazas.levelAt(300, 0)).toBeCloseTo(STATION_PLAZA.value.general.lux, 6);
    expect(plazas.levelAt(150, 0)).toBe(0);
  });

  it("fits the boxes again when the frame moves (re-anchoring)", () => {
    const plazas = new StationPlazas();
    plazas.setAreas([square("a", 0, 0, 30)]);
    plazas.update(1, frame(0, 0), 0, 0);
    plazas.update(2, frame(1000, 0), -1000, 0);
    expect(plazas.levelAt(-1000, 0)).toBeCloseTo(STATION_PLAZA.value.major.lux, 6);
    expect(plazas.levelAt(0, 0)).toBe(0);
  });

  it("fills at most MAX_PLAZAS slots, the nearest, and empties them when there are none", () => {
    const rows = Array.from({ length: MAX_PLAZAS + 4 }, (_, i) => square(`r${i}`, i * 200, 0, 20));
    const plazas = new StationPlazas();
    plazas.setAreas(rows);
    plazas.update(1, frame(0, 0), 0, 0);
    expect(plazas.levelAt(0, 0)).toBeCloseTo(STATION_PLAZA.value.major.lux, 6);
    // The farthest areas are not in the slots.
    expect(plazas.levelAt((MAX_PLAZAS + 3) * 200, 0)).toBe(0);
    plazas.setAreas([]);
    plazas.update(1, frame(0, 0), 0, 0);
    expect(plazas.levelAt(0, 0)).toBe(0);
  });
});
