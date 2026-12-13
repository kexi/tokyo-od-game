// #186: a traffic car with no way on drives on to its road's end, where advance() turns it round
// after 25 s or lets it leave out of view, instead of standing 2 m short of it for good.
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { VehicleKind } from "../src/game/vehicleModels";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { TrafficAI } from "../src/world/traffic-ai";
import type { TrafficControl } from "../src/world/trafficControl";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
const SIZES: Partial<Record<VehicleKind, [number, number, number]>> = { bus: [10.5, 2.49, 3.1] };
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
const line = (pts: XY[], oneway: 0 | 1, width = 12): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width,
  kind: "local",
  oneway,
});

type Car = { id: number; seg: Segment; s: number; dir: 1 | -1; speed: number; deadEnd: number; half: number };
type Inside = {
  cars: Car[];
  noteFacing(c: unknown, facing: unknown, dt: number): void;
};

function traffic(lines: RoadLine[], control: TrafficControl | null = null) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) seg.limit = 40;
  const ai = new TrafficAI(new Scene(), world, () => 0, control);
  // All in view: no car of its own appears, only the placed ones.
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  return { world, graph, ai, inside: ai as unknown as Inside };
}

const run = (ai: TrafficAI, frames: number, each?: () => void) => {
  // The player's car (an obstacle to the look) kept well off the roads; the focus by them.
  const focus = new Vector3();
  const player = new Vector3(300, 0, 300);
  for (let i = 0; i < frames; i++) {
    ai.update(1 / 60, focus, player, new Vector3(0, 0, 1), 0);
    each?.();
  }
};

describe("traffic cars that stood for good (#186)", () => {
  it("drives on to the end of a road with no way on, where the dead end takes it (not 2 m short)", () => {
    const { world, graph, ai, inside } = traffic([
      line(
        [
          [0, 0],
          [0, 80],
        ],
        0,
        9,
      ),
    ]);
    try {
      ai.placeCar(graph.segments[0], 20, 6);
      run(ai, 1);
      const c = inside.cars[0];
      let reachedEnd = false;
      run(ai, 60 * 30, () => {
        if (c.deadEnd > 0) reachedEnd = true;
      });
      expect(reachedEnd, `stood ${(c.seg.length - c.s).toFixed(2)} m short of the end`).toBe(true);
    } finally {
      world.free();
    }
  });
});
