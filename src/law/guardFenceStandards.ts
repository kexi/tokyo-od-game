import type { Statute } from "./roadStandards";

/**
 * 「防護柵の設置基準」（平成16年3月31日 道路局長通達）: the 歩行者自転車用柵 along a pavement's kerb that keep people
 * from crossing anywhere but at a 横断歩道 (src/world/kerbsidePlan.ts). Read on 2026-12-13 in full from
 * https://www.mlit.go.jp/road/sign/kijyun/pdf/20040331bougosaku.pdf. Only what the text says; what the game
 * had to choose is in src/world/kerbsideAssumptions.ts.
 */

const TEXT = "防護柵の設置基準（平成16年3月31日 道路局長通達）";

/** A fence against crossing (種別 P): how high its top stands over the surface (m). One against a fall is 1.1 m. */
export const CROSSING_FENCE_HEIGHT: Statute<{ least: number; most: number }> = {
  value: { least: 0.7, most: 0.8 },
  source: `${TEXT} 第3章 3-2 3(1)`,
};

export const GUARD_FENCE_STANDARDS: Readonly<Record<string, Statute<unknown>>> = { CROSSING_FENCE_HEIGHT };
