// The pilot hook (CarPilot, adopt / release, noGenericBus): an adopted car is driven by the traffic
// (signals, gaps, body) while its pilot picks its roads, cruise, halts and shift; it is never counted,
// trimmed, despawned or turned round by the traffic, and a road barred to generic buses gets none.
// The pilot here is a stub: the timetabled bus's own pilot is tested with it (pilot.ts).
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { VehicleKind } from "../src/game/vehicleModels";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { TrafficAI, type AdoptedCar, type CarPilot, type PilotStep } from "../src/world/traffic-ai";
import type { Approach, TrafficControl } from "../src/world/trafficControl";
import { WIDE_ROAD_M } from "../src/world/trafficVolume";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
// The models as their glb files have them (knowledge/large-vehicles-blender.md), without loading them.
const SIZES: Partial<Record<VehicleKind, [number, number, number]>> = {
  bus: [10.5, 2.49, 3.1],
  truck10t: [11.98, 2.49, 3.79],
  truck8t: [8.81, 2.49, 2.78],
  motorbike: [2.1, 0.8, 1.2],
};
vi.mock("../src/game/vehicleModels", async (original) => ({
  ...(await original<typeof import("../src/game/vehicleModels")>()),
  hasVehicleModel: () => true,
  createVehicle: (kind: VehicleKind) => {
    const [length, width, height] = SIZES[kind] ?? [4.6, 1.8, 1.5];
    return { object: new Group(), kind, length, width, height, wheels: [], beacons: [], lamps: new Map() };
  },
}));
beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
type XY = [number, number];
/** A line through points given in metres (x east, y north). */
const line = (pts: XY[], oneway: 0 | 1, width = 12): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width,
  kind: "local",
  oneway,
});
const at = ([x, y]: XY) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);

type Inside = {
  serial: number;
  cars: Array<{ serial: number; pilot: CarPilot | null; route: PilotStep[] }>;
};

/** A pilot that cruises at `cruise` m/s, takes `choose`'s road, halts where `halt` says, shifts `shift` m left. */
function stub(
  over: Partial<{
    choose: (last: PilotStep, endNode: number, options: Segment[]) => PilotStep | null;
    cruise: number;
    halt: (car: AdoptedCar) => number;
    shift: number;
  }> = {},
): CarPilot {
  return {
    next: (_g, last, endNode, options) => {
      if (over.choose) return over.choose(last, endNode, options);
      const seg = options[0];
      return seg ? { seg, dir: seg.from === endNode ? 1 : -1 } : null;
    },
    cruise: () => over.cruise ?? 8,
    haltAhead: (car) => over.halt?.(car) ?? Infinity,
    shiftAt: () => over.shift ?? 0,
  };
}

function traffic(lines: RoadLine[], control: TrafficControl | null = null) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) seg.limit = 40;
  const ai = new TrafficAI(new Scene(), world, () => 0, control);
  // All in view: no car of its own appears, only the adopted ones.
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  return { world, graph, ai, inside: ai as unknown as Inside };
}

const run = (ai: TrafficAI, frames: number, focus = new Vector3()) => {
  for (let i = 0; i < frames; i++) ai.update(1 / 60, focus, focus, new Vector3(0, 0, 1), 0);
};

const straight = (width = 12, oneway: 0 | 1 = 1): RoadLine[] => [
  line(
    [
      [0, 0],
      [0, 400],
    ],
    oneway,
    width,
  ),
];

describe("an adopted car's route and random state", () => {
  it("drives the roads its pilot chooses at a crossroads and draws nothing from either random state", () => {
    // From the south up to a crossroads at (0, 150), then west, on north or east.
    const c: XY = [0, 150];
    const lines = [
      line([[0, 0], c], 1),
      line([c, [-150, 150]], 1),
      line([c, [0, 300]], 1),
      line([c, [150, 150]], 1),
    ];
    const { world, graph, ai, inside } = traffic(lines);
    try {
      const east = graph.segments.find((s) => graph.sample(s, s.length).pos.x > 100)!;
      const asked: number[] = [];
      const pilot = stub({
        choose: (_last, endNode, options) => {
          asked.push(options.length);
          const seg = options.find((o) => o === east);
          return seg ? { seg, dir: seg.from === endNode ? 1 : -1 } : null;
        },
      });
      const first = graph.segments.find((s) => graph.sample(s, 0).pos.distanceTo(at([0, 0])) < 1)!;
      const spawnSerial = inside.serial;
      const car = ai.adopt({ kind: "bus", seg: first, dir: 1, s: 60, speed: 6, pilot, loadSeed: 7 });
      expect(car).not.toBeNull();
      expect(inside.serial).toBe(spawnSerial);
      const carSerial = inside.cars[0].serial;
      run(ai, 60 * 30);
      expect(car!.seg).toBe(east);
      expect(car!.object.position.x).toBeGreaterThan(20);
      // Asked at the crossroads with all three ways on as options.
      expect(asked).toContain(3);
      expect(inside.cars[0].serial).toBe(carSerial);
    } finally {
      world.free();
    }
  });

  it("follows no road that does not leave the junction it ends at: a stray answer is a dead end", () => {
    const { world, graph, ai } = traffic([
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
          [0, 200],
        ],
        1,
      ),
      line(
        [
          [50, 0],
          [50, 200],
        ],
        1,
      ),
    ]);
    try {
      const first = graph.segments.find((s) => graph.sample(s, 0).pos.distanceTo(at([0, 0])) < 1)!;
      const far = graph.segments.find((s) => graph.sample(s, 0).pos.distanceTo(at([50, 0])) < 1)!;
      const car = ai.adopt({
        kind: "bus",
        seg: first,
        dir: 1,
        s: 40,
        speed: 6,
        pilot: stub({ choose: () => ({ seg: far, dir: 1 }) }),
        loadSeed: 1,
      })!;
      run(ai, 60 * 20);
      expect(car.seg).toBe(first);
      expect(car.speed).toBeLessThan(0.1);
    } finally {
      world.free();
    }
  });
});

describe("an adopted car's stops", () => {
  it("halts its front within 1.5 m short of the point haltAhead gives, and drives on once it is lifted", () => {
    const { world, graph, ai } = traffic(straight());
    try {
      let isHalting = true;
      const stopAt = 200;
      const car = ai.adopt({
        kind: "bus",
        seg: graph.segments[0],
        dir: 1,
        s: 50,
        speed: 8,
        pilot: stub({ halt: (c) => (isHalting ? stopAt - c.s : Infinity) }),
        loadSeed: 3,
      })!;
      run(ai, 60 * 40);
      const front = car.s + car.half;
      expect(car.speed).toBeLessThan(0.1);
      expect(front, `front at ${front.toFixed(2)}`).toBeGreaterThan(stopAt - 1.5);
      expect(front).toBeLessThanOrEqual(stopAt + 0.05);
      isHalting = false;
      run(ai, 60 * 10);
      expect(car.s + car.half).toBeGreaterThan(stopAt + 5);
    } finally {
      world.free();
    }
  });

  it("stops for a red signal as a traffic car does, its front short of the stop line", () => {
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
    const { world, graph, ai } = traffic(straight(), control);
    try {
      seg0 = graph.segments[0];
      const car = ai.adopt({ kind: "bus", seg: seg0, dir: 1, s: 80, speed: 8, pilot: stub(), loadSeed: 3 })!;
      run(ai, 60 * 40);
      const front = car.s + car.half;
      expect(car.speed).toBeLessThan(0.1);
      expect(front, `front at ${front.toFixed(2)}`).toBeGreaterThan(lineAt - 1.5);
      expect(front).toBeLessThanOrEqual(lineAt + 0.05);
    } finally {
      world.free();
    }
  });

  it("cruises at its pilot's speed, not a tier of the road's limit", () => {
    const { world, graph, ai } = traffic(straight());
    try {
      const car = ai.adopt({
        kind: "bus",
        seg: graph.segments[0],
        dir: 1,
        s: 20,
        speed: 0,
        pilot: stub({ cruise: 4 }),
        loadSeed: 3,
      })!;
      run(ai, 60 * 20);
      expect(car.speed).toBeCloseTo(4, 1);
    } finally {
      world.free();
    }
  });
});

describe("an adopted car and the traffic's own comings and goings", () => {
  // Nine streets 720 m long, about 111 m apart north to south of the focus (as trafficVolume.test.ts).
  const streets: RoadLine[] = Array.from({ length: 9 }, (_, i) => ({
    coords: [139.756, 35.68 + (i - 4) * 0.001, 139.764, 35.68 + (i - 4) * 0.001],
    width: 6,
    kind: "local",
    oneway: 0,
  }));
  const farthest = (graph: RoadGraph) =>
    graph.segments.reduce((a, b) =>
      Math.abs(graph.sample(a, a.length / 2).pos.z) > Math.abs(graph.sample(b, b.length / 2).pos.z) ? a : b,
    );

  /** The traffic on the nine streets filled with no clock, all out of view; with a bus adopted or not. */
  function filled(withBus: boolean) {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const graph = new RoadGraph(streets, frame);
    const ai = new TrafficAI(new Scene(), world, () => 0);
    ai.setGraph(graph, false);
    ai.isSeen = () => false;
    const seg = farthest(graph);
    const bus = withBus
      ? ai.adopt({
          kind: "bus",
          seg,
          dir: 1,
          s: seg.length / 2,
          speed: 0,
          pilot: stub({ cruise: 0 }),
          loadSeed: 5,
        })
      : null;
    run(ai, 120);
    return { world, ai, bus, inside: ai as unknown as Inside };
  }

  it("is not counted against the target: the same spawn draws and the same cars appear beside it", () => {
    const a = filled(false);
    const b = filled(true);
    try {
      expect(b.bus).not.toBeNull();
      expect(b.inside.serial).toBe(a.inside.serial);
      expect(a.ai.count()).toBe(a.ai.targetCount());
      expect(b.ai.count()).toBe(b.ai.targetCount() + 1);
    } finally {
      a.world.free();
      b.world.free();
    }
  });

  it("is never taken off to meet the night's target, though the farthest car out of view", () => {
    const { world, ai, bus } = filled(true);
    try {
      const cap = ai.targetCount();
      ai.clock = () => new Date("2026-12-03T03:00:00+09:00").getTime();
      run(ai, 120);
      expect(ai.targetCount()).toBeLessThan(cap);
      expect(ai.objects()).toContain(bus!.object);
      expect(bus!.alive).toBe(true);
      expect(ai.count()).toBe(ai.targetCount() + 1);
    } finally {
      world.free();
    }
  });

  it("never leaves by itself: out of view 700 m away, standing at a dead end for 30 s, it stays and keeps its way", () => {
    const { world, graph, ai } = traffic(straight());
    try {
      ai.isSeen = () => false;
      const car = ai.adopt({
        kind: "bus",
        seg: graph.segments[0],
        dir: 1,
        // At the very end, where the road gives out (adopt() keeps it on the road).
        s: 1000,
        speed: 0,
        pilot: stub({ choose: () => null }),
        loadSeed: 2,
      })!;
      run(ai, 60 * 30, at([0, -700]));
      // It stood at the end (an ordinary car turns round after 25 s of this, or leaves unseen).
      expect((ai as unknown as { cars: Array<{ deadEnd: number }> }).cars[0].deadEnd).toBeGreaterThan(25);
      expect(car.alive).toBe(true);
      expect(ai.objects()).toContain(car.object);
      expect(car.dir).toBe(1);
      expect(car.seg.length - car.s).toBeLessThan(car.half + 1);
    } finally {
      world.free();
    }
  });

  it("is taken off at the end of the update when its pilot releases it from a callback, leaving no body behind", () => {
    const { world, graph, ai } = traffic(straight());
    try {
      let car: ReturnType<TrafficAI["adopt"]> = null;
      let isReleasing = false;
      const pilot = stub({
        halt: () => {
          if (isReleasing && car) ai.release(car);
          return Infinity;
        },
      });
      car = ai.adopt({ kind: "bus", seg: graph.segments[0], dir: 1, s: 50, speed: 0, pilot, loadSeed: 2 })!;
      // The focus beside it, so it has a kinematic body.
      const near = car.object.position;
      run(ai, 2);
      run(ai, 1, near.clone());
      expect(world.bodies.len()).toBe(1);
      isReleasing = true;
      run(ai, 1, near.clone());
      expect(car.alive).toBe(false);
      expect(ai.count()).toBe(0);
      expect(world.bodies.len()).toBe(0);
    } finally {
      world.free();
    }
  });

  it("is taken off by release(), once (a second release does nothing)", () => {
    const { world, graph, ai } = traffic(straight());
    try {
      const car = ai.adopt({
        kind: "bus",
        seg: graph.segments[0],
        dir: 1,
        s: 50,
        speed: 0,
        pilot: stub(),
        loadSeed: 2,
      })!;
      run(ai, 2);
      ai.release(car);
      expect(car.alive).toBe(false);
      expect(ai.count()).toBe(0);
      ai.release(car);
      expect(ai.count()).toBe(0);
    } finally {
      world.free();
    }
  });

  it("is not put on a road the graph does not have", () => {
    const { world, ai } = traffic(straight());
    const other = new RoadGraph(straight(), frame);
    try {
      expect(
        ai.adopt({ kind: "bus", seg: other.segments[0], dir: 1, s: 0, speed: 0, pilot: stub(), loadSeed: 1 }),
      ).toBeNull();
      expect(ai.count()).toBe(0);
    } finally {
      world.free();
    }
  });
});

describe("an adopted car's shift toward the kerb", () => {
  it("drives shifted left by shiftAt and survives a graph swap more than 4 m off the centreline", () => {
    const { world, graph, ai } = traffic(straight(12, 0));
    try {
      const car = ai.adopt({
        kind: "bus",
        seg: graph.segments[0],
        dir: 1,
        s: 40,
        speed: 6,
        pilot: stub({ shift: 3 }),
        loadSeed: 2,
      })!;
      run(ai, 60 * 6);
      const off = graph.nearestOn(car.seg, car.object.position).dist;
      // Beyond the 4 m an ordinary car is re-attached within.
      expect(off).toBeGreaterThan(4);
      const fresh = new RoadGraph(straight(12, 0), frame);
      for (const seg of fresh.segments) seg.limit = 40;
      ai.setGraph(fresh, false);
      expect(car.alive).toBe(true);
      expect(car.seg).toBe(fresh.segments[0]);
      run(ai, 60 * 2);
      expect(Math.abs(fresh.nearestOn(car.seg, car.object.position).dist - off)).toBeLessThan(0.5);
    } finally {
      world.free();
    }
  });

  it("is lost (alive false, off the road) when the new graph has no road for it", () => {
    const { world, graph, ai } = traffic(straight(12));
    try {
      const car = ai.adopt({
        kind: "bus",
        seg: graph.segments[0],
        dir: 1,
        s: 40,
        speed: 0,
        pilot: stub(),
        loadSeed: 2,
      })!;
      run(ai, 2);
      ai.setGraph(
        new RoadGraph(
          [
            line(
              [
                [500, 0],
                [500, 400],
              ],
              1,
            ),
          ],
          frame,
        ),
        false,
      );
      expect(car.alive).toBe(false);
      expect(ai.count()).toBe(0);
    } finally {
      world.free();
    }
  });
});

describe("noGenericBus", () => {
  // Nine wide streets, so the mix has buses on them.
  const wide: RoadLine[] = Array.from({ length: 9 }, (_, i) => ({
    coords: [139.756, 35.68 + (i - 4) * 0.001, 139.764, 35.68 + (i - 4) * 0.001],
    width: WIDE_ROAD_M + 3,
    kind: "local",
    oneway: 0,
  }));

  /** The kind of each car, in the order they appeared, filling from spawn serial `seed` (all out of view). */
  function fill(seed: number, noGenericBus: ((seg: Segment) => boolean) | null) {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const ai = new TrafficAI(new Scene(), world, () => 0);
      ai.setGraph(new RoadGraph(wide, frame), false);
      ai.isSeen = () => false;
      ai.noGenericBus = noGenericBus;
      (ai as unknown as Inside).serial = seed;
      run(ai, 60);
      const kinds = ai.objects().map((o) => {
        const r = o.userData.replay as { type: string; kind?: string };
        return r.type === "vehicle" ? r.kind! : "car";
      });
      return { kinds, serial: (ai as unknown as Inside).serial };
    } finally {
      world.free();
    }
  }

  it("lets no generic bus appear where it says a timetabled bus runs, each bus drawn coming as a car from the same draws", () => {
    let buses = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const free = fill(seed, null);
      const barred = fill(seed, () => true);
      buses += free.kinds.filter((k) => k === "bus").length;
      expect(barred.serial).toBe(free.serial);
      expect(barred.kinds).toEqual(free.kinds.map((k) => (k === "bus" ? "car" : k)));
    }
    // The test means something only if buses appear without it.
    expect(buses).toBeGreaterThan(0);
  });

  it("bars them only on the roads it names", () => {
    let buses = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const free = fill(seed, null);
      const none = fill(seed, () => false);
      buses += none.kinds.filter((k) => k === "bus").length;
      expect(none.kinds).toEqual(free.kinds);
    }
    expect(buses).toBeGreaterThan(0);
  });
});
