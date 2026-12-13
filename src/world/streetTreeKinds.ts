/**
 * What each of the survey's species (public/data/trees/meta.json, 樹種 as the surveyors wrote it) looks
 * like in the game: one of six crown shapes (public/models/street_trees.glb) and one of thirteen ways
 * of going through the year (streetTreeSeason.ts). The survey says neither: the table is by the
 * species' usual habit as a street tree in Tokyo, pruned narrow (streetTreeAssumptions.ts
 * SPECIES_TABLE).
 */

/** 円錐形・箒形・丸形・小高木・傘形・枝垂れ. */
export type TreeForm = "cone" | "vase" | "round" | "small" | "umbrella" | "weeping";
export const TREE_FORMS: readonly TreeForm[] = ["cone", "vase", "round", "small", "umbrella", "weeping"];

export type LeafKind =
  | "ginkgo"
  | "zelkova"
  | "plane"
  | "red"
  | "yellow"
  | "dogwood"
  | "cherry"
  | "magnolia"
  | "crape"
  | "willow"
  | "evergreen"
  | "camphor"
  | "conifer";

export type TreeKind = { form: TreeForm; leaf: LeafKind };

/** Read in order, the first that matches the name wins; null: no model (palms, bamboo), left out. */
const TABLE: ReadonlyArray<[RegExp, TreeForm, LeafKind] | [RegExp, null]> = [
  [/シュロ|ジュロ|ビロウ|ヤシ|モウソウ|ユッカ|キミガヨラン/, null],
  // Names that hold another's: before it.
  [/シデコブシ/, "cone", "magnolia"],
  [/ナツツバキ/, "small", "yellow"],
  [/アメリカガシワ/, "round", "red"],
  [/イチョウ/, "cone", "ginkgo"],
  [/シダレヤナギ/, "weeping", "willow"],
  [/ヤナギ/, "round", "willow"],
  [/シダレザクラ/, "weeping", "cherry"],
  [/ザクラ|サクラ|さくら|ヨシノ|ヨウコウ/, "umbrella", "cherry"],
  [/モモ属|ハナモモ|ホウキモモ|テルテモモ|アンズ|スモモ|リンゴ|カイドウ/, "small", "cherry"],
  [/ケヤキ/, "vase", "zelkova"],
  [/ニレ|エノキ|ムクノキ|シデ/, "vase", "yellow"],
  [/常緑ヤマボウシ|リョクヤマボウシ/, "small", "evergreen"],
  [/ハナミズキ|ヤマボウシ|サンシュユ/, "small", "dogwood"],
  [/サルスベリ/, "small", "crape"],
  [/タイサンボク|オガタマ|ガンショウ|シャクナゲ|モクレンモドキ/, "round", "evergreen"],
  [/コブシ|モクレン|マグノリア|ワダスメモリー/, "cone", "magnolia"],
  [/スズカケ|プラタナス/, "round", "plane"],
  [/フウ|カエデ|モミジ|ハナノキ|ナンキンハゼ|ハゼノキ|ナナカマド|ニシキギ/, "cone", "red"],
  [/ユリノキ|カツラ/, "cone", "yellow"],
  [/メタセコイア/, "cone", "zelkova"],
  [/クスノキ|ニッケイ/, "round", "camphor"],
  [/マツ|スギ|ヒノキ|ビャクシン|イブキ|ヒバ|マキ|トウヒ|サワラ|カヤ|モミノキ|クレスト/, "cone", "conifer"],
  [
    /マテバシイ|ヤマモモ|ホルトノキ|モチ|モッコク|ガシ|カシ|かし|スダジイ|シイノキ|イスノキ|サンゴジュ|ユズリハ|タブ|シマトネリコ|ソヨゴ|シロダモ|モクセイ|キンモク|ビワ|カクレミノ|ナナミノキ|ゲッケイジュ/,
    "round",
    "evergreen",
  ],
  [
    /ツバキ|サザンカ|トキワマンサク|シャリンバイ|ナツミカン|ユズ|カナメモチ|サカキ|キョウチクトウ|ツゲ|トベラ|マサキ|シキミ|クチナシ|ヒイラギ|ロドレイア|フェイジョア|アカシア$/,
    "small",
    "evergreen",
  ],
  [
    /アオギリ|エンジュ|ボダイジュ|シナノキ|トチノキ|コナラ|クヌギ|イギリスナラ|センダン|モクゲンジ|ニワウルシ|アカシア/,
    "round",
    "yellow",
  ],
  [
    /ウメ|コウバイ|ムクゲ|エゴノキ|ハクウンボク|ザイフリボク|ヒトツバタゴ|ヒメシャラ|ザクロ/,
    "small",
    "yellow",
  ],
];

/** The kind of a species the table has no line for: a round crown that turns yellow. */
const OTHER: TreeKind = { form: "round", leaf: "yellow" };

/** Null for what has no model. `known` is false where the table has no line of its own. */
export function treeKindOf(species: string): { kind: TreeKind | null; known: boolean } {
  const line = TABLE.find(([name]) => name.test(species));
  if (!line) return { kind: OTHER, known: false };
  const [, form, leaf] = line;
  return { kind: form && leaf ? { form, leaf } : null, known: true };
}
