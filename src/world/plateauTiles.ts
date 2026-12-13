import { TilesRendererBase, type Tile, type TilesRendererBaseEventMap } from "3d-tiles-renderer/core";
import { LocalFrame } from "../geo/frame";
import { Box3, Frustum, Matrix4, Sphere, Vector3 } from "../gpu/math";
import { Group, Mesh, type Camera } from "../gpu/scene";
import { GLTFLoader, type DRACOLoader } from "../gpu/gltf";
import type { BufferGeometry } from "../gpu/geometry";

type TileInfo = {
  transform: Matrix4;
  sphere: Sphere;
  region?: { box: Box3; toLocal: Matrix4 };
  scene: Group | null;
  bytes: number;
};

// engineData and region are part of the runtime tile object but absent from the core .d.ts.
type PlateauTile = Tile & { engineData: TileInfo; boundingVolume: { region?: number[] } };
type TileEvents = TilesRendererBaseEventMap<Group>;
type EventName = keyof TileEvents;
type TileEvent<K extends EventName> = TileEvents[K] & { type: K };
type Listener<K extends EventName> = (event: TileEvent<K>) => void;
type ViewError = { inView: boolean; distanceFromCamera: number; error: number };

/** A bounding sphere alone puts too many adjacent ward tiles inside the full-detail radius. */
function prepareTile(tile: PlateauTile): void {
  const info = tile.engineData;
  const transform = new Matrix4();
  if (tile.transform) transform.fromArray(tile.transform);
  if (tile.parent) transform.premultiply((tile.parent as PlateauTile).engineData.transform);
  info.transform = transform;
  info.bytes = 0;
  const { region, box, sphere } = tile.boundingVolume;
  if (region) {
    // A geographic region is absolute, independent of the tile's transform.
    const [west, south, east, north, low, high] = region;
    const degrees = 180 / Math.PI;
    const frame = new LocalFrame(((north + south) * degrees) / 2, ((west + east) * degrees) / 2, high);
    const bounds = new Box3().expandByPoint(new Vector3());
    for (const lon of [west, east])
      for (const lat of [north, south])
        for (const height of [low, high])
          bounds.expandByPoint(frame.toLocal(lat * degrees, lon * degrees, height));
    info.region = { box: bounds, toLocal: frame.ecefToLocal };
    info.sphere = bounds.getBoundingSphere(new Sphere()).applyMatrix4(frame.localToEcef);
    return;
  }
  if (box) {
    const radius = Math.hypot(...box.slice(3));
    info.sphere = new Sphere(new Vector3().fromArray(box), radius).applyMatrix4(transform);
    return;
  }
  if (!sphere) throw new Error("Missing tile bounds");
  info.sphere = new Sphere(new Vector3().fromArray(sphere), sphere[3]).applyMatrix4(transform);
}

function distanceToTile(info: TileInfo, point: Vector3, temp: Vector3): number {
  if (!info.region) return Math.max(0, info.sphere.distanceToPoint(point));
  const {
    box: { min, max },
    toLocal,
  } = info.region;
  const { x, y, z } = temp.copy(point).applyMatrix4(toLocal);
  return Math.hypot(
    Math.max(0, min.x - x, x - max.x),
    Math.max(0, min.y - y, y - max.y),
    Math.max(0, min.z - z, z - max.z),
  );
}

/** Skip unused batch data. A single Chiyoda tile contains 10 MB of JSON unrelated to rendering. */
export async function parseBuildings(
  buffer: ArrayBuffer,
  loader: GLTFLoader,
  transform: Matrix4,
): Promise<Group> {
  const data = new DataView(buffer);
  const isBatched = data.getUint32(0, true) === 0x6d643362;
  let offset = 0;
  let rtc: number[] | undefined;
  if (isBatched) {
    const word = (index: number) => data.getUint32(index, true);
    const jsonBytes = word(12);
    if (jsonBytes > 0) {
      const feature = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 28, jsonBytes)));
      rtc = feature.RTC_CENTER;
    }
    offset = 28 + jsonBytes + word(16) + word(20) + word(24);
  }
  const { scene } = await loader.parseAsync(new Uint8Array(buffer, offset));
  // CESIUM_RTC (b3dm) is already ECEF. The translation on a GLB node is still in Y-up coordinates.
  if (rtc) scene.position.add(new Vector3().fromArray(rtc));
  scene.rotation.x = Math.PI / 2;
  scene.updateMatrix();
  scene.matrix.premultiply(transform);
  scene.matrixAutoUpdate = false;
  return scene;
}

function release(scene: Group): void {
  scene.removeFromParent();
  scene.traverse((node) => {
    const mesh = node instanceof Mesh;
    if (mesh) node.geometry.dispose();
  });
}

/** PLATEAU adapter for the engine-independent 3D Tiles traversal, request queues and LRU. */
export class PlateauTiles extends TilesRendererBase<TileEvents> {
  readonly group = new Group();
  private readonly loader = new GLTFLoader();
  private readonly listeners = new Map<EventName, Set<Listener<never>>>();
  private readonly frustum = new Frustum();
  private readonly projection = new Matrix4();
  private readonly eye = new Vector3();
  private readonly temp = new Vector3();
  private camera?: Camera;
  private height = 1;
  private focal = 1;

  constructor(
    url: string,
    draco: Pick<DRACOLoader, "decode">,
    private readonly region: Sphere,
    private readonly detail?: Sphere,
  ) {
    super(url);
    this.loader.setDRACOLoader(draco);
    this.registerPlugin({ name: "plateau-bounds", preprocessNode: prepareTile });
    this.addEventListener("tile-visibility-change", ({ scene, visible }) => {
      if (visible) this.group.add(scene);
      else scene.removeFromParent();
    });
    this.addEventListener("dispose-model", ({ scene, tile }) => {
      release(scene);
      const info = (tile as PlateauTile).engineData;
      if (info) {
        info.scene = null;
        info.bytes = 0;
      }
    });
  }

  setView(camera: Camera, height: number): void {
    this.camera = camera;
    this.height = height;
  }

  prepareForTraversal(): void {
    const camera = this.camera;
    if (!camera) return;
    this.eye
      .setFromMatrixPosition(camera.matrixWorld)
      .applyMatrix4(this.projection.copy(this.group.matrixWorld).invert());
    this.projection
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(this.group.matrixWorld);
    this.frustum.setFromProjectionMatrix(this.projection);
    this.focal = (camera.projectionMatrix.elements[5] * this.height) / 2;
  }

  calculateTileViewError(tile: PlateauTile, target: ViewError): void {
    const info = tile.engineData;
    const fromPlayer = distanceToTile(info, this.region.center, this.temp);
    const inMask = fromPlayer <= this.region.radius;
    const fullDetail =
      this.detail !== undefined && distanceToTile(info, this.detail.center, this.temp) <= this.detail.radius;
    target.inView = fullDetail || (inMask && this.frustum.intersectsSphere(info.sphere));
    target.distanceFromCamera = distanceToTile(info, this.eye, this.temp);
    target.error = fullDetail
      ? Infinity
      : (tile.geometricError * this.focal) / Math.max(target.distanceFromCamera, 0.01);
  }

  async parseTile(
    buffer: ArrayBuffer,
    tile: PlateauTile,
    _extension: string,
    _url: string,
    signal: AbortSignal,
  ) {
    const info = tile.engineData;
    const scene = await parseBuildings(buffer, this.loader, info.transform);
    if (signal.aborted) {
      release(scene);
      return;
    }
    info.scene = scene;
    scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const geometry: BufferGeometry = node.geometry;
      info.bytes += geometry.index?.array.byteLength ?? 0;
      for (const attr of Object.values(geometry.attributes)) info.bytes += attr.array.byteLength;
      // The facade attribute is added just after the LRU calculates its size.
      info.bytes += geometry.getAttribute("position").count * 8;
    });
  }

  calculateBytesUsed(tile: PlateauTile): number {
    return tile.engineData.bytes;
  }

  override addEventListener<K extends EventName>(name: K, callback: Listener<K>) {
    const listeners = this.listeners.get(name) ?? new Set<Listener<never>>();
    listeners.add(callback);
    this.listeners.set(name, listeners);
  }

  override removeEventListener<K extends EventName>(name: K, callback: Listener<K>) {
    this.listeners.get(name)?.delete(callback);
  }

  override hasEventListener<K extends EventName>(name: K, callback: Listener<K>) {
    return this.listeners.get(name)?.has(callback) ?? false;
  }

  override dispatchEvent<K extends EventName>(event: TileEvent<K>) {
    const listeners = this.listeners.get(event.type);
    if (!listeners) return;
    for (const callback of listeners) (callback as Listener<K>)(event);
  }
}
