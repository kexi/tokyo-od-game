import RAPIER from "@dimforge/rapier3d-compat";
import { Quaternion, Vector3, type Group, type SpotLight } from "../gpu";
import { createCarModel, WHEEL_RADIUS, type CarModel, type CarStyle } from "../game/carModel";
import { CAR_HALF, CAR_RIDE_HEIGHT, WHEEL_LAYOUT } from "./carBody";
import { BUILDING_GROUPS, VEHICLE_SOLVER_GROUPS } from "./groups";
import { massContactsFor } from "./massContacts";
import { VEHICLE_SPECS, type MassClass, type VehicleSpec } from "./masses";
import rules from "./vehicleRules.json";
import { DriveControls, LINEAR_DAMPING, WHEELBASE, type DriveInput } from "./driveControls";
export { driveForce, MAX_STEER, steerLimit, WHEELBASE, type DriveInput } from "./driveControls";

const HALF = CAR_HALF;
const SUSPENSION_REST = 0.32;
const SPRING_STIFFNESS = 32;
// Rapier scales each spring by chassis mass. Four springs at rest
// balance gravity with this much compression, regardless of payload.
const LOADED_LENGTH = SUSPENSION_REST - rules.gravity / (WHEEL_LAYOUT.length * SPRING_STIFFNESS);
const SETTLE_RATE = Math.sqrt(WHEEL_LAYOUT.length * SPRING_STIFFNESS);
const SLIP_RATE = 3.5;
/** The chassis centre above the road it is placed at (m): physics/carBody.ts CAR_RIDE_HEIGHT. */
export const RIDE_HEIGHT = CAR_RIDE_HEIGHT;
// The chassis' mass properties were tuned at this mass; inertia scales with the mass.
const TUNED_KG = 1250;
const TUNED_INERTIA = { x: 1900, y: 2300, z: 650 };
const CHASSIS_COM = { x: 0, y: -0.35, z: 0.1 };

/**
 * Seats in the chassis frame (+X is the car's left, +Z forward; the chassis centre is 0.86 m above
 * the road): the driver sits on the right (右ハンドル), the seated body's centre about 0.8 m above
 * the road, front seats a little behind the middle of the wheelbase, rear seats 0.85 m further back.
 * A 白バイ's rider sits on the centre line, higher.
 */
export type Seat = "driver" | "front" | "rearLeft" | "rearRight" | "rider";
const SEATS: Record<Seat, { x: number; y: number; z: number }> = {
  driver: { x: -0.37, y: -0.06, z: -0.15 },
  front: { x: 0.37, y: -0.06, z: -0.15 },
  rearLeft: { x: 0.37, y: -0.04, z: -1.0 },
  rearRight: { x: -0.37, y: -0.04, z: -1.0 },
  rider: { x: 0, y: 0.25, z: -0.25 },
};
export type Occupant = { seat: Seat; kg: number };

// Front wheels first (indices 0,1) so steering only touches those.
const WHEEL_POSITIONS = WHEEL_LAYOUT.map(([x, z]) => [x, -0.18, z] as const);

/**
 * Raycast-vehicle car on Rapier's DynamicRayCastVehicleController.
 * Chassis forward is +Z (lookAt convention for non-camera objects).
 */
export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly chassis: RAPIER.Collider;
  readonly controller: RAPIER.DynamicRayCastVehicleController;
  readonly object: Group;
  readonly headlights: SpotLight[];
  readonly model: CarModel;
  private readonly controls = new DriveControls();
  /** Water on this car's patch of road, from dry (0) to soaked (1). */
  wetness = 0;
  /** Snow under the wheels. Tunnel portals clear it independently of the chase camera. */
  snowCover = 0;
  private wheelGrip = 0;
  private parked = false;
  private coasting = false;
  private coastSpeed = 0;
  private coastYawSlip = 0;
  private coastSideSlip = 0;
  private centreOfMass = CHASSIS_COM;
  // Rapier exposes the accumulated wheel angle read-only. Keep its
  // offset on the ground and the full angle while outside the terrain.
  private readonly wheelPhase = WHEEL_LAYOUT.map(() => 0);
  private readonly springLengths = WHEEL_LAYOUT.map(() => SUSPENSION_REST);
  private lastInput: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** The class's figures (masses.ts): mass, power and brakes. */
  readonly spec: VehicleSpec;
  private occupants: Occupant[] = [];
  /** Curb weight plus everyone aboard (kg), as given to the chassis collider. */
  private kg: number;
  private yawI: number;
  /** Half the chassis collider's width and length (m): its body, as people on foot keep clear of it. */
  readonly halfWidth: number;
  readonly halfLength: number;

  constructor(
    private readonly world: RAPIER.World,
    style: CarStyle = {},
    readonly massClass: MassClass = "playerCar",
  ) {
    this.spec = VEHICLE_SPECS[massClass];
    this.kg = this.spec.curbKg;
    this.yawI = TUNED_INERTIA.y;
    this.halfWidth = style.halfWidth ?? HALF.x;
    this.halfLength = style.halfLength ?? HALF.z;
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setLinearDamping(LINEAR_DAMPING)
        .setAngularDamping(0.8)
        .setCcdEnabled(true),
    );
    // Mass, centre of mass (lowered, so the car is hard to roll in tight Tokyo corners) and inertia
    // come from applyMass: the class's curb weight and whoever is aboard.
    this.chassis = world.createCollider(
      RAPIER.ColliderDesc.cuboid(this.halfWidth, HALF.y, this.halfLength)
        .setFriction(0.4)
        .setRestitution(0.1)
        .setSolverGroups(VEHICLE_SOLVER_GROUPS)
        // Contacts with pedestrians/buses/traffic become accident events.
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      this.body,
    );
    this.applyMass();
    massContactsFor(world).addCar(this.body, this.chassis, () => this.yawI);

    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = 2;
    for (const [x, y, z] of WHEEL_POSITIONS) {
      this.controller.addWheel(
        { x, y, z },
        { x: 0, y: -1, z: 0 },
        { x: -1, y: 0, z: 0 },
        SUSPENSION_REST,
        WHEEL_RADIUS,
      );
    }
    for (let i = 0; i < WHEEL_POSITIONS.length; i++) {
      this.controller.setWheelSuspensionStiffness(i, SPRING_STIFFNESS);
      this.controller.setWheelSuspensionCompression(i, 2.6);
      this.controller.setWheelSuspensionRelaxation(i, 3.4);
      this.controller.setWheelMaxSuspensionTravel(i, 0.3);
      // Rapier scales the springs by the chassis mass (the ride height does not change with it), but
      // not this cap: it goes with the mass.
      this.controller.setWheelMaxSuspensionForce(i, (40000 * this.kg) / TUNED_KG);

      this.controller.setWheelSideFrictionStiffness(i, 1.1);
    }
    this.setGrip(1);
    this.model = createCarModel(style);
    this.object = this.model.root;
    this.headlights = this.model.headlights;
    for (const [i, w] of this.model.wheels.entries()) {
      const [x, y, z] = WHEEL_POSITIONS[i];
      w.position.set(x, y - SUSPENSION_REST, z);
      this.object.add(w);
    }
  }

  /**
   * Who is aboard. Their mass and the shift of the centre of mass (the driver on the right) go into
   * the chassis collider's mass properties, with the inertia by the parallel-axis rule.
   * Why not the body's additional mass properties: combined with a collider's own, Rapier 0.21
   * re-diagonalises the inertia and reorders its principal axes (measured: 1900/2300/650 came back
   * as 666/1909/2313 in a rotated frame; knowledge/mirror-charms.md has the same pitfall), and one
   * set on one collider stays exactly as given.
   */
  setOccupants(occupants: ReadonlyArray<Occupant>): void {
    // Called every frame by the game: the same people again is a plain loop, no work.
    let isSame = occupants.length === this.occupants.length;
    for (let i = 0; isSame && i < occupants.length; i++) {
      isSame = occupants[i].seat === this.occupants[i].seat && occupants[i].kg === this.occupants[i].kg;
    }
    if (isSame) return;
    this.occupants = occupants.map((o) => ({ ...o }));
    this.applyMass();
  }

  /** Total mass (kg): the class's curb weight and everyone aboard. */
  get massKg(): number {
    return this.kg;
  }

  get aboard(): ReadonlyArray<Occupant> {
    return this.occupants;
  }

  private applyMass(): void {
    const curb = this.spec.curbKg;
    // The tuned inertia, for this class's mass and footprint (a box's inertia goes with m·size²).
    const sx = this.halfWidth / HALF.x;
    const sz = this.halfLength / HALF.z;
    const k = curb / TUNED_KG;
    const base = {
      x: TUNED_INERTIA.x * k * sz * sz,
      y: TUNED_INERTIA.y * k * ((sx * sx + sz * sz) / 2),
      z: TUNED_INERTIA.z * k * sx * sx,
    };
    let kg = curb;
    let mx = curb * CHASSIS_COM.x;
    let my = curb * CHASSIS_COM.y;
    let mz = curb * CHASSIS_COM.z;
    for (const o of this.occupants) {
      const p = SEATS[o.seat];
      kg += o.kg;
      mx += o.kg * p.x;
      my += o.kg * p.y;
      mz += o.kg * p.z;
    }
    const com = { x: mx / kg, y: my / kg, z: mz / kg };
    // Parallel axes: each part's offset from the combined centre. A seated person's own inertia is
    // small next to that (and products of inertia from the driver's offset are left out).
    const offset = (m: number, p: { x: number; y: number; z: number }) => {
      const dx = p.x - com.x;
      const dy = p.y - com.y;
      const dz = p.z - com.z;
      return { x: m * (dy * dy + dz * dz), y: m * (dx * dx + dz * dz), z: m * (dx * dx + dy * dy) };
    };
    const inertia = { ...base };
    for (const [m, p] of [
      [curb, CHASSIS_COM] as const,
      ...this.occupants.map((o) => [o.kg, SEATS[o.seat]] as const),
    ]) {
      const d = offset(m, p);
      inertia.x += d.x;
      inertia.y += d.y;
      inertia.z += d.z;
    }
    this.kg = kg;
    this.centreOfMass = com;
    this.yawI = inertia.y;
    this.chassis.setMassProperties(kg, com, inertia, { x: 0, y: 0, z: 0, w: 1 });
    // At once, not at the next step: forces this step and the readers (massKg, tests) see it.
    this.body.recomputeMassPropertiesFromColliders();
    // Not yet built during the constructor (its loop sets the same cap).
    const wheels = this.controller ? this.controller.numWheels() : 0;
    for (let i = 0; i < wheels; i++) {
      this.controller.setWheelMaxSuspensionForce(i, (40000 * kg) / TUNED_KG);
    }
  }

  /** Speed along the chassis forward axis in km/h (negative when reversing). */
  speedKmh(): number {
    return this.forwardSpeed() * 3.6;
  }

  /** Forward speed in m/s, from the physics or from the kinematic model. */
  forwardSpeed(): number {
    // A frozen body (no ground built yet) keeps its last velocity; it is not moving.
    const isMoving = !this.parked && this.body.isEnabled();
    if (!isMoving) return 0;
    if (this.coasting) return this.coastSpeed;
    // Nor is one asleep, with the velocity it went to sleep with still on it. Why it matters: held on
    // its brake on a slope, the body went to sleep with 0.08 m/s backwards on it; the accelerator then
    // counted as the brake against that (driveControls.ts), no force woke the body, and the car stood
    // for good (西新宿, 2026-12).
    if (this.body.isSleeping()) return 0;
    // From the chassis velocity: the controller's cached speed goes stale while the body sleeps.
    const v = this.body.linvel();
    const f = new Vector3(0, 0, 1).applyQuaternion(this.quaternion());
    return v.x * f.x + v.y * f.y + v.z * f.z;
  }

  /** Steering angle at the centre of the front axle (radians, + to the left). */
  get steerAngle(): number {
    return this.controls.steer;
  }

  private wheelSteer(i: number): number {
    const [x, z] = WHEEL_LAYOUT[i];
    const rear = z < 0;
    if (rear) return 0;
    // Parallel front wheels scrub across the road in a tight turn. Both
    // front wheel axes should meet the rear axle at the same point.
    const tangent = Math.tan(this.controls.steer);
    return Math.atan2(tangent, 1 - (x * tangent) / WHEELBASE);
  }

  get isCoasting(): boolean {
    return this.coasting;
  }

  /** Heading (radians, atan2(x, z) of the chassis forward axis). */
  yaw(): number {
    const f = new Vector3(0, 0, 1).applyQuaternion(this.quaternion());
    return Math.atan2(f.x, f.z);
  }

  // Rapier's linvel is at the centre of mass. A right-hand driver
  // puts that point slightly off the rear axle's centre line.
  private coastCurvature(): number {
    const tangent = Math.tan(this.controls.steer);
    return tangent / (WHEELBASE - this.centreOfMass.x * tangent);
  }

  /**
   * Far from the player there is no ground collider to drive on, so a computer-driven car runs on
   * a kinematic bicycle model there (see coast) and goes back to full physics, at the same speed,
   * once the ground is built under it.
   */
  setCoasting(coasting: boolean): void {
    if (coasting === this.coasting) return;
    const speed = this.forwardSpeed();
    const rotation = this.quaternion();
    const axleToMass = WHEELBASE / 2 + this.centreOfMass.z;
    if (coasting) {
      const up = new Vector3(0, 1, 0).applyQuaternion(rotation);
      const left = new Vector3(1, 0, 0).applyQuaternion(rotation);
      const yawRate = up.dot(this.body.angvel());
      this.coastYawSlip = yawRate - speed * this.coastCurvature();
      this.coastSideSlip = left.dot(this.body.linvel()) - axleToMass * yawRate;
    }
    for (let i = 0; i < this.wheelPhase.length; i++) {
      const spin = this.controller.wheelRotation(i) ?? 0;
      this.wheelPhase[i] += coasting ? spin : -spin;
    }
    this.coasting = coasting;
    this.parked = false;
    this.changeBodyType(coasting);
    this.coastSpeed = speed;
    if (coasting) return;
    const yawRate = speed * this.coastCurvature() + this.coastYawSlip;
    const velocity = new Vector3(axleToMass * yawRate + this.coastSideSlip, 0, speed).applyQuaternion(
      rotation,
    );
    this.body.setLinvel(velocity, true);
    this.body.setAngvel(new Vector3(0, yawRate, 0).applyQuaternion(rotation), true);
  }

  /** Kinematic bicycle for distant cars. Use the midpoint of the arc to avoid a frame-rate dependent drift. */
  coast(dt: number, input: DriveInput, groundAt: (x: number, z: number) => number | null): void {
    const active = dt > 0 && this.coasting && this.body.isEnabled();
    if (!active) return;
    this.lastInput = input;
    const v = this.coastSpeed;
    const c = this.controls;
    c.update(input, dt, this.spec, this.kg, v, Math.abs(v) < 0.05, this.wetness, this.snowCover);
    const pushed = v + (c.force / this.kg) * dt;
    const decel = (c.frontBrake + c.rearBrake) * 0.5;
    const slowed = Math.sign(pushed) * Math.max(0, Math.abs(pushed) - decel * dt);
    this.coastSpeed = slowed / (1 + LINEAR_DAMPING * dt);
    // Imposing pure rolling in one tick gives a sideways impulse mid-turn.
    // Integrate the residual slip over the tick as the tyres recover.
    const settle = 1 - Math.exp(-SETTLE_RATE * dt);
    const remaining = Math.exp(-SLIP_RATE * dt);
    const slipTime = (1 - remaining) / SLIP_RATE;
    const distanceAtMass = (v + this.coastSpeed) * 0.5 * dt;
    const turn = distanceAtMass * this.coastCurvature() + this.coastYawSlip * slipTime;
    const travel = distanceAtMass + turn * this.centreOfMass.x;
    const slip = this.coastSideSlip * slipTime;
    this.coastYawSlip *= remaining;
    this.coastSideSlip *= remaining;
    const yaw = this.yaw() + turn;
    const t = this.body.translation();
    // The rear axle follows the circle. Advancing the chassis centre
    // instead would drop its lateral velocity at every terrain boundary.
    const halfTurn = Math.sin(turn / 2);
    const chord = Math.abs(turn) < 1e-6 ? 1 : (2 * halfTurn) / turn;
    const along = travel * chord;
    const across = WHEELBASE * halfTurn + slip * chord;
    const s = Math.sin(yaw - turn / 2);
    const f = Math.cos(yaw - turn / 2);
    const x = t.x + s * along + f * across;
    const z = t.z + f * along - s * across;
    // Dropping the loaded springs or the tilt here gives the kinematic
    // body a large artificial velocity on its first tick off the mesh.
    let sum = 0;
    for (let i = 0; i < this.springLengths.length; i++) {
      this.springLengths[i] += (LOADED_LENGTH - this.springLengths[i]) * settle;
      sum += this.springLengths[i];
    }
    const ground = groundAt(x, z);
    const y =
      ground === null ? t.y : ground + RIDE_HEIGHT - SUSPENSION_REST + sum / this.springLengths.length;
    const up = new Vector3(0, 1, 0);
    const turned = new Quaternion().setFromAxisAngle(up, turn).multiply(this.quaternion());
    const level = new Quaternion().setFromAxisAngle(up, yaw);
    this.body.setNextKinematicTranslation({ x, y, z });
    this.body.setNextKinematicRotation(turned.slerp(level, settle));
    for (let i = 0; i < this.wheelPhase.length; i++) {
      const [offset, axle] = WHEEL_LAYOUT[i];
      const locked = input.handbrake && axle < 0;
      if (locked) continue;
      const distance = Math.hypot(travel - turn * offset, turn * (axle + WHEELBASE / 2));
      this.wheelPhase[i] += (Math.sign(travel) * distance) / WHEEL_RADIUS;
    }
  }

  /**
   * Terrain is only built near the player. Parking leaves a solid body
   * behind without letting it fall through unloaded ground.
   */
  setParked(parked: boolean): void {
    if (parked === this.parked && !this.coasting) return;
    this.parked = parked;
    this.coasting = false;
    this.resetControls();
    this.changeBodyType(parked);
  }

  private resetControls(): void {
    this.controls.reset();
    this.lastInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    this.coastSpeed = 0;
    this.coastYawSlip = 0;
    this.coastSideSlip = 0;
    for (let i = 0; i < this.wheelPhase.length; i++) {
      this.wheelPhase[i] = this.coasting ? 0 : -(this.controller.wheelRotation(i) ?? 0);
    }
  }

  private changeBodyType(kinematic: boolean): void {
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setBodyType(
      kinematic ? RAPIER.RigidBodyType.KinematicPositionBased : RAPIER.RigidBodyType.Dynamic,
      true,
    );
  }

  private setGrip(grip: number): void {
    if (this.wheelGrip === grip) return;
    this.wheelGrip = grip;
    for (let i = 0; i < 4; i++) {
      this.controller.setWheelFrictionSlip(i, (rules.dryGrip * grip) / rules.gravity);
    }
  }

  update(dt: number, input: DriveInput): void {
    const active = dt > 0 && !this.parked && !this.coasting && this.body.isEnabled();
    if (!active) return;
    this.lastInput = input;
    const c = this.controls;
    const isAsleep = this.body.isSleeping();
    // The velocity it went to sleep with comes off, without waking it. Why not only when the
    // accelerator wakes it, as before: a person walking into the sleeping car woke it too, and was
    // booked as hit by a car doing 1.2 km/h (massContacts.ts reads the body's velocity).
    if (isAsleep) this.stopBody(false);
    const v = this.body.linvel();
    const stopped =
      isAsleep || (v.x * v.x + v.z * v.z < 0.05 * 0.05 && Math.abs(this.body.angvel().y) < 0.05);
    const speed = this.forwardSpeed();
    c.update(input, dt, this.spec, this.kg, speed, stopped, this.wetness, this.snowCover);
    this.setGrip(c.grip);
    // After a long brake hold the chassis sleeps. Reverse thrust alone
    // did not wake it in a headless run.
    if (c.force !== 0) this.body.wakeUp();
    // The two driven wheels share a force in newtons. The brakes take
    // impulses in N·s, including the timestep and the load per wheel.
    const impulse = (this.kg * dt) / 4;
    // Side force at a steered front tyre also slows the chassis. Split
    // the required lateral force across the axles, then project the
    // front share onto the longitudinal axis before applying the brakes.
    const tangent = Math.tan(c.steer);
    const cornering = Math.min(rules.dryGrip * c.grip, (Math.abs(tangent) * speed * speed) / WHEELBASE);
    const frontBrake = Math.max(0, c.frontBrake - Math.abs(tangent) * cornering);
    for (let i = 0; i < 4; i++) {
      const isFront = i < 2;
      this.controller.setWheelSteering(i, this.wheelSteer(i));
      this.controller.setWheelEngineForce(i, isFront ? 0 : c.force / 2);
      this.controller.setWheelBrake(i, (isFront ? frontBrake : c.rearBrake) * impulse);
      this.controller.setWheelSideFrictionStiffness(i, !isFront && input.handbrake ? 0.45 : 1.1);
    }
    // Wheels ride on terrain/buildings only, never on pedestrians or buses (kinematic bodies).
    this.controller.updateVehicle(
      dt,
      RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
    );
    for (let i = 0; i < this.springLengths.length; i++) {
      this.springLengths[i] = this.controller.wheelSuspensionLength(i) ?? SUSPENSION_REST;
    }
  }

  /** Whether the chassis box overlaps a PLATEAU building's collider (groups.ts BUILDINGS). */
  overlapsBuilding(): boolean {
    let isOverlapping = false;
    this.world.intersectionsWithShape(
      this.body.translation(),
      this.body.rotation(),
      this.chassis.shape,
      () => {
        isOverlapping = true;
        return false;
      },
      undefined,
      undefined,
      undefined,
      undefined,
      (collider) => collider.collisionGroups() === BUILDING_GROUPS,
    );
    return isOverlapping;
  }

  /**
   * What the chassis box overlaps right now, by kind (for a stalled car's log): PLATEAU buildings
   * and every other collider but the car's own (decks, walls, terrain, props).
   */
  touching(): { buildings: number; other: number } {
    const counts = { buildings: 0, other: 0 };
    this.world.intersectionsWithShape(
      this.body.translation(),
      this.body.rotation(),
      this.chassis.shape,
      (collider) => {
        const isBuilding = collider.collisionGroups() === BUILDING_GROUPS;
        if (isBuilding) counts.buildings++;
        else counts.other++;
        return true;
      },
      undefined,
      undefined,
      undefined,
      this.body,
    );
    return counts;
  }

  syncVisuals(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.object.position.set(t.x, t.y, t.z);
    this.object.quaternion.set(r.x, r.y, r.z, r.w);
    for (const [i, holder] of this.model.wheels.entries()) {
      const [x, y, z] = WHEEL_POSITIONS[i];
      const rotation = this.coasting ? 0 : (this.controller.wheelRotation(i) ?? 0);
      holder.position.set(x, y - this.springLengths[i], z);
      holder.rotation.y = this.wheelSteer(i);
      holder.children[0].rotation.x = this.wheelPhase[i] + rotation;
    }
  }

  /** Brake/reverse/indicator lamps follow the driver's input; headlights follow the time of day. */
  updateLights(night: boolean, switches?: { left: boolean; right: boolean; highBeam: boolean }): void {
    const input = this.lastInput;
    const o = this.lightOverride;
    this.model.setLights({
      brake: o ? o.brake : this.controls.braking,
      reverse: o ? (o.reverse ?? false) : this.controls.reversing,
      left: o ? o.left : (switches?.left ?? input.steer > 0.45),
      right: o ? o.right : (switches?.right ?? input.steer < -0.45),
      night,
      highBeam: switches?.highBeam,
    });
  }

  /** While 自動運転モード drives, its brake lamps, 合図 and 後退灯 instead of the player's input. */
  lightOverride: { brake: boolean; left: boolean; right: boolean; reverse?: boolean } | null = null;

  position(target = new Vector3()): Vector3 {
    const t = this.body.translation();
    return target.set(t.x, t.y, t.z);
  }

  quaternion(target = new Quaternion()): Quaternion {
    const r = this.body.rotation();
    return target.set(r.x, r.y, r.z, r.w);
  }

  teleport(position: Vector3, yaw: number): void {
    this.resetControls();
    this.springLengths.fill(SUSPENSION_REST);
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
    this.body.setTranslation(position, true);
    this.body.setRotation(q, true);
    if (this.parked || this.coasting) {
      this.body.setNextKinematicTranslation(position);
      this.body.setNextKinematicRotation(q);
    }
    this.stopBody();
  }

  private stopBody(wakes = true): void {
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, wakes);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, wakes);
  }

  /** Apply a rigid transform (frame re-anchoring) without disturbing the motion. */
  transform(offset: (p: Vector3) => Vector3, rotation: Quaternion): void {
    const p = offset(this.position());
    const q = rotation.clone().multiply(this.quaternion());
    const lv = this.body.linvel();
    const av = this.body.angvel();
    const v = new Vector3(lv.x, lv.y, lv.z).applyQuaternion(rotation);
    const w = new Vector3(av.x, av.y, av.z).applyQuaternion(rotation);
    this.body.setTranslation(p, false);
    this.body.setRotation(q, false);
    this.body.setLinvel(v, false);
    this.body.setAngvel(w, true);
  }

  setFrozen(frozen: boolean): void {
    this.body.setEnabled(!frozen);
  }

  /** Whether the body is disabled (setFrozen), whoever froze it. */
  isFrozen(): boolean {
    return !this.body.isEnabled();
  }

  dispose(): void {
    massContactsFor(this.world).removeCar(this.chassis);
    this.world.removeVehicleController(this.controller);
    this.world.removeRigidBody(this.body);
  }
}
