import { describe, expect, it } from "vitest";
import {
  BRIGHT_KEY,
  DARK_KEY,
  LEAST_STOPS,
  MOST_STOPS,
  stopsFor,
  streetLuminance,
} from "../src/world/autoExposure";

/** A picture of `count` pixels, each of a luminance (as the shader stores it: its log2 from −12, over 20 stops). */
function picture(...parts: Array<[count: number, luminance: number]>): Uint8Array {
  const bytes = parts.flatMap(([count, luminance]) => {
    const v = Math.round(((Math.log2(luminance) + 12) / 20) * 255);
    return Array.from({ length: count }, () => [v, v, v, 255]).flat();
  });
  return Uint8Array.from(bytes);
}

describe("明るさの自動調整 (world/autoExposure.ts)", () => {
  it("reads the street's brightness past the sky and the darkest corners", () => {
    const street = streetLuminance(picture([60, 0.1], [30, 8], [8, 0.0005]))!;
    expect(Math.abs(Math.log2(street / 0.1))).toBeLessThan(0.1);
    expect(streetLuminance(new Uint8Array(0))).toBeNull();
  });

  it("leaves a sunny street alone and lifts one in the shade, within bounds", () => {
    for (const shown of [DARK_KEY, 0.12, BRIGHT_KEY]) {
      expect(stopsFor(shown, 1, 1)).toBeCloseTo(0, 9);
      expect(stopsFor(shown / 1.15, 1.15, 1)).toBeCloseTo(0, 9);
    }
    const shade = stopsFor(DARK_KEY / 2, 1, 1);
    // Part of the way: a street in the shade stays darker than one in the sun.
    expect(shade).toBeGreaterThan(0.4);
    expect(shade).toBeLessThan(1);
    expect(stopsFor(1e-9, 1, 1)).toBe(MOST_STOPS);
    expect(stopsFor(100, 1, 1)).toBe(LEAST_STOPS);
  });

  it("leaves the night as it was set", () => {
    expect(stopsFor(0.001, 0.8, 0)).toBeCloseTo(0, 9);
  });
});
