import { afterEach, describe, expect, it, vi } from "vitest";
import { Scene, Vector3, WebGPURenderer } from "../src/gpu";
import { program } from "../src/gpu/program";
import { UniformLayout } from "../src/gpu/shader";
import { Environment, VISIBILITY } from "../src/world/environment";
import { SkyEnvMap } from "../src/world/skyEnvMap";
import { SkyView } from "../src/world/skyView";
import { Snowfall } from "../src/world/snowfall";

afterEach(() => vi.restoreAllMocks());

const winter = Date.parse("2026-01-27T12:00:00+09:00");

describe("snow presets", () => {
  it("keeps the selected cover with a fixed camera time and never plays rain over snow", () => {
    vi.spyOn(SkyView.prototype, "update").mockImplementation(() => {});
    vi.spyOn(SkyEnvMap.prototype, "update").mockReturnValue(false);
    const renderer = new WebGPURenderer({ canvas: {} as HTMLCanvasElement, antialias: false });
    const scene = new Scene();
    const env = new Environment(scene, renderer);
    const at = new Vector3();
    const step = () => env.update(1 / 60, at, at, 35.6814, 139.766);
    env.weather = "rain";
    env.showMoment({ ms: winter, raining: true });
    step();
    expect(env.wetness).toBe(1);
    env.weather = "snow";
    step();
    expect(env.skyMode).toBe("snow");
    expect(env.wetness).toBe(0);
    expect(env.isRaining()).toBe(false);
    expect(env.rainMmH()).toBe(0);
    expect(env.visibility()).toBeLessThan(VISIBILITY.rain);
    expect(env.snowCover).toBe(1);
    const flakes = scene.getObjectByName("snowfall");
    expect(flakes?.visible).toBe(true);
    env.setShelter(1);
    step();
    expect(env.snowCover).toBe(0);
    expect(env.outdoorSnow).toBe(1);
    expect(flakes?.visible).toBe(false);
    env.setShelter(0);
    env.showMoment({ ms: winter, raining: false });
    env.weather = "snowpack";
    step();
    expect(env.skyMode).toBe("snowpack");
    expect(env.isSnowing()).toBe(false);
    expect(env.snowCover).toBeCloseTo(0.86);
    expect(env.visibility()).toBeGreaterThan(VISIBILITY.rain);
    expect(env.overcast).toBeLessThan(1);
    expect(flakes?.visible).toBe(false);
    env.weather = "clear";
    env.showMoment({ ms: winter, raining: false, snow: "snow" });
    step();
    expect(flakes?.visible).toBe(true);
    env.showMoment(null);
    step();
    expect(env.snowCover).toBe(0);
    expect(flakes?.visible).toBe(false);
    expect(env.skyMode).toBe("clear");
  });

  it("uses one deterministic instance buffer and lets solids occlude the flakes", () => {
    const snow = new Snowfall(new Scene());
    snow.update(1 / 60, 1, 0);
    const mesh = snow.mesh;
    const { names, code, buffers } = program(mesh, mesh.material, "mesh", null, false, new UniformLayout());
    expect(names).toContain("flake");
    expect(buffers.some((b) => b.stepMode === "instance")).toBe(true);
    expect(code).toContain("fract");
    expect(mesh.material.depthWrite).toBe(false);
    expect(mesh.material.depthTest).toBe(true);
    const seeds = mesh.geometry.getAttribute("flake");
    expect(seeds.count).toBe(mesh.geometry.instanceCount);
    snow.update(1, 0.4, 1);
    expect(mesh.geometry.getAttribute("flake")).toBe(seeds);
    expect(seeds.array).toEqual(new Snowfall(new Scene()).mesh.geometry.getAttribute("flake").array);
  });
});
