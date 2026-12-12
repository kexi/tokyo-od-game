import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import {
  HIGHEST_EDGE,
  LOWEST_EDGE,
  PROJECTION_FROM_BUILDING,
  PROJECTION_OVER_ROAD,
} from "../src/law/signboardStandards";
import { CLEARANCE_HEIGHT } from "../src/law/roadStandards";
import type { BuildingRecords } from "../src/world/buildingRecords";
import { computeBuildingFacade } from "../src/world/buildingFacadeData";
import {
  facadeRule,
  signboardRule,
  usageCode,
  ZONES,
  zoneCode,
  type BuildingFacts,
} from "../src/world/districtRules";
import { unpackFacade } from "../src/world/facadeData";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import {
  SIGNBOARD_ASSUMPTIONS,
  SIGNBOARD_CLEARANCE,
  SIGNBOARD_MAX_HEIGHT,
  SIGNBOARD_MAX_PANELS,
  SIGNBOARD_SIZE,
} from "../src/world/signboardAssumptions";
import {
  distanceToSegment,
  faceOf,
  panelsOf,
  planColumns,
  segmentsApart,
  SignSurroundings,
  type SignBuilding,
  type SignObstacle,
  type Wall,
  type WireLine,
} from "../src/world/signboardPlan";
import {
  SIGNBOARD_ART,
  SIGNBOARD_SHEET,
  SIGNBOARD_SHOPS,
  SIGNBOARD_SHOPS_PATH,
} from "../src/world/signboardShops";

const ROOT = join(import.meta.dirname, "..");
const LAT0 = 35.694;
const LON0 = 139.703; // 新宿三丁目のあたり
const frame = new LocalFrame(LAT0, LON0, 40);
const M_LAT = 1 / 110_950;
const M_LON = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));

/** A street through points x east, y north (m). */
const street = (pts: Array<[number, number]>, width: number, over: Partial<RoadLine> = {}): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [LON0 + x * M_LON, LAT0 + y * M_LAT]),
  width,
  oneway: 0,
  kind: "local",
  ...over,
});
/** An east–west street of `width` along z = 0. */
const ew = (width: number, over: Partial<RoadLine> = {}) =>
  street(
    [
      [-100, 0],
      [100, 0],
    ],
    width,
    over,
  );
const graphOf = (...lines: RoadLine[]) => new RoadGraph(lines, frame);

/** The walls of a box x0…x1 × z0…z1 (local frame, z south), each with its outward side to (b − a) × up. */
const box = (x0: number, x1: number, z0: number, z1: number): Wall[] =>
  [
    // North (−z), east, south, west.
    { ax: x1, az: z0, bx: x0, bz: z0 },
    { ax: x1, az: z1, bx: x1, bz: z0 },
    { ax: x0, az: z1, bx: x1, bz: z1 },
    { ax: x0, az: z0, bx: x0, bz: z1 },
  ].map(({ ax, az, bx, bz }) => {
    // Turned so that out = (−dz, dx) points away from the box's middle.
    const ox = -(bz - az);
    const oz = bx - ax;
    const isOut = ox * ((ax + bx) / 2 - (x0 + x1) / 2) + oz * ((az + bz) / 2 - (z0 + z1) / 2) > 0;
    return isOut ? { ax, az, bx, bz } : { ax: bx, az: bz, bx: ax, bz: az };
  });
/** A building 10 m wide south of the street, `gap` m behind its edge. */
const shopSouth = (width: number, gap: number, over: Partial<SignBuilding> = {}): SignBuilding => ({
  seed: 12345,
  columns: 1,
  zone: zoneCode("商業地域"),
  walls: box(0, 10, width / 2 + gap, width / 2 + gap + 12),
  ...over,
});
const around = (graph: RoadGraph, obstacles: SignObstacle[] = [], wires: WireLine[] = []) =>
  new SignSurroundings(graph, obstacles, wires);
const tipOf = (c: { x: number; z: number; ox: number; oz: number; width: number }) => {
  const out = SIGNBOARD_SIZE.value.wallGap + c.width;
  return { x: c.x + c.ox * out, z: c.z + c.oz * out, out };
};

const facts = (usage: string, zone: string, over: Partial<BuildingFacts> = {}): BuildingFacts => ({
  usage: usageCode(usage),
  zone: zoneCode(zone),
  storeys: 6,
  tallM: 20,
  ...over,
});
const grid = Array.from({ length: 200 }, (_, i) => (i + 0.5) / 200);
/** Share of buildings (with a shop front) that carry signs, over the grid of their random number. */
const share = (f: BuildingFacts) => {
  const facade = { ...facadeRule(f, 0.5, 0), shopFront: true };
  return grid.filter((r) => signboardRule(f, facade, r, 0.5).columns > 0).length / grid.length;
};

describe("which buildings carry 袖看板 (地区ルール表)", () => {
  it("needs a shop on the first storey", () => {
    const f = facts("商業施設", "商業地域");
    const facade = facadeRule(f, 0.5, 0);
    expect(facade.shopFront).toBe(true);
    expect(signboardRule(f, facade, 0, 0.5).columns).toBe(1);
    expect(signboardRule(f, { ...facade, shopFront: false }, 0, 0.5).columns).toBe(0);
  });

  it("puts most in the commercial zones, fewer elsewhere, and none in the quiet residential ones", () => {
    const commercial = share(facts("商業施設", "商業地域"));
    const neighbourhood = share(facts("商業施設", "近隣商業地域"));
    const residential = share(facts("商業施設", "第1種住居地域"));
    expect(commercial).toBeGreaterThan(neighbourhood);
    expect(neighbourhood).toBeGreaterThan(residential);
    expect(residential).toBeGreaterThan(0);
    for (const zone of [
      "第1種低層住居専用地域",
      "第2種低層住居専用地域",
      "田園住居地域",
      "第1種中高層住居専用地域",
    ])
      for (const usage of ["商業施設", "店舗等併用住宅"]) expect(share(facts(usage, zone)), zone).toBe(0);
  });

  it("starts at three storeys and stops below the towers (丸の内のオフィスには出さない)", () => {
    const low = facts("商業施設", "商業地域", { storeys: 2, tallM: 7 });
    const three = facts("商業施設", "商業地域", { storeys: 3, tallM: 10 });
    expect(share(low)).toBe(0);
    expect(share(three)).toBeGreaterThan(0);
    const { any, office } = SIGNBOARD_MAX_HEIGHT.value;
    const tall = (usage: string, tallM: number) => facts(usage, "商業地域", { storeys: 0, tallM });
    expect(share(tall("商業施設", any + 1))).toBe(0);
    expect(share(tall("業務施設", office + 1))).toBe(0);
    expect(share(tall("商業施設", office + 1))).toBeGreaterThan(0);
  });

  it("gives a shop-house its one sign and a 雑居ビル one a storey, up to the limit", () => {
    const panels = (f: BuildingFacts) =>
      signboardRule(f, { ...facadeRule(f, 0.5, 0), shopFront: true }, 0, 0.5).panels;
    expect(panels(facts("店舗等併用住宅", "商業地域"))).toBe(1);
    expect(panels(facts("商業施設", "商業地域", { storeys: 5, tallM: 17.5 }))).toBe(4);
    expect(panels(facts("商業施設", "商業地域", { storeys: 12, tallM: 42 }))).toBe(
      SIGNBOARD_MAX_PANELS.value.tenants,
    );
  });
});

describe("the walls taken from a tile (signWalls.ts, in the façade worker)", () => {
  const origin = { x: -3_961_000.25, y: 3_346_000.5, z: 3_701_000.75 };
  const toEcef = frame.localToEcef;
  /** An LOD1 box in ECEF offsets from `origin`, two triangles a wall and a roof, unindexed unless asked. */
  const tile = (
    boxes: Array<{ x0: number; x1: number; z0: number; z1: number; tall: number }>,
    over: { open?: boolean } = {},
  ) => {
    const positions: number[] = [];
    const ids: number[] = [];
    const put = (id: number, x: number, y: number, z: number) => {
      const e = toEcef.elements;
      positions.push(
        e[0] * x + e[4] * y + e[8] * z + e[12] - origin.x,
        e[1] * x + e[5] * y + e[9] * z + e[13] - origin.y,
        e[2] * x + e[6] * y + e[10] * z + e[14] - origin.z,
      );
      ids.push(id);
    };
    for (const [id, b] of boxes.entries()) {
      const walls = box(b.x0, b.x1, b.z0, b.z1);
      for (const w of over.open ? walls.slice(1) : walls) {
        // Outward winding: (b − a) × up is the way out.
        put(id, w.ax, 0, w.az);
        put(id, w.bx, 0, w.bz);
        put(id, w.bx, b.tall, w.bz);
        put(id, w.ax, 0, w.az);
        put(id, w.bx, b.tall, w.bz);
        put(id, w.ax, b.tall, w.az);
      }
      put(id, b.x0, b.tall, b.z0);
      put(id, b.x1, b.tall, b.z1);
      put(id, b.x1, b.tall, b.z0);
    }
    return { positions: new Float32Array(positions), ids: new Uint16Array(ids) };
  };
  const attributeOf = (array: Float32Array | Uint16Array, itemSize: number) => ({
    array,
    itemSize,
    normalized: false,
    count: array.length / itemSize,
    stride: itemSize,
    offset: 0,
    interleaved: false,
    halfFloat: false,
  });
  const records = (seeds: number[], usage = "商業施設"): BuildingRecords => ({
    usage: Uint8Array.from(seeds, () => usageCode(usage)),
    zone: Uint8Array.from(seeds, () => zoneCode("商業地域")),
    storeys: Uint8Array.from(seeds, () => 0),
    seed: Uint32Array.from(seeds),
  });
  const compute = (t: ReturnType<typeof tile>, r: BuildingRecords | null, isIndexed = false) =>
    computeBuildingFacade({
      position: attributeOf(t.positions, 3),
      ids: attributeOf(t.ids, 1),
      matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, origin.x, origin.y, origin.z, 1],
      records: r,
      index: isIndexed ? Uint16Array.from({ length: t.ids.length }, (_, i) => i) : null,
    });
  const many = Array.from({ length: 40 }, (_, i) => ({
    x0: i * 12,
    x1: i * 12 + 10,
    z0: 5,
    z1: 17,
    tall: 20,
  }));
  const seeds = many.map((_, i) => 1000 + i * 7919);

  it("finds each building's base walls to a few centimetres, looking outwards", () => {
    const { signs } = compute(tile(many), records(seeds));
    expect(signs).not.toBeNull();
    if (!signs) return;
    expect(signs.seed.length).toBeGreaterThan(20);
    const m = frame.ecefToLocal.elements;
    const local = (at: number) => {
      const [x, y, z] = [signs.edges[at], signs.edges[at + 1], signs.edges[at + 2]];
      return { x: m[0] * x + m[4] * y + m[8] * z + m[12], z: m[2] * x + m[6] * y + m[10] * z + m[14] };
    };
    for (let k = 0; k < signs.seed.length; k++) {
      const b = many[seeds.indexOf(signs.seed[k])];
      expect(signs.start[k + 1] - signs.start[k]).toBe(4);
      for (let w = signs.start[k]; w < signs.start[k + 1]; w++) {
        const p = local(w * 6);
        const q = local(w * 6 + 3);
        for (const c of [p, q]) {
          // Float32 ECEF would be up to 0.25 m off here.
          expect(Math.min(Math.abs(c.x - b.x0), Math.abs(c.x - b.x1))).toBeLessThan(0.05);
          expect(Math.min(Math.abs(c.z - b.z0), Math.abs(c.z - b.z1))).toBeLessThan(0.05);
        }
        const out = { x: -(q.z - p.z), z: q.x - p.x };
        const away = { x: (p.x + q.x) / 2 - (b.x0 + b.x1) / 2, z: (p.z + q.z) / 2 - (b.z0 + b.z1) / 2 };
        expect(out.x * away.x + out.z * away.z).toBeGreaterThan(0);
      }
    }
  });

  it("reads the same walls through an index, and the same on every load", () => {
    const plain = compute(tile(many), records(seeds));
    expect(compute(tile(many), records(seeds), true).signs).toEqual(plain.signs);
    expect(compute(tile(many), records(seeds)).signs).toEqual(plain.signs);
  });

  it("hangs signs only on buildings whose façade has the shop front", () => {
    const { signs, facade } = compute(tile(many), records(seeds, "業務施設"));
    const perBuilding = facade.length / 2 / many.length;
    const withShop = new Set(
      many.flatMap((_, i) => (unpackFacade(facade[i * perBuilding * 2]).shopFront ? [seeds[i]] : [])),
    );
    expect(withShop.size).toBeLessThan(many.length);
    for (const seed of signs?.seed ?? []) expect(withShop.has(seed)).toBe(true);
  });

  it("leaves out a building without an id, and the coarse copies whose walls do not close", () => {
    expect(compute(tile(many), null).signs).toBeNull();
    expect(compute(tile(many), records(seeds.map(() => 0))).signs).toBeNull();
    expect(compute(tile(many, { open: true }), records(seeds)).signs).toBeNull();
  });
});

describe("which wall they hang on", () => {
  it("hangs at a corner of the wall that faces the street, square to it, over the street", () => {
    const { columns, skip } = planColumns(shopSouth(6, 0.5), around(graphOf(ew(6))));
    expect(skip).toBeNull();
    expect(columns).toHaveLength(1);
    const [c] = columns;
    expect(c.z).toBeCloseTo(3.5, 2);
    expect(c.oz).toBeCloseTo(-1, 3);
    expect(Math.min(c.x, 10 - c.x)).toBeLessThan(1);
  });

  it("puts none on a building away from every street, nor on one whose wall only looks at another", () => {
    const graph = around(graphOf(ew(6)));
    expect(planColumns(shopSouth(6, 8), graph)).toEqual({ columns: [], skip: "no-street" });
  });

  it("puts none along a bridge, a tunnel or a road off the ground", () => {
    for (const over of [{ bridge: true }, { tunnel: true }, { structure: "viaduct", level: 1 } as const])
      expect(planColumns(shopSouth(6, 0.5), around(graphOf(ew(6, over)))).columns).toHaveLength(0);
  });

  it("chooses the wider street at a corner", () => {
    // A building in the south-east corner of a crossing: 16 m street to the north, 4 m to the west.
    const graph = graphOf(
      ew(16),
      street(
        [
          [-2.5, 60],
          [-2.5, -60],
        ],
        4,
      ),
    );
    const walls = box(0, 10, 8.5, 20);
    const { columns } = planColumns({ seed: 5, columns: 1, zone: 10, walls }, around(graph));
    expect(columns[0].oz).toBeCloseTo(-1, 3);
  });

  it("stays within 1 m over the road's edge and 1.5 m of the building, or is not hung (条例)", () => {
    const graph = around(graphOf(ew(6)));
    for (const gap of [-1.2, -0.6, -0.3, 0, 0.2, 0.5, 1, 2, 2.9]) {
      for (let seed = 1; seed < 30; seed++) {
        const { columns } = planColumns(shopSouth(6, gap, { seed: seed * 7717 }), graph);
        for (const c of columns) {
          const { z, out } = tipOf(c);
          expect(3 - z, `gap ${gap}`).toBeLessThanOrEqual(PROJECTION_OVER_ROAD.value + 1e-2);
          expect(out).toBeLessThanOrEqual(PROJECTION_FROM_BUILDING.value + 1e-6);
          expect(c.width).toBeGreaterThanOrEqual(SIGNBOARD_SIZE.value.minWidth);
        }
      }
    }
    // A wall standing 0.6 m into the mapped road has no room left for the least sign.
    expect(planColumns(shopSouth(6, -0.6), graph)).toEqual({ columns: [], skip: "narrow" });
    expect(planColumns(shopSouth(6, 0), graph).columns).toHaveLength(1);
  });

  it("moves to the other corner off a pole, a signal or a wire, and gives up when both are taken", () => {
    const graph = graphOf(ew(6));
    const building = shopSouth(6, 0.5);
    const [free] = planColumns(building, around(graph)).columns;
    const near = tipOf(free);
    const pole = { x: near.x, z: near.z, clear: SIGNBOARD_CLEARANCE.value.furniture };
    const [moved] = planColumns(building, around(graph, [pole])).columns;
    expect(Math.abs(moved.x - free.x)).toBeGreaterThan(5);
    const tip = tipOf(moved);
    expect(distanceToSegment(pole.x, pole.z, moved.x, moved.z, tip.x, tip.z)).toBeGreaterThanOrEqual(
      pole.clear,
    );
    // Wires along the whole front, 0.3 m outside the road's edge.
    const wire = { ax: -20, az: 3.2, bx: 30, bz: 3.2 };
    expect(planColumns(building, around(graph, [], [wire]))).toEqual({ columns: [], skip: "wires" });
    const other = tipOf(moved);
    const posts = [pole, { x: other.x, z: other.z, clear: 1 }];
    expect(planColumns(building, around(graph, posts))).toEqual({ columns: [], skip: "furniture" });
  });

  it("gives a wide building its second column on another corner", () => {
    const { columns } = planColumns(shopSouth(6, 0.5, { columns: 2 }), around(graphOf(ew(6))));
    expect(columns).toHaveLength(2);
    expect(Math.hypot(columns[0].x - columns[1].x, columns[0].z - columns[1].z)).toBeGreaterThan(4);
  });

  it("is the same for the same building, wherever the frame's origin is", () => {
    const building = shopSouth(6, 0.5, { seed: 99 });
    const here = planColumns(building, around(graphOf(ew(6)))).columns[0];
    expect(planColumns(building, around(graphOf(ew(6)))).columns[0]).toEqual(here);
    const moved = new LocalFrame(LAT0 + 0.002, LON0 + 0.003, 40);
    const m = moved.transformFrom(frame).elements;
    const shift = (x: number, z: number) => ({
      x: m[0] * x + m[8] * z + m[12],
      z: m[2] * x + m[10] * z + m[14],
    });
    const walls = building.walls.map((w) => {
      const a = shift(w.ax, w.az);
      const b = shift(w.bx, w.bz);
      return { ax: a.x, az: a.z, bx: b.x, bz: b.z };
    });
    const there = planColumns({ ...building, walls }, around(new RoadGraph([ew(6)], moved))).columns[0];
    const want = shift(here.x, here.z);
    expect(Math.hypot(there.x - want.x, there.z - want.z)).toBeLessThan(0.05);
    expect(there.width).toBeCloseTo(here.width, 2);
  });
});

describe("how high they hang", () => {
  const tower = { seed: 4242, panels: 7, storeyM: 3.5, tallM: 28, zone: zoneCode("商業地域") };

  it("keeps every sign 4.5 m over the road (建築限界) and under the wall's top, one a storey", () => {
    expect(LOWEST_EDGE.value.shared).toBe(CLEARANCE_HEIGHT.value);
    for (const street of [0, 0.8, -0.6, 2])
      for (let seed = 1; seed < 40; seed++) {
        const panels = panelsOf({ ...tower, seed }, 0, 0, street);
        expect(panels.length).toBeGreaterThan(0);
        for (const [i, p] of panels.entries()) {
          expect(p.bottom).toBeGreaterThanOrEqual(street + LOWEST_EDGE.value.shared);
          expect(p.top).toBeLessThanOrEqual(tower.tallM);
          expect(p.top - p.bottom).toBeGreaterThanOrEqual(SIGNBOARD_SIZE.value.minHeight);
          if (i > 0) expect(p.bottom).toBeGreaterThan(panels[i - 1].top);
        }
      }
  });

  it("stays under the 条例's height: 33 m in the residential zones named there, 52 m elsewhere", () => {
    const tall = { ...tower, tallM: 80, panels: 30 };
    const top = (zone: string) =>
      Math.max(...panelsOf({ ...tall, zone: zoneCode(zone) }, 0, 0, 0).map((p) => p.top));
    expect(top("商業地域")).toBeLessThanOrEqual(HIGHEST_EDGE.value.other);
    expect(top("第2種住居地域")).toBeLessThanOrEqual(HIGHEST_EDGE.value.residential);
    expect(top("商業地域")).toBeGreaterThan(top("第2種住居地域"));
  });

  it("hangs a shop-house's one sign on the first storey with room for it", () => {
    const house = { seed: 8, panels: 1, storeyM: 2.8, tallM: 11.2, zone: zoneCode("近隣商業地域") };
    const panels = panelsOf(house, 0, 0, 0);
    expect(panels).toHaveLength(1);
    expect(panels[0].storey).toBe(2);
  });
});

describe("what they say", () => {
  it("shows a building no shop twice in a column, and no bar outside the commercial zones", () => {
    const quiet = ZONES.indexOf("第2種住居地域");
    for (let seed = 1; seed < 200; seed++) {
      const faces = [1, 2, 3, 4, 5, 6, 7].map((s) =>
        faceOf({ seed, zone: zoneCode("商業地域") }, 0, s, SIGNBOARD_SHOPS),
      );
      expect(new Set(faces).size).toBe(faces.length);
      for (const storey of [1, 2, 3, 4])
        expect(SIGNBOARD_SHOPS[faceOf({ seed, zone: quiet }, 0, storey, SIGNBOARD_SHOPS)].kind).not.toBe(
          "bar",
        );
    }
  });

  it("names only invented shops: none matches or contains a real chain's name, and none is used twice", () => {
    const { names } = JSON.parse(
      readFileSync(join(ROOT, "tests/fixtures/signboards/real-chains.json"), "utf8"),
    ) as { names: string[] };
    const plain = (s: string) =>
      s
        .normalize("NFKC")
        .toLowerCase()
        .replaceAll(/[\s・.-]/g, "");
    for (const { trade, name } of SIGNBOARD_SHOPS)
      for (const real of names) {
        expect(plain(name), `${name} / ${real}`).not.toContain(plain(real));
        expect(plain(trade + name), `${trade}${name} / ${real}`).not.toContain(plain(real));
      }
    expect(new Set(SIGNBOARD_SHOPS.map((s) => s.name)).size).toBe(SIGNBOARD_SHOPS.length);
  });

  it("draws the sheet from the same list the game reads (just make-signboard-textures)", () => {
    expect(SIGNBOARD_SHOPS).toHaveLength(SIGNBOARD_SHEET.columns * SIGNBOARD_SHEET.rows);
    const written: unknown = JSON.parse(readFileSync(join(ROOT, SIGNBOARD_SHOPS_PATH), "utf8"));
    expect(written).toEqual(JSON.parse(JSON.stringify(SIGNBOARD_ART)));
    const png = readFileSync(join(ROOT, "assets/signboards/textures/signboards.png"));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([
      SIGNBOARD_SHEET.columns * SIGNBOARD_SHEET.face[0],
      SIGNBOARD_SHEET.rows * SIGNBOARD_SHEET.face[1],
    ]);
  });
});

describe("assumptions and statutes are kept apart", () => {
  it("marks every assumed value as unverified and says why", () => {
    for (const [name, a] of Object.entries(SIGNBOARD_ASSUMPTIONS)) {
      expect(a.verified, name).toBe(false);
      expect(a.reason, name).toMatch(/^未確認。.{10,}/u);
    }
  });

  it("cites the 条例's table for each statute value", () => {
    for (const s of [PROJECTION_FROM_BUILDING, PROJECTION_OVER_ROAD, LOWEST_EDGE, HIGHEST_EDGE])
      expect(s.source).toContain("別表第三");
  });
});

it("measures the distance between two segments (wires beside a sign)", () => {
  expect(segmentsApart(0, 0, 2, 0, 1, -1, 1, 1)).toBe(0);
  expect(segmentsApart(0, 0, 2, 0, 0, 0.5, 2, 0.5)).toBeCloseTo(0.5, 9);
  expect(segmentsApart(0, 0, 1, 0, 3, 0, 4, 0)).toBeCloseTo(2, 9);
});

/** The class itself, with a stand-in for the near town and the ground. */
describe("the signs in the world (Signboards)", () => {
  const setUp = async () => {
    const { Signboards } = await import("../src/world/signboards");
    const { Scene, PerspectiveCamera, Object3D } = await import("three");
    const m = frame.localToEcef.elements;
    const ecef = (x: number, z: number) => [
      m[0] * x + m[8] * z + m[12],
      m[1] * x + m[9] * z + m[13],
      m[2] * x + m[10] * z + m[14],
    ];
    const walls = box(0, 10, 3.5, 15);
    const signs = {
      seed: Uint32Array.of(4242),
      columns: Uint8Array.of(1),
      panels: Uint8Array.of(4),
      zone: Uint8Array.of(zoneCode("商業地域")),
      storeyM: Float32Array.of(3.5),
      tallM: Float32Array.of(17.5),
      start: Uint32Array.of(0, 4),
      edges: Float64Array.from(walls.flatMap((w) => [...ecef(w.ax, w.az), ...ecef(w.bx, w.bz)])),
    };
    const state = { frame, ground: 0 as number | null, isHidden: false };
    const source = { signTiles: new Map([[new Object3D(), [signs]]]), signTilesVersion: 1 };
    const signboards = new Signboards(new Scene(), {
      source,
      groundAt: () => state.ground,
      isOpen: () => true,
      isHidden: () => state.isHidden,
      frame: () => state.frame,
    });
    const camera = new PerspectiveCamera();
    let now = performance.now();
    /** A few seconds of frames. */
    const run = () => {
      for (let i = 0; i < 10; i++) signboards.update(camera, (now += 500));
      return signboards.stats();
    };
    return { signboards, source, state, signs, run };
  };

  it("hangs a building's signs once the streets are known, and lets go of them with its last tile", async () => {
    const { signboards, source, signs, run } = await setUp();
    expect(run().panels).toBe(0);
    signboards.setStreets(graphOf(ew(6)));
    const { panels, drawn } = run();
    expect(panels).toBeGreaterThan(0);
    expect(drawn).toBe(panels);
    // The same building in a second tile is still one building.
    const { Object3D } = await import("three");
    const [first] = source.signTiles.keys();
    source.signTiles.set(new Object3D(), [signs]);
    source.signTilesVersion++;
    expect(run().drawn).toBe(panels);
    source.signTiles.delete(first);
    source.signTilesVersion++;
    expect(run().drawn).toBe(panels);
    source.signTiles.clear();
    source.signTilesVersion++;
    expect(run()).toMatchObject({ buildings: 0, drawn: 0 });
  });

  it("draws none where its building is left out for a landmark, and follows the ground", async () => {
    const { signboards, state, run } = await setUp();
    signboards.setStreets(graphOf(ew(6)));
    state.ground = null;
    expect(run().drawn).toBe(0);
    state.ground = 1;
    expect(run().drawn).toBeGreaterThan(0);
    const lowest = Math.min(...signboards.list()[0].panels.map((p) => p.bottom));
    expect(lowest).toBeGreaterThanOrEqual(1 + LOWEST_EDGE.value.shared);
    state.isHidden = true;
    expect(run().drawn).toBe(0);
  });

  it("stays on its wall through a move of the origin, and places nothing by the old streets", async () => {
    const { signboards, source, signs, state, run } = await setUp();
    signboards.setStreets(graphOf(ew(6)));
    const before = run();
    const [old] = signboards.list();
    const next = new LocalFrame(LAT0 + 0.001, LON0 - 0.001, 40);
    const move = next.transformFrom(frame);
    state.frame = next;
    signboards.reanchor(move, next.rotationFrom(frame));
    // A building arriving before the new frame's streets waits for them.
    const { Object3D } = await import("three");
    source.signTiles.set(new Object3D(), [{ ...signs, seed: Uint32Array.of(777) }]);
    source.signTilesVersion++;
    expect(run().panels).toBe(before.panels);
    const [moved] = signboards.list();
    signboards.setStreets(new RoadGraph([ew(6)], next));
    run();
    const again = signboards.list().find((c) => c.seed === old.seed)!;
    expect(Math.hypot(again.x - moved.x, again.z - moved.z)).toBeLessThan(0.05);
    expect(again.panels.map((p) => p.face)).toEqual(old.panels.map((p) => p.face));
    expect(signboards.list().some((c) => c.seed === 777)).toBe(true);
  });
});
