// A 都営バス at its stop (design toei-bus-gtfs §3.5, src/transit/pilot.ts and busStop.ts), driven by
// the traffic (TrafficAI.adopt) under its BusPilot: it pulls in to the kerb with its front door at
// the pole and its left side 0.2–0.8 m inside the carriageway's edge; it signals left 3 s before it
// pulls in, opens its doors 0.5 s after it stands, shuts them, signals right 3 s and pulls out, back
// in its lane within 25 m; it holds for time when early (60 s at most); it stays pulled in through a
// new graph; the car behind waits behind its rear on the same line; it waits for the player's car
// coming up on its right (第31条の2); at its first stop it waits with its doors open at the kerb, at
// its terminus it stands 20 s before its trip is done and the bus behind it calls where it stands.
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, MeshStandardMaterial, Object3D, Scene, Vector3 } from "three";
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
import { TrafficAI, type AdoptedCar } from "../src/world/traffic-ai";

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
  it.each([1, 2, 3])(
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
