/** A shared frame budget for streamed world work; microtasks alone never give rendering a turn. */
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
  private sliceMs = 0;
  maxSliceMs = 0;
  cpuMs = 0;
  yields = 0;
  /** The length of every slice handed back so far (ms), for a log's distribution. */
  readonly slices: number[] = [];

  /** The frame's length as last seen between two slices (ms), for `frameShare`; null before one. */
  private frameMs: number | null = null;

  /**
   * `frameShare`: the slice may also take this share of the frame's length as seen (up to
   * `maxBudgetMs`), so a slow device, whose frames are long anyway, gets through as many frames' worth
   * of work as a fast one. Why: 銀座's paving at play's 4 ms a frame was not laid 420 s after a 移動 on
   * a 4x slower CPU (frames of ~100 ms: 4 % of each); on a 60 Hz device a quarter of 16.7 ms is the
   * 4 ms as before.
   */
  constructor(
    private readonly budgetMs = 4,
    private readonly nextFrame = FrameWork.nextFrame,
    private readonly share: { frameShare: number; maxBudgetMs: number } | null = null,
  ) {}

  /** The slice's budget now (ms): budgetMs, or more on long frames with `share`. */
  private budget(): number {
    if (!this.share || this.frameMs === null) return this.budgetMs;
    const byFrame = this.share.frameShare * this.frameMs;
    return Math.max(this.budgetMs, Math.min(this.share.maxBudgetMs, byFrame));
  }

  private static nextFrame(): Promise<void> {
    return new Promise((resolve) => {
      const hasFrames = typeof requestAnimationFrame === "function";
      if (hasFrames) requestAnimationFrame(() => resolve());
      else setTimeout(resolve, 0);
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
  }

  /** CPU used in the current slice so far (ms). */
  spentMs(): number {
    return this.sliceMs;
  }

  measure<T>(work: () => T): T {
    const start = performance.now();
    try {
      return work();
    } finally {
      const elapsed = performance.now() - start;
      this.cpuMs += elapsed;
      this.sliceMs += elapsed;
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
        : renderEachStep || result.value === true || this.sliceMs >= this.budget();
      if (exhausted) await this.yield();
    }
  }
}
