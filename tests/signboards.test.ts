import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Object3D, PerspectiveCamera, Scene, Vector3 } from "../src/gpu";
import { afterEach, describe, expect, it } from "vitest";
import { GRAPHICS } from "../src/device";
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
  isShopOpen,
  signboardRule,
  usageCode,
  zoneCode,
  type BuildingFacts,
} from "../src/world/districtRules";
import { facadeUniforms } from "../src/world/facade";
import { unpackFacade } from "../src/world/facadeData";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import {
  SIGNBOARD_ASSUMPTIONS,
  SIGNBOARD_CLEARANCE,
  SIGNBOARD_MAX_HEIGHT,
  SIGNBOARD_MAX_PANELS,
  SIGNBOARD_SIZE,
  SIGNBOARD_WALL,
} from "../src/world/signboardAssumptions";
import {
  distanceToSegment,
  explainWalls,
  faceOf,
  kindsOf,
  panelsOf,
  planColumns,
  streetWalls,
  segmentsApart,
  wholeWalls,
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
import { SIGNBOARD_LOD, Signboards } from "../src/world/signboards";
import type { SignWalls } from "../src/world/signWalls";
import { SIGNBOARD_FIXTURE_PATH, signboardFixture } from "./signboardFixture";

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
const around = (
  graph: RoadGraph,
  obstacles: SignObstacle[] = [],
  wires: WireLine[] = [],
  isPaving?: (x: number, z: number) => boolean,
) => new SignSurroundings(graph, obstacles, wires, isPaving);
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

  it("looks outwards whichever corner a wall's triangles start from, and measures heights in doubles", () => {
    const plain = tile(many);
    const a = compute(plain, records(seeds)).signs;
    for (const on of [1, 2]) {
      // Every triangle starts `on` vertices on: the base edge comes in the other orders.
      const turned = { positions: plain.positions.slice(), ids: plain.ids };
      for (let v = 0; v < turned.ids.length; v++) {
        const to = v - (v % 3) + ((v + on) % 3);
        turned.positions.set(plain.positions.subarray(v * 3, v * 3 + 3), to * 3);
      }
      expect(compute(turned, records(seeds)).signs?.edges).toEqual(a?.edges);
    }
    for (const tall of a?.tallM ?? []) expect(Math.abs(tall - 20)).toBeLessThan(0.05);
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

/** Paving drawn north of the building of shopSouth(6, 4.5) / (4, 2): the cases of the 歩道 rule. */
const PAVING = {
  sidewalk: (_x: number, z: number) => z >= 3.2 && z <= 7.4,
  everywhere: () => true,
  plaza: (_x: number, z: number) => z >= 6.5 && z <= 7.4,
  kerb: (_x: number, z: number) => z >= 3.2 && z <= 4,
  wide: (_x: number, z: number) => z >= 3.2 && z <= 16,
};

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

  it("puts none on a building away from every street", () => {
    const graph = around(graphOf(ew(6)));
    expect(planColumns(shopSouth(6, 8), graph)).toEqual({ columns: [], skip: "no-street" });
  });

  // 富士見本通り: a 4.3 m 幅員 between walls 14 m apart, the rest 歩道 drawn.
  it("hangs on a wall at the back of a 歩道 drawn, though the wall stands past the 幅員's edge", () => {
    const graph = graphOf(ew(6));
    expect(planColumns(shopSouth(6, 4.5), around(graph)).skip).toBe("no-street");
    const { columns, skip } = planColumns(shopSouth(6, 4.5), around(graph, [], [], PAVING.sidewalk));
    expect(skip).toBeNull();
    expect(columns).toHaveLength(1);
    expect(columns[0].oz).toBeCloseTo(-1, 3);
  });

  it("keeps a wall's signs on the street within 3 m of it, though a wider one lies past a 歩道 drawn", () => {
    const lane = ew(4);
    const avenue = street(
      [
        [-100, -12],
        [100, -12],
      ],
      20,
    );
    const before = planColumns(shopSouth(4, 2), around(graphOf(lane)));
    const after = planColumns(shopSouth(4, 2), around(graphOf(lane, avenue), [], [], PAVING.everywhere));
    expect(before.columns).toHaveLength(1);
    expect(after).toEqual(before);
    const [facing] = streetWalls(shopSouth(4, 2).walls, graphOf(lane, avenue), PAVING.everywhere);
    expect(facing).toMatchObject({ road: 4, paved: false });
  });

  // 富士見本通り: shops through from the shopping street (north) to a 2.5 m alley behind them (south).
  it("hangs on the front across a 歩道 drawn before the back wall on an alley, and on the alley alone", () => {
    const behind = (width: number) =>
      street(
        [
          [-100, -(7.5 + 12 + 1 + width / 2)],
          [100, -(7.5 + 12 + 1 + width / 2)],
        ],
        width,
      );
    const shop = shopSouth(6, 4.5);
    const front = planColumns(shop, around(graphOf(ew(6), behind(2.5)), [], [], PAVING.sidewalk));
    expect(front.columns.map((c) => Math.round(c.oz))).toEqual([-1]);
    // A street behind (3 m or more) keeps the signs it had.
    const street2 = planColumns(shop, around(graphOf(ew(6), behind(4.3)), [], [], PAVING.sidewalk));
    expect(street2.columns.map((c) => Math.round(c.oz))).toEqual([1]);
    // With no other front, the alley's wall carries them.
    const alley = planColumns(shop, around(graphOf(ew(6), behind(2.5))));
    expect(alley.columns.map((c) => Math.round(c.oz))).toEqual([1]);
  });

  it("explains each wall's streets: the paving walked across, and the street it was given", () => {
    const walls = explainWalls(shopSouth(6, 4.5).walls, graphOf(ew(6)), PAVING.sidewalk);
    const north = walls.find((w) => w.oz < -0.9);
    expect(north?.chosen).toMatchObject({ road: 6, paved: true });
    expect(north?.streets).toHaveLength(1);
    expect(north?.streets[0].setback).toBeCloseTo(4.5, 2);
    expect(north?.streets[0].paved?.setback).toBeLessThanOrEqual(SIGNBOARD_WALL.value.maxSetback);
    expect(walls.filter((w) => w.chosen !== null)).toHaveLength(1);
  });

  it("counts no paving that is not the street's: a plaza by the wall, or a 歩道 well off the wall", () => {
    const graph = graphOf(ew(6));
    // Paved only by the wall, stopping 3.5 m short of the 幅員's edge (a forecourt).
    expect(planColumns(shopSouth(6, 4.5), around(graph, [], [], PAVING.plaza)).skip).toBe("no-street");
    // Paved only along the kerb, the wall 3.5 m behind it.
    expect(planColumns(shopSouth(6, 4.5), around(graph, [], [], PAVING.kerb)).skip).toBe("no-street");
    // Past the paved reach (3 + 8 m) nothing is looked at.
    expect(planColumns(shopSouth(6, 12.5), around(graph, [], [], PAVING.wide)).skip).toBe("no-street");
  });

  it("puts none on the side and back walls beside a street, only on the wall that faces it", () => {
    const graph = around(graphOf(ew(6)));
    const [north, east, south, west] = box(0, 10, 3.5, 5);
    // All of them lie within 3 m of the road's edge; without the north wall none looks at the street.
    expect(planColumns(shopSouth(6, 0.5, { walls: [east, south, west] }), graph).columns).toHaveLength(0);
    const walls = [east, south, west, north];
    const { columns } = planColumns(shopSouth(6, 0.5, { columns: 2, walls }), graph);
    expect(columns.length).toBeGreaterThan(0);
    for (const c of columns) expect(c.oz).toBeCloseTo(-1, 3);
  });

  it("hangs at the building's corner where its front is cut into pieces, and no round tower is one wall", () => {
    const [front] = box(0, 16, 3.5, 12);
    const at = (t: number) => ({
      x: front.ax + (front.bx - front.ax) * t,
      z: front.az + (front.bz - front.az) * t,
    });
    const piece = (t0: number, t1: number): Wall => ({
      ax: at(t0).x,
      az: at(t0).z,
      bx: at(t1).x,
      bz: at(t1).z,
    });
    const cut = [piece(0, 0.25), piece(0.25, 0.75), piece(0.75, 1)];
    for (const walls of [cut, cut.toReversed(), [cut[1], cut[0], cut[2]]]) {
      expect(wholeWalls(walls)).toHaveLength(1);
      for (const seed of [1, 2, 3, 4]) {
        const [c] = planColumns(shopSouth(6, 0.5, { seed, walls }), around(graphOf(ew(6)))).columns;
        expect(Math.min(c.x, 16 - c.x)).toBeLessThan(1);
      }
    }
    const round = (k: number) => [10 * Math.cos((k * Math.PI) / 60), 10 * Math.sin((k * Math.PI) / 60)];
    const tower = Array.from({ length: 120 }, (_, i) => {
      const [ax, az] = round(i);
      const [bx, bz] = round((i + 1) % 120);
      return { ax, az, bx, bz };
    });
    const fronts = wholeWalls(tower);
    expect(fronts.length).toBeGreaterThan(20);
    for (const f of fronts) expect(Math.hypot(f.bx - f.ax, f.bz - f.az)).toBeLessThan(4);
  });

  it("keeps its signs' ends out of a side street's carriageway at the corner", () => {
    // A side street mapped over the building's west end: x −6 … 2, from the front street southwards.
    const graph = graphOf(
      ew(6),
      street(
        [
          [-2, 0],
          [-2, -60],
        ],
        8,
      ),
    );
    const found = Array.from({ length: 40 }, (_, i) =>
      planColumns(shopSouth(6, 0.5, { seed: 1 + i * 31, columns: 2 }), around(graph)),
    );
    expect(found.some((f) => f.skip === "carriageway")).toBe(true);
    for (const c of found.flatMap((f) => f.columns)) expect(tipOf(c).x).toBeGreaterThanOrEqual(1 - 1e-2);
  });

  it("hangs none on a building under a viaduct (drawn cut down to its soffit)", () => {
    const deck = ew(12, {
      source: "osm",
      cls: "expressway",
      structure: "viaduct",
      level: 1,
      xid: "test:0",
      heights: [52, 52],
    });
    expect(planColumns(shopSouth(6, 0.5), around(graphOf(ew(6), deck)))).toEqual({
      columns: [],
      skip: "deck",
    });
    expect(planColumns(shopSouth(6, 0.5), around(graphOf(ew(6)))).columns).toHaveLength(1);
    // A deck over the back of the building only: it is cut down whole, its front wall too.
    const behind = { ...deck, coords: deck.coords.map((c, k) => (k % 2 === 1 ? c - 20 * M_LAT : c)) };
    expect(planColumns(shopSouth(6, 0.5), around(graphOf(ew(6), behind))).skip).toBe("deck");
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

  it("gives a wide building its second column on another corner, and a narrow one only the first", () => {
    const { columns } = planColumns(shopSouth(6, 0.5, { columns: 2 }), around(graphOf(ew(6))));
    expect(columns).toHaveLength(2);
    expect(Math.hypot(columns[0].x - columns[1].x, columns[0].z - columns[1].z)).toBeGreaterThan(4);
    const narrow = shopSouth(6, 0.5, { columns: 2, walls: box(0, 4, 3.5, 12) });
    expect(planColumns(narrow, around(graphOf(ew(6)))).columns).toHaveLength(1);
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
  it("shows a building no shop twice, over both its columns, and no bar outside the commercial zones", () => {
    for (const label of ["商業地域", "第2種住居地域", "準工業地域"])
      for (let seed = 1; seed < 400; seed++) {
        const building = { seed: seed * 7919, zone: zoneCode(label) };
        const faces = [0, 1].flatMap((column) =>
          Array.from({ length: 15 }, (_, i) => faceOf(building, column, i + 1, SIGNBOARD_SHOPS)),
        );
        expect(new Set(faces).size, label).toBe(faces.length);
        const hasBar = faces.some((f) => SIGNBOARD_SHOPS[f].kind === "bar");
        if (label !== "商業地域") expect(hasBar).toBe(false);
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

describe("the Mac edition's fixture (scripts/signboardFixture.ts)", () => {
  it("holds what the rules and the planner give now", () => {
    const text = readFileSync(join(ROOT, SIGNBOARD_FIXTURE_PATH), "utf8");
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(signboardFixture())));
  });

  it("covers buildings with signs, every reason a wall is passed over but the deck's, and both hours", () => {
    const { rules, plans, panels, hours } = signboardFixture();
    expect(rules.filter((r) => r.rule.columns > 0).length).toBeGreaterThan(40);
    expect(rules.some((r) => r.rule.columns === 2)).toBe(true);
    const skips = new Set(plans.flatMap((p) => p.buildings.map((b) => b.skip)));
    for (const why of ["no-street", "narrow", "carriageway", "furniture", "wires"])
      expect(skips, why).toContain(why);
    expect(panels.filter((p) => p.signs.length > 0).length).toBeGreaterThan(30);
    expect(new Set(hours.map((h) => h.open)).size).toBe(2);
  });

  it("keeps the corner's sign out of a side street marked a bridge or a tunnel, as out of a plain one", () => {
    const { plans } = signboardFixture();
    const plan = (name: string) => plans.find((p) => p.name === name);
    const plain = plan("sideways");
    for (const name of ["bridgeSide", "tunnelSide"]) {
      const marked = plan(name);
      expect(marked?.buildings, name).toEqual(plain?.buildings);
      expect(marked?.buildings[0]?.skip, name).toBe("carriageway");
      const side = marked?.streets.find((s) => !s.front);
      expect(side?.carriageway, name).toBe(true);
    }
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
  type Copy = { x1?: number; tall?: number; seed?: number; walls?: Wall[] };
  const m = frame.localToEcef.elements;
  const ecef = (x: number, z: number) => [
    m[0] * x + m[8] * z + m[12],
    m[1] * x + m[9] * z + m[13],
    m[2] * x + m[10] * z + m[14],
  ];
  /** A building's walls as a tile holds them. */
  const wallsOf = ({ x1 = 10, tall = 17.5, seed = 4242, walls = box(0, x1, 3.5, 15) }: Copy): SignWalls => ({
    seed: Uint32Array.of(seed),
    columns: Uint8Array.of(1),
    panels: Uint8Array.of(4),
    zone: Uint8Array.of(zoneCode("商業地域")),
    storeyM: Float32Array.of(3.5),
    tallM: Float32Array.of(tall),
    start: Uint32Array.of(0, walls.length),
    edges: Float64Array.from(walls.flatMap((w) => [...ecef(w.ax, w.az), ...ecef(w.bx, w.bz)])),
  });
  const setUp = (over: { isOff?: boolean } = {}) => {
    const state = { frame, ground: 0 as number | null, isHidden: false, isOpen: true, hour: 19, asked: 0 };
    const source = { signTiles: new Map<Object3D, SignWalls[]>(), signTilesVersion: 0 };
    const signboards = new Signboards(new Scene(), {
      source,
      groundAt: () => {
        state.asked++;
        return state.ground;
      },
      isOpen: () => state.isOpen,
      isHidden: () => state.isHidden,
      frame: () => state.frame,
      ...over,
    });
    const load = (copy: Copy = {}) => {
      const tile = new Object3D();
      source.signTiles.set(tile, [wallsOf(copy)]);
      source.signTilesVersion++;
      return tile;
    };
    const drop = (tile: Object3D) => {
      source.signTiles.delete(tile);
      source.signTilesVersion++;
    };
    const camera = new PerspectiveCamera();
    let now = performance.now();
    /** `frames` frames, `ms` apart. */
    const run = (frames = 10, ms = 500) => {
      facadeUniforms.uHour.value = state.hour;
      for (let i = 0; i < frames; i++) signboards.update(camera, (now += ms));
      return signboards.stats();
    };
    return { signboards, state, load, drop, run, camera };
  };
  afterEach(() => {
    GRAPHICS.settings.signboards = "full";
  });

  it("hangs a building's signs once the streets are known, and lets go of them with its last tile", () => {
    const { signboards, load, drop, run } = setUp();
    const first = load();
    expect(run().panels).toBe(0);
    signboards.setStreets(graphOf(ew(6)));
    const { panels, drawn } = run();
    expect(panels).toBeGreaterThan(0);
    expect(drawn).toBe(panels);
    // The same building in a second tile is still one building.
    const second = load();
    expect(run().drawn).toBe(panels);
    drop(first);
    expect(run().drawn).toBe(panels);
    drop(second);
    expect(run()).toMatchObject({ buildings: 0, drawn: 0 });
  });

  it("hangs by the same copy of a building whichever of its tiles came first", () => {
    // A coarse tile's copy (four walls, lower) and its own (more walls, taller).
    const coarse: Copy = { x1: 10 };
    const fine: Copy = {
      tall: 28,
      walls: box(0, 16, 3.5, 15).flatMap((w) => {
        const mx = (w.ax + w.bx) / 2;
        const mz = (w.az + w.bz) / 2;
        return [
          { ...w, bx: mx, bz: mz },
          { ...w, ax: mx, az: mz },
        ];
      }),
    };
    const listFor = (copies: Copy[]) => {
      const { signboards, load, run } = setUp();
      signboards.setStreets(graphOf(ew(6)));
      for (const copy of copies) {
        load(copy);
        run();
      }
      return signboards.list();
    };
    const want = listFor([fine]);
    expect(listFor([coarse])).not.toEqual(want);
    expect(listFor([coarse, fine])).toEqual(want);
    expect(listFor([fine, coarse])).toEqual(want);
    // And it goes over to the copy left when its tile goes.
    const { signboards, load, drop, run } = setUp();
    signboards.setStreets(graphOf(ew(6)));
    load(coarse);
    const own = load(fine);
    run();
    drop(own);
    run();
    expect(signboards.list()).toEqual(listFor([coarse]));
  });

  it("draws none where its building is left out for a landmark, and follows the ground", () => {
    const { signboards, state, load, run } = setUp();
    load();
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

  it("draws none inside a neighbour's walls, not even for a moment when the streets are laid again", () => {
    const { signboards, state, load, run, camera } = setUp();
    load();
    state.isOpen = false;
    signboards.setStreets(graphOf(ew(6)));
    expect(run().drawn).toBe(0);
    signboards.setStreets(graphOf(ew(6)));
    for (let i = 0; i < 30; i++) expect(run(1, 100).drawn).toBe(0);
    // Nor from farther off than the colliders reach, where nothing new is known of the room.
    camera.position.set(-300, 2, 0);
    signboards.setStreets(graphOf(ew(6)));
    expect(run().drawn).toBe(0);
    camera.position.set(0, 2, 0);
    state.isOpen = true;
    expect(run().drawn).toBeGreaterThan(0);
  });

  it("lights the signs of the shops that are open at the hour shown, and no other", () => {
    const { signboards, state, load, run } = setUp();
    for (let i = 0; i < 12; i++) load({ seed: 1000 + i * 7919 });
    signboards.setStreets(graphOf(ew(6)));
    const kinds = kindsOf(SIGNBOARD_SHOPS);
    const litShare = (hour: number) => {
      state.hour = hour;
      const { lit, drawn } = run();
      const panels = signboards.list().flatMap((c) => c.panels);
      const open = panels.filter((p) => isShopOpen(kinds[p.face], hour, false, p.shift));
      expect(lit).toBe(open.length);
      return lit / drawn;
    };
    const evening = litShare(19);
    expect(evening).toBeGreaterThan(0.3);
    expect(evening).toBeLessThan(1);
    expect(litShare(4)).toBe(0);
  });

  it("draws to the quality's reach and no more than its most", () => {
    const { signboards, load, run, camera } = setUp();
    for (let i = 0; i < 400; i++) load({ seed: 1000 + i * 7919 });
    signboards.setStreets(graphOf(ew(6)));
    const all = run(200);
    expect(all.pending).toBe(0);
    expect(all.drawn).toBe(all.panels);
    expect(all.panels).toBeGreaterThan(SIGNBOARD_LOD.simple.most);
    GRAPHICS.settings.signboards = "simple";
    expect(run().drawn).toBe(SIGNBOARD_LOD.simple.most);
    camera.position.set(-SIGNBOARD_LOD.simple.reach - 20, 2, 0);
    expect(run().drawn).toBe(0);
    GRAPHICS.settings.signboards = "full";
    expect(run().drawn).toBe(all.panels);
    camera.position.set(-SIGNBOARD_LOD.full.reach - 20, 2, 0);
    expect(run().drawn).toBe(0);
  });

  it("looks for nothing with ?signboards=off or 画質 なし", () => {
    const off = setUp({ isOff: true });
    off.load();
    off.signboards.setStreets(graphOf(ew(6)));
    expect(off.run()).toMatchObject({ buildings: 0, drawn: 0 });
    expect(off.state.asked).toBe(0);
    const none = setUp();
    none.load();
    none.signboards.setStreets(graphOf(ew(6)));
    GRAPHICS.settings.signboards = "off";
    none.run();
    expect(none.state.asked).toBe(0);
    GRAPHICS.settings.signboards = "full";
    expect(none.run().drawn).toBeGreaterThan(0);
  });

  it("stays on its wall through a move of the origin, and places nothing by the old streets", () => {
    const { signboards, state, load, run } = setUp();
    load();
    signboards.setStreets(graphOf(ew(6)));
    expect(run().placed).toBe(1);
    const [old] = signboards.list();
    const oldBottoms = old.panels.map((p) => p.bottom);
    const next = new LocalFrame(LAT0 + 0.001, LON0 - 0.001, 45);
    const move = next.transformFrom(frame);
    state.frame = next;
    const shifted = new Vector3(old.x, old.base, old.z).applyMatrix4(move);
    expect(Math.abs(shifted.y - old.base)).toBeGreaterThan(4);
    state.ground = shifted.y - old.base;
    signboards.reanchor(move, next.rotationFrom(frame));
    const [moved] = signboards.list();
    expect(Math.hypot(moved.x - shifted.x, moved.z - shifted.z)).toBeLessThan(1e-6);
    for (const [i, p] of moved.panels.entries())
      expect(p.bottom - oldBottoms[i]).toBeCloseTo(shifted.y - old.base, 6);
    // A building arriving before the new frame's streets waits for them.
    load({ seed: 777 });
    expect(run().placed).toBe(1);
    expect(signboards.list().some((c) => c.seed === 777)).toBe(false);
    expect(signboards.list().some((c) => c.seed === old.seed)).toBe(true);
    signboards.setStreets(new RoadGraph([ew(6)], next));
    run();
    const again = signboards.list().find((c) => c.seed === old.seed);
    expect(Math.hypot((again?.x ?? 0) - moved.x, (again?.z ?? 0) - moved.z)).toBeLessThan(0.05);
    expect(again?.panels.map((p) => p.face)).toEqual(old.panels.map((p) => p.face));
    expect(signboards.list().some((c) => c.seed === 777)).toBe(true);
  });
});

describe("the wiring in main.ts", () => {
  const main = readFileSync(join(ROOT, "src/main.ts"), "utf8");

  it("hands over what stands and hangs over the streets, after the poles are placed", () => {
    const at = main.indexOf('measure("signboards"');
    const call = main.slice(at, main.indexOf('log("road_network_built"', at));
    for (const source of [
      "signs.postPositions()",
      "streetLights.feet()",
      "utilityPoles.sites()",
      "utilityPoles.wireLines()",
      "guides.feet",
      "guides.spans",
      "orbis.feet",
      "control.signalPoles",
    ])
      expect(call, source).toContain(source);
    expect(at).toBeGreaterThan(main.indexOf("utilityPoles.rebuildAsync("));
  });

  it("moves them with the origin and lights them after the façade clock is set", () => {
    expect(main).toContain("signboards.reanchor(m, q)");
    expect(main.indexOf("signboards.update(camera")).toBeGreaterThan(
      main.indexOf("buildings.setFacadeClock("),
    );
    expect(main).toContain('.get("signboards") === "off"');
  });
});
