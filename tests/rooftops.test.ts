import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
  Vector3,
} from "../src/gpu";
import { afterEach, describe, expect, it } from "vitest";
import { GRAPHICS } from "../src/device";
import { LocalFrame } from "../src/geo/frame";
import { PENTHOUSE_HEIGHT, PENTHOUSE_SHARE, ROOF_GUARD_HEIGHT } from "../src/law/rooftopStandards";
import { Buildings } from "../src/world/buildings";
import { addCutPoints, cutPointsWithin, indexCutPoints } from "../src/world/buildingCut";
import { usageCode, zoneCode, type BuildingFacts, type Usage, type Zone } from "../src/world/districtRules";
import * as assumptions from "../src/world/rooftopAssumptions";
import {
  planEdging,
  planThings,
  rectOf,
  roofShapeSteps,
  roofSides,
  type RoofItem,
  type RoofMesh,
  type RoofShape,
} from "../src/world/rooftopPlan";
import { mayCarryRoofSign, rooftopRule } from "../src/world/rooftopRules";
import {
  itemMatrix,
  rooftopReach,
  Rooftops,
  standsIntoDeck,
  type RooftopDeps,
  type RooftopSource,
} from "../src/world/rooftops";
import { ROOFTOP_PART_NAMES, ROOFTOP_PARTS, ROOFTOP_SPEC_PATH } from "../src/world/rooftopSpec";
import { ROOFTOP_FIXTURE_PATH, rooftopFixture } from "./rooftopFixture";

const ROOT = join(import.meta.dirname, "..");

const facts = (usage: Usage, tallM: number, zone: Zone = "商業地域", storeys = 0): BuildingFacts => ({
  usage: usageCode(usage),
  zone: zoneCode(zone),
  storeys,
  tallM,
});
const always = () => 0;
const never = () => 0.999;

type Point = [number, number];
const turned = (points: Point[], angle: number, dx = 0, dz = 0): Point[] =>
  points.map(([x, z]) => [
    x * Math.cos(angle) - z * Math.sin(angle) + dx,
    x * Math.sin(angle) + z * Math.cos(angle) + dz,
  ]);
const box = (w: number, d: number): Point[] => [
  [0, 0],
  [w, 0],
  [w, d],
  [0, d],
];

/** A roof as the LOD1 mesh has it: the given triangles at `y`, with the walls' quads below them. */
function meshOf(triangles: Point[][], y: number, base = 0, id = 7): { mesh: RoofMesh; vertices: number[] } {
  const vertices: number[] = [];
  for (const t of triangles) for (const [x, z] of t) vertices.push(x, y, z);
  for (const t of triangles)
    for (let e = 0; e < 3; e++) {
      const [a, b] = [t[e], t[(e + 1) % 3]];
      vertices.push(a[0], base, a[1], b[0], base, b[1], b[0], y, b[1]);
    }
  const count = vertices.length / 3;
  const at = (i: number, into: Float64Array) => {
    for (let k = 0; k < 3; k++) into[k] = vertices[i * 3 + k];
  };
  return { mesh: { count, at, idAt: () => id, index: null }, vertices };
}
function shapesOf(mesh: RoofMesh, isWanted: (id: number) => boolean = () => true): RoofShape[] {
  const steps = roofShapeSteps(mesh, isWanted);
  for (;;) {
    const result = steps.next();
    if (result.done) return result.value;
  }
}
/** A fan over a convex outline. */
const fan = (ring: Point[]): Point[][] => ring.slice(2).map((_, i) => [ring[0], ring[i + 1], ring[i + 2]]);
const roofOf = (triangles: Point[][], y = 24): RoofShape => shapesOf(meshOf(triangles, y).mesh)[0];

/** An L: 30 × 12 with a 12 × 14 leg. */
const L_PIECES: Point[][] = [
  box(30, 12),
  [
    [0, 12],
    [12, 12],
    [12, 26],
    [0, 26],
  ],
];
/** The two rectangles share only part of an edge, so the long one is cut at the leg's corner. */
const lShape = (angle = 0): Point[][] => [
  ...fan(
    turned(
      [
        [0, 0],
        [30, 0],
        [30, 12],
        [12, 12],
        [0, 12],
      ],
      angle,
    ),
  ),
  ...fan(turned(L_PIECES[1], angle)),
];
/** A 30 × 30 block round a 10 × 10 light well. */
const courtyard = (angle = 0): Point[][] => {
  const outer = turned(box(30, 30), angle);
  const inner = turned(
    box(10, 10).map(([x, z]) => [x + 10, z + 10]),
    angle,
  );
  return [0, 1, 2, 3].flatMap((k) => {
    const n = (k + 1) % 4;
    return [
      [outer[k], outer[n], inner[n]],
      [outer[k], inner[n], inner[k]],
    ];
  });
};
const sideOf = (p: Point, q: Point, x: number, z: number) =>
  (q[0] - p[0]) * (z - p[1]) - (q[1] - p[1]) * (x - p[0]);
/** Whether a point is on the roof, by its own triangles and not by the boundary the plan uses. */
function isOn(triangles: Point[][], x: number, z: number): boolean {
  return triangles.some(([a, b, c]) => {
    const s = [sideOf(a, b, x, z), sideOf(b, c, x, z), sideOf(c, a, x, z)];
    return s.every((v) => v >= -1e-6) || s.every((v) => v <= 1e-6);
  });
}
/** Points over an item's rectangle, its edges included, widened by `pad`. */
function* pointsOf(item: RoofItem, pad = 0): Generator<Point> {
  const r = rectOf(item);
  const n = 8;
  for (let i = 0; i <= n; i++)
    for (let j = 0; j <= n; j++) {
      const p = (r.hx + pad) * ((2 * i) / n - 1);
      const q = (r.hz + pad) * ((2 * j) / n - 1);
      yield [r.x + p * r.ux - q * r.uz, r.z + p * r.uz + q * r.ux];
    }
}
const covers = (item: RoofItem, x: number, z: number): boolean => {
  const r = rectOf(item);
  const [dx, dz] = [x - r.x, z - r.z];
  return Math.abs(dx * r.ux + dz * r.uz) < r.hx - 1e-6 && Math.abs(-dx * r.uz + dz * r.ux) < r.hz - 1e-6;
};

describe("which buildings get what on the roof (地区ルール表の用途・高さ・階数)", () => {
  it("leaves a 戸建て bare however tall, and anything under three storeys", () => {
    expect(rooftopRule(facts("住宅", 14), 80, always).parapet).toBe(false);
    for (const usage of ["共同住宅", "業務施設", "店舗等併用住宅", "不明", ""] as const)
      expect(rooftopRule(facts(usage, 7), 120, always).parapet, usage).toBe(false);
  });

  it("gives a low but wide shop or works its machines, and a low office nothing", () => {
    expect(rooftopRule(facts("商業施設", 7), 900, always).acLarge).toBeGreaterThan(0);
    expect(rooftopRule(facts("工場", 7), 900, always).acLarge).toBeGreaterThan(0);
    expect(rooftopRule(facts("業務施設", 7), 900, always).parapet).toBe(false);
  });

  it("puts 室外機・キュービクル・機械室 on a mid-rise office, and the 給水タンク and 手すり but no 室外機 on flats", () => {
    const office = rooftopRule(facts("業務施設", 30, "商業地域", 8), 400, always);
    expect(office).toMatchObject({ room: "machine", cubicle: true });
    expect(office.acLarge).toBeGreaterThan(2);
    const flats = rooftopRule(facts("共同住宅", 30, "第1種住居地域", 10), 400, always);
    expect(flats).toMatchObject({ tank: true, rail: true, acLarge: 0, acSmall: 0, billboard: false });
  });

  it("decides a building of 不明 by its height", () => {
    const low = rooftopRule(facts("不明", 13), 90, always);
    const tall = rooftopRule(facts("不明", 45), 900, always);
    expect(low.acSmall).toBeGreaterThan(0);
    expect(low.acLarge).toBe(0);
    expect(tall.acLarge).toBeGreaterThan(3);
  });

  it("stands a 冷却塔 only on a large tall building, and a 屋上広告 only in the commercial zones", () => {
    expect(rooftopRule(facts("業務施設", 40), 1500, always).cooling).toBeGreaterThan(0);
    expect(rooftopRule(facts("業務施設", 20), 300, always).cooling).toBe(0);
    expect(rooftopRule(facts("商業施設", 25), 300, always).billboard).toBe(true);
    expect(rooftopRule(facts("商業施設", 25, "第1種住居地域"), 300, always).billboard).toBe(false);
    expect(rooftopRule(facts("商業施設", 25), 300, never).billboard).toBe(false);
  });

  it("keeps a 屋上広告 within the 条例: two thirds of the roof's height, 52 m, and 33 m in the 住居地域", () => {
    expect(mayCarryRoofSign(6, "商業地域")).toBe(false); // 4.2 m > 6 × 2/3
    expect(mayCarryRoofSign(7, "商業地域")).toBe(true);
    expect(mayCarryRoofSign(47.8, "商業地域")).toBe(true);
    expect(mayCarryRoofSign(48, "商業地域")).toBe(false);
    expect(mayCarryRoofSign(28, "準住居地域")).toBe(true);
    expect(mayCarryRoofSign(29, "準住居地域")).toBe(false);
  });
});

describe("the roof read from the LOD1 triangles", () => {
  it("finds the area and the outline of an L and of a block round a light well", () => {
    const l = roofOf(lShape());
    expect(l.area).toBeCloseTo(30 * 12 + 12 * 14);
    expect(roofSides(l.edges)).toHaveLength(6); // the cut edges of one wall are one side
    const block = roofOf(courtyard());
    expect(block.area).toBeCloseTo(800);
    expect(roofSides(block.edges)).toHaveLength(8);
  });

  it("takes its height from the top and its foot from the walls", () => {
    const { mesh } = meshOf(fan(box(10, 10)), 31.5, 4);
    expect(shapesOf(mesh)[0]).toMatchObject({ y: 31.5, base: 4 });
  });

  it("leaves out a building whose triangles a landmark's ring collapsed, and the ids not asked for", () => {
    const collapsed = fan(box(10, 10)).map((t) => [t[0], t[0], t[0]]);
    expect(shapesOf(meshOf(collapsed, 20).mesh)).toEqual([]);
    expect(shapesOf(meshOf(fan(box(10, 10)), 20).mesh, () => false)).toEqual([]);
  });

  it("turns every side so that the roof is on its inner side, whichever way the triangles wind", () => {
    for (const isFlipped of [false, true]) {
      const triangles = lShape(0.4).map((t) => (isFlipped ? t.toReversed() : t));
      for (const s of roofSides(roofOf(triangles).edges)!) {
        const x = s.ax + (s.dx * s.length) / 2 - s.dz * 0.2;
        const z = s.az + (s.dz * s.length) / 2 + s.dx * 0.2;
        expect(isOn(triangles, x, z)).toBe(true);
      }
    }
  });
});

const ROOFS: Array<[string, (angle: number) => Point[][]]> = [
  ["a pencil building (6 × 9 m)", (a) => fan(turned(box(6, 9), a))],
  ["a mid-rise (16 × 12 m)", (a) => fan(turned(box(16, 12), a))],
  ["an L", lShape],
  ["a block round a light well", courtyard],
  [
    "a wedge",
    (a) => [
      turned(
        [
          [0, 0],
          [28, 0],
          [3, 17],
        ],
        a,
      ),
    ],
  ],
  [
    "a front that bows in a few degrees at a time",
    (a) =>
      fan(
        turned(
          [
            [0, 0],
            [60, 0],
            [60, 20],
            ...[1, 2, 3, 4].map((k): Point => [60 - 12 * k, 18 + 0.35 * (k - 2.5) ** 2]),
            [0, 20],
          ],
          a,
        ),
      ),
  ],
  ["a mall (70 × 45 m)", (a) => fan(turned(box(70, 45), a))],
];
const KINDS: BuildingFacts[] = [
  facts("業務施設", 30, "商業地域", 8),
  facts("商業施設", 24, "商業地域", 6),
  facts("共同住宅", 28, "第1種住居地域", 9),
  facts("店舗等併用住宅", 13, "近隣商業地域", 4),
  facts("不明", 40),
  facts("宿泊施設", 40, "商業地域", 12),
];

/** Over the item's rectangle, or on its rim (2 cm). */
const isOver = (item: RoofItem, x: number, z: number) => {
  const r = rectOf(item);
  const [dx, dz] = [x - r.x, z - r.z];
  return Math.abs(dx * r.ux + dz * r.uz) <= r.hx + 0.02 && Math.abs(-dx * r.uz + dz * r.ux) <= r.hz + 0.02;
};

describe("where the things stand", () => {
  it.each(ROOFS)("keeps everything on %s, clear of the edge, and nothing through anything", (_, roof) => {
    let things = 0;
    const seen = new Set<string>();
    const wrong: string[] = [];
    for (const [k, kind] of KINDS.entries())
      for (let seed = 1; seed <= 25; seed++) {
        const triangles = roof(seed * 0.37);
        const shape = roofOf(triangles, kind.tallM);
        const items = planThings(shape, kind, seed * 7919 + k);
        const standing = items.filter((i) => i.y === shape.y);
        for (const item of standing) {
          things++;
          seen.add(item.part);
          const clear = item.part === "billboard" ? 0.2 : 0.7;
          const isWithin = [...pointsOf(item, clear)].every(([x, z]) => isOn(triangles, x, z));
          if (!isWithin) wrong.push(`seed ${seed}: ${item.part} is too near the edge`);
          const points = [...pointsOf(item)];
          const through = standing.find((o) => o !== item && points.some(([x, z]) => covers(o, x, z)));
          if (through) wrong.push(`seed ${seed}: ${item.part} stands in ${through.part}`);
        }
        // What does not stand on the roof stands on the 塔屋: a tank, wholly over it.
        for (const tank of items.filter((i) => i.y !== shape.y)) {
          const room = standing.find((i) => i.part === "stair" || i.part === "machine");
          expect(tank.part).toBe("tank");
          expect(tank.y).toBeCloseTo(shape.y + ROOFTOP_PARTS[room!.part].size[1] * room!.sy);
          expect([...pointsOf(tank)].every(([x, z]) => isOver(room!, x, z))).toBe(true);
        }
      }
    expect(wrong).toEqual([]);
    expect(things).toBeGreaterThan(50);
    expect(seen.size).toBeGreaterThan(2);
  });
  it("keeps the 塔屋 within an eighth of the roof and 12 m, so it is no storey (施行令 第2条)", () => {
    for (const [, roof] of ROOFS)
      for (const kind of KINDS)
        for (let seed = 1; seed <= 25; seed++) {
          const shape = roofOf(roof(0.2));
          const rooms = planThings(shape, kind, seed * 104729).filter(
            (i) => i.part === "stair" || i.part === "machine",
          );
          const covered = rooms.reduce((n, i) => n + 4 * rectOf(i).hx * rectOf(i).hz, 0);
          expect(covered).toBeLessThanOrEqual(shape.area * PENTHOUSE_SHARE.value + 1e-6);
          for (const room of rooms)
            expect(ROOFTOP_PARTS[room.part].size[1] * room.sy + ROOFTOP_PARTS.tank.size[1]).toBeLessThan(
              PENTHOUSE_HEIGHT.value,
            );
        }
  });

  it("runs the パラペット round every side, the 手すり inside it, and neither past the roof", () => {
    for (const [name, roof] of ROOFS) {
      const triangles = roof(0.9);
      const shape = roofOf(triangles);
      const sides = roofSides(shape.edges)!;
      // Every seed whose building has a 手すり.
      const items = Array.from({ length: 30 }, (_, s) => planEdging(shape, KINDS[2], s + 1)).find((list) =>
        list.some((i) => i.part === "rail"),
      )!;
      const parapets = items.filter((i) => i.part === "parapet");
      expect(parapets, name).toHaveLength(sides.length);
      for (const item of items)
        for (const [x, z] of pointsOf(item, -0.005))
          expect(isOn(triangles, x, z), `${name} ${item.part}`).toBe(true);
      for (const side of sides) {
        const [x, z] = [side.ax + (side.dx * side.length) / 2, side.az + (side.dz * side.length) / 2];
        expect(parapets.some((p) => covers(p, x - side.dz * 0.1, z + side.dx * 0.1))).toBe(true);
      }
      const rails = items.filter((i) => i.part === "rail");
      for (const rail of rails)
        for (const parapet of parapets) expect(covers(parapet, rail.x, rail.z)).toBe(false);
    }
    expect(ROOFTOP_PARTS.rail.size[1]).toBeGreaterThanOrEqual(ROOF_GUARD_HEIGHT.value);
  });

  it("gives a building the same things on every load: in another tile's order, about another origin", () => {
    const triangles = lShape(0.3);
    const here = roofOf(triangles);
    const moved = roofOf(triangles.toReversed().map((t) => turned([t[1], t[2], t[0]], 0, 400, -250)));
    for (const kind of KINDS) {
      const a = planThings(here, kind, 4242);
      const b = planThings(moved, kind, 4242);
      expect(b).toHaveLength(a.length);
      for (const [i, item] of a.entries()) {
        expect(b[i].part).toBe(item.part);
        expect(b[i].x).toBeCloseTo(item.x + 400, 3);
        expect(b[i].z).toBeCloseTo(item.z - 250, 3);
      }
    }
    const layouts = new Set(
      Array.from({ length: 20 }, (_, s) => JSON.stringify(planThings(here, KINDS[0], s * 31 + 5))),
    );
    expect(layouts.size).toBeGreaterThan(10);
  });

  it("gives a rectangle and a square the same things whichever triangle the mesh lists first", () => {
    // Their longest side has an equal: the first listed used to turn the whole layout round.
    for (const [w, d] of [
      [20, 16],
      [16, 16],
      [20, 20.03],
    ])
      for (const angle of [0, 0.5, 2.1]) {
        const ring = turned(box(w, d), angle);
        const other = [ring[2], ring[3], ring[0], ring[1]];
        const orders = [fan(ring), fan(ring).toReversed(), fan(other), fan([...ring.slice(1), ring[0]])];
        for (const kind of KINDS) {
          const [first, ...rest] = orders.map((triangles) =>
            planThings(roofOf(triangles, kind.tallM), kind, 4242).map((i) =>
              [i.part, i.x, i.z, i.ux, i.uz].map((v) =>
                typeof v === "number" ? Math.round(v * 100) + 0 : v,
              ),
            ),
          );
          for (const list of rest) expect(list).toEqual(first);
        }
      }
  });

  it("keeps the 屋上広告 off the 手すり", () => {
    let pairs = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const shape = roofOf(fan(turned(box(24, 15), seed)), 24);
      const sign = planThings(shape, KINDS[1], seed).find((i) => i.part === "billboard");
      const rails = planEdging(shape, KINDS[1], seed).filter((i) => i.part === "rail");
      if (!sign || rails.length === 0) continue;
      pairs++;
      expect(rails.some((r) => [...pointsOf(sign)].some(([x, z]) => covers(r, x, z)))).toBe(false);
      expect(rails.some((r) => [...pointsOf(r)].some(([x, z]) => covers(sign, x, z)))).toBe(false);
    }
    expect(pairs).toBeGreaterThan(5);
  });

  it("draws an item where the plan put it: its long side along (ux, uz), its front at right angles", () => {
    const item: RoofItem = { part: "cubicle", x: 5, y: 30, z: -2, ux: 0.6, uz: 0.8, sx: 1, sy: 1, sz: 1 };
    const m = itemMatrix(item, new Matrix4());
    const end = new Vector3(1.6, 0, 0).applyMatrix4(m);
    expect([end.x, end.y, end.z]).toEqual([5 + 1.6 * 0.6, 30, -2 + 1.6 * 0.8].map((v) => expect.closeTo(v)));
    expect(m.determinant()).toBeCloseTo(1); // not mirrored: the faces would turn inside out
  });
});

describe("under and beside the expressway's decks", () => {
  const deck = [{ x: 0, y: 12, z: 0, top: 14.2 }];
  it("leaves out what would reach the soffit, stand in the girder or on the road", () => {
    expect(standsIntoDeck(deck, 8, 10)).toBe(false);
    expect(standsIntoDeck(deck, 8, 11.8)).toBe(true);
    expect(standsIntoDeck(deck, 13, 16)).toBe(true);
    expect(standsIntoDeck(deck, 15, 18)).toBe(true);
    expect(standsIntoDeck(deck, 25, 28)).toBe(false); // the roof of a building over the deck
    expect(standsIntoDeck([], 8, 30)).toBe(false);
  });
  it("finds the cut points round a place", () => {
    const points = indexCutPoints([0, 5, 10, 40].map((x) => ({ x, y: 12, z: 0, top: 14 })));
    expect(cutPointsWithin(points, 4, 0, 5).map((p) => p.x)).toEqual([0, 5]);
    expect(cutPointsWithin(points, 4, 90, 5)).toEqual([]);
    // Across the index's blocks, either side of the origin.
    const spread = Array.from({ length: 80 }, (_, i) => ({ x: i * 7 - 280, y: 12, z: 280 - i * 7, top: 14 }));
    const around = cutPointsWithin(indexCutPoints(spread), -10, 5, 120);
    const inBatches = indexCutPoints(spread.slice(0, 30));
    addCutPoints(inBatches, spread.slice(30));
    expect(inBatches).toEqual(indexCutPoints(spread));
    expect(around).toHaveLength(spread.filter((p) => Math.hypot(p.x + 10, p.z - 5) <= 120).length);
  });
});

// ---------- the class ----------

const frame = new LocalFrame(35.66, 139.74, 40);
/** The model's nodes as boxes, with a colour each. */
function partsModel(): Object3D {
  const root = new Group();
  for (const part of ROOFTOP_PART_NAMES) {
    const [w, h, d] = ROOFTOP_PARTS[part].size;
    const mesh = new Mesh(new BoxGeometry(w, h, d).translate(0, h / 2, 0), new MeshStandardMaterial());
    mesh.name = ROOFTOP_PARTS[part].node;
    root.add(mesh);
  }
  return root;
}
type FakeTile = { version: number; roofs: Array<{ shape: RoofShape; seed: number; facts: BuildingFacts }> };
class FakeTown implements RooftopSource {
  readonly tiles = new Map<Object3D, FakeTile>();
  decks: Array<{ x: number; y: number; z: number; top: number }> = [];
  failing: Object3D | null = null;
  add(roofs: FakeTile["roofs"]): Object3D {
    const scene = new Object3D();
    this.tiles.set(scene, { version: 0, roofs });
    return scene;
  }
  get deckCutCount() {
    return this.decks.length;
  }
  decksNear(x: number, z: number, reach: number) {
    return this.decks.filter((p) => Math.hypot(p.x - x, p.z - z) <= reach);
  }
  roofTilesNear() {
    return new Map([...this.tiles].map(([scene, { version }]) => [scene, version]));
  }
  *roofsOf(scene: Object3D) {
    yield;
    if (scene === this.failing) throw new Error("broken tile");
    return structuredClone(this.tiles.get(scene)!.roofs);
  }
}
const middle = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2;
const officeAt = (x: number, z: number, seed: number, size: Point = [20, 16]) => ({
  shape: roofOf(fan(turned(box(...size), 0, x, z)), 30),
  seed,
  facts: KINDS[0],
});
async function stand(
  town: FakeTown,
  options: Pick<RooftopDeps, "isOff" | "facadeRelief" | "shopShades"> = {},
) {
  const scene = new Scene();
  let current = frame;
  const rooftops = new Rooftops(scene, {
    source: town,
    frame: () => current,
    loadParts: () => Promise.resolve(partsModel()),
    ...options,
  });
  await rooftops.ready();
  const camera = new PerspectiveCamera();
  let now = 1000;
  const run = (frames = 60) => {
    for (let i = 0; i < frames; i++) rooftops.update(camera, (now += 50));
  };
  const drawn = () =>
    scene.children.filter((o): o is InstancedMesh => o instanceof InstancedMesh && o.visible);
  return { rooftops, scene, camera, run, drawn, setFrame: (f: LocalFrame) => (current = f) };
}
const settings = GRAPHICS.settings;
afterEach(() => {
  GRAPHICS.settings = settings;
});
const setQuality = (rooftops: "full" | "simple" | "off") => {
  GRAPHICS.settings = { ...GRAPHICS.settings, rooftops };
};

describe("the things in the world", () => {
  it("shows the destination's pillars and shop names immediately after a camera jump, then follows the roller", async () => {
    setQuality("full");
    const town = new FakeTown();
    let shades: { x: number; y: number; z: number }[] = [];
    const { run, camera, rooftops } = await stand(town, {
      facadeRelief: true,
      shopShades: () => shades,
    });
    run(1);
    const shop = officeAt(300, 10, 214);
    shop.facts = facts("店舗等併用住宅", 30, "商業地域", 8);
    town.add([shop]);
    camera.position.set(310, 2, 0);
    run(1);
    const before = rooftops.stats().drawn;
    expect(before.shopFascia).toBeGreaterThan(0);
    expect(before.facadeRelief).toBeGreaterThan(0);
    shades = [{ x: 310, y: 0, z: 9.4 }];
    run(1);
    expect(rooftops.stats().drawn.facadeRelief).toBeLessThan(before.facadeRelief);
  });

  it("shows a delayed destination tile within the same refresh interval", async () => {
    setQuality("full");
    const town = new FakeTown();
    const { run, camera, rooftops } = await stand(town, { facadeRelief: true });
    run(1);
    town.add([officeAt(0, 250, 77)]);
    const readTile = town.roofsOf.bind(town);
    const stream = { ready: false };
    town.roofsOf = function* (scene: Object3D) {
      while (!stream.ready) yield;
      return yield* readTile(scene);
    };
    camera.position.z = 240;
    run(1);
    expect(rooftops.stats().pending).toBe(1);
    stream.ready = true;
    run(1);
    expect(rooftops.stats().drawn.facadeRelief).toBeGreaterThan(0);
  });

  it("refreshes cached fronts across consecutive short camera jumps, even without a tile change", async () => {
    setQuality("full");
    const town = new FakeTown();
    town.add([officeAt(10, 120, 77)]);
    const { run, camera, rooftops } = await stand(town, { facadeRelief: true });
    run(2);
    expect(rooftops.stats().drawn.facadeRelief ?? 0).toBe(0);
    camera.position.z = 43;
    run(1);
    expect(rooftops.stats().drawn.facadeRelief).toBeGreaterThan(0);
    camera.position.z = 0;
    run(1);
    expect(rooftops.stats().drawn.facadeRelief ?? 0).toBe(0);
    expect(rooftops.stats().tiles).toBe(1);
  });

  it("retains the normal tile polling interval while driving", async () => {
    const town = new FakeTown();
    const { camera, run, rooftops } = await stand(town);
    run(1);
    town.add([officeAt(60, 10, 77)]);
    for (let i = 0; i < 10; i++) {
      camera.position.x += 4;
      run(1);
    }
    expect(rooftops.stats().tiles).toBe(0);
    run(1);
    expect(rooftops.stats().tiles).toBe(1);
  });

  it("keeps inferred roof equipment and railings off open canopies and surveyed tower tops", async () => {
    const town = new FakeTown();
    const canopy = officeAt(10, 10, 77);
    const tower = officeAt(40, 10, 78);
    canopy.shape.canopyHeight = 6;
    canopy.shape.base = canopy.shape.y - 0.38;
    tower.shape.measuredHeight = 160;
    town.add([canopy, tower]);
    const { rooftops, run, drawn } = await stand(town);
    run();
    expect(rooftops.list()).toHaveLength(2);
    for (const roof of rooftops.list()) expect(roof.items).toHaveLength(0);
    expect(drawn()).toHaveLength(0);
  });
  it("draws a roof's things once its tile is read, and takes them away with the tile", async () => {
    const town = new FakeTown();
    const tile = town.add([officeAt(10, 10, 77)]);
    const { rooftops, run, drawn } = await stand(town);
    expect(drawn()).toHaveLength(0);
    run();
    expect(rooftops.stats()).toMatchObject({ tiles: 1, pending: 0, roofs: 1, planned: 1 });
    expect(drawn().length).toBeGreaterThan(2);
    town.tiles.delete(tile);
    run();
    expect(drawn()).toHaveLength(0);
  });

  it("draws a building two tiles hold once, by the fuller copy, whichever came first", async () => {
    const coarse = officeAt(10, 10, 77);
    const own = { ...coarse, shape: roofOf(lShape(), 30) };
    const layouts = [];
    for (const order of [
      [coarse, own],
      [own, coarse],
    ]) {
      const town = new FakeTown();
      for (const roof of order) town.add([roof]);
      const { rooftops, run } = await stand(town);
      run();
      expect(rooftops.stats().roofs).toBe(1);
      layouts.push(JSON.stringify(rooftops.list()[0].items));
    }
    expect(layouts[0]).toBe(layouts[1]);
    expect(layouts[0]).toBe(
      JSON.stringify([...planThings(own.shape, own.facts, 77), ...planEdging(own.shape, own.facts, 77)]),
    );
  });

  it("reads a tile again when its buildings were cut after it loaded", async () => {
    const town = new FakeTown();
    const tile = town.add([officeAt(10, 10, 77)]);
    const { rooftops, run } = await stand(town);
    run();
    expect(rooftops.list()[0].shape.y).toBe(30);
    const cut = officeAt(10, 10, 77);
    cut.shape.y = 9.5;
    town.tiles.set(tile, { version: 1, roofs: [cut] });
    run();
    expect(rooftops.list()[0].shape.y).toBe(9.5);
  });

  it("leaves out what stands in a deck that is known only later", async () => {
    const town = new FakeTown();
    town.add([officeAt(10, 10, 77)]);
    const { rooftops, run, drawn } = await stand(town);
    run();
    const count = () => drawn().reduce((n, mesh) => n + mesh.count, 0);
    const before = count();
    expect(rooftops.stats().hidden).toBe(0);
    for (let x = 0; x < 40; x += 2)
      for (let z = 0; z < 40; z += 2) town.decks.push({ x, y: 30.2, z, top: 32 });
    run(); // standing still
    expect(rooftops.stats().hidden).toBe(rooftops.list()[0].items.length);
    expect(before).toBeGreaterThan(0);
    expect(count()).toBe(0);
  });

  it("judges a roof the car comes up to against the decks it already knows", async () => {
    const town = new FakeTown();
    town.add([officeAt(10, 10, 77)]);
    for (let x = 0; x < 40; x += 2)
      for (let z = 0; z < 40; z += 2) town.decks.push({ x, y: 30.2, z, top: 32 });
    const { run, camera, drawn } = await stand(town);
    // From beyond the reach of any part: the roof is gathered (empty) before its things are planned.
    for (let x = 700; x >= 0; x -= 20) {
      camera.position.x = x;
      run(10);
      expect(
        drawn().map((mesh) => mesh.name),
        `${x} m off`,
      ).toEqual([]);
    }
  });

  it("hides only what is beside the deck, not the whole of a long wall's parapet", async () => {
    const town = new FakeTown();
    town.add([{ ...officeAt(0, 0, 77, [80, 20]), shape: roofOf(fan(box(80, 20)), 30) }]);
    // A deck 12 m off the far long side's middle.
    for (let x = 20; x < 60; x += 2) town.decks.push({ x, y: 30.2, z: 32, top: 32 });
    const { rooftops, run } = await stand(town);
    run();
    expect(rooftops.stats().hidden).toBe(0);
    for (let x = 20; x < 60; x += 2) town.decks.push({ x, y: 30.2, z: 21, top: 32 });
    run();
    const { items, hidden } = rooftops.list()[0];
    const gone = items.filter((i) => hidden.has(i) && i.part === "parapet");
    expect(gone.map((i) => Math.round(i.z))).toEqual([20]);
  });

  it("takes the tank away with the 塔屋 it stands on", async () => {
    const seed = Array.from({ length: 400 }, (_, i) => i + 1).find((k) => {
      const { shape, facts: f } = officeAt(10, 10, k);
      return planThings(shape, f, k).some((i) => i.part === "tank" && i.y > shape.y);
    })!;
    const town = new FakeTown();
    town.add([officeAt(10, 10, seed)]);
    const { rooftops, run } = await stand(town);
    run();
    const { items } = rooftops.list()[0];
    const tank = items.find((i) => i.part === "tank" && i.y > 30)!;
    const room = items.find((i) => i.part === "machine" || i.part === "stair")!;
    // A road just low enough that the tank's foot clears it and the 塔屋's does not.
    town.decks.push({ x: room.x, y: 24, z: room.z, top: tank.y - 5 });
    expect(standsIntoDeck(town.decks, tank.y, tank.y + 2)).toBe(false);
    run();
    expect(rooftops.list()[0].hidden).toEqual(new Set([...rooftops.list()[0].hidden, room, tank]));
  });

  it("drops a reshaped tile's things at once, before it is read again", async () => {
    const town = new FakeTown();
    const tile = town.add([officeAt(10, 10, 77)]);
    const { run, drawn } = await stand(town);
    run();
    expect(drawn().length).toBeGreaterThan(0);
    town.failing = tile; // it cannot be read again: what is drawn is only what was there before
    town.tiles.get(tile)!.version++;
    run(30);
    expect(drawn()).toEqual([]);
  });

  it("plans the nearest roofs first, and while tiles are still being read", async () => {
    const town = new FakeTown();
    const roofs = Array.from({ length: 600 }, (_, k) =>
      officeAt(((k * 7919) % 600) - 300, ((k * 104729) % 600) - 300, k + 1),
    );
    const distance = new Map(
      roofs.map(({ seed, shape: { edges } }) => {
        const xs = edges.filter((_, i) => i % 2 === 0);
        const zs = edges.filter((_, i) => i % 2 === 1);
        return [seed, Math.hypot(middle(xs), middle(zs))];
      }),
    );
    town.add(roofs);
    // Never out of tiles to read.
    const reading = town.roofsOf.bind(town);
    town.roofsOf = function* (scene: Object3D) {
      const found = yield* reading(scene);
      for (let k = 0; k < 3; k++) town.add([]);
      return found;
    };
    const { rooftops, run } = await stand(town);
    let planned = new Set<number>();
    for (let i = 0; i < 200 && planned.size === 0; i++) {
      run(1);
      planned = new Set(rooftops.list().map(({ seed }) => seed));
    }
    const [done, waiting] = [true, false].map((is) =>
      [...distance].filter(([seed]) => planned.has(seed) === is).map(([, d]) => d),
    );
    expect(done.length).toBeGreaterThan(0);
    expect(waiting.length).toBeGreaterThan(0);
    expect(Math.max(...done)).toBeLessThanOrEqual(Math.min(...waiting) + 1e-6);
  });

  it("lets go of the tiles while 画質 is なし, and reads them again after", async () => {
    const town = new FakeTown();
    town.add([officeAt(10, 10, 77)]);
    const { rooftops, run } = await stand(town);
    run();
    setQuality("off");
    run();
    expect(rooftops.stats()).toMatchObject({ tiles: 0, roofs: 0, pending: 0 });
    setQuality("full");
    run();
    expect(rooftops.stats()).toMatchObject({ tiles: 1, roofs: 1, planned: 1 });
  });

  it("moves with the floating origin", async () => {
    const town = new FakeTown();
    town.add([officeAt(10, 10, 77)]);
    const { rooftops, run, setFrame } = await stand(town);
    run();
    const before = rooftops.list()[0].items.map((i) => new Vector3(i.x, i.y, i.z));
    const next = new LocalFrame(35.67, 139.75, 40);
    const m = next.transformFrom(frame);
    setFrame(next);
    run(1);
    for (const [i, item] of rooftops.list()[0].items.entries()) {
      const at = before[i].applyMatrix4(m);
      expect(item.x).toBeCloseTo(at.x, 3);
      expect(item.y).toBeCloseTo(at.y, 3);
      expect(item.z).toBeCloseTo(at.z, 3);
      expect(Math.hypot(item.ux, item.uz)).toBeCloseTo(1);
    }
  });

  it("goes on with the other tiles when one cannot be read", async () => {
    const town = new FakeTown();
    town.failing = town.add([officeAt(60, 10, 78)]);
    town.add([officeAt(10, 10, 77)]);
    const { rooftops, run } = await stand(town);
    expect(() => run()).not.toThrow();
    expect(rooftops.list().map((r) => r.seed)).toEqual([77]);
  });

  it("draws nearer and no 手すり on 近い, nothing on なし, and nothing at all with ?rooftops=off", async () => {
    for (const part of ROOFTOP_PART_NAMES) {
      expect(rooftopReach(part, "simple")).toBeLessThan(rooftopReach(part, "full"));
      expect(rooftopReach(part, "off")).toBe(0);
    }
    expect(rooftopReach("rail", "simple")).toBe(0);
    const town = new FakeTown();
    town.add([officeAt(10, 10, 77), officeAt(300, 10, 78)]);
    const { run, drawn } = await stand(town);
    const count = () => drawn().reduce((n, mesh) => n + mesh.count, 0);
    setQuality("full");
    run();
    const full = count();
    setQuality("simple");
    run();
    const simple = count();
    expect(simple).toBeGreaterThan(0);
    expect(simple).toBeLessThan(full);
    setQuality("off");
    run();
    expect(count()).toBe(0);
    setQuality("full");
    run();
    expect(count()).toBe(full);
    const off = await stand(town, { isOff: true });
    off.run();
    expect(off.scene.children).toHaveLength(0);
  });

  it("casts shadows only from what is near enough for the shadow map", async () => {
    const town = new FakeTown();
    town.add([officeAt(10, 10, 77), officeAt(260, 10, 78)]);
    const { run, drawn } = await stand(town);
    run();
    const m = new Matrix4();
    for (const mesh of drawn())
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        const isFar = Math.hypot(m.elements[12], m.elements[14]) > 220;
        if (isFar) expect(mesh.castShadow).toBe(false);
      }
    expect(drawn().some((mesh) => mesh.castShadow)).toBe(true);
  });
});

describe("the roofs of a near tile (Buildings.roofsOf)", () => {
  it("reads them in the local frame to the millimetre from a tile held in ECEF, with each building's record", () => {
    // A hidden tile hangs outside the group, its matrix the tileset's ECEF (6,370 km off).
    const origin = new Matrix4().copy(frame.localToEcef);
    const { vertices } = meshOf(fan(box(12, 9)), 27.25, 3, 0);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(vertices), 3));
    const ids = Array.from({ length: vertices.length / 3 }, () => 0);
    geometry.setAttribute("_batchid", new BufferAttribute(new Float32Array(ids), 1));
    const mesh = new Mesh(geometry);
    const scene = new Object3D();
    scene.add(mesh);
    scene.matrixAutoUpdate = false;
    scene.matrix.copy(origin);
    const records = {
      usage: Uint8Array.of(usageCode("業務施設")),
      zone: Uint8Array.of(zoneCode("商業地域")),
      storeys: Uint8Array.of(7),
      seed: Uint32Array.of(99),
    };
    // The feet rule's drop by feature id (buildingFeet.ts): none at first.
    let feet: Float32Array | null = null;
    const host = {
      preparation: { recordsOf: () => records, feetOf: () => feet },
      localMatrix: (o: Object3D, into: Matrix4) => into.multiplyMatrices(frame.ecefToLocal, o.matrixWorld),
    };
    const read = (isWanted: (usage: number) => boolean) => {
      const steps = Buildings.prototype.roofsOf.call(host as unknown as Buildings, scene, isWanted);
      for (;;) {
        const result = steps.next();
        if (result.done) return result.value;
      }
    };
    const [roof] = read(() => true);
    expect(roof).toMatchObject({ seed: 99, facts: { storeys: 7, usage: usageCode("業務施設") } });
    expect(roof.shape.y).toBeCloseTo(27.25, 3);
    expect(roof.facts.tallM).toBeCloseTo(24.25, 3);
    expect(roof.shape.area).toBeCloseTo(108, 2);
    // The drop the feet rule recorded for the building comes off its measured height (its walls are that much longer than PLATEAU's).
    feet = Float32Array.of(2);
    const [lowered] = read(() => true);
    expect(lowered.facts.tallM).toBeCloseTo(24.25 - 2, 3);
    feet = null;
    expect(read(() => false)).toEqual([]);
    records.seed[0] = 0; // no gml:id: nothing that could not be the same on the next load
    expect(read(() => true)).toEqual([]);
  });
});

describe("the model and its sizes stay one definition", () => {
  const glb = readFileSync(join(ROOT, "public/models/rooftop_parts.glb"));
  const gltf = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8")) as {
    nodes: Array<{ name: string; mesh?: number; extras?: Record<string, unknown> }>;
    meshes: Array<{ primitives: Array<{ attributes: { POSITION: number } }> }>;
    accessors: Array<{ min?: number[]; max?: number[] }>;
  };

  it("writes assets/rooftops/parts.json from rooftopSpec.ts, and built the glb from that JSON", () => {
    const text = readFileSync(join(ROOT, ROOFTOP_SPEC_PATH));
    expect(JSON.parse(text.toString("utf8"))).toEqual(JSON.parse(JSON.stringify(ROOFTOP_PARTS)));
    const root = gltf.nodes.find((n) => n.name === "RooftopParts");
    expect(root?.extras?.specSha256).toBe(createHash("sha256").update(text).digest("hex"));
  });

  it.each(ROOFTOP_PART_NAMES)("keeps %s inside the size it is placed by", (part) => {
    const { node, size } = ROOFTOP_PARTS[part];
    const mesh = gltf.nodes.find((n) => n.name === node)?.mesh;
    expect(mesh).toBeDefined();
    const bounds = gltf.meshes[mesh!].primitives.map((p) => gltf.accessors[p.attributes.POSITION]);
    for (const axis of [0, 1, 2]) {
      const low = Math.min(...bounds.map((b) => b.min![axis]));
      const high = Math.max(...bounds.map((b) => b.max![axis]));
      const isUp = axis === 1;
      expect(low).toBeGreaterThanOrEqual((isUp ? 0 : -size[axis] / 2) - 0.002);
      expect(high).toBeLessThanOrEqual((isUp ? size[axis] : size[axis] / 2) + 0.002);
      expect(high - low).toBeGreaterThan(size[axis] * 0.85);
    }
  });

  it("keeps the Mac edition's fixture what the rules and the planner give now (scripts/rooftopFixture.ts)", () => {
    const text = readFileSync(join(ROOT, ROOFTOP_FIXTURE_PATH), "utf8");
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(rooftopFixture())));
  });

  it("gives the Mac edition's fixture a tank on a stair's head, one on a machine room and a 屋上広告", () => {
    const { plans } = rooftopFixture();
    const onRoom = (kind: "stair" | "machine") =>
      plans.some(({ things, tallM }) =>
        things.some(
          ({ part, at }) =>
            part === "tank" &&
            at[1] > tallM + 0.01 &&
            things.some(
              (room) =>
                room.part === kind &&
                Math.abs(room.at[1] + ROOFTOP_PARTS[kind].size[1] * room.at[6] - at[1]) < 1e-4,
            ),
        ),
      );
    expect(onRoom("stair")).toBe(true);
    expect(onRoom("machine")).toBe(true);
    expect(plans.some(({ things }) => things.some(({ part }) => part === "billboard"))).toBe(true);
  });

  it("says of every assumption that it is unverified, and why", () => {
    const entries = Object.entries(assumptions);
    expect(entries.length).toBeGreaterThan(8);
    for (const [name, entry] of entries) {
      expect(entry.verified, name).toBe(false);
      expect(entry.reason.length, name).toBeGreaterThan(10);
    }
  });
});
