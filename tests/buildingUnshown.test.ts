import RAPIER from "@dimforge/rapier3d-compat";
import type { Tile } from "3d-tiles-renderer/core";
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  Vector2,
  type Material,
  type Object3D,
} from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { BuildingFacadePlugin } from "../src/world/buildingFacadePlugin";
import { Buildings } from "../src/world/buildings";

beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.65, 139.751, 40);

/** A detached near tile as the loader hands it over (its world matrix the tileset's ECEF one). */
const tileScene = () => {
  const model = new Group();
  model.position.setFromMatrixPosition(frame.localToEcef);
  model.add(new Mesh(new BoxGeometry(10, 30, 10), new MeshBasicMaterial()));
  return model;
};

describe("near tiles prepared on the GPU but never shown (Buildings.releaseUnshown)", () => {
  it("takes a tile still hidden 3 s after it loaded off the GPU, keeping its façade material, and leaves a shown one to the unload plugin", async () => {
    const buildings = new Buildings(
      new Scene(),
      new RAPIER.World({ x: 0, y: -9.81, z: 0 }),
      new PerspectiveCamera(60, 1, 0.5, 40000),
      { getSize: (v: Vector2) => v.set(1280, 720), compileAsync: async () => {} },
      frame,
    );
    const tiles = buildings.tiles;
    const preparation = tiles.getPluginByName("BUILDING_FACADE_PLUGIN") as BuildingFacadePlugin;
    const unload = tiles.getPluginByName("UNLOAD_TILES_PLUGIN") as {
      unloadTileFromGPU(scene: Object3D, tile: Tile): void;
    };
    // Spied, not replaced: the near town's own unload plugin (BuildingGpuUnloadPlugin) runs.
    const unloaded = vi.spyOn(unload, "unloadTileFromGPU");
    const load = async (scene: Group, tile: Tile) => {
      await preparation.processTileModel(scene, tile);
      tiles.dispatchEvent({ type: "load-model", scene, tile, url: "" } as never);
    };
    const hidden = tileScene(),
      shown = tileScene(),
      evicted = tileScene();
    const hiddenTile = {} as Tile,
      shownTile = {} as Tile,
      evictedTile = {} as Tile;
    await load(hidden, hiddenTile);
    await load(shown, shownTile);
    await load(evicted, evictedTile);
    const hiddenMesh = hidden.children[0] as Mesh;
    const releaseVertices = vi.spyOn(hiddenMesh.geometry, "dispose"),
      releaseFacade = vi.spyOn(hiddenMesh.material as Material, "dispose");
    tiles.dispatchEvent({
      type: "tile-visibility-change",
      scene: shown,
      tile: shownTile,
      visible: true,
    } as never);
    tiles.dispatchEvent({ type: "dispose-model", scene: evicted, tile: evictedTile } as never);
    const release = (now: number) =>
      (buildings as unknown as { releaseUnshown(now: number): void }).releaseUnshown(now);

    release(performance.now() + 1000);
    expect(unloaded).not.toHaveBeenCalled();
    release(performance.now() + 3001);
    expect(unloaded).toHaveBeenCalledOnce();
    expect(unloaded).toHaveBeenCalledWith(hidden, hiddenTile);
    // The vertex buffers go; the façade material (and the shaders the preparation built) stays.
    expect(releaseVertices).toHaveBeenCalledOnce();
    expect(releaseFacade).not.toHaveBeenCalled();
    // Once only: shown later, the unload plugin follows it as any shown tile.
    release(performance.now() + 9000);
    expect(unloaded).toHaveBeenCalledOnce();
  });
});

describe("a building's collider told from the others (Buildings.isCollider)", () => {
  it("knows a tile's while it stands, and not once its tile has gone", async () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const other = world.createCollider(RAPIER.ColliderDesc.ball(1));
    const buildings = new Buildings(
      new Scene(),
      world,
      new PerspectiveCamera(60, 1, 0.5, 40000),
      { getSize: (v: Vector2) => v.set(1280, 720), compileAsync: async () => {} },
      frame,
    );
    const { tiles } = buildings;
    const scene = tileScene();
    const tile = {} as Tile;
    const preparation = tiles.getPluginByName("BUILDING_FACADE_PLUGIN") as BuildingFacadePlugin;
    await preparation.processTileModel(scene, tile);
    tiles.dispatchEvent({ type: "load-model", scene, tile, url: "" } as never);
    const inside = buildings as unknown as {
      models: Map<Object3D, object>;
      createCollider(model: object | undefined): void;
    };
    inside.createCollider(inside.models.get(scene));
    const [collider] = buildings.tileColliders();
    expect(buildings.isCollider(collider.handle)).toBe(true);
    expect(buildings.isCollider(other.handle)).toBe(false);
    const { handle } = collider;
    tiles.dispatchEvent({ type: "dispose-model", scene, tile } as never);
    expect(buildings.tileColliders()).toHaveLength(0);
    expect(buildings.isCollider(handle)).toBe(false);
  });
});
