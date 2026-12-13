// The shared page side of the compute Workers (#190): what every owner (DEM, water, terrain, building
// façades) now gets from one place. Each owner's own tests still check its results and fallbacks.
import { afterEach, expect, it, vi } from "vitest";
import { newSpan, onLogLine } from "../src/log";
import { WORKER_JOB_TIMEOUT_MS, WorkerJobs, type WorkerJob } from "../src/workers/workerJobs";

class WorkerStub extends EventTarget {
  posted: unknown[] = [];
  postMessage(message: unknown): void {
    this.posted.push(message);
  }
  terminate = vi.fn();
}

type Job = WorkerJob & { id: number };

/** A channel over stub Workers (a new one each start), recording what it hands on. */
function channel() {
  const workers: WorkerStub[] = [];
  const done: Array<[number, unknown]> = [];
  const fellBack: number[] = [];
  const jobs: WorkerJobs<Job, { value: number }> = new WorkerJobs<Job, { value: number }>({
    label: "Test",
    failEvent: "water_worker_failed",
    create: () => {
      const worker = new WorkerStub();
      workers.push(worker);
      return worker as unknown as Worker;
    },
    onDone: (job, reply) => {
      jobs.jobs.delete(job.id);
      done.push([job.id, reply.value]);
    },
    onFallback: (job) => {
      jobs.jobs.delete(job.id);
      fellBack.push(job.id);
    },
  });
  const add = () => {
    const id = jobs.nextId();
    jobs.jobs.set(id, { id, span: newSpan("water"), timer: jobs.startTimer() });
    return id;
  };
  return { jobs, workers, done, fellBack, add };
}

/** The warn lines written while `run` runs. */
function warned(run: () => void): Array<Record<string, unknown>> {
  const lines: Array<Record<string, unknown>> = [];
  const off = onLogLine((line) => lines.push(JSON.parse(line) as Record<string, unknown>));
  try {
    run();
  } finally {
    off();
  }
  return lines.filter((l) => l.event === "water_worker_failed");
}

afterEach(() => {
  vi.useRealTimers();
});

it("starts one Worker on first use and hands each reply to its job by id", () => {
  const c = channel();
  const a = c.add();
  const b = c.add();
  const worker = c.jobs.ready() as unknown as WorkerStub;
  expect(c.jobs.ready()).toBe(worker);
  expect(c.workers).toHaveLength(1);
  worker.dispatchEvent(new MessageEvent("message", { data: { id: b, value: 2 } }));
  worker.dispatchEvent(new MessageEvent("message", { data: { id: a, value: 1 } }));
  // A reply for a job no longer in hand is dropped.
  worker.dispatchEvent(new MessageEvent("message", { data: { id: 99, value: 9 } }));
  expect(c.done).toEqual([
    [b, 2],
    [a, 1],
  ]);
  expect(c.jobs.failed).toBe(false);
});

it.each([
  [
    "a reply with an error",
    "failed in the Worker",
    (w: WorkerStub) =>
      w.dispatchEvent(new MessageEvent("message", { data: { id: 1, error: "failed in the Worker" } })),
  ],
  [
    "an error event without a message (a script that fails to load)",
    "Test worker failed to load",
    (w: WorkerStub) => w.dispatchEvent(new Event("error", { cancelable: true })),
  ],
  [
    "an error event",
    "crashed",
    (w: WorkerStub) =>
      w.dispatchEvent(Object.assign(new Event("error", { cancelable: true }), { message: "crashed" })),
  ],
  [
    "a reply that cannot be decoded",
    "Test worker reply could not be decoded",
    (w: WorkerStub) => w.dispatchEvent(new MessageEvent("messageerror")),
  ],
])(
  "gives the Worker up on %s: logs once, stops it, hands every job left to the fallback",
  (_name, error, failWith) => {
    const c = channel();
    c.add();
    c.add();
    const worker = c.jobs.ready() as unknown as WorkerStub;
    const lines = warned(() => {
      failWith(worker);
      // A second failure is not logged again.
      worker.dispatchEvent(new MessageEvent("messageerror"));
    });
    expect(lines.map((l) => l.error)).toEqual([error]);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(c.fellBack).toEqual([1, 2]);
    expect(c.jobs.failed).toBe(true);
    expect(c.jobs.ready()).toBeNull();
    // A late reply from the Worker given up goes nowhere.
    c.add();
    worker.dispatchEvent(new MessageEvent("message", { data: { id: 3, value: 3 } }));
    expect(c.done).toEqual([]);
  },
);

it("gives the Worker up when a job runs past its time", () => {
  vi.useFakeTimers();
  const c = channel();
  c.add();
  c.jobs.ready();
  const lines = warned(() => vi.advanceTimersByTime(WORKER_JOB_TIMEOUT_MS + 1));
  expect(lines.map((l) => l.error)).toEqual(["Test worker timed out"]);
  expect(c.fellBack).toEqual([1]);
});

it("closing stops the Worker without logging or handing jobs on, and ignores its replies", () => {
  const c = channel();
  c.add();
  const worker = c.jobs.ready() as unknown as WorkerStub;
  const lines = warned(() => {
    c.jobs.close();
    c.jobs.fail("after closing");
  });
  expect(lines).toEqual([]);
  expect(worker.terminate).toHaveBeenCalledTimes(1);
  expect(c.fellBack).toEqual([]);
  worker.dispatchEvent(new MessageEvent("message", { data: { id: 1, value: 1 } }));
  expect(c.done).toEqual([]);
  expect(c.jobs.ready()).toBeNull();
});
