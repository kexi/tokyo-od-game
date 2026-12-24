import { describe, it, expect } from "vitest";
import { FAR_GROUND_TILES, measureExposure, metalPlan } from "../scripts/qa/metalShots";
import { parseViewTable, shotKeys } from "../scripts/qa/viewTable";
import cameras from "../scripts/qa/views/metal.json";

const table = parseViewTable(cameras);
const plan = metalPlan(table);
const first = plan.frames.get("ginza.day--guide-type")!;
const observation = {
  width: 1920,
  height: 1080,
  path: "test.png",
  view: {
    custom: true,
    showCar: false,
    fov: first.fov,
    probes: [{ id: "center", inFrame: true, depthM: 9, pixel: [960, 540] }],
  },
  render: { visible: 241, farGroundTiles: 0, farSkylineTiles: 0 },
};
const state = { online: true, tick: 0, weather: "clear", weekday: 1, traffic: { cars: 0, pedestrians: 0 } };

describe("the Mac review contract", () => {
  it("requests every table shot exactly once, reusing the same city across lighting changes", () => {
    const shots = plan.commands.filter((c) => c.op === "capture");
    expect(shots.map((c) => c.requestId)).toEqual(shotKeys(table));
    expect(shots.every((c) => c.width === 1920 && c.height === 1080 && c.hud === false)).toBe(true);
    const sites = plan.commands.filter((c) => c.op === "warp");
    expect(sites).toHaveLength(table.sessions.length);
    expect(sites.filter((c) => c.layer === "expressway")).toHaveLength(1);
    expect(
      plan.commands.filter((c) => c.op === "configure").every((c) => c.traffic === false && c.weekday === 1),
    ).toBe(true);
  });
  it("resolves the weekday in Tokyo and rejects ignored camera overrides", () => {
    const modified = structuredClone(table);
    modified.defaults.moment = "2026-12-13T14:00:00Z";
    expect(metalPlan(modified).commands[1]).toMatchObject({ weekday: 0 });
    modified.sessions[0].views[0].state = { signalStep: 3 };
    expect(() => metalPlan(modified)).toThrow("Unsupported Metal");
  });
  it("measures actual pixel displacement even for sub-pixel errors", () => {
    expect(measureExposure(first, state, observation)).toEqual({
      path: "test.png",
      aimError: 0,
      visible: 241,
    });
    const offset = structuredClone(observation);
    offset.view.probes[0].pixel = [960.75, 539];
    expect(measureExposure(first, state, offset).aimError).toBeCloseTo(1.25);
  });
  it("never accepts an empty, offline, animated or incompatible exposure", () => {
    for (const wrong of [
      { online: false },
      { weather: "rain" },
      { tick: 1 },
      { weekday: 2 },
      { traffic: { cars: 1, pedestrians: 0 } },
    ])
      expect(() => measureExposure(first, { ...state, ...wrong }, observation)).toThrow();
    for (const wrong of [
      { width: 960 },
      { render: { visible: 0 } },
      { view: { ...observation.view, showCar: true } },
    ])
      expect(() => measureExposure(first, state, { ...observation, ...wrong })).toThrow();
  });
  it("fails a far-ground shot drawn without the whole ring, and asks nothing of the others", () => {
    const horizon = plan.frames.get("far-horizon.day--tower-side")!;
    expect(FAR_GROUND_TILES).toBe(25);
    expect(horizon.farGround).toBe(true);
    expect(first.farGround).toBe(false);
    const aimed = structuredClone(observation);
    aimed.view.fov = horizon.fov;
    for (const tiles of [0, 24])
      expect(() =>
        measureExposure(horizon, state, {
          ...aimed,
          render: { visible: 241, farGroundTiles: tiles, farSkylineTiles: 0 },
        }),
      ).toThrow("far ground");
    const drawn = {
      ...aimed,
      render: { visible: 241, farGroundTiles: FAR_GROUND_TILES, farSkylineTiles: 0 },
    };
    expect(measureExposure(horizon, state, drawn).visible).toBe(241);
    expect(measureExposure(first, state, observation).visible).toBe(241);
  });
  it("fails a far-skyline shot drawn without a tile of it, and asks nothing of the others", () => {
    const towers = plan.frames.get("far-skyline.night--tower-east")!;
    const horizon = plan.frames.get("far-horizon.day--tower-side")!;
    expect(towers.farSkyline).toBe(true);
    expect(towers.farGround).toBe(true);
    expect(horizon.farSkyline).toBe(false);
    const aimed = structuredClone(observation);
    aimed.view.fov = towers.fov;
    const shot = (farSkylineTiles: number) => ({
      ...aimed,
      render: { visible: 241, farGroundTiles: FAR_GROUND_TILES, farSkylineTiles },
    });
    const night = { ...state, weather: towers.look.weather };
    expect(() => measureExposure(towers, night, shot(0))).toThrow("far skyline");
    expect(measureExposure(towers, night, shot(40)).visible).toBe(241);
  });
});
