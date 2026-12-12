import type { Statute } from "./roadStandards";

/**
 * What the law says of the things standing on a roof (src/world/rooftopRules.ts, rooftopPlan.ts).
 * 建築基準法施行令（昭和25年政令第338号）was read on e-Gov 法令検索 (the text in force from 令和8年11月24日)
 * and 東京都屋外広告物条例施行規則（昭和32年規則第123号）別表第三 in the 都市整備局's 『屋外広告物のしおり』 2026
 * edition, both on 2026-12-13. Only what the texts say; every size, share and count the game had to
 * assume is in src/world/rooftopAssumptions.ts. See knowledge/rooftops.md.
 */

const ORDER = "建築基準法施行令";
const SIGNS = "東京都屋外広告物条例施行規則 別表第三 一 (二)";

/**
 * 塔屋 (階段室・昇降機塔 …) whose 水平投影面積 sums to no more than this share of the 建築面積 counts
 * neither as a storey nor (up to PENTHOUSE_HEIGHT) into the building's height.
 */
export const PENTHOUSE_SHARE: Statute<number> = {
  value: 1 / 8,
  source: `${ORDER} 第2条第1項第6号ロ・第8号`,
};

/** How tall (m) such a 塔屋 may stand without counting into the building's height. */
export const PENTHOUSE_HEIGHT: Statute<number> = { value: 12, source: `${ORDER} 第2条第1項第6号ロ` };

/** 屋上広場の周囲の手すり壁・さく・金網の高さ (m), at least. */
export const ROOF_GUARD_HEIGHT: Statute<number> = { value: 1.1, source: `${ORDER} 第126条第1項` };

/** A rooftop 広告塔等's own height over the height of the place it stands on, at most. */
export const ROOF_SIGN_RATIO: Statute<number> = { value: 2 / 3, source: `${SIGNS}の2` };

/** 地盤面から広告塔等の上端まで (m), at most: in the 住居系 zones named there (and 指定区域), and elsewhere. */
export const ROOF_SIGN_TOP: Statute<{ residential: number; other: number }> = {
  value: { residential: 33, other: 52 },
  source: `${SIGNS}の2`,
};
