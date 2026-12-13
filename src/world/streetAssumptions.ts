import type { Assumption } from "../expressway/assumptions";

/**
 * Values the street cross-section (laneChange.ts, regulations.ts osmLaneMatcher), the matching of
 * JARTIC 81 (regulations.ts) and the street markings (roadMarkings.ts) need that no statute fixes, kept apart from src/law/roadStandards.ts
 * in the form of src/expressway/assumptions.ts: every entry says `verified: false` and why it is
 * what it is (tests/roadSection.test.ts checks). When a real figure is found, change the value,
 * cite it, and move it to roadStandards.ts.
 */

/** GSI 幅員 from which, with no OSM width, the 幅員 is taken to hold a 歩道 on each side. */
export const PAVED_FROM: Assumption<number> = {
  value: 13,
  verified: false,
  reason:
    "未確認。地理院の rnkWidth 3（13〜19.5 m）以上。幅員は道路縁から道路縁で、第四種の道路は各側に歩道を設ける（構造令 第11条）という読みと、丸の内で PLATEAU の歩道が地理院の幅員の内側に入る区間があること（knowledge/sidewalks-and-footbridges.md）から置いた。区間ごとには確かめていない",
};

/** Narrowest lane a count from JARTIC or OSM is squeezed to before a lane is dropped. */
export const NARROWEST_LANE: Assumption<number> = {
  value: 2.75,
  verified: false,
  reason:
    "未確認。構造令 第5条第4項の小型道路の車線幅 2.75 m を、普通道路の車線を詰める下限に流用した。地理院の幅員の粗さ（区分の代表値）を吸収するための値で、法令の下限ではない",
};

/** A JARTIC count needing more than this a lane for one direction is read as both directions' total. */
export const JARTIC_TOTAL_TEST: Assumption<number> = {
  value: 3,
  verified: false,
  reason:
    "未確認。JARTIC の「車両通行帯数」が片側か両側の合計かは仕様に無い。片側に 3 m／車線で収まらなければ合計とみなす、という P2 以前からの判定",
};

/** Most lanes a direction is given for a JARTIC section listed with its count blank. */
export const JARTIC_BLANK_MOST: Assumption<number> = {
  value: 4,
  verified: false,
  reason: "未確認。台数が空欄の車両通行帯は 2 以上で、幅員から 2〜4 と置く（P2 以前からの判定）",
};

/** Widest 中央帯 taken from the gap between a divided road's two OSM ways. */
export const MEDIAN_MOST: Assumption<number> = {
  value: 8,
  verified: false,
  reason:
    "未確認。並木や副道のある大通りの島は車道の中央帯より広い。8 m を超える間隔は中央帯ではなく島や歩道とみなして打ち切る",
};

/** How much farther than half the GSI 幅員 a one-way OSM way (one carriageway) may lie. */
export const OSM_ONEWAY_REACH: Assumption<number> = {
  value: 3,
  verified: false,
  reason:
    "未確認。中央分離帯のある道の上下線は OSM で別々の線になり、地理院の中心線から幅員の 1/4 前後離れる。半幅＋3 m までを同じ道とみなした（両方向の way は JARTIC と同じ 6 m）",
};

/**
 * How far from a 両方向 JARTIC 81 (普通自転車歩道通行可) line a ground street of 5.5 m and more still
 * takes it, where no 81 line lies within the usual reach (regulations.ts applyRegulations).
 */
export const WHOLE_ROAD_81_REACH: Assumption<number> = {
  value: 22,
  verified: false,
  reason:
    "未確認。JARTIC の 81 の両方向の行は上下線と地下道をまとめた中心線 1 本で、上下分離の道の地上の車道は線から 7〜20 m 離れる（京橋二丁目の昭和通りで最大 19.9 m、届き max(6, 幅員/2 + 2) の 6.5 m では付かなかった）。20 m では余裕が 0.1 m、20〜25 m の帯では線の反対側にも車道がある割合が約 2 割に落ちるので 22 m。LineGrid は 25 m 格子の 3×3 しか見ないので 25 m を超えられない。並走する別の道に付く過剰一致は幾何の目安で 13 % 前後（地図の正解は無い）。片側の行には使わない（片側の行は自分の側の車道の上に描かれ、上下線をまとめた線ではない）",
};

/**
 * Width a lane is counted at when a street's lanes are estimated from PLATEAU's carriageway (no
 * JARTIC or OSM count): 第四種第二級 (構造令 第5条第4項, 3 m), the narrower class, so a carriageway
 * is not read as more lanes than it holds at the lanes it is drawn with (3.25 m where there is room).
 */
export const COUNTED_LANE: Assumption<number> = {
  value: 3,
  verified: false,
  reason:
    "未確認。車線数を PLATEAU の車道幅から推定するときの 1 車線の幅。構造令 第5条第4項の第四種第二級の 3 m（第一級は 3.25 m）。どちらの級かを決めるデータが無いので、車線を多く数えすぎない方の値を置いた",
};

/**
 * Whether the estimate from PLATEAU's carriageway leaves room for a 停車帯 (構造令 第9条, 2.5 m) on
 * each direction's left before it counts lanes.
 */
export const PARKING_BAND_RESERVED: Assumption<boolean> = {
  value: true,
  verified: false,
  reason:
    "未確認。けいさんの決定（2026-12-12、道路と車線の作り直し）。丸の内〜銀座 25 タイルで、幅に対して車線が足りない 703 区間のうち 598 区間が PLATEAU の幅 7〜9 m の一方通行で、停車帯を見込まないとその多くが 2 車線になる。銀座の 8 m 前後の一方通行は 1 車線と停車・荷さばきの帯が多いという見立てによる（区間ごとには確かめていない）",
};

/** ◇ (210)'s outline width. */
export const DIAMOND_LINE: Assumption<number> = {
  value: 0.2,
  verified: false,
  reason:
    "未確認。標識令 別表第六の 210 の図（175 画素）で線の寸法が 0.20 と読めるが不鮮明。図の同心の輪郭は外形を示す線とみて一重で描く",
};

/** ◇ (210)'s length along the road. */
export const DIAMOND_LENGTH: Assumption<number> = {
  value: 3,
  verified: false,
  reason: "未確認。別表第六の図の数字が潰れて読めない（図の比は幅 1.5 m の約 2 倍）。P2 以前の値のまま",
};

/** 横断歩道 (201)'s depth along the road. */
export const CROSSWALK_DEPTH: Assumption<number> = {
  value: 4,
  verified: false,
  reason: "未確認。別表第六の図に寸法が無い（幅は公安委員会が決める）。都市部で見かける 4 m を置いた",
};

/**
 * How far past a street's 歩道 edge (sidewalkEdge: half the wider of the GSI carriageway and PLATEAU's
 * LOD2 車道部, m) a 横断歩道's cut-down stays flat at the 2 cm step (kerb.ts, kerbCutDowns.ts), before
 * it rises back at 5 %. The guideline asks for a flat part of 1.5 m where a wheelchair turns.
 */
export const CUT_DOWN_FLAT: Assumption<number> = {
  value: 3,
  verified: false,
  reason:
    "未確認。道路の移動等円滑化整備ガイドラインの、横断歩道に接する歩道の平たん部 1.5 m に、地理院の道の線と PLATEAU の歩道のずれ（丸の内で 1 m ほど）を見込んで 1.5 m を足した。歩道の奥行きが 3 m ほどまでなら、横断歩道の前は奥まで下がる",
};

/**
 * 視覚障害者誘導用ブロック at a 横断歩道's end (tactilePaving.ts): how far the 点状ブロック's row stands
 * back from where the 歩道 begins on the crossing's line (m), how many rows of 30 cm blocks, how far
 * along the street either side of the crossing's centre they reach (m), and how many 線状ブロック lead
 * from them into the 歩道.
 */
export const CROSSING_TACTILE: Assumption<{
  setBack: number;
  rows: number;
  halfWidth: number;
  guide: number;
}> = {
  value: { setBack: 0.3, rows: 2, halfWidth: 1.05, guide: 4 },
  verified: false,
  reason:
    "未確認。大田区「福祉のまちづくり整備ガイドライン（区道編）」第5章: 点状ブロックは歩車道境界から 30 cm 程度離す、横断歩道の両側 1 m には敷かない（4 m の横断歩道で 2 m ほど、30 cm 角 7 枚）、横断歩道へ誘導する線状ブロックは 4 枚程度。列数は国のガイドライン（道路の移動等円滑化に関するガイドライン）の点状ブロックの幅 約 60 cm から 2 列とした",
};

/** All entries, for the test that each says it is unverified and why. */
export const STREET_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  PAVED_FROM,
  NARROWEST_LANE,
  COUNTED_LANE,
  PARKING_BAND_RESERVED,
  JARTIC_TOTAL_TEST,
  JARTIC_BLANK_MOST,
  MEDIAN_MOST,
  OSM_ONEWAY_REACH,
  WHOLE_ROAD_81_REACH,
  DIAMOND_LINE,
  DIAMOND_LENGTH,
  CROSSWALK_DEPTH,
  CUT_DOWN_FLAT,
  CROSSING_TACTILE,
};
