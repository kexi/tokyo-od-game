// The play regions (src/geo/playArea.ts) for the data pipelines: which boxes a run keeps, and how a
// run for one region writes its tiles into a folder that holds the others' too.
//
// Without `--region`, a pipeline builds every region and rewrites its folder as before. With
// `--region <id>` it builds that region alone and leaves the others' tiles as they are, byte for
// byte: the committed layers are of mixed vintages (signals and landuse from one OSM extract, regs
// from one JARTIC month), and rebuilding the 23 wards to add 千葉市中央区 would move every one of
// them at once. Which region a tile is is told by where it is (tileRegion: the region whose box is
// nearest), so a folder rebuilt whole needs no record to be added to later; the region's extract and
// month are kept under `regions.<id>` of the folder's meta.json. The game reads only `tiles`
// (src/world/regulations.ts), which lists them all.
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { inBox, PLAY_REGIONS, playRegion, type PlayRegion, type RegionId } from "../src/geo/playArea.ts";
import { log } from "../src/log.ts";

export type RegionRun = {
  /** The regions this run builds. */
  regions: readonly PlayRegion[];
  /** The one region asked for with --region, or null for a run of them all. */
  only: RegionId | null;
  /** Whether a point is in a box of the regions this run builds. */
  isIn: (lon: number, lat: number) => boolean;
};

/** The run `argv` asks for: `--region <id>` (or `--region=<id>`) builds that region alone. */
export function regionRun(argv: readonly string[] = process.argv.slice(2)): RegionRun {
  const at = argv.findIndex((a) => a === "--region" || a.startsWith("--region="));
  const id = at < 0 ? null : argv[at].includes("=") ? argv[at].split("=")[1] : argv[at + 1];
  // A --region without its id must not fall back to every region: that run rewrites every folder.
  const isMissingId = at >= 0 && (!id || id.startsWith("--"));
  if (isMissingId)
    throw new Error(`--region needs a region id (${PLAY_REGIONS.map((r) => r.id).join(", ")})`);
  const regions = id ? [playRegion(id as RegionId)] : PLAY_REGIONS;
  return {
    regions,
    only: id ? (id as RegionId) : null,
    isIn: (lon, lat) => regions.some((r) => inBox(r.box, lat, lon)),
  };
}

/** The arguments other than --region and its value (the pipelines' own `only` words). */
export function withoutRegionArgs(argv: readonly string[] = process.argv.slice(2)): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--region") i++;
    else if (!argv[i].startsWith("--region=")) out.push(argv[i]);
  }
  return out;
}

type FolderMeta = { tiles: string[]; zoom?: number; regions?: Record<string, Record<string, unknown>> };

/** The latitude the degrees of longitude are shrunk at to compare distances (the regions' middle). */
const COS_LAT = Math.cos((35.65 * Math.PI) / 180);

/** How far (degrees of latitude) a point is from a box: 0 inside. */
function boxDistance(box: PlayRegion["box"], lat: number, lon: number): number {
  const dLat = Math.max(box.minLat - lat, 0, lat - box.maxLat);
  const dLon = Math.max(box.minLon - lon, 0, lon - box.maxLon) * COS_LAT;
  return Math.hypot(dLat, dLon);
}

/**
 * The region a slippy-map tile `x-y` at `zoom` is of: the one whose box is nearest to the tile's
 * middle. Why by place and not by a record of who wrote it: a folder rebuilt whole (no --region)
 * keeps no such record, and the next --region run must still know which tiles are its own. The
 * boxes are about 13 km apart, so the line between the 23 wards and 千葉市中央区 runs near 140.0°E.
 */
export function tileRegion(key: string, zoom: number): RegionId {
  const [x, y] = key.split("-").map(Number);
  const n = 2 ** zoom;
  const lon = ((x + 0.5) / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI;
  let best = PLAY_REGIONS[0];
  for (const r of PLAY_REGIONS) if (boxDistance(r.box, lat, lon) < boxDistance(best.box, lat, lon)) best = r;
  return best.id;
}

/**
 * Writes one region's tiles into `dir`, whose other tiles stay byte for byte: the folder's tiles of
 * this region (tileRegion) are removed, the new ones written, and meta.json's `tiles` becomes the
 * others' (in their order) followed by the region's. A new tile nearer another region's box (a long
 * regulation line or a park running off towards the 23 wards) is left out: it is that region's to
 * write. `provenance` (the extract's time, the JARTIC month…) goes under `regions.<id>`.
 */
export async function writeRegionTiles(
  dir: string,
  region: RegionId,
  tiles: ReadonlyMap<string, string>,
  provenance: Record<string, unknown> = {},
): Promise<void> {
  const metaPath = join(dir, "meta.json");
  if (!existsSync(metaPath))
    throw new Error(`${metaPath}: no folder to add ${region} to (build it whole first)`);
  const meta = JSON.parse(await readFile(metaPath, "utf8")) as FolderMeta & Record<string, unknown>;
  const zoom = meta.zoom ?? 14;
  const isOwn = (key: string) => tileRegion(key, zoom) === region;
  const previous = meta.tiles.filter(isOwn);
  const others = meta.tiles.filter((k) => !isOwn(k));
  const keys = [...tiles.keys()].filter(isOwn);
  for (const key of previous) await rm(join(dir, `${key}.json`), { force: true });
  await mkdir(dir, { recursive: true });
  for (const key of keys) await writeFile(join(dir, `${key}.json`), tiles.get(key) as string);
  const next = { ...meta, tiles: [...others, ...keys], regions: { ...meta.regions, [region]: provenance } };
  await writeFile(metaPath, JSON.stringify(next));
  log("region_tiles_written", {
    dir,
    region,
    tiles: keys.length,
    removed: previous.length,
    kept: others.length,
    leftOut: tiles.size - keys.length,
  });
}

/**
 * The rows of a one-file list with those of `region` replaced: the rows whose point is in the
 * region's box are dropped and those of `rows` in it appended after the others, which keep their
 * order (a list kept sorted is sorted again by its writer). Why by the box: the files carry no
 * region, and the regions' boxes are apart.
 */
export function replaceRegionRows<T>(
  existing: readonly T[],
  rows: readonly T[],
  region: RegionId,
  pointOf: (row: T) => [lon: number, lat: number],
): T[] {
  const box = playRegion(region).box;
  const isOfRegion = (row: T) => {
    const [lon, lat] = pointOf(row);
    return inBox(box, lat, lon);
  };
  // Only the region's own new rows: a list some pipeline fills from beyond the boxes (police.json's
  // 試験場 at 府中) would otherwise be added a second time.
  return [...existing.filter((row) => !isOfRegion(row)), ...rows.filter(isOfRegion)];
}

/**
 * Writes a list file of one row per line (`{…,"items":[\n row,\n row\n]}`: destinations.json,
 * chainspots.json). A run of every region writes `body` as it is; a run for one region keeps the
 * file's other rows and fields, replaces that region's rows (replaceRegionRows) and records
 * `provenance` (the extract's time) under `regions.<id>`.
 */
export async function writeItemsFile<T>(
  path: string,
  body: { items: T[] } & Record<string, unknown>,
  run: RegionRun,
  pointOf: (row: T) => [lon: number, lat: number],
  provenance: Record<string, unknown>,
  /** The file's order (its rows are kept sorted, so a run of every region writes the same bytes). */
  compare: (a: T, b: T) => number,
): Promise<T[]> {
  let out: { items: T[] } & Record<string, unknown> = body;
  if (run.only) {
    const existing = JSON.parse(await readFile(path, "utf8")) as { items: T[] } & Record<string, unknown>;
    const { items: _old, regions, ...rest } = existing;
    const items = replaceRegionRows(existing.items, body.items, run.only, pointOf).toSorted(compare);
    out = {
      ...rest,
      source: body.source,
      regions: { ...(regions as Record<string, unknown>), [run.only]: provenance },
      items,
    };
    const rows = countOf(items, run.only, pointOf);
    log("region_rows_written", { file: path, region: run.only, rows, kept: items.length - rows });
  }
  const head = JSON.stringify({ ...out, items: [] }).replace(/\[\]\}$/, "");
  await writeFile(path, `${head}[\n${out.items.map((r) => JSON.stringify(r)).join(",\n")}\n]}\n`);
  return out.items;
}

/** How many of `rows` lie in the region's box. */
function countOf<T>(rows: readonly T[], region: RegionId, pointOf: (row: T) => [number, number]): number {
  const box = playRegion(region).box;
  return rows.filter((row) => {
    const [lon, lat] = pointOf(row);
    return inBox(box, lat, lon);
  }).length;
}
