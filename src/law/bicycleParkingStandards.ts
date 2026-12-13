import type { Statute } from "./roadStandards";

/**
 * 「路上自転車・自動二輪車等駐車場設置指針」（平成18年11月15日 国道交安第28号 道路局地方道・環境課長通知）: bicycle parking on a
 * 歩道, for the racks round the stations (src/world/kerbsidePlan.ts). Read on 2026-12-13 in full from
 * https://www.mlit.go.jp/notice/noticedata/pdf/201002/00005156.pdf. Only what the text says.
 */

const TEXT = "路上自転車・自動二輪車等駐車場設置指針（平成18年 国道交安第28号）";

/** One bicycle's space (m), at least. */
export const BICYCLE_SPACE: Statute<{ length: number; width: number }> = {
  value: { length: 1.9, width: 0.6 },
  source: `${TEXT} 2-1`,
};

/** What the parking leaves of a 歩道 to walk on (m), at least: where many walk, and elsewhere. */
export const PAVEMENT_LEFT: Statute<{ busy: number; other: number }> = {
  value: { busy: 3.5, other: 2 },
  source: `${TEXT} 2-9`,
};

export const BICYCLE_PARKING_STANDARDS: Readonly<Record<string, Statute<unknown>>> = {
  BICYCLE_SPACE,
  PAVEMENT_LEFT,
};
