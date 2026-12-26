import { BufferAttribute, type Matrix4, Mesh, type Object3D } from "../gpu";
import type { Tile } from "3d-tiles-renderer/core";
import { log, warn } from "../log";
import { BuildingFacadeCompute, type BuildingFacadeMetrics, type RecordRead } from "./buildingFacadeCompute";
import { type FeetGround, type FeetOutput, applyFeet, feetInput } from "./buildingFeet";
import { holdOverStreets, retryFeet } from "./buildingFeetMain";
import { countRecords, readBuildingRecords } from "./buildingRecords";
import type { BuildingTiers } from "./buildingTiers";
import { monorailStationRoofs } from "./monorailStations";
import { liftOpenStructures, openOverStreets, type IslandCheck, type LonLat } from "./openStructures";
import { markElevatedStations } from "./stationBuildings";
import { fillUseDistricts } from "./useDistricts";
import type { SignWalls } from "./signWalls";

/**
 * How long preparations are summed while the town keeps loading before their line is written
 * anyway (ms): a long drive streams tiles without the load going idle.
 */
export const FACADE_SUMMARY_MAX_MS = 10_000;

/**
 * The near town's façade preparations since the last line, written as one
 * `building_facade_prepared` line per load (when it goes idle) or per FACADE_SUMMARY_MAX_MS while
 * it streams on.
 */
export class BuildingFacadeTally {
  private rows: BuildingFacadeMetrics[] = [];
  private since: number | null = null;
  /** The feet rule's work on the meshes since the last line (buildingFeet.ts). */
  private feet = emptyFeet();

  add(metrics: BuildingFacadeMetrics): void {
    this.rows.push(metrics);
  }

  /** One mesh's street check (holdOverStreets): its time with the GSI tiles' wait (ms), how many it held. */
  addStreets(ms: number, held: number): void {
    const f = this.feet;
    f.streetChecks++;
    f.streetMs += ms;
    f.streetHeld += held;
  }

  /** One retry of a mesh's buildings whose ground was not known (BuildingFacadePlugin.retryFeetStep). */
  addRetry(lowered: number, known: number, ms: number): void {
    const f = this.feet;
    f.retries++;
    f.retryKnown += known;
    f.retryLowered += lowered;
    f.retryMs += ms;
  }

  /** One mesh's feet rule: its worker's answer (null: no ids), this thread's share and the DEM wait. */
  addFeet(output: FeetOutput | null, mainMs: number, waitedTiles: number, waitMs: number): void {
    const f = this.feet;
    f.meshes++;
    f.ms += output?.ms ?? 0;
    f.maxMs = Math.max(f.maxMs, output?.ms ?? 0);
    f.mainMs += mainMs;
    f.maxMainMs = Math.max(f.maxMainMs, mainMs);
    f.checked += output?.checked ?? 0;
    f.lowered += output?.lowered ?? 0;
    f.unknown += output?.unknown ?? 0;
    f.held += output?.held ?? 0;
    f.waitedTiles += waitedTiles;
    f.waitMs += waitMs;
  }

  /**
   * Writes the line if any preparation is summed and the load is idle or the sum is old enough.
   * The sum's age is counted from the first flush that saw it, on the caller's clock: why not stamp
   * it in add(), which runs in a worker reply, off the frame clock `now` is read from.
   */
  flush(isIdle: boolean, now: number): void {
    const isEmpty = this.rows.length === 0;
    if (isEmpty) return;
    this.since ??= now;
    const isDue = isIdle || now - this.since >= FACADE_SUMMARY_MAX_MS;
    if (!isDue) return;
    const rows = this.rows;
    const waits = rows.map((row) => row.durationMs).toSorted((a, b) => a - b);
    const sum = (pick: (row: BuildingFacadeMetrics) => number) => rows.reduce((n, row) => n + pick(row), 0);
    const max = (pick: (row: BuildingFacadeMetrics) => number) => Math.max(...rows.map(pick));
    log("building_facade_prepared", {
      reason: isIdle ? "idle" : "streaming",
      meshes: rows.length,
      inline: rows.filter((row) => row.backend === "inline").length,
      vertices: sum((row) => row.vertices),
      computeMs: sum((row) => row.computeMs),
      mainMs: sum((row) => row.mainMs),
      maxMainMs: max((row) => row.mainMs),
      waitMs: sum((row) => row.durationMs),
      p95WaitMs: waits[Math.min(waits.length - 1, Math.floor(waits.length * 0.95))],
      maxWaitMs: waits[waits.length - 1],
      maxSliceMs: max((row) => row.maxSliceMs),
      yields: sum((row) => row.yields),
      // The district rules' coverage: a reader that silently found nothing would leave every
      // building on the height rule, which still looks plausible on screen.
      recordsB3dm: rows.filter((row) => row.source === "b3dm").length,
      recordsGlb: rows.filter((row) => row.source === "glb").length,
      recordsNone: rows.filter((row) => row.source === "none").length,
      buildings: sum((row) => row.records.buildings),
      withUsage: sum((row) => row.records.usage),
      unknownUsage: sum((row) => row.records.unknownUsage),
      withStoreys: sum((row) => row.records.storeys),
      readMs: sum((row) => row.readMs),
      maxReadMs: max((row) => row.readMs),
      // The feet rule (buildingFeet.ts): in the worker (in computeMs too), and on this thread round
      // it (the ground's grids, the moved vertices; not in mainMs).
      feetMeshes: this.feet.meshes,
      feetMs: this.feet.ms,
      maxFeetMs: this.feet.maxMs,
      feetMainMs: this.feet.mainMs,
      maxFeetMainMs: this.feet.maxMainMs,
      feetChecked: this.feet.checked,
      feetLowered: this.feet.lowered,
      feetUnknown: this.feet.unknown,
      feetHeld: this.feet.held,
      feetWaitedTiles: this.feet.waitedTiles,
      feetWaitMs: this.feet.waitMs,
      feetStreetChecks: this.feet.streetChecks,
      feetStreetMs: this.feet.streetMs,
      feetStreetHeld: this.feet.streetHeld,
      feetRetries: this.feet.retries,
      feetRetryKnown: this.feet.retryKnown,
      feetRetryLowered: this.feet.retryLowered,
      feetRetryMs: this.feet.retryMs,
    });
    this.rows = [];
    this.since = null;
    this.feet = emptyFeet();
  }
}

/** 1 by feature id for the reads whose ground was not known. */
function maskOf(reads: FeetOutput["reads"]): Uint8Array {
  let max = 0;
  for (const id of reads.id) max = Math.max(max, id);
  const mask = new Uint8Array(max + 1);
  for (let k = 0; k < reads.id.length; k++) if (Number.isNaN(reads.gap[k])) mask[reads.id[k]] = 1;
  return mask;
}

function emptyFeet() {
  return {
    meshes: 0,
    ms: 0,
    maxMs: 0,
    mainMs: 0,
    maxMainMs: 0,
    checked: 0,
    lowered: 0,
    unknown: 0,
    held: 0,
    waitedTiles: 0,
    waitMs: 0,
    streetChecks: 0,
    streetMs: 0,
    streetHeld: 0,
    retries: 0,
    retryKnown: 0,
    retryLowered: 0,
    retryMs: 0,
  };
}

/**
 * A mesh's façade attribute, its vertices in the tileset's ECEF frame (the landmark cut reads them) and
 * the walls its 袖看板 hang on (signWalls.ts).
 */
type Prepared = { facade: BufferAttribute; ecef: Float32Array; signs: SignWalls | null };

/** Readies a near tile's scene (material, shaders) before it is shown; `signal` aborts when the tile is dropped. */
export type PrepareScene = (scene: Object3D, tile: Tile, signal: AbortSignal) => Promise<void>;

/** One building the feet rule read, for the survey (scripts/qa/building-feet.ts). */
export type FeetSurveyRow = {
  lat: number;
  lon: number;
  base: number;
  gap: number | null;
  drop: number;
  /** Held: FEET_HOLD or more over the ground, or a street runs under it. */
  held: boolean;
};

/**
 * The near town's tiles: the standard parser awaits processTileModel before it counts the tile's
 * bytes, records its scene and dispatches load-model, so the façade attribute and the shaders built
 * for it are ready before the frame that first draws the tile.
 */
export class BuildingFacadePlugin {
  private readonly tiers?: BuildingTiers;
  private readonly hasSupports?: () => boolean;
  private readonly isOnIsland?: IslandCheck;
  readonly name = "BUILDING_FACADE_PLUGIN";
  private readonly prepared = new WeakMap<Mesh, Prepared>();
  private readonly pending = new Map<Tile, AbortController>();
  /**
   * Each near mesh's building records for as long as its tile lives (8 bytes a building), for what stands
   * on the roofs (Buildings.roofsOf): the tables they were read from are dropped on load-model.
   */
  private readonly records = new WeakMap<Mesh, RecordRead["records"]>();
  private readonly tally = new BuildingFacadeTally();
  private disposed = false;
  /**
   * Every building the feet rule read, by its gml:id's seed (or tile and feature id without one): a
   * coarse parent tile's copy and the building's own tile land on one row. Kept only when asked
   * (Buildings.feetSurvey, the dev build's window.__game.debug.buildingFeet).
   */
  readonly survey: Map<string, FeetSurveyRow> | null;
  /**
   * The drawn ground's grid vertices of the DEM tiles read so far (buildingFeet.ts feetInput): 64 KB a
   * tile, never changed once loaded, kept as long as DemStore keeps the tile itself (for the session).
   */
  private readonly grids = new Map<number, Float32Array>();
  /** Each mesh's drops by feature id (the rooftops read PLATEAU's height back: Buildings.roofsOf). */
  private readonly feet = new WeakMap<Mesh, Float32Array>();
  /** Meshes with buildings whose ground was not known yet (rememberUnknown). */
  private readonly unknownFeet = new Map<
    Mesh,
    {
      scene: Object3D;
      matrix: Matrix4;
      raised: Uint8Array | null;
      unknown: Uint8Array;
      tiles: Array<[number, number]>;
      loaded: number;
      seeds: ArrayLike<number> | null;
      key: string;
    }
  >();

  constructor(
    private readonly compute = new BuildingFacadeCompute(),
    private readonly prepareScene?: PrepareScene,
    /** The drawn ground the feet rule takes walls down to (buildingFeet.ts); null: the rule is off. */
    private readonly ground: FeetGround | null = null,
    options: {
      survey?: boolean;
      tiers?: BuildingTiers;
      hasSupports?: () => boolean;
      isOnIsland?: IslandCheck;
    } = {},
  ) {
    this.tiers = options.tiers;
    this.hasSupports = options.hasSupports;
    this.isOnIsland = options.isOnIsland;
    compute.onPrepared = (metrics) => this.tally.add(metrics);
    this.survey = options.survey ? new Map() : null;
  }

  async processTileModel(scene: Object3D, tile: Tile): Promise<void> {
    const controller = new AbortController();
    this.pending.set(tile, controller);
    const meshes: Mesh[] = [];
    scene.traverse((object) => {
      const isMesh = object instanceof Mesh;
      if (isMesh) meshes.push(object);
    });
    let startedScenePreparation = false;
    try {
      // These matrices are still in ECEF, independent of a floating-origin change during the wait.
      scene.updateMatrixWorld(true);
      for (const mesh of meshes) {
        // The tile's batch table (b3dm) is still on the scene here: load-model drops it (buildings.ts
        // dropLoadRecords). A 3D Tiles 1.1 mesh's property table stays on its userData as before.
        const readStart = performance.now();
        const { records, source, open } = readBuildingRecords(scene, mesh);
        if (records) this.records.set(mesh, records);
        const counts = countRecords(records);
        const readMs = performance.now() - readStart;
        // 無壁舎 a street runs under (decks, platform roofs) become slabs before anything reads the walls.
        const stations = new Map<number, LonLat[]>();
        const canopies = open && this.hasSupports?.() ? new Uint8Array(open.length) : undefined;
        const lift = open
          ? await openOverStreets(
              mesh.geometry,
              mesh.matrixWorld,
              open,
              undefined,
              undefined,
              stations,
              canopies,
              this.isOnIsland,
            )
          : null;
        const undersides = new Map<number, number>();
        const shells = lift ?? canopies;
        if (shells)
          liftOpenStructures(
            mesh.geometry,
            mesh.matrixWorld,
            lift ?? new Uint8Array(shells.length),
            undersides,
            canopies,
          );
        // The drawn monorail's station roofs: its girders are hung from them (railViaducts.ts, M4).
        for (const [id, hull] of stations) {
          const underside = undersides.get(id);
          if (underside !== undefined)
            monorailStationRoofs.add(`${tile.content?.uri ?? "building"}#${id}`, { hull, underside });
        }
        // The slabs it raised (their undersides), which the feet rule leaves alone (buildingFeet.ts).
        const raised = shells ? new Uint8Array(shells.length) : null;
        if (raised) for (const id of undersides.keys()) if (id < raised.length) raised[id] = 1;
        // The unnamed stations on an elevated line read as stations too (stationBuildings.ts), before the
        // façade (the worker) and the roofs and the kerbside (this.records) read the usage.
        if (records) await markElevatedStations(mesh.geometry, mesh.matrixWorld, records, open, lift);
        // 用途地域 where the tile's records carry none (千葉市, useDistricts.ts), before the façade, the
        // signs, the roofs and the kerbside read the zone.
        if (records) await fillUseDistricts(mesh.geometry, mesh.matrixWorld, records);
        // Append upper storeys before the worker computes per-building storey
        // heights. All cuts still run on the joined mesh at load-model.
        if (records && this.tiers) {
          await this.tiers.install(mesh.geometry, mesh.matrixWorld, records.seed);
          this.throwIfCancelled(controller);
        }

        // The ground the walls go down to where it is lower than the base (the worker moves them).
        const ground = this.ground
          ? await feetInput(
              mesh.geometry,
              mesh.matrixWorld,
              this.ground,
              raised,
              this.grids,
              (tile.boundingVolume as { region?: number[] } | undefined)?.region ?? null,
            )
          : null;
        this.throwIfCancelled(controller);
        const data = await this.compute.prepare(
          mesh.geometry,
          mesh.matrixWorld,
          tile.content?.uri ?? "building",
          {
            records,
            source,
            counts,
            readMs,
          },
          ground?.input ?? null,
        );
        // A building a street runs under keeps its base (buildingFeetMain.ts), before anything moves.
        const holdStart = performance.now();
        const checked = data.feet
          ? await holdOverStreets(mesh.geometry, mesh.matrixWorld, data.feet, data.facade)
          : null;
        this.throwIfCancelled(controller);
        if (checked) this.tally.addStreets(performance.now() - holdStart, checked.held);
        if (ground) {
          const key = tile.content?.uri ?? "building";
          this.takeFeet(mesh, data.feet ?? null, ground, records?.seed ?? null, key);
          this.rememberUnknown(
            scene,
            mesh,
            data.feet ?? null,
            raised,
            ground.tiles,
            records?.seed ?? null,
            key,
          );
        }
        const facade = new BufferAttribute(data.facade, 2);
        this.prepared.set(mesh, { facade, ecef: data.ecef, signs: data.signs });
        this.throwIfCancelled(controller);
      }
      const hasScenePreparation = this.prepareScene !== undefined;
      if (!hasScenePreparation) return;
      // The attribute goes on the geometry for the preparation: the shaders are built for what is drawn.
      for (const mesh of meshes) mesh.geometry.setAttribute("facade", this.prepared.get(mesh)!.facade);
      startedScenePreparation = true;
      await this.prepareScene!(scene, tile, controller.signal);
      this.throwIfCancelled(controller);
    } finally {
      const isCancelled = this.disposed || controller.signal.aborted;
      const releasePreparedGpu = startedScenePreparation && isCancelled;
      // The tile loader has not recorded this scene yet, so its abort path cannot release our GPU work.
      if (releasePreparedGpu) release(scene);
      // Why not leave the attribute on until load-model: the parser counts the tile's bytes for its
      // LRU right after this hook, and the near town's budgets (plateau-buildings.md) were set with
      // the façade attribute uncounted. Counted, it added ~27 % and the LRU trimmed the cached town
      // to its minimum after a warp, so a warp back reloaded it. attach() puts the same attribute
      // back on load-model; the GPU buffer the compile made for it stays the renderer's, which lets
      // go of it with the geometry.
      else for (const mesh of meshes) mesh.geometry.deleteAttribute("facade");
      const isCurrent = this.pending.get(tile) === controller;
      if (isCurrent) this.pending.delete(tile);
    }
  }

  /** The worker's feet answer for a mesh: its vertices moved, the log line's sums, the survey. */
  private takeFeet(
    mesh: Mesh,
    output: FeetOutput | null,
    ground: { waitedTiles: number; waitMs: number; mainMs: number },
    seeds: ArrayLike<number> | null,
    key: string,
  ): void {
    const started = performance.now();
    if (output) applyFeet(mesh.geometry, output);
    if (output?.feet) this.feet.set(mesh, output.feet);
    const mainMs = ground.mainMs + performance.now() - started;
    this.tally.addFeet(output, mainMs, ground.waitedTiles, ground.waitMs);
    if (output) this.surveyReads(output.reads, seeds, key);
  }

  /** The survey's rows for some reads (Buildings.feetSurvey). */
  private surveyReads(reads: FeetOutput["reads"], seeds: ArrayLike<number> | null, key: string): void {
    const survey = this.survey;
    if (!survey) return;
    for (let k = 0; k < reads.id.length; k++) {
      const id = reads.id[k];
      const seed = seeds && id < seeds.length ? seeds[id] : 0;
      const row = seed !== 0 ? `s${seed}` : `${key}#${id}`;
      const gap = Number.isNaN(reads.gap[k]) ? null : reads.gap[k];
      survey.set(row, {
        lat: reads.lat[k],
        lon: reads.lon[k],
        base: reads.base[k],
        gap,
        drop: reads.drop[k],
        held: reads.held[k] === 1,
      });
    }
  }

  /**
   * Keeps a mesh whose buildings' ground was not known (their DEM tile beyond the near terrain's
   * square, or slower than FEET_WAIT) for retryFeetStep: why not leave them, they would float for as
   * long as the tile stays (a parent tile is not read again when the car comes near).
   */
  private rememberUnknown(
    scene: Object3D,
    mesh: Mesh,
    output: FeetOutput | null,
    raised: Uint8Array | null,
    tiles: Array<[number, number]>,
    seeds: ArrayLike<number> | null,
    key: string,
  ): void {
    if (!output || output.unknown === 0 || !this.ground) return;
    const mask = maskOf(output.reads);
    const loaded = tiles.filter(([x, y]) => this.ground!.isLoaded(x, y)).length;
    this.unknownFeet.set(mesh, {
      scene,
      matrix: mesh.matrixWorld.clone(),
      raised,
      unknown: mask,
      tiles,
      loaded,
      seeds,
      key,
    });
  }

  /**
   * Lowers the buildings of one kept mesh whose DEM tiles came since it was last tried (main thread,
   * one mesh a call: a pass over its vertices). Returns the scene it changed (its collider, sphere and
   * roofs to be made again), or null. Never rejects.
   */
  async retryFeetStep(): Promise<Object3D | null> {
    const ground = this.ground;
    if (!ground || this.disposed) return null;
    for (const [mesh, kept] of this.unknownFeet) {
      const isShown = mesh.geometry.getAttribute("facade") !== undefined;
      if (!isShown) continue;
      const loaded = kept.tiles.filter(([x, y]) => ground.isLoaded(x, y)).length;
      const isNew = loaded > kept.loaded;
      if (!isNew) continue;
      kept.loaded = loaded;
      try {
        const result = await retryFeet(mesh.geometry, kept.matrix, kept.raised, kept.unknown, ground);
        if (!this.unknownFeet.has(mesh) || !result) return null;
        let still = 0;
        let lowered = 0;
        for (let k = 0; k < result.reads.id.length; k++) {
          const isKnown = !Number.isNaN(result.reads.gap[k]);
          if (isKnown) kept.unknown[result.reads.id[k]] = 0;
          else still++;
          if (result.reads.drop[k] > 0) lowered++;
        }
        if (result.feet) {
          const known = this.feet.get(mesh);
          if (known)
            for (let id = 0; id < known.length; id++) result.feet[id] = Math.max(result.feet[id], known[id]);
          this.feet.set(mesh, result.feet);
        }
        this.surveyReads(result.reads, kept.seeds, kept.key);
        // This thread's time (not the wait for the GSI tiles of the street check).
        this.tally.addRetry(lowered, result.reads.id.length - still, result.ms);
        if (still === 0) this.unknownFeet.delete(mesh);
        return lowered > 0 ? kept.scene : null;
      } catch (error) {
        this.unknownFeet.delete(mesh);
        warn("building_feet_retry_failed", { key: kept.key, error: String(error) });
        return null;
      }
    }
    return null;
  }

  /** Forgets the kept meshes of a tile let go (dispose-model). */
  forgetFeet(scene: Object3D): void {
    scene.traverse((o) => {
      if (o instanceof Mesh) this.unknownFeet.delete(o);
    });
  }

  /** How far the feet rule took each building of a mesh down (m by feature id; null: none). */
  feetOf(mesh: Mesh): Float32Array | null {
    return this.feet.get(mesh) ?? null;
  }

  /** The walls the mesh's 袖看板 hang on (null: none), to be read before attach() hands the rest over. */
  signWalls(mesh: Mesh): SignWalls | null {
    return this.prepared.get(mesh)?.signs ?? null;
  }

  /** Puts the prepared façade attribute back on (load-model) and hands over the vertices' ECEF copy, once. */
  attach(mesh: Mesh): Float32Array {
    const data = this.prepared.get(mesh);
    this.prepared.delete(mesh);
    const isUnprepared = !data;
    if (isUnprepared) throw new Error("Building tile loaded before façade preparation finished");
    mesh.geometry.setAttribute("facade", data.facade);
    return data.ecef;
  }

  /** The mesh's building records (null: its tile had none). */
  recordsOf(mesh: Mesh): RecordRead["records"] {
    return this.records.get(mesh) ?? null;
  }

  /** Writes the preparations' line once the near load is idle (Buildings.update, each frame). */
  flush(isIdle: boolean, now: number): void {
    this.tally.flush(isIdle, now);
  }

  /** The tile loader drops a tile (evicted, or still loading when it left the region). */
  disposeTile(tile: Tile): void {
    this.pending.get(tile)?.abort();
  }

  dispose(): void {
    this.disposed = true;
    for (const controller of this.pending.values()) controller.abort();
    this.compute.dispose();
  }

  private throwIfCancelled(controller: AbortController): void {
    const isCancelled = this.disposed || controller.signal.aborted;
    if (isCancelled) throw new DOMException("building preparation disposed", "AbortError");
  }
}

/**
 * Lets go of what the compile put on the GPU for a tile the loader dropped while it was prepared:
 * the vertex buffers (the façade's among them) and the façade materials' render objects.
 */
function release(scene: Object3D): void {
  scene.traverse((item) => {
    const isMesh = item instanceof Mesh;
    if (!isMesh) return;
    item.geometry.dispose();
    const materials = Array.isArray(item.material) ? item.material : [item.material];
    for (const material of materials) material.dispose();
  });
}
