import type { Assumption } from "../expressway/assumptions";

/**
 * Values the street trees (streetTreePlan.ts, streetTrees.ts) need that neither the survey of the 都道
 * (public/data/trees) nor a statute gives, in the form of src/expressway/assumptions.ts: every entry
 * says `verified: false` and why it is what it is (tests/streetTrees.test.ts checks). What was looked
 * up and measured is in knowledge/street-trees.md.
 */

/** Room a trunk's middle keeps from the carriageway's edge (m). */
export const TRUNK_FROM_KERB: Assumption<number> = {
  value: 0.45,
  verified: false,
  reason:
    "仮定。植樹桝（1.1〜1.5 m 角）の中央に幹が立ち、桝が縁石に接する置き方の近似。道路構造令 第12条の側方の余裕（路肩の外 0.25 m に施設が出ない）より広い",
};

/** Room between a trunk's bark and the carriageway (m). */
export const BARK_FROM_KERB: Assumption<number> = {
  value: 0.25,
  verified: false,
  reason:
    "仮定。道路構造令 第12条の建築限界が車道の脇に取る 0.25 m の目安。条文の図はこの作業では読み直していない",
};

/**
 * How far a surveyed tree on the game's carriageway is moved out to its edge at most (m): where the
 * carriageway is PLATEAU's, and where it is the game's own guess from the 幅員 and the lanes; and the share
 * of the carriageway's half, from the centreline, where a tree stands on the 中央分離帯 and is left out.
 */
export const MOVE_OUT_MOST: Assumption<{ mapped: number; guessed: number; median: number }> = {
  value: { mapped: 2.5, guessed: 6, median: 0.35 },
  verified: false,
  reason:
    "仮定。PLATEAU の車道に載る高木は、銀座・神田・新宿の計測で大半が縁から 0.25〜1.5 m だった（座標のずれ、または調査後の道の改修）。LOD2 の無い広い道では、車線の数と幅から置いた車道が実物より片側 3〜5 m 広く（表参道は木が中心から 7〜9 m、ゲームの車道の縁が 13.5 m）、木の方が実物の縁を示すので、ゲームの縁まで出す。中央寄り 35 % の木は分離帯の木で、ゲームの道には分離帯が無い所が多い",
};

/** Steps tried along the street when a tree's own spot is taken by the game's furniture (m). */
export const SLIDES: Assumption<readonly number[]> = {
  value: [0, 1.5, -1.5, 3, -3],
  verified: false,
  reason:
    "仮定。ゲームの標識・街灯・横断歩道の位置は実物と数 m ずれるので、木の方を隣の木との間（6〜10 m）の半分以内でずらす。木を落とすより並木の間隔が揃う",
};

/**
 * What a trunk keeps clear of (m): posts and hydrants; signal poles; the 路上駐車 of the streets; a
 * crosswalk's middle along the street; a bus stop's post.
 */
export const TREE_CLEARANCE: Assumption<{
  post: number;
  signal: number;
  parked: number;
  crosswalk: number;
  busStop: number;
}> = {
  value: { post: 1.5, signal: 4, parked: 3.2, crosswalk: 4, busStop: 5 },
  verified: false,
  reason:
    "仮定。柱 1.5 m は人 1 人が間を通れる幅。信号柱 4 m は灯器の腕と樹冠が重ならない幅。駐車車両 3.2 m は車の半分の長さ 2.2 m とドア 1 枚。横断歩道 4 m は奥行き 4 m の半分に待つ人の 2 m を足した値。バス停 5 m は路線バスの前扉と中扉（約 5 m）の乗り降りの場所",
};

/** How far outside both of two crossing streets' 幅員 a tree stands (m): the corner a turning car sweeps. */
export const CORNER_SWEEP: Assumption<number> = {
  value: 0.8,
  verified: false,
  reason:
    "仮定。自動運転の左折は幅員の半分を縁にして弧を引くので（drivePath.ts cornerPath）、車の中心が車道の帯の角の約 1 m 外を通る。二つの道の幅員の両方の内に幹を立てない。0.8 m は車の半幅 0.9 m から弧と縁の間の余り 0.1 m を引いた値",
};

/** What the crown leaves free (m): over the carriageway, over the pavement; and the share of the height it always keeps. */
export const CROWN_CLEAR: Assumption<{ road: number; pavement: number; most: number }> = {
  value: { road: 5.4, pavement: 2.5, most: 0.55 },
  verified: false,
  reason:
    "歩道の上 2.5 m は道路構造令 第12条の歩道の建築限界。車道の上は同じ条の 4.5 m（src/law/roadStandards.ts CLEARANCE_HEIGHT）より高く、左車線の目から高さ 5.2 m の灯器が見える値にした（ゲームの違反判定は信号が見えることが前提）。低い木は樹高の 55 % までしか枝を払わない。どれも実際の剪定の高さは調べていない",
};

/** From how far a driver must see a signal's head and a sign's plate past the trees (m), and the room over the sight line. */
export const SIGHT: Assumption<{ signal: number; sign: number; eye: number; room: number }> = {
  value: { signal: 55, sign: 30, eye: 1.1, room: 0.3 },
  verified: false,
  reason:
    "仮定。信号の 55 m は道路構造令 第19条の設計速度 50 km/h の視距を目安にした（条文はこの作業では読み直していない）。標識の 30 m は規制標識の文字・図柄が読める距離の目安。目の高さ 1.1 m は乗用車の運転席",
};

/** Room at a junction's corner, beyond the crossing street's half width, where no tree is added (m). */
export const CORNER_FREE: Assumption<number> = {
  value: 8,
  verified: false,
  reason:
    "仮定。交差点の見通しのため隅の近くに高木を植えない慣行（距離は自治体ごとに違い、一次資料は確かめていない）。補う木だけに使い、調査の木は実際の位置を信じる",
};

/** Spacing of the trees added where the survey has none (m). */
export const ADDED_SPACING: Assumption<number> = {
  value: 8,
  verified: false,
  reason:
    "仮定。都道の調査で、高木から最も近い高木までの中央値が 7.1 m、2 番目が 10.6 m。その間の値。国道・区道の植栽の間隔は調べていない",
};

/** Streets the survey does not cover that get trees: the state's 国道, and other streets this wide (m). */
export const ADDED_FROM_WIDTH: Assumption<number> = {
  value: 13,
  verified: false,
  reason:
    "仮定。道路構造令 第11条の4（植樹帯 1.5 m 標準）と歩道を取れる幅から、地理院の幅員区分 13 m 以上だけを対象にした。13 m 以上の区道のすべてに街路樹があるわけではない",
};

/** Share of those streets that have trees. */
export const ADDED_SHARE: Assumption<{ national: number; other: number }> = {
  value: { national: 1, other: 0.7 },
  verified: false,
  reason:
    "仮定。都心の国道（青山通り・桜田通り・日比谷通りの国道区間など）はほぼ並木がある。区道は調べていないので 7 割とし、道ごとに有無を決める",
};

/** Least pavement beside the carriageway an added tree needs (m). */
export const ADDED_PAVEMENT: Assumption<number> = {
  value: 2.5,
  verified: false,
  reason: "仮定。植樹桝 1.1 m と、人がすれ違える 1.4 m ほど。これより狭い歩道に木を足さない",
};

/** No tree is added this near a surveyed one (m). */
export const ADDED_APART: Assumption<number> = {
  value: 14,
  verified: false,
  reason:
    "仮定。都道と国道・区道が交わる所や、都が管理する国道（131 号など）で、調査の木の列に補いの列を重ねないための幅。並木の間隔 8 m の 2 倍弱",
};

/** The added trees' species, by how many 高木 of the survey have them, and their usual size. */
export const ADDED_SPECIES: Assumption<
  ReadonlyArray<{ species: string; weight: number; height: number; spread: number; girth: number }>
> = {
  value: [
    { species: "イチョウ", weight: 172, height: 10, spread: 3, girth: 1.06 },
    { species: "ハナミズキ", weight: 71, height: 4.4, spread: 2.2, girth: 0.28 },
    { species: "スズカケノキ", weight: 60, height: 8, spread: 3, girth: 0.83 },
    { species: "トウカエデ", weight: 50, height: 7.5, spread: 3.5, girth: 0.95 },
    { species: "ケヤキ", weight: 40, height: 12, spread: 7, girth: 1.35 },
    { species: "クスノキ", weight: 39, height: 8.5, spread: 4, girth: 1.02 },
    { species: "サクラ", weight: 33, height: 6.5, spread: 5.5, girth: 0.83 },
  ],
  verified: false,
  reason:
    "仮定。都道の高木の本数（百本単位）の上位 7 種を、道ごとに 1 種、その割合で選ぶ。大きさは同じ調査の種ごとの中央値。国道・区道の実際の樹種ではない",
};

/** Room between the trunk's side and the walkers' line (m). */
export const WALKERS_CLEAR: Assumption<number> = {
  value: 0.6,
  verified: false,
  reason:
    "仮定。歩く人は線から左右 0.3 m に散り（sidewalks.ts lateralFor）、肩幅の半分が 0.25 m、余りが 0.05 m。幹の半径は別に足す",
};

/** Room more to the kerb's side of the walkers where bicycles may use the pavement (m). */
export const CYCLISTS_CLEAR: Assumption<number> = {
  value: 0.75,
  verified: false,
  reason:
    "仮定。歩道の自転車は歩く人の線から 0.45 m 車道寄りを走る（streetLifeAssumptions.ts PAVEMENT_BICYCLE_KERBWARD）。それに自転車の半幅 0.3 m を足した",
};

/** How much lower than its survey a tree may be cut under a viaduct before it is left out (share), and the gap it keeps under the girders (m). */
export const UNDER_DECK: Assumption<{ least: number; gap: number }> = {
  value: { least: 0.55, gap: 0.4 },
  verified: false,
  reason:
    "仮定。高架の脇の木は桁に届かない高さに剪定される。ゲームの床版の高さは実物と 1〜2 m ずれるので縮めて収め、半分近くまで縮む所には置かない。幹の真上に床版がある木は、縮めずに置かない",
};

/** Trunk radius by girth is kept within these (m). */
export const TRUNK_RADIUS: Assumption<{ least: number; most: number; unknownPerHeight: number }> = {
  value: { least: 0.05, most: 0.6, unknownPerHeight: 0.016 },
  verified: false,
  reason:
    "仮定。幹周の無い行（2 % 弱）は樹高 1 m あたり半径 1.6 cm（イチョウの中央値 10 m・幹周 106 cm から）。0.6 m を超える値は入力の誤りがあるので切る",
};

/** How far a model is stretched to a tree's own height and spread: sideways against upwards. */
export const STRETCH: Assumption<{ least: number; most: number; spreadPerHeight: number }> = {
  value: { least: 0.6, most: 1.6, spreadPerHeight: 0.42 },
  verified: false,
  reason:
    "仮定。これを超えると葉の札と幹が平たくつぶれて見える。枝張の無い行は樹高の 0.42 倍（調査の中央値）",
};

/** The colour of the bark by the way the leaves go (sRGB), and how much one tree differs from the next. */
export const BARK: Assumption<{
  plain: number;
  plane: number;
  cherry: number;
  pale: number;
  spread: number;
}> = {
  value: { plain: 0x8d8274, plane: 0xb6ad92, cherry: 0x6f5a50, pale: 0xa69d90, spread: 0.12 },
  verified: false,
  reason: "見た目のための仮定。写真の採色ではない。スズカケノキの樹皮は白っぽくまだら、サクラは暗い赤褐色",
};

/** The street's light on a crown by night, as a share of the leaves' and the bark's colour, at its foot. */
export const NIGHT_GLOW: Assumption<number> = {
  value: 0.05,
  verified: false,
  reason:
    "見た目のための仮定。街灯・店・車の光は道路の面だけを照らす作り（streetLights.ts）なので、樹冠は夜に真っ黒になる。下ほど明るい一様な照り返しを足す",
};

/** How far the crown's top sways in a 5 m/s wind (m), and how far the leaves flutter. */
export const SWAY: Assumption<{ top: number; leaf: number }> = {
  value: { top: 0.12, leaf: 0.035 },
  verified: false,
  reason: "見た目のための仮定。幹は動かず、高さの 2 乗で大きくなる",
};

/** The species table (streetTreeKinds.ts) and the calendar's colours and other dates (streetTreeSeason.ts). */
export const SPECIES_TABLE: Assumption<string> = {
  value: "streetTreeKinds.ts TABLE・streetTreeSeason.ts SEASONS",
  verified: false,
  reason:
    "仮定。樹種ごとの樹形・落葉か常緑か・花と紅葉の時期は、街路樹としての一般的な性質から置いた。気象庁の平年値で確かめたのは、さくら・いちょう・かえでの 6 つの日付だけ（TOKYO_PHENOLOGY）",
};

/** All of them, for the test and the knowledge. */
export const STREET_TREE_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  TRUNK_FROM_KERB,
  BARK_FROM_KERB,
  MOVE_OUT_MOST,
  SLIDES,
  TREE_CLEARANCE,
  CORNER_SWEEP,
  CROWN_CLEAR,
  SIGHT,
  CORNER_FREE,
  ADDED_SPACING,
  ADDED_FROM_WIDTH,
  ADDED_SHARE,
  ADDED_PAVEMENT,
  ADDED_APART,
  ADDED_SPECIES,
  WALKERS_CLEAR,
  CYCLISTS_CLEAR,
  UNDER_DECK,
  TRUNK_RADIUS,
  STRETCH,
  BARK,
  NIGHT_GLOW,
  SWAY,
  SPECIES_TABLE,
};
