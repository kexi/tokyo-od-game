import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  regionRun,
  replaceRegionRows,
  tileRegion,
  withoutRegionArgs,
  writeRegionTiles,
} from "../scripts/regionData";

/** The z14 tile `x-y` of a point (as the pipelines name their tiles). */
const tileOf = (lat: number, lon: number) => {
  const n = 2 ** 14;
  const r = (lat * Math.PI) / 180;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return `${x}-${y}`;
};
const TOKYO_STATION = tileOf(35.6812, 139.7671);
const TOKYO_EAST_EDGE = tileOf(35.68, 139.93);
const CHIBA_STATION = tileOf(35.6137, 140.1125);
/** East of 千葉市中央区's box, still nearer it than the 23 wards. */
const CHIBA_EAST = tileOf(35.6, 140.25);
/** Between the boxes, on the 23 wards' side of 140.0°E (a long line running west from Chiba). */
const NEAR_TOKYO = tileOf(35.64, 139.97);

describe("the play regions for the data pipelines (scripts/regionData.ts)", () => {
  it("tells a tile's region by the nearest box, the line between them near 140.0°E", () => {
    expect(tileRegion(TOKYO_STATION, 14)).toBe("tokyo23");
    expect(tileRegion(TOKYO_EAST_EDGE, 14)).toBe("tokyo23");
    expect(tileRegion(NEAR_TOKYO, 14)).toBe("tokyo23");
    expect(tileRegion(CHIBA_STATION, 14)).toBe("chiba-chuo");
    expect(tileRegion(CHIBA_EAST, 14)).toBe("chiba-chuo");
  });

  it("reads --region <id> and --region=<id>, builds every region without it, and refuses it without an id", () => {
    expect(regionRun([]).only).toBeNull();
    expect(regionRun([]).regions.map((r) => r.id)).toEqual(["tokyo23", "chiba-chuo"]);
    expect(regionRun(["jartic", "--region", "chiba-chuo"]).only).toBe("chiba-chuo");
    expect(regionRun(["--region=chiba-chuo"]).regions.map((r) => r.id)).toEqual(["chiba-chuo"]);
    expect(regionRun(["--region", "chiba-chuo"]).isIn(139.7671, 35.6812)).toBe(false);
    expect(regionRun(["--region", "chiba-chuo"]).isIn(140.1125, 35.6137)).toBe(true);
    // A forgotten id would otherwise rebuild every folder from a new extract.
    expect(() => regionRun(["--region"])).toThrow(/needs a region id/);
    expect(() => regionRun(["--region="])).toThrow(/needs a region id/);
    expect(() => regionRun(["--region", "--other"])).toThrow(/needs a region id/);
    expect(() => regionRun(["--region", "osaka"])).toThrow(/no play region/);
    expect(withoutRegionArgs(["signals", "--region", "chiba-chuo"])).toEqual(["signals"]);
    expect(withoutRegionArgs(["--region=chiba-chuo", "police"])).toEqual(["police"]);
  });

  it("replaces only the region's rows of a one-file list, the others' kept in order, rows off every box not added", () => {
    const at = (lon: number, lat: number, name: string) => [lon, lat, name] as [number, number, string];
    const existing = [at(139.76, 35.68, "東京"), at(140.11, 35.61, "古い千葉"), at(139.7, 35.7, "新宿")];
    const built = [at(140.12, 35.6, "千葉"), at(139.48, 35.67, "府中の試験場")];
    const rows = replaceRegionRows(existing, built, "chiba-chuo", (r) => [r[0], r[1]]);
    expect(rows.map((r) => r[2])).toEqual(["東京", "新宿", "千葉"]);
  });
});

describe("writeRegionTiles: one region's tiles into a folder holding the others'", () => {
  let dir = "";
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const folder = (meta: Record<string, unknown>, tiles: string[]) => {
    dir = mkdtempSync(join(tmpdir(), "region-tiles-"));
    for (const key of tiles) writeFileSync(join(dir, `${key}.json`), `"${key}"`);
    writeFileSync(join(dir, "meta.json"), JSON.stringify({ zoom: 14, ...meta, tiles }));
  };
  const meta = () => JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"));
  const files = () => readdirSync(dir).toSorted();

  it("adds the region's tiles after the others', leaves the others byte for byte, and gives the same folder when run again", async () => {
    // A folder built whole (no record of regions), as the 23 wards' folders were.
    folder({ extract: "2026-10-03" }, [TOKYO_STATION, TOKYO_EAST_EDGE]);
    const tiles = new Map([
      [CHIBA_STATION, "[1]"],
      [CHIBA_EAST, "[2]"],
      [NEAR_TOKYO, "[3]"],
    ]);
    await writeRegionTiles(dir, "chiba-chuo", tiles, { extract: "2026-12-18" });
    const first = { meta: meta(), files: files() };
    expect(first.meta.tiles).toEqual([TOKYO_STATION, TOKYO_EAST_EDGE, CHIBA_STATION, CHIBA_EAST]);
    expect(first.meta.extract).toBe("2026-10-03");
    expect(first.meta.regions).toEqual({ "chiba-chuo": { extract: "2026-12-18" } });
    // The tile nearer the 23 wards is theirs to write: left out, not written over.
    expect(first.files).not.toContain(`${NEAR_TOKYO}.json`);
    expect(readFileSync(join(dir, `${TOKYO_STATION}.json`), "utf8")).toBe(`"${TOKYO_STATION}"`);
    await writeRegionTiles(dir, "chiba-chuo", tiles, { extract: "2026-12-18" });
    expect({ meta: meta(), files: files() }).toEqual(first);
  });

  it("removes the region's old tiles that a new run no longer writes, after the folder was rebuilt whole", async () => {
    folder({}, [TOKYO_STATION, CHIBA_STATION, CHIBA_EAST]);
    await writeRegionTiles(dir, "chiba-chuo", new Map([[CHIBA_STATION, "[9]"]]));
    expect(meta().tiles).toEqual([TOKYO_STATION, CHIBA_STATION]);
    expect(files()).toEqual([`${CHIBA_STATION}.json`, `${TOKYO_STATION}.json`, "meta.json"].toSorted());
    expect(readFileSync(join(dir, `${CHIBA_STATION}.json`), "utf8")).toBe("[9]");
  });
});
