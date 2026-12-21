// 用途地域 (use districts, 都市計画法 9 条) for the play regions whose PLATEAU buildings carry none:
// 千葉市's LOD1 tiles have no uro:districtsAndZonesType (nor 地上階数) on any building, where Tokyo's
// have it on nearly all (knowledge/district-rules.md). The district rules (src/world/districtRules.ts)
// read the zone for the shop fronts and the 袖看板; without it 千葉駅's 商業地域 read as "elsewhere".
//
// Source: PLATEAU's 都市計画決定情報 (urf:UseDistrict) of 千葉市 (12100, 2024), as the vector tiles the
// PLATEAU distribution service serves (the same service as the buildings). The tiles are written as
// they come, z14, one JSON file a tile under public/data/zones: rows [zone, rings], zone the ZONES
// index of districtRules.ts, rings flat [lon, lat, …] (the outer ring first, then its holes), 5
// decimals. Only the z14 tiles over the chiba-chuo box (src/geo/playArea.ts).
//
// Why the vector tiles and not the CityGML (udx/urf/*.gml): the tiles are already cut to the grid the
// game looks a building's zone up in, and carry the 用途地域 name as `urf_function`.
// Why not 国土数値情報 A29: older (2019) and a second source for what PLATEAU publishes beside the
// buildings the game already credits.
//
// Usage: pnpm exec tsx scripts/useDistricts.ts (just make-use-districts). Downloads ~40 tiles.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { log } from "../src/log.ts";
import { PLAY_REGIONS } from "../src/geo/playArea.ts";
import { ZONES, zoneCode } from "../src/world/districtRules.ts";
import { ZONE_TILE_ZOOM, type ZoneRow } from "../src/world/useDistricts.ts";

const ROOT = join(import.meta.dirname, "..", "public", "data", "zones");
/**
 * The 2024 urf:UseDistrict tiles of 千葉市, from the PLATEAU data catalogue
 * (api.plateauview.mlit.go.jp/datacatalog/plateau-datasets, 2026-12-20). Pinned so a rebuild reads
 * the same vintage; a newer one is a new asset URL there.
 */
export const SOURCE = {
  city: "12100 千葉市",
  dataset: "12100_chiba-shi_city_2024_citygml_1_op_urf_UseDistrict_mvt",
  tiles:
    "https://assets.cms.plateau.reearth.io/assets/ea/edc87d-1207-4866-990e-7df983234581/12100_chiba-shi_city_2024_citygml_1_op_urf_UseDistrict_mvt/{z}/{x}/{y}.mvt",
} as const;
const REGIONS = ["chiba-chuo"] as const;

const Z = ZONE_TILE_ZOOM;
const tx = (lon: number) => Math.floor(((lon + 180) / 360) * 2 ** Z);
const ty = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z);
};
/** 5 decimals: about 1 m, well under a building's width (a building goes by its middle). */
const round = (v: number) => Math.round(v * 1e5) / 1e5;

/** A GeoJSON ring as flat rounded [lon, lat, …], points that round onto the one before dropped. */
function flatRing(ring: number[][]): number[] {
  const out: number[] = [];
  for (const [lon, lat] of ring) {
    const [x, y] = [round(lon), round(lat)];
    const n = out.length;
    const isRepeat = n >= 2 && out[n - 2] === x && out[n - 1] === y;
    if (!isRepeat) out.push(x, y);
  }
  return out;
}

async function fetchTile(x: number, y: number): Promise<Uint8Array | null> {
  const url = SOURCE.tiles.replace("{z}", String(Z)).replace("{x}", String(x)).replace("{y}", String(y));
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url);
      const isMissing = res.status === 404 || res.status === 403;
      if (isMissing) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (error) {
      log("fetch_retry", { url, attempt, error: String(error) });
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw new Error(`could not fetch ${url}`);
}

/** A tile's rows: each polygon's zone and rings; a 用途地域 name not in ZONES is left out (counted). */
export function tileRows(bytes: Uint8Array, x: number, y: number, unknown: Map<string, number>): ZoneRow[] {
  const tile = new VectorTile(new Pbf(bytes));
  const layer = tile.layers.UseDistrict;
  if (!layer) return [];
  const rows: ZoneRow[] = [];
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i);
    const name = String(feature.properties.urf_function ?? "");
    const zone = zoneCode(name);
    const isKnown = zone > 0;
    if (!isKnown) {
      unknown.set(name, (unknown.get(name) ?? 0) + 1);
      continue;
    }
    const geometry = feature.toGeoJSON(x, y, Z).geometry;
    const polygons =
      geometry.type === "Polygon"
        ? [geometry.coordinates]
        : geometry.type === "MultiPolygon"
          ? geometry.coordinates
          : [];
    for (const polygon of polygons) {
      const rings = polygon.map(flatRing).filter((ring) => ring.length >= 6);
      const hasArea = rings.length > 0;
      if (hasArea) rows.push([zone, rings]);
    }
  }
  return rows;
}

async function main(): Promise<void> {
  await rm(ROOT, { recursive: true, force: true });
  await mkdir(ROOT, { recursive: true });
  const tiles: string[] = [];
  const counts = new Map<string, number>();
  const unknown = new Map<string, number>();
  for (const id of REGIONS) {
    const box = PLAY_REGIONS.find((r) => r.id === id)!.box;
    for (let x = tx(box.minLon); x <= tx(box.maxLon); x++)
      for (let y = ty(box.maxLat); y <= ty(box.minLat); y++) {
        const bytes = await fetchTile(x, y);
        if (!bytes) continue;
        const rows = tileRows(bytes, x, y, unknown);
        if (rows.length === 0) continue;
        for (const [zone] of rows) counts.set(ZONES[zone], (counts.get(ZONES[zone]) ?? 0) + 1);
        const key = `${x}-${y}`;
        await writeFile(join(ROOT, `${key}.json`), JSON.stringify(rows));
        tiles.push(key);
      }
  }
  const meta = {
    zoom: Z,
    tiles,
    source: { ...SOURCE, regions: REGIONS, fetchedAt: new Date().toISOString().slice(0, 10) },
  };
  await writeFile(join(ROOT, "meta.json"), `${JSON.stringify(meta, null, 1)}\n`);
  await writeFile(
    join(ROOT, "LICENSE.txt"),
    [
      "The polygons in this folder are 用途地域 (use districts) from PLATEAU's 都市計画決定情報 (urf:UseDistrict)",
      `of ${SOURCE.city}, 2024: ${SOURCE.dataset}, fetched from the PLATEAU distribution service`,
      `(${SOURCE.tiles}).`,
      "出典：国土交通省 PLATEAUウェブサイト「3D都市モデル（Project PLATEAU）千葉市」（都市計画決定情報 用途地域）を加工して作成",
      "Terms: PLATEAU site policy https://www.mlit.go.jp/plateau/site-policy/ (公共データ利用規約 第1.0版 / PDL1.0, compatible with CC BY 4.0).",
      "Processed: the z14 tiles over the chiba-chuo play region (src/geo/playArea.ts) re-encoded as JSON rows",
      "[zone, rings] (zone: the index in src/world/districtRules.ts ZONES), coordinates rounded to 5 decimals.",
      "",
    ].join("\n"),
  );
  log("use_districts_written", {
    tiles: tiles.length,
    polygons: Object.fromEntries(counts),
    unknown: Object.fromEntries(unknown),
  });
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) await main();
