import type { Statute } from "./roadStandards";

/**
 * 「道路工事保安施設設置基準（案）」（令和6年2月 国土交通省道路局国道・技術課）: what a roadworks at the roadside has
 * round it (src/world/kerbsidePlan.ts). Read on 2026-12-13 from the copy of the 四国地方整備局
 * (https://www.skr.mlit.go.jp/road/r6hoan.pdf): the 標準図 F-3 (短時間の路側作業) and the table of the facilities.
 * Only what the text and its figures say.
 */

const TEXT = "道路工事保安施設設置基準（案）（令和6年2月 道路局国道・技術課）";

/** セーフティーコーン (番号20): its height (m). */
export const CONE_HEIGHT: Statute<number> = { value: 0.7, source: `${TEXT} 番号20` };

/** 標示板（工事中、番号12・記号⑫): its board (m), white under black and white stripes. */
export const WORKS_SIGN: Statute<{ width: number; height: number }> = {
  value: { width: 0.55, height: 1.4 },
  source: `${TEXT} 番号12`,
};

/** How far apart the cones along the lane stand (m), at most, at a short work on the roadside (by day: 保安灯 by night). */
export const CONE_PITCH: Statute<number> = { value: 3, source: `${TEXT} F-3型 標準図` };

export const ROADWORKS_STANDARDS: Readonly<Record<string, Statute<unknown>>> = {
  CONE_HEIGHT,
  WORKS_SIGN,
  CONE_PITCH,
};
