import { describe, expect, it, vi } from "vitest";
import { Texture, type WebGPURenderer } from "../src/gpu";
import {
  AutoExposure,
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

/** Previous CPU meter: sort all red bytes, then trim ranks. */
function sorted(bytes: Uint8Array) {
  const logs: number[] = [];
  for (let i = 0; i < bytes.length; i += 4) logs.push(bytes[i]!);
  logs.sort((a, b) => a - b);
  const kept = logs.slice(Math.floor(logs.length * 0.1), Math.ceil(logs.length * 0.65));
  const mean = kept.reduce((sum, v) => sum + v, 0) / kept.length;
  return 2 ** ((mean / 255) * 20 - 12);
}

it("retains precisely the same ranks as sorting, including ties at both cuts", () => {
  const tied = picture([127, 0.005], [153, 0.13], [296, 4]);
  expect(streetLuminance(tied)).toBe(sorted(tied));
  for (const count of [1, 2, 3, 10, 97, 100, 256, 32 * 18]) {
    for (const stride of [0, 1, 7, 64, 255]) {
      const bytes = Uint8Array.from(
        { length: count * 4 },
        (_, i) => 255 - Math.floor(i / 4) * stride + (i % 4),
      );
      expect(streetLuminance(bytes)).toBe(sorted(bytes));
    }
  }
});

/** Resolve the renderer's asynchronous read independently from the game's update loop. */
function meter() {
  let deliver: (bytes: Uint8Array) => void;
  const renderer = {
    setRenderTarget() {},
    render() {},
    readRenderTargetPixelsAsync: () =>
      new Promise<Uint8Array>((resolve) => {
        deliver = resolve;
      }),
  };
  const eye = new AutoExposure(renderer as unknown as WebGPURenderer);
  const active = vi.spyOn(eye, "isActive").mockReturnValue(true);
  const street = new Texture();
  function begin() {
    eye.read(street);
  }
  async function finish(bytes: Uint8Array) {
    deliver(bytes);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  async function read(bytes: Uint8Array) {
    begin();
    await finish(bytes);
  }
  return { eye, active, begin, finish, read };
}

/** The original asymmetric eye response, with no history across readbacks. */
function previous(stops: number, bytes: Uint8Array, dt: number) {
  const target = stopsFor(sorted(bytes), 1, 1);
  return stops + (target - stops) * (1 - Math.exp(-dt / (target < stops ? 0.5 : 1.4)));
}

const shaded = picture([576, 0.033]);
const glare = picture([576, 8]);
const dt = 1 / 30;

it("rejects a flash even when several updates use the same GPU reading", async () => {
  const { eye, read } = meter();
  await read(shaded);
  const initial = eye.update(dt, 1, 1);
  expect(initial).toBe(stopsFor(sorted(shaded), 1, 1));
  await read(glare);
  let old = initial;
  for (let i = 0; i < 3; i++) {
    old = previous(old, glare, dt);
    expect(eye.update(dt, 1, 1)).toBe(initial);
  }
  expect(initial - old).toBeGreaterThan(0.2);
  await read(shaded);
  expect(eye.update(dt, 1, 1)).toBe(initial);
});

it("keeps alternating sun and shade around their log midpoint without a downward bias", async () => {
  const { eye, read } = meter();
  await read(picture([576, 0.12]));
  const alternating = [picture([576, 0.065]), picture([576, 0.22])];
  let old = eye.update(dt, 1, 1);
  for (let i = 0; i < 120; i++) {
    const bytes = alternating[i % 2];
    await read(bytes);
    old = previous(old, bytes, dt);
    eye.update(dt, 1, 1);
  }
  expect(old).toBeLessThan(-0.1);
  expect(Math.abs(eye.state.stops!)).toBeLessThan(0.001);
});

it.each([
  { from: shaded, to: glare, tau: 0.5 },
  { from: glare, to: shaded, tau: 1.4 },
])("tracks a sustained step with the original $tau s time constant", async ({ from, to, tau }) => {
  const { eye, read } = meter();
  await read(from);
  const start = eye.update(dt, 1, 1);
  const target = stopsFor(sorted(to), 1, 1);
  let old = start,
    current = start;
  let oldFrames = 0,
    frames = 0;
  for (let i = 1; i <= Math.round(tau / dt) + 3; i++) {
    await read(to);
    old = previous(old, to, dt);
    const before = current;
    current = eye.update(dt, 1, 1);
    const settled = i > 2;
    if (settled) expect(current).toBeCloseTo(previous(before, to, dt), 12);
    const oldAdapting = Math.abs(old - target) > Math.abs(start - target) / Math.E;
    const adapting = Math.abs(current - target) > Math.abs(start - target) / Math.E;
    if (oldAdapting) oldFrames++;
    if (adapting) frames++;
  }
  expect(eye.state.luminance).toBe(sorted(to));
  expect(frames).toBeGreaterThanOrEqual(oldFrames);
  expect(frames - oldFrames).toBeLessThanOrEqual(2);
});

it("applies the tunnel daylight factor on each update before another reading arrives", async () => {
  const { eye, read } = meter();
  await read(shaded);
  const street = eye.update(dt, 1, 1);
  const underCover = eye.update(dt, 1, 0.08);
  expect(underCover).toBeCloseTo(street * (0.08 + 0.92 * Math.exp(-dt / 0.5)), 12);
  expect(eye.update(dt, 1, 1)).toBeCloseTo(previous(underCover, shaded, dt), 12);
});

it("forgets stale readings and ignores a read spanning a change of settings", async () => {
  const { eye, read, active, begin, finish } = meter();
  await read(shaded);
  eye.update(0.25, 1, 1);
  await read(glare);
  expect(eye.state.luminance).toBe(sorted(glare));
  begin();
  active.mockReturnValue(false);
  expect(eye.update(dt, 1, 1)).toBe(0);
  active.mockReturnValue(true);
  await finish(glare);
  expect(eye.state).toEqual({ luminance: null, stops: null });
  await read(shaded);
  expect(eye.update(dt, 1, 1)).toBe(stopsFor(sorted(shaded), 1, 1));
});
