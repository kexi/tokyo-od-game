import RAPIER from "@dimforge/rapier3d-compat";
import { BUILDING_GROUPS } from "../physics/groups";
import { reanchorCollider } from "../physics/reanchor";
import { DEFAULT_LRU_CACHE, LRUCache, TilesRenderer } from "../tiles";
import { EllipsoidRegion, OBB, WGS84_ELLIPSOID } from "../tiles";
import { GLTFExtensionsPlugin, LoadRegionPlugin, SphereRegion } from "../tiles";
import {
  BufferAttribute,
  BufferGeometry,
  Box3,
  Matrix4,
  Mesh,
  Quaternion,
  Sphere,
  Vector2,
  Vector3,
  type Camera,
  type Material,
  type Object3D,
  type Scene,
} from "../gpu";
import { BUILDING_COLLIDER_RADIUS, PLATEAU_TILESET, TERRAIN_ZOOM } from "../config";
import { GRAPHICS, QUALITY } from "../device";
import { latToTileY, lonToTileX } from "../geo/tiles";
import type { LocalFrame } from "../geo/frame";
import {
  addFacadeAttribute,
  facadeMaterial,
  farFacadeMaterial,
  facadeUniforms,
  setFacadeOrigin,
  updateFacadeClock,
} from "./facade";
import { sharedDraco } from "../render/draco";
import { readBuildingRecords, type BuildingRecords } from "./buildingRecords";
import { fillUseDistrictsNow } from "./useDistricts";
import { startLoad, stepLoad, type LoadCounts, type LoadState } from "./loadProgress";
import { TOWN_AHEAD_RADIUS_M } from "./lookahead";
import {
  countLeft,
  nearbyLoading,
  NearbyMarks,
  stepNearby,
  nearbyFirstOrder,
  type QueueOrder,
} from "./nearbyLoad";
import { log, warn } from "../log";
import { retireObject } from "../render/retire";
import { BuildingGpuUnloadPlugin } from "./buildingGpuUnload";
import {
  addCutPoints,
  cutPointsWithin,
  featureCeilings,
  indexCutPoints,
  type LocalCutPoint,
} from "./buildingCut";
import type { BuildingFacts } from "./districtRules";
import type { DeckCutGeodetic } from "./deckCuts";
import type { Tile } from "3d-tiles-renderer/core";
import { BuildingFacadePlugin, type FeetSurveyRow } from "./buildingFacadePlugin";
import type { FeetGround } from "./buildingFeet";
import { canopyHeight, type IslandCheck } from "./openStructures";
import { BuildingFootprints } from "./buildingFootprints";
import { roofShapeSteps, type RoofShape } from "./rooftopPlan";
import { prepareBuildingShaders } from "./buildingShaders";
import { BuildingTiers, tierState } from "./buildingTiers";
import type { SignWalls } from "./signWalls";
import { SerialWork } from "../game/serialWork";
import { FacadeShaderLayouts } from "./facadeShaderLayouts";
import { WallFacades } from "./wallFacades";

type Model = {
  scene: Object3D;
  visible: boolean;
  sphere: Sphere | null;
  collider: RAPIER.Collider | null;
};

// The streamed town; beyond it the far skyline (below) has only the coarse tiles. Why a radius:
// the Tokyo-wide tileset would otherwise fill the LRU with coarse tiles of distant wards and
// starve nearby detail.
const LOAD_RADIUS = QUALITY.buildingLoadRadius;
/** How often a shown mesh's buildings whose DEM came late are lowered (ms; one mesh a time). */
const FEET_STEP_MS = 250;
// Full detail in every direction around the car so colliders exist behind/beside it too.
const DETAIL_RADIUS = 250;
/** Colliders go only this far beyond their radius, so one is not rebuilt at the edge every tick. */
const COLLIDER_HYSTERESIS = 60;
const COLLIDER_BUDGET_MS = 4;
/**
 * A prepared near tile not shown this long after it loaded lets go of its GPU data (releaseUnshown).
 * A district's tiles land within a few seconds of each other, so a tile waiting for its siblings is
 * usually shown by then; one still hidden lies out of view and waits for the driver to turn.
 */
const UNSHOWN_GPU_MS = 3000;

/**
 * A near tile's shader preparation is logged only when it took at least this long (ms), so a
 * line marks a tile whose shaders were really built. Why not a line per tile: a tile whose shaders
 * the renderer already held is ready in under ~3 ms, and a line for each (a cold warp wrote
 * 610–859 lines against main's 240) pushed other lines out of the 2,000-line log ring, as the
 * per-mesh façade lines once pushed session_start out and stopped just measure-arrival.
 */
export const SHADER_LOG_MIN_MS = 8;
/**
 * The far skyline's first PLATEAU level per municipality must be at least this coarse (m): Taito's
 * tileset is a quadtree whose first content is already the full detail (errors 32–64 m, ~0.8 MB a
 * tile, 14 MB for the ward), which a skyline 10 km off does not need.
 */
const FIRST_MIN_ERROR = 100;
/**
 * The far skyline's LRU: geometry bytes (its tiles are ~0.2–1.2k triangles, ~20–80 KB on the GPU
 * each) and items (tiles with content plus the ~30–50 municipalities' tileset.json pointers).
 */
export const FAR_CACHE = {
  minBytes: (QUALITY.isMobile ? 16 : 40) * 1024 ** 2,
  maxBytes: (QUALITY.isMobile ? 24 : 64) * 1024 ** 2,
  minItems: 200,
  maxItems: 320,
};
/** Milliseconds after which the far skyline starts even if the town is still loading. */
const FAR_START_MS = 15_000;
/** Main-thread milliseconds a frame may spend preparing far tiles (the rest wait, hidden). */
const FAR_PREPARE_BUDGET_MS = 4;

/** A tile as the tiles renderer's preprocessNode hands it to plugins (the tileset JSON, extended). */
export type TileNode = {
  content?: { uri?: string };
  geometricError: number;
  children?: TileNode[];
  internal?: { depthFromRenderedParent: number; hasUnrenderableContent?: boolean };
};

const isRenderable = (t: TileNode) => Boolean(t.content?.uri && !/\.json$/i.test(t.content.uri));

/**
 * Prune a tileset's JSON tree, in place, so that only coarse levels remain: a tile with content
 * stops (becomes a leaf) as soon as a child is finer than `minError`; a tile without (a group)
 * drops children with content finer than `minError`, or than FIRST_MIN_ERROR for the first content
 * under it (`hasContentAbove` false). The whole tree at once, when its root arrives: the renderer
 * preprocesses children lazily, and the subtrees it never reaches (out of the region, out of view)
 * would otherwise stay in memory at full detail (a ward's tileset.json is 100–200 KB of JSON).
 */
export function pruneTree(
  tile: TileNode,
  minError: number,
  firstMinError = FIRST_MIN_ERROR,
  hasContentAbove = false,
): void {
  const children = tile.children ?? [];
  if (children.length === 0) return;
  const hasContent = isRenderable(tile);
  if (hasContent) {
    const hasFiner = children.some((c) => c.geometricError < minError);
    if (hasFiner) {
      tile.children = [];
      return;
    }
  } else {
    const least = hasContentAbove ? minError : firstMinError;
    tile.children = children.filter((c) => !isRenderable(c) || c.geometricError >= least);
  }
  for (const c of tile.children ?? []) pruneTree(c, minError, firstMinError, hasContentAbove || hasContent);
}

/**
 * A tiles-renderer plugin keeping the tileset to its coarse levels: each tileset's tree is pruned
 * (pruneTree) as its root is preprocessed (no parent, or a parent pointing at a tileset.json).
 */
export class CoarseTilesPlugin {
  readonly name = "COARSE_TILES_PLUGIN";
  constructor(private readonly minError: number) {}
  preprocessNode(tile: TileNode, _dir: string, parent: TileNode | null): void {
    const isTilesetRoot = !parent || parent.internal?.hasUnrenderableContent === true;
    if (!isTilesetRoot) return;
    pruneTree(tile, this.minError, FIRST_MIN_ERROR, (parent?.internal?.depthFromRenderedParent ?? 0) > 0);
  }
}

/** A tile as a load region sees it: a gated prefecture's pointer carries its gate in `extras`. */
type GatedTile = { extras?: { gate?: number[][] } };

/**
 * A gate's regions as the boxes the renderer bounds a region tile with (TileBoundingVolume.
 * setRegionData: an EllipsoidRegion's bounding box as an OBB, ECEF), built once per gate.
 */
const gateBoxes = new WeakMap<number[][], OBB[]>();
function boxesOf(gate: number[][]): OBB[] {
  const known = gateBoxes.get(gate);
  if (known) return known;
  const boxes = gate.map(([west, south, east, north, low, high]) => {
    const region = new EllipsoidRegion(
      ...WGS84_ELLIPSOID.radius.toArray(),
      south,
      north,
      west,
      east,
      low,
      high,
    );
    const obb = new OBB();
    region.getBoundingBox(obb.box, obb.transform);
    obb.update();
    return obb;
  });
  gateBoxes.set(gate, boxes);
  return boxes;
}

/** Whether `sphere` (ECEF) touches one of a gate's municipalities, as the renderer would judge it. */
export function isGateOpen(gate: number[][], sphere: Sphere): boolean {
  return boxesOf(gate).some((b) => b.intersectsSphere(sphere));
}

/**
 * A SphereRegion that opens a gated prefecture's root (`extras.gate`, src/world/plateauRoot.ts)
 * only while `gateSphere` touches one of its municipalities; every other tile is judged as a
 * SphereRegion would. The near town's region gates with its own sphere; the far skyline's with the
 * near one (passed by reference, so it follows the car), so a prefecture opens for the skyline only
 * where the town reaches it and, far from a border, the requests are those of Tokyo alone. Why not
 * gate by the box: it is not the prefecture's shape (Kanagawa's reaches 1 km from Tokyo Station).
 * Why the renderer's own OBB of each region: the gate opens exactly when the municipality itself
 * would be in the region, and it never says no where the renderer would say yes.
 */
export class GatedSphereRegion extends SphereRegion {
  readonly gateSphere: Sphere;
  constructor(options: { mask?: boolean; errorTarget?: number; gateSphere?: Sphere } = {}) {
    super(options);
    this.gateSphere = options.gateSphere ?? this.sphere;
  }

  intersectsTile(...args: Parameters<SphereRegion["intersectsTile"]>): boolean {
    const isInSphere = super.intersectsTile(...args);
    if (!isInSphere) return false;
    const gate = (args[1] as GatedTile | undefined)?.extras?.gate;
    if (!gate) return true;
    return isGateOpen(gate, this.gateSphere);
  }
}

/** The renderer counts the load progress needs (TilesRendererBase.stats, public but untyped). */
type TileStats = { stats: { queued: number; downloading: number; parsing: number } };

/**
 * Counts into `into.finished` every tile a renderer finishes: a model, a tileset JSON, or a failure
 * (each was one of the queued, downloading or parsing it counted before).
 */
function countFinished(tiles: TilesRenderer, into: { finished: number }): void {
  const finish = () => {
    into.finished++;
  };
  for (const type of ["load-model", "load-tileset", "load-error"]) tiles.addEventListener(type, finish);
}

/** This frame's counts of a renderer for stepLoad. */
function loadCounts(tiles: TilesRenderer, finished: { finished: number }): LoadCounts {
  const { stats } = tiles as unknown as TileStats;
  return { remaining: stats.queued + stats.downloading + stats.parsing, finished: finished.finished };
}

/** What preparing a far tile's meshes needs from the buildings (the landmarks' cut-outs). */
export type FarTileHost = {
  cut(geometry: BufferGeometry, ecef: Float32Array): void;
  /**
   * The mesh's matrix to the tileset's ECEF, whether or not the renderer has its tile under the far
   * group right now (a tile made active that frame hangs there already, its world matrix then local:
   * taken as ECEF it put the cut and the façade heights ~6,370 km off, PR #71 review). Without it,
   * the world matrix (a detached tile, as in the tests).
   */
  toEcef?(o: Object3D, into: Matrix4): Matrix4;
  /** The mesh's building records, read before its tile's tables were dropped (none: the height rule). */
  records?(o: Mesh): BuildingRecords | null;
  /** Cut what stands into an elevated deck (P2.7-5). */
  cutDecks?(geometry: BufferGeometry, o: Object3D): void;
};

/**
 * Lets go of what a loaded b3dm tile keeps of its loading and nothing here reads: the batch and
 * feature tables on the scene (copies of their parts of the b3dm, mostly the batch table's
 * attribute JSON, ~1 M characters a near tile) and the loader's result in `tile.engineData.metadata`,
 * which holds the same tables and the glTF parser with its copy of the glb. At 東京駅, far, that was
 * 784 MB of array storage and 494 MB of heap for 247 MB the LRU counted (M2,
 * knowledge/memory-growth.md). Taking only the scene's tables away freed nothing: the metadata
 * still held them. 3d-tiles-renderer 0.5.3 reads `metadata` only in GoogleCloudAuthPlugin (not
 * used here); disposeTile uses the materials, geometry and textures, and the LRU's estimate the
 * scene's geometry, so neither changes.
 *
 * Why not keep the tables from being parsed at all (a plugin's parseTile in place of the loader's):
 * dropping them on load-model frees all they held with a change this small; the parse itself (M3)
 * is measured apart and replaced only if it proves costly.
 */
export function dropLoadRecords(scene: Object3D, tile: object | null): void {
  Object.assign(scene, { batchTable: null, featureTable: null });
  // engineData is the renderer's own field, not in the library's Tile type.
  const engineData = (tile as { engineData?: { metadata?: unknown } } | null)?.engineData;
  if (engineData) engineData.metadata = null;
}

/**
 * Turn a far tile's meshes into the far skyline's: façade attribute, landmark cut-outs, the shared
 * simplified material, no shadows (its load records went on load-model: dropLoadRecords). The tile's
 * own materials are disposed: the renderer disposes only those (it listed them before load-model),
 * never the shared one.
 */
export function prepareFarTile(scene: Object3D, host: FarTileHost): void {
  scene.updateMatrixWorld(true);
  const v = new Vector3();
  const toEcef = new Matrix4();
  scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const geometry = o.geometry as BufferGeometry;
    const pos = geometry.getAttribute("position");
    const ecef = new Float32Array(pos.count * 3);
    const m = host.toEcef ? host.toEcef(o, toEcef) : toEcef.copy(o.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      ecef.set([v.x, v.y, v.z], i * 3);
    }
    const ids = geometry.getAttribute("_batchid") ?? geometry.getAttribute("_feature_id_0");
    const records = host.records?.(o) ?? null;
    // 用途地域 where the records carry none (千葉市), from the zone tiles the near town fetched.
    if (records && ids) fillUseDistrictsNow(ecef, (i) => ids.getX(i), records);
    addFacadeAttribute(geometry, ecef, ids ? (i) => ids.getX(i) : null, records);
    host.cut(geometry, ecef);
    host.cutDecks?.(geometry, o);
    o.castShadow = false;
    o.receiveShadow = false;
    const own = o.material as Material;
    if (own !== farFacadeMaterial()) own.dispose();
    o.material = farFacadeMaterial();
  });
}

/**
 * Gives `tiles` an LRU of its own: a new LRUCache that unloads in the library's own order. Called
 * right after `new TilesRenderer`, before a plugin, a limit or the first `update()` (the library
 * forbids replacing the cache after the first update).
 * Why not the renderer's own `lruCache`: in 3d-tiles-renderer 0.5.3 every renderer starts on the
 * one module-wide DEFAULT_LRU_CACHE, so the far skyline, made second, wrote FAR_CACHE (64 MB, 320
 * items) over the near town's buildingCacheBytes and both shared those 64 MB.
 * Why not split the download and parse queues too: they share the page's connections, and the far
 * skyline waiting behind the town relies on that.
 */
export function giveOwnLru(tiles: TilesRenderer): LRUCache {
  const lru = new LRUCache();
  lru.unloadPriorityCallback = DEFAULT_LRU_CACHE.unloadPriorityCallback;
  tiles.lruCache = lru;
  return lru;
}

/**
 * The far skyline's tiles renderer: the PLATEAU tileset kept to its coarse levels within `region`.
 * Why no UnloadTilesPlugin (the near town has BuildingGpuUnloadPlugin, a subclass that keeps the
 * materials): the library's own disposes the *current* material of a tile that leaves the view,
 * here the one material every far tile shares, so each turn of the camera
 * dropped the skyline's pipeline and every far mesh rebuilt its node material (the title screen's
 * slow pan at 大泉学園 grew the heap by ~1.2 GB in 50 s and once hung the loading). Far tiles are
 * small and stay on the GPU until the LRU (FAR_CACHE) evicts them.
 */
export function createFarTiles(
  url: string,
  region: SphereRegion,
  dracoLoader: ReturnType<typeof sharedDraco>,
  minError: number,
  errorTarget: number,
): TilesRenderer {
  const tiles = new TilesRenderer(url);
  const lru = giveOwnLru(tiles);
  tiles.registerPlugin(new GLTFExtensionsPlugin({ rtc: true, dracoLoader }));
  tiles.registerPlugin(new CoarseTilesPlugin(minError));
  const regions = new LoadRegionPlugin();
  regions.addRegion(region);
  tiles.registerPlugin(regions);
  tiles.errorTarget = errorTarget;
  lru.minBytesSize = FAR_CACHE.minBytes;
  lru.maxBytesSize = FAR_CACHE.maxBytes;
  lru.minSize = FAR_CACHE.minItems;
  lru.maxSize = FAR_CACHE.maxItems;
  return tiles;
}

/**
 * PLATEAU building tiles streamed straight from the public CORS-enabled catalogue, plus Rapier
 * trimesh colliders generated on demand from the tiles that are visible near the player.
 */
export class Buildings {
  tiles!: TilesRenderer;
  private readonly models = new Map<Object3D, Model>();
  private readonly draco = sharedDraco();
  private frame: LocalFrame;
  private lastColliderTick = 0;
  private readonly maskRegion = new GatedSphereRegion({ mask: true, errorTarget: 1e9 });
  private readonly detailRegion = new SphereRegion({ mask: false });
  /**
   * Full detail ahead of the car too (src/world/lookahead.ts): a sphere TOWN_AHEAD_RADIUS_M round the
   * point it will reach in TOWN_LEAD_S, so the buildings it is heading for are in, with their
   * colliders, before it gets there. At rest, or while held, it sits on the car inside detailRegion.
   */
  private readonly aheadRegion = new SphereRegion({ mask: false });
  /** Marks the near town's tiles that reach NEARBY_RADIUS_M round the load's centre (src/world/nearbyLoad.ts). */
  private readonly nearbyMarks = new NearbyMarks();
  /**
   * While set (under the loading screen after a 移動 or スタート: src/game/arrival.ts), the tiles
   * marked nearby are downloaded and parsed before any other (nearbyFirstOrder).
   */
  nearbyFirst = false;
  /**
   * Until when (ms, update's clock) the tiles are parsed one at a time: from the loading screen's
   * finish until a moment after it lifts (src/game/arrival.ts). Each parsed tile lands on the main
   * thread (its façade, its cuts) and is drawn for the first time in the next frame, and the library
   * runs 5 parses at once; the town beyond 300 m (all of it after a town_timeout) went on landing
   * in front of a player just let go. Why not wait for it under the screen instead: a town_timeout
   * lift is one whose town stalls, and the wait would only run to the caps.
   */
  paceUntil = 0;
  /** The library's own number of parses at once, given back once the pace is over. */
  private parseJobs = 0;
  loadedCount = 0;
  /**
   * The walls the 袖看板 hang on, by near tile loaded (signboards.ts reads them; pulled, so the signs may
   * be made after the first tiles). `signTilesVersion` counts the changes.
   */
  readonly signTiles = new Map<Object3D, SignWalls[]>();
  signTilesVersion = 0;
  /** Footprints (local XZ rings) of buildings drawn by hero models instead (landmarks). */
  private hidden: Vector3[][] = [];
  private hiddenRings: Array<Array<[number, number]>> = [];
  /** `hidden` with each ring's box, for the tiles loaded from now on (set again whenever `hidden` is). */
  private readonly footprints = new BuildingFootprints();
  /** The lon/lat rings that get collision walls (kept, with hiddenRings, to rebuild on a new frame). */
  private walledRings: Array<Array<[number, number]>> = [];
  /**
   * The far skyline: the same tileset again, kept to its coarse levels (each ward's largest ~20–80
   * buildings, its towers among them) out to QUALITY.farBuildingRadius, with the simplified façade
   * and no colliders or shadows. Started once the town around the player has loaded.
   */
  private far: TilesRenderer | null = null;
  private readonly farRegion = new GatedSphereRegion({
    mask: true,
    errorTarget: 1e9,
    gateSphere: this.maskRegion.sphere,
  });
  private readonly createdAt = performance.now();
  /** Each renderer's load progress (src/world/loadProgress.ts), stepped every update. */
  private nearLoad: LoadState = startLoad(performance.now());
  private farLoad: LoadState = startLoad(performance.now());
  private nearFinished = { finished: 0 };
  /** The near town's façade preparation (made with the renderer in createTiles). */
  private preparation: BuildingFacadePlugin | null = null;
  /** The nearby part of the near town's load: what was loading nearby last frame, and how many left it. */
  private nearbyLoad: LoadState = startLoad(performance.now());
  private nearbyLoadingTiles = new Set<object>();
  private nearbyFinished = 0;
  private farFinished = { finished: 0 };
  /** Far tiles loaded (for the console). */
  farLoadedCount = 0;
  /** Far tiles loaded but not yet prepared (hidden until then, a few milliseconds a frame). */
  private readonly farPending: Object3D[] = [];
  /** Every far tile loaded and not yet disposed (prepared or pending): new decks cut them too. */
  private readonly farScenes = new Set<Object3D>();
  /**
   * Far meshes' building records from load-model until prepareFarTile takes them (the tables they
   * are read from are dropped at once, the preparation waits for a frame budget).
   */
  private readonly farRecords = new WeakMap<Mesh, BuildingRecords>();
  /** False until the far façade's pipeline is built (asynchronously, before any far tile shows). */
  private isFarCompiled = false;
  /**
   * The near tiles' shader preparations, one at a time. Why not side by side: the tiles share their
   * pipelines (facadeMaterial), so a tile prepared after another finds them built, while tiles
   * started together would each miss the cache and build them again, their slices in the same frames.
   */
  private readonly shaderWork = new SerialWork();
  /** Near tiles loaded (so on the GPU since their preparation) and not shown yet, with when they loaded. */
  private readonly unshown = new Map<Object3D, { tile: Tile; at: number }>();
  /** The near façade's shaders kept built for the tiles' vertex layouts (facadeShaderLayouts.ts). */
  private readonly facadeShaders: FacadeShaderLayouts;

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly camera: Camera,
    /** What the tiles need to know of the renderer: the canvas size, for the screen-space error. */
    private readonly renderer: {
      getSize(target: Vector2): Vector2;
      compileAsync?(object: Object3D, camera: Camera, targetScene?: Scene | null): Promise<unknown>;
    },
    frame: LocalFrame,
    /**
     * The drawn ground the near town's walls are taken down to where it is lower than their base
     * (buildingFeet.ts); null: the rule is off (?feet=off, the A/B of the pictures and the frames).
     */
    private readonly ground: FeetGround | null = null,
    /** Keep every building the feet rule read, for scripts/qa/building-feet.ts (the dev build). */
    private readonly feetSurveyOn = false,
    private readonly isOnIsland?: IslandCheck,
  ) {
    this.frame = frame;
    this.facadeShaders = new FacadeShaderLayouts(camera, scene, renderer);
    setFacadeOrigin(frame);
    this.createTiles();
  }

  /**
   * Build the near façade's stand-ins again for the scene as play starts (the loading screen's
   * precompile waits for it): its fog is in the shader, and the first build ran when the tileset
   * arrived. Never rejects, as prepareFacades.
   */
  precompile(): Promise<void> {
    return this.shaderWork.run(() => this.prepareFacades(true));
  }

  /**
   * Build the near façade's stand-ins (facadeShaderLayouts.ts) unless they are built for the
   * materials as they are (`again`: whatever they are). Every caller runs it on shaderWork, as the
   * tiles' preparations, so a tile never builds what a stand-in is building. Never rejects:
   * a failure is logged, and the next tile's preparation tries again.
   */
  private prepareFacades(again = false): Promise<void> {
    return this.facadeShaders
      .prepare(again)
      .catch((error: unknown) => warn("facade_layouts_failed", { error: String(error) }));
  }

  /** The centre the near terrain's square is round (update's player), for isNearTerrain. */
  private readonly feetCentre = new Vector3();
  /** Whether a retry of the feet rule is running, and when the last one started (update's clock). */
  private isFeetStepping = false;
  private lastFeetStep = 0;

  /**
   * Every FEET_STEP_MS, lowers the buildings of one shown mesh whose DEM came since
   * (BuildingFacadePlugin.retryFeetStep), and has its collider, sphere and roofs made again.
   */
  private stepFeet(now: number): void {
    const preparation = this.preparation;
    const isDue = preparation !== null && !this.isFeetStepping && now - this.lastFeetStep >= FEET_STEP_MS;
    if (!isDue) return;
    this.lastFeetStep = now;
    this.isFeetStepping = true;
    void preparation
      .retryFeetStep()
      .then((scene) => {
        const model = scene ? this.models.get(scene) : undefined;
        if (!scene || !model) return;
        model.sphere = null;
        if (model.collider) this.removeCollider(model);
        this.noteReshaped(scene);
      })
      .finally(() => {
        this.isFeetStepping = false;
      });
  }

  /** The feet rule's ground: the DEM store's, waiting only for the near terrain's tiles. */
  private nearGround(): FeetGround | null {
    const ground = this.ground;
    if (!ground) return null;
    return {
      isNear: (x, y) => this.isNearTerrain(x, y),
      isLoaded: (x, y) => ground.isLoaded(x, y),
      load: (x, y) => ground.load(x, y),
      tile: (x, y) => ground.tile(x, y),
      ellipsoidal: (lat, lon, h) => ground.ellipsoidal(lat, lon, h),
    };
  }

  /**
   * Whether the z15 tile (x, y) is within the near terrain's square round the camera
   * (QUALITY.terrainRadius chunks, and the tiles east and south their edges read): the DEM the feet rule waits
   * for. Why not every tile a building reads: a coarse parent tile's buildings spread over a ward, and
   * waiting for their DEM (150–190 tiles at 丸の内, while the tile held its parse slot) made the town
   * settle 4.8 s later; beyond the square the ground drawn is the far ground anyway.
   */
  private isNearTerrain(x: number, y: number): boolean {
    // The centre update() was given (the car), as the terrain's own square follows it, not the camera.
    const g = this.frame.toGeodetic(this.feetCentre);
    const cx = Math.floor(lonToTileX(g.lon, TERRAIN_ZOOM));
    const cy = Math.floor(latToTileY(g.lat, TERRAIN_ZOOM));
    // Chunk (i, j) reads tiles i … i + 1, j … j + 1 (DemStore.loadTerrainInput).
    const r = QUALITY.terrainRadius;
    return x >= cx - r && x <= cx + r + 1 && y >= cy - r && y <= cy + r + 1;
  }

  /** Every building the feet rule read so far (null: not kept), scripts/qa/building-feet.ts. */
  feetSurvey(): FeetSurveyRow[] | null {
    const survey = this.preparation?.survey;
    return survey ? [...survey.values()] : null;
  }

  /**
   * Leave out PLATEAU buildings inside the `cut` lon/lat rings (a landmark model stands there), and
   * put collision walls on the `walls` rings. The PLATEAU triangles are also what the colliders are
   * made of, so a hidden building needs walls of its own (without them the car drove straight through
   * 東京駅). Why two lists, not one: a landmark may hide buildings it must not wall in (a bridge over
   * the road it replaces) or wall a place where nothing is hidden (landmarkEntry.ts).
   */
  hideFootprints(cut: Array<Array<[number, number]>>, walls: Array<Array<[number, number]>>): void {
    this.hiddenRings = cut;
    this.walledRings = walls;
    const toLocal = (r: Array<[number, number]>) =>
      r.map(([lon, lat]) => this.frame.toLocal(lat, lon, this.frame.origin.h));
    this.hidden = cut.map(toLocal);
    this.footprints.setRings(this.hidden);
    if (this.footprintCollider) this.world.removeCollider(this.footprintCollider, false);
    this.footprintCollider = null;
    const vertices: number[] = [];
    const indices: number[] = [];
    // Each edge a wall from well below to well above street level (Tokyo's ground is −5 to 40 m
    // from the frame's origin height); walls only — nothing drives on a landmark's roof.
    for (const ring of walls.map(toLocal))
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        const base = vertices.length / 3;
        vertices.push(a.x, -60, a.z, b.x, -60, b.z, b.x, 120, b.z, a.x, 120, a.z);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      });
    if (indices.length === 0) return;
    const desc = RAPIER.ColliderDesc.trimesh(
      new Float32Array(vertices),
      new Uint32Array(indices),
    ).setFriction(0.6);
    this.footprintCollider = this.world.createCollider(desc);
  }

  private footprintCollider: RAPIER.Collider | null = null;

  /** Whether the PLATEAU building at (x, z) is left out (a landmark or a cut stands there). */
  isHiddenAt(x: number, z: number): boolean {
    return this.footprints.contains(x, z);
  }

  /** The decks' cut points (deckCuts.ts), geodetic with ellipsoidal heights, for every tile. */
  private deckCuts: DeckCutGeodetic[] = [];
  /** deckCuts in the current frame's grid (rebuilt on a new frame, added to with new points). */
  private deckIndex: ReturnType<typeof indexCutPoints> | null = null;

  private deckIndexNow(): ReturnType<typeof indexCutPoints> {
    this.deckIndex ??= indexCutPoints(this.deckCuts.map((c) => this.localCut(c)));
    return this.deckIndex;
  }

  private localCut(c: DeckCutGeodetic): LocalCutPoint {
    const v = this.frame.toLocal(c.lat, c.lon, c.h);
    return { x: v.x, y: v.y, z: v.z, top: this.frame.toLocal(c.lat, c.lon, c.top).y };
  }

  /**
   * Cut the PLATEAU buildings that stand into an elevated deck down below its soffit (buildingCut.ts),
   * in the tiles loaded now and in every tile loaded later. `points` are new cut points (deckCuts.ts)
   * with ellipsoidal heights. A cut tile's collider is dropped and rebuilt from the cut triangles,
   * so the car on the deck no longer meets the building (P3 let it pass through instead).
   */
  cutAboveDecks(points: readonly DeckCutGeodetic[]): void {
    if (points.length === 0) return;
    // A loop, not push(...points): a whole tile's points as arguments can exceed the stack.
    for (const p of points) this.deckCuts.push(p);
    const local = points.map((c) => this.localCut(c));
    if (this.deckIndex) addCutPoints(this.deckIndex, local);
    const fresh = indexCutPoints(local);
    let features = 0;
    let meshes = 0;
    const toLocal = new Matrix4();
    for (const model of this.models.values()) {
      model.scene.updateMatrixWorld(true);
      let isCut = false;
      model.scene.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        // localMatrix, not matrixWorld: a tile hidden right now hangs outside the group, its world
        // matrix the tileset's ECEF (the first version missed those tiles: the crossing at
        // 24402611:24 stayed).
        const n = this.cutMesh(o.geometry as BufferGeometry, this.localMatrix(o, toLocal), fresh);
        if (n === 0) return;
        features += n;
        meshes++;
        isCut = true;
      });
      if (isCut) this.noteReshaped(model.scene);
      // A tile that had walls gets them back from the cut triangles right here, hidden or not.
      // Why not drop them for the collider tick to rebuild: the tick builds only visible tiles, so a
      // hidden one (a parent while its children load, one out of the frustum) would stand wall-less
      // until shown again (the problem the tick's own comment describes).
      const hadCollider = model.collider !== null;
      if (!isCut || !hadCollider) continue;
      this.removeCollider(model);
      this.createCollider(model);
    }
    // The far skyline's tiles already prepared (a pending one is cut as it is prepared). Why not
    // leave them: where the near town has not loaded a building the far copy is what is drawn.
    for (const scene of this.farScenes) {
      const isPending = this.farPending.includes(scene);
      if (isPending) continue;
      scene.updateMatrixWorld(true);
      scene.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        const n = this.cutMesh(o.geometry as BufferGeometry, this.localMatrix(o, toLocal), fresh);
        const isUncut = n === 0;
        if (isUncut) return;
        features += n;
        meshes++;
      });
    }
    log("buildings_cut_above_deck", { reason: "decks", features, meshes, points: points.length });
  }

  /**
   * Lower the vertices of the buildings standing into a deck to their ceiling. `toLocal` takes the
   * geometry's positions to the local frame; the new heights go back through its inverse. Returns
   * the number of buildings cut.
   */
  private cutMesh(
    geometry: BufferGeometry,
    toLocal: Matrix4,
    points: ReturnType<typeof indexCutPoints>,
  ): number {
    const ids = geometry.getAttribute("_batchid") ?? geometry.getAttribute("_feature_id_0");
    // Without feature ids a building cannot be told from its neighbours in the tile: left as it is.
    if (!ids || points.cells.size === 0) return 0;
    const pos = geometry.getAttribute("position");
    const n = pos.count;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    const z = new Float32Array(n);
    const v = new Vector3();
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toLocal);
      x[i] = v.x;
      y[i] = v.y;
      z[i] = v.z;
    }
    const index = geometry.getIndex();
    const ceilings = featureCeilings(x, y, z, index ? index.array : null, (i) => ids.getX(i), points);
    if (ceilings.size === 0) return 0;
    const back = toLocal.clone().invert();
    for (let i = 0; i < n; i++) {
      const ceiling = ceilings.get(ids.getX(i));
      const isAbove = ceiling !== undefined && y[i] > ceiling;
      if (!isAbove) continue;
      v.set(x[i], ceiling, z[i]).applyMatrix4(back);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    pos.needsUpdate = true;
    return ceilings.size;
  }

  /**
   * Collapse the triangles whose centre lies inside a hidden footprint (degenerate triangles draw
   * nothing), so the landmark model does not fight the PLATEAU copy of the same building
   * (BuildingFootprints: a tile away from every footprint is left before its triangles are read).
   * Why not call `footprints.cut` at the two call sites instead: the QA tools time and attribute the
   * cut by this method's name (frame-attribution.ts's landmarkCut, memory-tiles.ts --time-parse,
   * perf-road-streaming.mjs).
   */
  private cutFootprints(geometry: BufferGeometry, ecef: Float32Array): void {
    this.footprints.cut(geometry, ecef, this.frame.ecefToLocal);
  }

  /**
   * Leave out what stands in more rings (lon/lat) on the buildings already loaded as well as those
   * still to come: the expressway's cuts and tunnel portals (P9, groundCuts.ts), which arrive with
   * their tiles after the buildings may have loaded. No walls, and the landmark walls' collider is not
   * made again (a cut has its own retaining walls).
   */
  addHiddenRings(rings: Array<Array<[number, number]>>): void {
    if (rings.length === 0) return;
    const local = rings.map((r) => r.map(([lon, lat]) => this.frame.toLocal(lat, lon, this.frame.origin.h)));
    this.hiddenRings = [...this.hiddenRings, ...rings];
    this.hidden = [...this.hidden, ...local];
    // The tiles loaded from now on are cut by `footprints`: without the new rings in it, a cut or a
    // portal would hide only what was loaded before it arrived.
    this.footprints.setRings(this.hidden);
    const v = new Vector3();
    for (const { scene } of this.models.values()) {
      scene.updateMatrixWorld(true);
      scene.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        const geometry = o.geometry as BufferGeometry;
        const pos = geometry.getAttribute("position");
        const lx = new Float32Array(pos.count);
        const lz = new Float32Array(pos.count);
        // Attached to the group, world matrices are in the local frame already.
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
          lx[i] = v.x;
          lz[i] = v.z;
        }
        const cut = this.collapseInside(geometry, lx, lz, local);
        if (cut > 0) this.noteReshaped(scene);
      });
    }
  }

  /**
   * Collapse the triangles whose centre (lx, lz per vertex) lies inside one of `rings`; returns how many.
   * Why not
   * BuildingFootprints here too: this runs once per batch of new rings over the models already
   * loaded, from their positions and world matrices (no ECEF copy is kept), not once per tile.
   */
  private collapseInside(
    geometry: BufferGeometry,
    lx: Float32Array,
    lz: Float32Array,
    rings: Vector3[][],
  ): number {
    if (rings.length === 0) return 0;
    const boxes = rings.map((ring) => {
      const xs = ring.map((p) => p.x);
      const zs = ring.map((p) => p.z);
      return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    });
    const inside = (x: number, z: number) =>
      rings.some((ring, k) => {
        const [x0, x1, z0, z1] = boxes[k];
        if (x < x0 || x > x1 || z < z0 || z > z1) return false;
        let isIn = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const a = ring[i];
          const b = ring[j];
          if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) isIn = !isIn;
        }
        return isIn;
      });
    const index = geometry.getIndex();
    const tris = index ? index.count / 3 : lx.length / 3;
    let cut = 0;
    for (let t = 0; t < tris; t++) {
      const [a, b, c] = index
        ? [index.getX(t * 3), index.getX(t * 3 + 1), index.getX(t * 3 + 2)]
        : [t * 3, t * 3 + 1, t * 3 + 2];
      if (!inside((lx[a] + lx[b] + lx[c]) / 3, (lz[a] + lz[b] + lz[c]) / 3)) continue;
      cut++;
      if (index) {
        index.setX(t * 3 + 1, a);
        index.setX(t * 3 + 2, a);
      } else {
        const pos = geometry.getAttribute("position");
        pos.setXYZ(b, pos.getX(a), pos.getY(a), pos.getZ(a));
        pos.setXYZ(c, pos.getX(a), pos.getY(a), pos.getZ(a));
      }
    }
    if (cut && index) index.needsUpdate = true;
    else if (cut) geometry.getAttribute("position").needsUpdate = true;
    return cut;
  }

  setFrame(frame: LocalFrame): void {
    const matrix = frame.transformFrom(this.frame);
    const rotation = frame.rotationFrom(this.frame);
    this.frame = frame;
    this.deckIndex = null;
    const hasFootprints = this.hiddenRings.length > 0 || this.walledRings.length > 0;
    if (hasFootprints) this.hideFootprints(this.hiddenRings, this.walledRings);
    this.applyFrame();
    if (this.far) this.applyFrameTo(this.far);
    setFacadeOrigin(frame);
    for (const model of this.models.values()) {
      model.sphere = null;
      if (!model.collider) continue;
      reanchorCollider(model.collider, matrix, rotation);
    }
  }

  /** Whether a collider is a building's (a tile's, or a landmark's footprint walls). */
  isCollider(handle: number): boolean {
    if (this.footprintCollider?.handle === handle) return true;
    return this.tileHandles.has(handle);
  }

  /** The tiles' colliders' handles. Why kept: a ray asks for every collider in its way, and there are hundreds of tiles. */
  private readonly tileHandles = new Set<number>();

  /**
   * The tiles' colliders standing now (not the landmarks' footprint walls, which are walls without
   * a roof): the sign clash check's building probe (src/world/signClash/probes.ts) counts its rays'
   * crossings with each of them.
   */
  tileColliders(): RAPIER.Collider[] {
    const out: RAPIER.Collider[] = [];
    for (const model of this.models.values()) if (model.collider) out.push(model.collider);
    return out;
  }

  /** Synchronously build every collider near a point (used before spawning the car). */
  buildCollidersNear(point: Vector3): number {
    let count = 0;
    for (const model of this.models.values()) {
      model.sphere ??= this.computeSphere(model.scene);
      const distance = model.sphere.center.distanceTo(point) - model.sphere.radius;
      if (!model.visible || distance > BUILDING_COLLIDER_RADIUS || model.collider) continue;
      this.createCollider(model);
      count++;
    }
    return count;
  }

  /** How often a loaded tile's buildings changed shape since (a deck or a landmark's ring came later). */
  private readonly reshaped = new WeakMap<Object3D, number>();

  private noteReshaped(scene: Object3D): void {
    this.reshaped.set(scene, (this.reshaped.get(scene) ?? 0) + 1);
  }

  /**
   * The near tiles loaded whose bounds come within `reach` of `point`, shown or not (a turn of the head
   * must not take the roofs' things away), the nearest first, each with a number that changes when the tile's buildings do.
   */
  roofTilesNear(point: Vector3, reach: number): Map<Object3D, number> {
    const near: Array<{ scene: Object3D; d: number }> = [];
    for (const model of this.models.values()) {
      model.sphere ??= this.computeSphere(model.scene);
      const d = model.sphere.center.distanceTo(point) - model.sphere.radius;
      if (d <= reach) near.push({ scene: model.scene, d });
    }
    near.sort((a, b) => a.d - b.d);
    return new Map(near.map(({ scene }) => [scene, this.reshaped.get(scene) ?? 0]));
  }

  /**
   * The roofs of a near tile as they are drawn now, so after its buildings were cut under the decks and
   * the landmarks, in the local frame, with each building's record. Read here and not in the façade
   * worker: that sees the tile before the cuts, and would read the whole town's roofs (up to 4 km) for
   * the few hundred metres they are drawn in. `isUsageWanted` (USAGES index) leaves out the houses, most of
   * a suburb's tile, before their triangles are looked at. A generator: the caller spreads it over the frames.
   */
  *roofsOf(
    scene: Object3D,
    isUsageWanted: (usage: number) => boolean,
  ): Generator<void, Array<{ shape: RoofShape; seed: number; facts: BuildingFacts }>> {
    const found: Array<{ shape: RoofShape; seed: number; facts: BuildingFacts }> = [];
    const meshes: Mesh[] = [];
    scene.traverse((o) => {
      if (o instanceof Mesh) meshes.push(o);
    });
    for (const mesh of meshes) {
      const records = this.preparation?.recordsOf(mesh) ?? null;
      const geometry = mesh.geometry as BufferGeometry;
      const ids = geometry.getAttribute("_batchid") ?? geometry.getAttribute("_feature_id_0");
      // Without a gml:id a building could not get the same things on every load: it gets none.
      const isAnonymous = !records || !ids;
      if (isAnonymous) continue;
      const position = geometry.getAttribute("position");
      scene.updateMatrixWorld(true);
      // In doubles, vertex × matrix: the ECEF copies are Float32 (0.5 m steps at 6,370 km).
      const m = this.localMatrix(mesh, new Matrix4()).elements;
      const at = (i: number, into: Float64Array) => {
        const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
        for (let k = 0; k < 3; k++) into[k] = m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
      };
      const idAt = (i: number) => Math.round(ids.getX(i));
      const tiers = tierState(geometry);
      const triangles = geometry.getIndex()?.array;
      const index = tiers ? triangles?.subarray(0, tiers.indices) : triangles;
      const shapes = yield* roofShapeSteps(
        { count: tiers?.vertices ?? position.count, at, idAt, index: index ?? null },
        (id) => (records.seed[id] ?? 0) !== 0 && isUsageWanted(records.usage[id]),
      );
      // The height PLATEAU gives: the feet rule's skirt (buildingFeet.ts) is not the building's.
      const feet = this.preparation?.feetOf(mesh) ?? null;
      for (const shape of shapes) {
        const { id } = shape;
        const canopy = canopyHeight(geometry, id);
        if (canopy) shape.canopyHeight = canopy;
        const measuredHeight = tiers?.heights.get(id);
        if (measuredHeight) shape.measuredHeight = measuredHeight;
        const drop = feet && id < feet.length ? feet[id] : 0;
        const tallM = shape.y - shape.base - drop;
        const facts = {
          usage: records.usage[id],
          zone: records.zone[id],
          storeys: records.storeys[id],
          tallM,
        };
        found.push({ shape, seed: records.seed[id], facts });
      }
    }
    return found;
  }

  /** How many of the decks' cut points are known: what stands on the roofs is judged again when it grows. */
  get deckCutCount(): number {
    return this.deckCuts.length;
  }

  /**
   * The decks over or beside (x, z): the soffit and the road's height of every cut point within `reach`
   * (local y). The points lie 2 m apart along a deck and up to ~4 m across it (deckCuts.ts).
   */
  decksNear(x: number, z: number, reach: number): LocalCutPoint[] {
    if (this.deckCuts.length === 0) return [];
    return cutPointsWithin(this.deckIndexNow(), x, z, reach);
  }

  /** 0 = day, 1 = night: how much the lit windows show against the daylight. */
  setNightFactor(f: number): void {
    facadeUniforms.uNight.value = f;
  }

  /**
   * Per frame: the game time (which windows are lit: offices empty out after the evening, homes
   * after midnight, shops at closing time) and how wet the walls are (0–1, Environment.wetness).
   */
  setFacadeClock(gameTime: Date, wetness: number): void {
    updateFacadeClock(gameTime, wetness, performance.now() / 1000);
  }

  /** Why not setResolutionFromRenderer: it is typed for WebGLRenderer, and reads only the size. */
  private setResolution(tiles: TilesRenderer): void {
    const size = this.renderer.getSize(new Vector2());
    tiles.setResolution(this.camera, size.x, size.y);
  }

  onResize(): void {
    this.setResolution(this.tiles);
    if (this.far) this.setResolution(this.far);
  }

  /** `ahead`: the point the car is heading for (local), or null (at rest, held for its street). */
  update(player: Vector3, now: number, ahead: Vector3 | null = null): void {
    this.camera.updateMatrixWorld();
    // Regions live in the tileset's (ECEF) frame.
    const centerEcef = player.clone().applyMatrix4(this.frame.localToEcef);
    this.feetCentre.copy(player);
    this.stepFeet(now);
    this.maskRegion.sphere.set(centerEcef, LOAD_RADIUS);
    this.detailRegion.sphere.set(centerEcef, DETAIL_RADIUS);
    const aheadEcef = ahead ? ahead.clone().applyMatrix4(this.frame.localToEcef) : centerEcef;
    this.aheadRegion.sphere.set(aheadEcef, ahead ? TOWN_AHEAD_RADIUS_M : 0);
    this.farRegion.sphere.set(centerEcef, QUALITY.farBuildingRadius);
    this.nearbyMarks.sphere.center.copy(centerEcef);
    // The queue is the library's module-wide one: the far skyline is paced with the town.
    const isPaced = now < this.paceUntil;
    this.tiles.parseQueue.maxJobs = isPaced ? 1 : this.parseJobs;
    this.tiles.update();
    this.nearLoad = stepLoad(this.nearLoad, loadCounts(this.tiles, this.nearFinished), now);
    this.preparation?.flush(this.nearLoad.progress === 1, now);
    this.stepNearby(now);
    // After the town (they share the network): the skyline is for the distance.
    const isTownLoaded = this.loadedCount > 0 && this.loadProgress() >= 0.999;
    const isLate = now - this.createdAt > FAR_START_MS;
    if (!this.far && (isTownLoaded || isLate)) {
      this.far = this.createFarTiles();
      this.farLoad = startLoad(now);
    }
    this.far?.update();
    if (this.far) this.farLoad = stepLoad(this.farLoad, loadCounts(this.far, this.farFinished), now);
    this.prepareFarTiles();
    this.releaseUnshown(now);
    const isColliderTick = now - this.lastColliderTick > 100;
    if (!isColliderTick) return;
    this.lastColliderTick = now;

    // A tile gets its collider once it has been shown near the player and keeps it until it is far
    // or unloaded. Why not follow visibility: tiles leave the frustum when the driver looks aside
    // and a parent hides while its children take over, and either dropped the walls for a moment
    // (one rebuild per tick) — long enough to drive through. Overlapping parent/child walls are fine.
    const wanted: Array<{ model: Model; distance: number }> = [];
    for (const model of this.models.values()) {
      model.sphere ??= this.computeSphere(model.scene);
      const distance = model.sphere.center.distanceTo(player) - model.sphere.radius;
      const isFar = distance > BUILDING_COLLIDER_RADIUS + COLLIDER_HYSTERESIS;
      if (isFar && model.collider) this.removeCollider(model);
      const isWanted = !model.collider && model.visible && distance < BUILDING_COLLIDER_RADIUS;
      if (isWanted) wanted.push({ model, distance });
    }
    // Closest first, within a few milliseconds a tick so building them never stalls a frame.
    wanted.sort((a, b) => a.distance - b.distance);
    const start = performance.now();
    for (const { model } of wanted) {
      this.createCollider(model);
      if (performance.now() - start > COLLIDER_BUDGET_MS) break;
    }
  }

  /**
   * 0..1 progress of the town's current load (src/world/loadProgress.ts): 1 only once nothing has
   * been queued, downloading or parsing for LOAD_HOLD_MS. Drives when the far skyline starts and
   * debug.settled(). The library's own loadProgress is not read anywhere (it reads 1
   * while tile bodies are still downloading).
   */
  loadProgress(): number {
    return this.nearLoad.progress;
  }

  /**
   * 0..1 progress of the town round the load's centre (src/world/nearbyLoad.ts): of the near
   * town's loading tiles, only those reaching NEARBY_RADIUS_M, and not before the root tileset is
   * in. Drives the loading screen and the warp's landing; what is beyond streams in while driving.
   */
  nearbyLoadProgress(): number {
    return this.nearbyLoad.progress;
  }

  /**
   * Steps nearbyLoad from the renderer's loading tiles (`loadingTiles`: added when a tile is
   * queued for download, removed once it is loaded, has failed or is dropped; a tile refused by a
   * full cache is not in it, as stats.queued does not count it) and the nearby marks.
   */
  private stepNearby(now: number): void {
    const loading = (this.tiles as unknown as { loadingTiles: Set<object> }).loadingTiles;
    const nearby = nearbyLoading(loading, (tile) => this.nearbyMarks.distanceOf(tile) !== undefined);
    this.nearbyFinished += countLeft(this.nearbyLoadingTiles, nearby);
    this.nearbyLoadingTiles = nearby;
    const isRootLoaded = this.tiles.root !== null;
    const counts = { remaining: nearby.size, finished: this.nearbyFinished, isRootLoaded };
    this.nearbyLoad = stepNearby(this.nearbyLoad, counts, now);
  }

  /** 0..1 progress of the far skyline's current load, counted the same way (1 before it is made: nothing to wait for). */
  farLoadProgress(): number {
    return this.far ? this.farLoad.progress : 1;
  }

  private createTiles(): void {
    const tiles = new TilesRenderer(PLATEAU_TILESET);
    countFinished(tiles, this.nearFinished);
    const lru = giveOwnLru(tiles);
    // Why not the façade and the material in load-model as before: the renderer dispatches it
    // synchronously right before the tile can be shown, so every vertex's ECEF transform and the
    // façade attribute of a new district ran on the render thread (now in a worker), and a tile whose
    // façade shaders no other tile held built them in its first frame (11–27 ms for the 8 buildings
    // of scripts/qa/building-shader-parity.html). In play that was not seen (0 in the night-rain warps
    // before this change too): BuildingGpuUnloadPlugin keeps hidden tiles' façades, and the loading
    // screen's precompile likely builds the first ones.
    const params = new URLSearchParams(globalThis.location?.search);
    const posts = !QUALITY.isMobile && params.get("relief") !== "off" && params.get("rooftops") !== "off";
    const preparation = new BuildingFacadePlugin(
      undefined,
      (model, tile, signal) => this.shaderWork.run(() => this.prepareTile(model, tile, signal)),
      this.nearGround(),
      {
        survey: this.feetSurveyOn,
        isOnIsland: this.isOnIsland,
        hasSupports: () => posts && GRAPHICS.settings.rooftops === "full",
        tiers: QUALITY.isMobile ? undefined : new BuildingTiers(),
      },
    );
    this.preparation = preparation;
    tiles.registerPlugin(new GLTFExtensionsPlugin({ rtc: true, dracoLoader: this.draco }));
    tiles.registerPlugin(preparation);
    tiles.registerPlugin(new BuildingGpuUnloadPlugin());
    const regions = new LoadRegionPlugin();
    regions.addRegion(this.maskRegion);
    regions.addRegion(this.detailRegion);
    regions.addRegion(this.aheadRegion);
    regions.addRegion(this.nearbyMarks);
    tiles.registerPlugin(regions);
    // The library's module-wide queues, shared with the far skyline (its tiles are never marked
    // nearby, so they only go behind): createTiles runs once, so they are wrapped once.
    const queues = [tiles.downloadQueue, tiles.parseQueue] as unknown as Array<{
      priorityCallback: QueueOrder | null;
    }>;
    for (const queue of queues)
      queue.priorityCallback = nearbyFirstOrder(
        queue.priorityCallback,
        (tile) => this.nearbyMarks.distanceOf(tile) !== undefined,
        () => this.nearbyFirst,
      );
    this.parseJobs = tiles.parseQueue.maxJobs;
    tiles.errorTarget = QUALITY.isMobile ? 26 : 16;
    this.detailRegion.errorTarget = tiles.errorTarget;
    this.aheadRegion.errorTarget = tiles.errorTarget;
    // The item limits stay the library's (6,000 / 8,000): the bytes bound the town.
    lru.minBytesSize = QUALITY.buildingCacheBytes * 0.6;
    lru.maxBytesSize = QUALITY.buildingCacheBytes;
    tiles.setCamera(this.camera);
    this.setResolution(tiles);

    // The stand-ins first when the tileset arrives, ahead of every tile's preparation on shaderWork:
    // its tiles' models are still to download, parse and get their façade in the worker, so the first
    // tile finds its layout built and waits for none of it. Why not at construction: the scene's fog
    // (in the shader) is set by then only if the environment came first. Also not only in precompile: a load with シェーダーの事前作成 off never runs that.
    tiles.addEventListener("load-tileset", () => void this.shaderWork.run(() => this.prepareFacades()));
    tiles.addEventListener("load-model", ({ scene, tile }) => {
      // Here, not in the preparation: the loader records `engineData.metadata` after it.
      dropLoadRecords(scene, tile);
      this.loadedCount++;
      // Not yet attached to the group: world matrices are in the tileset's ECEF frame here (the deck
      // cut reads them). The vertices' ECEF copy and the façade attribute were computed off this
      // thread, and the shadows and the material set, before the tile finished loading
      // (BuildingFacadePlugin.processTileModel, prepareTile); attach() puts the façade back on here,
      // after the renderer counted the tile's bytes.
      // Why not cut there too: cutAboveDecks and addHiddenRings reach the tiles in `models` only, so
      // a tile cut there and still compiling would miss the decks or rings that came meanwhile. The
      // cuts move vertices; they do not change the layout the shaders were built for.
      scene.updateMatrixWorld(true);
      const signs: SignWalls[] = [];
      scene.traverse((o) => {
        if (!(o instanceof Mesh)) return;
        const geometry = o.geometry as BufferGeometry;
        const walls = preparation.signWalls(o);
        if (walls) signs.push(walls);
        const ecef = preparation.attach(o);
        if (this.hidden.length) this.cutFootprints(geometry, ecef);
        if (this.deckCuts.length) {
          const toLocal = this.frame.ecefToLocal.clone().multiply(o.matrixWorld);
          const cut = this.cutMesh(geometry, toLocal, this.deckIndexNow());
          if (cut > 0)
            log("buildings_cut_above_deck", {
              reason: "loaded",
              features: cut,
              meshes: 1,
              points: this.deckCuts.length,
            });
        }
      });
      this.models.set(scene, { scene, visible: false, sphere: null, collider: null });
      if (signs.length > 0) {
        this.signTiles.set(scene, signs);
        this.signTilesVersion++;
      }
      this.unshown.set(scene, { tile, at: performance.now() });
    });
    tiles.addEventListener("dispose-model", ({ scene }) => {
      const model = this.models.get(scene);
      if (model) this.removeCollider(model);
      this.models.delete(scene);
      preparation.forgetFeet(scene);
      if (this.signTiles.delete(scene)) this.signTilesVersion++;
      this.unshown.delete(scene);
      // Each mesh has a façade material of its own (facadeMaterial() makes one a call), so disposing
      // it is safe and lets go of its render objects already; retireObject tells the rest of the
      // tile's objects too, as every other place that drops objects does (M1). This is the only place
      // they go: BuildingGpuUnloadPlugin keeps them while the tile is hidden but still cached. The
      // renderer disposes them once more right after (they replaced the tile's own in prepareTile,
      // before it listed what to dispose): a second dispose finds no render object left and does nothing.
      scene.traverse((o) => {
        if (o instanceof Mesh) (o.material as Material).dispose();
      });
      retireObject(scene);
    });
    tiles.addEventListener("tile-visibility-change", ({ scene, visible }) => {
      const model = this.models.get(scene);
      if (model) model.visible = visible;
      // Shown once: from here the unload plugin follows it (it takes it off the GPU when hidden).
      if (visible) this.unshown.delete(scene);
    });

    this.tiles = tiles;
    this.scene.add(tiles.group);
    this.applyFrame();
  }

  private applyFrame(): void {
    this.applyFrameTo(this.tiles);
  }

  private applyFrameTo(tiles: TilesRenderer): void {
    const group = tiles.group;
    group.matrixAutoUpdate = false;
    group.matrix.copy(this.frame.ecefToLocal);
    group.updateMatrixWorld(true);
  }

  /** The far skyline's tiles renderer (see `far`). */
  private createFarTiles(): TilesRenderer {
    const tiles = createFarTiles(
      PLATEAU_TILESET,
      this.farRegion,
      this.draco,
      QUALITY.farBuildingMinError,
      QUALITY.farBuildingErrorTarget,
    );
    countFinished(tiles, this.farFinished);
    tiles.setCamera(this.camera);
    this.setResolution(tiles);
    tiles.addEventListener("load-model", ({ scene, tile }) => {
      // The district rules' records first, then the b3dm tables they are read from go: before the
      // preparation waits for a frame, the load records are dropped at once (a 3D Tiles 1.1 mesh's
      // property table stays on its userData, as it did before the records were read).
      scene.traverse((o) => {
        const isMesh = o instanceof Mesh;
        if (!isMesh) return;
        const { records } = readBuildingRecords(scene, o);
        if (records) this.farRecords.set(o, records);
      });
      dropLoadRecords(scene, tile);
      this.farLoadedCount++;
      // Prepared later, within a frame budget: several tiles can land in one frame.
      scene.visible = false;
      this.farPending.push(scene);
      this.farScenes.add(scene);
    });
    tiles.addEventListener("dispose-model", ({ scene }) => {
      const at = this.farPending.indexOf(scene);
      if (at >= 0) this.farPending.splice(at, 1);
      this.farScenes.delete(scene);
      // The far tiles share one material (farFacadeMaterial) and the library disposes only the
      // geometry, which does not let go of render objects: without this a dropped far tile stayed
      // held by the renderer. Why not dispose the material: every far tile still shown uses it.
      retireObject(scene);
    });
    this.scene.add(tiles.group);
    this.applyFrameTo(tiles);
    void this.compileFar();
    return tiles;
  }

  /**
   * Build the far façade's pipeline off the frame, on a stand-in mesh with its attributes: drawn
   * for the first time inside a frame, the node material's build and the pipeline stalled it.
   */
  private async compileFar(): Promise<void> {
    try {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
      geometry.setAttribute("normal", new BufferAttribute(new Float32Array(9), 3));
      geometry.setAttribute("facade", new BufferAttribute(new Float32Array(6), 2));
      const stand = new Mesh(geometry, farFacadeMaterial());
      await this.renderer.compileAsync?.(stand, this.camera, this.scene);
      geometry.dispose();
    } catch {
      // Built on first use instead.
    } finally {
      this.isFarCompiled = true;
    }
  }

  /** Prepare waiting far tiles until FAR_PREPARE_BUDGET_MS is spent (at least one a frame). */
  private prepareFarTiles(): void {
    if (!this.isFarCompiled) return;
    const start = performance.now();
    const host: FarTileHost = {
      cut: (geometry, ecef) => {
        if (this.hidden.length) this.cutFootprints(geometry, ecef);
      },
      // The far skyline draws a building the near town has not loaded yet (an overhead view, the
      // town's edge): its roof over a deck must come down as the near copy's does (P2.7-5: a roof
      // over 24402611:26 at 6.8 m above the road, which the gantry 110-B stood through).
      toEcef: (o, into) => into.multiplyMatrices(this.frame.localToEcef, this.localMatrix(o, new Matrix4())),
      records: (o) => {
        const records = this.farRecords.get(o) ?? null;
        this.farRecords.delete(o);
        return records;
      },
      cutDecks: (geometry, o) => {
        const hasNoDecks = this.deckCuts.length === 0;
        if (hasNoDecks) return;
        this.cutMesh(geometry, this.localMatrix(o, new Matrix4()), this.deckIndexNow());
      },
    };
    while (this.farPending.length > 0) {
      const scene = this.farPending.shift() as Object3D;
      prepareFarTile(scene, host);
      scene.visible = true;
      if (performance.now() - start > FAR_PREPARE_BUDGET_MS) break;
    }
  }

  /** Far tiles waiting to be prepared (for tests and the console). */
  get farPendingCount(): number {
    return this.farPending.length;
  }

  /**
   * A near tile before the loader shows it (BuildingFacadePlugin, its façade attribute already on):
   * shadows and the façade material, then their shaders built off the frame, in the real scene with
   * the real camera. A failed build leaves the tile to its first draw, as before.
   */
  private async prepareTile(model: Object3D, tile: Tile, signal: AbortSignal): Promise<void> {
    const isDropped = signal.aborted;
    if (isDropped) return;
    let meshes = 0;
    model.traverse((o) => {
      const isMesh = o instanceof Mesh;
      if (!isMesh) return;
      meshes++;
      // Building shadows double the draw calls; phones skip them (the car still casts one).
      o.castShadow = !QUALITY.isMobile;
      o.receiveShadow = true;
      o.material = this.adaptMaterial(o.material as Material);
    });
    // The stand-ins first (already built unless 夜の窓 changed or a build failed): a tile of a
    // surveyed layout then finds its façade held, even when no other tile of it is cached any more.
    await this.prepareFacades();
    // Rebuilding the stand-ins can take frames; a tile dropped meanwhile needs no compile of its own.
    const isDroppedWhileWaiting = signal.aborted;
    if (isDroppedWhileWaiting) return;
    const key = tile.content?.uri ?? "building";
    const start = performance.now();
    try {
      await prepareBuildingShaders(model, this.camera, this.scene, this.renderer);
      const durationMs = performance.now() - start;
      const isBuilt = durationMs >= SHADER_LOG_MIN_MS;
      if (isBuilt) log("building_shader_prepared", { key, meshes, durationMs });
    } catch (error) {
      warn("building_shader_failed", { key, error: String(error) });
    }
  }

  /**
   * Takes a prepared near tile not shown UNSHOWN_GPU_MS after it loaded off the GPU, as the unload
   * plugin takes off a tile shown and hidden again (its own unloadTileFromGPU: BuildingGpuUnloadPlugin
   * lets go of the vertex buffers and keeps the façade materials, so the shaders built in the
   * preparation stay). Why not leave it to the unload plugin: that follows only the tiles once shown,
   * and the preparation's compile puts every loaded tile's vertices on the GPU, so the town loaded out
   * of view stayed there (芝公園, 60 s: 97 tiles never shown, 79.9 → 146.9 MB of vertex data). Shown
   * later, such a tile's vertices are uploaded at its first draw, as a tile never drawn always was.
   * `now` is update's clock (the frame's stamp).
   */
  private releaseUnshown(now: number): void {
    for (const [scene, { tile, at }] of this.unshown) {
      const isRecent = now - at < UNSHOWN_GPU_MS;
      if (isRecent) continue;
      this.unshown.delete(scene);
      const isVisible = this.tiles.visibleTiles.has(tile);
      if (isVisible) continue;
      const tiles = this.tiles as unknown as {
        invokeOnePlugin(
          call: (plugin: { unloadTileFromGPU?(s: Object3D, t: Tile): unknown }) => unknown,
        ): unknown;
      };
      tiles.invokeOnePlugin((plugin) => plugin.unloadTileFromGPU?.(scene, tile));
    }
  }

  private adaptMaterial(material: Material): Material {
    // LOD1 ships plain grey materials; replace them with the procedural façade so windows,
    // block colours and night lighting appear without any texture download.
    material.dispose();
    return facadeMaterial();
  }

  /**
   * A tile's mesh-to-local (game frame) matrix, whether or not the renderer has it under the group
   * right now. A hidden tile hangs nowhere, and its world matrix is then the tileset's ECEF: a
   * sphere taken from that lay ~6,370 km off and was cached, so the tile never got its walls (the
   * car drove through the buildings beside it); a collider rebuilt from it on re-anchoring as well.
   */
  private localMatrix(o: Object3D, into: Matrix4): Matrix4 {
    let up: Object3D | null = o;
    const groups = [this.tiles.group, this.far?.group];
    while (up && !groups.includes(up as typeof this.tiles.group)) up = up.parent;
    const isUnderGroup = up !== null;
    return isUnderGroup
      ? into.copy(o.matrixWorld)
      : into.multiplyMatrices(this.frame.ecefToLocal, o.matrixWorld);
  }

  private computeSphere(scene: Object3D): Sphere {
    scene.updateMatrixWorld(true);
    const box = new Box3();
    const part = new Box3();
    const m = new Matrix4();
    scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      if (!o.geometry.boundingBox) return;
      box.union(part.copy(o.geometry.boundingBox).applyMatrix4(this.localMatrix(o, m)));
    });
    return box.getBoundingSphere(new Sphere());
  }

  private createCollider(model: Model): void {
    const vertices: number[] = [];
    const indices: number[] = [];
    const v = new Vector3();
    const m = new Matrix4();
    model.scene.updateMatrixWorld(true);
    model.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const pos = o.geometry.getAttribute("position") as BufferAttribute | undefined;
      if (!pos) return;
      const base = vertices.length / 3;
      const toLocal = this.localMatrix(o, m);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(toLocal);
        vertices.push(v.x, v.y, v.z);
      }
      const index = o.geometry.getIndex();
      if (index) {
        for (let i = 0; i < index.count; i++) indices.push(base + index.getX(i));
      } else {
        for (let i = 0; i < pos.count; i++) indices.push(base + i);
      }
    });
    if (indices.length < 3) return;
    const desc = RAPIER.ColliderDesc.trimesh(
      new Float32Array(vertices),
      new Uint32Array(indices),
    ).setFriction(0.6);
    // Members of BUILDINGS: Vehicle.overlapsBuilding asks for them alone.
    model.collider = this.world.createCollider(desc.setCollisionGroups(BUILDING_GROUPS));
    this.tileHandles.add(model.collider.handle);
    model.sphere ??= this.computeSphere(model.scene);
    this.onWalls(model.sphere.center, model.sphere.radius);
  }

  private removeCollider(model: Model): void {
    if (!model.collider) return;
    this.tileHandles.delete(model.collider.handle);
    this.world.removeCollider(model.collider, false);
    model.collider = null;
  }

  private readonly wallFacades = new WeakMap<RAPIER.Collider, WallFacades>();

  /**
   * The façade of the building whose wall stands at (x, z): the `facade` attribute's x (facadeData.ts
   * unpackFacade), among the walls of collider `handle`. Null for a landmark's walls or a collider
   * dropped meanwhile; "reading" while the tile's walls are being read (asked again, it goes on `ms`).
   */
  facadeAt(handle: number, x: number, z: number, ms = 0.5): number | null | "reading" {
    for (const model of this.models.values()) {
      const { collider } = model;
      if (collider?.handle !== handle) continue;
      let walls = this.wallFacades.get(collider);
      if (!walls) {
        walls = this.readWallFacades(model.scene, collider);
        this.wallFacades.set(collider, walls);
      }
      if (!walls.readOn(ms)) return "reading";
      // The collider keeps the points it was built with and moves as a whole (reanchorCollider).
      const { x: px, y: py, z: pz } = collider.translation();
      const { x: qx, y: qy, z: qz, w: qw } = collider.rotation();
      const p = new Vector3(x - px, -py, z - pz).applyQuaternion(new Quaternion(qx, qy, qz, qw).conjugate());
      return walls.at(p.x, p.z);
    }
    return null;
  }

  /** The collider's triangles with the façades of the meshes it was built from, in createCollider's order. */
  private readWallFacades(scene: Object3D, collider: RAPIER.Collider): WallFacades {
    const facades: number[] = [];
    scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const geometry = o.geometry as BufferGeometry;
      const position = geometry.getAttribute("position");
      if (!position) return;
      const facade = geometry.getAttribute("facade");
      for (let i = 0; i < position.count; i++) facades.push(facade ? facade.getX(i) : Number.NaN);
    });
    return new WallFacades(collider.vertices(), collider.indices() ?? [], (vertex) => {
      const value = facades[vertex];
      return Number.isNaN(value) || value === undefined ? null : value;
    });
  }

  /** Called when a tile's walls can be hit from now on: its bounds in plan (kerbside.ts judges its places there again). */
  onWalls: (centre: Vector3, radius: number) => void = () => undefined;
}
