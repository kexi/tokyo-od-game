import { Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { AutoDriver, type DriveObstacle, type DriveWorld } from "../src/game/autoDriver";
import { crossesTurn } from "../src/game/autoTraffic";
import { steerLimit, WHEELBASE } from "../src/physics/vehicle";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { TrafficControl } from "../src/world/trafficControl";

// 三原橋 (2026-12): waiting to turn right, the autopilot let the cars coming straight at it by
// (AutoDriver.oncoming: heading within 45° of straight at it), then moved off while a car from the
// other way turning left was still in its turn, facing across, and met it at 14 km/h in the street
// both turned into. The right turn now also lets by traffic whose course crosses the turn still to
// drive (autoTraffic.ts crossesTurn, AutoDriver.acrossTurn). Places are east x, north y in metres.

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const road = (x0: number, y0: number, x1: number, y1: number, width: number): RoadLine => ({
  coords: [139.76 + x0 * LON, 35.68 + y0 * LAT, 139.76 + x1 * LON, 35.68 + y1 * LAT],
  width,
  oneway: 0,
  kind: "local",
});
/** A crossroads of two 9 m two-way streets at 100 m north, no signals. */
const cross = [
  road(0, -60, 0, 100, 9),
  road(0, 100, 0, 300, 9),
  road(-120, 100, 0, 100, 9),
  road(0, 100, 120, 100, 9),
];
const noSignals = { nextStop: () => null, state: () => "green" } as unknown as TrafficControl;
const DT = 1 / 30;
/** The game's yaw (atan2 of forward x, z) of the way from (x, y) toward (x + dx, y + dy). */
const yawAt = (x: number, y: number, dx: number, dy: number) => {
  const d = at(x + dx, y + dy).sub(at(x, y));
  return Math.atan2(d.x, d.z);
};

/**
 * A car from the north in the southbound lane (x 2.25) at 15 km/h (as at 三原橋), turning left into
 * the eastbound lane (y 102.25) round a quarter circle of radius 4.5 m, `lead` s from the arc.
 * Its place (east, north) and heading (east of the way south: 0 coming down, 90 once turned) at t.
 */
function leftTurner(t: number, lead: number) {
  const v = 15 / 3.6;
  const r = 4.5;
  const s = v * (t - lead);
  if (s < 0) return { x: 2.25, y: 102.25 + r - s, dx: 0, dy: -1, turned: 0 };
  const arc = (Math.PI / 2) * r;
  if (s < arc) {
    const th = s / r;
    return {
      x: 2.25 + r - r * Math.cos(th),
      y: 102.25 + r - r * Math.sin(th),
      dx: Math.sin(th),
      dy: -Math.cos(th),
      turned: (th * 180) / Math.PI,
    };
  }
  return { x: 2.25 + r + (s - arc), y: 102.25, dx: 1, dy: 0, turned: 90 };
}

/**
 * The autopilot from 15 m short of the junction, standing, to the east street, with the left turner
 * about. Returns how far the left turner had turned (°) when the car first moved off after standing
 * at the turn, and the nearest the two centres came.
 */
function rightTurn(lead: number) {
  const graph = new RoadGraph(cross, frame);
  const driver = new AutoDriver();
  const p0 = at(-2.25, 85);
  let yaw = yawAt(-2.25, 85, 0, 1);
  const key = {};
  const other: DriveObstacle = {
    position: at(2.25, 200),
    kind: "vehicle",
    speed: 15 / 3.6,
    heading: 0,
    key,
    source: "traffic",
  };
  const world: DriveWorld = {
    graph,
    control: noSignals,
    turnRules: [],
    clock: gameClock(2026, 10, 1, 600),
    obstacles: [],
    vehicles: [other],
  };
  driver.place(p0, yaw);
  expect(driver.plan(world, at(90, 102))).toBe(true);
  const pos = p0.clone();
  let v = 0;
  let steer = 0;
  let hasStood = false;
  let turnedAtMoveOff: number | null = null;
  let nearest = Infinity;
  let arrived = false;
  for (let t = 0; t < 40 && !arrived; t += DT) {
    const o = leftTurner(t, lead);
    other.position.copy(at(o.x, o.y));
    other.heading = yawAt(o.x, o.y, o.dx, o.dy);
    const out = driver.update(DT, world, { position: pos, yaw, speed: v });
    steer += (out.input.steer * steerLimit(v) - steer) * Math.min(1, DT * 8);
    v = Math.max(0, v + (out.input.throttle * 4.16 - 0.12 * v - out.input.brake * 7) * DT);
    yaw += ((v * Math.tan(steer)) / WHEELBASE) * DT;
    pos.x += Math.sin(yaw) * v * DT;
    pos.z += Math.cos(yaw) * v * DT;
    const isNearJunction = pos.distanceTo(at(0, 100)) < 12;
    if (isNearJunction && v < 0.1) hasStood = true;
    if (hasStood && turnedAtMoveOff === null && v > 1) turnedAtMoveOff = o.turned;
    nearest = Math.min(nearest, pos.distanceTo(other.position));
    arrived = out.done;
  }
  return { turnedAtMoveOff, nearest, arrived };
}

describe("a course across the right turn still to drive (crossesTurn)", () => {
  // The turn from the northbound lane into the eastbound one, every metre (east, north).
  const turn = [
    [-2.25, 96],
    [-2, 98],
    [-1, 100],
    [0.5, 101.5],
    [2.5, 102.25],
    [6, 102.25],
    [10, 102.25],
    [14, 102.25],
  ].map(([x, y]) => at(x, y));
  const car = (x: number, y: number, dx: number, dy: number, speed = 4) => ({
    position: at(x, y),
    heading: yawAt(x, y, dx, dy),
    speed,
  });

  it("takes in a car from the other way half into its left turn, heading across the turn's end", () => {
    const o = leftTurner(4 + (Math.PI / 4) * (4.5 / (15 / 3.6)), 4);
    expect(o.turned).toBeCloseTo(45, 0);
    expect(crossesTurn(turn, car(o.x, o.y, o.dx, o.dy), 4.5)).toBe(true);
  });

  it("not a car lined up ahead on the turn's way out, nor one standing, nor one moving away", () => {
    expect(crossesTurn(turn, car(9, 102.25, 1, 0), 4.5)).toBe(false);
    expect(crossesTurn(turn, car(4, 106, 1, -1, 0), 4.5)).toBe(false);
    expect(crossesTurn(turn, car(2.25, 92, 0, -1), 4.5)).toBe(false);
  });

  it("a car crossing from the left over the turn's way out, within the time looked ahead only", () => {
    expect(crossesTurn(turn, car(10, 115, 0, -1), 4.5)).toBe(true);
    expect(crossesTurn(turn, car(10, 140, 0, -1), 4.5)).toBe(false);
  });
});

describe("turning right, lets by a car from the other way turning left (第37条, 三原橋)", () => {
  it("does not move off until it has turned (lined up in the street both turn into), and keeps clear of it", () => {
    const r = rightTurn(4);
    expect(r.turnedAtMoveOff).not.toBeNull();
    // Before: it moved off as the other faced 45° across (no longer "oncoming"); lined up from ~64°.
    expect(r.turnedAtMoveOff!).toBeGreaterThan(58);
    expect(r.nearest).toBeGreaterThan(4);
    expect(r.arrived).toBe(true);
  });
});
