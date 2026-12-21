import { describe, expect, it } from "vitest";
import {
  STATION_BANDS,
  STATION_GLASS_SHARE,
  STATION_MIN_HEIGHT_M,
  isStationName,
  isStationOpen,
  stationGlassShare,
} from "../src/world/stationFacade";

describe("isStationName", () => {
  it("takes the names PLATEAU gives station buildings (seen in 12101, 13104, 13113 tiles, 2026-12-20)", () => {
    for (const name of ["千葉駅", "新宿駅", "渋谷駅", "京成千葉駅", " 東京駅 ", "どこか駅舎", "どこか駅ビル"])
      expect(isStationName(name)).toBe(true);
  });

  it("leaves out what only stands by a station, and no name", () => {
    for (const name of [
      "渋谷警察署渋谷駅前交番",
      "新宿駅南口郵便局",
      "新宿ミライナタワー",
      "駅",
      "",
      null,
      undefined,
      3,
    ])
      expect(isStationName(name)).toBe(false);
  });
});

describe("the station's bands", () => {
  it("stack from the foot without gaps, the sign inside its band and the glass inside a module", () => {
    const b = STATION_BANDS.value;
    expect(b.plinth).toBeLessThan(b.transom);
    expect(b.transom).toBeLessThan(b.concourseTop);
    expect(b.concourseTop).toBeLessThan(b.fasciaTop);
    expect(b.fasciaTop).toBeLessThanOrEqual(b.sign[0]);
    expect(b.sign[0]).toBeLessThan(b.signBar[0]);
    expect(b.signBar[1]).toBeLessThan(b.sign[1]);
    expect(b.sign[1]).toBeLessThanOrEqual(b.signTop);
    expect(b.glassFoot / b.module + STATION_GLASS_SHARE[1]).toBeLessThan(1);
  });

  it("are only drawn on a building tall enough to hold the sign band", () => {
    expect(STATION_MIN_HEIGHT_M).toBeLessThan(STATION_BANDS.value.signTop);
    expect(STATION_MIN_HEIGHT_M).toBeGreaterThan(STATION_BANDS.value.fasciaTop);
  });

  it("give every building a glass share within the range", () => {
    expect(stationGlassShare(0)).toBe(STATION_GLASS_SHARE[0]);
    expect(stationGlassShare(0.999)).toBeLessThan(STATION_GLASS_SHARE[1]);
  });
});

describe("isStationOpen", () => {
  it("is open from the first train to the last, past midnight", () => {
    expect(isStationOpen(4)).toBe(false);
    expect(isStationOpen(5)).toBe(true);
    expect(isStationOpen(12)).toBe(true);
    expect(isStationOpen(23.9)).toBe(true);
    expect(isStationOpen(0.5)).toBe(true);
    expect(isStationOpen(1)).toBe(false);
  });
});
