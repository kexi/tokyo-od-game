// #186: a long vehicle at a stop sign is let on after its stop, though its centre stands farther
// back from the line than a saloon's (it never got within the old 3 m and stood there for good).
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { VehicleKind } from "../src/game/vehicleModels";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { TrafficAI, type CarPilot } from "../src/world/traffic-ai";
import type { Approach, TrafficControl } from "../src/world/trafficControl";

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

const pilot: CarPilot = {
  next: (_g, _last, endNode, options) => {
    const seg = options[0];
    return seg ? { seg, dir: seg.from === endNode ? 1 : -1 } : null;
  },
  cruise: () => 8,
  haltAhead: () => Infinity,
  shiftAt: () => 0,
};

describe("traffic cars that stood for good (#186)", () => {
  it("lets a bus on after its stop at a stop sign, though its centre stands farther back than a saloon's", () => {
    const lineAt = 200;
    let seg0: Segment | null = null;
    const approach = { id: 7, kind: "stop", dir: 1, at: lineAt } as unknown as Approach;
    const control = {
      nextStop: (seg: Segment, dir: 1 | -1, s: number) => {
        const dist = lineAt - s;
        return seg === seg0 && dir === 1 && dist >= -0.5 ? { approach, dist } : null;
      },
      permits: () => "stop",
    } as unknown as TrafficControl;
    const { world, graph, ai } = traffic(
      [
        line(
          [
            [0, 0],
            [0, 400],
          ],
          1,
        ),
      ],
      control,
    );
    try {
      seg0 = graph.segments[0];
      const bus = ai.adopt({ kind: "bus", seg: seg0, dir: 1, s: 120, speed: 6, pilot, loadSeed: 3 })!;
      let stood = false;
      run(ai, 60 * 40, () => {
        if (bus.speed < 0.1 && bus.s > 150) stood = true;
      });
      expect(stood).toBe(true);
      expect(bus.s + bus.half, `front at ${(bus.s + bus.half).toFixed(2)}`).toBeGreaterThan(lineAt + 5);
    } finally {
      world.free();
    }
  });
});
