import type { Assumption } from "../expressway/assumptions";

/**
 * Values the far traffic's lights (farLights.ts) need that no survey or statute gives, kept apart in
 * the form of src/expressway/assumptions.ts: every entry says `verified: false` and why it is what
 * it is (tests/farLights.test.ts checks). The hour's share of the traffic is not here: it is the
 * census's (trafficVolumeTable.ts).
 */

/** What a lane carries: the flow in its busiest hour and the speeds between which it runs. */
export type LaneFlow = {
  /** Vehicles per hour and lane in the busiest hour. */
  peakPerHour: number;
  /** Mean speed with the road to itself, stops at signals included (km/h). */
  freeKmh: number;
  /** Mean speed in the busiest hour (km/h). */
  peakKmh: number;
};

export const STREET_FLOW: Assumption<LaneFlow> = {
  value: { peakPerHour: 700, freeKmh: 38, peakKmh: 20 },
  verified: false,
  reason:
    "仮定。信号のある幹線の 1 車線の交通量と、信号待ちを含む旅行速度の目安として置いた。センサスの箇所別の値から車線あたりに直す集計はしていない。時刻の形だけがセンサス（trafficVolumeTable.ts）",
};

export const EXPRESSWAY_FLOW: Assumption<LaneFlow> = {
  value: { peakPerHour: 1500, freeKmh: 62, peakKmh: 36 },
  verified: false,
  reason:
    "仮定。都市高速の 1 車線の交通量と、混む時間の平均速度の目安として置いた。時刻の形は一般道の表（23 区の 76 区間）をそのまま当てる。都市高速の時間帯別の表はこのリポジトリに無い",
};

/** How steeply the speed falls from `freeKmh` to `peakKmh` as the hour's share of the peak rises. */
export const SLOWING_POWER: Assumption<number> = {
  value: 2,
  verified: false,
  reason:
    "仮定。速度は交通量が少ないうちはほぼ落ちず、ピークに近づくと落ちるという形だけを二乗で置いた。渋滞の実測は使っていない",
};

/** Distance between two places for a car on one lane (m): the closest the lights ever stand on average. */
export const SLOT_M: Assumption<number> = {
  value: 24,
  verified: false,
  reason:
    "仮定。上の 2 つの流れのピークの密度（一般道 35 台/km、都市高速 42 台/km）がちょうど入る間隔（42 台/km）。渋滞で車間がこれより詰まるところまでは描かない",
};

/** The lamps' height over the road (m): between a car's headlamps and a lorry's. */
export const LAMP_HEIGHT: Assumption<number> = {
  value: 0.8,
  verified: false,
  reason: "仮定。乗用車の前照灯 0.6〜0.8 m とトラックの 0.8〜1.0 m の間。遠くでは差が見えない",
};

/** Height of a street's deck over the ground per OSM layer (m), where the data has no height. */
export const LAYER_HEIGHT: Assumption<number> = {
  value: 6,
  verified: false,
  reason:
    "仮定。建築限界 4.5 m（道路構造令 第12条）に桁の厚さを足した高さ。OSM の layer は重なりの順で、高さではない",
};

/** Width of a lane (m), to set the lanes side by side. */
export const LANE_M: Assumption<number> = {
  value: 3.25,
  verified: false,
  reason: "仮定。道路構造令 第5条の 3.25 m を全部の一般道に当てた。遠くでは 1 画素に満たない差",
};

/** The glare disc round a car's lamps (m, radius): the pair of lamps and their glow as one light. */
export const GLARE_RADIUS: Assumption<{ head: number; tail: number }> = {
  value: { head: 1.1, tail: 0.8 },
  verified: false,
  reason:
    "仮定。左右の灯火（間隔 1.2〜1.5 m）とそのにじみを 1 つの円で描く大きさ。500 m より先では左右が分かれて見えないので 2 灯に分けない",
};

/** Radiance at the middle of the lights, seen head on (the frame's linear HDR; a lit signal is 1.0–1.8). */
export const LAMP_RADIANCE: Assumption<{ head: number; tail: number }> = {
  value: { head: 9, tail: 4 },
  verified: false,
  reason:
    "仮定。ゲームの車の灯火（前照灯 1.8〜2.8、尾灯 0.9）より明るい。前照灯の光度は本物では拡散面の数千倍で、遠くで 1 画素より小さくなった分を薄めてもブルームのしきい値 0.55 を 1〜2 km 先で超える値を画面で選んだ",
};

/** Where the lights come in (m from the player): none nearer than `from`, all beyond `to`. */
export const NEAR_FADE: Assumption<{ from: number; to: number }> = {
  value: { from: 600, to: 850 },
  verified: false,
  reason:
    "交通 AI の車は 350 m 以内に湧き、450 m を超えて見えなくなると消え、見えていても 600 m で消える（traffic-ai.ts SPAWN_RADIUS・DESPAWN_RADIUS・FAR）ので、その外から。250 m かけて強めるのは仮定で、34 台までの近景と実際の密度の遠景の境目を目立たせないため",
};

/** How a light smaller than the picture's pixels is drawn. */
export const POINT: Assumption<{ minPx: number; leastDim: number }> = {
  value: { minPx: 1.3, leastDim: 0.1 },
  verified: false,
  reason:
    "仮定。半径 1.3 px（直径 2.6 px）より小さくは描かない。それより小さいと、流れる点が画素の格子をまたぐたびに明滅する。薄め方は面積の比（2 乗）ではなく半径の比で、0.1 を下限にする。面積の比だと 2 km 先で 1/30 になり、暗い所で光る点が見える目の感じより暗い",
};

/** How far the lights are drawn (m from the player), by 画質 › 遠くの車の光. */
export const REACH_M: Assumption<{ full: number; simple: number }> = {
  value: { full: 8000, simple: 3500 },
  verified: false,
  reason:
    "仮定。晴れの夜の視程 20〜25 km なら 8 km 先の光は 3 割が届くが、高さ 50 m の目から 8 km 先の街は地平の 3 画素ほどに重なり、足しても帯が太らない。簡易は近くの街並み（中の描画距離 2.8 km）の少し先まで",
};

/** Over which darkness (streetLights.ts darkness(): 夜の度合い、雨で +0.12) the lights come up. */
export const DARK_BAND: Assumption<{ from: number; full: number }> = {
  value: { from: 0.13, full: 0.35 },
  verified: false,
  reason:
    "仮定。街灯の点灯（0.2〜0.32）と自車の前照灯（0.25）をまたぐ帯。始まりを雨の +0.12 より上にして、雨の昼には描かない（昼の明るさでは見えないのに、道路の読み込みと描画だけが走る）",
};

/** A car's own place in its slot: at most this share of a slot on, so two seldom stand in one another. */
export const JITTER: Assumption<number> = {
  value: 0.7,
  verified: false,
  reason: "仮定。等間隔に見えない程度にばらす量。1 にすると前の車と重なる組が出る",
};

/** How the cars' lamps differ: the white's two ends (halogen, LED) and the spread of brightness. */
export const LAMP_LOOK: Assumption<{
  warm: [number, number, number];
  cool: [number, number, number];
  red: [number, number, number];
  dimmest: number;
  brightest: number;
}> = {
  value: {
    warm: [1, 0.84, 0.62],
    cool: [0.84, 0.92, 1],
    red: [1, 0.045, 0.02],
    dimmest: 0.6,
    brightest: 1.4,
  },
  verified: false,
  reason:
    "仮定。ハロゲンと LED の白の間に均等に散らし、明るさも車ごとに ±40 % 散らす。色度の規格値からは計算していない",
};

/** Pulled towards the eye this share of the distance, at least `leastM`: clear of the road under them. */
export const PULL: Assumption<{ share: number; leastM: number }> = {
  value: { share: 0.012, leastM: 4 },
  verified: false,
  reason: "仮定。光の四角の下半分が手前の路面に隠れない量を画面で選んだ。このぶん手前の物を透けることがある",
};

/** 一般都道府県道 count as 幹線 only from this many lanes one way. */
export const SECONDARY_LANES: Assumption<number> = {
  value: 2,
  verified: false,
  reason: "仮定。片側 1 車線の都道は住宅地の中の道も多く、幹線と呼べるかをデータから決められない",
};
