import RAPIER from "@dimforge/rapier3d-compat";
import type { Tile } from "3d-tiles-renderer/core";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Vector2 } from "../src/gpu";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { recentLogs } from "../src/log";
import type { BuildingFacadePlugin } from "../src/world/buildingFacadePlugin";
import { Buildings, SHADER_LOG_MIN_MS } from "../src/world/buildings";

beforeAll(() => RAPIER.init());
afterEach(() => vi.restoreAllMocks());

const frame = new LocalFrame(35.65, 139.751, 40);

/** A detached near tile as the loader hands it over (its world matrix the tileset's ECEF one). */
const tileScene = () => {
  const model = new Group();
  model.position.setFromMatrixPosition(frame.localToEcef);
  model.add(new Mesh(new BoxGeometry(10, 30, 10), new MeshBasicMaterial()));
  return model;
};

/** Prepares one near tile whose compile appears to take `compileMs` on the page clock. */
const prepareTaking = async (compileMs: number) => {
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const compileAsync = async () => {
    clock += compileMs;
  };
  const buildings = new Buildings(
    new Scene(),
    new RAPIER.World({ x: 0, y: -9.81, z: 0 }),
    new PerspectiveCamera(60, 1, 0.5, 40000),
    { getSize: (v: Vector2) => v.set(1280, 720), compileAsync },
    frame,
  );
  const preparation = buildings.tiles.getPluginByName("BUILDING_FACADE_PLUGIN") as BuildingFacadePlugin;
  recentLogs.clear();
  await preparation.processTileModel(tileScene(), { content: { uri: "tile.glb" } } as unknown as Tile);
  return recentLogs.query({ event: "building_shader_prepared" });
};

describe("building_shader_prepared lines", () => {
  it("writes a line for a tile whose shaders were really built", async () => {
    const lines = await prepareTaking(SHADER_LOG_MIN_MS + 5);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ key: "tile.glb", meshes: 1 });
  });

  it("writes none for a tile whose shaders the renderer already held, so the log ring keeps other lines", async () => {
    const lines = await prepareTaking(1);
    expect(lines).toHaveLength(0);
  });
});
