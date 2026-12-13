import { FrameWork } from "../game/frameWork";
import { SerialWork } from "../game/serialWork";
import { log, newSpan, type Span } from "../log";
import { WorkerJobs, type WorkerReply } from "../workers/workerJobs";
import type { WaterPolygon } from "./waterGeometry";
import { waterMaskSteps, type WaterMasks } from "./waterMasks";

export type WaterMaskRequest = {
  id: number;
  polygons: WaterPolygon[];
  x: number;
  y: number;
  size: number;
};
export type WaterMaskDone = { masks: WaterMasks; computeMs: number };
export type WaterMaskReply = WorkerReply<WaterMaskDone>;
type Job = {
  request: WaterMaskRequest;
  span: Span;
  started: number;
  timer: ReturnType<typeof setTimeout>;
  resolve(data: WaterMasks): void;
  reject(error: unknown): void;
};

/** Tile coordinates stay global while raster computation runs independently of scene updates. */
export class WaterCompute {
  private disposed = false;
  private readonly fallback = new SerialWork();
  private readonly fallbackWork = new FrameWork();
  private readonly channel: WorkerJobs<Job, WaterMaskDone>;

  constructor(
    createWorker = () => new Worker(new URL("./water.worker.ts", import.meta.url), { type: "module" }),
  ) {
    this.channel = new WorkerJobs<Job, WaterMaskDone>({
      label: "Water",
      failEvent: "water_worker_failed",
      create: createWorker,
      onDone: (job, done) => this.finish(job, done.masks, done.computeMs, "worker"),
      onFallback: (job) => this.runFallback(job),
    });
  }

  rasterize(polygons: WaterPolygon[], x: number, y: number, size: number): Promise<WaterMasks> {
    if (this.disposed) return Promise.reject(new Error("Water compute disposed"));
    const request = { id: this.channel.nextId(), polygons, x, y, size };
    return new Promise((resolve, reject) => {
      const job: Job = {
        request,
        resolve,
        reject,
        span: newSpan("water"),
        started: performance.now(),
        timer: this.channel.startTimer(),
      };
      this.channel.jobs.set(request.id, job);
      try {
        const worker = this.channel.ready();
        if (!worker) {
          this.runFallback(job);
          return;
        }
        // Retain polygons for a frame-sliced retry if the worker cannot finish the request.
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        worker.postMessage(request);
      } catch (error) {
        this.channel.fail(String(error));
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    this.channel.close();
    for (const job of this.channel.jobs.values()) {
      clearTimeout(job.timer);
      job.reject(new Error("Water compute disposed"));
    }
    this.channel.jobs.clear();
  }

  private runFallback(job: Job): void {
    clearTimeout(job.timer);
    void this.fallback.run(async () => {
      const isPending = this.channel.jobs.has(job.request.id);
      if (!isPending) return;
      try {
        const { polygons, x, y, size } = job.request;
        // A fresh budget per tile would let many small replies form one long microtask chain.
        const work = this.fallbackWork;
        const before = work.cpuMs;
        const masks = await work.run(this.fallbackSteps(waterMaskSteps(polygons, x, y, size)));
        this.finish(job, masks, work.cpuMs - before, "inline");
      } catch (error) {
        this.channel.jobs.delete(job.request.id);
        job.reject(error);
      }
    });
  }

  private *fallbackSteps(steps: Generator<void, WaterMasks>): Generator<void, WaterMasks> {
    for (;;) {
      if (this.disposed) throw new Error("Water compute disposed");
      const result = steps.next();
      if (result.done) return result.value;
      yield;
    }
  }

  private finish(job: Job, masks: WaterMasks, computeMs: number, backend: "worker" | "inline"): void {
    const isPending = this.channel.jobs.has(job.request.id);
    if (!isPending) return;
    clearTimeout(job.timer);
    this.channel.jobs.delete(job.request.id);
    const { x, y, size } = job.request;
    log(
      "water_masks_prepared",
      {
        backend,
        x,
        y,
        size,
        computeMs,
        durationMs: performance.now() - job.started,
        bytes: masks.raster.byteLength + masks.cut.byteLength,
      },
      job.span,
    );
    job.resolve(masks);
  }
}
