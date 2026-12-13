import type { Statute } from "./roadStandards";

/**
 * 東京都屋外広告物条例施行規則（昭和32年規則第123号）別表第三「三 建築物から突出する形式の広告物等」:
 * what a 袖看板 may measure. Read on 2026-12-12 from the 都市整備局's 『屋外広告物のしおり』 2026 edition
 * (最終改正 令和7年3月25日 規則第11号). Only what the text says; what the game had to assume (where the
 * 道路境界線 runs, how wide a sign is) is in src/world/signboardAssumptions.ts.
 */

const TABLE = "東京都屋外広告物条例施行規則 別表第三 三";

/** 道路境界線からの出幅 (m), at most. */
export const PROJECTION_OVER_ROAD: Statute<number> = { value: 1, source: `${TABLE}の2` };

/** 当該建築物からの出幅 (m), at most. */
export const PROJECTION_FROM_BUILDING: Statute<number> = { value: 1.5, source: `${TABLE}の2` };

/**
 * 道路面から下端までの高さ (m), at least: over the pavement of a road with one, and over a road whose
 * 歩道 and 車道 are not separate. (2.5 m is enough over a pavement when the sign stands out no more
 * than 0.5 m over it; the game does not use that.)
 */
export const LOWEST_EDGE: Statute<{ pavement: number; shared: number }> = {
  value: { pavement: 3.5, shared: 4.5 },
  source: `${TABLE}の3`,
};

/** 地盤面から上端までの高さ (m), at most: in the 住居系 zones named there (and 指定区域), and elsewhere. */
export const HIGHEST_EDGE: Statute<{ residential: number; other: number }> = {
  value: { residential: 33, other: 52 },
  source: `${TABLE}の1`,
};
