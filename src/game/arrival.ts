/**
 * 到着: when the loading screen after a 移動 or スタート lifts (knowledge/warp-arrival.md).
 *
 * The frame loop (main.ts stepArrival) reads the world's gates each frame and hands them here with
 * the frame's wall time; this decides what the screen says, how full its bar is, and whether it
 * lifts. The screen itself is src/game/arrivalScreen.ts. Nothing here touches the world: the warp's
 * own waits (warping, needsStreetSpawn and their 12 s, 10 s and the street search's, streetSpawn.ts) stay as they were, and their
 * outcome is only read.
 *
 * It lifts once the car has landed, the town round it is in (or 12 s have gone, as the warp's landing
 * waits), the road work is done and the car stands on its street; then, from where the camera now is,
 * it waits for 8 frames in a row with no spike among them and for half the hour's traffic, for 1.5 s
 * at most (3 s for a warp into its whole town). Whatever is missing, it is gone by 20 s on the wall
 * and its fade. From the finish until PACE_AFTER_LIFT_MS after the lift the town's tiles are parsed
 * one at a time (Buildings.paceUntil).
 *
 * Why not lift as soon as the car is placed (as the car was let go before): the streets' install and
 * the paving went on for up to 15 s after it, with the town half built and the traffic still to come
 * (5 warps of 2026-12-07: 12–23 s to the car, the install going on after it).
 * Why the frame check: the first frames over new meshes are long (the GPU's first use of them), and a
 * player let go into them meets the stutter instead of the screen.
 */

import type { Span } from "../log";

export type ArrivalKind = "start" | "warp";

/** What the frame loop reads of the world each frame (main.ts arrivalGates). */
export type ArrivalGates = {
  /** The warp has landed (main.ts warping === null): its ground, decks and town, or their 12 s. */
  landed: boolean;
  /** The road tiles of where the car stands have arrived (their centre within 300 m of it). */
  roadData: boolean;
  /** How far the town within 300 m of the car has loaded, 0..1 (Buildings.nearbyLoadProgress). */
  town: number;
  /**
   * No road tiles loading or to be read again, no frame change, nothing in the road queue, and the
   * paving of this load laid (or waited for its 10 s, as the car's kerbs are).
   */
  roadsIdle: boolean;
  /** The car stands on its street after landing (or the street search gave up: src/game/streetSpawn.ts). */
  onStreet: boolean;
  /** The traffic's cars over the hour's target (1 when the target is 0). */
  trafficShare: number;
};

/** The line the screen shows: the first thing still missing. */
export type ArrivalStage = "roads" | "town" | "install" | "street";
/**
 * Why it lifted: everything in (`ready`), everything but the town, cut at the landing's 12 s
 * (`town_timeout`, as the warp lands without it today), or the 20 s cap (`timeout`).
 */
export type ArrivalLift = "ready" | "town_timeout" | "timeout";
export type ArrivalGate = "landed" | "roadData" | "town" | "roadsIdle" | "onStreet" | "finish";

export type ArrivalView = {
  stage: ArrivalStage;
  /** The town's share loaded, rounded down (never 100 while some is missing). */
  townPercent: number;
  /** The bar, 0..1, never going back within one arrival. */
  progress: number;
  /** Set on the frame it lifts. */
  lift: ArrivalLift | null;
};

/**
 * After this long on the arrival's clock it lifts whatever is missing (ms). The clock is the wall's,
 * every frame counted in full, less the time the tab was hidden (skipHidden). Why not a cap on each
 * frame instead (250 ms, then 1 s): a busy page's frames over the cap were counted short, and the
 * 20 s closed at 20.4 s on the wall, a finish's 1.5 s at up to 8.5 s (review r2).
 */
export const ARRIVAL_TIMEOUT_MS = 20_000;
/** The longest the finish (steady frames, traffic) is waited for (ms): a start's, and a warp's that lifts without its town. */
export const FINISH_CAP_MS = 1_500;
/**
 * The longest the finish of a warp into its whole town is waited for (ms). Why longer: the frames
 * after such a lift ran 117–217 ms for 2 s (the far town's first draws), over the 133 ms of the base
 * placing its car 12–23 s on; the speed had room (median 7.0 s against 11.8 s allowed). Why not the
 * start's or a town_timeout's: the start's time had none (9.2 s against 10.7 s), and the slowest warps
 * are the town's 12 s ones, whose max sets the other bar.
 */
export const WARP_FINISH_CAP_MS = 3_000;
/** The finish's window: the last this many frames, none of them a spike, let it lift. */
export const STEADY_FRAMES = 8;
/** A frame this short is never a spike (ms): a fast machine's frames are judged by it alone. */
export const STEADY_FRAME_MS = 50;
/** A frame longer than this is always a spike (ms), however long the window's others are. */
export const SPIKE_CEILING_MS = 100;
/**
 * A frame at this many times the window's median or more is a spike (the first draw over new meshes).
 * Why relative: on a busy machine every frame took 50–117 ms after the lift, so 8 frames of 50 ms
 * never came and every finish ran to its 1.5 s cap (15 of 15), the frames it was there to wait out
 * long gone.
 */
export const SPIKE_RATIO = 2;
/** The traffic's share of the hour's target the finish waits for. */
export const TRAFFIC_SHARE = 0.5;
/** The town counts as in at this share (as the warp's landing: main.ts finishWarp). */
export const TOWN_READY = 0.999;
/**
 * The town is waited for this long on the arrival's clock, then it lifts without it (`town_timeout`):
 * the warp's own 12 s (main.ts finishWarp). Why its own clock and not the landing: under the screen
 * the car can land on its street before the town is in, and the town round the street is waited for
 * after it.
 */
export const TOWN_CAP_MS = 12_000;
/** The slice a FrameWork takes under the screen before it hands back a frame (ms, FrameWork.coveredBudgetMs). */
export const COVERED_SLICE_MS = 32;
/** How long the screen takes to fade out (ms; none with prefers-reduced-motion). */
export const FADE_MS = 250;
/**
 * From the finish until this long after the lift the town's tiles are parsed one at a time
 * (Buildings.paceUntil, ms): the fade and the 2 s after it, the frames a player just let go meets.
 */
export const PACE_AFTER_LIFT_MS = 3_000;
/** Between two toasts held under the screen as they come out after it (ms; a toast stays 3.3 s). */
export const HELD_TOAST_GAP_MS = 1_000;

/**
 * The bar's share of each step, adding up to 1. The town is the longest wait of a warp (6–9 s of the
 * 12–23 s measured), the road work the next (5–15 s, now under the screen in fewer, longer slices).
 */
const WEIGHTS = { roadData: 0.15, town: 0.35, landed: 0.1, roadsIdle: 0.25, onStreet: 0.1, finish: 0.05 };

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export class Arrival {
  /** The arrival's own clock (ms): wall time since it began or was sent elsewhere, less the tab's hidden time. */
  clockMs = 0;
  /** Since when each gate now met has been met (ms on the clock), for arrival_lifted. */
  gatesMs: Partial<Record<ArrivalGate, number>> = {};
  /** Set once it lifts; the screen then fades out. */
  lifted: ArrivalLift | null = null;
  private lastWall: number;
  /** The clock's time the finish began at, while every gate is met. */
  private finishSince: number | null = null;
  /** The finish's last STEADY_FRAMES frames (ms, as the clock counts them). */
  private finishFrames: number[] = [];
  private best = 0;
  /**
   * Whether the town's progress has been read for this place: below TOWN_READY once (its load began)
   * or landed. Before, it still reads the last place's town, all in.
   */
  private isTownRead = false;

  /**
   * `startedAt`: the wall time it began (ms, the frames' clock: performance.now()); `span`: its log
   * lines' (arrival_shown, arrival_lifted).
   */
  constructor(
    public kind: ArrivalKind,
    public label: string,
    startedAt: number,
    readonly span: Span,
  ) {
    this.lastWall = startedAt;
  }

  /** Another 移動 chosen while this one loads: the same screen, the new place, from the start. */
  retarget(kind: ArrivalKind, label: string, at: number): void {
    this.kind = kind;
    this.label = label;
    this.lastWall = at;
    this.clockMs = 0;
    this.gatesMs = {};
    this.lifted = null;
    this.finishSince = null;
    this.finishFrames = [];
    this.best = 0;
    this.isTownRead = false;
  }

  /** Every gate is met and it waits for its finish: steady frames from where the camera now is. */
  get isFinishing(): boolean {
    return this.finishSince !== null && this.lifted === null;
  }

  /**
   * Whether the world is drawn under it (main.ts skips the draw otherwise): in its finish, and in the
   * last FINISH_CAP_MS before its 20 s cap. Why the cap's last stretch too: a screen that lifts there
   * has had no finish, and the new town's first draw (up to 1.7 s, headless under load) came after it,
   * in front of the player, holding the fade's close back to 21.9 s.
   */
  get isDrawing(): boolean {
    const isNearCap = this.clockMs >= ARRIVAL_TIMEOUT_MS - FINISH_CAP_MS;
    return this.lifted === null && (this.finishSince !== null || isNearCap);
  }

  /** The gates of `g` still missing (arrival_timeout). */
  missing(g: ArrivalGates): ArrivalGate[] {
    const out: ArrivalGate[] = [];
    if (!g.landed) out.push("landed");
    if (!g.roadData) out.push("roadData");
    if (!this.isTownIn(g)) out.push("town");
    if (!g.roadsIdle) out.push("roadsIdle");
    if (!g.onStreet) out.push("onStreet");
    const isFinishing = out.length === 0;
    if (isFinishing) out.push("finish");
    return out;
  }

  /**
   * The tab was hidden from `from` to `to` (wall ms): what of it came after the last frame is not
   * counted (no frame runs in a hidden tab, and the first one back would hold all of it). Why not a
   * clock that stops by itself: the frame after a minute hidden looks like a minute-long frame of a
   * busy page, which is counted in full.
   */
  skipHidden(from: number, to: number): void {
    this.lastWall += Math.max(0, to - Math.max(from, this.lastWall));
  }

  /** One frame at wall time `wall` (ms) with the world's gates `g`. */
  step(wall: number, g: ArrivalGates): ArrivalView {
    const frameMs = Math.max(0, wall - this.lastWall);
    this.lastWall = wall;
    this.clockMs += frameMs;
    this.isTownRead ||= g.landed || g.town < TOWN_READY;
    // The town shown and counted: none until it is read for this place.
    const town = this.isTownRead ? clamp01(g.town) : 0;
    const isTownIn = this.isTownRead && this.isTownIn(g);
    // The road work counts once the roads of the place are in: before their load starts it is idle too.
    const areRoadsDone = g.roadData && g.roadsIdle;
    const isOnStreet = g.landed && g.onStreet;
    this.note("landed", g.landed);
    this.note("roadData", g.roadData);
    this.note("town", isTownIn);
    this.note("roadsIdle", areRoadsDone);
    this.note("onStreet", isOnStreet);
    const areGatesMet = g.landed && isTownIn && areRoadsDone && isOnStreet;
    const isWarpIntoTown = this.kind === "warp" && g.town >= TOWN_READY;
    const finishCapMs = isWarpIntoTown ? WARP_FINISH_CAP_MS : FINISH_CAP_MS;
    const finishShare = this.finish(areGatesMet, frameMs, g.trafficShare, finishCapMs);
    const isFinished = finishShare >= 1;
    // The last frame before the cap lifts: the next, as long as this one, would end past it, and the
    // fade would then close the screen past ARRIVAL_TIMEOUT_MS + FADE_MS.
    const isTimedOut = this.clockMs + frameMs >= ARRIVAL_TIMEOUT_MS;
    const lift: ArrivalLift | null = isFinished
      ? g.town >= TOWN_READY
        ? "ready"
        : "town_timeout"
      : isTimedOut
        ? "timeout"
        : null;
    if (lift !== null) {
      this.lifted = lift;
      this.note("finish", isFinished);
    }
    const townShare = isTownIn ? 1 : town;
    const share =
      (g.roadData ? WEIGHTS.roadData : 0) +
      WEIGHTS.town * townShare +
      (g.landed ? WEIGHTS.landed : 0) +
      (areRoadsDone ? WEIGHTS.roadsIdle : 0) +
      (isOnStreet ? WEIGHTS.onStreet : 0) +
      WEIGHTS.finish * finishShare;
    this.best = lift !== null ? 1 : Math.max(this.best, Math.min(share, 1));
    const stage: ArrivalStage = !g.roadData
      ? "roads"
      : !g.landed || !isTownIn
        ? "town"
        : !g.roadsIdle
          ? "install"
          : "street";
    return { stage, townPercent: Math.floor(town * 100), progress: this.best, lift };
  }

  /** The town is in, or it has been waited for TOWN_CAP_MS: then it is not waited for again. */
  private isTownIn(g: ArrivalGates): boolean {
    return g.town >= TOWN_READY || this.clockMs >= TOWN_CAP_MS;
  }

  /**
   * The finish's share done (1: lift): a window of frames from where the camera now is with no spike
   * in it (isCalm) and half the hour's traffic, or `capMs` after its first frame. A gate lost again (a
   * load the car's placing started) starts it over.
   */
  private finish(areGatesMet: boolean, frameMs: number, trafficShare: number, capMs: number): number {
    if (!areGatesMet) {
      this.finishSince = null;
      this.finishFrames = [];
      return 0;
    }
    // The frame the gates are met in was drawn from before the car's placing: counted from the next.
    const isBeginning = this.finishSince === null;
    if (isBeginning) {
      this.finishSince = this.clockMs;
      return 0;
    }
    // The cap counts from the end of the finish's first frame, the town's first draw from where the
    // camera stands (up to 1.6 s on a busy machine). Why not from the gates' frame: counted on the
    // wall, that one frame used the 1.5 s up, and the screen lifted on the next frame, right behind
    // the stall (review r2's fix, a start's 1,567 ms frame).
    const isFirstFrame = this.finishFrames.length === 0;
    if (isFirstFrame) this.finishSince = this.clockMs;
    this.finishFrames.push(frameMs);
    const isWindowOver = this.finishFrames.length > STEADY_FRAMES;
    if (isWindowOver) this.finishFrames.shift();
    const waitedMs = this.clockMs - (this.finishSince ?? this.clockMs);
    const isWindowFull = this.finishFrames.length === STEADY_FRAMES;
    const isSettled = isWindowFull && isCalm(this.finishFrames) && trafficShare >= TRAFFIC_SHARE;
    const isCapped = waitedMs >= capMs;
    if (isSettled || isCapped) return 1;
    return Math.min(0.99, Math.max(this.finishFrames.length / STEADY_FRAMES / 2, waitedMs / capMs));
  }

  /** When `gate` was met since it last was not: a gate lost again (the town after the car's placing) is timed anew. */
  private note(gate: ArrivalGate, isMet: boolean): void {
    if (!isMet) {
      delete this.gatesMs[gate];
      return;
    }
    const isFirst = this.gatesMs[gate] === undefined;
    if (isFirst) this.gatesMs[gate] = Math.round(this.clockMs);
  }
}

/**
 * Whether `frames` (ms) hold no spike: none at SPIKE_RATIO × their median or more, unless it is
 * STEADY_FRAME_MS or less, and none over SPIKE_CEILING_MS. Why the window's own median and not the frames before the finish: those
 * are not drawn under the screen (main.ts), so they say nothing of a drawn frame's length.
 */
export function isCalm(frames: readonly number[]): boolean {
  const sorted = frames.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const limit = Math.max(STEADY_FRAME_MS, Math.min(SPIKE_RATIO * median, SPIKE_CEILING_MS + 1));
  return sorted.every((ms) => ms < limit || ms <= STEADY_FRAME_MS);
}
