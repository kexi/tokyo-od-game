import { BufferAttribute, Mesh, type Object3D } from "../gpu";
import type { Tile } from "3d-tiles-renderer/core";
import { log } from "../log";
import { BuildingFacadeCompute, type BuildingFacadeMetrics, type RecordRead } from "./buildingFacadeCompute";
import { type FeetGround, type FeetOutput, applyFeet, feetInput } from "./buildingFeet";
import { countRecords, readBuildingRecords } from "./buildingRecords";
import { OPEN_SLAB, liftOpenStructures, openOverStreets } from "./openStructures";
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
    });
    this.rows = [];
    this.since = null;
    this.feet = emptyFeet();
  }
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
export type FeetSurveyRow = { lat: number; lon: number; base: number; gap: number | null; drop: number };

/**
 * The near town's tiles: the standard parser awaits processTileModel before it counts the tile's
 * bytes, records its scene and dispatches load-model, so the façade attribute and the shaders built
 * for it are ready before the frame that first draws the tile.
 */
export class BuildingFacadePlugin {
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

  constructor(
    private readonly compute = new BuildingFacadeCompute(),
    private readonly prepareScene?: PrepareScene,
    /** The drawn ground the feet rule takes walls down to (buildingFeet.ts); null: the rule is off. */
    private readonly ground: FeetGround | null = null,
    options: { survey?: boolean } = {},
  ) {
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
        const lift = open ? await openOverStreets(mesh.geometry, mesh.matrixWorld, open) : null;
        if (lift) liftOpenStructures(mesh.geometry, mesh.matrixWorld, lift);

        // The ground the walls go down to where it is lower than the base (the worker moves them).
        const ground = this.ground
          ? await feetInput(
              mesh.geometry,
              mesh.matrixWorld,
              this.ground,
              lift,
              OPEN_SLAB.value,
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
        if (ground)
          this.takeFeet(
            mesh,
            data.feet ?? null,
            ground,
            records?.seed ?? null,
            tile.content?.uri ?? "building",
          );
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
      // go of it with the geometry (three's Geometries reads the render object's attribute list
      // too, not only the geometry's).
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
    const mainMs = ground.mainMs + performance.now() - started;
    this.tally.addFeet(output, mainMs, ground.waitedTiles, ground.waitMs);
    const survey = this.survey;
    if (!survey || !output) return;
    const { reads } = output;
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
      });
    }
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
