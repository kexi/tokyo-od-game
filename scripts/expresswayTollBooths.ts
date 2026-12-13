// Writes public/data/tollbooths/toll-booths.json: the 料金所 on the 23 wards' expressways, from
// OpenStreetMap (ODbL), so the game stands an entrance's ETC gate where the real booth is
// (src/world/entranceMarks.ts) and not at the assumed 38 m up the ramp.
//
// Usage: pnpm exec tsx scripts/expresswayTollBooths.ts [--pbf <path>] [--out <file>] [--accept-extract]
// (just make-toll-booths)
//
// What is read: every node tagged barrier=toll_booth or highway=toll_gantry on a highway=motorway
// or motorway_link way in the 23 wards' box, from the extract public/data/expressway is built from
// (the pinned copy .cache/osm/kanto-<timestamp>.osm.pbf, src/expressway/extract.ts), so the booths and
// the ramps agree. Another extract stops the script unless --accept-extract. Only id, lon, lat and the
// kind are kept: names carry the operator's (AGENTS.md), and payment tags are on 35 of 147 booths only.
//
// Why not the public Overpass API: it is not a dependable source for a script (on 2026-12-13 it
// refused the Mac's queries outright). The file of 2026-12-13 was made from an Overpass answer saved
// before that, for the same timestamp and filter (knowledge/expressway-entrance-marks.md).
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { EXPECTED_EXTRACT_TIMESTAMP, pinnedExtractName } from "../src/expressway/extract.ts";
import { TOLL_BOOTHS_BOX, type TollBoothFile } from "../src/expressway/tollBooths.ts";
import { log } from "../src/log.ts";
import { readReplicationTimestamp, readTaggedNodes, readWays } from "./osm-pbf.ts";

const DEFAULT_OUT = "public/data/tollbooths/toll-booths.json";
const PINNED = join(import.meta.dirname, "..", ".cache", "osm", pinnedExtractName());
const MOTORWAY = /^motorway(_link)?$/;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const isTollNode = (tags: Record<string, string>) =>
  tags.barrier === "toll_booth" || tags.highway === "toll_gantry";

async function main(): Promise<void> {
  const path = arg("pbf") ?? PINNED;
  const file = new Uint8Array(await readFile(path));
  const timestamp = readReplicationTimestamp(file);
  const isPinned = timestamp === EXPECTED_EXTRACT_TIMESTAMP;
  if (!isPinned && !process.argv.includes("--accept-extract")) {
    throw new Error(
      `${path} is OSM of ${timestamp}, not ${EXPECTED_EXTRACT_TIMESTAMP} (--accept-extract to use it)`,
    );
  }
  const [w, s, e, n] = TOLL_BOOTHS_BOX;
  const candidates = readTaggedNodes(file, isTollNode).filter(
    (node) => node.lon >= w && node.lon <= e && node.lat >= s && node.lat <= n,
  );
  const ids = new Set(candidates.map((node) => node.id));
  // Only the nodes on an expressway's way (a booth of a car park or a private road is not one).
  const onMotorway = new Set<number>();
  const ways = readWays(
    file,
    (tags) => MOTORWAY.test(tags.highway ?? ""),
    (refs) => refs.some((ref) => ids.has(ref)),
  );
  for (const way of ways) for (const ref of way.refs) if (ids.has(ref)) onMotorway.add(ref);
  const booths = candidates
    .filter((node) => onMotorway.has(node.id))
    .map((node) => ({
      id: node.id,
      lon: Math.round(node.lon * 1e7) / 1e7,
      lat: Math.round(node.lat * 1e7) / 1e7,
      kind: node.tags.highway === "toll_gantry" ? ("gantry" as const) : ("booth" as const),
    }))
    .toSorted((a, b) => a.id - b.id);
  const out = arg("out") ?? DEFAULT_OUT;
  const data: TollBoothFile = {
    source: "OpenStreetMap contributors (ODbL 1.0)",
    osmTimestamp: timestamp ?? "unknown",
    box: TOLL_BOOTHS_BOX,
    booths,
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(data, null, 1)}\n`);
  writeFileSync(join(dirname(out), "LICENSE.txt"), licence(data.osmTimestamp));
  log("toll_booths_written", {
    out,
    booths: booths.filter((b) => b.kind === "booth").length,
    gantries: booths.filter((b) => b.kind === "gantry").length,
  });
}

function licence(timestamp: string): string {
  return `Toll booth positions in this folder are extracted from OpenStreetMap.
© OpenStreetMap contributors — https://www.openstreetmap.org/copyright
This database is made available under the Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Source: OSM as of ${timestamp} (the replication timestamp of the Geofabrik Kanto extract
data/expressway is built from). Filter within ${JSON.stringify(TOLL_BOOTHS_BOX)} (west, south, east, north):
node["barrier"="toll_booth"] and node["highway"="toll_gantry"] on way["highway"~"^motorway(_link)?$"].
Only the node id, its position and which of the two tags it has are kept.
Method: scripts/expresswayTollBooths.ts.
`;
}

await main();
