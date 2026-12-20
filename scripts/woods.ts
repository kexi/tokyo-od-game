// The woods of the play regions for their trees (src/world/woodTrees.ts): OSM's natural=wood and
// landuse=forest areas and the paths that reach into them, cut into z14 tiles under public/data/woods
// (format: src/world/woodsData.ts).
//
// Why only these two tags, not leisure=park: a park's polygon goes round lawns, plazas, ponds and
// playgrounds too; OSM maps the wooded part of a park as its own wood (亥鼻公園 is leisure=park with
// four landuse=forest ways on its slopes, 2026-12-18 extract). knowledge/wood-trees.md.
//
// Reads the Kanto extract already on disk (.cache/osm/kanto-latest.osm.pbf, the one `just fetch-regs`
// keeps; OSM_FILE=<path.osm.pbf> for another). It does not download.
// Usage: pnpm exec tsx scripts/woods.ts [--region <id>] (just make-woods)
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  readNodeCoords,
  readRelations,
  readReplicationTimestamp,
  readWays,
  readWaysById,
} from "./osm-pbf.ts";
import { WOODS_ZOOM, type WoodsTile } from "../src/world/woodsData.ts";
import { log } from "../src/log.ts";
import { contains, joinRings, ringArea, ringBox, simplify, type Ring } from "./osmRings.ts";
import { regionRun, writeRegionTiles } from "./regionData.ts";

const ROOT = join(import.meta.dirname, "..", "public", "data", "woods");
const OSM_CACHE = join(import.meta.dirname, "..", ".cache", "osm", "kanto-latest.osm.pbf");
const OSM_EXTRACT = "https://download.geofabrik.de/asia/japan/kanto-latest.osm.pbf";
const RUN = regionRun();
/** Woods under this (m²) are left out: a few trees' worth, where OSM's outline is rougher than a crown. */
const MIN_AREA_M2 = 150;
/** Points closer than this (m) to the line through their neighbours are dropped. */
const SIMPLIFY_M = 1.5;
/**
 * Paths through the woods, where nothing grows: the narrow ones people walk, and the lanes (service
 * roads, tracks) that are wider. The streets are the road graph's.
 */
const PATHS = new Set(["footway", "path", "steps", "pedestrian", "cycleway", "bridleway"]);
const LANES = new Set(["service", "track"]);

const isWood = (t: Record<string, string>) => t.natural === "wood" || t.landuse === "forest";
const Z = WOODS_ZOOM;
const tx = (lon: number) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const ty = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z);
};
/** 5 decimals: about 1 m, less than a trunk is set off its grid point (woodTrees.ts). */
const round = (v: number) => Math.round(v * 1e5) / 1e5;

/** The tile keys a box [minLon, minLat, maxLon, maxLat] touches. */
function keysOf([minLon, minLat, maxLon, maxLat]: [number, number, number, number]): string[] {
  const keys: string[] = [];
  for (let x = tx(minLon); x <= tx(maxLon); x++)
    for (let y = ty(maxLat); y <= ty(minLat); y++) keys.push(`${x}-${y}`);
  return keys;
}

/** m: how far past a wood's box a path is kept, so that a trunk by the wood's edge still sees it. */
const PATH_REACH = 8;
const grow = (
  [a, b, c, d]: [number, number, number, number],
  m: number,
): [number, number, number, number] => [a - m / 90_400, b - m / 110_950, c + m / 90_400, d + m / 110_950];
const inside = (box: [number, number, number, number], lon: number, lat: number) =>
  lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3];

/**
 * The runs of a flat line's point offsets (0, 2, 4…) whose points pass `isNear`, each with one point
 * more on both sides (the segment that leaves the box is kept whole).
 */
function stretches(line: Ring, isNear: (i: number) => boolean): number[][] {
  const n = line.length / 2;
  const out: number[][] = [];
  let run: number[] = [];
  for (let k = 0; k < n; k++) {
    if (isNear(k * 2)) {
      if (run.length === 0 && k > 0) run.push((k - 1) * 2);
      run.push(k * 2);
      continue;
    }
    if (run.length > 0) {
      run.push(k * 2);
      out.push(run);
      run = [];
    }
  }
  if (run.length > 0) out.push(run);
  return out.filter((r) => r.length >= 2);
}

const isOutside = (box: [number, number, number, number]) =>
  RUN.regions.every(
    (r) => box[2] < r.box.minLon || box[0] > r.box.maxLon || box[3] < r.box.minLat || box[1] > r.box.maxLat,
  );

async function main(): Promise<void> {
  const path = process.env.OSM_FILE ?? OSM_CACHE;
  const file = new Uint8Array(await readFile(path));
  const extract = readReplicationTimestamp(file);
  const ways = readWays(file, isWood).filter((w) => w.refs.length >= 4 && w.refs[0] === w.refs.at(-1));
  const relations = readRelations(file, (t) => t.type === "multipolygon" && isWood(t));
  const memberIds = new Set<number>();
  for (const r of relations) for (const m of r.members) if (m.type === "way") memberIds.add(m.ref);
  const members = new Map(readWaysById(file, memberIds).map((w) => [w.id, w.refs]));
  const paths = readWays(
    file,
    (t) => (PATHS.has(t.highway ?? "") || LANES.has(t.highway ?? "")) && t.area !== "yes",
  );
  const nodeIds = new Set<number>();
  for (const w of ways) for (const id of w.refs) nodeIds.add(id);
  for (const refs of members.values()) for (const id of refs) nodeIds.add(id);
  for (const w of paths) for (const id of w.refs) nodeIds.add(id);
  const coords = readNodeCoords(file, nodeIds);
  const toLine = (refs: number[]): Ring | null => {
    const out: Ring = [];
    for (const id of refs) {
      const c = coords.get(id);
      if (!c) return null;
      out.push(c[0], c[1]);
    }
    return out;
  };

  const counts = { ways: 0, relations: 0, small: 0, outside: 0, broken: 0, paths: 0 };
  const areas: Array<{ rings: Ring[]; box: [number, number, number, number]; area: number }> = [];
  const keep = (outers: Ring[], holes: Ring[]) => {
    const own = holes.map((h) => simplify(h, SIMPLIFY_M)).filter((h): h is Ring => h !== null);
    let kept = 0;
    for (const ring of outers) {
      const box = ringBox(ring);
      if (isOutside(box)) {
        counts.outside++;
        continue;
      }
      const area = ringArea(ring);
      const outer = area >= MIN_AREA_M2 ? simplify(ring, SIMPLIFY_M) : null;
      if (!outer) {
        counts.small++;
        continue;
      }
      const inner = own.filter((h) => contains(ring, h[0], h[1]));
      areas.push({ rings: [outer, ...inner].map((r) => r.map(round)), box, area });
      kept++;
    }
    return kept;
  };
  for (const w of ways) {
    const ring = toLine(w.refs);
    if (!ring) {
      counts.broken++;
      continue;
    }
    if (keep([ring], []) > 0) counts.ways++;
  }
  for (const r of relations) {
    const byRole = (role: string) =>
      joinRings(
        r.members
          .filter((m) => m.type === "way" && (m.role === role || (role === "outer" && m.role === "")))
          .map((m) => members.get(m.ref) ?? []),
      )
        .map(toLine)
        .filter((ring): ring is Ring => ring !== null);
    const outers = byRole("outer");
    if (outers.length === 0) {
      counts.broken++;
      continue;
    }
    if (keep(outers, byRole("inner")) > 0) counts.relations++;
  }

  const tiles = new Map<string, WoodsTile>();
  const tileOf = (key: string) => {
    let t = tiles.get(key);
    if (!t) tiles.set(key, (t = { areas: [], paths: [], lanes: [] }));
    return t;
  };
  // Largest first, as the landuse tiles: the order a reader meets them in does not depend on OSM's ids.
  for (const a of areas.toSorted((p, q) => q.area - p.area))
    for (const key of keysOf(a.box)) tileOf(key).areas.push(a.rings);
  // A path is kept where it runs through a wood: the stretches whose points lie within PATH_REACH of a
  // wood's box, if one of their points is inside the wood. Why not whole: a footway along a river runs
  // on for kilometres past the copse it passes, and whole lines were 5 MB of the 9.
  const boxes = areas.map((a) => ({ box: grow(a.box, PATH_REACH), outer: a.rings[0] }));
  const byTile = new Map<string, typeof boxes>();
  for (const b of boxes)
    for (const key of keysOf(b.box)) {
      const list = byTile.get(key) ?? [];
      list.push(b);
      byTile.set(key, list);
    }
  for (const w of paths) {
    const line = toLine(w.refs);
    if (!line) continue;
    const near = [...new Set(keysOf(ringBox(line)).flatMap((key) => byTile.get(key) ?? []))];
    if (near.length === 0) continue;
    const isNear = (i: number) => near.some(({ box }) => inside(box, line[i], line[i + 1]));
    const isIn = (i: number) => near.some(({ outer }) => contains(outer, line[i], line[i + 1]));
    for (const piece of stretches(line, isNear)) {
      const isThrough = piece.some((i) => isIn(i));
      if (!isThrough) continue;
      const kept = piece.flatMap((i) => [round(line[i]), round(line[i + 1])]);
      counts.paths++;
      const kind = LANES.has(w.tags.highway) ? "lanes" : "paths";
      for (const key of keysOf(ringBox(kept))) if (tiles.has(key)) tileOf(key)[kind].push(kept);
    }
  }

  const texts = new Map(
    [...tiles].toSorted(([a], [b]) => a.localeCompare(b)).map(([k, t]) => [k, JSON.stringify(t)] as const),
  );
  const fetchedAt = await stat(path).then((st) => st.mtime.toISOString());
  if (RUN.only) {
    await writeRegionTiles(ROOT, RUN.only, texts, { extract, fetchedAt });
  } else {
    await rm(ROOT, { recursive: true, force: true });
    await mkdir(ROOT, { recursive: true });
    for (const [key, text] of texts) await writeFile(join(ROOT, `${key}.json`), text);
    await writeFile(
      join(ROOT, "meta.json"),
      JSON.stringify({ zoom: Z, tiles: [...texts.keys()], extract, fetchedAt }),
    );
  }
  await writeFile(join(ROOT, "LICENSE.txt"), LICENSE);
  log("woods_written", { tiles: tiles.size, areas: areas.length, ...counts });
}

const LICENSE = `The areas and paths in this folder are extracted from OpenStreetMap.
© OpenStreetMap contributors — https://www.openstreetmap.org/copyright
This database is made available under the Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Source extract: ${OSM_EXTRACT} (Geofabrik), the time in meta.json. Within the play regions (the 23
wards and 千葉市中央区, src/geo/playArea.ts): the closed ways and multipolygon relations tagged
natural=wood or landuse=forest (areas under ${MIN_AREA_M2} m² left out, outlines simplified to
${SIMPLIFY_M} m), and the stretches of the ways tagged highway=${[...PATHS, ...LANES].join("/")} that run
through one of them.
Coordinates are rounded to 6 decimals.
`;

await main();
