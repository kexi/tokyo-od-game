import { describe, expect, it } from "vitest";
import { shortLabel, stampPlace, STAMP_TIMES } from "../src/game/stamp";

describe("stamp", () => {
  it("scatters successive seals to the spots the Mac edition reproduces", () => {
    expect(stampPlace(0)).toEqual({ dx: -110, dy: -60, angle: -14 });
    expect(stampPlace(1)).toEqual({ dx: 27, dy: 29, angle: -13 });
    expect(stampPlace(2)).toEqual({ dx: -56, dy: -2, angle: -12 });
  });

  it("keeps a severe seal on screen longer, each gone 0.8 s after it starts to fade", () => {
    expect(STAMP_TIMES.goneMs - STAMP_TIMES.fadeMs).toBe(800);
    expect(STAMP_TIMES.goneSevereMs - STAMP_TIMES.fadeSevereMs).toBe(800);
    expect(STAMP_TIMES.fadeSevereMs).toBeGreaterThan(STAMP_TIMES.fadeMs);
  });

  it("drops the bracketed qualifier from a violation's name", () => {
    expect(shortLabel("信号無視（赤色等）")).toBe("信号無視");
  });
});
