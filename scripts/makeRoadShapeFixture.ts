// The frozen PLATEAU 歩道部 of tests/roadShape.test.ts: the 2 × 2 z16 tiles 58210–58211 × 25806–25807
// (丸の内〜有楽町, inside the 丸の内 regulation tile 14552-6451 whose lines the test builds its
// streets from), from every ward folder of a tiles directory laid out as checkRoadShape.ts reads it,
// rounded to 1e-7° (about 1 cm) and written to tests/fixtures/road-shape/sidewalks.json (歩道部) and
// roads.json (車道部・車道交差部・島).
//
// Run: pnpm exec tsx scripts/makeRoadShapeFixture.ts <tiles-dir>
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { log } from "../src/log.ts";
import { shapeInputOfTile } from "../src/world/shapeRules/plateau.ts";
import type { RoadAreaPolygon } from "../src/world/pavements.ts";
import type { SidewalkPolygon } from "../src/world/shapeRules/rules.ts";

const tilesArg = process.argv[2];
if (!tilesArg) throw new Error("usage: makeRoadShapeFixture.ts <tiles-dir>");
const tilesDir = resolve(tilesArg);
const TILES = [
  [58210, 25806],
  [58211, 25806],
  [58210, 25807],
  [58211, 25807],
] as const;
const round = (v: number) => Math.round(v * 1e7) / 1e7;
const sidewalks: SidewalkPolygon[] = [];
const roads: RoadAreaPolygon[] = [];
const sources: string[] = [];
for (const ward of (await readdir(tilesDir)).filter((d) => d.startsWith("plateau-")).toSorted()) {
  for (const [x, y] of TILES) {
    const bytes = await readFile(join(tilesDir, ward, `16-${x}-${y}.mvt`)).catch(() => null);
    if (!bytes || bytes.length === 0) continue;
    sources.push(`${ward}/16-${x}-${y}.mvt`);
    const decoded = shapeInputOfTile(new VectorTile(new Pbf(new Uint8Array(bytes))), x, y);
    for (const p of decoded.sidewalks) sidewalks.push({ rings: p.rings.map((ring) => ring.map(round)) });
    for (const p of decoded.roadAreas)
      roads.push({ kind: p.kind, rings: p.rings.map((ring) => ring.map(round)) });
  }
}
const out = join(import.meta.dirname, "..", "tests", "fixtures", "road-shape", "sidewalks.json");
await writeFile(
  out,
  `${JSON.stringify({ tiles: TILES.map(([x, y]) => `16-${x}-${y}`), sources, sidewalks })}\n`,
);
const roadsOut = join(import.meta.dirname, "..", "tests", "fixtures", "road-shape", "roads.json");
await writeFile(
  roadsOut,
  `${JSON.stringify({ tiles: TILES.map(([x, y]) => `16-${x}-${y}`), sources, roads })}\n`,
);
log("road_shape_fixture_written", { file: out, sources, polygons: sidewalks.length });
log("road_shape_fixture_written", { file: roadsOut, sources, polygons: roads.length });
