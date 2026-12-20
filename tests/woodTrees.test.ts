import { describe, expect, it } from "vitest";
import { treeKindOf } from "../src/world/streetTreeKinds";
import { leavesOn, dayOfYear } from "../src/world/streetTreeSeason";
import { Color } from "../src/gpu";
import { mergeWoodsTiles, woodsTilesAround, type WoodsTile } from "../src/world/woodsData";
import {
  planWoodTrees,
  WOOD_CLEAR,
  WOOD_GRID,
  WOOD_MIX,
  WOOD_REACH,
  woodSpecies,
} from "../src/world/woodTrees";

const LAT0 = 35.6045;
const LON0 = 140.127;
const M_LAT = 110_950;
const M_LON = 111_320 * Math.cos((LAT0 * Math.PI) / 180);
/** A flat lon/lat line through points in metres east and north of the origin. */
const at = (pts: Array<[number, number]>) => pts.flatMap(([x, y]) => [LON0 + x / M_LON, LAT0 + y / M_LAT]);
const square = (x0: number, y0: number, x1: number, y1: number) =>
  at([
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ]);
/** Metres east, north of the origin (the frame the plan is handed). */
const toLocal = (lat: number, lon: number) => ({ x: (lon - LON0) * M_LON, z: -(lat - LAT0) * M_LAT });
const wood = (areas: number[][][], paths: number[][] = [], lanes: number[][] = []): WoodsTile => ({
  areas,
  paths,
  lanes,
});
const plan = (woods: WoodsTile, centre = { lat: LAT0, lon: LON0 }, more = {}) =>
  planWoodTrees({ woods, toLocal, centre, ...more });

/** Distance (m) from (x, y) to the segment a–b. */
const toSegment = (x: number, y: number, [ax, ay]: number[], [bx, by]: number[]) => {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + dx * t), y - (ay + dy * t));
};

const isInHole = (t: { x: number; z: number }) => Math.abs(t.x) < 20 && Math.abs(t.z) < 20;
const key = (t: { x: number; z: number }) => `${t.x.toFixed(3)},${t.z.toFixed(3)}`;

describe("where a wood's trees stand", () => {
  it("fills a wood at about the grid's density, inside it and off its edge", () => {
    const { trees } = plan(wood([[square(-50, -50, 50, 50)]]));
    const { spacing } = WOOD_GRID.value;
    const inner = (100 - 2 * WOOD_CLEAR.value.edge) ** 2;
    expect(trees.length).toBeGreaterThan((inner / spacing ** 2) * 0.85);
    expect(trees.length).toBeLessThan((100 * 100) / spacing ** 2 + 10);
    for (const t of trees) {
      const north = -t.z;
      expect(Math.abs(t.x)).toBeLessThanOrEqual(50 - WOOD_CLEAR.value.edge + 1e-6);
      expect(Math.abs(north)).toBeLessThanOrEqual(50 - WOOD_CLEAR.value.edge + 1e-6);
      expect(t.isWood).toBe(true);
      expect(t.kerb).toBeNull();
      expect(t.seg).toBeNull();
    }
  });

  it("plants nothing in a hole of the wood (a pond, a clearing)", () => {
    const { trees } = plan(wood([[square(-50, -50, 50, 50), square(-20, -20, 20, 20)]]));
    expect(trees.length).toBeGreaterThan(100);
    expect(trees.filter(isInHole)).toHaveLength(0);
  });

  it("keeps the paths through it clear, the lanes wider", () => {
    const path = [
      [-60, 0],
      [60, 0],
    ];
    const lane = [
      [0, -60],
      [0, 60],
    ];
    const { trees, skipped } = plan(
      wood([[square(-50, -50, 50, 50)]], [at(path as never)], [at(lane as never)]),
    );
    expect(skipped.path).toBeGreaterThan(0);
    for (const t of trees) {
      const north = -t.z;
      expect(toSegment(t.x, north, path[0], path[1])).toBeGreaterThanOrEqual(WOOD_CLEAR.value.path - 0.05);
      expect(toSegment(t.x, north, lane[0], lane[1])).toBeGreaterThanOrEqual(WOOD_CLEAR.value.service - 0.05);
    }
    expect(WOOD_CLEAR.value.service).toBeGreaterThan(WOOD_CLEAR.value.path);
  });

  it("stands each tree at the same spot from wherever it is planned (a grid fixed to the earth)", () => {
    const woods = wood([[square(-80, -80, 80, 80)]]);
    const a = plan(woods);
    const b = plan(woods, { lat: LAT0 + 30 / M_LAT, lon: LON0 - 20 / M_LON });
    const inB = new Map(b.trees.map((t) => [key(t), t]));
    const shared = a.trees.filter((t) => inB.has(key(t)));
    expect(shared.length).toBeGreaterThan(a.trees.length * 0.9);
    for (const t of shared) {
      const other = inB.get(key(t))!;
      expect(other.kind).toEqual(t.kind);
      expect(other.height).toBe(t.height);
      expect(other.seed).toBe(t.seed);
    }
  });

  it("keeps within the reach, nearest first, up to the most", () => {
    const woods = wood([[square(-300, -300, 300, 300)]]);
    const { trees, skipped } = plan(woods, undefined, { radius: 120, most: 200 });
    expect(trees).toHaveLength(200);
    expect(skipped.most).toBeGreaterThan(0);
    expect(skipped.far).toBeGreaterThan(0);
    const d = trees.map((t) => Math.hypot(t.x, t.z));
    expect(Math.max(...d)).toBeLessThanOrEqual(120);
    // Nearest first: the 200 kept are those within the smallest circle.
    expect(Math.max(...d)).toBeLessThan(60);
    expect(WOOD_REACH.value.most).toBeGreaterThan(1000);
  });

  it("plants a wood shared by two tiles once", () => {
    const ring = square(-30, -30, 30, 30);
    const merged = mergeWoodsTiles([wood([[ring]]), wood([[ring]])]);
    expect(merged.areas).toHaveLength(1);
    expect(plan(merged).trees.length).toBe(plan(wood([[ring]])).trees.length);
  });

  it("asks for the tiles a circle round the camera touches", () => {
    const keys = woodsTilesAround(LAT0, LON0, 600);
    expect(keys.length).toBeGreaterThanOrEqual(1);
    expect(keys.length).toBeLessThanOrEqual(4);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("the woods' species", () => {
  it("has a model for every species, and picks them in their shares", () => {
    for (const line of WOOD_MIX.value) expect(treeKindOf(line.species).kind, line.species).not.toBeNull();
    const counts = new Map<string, number>();
    const n = 10_000;
    for (let i = 0; i < n; i++) {
      const s = woodSpecies((i + 0.5) / n).species;
      counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    const total = WOOD_MIX.value.reduce((s, m) => s + m.weight, 0);
    for (const line of WOOD_MIX.value)
      expect((counts.get(line.species) ?? 0) / n).toBeCloseTo(line.weight / total, 2);
  });

  it("stays mostly green in December: the evergreens keep their leaves", () => {
    const day = dayOfYear(12, 19);
    const total = WOOD_MIX.value.reduce((s, m) => s + m.weight, 0);
    const leaves = { share: 0, colour: new Color() };
    let green = 0;
    for (const line of WOOD_MIX.value) {
      const kind = treeKindOf(line.species).kind!;
      leavesOn(kind.leaf, day, 0.5, leaves);
      if (leaves.share > 0.8) green += line.weight;
    }
    expect(green / total).toBeGreaterThan(0.5);
  });

  it("says each value is an assumption", () => {
    for (const a of [WOOD_GRID, WOOD_CLEAR, WOOD_REACH, WOOD_MIX]) {
      expect(a.verified).toBe(false);
      expect(a.reason.length).toBeGreaterThan(20);
    }
  });
});
