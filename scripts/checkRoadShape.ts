// 道路の形のルール (src/world/shapeRules/rules.ts) on the streets the game builds from a folder of
// tiles: GSI z16 road tiles under <tiles>/gsi/16-x-y.pbf and PLATEAU LOD2 road tiles under
// <tiles>/plateau-<ward>/16-x-y.mvt (LOD2, any number of wards) and <tiles>/plateau-lod1-<ward>/ (LOD1). The graph is built as the worker builds
// it (scripts/gameStreets.ts: the regulations of public/data applied, so the lanes S4 measures are
// the ones the game draws; no expressway joined, which none of the rules looks at).
//
// Logs one line per rule (road_shape_rule: count, how many lie past the measured tiles, limit) and one
// when done (road_shape_checked), and writes every violation with its lat / lon to
// .qa/road-shape/<label>.json.
//
// Run: pnpm exec tsx scripts/checkRoadShape.ts <label> [tiles-dir] [--no-fit] [--no-heights] [--no-plan]
//   [--fit-max=<m>] [--fit-mu=<w>] [--fit-rounds=<n>]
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
import { decodeLod1Tile, type RoadAreaPolygon, uniquePolygons } from "../src/world/pavements.ts";
import {
  checkShape,
  SHAPE_RULES,
  type ShapeInput,
  type SidewalkPolygon,
} from "../src/world/shapeRules/rules.ts";
import { sidewalkCoverage } from "../src/world/shapeRules/sidewalkRules.ts";
import { SHAPE_LIMITS } from "../src/world/shapeRules/limits.ts";
import { log } from "../src/log.ts";
import { PolygonIndex } from "../src/world/polygonIndex.ts";
import { WATER_ZOOM, waterPolygons } from "../src/world/waterGeometry.ts";
import { Vector3 } from "../src/gpu";
import { TERRAIN_ZOOM } from "../src/config.ts";
import { drawnGridOf, drawnHeightAt, type GridDem } from "../src/world/terrainSurface.ts";
import { TERRAIN_SEGMENTS } from "../src/config.ts";
import {
  fitGround,
  fitStreets,
  GROUND_FIT_DEFAULTS,
  GROUND_FIT_ROUNDS,
  streetSamples,
  withOffsets,
} from "../src/world/groundFit.ts";
import { streetProfile } from "../src/world/shapeRules/rules.ts";
import { planSidewalks, planSummary } from "../src/world/sidewalkPlan.ts";
import { crosswalkCutDowns, KerbCutDowns } from "../src/world/kerbCutDowns.ts";
import { stitchTileSeams } from "../src/world/tileSeams.ts";
import { BuildDem } from "./demTiles.ts";
import { emptyRegulations, gameStreetGraph, gsiTileReader, regulationReader } from "./gameStreets.ts";

const ROOT = join(import.meta.dirname, "..");
// --no-fit builds the streets without fitting them to PLATEAU's carriageway (the "before" of the fit).
const isFitOff = process.argv.includes("--no-fit");
// --no-heights skips S6 (no DEM read: the drawn ground needs GSI's elevation tiles, cached in .cache/gsi-dem).
const isHeightsOff = process.argv.includes("--no-heights");
// --no-plan checks PLATEAU's 歩道 alone, without the sidewalk plan's (src/world/sidewalkPlan.ts).
const isPlanOff = process.argv.includes("--no-plan");
// --fit-max=<m> / --fit-mu=<w> / --fit-rounds=<n> change the ground-fit estimate's limit, smoothness
// and rounds (groundFit.ts GROUND_FIT_DEFAULTS, GROUND_FIT_ROUNDS) to compare them.
const flag = (name: string) => {
  const arg = process.argv.find((a) => a.startsWith(`--${name}=`));
  return arg === undefined ? undefined : Number(arg.slice(name.length + 3));
};
const fitOptions = {
  ...GROUND_FIT_DEFAULTS,
  maxM: flag("fit-max") ?? GROUND_FIT_DEFAULTS.maxM,
  mu: flag("fit-mu") ?? GROUND_FIT_DEFAULTS.mu,
};
const fitRounds = flag("fit-rounds") ?? GROUND_FIT_ROUNDS;
const [label, tilesArg] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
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
const ofTiles: RoadLine[] = [];
for (const t of gsiTiles) ofTiles.push(...((await readGsi(t.x, t.y)) ?? []));
const lines = stitchTileSeams(ofTiles);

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

// GSI's water (waterarea) in the same tiles: where a street crosses it the game lays a deck, which S6
// judges by its banks rather than the ground under it (rules.ts isOverWater).
const water: Array<{ kind: "water"; rings: number[][] }> = [];
for (const t of gsiTiles) {
  const bytes = await readFile(t.file);
  if (bytes.length === 0) continue;
  const layer = new VectorTile(new Pbf(new Uint8Array(bytes))).layers.waterarea;
  if (!layer) continue;
  for (let i = 0; i < layer.length; i++)
    for (const poly of waterPolygons(layer.feature(i).loadGeometry(), t.x, t.y, layer.extent))
      water.push({
        kind: "water",
        rings: poly.map((ring) => {
          const lonLat: number[] = [];
          for (let k = 0; k + 1 < ring.length; k += 2)
            lonLat.push(tileXToLon(ring[k], WATER_ZOOM), tileYToLat(ring[k + 1], WATER_ZOOM));
          return lonLat;
        }),
      });
}
const waterIndex = new PolygonIndex(water, frame);
const isOverWater = (x: number, z: number) => waterIndex.has(x, z);

let sidewalks: SidewalkPolygon[] = [];
let roadAreas: RoadAreaPolygon[] = [];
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
// Each ward's tiles hold the roads of the wards beside it too: once each, as the game lays them.
sidewalks = uniquePolygons(sidewalks);
roadAreas = uniquePolygons(roadAreas);

// The drawn ground, as scripts/expresswayTerrainProbe.ts reads it: the build's DEM through the
// terrain mesh's own triangles (meshHeightAt), the one ground the asphalt is laid on.
let heightAt: ((x: number, z: number) => number | null) | undefined;
let grid: GridDem | undefined;
const heightOn = (dem: GridDem) => (x: number, z: number) => {
  const g = frame.toGeodetic(new Vector3(x, 0, z));
  return drawnHeightAt(dem, g.lat, g.lon);
};
if (!isHeightsOff) {
  const dem = new BuildDem();
  const corners: Array<[number, number]> = [];
  const [lon0, lon1] = [tileXToLon(Math.min(...xs), 16), tileXToLon(Math.max(...xs) + 1, 16)];
  const [lat1, lat0] = [tileYToLat(Math.min(...ys), 16), tileYToLat(Math.max(...ys) + 1, 16)];
  // The same margin on every side: streets reach past the tiles, and the west and south ones
  // were read with no DEM tile there (the check failed at 千駄ヶ谷 and お台場, 2026-12-13).
  for (let lon = lon0 - 0.005; lon <= lon1 + 0.005; lon += 0.004)
    for (let lat = lat0 - 0.004; lat <= lat1 + 0.004; lat += 0.003) corners.push([lon, lat]);
  await dem.prefetch(corners);
  const sampler = {
    sampleGlobal: (gx: number, gy: number) =>
      dem.heightAt(tileXToLon(gx / 256, TERRAIN_ZOOM), tileYToLat(gy / 256, TERRAIN_ZOOM)),
  };
  // meshHeightAt's grid: the vertices are the sampler's whole pixels.
  const S = TERRAIN_SEGMENTS;
  grid = { vertex: (i, j) => sampler.sampleGlobal((i / S) * 256, (j / S) * 256) };
  heightAt = heightOn(grid);
}
const started = performance.now();
const { graph, applied, plateau } = gameStreetGraph(
  lines,
  { lines: [], ends: [] },
  frame,
  regs,
  isFitOff ? [] : roadAreas,
);
const fitted = graph.segments.filter((seg) => seg.plateau && seg.plateau.source !== "lod1").length;
const placedByLod1 = graph.segments.filter((seg) => seg.plateau?.source === "lod1").length;
const named = graph.segments.filter((seg) => seg.plateauRoute).length;
// The 歩道 the game draws: PLATEAU's, and the plan's where PLATEAU draws none.
const planStarted = performance.now();
const plan = isPlanOff ? null : planSidewalks({ graph, frame, paving: sidewalks, roadAreas });
const planMs = Math.round(performance.now() - planStarted);
const drawnSidewalks = plan ? [...sidewalks, ...plan.polygons] : sidewalks;
// Where the paving drawn lies, for where each 横断歩道's 歩道 begins (kerbCutDowns.ts).
const drawnIndex = new PolygonIndex(
  drawnSidewalks.map((p) => ({ kind: "sidewalk" as const, rings: p.rings })),
  frame,
);
const shapeInput: ShapeInput = {
  graph,
  frame,
  sidewalks: drawnSidewalks,
  roadAreas,
  heightAt,
  // The surface bends its painted lines at the ground's creases (ribbon.ts rowsOnCreases).
  gridOf: drawnGridOf(frame),
  isOverWater,
  applied,
  // The kerb the paving is drawn at: 15 cm, down to 2 cm at each 横断歩道 (kerbCutDowns.ts).
  cutDowns: new KerbCutDowns(
    crosswalkCutDowns(graph, applied?.crossings ?? [], (x, z) => drawnIndex.has(x, z)),
  ),
};
const { counts, violations } = checkShape(shapeInput);
// The measured tiles' own area: past it a street runs on with no PLATEAU 歩道 read beside it.
const west = tileXToLon(Math.min(...xs), 16);
const east = tileXToLon(Math.max(...xs) + 1, 16);
const north = tileYToLat(Math.min(...ys), 16);
const south = tileYToLat(Math.max(...ys) + 1, 16);
const isOutside = (v: { lat: number; lon: number }) =>
  v.lon < west || v.lon > east || v.lat > north || v.lat < south;
// The 歩道 the sidewalk rules found along the streets of 5.5 m and more (km).
const sidewalkSides = sidewalkCoverage(shapeInput);
const checkMs = Math.round(performance.now() - started);

for (const rule of SHAPE_RULES)
  log("road_shape_rule", {
    label,
    rule: rule.id,
    title: rule.title,
    count: counts[rule.id],
    outside: violations.filter((v) => v.rule === rule.id && isOutside(v)).length,
    limit: rule.limit,
    unit: rule.unit,
  });

// What fitting the ground to the streets would do (groundFit.ts, not in the game yet): the offsets
// over the whole area, S6 counted again on the fitted ground, and the solve timed per z15 chunk as
// the game would run it.
const round3 = (v: number) => Math.round(v * 1000) / 1000;
let groundFit: Record<string, unknown> | null = null;
if (grid && heightAt) {
  const gridOf = drawnGridOf(frame);
  const t0 = performance.now();
  const fit = fitStreets(graph, gridOf, grid, heightOn, fitOptions, fitRounds, isOverWater);
  const solveMs = Math.round(performance.now() - t0);
  // Timed per z15 chunk as the game would solve it: one round's samples, split by chunk.
  const samples = streetSamples(graph, gridOf, heightAt, isOverWater);
  const byChunk = new Map<string, typeof samples>();
  for (const sample of samples) {
    const key = `${Math.floor(sample.i / TERRAIN_SEGMENTS)}/${Math.floor(sample.j / TERRAIN_SEGMENTS)}`;
    const list = byChunk.get(key) ?? [];
    list.push(sample);
    byChunk.set(key, list);
  }
  const chunkMs = [...byChunk.values()]
    .map((list) => {
      const c0 = performance.now();
      for (let round = 0; round < fitRounds; round++) fitGround(list, fitOptions);
      return performance.now() - c0;
    })
    .toSorted((a, b) => a - b);
  const onFitted = heightOn(withOffsets(grid, fit.offsets));
  const over = (at: (x: number, z: number) => number | null) =>
    graph.segments.flatMap((seg) => {
      const p = streetProfile(graph, seg, at, isOverWater);
      return p && Math.round(p.worst * 100) / 100 > SHAPE_LIMITS.surfaceWaveM
        ? [{ seg: seg.id, worstM: Math.round(p.worst * 1000) / 1000, at: frame.toGeodetic(p.at) }]
        : [];
    });
  const after = over(onFitted);
  const sizes = [...fit.offsets.values()].map(Math.abs).toSorted((a, b) => a - b);
  const pct = (q: number) =>
    sizes.length ? sizes[Math.min(sizes.length - 1, Math.floor(q * sizes.length))] : 0;
  const estimate = {
    label,
    samples: fit.samples,
    vertices: fit.offsets.size,
    clamped: fit.clamped,
    maxM: fitOptions.maxM,
    offsetP50: round3(pct(0.5)),
    offsetP90: round3(pct(0.9)),
    offsetMax: round3(sizes.at(-1) ?? 0),
    s6Before: counts.S6,
    s6After: after.length,
    chunks: byChunk.size,
    solveMs,
    chunkMsP50: Math.round(chunkMs[Math.floor(chunkMs.length / 2)] ?? 0),
    chunkMsMax: Math.round(chunkMs.at(-1) ?? 0),
  };
  log("ground_fit_estimated", estimate);
  groundFit = {
    ...estimate,
    options: fitOptions,
    rounds: fitRounds,
    s6AfterViolations: after.map((v) => ({ ...v, at: { lat: v.at.lat, lon: v.at.lon } })),
  };
}

const planned = plan ? { ...planSummary(plan), ms: planMs } : undefined;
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
      sidewalks: sidewalkSides,
      sidewalkPlan: planned,
      violations: violations.map((v) => ({ ...v, outside: isOutside(v) })),
      groundFit,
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
  sidewalks: sidewalkSides,
  sidewalkPlan: planned,
  checkMs,
  file: outFile,
});
