// The roadway riders on the streets under 5.5 m (PR B3, design .qa/realism-design/bicycles-strollers.md
// §3.3–§3.4, knowledge/bicycles-and-strollers.md「細い道の自転車（B3）」): what they guarantee. With the
// real TrafficAI (Node's Rapier) and the real crowd (Pedestrians on a SidewalkNetwork) where their own
// driving and walking matter, and a stand-in traffic where the owner's rules alone are checked frame by
// frame. Guaranteed: riders ride the narrow streets a saloon gets by them on, and no narrower; where
// the car behind cannot get by a rider standing at the edge (a traffic saloon on a 4.3 m two-way
// street) the rider rides on and the car follows, neither ever standing for it; where it can (the
// self-driving car keeping to the middle) the rider yields and the car goes by; a rider gets by a
// person on foot in its way out to the right (0.8 m between the bodies) at 8 km/h, moves right only
// with nothing coming behind, and waits short of them while it cannot get out (a car behind, an
// oncoming car); a rider that stopped too near someone standing on its line to ride its body out
// walks its bike across and gets by; people on foot stand for a rider's body just ahead, step onto
// no crossing in front of a rider coming (signalled or not), and appear in no rider's way (nor a
// rider in theirs); nobody on foot is ever touched; a rider kept standing near the camera stops
// filling the hour's target; a saloon turning into a 4.3 m street as a rider comes out of it never
// overlaps it and neither stands for good; and on a 4.3 m street lined with parked cars, a car
// behind a rider short of one stays behind it, and a rider held short of one with its body still out
// walks its bike back in for a car coming the other way; a car going straight on (or round a bend of
// under 45°) past a rider coming the other way keeps its speed; no car of the traffic's own
// appears beside a rider; a rider turning left out of a side street rides a kerbside arc onto its new
// line and, onto a clearly wider road, waits for what comes along it (第36条第2項) so that the car
// neither touches it nor slows for it; a car behind a rider off its line toward the car's lane takes
// it where its body is; a car turning into a road waits for a rider only where its body goes over
// that road's centre line, and only for a bicycle; a rider on its kerbside arc never touches
// someone waiting or standing at the inner corner, measured along the path it rides; someone
// waiting at the far kerb for a red walk light, or held at a kerb by their own walk, does not hold a
// rider (it goes by how they move, not their state); a rider goes by someone on foot by its body as it
// is (turned into its turn too), not only by their places across the road; people on foot do not
// step into the way of a rider coming, nor walk into a standing rider's corner; and on its kerbside arc
// a rider rides on from someone beside it that it only draws away from, and waits for people past the
// arc as far short of them as the path it rides (not the route through the node) leaves; a rider
// stands to yield only where it leaves the car behind room to get by, not with its body still out
// round someone on foot.
import RAPIER from "@dimforge/rapier3d-compat";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BufferGeometry, Group, Mesh, MeshStandardMaterial, type Object3D, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../src/game/carModel", () => ({
  WHEEL_RADIUS: 0.36,
  createLowCar: () => new Group(),
  createCarModel: () => {
    const wheels = [0, 1, 2, 3].map(() => new Group().add(new Group()));
    return { root: new Group(), wheels, headlights: [], setLights: () => {} };
  },
}));
// No model is loaded: every car the traffic puts on the road itself is a sedan.
vi.mock("../src/game/vehicleModels", async (original) => ({
  ...(await original<typeof import("../src/game/vehicleModels")>()),
  hasVehicleModel: () => false,
}));
// People built in code with the joints of human.glb (no glb loader in Node), as tests/bicycles.test.ts.
vi.mock("../src/world/human", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/world/human")>();
  const three = await import("../src/gpu");
  const fs = await import("node:fs");
  const path = await import("node:path");
  const bytes = fs.readFileSync(path.join(import.meta.dirname, "..", "public/models/human.glb"));
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8")) as {
    nodes: Array<{ name?: string; translation?: number[] }>;
  };
  const joint = (name: string) => {
    const t = json.nodes.find((n) => n.name === name)?.translation ?? [0, 0, 0];
    return new three.Vector3(t[0], t[1], t[2]);
  };
  return {
    ...actual,
    createHuman: (_colors: unknown, height = 1) => {
      const root = new three.Group();
      const body = new three.Group();
      root.add(body);
      const limb = (upperName: string, lowerName: string) => {
        const upper = new three.Group();
        upper.position.copy(joint(upperName));
        const lower = new three.Group();
        lower.position.copy(joint(lowerName)).sub(upper.position);
        upper.add(lower);
        body.add(upper);
        return [upper, lower] as const;
      };
      const [armR, foreR] = limb("UpperArmR", "ForearmR");
      const [armL, foreL] = limb("UpperArmL", "ForearmL");
      const [legR, shinR] = limb("ThighR", "ShinR");
      const [legL, shinL] = limb("ThighL", "ShinL");
      const umbrella = new three.Group();
      umbrella.add(new three.Mesh(new three.BoxGeometry(), new three.MeshStandardMaterial()));
      umbrella.visible = false;
      root.add(umbrella);
      root.scale.setScalar(height);
      return {
        root,
        body,
        legs: [legR, legL],
        shins: [shinR, shinL],
        arms: [armR, armL],
        forearms: [foreR, foreL],
        umbrella,
      };
    },
  };
});

import { AutoDriver, type DriveObstacle, type DriveWorld } from "../src/game/autoDriver";
import { halfLengthOf } from "../src/game/autoTraffic";
import { isSidePassOffence, RIDER_HALF_WIDTH } from "../src/game/kerbPass";
import { roadwayRiders, SidePassWatch, type SidePassCrossing } from "../src/game/sidePassing";
import { LocalFrame } from "../src/geo/frame";
import { onLogLine } from "../src/log";
import { CAR_HALF } from "../src/physics/carBody";
import { Vehicle } from "../src/physics/vehicle";
import { registerBicycleModels } from "../src/world/bicycleModel";
import {
  isYieldPassable,
  riderLeft,
  ridesOn,
  walkerFloor,
  walkerPass,
  type RoadUser,
  type Walker,
} from "../src/world/bicycleRide";
import { Bicycles, type BicyclePilot, riderBoxesOf, walkersOf } from "../src/world/bicycles";
import { carriagewayWidth, laneCentreOffset } from "../src/world/laneChange";
import { type Pedestrian, Pedestrians } from "../src/world/pedestrians";
import { leftOf, RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import { SidewalkNetwork, type Walk } from "../src/world/sidewalks";
import { ROADWAY_REAR_CHECK_M, ROADWAY_WALKER } from "../src/world/streetLifeAssumptions";
import { TrafficAI, type AdoptedCar, type CarPilot, type PilotStep } from "../src/world/traffic-ai";
import type { TrafficControl } from "../src/world/trafficControl";

const ROOT = join(import.meta.dirname, "..");
beforeAll(async () => {
  await RAPIER.init();
});

// ------------------------------------------------------------------ bicycle.glb without a loader

type GltfNode = {
  name?: string;
  mesh?: number;
  children?: number[];
  translation?: number[];
  rotation?: number[];
  extras?: Record<string, unknown>;
};
type GltfJson = {
  scenes: Array<{ nodes: number[] }>;
  nodes: GltfNode[];
  meshes: Array<{ primitives: Array<{ material?: number }> }>;
  materials: Array<{ name?: string }>;
};

/** The scene GLTFLoader makes of bicycle.glb, without the geometry (node names, transforms, extras). */
function bicycleScene(): Group {
  const bytes = readFileSync(join(ROOT, "public/models/bicycle.glb"));
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8")) as GltfJson;
  const materials = json.materials.map((m) =>
    Object.assign(new MeshStandardMaterial(), { name: m.name ?? "" }),
  );
  const mesh = (p: { material?: number }) => new Mesh(new BufferGeometry(), materials[p.material ?? 0]);
  const build = (index: number): Object3D => {
    const node = json.nodes[index];
    const prims = node.mesh === undefined ? [] : json.meshes[node.mesh].primitives;
    const object: Object3D = prims.length === 1 ? mesh(prims[0]) : new Group();
    if (prims.length > 1) for (const p of prims) object.add(mesh(p));
    object.name = node.name ?? "";
    const [x = 0, y = 0, z = 0] = node.translation ?? [];
    object.position.set(x, y, z);
    if (node.rotation) object.quaternion.fromArray(node.rotation);
    object.userData = { ...node.extras };
    for (const child of node.children ?? []) object.add(build(child));
    return object;
  };
  const scene = new Group();
  for (const index of json.scenes[0].nodes) scene.add(build(index));
  return scene;
}
registerBicycleModels(bicycleScene());

// ------------------------------------------------------------------ streets

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const road = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  oneway: 0 | 1 = 0,
): RoadLine => ({
  coords: [139.76 + x0 * LON, 35.68 + y0 * LAT, 139.76 + x1 * LON, 35.68 + y1 * LAT],
  width,
  oneway,
  kind: "local",
});
/** A point `x` m east and `y` m north (local frame). */
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
/** One street north from 600 m south to 600 m north of the focus. */
const street = (width: number, oneway: 0 | 1 = 0) => [road(0, -600, 0, 600, width, oneway)];
const FOCUS = new Vector3(0, 0, 0);
const FAR_PLAYER = new Vector3(5000, 0, 5000);
const NORTH = new Vector3(0, 0, 1);
const DT = 1 / 60;

function trafficOn(lines: RoadLine[], o: { noOvertake?: boolean; seen?: boolean } = {}) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) {
    seg.limit = 40;
    seg.noOvertake = o.noOvertake ?? false;
  }
  const ai = new TrafficAI(new Scene(), world, () => 0, null);
  // In view (default): no car of the traffic's own appears and no rider leaves for being unseen.
  const isSeen = o.seen ?? true;
  ai.isSeen = () => isSeen;
  ai.setGraph(graph, false);
  return { world, graph, ai };
}

/** A Bicycles on that traffic with the target as set (no clock), seeded, the people given. */
const ownerOf = (ai: TrafficAI, graph: RoadGraph, seed = 1, people?: () => readonly Walker[]) =>
  new Bicycles(
    { traffic: ai, graph: () => graph, clock: null, raining: () => false, maxCars: 34, people },
    seed,
  );

/** The traffic's private records (read for the tests only). */
type Inside = {
  cars: Array<{
    object: Object3D;
    seg: Segment;
    dir: 1 | -1;
    s: number;
    speed: number;
    half: number;
    vehicle: { width: number } | null;
  }>;
};

/** The rider adopted car by its scene object. */
const adoptedOf = (ai: TrafficAI, object: Object3D) =>
  (ai as unknown as { cars: AdoptedCar[] }).cars.find((c) => c.object === object)!;

/** Gap between the bodies across the car's heading, how far ahead the car is, alongside, its km/h. */
function measure(
  car: { object: Object3D; half: number; vehicle: { width: number } | null; speed: number },
  rider: AdoptedCar,
) {
  const yaw = car.object.rotation.y;
  const fwd = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const d = car.object.position.clone().sub(rider.object.position);
  const ahead = d.x * fwd.x + d.z * fwd.z;
  const across = Math.abs(d.x * fwd.z - d.z * fwd.x);
  const halfWidth = car.vehicle ? car.vehicle.width / 2 : 0.92;
  return {
    ahead,
    gap: across - halfWidth - RIDER_HALF_WIDTH,
    isAlongside: Math.abs(ahead) < car.half + rider.half,
    kmh: car.speed * 3.6,
  };
}

/** Gap (m) between a rider's body (its box) and a person's (a circle of 0.28 m) on the ground; negative: touching. */
function bodyGap(rider: { object: Object3D; yaw: number; half: number }, person: Vector3): number {
  const fx = Math.sin(rider.yaw);
  const fz = Math.cos(rider.yaw);
  const dx = person.x - rider.object.position.x;
  const dz = person.z - rider.object.position.z;
  const along = Math.abs(dx * fx + dz * fz) - rider.half;
  const across = Math.abs(dx * fz - dz * fx) - RIDER_HALF_WIDTH;
  const isInside = along < 0 && across < 0;
  if (isInside) return Math.max(along, across) - 0.28;
  return Math.hypot(Math.max(0, along), Math.max(0, across)) - 0.28;
}

/** A car of the traffic's own kind under a stub pilot (straight on along its road at `kmh`). */
function adoptCar(
  ai: TrafficAI,
  seg: Segment,
  dir: 1 | -1,
  s: number,
  kmh: number,
  width = 1.84,
  kind: "patrol" | "bus" = "patrol",
) {
  const pilot: CarPilot = {
    next: () => null,
    cruise: () => kmh / 3.6,
    haltAhead: () => Infinity,
    shiftAt: () => 0,
  };
  const length = kind === "bus" ? 10.5 : 4.5;
  const adopted = ai.adopt({
    kind,
    seg,
    dir,
    s,
    speed: kmh / 3.6,
    pilot,
    loadSeed: 2,
    vehicle: {
      object: new Group(),
      kind,
      length,
      width,
      height: 1.5,
      wheels: [],
      beacons: [[], []],
      lamps: new Map(),
    },
  })!;
  return (ai as unknown as Inside).cars.find((c) => c.object === adopted.object)!;
}

/** The log lines written while `run` runs. */
function logged(run: () => void): Array<Record<string, unknown>> {
  const lines: Array<Record<string, unknown>> = [];
  const off = onLogLine((line) => lines.push(JSON.parse(line) as Record<string, unknown>));
  try {
    run();
  } finally {
    off();
  }
  return lines;
}

// ------------------------------------------------------------------ which streets

describe("the streets under 5.5 m are ridden (ridesOn, PR B3)", () => {
  it("rides 4.3 m streets both two-way and one-way, and 5–8 m ones with no room beside the carriageway; not 2.5 m or 3 m (no saloon gets by), the expressway nor a viaduct", () => {
    const widths = [4.3, 5, 6, 7, 8];
    const lines: RoadLine[] = [];
    widths.forEach((w, i) =>
      lines.push(road(i * 20, 0, i * 20, 200, w), road(i * 20 + 10, 0, i * 20 + 10, 200, w, 1)),
    );
    lines.push(road(200, 0, 200, 200, 2.5), road(220, 0, 220, 200, 3));
    lines.push({ ...road(240, 0, 240, 200, 4.3), cls: "expressway", source: "osm" } as RoadLine);
    lines.push({ ...road(260, 0, 260, 200, 4.3), structure: "viaduct" } as RoadLine);
    const segs = new RoadGraph(lines, frame).segments;
    // The two-way 4.3 m street is all carriageway (B1 rode none of these: no 0.55 m beside it).
    expect(carriagewayWidth(segs[0])).toBeCloseTo(4.3, 6);
    for (let i = 0; i < widths.length * 2; i++)
      expect(ridesOn(segs[i]), `${segs[i].line.width} m`).toBe(true);
    const [narrowest, three, expressway, viaduct] = segs.slice(widths.length * 2);
    expect(ridesOn(narrowest)).toBe(false);
    expect(ridesOn(three)).toBe(false);
    expect(ridesOn(expressway)).toBe(false);
    expect(ridesOn(viaduct)).toBe(false);
  });

  it("riders spawned on a grid of 9 m and 4.3 m streets ride both", () => {
    const lines: RoadLine[] = [];
    for (let k = -4; k < 4; k++) lines.push(road(0, k * 100, 0, (k + 1) * 100, 9));
    for (let k = -4; k <= 4; k++) {
      const width = k % 2 === 0 ? 9 : 4.3;
      lines.push(road(-300, k * 100, 0, k * 100, width), road(0, k * 100, 300, k * 100, width));
    }
    for (const x of [-300, 300])
      for (let k = -4; k < 4; k += 2) lines.push(road(x, k * 100, x, (k + 2) * 100, 9));
    const { world, graph, ai } = trafficOn(lines, { seen: false });
    try {
      const bikes = ownerOf(ai, graph, 7);
      bikes.target = 3;
      const frames = new Map<number, number>();
      for (let i = 0; i < 30 * 90; i++) {
        bikes.update(1 / 30, FOCUS, []);
        ai.update(1 / 30, FOCUS, FAR_PLAYER, NORTH, 0);
        for (const r of bikes.list()) frames.set(r.widthM, (frames.get(r.widthM) ?? 0) + 1);
      }
      expect(frames.get(4.3) ?? 0).toBeGreaterThan(30 * 10);
      expect(frames.get(9) ?? 0).toBeGreaterThan(30 * 10);
    } finally {
      world.free();
    }
    // 90 s of a grid's traffic: about 3 s alone, longer with other runs on the machine.
  }, 30_000);
});

// ------------------------------------------------------------------ the car behind on a narrow street

describe("the car behind on a 4.3 m street (the yield weighed by the car's own width and line)", () => {
  it("whether stopping at the edge lets the car by: not a traffic saloon on its lane, nor a bus at the middle; a saloon at the middle (the self-driving car, the player) yes", () => {
    const seg = new RoadGraph(street(4.3), frame).segments[0];
    expect(laneCentreOffset(seg, 0, 1)).toBeGreaterThan(0.7);
    expect(isYieldPassable(seg, 0.92)).toBe(false);
    expect(isYieldPassable(seg, 0.92, 0)).toBe(true);
    expect(isYieldPassable(seg, 1.245, 0)).toBe(false);
  });

  it("a traffic saloon behind with はみ出し禁止: the rider never yields, the saloon follows it, never alongside, and neither stands (60 s)", () => {
    const { world, graph, ai } = trafficOn(street(4.3), { noOvertake: true });
    try {
      const seg = graph.segments[0];
      const bikes = ownerOf(ai, graph, 4);
      bikes.place(seg, 1, 300);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      const saloon = adoptCar(ai, seg, 1, 270, 30);
      let yielded = false;
      let riderStill = 0;
      let saloonStill = 0;
      let longestStill = 0;
      const lines = logged(() => {
        for (let i = 0; i < 60 * 60; i++) {
          bikes.update(DT, FOCUS, []);
          ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
          if (bikes.list()[0]?.yielding) yielded = true;
          riderStill = rider.speed < 0.5 ? riderStill + DT : 0;
          saloonStill = saloon.speed < 0.5 ? saloonStill + DT : 0;
          longestStill = Math.max(longestStill, riderStill, saloonStill);
          const m = measure(saloon, rider);
          expect(m.isAlongside, `frame ${i}`).toBe(false);
        }
      });
      expect(yielded).toBe(false);
      expect(longestStill).toBeLessThan(1);
      expect(rider.followedS).toBeGreaterThan(30);
      expect(measure(saloon, rider).ahead).toBeLessThan(0);
      expect(rider.s).toBeGreaterThan(300 + 60 * 3);
      expect(lines.some((l) => l.event === "traffic_kerb_follow")).toBe(true);
    } finally {
      world.free();
    }
  });

  it("the same street with nothing oncoming and no はみ出し禁止: the saloon goes by across the centre, never a side-pass offence, never touching", () => {
    const { world, graph, ai } = trafficOn(street(4.3));
    try {
      const seg = graph.segments[0];
      const bikes = ownerOf(ai, graph, 4);
      bikes.place(seg, 1, 300);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      const saloon = adoptCar(ai, seg, 1, 250, 30);
      let least = Infinity;
      for (let i = 0; i < 60 * 40; i++) {
        bikes.update(DT, FOCUS, []);
        ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
        const m = measure(saloon, rider);
        if (!m.isAlongside) continue;
        least = Math.min(least, m.gap);
        expect(isSidePassOffence(m.gap, m.kmh)).toBe(false);
      }
      expect(measure(saloon, rider).ahead).toBeGreaterThan(5);
      expect(least).toBeGreaterThanOrEqual(0.5 - 1e-6);
    } finally {
      world.free();
    }
  });

  it("the self-driving car at the middle behind it: the rider counts it as following, yields at the edge after 8 s and stands, and the car goes by at 10 km/h or less, never touching", () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = 1 / 60;
    world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 0.5, 2000).setTranslation(0, -0.5, 0));
    try {
      const graph = new RoadGraph(street(4.3), frame);
      for (const seg of graph.segments) seg.limit = 40;
      const ai = new TrafficAI(new Scene(), world, () => 0, null);
      ai.isSeen = () => true;
      ai.setGraph(graph, false);
      const seg = graph.segments[0];
      const bikes = ownerOf(ai, graph, 8);
      bikes.place(seg, 1, 520);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      const noSignals = { nextStop: () => null, state: () => "green" } as unknown as TrafficControl;
      const drive: DriveWorld = {
        graph,
        control: noSignals,
        turnRules: [],
        clock: gameClock(2026, 10, 1, 600),
        obstacles: [],
        vehicles: [],
        crossings: [],
      };
      const car = new Vehicle(world);
      car.teleport(at(0, -100).setY(0.9), Math.PI);
      const driver = new AutoDriver();
      driver.place(car.position(), car.yaw());
      world.step();
      expect(driver.plan(drive, at(0, 550))).toBe(true);
      let yielded = false;
      let fastestAlongside = 0;
      let least = Infinity;
      let passed = false;
      for (let t = 0; t < 90; t += 1 / 30) {
        const vehicles: DriveObstacle[] = [];
        ai.forEachCar((o, speed, kind) => {
          if (kind !== "bicycle") return;
          vehicles.push({
            position: o.position,
            kind: "rider",
            speed,
            heading: o.rotation.y,
            halfLength: halfLengthOf(kind),
            halfWidth: RIDER_HALF_WIDTH,
            yielding: bikes.isYielding(o),
            key: o,
          });
        });
        drive.vehicles = vehicles;
        const pose = { position: car.position(), yaw: car.yaw(), speed: car.forwardSpeed() };
        const out = driver.update(1 / 30, drive, pose);
        const fwd = new Vector3(Math.sin(pose.yaw), 0, Math.cos(pose.yaw));
        const d = rider.object.position.clone().sub(pose.position);
        const ahead = d.x * fwd.x + d.z * fwd.z;
        const gap = Math.abs(d.x * fwd.z - d.z * fwd.x) - CAR_HALF.x - RIDER_HALF_WIDTH;
        if (bikes.list()[0]?.yielding) yielded = true;
        if (Math.abs(ahead) < CAR_HALF.z + rider.half) {
          least = Math.min(least, gap);
          fastestAlongside = Math.max(fastestAlongside, pose.speed * 3.6);
        }
        if (ahead < -8) passed = true;
        for (let k = 0; k < 2; k++) {
          const others: RoadUser[] = [
            { position: pose.position, forward: fwd, half: 2.25, speed: pose.speed, halfWidth: CAR_HALF.x },
          ];
          bikes.update(1 / 60, FOCUS, others);
          ai.update(1 / 60, FOCUS, car.position(), fwd, car.forwardSpeed());
          car.update(1 / 60, out.input);
          world.step();
        }
        if (passed) break;
      }
      expect(yielded).toBe(true);
      expect(passed).toBe(true);
      expect(least).toBeGreaterThan(0);
      expect(fastestAlongside).toBeLessThan(10 + 1.5);
    } finally {
      world.free();
    }
  });
});

// ------------------------------------------------------------------ people on foot at the same edge (real crowd)

/**
 * A 4.3 m two-way street north with a real traffic and a real crowd walking its edges (a street under
 * 5.5 m: everyone keeps to max(0.4, half − 0.5) m off its centreline, the riders' own line), the owner
 * reading the crowd and the crowd the riders' bodies, as main.ts wires them.
 */
function narrowScene(o: { seed?: number; oneway?: 0 | 1; lines?: RoadLine[] } = {}) {
  const { world, graph, ai } = trafficOn(o.lines ?? street(4.3, o.oneway ?? 0));
  const net = new SidewalkNetwork(
    graph,
    [],
    () => true,
    () => false,
  );
  const peds = new Pedestrians(
    new Scene(),
    world,
    () => 0,
    () => true,
  );
  peds.crowd = 0;
  peds.trimsToCrowd = false;
  peds.setNetwork(net);
  const bikes = ownerOf(ai, graph, o.seed ?? 3, () => walkersOf(peds.list));
  peds.roadwayRiders = () => riderBoxesOf(bikes.list());
  const seg = graph.segments[0];
  /** Someone on the street's west edge (the north-riding riders' own) `y` m north, walking `dir` (1: north). */
  const walker = (y: number, dir: 1 | -1, kmh = 4.7): Pedestrian => {
    const inside = peds as unknown as {
      nextId: number;
      spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
    };
    const walk = net.attach(at(-1.5, y), inside.nextId);
    if (!walk) throw new Error("no street");
    // `dir` is north (1) or south (−1), whichever way the piece is drawn (north is −z).
    const isDrawnNorth = walk.seg.pts.at(-1)!.z < walk.seg.pts[0].z;
    walk.dir = (dir === 1) === isDrawnNorth ? 1 : -1;
    const pos = net.point(walk.seg, walk.s, walk.side, walk.lateral);
    const way = graph.sample(walk.seg, walk.s).dir;
    const heading = Math.atan2(way.x, way.z) + (walk.dir === 1 ? 0 : Math.PI);
    const p = inside.spawn(pos, heading, false, walk);
    p.walk = walk;
    p.speed = kmh / 3.6;
    return p;
  };
  const focus = at(0, -200);
  const step = (dt = DT, player = FAR_PLAYER) => {
    peds.update(dt, focus, player, 0, NORTH);
    bikes.update(dt, focus, []);
    ai.update(dt, focus, player, NORTH, 0);
  };
  return { world, graph, ai, peds, bikes, seg, walker, step, focus };
}

/** The least gap (m) this frame between any rider's body and anyone on foot (their body and stroller). */
function leastBodyGap(ai: TrafficAI, bikes: Bicycles, peds: Pedestrians): number {
  let least = Infinity;
  for (const view of bikes.list()) {
    const rider = adoptedOf(ai, view.object);
    for (const w of walkersOf(peds.list)) least = Math.min(least, bodyGap(rider, w.position));
  }
  return least;
}

describe("getting by people on foot at the same edge (第18条第2項, design §3.4)", () => {
  it("on a 4.3 m street walked toward it and with it: out to the right at 8 km/h round each person, never touching anyone, back to its line after", () => {
    const s = narrowScene();
    try {
      // Coming toward it (facing the traffic, 第10条) and going its way slower.
      for (const y of [-180, -140, -100]) s.walker(y, -1);
      for (const y of [-230, -205]) s.walker(y, 1, 3.6);
      s.bikes.place(s.seg, 1, 600 - 300);
      const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
      let least = Infinity;
      let fastestBeside = 0;
      let outmost = 0;
      const lines = logged(() => {
        for (let i = 0; i < 60 * 70; i++) {
          s.step();
          least = Math.min(least, leastBodyGap(s.ai, s.bikes, s.peds));
          outmost = Math.min(outmost, s.bikes.list()[0]?.extraLeft ?? 0);
          const isBeside = s.peds.list.some(
            (p) => Math.abs(p.object.position.z - rider.object.position.z) < rider.half + 0.3,
          );
          if (isBeside) fastestBeside = Math.max(fastestBeside, rider.speed * 3.6);
        }
      });
      // Past them all (north of everyone: north is −z in the local frame), with its own line back.
      const northmost = Math.min(...s.peds.list.map((p) => p.object.position.z));
      expect(rider.object.position.z).toBeLessThan(northmost - 3);
      expect(s.bikes.list()[0].extraLeft).toBeCloseTo(0, 6);
      expect(outmost).toBeLessThan(-1);
      expect(least).toBeGreaterThan(0.2);
      expect(fastestBeside).toBeLessThan(ROADWAY_WALKER.value.passKmh + 0.5);
      const outs = lines.filter((l) => l.event === "bicycle_walker" && l.phase === "out");
      expect(outs.length).toBeGreaterThanOrEqual(5);
      expect(Math.min(...outs.map((l) => Number(l.gapM)))).toBeGreaterThanOrEqual(
        ROADWAY_WALKER.value.clearM - 1e-6,
      );
    } finally {
      s.world.free();
    }
  });

  it("a Sport bike at 21 km/h meeting someone walking toward it gets out in time: never touching", () => {
    let checked = 0;
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const s = narrowScene({ seed });
      try {
        s.walker(-150, -1, 5);
        s.bikes.place(s.seg, 1, 600 - 250);
        const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
        const pilot = (rider as unknown as { pilot: BicyclePilot }).pilot;
        // Every seed's rider at the fastest Sport cruise.
        (pilot as unknown as { cruiseMps: number }).cruiseMps = 21 / 3.6;
        let least = Infinity;
        for (let i = 0; i < 60 * 25; i++) {
          s.step();
          least = Math.min(least, leastBodyGap(s.ai, s.bikes, s.peds));
        }
        expect(rider.object.position.z, `seed ${seed}`).toBeLessThan(at(0, -150).z);
        expect(least, `seed ${seed}`).toBeGreaterThan(0.2);
        checked++;
      } finally {
        s.world.free();
      }
    }
    expect(checked).toBe(8);
  });

  it("a rider standing in a queue at the edge: people walking up to it stand short of it, then turn back, never touching", () => {
    const s = narrowScene();
    try {
      const rider = (() => {
        s.bikes.place(s.seg, 1, 600 - 220);
        return adoptedOf(s.ai, s.bikes.list()[0].object);
      })();
      // A car standing on the lane 15 m ahead: the rider queues behind it (the riders do not filter past).
      adoptCar(s.ai, s.seg, 1, 600 - 220 + 15, 0);
      const toward = s.walker(-195, -1);
      const behind = s.walker(-240, 1, 5.4);
      let least = Infinity;
      const stood = { toward: 0, behind: 0 };
      for (let i = 0; i < 60 * 40; i++) {
        s.step();
        least = Math.min(least, leastBodyGap(s.ai, s.bikes, s.peds));
        if ((toward.riderWaitS ?? 0) > 0) stood.toward++;
        if ((behind.riderWaitS ?? 0) > 0) stood.behind++;
      }
      expect(rider.speed).toBeLessThan(0.3);
      expect(least).toBeGreaterThan(0);
      expect(stood.toward).toBeGreaterThan(0);
      expect(stood.behind).toBeGreaterThan(0);
      // Turned back after standing: walking away from the rider now.
      expect(toward.walk?.dir).toBe(1);
    } finally {
      s.world.free();
    }
  });
});

describe("the look behind and the oncoming side before going out round someone on foot", () => {
  it("a traffic car coming up behind: never moves right while it comes on within 25 m, stands short of the person; once the car stands behind it goes out and by, never touching anyone", () => {
    const s = narrowScene();
    try {
      for (const seg of s.graph.segments) seg.noOvertake = true;
      s.bikes.place(s.seg, 1, 600 - 300);
      const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
      const saloon = adoptCar(s.ai, s.seg, 1, 600 - 318, 30);
      const person = s.walker(-240, -1);
      let movedRightWithCarComing = 0;
      let last = 0;
      let least = Infinity;
      let carLeast = Infinity;
      let heldShort = false;
      for (let i = 0; i < 60 * 60; i++) {
        s.step();
        const view = s.bikes.list()[0];
        const toRear = rider.s - rider.half - (saloon.s + saloon.half);
        const isComing = saloon.speed >= 1 && toRear < ROADWAY_REAR_CHECK_M.value;
        if (isComing && view.extraLeft < last - 1e-9) movedRightWithCarComing++;
        last = view.extraLeft;
        if (view.walker === "held" && rider.speed < 0.3) heldShort = true;
        least = Math.min(least, leastBodyGap(s.ai, s.bikes, s.peds));
        const m = measure(saloon, rider);
        if (m.isAlongside) carLeast = Math.min(carLeast, m.gap);
      }
      expect(movedRightWithCarComing).toBe(0);
      expect(heldShort).toBe(true);
      expect(least).toBeGreaterThan(0.2);
      expect(carLeast).toBe(Infinity);
      // By them (north of them: −z), and on.
      expect(rider.object.position.z).toBeLessThan(person.object.position.z - 3);
    } finally {
      s.world.free();
    }
  });

  it("a car coming the other way: goes out no nearer than 0.3 m to its body, waits short of the person until it has gone by, then out and by, touching neither", () => {
    const s = narrowScene();
    try {
      s.bikes.place(s.seg, 1, 600 - 300);
      const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
      // Someone standing on the riders' line 45 m on (talking), and a car coming down the other side.
      const person = s.walker(-255, -1);
      person.state = "talk";
      // 105 m north of the rider (travel s from the street's north end), coming south at 20 km/h: it
      // meets the rider while the rider is taking the person on.
      const oncoming = adoptCar(s.ai, s.seg, -1, 600 + 195, 20);
      let least = Infinity;
      let carLeast = Infinity;
      let heldWithCar = false;
      for (let i = 0; i < 60 * 50; i++) {
        s.step();
        least = Math.min(least, leastBodyGap(s.ai, s.bikes, s.peds));
        const d = oncoming.object.position.clone().sub(rider.object.position);
        const isAbreast = Math.abs(d.z) < oncoming.half + rider.half;
        if (isAbreast) carLeast = Math.min(carLeast, Math.abs(d.x) - 0.92 - RIDER_HALF_WIDTH);
        // The car still ahead of the rider (north: −z) and near.
        const isCarComing = d.z < 0 && d.z > -50;
        if (isCarComing && s.bikes.list()[0].walker === "held") heldWithCar = true;
      }
      expect(heldWithCar).toBe(true);
      expect(carLeast).toBeLessThan(5);
      expect(carLeast).toBeGreaterThanOrEqual(ROADWAY_WALKER.value.oncomingGapM - 0.05);
      expect(least).toBeGreaterThan(0.2);
      expect(rider.object.position.z).toBeLessThan(person.object.position.z - 3);
    } finally {
      s.world.free();
    }
  });
});

describe("a rider kept standing near the camera does not fill the hour's target (the B1 riders standing 84 s and 135 s)", () => {
  it("held for good behind a car standing on its lane, in view: after 30 s it no longer counts, another appears, it is not taken off, and it counts again once it rides on", () => {
    // A square of 9 m streets 200 m each way (every corner a bend: a way on everywhere, so others appear).
    const ring = [
      road(-200, -200, 200, -200, 9),
      road(200, -200, 200, 200, 9),
      road(200, 200, -200, 200, 9),
      road(-200, 200, -200, -200, 9),
    ];
    const { world, graph, ai } = trafficOn(ring);
    try {
      const seg = graph.segments[0];
      const focus = graph.sample(seg, 290).pos.clone();
      // In view within 55 m of the focus: riders appear only farther (60–350 m) and out of view.
      ai.isSeen = (p) => Math.hypot(p.x - focus.x, p.z - focus.z) < 55;
      const bikes = ownerOf(ai, graph, 5);
      bikes.target = 1;
      bikes.place(seg, 1, 280);
      const first = bikes.list()[0];
      // A car standing on the rider's lane 20 m ahead (the player's car the chase leaves stopped there).
      const standing = adoptCar(ai, seg, 1, 300, 0);
      const lines = logged(() => {
        for (let i = 0; i < 60 * 40; i++) {
          bikes.update(DT, focus, []);
          ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
        }
      });
      const view = bikes.list().find((r) => r.id === first.id);
      expect(view).toBeDefined();
      expect(view!.counted).toBe(false);
      expect(bikes.count()).toBe(2);
      expect(bikes.counted()).toBe(1);
      expect(lines.filter((l) => l.event === "bicycle_slot_freed").map((l) => l.riderId)).toEqual([first.id]);
      expect(lines.some((l) => l.event === "bicycle_released" && l.riderId === first.id)).toBe(false);
      // The car drives off: the rider rides on and fills the target again.
      ai.release(standing as unknown as AdoptedCar);
      for (let i = 0; i < 60 * 5; i++) {
        bikes.update(DT, focus, []);
        ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
      }
      expect(bikes.list().find((r) => r.id === first.id)?.counted).toBe(true);
    } finally {
      world.free();
    }
  }, 30_000);
});

describe("L1's check on the player's car: a move out round someone on foot is the rider's own move (sidePassing)", () => {
  /**
   * A one-way 4.3 m street north: the rider goes out round someone walking its way at 3.6 km/h, and
   * the player's car (here by hand, 1.2 m east of the centreline, heading north) comes by at 45 km/h,
   * 0.28 m off the rider out there (1.63 m off its own line). `standBehind`: the car stands 10 m behind
   * the rider until it is out, then drives off (the rider looks back for it: standing, it lets it out);
   * else it comes from 70 m behind, setting off once the rider has long been out.
   */
  function passBy(standBehind: boolean) {
    const s = narrowScene({ oneway: 1 });
    try {
      s.bikes.place(s.seg, 1, 600 - 300);
      const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
      s.walker(-288, 1, 3.6);
      const watch = new SidePassWatch();
      const north = new Vector3(0, 0, -1);
      const carPos = new Vector3(at(1.2, 0).x, 0, rider.object.position.z + 10);
      let speed = 0;
      let isGoing = false;
      const crossings: SidePassCrossing[] = [];
      for (let i = 0; i < 60 * 40; i++) {
        const t = i / 60;
        const isOut = (s.bikes.list()[0]?.extraLeft ?? 0) <= -1.3;
        if (!isGoing && isOut) {
          isGoing = true;
          if (!standBehind) {
            carPos.z = rider.object.position.z + 70;
            speed = 45 / 3.6;
          }
        }
        if (isGoing) speed = Math.min(45 / 3.6, speed + 3 * DT);
        carPos.z -= speed * DT;
        const others: RoadUser[] = [
          { position: carPos, forward: north, half: 2.25, speed, halfWidth: CAR_HALF.x },
        ];
        s.peds.update(DT, s.focus, carPos, speed, north);
        s.bikes.update(DT, s.focus, others);
        s.ai.update(DT, s.focus, carPos, north, speed);
        const car = { x: carPos.x, y: 0, z: carPos.z, yaw: Math.PI, kmh: speed * 3.6, halfWidth: CAR_HALF.x };
        crossings.push(...watch.update(t, car, roadwayRiders(s.bikes.list())));
      }
      return crossings;
    } finally {
      s.world.free();
    }
  }

  it("the car standing behind it while it went out, then by close and fast: excused (its move added back leaves 1 m)", () => {
    const crossings = passBy(true);
    expect(crossings).toHaveLength(1);
    const [c] = crossings;
    expect(c.gapM).toBeLessThan(1);
    expect(c.kmh).toBeGreaterThan(30);
    expect(c.shiftM).toBeGreaterThan(1);
    expect(c.outcome).toBe("excused");
  });

  it("the car coming up long after it went out (the driver saw it out there): an offence", () => {
    const crossings = passBy(false);
    expect(crossings).toHaveLength(1);
    const [c] = crossings;
    expect(c.gapM).toBeLessThan(1);
    expect(c.kmh).toBeGreaterThan(30);
    expect(c.shiftM).toBeLessThan(0.05);
    expect(c.outcome).toBe("offence");
  });
});

describe("the car behind as it stands (no room to move across once standing behind a standing rider)", () => {
  it("a traffic saloon behind on a 6 m two-way street with はみ出し禁止: it would need 0.23 m across to get by a standing rider, so the rider never yields, the saloon follows, and neither stands", () => {
    const { world, graph, ai } = trafficOn(street(6), { noOvertake: true });
    try {
      const seg = graph.segments[0];
      expect(isYieldPassable(seg, 0.92)).toBe(false);
      const bikes = ownerOf(ai, graph, 4);
      bikes.place(seg, 1, 300);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      const saloon = adoptCar(ai, seg, 1, 270, 30);
      let yielded = false;
      let longestStill = 0;
      let still = 0;
      for (let i = 0; i < 60 * 60; i++) {
        bikes.update(DT, FOCUS, []);
        ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
        if (bikes.list()[0]?.yielding) yielded = true;
        still = Math.min(rider.speed, saloon.speed) < 0.5 ? still + DT : 0;
        longestStill = Math.max(longestStill, still);
        expect(measure(saloon, rider).isAlongside).toBe(false);
      }
      expect(yielded).toBe(false);
      expect(longestStill).toBeLessThan(1);
      expect(rider.followedS).toBeGreaterThan(30);
    } finally {
      world.free();
    }
  });

  it("whether a stop lets it by is read from where the car drives now and its own width: a bus 0.375 m off the edge line of a two-way 9 m street yes, a saloon on the 6 m street's lane no, the same saloon at its middle yes", () => {
    const nine = new RoadGraph(street(9), frame).segments[0];
    const six = new RoadGraph(street(6), frame).segments[0];
    expect(isYieldPassable(nine)).toBe(true);
    expect(isYieldPassable(six, 0.92)).toBe(false);
    expect(isYieldPassable(six, 0.92, 0.6)).toBe(true);
  });
});

describe("someone walking across its way", () => {
  it("is waited for short of them, not gone round: the rider stands until they are across, never touching, then rides on", () => {
    const { world, graph, ai } = trafficOn(street(4.3));
    try {
      const seg = graph.segments[0];
      // Someone crossing the street west to east 40 m north of the rider, slowly (0.5 m/s), setting off as the rider comes within 12 m.
      const person = { position: at(-3, -260), heading: Math.atan2(at(1, 0).x - at(0, 0).x, 0), speed: 0.5 };
      const bikes = ownerOf(ai, graph, 2, () => [person]);
      bikes.place(seg, 1, 300);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      let least = Infinity;
      let across = false;
      let shortest = Infinity;
      let wentRight = false;
      for (let i = 0; i < 60 * 30; i++) {
        // They set off as the rider comes within 12 m, and walk to the far side.
        const isNear = rider.object.position.z - person.position.z < 12;
        const isAcross = person.position.x < at(3, 0).x;
        if (isNear && isAcross) person.position.x += 0.5 * DT;
        bikes.update(DT, FOCUS, []);
        ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
        least = Math.min(least, bodyGap(rider, person.position));
        const view = bikes.list()[0];
        if (view.walker === "across") {
          across = true;
          // Held short of them: its front never within stopShortM of their body while they cross.
          const front = rider.object.position.z - rider.half;
          shortest = Math.min(shortest, front - person.position.z - ROADWAY_WALKER.value.walkerHalfM);
        }
        if (view.extraLeft < -0.05) wentRight = true;
      }
      expect(across).toBe(true);
      expect(shortest).toBeGreaterThan(ROADWAY_WALKER.value.stopShortM - 0.3);
      expect(wentRight).toBe(false);
      expect(least).toBeGreaterThan(0.3);
      expect(rider.object.position.z).toBeLessThan(at(0, -255).z);
    } finally {
      world.free();
    }
  });
});

describe("someone walking onto its line on a slant from beyond the road's edge (#184)", () => {
  it("on a 4.3 m street at 17.7 km/h, someone 1.9 m left of its line (beyond the edge) walking toward it at 1.34 m/s 40° off the road's way, setting off as its front comes 9–26 m short of them, and standing once on its line, a saloon following it (高円寺南 seed 43: rider 173 on seg 2413 took person 907 on 5.9 m off and touched them, −0.29 m): it never touches them", () => {
    const failed: string[] = [];
    for (const startM of [9, 10, 12, 13, 14, 16, 20, 26]) {
      const { world, graph, ai } = trafficOn(street(4.3));
      try {
        const seg = graph.segments[0];
        const slant = (40 * Math.PI) / 180;
        // Toward the rider (south, +z) and its line (east, +x).
        const way = { x: Math.sin(slant), z: Math.cos(slant) };
        const person = { position: at(-3.55, -240), heading: Math.atan2(way.x, way.z), speed: 0 };
        const bikes = ownerOf(ai, graph, 2, () => [person]);
        bikes.place(seg, 1, 300);
        const rider = adoptedOf(ai, bikes.list()[0].object);
        const pilot = (rider as unknown as { pilot: BicyclePilot }).pilot;
        (pilot as unknown as { cruiseMps: number }).cruiseMps = 17.7 / 3.6;
        // A saloon following it, so it cannot get out round them (the look behind) and must stand short.
        adoptCar(ai, seg, 1, 300 - 12, 17.7);
        const lineX = at(-riderLeft(seg), 0).x;
        let isOff = false;
        let least = Infinity;
        for (let i = 0; i < 60 * 30; i++) {
          const toThem = rider.object.position.z - rider.half - person.position.z;
          if (toThem < startM) isOff = true;
          const isOnLine = person.position.x >= lineX;
          person.speed = isOff && !isOnLine ? 1.34 : 0;
          person.position.x += way.x * person.speed * DT;
          person.position.z += way.z * person.speed * DT;
          bikes.update(DT, FOCUS, []);
          ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
          least = Math.min(least, bodyGap(rider, person.position));
        }
        if (least <= 0) failed.push(`set off ${startM} m: ${least.toFixed(2)} m`);
      } finally {
        world.free();
      }
    }
    expect(failed).toEqual([]);
  });
});

describe("a bend of two road pieces is no junction for the yield", () => {
  it("on a 9 m street in 30 m pieces (bends of two) with はみ出し禁止, a bus behind: the rider yields on a piece and stands, the bus goes by", () => {
    const lines: RoadLine[] = [];
    for (let y = -600; y < 600; y += 30) lines.push(road(0, y, 0, y + 30, 9));
    const { world, graph, ai } = trafficOn(lines, { noOvertake: true });
    try {
      // The piece 300 m north of the south end, ridden north.
      const north = (s: Segment) => (s.pts.at(-1)!.z - s.pts[0].z < 0 ? 1 : -1) as 1 | -1;
      const pieceAt = (y: number) =>
        graph.segments.reduce((best, s) =>
          graph.nearestOn(s, at(0, y)).dist < graph.nearestOn(best, at(0, y)).dist ? s : best,
        );
      const start = pieceAt(-285);
      const behind = pieceAt(-345);
      expect(start.length).toBeLessThan(40);
      const bikes = ownerOf(ai, graph, 4);
      bikes.place(start, north(start), 5);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      const busPilot: CarPilot = {
        next: (_g, last, endNode, options) => {
          const x = options.find((o) => o !== last.seg);
          return x ? { seg: x, dir: x.from === endNode ? 1 : -1 } : null;
        },
        cruise: () => 40 / 3.6,
        haltAhead: () => Infinity,
        shiftAt: () => 0,
      };
      const adopted = ai.adopt({
        kind: "bus",
        seg: behind,
        dir: north(behind),
        s: 10,
        speed: 6,
        pilot: busPilot,
        loadSeed: 1,
        vehicle: {
          object: new Group(),
          kind: "bus",
          length: 10.5,
          width: 2.49,
          height: 3.1,
          wheels: [],
          beacons: [[], []],
          lamps: new Map(),
        },
      })!;
      const bus = (ai as unknown as Inside).cars.find((c) => c.object === adopted.object)!;
      let yielded = false;
      let least = Infinity;
      for (let i = 0; i < 60 * 90; i++) {
        bikes.update(DT, FOCUS, []);
        ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
        if (bikes.list()[0]?.yielding) yielded = true;
        const m = measure(bus, rider);
        if (m.isAlongside) least = Math.min(least, m.gap);
        if (m.ahead > 15) break;
      }
      expect(yielded).toBe(true);
      expect(measure(bus, rider).ahead).toBeGreaterThan(5);
      expect(least).toBeGreaterThan(0.2);
    } finally {
      world.free();
    }
  });
});

describe("how far out round someone on foot (walkerPass, walkerFloor)", () => {
  it("on a 4.3 m two-way street: out 1.35 m to 0.8 m between the bodies with nothing coming; no nearer than 0.3 m to an oncoming saloon's body (0.4 m to the person, passable); too near a bus's (0.08 m, not passable)", () => {
    const seg = new RoadGraph(street(4.3), frame).segments[0];
    const line = 1.65;
    const free = walkerPass(1.65, line, walkerFloor(seg, []));
    expect(walkerFloor(seg, [])).toBeCloseTo(RIDER_HALF_WIDTH, 9);
    expect(free.extraLeft).toBeCloseTo(-1.35, 9);
    expect(free.gap).toBeCloseTo(0.8, 9);
    expect(free.passable).toBe(true);
    const saloon = walkerFloor(seg, [{ left: -0.82, halfWidth: 0.92 }]);
    expect(saloon).toBeCloseTo(-0.82 + 0.92 + 0.3 + 0.3, 9);
    const bySaloon = walkerPass(1.65, line, saloon);
    expect(bySaloon.gap).toBeCloseTo(0.4, 9);
    expect(bySaloon.passable).toBe(true);
    const byBus = walkerPass(1.65, line, walkerFloor(seg, [{ left: -0.82, halfWidth: 1.245 }]));
    expect(byBus.gap).toBeLessThan(ROADWAY_WALKER.value.minGapM);
    expect(byBus.passable).toBe(false);
    // One-way: up to the right edge's 0.3 m.
    const oneWay = new RoadGraph(street(4.3, 1), frame).segments[0];
    expect(walkerFloor(oneWay, [])).toBeCloseTo(-carriagewayWidth(oneWay) / 2 + 0.3 + RIDER_HALF_WIDTH, 9);
  });
});

describe("people on foot on the next road piece, drawn the other way", () => {
  it("a 4.3 m street in 30 m pieces drawn north and south in turn: people walking toward it a piece or two on are gone round all the same, never touching", () => {
    const lines: RoadLine[] = [];
    for (let y = -600, k = 0; y < 600; y += 30, k++)
      lines.push(k % 2 === 0 ? road(0, y, 0, y + 30, 4.3) : road(0, y + 30, 0, y, 4.3));
    const s = narrowScene({ lines });
    try {
      const piece = s.graph.segments.reduce((best, x) =>
        s.graph.nearestOn(x, at(0, -295)).dist < s.graph.nearestOn(best, at(0, -295)).dist ? x : best,
      );
      const northOf = (x: Segment): 1 | -1 => (x.pts.at(-1)!.z < x.pts[0].z ? 1 : -1);
      s.bikes.place(piece, northOf(piece), 5);
      const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
      for (const y of [-255, -215, -170]) s.walker(y, -1);
      // A saloon coming up behind: the rider may not move right while it comes on, so it has to wait
      // short of the person instead (what a body read off the wrong way let it skip).
      const before = s.graph.segments.reduce((best, x) =>
        s.graph.nearestOn(x, at(0, -315)).dist < s.graph.nearestOn(best, at(0, -315)).dist ? x : best,
      );
      adoptCar(s.ai, before, northOf(before), 5, 25);
      let least = Infinity;
      let outs = 0;
      let bodyOutLeast = Infinity;
      for (let i = 0; i < 60 * 60; i++) {
        s.step();
        least = Math.min(least, leastBodyGap(s.ai, s.bikes, s.peds));
        const isOut = s.bikes.list()[0]?.walker === "out";
        if (isOut) outs++;
        // "out" only with its body out: across from anyone within 15 m ahead, 0.3 m between the bodies.
        const p = rider.object.position;
        const fx = Math.sin(rider.yaw);
        const fz = Math.cos(rider.yaw);
        for (const q of s.peds.list) {
          const dx = q.object.position.x - p.x;
          const dz = q.object.position.z - p.z;
          const ahead = dx * fx + dz * fz;
          const isAheadNear = ahead > 0 && ahead < 15;
          if (isOut && isAheadNear)
            bodyOutLeast = Math.min(bodyOutLeast, Math.abs(dx * fz - dz * fx) - 0.3 - 0.25);
        }
      }
      expect(bodyOutLeast).toBeGreaterThan(ROADWAY_WALKER.value.minGapM - 0.05);
      expect(outs).toBeGreaterThan(0);
      expect(least).toBeGreaterThan(0.2);
      const northmost = Math.min(...s.peds.list.map((p) => p.object.position.z));
      expect(rider.object.position.z).toBeLessThan(northmost - 3);
    } finally {
      s.world.free();
    }
  });
});

/**
 * A rider coming north up a 4.3 m street cut into pieces of `pattern` m in turn from 320 m south of the
 * middle to 100 m north of it (one long road both sides), set off 250 m south at `kmh`; someone on its
 * line walking toward it from 150 m south, standing at 190 m south or walking its way from there.
 * The body gap the frame it first takes them on, the least, the seconds it stood, and whether it got by.
 */
function piecesRun(pattern: number[] | null, kmh: number, mode: "toward" | "still" | "with") {
  const lines: RoadLine[] = [];
  const isPieces = pattern !== null;
  for (let y = -320, k = 0; isPieces && y < 100 - 1e-6; k++) {
    const length = pattern[k % pattern.length];
    lines.push(road(0, y, 0, Math.min(100, y + length), 4.3));
    y += length;
  }
  const s = narrowScene({
    lines: isPieces ? [road(0, -600, 0, -320, 4.3), ...lines, road(0, 100, 0, 600, 4.3)] : street(4.3),
  });
  try {
    const piece = s.graph.segments.reduce((best, x) =>
      s.graph.nearestOn(x, at(0, -250)).dist < s.graph.nearestOn(best, at(0, -250)).dist ? x : best,
    );
    const northOf = (x: Segment): 1 | -1 => (x.pts.at(-1)!.z < x.pts[0].z ? 1 : -1);
    const fromStart = travelAlong(s.graph, piece, northOf(piece), at(0, -250));
    s.bikes.place(piece, northOf(piece), fromStart);
    const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
    const pilot = (rider as unknown as { pilot: BicyclePilot }).pilot;
    (pilot as unknown as { cruiseMps: number }).cruiseMps = kmh / 3.6;
    const isToward = mode === "toward";
    const person = isToward ? s.walker(-150, -1) : s.walker(-190, mode === "with" ? 1 : -1, 3.6);
    if (mode === "still") person.speed = 0;
    let least = Infinity;
    let takenAt: number | null = null;
    let stoodS = 0;
    for (let i = 0; i < 60 * 40; i++) {
      s.step();
      const gap = leastBodyGap(s.ai, s.bikes, s.peds);
      least = Math.min(least, gap);
      const isStanding = rider.speed < 0.3 && i > 120;
      if (isStanding) stoodS += DT;
      const isTaken = (s.bikes.list()[0]?.walker ?? null) !== null;
      if (isTaken && takenAt === null) takenAt = gap;
    }
    const isBy = rider.object.position.z < person.object.position.z - 2;
    return { takenAt, least, stoodS, isBy };
  } finally {
    s.world.free();
  }
}

/** Travel distance (m) along `seg` driven `dir` to the point nearest `p`. */
const travelAlong = (graph: RoadGraph, seg: Segment, dir: 1 | -1, p: Vector3) => {
  const s = graph.nearestOn(seg, p).s;
  return dir === 1 ? s : seg.length - s;
};

describe("people on foot past short road pieces (the round-8 review: 高円寺南 seg 1581 of 2.5 m and seg 2414 of 1.2 m, −0.14 and −0.36 m in Node)", () => {
  it("a 4.3 m street in pieces of 1.2, 2.5 or 5 m, or 1.2, 2.5 and 8.5 m in turn; someone walking toward the rider, standing on its line or walking its way, at 15 and 21 km/h: it takes them on as far ahead as on one long road, never stands, its body never touches theirs, and it gets by", () => {
    const failed: string[] = [];
    for (const kmh of [15, 21]) {
      for (const mode of ["toward", "still", "with"] as const) {
        const onOneRoad = piecesRun(null, kmh, mode);
        for (const pattern of [[1.2], [2.5], [5], [1.2, 2.5, 8.5]]) {
          const run = piecesRun(pattern, kmh, mode);
          const label = `${pattern.join("/")} m ${kmh} km/h ${mode}`;
          const isAsFar = run.takenAt !== null && run.takenAt > (onOneRoad.takenAt ?? Infinity) - 1;
          if (!isAsFar)
            failed.push(`${label}: taken on ${run.takenAt} m off (one road ${onOneRoad.takenAt})`);
          if (run.least <= ROADWAY_WALKER.value.minGapM) failed.push(`${label}: ${run.least.toFixed(3)} m`);
          if (run.stoodS >= 0.5) failed.push(`${label}: stood ${run.stoodS.toFixed(1)} s`);
          if (!run.isBy) failed.push(`${label}: not by`);
        }
      }
    }
    expect(failed).toEqual([]);
  }, 30_000);
});

// ------------------------------------------------------------------ the review's eight (2026-12-05)

/** Gap (m) between two boxes on the ground (separating axes); negative: overlapping. */
function boxGap(
  a: { x: number; z: number; yaw: number; half: number; halfWidth: number },
  b: { x: number; z: number; yaw: number; half: number; halfWidth: number },
): number {
  let best = -Infinity;
  for (const t of [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2]) {
    const ax = Math.sin(t);
    const az = Math.cos(t);
    const ext = (o: typeof a) =>
      Math.abs(Math.sin(o.yaw) * ax + Math.cos(o.yaw) * az) * o.half +
      Math.abs(Math.cos(o.yaw) * ax - Math.sin(o.yaw) * az) * o.halfWidth;
    best = Math.max(best, Math.abs((b.x - a.x) * ax + (b.z - a.z) * az) - ext(a) - ext(b));
  }
  return best;
}
const boxOf = (o: { object: Object3D; half: number }, halfWidth: number) => ({
  x: o.object.position.x,
  z: o.object.position.z,
  yaw: o.object.rotation.y,
  half: o.half,
  halfWidth,
});

describe("a parked car on the streets B3 opened (the review's 1)", () => {
  /** A street of `width` m in 30 m pieces with the traffic's own parked cars, a rider 60 m short of one on its side. */
  function parkedNarrow(width: number) {
    const lines: RoadLine[] = [];
    for (let y = -600; y < 600; y += 30) lines.push(road(0, y, 0, y + 30, width));
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const graph = new RoadGraph(lines, frame);
    for (const seg of graph.segments) seg.limit = 40;
    const ai = new TrafficAI(new Scene(), world, () => 0, null);
    ai.isSeen = () => true;
    ai.setGraph(graph, true);
    const north = graph.segments[0].pts.at(-1)!.clone().sub(graph.segments[0].pts[0]).normalize();
    const parked = ai.parkedPoses().find((p) => Math.abs(p.position.dot(north)) < 300)!;
    const way: 1 | -1 = parked.position.x < 0 ? 1 : -1;
    const place = (p: Vector3, w: 1 | -1) => {
      const seg = graph.segments.reduce((best, s) =>
        graph.nearestOn(s, p).dist < graph.nearestOn(best, p).dist ? s : best,
      );
      const dir: 1 | -1 = (seg.pts.at(-1)!.z - seg.pts[0].z) * w * north.z > 0 ? 1 : -1;
      const coordS = graph.nearestOn(seg, p).s;
      return { seg, dir, s: dir === 1 ? coordS : seg.length - coordS };
    };
    const start = place(
      parked.position
        .clone()
        .addScaledVector(north, -60 * way)
        .setX(0),
      way,
    );
    return { world, graph, ai, parked, north, way, place, start };
  }

  for (const width of [4.3, 6]) {
    it(`a ${width} m street, nothing coming: out round it and on, never standing, 0.4 m or more off it`, () => {
      const s = parkedNarrow(width);
      try {
        const bikes = ownerOf(s.ai, s.graph, 6);
        bikes.place(s.start.seg, s.start.dir, s.start.s);
        const rider = adoptedOf(s.ai, bikes.list()[0].object);
        let still = 0;
        let longest = 0;
        let least = Infinity;
        for (let i = 0; i < 60 * 60; i++) {
          bikes.update(DT, FOCUS, []);
          s.ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
          still = rider.speed < 0.3 ? still + DT : 0;
          longest = Math.max(longest, still);
          for (const p of s.ai.parkedPoses()) {
            const g = boxGap(boxOf(rider, RIDER_HALF_WIDTH), {
              x: p.position.x,
              z: p.position.z,
              yaw: p.yaw,
              half: 2.15,
              halfWidth: 0.92,
            });
            least = Math.min(least, g);
          }
        }
        expect(longest).toBeLessThan(1);
        expect(least).toBeGreaterThan(0.35);
        expect(rider.object.position.distanceTo(s.parked.position)).toBeGreaterThan(30);
      } finally {
        s.world.free();
      }
    });

    it(`a ${width} m street with a saloon coming the other way: not over the line while it is near, touching neither it nor the parked car`, () => {
      const s = parkedNarrow(width);
      try {
        const bikes = ownerOf(s.ai, s.graph, 6);
        bikes.place(s.start.seg, s.start.dir, s.start.s);
        const rider = adoptedOf(s.ai, bikes.list()[0].object);
        const from = s.place(
          s.parked.position
            .clone()
            .addScaledVector(s.north, 70 * s.way)
            .setX(0),
          -s.way as 1 | -1,
        );
        const saloon = adoptCar(s.ai, from.seg, from.dir, from.s, 25);
        let least = Infinity;
        let leastParked = Infinity;
        for (let i = 0; i < 60 * 60; i++) {
          bikes.update(DT, FOCUS, []);
          s.ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
          least = Math.min(least, boxGap(boxOf(rider, RIDER_HALF_WIDTH), boxOf(saloon, 0.92)));
          for (const p of s.ai.parkedPoses())
            leastParked = Math.min(
              leastParked,
              boxGap(boxOf(rider, RIDER_HALF_WIDTH), {
                x: p.position.x,
                z: p.position.z,
                yaw: p.yaw,
                half: 2.15,
                halfWidth: 0.92,
              }),
            );
        }
        // Safety only: the saloon of the traffic stops for good behind a car parked on its own side of a
        // street this narrow (the traffic does not go round parked cars: pre-existing), and then
        // stands on the far side for good; the rider then waits behind its parked car, not squeezing by.
        expect(least).toBeGreaterThan(0.2);
        expect(leastParked).toBeGreaterThan(0.1);
      } finally {
        s.world.free();
      }
    });
  }

  /** The least gap (m) between the rider's body and any parked car's box. */
  const leastToParked = (ai: TrafficAI, rider: AdoptedCar) => {
    let least = Infinity;
    for (const p of ai.parkedPoses())
      least = Math.min(
        least,
        boxGap(boxOf(rider, RIDER_HALF_WIDTH), {
          x: p.position.x,
          z: p.position.z,
          yaw: p.yaw,
          half: 2.15,
          halfWidth: 0.92,
        }),
      );
    return least;
  };

  it("held at it on a 4.3 m street by a car coming up behind: once that car stands it gets out round the parked car by its body, 0.3 m or more off it (walking its bike across where it is too near to ride it out), never standing 10 s", () => {
    for (const back of [10, 25]) {
      const s = parkedNarrow(4.3);
      try {
        const bikes = ownerOf(s.ai, s.graph, 6);
        bikes.place(s.start.seg, s.start.dir, s.start.s);
        const rider = adoptedOf(s.ai, bikes.list()[0].object);
        adoptCar(s.ai, s.start.seg, s.start.dir, Math.max(0.5, s.start.s - back), 25);
        let least = Infinity;
        let still = 0;
        let longest = 0;
        for (let i = 0; i < 60 * 60; i++) {
          bikes.update(DT, FOCUS, []);
          s.ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
          least = Math.min(least, leastToParked(s.ai, rider));
          still = rider.speed < 0.3 ? still + DT : 0;
          longest = Math.max(longest, still);
        }
        expect(least, `${back} m`).toBeGreaterThan(0.3);
        expect(longest, `${back} m`).toBeLessThan(10);
        expect(rider.object.position.distanceTo(s.parked.position), `${back} m`).toBeGreaterThan(30);
      } finally {
        s.world.free();
      }
    }
  }, 60_000);

  it("beside a car parked on a 4.3 m street when a saloon comes into sight the other way 25–45 m ahead (round a corner): it moves back in on the line left, 0.25 m or more off both", () => {
    for (const ahead of [25, 35, 45]) {
      const s = parkedNarrow(4.3);
      try {
        const bikes = ownerOf(s.ai, s.graph, 6);
        bikes.place(s.start.seg, s.start.dir, s.start.s);
        const rider = adoptedOf(s.ai, bikes.list()[0].object);
        let saloon: ReturnType<typeof adoptCar> | null = null;
        let leastParked = Infinity;
        let leastSaloon = Infinity;
        for (let i = 0; i < 60 * 60; i++) {
          const toParked = s.parked.position.clone().sub(rider.object.position).dot(s.north) * s.way;
          const isBeside = toParked < 2.15 + rider.half;
          if (!saloon && isBeside) {
            const from = s.place(
              rider.object.position
                .clone()
                .addScaledVector(s.north, ahead * s.way)
                .setX(0),
              -s.way as 1 | -1,
            );
            saloon = adoptCar(s.ai, from.seg, from.dir, from.s, 25);
          }
          bikes.update(DT, FOCUS, []);
          s.ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
          leastParked = Math.min(leastParked, leastToParked(s.ai, rider));
          if (saloon)
            leastSaloon = Math.min(leastSaloon, boxGap(boxOf(rider, RIDER_HALF_WIDTH), boxOf(saloon, 0.92)));
        }
        expect(saloon, `${ahead} m`).not.toBeNull();
        expect(leastParked, `${ahead} m`).toBeGreaterThan(0.25);
        expect(leastSaloon, `${ahead} m`).toBeGreaterThan(0.25);
      } finally {
        s.world.free();
      }
    }
  }, 60_000);

  /** A saloon of the traffic's kind at `kmh`, its pilot driving on along the street piece by piece. */
  const drivingOn = (ai: TrafficAI, seg: Segment, dir: 1 | -1, s: number, kmh: number) => {
    const pilot: CarPilot = {
      next: (_g, _last, endNode, options) =>
        options[0] ? { seg: options[0], dir: options[0].from === endNode ? 1 : -1 } : null,
      cruise: () => kmh / 3.6,
      haltAhead: () => Infinity,
      shiftAt: () => 0,
    };
    const adopted = ai.adopt({
      kind: "patrol",
      seg,
      dir,
      s,
      speed: kmh / 3.6,
      pilot,
      loadSeed: 2,
      vehicle: {
        object: new Group(),
        kind: "patrol",
        length: 4.5,
        width: 1.84,
        height: 1.5,
        wheels: [],
        beacons: [[], []],
        lamps: new Map(),
      },
    })!;
    return (ai as unknown as Inside).cars.find((c) => c.object === adopted.object)!;
  };

  it("a saloon driving on behind it up to the cars parked on a 4.3 m street: it stays behind the rider rather than come alongside it short of a parked car, and the rider is past the first one within 30 s, touching neither", () => {
    for (const back of [10, 25]) {
      const s = parkedNarrow(4.3);
      try {
        const bikes = ownerOf(s.ai, s.graph, 6);
        bikes.place(s.start.seg, s.start.dir, s.start.s);
        const rider = adoptedOf(s.ai, bikes.list()[0].object);
        const behind = drivingOn(s.ai, s.start.seg, s.start.dir, Math.max(0.5, s.start.s - back), 25);
        const start = rider.object.position.clone();
        const along = (p: Vector3) => p.clone().sub(start).dot(s.north) * s.way;
        // The first car parked on the rider's side ahead of it (within 0.9 m of its line, as a look takes one).
        const first = Math.min(
          ...s.ai
            .parkedPoses()
            .filter((p) => Math.abs(p.position.x - start.x) < 1.5)
            .map((p) => along(p.position))
            .filter((d) => d > 0),
        );
        let pastAt = -1;
        let leastParked = Infinity;
        let leastBehind = Infinity;
        for (let i = 0; i < 60 * 40; i++) {
          bikes.update(DT, FOCUS, []);
          s.ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
          leastParked = Math.min(leastParked, leastToParked(s.ai, rider));
          leastBehind = Math.min(leastBehind, boxGap(boxOf(rider, RIDER_HALF_WIDTH), boxOf(behind, 0.92)));
          const isPast = along(rider.object.position) > first + 2.15 + rider.half;
          if (pastAt < 0 && isPast) pastAt = i / 60;
        }
        expect(Number.isFinite(first), `${back} m`).toBe(true);
        expect(pastAt, `${back} m`).toBeGreaterThan(0);
        expect(pastAt, `${back} m`).toBeLessThan(30);
        expect(leastParked, `${back} m`).toBeGreaterThan(0.3);
        expect(leastBehind, `${back} m`).toBeGreaterThan(0);
      } finally {
        s.world.free();
      }
    }
  }, 60_000);

  it("out between the cars parked on a 4.3 m street when a saloon comes round the corner 60–70 m ahead: short of the next parked car it walks its bike back in and the saloon goes by, neither standing 10 s, touching neither", () => {
    for (const ahead of [60, 70]) {
      const s = parkedNarrow(4.3);
      try {
        const bikes = ownerOf(s.ai, s.graph, 6);
        bikes.place(s.start.seg, s.start.dir, s.start.s);
        const rider = adoptedOf(s.ai, bikes.list()[0].object);
        drivingOn(s.ai, s.start.seg, s.start.dir, Math.max(0.5, s.start.s - 10), 25);
        let saloon: ReturnType<typeof drivingOn> | null = null;
        let riderStood = 0;
        let saloonStood = 0;
        let longest = 0;
        let leastParked = Infinity;
        let leastSaloon = Infinity;
        for (let i = 0; i < 60 * 90; i++) {
          const toParked = s.parked.position.clone().sub(rider.object.position).dot(s.north) * s.way;
          const isBeside = toParked < 2.15 + rider.half;
          if (!saloon && isBeside) {
            const from = s.place(
              rider.object.position
                .clone()
                .addScaledVector(s.north, ahead * s.way)
                .setX(0),
              -s.way as 1 | -1,
            );
            saloon = drivingOn(s.ai, from.seg, from.dir, from.s, 25);
          }
          bikes.update(DT, FOCUS, []);
          s.ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
          leastParked = Math.min(leastParked, leastToParked(s.ai, rider));
          riderStood = rider.speed < 0.3 ? riderStood + DT : 0;
          longest = Math.max(longest, riderStood);
          if (!saloon) continue;
          leastSaloon = Math.min(leastSaloon, boxGap(boxOf(rider, RIDER_HALF_WIDTH), boxOf(saloon, 0.92)));
          const isNear = saloon.object.position.distanceTo(rider.object.position) < 40;
          saloonStood = saloon.speed < 0.3 && isNear ? saloonStood + DT : 0;
          longest = Math.max(longest, saloonStood);
        }
        expect(saloon, `${ahead} m`).not.toBeNull();
        expect(longest, `${ahead} m`).toBeLessThan(10);
        expect(leastParked, `${ahead} m`).toBeGreaterThan(0.25);
        expect(leastSaloon, `${ahead} m`).toBeGreaterThan(0);
      } finally {
        s.world.free();
      }
    }
  }, 60_000);
});

describe("the self-driving car meeting a rider on a 4.3 m street (the review's 2)", () => {
  it("the autopilot at the middle and a rider coming the other way: they go by each other, 0.3 m or more apart, neither standing", () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = 1 / 60;
    world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 0.5, 2000).setTranslation(0, -0.5, 0));
    try {
      const graph = new RoadGraph(street(4.3), frame);
      for (const seg of graph.segments) seg.limit = 40;
      const ai = new TrafficAI(new Scene(), world, () => 0, null);
      ai.isSeen = () => true;
      ai.setGraph(graph, false);
      const bikes = ownerOf(ai, graph, 3);
      bikes.place(graph.segments[0], 1, 300);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      const noSignals = { nextStop: () => null, state: () => "green" } as unknown as TrafficControl;
      const drive: DriveWorld = {
        graph,
        control: noSignals,
        turnRules: [],
        clock: gameClock(2026, 10, 1, 600),
        obstacles: [],
        vehicles: [],
        crossings: [],
      };
      const car = new Vehicle(world);
      car.teleport(at(0, -150).setY(0.9), 0);
      const driver = new AutoDriver();
      driver.place(car.position(), car.yaw());
      world.step();
      expect(driver.plan(drive, at(0, -500))).toBe(true);
      let both = 0;
      let longest = 0;
      let least = Infinity;
      for (let t = 0; t < 60; t += 1 / 30) {
        const vehicles: DriveObstacle[] = [];
        ai.forEachCar((o, speed, kind) => {
          if (kind !== "bicycle") return;
          vehicles.push({
            position: o.position,
            kind: "rider",
            speed,
            heading: o.rotation.y,
            halfLength: halfLengthOf(kind),
            halfWidth: RIDER_HALF_WIDTH,
            yielding: bikes.isYielding(o),
            key: o,
          });
        });
        drive.vehicles = vehicles;
        const pose = { position: car.position(), yaw: car.yaw(), speed: car.forwardSpeed() };
        const out = driver.update(1 / 30, drive, pose);
        const fwd = new Vector3(Math.sin(pose.yaw), 0, Math.cos(pose.yaw));
        const d = rider.object.position.clone().sub(pose.position);
        if (Math.abs(d.z) < CAR_HALF.z + rider.half)
          least = Math.min(least, Math.abs(d.x) - CAR_HALF.x - RIDER_HALF_WIDTH);
        both = Math.abs(pose.speed) < 0.3 && rider.speed < 0.3 ? both + 1 / 30 : 0;
        longest = Math.max(longest, both);
        for (let k = 0; k < 2; k++) {
          bikes.update(1 / 60, FOCUS, [
            {
              position: pose.position,
              forward: fwd,
              half: 2.25,
              speed: Math.abs(pose.speed),
              halfWidth: CAR_HALF.x,
            },
          ]);
          ai.update(1 / 60, FOCUS, car.position(), fwd, car.forwardSpeed());
          car.update(1 / 60, out.input);
          world.step();
        }
      }
      expect(longest).toBeLessThan(2);
      expect(least).toBeGreaterThan(0.3);
      expect(least).toBeLessThan(5);
    } finally {
      world.free();
    }
  });
});

describe("a traffic car coming the other way at the middle of a 4.3 m street", () => {
  it("standing there facing the rider (0.5 m between the bodies to spare): the rider rides by it on its own line, never standing, never touching", () => {
    const { world, graph, ai } = trafficOn(street(4.3));
    try {
      const seg = graph.segments[0];
      const bikes = ownerOf(ai, graph, 4);
      bikes.place(seg, 1, 300);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      // 150 m on, the other way, standing at the middle (its lane's centre is 0.75 m right of it).
      const car = adoptCar(ai, seg, -1, seg.length - 450, 0);
      (car as unknown as { pilot: CarPilot }).pilot.shiftAt = () => -laneCentreOffset(seg, 0, 1);
      let still = 0;
      let longest = 0;
      let least = Infinity;
      for (let i = 0; i < 60 * 45; i++) {
        bikes.update(DT, FOCUS, []);
        ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
        still = rider.speed < 0.3 ? still + DT : 0;
        longest = Math.max(longest, still);
        least = Math.min(least, boxGap(boxOf(rider, RIDER_HALF_WIDTH), boxOf(car, 0.92)));
      }
      expect(longest).toBeLessThan(1);
      expect(least).toBeGreaterThan(0.2);
      expect(rider.s).toBeGreaterThan(300 + 160);
    } finally {
      world.free();
    }
  });
});

describe("a car outside the traffic one lane over behind a rider on a wide street", () => {
  it("keeping 8 m behind it at its speed 3.5 m to its right (it would go by 1 m and more off): the rider never yields to it", () => {
    for (const width of [12, 16]) {
      const { world, graph, ai } = trafficOn(street(width));
      try {
        const bikes = ownerOf(ai, graph, 4);
        bikes.place(graph.segments[0], 1, 300);
        const rider = adoptedOf(ai, bikes.list()[0].object);
        const forward = new Vector3();
        const player: RoadUser = { position: new Vector3(), forward, half: 2.25, speed: 0, halfWidth: 0.92 };
        const lines = logged(() => {
          for (let i = 0; i < 60 * 40; i++) {
            const yaw = rider.object.rotation.y;
            forward.set(Math.sin(yaw), 0, Math.cos(yaw));
            const right = new Vector3(-forward.z, 0, forward.x);
            player.position
              .copy(rider.object.position)
              .addScaledVector(forward, -8)
              .addScaledVector(right, 3.5);
            player.speed = rider.speed;
            bikes.update(DT, FOCUS, [player]);
            ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
          }
        });
        expect(
          lines.filter((l) => l.event === "bicycle_yield"),
          `${width} m`,
        ).toEqual([]);
      } finally {
        world.free();
      }
    }
  });
});

describe("a road user standing behind with its heading and speed known (the review's 3)", () => {
  it("a robotaxi standing 10 m behind (heading and speed 0, as main.ts passes it now) does not hold the rider from going out round someone standing", () => {
    const s = narrowScene();
    try {
      s.bikes.place(s.seg, 1, 600 - 300);
      const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
      const person = s.walker(-255, -1);
      person.state = "talk";
      let passed = false;
      for (let i = 0; i < 60 * 60 && !passed; i++) {
        const fwd = new Vector3(Math.sin(rider.yaw), 0, Math.cos(rider.yaw));
        const behind = rider.object.position.clone().addScaledVector(fwd, -10);
        const taxi: RoadUser = {
          position: behind,
          forward: fwd,
          half: 2.25,
          speed: 0,
          halfWidth: CAR_HALF.x,
        };
        s.peds.update(DT, s.focus, FAR_PLAYER, 0, NORTH);
        s.bikes.update(DT, s.focus, [taxi]);
        s.ai.update(DT, s.focus, FAR_PLAYER, NORTH, 0);
        passed = rider.object.position.z < person.object.position.z - 3;
      }
      expect(passed).toBe(true);
    } finally {
      s.world.free();
    }
  });
});

describe("at most one rider out of the target (the review's 4)", () => {
  it("a square with a car standing on a lane in view, target 1, 4 minutes: never more than 2 riders on the road", () => {
    const ring = [
      road(-200, -200, 200, -200, 9),
      road(200, -200, 200, 200, 9),
      road(200, 200, -200, 200, 9),
      road(-200, 200, -200, -200, 9),
    ];
    const { world, graph, ai } = trafficOn(ring);
    try {
      const seg = graph.segments[0];
      const focus = graph.sample(seg, 290).pos.clone();
      ai.isSeen = (p) => Math.hypot(p.x - focus.x, p.z - focus.z) < 55;
      const bikes = ownerOf(ai, graph, 5);
      bikes.target = 1;
      bikes.place(seg, 1, 280);
      adoptCar(ai, seg, 1, 300, 0);
      let most = 0;
      for (let i = 0; i < 60 * 240; i++) {
        bikes.update(DT, focus, []);
        ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
        most = Math.max(most, bikes.count());
      }
      expect(most).toBeLessThanOrEqual(2);
      expect(bikes.list().filter((r) => !r.counted).length).toBeLessThanOrEqual(1);
    } finally {
      world.free();
    }
  }, 60_000);
});

describe("a car turning right yields to a rider coming straight on (第37条, the review's 5)", () => {
  it("a 4.3 m crossroads, the rider 20–60 m from the junction, two seeds: never both standing 5 s, never touching", () => {
    let runs = 0;
    for (const seed of [1, 2, 5, 6])
      for (const riderFrom of [20, 28, 36, 44, 52, 60]) {
        const lines = [
          road(0, -300, 0, 0, 4.3),
          road(0, 0, 0, 300, 4.3),
          road(-300, 0, 0, 0, 4.3),
          road(0, 0, 300, 0, 4.3),
        ];
        const { world, graph, ai } = trafficOn(lines);
        try {
          const [south, north, , east] = graph.segments;
          const bikes = ownerOf(ai, graph, seed);
          bikes.place(north, -1, north.length - riderFrom);
          const rider = adoptedOf(ai, bikes.list()[0].object);
          const pilot: CarPilot = {
            next: (_g, last) => (last.seg === south ? { seg: east, dir: 1 } : null),
            cruise: () => 30 / 3.6,
            haltAhead: () => Infinity,
            shiftAt: () => 0,
          };
          const adopted = ai.adopt({
            kind: "patrol",
            seg: south,
            dir: 1,
            s: south.length - 40,
            speed: 30 / 3.6,
            pilot,
            loadSeed: 2,
            vehicle: {
              object: new Group(),
              kind: "patrol",
              length: 4.5,
              width: 1.84,
              height: 1.5,
              wheels: [],
              beacons: [[], []],
              lamps: new Map(),
            },
          })!;
          const car = (ai as unknown as Inside).cars.find((c) => c.object === adopted.object)!;
          let both = 0;
          let longest = 0;
          let least = Infinity;
          for (let i = 0; i < 60 * 45; i++) {
            bikes.update(DT, FOCUS, []);
            ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
            if (i < 3) continue;
            least = Math.min(least, boxGap(boxOf(car, 0.92), boxOf(rider, RIDER_HALF_WIDTH)));
            both = car.speed < 0.3 && rider.speed < 0.3 ? both + DT : 0;
            longest = Math.max(longest, both);
          }
          expect(longest, `seed ${seed} from ${riderFrom}`).toBeLessThan(5);
          expect(least, `seed ${seed} from ${riderFrom}`).toBeGreaterThan(0);
          expect(car.seg, `seed ${seed} from ${riderFrom}`).toBe(east);
          runs++;
        } finally {
          world.free();
        }
      }
    expect(runs).toBe(24);
  }, 120_000);
});

describe("a car coming from the rider's left at a junction without signals (第36条第1項第1号, #185)", () => {
  it("a T of 4.3 m streets, the rider going straight on along a one-way street 12–24 m from it at 12.5 km/h, a saloon from its left 25–40 m out at 26 km/h turning left into its way (高円寺南 seed 43, seg 1640 and 1639 into 1637: they stood overlapped −0.59 m for 30 s): the rider waits for it, never touching, neither standing 5 s together, and both go on", () => {
    let runs = 0;
    for (const seed of [1, 2])
      for (const riderFrom of [12, 16, 20, 24])
        for (const carFrom of [25, 31, 40]) {
          const lines = [road(0, -300, 0, 0, 4.3, 1), road(0, 0, 0, 300, 4.3, 1), road(-300, 0, 0, 0, 4.3)];
          const { world, graph, ai } = trafficOn(lines);
          try {
            const [south, north, west] = graph.segments;
            const bikes = ownerOf(ai, graph, seed);
            bikes.place(south, 1, south.length - riderFrom);
            const rider = adoptedOf(ai, bikes.list()[0].object);
            const inner = (
              bikes as unknown as {
                riders: Array<{ pilot: { graph: RoadGraph | null; answers: Map<string, PilotStep> } }>;
              }
            ).riders[0];
            inner.pilot.graph = graph;
            inner.pilot.answers.set(`${south.id}/1`, { seg: north, dir: 1 });
            const adopted = adoptCar(ai, west, 1, west.length - carFrom, 26);
            const car = (ai as unknown as Inside).cars.find((c) => c.object === adopted.object)!;
            const pilot: CarPilot = {
              next: (_g, last) => (last.seg === west ? { seg: north, dir: 1 } : null),
              cruise: () => 26 / 3.6,
              haltAhead: () => Infinity,
              shiftAt: () => 0,
            };
            (ai as unknown as { cars: Array<{ object: Object3D; pilot: CarPilot }> }).cars.find(
              (c) => c.object === adopted.object,
            )!.pilot = pilot;
            const label = `seed ${seed}, rider ${riderFrom} m, car ${carFrom} m`;
            let both = 0;
            let longest = 0;
            let least = Infinity;
            for (let i = 0; i < 60 * 30; i++) {
              bikes.update(DT, FOCUS, []);
              ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
              if (i < 3) continue;
              least = Math.min(least, boxGap(boxOf(car, 0.92), boxOf(rider, RIDER_HALF_WIDTH)));
              both = car.speed < 0.3 && rider.speed < 0.3 ? both + DT : 0;
              longest = Math.max(longest, both);
            }
            expect(least, label).toBeGreaterThan(0);
            expect(longest, label).toBeLessThan(5);
            expect(car.seg, label).toBe(north);
            expect(rider.seg, label).toBe(north);
            runs++;
          } finally {
            world.free();
          }
        }
    expect(runs).toBe(24);
  }, 120_000);
});

describe("a car meeting a rider at a junction without signals (第36条, #185)", () => {
  it("a crossroads of 4.3 m two-way streets, the rider going straight on 8–24 m from it at 12.5 km/h, a car from its right going straight on 20–45 m out at 30 km/h: the car waits for the rider, never touching, neither standing 5 s together, and both go on", () => {
    let runs = 0;
    for (const seed of [1, 2])
      for (const riderFrom of [8, 12, 16, 20, 24])
        for (const carFrom of [20, 25, 31, 38, 45]) {
          const lines = [
            road(0, -300, 0, 0, 4.3),
            road(0, 0, 0, 300, 4.3),
            road(-300, 0, 0, 0, 4.3),
            road(0, 0, 300, 0, 4.3),
          ];
          const { world, graph, ai } = trafficOn(lines);
          try {
            const [south, north, west, east] = graph.segments;
            const bikes = ownerOf(ai, graph, seed);
            bikes.place(west, 1, west.length - riderFrom);
            const rider = adoptedOf(ai, bikes.list()[0].object);
            const inner = (
              bikes as unknown as {
                riders: Array<{ pilot: { graph: RoadGraph | null; answers: Map<string, PilotStep> } }>;
              }
            ).riders[0];
            inner.pilot.graph = graph;
            inner.pilot.answers.set(`${west.id}/1`, { seg: east, dir: 1 });
            const adopted = adoptCar(ai, south, 1, south.length - carFrom, 30);
            const pilot: CarPilot = {
              next: (_g, last) => (last.seg === south ? { seg: north, dir: 1 } : null),
              cruise: () => 30 / 3.6,
              haltAhead: () => Infinity,
              shiftAt: () => 0,
            };
            const car = (
              ai as unknown as { cars: Array<Inside["cars"][number] & { pilot: CarPilot }> }
            ).cars.find((c) => c.object === adopted.object)!;
            car.pilot = pilot;
            const label = `seed ${seed}, rider ${riderFrom} m, car ${carFrom} m`;
            let both = 0;
            let longest = 0;
            let least = Infinity;
            for (let i = 0; i < 60 * 30; i++) {
              bikes.update(DT, FOCUS, []);
              ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
              if (i < 3) continue;
              least = Math.min(least, boxGap(boxOf(car, 0.92), boxOf(rider, RIDER_HALF_WIDTH)));
              both = car.speed < 0.3 && rider.speed < 0.3 ? both + DT : 0;
              longest = Math.max(longest, both);
            }
            expect(least, label).toBeGreaterThan(0.3);
            expect(longest, label).toBeLessThan(5);
            expect(car.seg, label).toBe(north);
            expect(rider.seg, label).toBe(east);
            runs++;
          } finally {
            world.free();
          }
        }
    expect(runs).toBe(50);
  }, 240_000);

  it("a 4.3 m street across a 9 m road (第36条第2項), the rider along the 9 m road from the car's right 8–20 m out at 12.5 km/h, the car 20–38 m short at 30 km/h going straight across: the car waits for it, never touching, and both go on", () => {
    let runs = 0;
    for (const riderFrom of [8, 12, 16, 20])
      for (const carFrom of [20, 25, 31, 38]) {
        const lines = [
          road(0, -300, 0, 0, 4.3),
          road(0, 0, 0, 300, 4.3),
          road(-300, 0, 0, 0, 9),
          road(0, 0, 300, 0, 9),
        ];
        const { world, graph, ai } = trafficOn(lines);
        try {
          const [south, north, west, east] = graph.segments;
          const bikes = ownerOf(ai, graph, 1);
          bikes.place(east, -1, east.length - riderFrom);
          const rider = adoptedOf(ai, bikes.list()[0].object);
          const inner = (
            bikes as unknown as {
              riders: Array<{ pilot: { graph: RoadGraph | null; answers: Map<string, PilotStep> } }>;
            }
          ).riders[0];
          inner.pilot.graph = graph;
          inner.pilot.answers.set(`${east.id}/-1`, { seg: west, dir: -1 });
          const adopted = adoptCar(ai, south, 1, south.length - carFrom, 30);
          const car = (
            ai as unknown as { cars: Array<Inside["cars"][number] & { pilot: CarPilot }> }
          ).cars.find((c) => c.object === adopted.object)!;
          car.pilot = {
            next: (_g, last) => (last.seg === south ? { seg: north, dir: 1 } : null),
            cruise: () => 30 / 3.6,
            haltAhead: () => Infinity,
            shiftAt: () => 0,
          };
          const label = `rider ${riderFrom} m, car ${carFrom} m`;
          let least = Infinity;
          for (let i = 0; i < 60 * 30; i++) {
            bikes.update(DT, FOCUS, []);
            ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
            if (i < 3) continue;
            least = Math.min(least, boxGap(boxOf(car, 0.92), boxOf(rider, RIDER_HALF_WIDTH)));
          }
          expect(least, label).toBeGreaterThan(0.3);
          expect(car.seg, label).toBe(north);
          expect(rider.seg, label).toBe(west);
          runs++;
        } finally {
          world.free();
        }
      }
    expect(runs).toBe(16);
  }, 120_000);

  it("a car turning left out of a 2.5 m street into a 9 m road (第36条第2項), the rider along the 9 m road from the car's right 8–20 m out at 12.5 km/h, the car 20–38 m short at 30 km/h (高円寺南 seed 37: −1.47 m): the car waits for it, never touching, and both go on", () => {
    let runs = 0;
    for (const riderFrom of [8, 12, 16, 20])
      for (const carFrom of [20, 25, 31, 38]) {
        const lines = [road(0, -300, 0, 0, 2.5), road(-300, 0, 0, 0, 9), road(0, 0, 300, 0, 9)];
        const { world, graph, ai } = trafficOn(lines);
        try {
          const [south, west, east] = graph.segments;
          const bikes = ownerOf(ai, graph, 1);
          bikes.place(east, -1, east.length - riderFrom);
          const rider = adoptedOf(ai, bikes.list()[0].object);
          const inner = (
            bikes as unknown as {
              riders: Array<{ pilot: { graph: RoadGraph | null; answers: Map<string, PilotStep> } }>;
            }
          ).riders[0];
          inner.pilot.graph = graph;
          inner.pilot.answers.set(`${east.id}/-1`, { seg: west, dir: -1 });
          const adopted = adoptCar(ai, south, 1, south.length - carFrom, 30);
          const car = (
            ai as unknown as { cars: Array<Inside["cars"][number] & { pilot: CarPilot }> }
          ).cars.find((c) => c.object === adopted.object)!;
          car.pilot = {
            next: (_g, last) => (last.seg === south ? { seg: west, dir: -1 } : null),
            cruise: () => 30 / 3.6,
            haltAhead: () => Infinity,
            shiftAt: () => 0,
          };
          const label = `rider ${riderFrom} m, car ${carFrom} m`;
          let least = Infinity;
          for (let i = 0; i < 60 * 30; i++) {
            bikes.update(DT, FOCUS, []);
            ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
            if (i < 3) continue;
            least = Math.min(least, boxGap(boxOf(car, 0.92), boxOf(rider, RIDER_HALF_WIDTH)));
          }
          expect(least, label).toBeGreaterThan(0.3);
          expect(car.seg, label).toBe(west);
          expect(rider.seg, label).toBe(west);
          runs++;
        } finally {
          world.free();
        }
      }
    expect(runs).toBe(16);
  }, 120_000);
});

describe("someone waiting at the far kerb for a walk light (round 7)", () => {
  it("a 4.3 m and a 9 m street, their walk light red for good, facing across from the far kerb: they are standing, not walking across; the rider rides by without standing, never touching", () => {
    for (const width of [4.3, 9]) {
      const { world, graph, ai } = trafficOn(street(width));
      try {
        const net = new SidewalkNetwork(
          graph,
          [],
          () => false,
          () => false,
        );
        const peds = new Pedestrians(
          new Scene(),
          world,
          () => 0,
          () => true,
        );
        peds.crowd = 0;
        peds.trimsToCrowd = false;
        peds.setNetwork(net);
        const bikes = ownerOf(ai, graph, 3, () => walkersOf(peds.list));
        peds.roadwayRiders = () => riderBoxesOf(bikes.list());
        bikes.place(graph.segments[0], 1, 600 - 300);
        const rider = adoptedOf(ai, bikes.list()[0].object);
        const inside = peds as unknown as {
          nextId: number;
          spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
        };
        // On the east (far) side 60 m ahead, at the kerb of a crossing to the west side.
        const Y = -240;
        const walk = net.attach(at(1.5, Y), inside.nextId)!;
        const seg = walk.seg;
        const half = seg.line.width / 2 + 0.4;
        const near = walk.side as 1 | -1;
        const far = -near as 1 | -1;
        const a = net.point(seg, walk.s, near, half);
        const b = net.point(seg, walk.s, far, half);
        const next = { seg, dir: walk.dir, side: far, s: walk.s, lateral: walk.lateral };
        walk.leg = {
          points: [a.clone(), b, net.point(seg, walk.s, far, walk.lateral)],
          i: 0,
          crossTo: 1,
          crossSeg: seg,
          diagonal: false,
          next,
          pressAt: -1,
        } as unknown as Walk["leg"];
        const person = inside.spawn(a.clone(), Math.atan2(b.x - a.x, b.z - a.z), false, walk);
        person.walk = walk;
        person.speed = 4.7 / 3.6;
        let least = Infinity;
        let stood = 0;
        const focus = at(0, -200);
        for (let i = 0; i < 60 * 40; i++) {
          peds.update(DT, focus, FAR_PLAYER, 0, NORTH);
          bikes.update(DT, focus, []);
          ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
          least = Math.min(least, bodyGap(rider, person.object.position));
          if (rider.speed < 0.3) stood += DT;
        }
        const label = `${width} m`;
        expect(person.isWaitingForLight, label).toBe(true);
        expect(least, label).toBeGreaterThan(0);
        expect(stood, label).toBeLessThan(1);
        expect(rider.object.position.z, label).toBeLessThan(at(0, Y - 20).z);
      } finally {
        world.free();
      }
    }
  });
});

describe("someone held at a kerb by their own walk (round 8: at 高円寺南 seg 1556 a rider stood 63 s and for good short of someone held 19 m off at the kerb of a 2.5 m street)", () => {
  it("a 2.5 m dead-end street reaching into a 9 m and a 25 m road from the far side: they walk to the kerb and stand there for good, still walking by their state and pace and facing across; the rider rides by without standing, never touching", () => {
    for (const width of [9, 25]) {
      const half = width / 2;
      const Y = -240;
      const { world, graph, ai } = trafficOn([...street(width), road(half + 30, Y, half - 2.5, Y, 2.5)]);
      try {
        const net = new SidewalkNetwork(
          graph,
          [],
          () => null,
          () => false,
        );
        // Walkers end their line before such a kerb and turn back at one now (sidewalkSlantedEnd, 2026-12):
        // held there as they were before, for the rider still has to get by whoever stands so.
        const asBefore = net as unknown as {
          endInsetAt(node: number, seg: Segment): number;
          lineEnd(node: number, seg: Segment): number;
          attachBack(pos: Vector3, id: number, heading: number): Walk | null;
        };
        asBefore.lineEnd = (node, seg) => Math.min(seg.length / 2, asBefore.endInsetAt(node, seg));
        const peds = new Pedestrians(
          new Scene(),
          world,
          () => 0,
          () => true,
        );
        peds.crowd = 0;
        peds.trimsToCrowd = false;
        peds.setNetwork(net);
        const bikes = ownerOf(ai, graph, 3, () => walkersOf(peds.list));
        peds.roadwayRiders = () => riderBoxesOf(bikes.list());
        bikes.place(graph.segments[0], 1, 600 - 300);
        const rider = adoptedOf(ai, bikes.list()[0].object);
        const inside = peds as unknown as {
          nextId: number;
          spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
        };
        // On the side of the short street whose walk (facing the traffic on a street under 5.5 m)
        // goes west, toward the road, 6 m short of the road's edge.
        const kerbward = [0.75, -0.75]
          .map((dy) => net.attach(at(half + 6, Y + dy), inside.nextId)!)
          .find((w) => {
            const step = net.point(w.seg, w.s + w.dir, w.side, w.lateral);
            return step.x < net.point(w.seg, w.s, w.side, w.lateral).x;
          })!;
        const from = net.point(kerbward.seg, kerbward.s, kerbward.side, kerbward.lateral);
        const person = inside.spawn(from.clone(), -Math.PI / 2, false, kerbward);
        person.walk = kerbward;
        person.speed = 4.7 / 3.6;
        // Not turned round, their walk picked anew from where they stand (Pedestrians.step turns them).
        asBefore.attachBack = () => {
          person.heading -= Math.PI;
          return null;
        };
        let least = Infinity;
        let stood = 0;
        let heldFrom: Vector3 | null = null;
        let heldMoved = 0;
        const focus = at(0, -200);
        for (let i = 0; i < 60 * 40; i++) {
          peds.update(DT, focus, FAR_PLAYER, 0, NORTH);
          bikes.update(DT, focus, []);
          ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
          least = Math.min(least, bodyGap(rider, person.object.position));
          if (rider.speed < 0.3) stood += DT;
          // From 10 s on they are at the kerb: how far they move after that.
          if (i === 60 * 10) heldFrom = person.object.position.clone();
          if (heldFrom) heldMoved = Math.max(heldMoved, heldFrom.distanceTo(person.object.position));
        }
        const label = `${width} m`;
        const p = person.object.position;
        // Held at the kerb: walking by their state and pace, standing still, the carriageway a step on.
        expect(person.state, label).toBe("walk");
        expect(person.speed, label).toBeGreaterThan(1);
        expect(heldMoved, label).toBeLessThan(0.05);
        expect(net.isRoadway(p.x, p.z), label).toBe(false);
        expect(net.isRoadway(p.x - 0.3, p.z), label).toBe(true);
        expect(Math.sin(person.heading), label).toBeLessThan(-0.7);
        expect(least, label).toBeGreaterThan(0);
        expect(stood, label).toBeLessThan(1);
        expect(rider.object.position.z, label).toBeLessThan(at(0, Y - 20).z);
      } finally {
        world.free();
      }
    }
  });
});

describe("someone stepping out across a crossing as a rider comes (the review's 6)", () => {
  it("does not step out in front of a rider near enough to meet them, unsignalled or on a walk light (a rider turning left goes on its own 青); a 4.3 m street, 13.5–21 km/h, from either side, 2–12 m: never touching", () => {
    let runs = 0;
    for (const light of [null, true] as const)
      for (const kmh of [13.5, 17.7, 21])
        for (const from of ["east", "west"] as const)
          for (const D of [2, 3, 6, 7, 8, 12]) {
            const { world, graph, ai } = trafficOn(street(4.3));
            const name = `${light === null ? "unsignalled" : "walk light"} ${kmh} km/h from ${from} D ${D}`;
            try {
              const net = new SidewalkNetwork(
                graph,
                [],
                () => light,
                () => false,
              );
              const peds = new Pedestrians(
                new Scene(),
                world,
                () => 0,
                () => true,
              );
              peds.crowd = 0;
              peds.trimsToCrowd = false;
              peds.setNetwork(net);
              const bikes = ownerOf(ai, graph, 3, () => walkersOf(peds.list));
              peds.roadwayRiders = () => riderBoxesOf(bikes.list());
              bikes.place(graph.segments[0], 1, 600 - 300);
              const rider = adoptedOf(ai, bikes.list()[0].object);
              (rider as unknown as { pilot: { cruiseMps: number } }).pilot.cruiseMps = kmh / 3.6;
              const inside = peds as unknown as {
                nextId: number;
                spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
              };
              const Y = -240;
              let person: Pedestrian | null = null;
              let least = Infinity;
              const focus = at(0, -200);
              for (let i = 0; i < 60 * 40; i++) {
                const frontZ = rider.object.position.z - rider.half;
                if (person === null && frontZ - at(0, Y).z <= D) {
                  const walk = net.attach(at(from === "east" ? 1.5 : -1.5, Y), inside.nextId)!;
                  const seg = walk.seg;
                  const half = seg.line.width / 2 + 0.4;
                  const far = (walk.side === 1 ? -1 : 1) as 1 | -1;
                  const a = net.point(seg, walk.s, walk.side, half);
                  const b = net.point(seg, walk.s, far, half);
                  const next = { seg, dir: walk.dir, side: far, s: walk.s, lateral: walk.lateral };
                  walk.leg = {
                    points: [a, b, net.point(seg, walk.s, far, walk.lateral)],
                    i: 0,
                    crossTo: 1,
                    crossSeg: seg,
                    diagonal: false,
                    next,
                    pressAt: -1,
                  } as unknown as Walk["leg"];
                  person = inside.spawn(a.clone(), Math.atan2(b.x - a.x, b.z - a.z), false, walk);
                  person.walk = walk;
                  person.speed = 4.7 / 3.6;
                }
                peds.update(DT, focus, FAR_PLAYER, 0, NORTH);
                bikes.update(DT, focus, []);
                ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
                if (person) least = Math.min(least, bodyGap(rider, person.object.position));
              }
              expect(least, name).toBeGreaterThan(0);
              expect(rider.object.position.z, name).toBeLessThan(at(0, Y - 5).z);
              runs++;
            } finally {
              world.free();
            }
          }
    expect(runs).toBe(72);
  }, 120_000);
});

describe("someone on a crossing leg held by a rider's body (the review's 7)", () => {
  it("gives the leg up after 8 s and goes back the way they came, and is not held by a box they already touch", () => {
    const { world, graph } = trafficOn(street(4.3));
    try {
      const net = new SidewalkNetwork(
        graph,
        [],
        () => true,
        () => false,
      );
      const peds = new Pedestrians(
        new Scene(),
        world,
        () => 0,
        () => true,
      );
      peds.crowd = 0;
      peds.trimsToCrowd = false;
      peds.setNetwork(net);
      const inside = peds as unknown as {
        nextId: number;
        spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
      };
      const walk = net.attach(at(-1.5, -240), inside.nextId)!;
      const seg = walk.seg;
      // A leg along the riders' line toward a rider standing 3 m on (a corner leg into the street).
      const a = net.point(seg, walk.s, walk.side, walk.lateral);
      const b = net.point(seg, walk.s + 20, walk.side, walk.lateral);
      const next = { seg, dir: walk.dir, side: walk.side, s: walk.s + 20, lateral: walk.lateral };
      walk.leg = {
        points: [b, b],
        i: 0,
        crossTo: -1,
        crossSeg: null,
        diagonal: false,
        next,
        pressAt: -1,
      } as unknown as Walk["leg"];
      const person = inside.spawn(a.clone(), Math.atan2(b.x - a.x, b.z - a.z), false, walk);
      person.walk = walk;
      const toward = b.clone().sub(a).normalize();
      const box = a.clone().addScaledVector(toward, 3 + 0.925);
      peds.roadwayRiders = () => [
        { x: box.x, z: box.z, yaw: Math.atan2(toward.x, toward.z), half: 0.925, halfWidth: 0.3, speed: 0 },
      ];
      let held = 0;
      let longest = 0;
      for (let i = 0; i < 60 * 12; i++) {
        peds.update(DT, at(0, -200), FAR_PLAYER, 0, NORTH);
        const isHeld = (person.riderWaitS ?? 0) > 0;
        if (isHeld) held += DT;
        longest = Math.max(longest, person.riderWaitS ?? 0);
      }
      expect(held).toBeGreaterThan(1);
      // Never held longer than RIDER_WAIT_TURN_S on end, and off the leg.
      expect(longest).toBeLessThan(8 + 0.1);
      expect(person.walk?.leg ?? null).toBeNull();
    } finally {
      world.free();
    }
  });
});

describe("someone beside a standing rider", () => {
  it("walking on along its side 0.1–0.2 m off its box (their way not nearing it): walks on, never held", () => {
    for (const offM of [0.1, 0.2]) {
      const { world, graph } = trafficOn(street(4.3));
      try {
        const net = new SidewalkNetwork(
          graph,
          [],
          () => true,
          () => false,
        );
        const peds = new Pedestrians(
          new Scene(),
          world,
          () => 0,
          () => true,
        );
        peds.crowd = 0;
        peds.trimsToCrowd = false;
        peds.setNetwork(net);
        const inside = peds as unknown as {
          nextId: number;
          spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
        };
        const walk = net.attach(at(-1.5, -240), inside.nextId)!;
        const isDrawnNorth = walk.seg.pts.at(-1)!.z < walk.seg.pts[0].z;
        walk.dir = isDrawnNorth ? 1 : -1;
        const pos = net.point(walk.seg, walk.s, walk.side, walk.lateral);
        const person = inside.spawn(pos.clone(), Math.PI, false, walk);
        person.walk = walk;
        person.speed = 1.3;
        // A rider standing on their right, its box's side `offM` from their body, its centre 0.4 m on
        // (north is −z): walking north they keep beside it and then pass its front.
        peds.roadwayRiders = () => [
          {
            x: pos.x + 0.28 + offM + 0.3,
            z: pos.z - 0.4,
            yaw: Math.PI,
            half: 0.925,
            halfWidth: 0.3,
            speed: 0,
          },
        ];
        let held = 0;
        for (let i = 0; i < 60 * 5; i++) {
          peds.update(DT, at(0, -200), FAR_PLAYER, 0, NORTH);
          if ((person.riderWaitS ?? 0) > 0) held += DT;
        }
        expect(held, `${offM} m`).toBe(0);
        expect(pos.z - person.object.position.z, `${offM} m`).toBeGreaterThan(5);
      } finally {
        world.free();
      }
    }
  });
});

describe("someone setting off across from the far kerb while a rider is still farther than the step-out reach", () => {
  it("the rider waits for them to get across its way (第38条), not riding by in front of them; a 4.3 m street, 17.7 and 21 km/h, 14–18 m: never touching", () => {
    for (const kmh of [17.7, 21])
      for (const D of [14, 18]) {
        const { world, graph, ai } = trafficOn(street(4.3));
        try {
          const net = new SidewalkNetwork(
            graph,
            [],
            () => null,
            () => false,
          );
          const peds = new Pedestrians(
            new Scene(),
            world,
            () => 0,
            () => true,
          );
          peds.crowd = 0;
          peds.trimsToCrowd = false;
          peds.setNetwork(net);
          const bikes = ownerOf(ai, graph, 3, () => walkersOf(peds.list));
          peds.roadwayRiders = () => riderBoxesOf(bikes.list());
          bikes.place(graph.segments[0], 1, 600 - 300);
          const rider = adoptedOf(ai, bikes.list()[0].object);
          (rider as unknown as { pilot: { cruiseMps: number } }).pilot.cruiseMps = kmh / 3.6;
          const inside = peds as unknown as {
            nextId: number;
            spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
          };
          const Y = -240;
          const name = `${kmh} km/h D ${D}`;
          let person: Pedestrian | null = null;
          let least = Infinity;
          let wasAcross: boolean | null = null;
          const focus = at(0, -200);
          for (let i = 0; i < 60 * 40; i++) {
            const frontZ = rider.object.position.z - rider.half;
            if (person === null && frontZ - at(0, Y).z <= D) {
              const walk = net.attach(at(1.5, Y), inside.nextId)!;
              const seg = walk.seg;
              const half = seg.line.width / 2 + 0.4;
              const far = (walk.side === 1 ? -1 : 1) as 1 | -1;
              const a = net.point(seg, walk.s, walk.side, half);
              const b = net.point(seg, walk.s, far, half);
              const next = { seg, dir: walk.dir, side: far, s: walk.s, lateral: walk.lateral };
              walk.leg = {
                points: [a, b, net.point(seg, walk.s, far, walk.lateral)],
                i: 0,
                crossTo: 1,
                crossSeg: seg,
                diagonal: false,
                next,
                pressAt: -1,
              } as unknown as Walk["leg"];
              person = inside.spawn(a.clone(), Math.atan2(b.x - a.x, b.z - a.z), false, walk);
              person.walk = walk;
              person.speed = 4.7 / 3.6;
            }
            peds.update(DT, focus, FAR_PLAYER, 0, NORTH);
            bikes.update(DT, focus, []);
            ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
            if (!person) continue;
            least = Math.min(least, bodyGap(rider, person.object.position));
            // As its front comes level with the crossing: is the person already past its body (west)?
            const isLevel = wasAcross === null && rider.object.position.z - rider.half <= at(0, Y).z;
            if (isLevel) wasAcross = person.object.position.x < rider.object.position.x - 0.3;
          }
          expect(person, name).not.toBeNull();
          expect(wasAcross, name).toBe(true);
          expect(least, name).toBeGreaterThan(0);
        } finally {
          world.free();
        }
      }
  }, 60_000);
});

describe("someone standing on the rider's line (the review's 8; PROBE5)", () => {
  it("stepping onto it 4–10 m ahead, standing there for good: the rider gets by within 15 s, never standing 5 s (too near to ride its body out, it walks the bike across), never touching", () => {
    for (const ahead of [4, 6, 8, 10]) {
      const s = narrowScene();
      try {
        s.bikes.place(s.seg, 1, 600 - 300);
        const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
        let person: Pedestrian | null = null;
        let least = Infinity;
        let steppedAt = -1;
        let passedAt = -1;
        let stood = 0;
        let longestStood = 0;
        for (let i = 0; i < 60 * 70 && passedAt < 0; i++) {
          const frontZ = rider.object.position.z - rider.half;
          if (person === null && frontZ - at(0, -240).z <= ahead) {
            person = s.walker(-240, -1);
            person.state = "talk";
            steppedAt = i / 60;
          }
          s.step();
          stood = rider.speed < 0.3 ? stood + DT : 0;
          longestStood = Math.max(longestStood, stood);
          if (person) {
            least = Math.min(least, bodyGap(rider, person.object.position));
            if (rider.object.position.z < person.object.position.z - 3) passedAt = i / 60;
          }
        }
        expect(passedAt, `${ahead} m`).toBeGreaterThan(0);
        expect(passedAt - steppedAt, `${ahead} m`).toBeLessThan(15);
        expect(longestStood, `${ahead} m`).toBeLessThan(5);
        expect(least, `${ahead} m`).toBeGreaterThan(0.1);
      } finally {
        s.world.free();
      }
    }
  }, 60_000);
});

describe("people and riders appearing by each other (the Ginza seg 959 contact)", () => {
  it("a crowd filling round riders on a 4.3 m street as the focus jumps away and back (the headless chase): no one appears in a rider's way inside its stopping room, and no one on foot is touched", () => {
    for (const seed of [1, 2, 4]) {
      const s = narrowScene({ seed });
      try {
        s.peds.crowd = 40;
        for (const y of [-120, -60, 0, 60]) s.bikes.place(s.seg, 1, 600 + y);
        s.bikes.target = 4;
        let leadZ = 0;
        let least = Infinity;
        let byRiders = 0;
        const seen = new Set<number>();
        for (let i = 0; i < 60 * 20; i++) {
          const lead = s.bikes.list()[0];
          if (lead) leadZ = lead.z;
          // 3 s 320 m ahead of the riders (everyone near them goes), 3 s 80 m behind them (a new crowd
          // fills round them): the focus as the headless chase moves the player's car (north is −z).
          const isAway = Math.floor(i / 180) % 2 === 1;
          const focus = isAway ? new Vector3(0, 0, leadZ - 320) : new Vector3(-1.65, 0, leadZ + 80);
          s.peds.update(DT, focus, FAR_PLAYER, 0, NORTH);
          s.bikes.update(DT, focus, []);
          s.ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
          for (const p of s.peds.list) {
            if (seen.has(p.profile.id)) continue;
            seen.add(p.profile.id);
            const at = p.object.position;
            const isByARider = s.bikes.list().some((v) => Math.hypot(at.x - v.x, at.z - v.z) < 30);
            if (isByARider) byRiders++;
          }
          least = Math.min(least, leastBodyGap(s.ai, s.bikes, s.peds));
        }
        // The crowd did fill round the riders (within 30 m of one).
        expect(byRiders, `seed ${seed}`).toBeGreaterThan(5);
        expect(least, `seed ${seed}`).toBeGreaterThan(0);
      } finally {
        s.world.free();
      }
    }
  }, 60_000);

  it("riders appearing on a loop of 4.3 m streets, people standing on the riders' line of one of them every 10 m: no rider appears on someone or with them in its way inside its stopping room, and no one is touched", () => {
    for (const seed of [1, 3, 4]) {
      const loop = [
        road(0, -300, 0, 300, 4.3),
        road(0, 300, 120, 300, 4.3),
        road(120, 300, 120, -300, 4.3),
        road(120, -300, 0, -300, 4.3),
      ];
      const s = narrowScene({ seed, lines: loop });
      try {
        // Out of view everywhere: riders appear anywhere 60–350 m from the focus.
        s.ai.isSeen = () => false;
        for (let y = -280; y <= 280; y += 10) s.walker(y, 1).state = "talk";
        s.bikes.target = 4;
        const riders = new Set<number>();
        let least = Infinity;
        for (let i = 0; i < 60 * 25; i++) {
          s.step(DT, s.focus);
          for (const v of s.bikes.list()) riders.add(v.id);
          least = Math.min(least, leastBodyGap(s.ai, s.bikes, s.peds));
        }
        expect(riders.size, `seed ${seed}`).toBeGreaterThan(2);
        expect(least, `seed ${seed}`).toBeGreaterThan(0);
      } finally {
        s.world.free();
      }
    }
  }, 60_000);
});

describe("a car standing at the dead end of a stub beside the rider's road (Ginza seg 947 by 1557)", () => {
  it("a one-way stub of 12.4 m leaving the rider's node 2° off its 4.3 m road, a saloon standing at its end: the rider rides by, never standing, never touching it", () => {
    const { world, graph, ai } = trafficOn([
      road(0, -300, 0, 0, 4.3, 1),
      road(0, 0, 0, 300, 4.3, 1),
      road(0, 0, 0.4, 12.4, 4.3, 1),
    ]);
    try {
      const main = graph.segments.reduce((b, s) =>
        graph.nearestOn(s, at(0, -150)).dist < graph.nearestOn(b, at(0, -150)).dist ? s : b,
      );
      const stub = graph.segments.reduce((b, s) => (s.length < b.length ? s : b));
      const bikes = ownerOf(ai, graph, 4);
      bikes.place(main, 1, 230);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      const saloon = adoptCar(ai, stub, 1, 9, 0);
      // The saloon stands for good at the stub's dead end, 1.9 m right of the rider's line.
      let stood = 0;
      let least = Infinity;
      for (let i = 0; i < 60 * 40; i++) {
        bikes.update(DT, FOCUS, []);
        ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
        if (rider.speed < 0.3) stood += DT;
        least = Math.min(least, boxGap(boxOf(rider, RIDER_HALF_WIDTH), boxOf(saloon, 0.92)));
      }
      expect(stood).toBeLessThan(1);
      expect(least).toBeGreaterThan(0.2);
      expect(rider.object.position.distanceTo(at(0, 300))).toBeLessThan(240);
    } finally {
      world.free();
    }
  });
});

// ------------------------------------------------------------------ turning into and out of a 4.3 m street

/** A crossroads of a 9 m road east–west and a 4.3 m street north–south, at the focus. */
const crossroads = (ewWidth = 9, nsWidth = 4.3) => [
  road(-300, 0, 0, 0, ewWidth),
  road(0, 0, 300, 0, ewWidth),
  road(0, 0, 0, 300, nsWidth),
  road(0, 0, 0, -300, nsWidth),
];

/** The crossroads with its north–south street in pieces of `piece` m for its first two (60 m in all). */
const crossroadsInPieces = (piece: number) => {
  const ns = (sign: number) => [
    road(0, 0, 0, sign * piece, 4.3),
    road(0, sign * piece, 0, sign * 2 * piece, 4.3),
    road(0, sign * 2 * piece, 0, sign * 300, 4.3),
  ];
  return [road(-300, 0, 0, 0, 9), road(0, 0, 300, 0, 9), ...ns(1), ...ns(-1)];
};

/**
 * A car (a saloon or an 8 t truck) on the 9 m road east of the junction, `carFrom` m short of it at
 * 30 km/h, turning into the street north (a right turn) or south (a left turn), and a rider coming down
 * that street toward the junction `riderFrom` m from it: from the start, or put there as the car's arc
 * begins (`atArc`, s after). `stands`: the rider is held standing. 25 s (40 s standing). Returns the
 * least gap between the bodies, the longest either stood, and whether the car got into the street.
 */
function turnIn(o: {
  into: "north" | "south";
  carFrom: number;
  riderFrom: number;
  kind?: "patrol" | "truck8t";
  lines?: RoadLine[];
  atArc?: number;
  stands?: boolean;
  /** Counts the frames the car's turnInWait made it wait (a stop line short of its arc). */
  waited?: { frames: number };
  /** A bus flagged as at its stop (CarPilot.standingRider) coming down the street at 5 m/s, no rider. */
  bus?: boolean;
}) {
  const { world, graph, ai } = trafficOn(o.lines ?? crossroads());
  try {
    const waited = o.waited;
    if (waited) {
      const inside = ai as unknown as { turnInWait: (g: RoadGraph, c: { kerbRider: unknown }) => number };
      const turnInWait = inside.turnInWait.bind(ai);
      inside.turnInWait = (g, c) => {
        const stop = turnInWait(g, c);
        if (Number.isFinite(stop) && c.kerbRider === null) waited.frames++;
        return stop;
      };
    }
    const east = graph.segments[1];
    // The street's pieces from the junction out, north or south.
    const street = graph.segments
      .slice(2)
      .filter((seg) => (o.into === "north" ? seg.pts.at(-1)!.z < 0 : seg.pts.at(-1)!.z > 0))
      .toSorted((a, b) => Math.abs(a.pts[0].z) - Math.abs(b.pts[0].z));
    const bikes = ownerOf(ai, graph, 3);
    let rider: AdoptedCar | null = null;
    const putRider = () => {
      let left = o.riderFrom;
      let k = 0;
      while (k < street.length - 1 && left > street[k].length) left -= street[k++].length;
      if (o.bus) {
        const bus = adoptCar(ai, street[k], -1, street[k].length - left, 18, 2.49, "bus");
        const inner = (ai as unknown as { cars: Array<{ object: Object3D; pilot: CarPilot }> }).cars.find(
          (c) => c.object === bus.object,
        )!;
        inner.pilot = { ...inner.pilot, standingRider: () => ({ halfWidth: 1.245 }) };
        rider = bus as unknown as AdoptedCar;
        return;
      }
      bikes.place(street[k], -1, street[k].length - left);
      rider = adoptedOf(ai, bikes.list()[0].object);
      if (o.stands)
        (bikes as unknown as { riders: Array<{ pilot: { cruise: () => number } }> }).riders[0].pilot.cruise =
          () => 0;
    };
    if (o.atArc === undefined) putRider();
    const kind = o.kind ?? "patrol";
    const [length, width] = kind === "truck8t" ? [8.81, 2.49] : [4.5, 1.84];
    const pilot: CarPilot = {
      next: (_g, last) => {
        if (last.seg === east) return { seg: street[0], dir: 1 };
        const i = street.indexOf(last.seg);
        return i >= 0 && i + 1 < street.length ? { seg: street[i + 1], dir: 1 } : null;
      },
      cruise: () => 30 / 3.6,
      haltAhead: () => Infinity,
      shiftAt: () => 0,
    };
    const adopted = ai.adopt({
      kind,
      seg: east,
      dir: -1,
      s: east.length - o.carFrom,
      speed: 30 / 3.6,
      pilot,
      loadSeed: 2,
      vehicle: {
        object: new Group(),
        kind,
        length,
        width,
        height: 1.5,
        wheels: [],
        beacons: [[], []],
        lamps: new Map(),
      },
    })!;
    const car = (
      ai as unknown as {
        cars: Array<Inside["cars"][number] & { turn: { path: { arcStart: number } | null } | null }>;
      }
    ).cars.find((c) => c.object === adopted.object)!;
    let arcAt: number | null = null;
    let least = Infinity;
    let carStood = 0;
    let riderStood = 0;
    let carLongest = 0;
    let riderLongest = 0;
    const frames = 60 * (o.stands ? 40 : 25);
    for (let i = 0; i < frames; i++) {
      const arc = car.turn?.path;
      const isAtArc =
        arc !== undefined && arc !== null && car.seg === east && car.seg.length - car.s + arc.arcStart <= 0.5;
      if (arcAt === null && isAtArc) arcAt = i * DT;
      const isTimeToPut =
        rider === null && arcAt !== null && o.atArc !== undefined && i * DT >= arcAt + o.atArc;
      if (isTimeToPut) putRider();
      bikes.update(DT, FOCUS, []);
      ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
      const r = rider as AdoptedCar | null;
      if (i < 3 || r === null) continue;
      least = Math.min(least, boxGap(boxOf(car, width / 2), boxOf(r, RIDER_HALF_WIDTH)));
      carStood = car.speed < 0.3 ? carStood + DT : 0;
      riderStood = r.speed < 0.3 ? riderStood + DT : 0;
      carLongest = Math.max(carLongest, carStood);
      riderLongest = Math.max(riderLongest, riderStood);
    }
    return { least, carLongest, riderLongest, carIn: street.includes(car.seg), isPut: rider !== null };
  } finally {
    world.free();
  }
}

describe("a saloon turning into a 4.3 m street as a rider comes out of it (the 高円寺南 overlap)", () => {
  it("left and right turns, the saloon 30 or 45 m short of the junction, the rider 6–60 m up the street: never overlapping, neither standing 10 s, and the saloon gets into the street", () => {
    let runs = 0;
    for (const into of ["north", "south"] as const)
      for (const carFrom of [30, 45])
        for (let riderFrom = 6; riderFrom <= 60; riderFrom += 3) {
          const run = turnIn({ into, carFrom, riderFrom });
          const label = `into ${into}, saloon ${carFrom} m, rider ${riderFrom} m`;
          expect(run.least, label).toBeGreaterThan(0);
          expect(Math.max(run.carLongest, run.riderLongest), label).toBeLessThan(10);
          expect(run.carIn, label).toBe(true);
          runs++;
        }
    expect(runs).toBe(76);
  }, 120_000);

  it("the same with the street in pieces of 20 m (a rider coming from the piece beyond the one it turns into): never overlapping, neither standing 10 s, and the saloon gets into the street", () => {
    for (const into of ["north", "south"] as const)
      for (const carFrom of [30, 45])
        for (let riderFrom = 6; riderFrom <= 60; riderFrom += 3) {
          const run = turnIn({ into, carFrom, riderFrom, lines: crossroadsInPieces(20) });
          const label = `into ${into}, saloon ${carFrom} m, rider ${riderFrom} m`;
          expect(run.least, label).toBeGreaterThan(0);
          expect(Math.max(run.carLongest, run.riderLongest), label).toBeLessThan(10);
          expect(run.carIn, label).toBe(true);
        }
  }, 120_000);

  it("the saloon already on its arc (a left turn) as a rider comes down the street 20–22 m from the junction: never overlapping, neither standing 10 s", () => {
    for (const atArc of [0, 0.4, 0.8, 1.2])
      for (const riderFrom of [20, 22]) {
        const run = turnIn({ into: "south", carFrom: 30, riderFrom, atArc });
        const label = `${atArc} s into the arc, rider ${riderFrom} m`;
        expect(run.isPut, label).toBe(true);
        expect(run.least, label).toBeGreaterThan(0);
        expect(Math.max(run.carLongest, run.riderLongest), label).toBeLessThan(10);
        expect(run.carIn, label).toBe(true);
      }
  }, 60_000);

  it("turning into a 9 m road as a rider comes out of it on the far side: the saloon does not wait (never standing 1 s), never overlapping", () => {
    for (const into of ["north", "south"] as const)
      for (const carFrom of [30, 45])
        for (let riderFrom = 6; riderFrom <= 60; riderFrom += 3) {
          const run = turnIn({ into, carFrom, riderFrom, lines: crossroads(9, 9) });
          const label = `into ${into}, saloon ${carFrom} m, rider ${riderFrom} m`;
          expect(run.carLongest, label).toBeLessThan(1);
          expect(run.least, label).toBeGreaterThan(0);
        }
  }, 120_000);

  it("a rider standing 7–11 m up the street as the saloon turns right into it: the saloon gets in, never standing 10 s, never touching it", () => {
    for (const riderFrom of [7, 9, 11]) {
      const run = turnIn({ into: "north", carFrom: 40, riderFrom, stands: true });
      expect(run.carIn, `${riderFrom} m`).toBe(true);
      expect(run.carLongest, `${riderFrom} m`).toBeLessThan(10);
      expect(run.least, `${riderFrom} m`).toBeGreaterThan(0);
    }
  }, 60_000);

  it("an 8 t truck turning right into a 4.3 m street in pieces of 20 m (no turn's path fits) as a rider comes out: never overlapping, neither standing 10 s", () => {
    for (const carFrom of [30, 45])
      for (let riderFrom = 6; riderFrom <= 60; riderFrom += 3) {
        const run = turnIn({
          into: "north",
          carFrom,
          riderFrom,
          kind: "truck8t",
          lines: crossroadsInPieces(20),
        });
        const label = `truck ${carFrom} m, rider ${riderFrom} m`;
        expect(run.least, label).toBeGreaterThan(0);
        expect(Math.max(run.carLongest, run.riderLongest), label).toBeLessThan(10);
        expect(run.carIn, label).toBe(true);
      }
  }, 120_000);
});

// ------------------------------------------------------------------ going straight on past a rider coming the other way

/**
 * A saloon going straight on at 30 km/h along a two-way road of `width` m in pieces of 40 m, north
 * from `carFrom` m south of the focus (140 m; `kinkDeg`: the pieces from the focus on bend that many
 * degrees east),
 * and a rider coming the other way set off `riderFrom` m ahead of it along the road (null: none).
 * 20 s. Returns the saloon's lowest speed (km/h, from 0.5 s on) and the least gap between the bodies.
 */
function straightOn(o: { width: number; riderFrom: number | null; kinkDeg?: number; carFrom?: number }) {
  const lines: RoadLine[] = [];
  for (let y = -480; y < 0; y += 40) lines.push(road(0, y, 0, y + 40, o.width));
  const k = ((o.kinkDeg ?? 0) * Math.PI) / 180;
  for (let m = 0; m < 480; m += 40)
    lines.push(
      road(m * Math.sin(k), m * Math.cos(k), (m + 40) * Math.sin(k), (m + 40) * Math.cos(k), o.width),
    );
  const { world, graph, ai } = trafficOn(lines);
  try {
    const nextOf = (seg: Segment) => graph.segments.find((x) => x !== seg && x.from === seg.to) ?? null;
    // The pieces in order from the south end.
    const pieces = [graph.segments.find((x) => !graph.segments.some((p) => p.to === x.from))!];
    for (let n = nextOf(pieces[0]); n !== null; n = nextOf(n)) pieces.push(n);
    const pilot: CarPilot = {
      next: (_g, last) => {
        const n = nextOf(last.seg);
        return n ? { seg: n, dir: 1 } : null;
      },
      cruise: () => 30 / 3.6,
      haltAhead: () => Infinity,
      shiftAt: () => 0,
    };
    // `carFrom` m south of the focus (140 m: the 9th piece from the south end, 20 m into it).
    const fromSouth = 480 - (o.carFrom ?? 140);
    const carPiece = Math.floor(fromSouth / 40);
    const carS = fromSouth - 40 * carPiece;
    const car = adoptCar(ai, pieces[carPiece], 1, carS, 30);
    (ai as unknown as { cars: Array<{ object: Object3D; pilot: CarPilot }> }).cars.find(
      (c) => c.object === car.object,
    )!.pilot = pilot;
    const bikes = ownerOf(ai, graph, 3);
    let rider: AdoptedCar | null = null;
    if (o.riderFrom !== null) {
      let left = carS + o.riderFrom;
      let i = carPiece;
      while (i < pieces.length - 1 && left > pieces[i].length) left -= pieces[i++].length;
      bikes.place(pieces[i], -1, pieces[i].length - left);
      rider = adoptedOf(ai, bikes.list()[0].object);
    }
    let lowest = Infinity;
    let least = Infinity;
    for (let f = 0; f < 60 * 20; f++) {
      bikes.update(DT, FOCUS, []);
      ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
      if (f < 30) continue;
      lowest = Math.min(lowest, car.speed * 3.6);
      if (rider?.alive) least = Math.min(least, boxGap(boxOf(car, 0.92), boxOf(rider, RIDER_HALF_WIDTH)));
    }
    return { lowest, least };
  } finally {
    world.free();
  }
}

describe("a car going straight on past a rider coming the other way (Fable's round 4 review)", () => {
  it("a two-way 9 m road in 40 m pieces, the rider set off 20–140 m ahead (passing near a node or between two): the saloon keeps 27 km/h, never touching", () => {
    for (let riderFrom = 20; riderFrom <= 140; riderFrom += 6) {
      const run = straightOn({ width: 9, riderFrom });
      const label = `rider ${riderFrom} m ahead`;
      expect(run.lowest, label).toBeGreaterThan(27);
      expect(run.least, label).toBeGreaterThan(0);
    }
  }, 60_000);

  it("the road bending 40° at a node 60 m ahead (under the 45° a turn's arc starts at: no turn to make), the rider set off 70–130 m ahead (passing it near that node or past it): the saloon goes round as fast as with no rider, never touching", () => {
    const alone = straightOn({ width: 9, riderFrom: null, kinkDeg: 40, carFrom: 60 });
    for (let riderFrom = 70; riderFrom <= 130; riderFrom += 4) {
      const run = straightOn({ width: 9, riderFrom, kinkDeg: 40, carFrom: 60 });
      const label = `rider ${riderFrom} m ahead`;
      expect(run.lowest, label).toBeGreaterThan(alone.lowest - 1);
      expect(run.least, label).toBeGreaterThan(0);
    }
  }, 60_000);
});

// ------------------------------------------------------------------ the traffic's own cars appearing by a rider

describe("the traffic's own cars appearing by a rider (Fable's round 4 review: a car put 0.16 m beside one at 高円寺南)", () => {
  it("a 4.3 m street 100–200 m from the focus, out of view, riders on it standing or riding: every car the traffic puts there appears 9 m or more from each rider (the 10 m a rider keeps from cars as it appears)", () => {
    for (const isStanding of [true, false]) {
      const { world, graph, ai } = trafficOn([road(0, 100, 0, 200, 4.3)], { seen: false });
      try {
        const seg = graph.segments[0];
        const bikes = ownerOf(ai, graph, 3);
        bikes.place(seg, 1, 30);
        bikes.place(seg, -1, 35);
        const riders = bikes.list().map((r) => adoptedOf(ai, r.object));
        if (isStanding)
          for (const r of (bikes as unknown as { riders: Array<{ pilot: { cruise: () => number } }> }).riders)
            r.pilot.cruise = () => 0;
        const cars = (ai as unknown as { cars: Array<{ id: number; object: Object3D; kerbRider: unknown }> })
          .cars;
        const seen = new Set<number>();
        let appeared = 0;
        let nearest = Infinity;
        for (let f = 0; f < 60 * 3; f++) {
          ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
          for (const c of cars) {
            if (c.kerbRider !== null || seen.has(c.id)) continue;
            seen.add(c.id);
            appeared++;
            for (const r of riders)
              nearest = Math.min(nearest, c.object.position.distanceTo(r.object.position));
          }
        }
        const label = isStanding ? "standing" : "riding";
        expect(appeared, label).toBeGreaterThan(10);
        expect(nearest, label).toBeGreaterThan(9);
      } finally {
        world.free();
      }
    }
  });
});

// ------------------------------------------------------------------ out of a side street by a left turn (round 6)

/**
 * A T junction: a two-way road `mainW` m wide east–west through the focus and a street `sideW` m wide
 * south of it. A rider `riderFrom` m up the street riding to the junction and turning left (west) onto
 * the road; a saloon of the traffic's on the road east of the junction, `carFrom` m short of it at
 * `kmh`, going on west past it (null: none). `player`: the player's car instead, driven at `kmh` from
 * `carFrom` m east along the road's lane (its centre as the traffic's lane's). 40 s.
 * Returns the least gap between the bodies, how far right of its new line the rider rode in its first
 * 30 m on the road (alone: the swing), how far its centre went over the corner (beyond both kerbs),
 * the car's lowest km/h within 40 m of the junction, how long the rider stood, and whether it turned.
 */
function leftOut(o: {
  sideW: number;
  mainW: number;
  kmh: number;
  carFrom: number | null;
  riderFrom?: number;
  player?: boolean;
  /** Lanes each way of the road it turns onto, given as its section (3.25 m lanes); absent: none given. */
  mainLanes?: number;
  /** The road west of the junction drawn as a first piece this long, then the rest; absent: one piece. */
  firstPiece?: number;
}) {
  const first = o.firstPiece ?? 300;
  const lines = [road(-first, 0, 0, 0, o.mainW), road(0, 0, 300, 0, o.mainW), road(0, 0, 0, -300, o.sideW)];
  if (o.firstPiece !== undefined) lines.push(road(-300, 0, -first, 0, o.mainW));
  const lanes = o.mainLanes;
  if (lanes !== undefined) {
    const section = {
      lanes,
      laneWidth: 3.25,
      shoulderL: 0.75,
      shoulderR: 0.5,
      median: 2,
      basis: "jartic" as const,
    };
    for (const line of lines.slice(0, 2)) line.section = section;
  }
  const { world, graph, ai } = trafficOn(lines);
  try {
    const [west, east, side] = graph.segments;
    const node = [side.from, side.to].find((n) => n === west.from || n === west.to)!;
    const sideDir: 1 | -1 = side.to === node ? 1 : -1;
    const westDir: 1 | -1 = west.from === node ? 1 : -1;
    const eastDir: 1 | -1 = east.to === node ? 1 : -1;
    const nodeAt = graph.sample(side, sideDir === 1 ? side.length : 0).pos.clone();
    const bikes = ownerOf(ai, graph, 3);
    bikes.place(side, sideDir, side.length - (o.riderFrom ?? 30));
    const rider = adoptedOf(ai, bikes.list()[0].object);
    // Its way on: left onto the road (its pilot's answers, set for the test only, with the graph it
    // answers on given first: a pilot drops its answers on a graph new to it).
    const inner = (
      bikes as unknown as {
        riders: Array<{ pilot: { graph: RoadGraph | null; answers: Map<string, PilotStep> } }>;
      }
    ).riders[0];
    inner.pilot.graph = graph;
    inner.pilot.answers.set(`${side.id}/${sideDir}`, { seg: west, dir: westDir });
    const isTraffic = o.carFrom !== null && !o.player;
    const car = isTraffic ? adoptCar(ai, east, eastDir, east.length - (o.carFrom ?? 0), o.kmh) : null;
    if (car) {
      const pilot: CarPilot = {
        next: (_g, last) => (last.seg === east ? { seg: west, dir: westDir } : null),
        cruise: () => o.kmh / 3.6,
        haltAhead: () => Infinity,
        shiftAt: () => 0,
      };
      (ai as unknown as { cars: Array<{ object: Object3D; pilot: CarPilot }> }).cars.find(
        (c) => c.object === car.object,
      )!.pilot = pilot;
    }
    // The player's car along the traffic's lane east of the junction, heading west at `kmh`.
    const west0 = graph.sample(west, 0).dir.clone().multiplyScalar(westDir);
    const laneLeft = laneCentreOffset(west, 0, 1);
    const player = nodeAt
      .clone()
      .addScaledVector(west0, -(o.carFrom ?? 0))
      .add(new Vector3(west0.z, 0, -west0.x).multiplyScalar(laneLeft));
    const playerBox = () => ({
      x: player.x,
      z: player.z,
      yaw: Math.atan2(west0.x, west0.z),
      half: 2.25,
      halfWidth: 0.92,
    });
    let least = Infinity;
    let swing = 0;
    let cut = 0;
    let carLowest = Infinity;
    let stood = 0;
    let turned = false;
    let through: number | null = null;
    let path = 0;
    const last = rider.object.position.clone();
    for (let f = 0; f < 60 * 40; f++) {
      bikes.update(DT, FOCUS, []);
      if (o.player) {
        player.addScaledVector(west0, (o.kmh / 3.6) * DT);
        ai.update(DT, FOCUS, player, west0, o.kmh / 3.6);
      } else ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
      if (!rider.alive) break;
      const p = rider.object.position;
      if (rider.speed < 0.3) stood += DT;
      if (f > 3 && through === null) path += Math.hypot(p.x - last.x, p.z - last.z);
      last.copy(p);
      const isThrough = rider.seg !== side && (p.x - nodeAt.x) * west0.x + (p.z - nodeAt.z) * west0.z >= 15;
      if (through === null && isThrough) through = f * DT;
      const onSide = graph.nearestOn(side, p);
      const beyondSide = (sideDir === 1 ? onSide.lateral : -onSide.lateral) - carriagewayWidth(side) / 2;
      const onWest = graph.nearestOn(west, p);
      const left = westDir === 1 ? onWest.lateral : -onWest.lateral;
      const beyondMain = left - carriagewayWidth(west) / 2;
      if (beyondSide > 0 && beyondMain > 0) cut = Math.max(cut, Math.min(beyondSide, beyondMain));
      if (rider.seg === west) {
        turned = true;
        const s = westDir === 1 ? onWest.s : west.length - onWest.s;
        if (s < 30) swing = Math.max(swing, riderLeft(west) - left);
      }
      const other = car ? boxOf(car, 0.92) : o.player ? playerBox() : null;
      if (other && f > 3) least = Math.min(least, boxGap(other, boxOf(rider, RIDER_HALF_WIDTH)));
      const carAt = car ? car.object.position : o.player ? player : null;
      const carKmh = car ? car.speed * 3.6 : o.kmh;
      const isNear = carAt !== null && Math.hypot(carAt.x - nodeAt.x, carAt.z - nodeAt.z) < 40;
      if (isNear && f > 60) carLowest = Math.min(carLowest, carKmh);
    }
    return { least, swing, cut, carLowest, stood, turned, through, path };
  } finally {
    world.free();
  }
}

describe("a rider turning left out of a side street onto a wider road (the round-5 review's 46/47: 高円寺南 seg 2037 onto seg 1717)", () => {
  it("rides a kerbside arc onto its new line: alone, out of a 4.3 m or a 9 m street onto a 9 m road, never more than 0.6 m right of the new line in its first 30 m on it, nor over 0.5 m across the corner", () => {
    for (const sideW of [4.3, 9]) {
      const run = leftOut({ sideW, mainW: 9, kmh: 30, carFrom: null });
      const label = `${sideW} m street`;
      expect(run.turned, label).toBe(true);
      expect(run.swing, label).toBeLessThan(0.6);
      expect(run.cut, label).toBeLessThan(0.5);
    }
  });

  it("out of a 4.3 m street onto a 30 m or 40 m road of 3 or 4 lanes each way (round 10: at Ginza its new line by the road's kerb met the street 15 m short of the node, and it rode round in circles there): it gets onto the road, never more than 0.6 m right of the new line in its first 30 m on it, nor over 0.5 m across the corner", () => {
    for (const [mainW, mainLanes] of [
      [30, 3],
      [40, 4],
    ]) {
      for (const riderFrom of [30, 60]) {
        const run = leftOut({ sideW: 4.3, mainW, mainLanes, kmh: 30, carFrom: null, riderFrom });
        const label = `${mainW} m road, ${riderFrom} m up the street`;
        expect(run.turned, label).toBe(true);
        expect(run.swing, label).toBeLessThan(0.6);
        expect(run.cut, label).toBeLessThan(0.5);
      }
    }
  });

  it("onto a road whose first piece past the junction is short, so no kerbside arc is laid (#183: Ginza seg 122 onto 108, 9 m onto 25 m with a 2.3 m first piece, rode 99 m round the junction in 24 s; here 69 m in 18 s): it rides round the corner and 15 m on along the road within 14 s, its path there under 50 m", () => {
    for (const [sideW, mainW, firstPiece] of [
      [4.3, 4.3, 1.5],
      [9, 25, 2.3],
    ]) {
      const run = leftOut({ sideW, mainW, kmh: 30, carFrom: null, firstPiece });
      const label = `${sideW} m street onto a ${mainW} m road, first piece ${firstPiece} m`;
      expect(run.turned, label).toBe(true);
      expect(run.through, label).not.toBeNull();
      expect(run.through!, label).toBeLessThan(14);
      expect(run.path, label).toBeLessThan(50);
    }
  });

  it("out of a 4.3 m street onto a 9 m road, or a 9 m street onto a 25 m road (clearly wider, 第36条第2項), as a saloon comes along it its way at 30 or 40 km/h from 16–140 m short of the junction: it waits for it, never overlapping, and the saloon never slows under 90 % of its speed within 40 m of the junction", () => {
    let runs = 0;
    for (const [sideW, mainW] of [
      [4.3, 9],
      [9, 25],
    ])
      for (const kmh of [30, 40])
        for (let carFrom = 16; carFrom <= 140; carFrom += 4) {
          const run = leftOut({ sideW, mainW, kmh, carFrom });
          const label = `${sideW} m onto ${mainW} m, ${kmh} km/h from ${carFrom} m`;
          expect(run.turned, label).toBe(true);
          expect(run.least, label).toBeGreaterThan(0);
          expect(run.carLowest, label).toBeGreaterThan(kmh * 0.9);
          runs++;
        }
    expect(runs).toBe(128);
  }, 60_000);

  it("waits the same for the player's car coming along it at 30 km/h from 70–100 m short of the junction (there as the rider comes to it), never touching it", () => {
    for (let carFrom = 70; carFrom <= 100; carFrom += 10) {
      const run = leftOut({ sideW: 4.3, mainW: 9, kmh: 30, carFrom, player: true });
      const label = `from ${carFrom} m`;
      expect(run.turned, label).toBe(true);
      expect(run.stood, label).toBeGreaterThan(0.5);
      expect(run.least, label).toBeGreaterThan(0);
    }
  });

  it("does not wait at a road no wider than its own (a 9 m street onto a 9 m road) for a saloon still 60–80 m off", () => {
    for (let carFrom = 60; carFrom <= 80; carFrom += 10) {
      const run = leftOut({ sideW: 9, mainW: 9, kmh: 30, carFrom });
      const label = `from ${carFrom} m`;
      expect(run.turned, label).toBe(true);
      expect(run.stood, label).toBe(0);
    }
  });
});

describe("who a car turning into a road waits for short of its arc (turnInWait, round 6)", () => {
  it("an 8 t truck turning right without an arc into a 9 m street (its lane 1.6 m off the centre line, clear of its 1.25 m half) does not wait for a rider coming down it 9–60 m up", () => {
    for (let riderFrom = 9; riderFrom <= 60; riderFrom += 3) {
      const waited = { frames: 0 };
      turnIn({ into: "north", carFrom: 45, riderFrom, kind: "truck8t", lines: crossroads(9, 9), waited });
      expect(waited.frames, `rider ${riderFrom} m up`).toBe(0);
    }
  });

  it("but does wait for one coming down a 4.3 m street (its lane 0.8 m off the centre line)", () => {
    const waited = { frames: 0 };
    turnIn({ into: "north", carFrom: 45, riderFrom: 15, kind: "truck8t", waited });
    expect(waited.frames).toBeGreaterThan(0);
  });

  it("a saloon turning into a 4.3 m street does not wait for a 都営バス flagged at its stop coming down it (the bicycles only: #174 puts its buses among the riders at the edge)", () => {
    for (const into of ["north", "south"] as const) {
      const waited = { frames: 0 };
      turnIn({ into, carFrom: 45, riderFrom: 20, bus: true, waited });
      expect(waited.frames, into).toBe(0);
    }
  });
});

describe("a rider off its line toward the traffic's lane (laneSpot by its body: #174's shiftLag, the riders too)", () => {
  it("a car coming up at 40 km/h behind a rider standing 3.8 m right of its line, 0.4 m right of the car's (a 16 m road of two lanes each way), stops behind it, never touching it", () => {
    const wide = {
      ...road(0, -600, 0, 600, 16),
      section: { lanes: 2, laneWidth: 3.25, shoulderL: 0.5, shoulderR: 0.5, median: 0 },
    };
    const { world, graph, ai } = trafficOn([wide as RoadLine]);
    try {
      const seg = graph.segments[0];
      const bikes = ownerOf(ai, graph, 3);
      bikes.place(seg, 1, 300);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      (bikes as unknown as { riders: Array<{ pilot: { cruise: () => number } }> }).riders[0].pilot.cruise =
        () => 0;
      for (let f = 0; f < 30; f++) {
        bikes.update(DT, FOCUS, []);
        ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
      }
      // Its body 3.8 m right of its line (6.65 m off the centre line, the car's 3.25 m), its line where
      // it was: right of the car's line, it is weighed as any car (not at the left edge).
      const dir = graph.sample(seg, 300).dir;
      const right = new Vector3(-dir.z, 0, dir.x).multiplyScalar(3.8);
      const inner = ai as unknown as { cars: Array<{ object: Object3D; rear: Vector3 }> };
      const rec = inner.cars.find((c) => c.object === rider.object)!;
      rec.rear.add(right);
      rider.object.position.add(right);
      const car = adoptCar(ai, seg, 1, 240, 40);
      let least = Infinity;
      for (let f = 0; f < 60 * 15; f++) {
        bikes.update(DT, FOCUS, []);
        ai.update(DT, FOCUS, FAR_PLAYER, NORTH, 0);
        least = Math.min(least, boxGap(boxOf(car, 0.92), boxOf(rider, RIDER_HALF_WIDTH)));
      }
      const on = graph.nearestOn(seg, rider.object.position);
      expect(laneCentreOffset(seg, 0, 1) - on.lateral).toBeGreaterThan(0.2);
      expect(car.speed).toBeLessThan(0.3);
      expect(least).toBeGreaterThan(0.5);
    } finally {
      world.free();
    }
  });
});

/**
 * A rider coming north up a 4.3 m street to a crossroads of 4.3 m streets and turning left (west) on its
 * kerbside arc, and someone on foot at the inner (south-west) corner's end of the west street's mouth
 * crossing (sidewalks.ts mouth: 0.4 m outside the kerb, 3.35 m from the node), put `alongM` m from the
 * node along the west street and `outM` m outside its kerb, there to cross it (unsignalled: they go
 * once no rider is coming at the crossing, sidewalks.ts isRiderComing). They come there as the rider's
 * centre is `appearAtM` m from the node (by the route), or (`walkIn`) set off then from the south
 * street's walking line 4 m short of the node (the riders' line on a 4.3 m street) round the corner to
 * it; or they stand there talking for the first `talkS` s. `onLineM`: they stand instead on that line
 * `onLineM` m short of the node, on their own walk after talking. 40 s, the rider set off 30 m short of the
 * node. Returns the least gap between the two bodies,
 * whether the rider got 10 m along the west street, and how long it stood in all.
 */
function cornerPerson(o: {
  alongM: number;
  outM: number;
  appearAtM?: number;
  talkS?: number;
  walkIn?: boolean;
  onLineM?: number;
}) {
  const { world, graph, ai } = trafficOn(crossroads(4.3, 4.3));
  try {
    const [west, , , south] = graph.segments;
    const node = [south.from, south.to].find((n) => n === west.from || n === west.to)!;
    const southDir: 1 | -1 = south.to === node ? 1 : -1;
    const westDir: 1 | -1 = west.from === node ? 1 : -1;
    const net = new SidewalkNetwork(
      graph,
      [],
      () => null,
      () => false,
    );
    const peds = new Pedestrians(
      new Scene(),
      world,
      () => 0,
      () => true,
    );
    peds.crowd = 0;
    peds.trimsToCrowd = false;
    peds.setNetwork(net);
    const bikes = ownerOf(ai, graph, 3, () => walkersOf(peds.list));
    peds.roadwayRiders = () => riderBoxesOf(bikes.list());
    bikes.place(south, southDir, south.length - 30);
    const rider = adoptedOf(ai, bikes.list()[0].object);
    // Its way on: left onto the west street (its pilot's answers, set for the test only, with the graph
    // it answers on given first: a pilot drops its answers on a graph new to it).
    const inner = (
      bikes as unknown as {
        riders: Array<{ pilot: { graph: RoadGraph | null; answers: Map<string, PilotStep> } }>;
      }
    ).riders[0];
    inner.pilot.graph = graph;
    inner.pilot.answers.set(`${south.id}/${southDir}`, { seg: west, dir: westDir });
    // The west street's south side, its node end: whichever way it is drawn.
    const sAt = west.to === node ? west.length - o.alongM : o.alongM;
    const southSide = (west.to === node ? -1 : 1) as 1 | -1;
    const northSide = -southSide as 1 | -1;
    const half = west.line.width / 2;
    const near = net.point(west, sAt, southSide, half + o.outM);
    const far = net.point(west, sAt, northSide, half + 0.4);
    const inside = peds as unknown as {
      nextId: number;
      spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
    };
    const southS = south.to === node ? south.length - 4 : 4;
    const westOfSouth = (south.to === node ? 1 : -1) as 1 | -1;
    const cornerIn = net.point(south, southS, westOfSouth, south.line.width / 2 - 0.5);
    const comeOut = (): Pedestrian => {
      if (o.onLineM !== undefined) {
        // On the riders' line of the south street, short of the arc: on along their own walk after.
        const sOn = south.to === node ? south.length - o.onLineM : o.onLineM;
        const there = net.point(south, sOn, westOfSouth, south.line.width / 2 - 0.5);
        const walk = net.attach(there, inside.nextId)!;
        const p = inside.spawn(there.clone(), 0, false, walk);
        p.walk = walk;
        p.speed = 4.7 / 3.6;
        return p;
      }
      const from = o.walkIn ? cornerIn : near;
      const walk = net.attach(from, inside.nextId)!;
      const next = { seg: west, dir: westDir, side: northSide, s: sAt, lateral: half - 0.5 };
      const lead = o.walkIn ? [near.clone()] : [];
      walk.leg = {
        points: [...lead, near.clone(), far, net.point(west, sAt, northSide, half - 0.5)],
        i: 0,
        crossTo: lead.length + 1,
        crossSeg: west,
        diagonal: false,
        next,
        pressAt: -1,
      } as unknown as Walk["leg"];
      const to = o.walkIn ? near : far;
      const p = inside.spawn(from.clone(), Math.atan2(to.x - from.x, to.z - from.z), false, walk);
      p.walk = walk;
      p.speed = 4.7 / 3.6;
      return p;
    };
    const talkS = o.talkS ?? 0;
    let person: Pedestrian | null = o.appearAtM === undefined ? comeOut() : null;
    if (person && talkS > 0) peds.startTalk(person, far);
    const focus = at(0, -200);
    let least = Infinity;
    let stood = 0;
    let turned = false;
    for (let f = 0; f < 60 * 40; f++) {
      const toNode = rider.seg === south ? south.length - rider.s : -1;
      if (!person && o.appearAtM !== undefined && toNode <= o.appearAtM) person = comeOut();
      if (person && talkS > 0 && f === Math.round(talkS * 60)) peds.endTalk(person);
      peds.update(DT, focus, FAR_PLAYER, 0, NORTH);
      bikes.update(DT, focus, []);
      ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
      if (!rider.alive) break;
      if (person) least = Math.min(least, bodyGap(rider, person.object.position));
      if (rider.speed < 0.3) stood += DT;
      if (rider.seg === west && rider.s > 10) turned = true;
    }
    return { least, turned, stood };
  } finally {
    world.free();
  }
}

describe("someone at the inner corner of a rider's left turn (the round-6 review: 高円寺南 seg 1545 into seg 1544)", () => {
  it("at the inner end of the street's mouth crossing, 0.2–0.6 m outside the kerb and 2.5–4.5 m from the node, as a rider turns left between 4.3 m streets: come there as the rider is 10 or 14 m off (waiting for it to go by), walked there round the corner from its line, or standing there talking 12 s: the rider's body never touches theirs, and it gets round the corner", () => {
    let runs = 0;
    const whens = [{ appearAtM: 10 }, { appearAtM: 14 }, { appearAtM: 14, walkIn: true }, { talkS: 12 }];
    for (const alongM of [2.5, 3.35, 4.5])
      for (const outM of [0.2, 0.4, 0.6])
        for (const when of whens) {
          const run = cornerPerson({ alongM, outM, ...when });
          const label = `${alongM} m along, ${outM} m out, ${JSON.stringify(when)}`;
          expect(run.least, label).toBeGreaterThan(0);
          expect(run.turned, label).toBe(true);
          runs++;
        }
    expect(runs).toBe(36);
  }, 120_000);

  it("standing on its line on the street it comes up, 4.5–10 m short of the node (by the arc's start, which lies 4.2 m short), talking 8 or 40 s: judged on that street as before (the arc's halt there was the arc's start, beyond them), the rider goes out round them, never touching, and gets round the corner", () => {
    let runs = 0;
    for (const onLineM of [4.5, 5, 6, 7, 8, 10])
      for (const talkS of [8, 40]) {
        const run = cornerPerson({ alongM: 3.35, outM: 0.4, onLineM, talkS });
        const label = `${onLineM} m short of the node, talking ${talkS} s`;
        expect(run.least, label).toBeGreaterThan(0);
        expect(run.turned, label).toBe(true);
        runs++;
      }
    expect(runs).toBe(12);
  }, 60_000);
});

/**
 * Riders on a grid of 4.3 m streets (40 m apart, 7 × 6 of each way) with `crowd` people on foot of the
 * real crowd: three riders put about the middle by `seed` (as the round-7 review's grid probe), run
 * for `seconds`. Returns the least gap between any rider's body and anyone's.
 */
function gridRun(seed: number, crowd: number, seconds: number): number {
  const lines: RoadLine[] = [];
  for (let i = -3; i <= 3; i++)
    for (let j = -3; j < 3; j++) {
      lines.push(road(i * 40, j * 40, i * 40, (j + 1) * 40, 4.3));
      lines.push(road(j * 40, i * 40, (j + 1) * 40, i * 40, 4.3));
    }
  const { world, graph, ai } = trafficOn(lines);
  try {
    const net = new SidewalkNetwork(
      graph,
      [],
      () => true,
      () => false,
    );
    const peds = new Pedestrians(
      new Scene(),
      world,
      () => 0,
      () => true,
    );
    peds.crowd = crowd;
    peds.setNetwork(net);
    const bikes = ownerOf(ai, graph, seed, () => walkersOf(peds.list));
    peds.roadwayRiders = () => riderBoxesOf(bikes.list());
    for (let k = 0; k < 3; k++) {
      const seg = graph.segments[(seed * 7 + k * 13) % graph.segments.length];
      bikes.place(seg, k % 2 === 0 ? 1 : -1, seg.length / 2);
    }
    bikes.target = 3;
    const focus = at(0, 0);
    let least = Infinity;
    for (let i = 0; i < 60 * seconds; i++) {
      peds.update(DT, focus, FAR_PLAYER, 0, NORTH);
      bikes.update(DT, focus, []);
      ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
      for (const view of bikes.list()) {
        const rider = adoptedOf(ai, view.object);
        for (const q of peds.list) least = Math.min(least, bodyGap(rider, q.object.position));
      }
    }
    return least;
  } finally {
    world.free();
  }
}

describe("a rider going by someone on foot with its body turned off its road (round 8: a narrow run touched someone, −0.02 m)", () => {
  it("riders on a grid of 4.3 m streets with 30 people on foot, seed 10's first 30 s (where a rider about to turn left, its body 0.27 rad into the turn, crept by someone standing for it on its line 0.1 m off by their places across the road and touched them, −0.20 m): they come within 0.6 m of someone, and no rider's body ever touches anyone", () => {
    const least = gridRun(10, 30, 30);
    expect(least).toBeLessThan(0.6);
    expect(least).toBeGreaterThan(0);
  });

  it("the same grid with 60 people, seed 5's first 75 s (where a rider turning left, its line out 1.35 m round someone ahead and its body still 1.05 m in, crept by someone at the inner kerb its arc measured on its line clear of them, −0.10 m): they come within 0.6 m of someone, and no rider's body ever touches anyone", () => {
    const least = gridRun(5, 60, 75);
    expect(least).toBeLessThan(0.6);
    expect(least).toBeGreaterThan(0);
  }, 30_000);
});

/**
 * Someone on foot on a 4.3 m street stepping off the kerb (outside the band a rider's box sweeps) by a
 * leg that is not a crossing onto the riders' line, straight across or `slant` m toward the rider, as
 * a rider coming north at `kmh` has its front `aheadM` m short of where they step on. Returns the least
 * gap between the two bodies and whether the rider got 20 m past.
 */
function steppingOn(o: { kmh: number; aheadM: number; slant: number }) {
  const { world, graph, ai } = trafficOn(street(4.3));
  try {
    const net = new SidewalkNetwork(
      graph,
      [],
      () => null,
      () => false,
    );
    const peds = new Pedestrians(
      new Scene(),
      world,
      () => 0,
      () => true,
    );
    peds.crowd = 0;
    peds.trimsToCrowd = false;
    peds.setNetwork(net);
    const bikes = ownerOf(ai, graph, 3, () => walkersOf(peds.list));
    peds.roadwayRiders = () => riderBoxesOf(bikes.list());
    bikes.place(graph.segments[0], 1, 600 - 300);
    const rider = adoptedOf(ai, bikes.list()[0].object);
    (rider as unknown as { pilot: { cruiseMps: number } }).pilot.cruiseMps = o.kmh / 3.6;
    const inside = peds as unknown as {
      nextId: number;
      spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
    };
    const Y = -240;
    let person: Pedestrian | null = null;
    let least = Infinity;
    const focus = at(0, -200);
    for (let i = 0; i < 60 * 30; i++) {
      const frontZ = rider.object.position.z - rider.half;
      if (person === null && frontZ - at(0, Y).z <= o.aheadM) {
        const walk = net.attach(at(-1.5, Y), inside.nextId)!;
        const seg = walk.seg;
        const sOn = walk.s - walk.dir * o.slant;
        const a = net.point(seg, walk.s, walk.side, seg.line.width / 2 + 0.4);
        const b = net.point(seg, sOn, walk.side, walk.lateral);
        const next = { seg, dir: walk.dir, side: walk.side, s: sOn, lateral: walk.lateral };
        walk.leg = {
          points: [b, b],
          i: 0,
          crossTo: -1,
          crossSeg: null,
          diagonal: false,
          next,
          pressAt: -1,
        } as unknown as Walk["leg"];
        person = inside.spawn(a.clone(), Math.atan2(b.x - a.x, b.z - a.z), false, walk);
        person.walk = walk;
        person.speed = 4.7 / 3.6;
      }
      peds.update(DT, focus, FAR_PLAYER, 0, NORTH);
      bikes.update(DT, focus, []);
      ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
      if (person) least = Math.min(least, bodyGap(rider, person.object.position));
    }
    return { least, passed: rider.object.position.z < at(0, Y + 20).z };
  } finally {
    world.free();
  }
}

describe("someone stepping onto a 4.3 m street's line as a rider comes (round 8: 高円寺南 in Node, a corner leg onto the line 4.9 m ahead of a rider at 15 km/h, −0.20 m)", () => {
  it("off the kerb by a leg that is not a crossing, straight across or 1–3 m toward the rider, as its front is 3–10 m short at 13.5–17.7 km/h: they wait for it at the kerb and its body never touches theirs, and it rides on by", () => {
    let runs = 0;
    for (const kmh of [13.5, 15, 17.7])
      for (const aheadM of [3, 4, 5, 6, 8, 10])
        for (const slant of [0, 1, 2, 3]) {
          const run = steppingOn({ kmh, aheadM, slant });
          const label = `${kmh} km/h, ${aheadM} m, ${slant} m toward it`;
          expect(run.least, label).toBeGreaterThan(0);
          expect(run.passed, label).toBe(true);
          runs++;
        }
    expect(runs).toBe(72);
  }, 60_000);
});

describe("someone walking on past a standing rider's front corner (round 8: turning back after standing for a rider turned 0.43 rad into its left turn, someone walked through its corner, −0.02 m)", () => {
  it("its box turned 0.43 rad toward their line, its centre already behind them, its front corner 0.13 m into their path: they go round the corner, never touching it, and walk on", () => {
    const { world, graph } = trafficOn(street(4.3));
    try {
      const net = new SidewalkNetwork(
        graph,
        [],
        () => true,
        () => false,
      );
      const peds = new Pedestrians(
        new Scene(),
        world,
        () => 0,
        () => true,
      );
      peds.crowd = 0;
      peds.trimsToCrowd = false;
      peds.setNetwork(net);
      const inside = peds as unknown as {
        nextId: number;
        spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
      };
      const walk = net.attach(at(-1.5, -240), inside.nextId)!;
      const isDrawnNorth = walk.seg.pts.at(-1)!.z < walk.seg.pts[0].z;
      walk.dir = isDrawnNorth ? 1 : -1;
      const line = net.point(walk.seg, walk.s, walk.side, walk.lateral);
      // Facing north (−z) turned 0.43 rad west, toward their line, its centre 0.1 m behind them: its
      // front-left corner lies 0.659 m west and 0.716 m north of its centre, 0.15 m east of their line.
      const yaw = Math.PI + 0.43;
      const box = { x: line.x + 0.659 + 0.15, z: line.z + 0.1, yaw, half: 0.925, halfWidth: 0.3, speed: 0 };
      peds.roadwayRiders = () => [box];
      const person = inside.spawn(line.clone(), Math.PI, false, walk);
      person.walk = walk;
      person.speed = 1.3;
      const f = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const toBox = (p: Vector3) => {
        const dx = p.x - box.x;
        const dz = p.z - box.z;
        const along = Math.abs(dx * f.x + dz * f.z) - box.half;
        const across = Math.abs(dx * f.z - dz * f.x) - box.halfWidth;
        const isInside = along < 0 && across < 0;
        return (
          (isInside ? Math.max(along, across) : Math.hypot(Math.max(0, along), Math.max(0, across))) - 0.28
        );
      };
      let least = toBox(person.object.position);
      for (let i = 0; i < 60 * 5; i++) {
        peds.update(DT, at(0, -200), FAR_PLAYER, 0, NORTH);
        least = Math.min(least, toBox(person.object.position));
      }
      expect(least).toBeGreaterThan(0);
      expect(line.z - person.object.position.z).toBeGreaterThan(3);
    } finally {
      world.free();
    }
  });
});

/**
 * A rider coming north up a 4.3 m street at `kmh` past someone standing on its line (talking) at
 * 240 m north, and someone else standing `leftM` m left of the centreline `beyondM` m further on.
 * Returns the least gap between the rider's body and either person.
 */
function pastTwo(o: { kmh: number; beyondM: number; leftM: number }) {
  const s = narrowScene();
  try {
    s.bikes.place(s.seg, 1, 600 - 300);
    const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
    (rider as unknown as { pilot: { cruiseMps: number } }).pilot.cruiseMps = o.kmh / 3.6;
    const first = s.walker(-240, -1);
    first.state = "talk";
    const second = s.walker(-240 + o.beyondM, -1);
    second.state = "talk";
    second.object.position.copy(at(-o.leftM, -240 + o.beyondM));
    let least = Infinity;
    for (let i = 0; i < 60 * 40; i++) {
      s.step();
      for (const p of [first, second]) least = Math.min(least, bodyGap(rider, p.object.position));
    }
    return { least };
  } finally {
    s.world.free();
  }
}

describe("two people standing in a rider's way one behind the other (round 8: kept for the one it had passed, a rider took someone standing 2 m on only 0.29 m off at 6 km/h, −0.01 m)", () => {
  it("on a 4.3 m street, one on its line and another 1.5–5 m further on 0–0.6 m left of the centreline (where it rides out round the first), at 11.5–17.7 km/h: its body never touches either", () => {
    let runs = 0;
    for (const kmh of [11.5, 14.6, 17.7])
      for (const beyondM of [1.5, 2, 2.5, 3, 3.5, 4, 5])
        for (const leftM of [0, 0.3, 0.6]) {
          const run = pastTwo({ kmh, beyondM, leftM });
          expect(run.least, `${kmh} km/h, ${beyondM} m on, ${leftM} m left`).toBeGreaterThan(0);
          runs++;
        }
    expect(runs).toBe(63);
  }, 60_000);
});

/** The road a rider turns onto, the way it rides it, and the graph it is on. */
type TurnedOnto = { seg: Segment; dir: 1 | -1; graph: RoadGraph };

/**
 * A rider set off 30 m short of a crossroads of 4.3 m streets and turning left onto the west street (as
 * cornerPerson), with `people` as the riders see them (where they are put, unless the run moves them).
 * Each frame `onFrame` runs first, given the rider and the west street; 40 s.
 */
function leftTurnWith(
  people: Walker[],
  onFrame: (f: number, rider: AdoptedCar, ai: TrafficAI, west: TurnedOnto) => void,
) {
  const { world, graph, ai } = trafficOn(crossroads(4.3, 4.3));
  try {
    const [west, , , south] = graph.segments;
    const node = [south.from, south.to].find((n) => n === west.from || n === west.to)!;
    const southDir: 1 | -1 = south.to === node ? 1 : -1;
    const westDir: 1 | -1 = west.from === node ? 1 : -1;
    const bikes = ownerOf(ai, graph, 3, () => people);
    bikes.place(south, southDir, south.length - 30);
    const rider = adoptedOf(ai, bikes.list()[0].object);
    // Its way on (its pilot's answers, set for the test only, the graph they answer on given first).
    const inner = (
      bikes as unknown as {
        riders: Array<{ pilot: { graph: RoadGraph | null; answers: Map<string, PilotStep> } }>;
      }
    ).riders[0];
    inner.pilot.graph = graph;
    inner.pilot.answers.set(`${south.id}/${southDir}`, { seg: west, dir: westDir });
    const focus = at(0, -200);
    for (let f = 0; f < 60 * 40; f++) {
      onFrame(f, rider, ai, { seg: west, dir: westDir, graph });
      bikes.update(DT, focus, []);
      ai.update(DT, focus, FAR_PLAYER, NORTH, 0);
      if (!rider.alive) break;
    }
  } finally {
    world.free();
  }
}

/** How far (m) a rider has come along the road `on` it is on now (0 while on another road). */
const alongOf = (rider: AdoptedCar, on: TurnedOnto) =>
  rider.seg !== on.seg ? 0 : on.dir === 1 ? rider.s : on.seg.length - rider.s;

describe("someone come up beside a rider on its kerbside arc (round 9: the arc's letting go of someone it draws away from had no test)", () => {
  it("standing 0.1–0.18 m off the inner side of its body beside its middle, there as it is a third or half of the way round a left turn between 4.3 m streets: it rides on round the corner (going on only draws it away from them), never standing 1 s, never touching them", () => {
    let runs = 0;
    for (const onArc of [0.35, 0.5])
      for (const offM of [0.1, 0.18]) {
        const people: Walker[] = [];
        let person: Vector3 | null = null;
        let least = Infinity;
        let stood = 0;
        let turned = false;
        leftTurnWith(people, (_f, rider, ai, west) => {
          const turn = person ? null : ai.kerbTurnOf(rider);
          const isThere = turn !== null && turn.at >= turn.path.total * onArc;
          if (isThere) {
            const forward = new Vector3(Math.sin(rider.yaw), 0, Math.cos(rider.yaw));
            const side = leftOf(forward, RIDER_HALF_WIDTH + 0.28 + offM);
            person = rider.object.position.clone().add(side).setY(0);
            people.push({ position: person, heading: rider.yaw + Math.PI, speed: 0 });
          }
          if (person) least = Math.min(least, bodyGap(rider, person));
          if (person && rider.speed < 0.3) stood += DT;
          if (alongOf(rider, west) > 10) turned = true;
        });
        const label = `${onArc} of the arc, ${offM} m off`;
        expect(person, label).not.toBeNull();
        expect(least, label).toBeGreaterThan(0);
        expect(stood, label).toBeLessThan(1);
        expect(turned, label).toBe(true);
        runs++;
      }
    expect(runs).toBe(4);
  }, 60_000);
});

describe("someone standing on the new street's line past a rider's kerbside arc, with no room to go round them (round 9: measuring them along the path it rides had no test)", () => {
  it("one on its line 9 or 10 m past the node of 4.3 m streets and another beside them at the centre line, standing for 25 s: the rider turning left into the street waits 7 m or more short of them (its room to come out round them, measured along the arc that cuts the corner), never touching, and gets by once they have gone", () => {
    let runs = 0;
    for (const pastM of [9, 10]) {
      const people: Walker[] = [];
      let first: Vector3 | null = null;
      let least = Infinity;
      let firstStop: number | null = null;
      let gotBy = false;
      leftTurnWith(people, (f, rider, _ai, west) => {
        if (f === 0) {
          // `leftM` left of the street's centre line, the way the rider rides it.
          const spot = (leftM: number) => {
            const sAt = west.dir === 1 ? pastM : west.seg.length - pastM;
            const { pos, dir } = west.graph.sample(west.seg, sAt);
            if (west.dir === -1) dir.negate();
            return pos.add(leftOf(dir, leftM)).setY(0);
          };
          first = spot(riderLeft(west.seg));
          people.push({ position: first, heading: 0, speed: 0 }, { position: spot(0), heading: 0, speed: 0 });
        }
        if (f === 25 * 60) people.length = 0;
        for (const q of people) least = Math.min(least, bodyGap(rider, q.position));
        const isFirstStop = rider.speed < 0.3 && firstStop === null && first !== null;
        if (isFirstStop && first) firstStop = bodyGap(rider, first);
        if (alongOf(rider, west) > pastM + 3) gotBy = true;
      });
      const label = `${pastM} m past the node`;
      expect(least, label).toBeGreaterThan(0);
      expect(firstStop, label).not.toBeNull();
      expect(firstStop!, label).toBeGreaterThanOrEqual(7);
      expect(gotBy, label).toBe(true);
      runs++;
    }
    expect(runs).toBe(2);
  }, 60_000);
});

/**
 * A rider set off on a 4.3 m street (narrowScene) with one person on foot on its line `walkerAt` m
 * north walking `dir` (1: its way, at 3 km/h; −1: toward it), and a car at the middle of the street
 * following it `backM` m behind its rear at its pace, which goes by at 10 km/h (rule 6) once the rider
 * stands yielding to it with YIELD_PASS's 0.2 m and the traffic's 0.05 m between their bodies. 60 s. Returns each
 * stand while yielding (the least gap between the bodies then), how its yields ended, and whether the
 * car got by.
 */
function followedOutRound(o: { walkerAt: number; dir: 1 | -1; backM: number }) {
  const s = narrowScene();
  try {
    s.walker(o.walkerAt, o.dir, o.dir === 1 ? 3 : 4.7);
    s.bikes.place(s.seg, 1, 300);
    const rider = adoptedOf(s.ai, s.bikes.list()[0].object);
    const position = new Vector3();
    const forward = new Vector3();
    const car: RoadUser = { position, forward, half: 2.25, speed: 0, halfWidth: CAR_HALF.x };
    let carS = rider.s - rider.half - car.half - o.backM;
    let gotBy = false;
    let standGap = Infinity;
    const lines = logged(() => {
      for (let i = 0; i < 60 * 60; i++) {
        const view = s.bikes.list()[0];
        if (!view) break;
        const riderLeft = s.graph.nearestOn(s.seg, rider.object.position).lateral;
        const gap = Math.abs(riderLeft) - CAR_HALF.x - RIDER_HALF_WIDTH;
        const isStanding = rider.speed < 0.3;
        if (view.yielding && isStanding) standGap = Math.min(standGap, gap);
        const isLetBy = view.yielding && isStanding && gap >= 0.25;
        const keep = rider.s - rider.half - car.half - o.backM;
        const speed = isLetBy || gotBy ? 10 / 3.6 : Math.max(0, Math.min(30 / 3.6, (keep - carS) * 2));
        carS += speed * DT;
        if (carS - car.half > rider.s + rider.half) gotBy = true;
        const at = s.graph.sample(s.seg, carS);
        position.copy(at.pos);
        forward.copy(at.dir);
        car.speed = speed;
        s.peds.update(DT, s.focus, FAR_PLAYER, 0, NORTH);
        s.bikes.update(DT, s.focus, gotBy ? [] : [car]);
        s.ai.update(DT, s.focus, FAR_PLAYER, NORTH, 0);
      }
    });
    const ends = lines.filter((l) => l.event === "bicycle_yield" && l.phase === "end").map((l) => l.reason);
    return { standGap, ends, gotBy };
  } finally {
    s.world.free();
  }
}

describe("yielding just after going out round someone on foot (round 9: at 高円寺南 seg 1550 a rider stood 10.7 s to yield with its body still out, and the saloon behind followed it 48 s)", () => {
  it("a car at the middle of a 4.3 m street following a rider as it goes out round someone walking toward it or its way: the rider stands to yield only where the car gets by (0.25 m between the bodies), the car gets by, and no yield ends not passed", () => {
    let runs = 0;
    const cases = [
      ...[-262, -255, -248, -240].map((walkerAt) => ({ walkerAt, dir: -1 as const })),
      ...[-282, -278].map((walkerAt) => ({ walkerAt, dir: 1 as const })),
    ];
    for (const c of cases)
      for (const backM of [5, 8]) {
        const run = followedOutRound({ ...c, backM });
        const label = `${JSON.stringify(c)}, ${backM} m behind`;
        expect(run.standGap, label).toBeGreaterThanOrEqual(0.25);
        expect(run.gotBy, label).toBe(true);
        expect(run.ends, label).not.toContain("notPassed");
        runs++;
      }
    expect(runs).toBe(12);
  }, 120_000);
});
