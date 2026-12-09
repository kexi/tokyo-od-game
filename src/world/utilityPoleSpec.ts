/**
 * The one definition of the 配電柱 (distribution pole) the game draws and wires: its size, where each
 * wire is held, and the parts that only some poles carry. scripts/utilityPoleSpec.ts writes it to
 * assets/poles/pole.json for scripts/blender/utility_pole.py, and the game reads the wire holds from
 * here, so the model and the wires cannot drift apart (tests/utilityPoles.test.ts compares the
 * JSON with this object, and the glb's extras with the JSON's hash).
 *
 * Model frame: +Y up, ground at y = 0, the pole's axis at x = z = 0, +Z towards the carriageway (the
 * 腕金 lies across the road), the wires run along ±X. Values are metres. Where each figure comes
 * from, and which are assumptions, is in knowledge/utility-poles.md and src/world/polesAssumptions.ts.
 */
export const POLE_SPEC = {
  /** Above the ground: a 14 m コンクリート柱 (JIS A 5373) less a 2.6 m 根入れ (総務省 2005 の共用柱の図). */
  height: 11.4,
  /** 末口 (top) radius: 190 mm diameter. */
  radiusTop: 0.095,
  /** Radius at the ground: the top plus the 1/75 taper over the 11.4 m above it. */
  radiusGround: 0.171,
  /** The striped sleeve at a driver's eye (視認性 and ビラ貼り防止), from–to above the ground. */
  band: { from: 0.3, to: 2.0, stripe: 0.12, pad: 0.006 },
  /** 足場ボルト: alternating sides from this height up to the 腕金, every `pitch`. */
  steps: { from: 2.6, pitch: 0.45, length: 0.2, radius: 0.01 },
  /**
   * 高圧 (6.6 kV) 腕金 with three pin insulators. `z`: each insulator's place along the arm
   * (+ towards the road); the wire sits `insulator` above the arm.
   */
  high: { armY: 11.15, armLength: 1.8, armCentre: 0.1, insulator: 0.17, z: [-0.7, -0.2, 0.75] },
  /**
   * 低圧 (100/200 V) 単相3線: three wires held one above another (電灯用は垂直配列) on a rack on the
   * road side, 1.53 m below the 腕金 and 0.75 m tall (総務省 2005 の 14 m 共用柱の図).
   */
  low: { y: [9.62, 9.25, 8.87], z: 0.3 },
  /** 通信線 (CATV, telephone): two of the 共架 rows 0.3 m apart, the upper at 6.4 m (共架の腕金の高さ). */
  comm: { y: [6.4, 6.1], z: 0.32 },
  /** 柱上変圧器: a cylindrical tank under the 低圧 wires (上から高圧・低圧・変圧器), away from the road. */
  transformer: { y: 7.95, z: -0.45, radius: 0.24, height: 0.8 },
  /** 通信線の接続箱 (closure) hung on the upper cable, along the line from the pole. */
  closure: { y: 6.4, x: 0.7, size: [0.5, 0.22, 0.16] as const },
  /** Wire radii: 高圧 OC 60 mm², 低圧 DV/OW, 通信 cables, house 引込線. */
  wireRadius: { high: 0.007, low: 0.008, comm: 0.011, drop: 0.005 },
} as const;

export type PoleSpec = typeof POLE_SPEC;

/** Repository path of the JSON copy the Blender script models from. */
export const POLE_SPEC_PATH = "assets/poles/pole.json";
