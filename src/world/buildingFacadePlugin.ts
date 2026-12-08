import { BufferAttribute, Mesh, type Object3D } from "three";
import type { Tile } from "3d-tiles-renderer/core";
import { log } from "../log";
import { BuildingFacadeCompute, type BuildingFacadeMetrics } from "./buildingFacadeCompute";
import type { BuildingFacadeData } from "./buildingFacadeData";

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

  add(metrics: BuildingFacadeMetrics): void {
    this.rows.push(metrics);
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
    });
    this.rows = [];
    this.since = null;
  }
}

/** The standard parser awaits this hook before marking the tile loaded or displaying it. */
export class BuildingFacadePlugin {
  readonly name = "BUILDING_FACADE_PLUGIN";
  private readonly prepared = new WeakMap<Mesh, BuildingFacadeData>();
  private readonly tally = new BuildingFacadeTally();

  constructor(private readonly compute = new BuildingFacadeCompute()) {
    compute.onPrepared = (metrics) => this.tally.add(metrics);
  }

  async processTileModel(scene: Object3D, tile: Tile): Promise<void> {
    // These matrices are still in ECEF, independent of a floating-origin change during the wait.
    scene.updateMatrixWorld(true);
    const meshes: Mesh[] = [];
    scene.traverse((object) => {
      const isMesh = object instanceof Mesh;
      if (isMesh) meshes.push(object);
    });
    for (const mesh of meshes) {
      const data = await this.compute.prepare(
        mesh.geometry,
        mesh.matrixWorld,
        tile.content?.uri ?? "building",
      );
      this.prepared.set(mesh, data);
    }
  }

  /**
   * Attaches the prepared façade attribute and hands over the vertices' ECEF copy, once (on
   * load-model). Why not attach in processTileModel, as the October PR did: the renderer counts a
   * tile's bytes for its LRU between the two, and the near town's budgets (plateau-buildings.md)
   * were set with the façade attribute uncounted. Counted, it added ~27 % and the LRU trimmed the
   * cached town to its minimum after a warp, so a warp back reloaded it.
   */
  attach(mesh: Mesh): Float32Array {
    const data = this.prepared.get(mesh);
    this.prepared.delete(mesh);
    const isUnprepared = !data;
    if (isUnprepared) throw new Error("Building tile loaded before façade preparation finished");
    mesh.geometry.setAttribute("facade", new BufferAttribute(data.facade, 2));
    return data.ecef;
  }

  /** Writes the preparations' line once the near load is idle (Buildings.update, each frame). */
  flush(isIdle: boolean, now: number): void {
    this.tally.flush(isIdle, now);
  }

  dispose(): void {
    this.compute.dispose();
  }
}
