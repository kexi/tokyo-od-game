import { UnloadTilesPlugin } from "3d-tiles-renderer/plugins";
import type { BufferGeometry, Object3D } from "three";

/**
 * The near town's GPU unload: when a tile leaves the view, its vertex buffers go and its façade
 * materials stay until the tile leaves the CPU cache (the dispose-model handler in buildings.ts
 * disposes them then). The parent plugin's visibility events, deferral and GPU LRU are kept as they are.
 *
 * Why not the library's own unloadTileFromGPU: it disposes the material too. three (0.186) drops a
 * material's render objects on its dispose event (RenderObject.onMaterialDispose), and with the last
 * of them the shared node-builder state (NodeManager.delete), so every cached building shown again
 * rebuilt its façade shader; the sun's shadow copy of the material (src/render/stableShadow.ts) goes
 * on the same event, and its shadow-pass shader was rebuilt too. A geometry's dispose only clears
 * the render objects' attributes.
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
