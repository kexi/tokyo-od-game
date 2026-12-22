import { describe, expect, it } from "vitest";
import {
  AIR_TOP,
  airFor,
  airlight,
  EARTH_RADIUS,
  erfcx,
  hazePhase,
  layerColumn,
  MULTI,
  multiRow,
  multiTable,
  OZONE_CENTRE,
  OZONE_HALF,
  ozoneColumn,
  RAYLEIGH_HEIGHT,
  rayleighPhase,
  rayLength,
  shownColour,
  skyAdaptation,
  skyIrradiance,
  skyRadiance,
  SUN_ABOVE_AIR,
  sunThrough,
} from "../src/world/airModel";
import { dryHazeHeight, HAZE_HEIGHT } from "../src/world/environment";
import { lightBalance, type Rgb, skyShown } from "../src/world/skyLight";

const sinDeg = (deg: number) => Math.sin((deg * Math.PI) / 180);
const luma = (c: Rgb) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const clear = airFor(3.912 / 25_000, 1100, 0);
const table = multiTable(clear);

/** ∫ density along the ray by many small steps: what the closed forms stand in for. */
function column(h: number, mu: number, density: (h: number) => number): number {
  const { length } = rayLength(h, mu);
  const r = EARTH_RADIUS + h;
  const steps = 40_000;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const t = ((i + 0.5) / steps) * length;
    sum += density(Math.sqrt(r * r + t * t + 2 * r * mu * t) - EARTH_RADIUS);
  }
  return (sum * length) / steps;
}

describe("the closed forms against the integral", () => {
  it("erfcx is 1 at 0 and 1/(z√π) far out", () => {
    expect(erfcx(0)).toBeCloseTo(1, 6);
    expect(erfcx(50) * 50 * Math.sqrt(Math.PI)).toBeCloseTo(1, 3);
    // Known values: erfcx(0.5) = 0.61569, erfcx(1) = 0.42758, erfcx(2) = 0.25540.
    for (const [z, value] of [
      [0.5, 0.61569],
      [1, 0.42758],
      [2, 0.2554],
    ] as const)
      expect(Math.abs(erfcx(z) / value - 1)).toBeLessThan(0.01);
  });

  it("the molecules' and the haze's columns are within 1.5 %, below the horizon too", () => {
    for (const height of [1100, RAYLEIGH_HEIGHT])
      for (const [h, deg] of [
        [0, 90],
        [0, 10],
        [0, 0],
        [3000, 2],
        [3000, -1],
        [10_000, -2.5],
      ] as const) {
        const truth = column(h, sinDeg(deg), (at) => Math.exp(-at / height));
        expect(Math.abs(layerColumn(h, sinDeg(deg), height) / truth - 1)).toBeLessThan(0.015);
      }
  });

  it("ozone's is within 20 % at worst: twice through the layer for a sun below the horizon", () => {
    const density = (at: number) => Math.max(0, 1 - Math.abs(at - OZONE_CENTRE) / OZONE_HALF);
    for (const [h, deg] of [
      [0, 90],
      [0, 5],
      [0, 0],
      [25_000, 0],
      [30_000, -5],
      [50_000, -5],
      [70_000, -7],
    ] as const) {
      const truth = column(h, sinDeg(deg), density);
      expect(Math.abs(ozoneColumn(h, sinDeg(deg)) / truth - 1)).toBeLessThan(0.2);
    }
  });
});

describe("the air", () => {
  it("has the visibility's extinction, molecules and haze together, and grey drops in rain", () => {
    expect(clear.haze[1] + 13.558e-6).toBeCloseTo(3.912 / 25_000, 9);
    expect(clear.haze[2]).toBeGreaterThan(clear.haze[0]);
    const rain = airFor(1e-3, 3000, 1);
    expect(rain.haze[0]).toBe(rain.haze[2]);
  });

  it("scatters every photon somewhere: both phase functions integrate to 1", () => {
    for (const phase of [rayleighPhase, hazePhase]) {
      let sum = 0;
      for (let i = 0; i < 4000; i++) sum += phase(-1 + (i + 0.5) / 2000);
      expect((sum / 2000) * 2 * Math.PI).toBeCloseTo(1, 3);
    }
  });

  it("reddens the sun as it sinks, and shades the ground from it after sunset but not the high air", () => {
    const share = (deg: number) => {
      const [r, , b] = sunThrough(clear, 0, sinDeg(deg));
      return b / r;
    };
    expect(share(50)).toBeGreaterThan(share(10));
    expect(share(10)).toBeGreaterThan(share(2));
    expect(sunThrough(clear, 0, sinDeg(-3))).toEqual([0, 0, 0]);
    expect(sunThrough(clear, 40_000, sinDeg(-3))[0]).toBeGreaterThan(0);
  });

  it("sends the ground the sunlight the street is lit with at 50° (skyLight.ts)", () => {
    const [r, g, b] = sunThrough(clear, 0, sinDeg(50)).map((v) => v * SUN_ABOVE_AIR);
    const lit = luma({ r: r!, g: g!, b: b! });
    expect(Math.abs(lit / lightBalance(50, 0).sunIntensity - 1)).toBeLessThan(0.05);
  });
});

describe("the sky", () => {
  const sky = (deg: number, up: number, c: number) => skyRadiance(clear, table, 0, up, sinDeg(deg), c).light;

  it("is blue overhead at noon, warm by a low sun, and blue again after sunset (the ozone)", () => {
    const zenith = sky(50, 1, sinDeg(50));
    expect(zenith.b / zenith.r).toBeGreaterThan(2);
    const sunset = sky(2, sinDeg(2), 1);
    expect(sunset.r).toBeGreaterThan(sunset.b);
    const blueHour = sky(-5, 1, sinDeg(-5));
    expect(blueHour.b).toBeGreaterThan(blueHour.g * 1.2);
    expect(blueHour.g).toBeGreaterThan(blueHour.r);
  });

  it("meets the haze at the horizon: the far city fades into the sky behind it", () => {
    for (const deg of [50, 20, 8])
      for (const c of [-0.6, 0, 0.6]) {
        const near = airlight(clear, table, 35, sinDeg(deg));
        const haze = {
          r: near.molecules.r * rayleighPhase(c) + near.haze.r * hazePhase(c) + near.around.r,
          g: near.molecules.g * rayleighPhase(c) + near.haze.g * hazePhase(c) + near.around.g,
          b: near.molecules.b * rayleighPhase(c) + near.haze.b * hazePhase(c) + near.around.b,
        };
        const horizon = skyRadiance(clear, table, 35, 0, sinDeg(deg), c).light;
        expect(Math.abs(luma(haze) / luma(horizon) - 1)).toBeLessThan(0.25);
      }
  });

  it("lets a ray to space through the whole air and stops one at the ground", () => {
    expect(rayLength(0, 1)).toEqual({ length: AIR_TOP, isGround: false });
    expect(rayLength(1000, -1).isGround).toBe(true);
    expect(rayLength(1000, -1).length).toBeCloseTo(1000, 3);
  });

  it("makes the further scattering row by row the same as at once", () => {
    const rows = new Float32Array(table.length);
    for (let row = 0; row < MULTI.rows; row++) rows.set(multiRow(clear, row), row * MULTI.columns * 3);
    expect(rows).toEqual(table);
    expect(table.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
  });
});

describe("a foggy day under a clear sky", () => {
  it("keeps the sun on the fog: the horizon stays as bright as a clear day's and turns no darker orange", () => {
    const mu = sinDeg(17);
    const horizon = (visibility: number) => {
      const extinction = 3.912 / visibility;
      const air = airFor(extinction, dryHazeHeight(extinction), 0);
      return skyRadiance(air, multiTable(air), 2, sinDeg(2), mu, 0).light;
    };
    const usual = horizon(25_000);
    for (const visibility of [900, 2000, 5000]) {
      const foggy = horizon(visibility);
      expect(luma(foggy) / luma(usual)).toBeGreaterThan(0.6);
      expect(foggy.r / foggy.b).toBeLessThan(2);
    }
  });

  it("leaves a clear day's haze as high as it was", () => {
    expect(dryHazeHeight(3.912 / 25_000)).toBe(HAZE_HEIGHT.dry);
  });
});

describe("the colours as shown", () => {
  it("keep their luminance: blues purer, a low sun's red nearer to yellow, grey as it is", () => {
    const blue = { r: 0.1, g: 0.2, b: 0.4 };
    const red = { r: 0.12, g: 0.03, b: 0.005 };
    for (const c of [blue, red]) expect(luma(shownColour(c))).toBeCloseTo(luma(c), 6);
    expect(shownColour(blue).b / shownColour(blue).r).toBeGreaterThan(4);
    expect(shownColour(red).r / shownColour(red).g).toBeLessThan(red.r / red.g);
    expect(shownColour({ r: 0.2, g: 0.2, b: 0.2 }).b).toBeCloseTo(0.2, 6);
    expect(shownColour({ r: 0, g: 0, b: 0 })).toEqual({ r: 0, g: 0, b: 0 });
  });
});

describe("the eye's adaptation", () => {
  it("is 1 for a high sun and shows the clear sky as bright as skyShown says, down to −9°", () => {
    const noon = luma(skyIrradiance(clear, table, sinDeg(50)));
    for (const deg of [70, 50, 20, 5, 0, -4, -8]) {
      const shown = (luma(skyIrradiance(clear, table, sinDeg(deg))) / noon) * skyAdaptation(deg);
      expect(shown / skyShown(deg)).toBeCloseTo(1, 1);
    }
  });

  it("opens without a jump as the sun sets", () => {
    let prev = skyAdaptation(30);
    // To −8°, where the clear sky is all but gone (skyLeft).
    for (let deg = 29.9; deg >= -8; deg -= 0.1) {
      const next = skyAdaptation(deg);
      expect(Math.abs(Math.log(next / prev))).toBeLessThan(0.15);
      prev = next;
    }
    expect(skyAdaptation(-5)).toBeGreaterThan(skyAdaptation(10));
  });
});
