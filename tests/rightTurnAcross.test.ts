import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { AutoDriver, type DriveObstacle, type DriveWorld } from "../src/game/autoDriver";
import { crossesTurn } from "../src/game/autoTraffic";
import { steerLimit, WHEELBASE } from "../src/physics/vehicle";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { TrafficControl } from "../src/world/trafficControl";

// 三原橋 (2026-12): waiting to turn right off the wide street into a narrow one, the autopilot let
// the cars coming straight at it by (AutoDriver.oncoming: heading within 45° of straight at it),
// then moved off in front of a car coming straight across from the narrow street on its left at
// 15 km/h (out of its 一時停止 without yielding) and met it at up to 14 km/h in the street both went
// into. The right turn now also lets by traffic whose course crosses the turn
// still to drive (autoTraffic.ts crossesTurn, AutoDriver.acrossTurn). Places are east x, north y in
// metres.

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
/**
 * As at 三原橋: a 20 m two-way street north through a crossroads at 100 m north, crossed by a 5 m
 * street (no centre line: the wide street has priority, 第36条第2項, so AutoDriver.crossing() does
 * not stop the car for it), no signals.
 */
const cross = [
  road(0, -60, 0, 100, 20),
  road(0, 100, 0, 300, 20),
  road(-120, 100, 0, 100, 5),
  road(0, 100, 120, 100, 5),
];
const noSignals = { nextStop: () => null, state: () => "green" } as unknown as TrafficControl;
const DT = 1 / 30;
/** The game's yaw (atan2 of forward x, z) of the way from (x, y) toward (x + dx, y + dy). */
const yawAt = (x: number, y: number, dx: number, dy: number) => {
  const d = at(x + dx, y + dy).sub(at(x, y));
  return Math.atan2(d.x, d.z);
};

type Mover = { x: number; y: number; dx: number; dy: number; speed: number };

/**
 * The autopilot from 15 m short of the junction, standing, turning right into the east street, with
 * a car coming straight down the other way at 8 m/s (it stands at the turn for it) and a car from
 * the west street crossing straight on at 15 km/h, `lead` m west of the node when the first is at
 * the node. Returns where the crossing car was (east of the node, m) when the autopilot moved off
 * after standing at the turn, the nearest the two centres came, and whether it arrived.
 */
function rightTurn(lead: number) {
  const graph = new RoadGraph(cross, frame);
  const driver = new AutoDriver();
  const p0 = at(-2.5, 85);
  let yaw = yawAt(-2.5, 85, 0, 1);
  const tNode = 6;
  const movers: Mover[] = [
    { x: 2.5, y: 100 + 8 * tNode, dx: 0, dy: -1, speed: 8 },
    { x: -lead - (15 / 3.6) * tNode, y: 101.25, dx: 1, dy: 0, speed: 15 / 3.6 },
  ];
  const vehicles = movers.map((m): DriveObstacle => ({
    position: at(m.x, m.y),
    kind: "vehicle",
    speed: m.speed,
    heading: yawAt(m.x, m.y, m.dx, m.dy),
    key: {},
    source: "traffic",
  }));
  const world: DriveWorld = {
    graph,
    control: noSignals,
    turnRules: [],
    clock: gameClock(2026, 10, 1, 600),
    obstacles: [],
    vehicles,
  };
  driver.place(p0, yaw);
  expect(driver.plan(world, at(90, 101))).toBe(true);
  const pos = p0.clone();
  let v = 0;
  let steer = 0;
  let hasStood = false;
  let crosserAtMoveOff: number | null = null;
  let nearest = Infinity;
  let arrived = false;
  for (let t = 0; t < 40 && !arrived; t += DT) {
    movers.forEach((m, i) => {
      vehicles[i].position.copy(at(m.x + m.dx * m.speed * t, m.y + m.dy * m.speed * t));
    });
    const out = driver.update(DT, world, { position: pos, yaw, speed: v });
    steer += (out.input.steer * steerLimit(v) - steer) * Math.min(1, DT * 8);
    v = Math.max(0, v + (out.input.throttle * 4.16 - 0.12 * v - out.input.brake * 7) * DT);
    yaw += ((v * Math.tan(steer)) / WHEELBASE) * DT;
    pos.x += Math.sin(yaw) * v * DT;
    pos.z += Math.cos(yaw) * v * DT;
    const isNearJunction = pos.distanceTo(at(0, 100)) < 12;
    if (isNearJunction && v < 0.1) hasStood = true;
    const crosser = movers[1];
    if (hasStood && crosserAtMoveOff === null && v > 1) crosserAtMoveOff = crosser.x + crosser.speed * t;
    nearest = Math.min(nearest, pos.distanceTo(vehicles[1].position));
    arrived = out.done;
  }
  return { crosserAtMoveOff, nearest, arrived };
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

  it("takes in a car crossing from the street on the left toward the turn's way out", () => {
    expect(crossesTurn(turn, car(-10, 102.25, 1, 0), 4.5)).toBe(true);
  });

  it("takes in a car from the other way half into its left turn (radius 4.5 m), heading across the turn's end", () => {
    const h = Math.SQRT1_2;
    expect(crossesTurn(turn, car(2.25 + 4.5 - 4.5 * h, 106.75 - 4.5 * h, h, -h), 4.5)).toBe(true);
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

describe("turning right, lets by a car crossing from the street on the left (三原橋)", () => {
  it("after the oncoming car, does not move off until the crossing car is past the node (ahead on the way out), and keeps clear of it", () => {
    // Before: it moved off as soon as the oncoming car had gone, the crossing car 6.5–10.5 m short of
    // the node, and came within 4.4–2.0 m of it centre to centre (the bodies met at 16 and 18, at 9
    // and 15 km/h). Now 4.5 m past the node and 8.9 m apart at the nearest.
    for (const lead of [14, 16, 18]) {
      const r = rightTurn(lead);
      expect(r.crosserAtMoveOff).not.toBeNull();
      expect(r.crosserAtMoveOff!).toBeGreaterThan(0);
      expect(r.nearest).toBeGreaterThan(6);
      expect(r.arrived).toBe(true);
    }
  });
});
