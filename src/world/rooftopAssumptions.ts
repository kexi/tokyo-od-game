import type { Assumption } from "../expressway/assumptions";

/**
 * Values the things on the roofs (rooftopRules.ts, rooftopPlan.ts) need that neither PLATEAU nor the law
 * gives, in the form of src/expressway/assumptions.ts: every entry says `verified: false` and why it is
 * what it is (tests/rooftops.test.ts checks). What the law says is in src/law/rooftopStandards.ts and is
 * not mixed in here. See knowledge/rooftops.md.
 */

/** A building lower than `height` (m) or with a roof smaller than `area` (m²) gets nothing. */
export const ROOFTOP_MIN: Assumption<{ height: number; area: number }> = {
  value: { height: 9, area: 25 },
  verified: false,
  reason:
    "未確認。9 m はおおむね 3 階建て。東京の 2 階建ての戸建て・木造アパートは勾配屋根が多く（LOD1 は平らな天面にしてしまう）、陸屋根の設備が載るのは中低層のビルからとみなした。25 m² は塔屋も室外機も縁から離すと置けなくなる大きさ",
};

/** A low but wide building (shops, works) gets its machines from this height (m) with this roof (m²). */
export const ROOFTOP_LOW_WIDE: Assumption<{ height: number; area: number }> = {
  value: { height: 6, area: 400 },
  verified: false,
  reason: "未確認。スーパー・工場・倉庫などの低くて広い建物は屋上に室外機を並べることが多いという目安",
};

/** Chances of each thing, by the kind of building (rooftopRules.ts KIND_OF). */
export const ROOFTOP_SHARE: Assumption<
  Record<"office" | "shops" | "hotel" | "flats" | "shopHouse" | "works", RooftopShare>
> = {
  value: {
    office: { room: 0.95, tank: 0.3, cubicle: 0.8, cooling: 0.6, rail: 0.15, billboard: 0.04 },
    shops: { room: 0.9, tank: 0.35, cubicle: 0.75, cooling: 0.5, rail: 0.15, billboard: 0.3 },
    hotel: { room: 0.95, tank: 0.6, cubicle: 0.8, cooling: 0.5, rail: 0.2, billboard: 0.1 },
    flats: { room: 0.85, tank: 0.45, cubicle: 0.15, cooling: 0, rail: 0.75, billboard: 0 },
    shopHouse: { room: 0.6, tank: 0.35, cubicle: 0.1, cooling: 0, rail: 0.45, billboard: 0.05 },
    works: { room: 0.4, tank: 0.2, cubicle: 0.6, cooling: 0.3, rail: 0.1, billboard: 0 },
  },
  verified: false,
  reason:
    "未確認。屋上に何が載っているかの統計は見つけていない。業務・商業は空調と受変電、共同住宅は給水タンクと手すり（近年は直結増圧でタンクの無い建物も多いので半分弱）、屋上広告は商業に限るという見た目の目安",
};
export type RooftopShare = {
  room: number;
  tank: number;
  cubicle: number;
  cooling: number;
  rail: number;
  billboard: number;
};

/** 用途 not told (空・不明・その他・防衛施設): lower than this (m) it is taken as a 店舗併用住宅, else as an office. */
export const UNKNOWN_LOW: Assumption<number> = {
  value: 20,
  verified: false,
  reason:
    "未確認。用途の分からない建物を高さだけで分ける目安（5〜6 階で、小さい雑居ビル・住宅とオフィスを分けた）",
};

/** A roof from this size (m²) has two lift machine rooms. */
export const TWO_ROOMS_FROM: Assumption<number> = {
  value: 1200,
  verified: false,
  reason: "未確認。大きな建物には階段とエレベーターの塊が複数あるという見た目の目安",
};

/** 塔屋: how far the model is shrunk and stretched on the plan, and in height; below `least` there is none. */
export const ROOM_SCALE: Assumption<{ least: number; most: number; low: number; high: number }> = {
  value: { least: 0.82, most: 1.3, low: 0.95, high: 1.15 },
  verified: false,
  reason: "未確認。扉やルーバーの大きさがおかしく見えない範囲で、建物ごとの違いを出すための幅",
};

/** Share of the 高置水槽 that stand on the 塔屋 instead of beside it. */
export const TANK_ON_ROOM: Assumption<number> = {
  value: 0.5,
  verified: false,
  reason: "未確認。水圧のために塔屋の上へ載せた例が多いが、割合の統計は見つけていない",
};

/** Least storeys for a 塔屋 and a 高置水槽; least floor area (m²) for a キュービクル. */
export const ROOFTOP_NEEDS: Assumption<{ room: number; tank: number; cubicle: number }> = {
  value: { room: 3, tank: 4, cubicle: 800 },
  verified: false,
  reason:
    "未確認。水道の直結で届くのはおおむね 3 階まで、高圧受電（契約電力 50 kW 以上）になるのは延べ 800〜1,000 m² あたりからという目安",
};

/** From this many storeys the 塔屋 is a lift machine room with a stair's head, below it a stair's head alone. */
export const MACHINE_ROOM_STOREYS: Assumption<number> = {
  value: 6,
  verified: false,
  reason:
    "未確認。エレベーターは 6 階（高さ 31 m 以下でも住宅の基準などで 6 階）以上ではほぼ必ずあるとみなした。機械室の無い新しい機種は区別していない",
};

/** Floor area (m²) one bank of 室外機 serves: three ビル用マルチ units, or two small ones. */
export const AC_FLOOR_M2: Assumption<{ large: number; small: number }> = {
  value: { large: 550, small: 160 },
  verified: false,
  reason:
    "未確認。事務所の冷房負荷をおおむね 150 W/m² とし、10 馬力（28 kW）級 1 台で約 185 m²、5 馬力（14 kW）級 1 台で約 80 m² とした",
};

/** Most banks of 室外機 on a roof, and from what floor area (m²) they are the large ones. */
export const AC_MOST: Assumption<{ large: number; small: number; largeFrom: number }> = {
  value: { large: 14, small: 6, largeFrom: 700 },
  verified: false,
  reason:
    "未確認。描く数の上限（大きな屋根が室外機だけで埋まらないように）と、ビル用マルチに切り替わる規模の目安",
};

/** The share of its 室外機 a building keeps when a 冷却塔 cools the rest. */
export const AC_BESIDE_COOLING: Assumption<number> = {
  value: 0.35,
  verified: false,
  reason: "未確認。中央熱源の建物でも、電算室や店舗の分の室外機は残るという目安",
};

/** Between the machines of one row, and between two rows (m). */
export const ROW_ROOM: Assumption<{ gap: number; aisle: number }> = {
  value: { gap: 0.12, aisle: 1.1 },
  verified: false,
  reason: "未確認。列の中は据付の隙間だけ、列の間は点検で人が通り、風が抜ける幅の目安",
};

/** A 冷却塔 stands only over this height (m) and floor area (m²); most on a roof. */
export const COOLING_FROM: Assumption<{ height: number; floor: number; most: number }> = {
  value: { height: 25, floor: 5000, most: 4 },
  verified: false,
  reason: "未確認。中央熱源（冷凍機と冷却塔）を持つのは延べ 5,000 m² ほどからという目安",
};

/** 屋上広告の骨組み: the heights (m) of the buildings that carry one, and the least edge (m) it stands along. */
export const BILLBOARD_ON: Assumption<{ from: number; to: number; edge: number }> = {
  value: { from: 12, to: 42, edge: 7.5 },
  verified: false,
  reason:
    "未確認。商業地域の 4〜12 階ほどの建物に載るという見た目の目安。上端は条例の 52 m・33 m と、設置箇所の高さの 3 分の 2（rooftopStandards.ts）でさらに絞る",
};

/** Room (m) kept clear round each part, and from the roof's edge to anything but the 手すり and パラペット. */
export const ROOFTOP_GAP: Assumption<{
  edge: number;
  room: number;
  tank: number;
  cubicle: number;
  ac: number;
  cooling: number;
  billboard: number;
}> = {
  value: { edge: 0.75, room: 0.9, tank: 0.6, cubicle: 1, ac: 0.6, cooling: 1, billboard: 0.5 },
  verified: false,
  reason:
    "未確認。水槽の 0.6 m とキュービクルの 1.0 m は自治体の給水・電気の設備基準にある点検の空き（2026-12-13 に検索の要約で見ただけで、原本は読んでいない）、ほかは人が通れる幅の目安。edge は手すり（縁から 0.3 m）の内側を歩ける幅",
};

/** 手すり's line and パラペット's outer face, in from the roof's edge (m). */
export const ROOFTOP_INSET: Assumption<{ rail: number; parapet: number }> = {
  value: { rail: 0.34, parapet: 0.02 },
  verified: false,
  reason:
    "未確認。手すりはパラペット（厚さ 0.2 m）の内側に立てた。パラペットは壁の面と重ならないよう 2 cm 引いた",
};

/** How far a part must stay under (or its roof over) an expressway deck (m). */
export const ROOFTOP_DECK_GAP: Assumption<{ under: number; over: number }> = {
  value: { under: 0.5, over: 4.5 },
  verified: false,
  reason:
    "未確認。桁下との離隔は見た目で刺さらない幅。over は建築限界（構造令 第12条の 4.5 m）と同じにし、屋根が路面よりそれだけ上なら床版をまたぐ建物とみなす（buildingCut.ts と同じ）",
};
