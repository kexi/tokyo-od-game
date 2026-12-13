// A 都営バス at its stop (design toei-bus-gtfs §3.5, src/transit/pilot.ts and busStop.ts), driven by
// the traffic (TrafficAI.adopt) under its BusPilot: it pulls in to the kerb with its front door at
// the pole and its left side 0.2–0.8 m inside the carriageway's edge; it signals left 3 s before it
// pulls in, opens its doors 0.5 s after it stands, shuts them, signals right 3 s and pulls out, back
// in its lane within 25 m; it holds for time when early (60 s at most); it stays pulled in through a
// new graph; the car behind waits behind its rear on the same line; it waits for the player's car
// coming up on its right (第31条の2); at its first stop it waits with its doors open at the kerb, at
// its terminus it stands 20 s before its trip is done and the bus behind it calls where it stands;
// the bicycles' rule against a car parked just past a rider (PR B3) holds no car behind a bus.
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, MeshStandardMaterial, Object3D, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { VehicleInstance, VehicleKind } from "../src/game/vehicleModels";
import { onLogLine } from "../src/log";
import { BusBody } from "../src/transit/busBody";
import {
  BLINK_HZ,
  isAheadOnLine,
  isBlinkLit,
  kerbShift,
  MAX_SHIFT_M,
  mustYield,
  pullInRamp,
  PULL_OUT_M,
  type YieldPlayer,
} from "../src/transit/busStop";
import { cumulativeM } from "../src/transit/data";
import {
  BusPilot,
  FRONT_DOOR_Z,
  shareOf,
  type PilotRoute,
  type PilotTrip,
  type PilotWorld,
} from "../src/transit/pilot";
import { RouteMemo, routeLine } from "../src/transit/routeMatch";
import { carriagewayWidth, laneCentreOffset } from "../src/world/laneChange";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { TrafficAI, type AdoptedCar, type CarPilot } from "../src/world/traffic-ai";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
// The models as their glb files have them (knowledge/large-vehicles-blender.md), without loading them.
vi.mock("../src/game/vehicleModels", async (original) => ({
  ...(await original<typeof import("../src/game/vehicleModels")>()),
  hasVehicleModel: () => true,
  createVehicle: (kind: VehicleKind) => {
    const [length, width, height] = kind === "bus" ? [10.5, 2.49, 3.1] : [4.6, 1.8, 1.5];
    return { object: new Group(), kind, length, width, height, wheels: [], beacons: [], lamps: new Map() };
  },
}));
beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
type XY = [number, number];
const geo = ([x, y]: XY): [number, number] => [35.68 + y * LAT, 139.76 + x * LON];
const at = ([x, y]: XY) => frame.toLocal(...geo([x, y]), frame.origin.h).setY(0);
/** A two-way street due north, `width` m (the bus pulls in without reaching the 3 m cap at 24 m). */
const street = (width = 24, length = 600, oneway: 0 | 1 = 0): RoadLine[] =>
  cutStreet([0, length], width, oneway);
/** The street due north as roads cut at `cuts` (m north), joined end to end. */
const cutStreet = (cuts: number[], width = 24, oneway: 0 | 1 = 0): RoadLine[] =>
  cuts.slice(1).map((y, i) => ({
    coords: [139.76, 35.68 + cuts[i] * LAT, 139.76, 35.68 + y * LAT],
    width,
    kind: "local",
    oneway,
  }));

/**
 * The graph of `lines`, 40 km/h, two lanes each way: a 14 m carriageway where the traffic's one line
 * runs 3.25 m left of the centreline and a bus pulls in 2.16 m (one lane each way would be 0.53 m).
 */
function streetGraph(lines: RoadLine[], lanes = 2): RoadGraph {
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) {
    seg.limit = 40;
    seg.lanes = lanes;
  }
  return graph;
}

function traffic(lines: RoadLine[], lanes = 2) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = streetGraph(lines, lanes);
  const ai = new TrafficAI(new Scene(), world, () => 0, null);
  // All in view: no car of its own appears.
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  return { world, graph, ai };
}

/** A pattern up the street calling at poles at the kerb's line (x = −kerb) at `ys` (m north). */
function pattern(ys: number[], kerb: number, length = 600) {
  const points = [geo([0, 0]), geo([0, length])];
  const total = cumulativeM(points).at(-1) ?? 0;
  const stopM = ys.map((y) => (y / length) * total);
  const poleAt = ys.map((y) => {
    const v = at([-kerb, y]);
    return { x: v.x, z: v.z };
  });
  return { points, stopM, poleAt };
}

type Pattern = ReturnType<typeof pattern>;

function pilotWorld(p: Pattern, graphOf: () => RoadGraph, player: () => YieldPlayer | null = () => null) {
  const routes = new WeakMap<RoadGraph, PilotRoute>();
  const world: PilotWorld = {
    graph: graphOf,
    route: (graph) => {
      let r = routes.get(graph);
      if (!r) {
        r = { line: routeLine(p.points, frame), poles: p.poleAt };
        routes.set(graph, r);
      }
      return r;
    },
    memo: new RouteMemo(),
    bridgedPatterns: new Set(),
    player,
  };
  return world;
}

const trip = (p: Pattern, tripId: string, busId = "b1"): PilotTrip => ({
  busId,
  tripId,
  pattern: 0,
  patternId: "00001-1",
  stopIds: p.stopM.map((_, k) => `000${k}-01`),
  stopM: p.stopM,
});

/** A trip id whose stop `k` is called at (the pilot's 0.85 draw), so a test does not depend on luck. */
const calledTrip = (k: number) => {
  for (let i = 0; ; i++) if (shareOf(`T${i}#${k}`) < 0.5) return `T${i}`;
};

function adoptBus(ai: TrafficAI, seg: Segment, s: number, pilot: BusPilot, speed = 8): AdoptedCar {
  const car = ai.adopt({ kind: "bus", seg, dir: 1, s, speed, pilot, loadSeed: 1 });
  if (!car) throw new Error("not adopted");
  pilot.car = car;
  return car;
}

const step = (ai: TrafficAI, player = new Vector3(900, 0, 900)) =>
  ai.update(1 / 60, new Vector3(), player, new Vector3(0, 0, 1), 0);

/** The pole's distance ahead of the bus's front door along its heading (m; + the door is short). */
const doorOff = (car: AdoptedCar, pole: { x: number; z: number }) => {
  const p = car.object.position;
  const yaw = car.object.rotation.y;
  return (pole.x - p.x) * Math.sin(yaw) + (pole.z - p.z) * Math.cos(yaw) - FRONT_DOOR_Z;
};

/** The bus's left side inside the carriageway's edge, at its centre (m). */
const kerbGap = (graph: RoadGraph, car: AdoptedCar) => {
  const on = graph.nearestOn(car.seg, car.object.position);
  const leftOfTravel = car.dir === 1 ? on.lateral : -on.lateral;
  return carriagewayWidth(car.seg) / 2 - leftOfTravel - 2.49 / 2;
};

/** Its centre left of its lane's centre (m). */
const offLane = (graph: RoadGraph, car: AdoptedCar, laneLeft: number) => {
  const on = graph.nearestOn(car.seg, car.object.position);
  return (car.dir === 1 ? on.lateral : -on.lateral) - laneLeft;
};

/** A body seen from above: its centre, heading, half width and half length (m). */
type Box = { x: number; z: number; yaw: number; hw: number; hl: number };

/** A traffic car's body; one without a model is 1.84 m wide (traffic-ai.ts, its collider). */
const boxOf = (o: { object: Object3D; half: number; vehicle: { width: number } | null }): Box => ({
  x: o.object.position.x,
  z: o.object.position.z,
  yaw: o.object.rotation.y,
  hw: (o.vehicle?.width ?? 1.84) / 2,
  hl: o.half,
});

/** The gap between two bodies seen from above (m; negative: overlapping), by separating axes. */
function bodyGap(a: Box, b: Box): number {
  const axes = [a, b].flatMap((o) => [
    { x: Math.cos(o.yaw), z: -Math.sin(o.yaw) },
    { x: Math.sin(o.yaw), z: Math.cos(o.yaw) },
  ]);
  const reach = (o: Box, ax: { x: number; z: number }) =>
    o.hw * Math.abs(Math.cos(o.yaw) * ax.x - Math.sin(o.yaw) * ax.z) +
    o.hl * Math.abs(Math.sin(o.yaw) * ax.x + Math.cos(o.yaw) * ax.z);
  let gap = -Infinity;
  for (const ax of axes) {
    const apart = Math.abs((b.x - a.x) * ax.x + (b.z - a.z) * ax.z);
    gap = Math.max(gap, apart - reach(a, ax) - reach(b, ax));
  }
  return gap;
}

/** One stop on the way at 200 m (called), the terminus at 560 m; the bus from 40 m. */
function oneStop(width = 24, player?: () => YieldPlayer | null, lanes = 2) {
  const t = traffic(street(width), lanes);
  const seg = t.graph.segments[0];
  const kerb = carriagewayWidth(seg) / 2;
  const p = pattern([5, 200, 560], kerb);
  const pilot = new BusPilot(
    pilotWorld(p, () => t.graph, player),
    trip(p, calledTrip(1)),
    40,
  );
  const car = adoptBus(t.ai, seg, 40, pilot);
  return { ...t, seg, p, pilot, car };
}

describe("pulling in to the kerb at a stop", () => {
  it("halts with its front door within ±0.6 m of the pole and its left side 0.2–0.8 m inside the carriageway's edge", () => {
    const { world, graph, ai, seg, p, pilot, car } = oneStop();
    try {
      const shift = kerbShift(seg, 2.49 / 2);
      // The street is wide enough to pull in fully, not so wide the 3 m cap holds it short.
      expect(shift).toBeGreaterThan(0.5);
      expect(shift).toBeLessThan(MAX_SHIFT_M);
      let standing = 0;
      for (let i = 0; i < 60 * 60 && standing < 60 * 3; i++) {
        step(ai);
        if (pilot.stopState.stage === "standing") standing++;
      }
      expect(pilot.calls).toHaveLength(1);
      expect(Math.abs(doorOff(car, p.poleAt[1]))).toBeLessThanOrEqual(0.6);
      const gap = kerbGap(graph, car);
      expect(gap).toBeGreaterThanOrEqual(0.2);
      expect(gap).toBeLessThanOrEqual(0.8);
      expect(pilot.calls[0].kerbGapM).toBeCloseTo(gap, 1);
      expect(pilot.calls[0].shiftM).toBeCloseTo(shift, 1);
      // The record is where it settled (3 s after it stood), not where it was at the flip to standing.
      for (let i = 0; i < 60; i++) step(ai);
      expect(Math.abs(pilot.calls[0].doorOffM - doorOff(car, p.poleAt[1]))).toBeLessThan(0.02);
    } finally {
      world.free();
    }
  });

  it("pulled in the full 3 m (three lanes each way, capped), still halts its door within ±0.6 m, straight, and is back in its lane 25 m on", () => {
    const { world, graph, ai, seg, p, pilot, car } = oneStop(24, undefined, 3);
    try {
      expect(kerbShift(seg, 2.49 / 2)).toBe(MAX_SHIFT_M);
      let standing = 0;
      for (let i = 0; i < 60 * 60 && standing < 60 * 3; i++) {
        step(ai);
        if (pilot.stopState.stage === "standing") standing++;
      }
      expect(Math.abs(doorOff(car, p.poleAt[1]))).toBeLessThanOrEqual(0.6);
      expect(offLane(graph, car, laneCentreOffset(seg, 0, 1))).toBeCloseTo(MAX_SHIFT_M, 0);
      // Straight along the road where it stands: within 3° of the road's heading.
      const road = graph.sample(seg, 0).dir;
      const yaw = car.object.rotation.y;
      expect(Math.abs(Math.sin(yaw) * road.z - Math.cos(yaw) * road.x)).toBeLessThan(
        Math.sin((3 * Math.PI) / 180),
      );
      expect(kerbGap(graph, car)).toBeGreaterThanOrEqual(0.2);
      let departAt: Vector3 | null = null;
      let offAt25: number | null = null;
      for (let i = 0; i < 60 * 60 && offAt25 === null; i++) {
        step(ai);
        if (!departAt && pilot.stopState.stage === null) departAt = car.object.position.clone();
        const isPast25 = departAt !== null && car.object.position.distanceTo(departAt) >= 25;
        if (isPast25) offAt25 = offLane(graph, car, laneCentreOffset(seg, 0, 1));
      }
      expect(Math.abs(offAt25!)).toBeLessThan(0.3);
    } finally {
      world.free();
    }
  });

  it("signals left 3 s before it pulls in, opens its doors 0.5 s after it stands, shuts them, signals right 3 s and is back in its lane within 25 m", () => {
    const { world, graph, ai, seg, pilot, car } = oneStop();
    try {
      const laneLeft = laneCentreOffset(seg, 0, 1);
      const t: Record<string, number> = {};
      const first = (name: string, time: number) => (t[name] ??= time);
      let departAt: Vector3 | null = null;
      let offAt25: number | null = null;
      let leftFlips = 0;
      let wasLit = false;
      let leftSpan = 0;
      for (let i = 0; i < 60 * 90; i++) {
        step(ai);
        const time = i / 60;
        const s = pilot.stopState;
        const look = pilot.look;
        if (s.signal === "left") {
          first("left", time);
          leftSpan += 1 / 60;
          if (look.left && !wasLit) leftFlips++;
          wasLit = look.left;
        }
        if (s.shift > 0.01 && t.right === undefined) first("shift", time);
        if (s.stage === "standing") first("stand", time);
        if (look.doors > 0) first("doorsMove", time);
        if (look.doors >= 1) first("doorsOpen", time);
        if (s.stage === "closing") first("closing", time);
        if (s.stage === "signalling") first("right", time);
        if (t.right !== undefined && s.signal !== "right") first("rightOff", time);
        const isMoving = t.right !== undefined && car.speed > 0.3;
        if (isMoving && !departAt) {
          first("move", time);
          departAt = car.object.position.clone();
        }
        const isPast25 =
          departAt !== null && offAt25 === null && car.object.position.distanceTo(departAt) >= 25;
        if (isPast25) offAt25 = offLane(graph, car, laneLeft);
        // The left indicator never lit while the right one is on.
        if (t.right !== undefined && t.rightOff === undefined) expect(look.left).toBe(false);
      }
      expect(t.shift - t.left).toBeGreaterThanOrEqual(3 - 1 / 60);
      expect(t.stand).toBeGreaterThan(t.shift);
      expect(t.doorsMove - t.stand).toBeGreaterThanOrEqual(0.5 - 1 / 60);
      expect(t.doorsOpen - t.stand).toBeCloseTo(2, 1);
      expect(t.closing).toBeGreaterThan(t.doorsOpen);
      expect(t.right - t.closing).toBeCloseTo(1.5, 1);
      expect(t.move - t.right).toBeGreaterThanOrEqual(3 - 1 / 60);
      expect(t.rightOff).toBeGreaterThan(t.move);
      // 1.5 Hz: lit about once each 0.67 s while the left indicator is on.
      expect(leftFlips).toBeGreaterThanOrEqual(Math.floor(leftSpan * BLINK_HZ) - 1);
      expect(leftFlips).toBeLessThanOrEqual(Math.ceil(leftSpan * BLINK_HZ) + 1);
      expect(offAt25).not.toBeNull();
      expect(Math.abs(offAt25!)).toBeLessThan(0.3);
    } finally {
      world.free();
    }
  });
});

describe("holding for time", () => {
  it("waits at the stop when early beyond 60 m, at most 60 s, and not when on time", () => {
    const run = (early: boolean) => {
      const { world, ai, pilot } = oneStop();
      try {
        for (let i = 0; i < 60 * 150; i++) {
          // Early: its reference stays 200 m behind; on time: its reference is where it is.
          pilot.reference = { m: early ? pilot.selfM - 200 : pilot.selfM, phase: "running" };
          step(ai);
          const isGone = pilot.calls.length > 0 && pilot.stopState.stage === null;
          if (isGone) break;
        }
        return pilot.calls[0];
      } finally {
        world.free();
      }
    };
    const early = run(true);
    const onTime = run(false);
    expect(early.holdS).toBeGreaterThan(59);
    expect(early.holdS).toBeLessThanOrEqual(60.1);
    expect(onTime.holdS).toBe(0);
  });

  it("stops holding once its reference comes up to it", () => {
    const { world, ai, pilot } = oneStop();
    try {
      let standingFor = 0;
      for (let i = 0; i < 60 * 150; i++) {
        if (pilot.stopState.stage === "standing") standingFor += 1 / 60;
        // 100 m early until it has stood 40 s, then on time.
        const isLate = standingFor > 40;
        pilot.reference = { m: pilot.selfM + (isLate ? 1 : -100), phase: "running" };
        step(ai);
        if (pilot.calls.length > 0 && pilot.stopState.stage === null) break;
      }
      const call = pilot.calls[0];
      expect(call.holdS).toBeGreaterThan(5);
      expect(call.holdS).toBeLessThan(40);
    } finally {
      world.free();
    }
  });
});

describe("a new graph while pulled in", () => {
  it("stays pulled in at the kerb with its door at the pole, then pulls out and calls at the next stop", () => {
    const { world, ai, p, pilot, car } = oneStop();
    try {
      for (let i = 0; i < 60 * 60 && pilot.stopState.stage !== "standing"; i++) step(ai);
      for (let i = 0; i < 60 * 2; i++) step(ai);
      expect(pilot.stopState.stage).toBe("standing");
      const fresh = streetGraph(street());
      ai.setGraph(fresh, false);
      (pilot as unknown as { world: PilotWorld }).world.graph = () => fresh;
      for (let i = 0; i < 60 * 2; i++) step(ai);
      expect(car.alive).toBe(true);
      expect(car.seg).toBe(fresh.segments[0]);
      const gap = kerbGap(fresh, car);
      expect(gap).toBeGreaterThanOrEqual(0.2);
      expect(gap).toBeLessThanOrEqual(0.8);
      expect(Math.abs(doorOff(car, p.poleAt[1]))).toBeLessThanOrEqual(0.6);
      for (let i = 0; i < 60 * 150 && !pilot.finished; i++) step(ai);
      // On to the terminus, called there too.
      expect(pilot.calls.map((c) => c.stopIndex)).toEqual([1, 2]);
      expect(pilot.finished).toBe(true);
    } finally {
      world.free();
    }
  });
});

describe("the car behind a bus at its stop", () => {
  // A one-way street: on a two-way one placeCar picks the direction from its serial (traffic-ai.ts),
  // and the first version of this test had its sedan drive away south, 88 m from the bus (review).
  // Two lanes each way (pulled in 2.15 m) leave a car stopped right behind it no room to pull out
  // past it (it moves sideways only moving on): it waits, as on one lane.
  it.each([1, 2])(
    "follows it in and waits on the same line at least 1 m behind its rear until it is back in its lane (one-way, %s lanes)",
    (lanes) => {
      const t = traffic(street(24, 600, 1), lanes);
      try {
        const seg = t.graph.segments[0];
        const p = pattern([5, 200, 560], carriagewayWidth(seg) / 2);
        const pilot = new BusPilot(
          pilotWorld(p, () => t.graph),
          trip(p, calledTrip(1)),
          40,
        );
        const car = adoptBus(t.ai, seg, 40, pilot);
        t.ai.placeCar(seg, 12, 8);
        step(t.ai);
        type Car = { object: Object3D; half: number; speed: number; dir: number; s: number };
        const inside = t.ai as unknown as { cars: Car[] };
        const sedan = inside.cars.find((c) => c.object !== car.object)!;
        // It goes the bus's way, behind it.
        expect(sedan.dir).toBe(1);
        expect(sedan.s).toBeLessThan(car.s);
        const north = Math.sign(t.graph.sample(seg, seg.length).pos.z - t.graph.sample(seg, 0).pos.z);
        const least: Record<string, number> = {};
        let stoodBehind = false;
        let wasCalling = false;
        let backIn = 0;
        for (let i = 0; i < 60 * 120 && backIn < 60 * 3; i++) {
          step(t.ai);
          const s = pilot.stopState;
          const phase = s.stage ?? (wasCalling ? "leaving" : "cruise");
          if (s.stage !== null) wasCalling = true;
          const clear = north * (car.object.position.z - sedan.object.position.z) - car.half - sedan.half;
          least[phase] = Math.min(least[phase] ?? Infinity, clear);
          if (s.stage === "standing" && sedan.speed < 0.05) stoodBehind = true;
          if (phase === "leaving" && s.signal === null) backIn++;
        }
        expect(stoodBehind).toBe(true);
        expect(backIn).toBeGreaterThan(0);
        for (const phase of ["standing", "closing", "signalling", "leaving"]) {
          expect(least[phase], phase).toBeGreaterThanOrEqual(1);
        }
      } finally {
        t.world.free();
      }
    },
  );

  it("follows it in at least 1 m behind its rear, then goes by it while it stands, its body at least 0.5 m off the bus's (one-way, 3 lanes, pulled in 3 m)", () => {
    const t = traffic(street(24, 600, 1), 3);
    try {
      const seg = t.graph.segments[0];
      const p = pattern([5, 200, 560], carriagewayWidth(seg) / 2);
      const pilot = new BusPilot(
        pilotWorld(p, () => t.graph),
        trip(p, calledTrip(1)),
        40,
      );
      const car = adoptBus(t.ai, seg, 40, pilot);
      t.ai.placeCar(seg, 12, 8);
      step(t.ai);
      type Car = { object: Object3D; half: number; speed: number; dir: number; s: number; vehicle: null };
      const inside = t.ai as unknown as { cars: Car[] };
      const sedan = inside.cars.find((c) => c.object !== car.object)!;
      expect(sedan.dir).toBe(1);
      expect(sedan.s).toBeLessThan(car.s);
      const north = Math.sign(t.graph.sample(seg, seg.length).pos.z - t.graph.sample(seg, 0).pos.z);
      let leastComingIn = Infinity;
      let leastBody = Infinity;
      let byWhileStanding = false;
      let hasStood = false;
      for (let i = 0; i < 60 * 90; i++) {
        step(t.ai);
        const stage = pilot.stopState.stage;
        const ahead = north * (sedan.object.position.z - car.object.position.z);
        const isComingIn = !hasStood && (stage === null || stage === "approach");
        if (isComingIn) leastComingIn = Math.min(leastComingIn, -ahead - car.half - sedan.half);
        leastBody = Math.min(leastBody, bodyGap(boxOf(car), boxOf(sedan)));
        if (stage === "standing") hasStood = true;
        if (stage === "standing" && ahead > car.half + sedan.half) byWhileStanding = true;
        const isOff = hasStood && stage === null;
        if (isOff) break;
      }
      expect(hasStood).toBe(true);
      expect(leastComingIn).toBeGreaterThanOrEqual(1);
      expect(byWhileStanding).toBe(true);
      expect(leastBody).toBeGreaterThanOrEqual(0.5);
    } finally {
      t.world.free();
    }
  });
});

describe("B3's rule for the bicycles against a car parked just past them (weighRider's isParkedInLane)", () => {
  it("does not hold a car behind a bus at its stop: it still goes by it while it stands (one-way, 3 lanes, pulled in 3 m; the rule's look stubbed to find a parked car)", () => {
    const t = traffic(street(24, 600, 1), 3);
    try {
      const seg = t.graph.segments[0];
      const p = pattern([5, 200, 560], carriagewayWidth(seg) / 2);
      const pilot = new BusPilot(
        pilotWorld(p, () => t.graph),
        trip(p, calledTrip(1)),
        40,
      );
      const car = adoptBus(t.ai, seg, 40, pilot);
      // As if a car stood parked in the lane just past the bus, whatever the traffic parked there.
      (t.ai as unknown as { isParkedInLane: () => boolean }).isParkedInLane = () => true;
      t.ai.placeCar(seg, 12, 8);
      step(t.ai);
      type Car = { object: Object3D; half: number; speed: number; dir: number; s: number; vehicle: null };
      const inside = t.ai as unknown as { cars: Car[] };
      const sedan = inside.cars.find((c) => c.object !== car.object)!;
      const north = Math.sign(t.graph.sample(seg, seg.length).pos.z - t.graph.sample(seg, 0).pos.z);
      let byWhileStanding = false;
      let hasStood = false;
      for (let i = 0; i < 60 * 90; i++) {
        step(t.ai);
        const stage = pilot.stopState.stage;
        const ahead = north * (sedan.object.position.z - car.object.position.z);
        if (stage === "standing") hasStood = true;
        if (stage === "standing" && ahead > car.half + sedan.half) byWhileStanding = true;
        if (hasStood && stage === null) break;
      }
      expect(hasStood).toBe(true);
      expect(byWhileStanding).toBe(true);
    } finally {
      t.world.free();
    }
  });
});

describe("a bus that stood before it had pulled in all the way", () => {
  // Put 8 m short of its first pole at rest (Transit puts a waiting trip short of its pole), it pulls
  // in over 8 m: its body stands 0.16 m off its lane while its pilot says 2.46 m. Moved back by all of
  // that, its spot in the others' looks was 2.3 m right of its lane, outside their 2.2 m, and a car
  // coming up drove through it.
  it("holds a car that comes up as it shuts its doors at least 1 m behind its rear until it is back in its lane, never touching it (one-way, 3 lanes)", () => {
    const t = traffic(street(24, 600, 1), 3);
    try {
      const seg = t.graph.segments[0];
      const p = pattern([100, 400, 560], carriagewayWidth(seg) / 2);
      const pilot = new BusPilot(
        pilotWorld(p, () => t.graph),
        trip(p, calledTrip(1)),
        92,
      );
      pilot.reference = { m: p.stopM[0], phase: "waiting" };
      const car = adoptBus(t.ai, seg, 92, pilot, 0);
      for (let i = 0; i < 60 * 20; i++) step(t.ai);
      expect(pilot.stopState.stage).toBe("standing");
      const laneLeft = laneCentreOffset(seg, 0, 1);
      // The body short of the pull-in by more than the look's 2.2 m.
      expect(pilot.stopState.shift - offLane(t.graph, car, laneLeft)).toBeGreaterThan(2.2);
      pilot.reference = { m: p.stopM[0], phase: "running" };
      t.ai.placeCar(seg, car.s - 35, 8);
      step(t.ai);
      type Car = { object: Object3D; half: number; speed: number; dir: number; s: number; vehicle: null };
      const inside = t.ai as unknown as { cars: Car[] };
      const sedan = inside.cars.find((c) => c.object !== car.object)!;
      expect(sedan.dir).toBe(1);
      const north = Math.sign(t.graph.sample(seg, seg.length).pos.z - t.graph.sample(seg, 0).pos.z);
      let leastClear = Infinity;
      let leastBody = Infinity;
      let stood = false;
      let backIn = 0;
      for (let i = 0; i < 60 * 40 && backIn < 60 * 3; i++) {
        step(t.ai);
        const clear = north * (car.object.position.z - sedan.object.position.z) - car.half - sedan.half;
        leastClear = Math.min(leastClear, clear);
        leastBody = Math.min(leastBody, bodyGap(boxOf(car), boxOf(sedan)));
        // It creeps up to its standstill behind the bus (0.08 m/s at the slowest).
        if (sedan.speed < 0.2) stood = true;
        const isBack = pilot.stopState.stage === null && Math.abs(offLane(t.graph, car, laneLeft)) < 0.3;
        if (isBack) backIn++;
      }
      expect(stood).toBe(true);
      expect(backIn).toBeGreaterThan(0);
      expect(leastClear).toBeGreaterThanOrEqual(1);
      expect(leastBody).toBeGreaterThan(0);
    } finally {
      t.world.free();
    }
  });

  // A running trip put 20 m short of the pole it calls at, at 6 m/s (Transit puts a bus where its
  // reference is): it pulls in over 20 m and stands with its body about 2.5 m short of its pull-in.
  // On main a sedan following it drove through it (0.92 m between their centres, triage of 2026-12-05).
  it("holds a car following it in at least 1 m behind its rear while it stands short of its pull-in, never touching it (one-way, 3 lanes, put 20 m short of its pole at 6 m/s)", () => {
    const t = traffic(street(24, 600, 1), 3);
    try {
      const seg = t.graph.segments[0];
      const p = pattern([5, 200, 560], carriagewayWidth(seg) / 2);
      const pilot = new BusPilot(
        pilotWorld(p, () => t.graph),
        trip(p, calledTrip(1)),
        180,
      );
      const car = adoptBus(t.ai, seg, 180, pilot, 6);
      t.ai.placeCar(seg, 145, 10);
      step(t.ai);
      type Car = { object: Object3D; half: number; speed: number; dir: number; s: number; vehicle: null };
      const inside = t.ai as unknown as { cars: Car[] };
      const sedan = inside.cars.find((c) => c.object !== car.object)!;
      expect(sedan.dir).toBe(1);
      const north = Math.sign(t.graph.sample(seg, seg.length).pos.z - t.graph.sample(seg, 0).pos.z);
      const laneLeft = laneCentreOffset(seg, 0, 1);
      let lag: number | null = null;
      let leastClear = Infinity;
      let leastBody = Infinity;
      let backIn = 0;
      for (let i = 0; i < 60 * 60 && backIn < 60 * 3; i++) {
        step(t.ai);
        const stage = pilot.stopState.stage;
        const isFirstStanding = stage === "standing" && lag === null;
        if (isFirstStanding) lag = pilot.stopState.shift - offLane(t.graph, car, laneLeft);
        const clear = north * (car.object.position.z - sedan.object.position.z) - car.half - sedan.half;
        leastClear = Math.min(leastClear, clear);
        leastBody = Math.min(leastBody, bodyGap(boxOf(car), boxOf(sedan)));
        const isBack = lag !== null && stage === null && Math.abs(offLane(t.graph, car, laneLeft)) < 0.3;
        if (isBack) backIn++;
      }
      // The body short of the pull-in by more than the look's 2.2 m.
      expect(lag).toBeGreaterThan(2.2);
      expect(backIn).toBeGreaterThan(0);
      expect(leastClear).toBeGreaterThanOrEqual(1);
      expect(leastBody).toBeGreaterThan(0);
    } finally {
      t.world.free();
    }
  });

  // Its lag is measured each frame before it drives, and in its first frame it has not been placed
  // yet: its body stands at the origin, a lane's width and its pull-in right of where it is put.
  it("is taken on its lane by the others' looks from its first frame when put pulled in on its pole, no lag read from before it was placed (one-way, 3 lanes)", () => {
    const t = traffic(street(24, 600, 1), 3);
    try {
      const seg = t.graph.segments[0];
      const p = pattern([100, 400, 560], carriagewayWidth(seg) / 2);
      const pilot = new BusPilot(
        pilotWorld(p, () => t.graph),
        trip(p, calledTrip(1)),
        p.stopM[0],
      );
      pilot.reference = { m: p.stopM[0], phase: "waiting" };
      const car = adoptBus(t.ai, seg, 100, pilot, 0);
      step(t.ai);
      const laneLeft = laneCentreOffset(seg, 0, 1);
      // Its body pulled in past the look's 2.2 m from its first frame (put out of view: no slide).
      expect(offLane(t.graph, car, laneLeft)).toBeGreaterThan(2.2);
      type Looks = { cars: Array<{ object: Object3D }>; laneSpot(o: unknown): Vector3 };
      const inside = t.ai as unknown as Looks;
      const self = inside.cars.find((c) => c.object === car.object)!;
      const spot = inside.laneSpot(self).clone();
      const on = t.graph.nearestOn(seg, spot);
      expect(Math.abs(on.lateral - laneLeft)).toBeLessThan(0.3);
    } finally {
      t.world.free();
    }
  });
});

/** A pilot that only drives on along its road at the traffic's pace: the lorry behind a bus. */
const onward: CarPilot = {
  next: () => null,
  cruise: (limit) => limit * 0.85,
  haltAhead: () => Infinity,
  shiftAt: () => 0,
};

/**
 * A body under the `onward` pilot: a 8 m × 2.49 m lorry (the widest the traffic has, as wide as the
 * bus) or a 4.6 m × 1.8 m car (one that cruises at 0.85 of the limit, steadier than a placed sedan).
 */
const driven = (behind: "lorry" | "car"): VehicleInstance =>
  ({
    object: new Group(),
    kind: "truck10t",
    length: behind === "lorry" ? 8 : 4.6,
    width: behind === "lorry" ? 2.49 : 1.8,
    height: 3,
    wheels: [],
    beacons: [],
    lamps: new Map(),
  }) as unknown as VehicleInstance;

/** A straight street: its width, one-way or not, its lanes each way and はみ出し禁止 (no crossing the centre). */
type FirstStopRoad = { width: number; oneway: 0 | 1; lanes: number; noOvertake?: boolean };

/**
 * A bus standing at its first stop 200 m up a straight street (put on its pole while its trip waits,
 * as 529 of 691 patterns are, or `shortM` m short of it), and every `every` s from `fromS` (0) until `untilS` something put
 * `behindM` m (100) behind it at 8 m/s: a sedan of the traffic's (placeCar) or a lorry. Its trip runs at `release` (a time, or so
 * long after the first one's nose came up to its rear); the run ends `afterS` later. `tailM`: a 4.6 m
 * car standing for good on the lane that far past the pole (the tail of a queue at a red light).
 * `aheadPoleM`: a second bus waiting at its own first pole that far past the first's, its trip running
 * with the first's (counted among the others, in `leastBody` too).
 * A two-way street is drawn north to south: a car the traffic puts on one goes the way its serial
 * picks, and here that is north, behind the bus (`wrongWay` counts the others). `leastCars`: the
 * least gap between the bodies of the others (the tail's too), the bus's left out.
 * `player`: where the player's car stands each frame (`s` along the bus's way, the bus at 600, and
 * `rightM` right of the traffic's line, heading the bus's way; null: off the road; the bus's pilot sees it
 * too, as Transit gives it the player's car), told the time, the first car's nose
 * short of the bus's rear (m; negative: past it) and its centre's `s` (null: no car yet); `leastPlayer`: the least gap
 * between its body (CAR_HALF, 1.84 × 4.3 m) and any other's. `standAs`: there instead as the robotaxi
 * (extraObstacles), or as a 4.6 m car of the traffic's standing under a pilot that far right of the
 * line (put where `player` first puts it). `busGoneS`: how long after its trip ran the bus was 30 m on
 * from where it stood (s; null: never).
 */
function firstStopRun(
  road: FirstStopRoad,
  o: {
    release: { atS: number } | { afterNoseS: number };
    afterS: number;
    untilS: number;
    every?: number;
    fromS?: number;
    behindM?: number;
    behind?: "sedan" | "lorry" | "car";
    shortM?: number;
    tailM?: number;
    aheadPoleM?: number;
    player?: (at: { tS: number; toTail: number | null; firstS: number | null }) => {
      s: number;
      rightM: number;
    } | null;
    standAs?: "robotaxi" | "car";
  },
) {
  const south = 35.68 - 400 * LAT;
  const north = 35.68 + 600 * LAT;
  const isTwoWay = road.oneway === 0;
  const coords = isTwoWay ? [139.76, north, 139.76, south] : [139.76, south, 139.76, north];
  const t = traffic([{ coords, width: road.width, kind: "local", oneway: road.oneway }], road.lanes);
  try {
    const seg = t.graph.segments[0];
    seg.noOvertake = road.noOvertake ?? false;
    const p = pattern([200, 400, 560], carriagewayWidth(seg) / 2);
    const short = o.shortM ?? 0;
    // The player's car as the bus's pilot sees it (第31条の2, as Transit gives it the player's car).
    let seen: YieldPlayer | null = null;
    const pilot = new BusPilot(
      pilotWorld(
        p,
        () => t.graph,
        () => seen,
      ),
      trip(p, calledTrip(1)),
      p.stopM[0] - short,
    );
    pilot.reference = { m: p.stopM[0], phase: "waiting" };
    const dir = isTwoWay ? -1 : 1;
    // 600 m along the road its way (from the south end): 200 m north.
    const bus = t.ai.adopt({ kind: "bus", seg, dir, s: 600 - short, speed: 0, pilot, loadSeed: 1 })!;
    pilot.car = bus;
    const aheadM = o.aheadPoleM ?? 0;
    const p2 =
      o.aheadPoleM === undefined ? null : pattern([200 + aheadM, 420, 570], carriagewayWidth(seg) / 2);
    const pilot2 =
      p2 === null
        ? null
        : new BusPilot(
            pilotWorld(p2, () => t.graph),
            trip(p2, calledTrip(1), "b2"),
            p2.stopM[0],
          );
    const hasSecond = p2 !== null && pilot2 !== null;
    if (hasSecond) {
      pilot2.reference = { m: p2.stopM[0], phase: "waiting" };
      pilot2.car = t.ai.adopt({
        kind: "bus",
        seg,
        dir,
        s: 600 + aheadM,
        speed: 0,
        pilot: pilot2,
        loadSeed: 5,
      })!;
    }
    const tail =
      o.tailM === undefined
        ? null
        : t.ai.adopt({
            kind: "truck10t",
            seg,
            dir,
            s: 600 + o.tailM,
            speed: 0,
            pilot: { ...onward, cruise: () => 0 },
            loadSeed: 3,
            vehicle: driven("car"),
          });
    type Car = {
      id: number;
      object: Object3D;
      half: number;
      speed: number;
      dir: number;
      s: number;
      vehicle: null;
    };
    const inside = t.ai as unknown as { cars: Car[] };
    // The player's car on the road, as sideRun puts it (the bus's way is north either way it is drawn).
    const origin = at([0, 0]);
    const east = at([1, 0]).sub(origin).normalize();
    const northward = at([0, 1]).sub(origin).normalize();
    const lineEast = -laneCentreOffset(seg, 0, 1);
    const playerAt = new Vector3();
    const far = new Vector3(900, 0, 900);
    const playerYaw = Math.atan2(northward.x, northward.z);
    let leastPlayer = Infinity;
    let busGoneS: number | null = null;
    const every = o.every ?? 6;
    let releaseAt = "atS" in o.release ? Math.round(60 * o.release.atS) : null;
    let put = 0;
    let leastBody = Infinity;
    let leastCars = Infinity;
    let stoodBehind = 0;
    let fastestBeside = 0;
    const wentBy = new Set<number>();
    const wrongWay = new Set<number>();
    // Short of its rear when its doors began to shut, and past its front before it left its stop.
    const behindThen = new Set<number>();
    const cutBy = new Set<number>();
    let stander: AdoptedCar | null = null;
    for (let i = 0; i < 60 * 180; i++) {
      const isOver = releaseAt !== null && i >= releaseAt + 60 * o.afterS;
      if (isOver) break;
      const sinceFirst = i - Math.round(60 * (o.fromS ?? 0));
      const isPutting = sinceFirst >= 0 && sinceFirst % Math.round(60 * every) === 0 && i < 60 * o.untilS;
      if (isPutting) {
        put++;
        // The bus is 600 m along the road from its start either way it is drawn.
        const putAt = 600 - (o.behindM ?? 100);
        if (o.behind === "lorry" || o.behind === "car") {
          t.ai.adopt({
            kind: "truck10t",
            seg,
            dir,
            s: putAt,
            speed: 8,
            pilot: onward,
            loadSeed: 2,
            vehicle: driven(o.behind),
          });
        } else {
          // placeCar takes `s` along the segment as drawn, not the car's way (north to south on a
          // two-way street). Only the 100 m behind of before was the same either way: 500 m is the
          // middle of the 1000 m road (PR review of 2026-12-06).
          t.ai.placeCar(seg, isTwoWay ? seg.length - putAt : putAt, 8);
        }
      }
      if (i === releaseAt) {
        pilot.reference = { m: p.stopM[0], phase: "running" };
        if (hasSecond) pilot2.reference = { m: p2.stopM[0], phase: "running" };
        for (const c of inside.cars) if (c.s + c.half < bus.s - bus.half) behindThen.add(c.id);
      }
      const first = inside.cars.find(
        (c) => c.object !== bus.object && c.object !== tail?.object && c.object !== stander?.object,
      );
      const toTail = first ? bus.s - bus.half - (first.s + first.half) : null;
      const where = o.player?.({ tS: i / 60, toTail, firstS: first?.s ?? null }) ?? null;
      if (where) {
        playerAt
          .copy(origin)
          .addScaledVector(east, lineEast + where.rightM)
          .addScaledVector(northward, where.s - 400);
      }
      const isPlayer = where !== null && o.standAs === undefined;
      seen = isPlayer ? { x: playerAt.x, z: playerAt.z, fx: northward.x, fz: northward.z, speed: 0 } : null;
      t.ai.extraObstacles = where !== null && o.standAs === "robotaxi" ? [playerAt] : [];
      const isStanderDue = where !== null && o.standAs === "car" && stander === null;
      if (isStanderDue) {
        const pilotStand: CarPilot = { ...onward, cruise: () => 0, shiftAt: () => -where.rightM };
        stander = t.ai.adopt({
          kind: "truck10t",
          seg,
          dir,
          s: where.s,
          speed: 0,
          pilot: pilotStand,
          loadSeed: 6,
          vehicle: driven("car"),
        });
      }
      t.ai.update(1 / 60, new Vector3(), isPlayer ? playerAt : far, northward, 0);
      const isWaiting = pilot.stopState.stage === "standing";
      const isReleased = releaseAt !== null && i >= releaseAt;
      const isGone = isReleased && busGoneS === null && bus.s > 600 - short + 30;
      if (isGone && releaseAt !== null) busGoneS = (i - releaseAt) / 60;
      const playerBox: Box | null =
        where && o.standAs !== "car"
          ? { x: playerAt.x, z: playerAt.z, yaw: playerYaw, hw: 0.92, hl: 2.15 }
          : null;
      let standing = 0;
      for (const c of inside.cars) {
        if (c.object === bus.object) continue;
        for (const d of inside.cars) {
          const isPair = d.id > c.id && d.object !== bus.object;
          if (isPair) leastCars = Math.min(leastCars, bodyGap(boxOf(c), boxOf(d)));
        }
        if (c.object === tail?.object || c.object === stander?.object) continue;
        if (c.dir !== dir) {
          wrongWay.add(c.id);
          continue;
        }
        if (playerBox) leastPlayer = Math.min(leastPlayer, bodyGap(boxOf(c), playerBox));
        leastBody = Math.min(leastBody, bodyGap(boxOf(bus), boxOf(c)));
        const isBeside = Math.abs(c.s - bus.s) < c.half + bus.half;
        if (isWaiting && isBeside) fastestBeside = Math.max(fastestBeside, c.speed);
        if (c.speed < 0.05 && c.s < bus.s) standing++;
        const isPast = c.s - c.half > bus.s + bus.half;
        if (isPast && !isReleased) wentBy.add(c.id);
        if (isPast && behindThen.has(c.id) && pilot.stopState.stage !== null) cutBy.add(c.id);
        const isNoseUp = c.s + c.half >= bus.s - bus.half;
        if (releaseAt === null && isNoseUp && "afterNoseS" in o.release) {
          releaseAt = i + 1 + Math.round(60 * o.release.afterNoseS);
        }
      }
      if (isWaiting) stoodBehind = Math.max(stoodBehind, standing);
    }
    const isOff = pilot.stopState.stage === null && pilot.calls.length === 1;
    return {
      put,
      leastBody,
      leastCars,
      stoodBehind,
      fastestBeside,
      wentBy: wentBy.size,
      cutBy: cutBy.size,
      wrongWay: wrongWay.size,
      isOff,
      leastPlayer,
      busGoneS,
    };
  } finally {
    t.world.free();
  }
}

describe("a bus waiting at its first stop and what comes up behind it", () => {
  // Most shapes begin at their first pole, and a trip waits there with its doors open up to 120 s
  // (schedule.ts BEFORE_START_S): taken in on the same line, every car behind it stood the whole wait.
  // `least`: the gap kerbPass passes at there (SLOW_LEAST_GAP 0.5 m, or YIELD_PASS's 0.2 m at 10 km/h
  // where the side is too narrow for 0.5 m and the centre may not be crossed).
  it.each([
    ["one-way, 2 lanes (pulled in 2.15 m)", { width: 24, oneway: 1, lanes: 2 }, 0.5, false],
    ["one-way, 3 lanes (3 m)", { width: 24, oneway: 1, lanes: 3 }, 0.5, false],
    ["two-way 14 m, within its side (2.16 m)", { width: 24, oneway: 0, lanes: 2 }, 0.5, false],
    // The bus standing at its stop yields, as a rider that stopped at the edge (第27条第2項's YIELD_PASS).
    [
      "two-way 10.25 m with はみ出し禁止, creeping by at 10 km/h (1.22 m)",
      { width: 10.25, oneway: 0, lanes: 2, noOvertake: true },
      0.2,
      true,
    ],
  ] as Array<[string, FirstStopRoad, number, boolean]>)(
    "lets every car by while it waits, none standing behind it (%s)",
    (_name, road, least, isCreep) => {
      const run = firstStopRun(road, { release: { atS: 60 }, afterS: 0, untilS: 40 });
      expect(run.wrongWay).toBe(0);
      expect(run.put).toBe(7);
      expect(run.wentBy).toBe(run.put);
      expect(run.stoodBehind).toBe(0);
      expect(run.leastBody).toBeGreaterThanOrEqual(least);
      if (isCreep) expect(run.fastestBeside).toBeLessThanOrEqual(10 / 3.6 + 0.01);
    },
    30_000,
  );

  // Going by it 2.7–3.4 m out (across the centre of a two-way 7.5 m street, or past a bus standing in
  // its lane), a car that came up to a queue's tail past the stop stood out of the looks' 2.2 m, and the
  // bus pulling out and the cars behind drove into it (PR review of 2026-12-05): they wait, as before.
  it.each([
    ["one-way, 1 lane (4.25 m, pulled in 0.53 m): no room to go by", { width: 24, oneway: 1, lanes: 1 }, 0],
    [
      "two-way 7.5 m (pulled in 0.53 m): 2.7–3 m out across the centre",
      { width: 24, oneway: 0, lanes: 1 },
      0,
    ],
    ["one-way, 2 lanes, standing in its lane 8 m short of its pole", { width: 24, oneway: 1, lanes: 2 }, 8],
    ["one-way, 3 lanes, standing in its lane 8 m short of its pole", { width: 24, oneway: 1, lanes: 3 }, 8],
    // Within the looks' 2.2 m but past the 2 m kept 0.2 m inside it (STANDING_PASS_MAX_SHIFT_M): with
    // 2.3 m every sedan went by. A 10.25 m carriageway lets them by 2.00 m out.
    ["two-way 10 m, 2 lanes each way: 2.06 m out within its side", { width: 10, oneway: 0, lanes: 2 }, 0],
  ] as Array<[string, FirstStopRoad, number]>)(
    "keeps them behind it at least 1 m off where going by would take them more than 2 m out, near or past the looks' band (%s)",
    (_name, road, shortM) => {
      const run = firstStopRun(road, { release: { atS: 60 }, afterS: 0, untilS: 40, shortM });
      expect(run.wrongWay).toBe(0);
      expect(run.wentBy).toBe(0);
      expect(run.stoodBehind).toBeGreaterThanOrEqual(3);
      expect(run.leastBody).toBeGreaterThanOrEqual(1);
    },
    30_000,
  );

  // A car standing 24 or 40 m past the pole from the start (the tail of a queue at a red light), a car
  // every 6 s; the bus leaves at 60 s and the run goes on 30 s. Where going by keeps a car within the
  // looks' band (one-way 2 lanes on its pole, two-way 10.25 m creeping by) they still go by; where it
  // would not, they wait. Without STANDING_PASS_MAX_SHIFT_M the cars went 1.67 m into one another and
  // 1.26 m into the bus on two-way 7.5 m.
  const tails: Array<[string, "sedan" | "lorry" | "car", number, FirstStopRoad, number, boolean]> = [];
  const tailRoads: Array<[string, "sedan" | "lorry" | "car", FirstStopRoad, number, boolean]> = [
    ["two-way 7.5 m", "lorry", { width: 24, oneway: 0, lanes: 1 }, 0, false],
    ["two-way 7.5 m", "car", { width: 24, oneway: 0, lanes: 1 }, 0, false],
    ["one-way, 2 lanes, 8 m short of its pole", "sedan", { width: 24, oneway: 1, lanes: 2 }, 8, false],
    ["one-way, 3 lanes, 8 m short of its pole", "sedan", { width: 24, oneway: 1, lanes: 3 }, 8, false],
    ["one-way, 2 lanes, on its pole", "sedan", { width: 24, oneway: 1, lanes: 2 }, 0, true],
    [
      "two-way 10.25 m with はみ出し禁止, creeping by",
      "sedan",
      { width: 10.25, oneway: 0, lanes: 2, noOvertake: true },
      0,
      true,
    ],
  ];
  for (const [name, behind, road, shortM, goesBy] of tailRoads)
    for (const tailM of [24, 40]) tails.push([name, behind, tailM, road, shortM, goesBy]);
  it.each(tails)(
    "keeps 0.2 m off what goes by it and the cars 1 m apart with a queue's tail past its stop (%s, a %s, the tail %s m past the pole)",
    (_name, behind, tailM, road, shortM, goesBy) => {
      const run = firstStopRun(road, { release: { atS: 60 }, afterS: 30, untilS: 40, behind, shortM, tailM });
      expect(run.wrongWay).toBe(0);
      expect(run.isOff).toBe(true);
      if (goesBy) expect(run.wentBy).toBeGreaterThanOrEqual(1);
      else expect(run.wentBy).toBe(0);
      expect(run.leastBody).toBeGreaterThanOrEqual(0.2);
      expect(run.leastCars).toBeGreaterThanOrEqual(1);
    },
    30_000,
  );

  // When its trip starts it shuts its doors and signals right: its flag comes down, a car coming up
  // stays behind it and one beside it goes on by without moving back left until it is past. Its start
  // is swept every 0.2 s over the first car's whole pass, from its nose at the bus's rear (a creep at
  // 10 km/h takes about 9 s; its flag taken down 9–9.4 s in, the car moved back left into the bus's
  // front corner while still beside it, 0.03 m into it, until riderSights kept the bus for it).
  const sweep: Array<[string, "sedan" | "lorry" | "car", number, FirstStopRoad]> = [];
  const roads: Array<[string, "sedan" | "lorry" | "car", number, FirstStopRoad]> = [
    ["one-way, 2 lanes", "lorry", 8, { width: 24, oneway: 1, lanes: 2 }],
    [
      "two-way 10.25 m with はみ出し禁止, creeping by",
      "sedan",
      14,
      { width: 10.25, oneway: 0, lanes: 2, noOvertake: true },
    ],
    [
      "two-way 11.75 m with はみ出し禁止, creeping by",
      "lorry",
      14,
      { width: 11.75, oneway: 0, lanes: 2, noOvertake: true },
    ],
  ];
  for (const [name, behind, upTo, road] of roads)
    for (let k = 0; k <= upTo * 5; k++) sweep.push([name, behind, k / 5, road]);
  it.each(sweep)(
    "as its trip starts, comes no nearer than 0.2 m to what goes by and lets none by that was not beside it yet (%s, a %s, %s s after its nose came up)",
    (_name, behind, afterNoseS, road) => {
      // A car every 2 s from 20 s: its dwell (8–20 s) is over, so its doors shut as soon as its trip runs,
      // and the next car comes up while one is still beside it.
      const run = firstStopRun(road, {
        release: { afterNoseS },
        afterS: 10,
        fromS: 20,
        untilS: 50,
        every: 2,
        behind,
      });
      expect(run.wrongWay).toBe(0);
      expect(run.isOff).toBe(true);
      // The narrowest gap kerbPass lets a car by at (YIELD_PASS 0.2 m).
      expect(run.leastBody).toBeGreaterThanOrEqual(0.2);
      // None not yet beside it as its doors began to shut went by it before it left (第31条の2).
      expect(run.cutBy).toBe(0);
    },
    30_000,
  );

  // A car out to go by it, or dropping back from it, when its doors began to shut (its nose short of
  // the bus's rear): taken out of that car's sights, it went back toward its line and touched the bus
  // (−0.027 m at 31.9 s). Its start swept over one gap between the cars, every 0.1 s. Such a car that
  // can no longer stop at ease may still go on by it (第31条の2's exception for a sudden change).
  const starts: number[] = [];
  for (let k = 0; k <= 60; k++) starts.push(30 + k / 10);
  it.each(starts)(
    "keeps a car that was out to go by it or dropping back 0.2 m off as its trip starts (two-way 11.75 m with はみ出し禁止, a 4.6 m car every 6 s from 195 m back, starting at %s s)",
    (atS) => {
      const road: FirstStopRoad = { width: 11.75, oneway: 0, lanes: 2, noOvertake: true };
      const run = firstStopRun(road, {
        release: { atS },
        afterS: 14,
        untilS: 60,
        behindM: 195,
        behind: "car",
      });
      expect(run.wrongWay).toBe(0);
      expect(run.isOff).toBe(true);
      expect(run.leastBody).toBeGreaterThanOrEqual(0.2);
    },
    60_000,
  );

  // A second bus waiting 14 m past it: a car creeping by it weighs the one ahead too, and its last
  // decision (kerb.last) is then on that one. Both trips start together while the car is beside the
  // first: kept by its latch alone, the first stays in its sights. Without the latch the car moved
  // back to its line beside the first's front, 0.21 m into it. Swept over one car's pass, every 0.25 s.
  const together: number[] = [];
  for (let k = 0; k <= 15; k++) together.push(37.5 + k / 4);
  it.each(together)(
    "keeps a car beside it 0.2 m off as its trip and that of a bus waiting 14 m past it start together (two-way 10.25 m with はみ出し禁止, a 4.6 m car every 2 s from 20 s, starting at %s s)",
    (atS) => {
      const road: FirstStopRoad = { width: 10.25, oneway: 0, lanes: 2, noOvertake: true };
      const run = firstStopRun(road, {
        release: { atS },
        afterS: 16,
        fromS: 20,
        untilS: 60,
        every: 2,
        behind: "car",
        aheadPoleM: 14,
      });
      expect(run.wrongWay).toBe(0);
      expect(run.isOff).toBe(true);
      // Cars crept by it while it waited (none waiting behind would keep it trivially apart).
      expect(run.fastestBeside).toBeGreaterThan(0);
      expect(run.leastBody).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );
});

describe("a bus coming up behind a bus waiting at its first stop", () => {
  // Its own pole 24 m past the first's: going by the first by kerbPass, it pulled in for its own stop
  // while still beside it and went 1.68 m into it (one-way, 3 lanes; PR review of 2026-12-05).
  it("waits behind it at least 1 m off its body while it stands, then calls at its own pole once it has gone (one-way, 3 lanes, its pole 24 m past the first's)", () => {
    const south = 35.68 - 400 * LAT;
    const north = 35.68 + 600 * LAT;
    const t = traffic([{ coords: [139.76, south, 139.76, north], width: 24, kind: "local", oneway: 1 }], 3);
    try {
      const seg = t.graph.segments[0];
      const kerb = carriagewayWidth(seg) / 2;
      // The owner's view of the other buses (Transit's busAhead).
      const buses: AdoptedCar[] = [];
      const world = (p: Pattern): PilotWorld => ({
        ...pilotWorld(p, () => t.graph),
        busAhead: (car, withinM) => {
          const at = { x: car.object.position.x, z: car.object.position.z, yaw: car.object.rotation.y };
          return buses.some((o) => {
            const q = o.object.position;
            return o !== car && isAheadOnLine(at, { x: q.x, z: q.z, yaw: o.object.rotation.y }, withinM);
          });
        },
      });
      // The first waits on its pole 200 m up the street (600 m along the road from its south end).
      const p = pattern([200, 400, 560], kerb);
      const first = new BusPilot(world(p), trip(p, calledTrip(1), "b1"), p.stopM[0]);
      first.reference = { m: p.stopM[0], phase: "waiting" };
      const firstCar = adoptBus(t.ai, seg, 600, first, 0);
      buses.push(firstCar);
      // The second comes up from 100 m behind at 8 m/s, to call at its pole 24 m past the first's.
      const p2 = pattern([5, 224, 560], kerb);
      const fromM = (100 / 600) * (cumulativeM(p2.points).at(-1) ?? 0);
      const second = new BusPilot(world(p2), trip(p2, calledTrip(1), "b2"), fromM);
      let secondCar: AdoptedCar | null = null;
      let leastBody = Infinity;
      let wentByStanding = false;
      for (let i = 0; i < 60 * 120 && second.calls.length === 0; i++) {
        if (i === 60 * 5) {
          secondCar = adoptBus(t.ai, seg, 500, second, 8);
          buses.push(secondCar);
        }
        if (i === 60 * 30) first.reference = { m: p.stopM[0], phase: "running" };
        step(t.ai);
        if (!secondCar) continue;
        leastBody = Math.min(leastBody, bodyGap(boxOf(firstCar), boxOf(secondCar)));
        const isFirstStanding = first.stopState.stage === "standing";
        if (isFirstStanding && secondCar.s > firstCar.s) wentByStanding = true;
      }
      expect(wentByStanding).toBe(false);
      expect(leastBody).toBeGreaterThanOrEqual(1);
      expect(second.calls).toHaveLength(1);
      expect(second.calls[0].stopIndex).toBe(1);
      expect(second.calls[0].queued).toBe(false);
      expect(Math.abs(second.calls[0].doorOffM)).toBeLessThanOrEqual(0.6);
    } finally {
      t.world.free();
    }
  }, 30_000);
});

describe("a bus waiting at its first stop with the player's car standing about it", () => {
  // The player's car standing for good in the next lane 12 m past the bus (2.4 or 3.2 m right of the
  // traffic's line), a car every 5 s until 22 s, the trip running at 25 s. Going by, the cars came up
  // to it and stood beside the bus, and the bus could not pull out past them: 300 s on, the bus and
  // 4–5 cars still stood (PR review of 2026-12-06). They wait behind the bus, as on main, and it goes
  // (on three lanes, 3.2 m right is clear of a pass 0.2–0.56 m out: they go by, 0.48 m off it).
  // 30 m past the bus, the cars that went by came up to it with their bodies still out and stood
  // behind it (the look reaches right as far as the body is out), and the bus behind them.
  const roads: Array<[string, FirstStopRoad]> = [
    ["two-way 14 m", { width: 24, oneway: 0, lanes: 2 }],
    ["one-way, 2 lanes", { width: 24, oneway: 1, lanes: 2 }],
    ["one-way, 3 lanes", { width: 24, oneway: 1, lanes: 3 }],
  ];
  const past: Array<[string, "sedan" | "lorry", number, number, FirstStopRoad]> = [];
  for (const [name, road] of roads)
    for (const behind of ["sedan", "lorry"] as const) {
      for (const rightM of [2.4, 3.2]) past.push([name, behind, 12, rightM, road]);
      past.push([name, behind, 30, 2.4, road]);
    }
  // A sedan going by 2.05 m out on two-way 10.25 m is the slowest back to its line (its body within
  // 0.1 m of it 51 m past the bus): 45 m past, WAY_BACK_M's 35 m still takes the player's car in.
  past.push(["two-way 10.25 m", "sedan", 45, 2.4, { width: 10.25, oneway: 0, lanes: 2 }]);
  it.each(past)(
    "is 30 m on within 60 s of its trip running and the cars 0.2 m off the player's car standing past it (%s, a %s, %s m past, %s m right of the line)",
    (_name, behind, pastM, rightM, road) => {
      const run = firstStopRun(road, {
        release: { atS: 25 },
        afterS: 60,
        untilS: 22,
        every: 5,
        behind,
        player: () => ({ s: 600 + pastM, rightM }),
      });
      expect(run.wrongWay).toBe(0);
      expect(run.busGoneS).not.toBeNull();
      expect(run.busGoneS!).toBeLessThanOrEqual(60);
      expect(run.leastPlayer).toBeGreaterThanOrEqual(0.2);
      expect(run.leastBody).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );

  // Any standing thing, not only the player's car: the robotaxi (extraObstacles: no speed known) and a
  // car of the traffic's under 1 m/s, 12 m past the bus and 2.4 m right of the line.
  it.each(["robotaxi", "car"] as const)(
    "is 30 m on within 60 s of its trip running with a %s standing 12 m past it (two-way 14 m, sedans)",
    (standAs) => {
      const run = firstStopRun(
        { width: 24, oneway: 0, lanes: 2 },
        {
          release: { atS: 25 },
          afterS: 60,
          untilS: 22,
          every: 5,
          player: () => ({ s: 612, rightM: 2.4 }),
          standAs,
        },
      );
      expect(run.wrongWay).toBe(0);
      expect(run.busGoneS).not.toBeNull();
      expect(run.busGoneS!).toBeLessThanOrEqual(60);
      expect(run.leastBody).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );

  // The player's car standing beside the bus (its centre at the bus's, 2.4 or 2.8 m right): a lorry
  // waiting behind it on its right went, as the trip ran, into its rear left corner (−0.58 to
  // −0.60 m at 2.4 m right, −0.22 m at 2.8 m; PR review of 2026-12-06). As on main, no nearer than
  // going by on its line (0.235 and 0.635 m), through the bus's 90 s of waiting for it (第31条の2's
  // YIELD_STANDING_S) and after it has gone.
  it.each([2.4, 2.8])(
    "keeps a lorry no nearer the player's car standing beside the bus than on its line once the trip runs (two-way 14 m, %s m right of the line)",
    (rightM) => {
      const run = firstStopRun(
        { width: 24, oneway: 0, lanes: 2 },
        {
          release: { atS: 25 },
          afterS: 110,
          untilS: 22,
          every: 5,
          behind: "lorry",
          player: () => ({ s: 600, rightM }),
        },
      );
      expect(run.wrongWay).toBe(0);
      expect(run.busGoneS).not.toBeNull();
      expect(run.leastPlayer).toBeGreaterThanOrEqual(rightM - 0.92 - 1.245 - 0.02);
    },
    30_000,
  );

  // The player's car standing beside the bus (2 m right, 3 m ahead of its centre) until 35 s, the trip
  // running at 20 s: a car stood beside the bus and went on as the bus pulled out, into its front
  // corner (−0.69 to −2.18 m; PR review of 2026-12-06). The cars wait behind the bus; it goes once
  // the player's car has.
  it.each(["car", "lorry"] as const)(
    "keeps a %s 0.2 m off as the bus pulls out after the player's car standing beside it has gone (two-way 14 m)",
    (behind) => {
      const run = firstStopRun(
        { width: 24, oneway: 0, lanes: 2 },
        {
          release: { atS: 20 },
          afterS: 40,
          untilS: 18,
          every: 5,
          behind,
          player: ({ tS }) => (tS < 35 ? { s: 603, rightM: 2 } : null),
        },
      );
      expect(run.wrongWay).toBe(0);
      expect(run.busGoneS).not.toBeNull();
      expect(run.leastBody).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );

  // Something comes to stand in the way out once a car is beside the bus (the player's car put 2 m
  // right, 7 or 10 m ahead of the first car once its nose is 1 m past the bus's rear, until 40 s), and
  // the trip runs at 25 s: the car stands beside the bus, and the bus waits for the player's car beside
  // it (第31条の2). Going on together once it had gone, the bus's front corner went into the car: on a
  // road crept by (two-way 10.25 m with はみ出し禁止) 0.12–0.56 m into it, with the rest of this
  // PR's rules in (the probe of 2026-12-06). The bus waits until the car is by.
  const late: Array<[string, "sedan" | "car" | "lorry", number, FirstStopRoad]> = [];
  for (const behind of ["sedan", "car"] as const)
    for (const aheadM of [7, 10])
      late.push([
        "two-way 10.25 m with はみ出し禁止, creeping by",
        behind,
        aheadM,
        { width: 10.25, oneway: 0, lanes: 2, noOvertake: true },
      ]);
  late.push(["two-way 14 m", "car", 10, { width: 24, oneway: 0, lanes: 2 }]);
  late.push(["one-way, 2 lanes", "lorry", 10, { width: 24, oneway: 1, lanes: 2 }]);
  it.each(late)(
    "does not pull out into a car standing beside it, held there by what came to stand past it (%s, a %s, %s m ahead of it)",
    (_name, behind, aheadM, road) => {
      let blockAt: number | null = null;
      const run = firstStopRun(road, {
        release: { atS: 25 },
        afterS: 45,
        untilS: 22,
        every: 5,
        behind,
        player: ({ tS, toTail, firstS }) => {
          const isDue = blockAt === null && toTail !== null && firstS !== null && toTail <= -1;
          if (isDue) blockAt = firstS + aheadM;
          return blockAt === null || tS >= 40 ? null : { s: blockAt, rightM: 2 };
        },
      });
      expect(blockAt).not.toBeNull();
      expect(run.wrongWay).toBe(0);
      expect(run.busGoneS).not.toBeNull();
      expect(run.leastBody).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );

  // The same, the player's car standing on for good (2.4 m right, 10 m ahead of the car beside the bus,
  // two-way 10.25 m with はみ出し禁止): the bus waits for the car beside it 90 s at most once that car
  // stands (BESIDE_AT_REST_S, as for the player's car at rest), then pulls out past it. Held for good,
  // it stood at its stop for good (300 s, the probe of 2026-12-06).
  it.each(["sedan", "car"] as const)(
    "pulls out past a %s standing beside it for good once it has waited 90 s (two-way 10.25 m with はみ出し禁止)",
    (behind) => {
      let blockAt: number | null = null;
      const run = firstStopRun(
        { width: 10.25, oneway: 0, lanes: 2, noOvertake: true },
        {
          release: { atS: 25 },
          afterS: 150,
          untilS: 22,
          every: 5,
          behind,
          player: ({ toTail, firstS }) => {
            const isDue = blockAt === null && toTail !== null && firstS !== null && toTail <= -1;
            if (isDue) blockAt = firstS + 10;
            return blockAt === null ? null : { s: blockAt, rightM: 2.4 };
          },
        },
      );
      expect(blockAt).not.toBeNull();
      expect(run.wrongWay).toBe(0);
      expect(run.busGoneS).not.toBeNull();
      expect(run.busGoneS!).toBeLessThanOrEqual(150);
      expect(run.leastBody).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );

  // The same, the player's car leaving 124–127 s on, about 4 s after the bus gave up on the car beside
  // it and pulled out past it: given up on, the car lets go of its decision on the bus (its latch, last
  // and dropping) and has the bus for the car in front. Still holding it, the car kept the shift it had
  // for the bus standing, went on at the creep's 10 km/h once the player's car had gone, did not take
  // the bus in, and ran into it standing 26–28 m on in its lane (up to 0.97 m, the fifth review).
  const leaving: Array<["sedan" | "car", number]> = [];
  for (const behind of ["sedan", "car"] as const)
    for (const leaveS of [124, 125, 126, 127]) leaving.push([behind, leaveS]);
  it.each(leaving)(
    "keeps a %s it gave up on beside it clear of it, the player's car leaving %s s on (two-way 10.25 m with はみ出し禁止)",
    (behind, leaveS) => {
      let blockAt: number | null = null;
      const run = firstStopRun(
        { width: 10.25, oneway: 0, lanes: 2, noOvertake: true },
        {
          release: { atS: 25 },
          afterS: 150,
          untilS: 22,
          every: 5,
          behind,
          player: ({ tS, toTail, firstS }) => {
            const isDue = blockAt === null && toTail !== null && firstS !== null && toTail <= -1;
            if (isDue) blockAt = firstS + 10;
            return blockAt === null || tS >= leaveS ? null : { s: blockAt, rightM: 2.4 };
          },
        },
      );
      expect(blockAt).not.toBeNull();
      expect(run.wrongWay).toBe(0);
      expect(run.busGoneS).not.toBeNull();
      expect(run.leastBody).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );

  // Something comes to stand on the way back once a car is beside the bus (the player's car put 2.4 m
  // right, 20 or 28 m past the bus, once the first car's nose is 1 m past its rear, until 40 s): kerb.shift
  // comes back at SHIFT_RATE and the body only as the car goes on, so its body is still out as it comes
  // up to it. The look reaching right as far as the body is out, it waits behind it until it has gone;
  // reaching only from where the shift puts it, it went by 0.26–0.41 m into it (the probe of 2026-12-06).
  const back: Array<[string, "sedan" | "lorry", number, FirstStopRoad]> = [
    ["two-way 14 m", "lorry", 628, { width: 24, oneway: 0, lanes: 2 }],
    ["two-way 10.25 m", "sedan", 620, { width: 10.25, oneway: 0, lanes: 2 }],
  ];
  it.each(back)(
    "keeps a car coming back to its line past the bus 0.2 m off the player's car that came to stand on its way (%s, a %s, its centre at %s)",
    (_name, behind, at, road) => {
      let isDue = false;
      const run = firstStopRun(road, {
        release: { atS: 45 },
        afterS: 20,
        untilS: 30,
        behind,
        player: ({ tS, toTail }) => {
          isDue ||= toTail !== null && toTail <= -1;
          return !isDue || tS >= 40 ? null : { s: at, rightM: 2.4 };
        },
      });
      expect(isDue).toBe(true);
      expect(run.wrongWay).toBe(0);
      expect(run.wentBy).toBeGreaterThanOrEqual(1);
      expect(run.leastPlayer).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );
});

/**
 * Where the player's car (or the robotaxi) is on the road of sideRun (null: off it), at `speed` (m/s)
 * the car's way; `backward`: heading the other way; `up`: that far above the road (m, a deck over it).
 */
type SidePlayer = { s: number; rightM: number; speed: number; backward?: boolean; up?: number } | null;

/**
 * A bus waiting at its first stop 200 m up a straight street (`road`: two-way 14 m by default, pulled
 * in 2.16 m; its trip does not run), one car put `behindM` (100) m behind it at 8 m/s (a sedan of the
 * traffic's, or a 4.6 m car or a lorry under `onward`), and each frame the player's car where `player`
 * puts it: `s` along the road the car's way (the bus at 600) and `rightM` right of the traffic's line,
 * heading the car's way at `speed`; `asObstacle`: there as the robotaxi instead (extraObstacles: no
 * heading nor speed). `band`: a 4.6 m car under a pilot that drives `band.rightM` right of the line,
 * put `band.behindM` behind the car when the car's centre is `band.whenM` short of the bus's, at the
 * car's speed + 2 m/s, released when it is `band.untilM` short. For `untilS` s.
 * Returns: the least gap between the car's and the player's bodies (CAR_HALF, 1.84 × 4.3 m); when the
 * car's rear went past the bus's front (s; null: never); how far right of its line the car was out at
 * most while the player's car (or the band's) was beside it or behind it within 25 m coming on at 1 m/s
 * or more (`outBeside`, `outBand`) and how many frames that was (`besideFrames`, `bandFrames`); how much
 * farther out it went while the player's car was so, from where it was when that began (`gainInRear`); the
 * least gap between the car's body and the bus's (`leastBus`); how far
 * behind the car's centre the player's car was when the car first moved out 0.05 m (null: never, or no
 * player then); and whether the car went the bus's way.
 */
function sideRun(o: {
  behind: "sedan" | "car" | "lorry";
  player: (car: { s: number; speed: number }, tS: number) => SidePlayer;
  untilS: number;
  road?: FirstStopRoad;
  behindM?: number;
  asObstacle?: boolean;
  band?: { rightM: number; behindM: number; whenM: number; untilM: number };
}) {
  const road = o.road ?? { width: 24, oneway: 0, lanes: 2 };
  const south = 35.68 - 400 * LAT;
  const north = 35.68 + 600 * LAT;
  const isTwoWay = road.oneway === 0;
  const coords = isTwoWay ? [139.76, north, 139.76, south] : [139.76, south, 139.76, north];
  const t = traffic([{ coords, width: road.width, kind: "local", oneway: road.oneway }], road.lanes);
  try {
    const seg = t.graph.segments[0];
    const p = pattern([200, 400, 560], carriagewayWidth(seg) / 2);
    const pilot = new BusPilot(
      pilotWorld(p, () => t.graph),
      trip(p, calledTrip(1)),
      p.stopM[0],
    );
    pilot.reference = { m: p.stopM[0], phase: "waiting" };
    // The bus's way is north: on a two-way street drawn north to south that is dir −1. `s` counts
    // from the south end (400 m south) either way.
    const dir = isTwoWay ? -1 : 1;
    const bus = t.ai.adopt({ kind: "bus", seg, dir, s: 600, speed: 0, pilot, loadSeed: 1 })!;
    pilot.car = bus;
    const origin = at([0, 0]);
    const east = at([1, 0]).sub(origin).normalize();
    const northward = at([0, 1]).sub(origin).normalize();
    const southward = northward.clone().negate();
    // The traffic's line, left (west) of the centreline.
    const lineEast = -laneCentreOffset(seg, 0, 1);
    const onRoad = (s: number, rightM: number) =>
      origin
        .clone()
        .addScaledVector(east, lineEast + rightM)
        .addScaledVector(northward, s - 400);
    const rightOf = (v: Vector3) => v.clone().sub(origin).dot(east) - lineEast;
    const putAt = 600 - (o.behindM ?? 100);
    // placeCar takes `s` along the segment as drawn, not the car's way.
    if (o.behind === "sedan") t.ai.placeCar(seg, isTwoWay ? seg.length - putAt : putAt, 8);
    else {
      const vehicle = driven(o.behind);
      t.ai.adopt({ kind: "truck10t", seg, dir, s: putAt, speed: 8, pilot: onward, loadSeed: 2, vehicle });
    }
    type Car = {
      object: Object3D;
      half: number;
      speed: number;
      s: number;
      dir: number;
      vehicle: { width: number } | null;
    };
    const inside = t.ai as unknown as { cars: Car[] };
    let car: Car | null = null;
    let band: AdoptedCar | null = null;
    let wasBand = false;
    let leastPlayer = Infinity;
    let wentAt: number | null = null;
    let outBeside = 0;
    let outBand = 0;
    let besideFrames = 0;
    let bandFrames = 0;
    let behindAtOut: number | null = null;
    let sAtOut: number | null = null;
    let gainInRear = 0;
    let outAtRear: number | null = null;
    let leastBus = Infinity;
    let isOutYet = false;
    const playerAt = new Vector3();
    const far = new Vector3(900, 0, 900);
    const yaw = Math.atan2(northward.x, northward.z);
    // Beside it (each body within a metre of the other's ends), or behind it within 25 m coming on.
    const isInRear = (behindBy: number, half: number, speed: number) =>
      Math.abs(behindBy) <= car!.half + half + 1 || (behindBy > 0 && behindBy <= 25 && speed >= 1);
    for (let i = 0; i < 60 * o.untilS; i++) {
      const tS = i / 60;
      const where = car ? o.player(car, tS) : null;
      if (where) playerAt.copy(onRoad(where.s, where.rightM)).setY(where.up ?? 0);
      const isPlayer = where !== null && !o.asObstacle;
      t.ai.extraObstacles = where !== null && o.asObstacle ? [playerAt] : [];
      const heading = where?.backward ? southward : northward;
      t.ai.update(1 / 60, new Vector3(), isPlayer ? playerAt : far, heading, isPlayer ? where.speed : 0);
      car ??= inside.cars.find((c) => c.object !== bus.object) ?? null;
      if (!car) continue;
      const toBus = bus.s - car.s;
      const b = o.band;
      const isBandDue = b !== undefined && !wasBand && toBus <= b.whenM;
      if (isBandDue) {
        const speed = car.speed + 2;
        const pilotBand: CarPilot = { ...onward, cruise: () => speed, shiftAt: () => -b.rightM };
        const vehicle = driven("car");
        band = t.ai.adopt({
          kind: "truck10t",
          seg,
          dir,
          s: car.s - b.behindM,
          speed,
          pilot: pilotBand,
          loadSeed: 4,
          vehicle,
        });
        wasBand = true;
      }
      if (b && band && toBus <= b.untilM) {
        t.ai.release(band);
        band = null;
      }
      const out = rightOf(car.object.position);
      leastBus = Math.min(leastBus, bodyGap(boxOf(bus), boxOf(car)));
      if (wentAt === null && car.s - car.half > bus.s + bus.half) wentAt = tS;
      if (band && isInRear(car.s - band.s, band.half, band.speed)) {
        bandFrames++;
        outBand = Math.max(outBand, out);
      }
      if (!isOutYet && out > 0.05) {
        isOutYet = true;
        behindAtOut = where ? car.s - where.s : null;
        sAtOut = car.s;
      }
      if (!where) {
        outAtRear = null;
        continue;
      }
      const box: Box = { x: playerAt.x, z: playerAt.z, yaw, hw: 0.92, hl: 2.15 };
      leastPlayer = Math.min(leastPlayer, bodyGap(boxOf(car), box));
      const isPlayerInRear = isInRear(car.s - where.s, 2.15, where.speed);
      if (isPlayerInRear) {
        besideFrames++;
        outBeside = Math.max(outBeside, out);
        outAtRear ??= out;
        gainInRear = Math.max(gainInRear, out - outAtRear);
      } else {
        outAtRear = null;
      }
    }
    const isRightWay = car !== null && car.dir === dir;
    return {
      leastPlayer,
      wentAt,
      outBeside,
      outBand,
      besideFrames,
      bandFrames,
      behindAtOut,
      sAtOut,
      gainInRear,
      leastBus,
      isRightWay,
    };
  } finally {
    t.world.free();
  }
}

/** The player's car kept `back` m behind the car's centre, `rightM` right of the line, at its speed, until `untilS`. */
const shadow =
  (rightM: number, back: number, untilS = Infinity) =>
  (car: { s: number; speed: number }, tS: number): SidePlayer =>
    tS < untilS ? { s: car.s - back, rightM, speed: car.speed } : null;

/**
 * The player's car put `back` m behind the car's centre, `rightM` right of the line, once the car's
 * centre is `startM` short of the bus's (at 600), and on at the car's speed then + `faster` m/s.
 */
function overtaking(rightM: number, back: number, startM: number, faster: number) {
  let from: { tS: number; s: number; speed: number } | null = null;
  return (car: { s: number; speed: number }, tS: number): SidePlayer => {
    const isDue = from === null && 600 - car.s <= startM;
    if (isDue) from = { tS, s: car.s - back, speed: car.speed + faster };
    if (!from) return null;
    return { s: from.s + from.speed * (tS - from.tS), rightM, speed: from.speed };
  };
}

/**
 * `first` until its rear is past the car's front, then, `delayS` later, a second car coming up 20 m
 * behind the car's centre, 2.4 m right of the line, at the car's speed + 4 m/s, and kept 3 m behind
 * its centre once there. It does not slow for the car (the test's: a real one would).
 */
function arrivingAfter(first: ReturnType<typeof overtaking>, delayS: number) {
  let dueAt: number | null = null;
  let s: number | null = null;
  let lastT = 0;
  return (car: { s: number; speed: number }, tS: number): SidePlayer => {
    const dt = tS - lastT;
    lastT = tS;
    const isSecond = dueAt !== null && tS >= dueAt;
    if (!isSecond) {
      const p = first(car, tS);
      // Its rear past the car's front (the car's half at most 4 m: the lorry's).
      const isPast = p !== null && dueAt === null && p.s - 2.15 > car.s + 4;
      if (isPast) dueAt = tS + delayS;
      return p;
    }
    const speed = car.speed + 4;
    s = s === null ? car.s - 20 : Math.min(s + speed * dt, car.s - 3);
    const isUp = s >= car.s - 3 - 1e-6;
    return { s, rightM: 2.4, speed: isUp ? car.speed : speed };
  };
}

/** Half the width of what sideRun puts behind the bus (m): a sedan without a model, the 4.6 m car, the lorry. */
const halfWidthOf = { sedan: 0.92, car: 0.9, lorry: 1.245 } as const;

describe("a car going by a bus waiting at its first stop, with a car on its right (two-way 14 m, pulled in 2.16 m)", () => {
  // Out to go by the bus (its pass 1.04–1.39 m, its body to 1.46 m), a car drove into the player's car beside or behind it on its
  // right: 0.54 m (sedan), 0.50 m (4.6 m car), 1.21 m (lorry) into it with the player's car 2.4 m
  // right of the line, 3 m behind the car's centre (PR review of 2026-12-06). It moves out only with
  // nothing there that it would cut into (第26条の2第2項), and keeps the gap it had on its line.
  const kept: Array<["sedan" | "car" | "lorry", number]> = [];
  for (const behind of ["sedan", "car", "lorry"] as const)
    for (const rightM of [2.4, 2.8]) kept.push([behind, rightM]);
  it.each(kept)(
    "stays on its line behind it while the player's car keeps beside it on its right (a %s, the player's car %s m right of the line, 3 m behind its centre, 25 s)",
    (behind, rightM) => {
      const run = sideRun({ behind, untilS: 25, player: shadow(rightM, 3) });
      expect(run.isRightWay).toBe(true);
      // The player's car was beside it all the way up to the bus and the 25 s.
      expect(run.besideFrames).toBeGreaterThanOrEqual(60 * 20);
      expect(run.outBeside).toBeLessThanOrEqual(0.05);
      expect(run.wentAt).toBeNull();
      expect(run.leastPlayer).toBeGreaterThanOrEqual(rightM - 0.92 - halfWidthOf[behind] - 0.01);
    },
    30_000,
  );

  // The edge of what it minds: its body out there, plus SLOW_LEAST_GAP (0.5 m). 3.2 m right, the
  // player's car's left side is 0.16–0.20 m inside it (it waits); 3.5 m right, 0.10–0.14 m outside (it
  // goes by, and as far off as that).
  it.each([
    ["sedan", 3.2, false],
    ["car", 3.2, false],
    ["sedan", 3.5, true],
    ["car", 3.5, true],
  ] as Array<["sedan" | "car", number, boolean]>)(
    "minds the player's car beside it only within 0.5 m of where its body would be out (a %s, %s m right of the line: goes by %s)",
    (behind, rightM, goesBy) => {
      const run = sideRun({ behind, untilS: 25, player: shadow(rightM, 3) });
      expect(run.isRightWay).toBe(true);
      expect(run.besideFrames).toBeGreaterThanOrEqual(60 * 20);
      if (goesBy) {
        expect(run.wentAt).not.toBeNull();
        expect(run.outBeside).toBeGreaterThanOrEqual(1);
        expect(run.leastPlayer).toBeGreaterThanOrEqual(0.5);
      } else {
        expect(run.wentAt).toBeNull();
        expect(run.outBeside).toBeLessThanOrEqual(0.05);
      }
    },
    30_000,
  );

  // The player's car coming up from behind on its right faster than it as it comes within reach of
  // the bus: it waits on its line until the player's car is by, then goes by the bus itself.
  it.each([
    ["sedan", 8, 52, 5],
    ["car", 8, 52, 5],
    ["lorry", 4, 52, 7],
  ] as Array<["sedan" | "car" | "lorry", number, number, number]>)(
    "waits for the player's car coming up on its right, then goes by (a %s, the player's car 2.4 m right, %s m behind it when it is %s m short of the bus, %s m/s faster)",
    (behind, back, startM, faster) => {
      const run = sideRun({ behind, untilS: 40, player: overtaking(2.4, back, startM, faster) });
      expect(run.isRightWay).toBe(true);
      expect(run.besideFrames).toBeGreaterThan(60);
      expect(run.outBeside).toBeLessThanOrEqual(0.05);
      expect(run.leastPlayer).toBeGreaterThanOrEqual(2.4 - 0.92 - halfWidthOf[behind] - 0.01);
      expect(run.wentAt).not.toBeNull();
      expect(run.leastBus).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );

  // As far back as a rider looks before it moves right (ROADWAY_REAR_CHECK_M, 25 m): the player's car
  // 18–20 m behind as the car comes within reach of the bus, closing at 3 m/s, holds it on its line.
  it.each(["sedan", "car"] as const)(
    "minds the player's car coming up on its right from 20 m behind (a %s; 2.4 m right, from 20 m behind when it is 56 m short, 3 m/s faster)",
    (behind) => {
      const run = sideRun({ behind, untilS: 30, player: overtaking(2.4, 20, 56, 3) });
      expect(run.isRightWay).toBe(true);
      expect(run.besideFrames).toBeGreaterThan(60);
      expect(run.outBeside).toBeLessThanOrEqual(0.05);
      expect(run.leastPlayer).toBeGreaterThanOrEqual(2.4 - 0.92 - halfWidthOf[behind] - 0.01);
    },
    30_000,
  );

  // Alongside, whatever it is doing: with its centre 1 m ahead of the car's (not behind it, so not
  // "coming up"), and standing there turned the other way as the car comes up to it (the car's centre
  // passes 556 m as it moves out when alone): the car moves out only once past it.
  it("stays on its line while the player's car keeps beside it with its centre 1 m ahead of the car's (a 4.6 m car, 2.4 m right)", () => {
    const run = sideRun({ behind: "car", untilS: 25, player: shadow(2.4, -1) });
    expect(run.isRightWay).toBe(true);
    expect(run.besideFrames).toBeGreaterThanOrEqual(60 * 20);
    expect(run.outBeside).toBeLessThanOrEqual(0.05);
    expect(run.leastPlayer).toBeGreaterThanOrEqual(2.4 - 0.92 - 0.9 - 0.01);
  }, 30_000);

  it("moves out only once past the player's car standing beside its way turned the other way (a 4.6 m car, 2.4 m right, at 556 m)", () => {
    const alone = sideRun({ behind: "car", untilS: 25, player: () => null });
    const run = sideRun({
      behind: "car",
      untilS: 25,
      player: () => ({ s: 556, rightM: 2.4, speed: 0, backward: true }),
    });
    expect(run.isRightWay).toBe(true);
    // Alone, it was out within the 5.45 m either side of 556 m where it is beside the player's car.
    expect(Math.abs(alone.sAtOut! - 556)).toBeLessThanOrEqual(5.45);
    expect(run.besideFrames).toBeGreaterThan(30);
    expect(run.outBeside).toBeLessThanOrEqual(0.05);
    expect(run.wentAt).not.toBeNull();
    expect(run.leastPlayer).toBeGreaterThanOrEqual(0.5);
  }, 30_000);

  // Standing, it comes on no more (as a rider's isRearClear): one standing 16–18 m behind the car's
  // centre on its right as it moves out does not hold it.
  it("goes by with the player's car standing behind it on its right (2.4 m right of the line, 60 m short of the bus)", () => {
    const run = sideRun({ behind: "car", untilS: 30, player: () => ({ s: 540, rightM: 2.4, speed: 0 }) });
    expect(run.isRightWay).toBe(true);
    expect(run.behindAtOut).not.toBeNull();
    expect(run.behindAtOut!).toBeGreaterThan(0);
    expect(run.behindAtOut!).toBeLessThanOrEqual(25);
    expect(run.wentAt).not.toBeNull();
    expect(run.leastPlayer).toBeGreaterThanOrEqual(0.5);
  }, 30_000);

  // Behind it going the other way (moving off) or on a deck 6 m over the road beside it: not on its way.
  it("goes by with the player's car behind it on its right driving off the other way (2.4 m right, 6 m behind when it is 56 m short, 3 m/s)", () => {
    let from: { tS: number; s: number } | null = null;
    const run = sideRun({
      behind: "car",
      untilS: 30,
      player: (car, tS) => {
        const isDue = from === null && 600 - car.s <= 56;
        if (isDue) from = { tS, s: car.s - 6 };
        if (!from) return null;
        return { s: from.s - 3 * (tS - from.tS), rightM: 2.4, speed: 3, backward: true };
      },
    });
    expect(run.isRightWay).toBe(true);
    expect(run.behindAtOut).not.toBeNull();
    expect(run.behindAtOut!).toBeLessThanOrEqual(25);
    expect(run.wentAt).not.toBeNull();
  }, 30_000);

  it("goes by with the player's car beside it on a deck 6 m over the road (2.4 m right, 3 m behind its centre)", () => {
    const run = sideRun({
      behind: "car",
      untilS: 25,
      player: (car) => ({ s: car.s - 3, rightM: 2.4, speed: car.speed, up: 6 }),
    });
    expect(run.isRightWay).toBe(true);
    expect(run.besideFrames).toBeGreaterThanOrEqual(60 * 5);
    expect(run.wentAt).not.toBeNull();
  }, 30_000);

  // Still moving out when a second car comes up 20 m behind on its right (the first went by while it
  // waited): it stops moving out where its body is. Its shift is out in 1.3 s whatever its speed and the
  // body follows only as it goes on, so a slow car's body was 0.3–0.9 m out with its shift all out, and
  // it went on out by up to 1.04 m (gated on the shift, or measuring "clear of its body" from where the
  // body was, or keeping the shift stepKerb commanded on a follow too late for). Its turn carries the body
  // on 0.13 m at most after that. The second car does not slow for it and may still touch one already
  // part out: that is the coming car's to mind.
  it.each([
    ["sedan", 2],
    ["sedan", 3],
    ["car", 2],
    ["car", 3],
  ] as Array<["sedan" | "car", number]>)(
    "stops moving out when a second car comes up on its right while it moves out (a %s; the player's car 4 m behind when it is 52 m short, 3 m/s faster, gone by; the second %s s after)",
    (behind, delayS) => {
      const run = sideRun({ behind, untilS: 40, player: arrivingAfter(overtaking(2.4, 4, 52, 3), delayS) });
      expect(run.isRightWay).toBe(true);
      expect(run.besideFrames).toBeGreaterThan(60);
      expect(run.gainInRear).toBeLessThanOrEqual(0.15);
      // Held where its body is, it is nearer the bus than the pass decided: still the creep's 0.2 m.
      expect(run.leastBus).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );

  // Beside the bus already, creeping by while its body still moves out (held, the latch: kerbPass is
  // not asked again there): a lorry 1.12 m out went on to 1.46 m with a second car coming up; held, its
  // body goes on 0.15 m.
  it("stops moving out beside the bus when a second car comes up on its right (a lorry; the player's car 4 m behind when it is 48 m short, 5 m/s faster, gone by; the second 5 s after)", () => {
    const run = sideRun({ behind: "lorry", untilS: 40, player: arrivingAfter(overtaking(2.4, 4, 48, 5), 5) });
    expect(run.isRightWay).toBe(true);
    expect(run.besideFrames).toBeGreaterThan(60);
    expect(run.gainInRear).toBeLessThanOrEqual(0.2);
    expect(run.leastBus).toBeGreaterThanOrEqual(0.2);
  }, 30_000);

  // Out already when the player's car comes up on its right (3.2 m right: inside what it minds, clear of
  // its body out there): it goes on by as it would without it, not turned to a follow. Out: its body
  // within 0.1 m of the pass's shift, as it is 15 m short of the bus (21–25 m short, the sedan and the
  // 4.6 m car are still more than 0.1 m short of it, and stop moving out where they are).
  it.each(["sedan", "car"] as const)(
    "goes on by when the player's car comes up on its right after it is out (a %s; 3.2 m right, from 20 m behind when it is 15 m short, 6 m/s faster)",
    (behind) => {
      const alone = sideRun({ behind, untilS: 25, player: () => null });
      const run = sideRun({ behind, untilS: 25, player: overtaking(3.2, 20, 15, 6) });
      expect(run.isRightWay).toBe(true);
      expect(run.besideFrames).toBeGreaterThan(60);
      expect(alone.wentAt).not.toBeNull();
      expect(run.wentAt).not.toBeNull();
      expect(run.wentAt!).toBeLessThanOrEqual(alone.wentAt! + 0.05);
      expect(run.leastPlayer).toBeGreaterThanOrEqual(0.2);
    },
    30_000,
  );

  // Any car, not only the player's: one of the traffic's driving 2.4 m right of the line (its pilot's)
  // coming up behind it holds it until that one is gone; the robotaxi (no heading nor speed known) beside it too.
  it("waits for a car of the traffic's coming up behind it on its right, then goes by once it is gone (a 4.6 m car under a pilot 2.4 m right of the line, from 12 m behind when it is 60 m short, gone 30 m short)", () => {
    const run = sideRun({
      behind: "car",
      untilS: 40,
      player: () => null,
      band: { rightM: 2.4, behindM: 12, whenM: 60, untilM: 30 },
    });
    expect(run.isRightWay).toBe(true);
    expect(run.bandFrames).toBeGreaterThan(60);
    expect(run.outBand).toBeLessThanOrEqual(0.05);
    expect(run.wentAt).not.toBeNull();
  }, 30_000);

  it("stays on its line behind it while the robotaxi keeps beside it on its right (2.4 m right of the line, 3 m behind its centre)", () => {
    const run = sideRun({ behind: "car", untilS: 25, player: shadow(2.4, 3), asObstacle: true });
    expect(run.isRightWay).toBe(true);
    expect(run.besideFrames).toBeGreaterThanOrEqual(60 * 20);
    expect(run.outBeside).toBeLessThanOrEqual(0.05);
    expect(run.wentAt).toBeNull();
    expect(run.leastPlayer).toBeGreaterThanOrEqual(2.4 - 0.92 - 0.9 - 0.01);
  }, 30_000);

  // Three lanes each way (the bus pulled in the full 3 m): out only 0.22 m (lorry 0.54 m), the cars go by
  // with the player's car at the next lane's centre (3.25 m right), as the review measured.
  it.each(["sedan", "lorry"] as const)(
    "goes by with the player's car at the next lane's centre on its right on three lanes each way (a %s, 3.25 m right of the line)",
    (behind) => {
      const run = sideRun({
        behind,
        untilS: 25,
        road: { width: 24, oneway: 0, lanes: 3 },
        player: shadow(3.25, 3),
      });
      expect(run.isRightWay).toBe(true);
      expect(run.besideFrames).toBeGreaterThanOrEqual(60 * 20);
      expect(run.wentAt).not.toBeNull();
      expect(run.leastPlayer).toBeGreaterThanOrEqual(0.5);
    },
    30_000,
  );
});

describe("a stop just past a joint of roads", () => {
  // A pole a little past the end of a road was "nearest" at that end, and the bus stopped at the joint
  // (4.7–19.7 m short in the review's probe), pulling in and opening its doors in the mouth of it.
  it.each([10, 15, 22])("halts its door at a pole %s m past the joint, not at the joint", (past) => {
    const t = traffic(cutStreet([0, 200, 600]));
    try {
      const [first, second] = t.graph.segments;
      const p = pattern([5, 200 + past, 560], carriagewayWidth(second) / 2);
      const pilot = new BusPilot(
        pilotWorld(p, () => t.graph),
        trip(p, calledTrip(1)),
        40,
      );
      const car = adoptBus(t.ai, first, 40, pilot);
      let maxShiftBeforeJoint = 0;
      for (let i = 0; i < 60 * 60 && pilot.calls.length === 0; i++) {
        step(t.ai);
        // Its centre more than its half before the joint: no pull-in yet (not before the pole's road).
        const isWellBefore = car.seg === first && car.s < first.length - car.half;
        if (isWellBefore) maxShiftBeforeJoint = Math.max(maxShiftBeforeJoint, pilot.stopState.shift);
      }
      for (let i = 0; i < 60 * 3; i++) step(t.ai);
      expect(pilot.calls).toHaveLength(1);
      expect(Math.abs(doorOff(car, p.poleAt[1]))).toBeLessThanOrEqual(0.6);
      expect(car.seg).toBe(second);
      expect(maxShiftBeforeJoint).toBeLessThan(0.05);
      // The short pull-in (the ramp ends at its rest point, `to` 0, when the pole's road gives it less
      // than 23 m): the body lags the ramp and stands short of the kerb (measured 1.05 / 0.89 / 0.71 m
      // at 10 / 15 / 22 m past the joint, of a 2.15 m pull-in), never across the edge; the record says
      // where it really stands.
      const gap = kerbGap(t.graph, car);
      expect(gap).toBeGreaterThanOrEqual(0.2);
      expect(gap).toBeLessThanOrEqual(past >= 22 ? 0.8 : 1.2);
      expect(pilot.calls[0].kerbGapM).toBeCloseTo(gap, 1);
    } finally {
      t.world.free();
    }
  });
});

/** North 200 m from the origin, then west 200 m: the shape and the roads. */
const corner = (): RoadLine[] => [
  { coords: [139.76, 35.68, 139.76, 35.68 + 200 * LAT], width: 24, kind: "local", oneway: 0 },
  {
    coords: [139.76, 35.68 + 200 * LAT, 139.76 - 200 * LON, 35.68 + 200 * LAT],
    width: 24,
    kind: "local",
    oneway: 0,
  },
];
const turnPattern = (pole: XY, stopAt: number): Pattern => {
  const points = [geo([0, 0]), geo([0, 200]), geo([-200, 200])];
  const along = cumulativeM(points);
  const total = along.at(-1) ?? 0;
  const v = at(pole);
  // Its first stop at 5 m, this one, the terminus 20 m before the shape's end.
  return {
    points,
    stopM: [5, stopAt, total - 20],
    poleAt: [at([0, 5]), { x: v.x, z: v.z }, at([-180, 200])],
  };
};

describe("a stop just before a left turn", () => {
  // The case beside the one left open (knowledge/transit-buses.md, PR G): a pole 6–20 m into the road
  // after a left turn lies beside the end of the road before it, and the bus calls before turning. A
  // fix that hands such a pole to the road after must still leave a pole short of the turn with the
  // road before. doorOff along the heading would not tell the two apart; the road the bus stands on
  // and its front door's distance to the pole on the ground do.
  /** Drives the bus from 40 m up the first road until it has called once; where it stood. */
  function callAt(pole: XY, stopAt: number) {
    const t = traffic(corner());
    try {
      const [first] = t.graph.segments;
      const p = turnPattern(pole, stopAt);
      const pilot = new BusPilot(
        pilotWorld(p, () => t.graph),
        trip(p, calledTrip(1)),
        40,
      );
      const car = adoptBus(t.ai, first, 40, pilot);
      for (let i = 0; i < 60 * 60 && pilot.calls.length === 0; i++) step(t.ai);
      for (let i = 0; i < 60 * 3; i++) step(t.ai);
      const door = new Vector3(0, 0, FRONT_DOOR_Z)
        .applyAxisAngle(new Vector3(0, 1, 0), car.object.rotation.y)
        .add(car.object.position);
      const pole3 = p.poleAt[1];
      return {
        calls: pilot.calls.length,
        onFirst: car.seg === first,
        // The front door's centre to the pole on the ground (m): its half width and the kerb gap at most
        // when the door is at the pole.
        doorToPoleM: Math.hypot(pole3.x - door.x, pole3.z - door.z),
      };
    } finally {
      t.world.free();
    }
  }

  it.each([10, 20])("calls before the turn at a pole %s m short of it", (before) => {
    const kerb = carriagewayWidth(streetGraph(corner()).segments[0]) / 2;
    // Heading north, the kerb on the left is to the west.
    const r = callAt([-kerb, 200 - before], 200 - before);
    expect(r.calls).toBe(1);
    expect(r.onFirst).toBe(true);
    expect(r.doorToPoleM).toBeLessThan(4);
  });
});

describe("the start-off protection (第31条の2)", () => {
  const bus = { x: 0, z: 0, yaw: 0, half: 5.25, shift: 2 };
  // Heading +z: the bus's right is −x.
  it("waits for the player's car coming up behind on its right within 3 s, alongside, not otherwise", () => {
    const behind = (gap: number, speed: number, x = -2): YieldPlayer => ({
      x,
      z: -(5.25 + 2.25 + gap),
      fx: 0,
      fz: 1,
      speed,
    });
    expect(mustYield(bus, null)).toBe(false);
    // 20 m behind at 10 m/s: alongside in 2 s.
    expect(mustYield(bus, behind(20, 10))).toBe(true);
    // 20 m behind at 5 m/s: 4 s.
    expect(mustYield(bus, behind(20, 5))).toBe(false);
    // Standing behind: never alongside.
    expect(mustYield(bus, behind(5, 0))).toBe(false);
    // Beyond 30 m, however fast.
    expect(mustYield(bus, behind(31, 30))).toBe(false);
    // Straight behind a bus pulled in 2 m (not in the lane it pulls out into): it is not waited for.
    expect(mustYield(bus, behind(10, 10, 0))).toBe(false);
    // Straight behind a bus pulled in 0.5 m (a narrow street): it pulls out into that car's line.
    expect(mustYield({ ...bus, shift: 0.5 }, behind(10, 10, 0))).toBe(true);
    // Alongside on its right, standing or not.
    expect(mustYield(bus, { x: -2, z: 1, fx: 0, fz: 1, speed: 0 })).toBe(true);
    // Coming the other way in the far lane: not coming up behind it.
    expect(mustYield(bus, { x: -5, z: -20, fx: 0, fz: -1, speed: 10 })).toBe(false);
    // Standing in the oncoming lane beside a bus pulled in 0.53 m (one lane each way: 3.26 m on).
    const narrow = { ...bus, shift: 0.53 };
    expect(mustYield(narrow, { x: -(0.53 + 3.26), z: 0, fx: 0, fz: -1, speed: 0 })).toBe(false);
    // The same place facing its way (its own lane on a wider street): waited for.
    expect(mustYield(narrow, { x: -(0.53 + 3.26), z: 0, fx: 0, fz: 1, speed: 0 })).toBe(true);
  });

  it("stands signalling while the player's car comes up on its right, and pulls out once it has passed", () => {
    let player: YieldPlayer | null = null;
    const { world, graph, ai, seg, pilot, car } = oneStop(24, () => player);
    try {
      for (let i = 0; i < 60 * 90 && pilot.stopState.stage !== "signalling"; i++) step(ai);
      expect(pilot.stopState.stage).toBe("signalling");
      // The player in the lane (the bus's shift to its right), 45 m behind the bus, at 10 m/s.
      const dir = graph.sample(seg, 0).dir;
      const lane = car.object.position
        .clone()
        .addScaledVector(new Vector3(dir.z, 0, -dir.x), -pilot.stopState.shift);
      const start = lane.clone().addScaledVector(dir, -45);
      let travelled = 0;
      let movedWhileComing = false;
      for (let i = 0; i < 60 * 15; i++) {
        travelled += 10 / 60;
        const p = start.clone().addScaledVector(dir, travelled);
        player = { x: p.x, z: p.z, fx: dir.x, fz: dir.z, speed: 10 };
        step(ai);
        const isComing = travelled < 45 + 7.5;
        if (isComing && car.speed > 0.3) movedWhileComing = true;
      }
      expect(movedWhileComing).toBe(false);
      expect(car.speed).toBeGreaterThan(0.3);
      player = null;
      for (let i = 0; i < 60 * 5; i++) step(ai);
      // Logged on pulling out, with the time it waited.
      expect(pilot.calls[0].yieldS).toBeGreaterThan(1);
    } finally {
      world.free();
    }
  });

  it("is held by a car standing alongside 90 s at most (one left there is no queue), and by a moving one as long as it comes", () => {
    let player: YieldPlayer | null = null;
    const { world, graph, ai, seg, pilot, car } = oneStop(24, () => player);
    try {
      for (let i = 0; i < 60 * 90 && pilot.stopState.stage !== "signalling"; i++) step(ai);
      for (let i = 0; i < 60 * 3; i++) step(ai);
      const dir = graph.sample(seg, 0).dir;
      const beside = car.object.position.clone().addScaledVector(new Vector3(dir.z, 0, -dir.x), -2.5);
      player = { x: beside.x, z: beside.z, fx: dir.x, fz: dir.z, speed: 0 };
      let movedAt: number | null = null;
      for (let i = 0; i < 60 * 100 && movedAt === null; i++) {
        step(ai);
        if (car.speed > 0.3) movedAt = i / 60;
      }
      expect(movedAt).not.toBeNull();
      expect(movedAt!).toBeGreaterThanOrEqual(89);
      expect(movedAt!).toBeLessThan(92);
    } finally {
      world.free();
    }
  });

  it("is held by the player's car standing alongside, and goes once it has gone", () => {
    let player: YieldPlayer | null = null;
    const { world, graph, ai, seg, pilot, car } = oneStop(24, () => player);
    try {
      for (let i = 0; i < 60 * 90 && pilot.stopState.stage !== "signalling"; i++) step(ai);
      const dir = graph.sample(seg, 0).dir;
      const beside = car.object.position.clone().addScaledVector(new Vector3(dir.z, 0, -dir.x), -2.5);
      player = { x: beside.x, z: beside.z, fx: dir.x, fz: dir.z, speed: 0 };
      for (let i = 0; i < 60 * 20; i++) step(ai);
      expect(car.speed).toBeLessThan(0.05);
      expect(pilot.stopState.stage).toBe("signalling");
      player = null;
      for (let i = 0; i < 60 * 3; i++) step(ai);
      expect(car.speed).toBeGreaterThan(0.3);
    } finally {
      world.free();
    }
  });
});

describe("the first stop and the terminus", () => {
  it("waits at its first stop at the kerb with its doors open while the trip waits, then shuts them, signals right and goes", () => {
    const t = traffic(street());
    try {
      const seg = t.graph.segments[0];
      const kerb = carriagewayWidth(seg) / 2;
      // The shape begins at the first pole (529 of 691 patterns): the bus is put on it.
      const p = pattern([0, 300, 560], kerb);
      const pilot = new BusPilot(
        pilotWorld(p, () => t.graph),
        trip(p, calledTrip(1)),
        0,
      );
      pilot.reference = { m: 0, phase: "waiting" };
      const lines: Array<Record<string, unknown>> = [];
      const off = onLogLine((_l, entry) => {
        if (entry.event === "transit_bus_stop") lines.push(entry);
      });
      const car = adoptBus(t.ai, seg, 0, pilot, 0);
      step(t.ai);
      // At the kerb from its first frame (put out of view: no slide).
      const gap = kerbGap(t.graph, car);
      expect(gap).toBeGreaterThanOrEqual(0.2);
      expect(gap).toBeLessThanOrEqual(0.8);
      for (let i = 0; i < 60 * 3; i++) step(t.ai);
      expect(pilot.look.doors).toBe(1);
      for (let i = 0; i < 60 * 100; i++) step(t.ai);
      expect(pilot.look.doors).toBe(1);
      expect(car.speed).toBeLessThan(0.05);
      pilot.reference = { m: 0, phase: "running" };
      let rightAt: number | null = null;
      let goAt: number | null = null;
      for (let i = 0; i < 60 * 15; i++) {
        step(t.ai);
        if (rightAt === null && pilot.stopState.signal === "right") rightAt = i / 60;
        if (goAt === null && car.speed > 0.3) goAt = i / 60;
      }
      off();
      expect(rightAt).not.toBeNull();
      expect(rightAt!).toBeCloseTo(1.5, 1);
      expect(goAt! - rightAt!).toBeGreaterThanOrEqual(3 - 1 / 60);
      expect(lines.map((l) => l.kind)).toEqual(["first"]);
    } finally {
      t.world.free();
    }
  });

  it("stands 20 s at its terminus before its trip is done, and a bus behind it calls where it stands", () => {
    const t = traffic(street());
    try {
      const seg = t.graph.segments[0];
      const kerb = carriagewayWidth(seg) / 2;
      const p = pattern([5, 300], kerb);
      // The owner's view of the other buses (Transit's busAhead).
      const cars: AdoptedCar[] = [];
      const world = (): PilotWorld => ({
        ...pilotWorld(p, () => t.graph),
        busAhead: (car, withinM) => {
          const at = { x: car.object.position.x, z: car.object.position.z, yaw: car.object.rotation.y };
          return cars.some((o) => {
            const q = o.object.position;
            return o !== car && isAheadOnLine(at, { x: q.x, z: q.z, yaw: o.object.rotation.y }, withinM);
          });
        },
      });
      const lead = new BusPilot(world(), trip(p, "A", "b1"), 200);
      const leadCar = adoptBus(t.ai, seg, 200, lead);
      const next = new BusPilot(world(), trip(p, "B", "b2"), 150);
      const nextCar = adoptBus(t.ai, seg, 150, next);
      cars.push(leadCar, nextCar);
      let standAt: number | null = null;
      let doneAt: number | null = null;
      let queuedAt: number | null = null;
      let blockedAt: number | null = null;
      for (let i = 0; i < 60 * 90; i++) {
        step(t.ai);
        if (standAt === null && lead.calls.length > 0) standAt = i / 60;
        if (doneAt === null && lead.finished) doneAt = i / 60;
        if (blockedAt === null && standAt !== null && nextCar.speed < 0.2) blockedAt = i / 60;
        if (queuedAt === null && next.calls.length > 0) queuedAt = i / 60;
      }
      expect(doneAt! - standAt!).toBeGreaterThanOrEqual(20);
      expect(doneAt! - standAt!).toBeLessThan(22);
      expect(leadCar.speed).toBeLessThan(0.05);
      // The bus behind could not reach the pole: it called behind the first after 10 s (a bus ahead,
      // not the 60 s of anything else) and is done too.
      expect(next.calls).toHaveLength(1);
      expect(next.calls[0].queued).toBe(true);
      expect(queuedAt! - blockedAt!).toBeLessThan(15);
      expect(next.finished).toBe(true);
    } finally {
      t.world.free();
    }
  });
});

describe("the pure rules", () => {
  it("pulls in to 0.35 m inside the edge, never more than 3 m", () => {
    // One, two and three lanes each way: the traffic's one line runs in the middle of its half.
    for (const lanes of [1, 2]) {
      const seg = streetGraph(street(), lanes).segments[0];
      const shift = kerbShift(seg, 1.245);
      const side = laneCentreOffset(seg, 0, 1) + shift + 1.245;
      expect(carriagewayWidth(seg) / 2 - side).toBeCloseTo(0.35, 2);
    }
    expect(kerbShift(streetGraph(street(), 1).segments[0], 1.245)).toBeCloseTo(0.53, 2);
    expect(kerbShift(streetGraph(street(), 3).segments[0], 1.245)).toBe(MAX_SHIFT_M);
  });

  it("starts the pull-in ramp at 35 m, later when the bus is nearer by the time its 3 s are up, not before its road", () => {
    expect(pullInRamp(50, Infinity)).toEqual({ from: 35, to: 12 });
    expect(pullInRamp(28, Infinity)).toEqual({ from: 28, to: 5 });
    expect(pullInRamp(50, 20)).toEqual({ from: 20, to: 0 });
    expect(PULL_OUT_M).toBe(25);
  });

  it("takes a bus ahead on its line as a queue only when it goes the same way", () => {
    const bus = { x: 0, z: 0, yaw: 0 };
    // 13 m ahead, 3 m to the side (the oncoming line of a street narrower than 6.8 m).
    expect(isAheadOnLine(bus, { x: -3, z: 13, yaw: 0 }, 20)).toBe(true);
    expect(isAheadOnLine(bus, { x: -3, z: 13, yaw: Math.PI }, 20)).toBe(false);
    expect(isAheadOnLine(bus, { x: 0, z: 25, yaw: 0 }, 20)).toBe(false);
    expect(isAheadOnLine(bus, { x: 0, z: -5, yaw: 0 }, 20)).toBe(false);
  });

  it("blinks at 1.5 Hz", () => {
    let flips = 0;
    let was = false;
    for (let i = 0; i < 600; i++) {
      const lit = isBlinkLit(i / 60);
      if (lit && !was) flips++;
      was = lit;
    }
    expect(flips).toBe(15);
  });

  it("puts the doors and indicators on the model: the front leaves fold, the middle one slides, the lamps light", () => {
    const object = new Group();
    const leaf = (name: string, extras: Record<string, unknown>, z: number) => {
      const o = new Object3D();
      o.name = name;
      o.userData = extras;
      o.position.z = z;
      object.add(o);
      return o;
    };
    const a = leaf("DoorFrontA", { openAngle: 1.4 }, 4.9);
    const b = leaf("DoorFrontB", { openAngle: -1.4 }, 3.95);
    const m = leaf("DoorMiddle", { openOffset: [0, 0, -1.12] }, 0.55);
    const left = new MeshStandardMaterial();
    const right = new MeshStandardMaterial();
    const vehicle = {
      object,
      kind: "bus",
      length: 10.5,
      width: 2.49,
      height: 3.1,
      wheels: [],
      beacons: [],
      lamps: new Map([
        ["IndicatorL", left],
        ["IndicatorR", right],
      ]),
    } as unknown as VehicleInstance;
    const body = BusBody.bind(vehicle)!;
    body.apply({ doors: 1, left: true, right: false });
    expect(a.rotation.y).toBeCloseTo(1.4);
    expect(b.rotation.y).toBeCloseTo(-1.4);
    expect(m.position.z).toBeCloseTo(0.55 - 1.12);
    expect(left.emissiveIntensity).toBeGreaterThan(1);
    expect(right.emissiveIntensity).toBe(0);
    body.apply({ doors: 0, left: false, right: false });
    expect(a.rotation.y).toBeCloseTo(0);
    expect(m.position.z).toBeCloseTo(0.55);
    expect(left.emissiveIntensity).toBe(0);
    // No model parts (the tests' stand-in): nothing to put them on.
    expect(BusBody.bind({ ...vehicle, object: new Group(), lamps: new Map() })).toBeNull();
  });
});
