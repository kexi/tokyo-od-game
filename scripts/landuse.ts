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

const ROOT = join(import.meta.dirname, "..", "public", "data", "landuse");
const OSM_CACHE = join(import.meta.dirname, "..", ".cache", "osm", "kanto-latest.osm.pbf");
const OSM_EXTRACT = "https://download.geofabrik.de/asia/japan/kanto-latest.osm.pbf";
/** The 23 wards with a margin (as scripts/regulations.ts). */
const BBOX = { minLat: 35.48, maxLat: 35.84, minLon: 139.55, maxLon: 139.93 };
/** Areas under this (m²) are left out: a few pixels of the chunk's mask at most. */
const MIN_AREA_M2 = 30;
const M_PER_DEG_LAT = 110_950;
const M_PER_DEG_LON = 90_400;

const Z = LANDUSE_ZOOM;
const tx = (lon: number) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const ty = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z);
};
const round = (v: number) => Math.round(v * 1e6) / 1e6;

type Ring = number[];
type Area = { cls: LanduseClass; rings: Ring[]; area: number };

/** Shoelace area of a flat lon/lat ring, in m² (equirectangular at Tokyo's latitude). */
function ringArea(ring: Ring): number {
  let sum = 0;
  const n = ring.length / 2;
  for (let i = 0, k = n - 1; i < n; k = i++) {
    sum += ring[k * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[k * 2 + 1];
  }
  return (Math.abs(sum) / 2) * M_PER_DEG_LAT * M_PER_DEG_LON;
}

/**
 * Closed rings from a multipolygon's member ways: ways joined end to end (either way round) until
 * they close. Open leftovers (members cut off by the extract's edge) are dropped.
 */
function joinRings(ways: number[][]): number[][] {
  const left = ways.filter((w) => w.length >= 2).map((w) => [...w]);
  const rings: number[][] = [];
  while (left.length > 0) {
    const ring = left.pop() as number[];
    let isGrowing = true;
    while (ring[0] !== ring[ring.length - 1] && isGrowing) {
      isGrowing = false;
      const end = ring[ring.length - 1];
      for (let i = 0; i < left.length; i++) {
        const w = left[i];
        const piece = w[0] === end ? w : w[w.length - 1] === end ? w.toReversed() : null;
        if (!piece) continue;
        ring.push(...piece.slice(1));
        left.splice(i, 1);
        isGrowing = true;
        break;
      }
    }
    const isClosed = ring.length >= 4 && ring[0] === ring[ring.length - 1];
    if (isClosed) rings.push(ring);
  }
  return rings;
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
  const keep = (cls: LanduseClass, outers: Ring[], holes: Ring[]) => {
    for (const outer of outers) {
      const area = ringArea(outer);
      if (area < MIN_AREA_M2) {
        counts.small++;
        continue;
      }
      areas.push({ cls, rings: [outer, ...holes.filter((h) => ringArea(h) >= MIN_AREA_M2)], area });
    }
  };
  for (const w of ways) {
    const ring = toRing(w.refs);
    const cls = landuseClass(w.tags);
    if (!ring || !cls) {
      counts.broken++;
      continue;
    }
    keep(cls, [ring], []);
    counts.ways++;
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
    // Holes go with every outer ring; one that lies outside an outer adds nothing to its fill.
    keep(cls, outers, byRole("inner"));
    counts.relations++;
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
    const isInside =
      maxLon >= BBOX.minLon && minLon <= BBOX.maxLon && maxLat >= BBOX.minLat && minLat <= BBOX.maxLat;
    if (!isInside) {
      counts.outside++;
      continue;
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

  await rm(ROOT, { recursive: true, force: true });
  await mkdir(ROOT, { recursive: true });
  const byClass: Record<string, number> = {};
  for (const a of areas) byClass[a.cls] = (byClass[a.cls] ?? 0) + 1;
  for (const [key, list] of tiles) {
    const rows = list
      .toSorted((p, q) => q.area - p.area)
      .map((a) => [LANDUSE_CLASSES.indexOf(a.cls), a.rings]);
    await writeFile(join(ROOT, `${key}.json`), JSON.stringify(rows));
  }
  const fetchedAt = await stat(path).then((st) => st.mtime.toISOString());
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
Source extract: ${OSM_EXTRACT} (Geofabrik). Within the 23 wards, the closed ways and multipolygon
relations whose tags src/world/landuseClasses.ts (landuseClass) puts in a class: leisure=park,
garden, playground, dog_park, common, nature_reserve, pitch, track, golf_course; landuse=grass,
meadow, village_green, recreation_ground, farmland, allotments, orchard, construction, brownfield,
cemetery, railway, forest; natural=grassland, wood, scrub; amenity=parking (not multi-storey,
underground or rooftop), grave_yard. Areas under ${MIN_AREA_M2} m² are left out; coordinates are
rounded to 6 decimals.
`;

await main();
