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
  /** S6: largest departure (m) of a street's surface from the straight line through it over 28 m. */
  surfaceWaveM: 0.1,
} as const;
