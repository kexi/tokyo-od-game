import { BatchTable } from "3d-tiles-renderer/core";
import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { RECORD_KEYS, readBuildingRecords } from "../src/world/buildingRecords";
import type { RoadLine } from "../src/world/roads";
import {
  OPEN_SLAB,
  CANOPY_SLAB,
  canopyHeight,
  type WaysOf,
  isOpenClass,
  islandCovers,
  type LonLat,
  liftOpenStructures,
  openFeatures,
  openOverStreets,
} from "../src/world/openStructures";

// 秋葉原駅前 (35.69954, 139.77263) on the WGS84 ellipsoid, and its up.
const lat = (35.69954 * Math.PI) / 180;
const lon = (139.77263 * Math.PI) / 180;
const a = 6378137;
const e2 = 6.69437999014e-3;
const N = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
const origin = new Vector3(
  N * Math.cos(lat) * Math.cos(lon),
  N * Math.cos(lat) * Math.sin(lon),
  N * (1 - e2) * Math.sin(lat),
);
const up = new Vector3(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
const east = new Vector3(-Math.sin(lon), Math.cos(lon), 0);
const north = up.clone().cross(east);

/** A box per feature: [id, x0, z0, x1, z1, base, top] in east/north/up metres from the origin. */
type Box = [number, number, number, number, number, number, number];

function tile(boxes: Box[]): { geometry: BufferGeometry; matrix: Matrix4 } {
  // The mesh's own frame is east/north/up at the origin (as an RTC tile's is near enough), its
  // matrixWorld taking it to ECEF.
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

/** Each feature's lowest and highest vertex, back in metres over the origin. */
function heights(geometry: BufferGeometry, matrix: Matrix4): Map<number, [number, number]> {
  const pos = geometry.getAttribute("position");
  const ids = geometry.getAttribute("_batchid");
  const out = new Map<number, [number, number]>();
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    const h = v.fromBufferAttribute(pos, i).applyMatrix4(matrix).sub(origin).dot(up);
    const [lo, hi] = out.get(ids.getX(i)) ?? [Infinity, -Infinity];
    out.set(ids.getX(i), [Math.min(lo, h), Math.max(hi, h)]);
  }
  return out;
}

describe("無壁舎 drawn as a slab over open ground", () => {
  it("tells the 無壁舎 classes apart", () => {
    expect(isOpenClass("普通無壁舎")).toBe(true);
    expect(isOpenClass("堅ろう無壁舎")).toBe(true);
    expect(isOpenClass("堅ろう建物")).toBe(false);
    expect(isOpenClass(null)).toBe(false);
    expect(openFeatures(["堅ろう建物", "普通無壁舎", null])).toEqual(new Uint8Array([0, 1, 0]));
    expect(openFeatures(["堅ろう建物", "普通建物"])).toBeNull();
    expect(openFeatures(null)).toBeNull();
  });

  it("raises the deck across the street at 秋葉原駅前 to a slab and leaves the rest", () => {
    const { geometry, matrix } = tile([
      // 0: 秋葉原ダイビル (堅ろう建物), 1: the deck (普通無壁舎, 8.7 m), 2: a carport (普通無壁舎, 3 m).
      [0, -70, -68, -18, -8, 2.7, 134.7],
      [1, -24, -67, -3, 26, 3.3, 12],
      [2, 40, 40, 45, 45, 3, 6],
    ]);
    const open = openFeatures(["堅ろう建物", "普通無壁舎", "普通無壁舎"])!;
    expect(liftOpenStructures(geometry, matrix, open)).toBe(1);
    const h = heights(geometry, matrix);
    expect(h.get(0)![0]).toBeCloseTo(2.7, 2);
    expect(h.get(0)![1]).toBeCloseTo(134.7, 2);
    expect(h.get(1)![0]).toBeCloseTo(12 - OPEN_SLAB.value, 2);
    expect(h.get(1)![1]).toBeCloseTo(12, 2);
    // Too low to leave 4.5 m under a slab: left as it was.
    expect(h.get(2)![0]).toBeCloseTo(3, 2);
    expect(h.get(2)![1]).toBeCloseTo(6, 2);
  });

  it("does nothing to a mesh without feature ids", () => {
    const { geometry, matrix } = tile([[0, 0, 0, 10, 10, 0, 10]]);
    geometry.deleteAttribute("_batchid");
    expect(liftOpenStructures(geometry, matrix, new Uint8Array([1]))).toBe(0);
  });
});

/** A street along `north` m from `west` to `east` m (lon/lat), as the GSI road layer gives it. */
function street(north: number, west: number, east: number, kind: RoadLine["kind"] = "local"): RoadLine {
  const lonOf = (e: number) => 139.77263 + e / (111320 * Math.cos(lat));
  const latOf = (n: number) => 35.69954 + n / 110950;
  return { coords: [lonOf(west), latOf(north), lonOf(east), latOf(north)], width: 25, oneway: 0, kind };
}

/** Only streets (no elevated railway). */
function onlyStreets(...streets: RoadLine[]): WaysOf {
  return async () => ({ streets, viaducts: [] });
}

describe("only a 無壁舎 a street runs under is raised", () => {
  // 0: the deck across the street at 秋葉原駅前, 1: a 料金所 roof by a ramp with no street under it.
  const boxes: Box[] = [
    [0, -24, -67, -3, 26, 3.3, 12],
    [1, 40, 40, 52, 46, 3, 11],
  ];
  const open = new Uint8Array([1, 1]);

  it("picks the deck the street crosses and leaves the roof with none under it", async () => {
    const { geometry, matrix } = tile(boxes);
    let asked: ReadonlyArray<[number, number]> = [];
    const ways: WaysOf = async (tiles) => {
      asked = tiles;
      return { streets: [street(3, -182, 29)], viaducts: [] };
    };
    const lift = await openOverStreets(geometry, matrix, open, ways);
    expect(lift).toEqual(new Uint8Array([1, 0]));
    // The z16 tile of the spot (58212, 25802), as the road layer reads it.
    expect(asked).toContainEqual([58212, 25802]);
    liftOpenStructures(geometry, matrix, lift!);
    const h = heights(geometry, matrix);
    expect(h.get(0)![0]).toBeCloseTo(12 - OPEN_SLAB.value, 2);
    expect(h.get(1)![0]).toBeCloseTo(3, 2);
  });

  it("opens a low shelter entirely on a surveyed island even on the centreline, never on a viaduct", async () => {
    for (const onRail of [false, true]) {
      const { geometry, matrix } = tile([[0, -4, -2, 4, 2, 3, 6]]);
      const covered = new Uint8Array(1);
      const road = street(0, -20, 20);
      const lift = await openOverStreets(
        geometry,
        matrix,
        new Uint8Array([1]),
        async () => ({ streets: [road], viaducts: onRail ? [road] : [] }),
        undefined,
        undefined,
        covered,
        async () => true,
      );
      liftOpenStructures(geometry, matrix, lift ?? new Uint8Array(1), undefined, covered);
      const bottom = heights(geometry, matrix).get(0)![0];
      expect(bottom).toBeCloseTo(onRail ? 3 : 6 - CANOPY_SLAB, 2);
      expect(covered[0]).toBe(onRail ? 0 : 1);
    }
  });

  it("requires one uninterrupted island around the roof, including between its corners", () => {
    const roof: LonLat[] = [
      [1, 1],
      [9, 1],
      [9, 5],
      [1, 5],
    ];
    const island = [0, 0, 10, 0, 10, 6, 0, 6];
    expect(islandCovers(roof, [island])).toBe(true);
    expect(islandCovers(roof, [island, [2, 2, 4, 2, 4, 4, 2, 4]])).toBe(false);
    expect(islandCovers(roof, [[0, 0, 10, 0, 10, 6, 6, 6, 6, 4, 4, 4, 4, 6, 0, 6]])).toBe(false);
    expect(islandCovers(roof, [[0, 0, 8, 0, 8, 6, 0, 6]])).toBe(false);
  });

  it("keeps a long 5.2 m footway open under a supported roof and a small carport intact", async () => {
    const { geometry, matrix } = tile([
      [0, 0, 0, 5, 86, 3, 8.2],
      [1, 18, 0, 21, 4, 3, 6],
      [2, 42, 0, 48, 35, 3, 9],
    ]);
    const selected = new Uint8Array(3);
    const over = await openOverStreets(
      geometry,
      matrix,
      new Uint8Array([1, 1, 0]),
      onlyStreets(),
      undefined,
      undefined,
      selected,
    );
    expect(over).toBeNull();
    expect(selected).toEqual(new Uint8Array([1, 0, 0]));
    const undersides = new Map<number, number>();
    expect(liftOpenStructures(geometry, matrix, new Uint8Array(3), undersides, selected)).toBe(1);
    const h = heights(geometry, matrix);
    expect(h.get(0)![0]).toBeCloseTo(8.2 - CANOPY_SLAB, 2);
    expect(canopyHeight(geometry, 0)).toBeCloseTo(5.2);
    expect(h.get(1)![0]).toBeCloseTo(3);
    expect(h.get(2)![0]).toBeCloseTo(3);
    expect(undersides.size).toEqual(1);
  });
  it("clears a 5.2 m canopy over a street with a shallow fascia, without introducing a pier on the road", () => {
    const { geometry, matrix } = tile([
      [0, 0, 0, 12, 36, 3, 8.2],
      [1, 12, 0, 24, 36, 3, 7.7],
    ]);
    const count = liftOpenStructures(geometry, matrix, new Uint8Array([1, 1]));
    const h = heights(geometry, matrix);
    expect(count).toEqual(1);
    expect(h.get(0)![0]).toBeCloseTo(8.2 - CANOPY_SLAB, 2);
    expect(h.get(1)![0]).toBeCloseTo(3, 2);
    expect(canopyHeight(geometry, 0)).toBeUndefined();
  });

  it("counts a street that ends under the deck, not one that passes by", async () => {
    const { geometry, matrix } = tile(boxes);
    const ending = await openOverStreets(geometry, matrix, open, onlyStreets(street(3, -100, -10)));
    expect(ending).toEqual(new Uint8Array([1, 0]));
    const passing = await openOverStreets(geometry, matrix, open, onlyStreets(street(-80, -100, 100)));
    expect(passing).toBeNull();
  });

  it("raises a roof on a viaduct over the drawn deck, with a street under it or not (南千住駅)", async () => {
    const { geometry, matrix } = tile(boxes);
    // The elevated railway along the deck's length, as GSI's 鉄道中心線 橋・高架 would run.
    const railway = { coords: street(0, -13, -13).coords };
    railway.coords[1] = 35.69954 - 60 / 110950;
    railway.coords[3] = 35.69954 + 20 / 110950;
    const withStreet: WaysOf = async () => ({ streets: [street(3, -182, 29)], viaducts: [railway] });
    expect(await openOverStreets(geometry, matrix, open, withStreet)).toEqual(new Uint8Array([1, 0]));
    const railwayOnly: WaysOf = async () => ({ streets: [], viaducts: [railway] });
    expect(await openOverStreets(geometry, matrix, open, railwayOnly)).toEqual(new Uint8Array([1, 0]));
  });

  it("keeps solid one an undrawn monorail's track runs through, a street under it or not (Tokyo's 特殊鉄道)", async () => {
    const { geometry, matrix } = tile(boxes);
    const monorail = { coords: street(0, -13, -13).coords };
    monorail.coords[1] = 35.69954 - 60 / 110950;
    monorail.coords[3] = 35.69954 + 20 / 110950;
    const withStreet: WaysOf = async () => ({
      streets: [street(3, -182, 29)],
      viaducts: [],
      monorails: [monorail],
    });
    expect(await openOverStreets(geometry, matrix, open, withStreet)).toBeNull();
  });

  it("raises one a drawn monorail's track runs through over its girders (千葉駅's monorail station)", async () => {
    const { geometry, matrix } = tile(boxes);
    const monorail = { coords: street(0, -13, -13).coords };
    monorail.coords[1] = 35.69954 - 60 / 110950;
    monorail.coords[3] = 35.69954 + 20 / 110950;
    const onlyMonorail: WaysOf = async () => ({ streets: [], viaducts: [], monorails: [monorail] });
    const drawnHere = () => true;
    const stations = new Map<number, Array<[number, number]>>();
    const lift = await openOverStreets(geometry, matrix, open, onlyMonorail, drawnHere, stations);
    expect(lift).toEqual(new Uint8Array([1, 0]));
    // It is the monorail's station roof: its outline is handed on, and its slab's underside's height.
    expect([...stations.keys()]).toEqual([0]);
    const undersides = new Map<number, number>();
    liftOpenStructures(geometry, matrix, lift!, undersides);
    // The origin is on the ellipsoid: the underside is 12 m − OPEN_SLAB over it.
    expect(undersides.get(0)).toBeCloseTo(12 - OPEN_SLAB.value, 2);
    // At the real place (秋葉原) no monorail is drawn: it stays solid.
    expect(await openOverStreets(geometry, matrix, open, onlyMonorail)).toBeNull();
  });

  it("keeps solid one a drawn monorail only clips, a street under it or not (千葉駅's JR building, round 3)", async () => {
    const { geometry, matrix } = tile(boxes);
    // Across the deck's north end, east–west: about 21 m inside a deck about 95 m long.
    const clip = street(20, -40, 10);
    const withStreet: WaysOf = async () => ({
      streets: [street(3, -182, 29)],
      viaducts: [],
      monorails: [{ coords: clip.coords }],
    });
    expect(await openOverStreets(geometry, matrix, open, withStreet, () => true)).toBeNull();
  });
});

describe("the 無壁舎 read with the building records", () => {
  it("reads bldg:class from a b3dm batch table, null where none is open or there is no table", () => {
    const tableOf = (classes: unknown[]) => {
      const header = new TextEncoder().encode(JSON.stringify({ [RECORD_KEYS.class]: classes }));
      const length = Math.ceil(header.length / 8) * 8;
      const buffer = new Uint8Array(length).fill(0x20);
      buffer.set(header, 0);
      const table = new BatchTable(buffer.buffer, classes.length, 0, length, 0);
      return Object.assign(new Group(), { batchTable: table });
    };
    const { open } = readBuildingRecords(tableOf(["堅ろう建物", "普通無壁舎"]), new Mesh());
    expect(open).toEqual(new Uint8Array([0, 1]));
    expect(readBuildingRecords(tableOf(["堅ろう建物", "普通建物"]), new Mesh()).open).toBeNull();
    expect(readBuildingRecords(new Group(), new Mesh()).open).toBeUndefined();
  });
});
