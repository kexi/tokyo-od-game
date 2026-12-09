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
  /** Shortest piece a smoothed span is cut into (m), so short spans are not over-sampled. */
  smoothMinPieceM: 1.5,
  /** S1: largest turn at a point of a drawn centreline that is not a real corner. */
  maxSoftTurnDeg: 12,
  /** S3: largest change of the asphalt width (m) where one street continues as another. */
  maxWidthStepM: 3,
  /** S4: sidewalk area (m²) over a street's lanes before it counts as a violation. */
  sidewalkOnLanesM2: 1,
} as const;
