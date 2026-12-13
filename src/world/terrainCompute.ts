import { FrameWork } from "../game/frameWork";
import { SerialWork } from "../game/serialWork";
import { log, newSpan, type Span } from "../log";
import { WorkerJobs, type WorkerReply } from "../workers/workerJobs";
import { terrainSteps, type TerrainData, type TerrainInput } from "./terrainData";

export type TerrainRequest = { id: number; input: TerrainInput };
export type TerrainDone = { data: TerrainData; computeMs: number };
export type TerrainReply = WorkerReply<TerrainDone>;
type Job = {
  request: TerrainRequest;
  key: string;
  span: Span;
  started: number;
  prepareMs: number;
  sendMs: number;
  timer: ReturnType<typeof setTimeout>;
  resolve(data: TerrainData): void;
  reject(error: unknown): void;
};

/** Only copied DEM arrays cross the Worker boundary; driving still reads the store's originals. */
export class TerrainCompute {
  private disposed = false;
  private readonly fallback = new SerialWork();
  private readonly fallbackJobs = new Set<Job>();
  private readonly channel: WorkerJobs<Job, TerrainDone>;

  constructor(
    createWorker = () => new Worker(new URL("./terrain.worker.ts", import.meta.url), { type: "module" }),
  ) {
    this.channel = new WorkerJobs<Job, TerrainDone>({
      label: "Terrain",
      failEvent: "terrain_worker_failed",
      create: createWorker,
      onDone: (job, done) => this.finish(job, done.data, "worker", done.computeMs, 0, 0),
      onFallback: (job) => this.runFallback(job),
    });
  }

  prepare(input: TerrainInput, key: string): Promise<TerrainData> {
    if (this.disposed) return Promise.reject(new Error("Terrain preparation disposed"));
    const started = performance.now();
    return new Promise((resolve, reject) => {
      const job: Job = {
        request: { id: this.channel.nextId(), input },
        key,
        span: newSpan("terrain"),
        started,
        prepareMs: 0,
        sendMs: 0,
        resolve,
        reject,
        timer: this.channel.startTimer(),
      };
      this.channel.jobs.set(job.request.id, job);
      try {
        const worker = this.channel.ready();
        job.prepareMs = performance.now() - started;
        const isInline = !worker;
        if (isInline) {
          this.runFallback(job);
          return;
        }
        const sendStarted = performance.now();
        try {
          const tiles = input.tiles.map((tile) => tile.slice());
          worker.postMessage(
            { id: job.request.id, input: { ...input, tiles } } satisfies TerrainRequest,
            tiles.map((tile) => tile.buffer),
          );
        } finally {
          job.sendMs = performance.now() - sendStarted;
        }
      } catch (error) {
        this.channel.fail(String(error));
      }
    });
  }

  private finish(
    job: Job,
    data: TerrainData,
    backend: "worker" | "inline",
    computeMs: number,
    maxSliceMs: number,
    yields: number,
  ): void {
    if (this.disposed) return;
    clearTimeout(job.timer);
    this.channel.jobs.delete(job.request.id);
    log(
      "terrain_chunk_prepared",
      {
        key: job.key,
        backend,
        vertices: (job.request.input.segments + 1) ** 2,
        computeMs,
        prepareMs: job.prepareMs,
        sendMs: job.sendMs,
        mainMs: job.prepareMs + job.sendMs + (backend === "inline" ? computeMs : 0),
        durationMs: performance.now() - job.started,
        maxSliceMs,
        yields,
      },
      job.span,
    );
    job.resolve(data);
  }

  private runFallback(job: Job): void {
    clearTimeout(job.timer);
    this.channel.jobs.delete(job.request.id);
    this.fallbackJobs.add(job);
    void this.fallback.run(async () => {
      try {
        if (this.disposed) return;
        const work = new FrameWork();
        const data = await work.run(this.fallbackSteps(job));
        // A batch of short tiles must not accumulate in one microtask turn between renders.
        await work.yield();
        this.finish(job, data, "inline", work.cpuMs, work.maxSliceMs, work.yields);
      } catch (error) {
        job.reject(error);
      } finally {
        this.fallbackJobs.delete(job);
      }
    });
  }

  private *fallbackSteps(job: Job): Generator<void, TerrainData> {
    const steps = terrainSteps(job.request.input);
    for (;;) {
      if (this.disposed) throw new Error("Terrain preparation disposed");
      const result = steps.next();
      if (result.done) return result.value;
      yield;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.channel.close();
    for (const job of [...this.channel.jobs.values(), ...this.fallbackJobs]) {
      clearTimeout(job.timer);
      job.reject(new Error("Terrain preparation disposed"));
    }
    this.channel.jobs.clear();
    this.fallbackJobs.clear();
  }
}
