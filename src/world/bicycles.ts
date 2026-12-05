import { Group, type Object3D, Vector3 } from "three";
import { halfLengthOf } from "../game/autoTraffic";
import { RIDER_HALF_WIDTH } from "../game/kerbPass";
import { judgePedestrianBlow, type PedestrianBlowJudgement } from "../game/pedestrianBlow";
import type { VehicleInstance } from "../game/vehicleModels";
import { log } from "../log";
import type { Blow, Impact } from "../physics/massContacts";
import { retireObject } from "../render/retire";
import {
  BICYCLE_BOX,
  createBicycle,
  disposeBicycle,
  mountRider,
  rideBicycle,
  setBicycleLamps,
  type BicycleModel,
  type BicycleVariant,
} from "./bicycleModel";
import {
  cruiseKmh,
  hasWayOn,
  isCarBehind,
  isRearClear,
  isYieldPassable,
  nearestBehind,
  pickChoice,
  riderChoices,
  riderLeft,
  RiderRandom,
  ridesOn,
  shiftOf,
  sideStep,
  yieldLeft,
  type RoadUser,
} from "./bicycleRide";
import { roadwayBicycleShapeAt, roadwayBicycleTarget, ROADWAY_BICYCLE_SCALE } from "./bicycleVolume";
import { createHuman, disposeHuman, type HumanColors, type HumanModel } from "./human";
import { humanColorsFor, type Pedestrian, type Pedestrians } from "./pedestrians";
import type { RoadGraph, Segment } from "./roads";
import {
  PAVEMENT_BICYCLE_PAINTS,
  ROADWAY_REAR_CHECK_M,
  ROADWAY_RIDER_ACCEL,
  ROADWAY_SIDE_RATE,
  ROADWAY_SPORT_SHARE,
  ROADWAY_STAND_RELEASE_S,
  ROADWAY_STEP_OUT,
  ROADWAY_YIELD,
} from "./streetLifeAssumptions";
import type { AdoptedCar, CarPilot, PilotStep, TrafficAI } from "./traffic-ai";
import { jstHourOfMs } from "./trafficVolume";

/**
 * The bicycles on the carriageway (PR B1, design .qa/realism-design/bicycles-strollers.md §3.2–§3.4,
 * knowledge/bicycles-and-strollers.md「車道の自転車（B1）」): their owner puts them on the road as
 * TrafficAI's adopted cars (adopt(), a BicyclePilot each, kerbRider so the cars behind weigh them by
 * kerbPass), on roads 5.5 m wide and more only (bicycleRide.ts ridesOn; the narrow ones are PR B3),
 * as many as the statistics give for the hour and the rain (bicycleVolume.ts), and takes them off.
 * The traffic drives them: signals, stop lines, the look ahead, the body and the collisions (a blow
 * that hurts the rider takes it off here, hurt(): PR B2). Here: the line (ridesOn's left edge, a
 * step out round a parked car, in to the edge to let a car by), the halt for those, and the bike's
 * wheels, crank, legs and bars.
 *
 * Why the owner moves the rider right only with nothing behind (第26条の2第2項, isRearClear): a rider
 * moving out a metre close in front of a car leaves it no room to stop or drop back (T1's review: the
 * traffic car then goes by at 0.28 m; A1's: the autopilot at 0.10 m), and the cars cannot avoid it.
 * Why release() only from update() (before the traffic's): the traffic walks its cars by index while
 * it drives them, and a pilot's callback runs inside that (transit's hand-over).
 */

/** Where riders may appear from the focus (m) and where they leave (TrafficAI's spawn and despawn values). */
const SPAWN_NEAR_M = 60;
const SPAWN_FAR_M = 350;
const LEAVE_UNSEEN_M = 450;
const LEAVE_ANYWAY_M = 600;
/** Over the target this long (s), the farthest unseen rider beyond TRIM_MIN_M goes, one each second. */
const OVER_TARGET_S = 10;
const TRIM_MIN_M = 200;
/** Seconds standing at a dead end before an unseen rider goes (TrafficAI's 3 s). */
const DEAD_END_S = 3;
/** Spawn tries a frame (design §3.4). */
const SPAWN_TRIES = 2;
/** A rider does not appear within this of a traffic car (m): it would start inside it. */
const SPAWN_CLEAR_M = 10;
/** Below this (m/s) the rider stands: the left foot goes down after FOOT_DOWN_AFTER_S. */
const STANDING_MPS = 0.3;
const FOOT_DOWN_AFTER_S = 0.3;
/** Braking harder than this (m/s²) the rider freewheels (no pedalling while slowing). */
const COAST_DECEL = 0.3;
/** The bars turn no further than the traffic's lock for two wheels (traffic-ai.ts MAX_STEER_BIKE). */
const MAX_BARS = 0.45;
/** A rider at the edge counts as stopped for the cars' rule 6 below this (m/s; kerbPass YIELD_PASS). */
const YIELD_STOPPED_MPS = 1;
/** The comfortable stop a yielding rider brakes over (m/s²). */
const YIELD_BRAKE = 1.5;
/** A parked car's half length and half width (m): traffic-ai.ts parks low cars on a 0.92 × 2.15 m box. */
const PARKED_HALF_LENGTH = 2.15;
const PARKED_HALF_WIDTH = 0.92;
/** The rider's front stops this far short of a parked car it cannot get out round yet (m). */
const PARKED_STOP_GAP = 1;
/** A step out counts as made within this of its aim (m). */
const STEP_DONE_M = 0.1;
/** Parked cars and crossings are looked for this far along the rider's way (m). */
const LOOK_M = 60;
/**
 * A rider with no way on stops its front this far (m) short of its road's end, or of a 横断歩道 on
 * the road before it, whichever comes first. Why: the traffic and the autopilot do not pass a rider
 * standing within 5 m of a crosswalk (第38条第2項, CROSSWALK_JUST_BEFORE) and wait for good behind
 * one standing at a dead end (A1's hand-over); a metre beyond that they go by it as a standing rider.
 */
export const DEAD_END_KEEP_M = 6;
/**
 * The halt counts as reached within this (m) beyond the rider's half: the traffic stops a car's front
 * 0.25 m short of its pilot's halt (STOP_LINE_GAP against the standstill), 1.2 m from the centre here.
 */
const DEAD_END_REACHED_M = 0.6;

/** What a rider is built of: the bike with the person on it, and the body the traffic drives. */
export type RiderBody = { bike: BicycleModel; human: HumanModel; vehicle: VehicleInstance };

/** Builds a rider (null before bicycle.glb has loaded). The tests pass their own. */
export type BuildRider = (
  variant: BicycleVariant,
  paint: number,
  colors: HumanColors,
  humanVariant: number,
) => RiderBody | null;

/**
 * A bike with its rider as a traffic vehicle (T1's hand-over): M1's object and lamps, BICYCLE_BOX's
 * size, and no wheels (the traffic would turn them as a car's 0.45 m; the owner turns them).
 */
export const buildRider: BuildRider = (variant, paint, colors, humanVariant) => {
  const bike = createBicycle(variant, paint);
  if (!bike) return null;
  // Height 1: the riding pose was solved for that skeleton (bicycleModel.ts mountRider).
  const human = createHuman(colors, 1, humanVariant);
  mountRider(bike, human);
  const vehicle: VehicleInstance = {
    object: bike.object,
    kind: "bicycle",
    length: BICYCLE_BOX.length,
    width: BICYCLE_BOX.width,
    height: BICYCLE_BOX.height,
    wheels: [],
    beacons: [[], []],
    lamps: bike.lamps,
  };
  return { bike, human, vehicle };
};

/**
 * Drives one roadway rider as a CarPilot: which road it takes at each junction (bicycleRide.ts
 * riderChoices: straight on or left, never right where three or more roads meet), its cruise, where
 * it halts and its line (shiftAt). Its line's extra (`extraLeft`) and its halt are set by the owner
 * each frame before the traffic drives; nothing here calls release().
 */
export class BicyclePilot implements CarPilot {
  /** m further left of its riding line (+: in to yield) or out right of it (−: round a parked car). */
  extraLeft = 0;
  /** Route distance from its centre to where its front halts (m; Infinity: nowhere), set by the owner. */
  halt = Number.POSITIVE_INFINITY;
  /** Stopping at the edge to let the car behind by (第27条第2項), set by the owner. */
  isYielding = false;
  /** The traffic's car it drives (set by the owner once adopted). */
  car: AdoptedCar | null = null;
  /**
   * The answer to each `last` asked (by its road and way), so a road asked again (the traffic drops
   * its route on a new graph and asks again) has the same answer, a null too; dropped on a new graph.
   */
  private readonly answers = new Map<string, PilotStep | null>();
  private graph: RoadGraph | null = null;
  private readonly random: RiderRandom;

  constructor(
    /** Its own cruise (m/s): the road's limit caps it. */
    readonly cruiseMps: number,
    seed: number,
  ) {
    this.random = new RiderRandom(seed);
  }

  next(graph: RoadGraph, last: PilotStep, endNode: number, options: Segment[]): PilotStep | null {
    if (graph !== this.graph) {
      this.answers.clear();
      this.graph = graph;
    }
    const key = keyOf(last);
    const known = this.answers.get(key);
    if (known !== undefined) return known;
    const choices = riderChoices(graph, last, endNode, options);
    const u = this.random.next();
    const v = this.random.next();
    const choice = pickChoice(choices, u, v, (c) => hasWayOn(graph, c.step));
    const step = choice?.step ?? null;
    this.answers.set(key, step);
    return step;
  }

  cruise(limitMps: number): number {
    return Math.min(limitMps, this.cruiseMps);
  }

  haltAhead(): number {
    return this.halt;
  }

  /** Its car's speed (m/s; 0 before it is adopted). */
  get speed(): number {
    return this.car?.speed ?? 0;
  }

  shiftAt(car: AdoptedCar, ahead: number): number {
    const seg = this.roadAt(car, ahead).seg;
    return shiftOf(seg, riderLeft(seg)) + this.extraLeft;
  }

  /** The road answered after `seg` driven in `dir` (undefined: not asked yet on this graph). */
  answerAfter(seg: Segment, dir: 1 | -1): PilotStep | null | undefined {
    return this.answers.get(keyOf({ seg, dir }));
  }

  /** The road (and its way) `ahead` m on from the car along the roads it has answered. */
  roadAt(car: AdoptedCar, ahead: number): PilotStep {
    let step: PilotStep = { seg: car.seg, dir: car.dir };
    let s = car.s + ahead;
    for (let k = 0; s > step.seg.length && k < 4; k++) {
      const next = this.answerAfter(step.seg, step.dir);
      if (!next) break;
      s -= step.seg.length;
      step = next;
    }
    return step;
  }
}

const keyOf = (step: PilotStep) => `${step.seg.id}/${step.dir}`;

/** A rider stopping at the edge to let the car behind by. */
type Yield = {
  /** When it began, and when it first stood (the traffic's seconds; null: still slowing). */
  since: number;
  stoodAt: number | null;
  /** Where its front stops: the road and the travel distance along it. */
  seg: Segment;
  stopS: number;
};

/** A rider getting out round a parked car (by its scene object): held behind it, or out. */
type StepOut = { key: object; phase: "held" | "out" };

type Rider = {
  id: number;
  pilot: BicyclePilot;
  car: AdoptedCar;
  body: RiderBody;
  variant: BicycleVariant;
  cruiseKmh: number;
  lit: boolean;
  /** Its speed last frame (the crank stops while it slows), seconds standing, at a dead end. */
  lastSpeed: number;
  stillS: number;
  standS: number;
  deadEndS: number;
  yielding: Yield | null;
  /** The traffic's time before which it does not yield again. */
  yieldAgainAt: number;
  stepOut: StepOut | null;
  /** The person's looks (humanColorsFor of humanVariant): a casualty keeps them (hurt()). */
  colors: HumanColors;
  humanVariant: number;
  /** Moving right last frame, and the last move right's start: when, and who was behind then. */
  wasMovingRight: boolean;
  movedRight: { at: number; rear: { gapM: number; speed: number | null } | null } | null;
};

/** Where a hurt rider's person goes (Pedestrians.addCasualty; the tests their own). */
export type CasualtySink = Pick<Pedestrians, "addCasualty">;

/** What a blow of the player's car on a roadway rider came to (Bicycles.hurt). */
export type RiderBlow = {
  /** By the pedestrians' rule (pedestrianBlow.ts): the car moving, the rider's Δv over 3 km/h. */
  judged: PedestrianBlowJudgement;
  /** The person now lying hurt (null: not hurt, or not one of the riders: the rider rides on). */
  casualty: Pedestrian | null;
};

/** A rider a blow hurt (Bicycles.hurtByBlows): the blow, the person now lying hurt, the rider's object. */
export type RiderHurt = {
  judged: PedestrianBlowJudgement;
  casualty: Pedestrian;
  impact: Impact;
  /** The rider's scene object (retired now): the key the accident line's otherRef is made from. */
  object: Object3D;
};

/** What the owner is wired to (main.ts; the tests their own). */
export type BicyclesWiring = {
  traffic: TrafficAI;
  /** The road graph the traffic drives (null: none yet). */
  graph: () => RoadGraph | null;
  /** The game clock (ms, Environment.nowMs) and the rain, for the hour's target; null clock: `target` as set. */
  clock: (() => number) | null;
  raining: () => boolean;
  /** QUALITY.maxAiCars (10 / 22 / 34). */
  maxCars: number;
};

/** One rider as the QA tools and the drivers' look read it. */
export type RiderView = {
  id: number;
  object: Object3D;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  segId: number;
  widthM: number;
  followedS: number;
  yielding: boolean;
  steppedOut: boolean;
  extraLeft: number;
  standS: number;
  /** Standing at the end of its road with no way on (it leaves once out of view). */
  atDeadEnd: boolean;
};

/** Why a rider was taken off (bicycle_released). */
export type ReleaseReason =
  | "far"
  | "unseen"
  | "deadEnd"
  | "overTarget"
  | "lost"
  | "blocked"
  | "cleared"
  | "casualty";

/**
 * The roadway riders' owner: the hour's target, appearing and leaving, the line and the halt each
 * frame, and the bikes' moving parts. Call update() each frame before TrafficAI.update().
 */
export class Bicycles {
  /** The riders to keep on the road now (worked out from the clock when there is one). */
  target = 0;
  /** Lamps lit (法第52条): main.ts sets it at the dusk the street lights use. */
  lampsLit = false;
  private riders: Rider[] = [];
  private readonly random: RiderRandom;
  private nextId = 1;
  /** The traffic's seconds as the owner counts them (its own dt). */
  private time = 0;
  private overTargetS = 0;
  private sinceTrimS = 0;
  private clockKey: string | null = null;
  private readonly tmpForward = new Vector3();

  constructor(
    private readonly wiring: BicyclesWiring,
    /** ?seed= (diagnostics.ts): the riders' own random state starts from it. */
    seed: number,
    private readonly build: BuildRider = buildRider,
  ) {
    this.random = new RiderRandom(seed ^ 0x5bd1e995);
  }

  /** The riders on the road now. */
  list(): RiderView[] {
    return this.riders.map((r) => {
      const p = r.car.object.position;
      return {
        id: r.id,
        object: r.car.object,
        x: p.x,
        y: p.y,
        z: p.z,
        yaw: r.car.yaw,
        speed: r.car.speed,
        segId: r.car.seg.id,
        widthM: r.car.seg.line.width,
        followedS: r.car.followedS,
        yielding: r.yielding !== null,
        steppedOut: r.stepOut?.phase === "out",
        extraLeft: r.pilot.extraLeft,
        standS: r.standS,
        atDeadEnd: this.isAtDeadEnd(r),
      };
    });
  }

  /** How many riders are on the road. */
  count(): number {
    return this.riders.length;
  }

  /** Whether this scene object is a roadway rider's (the accident line, the drivers' look). */
  isRider(object: Object3D): boolean {
    return this.riders.some((r) => r.car.object === object);
  }

  /** Whether the rider of this scene object stands at the edge letting a car by (DriveObstacle.yielding). */
  isYielding(object: Object3D): boolean {
    const r = this.riders.find((x) => x.car.object === object);
    return r !== undefined && r.pilot.isYielding && r.car.speed < YIELD_STOPPED_MPS;
  }

  /**
   * One frame, before the traffic's: the target from the clock, the riders that leave, each rider's
   * line and halt, the bikes' poses, and new riders. `others`: the road users outside the traffic a
   * rider looks back for before moving right (the player's car, the robotaxi, the patrols).
   */
  update(dt: number, focus: Vector3, others: readonly RoadUser[] = []): void {
    const step = Math.max(0, dt);
    this.time += step;
    this.followClock();
    const graph = this.wiring.graph();
    const users = this.roadUsers(others);
    for (let i = this.riders.length - 1; i >= 0; i--) {
      const r = this.riders[i];
      const reason = this.leaveReason(r, focus, step);
      if (reason) {
        this.takeOff(i, reason, focus);
        continue;
      }
      if (graph && step > 0) this.ride(r, graph, users, step);
      this.animate(r, step);
    }
    this.trimToTarget(focus, step);
    if (graph) this.spawn(graph, focus);
  }

  /** Takes every rider off (the page leaving play, the tests). */
  clear(): void {
    for (let i = this.riders.length - 1; i >= 0; i--) this.takeOff(i, "cleared", null);
  }

  // ------------------------------------------------------------------ the target

  /** The hour's target from the clock and the rain (bicycleVolume.ts), logged when it changes. */
  private followClock(): void {
    const ms = this.wiring.clock?.();
    if (ms === undefined) return;
    const raining = this.wiring.raining();
    const key = `${Math.floor(ms / 60_000)}/${raining}`;
    if (key === this.clockKey) return;
    this.clockKey = key;
    const hour = jstHourOfMs(ms);
    const target = roadwayBicycleTarget({ maxCars: this.wiring.maxCars, hour, raining });
    const isSameTarget = target === this.target && this.isTargetLogged;
    if (isSameTarget) return;
    this.isTargetLogged = true;
    this.target = target;
    log("bicycle_target_changed", {
      target,
      bicycles: this.riders.length,
      maxCars: this.wiring.maxCars,
      shape: Math.round(roadwayBicycleShapeAt(hour) * 100) / 100,
      clockH: Math.round(hour * 100) / 100,
      raining,
      scale: ROADWAY_BICYCLE_SCALE,
    });
  }

  private isTargetLogged = false;

  // ------------------------------------------------------------------ leaving

  /** Why the rider leaves this frame (null: it stays). */
  private leaveReason(r: Rider, focus: Vector3, dt: number): ReleaseReason | null {
    if (!r.car.alive) return "lost";
    const traffic = this.wiring.traffic;
    const p = r.car.object.position;
    const away = Math.hypot(p.x - focus.x, p.z - focus.z);
    const isSeen = traffic.isSeen(p);
    if (away > LEAVE_ANYWAY_M) return "far";
    if (away > LEAVE_UNSEEN_M && !isSeen) return "unseen";
    r.deadEndS = this.isAtDeadEnd(r) ? r.deadEndS + dt : 0;
    // A standing rider goes only out of view and beyond where riders appear: one 6 m behind the
    // camera went `blocked` (Fable's review) and would be missed as soon as the player turned.
    const isGoneUnseen = !isSeen && away > SPAWN_NEAR_M;
    if (r.deadEndS > DEAD_END_S && isGoneUnseen) return "deadEnd";
    r.standS = r.car.speed < STANDING_MPS ? r.standS + dt : 0;
    if (r.standS > ROADWAY_STAND_RELEASE_S.value && isGoneUnseen) return "blocked";
    return null;
  }

  /** Over the target for OVER_TARGET_S: the farthest unseen rider beyond TRIM_MIN_M, one each second. */
  private trimToTarget(focus: Vector3, dt: number): void {
    const isOver = this.riders.length > this.target;
    this.overTargetS = isOver ? this.overTargetS + dt : 0;
    this.sinceTrimS += dt;
    if (this.overTargetS < OVER_TARGET_S || this.sinceTrimS < 1) return;
    let farthest = -1;
    let farthestM = TRIM_MIN_M;
    for (let i = 0; i < this.riders.length; i++) {
      const p = this.riders[i].car.object.position;
      const away = Math.hypot(p.x - focus.x, p.z - focus.z);
      if (away <= farthestM || this.wiring.traffic.isSeen(p)) continue;
      farthest = i;
      farthestM = away;
    }
    if (farthest < 0) return;
    this.takeOff(farthest, "overTarget", focus);
    this.sinceTrimS = 0;
  }

  /**
   * Off the road: the person's own geometry, the bike's own lamps, the objects, then the traffic's
   * car (release() retires the object again, which does nothing more). A rider the traffic already
   * lost (a new graph without its road) only has the first two left to free.
   */
  private takeOff(i: number, reason: ReleaseReason, focus: Vector3 | null): void {
    const r = this.riders[i];
    this.riders.splice(i, 1);
    disposeHuman(r.body.human);
    disposeBicycle(r.body.bike);
    retireObject(r.car.object);
    if (r.car.alive) this.wiring.traffic.release(r.car);
    const p = r.car.object.position;
    log("bicycle_released", {
      riderId: r.id,
      segId: r.car.seg.id,
      reason,
      distM: focus ? Math.round(Math.hypot(p.x - focus.x, p.z - focus.z)) : null,
    });
  }

  // ------------------------------------------------------------------ a blow

  /**
   * The blows of `car` (the player's chassis) on the riders, from the mass contacts' list
   * (massContacts.takeBlows, main.ts, outside the traffic's update) as the people's are judged: each
   * goes to hurt(), and `beforeOff(handle)` runs right before a hurt rider is taken off (main.ts writes
   * traffic_contact there, while the traffic still has the car). The riders hurt, in order.
   * Why the blows and not the contact events: a blow is recorded only for a real exchange (closing
   * over 0.3 m/s, by both masses, each time the two meet again), while an event comes once per 3 s
   * cooldown and, without a record, its Δv was made from the car's speed after the steps (a touch at
   * 0.7 km/h read a Δv of 16 km/h and hurt the rider; a nudge then held off the hard blow after it).
   * Why only `car`'s: another car's record on the same rider is not the player's blow.
   */
  hurtByBlows(
    blows: readonly Blow[],
    car: unknown,
    people: CasualtySink,
    beforeOff: (handle: number, impact: Impact) => void = () => {},
  ): RiderHurt[] {
    const hurt: RiderHurt[] = [];
    for (const blow of blows) {
      const isPlayersCar = blow.car === car;
      if (!isPlayersCar) continue;
      const hit = this.wiring.traffic.carOfMass(blow.body);
      const isRiderHit = hit !== null && this.isRider(hit.object);
      if (!isRiderHit) continue;
      const isHurt = judgePedestrianBlow(blow.impact).isAccident;
      if (!isHurt) continue;
      if (hit.handle !== null) beforeOff(hit.handle, blow.impact);
      const { judged, casualty } = this.hurt(hit.object, blow.impact, people);
      if (casualty) hurt.push({ judged, casualty, impact: blow.impact, object: hit.object });
    }
    return hurt;
  }

  /**
   * The player's car hit the rider of this scene object (hurtByBlows; outside the traffic's update,
   * so release() takes the car off at once). Judged as a person on foot is
   * (judgePedestrianBlow, design §3.5): the car moving by its own speed going in (over 1 km/h) and
   * the rider's Δv over 3 km/h. Then the rider is off the road and its person is hurt: the traffic's
   * car released, the person lying where it was and the bike lying on their kerb side, both handed to
   * `people` (addCasualty), whose ambulance takes them; logs roadway_cyclist_injured (right before
   * the `accident` line of the same blow) and bicycle_released (casualty). Otherwise nothing: the
   * traffic's shove carries the rider and it rides on.
   * The order of takeOff, less what is handed over: the person's geometry and the bike's lamps are
   * not freed (the casualty's own now), the bike is moved out of the object, the object retired, then
   * the traffic's car released.
   * Why move the bike out (its `tilt` into a group of its own) and not build a new one: a new bike
   * would need the paint kept and loses its wheels' and crank's pose; and the traffic's car object
   * itself is retired by release(), so it may not be drawn again (render/retire.ts).
   */
  hurt(object: Object3D, impact: Impact, people: CasualtySink): RiderBlow {
    const judged = judgePedestrianBlow(impact);
    const i = this.riders.findIndex((r) => r.car.object === object);
    // A car the traffic already lost has no body to have been hit (and its object is retired).
    const isHurtRider = judged.isAccident && i >= 0 && this.riders[i].car.alive;
    if (!isHurtRider) return { judged, casualty: null };
    const r = this.riders[i];
    const car = r.car;
    const at = car.object.position.clone();
    const heading = car.yaw;
    this.riders.splice(i, 1);
    const bike = r.body.bike;
    // A copy stays in the traffic's object: the replay of the last minutes clones the objects it
    // recorded when it plays (main.ts playReplay), and an empty one would show the car hit nothing.
    const recorded = bike.tilt.clone(true);
    const lying = new Group();
    lying.add(bike.tilt);
    bike.object = lying;
    car.object.add(recorded);
    retireObject(car.object);
    this.wiring.traffic.release(car);
    const casualty = people.addCasualty({
      at,
      heading,
      colors: r.colors,
      profileId: r.humanVariant,
      human: r.body.human,
      bike,
    });
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const move = r.movedRight;
    log("roadway_cyclist_injured", {
      riderId: r.id,
      carId: car.id,
      pedestrianId: casualty.profile.id,
      segId: car.seg.id,
      riderKmh: r1(car.speed * 3.6),
      extraLeftM: Math.round(r.pilot.extraLeft * 100) / 100,
      steppedOut: r.stepOut?.phase === "out",
      yielding: r.yielding !== null,
      // As the `accident` line of the same blow rounds them (main.ts kmh1 and otherMassKg).
      otherDeltaVKmh: Math.round(impact.dvOther * 36) / 10,
      otherMassKg: Math.round(impact.otherKg),
      movedRightAgoS: move ? r1(this.time - move.at) : null,
      rearGapAtMoveM: move?.rear ? r1(move.rear.gapM) : null,
      rearKmhAtMove: move?.rear && move.rear.speed !== null ? r1(move.rear.speed * 3.6) : null,
    });
    log("bicycle_released", { riderId: r.id, segId: car.seg.id, reason: "casualty", distM: null });
    return { judged, casualty };
  }

  // ------------------------------------------------------------------ riding

  /** The traffic's cars other than the riders, and `others`, as the road users a rider looks back for. */
  private roadUsers(others: readonly RoadUser[]): RoadUser[] {
    const users: RoadUser[] = [...others];
    this.wiring.traffic.forEachCar((object, speed, kind) => {
      if (kind === "bicycle") return;
      const yaw = object.rotation.y;
      users.push({
        position: object.position,
        forward: new Vector3(Math.sin(yaw), 0, Math.cos(yaw)),
        half: halfLengthOf(kind),
        speed,
      });
    });
    return users;
  }

  /**
   * The rider's line and halt for this frame: in to the edge while it yields, out round a parked car
   * in its way, back to its line after; never right with a car behind (isRearClear).
   */
  private ride(r: Rider, graph: RoadGraph, users: readonly RoadUser[], dt: number): void {
    const car = r.car;
    const forward = this.tmpForward.set(Math.sin(car.yaw), 0, Math.cos(car.yaw));
    const isClear = isRearClear(car.object.position, forward, users, ROADWAY_REAR_CHECK_M.value);
    this.followYield(r, users, forward);
    const parked = this.parkedInWay(r, graph);
    let wantLeft = 0;
    let halt = Number.POSITIVE_INFINITY;
    if (r.yielding) {
      wantLeft = yieldLeft(r.yielding.seg) - riderLeft(r.yielding.seg);
      const toStop = r.yielding.seg === car.seg ? r.yielding.stopS - car.s : 0;
      halt = Math.max(0, toStop) + car.half;
    }
    if (parked && !r.yielding) {
      const isNew = r.stepOut?.key !== parked.key;
      // Held behind it: out once nothing is behind (the cars that were have gone by).
      const isHeldAndClear = !isNew && r.stepOut?.phase === "held" && isClear;
      if (isNew) this.noteStepOut(r, parked.key, isClear ? "out" : "held");
      else if (isHeldAndClear) this.noteStepOut(r, parked.key, "out");
      const isGoingOut = r.stepOut?.phase === "out";
      wantLeft = isGoingOut ? parked.extraLeft : 0;
      const isOut = r.pilot.extraLeft <= parked.extraLeft + STEP_DONE_M;
      if (!isOut) halt = Math.min(halt, parked.ahead - PARKED_HALF_LENGTH - PARKED_STOP_GAP);
    } else if (!parked && r.stepOut) {
      r.stepOut = null;
    }
    const deadEnd = this.deadEndHalt(r);
    if (deadEnd !== null) halt = Math.min(halt, deadEnd);
    r.pilot.halt = halt;
    const before = r.pilot.extraLeft;
    r.pilot.extraLeft = sideStep(before, wantLeft, ROADWAY_SIDE_RATE.value * dt, isClear);
    // A move right begins: who was behind then, for the record of a blow (roadway_cyclist_injured).
    const isMovingRight = r.pilot.extraLeft < before - 1e-9;
    const isMoveStart = isMovingRight && !r.wasMovingRight;
    if (isMoveStart) {
      const rear = nearestBehind(car.object.position, forward, car.half, users, LOOK_M);
      r.movedRight = { at: this.time, rear };
    }
    r.wasMovingRight = isMovingRight;
  }

  /**
   * Yielding (第27条第2項, design §3.3): it starts once a car has stayed behind the rider
   * ROADWAY_YIELD.afterS while it rides, where stopping lets even the widest vehicle by
   * (isYieldPassable, rule 6), not within junctionKeepM of a junction nor before a 横断歩道 (a car
   * waits behind a rider standing just before one, 第38条第2項: both would wait for good). Once it
   * stands it ends when no car has its front within clearBehindM of its rear (passed, isCarBehind), or
   * after maxStandS standing (not passed: it rides on), and does not start again for againAfterS.
   */
  private followYield(r: Rider, users: readonly RoadUser[], forward: Vector3): void {
    const car = r.car;
    const y = ROADWAY_YIELD.value;
    const current = r.yielding;
    if (current) {
      if (current.stoodAt === null && car.speed < YIELD_STOPPED_MPS) current.stoodAt = this.time;
      // Passed: it stood, and no car (standing or not) has its front within clearBehindM of it.
      const hasStood = current.stoodAt !== null;
      const isPassed =
        hasStood && !isCarBehind(car.object.position, forward, car.half, users, y.clearBehindM);
      // Not passed: stood maxStandS, and no car is alongside now (riding off into a car going by
      // would cut across it; the cars' front at or past the rider's rear is isCarBehind's 0 m).
      const isCarBeside = isCarBehind(car.object.position, forward, car.half, users, 0);
      const isStoodLong =
        current.stoodAt !== null && this.time - current.stoodAt > y.maxStandS && !isCarBeside;
      const isOffItsRoad = current.seg !== car.seg;
      if (isPassed || isStoodLong || isOffItsRoad) {
        this.endYield(r, isPassed ? "passed" : isStoodLong ? "notPassed" : "moved");
      }
      return;
    }
    const isFollowedLong = car.followedS > y.afterS && this.time >= r.yieldAgainAt;
    if (!isFollowedLong || car.speed < YIELD_STOPPED_MPS || r.stepOut) return;
    const isAwayFromJunction = car.s > y.junctionKeepM && car.seg.length - car.s > y.junctionKeepM;
    if (!isAwayFromJunction || !isYieldPassable(car.seg) || this.isCrossingAhead(r)) return;
    const stopping = (car.speed * car.speed) / (2 * YIELD_BRAKE);
    r.yielding = { since: this.time, stoodAt: null, seg: car.seg, stopS: car.s + stopping };
    r.pilot.isYielding = true;
    log("bicycle_yield", {
      riderId: r.id,
      segId: car.seg.id,
      followedS: Math.round(car.followedS * 10) / 10,
      phase: "start",
      reason: null,
    });
  }

  private endYield(r: Rider, reason: "passed" | "notPassed" | "moved"): void {
    r.yielding = null;
    r.pilot.isYielding = false;
    r.yieldAgainAt = this.time + ROADWAY_YIELD.value.againAfterS;
    log("bicycle_yield", {
      riderId: r.id,
      segId: r.car.seg.id,
      followedS: Math.round(r.car.followedS * 10) / 10,
      phase: "end",
      reason,
    });
  }

  /** A 横断歩道 within its stopping and CROSSWALK reach ahead on its road or the next (traffic.crossings). */
  private isCrossingAhead(r: Rider): boolean {
    const car = r.car;
    const reach = (car.speed * car.speed) / (2 * YIELD_BRAKE) + car.half + 10;
    const next = r.pilot.answerAfter(car.seg, car.dir);
    for (const x of this.wiring.traffic.crossings) {
      const onThis = x.seg === car.seg ? travelS(car.seg, car.dir, x.s) - car.s : null;
      const onNext =
        next && x.seg === next.seg ? car.seg.length - car.s + travelS(next.seg, next.dir, x.s) : null;
      for (const d of [onThis, onNext]) if (d !== null && d > -5 && d < reach) return true;
    }
    return false;
  }

  /**
   * The nearest parked car in the rider's way ahead on its road or the next (within the step out's
   * side reach of its line, from its rear's afterM behind the rider to where moving out must begin):
   * its key, route distance to its centre and the line out round it (extraLeft, negative).
   */
  private parkedInWay(r: Rider, graph: RoadGraph): { key: object; ahead: number; extraLeft: number } | null {
    const car = r.car;
    const { sideM, beforeM, afterM, clearM } = ROADWAY_STEP_OUT.value;
    const self = car.object.position;
    const next = r.pilot.answerAfter(car.seg, car.dir) ?? null;
    let best: { key: object; ahead: number; extraLeft: number } | null = null;
    for (const p of this.wiring.traffic.parkedPoses()) {
      const isNear = Math.hypot(p.position.x - self.x, p.position.z - self.z) < LOOK_M;
      if (!isNear) continue;
      const roads: Array<{ step: PilotStep; before: number }> = [
        { step: { seg: car.seg, dir: car.dir }, before: 0 },
      ];
      if (next) roads.push({ step: next, before: car.seg.length });
      for (const { step, before } of roads) {
        const on = graph.nearestOn(step.seg, p.position);
        // Beside the road's own length (not projected onto an end from the junction beyond).
        const isOnRoad = on.dist < step.seg.line.width / 2 + 0.5 && on.s > 0 && on.s < step.seg.length;
        if (!isOnRoad) continue;
        const left = step.dir === 1 ? on.lateral : -on.lateral;
        const line = riderLeft(step.seg);
        if (Math.abs(left - line) > sideM) continue;
        const ahead = before + travelS(step.seg, step.dir, on.s) - car.s;
        const aim = left - PARKED_HALF_WIDTH - clearM - RIDER_HALF_WIDTH - line;
        // Moving out takes |aim| / rate at its speed on top of beforeM.
        const lead =
          PARKED_HALF_LENGTH + beforeM + (Math.abs(aim) / ROADWAY_SIDE_RATE.value) * Math.max(1, car.speed);
        const isInReach = ahead < lead && ahead > -(PARKED_HALF_LENGTH + afterM);
        if (isInReach && (!best || ahead < best.ahead))
          best = { key: p.key, ahead, extraLeft: Math.min(0, aim) };
        break;
      }
    }
    return best;
  }

  /**
   * Standing at its halt with no way on (deadEndHalt): at the road's end or DEAD_END_KEEP_M short of
   * the 横断歩道 before it. Decided by the halt reached, not by the distance to the road's end: a
   * crosswalk 20 m into a 30 m road left the rider 15 m short of the end, and it stood its 30 s
   * (`blocked`) instead of 3 s (Fable's review, seg 851 at Ginza).
   */
  private isAtDeadEnd(r: Rider): boolean {
    const halt = this.deadEndHalt(r);
    const isStanding = r.car.speed < STANDING_MPS;
    return halt !== null && isStanding && halt <= r.car.half + DEAD_END_REACHED_M;
  }

  /**
   * Where a rider with no way on (its pilot answered null after this road) halts: its front
   * DEAD_END_KEEP_M short of the road's end or of the first 横断歩道 ahead on it (null: a way on, or
   * not asked yet).
   */
  private deadEndHalt(r: Rider): number | null {
    const car = r.car;
    if (r.pilot.answerAfter(car.seg, car.dir) !== null) return null;
    let end = car.seg.length;
    for (const x of this.wiring.traffic.crossings) {
      if (x.seg !== car.seg) continue;
      const at = travelS(car.seg, car.dir, x.s);
      if (at > car.s - 1) end = Math.min(end, at);
    }
    return Math.max(0, end - DEAD_END_KEEP_M - car.s);
  }

  private noteStepOut(r: Rider, key: object, phase: "held" | "out"): void {
    r.stepOut = { key, phase };
    log("bicycle_step_out", { riderId: r.id, segId: r.car.seg.id, phase });
  }

  // ------------------------------------------------------------------ the bike

  /** Wheels by the distance, crank while pedalling (not while slowing), bars, foot down, lamps. */
  private animate(r: Rider, dt: number): void {
    const car = r.car;
    const speed = Math.max(0, car.speed);
    r.stillS = speed < STANDING_MPS ? r.stillS + dt : 0;
    const isSlowing = dt > 0 && speed < r.lastSpeed - COAST_DECEL * dt;
    r.lastSpeed = speed;
    if (r.lit !== this.lampsLit) {
      setBicycleLamps(r.body.bike, this.lampsLit);
      r.lit = this.lampsLit;
    }
    rideBicycle(r.body.bike, {
      distanceM: speed * dt,
      dtS: dt,
      steer: Math.max(-MAX_BARS, Math.min(MAX_BARS, car.steer)),
      isPedalling: speed >= STANDING_MPS && !isSlowing,
      isFootDown: r.stillS > FOOT_DOWN_AFTER_S,
    });
  }

  // ------------------------------------------------------------------ appearing

  /**
   * Under the target, up to SPAWN_TRIES a frame: a road drawn from the riders' own random state that
   * it rides (ridesOn) with a way on at its end, a place on it SPAWN_NEAR_M–SPAWN_FAR_M from the
   * focus, out of view and clear of the traffic's cars.
   */
  private spawn(graph: RoadGraph, focus: Vector3): void {
    const traffic = this.wiring.traffic;
    const segments = graph.segments;
    if (segments.length === 0) return;
    for (let tries = 0; this.riders.length < this.target && tries < SPAWN_TRIES; tries++) {
      const seg = segments[this.random.nextU32() % segments.length];
      const u = this.random.next();
      const pick = this.random.next();
      if (!ridesOn(seg)) continue;
      const dir: 1 | -1 = seg.oneway === -1 ? -1 : seg.oneway === 1 ? 1 : pick < 0.5 ? 1 : -1;
      // Away from the junctions at either end (a rider does not appear on a stop line).
      const s = seg.length * (0.2 + 0.6 * u);
      const along = dir === 1 ? s : seg.length - s;
      const { pos } = graph.sample(seg, along);
      const away = Math.hypot(pos.x - focus.x, pos.z - focus.z);
      const isHidden = away >= SPAWN_NEAR_M && away <= SPAWN_FAR_M && !traffic.isSeen(pos);
      if (!isHidden) continue;
      if (!hasWayOn(graph, { seg, dir })) continue;
      const isCrowded = traffic.positions().some((p) => Math.hypot(p.x - pos.x, p.z - pos.z) < SPAWN_CLEAR_M);
      if (isCrowded) continue;
      this.put(seg, dir, s);
    }
  }

  /**
   * Puts a rider on `seg` at `s` m along its travel in `dir` now, as a spawn does but where asked (the
   * tests, a QA hook): its number, or null (no model yet, or the road is not in the traffic's graph).
   * It counts toward the target.
   */
  place(seg: Segment, dir: 1 | -1, s: number): number | null {
    return this.put(seg, dir, s);
  }

  private put(seg: Segment, dir: 1 | -1, s: number): number | null {
    const id = this.nextId++;
    const variant: BicycleVariant = this.random.next() < ROADWAY_SPORT_SHARE.value ? "sport" : "city";
    const kmh = cruiseKmh(variant, this.random.next(), this.random.next());
    const paints = PAVEMENT_BICYCLE_PAINTS.value;
    const paint = paints[this.random.nextU32() % paints.length];
    // The person's looks from a number of the riders' own (not the crowd's ids: nothing there moves).
    const humanVariant = this.random.nextU32() % 100_000;
    const colors = humanColorsFor(humanVariant);
    const body = this.build(variant, paint, colors, humanVariant);
    if (!body) return null;
    const pilot = new BicyclePilot(kmh / 3.6, this.random.nextU32());
    const { accel, decel } = ROADWAY_RIDER_ACCEL.value;
    const car = this.wiring.traffic.adopt({
      kind: "bicycle",
      seg,
      dir,
      s,
      speed: (kmh / 3.6) * 0.8,
      pilot,
      loadSeed: this.random.nextU32(),
      vehicle: body.vehicle,
      // The cars behind pass at rule 6's speed only once it stands at the edge (第27条第2項).
      kerbRider: {
        halfWidth: RIDER_HALF_WIDTH,
        isYielding: () => pilot.isYielding && pilot.speed < YIELD_STOPPED_MPS,
      },
      accel,
      decel,
      wheelbase: body.bike.spec.wheelbase,
    });
    if (!car) {
      disposeHuman(body.human);
      disposeBicycle(body.bike);
      return null;
    }
    pilot.car = car;
    // Where it is until the traffic's next update puts it on its lane (adopt() leaves the object at
    // the origin): read by the leaving checks, which run before that update when placed by place().
    const graph = this.wiring.graph();
    if (graph) car.object.position.copy(graph.sample(seg, dir === 1 ? s : seg.length - s).pos);
    // A saved violation's replay builds a person on this bike (adopt() wrote a bare "vehicle").
    car.object.userData.replay = {
      type: "human",
      colors,
      height: 1,
      variant: humanVariant,
      bicycle: variant,
    };
    this.riders.push({
      id,
      pilot,
      car,
      body,
      variant,
      cruiseKmh: kmh,
      lit: false,
      lastSpeed: car.speed,
      stillS: 0,
      standS: 0,
      deadEndS: 0,
      yielding: null,
      yieldAgainAt: 0,
      stepOut: null,
      colors,
      humanVariant,
      wasMovingRight: false,
      movedRight: null,
    });
    log("bicycle_spawned", {
      riderId: id,
      carId: car.id,
      segId: seg.id,
      variant,
      cruiseKmh: Math.round(kmh * 10) / 10,
      widthM: seg.line.width,
    });
    return id;
  }
}

/** A distance along a road's coordinates as a distance along its travel. */
function travelS(seg: Segment, dir: 1 | -1, coordS: number): number {
  return dir === 1 ? coordS : seg.length - coordS;
}
