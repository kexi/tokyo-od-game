// The roadway riders (PR B1, design .qa/realism-design/bicycles-strollers.md §3.3–§3.4, src/world/
// bicycles.ts and bicycleRide.ts): what they guarantee. With the real TrafficAI (Node's Rapier) where
// the traffic's own driving matters (the roads they ride, the signals, the cars and the autopilot going
// by), and with a stand-in traffic where the owner's rules alone are checked frame by frame (yielding,
// the step out round a parked car and the look behind before it, the disposal). Guaranteed: riders
// ride only roads a saloon gets by them on; as many as the hour and the
// rain give, none under ?traffic=full; never move right with a car within 25 m behind or alongside;
// yield only where stopping lets the car by, and ride off again when passed or not; stop at a red as
// a traffic car does; get out round a parked car, or wait behind it; are taken off in order
// (person, bike, object, then the traffic's car), never inside the traffic's update; appear from their
// own random state without moving the traffic's; and the traffic and the autopilot go by them
// without touching. (PR B3's narrow streets and the people on foot: tests/bicyclesNarrow.test.ts.) PR B2 (design §3.5): the player's car hitting a rider hard enough (the car moving
// over 1 km/h, the rider's Δv over 3 km/h) hurts its person, who lies beside the bike left lying, as
// the crowd's casualty; the rider is then neither counted nor drawn; a nudge or a standing car hurts
// nobody; and the rider's last move right is recorded with who was behind then.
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
// People built in code with the joints of human.glb (no glb loader in Node), each with one mesh of
// its own (as the umbrella is) so disposeHuman has something to free; disposeHuman is the real one.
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
import { buildActor } from "../src/game/replayActors";
import { LocalFrame } from "../src/geo/frame";
import { onLogLine } from "../src/log";
import { CAR_HALF } from "../src/physics/carBody";
import { type Blow, type Impact, massContactsFor } from "../src/physics/massContacts";
import { ADULT_KG } from "../src/physics/masses";
import { Vehicle } from "../src/physics/vehicle";
import { registerBicycleModels } from "../src/world/bicycleModel";
import {
  cruiseKmh,
  isCarBehind,
  isRearClear,
  isYieldPassable,
  nearestBehind,
  pickChoice,
  riderChoices,
  riderLeft,
  ridesOn,
  sideStep,
  yieldLeft,
  type RiderChoice,
} from "../src/world/bicycleRide";
import { Bicycles, BicyclePilot, buildRider, type BuildRider, type RiderHurt } from "../src/world/bicycles";
import { roadwayBicycleTarget, streetBicycles } from "../src/world/bicycleVolume";
import { carriagewayWidth } from "../src/world/laneChange";
import { humanColorsFor, Pedestrians } from "../src/world/pedestrians";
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
  it("rides a two-way 9 m street, a one-way one and a 4.3 m street (PR B3), not the expressway, nor a viaduct", () => {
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
    expect(ridesOn(narrow)).toBe(true);
    expect(ridesOn(expressway)).toBe(false);
    expect(ridesOn(viaduct)).toBe(false);
  });

  it("no longer needs the width (5.5 m) nor the room beside the carriageway (0.55 m each side): PR B3 rides both", () => {
    // Sections of their own: a 5.4 m road with 0.85 m beside its carriageway (a saloon gets by a rider
    // there across the centre), a 9 m one with 0.3 m. B1 rode neither.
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
    expect(ridesOn(a)).toBe(true);
    expect((9 - carriagewayWidth(b)) / 2).toBeLessThan(0.55);
    expect(ridesOn(b)).toBe(true);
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

  it("riders spawned on a grid of 9 m and 2.5 m streets only ever ride the 9 m ones, through every junction", () => {
    // A 9 m street north–south, crossed every 100 m by 2.5 m and 9 m streets in turn (no saloon gets
    // by a rider on GSI's narrowest class, 2.5 m: never ridden; B3 rides the 4.3 m ones).
    // Each piece ends at the junctions (the graph joins lines at shared end points), and the ends of
    // the 9 m cross streets are joined by a 9 m street each side, so every road has a way on.
    const lines: RoadLine[] = [];
    for (let k = -4; k < 4; k++) lines.push(road(0, k * 100, 0, (k + 1) * 100, 9));
    for (let k = -4; k <= 4; k++) {
      const width = k % 2 === 0 ? 9 : 2.5;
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
    // 1.4 s alone on main, about 3 s with the riders weighing the cars (B3), but past vitest's 5 s
    // default on the 2-core CI runner with every file in parallel (it failed the deploy of #175).
    // Why not a smaller grid or a shorter run: the riders must pass every junction shape in the 3
    // simulated minutes to show they never turn into a 2.5 m street.
  }, 30_000);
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
    // Three rings of 1,200 frames with the traffic's 34 cars: 5.6 s with four test files at once under load.
  }, 30_000);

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

// ------------------------------------------------------------------ a blow on a rider (PR B2)

/** The crowd's private counters (read for the tests only). */
type CrowdInside = { nextId: number; spawnSeed: number };

/** An impact as the mass contacts record one: the car's own speed going in and the rider's Δv (km/h). */
const blowOf = (carKmh: number, riderKmh: number): Impact => ({
  closing: carKmh / 3.6,
  carSpeed: carKmh / 3.6,
  dvCar: 0.2,
  dvOther: riderKmh / 3.6,
  energy: 400,
  carKg: 1500,
  otherKg: 80.5,
});

/** The lines logged while `run` runs, parsed. */
function logged(run: () => void): Array<Record<string, unknown>> {
  const lines: Array<Record<string, unknown>> = [];
  const stop = onLogLine((line) => lines.push(JSON.parse(line) as Record<string, unknown>));
  try {
    run();
  } finally {
    stop();
  }
  return lines;
}

/**
 * A 9 m street with the real traffic on a floor, one rider placed 300 m along it northbound (its
 * person and bike kept in `built` so the tests can listen to their disposal), the player's real car
 * and the crowd (crowd 0: nobody spawns), all on one world.
 */
function hitScene() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  world.createCollider(RAPIER.ColliderDesc.cuboid(1000, 0.5, 1000).setTranslation(0, -0.5, 0));
  const graph = new RoadGraph(street(9), frame);
  for (const seg of graph.segments) seg.limit = 40;
  const scene = new Scene();
  const ai = new TrafficAI(scene, world, () => 0, null);
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  const built: ReturnType<BuildRider>[] = [];
  const build: BuildRider = (...args) => {
    const body = buildRider(...args);
    built.push(body);
    return body;
  };
  const bikes = ownerOf(ai, graph, 1, build);
  const peds = new Pedestrians(
    scene,
    world,
    () => 0,
    () => true,
  );
  peds.crowd = 0;
  const contacts = massContactsFor(world);
  const car = new Vehicle(world);
  car.setOccupants([{ seat: "driver", kg: ADULT_KG }]);
  bikes.place(graph.segments[0], 1, 300);
  const object = bikes.list()[0].object;
  // One frame so the traffic puts it on its lane, with its body (the player's car near).
  bikes.update(1 / 60, FOCUS, []);
  ai.update(1 / 60, FOCUS, object.position.clone(), NORTH, 0);
  const body = built[0];
  if (!body) throw new Error("no rider built");
  return { world, scene, ai, bikes, peds, contacts, car, object, body, rider: adoptedOf(ai, object) };
}

/** One leg of the player's car's drive: `kmh` along the rider's way and `lateralMps` toward it. */
type Leg = { kmh: number; seconds: number; lateralMps?: number; isHeld?: boolean };

/**
 * The player's car put `behind` m behind the rider's centre (and `side` m to its right), settled on
 * its brakes, then driven leg by leg (set at each leg's start and coasting, or held each step), frame
 * by frame as main.ts runs one: the steps, the mass contacts, the blows to Bicycles.hurtByBlows with
 * the player's chassis, then (unless `isStill`: the rider stands where it is) the riders and the
 * traffic, then the crowd. The riders hurt, every blow on the rider (copied) and, for each rider taken
 * off, whether the traffic still had its car when beforeOff ran (main.ts writes traffic_contact there).
 */
function runInto(
  s: ReturnType<typeof hitScene>,
  legs: Leg[],
  o: { behind?: number; side?: number; isStill?: boolean } = {},
) {
  const { world, ai, bikes, peds, contacts, car, rider } = s;
  const yaw = rider.yaw;
  const fwd = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const right = new Vector3(-fwd.z, 0, fwd.x);
  const p = rider.object.position;
  const behind = o.behind ?? 12;
  const side = o.side ?? 0;
  car.teleport(
    new Vector3(p.x - fwd.x * behind + right.x * side, 0.9, p.z - fwd.z * behind + right.z * side),
    yaw,
  );
  const held = { throttle: 0, brake: 1, steer: 0, handbrake: false, brakeOnly: true };
  for (let i = 0; i < 60; i++) {
    car.update(1 / 60, held);
    world.step();
  }
  if (o.isStill) {
    // Standing: the traffic is not run, so its motion for the blows is set to none here (the
    // traffic's private record; it keeps the speed it was placed at otherwise, and moves away).
    const inside = ai as unknown as { cars: Array<{ object: Object3D; mass: Blow["body"] }> };
    inside.cars.find((c) => c.object === s.object)?.mass.setMotion(p.x, p.z, 0, 0, 0);
  }
  const hurt: RiderHurt[] = [];
  const touches: Impact[] = [];
  const atBeforeOff: Array<{ isAlive: boolean; isKnown: boolean }> = [];
  const riderMass = (ai as unknown as { cars: Array<{ object: Object3D; mass: Blow["body"] }> }).cars.find(
    (c) => c.object === s.object,
  )?.mass;
  const riderCollider = () => {
    const handle = riderMass ? ai.carOfMass(riderMass)?.handle : null;
    return handle === null || handle === undefined ? null : world.getCollider(handle);
  };
  let touchingSteps = 0;
  const coast = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  for (const leg of legs) {
    const lateral = leg.lateralMps ?? 0;
    const v = {
      x: (fwd.x * leg.kmh) / 3.6 - right.x * lateral,
      y: 0,
      z: (fwd.z * leg.kmh) / 3.6 - right.z * lateral,
    };
    car.body.setLinvel(v, true);
    for (let t = 0; t < leg.seconds; t += 1 / 60) {
      if (leg.isHeld) car.body.setLinvel({ ...v, y: car.body.linvel().y }, true);
      car.update(1 / 60, coast);
      world.step();
      contacts.afterStep(1 / 60);
      const blows = contacts.takeBlows();
      for (const b of blows) if (ai.carOfMass(b.body)?.object === s.object) touches.push({ ...b.impact });
      // Steps the car's chassis touches the rider's box (within 2 cm, as massContacts counts a touch).
      const box = rider.alive ? riderCollider() : null;
      let isTouching = false;
      if (box)
        world.contactPair(car.chassis, box, (m) => {
          for (let i = 0; i < m.numContacts(); i++) if (m.contactDist(i) <= 0.02) isTouching = true;
        });
      if (isTouching) touchingSteps++;
      hurt.push(
        ...bikes.hurtByBlows(blows, car.chassis, peds, (handle) =>
          atBeforeOff.push({ isAlive: rider.alive, isKnown: ai.contactInfo(handle) !== null }),
        ),
      );
      if (!o.isStill) {
        bikes.update(1 / 60, FOCUS, []);
        ai.update(1 / 60, FOCUS, car.position(), fwd, car.forwardSpeed());
      }
      peds.update(1 / 60, FOCUS, car.position(), 0, fwd);
    }
  }
  return { hurt, touches, atBeforeOff, touchingSteps };
}

/** Into the rider from behind at `kmh`, coasting for 4 s (the rider riding). */
const rearInto = (s: ReturnType<typeof hitScene>, kmh: number) => runInto(s, [{ kmh, seconds: 4 }]).hurt;

/** The car's front 5 cm behind the standing rider's rear (centre to centre). */
const touchingBehind = (s: ReturnType<typeof hitScene>) =>
  (s.car.chassis.halfExtents()?.z ?? 2.15) + s.rider.half + 0.05;

describe("the player's car hits a roadway rider (PR B2, design §3.5: the user's decision, an injury)", () => {
  it("running into it from behind at 35 km/h: its person lies hurt where it was, an injury by the pedestrians' rule, logged before the release", () => {
    const s = hitScene();
    let run: ReturnType<typeof runInto> | null = null;
    const lines = logged(() => {
      run = runInto(s, [{ kmh: 35, seconds: 4 }]);
    });
    const { hurt: hits, atBeforeOff } = run as unknown as ReturnType<typeof runInto>;
    expect(hits.length).toBe(1);
    // traffic_contact's moment (main.ts): the traffic still has the car.
    expect(atBeforeOff).toEqual([{ isAlive: true, isKnown: true }]);
    const [hit] = hits;
    expect(hit.judged.isAccident).toBe(true);
    expect(hit.judged.carKmh).toBeGreaterThan(1);
    expect(hit.judged.victimKmh).toBeGreaterThan(3);
    const casualty = hit.casualty;
    if (!casualty) throw new Error("no casualty");
    expect(casualty.state).toBe("injured");
    expect(s.peds.list).toEqual([casualty]);
    // Where the rider was (its object kept its last place), the person the rider's own.
    expect(casualty.object.position.distanceTo(s.object.position)).toBeLessThan(0.01);
    expect(casualty.model).toBe(s.body?.human);
    expect(casualty.model.root.parent).toBe(casualty.object);
    expect(casualty.object.parent).toBe(s.scene);
    // Hurt people have no body: nothing more to hit (main.ts books one accident).
    expect(casualty.body).toBeNull();
    const events = lines.map((l) => l.event);
    const injured = lines.find((l) => l.event === "roadway_cyclist_injured");
    expect(injured).toMatchObject({
      pedestrianId: casualty.profile.id,
      otherDeltaVKmh: Math.round(hit.impact.dvOther * 36) / 10,
      otherMassKg: Math.round(hit.impact.otherKg),
    });
    expect(lines.find((l) => l.event === "bicycle_released")).toMatchObject({ reason: "casualty" });
    expect(events.indexOf("roadway_cyclist_injured")).toBeLessThan(events.indexOf("bicycle_released"));
  });

  it("leaves its bike lying beside the person, in the scene on its own, with no body; it moves with the world and goes with them", () => {
    const s = hitScene();
    const colliders = () => {
      let n = 0;
      s.world.forEachCollider(() => n++);
      return n;
    };
    const collidersBefore = colliders();
    const [hit] = rearInto(s, 35);
    const casualty = hit?.casualty;
    const bike = casualty?.bike;
    if (!casualty || !bike) throw new Error("no bike left");
    expect(bike.model).toBe(s.body?.bike);
    expect(bike.mode).toBe("down");
    expect(bike.model.rider).toBeNull();
    expect(bike.model.object).not.toBe(s.object);
    expect(bike.model.object.parent).toBe(s.scene);
    // Half a metre to the person's left (the kerb's side), on its left side away from them, along the
    // way the rider rode; the person out of the riding lean.
    expect(casualty.heading).toBe(s.rider.yaw);
    expect(bike.model.object.rotation.y).toBeCloseTo(s.rider.yaw, 9);
    expect(bike.model.tilt.rotation.z).toBeCloseTo(-Math.PI / 2, 6);
    const offset = bike.model.object.position.clone().sub(casualty.object.position);
    const leftOf = new Vector3(Math.cos(s.rider.yaw), 0, -Math.sin(s.rider.yaw));
    expect(offset.dot(leftOf)).toBeCloseTo(0.5, 3);
    expect(offset.length()).toBeCloseTo(0.5, 3);
    expect(casualty.model.body.rotation.x).toBe(0);
    // The autopilot sees it; the cars go over it (no collider of its own, as P1's).
    expect(s.peds.obstaclePoints()).toEqual(expect.arrayContaining([...bike.ends]));
    // The rider's box went with the release, and nothing came in its place.
    expect(colliders()).toBe(collidersBefore - 1);
    const before = bike.model.object.position.clone();
    s.peds.transform((v) => v.add(new Vector3(5, 0, -3)), 0);
    expect(bike.model.object.position.toArray()).toEqual(before.add(new Vector3(5, 0, -3)).toArray());
    s.peds.rescue(casualty);
    expect(bike.model.object.parent).toBeNull();
    expect(casualty.object.parent).toBeNull();
    expect(s.peds.list).toEqual([]);
  });

  it("is then neither counted nor drawn: off the riders and the traffic, its object retired, its person and bike not freed", () => {
    const s = hitScene();
    const freed: string[] = [];
    s.body?.human.umbrella.traverse((o) => {
      if (o instanceof Mesh) o.geometry.addEventListener("dispose", () => freed.push("human"));
    });
    for (const m of s.body?.bike.lamps.values() ?? [])
      m.addEventListener("dispose", () => freed.push("bike"));
    const [hit] = rearInto(s, 35);
    expect(hit?.casualty).not.toBeNull();
    expect(s.bikes.count()).toBe(0);
    expect(s.bikes.list()).toEqual([]);
    expect(s.bikes.isRider(s.object)).toBe(false);
    expect(s.rider.alive).toBe(false);
    expect(s.ai.objects()).not.toContain(s.object);
    const kinds: Array<string | null> = [];
    s.ai.forEachCar((_o, _speed, kind) => kinds.push(kind));
    expect(kinds).not.toContain("bicycle");
    expect(s.ai.counts().adopted).toBe(0);
    expect(s.object.parent).toBeNull();
    // The replay of the last minutes clones what it recorded when it plays: the rider's object still
    // clones to a bike with its person (a copy: the bike itself lies by the casualty).
    const copy = s.object.clone(true);
    const names: string[] = [];
    let hasPerson = false;
    copy.traverse((o) => {
      names.push(o.name);
      if (o instanceof Mesh && o.geometry.type === "BoxGeometry") hasPerson = true;
    });
    expect(names.some((n) => /^(City|Sport)Steer$/.test(n))).toBe(true);
    expect(hasPerson).toBe(true);
    // What the replay records (traffic.objects() and the crowd's): the person, as a person on foot.
    const desc = hit?.casualty?.object.userData.replay;
    expect(desc).toMatchObject({ type: "human", height: 1, variant: hit?.casualty?.profile.id });
    expect(desc.bicycle).toBeUndefined();
    expect(freed).toEqual([]);
    // Frames on: nothing comes back, nothing is freed.
    for (let i = 0; i < 60; i++) {
      s.bikes.update(1 / 60, FOCUS, []);
      s.ai.update(1 / 60, FOCUS, FAR_PLAYER, NORTH, 0);
    }
    expect(s.bikes.count()).toBe(0);
    expect(freed).toEqual([]);
  });

  it("hurts nobody when the rider's Δv is 3 km/h or under, or the car stands (1 km/h or under): the rider rides on", () => {
    for (const [carKmh, riderKmh] of [
      [30, 3],
      [30, 2.9],
      [1, 12],
      [0.4, 2],
    ]) {
      const s = hitScene();
      const lines = logged(() => {
        const { judged, casualty } = s.bikes.hurt(s.object, blowOf(carKmh, riderKmh), s.peds);
        expect(judged.isAccident, `${carKmh} km/h, Δv ${riderKmh}`).toBe(false);
        expect(casualty).toBeNull();
      });
      expect(s.bikes.count()).toBe(1);
      expect(s.rider.alive).toBe(true);
      expect(s.object.parent).toBe(s.scene);
      expect(s.peds.list).toEqual([]);
      expect(lines.map((l) => l.event)).not.toContain("roadway_cyclist_injured");
    }
    // Just over both lines: hurt.
    const s = hitScene();
    expect(s.bikes.hurt(s.object, blowOf(1.1, 3.1), s.peds).casualty?.state).toBe("injured");
    expect(s.bikes.count()).toBe(0);
  });

  it("a light touch hurts nobody: from behind at a closing 0.3, 0.5 and 0.8 km/h, and a scrape along its side at 30 km/h closing 0.25 m/s", () => {
    for (const kmh of [0.3, 0.5, 0.8]) {
      const s = hitScene();
      const run = runInto(s, [{ kmh, seconds: 1.5, isHeld: true }], {
        behind: touchingBehind(s),
        isStill: true,
      });
      // They did touch (the car pressed on it for a while), and it hurt nobody.
      expect(run.touchingSteps, `${kmh} km/h`).toBeGreaterThan(10);
      expect(run.hurt, `${kmh} km/h`).toEqual([]);
      // No blow on it, or none that hurts (a real exchange's Δv, not one made from the car's speed).
      for (const touch of run.touches) expect(touch.dvOther * 3.6).toBeLessThanOrEqual(3);
      expect(s.bikes.count()).toBe(1);
      expect(s.peds.list).toEqual([]);
    }
    const s = hitScene();
    // Alongside on its right, 3 cm off, its centre a metre behind the rider's: the side meets it.
    const side = (s.car.chassis.halfExtents()?.x ?? 0.92) + RIDER_HALF_WIDTH + 0.03;
    const run = runInto(s, [{ kmh: 30, lateralMps: 0.25, seconds: 0.8, isHeld: true }], {
      behind: 1,
      side,
      isStill: true,
    });
    expect(run.touchingSteps).toBeGreaterThan(5);
    for (const touch of run.touches) expect(touch.dvOther * 3.6).toBeLessThanOrEqual(3);
    expect(run.hurt).toEqual([]);
    expect(s.bikes.count()).toBe(1);
    expect(s.peds.list).toEqual([]);
  });

  it("a hard blow always hurts: into the standing rider from behind at 10, 20 and 35 km/h", () => {
    for (const kmh of [10, 20, 35]) {
      const s = hitScene();
      const run = runInto(s, [{ kmh, seconds: 1.5 }], { behind: touchingBehind(s) + 1, isStill: true });
      expect(run.hurt.length, `${kmh} km/h`).toBe(1);
      expect(run.hurt[0].judged.victimKmh).toBeGreaterThan(3);
      expect(run.hurt[0].casualty.state).toBe("injured");
      expect(s.bikes.count()).toBe(0);
    }
  });

  it("a nudge does not hold off the hard blow a second later (no cooldown on the blows)", () => {
    const s = hitScene();
    const run = runInto(
      s,
      [
        { kmh: 1.5, seconds: 0.5, isHeld: true },
        { kmh: -4, seconds: 0.4, isHeld: true },
        { kmh: 30, seconds: 0.6 },
      ],
      { behind: touchingBehind(s), isStill: true },
    );
    // The nudge: a blow whose Δv hurts nobody; then the hard one, within 1.5 s of it.
    expect(run.touches.length).toBeGreaterThanOrEqual(2);
    expect(run.touches[0].dvOther * 3.6).toBeLessThanOrEqual(3);
    expect(run.hurt.length).toBe(1);
    expect(run.hurt[0].judged.victimKmh).toBeGreaterThan(20);
    // beforeOff (main.ts: traffic_contact and the contact event's cooldown) only for the hard one: the
    // nudge's contact event stays free to be judged as a vehicle blow.
    expect(run.atBeforeOff.length).toBe(1);
  });

  it("only the player's car's blows count, and only on a rider the traffic still drives", () => {
    const s = hitScene();
    const mass = (s.ai as unknown as { cars: Array<{ object: Object3D; mass: Blow["body"] }> }).cars.find(
      (c) => c.object === s.object,
    )?.mass;
    if (!mass) throw new Error("no rider mass");
    const other = s.world.createCollider(RAPIER.ColliderDesc.ball(0.5));
    const hard = blowOf(30, 20);
    expect(s.bikes.hurtByBlows([{ car: other, body: mass, impact: hard }], s.car.chassis, s.peds)).toEqual(
      [],
    );
    expect(s.bikes.count()).toBe(1);
    // A car the traffic lost (alive false) has no body to be hit: nothing happens to it.
    (s.rider as unknown as { alive: boolean }).alive = false;
    expect(s.bikes.hurt(s.object, hard, s.peds).casualty).toBeNull();
    expect(s.peds.list).toEqual([]);
    (s.rider as unknown as { alive: boolean }).alive = true;
    const hit = s.bikes.hurtByBlows(
      [{ car: s.car.chassis, body: mass, impact: hard }],
      s.car.chassis,
      s.peds,
    );
    expect(hit.length).toBe(1);
  });

  it("a hard blow on a traffic car that is no rider (a sedan of the traffic's own) is not the riders': no beforeOff, nobody hurt", () => {
    const s = hitScene();
    s.ai.placeCar(s.rider.seg, 280, 8);
    // placeCar puts it on the next update.
    s.ai.update(1 / 60, FOCUS, s.object.position.clone(), NORTH, 0);
    const inside = s.ai as unknown as { cars: Array<{ object: Object3D; mass: Blow["body"] }> };
    const sedan = inside.cars.find((c) => c.object !== s.object);
    if (!sedan) throw new Error("no sedan placed");
    // 20 m behind the rider, near the player's car: it has a body that could have been hit.
    expect(s.ai.carOfMass(sedan.mass)?.handle ?? null).not.toBeNull();
    const offs: number[] = [];
    const hit = s.bikes.hurtByBlows(
      [{ car: s.car.chassis, body: sedan.mass, impact: blowOf(30, 20) }],
      s.car.chassis,
      s.peds,
      (handle) => offs.push(handle),
    );
    expect(hit).toEqual([]);
    expect(offs).toEqual([]);
    expect(s.ai.objects()).toContain(sedan.object);
    expect(s.bikes.count()).toBe(1);
    expect(s.peds.list).toEqual([]);
  });

  it("a casualty with no bike handed over lies out of the riding lean, facing its way", () => {
    const s = hitScene();
    const human = s.body?.human;
    if (!human) throw new Error("no person");
    expect(human.body.rotation.x).not.toBe(0);
    const p = s.peds.addCasualty({
      at: new Vector3(1, 0, 2),
      heading: 0.7,
      colors: humanColorsFor(5),
      profileId: 5,
      human,
    });
    expect(p.model.body.rotation.x).toBe(0);
    expect(p.heading).toBe(0.7);
    expect(p.bike).toBeUndefined();
    expect(p.model.root.parent).toBe(p.object);
  });

  it("a casualty does not move the crowd's ids nor its spawn sequence", () => {
    const s = hitScene();
    const inside = () => {
      const c = s.peds as unknown as CrowdInside;
      return { nextId: c.nextId, spawnSeed: c.spawnSeed };
    };
    const before = inside();
    s.bikes.hurt(s.object, blowOf(30, 20), s.peds);
    expect(s.peds.list.length).toBe(1);
    expect(inside()).toEqual(before);
  });

  it("a saved clip draws the rider on its bike and the casualty as a person (buildActor)", () => {
    const s = hitScene();
    const stem = (o: Object3D) => {
      const names: string[] = [];
      o.traverse((x) => names.push(x.name));
      return names;
    };
    const isHuman = (o: Object3D) => {
      let found = false;
      o.traverse((x) => {
        if (x instanceof Mesh && x.geometry.type === "BoxGeometry") found = true;
      });
      return found;
    };
    const rider = buildActor(s.object.userData.replay);
    if (!rider) throw new Error("no rider built");
    expect(stem(rider).some((n) => /^(City|Sport)Steer$/.test(n))).toBe(true);
    expect(isHuman(rider)).toBe(true);
    const casualty = s.bikes.hurt(s.object, blowOf(30, 20), s.peds).casualty;
    const person = casualty && buildActor(casualty.object.userData.replay);
    if (!person) throw new Error("no person built");
    expect(stem(person).some((n) => n.endsWith("Steer"))).toBe(false);
    expect(isHuman(person)).toBe(true);
  });
});

describe("the record of a rider's last move right (L1's and B2's hand-over: the 25 m look behind)", () => {
  const setup = (behind: number | null) => {
    const t = standIn(street(9, 0));
    const bikes = ownerOf(t.traffic, t.graph);
    bikes.place(t.graph.segments[0], 1, 300);
    const rider = t.riders[0];
    rider.speed = 4;
    t.place(rider);
    if (behind !== null) t.carBehind(rider, behind);
    const seg = rider.seg;
    const { pos, dir } = t.graph.sample(seg, 340);
    const left = seg.line.width / 2 - 1.1;
    t.parked.push({ position: new Vector3(pos.x + dir.z * left, 0, pos.z - dir.x * left), yaw: 0, key: {} });
    const peds = new Pedestrians(
      new Scene(),
      new RAPIER.World({ x: 0, y: 0, z: 0 }),
      () => 0,
      () => true,
    );
    return { t, bikes, rider, peds };
  };
  const injuredLine = (s: ReturnType<typeof setup>) =>
    logged(() => s.bikes.hurt(s.rider.object, blowOf(30, 20), s.peds)).find(
      (l) => l.event === "roadway_cyclist_injured",
    );

  it("out round a parked car with a car 40 m behind: when it began, that car's gap to its rear and its speed", () => {
    const s = setup(40);
    standInFrames(s.bikes, s.t, s.rider, 6 * 30);
    const line = injuredLine(s);
    const half = halfLengthOf(null);
    expect(line?.movedRightAgoS).toBeGreaterThan(0);
    expect(line?.rearGapAtMoveM).toBeCloseTo(40 - half - s.rider.half, 0);
    expect(line?.rearKmhAtMove).toBeCloseTo(4 * 3.6, 1);
    expect(nearestBehind(new Vector3(), NORTH, 0.925, [], 60)).toBeNull();
  });

  it("takes the nearest road user its way behind, standing too, and only within 4.5 m right, 1.5 m left, 3 m up and 60 m back", () => {
    const user = (
      x: number,
      z: number,
      o: { y?: number; heading?: Vector3 | null; speed?: number | null } = {},
    ) => ({
      position: new Vector3(x, o.y ?? 0, z),
      forward: o.heading === undefined ? NORTH : o.heading,
      half: 2.25,
      speed: o.speed === undefined ? 5 : o.speed,
    });
    const at = (users: ReturnType<typeof user>[]) => nearestBehind(new Vector3(), NORTH, 0.925, users, 60);
    // Two behind: the nearer, a standing one (its front 10 − 2.25 − 0.925 m from the rider's rear).
    expect(at([user(-1, -10, { speed: 0 }), user(0, -20)])).toEqual({ gapM: 10 - 2.25 - 0.925, speed: 0 });
    expect(at([user(0, -10, { speed: null, heading: null })])?.speed).toBeNull();
    // Each one alone is not it: coming the other way, 5 m right, 2 m left, 4 m up, ahead, too far back.
    for (const u of [
      user(0, -10, { heading: new Vector3(0, 0, -1) }),
      user(-5, -10),
      user(2, -10),
      user(0, -10, { y: 4 }),
      user(0, 4),
      user(0, -64),
    ])
      expect(at([u]), JSON.stringify(u.position)).toBeNull();
    // Alongside counts (a negative gap).
    expect(at([user(-1.6, 0)])?.gapM).toBeLessThan(0);
  });

  it("with nothing behind: when it began, and no one behind; never moved right: all null", () => {
    const s = setup(null);
    standInFrames(s.bikes, s.t, s.rider, 6 * 30);
    const line = injuredLine(s);
    expect(line?.movedRightAgoS).toBeGreaterThan(0);
    expect(line?.rearGapAtMoveM).toBeNull();
    expect(line?.rearKmhAtMove).toBeNull();
    const still = setup(40);
    expect(injuredLine(still)).toMatchObject({
      movedRightAgoS: null,
      rearGapAtMoveM: null,
      rearKmhAtMove: null,
    });
  });
});
