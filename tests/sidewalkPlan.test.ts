import { describe, expect, it } from "vitest";
import { gameStreetGraph } from "../scripts/gameStreets";
import { LocalFrame } from "../src/geo/frame";
import { carriagewayWidth } from "../src/world/laneChange";
import type { RoadLine } from "../src/world/roads";
import { checkShape, type SidewalkPolygon } from "../src/world/shapeRules/rules";
import { sidewalkEdge } from "../src/world/shapeRules/sidewalkRules";
import { planSidewalks, planSummary, sidewalkFor } from "../src/world/sidewalkPlan";

/**
 * 歩道の計画 (src/world/sidewalkPlan.ts, knowledge/sidewalk-rules.md PR 2) on a straight two-way
 * street 200 m long, east–west, as tests/sidewalkRules.test.ts lays it out.
 */
const frame = new LocalFrame(35.68, 139.765, 40);
const M_PER_LAT = 110_950;
const M_PER_LON = 111_320 * Math.cos((35.68 * Math.PI) / 180);
const lonLat = (east: number, north: number) => [139.765 + east / M_PER_LON, 35.68 + north / M_PER_LAT];
const noXw = { lines: [], ends: [] };
const street: RoadLine = {
  coords: [...lonLat(-100, 0), ...lonLat(0, 0), ...lonLat(100, 0)],
  width: 9,
  oneway: 0,
  kind: "local",
};
const graphOf = (...lines: RoadLine[]) => gameStreetGraph(lines, noXw, frame, null).graph;
const rect = (e0: number, n0: number, e1: number, n1: number): SidewalkPolygon => ({
  rings: [[...lonLat(e0, n0), ...lonLat(e1, n0), ...lonLat(e1, n1), ...lonLat(e0, n1)]],
});
const runLength = (runs: Array<[number, number]>) => runs.reduce((sum, [a, b]) => sum + b - a, 0);

describe("sidewalk plan (PR 2)", () => {
  it("gives a 5.5 m street a 2 m 歩道 on each side, which the sidewalk rules then find", () => {
    const graph = graphOf(street);
    const seg = graph.segments[0];
    expect(carriagewayWidth(seg)).toBeGreaterThanOrEqual(5.5);
    const plan = planSidewalks({ graph, frame, paving: [] });
    expect(plan.sides.map((s) => [s.source, s.width])).toEqual([
      ["rule", 2],
      ["rule", 2],
    ]);
    for (const s of plan.sides) expect(runLength(s.runs)).toBeCloseTo(seg.length, 0);
    // Drawn in pieces of at most 20 m.
    expect(plan.polygons).toHaveLength(22);
    expect(planSummary(plan)).toEqual({ lod1: 0, rule: 0.4, polygons: 22 });
    const before = checkShape({ graph, frame, sidewalks: [] }).counts;
    const after = checkShape({ graph, frame, sidewalks: plan.polygons }).counts;
    expect(before.W3).toBe(2);
    expect([after.W2, after.W3, after.W4, after.S4]).toEqual([0, 0, 0, 0]);
  });

  it("gives a narrower street none, a 国道 3.5 m and a JARTIC 81 street 3 m", () => {
    expect(sidewalkFor(graphOf({ ...street, width: 4 }).segments[0])).toEqual({ source: "none", width: 0 });
    expect(sidewalkFor(graphOf({ ...street, kind: "national" }).segments[0])).toEqual({
      source: "rule",
      width: 3.5,
    });
    const cycled = graphOf(street).segments[0];
    cycled.rules = [{ code: 81, time: null as never }];
    expect(sidewalkFor(cycled)).toEqual({ source: "rule", width: 3 });
  });

  it("reads LOD1's band past the carriageway, and takes a band under 1.5 m for a 路側帯", () => {
    const seg = graphOf(street).segments[0];
    const carriageway = carriagewayWidth(seg);
    seg.plateau = { width: carriageway + 6, median: 0, shift: 0, source: "lod1" };
    expect(sidewalkFor(seg)).toEqual({ source: "lod1", width: 3 });
    seg.plateau = { width: carriageway + 2, median: 0, shift: 0, source: "lod1" };
    expect(sidewalkFor(seg)).toEqual({ source: "none", width: 0 });
    seg.plateau = { width: carriageway + 20, median: 0, shift: 0, source: "lod1" };
    expect(sidewalkFor(seg).width).toBe(4.5);
    // Fitted to LOD2's carriageway: PLATEAU surveys the whole road, so no other 歩道.
    seg.plateau = { width: carriageway, median: 0, shift: 0 };
    expect(sidewalkFor(seg)).toEqual({ source: "plateau", width: 0 });
  });

  it("leaves a side to PLATEAU's own 歩道 and fills only its gaps", () => {
    const graph = graphOf(street);
    const half = sidewalkEdge(graph.segments[0]);
    const north = [rect(-110, half, -20, half + 3), rect(20, half, 110, half + 3)];
    const plan = planSidewalks({ graph, frame, paving: north });
    const [left, right] = plan.sides;
    expect(left.side).toBe(1);
    // The 40 m gap less the look's reach either side.
    expect(runLength(left.runs)).toBeGreaterThan(30);
    expect(runLength(left.runs)).toBeLessThan(42);
    expect(runLength(right.runs)).toBeCloseTo(200, 0);
    const whole = planSidewalks({ graph, frame, paving: [rect(-110, half, 110, half + 3)] });
    expect(whole.sides[0]).toMatchObject({ source: "plateau", runs: [] });
  });

  it("plans none for a street on LOD2's carriageway, nor beside a 中央帯", () => {
    // Drawn narrower than LOD2's 車道部 (4 m past the edge each side): PLATEAU surveyed the road.
    const graph = graphOf(street);
    const half = sidewalkEdge(graph.segments[0]);
    const wide = [{ kind: "carriageway", ...rect(-110, -half - 4, 110, half + 4) }];
    const surveyed = planSidewalks({ graph, frame, paving: [], roadAreas: wide });
    expect(surveyed.polygons).toHaveLength(0);
    // LOD1's whole road is no survey of the carriageway.
    const lod1 = planSidewalks({ graph, frame, paving: [], roadAreas: [{ ...wide[0], kind: "road" }] });
    expect(lod1.polygons.length).toBeGreaterThan(0);
    // The other carriageway of a divided road 4 m past the edge: room for the 2 m 歩道, but it
    // would stand between two carriageways.
    const gap = 2 * half + 4;
    const other: RoadLine = { ...street, coords: [...lonLat(-100, gap), ...lonLat(100, gap)] };
    const pair = graphOf(street, other);
    const divided = planSidewalks({ graph: pair, frame, paving: [] });
    const isFirst = (seg: (typeof pair.segments)[number]) => Math.abs(seg.pts[0].z) < 1;
    const inner = divided.sides.filter((s) => (isFirst(s.seg) ? s.side === 1 : s.side === -1));
    expect(inner.map((s) => s.runs.length)).toEqual([0, 0]);
  });

  it("cuts the 歩道 off another street's carriageway and off what stands beside the street", () => {
    // Another street 1 m past the edge, alongside: no room for a 歩道 between.
    const graph0 = graphOf(street);
    const half = sidewalkEdge(graph0.segments[0]);
    const gap = 2 * half + 1;
    const other: RoadLine = { ...street, coords: [...lonLat(-100, gap), ...lonLat(100, gap)] };
    const pair = graphOf(street, other);
    const plan = planSidewalks({ graph: pair, frame, paving: [] });
    // The first street's north side (+1, −z) and the other's south side face each other.
    const isFirst = (seg: (typeof pair.segments)[number]) => Math.abs(seg.pts[0].z) < 1;
    const facing = plan.sides.filter((s) => (isFirst(s.seg) ? s.side === 1 : s.side === -1));
    expect(facing.map((s) => s.runs.length)).toEqual([0, 0]);
    // A building 1 m past the edge on the north for the west half.
    const isOpen = (x: number, z: number) => !(x < 0 && -z > half + 1);
    const built = planSidewalks({ graph: graph0, frame, paving: [], isOpen });
    const northSide = built.sides.find((s) => s.side === 1);
    expect(runLength(northSide?.runs ?? [])).toBeGreaterThan(90);
    expect(runLength(northSide?.runs ?? [])).toBeLessThan(110);
  });
});
