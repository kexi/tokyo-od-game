// 東京都建設局「都道の街路樹 街路樹（都道：23区）」(CC BY 4.0, catalogue t000014d2000000029; credited in
// src/game/credits.ts) as the game's trees. Pure functions only, so tests/streetTreeData.test.ts checks
// them on a slice of the table (tests/fixtures/street-trees.csv); scripts/streetTrees.ts reads the file.
//
// The table (CP932) has one row a tree: 樹種, 区分 (高木 / 中木), 樹高(m), 枝張(m), 幹周(cm), 行政区, 種別,
// 整理番号, 路線名, 通称道路名, 経度, 緯度. Surveyed ward by ward from 令和2 to 令和5年度. It covers the 都道
// and the few 国道 the metropolis keeps (835 rows); the 国道 the state keeps and the 区道 are not in it.
//
// Only the 高木 are taken. The 中木 (60,016 of 144,183) are the hedges between them, 1.5 to 2 m high.
import { treeTileKey, type SurveyedTree } from "../src/world/streetTreeData.ts";
import { findColumn, parseCsv, toNumber } from "./csv.ts";

export const TREES_CSV_URL = "https://www.opendata.metro.tokyo.lg.jp/kensetsu/tokyo_gairoju.csv";
/** The file of 2026-01-15 (last-modified), 13,002,040 bytes. */
export const TREES_CSV_SHA256 = "9858f0a66ca1d1b6d4d0e2146d50a8f98d51f064be97b3ab8de2a202bb9b4b21";
export const TREES_CSV_UPDATED = "2026-01-15";
export const TREES_DATASET_ID = "t000014d2000000029";

/** Two 高木 nearer than this (m) are one tree to the game: stems of a 株立ち, or a row entered twice. */
export const SAME_TREE_M = 0.8;
/** A 高木 under this (m) is a stump or a fresh sapling in its stakes; the game has no model for it. */
export const LEAST_HEIGHT_M = 2;
/** The 23 wards with a margin: a row outside has its coordinates wrong. */
const WARDS = { south: 35.48, north: 35.84, west: 139.55, east: 139.93 };

/** A cell's number, 0 where it is empty or no number. */
const numberIn = (cell: string): number => {
  const v = toNumber(cell);
  return Number.isFinite(v) ? v : 0;
};

export type SurveyCounts = { rows: number; medium: number; low: number; outside: number; doubled: number };

export function readSurvey(text: string): {
  species: string[];
  trees: SurveyedTree[];
  counts: SurveyCounts;
} {
  const [header, ...rows] = parseCsv(text);
  const column = (name: string) => {
    const i = findColumn(header, [name]);
    if (i < 0) throw new Error(`no column ${name}`);
    return i;
  };
  const at = {
    species: column("樹種"),
    size: column("区分"),
    height: column("樹高"),
    spread: column("枝張"),
    girth: column("幹周"),
    lon: column("経度"),
    lat: column("緯度"),
  };
  const counts: SurveyCounts = { rows: rows.length, medium: 0, low: 0, outside: 0, doubled: 0 };
  const found: Array<SurveyedTree & { name: string }> = [];
  for (const row of rows) {
    if (row[at.size].trim() !== "高木") {
      counts.medium++;
      continue;
    }
    const height = numberIn(row[at.height]);
    if (height < LEAST_HEIGHT_M) {
      counts.low++;
      continue;
    }
    const lon = numberIn(row[at.lon]);
    const lat = numberIn(row[at.lat]);
    const isInWards = lat > WARDS.south && lat < WARDS.north && lon > WARDS.west && lon < WARDS.east;
    if (!isInWards) {
      counts.outside++;
      continue;
    }
    const name = row[at.species].normalize("NFKC").trim();
    const spread = numberIn(row[at.spread]);
    const girth = numberIn(row[at.girth]) / 100;
    found.push({ name, lon, lat, species: -1, height, spread, girth });
  }
  const kept = withoutDoubles(found);
  counts.doubled = found.length - kept.length;
  const byName = new Map<string, number>();
  for (const t of kept) byName.set(t.name, (byName.get(t.name) ?? 0) + 1);
  const species = [...byName].toSorted((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([name]) => name);
  const indexOf = new Map(species.map((name, i) => [name, i]));
  const trees = kept.map(({ name, ...t }) => ({ ...t, species: indexOf.get(name)! }));
  return { species, trees, counts };
}

/** Of trees within SAME_TREE_M of each other, the tallest. */
function withoutDoubles<T extends { lon: number; lat: number; height: number }>(trees: readonly T[]): T[] {
  const cells = new Map<string, T[]>();
  // Metres per degree near Tokyo: near enough to compare points a metre apart.
  const metres = (t: T) => ({ x: t.lon * 90_430, y: t.lat * 110_950 });
  const kept: T[] = [];
  const tallestFirst = trees.toSorted((a, b) => b.height - a.height || a.lon - b.lon || a.lat - b.lat);
  for (const t of tallestFirst) {
    const p = metres(t);
    const cx = Math.floor(p.x / SAME_TREE_M);
    const cy = Math.floor(p.y / SAME_TREE_M);
    let isDouble = false;
    for (let i = cx - 1; i <= cx + 1 && !isDouble; i++)
      for (let j = cy - 1; j <= cy + 1 && !isDouble; j++)
        isDouble = (cells.get(`${i},${j}`) ?? []).some((other) => {
          const q = metres(other);
          return Math.hypot(p.x - q.x, p.y - q.y) < SAME_TREE_M;
        });
    if (isDouble) continue;
    kept.push(t);
    const key = `${cx},${cy}`;
    const list = cells.get(key);
    if (list) list.push(t);
    else cells.set(key, [t]);
  }
  return kept;
}

/** The trees by z14 tile, each tile's from west to east: the same files from the same survey. */
export function tilesOf(trees: readonly SurveyedTree[]): Map<string, SurveyedTree[]> {
  const tiles = new Map<string, SurveyedTree[]>();
  for (const t of trees.toSorted((a, b) => a.lon - b.lon || a.lat - b.lat)) {
    const key = treeTileKey(t.lat, t.lon);
    const list = tiles.get(key);
    if (list) list.push(t);
    else tiles.set(key, [t]);
  }
  return new Map([...tiles].toSorted(([a], [b]) => (a < b ? -1 : 1)));
}
