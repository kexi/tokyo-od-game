// Writes public/data/tollbooths/toll-booths.json: the 料金所 on the 23 wards' expressways, from
// OpenStreetMap (ODbL), so the game stands an entrance's ETC gate where the real booth is
// (src/world/entranceMarks.ts) and not at the assumed 38 m up the ramp.
//
// Usage: pnpm exec tsx scripts/expresswayTollBooths.ts [--out <file>] (just make-toll-booths)
//
// What is read: every node tagged barrier=toll_booth or highway=toll_gantry on a highway=motorway
// or motorway_link way in the 23 wards' box, as OSM stood at the extract public/data/expressway is
// built from (EXPECTED_EXTRACT_TIMESTAMP, Overpass "date"), so the booths and the ramps agree.
// Why Overpass and not the pinned .pbf: the pinned copy is not always at hand (it was not on the Mac
// on 2026-12-13), and the attic query gives the same state of OSM. Only id, lon and lat are kept:
// names carry the operator's (AGENTS.md), and payment tags are on 35 of 147 booths only.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EXPECTED_EXTRACT_TIMESTAMP } from "../src/expressway/extract.ts";
import { TOLL_BOOTHS_BOX, type TollBoothFile } from "../src/expressway/tollBooths.ts";
import { log } from "../src/log.ts";

const OVERPASS = "https://overpass-api.de/api/interpreter";
const DEFAULT_OUT = "public/data/tollbooths/toll-booths.json";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

type OverpassNode = { type: "node"; id: number; lat: number; lon: number; tags?: Record<string, string> };

async function main(): Promise<void> {
  const [w, s, e, n] = TOLL_BOOTHS_BOX;
  const box = `${s},${w},${n},${e}`;
  const query = [
    `[out:json][timeout:120][date:"${EXPECTED_EXTRACT_TIMESTAMP}"];`,
    `way["highway"~"^motorway(_link)?$"](${box})->.ramps;`,
    `(node(w.ramps)["barrier"="toll_booth"];node(w.ramps)["highway"="toll_gantry"];);`,
    "out body;",
  ].join("");
  const res = await fetch(OVERPASS, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ data: query }),
  });
  if (!res.ok) throw new Error(`Overpass answered ${res.status}`);
  const body = (await res.json()) as { elements: OverpassNode[] };
  const booths = body.elements
    .filter((el) => el.type === "node")
    .map((el) => ({
      id: el.id,
      lon: Math.round(el.lon * 1e7) / 1e7,
      lat: Math.round(el.lat * 1e7) / 1e7,
      kind: el.tags?.highway === "toll_gantry" ? ("gantry" as const) : ("booth" as const),
    }))
    .toSorted((a, b) => a.id - b.id);
  const file: TollBoothFile = {
    source: "OpenStreetMap contributors (ODbL 1.0)",
    osmTimestamp: EXPECTED_EXTRACT_TIMESTAMP,
    box: TOLL_BOOTHS_BOX,
    booths,
  };
  const out = arg("out") ?? DEFAULT_OUT;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(file, null, 1)}\n`);
  writeFileSync(
    join(dirname(out), "LICENSE.txt"),
    `Toll booth positions in this folder are extracted from OpenStreetMap.
© OpenStreetMap contributors — https://www.openstreetmap.org/copyright
This database is made available under the Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Source: the Overpass API (${OVERPASS}) at OSM's state of ${EXPECTED_EXTRACT_TIMESTAMP} (the replication
timestamp of the extract data/expressway is built from). Filter within ${JSON.stringify(TOLL_BOOTHS_BOX)}
(west, south, east, north): node["barrier"="toll_booth"] and node["highway"="toll_gantry"] on
way["highway"~"^motorway(_link)?$"]. Only the node id, its position and which of the two tags it has
are kept. Method: scripts/expresswayTollBooths.ts.
`,
  );
  log("toll_booths_written", {
    out,
    booths: booths.filter((b) => b.kind === "booth").length,
    gantries: booths.filter((b) => b.kind === "gantry").length,
  });
}

await main();
