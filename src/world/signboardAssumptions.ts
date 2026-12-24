import type { Assumption } from "../expressway/assumptions";
import type { Usage } from "./districtRules";

/**
 * Values the 袖看板 (districtRules.ts signboardRule, signboardPlan.ts) need that neither PLATEAU nor the
 * 条例 gives, in the form of src/expressway/assumptions.ts: every entry says `verified: false` and why
 * it is what it is (tests/signboards.test.ts checks). The 条例's own figures are in
 * src/law/signboardStandards.ts and are not mixed in here. See knowledge/signboards.md.
 */

/** Chance that a building with a shop front carries 袖看板 in a 商業地域, by bldg:usage. */
export const SIGNBOARD_SHARE: Assumption<Partial<Record<Usage, number>> & { none: number }> = {
  value: {
    商業施設: 0.85,
    商業系複合施設: 0.5,
    業務施設: 0.45,
    宿泊施設: 0.4,
    共同住宅: 0.3,
    店舗等併用住宅: 0.7,
    店舗等併用共同住宅: 0.55,
    作業所併用住宅: 0.2,
    none: 0.35,
  },
  verified: false,
  reason:
    "未確認。袖看板のある建物の割合の統計は見つけていない。雑居ビル・商店が多い用途ほど高く、業務・宿泊・共同住宅は低く置いた見た目の目安。none は用途が無い・不明・表に無い建物",
};

/** How much of that chance is left outside a 商業地域. */
export const SIGNBOARD_ZONE_FACTOR: Assumption<{ neighbourhood: number; other: number; unknown: number }> = {
  value: { neighbourhood: 0.8, other: 0.35, unknown: 0.5 },
  verified: false,
  reason:
    "未確認。近隣商業地域（商店街）は商業地域に近く、住居系・工業系は少なく置いた。低層住居専用・田園住居・第1種中高層住居専用では出さない（signboardRule）。条例が袖看板を一律に禁じているという意味ではない",
};

/** Least storeys of a building with 袖看板. */
export const SIGNBOARD_MIN_STOREYS: Assumption<number> = {
  value: 3,
  verified: false,
  reason:
    "未確認。下端を道路面から 4.5 m 以上にすると、2 階建ての壁（高さ 6〜7 m）には 1 枚分の高さが残らないことが多いので 3 階から",
};

/** Tallest building (m) with 袖看板, and the tallest office. */
export const SIGNBOARD_MAX_HEIGHT: Assumption<{ any: number; office: number }> = {
  value: { any: 45, office: 31 },
  verified: false,
  reason:
    "未確認。雑居ビルはおおむね 10 階前後まで。業務施設は 31 m（旧建築基準法の百尺制限に由来する中層のビルの高さ）までとし、それより高いオフィス（丸の内など）は壁の看板を出さないとみなした",
};

/** Most signs one above another in a column, one a storey from the second. */
export const SIGNBOARD_MAX_PANELS: Assumption<{ tenants: number; own: number }> = {
  value: { tenants: 7, own: 1 },
  verified: false,
  reason:
    "未確認。雑居ビルは各階のテナントが 1 枚ずつ（上限 7 枚は 1 棟のインスタンス数を抑えるため）、店舗等併用住宅は 1 階の店の 1 枚だけ",
};

/** Chance of a second column, where the building has another free corner on a street. */
export const SECOND_COLUMN_SHARE: Assumption<number> = {
  value: 0.3,
  verified: false,
  reason: "未確認。間口の広いビルや角のビルで 2 列見えることがある、という見た目の目安",
};

/** Share of storeys in a column left without a sign (no tenant, or one without a sign). */
export const EMPTY_PANEL_SHARE: Assumption<number> = {
  value: 0.12,
  verified: false,
  reason: "未確認。空きテナントや看板を出さない階の歯抜けを見せるための値",
};

/** A sign's size (m): width sought and least, thickness, gap to the wall, gap between storeys' signs, least height. */
export const SIGNBOARD_SIZE: Assumption<{
  width: number;
  minWidth: number;
  thickness: number;
  wallGap: number;
  between: number;
  minHeight: number;
}> = {
  value: { width: 0.95, minWidth: 0.5, thickness: 0.22, wallGap: 0.15, between: 0.14, minHeight: 1.2 },
  verified: false,
  reason:
    "未確認。内照式の箱看板の一般的な大きさの目安（幅 0.6〜1 m、厚さ 0.2 m 前後、1 階分の高さ）。条例の出幅（壁から 1.5 m・道路境界線から 1 m）に収まらなければ幅を縮め、0.5 m を切るなら付けない",
};

/**
 * The road-side wall a sign is hung on: its least length, the farthest it may stand back from the road's
 * edge (m), the inset from its corner, and how much drawn 歩道 between the wall and the 幅員's edge may
 * count as the road (m, signboardPlan.ts pavedSetback). A road narrower than `alley` (m) is an alley,
 * whose walls get signs last (signboardPlan.ts wallRank).
 */
export const SIGNBOARD_WALL: Assumption<{
  minLength: number;
  maxSetback: number;
  cornerInset: number;
  pavedReach: number;
  alley: number;
}> = {
  value: { minLength: 2.5, maxSetback: 3, cornerInset: 0.45, pavedReach: 8, alley: 3 },
  verified: false,
  reason:
    "未確認。地理院の幅員（道路縁の間、歩道を含むことがある）の縁から 3 m より奥の壁は道路に面していないとみなす。ただし壁と幅員の縁の間に描いた歩道があれば、その歩道の外の縁から測る（幅員が車道だけの千葉の富士見本通りで、広い歩道の奥の店が外れていた）。歩道として数えるのは幅員の縁から 8 m まで（歩道の広い通りの目安、公開空地のような広場を道路に数えないため）。角からの控えは箱の厚さの半分に隣の建物とのすきまを足した目安。路地は地理院の幅員区分の一番狭い 3 m 未満とし、表通りと路地に抜けた建物の正面は表通りとみなして路地側の壁を後に回す",
};

/**
 * Where the 道路境界線 runs: the edge of the GSI 幅員. The sign's lowest edge is kept at the height for a
 * road without a pavement everywhere.
 */
export const ROAD_BOUNDARY: Assumption<"gsi-width-edge"> = {
  value: "gsi-width-edge",
  verified: false,
  reason:
    "未確認。道路境界線のデータは持っていないので、地理院の道路の中心線から幅員の半分の線で代用する（幅員は区分の代表値なので数十 cm〜数 m ずれうる）。歩道の有無も確かでないので、下端は歩道の上でも 3.5 m ではなく 4.5 m（歩車道の区別のない道路の値、建築限界と同じ）にする",
};

/** Room (m) a sign keeps from what stands on the street, from signals (whose lenses must stay in sight) and from wires. */
export const SIGNBOARD_CLEARANCE: Assumption<{ furniture: number; signal: number; wire: number }> = {
  value: { furniture: 0.8, signal: 3, wire: 0.3 },
  verified: false,
  reason:
    "未確認。電柱・標識柱・街灯とは柱の太さに人の腕の長さほど、電線（水平の距離）は 0.3 m。信号柱は灯火を隠さないよう 3 m。実際の看板は電線にもっと近いこともある",
};

/** All entries, for the test that each says it is unverified and why. */
export const SIGNBOARD_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  SIGNBOARD_SHARE,
  SIGNBOARD_ZONE_FACTOR,
  SIGNBOARD_MIN_STOREYS,
  SIGNBOARD_MAX_HEIGHT,
  SIGNBOARD_MAX_PANELS,
  SECOND_COLUMN_SHARE,
  EMPTY_PANEL_SHARE,
  SIGNBOARD_SIZE,
  SIGNBOARD_WALL,
  ROAD_BOUNDARY,
  SIGNBOARD_CLEARANCE,
};
