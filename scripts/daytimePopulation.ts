// The daytime population density (`dd`) of each 町丁 in public/data/areas.json, from 東京都総務局統計部
// 「令和2年国勢調査による東京都の昼間人口（従業地・通学地による人口）」第11表 町丁・字等別昼間人口（推計）
// (CC BY 4.0, catalogue t000003d0000000627; credited in src/game/credits.ts). Pure functions only, so
// tests/crowdVolume.test.ts checks the join on a slice of the table (tests/fixtures/daytime-towns.csv); scripts/fetch-data.ts reads the CSV
// (pinned by SHA-256) and writes the field.
//
// The table (UTF-8 with a BOM) has one row per area at four levels, told by 地域階層フラグ値:
// 30 a ward, 40 a town that has 丁目 under it, 41 a town without 丁目 (the unit itself), 50 a 丁目.
// The units are the 41 and 50 rows. Its 常住人口 equals the census's JINKO in every joined town, so its
// 昼間人口 sits on the same footing as areas.json's `d`.
//
// The join is by ward and name: the census writes 丁目 in kanji (丸の内一丁目), the table in full-width
// digits (丸の内１丁目), and the two spell ヶ / ケ differently in a few towns. Why not the table's
// 対応する国の小地域集計町丁字コード: areas.json keeps no code, only the name.
//
// The 11 towns the two name differently (三崎町一丁目 / 神田三崎町１丁目, 四谷 / 四谷１丁目…) are joined
// through TOWN_ALIASES, each checked by its 常住人口 against the census (27/27, 471/472, 226/227…). Why
// not the ward's day/night ratio for them as for the rows with "-": the ratio is the ward's average, and
// these are business districts or not: 戸塚町 came out 7,618/km² against its 234,294, 神田多町 448,556
// against 78,579.
//
// Rows whose 昼間人口 is "-" (kept secret or not tabulated: 6 towns, 令和島 among them) get the ward's
// day/night ratio times their own residents' density. Why not a second dataset (経済センサスの従業者数)
// for them: it is one more source to credit and pin for six towns, none of them a busy street.

import type { AreaFile } from "../src/geo/areas.ts";
import { isOtherRegionWard } from "../src/geo/playArea.ts";

export const DAYTIME_CSV_URL = "https://www.toukei.metro.tokyo.lg.jp/tyukanj/2020/tj20zv1100.csv";
/** The file of 2026-01-15 (last-modified), 813,425 bytes. */
export const DAYTIME_CSV_SHA256 = "9c296cda939b88850993dda2e4ac9e60c463a9a9430025cda56103289619dccf";
/** The catalogue entry (令和２年国勢調査による東京都の昼間人口, 東京都総務局, CC-BY-4.0 on 2026-12-03). */
export const DAYTIME_DATASET_ID = "t000003d0000000627";

const KANJI_DIGIT: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/** 一 → 1, 十 → 10, 十二 → 12, 二十 → 20, 二十三 → 23 (丁目 numbers stay below 100). */
function kanjiNumber(text: string): number {
  const ten = text.indexOf("十");
  if (ten < 0) return KANJI_DIGIT[text] ?? 0;
  const tens = ten === 0 ? 1 : (KANJI_DIGIT[text.slice(0, ten)] ?? 0);
  const ones = ten === text.length - 1 ? 0 : (KANJI_DIGIT[text.slice(ten + 1)] ?? 0);
  return tens * 10 + ones;
}

/**
 * A town's name in one spelling for both sources: NFKC (full-width digits and letters to half-width),
 * ヶ as ケ, and a 丁目 number in kanji as digits (丸の内一丁目 and 丸の内１丁目 both become 丸の内1丁目).
 */
export function normalizeTownName(name: string): string {
  return name
    .normalize("NFKC")
    .replaceAll("ヶ", "ケ")
    .replace(/([一二三四五六七八九十]+)丁目/g, (_, n: string) => `${kanjiNumber(n)}丁目`);
}

/** One unit of the table: its 昼間人口 and 常住人口 (null where the table has "-"). */
export type DaytimeRow = { day: number | null; resident: number | null };

export type DaytimeTable = {
  /** By `${wardCode}|${normalizeTownName(name)}`, ward codes 101–123. */
  towns: Map<string, DaytimeRow>;
  /** Each ward's 昼間人口 ÷ 常住人口, by ward code (101–123). */
  wardRatio: Map<number, number>;
};

export const townKey = (wardCode: number, name: string) => `${wardCode}|${normalizeTownName(name)}`;

/**
 * The census's name → the table's, for the towns the two write differently (ward code, both as
 * normalizeTownName writes them). Each was checked by its 常住人口 against the census's JINKO (in
 * parentheses, table / census) on 2026-12-03.
 */
export const TOWN_ALIASES: Readonly<Record<string, string>> = {
  "101|三崎町1丁目": "神田三崎町1丁目", // 27 / 27
  "101|三崎町2丁目": "神田三崎町2丁目", // 471 / 472
  "101|三崎町3丁目": "神田三崎町3丁目", // 440
  "101|猿楽町1丁目": "神田猿楽町1丁目", // 495
  "101|猿楽町2丁目": "神田猿楽町2丁目", // 671
  "101|神田司町": "神田司町2丁目", // 503: the table has only 2丁目
  "101|神田多町": "神田多町2丁目", // 976: likewise
  "101|神田鍛冶町": "神田鍛冶町3丁目", // 103: likewise
  "104|四谷": "四谷1丁目", // 472: the census has 四谷二〜四丁目 on their own, and 四谷 for 1丁目
  "104|戸塚町": "戸塚町1丁目", // 226 / 227
  "111|令和島": "令和島1丁目", // "-" in the table (令和島２丁目 too)
};

/** The table's row for a town of areas.json (by townKey), through TOWN_ALIASES where the names differ. */
export function rowFor(table: DaytimeTable, key: string): DaytimeRow | undefined {
  const direct = table.towns.get(key);
  if (direct) return direct;
  const alias = TOWN_ALIASES[key];
  return alias === undefined ? undefined : table.towns.get(townKey(Number(key.split("|")[0]), alias));
}

const COLUMNS = {
  ward: "オリジナル地域階層コード／区市町村（市区町村コード）",
  level: "地域階層フラグ値",
  town: "表側表章地域（階層別）／町・大字相当階層の地域名称",
  chome: "表側表章地域（階層別）／丁目・小字等階層の地域名称",
  day: "昼間人口（人）",
  resident: "常住人口（人）",
} as const;

const count = (text: string) => {
  const value = Number(text.replaceAll(",", ""));
  const isNumber = text.trim() !== "" && Number.isFinite(value);
  return isNumber ? value : null;
};

/** The 23 wards' units and ward ratios from the table's rows (parseCsv's output, the header first). */
export function readDaytimeTable(rows: string[][]): DaytimeTable {
  // The header's names carry stray spaces (「面積（平方キロメートル） 」) and the file a BOM.
  const header = rows[0].map((h) => h.replace(/^﻿/, "").trim());
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`daytime table: no column ${name}`);
    return i;
  };
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([k, name]) => [k, col(name)])) as Record<
    keyof typeof COLUMNS,
    number
  >;
  const towns = new Map<string, DaytimeRow>();
  const wardRatio = new Map<number, number>();
  for (const row of rows.slice(1)) {
    const ward = Number(row[at.ward]);
    const isWard = ward >= 101 && ward <= 123;
    if (!isWard) continue;
    const level = row[at.level];
    const day = count(row[at.day]);
    const resident = count(row[at.resident]);
    if (level === "30") {
      if (day !== null && resident) wardRatio.set(ward, day / resident);
      continue;
    }
    const isUnit = level === "41" || level === "50";
    if (!isUnit) continue;
    const name = level === "50" ? row[at.chome] : row[at.town];
    towns.set(townKey(ward, name), { day, resident });
  }
  return { towns, wardRatio };
}

/** Area (km²) of rings in 1e-5° (areas.json, delta-encoded), the holes taken out (signed shoelace). */
export function ringsAreaKm2(encoded: number[][]): number {
  let signed = 0;
  let latSum = 0;
  let points = 0;
  for (const deltas of encoded) {
    let x = 0;
    let y = 0;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < deltas.length; i += 2) {
      x += deltas[i];
      y += deltas[i + 1];
      xs.push(x);
      ys.push(y);
      latSum += y;
      points++;
    }
    for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) signed += xs[j] * ys[i] - xs[i] * ys[j];
  }
  if (points === 0) return 0;
  // Degrees to km at the rings' mean latitude: why not a projection, the towns are under 3 km across.
  const lat = ((latSum / points) * 1e-5 * Math.PI) / 180;
  const kmPerDegLat = 111.32;
  const kmPerDegLon = 111.32 * Math.cos(lat);
  return (Math.abs(signed) / 2) * 1e-10 * kmPerDegLat * kmPerDegLon;
}

export type DaytimeStats = {
  /** Distinct (ward, name) towns in areas.json. */
  towns: number;
  /** Of those, found in the table with a 昼間人口. */
  joined: number;
  /** Found in the table, but its 昼間人口 is "-". */
  missing: number;
  /** Not found in the table under their normalised name nor through TOWN_ALIASES. */
  unmatched: number;
  unmatchedNames: string[];
  missingNames: string[];
};

/**
 * Sets every town's `dd` (people in the daytime per km², rounded): the table's 昼間人口 over the area of
 * its areas.json polygons (the table's own 面積 is rounded to 0.01 km², too coarse for a small town),
 * or, where the table has "-" (or no row at all), `d` × the ward's day/night ratio. A name with several polygons (四谷,
 * 台場一丁目…) shares the one row over their areas added up. Keeps every other field and the order of
 * the keys, so the file's diff is the new field alone.
 */
export function addDaytimeDensity(file: AreaFile, table: DaytimeTable): DaytimeStats {
  // The 23 wards are areas.json's first 23, in 市区町村コード order (index + 101 is the code, csv.ts
  // WARD_NAMES). The other regions' wards come after them (千葉市中央区, src/geo/playArea.ts), and
  // their codes would clash with Tokyo's (千葉市中央区 is 101 of 千葉県): they are not in the table.
  const isTokyoWard = (w: number) => !isOtherRegionWard(file.wards[w]);
  const areaByKey = new Map<string, number>();
  for (const t of file.towns) {
    if (!isTokyoWard(t.w)) continue;
    const key = townKey(t.w + 101, t.n);
    areaByKey.set(key, (areaByKey.get(key) ?? 0) + ringsAreaKm2(t.r));
  }
  const stats: DaytimeStats = {
    towns: areaByKey.size,
    joined: 0,
    missing: 0,
    unmatched: 0,
    unmatchedNames: [],
    missingNames: [],
  };
  for (const key of areaByKey.keys()) {
    const row = rowFor(table, key);
    const name = key.replace("|", " ");
    if (!row) {
      stats.unmatched++;
      stats.unmatchedNames.push(name);
    } else if (row.day === null) {
      stats.missing++;
      stats.missingNames.push(name);
    } else stats.joined++;
  }
  file.towns = file.towns.map((t) => {
    // A town of another region (千葉市中央区): the table is 東京都's, so the residents' density stands
    // for the daytime one (as a town the table has no row for, with no ward ratio).
    if (!isTokyoWard(t.w)) return { w: t.w, n: t.n, d: t.d, dd: t.d, b: t.b, r: t.r };
    const key = townKey(t.w + 101, t.n);
    const row = rowFor(table, key);
    const area = areaByKey.get(key) ?? 0;
    const hasDay = row !== undefined && row.day !== null && area > 0;
    const ratio = table.wardRatio.get(t.w + 101) ?? 1;
    const dd = hasDay ? Math.round((row.day as number) / area) : Math.round(t.d * ratio);
    // A new object with `dd` after `d`: JSON.stringify writes the keys in this order.
    return { w: t.w, n: t.n, d: t.d, dd, b: t.b, r: t.r };
  });
  return stats;
}
