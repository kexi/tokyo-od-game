// 3d-tiles-renderer's three.js TilesRenderer (0.5.3, src/three/renderer/tiles), ported onto src/gpu:
// the library's engine-free core (TilesRendererBase: traversal, queues, LRU, plugins) with this
// engine's scene, maths and glTF loader. Only what the game uses: b3dm and glb content, sphere /
// box / region bounds, perspective and orthographic cameras; no raycast against the tile tree
// (the game raycasts its own colliders) and no point clouds, instances or composite tiles.
import {
  B3DMLoaderBase,
  TilesRendererBase,
  type BatchTable,
  type FeatureTable,
  type Tile,
  type TilesRendererBaseEventMap,
} from "3d-tiles-renderer/core";
import { estimateBytesUsed as geometryBytes } from "../gpu/geometry-utils";
import { GLTFLoader } from "../gpu/gltf";
import { Matrix4, Vector2, Vector3 } from "../gpu/math";
import type { BufferGeometry } from "../gpu/geometry";
import type { Material, Texture } from "../gpu/material";
import { Group, type Camera, type Object3D } from "../gpu/scene";
import { ExtendedFrustum, TileBoundingVolume, WGS84_ELLIPSOID } from "./math";

/** What the renderer keeps on each tile (the library's `engineData`). */
export type TileEngineData = {
  scene: TileScene | null;
  metadata: unknown;
  transform: Matrix4;
  transformInverse: Matrix4;
  boundingVolume: TileBoundingVolume;
  geometry: BufferGeometry[] | null;
  materials: Material[] | null;
  textures: Texture[] | null;
};
/** A tile as this renderer sees it: the library's tile with its engine data and region bounds. */
export type RendererTile = Tile & {
  engineData: TileEngineData;
  boundingVolume: Tile["boundingVolume"] & { region?: number[] };
};
/** A tile's scene: a b3dm's carries its batch and feature tables until the game drops them. */
export type TileScene = Group & { batchTable?: BatchTable | null; featureTable?: FeatureTable | null };

export interface TilesRendererEventMap extends TilesRendererBaseEventMap<TileScene> {
  "add-camera": { camera: Camera };
  "delete-camera": { camera: Camera };
  "camera-resolution-change": object;
}

type ViewError = { inView: boolean; error: number; distanceFromCamera: number };
type CameraInfo = {
  frustum: ExtendedFrustum;
  isOrthographic: boolean;
  sseDenominator: number;
  position: Vector3;
  pixelSize: number;
};
/** A plugin, as the base class calls them: any of these hooks, each optional. */
// oxlint-disable-next-line typescript/no-explicit-any -- plugins are duck-typed by the library.
export type TilesPlugin = Record<string, any> & { name?: string };
type Listener = (event: { type: string } & Record<string, unknown>) => void;

const tempMat = new Matrix4();

/** The group the tile scenes hang under, with its inverse world matrix kept (the tileset's frame). */
export class TilesGroup extends Group {
  readonly isTilesGroup = true;
  readonly matrixWorldInverse = new Matrix4();

  constructor(private readonly tiles: TilesRenderer) {
    super();
    this.name = "TilesRenderer.TilesGroup";
  }

  override updateMatrixWorld(force = false): void {
    if (this.matrixAutoUpdate) this.updateMatrix();
    if (!this.matrixWorldNeedsUpdate && !force) return;
    if (this.parent === null) tempMat.copy(this.matrix);
    else tempMat.multiplyMatrices(this.parent.matrixWorld, this.matrix);
    this.matrixWorldNeedsUpdate = false;
    const isDifferent = tempMat.elements.some(
      (v, i) => Math.abs(v - this.matrixWorld.elements[i]) > Number.EPSILON,
    );
    if (!isDifferent) return;
    this.matrixWorld.copy(tempMat);
    this.matrixWorldInverse.copy(tempMat).invert();
    for (const child of this.children) child.updateMatrixWorld();
    const { activeTiles, visibleTiles } = this.tiles;
    // An active tile not shown keeps the group as parent without being a child (setTileActive).
    for (const tile of activeTiles as Set<RendererTile>)
      if (!visibleTiles.has(tile)) tile.engineData.scene?.updateMatrixWorld(true);
  }

  override updateWorldMatrix(updateParents: boolean): void {
    if (this.parent && updateParents) this.parent.updateWorldMatrix(updateParents, false);
    this.updateMatrixWorld(true);
  }
}

/** The bytes a tile's scene holds: its geometry, and its textures at four bytes a texel with mips. */
export function estimateBytesUsed(scene: Object3D): number {
  const seen = new Set<object>();
  let bytes = 0;
  scene.traverse((o) => {
    const { geometry, material } = o as Object3D & { geometry?: BufferGeometry; material?: Material };
    if (geometry && !seen.has(geometry)) {
      bytes += geometryBytes(geometry);
      seen.add(geometry);
    }
    if (material)
      for (const texture of texturesOf(material)) {
        if (seen.has(texture)) continue;
        seen.add(texture);
        const image = texture.image as { width?: number; height?: number } | null;
        if (image?.width && image.height) bytes += image.width * image.height * 4 * (4 / 3);
      }
  });
  return bytes;
}

function texturesOf(material: Material): Texture[] {
  const found: Texture[] = [];
  for (const value of Object.values(material))
    if ((value as Texture | null)?.isTexture) found.push(value as Texture);
  return found;
}

/** A b3dm's glTF with its RTC centre and the tileset's up axis applied; the tables kept on the scene. */
class B3DMLoader extends B3DMLoaderBase {
  readonly adjustmentTransform = new Matrix4();
  constructor(private readonly gltf: GLTFLoader) {
    super();
  }

  async parseScene(buffer: ArrayBuffer): Promise<TileScene> {
    const b3dm = super.parse(buffer);
    const { batchTable, featureTable } = b3dm;
    const { scene } = await this.gltf.parseAsync(b3dm.glbBytes.slice());
    const rtc = featureTable.getData("RTC_CENTER", 1, "FLOAT", "VEC3") as unknown as ArrayLike<number> | null;
    if (rtc) scene.position.add(new Vector3(rtc[0], rtc[1], rtc[2]));
    scene.updateMatrix();
    scene.matrix.multiply(this.adjustmentTransform);
    scene.matrix.decompose(scene.position, scene.quaternion, scene.scale);
    return Object.assign(scene, { batchTable, featureTable });
  }
}

/**
 * The tiles renderer: add `group` to the scene, give it a camera and its resolution, and call
 * `update()` each frame. Events as the library's (load-model, dispose-model, tile-visibility-change…).
 */
export class TilesRenderer extends TilesRendererBase<TilesRendererEventMap> {
  readonly group: TilesGroup;
  readonly ellipsoid = WGS84_ELLIPSOID.clone();
  readonly cameras: Camera[] = [];
  /** The glTF loader for tile content (GLTFExtensionsPlugin gives it the Draco decoder). */
  readonly gltfLoader = new GLTFLoader();
  private readonly cameraMap = new Map<Camera, Vector2>();
  private readonly cameraInfo: CameraInfo[] = [];
  private readonly upRotationMatrix = new Matrix4();
  private readonly bytesUsed = new WeakMap<Tile, number>();
  private readonly listeners = new Map<string, Listener[]>();

  // The base class's own members its type declarations leave out.
  declare readonly stats: { queued: number; downloading: number; parsing: number; tilesProcessed: number };
  declare invokeOnePlugin: <T>(func: (plugin: TilesPlugin) => T) => T;
  declare invokeAllPlugins: (func: (plugin: TilesPlugin) => unknown) => Promise<unknown> | void;
  declare markTileUsed: (tile: Tile) => void;

  constructor(url?: string) {
    super(url);
    this.group = new TilesGroup(this);
  }

  override addEventListener<T extends keyof TilesRendererEventMap>(
    type: T,
    listener: (event: TilesRendererEventMap[T] & { type: T }) => void,
  ): void;
  override addEventListener(type: string, listener: Listener): void;
  override addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    if (!list.includes(listener)) list.push(listener);
    this.listeners.set(type, list);
  }

  override hasEventListener(type: string, listener: Listener): boolean {
    return this.listeners.get(type)?.includes(listener) ?? false;
  }

  override removeEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type);
    const at = list?.indexOf(listener) ?? -1;
    if (at !== -1) list!.splice(at, 1);
  }

  override dispatchEvent(event: { type: string } & Record<string, unknown>): void {
    const list = this.listeners.get(event.type);
    if (!list) return;
    const withTarget = Object.assign(event, { target: this });
    // A copy: a listener may remove itself.
    for (const listener of list.slice()) listener(withTarget);
  }

  /** Calls `callback` with each loaded tile's scene. */
  forEachLoadedModel(callback: (scene: TileScene, tile: RendererTile) => void): void {
    this.traverse((tile) => {
      const scene = (tile as RendererTile).engineData.scene;
      if (scene) callback(scene, tile as RendererTile);
      return false;
    }, null);
  }

  hasCamera(camera: Camera): boolean {
    return this.cameraMap.has(camera);
  }

  setCamera(camera: Camera): boolean {
    if (this.cameraMap.has(camera)) return false;
    this.cameraMap.set(camera, new Vector2());
    this.cameras.push(camera);
    this.dispatchEvent({ type: "add-camera", camera });
    return true;
  }

  /** The render size (px) of a registered camera, for the screen-space error. */
  setResolution(camera: Camera, width: number, height: number): boolean {
    const size = this.cameraMap.get(camera);
    if (!size) return false;
    if (size.x !== width || size.y !== height) {
      size.set(width, height);
      this.dispatchEvent({ type: "camera-resolution-change" });
    }
    return true;
  }

  getResolution(camera: Camera, target: Vector2): Vector2 | null {
    const size = this.cameraMap.get(camera);
    return size ? target.copy(size) : null;
  }

  deleteCamera(camera: Camera): boolean {
    if (!this.cameraMap.has(camera)) return false;
    this.cameras.splice(this.cameras.indexOf(camera), 1);
    this.cameraMap.delete(camera);
    this.dispatchEvent({ type: "delete-camera", camera });
    return true;
  }

  async loadRootTileset(...args: unknown[]): Promise<unknown> {
    const load = (
      TilesRendererBase.prototype as unknown as { loadRootTileset(...a: unknown[]): Promise<unknown> }
    ).loadRootTileset;
    const root = (await load.apply(this, args)) as { asset?: { gltfUpAxis?: string } };
    const upAxis = root.asset?.gltfUpAxis ?? "y";
    switch (upAxis.toLowerCase()) {
      case "x":
        this.upRotationMatrix.makeRotationY(-Math.PI / 2);
        break;
      case "y":
        this.upRotationMatrix.makeRotationX(Math.PI / 2);
        break;
    }
    return root;
  }

  prepareForTraversal(): void {
    const { cameras, cameraInfo, group } = this;
    while (cameraInfo.length > cameras.length) cameraInfo.pop();
    while (cameraInfo.length < cameras.length)
      cameraInfo.push({
        frustum: new ExtendedFrustum(),
        isOrthographic: false,
        sseDenominator: -1,
        position: new Vector3(),
        pixelSize: 0,
      });
    cameras.forEach((camera, i) => {
      const info = cameraInfo[i];
      const resolution = this.cameraMap.get(camera)!;
      const projection = camera.projectionMatrix.elements;
      // The last element of the projection is 1 for an orthographic camera, 0 for a perspective one.
      info.isOrthographic = projection[15] === 1;
      if (info.isOrthographic) {
        const w = 2 / projection[0];
        const h = 2 / projection[5];
        info.pixelSize = Math.max(h / resolution.y, w / resolution.x);
      } else {
        info.sseDenominator = 2 / projection[5] / resolution.y;
      }
      // The frustum and the camera's position in the tileset's frame.
      tempMat
        .copy(group.matrixWorld)
        .premultiply(camera.matrixWorldInverse)
        .premultiply(camera.projectionMatrix);
      info.frustum.setFromProjectionMatrix(tempMat);
      info.position.set(0, 0, 0).applyMatrix4(camera.matrixWorld).applyMatrix4(group.matrixWorldInverse);
    });
  }

  preprocessNode(tile: RendererTile, tilesetDir: string, parentTile: RendererTile | null = null): void {
    (TilesRendererBase.prototype as unknown as { preprocessNode(...a: unknown[]): void }).preprocessNode.call(
      this,
      tile,
      tilesetDir,
      parentTile,
    );
    const transform = new Matrix4();
    if (tile.transform) transform.fromArray(tile.transform);
    if (parentTile) transform.premultiply(parentTile.engineData.transform);
    const boundingVolume = new TileBoundingVolume();
    const { sphere, box, region } = tile.boundingVolume;
    if (sphere) boundingVolume.setSphereData(sphere[0], sphere[1], sphere[2], sphere[3], transform);
    if (box) boundingVolume.setObbData(box, transform);
    if (region) {
      const [west, south, east, north, low, high] = region;
      boundingVolume.setRegionData(this.ellipsoid, west, south, east, north, low, high);
    }
    Object.assign(tile.engineData, {
      transform,
      transformInverse: transform.clone().invert(),
      boundingVolume,
      geometry: null,
      materials: null,
      textures: null,
    });
    Object.assign(tile, { toJSON: () => null });
  }

  async parseTile(
    buffer: ArrayBuffer,
    tile: RendererTile,
    extension: string,
    _url: string,
    abortSignal: AbortSignal,
  ): Promise<void> {
    const engineData = tile.engineData;
    const fileType = (readMagicBytes(buffer) || extension).toLowerCase();
    let scene: TileScene;
    switch (fileType) {
      case "b3dm": {
        const loader = new B3DMLoader(this.gltfLoader);
        loader.adjustmentTransform.copy(this.upRotationMatrix);
        scene = await loader.parseScene(buffer);
        break;
      }
      case "gltf":
      case "glb": {
        scene = (await this.gltfLoader.parseAsync(new Uint8Array(buffer), _url)).scene;
        scene.updateMatrix();
        scene.matrix.multiply(this.upRotationMatrix).decompose(scene.position, scene.quaternion, scene.scale);
        break;
      }
      default: {
        const parsed = await this.invokeOnePlugin(
          (plugin) =>
            plugin.parseToMesh?.(buffer, tile, extension, _url, abortSignal) as Promise<TileScene> | null,
        );
        if (!parsed) throw new Error(`TilesRenderer: Content type "${fileType}" not supported.`);
        scene = parsed;
      }
    }
    scene.updateMatrix();
    scene.matrix.premultiply(engineData.transform);
    scene.matrix.decompose(scene.position, scene.quaternion, scene.scale);
    await this.invokeAllPlugins((plugin) => plugin.processTileModel?.(scene, tile));
    // The renderer culls by tile; a tile's meshes are not culled again.
    scene.traverse((c) => {
      c.frustumCulled = false;
      c.userData.tile = tile;
    });
    const geometry: BufferGeometry[] = [];
    const materials: Material[] = [];
    const textures: Texture[] = [];
    scene.traverse((c) => {
      const { geometry: g, material } = c as Object3D & { geometry?: BufferGeometry; material?: Material };
      if (g) geometry.push(g);
      if (material) {
        materials.push(material);
        textures.push(...texturesOf(material));
      }
    });
    if (abortSignal.aborted) {
      for (const texture of textures) disposeTexture(texture);
      return;
    }
    Object.assign(engineData, { materials, geometry, textures, scene, metadata: null });
  }

  disposeTile(tile: RendererTile): void {
    (TilesRendererBase.prototype as unknown as { disposeTile(t: Tile): void }).disposeTile.call(this, tile);
    const engineData = tile.engineData;
    const { scene } = engineData;
    if (!scene) return;
    for (const g of engineData.geometry ?? []) g.dispose();
    for (const m of engineData.materials ?? []) m.dispose();
    for (const t of engineData.textures ?? []) disposeTexture(t);
    scene.parent?.remove(scene);
    Object.assign(engineData, {
      scene: null,
      materials: null,
      textures: null,
      geometry: null,
      metadata: null,
    });
  }

  setTileActive(tile: RendererTile, active: boolean): void {
    (
      TilesRendererBase.prototype as unknown as { setTileActive(t: Tile, a: boolean): void }
    ).setTileActive.call(this, tile, active);
    const scene = tile.engineData.scene;
    if (!scene) return;
    // An active scene keeps the group as parent (not as a child) so its world matrix resolves.
    if (active) {
      scene.parent = this.group;
      scene.updateMatrixWorld(true);
    } else if (!this.visibleTiles.has(tile)) {
      scene.parent = null;
    }
  }

  setTileVisible(tile: RendererTile, visible: boolean): void {
    const scene = tile.engineData.scene;
    if (scene) {
      if (visible) {
        this.group.add(scene);
      } else {
        this.group.remove(scene);
        if (this.activeTiles.has(tile)) scene.parent = this.group;
      }
    }
    (
      TilesRendererBase.prototype as unknown as { setTileVisible(t: Tile, v: boolean): void }
    ).setTileVisible.call(this, tile, visible);
  }

  calculateBytesUsed(tile: RendererTile, scene: Object3D | null): number | null {
    if (!this.bytesUsed.has(tile) && scene) this.bytesUsed.set(tile, estimateBytesUsed(scene));
    return this.bytesUsed.get(tile) ?? null;
  }

  calculateTileViewError(tile: RendererTile, target: ViewError): void {
    const boundingVolume = tile.engineData.boundingVolume;
    let inView = false;
    let inViewError = 0;
    let inViewDistance = Infinity;
    let maxCameraError = 0;
    let minCameraDistance = Infinity;
    for (const info of this.cameraInfo) {
      let error: number;
      let distance: number;
      if (info.isOrthographic) {
        error = tile.geometricError / info.pixelSize;
        distance = Infinity;
      } else {
        distance = boundingVolume.distanceToPoint(info.position);
        error = distance === 0 ? Infinity : tile.geometricError / (distance * info.sseDenominator);
      }
      if (boundingVolume.intersectsFrustum(info.frustum)) {
        inView = true;
        inViewError = Math.max(inViewError, error);
        inViewDistance = Math.min(inViewDistance, distance);
      }
      maxCameraError = Math.max(maxCameraError, error);
      minCameraDistance = Math.min(minCameraDistance, distance);
    }
    target.inView = inView;
    target.error = inView ? inViewError : maxCameraError;
    target.distanceFromCamera = inView ? inViewDistance : minCameraDistance;
  }

  override dispose(): void {
    super.dispose();
    this.group.removeFromParent();
  }
}

/** The content's four-letter magic ("b3dm", "glTF"), or "" when it is not one (LoaderUtils.readMagicBytes). */
function readMagicBytes(buffer: ArrayBuffer): string {
  if (buffer.byteLength < 4) return "";
  const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  return /^[a-zA-Z0-9]{4}$/.test(magic) ? (magic === "glTF" ? "glb" : magic) : "";
}

function disposeTexture(texture: Texture): void {
  const image = texture.image as unknown;
  if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) image.close();
  texture.dispose();
}
