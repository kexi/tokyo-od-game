import { UnloadTilesPlugin } from "../tiles";
import type { BufferGeometry, Object3D } from "../gpu";

/**
 * The near town's GPU unload: when a tile leaves the view, its vertex buffers go and its façade
 * materials stay until the tile leaves the CPU cache (the dispose-model handler in buildings.ts
 * disposes them then). The parent plugin's visibility events, deferral and GPU LRU are kept as they are.
 *
 * Why not the library's own unloadTileFromGPU: it disposes the material too, and a disposed façade
 * material no longer hears of 夜の窓 (facade.ts), so a building shown again would keep its old windows.
 */
export class BuildingGpuUnloadPlugin extends UnloadTilesPlugin {
  unloadTileFromGPU(scene: Object3D | null): boolean {
    scene?.traverse((object) => {
      const geometry = (object as Object3D & { geometry?: BufferGeometry }).geometry;
      geometry?.dispose();
    });
    // True, unlike the library's (nothing): invokeOnePlugin stops at the first plugin that returns
    // one, so no plugin after this one unloads the tile again with the materials.
    return true;
  }
}
