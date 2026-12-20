import { CROSSING_PERIOD, CROSSING_TIMES } from "./levelCrossingAssumptions";

/**
 * The timed cycle of a 踏切: alarm → arms down → the train passes → arms up, then open until the next
 * train. A pure function of the game's clock and the crossing's id (its period and phase come from
 * the id, CROSSING_PERIOD), so it needs no state: a rebuilt network, a replay that jumps about and
 * the traffic all read the same crossing the same way at the same moment.
 *
 * - open: nothing sounds, the arms are up.
 * - alarm: the lamps flash and the bell rings (警報機が警報している間).
 * - closing: the arms are going down (遮断機が閉じようとしている間).
 * - closed: the arms are down; the train comes and goes.
 * - opening: the train is past, the alarm has stopped and the arms are going up. Still barred: the
 *   game counts the crossing open only once the arms are up.
 *
 * Whether a 第3種 (no arms) or 第4種 crossing (no alarm either) shows it is the reader's: `gear`.
 */
export type CrossingPhase = "open" | "alarm" | "closing" | "closed" | "opening";

export type CrossingState = {
  phase: CrossingPhase;
  /** 0 = arms up (vertical), 1 = arms down (across the road). */
  armDown: number;
  /** The lamps flash and the bell rings. */
  isAlarm: boolean;
  /** 道路交通法第33条第2項: entering now is barred (alarm, arms down or moving). */
  isBarred: boolean;
  /** How far the train has passed the crossing (0 to 1), null when no train is at it. */
  train: number | null;
  /** Seconds until the alarm starts next (0 while it is on). */
  untilAlarm: number;
};

/** What a crossing has: arms and alarm (第1種), the alarm only (第3種), or neither (第4種). */
export type CrossingGear = { hasArms: boolean; hasAlarm: boolean };

/** FNV-1a over the id: the same crossing gets the same period and phase on every run. */
export function crossingHash(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** The crossing's period (s) and where in it the game's clock 0 falls (s). */
export function crossingTiming(id: string): { period: number; offset: number } {
  const h = crossingHash(id);
  const { min, max } = CROSSING_PERIOD.value;
  const period = min + (h % (max - min + 1));
  const offset = (h >>> 9) % period;
  return { period, offset };
}

let forced: CrossingPhase | null = null;

/**
 * For QA (src/debug/viewHooks.ts): every crossing shows `phase` (its middle: the arms half way for
 * closing and opening) until set back to null. Never set by the game itself.
 */
export function forceCrossingPhase(phase: CrossingPhase | null): void {
  forced = phase;
}

export function forcedCrossingPhase(): CrossingPhase | null {
  return forced;
}

const OPEN: CrossingState = {
  phase: "open",
  armDown: 0,
  isAlarm: false,
  isBarred: false,
  train: null,
  untilAlarm: Infinity,
};

/** The state at cycle time `t` (s since the alarm started, 0 ≤ t < period). */
export function stateAtCycle(t: number, period: number): CrossingState {
  const T = CROSSING_TIMES.value;
  if (t >= T.armsUp) return { ...OPEN, untilAlarm: period - t };
  const train = t >= T.trainAt && t < T.trainPast ? (t - T.trainAt) / (T.trainPast - T.trainAt) : null;
  if (t < T.armsStart)
    return { phase: "alarm", armDown: 0, isAlarm: true, isBarred: true, train, untilAlarm: 0 };
  if (t < T.armsDown) {
    const armDown = (t - T.armsStart) / (T.armsDown - T.armsStart);
    return { phase: "closing", armDown, isAlarm: true, isBarred: true, train, untilAlarm: 0 };
  }
  if (t < T.trainPast)
    return { phase: "closed", armDown: 1, isAlarm: true, isBarred: true, train, untilAlarm: 0 };
  const armDown = 1 - (t - T.trainPast) / (T.armsUp - T.trainPast);
  return { phase: "opening", armDown, isAlarm: false, isBarred: true, train: null, untilAlarm: period - t };
}

/** A forced phase's state (forceCrossingPhase): the middle of that phase. */
function forcedState(phase: CrossingPhase, period: number): CrossingState {
  const T = CROSSING_TIMES.value;
  const t =
    phase === "open"
      ? T.armsUp + 1
      : phase === "alarm"
        ? T.armsStart / 2
        : phase === "closing"
          ? (T.armsStart + T.armsDown) / 2
          : phase === "closed"
            ? (T.trainAt + T.trainPast) / 2
            : (T.trainPast + T.armsUp) / 2;
  return stateAtCycle(t, period);
}

/**
 * The state of crossing `id` at game time `seconds`. A crossing with no alarm (第4種, `gear`) is
 * always open: nothing tells a driver a train is coming but their own eyes (第33条第1項 still asks the
 * stop).
 */
export function crossingState(id: string, seconds: number, gear: CrossingGear): CrossingState {
  if (!gear.hasAlarm) return OPEN;
  const { period, offset } = crossingTiming(id);
  const isForced = forced !== null;
  const raw = isForced
    ? forcedState(forced as CrossingPhase, period)
    : stateAtCycle(mod(seconds + offset, period), period);
  return gear.hasArms ? raw : { ...raw, armDown: 0 };
}

const mod = (a: number, n: number) => ((a % n) + n) % n;
