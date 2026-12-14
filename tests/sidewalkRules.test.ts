import { describe, expect, it } from "vitest";
import { gameStreetGraph } from "../scripts/gameStreets";
import { LocalFrame } from "../src/geo/frame";
import type { AppliedRegulations } from "../src/world/regulations";
import type { RoadLine } from "../src/world/roads";
import { checkShape, type ShapeInput, type SidewalkPolygon } from "../src/world/shapeRules/rules";
import { sidesOf, sidewalkCoverage, sidewalkEdge } from "../src/world/shapeRules/sidewalkRules";

/**
 * 歩道と縁石のルール (src/world/shapeRules/sidewalkRules.ts, knowledge/sidewalk-rules.md) on one
 * straight two-way street 200 m long, east–west, with 歩道 drawn as rectangles beside its
 * carriageway. The 丸の内 budget (tests/roadShape.test.ts) holds the counts on real PLATEAU 歩道部.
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
const { graph } = gameStreetGraph([street], noXw, frame, null);
const seg = graph.segments[0];
const half = sidewalkEdge(seg);
const rect = (e0: number, n0: number, e1: number, n1: number): SidewalkPolygon => ({
  rings: [[...lonLat(e0, n0), ...lonLat(e1, n0), ...lonLat(e1, n1), ...lonLat(e0, n1)]],
});
/** A 歩道 `width` m wide along the north (+1) or south (−1) kerb from e0 to e1. */
const walk = (side: 1 | -1, e0 = -110, e1 = 110, width = 3) =>
  side === 1 ? rect(e0, half, e1, half + width) : rect(e0, -half - width, e1, -half);
const both = [walk(1), walk(-1)];
const countsOf = (sidewalks: SidewalkPolygon[], extra: Partial<ShapeInput> = {}) =>
  checkShape({ graph, frame, sidewalks, ...extra }).counts;
const valuesOf = (sidewalks: SidewalkPolygon[], rule: string, extra: Partial<ShapeInput> = {}) =>
  checkShape({ graph, frame, sidewalks, ...extra })
    .violations.filter((v) => v.rule === rule)
    .map((v) => v.value);

describe("sidewalk and kerb rules (W2–W5, K1, K2)", () => {
  it("passes a street with a 3 m 歩道 on each side", () => {
    expect(graph.segments).toHaveLength(1);
    expect(half).toBeGreaterThan(2);
    const counts = countsOf(both);
    expect([counts.W2, counts.W3, counts.W4, counts.W5, counts.K1, counts.K2]).toEqual([0, 0, 0, 0, 0, 0]);
    const { judgedKm, sidewalkKm } = sidewalkCoverage({ graph, frame, sidewalks: both });
    expect(judgedKm).toBeCloseTo(0.4, 1);
    expect(sidewalkKm).toBe(judgedKm);
  });

  it("W3: finds the side with no 歩道", () => {
    expect(valuesOf([walk(1)], "W3")).toEqual([0]);
    expect(valuesOf([], "W3")).toEqual([0, 0]);
    // A 歩道 farther out than the reach is not the street's.
    expect(valuesOf([rect(-110, half + 5, 110, half + 8), walk(-1)], "W3")).toEqual([0]);
  });

  it("W3: does not judge the side facing another carriageway (a divided road's 中央帯 side)", () => {
    // The other carriageway 6 m past the edge, nothing between: two streets, 歩道 on the outer sides.
    const gap = 2 * half + 6;
    const other: RoadLine = {
      ...street,
      coords: [...lonLat(-100, gap), ...lonLat(0, gap), ...lonLat(100, gap)],
    };
    const pair = gameStreetGraph([street, other], noXw, frame, null).graph;
    const outer = [walk(-1), rect(-110, gap + half, 110, gap + half + 3)];
    expect(pair.segments).toHaveLength(2);
    expect(checkShape({ graph: pair, frame, sidewalks: outer }).counts.W3).toBe(0);
    // With a 歩道 between them, both inner sides are judged and have one.
    const between = [...outer, rect(-110, half, 110, gap - half)];
    expect(checkShape({ graph: pair, frame, sidewalks: between }).counts.W3).toBe(0);
    expect(checkShape({ graph: pair, frame, sidewalks: [walk(-1)] }).counts.W3).toBe(1);
  });

  it("W3: stops following PLATEAU's carriageway at another street's, and does not take its 歩道", () => {
    // A narrow street 2 m past the edge, PLATEAU drawing one 車道部 over both and the strip between,
    // its own 歩道 beyond it (within the reach of an edge followed 6 m).
    const lane: RoadLine = { ...street, width: 4.3 };
    const laneHalf = sidewalkEdge(gameStreetGraph([lane], noXw, frame, null).graph.segments[0]);
    const gap = half + 2 + laneHalf;
    const other: RoadLine = {
      ...lane,
      coords: [...lonLat(-100, gap), ...lonLat(0, gap), ...lonLat(100, gap)],
    };
    const pair = gameStreetGraph([street, other], noXw, frame, null).graph;
    const whole = [rect(-110, -half, 110, gap + laneHalf)].map((r) => ({
      kind: "carriageway" as const,
      ...r,
    }));
    const sidewalks = [walk(-1), rect(-110, gap + laneHalf, 110, gap + laneHalf + 3)];
    expect(gap + laneHalf).toBeLessThan(half + 6 + 3.5);
    // Only the wide street's outer side is judged (the narrow one takes no 歩道 by W3).
    const { judgedKm } = sidewalkCoverage({ graph: pair, frame, sidewalks, roadAreas: whole });
    expect(judgedKm).toBeCloseTo(0.2, 1);
  });

  it("W3: a 歩道 the street lies over (placed off PLATEAU's paving) counts as one", () => {
    // The 歩道 from 0.5 m off the centreline to 1.25 m inside the drawn edge.
    const under = [rect(-110, 0.5, 110, half - 1.25), walk(-1)];
    expect(half - 1.25).toBeGreaterThan(1);
    expect(countsOf(under).W3).toBe(0);
  });

  it("W3: finds the 歩道 past PLATEAU's carriageway where the street is drawn narrower", () => {
    // PLATEAU's 車道部 runs 4 m past the drawn edge on each side, the 歩道 beyond it.
    const wide = [rect(-110, -half - 4, 110, half + 4)].map((r) => ({ kind: "carriageway" as const, ...r }));
    const beyond = [rect(-110, half + 4, 110, half + 7), rect(-110, -half - 7, 110, -half - 4)];
    expect(countsOf(beyond).W3).toBe(2);
    expect(countsOf(beyond, { roadAreas: wide }).W3).toBe(0);
  });

  it("W3: judges a street's sides up to a bend, not taking the street past it as another", () => {
    // Bent 35° at a node of two segments (not a junction): the inner side's look past the edge
    // meets the street past the bend, which is the same street.
    const before: RoadLine = { ...street, coords: [...lonLat(-100, 0), ...lonLat(0, 0)] };
    const after: RoadLine = {
      ...street,
      coords: [...lonLat(0, 0), ...lonLat(100 * Math.cos(0.61), 100 * Math.sin(0.61))],
    };
    const two = gameStreetGraph([before, after], noXw, frame, null).graph;
    const { judgedKm } = sidewalkCoverage({ graph: two, frame, sidewalks: [] });
    expect(two.segments).toHaveLength(2);
    expect(judgedKm).toBeCloseTo(0.4, 1);
  });

  it("W3: does not judge the side facing a road that branches off alongside from the same node", () => {
    // Two branches leave one node and run east 16 m apart (7 m between carriageways): their inner
    // sides face each other with no 歩道 between; the trunk west of the node goes on into both.
    const branch = (north: number): RoadLine => ({
      ...street,
      coords: [...lonLat(0, 0), ...lonLat(20, north), ...lonLat(120, north)],
    });
    const trunk: RoadLine = { ...street, coords: [...lonLat(-100, 0), ...lonLat(0, 0)] };
    const fork = gameStreetGraph([trunk, branch(8), branch(-8)], noXw, frame, null).graph;
    const outer = [
      walk(1, -110, 0),
      walk(-1, -110, 0),
      rect(20, 8 + half, 130, 11 + half),
      rect(20, -11 - half, 130, -8 - half),
    ];
    expect(fork.segments).toHaveLength(3);
    expect(checkShape({ graph: fork, frame, sidewalks: outer }).counts.W3).toBe(0);
  });

  it("W3: does not judge the side facing the street's own continuation where it hooks back alongside", () => {
    // Going on straight past the node, the next street turns back and runs west 12 m north (4.5 m
    // between carriageways): near the node it is the same street, along the rest it lies alongside.
    const first: RoadLine = { ...street, coords: [...lonLat(0, 0), ...lonLat(100, 0)] };
    const hook: RoadLine = {
      ...street,
      coords: [
        ...lonLat(100, 0),
        ...lonLat(115, 0),
        ...lonLat(118, 6),
        ...lonLat(115, 12),
        ...lonLat(10, 12),
      ],
    };
    const pair = gameStreetGraph([first, hook], noXw, frame, null).graph;
    const sides = sidesOf({ graph: pair, frame, sidewalks: [] });
    const north = sides.find((s) => s.seg.line === pair.segments[0].line && s.side === 1);
    expect(pair.segments).toHaveLength(2);
    const judgedM = (north?.samples ?? []).filter((x) => x !== null).length * (north?.step ?? 0);
    expect(judgedM).toBeLessThan(40);
  });

  it("judges a street GSI draws twice over itself as one street, not two facing each other", () => {
    // The twin 1 m north of the street, PLATEAU's 車道部 over both, the 歩道 beyond each edge.
    const twin: RoadLine = { ...street, coords: [...lonLat(-100, 1), ...lonLat(0, 1), ...lonLat(100, 1)] };
    const pair = gameStreetGraph([street, twin], noXw, frame, null).graph;
    const area = [{ kind: "carriageway" as const, ...rect(-110, -half, 110, half + 1) }];
    const sidewalks = [rect(-110, half + 1, 110, half + 4), walk(-1)];
    expect(pair.segments).toHaveLength(2);
    const { judgedKm } = sidewalkCoverage({ graph: pair, frame, sidewalks, roadAreas: area });
    expect(judgedKm).toBeCloseTo(0.8, 1);
  });

  it("W2: judges a 歩道 that starts at the edge whatever the carriageway's width", () => {
    // A surveyed section 7.2 m wide: the edge (3.6 m) falls between the scan's quarter metres from
    // the centreline.
    const section = {
      lanes: 1,
      laneWidth: 3.1,
      shoulderL: 0.5,
      shoulderR: 0.5,
      median: 0,
      basis: "jartic" as const,
    };
    const odd = gameStreetGraph([{ ...street, section }], noXw, frame, null).graph;
    const oddHalf = sidewalkEdge(odd.segments[0]);
    expect(oddHalf).toBeCloseTo(3.6, 5);
    const narrow = [rect(-110, oddHalf, 110, oddHalf + 1), rect(-110, -oddHalf - 3, 110, -oddHalf)];
    const violations = checkShape({ graph: odd, frame, sidewalks: narrow }).violations;
    expect(violations.filter((v) => v.rule === "W2").map((v) => v.value)).toEqual([1]);
  });

  it("measures a 歩道 wider than 12 m (a plaza) from where it starts", () => {
    // Paving from 5 m inside the edge (past the centreline) to 20 m past it: one 歩道 starting at
    // the edge, cut at 12 m from where the scan met it; what lies beyond is not another.
    const plaza = [rect(-110, half - 5, 110, half + 20), walk(-1)];
    const north = sidesOf({ graph, frame, sidewalks: plaza }).find((s) => s.side === 1);
    const inners = (north?.samples ?? []).flatMap((s) => (s ? [s.inner] : []));
    expect(inners.length).toBeGreaterThan(50);
    expect(Math.max(...inners)).toBeCloseTo(half, 1);
  });

  it("W2: finds a stretch narrower than 1.5 m, not a short one", () => {
    const narrow = [walk(1, -110, -20), walk(1, -20, 0, 1), walk(1, 0, 110), walk(-1)];
    expect(valuesOf(narrow, "W2")).toEqual([1]);
    const short = [walk(1, -110, -4), walk(1, -4, 0, 1), walk(1, 0, 110), walk(-1)];
    expect(valuesOf(short, "W2")).toEqual([]);
  });

  it("W4: finds a break in the 歩道 longer than 3 m", () => {
    const broken = [walk(1, -110, -4), walk(1, 4, 110), walk(-1)];
    const [gap] = valuesOf(broken, "W4");
    expect(gap).toBeGreaterThan(7.5);
    expect(gap).toBeLessThan(8.5);
    const driveway = [walk(1, -110, -1), walk(1, 1, 110), walk(-1)];
    expect(valuesOf(driveway, "W4")).toEqual([]);
  });

  it("W4: does not take a side street's mouth for a break, only what is left beside it", () => {
    // A 6 m side street meeting from the north with no node on the street (as JARTIC's lines do).
    const side: RoadLine = {
      coords: [...lonLat(0, half + 0.5), ...lonLat(0, 80)],
      width: 6,
      oneway: 0,
      kind: "local",
    };
    const { graph: withSide } = gameStreetGraph([street, side], noXw, frame, null);
    const main = withSide.segments.find((s) => s.length > 150);
    expect(main).toBeDefined();
    const at = (sidewalks: SidewalkPolygon[]) =>
      checkShape({ graph: withSide, frame, sidewalks })
        .violations.filter((v) => v.rule === "W4" && v.seg === main?.id)
        .map((v) => v.value);
    // Stopping 1.5 m short of the side street's carriageway either side: a corner, not a hole.
    expect(at([walk(1, -110, -4.5), walk(1, 4.5, 110), walk(-1)])).toEqual([]);
    // Stopping 6 m short on one side: that is the hole, not the 13 m across the mouth.
    const [hole] = at([walk(1, -110, -9), walk(1, 4.5, 110), walk(-1)]);
    expect(hole).toBeGreaterThan(5);
    expect(hole).toBeLessThan(7);
  });

  it("W5: finds a 歩道 steeper than 8 %, from the drawn ground", () => {
    expect(valuesOf(both, "W5", { heightAt: (x) => x * 0.1 })).toEqual([10, 10]);
    expect(valuesOf(both, "W5", { heightAt: (x) => x * 0.05 })).toEqual([]);
  });

  it("K1: finds a kerb lower than 15 cm or higher than 25 cm", () => {
    expect(valuesOf(both, "K1", { kerbAt: () => 0.12 })).toEqual([0.12, 0.12]);
    expect(valuesOf(both, "K1", { kerbAt: () => 0.3 })).toEqual([0.3, 0.3]);
    expect(valuesOf(both, "K1", { kerbAt: () => 0.2 })).toEqual([]);
  });

  it("K2: finds a 横断歩道 end that steps up more than 2 cm", () => {
    const at = graph.sample(seg, 100).pos;
    const applied = { crossings: [{ seg, s: 100, pos: at }] } as unknown as AppliedRegulations;
    // The drawn kerb (15 cm) at both ends; the crossing's stretch is not judged by K1 or W4.
    expect(valuesOf(both, "K2", { applied })).toEqual([0.15, 0.15]);
    expect(countsOf(both, { applied }).W4).toBe(0);
    // Cut down to 2 cm within 3 m of the crossing.
    const kerbAt = (x: number, z: number) => (Math.hypot(x - at.x, z - at.z) < half + 3 ? 0.02 : 0.15);
    expect(valuesOf(both, "K2", { applied, kerbAt })).toEqual([]);
  });

  it("K2: judges a 横断歩道 end beside a street crossing at a junction", () => {
    // A north–south street crosses at e 0, PLATEAU drawing the junction's box as one 車道交差部; the
    // crosswalk on the east arm lies on the crossing street's carriageway's edge. Following the
    // edge stops there: the end is judged, not taken as facing another road.
    const cross: RoadLine = { ...street, coords: [...lonLat(0, -100), ...lonLat(0, 0), ...lonLat(0, 100)] };
    const junction = gameStreetGraph([street, cross], noXw, frame, null).graph;
    // The street's east arm runs from the junction (x 0) to x 100; the crosswalk 3 m along it, inside
    // the crossing street's half width (3.75 m).
    const east = junction.segments.find((g) => g.pts[0].x > -0.1 && g.pts.at(-1)!.x > 50);
    expect(east).toBeDefined();
    const s = 3;
    const pos = junction.sample(east!, s).pos;
    const applied = { crossings: [{ seg: east, s, pos }] } as unknown as AppliedRegulations;
    const box = [{ kind: "junction" as const, ...rect(-12, -12, 12, 12) }];
    // PLATEAU's 車道交差部 runs 2 m past the drawn edge at the corners, the 歩道 beyond it.
    const corners = [rect(2, half + 2, 110, half + 5), rect(2, -half - 5, 110, -half - 2)];
    const k2 = checkShape({ graph: junction, frame, sidewalks: corners, applied, roadAreas: box }).violations;
    expect(k2.filter((v) => v.rule === "K2")).toHaveLength(2);
  });
});
