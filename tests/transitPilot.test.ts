// The 都営バス's pilot (src/transit/pilot.ts) driving a traffic car (TrafficAI.adopt): it takes the
// roads its pattern's shape runs (and draws nothing from the traffic's random states), halts with its
// front door at a stop's pole, waits at its first stop until the trip leaves, cruises slower when early
// and at the limit when late, stops at a red signal whatever its timetable says, is never taken off by
// the traffic, survives a new graph and treats coming round to the same junction at the same shape
// distance as a loss of its route. The fleet's rules (src/transit/fleet.ts): the cap counts the
// detached buses, who leaves when, who is put back on the reference, and who keeps a trip through a
// reassign.
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { VehicleKind } from "../src/game/vehicleModels";
import { cumulativeM } from "../src/transit/data";
import {
  busCap,
  evictFor,
  isBarred,
  LEAVE_UNSEEN_M,
  leaveReason,
  reappearBar,
  SPAWN_MAX_M,
  shouldReplace,
  splitForReassign,
  type FleetBus,
} from "../src/transit/fleet";
import type { LedgerEntry, ShownBus } from "../src/transit/ledger";
import {
  BusPilot,
  cruiseFor,
  FRONT_DOOR_Z,
  shareOf,
  type PilotRoute,
  type PilotTrip,
  type PilotWorld,
} from "../src/transit/pilot";
import { RouteMemo, routeLine } from "../src/transit/routeMatch";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { TrafficAI, type AdoptedCar } from "../src/world/traffic-ai";
import type { Approach, TrafficControl } from "../src/world/trafficControl";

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
/** A line through points given in metres (x east, y north). */
const line = (pts: XY[], oneway: 0 | 1, width = 12): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width,
  kind: "local",
  oneway,
});
const at = ([x, y]: XY) => frame.toLocal(...geo([x, y]), frame.origin.h).setY(0);

/** The traffic on `lines`, every road 40 km/h, all in view (no car of its own appears). */
function traffic(lines: RoadLine[], control: TrafficControl | null = null) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) seg.limit = 40;
  const ai = new TrafficAI(new Scene(), world, () => 0, control);
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  return { world, graph, ai };
}

const run = (ai: TrafficAI, seconds: number, focus = new Vector3()) => {
  for (let i = 0; i < seconds * 60; i++) ai.update(1 / 60, focus, focus, new Vector3(0, 0, 1), 0);
};

/**
 * A pattern along `shape` (metres) calling at `poles` (metres; each stop's distance is its share of
 * the way along the shape between the ends it lies between, as the build projects them).
 */
function pattern(shape: XY[], poles: XY[], stopShare: number[]) {
  const points = shape.map(geo);
  const length = cumulativeM(points).at(-1) ?? 0;
  const stopM = stopShare.map((s) => s * length);
  const poleAt = poles.map((p) => {
    const v = at(p);
    return { x: v.x, z: v.z };
  });
  return { points, stopM, poleAt };
}

/** The pilot's world over a graph the test may swap: one pattern (0). */
function pilotWorld(p: ReturnType<typeof pattern>, graphOf: () => RoadGraph) {
  const memo = new RouteMemo();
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
    memo,
    bridgedPatterns: new Set(),
  };
  return world;
}

const trip = (p: ReturnType<typeof pattern>, tripId = "00001-1-W-0800"): PilotTrip => ({
  busId: "b1",
  tripId,
  pattern: 0,
  patternId: "00001-1",
  stopIds: p.stopM.map((_, k) => `000${k}-01`),
  stopM: p.stopM,
});

/** Puts a bus under a BusPilot on the first road at `s` (its shape distance `s` too). */
function adoptBus(ai: TrafficAI, seg: Segment, s: number, pilot: BusPilot, speed = 8): AdoptedCar {
  const car = ai.adopt({ kind: "bus", seg, dir: 1, s, speed, pilot, loadSeed: 1 });
  if (!car) throw new Error("not adopted");
  pilot.car = car;
  return car;
}

/** The pole's distance ahead of the bus's front door along its heading (m; + the door is short). */
const doorOff = (car: AdoptedCar, pole: { x: number; z: number }) => {
  const p = car.object.position;
  const yaw = car.object.rotation.y;
  return (pole.x - p.x) * Math.sin(yaw) + (pole.z - p.z) * Math.cos(yaw) - FRONT_DOOR_Z;
};

/** A trip id whose stop `k` is called at (the pilot's 0.85 draw), so a test does not depend on luck. */
const calledTrip = (k: number) => {
  for (let i = 0; ; i++) if (shareOf(`T${i}#${k}`) < 0.5) return `T${i}`;
};

describe("the bus pilot's route", () => {
  it("takes the road its shape turns into at a crossroads and draws nothing from the traffic's random states", () => {
    const c: XY = [0, 150];
    const lines = [
      line([[0, 0], c], 1),
      line([c, [-150, 150]], 1),
      line([c, [0, 300]], 1),
      line([c, [150, 150]], 1),
    ];
    const { world, graph, ai } = traffic(lines);
    try {
      const p = pattern(
        [[0, 0], c, [150, 150]],
        [
          [-7, 5],
          [150, 157],
        ],
        [0.02, 1],
      );
      const pilot = new BusPilot(
        pilotWorld(p, () => graph),
        trip(p),
        40,
      );
      const inside = ai as unknown as { serial: number; cars: Array<{ serial: number }> };
      const spawnSerial = inside.serial;
      const first = graph.segments.find((s) => graph.sample(s, 0).pos.distanceTo(at([0, 0])) < 1)!;
      const car = adoptBus(ai, first, 40, pilot);
      // Putting it on the road takes no spawn draw; driving it takes none of its own.
      expect(inside.serial).toBe(spawnSerial);
      const carSerial = inside.cars[0].serial;
      run(ai, 30);
      const east = graph.segments.find((s) => graph.sample(s, s.length).pos.distanceTo(at([150, 150])) < 1)!;
      expect(car.seg).toBe(east);
      expect(inside.cars[0].serial).toBe(carSerial);
      expect(pilot.lost).toBeNull();
      // Its own distance along the shape followed it round the corner.
      expect(pilot.selfM).toBeGreaterThan(160);
    } finally {
      world.free();
    }
  });

  it("treats coming round to a junction at the same shape distance as its route lost (the matcher has no guard)", () => {
    // Two roads making a ring: A (0,0)→(0,100), B (0,100)→(60,50)→(0,0).
    const lines = [
      line(
        [
          [0, 0],
          [0, 100],
        ],
        1,
      ),
      line(
        [
          [0, 100],
          [60, 50],
          [0, 0],
        ],
        1,
      ),
    ];
    const { world, graph, ai } = traffic(lines);
    try {
      const p = pattern(
        [
          [0, 0],
          [0, 400],
        ],
        [
          [-7, 5],
          [-7, 400],
        ],
        [0.0125, 1],
      );
      const pw = pilotWorld(p, () => graph);
      const pilot = new BusPilot(pw, trip(p), 20);
      const [a, b] = graph.segments;
      const car = adoptBus(ai, a, 20, pilot, 0);
      // Anchored on A (the first frame's haltAhead), before any road is asked.
      pilot.haltAhead(car, 0);
      // A matcher that went wrong: from A at 100 m on B without progress, and from B back onto A.
      const route = pw.route(graph, 0);
      const endA = a.to;
      const endB = b.to;
      pw.memo.set(graph, route.line, { seg: a, dir: 1 }, 100, {
        kind: "leg",
        steps: [{ seg: b, dir: 1, endM: 100 }],
        bridged: false,
        meanDistM: 5,
        pathM: 0,
        landM: 100,
      });
      pw.memo.set(graph, route.line, { seg: b, dir: 1 }, 100, {
        kind: "leg",
        steps: [{ seg: a, dir: 1, endM: 100 }],
        bridged: false,
        meanDistM: 5,
        pathM: 0,
        landM: 100,
      });
      // A's end on the shape at 100 m, as the bad matcher has it.
      const chain = (pilot as unknown as { chain: Array<{ endM: number }> }).chain;
      chain[0].endM = 100;
      chain.splice(1);
      expect(pilot.next(graph, { seg: a, dir: 1 }, endA, [b])).toEqual({ seg: b, dir: 1 });
      expect(pilot.next(graph, { seg: b, dir: 1 }, endB, [a])).toEqual({ seg: a, dir: 1 });
      // Round again from A at 100 m: a loop, so no road (and the loss is kept for the owner).
      expect(pilot.next(graph, { seg: a, dir: 1 }, endA, [b])).toBeNull();
      expect(pilot.lost).not.toBeNull();
    } finally {
      world.free();
    }
  });
});

describe("the bus pilot's bridges", () => {
  // A (0,0)→(0,100), B (0,100)→(50,100), C (50,100)→(50,200): a bridge from A over B onto C.
  const lines = [
    line(
      [
        [0, 0],
        [0, 100],
      ],
      1,
    ),
    line(
      [
        [0, 100],
        [50, 100],
      ],
      1,
    ),
    line(
      [
        [50, 100],
        [50, 200],
      ],
      1,
    ),
  ];
  const setUp = () => {
    const t = traffic(lines);
    const p = pattern(
      [
        [0, 0],
        [0, 100],
        [50, 100],
        [50, 200],
      ],
      [
        [-7, 5],
        [43, 200],
      ],
      [0.025, 1],
    );
    const pw = pilotWorld(p, () => t.graph);
    const pilot = new BusPilot(pw, trip(p), 20);
    const [a, b, c] = t.graph.segments;
    const car = adoptBus(t.ai, a, 20, pilot, 0);
    pilot.haltAhead(car, 0);
    const route = pw.route(t.graph, 0);
    const chain = (pilot as unknown as { chain: Array<{ endM: number }> }).chain;
    chain[0].endM = 100;
    pw.memo.set(t.graph, route.line, { seg: a, dir: 1 }, 100, {
      kind: "leg",
      steps: [
        { seg: b, dir: 1, endM: 150 },
        { seg: c, dir: 1, endM: 250 },
      ],
      bridged: true,
      meanDistM: 4,
      pathM: 150,
      landM: 250,
    });
    // Asked afresh from B at 150 m (no bridge left): the end.
    pw.memo.set(t.graph, route.line, { seg: b, dir: 1 }, 150, { kind: "end", reason: "terminus" });
    return { ...t, pw, pilot, a, b, c };
  };

  it("hands a bridge's roads to the traffic one at a time, and logs the pattern's bridge once", () => {
    const { world, graph, pw, pilot, a, b, c } = setUp();
    try {
      expect(pilot.next(graph, { seg: a, dir: 1 }, a.to, [b])).toEqual({ seg: b, dir: 1 });
      expect(pilot.next(graph, { seg: b, dir: 1 }, b.to, [c])).toEqual({ seg: c, dir: 1 });
      expect(pw.bridgedPatterns.has(0)).toBe(true);
    } finally {
      world.free();
    }
  });

  it("forgets the rest of a bridge when the route memo dropped its answers (RouteMemo.sync)", () => {
    const { world, graph, pilot, a, b, c } = setUp();
    try {
      expect(pilot.next(graph, { seg: a, dir: 1 }, a.to, [b])).toEqual({ seg: b, dir: 1 });
      pilot.dropBridge();
      expect(pilot.next(graph, { seg: b, dir: 1 }, b.to, [c])).toBeNull();
      expect(pilot.ended).toBe("terminus");
    } finally {
      world.free();
    }
  });
});

describe("the bus pilot's stops", () => {
  const road = [
    line(
      [
        [0, 0],
        [0, 600],
      ],
      1,
    ),
  ];
  const shape: XY[] = [
    [0, 0],
    [0, 600],
  ];

  it("halts with its front door within ±0.6 m of the pole of its last stop and stays there, finished", () => {
    const { world, graph, ai } = traffic(road);
    try {
      const p = pattern(
        shape,
        [
          [-7, 10],
          [-7, 300],
        ],
        [10 / 600, 300 / 600],
      );
      const pilot = new BusPilot(
        pilotWorld(p, () => graph),
        trip(p),
        60,
      );
      const car = adoptBus(ai, graph.segments[0], 60, pilot);
      run(ai, 60);
      expect(pilot.calls).toHaveLength(1);
      expect(pilot.calls[0].stopIndex).toBe(1);
      expect(Math.abs(pilot.calls[0].doorOffM)).toBeLessThanOrEqual(0.6);
      expect(car.speed).toBeLessThan(0.1);
      expect(Math.abs(doorOff(car, p.poleAt[1]))).toBeLessThanOrEqual(0.6);
      expect(pilot.finished).toBe(true);
    } finally {
      world.free();
    }
  });

  it("dwells 8–20 s at a stop on the way, its door at the pole, then drives on", () => {
    const { world, graph, ai } = traffic(road);
    try {
      const p = pattern(
        shape,
        [
          [-7, 10],
          [-7, 200],
          [-7, 590],
        ],
        [10 / 600, 200 / 600, 590 / 600],
      );
      const pilot = new BusPilot(
        pilotWorld(p, () => graph),
        trip(p, calledTrip(1)),
        60,
      );
      const car = adoptBus(ai, graph.segments[0], 60, pilot);
      let standing = 0;
      let offAtRest = Infinity;
      for (let t = 0; t < 70 * 60; t++) {
        run(ai, 1 / 60);
        const isAtStop = pilot.calls.length === 1 && car.speed < 0.2 && car.s < 250;
        if (isAtStop) {
          standing += 1 / 60;
          offAtRest = doorOff(car, p.poleAt[1]);
        }
      }
      expect(pilot.calls[0].stopIndex).toBe(1);
      expect(pilot.calls[0].dwellS).toBeGreaterThanOrEqual(8);
      expect(pilot.calls[0].dwellS).toBeLessThanOrEqual(20);
      expect(Math.abs(offAtRest)).toBeLessThanOrEqual(0.6);
      expect(standing).toBeGreaterThan(pilot.calls[0].dwellS - 1);
      expect(car.s).toBeGreaterThan(300);
    } finally {
      world.free();
    }
  });

  it("waits at its first stop while the trip waits to leave, and leaves once it runs", () => {
    const { world, graph, ai } = traffic(road);
    try {
      const p = pattern(
        shape,
        [
          [-7, 60],
          [-7, 590],
        ],
        [60 / 600, 590 / 600],
      );
      const pilot = new BusPilot(
        pilotWorld(p, () => graph),
        trip(p),
        20,
      );
      pilot.reference = { m: p.stopM[0], phase: "waiting" };
      const car = adoptBus(ai, graph.segments[0], 20, pilot, 0);
      run(ai, 60);
      expect(pilot.calls.map((c) => c.stopIndex)).toEqual([0]);
      expect(car.speed).toBeLessThan(0.1);
      expect(Math.abs(doorOff(car, p.poleAt[0]))).toBeLessThanOrEqual(0.6);
      pilot.reference = { m: p.stopM[0], phase: "running" };
      run(ai, 15);
      expect(car.s).toBeGreaterThan(80);
    } finally {
      world.free();
    }
  });

  it("stands where it was put while the trip waits, when its shape begins at the first pole (most do)", () => {
    const { world, graph, ai } = traffic(road);
    try {
      const p = pattern(
        shape,
        [
          [-7, 0],
          [-7, 590],
        ],
        [0, 590 / 600],
      );
      const pilot = new BusPilot(
        pilotWorld(p, () => graph),
        trip(p),
        0,
      );
      pilot.reference = { m: 0, phase: "waiting" };
      const car = adoptBus(ai, graph.segments[0], 1, pilot, 0);
      run(ai, 30);
      expect(car.speed).toBeLessThan(0.1);
      expect(car.s).toBeLessThan(3);
      pilot.reference = { m: 0, phase: "running" };
      run(ai, 15);
      expect(car.s).toBeGreaterThan(30);
    } finally {
      world.free();
    }
  });

  it("stops at a red signal even when late, its front short of the stop line", () => {
    const lineAt = 220;
    let seg0: Segment | null = null;
    const approach = { id: 1, kind: "signal", dir: 1, at: lineAt } as unknown as Approach;
    const control = {
      nextStop: (seg: Segment, dir: 1 | -1, s: number) => {
        const dist = lineAt - s;
        return seg === seg0 && dir === 1 && dist >= -0.5 ? { approach, dist } : null;
      },
      permits: () => "stop",
    } as unknown as TrafficControl;
    const { world, graph, ai } = traffic(road, control);
    try {
      seg0 = graph.segments[0];
      const p = pattern(
        shape,
        [
          [-7, 10],
          [-7, 590],
        ],
        [10 / 600, 590 / 600],
      );
      const pilot = new BusPilot(
        pilotWorld(p, () => graph),
        trip(p),
        80,
      );
      // 300 m behind its reference: it would drive at the road's limit.
      pilot.reference = { m: 380, phase: "running" };
      const car = adoptBus(ai, seg0, 80, pilot);
      run(ai, 40);
      expect(pilot.errorM).toBeGreaterThan(40);
      expect(car.speed).toBeLessThan(0.1);
      expect(car.s + car.half).toBeLessThanOrEqual(lineAt + 0.05);
      expect(car.s + car.half).toBeGreaterThan(lineAt - 1.5);
    } finally {
      world.free();
    }
  });

  it("is never taken off by the traffic: out of view and 700 m from the focus, it stays", () => {
    const { world, graph, ai } = traffic(road);
    try {
      ai.isSeen = () => false;
      const p = pattern(
        shape,
        [
          [-7, 10],
          [-7, 590],
        ],
        [10 / 600, 590 / 600],
      );
      const pilot = new BusPilot(
        pilotWorld(p, () => graph),
        trip(p),
        60,
      );
      const car = adoptBus(ai, graph.segments[0], 60, pilot);
      run(ai, 10, new Vector3(700, 0, 700));
      expect(car.alive).toBe(true);
      expect(ai.objects()).toContain(car.object);
    } finally {
      world.free();
    }
  });

  it("survives a new graph on its way: anchored again, it still halts its door at the pole", () => {
    const first = traffic(road);
    let graph = first.graph;
    const { world, ai } = first;
    try {
      const p = pattern(
        shape,
        [
          [-7, 10],
          [-7, 400],
        ],
        [10 / 600, 400 / 600],
      );
      const pilot = new BusPilot(
        pilotWorld(p, () => graph),
        trip(p),
        60,
      );
      const car = adoptBus(ai, graph.segments[0], 60, pilot);
      run(ai, 10);
      const before = pilot.selfM;
      // The same streets built again: every road a new object (setGraph re-keys the cars).
      graph = new RoadGraph(road, frame);
      for (const seg of graph.segments) seg.limit = 40;
      ai.setGraph(graph, false);
      run(ai, 1 / 60);
      expect(car.alive).toBe(true);
      expect(car.seg).toBe(graph.segments[0]);
      expect(Math.abs(pilot.selfM - before)).toBeLessThan(5);
      run(ai, 70);
      expect(pilot.calls).toHaveLength(1);
      expect(Math.abs(doorOff(car, p.poleAt[1]))).toBeLessThanOrEqual(0.6);
    } finally {
      world.free();
    }
  });

  it("drops a stop it decided on when the pole leaves the chain's roads, and calls at the next one", () => {
    const first = traffic(road);
    let graph = first.graph;
    const { world, ai } = first;
    try {
      const p = pattern(
        shape,
        [
          [-7, 10],
          [-7, 200],
          [-7, 590],
        ],
        [10 / 600, 200 / 600, 590 / 600],
      );
      // On the second graph the middle pole lies 60 m off the road: it no longer projects.
      const moved = p.poleAt.map((pole, k) => (k === 1 ? { x: pole.x - 60, z: pole.z } : pole));
      const routes = new WeakMap<RoadGraph, PilotRoute>();
      const world2: PilotWorld = {
        graph: () => graph,
        route: (g) => {
          let r = routes.get(g);
          if (!r) {
            r = { line: routeLine(p.points, frame), poles: g === first.graph ? p.poleAt : moved };
            routes.set(g, r);
          }
          return r;
        },
        memo: new RouteMemo(),
        bridgedPatterns: new Set(),
      };
      const pilot = new BusPilot(world2, trip(p, calledTrip(1)), 60);
      const car = adoptBus(ai, graph.segments[0], 60, pilot);
      // On until it has decided on the middle stop, still moving.
      for (let t = 0; t < 60 * 60 && !pilot.isCalling; t++) run(ai, 1 / 60);
      expect(pilot.isCalling).toBe(true);
      expect(car.speed).toBeGreaterThan(1);
      graph = new RoadGraph(road, frame);
      for (const seg of graph.segments) seg.limit = 40;
      ai.setGraph(graph, false);
      run(ai, 90);
      expect(pilot.calls.map((c) => c.stopIndex)).toEqual([2]);
      expect(pilot.finished).toBe(true);
    } finally {
      world.free();
    }
  });
});

describe("the bus pilot's cruise (the rubber band)", () => {
  it("cruises at min(limit, 50 km/h) × 0.85, three quarters of it when early, the limit when late", () => {
    const limit = 60 / 3.6;
    const base = (50 / 3.6) * 0.85;
    expect(cruiseFor(limit, null)).toBeCloseTo(base);
    expect(cruiseFor(limit, 0)).toBeCloseTo(base);
    expect(cruiseFor(limit, -61)).toBeCloseTo(base * 0.75);
    expect(cruiseFor(limit, 41)).toBeCloseTo(limit);
    expect(cruiseFor(30 / 3.6, 0)).toBeCloseTo((30 / 3.6) * 0.85);
  });

  it("drives slower when early than on time on the same road", () => {
    const speedAfter = (reference: number) => {
      const { world, graph, ai } = traffic([
        line(
          [
            [0, 0],
            [0, 900],
          ],
          1,
        ),
      ]);
      try {
        const p = pattern(
          [
            [0, 0],
            [0, 900],
          ],
          [
            [-7, 5],
            [-7, 895],
          ],
          [5 / 900, 895 / 900],
        );
        const pilot = new BusPilot(
          pilotWorld(p, () => graph),
          trip(p),
          20,
        );
        pilot.reference = { m: reference, phase: "running" };
        const car = adoptBus(ai, graph.segments[0], 20, pilot, 0);
        run(ai, 20);
        return car.speed;
      } finally {
        world.free();
      }
    };
    const onTime = speedAfter(150);
    const early = speedAfter(-200);
    expect(early).toBeLessThan(onTime * 0.8);
  });
});

describe("the fleet's rules", () => {
  const bus = (over: Partial<FleetBus> = {}): FleetBus => ({
    distM: 200,
    seen: false,
    detached: false,
    lost: false,
    ended: false,
    finished: false,
    standing: false,
    alive: true,
    ...over,
  });

  it("caps the buses at max(3, round(maxAiCars × 0.3)): 3 / 7 / 10", () => {
    expect([10, 22, 34].map(busCap)).toEqual([3, 7, 10]);
  });

  it("counts the detached against the cap: a full fleet takes a nearer trip only by retiring its farthest bus out of view", () => {
    const fleet = [
      bus({ distM: 120 }),
      bus({ distM: 420, detached: true }),
      bus({ distM: 300, detached: true }),
    ];
    expect(evictFor(fleet, 3, 150)).toBe(1);
    // Not 100 m nearer than the farthest out of view: no room.
    expect(evictFor(fleet, 3, 330)).toBeNull();
    // A farthest bus in view is not retired.
    expect(evictFor([bus({ distM: 120 }), bus({ distM: 420, seen: true })], 2, 10)).toBe(0);
    expect(evictFor([bus({ distM: 420, seen: true })], 1, 100)).toBeNull();
    expect(evictFor(fleet, 4, 330)).toBeNull();
  });

  it("never goes over the cap through hour turns where half the buses are detached", () => {
    const cap = busCap(22);
    let fleet: FleetBus[] = Array.from({ length: cap }, (_, i) => bus({ distM: 100 + i * 40 }));
    for (let turn = 0; turn < 5; turn++) {
      // Half detached, and as many new trips spawnable, nearer than the buses.
      fleet = fleet.map((b, i) => (i % 2 === 0 ? { ...b, detached: true } : b));
      for (let k = 0; k < cap / 2; k++) {
        const evicted = evictFor(fleet, cap, 80);
        const isFull = fleet.length >= cap;
        if (isFull && evicted === null) continue;
        if (evicted !== null) fleet.splice(evicted, 1);
        fleet.push(bus({ distM: 80 }));
        expect(fleet.length).toBeLessThanOrEqual(cap);
      }
    }
    expect(fleet.length).toBe(cap);
  });

  it("lets a bus in view leave only when the traffic dropped it or beyond 600 m", () => {
    expect(leaveReason(bus({ seen: true, detached: true, lost: true, finished: true }))).toBeNull();
    expect(leaveReason(bus({ seen: true, alive: false }))).toBe("graph");
    expect(leaveReason(bus({ seen: true, distM: 601 }))).toBe("far");
    expect(leaveReason(bus({ distM: 501 }))).toBe("out_of_sight");
    expect(leaveReason(bus({ distM: 460 }))).toBeNull();
    expect(leaveReason(bus({ finished: true }))).toBe("terminus");
    expect(leaveReason(bus({ lost: true }))).toBe("route_lost");
    // Its route ends ahead: it drives there and leaves once it stands at the end.
    expect(leaveReason(bus({ ended: true }))).toBeNull();
    expect(leaveReason(bus({ ended: true, standing: true }))).toBe("route_end");
    expect(leaveReason(bus({ detached: true }))).toBe("detached");
    expect(leaveReason(bus())).toBeNull();
  });

  it("takes no bus off within 60 m out of view (the player may look behind), but for the graph", () => {
    expect(leaveReason(bus({ distM: 15, detached: true }))).toBeNull();
    expect(leaveReason(bus({ distM: 15, finished: true, lost: true }))).toBeNull();
    expect(leaveReason(bus({ distM: 15, alive: false }))).toBe("graph");
    expect(leaveReason(bus({ distM: 61, detached: true }))).toBe("detached");
  });

  it("keeps a trip from a new bus for 60 s after its bus left, and 180 s on the graph its route ended on", () => {
    const g1 = {};
    const g2 = {};
    const plain = reappearBar("out_of_sight", 1_000, g1);
    expect(isBarred(plain ?? undefined, 60_999, g1)).toBe(true);
    expect(isBarred(plain ?? undefined, 61_000, g1)).toBe(false);
    const ended = reappearBar("route_end", 1_000, g1);
    expect(isBarred(ended ?? undefined, 180_999, g1)).toBe(true);
    // A player standing still keeps one graph: the trip comes back once its reference went on.
    expect(isBarred(ended ?? undefined, 181_000, g1)).toBe(false);
    expect(isBarred(ended ?? undefined, 61_000, g2)).toBe(false);
    expect(isBarred(reappearBar("route_lost", 1_000, g1) ?? undefined, 180_999, g1)).toBe(true);
    // Put back on its reference or making room: the trip may come back at once.
    expect(reappearBar("replaced", 1_000, g1)).toBeNull();
    expect(reappearBar("cap", 1_000, g1)).toBeNull();
  });

  it("puts buses as far as a band beyond the view test's 400 m, and takes them off out of view beyond that", () => {
    expect(SPAWN_MAX_M).toBeGreaterThan(400);
    expect(LEAVE_UNSEEN_M).toBeGreaterThan(SPAWN_MAX_M);
  });

  it("puts a bus back on its reference only beyond 250 m with neither place in view", () => {
    expect(shouldReplace(260, false, false)).toBe(true);
    expect(shouldReplace(-260, false, false)).toBe(true);
    expect(shouldReplace(240, false, false)).toBe(false);
    expect(shouldReplace(260, true, false)).toBe(false);
    expect(shouldReplace(260, false, true)).toBe(false);
    expect(shouldReplace(null, false, false)).toBe(false);
  });

  it("keeps a bus on its own trip through a reassign while the trip has no reference (a too-fast stretch)", () => {
    const entry = (id: string, m: number | null): LedgerEntry => ({
      id,
      source: "timetable",
      pattern: 3,
      profile: 0,
      m,
      stop: 0,
      phase: "running",
      lat: 0,
      lon: 0,
      note: "",
    });
    const entries = new Map([
      ["A", entry("A", null)],
      ["B", entry("B", 900)],
    ]);
    const shown: ShownBus[] = [
      { id: "A", pattern: 3, m: 4800 },
      { id: "B", pattern: 3, m: 880 },
      { id: "C", pattern: 3, m: 100 },
    ];
    const { held, asked } = splitForReassign(shown, entries);
    expect(held.map((b) => b.id)).toEqual(["A"]);
    expect(asked.map((b) => b.id)).toEqual(["B", "C"]);
  });
});
