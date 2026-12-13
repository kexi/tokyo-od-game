// The gap a traffic car keeps behind the rear of the vehicle ahead: its look measures to the centre
// of the one ahead, and the standstill (4.75 m + its own half) was made for a sedan ahead (2.25 m
// half), so behind a bus or a truck it stopped into the rear. The look takes the one ahead's half
// over a sedan's off the distance it reads.
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { VehicleKind } from "../src/game/vehicleModels";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { TrafficAI, type CarPilot } from "../src/world/traffic-ai";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
// The bus model is there only while the test adopts a bus: every car the traffic puts on the road
// itself (placeCar) comes without a model, as a car (a sedan's 2.25 m half), whatever kind it draws.
const models = vi.hoisted(() => ({ isBusLoaded: false }));
vi.mock("../src/game/vehicleModels", async (original) => ({
  ...(await original<typeof import("../src/game/vehicleModels")>()),
  hasVehicleModel: (kind: VehicleKind) => models.isBusLoaded && kind === "bus",
  // The bus as bus.glb has it (knowledge/large-vehicles-blender.md), without loading it.
  createVehicle: (kind: VehicleKind) => ({
    object: new Group(),
    kind,
    length: 10.5,
    width: 2.49,
    height: 3.1,
    wheels: [],
    beacons: [],
    lamps: new Map(),
  }),
}));
beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
/** One one-way street 400 m north, limit 40. */
const road: RoadLine[] = [
  { coords: [139.76, 35.68, 139.76, 35.68 + 400 * LAT], width: 12, kind: "local", oneway: 1 },
];
/** The half-lengths of the traffic's kinds (vehicle.length / 2; a car is 2.25). */
const HALVES: Array<{ kind: string; half: number }> = [
  { kind: "sedan", half: 2.25 },
  { kind: "motorbike", half: 1.05 },
  { kind: "truck8t", half: 4.405 },
  { kind: "bus", half: 5.25 },
  { kind: "truck10t", half: 5.99 },
];

type Car = {
  half: number;
  speed: number;
  accel: number;
  object: Group;
  seg: Segment;
  s: number;
  vehicle: object | null;
};
type Inside = { cars: Car[] };

function traffic() {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph(road, frame);
  for (const seg of graph.segments) seg.limit = 40;
  const ai = new TrafficAI(new Scene(), world, () => 0);
  // All in view: none of its own cars appear, only those placed.
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  return { world, graph, ai, inside: ai as unknown as Inside };
}

/** The player's car (and the focus), 100 m south of the street's start: behind every look. */
const player = new Vector3(0, 0, 100);
const step = (ai: TrafficAI) => ai.update(1 / 60, player, player, new Vector3(0, 0, -1), 0);

/**
 * A car of half-length `half` standing 200 m along the street, a sedan coming up behind it from
 * 100 m at 30 km/h: the clear length between the one's rear and the sedan's front once it stands.
 */
function clearBehind(half: number): number {
  const { world, graph, ai, inside } = traffic();
  try {
    const seg = graph.segments[0];
    ai.placeCar(seg, 200, 0);
    step(ai);
    const ahead = inside.cars[0];
    ahead.half = half;
    // It stands where it is and never pulls away (no speed after its first frame, no acceleration).
    ahead.speed = 0;
    ahead.accel = 0;
    ai.placeCar(seg, 100, 30 / 3.6);
    step(ai);
    const sedan = inside.cars[1];
    expect(sedan.vehicle).toBeNull();
    expect(sedan.half).toBe(2.25);
    for (let i = 0; i < 60 * 40; i++) step(ai);
    expect(ahead.speed).toBe(0);
    expect(sedan.speed).toBeLessThan(0.05);
    const centres = Math.hypot(
      ahead.object.position.x - sedan.object.position.x,
      ahead.object.position.z - sedan.object.position.z,
    );
    return centres - ahead.half - sedan.half;
  } finally {
    world.free();
  }
}

describe("the gap behind the rear of the vehicle ahead", () => {
  it("leaves a standing sedan at least 1 m clear of the rear of a standing bus, 10t and 8t truck", () => {
    const short: string[] = [];
    for (const { kind, half } of HALVES) {
      if (half <= 2.25) continue;
      const clear = clearBehind(half);
      if (clear < 1) short.push(`${kind}: ${clear.toFixed(2)} m`);
    }
    expect(short).toEqual([]);
  });

  it("keeps the same clear length behind every kind as behind a sedan (2.5 m bumper to bumper)", () => {
    const sedan = clearBehind(2.25);
    expect(sedan).toBeCloseTo(2.5, 0);
    for (const { kind, half } of HALVES) {
      expect(Math.abs(clearBehind(half) - sedan), kind).toBeLessThan(0.3);
    }
  });

  it("leaves a sedan at least 1 m clear of the rear of an adopted bus standing at its stop", () => {
    const { world, graph, ai, inside } = traffic();
    try {
      const seg = graph.segments[0];
      const stopAt = 200;
      const pilot: CarPilot = {
        next: () => null,
        cruise: () => 8,
        haltAhead: (c) => stopAt - c.s,
        shiftAt: () => 0,
      };
      models.isBusLoaded = true;
      const bus = ai.adopt({ kind: "bus", seg, dir: 1, s: stopAt - 5.25, speed: 0, pilot, loadSeed: 1 })!;
      models.isBusLoaded = false;
      expect(bus.half).toBe(5.25);
      step(ai);
      ai.placeCar(seg, 100, 30 / 3.6);
      step(ai);
      const sedan = inside.cars[1];
      expect(sedan.vehicle).toBeNull();
      for (let i = 0; i < 60 * 40; i++) step(ai);
      expect(sedan.speed).toBeLessThan(0.05);
      const centres = Math.hypot(
        bus.object.position.x - sedan.object.position.x,
        bus.object.position.z - sedan.object.position.z,
      );
      expect(centres - bus.half - sedan.half).toBeGreaterThanOrEqual(1);
    } finally {
      world.free();
    }
  });

  // §3.5 (第31条の2): the cars behind a bus pulled in at its stop wait on the same line, however far
  // it pulled in. Before PR F the look took in only what was within 2.2 m of its lane, so at 2.3 m and
  // 3 m the sedan drove on past the standing bus.
  it.each([2.1, 2.3, 3])(
    "leaves a sedan waiting at least 1 m behind the rear of an adopted bus pulled in %s m at its stop",
    (shift) => {
      const { world, graph, ai, inside } = traffic();
      try {
        const seg = graph.segments[0];
        const stopAt = 200;
        const pilot: CarPilot = {
          next: () => null,
          cruise: () => 8,
          haltAhead: (c) => stopAt - c.s,
          shiftAt: () => shift,
        };
        models.isBusLoaded = true;
        const bus = ai.adopt({ kind: "bus", seg, dir: 1, s: stopAt - 5.25, speed: 0, pilot, loadSeed: 1 })!;
        models.isBusLoaded = false;
        step(ai);
        ai.placeCar(seg, 100, 30 / 3.6);
        step(ai);
        const sedan = inside.cars[1];
        for (let i = 0; i < 60 * 40; i++) step(ai);
        // Along the street (north), not centre to centre: the bus stands `shift` m to the side.
        const along = bus.object.position.z - sedan.object.position.z;
        const sign = Math.sign(graph.sample(seg, seg.length).pos.z - graph.sample(seg, 0).pos.z);
        expect(sedan.speed).toBeLessThan(0.05);
        expect(sign * along - bus.half - sedan.half).toBeGreaterThanOrEqual(1);
      } finally {
        world.free();
      }
    },
  );
});
