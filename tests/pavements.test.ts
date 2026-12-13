import { Vector2 } from "../src/gpu/math";
import { describe, expect, it } from "vitest";
import {
  densify,
  kerbTops,
  ringEdges,
  liftedHeights,
  polygonsOf,
  roadAreaLampWidth,
  roadAreaWidth,
  uniquePolygons,
} from "../src/world/pavements";

const square = (x0: number, y0: number, x1: number, y1: number, clockwise = true) => {
  // Tile space has y down, so "clockwise on screen" is the MVT outer-ring winding.
  const pts = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  return clockwise ? pts : pts.reverse();
};

/**
 * Ground with a low hump at the centre of the triangle (0, 0)–(40, 0)–(0, 40), off the ground by more
 * than the 1 mm liftedHeights may stop at, and a high one at the middle of its first edge.
 */
const twoHumps = (x: number, z: number) =>
  (Math.hypot(x - 40 / 3, z - 40 / 3) < 3 ? 0.01 : 0) + (Math.hypot(x - 20, z) < 3 ? 0.4 : 0);

describe("PLATEAU pavement polygons from MVT", () => {
  it("groups holes with the outer ring before them", () => {
    const polys = polygonsOf(
      [square(10, 10, 90, 90), square(40, 40, 60, 60, false), square(100, 10, 120, 30)],
      4096,
    );
    expect(polys.map((p) => p.length)).toEqual([2, 1]);
  });

  it("clips the shared tile buffer so neighbouring tiles do not overlap", () => {
    const [[ring]] = polygonsOf([square(-200, 100, 300, 200)], 4096);
    expect(Math.min(...ring.map((p) => p.x))).toBe(0);
    expect(ring).toHaveLength(4);
  });

  it("raises a long triangle where the ground inside it is higher than at its corners", () => {
    const pts = [new Vector2(0, 0), new Vector2(40, 0), new Vector2(0, 40)];
    const bump = (x: number, z: number) => (Math.hypot(x - 13, z - 13) < 8 ? 0.4 : 0);
    const h = liftedHeights(pts, [[0, 1, 2]], bump);
    const centre = (h[0] + h[1] + h[2]) / 3;
    expect(centre).toBeGreaterThanOrEqual(0.4 - 1e-9);
  });

  it("looks past the centre when the ground there is off the paving: a higher edge is covered too", () => {
    const pts = [new Vector2(0, 0), new Vector2(40, 0), new Vector2(0, 40)];
    const h = liftedHeights(pts, [[0, 1, 2]], twoHumps);
    expect((h[0] + h[1]) / 2).toBeGreaterThanOrEqual(0.4 - 1e-9);
  });

  it("reads a plane once a vertex and once a triangle, leaving it as it is (paving cut to the mesh)", () => {
    const pts = [new Vector2(0, 0), new Vector2(10, 0), new Vector2(0, 10), new Vector2(10, 10)];
    const tris = [
      [0, 1, 2],
      [1, 3, 2],
    ];
    let reads = 0;
    const plane = (x: number, z: number) => {
      reads++;
      return 2 + 0.3 * x - 0.1 * z;
    };
    const h = liftedHeights(pts, tris, plane);
    expect(h).toEqual(pts.map((p) => 2 + 0.3 * p.x - 0.1 * p.y));
    // Each vertex, then each triangle's centre: on the plane, so no edge probes and no second pass.
    expect(reads).toBe(pts.length + tris.length);
  });
});

describe("roadAreaWidth (the street lamps' class on PLATEAU's road areas)", () => {
  const rect = (w: number, l: number) => [
    new Vector2(0, 0),
    new Vector2(l, 0),
    new Vector2(l, w),
    new Vector2(0, w),
  ];

  it("reads a long carriageway strip as about its width, whatever its length or densifying", () => {
    expect(roadAreaWidth([rect(22, 400)], "carriageway")).toBeCloseTo(22, -0.5);
    expect(roadAreaWidth([densify(rect(9, 120))], "carriageway")).toBeGreaterThan(8);
    expect(roadAreaWidth([densify(rect(9, 120))], "carriageway")).toBeLessThan(9.1);
  });

  it("reads a square junction box as its side, and subtracts holes", () => {
    expect(roadAreaWidth([rect(20, 20)], "junction")).toBeCloseTo(20);
    const hole = rect(2, 100).map((p) => new Vector2(p.x + 50, p.y + 10));
    expect(roadAreaWidth([rect(22, 400), hole], "carriageway")).toBeLessThan(
      roadAreaWidth([rect(22, 400)], "carriageway"),
    );
  });

  it("gives 0 for an empty outline", () => {
    expect(roadAreaWidth([[new Vector2(0, 0), new Vector2(1, 0)]], "carriageway")).toBe(0);
  });
});

/** A 25 m divided street along y = 0 and a 4.3 m side street along x = 0, north of it. */
function widthAt(x: number, y: number): number | null {
  if (Math.abs(y) <= 25) return 25;
  if (Math.abs(x) <= 25 && y > 0) return 4.3;
  return null;
}

describe("roadAreaLampWidth (the GSI street a PLATEAU road area belongs to)", () => {
  const rect = (x0: number, y0: number, w: number, l: number) => [
    new Vector2(x0, y0),
    new Vector2(x0 + l, y0),
    new Vector2(x0 + l, y0 + w),
    new Vector2(x0, y0 + w),
  ];

  it("lights each half of a divided street by the whole street, not the half's own 11 m", () => {
    const half = rect(-200, 1, 11, 400);
    expect(roadAreaWidth([half], "carriageway")).toBeLessThan(13);
    expect(roadAreaLampWidth([half], "carriageway", widthAt)).toBe(25);
  });

  it("gives a junction its widest street, a side street's piece by the wide road its own", () => {
    expect(roadAreaLampWidth([rect(-3, -12, 24, 6)], "junction", widthAt)).toBe(25);
    // From 13 m out to 113 m: two of three points are past the wide road's reach.
    expect(roadAreaLampWidth([rect(-2, 13, 100, 4)], "carriageway", widthAt)).toBe(4.3);
  });

  it("falls back on the area's own shape where no street answers", () => {
    const far = rect(1000, 1000, 9, 120);
    expect(roadAreaLampWidth([far], "carriageway", widthAt)).toBe(roadAreaWidth([far], "carriageway"));
    expect(roadAreaLampWidth([far], "carriageway", null)).toBe(roadAreaWidth([far], "carriageway"));
  });
});

describe("uniquePolygons (each ward's tiles repeat the roads of the wards beside it)", () => {
  const square = [139.76, 35.68, 139.761, 35.68, 139.761, 35.681];
  it("keeps one of each polygon on exactly the same points", () => {
    const a = { kind: "sidewalk" as const, rings: [square] };
    const polys = uniquePolygons([a, { kind: "sidewalk" as const, rings: [[...square]] }, a]);
    expect(polys).toEqual([a]);
  });
  it("keeps polygons apart that differ in kind, a point or a hole", () => {
    const moved = [...square.slice(0, -1), 35.6811];
    const polys = uniquePolygons([
      { kind: "sidewalk" as const, rings: [square] },
      { kind: "island" as const, rings: [square] },
      { kind: "sidewalk" as const, rings: [moved] },
      { kind: "sidewalk" as const, rings: [square, moved] },
    ]);
    expect(polys).toHaveLength(4);
  });
});

const TEN_M = [new Vector2(0, 0), new Vector2(10, 0), new Vector2(10, 10), new Vector2(0, 10)];
/** The kerb tops of one ring, the paving flat at 1 m. */
const topsOf = (ring: Vector2[], isHole: boolean) => {
  const b = { pos: [] as number[], uv: [] as number[], idx: [] as number[] };
  const level = ring.map(() => 1);
  kerbTops(ring, 0, ring, level, ringEdges(ring, 0, ring.length, isHole), b, () => 1);
  return b;
};
/** y of each triangle's normal. */
const upsOf = (b: { pos: number[]; idx: number[] }) => {
  const out: number[] = [];
  for (let t = 0; t < b.idx.length; t += 3) {
    const [a, c, d] = [0, 1, 2].map((k) => b.idx[t + k] * 3);
    const [ux, uz] = [b.pos[c] - b.pos[a], b.pos[c + 2] - b.pos[a + 2]];
    const [vx, vz] = [b.pos[d] - b.pos[a], b.pos[d + 2] - b.pos[a + 2]];
    out.push(uz * vx - ux * vz);
  }
  return out;
};

describe("kerbTops (the 歩車道境界ブロック's tops on the paving's edge)", () => {
  it.each([
    { name: "counter-clockwise", ring: TEN_M },
    { name: "clockwise", ring: TEN_M.toReversed() },
  ])("lies 15 cm wide inside an outer ring ($name), facing up, just over the paving", ({ ring }) => {
    const b = topsOf(ring, false);
    expect(b.idx).toHaveLength(4 * 6);
    const xs = b.pos.filter((_, i) => i % 3 === 0);
    const zs = b.pos.filter((_, i) => i % 3 === 2);
    // The inner corners 15 cm in from each side.
    expect(xs.filter((x) => Math.abs(x - 0.15) < 1e-9).length).toBeGreaterThan(0);
    expect(xs.every((x) => x >= -1e-9 && x <= 10 + 1e-9)).toBe(true);
    expect(zs.every((z) => z >= -1e-9 && z <= 10 + 1e-9)).toBe(true);
    expect(upsOf(b).every((y) => y > 0)).toBe(true);
    const ys = b.pos.filter((_, i) => i % 3 === 1);
    expect(ys.every((y) => y > 1 && y < 1.01)).toBe(true);
  });

  it("leaves out an edge another piece of 歩道 goes on past, square at its neighbours", () => {
    // Paving east of x 10: the edge from (10, 0) to (10, 10) is shared.
    const edges = ringEdges(TEN_M, 0, 4, false, (x) => x > 10);
    expect(edges.open).toEqual([true, false, true, true]);
    const b = { pos: [] as number[], uv: [] as number[], idx: [] as number[] };
    kerbTops(TEN_M, 0, TEN_M, [1, 1, 1, 1], edges, b, () => 1);
    expect(b.idx).toHaveLength(3 * 6);
    const xs = b.pos.filter((_, i) => i % 3 === 0);
    // The strips meeting it end square at x 10, not mitred in to 9.85.
    expect(Math.max(...xs)).toBeCloseTo(10, 9);
    expect(xs.filter((x) => Math.abs(x - 9.85) < 1e-9)).toHaveLength(0);
  });

  it("lies outside a hole: the paving is round it", () => {
    const b = topsOf(TEN_M, true);
    const xs = b.pos.filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBeCloseTo(-0.15, 9);
    expect(upsOf(b).every((y) => y > 0)).toBe(true);
  });
});
