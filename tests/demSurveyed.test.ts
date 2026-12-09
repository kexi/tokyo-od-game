import { afterEach, describe, expect, it, vi } from "vitest";
import { Geoid } from "../src/geo/geoid";
import { DemStore } from "../src/world/dem";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function surveyedFixture() {
  const dem = new DemStore(new Geoid(null));
  const ready = new Map<string, Float32Array | null>();
  Reflect.set(dem, "surveyedReady", ready);
  return { dem, ready };
}

describe("surveyed water-height queries", () => {
  // Reading the tile it read last gives the same nearest pixel as a lookup, with the floor and the
  // remainder of negative coordinates, a NaN pixel and a NaN coordinate; one lookup per tile change.
  it("retains nearest-pixel samples across negative coordinates, tile changes and NaN", () => {
    const { dem, ready } = surveyedFixture();
    const negative = new Float32Array(65536).fill(-7);
    negative[255 * 256 + 255] = Number.NaN;
    ready.set("-1/-1", negative);
    ready.set("0/-1", new Float32Array(65536).fill(5));
    const get = vi.spyOn(ready, "get");
    expect(dem.surveyedAt(-10.5, -20.25)).toBe(-7);
    expect(dem.surveyedAt(-1.5, -2.25)).toBe(-7);
    expect(dem.surveyedAt(-0.5, -0.5)).toBeNaN();
    expect(get).toHaveBeenCalledTimes(1);
    expect(dem.surveyedAt(0.5, -0.5)).toBe(5);
    expect(dem.surveyedAt(-10.5, -20.25)).toBe(-7);
    expect(get).toHaveBeenCalledTimes(3);
    expect(dem.surveyedAt(Number.NaN, 0)).toBeNaN();
  });

  // A tile not loaded yet is not remembered, and a tile loadSurveyed registers replaces the one
  // read last: the next read sees what arrived.
  it("sees a missing or cached surveyed tile arrive through loadSurveyed", async () => {
    const { dem, ready } = surveyedFixture();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, text: async () => "12,e" })),
    );
    expect(dem.surveyedAt(0, 0)).toBeNaN();
    await dem.loadSurveyed(0, 0);
    expect(dem.surveyedAt(0, 0)).toBe(12);
    expect(dem.surveyedAt(1, 0)).toBeNaN();
    ready.set("1/0", new Float32Array(65536).fill(7));
    expect(dem.surveyedAt(256, 0)).toBe(7);
    await dem.loadSurveyed(1, 0);
    expect(dem.surveyedAt(256, 0)).toBe(12);
    expect(dem.surveyedAt(257, 0)).toBeNaN();
  });

  // A read that failed (forgotten for a retry) leaves no tile behind, and the retry's tile is seen.
  it("sees the retried tile after a failed read of the text edition", async () => {
    const { dem } = surveyedFixture();
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue({ ok: true, text: async () => "3,4" });
    vi.stubGlobal("fetch", fetch);
    await dem.loadSurveyed(0, 0);
    expect(dem.surveyedAt(0, 0)).toBeNaN();
    await dem.loadSurveyed(0, 0);
    expect(dem.surveyedAt(0, 0)).toBe(3);
    expect(dem.surveyedAt(1, 0)).toBe(4);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
