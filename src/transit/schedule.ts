import { isTooFast, SCHEDULED_MPS } from "./data";

/**
 * Where a 都営バス trip is by its timetable: the reference position (m along its pattern's line) at a
 * time since it leaves its first stop.
 *
 * The timetable is in whole minutes with arrival = departure, and stops in a row often share a
 * minute. So a stop where the minute changes is a node at that minute's start, and the stops between
 * two nodes get their times by distance along the line (the bus keeps one speed between nodes). Stops
 * after the last node (sharing the last minute) are reached at SCHEDULED_MPS from it. Positions are
 * then linear between consecutive stops, so they never go back.
 *
 * A stretch too fast for the timetable (data.ts isTooFast: two in feed 20261204, where the shape and
 * the timetable disagree by kilometres) is flagged: the ledger gives no reference along it, so a bus
 * driven along the shape is never asked to chase a reference that runs at 90–130 km/h or jumps by
 * kilometres (knowledge/transit-buses.md).
 */

/** A trip is in the ledger from this long before it leaves its first stop (s): it waits there. */
export const BEFORE_START_S = 120;
/** And until this long after it reaches its last stop (s). */
export const AFTER_END_S = 20;

/**
 * Each stop's time (s after the first stop) for a pattern's stopM and a profile's minutes between
 * stops (length stopM.length − 1).
 *
 * `straightM` (each stretch's straight-line distance between its two poles) is the length a too-fast
 * stretch counts for when the minutes of a node span are shared out. Why: shared by its length along
 * the line, 04001-3's 4,467 m stretch took 115 of its node span's 120 s and left its 187 m neighbour
 * 5 s (140 km/h, and not too fast by the minutes); the timetable's minutes fit the poles' 355 m.
 */
export function stopSeconds(
  stopM: readonly number[],
  deltas: readonly number[],
  straightM?: readonly number[],
): number[] {
  const n = stopM.length;
  const tooFast = tooFastStretches(stopM, deltas);
  // The distance each stop is "at" for sharing out time: along the line, but a too-fast stretch
  // counts its straight-line length.
  const at = [0];
  for (let k = 0; k + 1 < n; k++) {
    const isShortened = tooFast[k] && straightM !== undefined;
    at.push(at[k] + (isShortened ? straightM[k] : stopM[k + 1] - stopM[k]));
  }
  const minute = [0];
  for (let k = 0; k < deltas.length; k++) minute.push(minute[k] + deltas[k]);
  const nodes: number[] = [0];
  for (let k = 1; k < n; k++) {
    const isNewMinute = minute[k] > minute[k - 1];
    if (isNewMinute) nodes.push(k);
  }
  const seconds: number[] = Array.from({ length: n }, () => 0);
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    seconds[a] = minute[a] * 60;
    const b = nodes[i + 1];
    const isLastNode = b === undefined;
    const end = isLastNode ? n : b;
    for (let k = a + 1; k < end; k++) {
      const along = at[k] - at[a];
      if (isLastNode) {
        seconds[k] = seconds[a] + along / SCHEDULED_MPS;
        continue;
      }
      const span = at[b] - at[a];
      const share = span > 0 ? along / span : 0;
      seconds[k] = seconds[a] + share * (minute[b] - minute[a]) * 60;
    }
  }
  return seconds;
}

/** Which stretches (stop k → k + 1) are too fast for the profile's minutes (data.ts isTooFast). */
export function tooFastStretches(stopM: readonly number[], deltas: readonly number[]): boolean[] {
  return deltas.map((minutes, k) => isTooFast(stopM[k + 1] - stopM[k], minutes));
}

export type Phase = "waiting" | "running" | "arrived";

export type SchedulePlace = {
  /** Along the line (m). In a too-fast stretch, where linear interpolation would put it. */
  m: number;
  /** The stop last reached (the stretch stop → stop + 1 the bus is on); the first stop while waiting. */
  stop: number;
  /** How far through that stretch, 0–1 (0 while waiting, 1 once arrived). */
  share: number;
  phase: Phase;
  /** The stretch is too fast for the timetable: the ledger follows no reference along it. */
  tooFast: boolean;
};

/**
 * The place at `t` seconds after the first stop, for a pattern's stopM, the profile's stopSeconds and
 * its tooFastStretches. Before 0 the bus waits at the first stop; past the last stop it has arrived.
 */
export function placeAt(
  stopM: readonly number[],
  seconds: readonly number[],
  tooFast: readonly boolean[],
  t: number,
): SchedulePlace {
  const last = stopM.length - 1;
  const isWaiting = t < 0;
  if (isWaiting) return { m: stopM[0], stop: 0, share: 0, phase: "waiting", tooFast: false };
  const hasArrived = t >= seconds[last];
  if (hasArrived) return { m: stopM[last], stop: last, share: 1, phase: "arrived", tooFast: false };
  // The last stop k with seconds[k] <= t (stops at the same second: the latest of them).
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const isReached = seconds[mid] <= t;
    if (isReached) lo = mid;
    else hi = mid;
  }
  const span = seconds[lo + 1] - seconds[lo];
  const share = span > 0 ? (t - seconds[lo]) / span : 0;
  const m = stopM[lo] + share * (stopM[lo + 1] - stopM[lo]);
  return { m, stop: lo, share, phase: "running", tooFast: tooFast[lo] === true };
}

/** Whether a trip leaving its first stop at `startS` and reaching its last at `startS + endS` is in the ledger at `t`. */
export function isTripLive(startS: number, endS: number, t: number): boolean {
  return t >= startS - BEFORE_START_S && t <= startS + endS + AFTER_END_S;
}
