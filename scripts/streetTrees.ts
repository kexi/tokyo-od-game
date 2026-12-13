// Cuts 東京都建設局「都道の街路樹」 into public/data/trees: one .bin a z14 tile (src/world/streetTreeData.ts),
// meta.json (the tiles, the species' names, the source) and LICENSE.txt. What is taken and left out:
// scripts/streetTreeSurvey.ts. The file is downloaded once into .cache/street-trees and checked against
// its SHA-256; the catalogue must still say CC BY 4.0. A SHA-256 mismatch most likely means a newer
// survey: look at what changed, then set the new one in streetTreeSurvey.ts.
//
// Run: just make-street-tree-data   (TREES_CSV=<file> reads a copy of your own instead)
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { log } from "../src/log.ts";
import { encodeTrees, TREE_ZOOM, type TreeMeta } from "../src/world/streetTreeData.ts";
import { decodeJapanese } from "./csv.ts";
import {
  readSurvey,
  tilesOf,
  TREES_CSV_SHA256,
  TREES_CSV_UPDATED,
  TREES_CSV_URL,
  TREES_DATASET_ID,
} from "./streetTreeSurvey.ts";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "public", "data", "trees");
const CACHE = join(ROOT, ".cache", "street-trees", "tokyo_gairoju.csv");
const CKAN = "https://catalog.data.metro.tokyo.lg.jp/api/3/action";

type Package = { title: string; license_id: string; organization?: { title: string } };

async function surveyFile(): Promise<Uint8Array> {
  const file = process.env.TREES_CSV ?? CACHE;
  if (!existsSync(file)) {
    const res = await fetch(TREES_CSV_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status} ${TREES_CSV_URL}`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, new Uint8Array(await res.arrayBuffer()));
  }
  const bytes = new Uint8Array(await readFile(file));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== TREES_CSV_SHA256) throw new Error(`${file}: SHA-256 ${sha256}, not ${TREES_CSV_SHA256}`);
  return bytes;
}

const res = await fetch(`${CKAN}/package_show?id=${TREES_DATASET_ID}`);
const { result } = (await res.json()) as { result: Package };
if (result.license_id !== "CC-BY-4.0")
  throw new Error(`${TREES_DATASET_ID} is under ${result.license_id} now`);

const { species, trees, counts } = readSurvey(decodeJapanese(await surveyFile()));
const tiles = tilesOf(trees);
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
let bytes = 0;
for (const [key, list] of tiles) {
  const data = encodeTrees(key, list);
  bytes += data.byteLength;
  await writeFile(join(OUT, `${key}.bin`), data);
}
const meta: TreeMeta = {
  zoom: TREE_ZOOM,
  tiles: [...tiles.keys()],
  species,
  trees: trees.length,
  source: {
    title: result.title,
    publisher: "東京都・建設局",
    license: "CC BY 4.0",
    url: `https://catalog.data.metro.tokyo.lg.jp/dataset/${TREES_DATASET_ID}`,
    sha256: TREES_CSV_SHA256,
    updated: TREES_CSV_UPDATED,
  },
};
await writeFile(join(OUT, "meta.json"), `${JSON.stringify(meta)}\n`);
await writeFile(
  join(OUT, "LICENSE.txt"),
  `The trees in this folder are made from 「都道の街路樹」 (街路樹（都道：23区）), 東京都・建設局.
クリエイティブ・コモンズ・ライセンス 表示 4.0 国際（CC BY 4.0） https://creativecommons.org/licenses/by/4.0/deed.ja
${meta.source.url}
Changed for the game (改変して利用): only the 高木 of 2 m and more, one where several stand within 0.8 m, the
columns 樹種・樹高・枝張・幹周・経度・緯度 in a binary form (src/world/streetTreeData.ts). See
scripts/streetTrees.ts.
`,
);
log("street_tree_data_written", {
  ...counts,
  trees: trees.length,
  tiles: tiles.size,
  bytes,
  species: species.length,
});
