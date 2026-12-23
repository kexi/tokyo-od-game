import { describe, expect, it } from "vitest";
import { PRESETS } from "../src/graphics";
import { ABERRATION, advanceFilm, film, GRAIN, VIGNETTE } from "../src/render/lens";

describe("フィルムの質感 (render/lens.ts)", () => {
  it("follows the graphics setting each frame", () => {
    advanceFilm(false);
    expect(film.value).toBe(0);
    advanceFilm(true);
    expect(film.value).toBe(1);
  });

  it("is on for the computer presets and off for 低", () => {
    expect(PRESETS.ultra.film).toBe("on");
    expect(PRESETS.high.film).toBe("on");
    expect(PRESETS.medium.film).toBe("on");
    expect(PRESETS.low.film).toBe("off");
  });

  it("stays subtle enough to drive by", () => {
    // Red and blue each lie under 2 px from green at the corner of a 1920 × 1080 frame.
    expect(ABERRATION * 1100).toBeLessThan(2);
    expect(VIGNETTE).toBeLessThanOrEqual(0.3);
    // Under 5 of 255 at the mid-tones.
    expect(GRAIN * 255).toBeLessThan(5);
  });
});
