import type { Assumption } from "../expressway/assumptions";

/**
 * Values the railway viaducts (railViaducts.ts, railViaductPlan.ts) need that neither the GSI data nor
 * a statute gives. GSI's 鉄道中心線 says where a track is on a 橋・高架 (ftCode 2803), not how high it
 * is or how the viaduct is built, so every height and size here is a guess: `verified: false` and why.
 * When a real figure is found (a survey, the operator's drawings), change the value, cite it and flip
 * `verified`.
 */

/**
 * Rail level (the deck's top) over the ground under it where nothing holds it lower: the height a long
 * viaduct climbs to. Smoothed ground (RAIL_GROUND_SMOOTH) + this.
 */
export const RAIL_LEVEL: Assumption<number> = {
  value: 8,
  verified: false,
  reason:
    "未確認。都市部の鉄筋コンクリートラーメン高架橋の施工基面が地表から 7〜10 m 程度という一般的な目安から置いた。中央線（高円寺）・山手線（有楽町〜新橋）の実測は見ていない",
};

/** Depth of the deck (slab + beams) from rail level to its underside, where the clearance allows. */
export const DECK_DEPTH: Assumption<number> = {
  value: 1.6,
  verified: false,
  reason: "未確認。RC ラーメン高架橋の上層梁・床版の厚さ 1.2〜2 m 程度の目安から置いた",
};

/**
 * The thinnest deck: a short girder bridge over a street (跨道橋) between embankments, where the full
 * depth would leave less than CLEARANCE_HEIGHT (構造令 第12条) under it.
 */
export const THIN_DECK_DEPTH: Assumption<number> = {
  value: 0.8,
  verified: false,
  reason: "未確認。短い鋼桁・下路桁の跨道橋の桁高の目安。実際の桁は見ていない",
};

/**
 * Under this much open height (soffit to ground) the viaduct is drawn solid down into the ground: the
 * end of a viaduct where it meets the embankment or the ground. Above it, the space under is open.
 */
export const OPEN_UNDER: Assumption<number> = {
  value: 2.4,
  verified: false,
  reason: "仮定。人と乗用車がくぐれる高さの目安。これより低い隙間は壁として描き、ぶつかるようにした",
};

/**
 * Steepest grade a track climbs at (rise per metre): how fast a viaduct rises from the ground at its
 * end, and how a track crossing over another climbs to it.
 */
export const RAIL_GRADE: Assumption<number> = {
  value: 0.025,
  verified: false,
  reason:
    "未確認。在来線の本線の勾配の上限として一般に言われる 25‰ を置いた。鉄道に関する技術上の基準を定める省令とその解釈基準の条文は確かめていない",
};

/** Half the width a track takes on the deck (track centres are about twice this apart). */
export const TRACK_HALF: Assumption<number> = {
  value: 2,
  verified: false,
  reason:
    "仮定。在来線の線路中心間隔が約 4 m なので、その半分。地理院の 1/2,500 の鉄道中心線（線路 1 本ずつ）の隣の線との距離の分布も 3〜5 m が多い（銀座・丸の内 25 タイル、2026-12-19）",
};

/** What the deck reaches past an outer track's half: the 側道（保守通路）and the 高欄. */
export const DECK_SHOULDER: Assumption<number> = {
  value: 0.9,
  verified: false,
  reason: "仮定。複線の高架橋の幅 9〜10 m 程度になるように置いた",
};

/**
 * Tracks this far apart (or less) share one deck: the space between them is filled (the island
 * platforms of a station, about 8–10 m between the tracks).
 */
export const SHARED_DECK_REACH: Assumption<number> = {
  value: 16,
  verified: false,
  reason:
    "仮定。島式ホームを挟む線路の中心の間隔（在来線 約 9〜12 m、東京駅の新幹線ホーム 約 14〜16 m）を覆う距離",
};

/** Height of the 高欄（防音壁）on an outer edge, over rail level. */
export const PARAPET_HEIGHT: Assumption<number> = {
  value: 1.4,
  verified: false,
  reason: "未確認。高架の側壁・防音壁 1〜2 m の目安",
};

/** Distance between the columns along a track (the span of a rigid-frame viaduct). */
export const COLUMN_SPACING: Assumption<number> = {
  value: 10,
  verified: false,
  reason: "未確認。RC ラーメン高架橋の 1 径間 8〜12 m の目安",
};

/** Side of a column's square. */
export const COLUMN_SIDE: Assumption<number> = {
  value: 0.9,
  verified: false,
  reason: "未確認。高架橋の柱 0.8〜1 m 角の目安",
};

/** Distance between the 電化柱 along an outer edge, and their height over rail level. */
export const CATENARY_POLE: Assumption<{ spacing: number; height: number }> = {
  value: { spacing: 50, height: 6.5 },
  verified: false,
  reason: "未確認。架線柱の間隔 40〜60 m、トロリ線の高さ約 5 m に吊架線とはりの分を足した高さの目安",
};

/** How high a track that crosses over another goes over it (rail level to rail level). */
export const LEVEL_STEP: Assumption<number> = {
  value: 6,
  verified: false,
  reason: "未確認。下の線路の建築限界（架線を含め約 5〜6 m）と桁の分。秋葉原の総武線の高さは測っていない",
};

/** Along-track window (m, each way) the ground is averaged over before RAIL_LEVEL is added. */
export const RAIL_GROUND_SMOOTH: Assumption<number> = {
  value: 20,
  verified: false,
  reason: "仮定。地形の 15 m 格子の凸凹を床版の高さに拾わないため",
};
