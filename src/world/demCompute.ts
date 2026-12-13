import { FrameWork } from "../game/frameWork";
import { SerialWork } from "../game/serialWork";
import { newSpan, type Span } from "../log";
import { WorkerJobs, type WorkerReply } from "../workers/workerJobs";
import {
  fillBlanksSteps,
  parseDemTextSteps,
  smoothGroundSteps,
  type BlankCounts,
  type BlankSources,
  type FilledTile,
} from "./demData";

export type DemRequest = { id: number } & (
  | { kind: "smooth"; data: Float32Array }
  | { kind: "parse"; text: string }
  | { kind: "fill"; data: Float32Array; sources: BlankSources }
);
/** A job's result: the tile, and for a fill where its blanks' heights came from. */
export type DemDone = { data: Float32Array; counts: BlankCounts | null };
export type DemReply = WorkerReply<DemDone>;
type Job = {
  request: DemRequest;
  span: Span;
  timer: ReturnType<typeof setTimeout>;
  resolve(done: DemDone): void;
  reject(error: unknown): void;
};

/** DEM filtering is independent of the local origin, so tiles can finish safely after a warp. */
export class DemCompute {
  private readonly fallback = new SerialWork();
  private readonly channel: WorkerJobs<Job, DemDone>;

  constructor(
    createWorker = () => new Worker(new URL("./dem.worker.ts", import.meta.url), { type: "module" }),
  ) {
    this.channel = new WorkerJobs<Job, DemDone>({
      label: "DEM",
      failEvent: "dem_worker_failed",
      create: createWorker,
      onDone: (job, done) => {
        clearTimeout(job.timer);
        this.channel.jobs.delete(job.request.id);
        job.resolve({ data: done.data, counts: done.counts });
      },
      onFallback: (job) => this.runFallback(job),
    });
  }

  smooth(data: Float32Array): Promise<Float32Array> {
    return this.run({ id: this.channel.nextId(), kind: "smooth", data }).then((done) => done.data);
  }

  parse(text: string): Promise<Float32Array> {
    return this.run({ id: this.channel.nextId(), kind: "parse", text }).then((done) => done.data);
  }

  /**
   * A tile's blanks filled (demData.ts fillBlanks), without the bed under its water (only the build's
   * piers read it). The sources are copied to the Worker, never transferred: the text edition is the
   * same array DemStore.surveyedAt reads the water's levels from.
   */
  fill(data: Float32Array, sources: BlankSources): Promise<Omit<FilledTile, "bed">> {
    return this.run({ id: this.channel.nextId(), kind: "fill", data, sources }).then(
      ({ data: filled, counts }) => {
        const isUncounted = counts === null;
        if (isUncounted) throw new Error("DEM fill came back without its counts");
        return { data: filled, counts };
      },
    );
  }

  private run(request: DemRequest): Promise<DemDone> {
    return new Promise((resolve, reject) => {
      const job: Job = {
        request,
        resolve,
        reject,
        span: newSpan("dem"),
        timer: this.channel.startTimer(),
      };
      this.channel.jobs.set(request.id, job);
      try {
        const worker = this.channel.ready();
        if (!worker) {
          this.runFallback(job);
          return;
        }
        // Keep the input owned by the page for an exact fallback after a worker failure.
        // oxlint-disable-next-line unicorn(require-post-message-target-origin)
        worker.postMessage(request);
      } catch (error) {
        this.channel.fail(String(error));
      }
    });
  }

  private runFallback(job: Job): void {
    clearTimeout(job.timer);
    this.channel.jobs.delete(job.request.id);
    void this.fallback.run(async () => {
      try {
        job.resolve(await new FrameWork().run(stepsOf(job.request)));
      } catch (error) {
        job.reject(error);
      }
    });
  }
}

/** The same filters the Worker runs (dem.worker.ts), a step at a time for the page. */
function* stepsOf(request: DemRequest): Generator<void, DemDone> {
  const isFill = request.kind === "fill";
  if (isFill) return yield* fillBlanksSteps(request.data, request.sources);
  const isSmooth = request.kind === "smooth";
  const data = isSmooth ? yield* smoothGroundSteps(request.data) : yield* parseDemTextSteps(request.text);
  return { data, counts: null };
}
