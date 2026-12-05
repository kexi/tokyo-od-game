// The roadway riders (PR B1, design .qa/realism-design/bicycles-strollers.md §3.3–§3.4, src/world/
// bicycles.ts and bicycleRide.ts): what they guarantee. With the real TrafficAI (Node's Rapier) where
// the traffic's own driving matters (the roads they ride, the signals, the cars and the autopilot going
// by), and with a stand-in traffic where the owner's rules alone are checked frame by frame (yielding,
// the step out round a parked car and the look behind before it, the disposal). Guaranteed: riders
// ride only roads 5.5 m wide and more with room beside the carriageway; as many as the hour and the
// rain give, none under ?traffic=full; never move right with a car within 25 m behind or alongside;
// yield only where stopping lets the car by, and ride off again when passed or not; stop at a red as
// a traffic car does; get out round a parked car, or wait behind it; are taken off in order
// (person, bike, object, then the traffic's car), never inside the traffic's update; appear from their
// own random state without moving the traffic's; and the traffic and the autopilot go by them
// without touching.
import RAPIER from "@dimforge/rapier3d-compat";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BufferGeometry, Group, Mesh, MeshStandardMaterial, type Object3D, Scene, Vector3 } from "three";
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
// People built in code with the joints of human.glb (no glb loader in Node), each with one mesh of
// its own (as the umbrella is) so disposeHuman has something to free; disposeHuman is the real one.
vi.mock("../src/world/human", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/world/human")>();
  const three = await import("three");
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
import { LocalFrame } from "../src/geo/frame";
import { CAR_HALF } from "../src/physics/carBody";
import { Vehicle } from "../src/physics/vehicle";
import { registerBicycleModels } from "../src/world/bicycleModel";
import {
  cruiseKmh,
  isCarBehind,
  isRearClear,
  isYieldPassable,
  pickChoice,
  riderChoices,
  riderLeft,
  ridesOn,
  sideStep,
  yieldLeft,
  type RiderChoice,
} from "../src/world/bicycleRide";
import { Bicycles, BicyclePilot, buildRider, type BuildRider } from "../src/world/bicycles";
import { roadwayBicycleTarget, streetBicycles } from "../src/world/bicycleVolume";
import { carriagewayWidth } from "../src/world/laneChange";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import {
  ROADWAY_REAR_CHECK_M,
  ROADWAY_YIELD,
  STREET_LIFE_ASSUMPTIONS,
} from "../src/world/streetLifeAssumptions";
import { TrafficAI, type AdoptedCar, type AdoptSpec, type CarPilot } from "../src/world/traffic-ai";
import type { Approach, TrafficControl } from "../src/world/trafficControl";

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
/** A square of 9 m streets 200 m each way round the focus: every corner a bend, a way on everywhere. */
const ring = () => [
  road(-200, -200, 200, -200, 9),
  road(200, -200, 200, 200, 9),
  road(200, 200, -200, 200, 9),
  road(-200, 200, -200, -200, 9),
];
const FOCUS = new Vector3(0, 0, 0);
const FAR_PLAYER = new Vector3(5000, 0, 5000);
const NORTH = new Vector3(0, 0, 1);

function trafficOn(
  lines: RoadLine[],
  o: { control?: TrafficControl; noOvertake?: boolean; seen?: boolean } = {},
) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) {
    seg.limit = 40;
    seg.noOvertake = o.noOvertake ?? false;
  }
  const ai = new TrafficAI(new Scene(), world, () => 0, o.control ?? null);
  // In view (default): no car of the traffic's own appears and no rider leaves for being unseen.
  const isSeen = o.seen ?? true;
  ai.isSeen = () => isSeen;
  ai.setGraph(graph, false);
  return { world, graph, ai };
}

/** A Bicycles on that traffic with the target as set (no clock), seeded. */
const ownerOf = (ai: TrafficAI, graph: RoadGraph, seed = 1, build: BuildRider = buildRider) =>
  new Bicycles(
    { traffic: ai, graph: () => graph, clock: null, raining: () => false, maxCars: 34 },
    seed,
    build,
  );

/** One frame of both, the owner first (as main.ts). */
const frameOf = (bikes: Bicycles, ai: TrafficAI, dt = 1 / 60, player = FAR_PLAYER, speed = 0) => {
  bikes.update(dt, FOCUS, []);
  ai.update(dt, FOCUS, player, NORTH, speed);
};

/** The traffic's private records (read for the tests only). */
type Inside = {
  serial: number;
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

/** Gap between the bodies across, overlap along, the car's speed (km/h), from a car to a rider. */
function measure(
  car: { object: Object3D; half: number; vehicle: { width: number } | null; speed: number },
  rider: AdoptedCar,
) {
  // Across the car's heading (the one that moves by): a rider stopped 2° off the road's line read a
  // gap 0.2 m short along its own (Fable's re-review: 0.36 m by the rider's, 0.58–0.61 m by the bus's).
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

/** The rider adopted car by its scene object. */
const adoptedOf = (ai: TrafficAI, object: Object3D) =>
  (ai as unknown as { cars: AdoptedCar[] }).cars.find((c) => c.object === object)!;

describe("the roads a roadway rider rides (ridesOn, design §3.3)", () => {
  it("rides a two-way 9 m street and a one-way one, not a 4.3 m street, nor the expressway, nor a viaduct", () => {
    const graph = new RoadGraph(
      [
        road(0, 0, 0, 200, 9),
        road(20, 0, 20, 200, 9, 1),
        road(40, 0, 40, 200, 4.3),
        { ...road(60, 0, 60, 200, 9, 1), cls: "expressway", source: "osm" } as RoadLine,
        { ...road(80, 0, 80, 200, 9), structure: "viaduct" } as RoadLine,
      ],
      frame,
    );
    const [twoWay, oneWay, narrow, expressway, viaduct] = graph.segments;
    expect(ridesOn(twoWay)).toBe(true);
    expect(ridesOn(oneWay)).toBe(true);
    expect(ridesOn(narrow)).toBe(false);
    expect(ridesOn(expressway)).toBe(false);
    expect(ridesOn(viaduct)).toBe(false);
  });

  it("needs the width (5.5 m) and the room beside the carriageway (0.55 m each side) both", () => {
    // Sections of their own: a 5.4 m road with 0.85 m beside its carriageway (a saloon would get by a
    // rider there across the centre), a 9 m one with 0.3 m.
    const narrowRoomy = {
      ...road(0, 0, 0, 200, 5.4),
      section: { lanes: 1, laneWidth: 1.6, shoulderL: 0.25, shoulderR: 0.25, median: 0 },
    };
    const wideTight = {
      ...road(20, 0, 20, 200, 9),
      section: { lanes: 1, laneWidth: 3.7, shoulderL: 0.5, shoulderR: 0.5, median: 0 },
    };
    const graph = new RoadGraph([narrowRoomy, wideTight] as RoadLine[], frame);
    const [a, b] = graph.segments;
    expect((5.4 - carriagewayWidth(a)) / 2).toBeGreaterThan(0.55);
    expect(ridesOn(a)).toBe(false);
    expect((9 - carriagewayWidth(b)) / 2).toBeLessThan(0.55);
    expect(ridesOn(b)).toBe(false);
  });

  it("rides 0.35 m in from the carriageway's edge, and stops to yield 0.2 m outside it, within 0.9 m of the road's edge", () => {
    const seg = new RoadGraph(street(9), frame).segments[0];
    const half = carriagewayWidth(seg) / 2;
    expect(riderLeft(seg)).toBeCloseTo(Math.min(half - 0.35, 4.5 - 0.5), 9);
    expect(yieldLeft(seg)).toBeCloseTo(Math.min(half + 0.2, 4.5 - 0.9), 9);
    expect(yieldLeft(seg)).toBeGreaterThan(riderLeft(seg));
  });

  it("every value without a source says it is unverified, with why", () => {
    const group = STREET_LIFE_ASSUMPTIONS.roadwayBicycles;
    expect(Object.keys(group).length).toBeGreaterThan(10);
    for (const [name, entry] of Object.entries(group)) {
      expect(entry.verified, name).toBe(false);
      expect(entry.reason.length, name).toBeGreaterThan(20);
    }
  });

  it("riders spawned on a grid of 9 m and 4.3 m streets only ever ride the 9 m ones, through every junction", () => {
    // A 9 m street north–south, crossed every 100 m by 4.3 m and 9 m streets in turn.
    // Each piece ends at the junctions (the graph joins lines at shared end points), and the ends of
    // the 9 m cross streets are joined by a 9 m street each side, so every road has a way on.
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
      let seen = 0;
      for (let i = 0; i < 60 * 90; i++) {
        frameOf(bikes, ai, 1 / 30);
        for (const r of bikes.list()) {
          seen++;
          const seg = graph.segments.find((s) => s.id === r.segId)!;
          expect(seg.line.width, `rider ${r.id} on ${seg.id}`).toBeGreaterThanOrEqual(5.5);
          expect(ridesOn(seg)).toBe(true);
        }
      }
      expect(seen).toBeGreaterThan(60 * 60);
    } finally {
      world.free();
    }
  });
});

describe("which way a rider goes at a junction (riderChoices, pickChoice)", () => {
  // A crossroads of 9 m streets at the origin, and a bend of two at (0, 300).
  const graph = new RoadGraph(
    [
      road(0, -200, 0, 0, 9),
      road(0, 0, 0, 200, 9),
      road(0, 0, 200, 0, 9),
      road(0, 0, -200, 0, 9),
      road(0, 200, 0, 300, 9),
      road(0, 300, 200, 300, 9),
    ],
    frame,
  );
  const southArm = graph.segments[0];
  const node = southArm.to;

  it("never turns right where three or more roads meet; straight on or left", () => {
    const choices = riderChoices(graph, { seg: southArm, dir: 1 }, node, graph.exits(node, southArm.id));
    expect(choices.map((c) => c.movement).toSorted()).toEqual(["left", "through"]);
  });

  it("takes a bend of two roads whichever side it turns (道なり)", () => {
    const into = graph.segments[4];
    const bend = into.to;
    const choices = riderChoices(graph, { seg: into, dir: 1 }, bend, graph.exits(bend, into.id));
    expect(choices).toHaveLength(1);
    expect(choices[0].movement).toBe("right");
  });

  it("goes straight on 70 % of the time where a left turn is open too, and prefers a way that goes on", () => {
    const choices = riderChoices(graph, { seg: southArm, dir: 1 }, node, graph.exits(node, southArm.id));
    const by = (u: number) => pickChoice(choices, u, 0.5)!.movement;
    expect(by(0.69)).toBe("through");
    expect(by(0.71)).toBe("left");
    const onlyLeftGoesOn = (c: RiderChoice) => c.movement === "left";
    expect(pickChoice(choices, 0.1, 0.5, onlyLeftGoesOn)!.movement).toBe("left");
  });

  it("answers a road asked again the same, a null too, until the graph changes", () => {
    const pilot = new BicyclePilot(4, 123);
    const last = { seg: southArm, dir: 1 as const };
    const first = pilot.next(graph, last, node, graph.exits(node, southArm.id));
    for (let i = 0; i < 20; i++)
      expect(pilot.next(graph, last, node, graph.exits(node, southArm.id))).toBe(first);
    const dead = graph.segments[5];
    const end = dead.to;
    expect(pilot.next(graph, { seg: dead, dir: 1 }, end, graph.exits(end, dead.id))).toBeNull();
    expect(pilot.answerAfter(dead, 1)).toBeNull();
  });
});

describe("how many riders (bicycleVolume.ts, 利用者の決定: the statistics as they are)", () => {
  it("fills the hour's target: 3 at 8:00 for the cap of 34, 0 at 3:00, 0.65 of it in the rain", () => {
    const at8 = Date.UTC(2026, 10, 2, 8 - 9, 0);
    const at3 = Date.UTC(2026, 10, 2, 3 - 9, 0);
    expect(roadwayBicycleTarget({ maxCars: 34, hour: 8, raining: false })).toBe(3);
    for (const [ms, raining, want] of [
      [at8, false, 3],
      [at8, true, 2],
      [at3, false, 0],
    ] as const) {
      const { world, graph, ai } = trafficOn(ring(), { seen: false });
      try {
        const bikes = new Bicycles(
          { traffic: ai, graph: () => graph, clock: () => ms, raining: () => raining, maxCars: 34 },
          5,
        );
        for (let i = 0; i < 60 * 20; i++) frameOf(bikes, ai, 1 / 30);
        expect(bikes.target, `${new Date(ms).toISOString()} rain ${raining}`).toBe(want);
        expect(bikes.count()).toBe(want);
      } finally {
        world.free();
      }
    }
  });

  it("none under ?traffic=full (main.ts makes no Bicycles there; the target is 0)", () => {
    const full = streetBicycles({
      ms: Date.UTC(2026, 10, 2, -1),
      raining: false,
      maxCars: 34,
      crowdScale: 1,
      isFullTraffic: true,
    });
    expect(full.roadwayTarget).toBe(0);
    const main = readFileSync(join(ROOT, "src/main.ts"), "utf8");
    expect(main).toMatch(/const isStreetLifeOff = isFullTraffic \|\| isRidersOff;/);
    expect(main).toMatch(/const bicycles = isStreetLifeOff\s*\?\s*null/);
  });

  it("over the target for 10 s, the farthest unseen rider beyond 200 m goes, one each second", () => {
    const { world, graph, ai } = trafficOn(street(9), { seen: false });
    try {
      const bikes = ownerOf(ai, graph, 3);
      const seg = graph.segments[0];
      for (const s of [300, 320, 900]) bikes.place(seg, 1, s);
      bikes.target = 1;
      for (let i = 0; i < 60 * 9; i++) frameOf(bikes, ai, 1 / 60);
      expect(bikes.count()).toBe(3);
      for (let i = 0; i < 60 * 3.5; i++) frameOf(bikes, ai, 1 / 60);
      expect(bikes.count()).toBe(1);
    } finally {
      world.free();
    }
  });
});

describe("the riders' own random state", () => {
  it("the same seed puts the same riders in the same places; another seed does not", () => {
    const run = (seed: number) => {
      const { world, graph, ai } = trafficOn(ring(), { seen: false });
      try {
        const bikes = ownerOf(ai, graph, seed);
        bikes.target = 3;
        for (let i = 0; i < 10; i++) frameOf(bikes, ai, 1 / 30);
        return bikes
          .list()
          .map((r) => `${r.segId}/${r.x.toFixed(2)}/${r.z.toFixed(2)}/${r.speed.toFixed(3)}`);
      } finally {
        world.free();
      }
    };
    expect(run(11)).toEqual(run(11));
    expect(run(11)).not.toEqual(run(12));
  });

  it("riders about do not move the traffic's own spawn draws", () => {
    const serialAfter = (withRiders: boolean) => {
      const { world, graph, ai } = trafficOn(ring(), { seen: false });
      try {
        const bikes = ownerOf(ai, graph, 9);
        bikes.target = withRiders ? 3 : 0;
        for (let i = 0; i < 60 * 30; i++) frameOf(bikes, ai, 1 / 30);
        if (withRiders) expect(bikes.count()).toBeGreaterThan(0);
        return (ai as unknown as Inside).serial;
      } finally {
        world.free();
      }
    };
    expect(serialAfter(true)).toBe(serialAfter(false));
  });

  it("cruises a ママチャリ within 11.5–17.7 km/h and a クロスバイク within 17–21", () => {
    for (let k = 0; k < 200; k++) {
      const u = (k + 0.5) / 200;
      const v = ((k * 37) % 200) / 200;
      const city = cruiseKmh("city", u, v);
      const sport = cruiseKmh("sport", u, v);
      expect(city).toBeGreaterThanOrEqual(11.5);
      expect(city).toBeLessThanOrEqual(17.7);
      expect(sport).toBeGreaterThanOrEqual(17);
      expect(sport).toBeLessThanOrEqual(21);
    }
  });
});

describe("a rider at a red signal", () => {
  it("stops with its front short of the stop line, as a traffic car does, and rides on at green", () => {
    const lineAt = 400;
    let isRed = true;
    let seg0: Segment | null = null;
    const approach = { id: 1, kind: "signal", dir: 1, at: lineAt } as unknown as Approach;
    const control = {
      nextStop: (seg: Segment, dir: 1 | -1, s: number) => {
        const dist = lineAt - s;
        return seg === seg0 && dir === 1 && dist >= -0.5 ? { approach, dist } : null;
      },
      permits: () => (isRed ? "stop" : "go"),
    } as unknown as TrafficControl;
    const { world, graph, ai } = trafficOn(street(9), { control });
    try {
      seg0 = graph.segments[0];
      const bikes = ownerOf(ai, graph);
      bikes.place(seg0, 1, 300);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      for (let i = 0; i < 60 * 40; i++) frameOf(bikes, ai);
      const front = rider.s + rider.half;
      expect(rider.speed).toBeLessThan(0.1);
      expect(front).toBeGreaterThan(lineAt - 1.5);
      expect(front).toBeLessThanOrEqual(lineAt + 0.05);
      isRed = false;
      for (let i = 0; i < 60 * 10; i++) frameOf(bikes, ai);
      expect(rider.s + rider.half).toBeGreaterThan(lineAt + 10);
    } finally {
      world.free();
    }
  });
});

describe("the traffic goes by a rider (T1's kerbPass on a real BicyclePilot)", () => {
  it("a sedan behind on a two-way 9 m street passes 1 m or more off, never touching", () => {
    const { world, graph, ai } = trafficOn(street(9));
    try {
      const seg = graph.segments[0];
      ai.placeCar(seg, 300, 40 / 3.6);
      ai.update(1 / 60, FOCUS, FAR_PLAYER, NORTH, 0);
      const sedan = (ai as unknown as Inside).cars.at(-1)!;
      const bikes = ownerOf(ai, graph);
      // 60 m ahead of the sedan, its way (placeCar's way on a two-way street is its serial's).
      bikes.place(seg, sedan.dir, sedan.s + 60);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      let least = Infinity;
      let alongside = 0;
      for (let i = 0; i < 60 * 40; i++) {
        frameOf(bikes, ai);
        const m = measure(sedan, rider);
        if (!m.isAlongside) continue;
        alongside++;
        least = Math.min(least, m.gap);
        expect(isSidePassOffence(m.gap, m.kmh)).toBe(false);
      }
      expect(alongside).toBeGreaterThan(10);
      expect(least).toBeGreaterThanOrEqual(1.0);
      expect(measure(sedan, rider).ahead).toBeGreaterThan(5);
    } finally {
      world.free();
    }
  });

  it("a bus that may not cross (はみ出し禁止) stays behind; the rider yields at the edge after 8 s and stands, the bus goes by the standing rider 0.5 m or more off (rule 5 at the edge line), never a side-pass offence, and the rider rides on", () => {
    const { world, graph, ai } = trafficOn(street(9), { noOvertake: true });
    try {
      const seg = graph.segments[0];
      const bikes = ownerOf(ai, graph, 4);
      bikes.place(seg, 1, 300);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      const bus = ai.adopt({
        kind: "bus",
        seg,
        dir: 1,
        s: 250,
        speed: 6,
        pilot: { next: () => null, cruise: () => 40 / 3.6, haltAhead: () => Infinity, shiftAt: () => 0 },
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
      const busCar = (ai as unknown as Inside).cars.find((c) => c.object === bus.object)!;
      let yielded = false;
      let least = Infinity;
      let slowestYielding = Infinity;
      for (let i = 0; i < 60 * 60; i++) {
        frameOf(bikes, ai);
        const isYielding = bikes.list()[0]?.yielding === true;
        if (isYielding) yielded = true;
        if (isYielding) slowestYielding = Math.min(slowestYielding, rider.speed);
        const m = measure(busCar, rider);
        if (m.isAlongside) {
          least = Math.min(least, m.gap);
          expect(isSidePassOffence(m.gap, m.kmh)).toBe(false);
        }
        if (m.ahead > 15) break;
      }
      expect(yielded).toBe(true);
      // It stops at the edge (第27条第2項): the bus goes by a standing rider, not one riding on.
      expect(slowestYielding).toBeLessThan(1);
      expect(measure(busCar, rider).ahead).toBeGreaterThan(5);
      expect(least).toBeGreaterThanOrEqual(0.5 - 1e-6);
      for (let i = 0; i < 60 * 8; i++) frameOf(bikes, ai);
      expect(bikes.list()[0].yielding).toBe(false);
      expect(rider.speed).toBeGreaterThan(2.5);
    } finally {
      world.free();
    }
  });

  it("with no way on and a 横断歩道 25 m before the road's end: stood at its halt, it counts as at a dead end and leaves 3 s after out of view (not the 30 s of a rider held in a queue)", () => {
    const { world, graph, ai } = trafficOn(street(9), { seen: false });
    try {
      const seg = graph.segments[0];
      ai.crossings = [{ seg, s: seg.length - 25 }];
      const bikes = ownerOf(ai, graph, 3);
      bikes.place(seg, 1, seg.length - 80);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      // The focus by the road's end (nothing far): the rider leaves only for a reason of its own.
      const focus = graph.sample(seg, seg.length - 100).pos.clone();
      let stoodAt: number | null = null;
      let goneAt: number | null = null;
      let atDeadEnd = false;
      for (let i = 0; i < 60 * 60 && goneAt === null; i++) {
        bikes.update(1 / 60, focus, []);
        ai.update(1 / 60, focus, FAR_PLAYER, NORTH, 0);
        const view = bikes.list()[0];
        if (view?.atDeadEnd) atDeadEnd = true;
        if (stoodAt === null && rider.speed < 0.3 && rider.s > seg.length - 60) stoodAt = i / 60;
        if (!view) goneAt = i / 60;
      }
      expect(atDeadEnd).toBe(true);
      expect(stoodAt).not.toBeNull();
      expect(goneAt).not.toBeNull();
      expect(goneAt! - stoodAt!).toBeLessThan(6);
    } finally {
      world.free();
    }
  });

  it("with no way on, stands more than 5 m short of the 横断歩道 before the end, and the car behind goes by it (A1's hand-over)", () => {
    const { world, graph, ai } = trafficOn(street(9));
    try {
      const seg = graph.segments[0];
      const crossingAt = seg.length - 6;
      ai.crossings = [{ seg, s: crossingAt }];
      const bikes = ownerOf(ai, graph, 3);
      bikes.place(seg, 1, seg.length - 90);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      const car = ai.adopt({
        kind: "patrol",
        seg,
        dir: 1,
        s: seg.length - 130,
        speed: 25 / 3.6,
        pilot: { next: () => null, cruise: () => 30 / 3.6, haltAhead: () => Infinity, shiftAt: () => 0 },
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
      const carRecord = (ai as unknown as Inside).cars.find((c) => c.object === car.object)!;
      for (let i = 0; i < 60 * 60; i++) {
        frameOf(bikes, ai);
        const m = measure(carRecord, rider);
        if (m.isAlongside) {
          expect(m.gap).toBeGreaterThan(0);
          expect(isSidePassOffence(m.gap, m.kmh)).toBe(false);
        }
      }
      expect(rider.speed).toBeLessThan(0.1);
      expect(crossingAt - (rider.s + rider.half)).toBeGreaterThan(5);
      expect(measure(carRecord, rider).ahead).toBeGreaterThan(3);
    } finally {
      world.free();
    }
  });

  it("is taken off only from its owner's update, never inside the traffic's", () => {
    const { world, graph, ai } = trafficOn(street(9), { seen: false });
    try {
      const inner = ai as unknown as { isUpdating: boolean };
      const release = ai.release.bind(ai);
      let releases = 0;
      ai.release = (car) => {
        expect(inner.isUpdating).toBe(false);
        releases++;
        release(car);
      };
      const bikes = ownerOf(ai, graph, 2);
      bikes.place(graph.segments[0], 1, 1150);
      for (let i = 0; i < 60 * 6; i++) frameOf(bikes, ai);
      expect(releases).toBe(1);
    } finally {
      world.free();
    }
  });
});

describe("out round a parked car on the real traffic (traffic-ai.ts parks it, look() and all)", () => {
  /**
   * A 9 m street north, in 30 m pieces (the traffic parks a car on about one piece in six, by a hash
   * of its coordinates), its parked cars built with the graph; the rider is put `before` m before one, on
   * its side (riding north when the car stands west of the centreline).
   */
  function parkedStreet(before = 60, seen = true) {
    const lines: RoadLine[] = [];
    for (let y = -600; y < 600; y += 30) lines.push(road(0, y, 0, y + 30, 9));
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const graph = new RoadGraph(lines, frame);
    for (const seg of graph.segments) seg.limit = 40;
    const ai = new TrafficAI(new Scene(), world, () => 0, null);
    ai.isSeen = () => seen;
    ai.setGraph(graph, true);
    const north = graph.segments[0].pts.at(-1)!.clone().sub(graph.segments[0].pts[0]).normalize();
    const parked = ai.parkedPoses().find((p) => Math.abs(p.position.dot(north)) < 300)!;
    expect(parked).toBeDefined();
    const isWest = parked.position.x < 0;
    const way = isWest ? 1 : -1;
    const start = parked.position
      .clone()
      .addScaledVector(north, -before * way)
      .setX(0);
    const seg = graph.segments.reduce((best, s) =>
      graph.nearestOn(s, start).dist < graph.nearestOn(best, start).dist ? s : best,
    );
    const dir: 1 | -1 = (seg.pts.at(-1)!.z - seg.pts[0].z) * way * north.z > 0 ? 1 : -1;
    const coordS = graph.nearestOn(seg, start).s;
    return { world, graph, ai, parked, seg, dir, s: dir === 1 ? coordS : seg.length - coordS };
  }

  /** The gap between the rider's body and the parked car's box across, when alongside (null: not). */
  const parkedGap = (rider: AdoptedCar, parked: { position: Vector3; yaw: number }) => {
    const fwd = new Vector3(Math.sin(rider.yaw), 0, Math.cos(rider.yaw));
    const d = parked.position.clone().sub(rider.object.position);
    const ahead = d.x * fwd.x + d.z * fwd.z;
    const across = Math.abs(d.x * fwd.z - d.z * fwd.x);
    return Math.abs(ahead) < 2.15 + rider.half ? across - 0.92 - RIDER_HALF_WIDTH : null;
  };

  it("with nothing behind: gets by it (and the cars parked after it) without slowing, its body 0.4 m or more off theirs", () => {
    const { world, graph, ai, parked, seg, dir, s } = parkedStreet();
    try {
      const bikes = ownerOf(ai, graph, 6);
      expect(bikes.place(seg, dir, s)).not.toBeNull();
      const rider = adoptedOf(ai, bikes.list()[0].object);
      let least = Infinity;
      let leastSpeed = Infinity;
      for (let i = 0; i < 60 * 40; i++) {
        frameOf(bikes, ai);
        const gap = parkedGap(rider, parked);
        if (gap !== null) least = Math.min(least, gap);
        if (i > 60) leastSpeed = Math.min(leastSpeed, rider.speed);
      }
      expect(least).toBeGreaterThanOrEqual(0.4);
      expect(least).toBeLessThan(5);
      expect(rider.object.position.distanceTo(parked.position)).toBeGreaterThan(30);
      // Out in time: never slowed below its cruise for it (the traffic's look sees a parked car on the
      // rider's line, 0.9 m either side, and would stop it 2.6 m short).
      expect(leastSpeed).toBeGreaterThan(bikes.list()[0].speed - 0.05);
    } finally {
      world.free();
    }
  });

  it("with a sedan coming up behind: held at the parked car, the sedan gets by, the rider then out and past, never touching", () => {
    const { world, graph, ai, parked, seg, dir, s } = parkedStreet(26);
    try {
      const bikes = ownerOf(ai, graph, 6);
      bikes.place(seg, dir, s);
      const rider = adoptedOf(ai, bikes.list()[0].object);
      // A sedan-sized car 12 m behind the rider, its way, cruising at 25 km/h straight on along the
      // street (adopted under a stub pilot: placeCar's way on a two-way street is its serial's).
      const inside = ai as unknown as Inside;
      const travelEnd = (x: Segment, d: 1 | -1) => (d === 1 ? x.to : x.from);
      const travelStart = (x: Segment, d: 1 | -1) => (d === 1 ? x.from : x.to);
      const back = graph.segments.find(
        (x) => x !== seg && (x.to === travelStart(seg, dir) || x.from === travelStart(seg, dir)),
      )!;
      const backDir: 1 | -1 = travelEnd(back, 1) === travelStart(seg, dir) ? 1 : -1;
      const behindOn =
        s >= 12 ? { on: seg, d: dir, at: s - 12 } : { on: back, d: backDir, at: back.length - (12 - s) };
      const straightOn: CarPilot = {
        next: (_g, last, endNode, options) => {
          const x = options.find((o) => o !== last.seg);
          return x ? { seg: x, dir: x.from === endNode ? 1 : -1 } : null;
        },
        cruise: () => 25 / 3.6,
        haltAhead: () => Infinity,
        shiftAt: () => 0,
      };
      const adopted = ai.adopt({
        kind: "patrol",
        seg: behindOn.on,
        dir: behindOn.d,
        s: behindOn.at,
        speed: 25 / 3.6,
        pilot: straightOn,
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
      const sedan = inside.cars.find((c) => c.object === adopted.object)!;
      let least = Infinity;
      let held = false;
      for (let i = 0; i < 60 * 60; i++) {
        frameOf(bikes, ai);
        const gap = parkedGap(rider, parked);
        if (gap !== null) least = Math.min(least, gap);
        if (bikes.list()[0] && rider.speed < 0.1) held = true;
      }
      expect(least).toBeGreaterThanOrEqual(0.4);
      expect(rider.object.position.distanceTo(parked.position)).toBeGreaterThan(20);
      expect(sedan.object.position.distanceTo(parked.position)).toBeGreaterThan(20);
      expect(held).toBe(true);
    } finally {
      world.free();
    }
  });
});

describe("the autopilot goes by a rider (A1's kerbRiders on a real BicyclePilot)", () => {
  it("on a two-way 9 m street: within its lane, never touching, never a side-pass offence", () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = 1 / 60;
    world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 0.5, 2000).setTranslation(0, -0.5, 0));
    try {
      const graph = new RoadGraph(street(9), frame);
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
      // 40 m south of the rider, on the left half (the autopilot keeps left).
      car.teleport(at(-1.6, -120).setY(0.9), Math.PI);
      const driver = new AutoDriver();
      driver.place(car.position(), car.yaw());
      world.step();
      expect(driver.plan(drive, at(0, 550))).toBe(true);
      let least = Infinity;
      let alongside = 0;
      let passed = false;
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
        const ahead = d.x * fwd.x + d.z * fwd.z;
        const gap = Math.abs(d.x * fwd.z - d.z * fwd.x) - CAR_HALF.x - RIDER_HALF_WIDTH;
        if (Math.abs(ahead) < CAR_HALF.z + rider.half) {
          alongside++;
          least = Math.min(least, gap);
          expect(isSidePassOffence(gap, pose.speed * 3.6), `t ${t.toFixed(2)} gap ${gap.toFixed(2)}`).toBe(
            false,
          );
        }
        if (ahead < -8) passed = true;
        for (let k = 0; k < 2; k++) {
          bikes.update(1 / 60, FOCUS, [
            { position: pose.position, forward: fwd, half: 2.25, speed: pose.speed },
          ]);
          ai.update(1 / 60, FOCUS, car.position(), fwd, car.forwardSpeed());
          car.update(1 / 60, out.input);
          world.step();
        }
        if (passed) break;
      }
      expect(passed).toBe(true);
      expect(alongside).toBeGreaterThan(5);
      expect(least).toBeGreaterThan(0.5);
    } finally {
      world.free();
    }
  });
});

// ------------------------------------------------------------------ the owner's rules on a stand-in traffic

type FakeCar = {
  id: number;
  object: Group;
  vehicle: null;
  half: number;
  seg: Segment;
  dir: 1 | -1;
  s: number;
  speed: number;
  alive: boolean;
  steer: number;
  yaw: number;
  followedS: number;
  pilot: BicyclePilot;
};

/**
 * A stand-in for TrafficAI with what the owner reads and calls: adopt (a car the test moves by hand,
 * along its road on the rider's line), release, the cars (others the test adds), the parked cars,
 * the crossings, isSeen.
 */
function standIn(lines: RoadLine[]) {
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) seg.limit = 40;
  const calls: string[] = [];
  const riders: FakeCar[] = [];
  const others: Array<{ object: Group; speed: number; behind?: number }> = [];
  const parked: Array<{ position: Vector3; yaw: number; key: object }> = [];
  let ids = 1;
  const traffic = {
    crossings: [] as Array<{ seg: Segment; s: number }>,
    isSeen: () => true,
    adopt: (spec: AdoptSpec) => {
      const car: FakeCar = {
        id: ids++,
        object: spec.vehicle!.object,
        vehicle: null,
        half: 0.925,
        seg: spec.seg,
        dir: spec.dir,
        s: spec.s,
        speed: spec.speed,
        alive: true,
        steer: 0,
        yaw: 0,
        followedS: 0,
        pilot: spec.pilot as BicyclePilot,
      };
      riders.push(car);
      return car as unknown as AdoptedCar;
    },
    release: (car: AdoptedCar) => {
      calls.push("release");
      (car as unknown as FakeCar).alive = false;
    },
    forEachCar: (visit: (o: Object3D, speed: number, kind: string | null) => void) => {
      for (const r of riders) if (r.alive) visit(r.object, r.speed, "bicycle");
      for (const o of others) visit(o.object, o.speed, null);
    },
    parkedPoses: () => parked,
    positions: () => [...riders.map((r) => r.object.position), ...others.map((o) => o.object.position)],
  };
  /** Puts a fake car where its s says, on the rider's line plus its pilot's extra (or `left` m). */
  const place = (car: FakeCar, left?: number) => {
    const along = car.dir === 1 ? car.s : car.seg.length - car.s;
    const { pos, dir } = graph.sample(car.seg, along);
    if (car.dir === -1) dir.negate();
    const l = left ?? riderLeft(car.seg) + car.pilot.extraLeft;
    car.object.position.set(pos.x + dir.z * l, 0, pos.z - dir.x * l);
    car.yaw = Math.atan2(dir.x, dir.z);
    car.object.rotation.y = car.yaw;
  };
  /** A traffic car (sedan) kept `behind` m behind the rider on its lane (1.6 m left), heading its way. */
  const carBehind = (rider: FakeCar, behind: number) => {
    const entry = { object: new Group(), speed: rider.speed, behind };
    others.push(entry);
    follow(rider);
    return entry;
  };
  /** Moves the cars kept behind the rider to their places behind it. */
  const follow = (rider: FakeCar) => {
    for (const o of others) {
      if (o.behind === undefined) continue;
      place({ ...rider, s: rider.s - o.behind, object: o.object } as FakeCar, 1.6);
    }
  };
  return {
    graph,
    traffic: traffic as unknown as TrafficAI,
    raw: traffic,
    calls,
    riders,
    others,
    parked,
    place,
    carBehind,
    follow,
  };
}

/**
 * Steps the stand-in rider after each owner's frame: on along its road at `cruise` (m/s) unless its
 * halt is reached (the traffic would stop it there: here it stands), on its line; the cars kept
 * behind it follow.
 */
function standInFrames(
  bikes: Bicycles,
  t: ReturnType<typeof standIn>,
  rider: FakeCar,
  frames: number,
  cruise = 4,
  each?: (i: number) => void,
) {
  const dt = 1 / 30;
  for (let i = 0; i < frames; i++) {
    bikes.update(dt, FOCUS, []);
    const room = rider.pilot.halt - rider.half;
    rider.speed = room <= 0.05 ? 0 : cruise;
    rider.s += Math.min(rider.speed * dt, Math.max(0, room));
    t.place(rider);
    t.follow(rider);
    each?.(i);
  }
}

describe("yielding at the edge (第27条第2項, design §3.3, T1's hand-over)", () => {
  const setup = () => {
    const t = standIn(street(9, 0));
    const bikes = ownerOf(t.traffic, t.graph);
    bikes.place(t.graph.segments[0], 1, 300);
    const rider = t.riders[0];
    rider.speed = 4;
    t.place(rider);
    return { t, bikes, rider };
  };

  it("yields once followed 8 s while riding, in to the edge and stopped; rides off once nothing is within 10 m behind", () => {
    const { t, bikes, rider } = setup();
    const behind = t.carBehind(rider, 8);
    rider.followedS = 7.9;
    standInFrames(bikes, t, rider, 3);
    expect(rider.pilot.isYielding).toBe(false);
    rider.followedS = 8.1;
    standInFrames(bikes, t, rider, 3);
    expect(rider.pilot.isYielding).toBe(true);
    expect(Number.isFinite(rider.pilot.halt)).toBe(true);
    standInFrames(bikes, t, rider, 30 * 4);
    expect(rider.speed).toBe(0);
    const inBy = yieldLeft(rider.seg) - riderLeft(rider.seg);
    expect(rider.pilot.extraLeft).toBeCloseTo(inBy, 6);
    // The car goes by: gone from behind.
    t.others.splice(t.others.indexOf(behind), 1);
    standInFrames(bikes, t, rider, 3);
    expect(rider.pilot.isYielding).toBe(false);
    expect(rider.pilot.halt).toBe(Infinity);
  });

  it("not passed: rides off after 10 s standing, and does not yield again for 20 s", () => {
    const { t, bikes, rider } = setup();
    t.carBehind(rider, 6);
    rider.followedS = 9;
    standInFrames(bikes, t, rider, 30 * 4);
    expect(rider.pilot.isYielding).toBe(true);
    standInFrames(bikes, t, rider, 30 * (ROADWAY_YIELD.value.maxStandS + 1));
    expect(rider.pilot.isYielding).toBe(false);
    rider.followedS = 30;
    standInFrames(bikes, t, rider, 30 * 15);
    expect(rider.pilot.isYielding).toBe(false);
  });

  it("does not yield while standing (a red light's queue), within 20 m of a junction, nor before a 横断歩道", () => {
    const standing = setup();
    standing.rider.speed = 0;
    standing.rider.followedS = 30;
    // A car behind it as at a red light's queue.
    standing.t.carBehind(standing.rider, 7);
    let everYielded = false;
    standInFrames(standing.bikes, standing.t, standing.rider, 30, 0, () => {
      if (standing.rider.pilot.isYielding) everYielded = true;
    });
    expect(everYielded).toBe(false);

    const nearEnd = setup();
    nearEnd.rider.s = nearEnd.rider.seg.length - 15;
    nearEnd.rider.followedS = 30;
    standInFrames(nearEnd.bikes, nearEnd.t, nearEnd.rider, 3);
    expect(nearEnd.rider.pilot.isYielding).toBe(false);

    const crossing = setup();
    crossing.t.raw.crossings = [{ seg: crossing.rider.seg, s: 315 }];
    crossing.rider.followedS = 30;
    standInFrames(crossing.bikes, crossing.t, crossing.rider, 3);
    expect(crossing.rider.pilot.isYielding).toBe(false);
  });

  it("stops only where stopping lets the car by: a bus at the edge line of a two-way 9 m street, not a vehicle too wide for it", () => {
    const seg = new RoadGraph(street(9), frame).segments[0];
    expect(isYieldPassable(seg)).toBe(true);
    expect(isYieldPassable(seg, 2.2)).toBe(false);
  });

  it("rides on, followed, where even stopping at the edge would not let a bus by (a 6 m road of a 4.9 m carriageway)", () => {
    const line = {
      ...road(0, -600, 0, 600, 6),
      section: { lanes: 1, laneWidth: 1.95, shoulderL: 0.5, shoulderR: 0.5, median: 0 },
    };
    const t = standIn([line as RoadLine]);
    const seg = t.graph.segments[0];
    expect(ridesOn(seg)).toBe(true);
    expect(isYieldPassable(seg)).toBe(false);
    const bikes = ownerOf(t.traffic, t.graph);
    bikes.place(seg, 1, 300);
    const rider = t.riders[0];
    t.carBehind(rider, 8);
    rider.followedS = 20;
    standInFrames(bikes, t, rider, 30 * 3);
    expect(rider.pilot.isYielding).toBe(false);
    expect(rider.pilot.halt).toBe(Infinity);
  });

  it("does not ride off for not being passed while a car is alongside it, however long it has stood", () => {
    const { t, bikes, rider } = setup();
    const car = t.carBehind(rider, 6);
    rider.followedS = 9;
    standInFrames(bikes, t, rider, 30 * 4);
    expect(rider.pilot.isYielding).toBe(true);
    // The car comes alongside and stays there past maxStandS.
    car.behind = 0;
    standInFrames(bikes, t, rider, 30 * (ROADWAY_YIELD.value.maxStandS + 4));
    expect(rider.pilot.isYielding).toBe(true);
    // Gone by: passed.
    t.others.splice(t.others.indexOf(car), 1);
    standInFrames(bikes, t, rider, 3);
    expect(rider.pilot.isYielding).toBe(false);
  });

  it("passed with a car still 10–25 m behind: rides off but keeps to the edge until nothing is within 25 m", () => {
    const { t, bikes, rider } = setup();
    const behind = t.carBehind(rider, 6);
    rider.followedS = 9;
    standInFrames(bikes, t, rider, 30 * 4);
    expect(rider.pilot.isYielding).toBe(true);
    const inBy = rider.pilot.extraLeft;
    behind.behind = 15;
    standInFrames(bikes, t, rider, 30 * 3);
    expect(rider.pilot.isYielding).toBe(false);
    expect(rider.pilot.extraLeft).toBeCloseTo(inBy, 9);
    t.others.splice(t.others.indexOf(behind), 1);
    standInFrames(bikes, t, rider, 30 * 3);
    expect(rider.pilot.extraLeft).toBeCloseTo(0, 9);
  });
});

describe("out round a parked car, and the look behind first (第26条の2第2項)", () => {
  const setup = () => {
    const t = standIn(street(9, 0));
    const bikes = ownerOf(t.traffic, t.graph);
    bikes.place(t.graph.segments[0], 1, 300);
    const rider = t.riders[0];
    rider.speed = 4;
    t.place(rider);
    // A parked car 40 m ahead, on the rider's line (traffic-ai.ts parks 1.1 m in from the road's edge).
    const seg = rider.seg;
    const { pos, dir } = t.graph.sample(seg, 340);
    const left = seg.line.width / 2 - 1.1;
    const key = {};
    t.parked.push({ position: new Vector3(pos.x + dir.z * left, 0, pos.z - dir.x * left), yaw: 0, key });
    return { t, bikes, rider, parkedLeft: left };
  };

  it("with nothing behind: out before it, past it 0.5 m off without stopping, back to its line after", () => {
    const { t, bikes, rider, parkedLeft } = setup();
    let leastSpeed = Infinity;
    let leastGap = Infinity;
    standInFrames(bikes, t, rider, 30 * 30, 4, () => {
      leastSpeed = Math.min(leastSpeed, rider.speed);
      const isBeside = Math.abs(rider.s - 340) < 2.15 + rider.half;
      const riderRight = riderLeft(rider.seg) + rider.pilot.extraLeft;
      if (isBeside) leastGap = Math.min(leastGap, parkedLeft - 0.92 - (riderRight + RIDER_HALF_WIDTH));
    });
    expect(leastSpeed).toBeGreaterThan(3.9);
    expect(leastGap).toBeGreaterThanOrEqual(0.5 - 0.02);
    expect(rider.s).toBeGreaterThan(400);
    expect(rider.pilot.extraLeft).toBeCloseTo(0, 6);
  });

  it("with a car within 25 m behind: never moves right, waits behind it, then out once the car is gone", () => {
    const { t, bikes, rider } = setup();
    const behind = t.carBehind(rider, 15);
    let rightward = 0;
    let last = rider.pilot.extraLeft;
    standInFrames(bikes, t, rider, 30 * 20, 4, () => {
      if (rider.pilot.extraLeft < last - 1e-9) rightward++;
      last = rider.pilot.extraLeft;
    });
    expect(rightward).toBe(0);
    expect(rider.speed).toBe(0);
    expect(rider.s + rider.half).toBeLessThan(340 - 2.15);
    t.others.splice(t.others.indexOf(behind), 1);
    standInFrames(bikes, t, rider, 30 * 20);
    expect(rider.s).toBeGreaterThan(360);
  });

  it("a car coming up within 25 m while it moves out: it moves no further right, and waits behind the parked car", () => {
    const { t, bikes, rider } = setup();
    let behind: ReturnType<typeof t.carBehind> | null = null;
    let rightward = 0;
    let last = 0;
    standInFrames(bikes, t, rider, 30 * 20, 4, () => {
      if (behind && rider.pilot.extraLeft < last - 1e-9) rightward++;
      if (!behind && rider.pilot.extraLeft < -0.3) behind = t.carBehind(rider, 12);
      last = rider.pilot.extraLeft;
    });
    expect(behind).not.toBeNull();
    expect(rightward).toBe(0);
    expect(rider.speed).toBe(0);
    expect(rider.s + rider.half).toBeLessThan(340 - 2.15);
    t.others.length = 0;
    standInFrames(bikes, t, rider, 30 * 20);
    expect(rider.s).toBeGreaterThan(360);
  });

  it("looks back for the player's car, the robotaxi and the patrols as well, and to its side", () => {
    const self = new Vector3(0, 0, 0);
    const fwd = new Vector3(0, 0, 1);
    const behind = (z: number, x = -1.5, forward: Vector3 | null = fwd, speed: number | null = 5) => [
      { position: new Vector3(x, 0, z), forward, half: 2.25, speed },
    ];
    const m = ROADWAY_REAR_CHECK_M.value;
    expect(isRearClear(self, fwd, behind(-(m - 1)), m)).toBe(false);
    expect(isRearClear(self, fwd, behind(-(m + 1)), m)).toBe(true);
    expect(isRearClear(self, fwd, behind(1), m)).toBe(false);
    expect(isRearClear(self, fwd, behind(-10, -1.5, null), m)).toBe(false);
    expect(isRearClear(self, fwd, behind(-10, -1.5, new Vector3(0, 0, -1)), m)).toBe(true);
    expect(isRearClear(self, fwd, behind(-10, -6), m)).toBe(true);
    // A car standing behind comes on no more (後方から進行してくる): it does not hold the rider; one
    // standing alongside does, and one of unknown speed counts as coming.
    expect(isRearClear(self, fwd, behind(-10, -1.5, fwd, 0), m)).toBe(true);
    expect(isRearClear(self, fwd, behind(0, -1.5, fwd, 0), m)).toBe(false);
    expect(isRearClear(self, fwd, behind(-10, -1.5, fwd, null), m)).toBe(false);
    // The car a yielding rider waits to be passed by (isCarBehind): from its front, standing or not.
    const half = 0.925;
    expect(isCarBehind(self, fwd, half, behind(-10, -1.5, fwd, 0), 10)).toBe(true);
    expect(isCarBehind(self, fwd, half, behind(-10, -1.5, fwd, 5), 10)).toBe(true);
    // Its front 10.5 m behind the rider's rear (centre 13.675 m behind): not within 10 m.
    expect(isCarBehind(self, fwd, half, behind(-13.675, -1.5, fwd, 0), 10)).toBe(false);
    // Alongside (0 m: its front at or past the rider's rear), standing too; gone ahead, not.
    expect(isCarBehind(self, fwd, half, behind(0, -1.5, fwd, 0), 0)).toBe(true);
    expect(isCarBehind(self, fwd, half, behind(-4, -1.5, fwd, 0), 0)).toBe(false);
    expect(isCarBehind(self, fwd, half, behind(5, -1.5, fwd, 5), 10)).toBe(false);
    expect(sideStep(0, -1, 0.1, false)).toBe(0);
    expect(sideStep(0, -1, 0.1, true)).toBeCloseTo(-0.1, 9);
    expect(sideStep(-1, 0, 0.1, false)).toBeCloseTo(-0.9, 9);
  });
});

describe("taking a rider off", () => {
  it("frees the person, then the bike, retires the object, then releases the traffic's car; a car the traffic lost only frees", () => {
    const order: string[] = [];
    const build: BuildRider = (variant, paint, colors, humanVariant) => {
      const body = buildRider(variant, paint, colors, humanVariant)!;
      body.human.umbrella.traverse((o) => {
        if (o instanceof Mesh) o.geometry.addEventListener("dispose", () => order.push("human"));
      });
      const lamp = [...body.bike.lamps.values()][0];
      lamp.addEventListener("dispose", () => order.push("bike"));
      body.bike.object.addEventListener("dispose" as never, () => order.push("retire"));
      return body;
    };
    for (const isLost of [false, true]) {
      order.length = 0;
      const t = standIn(street(9));
      const bikes = ownerOf(t.traffic, t.graph, 1, build);
      bikes.place(t.graph.segments[0], 1, 300);
      const rider = t.riders[0];
      t.raw.release = (car: AdoptedCar) => {
        order.push("release");
        (car as unknown as FakeCar).alive = false;
      };
      if (isLost) rider.alive = false;
      else t.raw.isSeen = () => false;
      // Unseen beyond 450 m (or lost): off on the next update.
      if (!isLost) rider.object.position.set(0, 0, 500);
      bikes.update(1 / 30, FOCUS, []);
      expect(bikes.count()).toBe(0);
      const want = isLost ? ["human", "bike", "retire"] : ["human", "bike", "retire", "release"];
      expect(order.filter((x, i) => order.indexOf(x) === i)).toEqual(want);
      expect(rider.object.parent).toBeNull();
    }
  });
});
