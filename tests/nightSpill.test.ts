import { describe, expect, it } from "vitest";
import { bloomSettings } from "../src/world/bloom";
import {
  BUILT_GROUND_LUX,
  groundNightLux,
  groundSpillLux,
  OPEN_GROUND_LUX,
  SHOP_FOOT_LUX,
  wallSpillLux,
  WALL_FALLOFF_M,
  WALL_FOOT_LUX,
  wallNightLux,
} from "../src/world/nightSpill";
import { STATION_PLAZA } from "../src/world/stationLight";
import { lightBalance } from "../src/world/skyLight";
import { FAR_LUX, lampsOn, LUX } from "../src/world/streetLights";

describe("the street lamps' light on walls", () => {
  it("is brightest at the foot and falls with height", () => {
    let last = Infinity;
    for (let h = 0; h <= 60; h += 2) {
      const lux = wallSpillLux(h, 0);
      expect(lux).toBeLessThan(last);
      last = lux;
    }
    expect(wallSpillLux(0, 0)).toBe(WALL_FOOT_LUX);
    // Above the lamps (10–12 m) less than half, a tower's top next to nothing.
    expect(wallSpillLux(12, 0)).toBeLessThan(WALL_FOOT_LUX / 2);
    expect(wallSpillLux(60, 0)).toBeLessThan(0.1);
    // Below the base (a wall's foot under a sloping street) as at the foot.
    expect(wallSpillLux(-3, 0)).toBe(WALL_FOOT_LUX);
  });

  it("is stronger on a shop front while its shops are open, and only near the ground", () => {
    expect(wallSpillLux(0, 1)).toBe(WALL_FOOT_LUX + SHOP_FOOT_LUX);
    expect(wallSpillLux(1, 0.5)).toBeGreaterThan(wallSpillLux(1, 0));
    expect(wallSpillLux(1, 1)).toBeGreaterThan(wallSpillLux(1, 0.5));
    // Closed shops add nothing; the shops' light is gone two storeys up.
    expect(wallSpillLux(5, 0)).toBeCloseTo(WALL_FOOT_LUX * Math.exp(-5 / WALL_FALLOFF_M), 9);
    expect(wallSpillLux(20, 1) - wallSpillLux(20, 0)).toBeLessThan(0.1);
  });

  it("lights a wall's foot less than the street's carriageway is lit, the shops aside", () => {
    expect(WALL_FOOT_LUX).toBeLessThan(FAR_LUX.street);
    expect(WALL_FOOT_LUX).toBeGreaterThanOrEqual(FAR_LUX.street * 0.3);
  });
});

describe("the street lamps' light on the ground off the roads", () => {
  it("lights built-up ground at most as the paving beside a street, open ground less", () => {
    expect(groundSpillLux(1)).toBe(BUILT_GROUND_LUX);
    expect(groundSpillLux(0)).toBe(OPEN_GROUND_LUX);
    expect(BUILT_GROUND_LUX).toBeLessThanOrEqual(FAR_LUX.paving);
    expect(OPEN_GROUND_LUX).toBeLessThanOrEqual(FAR_LUX.residential);
    expect(groundSpillLux(0.5)).toBeGreaterThan(groundSpillLux(0));
    expect(groundSpillLux(0.5)).toBeLessThan(groundSpillLux(1));
    // Shares out of range (the weights' sums) are clamped.
    expect(groundSpillLux(1.4)).toBe(BUILT_GROUND_LUX);
    expect(groundSpillLux(-0.2)).toBe(OPEN_GROUND_LUX);
  });
});

describe("the lamps' light now", () => {
  it("is nothing by day, clear or raining, and full at night", () => {
    // The shared uniform is LED colour × LUX × lampsOn(darkness): StreetLights.fillFar.
    expect(lampsOn(0)).toBe(0);
    expect(lampsOn(0 + 0.12)).toBe(0);
    expect(lampsOn(1)).toBe(1);
  });

  it("keeps a white wall's foot under the night's bloom threshold (at most in its soft knee)", () => {
    // Exposed radiance of a perfectly white wall at its foot with every shop open, every lamp lit:
    // albedo / π × LUX × lx × the night exposure, under the night's bloom threshold.
    const night = lightBalance(-20, 0);
    const radiance = (1 / Math.PI) * LUX * wallSpillLux(0, 1) * night.exposure;
    expect(radiance).toBeLessThan(bloomSettings(1, 0).threshold);
  });

  it("keeps a white wall and white paint under the bloom threshold in a hub's plaza too", () => {
    // The station's plaza tops the light up (max), it does not add: the foot of a white shop wall
    // on the plaza, and white road paint or paving at the plaza's level, stay under the threshold.
    const night = lightBalance(-20, 0);
    const perLux = (1 / Math.PI) * LUX * night.exposure;
    for (const { lux: level } of Object.values(STATION_PLAZA.value)) {
      expect(perLux * wallNightLux(0, 1, level)).toBeLessThan(bloomSettings(1, 0).threshold);
      expect(perLux * groundNightLux(1, level)).toBeLessThan(bloomSettings(1, 0).threshold);
    }
  });
});
