import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRoutes,
  carPoses,
  chainTracks,
  reseat,
  MIN_RUN,
  seedTrains,
  setLength,
  stepTrain,
  timetablePhase,
  trainPoint,
  type RouteTrack,
  type Train,
  type TrainService,
} from "../src/world/monorailTrainPlan";
import {
  MONORAIL_BOGIE,
  MONORAIL_CAR,
  MONORAIL_GIRDER,
  MONORAIL_HANG,
  MONORAIL_SERVICE,
} from "../src/world/railViaductAssumptions";

// The monorail's trains (monorailTrainPlan.ts): routes from the planned tracks, left-hand running,
// stops at stations, spacing, carrying trains over a rebuild, the cars' pose, and the car model.

const svc: TrainService = MONORAIL_SERVICE.value;
const CAR = MONORAIL_CAR.value.length;
const BOGIE = MONORAIL_BOGIE.value;

/** A track sampled every 5 m from (x0, z0) to (x1, z1), its soffit at `y`. */
const track = (x0: number, z0: number, x1: number, z1: number, y = 10): RouteTrack => {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(2, Math.round(len / 5) + 1);
  const xs = Array.from({ length: n }, (_, i) => x0 + ((x1 - x0) * i) / (n - 1));
  const zs = Array.from({ length: n }, (_, i) => z0 + ((z1 - z0) * i) / (n - 1));
  return { n, x: xs, z: zs, soffit: xs.map(() => y) };
};

describe("routes from the planned tracks", () => {
  it("joins pieces cut at tile seams into one route, whichever way each was digitised", () => {
    const pieces = [track(0, 0, 300, 0), track(600, 0, 300, 0), track(600, 0, 900, 0)];
    const chains = chainTracks(pieces);
    expect(chains).toHaveLength(1);
    const [route] = buildRoutes(pieces);
    expect(route.length).toBeCloseTo(900, 6);
    // Monotonic along x: the reversed middle piece is turned round.
    for (let i = 1; i < route.x.length; i++) expect(Math.abs(route.x[i] - route.x[i - 1])).toBeGreaterThan(0);
  });

  it("goes straight on at a switch and leaves the turnout as its own route", () => {
    const main = [track(0, 0, 300, 0), track(300, 0, 600, 0)];
    const turnout = track(300, 0, 500, 60);
    const routes = buildRoutes([...main, turnout]);
    expect(routes.map((r) => Math.round(r.length)).toSorted((a, b) => a - b)).toEqual([209, 600]);
  });

  it("runs on the left: each track of a pair runs the way that keeps the other on its right", () => {
    // +X east, −Z north. Going east, the left is north (−z): the north track runs east.
    const north = track(0, -2.75, 500, -2.75);
    const south = track(500, 2.75, 0, 2.75); // digitised west
    const [n, s] = buildRoutes([north, south]);
    expect(n.dir).toBe(1);
    expect(s.dir).toBe(1);
    const [n2] = buildRoutes([track(500, -2.75, 0, -2.75), south]);
    // Digitised west, the north track still runs east: backward.
    expect(n2.dir).toBe(-1);
  });
});

/** A station roof over x 380–440 m. */
const station = (x: number, z: number) => x > 380 && x < 440 && Math.abs(z) < 10;

describe("trains on a route", () => {
  const [route] = buildRoutes([track(0, 0, 1500, 0)], station);

  it("stops with the set under the station roof, stands for the dwell, and goes on", () => {
    expect(route.stops).toEqual([410]);
    const t: Train = { route: 0, d: 0, v: svc.cruise, dwell: 0, next: 0 };
    let stood = 0;
    let stoppedAt = NaN;
    for (let k = 0; k < 4000 && t.d < route.length; k++) {
      stepTrain(t, route, 0.05, svc, CAR);
      expect(t.v).toBeLessThanOrEqual(svc.cruise + 1e-9);
      expect(t.v).toBeGreaterThanOrEqual(-1e-9);
      if (t.v === 0) {
        stood += 0.05;
        stoppedAt = t.d;
      }
    }
    // The set's middle (front − one car) at the stop.
    expect(stoppedAt - CAR).toBeCloseTo(410, 3);
    expect(stood).toBeGreaterThan(svc.dwell - 0.2);
    expect(stood).toBeLessThan(svc.dwell + 0.2);
    expect(t.d).toBeGreaterThanOrEqual(route.length);
  });

  it("gives the same place whether stepped finely or in one long step", () => {
    const fine: Train = { route: 0, d: 0, v: svc.cruise, dwell: 0, next: 0 };
    const coarse: Train = { ...fine };
    for (let k = 0; k < 900; k++) stepTrain(fine, route, 0.1, svc, CAR);
    stepTrain(coarse, route, 90, svc, CAR);
    expect(coarse.d).toBeCloseTo(fine.d, 3);
    expect(coarse.next).toBe(fine.next);
  });

  it("seeds one train a headway apart, none overlapping, all on the route", () => {
    const [long] = buildRoutes([track(0, 0, 5000, 0)], station);
    const trains = seedTrains(long, 0, 1234, svc, CAR);
    expect(trains.length).toBeGreaterThan(1);
    const ds = trains.map((t) => t.d).toSorted((a, b) => a - b);
    for (let i = 1; i < ds.length; i++) expect(ds[i] - ds[i - 1]).toBeGreaterThan(setLength(CAR) + 20);
    for (const d of ds) expect(d).toBeLessThanOrEqual(long.length + setLength(CAR));
    // Ten seconds on by the clock, each train is where stepping it ten seconds puts it.
    const later = seedTrains(long, 0, 1244, svc, CAR).map((t) => t.d);
    const stepped = seedTrains(long, 0, 1234, svc, CAR).map((t) => {
      stepTrain(t, long, 10, svc, CAR);
      return t.d;
    });
    expect(later.map((d) => d.toFixed(3))).toEqual(stepped.map((d) => d.toFixed(3)));
  });
});

describe("which routes carry trains, and when they enter", () => {
  it("runs none on a piece shorter than MIN_RUN (a crossover, a seam's stub at a junction)", () => {
    const [stub] = buildRoutes([track(0, 0, 5, 0)]);
    expect(stub.runs).toBe(false);
    expect(seedTrains(stub, 0, 100, svc, CAR)).toEqual([]);
    const [line] = buildRoutes([track(0, 0, MIN_RUN + 10, 0)]);
    expect(line.runs).toBe(true);
  });

  it("shifts each route's timetable by its length and way, the same on every build of the same tiles", () => {
    // The two tracks of a line, the same length (as round 千葉駅): their sets do not enter together.
    const pair = () => buildRoutes([track(0, -2.75, 640, -2.75), track(640, 2.75, 0, 2.75)]);
    const routes = pair();
    const phases = routes.map((r) => timetablePhase(r, 1000, svc));
    expect(Math.abs(phases[0] - phases[1])).toBeGreaterThan(5);
    const again = pair();
    expect(again.map((r) => timetablePhase(r, 1000, svc))).toEqual(phases);
  });
});

describe("a rebuild carries the trains over", () => {
  it("keeps each train where it was when its route grows at either end", () => {
    const before = buildRoutes([track(0, 0, 1000, 0)]);
    const trains = seedTrains(before[0], 0, 77, svc, CAR);
    const seen = trains.map((t) => ({ ...trainPoint(t, before[0]), v: t.v, dwell: t.dwell }));
    const after = buildRoutes([track(-500, 0, 0, 0), track(0, 0, 1000, 0), track(1000, 0, 1500, 0)]);
    const moved = reseat(seen, after, CAR);
    expect(moved).toHaveLength(trains.length);
    moved.forEach((t, k) => {
      const p = trainPoint(t, after[t.route]);
      expect(p.x).toBeCloseTo(seen[k].x, 6);
      expect(p.z).toBeCloseTo(seen[k].z, 6);
      expect(t.v).toBe(trains[k].v);
    });
  });

  it("does not put a train on the other track of the pair (it runs the other way)", () => {
    const routes = buildRoutes([track(0, -2.75, 500, -2.75), track(500, 2.75, 0, 2.75)]);
    // Going west, 1 m off the north track: only the south track runs west, and it is too far.
    expect(reseat([{ x: 200, z: -1.75, ux: -1, uz: 0, v: 5, dwell: 0 }], routes, CAR)).toHaveLength(0);
  });
});

describe("the cars' pose", () => {
  it("hangs each car from the soffit between its bogies, the trailing car turned round", () => {
    const [route] = buildRoutes([track(0, 0, 500, 0, 11)]);
    const poses = carPoses({ route: 0, d: 200, v: 0, dwell: 0, next: 0 }, route, CAR, BOGIE);
    expect(poses).toHaveLength(2);
    expect(poses[0]).toMatchObject({ car: 0, y: 11 });
    expect(poses[0].x).toBeCloseTo(200 - CAR / 2, 6);
    expect(poses[0].fx).toBeCloseTo(1, 6);
    expect(poses[1].x).toBeCloseTo(200 - CAR * 1.5, 6);
    expect(poses[1].fx).toBeCloseTo(-1, 6);
  });

  it("leaves out a car not yet on the route (entering at its end)", () => {
    const [route] = buildRoutes([track(0, 0, 500, 0)]);
    const poses = carPoses({ route: 0, d: 20, v: 0, dwell: 0, next: 0 }, route, CAR, BOGIE);
    expect(poses.map((p) => p.car)).toEqual([0]);
  });
});

describe("the car model (public/models/monorail_car.glb from scripts/blender/monorail_car.py)", () => {
  const glb = readFileSync(join(import.meta.dirname, "..", "public/models/monorail_car.glb"));
  const gltf = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8")) as {
    nodes: Array<{ name: string; mesh?: number; extras?: Record<string, number> }>;
    meshes: Array<{ primitives: Array<{ attributes: { POSITION: number } }> }>;
    accessors: Array<{ min?: number[]; max?: number[] }>;
  };
  const bounds = (name: string) => {
    const node = gltf.nodes.find((n) => n.name === name);
    const prims = gltf.meshes[node!.mesh!].primitives.map((p) => gltf.accessors[p.attributes.POSITION]);
    return {
      min: [0, 1, 2].map((a) => Math.min(...prims.map((p) => p.min![a]))),
      max: [0, 1, 2].map((a) => Math.max(...prims.map((p) => p.max![a]))),
    };
  };

  it("is built from the public sizes and the assumptions the game uses", () => {
    const extras = gltf.nodes.find((n) => n.name === "MonorailCar")!.extras!;
    const car = MONORAIL_CAR.value;
    expect(extras.length).toBeCloseTo(car.length, 6);
    expect(extras.bodyLength).toBeCloseTo(car.bodyLength, 6);
    expect(extras.width).toBeCloseTo(car.bodyWidth, 6);
    expect(extras.bodyHeight).toBeCloseTo(car.bodyHeight, 6);
    expect(extras.hang).toBeCloseTo(MONORAIL_HANG.value, 6);
    expect(extras.bogie).toBeCloseTo(BOGIE, 6);
  });

  it("hangs under the girder: the lowest point at the hang, the roof just under the soffit", () => {
    const body = bounds("Body");
    const glass = bounds("Glass");
    // The lowest point (y = −hang): the street keeps 構造令 4.5 m under it (MONORAIL_STYLE, M2).
    expect(Math.min(body.min[1], glass.min[1])).toBeCloseTo(-MONORAIL_HANG.value, 2);
    // Only the hangers rise above the soffit (y = 0), and they stay inside the girder's slot.
    const extras = gltf.nodes.find((n) => n.name === "MonorailCar")!.extras!;
    expect(body.max[1]).toBeCloseTo(extras.hangerTop, 3);
    expect(extras.hangerTop).toBeLessThan(0.35); // the slot's dark ceiling (railViaducts.ts)
    expect(extras.hangerHalf * 2).toBeLessThan(MONORAIL_GIRDER.value.slot);
    expect(glass.max[1]).toBeLessThan(0);
    // Within the car's widest (車側灯間 2,647 mm) and its share of the set.
    expect(body.max[0] - body.min[0]).toBeLessThanOrEqual(MONORAIL_CAR.value.maxWidth + 1e-3);
    expect(body.max[2] - body.min[2]).toBeLessThanOrEqual(MONORAIL_CAR.value.length + 1e-3);
  });
});
