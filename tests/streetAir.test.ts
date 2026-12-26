import { describe, expect, it } from "vitest";
import {
  DirectionalLight,
  PerspectiveCamera,
  RenderTarget,
  SpotLight,
  Vector3,
  type WebGPURenderer,
} from "../src/gpu";
import { GRAPHICS } from "../src/device";
import { ATMOSPHERE } from "../src/world/atmosphere";
import { litLens, STREET_LIGHT_UNIFORMS } from "../src/world/streetLights";
import {
  SHADE_TAKEN,
  SHAFT_FADE_FROM,
  SHAFT_REACH,
  shaftFade,
  shaftWeight,
  STREET_VISIBILITY,
  StreetAir,
  streetHaze,
  mistExtinction,
} from "../src/world/streetAir";
import { sampleOffset } from "../src/world/viewDepth";

describe("the sunlight of the streets' air", () => {
  it("covers open streets in low mist during snowfall and leaves the tunnel and clear sky alone", () => {
    expect(mistExtinction(3.912 / 25000, 1)).toBe(0);
    expect(mistExtinction(3.912 / 1300, 0)).toBe(0);
    const snow = mistExtinction(3.912 / 1300, 1);
    expect(snow).toBeGreaterThan(mistExtinction(3.912 / 4000, 1));
    expect(mistExtinction(3.912 / 1300, 0.5)).toBe(snow / 2);
    expect(Math.exp(-140 * mistExtinction(1, 1))).toBeGreaterThan(0.6);
  });
  it("takes a share of the haze's sunlight back in the shade, and adds the streets' own haze in the sun", () => {
    expect(shaftWeight(0, 4, 1)).toBe(-SHADE_TAKEN);
    expect(shaftWeight(1, 4, 1)).toBe(4);
    // Past the shadow map everything is lit and nothing is added: no edge shows where the march ends.
    expect(shaftWeight(1, 4, shaftFade(SHAFT_REACH))).toBeCloseTo(0, 9);
    expect(shaftFade(SHAFT_FADE_FROM)).toBe(1);
  });

  it("adds no haze once the weather's own is thicker", () => {
    expect(streetHaze(3.912 / 25_000, STREET_VISIBILITY)).toBeCloseTo(25_000 / STREET_VISIBILITY - 1, 6);
    expect(streetHaze(3.912 / 1000, STREET_VISIBILITY)).toBe(0);
  });
});

describe("where a signal head shines from", () => {
  it("is the lit lens: red to the approaching driver's right, green to the left, whatever way it faces", () => {
    // Facing south (+z): the driver comes from there going north, with east (+x) on the right.
    const red = litLens("red", 0, 1);
    expect(red.x).toBeGreaterThan(0.2);
    expect(red.z).toBeCloseTo(0, 9);
    expect(litLens("green", 0, 1).x).toBeCloseTo(-red.x, 9);
    expect(litLens("yellow", 0, 1).x).toBeCloseTo(0, 9);
    expect(litLens("flashingRed", 0, 1)).toEqual(red);
    // Facing east (+x): the driver goes west, with north (−z) on the right.
    expect(litLens("red", 1, 0).z).toBeCloseTo(-red.x, 9);
  });
});

describe("the offsets of the march", () => {
  it("are sixteen different ones, evenly spread, in any 4 × 4 pixels", () => {
    for (const [left, top] of [
      [0, 0],
      [5, 2],
      [1023, 767],
    ]) {
      const found: number[] = [];
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) found.push(sampleOffset(left + x, top + y));
      const sorted = found.toSorted((a, b) => a - b);
      expect(sorted).toEqual(Array.from({ length: 16 }, (_, i) => (i + 0.5) / 16));
    }
  });
});

describe("when the pass runs", () => {
  const camera = new PerspectiveCamera();
  const make = () => new StreetAir({} as WebGPURenderer, new RenderTarget(1, 1, { readsDepth: true }));
  const lights = (over = {}) => ({
    sun: new DirectionalLight(0xffffff, 3),
    hasShadows: true,
    openness: 1,
    headlamps: [] as SpotLight[],
    ...over,
  });
  const withAir = (sunlight: Vector3, setting: "off" | "low" | "high", run: () => void) => {
    const before = { light: ATMOSPHERE.fogHazeLight.clone(), setting: GRAPHICS.settings.streetAir };
    const state = STREET_LIGHT_UNIFORMS.stState.value.clone();
    ATMOSPHERE.fogHazeLight.copy(sunlight);
    GRAPHICS.settings.streetAir = setting;
    STREET_LIGHT_UNIFORMS.stState.value.set(0, 0, 0, 0);
    try {
      run();
    } finally {
      ATMOSPHERE.fogHazeLight.copy(before.light);
      GRAPHICS.settings.streetAir = before.setting;
      STREET_LIGHT_UNIFORMS.stState.value.copy(state);
    }
  };

  it("costs nothing under an overcast sky by day, with no shadow map, or with the setting off", () => {
    const air = make();
    withAir(new Vector3(0, 0, 0), "high", () => {
      air.update(camera, lights());
      expect(air.isActive()).toBe(false);
    });
    withAir(new Vector3(5, 4, 2), "high", () => {
      air.update(camera, lights({ hasShadows: false }));
      expect(air.isActive()).toBe(false);
      air.update(camera, lights());
      expect(air.isActive()).toBe(true);
    });
    withAir(new Vector3(5, 4, 2), "off", () => {
      air.update(camera, lights());
      expect(air.isActive()).toBe(false);
    });
  });

  it("runs at night for the street lamps, and for the headlamps alone", () => {
    const air = make();
    withAir(new Vector3(0, 0, 0), "low", () => {
      STREET_LIGHT_UNIFORMS.stState.value.set(3, 0, 0, 0);
      air.update(camera, lights());
      expect(air.isActive()).toBe(true);
      STREET_LIGHT_UNIFORMS.stState.value.set(0, 0, 0, 0);
      const lamp = new SpotLight(0xffffff, 70, 110, 0.48, 0.55, 1.1);
      air.update(camera, lights({ headlamps: [lamp] }));
      expect(air.isActive()).toBe(true);
      lamp.intensity = 0;
      air.update(camera, lights({ headlamps: [lamp] }));
      expect(air.isActive()).toBe(false);
    });
  });
});
