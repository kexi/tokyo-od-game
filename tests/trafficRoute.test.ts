// How a traffic car picks its road at a junction (TrafficAI.upcoming, a car without a pilot): not into
// a road with no way on while another exit leads on, a bus or lorry keeps to the streets it may appear
// on (WIDE_ROAD_M or wider) unless no other road leads on, the expressway's ramps and main line stay
// open to it, every exit of a junction is drawn (two and four exits as well as three), one pick is
// still one step of the car's random state, and a car with a pilot is offered every exit.
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { VehicleKind } from "../src/game/vehicleModels";
import { OSM_EXPRESSWAY_KIND } from "../src/world/roadClass";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { nextSpawnSerial, TrafficAI } from "../src/world/traffic-ai";
import { WIDE_ROAD_M } from "../src/world/trafficVolume";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
type XY = [number, number];
/** A street through points given in metres (x east, y north), meeting the others at (0, 0). */
const line = (pts: XY[], oneway: 0 | 1, width: number): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width,
  kind: "local",
  oneway,
});
/** The way in: a 16 m one-way street from the west into the junction. */
const approach = line(
  [
    [-160, 0],
    [0, 0],
  ],
  1,
  16,
);
/** An exit from the junction to `end`, `width` m wide, two-way; nothing leads on from its end. */
const exit = (end: XY, width: number): RoadLine => line([[0, 0], end], 0, width);
/**
 * An exit to `end` that leads on: a 9 m street turns off it to the left there. Why to the left: off
 * the line, so the graph meets it at a node (not one line), and not back the way the car came.
 */
const through = (end: XY, width: number): RoadLine[] => [
  exit(end, width),
  line([end, [end[0] - end[1], end[1] + end[0]]], 0, 9),
];
/** An on-ramp from the junction (OSM, one lane: 3.25 + 1.0 + 0.5 = 4.75 m). */
const ramp = (end: XY): RoadLine => ({
  ...line([[0, 0], end], 1, 4.75),
  kind: OSM_EXPRESSWAY_KIND,
  source: "osm",
  cls: "ramp",
  structure: "ground",
  level: 0,
});
/** A two-lane expressway main line from the junction (3.25 × 2 + 1.25 + 0.75 = 8.5 m). */
const mainLine = (end: XY): RoadLine => ({ ...ramp(end), width: 8.5, cls: "expressway" });

type Step = { seg: Segment; dir: 1 | -1 };
/** What upcoming() asks a car's pilot. */
type Pilot = { next(graph: RoadGraph, last: Step, endNode: number, options: Segment[]): Step | null };
/** What upcoming() reads of a car. */
type RouteCar = {
  seg: Segment;
  dir: 1 | -1;
  route: Step[];
  serial: number;
  pilot: Pilot | null;
  vehicle: { kind: VehicleKind } | null;
};
type Inside = { upcoming(graph: RoadGraph, c: RouteCar, k: number): Step | null };

/**
 * Random states as cars have them when they appear: the spawn's chain from 1. Why not 1, 2, 3…: below
 * about 8 million the step's product stays under 2^53 and keeps its low bits, which hides the bias of
 * reading them.
 */
const SEEDS = (() => {
  const seeds: number[] = [];
  let s = 1;
  for (let i = 0; i < 400; i++) {
    s = nextSpawnSerial(s);
    seeds.push(s);
  }
  return seeds;
})();

/**
 * The traffic on the approach and `exits`, and the approach's segment (the graph splits the lines
 * into copies: found by its west end).
 */
function junction(world: RAPIER.World, exits: RoadLine[]) {
  const graph = new RoadGraph([approach, ...exits], frame);
  const ai = new TrafficAI(new Scene(), world, () => 0);
  ai.setGraph(graph);
  const seg = graph.segments.find((s) => s.line.coords[0] === approach.coords[0]);
  if (!seg) throw new Error("no approach");
  return { graph, inside: ai as unknown as Inside, seg };
}

/** A road by its line's width (the expressway's lines by their class). */
const keyOf = (seg: Segment): string =>
  seg.line.cls === "ramp" || seg.line.cls === "expressway" ? seg.line.cls : String(seg.line.width);

/**
 * The road a car of `kind` (null: an ordinary car) takes at the junction, for each seed, by keyOf; a
 * null pick as "none". "stuck" also counts the picks the car can plan no road after.
 */
function picks(exits: RoadLine[], kind: VehicleKind | null): Map<string, number> {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  try {
    const { graph, inside, seg } = junction(world, exits);
    const count = new Map<string, number>();
    for (const serial of SEEDS) {
      const car: RouteCar = { seg, dir: 1, route: [], serial, pilot: null, vehicle: kind ? { kind } : null };
      const next = inside.upcoming(graph, car, 0);
      const key = next === null ? "none" : keyOf(next.seg);
      count.set(key, (count.get(key) ?? 0) + 1);
      const isStuck = next !== null && inside.upcoming(graph, car, 1) === null;
      if (isStuck) count.set("stuck", (count.get("stuck") ?? 0) + 1);
    }
    return count;
  } finally {
    world.free();
  }
}
const share = (count: Map<string, number>, key: string) => (count.get(key) ?? 0) / SEEDS.length;

const HEAVY: VehicleKind[] = ["bus", "truck10t", "truck8t"];

describe("a heavy vehicle's road at a junction", () => {
  // Ahead a 12 m street, left a 2.5 m lane, right a 4.3 m two-way street (both too narrow for a
  // 2.49 m body on its own side of the centre line).
  const mixed = [exit([160, 0], 12), exit([0, 160], 2.5), exit([0, -160], 4.3)];

  it.each(HEAVY)("a %s takes only the street WIDE_ROAD_M or wider", (kind) => {
    const count = picks(mixed, kind);
    expect(share(count, "12")).toBe(1);
  });

  it.each(HEAVY)("a %s takes the wide street listed last among the junction's exits too", (kind) => {
    const count = picks([exit([0, 160], 2.5), exit([0, -160], 4.3), exit([160, 0], 12)], kind);
    expect(share(count, "12")).toBe(1);
  });

  it.each(HEAVY)("a %s takes a street of just WIDE_ROAD_M over one a quarter metre under it", (kind) => {
    const under = WIDE_ROAD_M - 0.25;
    const count = picks([exit([160, 0], WIDE_ROAD_M), exit([0, 160], under)], kind);
    expect(share(count, String(WIDE_ROAD_M))).toBe(1);
  });

  it("an ordinary car still takes each of the three", () => {
    const count = picks(mixed, null);
    for (const width of ["12", "2.5", "4.3"]) expect(share(count, width)).toBeGreaterThan(0.2);
  });

  it("a motorbike is no heavy vehicle: it takes each of the three", () => {
    const count = picks(mixed, "motorbike");
    for (const width of ["12", "2.5", "4.3"]) expect(share(count, width)).toBeGreaterThan(0.2);
  });

  it("with no wide street on, a bus takes either narrow one rather than none", () => {
    const count = picks([exit([0, 160], 2.5), exit([0, -160], 4.3)], "bus");
    expect(count.get("none")).toBeUndefined();
    expect(share(count, "2.5")).toBeGreaterThan(0.3);
    expect(share(count, "4.3")).toBeGreaterThan(0.3);
  });

  it("an on-ramp (4.75 m) beside the street ahead stays open to a bus", () => {
    const count = picks([exit([160, 0], 16), ramp([140, 80])], "bus");
    expect(share(count, "ramp")).toBeGreaterThan(0.3);
    expect(share(count, "16")).toBeGreaterThan(0.3);
  });

  it("a two-lane main line (8.5 m) beside the street ahead stays open to a bus", () => {
    const count = picks([exit([160, 0], 16), mainLine([140, 80])], "bus");
    expect(share(count, "expressway")).toBeGreaterThan(0.3);
    expect(share(count, "16")).toBeGreaterThan(0.3);
  });

  it("one pick is one step of the car's random state, the narrow roads and the stubs left out or not", () => {
    for (const exits of [mixed, [...through([160, 0], 12), exit([10, 10], 32.5)]]) {
      const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
      try {
        const { graph, inside, seg } = junction(world, exits);
        for (const serial of SEEDS.slice(0, 20)) {
          const car: RouteCar = { seg, dir: 1, route: [], serial, pilot: null, vehicle: { kind: "bus" } };
          inside.upcoming(graph, car, 0);
          expect(car.serial).toBe((serial * 1103515245 + 12345) >>> 0);
        }
      } finally {
        world.free();
      }
    }
  });
});

describe("a road with no way on", () => {
  // The stubs at the z16 tile seams of the real graph: short, and often wide (a 32.5 m one stood a
  // taxi with a bus behind it).
  it("with a stub and a street that leads on, every car takes the street", () => {
    const count = picks([...through([160, 0], 12), exit([10, 10], 32.5)], null);
    expect(share(count, "12")).toBe(1);
    expect(count.get("stuck")).toBeUndefined();
  });

  it("with only stubs, a car takes either", () => {
    const count = picks([exit([10, 10], 32.5), exit([10, -10], 12)], null);
    expect(share(count, "32.5")).toBeGreaterThan(0.3);
    expect(share(count, "12")).toBeGreaterThan(0.3);
  });

  it("a bus takes a narrow street that leads on over a wide stub", () => {
    const count = picks([...through([0, 160], 4.3), exit([10, 10], 32.5)], "bus");
    expect(share(count, "4.3")).toBe(1);
  });
});

describe("a car with a pilot", () => {
  it("is offered every exit, the stub and the narrow roads included, and draws nothing", () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const exits = [
        ...through([160, 0], 12),
        ...through([0, 160], 2.5),
        ...through([0, -160], 4.3),
        exit([10, 10], 32.5),
      ];
      const { graph, inside, seg } = junction(world, exits);
      const offered: string[][] = [];
      const pilot: Pilot = {
        next: (_graph, _last, endNode, options) => {
          offered.push(options.map(keyOf).sort());
          const pick = options[0];
          return { seg: pick, dir: pick.from === endNode ? 1 : -1 };
        },
      };
      const car: RouteCar = { seg, dir: 1, route: [], serial: SEEDS[0], pilot, vehicle: { kind: "bus" } };
      inside.upcoming(graph, car, 0);
      expect(offered).toEqual([["12", "2.5", "32.5", "4.3"]]);
      expect(car.serial).toBe(SEEDS[0]);
    } finally {
      world.free();
    }
  });
});

describe("every exit of a junction is drawn", () => {
  it("two exits: each about half the cars", () => {
    const count = picks([exit([160, 0], 12), exit([0, 160], 7.5)], null);
    expect(share(count, "12")).toBeGreaterThan(0.4);
    expect(share(count, "7.5")).toBeGreaterThan(0.4);
  });

  it("four exits: each about a quarter of the cars", () => {
    const count = picks(
      [exit([0, 160], 6), exit([140, 80], 7), exit([140, -80], 8), exit([0, -160], 10)],
      null,
    );
    for (const width of ["6", "7", "8", "10"]) expect(share(count, width)).toBeGreaterThan(0.18);
  });
});
