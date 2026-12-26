import {
  type Camera,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  type Object3D,
  type Scene,
  Vector3,
} from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import { GRAPHICS, QUALITY } from "../device";
import type { LocalFrame } from "../geo/frame";
import type { GraphicsSettings } from "../graphics";
import { log, warn } from "../log";
import { type LookPart, postParts } from "./postLook";
import { sharedDraco } from "../render/draco";
import type { LocalCutPoint } from "./buildingCut";
import type { BuildingFacts } from "./districtRules";
import { FacadeRelief, type ShopShade, type ChainBand } from "./facadeRelief";
import { ROOFTOP_DECK_GAP } from "./rooftopAssumptions";
import { planEdging, planThings, rectOf, roofRandom, type RoofItem, type RoofShape } from "./rooftopPlan";
import { hasRooftop } from "./rooftopRules";
import { ROOFTOP_PARTS, ROOFTOP_PART_NAMES, type RooftopPart } from "./rooftopSpec";

/**
 * 屋上の設備: the 塔屋, 室外機, 高置水槽, キュービクル, 冷却塔, 屋上広告の骨組み, 手すり and パラペット on the
 * flat LOD1 roofs, which the expressway looks down on. What a building carries comes from the district
 * rules' facts (rooftopRules.ts), where it stands from the roof's own shape (rooftopPlan.ts), both the
 * same on every load (the gml:id's hash). See knowledge/rooftops.md.
 *
 * How: the near tiles in reach are read a little a frame (Buildings.roofsOf: after the decks' and the
 * landmarks' cuts) and planned once; each part of public/models/rooftop_parts.glb is one InstancedMesh
 * (up to three by distance: with its fittings, plain, and plain without a shadow), refilled with the items near the
 * camera when it has moved, so the draw calls do not grow with the roofs. Why not a BatchedMesh of them all: three's WebGPU backend draws a batch one item at
 * a time. No colliders: nothing drives on a roof.
 */

export type RooftopQuality = GraphicsSettings["rooftops"];

type PartLod = { reach: number; most: number; shadow: boolean };
/**
 * How far a part is drawn (m from the camera), the most at once (the nearest win) and whether it casts
 * a shadow, at the full setting. The reach follows the size: at 720 px and 60° a metre is 1.2 px at
 * 500 m, so a 塔屋 is ~4 px when it goes and a 手すり's bars are long under one.
 */
export const ROOFTOP_LOD: Record<RooftopPart, PartLod> = {
  stair: { reach: 450, most: 1024, shadow: true },
  machine: { reach: 500, most: 1024, shadow: true },
  tank: { reach: 350, most: 512, shadow: true },
  cubicle: { reach: 350, most: 512, shadow: true },
  acLarge: { reach: 300, most: 2048, shadow: true },
  acSmall: { reach: 200, most: 1024, shadow: false },
  cooling: { reach: 450, most: 256, shadow: true },
  billboard: { reach: 450, most: 256, shadow: true },
  rail: { reach: 130, most: 2048, shadow: false },
  parapet: { reach: 250, most: 8192, shadow: false },
};
/**
 * Beyond this (m) a part goes to its part's second mesh, which casts no shadow: the sun's shadow map
 * covers ±140 m round the car (environment.ts), and the shadow pass would still take every instance.
 */
const SHADOW_REACH = 220;
/** Within this (m) a part is drawn with its fans, louvres and bolts; beyond, as `<Node>Far` of the glb. */
const DETAIL_REACH = 80;
/** The 近い setting: this share of the reach, and no 手すり. */
const SIMPLE_REACH = 0.45;

export function rooftopReach(part: RooftopPart, quality: RooftopQuality): number {
  if (quality === "off") return 0;
  const { reach } = ROOFTOP_LOD[part];
  if (quality === "full") return reach;
  return part === "rail" ? 0 : reach * SIMPLE_REACH;
}
const farthest = (quality: RooftopQuality) =>
  Math.max(...ROOFTOP_PART_NAMES.map((part) => rooftopReach(part, quality)));

const EDGING_REACH = Math.max(ROOFTOP_LOD.rail.reach, ROOFTOP_LOD.parapet.reach);
/** Tiles read and roofs planned this far beyond the drawn reach (m), and tiles kept this much farther still. */
const READ_AHEAD = 60;
const KEEP = 250;
/** Main-thread milliseconds a frame may spend reading roofs. */
const READ_BUDGET_MS = 1;
/** And planning what stands on them (at least one roof). */
const PLAN_BUDGET_MS = 0.5;
const FILL_EVERY_MS = 400;
/** The camera's way (m) after which the instances are gathered again. */
const FILL_MOVED_M = 8;
/** A jump in one frame, not the travel accumulated between normal fills. */
const JUMP_M = 32;
const LOOK_EVERY_MS = 500;
/** The decks' cut points lie up to this far apart (deckCuts.ts): a part asks this much round itself. */
const DECK_POINT_GAP = 2.6;

export type RooftopSource = {
  roofTilesNear(point: Vector3, reach: number): Map<Object3D, number>;
  roofsOf(
    scene: Object3D,
    isUsageWanted: (usage: number) => boolean,
  ): Generator<void, Array<{ shape: RoofShape; seed: number; facts: BuildingFacts }>>;
  readonly deckCutCount: number;
  decksNear(x: number, z: number, reach: number): LocalCutPoint[];
};
export type RooftopDeps = {
  source: RooftopSource;
  /** Reuse the measured edges for near façade trim without a second read of the tiles. */
  facadeRelief?: boolean;
  pavement?: (x: number, z: number) => number | null;
  shopShades?: () => readonly ShopShade[];
  chainBands?: () => readonly ChainBand[];
  frame: () => LocalFrame;
  /** ?rooftops=off: nothing is loaded, read or drawn. */
  isOff?: boolean;
  /** The scene of public/models/rooftop_parts.glb (the tests give their own). */
  loadParts?: () => Promise<Object3D>;
};

async function loadPartsModel(): Promise<Object3D> {
  const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
  const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/rooftop_parts.glb`);
  return gltf.scene;
}

/** A roof as one tile gives it, and what stands on it once the camera has come near enough to ask. */
type Roof = {
  seed: number;
  shape: RoofShape;
  facts: BuildingFacts;
  things: RoofItem[] | null;
  edging: RoofItem[] | null;
  /** The middle of the roof's box on the plan, and how far its corners lie from it. */
  x: number;
  z: number;
  reach: number;
  /** What a deck passes over or through, judged at `decks` cut points (−1: not judged as it stands). */
  hidden: Set<RoofItem>;
  decks: number;
};
type Tile = { version: number; roofs: Roof[] };
/** One of a part's meshes: the items from `from` up to `to` metres off. */
type PartMesh = { part: RooftopPart; mesh: InstancedMesh; from: number; to: number };
type Reading = { scene: Object3D; version: number; steps: Generator<void, Roof[]> };

const WHITE = new Color(1, 1, 1);
const UNDERGROUND = new Matrix4().makeTranslation(0, -60, 0);
/** At most one line about the roofs read in this long (ms), however the town streams. */
const LOG_EVERY_MS = 30_000;

export class Rooftops {
  private readonly relief?: FacadeRelief;
  private shades?: ReturnType<NonNullable<RooftopDeps["shopShades"]>>;
  private bands?: readonly ChainBand[];
  /** Debug switch (window.__game.rooftops.enabled): off hides them. */
  enabled = true;
  private meshes: PartMesh[] | null = null;
  private readonly loading: Promise<void>;
  private readonly tiles = new Map<Object3D, Tile>();
  private reading: Reading | null = null;
  private queue: Object3D[] = [];
  private wanted = new Map<Object3D, number>();
  /** One roof a building, chosen among the tiles that hold it. */
  private roofs: Roof[] = [];
  private areRoofsStale = false;
  private plans: Array<{ roof: Roof; d: number; hasEdging: boolean }> = [];
  /** The decks' cut points known at the last frame. */
  private decksSeen = 0;
  private readonly eye = new Vector3();
  private frame: LocalFrame | null = null;
  private isDirty = true;
  private isPrewarming = false;
  private lastFill = -Infinity;
  private lastLook = -Infinity;
  private readonly previousEye = new Vector3(Infinity, 0, Infinity);
  private jumpUntil = -Infinity;
  private readonly filledAt = new Vector3(Infinity, 0, Infinity);
  private quality: RooftopQuality = GRAPHICS.settings.rooftops;
  private readMs = 0;
  private maxReadMs = 0;
  private maxFillMs = 0;
  private tilesRead = 0;
  private lastLog = -Infinity;

  constructor(
    private readonly scene: Scene,
    private readonly deps: RooftopDeps,
  ) {
    const showRelief = deps.facadeRelief && !deps.isOff && !QUALITY.isMobile;
    if (showRelief) this.relief = new FacadeRelief(scene, deps.pavement);
    this.loading = deps.isOff
      ? Promise.resolve()
      : this.load().catch((error: unknown) => warn("rooftop_model_failed", { error: String(error) }));
  }

  private async load(): Promise<void> {
    const parts = await (this.deps.loadParts ?? loadPartsModel)();
    const meshes: PartMesh[] = [];
    for (const part of ROOFTOP_PART_NAMES) {
      const { node } = ROOFTOP_PARTS[part];
      const source = parts.getObjectByName(node);
      if (!source) throw new Error(`rooftop_parts.glb has no ${node}`);
      const { most, shadow } = ROOFTOP_LOD[part];
      const near = postParts(source, { stands: true })[0];
      const simple = parts.getObjectByName(`${node}Far`);
      const far = simple ? postParts(simple, { stands: true })[0] : near;
      const isCasting = shadow && !QUALITY.isMobile;
      const add = ({ geometry, material }: LookPart, from: number, to: number, castShadow: boolean) => {
        const mesh = new InstancedMesh(geometry, material, most);
        mesh.name = `rooftop-${part}`;
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        // Made before anything can draw the mesh: a pipeline built without the colours keeps going without.
        for (let i = 0; i < most; i++) mesh.setColorAt(i, WHITE);
        mesh.instanceColor?.setUsage(DynamicDrawUsage);
        mesh.count = 0;
        mesh.visible = false;
        mesh.frustumCulled = false; // instances stand all round the camera
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        this.scene.add(mesh);
        meshes.push({ part, mesh, from, to });
      };
      const start = simple ? DETAIL_REACH : 0;
      if (simple) add(near, 0, DETAIL_REACH, isCasting);
      if (isCasting) add(far, start, SHADOW_REACH, true);
      add(far, isCasting ? SHADOW_REACH : start, Infinity, false);
    }
    this.meshes = meshes;
    this.isDirty = true;
  }

  /** Resolves once the model has loaded (or failed to: nothing is drawn then). */
  ready(): Promise<void> {
    return this.loading;
  }

  /** Around precompile (main.ts): keeps one of each part underground so its pipelines are built. */
  setPrewarm(on: boolean): void {
    this.isPrewarming = on;
    this.isDirty = true;
    this.lastFill = -Infinity;
    if (!on || !this.isShown) return;
    for (const { mesh } of this.meshes ?? []) {
      mesh.setMatrixAt(0, UNDERGROUND);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.count = 1;
      mesh.visible = true;
    }
  }

  private get isShown(): boolean {
    return this.enabled && this.deps.isOff !== true && this.quality !== "off";
  }

  update(camera: Camera, now: number): void {
    const { meshes } = this;
    if (!meshes) return;
    const { rooftops: quality } = GRAPHICS.settings;
    if (quality !== this.quality) {
      const reloadHouses = this.relief && quality === "full";
      if (reloadHouses) this.forget();
      this.quality = quality;
      this.isDirty = true;
      this.lastLook = -Infinity;
    }
    if (!this.isShown) {
      for (const { mesh } of meshes) mesh.visible = false;
      if (this.relief?.mesh.visible || this.relief?.units.visible || this.relief?.panels.visible)
        this.relief.reset();
      this.forget();
      return;
    }
    this.followFrame();
    const { deckCutCount } = this.deps.source;
    const hasNewDecks = deckCutCount !== this.decksSeen;
    if (hasNewDecks) {
      this.decksSeen = deckCutCount;
      this.isDirty = true;
      this.lastLook = -Infinity; // the decks may have cut buildings read before
    }
    const eye = camera.position;
    const jumped = (eye.x - this.previousEye.x) ** 2 + (eye.z - this.previousEye.z) ** 2 > JUMP_M ** 2;
    this.previousEye.copy(eye);
    if (jumped) {
      this.lastLook = -Infinity;
      this.jumpUntil = now + LOOK_EVERY_MS;
    }
    this.look(eye, now);
    const previousTiles = this.tiles.size;
    this.read();
    const hasMoved = Math.hypot(eye.x - this.filledAt.x, eye.z - this.filledAt.z) > FILL_MOVED_M;
    const shades = this.deps.shopShades?.();
    const bands = this.deps.chainBands?.();
    const mountsChanged = this.shades !== shades || this.bands !== bands;
    this.isDirty ||= mountsChanged;
    this.shades = shades;
    this.bands = bands;
    const isFillDue = jumped || (now - this.lastFill > FILL_EVERY_MS && (hasMoved || this.isDirty));
    // Kerbside and chains publish the destination's mounts after this update. A tile
    // can also take several frames to read. Only the street-facing meshes need to
    // follow those arrivals between fills, without resetting the equipment timer.
    const catchUp =
      now <= this.jumpUntil &&
      this.relief &&
      this.quality === "full" &&
      (mountsChanged || this.tiles.size > previousTiles);
    if (!isFillDue && !catchUp) return;
    const start = performance.now();
    if (isFillDue) {
      this.lastFill = now;
      this.fill(eye, meshes);
    } else this.fillFronts(eye);
    this.maxFillMs = Math.max(this.maxFillMs, performance.now() - start);
  }

  /** Let go of the tiles while nothing is drawn: kept, they would hold geometry the town has dropped. */
  private forget(): void {
    this.tiles.clear();
    this.wanted.clear();
    this.queue = [];
    this.plans = [];
    this.roofs = [];
    this.reading = null;
    this.previousEye.setX(Infinity);
    this.isDirty = true;
    this.lastLook = -Infinity;
  }

  /** The floating origin moved: what is planned moves with it, and a tile being read is read again. */
  private followFrame(): void {
    const frame = this.deps.frame();
    const before = this.frame;
    this.frame = frame;
    const isSame = before === null || before === frame;
    if (isSame) return;
    this.relief?.reset();
    const m = frame.transformFrom(before);
    const p = new Vector3();
    for (const tile of this.tiles.values())
      for (const roof of tile.roofs) {
        const { shape } = roof;
        const { edges, y } = shape;
        for (let e = 0; e < edges.length; e += 2) {
          p.set(edges[e], y, edges[e + 1]).applyMatrix4(m);
          edges[e] = p.x;
          edges[e + 1] = p.z;
        }
        shape.base += p.y - y;
        shape.y = p.y;
        Object.assign(roof, boxOf(shape));
        for (const item of itemsOf(roof)) moveItem(item, m, p);
      }
    if (this.reading) this.queue.unshift(this.reading.scene);
    this.reading = null;
    this.filledAt.setX(Infinity);
    this.isDirty = true;
    this.lastFill = -Infinity;
    this.lastLook = -Infinity;
  }

  /** Which tiles are in reach, twice a second: those new or reshaped are queued, in the order given (nearest first). */
  private look(eye: Vector3, now: number): void {
    const isDue = now - this.lastLook > LOOK_EVERY_MS;
    if (!isDue) return;
    this.lastLook = now;
    this.eye.copy(eye);
    const { source } = this.deps;
    const reach = farthest(this.quality) + READ_AHEAD;
    const kept = source.roofTilesNear(eye, reach + KEEP);
    for (const [scene, { version }] of this.tiles) {
      // A tile whose buildings were cut since goes at once: its things would hang where the roofs were.
      if (kept.get(scene) === version) continue;
      this.tiles.delete(scene);
      this.areRoofsStale = true;
      this.isDirty = true;
    }
    this.wanted = source.roofTilesNear(eye, reach);
    const isReadingStale =
      this.reading !== null && this.wanted.get(this.reading.scene) !== this.reading.version;
    if (isReadingStale) this.reading = null;
    this.queue = [...this.wanted.keys()].filter(
      (scene) => !this.tiles.has(scene) && this.reading?.scene !== scene,
    );
    this.chooseRoofs();
    this.listPlans();
    this.logRead(now);
  }

  /** Read and plan the queued tiles' roofs within the frame's budget. */
  private read(): void {
    const start = performance.now();
    while (performance.now() - start < READ_BUDGET_MS) {
      this.reading ??= this.nextReading();
      if (!this.reading) break;
      const { scene, version, steps } = this.reading;
      const result = this.stepOf(steps);
      if (!result.done) continue;
      this.reading = null;
      this.tiles.set(scene, { version, roofs: result.value });
      this.tilesRead++;
      this.areRoofsStale = true;
      this.isDirty = true;
    }
    this.plan();
    const ms = performance.now() - start;
    this.readMs += ms;
    this.maxReadMs = Math.max(this.maxReadMs, ms);
  }

  /** One step; a tile that cannot be read keeps bare roofs (this runs in the frame: it must not throw). */
  private stepOf(steps: Reading["steps"]): IteratorResult<void, Roof[]> {
    try {
      return steps.next();
    } catch (error) {
      warn("rooftop_read_failed", { error: String(error) });
      return { done: true, value: [] };
    }
  }

  private nextReading(): Reading | null {
    const scene = this.queue.shift();
    if (!scene) return null;
    return { scene, version: this.wanted.get(scene) ?? 0, steps: this.roofSteps(scene) };
  }

  private *roofSteps(scene: Object3D): Generator<void, Roof[]> {
    const found = yield* this.deps.source.roofsOf(
      scene,
      this.relief && this.quality === "full" ? () => true : hasRooftop,
    );
    return found.map((roof) => ({
      ...roof,
      // A measured upper mesh already carries its penthouses and parapets.
      // The podium beneath it is still needed by the street-facing trim.
      things: roof.shape.measuredHeight || roof.shape.canopyHeight ? [] : null,
      edging: roof.shape.measuredHeight || roof.shape.canopyHeight ? [] : null,
      hidden: new Set(),
      decks: -1,
      ...boxOf(roof.shape),
    }));
  }

  /** One copy a building, by what it holds and not by which tile came first: the most edges, then the largest. */
  private chooseRoofs(): void {
    if (!this.areRoofsStale) return;
    this.areRoofsStale = false;
    const best = new Map<number, Roof>();
    for (const tile of this.tiles.values())
      for (const roof of tile.roofs) {
        const other = best.get(roof.seed);
        const isBetter =
          !other ||
          roof.shape.edges.length > other.shape.edges.length ||
          (roof.shape.edges.length === other.shape.edges.length && roof.shape.area > other.shape.area);
        if (isBetter) best.set(roof.seed, roof);
      }
    this.roofs = [...best.values()];
    this.listPlans();
  }

  /** The roofs in reach with something still to plan, the nearest last (plan() takes them from the end). */
  private listPlans(): void {
    const reach = farthest(this.quality) + READ_AHEAD;
    const edgingReach = (this.quality === "full" ? EDGING_REACH : EDGING_REACH * SIMPLE_REACH) + READ_AHEAD;
    const waiting: Array<{ roof: Roof; d: number; hasEdging: boolean }> = [];
    for (const roof of this.roofs) {
      const d = Math.hypot(roof.x - this.eye.x, roof.z - this.eye.z) - roof.reach;
      const hasEdging = d < edgingReach;
      const isWaiting = (d < reach && !roof.things) || (hasEdging && !roof.edging);
      if (isWaiting) waiting.push({ roof, d, hasEdging });
    }
    this.plans = waiting.toSorted((a, b) => b.d - a.d);
  }

  /**
   * Put the things on the roofs that have come into reach, the nearest first. On a budget of its own:
   * sharing the reading's, no roof was planned until every tile had been read (Fable's review).
   */
  private plan(): void {
    this.chooseRoofs();
    const start = performance.now();
    while (this.plans.length > 0) {
      const { roof, hasEdging } = this.plans.pop()!;
      const { shape, facts, seed } = roof;
      roof.things ??= planThings(shape, facts, seed);
      if (hasEdging) roof.edging ??= planEdging(shape, facts, seed);
      roof.decks = -1;
      this.isDirty = true;
      const isOverBudget = performance.now() - start > PLAN_BUDGET_MS;
      if (isOverBudget) return;
    }
  }

  /** Leave out what an expressway deck passes over or through: judged again when more decks are known. */
  private judgeDecks(roof: Roof): void {
    const { source } = this.deps;
    const known = source.deckCutCount;
    const isBare = !roof.things && !roof.edging;
    if (roof.decks === known || isBare) return;
    roof.decks = known;
    roof.hidden.clear();
    const points = known === 0 ? [] : source.decksNear(roof.x, roof.z, roof.reach + DECK_POINT_GAP);
    if (points.length === 0) return;
    let isRoomHidden = false;
    for (const item of itemsOf(roof)) {
      const near = points.filter((p) => isBeside(item, p.x, p.z, DECK_POINT_GAP));
      const top = item.y + ROOFTOP_PARTS[item.part].size[1] * item.sy;
      const isOnRoom = item.part === "tank" && item.y > roof.shape.y + 0.01;
      const isHidden = standsIntoDeck(near, item.y, top) || (isOnRoom && isRoomHidden);
      if (!isHidden) continue;
      roof.hidden.add(item);
      // The 塔屋 comes before the tank on it (rooftopPlan.ts): the tank goes with it, or it would float.
      isRoomHidden ||= item.part === "stair" || item.part === "machine";
    }
  }

  private fillFronts(eye: Vector3): void {
    if (this.relief) {
      const detailed = this.quality === "full";
      if (detailed) {
        const source = this.deps.source;
        this.relief.fill(
          eye,
          this.roofs,
          (roof) =>
            source.deckCutCount > 0 &&
            standsIntoDeck(
              source.decksNear(roof.x, roof.z, roof.reach + DECK_POINT_GAP + 1),
              roof.shape.base,
              roof.shape.y,
            ),
          this.shades,
          this.bands,
        );
      } else this.relief.reset();
    }
  }

  /** Write the items in reach into the parts' instances, the nearest first when there are too many. */
  private fill(eye: Vector3, meshes: readonly PartMesh[]): void {
    this.filledAt.copy(eye);
    this.isDirty = false;
    this.chooseRoofs();
    this.fillFronts(eye);
    const reach = Object.fromEntries(
      ROOFTOP_PART_NAMES.map((part) => [part, rooftopReach(part, this.quality)]),
    ) as Record<RooftopPart, number>;
    const near = new Map<RooftopPart, Array<{ d: number; item: RoofItem; seed: number }>>(
      ROOFTOP_PART_NAMES.map((part) => [part, []]),
    );
    const gather = (roof: Roof, items: readonly RoofItem[]) => {
      for (const item of items) {
        const d = Math.hypot(item.x - eye.x, item.z - eye.z);
        const isDrawn = d < reach[item.part] && !roof.hidden.has(item);
        if (isDrawn) near.get(item.part)!.push({ d, item, seed: roof.seed });
      }
    };
    const most = farthest(this.quality);
    for (const roof of this.roofs) {
      const d = Math.hypot(roof.x - eye.x, roof.z - eye.z) - roof.reach;
      if (d > most) continue;
      this.judgeDecks(roof);
      if (roof.things) gather(roof, roof.things);
      if (roof.edging && d < EDGING_REACH) gather(roof, roof.edging);
    }
    const m = new Matrix4();
    const colour = new Color();
    for (const { part, mesh, from, to } of meshes) {
      const list = near.get(part)!.filter(({ d }) => d >= from && d < to);
      if (list.length > ROOFTOP_LOD[part].most) list.sort((a, b) => a.d - b.d);
      const n = Math.min(list.length, ROOFTOP_LOD[part].most);
      for (let i = 0; i < n; i++) {
        mesh.setMatrixAt(i, itemMatrix(list[i].item, m));
        mesh.setColorAt(i, shadeOf(part, list[i].seed, colour));
      }
      const isStandIn = n === 0 && this.isPrewarming;
      if (isStandIn) mesh.setMatrixAt(0, UNDERGROUND);
      mesh.count = isStandIn ? 1 : n;
      mesh.visible = mesh.count > 0;
      if (mesh.count === 0) continue;
      for (const [data, size] of [[mesh.instanceMatrix, 16] as const, [mesh.instanceColor!, 3] as const]) {
        data.clearUpdateRanges();
        data.addUpdateRange(0, mesh.count * size);
        data.needsUpdate = true;
      }
    }
  }

  /** What stands now, for the checks, the notes and the console. */
  stats(): {
    tiles: number;
    pending: number;
    roofs: number;
    planned: number;
    items: Record<string, number>;
    hidden: number;
    drawn: Record<string, number>;
    triangles: number;
    readMs: number;
    maxReadMs: number;
    maxFillMs: number;
  } {
    const items: Record<string, number> = Object.fromEntries(ROOFTOP_PART_NAMES.map((p) => [p, 0]));
    const drawn: Record<string, number> = { ...items };
    let hidden = 0;
    let planned = 0;
    for (const roof of this.roofs) {
      hidden += roof.hidden.size;
      if (roof.things) planned++;
      for (const item of itemsOf(roof)) items[item.part]++;
    }
    let triangles = 0;
    for (const { part, mesh } of this.meshes ?? []) {
      const count = mesh.visible ? mesh.count : 0;
      drawn[part] += count;
      triangles += (count * (mesh.geometry.index?.count ?? mesh.geometry.getAttribute("position").count)) / 3;
    }
    const relief = this.relief?.mesh;
    const hasTrim = relief?.visible;
    if (hasTrim) {
      drawn.facadeRelief = relief.count;
      triangles += (relief.count * relief.geometry.index!.count) / 3;
    }
    const signs = this.relief?.panels;
    if (signs?.visible) {
      drawn.shopFascia = signs.count;
      triangles += signs.count * 12;
    }
    const units = this.relief?.units;
    if (units?.visible) {
      drawn.wallAircon = units.count;
      const count = units.geometry.index?.count ?? units.geometry.getAttribute("position").count;
      triangles += (units.count * count) / 3;
    }
    const { tiles, queue, reading, roofs, readMs, maxReadMs, maxFillMs } = this;
    const pending = queue.length + (reading ? 1 : 0);
    return {
      tiles: tiles.size,
      pending,
      roofs: roofs.length,
      planned,
      items,
      hidden,
      drawn,
      triangles,
      readMs,
      maxReadMs,
      maxFillMs,
    };
  }

  /** The roofs planned and what stands on them, read-only, for the headless checks. */
  list(): Array<{ seed: number; shape: RoofShape; items: RoofItem[]; hidden: ReadonlySet<RoofItem> }> {
    return this.roofs
      .filter((roof) => roof.things !== null)
      .map((roof) => ({ seed: roof.seed, shape: roof.shape, items: itemsOf(roof), hidden: roof.hidden }));
  }

  private logRead(now: number): void {
    const isBusy = this.queue.length > 0 || this.reading !== null || this.isDirty;
    const isDue = this.tilesRead > 0 && now - this.lastLog > LOG_EVERY_MS;
    if (isBusy || !isDue) return;
    this.lastLog = now;
    const { tiles, roofs, planned, items, hidden, readMs, maxReadMs, maxFillMs } = this.stats();
    log("rooftops_read", {
      tiles,
      tilesRead: this.tilesRead,
      roofs,
      planned,
      items,
      hidden,
      readMs,
      maxReadMs,
      maxFillMs,
    });
    this.tilesRead = 0;
    this.readMs = 0;
    this.maxReadMs = 0;
    this.maxFillMs = 0;
  }
}

/**
 * Whether something from `foot` up to `top` stands in or under a deck at one of `points` (its soffit y
 * and its road's `top`). A roof well over the road spans the deck, as buildingCut.ts takes it.
 */
export function standsIntoDeck(points: readonly LocalCutPoint[], foot: number, top: number): boolean {
  const { under, over } = ROOFTOP_DECK_GAP.value;
  return points.some((p) => top > p.y - under && foot < p.top + over);
}

function boxOf({ edges }: RoofShape): { x: number; z: number; reach: number } {
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let e = 0; e < edges.length; e += 2) {
    x0 = Math.min(x0, edges[e]);
    x1 = Math.max(x1, edges[e]);
    z0 = Math.min(z0, edges[e + 1]);
    z1 = Math.max(z1, edges[e + 1]);
  }
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, reach: Math.hypot(x1 - x0, z1 - z0) / 2 };
}

const itemsOf = (roof: Roof): RoofItem[] => [...(roof.things ?? []), ...(roof.edging ?? [])];

function moveItem(item: RoofItem, m: Matrix4, p: Vector3): void {
  p.set(item.x, item.y, item.z).applyMatrix4(m);
  item.x = p.x;
  item.y = p.y;
  item.z = p.z;
  p.set(item.ux, 0, item.uz).transformDirection(m);
  const length = Math.hypot(p.x, p.z);
  item.ux = p.x / length;
  item.uz = p.z / length;
}

/** Whether (x, z) lies within `gap` of the item's rectangle (not of its circle: a パラペット is as long as its wall). */
function isBeside(item: RoofItem, x: number, z: number, gap: number): boolean {
  const { x: cx, z: cz, ux, uz, hx, hz } = rectOf(item);
  const [dx, dz] = [x - cx, z - cz];
  return Math.abs(dx * ux + dz * uz) <= hx + gap && Math.abs(-dx * uz + dz * ux) <= hz + gap;
}

/** X along the item's long side, Y up, Z its front. */
export function itemMatrix(item: RoofItem, into: Matrix4): Matrix4 {
  const { x, y, z, ux, uz, sx, sy, sz } = item;
  return into.set(ux * sx, 0, -uz * sz, x, 0, sy, 0, y, uz * sx, 0, ux * sz, z, 0, 0, 0, 1);
}

/** Painted walls differ from building to building; the makers' cabinets hardly do. */
const SHADES = [0xffffff, 0xf2e6d2, 0xd9dde0, 0xc9b9a6, 0xe9e4da, 0xb9bcbe].map((hex) => new Color(hex));
const PAINTED = new Set<RooftopPart>(["stair", "machine", "parapet"]);
/** Every part is dimmed by a building's own wear: least + range × its draw. */
const WORN = { least: 0.82, range: 0.18 } as const;
/** The building's draws (roofRandom's k) that pick a painted part's shade and every part's wear. */
const SHADE_DRAW = 20;
const WEAR_DRAW = 21;

function shadeOf(part: RooftopPart, seed: number, into: Color): Color {
  const worn = WORN.least + WORN.range * roofRandom(seed, WEAR_DRAW);
  const isPainted = PAINTED.has(part);
  if (isPainted) into.copy(SHADES[Math.floor(roofRandom(seed, SHADE_DRAW) * SHADES.length)]);
  else into.copy(WHITE);
  return into.multiplyScalar(worn);
}
