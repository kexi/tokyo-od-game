import type { TreeForm } from "./streetTreeKinds";

/**
 * The sizes public/models/street_trees.glb is modelled to: written to assets/trees/forms.json for
 * scripts/blender/street_trees.py (just make-street-tree-model) and read here by the game, which
 * scales each tree from them to the survey's own height and spread.
 *
 * Why these: about the median 樹高 and 枝張 of each form's species in the survey (イチョウ 10 × 3 m,
 * ケヤキ 12 × 7, スズカケノキ 8 × 3, ハナミズキ 4 × 2, サクラ 6.5 × 5.5), so that most trees are scaled
 * little and evenly.
 */
export type FormSpec = {
  /** m, ground to the top of the crown. */
  height: number;
  /** m, the crown's diameter. */
  spread: number;
  /** m, ground to the lowest leaves. */
  crownBase: number;
  /** m, the trunk's radius at the ground. */
  trunk: number;
};

export const TREE_SPEC: Record<TreeForm, FormSpec> = {
  cone: { height: 10, spread: 3.6, crownBase: 2.8, trunk: 0.17 },
  vase: { height: 12, spread: 7, crownBase: 3.4, trunk: 0.22 },
  round: { height: 8, spread: 3.8, crownBase: 2.6, trunk: 0.16 },
  small: { height: 4.5, spread: 2.6, crownBase: 1.6, trunk: 0.06 },
  umbrella: { height: 7, spread: 6, crownBase: 2.3, trunk: 0.15 },
  weeping: { height: 6, spread: 4, crownBase: 1.9, trunk: 0.12 },
};

/**
 * 植樹桝: the square of soil and its low kerb round the trunk (m).
 */
export const TREE_PIT = { side: 1.2, kerb: 0.1, rise: 0.05 } as const;

/**
 * The first number of the model's second UV: wood is 0, the fine twigs and the pit have these, a leaf card its turn
 * to fall, from `leafFrom` to 1. The shader tells them apart half-way (Draco rounds them by 1e-4).
 */
export const TREE_MARKS = { twig: -0.4, pit: -1, leafFrom: 0.04 } as const;

/** Node name of a form's mesh at a level of detail: `Cone0` near, `Cone1` middle, `Cone2` far. */
export const treeNode = (form: TreeForm, lod: 0 | 1 | 2): string =>
  `${form[0].toUpperCase()}${form.slice(1)}${lod}`;

/** The planting pit's node: one for every tree, along its street and as large as it is, whatever the tree's scale. */
export const PIT_NODE = "Pit";

export const TREE_SPEC_PATH = "assets/trees/forms.json";
