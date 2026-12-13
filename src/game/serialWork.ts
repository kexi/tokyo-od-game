/** A frame change cannot interleave with a road install that is yielding to rendering. */
export class SerialWork {
  private tail: Promise<unknown> = Promise.resolve();
  /**
   * Works queued or running, not yet settled: a loading screen (src/game/arrival.ts) lifts only on an
   * empty queue. Counted from run() to the work's end, so a work queued behind another counts while
   * it waits.
   */
  pending = 0;

  run<T>(work: () => Promise<T>): Promise<T> {
    this.pending++;
    const next = this.tail.then(work);
    const settle = () => {
      this.pending--;
    };
    next.then(settle, settle);
    this.tail = next.catch(() => undefined);
    return next;
  }
}
