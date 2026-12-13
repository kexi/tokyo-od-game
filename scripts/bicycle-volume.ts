// Build-time table of how many bicycles pass the 23 wards' main intersections against the cars, and in
// which hours (src/world/bicycleVolumeTable.ts, read by src/world/bicycleVolume.ts), from 警視庁
// 「交通量統計表」 of the 令和6年 survey (偶数年調査: 2024-11-07, 11-12 and 11-14, weekdays, 7:00–19:00).
// 東京都オープンデータカタログ t000022d0000000035, CC BY 4.0: credited as 「加工して作成」 in
// src/game/credits.ts. Two zips of Shift_JIS CSVs:
//
// - 主要交差点（区部） 02_kousatenkubu_csv.zip: one folder per intersection (91, all policed by a station
//   in the 23 wards), with kousaten_<n>_houkou.csv (cars by inflow → outflow: 四輪計, 二輪車) and
//   kousaten_<n>_jitensya.csv (bicycles: 車道通行自転車, 歩道通行自転車). Two intersections (518 亀戸駅前,
//   6008 晴海大橋南詰) also have kousaten_<n>_jitensyadou.csv: bicycles on a 自転車道 (bicycle track),
//   counted across the track (断面計), neither roadway nor pavement. Read and reported apart
//   (BICYCLE_TRACK_12H), not added to either: the game has no 自転車道 (design §1.2). Any other CSV name
//   stops the run, so a file the police add is not skipped unseen. kousaten_<n>_ryuusyutu.csv (outflows)
//   is not read.
// - 主要断面 02_syuyoudanmen_csv.zip: 11 road sections (環七 and others), cars and roadway bicycles by
//   direction (上り・下り).
//
// Only the 流入計 rows (流出方向 = 流入計) of the intersections are summed, and only their hourly rows
// (時間帯等 7 … 18), each checked against its outflow rows' sum (inflowTotals: where the cars' 流入計 is
// missing or wrong, the outflows are summed instead). Why not every row: each inflow's block lists the outflows one by one and then their
// total (流入計), each block ends with a 12時間計 row, and the bicycle file closes with 全方向計 rows (the
// whole intersection): summing them all counts every vehicle two or three times (the design's first count
// came out doubled this way). The directional bicycle rows carry the roadway count only ("-" on the
// pavement), so the 流入計 rows are the only place with both.
//
// Checked while reading (an error stops the run): every row says 調査年月 R6/11, and each 12時間計 row
// equals its 12 hours. Compared and reported (not an error): each hour's 全方向計 against the sum of that
// hour's 流入計 (they differ at 5 intersections, see readIntersection).
//
// Run: pnpm exec tsx scripts/bicycle-volume.ts   (just make-bicycle-volume)
//   Downloads the two zips into .cache/mpd-r6 once and checks their SHA-256; MPD_DIR=<dir> reads them
//   (by the same file names) from a folder of your own instead. The police overwrite the files under
//   the same names with each survey (02_* every even year, 01_* every odd one), so a SHA-256 mismatch
//   most likely means a newer survey: keep a copy of the 令和6年 zips (.qa/realism-data/mpd).
import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { decodeJapanese, parseCsv } from "./csv.ts";
import { unzip } from "./shapefile.ts";
import { log } from "../src/log.ts";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "src", "world", "bicycleVolumeTable.ts");
const CACHE = join(ROOT, ".cache", "mpd-r6");
export const MPD_PAGE = "https://www.keishicho.metro.tokyo.lg.jp/about_mpd/jokyo_tokei/tokei_jokyo/ryo.html";
const BASE = "https://www.keishicho.metro.tokyo.lg.jp/about_mpd/jokyo_tokei/tokei_jokyo/ryo.files/";
export const FILES = {
  intersections: {
    name: "02_kousatenkubu_csv.zip",
    url: `${BASE}02_kousatenkubu_csv.zip`,
    sha256: "ea783317631c81f17c4427cc2b46873162da4573bca12e57aa6f1c05c7e49a9d",
  },
  sections: {
    name: "02_syuyoudanmen_csv.zip",
    url: `${BASE}02_syuyoudanmen_csv.zip`,
    sha256: "c1b68314a6f4bbd9d2646c471e835276c9a4ab231e8749870fa09bb1325a3759",
  },
} as const;
type MpdFile = (typeof FILES)[keyof typeof FILES];

/** The survey this table is pinned to (each row's 調査年月). */
export const SURVEY = "R6/11";
/** The clock hours counted (時間帯等 7 … 18: 7:00–19:00). */
export const HOURS: readonly number[] = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];

/** One intersection's inflow totals (流入計) in each counted hour (index 0 = 7時台). */
export type IntersectionCounts = {
  id: string;
  name: string;
  station: string;
  fourWheel: number[];
  motorbike: number[];
  roadway: number[];
  pavement: number[];
  /** Whether the bicycles' 全方向計 equals the inflows' sum in every hour. */
  wholeAgrees: boolean;
  /** The inflows whose cars' 流入計 is missing or not their outflows' sum (the outflows' sum is used). */
  carInflowDisagrees: string[];
};

/** One intersection's 自転車道 (kousaten_<n>_jitensyadou.csv): both sides and directions in each counted hour. */
export type TrackCounts = { id: string; bicycles: number[] };

/** One road section's two directions together in each counted hour. */
export type SectionCounts = { id: string; name: string; fourWheel: number[]; roadway: number[] };

const zeros = () => HOURS.map(() => 0);
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** A count cell: digits only (the police write "-" or "−" where there is no count). */
function count(cell: string | undefined, where: string): number {
  const text = (cell ?? "").trim();
  const isNumber = /^\d+$/.test(text);
  if (!isNumber) throw new Error(`${where}: not a count: ${JSON.stringify(cell)}`);
  return Number(text);
}

/** Header index by exact name. */
function column(header: string[], name: string): number {
  const i = header.indexOf(name);
  if (i < 0) throw new Error(`no column ${name}`);
  return i;
}

type Table = { header: string[]; rows: string[][] };
const table = (text: string): Table => {
  const [header, ...rows] = parseCsv(text);
  return { header, rows };
};

type Take = (row: string[], where: string) => number[];

/**
 * Each inflow's hours (out[h][k]) of one file: its 流入計 rows, checked against the sum of its outflow
 * rows (流出方向 ≠ 流入計), with each 流入計 block's 12時間計 checked against its hours.
 *
 * `take` maps a 流入計 row to the values summed (several columns at once); `takeOutflow` maps an outflow
 * row to the leading columns it carries (all of them in houkou; the roadway alone in jitensya, whose
 * outflow rows have "-" on the pavement). Where an inflow's 流入計 is missing or differs from its
 * outflows' sum and the outflows carry every column, the outflows' sum is used and the inflow is listed
 * in `disagrees`. Why the outflows win: in the 令和6年 houkou, 509 池袋六ツ又 has 流入計 4,804 on A and 0
 * on B–F against outflow rows summing to 40,574, and 6001's 側道 has no 流入計 row at all (6,468 cars):
 * a total of 0 next to thousands of counted turns is a gap in the table, not a count. Where the outflows
 * do not carry every column (jitensya), a difference cannot be filled in and stops the run.
 */
function inflowTotals(
  t: Table,
  file: string,
  take: Take,
  takeOutflow: Take,
): { byInflow: Map<string, number[][]>; disagrees: string[]; meta: string[] } {
  const c = {
    survey: column(t.header, "調査年月"),
    inflow: column(t.header, "流入方向"),
    outflow: column(t.header, "流出方向"),
    hour: column(t.header, "時間帯等"),
  };
  const totals = new Map<string, number[][]>();
  const outflows = new Map<string, number[][]>();
  const twelve = new Map<string, number[]>();
  const order: string[] = [];
  for (const row of t.rows) {
    const where = `${file}: ${row.join(",")}`;
    const isOtherSurvey = row[c.survey] !== SURVEY;
    if (isOtherSurvey) throw new Error(`${where}: 調査年月 is not ${SURVEY} (a newer survey?)`);
    const inflow = row[c.inflow];
    const isWhole = inflow === "全方向計";
    if (isWhole) continue;
    if (!order.includes(inflow)) order.push(inflow);
    const isInflowTotal = row[c.outflow] === "流入計";
    const label = row[c.hour].trim();
    const isTwelveHours = label === "12時間計";
    if (isTwelveHours) {
      if (isInflowTotal) twelve.set(inflow, take(row, where));
      continue;
    }
    const h = HOURS.indexOf(Number(label));
    const isCountedHour = /^\d+$/.test(label) && h >= 0;
    if (!isCountedHour) throw new Error(`${where}: unknown 時間帯等 ${label}`);
    if (isInflowTotal) {
      let hours = totals.get(inflow);
      if (!hours) totals.set(inflow, (hours = HOURS.map(() => [])));
      hours[h] = take(row, where);
      continue;
    }
    const cells = takeOutflow(row, where);
    let hours = outflows.get(inflow);
    if (!hours) outflows.set(inflow, (hours = HOURS.map(() => cells.map(() => 0))));
    cells.forEach((v, k) => (hours[h][k] += v));
  }

  const byInflow = new Map<string, number[][]>();
  const disagrees: string[] = [];
  for (const inflow of order) {
    const hours = totals.get(inflow);
    if (hours) {
      const isComplete = hours.every((v) => v.length > 0);
      if (!isComplete) throw new Error(`${file}: ${inflow} lacks an hour`);
      const total = twelve.get(inflow);
      if (!total) throw new Error(`${file}: ${inflow} has no 12時間計`);
      total.forEach((v, k) => {
        const added = sum(hours.map((cells) => cells[k]));
        const isConsistent = added === v;
        if (!isConsistent) throw new Error(`${file}: ${inflow} 12時間計 ${v} ≠ the hours' ${added}`);
      });
    }
    const turns = outflows.get(inflow);
    const isMatched =
      !!hours && (!turns || hours.every((cells, h) => turns[h].every((v, k) => v === cells[k])));
    if (isMatched) {
      byInflow.set(inflow, hours);
      continue;
    }
    const isRecoverable = !!turns && (!hours || turns[0].length === hours[0].length);
    if (!isRecoverable)
      throw new Error(`${file}: ${inflow} 流入計 ≠ its outflows' sum, and they lack columns`);
    byInflow.set(inflow, turns);
    disagrees.push(inflow);
  }
  return { byInflow, disagrees, meta: t.rows[0] ?? [] };
}

/** Sums each hour's cells over the inflows: out[k][h]. */
function pooled(byInflow: Map<string, number[][]>, width: number): number[][] {
  const out = Array.from({ length: width }, zeros);
  for (const hours of byInflow.values()) {
    hours.forEach((cells, h) => cells.forEach((v, k) => (out[k][h] += v)));
  }
  return out;
}

/**
 * One intersection from its two CSVs' text (kousaten_<n>_houkou.csv, kousaten_<n>_jitensya.csv): the
 * inflow totals (流入計) summed over its inflows, hour by hour.
 */
export function readIntersection(houkouText: string, jitensyaText: string): IntersectionCounts {
  const cars = table(houkouText);
  const fw = column(cars.header, "四輪計");
  const mb = column(cars.header, "二輪車");
  const takeCars: Take = (r, w) => [count(r[fw], w), count(r[mb], w)];
  const carTotals = inflowTotals(cars, "houkou", takeCars, takeCars);
  const [fourWheel, motorbike] = pooled(carTotals.byInflow, 2);

  const bikes = table(jitensyaText);
  const rb = column(bikes.header, "車道通行自転車");
  const pb = column(bikes.header, "歩道通行自転車");
  const bikeTotals = inflowTotals(
    bikes,
    "jitensya",
    (r, w) => [count(r[rb], w), count(r[pb], w)],
    (r, w) => [count(r[rb], w)],
  );
  const [roadway, pavement] = pooled(bikeTotals.byInflow, 2);

  // The whole intersection's rows (全方向計), compared with the inflows' sum. In the 令和6年 files they
  // differ at 5 intersections (703 松原橋, 712 板橋中央陸橋, 807 瀬田, 818 赤羽, 4001 谷原), where the
  // 全方向計 is the sum of the inflows A–D alone in every hour, leaving out the fifth and sixth legs
  // (E, F); other intersections with five legs or more count them in. Why the inflows are summed all the
  // same: the cars' 流入計 has those legs too, so leaving them out of the bicycles alone would skew the
  // ratio, and the design's figures are the inflows' sum. The disagreement is reported (wholeAgrees).
  const c = { inflow: column(bikes.header, "流入方向"), hour: column(bikes.header, "時間帯等") };
  let wholeAgrees = true;
  for (const row of bikes.rows) {
    const isWhole = row[c.inflow] === "全方向計";
    const h = HOURS.indexOf(Number(row[c.hour].trim()));
    if (!isWhole || h < 0) continue;
    const where = `jitensya: ${row.join(",")}`;
    const isConsistent = count(row[rb], where) === roadway[h] && count(row[pb], where) === pavement[h];
    if (!isConsistent) wholeAgrees = false;
  }

  const meta = carTotals.meta;
  const id = (meta[column(cars.header, "地点番号")] ?? "").trim();
  const name = meta[column(cars.header, "地点名")] ?? "";
  const station = meta[column(cars.header, "管轄警察署")] ?? "";
  const carInflowDisagrees = carTotals.disagrees;
  return { id, name, station, fourWheel, motorbike, roadway, pavement, wholeAgrees, carInflowDisagrees };
}

/** One 自転車道 from its CSV's text (kousaten_<n>_jitensyadou.csv): 断面計_計 per hour, 12時間計 checked. */
export function readTrack(text: string): TrackCounts {
  const t = table(text);
  const c = {
    id: column(t.header, "地点番号"),
    survey: column(t.header, "調査年月"),
    hour: column(t.header, "時間帯等"),
    total: column(t.header, "断面計_計"),
  };
  const bicycles = zeros();
  let twelve = 0;
  for (const row of t.rows) {
    const where = `jitensyadou: ${row.join(",")}`;
    const isOtherSurvey = row[c.survey] !== SURVEY;
    if (isOtherSurvey) throw new Error(`${where}: 調査年月 is not ${SURVEY} (a newer survey?)`);
    const label = row[c.hour].trim();
    const isTwelveHours = label === "12時間計";
    if (isTwelveHours) {
      twelve += count(row[c.total], where);
      continue;
    }
    const h = HOURS.indexOf(Number(label));
    const isCountedHour = /^\d+$/.test(label) && h >= 0;
    if (!isCountedHour) throw new Error(`${where}: unknown 時間帯等 ${label}`);
    bicycles[h] += count(row[c.total], where);
  }
  const isConsistent = twelve === sum(bicycles);
  if (!isConsistent) throw new Error(`jitensyadou: 12時間計 ${twelve} ≠ the hours' ${sum(bicycles)}`);
  return { id: (t.rows[0]?.[c.id] ?? "").trim(), bicycles };
}

/** One road section from its CSV's text (syuyoudanmen_<n>.csv): 上り + 下り in each counted hour. */
export function readSection(text: string): SectionCounts {
  const t = table(text);
  const c = {
    id: column(t.header, "地点番号"),
    name: column(t.header, "地点名"),
    survey: column(t.header, "調査年月"),
    hour: column(t.header, "時間帯等"),
    upCars: column(t.header, "上り四輪計"),
    downCars: column(t.header, "下り四輪計"),
    upBikes: column(t.header, "上り車道通行自転車"),
    downBikes: column(t.header, "下り車道通行自転車"),
  };
  const fourWheel = zeros();
  const roadway = zeros();
  for (const row of t.rows) {
    const where = `syuyoudanmen: ${row.join(",")}`;
    const isOtherSurvey = row[c.survey] !== SURVEY;
    if (isOtherSurvey) throw new Error(`${where}: 調査年月 is not ${SURVEY} (a newer survey?)`);
    const label = row[c.hour].trim();
    const h = HOURS.indexOf(Number(label));
    // 昼12時間計 and 車種構成比 (shares, "−" for the bicycles) are not hours.
    const isCountedHour = /^\d+$/.test(label) && h >= 0;
    if (!isCountedHour) continue;
    fourWheel[h] += count(row[c.upCars], where) + count(row[c.downCars], where);
    roadway[h] += count(row[c.upBikes], where) + count(row[c.downBikes], where);
  }
  const first = t.rows[0] ?? [];
  return { id: (first[c.id] ?? "").trim(), name: first[c.name] ?? "", fourWheel, roadway };
}

/** Linear-interpolated quantile (the n − 1 rule) of numbers in any order. */
export function quantile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

export type Spread = { p10: number; median: number; p90: number };
const spread = (values: readonly number[]): Spread => ({
  p10: quantile(values, 0.1),
  median: quantile(values, 0.5),
  p90: quantile(values, 0.9),
});

/** What the table holds, before rounding. */
export type BicycleVolumeSummary = {
  intersections: number;
  stations: string[];
  /** Intersections whose bicycles' 全方向計 is not the inflows' sum (地点番号, in number order). */
  wholeDisagrees: string[];
  /** Intersections where a cars' 流入計 was missing or not its outflows' sum (地点番号, in number order). */
  carInflowDisagrees: string[];
  sections: number;
  /** Pooled over the intersections, each counted hour (index 0 = 7時台). */
  fourWheel: number[];
  motorbike: number[];
  roadway: number[];
  pavement: number[];
  /** Per intersection over the 12 hours: roadway bicycles ÷ four-wheeled (%). */
  roadwayPerCarPct: Spread;
  /** Per intersection over the 12 hours: roadway ÷ all bicycles (%; intersections with bicycles). */
  roadwaySharePct: Spread;
  /** The sections' 12 hours, both directions. */
  sectionFourWheel: number;
  sectionRoadway: number;
  /** Intersections with a 自転車道 count, and its bicycles over the 12 hours (apart from the rest). */
  tracks: number;
  trackBicycles: number;
};

/** Pools the intersections and sections (the order they come in does not matter). */
export function aggregate(
  intersections: readonly IntersectionCounts[],
  sections: readonly SectionCounts[],
  tracks: readonly TrackCounts[] = [],
): BicycleVolumeSummary {
  const fourWheel = zeros();
  const motorbike = zeros();
  const roadway = zeros();
  const pavement = zeros();
  for (const x of intersections) {
    HOURS.forEach((_, h) => {
      fourWheel[h] += x.fourWheel[h];
      motorbike[h] += x.motorbike[h];
      roadway[h] += x.roadway[h];
      pavement[h] += x.pavement[h];
    });
  }
  const perCar = intersections.map((x) => (100 * sum(x.roadway)) / sum(x.fourWheel));
  const share = intersections
    .filter((x) => sum(x.roadway) + sum(x.pavement) > 0)
    .map((x) => (100 * sum(x.roadway)) / (sum(x.roadway) + sum(x.pavement)));
  return {
    intersections: intersections.length,
    stations: [...new Set(intersections.map((x) => x.station))].sort(),
    wholeDisagrees: intersections
      .filter((x) => !x.wholeAgrees)
      .map((x) => x.id)
      .sort((a, b) => Number(a) - Number(b)),
    carInflowDisagrees: intersections
      .filter((x) => x.carInflowDisagrees.length > 0)
      .map((x) => x.id)
      .sort((a, b) => Number(a) - Number(b)),
    sections: sections.length,
    fourWheel,
    motorbike,
    roadway,
    pavement,
    roadwayPerCarPct: spread(perCar),
    roadwaySharePct: spread(share),
    sectionFourWheel: sum(sections.map((s) => sum(s.fourWheel))),
    sectionRoadway: sum(sections.map((s) => sum(s.roadway))),
    tracks: tracks.length,
    trackBicycles: sum(tracks.map((t) => sum(t.bicycles))),
  };
}

const roundTo = (digits: number) => (v: number) => Math.round(v * 10 ** digits) / 10 ** digits;
const round1 = roundTo(1);
const round2 = roundTo(2);

/** Each hour over the busiest hour's, to 2 decimals, and which clock hour that was. */
export function shapeOf(byHour: readonly number[]): { shape: number[]; peakHour: number } {
  const peak = Math.max(...byHour);
  return { shape: byHour.map((v) => round2(v / peak)), peakHour: HOURS[byHour.indexOf(peak)] };
}

const list = (xs: readonly number[]) => `[${xs.join(", ")}]`;
const spreadText = (s: Spread, round: (v: number) => number) =>
  `{ p10: ${round(s.p10)}, median: ${round(s.median)}, p90: ${round(s.p90)} }`;

/**
 * The table's source text. Deterministic: no clock, no locale, the stations sorted, so the same zips
 * give the same bytes (oxfmt then only reflows it).
 */
export function renderTable(s: BicycleVolumeSummary): string {
  const roadwayShape = shapeOf(s.roadway);
  const allShape = shapeOf(s.roadway.map((v, h) => v + s.pavement[h]));
  const carShape = shapeOf(s.fourWheel);
  const perCarPct = s.roadway.map((v, h) => round1((100 * v) / s.fourWheel[h]));
  return `// Generated by scripts/bicycle-volume.ts (just make-bicycle-volume): do not edit by hand.
//
// 出典：警視庁「交通量統計表」令和6年調査（偶数年調査）を加工して作成
// (${MPD_PAGE}, 東京都オープンデータカタログ t000022d0000000035, CC BY 4.0):
//   主要交差点（区部） ${FILES.intersections.url}
//     SHA-256 ${FILES.intersections.sha256}
//   主要断面 ${FILES.sections.url}
//     SHA-256 ${FILES.sections.sha256}
// 調査年月 ${SURVEY} (weekdays, 7:00–19:00). The ${s.intersections} intersections' inflow totals (流入計) pooled,
// policed by ${s.stations.length} stations in the 23 wards. Index 0 of every hourly list is 7時台, 11 is 18時台.
// The bicycles' 全方向計 differs from the inflows' sum at ${s.wholeDisagrees.length} (地点番号 ${s.wholeDisagrees.join(", ") || "none"}); the inflows are summed.
// The cars' 流入計 is missing or not its outflows' sum at ${s.carInflowDisagrees.length} (地点番号 ${s.carInflowDisagrees.join(", ") || "none"}); their outflows are summed.
// Bicycles on a 自転車道 (jitensyadou.csv) are kept apart from the roadway and the pavement (BICYCLE_TRACK_*).

/** Intersections pooled. */
export const MPD_INTERSECTIONS = ${s.intersections};
/** Road sections (主要断面) pooled for SECTION_*. */
export const MPD_SECTIONS = ${s.sections};
/** The clock hours counted (JST, h:00–h:59), the index of every hourly list below. */
export const MPD_HOURS: readonly number[] = ${list(HOURS)};

/** Four-wheeled vehicles (四輪計) entering the intersections in each hour, summed. */
export const FOUR_WHEEL_BY_HOUR: readonly number[] = ${list(s.fourWheel)};
/** Motorcycles (二輪車) entering the intersections in each hour, summed. */
export const MOTORBIKE_BY_HOUR: readonly number[] = ${list(s.motorbike)};
/** Bicycles on the roadway (車道通行自転車) entering the intersections in each hour, summed. */
export const ROADWAY_BICYCLE_BY_HOUR: readonly number[] = ${list(s.roadway)};
/** Bicycles on the pavement (歩道通行自転車) entering the intersections in each hour, summed. */
export const PAVEMENT_BICYCLE_BY_HOUR: readonly number[] = ${list(s.pavement)};

/** Roadway bicycles in each hour over the busiest hour's (${roadwayShape.peakHour}時台 = 1). */
export const ROADWAY_BICYCLE_SHAPE: readonly number[] = ${list(roadwayShape.shape)};
/** All bicycles (roadway + pavement) in each hour over the busiest hour's (${allShape.peakHour}時台 = 1). */
export const ALL_BICYCLE_SHAPE: readonly number[] = ${list(allShape.shape)};
/** Four-wheeled vehicles in each hour over the busiest hour's (${carShape.peakHour}時台 = 1). */
export const FOUR_WHEEL_SHAPE: readonly number[] = ${list(carShape.shape)};
/** Roadway bicycles over four-wheeled vehicles in each hour (%). */
export const ROADWAY_BICYCLE_PER_CAR_PCT: readonly number[] = ${list(perCarPct)};

/** Roadway bicycles over four-wheeled vehicles at each intersection over the 12 hours (%). */
export const ROADWAY_BICYCLE_PER_CAR_SPREAD = ${spreadText(s.roadwayPerCarPct, round2)} as const;
/** Roadway bicycles over all bicycles at each intersection over the 12 hours (%). */
export const ROADWAY_SHARE_SPREAD = ${spreadText(s.roadwaySharePct, round1)} as const;

/** Four-wheeled vehicles and roadway bicycles over the sections' 12 hours, both directions. */
export const SECTION_FOUR_WHEEL_12H = ${s.sectionFourWheel};
export const SECTION_ROADWAY_BICYCLE_12H = ${s.sectionRoadway};

/** Intersections with a 自転車道 counted across it, and its bicycles over the 12 hours (in no list above). */
export const BICYCLE_TRACK_INTERSECTIONS = ${s.tracks};
export const BICYCLE_TRACK_12H = ${s.trackBicycles};
`;
}

const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The zip's bytes: from MPD_DIR, else the cache (downloaded once), checked against its SHA-256. */
async function load(file: MpdFile): Promise<Buffer> {
  const dir = process.env.MPD_DIR ?? CACHE;
  const path = join(dir, file.name);
  const isMissing = !existsSync(path);
  const bytes = isMissing ? await download(file) : await readFile(path);
  const isChanged = sha256Of(bytes) !== file.sha256;
  if (isChanged) {
    throw new Error(
      `${path}: SHA-256 is not the pinned one. The police overwrite ${file.name} with each survey: ` +
        `point MPD_DIR at a copy of the 令和6年 zip (.qa/realism-data/mpd) or re-pin a new survey on purpose`,
    );
  }
  // Written only once it matched: a newer survey downloaded under the same name never lands in the cache.
  if (isMissing) {
    await mkdir(dir, { recursive: true });
    await writeFile(path, bytes);
  }
  return bytes;
}

async function download(file: MpdFile): Promise<Buffer> {
  log("download", { url: file.url });
  const res = await fetch(file.url);
  const isFailed = !res.ok;
  if (isFailed) throw new Error(`${file.url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function main(): Promise<void> {
  const intersectionFiles = unzip(await load(FILES.intersections));
  const folders = new Map<string, { houkou?: Buffer; jitensya?: Buffer; jitensyadou?: Buffer }>();
  for (const [name, bytes] of intersectionFiles) {
    const isCsv = name.endsWith(".csv");
    if (!isCsv) continue;
    const m = /^(\d+)\/kousaten_\d+_(houkou|jitensya|jitensyadou|ryuusyutu)\.csv$/.exec(name);
    const isUnknown = !m;
    if (isUnknown) throw new Error(`${FILES.intersections.name}: an unknown CSV ${name}`);
    const kind = m[2];
    const isOutflow = kind === "ryuusyutu";
    if (isOutflow) continue;
    const entry = folders.get(m[1]) ?? {};
    entry[kind as "houkou" | "jitensya" | "jitensyadou"] = bytes;
    folders.set(m[1], entry);
  }
  const intersections = [...folders.entries()]
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([folder, { houkou, jitensya }]) => {
      const isIncomplete = !houkou || !jitensya;
      if (isIncomplete) throw new Error(`${folder}: a CSV is missing`);
      return readIntersection(decodeJapanese(houkou), decodeJapanese(jitensya));
    });
  const tracks = [...folders.entries()]
    .sort(([a], [b]) => Number(a) - Number(b))
    .flatMap(([, f]) => (f.jitensyadou ? [readTrack(decodeJapanese(f.jitensyadou))] : []));
  const sections = [...unzip(await load(FILES.sections)).entries()]
    .filter(([name]) => /^syuyoudanmen_\d+\.csv$/.test(name))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, bytes]) => readSection(decodeJapanese(bytes)));

  const summary = aggregate(intersections, sections, tracks);
  await writeFile(OUT, renderTable(summary));
  const roadway = sum(summary.roadway);
  const pavement = sum(summary.pavement);
  const fourWheel = sum(summary.fourWheel);
  log("bicycle_volume_written", {
    file: relative(ROOT, OUT),
    intersections: summary.intersections,
    stations: summary.stations.length,
    wholeDisagrees: summary.wholeDisagrees,
    carInflowDisagrees: summary.carInflowDisagrees,
    sections: summary.sections,
    fourWheel12h: fourWheel,
    motorbike12h: sum(summary.motorbike),
    roadwayBicycle12h: roadway,
    pavementBicycle12h: pavement,
    roadwayPerCarPct: round2((100 * roadway) / fourWheel),
    roadwaySharePct: round1((100 * roadway) / (roadway + pavement)),
    sectionRoadwayPerCarPct: round2((100 * summary.sectionRoadway) / summary.sectionFourWheel),
    bicycleTracks: summary.tracks,
    bicycleTrack12h: summary.trackBicycles,
  });
}

// Only when run as a script: the tests import the readers above without the zips.
const isEntry = !!process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename;
if (isEntry) await main();
