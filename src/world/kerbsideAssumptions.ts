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
/** What stands at a main place (FRONTAGE_SHARE). */
export type MainKind = "vending" | "bikes" | "car";
export type FrontageKind = MainKind | SmallKind;
/**
 * The small things of a place between two of the places above (`minor`), by what the building is: the
 * 鉢植え and 室外機 of a home, its ゴミ集積所, a shop's のぼり and 立て看板, a postbox.
 */
export type SmallKind = "plants" | "aircon" | "garbage" | "nobori" | "board" | "postbox";

/** Chance at each place that each kind is tried there. The rest stays empty. */
export const FRONTAGE_SHARE: Assumption<Record<Frontage, Record<MainKind, number>>> = {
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

/**
 * The chance at each place between two of the places above (a `minor` place, FRONTAGE_SPACING / 2 along) that
 * each small kind is tried there. Where it meets what stands at a main place, the main place keeps it.
 */
export const SMALL_SHARE: Assumption<Record<Frontage, Partial<Record<SmallKind, number>>>> = {
  value: {
    house: { plants: 0.32, aircon: 0.14, garbage: 0.03 },
    flats: { plants: 0.1, aircon: 0.06, garbage: 0.12 },
    shop: { nobori: 0.3, board: 0.14, plants: 0.08, postbox: 0.015 },
    office: { plants: 0.08, board: 0.03, postbox: 0.015 },
    works: { aircon: 0.1, plants: 0.04 },
  },
  verified: false,
  reason:
    "仮定。住宅街の路地は玄関脇の鉢植えと壁際の室外機、集合住宅は前のゴミ集積所、商店街は店先ののぼりと立て看板、という東京の街並みの見た目から置いた（けいさんの表「場所ごとに置いてあるもの」）。数えた調査は無い。郵便ポストは東京 23 区に数千本で、店の前の 1.5 % は角で 4 倍（SMALL_CORNER）にしても多すぎない程度",
};

/** Postboxes stand by corners: their share is multiplied by this within CORNER_VENDING.withinM of a junction. */
export const SMALL_CORNER: Assumption<number> = {
  value: 4,
  verified: false,
  reason: "仮定。郵便ポストは人の集まる角の店先・たばこ屋の前に多い、という見た目から",
};

/** Pots in a row (least, most) and the chance that a pot is a long planter rather than a round one. */
export const PLANT_ROW: Assumption<{ min: number; max: number; planter: number }> = {
  value: { min: 2, max: 7, planter: 0.3 },
  verified: false,
  reason: "仮定。玄関の脇や塀の前に 2〜7 鉢が並ぶ、という見た目から。間は 5 cm",
};

/** のぼり in a row (least, most), their pitch (m) and how far each cloth is turned from facing the street (rad). */
export const NOBORI_ROW: Assumption<{ min: number; max: number; pitch: number; turn: number }> = {
  value: { min: 2, max: 4, pitch: 0.9, turn: 0.95 },
  verified: false,
  reason:
    "仮定。店先に 2〜4 本、竿の間 0.9 m ほどで立てる、という見た目から。布は道を行く人と車から読めるよう、道に向けて約 55° 振る",
};

// ---------- 店先（日よけ・シャッター・商品） ----------

/**
 * What a main place's wall carries where its first storey is a shop: a closed shop's `shutter`, or an `awning`
 * let down. On a shop street (its 車道 at most `streetM` m wide) awnings are `streetFactor` times as likely.
 * Drawn apart from FRONTAGE_SHARE: a vending machine may still stand by either.
 */
export const STOREFRONT_SHARE: Assumption<{
  shutter: number;
  awning: number;
  streetM: number;
  streetFactor: number;
}> = {
  value: { shutter: 0.15, awning: 0.35, streetM: 6, streetFactor: 1.5 },
  verified: false,
  reason:
    "仮定。商店街では店の 3〜5 割に日よけが出ていて、1〜2 割はシャッターが下りている、という見た目から置いた。数えた調査は無い（空き店舗率の統計はあるが、店の前の道ごとの数は無い）。車道 6 m 以下の商店街は個人の店が多く、大通りのビルの 1 階より日よけが多い",
};

/** The chance that a shop with an awning has goods out under it. */
export const GOODS_SHARE: Assumption<number> = {
  value: 0.25,
  verified: false,
  reason:
    "仮定。八百屋・果物屋・雑貨屋など、店先に商品を並べる店は日よけのある店の一部、という見た目から。道路の外にだけ置く（道路の上に商品を置くのは占用の許可の対象にもならない）",
};

/** An awning's or a shutter's width (m): one shop's front. */
export const STORE_WIDTH: Assumption<{ least: number; most: number }> = {
  value: { least: 2.7, most: 3.6 },
  verified: false,
  reason: "仮定。間口 1.5〜2 間（2.7〜3.6 m）の小さな店に合わせた",
};

/** How straight the wall behind an awning or a shutter must be (m off a line), and up to where it must stand (m). */
export const STORE_WALL: Assumption<{ straight: number; up: number }> = {
  value: { straight: 0.04, up: 3.3 },
  verified: false,
  reason:
    "仮定。シャッターの板は壁から 5 cm 出るので、それより大きな段のある壁に付けると壁に隠れる。3.3 m は日よけの巻き取りの箱の上端（3.25 m）で、塀や低い物置の壁には付けない",
};

// ---------- 幹線道路（歩行者用の柵・工事） ----------

/** A road is wide here from this much 車道 (m), or where it is a 国道 or a 都道: it has the fences and the roadworks. */
export const WIDE_ROAD: Assumption<number> = {
  value: 13,
  verified: false,
  reason:
    "仮定。片側 2 車線（3.25 m × 4）の車道。歩道の規則（sidewalkPlan.ts BUSY_CARRIAGEWAY_M）と同じ線引き",
};

/**
 * The 歩行者用の柵 at a junction with a signal or a crosswalk on that approach: panels every `pitch` m along the kerb,
 * from `mouth` m past where people cross its mouth to `reach` m back from the side edge, `inset` m in from the
 * kerb line; of five in a row, `least` at least or none. None within `crosswalk` m of a crosswalk's middle or `busStop` m of a stop's post, nor on a pavement
 * less than `pavement` m wide.
 */
export const FENCE: Assumption<{
  pitch: number;
  mouth: number;
  reach: number;
  inset: number;
  crosswalk: number;
  busStop: number;
  pavement: number;
  least: number;
}> = {
  value: { pitch: 2, mouth: 1.5, reach: 30, inset: 0.25, crosswalk: 5, busStop: 12, pavement: 1.5, least: 2 },
  verified: false,
  reason:
    "設置基準の 3-1(2) は「横断歩道以外の場所での横断防止が特に必要と認められる区間」と言うだけで、距離も間隔も決めていない。横断歩道や信号のある交差点の手前 30 m に並ぶ、という東京の幹線の見た目から置いた。2 m は白いパイプ柵のよくある 1 枚の幅。横断歩道の中心から 5 m は、幅 4 m の半分と切り下げのすり付け（kerb.ts CUT_DOWN_ALONG 4.6 m）の外。12 m は都営バスの長さ 10.5 m に余りを足した、乗り降りする所。木や柱に掛かって 1 枚だけ残る所は、離れ小島に見えるので置かない",
};

/** Roadworks at the kerb of a wide road: one is tried about every this many km of kerb (most tries find no room). */
export const ROADWORKS_EVERY: Assumption<number> = {
  value: 0.5,
  verified: false,
  reason:
    "仮定。23 区の幹線を数 km 走ると 1 か所ほど見る、という印象から。車が置けるのと同じ条件（交差点から 30 m・曲がり・横断歩道・停留所）を満たす左端にだけ置くので、街なかでは 9 割方が落ちる。0.5 km で、神保町・青梅街道・高円寺・浅草の道路網の広い道 37 km に 8 か所（4〜5 km に 1 か所）になった。工事の件数の統計は見ていない",
};

/**
 * How far roadworks keep from a junction's side edge (m): `ahead`, the one the traffic beside them comes to, and
 * `behind`, the one it has left.
 */
export const ROADWORKS_CORNER: Assumption<{ ahead: number; behind: number }> = {
  value: { ahead: 30, behind: 5 },
  verified: false,
  reason:
    "仮定。先の交差点からは、路肩の車と同じ 30 m（KERB_CAR_CORNER。自動運転は左折の 30 m 手前から左端へ寄る）。出てきた側の交差点からは、寄る車がいないので、巻き込みの見通しの 5 m だけにした。幹線に細い道が 40〜60 m おきに付くので、両側 30 m だと神保町・青梅街道・高円寺・浅草の道路網（広い道 37 km）で合わせて 2 か所、この値で 8 か所だった",
};

// ---------- 駅前（駐輪ラック・タクシー乗り場・案内図） ----------

/** 駅前 reaches this far (m) from a station's point (destinations.json): its postboxes are `postbox` times as likely. */
export const STATION_NEAR: Assumption<{ within: number; postbox: number }> = {
  value: { within: 200, postbox: 2 },
  verified: false,
  reason:
    "仮定。駅の点（OSM）はホームの中ほどにあり、長さ 200 m のホームの端までで 100 m、駅前の店の並びがその先 100 m ほど。ポストの 2 倍は、駅前に赤いポストがある、という見た目から",
};

/**
 * Racks of bicycles on the pavements round a station: from `from` to `to` m of its point, a place every `spacing` m
 * along both sides, `share` of them with a rack, on a pavement `pavement` m wide or more. `filled`: how many of a
 * rack's places have a bicycle. `back`: at most this far in from the kerb (m) its back stands.
 */
export const BIKE_RACK: Assumption<{
  from: number;
  to: number;
  spacing: number;
  share: number;
  pavement: number;
  filled: number;
  back: number;
}> = {
  value: { from: 50, to: 250, spacing: 11, share: 0.5, pavement: 3.5, filled: 0.85, back: 4.5 },
  verified: false,
  reason:
    "仮定。駅から歩いて 1〜3 分の歩道に路上の駐輪ラックが並ぶ、という見た目から。幅 3.5 m は、奥行き 1.48 m のラックを置いて指針 2-9 の「その他の道路」の 2 m が残る歩道。指針は歩行者の多い道路では 3.5 m を残すよう求めるが、そうすると 5 m 以上の歩道が要り、駅の周りにほとんど置けないので、使っていない（歩行者の数のデータも無い）。歩行者の線が縁石から 1.2〜1.7 m（sidewalks.ts、0.5 m 刻みで探すため）にあるので、縁石側ではなく歩道の奥（民地側）に置く。広場のように奥行きのある舗装では、縁石から 4.5 m までに置く",
};

/** One タクシーのりば a station: at the kerb of the nearest wide road within `within` m of its point, `inset` m in from the kerb line. */
export const TAXI_STAND: Assumption<{ within: number; inset: number; fence: number }> = {
  value: { within: 80, inset: 0.35, fence: 8 },
  verified: false,
  reason:
    "仮定。駅前広場の中の乗り場は広場のデータが無いので置けず、駅に近い広い道の縁石に 1 本だけ立てる。0.35 m は板（幅 0.46 m）が車道に出ない位置。前後 8 m は、乗り降りする所として歩行者用の柵を空ける長さ",
};

/** 周辺案内図 a station: one, or two with the chance `second`, within `within` m of its point, `apart` m from each other. */
export const MAP_BOARDS: Assumption<{ within: number; second: number; apart: number }> = {
  value: { within: 60, second: 0.5, apart: 25 },
  verified: false,
  reason:
    "仮定。駅の出口のそばに 1〜2 枚、という見た目から。出口の位置のデータが無いので、駅の点に近い歩道に立てる",
};

/** The places along the streets round a station's point looked at for its sign and its boards: every `step` m, the nearest `most`. */
export const STATION_TRIES: Assumption<{ step: number; most: number }> = {
  value: { step: 4, most: 40 },
  verified: false,
  reason:
    "仮定。柱・横断歩道・歩道の途切れでふさがれたら次に近い所を試す。40 か所で、駅の周りの両側の歩道およそ 80 m 分",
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

// ---------- カーブミラー ----------

/**
 * Where a junction has a カーブミラー: the street a driver comes out of (the stem) is at most `stemMax` m
 * wide, the street crossed at most `crossMax`, and no signal controls the junction. The chance by how the
 * stem meets it: under a 一時停止, as the stem of a T, or otherwise.
 */
export const MIRROR_RULE: Assumption<{
  stemMax: number;
  crossMax: number;
  stop: number;
  tee: number;
  other: number;
  perJunction: number;
}> = {
  value: { stemMax: 5.5, crossMax: 13, stop: 0.75, tee: 0.45, other: 0.2, perJunction: 2 },
  verified: false,
  reason:
    "設置の条件は名古屋市の道路反射鏡の設置基準（交差点の形で見通しが悪く「停止線、止まれ」があっても事故が危惧される所。T 字路はその標示が無くてもよい。信号で整理された所（一灯点滅式を除く）には置かない）。幅員 5.5 m は歩道の規則が歩道を置かない道（sidewalkPlan）の上限で、両側に建物が迫り見通しの悪い生活道路。割合は見た目の仮定で、数えた調査は無い",
};

/** A mirror's pole stands this far (m) beyond the crossed street's edge (the first, else the next), and may slide along it by these steps. */
export const MIRROR_SITE: Assumption<{ edges: readonly number[]; slide: readonly number[] }> = {
  value: { edges: [0.35, 0.15], slide: [0, 0.6, -0.6, 1.2, -1.2, 2] },
  verified: false,
  reason:
    "仮定。支柱（φ76.3 mm）は路端の外の路肩・民地境に立つ。幅員の端から 0.35 m は、地理院の幅員と描く路端の差と支柱の半径の余り。家の塀や電柱でふさがれたら路端に沿って最大 2 m ずらし、それでも立たなければ路端から 0.15 m（支柱の外側と路端の間 0.1 m）まで寄せる。T 字路の突き当たりは家の壁が路端まで迫ることが多いため",
};

/**
 * Whom a mirror is aimed for: a driver's eye `eye` m up, waiting at the mouth, and what comes along the
 * crossed street `target` m up. The mirror's face is square to the bisector of the two, so it leans down,
 * `leanMost` degrees at most.
 */
export const MIRROR_AIM: Assumption<{ eye: number; target: number; leanMost: number }> = {
  value: { eye: 1.2, target: 1.0, leanMost: 14 },
  verified: false,
  reason:
    "仮定。乗用車の運転者の目の高さ 1.2 m 前後と、来る車の車体の中ほど 1.0 m。鏡は 3 m の高さにあるので、鉛直の軸だけで向けると空が映り、運転者には車が見えない。俯角の上限 14° は、1 枚だけの鏡の下端が支柱（半径 38 mm）に刺さらない限界（約 14.5°）から。腕が運転者のほぼ正面に開く交差点では、二等分の俯角が 50° 近くになる。設置の手引き（道路反射鏡設置指針）の俯角の数値は読んでいない",
};

/** The chance that a pole has two mirrors, one to each arm; else one, to the arm on the waiting driver's right. */
export const MIRROR_FACES: Assumption<{ two: number }> = {
  value: { two: 0.5 },
  verified: false,
  reason:
    "仮定。東京の生活道路のミラーは 1 面鏡と 2 面鏡が混じる、という見た目から半々にした。1 面のときは、左側通行で口の近い側の車線を来る右からの車を映す向き（見通しの悪い方向の数で決めるのが本来だが、角の建物の形はまだ使っていない）",
};

export const KERBSIDE_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  FRONTAGE_SPACING,
  FRONTAGE_SHARE,
  SMALL_SHARE,
  SMALL_CORNER,
  PLANT_ROW,
  NOBORI_ROW,
  STOREFRONT_SHARE,
  GOODS_SHARE,
  STORE_WIDTH,
  STORE_WALL,
  WIDE_ROAD,
  FENCE,
  ROADWORKS_EVERY,
  ROADWORKS_CORNER,
  STATION_NEAR,
  BIKE_RACK,
  TAXI_STAND,
  MAP_BOARDS,
  STATION_TRIES,
  MIRROR_RULE,
  MIRROR_SITE,
  MIRROR_AIM,
  MIRROR_FACES,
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
