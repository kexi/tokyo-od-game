import { afterEach, describe, expect, it, vi } from "vitest";
import { FrameWork } from "../src/game/frameWork";
import { SerialWork } from "../src/game/serialWork";

afterEach(() => {
  vi.restoreAllMocks();
  FrameWork.coveredBudgetMs = null;
});

describe("world work between frames", () => {
  it("pauses at the CPU budget, resumes on a frame and excludes waiting from CPU time", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let resume = () => {};
    const nextFrame = vi.fn(
      () =>
        new Promise<void>((r) => {
          resume = r;
        }),
    );
    const work = new FrameWork(4, nextFrame);
    let completed = 0;
    function* steps(): Generator<void, number> {
      for (let i = 0; i < 3; i++) {
        now += 2;
        completed++;
        yield;
      }
      return completed;
    }
    const pending = work.run(steps());
    await Promise.resolve();
    expect(completed).toBe(2);
    expect(nextFrame).toHaveBeenCalledOnce();
    now += 500;
    resume();
    expect(await pending).toBe(3);
    expect(work.cpuMs).toBe(6);
    expect(work.maxSliceMs).toBe(4);
  });

  it("with a frame share, takes a share of long frames up to its cap, and the plain budget on short ones", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let frameLength = 100;
    // A frame: the rest of it after the slice handed back (rendering, the game's own update).
    const nextFrame = async () => {
      now += frameLength;
    };
    const work = new FrameWork(4, nextFrame, { frameShare: 0.25, maxBudgetMs: 24 });
    function* steps(count: number): Generator<void> {
      for (let i = 0; i < count; i++) {
        now += 1;
        yield;
      }
    }
    // The plain 4 ms until three frames have stayed long with it; then 24 ms (a quarter of 104 ms, capped).
    await work.run(steps(4 * 3 + 24 * 3));
    expect(work.slices).toEqual([4, 4, 4, 24, 24, 24]);
    // Short frames (16 ms after the slice): it comes down to a quarter of the frame, slice and all
    // (x = (16 + x) / 4, 5.3 ms), as on a 60 Hz device.
    frameLength = 16;
    await work.run(steps(130));
    const settled = work.slices.slice(-10);
    for (const slice of settled) expect(slice).toBeGreaterThanOrEqual(5);
    for (const slice of settled) expect(slice).toBeLessThanOrEqual(6);
    // Then the plain budget again, which such frames no longer leave.
    await work.run(steps(120));
    expect(work.slices.slice(-10)).toEqual(Array(10).fill(4));
    // Without a share, long frames keep the plain budget.
    const plain = new FrameWork(4, nextFrame);
    frameLength = 100;
    await plain.run(steps(12));
    expect(plain.slices).toEqual([4, 4, 4]);
  });

  it("keeps a street that runs at 60 fps there after one dropped frame", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const REFRESH = 1000 / 60;
    // The game's own frame takes 11 ms and is shown at the display's next refresh: with 4 ms of work
    // it makes every one, with a quarter of a dropped frame (8 ms) none.
    let own = 11;
    let shown = 0;
    const lengths: number[] = [];
    const nextFrame = async () => {
      now += own;
      const next = Math.ceil(now / REFRESH - 1e-6) * REFRESH;
      lengths.push(Math.round((next - shown) / REFRESH));
      shown = now = next;
    };
    const work = new FrameWork(4, nextFrame, { frameShare: 0.25, maxBudgetMs: 24 });
    function* steps(count: number): Generator<void> {
      for (let i = 0; i < count; i++) {
        now += 1;
        yield;
      }
    }
    await work.run(steps(20));
    own = 20;
    await work.run(steps(4));
    own = 11;
    await work.run(steps(200));
    expect(lengths.filter((n) => n > 1)).toEqual([2]);
  });

  it("shares one budget between the works of a frame, and stops none of them", async () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    let waiting: ((time: number) => void)[] = [];
    vi.stubGlobal("requestAnimationFrame", (begin: (time: number) => void) => waiting.push(begin));
    try {
      const used: Record<string, number[]> = { streets: [], decks: [], lights: [] };
      let frame = 0;
      function* steps(name: string): Generator<void> {
        for (;;) {
          now += 0.5;
          const slices = (used[name] ??= []);
          slices[frame] = (slices[frame] ?? 0) + 0.5;
          yield;
        }
      }
      for (const name of Object.keys(used)) void new FrameWork().run(steps(name));
      for (frame = 1; frame <= 5; frame++) {
        // Every callback of a frame gets the same time, and what follows each runs before the next.
        const begun = waiting;
        waiting = [];
        now += 16;
        const time = now;
        for (const begin of begun) {
          begin(time);
          for (let i = 0; i < 100; i++) await Promise.resolve();
        }
      }
      expect(used.streets.slice(1)).toEqual([4, 4, 4, 4, 4]);
      expect(used.decks.slice(1)).toEqual([1, 1, 1, 1, 1]);
      expect(used.lights.slice(1)).toEqual([1, 1, 1, 1, 1]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("gives drawing a turn after publishing a mesh even when the CPU budget remains", async () => {
    const order: string[] = [];
    const work = new FrameWork(1000, async () => {
      order.push("frame");
    });
    function* steps(): Generator<boolean> {
      order.push("mesh 1");
      yield true;
      order.push("mesh 2");
      yield true;
    }
    await work.run(steps());
    expect(order).toEqual(["mesh 1", "frame", "mesh 2", "frame"]);
  });

  it("serializes yielding installs and frame changes, and recovers after an install rejects", async () => {
    const queue = new SerialWork();
    const order: string[] = [];
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    const first = queue.run(async () => {
      order.push("old frame start");
      await held;
      order.push("old frame finish");
      throw new Error("install failed");
    });
    const rejection = expect(first).rejects.toThrow("install failed");
    const second = queue.run(async () => {
      order.push("new frame");
      return 42;
    });
    await Promise.resolve();
    expect(order).toEqual(["old frame start"]);
    release();
    await rejection;
    expect(await second).toBe(42);
    expect(order).toEqual(["old frame start", "old frame finish", "new frame"]);
  });

  it("counts the works queued or running until each settles, a rejected one too", async () => {
    const queue = new SerialWork();
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    const first = queue.run(async () => {
      await held;
      throw new Error("install failed");
    });
    const rejection = expect(first).rejects.toThrow("install failed");
    const second = queue.run(async () => 1);
    expect(queue.pending).toBe(2);
    release();
    await rejection;
    await second;
    await Promise.resolve();
    expect(queue.pending).toBe(0);
  });
});

/** Steps of 2 ms each that ask for a turn after every one, as a mesh-publishing stage does. */
function* publishing(count: number, clock: { now: number }, order: string[]): Generator<boolean, void> {
  for (let i = 0; i < count; i++) {
    clock.now += 2;
    order.push(`step ${i + 1}`);
    yield true;
  }
}

/**
 * Under the loading screen (src/game/arrival.ts) the streamed work takes 32 ms slices and skips the
 * turns its steps ask for; in play nothing changes.
 */
describe("world work under the loading screen (FrameWork.coveredBudgetMs)", () => {
  it("ignores the asked-for turns and yields only when the slice reaches 32 ms", async () => {
    const clock = { now: 0 };
    vi.spyOn(performance, "now").mockImplementation(() => clock.now);
    const order: string[] = [];
    const work = new FrameWork(4, async () => {
      order.push("frame");
    });
    FrameWork.coveredBudgetMs = 32;
    await work.run(publishing(20, clock, order), true);
    // 16 steps of 2 ms fill one 32 ms slice; the other 4 end the run without a turn.
    expect(order.filter((o) => o === "frame")).toHaveLength(1);
    expect(order.indexOf("frame")).toBe(16);
    expect(work.yields).toBe(1);
    expect(work.maxSliceMs).toBe(32);
  });

  it("goes back to a turn after every asked-for step once the screen is gone (null)", async () => {
    const clock = { now: 0 };
    vi.spyOn(performance, "now").mockImplementation(() => clock.now);
    const order: string[] = [];
    const work = new FrameWork(4, async () => {
      order.push("frame");
    });
    FrameWork.coveredBudgetMs = 32;
    FrameWork.coveredBudgetMs = null;
    await work.run(publishing(3, clock, order));
    expect(order).toEqual(["step 1", "frame", "step 2", "frame", "step 3", "frame"]);
  });

  it("still yields at a direct yield() under the screen (the install's stages, the worker's swap)", async () => {
    const order: string[] = [];
    const work = new FrameWork(4, async () => {
      order.push("frame");
    });
    FrameWork.coveredBudgetMs = 32;
    await work.measure(() => order.push("stage"));
    await work.yield();
    expect(order).toEqual(["stage", "frame"]);
  });

  it("waits for a yielded promise without stepping: hands the frame back, also under the screen", async () => {
    const order: string[] = [];
    const work = new FrameWork(4, async () => {
      order.push("frame");
    });
    FrameWork.coveredBudgetMs = 32;
    let answer: (value: string) => void = () => {};
    const reply = new Promise<string>((r) => {
      answer = r;
    });
    let steps = 0;
    function* waiting(): Generator<void | Promise<unknown>, string> {
      steps++;
      const got: { value?: string } = {};
      yield reply.then((v) => (got.value = v));
      steps++;
      return got.value ?? "none";
    }
    const pending = work.run(waiting());
    for (let i = 0; i < 20; i++) await Promise.resolve();
    // One step, one frame handed back, then nothing until the answer (a loop of yields spun here).
    expect(steps).toBe(1);
    expect(order).toEqual(["frame"]);
    answer("pieces");
    expect(await pending).toBe("pieces");
    expect(steps).toBe(2);
    expect(work.yields).toBe(1);
  });

  it("goes on after a yielded promise that fails (the steps see no answer)", async () => {
    const work = new FrameWork(4, async () => {});
    function* failing(): Generator<void | Promise<unknown>, string> {
      const got: { value?: string } = {};
      yield Promise.reject(new Error("worker gone")).then((v: string) => (got.value = v));
      return got.value ?? "none";
    }
    expect(await work.run(failing())).toBe("none");
  });
});
