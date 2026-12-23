import { describe, expect, it } from "vitest";
import { GRAPHICS } from "../src/device";
import { PerspectiveCamera, RenderTarget, Texture, type WebGPURenderer } from "../src/gpu";
import { PRESETS } from "../src/graphics";
import { smoothness, StreetMirror } from "../src/world/streetMirror";

/** The share of the sky a plain surface reflects, as src/gpu/program.ts works it out. */
function share(roughness: number, facing: number): number {
  const f0 = 0.04;
  const fresnel = f0 + (Math.max(1 - roughness, f0) - f0) * (1 - facing) ** 5;
  return fresnel * (1 - 0.5 * roughness);
}

describe("街の映り込み (world/streetMirror.ts)", () => {
  it("tells dry asphalt from wet roads, puddles and glass by what they reflect", () => {
    // From the driver's eye: a road 5–80 m ahead is seen at a cosine of 0.25–0.015.
    for (const facing of [0.015, 0.05, 0.12, 0.25]) {
      expect(smoothness(share(0.92, facing), facing), `dry asphalt at ${facing}`).toBeLessThan(0.3);
      expect(smoothness(share(0.32, facing), facing), `a wet road at ${facing}`).toBeGreaterThan(0.5);
      expect(smoothness(share(0.052, facing), facing), `a puddle at ${facing}`).toBeGreaterThan(0.85);
    }
    // A concrete wall and a window, looked at squarely.
    expect(smoothness(share(0.9, 1), 1)).toBeLessThan(0.3);
    expect(smoothness(share(0.07, 1), 1)).toBeGreaterThan(0.5);
  });

  it("runs only with a sky to exchange, and not on 中 and 低", () => {
    expect(PRESETS.ultra.streetMirror).toBe("high");
    expect(PRESETS.high.streetMirror).toBe("low");
    expect(PRESETS.medium.streetMirror).toBe("off");
    expect(PRESETS.low.streetMirror).toBe("off");
    const pass = new StreetMirror({} as WebGPURenderer, new RenderTarget(1, 1, { readsDepth: true }));
    const before = GRAPHICS.settings.streetMirror;
    try {
      GRAPHICS.settings.streetMirror = "high";
      expect(pass.isActive(), "before the first frame's camera").toBe(false);
      // 空の映り込み なし: the studio's light, which is no picture of the sky.
      pass.update(new PerspectiveCamera(), null, 1);
      expect(pass.isActive()).toBe(false);
      pass.update(new PerspectiveCamera(), new Texture(), 1);
      expect(pass.isActive()).toBe(true);
      GRAPHICS.settings.streetMirror = "off";
      expect(pass.isActive()).toBe(false);
    } finally {
      GRAPHICS.settings.streetMirror = before;
    }
  });
});
