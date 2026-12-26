// just shoot-views panorama-central / just check-convergence panorama-central
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { haversineMeters } from "../../src/geo/ellipsoid.ts";
import { parseViewTable, shotKeys, type View, type ViewTable } from "./viewTable.ts";

const SOURCES = ["citylook", "kerbside", "poles", "signboards", "chiba", "roads", "trees"];
// Group sessions by their first source. A failure only costs one small table, and all the
// directions from one position share a page load (and the same traffic-free scene).
const GROUPS = {
  central: [
    "citylook-marunouchi",
    "citylook-tokyo-station",
    "citylook-suidobashi",
    "poles-marunouchi",
    "roads-marunouchi-junction",
  ],
  shinjuku: ["citylook-shinjuku", "signboards-shinjuku"],
  koenji: ["citylook-koenji", "kerbside-koenji-south"],
  lanes: ["poles-koenji", "poles-asakusa", "kerbside-setagaya", "roads-jiyugaoka-crossing"],
  trees: ["signboards-togoshi", "signboards-omotesando", "trees-omotesando", "trees-gaien", "trees-aoyama"],
  "chiba-station": ["chiba-chiba-station", "chiba-reference"],
  "chiba-street": ["chiba-sakaecho", "chiba-shops", "chiba-monorail"],
  "chiba-port": ["chiba-inohana", "chiba-port", "chiba-keisei-crossing"],
};
const RAIN = new Set(["signboards-shinjuku-lane", "chiba-ref-fujimi"]);
const HEADINGS = [0, 60, 120, 180, 240, 300];
type Site = { id: string; lat: number; lon: number };
type Cluster = { id: string; sites: Site[] };

function groundPoint(view: View) {
  const before = view.id.endsWith("-before");
  if (before) return;
  const free = view.camera === "free";
  if (free) {
    const onStreet = view.eye.ref === "ground" && view.eye.h <= 2;
    return onStreet ? view.eye : undefined;
  }
  return "at" in view ? view.at : undefined;
}

function clusters() {
  const byStart = new Map<string, Cluster>();
  const seen = new Set<string>();
  for (const source of SOURCES) {
    const file = join(import.meta.dirname, "views", source + ".json");
    const table = parseViewTable(JSON.parse(readFileSync(file, "utf8")));
    for (const session of table.sessions) {
      const before = session.id.endsWith("-before");
      if (before) continue;
      for (const view of session.views) {
        const point = groundPoint(view);
        if (!point) continue;
        const { lat, lon } = point;
        const key = [lat, lon].join(",");
        const duplicate = seen.has(key);
        if (duplicate) continue;
        seen.add(key);
        const start = session.start.join(",");
        const cluster = byStart.get(start) ?? { id: source + "-" + session.id, sites: [] };
        cluster.sites.push({ id: source + "-" + view.id, lat, lon });
        byStart.set(start, cluster);
      }
    }
  }
  return [...byStart.values()];
}

function ring(site: Site, suffix = "") {
  return HEADINGS.map((headingDeg) => ({
    id: site.id + suffix + "-" + String(headingDeg).padStart(3, "0"),
    camera: "pedestrian",
    at: { lat: site.lat, lon: site.lon, headingDeg },
  }));
}

/** Warm the next five headings, returning to the first before its real settle.
 * An --only selection may contain a partial ring. Never move to a different site. */
export function panoramaSweep(views: View[], first: View): View[] {
  const origin = first.camera === "pedestrian" && !first.target && first.at;
  const north = origin && origin.headingDeg === HEADINGS[0];
  if (!north) return [];
  const start = views.indexOf(first);
  const group = views.slice(start, start + HEADINGS.length);
  const complete =
    start >= 0 &&
    group.length === HEADINGS.length &&
    group.every(
      (v, i) =>
        v.camera === "pedestrian" &&
        !v.target &&
        v.at &&
        v.at.lat === origin.lat &&
        v.at.lon === origin.lon &&
        v.at.headingDeg === HEADINGS[i],
    );
  return complete ? [...group.slice(1), first] : [];
}

function sessions({ id, sites }: Cluster) {
  // Some original views aim *towards* the start from over 600 m away. Looking the other way
  // there would lose the street furniture (roads are loaded within about 300 m of the start).
  const groups: Site[][] = [];
  for (const site of sites) {
    const near = groups.find(([p]) => haversineMeters(p.lat, p.lon, site.lat, site.lon) <= 250);
    if (near) near.push(site);
    else groups.push([site]);
  }
  const day = groups.map((group, index) => ({
    id: id + "-" + (index + 1),
    start: [group[0].lat, group[0].lon],
    views: group.flatMap((site) => ring(site)),
  }));
  const night = sites
    .filter((site) => RAIN.has(site.id))
    .map((site) => ({
      id: site.id + "-rain",
      start: [site.lat, site.lon],
      time: "night",
      weather: "rain",
      moment: "2026-12-19T19:30:00+09:00",
      views: ring(site, "-rain"),
    }));
  return [...day, ...night];
}

export function panoramaTables(): ViewTable[] {
  const remaining = new Map(clusters().map((group) => [group.id, group]));
  const tables = Object.entries(GROUPS).map(([name, ids]) => {
    const selected = ids.flatMap((id) => {
      const group = remaining.get(id);
      if (!group) throw new Error("Missing or repeated panorama session " + id);
      remaining.delete(id);
      return sessions(group);
    });
    return parseViewTable({
      name: "panorama-" + name,
      description: "建物・小物・設備を地上 1.6 m から北起点で 60° ごとに全方位で確認する。",
      defaults: {
        moment: "2026-12-19T11:00:00+09:00",
        time: "day",
        weather: "clear",
        seed: 20261219,
        quietS: 5,
        hide: ["traffic", "pedestrians"],
      },
      sessions: selected,
    });
  });
  const unassigned = remaining.size > 0;
  if (unassigned) throw new Error("Unassigned panorama sessions: " + [...remaining.keys()].join(", "));
  return tables;
}

const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (isMain) {
  const out = join(import.meta.dirname, "..", "..", ".qa", "panorama");
  mkdirSync(out, { recursive: true });
  for (const table of panoramaTables()) {
    const file = join(out, table.name + ".json");
    writeFileSync(file, JSON.stringify(table, null, 2) + "\n");
    process.stdout.write(JSON.stringify({ file, shots: shotKeys(table).length }) + "\n");
  }
}
