import { describe, expect, it } from "vitest";
import { gameStreetGraph } from "../scripts/gameStreets";
import { LocalFrame } from "../src/geo/frame";
import type { AppliedRegulations } from "../src/world/regulations";
import type { RoadLine } from "../src/world/roads";
import { checkShape, type ShapeInput, type SidewalkPolygon } from "../src/world/shapeRules/rules";
import { sidewalkCoverage, sidewalkEdge } from "../src/world/shapeRules/sidewalkRules";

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
});
