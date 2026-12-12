import type { Assumption } from "../expressway/assumptions";

/**
 * Values the kerbside (kerbsidePlan.ts: vending machines, rows of parked bicycles, parked cars) needs
 * that no statute fixes, kept apart from src/law/parkingStandards.ts in the form of
 * src/expressway/assumptions.ts: every entry says `verified: false` and why it is what it is
 * (tests/kerbside.test.ts checks). Nobody counted these for the game: knowledge/kerbside.md.
 */

/** Spacing of the places looked at along each side of a street (m). */
export const FRONTAGE_SPACING: Assumption<number> = {
  value: 9,
  verified: false,
  reason:
    "未確認。1 か所に置く列の長さは、直角の自転車・自販機・車で最大 4.6 m（隣の列との間に 4 m 以上空く）、斜めの自転車 7 台で 7.1 m（1.9 m 空く）。人が出入りする幅が残る。東京の住宅の間口 6〜12 m の中ほどでもある",
};

/** What stands in front of a building, by what it is (地区ルール表's 窓の使い方 and 店舗帯). */
export type Frontage = "shop" | "flats" | "house" | "office" | "works";
export type FrontageKind = "vending" | "bikes" | "car";

/** Chance at each place that each kind is tried there. The rest stays empty. */
export const FRONTAGE_SHARE: Assumption<Record<Frontage, Record<FrontageKind, number>>> = {
  value: {
    shop: { vending: 0.16, bikes: 0.34, car: 0 },
    flats: { vending: 0.08, bikes: 0.36, car: 0.2 },
    house: { vending: 0.03, bikes: 0.08, car: 0.6 },
    office: { vending: 0.09, bikes: 0.1, car: 0.08 },
    works: { vending: 0.08, bikes: 0.06, car: 0.5 },
  },
  verified: false,
  reason:
    "仮定。店の前は自転車と自販機、集合住宅の前は自転車、戸建ての前は車、という東京の街並みの見た目から置いた。数えた調査は無い（清涼飲料の自販機の全国の台数の統計はあるが、道ごとの密度は無い）。置ける空きが無ければ何も置かないので、出る割合はこれより小さい",
};

/** Before houses and flats the share of vending machines is multiplied by this beside a junction (the 角 of a housing street). */
export const CORNER_VENDING: Assumption<{ withinM: number; factor: number }> = {
  value: { withinM: 14, factor: 3 },
  verified: false,
  reason: "仮定。住宅街の自販機は人通りの集まる角の家や商店の脇に多い、という見た目から",
};

/** …and by this on an arterial of a district undergrounded as a whole (polesAssumptions POLE_FREE_DISTRICTS). */
export const TIDY_DISTRICT_FACTOR: Assumption<number> = {
  value: 0.25,
  verified: false,
  reason:
    "仮定。面的に無電柱化された地区（丸の内・汐留・臨海副都心など）は景観の取り決めがあり、路面に出た自販機や自転車が少ない、という見た目から",
};

/** A building counts as flats (集合住宅) from this height (m) where its windows are homes'. */
export const FLATS_FROM: Assumption<number> = {
  value: 9,
  verified: false,
  reason:
    "仮定。外壁の属性には住宅と共同住宅の区別が残らない（どちらも窓の使い方は home）ので、3 階建ての高さ 9 m で分けた。2 階建てのアパートは戸建てとして扱われる",
};

/** Machines in a row: the chances of 1, 2, 3 and 4. */
export const VENDING_ROW: Assumption<readonly number[]> = {
  value: [0.3, 0.4, 0.2, 0.1],
  verified: false,
  reason: "仮定。1〜2 台がふつうで、駐車場の脇や店の横に 3〜4 台並ぶ、という見た目から",
};

/** Bicycles in a row (least, most), the pitch between them and how far each leans off the row's angle (rad). */
export const BIKE_ROW: Assumption<{ min: number; max: number; pitch: number; stray: number }> = {
  value: { min: 3, max: 7, pitch: 0.63, stray: 0.035 },
  verified: false,
  reason:
    "仮定。普通自転車の幅の上限 0.6 m（施行規則第9条の2の2）より少し広い間隔。向きの乱れ ±2° は、隣のハンドル（幅 0.56 m）に食い込まない範囲の見た目",
};

/** Room kept to the wall behind things, and between their front and the road's edge (m). */
export const FRONTAGE_GAP: Assumption<{ wall: number; road: number }> = {
  value: { wall: 0.1, road: 0.1 },
  verified: false,
  reason:
    "仮定。自販機の背の放熱と、建物の形（PLATEAU LOD1）の輪郭の誤差の余り。前面を路端より内へ出さないのは、道路の上に物を置くのに占用の許可が要るため（道路法 第32条。条文は今回読んでいない）",
};

/** A wall further than this behind the road's edge (m) has its things in its plot, out of the street. */
export const FRONTAGE_REACH: Assumption<number> = {
  value: 7,
  verified: false,
  reason: "仮定。普通車 1 台を直角に入れて余る奥行き。これより奥の壁は庭や駐車場の向こうにある",
};

/**
 * People on foot keep this clear of their walking line (m): the line's own spread (SidewalkNetwork
 * ±0.3), a body's half width and a little. `beside`: how far outside the road's edge they may walk where no
 * pavement is mapped (its besideCarriageway tries 1.6, 1.0 and 0.6).
 */
export const WALKING_BAND: Assumption<{ half: number; beside: number }> = {
  value: { half: 0.65, beside: 1.6 },
  verified: false,
  reason:
    "歩行者の線の散らばり ±0.3 m（sidewalks.ts lateralFor）+ 体の半幅 0.25 m + 余り 0.1 m。1.6 m は同じファイルの besideCarriageway の最も外の線（tests/kerbside.test.ts が SidewalkNetwork の線と突き合わせる）",
};

/** A pavement keeps at least this much (m) between its kerb and what stands on it. */
export const PAVEMENT_CLEAR: Assumption<number> = {
  value: 2,
  verified: false,
  reason:
    "仮定。道路構造令 第11条第3項の歩道の幅員（その他の道路 2 m 以上）を、自転車を壁際に置いたときに残す幅に当てた。条文は歩道を造る幅で、自転車を置いてよい幅ではない",
};

/**
 * Cars parked on the carriageway: tried every `spacing` m; the chance where parking is signed as
 * allowed, and elsewhere; `edge`: their left side from the road's edge or the kerb (m).
 */
export const KERB_CAR: Assumption<{ spacing: number; allowed: number; elsewhere: number; edge: number }> = {
  value: { spacing: 8, allowed: 0.5, elsewhere: 0.2, edge: 0.05 },
  verified: false,
  reason:
    "仮定。車の左側は道の端から 5 cm（第47条の左側端に沿う置き方）。駐車可・時間制限駐車区間（JARTIC 70・71・72・116）は半分、ほかの置ける所は 5 台に 1 台",
};

/** JARTIC codes of sections where parking is signed as allowed (70・71・116 駐車可, 72 時間制限駐車区間). */
export const PARKING_ALLOWED_CODES: Assumption<readonly number[]> = {
  value: [70, 71, 72, 116],
  verified: false,
  reason:
    "regulations.ts が駐車可・時間制限駐車区間の標識を立てるのと同じ 4 つのコード。対象車両が路線バスなどに限られる区間も混じる（knowledge/traffic-regulations.md）",
};

/**
 * A car at the kerb stays this clear (m) of the widest vehicle driving the middle of the nearest lane,
 * whose half width is `halfWidth` (a bus or a 大型トラック: 2.5 m, 保安基準 第2条).
 */
export const LANE_CLEAR: Assumption<{ halfWidth: number; gap: number }> = {
  value: { halfWidth: 1.25, gap: 0.1 },
  verified: false,
  reason:
    "交通の車と自動運転は車線の中心を走る（laneCentreOffset）。車幅の上限 2.5 m の半分に、余り 0.1 m を足した。幅員 9 m の対面の道（車線の中心 1.625 m）で軽自動車がちょうど入る値で、これより広げると路肩に置ける道がほぼ無くなる。普通車どうしなら 0.43 m 空く。交通 AI はこの車を見ないので、道がまっすぐな所だけに置く（KERB_STRAIGHT）",
};

/** From a junction's side edge, kerb cars keep this (m), more than 第44条's 5 m. */
export const KERB_CAR_CORNER: Assumption<number> = {
  value: 30,
  verified: false,
  reason:
    "自動運転は左折の 30 m 手前から道の左端へ寄る（drivePath.ts）ので、その区間に置くと前をふさぐ。法令の 5 m もこの内に入る。値は drivePath.ts の寄り始めに合わせた仮定",
};

/** Along a street, kerb cars keep this (m) from a bus stop's post, more than 第44条's 10 m. */
export const KERB_CAR_BUS_STOP: Assumption<number> = {
  value: 35,
  verified: false,
  reason:
    "都営バスは停留所の 35 m 手前から左端へ寄り始め、出た後に車線へ戻る（src/transit/busStop.ts）。バスの左側面が軽自動車の右側面より外へ 0.3 m 出るので、その区間を前後とも空ける",
};

/** A kerb car stands only where the street turns less than this (rad) over its length and 8 m either way. */
export const KERB_STRAIGHT: Assumption<number> = {
  value: 0.12,
  verified: false,
  reason: "仮定。曲がりでは長い車の内側が車線からはみ出すので、約 7° 未満のほぼまっすぐな所だけに置く",
};

/** A kerb car or a frontage car stands at least this far (m) from a 路上駐車 with a body (traffic-ai.ts). */
export const PARKED_APART: Assumption<number> = {
  value: 6,
  verified: false,
  reason: "仮定。車の長さ 4.3 m と前後の間 1.7 m。物理つきの 16 台に重ねないため",
};

export const KERBSIDE_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  FRONTAGE_SPACING,
  FRONTAGE_SHARE,
  CORNER_VENDING,
  TIDY_DISTRICT_FACTOR,
  FLATS_FROM,
  VENDING_ROW,
  BIKE_ROW,
  FRONTAGE_GAP,
  FRONTAGE_REACH,
  WALKING_BAND,
  PAVEMENT_CLEAR,
  KERB_CAR,
  PARKING_ALLOWED_CODES,
  LANE_CLEAR,
  KERB_CAR_CORNER,
  KERB_CAR_BUS_STOP,
  KERB_STRAIGHT,
  PARKED_APART,
};
