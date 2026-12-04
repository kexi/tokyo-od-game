import { gameClock } from "../time/ruleTime";
import type { ToeiBusTimetable } from "./data";

/**
 * Which 都営バス services run on a service day (GTFS calendar.txt and calendar_dates.txt, bundled as
 * timetable.json's `calendar` and `exceptions`).
 *
 * - A calendar row runs on the days of its dowMask between its start and end dates.
 * - calendar_dates removes and adds services on single days (年末年始, 成人の日…).
 * - A 祝日 (japaneseHolidays) with no calendar_dates entry runs the Sunday services: 都営バス runs its
 *   日曜・休日 timetable on holidays, and the feed's calendar_dates reach only a few weeks ahead
 *   (2027-02-01 in feed 20261204), while calendar.txt runs to 2029.
 * - Past the last calendar end date (the feed has expired) the rows match by weekday alone, and
 *   `expired` is set so the ledger can warn once (transit_calendar_expired). Before the first start
 *   date (a device clock set back) they match by weekday too, without the warning.
 *
 * Dates are the integer YYYYMMDD of the service day in Japan. Nothing here reads a clock.
 */

export type ServiceDay = {
  ymd: number;
  /** The real day of the week, 0 Sunday … 6 Saturday. */
  weekday: number;
  /** The day of the week whose services run: 0 on a 祝日 without calendar_dates, else `weekday`. */
  runsAs: number;
  holiday: boolean;
  /** calendar_dates has an entry for the day. */
  hasExceptions: boolean;
  /** The day is past the last calendar end date: services by weekday alone. */
  expired: boolean;
  /** Indices into timetable.services, ascending. */
  services: number[];
};

/** [y, m, d] of a YYYYMMDD. */
export function ymdParts(ymd: number): [number, number, number] {
  return [Math.floor(ymd / 10000), Math.floor(ymd / 100) % 100, ymd % 100];
}

/** The YYYYMMDD `days` after (or before) `ymd`, by the calendar (UTC arithmetic, no time zone). */
export function addDays(ymd: number, days: number): number {
  const [y, m, d] = ymdParts(ymd);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
}

/** The first start date and the last end date over the calendar rows. */
export function calendarSpan(timetable: ToeiBusTimetable): { start: number; end: number } {
  let start = Infinity;
  let end = -Infinity;
  for (const [, , from, to] of timetable.calendar) {
    start = Math.min(start, from);
    end = Math.max(end, to);
  }
  return { start, end };
}

/** The services of `timetable` that run on the service day `ymd`. */
export function servicesOn(timetable: ToeiBusTimetable, ymd: number): ServiceDay {
  const [y, m, d] = ymdParts(ymd);
  const day = gameClock(y, m, d, 0);
  const exceptions = timetable.exceptions[String(ymd)];
  const hasExceptions = exceptions !== undefined;
  const isHolidayRun = day.holiday && !hasExceptions;
  const runsAs = isHolidayRun ? 0 : day.weekday;
  const span = calendarSpan(timetable);
  const expired = ymd > span.end;
  const isOutsideSpan = expired || ymd < span.start;
  const running = new Set<number>();
  for (const [service, dowMask, from, to] of timetable.calendar) {
    const isOnWeekday = ((dowMask >> runsAs) & 1) === 1;
    const isInRange = isOutsideSpan || (ymd >= from && ymd <= to);
    if (isOnWeekday && isInRange) running.add(service);
  }
  const [added, removed] = exceptions ?? [[], []];
  for (const service of removed) running.delete(service);
  for (const service of added) running.add(service);
  return {
    ymd,
    weekday: day.weekday,
    runsAs,
    holiday: day.holiday,
    hasExceptions,
    expired,
    services: [...running].toSorted((a, b) => a - b),
  };
}
