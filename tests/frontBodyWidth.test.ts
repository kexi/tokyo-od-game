import { Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { AutoDriver, type DriveObstacle, type DriveWorld } from "../src/game/autoDriver";
import { halfLengthOf, widthBeyond } from "../src/game/autoTraffic";
import type { Route } from "../src/game/navigation";
import { steerLimit, WHEELBASE } from "../src/physics/vehicle";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { TrafficControl } from "../src/world/trafficControl";

// 三原橋 (2026-12): moving off from the stop line, the autopilot drove into a bus 7 m ahead of it at
// 27 km/h with "ahead clear". The bus's centre was ~2 m across from the car's line and 6° off it:
// out of the 1.7 m band (sized for an ordinary car's centre), while its 2.49 m wide body, turned,
// reached across in front of the car's nose. The bands are widened by how much further across the
// path a vehicle's body reaches (autoTraffic.ts widthBeyond).

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
/** A 12 m one-way street 600 m north. */
const street: RoadLine = {
  coords: [139.76, 35.68, 139.76, 35.68 + 600 * LAT],
  width: 12,
  oneway: 1,
  kind: "local",
};
const noSignals = { nextStop: () => null, state: () => "green" } as unknown as TrafficControl;
const DT = 1 / 30;
const BUS_HALF_WIDTH = 2.49 / 2;
/** The autopilot's body (AutoDriver's HALF_LENGTH, HALF_WIDTH). */
const OWN = { half: 2.15, halfWidth: 0.92 };

function along(route: Route, d: number): { pos: Vector3; dir: Vector3 } {
  let i = 1;
  while (i < route.cum.length - 1 && route.cum[i] < d) i++;
  const a = route.points[i - 1];
  const b = route.points[i];
  const t = (d - route.cum[i - 1]) / Math.max(1e-6, route.cum[i] - route.cum[i - 1]);
  return { pos: a.clone().lerp(b, Math.min(1, Math.max(0, t))), dir: b.clone().sub(a).setY(0).normalize() };
}

type Box = { x: number; z: number; yaw: number; half: number; halfWidth: number };

/** Whether two boxes (centre, heading atan2(x, z), half length and width) overlap (SAT). */
function overlaps(a: Box, b: Box): boolean {
  const axesOf = (yaw: number): Array<[number, number]> => [
    [Math.sin(yaw), Math.cos(yaw)],
    [Math.cos(yaw), -Math.sin(yaw)],
  ];
  const reach = (box: Box, ax: number, az: number) => {
    const fx = Math.sin(box.yaw);
    const fz = Math.cos(box.yaw);
    return box.half * Math.abs(ax * fx + az * fz) + box.halfWidth * Math.abs(ax * fz - az * fx);
  };
  return [...axesOf(a.yaw), ...axesOf(b.yaw)].every(
    ([ax, az]) => Math.abs((b.x - a.x) * ax + (b.z - a.z) * az) < reach(a, ax, az) + reach(b, ax, az),
  );
}

/**
 * The autopilot standing on its path 40 m along the street moves off; a bus `ahead` m on (centre
 * to centre) runs at `kmh`, `across` m left of the path (right when negative), turned `deg` away
 * from the path (its back end toward it, as the bus at 三原橋 was to the car). Returns whether the
 * bodies ever met, whether the bus was ever the car in front, and the car's top speed.
 */
function moveOffBehindBus(args: {
  ahead: number;
  across: number;
  deg: number;
  kmh: number;
  seconds?: number;
}) {
  const graph = new RoadGraph([street], frame);
  const driver = new AutoDriver();
  const world: DriveWorld = {
    graph,
    control: noSignals,
    turnRules: [],
    clock: gameClock(2026, 10, 1, 600),
    obstacles: [],
    vehicles: [],
  };
  driver.place(at(0, 20), 0);
  expect(driver.plan(world, at(0, 590))).toBe(true);
  const route = driver.route!;
  const start = along(route, 40);
  const there = along(route, 40 + args.ahead);
  const left = new Vector3(there.dir.z, 0, -there.dir.x);
  const turn = (args.deg * Math.PI) / 180;
  // Left of the path is the way the yaw grows (left of travel (dx, dz) is (dz, −dx)).
  const busYaw = Math.atan2(there.dir.x, there.dir.z) + Math.sign(args.across) * turn;
  const busDir = new Vector3(Math.sin(busYaw), 0, Math.cos(busYaw));
  const key = {};
  const bus: DriveObstacle = {
    position: there.pos.clone().addScaledVector(left, args.across),
    kind: "vehicle",
    speed: args.kmh / 3.6,
    heading: busYaw,
    halfLength: halfLengthOf("bus"),
    halfWidth: BUS_HALF_WIDTH,
    key,
    source: "traffic",
  };
  world.vehicles = [bus];
  const pos = start.pos.clone();
  let yaw = Math.atan2(start.dir.x, start.dir.z);
  let v = 0;
  let steer = 0;
  let met = false;
  let picked = false;
  let fastest = 0;
  for (let t = 0; t < (args.seconds ?? 12); t += DT) {
    const out = driver.update(DT, world, { position: pos, yaw, speed: v });
    picked ||= driver.frontPickKey === key;
    steer += (out.input.steer * steerLimit(v) - steer) * Math.min(1, DT * 8);
    v = Math.max(0, v + (out.input.throttle * 4.16 - 0.12 * v - out.input.brake * 7) * DT);
    yaw += ((v * Math.tan(steer)) / WHEELBASE) * DT;
    pos.x += Math.sin(yaw) * v * DT;
    pos.z += Math.cos(yaw) * v * DT;
    bus.position.addScaledVector(busDir, (bus.speed ?? 0) * DT);
    fastest = Math.max(fastest, v);
    const own: Box = { x: pos.x, z: pos.z, yaw, ...OWN };
    const other: Box = {
      x: bus.position.x,
      z: bus.position.z,
      yaw: busYaw,
      half: 5.25,
      halfWidth: BUS_HALF_WIDTH,
    };
    met ||= overlaps(own, other);
  }
  return { met, picked, fastestKmh: fastest * 3.6 };
}

describe("a vehicle's body across the path (widthBeyond)", () => {
  const north = new Vector3(0, 0, 1);
  const car = (heading: number, extra: Partial<DriveObstacle> = {}): DriveObstacle => ({
    position: new Vector3(),
    kind: "vehicle",
    heading,
    ...extra,
  });

  it("is 0 for an ordinary car lined up with the path (either way), a person, a rider and a car of no heading", () => {
    expect(widthBeyond(car(0), 2.25, north)).toBe(0);
    expect(widthBeyond(car(Math.PI), 2.25, north)).toBeCloseTo(0, 9);
    expect(widthBeyond(car(0, { halfWidth: 0.92 }), 2.25, north)).toBe(0);
    expect(widthBeyond({ position: new Vector3(), kind: "person" }, 0.4, north)).toBe(0);
    expect(widthBeyond(car(Math.PI / 2, { kind: "rider", halfWidth: 0.3 }), 0.93, north)).toBe(0);
    expect(widthBeyond({ position: new Vector3(), kind: "vehicle" }, 2.25, north)).toBe(0);
  });

  it("is a bus's extra half width lined up, and grows with its turn off the path", () => {
    expect(widthBeyond(car(0, { halfWidth: BUS_HALF_WIDTH }), 5.25, north)).toBeCloseTo(
      BUS_HALF_WIDTH - 0.95,
      6,
    );
    const six = (6 * Math.PI) / 180;
    expect(widthBeyond(car(six, { halfWidth: BUS_HALF_WIDTH }), 5.25, north)).toBeCloseTo(
      5.25 * Math.sin(six) + BUS_HALF_WIDTH * Math.cos(six) - 0.95,
      6,
    );
    // A car square across the path reaches its half length across.
    expect(widthBeyond(car(Math.PI / 2), 2.25, north)).toBeCloseTo(2.25 - 0.95, 6);
  });
});

describe("moving off behind a bus whose centre is outside the 1.7 m band (三原橋)", () => {
  it("follows a bus lined up 1.95 m across (its body 0.7 m into the car's way) and never touches it", () => {
    const r = moveOffBehindBus({ ahead: 12, across: 1.95, deg: 0, kmh: 10.5 });
    expect(r.picked).toBe(true);
    expect(r.met).toBe(false);
  });

  it("follows a slow bus 2.1 m across turned 6° away from the path (its back corner in the car's way) and never touches it", () => {
    const r = moveOffBehindBus({ ahead: 12, across: 2.1, deg: 6, kmh: 3 });
    expect(r.picked).toBe(true);
    expect(r.met).toBe(false);
  });

  it("the same with the bus on the right", () => {
    const r = moveOffBehindBus({ ahead: 12, across: -2.1, deg: 6, kmh: 3 });
    expect(r.picked).toBe(true);
    expect(r.met).toBe(false);
  });

  it("does not take a bus lined up in the lane alongside (3.25 m across) for the car in front, and goes by it", () => {
    const r = moveOffBehindBus({ ahead: 12, across: 3.25, deg: 0, kmh: 10.5, seconds: 15 });
    expect(r.picked).toBe(false);
    expect(r.met).toBe(false);
    expect(r.fastestKmh).toBeGreaterThan(40);
  });
});
