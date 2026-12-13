// A traffic car behind a rider at the left edge (PR T1, design §3.3, kerbPass.ts, trafficKerb.ts):
// what it guarantees, with the traffic driving both at 60 Hz. The rider is a stub: an adopted
// "bicycle" under a pilot that rides 0.35 m in from the carriageway's left edge (never past 0.5 m from
// the road's), at 14.6 km/h unless said; the car behind is a car the traffic puts on the road itself
// (placeCar, a sedan) or an adopted bus. Guaranteed: it lets a rider be or passes it at 1 m or more
// where its own side has the room; across the centre only with nothing oncoming in time; slower than
// the 20–30 km/h band under 1 m; behind it otherwise, never alongside; never back left while
// alongside; a too-late follow keeps its shift and drops back, never finishing the pass; overshooting
// a standing rider ends that; no pass of a rider standing just before a 横断歩道; the rider followed is
// the car in front wherever across it rides; a yielding rider is passed at 10 km/h; a rider does not
// brake for cars overtaking it; the traffic's own spawn draws are the same with a rider about; and a
// car moving back in after a rider goes on by an oncoming car standing in its own lane.
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import {
  ENOUGH_GAP,
  RIDER_HALF_WIDTH,
  SHIFT_RATE,
  SLOW_LEAST_GAP,
  YIELD_PASS,
  isSidePassOffence,
  slowPassKmh,
} from "../src/game/kerbPass";
import type { VehicleInstance } from "../src/game/vehicleModels";
import { carriagewayWidth, laneCentreOffset } from "../src/world/laneChange";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { TrafficAI, type AdoptedCar, type CarPilot } from "../src/world/traffic-ai";
import {
  KERB_ROOM_KEEP,
  TRAFFIC_GAP_MARGIN,
  TRAFFIC_KERB_ASSUMPTIONS,
  isOncomingClear,
  kerbRoom,
  type KerbMemory,
} from "../src/world/trafficKerb";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
// No model is loaded: every car the traffic puts on the road is a sedan (2.25 m half, 0.92 m half
// width); the rider and the bus come with the body their owner built (AdoptSpec.vehicle).
vi.mock("../src/game/vehicleModels", async (original) => ({
  ...(await original<typeof import("../src/game/vehicleModels")>()),
  hasVehicleModel: () => false,
}));
beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const body = (
  kind: "bicycle" | "bus" | "unmarked",
  length: number,
  width: number,
  height: number,
): VehicleInstance => ({
  object: new Group(),
  kind,
  length,
  width,
  height,
  wheels: [],
  beacons: [[], []],
  lamps: new Map(),
});
/** bicycleModel.ts BICYCLE_BOX, and bus.glb (knowledge/large-vehicles-blender.md). */
const bicycle = () => body("bicycle", 1.85, 0.6, 1.85);
const bus = () => body("bus", 10.5, 2.49, 3.1);
const SEDAN_HALF_WIDTH = 0.92;
const RIDER_KMH = 14.6;

/** One street from 600 m south of the focus to 600 m north of it (limit 40 km/h). */
const street = (width: number, oneway: 0 | 1): RoadLine[] => [
  { coords: [139.76, 35.68 - 600 * LAT, 139.76, 35.68 + 600 * LAT], width, kind: "local", oneway },
];
/** The middle of the street (m along its coords), where the focus is. */
const MIDDLE = 600;

type Car = {
  id: number;
  dir: 1 | -1;
  s: number;
  half: number;
  speed: number;
  object: Group;
  seg: Segment;
  vehicle: VehicleInstance | null;
  kerb: KerbMemory;
  kerbLog: { pass: string | null; follow: { riderId: number; since: number } | null };
};
type Inside = { serial: number; cars: Car[] };

function traffic(lines: RoadLine[], noOvertake = false) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) {
    seg.limit = 40;
    seg.noOvertake = noOvertake;
  }
  const ai = new TrafficAI(new Scene(), world, () => 0);
  // All in view: no car of its own appears, only those placed and adopted.
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  return { world, graph, ai, seg: graph.segments[0], inside: ai as unknown as Inside };
}

/** Where the player's car is, its heading and speed (far away and standing unless a test moves it). */
type Player = { at: Vector3; forward: Vector3; speed: number };
const farPlayer = (): Player => ({ at: new Vector3(5000, 0, 5000), forward: new Vector3(0, 0, 1), speed: 0 });
/** The focus at the street's middle (within 600 m of every car: none leaves for being far). */
const FOCUS = new Vector3(0, 0, 0);
const step = (ai: TrafficAI, p: Player) => ai.update(1 / 60, FOCUS, p.at, p.forward, p.speed);

type RiderOptions = {
  /** Its cruise (km/h). */
  kmh?: number;
  /** Its centre's distance in from the carriageway's left edge (m): 0.35 unless said (it may change). */
  edge?: () => number;
  /** Where its front halts (m along its travel; Infinity: nowhere). */
  haltAt?: () => number;
  isYielding?: () => boolean;
};

/** The rider's line (m left of the centreline): `edge` in from the carriageway's edge, never past 0.5 m from the road's. */
const riderLine = (seg: Segment, edge: number) =>
  Math.min(carriagewayWidth(seg) / 2 - edge, seg.line.width / 2 - 0.5);

function riderPilot(o: RiderOptions): CarPilot {
  return {
    next: (_g, _last, endNode, options) => {
      const seg = options[0];
      return seg ? { seg, dir: seg.from === endNode ? 1 : -1 } : null;
    },
    cruise: () => (o.kmh ?? RIDER_KMH) / 3.6,
    haltAhead: (car) => (o.haltAt ? o.haltAt() - car.s : Infinity),
    shiftAt: (car) => riderLine(car.seg, o.edge?.() ?? 0.35) - laneCentreOffset(car.seg, 0, 1),
  };
}

function adoptRider(ai: TrafficAI, seg: Segment, dir: 1 | -1, s: number, o: RiderOptions = {}): AdoptedCar {
  const rider = ai.adopt({
    kind: "bicycle",
    seg,
    dir,
    s,
    speed: (o.kmh ?? RIDER_KMH) / 3.6,
    pilot: riderPilot(o),
    loadSeed: 1,
    vehicle: bicycle(),
    kerbRider: { halfWidth: RIDER_HALF_WIDTH, isYielding: o.isYielding },
    accel: 0.8,
    decel: 2,
    wheelbase: 1.1,
  });
  expect(rider).not.toBeNull();
  return rider!;
}

/**
 * A bus (not a rider: it is weighed against riders, as a timetabled bus is) under a pilot cruising at
 * `kmh`, its way chosen; its record.
 */
function adoptBus(ai: TrafficAI, inside: Inside, seg: Segment, dir: 1 | -1, s: number, kmh: number): Car {
  const adopted = ai.adopt({
    kind: "bus",
    seg,
    dir,
    s,
    speed: kmh / 3.6,
    pilot: { next: () => null, cruise: () => kmh / 3.6, haltAhead: () => Infinity, shiftAt: () => 0 },
    loadSeed: 1,
    vehicle: bus(),
  });
  expect(adopted).not.toBeNull();
  return inside.cars.find((c) => c.object === adopted!.object)!;
}

/**
 * A sedan the traffic puts on the road (placeCar) in the middle of the street at `kmh`, and its own
 * record. Its way on a two-way street is the spawn's (alternating by its serial), not chosen: the
 * test reads it after.
 */
function placeSedan(
  ai: TrafficAI,
  inside: Inside,
  seg: Segment,
  kmh: number,
  p: Player,
  sCoords = MIDDLE,
): Car {
  ai.placeCar(seg, sCoords, kmh / 3.6);
  step(ai, p);
  return inside.cars.at(-1)!;
}

/** Along a car's way on the street, and right of it. */
const travelOf = (graph: RoadGraph, seg: Segment, dir: 1 | -1) =>
  graph.sample(seg, 0).dir.clone().multiplyScalar(dir);

/**
 * A car and a rider measured on the street: how far the car's centre is ahead of the rider's, the gap
 * between the bodies across, whether they overlap lengthwise, and the car's speed (km/h).
 */
function measure(graph: RoadGraph, car: Car, rider: AdoptedCar) {
  const travel = travelOf(graph, car.seg, car.dir);
  const d = car.object.position.clone().sub(rider.object.position);
  const ahead = d.x * travel.x + d.z * travel.z;
  const across = Math.abs(d.x * travel.z - d.z * travel.x);
  const halfWidth = car.vehicle ? car.vehicle.width / 2 : SEDAN_HALF_WIDTH;
  const gap = across - halfWidth - RIDER_HALF_WIDTH;
  const isAlongside = Math.abs(ahead) < car.half + rider.half;
  return { ahead, gap, isAlongside, kmh: car.speed * 3.6 };
}

/** How far right of the centreline (m) the car's right side is, on its own way (+: across the centre). */
function overCentre(graph: RoadGraph, car: Car): number {
  const travel = travelOf(graph, car.seg, car.dir);
  const d = car.object.position.clone().sub(graph.sample(car.seg, 0).pos);
  const left = d.x * travel.z - d.z * travel.x;
  const halfWidth = car.vehicle ? car.vehicle.width / 2 : SEDAN_HALF_WIDTH;
  return halfWidth - left;
}

/** Runs `frames` frames; whenever the car is alongside the rider, `beside` sees the measure. */
function drive(
  ai: TrafficAI,
  graph: RoadGraph,
  car: Car,
  rider: AdoptedCar,
  p: Player,
  frames: number,
  beside: (m: ReturnType<typeof measure>, i: number) => void = () => {},
) {
  for (let i = 0; i < frames; i++) {
    step(ai, p);
    const m = measure(graph, car, rider);
    if (m.isAlongside) beside(m, i);
  }
}

describe("passing a rider (第18条第3項, design §1.4)", () => {
  it("two-way 9 m: moves about 0.5 m right within its own side and passes at 1 m or more without a cap, never over the centre line", () => {
    const { world, graph, ai, seg, inside } = traffic(street(9, 0));
    try {
      const p = farPlayer();
      const car = placeSedan(ai, inside, seg, 35, p);
      const rider = adoptRider(ai, seg, car.dir, car.s + 50);
      let least = Infinity;
      let slowest = Infinity;
      let over = -Infinity;
      for (let i = 0; i < 60 * 30; i++) {
        step(ai, p);
        over = Math.max(over, overCentre(graph, car));
        const m = measure(graph, car, rider);
        if (!m.isAlongside) continue;
        least = Math.min(least, m.gap);
        slowest = Math.min(slowest, m.kmh);
        expect(isSidePassOffence(m.gap, m.kmh), `${m.gap.toFixed(4)} m at ${m.kmh.toFixed(1)} km/h`).toBe(
          false,
        );
      }
      expect(measure(graph, car, rider).ahead, "got by").toBeGreaterThan(car.half + rider.half);
      expect(least).toBeGreaterThanOrEqual(ENOUGH_GAP.value);
      // No cap beside it: above the band (20–30 km/h) a narrower pass would be held to.
      expect(slowest).toBeGreaterThan(30);
      expect(over, "its right side short of the centre line").toBeLessThanOrEqual(0);
      expect(car.kerb.shift, "back in its lane once past").toBe(0);
    } finally {
      world.free();
    }
  });

  it("three lanes each way: lets the rider be without moving (more than 1 m as it is)", () => {
    const { world, graph, ai, seg, inside } = traffic(street(16, 0));
    try {
      seg.lanes = 3;
      const p = farPlayer();
      const car = placeSedan(ai, inside, seg, 35, p);
      const rider = adoptRider(ai, seg, car.dir, car.s + 50);
      let most = 0;
      for (let i = 0; i < 60 * 20; i++) {
        step(ai, p);
        most = Math.max(most, car.kerb.shift);
      }
      expect(measure(graph, car, rider).ahead).toBeGreaterThan(car.half + rider.half);
      expect(most).toBe(0);
    } finally {
      world.free();
    }
  });

  it("two-way 7 m with はみ出し禁止 (0.71 m within its own side): passes no faster than the band's speed for that gap, never an offence", () => {
    const { world, graph, ai, seg, inside } = traffic(street(7, 0), true);
    try {
      const p = farPlayer();
      const car = placeSedan(ai, inside, seg, 35, p);
      const rider = adoptRider(ai, seg, car.dir, car.s + 50);
      // What kerbPass weighs: the gap less the margin, moved right as far as the side allows.
      const gapNow = riderLine(seg, 0.35) - laneCentreOffset(seg, 0, 1) - SEDAN_HALF_WIDTH - RIDER_HALF_WIDTH;
      const room = kerbRoom(
        carriagewayWidth(seg),
        laneCentreOffset(seg, 0, 1),
        SEDAN_HALF_WIDTH,
        true,
      ).roomOwn;
      const decided = gapNow - TRAFFIC_GAP_MARGIN.value + room;
      expect(decided).toBeGreaterThan(SLOW_LEAST_GAP.value);
      expect(decided).toBeLessThan(ENOUGH_GAP.value);
      const cap = slowPassKmh(decided);
      let fastest = 0;
      let least = Infinity;
      drive(ai, graph, car, rider, p, 60 * 40, (m) => {
        fastest = Math.max(fastest, m.kmh);
        least = Math.min(least, m.gap);
        expect(isSidePassOffence(m.gap, m.kmh)).toBe(false);
      });
      expect(measure(graph, car, rider).ahead, "got by").toBeGreaterThan(car.half + rider.half);
      expect(fastest).toBeLessThanOrEqual(cap + 0.5);
      expect(fastest).toBeGreaterThan(RIDER_KMH);
      expect(least).toBeGreaterThanOrEqual(decided);
      expect(overCentre(graph, car)).toBeLessThanOrEqual(0);
    } finally {
      world.free();
    }
  });
});

/** The player's car coming the other way, kept `ahead` m in front of `car`, 3 m right of its line. */
function oncoming(graph: RoadGraph, car: Car, p: Player, ahead: number) {
  const travel = travelOf(graph, car.seg, car.dir);
  p.at
    .copy(car.object.position)
    .addScaledVector(travel, ahead)
    .addScaledVector(new Vector3(-travel.z, 0, travel.x), 3);
  p.forward.copy(travel).negate();
  p.speed = 8;
}

/** A 横断歩道 at travel distance `s` along `dir`, in the street's coords. */
const crosswalk = (seg: Segment, dir: 1 | -1, s: number) => ({ seg, s: dir === 1 ? s : seg.length - s });

describe("a two-way 4.3 m street (no room on its own side, design §1.4 D)", () => {
  it("stays behind the rider while something comes the other way (follow: oncoming), then crosses the centre to 1 m once clear", () => {
    const { world, graph, ai, seg, inside } = traffic(street(4.3, 0));
    try {
      const p = farPlayer();
      const car = placeSedan(ai, inside, seg, 30, p);
      const rider = adoptRider(ai, seg, car.dir, car.s + 40);
      for (let i = 0; i < 60 * 40; i++) {
        oncoming(graph, car, p, 40);
        step(ai, p);
        expect(measure(graph, car, rider).ahead, "never up beside it").toBeLessThan(-(car.half + rider.half));
      }
      expect(car.kerbLog.pass).toContain("/follow/oncoming/");
      expect(rider.followedS).toBeGreaterThan(30);
      expect(car.speed * 3.6, "behind it at its pace").toBeLessThan(RIDER_KMH + 1);
      Object.assign(p, farPlayer());
      let least = Infinity;
      let over = 0;
      drive(ai, graph, car, rider, p, 60 * 20, (m) => {
        least = Math.min(least, m.gap);
        over = Math.max(over, overCentre(graph, car));
      });
      expect(measure(graph, car, rider).ahead, "got by").toBeGreaterThan(car.half + rider.half);
      expect(least).toBeGreaterThanOrEqual(ENOUGH_GAP.value);
      expect(over, "across the centre").toBeGreaterThan(0);
      expect(rider.followedS, "0 a second after no car stays behind it").toBe(0);
    } finally {
      world.free();
    }
  });

  it("stays behind it where はみ出し禁止 forbids crossing (follow: noOvertake), for good", () => {
    const { world, graph, ai, seg, inside } = traffic(street(4.3, 0), true);
    try {
      const p = farPlayer();
      const car = placeSedan(ai, inside, seg, 30, p);
      const rider = adoptRider(ai, seg, car.dir, car.s + 40);
      for (let i = 0; i < 60 * 60; i++) {
        step(ai, p);
        expect(measure(graph, car, rider).ahead).toBeLessThan(-(car.half + rider.half));
      }
      expect(car.kerbLog.pass).toContain("/follow/noOvertake/");
    } finally {
      world.free();
    }
  });

  it("ends a follow once no rider is about it any longer (traffic_kerb_follow counts a later one from its start)", () => {
    const { world, seg, ai, inside } = traffic(street(4.3, 0), true);
    try {
      const p = farPlayer();
      const car = placeSedan(ai, inside, seg, 30, p);
      const rider = adoptRider(ai, seg, car.dir, car.s + 40);
      for (let i = 0; i < 60 * 12; i++) step(ai, p);
      expect(car.kerbLog.follow?.riderId).toBe(rider.id);
      ai.release(rider);
      for (let i = 0; i < 60 * 5; i++) step(ai, p);
      expect(car.kerbLog.follow).toBeNull();
    } finally {
      world.free();
    }
  });

  it("weighs the oncoming in time, not distance: a fast car 150 m off stops the crossing, a standing one does not", () => {
    // The pass of a 14.6 km/h rider 10 m ahead at 30 km/h takes 5.2 s and 44 m: a car at 60 km/h
    // covers 87 m in it.
    expect(isOncomingClear(10, 4.5, 1.85, 30 / 3.6, RIDER_KMH / 3.6, [{ ahead: 150, speed: 60 / 3.6 }])).toBe(
      false,
    );
    expect(isOncomingClear(10, 4.5, 1.85, 30 / 3.6, RIDER_KMH / 3.6, [{ ahead: 150, speed: 0 }])).toBe(true);
    // A pass whose end lies beyond the 220 m in sight is not taken.
    expect(isOncomingClear(40, 12, 1.85, 15 / 3.6, RIDER_KMH / 3.6, [])).toBe(false);
  });
});

describe("once beside the rider (the decision held until the rear is 3 m past it)", () => {
  it("never moves back left though something comes the other way: a bus across the centre keeps out and gets by at 1 m", () => {
    // A bus on a two-way 9 m street crosses the centre about 0.8 m to pass at 1 m (design §1.4: 0.51 m
    // in its own side, 0.46 m weighed with the margin). Something oncoming appears with its nose 2 m
    // past the rider's tail: a fresh decision would be a follow, its shift back toward the rider.
    const { world, graph, ai, seg, inside } = traffic(street(9, 0));
    try {
      const p = farPlayer();
      const s = MIDDLE - 100;
      const car = adoptBus(ai, inside, seg, 1, s, 30);
      const rider = adoptRider(ai, seg, 1, s + 45);
      step(ai, p);
      let most = 0;
      let backLeft = 0;
      let least = Infinity;
      let isOncoming = false;
      let isBeside = false;
      let slowest = Infinity;
      for (let i = 0; i < 60 * 40; i++) {
        const m = measure(graph, car, rider);
        isOncoming ||= m.ahead > 2 - (car.half + rider.half);
        if (isOncoming) {
          const travel = travelOf(graph, seg, 1);
          p.at
            .copy(car.object.position)
            .addScaledVector(travel, 60)
            .addScaledVector(new Vector3(-travel.z, 0, travel.x), 2.5);
          p.forward.copy(travel).negate();
          p.speed = 8;
        }
        step(ai, p);
        const after = measure(graph, car, rider);
        if (after.isAlongside) {
          isBeside = true;
          backLeft = Math.max(backLeft, most - car.kerb.shift);
          least = Math.min(least, after.gap);
          slowest = Math.min(slowest, after.kmh);
        }
        most = Math.max(most, car.kerb.shift);
      }
      expect(isBeside).toBe(true);
      expect(most, "across the centre").toBeGreaterThan(0.7);
      expect(backLeft, "never back left beside it").toBeLessThan(1e-9);
      expect(least).toBeGreaterThanOrEqual(ENOUGH_GAP.value);
      // The pass held is the one without a cap: no 20 km/h of a fresh capped decision beside it.
      expect(slowest).toBeGreaterThan(25);
      expect(measure(graph, car, rider).ahead, "got by").toBeGreaterThan(car.half + rider.half);
    } finally {
      world.free();
    }
  });
});

describe("a follow too late to stay behind with ease (A1's rule)", () => {
  // Two-way 4.3 m: the sedan crosses the centre about 1.4 m to pass. Something comes the other way
  // with the car's nose this far short of the rider's tail: the decision turns to follow (oncoming).
  // Within the stopping distance at 3 m/s² (plus a metre) it is too late: the car keeps its shift
  // (across the centre) and drops back, never finishing the pass; farther, it follows at once.
  it.each([
    [1, true],
    [3, true],
    [5, true],
    [8, false],
  ])(
    "something oncoming with the nose %s m short of the tail: drops back with its shift kept (%s), never past the rider",
    (tailAhead, isLate) => {
      const { world, graph, ai, seg, inside } = traffic(street(4.3, 0));
      try {
        const p = farPlayer();
        const car = placeSedan(ai, inside, seg, 35, p);
        const rider = adoptRider(ai, seg, car.dir, car.s + 50);
        let isOncoming = false;
        let wasDropping = false;
        let lastAtDrop: unknown = "unset";
        let isBack = false;
        let shiftAtTurn = 0;
        let leftWhileCommitted = 0;
        for (let i = 0; i < 60 * 40; i++) {
          const m = measure(graph, car, rider);
          const tail = -m.ahead - car.half - rider.half;
          if (!isOncoming && car.kerb.shift > 1.2 && tail < tailAhead) {
            isOncoming = true;
            shiftAtTurn = car.kerb.shift;
          }
          // Too late to stop behind at ease (3 m/s², plus a metre), or beside it: no move left until
          // the car is back behind it with ease.
          const closing = Math.max(0, car.speed - rider.speed);
          const isCommitted = tail < closing ** 2 / (2 * 3) + 1;
          if (isOncoming && !isCommitted && tail > 0) isBack = true;
          if (isOncoming) {
            const travel = travelOf(graph, car.seg, car.dir);
            p.at
              .copy(car.object.position)
              .addScaledVector(travel, 40)
              .addScaledVector(new Vector3(-travel.z, 0, travel.x), 3);
            p.forward.copy(travel).negate();
            p.speed = 8;
          }
          step(ai, p);
          const isDropping = car.kerb.dropping !== null;
          if (isDropping && !wasDropping) lastAtDrop = car.kerb.last;
          wasDropping ||= isDropping;
          if (isOncoming && !isBack)
            leftWhileCommitted = Math.max(leftWhileCommitted, shiftAtTurn - car.kerb.shift);
          const after = measure(graph, car, rider);
          expect(after.ahead, "never past it").toBeLessThan(car.half + rider.half);
          if (after.isAlongside) expect(isSidePassOffence(after.gap, after.kmh)).toBe(false);
        }
        expect(isOncoming).toBe(true);
        expect(wasDropping).toBe(isLate);
        expect(measure(graph, car, rider).ahead, "behind it at the end").toBeLessThan(
          -(car.half + rider.half),
        );
        expect(car.kerbLog.pass).toContain("/follow/oncoming/");
        // One frame's step of slack: the test reads "back behind" a frame apart from the car.
        expect(leftWhileCommitted, "shift kept until back behind it with ease").toBeLessThan(
          SHIFT_RATE.value / 60 + 1e-9,
        );
        if (isLate) expect(lastAtDrop, "the pass before is not kept").toBeNull();
      } finally {
        world.free();
      }
    },
  );
});

describe("a rider standing just before a 横断歩道 (第38条第2項 has no exception for bicycles)", () => {
  it("stays behind it (follow: crosswalk), never alongside", () => {
    const { world, graph, ai, seg, inside } = traffic(street(9, 0));
    try {
      const p = farPlayer();
      const car = placeSedan(ai, inside, seg, 35, p);
      const front = car.s + 70;
      ai.crossings = [crosswalk(seg, car.dir, front + 3)];
      const rider = adoptRider(ai, seg, car.dir, front - 5, { haltAt: () => front });
      for (let i = 0; i < 60 * 30; i++) {
        step(ai, p);
        expect(measure(graph, car, rider).ahead).toBeLessThan(-(car.half + rider.half));
      }
      expect(rider.speed).toBeLessThan(0.1);
      expect(car.speed).toBeLessThan(0.1);
      expect(car.kerbLog.pass).toContain("/follow/crosswalk/");
    } finally {
      world.free();
    }
  });

  it("drives on after overshooting it while dropping back: a rider stopped behind it is no car in front", () => {
    // The sedan passes within its own side at 37 km/h; the rider halts with its front 3 m before a
    // crosswalk (about 4 m on) as the car comes up, this far behind its tail. A standing rider there
    // turns the pass into a follow (crosswalk), too late from the far starts: the car drops back and
    // cannot stop before its nose is past the rider's front. Each start must end past the crosswalk,
    // none held for good beside the rider that now stands behind it.
    let overshot = 0;
    for (const tailAtHalt of [8, 10, 12, 14, 16, 18]) {
      const { world, graph, ai, seg, inside } = traffic(street(9, 0));
      try {
        const p = farPlayer();
        const car = placeSedan(ai, inside, seg, 35, p);
        let halt = Infinity;
        const rider = adoptRider(ai, seg, car.dir, car.s + 40, { haltAt: () => halt });
        let isPastWhileDropping = false;
        for (let i = 0; i < 60 * 60; i++) {
          const m = measure(graph, car, rider);
          const tail = -m.ahead - car.half - rider.half;
          if (halt === Infinity && car.kerb.shift > 0.3 && tail < tailAtHalt) {
            halt = rider.s + rider.half + 4;
            ai.crossings = [crosswalk(seg, car.dir, halt + 3)];
          }
          step(ai, p);
          const isPastFront = measure(graph, car, rider).ahead + car.half > rider.half;
          if (car.kerb.dropping !== null && isPastFront) isPastWhileDropping = true;
        }
        if (isPastWhileDropping) overshot++;
        expect(rider.speed).toBeLessThan(0.1);
        expect(car.s, `tail ${tailAtHalt} m: past the crosswalk`).toBeGreaterThan(halt + 3 + car.half);
      } finally {
        world.free();
      }
    }
    expect(overshot, "some start overshoots while dropping back").toBeGreaterThan(0);
  });
});

describe("the rider it stays behind is the car in front", () => {
  it("wherever across it rides (as 第50条 in AutoDriver): taken in on its lane 2.2 m and more from the car's line, the car stops behind its rear as behind a car", () => {
    // Three lanes each way: the rider is more than 2.2 m left of the car's line (the look's band). It
    // stands just before a 横断歩道, so the car stays behind it (follow: crosswalk). TrafficAI has no
    // junction-box rule of its own (AutoDriver's 第50条): every rule it has reads the car in front
    // from the look, so a rider taken in there is the car in front for all of them.
    const { world, graph, ai, seg, inside } = traffic(street(16, 0));
    try {
      seg.lanes = 3;
      const p = farPlayer();
      const car = placeSedan(ai, inside, seg, 35, p);
      const front = car.s + 70;
      ai.crossings = [{ seg, s: car.dir === 1 ? front + 3 : seg.length - front - 3 }];
      const rider = adoptRider(ai, seg, car.dir, front - 5, { haltAt: () => front });
      for (let i = 0; i < 60 * 30; i++) step(ai, p);
      const m = measure(graph, car, rider);
      const apart = m.gap + SEDAN_HALF_WIDTH + RIDER_HALF_WIDTH;
      expect(apart, "beyond the look's 2.2 m band").toBeGreaterThan(2.2);
      expect(car.speed).toBeLessThan(0.05);
      // 2.5 m from its front to the rider's rear, as behind a standing sedan (trafficRearGap.test.ts).
      const clear = -m.ahead - car.half - rider.half;
      expect(clear).toBeCloseTo(2.5, 0);
    } finally {
      world.free();
    }
  });
});

describe("a rider that yields (第27条第2項)", () => {
  it("is passed at 10 km/h or under with 0.2 m or more, by a bus that stayed behind it while it rode", () => {
    // A bus on a two-way 9 m street with はみ出し禁止: 0.46 m within its own side, under the 0.5 m a
    // capped pass needs (follow). Once the rider stops at the edge and yields, the yield's pass.
    const { world, graph, ai, seg, inside } = traffic(street(9, 0), true);
    try {
      const p = farPlayer();
      const s = MIDDLE - 100;
      const car = adoptBus(ai, inside, seg, 1, s, 30);
      let isYielding = false;
      let halt = Infinity;
      const rider = adoptRider(ai, seg, 1, s + 40, { isYielding: () => isYielding, haltAt: () => halt });
      for (let i = 0; i < 60 * 20; i++) {
        step(ai, p);
        expect(measure(graph, car, rider).ahead).toBeLessThan(-(car.half + rider.half));
      }
      expect(car.kerbLog.pass).toMatch(/\/follow\/(noOvertake|noRoom)\//);
      halt = rider.s + rider.half + 2;
      isYielding = true;
      let fastest = 0;
      let least = Infinity;
      drive(ai, graph, car, rider, p, 60 * 40, (m) => {
        fastest = Math.max(fastest, m.kmh);
        least = Math.min(least, m.gap);
      });
      expect(measure(graph, car, rider).ahead, "got by").toBeGreaterThan(car.half + rider.half);
      expect(fastest).toBeLessThanOrEqual(YIELD_PASS.value.kmh + 0.5);
      expect(least).toBeGreaterThanOrEqual(YIELD_PASS.value.gapM);
    } finally {
      world.free();
    }
  });
});

describe("the rider's own look", () => {
  it("does not brake for a car overtaking it", () => {
    const { world, graph, ai, seg, inside } = traffic(street(9, 0));
    try {
      const p = farPlayer();
      const car = placeSedan(ai, inside, seg, 35, p);
      const rider = adoptRider(ai, seg, car.dir, car.s + 40);
      let slowest = Infinity;
      for (let i = 0; i < 60 * 25; i++) {
        step(ai, p);
        const m = measure(graph, car, rider);
        if (m.ahead > 0 && m.ahead < 30) slowest = Math.min(slowest, rider.speed * 3.6);
      }
      expect(measure(graph, car, rider).ahead).toBeGreaterThan(30);
      expect(slowest).toBeGreaterThan(RIDER_KMH - 0.3);
    } finally {
      world.free();
    }
  });

  it("queues behind a standing car on its line (it does not slip by on the left)", () => {
    const { world, graph, ai, seg, inside } = traffic(street(9, 0));
    try {
      const p = farPlayer();
      const car = placeSedan(ai, inside, seg, 0, p);
      // The car stands where it is.
      (car as unknown as { accel: number }).accel = 0;
      const rider = adoptRider(ai, seg, car.dir, car.s - 40);
      for (let i = 0; i < 60 * 30; i++) step(ai, p);
      expect(rider.speed).toBeLessThan(0.05);
      expect(measure(graph, car, rider).ahead).toBeGreaterThan(car.half + rider.half);
    } finally {
      world.free();
    }
  });
});

describe("the traffic with and without a rider", () => {
  // Nine streets 720 m long about 111 m apart (as trafficPilot.test.ts), filled with no clock, out of view.
  const streets: RoadLine[] = Array.from({ length: 9 }, (_, i) => ({
    coords: [139.756, 35.68 + (i - 4) * 0.001, 139.764, 35.68 + (i - 4) * 0.001],
    width: 9,
    kind: "local",
    oneway: 0,
  }));

  function filled(withRider: boolean) {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const graph = new RoadGraph(streets, frame);
    const ai = new TrafficAI(new Scene(), world, () => 0);
    ai.setGraph(graph, false);
    ai.isSeen = () => false;
    if (withRider) adoptRider(ai, graph.segments[0], 1, 100);
    for (let i = 0; i < 120; i++) ai.update(1 / 60, FOCUS, FOCUS, new Vector3(0, 0, 1), 0);
    return { world, ai, inside: ai as unknown as Inside };
  }

  it("draws the same spawns: the spawn's random state ends the same, the rider counted apart from the target", () => {
    const a = filled(false);
    const b = filled(true);
    try {
      expect(b.inside.serial).toBe(a.inside.serial);
      expect(a.ai.counts()).toEqual({ all: a.ai.targetCount(), generic: a.ai.targetCount(), adopted: 0 });
      expect(b.ai.counts()).toEqual({ all: b.ai.targetCount() + 1, generic: b.ai.targetCount(), adopted: 1 });
    } finally {
      a.world.free();
      b.world.free();
    }
  });
});

describe("the room and the assumptions", () => {
  it("gives a sedan on a two-way 9 m street 0.605 m within its own side and the far edge less 0.3 m across", () => {
    const { roomOwn, roomAcross } = kerbRoom(7.5, 1.625, SEDAN_HALF_WIDTH, true);
    expect(roomOwn).toBeCloseTo(1.625 - SEDAN_HALF_WIDTH - KERB_ROOM_KEEP.value.centreM, 9);
    expect(roomAcross).toBeCloseTo(1.625 - SEDAN_HALF_WIDTH + 3.75 - KERB_ROOM_KEEP.value.edgeM, 9);
    // One-way: its own side is the whole carriageway.
    const oneWay = kerbRoom(4.25, 0, SEDAN_HALF_WIDTH, false);
    expect(oneWay.roomOwn).toBe(oneWay.roomAcross);
  });

  it("says of each value that it is not the law's and why", () => {
    for (const [name, entry] of Object.entries(TRAFFIC_KERB_ASSUMPTIONS)) {
      expect(entry.verified, name).toBe(false);
      expect(entry.reason.length, name).toBeGreaterThan(10);
    }
  });
});

describe("a pass not yet out for when the nose comes to the tail (Fable's review of T1)", () => {
  // The rider moves 1 m right with its tail 2–5 m ahead of the car's nose: the decision turns into a
  // wider pass the car has not moved out for (across the centre where it may). Held beside the rider
  // as it was, that pass had the car speed up past it 0.27–0.70 m off at 30–37 km/h. Guaranteed: it
  // drops back with its shift kept instead, never speeding up while beside the rider closer than
  // 1 m; it goes by only once out (at 1 m or more), or stays behind.
  const cases: Array<[string, number, boolean]> = [];
  for (const tail of [2, 3, 4, 5]) {
    cases.push([`sedan, two-way 9 m, tail ${tail} m`, tail, false]);
    cases.push([`bus, two-way 9 m, tail ${tail} m`, tail, true]);
  }
  cases.push(["sedan, two-way 4.3 m, tail 3 m", 3, false]);
  it.each(cases)("%s: never speeds up beside it under 1 m", (_name, tailAt, isBus) => {
    const width = _name.includes("4.3") ? 4.3 : 9;
    const { world, graph, ai, seg, inside } = traffic(street(width, 0));
    try {
      const p = farPlayer();
      const car = isBus ? adoptBus(ai, inside, seg, 1, MIDDLE - 100, 35) : placeSedan(ai, inside, seg, 37, p);
      let edge = 0.35;
      const rider = adoptRider(ai, seg, car.dir, car.s + 50, { edge: () => edge });
      step(ai, p);
      let isStepped = false;
      let previous = Infinity;
      let risesClose = 0;
      let leastBy = Infinity;
      for (let i = 0; i < 60 * 40; i++) {
        const m = measure(graph, car, rider);
        const tail = -m.ahead - car.half - rider.half;
        if (!isStepped && car.kerb.shift > 0.3 && tail < tailAt) {
          isStepped = true;
          edge = 1.35;
        }
        step(ai, p);
        const after = measure(graph, car, rider);
        const isClose = after.isAlongside && after.gap < ENOUGH_GAP.value;
        if (isClose && after.kmh > previous + 0.01) risesClose++;
        // Going by: from its rear past the rider's centre to past the rider's front.
        const isGoingBy = after.ahead > car.half - rider.half && after.ahead < car.half + rider.half;
        if (isGoingBy) leastBy = Math.min(leastBy, after.gap);
        previous = after.kmh;
      }
      expect(isStepped).toBe(true);
      expect(risesClose, "frames speeding up beside it under 1 m").toBe(0);
      if (Number.isFinite(leastBy))
        expect(leastBy, "goes by only at 1 m or more").toBeGreaterThanOrEqual(ENOUGH_GAP.value);
    } finally {
      world.free();
    }
  });
});

// 33 starts of 60 s each: 7.3–7.5 s with four test files at once under load (PR B3's look weighs more).
describe("a standing rider the car's nose has got past (Fable's review of T1)", { timeout: 30_000 }, () => {
  // As the crosswalk overshoot above, from starts 0.25 m apart: the rider halts 3 m before a crosswalk
  // as the car comes up, too late for some starts to stop behind it. Before the fix the rider was no
  // car in front for one frame only, and from the next the look took its centre in again: 5 sedans
  // and 17 buses of 149 starts stood beside it for good. Guaranteed: no car comes to rest with its
  // nose more than 0.5 m past the rider's tail; each either goes past the crosswalk or waits behind.
  it.each([false, true])("bus %s: never stands for good with its nose past the rider's tail", (isBus) => {
    const stuck: string[] = [];
    for (let k = 0; k <= 32; k++) {
      const tailAtHalt = (isBus ? 18 : 19) + k * 0.25;
      const { world, graph, ai, seg, inside } = traffic(street(9, 0));
      try {
        const p = farPlayer();
        const car = isBus
          ? adoptBus(ai, inside, seg, 1, MIDDLE - 100, 35)
          : placeSedan(ai, inside, seg, 37, p);
        let halt = Infinity;
        const rider = adoptRider(ai, seg, car.dir, car.s + 50, { haltAt: () => halt });
        step(ai, p);
        for (let i = 0; i < 60 * 60; i++) {
          const m = measure(graph, car, rider);
          const tail = -m.ahead - car.half - rider.half;
          if (halt === Infinity && car.kerb.shift > 0.3 && tail < tailAtHalt) {
            halt = rider.s + rider.half + 4;
            ai.crossings = [crosswalk(seg, car.dir, halt + 3)];
          }
          step(ai, p);
        }
        const m = measure(graph, car, rider);
        const noseIntoRider = m.ahead + car.half - -rider.half;
        const isPastCrosswalk = car.s > halt + 3 + car.half;
        if (!isPastCrosswalk && noseIntoRider > 0.5)
          stuck.push(`${tailAtHalt} m: ${noseIntoRider.toFixed(2)}`);
      } finally {
        world.free();
      }
    }
    expect(stuck).toEqual([]);
  });
});

describe("a car its own pilot pulls in toward the kerb (a bus at its stop)", () => {
  it("stays behind a rider it would let be in its lane (three lanes each way, pulled in 2.66 m)", () => {
    // Before the fix the gap was weighed on the lane's line only: the rider was let be (more than 1 m
    // off the line) and the bus pulled in onto it, up to 0.48 m into it (Fable's review).
    const { world, graph, ai, seg, inside } = traffic(street(16, 0));
    try {
      seg.lanes = 3;
      const p = farPlayer();
      const adopted = ai.adopt({
        kind: "bus",
        seg,
        dir: 1,
        s: MIDDLE - 100,
        speed: 25 / 3.6,
        pilot: { next: () => null, cruise: () => 30 / 3.6, haltAhead: () => Infinity, shiftAt: () => 2.66 },
        loadSeed: 1,
        vehicle: bus(),
      })!;
      const car = inside.cars.find((c) => c.object === adopted.object)!;
      const rider = adoptRider(ai, seg, 1, MIDDLE - 60);
      for (let i = 0; i < 60 * 30; i++) {
        step(ai, p);
        const m = measure(graph, car, rider);
        if (m.isAlongside) expect(m.gap, "never into the rider").toBeGreaterThan(0);
      }
      expect(measure(graph, car, rider).ahead, "behind it").toBeLessThan(-(car.half + rider.half));
      expect(car.kerbLog.pass).toContain("/follow/noRoom/");
    } finally {
      world.free();
    }
  });
});

describe("a rider that stops while a car stays behind it", () => {
  it("is passed once the oncoming has gone though the car stood behind it 0.23 m off in its lane (a bus, two-way 9 m)", () => {
    // The bus follows (oncoming: 0.46 m within its own side is under 0.5 m), the rider stops (not
    // yielding), the bus stands behind it, then the oncoming goes: a pass across the centre. A car
    // moves sideways only moving forward, so it creeps by at 10 km/h (YIELD_PASS) while out under
    // 0.5 m instead of waiting behind until out (for good).
    const { world, graph, ai, seg, inside } = traffic(street(9, 0));
    try {
      const p = farPlayer();
      const s = MIDDLE - 100;
      const car = adoptBus(ai, inside, seg, 1, s, 30);
      let halt = Infinity;
      const rider = adoptRider(ai, seg, 1, s + 40, { haltAt: () => halt });
      for (let i = 0; i < 60 * 25; i++) {
        oncoming(graph, car, p, 40);
        if (i === 60 * 5) halt = rider.s + rider.half + 3;
        step(ai, p);
        expect(measure(graph, car, rider).ahead).toBeLessThan(-(car.half + rider.half));
      }
      expect(rider.speed).toBeLessThan(0.1);
      expect(car.speed).toBeLessThan(0.1);
      Object.assign(p, farPlayer());
      let narrowFastest = 0;
      let least = Infinity;
      drive(ai, graph, car, rider, p, 60 * 40, (m) => {
        if (m.gap < SLOW_LEAST_GAP.value) narrowFastest = Math.max(narrowFastest, m.kmh);
        least = Math.min(least, m.gap);
      });
      expect(measure(graph, car, rider).ahead, "got by").toBeGreaterThan(car.half + rider.half);
      expect(narrowFastest).toBeLessThanOrEqual(YIELD_PASS.value.kmh + 0.5);
      expect(least).toBeGreaterThanOrEqual(YIELD_PASS.value.gapM);
    } finally {
      world.free();
    }
  });
});

describe("a left turn within 30 m (no 巻き込み)", () => {
  // A crossroads 600 m along the street (two-way 9 m every way); a bus 28 m short of it, a rider
  // 13 m short of it. The bus's pilot turns left (west) or goes on north.
  const cross: RoadLine[] = [
    { coords: [139.76, 35.68 - 600 * LAT, 139.76, 35.68], width: 9, kind: "local", oneway: 0 },
    { coords: [139.76, 35.68, 139.76, 35.68 + 300 * LAT], width: 9, kind: "local", oneway: 0 },
    { coords: [139.76, 35.68, 139.76 - 0.003, 35.68], width: 9, kind: "local", oneway: 0 },
    { coords: [139.76, 35.68, 139.76 + 0.003, 35.68], width: 9, kind: "local", oneway: 0 },
  ];

  function approach(isLeft: boolean) {
    const { world, graph, ai, inside } = traffic(cross);
    try {
      const south = graph.segments.find((g) => g.length > 500)!;
      const isWest = (g: Segment) => graph.sample(g, g.length / 2).pos.x < -50;
      const isNorth = (g: Segment) => graph.sample(g, g.length / 2).pos.z < -50;
      const adopted = ai.adopt({
        kind: "bus",
        seg: south,
        dir: 1,
        s: south.length - 28,
        speed: 25 / 3.6,
        pilot: {
          next: (_g, _last, endNode, options) => {
            const seg = options.find((o) => (isLeft ? isWest(o) : isNorth(o)));
            return seg ? { seg, dir: seg.from === endNode ? 1 : -1 } : null;
          },
          cruise: () => 30 / 3.6,
          haltAhead: () => Infinity,
          shiftAt: () => 0,
        },
        loadSeed: 1,
        vehicle: bus(),
      })!;
      const car = inside.cars.find((c) => c.object === adopted.object)!;
      const rider = adoptRider(ai, south, 1, south.length - 13);
      const p = farPlayer();
      const seen: string[] = [];
      let isBesideBefore = false;
      step(ai, p);
      for (let i = 0; i < 60 * 6 && rider.seg === south; i++) {
        step(ai, p);
        if (car.kerbLog.pass && seen.at(-1) !== car.kerbLog.pass) seen.push(car.kerbLog.pass);
        const isSouth = car.seg === south && rider.seg === south;
        if (isSouth && measure(graph, car, rider).ahead > -(car.half + rider.half)) isBesideBefore = true;
      }
      return { seen, isBesideBefore };
    } finally {
      world.free();
    }
  }

  it("stays behind the rider when turning left, and passes it when going on", () => {
    const left = approach(true);
    expect(left.seen.some((d) => d.includes("/follow/leftTurn/"))).toBe(true);
    expect(left.seen.some((d) => d.includes("/pass/"))).toBe(false);
    expect(left.isBesideBefore).toBe(false);
    const on = approach(false);
    expect(on.seen.some((d) => d.includes("/pass/"))).toBe(true);
    expect(on.seen.some((d) => d.includes("/follow/leftTurn/"))).toBe(false);
  });
});

/**
 * A two-way 5.5 m street; a rider 300 m along it, standing yielding (第27条第2項) when `kmh` is 0, or
 * riding at `kmh`; a passenger car (4.6 × 1.8 m, adopted) 60 m behind it; another standing in the
 * other way's lane until 40 s, its front `k` m past where the rider started. When the car got by the
 * standing one (its rear past the other's rear, s; null: not in 40 s), and the least gap across
 * between their bodies while alongside (m).
 */
function backBy(k: number, kmh: number): { byAtS: number | null; nearest: number } {
  const { world, ai, seg, inside } = traffic(street(5.5, 0));
  try {
    let time = 0;
    const onward: CarPilot = {
      next: () => null,
      cruise: (limit) => limit * 0.85,
      haltAhead: () => Infinity,
      shiftAt: () => 0,
    };
    adoptRider(ai, seg, 1, 300, { kmh, isYielding: () => kmh === 0 });
    const car = (o: { dir: 1 | -1; s: number; speed: number; pilot: CarPilot; loadSeed: number }) => {
      const adopted = ai.adopt({ kind: "unmarked", ...o, seg, vehicle: body("unmarked", 4.6, 1.8, 1.5) })!;
      return inside.cars.find((c) => c.object === adopted.object)!;
    };
    const back = car({ dir: 1, s: 240, speed: 8, pilot: onward, loadSeed: 2 });
    // Its own way runs from the street's far end: its s there.
    const standS = seg.length - (300 + k);
    const standing = car({
      dir: -1,
      s: standS,
      speed: 0,
      pilot: { ...onward, haltAhead: (c) => (time < 40 ? Math.max(0, standS + 2.3 - c.s) : Infinity) },
      loadSeed: 3,
    });
    const p = farPlayer();
    const travel = new Vector3();
    let nearest = Infinity;
    let byAtS: number | null = null;
    for (let i = 0; i < 60 * 40 && byAtS === null; i++) {
      time = i / 60;
      step(ai, p);
      travel.set(Math.sin(back.object.rotation.y), 0, Math.cos(back.object.rotation.y));
      const d = standing.object.position.clone().sub(back.object.position);
      const ahead = d.x * travel.x + d.z * travel.z;
      const across = Math.abs(d.x * travel.z - d.z * travel.x);
      const isAlongside = Math.abs(ahead) < back.half + standing.half;
      if (isAlongside) nearest = Math.min(nearest, across - 0.9 - 0.9);
      const isBy = back.s - back.half > seg.length - standing.s + standing.half;
      if (isBy) byAtS = time;
    }
    return { byAtS, nearest };
  } finally {
    world.free();
  }
}

describe("moving back in after a rider with an oncoming car standing ahead", () => {
  /**
   * Back from the rider with its body 0.1–0.3 m right of its line still, the car goes on by the
   * standing car before that moves, never into it, as on main. With the look reaching right as far as
   * its body was out (the fourth review's fix), it took the standing car facing it for the car in
   * front, and that car's look took its body in turn: both stood for good (every placement here; 52 of
   * 2730 in the probe of 2026-12-06, none on main).
   */
  it("goes on by it before it moves, never into it (a rider standing yielding or riding at 8 km/h)", () => {
    const failed: string[] = [];
    const cases: Array<[number, number[]]> = [
      [0, [33, 34, 35, 36, 37, 38]],
      [8, [55, 56, 57, 58]],
    ];
    for (const [kmh, ks] of cases) {
      for (const k of ks) {
        const d = backBy(k, kmh);
        const isBy = d.byAtS !== null && d.nearest > 0;
        if (!isBy) failed.push(`${kmh} km/h, ${k} m: by at ${d.byAtS} s, ${d.nearest.toFixed(3)} m apart`);
      }
    }
    expect(failed).toEqual([]);
  });
});
