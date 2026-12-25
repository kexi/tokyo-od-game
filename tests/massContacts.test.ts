import { readFileSync } from "node:fs";
import { join } from "node:path";
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";

// The real physics car, without its glTF body (loaded by the browser): wheels and lamps only.
vi.mock("../src/game/carModel", () => ({
  WHEEL_RADIUS: 0.36,
  createCarModel: () => {
    const wheels = [0, 1, 2, 3].map(() => new Group().add(new Group()));
    return { root: new Group(), wheels, headlights: [], setLights: () => {} };
  },
}));

import { injuryViolation } from "../src/game/traffic";
import { CollisionStarts } from "../src/physics/collisionStarts";
import { centralImpact, MassiveBody, massContactsFor, restitution } from "../src/physics/massContacts";
import { ADULT_KG, laden, type MassClass, VEHICLE_SPECS, yawInertia } from "../src/physics/masses";
import { judgePedestrianBlow } from "../src/game/pedestrianBlow";
import { STANDING_KMH } from "../src/game/motion";
import { Vehicle } from "../src/physics/vehicle";

beforeAll(async () => {
  await RAPIER.init();
});

const DT = 1 / 60;

type Target = { body: RAPIER.RigidBody; collider: RAPIER.Collider; mass: MassiveBody };

/**
 * The player's car (with its driver) driving at `kmh` along +Z into a kinematic body with a mass,
 * on a flat road, the game's way round: world.step, then massContacts.afterStep; the target's
 * owner moves it by its shove each step, as TrafficAI and Pedestrians do each frame.
 */
function crash(kmh: number, makeTarget: (world: RAPIER.World) => Target, seconds = 1.5) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));
  const contacts = massContactsFor(world);
  const car = new Vehicle(world);
  car.setOccupants([{ seat: "driver", kg: ADULT_KG }]);
  car.teleport(new Vector3(0, 0.9, 0), 0);
  for (let i = 0; i < 90; i++) {
    car.update(DT, { throttle: 0, brake: 1, steer: 0, handbrake: false, brakeOnly: true });
    world.step();
  }
  const target = makeTarget(world);
  contacts.add(target.collider, target.mass);
  const events = new RAPIER.EventQueue(true);
  car.body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true);
  let started = 0;
  // Coasting (no pedal: the game's light rolling brake) through the blow.
  for (let t = 0; t < seconds; t += DT) {
    car.update(DT, { throttle: 0, brake: 0, steer: 0, handbrake: false });
    world.step(events);
    contacts.afterStep(DT);
    const m = target.mass;
    if (m.shoved) {
      const p = target.body.translation();
      target.body.setNextKinematicTranslation({ x: p.x + m.vx * DT, y: p.y, z: p.z + m.vz * DT });
      m.slow(DT);
      m.x = p.x + m.vx * DT;
      m.z = p.z + m.vz * DT;
    }
    events.drainCollisionEvents((h1, h2, isStart) => {
      const isOurs = [h1, h2].includes(car.chassis.handle) && [h1, h2].includes(target.collider.handle);
      if (isStart && isOurs) started++;
    });
  }
  return { car, impact: contacts.recentImpact(target.collider.handle, 10_000), started, target, contacts };
}

/** A standing pedestrian (the game's capsule) 6 m ahead. */
const pedestrian = (kg: number) => (world: RAPIER.World) => {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0.9, 6));
  const collider = world.createCollider(
    RAPIER.ColliderDesc.capsule(0.55, 0.28).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
    body,
  );
  const mass = new MassiveBody(kg, kg * 0.025, 0.6 * 9.81, "person");
  mass.setMotion(0, 6, 0, 0, 0);
  return { body, collider, mass };
};

/** A parked vehicle of `kg` across the lane, 8 m ahead (the car hits its side). */
const parked = (kg: number, length: number, width: number, height: number) => (world: RAPIER.World) => {
  const z = 8 + width / 2;
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(0, 0.86, z)
      .setRotation({ x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }),
  );
  const collider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(width / 2, height / 2, length / 2).setTranslation(0, height / 2 - 0.86, 0),
    body,
  );
  const mass = new MassiveBody(kg, yawInertia(kg, length, width), 0.35 * 9.81, "vehicle");
  mass.setMotion(0, z, 0, 0, 0);
  return { body, collider, mass };
};

describe("collisions by both masses (massContacts.ts)", () => {
  it("lets a 60 kg pedestrian barely slow a car at 30 km/h, and throws them at nearly its speed", () => {
    const { car, impact, started } = crash(30, pedestrian(60), 0.5);
    // The same half second with nobody in the way (the target far off the road).
    const free = crash(
      30,
      (world) => {
        const t = pedestrian(60)(world);
        t.body.setTranslation({ x: 50, y: 0.9, z: 6 }, true);
        return t;
      },
      0.5,
    ).car.forwardSpeed();
    expect(started).toBeGreaterThan(0);
    expect(impact).not.toBeNull();
    if (!impact) return;
    // The car loses 60/(1450+60) of its speed at the blow (≈ 1.2 km/h), plus half a second's rolling.
    expect(impact.dvCar * 3.6).toBeLessThan(2);
    expect(car.forwardSpeed() / free).toBeGreaterThan(0.95);
    // Carried at the car's speed: Δv = m_car/(m_car + 60)·v, about 0.96 of the closing speed (the
    // car has coasted to about 27 km/h by the time it gets there).
    expect(impact.closing * 3.6).toBeGreaterThan(25);
    expect(impact.dvOther / impact.closing).toBeGreaterThan(0.93);
    expect(impact.dvOther / impact.closing).toBeLessThan(1);
  });

  it("reports each blow with what was hit, even after its collider is gone (accidents at 50 km/h)", () => {
    // What it guarantees: the game books the accident from takeBlows(), which names the body hit
    // (its owner, the Pedestrian) — at 50 km/h the person was bowled over and their collider dropped
    // before the contact events were read, and no accident was booked (seen in the game).
    const owner = { name: "歩行者" };
    const { contacts, target, car } = crash(
      50,
      (world) => {
        const t = pedestrian(60)(world);
        t.mass.owner = owner;
        return t;
      },
      0.6,
    );
    const blows = contacts.takeBlows();
    expect(blows.length).toBeGreaterThan(0);
    expect(blows[0].body).toBe(target.mass);
    expect(blows[0].body.owner).toBe(owner);
    expect(blows[0].car).toBe(car.chassis);
    expect(blows[0].impact.dvOther * 3.6).toBeGreaterThan(40);
    // Taken once: the next call has none left.
    expect(contacts.takeBlows()).toHaveLength(0);
  });

  it("gives clearly different Δv for a parked kei car and a bus", () => {
    const kei = crash(30, parked(VEHICLE_SPECS.kei.curbKg, 3.4, 1.48, 1.8));
    const bus = crash(30, parked(laden("bus", 0), 10.43, 2.49, 3.05));
    expect(kei.impact && bus.impact).toBeTruthy();
    if (!kei.impact || !bus.impact) return;
    // Kei: about 970/(1450+970) of the closing speed (and a little bounce) on the car; bus: nearly all.
    expect(bus.impact.dvCar).toBeGreaterThan(2 * kei.impact.dvCar);
    expect(kei.impact.dvOther).toBeGreaterThan(4 * bus.impact.dvOther);
    // Into the kei car the car carries on pushing it; the bus stops it, or bounces it back.
    expect(kei.car.forwardSpeed()).toBeGreaterThan(0.5);
    expect(bus.car.forwardSpeed()).toBeLessThan(0.5);
    expect(kei.target.body.translation().z).toBeGreaterThan(8 + 0.74 + 0.5);
  });

  it("still reports the contact as a collision event (the solver groups only drop the forces)", () => {
    expect(crash(20, parked(1350, 4.3, 1.84, 1.2)).started).toBeGreaterThan(0);
  });
});

/**
 * A person walking at `walkKmh` along −Z into the player's vehicle standing on its brakes (at a red
 * light), the game's way round as in crash(); the blows massContacts reported to the game.
 * `asleepWith`: the car stood until its body slept, with this velocity left on it.
 */
function walkInto(massClass: MassClass, walkKmh: number, asleepWith?: { x: number; y: number; z: number }) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));
  const contacts = massContactsFor(world);
  const car = new Vehicle(world, {}, massClass);
  car.setOccupants([{ seat: "driver", kg: ADULT_KG }]);
  car.teleport(new Vector3(0, 0.9, 0), 0);
  const held = { throttle: 0, brake: 1, steer: 0, handbrake: false, brakeOnly: true };
  for (let i = 0; i < 90; i++) {
    car.update(DT, held);
    world.step();
  }
  if (asleepWith) {
    for (let i = 0; i < 40 / DT && !car.body.isSleeping(); i++) {
      car.update(DT, held);
      world.step();
    }
    car.body.setLinvel(asleepWith, false);
    expect(car.body.isSleeping()).toBe(true);
  }
  const target = pedestrian(60)(world);
  target.body.setTranslation({ x: 0, y: 0.9, z: 4 }, true);
  const walk = walkKmh / 3.6;
  target.mass.setMotion(0, 4, 0, -walk, 0);
  contacts.add(target.collider, target.mass);
  const blows: ReturnType<typeof contacts.takeBlows> = [];
  for (let t = 0; t < 3; t += DT) {
    car.update(DT, held);
    world.step();
    contacts.afterStep(DT);
    blows.push(...contacts.takeBlows());
    const m = target.mass;
    const p = target.body.translation();
    // Walking on (Pedestrians.update) until the car shoves them, then carried by the shove.
    const vx = m.shoved ? m.vx : 0;
    const vz = m.shoved ? m.vz : -walk;
    if (m.shoved) m.slow(DT);
    target.body.setNextKinematicTranslation({ x: p.x + vx * DT, y: p.y, z: p.z + vz * DT });
    m.setMotion(p.x + vx * DT, p.z + vz * DT, vx, vz, 0);
  }
  return blows;
}

describe("whether a blow with a person is the driver's accident (pedestrianBlow.ts)", () => {
  // What it guarantees: a person walking into the player's standing vehicle is not booked as the
  // driver's accident (it was, from the closing speed), whatever its mass; a moving one still is.
  it.each([
    ["the player's car", "playerCar" as const],
    // Light enough that the shove shows in its speed after the step (what speedKmh() would read).
    ["a 243 kg motorbike with its rider", "motorbike" as const],
  ])("is not an accident when a person walks into %s standing at a light", (_, massClass) => {
    const blows = walkInto(massClass, 5);
    expect(blows.length).toBeGreaterThan(0);
    for (const blow of blows) {
      const judged = judgePedestrianBlow(blow.impact);
      // The blow itself is real (they bounce off at about their walking pace)…
      expect(blow.impact.closing * 3.6).toBeGreaterThan(3);
      // …but the car stood going into it.
      expect(judged.carKmh).toBeLessThan(STANDING_KMH);
      expect(judged.isAccident).toBe(false);
    }
  });

  // The velocity is the one read in the game (vehicleControls.test.ts): 1.2 km/h over the ground, more
  // than a standing car may have, and people beside a car held in a narrow street were booked as hit.
  it("is not an accident when a person walks into a car asleep, whatever velocity its body kept", () => {
    const blows = walkInto("playerCar", 5, { x: -0.227, y: 0.787, z: -0.235 });
    expect(blows.length).toBeGreaterThan(0);
    for (const blow of blows) {
      const judged = judgePedestrianBlow(blow.impact);
      expect(judged.carKmh).toBeLessThan(STANDING_KMH);
      expect(judged.isAccident).toBe(false);
    }
  });

  it("is an accident when the moving car knocks a person down, booked at the car's own speed", () => {
    const { contacts } = crash(30, pedestrian(60), 0.5);
    const [blow] = contacts.takeBlows();
    expect(blow).toBeDefined();
    const judged = judgePedestrianBlow(blow.impact);
    expect(judged.isAccident).toBe(true);
    // Coasted from 30 km/h to the person 6 m on; not the closing speed plus the car's Δv.
    expect(judged.carKmh).toBeGreaterThan(25);
    expect(judged.carKmh).toBeLessThanOrEqual(30);
    expect(judged.victimKmh).toBeGreaterThan(20);
  });

  it("is an accident when a creeping car (above 1 km/h) touches a person: only a standstill is theirs", () => {
    const judged = judgePedestrianBlow({ carSpeed: 2 / 3.6, dvOther: 5 / 3.6 });
    expect(judged.isAccident).toBe(true);
  });
});

/** The speed (km/h) a blow at `kmh` gives a person, from both masses. */
const victimKmh = (strikerKg: number, kmh: number, victimKg = 60) => {
  const closing = kmh / 3.6;
  return centralImpact(strikerKg, victimKg, closing, restitution(closing, "person")).dv2 * 3.6;
};

/** Energy (J) a 60 kg person takes from a striker of `kg` at 22 km/h. */
const energy = (kg: number) => centralImpact(kg, 60, 22 / 3.6, 0).energy;

describe("injury severity from the blow, not the car's speed", () => {
  it("keeps the old tiers for a car hitting a pedestrian (Δv ≈ 0.96 of the speed)", () => {
    const car = 1390 + ADULT_KG;
    expect(injuryViolation(victimKmh(car, 15)).points).toBe(3);
    expect(injuryViolation(victimKmh(car, 30)).points).toBe(6);
    expect(injuryViolation(victimKmh(car, 50)).points).toBe(9);
    expect(injuryViolation(victimKmh(car, 70)).points).toBe(13);
  });

  it("hurts more from a heavier vehicle at the same speed, less from a light one", () => {
    const bike = VEHICLE_SPECS.motorbike.curbKg + ADULT_KG;
    const car = 1390 + ADULT_KG;
    const bus = laden("bus", 400);
    // At 22 km/h: a car gives 21 km/h (6 points), a 250 cc bike with its rider 17.6 km/h (3 points).
    expect(injuryViolation(victimKmh(car, 22)).points).toBe(6);
    expect(injuryViolation(victimKmh(bike, 22)).points).toBe(3);
    expect(victimKmh(bus, 22)).toBeGreaterThan(victimKmh(car, 22));
    // And the energy taken by the person grows with the striker's mass at the same speed.
    expect(energy(bus)).toBeGreaterThan(energy(car));
    expect(energy(car)).toBeGreaterThan(energy(bike));
    // A child (30 kg) takes more Δv than a heavy adult (90 kg) from the same bike.
    expect(victimKmh(bike, 22, 30)).toBeGreaterThan(victimKmh(bike, 22, 90));
  });

  it("bounces cars off each other a little at low speed and hardly at all in a hard crash", () => {
    expect(restitution(5 / 3.6, "vehicle")).toBeCloseTo(0.4, 5);
    expect(restitution(60 / 3.6, "vehicle")).toBeCloseTo(0.1, 5);
    expect(restitution(30 / 3.6, "person")).toBe(0);
  });
});

/**
 * The player's car coasting at `kmh` along +Z into a target moved `phase` m further on, with
 * `stepsPerFrame` physics steps to a frame, the game's way round: each step car.update, the world's
 * step, massContacts.afterStep and the target's shove, and the contact events read once after the
 * frame's steps. `read` says how the steps keep the events: through CollisionStarts (the game), or
 * Rapier's queue read once a frame (the game before). What it reports: the starts of the car and the
 * target seen, and whether the blow's mass record was there when the first one was read.
 */
function frameStarts(
  kmh: number,
  makeTarget: (world: RAPIER.World) => Target,
  stepsPerFrame: number,
  phase: number,
  read: "collisionStarts" | "queueOnce",
) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));
  const contacts = massContactsFor(world);
  const car = new Vehicle(world);
  car.setOccupants([{ seat: "driver", kg: ADULT_KG }]);
  car.teleport(new Vector3(0, 0.9, 0), 0);
  for (let i = 0; i < 90; i++) {
    car.update(DT, { throttle: 0, brake: 1, steer: 0, handbrake: false, brakeOnly: true });
    world.step();
  }
  const target = makeTarget(world);
  const p0 = target.body.translation();
  target.body.setTranslation({ x: p0.x, y: p0.y, z: p0.z + phase }, true);
  target.mass.setMotion(p0.x, p0.z + phase, 0, 0, 0);
  contacts.add(target.collider, target.mass);
  const queue = new RAPIER.EventQueue(true);
  const starts = new CollisionStarts(queue);
  car.body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true);
  let seen = 0;
  let firstHasRecord: boolean | null = null;
  const before: number[] = [];
  const after: number[] = [];
  const speeds: number[][] = [];
  const onStart = (h1: number, h2: number, step: number) => {
    const isOurs = [h1, h2].includes(car.chassis.handle) && [h1, h2].includes(target.collider.handle);
    if (!isOurs) return;
    seen++;
    speeds.push([before[step], after[step]]);
    firstHasRecord ??= contacts.recentImpact(target.collider.handle) !== null;
  };
  for (let frame = 0; frame < Math.ceil(120 / stepsPerFrame); frame++) {
    for (let s = 0; s < stepsPerFrame; s++) {
      const velocity = car.body.linvel();
      before[s] = Math.hypot(velocity.x, velocity.z) * 3.6;
      car.update(DT, { throttle: 0, brake: 0, steer: 0, handbrake: false });
      const keepStarts = read === "collisionStarts";
      const began = keepStarts ? starts.step(world) : false;
      if (!keepStarts) world.step(queue);
      contacts.afterStep(DT);
      after[s] = began || !keepStarts ? Math.abs(car.speedKmh()) : NaN;
      const m = target.mass;
      if (!m.shoved) continue;
      const p = target.body.translation();
      target.body.setNextKinematicTranslation({ x: p.x + m.vx * DT, y: p.y, z: p.z + m.vz * DT });
      m.slow(DT);
      m.x = p.x + m.vx * DT;
      m.z = p.z + m.vz * DT;
    }
    if (read === "collisionStarts") starts.drain(onStart);
    else queue.drainCollisionEvents((h1, h2, started) => started && onStart(h1, h2, stepsPerFrame - 1));
  }
  world.free();
  return { seen, firstHasRecord, speeds };
}

describe("collision starts over a frame of several physics steps (collisionStarts.ts)", () => {
  // What it guarantees: on a frame of 2 or 3 steps (under 60 fps) the contact loop still sees the
  // start of a blow, with its mass record: the queue drains itself before each step, and read once
  // a frame it dropped the starts of all but the last step (no accident, no traffic_contact).
  it.each([
    ["a parked 1,400 kg car", parked(1400, 4.5, 1.7, 1.4)],
    ["a parked 81 kg bicycle", parked(81, 1.85, 0.6, 1.85)],
  ])(
    "sees the start of a 20 km/h blow on %s at every phase of the frame, as at one step a frame",
    (_, target) => {
      // 16 phases 0.029 m apart: over the 0.28 m the car covers in a frame of 3 steps.
      const phases = Array.from({ length: 16 }, (_phase, i) => i * 0.029);
      const oneStep = phases.map((phase) => frameStarts(20, target, 1, phase, "collisionStarts"));
      expect(Math.min(...oneStep.map((run) => run.seen))).toBeGreaterThan(0);
      for (const stepsPerFrame of [2, 3, 4]) {
        const kept = phases.map((phase) => frameStarts(20, target, stepsPerFrame, phase, "collisionStarts"));
        expect(kept.map((run) => run.seen)).toEqual(oneStep.map((run) => run.seen));
        expect(kept.map((run) => run.speeds)).toEqual(oneStep.map((run) => run.speeds));
        expect(
          kept
            .flatMap((run) => run.speeds)
            .flat()
            .every(Number.isFinite),
        ).toBe(true);
        expect(kept.every((run) => run.firstHasRecord === true)).toBe(true);
        // The same blows read the way the game did: some starts are gone (the case is not one that
        // keeps them anyway).
        const once = phases.map((phase) => frameStarts(20, target, stepsPerFrame, phase, "queueOnce"));
        expect(once.filter((run) => run.seen === 0).length).toBeGreaterThan(0);
      }
    },
  );

  it("keeps only the starts, of every step of the frame, oldest first, and gives each one once", () => {
    // A world whose steps report scripted events; as in Rapier's queue (autoDrain), each step's
    // events replace the last step's.
    type Event = [number, number, boolean];
    const script: Event[][] = [
      [
        [1, 2, true],
        [3, 4, false],
      ],
      [[5, 6, true]],
      [],
      [
        [7, 8, true],
        [9, 10, true],
      ],
      [[11, 12, true]],
    ];
    let pending: Event[] = [];
    const world = { step: () => (pending = script.shift() ?? []) } as unknown as RAPIER.World;
    const queue = {
      drainCollisionEvents: (f: (h1: number, h2: number, started: boolean) => void) => {
        for (const [h1, h2, started] of pending) f(h1, h2, started);
        pending = [];
      },
    } as unknown as RAPIER.EventQueue;
    const starts = new CollisionStarts(queue);
    const read = () => {
      const seen: number[][] = [];
      starts.drain((h1, h2, step) => seen.push([h1, h2, step]));
      return seen;
    };
    expect(starts.step(world)).toBe(true);
    expect(starts.step(world)).toBe(true);
    expect(read()).toEqual([
      [1, 2, 0],
      [5, 6, 1],
    ]);
    expect(read()).toEqual([]);
    expect(starts.step(world)).toBe(false);
    expect(starts.step(world)).toBe(true);
    expect(read()).toEqual([
      [7, 8, 1],
      [9, 10, 1],
    ]);
    expect(starts.step(world)).toBe(true);
    expect(read()).toEqual([[11, 12, 0]]);
  });
});

describe("main.ts reads the collision starts of every step (source check)", () => {
  const main = readFileSync(join(import.meta.dirname, "..", "src", "main.ts"), "utf8");

  it("steps the world only through CollisionStarts, and reads its starts after the steps", () => {
    expect(main).toMatch(/collisionStarts\.step\(world\);\s*massContacts\.afterStep\(world\.timestep\);/);
    expect(main).toMatch(/collisionStarts\.drain\(\(h1, h2, contactStep\) => \{/);
    expect(main).toContain("const kmh = afterKmh[contactStep]");
    expect(main).toContain("ownKmhIntoBlow(record, beforeKmh[contactStep])");
    // A step of its own, or a read of Rapier's queue, would drop the other steps' starts again.
    expect(main).not.toMatch(/world\.step\(/);
    expect(main).not.toMatch(/drainCollisionEvents\(/);
  });
});

/**
 * A parked-sized body of `kg` riding beside the player's car at 13 km/h, its side 0.4 m off the
 * car's, closing sideways at `sideways` m/s (moved by its owner until the car shoves it), the game's
 * way round with CollisionStarts, one step a frame. What it reports: the starts of the pair seen,
 * whether the mass record was there at the first one, and the blows massContacts resolved.
 */
function sideTouch(kg: number, sideways: number) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));
  const contacts = massContactsFor(world);
  const car = new Vehicle(world);
  car.setOccupants([{ seat: "driver", kg: ADULT_KG }]);
  car.teleport(new Vector3(0, 0.9, 0), 0);
  for (let i = 0; i < 90; i++) {
    car.update(DT, { throttle: 0, brake: 1, steer: 0, handbrake: false, brakeOnly: true });
    world.step();
  }
  const width = 1.7;
  const speed = 13 / 3.6;
  let x = 0.92 + width / 2 + 0.4;
  let z = 0;
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0.86, z),
  );
  const collider = world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, 0.7, 2.25), body);
  const mass = new MassiveBody(kg, yawInertia(kg, 4.5, width), 0.35 * 9.81, "vehicle");
  mass.setMotion(x, z, -sideways, speed, 0);
  contacts.add(collider, mass);
  const starts = new CollisionStarts(new RAPIER.EventQueue(true));
  car.body.setLinvel({ x: 0, y: 0, z: speed }, true);
  let seen = 0;
  let firstHasRecord: boolean | null = null;
  let blows = 0;
  for (let step = 0; step < 240; step++) {
    // A light throttle against the rolling brake, to stay alongside.
    car.update(DT, { throttle: 0.25, brake: 0, steer: 0, handbrake: false });
    if (mass.shoved) {
      const p = body.translation();
      x = p.x + mass.vx * DT;
      z = p.z + mass.vz * DT;
      mass.slow(DT);
      mass.x = x;
      mass.z = z;
    } else {
      x -= sideways * DT;
      z += speed * DT;
      mass.setMotion(x, z, -sideways, speed, 0);
    }
    body.setNextKinematicTranslation({ x, y: 0.86, z });
    starts.step(world);
    contacts.afterStep(DT);
    blows += contacts.takeBlows().length;
    starts.drain((h1, h2) => {
      const isOurs = [h1, h2].includes(car.chassis.handle) && [h1, h2].includes(collider.handle);
      if (!isOurs) return;
      seen++;
      firstHasRecord ??= contacts.recentImpact(collider.handle) !== null;
    });
  }
  world.free();
  return { seen, firstHasRecord, blows };
}

describe("the accident line of a contact that left no mass record", () => {
  // What it guarantees: a touch from the side closing under 0.3 m/s starts a contact (the contact
  // loop can book it as the car's accident) but leaves no record of a blow, so the accident line has
  // no Δv by both masses to write; a firmer touch does leave one.
  it.each([
    ["an 81 kg bicycle", 81],
    ["a 1,400 kg car", 1400],
  ])("starts a contact but leaves no record when %s alongside closes at 0.25 m/s", (_, kg) => {
    const touch = sideTouch(kg, 0.25);
    expect(touch.seen).toBeGreaterThan(0);
    expect(touch.firstHasRecord).toBe(false);
    expect(touch.blows).toBe(0);
    const firm = sideTouch(kg, 1);
    expect(firm.firstHasRecord).toBe(true);
    expect(firm.blows).toBeGreaterThan(0);
  });

  it("is written from the record alone in main.ts, the stand-in blow going to the pad only (source check)", () => {
    // impactAgainstMass made a head-on blow at the car's speed: a bicycle only touched at 13 km/h got
    // 16.4 km/h of Δv on its accident line, as deltaVFrom "mass".
    const main = readFileSync(join(import.meta.dirname, "..", "src", "main.ts"), "utf8");
    const start = main.indexOf("collisionStarts.drain((h1, h2, contactStep) => {");
    const loop = main.slice(start, main.indexOf("\n    });", start));
    expect(start).toBeGreaterThan(0);
    // The speed is the one the blow was judged by (vehicleBlow.ts blowKmh: against a post, going in).
    expect(loop).toMatch(/onAccident\(what, blowKmh, "", record, accidentOther\(other, what, record\)\)/);
    expect(loop).toMatch(/const padImpact = record \?\? impactAgainstMass\(other, kmh\);/);
    expect(main.match(/impactAgainstMass\(/g)).toHaveLength(1);
  });
});
