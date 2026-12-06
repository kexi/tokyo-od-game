/**
 * When the PLATEAU paving of a road load is built: after the bridge decks of the same load.
 *
 * refreshRoads (main.ts) starts two chains that both end in the road queue (SerialWork): the
 * paving's tiles, and the streets' tiles with the worker's graph, whose install lays the bridge decks
 * (water.setRoadsAsync). The queue runs them in the order they arrive, and the paving's tiles often
 * come first (the graph takes seconds): the paving then read groundY where the load's decks were not
 * yet, the riverbed, and stayed under the decks (knowledge/terrain-and-geoid.md「橋の床版の上の歩道」).
 *
 * So paving that arrives before its load's decks is held, and built once they are placed. It goes up
 * without them only (a) while the car waits to be put on its street (the start, a 移動), because the
 * street spawn keeps the car off the kerb and stops waiting for it after 10 s, and the decks come a
 * whole install later; or (b) once nothing will lay decks for the load any more (a failed or empty
 * build). Either way, if the load's decks land afterwards, `decksPlaced` asks for a check.
 *
 * Why not rebuild the paving after every install that lays decks, as relayCuts does round new holes:
 * a rebuild is 0.6–0.9 s of CPU over 140–230 frames (SPAWN, p0), and the streets load again every
 * 300 m driven, so near water every load would build the paving twice. Why not a timer: the install
 * began 2 to 10 s after a start at SPAWN, and over 30 s with GSI's tiles slow.
 */

/**
 * How a load's paving stands to its decks: built after them, built without them (to be checked if
 * they land), or held until they do.
 */
export type PavingArrival = "afterDecks" | "beforeDecks" | "held";

/** What the decks of a load being placed ask of its paving: build the held paving, or check the paving built without them. */
export type PavingOnDecks<T> = { kind: "build"; paving: T } | { kind: "check" } | null;

export class PavingOrder<T> {
  /** The road load the streets and the paving are being read for (refreshRoads' serial). */
  private load = 0;
  /** The newest load whose decks are placed. */
  private placed = 0;
  /** The newest load whose decks are placed, or for which nothing will place them any more. */
  private settled = 0;
  private held: { load: number; paving: T } | null = null;
  /** The load whose paving went up without its decks, to check if they land. */
  private unchecked: number | null = null;
  /** Whether the current load's tiles and first build are still under way (refreshRoads' chain). */
  private isLoading = false;
  /** Builds that may still install streets, and with them decks: refreshRoads', places.json's, a recenter's. */
  private builds = 0;

  /**
   * A road load began, or a 移動 made the one in flight stale (main.ts warpTo): paving still held for
   * an older one is dropped.
   */
  begin(load: number): void {
    this.load = load;
    this.isLoading = true;
    this.unchecked = null;
    const isStale = this.held !== null && this.held.load !== load;
    if (isStale) this.held = null;
  }

  /** The paving of `load` arrived (in the road queue). `isCarWaiting`: the car waits for its street. */
  arrive(load: number, paving: T, isCarWaiting: boolean): PavingArrival {
    const areDecksIn = this.placed >= load;
    if (areDecksIn) return "afterDecks";
    const isWithoutDecks = isCarWaiting || this.settled >= load;
    if (isWithoutDecks) {
      this.unchecked = load;
      return "beforeDecks";
    }
    this.held = { load, paving };
    return "held";
  }

  /**
   * The decks of `load` are placed (in the road queue, right after water.setRoadsAsync). Placed
   * again for the same load (a recenter, places.json), they are the same decks: nothing to do.
   */
  decksPlaced(load: number): PavingOnDecks<T> {
    this.placed = Math.max(this.placed, load);
    this.settled = Math.max(this.settled, load);
    const isUnchecked = this.unchecked === load;
    if (isUnchecked) {
      this.unchecked = null;
      return { kind: "check" };
    }
    const paving = this.release(load);
    return paving === null ? null : { kind: "build", paving };
  }

  /** A build that may install streets (and decks) began. */
  buildStarted(): void {
    this.builds++;
  }

  /**
   * A build ended, installed or not. With nothing else under way, the held paving goes up without
   * its decks ("beforeDecks").
   */
  buildEnded(): T | null {
    this.builds = Math.max(0, this.builds - 1);
    return this.settleIfIdle();
  }

  /** The load's tiles were read and its build ended (refreshRoads' chain is done, well or not). */
  streetsEnded(load: number): T | null {
    const isCurrent = load === this.load;
    if (!isCurrent) return null;
    this.isLoading = false;
    return this.settleIfIdle();
  }

  /**
   * Nothing will lay decks for the current load any more: they are in, or they will not come.
   * Why not release when refreshRoads' chain ends alone: a recenter that starts during the load
   * makes that chain's build stale, and the recenter's own install lays the decks later.
   */
  private settleIfIdle(): T | null {
    const isIdle = !this.isLoading && this.builds === 0;
    if (!isIdle) return null;
    this.settled = Math.max(this.settled, this.load);
    // Held paving is still held only while its decks are not in (decksPlaced releases it).
    const paving = this.release(this.load);
    if (paving !== null) this.unchecked = this.load;
    return paving;
  }

  private release(load: number): T | null {
    const held = this.held;
    const isTheirs = held !== null && held.load === load;
    if (!isTheirs) return null;
    this.held = null;
    return held.paving;
  }
}
