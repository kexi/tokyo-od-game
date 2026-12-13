import { describe, expect, it } from "vitest";
import { Color, DataUtils } from "../src/gpu";
import { acesInverse, displayToRadiance, NEAR_BLACK, RADIANCE_MAX } from "../src/render/untonemapped";
import { agxContrastInverse, agxInverse, AGX_WHITE } from "../src/render/agxInverse";
import { readToneMap, toneMapFor, TONE_MAPS, type ToneMapId } from "../src/render/toneMap";
import { bloomSettings, bloomShare } from "../src/world/bloom";
import { aces as threeAces, agx, neutral } from "./toneMaps";

type Rgb = [number, number, number];

/** The canvas value (0…255, before rounding) of a linear colour: three's sRGB transfer. */
const encoded = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255;
/** The linear colour of a canvas value (0…1). */
const decoded = (e: number) => (e <= 0.04045 ? e / 12.92 : Math.pow((e + 0.055) / 1.055, 2.4));
/** The linear colour of a hex colour, as three's Color reads it (sRGB → linear working space). */
const linear = (hex: number): Rgb => {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
};
/**
 * How close the screen shows a reachable colour, in display steps (1/255). It must be within a
 * step; the inverse is exact, so a hundredth (a whole step would let the GLSL chunk's slightly
 * different fit pass).
 */
const EXACT = 0.01;
/** How far, in display steps, the screen shows the radiance drawn for `want` off `want`. */
function steps(want: Rgb, exposure: number): Rgb {
  const shown = threeAces(displayToRadiance(want, exposure, "aces"), exposure);
  return shown.map((x, i) => encoded(x) - encoded(want[i])) as Rgb;
}
const worst = (d: readonly number[]) => Math.max(...d.map(Math.abs));
const scaled = (c: Rgb, k: number): Rgb => c.map((x) => x * k) as Rgb;
/** All channels ≥ 0: some radiance shows this colour. */
const isReachable = (want: Rgb) => acesInverse(want).every((x) => x >= 0);

// The lamps (world/trafficControl.ts, world/orbis.ts).
const RED = linear(0xff2a1a);
const AMBER = linear(0xffc21a);
const GREEN = linear(0x19e6b4);
const PED_STOP = linear(0xff3a24);
const LAMP_OFF = linear(0x1d2226);
const ORBIS_RED = linear(0xff3020);
const ORBIS_REST = linear(0x2a0909);
const WHITE: Rgb = [1, 1, 1];
// The lens artwork (assets/signals/textures/lens_led.png): its mean (what a distant lens's mip
// shows) and its diffuser between the LEDs; its LEDs are white (1).
const ARTWORK_MEAN = 0.392;
const DIFFUSER = 0.155;
// The exposure through the day: night 0.8, noon 1, a low sun up to ~1.4 (world/skyLight.ts).
const EXPOSURES = [0.8, 1, 1.4];

describe("a colour shown as it is through the frame's ACES (render/untonemapped.ts)", () => {
  it("shows white, greys, black and the lamps within a display step, at any exposure", () => {
    const colours: Rgb[] = [
      WHITE,
      [0.5, 0.5, 0.5],
      [0.05, 0.05, 0.05],
      [0, 0, 0],
      RED,
      PED_STOP,
      ORBIS_RED,
      ORBIS_REST,
      LAMP_OFF,
      // The green and amber lamps where ACES reaches them: a distant lens, the LEDs' diffuser.
      ...[ARTWORK_MEAN, DIFFUSER, 0.5].flatMap((k) => [scaled(GREEN, k), scaled(AMBER, k)]),
      ...[ARTWORK_MEAN, DIFFUSER].flatMap((k) => [scaled(RED, k), scaled(PED_STOP, k), scaled(LAMP_OFF, k)]),
    ];
    for (const exposure of EXPOSURES)
      for (const c of colours) {
        expect(isReachable(c)).toBe(true);
        expect(worst(steps(c, exposure))).toBeLessThan(EXACT);
      }
  });

  it("shows any colour ACES can reach within a display step (a sweep of 5,000 colours)", () => {
    let seed = 12345;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    let reachable = 0;
    for (let i = 0; i < 5000; i++) {
      const want = [random(), random(), random()].map(decoded) as Rgb;
      if (!isReachable(want)) continue;
      reachable++;
      for (const exposure of EXPOSURES) expect(worst(steps(want, exposure))).toBeLessThan(EXACT);
    }
    // Most colours: ACES only loses the most saturated bright ones.
    expect(reachable).toBeGreaterThan(3500);
  });

  it("keeps the lightness of what ACES cannot reach and gives up saturation (the clamp)", () => {
    // The green lamp at the artwork's white needs a negative red radiance, the amber a negative blue.
    expect(acesInverse(GREEN)[0]).toBeLessThan(0);
    expect(acesInverse(AMBER)[2]).toBeLessThan(0);
    // Where it stops being reachable: 57 % and 59 % of their brightness.
    expect(isReachable(scaled(GREEN, 0.56))).toBe(true);
    expect(isReachable(scaled(GREEN, 0.58))).toBe(false);
    expect(isReachable(scaled(AMBER, 0.58))).toBe(true);
    expect(isReachable(scaled(AMBER, 0.6))).toBe(false);
    // Green and blue as wanted, red lifted (paler): (149, 228, 181) for (25, 230, 180).
    const green = steps(GREEN, 1);
    expect(Math.abs(green[1])).toBeLessThan(3);
    expect(Math.abs(green[2])).toBeLessThan(2);
    expect(green[0]).toBeGreaterThan(100);
    const amber = steps(AMBER, 1);
    expect(Math.abs(amber[0])).toBeLessThan(1);
    expect(Math.abs(amber[1])).toBeLessThan(1);
    expect(amber[2]).toBeGreaterThan(40);
  });

  it("never darkens an unreachable colour by more than a few steps: it only pales", () => {
    let seed = 99;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    for (let i = 0; i < 5000; i++) {
      const want = [random(), random(), random()].map(decoded) as Rgb;
      if (isReachable(want)) continue;
      const d = steps(want, 1);
      const brightest = want.indexOf(Math.max(...want));
      expect(Math.abs(d[brightest])).toBeLessThan(6.5);
      expect(Math.min(...d)).toBeGreaterThan(-6.5);
    }
  });

  it("draws black with no radiance, and fades to it within half a step", () => {
    expect(displayToRadiance([0, 0, 0], 1, "aces")).toEqual([0, 0, 0]);
    // The exact inverse of black would be ACES's toe (~0.002 / exposure), over a whole sprite.
    const toe = Math.max(...acesInverse([0, 0, 0]));
    expect(toe).toBeGreaterThan(0.001);
    for (const k of [0.25, 0.5, 0.99, 1, 2])
      for (const exposure of EXPOSURES)
        expect(worst(steps(scaled(ORBIS_RED, k * NEAR_BLACK), exposure))).toBeLessThanOrEqual(0.5);
  });

  it("draws the radiance in proportion to 1 / exposure, the same light once exposed", () => {
    for (const c of [RED, scaled(GREEN, ARTWORK_MEAN), WHITE]) {
      const atOne = displayToRadiance(c, 1, "aces");
      const atNight = displayToRadiance(c, 0.8, "aces");
      atOne.forEach((x, i) => expect(atNight[i] * 0.8).toBeCloseTo(x, 9));
    }
  });

  it("stays finite: above 1 shows as 1, below 0 as 0, and a zero exposure is capped", () => {
    expect(displayToRadiance([3, 2, 1.5], 1, "aces")).toEqual(displayToRadiance(WHITE, 1, "aces"));
    expect(displayToRadiance([-1, 0, 0], 1, "aces")).toEqual([0, 0, 0]);
    // White is ~15 once exposed.
    expect(Math.max(...displayToRadiance(WHITE, 1, "aces"))).toBeCloseTo(15.16, 1);
    for (const x of displayToRadiance(WHITE, 0, "aces")) {
      expect(Number.isFinite(x)).toBe(true);
      expect(x).toBeLessThanOrEqual(RADIANCE_MAX);
    }
  });
});

const FORWARD: Record<ToneMapId, (c: readonly number[], exposure: number) => Rgb> = {
  aces: threeAces,
  agx,
  neutral,
};
/** steps(), under any of the tone maps. */
const stepsUnder = (map: ToneMapId, want: Rgb, exposure: number): Rgb =>
  FORWARD[map](displayToRadiance(want, exposure, map), exposure).map(
    (x, i) => encoded(x) - encoded(want[i]),
  ) as Rgb;
const LIT = { RED, AMBER, GREEN, PED_STOP, ORBIS_RED };

describe("the same colours through AgX (render/agxInverse.ts)", () => {
  it("inverts the contrast polynomial over its whole range in the shader's three Newton steps", () => {
    const contrast = (x: number) =>
      15.5 * x ** 6 -
      40.14 * x ** 5 +
      31.96 * x ** 4 -
      6.868 * x ** 3 +
      0.4298 * x ** 2 +
      0.1191 * x -
      0.00232;
    for (let i = 0; i <= 2000; i++) {
      // It rises all the way, so the inverse is the only one.
      if (i > 0) expect(contrast(i / 2000)).toBeGreaterThan(contrast((i - 1) / 2000));
      const y = (i / 2000) * AGX_WHITE;
      expect(Math.abs(contrast(agxContrastInverse(y)) - y)).toBeLessThan(5e-6);
    }
  });

  it("shows every colour of the screen, the lamps at full brightness too, at any exposure", () => {
    let seed = 4242;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const sweep = Array.from({ length: 5000 }, () => [random(), random(), random()].map(decoded) as Rgb);
    const colours = [...Object.values(LIT), LAMP_OFF, ORBIS_REST, ...sweep];
    const off = (from: readonly Rgb[]) =>
      Math.max(...EXPOSURES.flatMap((e) => from.map((c) => worst(stepsUnder("agx", c, e)))));
    // AgX's own ceiling is 254.6 of 255; nothing else is off.
    expect(off(colours.filter((c) => Math.max(...c) > 0.99))).toBeLessThan(0.5);
    expect(off(colours.filter((c) => Math.max(...c) <= 0.99))).toBeLessThan(0.05);
    for (const exposure of EXPOSURES) expect(worst(stepsUnder("agx", WHITE, exposure))).toBeLessThan(0.5);
  });

  it("shows the lamps within half a step after the frame's half floats have rounded them", () => {
    const half = (x: number) => DataUtils.fromHalfFloat(DataUtils.toHalfFloat(x));
    for (const exposure of EXPOSURES)
      for (const c of [RED, AMBER, GREEN, PED_STOP, ORBIS_RED]) {
        const shown = agx(displayToRadiance(c, exposure, "agx").map(half), exposure);
        expect(worst(shown.map((x, i) => encoded(x) - encoded(c[i])))).toBeLessThan(0.5);
      }
  });

  it("needs a negative channel for a saturated lamp: clamped to 0 it would show pale", () => {
    for (const c of [RED, AMBER, GREEN]) expect(Math.min(...agxInverse(c))).toBeLessThan(0);
    const clamped = agx(
      agxInverse(RED).map((x) => Math.max(x, 0)),
      1,
    ).map((x) => Math.round(encoded(x)));
    // For (255, 42, 26).
    expect(clamped).toEqual([242, 120, 99]);
  });
});

describe("the same colours through PBR Neutral (render/neutralInverse.ts)", () => {
  it("shows the greys, the unlit lenses, the green lamp and every distant lens as they are", () => {
    const colours = [
      [0.5, 0.5, 0.5] as Rgb,
      [0.05, 0.05, 0.05] as Rgb,
      LAMP_OFF,
      ORBIS_REST,
      GREEN,
      ...Object.values(LIT).map((c) => scaled(c, ARTWORK_MEAN)),
    ];
    for (const exposure of EXPOSURES)
      for (const c of colours) expect(worst(stepsUnder("neutral", c, exposure))).toBeLessThan(0.05);
    expect(worst(stepsUnder("neutral", WHITE, 1))).toBeLessThan(0.5);
  });

  it("darkens what it cannot reach, hue and saturation kept", () => {
    const shown = neutral(displayToRadiance(RED, 1, "neutral"), 1);
    expect(shown.map((x) => Math.round(encoded(x)))).toEqual([238, 39, 24]);
    for (let i = 1; i < 3; i++) expect(shown[i] / shown[0]).toBeCloseTo(RED[i] / RED[0], 5);
  });
});

describe("the tone map of the page (render/toneMap.ts)", () => {
  it("is AgX with 色調整, ACES without; the URL may ask for any, and anything unknown asks for none", () => {
    for (const id of ["aces", "agx", "neutral"] as const)
      expect(readToneMap(`?start=1,2&tonemap=${id}`)).toBe(id);
    for (const search of ["", "?tonemap=", "?tonemap=filmic", "?tonemap=toString"])
      expect(readToneMap(search)).toBeNull();
    expect([toneMapFor("on"), toneMapFor("off")]).toEqual(["agx", "aces"]);
  });

  it("shows an 18 % grey alike under every tone map, so the lights are balanced once", () => {
    const grey = [0.18, 0.18, 0.18];
    const want = encoded(threeAces(grey, 1)[1]);
    for (const id of ["aces", "agx", "neutral"] as const)
      expect(Math.abs(encoded(FORWARD[id](grey, TONE_MAPS[id].gain)[1]) - want)).toBeLessThan(1);
  });
});

/** A lens texel's brightest channel once exposed: what the bloom's prefilter weighs. */
const exposedUnder = (map: ToneMapId) => (c: Rgb, sceneExposure: number) =>
  // In the scene's exposure, as the bloom weighs it: the tone map's own gain left out.
  Math.max(...displayToRadiance(c, sceneExposure * TONE_MAPS[map].gain, map)) * sceneExposure;

describe.each(["aces", "agx", "neutral"] as const)(
  "the lamps in the bloom under %s (world/bloom.ts)",
  (map) => {
    const exposed = exposedUnder(map);
    const night = bloomSettings(1, 0).threshold;
    const day = bloomSettings(0, 0).threshold;

    it("spills from a lit lens's LEDs at night, whatever the colour, and never from an unlit one", () => {
      for (const lit of [RED, AMBER, GREEN, PED_STOP, ORBIS_RED]) {
        expect(exposed(lit, 0.8)).toBeGreaterThan(night);
        expect(bloomShare(exposed(lit, 0.8), night)).toBeGreaterThan(0);
      }
      for (const unlit of [LAMP_OFF, ORBIS_REST]) expect(bloomShare(exposed(unlit, 0.8), night)).toBe(0);
    });

    it("does not spill from a lit lens by day; the strobe's white flash does", () => {
      for (const lit of [RED, AMBER, GREEN, PED_STOP]) expect(bloomShare(exposed(lit, 1), day)).toBe(0);
      expect(bloomShare(exposed(WHITE, 1), day)).toBeGreaterThan(0);
    });
  },
);
