import RAPIER from "@dimforge/rapier3d-compat";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BufferGeometry, Group, Mesh, MeshStandardMaterial, type Object3D, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";

// The real physics car, without its glTF body (loaded by the browser): wheels and lamps only.
vi.mock("../src/game/carModel", () => ({
  WHEEL_RADIUS: 0.36,
  createCarModel: () => {
    const wheels = [0, 1, 2, 3].map(() => new Group().add(new Group()));
    return { root: new Group(), wheels, headlights: [], setLights: () => {} };
  },
}));

// People built in code with the joints of human.glb (no glb loader in Node), each with one mesh of
// its own (as the umbrella is) so disposeHuman has something to free; animateHuman and disposeHuman
// are the real ones.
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

import { judgePedestrianBlow } from "../src/game/pedestrianBlow";
import { massContactsFor } from "../src/physics/massContacts";
import { ADULT_KG, VEHICLE_SPECS } from "../src/physics/masses";
import { Vehicle } from "../src/physics/vehicle";
import { LocalFrame } from "../src/geo/frame";
import { BICYCLE_BOX, RIDER_LIMBS, registerBicycleModels, steeredGrip } from "../src/world/bicycleModel";
import {
  allBicycleShapeAt,
  pavementBicycleCapAt,
  pavementBicycleShareOfCrowd,
  streetBicycles,
} from "../src/world/bicycleVolume";
import { blendedBase, RAIN_SHARE } from "../src/world/crowdVolume";
import {
  allowsPavementCycling,
  type Pedestrian,
  Pedestrians,
  riderLine,
  ridesOn,
} from "../src/world/pedestrians";
import { ALWAYS } from "../src/world/ruleTime";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { SidewalkNetwork, type Walk } from "../src/world/sidewalks";
import {
  PAVEMENT_BICYCLE_PAINTS,
  PAVEMENT_BICYCLE_SLOW,
  PAVEMENT_BICYCLE_SPEED,
  PAVEMENT_BICYCLE_STOP_AHEAD,
  PAVEMENT_BICYCLE_WAIT_S,
  STREET_LIFE_ASSUMPTIONS,
} from "../src/world/streetLifeAssumptions";
import { volumeAtHour } from "../src/world/trafficVolume";

const ROOT = join(import.meta.dirname, "..");
const DT = 1 / 30;
const RIDE = PAVEMENT_BICYCLE_SPEED.value;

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

// ------------------------------------------------------------------ a street with an 81 stretch

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const road = (x0: number, y0: number, x1: number, y1: number, width: number): RoadLine => ({
  coords: [139.76 + x0 * LON, 35.68 + y0 * LAT, 139.76 + x1 * LON, 35.68 + y1 * LAT],
  width,
  oneway: 0,
  kind: "local",
});
/** A point `x` m east and `y` m north of the junction (local frame). */
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);

/**
 * A crossroads of 12 m streets 100 m each way; only the southern arm carries JARTIC 81
 * 普通自転車歩道通行可 (or `narrow`: that arm is a 4.3 m street without a pavement, 81 or not). With
 * `isBuiltUp`, nothing beside the carriageways is open ground, so everyone walks its very edge
 * (sidewalks.ts besideCarriageway: half the width − 0.2 m).
 */
function crossroads(narrow = false, isBuiltUp = false) {
  const graph = new RoadGraph(
    [
      road(0, -100, 0, 0, narrow ? 4.3 : 12),
      road(0, 0, 0, 100, 12),
      road(0, 0, 100, 0, 12),
      road(0, 0, -100, 0, 12),
    ],
    frame,
  );
  const mid = at(0, -50);
  const south = graph.segments.reduce((best, s) => (dist(s, mid) < dist(best, mid) ? s : best));
  south.rules = [{ code: 81, time: ALWAYS }];
  const net = new SidewalkNetwork(
    graph,
    [],
    () => true,
    () => !isBuiltUp,
  );
  return { graph, net, south };
}
const dist = (s: Segment, p: Vector3) => Math.min(...s.pts.map((q) => q.distanceTo(p)));

/** Pedestrians on open, flat ground in a real physics world, with nobody but those a test puts there. */
function street(net: SidewalkNetwork | null = null, world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })) {
  const scene = new Scene();
  const peds = new Pedestrians(
    scene,
    world,
    () => 0,
    () => true,
  );
  peds.crowd = 0;
  // Nobody taken off for being over a crowd of 0 (the tests run for longer than trimDelayS).
  peds.trimsToCrowd = false;
  if (net) peds.setNetwork(net);
  return { peds, scene, world };
}

type Insides = {
  spawnSeed: number;
  nextId: number;
  spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
};
const insides = (peds: Pedestrians) => peds as unknown as Insides;
const FOCUS = new Vector3(0, 0, 0);
const frameOf = (peds: Pedestrians, dt = DT) => peds.update(dt, FOCUS, FOCUS, 0, new Vector3(0, 0, 1));

/** Someone spawned on the walk found at `spot` (as fill() does), heading along it (`dir`). */
function spawnOn(peds: Pedestrians, net: SidewalkNetwork, spot: Vector3, dir: 1 | -1 = 1): Pedestrian {
  const id = insides(peds).nextId;
  const walk = net.attach(spot, id);
  if (!walk) throw new Error("no street");
  walk.dir = dir;
  const pos = net.point(walk.seg, walk.s, walk.side, walk.lateral);
  const heading = Math.atan2(
    net.graph.sample(walk.seg, walk.s).dir.x,
    net.graph.sample(walk.seg, walk.s).dir.z,
  );
  const p = insides(peds).spawn(pos, dir === 1 ? heading : heading + Math.PI, false, walk);
  p.walk = walk;
  return p;
}

/** A rider on the 81 arm's east pavement, 60 m south of the junction, riding north (toward it). */
function rider(peds: Pedestrians, net: SidewalkNetwork, y = -60): Pedestrian {
  peds.pavementBikeShare = () => 1;
  peds.pavementBikeMax = 99;
  const p = spawnOn(peds, net, at(8, y), 1);
  expect(p.bike?.mode).toBe("ride");
  return p;
}

/** Lateral distance (m) of a point from the north–south street's centreline (x = 0). */
const fromCentre = (p: Vector3) => Math.abs(p.x - at(0, p.z).x);

// ------------------------------------------------------------------ tests

/** The crowd of a town whose residents are its daytime crowd (the base does not move with the hour). */
const steadyCrowd = (h: number, raining: boolean) =>
  blendedBase(20_000, 20_000, h) * volumeAtHour(h) * (raining ? RAIN_SHARE : 1);
/** The pavement riders drawn from that crowd (in proportion: the 81 share of it left out). */
const steadyRiders = (h: number, raining: boolean) =>
  steadyCrowd(h, raining) * pavementBicycleShareOfCrowd(h, raining);

/** The crossroads' network with JARTIC 81 on every street. */
function everyStreet81(): SidewalkNetwork {
  const { net, graph } = crossroads();
  for (const s of graph.segments) s.rules = [{ code: 81, time: ALWAYS }];
  return net;
}

describe("the pavement cyclists' numbers (bicycleVolume.ts)", () => {
  it("does not count the hour and the rain twice: crowd × chance follows the bicycles' shape × 0.65", () => {
    // Only the crowd's activity (volumeAtHour) and rain are left in a steady town's crowd.
    const at8 = steadyRiders(8, false);
    for (let h = 0; h < 24; h += 0.5)
      for (const raining of [false, true]) {
        const want = allBicycleShapeAt(h) * (raining ? 0.65 : 1);
        expect(steadyRiders(h, raining) / at8, `${h} ${raining}`).toBeCloseTo(want, 6);
      }
  });

  it("is 0.2 at 8:00 in fine weather, as the design's share, and never above 1", () => {
    expect(pavementBicycleShareOfCrowd(8, false)).toBeCloseTo(0.2, 10);
    for (let h = 0; h < 24; h += 0.25) expect(pavementBicycleShareOfCrowd(h, true)).toBeLessThanOrEqual(1);
  });

  it("caps at 2 / 3 / 4 at 8:00, 1 at 22:00, and none from 0:00 to 5:00", () => {
    expect([0.5, 1, 1.4].map((k) => pavementBicycleCapAt(k, 8))).toEqual([2, 3, 4]);
    expect([0.5, 1, 1.4].map((k) => pavementBicycleCapAt(k, 22))).toEqual([1, 1, 1]);
    for (let h = 0; h <= 5; h += 0.25)
      expect(
        [0.5, 1, 1.4].map((k) => pavementBicycleCapAt(k, h)),
        `${h}`,
      ).toEqual([0, 0, 0]);
  });

  it("gives no chance and no cap under ?traffic=full, and the corrected ones without it", () => {
    const ms = Date.UTC(2026, 11, 4, 3, 0); // 12:00 JST
    const input = { ms, raining: true, maxCars: 34, crowdScale: 1.4 };
    expect(streetBicycles({ ...input, isFullTraffic: true })).toMatchObject({
      pavementChance: 0,
      pavementCap: 0,
    });
    expect(streetBicycles({ ...input, isFullTraffic: false })).toMatchObject({
      pavementChance: pavementBicycleShareOfCrowd(12, true),
      pavementCap: pavementBicycleCapAt(1.4, 12),
    });
  });

  it("says of every assumption that it is unverified, and why (the pavementBicycles group is there)", () => {
    expect(Object.keys(STREET_LIFE_ASSUMPTIONS)).toContain("pavementBicycles");
    for (const [name, entry] of Object.entries(STREET_LIFE_ASSUMPTIONS.pavementBicycles)) {
      expect(entry.verified, name).toBe(false);
      expect(entry.reason.length, name).toBeGreaterThan(10);
    }
    // Few paints: bicycleModel.ts keeps a material per paint and variant for good.
    expect(PAVEMENT_BICYCLE_PAINTS.value.length).toBeLessThanOrEqual(4);
  });
});

describe("who rides (only on a JARTIC 81 pavement)", () => {
  it("rides on the 81 street's pavement, and nobody rides on the street without 81", () => {
    const { net, south, graph } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net);
    expect(allowsPavementCycling(south)).toBe(true);
    expect(p.walk?.seg).toBe(south);
    // The northern arm has no 81: someone spawned there at a share of 1 has no bike.
    const north = spawnOn(peds, net, at(8, 60));
    expect(north.walk?.seg).not.toBe(south);
    expect(allowsPavementCycling(north.walk?.seg as Segment)).toBe(false);
    expect(north.bike).toBeUndefined();
    expect(graph.segments.filter(allowsPavementCycling)).toEqual([south]);
  });

  it("does not ride where an 81 street has no pavement (a 4.3 m street's edge is not a pavement)", () => {
    const { net, south } = crossroads(true);
    const { peds } = street(net);
    peds.pavementBikeShare = () => 1;
    peds.pavementBikeMax = 99;
    const p = spawnOn(peds, net, at(3, -60));
    expect(p.walk?.seg).toBe(south);
    expect(p.walk && ridesOn(south, p.walk.side, p.walk.lateral)).toBe(false);
    expect(p.bike).toBeUndefined();
  });

  it("rides only on the pavement a one-sided 81 covers (the rule's side, as Walk.side), not across the street", () => {
    const { net, south } = crossroads();
    const eastSide = net.attach(at(8, -60), 0)?.side;
    if (eastSide === undefined) throw new Error("no street");
    south.rules = [{ code: 81, time: ALWAYS, side: eastSide }];
    const { peds } = street(net);
    peds.pavementBikeShare = () => 1;
    peds.pavementBikeMax = 99;
    const east = spawnOn(peds, net, at(8, -60));
    const west = spawnOn(peds, net, at(-8, -60));
    expect([east.walk?.seg, west.walk?.seg]).toEqual([south, south]);
    expect(west.walk?.side).toBe(-eastSide);
    expect(east.bike?.mode).toBe("ride");
    expect(west.bike).toBeUndefined();
    // The street still carries 81 (for whatever reads it whole); the side is ridesOn's.
    expect(allowsPavementCycling(south)).toBe(true);
  });

  it("gets off and pushes when the street's 81 turns out to cover the other pavement (decided again)", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net);
    const side = p.walk?.side;
    if (side === undefined) throw new Error("no walk");
    // The same streets built again, the 81 on the rider's own side: they ride on.
    const same = crossroads();
    same.south.rules = [{ code: 81, time: ALWAYS, side }];
    peds.setNetwork(same.net);
    frameOf(peds);
    expect(p.bike?.mode).toBe("ride");
    const other = crossroads();
    other.south.rules = [{ code: 81, time: ALWAYS, side: side === 1 ? -1 : 1 }];
    peds.setNetwork(other.net);
    frameOf(peds);
    expect(p.walk?.seg.id).toBe(other.south.id);
    expect(p.bike?.mode).toBe("push");
  });

  it("has nobody riding while the share is null (tests, tools, ?traffic=full) or the cap is reached", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    peds.pavementBikeMax = 99;
    expect(spawnOn(peds, net, at(8, -60)).bike).toBeUndefined();
    peds.pavementBikeShare = () => 1;
    peds.pavementBikeMax = 1;
    expect(spawnOn(peds, net, at(8, -50)).bike).toBeDefined();
    expect(spawnOn(peds, net, at(8, -40)).bike).toBeUndefined();
    expect(peds.pavementBikes()).toBe(1);
  });

  it("decides again on a new road network, even where its segment ids repeat the old ones'", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net);
    frameOf(peds);
    // The same streets built again (the same ids), the 81 gone from them.
    const rebuilt = crossroads();
    rebuilt.south.rules = [];
    peds.setNetwork(rebuilt.net);
    frameOf(peds);
    expect(p.walk?.seg.id).toBe(rebuilt.south.id);
    expect(p.bike?.mode).toBe("push");
  });

  it("gets off and pushes on the street beyond the 81 stretch, and never rides on one without 81", () => {
    const { net, south } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net);
    const bike = p.bike;
    if (!bike) throw new Error("no bike");
    let pushedOff81 = false;
    for (let t = 0; t < 90; t += DT) {
      frameOf(peds);
      const w = p.walk;
      const isOnAStreet = w !== null && w.leg === null;
      const isOff81 = isOnAStreet && !allowsPavementCycling(w.seg);
      if (isOff81) expect(bike.mode, `${t.toFixed(2)} s on ${w.seg.id}`).toBe("push");
      if (isOff81) pushedOff81 = true;
      if (bike.mode === "ride") expect(bike.decidedFor.startsWith(`${south.id}:`)).toBe(true);
    }
    expect(pushedOff81).toBe(true);
    // Pushing: on foot at their walking pace, the bike on their right with nobody on it.
    expect(bike.model.rider).toBeNull();
    expect(p.model.root.parent).toBe(p.object);
    expect(bike.model.object.parent).toBe(p.object);
    expect(bike.model.object.position.x).toBeLessThan(0);
  });
});

describe("how they ride", () => {
  it("never goes over 徐行 (2.1 m/s), round the corner and across the road included", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net, -30);
    const bike = p.bike;
    if (!bike) throw new Error("no bike");
    let ridden = 0;
    let fastest = 0;
    for (let t = 0; t < 40 && bike.mode === "ride"; t += DT) {
      const from = p.object.position.clone();
      frameOf(peds);
      if (bike.mode !== "ride") break;
      const step = p.object.position.distanceTo(from);
      fastest = Math.max(fastest, step / DT);
      ridden += step;
    }
    expect(fastest).toBeLessThanOrEqual(RIDE + 1e-6);
    // It did ride the 30 m and more (not stood still), and on the straight at 徐行 itself.
    // The 81 street ends 7 m short of the junction (the crossing street's half width + 1.2 m).
    expect(ridden).toBeGreaterThan(20);
    expect(fastest).toBeGreaterThan(RIDE - 0.05);
  });

  it("starts off easing up (0.8 m/s²) and holds 2.1 m/s on the straight", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net);
    const start = p.object.position.clone();
    frameOf(peds);
    expect(p.object.position.distanceTo(start) / DT).toBeLessThan(0.1);
    for (let t = 0; t < 4; t += DT) frameOf(peds);
    const from = p.object.position.clone();
    for (let t = 0; t < 1 - 1e-9; t += DT) frameOf(peds);
    expect(p.object.position.distanceTo(from)).toBeCloseTo(RIDE, 1);
  });

  it("keeps nearer the carriageway than the walkers, never inside half the width + 0.5 m", () => {
    const { net, south } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net);
    const w = p.walk as Walk;
    for (let t = 0; t < 5; t += DT) frameOf(peds);
    const line = riderLine(south, w.lateral);
    expect(line).toBeLessThan(w.lateral);
    expect(line).toBeGreaterThanOrEqual(south.line.width / 2 + 0.5);
    expect(fromCentre(p.object.position)).toBeCloseTo(line, 1);
    // A walker on the same line stays out at the walkers' line.
    peds.pavementBikeShare = null;
    const walker = spawnOn(peds, net, at(8, -40));
    expect(walker.bike).toBeUndefined();
    expect(fromCentre(walker.object.position)).toBeGreaterThan(fromCentre(p.object.position) + 0.3);
  });

  it("pedals with the wheels rolling by the distance, and puts the left foot down when stopped", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net);
    const b = p.bike?.model;
    if (!b) throw new Error("no bike");
    for (let t = 0; t < 3; t += DT) frameOf(peds);
    expect(b.pose.isFootDown).toBe(false);
    expect(b.rider).toBe(p.model);
    // Held (talking): stopped, foot down.
    peds.startTalk(p, p.object.position.clone().add(new Vector3(3, 0, 0)));
    for (let t = 0; t < 1.5; t += DT) frameOf(peds);
    expect(b.pose.isFootDown).toBe(true);
    expect(b.pose.footDownShare).toBe(1);
  });

  it("lights the lamps at night and puts them out by day", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net);
    const lamp = p.bike?.model.lamps.get("HeadLamp");
    if (!lamp) throw new Error("no head lamp");
    frameOf(peds);
    expect(lamp.emissiveIntensity).toBe(0);
    peds.lampsLit = true;
    frameOf(peds);
    expect(lamp.emissiveIntensity).toBeGreaterThan(0);
  });

  it("pushes the bike on the side away from the carriageway, its box never out into the road", () => {
    // A built-up street: walkers keep to the carriageway's very edge (half − 0.2 m), on both sides
    // and both ways, and nobody may ride there (the line is not outside the carriageway).
    const { net } = crossroads();
    const builtUp = crossroads(false, true);
    const { peds } = street(net);
    const p = rider(peds, net, -40);
    peds.setNetwork(builtUp.net);
    const half = builtUp.south.line.width / 2;
    for (const [x, dir] of [
      [8, 1],
      [8, -1],
      [-8, 1],
      [-8, -1],
    ] as const) {
      const walk = builtUp.net.attach(at(x, -40), p.profile.id) as Walk;
      walk.dir = dir;
      expect(walk.lateral).toBeCloseTo(half - 0.2, 6);
      p.walk = walk;
      // On their walking line, facing along it.
      p.object.position.copy(builtUp.net.point(walk.seg, walk.s, walk.side, walk.lateral));
      const along = builtUp.graph.sample(walk.seg, walk.s).dir;
      p.heading = Math.atan2(along.x, along.z) + (dir === 1 ? 0 : Math.PI);
      for (let t = 0; t < 0.2; t += DT) frameOf(peds);
      const bike = p.bike;
      if (!bike || !p.body) throw new Error("no bike or body");
      expect(bike.mode).toBe("push");
      const person = fromCentre(p.object.position);
      expect(person).toBeCloseTo(half - 0.2, 1);
      const middle = bike.ends[0].clone().add(bike.ends[1]).multiplyScalar(0.5);
      expect(fromCentre(middle), `${x} ${dir}`).toBeGreaterThan(person + 0.4);
      // The box on their body (what the car would hit) is out there too.
      const box = p.body.collider(1).translation();
      expect(fromCentre(new Vector3(box.x, 0, box.z)), `${x} ${dir}`).toBeGreaterThan(person + 0.4);
    }
  });

  it("holds the near grip with the hand on the bike's side while pushing, on either side", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    // A rider whose walk is moved onto the street without 81 (north): they get off there, the bike
    // on their right one way along it and on their left the other way.
    const q = rider(peds, net, -40);
    const bike = q.bike;
    if (!bike) throw new Error("no bike");
    const sides = new Set<number>();
    for (const dir of [1, -1] as const) {
      const walk = net.attach(at(8, 60), q.profile.id) as Walk;
      walk.dir = dir;
      q.walk = walk;
      for (let t = 0; t < 0.5; t += DT) frameOf(peds);
      expect(bike.mode).toBe("push");
      sides.add(bike.pushSide);
      // [right, left] hands; the right hand (on their −X side) holds the bike's left grip (+1).
      const k = bike.pushSide === -1 ? 0 : 1;
      q.object.updateWorldMatrix(true, true);
      const hand = q.model.forearms[k].localToWorld(
        new Vector3(0, RIDER_LIMBS.forearm[0], RIDER_LIMBS.forearm[1]),
      );
      const grip = bike.model.object.localToWorld(steeredGrip(bike.model, bike.pushSide === -1 ? 1 : -1));
      expect(hand.distanceTo(grip), `${dir}`).toBeLessThan(0.03);
    }
    expect(sides.size).toBe(2);
  });
});

describe("people on foot first (第63条の4第2項)", () => {
  it("keeps to the pace of someone walking the same way ahead, without swinging, and keeps back", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net, -60);
    for (let t = 0; t < 4; t += DT) frameOf(peds);
    // Someone walking the same way on the rider's line, 4 m ahead, at 1.1 m/s (slower than 徐行).
    const w = p.walk as Walk;
    const ahead = net.point(w.seg, w.s + 4, w.side, riderLine(w.seg, w.lateral));
    peds.pavementBikeShare = null;
    const walker = insides(peds).spawn(ahead, p.heading, false, null);
    walker.speed = 1.1;
    walker.walk = { ...w, s: w.s + 4, leg: null, lateral: riderLine(w.seg, w.lateral) };
    let closest = Infinity;
    const late: number[] = [];
    for (let t = 0; t < 12; t += DT) {
      frameOf(peds);
      closest = Math.min(closest, walker.object.position.distanceTo(p.object.position));
      if (t > 4) late.push(p.bike?.speed ?? 0);
    }
    // Once up behind them: at their 1.1 m/s, not 1.0 then 2.1 by turns (the swing before the review).
    expect(Math.min(...late)).toBeGreaterThan(1.1 - 0.15);
    expect(Math.max(...late)).toBeLessThan(1.1 + 0.15);
    expect(closest).toBeGreaterThan(2.5);
  });

  it("slows to 1 m/s for someone coming the other way, and stops 1.2 m short of them", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net, -60);
    for (let t = 0; t < 4; t += DT) frameOf(peds);
    const w = p.walk as Walk;
    const spot = net.point(w.seg, w.s + 8, w.side, riderLine(w.seg, w.lateral));
    peds.pavementBikeShare = null;
    const walker = insides(peds).spawn(spot, p.heading + Math.PI, false, null);
    walker.speed = 1.1;
    walker.walk = {
      ...w,
      s: w.s + 8,
      dir: -w.dir as 1 | -1,
      leg: null,
      lateral: riderLine(w.seg, w.lateral),
    };
    let sawSlow = false;
    let sawStop = false;
    for (let t = 0; t < 6; t += DT) {
      frameOf(peds);
      const gap = walker.object.position.distanceTo(p.object.position);
      const speed = p.bike?.speed ?? 0;
      if (speed === PAVEMENT_BICYCLE_SLOW.value) sawSlow = true;
      if (speed === 0 && gap < PAVEMENT_BICYCLE_STOP_AHEAD.value + 0.2) sawStop = true;
    }
    expect(sawSlow).toBe(true);
    expect(sawStop).toBe(true);
  });

  it("stops behind someone standing in the way, then gets off and pushes after waiting", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net, -60);
    for (let t = 0; t < 4; t += DT) frameOf(peds);
    const w = p.walk as Walk;
    const spot = net.point(w.seg, w.s + 5, w.side, riderLine(w.seg, w.lateral));
    peds.pavementBikeShare = null;
    const standing = insides(peds).spawn(spot, 0, false, null);
    peds.startTalk(standing, spot.clone().add(new Vector3(1, 0, 0)));
    let stoppedAt = -1;
    for (let t = 0; t < 8; t += DT) {
      frameOf(peds);
      if (stoppedAt < 0 && (p.bike?.speed ?? 1) === 0) stoppedAt = t;
    }
    expect(stoppedAt).toBeGreaterThan(0);
    expect(p.bike?.mode).toBe("ride");
    const gap = standing.object.position.distanceTo(p.object.position);
    expect(gap).toBeLessThanOrEqual(PAVEMENT_BICYCLE_STOP_AHEAD.value + 0.1);
    expect(gap).toBeGreaterThan(PAVEMENT_BICYCLE_STOP_AHEAD.value - 0.2);
    for (let t = 0; t < PAVEMENT_BICYCLE_WAIT_S.value; t += DT) frameOf(peds);
    expect(p.bike?.mode).toBe("push");
  });

  it("lets another rider by: two riding at each other on one line both get past", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const a = rider(peds, net, -70);
    const b = rider(peds, net, -40);
    // b rides south, toward a, on the same pavement and line.
    (b.walk as Walk).dir = -1;
    (b.walk as Walk).side = (a.walk as Walk).side;
    (b.walk as Walk).lateral = (a.walk as Walk).lateral;
    b.heading = a.heading + Math.PI;
    const za = a.object.position.z;
    const zb = b.object.position.z;
    for (let t = 0; t < 25; t += DT) frameOf(peds);
    // They have swapped ends along the street (north is −z in the local frame).
    expect(Math.sign(a.object.position.z - b.object.position.z)).toBe(-Math.sign(za - zb));
  });
});

describe("the crowd's spawn sequence and looks stay as they were", () => {
  it("spawns the same people at the same spots from the same sequence, riders or not", () => {
    // Every street carries 81, so riders are drawn wherever someone lands on a pavement.
    const plain = street(everyStreet81()).peds;
    const withRiders = street(everyStreet81()).peds;
    withRiders.pavementBikeShare = () => 1;
    withRiders.pavementBikeMax = 4;
    for (const peds of [plain, withRiders]) {
      peds.crowd = 30;
      for (let i = 0; i < 10; i++) frameOf(peds, 0);
    }
    expect(withRiders.pavementBikes()).toBe(4);
    expect(insides(withRiders).spawnSeed).toBe(insides(plain).spawnSeed);
    expect(withRiders.list.map((p) => p.profile.name)).toEqual(plain.list.map((p) => p.profile.name));
    expect(withRiders.list.map((p) => p.object.position.toArray())).toEqual(
      plain.list.map((p) => p.object.position.toArray()),
    );
    for (const p of withRiders.list.filter((q) => q.bike)) {
      // Height 1 for the bike's pose; the replay knows the bike.
      expect(p.model.root.scale.x).toBe(1);
      expect(p.object.userData.replay).toMatchObject({ type: "human", height: 1 });
      expect(["city", "sport"]).toContain(p.object.userData.replay.bicycle);
    }
  });
});

describe("their body, the car and the accident (design §3.5: a cyclist hit is an injury accident)", () => {
  it("adds the bike's box to their body on the same mass (theirs + 20 kg), owned in byCollider", () => {
    const { net } = crossroads();
    const { peds, world } = street(net);
    const p = rider(peds, net, -20);
    frameOf(peds);
    const body = p.body;
    if (!body) throw new Error("no body");
    expect(body.numColliders()).toBe(2);
    const box = body.collider(1);
    expect(peds.byCollider(box.handle)).toBe(p);
    expect(massContactsFor(world).bodyOf(box.handle)).toBe(p.mass);
    expect(p.mass.mass).toBeGreaterThan(VEHICLE_SPECS.bicycle.curbKg + 30);
    const half = box.halfExtents();
    expect((half?.z ?? 0) * 2).toBeCloseTo(BICYCLE_BOX.length, 6);
  });

  it("does not hop aside with the bike when a car bears down: they stop, and do not film", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net, -60);
    for (let t = 0; t < 4; t += DT) frameOf(peds);
    const fwd = new Vector3(Math.sin(p.heading), 0, Math.cos(p.heading));
    const car = p.object.position.clone().addScaledVector(fwd, -8);
    peds.update(DT, FOCUS, car, 12, fwd);
    expect(p.state).toBe("walk");
    expect(p.bike?.speed).toBe(0);
    expect(peds.canFilm(p)).toBe(false);
    expect(peds.startFilming(p, 5, () => new Group())).toBe(false);
  });

  it("goes over sideways with the bike when shoved, and rides on once up", () => {
    const { net } = crossroads();
    const { peds } = street(net);
    const p = rider(peds, net, -60);
    frameOf(peds);
    p.mass.shoved = true;
    p.mass.vx = 4;
    frameOf(peds);
    expect(p.state).toBe("fallen");
    for (let t = 0; t < 1; t += DT) frameOf(peds);
    expect(p.bike?.model.tilt.rotation.z).toBeCloseTo(-Math.PI / 2, 3);
    expect(p.object.rotation.x).toBe(0);
    for (let t = 0; t < 4; t += DT) frameOf(peds);
    expect(p.state).toBe("walk");
    expect(p.bike?.mode).toBe("ride");
    expect(Math.abs(p.bike?.model.tilt.rotation.z ?? 1)).toBeLessThan(0.1);
  });

  it("leaves the bike lying beside them when hurt; it moves with the world and goes with them", () => {
    const { net } = crossroads();
    const { peds, scene } = street(net);
    const p = rider(peds, net, -60);
    frameOf(peds);
    peds.knockDown(p);
    const bike = p.bike;
    if (!bike) throw new Error("no bike");
    expect(bike.mode).toBe("down");
    expect(bike.model.object.parent).toBe(scene);
    expect(bike.model.tilt.rotation.z).toBeCloseTo(Math.PI / 2, 6);
    expect(p.model.root.parent).toBe(p.object);
    for (let i = 0; i < 15; i++) frameOf(peds);
    expect(p.object.rotation.x).toBeGreaterThan(1);
    // Beside them, not under them.
    expect(bike.model.object.position.distanceTo(p.object.position)).toBeGreaterThan(0.4);
    // Re-anchoring moves it.
    const before = bike.model.object.position.clone();
    peds.transform((v) => v.add(new Vector3(5, 0, -3)), 0);
    expect(bike.model.object.position.toArray()).toEqual(before.add(new Vector3(5, 0, -3)).toArray());
    // The autopilot still sees it (its two ends).
    expect(peds.obstaclePoints()).toEqual(expect.arrayContaining([...bike.ends]));
  });

  it("frees them in order: the person's geometry, the bike's lamps, then both objects", () => {
    for (const isHurt of [false, true]) {
      const { net } = crossroads();
      const { peds } = street(net);
      const p = rider(peds, net, -60);
      frameOf(peds);
      if (isHurt) peds.knockDown(p);
      const bike = p.bike;
      if (!bike) throw new Error("no bike");
      const order: string[] = [];
      p.model.umbrella.traverse((o) => {
        if (o instanceof Mesh) o.geometry.addEventListener("dispose", () => order.push("human"));
      });
      for (const m of bike.model.lamps.values()) m.addEventListener("dispose", () => order.push("lamp"));
      bike.model.object.addEventListener("dispose", () => order.push("bike"));
      p.object.addEventListener("dispose", () => order.push("person"));
      peds.rescue(p);
      const first = (k: string) => order.indexOf(k);
      expect(first("human"), `${isHurt}`).toBeGreaterThanOrEqual(0);
      expect(first("human")).toBeLessThan(first("lamp"));
      expect(first("lamp")).toBeLessThan(first("bike"));
      expect(first("lamp")).toBeLessThan(first("person"));
      // Lying on its own it leaves the scene; in their group it goes with the group.
      expect(bike.model.object.parent).toBe(isHurt ? null : p.object);
      expect(order).toContain("bike");
      expect(p.object.parent).toBeNull();
      expect(peds.list).not.toContain(p);
    }
  });

  it("books an injury accident when a car coasting from 10 km/h hits only the front of a ridden bike", () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = 1 / 60;
    world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));
    const contacts = massContactsFor(world);
    const car = new Vehicle(world);
    car.setOccupants([{ seat: "driver", kg: ADULT_KG }]);
    car.teleport(new Vector3(0, 0.9, 0), 0);
    const held = { throttle: 0, brake: 1, steer: 0, handbrake: false, brakeOnly: true };
    for (let i = 0; i < 90; i++) {
      car.update(1 / 60, held);
      world.step();
    }
    // A rider on the saddle crossing the car's path from its left, stopped (talking keeps them put and
    // on the saddle), their middle 1.25 m to the car's left and facing −X: only the front of the bike
    // (0.33 m to the left of the car's middle) is in the car's way, the rider's capsule is not.
    const { net } = crossroads();
    const { peds } = street(net, world);
    const p = rider(peds, net, -60);
    p.object.position.set(1.25, 0, 4.2);
    p.heading = -Math.PI / 2;
    p.mass.setMotion(1.25, 4.2, 0, 0, 0);
    peds.startTalk(p, new Vector3(1.25, 0, 6));
    peds.update(0, FOCUS, FOCUS, 0, new Vector3(0, 0, 1));
    expect(p.bike?.mode).toBe("ride");
    expect(p.bike?.ends[0].x).toBeCloseTo(1.25 - BICYCLE_BOX.length / 2, 6);
    world.step();
    car.body.setLinvel({ x: 0, y: 0, z: 10 / 3.6 }, true);
    const blows: ReturnType<typeof contacts.takeBlows> = [];
    for (let t = 0; t < 3; t += 1 / 60) {
      car.update(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false });
      world.step();
      contacts.afterStep(1 / 60);
      blows.push(...contacts.takeBlows());
      peds.update(1 / 60, FOCUS, FOCUS, 0, new Vector3(0, 0, 1));
    }
    expect(blows.length).toBeGreaterThan(0);
    expect(blows[0].body).toBe(p.mass);
    expect(blows[0].body.owner).toBe(p);
    expect(judgePedestrianBlow(blows[0].impact).isAccident).toBe(true);
  });
});
