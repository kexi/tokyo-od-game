import RAPIER from "@dimforge/rapier3d-compat";
import {
  AdditiveBlending,
  BufferGeometry,
  type Camera,
  Color,
  DataTexture,
  InstancedMesh,
  LinearFilter,
  type Material,
  Matrix4,
  mergeGeometries,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
  Quaternion,
  type Scene,
  SRGBColorSpace,
  Vector3,
  type WebGPURenderer,
} from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import { GRAPHICS } from "../device";
import { lowCarTemplate } from "../game/carModel";
import { CAR_DIRT, dirtyPaint } from "../game/carPaint";
import { texturedParts } from "./modelParts";
import { type StreetWear, weathered } from "./streetWear";
import type { FrameWork } from "../game/frameWork";
import type { GraphicsSettings } from "../graphics";
import { log, warn } from "../log";
import { BUILDING_GROUPS, PROP_GROUPS } from "../physics/groups";
import { reanchorCollider } from "../physics/reanchor";
import { sharedDraco } from "../render/draco";
import { retireObject } from "../render/retire";
import { USES } from "./districtRules";
import { unpackFacade } from "./facadeData";
import { FENCE, FLATS_FROM, FRONTAGE_REACH, PARKED_APART, TAXI_STAND } from "./kerbsideAssumptions";
import {
  distanceTo,
  fitFence,
  fitFrontage,
  fitKerb,
  fitMirror,
  fitRack,
  fitStation,
  fitStore,
  heightOf,
  HUNG,
  meets,
  MIRROR_MIDDLE,
  pavementWalk,
  planKerbsideSteps,
  sizeOf,
  specOf,
  type FenceSlot,
  type Fit,
  type FrontageSlot,
  type KerbItem,
  type KerbKind,
  type KerbSlot,
  type KerbWorld,
  type KerbsideInput,
  type KerbsidePlan,
  type MirrorSlot,
  type RackSlot,
  type StationSlot,
  type StoreSlot,
  type Wall,
} from "./kerbsidePlan";
import { KERBSIDE_SPEC } from "./kerbsideSpec";
import { kerbsideDetail } from "./kerbsideDetail";
import { RoadMirrors } from "./roadMirrors";
import { partClass, type ClashPart } from "./signClash/rules";

/** What does not stand on the ground by itself (the clash rules judge what stands). */
const NOT_STANDING: ReadonlySet<KerbKind> = new Set([...HUNG, "mirrorFace"]);
import { leftOf, type RoadGraph } from "./roads";
import { TREE_PIT } from "./streetTreeSpec";

/**
 * The kerbside's everyday things: vending machines (their windows lit at night), rows of bicycles on
 * their stands, and parked cars beside the 16 with a body of traffic-ai.ts; the pots, 室外機 and ゴミ集積所
 * of homes, the のぼり, 立て看板 and postboxes of shops, their 日よけ, shutters and goods, the fences and the
 * roadworks of wide roads, the racks, the タクシーのりば and the 周辺案内図 round the stations, and the カーブミラー of
 * narrow junctions. kerbsidePlan.ts decides where;
 * here the places near the camera are judged a few a frame as the buildings and the pavements come in,
 * and what stands there is drawn as a handful of InstancedMeshes (knowledge/kerbside.md).
 *
 * Why judged near the camera and not with the plan: what stands at a place depends on the wall behind
 * it, and the walls are known only where the buildings have colliders, ~260 m round the car.
 */

export type KerbsideQuality = GraphicsSettings["kerbside"];

/** Places are judged within this of the camera (m): inside the buildings' colliders (config.ts, 260 m). */
const JUDGE_RADIUS = 230;
/** Main-thread time a frame for judging (ms). */
const JUDGE_MS = 1.2;
/** A place whose ground or walls are not read yet, or where a car stands, is asked again after this (ms). */
const RETRY_MS = 3000;
/** Things nearer than this cast shadows (m): the shadow map covers ±140 m round the car. */
const SHADOW_WITHIN = 60;
/** How far each kind is drawn (m). A bicycle's tubes are under a pixel past ~110 m. */
export const KERBSIDE_LOD: Record<Exclude<KerbsideQuality, "off">, Record<KerbKind, number>> = {
  full: {
    vending: 260,
    bin: 120,
    bike: 110,
    kei: 240,
    sedan: 240,
    pot: 90,
    planter: 90,
    aircon: 130,
    garbageNet: 90,
    garbageBox: 120,
    noboriA: 180,
    noboriB: 180,
    standBoard: 110,
    postbox: 160,
    awningRed: 160,
    awningGreen: 160,
    awningPlain: 160,
    shutter: 180,
    goodsFruit: 60,
    goodsWagon: 60,
    fence: 130,
    roadworks: 200,
    bikeRack: 80,
    taxiSign: 150,
    mapBoard: 120,
    mirrorPole: 200,
    mirrorFace: 200,
  },
  simple: {
    vending: 110,
    bin: 60,
    bike: 50,
    kei: 90,
    sedan: 90,
    pot: 35,
    planter: 35,
    aircon: 50,
    garbageNet: 35,
    garbageBox: 50,
    noboriA: 80,
    noboriB: 80,
    standBoard: 45,
    postbox: 70,
    awningRed: 80,
    awningGreen: 80,
    awningPlain: 80,
    shutter: 80,
    goodsFruit: 35,
    goodsWagon: 35,
    fence: 60,
    roadworks: 90,
    bikeRack: 40,
    taxiSign: 70,
    mapBoard: 60,
    mirrorPole: 110,
    mirrorFace: 110,
  },
};
/**
 * The kinds with a collider: what a car would stop against. A rack's is its bicycles' own. The pots, the folded net, the のぼり's
 * cloth and the board are left without: they stand off the road, and a car that leaves it goes over them.
 */
export const SOLID: ReadonlySet<KerbKind> = new Set([
  "vending",
  "bin",
  "bike",
  "kei",
  "sedan",
  "aircon",
  "garbageBox",
  "postbox",
  "goodsFruit",
  "goodsWagon",
  "fence",
  "roadworks",
  "taxiSign",
  "mapBoard",
  "mirrorPole",
]);
/**
 * The kinds drawn as one group whatever their distance, all casting shadows: few triangles and few of them, so a
 * second draw call for the far ones would cost more than their shadows.
 */
const ONE_GROUP: ReadonlySet<KerbKind> = new Set([
  "awningRed",
  "awningGreen",
  "awningPlain",
  "shutter",
  "fence",
  "roadworks",
  "bikeRack",
  "taxiSign",
  "mapBoard",
]);
/**
 * The kinds with a finer model for what stands this near the camera (m): bicycles stand in rows of hundreds before a
 * station, so only the few that fill the screen are drawn with every spoke.
 */
const CLOSE_WITHIN: Partial<Record<KerbKind, number>> = { bike: 16, kei: 28 };
/**
 * What the street has done to each of the glb's materials (streetWear.ts). The Tint* ones all show the same picture of
 * samples, so those with the same weather are drawn with one material.
 */
const IRON: StreetWear = { dirt: 1, rust: 0.8 };
const NO_IRON: StreetWear = { dirt: 1, rust: 0 };
const WEAR: Record<string, StreetWear> = {
  TintVending: IRON,
  TintBike: IRON,
  TintAircon: IRON,
  TintPot: NO_IRON,
  TintNet: NO_IRON,
  StreetParts: NO_IRON, // leaves, plastic and glass are among them: their rust is in the picture
  StreetsideSigns: NO_IRON,
};
/** The kinds that lean with the ground: what stands on wheels, and what is long. The rest stand level whatever it is. */
const LEANING: ReadonlySet<KerbKind> = new Set(["bike", "kei", "sedan", "fence", "roadworks"]);
/** Places further apart than this (m) have no things that meet: each reaches FRONTAGE_REACH back and half a row aside. */
const ROWS_MEET_WITHIN = 2 * (FRONTAGE_REACH.value + 3);
/** Least room between a tree's bark and something's box (m), where the tree's planting pit is no wider. */
const TRUNK_APART = 0.3;
/** How far over the ground the walls are looked at (m): where a machine's or a car's back meets them. */
const EYE_OF_WALL = 1.2;
/** A car this near something's place (m) keeps it from appearing there (it would appear round the car). */
const OCCUPIED_WITHIN = 5;

/** Body colours by kind: sober ones more often. No maker's livery: the machines are plain. */
const TINTS: Record<KerbKind, readonly number[]> = {
  vending: [0xe9edef, 0xe9edef, 0x1f5fa8, 0xb5342c, 0x2c3136, 0xd9dcd2, 0x2f7a58],
  bin: [0xffffff],
  bike: [0xb9bec2, 0x2a3f66, 0x1c1d1f, 0x6d1f28, 0xd9d2bf, 0x7fae9b, 0x2f5f8f, 0xe6e6e2],
  kei: [0xf0f0ee, 0xf0f0ee, 0xb7bcc0, 0x22262b, 0xd9c8a8, 0x86a7b8, 0x8a5a4c, 0xc9d0bb],
  sedan: [0xf2f2f2, 0xf2f2f2, 0x15171a, 0x8c939b, 0xb9bec4, 0x23345c, 0x7a2327, 0x3a3f4a],
  // 素焼き, white and black plastic, a glazed blue.
  pot: [0xa65a38, 0xa65a38, 0xe8e6df, 0x2b2c2e, 0x8a6e52, 0x3d5f7a],
  planter: [0xa65a38, 0xe8e6df, 0x2b2c2e, 0x5f6a4e, 0x8a6e52],
  aircon: [0xe6e3d8, 0xe6e3d8, 0xd4d2ca, 0xbfc2c2],
  // カラス除けネット: blue, green, yellow.
  garbageNet: [0x2f6fb5, 0x2f6fb5, 0x3c8a4c, 0xd6b52a],
  garbageBox: [0x3c7a4c, 0x2f6fb5, 0x6b7378],
  noboriA: [0xffffff],
  noboriB: [0xffffff],
  standBoard: [0xffffff],
  postbox: [0xffffff],
  awningRed: [0xffffff],
  awningGreen: [0xffffff],
  // Wine, navy, moss, ochre, brown, grey: one colour each.
  awningPlain: [0x7a2430, 0x2b3f63, 0x3f5a3c, 0xb98a3e, 0x5b4334, 0x6d7276],
  // Galvanised grey, cream, pale blue, pale green.
  shutter: [0xd6d6d2, 0xd6d6d2, 0xcfc7b2, 0xb3bfc4, 0xb8c2ae],
  goodsFruit: [0xffffff],
  goodsWagon: [0xffffff],
  fence: [0xffffff],
  roadworks: [0xffffff],
  bikeRack: [0xffffff],
  taxiSign: [0xffffff],
  mapBoard: [0xffffff],
  mirrorPole: [0xffffff],
  mirrorFace: [0xffffff],
};

export type KerbsideDeps = {
  /** Where something stands at (x, z): the ground, a kerb up on a pavement. */
  groundAt: (x: number, z: number) => number | null;
  /** frontOf: "reading" while the tile's walls are being read. */
  wall: (x: number, y: number, z: number, dx: number, dz: number, reach: number) => Wall | null | "reading";
  /** The bus stops' posts near the road network, the same array until they change; empty until they load. */
  busStops: () => ReadonlyArray<{ x: number; z: number }>;
  isPaving: (x: number, z: number) => boolean;
  /** KerbWorld.isRoad; changes only with the road network (rebuildAsync). */
  isRoad: (x: number, z: number) => boolean;
  /** KerbWorld.isOtherFront: the made-up chains' shop fronts (chainSpots.ts). */
  isOtherFront: (x: number, z: number, reach: number) => boolean;
  /** How many pavement pieces are laid: places are judged again when it changes. */
  pavingCount: () => number;
  isOpen: (x: number, z: number, g: number) => boolean;
  isCut: (x: number, z: number) => boolean;
  /** The 路上駐車 with a body, and the vehicles that may stand anywhere (the player's, the taxi). */
  parked: () => ReadonlyArray<{ x: number; z: number }>;
  vehicles: () => ReadonlyArray<{ x: number; z: number }>;
  /** The street trees' trunks within `reach` of (x, z). */
  trees: (x: number, z: number, reach: number) => ReadonlyArray<{ x: number; z: number; radius: number }>;
  /** 0 day … 1 night. */
  night: () => number;
  /** The models' scenes (the tests' stand-ins; the game loads the glb). */
  models?: () => Promise<{ kerbside: Object3D; lowCar: Object3D | null }>;
};

type Thing = Omit<KerbItem, "hang"> & {
  y: number;
  matrix: Matrix4;
  collider: RAPIER.Collider | null;
  /** The keys of the two cars a roadworks is taken for (carsFor): the same as long as it stands. */
  keys?: [object, object];
};
type Place = {
  key: string;
  frontage: FrontageSlot | null;
  kerb: KerbSlot | null;
  mirror: MirrorSlot | null;
  store: StoreSlot | null;
  fence: FenceSlot | null;
  rack: RackSlot | null;
  station: StationSlot | null;
  x: number;
  z: number;
  /** Not asked again before this (performance.now ms). */
  waitUntil: number;
  none: string | null;
  things: Thing[];
};

type Part = { geometry: BufferGeometry; material: Material; tinted: boolean };
type Kit = Record<KerbKind, Part[]> & {
  displays: [Part, Part];
  glow: Part;
  /** The finer models of CLOSE_WITHIN. */
  close: Partial<Record<KerbKind, Part[]>>;
};
type Slotted = { mesh: InstancedMesh; tinted: boolean };
/** The instanced parts of one distance group. */
type Group = Record<KerbKind, Slotted[]> & { displays: [Slotted, Slotted] };
const KINDS: readonly KerbKind[] = [
  "vending",
  "bin",
  "bike",
  "kei",
  "sedan",
  "pot",
  "planter",
  "aircon",
  "garbageNet",
  "garbageBox",
  "noboriA",
  "noboriB",
  "standBoard",
  "postbox",
  "awningRed",
  "awningGreen",
  "awningPlain",
  "shutter",
  "goodsFruit",
  "goodsWagon",
  "fence",
  "roadworks",
  "bikeRack",
  "taxiSign",
  "mapBoard",
  "mirrorPole",
  "mirrorFace",
];
/** Room for instances to begin with (roomFor grows it). */
const CAPACITY = 128;
const UNDERGROUND = new Matrix4().makeTranslation(0, -60, 0);

/** A soft round spot, white in the middle: the light a machine's window throws on the ground. */
export function spotTexture(): DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const r = Math.hypot((i + 0.5) / n - 0.5, (j + 0.5) / n - 0.5) * 2;
      const v = Math.round(255 * Math.max(0, 1 - r) ** 2);
      data.set([v, v, v, 255], (j * n + i) * 4);
    }
  const t = new DataTexture(data, n, n);
  t.colorSpace = SRGBColorSpace;
  // Filtered, as every other map is (a DataTexture is not by default).
  t.magFilter = LinearFilter;
  t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

async function loadModels(): Promise<{ kerbside: Object3D; lowCar: Object3D | null }> {
  const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
  const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/kerbside.glb`);
  return { kerbside: gltf.scene, lowCar: lowCarTemplate() };
}

export class Kerbside {
  /** Debug switch (window.__game.kerbside.enabled): off hides everything, colliders stay. */
  enabled = true;
  private kit: Kit | null = null;
  private hasFailed = false;
  private readonly loading: Promise<void>;
  private graph: RoadGraph | null = null;
  private plan: KerbsidePlan | null = null;
  private places = new Map<string, Place>();
  /** The places to judge, and those something stands at: most of the thousands are neither. */
  private readonly due = new Set<Place>();
  private readonly standing = new Set<Place>();
  /** The places left empty for a lower seed's things (judge): asked again when some near them go. */
  private readonly crowded = new Set<Place>();
  /** KerbWorld.pavementWalk by street and side, until the pavements or the network change. */
  private readonly walks = new Map<string, number | null>();
  private busStopsSeen: ReadonlyArray<{ x: number; z: number }> | null = null;
  private queue: Place[] = [];
  private lastQueue = -Infinity;
  private pavingSeen = -1;
  /** Between a move of the origin and the new network: the plan is in the old frame. */
  private isPaused = false;
  private tally = { judged: 0, cpuMs: 0, maxSliceMs: 0, isLogged: true };
  private near: Group | null = null;
  private far: Group | null = null;
  private close: Partial<Record<KerbKind, Slotted[]>> = {};
  private glow: InstancedMesh | null = null;
  private reflections: RoadMirrors | null = null;
  private readonly mirrorFaces: Matrix4[] = [];
  private readonly body: RAPIER.RigidBody;
  private isPrewarming = false;
  private isDirty = true;
  private lastFill = -Infinity;
  private readonly filledAt = new Vector3(Infinity, 0, Infinity);
  private quality: KerbsideQuality = GRAPHICS.settings.kerbside;
  private cars: Array<{ position: Vector3; yaw: number; key: object }> = [];

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly deps: KerbsideDeps,
  ) {
    // At the origin for good: each collider is moved on its own (as the utility poles').
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.loading = this.load().catch((error: unknown) => {
      this.hasFailed = true;
      this.clear();
      warn("kerbside_model_failed", { error: String(error) });
    });
  }

  private async load(): Promise<void> {
    const models = await (this.deps.models ?? loadModels)();
    const find = (name: string): Object3D => {
      const o = models.kerbside.getObjectByName(name);
      if (!o) throw new Error(`kerbside.glb has no ${name}`);
      return o;
    };
    const looks = new Map<string, MeshStandardMaterial>();
    /** The glb's material with the street's weather on it, one for all those that look the same. */
    const lookOf = (material: MeshStandardMaterial): MeshStandardMaterial => {
      const wear = WEAR[material.name];
      const key = wear && material.name.startsWith("Tint") ? `Tint ${wear.rust}` : material.name;
      const known = key ? looks.get(key) : undefined;
      if (known) return known;
      looks.set(key, material);
      for (const map of [material.map, material.roughnessMap]) if (map) map.anisotropy = 4;
      if (material.name === "TintCar") dirtyPaint(material, CAR_DIRT[2]); // it stands in the street, rained on and dusted
      if (wear) weathered(material, wear);
      return material;
    };
    /** `isTinted`: the whole part takes the instance's colour, whatever its material is called. */
    const parts = (name: string, isTinted = false): Part[] =>
      texturedParts(find(name)).map(({ geometry, material }) => ({
        geometry,
        material: lookOf(material),
        tinted: isTinted || material.name.startsWith("Tint"),
      }));
    const only = (name: string): Part => parts(name)[0];
    const low = models.lowCar;
    if (!low) throw new Error("car.glb's BodyLow is not loaded");
    const glow = new PlaneGeometry(2.6, 2.2).rotateX(-Math.PI / 2);
    const mirrorGlass = parts("MirrorGlass");
    this.reflections = new RoadMirrors(this.scene, mirrorGlass[0].geometry);
    this.kit = {
      vending: parts("Vending"),
      bin: parts("RecycleBin"),
      bike: parts("ParkedBikeFar"),
      kei: parts("KeiWagonFar"),
      close: { bike: parts("ParkedBike"), kei: parts("KeiWagon") },
      // CarLow's origin is its body's, 0.86 m over the road (traffic-ai.ts).
      sedan: texturedParts(low, 0.86).map(({ geometry, material }) => {
        const own = material.clone();
        const tinted = material.name === "Paint";
        if (tinted) {
          own.color.setHex(0xffffff);
          dirtyPaint(own, CAR_DIRT[2]); // it stands in the street, rained on and dusted
        }
        own.emissiveIntensity = 0; // nobody left the lamps on
        return { geometry, material: own, tinted };
      }),
      pot: parts("PotPlant"),
      planter: parts("Planter"),
      aircon: parts("AirCon"),
      garbageNet: parts("GarbageNet"),
      garbageBox: parts("GarbageBox"),
      // The two のぼり share their pole; each has its own cloth.
      noboriA: [...parts("NoboriPole"), ...parts("NoboriFlagA")],
      noboriB: [...parts("NoboriPole"), ...parts("NoboriFlagB")],
      standBoard: [...parts("StandBoard"), ...parts("StandBoardFace")],
      postbox: parts("PostBox"),
      // One mesh each on the printed sheet's material, whose plain colours serve for their frames: one draw call.
      awningRed: parts("AwningRed"),
      awningGreen: parts("AwningGreen"),
      awningPlain: parts("AwningPlain", true),
      shutter: parts("Shutter", true),
      goodsFruit: parts("GoodsFruit"),
      goodsWagon: parts("GoodsWagon"),
      fence: parts("Fence"),
      roadworks: parts("Roadworks"),
      bikeRack: parts("BikeRack"),
      taxiSign: parts("TaxiSign"),
      mapBoard: parts("MapBoard"),
      mirrorPole: parts("MirrorPole"),
      mirrorFace: [...parts("MirrorHead"), ...mirrorGlass],
      displays: [only("VendingDisplayA"), only("VendingDisplayB")],
      glow: {
        geometry: glow,
        material: new MeshBasicMaterial({
          map: spotTexture(),
          color: 0xdfeaf2,
          transparent: true,
          blending: AdditiveBlending,
          depthWrite: false,
          fog: false,
          opacity: 0,
        }),
        tinted: false,
      },
    };
    this.makeMeshes();
  }

  ready(): Promise<void> {
    return this.loading;
  }

  private makeMeshes(): void {
    const kit = this.kit;
    if (!kit) return;
    const take = (part: Part, shadow: boolean, detailKind?: KerbKind): Slotted => {
      // Reuse the close or shadow-casting batch. A separate mesh per fitting would multiply draws in a shop row.
      const detail = detailKind ? kerbsideDetail(detailKind, part.material.name) : null;
      const geometry = detail ? mergeGeometries([part.geometry, detail]) : part.geometry;
      const mesh = instanced(geometry, part.material, CAPACITY, part.tinted);
      mesh.castShadow = shadow;
      this.scene.add(mesh);
      return { mesh, tinted: part.tinted };
    };
    const group = (shadow: boolean): Group => {
      const of = (kind: KerbKind) =>
        kit[kind].map((part) => take(part, shadow, shadow && !kit.close[kind] ? kind : undefined));
      const kinds = Object.fromEntries(KINDS.map((kind) => [kind, of(kind)])) as Record<KerbKind, Slotted[]>;
      return { ...kinds, displays: [take(kit.displays[0], false), take(kit.displays[1], false)] };
    };
    this.near = group(true);
    this.far = group(false);
    this.close = {};
    for (const kind of KINDS)
      if (kit.close[kind]) this.close[kind] = kit.close[kind].map((part) => take(part, true, kind));
    this.glow = take(kit.glow, false).mesh;
    this.glow.receiveShadow = false;
    this.glow.renderOrder = 1;
    this.isDirty = true;
  }

  /**
   * Before precompile (main.ts): one instance of every part underground, so the pipelines are built on
   * the loading screen. The first frame of play (update) takes them away.
   */
  async prewarm(): Promise<void> {
    await this.ready();
    this.setPrewarm(true);
  }

  private setPrewarm(on: boolean): void {
    this.isPrewarming = on;
    this.isDirty = true;
    this.lastFill = -Infinity;
    if (on) this.fill(this.filledAt);
  }

  rebuildAsync(graph: RoadGraph | null, input: KerbsideInput, work: FrameWork): Promise<void> {
    return work.run(this.rebuildSteps(graph, input));
  }

  /** The new plan is made while the things of the last one stand; a place in both keeps its things until judged again. */
  private *rebuildSteps(graph: RoadGraph | null, input: KerbsideInput): Generator<void> {
    if (!graph) {
      this.clear();
      this.places.clear();
      this.plan = null;
      this.graph = null;
      this.isDirty = true;
      return;
    }
    const t0 = performance.now();
    const plan = yield* planKerbsideSteps(graph, input);
    const old = this.places;
    const places = new Map<string, Place>();
    type Slots = Pick<Place, "frontage" | "kerb" | "mirror" | "store" | "fence" | "rack" | "station">;
    const none: Slots = {
      frontage: null,
      kerb: null,
      mirror: null,
      store: null,
      fence: null,
      rack: null,
      station: null,
    };
    const add = (key: string, slots: Partial<Slots>, x: number, z: number) => {
      const place: Place = { key, ...none, ...slots, x, z, waitUntil: 0, none: null, things: [] };
      places.set(key, place);
    };
    for (const [i, slot] of plan.frontage.entries()) {
      if (i % 500 === 0) yield;
      add(slot.key, { frontage: slot }, slot.x, slot.z);
    }
    yield;
    for (const slot of plan.stores) add(slot.key, { store: slot }, slot.at.x, slot.at.z);
    for (const [i, slot] of [...plan.kerb, ...plan.works].entries()) {
      if (i % 200 === 0) yield;
      const { pos } = graph.sample(slot.seg, slot.s);
      add(slot.key, { kerb: slot }, pos.x, pos.z);
    }
    const out = new Vector3();
    for (const slot of plan.fences) {
      const { pos, dir } = graph.sample(slot.seg, (slot.panels[0] + slot.panels.at(-1)!) / 2);
      out.copy(pos).add(leftOf(dir, (slot.side * slot.seg.line.width) / 2));
      add(slot.key, { fence: slot }, out.x, out.z);
    }
    for (const slot of plan.racks) {
      const { pos, dir } = graph.sample(slot.seg, slot.s);
      out.copy(pos).add(leftOf(dir, (slot.side * slot.seg.line.width) / 2));
      add(slot.key, { rack: slot }, out.x, out.z);
    }
    // By the station's point until it is judged: then where it stands (judge).
    for (const slot of plan.stations) add(slot.key, { station: slot }, slot.x, slot.z);
    for (const slot of plan.mirrors) add(slot.key, { mirror: slot }, slot.x, slot.z);
    // From here to the swap in one go: until then the old places are judged on, and change what stands at them.
    for (const place of old.values()) {
      const next = places.get(place.key);
      if (next) next.things = place.things;
      else this.empty(place);
    }
    this.places = places;
    this.walks.clear();
    this.due.clear();
    this.standing.clear();
    this.crowded.clear();
    for (const place of places.values()) {
      this.due.add(place);
      if (place.things.length > 0) this.standing.add(place);
    }
    this.plan = plan;
    this.graph = graph;
    this.queue = [];
    this.lastQueue = -Infinity;
    this.isPaused = false;
    this.isDirty = true;
    this.tally = { judged: 0, cpuMs: 0, maxSliceMs: 0, isLogged: false };
    log("kerbside_planned", {
      frontage: plan.frontage.length,
      stores: plan.stores.length,
      kerb: plan.kerb.length,
      works: plan.works.length,
      fences: plan.fences.length,
      racks: plan.racks.length,
      stations: plan.stations.length,
      mirrors: plan.mirrors.length,
      busStops: this.deps.busStops().length,
      skipped: plan.skipped,
      durationMs: Math.round(performance.now() - t0),
    });
  }

  private empty(place: Place): void {
    for (const thing of place.things) if (thing.collider) this.world.removeCollider(thing.collider, false);
    const isEmptied = place.things.length > 0;
    place.things = [];
    this.standing.delete(place);
    if (!isEmptied) return;
    this.isDirty = true;
    // Without this what stands would depend on the order the places were judged in: of three in a row,
    // each meeting the next, the middle one gone lets the last stand again.
    for (const other of this.crowded) {
      const isNear = Math.hypot(other.x - place.x, other.z - place.z) < ROWS_MEET_WITHIN;
      if (isNear) this.due.add(other);
    }
  }

  private clear(): void {
    this.crowded.clear();
    for (const place of this.standing) this.empty(place);
    this.due.clear();
    this.queue = [];
  }

  /** Walls within `radius` of `centre` came (Buildings.onWalls): the places by them are judged again. */
  wallsCame(centre: Vector3, radius: number): void {
    const reach = radius + FRONTAGE_REACH.value;
    for (const place of this.places.values())
      if (Math.hypot(place.x - centre.x, place.z - centre.z) < reach) this.due.add(place);
  }

  /** Trees came, went or moved at `spots` (StreetTreeDeps.onChange): the places that ask for their trunks (judge). */
  treesChanged(spots: ReadonlyArray<{ x: number; z: number }>): void {
    // A cell as one number: the places are some 25,000, and a string for each took 3 ms a time.
    const cellOf = (x: number, z: number, i = 0, k = 0) =>
      (Math.floor(x / ROWS_MEET_WITHIN) + i + 0x8000) * 0x10000 +
      (Math.floor(z / ROWS_MEET_WITHIN) + k + 0x8000);
    const cells = new Map<number, Array<{ x: number; z: number }>>();
    // Into the cells round it too, so that a place looks in its own alone.
    for (const spot of spots)
      for (let i = -1; i <= 1; i++)
        for (let k = -1; k <= 1; k++) {
          const key = cellOf(spot.x, spot.z, i, k);
          const near = cells.get(key);
          if (near) near.push(spot);
          else cells.set(key, [spot]);
        }
    for (const place of this.places.values()) {
      const near = cells.get(cellOf(place.x, place.z));
      const isNear = near?.some((s) => Math.hypot(s.x - place.x, s.z - place.z) < ROWS_MEET_WITHIN) ?? false;
      if (isNear) this.due.add(place);
    }
  }

  update(camera: Camera, now: number): void {
    if (this.isPrewarming) this.setPrewarm(false);
    const quality = GRAPHICS.settings.kerbside;
    if (quality !== this.quality) {
      const wasOff = this.quality === "off";
      this.quality = quality;
      this.isDirty = true;
      this.lastFill = -Infinity;
      // Nothing solid may stand unseen: off takes everything down, and on again judges it all anew.
      if (quality === "off") this.clear();
      else if (wasOff) for (const place of this.places.values()) this.due.add(place);
    }
    if (this.hasFailed) return;
    const eye = camera.position;
    if (quality !== "off") this.judgeSome(eye, now);
    const hasMoved = Math.hypot(eye.x - this.filledAt.x, eye.z - this.filledAt.z) > 6;
    const isFillDue = now - this.lastFill > 400 && (hasMoved || this.isDirty);
    if (isFillDue) {
      this.lastFill = now;
      this.fill(eye);
    }
    this.light();
  }

  /** The windows' and the spots' light by the hour of the sky. */
  private light(): void {
    const kit = this.kit;
    if (!kit) return;
    const night = this.deps.night();
    const window = kit.displays[0].material as MeshStandardMaterial;
    window.emissiveIntensity = 0.3 + 1.2 * night;
    const glow = kit.glow.material as MeshBasicMaterial;
    glow.opacity = 0.6 * night;
    if (this.glow)
      this.glow.visible = this.isShown && this.glow.count > 0 && (night > 0.02 || this.isPrewarming);
  }

  private get isShown(): boolean {
    return this.enabled && (this.quality !== "off" || this.isPrewarming);
  }

  renderMirrors(renderer: WebGPURenderer, camera: Camera, now: number) {
    const hidden = !this.isShown || this.isPrewarming || this.isPaused;
    if (hidden) return this.reflections?.reset();
    this.reflections?.render(renderer, camera, this.mirrorFaces, now, this.quality === "simple");
  }

  private judgeSome(eye: Vector3, now: number): void {
    // Not before the models: nothing solid may stand unseen.
    const isWaiting = !this.plan || !this.kit || this.isPaused;
    if (isWaiting) return;
    const paving = this.deps.pavingCount();
    if (paving !== this.pavingSeen) {
      this.pavingSeen = paving;
      this.walks.clear();
      for (const place of this.places.values()) this.due.add(place);
      this.lastQueue = -Infinity;
    }
    const busStops = this.deps.busStops();
    if (busStops !== this.busStopsSeen) {
      this.busStopsSeen = busStops;
      for (const place of this.places.values()) {
        const isAtStation = place.rack !== null || place.station !== null;
        if (place.kerb || place.fence || isAtStation) this.due.add(place);
      }
    }
    const isQueueDue = this.queue.length === 0 && now - this.lastQueue > 500;
    if (isQueueDue) {
      this.lastQueue = now;
      const near: Array<{ place: Place; d: number }> = [];
      for (const place of this.due) {
        if (now < place.waitUntil) continue;
        const d = Math.hypot(place.x - eye.x, place.z - eye.z);
        if (d < JUDGE_RADIUS) near.push({ place, d });
      }
      // The farthest first: taken from the end.
      this.queue = near.toSorted((a, b) => b.d - a.d).map(({ place }) => place);
    }
    if (this.queue.length === 0) return;
    const t0 = performance.now();
    while (this.queue.length > 0 && performance.now() - t0 < JUDGE_MS) this.judge(this.queue.pop()!, now);
    const took = performance.now() - t0;
    this.tally.cpuMs += took;
    this.tally.maxSliceMs = Math.max(this.tally.maxSliceMs, took);
    if (this.queue.length === 0 && !this.tally.isLogged) this.report();
  }

  private report(): void {
    this.tally.isLogged = true;
    const things: Record<string, number> = {};
    const empty: Record<string, number> = {};
    let roadCars = 0;
    for (const place of this.places.values()) {
      for (const t of place.things) things[t.kind] = (things[t.kind] ?? 0) + 1;
      if (place.kerb) roadCars += place.things.length;
      if (place.none) empty[place.none] = (empty[place.none] ?? 0) + 1;
    }
    const { judged, cpuMs, maxSliceMs } = this.tally;
    log("kerbside_settled", { judged, things, roadCars, empty, cpuMs, maxSliceMs });
  }

  private judge(place: Place, now: number): void {
    const graph = this.graph;
    const plan = this.plan;
    if (!graph || !plan) return;
    this.tally.judged++;
    this.crowded.delete(place);
    const { deps } = this;
    const y = deps.groundAt(place.x, place.z);
    let isReading = false;
    const wait = () => {
      place.waitUntil = isReading ? 0 : now + RETRY_MS;
    };
    if (y === null) return wait();
    const world: KerbWorld = {
      wall: (x, z, dx, dz, reach) => {
        if (isReading) return null;
        const wall = deps.wall(x, deps.groundAt(x, z) ?? y, z, dx, dz, reach);
        isReading = wall === "reading";
        return wall === "reading" ? null : wall;
      },
      wallUp: (x, z, dx, dz, reach, up) => {
        if (isReading) return null;
        // deps.wall looks 1.2 m over the height it is given (frontOf).
        const wall = deps.wall(x, (deps.groundAt(x, z) ?? y) + up - EYE_OF_WALL, z, dx, dz, reach);
        isReading = wall === "reading";
        return wall === "reading" || wall === null ? null : wall.d;
      },
      isPaving: deps.isPaving,
      isRoad: deps.isRoad,
      isOtherFront: deps.isOtherFront,
      isOpen: (x, z) => {
        const g = deps.groundAt(x, z);
        return g !== null && !deps.isCut(x, z) && deps.isOpen(x, z, g);
      },
      pavementWalk: (seg, side) => {
        const key = `${seg.id}:${side}`;
        let line = this.walks.get(key);
        if (line === undefined) {
          line = pavementWalk(graph, deps.isPaving, seg, side);
          this.walks.set(key, line);
        }
        return line;
      },
      isByBusStop: (x, z, reach) => deps.busStops().some((p) => Math.hypot(p.x - x, p.z - z) < reach),
    };
    const fitPlace = (): Fit => {
      if (place.frontage) return fitFrontage(place.frontage, world, graph, plan.furniture);
      if (place.store) return fitStore(place.store, world, graph, plan.furniture);
      if (place.fence) return fitFence(place.fence, world, graph, plan.furniture);
      if (place.rack) return fitRack(place.rack, world, graph, plan);
      if (place.station) return fitStation(place.station, world, graph, plan);
      if (place.mirror) return fitMirror(place.mirror, world, graph, plan.furniture);
      return fitKerb(place.kerb!, world, graph, plan.furniture);
    };
    const fit = fitPlace();
    if (isReading) return wait();
    if ("none" in fit) {
      place.none = fit.none;
      this.due.delete(place);
      // No wall: there is none, or it has not come yet (wallsCame asks again), or its tile lost its
      // collider as the player drove off. What stood there stays.
      if (fit.none !== "noWall") this.empty(place);
      return;
    }
    if (place.station) {
      // Where it stands, not its station's point up to TAXI_STAND.within off: what meets it is looked for round here.
      place.x = fit.items[0].x;
      place.z = fit.items[0].z;
    }
    const parked = deps.parked();
    const isByParked = fit.items.some((item) => {
      const apart = PARKED_APART.value + (item.kind === "roadworks" ? sizeOf("roadworks").length / 2 : 0);
      return isOnRoad(item.kind) && parked.some((p) => Math.hypot(p.x - item.x, p.z - item.z) < apart);
    });
    if (isByParked) {
      place.none = "parked";
      this.due.delete(place);
      this.empty(place);
      return;
    }
    // Why these make way for the trees and not the trees for them: the trees stand where they were surveyed,
    // and these are judged only near the camera, so a tree's place would hang on where one had driven.
    const trees = deps.trees(place.x, place.z, ROWS_MEET_WITHIN);
    const isByTrunk = (item: KerbItem) =>
      trees.some(
        (tree) => distanceTo(item, tree.x, tree.z) < Math.max(TREE_PIT.side / 2, tree.radius + TRUNK_APART),
      );
    // A fence runs on past a tree: the panel by it alone is left out. And it leaves a タクシーのりば open.
    if (place.fence) fit.items = fit.items.filter((item) => !isByTrunk(item) && !this.isByTaxiSign(item));
    const isFenceGone = place.fence !== null && fit.items.length < FENCE.value.least;
    const isByTree = isFenceGone || fit.items.some(isByTrunk);
    if (isByTree) {
      place.none = "tree";
      this.due.delete(place);
      this.empty(place);
      return;
    }
    // Two streets' places behind one corner reach into the same plot: the lower seed keeps it.
    const met: Place[] = [];
    for (const other of this.standing) {
      const dx = other.x - place.x;
      const dz = other.z - place.z;
      const isFar = dx * dx + dz * dz > ROWS_MEET_WITHIN ** 2;
      if (isFar || other === place) continue;
      const isMet = other.things.some((t) => fit.items.some((item) => meets(t, item)));
      if (isMet) met.push(other);
    }
    const isOutranked = met.some((other) => seedOfPlace(other) < seedOfPlace(place));
    if (isOutranked) {
      place.none = "crowded";
      this.due.delete(place);
      this.empty(place);
      this.crowded.add(place);
      return;
    }
    const isSame =
      place.things.length === fit.items.length &&
      fit.items.every((item, i) => {
        const t = place.things[i];
        return t.kind === item.kind && Math.hypot(t.x - item.x, t.z - item.z) < 0.05;
      });
    const isOnSameGround = place.things.every((t) => Math.abs((deps.groundAt(t.x, t.z) ?? t.y) - t.y) < 0.12);
    place.none = null;
    if (isSame && isOnSameGround) {
      // Kept as it stands: its collider, and the key the riders and the self-driving cars know a car by.
      this.due.delete(place);
      return;
    }
    const vehicles = deps.vehicles();
    const isTaken = fit.items.some((item) =>
      vehicles.some((v) => Math.hypot(v.x - item.x, v.z - item.z) < OCCUPIED_WITHIN),
    );
    if (isTaken && !isSame) return wait();
    const things = fit.items.map((item) => this.stand(item));
    if (things.some((t) => t === null)) return wait();
    for (const other of met) {
      this.empty(other);
      other.none = "crowded";
      this.crowded.add(other);
    }
    this.empty(place);
    place.things = things as Thing[];
    for (const thing of place.things) thing.collider = SOLID.has(thing.kind) ? this.solid(thing) : null;
    this.standing.add(place);
    this.due.delete(place);
    this.isDirty = true;
    // The fences judged before it: they make way now (isByTaxiSign).
    if (place.station?.kind === "taxiSign")
      for (const other of this.standing)
        if (other.fence && Math.hypot(other.x - place.x, other.z - place.z) < ROWS_MEET_WITHIN)
          this.due.add(other);
  }

  /** Whether a タクシーのりば stands within TAXI_STAND.fence of a fence's panel. */
  private isByTaxiSign(item: KerbItem): boolean {
    for (const place of this.standing) {
      if (place.station?.kind !== "taxiSign") continue;
      const isNear = place.things.some(
        (t) => Math.hypot(t.x - item.x, t.z - item.z) < TAXI_STAND.value.fence,
      );
      if (isNear) return true;
    }
    return false;
  }

  /** An item on the ground under it, leaning with it where its kind does (LEANING). */
  private stand(item: KerbItem): Thing | null {
    const { groundAt } = this.deps;
    const { width, length } = sizeOf(item.kind);
    const sin = Math.sin(item.yaw);
    const cos = Math.cos(item.yaw);
    const at = (u: number, v: number) => groundAt(item.x + cos * u + sin * v, item.z - sin * u + cos * v);
    const reachU = width * 0.4;
    const reachV = length * 0.33;
    const front = at(0, reachV);
    const back = at(0, -reachV);
    const left = at(reachU, 0);
    const right = at(-reachU, 0);
    const isUnknown = front === null || back === null || left === null || right === null;
    if (isUnknown) return null;
    const isLevel = !LEANING.has(item.kind);
    // A fence is a hand thick: the ground across it says nothing of how it leans, its posts stand upright.
    const isThin = length < 0.2;
    const z = new Vector3(sin, 0, cos);
    const x = new Vector3(cos, 0, -sin);
    // A machine stands level, its foot on the lowest of the ground under it.
    // What hangs on a wall is measured from the highest: an awning's hem is so far up everywhere under it.
    const level = HUNG.has(item.kind) ? Math.max : Math.min;
    const y = isLevel ? level(front, back, left, right) : (front + back + left + right) / 4;
    if (!isLevel) {
      z.y = isThin ? 0 : (front - back) / (2 * reachV);
      x.y = (left - right) / (2 * reachU);
      z.normalize();
    }
    const up = new Vector3().crossVectors(z, x).normalize();
    x.crossVectors(up, z);
    const { hang = { x: 0, z: 0 }, ...thing } = item;
    if (item.wide) x.multiplyScalar(item.wide / width);
    const matrix = new Matrix4().makeBasis(x, up, z).setPosition(item.x + hang.x, y, item.z + hang.z);
    // A mirror leans down about its own middle: its arm's height, MIRROR_MIDDLE over the ground.
    if (item.tilt) {
      const lean = new Matrix4()
        .makeTranslation(0, MIRROR_MIDDLE, 0)
        .multiply(new Matrix4().makeRotationX(item.tilt))
        .multiply(new Matrix4().makeTranslation(0, -MIRROR_MIDDLE, 0));
      matrix.multiply(lean);
    }
    return { ...thing, y, matrix, collider: null };
  }

  private solid(thing: Thing): RAPIER.Collider {
    const { width, length } = sizeOf(thing.kind);
    const half = heightOf(thing.kind) / 2;
    const q = new Quaternion().setFromRotationMatrix(thing.matrix);
    return this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(width / 2, half, length / 2)
        .setTranslation(thing.x, thing.y + half, thing.z)
        .setRotation(q)
        .setCollisionGroups(PROP_GROUPS),
      this.body,
    );
  }

  /** Roller shades and shutter boxes occupy the same space as lightboxes. */
  shopShades: readonly Pick<Thing, "x" | "y" | "z" | "kind" | "yaw" | "wide">[] = [];

  /** Sort what stands near the camera into the near and the far parts. */
  private fill(eye: Vector3): void {
    const { near, far, glow } = this;
    if (!near || !far || !glow) return;
    this.isDirty = false;
    this.filledAt.copy(eye);
    const lod = this.quality === "off" ? null : KERBSIDE_LOD[this.quality];
    const hasShadows = this.quality === "full";
    type Lists = Map<KerbKind, Thing[]>;
    const picked: Record<"close" | "near" | "far", Lists> = {
      close: new Map(),
      near: new Map(),
      far: new Map(),
    };
    const shades: Thing[] = [];
    const lit: Thing[] = [];
    this.cars = [];
    this.mirrorFaces.length = 0;
    if (lod)
      for (const place of this.standing)
        for (const thing of place.things) {
          const d = Math.hypot(thing.x - eye.x, thing.z - eye.z);
          const isCarOnRoad = place.kerb !== null && d < JUDGE_RADIUS;
          if (isCarOnRoad) this.cars.push(...carsFor(thing));
          if (d > lod[thing.kind]) continue;
          const mirror = thing.kind === "mirrorFace";
          if (mirror) this.mirrorFaces.push(thing.matrix);
          const isNear = hasShadows && (d < SHADOW_WITHIN || ONE_GROUP.has(thing.kind));
          const isClose = d < (CLOSE_WITHIN[thing.kind] ?? 0);
          const group = picked[isClose ? "close" : isNear ? "near" : "far"];
          const list = group.get(thing.kind);
          if (list) list.push(thing);
          else group.set(thing.kind, [thing]);
          if (thing.kind === "vending" && d < 120) lit.push(thing);
          const isShade = HUNG.has(thing.kind);
          if (isShade) shades.push(thing);
        }
    const shadesChanged =
      shades.length !== this.shopShades.length || shades.some((s, i) => s !== this.shopShades[i]);
    if (shadesChanged) this.shopShades = shades;
    const tint = new Color();
    const write = (slot: Slotted, things: readonly Thing[]) => {
      const mesh = this.roomFor(slot, things.length);
      things.forEach((thing, i) => {
        mesh.setMatrixAt(i, thing.matrix);
        if (!slot.tinted) return;
        const palette = TINTS[thing.kind];
        mesh.setColorAt(i, tint.setHex(palette[Math.floor(thing.look * palette.length)]));
      });
      this.finish(mesh, things.length);
    };
    for (const [group, lists] of [
      [near, picked.near],
      [far, picked.far],
    ] as const) {
      for (const kind of KINDS) for (const slot of group[kind]) write(slot, lists.get(kind) ?? []);
      const machines = lists.get("vending") ?? [];
      group.displays.forEach((slot, k) =>
        write(
          slot,
          machines.filter((m) => windowOf(m) === k),
        ),
      );
    }
    for (const kind of KINDS)
      for (const slot of this.close[kind] ?? []) write(slot, picked.close.get(kind) ?? []);
    const spot = { mesh: glow, tinted: false };
    const mesh = this.roomFor(spot, lit.length);
    this.glow = mesh;
    const lift = new Matrix4();
    lit.forEach((thing, i) => {
      // Before the machine, a hair over the ground it stands on.
      lift.makeTranslation(0, 0.03, KERBSIDE_SPEC.vending.depth / 2 + 0.9);
      mesh.setMatrixAt(i, lift.premultiply(thing.matrix));
    });
    this.finish(mesh, lit.length);
  }

  /** The slot's mesh with room for `count`: a larger one takes its place when it has not. */
  private roomFor(slot: Slotted, count: number): InstancedMesh {
    const has = slot.mesh.instanceMatrix.count;
    if (count <= has) return slot.mesh;
    const old = slot.mesh;
    const mesh = instanced(
      old.geometry,
      old.material as Material,
      2 ** Math.ceil(Math.log2(count)),
      slot.tinted,
    );
    mesh.castShadow = old.castShadow;
    mesh.receiveShadow = old.receiveShadow;
    mesh.renderOrder = old.renderOrder;
    retireObject(old);
    this.scene.add(mesh);
    slot.mesh = mesh;
    return mesh;
  }

  private finish(mesh: InstancedMesh, count: number): void {
    const isStandIn = count === 0 && this.isPrewarming;
    if (isStandIn) mesh.setMatrixAt(0, UNDERGROUND);
    mesh.count = isStandIn ? 1 : count;
    mesh.visible = this.isShown && mesh.count > 0;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
    mesh.instanceMatrix.needsUpdate = true;
    const colours = mesh.instanceColor;
    if (!colours) return;
    colours.clearUpdateRanges();
    colours.addUpdateRange(0, mesh.count * 3);
    colours.needsUpdate = true;
  }

  /** The cars standing on the carriageway near the camera, for those who drive round them (TrafficAI.parkedPoses). */
  roadCars(): ReadonlyArray<{ position: Vector3; yaw: number; key: object }> {
    return this.cars;
  }

  /** Everything standing now, read-only, for the checks. */
  things(): Array<KerbItem & { y: number; onRoad: boolean }> {
    return [...this.standing].flatMap((place) =>
      place.things.map(({ kind, x, y, z, yaw, look }) => ({
        kind,
        x,
        y,
        z,
        yaw,
        look,
        onRoad: place.kerb !== null,
      })),
    );
  }

  /**
   * What stands off the carriageway now as the clash rules' boxes (src/world/signClash, family
   * "kerbside"). Left out: what is meant to be on the carriageway (parked cars, roadworks) and what
   * hangs on a wall or a pole.
   */
  debugClashParts(): ClashPart[] {
    return this.things().flatMap((t, i) => {
      if (t.onRoad || NOT_STANDING.has(t.kind)) return [];
      const spec = KERBSIDE_SPEC[specOf(t.kind)];
      const halfWidth = spec.width / 2;
      const halfLength = ("length" in spec ? spec.length : spec.depth) / 2;
      const sin = Math.sin(t.yaw);
      const cos = Math.cos(t.yaw);
      return [
        {
          sign: `${t.kind}-${i}`,
          family: "kerbside" as const,
          role: "item",
          cls: partClass("item"),
          centre: { x: t.x, y: t.y + spec.height / 2, z: t.z },
          half: [
            { x: cos * halfWidth, y: 0, z: -sin * halfWidth },
            { x: 0, y: spec.height / 2, z: 0 },
            { x: sin * halfLength, y: 0, z: cos * halfLength },
          ] as const,
        },
      ];
    });
  }

  /** What is drawn now, for the performance notes. */
  stats(): { drawCalls: number; triangles: number; instances: Record<string, number> } {
    let drawCalls = 0;
    let triangles = 0;
    const instances: Record<string, number> = {};
    const count = (mesh: InstancedMesh) => {
      if (!mesh.visible || mesh.count === 0) return;
      const { index } = mesh.geometry;
      drawCalls++;
      triangles += ((index ? index.count : mesh.geometry.getAttribute("position").count) / 3) * mesh.count;
    };
    for (const group of [this.near, this.far]) {
      if (!group) continue;
      for (const kind of KINDS) {
        group[kind].forEach(({ mesh }) => count(mesh));
        const shown = group[kind][0].mesh;
        instances[kind] = (instances[kind] ?? 0) + (shown.visible ? shown.count : 0);
      }
      group.displays.forEach(({ mesh }) => count(mesh));
    }
    for (const kind of KINDS) {
      const shown = this.close[kind];
      if (!shown) continue;
      shown.forEach(({ mesh }) => count(mesh));
      instances[kind] = (instances[kind] ?? 0) + (shown[0].mesh.visible ? shown[0].mesh.count : 0);
    }
    if (this.glow) count(this.glow);
    return { drawCalls, triangles, instances };
  }

  reanchor(matrix: Matrix4, rotation: Quaternion): void {
    this.isPaused = true;
    this.reflections?.reset();
    const turn = new Vector3(0, 0, 1).applyQuaternion(rotation);
    const yaw = Math.atan2(turn.x, turn.z);
    const point = new Vector3();
    for (const place of this.places.values()) {
      point.set(place.x, 0, place.z).applyMatrix4(matrix);
      place.x = point.x;
      place.z = point.z;
      for (const thing of place.things) {
        thing.matrix.premultiply(matrix);
        // Not the matrix's own position: a mirror hangs beside its (x, z).
        point.set(thing.x, thing.y, thing.z).applyMatrix4(matrix);
        thing.x = point.x;
        thing.y = point.y;
        thing.z = point.z;
        thing.yaw += yaw;
        if (thing.collider) reanchorCollider(thing.collider, matrix, rotation);
      }
    }
    for (const car of this.cars) {
      car.position.applyMatrix4(matrix);
      car.yaw += yaw;
    }
    this.isDirty = true;
    this.lastFill = -Infinity;
  }
}

/**
 * The building standing (dx, dz) from (x, z) over the ground at `y`, and what its first storey is, from the
 * façade the district rules gave it (`walls`: Buildings). The ray goes out 1.2 m up, about
 * where a machine's or a car's back meets the wall; a second one, FLATS_FROM up, tells flats from houses.
 */
export function frontOf(
  world: RAPIER.World,
  walls: {
    isCollider(handle: number): boolean;
    facadeAt(handle: number, x: number, z: number): number | null | "reading";
  },
  x: number,
  y: number,
  z: number,
  dx: number,
  dz: number,
  reach: number,
): Wall | null | "reading" {
  const ray = (up: number, far: number) =>
    world.castRay(
      new RAPIER.Ray({ x, y: y + up, z }, { x: dx, y: 0, z: dz }),
      far,
      true,
      RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC,
      undefined,
      undefined,
      undefined,
      // By what it is, not by groups: the terrain and everything else of the default groups is a member
      // of BUILDINGS too.
      (collider) => collider.collisionGroups() === BUILDING_GROUPS || walls.isCollider(collider.handle),
    );
  const hit = ray(EYE_OF_WALL, reach);
  if (!hit) return null;
  const d = hit.timeOfImpact;
  const packed = walls.facadeAt(hit.collider.handle, x + dx * d, z + dz * d);
  if (packed === "reading") return "reading";
  if (packed === null) return { d, front: null };
  const { use, shopFront } = unpackFacade(packed);
  if (shopFront) return { d, front: "shop" };
  const name = USES[use];
  if (name === "works") return { d, front: "works" };
  if (name !== "home") return { d, front: "office" };
  return { d, front: ray(FLATS_FROM.value, d + 1) ? "flats" : "house" };
}

/**
 * Which of two places that meet keeps its things: the lower wins, by what they are first (TIERS) and then by
 * their seeds.
 */
const seedOfPlace = (place: Place) => {
  const isWorks = place.kerb?.kind === "roadworks";
  const slot = (place.frontage ??
    place.kerb ??
    place.mirror ??
    place.store ??
    place.fence ??
    place.rack ??
    place.station)!;
  const tier = place.mirror
    ? "mirror"
    : isWorks
      ? "works"
      : place.station
        ? "station"
        : place.rack
          ? "rack"
          : place.store
            ? "store"
            : place.fence
              ? "fence"
              : place.frontage?.minor
                ? "small"
                : "main";
  return TIERS.indexOf(tier) * 2 ** 32 + slot.seed;
};
/**
 * A mirror before anything (it is for the drivers), a roadworks before the parked cars, what the station has before
 * its neighbours' things, a minor place's small things after every main place's, a shop's goods after those, a
 * fence last.
 */
const TIERS = ["mirror", "works", "station", "rack", "main", "small", "store", "fence"] as const;
/** The kinds that may stand on the carriageway (KerbSlot), or beside a house. */
const isOnRoad = (kind: KerbKind) => kind === "kei" || kind === "sedan" || kind === "roadworks";
/** Half the width and half the length those who drive round a parked car take it to have (m: bicycles.ts, autoDriver.ts). */
const PARKED_HALF = { width: 0.92, length: 2.25 };
/**
 * What stands on the carriageway as parked cars, for those who drive round them (roadCars). A roadworks is longer
 * and narrower than one: two cars end to end, moved to the kerb so that their right side is where its is.
 */
function carsFor(thing: Thing): Array<{ position: Vector3; yaw: number; key: object }> {
  const at = (aside: number, along: number) => {
    const [sin, cos] = [Math.sin(thing.yaw), Math.cos(thing.yaw)];
    // Left of the way it faces: (cos, −sin).
    return new Vector3(
      thing.x + cos * aside + sin * along,
      thing.y + 0.86,
      thing.z - sin * aside + cos * along,
    );
  };
  if (thing.kind !== "roadworks") return [{ position: at(0, 0), yaw: thing.yaw, key: thing }];
  const { width, length } = sizeOf("roadworks");
  const aside = PARKED_HALF.width - width / 2;
  const along = length / 2 - PARKED_HALF.length;
  thing.keys ??= [{}, {}];
  return [-1, 1].map((end, i) => ({ position: at(aside, end * along), yaw: thing.yaw, key: thing.keys![i] }));
}
/** Which of the two lit windows a machine has. */
const windowOf = (thing: Thing) => Math.floor(thing.look * 1000) % 2;

function instanced(
  geometry: BufferGeometry,
  material: Material,
  capacity: number,
  tinted: boolean,
): InstancedMesh {
  const mesh = new InstancedMesh(geometry, material, capacity);
  mesh.count = 0;
  mesh.frustumCulled = false; // instances stand all round the camera
  mesh.receiveShadow = true;
  // Made with the mesh: the pipeline is keyed by whether instances carry a colour.
  if (tinted) mesh.setColorAt(0, new Color(0xffffff));
  return mesh;
}
