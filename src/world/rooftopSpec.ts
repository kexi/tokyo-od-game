/**
 * The one definition of the things standing on the roofs (屋上の設備): the size of each part of
 * public/models/rooftop_parts.glb. scripts/rooftopSpec.ts writes it to assets/rooftops/parts.json for
 * scripts/blender/rooftop_parts.py, and the game places by the same sizes (rooftopPlan.ts), so a part
 * cannot be drawn wider than the room it was given (tests/rooftops.test.ts compares the JSON with this
 * object, the glb's extras with the JSON's hash, and the glb's bounds with the sizes).
 *
 * Model frame: +Y up, the roof at y = 0, the part centred on x = z = 0, its long side along X, its
 * front (door, service side) to +Z. `size` is [x, height, z] in metres and bounds everything the part
 * draws. None of these is a survey: typical sizes, listed as assumptions in knowledge/rooftops.md.
 */
export const ROOFTOP_PARTS = {
  /** 階段室: the stair's head with its door, on a small building. */
  stair: { node: "StairHead", size: [2.3, 2.6, 3.4] },
  /** 昇降機塔・機械室: a lift machine room with the stair's head, louvres and a ladder. */
  machine: { node: "MachineRoom", size: [5.6, 4.2, 4.6] },
  /** 高置水槽: a panelled FRP tank on a steel stand. */
  tank: { node: "WaterTank", size: [2.2, 2.4, 1.7] },
  /** キュービクル式高圧受電設備. */
  cubicle: { node: "Cubicle", size: [3.2, 2.4, 1.7] },
  /** ビル用マルチエアコンの室外機 (top fans), three on one base. */
  acLarge: { node: "AcLarge", size: [3.9, 1.85, 0.9] },
  /** 店舗・事務所用の室外機 (two side fans), two on one base. */
  acSmall: { node: "AcSmall", size: [2.1, 1.5, 0.45] },
  /** 冷却塔 (角形, one fan on top). */
  cooling: { node: "CoolingTower", size: [3.0, 2.9, 2.4] },
  /** 屋上広告の骨組み: the steel frame with no face on it (no shop, no lettering). */
  billboard: { node: "BillboardFrame", size: [6.0, 4.2, 1.5] },
  /** 手すり: one module between two posts' middles; scaled along X to fit the edge. */
  rail: { node: "Rail", size: [4.0, 1.1, 0.08] },
  /** パラペット (the low wall round a flat roof) with its 笠木; scaled along X to the edge. */
  parapet: { node: "Parapet", size: [1.0, 0.45, 0.2] },
} as const satisfies Record<string, { node: string; size: readonly [number, number, number] }>;

export type RooftopPart = keyof typeof ROOFTOP_PARTS;
export const ROOFTOP_PART_NAMES = Object.keys(ROOFTOP_PARTS) as RooftopPart[];

/** Repository path of the JSON copy the Blender script models from. */
export const ROOFTOP_SPEC_PATH = "assets/rooftops/parts.json";
