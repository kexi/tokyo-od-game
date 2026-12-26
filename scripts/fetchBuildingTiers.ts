import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

// Reproducible input list, independent of the runtime selection criteria.
// A new district needs the matching two editions and a search area only.
const surveys = [
  {
    lat: 35.6813763,
    lon: 139.7660621,
    radius: 380,
    cities: [
      {
        code: "13101",
        lod1: "https://assets.cms.plateau.reearth.io/assets/3f/e07412-5455-40c0-9f64-2ac43086a209/13101_chiyoda-ku_pref_2025_citygml_1_op_bldg_3dtiles_13101_chiyoda-ku_lod1/tileset.json",
        lod2: "https://assets.cms.plateau.reearth.io/assets/28/07d0a1-b6be-46ef-bd87-4f0683b5ef6e/13101_chiyoda-ku_pref_2025_citygml_1_op_bldg_3dtiles_13101_chiyoda-ku_lod2/tileset.json",
      },
      {
        code: "13102",
        lod1: "https://assets.cms.plateau.reearth.io/assets/cf/ccca91-acfc-4e01-b114-a56f63c2cd6b/13102_chuo-ku_pref_2025_citygml_1_op_bldg_3dtiles_13102_chuo-ku_lod1/tileset.json",
        lod2: "https://assets.cms.plateau.reearth.io/assets/09/83a3f6-6605-477c-84dc-a973008b5a27/13102_chuo-ku_pref_2025_citygml_1_op_bldg_3dtiles_13102_chuo-ku_lod2/tileset.json",
      },
    ],
  },
];

type Tile = {
  children?: Tile[];
  transform?: number[];
  boundingVolume: { region: number[] };
  content?: { uri: string };
};
const cache = process.argv[2];
mkdirSync(cache, { recursive: true });
async function cached(url: URL, file: string) {
  const path = join(cache, file);
  if (!existsSync(path)) {
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`${file} returned ${response.status}`);
    writeFileSync(path, new Uint8Array(await response.arrayBuffer()));
  }
  return path;
}

function* leaves(tile: Tile): Generator<Tile> {
  if (tile.transform) throw new Error("Transformed tiles need a matching local frame");
  if (!tile.children?.length) yield tile;
  else for (const child of tile.children) yield* leaves(child);
}

for (const { lat, lon, radius, cities } of surveys)
  for (const city of cities) {
    for (const lod of ["lod1", "lod2"] as const) {
      const prefix = `${lod}-${city.code}`;
      const path = await cached(new URL(city[lod]), prefix + ".json");
      const { root } = JSON.parse(readFileSync(path, "utf8"));
      let count = 0;
      for (const tile of leaves(root)) {
        const [w, s, e, n] = tile.boundingVolume.region.map((r) => (r * 180) / Math.PI);
        const dx = Math.max(0, lon - e, w - lon) * 111320 * Math.cos((lat * Math.PI) / 180);
        const dz = Math.max(0, lat - n, s - lat) * 111000;
        const outside = Math.round(Math.hypot(dx, dz)) > radius;
        if (outside) continue;
        const uri = tile.content?.uri;
        if (!uri || !/^data\/data\d+\.b3dm$/.test(uri)) throw new Error("Expected a terminal b3dm tile");
        await cached(new URL(uri, city[lod]), prefix + "-" + basename(uri));
        count++;
      }
      process.stdout.write(JSON.stringify({ prefix, count }) + "\n");
    }
  }
