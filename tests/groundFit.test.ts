import { Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { gameStreetGraph } from "../scripts/gameStreets";
import { LocalFrame } from "../src/geo/frame";
import {
  fitGround,
  fitStreets,
  GROUND_FIT_DEFAULTS,
  streetSamples,
  triangleOf,
  vertexKey,
  withOffsets,
} from "../src/world/groundFit";
import type { RoadLine } from "../src/world/roads";
import { streetProfile } from "../src/world/shapeRules/rules";
import { drawnGridOf, drawnHeightAt, gridI, gridJ, type GridDem } from "../src/world/terrainSurface";

// A frame at 丸の内 and a street 300 m long, east–west through it.
const frame = new LocalFrame(35.68, 139.765, 40);
const M_PER_LON = 111_320 * Math.cos((35.68 * Math.PI) / 180);
const street: RoadLine = {
  coords: [139.765 - 150 / M_PER_LON, 35.68, 139.765 + 150 / M_PER_LON, 35.68],
  width: 9,
  oneway: 0,
  kind: "local",
};
const graph = gameStreetGraph([street], { lines: [], ends: [] }, frame, null).graph;
const gridOf = drawnGridOf(frame);
const heightOn = (dem: GridDem) => (x: number, z: number) => {
  const g = frame.toGeodetic(new Vector3(x, 0, z));
  return drawnHeightAt(dem, g.lat, g.lon);
};
const worstOn = (dem: GridDem) =>
  Math.max(...graph.segments.map((s) => streetProfile(graph, s, heightOn(dem))?.worst ?? 0));
// The vertex nearest the street's middle.
const mi = Math.round(gridI(139.765));
const mj = Math.round(gridJ(35.68));
/** About 2.6 % along the street (15.5 m a grid step). */
const slope = (i: number) => 0.4 * (i - mi);

describe("groundFit: the ground fitted to a street's smooth profile", () => {
  it("weighs a point's triangle as drawnHeightAt does", () => {
    const dem: GridDem = { vertex: (i, j) => Math.sin(i * 1.3) + Math.cos(j * 0.7) };
    for (const [gi, gj] of [
      [mi + 0.2, mj + 0.3],
      [mi + 0.8, mj + 0.6],
      [mi, mj],
    ]) {
      const tri = triangleOf(gi, gj);
      expect(tri.reduce((t, v) => t + v.w, 0)).toBeCloseTo(1, 12);
      const byWeights = tri.reduce((t, { key, w }) => {
        const i = Math.floor(key / 2 ** 21);
        return t + w * (dem.vertex(i, key - i * 2 ** 21) ?? 0);
      }, 0);
      const a = Math.floor(gi);
      const b = Math.floor(gj);
      const u = gi - a;
      const v = gj - b;
      const direct =
        u + v <= 1
          ? dem.vertex(a, b)! +
            u * (dem.vertex(a + 1, b)! - dem.vertex(a, b)!) +
            v * (dem.vertex(a, b + 1)! - dem.vertex(a, b)!)
          : dem.vertex(a + 1, b + 1)! +
            (1 - u) * (dem.vertex(a, b + 1)! - dem.vertex(a + 1, b + 1)!) +
            (1 - v) * (dem.vertex(a + 1, b)! - dem.vertex(a + 1, b + 1)!);
      expect(byWeights).toBeCloseTo(direct, 10);
    }
  });

  it("takes a 0.6 m hump under a street out, and leaves a steady slope alone", () => {
    const humped: GridDem = { vertex: (i, j) => slope(i) + (i === mi && Math.abs(j - mj) <= 1 ? 0.6 : 0) };
    expect(worstOn(humped)).toBeGreaterThan(0.1);
    const once = fitGround(streetSamples(graph, gridOf, heightOn(humped)));
    const fit = fitStreets(graph, gridOf, humped, heightOn);
    // One round takes part of it out; the rounds of fitStreets bring it under S6's 10 cm.
    expect(worstOn(withOffsets(humped, once.offsets))).toBeLessThan(worstOn(humped));
    expect(worstOn(withOffsets(humped, fit.offsets))).toBeLessThan(0.1);
    // Far from the street nothing moves.
    for (const key of fit.offsets.keys()) expect(Math.abs((key % 2 ** 21) - mj)).toBeLessThanOrEqual(2);

    const plain: GridDem = { vertex: (i) => slope(i) };
    const still = fitStreets(graph, gridOf, plain, heightOn);
    expect(Math.max(0, ...[...still.offsets.values()].map(Math.abs))).toBeLessThan(0.005);
  });

  it("holds an offset at ±maxM, and never moves a frozen vertex", () => {
    const dipped: GridDem = { vertex: (i, j) => (i === mi && Math.abs(j - mj) <= 1 ? -2 : 0) };
    const samples = streetSamples(graph, gridOf, heightOn(dipped));
    const fit = fitGround(samples);
    expect(fit.clamped).toBeGreaterThan(0);
    for (const v of fit.offsets.values())
      expect(Math.abs(v)).toBeLessThanOrEqual(GROUND_FIT_DEFAULTS.maxM + 1e-12);
    const frozen = fitGround(samples, { ...GROUND_FIT_DEFAULTS, isFrozen: (i, j) => i === mi && j === mj });
    expect(frozen.offsets.has(vertexKey(mi, mj))).toBe(false);
  });
});
