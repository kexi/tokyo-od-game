import type { BufferAttribute, BufferGeometry, InterleavedBufferAttribute, Matrix4, TypedArray } from "three";
import { FrameWork } from "../game/frameWork";
import { SerialWork } from "../game/serialWork";
import { newSpan, warn, type Span } from "../log";
import type { BuildingRecords, RecordCounts, RecordSource } from "./buildingRecords";
import {
  buildingFacadeSteps,
  type BuildingAttribute,
  type BuildingFacadeData,
  type BuildingFacadeInput,
} from "./buildingFacadeData";

export type BuildingFacadeRequest = { id: number; input: BuildingFacadeInput };
/** What one preparation cost (ms; `mainMs` on this thread, `durationMs` from the call to the answer). */
export type BuildingFacadeMetrics = {
  key: string;
  backend: "worker" | "inline";
  vertices: number;
  computeMs: number;
  prepareMs: number;
  sendMs: number;
  mainMs: number;
  durationMs: number;
  maxSliceMs: number;
  yields: number;
  /** Where the mesh's building records came from, and how many said what (buildingRecords.ts). */
  source: RecordSource;
  records: RecordCounts;
  /** Reading them on this thread (ms), before the preparation was asked for. */
  readMs: number;
};
/** A mesh's building records as BuildingFacadePlugin read them, and what the log says of them. */
export type RecordRead = {
  records: BuildingRecords | null;
  source: RecordSource;
  counts: RecordCounts;
  readMs: number;
};
const NO_RECORDS: RecordRead = {
  records: null,
  source: "none",
  counts: { buildings: 0, usage: 0, unknownUsage: 0, storeys: 0 },
  readMs: 0,
};
export type BuildingFacadeReply =
  | { id: number; data: BuildingFacadeData; computeMs: number }
  | { id: number; error: string };
type Job = {
  request: BuildingFacadeRequest;
  span: Span;
  key: string;
  read: RecordRead;
  started: number;
  prepareMs: number;
  sendMs: number;
  timer: ReturnType<typeof setTimeout>;
  resolve(data: BuildingFacadeData): void;
  reject(error: unknown): void;
};

function snapshot(attribute: BufferAttribute | InterleavedBufferAttribute): BuildingAttribute {
  const isInterleaved = "data" in attribute;
  return {
    array: isInterleaved ? attribute.data.array : attribute.array,
    itemSize: attribute.itemSize,
    normalized: attribute.normalized,
    count: attribute.count,
    stride: isInterleaved ? attribute.data.stride : attribute.itemSize,
    offset: isInterleaved ? attribute.offset : 0,
    interleaved: isInterleaved,
    halfFloat: "isFloat16BufferAttribute" in attribute && attribute.isFloat16BufferAttribute === true,
  };
}

/** The CPU geometry stays attached; only native copies of its attribute arrays are transferred. */
function transferableInput(input: BuildingFacadeInput): BuildingFacadeInput {
  const copies = new Map<TypedArray, TypedArray>();
  const copy = (value: BuildingAttribute): BuildingAttribute => {
    let array = copies.get(value.array);
    const isNewArray = !array;
    if (isNewArray) {
      array = value.array.slice() as TypedArray;
      copies.set(value.array, array);
    }
    return { ...value, array: array! };
  };
  // Copied too (a few bytes a building): a worker that fails after the send leaves the fallback
  // the originals, where transferring them would have left it detached arrays (the height rule).
  const records = input.records && {
    usage: input.records.usage.slice(),
    zone: input.records.zone.slice(),
    storeys: input.records.storeys.slice(),
    seed: input.records.seed.slice(),
  };
  const index = input.index ? input.index.slice() : null;
  return {
    ...input,
    position: copy(input.position),
    ids: input.ids ? copy(input.ids) : null,
    records,
    index,
  };
}

/** The records' arrays, to transfer with the request. */
function recordBuffers(records: BuildingRecords | null): ArrayBuffer[] {
  if (!records) return [];
  return [records.usage, records.zone, records.storeys, records.seed]
    .map((array) => array.buffer)
    .filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);
}

export class BuildingFacadeCompute {
  private worker: Worker | null = null;
  private failed = false;
  private disposed = false;
  private serial = 0;
  private readonly jobs = new Map<number, Job>();
  private readonly fallback = new SerialWork();
  private readonly fallbackJobs = new Set<Job>();
  /**
   * Told each preparation's cost (BuildingFacadePlugin sums them into one line per load). Why not a
   * log line per preparation, as the October PR wrote: a near tile is about one mesh, a district is
   * 300–500 of them, and the lines (1,600–1,750 over a start and four warps, against ~600 for all
   * else) pushed session_start and the failures' context out of the page's 2,000-line ring.
   */
  onPrepared: ((metrics: BuildingFacadeMetrics) => void) | null = null;

  constructor(
    private readonly createWorker = () =>
      new Worker(new URL("./buildingFacade.worker.ts", import.meta.url), { type: "module" }),
  ) {}

  /**
   * `read`: the mesh's building records (read on this thread while its tile still holds its
   * tables), handed over to the worker; the rest of it only goes to the log line.
   */
  prepare(
    geometry: BufferGeometry,
    matrix: Matrix4,
    key: string,
    read: RecordRead = NO_RECORDS,
  ): Promise<BuildingFacadeData> {
    if (this.disposed) return Promise.reject(new Error("Building façade preparation disposed"));
    const started = performance.now();
    const position = snapshot(geometry.getAttribute("position"));
    const ids = geometry.getAttribute("_batchid") ?? geometry.getAttribute("_feature_id_0");
    const input = {
      position,
      ids: ids ? snapshot(ids) : null,
      matrix: matrix.elements.slice(),
      records: read.records,
      index: (geometry.getIndex()?.array ?? null) as Uint16Array | Uint32Array | null,
    };
    return new Promise((resolve, reject) => {
      const job: Job = {
        request: { id: ++this.serial, input },
        span: newSpan("building"),
        key,
        read,
        started,
        prepareMs: performance.now() - started,
        sendMs: 0,
        resolve,
        reject,
        timer: setTimeout(() => this.fail("Building façade worker timed out"), 30000),
      };
      this.jobs.set(job.request.id, job);
      try {
        const readyStart = performance.now();
        const worker = this.ready();
        job.prepareMs += performance.now() - readyStart;
        const isInline = !worker;
        if (isInline) {
          this.runFallback(job);
          return;
        }
        const start = performance.now();
        const transfer = transferableInput(input);
        const buffers = [
          ...new Set(
            [
              transfer.position.array.buffer,
              transfer.ids?.array.buffer,
              transfer.index?.buffer,
              ...recordBuffers(transfer.records),
            ].filter((b): b is ArrayBuffer => b instanceof ArrayBuffer),
          ),
        ];
        // Original vertex arrays remain owned by rendering/physics and the exact failure fallback.
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        worker.postMessage({ id: job.request.id, input: transfer } satisfies BuildingFacadeRequest, buffers);
        job.sendMs = performance.now() - start;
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
    worker.addEventListener("message", (event: MessageEvent<BuildingFacadeReply>) => {
      const reply = event.data;
      const job = this.jobs.get(reply.id);
      if (!job) return;
      const hasError = "error" in reply;
      if (hasError) {
        this.fail(reply.error);
        return;
      }
      this.finish(job, reply.data, "worker", reply.computeMs, 0, 0);
    });
    worker.addEventListener("error", (event) => {
      event.preventDefault();
      // A script that fails to load (404 chunk, CSP) fires an error event
      // with no message; without a fallback the failure log loses its reason.
      this.fail(event.message || "Building façade worker failed to load");
    });
    worker.addEventListener("messageerror", () =>
      this.fail("Building façade worker reply could not be decoded"),
    );
    return worker;
  }

  private finish(
    job: Job,
    data: BuildingFacadeData,
    backend: "worker" | "inline",
    computeMs: number,
    maxSliceMs: number,
    yields: number,
  ): void {
    if (this.disposed) return;
    clearTimeout(job.timer);
    this.jobs.delete(job.request.id);
    this.onPrepared?.({
      key: job.key,
      backend,
      vertices: job.request.input.position.count,
      computeMs,
      prepareMs: job.prepareMs,
      sendMs: job.sendMs,
      mainMs: job.read.readMs + job.prepareMs + job.sendMs + (backend === "inline" ? computeMs : 0),
      durationMs: performance.now() - job.started,
      maxSliceMs,
      yields,
      source: job.read.source,
      records: job.read.counts,
      readMs: job.read.readMs,
    });
    job.resolve(data);
  }

  private fail(error: string): void {
    if (this.failed) return;
    this.failed = true;
    warn("building_worker_failed", { error }, this.jobs.values().next().value?.span);
    this.worker?.terminate();
    this.worker = null;
    for (const job of this.jobs.values()) this.runFallback(job);
  }

  private runFallback(job: Job): void {
    clearTimeout(job.timer);
    this.jobs.delete(job.request.id);
    this.fallbackJobs.add(job);
    void this.fallback.run(async () => {
      try {
        if (this.disposed) return;
        const work = new FrameWork();
        const data = await work.run(this.fallbackSteps(job));
        this.finish(job, data, "inline", work.cpuMs, work.maxSliceMs, work.yields);
      } catch (error) {
        job.reject(error);
      } finally {
        this.fallbackJobs.delete(job);
      }
    });
  }

  private *fallbackSteps(job: Job): Generator<void, BuildingFacadeData> {
    const steps = buildingFacadeSteps(job.request.input);
    for (;;) {
      if (this.disposed) throw new Error("Building façade preparation disposed");
      const result = steps.next();
      if (result.done) return result.value;
      yield;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.worker?.terminate();
    this.worker = null;
    this.failed = true;
    for (const job of [...this.jobs.values(), ...this.fallbackJobs]) {
      clearTimeout(job.timer);
      job.reject(new Error("Building façade preparation disposed"));
    }
    this.jobs.clear();
    this.fallbackJobs.clear();
  }
}
