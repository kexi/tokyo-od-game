// 道路の形のルール (src/world/shapeRules/rules.ts) on the streets the game builds from a folder of
// tiles: GSI z16 road tiles under <tiles>/gsi/16-x-y.pbf and PLATEAU LOD2 road tiles under
// <tiles>/plateau-<ward>/16-x-y.mvt (LOD2, any number of wards) and <tiles>/plateau-lod1-<ward>/ (LOD1). The graph is built as the worker builds
// it (scripts/gameStreets.ts: the regulations of public/data applied, so the lanes S4 measures are
// the ones the game draws; no expressway joined, which none of the rules looks at).
//
// Logs one line per rule (road_shape_rule: count, limit) and one when done (road_shape_checked), and
// writes every violation with its lat / lon to .qa/road-shape/<label>.json.
//
// Run: pnpm exec tsx scripts/checkRoadShape.ts <label> [tiles-dir] [--no-fit]
//   tiles-dir defaults to .qa/road-smooth/tiles.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { LocalFrame } from "../src/geo/frame.ts";
import { tileXToLon, tileYToLat } from "../src/geo/tiles.ts";
import type { RegulationData } from "../src/world/regulations.ts";
import type { RoadLine } from "../src/world/roads.ts";
import { shapeInputOfTile } from "../src/world/shapeRules/plateau.ts";
import { decodeLod1Tile, type RoadAreaPolygon } from "../src/world/pavements.ts";
import { checkShape, SHAPE_RULES, type SidewalkPolygon } from "../src/world/shapeRules/rules.ts";
import { SHAPE_LIMITS } from "../src/world/shapeRules/limits.ts";
import { log } from "../src/log.ts";
import { Vector3 } from "three";
import { TERRAIN_ZOOM } from "../src/config.ts";
import { meshHeightAt } from "../src/world/terrainSurface.ts";
import { BuildDem } from "./demTiles.ts";
import { emptyRegulations, gameStreetGraph, gsiTileReader, regulationReader } from "./gameStreets.ts";

const ROOT = join(import.meta.dirname, "..");
// --no-fit builds the streets without fitting them to PLATEAU's carriageway (the "before" of the fit).
const isFitOff = process.argv.includes("--no-fit");
// --no-heights skips S6 (no DEM read: the drawn ground needs GSI's elevation tiles, cached in .cache/gsi-dem).
const isHeightsOff = process.argv.includes("--no-heights");
const [label, tilesArg] = process.argv.slice(2).filter((a) => a !== "--no-fit" && a !== "--no-heights");
const hasLabel = label !== undefined && !label.startsWith("-");
if (!hasLabel) throw new Error("usage: checkRoadShape.ts <label> [tiles-dir]");
const tilesDir = resolve(tilesArg ?? join(ROOT, ".qa", "road-smooth", "tiles"));

const TILE_NAME = /^16-(\d+)-(\d+)\.(pbf|mvt)$/;
const tilesIn = async (dir: string) =>
  (await readdir(dir).catch(() => [] as string[]))
    .map((name) => TILE_NAME.exec(name))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ x: Number(m[1]), y: Number(m[2]), file: join(dir, m[0]) }))
    .toSorted((a, b) => a.x - b.x || a.y - b.y);

const gsiDir = join(tilesDir, "gsi");
const gsiTiles = await tilesIn(gsiDir);
const hasNoTiles = gsiTiles.length === 0;
if (hasNoTiles) throw new Error(`no GSI tiles under ${gsiDir}`);

// The frame at the middle of the tiles.
const xs = gsiTiles.map((t) => t.x);
const ys = gsiTiles.map((t) => t.y);
const midLon = (tileXToLon(Math.min(...xs), 16) + tileXToLon(Math.max(...xs) + 1, 16)) / 2;
const midLat = (tileYToLat(Math.min(...ys), 16) + tileYToLat(Math.max(...ys) + 1, 16)) / 2;
const frame = new LocalFrame(midLat, midLon, 40);

const readGsi = gsiTileReader(gsiDir);
const lines: RoadLine[] = [];
for (const t of gsiTiles) lines.push(...((await readGsi(t.x, t.y)) ?? []));

// The regulations round every tile, each record once (a tile's reader reads its 3 × 3 neighbours).
const readRegs = regulationReader();
let regs: RegulationData | null = null;
const seen = new Map<string, Set<string>>();
for (const t of gsiTiles) {
  const r = await readRegs(t.x, t.y);
  if (r === null) continue;
  regs ??= emptyRegulations();
  for (const [key, items] of Object.entries(r) as Array<[keyof RegulationData, unknown[]]>) {
    const listed = seen.get(key) ?? new Set<string>();
    seen.set(key, listed);
    for (const item of items) {
      const k = JSON.stringify(item);
      if (listed.has(k)) continue;
      listed.add(k);
      (regs[key] as unknown[]).push(item);
    }
  }
}

const sidewalks: SidewalkPolygon[] = [];
const roadAreas: RoadAreaPolygon[] = [];
const wards: string[] = [];
for (const dir of (await readdir(tilesDir)).filter((d) => d.startsWith("plateau-")).toSorted()) {
  wards.push(dir);
  for (const t of await tilesIn(join(tilesDir, dir))) {
    const bytes = await readFile(t.file);
    if (bytes.length === 0) continue;
    const tile = new VectorTile(new Pbf(new Uint8Array(bytes)));
    // plateau-lod1-<ward>: LOD1's whole roads (where the streets lie where LOD2 has no carriageway).
    const isLod1 = dir.startsWith("plateau-lod1-");
    if (isLod1) {
      roadAreas.push(...decodeLod1Tile(tile, t.x, t.y));
      continue;
    }
    const decoded = shapeInputOfTile(tile, t.x, t.y);
    sidewalks.push(...decoded.sidewalks);
    roadAreas.push(...decoded.roadAreas);
  }
}

// The drawn ground, as scripts/expresswayTerrainProbe.ts reads it: the build's DEM through the
// terrain mesh's own triangles (meshHeightAt), the one ground the asphalt is laid on.
let heightAt: ((x: number, z: number) => number | null) | undefined;
if (!isHeightsOff) {
  const dem = new BuildDem();
  const corners: Array<[number, number]> = [];
  const [lon0, lon1] = [tileXToLon(Math.min(...xs), 16), tileXToLon(Math.max(...xs) + 1, 16)];
  const [lat1, lat0] = [tileYToLat(Math.min(...ys), 16), tileYToLat(Math.max(...ys) + 1, 16)];
  for (let lon = lon0; lon <= lon1 + 0.005; lon += 0.004)
    for (let lat = lat0; lat <= lat1 + 0.004; lat += 0.003) corners.push([lon, lat]);
  await dem.prefetch(corners);
  const sampler = {
    sampleGlobal: (gx: number, gy: number) =>
      dem.heightAt(tileXToLon(gx / 256, TERRAIN_ZOOM), tileYToLat(gy / 256, TERRAIN_ZOOM)),
  };
  heightAt = (x, z) => {
    const g = frame.toGeodetic(new Vector3(x, 0, z));
    return meshHeightAt(sampler, g.lat, g.lon);
  };
}
const started = performance.now();
const { graph, plateau } = gameStreetGraph(
  lines,
  { lines: [], ends: [] },
  frame,
  regs,
  isFitOff ? [] : roadAreas,
);
const fitted = graph.segments.filter((seg) => seg.plateau && seg.plateau.source !== "lod1").length;
const placedByLod1 = graph.segments.filter((seg) => seg.plateau?.source === "lod1").length;
const named = graph.segments.filter((seg) => seg.plateauRoute).length;
const { counts, violations } = checkShape({ graph, frame, sidewalks, roadAreas, heightAt });
const checkMs = Math.round(performance.now() - started);

for (const rule of SHAPE_RULES)
  log("road_shape_rule", {
    label,
    rule: rule.id,
    title: rule.title,
    count: counts[rule.id],
    limit: rule.limit,
    unit: rule.unit,
  });

const outDir = join(ROOT, ".qa", "road-shape");
await mkdir(outDir, { recursive: true });
const outFile = join(outDir, `${label}.json`);
await writeFile(
  outFile,
  `${JSON.stringify(
    {
      label,
      tilesDir,
      gsiTiles: gsiTiles.map((t) => `${t.x}-${t.y}`),
      plateauWards: wards,
      limits: SHAPE_LIMITS,
      rules: SHAPE_RULES.map((r) => ({ id: r.id, title: r.title, unit: r.unit, limit: r.limit })),
      counts,
      violations,
    },
    null,
    1,
  )}\n`,
);
log("road_shape_checked", {
  label,
  tilesDir,
  gsiTiles: gsiTiles.length,
  plateauWards: wards,
  sidewalkPolygons: sidewalks.length,
  roadAreaPolygons: roadAreas.length,
  fitted,
  placedByLod1,
  named,
  sections: plateau.sections,
  segments: graph.segments.length,
  regulations: regs !== null,
  counts,
  checkMs,
  file: outFile,
});
