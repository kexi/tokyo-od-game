import type { Assumption } from "../expressway/assumptions";

/**
 * Values the street life (people pushing strollers and pavement cyclists now; cyclists on the
 * carriageway later) needs that no statute or count fixes, kept apart from src/law in the form of
 * src/expressway/assumptions.ts: every entry says `verified: false` and why it is what it is
 * (tests/strollers.test.ts, tests/bicycleVolume.test.ts, tests/bicycleModel.test.ts and tests/pavementCyclists.test.ts check). When a real figure is found, change the value, cite it, and say so
 * in knowledge/bicycles-and-strollers.md (the bicycles' counts: knowledge/bicycle-volume.md). The design is .qa/realism-design/bicycles-strollers.md §3.9,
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
 * Roadway bicycles kept on the road per AI car of the cap (QUALITY.maxAiCars) at the bicycles' busiest
 * hour (8時台).
 */
export const BICYCLES_PER_CAR: Assumption<number> = {
  value: 0.08,
  verified: false,
  reason:
    "仮定。警視庁の交通量統計表（令和6年11月、23 区の 91 交差点）で 8 時台の車道の自転車 ÷ 四輪は交通量で 3.4 %（交差点ごとの p90 は 12 時間で 5.5 %、主要断面 11 本は 7.0 %）。画面にいる台数（密度）は交通量 ×（車の速さ ÷ 自転車の速さ）で、車 20〜30 km/h（仮定）・自転車 14.6 km/h（高松の実測）から 1.3〜2 倍。4〜7 % の上の方を取り、丸めて 8 %",
};

/** The share of the bicycles left out in the rain. */
export const BICYCLE_RAIN_SHARE: Assumption<number> = {
  value: 0.65,
  verified: false,
  reason:
    "仮定。降水の有無の効果係数 0.62〜0.77（土木計画学研究・論文集 Vol.27）の中ほど。数えたのは盛岡市の駐輪場の出庫台数で、東京の路上の自転車ではない",
};

/**
 * The bicycles' hourly shape from 0時台 to 6時台 (busiest hour = 1), where the count (7:00–19:00) says
 * nothing. 19–23時台 go in a straight line from the counted 18時台 to the 0時台 value here.
 */
export const NIGHT_BICYCLE_SHAPE: Assumption<readonly number[]> = {
  value: [0.1, 0.05, 0.05, 0.05, 0.05, 0.1, 0.3],
  verified: false,
  reason:
    "仮定。夜（19〜6 時）の自転車を数えたデータは見つからなかった（PT 調査の時間帯別も無い）。18 時台の値から 24 時の 0.10 へ直線、1〜4 時 0.05、5 時 0.10、6 時 0.30 と置いた。車の時間帯係数（3 時台 0.26）を使わないのは、深夜の車はトラックとタクシーで、自転車の形の代わりにならないため",
};

/** The chance that a person drawn on a 普通自転車歩道通行可 (JARTIC 81) pavement rides a bicycle, at the busiest hour. */
export const PAVEMENT_BICYCLE_SHARE: Assumption<number> = {
  value: 0.2,
  verified: false,
  reason:
    "仮定。歩道の自転車 ÷ 四輪 は交通量で 6.9 %（警視庁の交通量統計表）で、密度に直すと車の 2 割ほどになるが、歩行者に対する比のデータは無い",
};

/** The most pavement bicycles at once per crowdScale (round(3 × crowdScale) = 2 / 3 / 4). */
export const PAVEMENT_BICYCLES_PER_CROWD_SCALE: Assumption<number> = {
  value: 3,
  verified: false,
  reason: "仮定。歩行者の人数の内で、描画の増分（1 台 約 20 プリミティブ）を画質の「多い」で 4 台に抑える値",
};

/** The bicycles' counts (PR V1, design §3.10 and §4; tests/bicycleVolume.test.ts checks). */
export const BICYCLE_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  BICYCLES_PER_CAR,
  BICYCLE_RAIN_SHARE,
  NIGHT_BICYCLE_SHAPE,
  PAVEMENT_BICYCLE_SHARE,
  PAVEMENT_BICYCLES_PER_CROWD_SCALE,
};

/** How far the bike leans left (rad) while its rider has the left foot on the ground. */
export const BICYCLE_FOOT_DOWN_LEAN: Assumption<number> = {
  value: 0.06,
  verified: false,
  reason: "仮定。設計書 §3.4 の値（止まって足を着いた自転車が少し傾く見た目）。傾きを測ったデータは無い",
};

/** How far the rider slides forward off the saddle to put a foot down (m). */
export const BICYCLE_FOOT_DOWN_SLIDE: Assumption<number> = {
  value: 0.12,
  verified: false,
  reason:
    "仮定。サドルに座ったままでは左の足裏が路面から 3〜6 cm 浮き（bicycle.py のサドルは下死点で膝が曲がる高さ）、届かせるには車体を 20〜35° 傾ける必要がある。サドルの前へ降りて立つ姿にした量で、測っていない",
};

/** How far ahead of the hip the left sole lands with the foot down (m). */
export const BICYCLE_FOOT_DOWN_AHEAD: Assumption<number> = {
  value: 0.05,
  verified: false,
  reason:
    "仮定。脚をほぼ真下に下ろす姿。多視点レビュー（street-life.json の city-foot-down）で見た目を詰める値",
};

/** Share of the leg's full reach the rider stands on with the foot down. */
export const BICYCLE_FOOT_DOWN_REACH: Assumption<number> = {
  value: 0.99,
  verified: false,
  reason:
    "仮定。膝を伸ばし切らず少しだけ曲げる。人がどこまで下がるか（ママチャリ 4 cm・クロスバイク 7 cm）はこの値で決まる",
};

/** Seconds the rider takes to lower the left foot to the ground (and to lift it riding off). */
export const BICYCLE_FOOT_DOWN_S: Assumption<number> = {
  value: 0.4,
  verified: false,
  reason: "仮定。足を下ろす動きが 1 フレームで跳ばない程度の長さ。測っていない",
};

/** How fast the stopping rider turns the crank level before putting a foot down (rad/s). */
export const BICYCLE_CRANK_PARK_RATE: Assumption<number> = {
  value: 3,
  verified: false,
  reason:
    "仮定。クランクを水平にしてから足を着く（縦のままだと左ペダルが下ろした左脚の線に重なる）。最も遠い 90° でも約 0.5 s で水平になる速さ。逆回しの速さは測っていない",
};

/** The bicycle model's pose numbers (PR M1, design §3.4; tests/bicycleModel.test.ts checks). */
export const BICYCLE_MODEL_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  BICYCLE_FOOT_DOWN_LEAN,
  BICYCLE_FOOT_DOWN_SLIDE,
  BICYCLE_FOOT_DOWN_AHEAD,
  BICYCLE_FOOT_DOWN_REACH,
  BICYCLE_FOOT_DOWN_S,
  BICYCLE_CRANK_PARK_RATE,
};

/**
 * Riding speed (m/s) of a pavement cyclist: 徐行 (第63条の4第2項). The statute gives 徐行 no number
 * (第2条第1項第20号「直ちに停止することができるような速度」).
 */
export const PAVEMENT_BICYCLE_SPEED: Assumption<number> = {
  value: 2.1,
  verified: false,
  reason:
    "仮定。法令に徐行の数値は無い。二次資料（埼玉県のページが引く警察庁の平成19年の報告書。原本は未確認）の「自転車が安定的に走行できる最も遅い速度の平均として時速約7.5km」を取った。亀戸の実測では自歩道の軽快車は平均 11.6 km/h で、現実の自転車はもっと速いが、ゲームは条文の側に置く",
};

/** How far (m) a pavement cyclist rides nearer the carriageway than the walkers' line. */
export const PAVEMENT_BICYCLE_KERBWARD: Assumption<number> = {
  value: 0.45,
  verified: false,
  reason:
    "仮定。第63条の4第2項「当該歩道の中央から車道寄りの部分」の近似。歩道の帯の幅を持っていないので、歩行者の線（帯の中ほど、または車道の外 0.6〜1.6 m）から一律に車道へ寄せた",
};

/** The pavement cyclist's line keeps at least this far (m) outside the carriageway's half width. */
export const PAVEMENT_BICYCLE_KERB_MARGIN: Assumption<number> = {
  value: 0.5,
  verified: false,
  reason:
    "仮定。車道寄りに寄っても縁石の上を走らない余り。歩行者が車道に出たかの判定（isRoadway、車道の半幅 − 0.4 m）より 0.9 m 外",
};

/** A pavement cyclist slows for someone on foot within this far ahead (m) and PAVEMENT_BICYCLE_LOOK_SIDE across. */
export const PAVEMENT_BICYCLE_LOOK_AHEAD: Assumption<number> = {
  value: 3,
  verified: false,
  reason:
    "仮定。第63条の4第2項の「歩行者の通行を妨げることとなるとき」の範囲を、自転車の前方 3 m・横 0.9 m の箱で近似した（設計書 §3.8）",
};

/** How far (m) to either side of a pavement cyclist's way someone on foot counts as in the way. */
export const PAVEMENT_BICYCLE_LOOK_SIDE: Assumption<number> = {
  value: 0.9,
  verified: false,
  reason: "仮定。自転車の半幅 0.3 m と人の半幅 0.3 m に、すれ違いの余り 0.3 m を足した",
};

/**
 * Speed (m/s) a pavement cyclist slows to for someone on foot within the look-ahead who is not
 * walking the same way (coming toward them, standing); behind someone walking the same way they keep
 * to that person's pace instead (Pedestrians.yieldPace).
 */
export const PAVEMENT_BICYCLE_SLOW: Assumption<number> = {
  value: 1.0,
  verified: false,
  reason:
    "仮定。向かってくる人・立っている人の前で、止まるまでの間の速さ。歩行者（1.10〜1.58 m/s）より少し遅い。同じ向きに歩く人の後ろではその人の速さに合わせる（1 m/s に落とすと離されてまた 2.1 m/s で追い付く揺れが約 3 秒ごとに出た。Fable のレビュー）",
};

/** A pavement cyclist stops for someone on foot within this far ahead (m): 一時停止 (第63条の4第2項). */
export const PAVEMENT_BICYCLE_STOP_AHEAD: Assumption<number> = {
  value: 1.2,
  verified: false,
  reason:
    "仮定。条文は「歩行者の通行を妨げることとなるときは、一時停止しなければならない」で距離を言わない。自転車の前輪（中心から 0.55 m）と人の間に 0.4 m ほど残る距離",
};

/** Seconds a pavement cyclist waits behind someone standing (talking, filming, down) before getting off to push. */
export const PAVEMENT_BICYCLE_WAIT_S: Assumption<number> = {
  value: 8,
  verified: false,
  reason:
    "仮定。押して歩けば歩行者（第2条第3項第2号）で、歩行者どうしは互いを通り抜ける今の歩き方に乗る。信号待ちの列（state が walk の人）では数えないので、信号のたびには降りない",
};

/** Acceleration (m/s²) of a pavement cyclist starting off; slowing is at once (徐行). */
export const PAVEMENT_BICYCLE_ACCEL: Assumption<number> = {
  value: 0.8,
  verified: false,
  reason: "仮定。設計書 §3.4 の車道の自転車の加速と同じ値。測っていない",
};

/** Share of the pavement cyclists on the sport bike (the rest ride the ママチャリ). */
export const PAVEMENT_BICYCLE_SPORT_SHARE: Assumption<number> = {
  value: 0.2,
  verified: false,
  reason: "仮定。設計書 §3.4 の City 80 %・Sport 20 % と同じ。歩道の自転車の車種を数えたデータは無い",
};

/** Frame paints of the pavement bikes (bicycleModel.ts keeps one material per paint and variant for good). */
export const PAVEMENT_BICYCLE_PAINTS: Assumption<readonly number[]> = {
  value: [0xc4c8cc, 0x2b2d31, 0xe9e7e2, 0x7a2b2b],
  verified: false,
  reason:
    "仮定。銀・黒・白・えんじの 4 色。色ごとの材質は解放しない（bicycleModel.ts の painted）ので、2 車種 × 4 色 = 8 つで止まるよう少なくした。色の割合のデータは無い",
};

/** How far (m) to the side of the person pushing it (away from the carriageway) the bike's centre goes. */
export const PAVEMENT_BICYCLE_PUSH_SIDE: Assumption<number> = {
  value: 0.5,
  verified: false,
  reason:
    "仮定。自転車の半幅 0.28 m と人の半幅に余りを足した見た目の値。多視点レビューで詰める。設計書 §3.8 は「自転車は人の右」だが、車道の端を歩く線（半幅 − 0.2 m）で車道が右に来ると箱が車道へ約 1 m 出て自車が触れうる（Fable のレビュー）ので、車道と反対の側に置く",
};

/** The pavement cyclists' numbers (PR P1, design §3.8; tests/pavementCyclists.test.ts checks). */
export const PAVEMENT_BICYCLE_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  PAVEMENT_BICYCLE_SPEED,
  PAVEMENT_BICYCLE_KERBWARD,
  PAVEMENT_BICYCLE_KERB_MARGIN,
  PAVEMENT_BICYCLE_LOOK_AHEAD,
  PAVEMENT_BICYCLE_LOOK_SIDE,
  PAVEMENT_BICYCLE_SLOW,
  PAVEMENT_BICYCLE_STOP_AHEAD,
  PAVEMENT_BICYCLE_WAIT_S,
  PAVEMENT_BICYCLE_ACCEL,
  PAVEMENT_BICYCLE_SPORT_SHARE,
  PAVEMENT_BICYCLE_PAINTS,
  PAVEMENT_BICYCLE_PUSH_SIDE,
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
  bicycles: BICYCLE_ASSUMPTIONS,
  bicycleModel: BICYCLE_MODEL_ASSUMPTIONS,
  pavementBicycles: PAVEMENT_BICYCLE_ASSUMPTIONS,
};
