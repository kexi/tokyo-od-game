import {
  CROSSWALK_KERB_STEP,
  KERB_HEIGHT,
  PAVEMENT_GRADE,
  PAVEMENT_WIDTH_LEAST,
} from "../../law/roadStandards";

/**
 * Limits of the street shape rules (rules.ts) and of the generation that keeps to them
 * (centreline.ts, the surface's corner joins). Not law: what a street drawn in the game must look
 * like, measured on 丸の内〜銀座 (knowledge/road-shape-rules.md).
 */
export const SHAPE_LIMITS = {
  /**
   * A turn sharper than this at a point of a GSI line is a real corner (L-shaped street, crank),
   * kept sharp; anything gentler is a digitised curve, drawn smooth. 2026-12-09, 丸の内〜銀座:
   * p90 of the turns 25°, p99 89°.
   */
  hardCornerDeg: 60,
  /** Turn per piece of a smoothed span (centreline.ts). */
  smoothTurnStepDeg: 4,
  /**
   * A smoothed span is cut into at most its chord over this many pieces (m), so short spans are not
   * over-sampled. The pieces are equal steps of the curve's parameter, so on a span whose tangents
   * were shortened (smoothMaxBulgeM) the pieces near its ends can be shorter.
   */
  smoothMinPieceM: 0.25,
  /**
   * Furthest a smoothed span may bow off the chord between two GSI points (m). A digitised curve
   * (17 m chords turning 20°) bows 0.74 m, as the circle through its points does; a long straight
   * between two slight bends would otherwise bow by metres, off the road.
   */
  smoothMaxBulgeM: 1,
  /** S1: largest turn at a point of a drawn centreline that is not a real corner. */
  maxSoftTurnDeg: 12,
  /** S3: largest change of the asphalt width (m) where one street continues as another. */
  maxWidthStepM: 3,
  /** S4: sidewalk area (m²) over a street's lanes before it counts as a violation. */
  sidewalkOnLanesM2: 1,
  /** S5: lane area (m²) off PLATEAU's road on a street it covers before it counts as a violation. */
  lanesOffCarriagewayM2: 1,
  /**
   * S6: largest departure (m) of a street's surface from the smoothest profile a road of its design
   * speed may have over 28 m: a straight line, bent no tighter than verticalCurveMinR allows.
   */
  surfaceWaveM: 0.1,
  /** S6: the window (m) the profile is fitted over, centred on each sample. */
  surfaceWindowM: 28,
  /**
   * L1: widest asphalt (m) PLATEAU measures outside a street's outer lines on one side, a 車線 of
   * 第四種第二級 (構造令 第5条, 3 m) wide: a band that wide with no line looks like a lane left out.
   * A 停車帯 (第9条, 2.5 m) and the 路肩 fit inside it.
   */
  unmarkedBandM: 3,
  /** L3: least share of a marked street's length that carries a longitudinal line. */
  markedShareMin: 0.5,
  /** L3: streets shorter than this (m) are not judged (junction to junction, all of it is the box's edge). */
  markedMinLengthM: 30,
  /**
   * L5: a street's longitudinal lines may sink under the asphalt beside them for at most this long
   * (m, summed over its lines). Half a metre: a dash is 5 m, so shorter runs are specks.
   */
  buriedLineM: 0.5,
  /** L5: spacing (m) of the probes between two of a line's vertices. */
  buriedProbeM: 0.5,
  /**
   * W2–W5, K1, K2 (sidewalkRules.ts): how far past the carriageway's edge (m) a 歩道 may start and
   * still be the street's: a 停車帯 (構造令 第9条, 2.5 m), a 路肩 (第8条, 0.5 m) and the gutter.
   */
  sidewalkReachM: 3.5,
  /** Widest 歩道 measured across (m): past it the paving is a plaza or a forecourt. */
  sidewalkWidestM: 12,
  /** W2: narrowest 歩道 (m), 移動等円滑化基準 第4条's least for now (1.5 m). */
  sidewalkLeastWidthM: PAVEMENT_WIDTH_LEAST.value,
  /** W2: a 歩道 narrower than that for this long (m) is a violation; shorter is a corner's taper. */
  sidewalkNarrowRunM: 10,
  /** W3: least share of a side of a 5.5 m street that has a 歩道; W4 judges gaps only past it. */
  sidewalkShareMin: 0.5,
  /** W4: longest break (m) in a 歩道 away from junctions and crossings (a driveway's width). */
  sidewalkGapM: 3,
  /** W5: steepest grade along a 歩道 (%), 移動等円滑化基準 第6条 where unavoidable (8 %). */
  sidewalkGradePct: Math.round(PAVEMENT_GRADE.value.along.special * 100),
  /** W5: the length (m) the grade is read over. */
  sidewalkGradeWindowM: 10,
  /** K1: lowest a 歩道's kerb stands over the carriageway (m), 移動等円滑化基準 第7条. */
  kerbLeastM: KERB_HEIGHT.value.least,
  /** K1: highest (m), the guideline's most on a bridge or in a tunnel. */
  kerbMostM: KERB_HEIGHT.value.bridge,
  /** K2: highest step (m) from a 横断歩道 onto the 歩道, 移動等円滑化基準 第9条. */
  crosswalkStepM: CROSSWALK_KERB_STEP.value,
} as const;

/**
 * 道路構造令 第 22 条 (縦断曲線の半径): the smallest radius (m) of a vertical curve at each design
 * speed (km/h), crest (凸) and sag (凹). S6 lets a street's profile bend this much in its window, so
 * a change of grade drawn as the law allows is not a wave. Speeds between rows take the slower row.
 */
export const VERTICAL_CURVE_MIN_R: ReadonlyArray<{ speed: number; crest: number; sag: number }> = [
  { speed: 20, crest: 100, sag: 100 },
  { speed: 30, crest: 250, sag: 250 },
  { speed: 40, crest: 450, sag: 450 },
  { speed: 50, crest: 800, sag: 700 },
  { speed: 60, crest: 1400, sag: 1000 },
];

/**
 * The design speed (km/h) S6 judges a street by: its posted limit (JARTIC), else by its width as the
 * statutory 60 km/h does not fit Tokyo's back streets: a GSI 幅員 of 13 m or more 50, 5.5 m or more
 * 40, narrower 30.
 */
export function designSpeed(limit: number | null, width: number): number {
  if (limit !== null) return limit;
  if (width >= 13) return 50;
  if (width >= 5.5) return 40;
  return 30;
}

/** The vertical curve radii (m) for a design speed: the row at or below it (the slowest row below 20). */
export function verticalCurveMinR(speed: number): { crest: number; sag: number } {
  let row = VERTICAL_CURVE_MIN_R[0];
  for (const r of VERTICAL_CURVE_MIN_R) if (r.speed <= speed) row = r;
  return { crest: row.crest, sag: row.sag };
}
