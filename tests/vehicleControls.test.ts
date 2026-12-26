import RAPIER from "@dimforge/rapier3d-compat";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Group, Vector3 } from "../src/gpu";
import { Vehicle, type DriveInput } from "../src/physics/vehicle";
import rules from "../src/physics/vehicleRules.json";
import { ADULT_KG } from "../src/physics/masses";

vi.mock("../src/game/carModel", () => ({
  WHEEL_RADIUS: 0.36,
  createCarModel: () => ({
    root: new Group(),
    wheels: [0, 1, 2, 3].map(() => new Group().add(new Group())),
    headlights: [],
    setLights: vi.fn(),
  }),
}));

beforeAll(async () => {
  await RAPIER.init();
});

const worlds: RAPIER.World[] = [];
afterEach(() => {
  for (const world of worlds) world.free();
  worlds.length = 0;
});

const brake = { brake: 1 };
const hold = { ...brake, brakeOnly: true };
const reverse = { ...brake, brakeOnly: false };

/** One car, the actual wheel controller and a level road. Only its rendering is mocked. */
function drive(speed: number, coasting = false, hz = 60) {
  const dt = 1 / hz;
  const world = new RAPIER.World({ x: 0, y: -rules.gravity, z: 0 });
  world.timestep = dt;
  worlds.push(world);
  world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));
  const car = new Vehicle(world);
  car.setOccupants([{ seat: "driver", kg: ADULT_KG }]);
  car.teleport(new Vector3(0, 0.9, 0), 0);
  function step(input: Partial<DriveInput>, n = 1) {
    const pedals = { throttle: 0, steer: 0, brake: 0, handbrake: false, ...input };
    for (let tick = 0; tick < n; ++tick) {
      if (car.isCoasting) car.coast(dt, pedals, () => 0);
      else car.update(dt, pedals);
      world.step();
    }
  }
  step(hold, hz * 2);
  car.body.setLinvel({ x: 0, y: 0, z: speed }, true);
  car.setCoasting(coasting);
  return { car, step, dt };
}

function stoppingDistance(coasting: boolean, hz: number, wetness: number, steer: number, snowCover = 0) {
  const { car, step, dt } = drive(80 / 3.6, coasting, hz);
  car.wetness = wetness;
  car.snowCover = snowCover;
  const velocity = () =>
    coasting
      ? { x: Math.sin(car.yaw()) * car.forwardSpeed(), z: Math.cos(car.yaw()) * car.forwardSpeed() }
      : car.body.linvel();
  let travel = 0;
  let peak = 0;
  for (let tick = 0; tick < hz * 6; ++tick) {
    const before = velocity();
    const p = car.position();
    step({ ...hold, steer });
    const after = velocity();
    const q = car.position();
    peak = Math.max(peak, Math.hypot(after.x - before.x, after.z - before.z) / dt);
    travel += Math.hypot(q.x - p.x, q.z - p.z);
    const stopped = Math.hypot(after.x, after.z) < 0.08;
    if (stopped) break;
  }
  expect(Math.abs(car.forwardSpeed())).toBeLessThan(0.08);
  expect(peak).toBeLessThan(wetness ? 7.7 : 10);
  return travel;
}

/** Held on the brake on a slope of `grade` (rise over run, nose up) until the physics puts it to sleep. */
function heldOnSlope(grade: number) {
  const world = new RAPIER.World({ x: 0, y: -rules.gravity, z: 0 });
  world.timestep = 1 / 60;
  worlds.push(world);
  const tilt = -Math.atan(grade);
  const rotation = { x: Math.sin(tilt / 2), y: 0, z: 0, w: Math.cos(tilt / 2) };
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(500, 0.5, 500)
      .setTranslation(0, -0.5 / Math.cos(tilt), 0)
      .setRotation(rotation),
  );
  const car = new Vehicle(world);
  car.setOccupants([{ seat: "driver", kg: ADULT_KG }]);
  car.teleport(new Vector3(0, 0.9, 0), 0);
  const step = (input: Partial<DriveInput>, n: number) => {
    for (let i = 0; i < n; i++) {
      car.update(1 / 60, { throttle: 0, steer: 0, brake: 0, handbrake: false, ...input });
      world.step();
    }
  };
  for (let s = 0; s < 40 && !car.body.isSleeping(); s++) step(hold, 60);
  return { car, step };
}

describe("a car asleep on a slope (西新宿, 2026-12: the autopilot held its brake 40 s there and never moved off again)", () => {
  it("asleep it is not moving, whatever velocity the body went to sleep with, and the accelerator moves it off", () => {
    for (const grade of [0, 0.04, 0.08, 0.12]) {
      const { car, step } = heldOnSlope(grade);
      expect(car.body.isSleeping(), `${grade}`).toBe(true);
      // As read in the game: the body asleep with 0.08 m/s backwards and 0.79 m/s up left on it.
      car.body.setLinvel({ x: -0.227, y: 0.787, z: -0.235 }, false);
      expect(car.body.isSleeping()).toBe(true);
      expect(car.forwardSpeed()).toBe(0);
      const from = car.position().z;
      step({ throttle: 0.4, brakeOnly: true }, 120);
      expect(car.position().z - from, `${grade}`).toBeGreaterThan(1);
    }
  });
});

for (const coasting of [false, true]) {
  describe(coasting ? "outside loaded terrain" : "on the raycast wheels", () => {
    it("brakes to rest before the held pedal selects reverse and lights its lamp", () => {
      const { car, step } = drive(0.85, coasting);
      step(brake, 12);
      expect(Math.abs(car.forwardSpeed())).toBeLessThan(0.06);
      car.updateLights(false);
      expect(car.model.setLights).toHaveBeenLastCalledWith(
        expect.objectContaining({ brake: true, reverse: false }),
      );
      step(brake, 32);
      expect(car.forwardSpeed()).toBeLessThan(-0.3);
      car.updateLights(false);
      expect(car.model.setLights).toHaveBeenLastCalledWith(
        expect.objectContaining({ brake: false, reverse: true }),
      );
      step(brake, 240);
      expect(car.forwardSpeed()).toBeGreaterThanOrEqual(-rules.reverseSpeed - 0.01);
      expect(car.forwardSpeed()).toBeLessThan(-5.8);
    });

    it("does not turn a parking hold, a short tap, or a rearward impact into reverse thrust", () => {
      const { car, step } = drive(-3, coasting);
      step(brake, 10);
      expect(car.forwardSpeed()).toBeGreaterThan(-2);
      step(hold, 180);
      step(brake, 15);
      step({});
      step(brake, 15);
      step({ ...brake, handbrake: true }, 90);
      expect(Math.abs(car.forwardSpeed())).toBeLessThan(0.06);
      car.updateLights(false);
      expect(car.model.setLights).toHaveBeenLastCalledWith(
        expect.objectContaining({ brake: true, reverse: false }),
      );
    });

    it("responds to a planned reverse after sleeping and brakes before driving forward", () => {
      const { car, step } = drive(0, coasting);
      step(hold, 240);
      step(reverse, 10);
      expect(car.forwardSpeed()).toBeLessThan(-0.2);
      step({ throttle: 1 });
      expect(car.forwardSpeed()).toBeLessThan(0);
      car.updateLights(false);
      expect(car.model.setLights).toHaveBeenLastCalledWith(
        expect.objectContaining({ brake: true, reverse: false }),
      );
      step({ throttle: 1 }, 60);
      expect(car.forwardSpeed()).toBeGreaterThan(1);
    });

    it("clears motion, steering, pending gear changes and lamps when relocating", () => {
      const { car, step } = drive(0, coasting);
      step({ ...reverse, steer: 1 }, 60);
      expect(car.forwardSpeed()).toBeLessThan(-1);
      car.teleport(new Vector3(10, 0.9, 40), Math.PI / 2);
      expect(car.forwardSpeed()).toBe(0);
      expect(car.steerAngle).toBe(0);
      car.syncVisuals();
      for (const wheel of car.model.wheels) {
        expect(wheel.rotation.y).toBe(0);
        expect(wheel.children[0].rotation.x).toBeCloseTo(0, 5);
      }
      car.updateLights(false);
      expect(car.model.setLights).toHaveBeenLastCalledWith(
        expect.objectContaining({ brake: false, reverse: false }),
      );
      step(brake, 12);
      expect(Math.abs(car.position().x - 10)).toBeLessThan(0.03);
      expect(Math.abs(car.position().z - 40)).toBeLessThan(0.03);
    });

    it("both front tyres point along circles around one centre on the rear axle", () => {
      for (const steer of [-1, 1]) {
        const { car, step } = drive(4, coasting);
        step({ throttle: 0.5, steer }, 60);
        car.syncVisuals();
        const angles = car.model.wheels.map((wheel) => wheel.rotation.y);
        const centre = rules.wheelbase / Math.tan(car.steerAngle);
        const [right, left] = angles;
        expect(rules.wheelbase / Math.tan(right) - rules.halfTrack).toBeCloseTo(centre, 4);
        expect(rules.wheelbase / Math.tan(left) + rules.halfTrack).toBeCloseTo(centre, 4);
        expect(angles.slice(2)).toEqual([0, 0]);
        if (!coasting) {
          expect(car.controller.wheelSteering(0)).toBeCloseTo(right, 6);
          expect(car.controller.wheelSteering(1)).toBeCloseTo(left, 6);
        }
      }
    });

    it("takes farther to stop on snow than in rain, with or without steering", () => {
      for (const steer of [0, 1]) {
        const wet = stoppingDistance(coasting, 60, 1, steer);
        const packed = stoppingDistance(coasting, 60, 0, steer, 0.86);
        const snow = stoppingDistance(coasting, 60, 0, steer, 1);
        expect(packed).toBeGreaterThan(wet);
        expect(snow).toBeGreaterThan(packed);
      }
    });

    it("bounds combined turning and braking from 80 km/h at 30, 60 and 120 Hz on dry and wet roads", () => {
      for (const steer of [-1, 0, 1]) {
        const distances = [30, 60, 120].map((hz) => stoppingDistance(coasting, hz, 0, steer));
        expect(Math.max(...distances) - Math.min(...distances)).toBeLessThan(1.2);
        for (const hz of [30, 60, 120]) {
          const wet = stoppingDistance(coasting, hz, 1, steer);
          expect(wet).toBeGreaterThan(1.15 * distances[1]);
          expect(wet).toBeLessThan(45);
        }
      }
    });
  });
}

it("rolls the rear axle around the bend and carries its motion back onto the road in both gears", () => {
  for (const speed of [-4, 4]) {
    const { car, step } = drive(speed, true);
    const turn = speed > 0 ? { throttle: 0.5, steer: 1 } : { ...reverse, steer: 1 };
    const axle = rules.wheelbase / 2;
    const sample = () => {
      car.syncVisuals();
      const pos = car.position();
      const yaw = car.yaw();
      return {
        yaw,
        x: pos.x - axle * Math.sin(yaw),
        z: pos.z - axle * Math.cos(yaw),
        spin: car.model.wheels.map((wheel) => wheel.children[0].rotation.x),
      };
    };
    step(turn, 45);
    const a = sample();
    step(turn);
    const b = sample();
    const mid = (a.yaw + b.yaw) / 2;
    const slip = (b.x - a.x) * Math.cos(mid) - (b.z - a.z) * Math.sin(mid);
    expect(Math.abs(slip)).toBeLessThan(1e-5);
    const spin = b.spin.map((angle, i) => Math.sign(speed) * (angle - a.spin[i]));
    expect(Math.min(...spin)).toBeGreaterThan(0);
    expect(spin[0]).toBeGreaterThan(spin[1]);
    expect(spin[2]).toBeGreaterThan(spin[3]);
    car.setCoasting(false);
    const v = car.body.velocityAtPoint({ x: b.x, y: car.position().y, z: b.z });
    const forward = v.x * Math.sin(b.yaw) + v.z * Math.cos(b.yaw);
    const rate = (forward * Math.tan(car.steerAngle)) / rules.wheelbase;
    expect(car.body.angvel().y).toBeCloseTo(rate, 4);
    expect(v.x * Math.cos(b.yaw) - v.z * Math.sin(b.yaw)).toBeCloseTo(0, 4);
  }
});

it("keeps a loaded car planted when the terrain collider leaves and re-enters a turn", () => {
  for (const hz of [30, 60, 120]) {
    for (const speed of [-4, 5, 15]) {
      const { car, step } = drive(speed, false, hz);
      const input = speed > 0 ? { throttle: 0.7, steer: 1 } : { ...reverse, brake: 0.85, steer: 1 };
      const checkTyres = () => {
        car.syncVisuals();
        for (const wheel of car.model.wheels) {
          const axle = wheel.position.clone().applyQuaternion(car.quaternion()).add(car.position());
          expect(Math.abs(axle.y - rules.wheelRadius)).toBeLessThan(0.005);
        }
      };
      step(input, hz);
      const before = car.body.linvel();
      const y = car.position().y;
      car.setCoasting(true);
      checkTyres();
      step(input);
      checkTyres();
      const after = car.body.linvel();
      expect(Math.abs(car.position().y - y)).toBeLessThan(0.005);
      expect(Math.hypot(after.x - before.x, after.z - before.z) * hz).toBeLessThan(9);
      step(input, hz - 1);
      car.setCoasting(false);
      checkTyres();
      step(input);
      expect(Math.abs(car.body.linvel().y)).toBeLessThan(0.05);
    }
  }
});

it("keeps each wheel's steering and rotation when crossing the terrain boundary mid-turn", () => {
  const { car, step } = drive(4);
  const turn = { throttle: 0.5, steer: 1 };
  const wheels = () => {
    car.syncVisuals();
    return car.model.wheels.map((wheel) => [wheel.rotation.y, wheel.children[0].rotation.x]);
  };
  for (const coast of [true, false, true, false]) {
    step(turn, 45);
    const before = wheels();
    const speed = car.forwardSpeed();
    car.setCoasting(coast);
    const after = wheels();
    expect(car.forwardSpeed()).toBeCloseTo(speed, 3);
    for (const [i, [angle, spin]] of before.entries()) {
      expect(after[i][0]).toBeCloseTo(angle, 5);
      expect(after[i][1]).toBeCloseTo(spin, 5);
    }
  }
});

it("keeps signed speed across the terrain boundary and comes to rest when parked", () => {
  const { car, step } = drive(-2);
  car.setCoasting(true);
  expect(car.forwardSpeed()).toBeCloseTo(-2, 2);
  car.setFrozen(true);
  expect(car.forwardSpeed()).toBe(0);
  car.setFrozen(false);
  step({});
  const speed = car.forwardSpeed();
  car.setCoasting(false);
  expect(car.forwardSpeed()).toBeCloseTo(speed, 3);
  car.setCoasting(true);
  car.setParked(true);
  expect(car.isCoasting).toBe(false);
  expect(car.forwardSpeed()).toBe(0);
  car.setParked(false);
  expect(car.forwardSpeed()).toBe(0);
});
