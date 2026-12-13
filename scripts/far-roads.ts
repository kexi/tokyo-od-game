// Writes public/data/farlights/roads.json, the roads the far traffic's lights run along at night
// (src/world/farLights.ts, knowledge/far-lights.md), from the route and lane tiles already in
// public/data (OSM extracts): nothing is fetched. Run again after just fetch-regs, fetch-road-lanes
// or make-guide-data changed them.
// Run: just make-far-roads
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { log } from "../src/log.ts";
import { encodeFarRoad, FAR_ROADS_VERSION, type FarRoadsFile } from "../src/world/farLightsData.ts";
import { buildFarRoads } from "../src/world/farLightsRoads.ts";
import type { RouteTile } from "../src/world/guidePlan.ts";

const DATA = join(import.meta.dirname, "..", "public", "data");
const OUT = join(DATA, "farlights");

const LICENSE = `The roads in this folder are derived from ../routes and ../roadlanes, which are extracted from OpenStreetMap.
© OpenStreetMap contributors — https://www.openstreetmap.org/copyright
This database is made available under the Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Derivation (scripts/far-roads.ts): the ways of both that are the same way, joined end to end, their
points thinned (2.5 m), with the lanes each way, one-way and layer.
`;

async function tiles<T>(dir: string): Promise<T[]> {
  const names = (await readdir(join(DATA, dir))).filter((n) => /^\d+-\d+\.json$/.test(n)).toSorted();
  return Promise.all(names.map(async (n) => JSON.parse(await readFile(join(DATA, dir, n), "utf8")) as T));
}

const { roads, counts } = buildFarRoads(
  await tiles<RouteTile>("routes"),
  await tiles<number[][]>("roadlanes"),
);
const file: FarRoadsFile = { version: FAR_ROADS_VERSION, roads: roads.map(encodeFarRoad) };
const json = JSON.stringify(file);
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, "roads.json"), json);
await writeFile(join(OUT, "LICENSE.txt"), LICENSE);
log("far_roads_written", {
  ...counts,
  points: roads.reduce((n, r) => n + r.coords.length / 2, 0),
  bytes: json.length,
});
