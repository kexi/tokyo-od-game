// The play regions (src/geo/playArea.ts) for the data pipelines: which boxes a run keeps, and how a
// run for one region writes its tiles into a folder that holds the others' too.
//
// Without `--region`, a pipeline builds every region and rewrites its folder as before. With
// `--region <id>` it builds that region alone and leaves the others' tiles as they are, byte for
// byte: the committed layers are of mixed vintages (signals and landuse from one OSM extract, regs
// from one JARTIC month), and rebuilding the 23 wards to add 千葉市中央区 would move every one of
// them at once. The region's tiles, extract and month are recorded under `regions.<id>` of the
// folder's meta.json; the game reads only `tiles` (src/world/regulations.ts), which lists them all.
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

type FolderMeta = {
  tiles: string[];
  regions?: Record<string, { tiles: string[] } & Record<string, unknown>>;
};

/**
 * Writes one region's tiles into `dir`, whose other tiles stay: the tiles this region wrote last
 * time (meta.json `regions.<id>.tiles`) are removed, the new ones written, and meta.json's `tiles`
 * becomes the others' (in their order) followed by the region's. `provenance` (the extract's time,
 * the JARTIC month…) is kept beside the region's tiles. Refuses a tile another region already
 * has: the regions' boxes are apart, so one would mean a box drawn over another.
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
  const previous = new Set(meta.regions?.[region]?.tiles ?? []);
  const others = meta.tiles.filter((k) => !previous.has(k));
  const otherSet = new Set(others);
  const clash = [...tiles.keys()].filter((k) => otherSet.has(k));
  if (clash.length > 0)
    throw new Error(`${dir}: ${region}'s tiles ${clash.slice(0, 5).join(", ")} are another region's`);
  for (const key of previous) await rm(join(dir, `${key}.json`), { force: true });
  await mkdir(dir, { recursive: true });
  for (const [key, json] of tiles) await writeFile(join(dir, `${key}.json`), json);
  const keys = [...tiles.keys()];
  const next = {
    ...meta,
    tiles: [...others, ...keys],
    regions: { ...meta.regions, [region]: { ...provenance, tiles: keys } },
  };
  await writeFile(metaPath, JSON.stringify(next));
  log("region_tiles_written", {
    dir,
    region,
    tiles: keys.length,
    removed: previous.size,
    kept: others.length,
  });
}

/**
 * The rows of a one-file list with those of `region` replaced: the rows whose point is in the
 * region's box are dropped and those of `rows` in it appended after the others, which keep their order. Why by
 * the box: the files carry no region, and the regions' boxes are apart.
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
