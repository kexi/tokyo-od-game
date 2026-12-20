import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { geodeticToEcef } from "../src/geo/ellipsoid";
import { PLAY_REGIONS } from "../src/geo/playArea";
import { ZONES } from "../src/world/districtRules";
import {
  featurePoints,
  fillUseDistricts,
  fillUseDistrictsNow,
  fillZones,
  UseDistricts,
  missingZones,
  zoneInRows,
  zoneTileKey,
  ZONE_TILE_ZOOM,
  type ZoneRow,
} from "../src/world/useDistricts";

const DIR = join(import.meta.dirname, "..", "public", "data", "zones");
const COMMERCIAL = ZONES.indexOf("商業地域");
const NEIGHBOURHOOD = ZONES.indexOf("近隣商業地域");

/** A square ring round (lon, lat), `r` degrees each way. */
const square = (lon: number, lat: number, r: number) => [
  lon - r,
  lat - r,
  lon + r,
  lat - r,
  lon + r,
  lat + r,
  lon - r,
  lat + r,
  lon - r,
  lat - r,
];

const records = (zones: number[], seeds = zones.map(() => 1)) => ({
  usage: new Uint8Array(zones.length),
  zone: Uint8Array.from(zones),
  storeys: new Uint8Array(zones.length),
  seed: Uint32Array.from(seeds),
});

describe("zone lookup", () => {
  const rows: ZoneRow[] = [
    [COMMERCIAL, [square(140, 35, 0.01), square(140, 35, 0.002)]],
    [NEIGHBOURHOOD, [square(140.05, 35, 0.01)]],
  ];

  it("gives the zone of the polygon holding the point, none in its hole or outside every polygon", () => {
    expect(zoneInRows(rows, 140.006, 35.003)).toBe(COMMERCIAL);
    expect(zoneInRows(rows, 140.05, 35.0)).toBe(NEIGHBOURHOOD);
    expect(zoneInRows(rows, 140.0, 35.0)).toBe(0);
    expect(zoneInRows(rows, 140.03, 35.0)).toBe(0);
  });
});

describe("filling the zone of records that have none", () => {
  it("places a building at the mean of its vertices", () => {
    const at = [
      [140.1, 35.6],
      [140.1002, 35.6],
      [140.1002, 35.6002],
      [140.1, 35.6002],
    ].map(([lon, lat]) => geodeticToEcef(lat, lon, 10));
    const points = featurePoints(
      at.length,
      () => 0,
      (i, into) => into.set([at[i].x, at[i].y, at[i].z]),
      () => true,
    );
    const [lon, lat] = points.get(0)!;
    expect(lon).toBeCloseTo(140.1001, 6);
    expect(lat).toBeCloseTo(35.6001, 6);
  });

  it("fills only the buildings without a zone, and only where a polygon holds them", () => {
    const r = records([0, ZONES.indexOf("第1種住居地域"), 0]);
    const points = new Map<number, [number, number]>([
      [0, [140, 35]],
      [1, [140, 35]],
      [2, [141, 36]],
    ]);
    const filled = fillZones(r, points, (lon) => (lon === 140 ? COMMERCIAL : 0));
    expect(filled).toBe(1);
    expect([...r.zone]).toEqual([COMMERCIAL, ZONES.indexOf("第1種住居地域"), 0]);
  });

  it("asks only for buildings with a gml:id seed and no zone (a Tokyo tile's records ask for none)", () => {
    const wanted = missingZones(records([0, 0, COMMERCIAL], [7, 0, 9]));
    expect([0, 1, 2].map(wanted)).toEqual([true, false, false]);
    const tokyo = missingZones(records([COMMERCIAL, NEIGHBOURHOOD, ZONES.indexOf("第1種低層住居専用地域")]));
    expect([0, 1, 2].some(tokyo)).toBe(false);
  });
});

describe("the zone tiles (public/data/zones)", () => {
  const meta = JSON.parse(readFileSync(join(DIR, "meta.json"), "utf8")) as { zoom: number; tiles: string[] };
  const box = PLAY_REGIONS.find((r) => r.id === "chiba-chuo")!.box;
  const tile = (key: string) => JSON.parse(readFileSync(join(DIR, `${key}.json`), "utf8")) as ZoneRow[];
  const zoneAt = (lat: number, lon: number) => {
    const key = zoneTileKey(lon, lat);
    return meta.tiles.includes(key) ? zoneInRows(tile(key), lon, lat) : 0;
  };

  it("lists only files that exist, at the zoom the game looks up, with zones the rules know", () => {
    expect(meta.zoom).toBe(ZONE_TILE_ZOOM);
    for (const key of meta.tiles) {
      expect(existsSync(join(DIR, `${key}.json`))).toBe(true);
      for (const [zone, rings] of tile(key)) {
        expect(zone).toBeGreaterThan(0);
        expect(zone).toBeLessThan(ZONES.length);
        expect(rings[0].length).toBeGreaterThanOrEqual(6);
      }
    }
  });

  it("covers only 千葉市中央区's play region, nothing in Tokyo", () => {
    for (const key of meta.tiles) {
      const [x, y] = key.split("-").map(Number);
      const lon = ((x + 0.5) / 2 ** ZONE_TILE_ZOOM) * 360 - 180;
      const n = Math.PI - (2 * Math.PI * (y + 0.5)) / 2 ** ZONE_TILE_ZOOM;
      const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
      expect(lon).toBeGreaterThan(box.minLon - 0.03);
      expect(lon).toBeLessThan(box.maxLon + 0.03);
      expect(lat).toBeGreaterThan(box.minLat - 0.03);
      expect(lat).toBeLessThan(box.maxLat + 0.03);
    }
    expect(zoneAt(35.7045, 139.6497)).toBe(0); // 高円寺
  });

  it("reads 千葉駅東口's shopping streets as commercial (富士見本通り, 栄町, 千葉銀座)", () => {
    expect(zoneAt(35.61001, 140.1176)).toBe(COMMERCIAL);
    expect(zoneAt(35.61322, 140.11965)).toBe(COMMERCIAL);
    expect(zoneAt(35.6096, 140.12148)).toBe(COMMERCIAL);
  });
});

/** fetch answered from public/data/zones, recording the paths asked for. */
const serveZones = () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const path = String(url).replace("zones/", "");
    asked.push(path);
    const file = join(DIR, path);
    const isThere = existsSync(file);
    return {
      ok: isThere,
      status: isThere ? 200 : 404,
      json: async () => JSON.parse(readFileSync(file, "utf8")),
    };
  });
  return asked;
};

/** A three-like buffer attribute over a flat array. */
const attribute = (values: number[], size: number) => ({
  count: values.length / size,
  getX: (i: number) => values[i * size],
  getY: (i: number) => values[i * size + 1],
  getZ: (i: number) => values[i * size + 2],
});

/** A mesh of one 10 m square building per point (feature id = index), identity matrix (ECEF). */
const mesh = (points: Array<[number, number]>) => {
  const xyz: number[] = [];
  const ids: number[] = [];
  points.forEach(([lat, lon], id) => {
    for (const [dlat, dlon] of [
      [0, 0],
      [0.00009, 0],
      [0, 0.00011],
      [0.00009, 0.00011],
    ]) {
      const p = geodeticToEcef(lat + dlat, lon + dlon, 5);
      xyz.push(p.x, p.y, p.z);
      ids.push(id);
    }
  });
  return {
    xyz,
    ids,
    geometry: {
      getAttribute: (name: string) =>
        name === "position" ? attribute(xyz, 3) : name === "_batchid" ? attribute(ids, 1) : undefined,
    },
  };
};

describe("filling a tile mesh's records from the served zone tiles", () => {
  afterEach(() => vi.unstubAllGlobals());

  const identity = { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };

  it("gives 富士見本通り's zoneless buildings 商業地域, and leaves one that has a zone as it is", async () => {
    serveZones();
    const store = new UseDistricts("zones/");
    const { geometry } = mesh([
      [35.61001, 140.1176],
      [35.61005, 140.1178],
    ]);
    const r = records([0, ZONES.indexOf("第1種住居地域")]);
    const filled = await fillUseDistricts(geometry, identity, r, store);
    expect(filled).toBe(1);
    expect([...r.zone]).toEqual([COMMERCIAL, ZONES.indexOf("第1種住居地域")]);
  });

  it("fetches no zone tile for a Tokyo mesh (高円寺) and changes none of its records", async () => {
    const asked = serveZones();
    const store = new UseDistricts("zones/");
    const { geometry } = mesh([[35.7045, 139.6497]]);
    const r = records([0]);
    expect(await fillUseDistricts(geometry, identity, r, store)).toBe(0);
    expect([...r.zone]).toEqual([0]);
    expect(asked).toEqual(["meta.json"]);
  });

  it("fills a far tile only from zone tiles already fetched (synchronous)", async () => {
    serveZones();
    const store = new UseDistricts("zones/");
    const { xyz, ids } = mesh([[35.61322, 140.11965]]);
    const before = records([0]);
    expect(fillUseDistrictsNow(xyz, (i) => ids[i], before, store)).toBe(0);
    await store.load([[140.11965, 35.61322]]);
    const after = records([0]);
    expect(fillUseDistrictsNow(xyz, (i) => ids[i], after, store)).toBe(1);
    expect(after.zone[0]).toBe(COMMERCIAL);
  });
});
