// #186: of two traffic cars standing face to face on a street too narrow to pass, one gives up after
// FACING_GIVE_UP_S and leaves once out of view (no car backs up or makes way).
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene } from "../src/gpu";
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
  noteFacing(c: unknown, facing: unknown, holder: unknown, dt: number): void;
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

describe("traffic cars that stood for good (#186)", () => {
  it("gives up a standoff after 20 s: the younger of the two, or the one whose partner is not counting", () => {
    const { world, inside } = traffic([
      line(
        [
          [0, 0],
          [0, 80],
        ],
        0,
        4.3,
      ),
    ]);
    try {
      const mk = (id: number) => ({
        id,
        speed: 0,
        pilot: null,
        facing: 0,
        stuck: false,
        heldBy: null as unknown,
      });
      const older = mk(1);
      const younger = mk(2);
      for (let i = 0; i < 60 * 21; i++) {
        inside.noteFacing(older, younger, null, 1 / 60);
        inside.noteFacing(younger, older, null, 1 / 60);
      }
      expect(younger.stuck).toBe(true);
      expect(older.stuck).toBe(false);
      // Moving off again resets the count.
      const moving = { ...mk(3), speed: 2, facing: 15 };
      inside.noteFacing(moving, older, null, 1 / 60);
      expect(moving.facing).toBe(0);
      // An older car whose partner is not counting (it is not held by this one) gives up itself.
      const lone = mk(4);
      const notCounting = mk(9);
      for (let i = 0; i < 60 * 21; i++) inside.noteFacing(lone, notCounting, null, 1 / 60);
      expect(lone.stuck).toBe(true);
      // Under 20 s nobody gives up.
      const a = mk(5);
      const b = mk(6);
      for (let i = 0; i < 60 * 19; i++) {
        inside.noteFacing(a, b, null, 1 / 60);
        inside.noteFacing(b, a, null, 1 / 60);
      }
      expect(a.stuck || b.stuck).toBe(false);
      // Two cars at an angle that each stop for the other (never face to face) are a knot: the
      // younger gives up after 20 s. One that stops for a car not stopping for it does not count.
      const knotOld = mk(7);
      const knotYoung = mk(8);
      for (let i = 0; i < 60 * 21; i++) {
        inside.noteFacing(knotOld, null, knotYoung, 1 / 60);
        inside.noteFacing(knotYoung, null, knotOld, 1 / 60);
      }
      expect(knotYoung.stuck).toBe(true);
      expect(knotOld.stuck).toBe(false);
      const queued = mk(10);
      const ahead = mk(11);
      for (let i = 0; i < 60 * 21; i++) inside.noteFacing(queued, null, ahead, 1 / 60);
      expect(queued.facing).toBe(0);
      expect(queued.stuck).toBe(false);
    } finally {
      world.free();
    }
  });
});
