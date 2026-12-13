import type RAPIER from "@dimforge/rapier3d-compat";
import type { Tile } from "3d-tiles-renderer/core";
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  type Vector2,
} from "../src/gpu";
import { describe, expect, it, vi } from "vitest";
import { GRAPHICS } from "../src/device";
import { LocalFrame } from "../src/geo/frame";
import { BuildingGpuUnloadPlugin } from "../src/world/buildingGpuUnload";
import type { BuildingFacadePlugin } from "../src/world/buildingFacadePlugin";
import { Buildings } from "../src/world/buildings";

/**
 * A near building tile that leaves the view gives back its vertex buffers but keeps its façade
 * material until the tile leaves the CPU cache: shown again, it draws with the shader it had instead
 * of building a new one (the library's UnloadTilesPlugin disposed the material on every hide).
 */
describe("cached building GPU resources", () => {
  it("releases the vertex buffers, keeps every vertex and index value, and leaves the material alone", () => {
    const geometry = new BoxGeometry();
    const material = new MeshStandardMaterial();
    const model = new Group();
    model.add(new Mesh(geometry, material));
    const attributes = Object.fromEntries(
      Object.entries(geometry.attributes).map(([name, attribute]) => [name, attribute.array.slice()]),
    );
    const index = geometry.index!.array.slice();
    const disposeGeometry = vi.spyOn(geometry, "dispose");
    const disposeMaterial = vi.spyOn(material, "dispose");

    expect(new BuildingGpuUnloadPlugin().unloadTileFromGPU(model)).toBe(true);
    expect(disposeGeometry).toHaveBeenCalledOnce();
    expect(disposeMaterial).not.toHaveBeenCalled();
    for (const [name, values] of Object.entries(attributes))
      expect(geometry.getAttribute(name).array).toEqual(values);
    expect(geometry.index!.array).toEqual(index);
    material.dispose();
  });

  it("switches a hidden cached façade when 夜の窓 changes, and disposes it only when the tile leaves the CPU cache", async () => {
    // A frame comes on the next task. Why not a frame that never comes: without a Worker the façade
    // is prepared inline in 4 ms slices (FrameWork), and on a slow runner a slice runs over and waits
    // for the next frame, so the preparation never finished and the test hung (main's Pages deploy).
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0)),
    );
    vi.stubGlobal(
      "cancelAnimationFrame",
      vi.fn((handle: number) => clearTimeout(handle)),
    );
    const settings = GRAPHICS.settings;
    GRAPHICS.set({ ...settings, windows: "flat" });
    const buildings = new Buildings(
      new Scene(),
      {} as RAPIER.World,
      new PerspectiveCamera(),
      { getSize: (target: Vector2) => target.set(800, 600) },
      new LocalFrame(35.681236, 139.767125, 0),
    );
    const model = new Group();
    const original = new MeshStandardMaterial();
    const mesh = new Mesh(new BoxGeometry(10, 20, 10), original);
    model.add(mesh);
    const tile = { engineData: { scene: model } } as unknown as Tile;
    const originalDisposal = vi.spyOn(original, "dispose");
    try {
      // The real preparation swaps the tile's own material for a façade; the renderer awaits it
      // before it dispatches load-model.
      const preparation = buildings.tiles.getPluginByName("BUILDING_FACADE_PLUGIN") as BuildingFacadePlugin;
      await preparation.processTileModel(model, tile);
      buildings.tiles.dispatchEvent({ type: "load-model", scene: model, tile, url: "test.b3dm" });
      expect(originalDisposal).toHaveBeenCalledOnce();
      const facade = mesh.material;
      const key = facade.customProgramCacheKey();
      const facadeDisposal = vi.spyOn(facade, "dispose");
      const geometryDisposal = vi.spyOn(mesh.geometry, "dispose");
      // Shown, then hidden: the registered plugin's own visibility listener and GPU LRU unload it.
      buildings.tiles.dispatchEvent({ type: "update-before" });
      buildings.tiles.visibleTiles.add(tile);
      buildings.tiles.dispatchEvent({ type: "tile-visibility-change", scene: model, tile, visible: true });
      buildings.tiles.visibleTiles.delete(tile);
      buildings.tiles.dispatchEvent({ type: "tile-visibility-change", scene: model, tile, visible: false });
      await Promise.resolve();
      expect(geometryDisposal).toHaveBeenCalledOnce();
      expect(facadeDisposal).not.toHaveBeenCalled();
      // Still listed for 夜の窓 while hidden, so it is shown again with the setting of the moment.
      GRAPHICS.set({ ...settings, windows: "rooms" });
      expect(facade.customProgramCacheKey()).not.toBe(key);
      expect(facadeDisposal).not.toHaveBeenCalled();
      // Out of the CPU cache: disposed, and no longer switched.
      buildings.tiles.dispatchEvent({ type: "dispose-model", scene: model, tile });
      expect(facadeDisposal).toHaveBeenCalledOnce();
      const disposedKey = facade.customProgramCacheKey();
      GRAPHICS.set({ ...settings, windows: "lit" });
      expect(facade.customProgramCacheKey()).toBe(disposedKey);
    } finally {
      GRAPHICS.set(settings);
      mesh.geometry.dispose();
      mesh.material.dispose();
      buildings.tiles.dispose();
      vi.unstubAllGlobals();
    }
  });
});
