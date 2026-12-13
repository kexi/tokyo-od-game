import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Box3,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  Scene,
  Vector3,
} from "../src/gpu";
import { describe, expect, it, vi } from "vitest";
import { ADULT_KG, laden, VEHICLE_SPECS } from "../src/physics/masses";
import type { HumanColors, HumanModel } from "../src/world/human";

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

/** The JSON chunk of a .glb (node names, transforms, extras; the geometry stays compressed). */
function gltfJson(file: string): GltfJson {
  const bytes = readFileSync(join(import.meta.dirname, "..", file));
  const length = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + length).toString("utf8")) as GltfJson;
}

/**
 * The scene GLTFLoader makes of a glb, without the geometry: every node with its translation,
 * rotation and extras (as userData); a node with several primitives is a Group of Meshes.
 */
/** A stand-in for one decoded primitive: no geometry, the glb's material by name. */
const primitiveMesh = (materials: MeshStandardMaterial[], p: { material?: number }) =>
  new Mesh(new BufferGeometry(), materials[p.material ?? 0]);

/** The materials named `name` on the meshes under `o`. */
function materialsNamed(o: Object3D, name: string): MeshStandardMaterial[] {
  const found: MeshStandardMaterial[] = [];
  o.traverse((m) => {
    if (m instanceof Mesh && (m.material as MeshStandardMaterial).name === name) found.push(m.material);
  });
  return found;
}

function loaderScene(json: GltfJson): Group {
  const materials = json.materials.map((m) =>
    Object.assign(new MeshStandardMaterial(), { name: m.name ?? "" }),
  );
  const build = (index: number): Object3D => {
    const node = json.nodes[index];
    const prims = node.mesh === undefined ? [] : json.meshes[node.mesh].primitives;
    const object: Object3D = prims.length === 1 ? primitiveMesh(materials, prims[0]) : new Group();
    if (prims.length > 1) for (const p of prims) object.add(primitiveMesh(materials, p));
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

/** human.glb's joints (pivots), rigged as createHuman rigs them: lower parts hang from upper ones. */
const humanJoints = (() => {
  const json = gltfJson("public/models/human.glb");
  const at = (name: string) => {
    const t = json.nodes.find((n) => n.name === name)?.translation;
    if (!t) throw new Error(`human.glb has no ${name}`);
    return new Vector3(t[0], t[1], t[2]);
  };
  return at;
})();

function fakeHuman(): HumanModel {
  const root = new Group();
  const body = new Group();
  root.add(body);
  const limb = (upperName: string, lowerName: string) => {
    const upper = new Group();
    upper.position.copy(humanJoints(upperName));
    const lower = new Group();
    lower.position.copy(humanJoints(lowerName)).sub(upper.position);
    upper.add(lower);
    body.add(upper);
    return [upper, lower] as const;
  };
  const [armR, foreR] = limb("UpperArmR", "ForearmR");
  const [armL, foreL] = limb("UpperArmL", "ForearmL");
  const [legR, shinR] = limb("ThighR", "ShinR");
  const [legL, shinL] = limb("ThighL", "ShinL");
  return {
    root,
    body,
    legs: [legR, legL],
    shins: [shinR, shinL],
    arms: [armR, armL],
    forearms: [foreR, foreL],
    umbrella: new Group(),
  };
}

// The debug hook dresses its rider with createHuman, which needs human.glb loaded through the
// browser's fetch: here it gets the same joints without meshes.
vi.mock("../src/world/human", () => ({
  createHuman: (_colors: HumanColors) => fakeHuman(),
  disposeHuman: () => {},
}));

const {
  BICYCLE_BOX,
  BICYCLE_VARIANTS,
  RIDER_LIMBS,
  createBicycle,
  crankFor,
  holdFootDown,
  legAngles,
  mountRider,
  poseBicycle,
  registerBicycleModels,
  rideBicycle,
  setBicycleLamps,
  steeredGrip,
} = await import("../src/world/bicycleModel");
const { createBicycleHook } = await import("../src/debug/bicycleHook");
const { BICYCLE_FOOT_DOWN_LEAN, STREET_LIFE_ASSUMPTIONS } =
  await import("../src/world/streetLifeAssumptions");
const FOOT_DOWN_LEAN = BICYCLE_FOOT_DOWN_LEAN.value;
const { LocalFrame } = await import("../src/geo/frame");

const bikeJson = gltfJson("public/models/bicycle.glb");
registerBicycleModels(loaderScene(bikeJson));

/** The world position of a point given in an object's own frame. */
const worldOf = (o: Object3D, x = 0, y = 0, z = 0) => {
  o.updateWorldMatrix(true, false);
  return o.localToWorld(new Vector3(x, y, z));
};
/** The sole under the ball of the foot, at the end of the shin (human.py). */
const soleOf = (shin: Object3D) => worldOf(shin, 0, RIDER_LIMBS.shin[0], RIDER_LIMBS.shin[1]);
/** The centre of the hand, at the end of the forearm. */
const handOf = (forearm: Object3D) => worldOf(forearm, 0, RIDER_LIMBS.forearm[0], RIDER_LIMBS.forearm[1]);
/** Distance in the side view (y, z): the hips (±0.095) and the pedals (±0.08) differ in x by build. */
const sideGap = (a: Vector3, b: Vector3) => Math.hypot(a.y - b.y, a.z - b.z);
/** Side-view (y, z) distance from `p` to the segment a–b. */
function sideGapToSegment(p: Vector3, a: Vector3, b: Vector3): number {
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.y - a.y) * dy + (p.z - a.z) * dz) / (dy * dy + dz * dz)));
  return Math.hypot(p.y - (a.y + t * dy), p.z - (a.z + t * dz));
}
/** How near (side view) the left pedal's spindle comes to the left leg, hip → knee → sole. */
function leftLegToPedal(bike: { pedals: [Object3D, Object3D] }, human: HumanModel): number {
  const hip = worldOf(human.legs[1]);
  const knee = worldOf(human.shins[1]);
  const sole = soleOf(human.shins[1]);
  const pedal = worldOf(bike.pedals[1]);
  return Math.min(sideGapToSegment(pedal, hip, knee), sideGapToSegment(pedal, knee, sole));
}

/**
 * The box round everything bicycle.glb draws for a variant, from its accessors' bounds (kept by
 * Draco): each part's box corners carried by its node's transform, a wheel as its disc (centre ±
 * its radius; it spins about X, which the steering tilt keeps). Carried corners can only overstate.
 */
function glbBounds(variant: "City" | "Sport"): Vector3 {
  const json = bikeJson as GltfJson & {
    accessors: Array<{ min: number[]; max: number[] }>;
    meshes: Array<{ primitives: Array<{ attributes: { POSITION: number } }> }>;
  };
  const scene = loaderScene(json);
  const root = scene.getObjectByName(`${variant}Bike`);
  if (!root) throw new Error(`no ${variant}Bike`);
  root.updateMatrixWorld(true);
  const box = new Box3();
  root.traverse((o) => {
    const node = json.nodes.find((n) => n.name === o.name);
    if (node?.mesh === undefined) return;
    for (const p of json.meshes[node.mesh].primitives) {
      const a = json.accessors[p.attributes.POSITION];
      if (o.name.endsWith("Wheel")) {
        const c = o.getWorldPosition(new Vector3());
        const r = Math.max(a.max[1], -a.min[1], a.max[2], -a.min[2]);
        box.expandByPoint(new Vector3(c.x + a.min[0], c.y - r, c.z - r));
        box.expandByPoint(new Vector3(c.x + a.max[0], c.y + r, c.z + r));
        continue;
      }
      for (const x of [a.min[0], a.max[0]])
        for (const y of [a.min[1], a.max[1]])
          for (const z of [a.min[2], a.max[2]])
            box.expandByPoint(new Vector3(x, y, z).applyMatrix4(o.matrixWorld));
    }
  });
  return box.getSize(new Vector3());
}

const riding = (variant: (typeof BICYCLE_VARIANTS)[number]) => {
  const bike = createBicycle(variant);
  if (!bike) throw new Error(`no ${variant}`);
  const human = fakeHuman();
  mountRider(bike, human);
  return { bike, human };
};

describe("bicycle.glb as the game loads it (bicycleModel.ts)", () => {
  it("reads both variants' extras: wheel, gear ratio and a closed 24-point pedal table", () => {
    for (const variant of BICYCLE_VARIANTS) {
      const bike = createBicycle(variant);
      if (!bike) throw new Error(`no ${variant}`);
      expect(bike.spec.rider.pedalCycle.crank).toHaveLength(24);
      expect(bike.spec.ratio).toBeCloseTo(variant === "city" ? 33 / 14 : 38 / 17, 4);
      // The table closes on itself: just before a full turn the legs are where they start.
      const end = legAngles(bike.spec.rider.pedalCycle, 2 * Math.PI - 1e-6);
      const start = legAngles(bike.spec.rider.pedalCycle, 0);
      for (const k of ["thighL", "shinL", "thighR", "shinR"] as const)
        expect(end[k]).toBeCloseTo(start[k], 4);
    }
  });

  it("stands both wheels on the ground at the wheelbase, the front one through the steering node", () => {
    for (const variant of BICYCLE_VARIANTS) {
      const bike = createBicycle(variant);
      if (!bike) throw new Error(`no ${variant}`);
      const front = worldOf(bike.frontWheel);
      const rear = worldOf(bike.rearWheel);
      expect(front.y).toBeCloseTo(bike.spec.wheelRadius, 3);
      expect(rear.y).toBeCloseTo(bike.spec.wheelRadius, 3);
      expect(front.z - rear.z).toBeCloseTo(bike.spec.wheelbase, 3);
    }
  });

  it("is within 普通自転車's 1.9 × 0.6 m by the glb's own bounds, and the box covers its width and wheels", () => {
    for (const variant of ["City", "Sport"] as const) {
      const size = glbBounds(variant);
      // Overstated bounds (carried corners) still inside the law's limits (施行規則第9条の2の2).
      expect(size.z, `${variant} length`).toBeLessThanOrEqual(1.9);
      expect(size.x, `${variant} width`).toBeLessThanOrEqual(0.6);
      expect(size.x, `${variant} width in the box`).toBeLessThanOrEqual(BICYCLE_BOX.width);
    }
    for (const variant of BICYCLE_VARIANTS) {
      const bike = createBicycle(variant);
      if (!bike) throw new Error(`no ${variant}`);
      // Tyre to tyre along the ground: the wheels' discs at the wheelbase.
      const front = worldOf(bike.frontWheel);
      const rear = worldOf(bike.rearWheel);
      expect(front.z - rear.z + 2 * front.y, variant).toBeLessThanOrEqual(BICYCLE_BOX.length);
    }
  });

  it("is tall enough for the rider's hair on either bike (human.glb's bounds, leaned as on the bike)", () => {
    const human = gltfJson("public/models/human.glb") as GltfJson & {
      accessors: Array<{ min?: number[]; max?: number[] }>;
      meshes: Array<{ primitives: Array<{ attributes: { POSITION: number } }> }>;
    };
    // Corners (y, z) of the head and the hair styles' bounds in the body frame.
    const corners: Array<[number, number]> = [];
    for (const node of human.nodes) {
      const isTop = node.name === "Head" || node.name?.startsWith("Hair");
      if (!isTop || node.mesh === undefined) continue;
      for (const p of human.meshes[node.mesh].primitives) {
        const a = human.accessors[p.attributes.POSITION];
        if (!a.min || !a.max) continue;
        for (const y of [a.min[1], a.max[1]]) for (const z of [a.min[2], a.max[2]]) corners.push([y, z]);
      }
    }
    expect(corners.length).toBeGreaterThan(0);
    for (const variant of BICYCLE_VARIANTS) {
      const bike = createBicycle(variant);
      if (!bike) throw new Error(`no ${variant}`);
      const { rootOffset, bodyLean } = bike.spec.rider;
      // body.rotation.x = lean turns (y, z) to (y cos − z sin, …).
      const top = Math.max(
        ...corners.map(([y, z]) => rootOffset[1] + y * Math.cos(bodyLean) - z * Math.sin(bodyLean)),
      );
      expect(top, variant).toBeGreaterThan(1.6);
      expect(top, variant).toBeLessThanOrEqual(BICYCLE_BOX.height);
    }
  });

  it("keeps the foot-down pose's numbers with the street-life assumptions, all unverified", () => {
    const group = STREET_LIFE_ASSUMPTIONS.bicycleModel;
    expect(Object.keys(group).toSorted()).toEqual([
      "BICYCLE_CRANK_PARK_RATE",
      "BICYCLE_FOOT_DOWN_AHEAD",
      "BICYCLE_FOOT_DOWN_LEAN",
      "BICYCLE_FOOT_DOWN_REACH",
      "BICYCLE_FOOT_DOWN_S",
      "BICYCLE_FOOT_DOWN_SLIDE",
    ]);
    for (const [name, entry] of Object.entries(group)) {
      expect(entry.verified, name).toBe(false);
      expect(entry.reason.length, name).toBeGreaterThan(10);
    }
  });
});

describe("the rider on the bike (the pose bicycle.py solved, on human.glb's joints)", () => {
  it("puts the hips on the extras' saddle point and the hands on the grips", () => {
    for (const variant of BICYCLE_VARIANTS) {
      const { bike, human } = riding(variant);
      const r = bike.spec.rider;
      for (const k of [0, 1] as const) {
        const hip = worldOf(human.legs[k]);
        expect(sideGap(hip, new Vector3(0, r.hip[1], r.hip[2])), `${variant} hip`).toBeLessThan(1e-3);
        const hand = handOf(human.forearms[k]);
        expect(sideGap(hand, new Vector3(...r.grip)), `${variant} hand`).toBeLessThan(2e-3);
        expect(Math.abs(hand.x)).toBeCloseTo(r.grip[0], 3);
      }
    }
  });

  it("keeps each sole on its own pedal's tread at all 24 points of the turn (right is −X, forward at 0)", () => {
    for (const variant of BICYCLE_VARIANTS) {
      const { bike, human } = riding(variant);
      const tread = bike.spec.rider.pedalTreadAboveSpindle;
      for (const crank of bike.spec.rider.pedalCycle.crank) {
        bike.pose.crank = crank;
        poseBicycle(bike);
        const [pedalR, pedalL] = bike.pedals.map((p) => worldOf(p).add(new Vector3(0, tread, 0)));
        expect(worldOf(bike.pedals[0]).x, "PedalR is the right (−X)").toBeLessThan(0);
        expect(sideGap(soleOf(human.shins[0]), pedalR), `${variant} right @${crank}`).toBeLessThan(2e-3);
        expect(sideGap(soleOf(human.shins[1]), pedalL), `${variant} left @${crank}`).toBeLessThan(2e-3);
      }
    }
  });

  it("stays within 1.5 cm of the pedals between the table's points (linear interpolation)", () => {
    for (const variant of BICYCLE_VARIANTS) {
      const { bike, human } = riding(variant);
      const tread = bike.spec.rider.pedalTreadAboveSpindle;
      let worst = 0;
      for (let k = 0; k < 24; k++) {
        bike.pose.crank = ((k + 0.5) * 2 * Math.PI) / 24;
        poseBicycle(bike);
        for (const s of [0, 1] as const) {
          const pedal = worldOf(bike.pedals[s]).add(new Vector3(0, tread, 0));
          worst = Math.max(worst, sideGap(soleOf(human.shins[s]), pedal));
        }
      }
      expect(worst, variant).toBeLessThan(0.015);
    }
  });

  it("puts the left sole on the ground with the bike leaned left, the right on its pedal, hands on the grips", () => {
    for (const variant of BICYCLE_VARIANTS) {
      const { bike, human } = riding(variant);
      bike.pose.crank = 0.5;
      holdFootDown(bike, true);
      expect(bike.pose.crank, "the crank is turned level").toBe(0);
      expect(bike.tilt.rotation.z).toBeCloseTo(-FOOT_DOWN_LEAN, 6);
      const left = soleOf(human.shins[1]);
      expect(Math.abs(left.y), `${variant} left sole height`).toBeLessThan(0.01);
      expect(left.x, "the left foot is on the left (+X)").toBeGreaterThan(0);
      const tread = worldOf(bike.pedals[0]).add(new Vector3(0, bike.spec.rider.pedalTreadAboveSpindle, 0));
      expect(soleOf(human.shins[0]).distanceTo(tread), `${variant} right sole`).toBeLessThan(0.03);
      const grip = worldOf(bike.tilt, ...bike.spec.rider.grip);
      expect(handOf(human.forearms[1]).distanceTo(grip), `${variant} left hand`).toBeLessThan(2e-3);
      // Back on the pedals when it rides off.
      holdFootDown(bike, false);
      expect(bike.tilt.rotation.z).toBeCloseTo(0, 9);
    }
  });

  it("keeps the lowered left leg clear of the left pedal whatever crank the bike stopped at", () => {
    for (const variant of BICYCLE_VARIANTS) {
      const { bike, human } = riding(variant);
      let nearest = Infinity;
      for (let k = 0; k < 24; k++) {
        bike.pose.crank = (k * 2 * Math.PI) / 24;
        holdFootDown(bike, true);
        nearest = Math.min(nearest, leftLegToPedal(bike, human));
      }
      // The pedal body is about 5 cm round its spindle, the shin about 7 cm thick.
      expect(nearest, variant).toBeGreaterThan(0.08);
      // What it guards against: a foot put down with the crank left vertical meets the pedal.
      bike.pose.crank = Math.PI / 2;
      bike.pose.footDownShare = 1;
      poseBicycle(bike);
      expect(leftLegToPedal(bike, human), `${variant} crank 90° unlevelled`).toBeLessThan(0.05);
    }
  });

  it("stops smoothly: the crank turns level first, then the foot comes down, nothing jumps a frame", () => {
    const { bike, human } = riding("city");
    bike.pose.crank = Math.PI / 2; // the worst place to stop at
    poseBicycle(bike);
    const dtS = 1 / 60;
    let crank = bike.pose.crank;
    let sole = soleOf(human.shins[1]);
    let worstCrankStep = 0;
    let worstSoleStep = 0;
    let wasLevelBeforeDown = true;
    for (let i = 0; i < 90; i++) {
      rideBicycle(bike, { distanceM: 0, dtS, steer: 0, isPedalling: false, isFootDown: true });
      worstCrankStep = Math.max(worstCrankStep, Math.abs(bike.pose.crank - crank));
      const next = soleOf(human.shins[1]);
      worstSoleStep = Math.max(worstSoleStep, next.distanceTo(sole));
      const isFootGoingDown = bike.pose.footDownShare > 0;
      if (isFootGoingDown && Math.abs(bike.pose.crank) > 1e-9 && Math.abs(bike.pose.crank - Math.PI) > 1e-9)
        wasLevelBeforeDown = false;
      crank = bike.pose.crank;
      sole = next;
    }
    expect(wasLevelBeforeDown).toBe(true);
    expect(bike.pose.footDownShare).toBe(1);
    expect(Math.abs(soleOf(human.shins[1]).y)).toBeLessThan(0.01);
    expect(worstCrankStep).toBeLessThanOrEqual(0.051); // 3 rad/s at 60 fps
    expect(worstSoleStep).toBeLessThan(0.03);
    // Riding off, the foot comes back up over the same time, then the pose is the seated one.
    for (let i = 0; i < 30; i++)
      rideBicycle(bike, { distanceM: 0, dtS, steer: 0, isPedalling: true, isFootDown: false });
    expect(bike.pose.footDownShare).toBe(0);
    expect(bike.tilt.rotation.z).toBeCloseTo(0, 9);
  });

  it("keeps the hands on the grips as the handlebar turns (up to TrafficAI's 0.45 rad)", () => {
    for (const variant of BICYCLE_VARIANTS) {
      const { bike, human } = riding(variant);
      // The grips where the glb's Steer node carries them: the rest grip in the node's own frame.
      const rest = [1, -1].map((side) =>
        bike.steer.worldToLocal(
          worldOf(bike.tilt, side * bike.spec.rider.grip[0], ...bike.spec.rider.grip.slice(1)),
        ),
      );
      for (const steer of [-0.45, -0.17, 0.17, 0.45]) {
        bike.pose.steer = steer;
        poseBicycle(bike);
        for (const [k, side] of [
          [1, 1],
          [0, -1],
        ] as const) {
          const grip = worldOf(bike.steer, ...rest[side === 1 ? 0 : 1].toArray());
          expect(
            steeredGrip(bike, side).distanceTo(bike.tilt.worldToLocal(grip.clone())),
            "grip",
          ).toBeLessThan(1e-6);
          // On the grip; at full lock the cross bike's far grip is up to 1 cm past the straight arm's
          // reach (a rider would turn the shoulders), so the hand stops short of it there.
          const isFullLock = Math.abs(steer) > 0.3;
          const allowed = isFullLock ? 0.01 : 2e-3;
          expect(handOf(human.forearms[k]).distanceTo(grip), `${variant} ${steer} side ${side}`).toBeLessThan(
            allowed,
          );
        }
      }
    }
  });
});

describe("riding: wheels, crank and pedals (rideBicycle)", () => {
  it("turns the wheels by distance / radius and the crank by the wheel's angle / gear ratio", () => {
    const { bike } = riding("city");
    const quarter = (Math.PI / 2) * bike.spec.wheelRadius;
    rideBicycle(bike, { distanceM: quarter, dtS: 1 / 60, steer: 0.1, isPedalling: true, isFootDown: false });
    expect(bike.rearWheel.rotation.x).toBeCloseTo(Math.PI / 2, 6);
    expect(bike.frontWheel.rotation.x).toBeCloseTo(Math.PI / 2, 6);
    expect(bike.crank.rotation.x).toBeCloseTo(crankFor(Math.PI / 2, bike.spec.ratio), 6);
    // The pedals stay level: their world pitch is 0 whatever the crank.
    for (const p of bike.pedals) expect(p.rotation.x).toBeCloseTo(-bike.crank.rotation.x, 6);
    expect(bike.steer.rotation.y).toBeCloseTo(0.1, 6);
    // The Steer node keeps the steering axis' tilt from the glb.
    expect(bike.steer.rotation.x).toBeCloseTo(-bike.spec.steerAxisTilt, 3);
  });

  it("keeps the crank still while freewheeling (the wheels still turn)", () => {
    const { bike } = riding("sport");
    const before = bike.crank.rotation.x;
    rideBicycle(bike, { distanceM: 1, dtS: 1 / 60, steer: 0, isPedalling: false, isFootDown: false });
    expect(bike.crank.rotation.x).toBe(before);
    expect(bike.rearWheel.rotation.x).toBeCloseTo(1 / bike.spec.wheelRadius, 6);
  });
});

describe("lamps and paint", () => {
  it("gives each bike its own lamps, dark by day and lit at night, and shares the paint by colour", () => {
    const a = createBicycle("city", 0xc03030);
    const b = createBicycle("city", 0xc03030);
    if (!a || !b) throw new Error("no bikes");
    expect([...a.lamps.keys()].toSorted()).toEqual(["HeadLamp", "PedalReflector", "Reflector"]);
    for (const m of a.lamps.values()) expect(m.emissiveIntensity).toBe(0);
    setBicycleLamps(a, true);
    for (const m of a.lamps.values()) expect(m.emissiveIntensity).toBeGreaterThan(0);
    for (const m of b.lamps.values()) expect(m.emissiveIntensity).toBe(0);
    expect(materialsNamed(a.object, "CityPaint")[0].color.getHex()).toBe(0xc03030);
    expect(materialsNamed(a.object, "CityPaint")[0]).toBe(materialsNamed(b.object, "CityPaint")[0]);
  });
});

describe("the bicycle's mass (masses.ts)", () => {
  it("carries exactly one adult and no load, whatever the bike's number (laden)", () => {
    const curb = VEHICLE_SPECS.bicycle.curbKg;
    for (const serial of [0, 7, 800, 12345]) expect(laden("bicycle", serial)).toBeCloseTo(curb + ADULT_KG, 6);
    // The rider outweighs the bike several times over: a light body in a crash (design §3.5).
    expect(ADULT_KG / curb).toBeGreaterThan(2.5);
    // It brakes no harder than the motorbike and no softer than the statute's floor (10 km/h in 3 m).
    const floor = (10 / 3.6) ** 2 / (2 * 3);
    expect(VEHICLE_SPECS.bicycle.brake).toBeGreaterThan(floor);
    expect(VEHICLE_SPECS.bicycle.brake).toBeLessThan(VEHICLE_SPECS.motorbike.brake);
  });
});

describe("the debug hook that places a bicycle (src/debug/bicycleHook.ts)", () => {
  const ORIGIN = { lat: 35.7004, lon: 139.6512 };
  const hook = () => {
    const scene = new Scene();
    const frame = new LocalFrame(ORIGIN.lat, ORIGIN.lon, 40);
    return { scene, frame, h: createBicycleHook({ scene, frame: () => frame, groundY: () => 1.25 }) };
  };

  it("puts a bike with its rider on the ground at the point, facing the compass heading", () => {
    const { scene, h } = hook();
    const r = h.place({ at: ORIGIN, headingDeg: 90, crankDeg: 45 });
    if (!r.ok) throw new Error(r.reason);
    const { bike } = r.placed;
    expect(bike.object.parent).toBe(scene);
    expect(bike.object.position.y).toBe(1.25);
    expect(Math.hypot(bike.object.position.x, bike.object.position.z)).toBeLessThan(0.01);
    // Heading 90 (east) is +X in the local frame (x east, z south); the model faces +Z.
    const forward = new Vector3(0, 0, 1).applyQuaternion(bike.object.quaternion);
    expect(forward.x).toBeCloseTo(1, 6);
    expect(bike.rider).not.toBeNull();
    expect(bike.crank.rotation.x).toBeCloseTo(Math.PI / 4, 6);
  });

  it("moves and re-poses the same id instead of adding a bike, and clears them all", () => {
    const { scene, h } = hook();
    h.place({ id: "a", at: ORIGIN });
    const again = h.place({ id: "a", at: { lat: ORIGIN.lat + 0.0001, lon: ORIGIN.lon }, footDown: true });
    if (!again.ok) throw new Error(again.reason);
    expect(h.list()).toHaveLength(1);
    expect(scene.children).toHaveLength(1);
    // 0.0001° of latitude north is about 11 m toward −Z.
    expect(again.placed.bike.object.position.z).toBeCloseTo(-11.1, 0);
    expect(again.placed.bike.pose.isFootDown).toBe(true);
    h.place({ id: "b", variant: "sport", at: ORIGIN, lamps: true });
    expect(scene.children).toHaveLength(2);
    h.clear();
    expect(scene.children).toHaveLength(0);
    expect(h.list()).toHaveLength(0);
  });

  it("says why when the ground under the point has not loaded", () => {
    const scene = new Scene();
    const frame = new LocalFrame(ORIGIN.lat, ORIGIN.lon, 40);
    const h = createBicycleHook({ scene, frame: () => frame, groundY: () => null });
    const r = h.place({ at: ORIGIN });
    expect(r.ok).toBe(false);
    // Nothing is left standing at the origin.
    expect(scene.children).toHaveLength(0);
    expect(h.list()).toHaveLength(0);
  });

  it("turns the crank level when it puts the rider's foot down (crank 90° asked)", () => {
    const { h } = hook();
    const r = h.place({ at: ORIGIN, crankDeg: 90, footDown: true });
    if (!r.ok) throw new Error(r.reason);
    expect(r.placed.bike.crank.rotation.x).toBe(0);
  });
});
