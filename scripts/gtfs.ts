// Reading the 都営バス GTFS feed (ToeiBus-GTFS.zip from ODPT's public API), shared by
// scripts/bus-hours.ts (just count-bus-hours) and scripts/toei-bus.ts (just make-toei-bus-data).
//
// The feed is 東京都交通局・公共交通オープンデータ協議会, CC BY 4.0. It changes with each timetable, so the
// scripts log its feed_version and SHA-256 rather than pin them.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseCsv } from "./csv.ts";
import { log } from "../src/log.ts";

export const TOEI_BUS_GTFS_URL = "https://api-public.odpt.org/api/v4/files/Toei/data/ToeiBus-GTFS.zip";
/** Where the scripts keep the zip, downloaded once. */
export const TOEI_BUS_GTFS_CACHE = join(import.meta.dirname, "..", ".cache", "gtfs", "ToeiBus-GTFS.zip");

/**
 * The zip both scripts read: GTFS_ZIP=<zip> when set, else TOEI_BUS_GTFS_CACHE. One path and one
 * variable, so count-bus-hours and make-toei-bus-data never read two versions of the feed.
 */
export function readToeiBusGtfs(): Promise<Buffer> {
  return readGtfsZip(process.env.GTFS_ZIP ?? TOEI_BUS_GTFS_CACHE);
}

/** The zip at `path`, downloaded there first when it is missing. */
export async function readGtfsZip(path: string, url = TOEI_BUS_GTFS_URL): Promise<Buffer> {
  const isMissing = !existsSync(path);
  if (isMissing) {
    log("download", { url });
    const res = await fetch(url);
    const isFailed = !res.ok;
    if (isFailed) throw new Error(`${url}: HTTP ${res.status}`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, new Uint8Array(await res.arrayBuffer()));
  }
  return readFile(path);
}

export type GtfsRow = Record<string, string>;

/** A GTFS table as objects by its header (the BOM of the first column dropped). */
export function gtfsTable(files: Map<string, Buffer>, name: string): GtfsRow[] {
  const bytes = files.get(name);
  const isMissing = bytes === undefined;
  if (isMissing) throw new Error(`no ${name} in the feed`);
  const rows = parseCsv(bytes.toString("utf8").replace(/^﻿/, "")).filter((r) => r.length > 1);
  const header = rows[0];
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

/** GTFS "HH:MM[:SS]" as minutes after midnight of the service day (past 24:00 is the next morning). */
export function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}
