import RAPIER from "@dimforge/rapier3d-compat";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Group, type Object3D, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";

// The real physics car, without its glTF body (loaded by the browser): wheels and lamps only.
vi.mock("../src/game/carModel", () => ({
  WHEEL_RADIUS: 0.36,
  createCarModel: () => {
    const wheels = [0, 1, 2, 3].map(() => new Group().add(new Group()));
    return { root: new Group(), wheels, headlights: [], setLights: () => {} };
  },
}));

// People and strollers built in code with the joints and node names of human.glb and stroller.glb
// (no glb loader in Node); animateHuman and the stroller's numbers are the real ones.
vi.mock("../src/world/human", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/world/human")>();
  const { Group: G } = await import("../src/gpu");
  return {
    ...actual,
    createHuman: (_colors: unknown, height = 1) => {
      const root = new G();
      const body = new G();
      root.add(body);
      const limb = () => {
        const upper = new G();
        const lower = new G();
        upper.add(lower);
        body.add(upper);
        return [upper, lower] as const;
      };
      const [armR, foreR] = limb();
      const [armL, foreL] = limb();
      const [legR, shinR] = limb();
      const [legL, shinL] = limb();
      const umbrella = new G();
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
vi.mock("../src/world/strollerModel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/world/strollerModel")>();
  const three = await import("../src/gpu");
  const geometry = new three.BoxGeometry();
  const material = new three.MeshStandardMaterial();
  const node = (name: string) => {
    const m = new three.Mesh(geometry, material);
    m.name = name;
    m.userData.shared = true;
    return m;
  };
  return {
    ...actual,
    hasStrollerModel: () => true,
    createStroller: () => {
      const object = node("Stroller");
      const casters = [node("StrollerCasterL"), node("StrollerCasterR")] as const;
      const frontWheels = [node("StrollerFrontWheelL"), node("StrollerFrontWheelR")] as const;
      casters[0].add(frontWheels[0]);
      casters[1].add(frontWheels[1]);
      const rearWheels = [node("StrollerRearWheelL"), node("StrollerRearWheelR")] as const;
      object.add(...casters, ...rearWheels);
      return { object, casters: [...casters], frontWheels: [...frontWheels], rearWheels: [...rearWheels] };
    },
  };
});

import { judgePedestrianBlow } from "../src/game/pedestrianBlow";
import { ja } from "../src/i18n/ja";
import { massContactsFor } from "../src/physics/massContacts";
import { ADULT_KG } from "../src/physics/masses";
import { Vehicle } from "../src/physics/vehicle";
import {
  type Pedestrian,
  Pedestrians,
  picksStroller,
  profileFor,
  STROLLER_ROLE,
} from "../src/world/pedestrians";
import type { SidewalkNetwork } from "../src/world/sidewalks";
import { STREET_LIFE_ASSUMPTIONS, STROLLER_KG } from "../src/world/streetLifeAssumptions";
import {
  FRONT_WHEEL_RADIUS,
  HANDLE_BACK,
  PUSH_FOREARM,
  PUSH_UPPER_ARM,
  pushHand,
  REAR_WHEEL_RADIUS,
  STROLLER_BOX,
  strollerReach,
} from "../src/world/strollerModel";
import {
  StrollerPlanner,
  strollerCap,
  strollerHourFactor,
  strollerPlace,
  strollerShareAt,
} from "../src/world/strollerShare";

const ROOT = join(import.meta.dirname, "..");
const DT = 1 / 30;

beforeAll(async () => {
  await RAPIER.init();
});

/** The glTF JSON of a .glb (its first chunk). */
function glbJson(path: string): { scenes: Array<{ extras?: Record<string, unknown> }> } {
  const bytes = readFileSync(join(ROOT, path));
  const length = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + length).toString("utf8"));
}

/** 丸の内一丁目 and 高円寺南二丁目 (areas.json: residents and daytime people per km²). */
const MARUNOUCHI = { density: 26, dayDensity: 201_218 };
const KOENJI = { density: 22_529, dayDensity: 25_713 };
const at = (town: typeof KOENJI, hour: number, raining = false, offStreet = false) =>
  strollerShareAt({ ...town, hour, raining, offStreet });

describe("the share of the crowd pushing a stroller (strollerShare.ts)", () => {
  it("is 0 at night, from 21:00 to 6:59, and highest from 9:00 to 16:59", () => {
    for (const h of [21, 22.5, 0, 3, 6.9]) expect(at(KOENJI, h), `${h}`).toBe(0);
    expect(strollerHourFactor(9)).toBe(1);
    expect(strollerHourFactor(16.99)).toBe(1);
    expect(strollerHourFactor(7.5)).toBe(0.6);
    expect(strollerHourFactor(18)).toBe(0.6);
    expect(strollerHourFactor(19)).toBe(0.3);
    expect(strollerHourFactor(20)).toBe(0.1);
  });

  it("is 0.3 times as much in the rain", () => {
    expect(at(KOENJI, 10, true)).toBeCloseTo(at(KOENJI, 10) * 0.3, 10);
  });

  it("is lower in an office district by day than in a residential town (丸の内一丁目 < 高円寺南二丁目)", () => {
    expect(strollerPlace(MARUNOUCHI.density, MARUNOUCHI.dayDensity)).toBeCloseTo(0.5, 3);
    expect(strollerPlace(KOENJI.density, KOENJI.dayDensity)).toBeCloseTo(1.81, 2);
    expect(at(MARUNOUCHI, 10)).toBeLessThan(at(KOENJI, 10));
    expect(at(MARUNOUCHI, 10)).toBeCloseTo(0.0075, 4);
  });

  it("doubles off the streets (a plaza or a park), and never goes above 0.04", () => {
    const residentsOnly = { density: 5000, dayDensity: 0 };
    expect(at(residentsOnly, 10)).toBeCloseTo(0.03, 6);
    expect(at(residentsOnly, 10, false, true)).toBe(0.04);
    expect(at(MARUNOUCHI, 10, false, true)).toBeCloseTo(2 * at(MARUNOUCHI, 10), 10);
  });

  it("allows 1 / 2 / 3 at once by the graphics' crowdScale", () => {
    expect([0.5, 1, 1.4].map(strollerCap)).toEqual([1, 2, 3]);
  });

  it("is worked out again only when the town, the minute or the rain changed (StrollerPlanner)", () => {
    const planner = new StrollerPlanner();
    const town = { ward: "杉並区", town: "高円寺南二丁目", ...KOENJI };
    // 2026-12-04 10:00 JST.
    const ms = Date.UTC(2026, 11, 4, 1, 0);
    const first = planner.next(town, ms, false);
    expect(first?.onStreet).toBeCloseTo(at(KOENJI, 10), 10);
    expect(first?.offStreet).toBeCloseTo(at(KOENJI, 10, false, true), 10);
    expect(planner.next(town, ms + 30_000, false)).toBeNull();
    expect(planner.next(town, ms + 60_000, false)).not.toBeNull();
    expect(planner.next(town, ms + 60_000, true)?.onStreet).toBeCloseTo(at(KOENJI, 10, true), 10);
  });

  it("says of every assumption that it is unverified, and why (streetLifeAssumptions.ts)", () => {
    expect(Object.keys(STREET_LIFE_ASSUMPTIONS)).toContain("strollers");
    for (const [group, entries] of Object.entries(STREET_LIFE_ASSUMPTIONS))
      for (const [name, entry] of Object.entries(entries)) {
        expect(entry.verified, `${group}.${name}`).toBe(false);
        expect(entry.reason.length, `${group}.${name}`).toBeGreaterThan(10);
      }
  });
});

describe("who pushes a stroller (picksStroller: the id's hash, not the spawn sequence)", () => {
  it("over all ages gives the share asked for, though only 4 of the 7 age bands push one", () => {
    for (const share of [0.0075, 0.02, 0.04]) {
      let picked = 0;
      const n = 200_000;
      for (let id = 1; id <= n; id++) if (picksStroller(id, share)) picked++;
      expect(picked / n, `${share}`).toBeGreaterThan(share * 0.93);
      expect(picked / n, `${share}`).toBeLessThan(share * 1.07);
    }
  });

  it("never picks a teenager, nor someone in their 50s or 70s, and nobody at a share of 0", () => {
    for (let id = 1; id <= 5000; id++) {
      if (picksStroller(id, 0)) throw new Error(`picked ${id} at 0`);
      if (!picksStroller(id, 0.5)) continue;
      expect(["20代", "30代", "40代", "60代"]).toContain(profileFor(id).age);
    }
  });
});

describe("the push pose matches stroller.glb and the human skeleton (knowledge/street-characters-blender.md)", () => {
  it("puts the hands where the glb's handle is, and the stroller where its personRoot says", () => {
    const push = glbJson("public/models/stroller.glb").scenes[0].extras?.push as {
      handsL: number[];
      handleCentre: number[];
      personRoot: number[];
      upperArm: number;
      forearm: number;
      frontWheelRadius: number;
      rearWheelRadius: number;
    };
    const hand = pushHand();
    expect(hand.y).toBeCloseTo(0.9992, 4);
    expect(hand.z).toBeCloseTo(0.3605, 4);
    expect(push.handsL[1]).toBeCloseTo(hand.y, 4);
    expect(push.upperArm).toBe(PUSH_UPPER_ARM);
    expect(push.forearm).toBe(PUSH_FOREARM);
    expect(-push.handleCentre[2]).toBeCloseTo(HANDLE_BACK, 6);
    // The person's root is 0.8005 m behind the stroller at a height scale of 1.
    expect(-push.personRoot[2]).toBeCloseTo(strollerReach(1), 4);
    expect(push.frontWheelRadius).toBe(FRONT_WHEEL_RADIUS);
    expect(push.rearWheelRadius).toBe(REAR_WHEEL_RADIUS);
  });
});

/** Pedestrians on open, flat ground with no pavement network, in a real physics world. */
function street(world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })) {
  const scene = new Scene();
  const peds = new Pedestrians(
    scene,
    world,
    () => 0,
    () => true,
  );
  // Nobody but those a test puts there (the tests of the crowd set their own).
  peds.crowd = 0;
  return { peds, scene, world };
}

/** Private parts of Pedestrians the tests reach: the spawn sequence, the next id, spawning at a spot. */
type Insides = {
  spawnSeed: number;
  nextId: number;
  spawn(at: Vector3, heading: number, isOffStreet?: boolean): Pedestrian;
};
const insides = (peds: Pedestrians) => peds as unknown as Insides;

/** The first id from `from` on who pushes a stroller whenever there is a share (an eligible age). */
function eligibleId(from = 1): number {
  for (let id = from; ; id++) if (picksStroller(id, 1)) return id;
}

/** Someone pushing a stroller at `spot`, facing `heading` (the id chosen so that they do). */
function pusher(peds: Pedestrians, spot: Vector3, heading = 0): Pedestrian {
  peds.strollerShare = () => 1;
  peds.strollerMax = 99;
  insides(peds).nextId = eligibleId(insides(peds).nextId);
  const p = insides(peds).spawn(spot, heading);
  expect(p.stroller).toBeDefined();
  return p;
}
/** A share that picks everyone off the streets and nobody on them. */
const offOnly = (offStreet: boolean) => (offStreet ? 1 : 0);
const FOCUS = new Vector3(0, 0, 0);
const frame = (peds: Pedestrians, dt = DT, carSpeed = 0) =>
  peds.update(dt, FOCUS, FOCUS, carSpeed, new Vector3(0, 0, 1));

describe("people pushing a stroller in the crowd (Pedestrians)", () => {
  it("has nobody pushing one while strollerShare is null (tests, tools, ?traffic=full)", () => {
    const { peds } = street();
    peds.crowd = 30;
    for (let i = 0; i < 10; i++) frame(peds, 0);
    expect(peds.list.length).toBe(30);
    expect(peds.strollers()).toBe(0);
  });

  it("spawns the same people at the same spots, from the same sequence, with strollers or without", () => {
    const plain = street().peds;
    const withStrollers = street().peds;
    withStrollers.strollerShare = () => 1;
    withStrollers.strollerMax = 3;
    for (const peds of [plain, withStrollers]) {
      peds.crowd = 30;
      // dt 0: nobody walks, so the spots are where fill() put them.
      for (let i = 0; i < 10; i++) frame(peds, 0);
    }
    expect(withStrollers.strollers()).toBe(3);
    expect(insides(withStrollers).spawnSeed).toBe(insides(plain).spawnSeed);
    expect(withStrollers.list.map((p) => p.profile.name)).toEqual(plain.list.map((p) => p.profile.name));
    expect(withStrollers.list.map((p) => p.object.position.toArray())).toEqual(
      plain.list.map((p) => p.object.position.toArray()),
    );
  });

  it("draws at the off-street share only for people away from a pavement network that is there", () => {
    // No network yet: everyone's walk is null, but nobody counts as off the streets.
    const before = street().peds;
    before.strollerShare = offOnly;
    before.strollerMax = 3;
    before.crowd = 30;
    for (let i = 0; i < 10; i++) frame(before, 0);
    expect(before.strollers()).toBe(0);
    // A network with no street near anyone: all of them wander open ground (a plaza or a park).
    const park = street().peds;
    park.setNetwork({ attach: () => null, isRoadway: () => false } as unknown as SidewalkNetwork);
    park.strollerShare = offOnly;
    park.strollerMax = 3;
    park.crowd = 30;
    for (let i = 0; i < 10; i++) frame(park, 0);
    expect(park.strollers()).toBe(3);
  });

  it("keeps to the cap, takes the stroller role and a slower pace, and is recorded for the replay", () => {
    const { peds } = street();
    peds.strollerShare = () => 1;
    peds.strollerMax = 2;
    peds.crowd = 30;
    for (let i = 0; i < 10; i++) frame(peds, 0);
    const pushers = peds.list.filter((p) => p.stroller);
    expect(pushers.length).toBe(2);
    // The talk panel translates the role by its Japanese text (translateWord, talk.role.*).
    expect(ja["talk.role.stroller"]).toBe(STROLLER_ROLE);
    for (const p of pushers) {
      expect(p.profile.role).toBe(STROLLER_ROLE);
      expect(p.speed).toBeGreaterThanOrEqual(1.0);
      expect(p.speed).toBeLessThanOrEqual(1.16 + 1e-9);
      expect(p.object.userData.replay).toMatchObject({ type: "human", stroller: true });
      // Its own name and age (the profile from the id), only the role changed.
      expect(p.profile.name).toBe(profileFor(p.profile.id).name);
    }
    for (const p of peds.list.filter((q) => !q.stroller)) {
      expect(p.profile.role).toBe(profileFor(p.profile.id).role);
      expect(p.object.userData.replay.stroller).toBeUndefined();
    }
  });

  it("holds the stroller in front at the push pose, with no umbrella in the rain, and rolls its wheels", () => {
    const { peds } = street();
    peds.raining = true;
    const p = pusher(peds, new Vector3(0, 0, 100), 0);
    const ride = p.stroller;
    if (!ride) throw new Error("no stroller");
    const height = p.object.scale.x;
    expect(ride.model.object.parent).toBe(p.object);
    expect(ride.model.object.position.z * height).toBeCloseTo(strollerReach(height), 6);
    expect(ride.model.object.scale.x * height).toBeCloseTo(1, 6);
    for (let i = 0; i < 30; i++) frame(peds);
    for (const k of [0, 1] as const) {
      expect(p.model.arms[k].rotation.x).toBe(PUSH_UPPER_ARM);
      expect(p.model.forearms[k].rotation.x).toBe(PUSH_FOREARM);
    }
    expect(p.model.umbrella.visible).toBe(false);
    const walked = p.object.position.distanceTo(new Vector3(0, 0, 100));
    expect(walked).toBeGreaterThan(0.5);
    expect(ride.model.frontWheels[0].rotation.x).toBeCloseTo(walked / FRONT_WHEEL_RADIUS, 1);
    expect(ride.model.rearWheels[0].rotation.x).toBeCloseTo(walked / REAR_WHEEL_RADIUS, 1);
  });

  it("does not film (both hands on the handle), and WitnessPhones would not pick them", () => {
    const { peds } = street();
    const p = pusher(peds, new Vector3(0, 0, 100));
    expect(peds.canFilm(p)).toBe(false);
    expect(peds.startFilming(p, 5, () => new Group())).toBe(false);
    expect(p.state).toBe("walk");
    expect(p.phone).toBeNull();
  });

  it("dodges at 2.5 m/s and turns at 6 rad/s, not at once", () => {
    const { peds } = street();
    const p = pusher(peds, new Vector3(0, 0, 10), Math.PI);
    const before = p.heading;
    // A car at 15 m/s coming along +Z, 10 m behind them: they hop aside, a quarter turn away.
    peds.update(DT, FOCUS, new Vector3(0, 0, 0), 15, new Vector3(0, 0, 1));
    expect(p.state).toBe("dodge");
    expect(Math.abs(p.heading - before)).toBeLessThanOrEqual(6 * DT + 1e-9);
    const from = p.object.position.clone();
    for (let i = 0; i < 6; i++) peds.update(DT, FOCUS, new Vector3(0, 0, -100), 0, new Vector3(0, 0, 1));
    expect(p.object.position.distanceTo(from) / (6 * DT)).toBeLessThanOrEqual(2.5 + 1e-6);
  });

  it("leaves the stroller standing when they fall; once up they walk back to it, and it does not move", () => {
    const { peds, scene } = street();
    const p = pusher(peds, new Vector3(0, 0, 100), 0.4);
    const ride = p.stroller;
    if (!ride) throw new Error("no stroller");
    frame(peds);
    // Shoved hard by a car (massContacts): they go down and slide off sideways, 3 m/s.
    p.mass.shoved = true;
    p.mass.vx = 6;
    frame(peds);
    expect(p.state).toBe("fallen");
    expect(ride.held).toBe(false);
    expect(ride.model.object.parent).toBe(scene);
    const left = ride.model.object.position.clone();
    const leftYaw = ride.model.object.rotation.y;
    for (let i = 0; i < 10; i++) frame(peds);
    // They tip over; the stroller does not.
    expect(p.object.rotation.x).toBeGreaterThan(1);
    expect(ride.model.object.rotation.x).toBe(0);
    expect(ride.model.object.rotation.z).toBe(0);
    expect(ride.model.object.scale.x).toBe(1);
    for (let t = 0; t < 3.6; t += DT) frame(peds);
    expect(p.state).toBe("walk");
    expect(ride.held).toBe(false);
    // The slide took them metres away: they walk back rather than the stroller gliding to them.
    const reach = strollerReach(p.object.scale.x);
    const handle = new Vector3(left.x - Math.sin(leftYaw) * reach, 0, left.z - Math.cos(leftYaw) * reach);
    expect(p.object.position.distanceTo(handle)).toBeGreaterThan(2);
    for (let t = 0; t < 8 && !ride.held; t += DT) {
      frame(peds);
      if (!ride.held) expect(ride.model.object.position.distanceTo(left)).toBeLessThan(1e-9);
    }
    expect(ride.held).toBe(true);
    expect(ride.model.object.parent).toBe(p.object);
    // Taken up where it stood, facing the way it stood.
    expect(p.object.position.distanceTo(handle)).toBeLessThan(1e-6);
    expect(Math.abs(Math.sin(p.heading - leftYaw))).toBeLessThan(1e-6);
  });

  it("turns to the player over a moment when talked to, not with a swing of the stroller", () => {
    const { peds } = street();
    const p = pusher(peds, new Vector3(0, 0, 100), 0);
    frame(peds);
    const before = p.heading;
    // The player stands behind them: a half turn.
    peds.startTalk(p, new Vector3(0, 0, 98));
    expect(p.heading).toBe(before);
    frame(peds);
    expect(Math.abs(p.heading - before)).toBeCloseTo(6 * DT, 6);
    for (let t = 0; t < 1; t += DT) frame(peds);
    expect(Math.abs(Math.cos(p.heading - Math.PI))).toBeCloseTo(1, 6);
  });

  it("leaves it standing when the car hurts them, and retires it with them", () => {
    const { peds, scene } = street();
    const p = pusher(peds, new Vector3(0, 0, 100), 0);
    const ride = p.stroller;
    if (!ride) throw new Error("no stroller");
    frame(peds);
    peds.knockDown(p);
    for (let i = 0; i < 15; i++) frame(peds);
    expect(ride.model.object.parent).toBe(scene);
    expect(ride.model.object.rotation.x).toBe(0);
    expect(p.object.rotation.x).toBeGreaterThan(1);
    const disposed: Object3D[] = [];
    ride.model.object.addEventListener("dispose", () => disposed.push(ride.model.object));
    peds.rescue(p);
    expect(ride.model.object.parent).toBeNull();
    expect(disposed).toHaveLength(1);
  });

  it("moves a stroller left standing with the world when it is re-anchored", () => {
    const { peds } = street();
    const p = pusher(peds, new Vector3(0, 0, 100), 0);
    const ride = p.stroller;
    if (!ride) throw new Error("no stroller");
    frame(peds);
    peds.knockDown(p);
    const before = ride.model.object.position.clone();
    const centre = ride.centre.clone();
    peds.transform((v) => v.add(new Vector3(5, 0, -3)), 0);
    expect(ride.model.object.position.toArray()).toEqual(before.add(new Vector3(5, 0, -3)).toArray());
    expect(ride.centre.toArray()).toEqual(centre.add(new Vector3(5, 0, -3)).toArray());
  });

  it("gives the autopilot the stroller's centre as well as the person (obstaclePoints)", () => {
    const { peds } = street();
    const p = pusher(peds, new Vector3(0, 0, 100), 0);
    const other = pusher(peds, new Vector3(20, 0, 100), 0);
    frame(peds, 0);
    const points = peds.obstaclePoints();
    expect(points).toContain(p.object.position);
    const reach = strollerReach(p.object.scale.x) + STROLLER_BOX.centreZ;
    const ahead = new Vector3(0, 0, 100 + reach);
    expect(points.some((q) => q.distanceTo(ahead) < 1e-6)).toBe(true);
    expect(points).toHaveLength(4);
    // Someone talking is left out, with their stroller (as before).
    peds.startTalk(other, new Vector3(20, 0, 99));
    expect(peds.obstaclePoints()).toHaveLength(2);
  });

  it("adds the stroller's box to their body, on the same mass, and owns it in byCollider", () => {
    const { peds, world } = street();
    const p = pusher(peds, new Vector3(0, 0, 20), 0);
    frame(peds);
    const body = p.body;
    if (!body) throw new Error("no body");
    expect(body.numColliders()).toBe(2);
    const box = body.collider(1);
    expect(peds.byCollider(box.handle)).toBe(p);
    expect(peds.byCollider(body.collider(0).handle)).toBe(p);
    const contacts = massContactsFor(world);
    expect(contacts.bodyOf(box.handle)).toBe(p.mass);
    expect(p.mass.mass).toBeGreaterThan(STROLLER_KG.value + 30);
    // Their body goes when they fall, the box with it.
    p.mass.shoved = true;
    p.mass.vx = 3;
    frame(peds);
    expect(p.body).toBeNull();
    expect(contacts.bodyOf(box.handle)).toBeNull();
  });
});

/** The player's car (the real Vehicle, with its driver) settled at the origin facing +Z, braked. */
function parkedCar() {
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
  return { world, contacts, car, peds: street(world).peds };
}

/** Touching points (distance under 1 cm) between the car's chassis and any collider of `body`. */
function touching(world: RAPIER.World, car: Vehicle, body: RAPIER.RigidBody): number {
  let points = 0;
  for (let i = 0; i < body.numColliders(); i++)
    world.contactPair(car.chassis, body.collider(i), (manifold) => {
      for (let k = 0; k < manifold.numContacts(); k++) if (manifold.contactDist(k) < 0.01) points++;
    });
  return points;
}

/** Standing still (talking keeps them put; the car is not seen as a threat at 0). */
function stand(peds: Pedestrians, p: Pedestrian): void {
  peds.startTalk(p, p.object.position.clone().add(new Vector3(Math.sin(p.heading), 0, Math.cos(p.heading))));
}

/**
 * The player's car coasting at `kmh` along +Z into someone pushing a stroller, the game's way round:
 * world.step, massContacts.afterStep, then the crowd's frame (which carries a shoved person and moves
 * their kinematic bodies). `prepare` puts them in the state to be hit in (standing, or down). Returns
 * the blows on any massive body.
 */
function driveInto(kmh: number, place: (peds: Pedestrians) => Pedestrian, prepare = stand) {
  const { world, contacts, car, peds } = parkedCar();
  const p = place(peds);
  prepare(peds, p);
  peds.update(0, FOCUS, FOCUS, 0, new Vector3(0, 0, 1));
  world.step();
  car.body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true);
  const blows: ReturnType<typeof contacts.takeBlows> = [];
  for (let t = 0; t < 3; t += 1 / 60) {
    car.update(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    world.step();
    contacts.afterStep(1 / 60);
    blows.push(...contacts.takeBlows());
    peds.update(1 / 60, FOCUS, FOCUS, 0, new Vector3(0, 0, 1));
  }
  return { p, peds, blows };
}

describe("the stroller's box is where the stroller is from the first physics step", () => {
  it("touches nothing on the step right after the body is made (turned to their heading)", () => {
    const { world, car, peds } = parkedCar();
    // Behind the car, facing away from it: the stroller 0.76 m further away. Unturned, the box would
    // stand 0.76 m toward the car (world +Z), over its rear bumper.
    const p = pusher(peds, new Vector3(0, 0, -3.2), Math.PI);
    peds.update(0, FOCUS, FOCUS, 0, new Vector3(0, 0, 1));
    const body = p.body;
    if (!body) throw new Error("no body");
    world.step();
    expect(body.collider(1).translation().z).toBeLessThan(-3.2 - 0.5);
    expect(touching(world, car, body)).toBe(0);
  });
});

describe("a stroller left standing stays an obstacle (the user's decision: a collider, not falling over)", () => {
  it("keeps a box while they are down, pushed along upright, and books nothing more", () => {
    // They were hurt facing the car; the stroller stands between, in its path.
    const { p, peds, blows } = driveInto(
      10,
      (q) => pusher(q, new Vector3(0, 0, 4.4), Math.PI),
      (q, who) => {
        q.update(0, FOCUS, FOCUS, 0, new Vector3(0, 0, 1));
        q.knockDown(who);
      },
    );
    const ride = p.stroller;
    if (!ride) throw new Error("no stroller");
    expect(ride.held).toBe(false);
    const standing = ride.stand;
    if (!standing) throw new Error("no standing body");
    expect(peds.byCollider(standing.collider(0).handle)).toBe(p);
    // The car met it: blows on its own mass, which has no owner (main.ts books blows on people only).
    expect(blows.length).toBeGreaterThan(0);
    for (const blow of blows) {
      expect(blow.body).toBe(ride.standMass);
      expect(blow.body.owner).toBeNull();
    }
    // Pushed along the car's way, still upright.
    expect(ride.model.object.position.z).toBeGreaterThan(4.4 - strollerReach(p.object.scale.x) + 0.3);
    expect(ride.model.object.rotation.x).toBe(0);
    expect(ride.model.object.rotation.z).toBe(0);
  });
});

describe("a hit on the stroller is a hit on the person pushing it (the user's decision)", () => {
  it.each([
    // Facing the car, the stroller between them: the box takes the blow head on.
    ["head on, the stroller in front of them", 0, 4.4, Math.PI],
    // Crossing in front of the car from its right, the person outside its path: only the stroller is hit,
    // at the end of a 0.76 m lever.
    ["from the side, only the stroller in the car's path", 1.36, 3.6, -Math.PI / 2],
  ])("books an injury accident for a car coasting from 10 km/h: %s", (_, x, z, heading) => {
    const { p, blows } = driveInto(10, (peds) => pusher(peds, new Vector3(x, 0, z), heading));
    expect(blows.length).toBeGreaterThan(0);
    const first = blows[0];
    expect(first.body).toBe(p.mass);
    expect(first.body.owner).toBe(p);
    const judged = judgePedestrianBlow(first.impact);
    // About 8 km/h at the blow (coasting from 10); the pair takes nearly the car's speed.
    expect(judged.carKmh).toBeGreaterThan(7);
    expect(judged.victimKmh).toBeGreaterThan(6);
    expect(judged.isAccident).toBe(true);
  });
});
