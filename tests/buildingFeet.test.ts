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
import { OPEN_SLAB, liftOpenStructures } from "../src/world/openStructures";
import { holdOverStreets, retryFeet } from "../src/world/buildingFeetMain";
import { roofShapeSteps } from "../src/world/rooftopPlan";
import { gridJ } from "../src/world/terrainSurface";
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

function run(
  boxes: Box[],
  at: (eastM: number) => number | null,
  raised: Uint8Array | null = null,
  undulation = 0,
) {
  const { geometry, matrix } = tile(boxes);
  const { world, ids } = worldOf(geometry, matrix);
  const plan = planFeet(world, ids, geometry.getIndex()!.array, raised)!;
  const reads = footReads(plan, { ...ground(at), undulation: () => undulation });
  const lowered = lowerFeet(world, plan, reads);
  const byId = new Map([...reads.id].map((id, k) => [id, { gap: reads.gap[k], drop: reads.drop[k] }]));
  return { geometry, matrix, world, ids, reads, byId, lowered };
}

describe("建物の足: walls down to the drawn ground where it is lower than the base", () => {
  it("takes a floating building's base down to the ground under it, plus the sink, and leaves its roof", () => {
    // Base 10.4 m, drawn ground 6 m (千葉駅東口's plaza): a 4.4 m gap, just under FEET_HOLD.
    const { byId, world, ids } = run([[0, 0, 0, 30, 20, 10.4, 30]], () => 6);
    expect(byId.get(0)!.gap).toBeCloseTo(4.4, 2);
    expect(byId.get(0)!.drop).toBeCloseTo(4.4 + FEET.value.sink, 2);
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

  it("leaves a 無壁舎 liftOpenStructures raised into a slab (however big, by its record, not its thickness), and lowers one it was asked to raise but left solid", () => {
    // Feature 0: a 400 m deck 6–15 m (raised to a slab at 14–15 m); feature 1: a 3 m canopy at 9–12 m (too low to raise).
    const boxes: Box[] = [
      [0, 0, 0, 400, 20, 6, 15],
      [1, 440, 0, 460, 20, 9, 12],
    ];
    const { geometry, matrix } = tile(boxes);
    // As BuildingFacadePlugin does: the raised slabs are those liftOpenStructures gave an underside.
    const undersides = new Map<number, number>();
    liftOpenStructures(geometry, matrix, new Uint8Array([1, 1]), undersides);
    const raised = new Uint8Array(2);
    for (const id of undersides.keys()) raised[id] = 1;
    expect([...raised]).toEqual([1, 0]);
    const { world, ids } = worldOf(geometry, matrix);
    const plan = planFeet(world, ids, geometry.getIndex()!.array, raised)!;
    const reads = footReads(
      plan,
      ground(() => 6),
    );
    expect([...reads.id]).toEqual([1]);
    expect(reads.drop[0]).toBeGreaterThan(0);
    expect(OPEN_SLAB.value).toBeGreaterThan(0);
  });

  it("leaves a flat piece with no height over its base band (it would sink whole)", () => {
    const { byId } = run([[0, 0, 0, 20, 20, 10, 10.2]], () => 6);
    expect(byId.has(0)).toBe(false);
  });

  it("compares the ellipsoidal base with the orthometric ground through the geoid", () => {
    // Base 46.5 m over the ellipsoid, ground 6 m T.P., geoid 36.9 m: a 3.6 m gap, not 40.5.
    const { byId } = run([[0, 0, 0, 20, 20, 46.5, 60]], () => 6, null, 36.9);
    expect(byId.get(0)!.gap).toBeCloseTo(3.6, 2);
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

  it("asks for the tiles of the tile's region, with a cell of margin on every side", () => {
    const { geometry, matrix } = tile([[0, 0, 0, 20, 20, 10, 20]]);
    const S = TERRAIN_SEGMENTS;
    // A region whose west edge sits on a z15 tile's west edge: the tile west of it is asked for too.
    const x = Math.floor(gridI(LON) / S);
    const y = Math.floor(gridJ(LAT) / S);
    const west = ((x / 32768) * 360 - 180) * (Math.PI / 180);
    const deg = Math.PI / 180;
    const region = [west, (LAT - 0.001) * deg, west + 0.002 * deg, (LAT + 0.001) * deg];
    const area = feetTiles(geometry, matrix, region)!;
    expect(area.tiles.some(([tx, ty]) => tx === x - 1 && ty === y)).toBe(true);
    expect(area.tiles.some(([tx, ty]) => tx === x && ty === y)).toBe(true);
    expect(area.tiles.length).toBeLessThanOrEqual(9);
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
    const result = await feetInput(geometry, matrix, ground, null);
    expect(loads).toEqual([`${near[0]}/${near[1]}`]);
    expect(result!.waitedTiles).toBe(1);
    expect(result!.input.tiles.map((t) => [t.x, t.y])).toEqual([near]);
    expect(far.length + 1).toBe(tiles.length);
  });
});

describe("建物の足 in the façade worker: the skirt restyles nothing", () => {
  const boxes: Box[] = [
    [0, 0, 0, 30, 20, 10.4, 30],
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
      raised: null,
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

/** The façade worker's answer for `boxes` over flat 6 m ground (and its geometry, still PLATEAU's). */
function workerAnswer(boxes: Box[]) {
  const { geometry, matrix } = tile(boxes);
  const S = TERRAIN_SEGMENTS;
  const flat = Float32Array.from({ length: S * S }, () => 6);
  const { tiles } = feetTiles(geometry, matrix)!;
  const p = geometry.getAttribute("position") as BufferAttribute;
  const ids = geometry.getAttribute("_batchid") as BufferAttribute;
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
  const data = computeBuildingFacade({
    position: attr(p),
    ids: attr(ids),
    matrix: matrix.elements.slice(),
    records: null,
    index: geometry.getIndex()!.array as Uint32Array,
    feet: {
      tiles: tiles.map(([x, y]) => ({ x, y, grid: flat })),
      geoid: { lat0: LAT, lat1: LAT, lon0: LON, lon1: LON, n00: 0, n01: 0, n10: 0, n11: 0 },
      raised: null,
    },
  });
  return { geometry, matrix, data };
}

/** East / north metres from the origin to [lon, lat]. */
const lonLatAt = (eastM: number, northM: number): [number, number] => [
  LON + eastM / ((Math.PI / 180) * 6378137 * Math.cos(phi)),
  LAT + northM / ((Math.PI / 180) * 6356752 * 1.0007),
];

describe("建物の足 on the main thread: streets under, late DEM, the roofs", () => {
  it("holds a building lowered 1.5 m or more that a street runs under, and puts its façade back", async () => {
    // Feature 0 (4.4 m gap) has a street across it; feature 1 (4.4 m too) has none.
    const { geometry, matrix, data } = workerAnswer([
      [0, 0, 0, 30, 20, 10.4, 30],
      [1, 60, 0, 90, 20, 10.4, 30],
    ]);
    const feet = data.feet!;
    expect(feet.lowered).toBe(2);
    const plainY = new Map<number, number>();
    const idsAttr = geometry.getAttribute("_batchid");
    for (const i of feet.moved) if (idsAttr.getX(i) === 0) plainY.set(i, data.facade[i * 2 + 1]);
    const street = { coords: [...lonLatAt(-10, 10), ...lonLatAt(40, 10)] };
    const ways = async () => ({ streets: [street], viaducts: [] });
    const held = await holdOverStreets(geometry, matrix, feet, data.facade, ways);
    expect(held).toEqual({ held: 1 });
    expect(feet.lowered).toBe(1);
    expect(feet.feet![0]).toBe(0);
    expect(feet.feet![1]).toBeGreaterThan(4);
    expect([...feet.moved].every((i) => idsAttr.getX(i) === 1)).toBe(true);
    // Its base's façade y back to PLATEAU's (about 0 at the base), from the sunk −4.6 m × scale.
    for (const [i, y] of plainY) {
      expect(y).toBeLessThan(0);
      // Within the façade's Float32 ECEF steps (0.25 m at 6,370 km) of 0.
      expect(Math.abs(data.facade[i * 2 + 1])).toBeLessThan(0.3);
    }
  });

  it("lowers a shown mesh's buildings whose ground was not known once their DEM comes", async () => {
    const { geometry, matrix } = tile([[0, 0, 0, 30, 20, 9, 30]]);
    const count = geometry.getAttribute("position").count;
    geometry.setAttribute("facade", new BufferAttribute(new Float32Array(count * 2), 2));
    const facade = geometry.getAttribute("facade") as BufferAttribute;
    // The façade as PLATEAU's base gives it: y = height over the base (scale 1).
    const before = worldOf(geometry, matrix);
    const v = new Vector3();
    for (let i = 0; i < count; i++)
      facade.setY(
        i,
        v
          .fromArray(before.world, i * 3)
          .sub(origin)
          .dot(up) - 9,
      );
    geometry.computeBoundingSphere();
    const radius = geometry.boundingSphere!.radius;
    let isIn = false;
    const flat = new Float32Array(256 * 256).fill(6);
    const ground = {
      isLoaded: () => isIn,
      load: async () => undefined,
      tile: () => (isIn ? flat : null),
      ellipsoidal: (_lat: number, _lon: number, h: number) => h,
    };
    const noWays = async () => ({ streets: [], viaducts: [] });
    const unknown = new Uint8Array([1]);
    const first = await retryFeet(geometry, matrix, null, unknown, ground, noWays);
    expect(Number.isNaN(first!.reads.gap[0])).toBe(true);
    expect(first!.feet).toBeNull();
    isIn = true;
    const second = await retryFeet(geometry, matrix, null, unknown, ground, noWays);
    expect(second!.reads.gap[0]).toBeCloseTo(3, 2);
    const after = worldOf(geometry, matrix);
    expect(spans(after.world, after.ids).get(0)![0]).toBeCloseTo(6 - FEET.value.sink, 2);
    let lowest = Infinity;
    for (let i = 0; i < count; i++) lowest = Math.min(lowest, facade.getY(i));
    expect(lowest).toBeCloseTo(-(3 + FEET.value.sink), 1);
    expect(geometry.boundingSphere!.radius).toBeGreaterThan(radius + 3);
  });

  it("gives the roofs PLATEAU's height back: the roof's y less its foot less the drop", () => {
    const { geometry, matrix, data } = workerAnswer([[0, 0, 0, 30, 20, 9, 30]]);
    const tallOf = (g: BufferGeometry, drop: number) => {
      const p = g.getAttribute("position");
      const ids = g.getAttribute("_batchid");
      const steps = roofShapeSteps(
        {
          count: p.count,
          at: (i, into) => {
            into[0] = p.getX(i);
            into[1] = p.getY(i);
            into[2] = p.getZ(i);
          },
          idAt: (i) => ids.getX(i),
          index: g.getIndex()!.array,
        },
        () => true,
      );
      for (;;) {
        const r = steps.next();
        if (r.done) return r.value[0].y - r.value[0].base - drop;
      }
    };
    const plain = tallOf(geometry, 0);
    applyFeet(geometry, data.feet!);
    expect(tallOf(geometry, 0)).toBeGreaterThan(plain + 3);
    expect(tallOf(geometry, data.feet!.feet![0])).toBeCloseTo(plain, 2);
    expect(matrix).toBeDefined();
  });
});
