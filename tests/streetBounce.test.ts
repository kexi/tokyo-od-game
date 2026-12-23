import { describe, expect, it } from "vitest";
import { GRAPHICS } from "../src/device";
import {
  DirectionalLight,
  HemisphereLight,
  Object3D,
  PerspectiveCamera,
  RenderTarget,
  type WebGPURenderer,
} from "../src/gpu";
import { PRESETS } from "../src/graphics";
import { bandLight, StreetBounce } from "../src/world/streetBounce";

/** The light from between two elevations on a surface facing (x, y), summed over the bearings. */
function around(x: number, y: number, from: number, to: number): number {
  const n = 64;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += bandLight(x * Math.cos((i * 2 * Math.PI) / n), y, from, to);
  return (sum * 2) / n;
}

describe("照り返し (world/streetBounce.ts)", () => {
  it("gives a level surface the whole sky, and a wall half of it", () => {
    expect(around(0, 1, 0, Math.PI / 2)).toBeCloseTo(1, 6);
    expect(around(1, 0, 0, Math.PI / 2)).toBeCloseTo(0.5, 2);
    expect(around(1, 0, -Math.PI / 2, 0)).toBeCloseTo(0.5, 2);
  });

  it("gives a surface nothing from behind it", () => {
    expect(around(0, 1, -Math.PI / 2, 0)).toBeCloseTo(0, 9);
    expect(bandLight(-1, 0, 0, Math.PI / 2)).toBeCloseTo(0, 9);
  });

  it("leaves a level surface cos² of the skyline's elevation, all round alike", () => {
    const skyline = Math.PI / 4;
    expect(around(0, 1, skyline, Math.PI / 2)).toBeCloseTo(Math.cos(skyline) ** 2, 6);
  });

  it("runs by day with the sun's shadow map only", () => {
    expect([PRESETS.ultra, PRESETS.high, PRESETS.medium, PRESETS.low].map((p) => p.streetBounce)).toEqual([
      "on",
      "on",
      "off",
      "off",
    ]);
    const street = new RenderTarget(1, 1, { readsDepth: true });
    const pass = new StreetBounce({} as WebGPURenderer, street, new Object3D());
    const lights = (day: number) => ({
      sun: new DirectionalLight(0xffffff, 1),
      sky: new HemisphereLight(0xffffff, 0x444444, 1),
      day,
      street: 0,
    });
    const before = { ...GRAPHICS.settings };
    try {
      Object.assign(GRAPHICS.settings, { streetBounce: "on", shadows: "2048" });
      expect(pass.isActive()).toBe(false);
      pass.update(new PerspectiveCamera(), lights(1));
      expect(pass.isActive()).toBe(true);
      pass.update(new PerspectiveCamera(), lights(0));
      expect(pass.isActive(), "at night").toBe(false);
      pass.update(new PerspectiveCamera(), lights(1));
      GRAPHICS.settings.shadows = "off";
      expect(pass.isActive(), "without shadows").toBe(false);
    } finally {
      Object.assign(GRAPHICS.settings, before);
    }
  });
});
