// The plugins of 3d-tiles-renderer's three.js layer the game uses (0.5.3, src/three/plugins), ported
// onto src/gpu: load regions (LoadRegionPlugin, SphereRegion), the GPU unload of tiles out of view
// (UnloadTilesPlugin) and the glTF set-up (GLTFExtensionsPlugin: the Draco decoder and the glb
// tiles' metadata, src/tiles/metadata.ts; CESIUM_RTC is always read by src/gpu/gltf.ts).
import { LRUCache, type Tile } from "3d-tiles-renderer/core";
import type { DRACOLoader } from "../gpu/gltf";
import { Sphere } from "../gpu/math";
import type { BufferGeometry } from "../gpu/geometry";
import type { Material, Texture } from "../gpu/material";
import type { Object3D } from "../gpu/scene";
import type { TileBoundingVolume } from "./math";
import { GLTFMeshFeaturesExtension, GLTFStructuralMetadataExtension } from "./metadata";
import type { RendererTile, TilesRenderer } from "./renderer";

/**
 * Gives the renderer's glTF loader the Draco decoder and, unless `metadata` is false, the glb
 * tiles' EXT_structural_metadata / EXT_mesh_features (`rtc` is accepted for the library's options).
 */
export class GLTFExtensionsPlugin {
  readonly name = "GLTF_EXTENSIONS_PLUGIN";
  constructor(
    private readonly options: {
      rtc?: boolean;
      dracoLoader?: Pick<DRACOLoader, "decode"> | null;
      /** EXT_structural_metadata and EXT_mesh_features (on by default, as in the library). */
      metadata?: boolean;
    },
  ) {}
  init(tiles: TilesRenderer): void {
    const draco = this.options.dracoLoader;
    if (draco) tiles.gltfLoader.setDRACOLoader(draco);
    const hasMetadata = this.options.metadata ?? true;
    if (hasMetadata) {
      tiles.gltfLoader.register(new GLTFStructuralMetadataExtension());
      tiles.gltfLoader.register(new GLTFMeshFeaturesExtension());
    }
  }
}

/** A region the tiles load in: `mask` hides every tile outside it, `errorTarget` sets the detail inside. */
export class BaseRegion {
  errorTarget: number;
  mask: boolean;
  constructor(options: { errorTarget?: number; mask?: boolean } = {}) {
    this.errorTarget = options.errorTarget ?? 10;
    this.mask = options.mask ?? false;
  }
  intersectsTile(_boundingVolume: TileBoundingVolume, _tile: Tile, _tiles: TilesRenderer): boolean {
    return false;
  }
  calculateDistance(_boundingVolume: TileBoundingVolume, _tile: Tile, _tiles: TilesRenderer): number {
    return Infinity;
  }
  calculateError(tile: Tile, tiles: TilesRenderer): number {
    return tile.geometricError - this.errorTarget + tiles.errorTarget;
  }
}

/** A sphere (in the tileset's frame) the tiles load in. */
export class SphereRegion extends BaseRegion {
  readonly sphere: Sphere;
  constructor(options: { sphere?: Sphere; errorTarget?: number; mask?: boolean } = {}) {
    super(options);
    this.sphere = (options.sphere ?? new Sphere()).clone();
  }
  override intersectsTile(boundingVolume: TileBoundingVolume, _tile?: Tile, _tiles?: TilesRenderer): boolean {
    return boundingVolume.intersectsSphere(this.sphere);
  }
}

/** Loads the tiles in its regions whatever the camera sees; a masking region hides the tiles outside. */
export class LoadRegionPlugin {
  readonly name = "LOAD_REGION_PLUGIN";
  regions: BaseRegion[] = [];
  private tiles: TilesRenderer | null = null;

  constructor(options: { regions?: BaseRegion[] } = {}) {
    for (const region of options.regions ?? []) this.addRegion(region);
  }
  init(tiles: TilesRenderer): void {
    this.tiles = tiles;
  }
  addRegion(region: BaseRegion): void {
    if (!this.regions.includes(region)) this.regions.push(region);
  }
  removeRegion(region: BaseRegion): void {
    const at = this.regions.indexOf(region);
    if (at !== -1) this.regions.splice(at, 1);
  }
  hasRegion(region: BaseRegion): boolean {
    return this.regions.includes(region);
  }
  clearRegions(): void {
    this.regions = [];
  }

  calculateTileViewError(
    tile: RendererTile,
    target: { inView: boolean; error: number; distance: number },
  ): boolean {
    const boundingVolume = tile.engineData.boundingVolume;
    const tiles = this.tiles!;
    let inShape = false;
    let inMask: boolean | null = null;
    let maxError = 0;
    let minDistance = Infinity;
    for (const region of this.regions) {
      const intersects = region.intersectsTile(boundingVolume, tile, tiles);
      inShape ||= intersects;
      if (intersects) {
        maxError = Math.max(region.calculateError(tile, tiles), maxError);
        minDistance = Math.min(region.calculateDistance(boundingVolume, tile, tiles), minDistance);
      }
      if (region.mask) inMask = inMask || intersects;
    }
    target.inView = inShape && inMask !== false;
    target.error = maxError;
    target.distance = minDistance;
    return target.inView || inMask !== null;
  }

  dispose(): void {
    this.regions = [];
  }
}

/** Runs a tile's callback after `delay` ms (at once for 0), cancelled when the tile shows again. */
class DeferCallbackManager {
  private readonly map = new Map<Tile, ReturnType<typeof setTimeout>>();
  callback: (tile: Tile) => void = () => {};
  delay = 0;
  run(tile: Tile): void {
    if (this.map.has(tile)) throw new Error("DeferCallbackManager: Callback already initialized.");
    if (this.delay === 0) {
      this.callback(tile);
      return;
    }
    this.map.set(
      tile,
      setTimeout(() => {
        this.callback(tile);
        this.map.delete(tile);
      }, this.delay),
    );
  }
  cancel(tile: Tile): void {
    const timer = this.map.get(tile);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.map.delete(tile);
  }
  cancelAll(): void {
    for (const tile of Array.from(this.map.keys())) this.cancel(tile);
  }
}

type VisibilityEvent = { tile: Tile; scene?: Object3D | null; visible: boolean };

/**
 * Lets tiles out of view go from the GPU (unloadTileFromGPU), least recently shown first, once the
 * tiles shown and hidden pass `bytesTarget`; the CPU copy stays in the renderer's own LRU.
 */
export class UnloadTilesPlugin {
  readonly name: string = "UNLOAD_TILES_PLUGIN";
  readonly lruCache = new LRUCache();
  private readonly deferCallbacks = new DeferCallbackManager();
  protected tiles: TilesRenderer | null = null;
  private readonly onUpdateBefore: () => void;
  private readonly onVisibilityChange: (event: VisibilityEvent) => void;
  private readonly onDisposeModel: (event: { tile: Tile }) => void;

  get delay(): number {
    return this.deferCallbacks.delay;
  }
  set delay(v: number) {
    this.deferCallbacks.delay = v;
  }
  get bytesTarget(): number {
    return this.lruCache.minBytesSize;
  }
  set bytesTarget(v: number) {
    this.lruCache.minBytesSize = v;
  }
  get estimatedGpuBytes(): number {
    return (this.lruCache as unknown as { cachedBytes: number }).cachedBytes;
  }

  constructor(options: { delay?: number; bytesTarget?: number } = {}) {
    this.delay = options.delay ?? 0;
    this.bytesTarget = options.bytesTarget ?? 0;
    const lru = this.lruCache as LRUCache & {
      autoMarkUnused: boolean;
      unloadPercent: number;
      setMemoryUsage(item: Tile, bytes: number): void;
      add(item: Tile, callback: (tile: Tile) => void): boolean;
      remove(item: Tile): boolean;
      markUnused(item: Tile): void;
      scheduleUnload(): void;
    };
    const unload = (tile: Tile) => {
      const tiles = this.tiles!;
      const scene = (tile as RendererTile).engineData.scene;
      if (!tiles.visibleTiles.has(tile))
        tiles.invokeOnePlugin((plugin) => plugin.unloadTileFromGPU?.(scene, tile));
    };
    this.onUpdateBefore = () => {
      lru.unloadPriorityCallback = this.tiles!.lruCache.unloadPriorityCallback;
      lru.minSize = Infinity;
      lru.maxSize = Infinity;
      lru.maxBytesSize = Infinity;
      lru.unloadPercent = 1;
      lru.autoMarkUnused = false;
    };
    this.onVisibilityChange = ({ tile, scene, visible }) => {
      const tiles = this.tiles!;
      if (visible) {
        lru.add(tile, unload);
        lru.setMemoryUsage(tile, tiles.calculateBytesUsed(tile as RendererTile, scene ?? null) || 1);
        tiles.markTileUsed(tile);
        this.deferCallbacks.cancel(tile);
      } else {
        this.deferCallbacks.run(tile);
      }
    };
    this.onDisposeModel = ({ tile }) => {
      lru.remove(tile);
      this.deferCallbacks.cancel(tile);
    };
    this.deferCallbacks.callback = (tile) => {
      lru.markUnused(tile);
      lru.scheduleUnload();
    };
  }

  init(tiles: TilesRenderer): void {
    this.tiles = tiles;
    tiles.forEachLoadedModel((scene, tile) => {
      this.onVisibilityChange({ tile, scene, visible: tiles.visibleTiles.has(tile) });
    });
    tiles.addEventListener("tile-visibility-change", this.onVisibilityChange as never);
    tiles.addEventListener("update-before", this.onUpdateBefore);
    tiles.addEventListener("dispose-model", this.onDisposeModel as never);
  }

  /** Disposes a hidden tile's GPU data: its materials, their textures and its geometry. */
  unloadTileFromGPU(scene: Object3D | null, _tile?: Tile): boolean | void {
    scene?.traverse((c) => {
      const { geometry, material } = c as Object3D & { geometry?: BufferGeometry; material?: Material };
      if (material) {
        material.dispose();
        for (const value of Object.values(material))
          if ((value as Texture | null)?.isTexture) (value as Texture).dispose();
      }
      geometry?.dispose();
    });
  }

  dispose(): void {
    const tiles = this.tiles!;
    tiles.removeEventListener("tile-visibility-change", this.onVisibilityChange as never);
    tiles.removeEventListener("update-before", this.onUpdateBefore);
    tiles.removeEventListener("dispose-model", this.onDisposeModel as never);
    this.deferCallbacks.cancelAll();
    const lru = this.lruCache as LRUCache & { markAllUnused(): void; scheduleUnload(): void };
    lru.minBytesSize = 0;
    lru.minSize = 0;
    lru.maxSize = 0;
    lru.markAllUnused();
    lru.scheduleUnload();
  }
}
