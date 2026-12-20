import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from "../src/gpu";
import { TERRAIN_SEGMENTS } from "../src/config";
import { geodeticToEcef } from "../src/geo/ellipsoid";
import { computeBuildingFacade } from "../src/world/buildingFacadeData";
import {
  FEET,
  type FeetGrid,
  type FeetInput,
  SAMPLE_STEP_M,
  applyFeet,
  feetGrid,
  feetInput,
  feetTiles,
  footReads,
  lowerFeet,
  planFeet,
  tileGrid,
} from "../src/world/buildingFeet";
import { facadeAttributeSteps } from "../src/world/facadeData";
import { OPEN_SLAB } from "../src/world/openStructures";
import { gridI } from "../src/world/terrainSurface";
import { tileVertex } from "../src/world/tileDem";

// 千葉駅東口 (35.6128, 140.1152) on the WGS84 ellipsoid (h = 0), and its east / north / up.
const LAT = 35.6128;
const LON = 140.1152;
const phi = (LAT * Math.PI) / 180;
const lam = (LON * Math.PI) / 180;
const o = geodeticToEcef(LAT, LON, 0);
const origin = new Vector3(o.x, o.y, o.z);
const up = new Vector3(Math.cos(phi) * Math.cos(lam), Math.cos(phi) * Math.sin(lam), Math.sin(phi));
const east = new Vector3(-Math.sin(lam), Math.cos(lam), 0);
const north = up.clone().cross(east);

/** A box per feature: [id, x0, z0, x1, z1, base, top] in east / north / up metres from the origin. */
type Box = [number, number, number, number, number, number, number];

/**
 * LOD1 boxes as PLATEAU's tiles hold them: each wall a quad of its own (two triangles, the lower one
 * with the two base corners), a roof and a floor; the mesh's frame east / up / −north at the origin.
 */
function tile(boxes: Box[]): { geometry: BufferGeometry; matrix: Matrix4 } {
  const matrix = new Matrix4().makeBasis(east, up, north.clone().negate()).setPosition(origin);
  const positions: number[] = [];
  const ids: number[] = [];
  const index: number[] = [];
  const vertex = (id: number, x: number, y: number, z: number) => {
    positions.push(x, y, -z);
    ids.push(id);
    return ids.length - 1;
  };
  for (const [id, x0, z0, x1, z1, base, top] of boxes) {
    const corners = [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ];
    for (let k = 0; k < 4; k++) {
      const [ax, az] = corners[k];
      const [bx, bz] = corners[(k + 1) % 4];
      const a = vertex(id, ax, base, az);
      const b = vertex(id, bx, base, bz);
      const c = vertex(id, bx, top, bz);
      const d = vertex(id, ax, top, az);
      index.push(a, b, c, a, c, d);
    }
    const roof = corners.map(([x, z]) => vertex(id, x, top, z));
    index.push(roof[0], roof[1], roof[2], roof[0], roof[2], roof[3]);
    const floor = corners.map(([x, z]) => vertex(id, x, base, z));
    index.push(floor[0], floor[2], floor[1], floor[0], floor[3], floor[2]);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("_batchid", new BufferAttribute(new Float32Array(ids), 1));
  geometry.setIndex(index);
  return { geometry, matrix };
}

/** The mesh's vertices in ECEF (doubles) and their feature ids, as the façade worker reads them. */
function worldOf(geometry: BufferGeometry, matrix: Matrix4): { world: Float64Array; ids: Int32Array } {
  const pos = geometry.getAttribute("position");
  const world = new Float64Array(pos.count * 3);
  const ids = new Int32Array(pos.count);
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
    world.set([v.x, v.y, v.z], i * 3);
    ids[i] = geometry.getAttribute("_batchid").getX(i);
  }
  return { world, ids };
}

/** Ground (T.P. m) by how far east of the origin a grid column is, no geoid: a FeetGrid. */
function ground(at: (eastM: number) => number | null): FeetGrid {
  const i0 = gridI(LON);
  const metresPerStep = (2 * Math.PI * 6378137 * Math.cos(phi)) / (2 ** 15 * TERRAIN_SEGMENTS);
  return { vertex: (i) => at((i - i0) * metresPerStep), undulation: () => 0 };
}

/** Each feature's lowest and highest vertex in metres over the origin, from ECEF doubles. */
function spans(world: Float64Array, ids: Int32Array): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  const v = new Vector3();
  for (let i = 0; i < ids.length; i++) {
    const h = v
      .fromArray(world, i * 3)
      .sub(origin)
      .dot(up);
    const [lo, hi] = out.get(ids[i]) ?? [Infinity, -Infinity];
    out.set(ids[i], [Math.min(lo, h), Math.max(hi, h)]);
  }
  return out;
}

function run(boxes: Box[], at: (eastM: number) => number | null, lift: Uint8Array | null = null) {
  const { geometry, matrix } = tile(boxes);
  const { world, ids } = worldOf(geometry, matrix);
  const plan = planFeet(world, ids, geometry.getIndex()!.array, lift, OPEN_SLAB.value)!;
  const reads = footReads(plan, ground(at));
  const lowered = lowerFeet(world, plan, reads);
  const byId = new Map([...reads.id].map((id, k) => [id, { gap: reads.gap[k], drop: reads.drop[k] }]));
  return { geometry, matrix, world, ids, reads, byId, lowered };
}

describe("建物の足: walls down to the drawn ground where it is lower than the base", () => {
  it("takes a floating building's base down to the ground under it, plus the sink, and leaves its roof", () => {
    // Base 10.5 m (the deck's level in DEM5A at 千葉駅), drawn ground 6 m (the plaza).
    const { byId, world, ids } = run([[0, 0, 0, 30, 20, 10.5, 30]], () => 6);
    expect(byId.get(0)!.gap).toBeCloseTo(4.5, 2);
    expect(byId.get(0)!.drop).toBeCloseTo(4.5 + FEET.value.sink, 2);
    const [lo, hi] = spans(world, ids).get(0)!;
    expect(lo).toBeCloseTo(6 - FEET.value.sink, 2);
    expect(hi).toBeCloseTo(30, 3);
  });

  it("never raises a building the ground stands over (partly buried), nor one within min of it", () => {
    const { byId, lowered } = run(
      [
        [0, 0, 0, 20, 20, 5, 20],
        [1, 40, 0, 60, 20, 6.05, 20],
      ],
      () => 6,
    );
    expect(byId.get(0)!.gap).toBeCloseTo(-1, 2);
    expect(byId.get(0)!.drop).toBe(0);
    expect(byId.get(1)!.gap).toBeLessThan(FEET.value.min);
    expect(byId.get(1)!.drop).toBe(0);
    expect(lowered).toBeNull();
  });

  it("holds a building whose base stands CLEARANCE_HEIGHT or more over the ground (on a viaduct: a street may run under)", () => {
    // 東京駅's buildings on the railway viaduct: 13 m over the street; and one just under 4.5 m.
    const { byId } = run(
      [
        [0, 0, 0, 30, 20, 19, 30],
        [1, 50, 0, 70, 20, 10.4, 20],
      ],
      () => 6,
    );
    expect(byId.get(0)!.gap).toBeCloseTo(13, 2);
    expect(byId.get(0)!.drop).toBe(0);
    expect(byId.get(1)!.gap).toBeCloseTo(4.4, 2);
    expect(byId.get(1)!.drop).toBeGreaterThan(4.4);
  });

  it("finds a dip under a long wall between its corners (reads every SAMPLE_STEP_M along the bottom edge)", () => {
    // A 60 m wall whose corners stand on 8 m ground, with a 12 m wide hollow at 5 m in its middle.
    const hollow = (x: number) => (Math.abs(x - 30) < 6 ? 5 : 8);
    const { byId } = run([[0, 0, 0, 60, 10, 8, 20]], hollow);
    expect(SAMPLE_STEP_M).toBeLessThan(6);
    expect(byId.get(0)!.gap).toBeGreaterThan(2.5);
  });

  it("drops a building flat: every base vertex by the same amount, from the lowest ground under it", () => {
    // Ground falling 2 m across the building: the base goes to the low side's level everywhere.
    const { world, ids, byId } = run([[0, 0, 0, 40, 20, 9, 25]], (x) => 8 - x / 20);
    const gap = byId.get(0)!.gap;
    expect(gap).toBeGreaterThan(2.9);
    const v = new Vector3();
    const bases = new Set<number>();
    for (let i = 0; i < ids.length; i++) {
      const h = v
        .fromArray(world, i * 3)
        .sub(origin)
        .dot(up);
      if (h < 20) bases.add(Math.round(h * 1000));
    }
    expect(bases.size).toBe(1);
  });

  it("leaves a 無壁舎 openStructures raised into a slab, and lowers one it was asked to raise but left solid", () => {
    // Feature 0: a slab (OPEN_SLAB thick) up at 14–15 m; feature 1: a 3 m canopy at 9–12 m (too low to raise).
    const lift = new Uint8Array([1, 1]);
    const { byId } = run(
      [
        [0, 0, 0, 20, 20, 15 - OPEN_SLAB.value, 15],
        [1, 40, 0, 60, 20, 9, 12],
      ],
      () => 6,
      lift,
    );
    expect(byId.has(0)).toBe(false);
    expect(byId.get(1)!.drop).toBeGreaterThan(0);
  });

  it("leaves a building whose ground is not known (a DEM tile not there) as it is", () => {
    const { byId, lowered } = run([[0, 0, 0, 20, 20, 10, 20]], () => null);
    expect(Number.isNaN(byId.get(0)!.gap)).toBe(true);
    expect(byId.get(0)!.drop).toBe(0);
    expect(lowered).toBeNull();
  });

  it("reads the drawn grid's vertices from a FeetInput as DemStore does", () => {
    const S = TERRAIN_SEGMENTS;
    const x = 29136;
    const y = 12916;
    const tile = Float32Array.from({ length: 256 * 256 }, (_, k) => (k % 977) * 0.01);
    const grid = feetGrid({
      tiles: [{ x, y, grid: tileGrid(tile, x, y) }],
      geoid: { lat0: 0, lat1: 1, lon0: 0, lon1: 1, n00: 36, n01: 37, n10: 38, n11: 39 },
    });
    const tiles = new Map([[`${x}/${y}`, tile]]);
    for (const [i, j] of [
      [x * S, y * S],
      [x * S + 5, y * S + 77],
      [x * S + S - 1, y * S + S - 1],
    ])
      expect(grid.vertex(i, j)).toBe(tileVertex(tiles, i, j));
    expect(grid.vertex(x * S + S, y * S)).toBeNull();
    expect(grid.undulation(0.5, 0.5)).toBeCloseTo(37.5, 6);
  });

  it("asks for the tiles of the tile's region, and the next ones east and south its edge reads", () => {
    const { geometry, matrix } = tile([[0, 0, 0, 20, 20, 10, 20]]);
    const area = feetTiles(geometry, matrix)!;
    const x = Math.floor(gridI(LON) / TERRAIN_SEGMENTS);
    expect(area.tiles.some(([tx]) => tx === x)).toBe(true);
    expect(area.tiles.length).toBeLessThanOrEqual(4);
  });
});

describe("建物の足: which DEM tiles are waited for", () => {
  it("waits for the near terrain's tiles only, reads a far one if loaded, and leaves the rest out", async () => {
    const { geometry, matrix } = tile([[0, 0, 0, 20, 20, 10, 20]]);
    const { tiles } = feetTiles(geometry, matrix)!;
    const [near, ...far] = tiles;
    const loads: string[] = [];
    const flat = new Float32Array(256 * 256).fill(6);
    const ground = {
      isNear: (x: number, y: number) => x === near[0] && y === near[1],
      isLoaded: () => false,
      load: async (x: number, y: number) => void loads.push(`${x}/${y}`),
      tile: (x: number, y: number) => (x === near[0] && y === near[1] ? flat : null),
      ellipsoidal: (_lat: number, _lon: number, h: number) => h,
    };
    const result = await feetInput(geometry, matrix, ground, null, OPEN_SLAB.value);
    expect(loads).toEqual([`${near[0]}/${near[1]}`]);
    expect(result!.waitedTiles).toBe(1);
    expect(result!.input.tiles.map((t) => [t.x, t.y])).toEqual([near]);
    expect(far.length + 1).toBe(tiles.length);
  });
});

describe("建物の足 in the façade worker: the skirt restyles nothing", () => {
  const boxes: Box[] = [
    [0, 0, 0, 30, 20, 10.5, 30],
    [1, 50, 0, 70, 20, 6, 18],
  ];
  const records = {
    usage: new Uint8Array([1, 1]),
    zone: new Uint8Array([3, 3]),
    storeys: new Uint8Array([6, 4]),
    seed: new Uint32Array([1234, 5678]),
  };

  it("keeps each building's style, tint and storeys as PLATEAU's base gives them, the skirt below at y < 0", () => {
    const { geometry, matrix, world, lowered } = run(boxes, () => 6);
    const ids = geometry.getAttribute("_batchid");
    const idAt = (i: number) => ids.getX(i);
    const count = ids.count;
    const drain = (steps: Generator<void, Float32Array>) => {
      for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
      }
    };
    const { world: before } = worldOf(geometry, matrix);
    const plain = drain(facadeAttributeSteps(count, Float32Array.from(before), idAt, records as never));
    const sunk = new Float32Array(count);
    for (const i of lowered!.moved) sunk[i] = lowered!.feet[idAt(i)];
    const footed = drain(
      facadeAttributeSteps(count, Float32Array.from(before), idAt, records as never, null, sunk),
    );
    const movedSet = new Set(lowered!.moved);
    expect(movedSet.size).toBeGreaterThan(0);
    // Bit for bit the same façade above the base; a sunk vertex reads its drop lower, in storeys.
    for (let i = 0; i < count; i++) {
      expect(footed[i * 2]).toBe(plain[i * 2]);
      if (movedSet.has(i)) expect(footed[i * 2 + 1]).toBeLessThan(0);
      else expect(footed[i * 2 + 1]).toBe(plain[i * 2 + 1]);
    }
    expect(world.length).toBe(before.length);
  });

  it("moves the vertices on the main thread as the worker says, the bounds grown, the signs as without", () => {
    // Shops in a 商業地域, enough of them that some carry 袖看板 (the rule draws by each one's seed).
    const shops: Box[] = Array.from({ length: 30 }, (_, k) => [
      k + 2,
      (k % 6) * 30 - 200,
      Math.floor(k / 6) * 30 + 40,
      (k % 6) * 30 - 185,
      Math.floor(k / 6) * 30 + 52,
      9,
      27,
    ]);
    const { geometry, matrix } = tile([...boxes, ...shops]);
    const shopRecords = {
      usage: Uint8Array.from({ length: 32 }, () => 2),
      zone: Uint8Array.from({ length: 32 }, () => 10),
      storeys: Uint8Array.from({ length: 32 }, () => 5),
      seed: Uint32Array.from({ length: 32 }, (_, k) => 9001 + k * 7919),
    };
    geometry.computeBoundingSphere();
    const radius = geometry.boundingSphere!.radius;
    const S = TERRAIN_SEGMENTS;
    const tx = Math.floor(gridI(LON) / S);
    const flat = Float32Array.from({ length: S * S }, () => 6);
    const { tiles } = feetTiles(geometry, matrix)!;
    const input: FeetInput = {
      tiles: tiles.map(([x, y]) => ({ x, y, grid: flat })),
      geoid: { lat0: LAT, lat1: LAT, lon0: LON, lon1: LON, n00: 0, n01: 0, n10: 0, n11: 0 },
      lift: null,
      slab: OPEN_SLAB.value,
    };
    expect(tiles.some(([x]) => x === tx)).toBe(true);
    const snapshot = (g: BufferGeometry) => {
      const p = g.getAttribute("position") as BufferAttribute;
      const ids = g.getAttribute("_batchid") as BufferAttribute;
      const attr = (a: BufferAttribute) => ({
        array: a.array,
        itemSize: a.itemSize,
        normalized: false,
        count: a.count,
        stride: a.itemSize,
        offset: 0,
        interleaved: false,
        halfFloat: false,
      });
      return {
        position: attr(p),
        ids: attr(ids),
        matrix: matrix.elements.slice(),
        records: shopRecords,
        index: g.getIndex()!.array as Uint32Array,
      };
    };
    const without = computeBuildingFacade(snapshot(geometry));
    const withFeet = computeBuildingFacade({ ...snapshot(geometry), feet: input });
    expect(withFeet.feet!.lowered).toBe(31);
    expect(withFeet.feet!.checked).toBe(32);
    expect(without.signs).not.toBeNull();
    expect(withFeet.signs).toEqual(without.signs);
    applyFeet(geometry, withFeet.feet!);
    expect(geometry.boundingSphere!.radius).toBeGreaterThan(radius + 4);
    const after = spans(worldOf(geometry, matrix).world, worldOf(geometry, matrix).ids);
    expect(after.get(0)![0]).toBeCloseTo(6 - FEET.value.sink, 1);
    expect(after.get(1)![0]).toBeCloseTo(6, 3);
  });
});
