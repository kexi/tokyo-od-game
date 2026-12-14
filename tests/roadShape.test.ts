import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { gameStreetGraph } from "../scripts/gameStreets";
import { LocalFrame } from "../src/geo/frame";
import { smoothCentreline, turnDeg } from "../src/world/centreline";
import { type RoadAreaPolygon, uniquePolygons } from "../src/world/pavements";
import { carriagewayWidth, lanesInCarriageway } from "../src/world/laneChange";
import { lateralAt, ribbonRows, stepAlong } from "../src/world/ribbon";
import { MARKING, markedLength, planMarkings } from "../src/world/roadMarkings";
import { leftOf, type RoadLine } from "../src/world/roads";
import {
  checkShape,
  SHAPE_RULES,
  type ShapeRuleId,
  streetProfile,
  type SidewalkPolygon,
} from "../src/world/shapeRules/rules";
import { planSidewalks } from "../src/world/sidewalkPlan";
import { crosswalkCutDowns, KerbCutDowns } from "../src/world/kerbCutDowns";
import { PolygonIndex } from "../src/world/polygonIndex";
import { placeFrame, roadsOf, tileData } from "./roadFixtures";

const FIXTURES = join(import.meta.dirname, "fixtures", "road-shape");
const noXw = { lines: [], ends: [] };

/**
 * The street shape rules (src/world/shapeRules/rules.ts, knowledge/road-shape-rules.md) on a frozen
 * place: the streets made from the 丸の内 regulation tile's own lines as tests/roadFixtures.ts makes
 * them (GSI tiles are served for real-time use and not committed), with that tile's regulations,
 * and PLATEAU's 歩道部 of the 2 × 2 z16 tiles 58210–58211 × 25806–25807 inside it
 * (tests/fixtures/road-shape/sidewalks.json, scripts/makeRoadShapeFixture.ts). budget.json holds the
 * most violations each rule may have there, as measured when the rules came in (2026-12-10; on
 * origin/main before the smoothing: S1 241, S2 62, S3 0, S4 53):
 * - S2 0: the asphalt's inner edge is kept from folding (ribbon.ts).
 * - S1 17, not 0: these lines are JARTIC's, whose points are rounded to 1e-5° (about 1 m) and zigzag
 *   by that step where they bend; a curve drawn through every point cannot be smooth there. On GSI's
 *   own lines (丸の内〜銀座, 25 tiles) the same rule went 808 → 3.
 * - S3 0: none of the fixture's lines goes on as another of a much different width.
 * - S4 56, S5 44: the streets are fitted to PLATEAU's carriageway (plateauRoads.ts) as in the game.
 *   Before the fit 53 and 42; the overlap's area fell (S4 11,627 → 10,613 m², S5 10,649 → 10,189),
 *   but three segments' lanes moved onto a sidewalk edge by more than 1 m²: the fixture's widths are
 *   assigned by index (roadFixtures.ts), so its sections do not match PLATEAU's carriageway. On the
 *   real 25 tiles the fit took S4 993 → 930 (area −31 %) and S5 1,009 → 906.
 * - L1 2, L2 0, L3 0 (2026-12-12): two streets fitted to PLATEAU keep 3.25 / 4.5 m of asphalt outside
 *   their lines on a side. L2 was 4 before the lanes were counted in PLATEAU's carriageway with a
 *   停車帯 a direction (laneChange.ts lanesInCarriageway). The fixture's widths are assigned by index,
 *   so these say little of the city: on the real 25 tiles see knowledge/road-shape-rules.md.
 * - L4 0 (2026-12-12): every narrow street with PLATEAU's band outside draws its 車道外側線
 *   (roadMarkings.ts hasRoadsideBands); before, these streets drew no line.
 * - L5 0: the fixture has no ground heights (no DEM in the repository), so L5 finds nothing here;
 *   its own test below and the 25 tiles judge it.
 * - W2–W5, K1, K2 (2026-12-13, sidewalkRules.ts), on the 歩道 the game draws: PLATEAU's and the
 *   sidewalk plan's where PLATEAU draws none (sidewalkPlan.ts, 90 km of 2–3.5 m 歩道 here). W2 0;
 *   W3 34 (139 on PLATEAU's alone: the plan gives a 5.5 m street not on PLATEAU's carriageway its
 *   歩道; the 34 are sides where another street, a fold of the street, LOD2's road areas or
 *   PLATEAU's own lie in the way); W4 34 (10 on PLATEAU's alone: the plan's 歩道 stops where another
 *   carriageway is beside it; 45 before a side street's mouth stopped counting as a break and the
 *   plan stopped cutting its 歩道 for a side street ending just past it, 2026-12-14); W5 0 (no heights); K1 0 (every 歩道 is drawn KERB high, lower only in
 *   a cut-down, which K1 does not judge); S4 57 with the plan (56 without): one 5 m² piece at a bend
 *   of a 4.9 km line.
 * - K2 1 (2026-12-13, kerbCutDowns.ts): each 横断歩道 lowers the paving to a 2 cm step out to 3 m
 *   past where its 歩道 begins (175 before: every end stepped up 15 cm). With the flat at the
 *   street's 歩道 edge alone it was 45: GSI's line lies metres off PLATEAU's paving here. The one
 *   left reads a 歩道 9.5 m out where paving begins 5.5 m out (a crossing street's corner).
 * Lower a budget when a change brings a count down; never raise one to pass.
 */
describe("street shape rules on 丸の内 (frozen fixture)", () => {
  it("stays within each rule's budget", () => {
    const tile = "14552-6451";
    const frame = placeFrame(tile);
    // Once each, as the game lays them: the fixture keeps each ward's copy of a road (pavements.ts).
    const sidewalks = uniquePolygons(
      (JSON.parse(readFileSync(join(FIXTURES, "sidewalks.json"), "utf8")) as { sidewalks: SidewalkPolygon[] })
        .sidewalks,
    );
    const roads = uniquePolygons(
      (JSON.parse(readFileSync(join(FIXTURES, "roads.json"), "utf8")) as { roads: RoadAreaPolygon[] }).roads,
    );
    // Fitted to PLATEAU's carriageway as the game fits them (plateauRoads.ts).
    const { graph, applied } = gameStreetGraph(roadsOf(tileData(tile)), noXw, frame, tileData(tile), roads);
    const budget = JSON.parse(readFileSync(join(FIXTURES, "budget.json"), "utf8")) as Record<
      ShapeRuleId,
      number
    >;
    // The place is really there: a budget passes trivially on an empty graph or no sidewalks.
    expect(graph.segments.length).toBeGreaterThan(300);
    expect(sidewalks.length).toBeGreaterThan(300);
    expect(roads.length).toBeGreaterThan(250);
    expect(graph.segments.filter((seg) => seg.plateau).length).toBeGreaterThan(10);
    // The 歩道 the game draws: PLATEAU's and the plan's where PLATEAU draws none (sidewalkPlan.ts).
    const plan = planSidewalks({ graph, frame, paving: sidewalks, roadAreas: roads });
    const drawn = [...sidewalks, ...plan.polygons];
    // The kerb as the paving draws it: down to 2 cm at each 横断歩道 (kerbCutDowns.ts).
    const onDrawn = new PolygonIndex(
      drawn.map((d) => ({ kind: "sidewalk" as const, rings: d.rings })),
      frame,
    );
    const cutDowns = new KerbCutDowns(
      crosswalkCutDowns(graph, applied?.crossings ?? [], (x, z) => onDrawn.has(x, z)),
    );
    const { counts } = checkShape({ graph, frame, sidewalks: drawn, roadAreas: roads, applied, cutDowns });
    expect(counts.S4).toBeGreaterThan(0);
    for (const rule of SHAPE_RULES)
      expect(counts[rule.id], `${rule.id} ${rule.title}`).toBeLessThanOrEqual(budget[rule.id]);
    // Builds and checks the whole 丸の内 tile: 3–6 s alone, past the 5 s default with other files.
  }, 30_000);
});

// A frame at 丸の内 and lines given in metres east / north of it.
const frame = new LocalFrame(35.68, 139.765, 40);
const M_PER_LAT = 110_950;
const M_PER_LON = 111_320 * Math.cos((35.68 * Math.PI) / 180);
const lonLat = (east: number, north: number) => [139.765 + east / M_PER_LON, 35.68 + north / M_PER_LAT];
const lineOf = (pts: Array<[number, number]>, extra: Partial<RoadLine> = {}): RoadLine => ({
  coords: pts.flatMap(([e, n]) => lonLat(e, n)),
  width: 9,
  oneway: 0,
  kind: "local",
  ...extra,
});
const square = (e0: number, n0: number, e1: number, n1: number): SidewalkPolygon => ({
  rings: [[...lonLat(e0, n0), ...lonLat(e1, n0), ...lonLat(e1, n1), ...lonLat(e0, n1)]],
});
const countsOf = (lines: RoadLine[], sidewalks: SidewalkPolygon[] = []) =>
  checkShape({ graph: gameStreetGraph(lines, noXw, frame, null).graph, frame, sidewalks }).counts;

/** A digitised curve: 8 points on a 40 m radius, 20° apart. */
const curve: Array<[number, number]> = Array.from({ length: 8 }, (_, i) => {
  const a = (i * 20 * Math.PI) / 180;
  return [40 * Math.sin(a), 40 - 40 * Math.cos(a)];
});

const roadArea = (
  kind: RoadAreaPolygon["kind"],
  e0: number,
  n0: number,
  e1: number,
  n1: number,
): RoadAreaPolygon => ({
  kind,
  rings: square(e0, n0, e1, n1).rings,
});

/** A moat 30 m wide across x = 0, and a 6 m wet strip at x 40…46 (S6's decks). */
const moat = (x: number) => Math.abs(x) < 15;
const strip = (x: number) => x > 40 && x < 46;
/** A 0.3 m dip 10 m long, centred on x = 0. */
const junctionDip = (x: number) => (Math.abs(x) < 5 ? -0.3 : 0);

/** A 22 m road running north–south at x = e, with a point where a street along x crosses it. */
const crossRoad = (e: number) =>
  lineOf(
    [
      [e, -60],
      [e, 0],
      [e, 60],
    ],
    { width: 22 },
  );
/** A white lane line of a marking plan from `from` to `to` along the street. */
const laneLine = (from: number, to: number) => ({
  kind: "lane" as const,
  offset: 0,
  from,
  to,
  colour: "white" as const,
  width: 0.15,
  dash: null,
});

/** L3's count on a 9 m street crossing two 22 m roads `gap` m apart (the street's middle piece is judged). */
const l3Between = (gap: number) => {
  const street = lineOf([
    [-60, 0],
    [0, 0],
    [gap, 0],
    [gap + 60, 0],
  ]);
  const { graph } = gameStreetGraph([street, crossRoad(0), crossRoad(gap)], noXw, frame, null);
  return checkShape({ graph, frame, sidewalks: [] }).counts.L3;
};

/** A 22 m GSI street 100 m long over a PLATEAU carriageway `across` m wide, fitted to it. */
const graphOn = (across: number) => {
  const street = lineOf(
    [
      [-50, 0],
      [50, 0],
    ],
    { width: 22 },
  );
  const areas = [roadArea("carriageway", -60, -across / 2, 60, across / 2)];
  const { graph } = gameStreetGraph([street], noXw, frame, null, areas);
  return { graph, areas };
};

describe("each rule finds what it is for", () => {
  it("S1: a 20° kink at every point of a curve drawn as given (not GSI's), none once smoothed", () => {
    expect(countsOf([lineOf(curve, { source: "osm" })]).S1).toBe(6);
    expect(countsOf([lineOf(curve)]).S1).toBe(0);
  });

  it("S1: a real corner (90°) is not a kink", () => {
    expect(
      countsOf([
        lineOf(
          [
            [0, 0],
            [40, 0],
            [40, 40],
          ],
          { source: "osm" },
        ),
      ]).S1,
    ).toBe(0);
  });

  it("S2: a 22 m street round a 10 m curve would fold its inner edge; the ribbon draws that side in", () => {
    const tight = curve.map(([e, n]) => [e / 4, n / 4] as [number, number]); // 10 m radius
    const { graph } = gameStreetGraph([lineOf(tight, { width: 22 })], noXw, frame, null);
    const seg = graph.segments[0];
    // How far an edge runs back between sections, as S2 measures it (the curve turns left: the
    // inner edge is the left one, 11 m out).
    const worstBack = (reach: { left: number; right: number }) => {
      const rows = ribbonRows(graph, seg, 0, seg.length, reach);
      let worst = 0;
      for (const side of [11, -11]) {
        const edge = (r: (typeof rows)[number]) => r.pos.clone().add(leftOf(r.dir, lateralAt(r, side)));
        for (let i = 0; i + 1 < rows.length; i++) {
          const d = stepAlong(rows[i], rows[i + 1]);
          if (d)
            worst = Math.max(
              worst,
              -edge(rows[i + 1])
                .sub(edge(rows[i]))
                .setY(0)
                .dot(d),
            );
        }
      }
      return worst;
    };
    // S2 reads the rows the surface draws; with no reach given they are not drawn in, and fold.
    expect(worstBack({ left: 0, right: 0 })).toBeGreaterThan(0.05);
    expect(worstBack({ left: 11, right: 11 })).toBeLessThan(0.01);
    expect(countsOf([lineOf(tight, { width: 22 })]).S2).toBe(0);
  });

  it("S3: a street that goes on 4.3 m wide from 16 m is a width step; 9 m to 9 m is not", () => {
    const west = lineOf(
      [
        [-60, 0],
        [0, 0],
      ],
      { width: 16 },
    );
    const east = (width: number) =>
      lineOf(
        [
          [0, 0],
          [60, 0],
        ],
        { width },
      );
    expect(countsOf([west, east(4.3)]).S3).toBe(1);
    const west9 = lineOf([
      [-60, 0],
      [0, 0],
    ]);
    expect(countsOf([west9, east(9)]).S3).toBe(0);
  });

  it("S4: a sidewalk over the lanes counts, one beside them does not", () => {
    const street = lineOf([
      [-50, 0],
      [50, 0],
    ]);
    expect(countsOf([street], [square(-5, -1, 5, 1)]).S4).toBe(1);
    expect(countsOf([street], [square(-5, 6, 5, 8)]).S4).toBe(0);
  });

  it("S5: lanes reaching off the PLATEAU carriageway that covers the street count; lanes on it do not", () => {
    const street = lineOf([
      [-50, 0],
      [50, 0],
    ]);
    const graph = gameStreetGraph([street], noXw, frame, null).graph;
    const countsWith = (areas: RoadAreaPolygon[]) =>
      checkShape({ graph, frame, sidewalks: [], roadAreas: areas }).counts;
    // The lanes are carriagewayWidth wide, centred on the centreline.
    const half = carriagewayWidth(graph.segments[0]) / 2;
    expect(countsWith([roadArea("carriageway", -60, -half - 0.5, 60, half + 0.5)]).S5).toBe(0);
    // PLATEAU's carriageway 2 m north of the centreline: its south lane is off it.
    expect(countsWith([roadArea("carriageway", -60, -half + 2, 60, half + 2)]).S5).toBe(1);
    // No PLATEAU here: nothing to judge.
    expect(countsWith([]).S5).toBe(0);
  });

  it("S6: a 0.5 m dip along a street counts, a steady 3 % slope does not", () => {
    const street = lineOf([
      [-100, 0],
      [100, 0],
    ]);
    const graph = gameStreetGraph([street], noXw, frame, null).graph;
    const run = (heightAt: (x: number, z: number) => number) =>
      checkShape({ graph, frame, sidewalks: [], heightAt }).counts.S6;
    expect(run((x) => 0.03 * x)).toBe(0);
    expect(run((x) => (Math.abs(x) < 6 ? -0.5 : 0))).toBe(1);
    // No ground given: nothing to judge.
    expect(checkShape({ graph, frame, sidewalks: [] }).counts.S6).toBe(0);
  });

  it("S6: a sag of R 500 (allowed at 40 km/h, 道路構造令 22 条) is no wave; the same bend on R 100 is", () => {
    // A 9 m street with no posted limit is judged at 40 km/h: vertical curves of R 450 or more.
    const graph = gameStreetGraph(
      [
        lineOf([
          [-100, 0],
          [100, 0],
        ]),
      ],
      noXw,
      frame,
      null,
    ).graph;
    const run = (heightAt: (x: number, z: number) => number) =>
      checkShape({ graph, frame, sidewalks: [], heightAt }).counts.S6;
    // Off a straight line over 28 m by about 13 cm, which the straight-line S6 (before 2026-12-10) counted.
    expect(run((x) => (x * x) / (2 * 500))).toBe(0);
    expect(run((x) => (Math.abs(x) < 20 ? (x * x) / (2 * 100) : (20 * Math.abs(x) - 200) / 100))).toBe(1);
  });

  it("S6: the ground under a deck over water is not judged; a bank road brushing the water is", () => {
    const graph = gameStreetGraph(
      [
        lineOf([
          [-100, 0],
          [100, 0],
        ]),
      ],
      noXw,
      frame,
      null,
    ).graph;
    const run = (ground: (x: number) => number, isOverWater?: (x: number) => boolean) =>
      checkShape({ graph, frame, sidewalks: [], heightAt: (x) => ground(x), isOverWater }).counts.S6;
    // A moat 30 m wide (x −15…15) whose ground is 3 m down: a crossing (≥ 15 m), decked from bank to bank.
    const underMoat = (x: number) => (moat(x) ? -3 : 0);
    expect(run(underMoat)).toBe(1);
    expect(run(underMoat, moat)).toBe(0);
    // A 6 m wet strip inside the segment (x 40…46) 0.5 m down: a bank road brushing the polygon, on the ground.
    expect(run((x) => (strip(x) ? -0.5 : 0), strip)).toBe(1);
  });

  it("S6: a dip at a junction is seen whole from both streets, as on one street", () => {
    const whole = gameStreetGraph(
      [
        lineOf([
          [-100, 0],
          [100, 0],
        ]),
      ],
      noXw,
      frame,
      null,
    ).graph;
    const split = gameStreetGraph(
      [
        lineOf([
          [-100, 0],
          [0, 0],
        ]),
        lineOf([
          [0, 0],
          [100, 0],
        ]),
        lineOf([
          [0, 0],
          [0, 100],
        ]),
      ],
      noXw,
      frame,
      null,
    ).graph;
    const worstOf = (graph: typeof whole, ids: number[]) =>
      Math.max(...ids.map((id) => streetProfile(graph, graph.segments[id], junctionDip)?.worst ?? 0));
    const along = (graph: typeof whole) =>
      graph.segments.filter((seg) => Math.abs(seg.pts[0].z - seg.pts.at(-1)!.z) < 1).map((seg) => seg.id);
    expect(along(split).length).toBe(2);
    expect(worstOf(split, along(split))).toBeCloseTo(worstOf(whole, along(whole)), 2);
  });

  it("L1/L2: PLATEAU's 16 m two-way carriageway holds one lane a way and a 停車帯, 4.75 m bare a side; 22 m is drawn with two lanes a way", () => {
    const countsOn = ({ graph, areas }: ReturnType<typeof graphOn>) =>
      checkShape({ graph, frame, sidewalks: [], roadAreas: areas }).counts;
    // (16 − 2 × 0.5) / 2 = 7.5 m a way, less a 2.5 m 停車帯: one 3 m lane. One 3.25 m lane a way
    // lines 6.5 m: (16 − 6.5) / 2 = 4.75 m > 3 m bare.
    const narrow = graphOn(16);
    expect(narrow.graph.segments[0].plateau?.width).toBeCloseTo(16, 0);
    expect(narrow.graph.segments[0].lanes).toBe(1);
    expect(countsOn(narrow)).toMatchObject({ L1: 1, L2: 0 });
    // 22 m: (10.5 − 2.5) / 3 = 2 lanes a way, counted from PLATEAU (no JARTIC or OSM here).
    const wide = graphOn(22);
    expect(wide.graph.segments[0].plateau?.width).toBeCloseTo(22, 0);
    expect(wide.graph.segments[0].lanes).toBe(2);
    expect(wide.graph.segments[0].section?.basis).toBe("plateau");
    expect(countsOn(wide).L2).toBe(0);
    // A count lower than the width holds (as JARTIC or OSM may give) is a lane short.
    wide.graph.segments[0].lanes = 1;
    expect(countsOn(wide).L2).toBe(1);
  });

  it("lanesInCarriageway leaves a 停車帯 a direction: one-way 7 m holds 1 lane, 9.5 m 2; two-way 16 m 1, 22 m 2", () => {
    expect(lanesInCarriageway(7, 0, 1)).toBe(1);
    expect(lanesInCarriageway(9, 0, 1)).toBe(1);
    expect(lanesInCarriageway(9.5, 0, 1)).toBe(2);
    expect(lanesInCarriageway(16, 0, 2)).toBe(1);
    expect(lanesInCarriageway(22, 0, 2)).toBe(2);
    expect(lanesInCarriageway(4, 0, 2)).toBe(1);
  });

  it("L3: a 9 m street between two 22 m roads 40 m apart carries no line; 100 m apart it does", () => {
    // planMarkings stops each line 22 / 2 + 1.5 + 6 = 18.5 m short of a junction: 40 − 37 m is too
    // short for lines at all; 100 m keeps 63 m of them.
    expect(l3Between(40)).toBe(1);
    expect(l3Between(100)).toBe(0);
  });

  it("L4: a 4.3 m street on PLATEAU's 7 m carriageway gets its 車道外側線 at the carriageway's edges", () => {
    const banded = narrowStreetOn(4.3, 7);
    expect(banded.l4).toBe(0);
    expect(banded.edges).toHaveLength(2);
    expect(banded.edges[1]).toBeCloseTo(4.3 / 2 - MARKING.lineWidth / 2, 6);
    expect(banded.edges[0]).toBeCloseTo(-banded.edges[1], 6);
    // PLATEAU's carriageway only 0.25 m past each edge: no band to part off, so no line.
    expect(narrowStreetOn(4.3, 4.8).edges).toEqual([]);
  });

  it("L4: on LOD1's whole road only, a 4.3 m street gets its lines where the band is a 路側帯, not a 歩道", () => {
    // Band each side: (5.3 − 4.3) / 2 = 0.5 m, too narrow; (6.3 − 4.3) / 2 = 1 m, a 路側帯; (8.3 − 4.3)
    // / 2 = 2 m, a 歩道 (sidewalkPlan.ts plans one, and the kerb parts it off).
    expect(narrowStreetOn(4.3, 5.3, "road").edges).toEqual([]);
    const banded = narrowStreetOn(4.3, 6.3, "road");
    expect(banded.edges).toHaveLength(2);
    // At the carriageway's edges (its lanes' width here), inside the GSI 4.3 m.
    expect(banded.edges[0]).toBeCloseTo(-banded.edges[1], 6);
    expect(banded.edges[1]).toBeGreaterThan(1.9);
    expect(banded.edges[1]).toBeLessThanOrEqual(4.3 / 2 - MARKING.lineWidth / 2 + 1e-9);
    expect(banded.l4).toBe(0);
    expect(narrowStreetOn(4.3, 8.3, "road").edges).toEqual([]);
  });

  it("L5: a line drawn straight between its rows sinks under ground that bends between them", () => {
    const street = lineOf(
      [
        [-50, 0],
        [50, 0],
      ],
      { width: 12 },
    );
    const { graph } = gameStreetGraph([street], noXw, frame, null);
    const l5On = (heightAt: (x: number, z: number) => number) =>
      checkShape({ graph, frame, sidewalks: [], heightAt }).counts.L5;
    expect(l5On(() => 0)).toBe(0);
    // A plane, however steep, is followed exactly by the straight pieces.
    expect(l5On((x) => 0.1 * x)).toBe(0);
    // Ridges every 3.7 m, 10 % each side: the chords between rows pass under them.
    expect(l5On(ridges)).toBe(1);
    // With a vertex on each crease (the ridges are the grid's whole i), the line follows them.
    expect(checkShape({ graph, frame, sidewalks: [], heightAt: ridges, gridOf: ridgeGrid }).counts.L5).toBe(
      0,
    );
    // Troughs where the crests were: the line keeps to the street's asphalt, straight between its
    // rows, rather than following the ground under it.
    expect(checkShape({ graph, frame, sidewalks: [], heightAt: troughs, gridOf: ridgeGrid }).counts.L5).toBe(
      0,
    );
  });

  it("L3 measures the lines once where they overlap, less every gap once", () => {
    const plan = { lines: [laneLine(10, 90), laneLine(10, 90), laneLine(50, 95)], bars: [] };
    expect(
      markedLength(plan, [
        [20, 30],
        [25, 40],
        [100, 120],
      ]),
    ).toBeCloseTo(85 - 20, 6);
  });

  it("S4: a sidewalk with a hole over the lanes (a square round an island of road) does not count the hole", () => {
    const street = lineOf([
      [-50, 0],
      [50, 0],
    ]);
    const ringed: SidewalkPolygon = {
      rings: [square(-20, -20, 20, 20).rings[0], square(-30, -6, 30, 6).rings[0]],
    };
    expect(countsOf([street], [ringed]).S4).toBe(0);
    expect(countsOf([street], [square(-20, -20, 20, 20)]).S4).toBe(1);
  });
});

/** The turn at each inner point of a polyline (degrees). */
const turnsOf = (pts: Vector3[]) =>
  pts.slice(1, -1).map((p, i) => {
    const a = new Vector3().subVectors(p, pts[i]).normalize();
    const c = new Vector3().subVectors(pts[i + 2], p).normalize();
    return turnDeg(a, c);
  });

/** A point given east / north in metres, in the frame's axes (north is −z). */
const v = ([e, n]: [number, number]) => new Vector3(e, 0, -n);

describe("smoothCentreline", () => {
  it("passes through every given point and keeps both ends", () => {
    const given = curve.map(v);
    const out = smoothCentreline(given);
    for (const p of given) expect(out.some((q) => q.distanceTo(p) < 1e-9)).toBe(true);
    expect(out[0].equals(given[0])).toBe(true);
    expect(out.at(-1)!.equals(given.at(-1)!)).toBe(true);
  });

  it("turns a curve of 20° points into pieces of a few degrees", () => {
    expect(Math.max(...turnsOf(curve.map(v)))).toBeCloseTo(20, 5);
    expect(Math.max(...turnsOf(smoothCentreline(curve.map(v))))).toBeLessThan(8);
  });

  it("keeps a real corner sharp", () => {
    const out = smoothCentreline(
      (
        [
          [0, 0],
          [40, 0],
          [40, 40],
        ] as Array<[number, number]>
      ).map(v),
    );
    expect(out).toHaveLength(3);
  });
});

/**
 * A 100 m one-way street of GSI 幅員 `gsi` on PLATEAU's `plateau` m carriageway (LOD2), or LOD1's
 * whole road with `kind` "road": its L4 count and edge lines.
 */
function narrowStreetOn(
  gsi: number,
  plateau: number,
  kind: "carriageway" | "road" = "carriageway",
): { l4: number; edges: number[] } {
  const street = lineOf(
    [
      [-50, 0],
      [50, 0],
    ],
    { width: gsi, oneway: 1 },
  );
  const areas = [roadArea(kind, -60, -plateau / 2, 60, plateau / 2)];
  const { graph } = gameStreetGraph([street], noXw, frame, null, areas);
  const { counts } = checkShape({ graph, frame, sidewalks: [], roadAreas: areas });
  const edges = planMarkings(graph, graph.segments[0], null).lines.filter((l) => l.kind === "edge");
  return { l4: counts.L4, edges: edges.map((l) => l.offset).toSorted((a, b) => a - b) };
}

/** Ground with a ridge every 3.7 m along x, 10 % each side. */
function ridges(x: number): number {
  return -0.1 * Math.abs((((x % 3.7) + 3.7) % 3.7) - 1.85);
}

/** A grid whose whole i are the ridges' crests, and no whole j near the street. */
function ridgeGrid(x: number, z: number): { i: number; j: number } {
  return { i: (x - 1.85) / 3.7, j: 0.5 + z / 1000 };
}

/** The ridges turned over: a trough every 3.7 m. */
function troughs(x: number): number {
  return -ridges(x);
}
