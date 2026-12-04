import {
  cumulativeM,
  decodeLine,
  type Pattern,
  type Pole,
  type ToeiBusNetwork,
  type ToeiBusTimetable,
} from "../src/transit/data";

/**
 * Small 都営バス data for the transit tests (tests/transitTimetable.test.ts, transitClock.test.ts,
 * transitLive.test.ts): poles on a line due north, about 333.6 m apart.
 */

/** The epoch ms of a moment in Japan (JST = UTC+9). */
export function jstMs(y: number, m: number, d: number, h: number, mi = 0, s = 0): number {
  return Date.UTC(y, m - 1, d, h - 9, mi, s);
}

/** Pole i of the line: "000i-01" at 35.68 + 0.003 i, 139.70. */
export function linePoles(n: number): Pole[] {
  return Array.from({ length: n }, (_, i): Pole => [
    `${String(i + 1).padStart(4, "0")}-01`,
    35.68 + 0.003 * i,
    139.7,
  ]);
}

/** A pattern whose line runs through `path` (pole indices) and calls at `stops` (positions in path). */
export function pattern(
  poles: readonly Pole[],
  id: string,
  shape: string,
  path: number[],
  stops: number[],
): Pattern {
  const line: number[] = [];
  let lat = 0;
  let lon = 0;
  for (const i of path) {
    const [, pLat, pLon] = poles[i];
    const microLat = Math.round(pLat * 1e6);
    const microLon = Math.round(pLon * 1e6);
    line.push(microLat - lat, microLon - lon);
    lat = microLat;
    lon = microLon;
  }
  const along = cumulativeM(decodeLine(line));
  return {
    id,
    shape,
    route: 0,
    headsign: "五丁目",
    line,
    stops: stops.map((k) => path[k]),
    stopM: stops.map((k) => along[k]),
  };
}

/**
 * Six poles; three patterns:
 * - 0 "00001-1": P0 → P5, calling at every pole.
 * - 1 "00001-1~2": the same shape, skipping P1.
 * - 2 "00002-1": P0 → P2 and back to P0, calling at P1 twice.
 */
export function smallNetwork(): ToeiBusNetwork {
  const poles = linePoles(6);
  return {
    poles,
    routes: ["都０１"],
    patterns: [
      pattern(poles, "00001-1", "00001-1", [0, 1, 2, 3, 4, 5], [0, 1, 2, 3, 4, 5]),
      pattern(poles, "00001-1~2", "00001-1", [0, 1, 2, 3, 4, 5], [0, 2, 3, 4, 5]),
      pattern(poles, "00002-1", "00002-1", [0, 1, 2, 1, 0], [0, 1, 2, 3, 4]),
    ],
  };
}

/**
 * Services W (weekdays), S (Saturdays), U (Sundays) from 2026-12-01 to 2027-12-31, and X only in
 * calendar_dates: 2026-12-31 runs X instead of W; 2027-01-01 (元日, a Friday) adds X to W.
 * Profiles: 0 and 3 run pattern 0 (stops 2 and 3 share a minute in 0), 1 pattern 1, 2 pattern 2.
 */
export function smallTimetable(): ToeiBusTimetable {
  return {
    services: ["W", "S", "U", "X"],
    calendar: [
      [0, 62, 20261201, 20271231],
      [1, 64, 20261201, 20271231],
      [2, 1, 20261201, 20271231],
    ],
    exceptions: {
      "20261231": [[3], [0]],
      "20270101": [[3], []],
    },
    profiles: [
      [0, [2, 2, 0, 2, 2]],
      [1, [4, 2, 2, 2]],
      [2, [2, 2, 2, 2]],
      [0, [3, 3, 3, 3, 3]],
    ],
    trips: [
      [0, 480, 0, 490, 3, 495, 2, 500, 1, 510, 0, 1450],
      [0, 600],
      [0, 700],
      [0, 800],
    ],
  };
}

/**
 * One pattern of `stops` poles 4 minutes apart (about 83 m a minute), run every `headwayMin` minutes
 * on every day of the week from 05:00 to 23:00.
 */
export function periodicData(
  stops: number,
  headwayMin: number,
): { network: ToeiBusNetwork; timetable: ToeiBusTimetable } {
  const poles = linePoles(stops);
  const path = poles.map((_, i) => i);
  const network: ToeiBusNetwork = {
    poles,
    routes: ["都０２"],
    patterns: [pattern(poles, "00009-1", "00009-1", path, path)],
  };
  const trips: number[] = [];
  for (let start = 300; start <= 1380; start += headwayMin) trips.push(0, start);
  const timetable: ToeiBusTimetable = {
    services: ["D"],
    calendar: [[0, 127, 20261201, 20271231]],
    exceptions: {},
    profiles: [[0, path.slice(1).map(() => 4)]],
    trips: [trips],
  };
  return { network, timetable };
}
