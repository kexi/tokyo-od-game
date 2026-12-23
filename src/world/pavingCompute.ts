// The page's side of the paving Worker: a lay's polygons to build (pavements.ts Pavements, those on
// ground that stays) go to it in one job, with copies of the DEM tiles under them, while the frames go
// on; the page builds them itself (pieceSteps, frame-sliced) once the Worker has failed.
import { TERRAIN_ZOOM } from "../config";
import type { LocalFrame } from "../geo/frame";
import { latToTileY, lonToTileX } from "../geo/tiles";
import { Vector3, type Vector2 } from "../gpu";
import { newSpan, type Span } from "../log";
import { WorkerJobs } from "../workers/workerJobs";
import type { DemStore } from "./dem";
import type { KerbCutDowns } from "./kerbCutDowns";
import type { PieceData } from "./pavements";
import { flatOutline, type PavingDone, type PavingRequest } from "./pavingJob";

type Job = {
  span: Span;
  timer: ReturnType<typeof setTimeout>;
  resolve(pieces: PieceData[] | null): void;
};

export class PavingCompute {
  private readonly channel: WorkerJobs<Job, PavingDone>;

  constructor(
    private readonly dem: Pick<DemStore, "tilesIn">,
    createWorker = () => new Worker(new URL("./paving.worker.ts", import.meta.url), { type: "module" }),
  ) {
    this.channel = new WorkerJobs<Job, PavingDone>({
      label: "Paving",
      failEvent: "paving_worker_failed",
      create: createWorker,
      onDone: (job, done) => this.settle(job, done.pieces),
      onFallback: (job) => this.settle(job, null),
    });
  }

  /**
   * The pieces of `outlines` (in `frame`, densified), in order, built in the Worker; `around`: every
   * polygon laid with them. Null when there is no Worker (it failed): build them on the page.
   */
  build(
    frame: LocalFrame,
    outlines: readonly Vector2[][][],
    around: readonly Vector2[][][],
    cuts: KerbCutDowns,
  ): Promise<PieceData[] | null> {
    return new Promise((resolve) => {
      const id = this.channel.nextId();
      const job: Job = { span: newSpan("paving"), timer: this.channel.startTimer(), resolve };
      this.channel.jobs.set(id, job);
      try {
        const worker = this.channel.ready();
        if (!worker) {
          this.settle(job, null);
          return;
        }
        const { tiles, geoid } = this.tilesUnder(frame, outlines);
        const request: PavingRequest = {
          id,
          origin: { ...frame.origin },
          outlines: outlines.map(flatOutline),
          around: around.map(flatOutline),
          cuts: [...cuts.cuts],
          shape: cuts.shape,
          tiles,
          geoid,
        };
        worker.postMessage(
          request,
          [...tiles.values()].map((t) => t.buffer),
        );
      } catch (error) {
        this.channel.fail(String(error));
      }
    });
  }

  /** The DEM tiles (z15) under `outlines`, one more round them: a vertex on a tile's east or south edge is the next tile's. */
  private tilesUnder(frame: LocalFrame, outlines: readonly Vector2[][][]) {
    let [west, north, east, south] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const outline of outlines)
      for (const p of outline[0]) {
        west = Math.min(west, p.x);
        east = Math.max(east, p.x);
        north = Math.min(north, p.y);
        south = Math.max(south, p.y);
      }
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    const at = new Vector3();
    // The box's corners alone: over a load's 2–3 km its sides bend by under a metre, and there is a tile to spare.
    for (const cx of [west, east])
      for (const cz of [north, south]) {
        const g = frame.toGeodetic(at.set(cx, 0, cz));
        const [x, y] = [lonToTileX(g.lon, TERRAIN_ZOOM), latToTileY(g.lat, TERRAIN_ZOOM)];
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
    return this.dem.tilesIn(Math.floor(x0) - 1, Math.floor(y0) - 1, Math.floor(x1) + 1, Math.floor(y1) + 1);
  }

  private settle(job: Job, pieces: PieceData[] | null): void {
    clearTimeout(job.timer);
    for (const [id, j] of this.channel.jobs) if (j === job) this.channel.jobs.delete(id);
    job.resolve(pieces);
  }

  dispose(): void {
    this.channel.close();
    for (const job of this.channel.jobs.values()) {
      clearTimeout(job.timer);
      job.resolve(null);
    }
    this.channel.jobs.clear();
  }
}
