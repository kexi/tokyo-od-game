import type { Assumption } from "../expressway/assumptions";

/**
 * Values the 電柱 placement and wiring (utilityPoles.ts) need, kept apart from the statute values in
 * the form of src/expressway/assumptions.ts: every entry says `verified: false` and why it is what it
 * is (tests/utilityPoles.test.ts checks). The sources behind each are in knowledge/utility-poles.md.
 *
 * Why every one of them is unverified, even those that quote a statute: the 電気設備技術基準の解釈
 * could only be read through extracts and commentary (the METI PDF refused the fetch), and the
 * spacing and sag come from one 一般送配電事業者's 約款 and forms, not from a law. When a figure is
 * checked against the primary text, cite it and move it to src/law.
 */

/** Spacing of poles along one street (径間). */
export const POLE_SPACING: Assumption<number> = {
  value: 30,
  verified: false,
  reason:
    "未確認。東京の一般送配電事業者の託送供給等約款（令和8年11月1日実施）p.303 の標準設計「径間は原則として市街地 30 m、その他 40 m」。法令の上限（解釈 第63条の 150 m）ではなく、標準設計の値を東京の住宅街に置いた",
};

/** Longest span a wire is hung over (links at junctions and segment joins). */
export const MAX_SPAN: Assumption<number> = {
  value: 45,
  verified: false,
  reason:
    "未確認。径間の標準 30〜40 m（約款）の上に、交差点を斜めに渡る径間の余裕を足した。これより遠い柱どうしは電線で結ばない（並行する別の道の柱を結ばないため）",
};

/** Setback from the GSI edge, or from the drawn kerb where the carriageway reaches farther. */
export const POLE_SETBACK: Assumption<number> = {
  value: 0.3,
  verified: false,
  reason:
    "未確認。道路法施行令 第11条は電柱を「路端に近接する位置」（歩道があれば車道寄り）に置くとするが、距離は書いていない。柱の半径 0.17 m が車道の縁にかからず、街灯（縁から 0.6 m）より車道寄りに立つ値",
};

/** Least distance from a pole to other street furniture (sign posts, signal poles, lamps, hydrants). */
export const FURNITURE_CLEARANCE: Assumption<number> = {
  value: 2.5,
  verified: false,
  reason:
    "未確認。標識や信号柱・街灯・消火栓と同じ場所に重ねないための離隔。共架していない柱どうしが並ぶと支柱が 2 本に見えるので、柱 1 本と人 1 人が通れる幅を置いた",
};

/** Least distance from a pole to a crosswalk's centre along the street. */
export const CROSSWALK_CLEARANCE: Assumption<number> = {
  value: 4,
  verified: false,
  reason:
    "未確認。同じ道の横断歩道の中心から道に沿って測る。横断歩道の奥行き 4 m（streetAssumptions CROSSWALK_DEPTH）の半分に、柱が渡る人の線にかからない 2 m を足した",
};

/** Room at a junction's corner (beyond the crossing street's half width) kept free of poles. */
export const CORNER_CLEARANCE: Assumption<number> = {
  value: 3,
  verified: false,
  reason:
    "未確認。交差点の隅（隅切り）には見通しのため柱を立てないという慣行による。交差する道の半幅から 3 m は空ける",
};

/** How far beside a carriageway (past the pole's setback) a span between two streets may pass. */
export const SPAN_ROADSIDE: Assumption<number> = {
  value: 4,
  verified: false,
  reason:
    "未確認。交差点で別の道の端の柱どうしを結ぶ径間が、角の敷地を斜めに大きく横切らないための幅。路端の帯 1.5 m では高円寺で径間が 305 本減り、電線の無い柱が 68 → 176 本（5.6 %）に増えた。4 m では減るのは長い対角の 34 本だけ（電線の無い柱 76 本）。角の建物の隅をかすめる線は残りうる",
};

/** Share of poles that carry a 柱上変圧器. */
export const TRANSFORMER_SHARE: Assumption<number> = {
  value: 0.3,
  verified: false,
  reason:
    "未確認。変圧器の設置頻度の公表値は見つからなかった。住宅街の写真で 3〜4 本に 1 本ほどという目視の目安",
};

/** Share of poles with a 通信線の接続箱 on their upper cable. */
export const CLOSURE_SHARE: Assumption<number> = {
  value: 0.25,
  verified: false,
  reason: "未確認。接続箱（クロージャ）の頻度の公表値は無い。写真の目視の目安",
};

/**
 * Which poles carry the yellow-and-black 電柱標識板 (the striped sleeve, utilityPoleSpec.ts `band`).
 * Not every pole does: the sheet is a safety sign "to keep cars and the like from hitting the pole"
 * (makers' and the power companies' own words), so it goes where a vehicle comes close to a pole.
 * No published rule says which poles (the 道路占用許可基準 of 墨田区・川崎市 only place the poles; the
 * makers' pages and a 東北電力 spec give no siting rule), so this is the game's reading of that purpose:
 * - `cornerReach`: a pole within this many metres of a junction's corner (turning vehicles cut close);
 * - `narrowWidth`: a street this narrow or narrower (GSI 幅員, m: the "3 m 未満" class), where passing
 *   cars come within a hand's breadth of every pole;
 * - `bendDeg`: the street turns at least this much over `bendSpan` m either side of the pole;
 * - `otherShare`: the rest, for what the data cannot see (a shop's car park, a garage, a lane mouth).
 */
export const BAND_RULE: Assumption<{
  cornerReach: number;
  narrowWidth: number;
  bendDeg: number;
  bendSpan: number;
  otherShare: number;
}> = {
  value: { cornerReach: 6.5, narrowWidth: 3, bendDeg: 30, bendSpan: 10, otherShare: 0.1 },
  verified: false,
  reason:
    "未確認。どの柱に標識板を付けるかの公表された基準は見つからなかった（道路占用許可基準は柱の位置だけ、メーカーと東北電力の仕様は寸法・色だけ）。目的が「車との衝突を防ぐ」なので、車が柱に寄る所（交差点の角、3 m 未満の道、曲がり）に付け、残りは駐車場の出入口など見えない理由で 1 割とした",
};

/** Share of poles with house 引込線 to the buildings beside the street. */
export const DROP_SHARE: Assumption<number> = {
  value: 0.5,
  verified: false,
  reason:
    "未確認。引込線は家ごとに近い柱から張られる。全部を描くと線が多すぎるので、半分の柱から 1〜2 本だけ描く（見た目のための間引き）",
};

/** Sag (弛度) as a share of the span. */
export const SAG_RATIO: Assumption<number> = {
  value: 0.015,
  verified: false,
  reason:
    "未確認。同じ事業者の共架協議票の記入例が径間 35 m・30 m で弛度率 1.5 %（35 m で約 0.53 m）。総務省の資料の図も「地上高 5.0 m + 弛度 0.5 m」。温度・張力による違いは描かない",
};

/** Height over the road a wire crossing it keeps at its lowest point. */
export const CROSSING_HEIGHT: Assumption<{ power: number; comm: number }> = {
  value: { power: 6, comm: 5 },
  verified: false,
  reason:
    "未確認（一次資料は取得できず）。電力線は解釈 第68条 68-1表「道路を横断する場合 路面上 6 m」（令和2年度版の抜粋と解説 3 件で一致）、通信線は有線電気通信設備令 第8条・施行規則 第7条「道路上 5 m」（e-Gov で確認した調査の報告による）。テストが電線の最下点をこれと比べる",
};

/** Least height of a wire over a road along it, and of the 足場ボルト's lowest step. */
export const ROAD_OCCUPANCY: Assumption<{ wireLowest: number; stepFrom: number }> = {
  value: { wireLowest: 5, stepFrom: 1.8 },
  verified: false,
  reason:
    "未確認（自分では条文を読んでいない）。道路法施行令 第11条の2「電線の最下部と路面の距離 5 m 以上」、第12条「足場金具は地上 1.8 m 以上」を、調査役が e-Gov 法令 API で確かめたという報告による。テストが電線の最下点と足場ボルトの高さをこれと比べる",
};

/** Separations between the wire classes on one pole (電気設備技術基準の解釈). */
export const WIRE_SEPARATION: Assumption<{ highToLow: number; lowToComm: number }> = {
  value: { highToLow: 0.5, lowToComm: 0.75 },
  verified: false,
  reason:
    "未確認（一次資料は取得できず）。高圧と低圧 0.5 m 以上は解釈 第80条、低圧絶縁電線と通信線 0.75 m は共架の基準表（第81条とされる）を、解説サイトと一般送配電事業者の共架基準で読んだ値。テストが装柱の高さをこれと比べる",
};

/**
 * 引込線 to the houses: where it ends on the wall behind the pole and across the street, its sag, and
 * the shares that thin them (two from one pole, across the street).
 */
export const DROP_LINE: Assumption<{
  behind: number;
  across: number;
  sag: number;
  twoShare: number;
  acrossShare: number;
  sideways: number;
  search: number;
}> = {
  value: { behind: 4.5, across: 6, sag: 0.12, twoShare: 0.4, acrossShare: 0.5, sideways: 8, search: 7 },
  verified: false,
  reason:
    "未確認。取付点の高さは 2 階の軒下の目安（4.5 m）。道を渡る線は道の上で低くならないよう向かいの壁の 6 m に付ける（低圧引込線の道路上の高さは解釈 第116条あたりとされるが未確認で、主線の 6 m を下回らない値にした）。たるみ・本数の割合・横ずれ（±4 m）・壁を探る距離（7 m）は見た目のための値",
};

/** How far behind the road edge a pole may stand when its own spot turns out to be built on. */
export const MOVE_IN_SETBACK: Assumption<number> = {
  value: 0.05,
  verified: false,
  reason:
    "未確認。地理院の幅員の縁に建物が建っている道で、柱の足元が車道や交差部にかからなければ路端に寄せる。寄せられない場合や、寄せても建物の中に残る場合は柱を隠す",
};

/** Widest GSI 幅員 still taken as a residential street with poles (wider: an arterial). */
export const ARTERIAL_FROM: Assumption<number> = {
  value: 13,
  verified: false,
  reason:
    "未確認。東京都の無電柱化の整備対象は「計画幅員で完成した歩道幅員 2.5 m 以上の都道」で、センター・コア・エリア（中央環状線の内側）では概ね完了。地理院の幅員区分 13 m 以上（歩道を持つ広い道、streetAssumptions PAVED_FROM）を幹線とみなし、国道・都道と合わせて電柱を立てない。区市町村道の広い道にも電柱の残る所はあるが描かない",
};

/** A district whose streets are all without poles (面的な無電柱化), as a lon/lat box. */
export type PoleFreeDistrict = { name: string; south: number; west: number; north: number; east: number };

/**
 * Districts where even the narrow streets carry no poles. The boxes are the districts' extents from
 * OSM's boundaries (丸の内・有楽町・東新橋・六本木ヒルズ, via the Nominatim lookup) or read off the
 * map (大手町・臨海副都心・西新宿), not the surveyed extent of the undergrounding.
 */
export const POLE_FREE_DISTRICTS: Assumption<readonly PoleFreeDistrict[]> = {
  value: [
    { name: "丸の内・大手町・有楽町", south: 35.672, west: 139.757, north: 35.692, east: 139.7715 },
    { name: "汐留（東新橋）", south: 35.6592, west: 139.7551, north: 35.6667, east: 139.7633 },
    { name: "六本木ヒルズ", south: 35.6582, west: 139.7277, north: 35.6622, east: 139.7324 },
    { name: "臨海副都心（台場・青海・有明）", south: 35.615, west: 139.765, north: 35.64, east: 139.8 },
    { name: "西新宿（新宿副都心）", south: 35.686, west: 139.688, north: 35.6965, east: 139.697 },
    {
      name: "千葉駅東口の商業地域（富士見・栄町・中央）",
      south: 35.6065,
      west: 140.115,
      north: 35.615,
      east: 140.1255,
    },
  ],
  verified: false,
  reason:
    "未確認。面的に無電柱化された地区と広く言われる所だが、地区ごとに完了を示す公表資料は見つからなかった。範囲は地名の範囲（OSM の行政界・地図の目視）で、整備の範囲そのものではない。銀座・霞が関など他の地区も整備が進むが、範囲を確かめていないので入れていない。千葉駅東口は千葉市無電柱化推進計画（案）本編の「昭和６１年から千葉駅周辺の商業地域の道路を中心に無電柱化を進め」と、富士見 2 丁目・栄町駅前の写真（Wikimedia Commons、2010・2013 年）に電柱が無いことによる。箱は PLATEAU の用途地域（商業地域）のうち駅の東の中心部を目で囲ったもので、整備の範囲そのものではない",
};

/** All entries, for the test that each says it is unverified and why. */
export const POLES_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  POLE_SPACING,
  MAX_SPAN,
  POLE_SETBACK,
  FURNITURE_CLEARANCE,
  CROSSWALK_CLEARANCE,
  CORNER_CLEARANCE,
  SPAN_ROADSIDE,
  TRANSFORMER_SHARE,
  CLOSURE_SHARE,
  BAND_RULE,
  DROP_SHARE,
  SAG_RATIO,
  CROSSING_HEIGHT,
  ROAD_OCCUPANCY,
  WIRE_SEPARATION,
  DROP_LINE,
  MOVE_IN_SETBACK,
  ARTERIAL_FROM,
  POLE_FREE_DISTRICTS,
};
