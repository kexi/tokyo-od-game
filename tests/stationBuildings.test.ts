import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import type { BuildingRecords } from "../src/world/buildingRecords";
import { usageCode } from "../src/world/districtRules";
import type { Polyline, WaysOf } from "../src/world/openStructures";
import { ELEVATED_STATION_MIN_HEIGHT, markElevatedStations } from "../src/world/stationBuildings";

// 千葉駅東口 (35.6127, 140.1146) on the WGS84 ellipsoid, and its up (as tests/openStructures.test.ts).
const LAT0 = 35.6127;
const LON0 = 140.1146;
const lat = (LAT0 * Math.PI) / 180;
const lon = (LON0 * Math.PI) / 180;
const N = 6378137 / Math.sqrt(1 - 6.69437999014e-3 * Math.sin(lat) ** 2);
const origin = new Vector3(
  N * Math.cos(lat) * Math.cos(lon),
  N * Math.cos(lat) * Math.sin(lon),
  N * (1 - 6.69437999014e-3) * Math.sin(lat),
);
const up = new Vector3(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
const east = new Vector3(-Math.sin(lon), Math.cos(lon), 0);
const north = up.clone().cross(east);

/** A box per feature: [id, x0, z0, x1, z1, base, top] in east/north/up metres from the origin. */
type Box = [number, number, number, number, number, number, number];
function tile(boxes: Box[]): { geometry: BufferGeometry; matrix: Matrix4 } {
  const matrix = new Matrix4().makeBasis(east, up, north.clone().negate()).setPosition(origin);
  const positions: number[] = [];
  const ids: number[] = [];
  for (const [id, x0, z0, x1, z1, base, top] of boxes)
    for (const y of [base, top])
      for (const [x, z] of [
        [x0, z0],
        [x1, z0],
        [x1, z1],
        [x0, z1],
      ]) {
        positions.push(x, y, -z);
        ids.push(id);
      }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("_batchid", new BufferAttribute(new Float32Array(ids), 1));
  return { geometry, matrix };
}

const records = (usages: string[]): BuildingRecords => ({
  usage: Uint8Array.from(usages.map(usageCode)),
  zone: new Uint8Array(usages.length),
  storeys: new Uint8Array(usages.length),
  seed: Uint32Array.from(usages.map((_, i) => i + 1)),
});

/** A line from (east, north) to (east, north) in metres from the origin, as GSI gives it (lon/lat). */
const line = (e0: number, n0: number, e1: number, n1: number): Polyline => ({
  coords: [
    LON0 + e0 / (111320 * Math.cos(lat)),
    LAT0 + n0 / 110950,
    LON0 + e1 / (111320 * Math.cos(lat)),
    LAT0 + n1 / 110950,
  ],
});
const monorailOnly =
  (...monorails: Polyline[]): WaysOf =>
  async () => ({ streets: [], viaducts: [], monorails });

describe("markElevatedStations", () => {
  // 0: the monorail's station (運輸倉庫施設, 24.4 m, 42 × 56 m), 1: a warehouse beside it, 2: a 高架下 shed
  // the line runs along (6 m), 3: an office the line runs through.
  const boxes: Box[] = [
    [0, -21, -28, 21, 28, 9, 33.4],
    [1, 60, -20, 100, 20, 0, 18],
    [2, -5, 80, 5, 140, 0, 6],
    [3, -10, -200, 10, -150, 0, 40],
  ];
  const usages = ["運輸倉庫施設", "運輸倉庫施設", "運輸倉庫施設", "業務施設"];
  // The tracks run into the station along its length, and on along the shed and through the office.
  const tracks = [line(0, -40, 0, 40), line(0, 70, 0, 150), line(0, -210, 0, -140)];

  it("reads a 運輸倉庫施設 an elevated line runs along through as a station, and nothing else", async () => {
    const { geometry, matrix } = tile(boxes);
    const read = records(usages);
    const marked = await markElevatedStations(geometry, matrix, read, null, null, monorailOnly(...tracks));
    expect(marked).toBe(1);
    expect([...read.usage]).toEqual([
      usageCode("駅舎"),
      usageCode("運輸倉庫施設"),
      usageCode("運輸倉庫施設"),
      usageCode("業務施設"),
    ]);
    expect(6).toBeLessThan(ELEVATED_STATION_MIN_HEIGHT.value);
  });

  it("leaves one the line only clips at a corner, and a 無壁舎 raised to a slab (a roof)", async () => {
    const { geometry, matrix } = tile(boxes);
    const clip = line(5, 35, 35, 5);
    const clipped = records(usages);
    expect(await markElevatedStations(geometry, matrix, clipped, null, null, monorailOnly(clip))).toBe(0);
    const roofed = records(usages);
    const slabs = new Uint8Array([1, 0, 0, 0]);
    expect(await markElevatedStations(geometry, matrix, roofed, slabs, slabs, monorailOnly(...tracks))).toBe(
      0,
    );
    expect(roofed.usage[0]).toBe(usageCode("運輸倉庫施設"));
  });

  it("reads a solid 無壁舎 a line only clips as a station: it stands in for one (千葉駅's 100 × 123 m)", async () => {
    const { geometry, matrix } = tile(boxes);
    const clip = line(5, 35, 35, 5);
    const open = new Uint8Array([1, 0, 0, 0]);
    const standIn = records(usages);
    expect(await markElevatedStations(geometry, matrix, standIn, open, null, monorailOnly(clip))).toBe(1);
    expect(standIn.usage[0]).toBe(usageCode("駅舎"));
    // Not one no line crosses.
    const away = records(usages);
    const far = line(300, 300, 400, 400);
    expect(await markElevatedStations(geometry, matrix, away, open, null, monorailOnly(far))).toBe(0);
  });

  it("asks for no ways when the tile has no tall 運輸倉庫施設", async () => {
    const { geometry, matrix } = tile([[0, 0, 0, 10, 10, 0, 30]]);
    let asked = false;
    const ways: WaysOf = async () => {
      asked = true;
      return { streets: [], viaducts: [] };
    };
    expect(await markElevatedStations(geometry, matrix, records(["業務施設"]), null, null, ways)).toBe(0);
    expect(asked).toBe(false);
  });
});
