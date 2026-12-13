import { describe, expect, it } from "vitest";
import { gameStreetGraph } from "../scripts/gameStreets";
import { LocalFrame } from "../src/geo/frame";
import { ShapeUtils } from "../src/gpu";
import { Vector2 } from "../src/gpu/math";
import { CROSSWALK_STEP, CUT_DOWN_ALONG, CUT_DOWN_HALF, CUT_DOWN_RAMP, KERB } from "../src/world/kerb";
import {
  crosswalkCutDowns,
  cutDownKerb,
  KerbCutDowns,
  LAW_CUT_DOWN,
  type KerbCutDown,
} from "../src/world/kerbCutDowns";
import { densify, DRAWN_CUT_DOWN } from "../src/world/pavements";
import { ROAD_AREA_RAISE } from "../src/world/ribbon";
import { STREET_LIFT_M } from "../src/world/terrainSurface";
import { PolygonIndex } from "../src/world/polygonIndex";
import type { Crossing } from "../src/world/regulations";
import type { RoadLine } from "../src/world/roads";
import { checkShape, type SidewalkPolygon } from "../src/world/shapeRules/rules";
import { sidewalkEdge } from "../src/world/shapeRules/sidewalkRules";
import { CUT_DOWN_FLAT } from "../src/world/streetAssumptions";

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

  it("is drawn 2 cm over the asphalt, which lies over the ground the kerb counts from", () => {
    // The asphalt as drawn: STREET_LIFT_M over the ground, PLATEAU's ROAD_AREA_RAISE over that.
    const asphalt = STREET_LIFT_M + ROAD_AREA_RAISE;
    expect(DRAWN_CUT_DOWN.step - asphalt).toBeCloseTo(CROSSWALK_STEP, 9);
    expect(DRAWN_CUT_DOWN.step).toBeLessThan(KERB);
    // Back up to KERB at 5 %.
    expect(DRAWN_CUT_DOWN.ramp).toBeCloseTo((KERB - DRAWN_CUT_DOWN.step) / 0.05, 9);
    const drawn = new KerbCutDowns([cut], DRAWN_CUT_DOWN);
    expect(drawn.kerbAt(0, -7.9)).toBeCloseTo(DRAWN_CUT_DOWN.step, 9);
    expect(drawn.kerbAt(CUT_DOWN_HALF + DRAWN_CUT_DOWN.ramp / 2, 0)).toBeCloseTo(
      (DRAWN_CUT_DOWN.step + KERB) / 2,
      9,
    );
    expect(drawn.kerbAt(CUT_DOWN_HALF + DRAWN_CUT_DOWN.ramp, 0)).toBeCloseTo(KERB, 9);
    // The law's, which the shape rules judge, by default.
    expect(new KerbCutDowns([cut]).shape).toBe(LAW_CUT_DOWN);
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

  it("notes where the 歩道 begins, inside the street's 歩道 edge too, the flat no nearer than the edge", () => {
    // The north 歩道 begins 1 m inside the edge (PLATEAU's kerb nearer the centre than GSI's width).
    const paving = [rect(-110, half - 1, 110, half + 3)];
    const index = new PolygonIndex(
      paving.map((p) => ({ kind: "sidewalk" as const, rings: p.rings })),
      frame,
    );
    const [cut] = crosswalkCutDowns(graph, [crossing], (x, z) => index.has(x, z));
    // Which side is north depends on the street's way: the side whose 歩道 was found.
    const found = cut.begins!.findIndex((b) => b < half);
    expect(found).toBeGreaterThanOrEqual(0);
    expect(cut.begins![found]).toBeCloseTo(half - 1, 0);
    expect(cut.flat[found]).toBeCloseTo(half + CUT_DOWN_FLAT.value, 9);
    // No paving the other side: its 歩道 edge.
    expect(cut.begins![1 - found]).toBeCloseTo(half, 9);
  });
});

/** On the 24 × 6 m test ring's sides (z 6 and 12, x ±12). */
const isOnRing = (p: Vector2) =>
  Math.abs(p.y - 6) < 1e-9 || Math.abs(p.y - 12) < 1e-9 || Math.abs(Math.abs(p.x) - 12) < 1e-9;

describe("paving near a cut-down", () => {
  const cuts = new KerbCutDowns([cut]);

  it("gets ring vertices where the kerb bends along it, every 4 m elsewhere", () => {
    // Along the street at z 7, 1 m short of the + side's flat (−z is +): only the along-ramps bend it.
    const ring = [new Vector2(-40, 7), new Vector2(40, 7), new Vector2(40, 10), new Vector2(-40, 10)];
    const extra = densify(ring, cuts).filter((p) => !densify(ring).some((q) => q.distanceTo(p) < 1e-9));
    const xs = extra.filter((p) => p.y === 7).map((p) => Math.round(Math.abs(p.x) * 100) / 100);
    // Where the ramp along takes over from the one across (|x| 3), and where it tops out (|x| 4.6),
    // each side; the line of the flat's end (|x| 2) runs through too, a vertex in line.
    for (const kink of [CUT_DOWN_HALF + 1, CUT_DOWN_ALONG])
      expect(xs.filter((x) => Math.abs(x - kink) < 0.01)).toHaveLength(2);
    expect(xs.length).toBeLessThanOrEqual(6);
    const far = [new Vector2(100, 100), new Vector2(140, 100), new Vector2(140, 104)];
    expect(densify(far, cuts)).toHaveLength(densify(far).length);
  });

  it.each([
    { name: "the law's", shape: LAW_CUT_DOWN },
    { name: "the drawn", shape: DRAWN_CUT_DOWN },
  ])("is cut where it bends, crack-free, its ring edges untouched, on $name kerb exactly", ({ shape }) => {
    const cuts = new KerbCutDowns([cut], shape);
    // As pavements.ts lays it: the ring densified (a vertex where the kerb bends), then triangulated.
    const ring = densify(
      [new Vector2(-12, 6), new Vector2(12, 6), new Vector2(12, 12), new Vector2(-12, 12)],
      cuts,
    );
    const pts = [...ring];
    const tris = cuts.refine(pts, ShapeUtils.triangulateShape(ring, []));
    expect(tris.length).toBeGreaterThan(ring.length);
    expect(tris.length).toBeLessThan(200);
    // Every edge inside is shared by two triangles; an edge of one triangle lies on the ring. A line
    // running on past its bend may cut a ring edge where the kerb does not bend: a vertex in line,
    // at the height the kerb face's chord has there.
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
      expect(isOnRing(pts[i]) && isOnRing(pts[j])).toBe(true);
      const isNewOnRing = i >= ring.length || j >= ring.length;
      if (isNewOnRing) expect(cuts.bends(pts[i], pts[j])).toBe(false);
    }
    // Linear on each triangle, the paving lies on the cut-down's kerb.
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
    expect(worst).toBeLessThan(1e-6);
  });

  it("leaves paving away from every cut-down as it was", () => {
    const pts = [new Vector2(100, 100), new Vector2(140, 100), new Vector2(140, 140)];
    const tris = [[0, 1, 2]];
    expect(cuts.refine(pts, tris)).toBe(tris);
    expect(new KerbCutDowns().refine(pts, tris)).toBe(tris);
    expect(pts).toHaveLength(3);
  });
});
