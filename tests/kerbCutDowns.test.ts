import { describe, expect, it } from "vitest";
import { gameStreetGraph } from "../scripts/gameStreets";
import { LocalFrame } from "../src/geo/frame";
import { ShapeUtils } from "../src/gpu";
import { Vector2 } from "../src/gpu/math";
import { CROSSWALK_STEP, CUT_DOWN_ALONG, CUT_DOWN_HALF, CUT_DOWN_RAMP, KERB } from "../src/world/kerb";
import { crosswalkCutDowns, cutDownKerb, KerbCutDowns, type KerbCutDown } from "../src/world/kerbCutDowns";
import { densify } from "../src/world/pavements";
import { PolygonIndex } from "../src/world/polygonIndex";
import type { Crossing } from "../src/world/regulations";
import type { RoadLine } from "../src/world/roads";
import { checkShape, type SidewalkPolygon } from "../src/world/shapeRules/rules";
import { sidewalkEdge } from "../src/world/shapeRules/sidewalkRules";

/**
 * 横断歩道の切り下げ (src/world/kerbCutDowns.ts): the paving at a crossing comes down to a 2 cm step
 * (移動等円滑化基準 第9条) and rises back at 5 % (第6条).
 */
const cut: KerbCutDown = { x: 0, z: 0, dx: 1, dz: 0, flat: [8, 6] };

describe("a cut-down's kerb", () => {
  it("is 2 cm over the crosswalk's depth and out to the flat, then rises at 5 % to 15 cm", () => {
    expect(CROSSWALK_STEP).toBe(0.02);
    expect(CUT_DOWN_RAMP).toBeCloseTo(2.6, 9);
    // +(dz, −dx) is −z here: 8 m of flat that way, 6 m the other.
    expect(cutDownKerb(cut, 0, -7.9)).toBeCloseTo(0.02, 9);
    expect(cutDownKerb(cut, CUT_DOWN_HALF, 5.9)).toBeCloseTo(0.02, 9);
    // Along the street: 5 % past the crosswalk's half depth.
    expect(cutDownKerb(cut, CUT_DOWN_HALF + 1, 7)).toBeCloseTo(0.07, 9);
    expect(cutDownKerb(cut, -(CUT_DOWN_HALF + 2), 7)).toBeCloseTo(0.12, 9);
    expect(cutDownKerb(cut, CUT_DOWN_ALONG, 7)).toBeCloseTo(KERB, 9);
    // Across it: each side's own flat.
    expect(cutDownKerb(cut, 0, -9)).toBeCloseTo(0.07, 9);
    expect(cutDownKerb(cut, 0, 7)).toBeCloseTo(0.07, 9);
    expect(cutDownKerb(cut, 0, -20)).toBe(KERB);
  });

  it("takes the lowest of the cut-downs at a point, KERB away from all", () => {
    const cuts = new KerbCutDowns([cut, { ...cut, x: 5 }]);
    expect(cuts.kerbAt(2.5 + CUT_DOWN_HALF, 0)).toBeCloseTo(0.02, 9);
    expect(cuts.kerbAt(100, 0)).toBe(KERB);
    expect(new KerbCutDowns().kerbAt(0, 0)).toBe(KERB);
    expect(cuts.touches(-3, 5, -2, 6)).toBe(true);
    expect(cuts.touches(30, 30, 31, 31)).toBe(false);
  });
});

describe("a crossing's cut-down on a street", () => {
  const frame = new LocalFrame(35.68, 139.765, 40);
  const M_PER_LAT = 110_950;
  const M_PER_LON = 111_320 * Math.cos((35.68 * Math.PI) / 180);
  const lonLat = (east: number, north: number) => [139.765 + east / M_PER_LON, 35.68 + north / M_PER_LAT];
  const street: RoadLine = {
    coords: [...lonLat(-100, 0), ...lonLat(0, 0), ...lonLat(100, 0)],
    width: 9,
    oneway: 0,
    kind: "local",
  };
  const { graph } = gameStreetGraph([street], { lines: [], ends: [] }, frame, null);
  const seg = graph.segments[0];
  const half = sidewalkEdge(seg);
  const rect = (e0: number, n0: number, e1: number, n1: number): SidewalkPolygon => ({
    rings: [[...lonLat(e0, n0), ...lonLat(e1, n0), ...lonLat(e1, n1), ...lonLat(e0, n1)]],
  });
  const crossing: Crossing = { seg, s: 100, pos: graph.sample(seg, 100).pos };
  const kerbOn = (cuts: KerbCutDowns, east: number, north: number) => {
    const p = frame.toLocal(lonLat(east, north)[1], lonLat(east, north)[0], 0);
    return cuts.kerbAt(p.x, p.z);
  };

  it("reaches 3 m past the street's 歩道 edge where no paving is given", () => {
    const cuts = new KerbCutDowns(crosswalkCutDowns(graph, [crossing]));
    expect(cuts.count).toBe(1);
    expect(kerbOn(cuts, 0, half + 2.9)).toBeCloseTo(0.02, 2);
    expect(kerbOn(cuts, 0, -(half + 2.9))).toBeCloseTo(0.02, 2);
    expect(kerbOn(cuts, 10, half + 1)).toBe(KERB);
  });

  it("follows the 歩道 out where GSI's line lies off PLATEAU's paving, and K2 then passes", () => {
    // The north 歩道 begins 4 m past the edge; the south one at it, and the street's line is on
    // a strip of paving at its centre (a street drawn on a 歩道, S4) that does not count.
    const paving = [
      rect(-110, half + 4, 110, half + 7),
      rect(-110, -half - 3, 110, -half),
      rect(-110, -1, 110, 1),
    ];
    const index = new PolygonIndex(
      paving.map((p) => ({ kind: "sidewalk" as const, rings: p.rings })),
      frame,
    );
    const cuts = new KerbCutDowns(crosswalkCutDowns(graph, [crossing], (x, z) => index.has(x, z)));
    expect(kerbOn(cuts, 0, half + 6.5)).toBeCloseTo(0.02, 2);
    expect(kerbOn(cuts, 0, -(half + 2.5))).toBeCloseTo(0.02, 2);
    const applied = { crossings: [crossing] } as unknown as Parameters<typeof checkShape>[0]["applied"];
    const base = { graph, frame, sidewalks: paving, applied };
    expect(checkShape(base).counts.K2).toBeGreaterThan(0);
    expect(checkShape({ ...base, cutDowns: cuts }).counts.K2).toBe(0);
    // K1 does not judge the kerb a cut-down lowers.
    expect(checkShape({ ...base, cutDowns: cuts }).counts.K1).toBe(0);
  });
});

describe("paving near a cut-down", () => {
  const cuts = new KerbCutDowns([cut]);

  it("gets a ring vertex every 0.5 m near it, every 4 m elsewhere", () => {
    const ring = [new Vector2(-40, 7), new Vector2(40, 7), new Vector2(40, 10), new Vector2(-40, 10)];
    const near = densify(ring, cuts);
    const far = densify(ring);
    expect(near.length).toBeGreaterThan(far.length + 100);
    expect(densify([new Vector2(100, 100), new Vector2(140, 100), new Vector2(140, 104)], cuts)).toHaveLength(
      densify([new Vector2(100, 100), new Vector2(140, 100), new Vector2(140, 104)]).length,
    );
  });

  it("is halved where it bends, crack-free, its ring edges untouched, close to the kerb", () => {
    // As pavements.ts lays it: the ring densified (0.5 m near the cut-down), then triangulated.
    const ring = densify(
      [new Vector2(-12, 6), new Vector2(12, 6), new Vector2(12, 12), new Vector2(-12, 12)],
      cuts,
    );
    const pts = [...ring];
    const tris = cuts.refine(pts, ShapeUtils.triangulateShape(ring, []));
    expect(tris.length).toBeGreaterThan(ring.length);
    // Every edge inside is shared by two triangles; an edge of one triangle joins two ring vertices.
    const uses = new Map<string, number>();
    for (const [a, b, c] of tris)
      for (const [i, j] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const key = i < j ? `${i},${j}` : `${j},${i}`;
        uses.set(key, (uses.get(key) ?? 0) + 1);
      }
    for (const [key, n] of uses) {
      if (n === 2) continue;
      expect(n).toBe(1);
      const [i, j] = key.split(",").map(Number);
      expect(j < ring.length && (j - i === 1 || (i === 0 && j === ring.length - 1))).toBe(true);
    }
    // Linear on each triangle, the paving stays within 1.5 cm of the cut-down's kerb.
    let worst = 0;
    for (const t of tris) {
      const [a, b, c] = t.map((k) => pts[k]);
      for (const [wa, wb, wc] of [
        [1 / 3, 1 / 3, 1 / 3],
        [0.5, 0.5, 0],
        [0, 0.5, 0.5],
        [0.5, 0, 0.5],
      ]) {
        const x = a.x * wa + b.x * wb + c.x * wc;
        const z = a.y * wa + b.y * wb + c.y * wc;
        const drawn = cuts.kerbAt(a.x, a.y) * wa + cuts.kerbAt(b.x, b.y) * wb + cuts.kerbAt(c.x, c.y) * wc;
        worst = Math.max(worst, Math.abs(drawn - cuts.kerbAt(x, z)));
      }
    }
    expect(worst).toBeLessThan(0.015);
  });

  it("leaves paving away from every cut-down as it was", () => {
    const pts = [new Vector2(100, 100), new Vector2(140, 100), new Vector2(140, 140)];
    const tris = [[0, 1, 2]];
    expect(cuts.refine(pts, tris)).toBe(tris);
    expect(new KerbCutDowns().refine(pts, tris)).toBe(tris);
    expect(pts).toHaveLength(3);
  });
});
