import { FrameWork } from "../game/frameWork";
import { SerialWork } from "../game/serialWork";
import { newSpan, warn, type Span } from "../log";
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
export type DemReply = ({ id: number } & DemDone) | { id: number; error: string };
type Job = {
  request: DemRequest;
  span: Span;
  timer: ReturnType<typeof setTimeout>;
  resolve(done: DemDone): void;
  reject(error: unknown): void;
};

/** DEM filtering is independent of the local origin, so tiles can finish safely after a warp. */
export class DemCompute {
  private worker: Worker | null = null;
  private failed = false;
  private serial = 0;
  private readonly jobs = new Map<number, Job>();
  private readonly fallback = new SerialWork();

  constructor(
    private readonly createWorker = () =>
      new Worker(new URL("./dem.worker.ts", import.meta.url), { type: "module" }),
  ) {}

  smooth(data: Float32Array): Promise<Float32Array> {
    return this.run({ id: ++this.serial, kind: "smooth", data }).then((done) => done.data);
  }

  parse(text: string): Promise<Float32Array> {
    return this.run({ id: ++this.serial, kind: "parse", text }).then((done) => done.data);
  }

  /**
   * A tile's blanks filled (demData.ts fillBlanks), without the bed under its water (only the build's
   * piers read it). The sources are copied to the Worker, never transferred: the text edition is the
   * same array DemStore.surveyedAt reads the water's levels from.
   */
  fill(data: Float32Array, sources: BlankSources): Promise<Omit<FilledTile, "bed">> {
    return this.run({ id: ++this.serial, kind: "fill", data, sources }).then(({ data: filled, counts }) => {
      const isUncounted = counts === null;
      if (isUncounted) throw new Error("DEM fill came back without its counts");
      return { data: filled, counts };
    });
  }

  private run(request: DemRequest): Promise<DemDone> {
    return new Promise((resolve, reject) => {
      const job: Job = {
        request,
        resolve,
        reject,
        span: newSpan("dem"),
        timer: setTimeout(() => this.fail("DEM worker timed out"), 30000),
      };
      this.jobs.set(request.id, job);
      try {
        const worker = this.ready();
        if (!worker) {
          this.runFallback(job);
          return;
        }
        // Keep the input owned by the page for an exact fallback after a worker failure.
        // oxlint-disable-next-line unicorn(require-post-message-target-origin)
        worker.postMessage(request);
      } catch (error) {
        this.fail(String(error));
      }
    });
  }

  private ready(): Worker | null {
    if (this.failed) return null;
    if (this.worker) return this.worker;
    const worker = this.createWorker();
    this.worker = worker;
    worker.addEventListener("message", (event: MessageEvent<DemReply>) => {
      const job = this.jobs.get(event.data.id);
      if (!job) return;
      const hasError = "error" in event.data;
      if (hasError) {
        this.fail(event.data.error);
        return;
      }
      clearTimeout(job.timer);
      this.jobs.delete(event.data.id);
      job.resolve({ data: event.data.data, counts: event.data.counts });
    });
    worker.addEventListener("error", (event) => {
      event.preventDefault();
      this.fail(event.message);
    });
    worker.addEventListener("messageerror", () => this.fail("DEM worker reply could not be decoded"));
    return worker;
  }

  private fail(error: string): void {
    if (this.failed) return;
    this.failed = true;
    warn("dem_worker_failed", { error }, this.jobs.values().next().value?.span);
    this.worker?.terminate();
    this.worker = null;
    for (const job of this.jobs.values()) this.runFallback(job);
  }

  private runFallback(job: Job): void {
    clearTimeout(job.timer);
    this.jobs.delete(job.request.id);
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
