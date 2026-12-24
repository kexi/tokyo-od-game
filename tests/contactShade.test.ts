import { describe, expect, it } from "vitest";
import { GRAPHICS } from "../src/device";
import {
  DirectionalLight,
  HemisphereLight,
  PerspectiveCamera,
  RenderTarget,
  type WebGPURenderer,
} from "../src/gpu";
import { PRESETS } from "../src/graphics";
import { ContactShade, leftOfLight, STRENGTH, sunRatio } from "../src/world/contactShade";
import { lightBalance } from "../src/world/skyLight";

const luma = (c: { r: number; g: number; b: number }) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

describe("隙間の陰 (world/contactShade.ts)", () => {
  it("takes the skylight off, and leaves the sun's own light alone", () => {
    expect(leftOfLight(1, 0)).toBe(1);
    expect(leftOfLight(0, 0)).toBeCloseTo(1 - STRENGTH, 9);
    // Of a surface lit four times as much by the sun as by the sky, a fifth is the sky's to lose.
    expect(leftOfLight(0, 4)).toBeCloseTo(1 - STRENGTH / 5, 9);
  });

  it("takes a winter day's road as about 4.9 times as bright in the sun as in the shade", () => {
    // 千葉, 19 December 11:00: the sun about 30° up (knowledge/chiba-lookdev.md).
    const light = lightBalance(30, 0);
    const ratio = sunRatio(
      light.sunIntensity * luma(light.sunColor),
      light.hemiIntensity * luma(light.hemiSky),
    );
    const road = 1 + ratio * Math.sin(Math.PI / 6);
    expect(road).toBeGreaterThan(4.5);
    expect(road).toBeLessThan(5.3);
  });

  it("is off on 低 and costs nothing there", () => {
    expect(PRESETS.low.contactShade).toBe("off");
    const pass = new ContactShade({} as WebGPURenderer, new RenderTarget(1, 1, { readsDepth: true }));
    const lights = {
      sun: new DirectionalLight(0xffffff, 1),
      sky: new HemisphereLight(0xffffff, 0x444444, 1),
      hasShadows: true,
    };
    const before = GRAPHICS.settings.contactShade;
    try {
      GRAPHICS.settings.contactShade = "high";
      expect(pass.isActive(), "before the first frame's camera").toBe(false);
      pass.update(new PerspectiveCamera(), lights);
      expect(pass.isActive()).toBe(true);
      GRAPHICS.settings.contactShade = "off";
      expect(pass.isActive()).toBe(false);
    } finally {
      GRAPHICS.settings.contactShade = before;
    }
  });
});
