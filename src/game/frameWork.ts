/** Frames longer than this (ms) are long: under it a 60 Hz display shows every one. */
const LONG_FRAME_MS = 20;
/** After this many long frames in a row at the plain budget, the work is not what makes them long. */
const LONG_TO_SHARE = 3;
/** For how many frames the share then holds, before the plain budget is tried again. */
const SHARED_FRAMES = 30;
/** What a work may use in a frame that others have already filled (ms): it goes on, slowly. */
const LEAST_MS = 1;

/** A frame budget for streamed world work; microtasks alone never give rendering a turn. */
export class FrameWork {
  /**
   * While a loading screen covers the world (src/game/arrival.ts), the slice every run() may take
   * before it hands a frame back (ms); null in play. Under it run() ignores the turn a step asks for
   * (`yield true`, renderEachStep): those turns spread the GPU's first use of new meshes over frames
   * a player watches, and nobody watches the covered ones. A direct yield() still yields.
   * Why not a larger budget passed to each FrameWork: the installs, the paving and the decks each
   * make their own, in a dozen places, and the cover is one fact about the page.
   */
  static coveredBudgetMs: number | null = null;
  /**
   * What all works together have used since the last frame (ms), and that frame's time. Why shared: the
   * streets' install, the bridge decks, the far lights and the signs' faces run at the same time while
   * driving, and with 4 ms each they took the frame that each alone would have left whole.
   */
  private static usedMs = 0;
  private static frameTime = -1;
  private sliceMs = 0;
  maxSliceMs = 0;
  cpuMs = 0;
  yields = 0;
  /** The length of every slice handed back so far (ms), for a log's distribution. */
  readonly slices: number[] = [];

  /** The frame's length as last seen between two slices (ms), for `frameShare`; null before one. */
  private frameMs: number | null = null;
  /** Long frames in a row at the plain budget, and the frames for which the share still holds. */
  private longFrames = 0;
  private sharedFrames = 0;
  /** Whether its frames are the page's, which other works have too (a test may give its own). */
  private readonly isOnPage: boolean;

  /**
   * `frameShare`: the slice may also take this share of the frame's length as seen (up to
   * `maxBudgetMs`), so a slow device, whose frames are long anyway, gets through as many frames' worth
   * of work as a fast one. Why: 銀座's paving at play's 4 ms a frame was not laid 420 s after a 移動 on
   * a 4x slower CPU (frames of ~100 ms: 4 % of each); on a 60 Hz device a quarter of 16.7 ms is the
   * 4 ms as before.
   *
   * The share is taken only once frames have stayed long at `budgetMs`, and given up again now and then
   * to see whether they still are. Why: one frame dropped for any reason made the next slice twice as
   * long, that slice made the next frame drop too, and a street that would have run at 60 fps under
   * 4 ms slices stayed at 30 until the load was in.
   */
  constructor(
    private readonly budgetMs = 4,
    private readonly nextFrame = FrameWork.nextFrame,
    private readonly share: { frameShare: number; maxBudgetMs: number } | null = null,
  ) {
    this.isOnPage = nextFrame === FrameWork.nextFrame;
  }

  /** The slice's budget now (ms): budgetMs, or more on long frames with `share`. */
  private budget(): number {
    if (!this.share || this.frameMs === null || this.sharedFrames === 0) return this.budgetMs;
    const byFrame = this.share.frameShare * this.frameMs;
    return Math.max(this.budgetMs, Math.min(this.share.maxBudgetMs, byFrame));
  }

  private static nextFrame(): Promise<void> {
    return new Promise((resolve) => {
      const hasFrames = typeof requestAnimationFrame === "function";
      const begin = (time: number) => {
        // Every callback of one frame gets the same time.
        if (time !== FrameWork.frameTime) FrameWork.usedMs = 0;
        FrameWork.frameTime = time;
        resolve();
      };
      if (hasFrames) requestAnimationFrame(begin);
      else setTimeout(() => begin(performance.now()), 0);
    });
  }

  async yield(): Promise<void> {
    this.maxSliceMs = Math.max(this.maxSliceMs, this.sliceMs);
    this.slices.push(this.sliceMs);
    this.yields++;
    const handedBack = performance.now();
    await this.nextFrame();
    // The frame: the wait for it and the slice before it.
    this.frameMs = performance.now() - handedBack + this.sliceMs;
    this.sliceMs = 0;
    if (this.sharedFrames > 0) {
      this.sharedFrames--;
      return;
    }
    this.longFrames = this.frameMs > LONG_FRAME_MS ? this.longFrames + 1 : 0;
    if (this.longFrames < LONG_TO_SHARE) return;
    this.longFrames = 0;
    this.sharedFrames = SHARED_FRAMES;
  }

  /** CPU used in the current slice so far (ms). */
  spentMs(): number {
    return this.sliceMs;
  }

  /** Whether the frame is to be handed back: this slice is used up, or all the works' together are. */
  isSpent(): boolean {
    const budget = this.budget();
    if (this.sliceMs >= budget) return true;
    return this.isOnPage && this.sliceMs >= LEAST_MS && FrameWork.usedMs >= budget;
  }

  measure<T>(work: () => T): T {
    const start = performance.now();
    try {
      return work();
    } finally {
      const elapsed = performance.now() - start;
      this.cpuMs += elapsed;
      this.sliceMs += elapsed;
      if (this.isOnPage) FrameWork.usedMs += elapsed;
      this.maxSliceMs = Math.max(this.maxSliceMs, this.sliceMs);
    }
  }

  /**
   * Run `steps` a slice a frame. A step may yield `true` to have its frame drawn now (renderEachStep),
   * or a promise to wait for (a Worker's answer): the frame is handed back and the steps go on once it
   * settles, without a slice spent polling for it.
   */
  async run<T>(steps: Generator<void | boolean | Promise<unknown>, T>, renderEachStep = false): Promise<T> {
    for (;;) {
      const result = this.measure(() => steps.next());
      if (result.done) return result.value;
      if (result.value instanceof Promise) {
        await this.yield();
        await result.value.catch(() => undefined);
        continue;
      }
      const covered = FrameWork.coveredBudgetMs;
      const isCovered = covered !== null;
      const exhausted = isCovered
        ? this.sliceMs >= covered
        : renderEachStep || result.value === true || this.isSpent();
      if (exhausted) await this.yield();
    }
  }
}
