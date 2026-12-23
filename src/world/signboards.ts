import {
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  type Camera,
  DataArrayTexture,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  type Object3D,
  type Quaternion,
  type Scene,
  SRGBColorSpace,
  Vector3,
} from "../gpu";
import { mergeGeometries } from "../gpu";
import { attribute, mix, step, texture, uv, vec3 } from "../gpu/shader";
import { MeshStandardNodeMaterial } from "../gpu";
import sheetUrl from "../../assets/signboards/textures/signboards.png?url";
import { GRAPHICS, QUALITY } from "../device";
import type { LocalFrame } from "../geo/frame";
import type { GraphicsSettings } from "../graphics";
import { log, warn } from "../log";
import { isShopOpen } from "./districtRules";
import { facadeUniforms } from "./facade";
import type { SignWalls } from "./signWalls";
import { SIGNBOARD_SIZE } from "./signboardAssumptions";
import {
  faceOf,
  explainWalls,
  hoursShift,
  kindsOf,
  panelsOf,
  planColumns,
  SIGN_SKIPS,
  SignSurroundings,
  type SignColumn,
  type SignObstacle,
  type SignSkip,
  type SignStreet,
  type Wall,
  type WireLine,
} from "./signboardPlan";
import { bleached, weatheredColour } from "./streetWear";
import { SIGNBOARD_SHEET, SIGNBOARD_SHOPS } from "./signboardShops";

/**
 * 袖看板: the tall lit signs standing out over the street from the walls of 雑居ビル and shops, one a
 * storey. Which buildings carry them comes from the district rules (districtRules.ts signboardRule,
 * worked out in the façade worker with the walls: signWalls.ts), where they hang from the streets
 * (signboardPlan.ts). See knowledge/signboards.md.
 *
 * How it is drawn: one InstancedMesh of one box with its two arms, refilled with the signs near the
 * camera, its faces layers of one texture array, so every sign in sight is one draw call (and one a
 * shadow map). Why not one mesh a tile: a street shows signs of a handful of tiles, each of which
 * would be a draw call of its own, and the refill is a fraction of a millisecond. Why no far
 * model: at the distance they stop (SIGNBOARD_LOD) a sign is under two pixels wide, and the mip chain
 * has long averaged its face to one colour.
 *
 * No colliders: the lowest edge is 4.5 m over the road (the 建築限界), above everything that drives.
 */

export type SignboardQuality = GraphicsSettings["signboards"];

/** Per quality: how far signs are drawn (m from the camera) and the most at once (the nearest win). */
export const SIGNBOARD_LOD: Record<SignboardQuality, { reach: number; most: number }> = {
  full: { reach: 350, most: 4096 },
  simple: { reach: 140, most: 768 },
  off: { reach: 0, most: 0 },
};

/**
 * Radiance of a lit white face over its albedo at night. Why under the shop band's signs (1.6): those are
 * plain colours, while at 1.5 a white face bloomed over its own lettering (新宿通り, 19:30).
 */
const GLOW = 0.95;
/** Buildings placed this far beyond the drawn reach (m), so a sign is ready as it comes in. */
const PLACE_AHEAD = 60;
/** Main-thread milliseconds a frame may spend placing (at least one building a frame). */
const PLACE_BUDGET_MS = 1;
/** Within this of the camera the colliders are there to tell whether a neighbour stands in the sign. */
const OPEN_CHECK_M = 200;

/**
 * The two arms back to the wall: their heights up the sign and their section (`tall` a share of the sign's
 * height, `deep` metres along the wall), and how far past the narrowest sign's gap they reach and into the
 * box they start (shares of the sign's width). Named for the Mac edition, which reads them
 * (native/SignboardRules.cmake).
 */
const ARM_HEIGHTS = [0.12, 0.88];
const ARM = { tall: 0.03, deep: 0.08, past: 0.04, into: 0.02 };
/** The casing's and the arms' colours (linear). */
const CASING = { r: 0.32, g: 0.32, b: 0.33 };
const ARM_COLOUR = { r: 0.08, g: 0.08, b: 0.085 };

/** Vertex attribute: 0 the lit faces, 1 the casing, 2 the arms. Instance attribute: layer, lit. */
const PART = "signPart";
const FACE = "signFace";

export type SignboardDeps = {
  /** The near town's walls by tile, and a count of its changes (buildings.ts). */
  source: {
    readonly signTiles: ReadonlyMap<Object3D, readonly SignWalls[]>;
    readonly signTilesVersion: number;
  };
  groundAt: (x: number, z: number) => number | null;
  /** Open ground at (x, z) on `g`, not inside a building (a ray down onto the colliders). */
  isOpen: (x: number, z: number, g: number) => boolean;
  /** The PLATEAU building at (x, z) is not drawn (a landmark or a cut stands there). */
  isHidden: (x: number, z: number) => boolean;
  frame: () => LocalFrame;
  /** ?signboards=off: nothing is loaded or placed. */
  isOff?: boolean;
};

type Site = {
  seed: number;
  /** The tiles holding the building (a coarse parent and its own, or two on a border), with its walls in each. */
  copies: Map<Object3D, Copy>;
  /** The copy its signs hang by: bestCopy(). */
  copy: Copy;
  /** A corner of it in the local frame (m). */
  x: number;
  y: number;
  z: number;
  /** The plan it was placed by (`generation`), 0 before any. */
  placedBy: number;
  columns: Column[];
  skip: SignSkip | null;
};
/** A building's walls as one tile holds them: the arrays and its index in them. */
type Copy = { walls: SignWalls; at: number };
type Column = SignColumn & {
  index: number;
  /** The building's foot (y) at the wall. */
  base: number;
  hidden: boolean;
  panels: Panel[];
  /** Street height the panels were cut for (null: not known yet). */
  street: number | null;
};
type Panel = { bottom: number; top: number; face: number; shift: number };

export class Signboards {
  /** Debug switch (window.__game.signboards.enabled): off hides them. */
  enabled = true;
  private hiddenUntil = -Infinity;
  private readonly mesh: InstancedMesh;
  private readonly faces: InstancedBufferAttribute;
  private readonly kinds = kindsOf(SIGNBOARD_SHOPS);
  private readonly sites = new Map<number, Site>();
  private readonly byTile = new Map<Object3D, number[]>();
  private tilesVersion = -1;
  private around: SignSurroundings | null = null;
  /** Counts the plans: a site placed by an older one is placed again, its signs standing meanwhile. */
  private generation = 0;
  private isPrewarming = false;
  private lastFill = -Infinity;
  // Between the street lights' (from -Infinity) and the poles' (half a period later): the three look at
  // the ground and the colliders in different frames.
  private lastSettle = performance.now() - 500;
  private readonly filledAt = new Vector3(Infinity, 0, Infinity);
  private filledHour = -1;
  private filledDayOff = -1;
  private isDirty = true;
  private quality: SignboardQuality = GRAPHICS.settings.signboards;
  private pending = 0;
  /** Where every building in reach was last found placed: nothing to look for until the eye moves on. */
  private readonly placedAt = new Vector3(Infinity, 0, Infinity);
  private hasLoggedPlan = true;
  private placeMs = 0;
  private readonly loadArt: () => Promise<void>;
  private loading: Promise<void> | null = null;
  private hasArt = false;

  constructor(
    scene: Scene,
    private readonly deps: SignboardDeps,
  ) {
    const geometry = signGeometry();
    const most = SIGNBOARD_LOD.full.most;
    // On the geometry before anything can draw it: a pipeline built without the attribute keeps a
    // constant 0 for it for good (signFaceMaterial.ts attachFaceLayers).
    this.faces = new InstancedBufferAttribute(new Float32Array(most * 2), 2);
    geometry.setAttribute(FACE, this.faces);
    const art = faceTexture();
    this.mesh = new InstancedMesh(geometry, signMaterial(art.texture), most);
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false; // instances stand all round the camera
    this.mesh.castShadow = !QUALITY.isMobile;
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
    this.loadArt = art.load;
    this.startLoading();
  }

  /** Fetch the artwork once it is wanted (画質 なし and ?signboards=off never ask for it). */
  private startLoading(): void {
    const isUnwanted = this.deps.isOff === true || this.quality === "off" || this.loading !== null;
    if (isUnwanted) return;
    this.loading = this.loadArt().then(
      () => {
        this.hasArt = true;
      },
      // Plain white boxes would be worse than no signs: hasArt stays false.
      (error: unknown) => warn("signboard_texture_failed", { error: String(error) }),
    );
  }

  /** Resolves once the artwork has loaded (or failed to). */
  ready(): Promise<void> {
    return this.loading ?? Promise.resolve();
  }

  /** The streets to hang over and what to keep clear of; every sign is placed again (null: none). */
  setStreets(
    graph: SignStreet | null,
    obstacles: readonly SignObstacle[] = [],
    wires: readonly WireLine[] = [],
    isPaving?: (x: number, z: number) => boolean,
  ): void {
    this.around = graph ? new SignSurroundings(graph, obstacles, wires, isPaving) : null;
    this.placedAt.setX(Infinity);
    this.generation++;
    this.hasLoggedPlan = graph === null;
    this.placeMs = 0;
    if (graph) return;
    for (const site of this.sites.values()) site.columns = [];
    this.isDirty = true;
  }

  /** Around precompile (main.ts): keeps one sign underground so its pipelines are built. */
  setPrewarm(on: boolean): void {
    this.isPrewarming = on;
    this.isDirty = true;
    this.lastFill = -Infinity;
    if (!on) return;
    this.mesh.setMatrixAt(0, new Matrix4().makeTranslation(0, -60, 0));
    this.mesh.count = 1;
    this.mesh.visible = this.isShown;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Hide the signs for the next `ms` (the review views' hide, called every frame). */
  suppress(ms = 250): void {
    this.hiddenUntil = performance.now() + ms;
  }

  private get isShown(): boolean {
    return this.enabled && this.hasArt && this.quality !== "off" && performance.now() > this.hiddenUntil;
  }

  update(camera: Camera, now: number): void {
    const quality = GRAPHICS.settings.signboards;
    if (quality !== this.quality) {
      this.quality = quality;
      this.placedAt.setX(Infinity);
      this.isDirty = true;
      this.startLoading();
    }
    const isIdle = this.deps.isOff === true || quality === "off";
    if (isIdle) {
      this.mesh.visible = false;
      return;
    }
    this.syncTiles();
    const eye = camera.position;
    const lod = SIGNBOARD_LOD[this.quality];
    this.place(eye, lod.reach + PLACE_AHEAD);
    const isSettleDue = now - this.lastSettle > 2000;
    if (isSettleDue) {
      this.lastSettle = now;
      this.settle(eye, lod.reach + PLACE_AHEAD);
    }
    const hour = facadeUniforms.uHour.value;
    const dayOff = facadeUniforms.uDayOff.value;
    // A shop opens or shuts to the minute: the lights are judged again once a game minute.
    const hasHourMoved = Math.abs(hour - this.filledHour) > 1 / 60 || dayOff !== this.filledDayOff;
    const hasMoved = Math.hypot(eye.x - this.filledAt.x, eye.z - this.filledAt.z) > 6;
    const isFillDue = now - this.lastFill > 400 && (hasMoved || hasHourMoved || this.isDirty);
    if (isFillDue) {
      this.lastFill = now;
      this.fill(eye, hour, dayOff > 0.5);
    }
    this.mesh.visible = this.isShown && this.mesh.count > 0;
  }

  /** Take up the tiles loaded and let go of those dropped since the last frame. */
  private syncTiles(): void {
    const { signTiles, signTilesVersion } = this.deps.source;
    const isCurrent = signTilesVersion === this.tilesVersion;
    if (isCurrent) return;
    this.tilesVersion = signTilesVersion;
    this.placedAt.setX(Infinity);
    for (const [tile, seeds] of this.byTile) {
      if (signTiles.has(tile)) continue;
      this.byTile.delete(tile);
      for (const seed of seeds) {
        const site = this.sites.get(seed);
        if (!site) continue;
        site.copies.delete(tile);
        const isStillHeld = site.copies.size > 0;
        if (isStillHeld) {
          this.chooseCopy(site);
          continue;
        }
        this.sites.delete(seed);
        this.isDirty ||= site.columns.length > 0;
      }
    }
    for (const [tile, list] of signTiles) {
      if (this.byTile.has(tile)) continue;
      const seeds: number[] = [];
      for (const walls of list)
        for (let at = 0; at < walls.seed.length; at++) {
          const seed = walls.seed[at];
          seeds.push(seed);
          const known = this.sites.get(seed);
          if (known) {
            known.copies.set(tile, { walls, at });
            this.chooseCopy(known);
          } else this.sites.set(seed, this.siteOf(tile, { walls, at }));
        }
      this.byTile.set(tile, seeds);
    }
  }

  /** Hang by the best copy there is now; a change of copy places the building again. */
  private chooseCopy(site: Site): void {
    const best = bestCopy([...site.copies.values()]);
    const isSame = isSameCopy(best, site.copy);
    site.copy = best;
    if (isSame) return;
    site.placedBy = 0;
    this.placedAt.setX(Infinity);
  }

  private siteOf(tile: Object3D, copy: Copy): Site {
    const { walls, at } = copy;
    const site: Site = {
      seed: walls.seed[at],
      copies: new Map([[tile, copy]]),
      copy,
      x: 0,
      y: 0,
      z: 0,
      placedBy: 0,
      columns: [],
      skip: null,
    };
    const e = walls.start[at] * 6;
    const corner = new Vector3(walls.edges[e], walls.edges[e + 1], walls.edges[e + 2]);
    corner.applyMatrix4(this.deps.frame().ecefToLocal);
    site.x = corner.x;
    site.y = corner.y;
    site.z = corner.z;
    return site;
  }

  /** Hang the signs of the buildings in reach the current streets have not placed, a few a frame. */
  private place(eye: Vector3, reach: number): void {
    const around = this.around;
    if (!around) return;
    const hasMoved = Math.hypot(eye.x - this.placedAt.x, eye.z - this.placedAt.z) > PLACE_AHEAD / 4;
    const isSettled = this.pending === 0 && !hasMoved;
    if (isSettled) return;
    const start = performance.now();
    let left = 0;
    let isOverBudget = false;
    for (const site of this.sites.values()) {
      const isPlaced = site.placedBy === this.generation;
      if (isPlaced) continue;
      const isOutOfReach = Math.hypot(site.x - eye.x, site.z - eye.z) > reach;
      if (isOutOfReach) continue;
      left++;
      if (isOverBudget) continue;
      this.placeSite(site, around, eye);
      left--;
      isOverBudget = performance.now() - start > PLACE_BUDGET_MS;
    }
    this.placeMs += performance.now() - start;
    this.pending = left;
    this.placedAt.copy(eye);
    const isPlanDone = left === 0 && !this.hasLoggedPlan && this.sites.size > 0;
    if (!isPlanDone) return;
    this.hasLoggedPlan = true;
    this.logPlan();
  }

  /** The site's walls in the local frame, and its foot (the lowest y of their bottom edges). */
  private wallsOf(site: Site): { walls: Wall[]; base: number } {
    const { walls: w, at } = site.copy;
    const m = this.deps.frame().ecefToLocal;
    const walls: Wall[] = [];
    const a = new Vector3();
    const b = new Vector3();
    let base = Infinity;
    for (let k = w.start[at]; k < w.start[at + 1]; k++) {
      a.fromArray(w.edges, k * 6).applyMatrix4(m);
      b.fromArray(w.edges, k * 6 + 3).applyMatrix4(m);
      walls.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
      base = Math.min(base, a.y, b.y);
    }
    return { walls, base };
  }

  private placeSite(site: Site, around: SignSurroundings, eye: Vector3): void {
    const { walls: w, at } = site.copy;
    const isOpenKnown = Math.hypot(site.x - eye.x, site.z - eye.z) < OPEN_CHECK_M;
    const before = site.columns;
    const { walls, base } = this.wallsOf(site);
    const plan = planColumns({ seed: site.seed, columns: w.columns[at], zone: w.zone[at], walls }, around);
    site.placedBy = this.generation;
    site.skip = plan.skip;
    site.columns = plan.columns.map((column, index) => ({
      ...column,
      index,
      base,
      // What blocked the same spot still does: not shown until settle finds out again.
      hidden: before.some((c) => c.hidden && Math.hypot(c.x - column.x, c.z - column.z) < 0.5),
      panels: [],
      street: null,
    }));
    for (const column of site.columns) {
      const isKeptHidden = column.hidden && !isOpenKnown;
      this.seat(site, column, isOpenKnown);
      column.hidden ||= isKeptHidden;
    }
    this.isDirty = true;
  }

  /** Cut a column's signs for the ground under it, and hide it where its building or its room is gone. */
  private seat(site: Site, column: Column, isOpenKnown = false): void {
    const { seed } = site;
    const { walls: w, at } = site.copy;
    // A little inside the wall: whether the building itself is left out.
    const isGone = this.deps.isHidden(column.x - column.ox * 0.5, column.z - column.oz * 0.5);
    const out = SIGNBOARD_SIZE.value.wallGap + column.width;
    const tipX = column.x + column.ox * out;
    const tipZ = column.z + column.oz * out;
    const ground = this.deps.groundAt(tipX, tipZ);
    const isBlocked = isOpenKnown && ground !== null && !this.deps.isOpen(tipX, tipZ, ground);
    const hidden = isGone || isBlocked;
    if (hidden !== column.hidden) this.isDirty = true;
    column.hidden = hidden;
    const isGroundKept =
      ground === null || (column.street !== null && Math.abs(ground - column.street) < 0.05);
    if (isGroundKept) return;
    column.street = ground;
    const zone = w.zone[at];
    const building = { seed, zone, panels: w.panels[at], storeyM: w.storeyM[at], tallM: w.tallM[at] };
    column.panels = panelsOf(building, column.index, column.base, ground).map(({ storey, bottom, top }) => ({
      bottom,
      top,
      face: faceOf(building, column.index, storey, SIGNBOARD_SHOPS),
      shift: hoursShift(seed, column.index, storey),
    }));
    this.isDirty = true;
  }

  /** The ground, the neighbours and the landmarks stream in after the streets: seat the columns on them. */
  private settle(eye: Vector3, reach: number): void {
    for (const site of this.sites.values()) {
      if (site.columns.length === 0) continue;
      const d = Math.hypot(site.x - eye.x, site.z - eye.z);
      if (d > reach) continue;
      // Beyond the colliders' reach nothing new is known of the room: what was found stays.
      const isOpenKnown = d < OPEN_CHECK_M;
      for (const column of site.columns) {
        if (!isOpenKnown && column.hidden) continue;
        this.seat(site, column, isOpenKnown);
      }
    }
  }

  /** Write the signs in reach into the instances, the nearest first when there are too many. */
  private fill(eye: Vector3, hour: number, isDayOff: boolean): void {
    this.filledAt.copy(eye);
    this.filledHour = hour;
    this.filledDayOff = isDayOff ? 1 : 0;
    this.isDirty = false;
    const lod = SIGNBOARD_LOD[this.quality];
    const near: Array<{ d: number; column: Column }> = [];
    for (const site of this.sites.values())
      for (const column of site.columns) {
        const d = Math.hypot(column.x - eye.x, column.z - eye.z);
        const isDrawn = !column.hidden && column.panels.length > 0 && d < lod.reach;
        if (isDrawn) near.push({ d, column });
      }
    const total = near.reduce((n, { column }) => n + column.panels.length, 0);
    if (total > lod.most) near.sort((a, b) => a.d - b.d);
    const m = new Matrix4();
    const { wallGap } = SIGNBOARD_SIZE.value;
    let n = 0;
    for (const { column } of near) {
      const { x, z, ox, oz, width } = column;
      for (const p of column.panels) {
        if (n >= lod.most) break;
        const height = p.top - p.bottom;
        // Columns: out of the wall × width, up × height, along the wall (out × up).
        m.set(
          ox * width,
          0,
          -oz,
          x + ox * wallGap,
          0,
          height,
          0,
          p.bottom,
          oz * width,
          0,
          ox,
          z + oz * wallGap,
          0,
          0,
          0,
          1,
        );
        this.mesh.setMatrixAt(n, m);
        const isLit = isShopOpen(this.kinds[p.face], hour, isDayOff, p.shift);
        this.faces.setXY(n, p.face, isLit ? 1 : 0);
        n++;
      }
    }
    const isStandIn = n === 0 && this.isPrewarming;
    if (isStandIn) this.mesh.setMatrixAt(0, m.makeTranslation(0, -60, 0));
    this.mesh.count = isStandIn ? 1 : n;
    for (const [data, size] of [[this.mesh.instanceMatrix, 16] as const, [this.faces, 2] as const]) {
      data.clearUpdateRanges();
      data.addUpdateRange(0, Math.max(1, this.mesh.count) * size);
      data.needsUpdate = true;
    }
  }

  /**
   * Moves what hangs to the new frame. The streets known so far are in the old one: nothing is placed by
   * them until setStreets brings the new frame's.
   */
  reanchor(matrix: Matrix4, rotation: Quaternion): void {
    this.around = null;
    const p = new Vector3();
    for (const site of this.sites.values()) {
      p.set(site.x, site.y, site.z).applyMatrix4(matrix);
      site.x = p.x;
      site.y = p.y;
      site.z = p.z;
      for (const column of site.columns) {
        p.set(column.x, column.base, column.z).applyMatrix4(matrix);
        const lift = p.y - column.base;
        column.x = p.x;
        column.z = p.z;
        column.base = p.y;
        if (column.street !== null) column.street += lift;
        for (const panel of column.panels) {
          panel.bottom += lift;
          panel.top += lift;
        }
        p.set(column.ox, 0, column.oz).applyQuaternion(rotation);
        column.ox = p.x;
        column.oz = p.z;
      }
    }
    this.placedAt.setX(Infinity);
    this.isDirty = true;
    this.lastFill = -Infinity;
  }

  /** What stands now, for the checks, the notes and the console. */
  stats(): {
    buildings: number;
    placed: number;
    pending: number;
    columns: number;
    panels: number;
    drawn: number;
    lit: number;
    hidden: number;
    skipped: Record<SignSkip, number>;
    placeMs: number;
  } {
    const skipped = Object.fromEntries(SIGN_SKIPS.map((r) => [r, 0])) as Record<SignSkip, number>;
    let placed = 0;
    let columns = 0;
    let panels = 0;
    let hidden = 0;
    for (const site of this.sites.values()) {
      const isPlaced = site.placedBy === this.generation && this.generation > 0;
      if (!isPlaced) continue;
      placed++;
      if (site.skip) skipped[site.skip]++;
      for (const c of site.columns) {
        columns++;
        panels += c.panels.length;
        if (c.hidden) hidden++;
      }
    }
    let lit = 0;
    for (let i = 0; i < this.mesh.count; i++) lit += this.faces.getY(i);
    return {
      buildings: this.sites.size,
      placed,
      pending: this.pending,
      columns,
      panels,
      drawn: this.mesh.count,
      lit,
      hidden,
      skipped,
      placeMs: this.placeMs,
    };
  }

  /** The columns standing, read-only, for the headless checks. */
  list(): Array<SignColumn & { seed: number; base: number; hidden: boolean; panels: readonly Panel[] }> {
    return [...this.sites.values()].flatMap((site) =>
      site.columns.map((c) => ({ ...c, seed: site.seed, panels: [...c.panels] })),
    );
  }

  /**
   * Why the sign buildings within `radius` m of (x, z) carry what they do (the console and the QA
   * probes): each one's skip and columns, and every wall with the streets near it and the paving walk
   * across them (signboardPlan.ts explainWalls). Only the buildings the district rules gave signs.
   */
  explain(
    x: number,
    z: number,
    radius = 30,
  ): Array<{
    seed: number;
    d: number;
    skip: SignSkip | null;
    wanted: number;
    columns: number;
    walls: ReturnType<typeof explainWalls>;
  }> {
    const around = this.around;
    if (!around) return [];
    return [...this.sites.values()]
      .map((site) => ({ site, d: Math.hypot(site.x - x, site.z - z) }))
      .filter(({ d }) => d <= radius)
      .toSorted((p, q) => p.d - q.d)
      .map(({ site, d }) => ({
        seed: site.seed,
        d,
        skip: site.skip,
        wanted: site.copy.walls.columns[site.copy.at],
        columns: site.columns.length,
        walls: explainWalls(this.wallsOf(site).walls, around.graph, around.isPaving),
      }));
  }

  private logPlan(): void {
    const { buildings, placed, columns, panels, skipped, placeMs } = this.stats();
    log("signboards_placed", {
      buildings,
      placed,
      columns,
      panels,
      skipped,
      durationMs: Math.round(placeMs),
    });
  }
}

/** `geometry` with each vertex's PART. */
function withPart(geometry: BufferGeometry, of: (vertex: number) => number): BufferGeometry {
  const n = geometry.getAttribute("position").count;
  const values = Float32Array.from({ length: n }, (_, i) => of(i));
  return geometry.setAttribute(PART, new BufferAttribute(values, 1));
}

const wallCount = ({ walls, at }: Copy) => walls.start[at + 1] - walls.start[at];

/**
 * The copy of a building to hang its signs by: the one with the most walls, then the tallest. A coarse
 * parent tile comes first and may hold a simplified copy whose walls close; by its content and not by its
 * order, the signs are the same however the tiles arrive.
 */
function bestCopy(copies: readonly Copy[]): Copy {
  return copies.reduce((best, c) => {
    const more = wallCount(c) - wallCount(best);
    const isBetter = more > 0 || (more === 0 && c.walls.tallM[c.at] > best.walls.tallM[best.at]);
    return isBetter ? c : best;
  });
}

/** Whether two copies hold the same walls (to a centimetre), so a change of tile moves nothing. */
function isSameCopy(a: Copy, b: Copy): boolean {
  if (a === b) return true;
  const n = wallCount(a) * 6;
  if (n !== wallCount(b) * 6 || Math.abs(a.walls.tallM[a.at] - b.walls.tallM[b.at]) > 0.01) return false;
  const [from, to] = [a.walls.start[a.at] * 6, b.walls.start[b.at] * 6];
  for (let i = 0; i < n; i++)
    if (Math.abs(a.walls.edges[from + i] - b.walls.edges[to + i]) > 0.01) return false;
  return true;
}

/**
 * The sign in unit coordinates: x 0…1 out from the wall's gap (scaled by the width), y 0…1 up (by the
 * height), z its thickness in metres, with two arms back to the wall.
 */
function signGeometry(): BufferGeometry {
  const { thickness, wallGap, minWidth } = SIGNBOARD_SIZE.value;
  const box = new BoxGeometry(1, 1, thickness).translate(0.5, 0.5, 0);
  const normals = box.getAttribute("normal");
  const sign = withPart(box, (i) => (Math.abs(normals.getZ(i)) > 0.5 ? 0 : 1));
  // Long enough for the narrowest sign; a wider one's arms go on into the wall, out of sight.
  const arm = wallGap / minWidth + ARM.past;
  const arms = ARM_HEIGHTS.map((y) =>
    withPart(new BoxGeometry(arm, ARM.tall, ARM.deep).translate(ARM.into - arm / 2, y, 0), () => 2),
  );
  return mergeGeometries([sign, ...arms]);
}

/** The faces: a layer a shop, lit from inside while its shop is open; a grey casing and dark arms. */
function signMaterial(art: DataArrayTexture): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0 });
  const part = attribute<"float">(PART, "float");
  const face = attribute<"vec2">(FACE, "vec2");
  // Kept by a factor, not picked by select(): select builds its arms as branches, and the face's implicit
  // LOD must be sampled in uniform control flow (knowledge/webgpu-migration.md 落とし穴).
  const isFace = step(part, 0.5);
  const shown = texture(art, uv()).depth(face.x.add(0.5).toInt()).rgb;
  const frame = mix(
    vec3(CASING.r, CASING.g, CASING.b),
    vec3(ARM_COLOUR.r, ARM_COLOUR.g, ARM_COLOUR.b),
    part.sub(1).clamp(0, 1),
  );
  // The films fade behind their glass, the frames rust at the corners and run down over the face.
  m.colorNode = weatheredColour(mix(frame, bleached(shown, 0.4), isFace), {
    dirt: 0.9,
    rust: isFace.mul(-0.28).add(0.42),
    splash: false,
  });
  const night = facadeUniforms.uNight;
  m.emissiveNode = shown.mul(isFace).mul(face.y).mul(night).mul(GLOW);
  return m;
}

/** The sheet as a texture array, a layer a face: made empty at once, filled when the PNG arrives. */
function faceTexture(): { texture: DataArrayTexture; load(): Promise<void> } {
  // Phones get half the resolution (2.4 MB instead of 9.4 MB).
  const scale = QUALITY.isMobile ? 0.5 : 1;
  const { columns, rows, face } = SIGNBOARD_SHEET;
  const width = face[0] * scale;
  const height = face[1] * scale;
  const layers = columns * rows;
  const data = new Uint8Array(width * height * 4 * layers).fill(255);
  const tex = new DataArrayTexture(data, width, height, layers);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = QUALITY.isMobile ? 2 : 8;
  tex.needsUpdate = true;
  const load = async () => {
    const image = new Image();
    image.src = sheetUrl;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    if (!g) throw new Error("2D canvas unavailable");
    for (let layer = 0; layer < layers; layer++) {
      const sx = (layer % columns) * face[0];
      const sy = Math.floor(layer / columns) * face[1];
      // Canvas rows run top-down, texture rows bottom-up.
      g.setTransform(1, 0, 0, -1, 0, height);
      g.drawImage(image, sx, sy, face[0], face[1], 0, 0, width, height);
      data.set(g.getImageData(0, 0, width, height).data, layer * width * height * 4);
    }
    tex.needsUpdate = true;
  };
  return { texture: tex, load };
}
