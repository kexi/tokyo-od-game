import { describe, it, expect } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { WHEEL_LAYOUT } from "../src/physics/carBody";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import {
  SnowTracks,
  laneTracks,
  turnPrints,
  wheelPrints,
  trackOrigin,
  resetTracks,
  SPAN,
} from "../src/world/snowTracks";

const start = { x: 0, y: 1, z: 0 };
const scale = 8;
function value(t: SnowTracks, x: number, z: number, channel = 2) {
  const i = Math.floor((z - t.z) * scale) * SPAN * scale + Math.floor((x - t.x) * scale);
  return t.pixels[4 * i + channel];
}
const ew: RoadLine = {
  coords: [139.758, 35.68, 139.76, 35.68, 139.762, 35.68],
  width: 16,
  oneway: 0,
  kind: "national",
};
const ns: RoadLine = { coords: [139.76, 35.678, 139.76, 35.68], width: 6, oneway: 1, kind: "local" };
const streets = () => new RoadGraph([ew, ns], new LocalFrame(35.68, 139.76, 40));

describe("積雪の上の車輪", () => {
  it("keeps left and right prints separate and preserves their world position when the camera moves", () => {
    const t = new SnowTracks(),
      car = {};
    t.begin(0.1, start, null, true);
    t.trace(car, start, 0);
    t.begin(0.1, start, null, true);
    t.trace(car, { ...start, z: 4 }, 0);
    const track = WHEEL_LAYOUT[1][0];
    expect(value(t, 0, 2)).toBe(0);
    const pressed = value(t, track, 2);
    expect(pressed).toBeGreaterThan(190);
    expect(value(t, -track, 2)).toBeGreaterThan(190);
    t.begin(0.1, { ...start, x: -14, z: 17 }, null, false);
    expect(value(t, track, 2)).toBe(pressed);
    t.begin(2.1, start, null, false);
    expect(value(t, track, 2)).toBe(pressed);
    t.begin(2.1, start, null, true);
    expect(value(t, track, 2)).toBeLessThan(pressed);
    expect(value(t, track, 2, 3)).toBeGreaterThan(0);
  });
  it("does not join parked or teleported cars, even when objects get reused", () => {
    const t = new SnowTracks(),
      car = {};
    t.begin(1, start, null, false);
    t.trace(car, start, 0);
    t.begin(1, start, null, false);
    t.trace(car, { ...start, z: 30 }, 0);
    t.begin(1, start, null, false);
    t.begin(1, start, null, false);
    t.trace(car, { ...start, z: 27 }, 0);
    expect(t.pixels.some((x) => x > 0)).toBe(false);
  });
  it("aligns lane pairs and turning paths with road geometry, respecting one-way roads and deck levels", () => {
    const graph = streets();
    const [west, east, south] = graph.segments;
    expect(laneTracks(west)).toHaveLength(west.lanes * 4);
    const road = { segment: south, dir: 1 },
      into = { segment: east, dir: 1 };
    const pair = turnPrints(graph, road, into);
    expect(pair).toHaveLength(2);
    for (const i of [0, 8, 16]) {
      const a = pair[0][i],
        b = pair[1][i];
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeCloseTo(2 * WHEEL_LAYOUT[1][0]);
    }
    expect(turnPrints(graph, { ...road, dir: -1 }, into)).toEqual([]);
    expect(turnPrints(graph, road, { segment: { ...east, elev: [6, 6] }, dir: 1 })).toEqual([]);
    const t = new SnowTracks();
    t.begin(1, start, graph, false);
    expect(t.pixels.some((p, i) => i % 4 === 0 && p > 0)).toBe(true);
    expect(t.pixels.some((p, i) => i % 4 === 1 && p > 0)).toBe(false);
  });
  it("leaves no wheel history after the snow is cleared or the frame is reanchored", () => {
    resetTracks();
    wheelPrints(1, start, null, 1, true, () => {});
    expect(trackOrigin.value.w).toBe(1);
    wheelPrints(1, start, null, 0, false, () => {
      throw Error("dry weather must skip track updates");
    });
    expect(trackOrigin.value.w).toBe(0);
  });
});
