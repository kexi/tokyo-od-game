import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gameStreetGraph, emptyRegulations } from "../scripts/gameStreets";
import { LocalFrame } from "../src/geo/frame";
import { carriagewayWidth } from "../src/world/laneChange";
import type { RoadAreaPolygon } from "../src/world/pavements";
import type { RoadLine, Segment } from "../src/world/roads";
import { placeFrame, roadsOf, tileData } from "./roadFixtures";

// A frame at 丸の内 and lines given in metres east / north of it.
const frame = new LocalFrame(35.68, 139.765, 40);
const M_PER_LAT = 110_950;
const M_PER_LON = 111_320 * Math.cos((35.68 * Math.PI) / 180);
const lonLat = (east: number, north: number) => [139.765 + east / M_PER_LON, 35.68 + north / M_PER_LAT];
const street = (pts: Array<[number, number]>, width = 16): RoadLine => ({
  coords: pts.flatMap(([e, n]) => lonLat(e, n)),
  width,
  oneway: 0,
  kind: "local",
});
const area = (
  kind: RoadAreaPolygon["kind"],
  e0: number,
  n0: number,
  e1: number,
  n1: number,
): RoadAreaPolygon => ({
  kind,
  rings: [[...lonLat(e0, n0), ...lonLat(e1, n0), ...lonLat(e1, n1), ...lonLat(e0, n1)]],
});
const noXw = { lines: [], ends: [] };
/** North of the frame's origin (m) of a local point (the frame's z points south). */
const northOf = (z: number) => -z;

describe("fitting the streets to PLATEAU's carriageway (plateauRoads.ts)", () => {
  it("moves a street onto its carriageway's middle and takes its width (never past the 幅員)", () => {
    // 200 m east–west, 16 m 幅員; PLATEAU's carriageway 12 m wide, its middle 2 m north.
    const { graph } = gameStreetGraph(
      [
        street([
          [-100, 0],
          [100, 0],
        ]),
      ],
      noXw,
      frame,
      null,
      [area("carriageway", -110, -4, 110, 8)],
    );
    const [seg] = graph.segments;
    expect(seg.plateau?.width).toBeCloseTo(12, 0);
    // Both ends are dead ends, so the whole street moves (left of west → east is north).
    expect(seg.plateau?.shift).toBeCloseTo(2, 0);
    expect(northOf(graph.sample(seg, seg.length / 2).pos.z)).toBeCloseTo(2, 0);
    expect(carriagewayWidth(seg)).toBeCloseTo(12, 0);
  });

  it("stops halfway to another street running alongside: a divided road's two lines do not each take both carriageways", () => {
    // Two lines 14 m apart, each down a 10 m carriageway (n 1–11 and −11–−1) with a 島 between them.
    const { graph } = gameStreetGraph(
      [
        street(
          [
            [-100, 7],
            [100, 7],
          ],
          9,
        ),
        street(
          [
            [100, -7],
            [-100, -7],
          ],
          9,
        ),
      ],
      noXw,
      frame,
      null,
      [
        area("carriageway", -110, 1, 110, 11),
        area("island", -110, -1, 110, 1),
        area("carriageway", -110, -11, 110, -1),
      ],
    );
    // Each takes its own carriageway (10 m, its middle 1 m towards the 島), not both and the 島 (22 m).
    for (const seg of graph.segments) {
      expect(seg.plateau?.width).toBeCloseTo(10, 0);
      expect(Math.abs(seg.plateau?.shift ?? 0)).toBeCloseTo(1, 0);
    }
  });

  it("keeps a JARTIC lane count where PLATEAU's carriageway measures narrower, the lanes narrowed instead", () => {
    const line = street(
      [
        [-100, 0],
        [100, 0],
      ],
      22,
    );
    const regs = emptyRegulations();
    regs.lanes.push([2, ...line.coords]);
    const plain = gameStreetGraph([line], noXw, frame, regs).graph.segments[0];
    const fitted = gameStreetGraph([line], noXw, frame, regs, [area("carriageway", -110, -6, 110, 6)]).graph
      .segments[0];
    expect(fitted.lanes).toBe(plain.lanes);
    expect(carriagewayWidth(fitted)).toBeLessThanOrEqual(carriagewayWidth(plain));
    expect(carriagewayWidth(fitted)).toBeGreaterThanOrEqual(12 - 0.5);
  });

  it("keeps every street meeting at a junction meeting there when the junction moves", () => {
    // A crossroads at the origin; PLATEAU's carriageway puts the east–west street 2 m north and the
    // north–south one where it is, so the junction moves north: along the north–south street only,
    // whose ends must go with it all the same (review: they stayed behind, 4 m off at worst).
    const ew = [
      street([
        [-120, 0],
        [0, 0],
      ]),
      street([
        [0, 0],
        [120, 0],
      ]),
    ];
    const ns = [
      street([
        [0, -120],
        [0, 0],
      ]),
      street([
        [0, 0],
        [0, 120],
      ]),
    ];
    const { graph } = gameStreetGraph([...ew, ...ns], noXw, frame, null, [
      area("carriageway", -130, -4, -8, 8),
      area("carriageway", 8, -4, 130, 8),
      area("carriageway", -6, -130, 6, -8),
      area("carriageway", -6, 8, 6, 130),
      area("junction", -8, -8, 8, 8),
    ]);
    expect(graph.segments.some((seg) => Math.abs(seg.plateau?.shift ?? 0) > 1)).toBe(true);
    for (const [node, ids] of graph.nodes) {
      const ends = [...new Set(ids)].flatMap((id) => {
        const seg = graph.segments[id];
        return [seg.from === node ? seg.pts[0] : null, seg.to === node ? seg.pts.at(-1)! : null].filter(
          (p): p is NonNullable<typeof p> => p !== null,
        );
      });
      for (const p of ends) for (const q of ends) expect(p.distanceTo(q)).toBeLessThan(0.02);
    }
  });

  it("matches the regulations on the streets' GSI points: every segment's rules are as without the fit", () => {
    // The 丸の内 fixture (tests/roadShape.test.ts): its streets, regulations and PLATEAU road areas.
    const tile = "14552-6451";
    const place = placeFrame(tile);
    const { roads } = JSON.parse(
      readFileSync(join(import.meta.dirname, "fixtures", "road-shape", "roads.json"), "utf8"),
    ) as { roads: RoadAreaPolygon[] };
    const plain = gameStreetGraph(roadsOf(tileData(tile)), noXw, place, tileData(tile)).graph;
    const fitted = gameStreetGraph(roadsOf(tileData(tile)), noXw, place, tileData(tile), roads).graph;
    const rulesOf = (seg: Segment) =>
      JSON.stringify([
        seg.onewayRule,
        seg.limit,
        seg.limitKind,
        seg.rules,
        seg.closures,
        seg.lanes,
        seg.noOvertake,
      ]);
    expect(fitted.segments.filter((seg) => Math.abs(seg.plateau?.shift ?? 0) > 0.3).length).toBeGreaterThan(
      5,
    );
    expect(fitted.segments.map(rulesOf)).toEqual(plain.segments.map(rulesOf));
  });

  it("leaves the streets as they were without PLATEAU's road areas", () => {
    const line = street([
      [-100, 0],
      [100, 0],
    ]);
    const a = gameStreetGraph([line], noXw, frame, null).graph.segments[0];
    const b = gameStreetGraph([line], noXw, frame, null, []).graph.segments[0];
    expect(b.pts).toEqual(a.pts);
    expect(b.plateau).toBeUndefined();
  });
});
