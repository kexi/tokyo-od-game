// Build-time table of how much traffic runs in each hour on the 23 wards' general roads and what
// share of it is heavy (src/world/trafficVolumeTable.ts, read by src/world/trafficVolume.ts), from
// 国土交通省「令和3年度 全国道路・街路交通情勢調査（道路交通センサス）一般交通量調査」, Tokyo's two
// CSVs (Shift_JIS, 公共データ利用規約 第1.0版: credited as 「加工して作成」 in src/game/credits.ts):
//
// - 箇所別基本表 kasyo13.csv: each survey section's ward (市区町村コード) and road type (道路種別,
//   自動車専用道路の別), keyed by (交通量／都道府県指定市コード, 交通量／調査単位区間番号).
// - 時間帯別交通量表 zkntrf13.csv: vehicles per clock hour (7時台 … 翌6時台) for each section, by
//   direction (上り・下り) and class (1 小型車, 2 大型車), keyed by its first two columns.
//
// The table: sections in 13101–13123 (the 23 wards), observed for 24 hours (１２・２４時間観測の別 = 2;
// a 12-hour section has 0 at night and would drag the night down, see the log's minVolumeMixed12h),
// not expressways (道路種別 1・2, or 自動車専用道路の別 = 1). Both directions and both classes are summed
// per hour over all the sections together (pooled, not a mean of each section's shape) and divided by
// the busiest hour; the heavy share is 大型車 over all of it in each hour.
//
// Run: pnpm exec tsx scripts/traffic-volume.ts   (just make-traffic-volume)
//   Downloads the two CSVs into .cache/census-r3 once and checks their SHA-256 (the files of
//   2024-09-12, last-modified); CENSUS_DIR=<dir> reads them from a folder of your own instead.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { decodeJapanese, parseCsv } from "./csv.ts";
import { log } from "../src/log.ts";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "src", "world", "trafficVolumeTable.ts");
const CACHE = join(ROOT, ".cache", "census-r3");
const PAGE = "https://www.mlit.go.jp/road/census/r3/index.html";
const FILES = {
  kasyo: {
    name: "kasyo13.csv",
    url: "https://www.mlit.go.jp/road/census/r3/data/csv/kasyo13.csv",
    sha256: "37c41661cf92ee0f9964138694f43c5764f237dc061262f6457bbb6dd3e30c85",
  },
  zkntrf: {
    name: "zkntrf13.csv",
    url: "https://www.mlit.go.jp/road/census/r3/data/csv/zkntrf13.csv",
    sha256: "e3ea70d997c307a190ee790ca7b5f2b52346c7917c40e3a3a5b663cfad5db5e3",
  },
} as const;
type CensusFile = (typeof FILES)[keyof typeof FILES];

const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The file's bytes: from CENSUS_DIR, else the cache (downloaded once), checked against its SHA-256. */
async function load(file: CensusFile): Promise<Uint8Array> {
  const dir = process.env.CENSUS_DIR ?? CACHE;
  const path = join(dir, file.name);
  const isMissing = !existsSync(path);
  if (isMissing) {
    log("download", { url: file.url });
    const res = await fetch(file.url);
    if (!res.ok) throw new Error(`${file.url}: HTTP ${res.status}`);
    await mkdir(dir, { recursive: true });
    await writeFile(path, new Uint8Array(await res.arrayBuffer()));
  }
  const bytes = new Uint8Array(await readFile(path));
  const isChanged = sha256Of(bytes) !== file.sha256;
  if (isChanged) throw new Error(`${path}: SHA-256 is not the pinned one (the census files changed?)`);
  return bytes;
}

/** Header index by exact name (the kasyo header has look-alikes: 平成２７年度／交通量／…, 旅行速度／…). */
function column(header: string[], name: string): number {
  const i = header.indexOf(name);
  if (i < 0) throw new Error(`no column ${name}`);
  return i;
}

const FULLWIDTH_DIGITS = "０１２３４５６７８９";
const toAscii = (s: string) => s.replace(/[０-９]/g, (c) => String(FULLWIDTH_DIGITS.indexOf(c)));

type Section = { type: string; expressway: string };

const kasyo = parseCsv(decodeJapanese(await load(FILES.kasyo))).filter((r) => r.length > 1);
const kh = kasyo[0];
const K = {
  city: column(kh, "市区町村コード"),
  type: column(kh, "道路種別"),
  expressway: column(kh, "自動車専用道路の別"),
  pref: column(kh, "交通量／都道府県指定市コード"),
  unit: column(kh, "交通量／調査単位区間番号"),
};
// A section may span several rows (sub-stretches): the first one in the 23 wards gives its type.
const sections = new Map<string, Section>();
for (const r of kasyo.slice(1)) {
  const city = r[K.city];
  const isWard = city >= "13101" && city <= "13123";
  const key = `${r[K.pref]}/${r[K.unit]}`;
  if (!isWard || sections.has(key)) continue;
  sections.set(key, { type: r[K.type], expressway: r[K.expressway] });
}

const zkntrf = parseCsv(decodeJapanese(await load(FILES.zkntrf))).filter((r) => r.length > 1);
const zh = zkntrf[0];
const Z = {
  pref: column(zh, "都道府県指定市コード"),
  unit: column(zh, "交通量調査単位区間番号"),
  hours: column(zh, "１２・２４時間観測の別"),
  vehicle: column(zh, "車種区分"),
};
/** Each hourly column's clock hour (7時台 … 23時台, then 0時台 … 6時台 of the next morning). */
const hourColumns = zh.flatMap((name, i) => {
  const m = /^時間帯別自動車類交通量（台／時）／(.+)時台$/.exec(name);
  return m ? [{ i, hour: Number(toAscii(m[1])) }] : [];
});
if (hourColumns.length !== 24) throw new Error(`expected 24 hourly columns, found ${hourColumns.length}`);

type Sums = { total: number[]; heavy: number[] };
/** Vehicles per clock hour of each general-road section in the wards, observed for 24 or 12 hours. */
function sumsBySection(observed: "1" | "2"): Map<string, Sums> {
  const out = new Map<string, Sums>();
  for (const r of zkntrf.slice(1)) {
    const key = `${r[Z.pref]}/${r[Z.unit]}`;
    const section = sections.get(key);
    const isObserved = r[Z.hours]?.trim() === observed;
    if (!section || !isObserved) continue;
    const isExpressway = section.expressway === "1" || section.type === "1" || section.type === "2";
    if (isExpressway) continue;
    let sums = out.get(key);
    if (!sums) out.set(key, (sums = { total: Array(24).fill(0), heavy: Array(24).fill(0) }));
    const isHeavy = r[Z.vehicle] === "2";
    for (const { i, hour } of hourColumns) {
      const n = Number(r[i]?.trim() || 0);
      sums.total[hour] += n;
      if (isHeavy) sums.heavy[hour] += n;
    }
  }
  // A section with no vehicles at all (nothing recorded) says nothing of the shape.
  for (const [key, s] of out) if (s.total.every((n) => n === 0)) out.delete(key);
  return out;
}

/** The pooled hourly totals over the peak hour's (0–1), and the heavy share of each hour (%). */
function profile(bySection: Iterable<Sums>): { volume: number[]; heavyPct: number[]; peakHour: number } {
  const total = Array<number>(24).fill(0);
  const heavy = Array<number>(24).fill(0);
  for (const s of bySection) {
    for (let h = 0; h < 24; h++) {
      total[h] += s.total[h];
      heavy[h] += s.heavy[h];
    }
  }
  const peak = Math.max(...total);
  return {
    volume: total.map((n) => n / peak),
    heavyPct: total.map((n, h) => (100 * heavy[h]) / Math.max(n, 1)),
    peakHour: total.indexOf(peak),
  };
}

const full = sumsBySection("2");
const day = sumsBySection("1");
const table = profile(full.values());
// What the table would be with the 12-hour sections mixed in (their night is 0): kept in the log so
// the reason for leaving them out stays checkable.
const mixed = profile([...full.values(), ...day.values()]);

const round2 = (v: number) => Math.round(v * 100) / 100;
const volume = table.volume.map(round2);
const heavyPct = table.heavyPct.map((v) => Math.round(v));
const source = `// Generated by scripts/traffic-volume.ts (just make-traffic-volume): do not edit by hand.
//
// 出典：国土交通省「令和3年度 全国道路・街路交通情勢調査（道路交通センサス）一般交通量調査」（東京都）を加工して作成
// (${PAGE}, 公共データ利用規約 第1.0版):
//   箇所別基本表    ${FILES.kasyo.url}
//     SHA-256 ${FILES.kasyo.sha256}
//   時間帯別交通量表 ${FILES.zkntrf.url}
//     SHA-256 ${FILES.zkntrf.sha256}
// The 23 wards' general roads (no 自動車専用道路), the ${full.size} sections observed for 24 hours (平日),
// both directions and both classes pooled.

/** Sections the table is pooled from. */
export const CENSUS_SECTIONS = ${full.size};

/**
 * Traffic in each clock hour (JST, index = hour: h:00–h:59) over the busiest hour's
 * (${table.peakHour}時台 = 1).
 */
export const HOURLY_VOLUME: readonly number[] = [${volume.join(", ")}];

/** Share of 大型車 (bus, 普通貨物車, 特種車) in each clock hour's traffic (%, index = hour). */
export const HOURLY_HEAVY_PCT: readonly number[] = [${heavyPct.join(", ")}];
`;
await writeFile(OUT, source);
log("traffic_volume_written", {
  file: relative(ROOT, OUT),
  sections: full.size,
  sections12h: day.size,
  peakHour: table.peakHour,
  minVolume: round2(Math.min(...table.volume)),
  minVolumeMixed12h: round2(Math.min(...mixed.volume)),
});
