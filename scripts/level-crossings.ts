// The 踏切 (level crossings) of the play regions, for the game's crossings (src/world/levelCrossings.ts,
// the 道路交通法第33条 rule src/rules/street/railCrossing.ts): OpenStreetMap's railway=level_crossing
// nodes, grouped per crossing with the tracks through them and the road's line, written to
// public/data/level-crossings.json (format and rules: src/world/levelCrossingData.ts), one row per line.
//
// Why one list file and not z14 tiles: about a thousand small rows that the game wants by place for
// the streets it builds round the car, like station-plazas.json; regionData.ts's writeItemsFile keeps
// it region-aware all the same (--region <id> replaces that region's rows by their `at` and leaves the
// others' byte for byte).
//
// Reads the Kanto extract already on disk (.cache/osm/kanto-latest.osm.pbf; OSM_FILE=<path.osm.pbf>
// for another). It does not download.
// Usage: pnpm exec tsx scripts/level-crossings.ts [--region <id>] (just make-level-crossings)
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { log } from "../src/log.ts";
import {
  buildCrossings,
  compareCrossings,
  crossingClass,
  RAILWAYS,
  type LevelCrossingRow,
} from "../src/world/levelCrossingData.ts";
import { readNodeCoords, readReplicationTimestamp, readTaggedNodes, readWays } from "./osm-pbf.ts";
import { regionRun, writeItemsFile } from "./regionData.ts";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "public", "data", "level-crossings.json");
const LICENSE_OUT = join(ROOT, "public", "data", "level-crossings.LICENSE.txt");
const OSM_CACHE = join(ROOT, ".cache", "osm", "kanto-latest.osm.pbf");
const OSM_EXTRACT = "https://download.geofabrik.de/asia/japan/kanto-latest.osm.pbf";
const RUN = regionRun();

async function main(): Promise<void> {
  const started = Date.now();
  const path = process.env.OSM_FILE ?? OSM_CACHE;
  const file = new Uint8Array(await readFile(path));
  const extract = readReplicationTimestamp(file);
  const crossingNodes = readTaggedNodes(
    file,
    (t) => t.railway === "level_crossing" || t.railway === "crossing",
  ).filter((n) => RUN.isIn(n.lon, n.lat));
  const nodes = crossingNodes.filter((n) => n.tags.railway === "level_crossing");
  const footCrossings = crossingNodes.length - nodes.length;
  const ids = new Set(nodes.map((n) => n.id));
  const touches = (refs: number[]) => refs.some((r) => ids.has(r));
  const railWays = readWays(file, (t) => RAILWAYS.has(t.railway ?? ""), touches);
  const roadWays = readWays(file, (t) => t.highway !== undefined, touches);
  const wanted = new Set<number>();
  for (const w of [...railWays, ...roadWays]) for (const r of w.refs) wanted.add(r);
  const coords = readNodeCoords(file, wanted);
  const { rows, counts } = buildCrossings(nodes, railWays, roadWays, coords);

  const fetchedAt = await stat(path).then((st) => st.mtime.toISOString());
  const body = {
    source:
      "© OpenStreetMap contributors（ODbL 1.0）。Geofabrik の関東抽出（kanto-latest.osm.pbf）から遊べる範囲（23 区・千葉市中央区）の踏切（railway=level_crossing）を、通る線路と道路の線とともに抽出（scripts/level-crossings.ts）",
    extract,
    items: rows,
  };
  const written = await writeItemsFile<LevelCrossingRow>(
    OUT,
    body,
    RUN,
    (row) => row.at,
    { extract, fetchedAt },
    compareCrossings,
  );
  await writeFile(LICENSE_OUT, LICENSE);
  const classes: Record<string, number> = {};
  const barriers: Record<string, number> = {};
  for (const row of rows) {
    classes[`class${crossingClass(row)}`] = (classes[`class${crossingClass(row)}`] ?? 0) + 1;
    barriers[row.barrier ?? "untagged"] = (barriers[row.barrier ?? "untagged"] ?? 0) + 1;
  }
  log("level_crossings_written", {
    file: OUT,
    regions: RUN.regions.map((r) => r.id),
    rows: rows.length,
    inFile: written.length,
    ...counts,
    footCrossings,
    classes,
    barriers,
    durationS: Math.round((Date.now() - started) / 1000),
  });
}

const LICENSE = `The level crossings in level-crossings.json are extracted from OpenStreetMap.
© OpenStreetMap contributors — https://www.openstreetmap.org/copyright
This database is made available under the Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Source extract: ${OSM_EXTRACT} (Geofabrik), the time in the file's "extract". Within the play regions
(the 23 wards and 千葉市中央区, src/geo/playArea.ts): the nodes tagged railway=level_crossing on a
railway way (rail, light_rail, narrow_gauge, subway, preserved; tram-only crossings left out) and a
highway way, grouped per crossing (nodes on one road way within 30 m), with each track's line 15 m
either side of its node, the road's line 12 m either side of the crossing's middle, and the tags
crossing:barrier, crossing:light, crossing:bell, crossing:supervision (supervised), railway, tracks,
gauge and electrified. Operators and names are not kept.
See scripts/level-crossings.ts and src/world/levelCrossingData.ts for the exact rules.
Coordinates are rounded to 6 decimals.
`;

await main();
