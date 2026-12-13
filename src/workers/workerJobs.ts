// The page's side of the game's compute Workers (#190, cut from #131): starting one on first use, the
// jobs it has in hand by id, their timeouts, and giving the Worker up on its first failure (a reply
// carrying an error, a script that fails to load or throws, a reply that cannot be decoded, a send
// that throws, a job past its time), after which every job left runs another way (each owner's
// fallback, frame-sliced on the page). The owners (DemCompute, WaterCompute, TerrainCompute,
// BuildingFacadeCompute) keep what differs: what a job carries, what is copied or transferred, how
// the fallback runs, and what is logged when a job is done.
import { warn, type Span } from "../log";

/** A Worker's reply to job `id`: its result, or why it failed. */
export type WorkerReply<T extends object> = ({ id: number } & T) | { id: number; error: string };

/** A job in hand: the span its Worker's failure is logged in, and its timeout. */
export type WorkerJob = { span: Span; timer: ReturnType<typeof setTimeout> };

/** The log events a compute Worker's failure is written as (logEvents.ts, `failedWith()`). */
export type WorkerFailEvent =
  | "dem_worker_failed"
  | "water_worker_failed"
  | "terrain_worker_failed"
  | "building_worker_failed"
  | "paving_worker_failed";

/** How long a job may take on the Worker before the Worker is given up (ms). */
export const WORKER_JOB_TIMEOUT_MS = 30_000;

export type WorkerJobsOptions<Job extends WorkerJob, Done extends object> = {
  /** How the failures read: "<label> worker timed out", "… failed to load", "… reply could not be decoded". */
  label: string;
  failEvent: WorkerFailEvent;
  create: () => Worker;
  /** Job `job`'s result came back from the Worker (it is still in `jobs`: the owner takes it out). */
  onDone(job: Job, done: Done): void;
  /** The Worker is given up: run `job` (still in `jobs`) another way. Called for each job left. */
  onFallback(job: Job): void;
};

export class WorkerJobs<Job extends WorkerJob, Done extends object> {
  /** The jobs sent or about to be sent, by id; the owner takes each out once it is settled. */
  readonly jobs = new Map<number, Job>();
  private worker: Worker | null = null;
  private serial = 0;
  private isFailed = false;
  private isClosed = false;

  constructor(private readonly options: WorkerJobsOptions<Job, Done>) {}

  /** The Worker has failed (or the owner closed it): jobs run the other way from now on. */
  get failed(): boolean {
    return this.isFailed;
  }

  /** A new job's id. */
  nextId(): number {
    return ++this.serial;
  }

  /** A job's timeout: past it the Worker is given up (and the job runs the other way). */
  startTimer(): ReturnType<typeof setTimeout> {
    return setTimeout(() => this.fail(`${this.options.label} worker timed out`), WORKER_JOB_TIMEOUT_MS);
  }

  /** The Worker, started on first use; null once it has failed or been closed. May throw (the constructor). */
  ready(): Worker | null {
    if (this.isFailed) return null;
    if (this.worker) return this.worker;
    const { label, create } = this.options;
    const worker = create();
    this.worker = worker;
    worker.addEventListener("message", (event: MessageEvent<WorkerReply<Done>>) => {
      // A reply from a Worker given up since (its jobs went the other way), or after closing.
      const isActive = worker === this.worker && !this.isClosed;
      if (!isActive) return;
      const reply = event.data;
      const job = this.jobs.get(reply.id);
      if (!job) return;
      const hasError = "error" in reply;
      if (hasError) {
        this.fail(reply.error);
        return;
      }
      this.options.onDone(job, reply as Done);
    });
    worker.addEventListener("error", (event) => {
      event.preventDefault();
      // A script that fails to load (404, CSP) fires an ErrorEvent without a message; the log schema
      // wants the string.
      this.fail(event.message || `${label} worker failed to load`);
    });
    worker.addEventListener("messageerror", () => this.fail(`${label} worker reply could not be decoded`));
    return worker;
  }

  /**
   * Give the Worker up (once; not after closing): log why, in the first job's span, stop it, and hand
   * every job left to the fallback.
   */
  fail(error: string): void {
    const isStopped = this.isFailed || this.isClosed;
    if (isStopped) return;
    this.isFailed = true;
    warn(this.options.failEvent, { error }, this.jobs.values().next().value?.span);
    this.worker?.terminate();
    this.worker = null;
    for (const job of this.jobs.values()) this.options.onFallback(job);
  }

  /** Stop the Worker for good (the owner disposed): nothing is logged and no job is handed on. */
  close(): void {
    this.isClosed = true;
    this.isFailed = true;
    this.worker?.terminate();
    this.worker = null;
  }
}
