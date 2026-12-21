import type { Assumption } from "../expressway/assumptions";

/**
 * Values the 踏切 (levelCrossings.ts, levelCrossingCycle.ts, levelCrossingPlace.ts) need that neither
 * OpenStreetMap nor a statute the game cites gives. OSM says where a crossing is and whether it has a
 * barrier, not when trains come or how the gear is built, so every figure here is a guess:
 * `verified: false` and why. When a real figure is found (the operator's timetable, the 解釈基準's
 * text), change the value, cite it and flip `verified`.
 */

/**
 * The cycle of one crossing (s from the start of the alarm): when the arms start down and are down,
 * when the train reaches the crossing and is past, and when the arms are up again. The alarm sounds
 * from 0 until the arms start up.
 */
export const CROSSING_TIMES: Assumption<{
  armsStart: number;
  armsDown: number;
  trainAt: number;
  trainPast: number;
  armsUp: number;
}> = {
  value: { armsStart: 5, armsDown: 12, trainAt: 30, trainPast: 40, armsUp: 46 },
  verified: false,
  reason:
    "仮定。警報開始から列車の到達まで 30 秒（よく言われる「標準の警報時間 30 秒・最短 20 秒」）、遮断桿は警報の 5 秒後に下り始め 7 秒で下りきる（警報開始から遮断完了まで 15 秒以内という目安の内）、列車の通過 10 秒（10 両 200 m が 72 km/h で通る時間）、通過後 6 秒で上がりきる。鉄道に関する技術上の基準を定める省令とその解釈基準、事業者の設定値は確かめていない",
};

/** How often a crossing's cycle comes round (s): a crossing's period lies in this range by its id. */
export const CROSSING_PERIOD: Assumption<{ min: number; max: number }> = {
  value: { min: 150, max: 270 },
  verified: false,
  reason:
    "仮定。上下線あわせて 2.5〜4.5 分に 1 本の列車が通る（1 時間に遮断 13〜24 回、1 回 46 秒で 1 時間に 10〜18 分閉まる）。都区内の私鉄の昼の運転間隔（各方向 5〜10 分）から置いた。ダイヤは見ていない。周期と位相は踏切の id から決め、同じ踏切はいつも同じ時刻に閉まる",
};

/** A crossing's barrier where OSM has no crossing:barrier: there (第1種). */
export const DEFAULT_BARRIER: Assumption<boolean> = {
  value: true,
  verified: false,
  reason:
    "仮定。23 区と千葉市中央区の私鉄・JR の踏切はほとんどが遮断機と警報機のある第1種（全国でも第1種が大半と言われる。国土交通省の種別ごとの統計は確かめていない）。タグの無い踏切を第4種として扱うと、遮断機の無い踏切が実際より大幅に増える",
};

/**
 * Where the gear stands, from a track's centreline across the road: the 遮断機 and 警報機 posts at
 * the road's edge, and the arm's tip. Also how far the stop line (停止線) is before the arm.
 */
export const CROSSING_LAYOUT: Assumption<{
  barrierFromTrack: number;
  stopBeforeBarrier: number;
  trackSpacing: number;
  trackBeyondRoad: number;
}> = {
  value: { barrierFromTrack: 3, stopBeforeBarrier: 1, trackSpacing: 4, trackBeyondRoad: 6 },
  verified: false,
  reason:
    "仮定。遮断桿は外側の線路の中心から約 3 m（車両の半幅約 1.5 m と建築限界の余裕、写真で見る踏切の遮断桿とレールの間の 2 m 前後）、停止線はその 1 m 手前（法第33条第1項の「踏切の直前」、停止線を描く所の例から）。tracks=2 の 1 本の線は線路中心間隔 4 m の 2 本に分ける。線路は道路の端から 6 m 先（フェンスまで）を描く",
};

/** The gear's size: the posts, the 踏切警標 (X), the lamps and the arm. */
export const CROSSING_GEAR: Assumption<{
  postHeight: number;
  crossbuckHeight: number;
  crossbuckArm: number;
  lampHeight: number;
  lampSpacing: number;
  armHeight: number;
  armMaxLength: number;
}> = {
  value: {
    postHeight: 3.6,
    crossbuckHeight: 3.2,
    crossbuckArm: 1.2,
    lampHeight: 2.4,
    lampSpacing: 0.6,
    armHeight: 0.9,
    armMaxLength: 8,
  },
  verified: false,
  reason:
    "仮定。写真で見る第1種踏切の警報機の柱（高さ約 3.5 m）・踏切警標（黄と黒の X、腕の長さ約 1.2 m）・赤色の閃光灯 2 灯（左右に約 0.6 m）・遮断桿（地上約 0.9 m、長いもので 8 m 前後）。寸法の規格（JIS E 3701 など）は見ていない",
};

/** The alarm's sound (警報音、カンカン): its pitch and how often it strikes. */
export const CROSSING_BELL: Assumption<{ hz: number; perSecond: number; decayS: number }> = {
  value: { hz: 750, perSecond: 2, decayS: 0.35 },
  verified: false,
  reason:
    "仮定。電子式の踏切警報音の「カン、カン」を 750 Hz 前後の打音が毎秒 2 回と聞こえる程度に合成した。警報音発生器の周波数・打数の規格は見ていない",
};
