import RAPIER from "@dimforge/rapier3d-compat";
import { reanchorCollider } from "../physics/reanchor";
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  DataTexture,
  LinearFilter,
  Matrix4,
  Mesh,
  RedFormat,
  SRGBColorSpace,
  Sphere,
  Vector3,
  type Scene,
} from "../gpu";
import { texture } from "../gpu/shader";
import type { MeshStandardNodeMaterial, TextureNode, WebGPURenderer } from "../gpu";
import {
  GSI,
  PLATEAU_ORTHO,
  TERRAIN_COLLIDER_RADIUS,
  TERRAIN_SEGMENTS,
  TERRAIN_ZOOM,
  type GroundStyle,
} from "../config";
import { QUALITY } from "../device";
import type { LocalFrame } from "../geo/frame";
import { latToTileY, lonToTileX } from "../geo/tiles";
import type { DemStore } from "./dem";
import type { CutTest } from "./groundCuts";
import { FarGround, type TileRect } from "./farGround";
import { TerrainHeight } from "./terrainHeight";
import { COLLIDER_SQUARE, groundMesh, keptGroundSteps, type CutGridTest, type GridTest } from "./terrainCut";
import { FrameWork } from "../game/frameWork";
import { retireObject } from "../render/retire";
import {
  bindTerrainLanduse,
  bindTerrainMask,
  landuseTexture,
  createTerrainMaterial,
  disposeTerrainImagery,
  setTerrainImagery,
} from "./terrainMaterial";
import { TerrainCompute } from "./terrainCompute";
import { drawnEllipsoidalAt } from "./terrainSurface";
import { LANDUSE_MASK_SIZE, type LanduseStore } from "./landuseData";
import { warn } from "../log";

type Chunk = {
  x: number;
  y: number;
  mesh: Mesh<BufferGeometry, MeshStandardNodeMaterial>;
  centerEcef: Vector3;
  height: TerrainHeight | null;
  heightBounds: Box3;
  /** The collider the car drives on, a square at a time, row by row (null: not built yet). */
  squares: Array<ColliderSquare | null>;
  /** The pass over the squares under way (colliderSteps), or null when they are up to date. */
  colliderWork: Generator<void> | null;
  imageryZoom: number;
  imageryStyle: GroundStyle;
  imageryLoading: boolean;
  /** The chunk's water cut-out (see GroundWater): its texture is the node's value. */
  water: TextureNode;
  waterMask: Uint8Array | null;
  waterSize: number;
  waterVersion: number;
  /** The expressway's cut-out (GroundWater.cutTest) on the chunk's grid (terrainCut.ts), or null. */
  cutTest: CutGridTest | null;
};

/**
 * What the water layer tells the ground: inside rivers, canals and the sea its own surface replaces
 * the terrain (the DEM keeps the water as surveyed, often above today's level), and the terrain has
 * no collider there, so the car falls in rather than driving on the water.
 */
export type GroundWater = {
  /** Changes whenever the water known inside the z15 chunk changes. */
  versionAt(x: number, y: number): number;
  /** Water over the z15 chunk (rows north first, 0–255 = share of the pixel) or null when it has none. */
  maskAt(x: number, y: number): { data: Uint8Array; size: number } | null;
  /**
   * Ground taken away for the expressway's cuts and tunnel portals (P9, groundCuts.ts), already in
   * `maskAt`: the exact test of a point of the z15 chunk (u east, v south, 0–1), or null when none
   * reaches it. The collider is clipped to it (terrainCut.ts), not only thinned like water's.
   */
  cutTest?(x: number, y: number): CutTest | null;
};

/** No water: one dry texel, filtered like the masks that replace it (they share the sampler). */
const NO_WATER = new DataTexture(new Uint8Array([0]), 1, 1, RedFormat);
NO_WATER.magFilter = LinearFilter;
NO_WATER.minFilter = LinearFilter;
NO_WATER.needsUpdate = true;

const S = TERRAIN_SEGMENTS;
/** Squares a side of a chunk's collider. */
const SQUARES = S / COLLIDER_SQUARE;
/** A square of a chunk's collider: the ground it holds (keptGroundSteps), and none where that is all water. */
type ColliderSquare = { kept: Uint32Array; collider: RAPIER.Collider | null };
const noSquares = (): Chunk["squares"] => Array.from({ length: SQUARES ** 2 }, () => null);
/** Whether the chunk has a whole collider (a re-cut replaces it a square at a time, never leaving a hole). */
const hasWholeCollider = (chunk: Chunk) => chunk.squares.every((square) => square !== null);
/** What the chunks' colliders may take of a frame (ms): one step at least, of up to ~2 ms. */
const COLLIDER_BUDGET_MS = 2;
/** The same under the opaque loading screen, where the car waits for its ground. */
const COVERED_COLLIDER_BUDGET_MS = 8;
const MAX_CONCURRENT_BUILDS = 3;
const RENDER_RADIUS = QUALITY.terrainRadius;
/**
 * The photo's zoom past TERRAIN_ZOOM by ring (the chunk under the player, the next ring, the rest):
 * z18 (~0.5 m/px) under the car, z17 next ring, z16 at the fog edge. Exported for the Mac edition's
 * build (native/GroundRules.cmake), which reads these values instead of keeping its own.
 */
export const IMAGERY_RING_ZOOM = [3, 2, 1] as const;
/** How many levels sharper than its ring wants a chunk's photo may stay before it is fetched again. */
export const IMAGERY_KEEP_SHARPER = 1;
/** The ground a photo tile that could not be had leaves, under the tiles of its chunk. */
export const IMAGERY_BACKING = "#5d6b6e";
/** The photo's anisotropic filtering, at most (the renderer's own maximum caps it). */
export const IMAGERY_ANISOTROPY = 8;
/** Imagery zoom by ring: sharpest under the player, capped on phones (2048² canvases are heavy). */
const imageryZoom = (ring: number) =>
  Math.min(
    QUALITY.maxImageryZoom,
    TERRAIN_ZOOM + IMAGERY_RING_ZOOM[Math.min(ring, IMAGERY_RING_ZOOM.length - 1)],
  );

/** A chunk's cut-out test (0–1 across it) on its grid (0…S). */
function onGrid(cut: CutTest): CutGridTest {
  return Object.assign((i: number, j: number) => cut(i / S, j / S), {
    isAll: cut.isAll,
    within: (i0: number, j0: number, i1: number, j1: number) => {
      const near = cut.within(i0 / S, j0 / S, i1 / S, j1 / S);
      return near && onGrid(near);
    },
  });
}

function isSameGround(a: Uint32Array, b: Uint32Array): boolean {
  return a.length === b.length && a.every((id, k) => id === b[k]);
}

/**
 * Ground built from GSI DEM tiles, one chunk per z15 tile, draped with GSI imagery.
 * Vertices are stored relative to each chunk's ECEF centre so re-anchoring the local frame only
 * changes mesh matrices; physics colliders (which need local coordinates) are rebuilt instead.
 */
export class Terrain {
  private readonly compute = new TerrainCompute();
  private disposed = false;
  private readonly chunks = new Map<string, Chunk>();
  private lastHeight: TerrainHeight | null = null;
  private readonly building = new Set<string>();
  private frame: LocalFrame;
  private style: GroundStyle = "photo";
  private readonly tmpMatrix = new Matrix4();
  private water: GroundWater | null = null;
  /** The OSM land-use areas that choose the ground's materials (groundMaterials.ts), or none. */
  private landuse: LanduseStore | null = null;
  /** The ground beyond these chunks, to the horizon (farGround.ts). */
  private readonly far: FarGround;
  /** The square of chunks drawn (all built), which the far ground leaves out; null before any. */
  private square: TileRect | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly dem: DemStore,
    private readonly renderer: WebGPURenderer,
    frame: LocalFrame,
  ) {
    this.frame = frame;
    this.far = new FarGround(scene, renderer, (lat, lon, h) => dem.ellipsoidal(lat, lon, h), frame);
  }

  setFrame(frame: LocalFrame): void {
    const matrix = frame.transformFrom(this.frame);
    const rotation = frame.rotationFrom(this.frame);
    this.frame = frame;
    this.lastHeight = null;
    this.far.setFrame(frame);
    for (const chunk of this.chunks.values()) {
      this.placeMesh(chunk);
      for (const square of chunk.squares)
        if (square?.collider) reanchorCollider(square.collider, matrix, rotation);
    }
  }

  /** Rendered terrain only: bridge decks are selected by the caller, buildings are never ground. */
  surfaceAt(x: number, z: number): number | null {
    const cached = this.lastHeight?.at(x, z) ?? null;
    if (cached !== null) return cached;
    for (const chunk of this.chunks.values()) {
      const bounds = chunk.heightBounds;
      const coversPoint =
        chunk.mesh.visible &&
        x >= bounds.min.x &&
        x <= bounds.max.x &&
        z >= bounds.min.z &&
        z <= bounds.max.z;
      if (!coversPoint) continue;
      chunk.height ??= new TerrainHeight(
        chunk.mesh.geometry.getAttribute("position") as BufferAttribute,
        chunk.mesh.geometry.getIndex()!.array,
        chunk.mesh.matrix,
      );
      const height = chunk.height.at(x, z);
      if (height !== null) {
        this.lastHeight = chunk.height;
        return height;
      }
    }
    return null;
  }

  setWater(water: GroundWater): void {
    this.water = water;
  }

  setLanduse(landuse: LanduseStore): void {
    this.landuse = landuse;
  }

  setStyle(style: GroundStyle): void {
    this.style = style;
  }

  getStyle(): GroundStyle {
    return this.style;
  }

  /** True once the chunk under the given point has a physics collider. */
  hasColliderAt(lat: number, lon: number): boolean {
    const x = Math.floor(lonToTileX(lon, TERRAIN_ZOOM));
    const y = Math.floor(latToTileY(lat, TERRAIN_ZOOM));
    const chunk = this.chunks.get(`${x}/${y}`);
    return chunk !== undefined && hasWholeCollider(chunk);
  }

  update(lat: number, lon: number): void {
    if (this.disposed) return;
    const cx = Math.floor(lonToTileX(lon, TERRAIN_ZOOM));
    const cy = Math.floor(latToTileY(lat, TERRAIN_ZOOM));
    this.centre = { x: cx, y: cy };

    const wanted: Array<{ x: number; y: number; ring: number }> = [];
    for (let dy = -RENDER_RADIUS; dy <= RENDER_RADIUS; dy++) {
      for (let dx = -RENDER_RADIUS; dx <= RENDER_RADIUS; dx++) {
        wanted.push({ x: cx + dx, y: cy + dy, ring: Math.max(Math.abs(dx), Math.abs(dy)) });
      }
    }
    wanted.sort((a, b) => a.ring - b.ring);

    for (const w of wanted) {
      const key = `${w.x}/${w.y}`;
      const isQueued = this.chunks.has(key) || this.building.has(key);
      if (isQueued || this.building.size >= MAX_CONCURRENT_BUILDS) continue;
      this.building.add(key);
      void this.buildChunk(w.x, w.y, w.ring)
        .catch((error) => {
          if (this.disposed) return;
          warn("terrain_build_failed", { key, error: String(error) });
        })
        .finally(() => this.building.delete(key));
    }

    const collidersDue: Array<{ chunk: Chunk; ring: number }> = [];
    let refreshedWater = false;
    for (const [key, chunk] of this.chunks) {
      const ring = Math.max(Math.abs(chunk.x - cx), Math.abs(chunk.y - cy));
      if (ring > RENDER_RADIUS + 1) {
        this.disposeChunk(chunk);
        this.chunks.delete(key);
        continue;
      }
      // New water re-cuts one chunk per frame: its mask texture and, near the player, the collider.
      const waterVersion = this.water?.versionAt(chunk.x, chunk.y) ?? 0;
      if (waterVersion !== chunk.waterVersion && !refreshedWater) {
        this.applyWater(chunk, waterVersion);
        refreshedWater = true;
      }
      const wantsCollider = ring <= TERRAIN_COLLIDER_RADIUS;
      if (!wantsCollider) {
        this.removeCollider(chunk);
      } else {
        if (!hasWholeCollider(chunk)) chunk.colliderWork ??= this.colliderSteps(chunk);
        if (chunk.colliderWork) collidersDue.push({ chunk, ring });
      }
      // z18 (~0.5 m/px) under the car, z17 next ring, z16 at the fog edge.
      const zoom = imageryZoom(ring);
      // Upgrade when approaching; downgrade only when two levels too sharp (bounded GPU memory
      // without thrashing at ring boundaries).
      const needsImagery =
        chunk.imageryZoom < zoom ||
        chunk.imageryZoom > zoom + IMAGERY_KEEP_SHARPER ||
        chunk.imageryStyle !== this.style;
      if (needsImagery && !chunk.imageryLoading) void this.loadImagery(chunk, zoom);
    }
    this.buildColliders(collidersDue);
    this.square = builtSquare(cx, cy, RENDER_RADIUS, (x, y) => this.chunks.has(`${x}/${y}`));
    this.showSquare(this.square);
    this.far.update(lat, lon, this.square);
  }

  /** The z15 chunk the last update centred on. */
  private centre: { x: number; y: number } | null = null;

  /**
   * Whether the drawn square is the whole RENDER_RADIUS around the last centre: until it is, the far
   * ground shows through the near terrain's place (and through a cut's hole, which the far ground
   * is not cut by: P2.7-5's band in 麻布台's box, shot before the chunks round the camera came in).
   */
  isSquareComplete(): boolean {
    const c = this.centre;
    const q = this.square;
    const isUnbuilt = !c || !q;
    if (isUnbuilt) return false;
    return (
      q.x0 <= c.x - RENDER_RADIUS &&
      q.x1 >= c.x + RENDER_RADIUS + 1 &&
      q.y0 <= c.y - RENDER_RADIUS &&
      q.y1 >= c.y + RENDER_RADIUS + 1
    );
  }

  /** The square of z15 chunks drawn around the player (the far ground leaves it out), or null. */
  coverage(): TileRect | null {
    return this.square;
  }

  /**
   * The ground drawn at a place, near or far, as a WGS84 height: the chunks' inside their square, the
   * far ground's outside it (`isFar`: its shader raises the land there, farGround.ts CARPET). Null
   * where neither is loaded.
   */
  shownGround(lat: number, lon: number): { height: number; isFar: boolean } | null {
    const q = this.square;
    const x = lonToTileX(lon, TERRAIN_ZOOM);
    const y = latToTileY(lat, TERRAIN_ZOOM);
    const isNear = q !== null && x >= q.x0 && x < q.x1 && y >= q.y0 && y < q.y1;
    if (isNear) {
      const height = drawnEllipsoidalAt(this.dem, lat, lon);
      return height === null ? null : { height, isFar: false };
    }
    const far = this.far.heightAt(lat, lon);
    return far === null ? null : { height: this.dem.ellipsoidal(lat, lon, far), isFar: true };
  }

  /** What shownGround stands on now: another value once the chunks' square or the far tiles change. */
  shownGroundStamp(): string {
    const q = this.square;
    const square = q ? `${q.x0},${q.y0},${q.x1},${q.y1}` : "none";
    return `${square}:${this.far.stats.built}`;
  }

  /** Chunks inside the square are drawn; the rest (kept for a while past the radius) are not. */
  private showSquare(square: TileRect | null): void {
    this.lastHeight = null;
    for (const chunk of this.chunks.values()) {
      const isInside =
        square !== null &&
        chunk.x >= square.x0 &&
        chunk.x < square.x1 &&
        chunk.y >= square.y0 &&
        chunk.y < square.y1;
      chunk.mesh.visible = isInside;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.compute.dispose();
    for (const chunk of this.chunks.values()) this.disposeChunk(chunk);
    this.chunks.clear();
    this.far.dispose();
  }

  /**
   * The heights, vertices, normals and bounds come from terrainCompute.ts (a Worker, or 4 ms slices
   * after it fails); only attaching them is left here. The reply is placed in the frame current when
   * it lands (placeMesh): the vertices are relative to the chunk's ECEF centre, so a re-anchor while
   * it is prepared costs nothing. Why not compute here as before: up to 3 chunks whose DEM came in
   * together ran in one task between two frames (knowledge/terrain-worker-performance.md).
   */
  private async buildChunk(x: number, y: number, ring: number): Promise<void> {
    const input = await this.dem.loadTerrainInput(x, y);
    if (this.disposed) return;
    const data = await this.compute.prepare(input, `${x}/${y}`);
    if (this.disposed) return;
    const centerEcef = new Vector3().fromArray(data.centerEcef);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
    geometry.setAttribute("uv", new BufferAttribute(data.uvs, 2));
    const normals = new BufferAttribute(data.normals, 3);
    normals.needsUpdate = true;
    geometry.setAttribute("normal", normals);
    geometry.setIndex(new BufferAttribute(data.indices, 1));
    geometry.boundingBox = new Box3(
      new Vector3().fromArray(data.box.min),
      new Vector3().fromArray(data.box.max),
    );
    geometry.boundingSphere = new Sphere(new Vector3().fromArray(data.sphere.center), data.sphere.radius);

    const material = createTerrainMaterial(NO_WATER);
    const water = texture(NO_WATER);
    const mesh = new Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = true;
    mesh.name = `terrain-${x}-${y}`;

    const chunk: Chunk = {
      x,
      y,
      mesh,
      centerEcef,
      height: null,
      heightBounds: new Box3(),
      squares: noSquares(),
      colliderWork: null,
      imageryZoom: 0,
      imageryStyle: this.style,
      imageryLoading: false,
      water,
      waterMask: null,
      waterSize: 0,
      waterVersion: -1,
      cutTest: null,
    };
    this.placeMesh(chunk);
    this.scene.add(mesh);
    this.chunks.set(`${x}/${y}`, chunk);
    void this.loadImagery(chunk, imageryZoom(ring));
    void this.loadLanduse(chunk);
  }

  /** The chunk's land-use mask, once (the areas do not change while playing). */
  private async loadLanduse(chunk: Chunk): Promise<void> {
    const mask = (await this.landuse?.maskAt(chunk.x, chunk.y)) ?? null;
    const isDisposed = this.chunks.get(`${chunk.x}/${chunk.y}`) !== chunk;
    if (isDisposed || !mask) return;
    bindTerrainLanduse(chunk.mesh.material, landuseTexture(mask, LANDUSE_MASK_SIZE));
  }

  private placeMesh(chunk: Chunk): void {
    chunk.height = null;
    const t = this.tmpMatrix.makeTranslation(chunk.centerEcef);
    chunk.mesh.matrix.multiplyMatrices(this.frame.ecefToLocal, t);
    chunk.mesh.matrixWorldNeedsUpdate = true;
    if (chunk.mesh.geometry.boundingBox === null) chunk.mesh.geometry.computeBoundingBox();
    chunk.heightBounds.copy(chunk.mesh.geometry.boundingBox!).applyMatrix4(chunk.mesh.matrix);
  }

  /** A frame's share of the colliders due, the chunk the car is on first. */
  private buildColliders(due: Array<{ chunk: Chunk; ring: number }>): void {
    if (due.length === 0) return;
    const isCovered = FrameWork.coveredBudgetMs !== null;
    const until = performance.now() + (isCovered ? COVERED_COLLIDER_BUDGET_MS : COLLIDER_BUDGET_MS);
    due.sort((a, b) => a.ring - b.ring);
    for (const { chunk } of due) {
      while (chunk.colliderWork) {
        if (chunk.colliderWork.next().done) chunk.colliderWork = null;
        if (performance.now() >= until) return;
      }
    }
  }

  /**
   * A pass over the squares of the chunk's collider: a trimesh for each whose ground is not what it
   * holds already, put in its place at once. Why squares: Rapier's time goes by the triangles, and a
   * quarter of a chunk at a time, as before, took up to 100 ms of one frame beside the expressway's
   * cuts (knowledge/road-streaming-performance.md); and water or a cut that arrives changes few of them. The car's wheels are rays
   * (physics/vehicle.ts), so the seams between the squares do not catch them.
   */
  private *colliderSteps(chunk: Chunk): Generator<void> {
    const isWet = this.wetTest(chunk);
    for (let n = 0; n < SQUARES ** 2; n++) {
      const i0 = (n % SQUARES) * COLLIDER_SQUARE;
      const j0 = Math.floor(n / SQUARES) * COLLIDER_SQUARE;
      const kept = yield* keptGroundSteps(S, i0, j0, isWet, chunk.cutTest);
      const old = chunk.squares[n];
      if (!old || !isSameGround(old.kept, kept)) {
        chunk.squares[n] = { kept, collider: this.squareCollider(chunk, kept) };
        if (old?.collider) this.world.removeCollider(old.collider, false);
      }
      yield;
    }
  }

  /** The fixed collider of a square's ground in the current frame, or null where there is none. */
  private squareCollider(chunk: Chunk, kept: Uint32Array): RAPIER.Collider | null {
    if (kept.length === 0) return null;
    const positions = chunk.mesh.geometry.getAttribute("position") as BufferAttribute;
    const { vertices, indices } = groundMesh(kept, positions.array, S, chunk.mesh.matrix.elements);
    const desc = RAPIER.ColliderDesc.trimesh(vertices, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES);
    return this.world.createCollider(desc.setFriction(1.0));
  }

  /**
   * Whether a grid point of the chunk is on water (the mask's share ≥ 50 %), or null without water.
   * The riverbed of the DEM is not ground to drive on (terrainCut.ts keeps the triangles reaching a
   * bank).
   */
  private wetTest(chunk: Chunk): GridTest | null {
    const mask = chunk.waterMask;
    if (!mask) return null;
    const size = chunk.waterSize;
    return (i, j) => {
      const px = Math.min(size - 1, Math.floor((i / S) * size));
      const py = Math.min(size - 1, Math.floor((j / S) * size));
      return mask[py * size + px] >= 128;
    };
  }

  private applyWater(chunk: Chunk, version: number): void {
    chunk.waterVersion = version;
    const mask = this.water?.maskAt(chunk.x, chunk.y) ?? null;
    if (chunk.water.value !== NO_WATER) chunk.water.value.dispose();
    chunk.waterMask = mask?.data ?? null;
    chunk.waterSize = mask?.size ?? 0;
    const cut = this.water?.cutTest?.(chunk.x, chunk.y) ?? null;
    chunk.cutTest = cut && onGrid(cut);
    if (mask) {
      const maskTexture = new DataTexture(mask.data, mask.size, mask.size, RedFormat);
      maskTexture.magFilter = LinearFilter;
      maskTexture.minFilter = LinearFilter;
      maskTexture.needsUpdate = true;
      chunk.water.value = maskTexture;
    } else {
      chunk.water.value = NO_WATER;
    }
    // The grey ground stays whole until its photo is on (loadImagery cuts the water out then).
    // Why not the material's maskNode as the sign, as before: every chunk now has the mask from the start.
    const hasImagery = chunk.imageryZoom > 0;
    if (hasImagery) bindTerrainMask(chunk.mesh.material, chunk.water.value);
    // Go over the squares again; those the change does not reach stay as they are.
    // Changes in a row (water arrives in pieces) start one pass again rather than queue several.
    const hasCollider = chunk.colliderWork !== null || chunk.squares.some((square) => square !== null);
    if (hasCollider) chunk.colliderWork = this.colliderSteps(chunk);
  }

  private removeCollider(chunk: Chunk): void {
    chunk.colliderWork = null;
    for (const [n, square] of chunk.squares.entries()) {
      if (square?.collider) this.world.removeCollider(square.collider, false);
      chunk.squares[n] = null;
    }
  }

  private async loadImagery(chunk: Chunk, zoom: number): Promise<void> {
    chunk.imageryLoading = true;
    const style = this.style;
    const n = 2 ** (zoom - TERRAIN_ZOOM);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256 * n;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = IMAGERY_BACKING;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const jobs: Promise<void>[] = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const tx = chunk.x * n + i;
        const ty = chunk.y * n + j;
        const url = style === "photo" ? GSI.photo(zoom, tx, ty) : PLATEAU_ORTHO(zoom, tx, ty);
        jobs.push(
          fetch(url)
            .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
            .then((b) => createImageBitmap(b))
            .then((bmp) => {
              ctx.drawImage(bmp, i * 256, j * 256);
              bmp.close();
            })
            .catch(() => undefined),
        );
      }
    }
    await Promise.all(jobs);
    chunk.imageryLoading = false;
    const isDisposed = !this.chunks.has(`${chunk.x}/${chunk.y}`);
    if (isDisposed) return;
    const photo = new CanvasTexture(canvas);
    photo.colorSpace = SRGBColorSpace;
    photo.anisotropy = Math.min(IMAGERY_ANISOTROPY, this.renderer.getMaxAnisotropy());
    // Cut the water out of the ground: the photo there shows the river from above, and the water
    // layer draws the surface and the shore walls instead. Only once the photo is on, which is
    // also when the river would show as ground. The mask's rows run north first (v = 1 here).
    setTerrainImagery(chunk.mesh.material, photo, chunk.water.value);
    chunk.imageryZoom = zoom;
    chunk.imageryStyle = style;
  }

  private disposeChunk(chunk: Chunk): void {
    this.lastHeight = null;
    this.removeCollider(chunk);
    if (chunk.water.value !== NO_WATER) chunk.water.value.dispose();
    retireObject(chunk.mesh);
    chunk.mesh.geometry.dispose();
    disposeTerrainImagery(chunk.mesh.material);
    bindTerrainLanduse(chunk.mesh.material, null);
    chunk.mesh.material.dispose();
  }
}

/**
 * The widest square of z15 chunks round (cx, cy), up to `radius` rings, whose chunks are all built
 * (`isBuilt`), or null when the centre is not. Why a square of built chunks, not every chunk there
 * is: the far ground is cut out exactly there, so a chunk still loading leaves the far ground in its
 * place, never a hole.
 */
export function builtSquare(
  cx: number,
  cy: number,
  radius: number,
  isBuilt: (x: number, y: number) => boolean,
): TileRect | null {
  let reach = -1;
  for (let r = 0; r <= radius; r++) {
    let isComplete = true;
    for (let dy = -r; dy <= r && isComplete; dy++)
      for (let dx = -r; dx <= r; dx++) {
        const isRing = Math.max(Math.abs(dx), Math.abs(dy)) === r;
        if (isRing && !isBuilt(cx + dx, cy + dy)) {
          isComplete = false;
          break;
        }
      }
    if (!isComplete) break;
    reach = r;
  }
  if (reach < 0) return null;
  return { x0: cx - reach, y0: cy - reach, x1: cx + reach + 1, y1: cy + reach + 1 };
}

export { meshHeightAt } from "./terrainSurface";
