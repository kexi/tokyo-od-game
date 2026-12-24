import type { Assumption } from "../expressway/assumptions";

/**
 * Values the railway viaducts (railViaducts.ts, railViaductPlan.ts) need that neither the GSI data nor
 * a statute gives. GSI's 鉄道中心線 says where a track is on a 橋・高架 (ftCode 2803), not how high it
 * is or how the viaduct is built, so every height and size here is a guess: `verified: false` and why.
 * When a real figure is found (a survey, the operator's drawings), change the value, cite it and flip
 * `verified`.
 */

/**
 * Rail level (the deck's top) over the ground under it where nothing holds it lower: the height a long
 * viaduct climbs to. Smoothed ground (RAIL_GROUND_SMOOTH) + this.
 */
export const RAIL_LEVEL: Assumption<number> = {
  value: 8,
  verified: false,
  reason:
    "未確認。都市部の鉄筋コンクリートラーメン高架橋の施工基面が地表から 7〜10 m 程度という一般的な目安から置いた。中央線（高円寺）・山手線（有楽町〜新橋）の実測は見ていない",
};

/** Depth of the deck (slab + beams) from rail level to its underside, where the clearance allows. */
export const DECK_DEPTH: Assumption<number> = {
  value: 1.6,
  verified: false,
  reason: "未確認。RC ラーメン高架橋の上層梁・床版の厚さ 1.2〜2 m 程度の目安から置いた",
};

/**
 * The thinnest deck: a short girder bridge over a street (跨道橋) between embankments, where the full
 * depth would leave less than CLEARANCE_HEIGHT (構造令 第12条) under it.
 */
export const THIN_DECK_DEPTH: Assumption<number> = {
  value: 0.8,
  verified: false,
  reason: "未確認。短い鋼桁・下路桁の跨道橋の桁高の目安。実際の桁は見ていない",
};

/**
 * Under this much open height (soffit to ground) the viaduct is drawn solid down into the ground: the
 * end of a viaduct where it meets the embankment or the ground. Above it, the space under is open.
 */
export const OPEN_UNDER: Assumption<number> = {
  value: 2.4,
  verified: false,
  reason: "仮定。人と乗用車がくぐれる高さの目安。これより低い隙間は壁として描き、ぶつかるようにした",
};

/**
 * Steepest grade a track climbs at (rise per metre): how fast a viaduct rises from the ground at its
 * end, and how a track crossing over another climbs to it.
 */
export const RAIL_GRADE: Assumption<number> = {
  value: 0.025,
  verified: false,
  reason:
    "未確認。在来線の本線の勾配の上限として一般に言われる 25‰ を置いた。鉄道に関する技術上の基準を定める省令とその解釈基準の条文は確かめていない",
};

/** Half the width a track takes on the deck (track centres are about twice this apart). */
export const TRACK_HALF: Assumption<number> = {
  value: 2,
  verified: false,
  reason:
    "仮定。在来線の線路中心間隔が約 4 m なので、その半分。地理院の 1/2,500 の鉄道中心線（線路 1 本ずつ）の隣の線との距離の分布も 3〜5 m が多い（銀座・丸の内 25 タイル、2026-12-19）",
};

/** What the deck reaches past an outer track's half: the 側道（保守通路）and the 高欄. */
export const DECK_SHOULDER: Assumption<number> = {
  value: 0.9,
  verified: false,
  reason: "仮定。複線の高架橋の幅 9〜10 m 程度になるように置いた",
};

/**
 * Tracks this far apart (or less) share one deck: the space between them is filled (the island
 * platforms of a station, about 8–10 m between the tracks).
 */
export const SHARED_DECK_REACH: Assumption<number> = {
  value: 16,
  verified: false,
  reason:
    "仮定。島式ホームを挟む線路の中心の間隔（在来線 約 9〜12 m、東京駅の新幹線ホーム 約 14〜16 m）を覆う距離",
};

/** Height of the 高欄（防音壁）on an outer edge, over rail level. */
export const PARAPET_HEIGHT: Assumption<number> = {
  value: 1.4,
  verified: false,
  reason: "未確認。高架の側壁・防音壁 1〜2 m の目安",
};

/** Distance between the columns along a track (the span of a rigid-frame viaduct). */
export const COLUMN_SPACING: Assumption<number> = {
  value: 10,
  verified: false,
  reason: "未確認。RC ラーメン高架橋の 1 径間 8〜12 m の目安",
};

/** Side of a column's square. */
export const COLUMN_SIDE: Assumption<number> = {
  value: 0.9,
  verified: false,
  reason: "未確認。高架橋の柱 0.8〜1 m 角の目安",
};

/** Distance between the 電化柱 along an outer edge, and their height over rail level. */
export const CATENARY_POLE: Assumption<{ spacing: number; height: number }> = {
  value: { spacing: 50, height: 6.5 },
  verified: false,
  reason: "未確認。架線柱の間隔 40〜60 m、トロリ線の高さ約 5 m に吊架線とはりの分を足した高さの目安",
};

/** How high a track that crosses over another goes over it (rail level to rail level). */
export const LEVEL_STEP: Assumption<number> = {
  value: 6,
  verified: false,
  reason: "未確認。下の線路の建築限界（架線を含め約 5〜6 m）と桁の分。秋葉原の総武線の高さは測っていない",
};

/** Along-track window (m, each way) the ground is averaged over before RAIL_LEVEL is added. */
export const RAIL_GROUND_SMOOTH: Assumption<number> = {
  value: 20,
  verified: false,
  reason: "仮定。地形の 15 m 格子の凸凹を床版の高さに拾わないため",
};

// ---------- 盛土（railEmbankmentPlan.ts）: a ground track (2801) above the streets beside it ----------

/**
 * When a ground track (GSI 2801 通常部) is drawn as a track on an embankment (盛土), and how
 * (railEmbankmentPlan.ts, rules E1–E3). All m.
 * - rise: the formation over the street beside it (the drawn ground at the street) from which a
 *   stretch is an embankment; fade: how far down the stretch carries on at its ends.
 * - reach: how far out from the track the street level and the embankment's foot are looked for.
 * - footTol: ground this little over the street level is the foot (where the DEM's ramp has come down).
 * - kerbGap: how far the retaining wall keeps off a street's carriageway (the 歩道 in front of it).
 * - minRun / gapFill: the shortest stretch drawn, the longest dip within one that is bridged.
 * - lift: the formation over the highest drawn ground under the tracks (the terrain stays under it).
 * - coping: the wall's top over the formation (笠木).
 * - overtop: ground this much over the formation within reach of an outside means the tracks are at a
 *   cliff's foot or in a cutting (the DEM's smoothing bled the slope onto them), not on an embankment.
 */
export const EMBANKMENT: Assumption<{
  rise: number;
  fade: number;
  reach: number;
  footTol: number;
  kerbGap: number;
  minRun: number;
  gapFill: number;
  lift: number;
  coping: number;
  overtop: number;
}> = {
  value: {
    rise: 1.5,
    fade: 0.5,
    reach: 30,
    footTol: 0.4,
    kerbGap: 3,
    minRun: 20,
    gapFill: 15,
    lift: 0.2,
    coping: 0.4,
    overtop: 1,
  },
  verified: false,
  reason:
    "仮定。rise 1.5 m は DEM の凸凹（5×5 中央値と平滑のあとで 0.5 m 前後）と区別でき、人の目の高さ近くで壁に見える高さ。reach 30 m は描いた地面の盛土の坂の幅（千葉駅東口で 15〜25 m）に余裕を見た。kerbGap 3 m は歩道 2〜2.5 m と路肩。overtop 1 m は崖下の線路（西日暮里〜田端）で平滑の滲みが施工基面を持ち上げ、反対側に 7〜8 m の壁が立ったのを除くため。実際の盛土の高さ・擁壁の位置は測っていない（千葉駅東口の描いた地面の断面だけ、2026-12-20）",
};

// ---------- 懸垂式モノレール（千葉都市モノレール）: the monorail style (railViaductStyles.ts) ----------

/**
 * A published figure (not a guess): where it was read and when. Kept apart from the Assumption values
 * so a guess is never mistaken for a measurement.
 */
export type PublicValue<T> = { readonly value: T; readonly source: string; readonly readAt: string };

/**
 * The 千葉都市モノレール's cars (mm), from the articles' infoboxes (read raw, action=raw). 0形: 全高 3,085
 * (no note of how it is measured; taken as the body's height)・車体幅 2,580・全幅 2,647 (車側灯間最大幅).
 * 1000形: 全高 4,757, measured from the top of the bogie (inside the track girder) to the underside of
 * the 振れ止め車輪, so it is not the height the car hangs below the girder; it is the upper bound of it.
 * 0形: 全長 15,400 (a car's share of the coupled set) and 車体長 14,800; 最高運転速度 65 km/h.
 */
export const MONORAIL_CAR: PublicValue<{
  /** 0形 全高 (taken as the body's height: the infobox does not say how it is measured). */
  bodyHeight: number;
  bodyWidth: number;
  maxWidth: number;
  fullHeight1000: number;
  /** 0形 全長 (a car of the 2-car set, coupled end to coupled end) and 車体長. */
  length: number;
  bodyLength: number;
  /** 0形 最高運転速度 (m/s). */
  maxSpeed: number;
}> = {
  value: {
    bodyHeight: 3.085,
    bodyWidth: 2.58,
    maxWidth: 2.647,
    fullHeight1000: 4.757,
    length: 15.4,
    bodyLength: 14.8,
    maxSpeed: 65 / 3.6,
  },
  source:
    "ja.wikipedia.org「千葉都市モノレール0形電車」の基本情報（全高 3,085 mm、測り方の注記なし・車体幅 2,580 mm・全幅 車側灯間最大幅 2,647 mm・全長 15,400 mm・車体長 14,800 mm・2両編成・最高運転速度 65 km/h）、「千葉都市モノレール1000形電車」（全高 4,757 mm、台車最上部から振れ止め車輪下面）",
  readAt: "2026-12-19",
};

/**
 * How far below the track girder's underside the car reaches (its lowest point): the 0形's 全高
 * (taken as its body's height) plus the suspension (the hanger from the bogie through the girder's slot).
 */
export const MONORAIL_HANG: Assumption<number> = {
  value: 3.6,
  verified: false,
  reason:
    "未確認。0形の全高 3,085 mm（公表値、MONORAIL_CAR。測り方の注記が無いので車体の高さと見た）に、軌道桁の下面から車体の屋根までの吊り下げ部を約 0.5 m と見て足した。1000形の全高 4,757 mm は台車の上（桁の中）から測るので、桁の中の約 1.2 m を引くと同じ程度になる。桁の中の寸法は確かめていない",
};

/** Outer width and depth of the track girder (a steel box, open at the bottom for the hangers). */
export const MONORAIL_GIRDER: Assumption<{ width: number; depth: number; slot: number }> = {
  value: { width: 2.0, depth: 1.8, slot: 0.5 },
  verified: false,
  reason:
    "未確認。軌道桁の寸法の公表値は見つからなかった（2026-12-19、Wikipedia・技報を検索）。参照写真（.qa/chiba/refs/monorail-sakaecho.jpg・monorail-jr-side.jpg）で車体幅 2.58 m と比べて、幅は車体より少し狭く、高さは幅とほぼ同じに見えたので置いた。下面の開口（吊り下げ部の通るすき間）の幅も写真からの目安",
};

/**
 * Rail level of the monorail: the girder's top over the smoothed ground. Over a street the girder
 * must be at least CLEARANCE_HEIGHT + MONORAIL_HANG + the girder's depth up (9.9 m); this is the
 * height it runs at elsewhere too, so it does not hump over each street.
 */
export const MONORAIL_LEVEL: Assumption<number> = {
  value: 12.5,
  verified: false,
  reason:
    "未確認。参照写真（栄町駅の付近、千葉駅前大通り）で軌道桁の上面が 4 階建ての屋上ほどに見えた目安。街路の上で要る 9.9 m（建築限界 4.5 m + 車の吊り下げ 3.6 m + 桁 1.8 m）より少し上",
};

/** Distance between the monorail's piers along the line (the girder's span). */
export const MONORAIL_PIER_SPACING: Assumption<number> = {
  value: 30,
  verified: false,
  reason:
    "未確認。参照写真（monorail-sakaecho.jpg・monorail-jr-side.jpg）で支柱の間が車 2 両分（約 30 m）ほどに見えた。鋼の軌道桁の支間は大阪モノレールで単純桁 最大 48 m（大阪府の資料）なので、その内に収まる",
};

/** The monorail pier: a round steel column and the cantilever arm (T 形) or beam (門形) on it. */
export const MONORAIL_PIER: Assumption<{
  column: number;
  armDepth: number;
  hanger: number;
  portalReach: number;
}> = {
  value: { column: 1.4, armDepth: 1.5, hanger: 0.4, portalReach: 18 },
  verified: false,
  reason:
    "未確認。参照写真で柱の太さは車体幅の半分ほど（約 1.4 m）、はりの高さは軌道桁と同じくらい、はりの下面と桁の上面の間に短い吊り金具。門形の脚は線路から 18 m まで（片側 2〜3 車線の街路をまたぐ）とした",
};

/** Steepest grade of the monorail (rubber tyres climb steeper than steel wheels). */
export const MONORAIL_GRADE: Assumption<number> = {
  value: 0.05,
  verified: false,
  reason:
    "未確認。ゴムタイヤのモノレールは鉄輪の在来線（25‰）より急な勾配を上る。千葉都市モノレールの最急勾配は確かめていない",
};

/**
 * How high over a railway's rail level its overhead line and poles reach: a monorail car passing over
 * a railway viaduct keeps its lowest point above this.
 */
export const RAIL_OVERHEAD: Assumption<number> = {
  value: 6.5,
  verified: false,
  reason: "未確認。CATENARY_POLE の高さ（トロリ線約 5 m + 吊架線とはり）と同じ",
};

/**
 * Between a monorail station's roof slab (the lifted 無壁舎, monorailStations.ts) and the top of the
 * girder hung from it (M4).
 */
export const STATION_ROOF_GAP: Assumption<number> = {
  value: 0.6,
  verified: false,
  reason:
    "仮定。懸垂式の駅では軌道桁が駅の屋根の骨組みから吊られる。骨組みと吊り金具の分として MONORAIL_PIER の hanger より少し大きく置いた",
};

/**
 * The paint of the monorail's girders and piers (railViaductStyles.ts MONORAIL_STYLE.finish), as vertex
 * colours (linear 0–1): the faces each get their own tone, the girder's sides grade darker toward
 * their lower edge, and each span is a little lighter or darker than the next.
 */
export const MONORAIL_PAINT: Assumption<{
  /** The girder's sides at their upper edge, and its top (dust settles on it). */
  side: readonly [number, number, number];
  top: readonly [number, number, number];
  /** The girder's underside either side of the slot, and the pier arm's underside. */
  soffit: readonly [number, number, number];
  /** The pier columns and the arm's sides. */
  pier: readonly [number, number, number];
  /** The pier columns' base, up to `baseBand` m over the ground (splash and grime). */
  pierBase: readonly [number, number, number];
  baseBand: number;
  /** How much darker a side is at its lower edge than at its upper (0–1). */
  grime: number;
  /** ± share each span (`spanLength` m along the girder) is lighter or darker by. */
  variation: number;
  spanLength: number;
}> = {
  value: {
    side: [0.5, 0.505, 0.495],
    top: [0.42, 0.42, 0.41],
    soffit: [0.28, 0.275, 0.265],
    pier: [0.5, 0.5, 0.49],
    pierBase: [0.36, 0.355, 0.345],
    baseBand: 2.6,
    grime: 0.22,
    variation: 0.07,
    spanLength: 30,
  },
  verified: false,
  reason:
    "仮定（見た目の規則）。参照写真（.qa/chiba/refs/monorail-sakaecho.jpg・monorail-jr-side.jpg・ekimae-odori-1.jpg）で、桁と支柱は明るい灰白の塗装、桁の下面は日陰で一段暗く少し茶色がかり、側面の下の縁に汚れが溜まり、支柱の足元 2〜3 m は濃い灰の帯になっていた。値は前の 0.8（白く飛んだ）から、在来線のコンクリート（0.66）より暗い所へ下げた。画面の昼の日なたの支柱の画素を JPG で測り、0.56 では 225 前後で参照写真の日なたの柱（約 195）より明るかったので 0.5 にした。スパンごとの濃淡は塗り替えの時期の違いの目安",
};

/** Bogie centre to bogie centre of a monorail car (the car is posed on the track from these two points). */
export const MONORAIL_BOGIE: Assumption<number> = {
  value: 9.0,
  verified: false,
  reason:
    "未確認。0形の台車中心間距離は記事に無かった（2026-12-19）。車体長 14.8 m（公表値）の約 6 割として置いた。曲線で車体が軌道桁からはみ出す量（弦の中点のずれ）だけに効く",
};

/**
 * How the monorail's trains run in the game (monorailTrainPlan.ts): a 2-car set every `headway` s on
 * each track, `cruise` between stations, `accel` / `decel`, a `dwell` at each station (the drawn
 * station roofs, M4), and drawn only within `near` m of the camera.
 */
export const MONORAIL_SERVICE: Assumption<{
  headway: number;
  cruise: number;
  accel: number;
  decel: number;
  dwell: number;
  near: number;
}> = {
  value: { headway: 150, cruise: 12.5, accel: 0.9, decel: 1.0, dwell: 25, near: 1200 },
  verified: false,
  reason:
    "仮定（ゲームの見せ方）。実際の運転間隔は確かめていない（昼間は 10 分前後の目安）。それでは読み込む 3×3 タイル（約 1.5 km）にほとんど車がいないので、2 分半おきに縮めた。巡航 45 km/h は最高運転速度 65 km/h（公表値、MONORAIL_CAR）より下、加減速は鉄道の常用（約 3.3〜3.6 km/h/s）の目安、停車 25 秒も目安",
};
