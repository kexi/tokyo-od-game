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

  constructor(
    private readonly budgetMs = 4,
    private readonly nextFrame = FrameWork.nextFrame,
  ) {}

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
    await this.nextFrame();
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

  async run<T>(steps: Generator<void | boolean, T>, renderEachStep = false): Promise<T> {
    for (;;) {
      const result = this.measure(() => steps.next());
      if (result.done) return result.value;
      const covered = FrameWork.coveredBudgetMs;
      const isCovered = covered !== null;
      const exhausted = isCovered
        ? this.sliceMs >= covered
        : renderEachStep || result.value === true || this.sliceMs >= this.budgetMs;
      if (exhausted) await this.yield();
    }
  }
}
