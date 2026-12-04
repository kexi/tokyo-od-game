import type { Assumption } from "../expressway/assumptions";

/**
 * Values the street life (people pushing strollers now; pavement cyclists and cyclists on the
 * carriageway later) needs that no statute or count fixes, kept apart from src/law in the form of
 * src/expressway/assumptions.ts: every entry says `verified: false` and why it is what it is
 * (tests/strollers.test.ts checks). When a real figure is found, change the value, cite it, and say so
 * in knowledge/bicycles-and-strollers.md. The design is .qa/realism-design/bicycles-strollers.md §3.9,
 * §3.10 and §4.
 */

/** Share of the people spawned on a street who push a stroller, before the place, the hour and the rain. */
export const STROLLER_BASE_SHARE: Assumption<number> = {
  value: 0.015,
  verified: false,
  reason:
    "未確認。路上の割合を数えたデータは無い。国交省の協議会のとりまとめ（平成26年）の「大都市ターミナル駅…全乗降客に対する割合はおよそ 1〜2％前後…と推測」の中ほど。区部の 0〜2 歳は日本人人口の 1.93 %（住民基本台帳 令和8年1月）。どちらも路上の割合ではない",
};

/** The most the share may reach, whatever the place, the hour and the park. */
export const STROLLER_MAX_SHARE: Assumption<number> = {
  value: 0.04,
  verified: false,
  reason: "未確認。住宅地の公園の昼（0.015 × 2 × 2 = 0.06）でも駅の推測の 2 倍ほどに抑える上限",
};

/** The place's factor at a town with no residents against its daytime crowd (an office district). */
export const STROLLER_PLACE_LOW: Assumption<number> = {
  value: 0.5,
  verified: false,
  reason:
    "未確認。住宅地を常住の密度 ÷ max(常住, 昼間) で代用した（町丁ごとの住宅地・公園の多角形は持っていない）。丸の内一丁目（常住 26、昼間 201,218 / km²）で 0.5、常住だけの町丁で 2",
};

/** What the place's factor adds at a town whose residents are all its daytime crowd. */
export const STROLLER_PLACE_SPAN: Assumption<number> = {
  value: 1.5,
  verified: false,
  reason: "未確認。STROLLER_PLACE_LOW と組で、場所の係数を 0.5〜2 にする。高円寺南二丁目で約 1.8",
};

/** The place's factor is multiplied by this for people wandering off the streets (a plaza or a park). */
export const STROLLER_OFF_STREET: Assumption<number> = {
  value: 2,
  verified: false,
  reason:
    "未確認。公園の多角形のデータが無いので、道に付かずに歩く人（広場・公園、Pedestrian.walk が null）を公園の人とみなし、その分だけ多くした",
};

/** The hour's factor by clock hour (JST, 0–23): 1 in 9–16時, 0 from 21時 to 6時. */
export const STROLLER_BY_HOUR: Assumption<readonly number[]> = {
  value: [0, 0, 0, 0, 0, 0, 0, 0.6, 0.6, 1, 1, 1, 1, 1, 1, 1, 1, 0.6, 0.6, 0.3, 0.1, 0, 0, 0],
  verified: false,
  reason:
    "未確認。時刻別のデータは無い。9〜16 時を 1、7〜8 時と 17〜18 時を 0.6、19 時 0.3、20 時 0.1、21〜6 時 0 と置いた（昼の散歩と通園の送り迎え、夜は出歩かないという想定）",
};

/** The share is multiplied by this in the rain. */
export const STROLLER_RAIN: Assumption<number> = {
  value: 0.3,
  verified: false,
  reason: "未確認。雨の日のデータは無い。歩行者全体（crowdVolume.ts の 0.7）より強く減らした",
};

/** People pushing a stroller at once, per crowdScale (rounded, at least 1): 1 / 2 / 3. */
export const STROLLER_MAX_PER_SCALE: Assumption<number> = {
  value: 2,
  verified: false,
  reason:
    "未確認。画面に同時にいる人数の上限。描画の増分（1 台 14 プリミティブ）を抑え、歩行者の人数の内に収める。画質 少ない / 普通 / 多い（crowdScale 0.5 / 1 / 1.4）で 1 / 2 / 3",
};

/** Walking pace (m/s) of someone pushing a stroller: this plus (id % 3) × STROLLER_PACE_STEP. */
export const STROLLER_PACE: Assumption<number> = {
  value: 1.0,
  verified: false,
  reason: "未確認。ほかの歩行者（1.10〜1.58 m/s）より少し遅くした。押して歩く速さの実測は見つけていない",
};

/** Step between the three paces of people pushing a stroller (1.00 / 1.08 / 1.16 m/s). */
export const STROLLER_PACE_STEP: Assumption<number> = {
  value: 0.08,
  verified: false,
  reason: "未確認。STROLLER_PACE と組で 1.00〜1.16 m/s にする",
};

/** Mass (kg) the stroller and the child add to the person pushing it, for the blows (massContacts). */
export const STROLLER_KG: Assumption<number> = {
  value: 15,
  verified: false,
  reason:
    "未確認。A 形のベビーカー 5〜7 kg と 1 歳前後の子ども 8〜10 kg の和のおよそ。製品の仕様を引いてはいない",
};

/** Dodge speed (m/s) of someone pushing a stroller (others hop aside at 4.5). */
export const STROLLER_DODGE_SPEED: Assumption<number> = {
  value: 2.5,
  verified: false,
  reason: "未確認。ベビーカーを押したままでは跳びのけない。早歩きより少し速い程度にした",
};

/** Turn rate (rad/s) of someone pushing a stroller when they dodge (others turn at once). */
export const STROLLER_DODGE_TURN: Assumption<number> = {
  value: 6,
  verified: false,
  reason: "未確認。ベビーカーが一瞬で 90° 回って見えないように、歩きの向き直し（6 rad/s）と同じにした",
};

/** Seconds to bring a stroller left standing back into the hands after getting up. */
export const STROLLER_REGRIP_S: Assumption<number> = {
  value: 0.6,
  verified: false,
  reason: "未確認。見た目の値。起き上がってから手元へ戻すまで",
};

/** The strollers' assumptions (PR S1, design §3.9 and §3.10). */
export const STROLLER_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  STROLLER_BASE_SHARE,
  STROLLER_MAX_SHARE,
  STROLLER_PLACE_LOW,
  STROLLER_PLACE_SPAN,
  STROLLER_OFF_STREET,
  STROLLER_BY_HOUR,
  STROLLER_RAIN,
  STROLLER_MAX_PER_SCALE,
  STROLLER_PACE,
  STROLLER_PACE_STEP,
  STROLLER_KG,
  STROLLER_DODGE_SPEED,
  STROLLER_DODGE_TURN,
  STROLLER_REGRIP_S,
};

/**
 * Every street-life assumption by group, for the test that they all say they are unverified. Each PR of
 * the design adds its own group here (the cyclists' counts, the pavement cyclists, ...) and leaves the
 * others as they are.
 */
export const STREET_LIFE_ASSUMPTIONS: Readonly<
  Record<string, Readonly<Record<string, Assumption<unknown>>>>
> = {
  strollers: STROLLER_ASSUMPTIONS,
};
