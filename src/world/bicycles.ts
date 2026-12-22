import { Group, type Object3D, Vector3 } from "../gpu";
import { halfLengthOf } from "../game/autoTraffic";
import { ENOUGH_GAP, RIDER_HALF_WIDTH } from "../game/kerbPass";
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
  endOf,
  hasWayOn,
  isCarBehind,
  isRearClear,
  isYieldPassable,
  nearestBehind,
  nearestUserBehind,
  pickChoice,
  riderChoices,
  riderLeft,
  RiderRandom,
  ridesOn,
  shiftOf,
  sideStep,
  walkerFloor,
  walkerPass,
  WIDEST_HALF_WIDTH,
  yieldLeft,
  type RoadUser,
  type Walker,
} from "./bicycleRide";
import { roadwayBicycleShapeAt, roadwayBicycleTarget, ROADWAY_BICYCLE_SCALE } from "./bicycleVolume";
import { createHuman, disposeHuman, type HumanColors, type HumanModel } from "./human";
import { humanColorsFor, type Pedestrian, type Pedestrians, type RiderBox } from "./pedestrians";
import { leftOf, type RoadGraph, type Segment } from "./roads";
import {
  PAVEMENT_BICYCLE_PAINTS,
  ROADWAY_REAR_CHECK_M,
  ROADWAY_RIDER_ACCEL,
  ROADWAY_SIDE_RATE,
  ROADWAY_SPORT_SHARE,
  ROADWAY_STAND_RELEASE_S,
  ROADWAY_STEP_OUT,
  ROADWAY_TRAIL_M,
  ROADWAY_WALKER,
  ROADWAY_YIELD,
  SPORT_CRUISE_KMH,
} from "./streetLifeAssumptions";
import { isRiderComing } from "./sidewalks";
import type { AdoptedCar, CarPilot, PilotStep, TrafficAI } from "./traffic-ai";
import { KERB_ROOM_KEEP } from "./trafficKerb";
import { alongTurn, pointOnTurn, type TurnPath } from "./trafficTurn";
import { jstHourOfMs } from "./trafficVolume";
import { carriagewayWidth } from "./laneChange";

/**
 * The bicycles on the carriageway (PR B1, design .qa/realism-design/bicycles-strollers.md §3.2–§3.4,
 * knowledge/bicycles-and-strollers.md「車道の自転車（B1）」「細い道の自転車（B3）」): their owner puts
 * them on the road as TrafficAI's adopted cars (adopt(), a BicyclePilot each, kerbRider so the cars
 * behind weigh them by kerbPass), on any street a saloon gets by them on (bicycleRide.ts ridesOn; the
 * streets under 5.5 m since PR B3), as many as the statistics give for the hour and the rain
 * (bicycleVolume.ts), and takes them off. The traffic drives them: signals, stop lines, the look
 * ahead, the body and the collisions (a blow that hurts the rider takes it off here, hurt(): PR B2).
 * Here: the line (ridesOn's left edge, a step out round a parked car or a person on foot, in to the
 * edge to let a car by), the halt and the slower speed for those, and the bike's wheels, crank, legs
 * and bars.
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
/** A rider appears at this share of its cruise. */
const SPAWN_SPEED_SHARE = 0.8;
/** A rider does not appear within this of someone on foot (m), as no one appears by a rider (Pedestrians.fill). */
const SPAWN_PEOPLE_KEEP_M = 6;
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
/**
 * A rider whose line or body is more than this right of its riding line (m) is still out round
 * someone on foot or a parked car: it would stand out there if it stopped to yield (isPassableBehind).
 */
const YIELD_OUT_M = 0.1;
/** Parked cars and crossings are looked for this far along the rider's way (m). */
const LOOK_M = 60;
/**
 * Someone on foot whose way is within about 45° of the road's (|cos| at least this) walks along it;
 * under it they walk across (a crossing, a corner): the rider waits for them instead of going round.
 */
const WALKING_ALONG = 0.7;
/**
 * How far ahead (m) a rider looks for the oncoming side before going out round someone on foot or a
 * parked car: the 6 s or so from 12 m short of them to past them at 8 km/h, at an oncoming 30 km/h,
 * and as much again. Why not 50 m (the first B3 version): an oncoming car coming up while the rider
 * was out passed its body 0.17–0.27 m off (the review).
 */
const ONCOMING_REACH_M = 80;
/**
 * How far ahead (m) a rider looks for the oncoming side before going over the centre line round a
 * parked car (T1's ONCOMING_LOOK range). Why so far: parked cars come several in a row and the rider
 * stays out past them all; within 80 m an oncoming saloon met it over the line (0.36 m into it).
 */
const CROSS_LOOK_M = 220;
/**
 * The time (s) a rider takes on someone on foot ahead of meeting them, where that is farther than
 * ROADWAY_WALKER's aheadM: the line's 1.35 m out at ROADWAY_SIDE_RATE (2.7 s) and the body after it
 * (the traffic's pure pursuit, about 2 s at 8 km/h); and the farthest it looks (m).
 */
const WALKER_LEAD_S = 4.5;
const WALKER_LOOK_MAX_M = 40;
/**
 * How far (m) short of where it would wait beside someone on foot a rider waits while it may not go
 * out round them yet: room to move on with its line out and its body coming out onto it.
 */
const WALKER_OUT_RUN_M = 5;
/**
 * A rider's speed (m/s) going by someone on foot with its body out less than ROADWAY_WALKER's minGapM
 * but at least WALKER_CREEP_GAP_M (m), and up to them while its body is still coming out: a walk.
 */
const WALKER_CREEP_MPS = 1;
const WALKER_CREEP_GAP_M = 0.1;
/**
 * How far on along its heading (m), past where it would stop, a rider going by someone on foot looks
 * for its box against their body as well as where it is (byWalker): about what it runs on stopping
 * from WALKER_CREEP_MPS.
 */
const WALKER_CREEP_LOOK_M = 0.5;
/** How near (m) a rider's front comes to someone on foot at a walk while its body comes out. */
const WALKER_CREEP_SHORT_M = 0.3;
/** A person on foot's body as the riders keep clear of it on a turn (m): Pedestrians' capsule, 0.28 m. */
const WALKER_BODY_M = 0.28;
/**
 * Someone on foot who has not moved for this long (s, Pedestrian.stillS) is standing to the riders
 * whatever their state says (walkersOf). Why not at once: a walker closing on their walking line
 * moves only every other frame.
 */
const WALKER_STILL_S = 0.5;
/**
 * On its kerbside turn a rider's body is checked against people on foot every ARC_STEP_M of the path it
 * rides (m), over the arc and ARC_BEYOND_M on along its new line past it, against where they stand
 * and where they will be over the next ARC_WALK_LEAD_S at their pace (every half second).
 */
const ARC_STEP_M = 0.25;
const ARC_BEYOND_M = 2;
const ARC_WALK_LEAD_S = 2;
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
  const human = createHuman(colors, 1, humanVariant, { rides: true });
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
  /** Its top speed now (m/s; Infinity: its cruise): passing someone on foot (第18条第2項), set by the owner. */
  capMps = Number.POSITIVE_INFINITY;
  /** Walks its bike across to its line while standing (CarPilot.walksAcross), set by the owner. */
  walksAcross = false;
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
    return Math.min(limitMps, this.cruiseMps, this.capMps);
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

  /** Its riding line (riderLeft): the traffic lays its left turns along it (CarPilot.turnLine, PR B3). */
  turnLine(seg: Segment): number {
    return riderLeft(seg);
  }

  lineExtra(): number {
    return this.extraLeft;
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
type StepOut = { key: object; phase: "held" | "out"; wasHeld: boolean };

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
  /**
   * Seconds the player's car, the robotaxi or a patrol (the traffic counts its own cars in
   * followedS) has stayed within ROADWAY_TRAIL_M behind it on end (PR B3).
   */
  trailedS: number;
  /** Stood ROADWAY_STAND_RELEASE_S: it no longer fills the hour's target (PR B3). */
  slotFreed: boolean;
  /** The person on foot it is getting by (their position's object: the key) and how, for the log. */
  walker: { key: object; phase: WalkerPhase } | null;
};

/** How a rider is getting by someone on foot: out round them, held short of them, waiting while they cross. */
type WalkerPhase = "out" | "held" | "across";

/** Someone on foot in a rider's way (walkersInWay), on its road or one it takes on from it. */
type WalkerInWay = {
  key: object;
  /** Where they are (their body's centre on the ground). */
  at: Vector3;
  /** Route distance from the rider's centre to theirs (m), and how far left of that road's centreline. */
  ahead: number;
  left: number;
  seg: Segment;
  /** Walking across its way (they pass in front: it waits). */
  isAcross: boolean;
  /**
   * By its kerbside turn (byArc): where its centre halts (m of travel on from where it is) and the
   * least gap between the two bodies along the path; `ahead` then is the travel to where its body would
   * first come within minGapM of them, and its half.
   */
  arc?: { halt: number; gap: number };
};

/** Someone on foot by a rider's kerbside turn, as byArc measures them. */
type ByArc = {
  /** Their place lies short of the path's start (on the road on the way to it): the road's to judge. */
  isShort: boolean;
  /** In its way along the path: its body would come within ROADWAY_WALKER's minGapM of theirs. */
  inWay: boolean;
  /** Their place lies by the arc's own span (judged by the arc alone, in its way or not). */
  isBeside: boolean;
  /** Travel (m) from its centre to where its body first comes within minGapM of them, and stopShortM more. */
  toIn: number;
  toStop: number;
  gap: number;
};

/** The rider's kerbside turn as TrafficAI.kerbTurnOf gives it. */
type KerbTurn = { path: TurnPath; at: number; toNode: number; extra: number };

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
  /** The people on foot a rider gets by (Pedestrians.list; absent: none, as in the tests of B1). */
  people?: () => readonly Walker[];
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
  /** Filling the hour's target (false once it has stood ROADWAY_STAND_RELEASE_S, PR B3). */
  counted: boolean;
  /** Getting by someone on foot (PR B3): out round them, held short of them, waiting while they cross. */
  walker: WalkerPhase | null;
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
  private readonly tmpAhead = new Vector3();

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
        counted: !r.slotFreed,
        walker: r.walker?.phase ?? null,
      };
    });
  }

  /** How many riders are on the road. */
  count(): number {
    return this.riders.length;
  }

  /**
   * How many riders fill the hour's target: those on the road less the ones that have stood
   * ROADWAY_STAND_RELEASE_S (kept for being in view or near, PR B3).
   */
  counted(): number {
    return this.riders.reduce((n, r) => n + (r.slotFreed ? 0 : 1), 0);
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
      if (graph && step > 0) this.ride(r, graph, users, others, step);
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
    const isStoodLong = r.standS > ROADWAY_STAND_RELEASE_S.value;
    if (isStoodLong && isGoneUnseen) return "blocked";
    this.noteSlot(r, isStoodLong, isSeen, away);
    return null;
  }

  /**
   * A rider that has stood ROADWAY_STAND_RELEASE_S but stays (in view, or within SPAWN_NEAR_M) no
   * longer fills the hour's target, so another may appear; it fills it again once it rides on.
   * Why (PR B3's look into B1's riders standing 84 s and 135 s): one held for good behind the
   * player's car stopped on its lane (the chase's autopilot stops there; the rider's look takes the
   * car in as the car in front, as for a traffic car in its lane) stood out of view a few metres
   * behind the camera, never taken off, and kept the target's one to three places full.
   * Why not take it off: a rider gone from just behind the camera is missed as soon as the player
   * turns (B1's review); nor ride round the player's car: the riders queue behind a standing car in
   * their lane by design (they do not filter up past a queue to the left of a car turning left).
   */
  private noteSlot(r: Rider, isStoodLong: boolean, isSeen: boolean, away: number): void {
    const isChange = isStoodLong !== r.slotFreed;
    if (!isChange) return;
    // One at most out of the target (the user's decision: the statistics' count): with no cap, a
    // square with a car standing on it had 3 riders on the road for a target of 1, for 8 minutes.
    const isAnotherFreed = isStoodLong && this.riders.some((x) => x !== r && x.slotFreed);
    if (isAnotherFreed) return;
    r.slotFreed = isStoodLong;
    if (!isStoodLong) return;
    log("bicycle_slot_freed", {
      riderId: r.id,
      segId: r.car.seg.id,
      standS: Math.round(r.standS),
      seen: isSeen,
      distM: Math.round(away),
      atDeadEnd: this.isAtDeadEnd(r),
    });
  }

  /** Over the target for OVER_TARGET_S: the farthest unseen rider beyond TRIM_MIN_M, one each second. */
  private trimToTarget(focus: Vector3, dt: number): void {
    // Counted as the target is filled (counted()): a rider kept standing near would otherwise have a
    // riding one trimmed for it and spawned again, over and over.
    const isOver = this.counted() > this.target;
    this.overTargetS = isOver ? this.overTargetS + dt : 0;
    this.sinceTrimS += dt;
    if (this.overTargetS < OVER_TARGET_S || this.sinceTrimS < 1) return;
    let farthest = -1;
    let farthestM = TRIM_MIN_M;
    for (let i = 0; i < this.riders.length; i++) {
      if (this.riders[i].slotFreed) continue;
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
    this.wiring.traffic.forEachCar((object, speed, kind, halfWidth) => {
      if (kind === "bicycle") return;
      const yaw = object.rotation.y;
      users.push({
        position: object.position,
        forward: new Vector3(Math.sin(yaw), 0, Math.cos(yaw)),
        half: halfLengthOf(kind),
        speed,
        halfWidth,
      });
    });
    return users;
  }

  /**
   * The rider's line, halt and top speed for this frame: in to the edge while it yields, out round a
   * parked car or someone on foot in its way (slower while passing them), back to its line after;
   * never right with a car behind (isRearClear).
   */
  private ride(
    r: Rider,
    graph: RoadGraph,
    users: readonly RoadUser[],
    others: readonly RoadUser[],
    dt: number,
  ): void {
    const car = r.car;
    const forward = this.tmpForward.set(Math.sin(car.yaw), 0, Math.cos(car.yaw));
    const isClear = isRearClear(car.object.position, forward, users, ROADWAY_REAR_CHECK_M.value);
    r.trailedS = this.isTrailed(r, others, forward) ? r.trailedS + dt : 0;
    this.followYield(r, graph, users, forward);
    const parked = this.parkedInWay(r, graph, users, forward);
    let wantLeft = 0;
    let halt = Number.POSITIVE_INFINITY;
    // Its line out round a parked car or someone on foot and its body not yet: standing, it walks
    // the bike across (CarPilot.walksAcross).
    let isStuck = false;
    let isWalkingBack = false;
    r.pilot.capMps = Number.POSITIVE_INFINITY;
    if (r.yielding) {
      wantLeft = yieldLeft(r.yielding.seg) - riderLeft(r.yielding.seg);
      const toStop = r.yielding.seg === car.seg ? r.yielding.stopS - car.s : 0;
      halt = Math.max(0, toStop) + car.half;
    }
    if (parked && !r.yielding) {
      const isNew = r.stepOut?.key !== parked.key;
      // Held behind it: out once nothing is behind (the cars that were have gone by) and the way out
      // is there (the centre line, the oncoming side: parkedInWay's `passable`).
      const mayGo = isClear && parked.passable;
      const isHeldAndClear = !isNew && r.stepOut?.phase === "held" && mayGo;
      if (isNew) this.noteStepOut(r, parked.key, mayGo ? "out" : "held");
      else if (isHeldAndClear) this.noteStepOut(r, parked.key, "out");
      const isGoingOut = r.stepOut?.phase === "out";
      // Beside it already, it goes on whatever comes (backing off is no way out of a car's side), on
      // the line parkedInWay gives now. Why not keep out where it is once beside it (the first B3
      // fix): a saloon coming the other way stood in its lane 5 m ahead, and the rider kept out
      // went by it 0.23 m into its corner, where moving back in on that line left 0.3 m both sides.
      const isBesideIt = parked.ahead - PARKED_HALF_LENGTH < car.half + 1;
      wantLeft = isGoingOut ? parked.extraLeft : 0;
      // Held short of it with its body still out (from going out round the car before it), it walks
      // the bike back in to its line (walksAcross; a move left, so nothing behind is waited for). Why:
      // held at the next parked car as a car came the other way, its body stood in that car's way, the
      // car stood for it and it for the car, both for good (Node, a 4.3 m street of parked cars, 80 s).
      const isBodyRightOfLine = this.bodyShift(r, graph) < wantLeft - STEP_DONE_M;
      isWalkingBack = !isGoingOut && !isBesideIt && isBodyRightOfLine;
      // Let out after it was held there (standing or at a walk), out by its body, not its line: the
      // body follows the line only moving on, and a rider let go once its line was out crept on with
      // its body 0.55 m out of 2.3 into the parked car's corner (0.46 m in, a car standing behind).
      // Standing short of it with its line out, it walks the bike across (walksAcross). Why not by the
      // body coming at speed too: the line goes out a run ahead, and the body is out by the time it is
      // beside the car; held to the body there, a rider braked for nothing on a 9 m street.
      const isLineOut = r.pilot.extraLeft <= parked.extraLeft + STEP_DONE_M;
      const bodyGap = parked.gap + parked.extraLeft - this.bodyShift(r, graph);
      const isBodyOut = bodyGap >= ROADWAY_WALKER.value.minGapM - 1e-9;
      const wasHeld = r.stepOut?.wasHeld === true;
      const isOut = isLineOut && (!wasHeld || isBodyOut);
      const isWaiting = !isOut || (!parked.passable && !isBesideIt);
      isStuck = isGoingOut && parked.passable && isLineOut && !isOut;
      // Not let out yet (a car behind, the oncoming side), or its body not out: its front waits
      // PARKED_STOP_GAP short of the car. Why not WALKER_OUT_RUN_M further back (the first B3 fix, room
      // to ride its body out): out by its body, that run only cut how long it walked the bike across
      // (3.4 s against 4.3 s) and left it as far off the car (0.5 m).
      const shortOfIt = parked.ahead - PARKED_HALF_LENGTH - PARKED_STOP_GAP;
      if (isWaiting) halt = Math.min(halt, Math.max(0, shortOfIt));
    } else if (!parked && r.stepOut) {
      r.stepOut = null;
    }
    const walkers = r.yielding ? [] : this.walkersInWay(r, graph);
    // 8 km/h from the design's 12 m on (taken on farther, it only moves out there).
    const isPassing = walkers.some((w) => w.ahead - car.half <= ROADWAY_WALKER.value.aheadM);
    r.pilot.capMps = Math.min(
      r.pilot.capMps,
      isPassing ? ROADWAY_WALKER.value.passKmh / 3.6 : Number.POSITIVE_INFINITY,
    );
    // Each one it gets by holds it as much as they ask; the one that holds it most is noted.
    let noted: { walker: WalkerInWay; by: ReturnType<Bicycles["byWalker"]> } | null = null;
    for (const walker of walkers) {
      const by = this.byWalker(r, graph, walker, users, forward);
      isStuck ||= by.isStuck;
      wantLeft = Math.min(wantLeft, by.wantLeft);
      halt = Math.min(halt, by.halt);
      r.pilot.capMps = Math.min(r.pilot.capMps, by.capMps ?? Number.POSITIVE_INFINITY);
      const isHolding = noted === null || by.halt < noted.by.halt;
      if (isHolding) noted = { walker, by };
    }
    if (noted) this.noteWalker(r, noted.walker, noted.by.phase, noted.by.gap);
    else r.walker = null;
    const deadEnd = this.deadEndHalt(r);
    if (deadEnd !== null) halt = Math.min(halt, deadEnd);
    r.pilot.halt = halt;
    // Walking across is a move right too (第26条の2第2項): only with nothing coming behind now. Why
    // not trust the line having gone out clear: a car may have come up behind it since.
    r.pilot.walksAcross = (isStuck && isClear) || isWalkingBack;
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
   * ROADWAY_YIELD.afterS while it rides (the traffic's followedS, or trailedS for the cars outside
   * the traffic), where stopping lets that car by (isYieldPassable on the car behind's own width and
   * line, rule 6; the widest vehicle on the traffic's lane when none is seen), not within
   * junctionKeepM of a junction nor before a 横断歩道 (a car waits behind a rider standing just before
   * one, 第38条第2項: both would wait for good). Once it stands it ends when no car has its front within
   * clearBehindM of its rear (passed, isCarBehind), or after maxStandS standing (not passed: it rides
   * on), and does not start again for againAfterS.
   * Why the car behind's own width and line (PR B3): on the streets under 5.5 m a traffic saloon
   * gets by only across the centre, whether the rider stands or not, and the widest vehicle never;
   * there the rider rides on and the car follows until the oncoming side is clear (T1's kerbPass).
   * The self-driving car and the player keep to the middle of a street with no centre line, and a
   * rider standing at the edge lets them by at 10 km/h (rule 6, A1's 4.3 m street).
   */
  private followYield(r: Rider, graph: RoadGraph, users: readonly RoadUser[], forward: Vector3): void {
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
    const followedS = Math.max(car.followedS, r.trailedS);
    const isFollowedLong = followedS > y.afterS && this.time >= r.yieldAgainAt;
    if (!isFollowedLong || car.speed < YIELD_STOPPED_MPS || r.stepOut || r.walker) return;
    const stopping = (car.speed * car.speed) / (2 * YIELD_BRAKE);
    // A bend of two roads is no junction (PR B3): the narrow streets come in pieces of 20–60 m cut at
    // such bends, and a rider kept 20 m off both ends of each piece hardly ever yielded (none in the
    // 高円寺南 run). It still stops on this piece: the yield ends when it is off the road it began on.
    const isBendAt = (node: number) => (graph.nodes.get(node)?.length ?? 0) === 2;
    const startNode = car.dir === 1 ? car.seg.from : car.seg.to;
    const keepBehind = isBendAt(startNode) ? 0 : y.junctionKeepM;
    const keepAhead = isBendAt(endOf({ seg: car.seg, dir: car.dir }))
      ? stopping + car.half + 1
      : y.junctionKeepM;
    const isAwayFromJunction = car.s > keepBehind && car.seg.length - car.s > keepAhead;
    if (!isAwayFromJunction || !this.isPassableBehind(r, graph, users, forward)) return;
    if (this.isCrossingAhead(r)) return;
    r.yielding = { since: this.time, stoodAt: null, seg: car.seg, stopS: car.s + stopping };
    r.pilot.isYielding = true;
    log("bicycle_yield", {
      riderId: r.id,
      segId: car.seg.id,
      followedS: Math.round(followedS * 10) / 10,
      phase: "start",
      reason: null,
    });
  }

  /**
   * Whether a road user outside the traffic follows the rider (trailedS): the nearest its way within
   * ROADWAY_TRAIL_M behind, on a line that would pass it under ENOUGH_GAP (a car one lane over on a
   * wide street, which goes by as it is, is not following it). Why the line (the review's nit): a
   * car running alongside a lane over made the rider yield for nothing.
   */
  private isTrailed(r: Rider, others: readonly RoadUser[], forward: Vector3): boolean {
    const car = r.car;
    const behind = nearestUserBehind(car.object.position, forward, car.half, others, ROADWAY_TRAIL_M.value);
    if (!behind) return false;
    const dx = behind.user.position.x - car.object.position.x;
    const dz = behind.user.position.z - car.object.position.z;
    const across = Math.abs(dx * forward.z - dz * forward.x);
    const gap = across - (behind.user.halfWidth ?? WIDEST_HALF_WIDTH) - RIDER_HALF_WIDTH;
    return gap < ENOUGH_GAP.value;
  }

  /**
   * Whether stopping at the yield line lets the car behind by (isYieldPassable): the nearest road user
   * its way within ROADWAY_TRAIL_M × 2 behind (or alongside), by its own half width (the widest when
   * unknown) and where it drives across the road; none seen, the widest vehicle on the traffic's lane.
   * With its line or body still out (YIELD_OUT_M) it is judged standing where the farther out of the
   * two is: a car moves its body across only moving on, and a yield stops it within a few metres.
   * Why (round 9, the headless narrow phase at 高円寺南 seg 1550, 4.3 m): let go of someone on foot
   * it had gone out round, a rider began to yield at once with its line and body still 1.0–1.4 m out
   * (the same in Node), stood there 10.7 s with no room for the saloon behind, and rode on not
   * passed; the saloon followed it 48 s. Why not wait to yield until both are back on its line: where
   * the car behind gets by it out there too (it keeps to the middle of a wide street), standing out
   * there still lets it by.
   */
  private isPassableBehind(
    r: Rider,
    graph: RoadGraph,
    users: readonly RoadUser[],
    forward: Vector3,
  ): boolean {
    const car = r.car;
    const out = Math.min(0, this.bodyShift(r, graph), r.pilot.extraLeft);
    const isOut = out < -YIELD_OUT_M;
    const standLeft = isOut ? Math.min(yieldLeft(car.seg), riderLeft(car.seg) + out) : yieldLeft(car.seg);
    const behind = nearestUserBehind(
      car.object.position,
      forward,
      car.half,
      users,
      ROADWAY_TRAIL_M.value * 2,
    );
    if (!behind) return isYieldPassable(car.seg, undefined, undefined, standLeft);
    const on = graph.nearestOn(car.seg, behind.user.position);
    const followerLeft = car.dir === 1 ? on.lateral : -on.lateral;
    return isYieldPassable(car.seg, behind.user.halfWidth ?? WIDEST_HALF_WIDTH, followerLeft, standLeft);
  }

  /**
   * The people on foot in the rider's way (Walker, the wiring's people) on the roads it takes, as far
   * on as it looks (TrafficAI.routeAhead), within its sideM of its riding line or of where it rides
   * now: taken on from ROADWAY_WALKER's aheadM ahead of its front, or from farther where the two close
   * so fast that getting out takes longer (engageAhead), and kept (the one already taken on) until they
   * are half a metre behind its rear; everyone so, nearest first. Empty: none.
   */
  private walkersInWay(r: Rider, graph: RoadGraph): WalkerInWay[] {
    const people = this.wiring.people?.() ?? [];
    if (people.length === 0) return [];
    const car = r.car;
    const { sideM, walkerHalfM } = ROADWAY_WALKER.value;
    const self = car.object.position;
    const reach = car.half + WALKER_LOOK_MAX_M + 2;
    // Every road it takes as far on as it looks (TrafficAI.routeAhead). Why not its road and the next
    // (until the round-8 review): past a short piece the next road ended within the 12–40 m it takes
    // someone on from, and a rider at 19 km/h first saw someone walking toward it 9 m off past a 2.5 m
    // piece and touched them (高円寺南 seg 1581, Node).
    const roads: Array<{ step: PilotStep; before: number }> = [
      { step: { seg: car.seg, dir: car.dir }, before: 0 },
    ];
    let before = car.seg.length;
    for (const step of this.wiring.traffic.routeAhead(car, reach)) {
      roads.push({ step, before });
      before += step.seg.length;
    }
    // Its kerbside left turn (PR B3, round 7): people by the arc are measured along the path it rides
    // (byArc); past it, the route through the node is longer than the path by what the arc cuts off.
    const turn = this.wiring.traffic.kerbTurnOf(car);
    const toPathEnd = turn ? turn.toNode + turn.path.end : 0;
    const found: WalkerInWay[] = [];
    const consider = (c: WalkerInWay) => found.push(c);
    for (const w of people) {
      const p = w.position;
      const isNear = Math.hypot(p.x - self.x, p.z - self.z) < reach && Math.abs(p.y - self.y) < 3;
      if (!isNear) continue;
      const isKept = r.walker?.key === p;
      // Someone short of the arc (along its road on the way to it) is the road's to judge, as before.
      const arc = turn ? this.byArc(r, turn, w) : null;
      const isByArc = arc !== null && !arc.isShort;
      if (isByArc && arc) {
        const isTaken = arc.inWay && arc.toIn <= this.engageAhead(car.speed, w.speed, isKept);
        const ahead = arc.toIn + car.half;
        if (isTaken) {
          consider({
            key: p,
            at: p,
            ahead,
            left: 0,
            seg: car.seg,
            isAcross: false,
            arc: { halt: arc.toStop, gap: arc.gap },
          });
        }
        const isArcs = arc.inWay || arc.isBeside;
        if (isArcs) continue;
      }
      for (const { step, before } of roads) {
        const on = graph.nearestOn(step.seg, p);
        // Up to 2 m off the road's edge for someone heading onto its line (isOnLineThen below), 1 m
        // for anyone else.
        const isOnRoad = on.dist < step.seg.line.width / 2 + 2 && on.s > 0 && on.s < step.seg.length;
        if (!isOnRoad) continue;
        const isByRoad = on.dist < step.seg.line.width / 2 + 1;
        const left = step.dir === 1 ? on.lateral : -on.lateral;
        const line = riderLeft(step.seg);
        const byRoute = before + travelS(step.seg, step.dir, on.s) - car.s;
        const isPastTurn = turn !== null && byRoute > toPathEnd;
        const ahead = isPastTurn && turn ? byRoute - toPathEnd + turn.path.total - turn.at : byRoute;
        const way = graph.sample(step.seg, on.s).dir;
        if (step.dir === -1) way.negate();
        const along = Math.sin(w.heading) * way.x + Math.cos(w.heading) * way.z;
        // Someone walking across toward its line is taken on anywhere across the road, not only once
        // 0.9 m from it (the review: someone stepping out from the far side 6–13 m ahead was met).
        const toLeft = Math.sin(w.heading) * way.z - Math.cos(w.heading) * way.x;
        const isWalkingAcross = w.speed > STANDING_MPS && Math.abs(along) < WALKING_ALONG;
        const isComingToLine =
          isWalkingAcross && (line - left) * toLeft > 0 && Math.abs(left) < step.seg.line.width / 2 + 0.5;
        // Someone walking toward its line on a slant (more along the road than across, so not
        // "across"): taken on where they will be on its line by the time its front reaches them at the
        // pace the two close. Why (#184): at 高円寺南 someone walked a corner's leg onto a rider's line
        // 40° off the road's way; they came within sideM of the line only 5.9 m ahead of it at 17.7 km/h,
        // too near to stop, and it touched them (−0.29 m). Why not WALKING_ALONG wider (0.7 to 0.9):
        // they still met (−0.30 m), and anyone walking along at that slant would be waited for.
        const isTowardLine = w.speed > STANDING_MPS && (line - left) * toLeft > 0;
        const closing = Math.max(0.5, car.speed + Math.max(0, -along) * w.speed);
        const meetS = Math.max(0, ahead - car.half) / closing;
        const leftThen = left + toLeft * w.speed * meetS;
        const isOnLineThen =
          isTowardLine && (Math.abs(leftThen - line) < sideM || (line - leftThen) * (line - left) < 0);
        const isNearLine =
          (isByRoad &&
            (Math.abs(left - line) < sideM ||
              Math.abs(left - line - r.pilot.extraLeft) < sideM ||
              isComingToLine)) ||
          isOnLineThen;
        const isInBox =
          ahead - car.half <= this.engageAhead(car.speed, Math.max(0, -along) * w.speed, isKept) &&
          ahead > -(car.half + walkerHalfM + 0.5);
        if (!isNearLine || !isInBox) break;
        consider({ key: p, at: p, ahead, left, seg: step.seg, isAcross: isWalkingAcross });
        break;
      }
    }
    // Everyone in its way, nearest first: each holds it as much as they ask (ride()). Why not the
    // nearest alone (round 8, Node's grid of 4.3 m streets): kept 1.5 m behind its centre, the one it
    // had passed was still the nearest, and someone standing in its way into its left turn 2 m ahead
    // was taken on only 0.29 m off at 6 km/h and touched (−0.01 m); and going out round someone on its
    // line it rode into a second one standing 1.5–4 m on where it went out (Node, −0.1 to −0.5 m).
    return found.toSorted((a, c) => a.ahead - c.ahead);
  }

  /**
   * Someone on foot by a rider's kerbside left turn (TrafficAI.kerbTurnOf): its body (BICYCLE_BOX by
   * the path's heading, moved by the line's extra) every ARC_STEP_M along the path from where it is,
   * over the arc and ARC_BEYOND_M on along its new line, against theirs where they stand and where they
   * will be over ARC_WALK_LEAD_S at their pace. In its way where some of that comes within
   * ROADWAY_WALKER's minGapM, ahead of it: a body already that near which only draws away as it goes
   * on (its rear past them) lets them be.
   * Why along the path (the round-6 review, 高円寺南 seg 1545 into seg 1544): measured by the route
   * through the node, someone standing at the inner corner's end of the crossing was 4 m nearer than
   * the rider took them, and someone who stopped walking there was no longer "across" nor near the
   * line of either road; the rider let them go 0.19 m off and touched them (−0.02 m).
   * Why not draw the arc a person's width off the corner instead: the line moved off the kerb by its
   * own body on a 9 m road already slowed the cars coming along the road it turned onto (round 6), and
   * the arc as tight as a bicycle turns (2.6 m) between lines 0.5 m in from the kerbs cannot clear it.
   */
  private byArc(r: Rider, turn: KerbTurn, w: Walker): ByArc {
    const car = r.car;
    const { minGapM, stopShortM } = ROADWAY_WALKER.value;
    const { path, at, extra } = turn;
    const p = w.position;
    const along = alongTurn(path, p);
    const isShort = along <= 0.05;
    const isBeside = !isShort && along < path.total - 0.05;
    // Where they will be, every half second at their pace (standing: where they are).
    const places: Array<{ x: number; z: number }> = [];
    const fx = Math.sin(w.heading);
    const fz = Math.cos(w.heading);
    const isWalking = w.speed > STANDING_MPS;
    for (let t = 0; t <= (isWalking ? ARC_WALK_LEAD_S : 0) + 1e-9; t += 0.5)
      places.push({ x: p.x + fx * w.speed * t, z: p.z + fz * w.speed * t });
    const from = Math.max(0, at);
    const to = path.total + car.half + ARC_BEYOND_M;
    // Its body as far off the path as it is now, as well as on its line (`extra`), and its box as it
    // is (its own heading) where it starts. Why (round 8, Node's grid of 4.3 m streets): its line out
    // 1.35 m round someone ahead and its body still 1.05 m left of it (a car moves its body across
    // only moving on), it crept by someone standing at the inner kerb its arc measured clear of them
    // (−0.10 m, 180 frames).
    const start = pointOnTurn(path, Math.min(from, path.total));
    const self = car.object.position;
    const left = leftOf(start.dir, 1, this.tmpLeft);
    const bodyExtra = (self.x - start.pos.x) * left.x + (self.z - start.pos.z) * left.z;
    const extras = Math.abs(bodyExtra - extra) > 0.05 ? [extra, bodyExtra] : [extra];
    const heading = this.tmpAhead.set(Math.sin(car.yaw), 0, Math.cos(car.yaw));
    let now = Number.POSITIVE_INFINITY;
    let least = Number.POSITIVE_INFINITY;
    let toIn = Number.POSITIVE_INFINITY;
    let toStop = Number.POSITIVE_INFINITY;
    for (let u = from; u <= to + 1e-9; u += ARC_STEP_M) {
      const pose = pointOnTurn(path, Math.min(u, path.total));
      // Past the arc's end: on along its new line.
      pose.pos.addScaledVector(pose.dir, Math.max(0, u - path.total));
      const isFirst = u === from;
      let gap = Number.POSITIVE_INFINITY;
      for (const e of extras) {
        const at2 = this.tmpArcAt.copy(pose.pos).add(leftOf(pose.dir, e, this.tmpLeft));
        for (const q of places) gap = Math.min(gap, boxToBody(at2, pose.dir, car.half, q));
      }
      if (isFirst) for (const q of places) gap = Math.min(gap, boxToBody(self, heading, car.half, q));
      if (isFirst) now = gap;
      else least = Math.min(least, gap);
      const isFirstStop = gap < minGapM + stopShortM && toStop === Number.POSITIVE_INFINITY;
      if (isFirstStop) toStop = u - at;
      const isFirstIn = gap < minGapM && toIn === Number.POSITIVE_INFINITY;
      if (isFirstIn) toIn = u - at;
    }
    const isNear = Math.min(now, least) < minGapM;
    // Already that near on the arc: in its way only while going on would bring it nearer still.
    const isDrawingAway = at >= 0 && now < minGapM && least >= now - 0.01;
    const inWay = isNear && !isDrawingAway;
    return {
      isShort,
      inWay,
      isBeside,
      toIn: Math.max(0, toIn),
      toStop: Math.max(0, toStop),
      gap: Math.min(now, least),
    };
  }

  private readonly tmpLeft = new Vector3();
  private readonly tmpArcAt = new Vector3();

  /**
   * How far ahead of its front (m) a rider takes on someone on foot: ROADWAY_WALKER's aheadM (the
   * design's 12 m), or as far as the two close in WALKER_LEAD_S at the rider's speed and the person's
   * own toward it, up to WALKER_LOOK_MAX_M; one already taken on stays taken on that far.
   * Why farther than 12 m: the line moves out at ROADWAY_SIDE_RATE (1.35 m takes 2.7 s) and the
   * traffic's pure pursuit brings the body onto it over some metres more; a Sport bike at 21 km/h
   * meeting someone walking toward it closes 12 m in 1.7 s, and stood short of them with its body
   * not out yet, so they met (0.03 m into each other in the test of that).
   */
  private engageAhead(riderSpeed: number, walkerToward: number, isKept: boolean): number {
    const { aheadM } = ROADWAY_WALKER.value;
    if (isKept) return WALKER_LOOK_MAX_M;
    return Math.min(
      WALKER_LOOK_MAX_M,
      Math.max(aheadM, (Math.max(0, riderSpeed) + walkerToward) * WALKER_LEAD_S),
    );
  }

  /**
   * How the rider gets by `walker` (第18条第2項): one walking across is waited for (its front
   * ROADWAY_WALKER's stopShortM short of them); anyone else is passed out to the right (walkerPass),
   * no further than the centre line or an oncoming body allows (walkerFloor), and until it is out
   * there (or where too little is left to pass at all) its front halts stopShortM short of them.
   * Once its front is that close or past them it never moves back toward them, and goes on only
   * with minGapM between its line and them. The move right goes through ride()'s look behind like
   * any other (isRearClear).
   * Why not back left when an oncoming car comes up while beside them: that is a move into the
   * person (the car is the one that can still keep off, and slows behind the rider's lane spot).
   */
  private byWalker(
    r: Rider,
    graph: RoadGraph,
    walker: WalkerInWay,
    users: readonly RoadUser[],
    forward: Vector3,
  ): {
    wantLeft: number;
    halt: number;
    phase: WalkerPhase;
    gap: number | null;
    capMps?: number;
    /** Its line out where it may go and its body not out yet: standing, it walks the bike across. */
    isStuck: boolean;
  } {
    const car = r.car;
    const { walkerHalfM, stopShortM, minGapM } = ROADWAY_WALKER.value;
    // By its kerbside turn: it waits short of them (byArc), going round them on the arc being no way
    // to keep 第18条第2項's distance with the corner on one side and the centre line on the other.
    if (walker.arc) {
      return { wantLeft: 0, halt: walker.arc.halt, phase: "held", gap: walker.arc.gap, isStuck: false };
    }
    const short = Math.max(0, walker.ahead - walkerHalfM - car.half - stopShortM);
    if (walker.isAcross) return { wantLeft: 0, halt: short, phase: "across", gap: null, isStuck: false };
    // Everything as offsets from the riding line, each measured on its own road the way it is
    // travelled (the person may be on the next road, and roads come drawn either way): the person's
    // from their road's line, the rider's body and the oncoming side's from its own road's.
    // Why not all across the person's road: a body projected onto a road drawn the other way read
    // 2.75 m off them, and the rider went on into them as out (the 30 m pieces' test).
    const line = riderLeft(walker.seg);
    const ownLine = riderLeft(car.seg);
    const floorShift = walkerFloor(car.seg, this.oncomingOn(r, graph, users, forward)) - ownLine;
    const pass = walkerPass(walker.left, line, line + floorShift);
    // Where its body is across its road: the line leads, and the body follows it only moving on.
    const bodyShift = this.bodyShift(r, graph);
    const bodyGap = walker.left - (line + bodyShift) - walkerHalfM - RIDER_HALF_WIDTH;
    // And by the bodies as they are: its box at its own heading against their 0.28 m, from where it is
    // on along its heading as far as it runs stopping (ROADWAY_RIDER_ACCEL's decel) and
    // WALKER_CREEP_LOOK_M more. Why: across the road its body counts as square to it, and a rider
    // about to turn left, its body already 0.3 rad into the turn, crept by someone standing at the
    // inner kerb 0.1 m off by that measure with its front corner 0.27 m nearer, and touched them
    // (−0.2 m, Node's grid of 4.3 m streets); looking only 0.5 m on, one going by at 6.8 km/h was
    // held 0.49 m off them and could not stop. Why not this alone: with them metres ahead the box is
    // clear of them whatever line it rides, and the line across the road is what says it will get by.
    const self = car.object.position;
    const look = WALKER_CREEP_LOOK_M + (car.speed * car.speed) / (2 * ROADWAY_RIDER_ACCEL.value.decel);
    let bodiesGap = Number.POSITIVE_INFINITY;
    for (let u = 0; u <= look + 1e-9; u += Math.min(ARC_STEP_M, look)) {
      const on = this.tmpAhead.copy(self).addScaledVector(forward, u);
      bodiesGap = Math.min(bodiesGap, boxToBody(on, forward, car.half, walker.at));
    }
    const isBodyOut = bodyGap >= minGapM - 1e-9 && bodiesGap >= minGapM - 1e-9;
    const isBeside = walker.ahead < car.half + walkerHalfM + stopShortM;
    // Its line out and its body out a little (WALKER_CREEP_GAP_M): on at a walk (第18条第2項「安全な
    // 間隔を保ち、又は徐行」), the body coming further out as it goes. Why: a rider that stops short of
    // someone standing on its line cannot move its body across standing (a car steers only moving
    // on), and it stood there as long as they did (100 s and more, the review), 3 cm short of out.
    const isCreeping =
      pass.passable && !isBodyOut && bodyGap >= WALKER_CREEP_GAP_M && bodiesGap >= WALKER_CREEP_GAP_M;
    const creep = isCreeping ? WALKER_CREEP_MPS : Number.POSITIVE_INFINITY;
    // Its line out and its body not yet: on at a walk up to WALKER_CREEP_SHORT_M short of them, the
    // body coming across as it goes (it cannot standing). Why not stand stopShortM short: a rider that
    // stopped there when someone stepped onto its line 4–8 m ahead never got its body out (100 s).
    const isLineOut = r.pilot.extraLeft <= pass.extraLeft + STEP_DONE_M;
    // A halt is where the front stops (haltAhead), the traffic leaving it 0.25 m short of it.
    const near = Math.max(0, walker.ahead - walkerHalfM - WALKER_CREEP_SHORT_M);
    if (isBeside) {
      const wantLeft = Math.min(pass.extraLeft, r.pilot.extraLeft);
      const isGoing = isBodyOut || isCreeping;
      const isEdging = !isGoing && pass.passable && isLineOut;
      const halt = isGoing ? Number.POSITIVE_INFINITY : isEdging ? near : 0;
      const capMps = isGoing ? creep : WALKER_CREEP_MPS;
      return { wantLeft, halt, phase: isGoing ? "out" : "held", gap: bodyGap, capMps, isStuck: isEdging };
    }
    // Out by the body, not the line: with the line out and the body still on its way the rider went
    // up to someone waiting for it and touched them (the Sport bike's test). Not out yet, it waits
    // WALKER_OUT_RUN_M further back, where moving on brings the body out onto its line before it is
    // beside them (the traffic's pure pursuit moves a body across only moving on); its line out, it
    // goes on up to stopShortM short of them, and from there by its body (isBeside above).
    // Why not wait stopShortM short at once: standing there with its line out it could not get its
    // body out at all, and stood face to face with a car stopped for it coming the other way.
    const isOut = pass.passable && (isBodyOut || isCreeping);
    const isOnItsWay = pass.passable && isLineOut;
    const halt = isOut ? Number.POSITIVE_INFINITY : isOnItsWay ? near : Math.max(0, short - WALKER_OUT_RUN_M);
    // On its way with its body not out yet: at a walk, so it stops in a few cm wherever it must.
    const capMps = isCreeping || (isOnItsWay && !isOut) ? WALKER_CREEP_MPS : Number.POSITIVE_INFINITY;
    const isStuck = isOnItsWay && !isOut;
    return { wantLeft: pass.extraLeft, halt, phase: isOut ? "out" : "held", gap: pass.gap, capMps, isStuck };
  }

  /** How far left of its riding line its body is now (m; −: out to the right), across its road. */
  private bodyShift(r: Rider, graph: RoadGraph): number {
    const car = r.car;
    const on = graph.nearestOn(car.seg, car.object.position);
    return (car.dir === 1 ? on.lateral : -on.lateral) - riderLeft(car.seg);
  }

  /**
   * The road users coming the other way that will be beside the rider while it passes a walker
   * (heading over 120° off its own, ahead within ONCOMING_REACH_M, up to 4.5 m right of it): where
   * each is across the rider's road (m left of its centreline, the way the rider rides it) and half
   * its width (the widest when unknown).
   */
  private oncomingOn(
    r: Rider,
    graph: RoadGraph,
    users: readonly RoadUser[],
    forward: Vector3,
    reach = ONCOMING_REACH_M,
  ): Array<{ left: number; halfWidth: number; along: number; speed: number }> {
    const seg = r.car.seg;
    const self = r.car.object.position;
    const out: Array<{ left: number; halfWidth: number; along: number; speed: number }> = [];
    for (const u of users) {
      const dx = u.position.x - self.x;
      const dz = u.position.z - self.z;
      const along = dx * forward.x + dz * forward.z;
      const right = -(dx * forward.z - dz * forward.x);
      const isOncoming = u.forward !== null && u.forward.x * forward.x + u.forward.z * forward.z < -0.5;
      const isInReach = along > -u.half && along < reach && right > -1.5 && right < 4.5;
      if (!isOncoming || !isInReach) continue;
      const on = graph.nearestOn(seg, u.position);
      const left = r.car.dir === 1 ? on.lateral : -on.lateral;
      out.push({ left, halfWidth: u.halfWidth ?? WIDEST_HALF_WIDTH, along, speed: u.speed ?? 8 });
    }
    return out;
  }

  /** bicycle_walker when the rider takes on a new person on foot, or gets by them another way. */
  private noteWalker(r: Rider, walker: WalkerInWay, phase: WalkerPhase, gap: number | null): void {
    const isSame = r.walker?.key === walker.key && r.walker.phase === phase;
    if (isSame) return;
    r.walker = { key: walker.key, phase };
    log("bicycle_walker", {
      riderId: r.id,
      segId: r.car.seg.id,
      phase,
      aheadM: Math.round(walker.ahead * 10) / 10,
      gapM: gap === null ? null : Math.round(gap * 100) / 100,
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
  private parkedInWay(
    r: Rider,
    graph: RoadGraph,
    users: readonly RoadUser[],
    forward: Vector3,
  ): { key: object; ahead: number; extraLeft: number; gap: number; passable: boolean } | null {
    const car = r.car;
    const { sideM, beforeM, afterM, clearM } = ROADWAY_STEP_OUT.value;
    const self = car.object.position;
    const next = r.pilot.answerAfter(car.seg, car.dir) ?? null;
    let best: { key: object; ahead: number; extraLeft: number; gap: number; passable: boolean } | null = null;
    let oncoming: Array<{ left: number; halfWidth: number; along: number; speed: number }> | null = null;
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
        if (isInReach && (!best || ahead < best.ahead)) {
          oncoming ??= this.oncomingOn(r, graph, users, forward, CROSS_LOOK_M);
          // Across the centre only with the oncoming side clear the whole time it takes to get by: to
          // the parked car's front and afterM on, at its speed (no slower than 2 m/s), and 20 m more.
          const byM = ahead + PARKED_HALF_LENGTH + afterM;
          const byS = byM / Math.max(2, car.speed);
          // A car standing on the far side within that reach is in the way too (it stays there).
          const isClearToCross = oncoming.every((o) => o.along > byM + o.speed * byS + 20);
          const near = oncoming.filter((o) => o.along < ONCOMING_REACH_M);
          const out = this.outRoundParked(step.seg, line, aim, left, near, isClearToCross);
          best = { key: p.key, ahead, ...out };
        }
        break;
      }
    }
    return best;
  }

  /**
   * How far out round a parked car a rider goes (extraLeft from its line `line`, ≤ 0) for `aim`, the
   * line that leaves ROADWAY_STEP_OUT's clearM: within its own side no further than walkerFloor (the
   * centre line, 0.3 m off an oncoming body); across the centre only with the oncoming side clear for the
   * time it takes (isClearToCross; up to KERB_ROOM_KEEP's edgeM short of the far edge). `gap`: what
   * that line leaves between the bodies (m); `passable`: at least ROADWAY_WALKER's minGapM.
   * `parkedLeft`: the parked car's centre left of the centreline.
   * Why the limit (PR B3): on a street of 7 m or less the parked car stands 1.1 m in from the edge,
   * and the step out with no limit took a rider 0.73 m over the centre line of a 4.3 m street, face to
   * face with an oncoming saloon for 70 s, once body into body.
   */
  private outRoundParked(
    seg: Segment,
    line: number,
    aim: number,
    parkedLeft: number,
    oncoming: ReadonlyArray<{ left: number; halfWidth: number }>,
    isClearToCross: boolean,
  ): { extraLeft: number; gap: number; passable: boolean } {
    const own = walkerFloor(seg, oncoming);
    const isAcrossNeeded = line + aim < own - 1e-9;
    const isTwoWay = seg.oneway === 0;
    const mayCross = isAcrossNeeded && isTwoWay && isClearToCross;
    const across = -carriagewayWidth(seg) / 2 + KERB_ROOM_KEEP.value.edgeM + RIDER_HALF_WIDTH;
    const floor = mayCross ? across : own;
    const outLeft = Math.min(line, Math.max(floor, line + aim));
    const gap = parkedLeft - PARKED_HALF_WIDTH - outLeft - RIDER_HALF_WIDTH;
    return {
      extraLeft: Math.min(0, outLeft - line),
      gap,
      passable: gap >= ROADWAY_WALKER.value.minGapM - 1e-9,
    };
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
    const wasHeld = r.stepOut?.key === key && (r.stepOut.wasHeld || r.stepOut.phase === "held");
    r.stepOut = { key, phase, wasHeld };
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
    // At most one over the target on the road (noteSlot frees one place at most).
    const isRoom = () => this.counted() < this.target && this.riders.length <= this.target;
    for (let tries = 0; isRoom() && tries < SPAWN_TRIES; tries++) {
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
      if (this.isByPeople(graph, seg, dir, along, pos)) continue;
      this.put(seg, dir, s);
    }
  }

  /**
   * Whether someone on foot is beside a rider appearing at `pos` (within SPAWN_PEOPLE_KEEP_M) or in
   * its way where it could not stop at ease for them (isRiderComing, at the fastest a rider appears).
   * Why (PR B3): on a street under 5.5 m the people walk the riders' line, and the crowd keeps out of
   * a rider's way the same way (Pedestrians.fill).
   */
  private isByPeople(graph: RoadGraph, seg: Segment, dir: 1 | -1, along: number, pos: Vector3): boolean {
    const people = this.wiring.people?.() ?? [];
    if (people.length === 0) return false;
    const way = graph.sample(seg, along).dir.clone().setY(0).normalize();
    if (dir === -1) way.negate();
    const rider = { pos, speed: (SPORT_CRUISE_KMH.value[1] / 3.6) * SPAWN_SPEED_SHARE, forward: way };
    return people.some((w) => {
      const isBeside = Math.hypot(w.position.x - pos.x, w.position.z - pos.z) < SPAWN_PEOPLE_KEEP_M;
      return isBeside || isRiderComing(w.position, rider);
    });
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
      speed: (kmh / 3.6) * SPAWN_SPEED_SHARE,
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
      trailedS: 0,
      slotFreed: false,
      walker: null,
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

/**
 * Gap (m) between a rider's body (BICYCLE_BOX: `half` long each way of its centre `pos` along `dir`,
 * RIDER_HALF_WIDTH wide) and a person's (WALKER_BODY_M round `q`) on the ground; negative: overlapping.
 */
function boxToBody(pos: Vector3, dir: Vector3, half: number, q: { x: number; z: number }): number {
  const dx = q.x - pos.x;
  const dz = q.z - pos.z;
  const along = Math.abs(dx * dir.x + dz * dir.z) - half;
  const across = Math.abs(dx * dir.z - dz * dir.x) - RIDER_HALF_WIDTH;
  const isInside = along < 0 && across < 0;
  const off = isInside ? Math.max(along, across) : Math.hypot(Math.max(0, along), Math.max(0, across));
  return off - WALKER_BODY_M;
}

/**
 * The people on foot as the riders look out for them (BicyclesWiring.people, PR B3): each person,
 * their stroller's centre and their bike's two ends (a stroller goes 0.8 m ahead of them, a bike
 * reaches most of a metre either way), with their heading, and their walking speed or 0 while they
 * stand (talking, filming, down, standing for a rider or a red walk light, or not moving for
 * WALKER_STILL_S unless waiting to cross).
 */
export function walkersOf(people: readonly Pedestrian[]): Walker[] {
  const out: Walker[] = [];
  for (const p of people) {
    // Standing by how they move, not by their state and pace: someone held at a kerb by their own
    // walk (its line runs onto a carriageway off a crossing leg) stays in walk at a walk's pace
    // facing the road, read as walking across toward the rider's line, and the rider stood short of
    // them as long as they stood (63 s and for good at 高円寺南 seg 1556, round 8). Waiting at a kerb
    // for a red walk light is standing at once. Why not Pedestrian.blocked for the kerb: it goes
    // back to 0 each time their walk is picked again (1.5 s). Why not anyone waiting: one waiting at a
    // crossing for the rider to go by is about to cross (第38条第1項「横断しようとする歩行者」); the
    // rider stops and they go.
    const isDown = p.state !== "walk" && p.state !== "dodge";
    const isHeld = p.isWaitingForLight === true || (p.riderWaitS ?? 0) > 0;
    const isStill = (p.stillS ?? 0) >= WALKER_STILL_S;
    const isAboutToCross = p.isWaitingToCross === true;
    const isStanding = isDown || isHeld || (isStill && !isAboutToCross);
    const speed = isStanding ? 0 : p.speed;
    const heading = p.heading;
    out.push({ position: p.object.position, heading, speed });
    if (p.stroller) out.push({ position: p.stroller.centre, heading, speed });
    if (p.bike) for (const end of p.bike.ends) out.push({ position: end, heading, speed });
  }
  return out;
}

/** The riders' bodies as the people on foot keep clear of them (Pedestrians.roadwayRiders, PR B3). */
export function riderBoxesOf(riders: readonly RiderView[]): RiderBox[] {
  return riders.map((r) => ({
    x: r.x,
    z: r.z,
    yaw: r.yaw,
    half: BICYCLE_BOX.length / 2,
    halfWidth: RIDER_HALF_WIDTH,
    speed: r.speed,
  }));
}

/** A distance along a road's coordinates as a distance along its travel. */
function travelS(seg: Segment, dir: 1 | -1, coordS: number): number {
  return dir === 1 ? coordS : seg.length - coordS;
}
