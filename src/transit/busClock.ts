/**
 * The bus clock: the moment the 都営バス ledger reads the timetable at (design §3.2,
 * knowledge/transit-buses.md).
 *
 * - リアル時刻: the game moment itself (env.now(), the wall clock in that mode). The buses are where
 *   the timetable (or the live feed) says they are now.
 * - The presets (朝・昼・夕方・夜, the game clock running at GAME_TIME_SCALE = 60): the hour is the
 *   game moment's hour in Japan, and the minutes and seconds are the world clock (main.ts's `now`, the
 *   sum of the frames' dt) modulo an hour. The buses run at 1× while the sky runs at 60×.
 *
 * Why not follow the game moment at 60×: a bus would cover its timetable at 60 × 12.3 km/h = 740 km/h.
 * Why not re-read the timetable every 30 game minutes at 1×: each re-read brings in a new set of
 * trips beside the old ones and the count grows. Why not spawn buses at random intervals: that needs a
 * second way of placing buses beside the timetable's.
 *
 * So at 60× the bus clock jumps by an hour each time the game moment's hour turns (once a real minute)
 * and back by an hour each time the world clock's minutes wrap (once a real hour). isClockJump finds
 * both, and preset changes and 翌朝 too; the ledger then reassigns the buses shown (ledger.ts reassign).
 *
 * Everything takes its times as arguments: src/transit/ reads no clock (tests/gameClock.test.ts).
 */

export const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Japan Standard Time is UTC+9 all year (no daylight saving). */
export const JST_OFFSET_MS = 9 * HOUR_MS;
/**
 * A step of the bus clock that differs from the world clock's by more than this is a jump. The
 * ledger runs about once a second; a page under load moves the world 0.05 s a frame while the wall
 * clock (the bus clock in リアル時刻) moves on, so a second's tick can differ by up to about 1 s. The
 * jumps that matter are an hour; a tab left in the background for longer than this is one too.
 */
export const CLOCK_JUMP_MS = 30_000;

export type ClockReading = {
  /** The game moment (env.nowMs(), epoch ms). */
  gameMs: number;
  /** The world clock (main.ts's `now`, ms): advances by the frames' dt. */
  worldMs: number;
  /** env.timeMode === "real". */
  isRealTime: boolean;
};

/** The bus clock (epoch ms) for a reading. */
export function busClockMs({ gameMs, worldMs, isRealTime }: ClockReading): number {
  if (isRealTime) return gameMs;
  const jst = gameMs + JST_OFFSET_MS;
  const hourStart = jst - (((jst % HOUR_MS) + HOUR_MS) % HOUR_MS) - JST_OFFSET_MS;
  const intoHour = ((worldMs % HOUR_MS) + HOUR_MS) % HOUR_MS;
  return hourStart + intoHour;
}

export type JstMoment = {
  /** The calendar date in Japan, YYYYMMDD. */
  ymd: number;
  /** Seconds since midnight in Japan (0 ≤ s < 86,400). */
  s: number;
  /** The hour in Japan, 0–23. */
  h: number;
};

/** The date and time of day in Japan of an epoch ms (UTC arithmetic: no time-zone database). */
export function jstOf(ms: number): JstMoment {
  const jst = ms + JST_OFFSET_MS;
  const intoDay = ((jst % DAY_MS) + DAY_MS) % DAY_MS;
  const date = new Date(jst - intoDay);
  const ymd = date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
  return { ymd, s: intoDay / 1000, h: Math.floor(intoDay / HOUR_MS) };
}

export type ClockSample = { busMs: number; worldMs: number; isRealTime: boolean };

/**
 * What a jump was: the mode changed (リアル時刻 ↔ a preset); at 60× the game's hour turned (+1 h)
 * or the world clock's minutes wrapped (−1 h); anything else (a preset or 翌朝 chosen, a tab left in
 * the background). Why a kind: the wrap logs fromH = toH, and without it reads as no jump at all.
 */
export type ClockJumpKind = "mode_change" | "hour_turn" | "minute_wrap" | "other";

/** The bus clock's step beyond the world clock's between two samples (ms). */
export function clockLeapMs(prev: ClockSample, next: ClockSample): number {
  return next.busMs - prev.busMs - (next.worldMs - prev.worldMs);
}

/** The kind of jump between two samples, or null when the bus clock did not jump (isClockJump). */
export function clockJumpKind(prev: ClockSample | null, next: ClockSample): ClockJumpKind | null {
  const isJump = isClockJump(prev, next);
  if (!isJump || prev === null) return null;
  const isModeChanged = prev.isRealTime !== next.isRealTime;
  if (isModeChanged) return "mode_change";
  const leap = clockLeapMs(prev, next);
  const isPreset = !next.isRealTime;
  const isHourTurn = isPreset && Math.abs(leap - HOUR_MS) <= CLOCK_JUMP_MS;
  if (isHourTurn) return "hour_turn";
  const isMinuteWrap = isPreset && Math.abs(leap + HOUR_MS) <= CLOCK_JUMP_MS;
  if (isMinuteWrap) return "minute_wrap";
  return "other";
}

/**
 * Whether the bus clock jumped between two samples: the mode changed, or the bus clock stepped by
 * more than CLOCK_JUMP_MS other than the world clock did. The first sample (prev null) is no jump.
 */
export function isClockJump(prev: ClockSample | null, next: ClockSample): boolean {
  if (prev === null) return false;
  const isModeChanged = prev.isRealTime !== next.isRealTime;
  if (isModeChanged) return true;
  return Math.abs(clockLeapMs(prev, next)) > CLOCK_JUMP_MS;
}
