// Land-use areas for the ground off the road (src/world/groundMaterials.ts): the OSM areas whose
// class src/world/landuseClasses.ts knows (parks, lawns, pitches, car parks, cemeteries, rail yards…),
// within the 23 wards, cut into z14 tiles under public/data/landuse.
//
// Reads the Kanto extract already on disk (.cache/osm/kanto-latest.osm.pbf, the one `just fetch-regs`
// keeps; OSM_FILE=<path.osm.pbf> for another). It does not download: Overpass and the extract's host
// are not to be hit from here for this (knowledge/ground-materials.md).
//
// Tile rows: [class, rings], class an index into LANDUSE_CLASSES, rings a list of flat
// [lon, lat, lon, lat, …] arrays (the first the outer ring, the rest holes), 6 decimals (~0.1 m).
// Each tile lists its areas largest first, so the game paints smaller ones over larger ones.
// Usage: pnpm exec tsx scripts/landuse.ts (just make-landuse)
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  readNodeCoords,
  readRelations,
  readReplicationTimestamp,
  readWays,
  readWaysById,
} from "./osm-pbf.ts";
import { LANDUSE_CLASSES, landuseClass, type LanduseClass } from "../src/world/landuseClasses.ts";
import { LANDUSE_ZOOM } from "../src/world/landuseData.ts";
import { log } from "../src/log.ts";
import { contains, joinRings, ringArea, simplify as simplifyBy, type Ring } from "./osmRings.ts";
import { regionRun, writeRegionTiles } from "./regionData.ts";

const ROOT = join(import.meta.dirname, "..", "public", "data", "landuse");
const OSM_CACHE = join(import.meta.dirname, "..", ".cache", "osm", "kanto-latest.osm.pbf");
const OSM_EXTRACT = "https://download.geofabrik.de/asia/japan/kanto-latest.osm.pbf";
/** The play regions' boxes (as scripts/regulations.ts), or the one of --region (scripts/regionData.ts). */
const RUN = regionRun();
/** Areas under this (m²) are left out: about 4 pixels of the chunk's mask (3.9 m a pixel). */
const MIN_AREA_M2 = 60;
/** Points closer than this (m) to the line through their neighbours are dropped: a third of a pixel. */
const SIMPLIFY_M = 1.2;

const Z = LANDUSE_ZOOM;
const tx = (lon: number) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const ty = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z);
};
/** 5 decimals: about 1 m, a quarter of the mask's pixel. */
const round = (v: number) => Math.round(v * 1e5) / 1e5;

type Area = { cls: LanduseClass; rings: Ring[]; area: number };

/** Whether the ring's box misses every box of the run's regions. */
function isOutside(ring: Ring): boolean {
  let minLon = Infinity,
    minLat = Infinity,
    maxLon = -Infinity,
    maxLat = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    minLon = Math.min(minLon, ring[i]);
    maxLon = Math.max(maxLon, ring[i]);
    minLat = Math.min(minLat, ring[i + 1]);
    maxLat = Math.max(maxLat, ring[i + 1]);
  }
  return RUN.regions.every(
    ({ box }) => maxLon < box.minLon || minLon > box.maxLon || maxLat < box.minLat || minLat > box.maxLat,
  );
}

const isArea = (tags: Record<string, string>) => landuseClass(tags) !== null;

async function main(): Promise<void> {
  const path = process.env.OSM_FILE ?? OSM_CACHE;
  const file = new Uint8Array(await readFile(path));
  const extract = readReplicationTimestamp(file);
  const ways = readWays(file, isArea).filter(
    (w) => w.refs.length >= 4 && w.refs[0] === w.refs[w.refs.length - 1],
  );
  const relations = readRelations(file, (t) => t.type === "multipolygon" && isArea(t));
  const memberIds = new Set<number>();
  for (const r of relations) for (const m of r.members) if (m.type === "way") memberIds.add(m.ref);
  const members = new Map(readWaysById(file, memberIds).map((w) => [w.id, w.refs]));
  const nodeIds = new Set<number>();
  for (const w of ways) for (const id of w.refs) nodeIds.add(id);
  for (const refs of members.values()) for (const id of refs) nodeIds.add(id);
  const coords = readNodeCoords(file, nodeIds);

  const toRing = (refs: number[]): Ring | null => {
    const ring: Ring = [];
    for (const id of refs) {
      const c = coords.get(id);
      if (!c) return null;
      ring.push(round(c[0]), round(c[1]));
    }
    return ring;
  };
  const areas: Area[] = [];
  const counts = { ways: 0, relations: 0, small: 0, outside: 0, broken: 0 };
  /** Keeps the outer rings inside the wards (with the holes) and says how many it kept. */
  const keep = (cls: LanduseClass, outers: Ring[], holes: Ring[]): number => {
    let kept = 0;
    const bigHoles = holes
      .filter((h) => ringArea(h) >= MIN_AREA_M2)
      .map((h) => simplifyBy(h, SIMPLIFY_M))
      .filter((h): h is Ring => h !== null);
    for (const ring of outers) {
      if (isOutside(ring)) {
        counts.outside++;
        continue;
      }
      const area = ringArea(ring);
      const outer = area >= MIN_AREA_M2 ? simplifyBy(ring, SIMPLIFY_M) : null;
      if (!outer) {
        counts.small++;
        continue;
      }
      // Only its own holes: the mask fills even–odd, so a hole of another outer ring would paint.
      const own = bigHoles.filter((h) => contains(ring, h[0], h[1]));
      areas.push({ cls, rings: [outer, ...own], area });
      kept++;
    }
    return kept;
  };
  for (const w of ways) {
    const ring = toRing(w.refs);
    const cls = landuseClass(w.tags);
    if (!ring || !cls) {
      counts.broken++;
      continue;
    }
    if (keep(cls, [ring], []) > 0) counts.ways++;
  }
  for (const r of relations) {
    const cls = landuseClass(r.tags);
    if (!cls) continue;
    const byRole = (role: string) =>
      joinRings(
        r.members
          .filter((m) => m.type === "way" && (m.role === role || (role === "outer" && m.role === "")))
          .map((m) => members.get(m.ref) ?? []),
      )
        .map(toRing)
        .filter((ring): ring is Ring => ring !== null);
    const outers = byRole("outer");
    if (outers.length === 0) {
      counts.broken++;
      continue;
    }
    if (keep(cls, outers, byRole("inner")) > 0) counts.relations++;
  }

  const tiles = new Map<string, Area[]>();
  for (const a of areas) {
    const outer = a.rings[0];
    let minLon = Infinity,
      minLat = Infinity,
      maxLon = -Infinity,
      maxLat = -Infinity;
    for (let i = 0; i < outer.length; i += 2) {
      minLon = Math.min(minLon, outer[i]);
      maxLon = Math.max(maxLon, outer[i]);
      minLat = Math.min(minLat, outer[i + 1]);
      maxLat = Math.max(maxLat, outer[i + 1]);
    }
    for (let x = tx(minLon); x <= tx(maxLon); x++) {
      for (let y = ty(maxLat); y <= ty(minLat); y++) {
        const key = `${x}-${y}`;
        const list = tiles.get(key) ?? [];
        list.push(a);
        tiles.set(key, list);
      }
    }
  }

  const byClass: Record<string, number> = {};
  for (const a of areas) byClass[a.cls] = (byClass[a.cls] ?? 0) + 1;
  const texts = new Map(
    [...tiles].map(([key, list]) => {
      const rows = list
        .toSorted((p, q) => q.area - p.area)
        .map((a) => [LANDUSE_CLASSES.indexOf(a.cls), a.rings]);
      return [key, JSON.stringify(rows)] as const;
    }),
  );
  const fetchedAt = await stat(path).then((st) => st.mtime.toISOString());
  if (RUN.only) {
    // One region's tiles into the folder, the others' left as they are (scripts/regionData.ts).
    await writeRegionTiles(ROOT, RUN.only, new Map([...texts].toSorted(([a], [b]) => a.localeCompare(b))), {
      extract,
      fetchedAt,
    });
    await writeFile(join(ROOT, "LICENSE.txt"), LICENSE);
    log("landuse_written", { tiles: tiles.size, areas: areas.length, ...counts, byClass });
    return;
  }
  await rm(ROOT, { recursive: true, force: true });
  await mkdir(ROOT, { recursive: true });
  for (const [key, text] of texts) await writeFile(join(ROOT, `${key}.json`), text);
  await writeFile(join(ROOT, "LICENSE.txt"), LICENSE);
  await writeFile(
    join(ROOT, "meta.json"),
    JSON.stringify({
      zoom: Z,
      classes: LANDUSE_CLASSES,
      tiles: [...tiles.keys()].toSorted(),
      extract,
      fetchedAt,
    }),
  );
  log("landuse_written", { tiles: tiles.size, areas: areas.length, ...counts, byClass });
}

const LICENSE = `The areas in this folder are extracted from OpenStreetMap.
© OpenStreetMap contributors — https://www.openstreetmap.org/copyright
This database is made available under the Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Source extract: ${OSM_EXTRACT} (Geofabrik). Within the play regions (the 23 wards and 千葉市中央区,
src/geo/playArea.ts; each region's extract in meta.json "regions"), the closed ways and multipolygon
relations whose tags src/world/landuseClasses.ts (landuseClass) puts in a class: leisure=park,
garden, playground, dog_park, common, nature_reserve, pitch, track, golf_course; landuse=grass,
meadow, village_green, recreation_ground, farmland, allotments, orchard, construction, brownfield,
cemetery, railway, forest; natural=grassland, wood, scrub; amenity=parking (not multi-storey,
underground or rooftop), grave_yard. Areas under ${MIN_AREA_M2} m² are left out; coordinates are
rounded to 6 decimals.
`;

await main();
