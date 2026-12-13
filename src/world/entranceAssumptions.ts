import type { Assumption } from "../expressway/assumptions";

/**
 * Values the marks at a 都市高速 entrance (entranceMarks.ts) need, in the form of
 * src/expressway/assumptions.ts: every entry says `verified: false` and why it is what it is. No
 * statute fixes them; they follow the operator's own page on keeping walkers, bicycles and mopeds
 * off the expressway (its photo of an entrance: 自動車専用・車両進入禁止 on a post, the 立入防止カラー舗装
 * across the ramp's mouth, the 大型注意喚起看板 and the 「はいっちゃだめ」 board) and its photo of the
 * ETC gate over an entrance ramp. Sources: knowledge/expressway-entrances.md.
 */

/**
 * 立入防止カラー舗装: how far up the ramp from its mouth (m), and the blocks of the checks (along ×
 * across, m) laid along both edges and across the mouth's two ends.
 */
export const ENTRANCE_PAVING: Assumption<{ fromM: number; toM: number; along: number; across: number }> = {
  value: { fromM: 1.5, toM: 13.5, along: 1, across: 0.5 },
  verified: false,
  reason:
    "未確認。事業者の入口写真では、ランプの口から 10 m ほどの間に黄と白の市松のブロックが両端と横に並ぶ（枠の形）。ブロックの寸法は写真の見た目から置いた。口の 1.5 m は街路の歩道の地面が被ることがある（汐留）ので空ける",
};

/**
 * The boards on the 壁高欄 at the mouth: the 大型注意喚起看板 on the left, the 「はいっちゃだめ」 on the
 * right. Size (m), centre's distance up the ramp (m), the gap of the lower edge over the 壁高欄's top,
 * and how far each is turned from the wall toward the cars coming in (its far end over the shoulder;
 * less where the shoulder is narrower than the board's swing).
 */
export const ENTRANCE_BOARDS: Assumption<{
  banner: { width: number; height: number; atM: number };
  keepOut: { width: number; height: number; atM: number };
  liftM: number;
  turnDeg: number;
}> = {
  value: {
    banner: { width: 3.6, height: 0.8, atM: 3.5 },
    keepOut: { width: 1.8, height: 0.6, atM: 4 },
    liftM: 0.05,
    turnDeg: 15,
  },
  verified: false,
  reason:
    "未確認。写真の横断幕は口の左の柵に横長（縦横比およそ 4.5:1）、立入禁止看板は 3:1。高さは柵の上に載る見た目から。写真では口の曲がりで看板が入ってくる車の方を向くので、壁から 15° 回す（路肩の内に収まる角度）。325 自動車専用（ランプの 7〜15 m の左の壁高欄、signPlan.ts）より手前に置く",
};

/**
 * The ETC gate up the ramp: where it may stand (m from the mouth, first try and last), its 門型 (clear
 * height under the beam, the beam's depth, the legs' side), the purple board's size, and the 開閉バー.
 */
export const ETC_GATE: Assumption<{
  fromM: number;
  toM: number;
  stepM: number;
  clearM: number;
  beamDepthM: number;
  legM: number;
  board: { width: number; height: number };
  bar: { pivotM: number; maxLengthM: number; openDeg: number; degPerS: number };
}> = {
  value: {
    fromM: 38,
    toM: 140,
    stepM: 4,
    clearM: 5.2,
    beamDepthM: 0.5,
    legM: 0.25,
    board: { width: 2.1, height: 0.9 },
    bar: { pivotM: 0.95, maxLengthM: 3.2, openDeg: 82, degPerS: 160 },
  },
  verified: false,
  reason:
    "未確認。都市高速の入口の多くはランプの下の方に料金所（いまは ETC 専用化が進む）があり、門型に紫の「ETC専用」と開閉バーが立つ。ランプの上に OSM の料金所の点（data/tollbooths）があればそこに立て、fromM〜toM は点の無い入口の予備（芝公園の点は口から 39 m）。" +
    "ETC 専用かは点のタグに無いことが多い（23 区の料金所 147 点のうち支払いの書いてあるのは 35 点、2026-12-13）ので、どこも ETC 専用として描く。" +
    "予備の位置は口から 40 m ほど、桁下は建築限界 4.5 m（構造令 第12条）に標識の余裕を足した値。開閉バーの長さ・速さは見た目から置いた",
};

/** The white 「ETC」 painted on the lane before the gate: m before it, and its size (along × across, m). */
export const ETC_ROAD_TEXT: Assumption<{ beforeM: number; along: number; across: number }> = {
  value: { beforeM: 12, along: 5, across: 2 },
  verified: false,
  reason:
    "未確認。路面の文字は縦に長く書く（標識令 別表第六の規制表示の文字の縦横比に倣う）。ゲートの手前の距離は見た目から置いた",
};

/**
 * A vehicle this far before the gate (m, along the ramp) up to this far past it, within the
 * carriageway and this close in height, lifts the bar.
 */
export const BAR_TRIGGER: Assumption<{ beforeM: number; afterM: number; heightM: number }> = {
  value: { beforeM: 30, afterM: 6, heightM: 3 },
  verified: false,
  reason:
    "未確認。本物は車載器との通信（ゲートの手前の路側アンテナ）で開く。ゲームは車の位置だけで開け、通り過ぎたら閉じる",
};
