/**
 * The one definition of the sizes of what stands along the kerbside (kerbside.ts): the vending
 * machine, its bin, the parked bicycle and the parked cars. scripts/kerbsideSpec.ts writes it to
 * assets/kerbside/parts.json for scripts/blender/kerbside_parts.py, and the placement keeps its
 * clearances by the same numbers (tests/kerbside.test.ts compares the JSON with this object, and the
 * glb's extras with the JSON's hash).
 *
 * Model frames: +Y up, the ground at y = 0, the box's middle at x = z = 0. The vending machine and the
 * bin face the street along +Z, their backs to the wall; a bicycle and a car have their front at +Z.
 * Metres. Where the figures come from: knowledge/kerbside.md.
 */
export const KERBSIDE_SPEC = {
  /** 缶・ペットボトルの自動販売機 of the usual size (未確認: no standard fixes it). `display`: the lit window. */
  vending: {
    width: 1.0,
    depth: 0.72,
    height: 1.83,
    display: { width: 0.88, height: 0.98, y: 1.24 },
  },
  /** 空き容器の回収箱 beside the machines. */
  bin: { width: 0.4, depth: 0.45, height: 1.0 },
  /** ママチャリ on its stand, within 普通自転車's 1.9 × 0.6 m (施行規則第9条の2の2), as bicycle.glb's. */
  bicycle: { width: 0.56, length: 1.84, height: 1.05 },
  /** 軽自動車: within 3.40 × 1.48 × 2.00 m (道路運送車両法施行規則 別表第一). */
  kei: { width: 1.475, length: 3.395, height: 1.75 },
  /** car.glb's CarLow, as traffic-ai.ts parks it (a 0.92 × 2.15 m half box). */
  sedan: { width: 1.84, length: 4.3, height: 1.46 },
} as const;

/** Repository path of the JSON copy the Blender script models from. */
export const KERBSIDE_SPEC_PATH = "assets/kerbside/parts.json";
