import { describe, expect, it } from "vitest";
import { AutoDriver, keepLeftOffset, laneCentre, medianLeft, type DriveWorld } from "../src/game/autoDriver";
import { LocalFrame } from "../src/geo/frame";
import { steerLimit, WHEELBASE } from "../src/physics/vehicle";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { TrafficControl } from "../src/world/trafficControl";

// 丸の内二丁目 (2026-12): a 25 m two-way road of 3 lanes each way with a median along its centreline,
// which PLATEAU maps as paving, from 1 m left of the centreline to 1.5 m right of it. The autopilot
// took it for the kerb on its left, drove its line to 1 m off the centreline from whatever lane it was
// in, 4.5 m off its path, and 車線変更の合図なし was booked. Places are east x, north y in metres.

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const eastOf = (x: number, z: number) => (frame.toGeodetic(at(0, 0).set(x, 0, z)).lon - 139.76) / LON;
const street: RoadLine = {
  coords: [139.76, 35.68, 139.76, 35.68 + 600 * LAT],
  width: 25,
  oneway: 0,
  kind: "local",
};
const noSignals = { nextStop: () => null, state: () => "green" } as unknown as TrafficControl;
const graphOf = () => {
  const graph = new RoadGraph([street], frame);
  graph.segments[0].lanes = 3;
  return graph;
};
/** Paving from x `from` to x `to` (northbound, left is west: −x). */
const paved =
  (...strips: Array<[number, number]>) =>
  (x: number, z: number) => {
    const e = eastOf(x, z);
    return strips.some(([from, to]) => e >= from && e <= to);
  };
const MEDIAN: [number, number] = [-1, 1.5];
const KERB: [number, number] = [-20, -12.6];

describe("a median along the centreline (PLATEAU paving) is no kerb", () => {
  const graph = graphOf();
  const [seg] = graph.segments;
  const { pos, dir } = graph.sample(seg, 300);

  it("reaches as far left of the centreline as it is paved, and no pavement is one", () => {
    expect(medianLeft(pos, dir, paved(MEDIAN, KERB))).toBeCloseTo(1, 0);
    expect(medianLeft(pos, dir, paved(KERB))).toBe(0);
    // Paving from the centreline outward to the edge (a pavement drawn over the carriageway).
    expect(medianLeft(pos, dir, paved([-20, 1]))).toBe(0);
    // No road to drive on between it and the pavement.
    expect(medianLeft(pos, dir, paved(MEDIAN, [-20, -2.5]))).toBe(0);
    expect(medianLeft(pos, dir, undefined)).toBe(0);
  });

  it("each lane's line stays at its centre beside a median, and off the real kerb", () => {
    for (const lane of [0, 1, 2])
      expect(keepLeftOffset(seg, lane, pos, dir, paved(MEDIAN, KERB))).toBeCloseTo(laneCentre(seg, lane), 5);
    // The pavement 9 m off the centreline: the left lane's line moves in to 1.4 m from it, as before.
    expect(keepLeftOffset(seg, 0, pos, dir, paved(MEDIAN, [-20, -9]))).toBeCloseTo(9 - 1.4, 0);
  });
});

describe("the autopilot along a road with a median", () => {
  it("keeps to its lane", () => {
    const graph = graphOf();
    const driver = new AutoDriver();
    const isPavement = paved(MEDIAN, KERB);
    const clock = gameClock(2026, 10, 1, 600);
    const world: DriveWorld = { graph, control: noSignals, turnRules: [], clock, obstacles: [], isPavement };
    const pos = at(-laneCentre(graph.segments[0], 0), 20);
    const north = at(0, 21).sub(at(0, 20));
    let yaw = Math.atan2(north.x, north.z);
    driver.place(pos, yaw);
    expect(driver.plan(world, at(0, 590))).toBe(true);
    let v = 0;
    let steer = 0;
    let furthest = 0;
    const DT = 1 / 30;
    for (let t = 0; t < 30; t += DT) {
      const out = driver.update(DT, world, { position: pos, yaw, speed: v });
      steer += (out.input.steer * steerLimit(v) - steer) * Math.min(1, DT * 8);
      v = Math.max(0, v + (out.input.throttle * 4.16 - 0.12 * v - out.input.brake * 7) * DT);
      yaw += ((v * Math.tan(steer)) / WHEELBASE) * DT;
      pos.x += Math.sin(yaw) * v * DT;
      pos.z += Math.cos(yaw) * v * DT;
      furthest = Math.max(furthest, driver.pathOffM);
      expect(driver.lostWhy).toBeNull();
    }
    expect(at(0, 20).z - pos.z).toBeGreaterThan(250);
    expect(furthest).toBeLessThan(0.5);
  });
});
