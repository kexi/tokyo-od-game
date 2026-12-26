import RAPIER from "@dimforge/rapier3d-compat";
import { type Object3D, Quaternion, Vector3, type Group, type Scene } from "../gpu";
import { QUALITY } from "../device";
import { createLowCar } from "../game/carModel";
import { CAR_DIRT } from "../game/carPaint";
import { FrameWork } from "../game/frameWork";
import {
  createVehicle,
  hasVehicleModel,
  VEHICLE_LOOKS,
  type VehicleInstance,
  type VehicleKind,
} from "../game/vehicleModels";
import { MassiveBody, massContactsFor } from "../physics/massContacts";
import vehicleRules from "../physics/vehicleRules.json";
import { retireObject } from "../render/retire";
import { laden, VEHICLE_SPECS, yawInertia, type MassClass } from "../physics/masses";
import { log } from "../log";
import { leftOf, speedLimit, type RoadGraph, type Segment } from "./roads";
import type { Approach, TrafficControl } from "./trafficControl";
import { isRoomBeyondBlocked } from "./levelCrossingPlace";
import type { Assumption } from "../expressway/assumptions";
import { movementOf } from "../signals/movement";
import { driverAction, type Movement } from "../signals/plan";
import { classOf, isDrivable } from "./roadClass";
import {
  guestEntry,
  headingIn,
  runEntries,
  SINGLE_FILE_CHAIN_M,
  singleFileRuns,
  stepSingleFile,
  waitLine,
  type RunClaim,
  type RunEntry,
  type SingleFileBook,
  type SingleFileGuest,
  type SingleFileRun,
  type SingleFileUser,
} from "./singleFile";
import {
  distanceToBody,
  noteTrail,
  trailAt,
  trailLength,
  TRAIL_STEP_M,
  type Body,
  type TrailPoint,
} from "./trafficBackOff";
import { carriagewayWidth, laneCentreOffset } from "./laneChange";
import {
  ENOUGH_GAP,
  LATCH_PAST_M,
  LEFT_TURN_NO_PASS_M,
  SLOW_LEAST_GAP,
  kerbPass,
  sideGap,
  slowPassKmh,
  type Held,
  type KerbPass,
} from "../game/kerbPass";
import {
  CROSSWALK_JUST_BEFORE,
  OUT_TOLERANCE,
  RIDER_LOOK_M,
  RIDER_LOOK_S,
  RIDER_STANDING,
  freshKerbMemory,
  isOncomingClear,
  kerbRoom,
  ONCOMING_LOOK,
  stepKerb,
  TRAFFIC_GAP_MARGIN,
  withOvertakeMargin,
  type KerbMemory,
  type KerbStep,
  type Oncoming,
  type RiderSight,
} from "./trafficKerb";
import { branchLink, intoTrunkLane, reachesStreets, runOf, type LaneLink } from "./laneLinks";
import { ROADWAY_ENTRY_YIELD, ROADWAY_REAR_CHECK_M } from "./streetLifeAssumptions";
import { CAR_HALF } from "../physics/carBody";
import { mainCarsAt, mergeSpeedCap, taperOf } from "../game/merging";
import { placeOnRoute } from "../game/autoTraffic";
import { alongTurn, pointOnTurn, TURN_MIN, turnPath, type TurnPath, type TurnRoad } from "./trafficTurn";
import {
  isHeavyKind,
  kindRoll,
  LEGACY_MIX,
  jstHourOfMs,
  pickKind,
  targetCars,
  volumeAtHour,
  WIDE_ROAD_M,
  wideMixAt,
  type WideMix,
} from "./trafficVolume";

/** Route distance from a merge or diverge node over which a ramp's lane is tapered into the main line's. */
const TAPER_REACH = 250;
/** A lane change needs this much clear behind and ahead in the new lane (m). */
const LANE_CLEAR_BEHIND = 35;
const LANE_CLEAR_AHEAD = 8;
/** One spawn try in this many is on the expressway's decks (when the graph has them). */
const XW_SPAWN_EVERY = 4;
/** Before a diverge, the lane it leaves from is taken this far ahead (m, drivePath XW_PREPARE). */
const DIVERGE_PREPARE = 300;

/**
 * Backing out along its trail: where it is on it (index, falling) and where it stops, seconds since it
 * last got BACK_OFF_STEP places on (`mark`: where it had got to then), and the runs it leaves to the one it met, each with the way it was going in it.
 * `leave`: the runs it has to be out of (planBackOff), to plan again; null: it makes room for another.
 * `met`: the traffic car it met; null: a vehicle outside the traffic.
 */
type BackOff = {
  at: number;
  to: number;
  mark: number;
  heldS: number;
  runs: RunClaim[];
  leave: ReadonlySet<SingleFileRun> | null;
  met: AiCar | null;
};

type AiCar = {
  /**
   * Its number in the order the cars appeared, never changed: what the logs tell cars apart by.
   * Why not `serial`: that is the car's random state, rewritten each time it picks a road.
   */
  id: number;
  object: Group;
  seg: Segment;
  dir: 1 | -1; // along / against the segment's coordinate order
  s: number; // distance travelled along the segment in travel direction
  speed: number; // m/s
  taxi: boolean;
  /** A bus, truck or motorbike model (null: an ordinary car, origin at chassis height). */
  vehicle: VehicleInstance | null;
  /** Half the length, for the gap kept to the car ahead and the collider. */
  half: number;
  body: RAPIER.RigidBody | null;
  ground: number;
  groundCheck: number;
  serial: number;
  served: number; // id of the stop-sign approach already stopped at
  waited: number; // seconds standing at the current stop line
  /** Where it drives as a vehicle with wheels: rear axle, heading, front-wheel angle, bike lean. */
  rear: Vector3;
  yaw: number;
  steer: number;
  lean: number;
  wheelbase: number;
  /** Front wheel nodes that turn with the steering (the low car has none). */
  front: Object3D[];
  /** The roads after this one, chosen ahead so a turn can be driven before the junction. */
  route: Array<{ seg: Segment; dir: 1 | -1 }>;
  /** Seconds standing at a dead end (no way on): it leaves once out of view. */
  deadEnd: number;
  /** Seconds standing face to face with a standing car coming the other way (look()'s `facing`). */
  facing: number;
  /** Given up on a face-to-face standoff (FACING_GIVE_UP_S): it leaves once out of view. */
  stuck: boolean;
  /**
   * The standing car (no rider) that its last look stopped it for, whichever way that one heads
   * (look()'s `holder`); null: none. Two cars each holding the other stand in a knot (noteFacing).
   */
  heldBy: AiCar | null;
  /**
   * The single-file runs ahead it has claimed, and which end of each it heads for (singleFileWait,
   * #194): no car enters one of them the other way until it is through. Empty: none.
   */
  claims: RunClaim[];
  /** Every run on the way it has chosen, claimed or not (SingleFileUser). */
  wants: RunClaim[];
  /**
   * The runs it stands waiting at a mouth to enter (the first and those joined on to it), the way it
   * would go, and since when (the traffic's clock): no car claims them the other way meanwhile unless
   * it came to wait earlier (singleFileWait, isOpposed). Null: not waiting at a mouth.
   */
  mouthWait: { runs: RunClaim[]; since: number } | null;
  /** The way it came, a place a metre (trafficBackOff.ts): what it backs out along. Pilots keep none. */
  trail: TrailPoint[];
  /** Backing out of a single-file street for one it met there (stepBackOff); null: not. */
  backing: BackOff | null;
  /** It does not back out again (one given up on), nor wait inside a run, before this (the traffic's clock). */
  noBackUntil: number;
  goesOnUntil: number;
  /** Seconds it has stood head on with another in a single-file street (stepHeadOn). */
  headOnS: number;
  /** Having backed out: it stands until nobody is in these runs coming its way, at most until `until`. */
  gaveWay: { runs: RunClaim[]; until: number; met: AiCar | null } | null;
  /** Its class, mass with driver, people and load, and motion for the collisions (massContacts). */
  massClass: MassClass;
  mass: MassiveBody;
  /** Everyday acceleration and braking (m/s²): a bus pulls away slower than a taxi. */
  accel: number;
  decel: number;
  /** Seconds it still stands after being shoved (the driver collects themselves), then drives on. */
  hold: number;
  /** Its lane on the expressway (0 = leftmost): the left one, or the one a diverge leaves from. */
  xwLane: number;
  /** What its look (look()) found at the last drive frame (m; null: nothing). For the logs. */
  lookGap: number | null;
  /**
   * Where its look began to take in the player's car without a break, and its speed then (m, km/h);
   * forgotten at the first drive frame whose look misses it. For the logs.
   */
  firstSeen: { m: number; kmh: number } | null;
  /** A put-back held off near the player's car (logged once until put back or within 8 m again). */
  putBackHeld: boolean;
  /** Put where it was asked (placeCar, a QA hook): never taken off to meet the hour's target. */
  placed: boolean;
  /** When it was last put back on its lane, and when it was last sliding from a shove (s). */
  putBackAt: number | null;
  shovedAt: number | null;
  /** The blow (MassiveBody.impactStep) it has stood still for since (hold); −1: none. */
  blowStoodOut: number;
  /** What drives it in place of the traffic's own rules (adopt()); null: an ordinary traffic car. */
  pilot: CarPilot | null;
  /** False once it is off the road (released, or lost when the graph was swapped). */
  alive: boolean;
  /** A rider at the left edge (AdoptSpec.kerbRider; null: none): the cars behind weigh it by kerbPass. */
  kerbRider: KerbRider | null;
  /** Passing riders at the left edge (trafficKerb.ts): its shift right of its lane and what it holds. */
  kerb: KerbMemory;
  /** A rider's: seconds a car has stayed behind it without passing (0 a second after none does). */
  followedS: number;
  /** A rider's: when a car last stayed behind it (s of the traffic's time). */
  followedAt: number;
  /** What its traffic_kerb_pass and traffic_kerb_follow last said (null: nothing yet). */
  kerbLog: { pass: string | null; follow: { riderId: number; since: number; nextAt: number } | null };
  /**
   * The turn at the end of this road into the road chosen next (planTurn), and the one it has just
   * made into this road, while it is still on its way out of it (absent or null: none).
   * Why optional: every place a car is made would otherwise have to say "none" for them.
   */
  turn?: CarTurn | null;
  turned?: CarTurn | null;
  /**
   * A piloted car's: how far its body was still right of where its pilot's shift puts it (m, ≥ 0;
   * 0 for a car without a pilot), measured each frame before it drives. A bus pulled in over a short
   * way lags its shift by metres. Why not optional as `turn`: set after the car is made on the
   * piloted cars only, it gave the cars two shapes, and the frame's loop over them ran about 23 %
   * slower (tests/bicycles.test.ts's grid of streets, PR review of 2026-12-05).
   */
  shiftLag: number;
};

/**
 * A turn between two roads, for one car (trafficTurn.ts); `path` null: no arc there (too slight, no
 * room); `onLine`: the path is laid along its pilot's lines (CarPilot.turnLine), not the lanes.
 */
type CarTurn = {
  from: Segment;
  fromDir: 1 | -1;
  to: Segment;
  toDir: 1 | -1;
  path: TurnPath | null;
  onLine: boolean;
};

/**
 * A car on or coming up to a turn's path (turnFrame): how far along the path it is (m; − short of its
 * start), its route distance to the junction's node (m; − past it), and CarTurn's `onLine`.
 */
type TurnFrame = { path: TurnPath; at: number; toNode: number; onLine: boolean };

/** Whether two claims are for one run, the other way round. */
const isOtherWay = (k: RunClaim, e: RunClaim): boolean => k.run === e.run && k.heading !== e.heading;

/** A traffic car's body where it stands. */
const bodyOf = (c: AiCar): Body => ({
  x: c.object.position.x,
  z: c.object.position.z,
  yaw: c.yaw,
  half: c.half,
});

/** A rider at the left edge (AdoptSpec.kerbRider). */
export type KerbRider = {
  /** Half its width (m): kerbPass.ts RIDER_HALF_WIDTH for a 普通自転車. */
  halfWidth: number;
  /** It has stopped at the edge to let the car behind by (第27条第2項, design §3.3); absent: never. */
  isYielding?: () => boolean;
};

/** The fields a car starts with for the riders at the left edge (none of its own unless `rider`). */
const kerbFields = (rider: KerbRider | null) => ({
  kerbRider: rider,
  kerb: freshKerbMemory(),
  followedS: 0,
  followedAt: Number.NEGATIVE_INFINITY,
  kerbLog: { pass: null, follow: null },
});

/**
 * Whether a car still holds a decision on `rider`: beside it (kerb.latch), out or moving out to go by
 * it (kerb.last), or dropping back from it (kerb.dropping).
 */
const isHeldBy = (m: KerbMemory, rider: object): boolean =>
  m.latch?.rider === rider || m.last?.rider === rider || m.dropping === rider;

/**
 * What a car not yet beside a bus whose flag has come down weighs it at: stay behind it (dropping back
 * with its shift kept when it can no longer stop at ease, trafficKerb.ts). Why "noRoom": kerbPass's
 * reasons are the logs' too and none says "pulling out"; the bus is about to take the room the car
 * would go by in.
 */
const STAY_BEHIND: KerbPass = { action: "follow", reason: "noRoom" };

/**
 * The farthest right of its line (m) a car moves out to go by a bus standing at its stop
 * (CarPilot.standingRider); a pass that needs more is a follow. The looks take in a car within 2.2 m
 * of their line, and kerbPass does not ask for room to move back in past the rider: a car out
 * 2.4–3.1 m that came up to a queue's tail past the stop stood there unseen, and the bus pulling out
 * and the cars behind drove into it (two-way 7.5 m across the centre, and a bus standing in its lane
 * short of its pole; up to 1.67 m into each other, PR review of 2026-12-05). 2: 0.2 m inside the
 * band, the value the probes were run with.
 * Why not only keep the cars from crossing the centre for a bus: the bus standing in its lane on a
 * one-way street of two or three lanes was gone by 2.5–3.4 m out within the street, and the cars
 * still overlapped there.
 * Why not for the riders adopted with kerbRider (the bicycles): their passes need less and stay in
 * the band (no overlap measured there, though kerbPass looks no farther for them either); T1's rules.
 */
const STANDING_PASS_MAX_SHIFT_M = 2;

/**
 * The gap between the bodies (m) a car stands behind what stands on its way out past a bus at its
 * stop (isWayOutBlocked): the look's standstill (4.75 m + its own half, centre to centre) behind a
 * sedan (2.25 m half).
 */
const WAY_OUT_STANDSTILL_M = 4.75 - 2.25;

/**
 * How far on past where it would stand behind it (m) a car going by a bus at its stop minds what
 * stands right of its line (isWayOutBlocked): its body comes back to its line only as it goes on
 * (kerb.shift at SHIFT_RATE, pure pursuit after it). Alone, its centre was 21–51 m past the bus's
 * before its body was back within 0.1 m (sedan 0.22–2.05 m out, lorry 0.56–1.44 m; 51 m: a sedan
 * 2.05 m out at 11 m/s on two-way 10.25 m; the probe of 2026-12-06), and what it would stand behind
 * from there is up to 16–19 m past the bus's centre already.
 */
const WAY_BACK_M = 35;

/**
 * How long (s) a car at rest beside a bus at its stop holds it from pulling out (follow's isCarBeside):
 * as long as the bus's pilot lets the player's car at rest hold it (busStop.ts YIELD_STANDING_S,
 * 第31条の2: one left there is no queue). Why: held for good, a car standing beside the bus behind the
 * player's car standing on for good kept the bus at its stop for good (4 of 18 runs of 300 s, two-way
 * 10.25 m with はみ出し禁止; none before the hold); let go, the bus pulled out past it 0.34 m off.
 * Why not import YIELD_STANDING_S: the world does not import the transit layer (transit imports it).
 */
const BESIDE_AT_REST_S = 90;

/** A road and the way along it, as a car's route holds them. */
export type PilotStep = { seg: Segment; dir: 1 | -1 };

/**
 * A traffic car driven by an owner outside the traffic (a timetabled bus): what adopt() returns, read
 * only. The traffic keeps driving it (signals, stop signs, the look ahead, the body and the
 * collisions); only the choices its pilot makes are the owner's.
 */
export type AdoptedCar = {
  readonly id: number;
  readonly object: Group;
  readonly vehicle: VehicleInstance | null;
  /** Half its length (m). */
  readonly half: number;
  readonly seg: Segment;
  readonly dir: 1 | -1;
  /** Metres along `seg` in its travel direction. */
  readonly s: number;
  /** m/s. */
  readonly speed: number;
  /** False once the traffic no longer drives it (released, or lost when the graph was swapped). */
  readonly alive: boolean;
  /** The front wheels' angle (rad, left +) and the heading (rad): a bicycle's owner turns its bars. */
  readonly steer: number;
  readonly yaw: number;
  /**
   * A rider at the left edge's (AdoptSpec.kerbRider): seconds a car has stayed behind it without
   * passing, 0 a second after none does (its owner lets it yield after a while, design §3.3).
   */
  readonly followedS: number;
};

/**
 * What an adopted car is driven by in place of the traffic's random choices and cruise tier.
 * Why a hook and not a vehicle of its own beside the traffic: signals, stop signs, the look ahead,
 * the kinematic body, the mass collisions, the put-backs and every reader of the traffic's cars (the
 * hum, the replay, the self-driving cars' look, the accident line) come with it without wiring.
 */
export type CarPilot = {
  /**
   * The road after `last` (it ends at `endNode`), from `options` (the exits the traffic would draw
   * from) or any road leaving `endNode`; null: none (it stands at the end as at a dead end). Asked
   * ahead of the car, as far as it looks. A road not leaving `endNode` counts as null.
   * The traffic does not remember a null: a car standing at a dead end asks again each time it looks
   * on (about 4 times a frame). A pilot whose answer is costly to work out remembers it itself (by
   * `last`), until its own route or the graph changes. Why not remembered here: a null is often only
   * "not loaded yet", and the next graph may have the road.
   */
  next(graph: RoadGraph, last: PilotStep, endNode: number, options: Segment[]): PilotStep | null;
  /** Its cruising speed (m/s) on a road whose limit is `limitMps`. */
  cruise(limitMps: number): number;
  /**
   * Route distance from the car's centre to the point its front must stop at (Infinity: none).
   * Called once each frame it drives itself (not while shoved).
   */
  haltAhead(car: AdoptedCar, dt: number): number;
  /** How far left of its lane's centre it drives `ahead` m on along its route (m; 0: in the lane). */
  shiftAt(car: AdoptedCar, ahead: number): number;
  /**
   * A rider at the left edge for now only (a bus standing at its stop): the cars behind weigh it by
   * kerbPass as they weigh AdoptSpec.kerbRider's; null or absent: not now. Asked each frame.
   * Why not AdoptSpec.kerbRider: that is for good, and a moving bus taken for a rider at the edge
   * would be passed by the cars behind as it pulls out of its stop (第31条の2).
   */
  standingRider?(car: AdoptedCar): KerbRider | null;
  /**
   * While true (absent: never), a two-wheeler standing (under WALK_ACROSS_BELOW) walks its body
   * across to its line at WALK_ACROSS_MPS, feet down, its heading kept. Set by the owner each frame.
   * Why (PR B3): a car steers only moving on (pure pursuit), so a rider that had stopped short of
   * someone standing on its line with its line out and its body not yet could neither move across
   * nor on, and stood as long as they did (100 s and more). Why not a sharper lock at a walk: it
   * still needs room ahead, and a rider that stopped as someone stepped on 4 m ahead had 0.2 m.
   */
  walksAcross?: boolean;
  /**
   * A rider at the left edge's (absent: the traffic's own turns): the line it keeps on `seg` (m left
   * of the centreline), along which its left turns' paths are laid (planTurn), and how far left of
   * that line it drives now (m; − right of it), which is all its shift on such a path.
   * Why (PR B3): with no path, its line ran to the node and jumped there to the next road's line, so a
   * rider turning out of a side street rode on past where its new line was and swung up to 3.1 m right
   * of it into the traffic's lane (Node, a 4.3 m street onto 9–25 m roads); the cars behind then took
   * it for a car on their lane or not at all, and went by it into its body (the round-5 review).
   */
  turnLine?(seg: Segment): number;
  lineExtra?(car: AdoptedCar): number;
};

/**
 * How far apart (m) the bodies of a roadway rider and a car coming the other way must pass for the
 * look to let the other be (PR B3): the gap a rider going out round someone on foot keeps off an
 * oncoming body (ROADWAY_WALKER's oncomingGapM, 0.3 m) less a margin for the two lines' sway.
 */
const ONCOMING_RIDER_KEEP = 0.2;
/** Half the player's car's width (m; carBody.ts CAR_HALF.x), and the robotaxi's (the same body). */
const PLAYER_HALF_WIDTH = 0.92;
/** The player's car near a traffic car is taken in by its body as well (playerAcross): half its length, */
const PLAYER_HALF_LENGTH = 2.15;
/**
 * looked for over this much of the car's own way (m), with this much room beside it (m). Why not
 * 0.3 m: a bus stood at its stop for good behind the player's car it cleared by 0.23 m.
 */
const PLAYER_ACROSS_M = 14;
const PLAYER_ACROSS_KEEP = 0.2;
/** and this much where its way turns (m): round a corner its body cuts inside its middle's way. */
const PLAYER_ACROSS_TURN_KEEP = 0.5;

/**
 * A car turning right yields to what comes the other way into the junction (第37条, rightTurnWait):
 * the metres past its arc's start the turn takes to clear, the margin (s), how far up the other road
 * it looks (m), and whether cars are yielded to as well as riders.
 */
export const RIGHT_TURN_YIELD: Assumption<{
  clearM: number;
  marginS: number;
  reachM: number;
  cars: boolean;
}> = {
  value: { clearM: 12, marginS: 1.5, reachM: 60, cars: true },
  verified: false,
  reason:
    "仮定（PR B3）。第37条は「進行妨害をしてはならない」とだけ書く。右折の弧の始まりから 12 m で抜けきるとみなし、その時間に 1.5 s を足した間に交差点へ着く対向の直進・左折車（60 m まで）を待つ",
};

/**
 * A car whose turn takes its body over the centre line of the road it turns into waits short of its
 * arc for a rider coming along that road toward the junction (turnInWait): the margin (s) and how far
 * up the road it looks (m).
 */
export const TURN_IN_YIELD: Assumption<{ marginS: number; reachM: number }> = {
  value: { marginS: 1.5, reachM: 60 },
  verified: false,
  reason:
    "仮定（PR B3）。曲がった先の道の中央線を車体が越える曲がり方（幅 4.3 m の道へ入るセダンなど）では、その道を交差点へ向かってくる自転車の側を塞ぐので、曲がり終えて自分の車線に戻るまでの時間に 1.5 s を足した間に、その区間へ着く自転車（60 m まで）を弧の手前で待つ（第70条の安全運転の義務からの推定。条文に定めは無い）",
};

/**
 * Where a look measures from (TrafficAI.look): the band from `origin` along `dir` (null: none), and the
 * line on ahead with where the car itself is on it (null: none).
 */
type LookWay = {
  band: { origin: Vector3; dir: Vector3 } | null;
  line: { points: Vector3[]; cum: number[]; selfAt: number } | null;
};

/** A car to put on the road under a pilot (adopt()). */
export type AdoptSpec = {
  kind: VehicleKind;
  seg: Segment;
  dir: 1 | -1;
  /** Metres along `seg` in its travel direction. */
  s: number;
  /** m/s. */
  speed: number;
  pilot: CarPilot;
  /**
   * The seed of its load (masses.ts laden): the owner's, not the spawn's draw. Not its colour: an
   * adopted car is always a model (adopt() puts none without one), and a model keeps its own paint,
   * as a spawned bus or truck does.
   */
  loadSeed: number;
  /**
   * The body its owner built (a bicycle with its rider: bicycleModel.ts); absent: createVehicle(kind),
   * and none is put while the kind's model is not loaded. Given, hasVehicleModel is not asked.
   */
  vehicle?: VehicleInstance;
  /** A narrow vehicle at the left edge (a bicycle): the cars behind pass it by kerbPass (design §3.3). */
  kerbRider?: KerbRider;
  /** Everyday acceleration and braking (m/s²); absent: from its class (massOf). */
  accel?: number;
  decel?: number;
  /** Its wheelbase (m); absent: 1.45 m for a motorbike, else 0.58 of its length (2.4 m at least). */
  wheelbase?: number;
};

/** What traffic_contact says of a traffic car the player's car touched (TrafficAI.contactInfo). */
export type TrafficContactInfo = {
  carId: number;
  segId: number;
  sM: number;
  carKmh: number;
  lookGapM: number | null;
  firstSeenM: number | null;
  firstSeenKmh: number | null;
  sincePutBackS: number | null;
};

/**
 * The speed a traffic car wants behind what its look found `gap` m ahead (an obstacle or a stop
 * line; Infinity: nothing): 0 inside `standstill`, (gap − standstill) × 0.8 within 18 m of it, else
 * `cruise` (as before); and never more than it can stop from at `a` m/s² before standstill.
 * Why the cap: the 18 m rule alone let the fast cruise tiers and every bus and truck reach a car
 * standing on a straight 60 km/h road (D3 T-e1: 23 of 30 tiers). It only ever lowers the speed.
 * Why not the autopilot's followSpeed (0.75 s reaction, 4 m/s²): the gap at 60 km/h would go from
 * about 28 m to 54 m, and the traffic's density everywhere with it.
 */
export function followTarget(gap: number, standstill: number, cruise: number, a: number): number {
  if (gap < standstill) return 0;
  const rule = gap < standstill + 18 ? Math.min(cruise, (gap - standstill) * 0.8) : cruise;
  const isSeen = Number.isFinite(gap);
  if (!isSeen) return rule;
  return Math.min(rule, Math.sqrt(2 * a * (gap - standstill)));
}

/**
 * The spawn's random state after `serial` (a 32-bit LCG with Numerical Recipes' constants): each try
 * of spawn() takes the next, and its bits pick the road, the place, the kind (kindRoll) and the colour.
 */
export function nextSpawnSerial(serial: number): number {
  return (serial * 1664525 + 1013904223) >>> 0;
}

const COLORS = [0xf2f2f2, 0x111111, 0x8c939b, 0xb02a2a, 0x2a4fb0, 0xd7d2c5, 0x5b6b3a, 0x3a3f4a];
/**
 * The cap on the cars (the graphics setting's 10 / 22 / 34). The cars kept on the road are this times
 * the hour's share of the busiest hour's traffic (trafficVolume.ts targetCars), never more.
 */
const MAX_CARS = QUALITY.maxAiCars;
/**
 * While there are more cars than the hour's target, one car a frame is taken off: the farthest from
 * the focus of those out of the camera's view and farther than this (m) (trimToTarget()).
 * Why not wait for them to leave by themselves (out of view beyond DESPAWN_RADIUS): with the player
 * standing or circling a block, cars stay within 450 m for minutes, while the game clock runs an
 * hour a real minute (GAME_TIME_SCALE 60): the target falls from the whole cap at 17:00 to 0.37 of it
 * at 23:00 in six real minutes. Why 200 m and not NEAR_PLAYER_M (where cars may appear): a car that vanishes is more
 * likely to be missed than one that appears, so it goes only from well beyond the street in sight.
 */
const TRIM_MIN_M = 200;
const SPAWN_RADIUS = 350;
/**
 * No car appears nearer than this to the focus update() is given (spawn(): the player's car, the
 * taxi or the walker, main.ts focusPos), nor is put back on its lane nearer than this to the
 * player's car (drive(): the `player` update() is given) (m).
 */
const NEAR_PLAYER_M = 60;
/**
 * No car of the traffic's own appears nearer than this to a roadway rider (m, spawn(); PR B3): the
 * same 10 m a rider keeps from the cars where it appears (bicycles.ts SPAWN_CLEAR_M).
 */
const SPAWN_RIDER_CLEAR_M = 10;
const DESPAWN_RADIUS = 450;
// Beyond this, cars may come and go even in view (fog and buildings hide it).
const FAR = 600;
const BODY_RADIUS = 120;
const GRAVITY = 9.81;
// Steering locks: about 35° for cars, buses and trucks, 25° for a bike at street speeds.
const MAX_STEER = 0.6;
const MAX_STEER_BIKE = 0.45;
const MAX_LEAN = 0.6; // rad, a bike leaned well over in a tight turn
/**
 * A rider walking its bike across to its line (CarPilot.walksAcross): below this it counts as
 * standing (m/s), and how fast it walks the bike sideways (m/s; a slow step, 0.85 m in about 2 s).
 */
const WALK_ACROSS_BELOW = 0.3;
const WALK_ACROSS_MPS = 0.4;
/**
 * Seconds two cars stand face to face on a street too narrow to pass before the younger one gives up
 * and leaves once out of view (#186: no car backs up or makes way, and on 2.5–4.3 m two-way streets
 * the pair stood until the run ended).
 */
const FACING_GIVE_UP_S = 20;

/**
 * Seconds two vehicles stand head on in a single-file street before one backs out (stepHeadOn). Why not
 * at once: one of them may only be waiting for someone to step aside, or be about to back itself.
 */
const HEAD_ON_S = 4;
/** How near before its front (m, to the other's centre) a car standing the other way in the run is met. */
const HEAD_ON_M = 9;
/** …and one across its way at the junction ahead. */
const ACROSS_M = 6;
/** …and one so near on much the same heading (m) that it is beside it: a queue keeps 7 m. */
const BESIDE_M = 2.4;
/** The least it goes back (m) from one it met at a junction, in no street the other means to take. */
const BACK_OFF_LEAST_M = 5;
/** Having backed out for one across its way, it stands while that one is this near (m), at most so long (s). */
const LET_ACROSS_M = 11;
const LET_ACROSS_S = 15;
/** A car in a run turns off from the next one being taken only this far (m) or more from its mouth. */
const TURN_OFF_M = 8;
/** Backing out: how fast (m/s, a walking pace) and how soon it is at it (m/s²). */
const BACK_OFF_MPS = 1.4;
const BACK_OFF_ACCEL = 0.8;
/** Pushed no faster than this (m/s; its own speed and a little more), it goes on backing. */
const BACK_OFF_BRUSH_MPS = 2;
/** Two bodies at rest against each other push each other no faster than this (m/s). */
const PRESSED_MPS = 0.3;
/** Not half a place (m) on for this long (s), a car backing out gives it up and stands again. */
const BACK_OFF_HELD_S = 12;
const BACK_OFF_STEP = 0.5;
/** Held, it asks those behind it for room every so long (s, askForRoom). */
const BACK_OFF_ASK_S = 2;
/** …and does not try again for this long (s): #186's give-up may take it off meanwhile (out of view). */
const BACK_OFF_REST_S = 45;
/**
 * In a run already, it waits at its end for the next one at most this long (s), then goes on for this
 * long: cars each waiting for the next one's street round a junction would stand for good.
 */
const INSIDE_WAIT_S = 20;
const INSIDE_GO_ON_S = 15;
/** No way back found: looked for again after this long (s). */
const BACK_OFF_RETRY_S = 2;
/** Room kept behind a car backing out (m): to the sides of other bodies, and to people on foot. */
const BACK_OFF_CLEAR_M = 2;
const BACK_OFF_PERSON_M = 1.9;
/** One outside the traffic is going by a car backing out: this near its ends, this far off its middle (m). */
const BACK_OFF_BESIDE_M = 1.8;
const GUEST_BESIDE_FROM_M = 1.2;
const GUEST_BESIDE_TO_M = 3.5;
/** How many cars standing behind one another make room for the one backing out. */
const BACK_OFF_QUEUE = 4;
/** Having backed out it waits at most this long (s) for the street to clear. */
const GAVE_WAY_S = 90;
const FRONT_WHEEL = /^Wheel(F[LR]?|Front)$/;
// The look targets a 7 m standstill gap to the next car's centre; a stop line is a "car" this far
// beyond the line so the front bumper (2.15 m ahead of the centre) halts just short of it.
const STOP_LINE_GAP = 4.5;
/** Speed (m/s) a car with no way on keeps on to the end of its road (junctionSpeed). */
const DEAD_END_CREEP = 1;
/** A rider looks for the wider road's traffic (TrafficAI.entryWait) from this far short of its road's end (m). */
const ENTRY_LOOK_M = 40;
/**
 * The most roads routeAhead lays on past the car's own. Why not lanePath's 8: a rider looks 43 m on for
 * people on foot, and eight pieces of 1.2–2.5 m (高円寺南 has 153 under 5 m on the riders' streets)
 * reach 10–20 m of it; 64 reach 43 m unless they average under 0.7 m, and a ring of pieces of next to
 * no length still ends.
 */
const ROUTE_AHEAD_ROADS = 64;
/** A car does not start over a 踏切 this few seconds (or less) before its alarm starts. */
const RAIL_START_MARGIN_S = 4;
const COMFORT_DECEL = 5; // m/s², for deciding whether a yellow/red can still be stopped for

/**
 * Taxis and private cars driving on the left (道路交通法 第17条) along the road graph, keeping
 * gaps to the car ahead and to the player. Kinematic bodies near the player make them solid.
 */
type ParkedCar = { key: string; object: Group; body: RAPIER.RigidBody; mass: MassiveBody };

// A shoved car: its driver stands on the brake, the tyres skid (about 0.7 g). A parked one holds
// only by the parking brake or P on one axle (half that). Assumed, as the brakes in masses.ts.
const impact = vehicleRules.impact;
const SKID = impact.slideG * vehicleRules.gravity;
const PARKED_GRIP = impact.parkedG * vehicleRules.gravity;
/** Seconds a shoved car stands before driving on: 2 s, and 2 s more per m/s of the blow, at most 20. */
const holdAfter = (dv: number) =>
  Math.min(impact.maxHoldSeconds, impact.holdSeconds + impact.holdPerMps * dv);
const UP = new Vector3(0, 1, 0);

const PARKED_MAX = 16;

/** A signal's stop line (not a 一時停止). */
const isSignal = (ap: Approach): boolean => ap.kind === "signal";

/** A turn's path is worked out this far before its junction (cornerSpeed looks no farther). */
const TURN_LOOK = 60;
/**
 * Braking for a turn's arc (m/s²), gentler than cornerSpeed's 2.5 for the junction itself: the arc
 * starts metres before the node, and a bus slowing in its last 18 m entered at 6 m/s (the review).
 */
const TURN_BRAKE = 2;
/** Through a turn's arc: 15 km/h (第34条: 徐行, as the autopilot drives it), less on a tight arc. */
const turnKeepSpeed = (radius: number) => Math.min(15 / 3.6, Math.sqrt(2.5 * radius));
/**
 * On a turn's path, pure pursuit aims this far along it from the rear axle (m). Why shorter than the
 * lane's 3.5–12 m + half the wheelbase: the farther the aim, the more it cuts the corner (a right turn
 * between 7.5 m streets crossed into the oncoming lane before the junction); 4, 6 and 8 m were tried.
 */
const TURN_PURSUIT = 4;
/**
 * …and on a rider's kerbside arc (CarPilot.turnLine) no farther than this share of its radius: an arc
 * of 2.7 m (trafficTurn.ts hugsKerb) aimed 4 m along was cut into the corner the game draws square.
 * Why not on every arc: one the room squeezes under 6 m (a bus between road pieces of 10–30 m) would
 * be aimed shorter too, a change to the traffic's own turns that was not measured.
 */
const TURN_PURSUIT_PER_RADIUS = 0.75;

export class TrafficAI {
  /** Whether a point is in the camera's view (set by the game each frame). */
  isSeen: (p: Vector3) => boolean = () => false;
  /**
   * The game clock in ms since the epoch (main.ts: Environment.nowMs()), from which the hour's number
   * of cars and heavy mix are taken (trafficVolume.ts). Null (tests, tools, `?traffic=full`): the cap
   * and the fixed mix, as before. Why ms and not a Date: it is read every frame.
   */
  clock: (() => number) | null = null;
  /**
   * Roads on which no generic route bus appears (a timetabled bus runs there): a bus drawn for such a
   * road comes as an ordinary car, from the same draw. Null: buses wherever the mix has them.
   */
  noGenericBus: ((seg: Segment) => boolean) | null = null;
  /**
   * The 横断歩道 on the roads (m along each segment's coords, as RegulationsApplied.crossings): a car
   * does not pass a rider standing just before one (第38条第2項). Empty: none known (main.ts sets the regulations' crossings, PR B1).
   */
  crossings: ReadonlyArray<{ seg: Segment; s: number }> = [];
  /** The riders at the left edge this frame (their kerbRider, or for now: ridersNow), for the looks. */
  private kerbRiders: AiCar[] = [];
  /** The cars to keep on the road now, and the mix a spawn on a wide road draws from. */
  private target = MAX_CARS;
  private mix: WideMix = LEGACY_MIX;
  private isTargetLogged = false;
  /** The clock's minute (ms / 60 000) the target and mix were last worked out for. */
  private clockMinute: number | null = null;
  private cars: AiCar[] = [];
  /** Other vehicles the AI must not drive into (the robotaxi), set every frame. */
  extraObstacles: Vector3[] = [];
  /**
   * The heading of each of extraObstacles, by index (null or absent: unknown). A rider at the left edge
   * takes one coming the other way in by the two bodies' widths (look, PR B3).
   */
  extraObstacleForwards: Array<Vector3 | null> = [];
  /**
   * The vehicles outside the traffic that the single-file streets count (singleFile.ts): the player's
   * car, the robotaxi, the patrols, set every frame. Empty (tests, tools): the traffic counts only itself,
   * as before 2026-12.
   */
  singleFileGuests: SingleFileGuest[] = [];
  /** Each guest's run this frame, by index: the one it is in or about to go into (guestEntry). */
  private guestRuns: Array<RunClaim | null> = [];
  /** People on foot (their feet), for a car backing out (stepBackOff). Null: nobody known of. */
  people: (() => readonly Vector3[]) | null = null;
  /** What fixedBodies() and peopleNow() listed, and the traffic's time then: once a frame at most. */
  private fixedNow: { at: number; bodies: readonly Body[] } = { at: -1, bodies: [] };
  private peopleAt: { at: number; feet: readonly Vector3[] } = { at: -1, feet: [] };
  private parked: ParkedCar[] = [];
  private graph: RoadGraph | null = null;
  /**
   * The expressway of the graph: segments from which a street can still be reached (a main line
   * running into a portal is a dead end the AI never enters), and each ramp's merge or diverge.
   * Null where the graph has no expressway.
   */
  private reach: Set<number> | null = null;
  /** The graph's single-file runs by piece (singleFile.ts, #194), worked out with each new graph. */
  private singleFile = new Map<Segment, SingleFileRun>();
  private rampLinks = new Map<number, LaneLink>();
  /** The expressway's segments a car may appear on (they lead back to the streets). */
  private xwSpawn: Segment[] = [];
  /** Merges and diverges the cars have driven (expresswayStats). */
  private readonly branches = { merged: 0, diverged: 0 };
  /** The player's car as last given to update (for the lane changes' look). */
  private lastPlayer: Vector3 | null = null;
  /** Its forward and speed (m/s) as last given, for the look at crossing traffic after a stop. */
  private lastPlayerForward: Vector3 | null = null;
  private lastPlayerSpeed = 0;
  private serial = 1;
  /** The next car's id, the seconds the traffic has run, and when the graph was last swapped. */
  private nextId = 1;
  private time = 0;
  private graphAt: number | null = null;
  private readonly tmpPos = new Vector3();
  private readonly tmpDir = new Vector3();
  private readonly tmpQuat = new Quaternion();
  private readonly contacts: ReturnType<typeof massContactsFor>;

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly groundAt: (x: number, z: number) => number | null,
    private readonly control: TrafficControl | null = null,
  ) {
    this.contacts = massContactsFor(world);
  }

  /**
   * Swap in a rebuilt graph (player moved / frame re-anchored). Cars are re-attached to the
   * matching segment of the new graph so traffic does not visibly pop; strays are removed.
   */
  setGraph(graph: RoadGraph | null, rebuildParked = true): void {
    const kept: AiCar[] = [];
    const byGeometry = new Map(graph?.segments.map((seg) => [seg.line.coords.join(","), seg]));
    for (const c of this.cars) {
      // A piloted car may drive shifted toward the kerb (shiftAt): it is found on its road anywhere
      // across the carriageway's half, a metre over. Why not for every car: the others drive their
      // lane centre, and 4 m is what they were always kept by.
      const reattach = c.pilot ? Math.max(4, c.seg.line.width / 2 + 1) : 4;
      const matching = byGeometry.get(c.seg.line.coords.join(","));
      const projection = matching && graph?.nearestOn(matching, c.object.position);
      const isOnSameRoad = matching && projection && projection.dist < reattach;
      const hit = isOnSameRoad
        ? { seg: matching, s: projection.s, dir: graph!.sample(matching, projection.s).dir }
        : graph?.nearest(c.object.position, reattach);
      if (!graph || !hit) {
        this.remove(c);
        continue;
      }
      const forward = new Vector3(Math.sin(c.object.rotation.y), 0, Math.cos(c.object.rotation.y));
      c.dir = forward.dot(hit.dir) >= 0 ? 1 : -1;
      c.seg = hit.seg;
      c.s = c.dir === 1 ? hit.s : hit.seg.length - hit.s;
      c.route = [];
      c.claims = [];
      c.mouthWait = null;
      // The way it came is on the old graph's roads: kept while each is in the new one, cut where not.
      c.trail = this.trailOn(byGeometry, c.trail);
      c.backing = null;
      c.gaveWay = null;
      kept.push(c);
    }
    this.cars = kept;
    this.graph = graph;
    this.graphAt = this.time;
    this.singleFile = graph ? singleFileRuns(graph) : new Map();
    const links = graph?.laneLinks ?? [];
    this.reach = graph && links.length > 0 ? reachesStreets(graph) : null;
    const reach = this.reach;
    this.xwSpawn = reach
      ? (graph?.segments ?? []).filter((seg) => runOf(seg) !== null && reach.has(seg.id))
      : [];
    this.rampLinks = new Map();
    for (const l of links) {
      if (l.kind === "merge") this.rampLinks.set(l.from, l);
      if (l.kind === "diverge") this.rampLinks.set(l.to, l);
    }
    if (rebuildParked) {
      for (const _ of this.parkedSteps(graph)) {
        /* synchronous compatibility path */
      }
    }
  }

  /** The end of a trail whose roads are all in the new graph, on that graph's roads. */
  private trailOn(byGeometry: ReadonlyMap<string, Segment>, trail: readonly TrailPoint[]): TrailPoint[] {
    const kept: TrailPoint[] = [];
    let from: Segment | null = null;
    let to: Segment | null = null;
    for (let i = trail.length - 1; i >= 0; i--) {
      const p = trail[i];
      if (p.seg !== from) {
        from = p.seg;
        to = byGeometry.get(p.seg.line.coords.join(",")) ?? null;
      }
      if (!to) break;
      kept.push({ ...p, seg: to });
    }
    return kept.toReversed();
  }

  rebuildParkedAsync(graph: RoadGraph | null, work: FrameWork): Promise<void> {
    return work.run(this.parkedSteps(graph));
  }

  /**
   * 路上駐車: cars left at the kerb of narrower streets. Chosen by a hash of each segment's
   * geometry, so re-anchoring rebuilds them at exactly the same spots.
   */
  private *parkedSteps(graph: RoadGraph | null): Generator<void | boolean> {
    const remaining = new Map(this.parked.map((p) => [p.key, p]));
    const kept: ParkedCar[] = [];
    for (const seg of graph?.segments ?? []) {
      if (kept.length >= PARKED_MAX) break;
      yield;
      // Never on an expressway's deck or ramp (a chunk of 2 lanes is 9.5 m wide, a "side street" by
      // width): a car parked there stood in 内回り's lane 0 at 24402611:29, at the deck's height where
      // a bridge's deck was taken for the ground (P2.7-5: a drive's 47 → 28 km/h there, no accident).
      const isExpresswayLine = seg.line.xid !== undefined;
      const isSideStreet = !isExpresswayLine && seg.line.width >= 4 && seg.line.width < 13 && seg.length > 25;
      const h = hashCoords(seg.line.coords);
      if (!isSideStreet || h % 6 !== 0) continue;
      const key = `${seg.line.width}/${seg.line.coords.join(",")}`;
      const existing = remaining.get(key);
      if (existing) {
        remaining.delete(key);
        kept.push(existing);
        continue;
      }
      if (!graph) continue;
      const { pos, dir } = graph.sample(seg, seg.length * (0.3 + ((h >>> 4) % 40) / 100));
      const side = (h >>> 9) % 2 ? 1 : -1;
      pos.add(leftOf(dir, side * (seg.line.width / 2 - 1.1)));
      const ground = this.groundAt(pos.x, pos.z);
      if (ground === null) continue;
      const yaw = Math.atan2(dir.x, dir.z) + (side < 0 ? Math.PI : 0);
      const color = COLORS[(h >>> 13) % COLORS.length];
      const dirt = (h >>> 17) % CAR_DIRT.length;
      const object = createLowCar({ color, dirt });
      object.userData.replay = { type: "lowCar", color, dirt };
      object.position.set(pos.x, ground + 0.86, pos.z);
      object.rotation.y = yaw;
      this.scene.add(object);
      // Kinematic, not fixed: a car that hits it shoves it by both masses (massContacts) and it
      // slides on its parking brake, then stands again (a kinematic body that is not moved costs
      // nothing in the step).
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(pos.x, ground + 0.86, pos.z)
          .setRotation(new Quaternion().setFromAxisAngle(UP, yaw)),
      );
      const collider = this.world.createCollider(RAPIER.ColliderDesc.cuboid(0.92, 0.6, 2.15), body);
      const kg = VEHICLE_SPECS.sedan.curbKg;
      const mass = new MassiveBody(kg, yawInertia(kg, 4.3, 1.84), PARKED_GRIP, "vehicle");
      mass.setMotion(pos.x, pos.z, 0, 0, 0);
      this.contacts.add(collider, mass);
      const parked = { key, object, body, mass };
      this.parked.push(parked);
      kept.push(parked);
      yield true;
    }
    for (const p of remaining.values()) {
      retireObject(p.object);
      const collider = p.body.collider(0);
      if (collider) this.contacts.remove(collider);
      this.world.removeRigidBody(p.body);
    }
    this.parked = kept;
  }

  /** Re-anchoring: shift cars rigidly; their graph is replaced right after. */
  transform(offset: (p: Vector3) => Vector3, yawDelta: number): void {
    for (const c of this.cars) {
      offset(c.object.position);
      offset(c.rear);
      c.yaw += yawDelta;
      c.object.rotation.y += yawDelta;
      for (const p of c.trail) {
        const at = offset(this.tmpPose.set(p.x, 0, p.z));
        p.x = at.x;
        p.z = at.z;
        p.yaw += yawDelta;
      }
      if (c.body) this.dropBody(c);
    }
    const cos = Math.cos(yawDelta);
    const sin = Math.sin(yawDelta);
    for (const p of this.parked) {
      offset(p.object.position);
      p.object.rotation.y += yawDelta;
      p.body.setTranslation(p.object.position, false);
      p.body.setRotation(p.object.quaternion, false);
      p.body.setNextKinematicTranslation(p.object.position);
      p.body.setNextKinematicRotation(p.object.quaternion);
      const { vx, vz } = p.mass;
      p.mass.x = p.object.position.x;
      p.mass.z = p.object.position.z;
      p.mass.vx = cos * vx + sin * vz;
      p.mass.vz = -sin * vx + cos * vz;
    }
  }

  /** Where the traffic cars are, for vehicles outside the AI (the robotaxi) to keep clear of. */
  /** The cars' scene objects (for the replay recorder). */
  objects(): Object3D[] {
    return this.cars.map((c) => c.object);
  }

  positions(): Vector3[] {
    return this.cars.map((c) => c.object.position);
  }

  /** Where the 路上駐車 with a body stand, for what must not be put on them (kerbside.ts). */
  bodiedCars(): Vector3[] {
    return this.parked.map((p) => p.object.position);
  }

  /**
   * The kerbside's still cars on the carriageway near the camera (kerbside.ts roadCars): they stand
   * outside the lanes, so the traffic does not look at them; the riders at the edge and the
   * self-driving cars do, through parkedPoses. None: no kerbside (the tests, ?kerbside=off).
   */
  kerbsideCars: () => ReadonlyArray<{ position: Vector3; yaw: number; key: object }> = () => [];

  /** 路上駐車 cars (they never move off), for self-driving cars to tell from traffic (read-only). */
  parkedPoses(): Array<{ position: Vector3; yaw: number; key: object }> {
    const own = this.parked.map((p) => ({
      position: p.object.position,
      yaw: p.object.rotation.y,
      key: p.object as object,
    }));
    return [...own, ...this.kerbsideCars()];
  }

  /**
   * Visit each car for the traffic hum: its object (identity and pose), speed (m/s), model kind, and
   * half its body's width (m; a roadway rider weighs whether the car behind it gets by, PR B3).
   */
  forEachCar(
    visit: (object: Object3D, speed: number, kind: VehicleKind | null, halfWidth: number) => void,
  ): void {
    for (const c of this.cars)
      visit(c.object, c.speed, c.vehicle?.kind ?? null, c.vehicle ? c.vehicle.width / 2 : 0.92);
  }

  /** Every car the traffic drives, adopted ones included. */
  count(): number {
    return this.cars.length;
  }

  /**
   * Every car (`all`), those the hour's target counts (`generic`) and the adopted ones (`adopted`:
   * the timetabled buses, the street bicycles), for a QA tool comparing the traffic with its target.
   */
  counts(): { all: number; generic: number; adopted: number } {
    const generic = this.genericCount();
    return { all: this.cars.length, generic, adopted: this.cars.length - generic };
  }

  /**
   * The cars the hour's target counts: all but the adopted ones (adopt()), which come and go as their
   * owner says. Why count by a loop and not a counter kept by adopt and remove: three ways off the
   * road (release, the graph swap, the despawn) and none of them may forget it; it is a few dozen cars.
   */
  private genericCount(): number {
    let n = 0;
    for (const c of this.cars) if (!c.pilot) n++;
    return n;
  }

  /** The cars the AI keeps on the road at the game clock's hour (the cap without a clock). */
  targetCount(): number {
    return this.target;
  }

  isAiCollider(handle: number): boolean {
    return this.cars.some((c) => c.body?.collider(0)?.handle === handle);
  }

  /**
   * The traffic or parked car whose collider this is, by the key the drivers' look knows it by (its
   * scene object, main.ts driveVehicles), for the accident line (null: neither).
   */
  keyOf(handle: number): { source: "traffic" | "parked"; key: object } | null {
    const car = this.cars.find((o) => o.body?.collider(0)?.handle === handle);
    if (car) return { source: "traffic", key: car.object };
    const parked = this.parked.find((p) => p.body.collider(0)?.handle === handle);
    return parked ? { source: "parked", key: parked.object } : null;
  }

  /** The centre of the traffic car whose collider this is (null: none). */
  positionOf(handle: number): Vector3 | null {
    const c = this.cars.find((o) => o.body?.collider(0)?.handle === handle);
    return c ? c.object.position.clone() : null;
  }

  /** The traffic car whose collider this is, as traffic_contact reports it (null: none). */
  contactInfo(handle: number): TrafficContactInfo | null {
    const c = this.cars.find((o) => o.body?.collider(0)?.handle === handle);
    if (!c) return null;
    const r1 = (v: number) => Math.round(v * 10) / 10;
    return {
      carId: c.id,
      segId: c.seg.id,
      sM: r1(c.s),
      carKmh: r1(c.speed * 3.6),
      lookGapM: c.lookGap === null ? null : r1(c.lookGap),
      firstSeenM: c.firstSeen ? r1(c.firstSeen.m) : null,
      firstSeenKmh: c.firstSeen ? r1(c.firstSeen.kmh) : null,
      sincePutBackS: c.putBackAt === null ? null : r1(this.time - c.putBackAt),
    };
  }

  update(dt: number, focus: Vector3, player: Vector3, playerForward: Vector3, playerSpeed: number): void {
    this.isUpdating = true;
    try {
      this.drivePass(dt, focus, player, playerForward, playerSpeed);
    } finally {
      this.isUpdating = false;
      const later = this.releaseLater.splice(0);
      for (const car of later) this.release(car);
    }
  }

  /** Inside update() (release() then waits for its end), and the cars released meanwhile. */
  private isUpdating = false;
  private readonly releaseLater: AdoptedCar[] = [];

  /** One frame of the traffic: what update() does. */
  private drivePass(
    dt: number,
    focus: Vector3,
    player: Vector3,
    playerForward: Vector3,
    playerSpeed: number,
  ): void {
    this.time += Math.max(0, dt);
    const graph = this.graph;
    if (!graph || graph.segments.length === 0) return;
    this.lastPlayer = player;
    this.lastPlayerForward = playerForward;
    this.lastPlayerSpeed = playerSpeed;
    for (const p of this.parked) this.slideParked(p, dt);
    this.guestRuns = this.singleFileGuests.map((g) => guestEntry(this.singleFile, graph, g));
    this.followClock();
    this.spawn(graph, focus);
    this.trimToTarget(focus);
    this.kerbRiders = this.ridersNow();
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      if (c.kerbRider) this.tickFollowed(c, dt);
      const { pos, dir } = this.pose(graph, c);
      if (c.pilot) c.shiftLag = this.isOnOwnArc(c) ? Infinity : this.lagOf(c, pos, dir);
      // Never vanish in front of the camera: only out of view, or very far (or stuck at a dead end).
      // An adopted car leaves only when its owner releases it.
      const away = pos.distanceTo(focus);
      c.vehicle?.setDetail?.(away);
      const isGoneUnseen = (away > DESPAWN_RADIUS || c.deadEnd > 0 || c.stuck) && !this.isSeen(pos);
      const isLeaving = !c.pilot && (away > FAR || isGoneUnseen);
      if (isLeaving) {
        this.remove(c);
        this.cars.splice(i, 1);
        continue;
      }
      // Backing out from a car it touches, a brush is no blow: it goes on, and is clear of it at once. Stopped
      // by it, each push of the two resting bodies held it there anew, for good (西新宿, 136 s).
      // Nor is the push of a body at rest against it, once the blow that brought them together is stood
      // out (hold): the two press on each other every frame, and it never drove, nor backed off, again.
      const isBlowNew = c.mass.impactStep !== c.blowStoodOut;
      const pushed = Math.hypot(c.mass.vx, c.mass.vz);
      const isBrushed = c.backing !== null ? pushed < BACK_OFF_BRUSH_MPS : !isBlowNew && pushed < PRESSED_MPS;
      if (isBrushed && c.hold === 0) c.mass.shoved = false;
      const isShoved = c.mass.shoved || c.hold > 0;
      // Given up, and not only forgotten: the road it is on is the one it backed to, and with its route kept
      // it went on from that road's end into one that does not join it.
      if (isShoved && c.backing) this.endBackOff(c, c.backing, false);
      const centre = isShoved
        ? this.shove(c, dt)
        : c.backing
          ? this.stepBackOff(c, c.backing, dt)
          : this.follow(graph, c, pos, dir, dt, player, playerForward, playerSpeed);
      if (!c.pilot && !c.backing) this.noteWay(c, centre);
      const yaw = c.yaw;
      c.object.position.set(centre.x, c.ground + (c.vehicle ? 0 : 0.86), centre.z);
      for (const w of c.vehicle?.wheels ?? []) w.rotation.x += (c.speed * dt) / 0.45;
      for (const w of c.front) w.rotation.y = c.steer;
      // Bikes lean into the turn about their ground contact (their origin is on the ground).
      c.object.rotation.set(0, yaw, -c.lean);
      // Its motion for the collisions: along its heading, turning at v·tan(δ)/L.
      const yawRate = (c.speed * Math.tan(c.steer)) / c.wheelbase;
      c.mass.setMotion(centre.x, centre.z, Math.sin(yaw) * c.speed, Math.cos(yaw) * c.speed, yawRate);
      const isNear = pos.distanceTo(player) < BODY_RADIUS;
      if (isNear && !c.body) {
        c.body = this.world.createRigidBody(
          RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, c.ground + 0.86, pos.z),
        );
        const v = c.vehicle;
        const box = v
          ? RAPIER.ColliderDesc.cuboid(v.width / 2, v.height / 2, v.length / 2).setTranslation(
              0,
              v.height / 2 - 0.86,
              0,
            )
          : RAPIER.ColliderDesc.cuboid(0.92, 0.6, 2.15);
        this.contacts.add(this.world.createCollider(box, c.body), c.mass);
      } else if (!isNear && c.body) {
        this.dropBody(c);
      }
      c.body?.setNextKinematicTranslation(c.object.position);
      c.body?.setNextKinematicRotation(this.tmpQuat.setFromAxisAngle(UP, yaw));
    }
  }

  /** Its own driving along the lane this frame (speed, gaps, signals, steering); returns the centre. */
  private follow(
    graph: RoadGraph,
    c: AiCar,
    pos: Vector3,
    dir: Vector3,
    dt: number,
    player: Vector3,
    playerForward: Vector3,
    playerSpeed: number,
  ): Vector3 {
    const limit = speedLimit(c.seg) / 3.6;
    const cruise = c.pilot ? c.pilot.cruise(limit) : limit * (0.75 + (c.serial % 5) * 0.06);
    // Riders at the left edge first (null: none about, the look as before).
    const kerb = this.kerbLook(graph, c, cruise, dt, player, playerForward, playerSpeed);
    this.noteOutForRider(c, pos, dir);
    const look = this.look(graph, c, pos, dir, player, playerForward, playerSpeed, kerb);
    this.noteLook(c, look.gap, look.playerAhead);
    this.noteFacing(c, look.facing, look.holder, dt);
    this.stepHeadOn(graph, c, dir, look.facing, look.holder, dt);
    if (kerb) this.noteKerb(c, kerb);
    // With no rider about any longer, the follow it was on has ended. Why (PR B3, the round-8 review's
    // nit made check-bicycles read it every frame): kept, a car that stayed behind a rider for its own
    // left turn and came up behind the same rider again 44 s later was logged as following it 44.5 s,
    // with no line at 10 s (check-bicycles' day phase at Ginza, round 10).
    else c.kerbLog.follow = null;
    // The pilot's own stop (a bus stop) is a stop line: its front halts just short of the point.
    const halt = c.pilot ? c.pilot.haltAhead(c, dt) + STOP_LINE_GAP : Infinity;
    const isCarBeside = this.isHeldBeside(c, dt);
    const isHeld = isCarBeside || this.isGivingWay(c);
    const gap = Math.min(look.gap, this.stopGap(graph, c, dt), halt, isHeld ? 0 : Infinity);
    // 7 m centre to centre for cars; longer vehicles keep their own length clear.
    const standstill = 4.75 + c.half;
    const target =
      c.deadEnd > 0 ? 0 : followTarget(gap, standstill, cruise, Math.min(c.decel, COMFORT_DECEL));
    const isOnExpressway = runOf(c.seg) !== null;
    this.planTurn(graph, c);
    const turnSafe = isOnExpressway ? this.bendSpeed(graph, c) : this.cornerSpeed(graph, c);
    const merge = isOnExpressway ? this.mergeCap(graph, c, player, playerForward, playerSpeed) : Infinity;
    const wanted = Math.min(target, turnSafe, merge, kerb?.cap ?? Infinity);
    c.speed += Math.max(-c.decel * dt, Math.min(c.accel * dt, wanted - c.speed));
    if (isOnExpressway) {
      // Over into another lane only when it is clear beside and behind (第26条の2第2項: not making a
      // car in it brake or swerve); otherwise stay and look again next frame.
      const wanted = this.expresswayLane(graph, c);
      const isChange = wanted !== c.xwLane;
      if (!isChange || this.isLaneClear(graph, c, wanted)) c.xwLane = wanted;
    }
    const isPlaced = Number.isFinite(c.rear.x);
    if (!isPlaced) c.s += c.speed * dt;
    if (c.s >= c.seg.length) this.advance(graph, c);

    // On a deck the road's own surface (Segment.elev), every frame (it climbs and falls along the
    // chunk); on the ground the terrain, a few times a second.
    const deckY = c.seg.elev ? graph.surfaceY(c.seg, c.dir === 1 ? c.s : c.seg.length - c.s) : null;
    c.groundCheck -= dt;
    if (deckY !== null) c.ground = deckY;
    else if (c.groundCheck <= 0) {
      c.groundCheck = 0.3;
      c.ground = this.groundAt(pos.x, pos.z) ?? c.ground;
    }
    const centre = this.drive(graph, c, pos, dir, dt);
    // Where along its lane the car really is: its centre projected onto the road. Why not count the
    // distance driven: a car rounding a corner cuts it, and the count ran ahead of the car until it
    // aimed behind itself.
    if (isPlaced) {
      const along = graph.nearestOn(c.seg, centre).s;
      const projected = c.dir === 1 ? along : c.seg.length - along;
      c.s = Math.max(c.s - 2, Math.min(c.s + c.speed * dt * 2 + 0.05, projected));
      const isAtEnd = c.s >= c.seg.length - 0.05;
      if (isAtEnd || this.isRoundCorner(graph, c, centre)) {
        c.s = c.seg.length + 0.05;
        this.advance(graph, c);
      }
    }
    return centre;
  }

  /**
   * Whether the car has driven round the corner into the road it chose next while its place along
   * this one stayed short of the end: its centre lies on the next road past its start, and nearer
   * that road's lane than this road's lane from its place on. Streets only.
   *
   * Why: turning left by 90° or more, the centre projected on the road before stops short of its
   * end, so no move on happened; the car drove into the next road with its place left behind and
   * was put back 8 m (25 m in view) later (138 of 186 put-backs in five drives, D3). Why not on the
   * decks: no sharp corners there, and at merges and diverges a ramp's lane lies over the main
   * line's. A car standing on its lane before the corner is on this lane, so it is not moved on.
   * A rider on or coming up to a kerbside arc laid along its own lines measures from those lines
   * (ownLinePoint); everyone else, a rider with no such arc too, from the traffic's lanes. Why not its
   * own lines with no arc (#183): where the road it turns onto starts with a short piece (Ginza seg 108,
   * 2.3 m of a 25 m road) no arc is laid, the next road's own line lies farther off than its point on
   * that piece, and the rider kept to this road to the node and rode round the junction (99 m in 24 s
   * against 38 m in 9 s by the lanes).
   */
  private isRoundCorner(graph: RoadGraph, c: AiCar, centre: Vector3): boolean {
    const isStreet = runOf(c.seg) === null;
    if (!isStreet) return false;
    const next = this.peekNext(graph, c);
    if (!next || runOf(next.seg) !== null) return false;
    const onNext = graph.nearestOn(next.seg, centre).s;
    const nextS = next.dir === 1 ? onNext : next.seg.length - onNext;
    const isPastStart = nextS > 0.05;
    if (!isPastStart) return false;
    const isOnOrComingToOwnArc = this.turnFrame(c, centre)?.onLine === true;
    const pointOf = (seg: Segment, dir: 1 | -1, s: number) =>
      isOnOrComingToOwnArc
        ? this.ownLinePoint(graph, c, seg, dir, s)
        : this.lanePoint(graph, seg, dir, s).pos;
    const nextLane = pointOf(next.seg, next.dir, nextS);
    const onHere = graph.nearestOn(c.seg, centre).s;
    const hereS = Math.max(c.s, c.dir === 1 ? onHere : c.seg.length - onHere);
    const hereLane = pointOf(c.seg, c.dir, Math.min(hereS, c.seg.length));
    const toNext = Math.hypot(centre.x - nextLane.x, centre.z - nextLane.z);
    const toHere = Math.hypot(centre.x - hereLane.x, centre.z - hereLane.z);
    return toNext < toHere;
  }

  /**
   * Its lane's point `s` m along `seg` driven `dir`, or, for a rider at the left edge with lines of its
   * own (CarPilot.turnLine), its line's point there: what isRoundCorner measures it from.
   * Why (PR B3, round 10): a rider turning left out of a 4.3 m street onto a 40 m road of 4 lanes each
   * way at Ginza rode its kerbside arc onto its new line by that road's kerb, 15 m short of the node,
   * and from there the traffic's lane of the 40 m road lay farther off than the street's lane beside
   * it, so it was never moved on: aimed back along the street, it rode round in circles at the mouth
   * (put back unseen every 4.5 s, and into a car that had stopped behind it once).
   */
  private ownLinePoint(graph: RoadGraph, c: AiCar, seg: Segment, dir: 1 | -1, s: number): Vector3 {
    const at = this.lanePoint(graph, seg, dir, s);
    const line = c.kerbRider !== null ? c.pilot?.turnLine?.(seg) : undefined;
    if (line === undefined) return at.pos;
    return at.pos.add(leftOf(at.dir, line - laneCentreOffset(seg, 0, 1), this.tmpShift));
  }

  /**
   * Shoved by a car (massContacts): it slides by the velocity of the blow and spins by its yaw rate,
   * slowing on skidding tyres; then it stands for a moment and drives on from where it came to rest
   * (pure pursuit steers it back to its lane). Returns the centre.
   */
  private shove(c: AiCar, dt: number): Vector3 {
    const m = c.mass;
    const centre = this.tmpPos.copy(c.rear).addScaledVector(this.forwardOf(c.yaw), c.wheelbase / 2);
    if (m.shoved) {
      c.shovedAt = this.time;
      centre.x += m.vx * dt;
      centre.z += m.vz * dt;
      c.yaw += m.w * dt;
      const isMoving = m.slow(dt);
      // Once for each blow: pushes without one (a body at rest against it) let the time run out.
      const isBlowNew = m.impactStep !== c.blowStoodOut;
      if (!isMoving && isBlowNew) {
        c.hold = holdAfter(m.impact.dvOther);
        c.blowStoodOut = m.impactStep;
      } else if (!isMoving) c.hold = Math.max(0, c.hold - dt);
    } else {
      c.hold = Math.max(0, c.hold - dt);
    }
    c.rear.copy(centre).addScaledVector(this.forwardOf(c.yaw), -c.wheelbase / 2);
    c.speed = 0;
    c.steer = 0;
    c.lean = 0;
    return centre;
  }

  private readonly tmpFwd = new Vector3();
  private forwardOf(yaw: number): Vector3 {
    return this.tmpFwd.set(Math.sin(yaw), 0, Math.cos(yaw));
  }

  /** A 路上駐車 car shoved by a car slides on its parking brake, then stands (and is never moved again). */
  private slideParked(p: ParkedCar, dt: number): void {
    const m = p.mass;
    const o = p.object;
    m.setMotion(o.position.x, o.position.z, 0, 0, 0);
    if (!m.shoved) return;
    o.position.x += m.vx * dt;
    o.position.z += m.vz * dt;
    o.rotation.y += m.w * dt;
    m.slow(dt);
    const ground = this.groundAt(o.position.x, o.position.z);
    if (ground !== null) o.position.y = ground + 0.86;
    p.body.setNextKinematicTranslation(o.position);
    p.body.setNextKinematicRotation(this.tmpQuat.setFromAxisAngle(UP, o.rotation.y));
  }

  private dropBody(c: AiCar): void {
    if (!c.body) return;
    const collider = c.body.collider(0);
    if (collider) this.contacts.remove(collider);
    this.world.removeRigidBody(c.body);
    c.body = null;
  }

  /**
   * World pose of a car: lane centre to the left of its travel direction (and its pilot's shift), on
   * a turn's path where it is turning (planTurn). Why the turn's path too: the put-back measures how
   * far the car is from this, and a bus on a wide arc is metres off the lane's corner.
   */
  private pose(graph: RoadGraph, c: AiCar): { pos: Vector3; dir: Vector3 } {
    const centre = this.tmpPose.copy(c.rear).addScaledVector(this.forwardOf(c.yaw), c.wheelbase / 2);
    const turn = this.turnFrame(c, centre);
    const isOnPath = turn !== null && turn.at >= 0 && turn.at <= turn.path.total;
    if (isOnPath) return this.shifted(c, 0, pointOnTurn(turn.path, turn.at), turn.onLine);
    return this.shifted(c, 0, this.lanePoint(graph, c.seg, c.dir, c.s, c.xwLane));
  }

  private readonly tmpPose = new Vector3();

  /**
   * A lane point `ahead` m on along the car's route moved left by its pilot's shift (shiftAt), and
   * right by its shift for a rider at the left edge (kerb.shift, trafficKerb.ts).
   * Not in lanePath: the look follows the lane the traffic behind drives. The others' looks take a
   * shifted car in where its lane is (laneSpot), so the car behind waits on the same line however
   * far it pulled in (a bus at its stop, design §3.5, 第31条の2), unless kerbPass lets it by.
   * `onLine`: `at` is on a turn's path laid along its pilot's lines (CarPilot.turnLine), which holds
   * its line already, and only what it drives off that line (lineExtra) is added.
   */
  private shifted(
    c: AiCar,
    ahead: number,
    at: { pos: Vector3; dir: Vector3; right?: number },
    onLine = false,
  ): { pos: Vector3; dir: Vector3 } {
    // On a turn's path already moved right of its lane (`right`, trafficTurn.ts), it moves right for a
    // rider only by what is left of kerb.shift: kerbRoom weighed the shift from the lane, and the two
    // added took a car moved over for a right turn past a rider over the centre line unchecked.
    const kerbShift = Math.max(0, c.kerb.shift - (at.right ?? 0));
    const own = onLine ? (c.pilot?.lineExtra?.(c) ?? 0) : (c.pilot?.shiftAt(c, ahead) ?? 0);
    const shift = own - kerbShift;
    if (shift !== 0) at.pos.add(leftOf(at.dir, shift, this.tmpShift));
    return at;
  }

  private readonly tmpShift = new Vector3();

  /**
   * Where another car is for a look: a piloted car moved back right onto its lane by its pilot's
   * shift here, less what its body still lags behind that shift (shiftLag); any other car where it
   * is. So a bus pulled in at its stop holds the car behind on the same line (design §3.5, 第31条の2:
   * the cars behind do not cut past it as it pulls out). One standing at its stop is weighed by
   * kerbPass first (CarPilot.standingRider) and comes here only when the car stays behind it.
   * Why not a wider band for piloted cars: the look's 2.2 m let a bus pulled in 2.2 m or more go
   * unseen (2.3 m and 3 m measured, PR D's review), and any width is a threshold on how far it
   * pulled in; whether the car behind waits is decided by who the car ahead is, not by the size of
   * its pull-in (PR T1's kerb riders are decided the same way, by their flag and the gap).
   * Why not the shift left in and the car behind passing when there is room: TrafficAI drives one
   * line and does not swerve, so "room" would again be a threshold on the shift.
   * Why not the whole shift: a bus pulling in over a short way stood with its body 0.21 m off its
   * lane while its pilot said 2.64 m; moved back by all of it, it was 2.43 m right of its lane, out
   * of the look's 2.2 m, and the car behind drove through it (one-way, three lanes). A rider at the
   * left edge is moved back the same way (PR B3): moved back by its whole shift (3.3 m on a 25 m
   * road), one swung right of its line after a left turn left the look's 2.2 m and was gone by
   * unweighed (the round-5 review); on its kerbside arc it is taken where it is (isOnOwnArc).
   * A shifted car's spot is one shared vector (tmpSpot), overwritten by the next call: use it at once.
   */
  private laneSpot(o: AiCar): Vector3 {
    const said = o.pilot?.shiftAt(o, 0) ?? 0;
    const shift = Math.max(0, said - o.shiftLag);
    if (shift === 0) return o.object.position;
    const yaw = o.object.rotation.y;
    // Right of its heading by `shift` (leftOf, negated).
    return this.tmpSpot.set(
      o.object.position.x - Math.cos(yaw) * shift,
      o.object.position.y,
      o.object.position.z + Math.sin(yaw) * shift,
    );
  }

  private readonly tmpSpot = new Vector3();
  private readonly tmpBack = new Vector3();

  /** For a bus at its stop: how long (s) the cars beside it on their latch have been at rest (isHeldBeside). */
  private readonly besideAtRest = new WeakMap<AiCar, number>();

  /**
   * For a bus at its stop (a pilot's rider, CarPilot.standingRider): whether a car beside it on the
   * decision it took going by (its latch) holds it from pulling out this frame. It waits until every
   * such car is by, or until all of them have stood there BESIDE_AT_REST_S together (one still moving
   * keeps the clock at 0). Given up on them with its flag down (it pulls out), they let go of their
   * decision on it (latch, last, dropping): from then on it is the car in front of them (laneSpot),
   * as it is to a car that came up behind it. Not a bus at its stop: false, and nothing kept.
   * Why: a car held beside it by something that came to stand ahead went on with the bus once that
   * had gone, and the bus's front corner went into it (the probe of 2026-12-06: up to 0.56 m, 15 of
   * 288 runs, all on a road crept by, with isWayOutBlocked and the look's reach right in; 1.95 m, 77
   * runs, before them); the look takes in only what is ahead of the bus's centre.
   * Why not the car stopping once its gap to the bus is under SLOW_LEAST_GAP (the review's way): it
   * worked too on the same 288 runs (0.287 m at least, 0.343 m here) and in this PR's tests of it; a
   * bus waiting for the car beside it is what its driver does (第31条の2 protects the bus pulling out,
   * not a pull-out into a car).
   * Why let go once given up: still holding its decision, the car kept the shift it had for the bus
   * standing, went on at the creep's 10 km/h once what held it had gone (4 s after the bus pulled out)
   * and did not take the bus in (kerbLook lets by a rider it is beside): into the bus standing 26–28 m
   * on in its lane, up to 0.97 m (9 of 243 runs, two-way 10.25 m with はみ出し禁止; 0 after, 0.34 m at
   * least). Why not only keep the clock from going back to 0 once given up: 27 of 243, 0.561 m (fifth
   * review, 2026-12-06). Why every car beside and not the first found: with two beside, the first
   * standing and the second still going by, the clock ran on for the second (fifth review, read).
   */
  private isHeldBeside(c: AiCar, dt: number): boolean {
    const isStopBus = c.kerbRider === null && c.pilot?.standingRider !== undefined;
    if (!isStopBus) return false;
    const beside = this.cars.filter((x) => x.kerb.latch?.rider === c);
    const isBeside = beside.length > 0;
    const isAllAtRest = isBeside && beside.every((x) => Math.abs(x.speed) < RIDER_STANDING);
    const restS = isAllAtRest ? (this.besideAtRest.get(c) ?? 0) + Math.max(0, dt) : 0;
    this.besideAtRest.set(c, restS);
    const isGivenUp = restS >= BESIDE_AT_REST_S;
    const isPullingOut = isGivenUp && this.riderOf(c) === null;
    if (isPullingOut) {
      for (const x of beside) {
        x.kerb.latch = null;
        if (x.kerb.last?.rider === c) x.kerb.last = null;
        if (x.kerb.dropping === c) x.kerb.dropping = null;
      }
    }
    return isBeside && !isGivenUp;
  }

  /**
   * The street cars out right for a rider at the left edge, their body not back yet (noteOutForRider):
   * look reaches the band right as far as such a car's body is out. Kept by follow, read by look.
   */
  private readonly outForRider = new WeakSet<AiCar>();

  /**
   * Marks `c` in outForRider while it is out for a rider (kerb.shift > 0) with its body right of its
   * pose (`pos`, `dir`) by more than OUT_TOLERANCE, and unmarks it once its body is back within that
   * or it is on a turn's path. A car neither marked nor out for a rider is left as it is (no turnFrame).
   */
  private noteOutForRider(c: AiCar, pos: Vector3, dir: Vector3): void {
    const isMarked = this.outForRider.has(c);
    const isForRider = isMarked || c.kerb.shift > 0;
    if (!isForRider) return;
    const isBodyOut = this.bodyRightOf(c, pos, dir) > OUT_TOLERANCE;
    const turn = isBodyOut ? this.turnFrame(c, c.object.position) : null;
    const isOnTurn = turn !== null && turn.at >= 0 && turn.at <= turn.path.total;
    const isStillOut = isBodyOut && !isOnTurn;
    if (isStillOut) this.outForRider.add(c);
    else this.outForRider.delete(c);
  }

  /**
   * How far a street car's body is right of its pose (`pos`, `dir`: its lane, its pilot's shift and
   * its kerb.shift), across its way (m; − left of it); 0 before it is first placed (it stands at the
   * origin), on the expressway, and for a rider at the left edge itself.
   * Why not on the expressway nor for a rider itself: a lane change there and a rider's own way are not T1's.
   */
  private bodyRightOf(c: AiCar, pos: Vector3, dir: Vector3): number {
    const isPlaced = Number.isFinite(c.rear.x);
    if (!isPlaced) return 0;
    const isStreetCar = runOf(c.seg) === null && c.kerbRider === null;
    if (!isStreetCar) return 0;
    const self = c.object.position;
    return (self.z - pos.z) * dir.x - (self.x - pos.x) * dir.z;
  }

  /**
   * How far a car's body is right of its pose (`pos`, `dir`: its lane and its pilot's shift), across
   * its way (m, ≥ 0); 0 before it is first placed (it stands at the origin). For laneSpot.
   * Why not laneSpot asking lanePoint itself: every look at every piloted car (the bicycles too)
   * would build two vectors a frame; the pose is worked out here once a frame anyway.
   */
  private lagOf(c: AiCar, pos: Vector3, dir: Vector3): number {
    const isPlaced = Number.isFinite(c.rear.x);
    if (!isPlaced) return 0;
    const at = c.object.position;
    const left = (at.x - pos.x) * dir.z - (at.z - pos.z) * dir.x;
    return Math.max(0, -left);
  }

  /**
   * Whether `c` is on a turn's path laid along its pilot's own lines (CarPilot.turnLine: a rider's
   * kerbside left turn), where laneSpot takes it where its body is (shiftLag Infinity).
   * Why: its pilot's shift there is its line's on the road it leaves, and moved back by it right of a
   * heading turned across the road, a rider standing at a 7.5 m road's edge for a saloon came 0.9 m
   * nearer the saloon's lane, into its look's 2.2 m: the saloon slowed from 30 to 2.6 km/h for it
   * (a 9 m street onto that road, Node), the very car it stood for.
   */
  private isOnOwnArc(c: AiCar): boolean {
    if (c.kerbRider === null || !c.pilot?.turnLine) return false;
    const centre = this.tmpArc.copy(c.rear).addScaledVector(this.forwardOf(c.yaw), c.wheelbase / 2);
    const turn = this.turnFrame(c, centre);
    return turn !== null && turn.onLine && turn.at >= 0 && turn.at <= turn.path.total;
  }

  private readonly tmpArc = new Vector3();

  /**
   * The kerbside left turn (CarPilot.turnLine, PR B3) an adopted rider is on or coming up to: its path,
   * how far along it the rider's centre is (m; − short of its start), the route distance from the
   * centre to the junction's node (m; − past it) and the line's extra its pilot drives off the path
   * (CarPilot.lineExtra); null: none (not on a path of its own lines, or past its end).
   * Why for the owner: on the arc its body cuts the corner, and measured by the route through the node
   * it met someone standing at the corner 4 m before it thought (the round-6 review, 高円寺南 seg 1545).
   */
  kerbTurnOf(car: AdoptedCar): { path: TurnPath; at: number; toNode: number; extra: number } | null {
    const c = this.cars.find((x) => x === car);
    const isOnOwnLines = c !== undefined && c.kerbRider !== null && c.pilot?.turnLine !== undefined;
    if (!isOnOwnLines || !c) return null;
    const centre = this.tmpArc.copy(c.rear).addScaledVector(this.forwardOf(c.yaw), c.wheelbase / 2);
    const turn = this.turnFrame(c, centre);
    const isOnOrComing = turn !== null && turn.onLine && turn.at <= turn.path.total;
    if (!isOnOrComing || !turn) return null;
    return { path: turn.path, at: turn.at, toNode: turn.toNode, extra: c.pilot?.lineExtra?.(c) ?? 0 };
  }

  /**
   * The roads an adopted car takes after the one it is on, until they reach `metres` on from where it
   * is: its route, chosen ahead as the traffic chooses it (upcoming(): its pilot asked with the
   * traffic's own exits, and kept until reached); fewer where its way ends, at most ROUTE_AHEAD_ROADS.
   * Why for the owner (PR B3, the round-8 review): a rider looking for people on foot on its road and
   * the next only saw no one past a short piece (高円寺南 seg 1581, 2.5 m; seg 2414, 1.2 m), took
   * someone on 5.6–9 m ahead at 19 km/h and touched them (−0.14 and −0.36 m, Node).
   * Why not the pilot's own answers: they reach only as far as the traffic has looked (lanePath: 8
   * roads, about 24 m), and an answer asked with exits other than the traffic's would be kept for it too.
   */
  routeAhead(car: AdoptedCar, metres: number): PilotStep[] {
    const c = this.cars.find((x) => x === car);
    const graph = this.graph;
    if (!c || !graph) return [];
    const roads: PilotStep[] = [];
    let toEnd = c.seg.length - c.s;
    for (let k = 0; k < ROUTE_AHEAD_ROADS && toEnd < metres; k++) {
      const next = this.upcoming(graph, c, k);
      if (!next) break;
      roads.push(next);
      toEnd += next.seg.length;
    }
    return roads;
  }

  /** The rider at the left edge a car is to the others now: its own for good, or its pilot's for now. */
  private riderOf(o: AiCar): KerbRider | null {
    return o.kerbRider ?? o.pilot?.standingRider?.(o) ?? null;
  }

  /**
   * The riders at the left edge for this frame's looks: those that are now (riderOf), and any whose
   * flag has come down that a car still holds a decision on (isHeldBy): riderSights keeps it for that
   * car only.
   */
  private ridersNow(): AiCar[] {
    const held = new Set<object>();
    for (const c of this.cars) {
      const m = c.kerb;
      if (m.latch) held.add(m.latch.rider);
      if (m.last) held.add(m.last.rider);
      if (m.dropping) held.add(m.dropping);
    }
    return this.cars.filter((o) => this.riderOf(o) !== null || held.has(o));
  }

  /** The lane centre `s` metres along a segment in a travel direction. */
  private lanePoint(
    graph: RoadGraph,
    seg: Segment,
    dir: 1 | -1,
    s: number,
    xwLane = 0,
  ): { pos: Vector3; dir: Vector3 } {
    const along = dir === 1 ? s : seg.length - s;
    const sample = graph.sample(seg, Math.max(0, Math.min(seg.length, along)), this.tmpPos, this.tmpDir);
    if (dir === -1) sample.dir.negate();
    const isExpressway = runOf(seg) !== null;
    if (isExpressway) {
      // The expressway: in its lane (the left one unless a diverge wants another), and on a ramp
      // near its merge or diverge in the main line's lane where the ramp runs over it.
      sample.pos.add(leftOf(sample.dir, laneCentreOffset(seg, Math.min(xwLane, seg.lanes - 1))));
      const link = this.rampLinks.get(seg.id);
      const toNode = link?.kind === "merge" ? seg.length - along : along;
      const isNearLink = link !== undefined && toNode < TAPER_REACH;
      const pos = isNearLink
        ? intoTrunkLane(graph, link, sample.pos, graph.surfaceY(seg, along))
        : sample.pos;
      return { pos: pos.clone(), dir: sample.dir.clone() };
    }
    // One lane each way, whatever JARTIC lists: the centre of the left half of a two-way street,
    // the centreline of a one-way one. Why not the listed lanes: the AI does not change lanes yet.
    const lane = laneCentreOffset(seg, 0, 1);
    sample.pos.add(leftOf(sample.dir, lane));
    return { pos: sample.pos.clone(), dir: sample.dir.clone() };
  }

  /**
   * The lane to keep on the expressway: the leftmost (第20条第1項), or the one the diverge it
   * takes next leaves from, within DIVERGE_PREPARE of it.
   */
  private expresswayLane(graph: RoadGraph, c: AiCar): number {
    if (runOf(c.seg) === null) return 0;
    let ahead = c.seg.length - c.s;
    let seg = c.seg;
    for (let k = 0; k < 4 && ahead < DIVERGE_PREPARE; k++) {
      const next = this.upcoming(graph, c, k);
      if (!next) break;
      const link = branchLink(graph.laneLinks, seg.id, next.seg.id);
      if (link?.kind === "diverge") return link.fromLane;
      ahead += next.seg.length;
      seg = next.seg;
    }
    return 0;
  }

  /**
   * No other car (nor the player) in `lane` of this road from LANE_CLEAR_BEHIND behind the car to
   * LANE_CLEAR_AHEAD ahead of it: room to move over.
   */
  private isLaneClear(graph: RoadGraph, c: AiCar, lane: number): boolean {
    const here = this.lanePoint(graph, c.seg, c.dir, c.s, lane);
    const isBlocking = (p: Vector3) => {
      const dx = p.x - here.pos.x;
      const dz = p.z - here.pos.z;
      const along = dx * here.dir.x + dz * here.dir.z;
      const lateral = Math.abs(dx * here.dir.z - dz * here.dir.x);
      const isBeside = along > -LANE_CLEAR_BEHIND && along < LANE_CLEAR_AHEAD && lateral < 1.9;
      return isBeside && Math.abs(p.y - (c.ground + 0.86)) < 3;
    };
    const others = this.cars.filter((o) => o !== c).map((o) => o.object.position);
    return !others.some(isBlocking) && !(this.lastPlayer !== null && isBlocking(this.lastPlayer));
  }

  /**
   * 合流 (第75条の6): on a ramp's last stretch before it runs into a main line, the speed that lets
   * every main-line car (and the player) by that this car would make brake (merging.ts).
   */
  private mergeCap(graph: RoadGraph, c: AiCar, player: Vector3, pf: Vector3, ps: number): number {
    const next = this.peekNext(graph, c);
    if (!next) return Infinity;
    const link = branchLink(graph.laneLinks, c.seg.id, next.seg.id);
    if (link?.kind !== "merge" || link.trunk === null) return Infinity;
    const others = this.cars
      .filter((o) => o !== c && runOf(o.seg) !== runOf(c.seg))
      .map((o) => ({ position: o.object.position, heading: o.yaw, speed: o.speed, half: o.half }));
    others.push({ position: player, heading: Math.atan2(pf.x, pf.z), speed: ps, half: 2.25 });
    const cars = mainCarsAt(graph, link, others, link.toLane);
    return mergeSpeedCap(c.seg.length - c.s, c.speed, cars, taperOf(graph, link)).cap;
  }

  /**
   * Drive it as a vehicle with wheels, not a point on a line: pure pursuit steers the front wheels
   * toward a point a little ahead on the lane (into the next road near a junction), and the kinematic
   * bicycle model moves the rear axle and turns the body from that steering. Corners come out round,
   * the rear cuts in as it does on a real car, and the front wheels show the angle. Returns the centre.
   * Why not snap to the lane and its tangent (as before): the polylines meet at sharp corners, so a car
   * pivoted on the spot at every junction.
   */
  private drive(graph: RoadGraph, c: AiCar, lane: Vector3, laneDir: Vector3, dt: number): Vector3 {
    const fwd = new Vector3(Math.sin(c.yaw), 0, Math.cos(c.yaw));
    const centre = c.rear.clone().addScaledVector(fwd, c.wheelbase / 2);
    // Far off its lane (just spawned, re-anchored, turned round): put it back on the lane.
    // A frame without time (paused, a second call in the same frame) leaves it where it is.
    if (dt <= 0 && Number.isFinite(centre.x)) return centre;
    // Put back only where nobody sees it jump (or when hopelessly lost); in view it drives on and
    // pure pursuit brings it round to its lane — a hairpin of short road pieces is tighter than
    // a car can turn.
    const offLane = Math.hypot(centre.x - lane.x, centre.z - lane.z);
    const isAdrift = !(offLane <= 8) && (!this.isSeen(centre) || !(offLane <= 25));
    // Not the first placing of a car just spawned (it has no centre yet).
    const wasPlaced = Number.isFinite(c.rear.x);
    // Never put back where it lands within NEAR_PLAYER_M of the player's car: it drives on from
    // where it is, as a car in view does. Why: a car put back beside the player's car driving past
    // landed 1.4 m from its centre (D3, the first report's run 1). Why not also look for room among
    // the other cars or out of view at the spot: traffic cars do not collide with each other, and
    // the sight is not D3's (knowledge: not done).
    const player = this.lastPlayer;
    const landsNearPlayer =
      wasPlaced && player !== null && Math.hypot(lane.x - player.x, lane.z - player.z) < NEAR_PLAYER_M;
    if (!(offLane > 8)) c.putBackHeld = false;
    if (isAdrift && landsNearPlayer) {
      if (!c.putBackHeld) this.notePutBackHeld(c, lane, offLane);
      c.putBackHeld = true;
    } else if (isAdrift) {
      c.putBackHeld = false;
      if (wasPlaced) this.notePutBack(graph, c, centre, lane, offLane);
      c.yaw = Math.atan2(laneDir.x, laneDir.z);
      c.rear.copy(lane).addScaledVector(laneDir, -c.wheelbase / 2);
      c.steer = 0;
      c.lean = 0;
      return lane.clone();
    }
    // Two wheels: the bike's lock and lean (a street bicycle's lean goes on its owner's inner group).
    const isBike = c.vehicle?.kind === "motorbike" || c.vehicle?.kind === "bicycle";
    // Standing with its owner's line out where riding on cannot bring its body over: it walks the
    // bike sideways onto the line (CarPilot.walksAcross), as far as WALK_ACROSS_MPS allows a frame.
    const isWalkingAcross = isBike && c.speed < WALK_ACROSS_BELOW && c.pilot?.walksAcross === true;
    if (isWalkingAcross) {
      const want = this.aheadPose(graph, c, 0).pos;
      const left = new Vector3(fwd.z, 0, -fwd.x);
      const off = (want.x - centre.x) * left.x + (want.z - centre.z) * left.z;
      const step = Math.max(-WALK_ACROSS_MPS * dt, Math.min(WALK_ACROSS_MPS * dt, off));
      c.rear.addScaledVector(left, step);
      centre.addScaledVector(left, step);
    }
    const lock = isBike ? MAX_STEER_BIKE : MAX_STEER;
    // The tightest circle the car can drive: a target inside it can never be reached, and pure
    // pursuit then circles it at full lock for ever (seen at junctions of short road pieces and on
    // very wide carriageways, where a car off its lane had its target beside it). Such a target is
    // moved on along the route until the car can steer to it.
    const maxCurvature = Math.tan(lock) / c.wheelbase;
    const base = Math.max(3.5, Math.min(12, 3 + c.speed * 0.55));
    let curvatureWanted = 0;
    const turn = this.turnFrame(c, centre);
    const turnAim = turn?.onLine
      ? Math.min(TURN_PURSUIT, TURN_PURSUIT_PER_RADIUS * turn.path.radius)
      : TURN_PURSUIT;
    const laneLook = c.wheelbase / 2 + base;
    // A rider's kerbside arc (onLine) is aimed along from as near short of it as the lane's aim
    // reaches. Why: aimed from the lane's 3.5–12 m before it, the rider turned off its line 3 m short
    // of the arc and ran 0.9 m inside it, over the corner the game draws square.
    const isOnTurn = turn !== null && (turn.at >= 0 || (turn.onLine && turn.at >= -laneLook));
    const look = isOnTurn ? turnAim - c.wheelbase / 2 : laneLook;
    for (let extra = 0; ; extra += 4) {
      const target = this.ahead(graph, c, look + extra, turn);
      const dx = target.x - c.rear.x;
      const dz = target.z - c.rear.z;
      const along = dx * fwd.x + dz * fwd.z;
      const leftward = dx * fwd.z - dz * fwd.x;
      const reach = Math.max(1, Math.hypot(dx, dz));
      curvatureWanted = (2 * Math.sin(Math.atan2(leftward, along))) / reach;
      const isReachable = Math.abs(curvatureWanted) <= maxCurvature * 0.9;
      if (isReachable || extra >= 40) break;
    }
    const wanted = Math.max(-lock, Math.min(lock, Math.atan(curvatureWanted * c.wheelbase)));
    // A steering wheel turns at a finite rate.
    c.steer += Math.max(-2.5 * dt, Math.min(2.5 * dt, wanted - c.steer));
    const curvature = Math.tan(c.steer) / c.wheelbase;
    c.yaw += c.speed * curvature * dt;
    c.rear.addScaledVector(new Vector3(Math.sin(c.yaw), 0, Math.cos(c.yaw)), c.speed * dt);
    if (isBike) {
      const lean = Math.atan((c.speed * c.speed * curvature) / GRAVITY);
      const target = Math.max(-MAX_LEAN, Math.min(MAX_LEAN, lean));
      c.lean += (target - c.lean) * Math.min(1, dt * 6);
    }
    return c.rear.clone().addScaledVector(new Vector3(Math.sin(c.yaw), 0, Math.cos(c.yaw)), c.wheelbase / 2);
  }

  /**
   * The speed to be at now so the turn at the end of this road can be driven: a sharp turn wants
   * about 15–20 km/h at the junction (lateral grip ~2.5 m/s², radius from the turn's angle), braked
   * for comfortably (2.5 m/s²) from wherever the car is. Straight on: no limit.
   */
  private cornerSpeed(graph: RoadGraph, c: AiCar): number {
    const left = c.seg.length - c.s;
    // Still on the way out of the turn just made: no faster than through its arc.
    const behind = c.turned?.path;
    const isLeavingArc = behind && c.turned?.to === c.seg && c.turned.toDir === c.dir && c.s < behind.arcEnd;
    const outOfArc = isLeavingArc ? turnKeepSpeed(behind.radius) : Number.POSITIVE_INFINITY;
    const isFar = left > 60;
    if (isFar) return outOfArc;
    // Into the turn ahead: at its pace by the start of its arc (第34条: 徐行), braked for from before.
    const path = c.turn?.path;
    const toArc = path ? left + path.arcStart : 0;
    const intoArc = path
      ? Math.sqrt(turnKeepSpeed(path.radius) ** 2 + 2 * TURN_BRAKE * Math.max(0, toArc))
      : Number.POSITIVE_INFINITY;
    return Math.min(outOfArc, intoArc, this.junctionSpeed(graph, c, left));
  }

  /** cornerSpeed's look at the junction ahead from its angle (as before the turning arcs). */
  private junctionSpeed(graph: RoadGraph, c: AiCar, left: number): number {
    const next = this.peekNext(graph, c);
    // No way on: a traffic car goes on to the end at walking pace, where advance() stands it, turns it
    // round after 25 s or lets it leave out of view. Why not 2 m short (as before, #186): advance()
    // never ran there, and the car and the queue behind it stood for good (46 % of the long stands at
    // 高円寺南, 66 % at 銀座). Why not an adopted car (a rider, a bus): its pilot decides at the end,
    // and it never leaves by itself; it stands 2 m short as before.
    if (!next && c.pilot) return Math.sqrt(2 * 2.5 * Math.max(0, left - 2));
    if (!next) return Math.max(DEAD_END_CREEP, Math.sqrt(2 * 2.5 * Math.max(0, left)));
    // The whole turn: the way in, and the way out 12 m past the junction (short pieces included).
    const end = this.lanePoint(graph, c.seg, c.dir, c.seg.length).dir;
    const out = this.aheadPose(graph, c, left + 12).dir;
    const angle = Math.acos(Math.max(-1, Math.min(1, end.dot(out))));
    if (angle < 0.3) return Number.POSITIVE_INFINITY;
    const radius = Math.max(5, 12 / angle);
    const atTurn = Math.max(3.5, Math.sqrt(2.5 * radius));
    return Math.sqrt(atTurn * atTurn + 2 * 2.5 * Math.max(0, left - 3));
  }

  /**
   * On the expressway: no faster than its curves ahead allow (2.5 m/s² sideways, braking at
   * 2 m/s²), from the turn of its lane over each 15 m of the next 120 m. Why not cornerSpeed: a
   * chunk bends in many small kinks along its length, not at its end.
   */
  private bendSpeed(graph: RoadGraph, c: AiCar): number {
    let v = Number.POSITIVE_INFINITY;
    let before = this.aheadPose(graph, c, 0).dir;
    for (let d = 15; d <= 120; d += 15) {
      const after = this.aheadPose(graph, c, d).dir;
      const turn = Math.acos(Math.max(-1, Math.min(1, before.dot(after))));
      before = after;
      if (turn < 1e-3) continue;
      const vBend = Math.sqrt(2.5 * (15 / turn));
      v = Math.min(v, Math.sqrt(vBend * vBend + 2 * 2 * Math.max(0, d - 15)));
    }
    return v;
  }

  /**
   * The point to steer for `metres` ahead of where the car is along its route (into the next road):
   * the lane centre, or on a turn's path (planTurn) `metres` on along the path from where the car is
   * on it. Why along the path from the car and not by its place along the road (`c.s`): rounding the
   * corner its place on the road it is leaving stops short of the node, then jumps on the next road,
   * and a target read from it sat a metre ahead of the car on the arc, then past the arc's end.
   */
  private ahead(graph: RoadGraph, c: AiCar, metres: number, turn: TurnFrame | null = null): Vector3 {
    if (!turn) return this.aheadPose(graph, c, metres).pos;
    const l = turn.at + metres;
    const isShortOfPath = l < 0;
    if (isShortOfPath) return this.aheadPose(graph, c, metres).pos;
    const isOnPath = l <= turn.path.total;
    if (isOnPath) return this.shifted(c, metres, pointOnTurn(turn.path, l), turn.onLine).pos;
    // Past the path's end: on along the lane of the road it rejoins, by the route.
    return this.aheadPose(graph, c, turn.toNode + turn.path.end + (l - turn.path.total)).pos;
  }

  /**
   * The turn's path the car is on or coming up to (the one just made while it is still on it, else the
   * one at the end of this road), and how far along it the car is (m; − still short of its start);
   * null: none, or a car not placed yet.
   */
  private turnFrame(c: AiCar, centre: Vector3): TurnFrame | null {
    const isPlaced = Number.isFinite(centre.x);
    if (!isPlaced) return null;
    const behind = c.turned;
    const isLeaving = behind?.path && behind.to === c.seg && behind.toDir === c.dir && c.s <= behind.path.end;
    if (isLeaving && behind?.path) {
      return { path: behind.path, at: alongTurn(behind.path, centre), toNode: -c.s, onLine: behind.onLine };
    }
    const ahead = c.turn;
    const isComing = ahead?.path && ahead.from === c.seg && ahead.fromDir === c.dir;
    if (!isComing || !ahead?.path) return null;
    const toNode = c.seg.length - c.s;
    const isShort = -toNode < ahead.path.start;
    const at = isShort ? -toNode - ahead.path.start : alongTurn(ahead.path, centre);
    return { path: ahead.path, at, toNode, onLine: ahead.onLine };
  }

  /** Lane point and direction `metres` ahead along the route, through as many roads as it takes. */
  private aheadPose(graph: RoadGraph, c: AiCar, metres: number): { pos: Vector3; dir: Vector3 } {
    let s = c.s + metres;
    let seg = c.seg;
    let dir = c.dir;
    for (let k = 0; s > seg.length && k < 8; k++) {
      const next = this.upcoming(graph, c, k);
      if (!next) {
        s = seg.length;
        break;
      }
      s -= seg.length;
      seg = next.seg;
      dir = next.dir;
    }
    const isSameRun = runOf(seg) !== null && runOf(seg) === runOf(c.seg);
    return this.shifted(
      c,
      metres,
      this.lanePoint(graph, seg, dir, Math.min(s, seg.length), isSameRun ? c.xwLane : 0),
    );
  }

  /**
   * The car's turn at the end of this road into the road it has chosen next (TurnPath, trafficTurn.ts),
   * worked out once as the junction comes within TURN_LOOK and kept until it gets there. Streets only.
   * It reads the road chosen next only if it has been chosen already (look() and cornerSpeed choose
   * it well before): choosing here would draw from the car's random state sooner than before.
   */
  private planTurn(graph: RoadGraph, c: AiCar): void {
    const next = c.route[0];
    const isNear = c.seg.length - c.s <= TURN_LOOK;
    const isStreet = runOf(c.seg) === null && next !== undefined && runOf(next.seg) === null;
    // A rider at the left edge (a bicycle, PR B1) only with lines of its own to lay a left turn along
    // (CarPilot.turnLine, PR B3), and only its left turns (below).
    const isKerbRider = c.kerbRider !== null;
    const line = isKerbRider ? (c.pilot?.turnLine?.bind(c.pilot) ?? null) : null;
    const isRiderWithoutLine = isKerbRider && line === null;
    if (!isNear || !isStreet || !next || isRiderWithoutLine) {
      c.turn = null;
      return;
    }
    const t = c.turn;
    const isKept = t && t.from === c.seg && t.fromDir === c.dir && t.to === next.seg && t.toDir === next.dir;
    if (isKept) return;
    const end = this.lanePoint(graph, c.seg, c.dir, c.seg.length);
    const node = graph
      .sample(c.seg, c.dir === 1 ? c.seg.length : 0)
      .pos.clone()
      .setY(0);
    const into = this.turnRoad(graph, c.seg, c.dir, true, line);
    const out = this.turnRoad(graph, next.seg, next.dir, false, line);
    const kind = c.vehicle?.kind;
    const isBike = kind === "motorbike" || kind === "bicycle";
    const vehicle = {
      wheelbase: c.wheelbase,
      width: c.vehicle?.width ?? 1.84,
      half: c.half,
      lock: isBike ? MAX_STEER_BIKE : MAX_STEER,
      isLarge: isHeavyKind(kind),
      hugsKerb: line !== null,
    };
    const outDir = this.lanePoint(graph, next.seg, next.dir, 0).dir;
    const path = turnPath(node, end.dir, outDir, into, out, vehicle);
    // A rider turning right keeps no path, as before: one would pull it out to the centre line, and a
    // bicycle turns right in two stages (第34条第3項), which is its owner's to drive.
    const isRiderRight = line !== null && path?.kind !== "left";
    const kept = isRiderRight ? null : path;
    c.turn = {
      from: c.seg,
      fromDir: c.dir,
      to: next.seg,
      toDir: next.dir,
      path: kept,
      onLine: line !== null,
    };
  }

  /**
   * A road as a turn reads it: its lane, its half carriageway, and its lane points from the node; with
   * `line` (CarPilot.turnLine), its lane is that line instead, and its points are moved onto it.
   */
  private turnRoad(
    graph: RoadGraph,
    seg: Segment,
    dir: 1 | -1,
    isApproach: boolean,
    line: ((seg: Segment) => number) | null = null,
  ): TurnRoad {
    const lane = laneCentreOffset(seg, 0, 1);
    const offset = line ? line(seg) : lane;
    const off = offset - lane;
    return {
      offset,
      half: carriagewayWidth(seg) / 2,
      oneway: seg.oneway !== 0,
      room: seg.length,
      lane: (m) => {
        const at = this.lanePoint(graph, seg, dir, isApproach ? seg.length - m : m);
        if (off !== 0) at.pos.add(leftOf(at.dir, off, this.tmpShift));
        return at;
      },
    };
  }

  /**
   * The movement it makes at the end of this road, by the road it has chosen next. Only that next
   * road is looked at: in a junction box of several nodes the real turn may come one link later,
   * and reading it as through is the safe side (an arrow for a turn does not let it go).
   */
  private movementAt(graph: RoadGraph, c: AiCar): Movement {
    const next = this.peekNext(graph, c);
    if (!next) return "through";
    const tIn = this.lanePoint(graph, c.seg, c.dir, c.seg.length).dir;
    const tOut = this.lanePoint(graph, next.seg, next.dir, 0).dir;
    return movementOf(tIn, tOut);
  }

  /**
   * A signal's stop line on the road after this one, its distance counted from the car. Why look
   * past the end of the road: a 単路 crossing's stop line can stand a metre into its segment, and a
   * car that only saw it on arriving there would be too close to stop for a red.
   */
  private signalOnward(graph: RoadGraph, c: AiCar): { approach: Approach; dist: number } | null {
    const onward = this.peekNext(graph, c);
    if (!onward || !this.control) return null;
    return this.control.nextStop(onward.seg, onward.dir, -(c.seg.length - c.s), isSignal);
  }

  /** The road it will take at the end of this one (chosen once, kept until it gets there). */
  private peekNext(graph: RoadGraph, c: AiCar): { seg: Segment; dir: 1 | -1 } | null {
    return this.upcoming(graph, c, 0);
  }

  /** The road `k` steps after this one (0: the next), chosen ahead and kept until reached. */
  private upcoming(graph: RoadGraph, c: AiCar, k: number): { seg: Segment; dir: 1 | -1 } | null {
    while (c.route.length <= k) {
      const last = c.route.at(-1) ?? { seg: c.seg, dir: c.dir };
      const endNode = last.dir === 1 ? last.seg.to : last.seg.from;
      const options = this.exitsAfter(graph, last.seg, last.dir);
      const isNoWayOn = options.length === 0 && !c.pilot;
      if (isNoWayOn) return null;
      // On the expressway, not into a dead end of the loaded decks (a portal, an unjoined end).
      const reach = this.reach;
      const onward = reach ? options.filter((seg) => reach.has(seg.id)) : options;
      if (onward.length > 0) options.splice(0, options.length, ...onward);
      // An adopted car goes where its pilot says, and draws nothing from its random state.
      if (c.pilot) {
        const step = c.pilot.next(graph, last, endNode, options);
        const isJoined = step !== null && (step.dir === 1 ? step.seg.from : step.seg.to) === endNode;
        if (!isJoined) return null;
        c.route.push({ seg: step.seg, dir: step.dir });
        continue;
      }
      // Not into a road that ends with no way on (mostly a short stub at a z16 tile seam) while another
      // exit leads on: junctionSpeed stops a car 2 m short of such an end, short of advance()'s dead
      // end, and it stands in the lane with a queue behind it. Why not let it creep on to the end
      // instead: the dead end then turns it round after 25 s against a one-way street, unchecked
      // where it is in view. Why one road ahead and not more: the next choice looks again.
      const leadsOn = (road: Segment) =>
        this.exitsAfter(graph, road, road.from === endNode ? 1 : -1).length > 0;
      const through = options.filter(leadsOn);
      const hasThrough = through.length > 0;
      const open = hasThrough ? through : options;
      // A bus or lorry keeps to the streets it may appear on (spawn(): WIDE_ROAD_M or wider), and
      // takes a narrower one only where no other road leads on (a wide stub does not count: it would
      // stand there). Why the streets only: an on-ramp (4.75 m) and a two-lane main line (8.5 m) are
      // narrower too, and it drives them. Why not 4 m: a 4.3 m two-way street has no room for a 2.49 m
      // body on its side of the centre line either.
      const isHeavy = isHeavyKind(c.vehicle?.kind);
      const isRoomy = (road: Segment) => classOf(road.line) !== "street" || road.line.width >= WIDE_ROAD_M;
      const roomy = isHeavy ? open.filter(isRoomy) : open;
      const hasRoomy = roomy.length > 0;
      const pool = hasRoomy ? roomy : open;
      c.serial = (c.serial * 1103515245 + 12345) >>> 0;
      // The high bits pick: the product passes 2^53 and loses its low bits, so `serial % 2` and `% 4`
      // were all but always 0 (every car took the same exit). Why not an exact step (Math.imul): it
      // would change every car's random state (tests/trafficTrace.test.ts fixes it, the cruise reads
      // it), and an exact power-of-two LCG's low bit still alternates draw by draw.
      const seg = pool[(c.serial >>> 16) % pool.length];
      c.route.push({ seg, dir: seg.from === endNode ? 1 : -1 });
    }
    return c.route[k];
  }

  /**
   * The roads a car may take at the end of `seg` driven in `dir` (a one-way road only its way). Not
   * back the way it came: on a dual carriageway the other one-way line can be the only exit, a
   * hairpin no car drives at a junction (more than 120°: a dead end for it instead).
   */
  private exitsAfter(graph: RoadGraph, seg: Segment, dir: 1 | -1): Segment[] {
    const endNode = dir === 1 ? seg.to : seg.from;
    const arriving = this.lanePoint(graph, seg, dir, seg.length).dir;
    return graph.exits(endNode, seg.id).filter((next) => {
      const nextDir: 1 | -1 = next.from === endNode ? 1 : -1;
      return this.lanePoint(graph, next, nextDir, 0).dir.dot(arriving) > -0.5;
    });
  }

  /**
   * Virtual obstacle at the next stop line: red/yellow signals (unless too close to stop, as
   * 施行令 第2条 allows on yellow), and 一時停止 and 赤色の灯火の点滅 (施行令第2条: 停止位置において
   * 一時停止), released after a full stop.
   */
  private stopGap(graph: RoadGraph, c: AiCar, dt: number): number {
    if (!this.control) return Infinity;
    const here = this.control.nextStop(c.seg, c.dir, c.s);
    const next = here ?? this.signalOnward(graph, c);
    if (!next) return Infinity;
    const { approach, dist } = next;
    if (approach.kind === "rail") return this.railGap(c, approach, dist, dt);
    if (approach.kind === "signal") {
      // On the next road the turn that matters is one road later: read it as through (the safe
      // side, an arrow for a turn does not let it go).
      const movement = here ? this.movementAt(graph, c) : "through";
      const permission = this.control.permits(approach, movement);
      const canStop = dist > (c.speed * c.speed) / (2 * COMFORT_DECEL);
      // Anything short of `go` (黄, 赤 without an arrow its way, an unconfirmed 転回) stops it when it
      // can; 赤の点滅 (fullStop) stops it at the line and then lets it on, as a 一時停止 sign does (below).
      const action = driverAction(permission, canStop);
      if (action === "go") return Infinity;
      if (action === "stop") return dist + STOP_LINE_GAP;
    }
    if (c.served === approach.id) return Infinity;
    // Standing at the line: its front halts 0.25 m + its half short of the line's "car" (STOP_LINE_GAP),
    // so a long body stands farther back (a bus 5.75 m). Why not 3 m for all (#186): a bus or lorry
    // never got within it and stood at the sign for good (12 % of the long stands at 銀座).
    const isStanding = dist < c.half + 0.75 && c.speed < 0.2;
    c.waited = isStanding ? c.waited + dt : 0;
    // After the stop, on only when no crossing traffic is coming into the junction — at 赤の点滅 the
    // crossing road usually flashes 黄 (it goes on with care and does not stop), as the autopilot's
    // mustYield waits for it; at a 一時停止 sign the same (第43条「交差道路を通行する車両等の進行妨害
    // をしてはならない」). Why the sign too (2026-12, looking into 三原橋): its rule was the stop, then
    // on whatever came along the crossing road, the player's car included.
    const isYielding = this.isCrossingTrafficComing(graph, c, approach.node, approach.travel);
    if (c.waited > 1.2 && !isYielding) {
      c.served = approach.id;
      c.waited = 0;
      return Infinity;
    }
    return dist + STOP_LINE_GAP;
  }

  /**
   * The stop before a 踏切 (第33条): held at the line while the crossing is barred (警報・遮断, and
   * until the arms are up again, 第2項); else the stop and look of 第1項, then on once the room beyond
   * is clear (第50条第2項) and the alarm is not about to start (RAIL_START_MARGIN_S). Once on its way it
   * carries on: a car between the line and the rails when the alarm starts clears the crossing.
   */
  private railGap(c: AiCar, approach: Approach, dist: number, dt: number): number {
    if (c.served === approach.id) return Infinity;
    const control = this.control as TrafficControl;
    const state = control.railState(approach);
    const isStanding = dist < c.half + 0.75 && c.speed < 0.2;
    c.waited = isStanding && !state.isBarred ? c.waited + dt : 0;
    const crossing = approach.rail;
    const others = [
      ...this.cars.filter((o) => o !== c).map((o) => ({ position: o.object.position, speed: o.speed })),
      ...(this.lastPlayer ? [{ position: this.lastPlayer, speed: this.lastPlayerSpeed }] : []),
    ];
    const hasRoom = crossing === null || !isRoomBeyondBlocked(crossing, approach.travel, c.half * 2, others);
    const isClear = c.waited > 1.2 && hasRoom && state.untilAlarm > RAIL_START_MARGIN_S;
    if (isClear) {
      c.served = approach.id;
      c.waited = 0;
      return Infinity;
    }
    return dist + STOP_LINE_GAP;
  }

  /**
   * Whether another car, or the player's car, is driving into the junction at `node` across `travel`
   * (within 35 m of it, moving, heading toward it, more than 45° off this car's way): the traffic a
   * car lets by after its stop at 赤の点滅 or a 一時停止 sign. Why the player's car too: the autopilot
   * (and the player) drive it on the priority road like any car, and the traffic list leaves it out.
   */
  private isCrossingTrafficComing(graph: RoadGraph, c: AiCar, node: Vector3, travel: Vector3): boolean {
    const isComingAcross = (pos: Vector3, dir: Vector3) => {
      const dx = node.x - pos.x;
      const dz = node.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 35 || d < 1) return false;
      const isComing = (dx * dir.x + dz * dir.z) / d > 0.5;
      const isAcross = Math.abs(dir.x * travel.x + dir.z * travel.z) < Math.SQRT1_2;
      return isComing && isAcross;
    };
    const player = this.lastPlayer;
    const forward = this.lastPlayerForward;
    const isPlayerComing =
      player !== null && forward !== null && this.lastPlayerSpeed >= 1.5 && isComingAcross(player, forward);
    if (isPlayerComing) return true;
    return this.cars.some((o) => {
      if (o === c || o.speed < 1.5) return false;
      return isComingAcross(o.object.position, this.lanePoint(graph, o.seg, o.dir, o.s).dir);
    });
  }

  /** A put-back held off near the player's car (drive): traffic_car_put_back_held. */
  private notePutBackHeld(c: AiCar, lane: Vector3, offLane: number): void {
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const player = this.lastPlayer;
    log("traffic_car_put_back_held", {
      carId: c.id,
      segId: c.seg.id,
      sM: r1(c.s),
      offLaneM: r1(offLane),
      playerDistM: player ? r1(Math.hypot(lane.x - player.x, lane.z - player.z)) : null,
    });
  }

  /**
   * A car put back on its lane (drive's isAdrift), already placed before: traffic_car_put_back,
   * with the road it had chosen next (only if chosen already: choosing here would draw from its
   * random state and change the road it takes).
   */
  private notePutBack(graph: RoadGraph, c: AiCar, centre: Vector3, lane: Vector3, offLane: number): void {
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const next = c.route[0] ?? null;
    let turnDeg: number | null = null;
    let nextOffM: number | null = null;
    if (next) {
      const tIn = this.lanePoint(graph, c.seg, c.dir, c.seg.length).dir;
      const tOut = this.lanePoint(graph, next.seg, next.dir, 0).dir;
      turnDeg = r1((Math.atan2(leftOf(tIn, 1).dot(tOut), tIn.dot(tOut)) * 180) / Math.PI);
      const along = graph.nearestOn(next.seg, centre).s;
      const onNext = this.lanePoint(
        graph,
        next.seg,
        next.dir,
        next.dir === 1 ? along : next.seg.length - along,
      );
      nextOffM = r1(Math.hypot(centre.x - onNext.pos.x, centre.z - onNext.pos.z));
    }
    const player = this.lastPlayer;
    log("traffic_car_put_back", {
      carId: c.id,
      segId: c.seg.id,
      sM: r1(c.s),
      segLengthM: r1(c.seg.length),
      offLaneM: r1(offLane),
      isSeen: this.isSeen(centre),
      playerDistM: player ? r1(Math.hypot(lane.x - player.x, lane.z - player.z)) : null,
      nextSegId: next?.seg.id ?? null,
      turnDeg,
      nextOffM,
      sinceGraphS: this.graphAt === null ? null : r1(this.time - this.graphAt),
      sinceShoveS: c.shovedAt === null ? null : r1(this.time - c.shovedAt),
    });
    c.putBackAt = this.time;
  }

  /**
   * The look ahead in this lane: the gap to the nearest obstacle (other cars, the player), and how
   * far ahead the player's car is when it is taken in (null: not). Two looks, the nearer counts:
   * the straight band along the lane's tangent at the car (as before), and the lane itself on
   * ahead along the roads chosen (lanePath). It records nothing (follow() records what it found, so
   * a QA tool calling it does not move the logged values), but lanePath picks the roads ahead
   * (upcoming()) as far as it looks: the car's random state moves on sooner than before (the same
   * roads, picked earlier), from a QA tool's call too.
   *
   * Why the lane too: 東京駅南口's piece bends about 20° past its first 20 m, and the band from
   * before the bend missed the car standing 12 m past it until 5 m off (D3, 4 runs in 5).
   * Why not the lane alone: a car only the band catches (beyond the far side of a turn) would no
   * longer be stopped for; taking fewer obstacles in is not D3's to change.
   */
  private look(
    graph: RoadGraph,
    c: AiCar,
    pos: Vector3,
    dir: Vector3,
    player: Vector3,
    pf: Vector3,
    ps: number,
    /** What kerbLook decided on the riders at the left edge this frame (null: none about). */
    kerb: KerbStep | null = null,
  ): { gap: number; playerAhead: number | null; facing: AiCar | null; holder: AiCar | null } {
    let gap = Infinity;
    const y = c.ground + 0.86;
    const standstill = 4.75 + c.half;
    const a = Math.min(c.decel, COMFORT_DECEL);
    const reach = Math.max(standstill + 18, standstill + (c.speed * c.speed) / (2 * a) + c.speed * 0.1);
    const path = this.lanePath(graph, c, reach);
    // Distances on the line from where the car itself is on it, not from its place along the lane
    // (`c.s`): rounding a corner the car runs ahead of that place, and the gap read from it was
    // metres long (T-b3: 10 m read, 5.6 m there). Why not the car's centre for the band too: the
    // band is kept as it was.
    // A car just spawned has no centre yet (its object stands at the origin until drive() places it).
    const isPlaced = Number.isFinite(c.rear.x);
    const selfAt = isPlaced ? Math.max(0, placeOnRoute(path, c.object.position, 0, reach)?.at ?? 0) : 0;
    // A street car out for a rider at the left edge, its body not back yet (outForRider): the band
    // reaches right as far as its body is right of its pose, except for one facing it (heading more
    // than 120° off its way). kerb.shift comes back at SHIFT_RATE, the body only as the car goes on,
    // and the band about the shift lost what stood right of it in the body's way (a pass turned to a
    // follow, done, or held where its body was: up to 0.60 m into the player's car standing 2.4 m
    // right). Why not only while kerbLook has a step: it goes idle once kerb.shift is back to 0 and
    // the rider is behind, the body still out (1.33 m out, 0.41 m into the player's car standing 20 m
    // past a bus). Why not any car with its body out (the fourth review's fix): a 10t truck or a bus
    // turning right has its centre inside its way round, over 1.05 m right of its pose; the band took
    // the oncoming car standing at the stop line of the road it turned into, that car's look took its
    // body in turn, and both stood for good (24 of their 44 right turns by 90° and 119° between 7.5 m
    // carriageways; main 0; fifth review, 2026-12-06). Kept to the body coming back after a rider,
    // what the reach is for; each of the three limits alone kept those corners as on main. Why not on
    // a turn's path (noteOutForRider): the same for a car turning just after a rider (not measured
    // apart). Why not one facing it: back from a bicycle on a two-way 5.5–6 m street, its body
    // 0.10–0.60 m out took the car standing in its own lane ahead the same way (52 of 2730 runs; main
    // 0). Why not the line (lanePath) too: it is laid without kerb.shift as before.
    const isOutForRider = this.outForRider.has(c);
    const bodyRight = isOutForRider ? this.bodyRightOf(c, pos, dir) : 0;
    const beyond = bodyRight > OUT_TOLERANCE ? bodyRight : 0;
    // Returns how far ahead the point is when it is taken in (null: not), for the player's case.
    // `rearBeyond`: how much farther its rear lies behind its centre than a sedan's (its half − 2.25 m),
    // taken off the distance read, since the standstill (4.75 m + own half) was set for a sedan ahead.
    // `way`: the band (from where, along which way; null: none) and the line on ahead with where the
    // car itself is on it (null: none). By default the band along the lane's tangent at the car's place
    // and the lane on ahead (lanePath).
    const lane: LookWay = {
      band: { origin: pos, dir },
      line: { points: path.points, cum: path.cum, selfAt },
    };
    // `isAgainst`: it faces this car (heading more than 120° off its way), and the band does not reach
    // `beyond` farther for it.
    const consider = (
      p: Vector3,
      width = 2.2,
      fleeing?: (along: Vector3) => boolean,
      rearBeyond = 0,
      way: LookWay = lane,
      isAgainst = false,
    ): number | null => {
      const { band, line } = way;
      const dx = p.x - pos.x;
      const dz = p.z - pos.z;
      let taken: number | null = null;
      if (band) {
        const bx = p.x - band.origin.x;
        const bz = p.z - band.origin.z;
        const ahead = bx * band.dir.x + bz * band.dir.z;
        const across = bx * band.dir.z - bz * band.dir.x;
        const lateral = Math.abs(across);
        // Not a car on the street under a viaduct, nor one on the deck over the street.
        const isSameLevel = Math.abs(p.y - y) < 3.5 + 0.15 * Math.abs(ahead);
        const reachRight = across < 0 && !isAgainst ? beyond : 0;
        const isInBand = ahead > 0 && lateral < width + reachRight && isSameLevel && !fleeing?.(band.dir);
        taken = isInBand ? ahead : null;
      }
      const isNear = Math.hypot(dx, dz) < reach + 10;
      const on = isNear && line ? placeOnRoute(line, p, 0, reach) : null;
      const lineEnd = line?.cum.at(-1) ?? 0;
      const selfAt = line?.selfAt ?? 0;
      // Off either end of the line (nearest at its first or last point, and further off than beside
      // it) is not beside it. At a bend point inside the line the nearest is the point itself for
      // all the wedge outside the bend, so there the distance, not the offset, is what must fit the
      // width. Why not drop every point whose distance is over its offset: that left the wedge
      // outside each bend unseen, and past two bends (東京駅南口's piece) the band missed it too.
      const isAtLineEnd = on !== null && (on.at <= 1e-6 || on.at >= lineEnd - 1e-6);
      const isOffLineEnd = on !== null && isAtLineEnd && on.dist > Math.abs(on.lateral) + 1e-6;
      const isOnLine =
        on !== null &&
        on.at > selfAt &&
        !isOffLineEnd &&
        on.dist < width &&
        Math.abs(p.y - y) < 3.5 + 0.15 * on.at &&
        !fleeing?.(on.dir);
      if (isOnLine && on) taken = taken === null ? on.at - selfAt : Math.min(taken, on.at - selfAt);
      if (taken !== null) gap = Math.min(gap, taken - rearBeyond);
      return taken;
    };
    // Each car by where its rear is: behind a bus (5.25 m half) the sedan's 7 m to the centre left the
    // sedan's front 0.5 m into the bus's rear, behind a 10t truck 1.2 m. Why not a standstill from
    // the two halves: the look returns one gap, the nearest of all it takes in, and the nearest by its
    // rear need not be the nearest by its centre. Why not also where the band and the line take it
    // in: they still look for its centre (a long vehicle just past a bend is taken in up to its half
    // late), as before.
    const ownHalfWidth = c.vehicle ? c.vehicle.width / 2 : 0.92;
    const againstWay = this.tmpBack.copy(dir).negate();
    const isRider = c.kerbRider !== null;
    // Whether a car with heading `forward` comes the other way (more than 120° off this car's way).
    const isComingAt = (forward: Vector3) => forward.x * againstWay.x + forward.z * againstWay.z > 0.5;
    // The band along this car's own line (pose: a rider's shifted line) and no lane on ahead: a rider
    // at the left edge measuring what it goes round or comes by (PR B3).
    const ownLine: LookWay = { band: { origin: pos, dir }, line: null };
    // From where this car's body is along the path it drives on (drivePath), no band: worked out once
    // and only for a rider and a car meeting near.
    let fromBody: LookWay | null = null;
    let nearestAgainst: AiCar | null = null;
    let nearestAgainstGap = Infinity;
    let nearestStanding: AiCar | null = null;
    let nearestStandingGap = Infinity;
    for (const o of this.cars) {
      if (o === c) continue;
      // A rider and a car coming the other way (PR B3): in the way only if their bodies would meet
      // going by (the two half widths and ONCOMING_RIDER_KEEP across), measured from where this one's
      // body is along the path it drives (fromBody: its turn's arc, its owner's line).
      // Why not the band's 2.2 m: on a 4.3 m two-way street a car stopped face to face 5.7 m short of a
      // rider gone out round someone on foot, and the rider stopped for the car, both for good (the
      // band takes in anything ahead in it, whichever way it goes, and is a car's width either side).
      // Why not the band at the pose and the lane's line: a saloon's arc into a 4.3 m street swept the
      // street's mouth 2.7–3 m off its lanes' line, and a rider coming out of the street from the
      // piece beyond (turnInWait does not see one there) was let be until they overlapped (Node: 3 runs
      // of 38 in 20 m pieces; the 8 t truck at 高円寺南, −0.8 to −1.3 m); the lane's line is also the
      // traffic's lane centre, 0.8 m right of a rider's line on a 4.3 m street.
      // Why not each body by its heading as well: a saloon just round into a 4.3 m street is still
      // 0.3 rad off its way, and it and the rider coming took each other in and stood face to face
      // 1–4 m apart for good.
      const isRiderMeeting = (isRider || o.kerbRider !== null) && this.isHeadedAlong(o, againstWay);
      if (isRiderMeeting) {
        const isNear = o.object.position.distanceTo(c.object.position) < reach + 10;
        if (!isNear) continue;
        const otherHalfWidth = o.vehicle ? o.vehicle.width / 2 : 0.92;
        const width = ownHalfWidth + otherHalfWidth + ONCOMING_RIDER_KEEP;
        fromBody ??= isPlaced ? { band: null, line: this.drivePath(graph, c, reach) } : lane;
        consider(o.object.position, width, undefined, 0, fromBody);
        continue;
      }
      // A car on a road the rider is not on nor taking (PR B3) is in its way only if its body, as it
      // lies across the rider's heading, would meet the rider's on its own line. Why not the band's
      // 2.2 m and the lane's line: a one-way stub of 12 m leaving the rider's node next to its 4.3 m
      // road (銀座, seg 947 by 1557) held a traffic car for good at its dead end 1.7 m right of the
      // rider's line, and the rider stood 5.7 m short of it to the end of the run (111 s at seg 1017).
      const isOffRiderWay =
        isRider && o.kerbRider === null && o.seg !== c.seg && !c.route.some((r) => r.seg === o.seg);
      if (isOffRiderWay) {
        const oYaw = o.object.rotation.y;
        const sinOff = Math.abs(Math.sin(oYaw) * dir.z - Math.cos(oYaw) * dir.x);
        const cosOff = Math.abs(Math.sin(oYaw) * dir.x + Math.cos(oYaw) * dir.z);
        const otherHalfWidth = o.vehicle ? o.vehicle.width / 2 : 0.92;
        const acrossHalf = sinOff * o.half + cosOff * otherHalfWidth;
        consider(o.object.position, ownHalfWidth + acrossHalf + ONCOMING_RIDER_KEEP, undefined, 0, ownLine);
        continue;
      }
      // A rider at the left edge it lets be or passes (kerbLook, by where the rider really is) is no
      // car in front. One it stays behind is taken in on its lane (laneSpot) however far left it
      // rides, as a bus pulled in at its stop is (PR F): the car waits behind it on the same line.
      if (kerb?.letBy.has(o)) continue;
      // A rider does not brake for a car overtaking it (faster than it by 1 m/s, its way): one that
      // just went by would be the car in front until it was gone. A standing queue is taken in.
      const isPasser = c.kerbRider !== null && o.kerbRider === null && o.speed > c.speed + 1;
      const fleeing = isPasser ? (along: Vector3) => this.isHeadedAlong(o, along) : undefined;
      // Why not a closure made at each look for the heading's test: the grid of streets
      // (tests/bicycles.test.ts) ran 1.35–1.38 s with it, 1.33–1.37 s with it written out (5 runs each).
      const isFacing = Math.sin(o.yaw) * dir.x + Math.cos(o.yaw) * dir.z < -0.5;
      const isAgainst = beyond > 0 && isFacing;
      const taken = consider(this.laneSpot(o), 2.2, fleeing, o.half - 2.25, lane, isAgainst);
      const isAtRest = o.speed < 0.2 && o.backing === null;
      const isStanding = taken !== null && !isRider && o.kerbRider === null && isAtRest;
      const isStandingAgainst = isStanding && isFacing;
      if (isStandingAgainst && taken - (o.half - 2.25) < nearestAgainstGap) {
        nearestAgainst = o;
        nearestAgainstGap = taken - (o.half - 2.25);
      }
      if (isStanding && taken - (o.half - 2.25) < nearestStandingGap) {
        nearestStanding = o;
        nearestStandingGap = taken - (o.half - 2.25);
      }
    }
    // A rider a too-late follow drops back from is the car in front with its centre behind this car's
    // too (the band and the line only take in what is ahead of the centre).
    const back = kerb?.dropBack;
    if (back) gap = Math.min(gap, back.ahead - (back.half - 2.25));
    // Kerbside parked cars only block when they actually sit in this lane. A rider at the left edge
    // measures them along its own line only (PR B3): its owner moves it out round one, and the lane's
    // line took in a car parked 1.1 m in from the edge of a street of 7 m or less however far out the
    // rider went (it stood 5.7 m short of it, 83 s).
    for (const p of this.parked) consider(p.object.position, 0.9, undefined, 0, isRider ? ownLine : lane);
    this.extraObstacles.forEach((p, i) => {
      const forward = this.extraObstacleForwards[i] ?? null;
      const isMeeting = isRider && forward !== null && isComingAt(forward);
      if (isMeeting)
        consider(p, ownHalfWidth + PLAYER_HALF_WIDTH + ONCOMING_RIDER_KEEP, undefined, 0, ownLine);
      else consider(p);
    });
    // Yield to the player unless they are clearly driving away ahead of us (along the band, or
    // along the lane where the player is on it). A rider meets the player's car coming the other way
    // as it meets a traffic car (above): a car keeping to the middle of a 4.3 m street and a rider
    // stood face to face 0.5 m apart for good (104 s) when the band took it in.
    const isPlayerFleeing = (along: Vector3) => ps > c.speed + 2 && pf.dot(along) > 0.8;
    const isPlayerMeeting = isRider && isComingAt(pf);
    const playerSeen = isPlayerMeeting
      ? consider(player, ownHalfWidth + PLAYER_HALF_WIDTH + ONCOMING_RIDER_KEEP, isPlayerFleeing, 0, ownLine)
      : consider(player, 2.2, isPlayerFleeing, 0, lane, beyond > 0 && pf.dot(dir) < -0.5);
    const across = isRider || !isPlaced ? null : this.playerAcross(graph, c, player, pf, isPlayerFleeing);
    if (across !== null) gap = Math.min(gap, across);
    const playerAhead = playerSeen === null ? across : Math.min(playerSeen, across ?? Infinity);
    gap = Math.min(gap, this.rightTurnWait(graph, c), this.turnInWait(graph, c));
    gap = Math.min(gap, this.entryWait(graph, c, player, pf, ps));
    if (!isRider) gap = Math.min(gap, this.riderYieldWait(graph, c), this.singleFileWait(graph, c, reach));
    // The car coming the other way that stands nearest in its way, when it is what holds it (#186).
    const facing = nearestAgainst !== null && nearestAgainstGap <= gap + 1e-6 ? nearestAgainst : null;
    // The standing car that holds it, whichever way that one heads (a knot when it holds that one too).
    const holder = nearestStanding !== null && nearestStandingGap <= gap + 1e-6 ? nearestStanding : null;
    return { gap, playerAhead, facing, holder };
  }

  /**
   * Where a traffic car waits before driving into a single-file street (singleFile.ts, #194): route
   * distance from its centre to a stop line at the mouth of the run it would enter (Infinity: it need
   * not wait). Each run it enters along the roads it has chosen (`route`, laid as far as the look's
   * `reach` by lanePath, and on through the runs there as far as SINGLE_FILE_CHAIN_M) is claimed for
   * the way it goes once no car is in it, nor has claimed it, going the other way, nor came earlier
   * to wait at its other mouth (isOpposed); until then the car stands at the mouth (`mouthWait`). Runs joined on to the
   * first one (through a junction with no other road between) are claimed with it, all or none, so
   * that a car is not let into one only to meet a car coming out of the next. Claims are kept while
   * the run is still ahead on its route, and given up once inside it (being in it is the claim then)
   * or once the route no longer goes there.
   * Not for a rider (it goes by a car coming the other way: look's isRiderMeeting), nor for a car
   * under a pilot (its owner drives it; it counts as in a run all the same). Not while the street is
   * one-way at this hour (Segment.oneway), and not once the car could no longer stop short of the
   * mouth at its everyday braking: it is committed, and claims the run as it goes in.
   * In a run already, it takes another way on where there is one (turnFromTaken), or waits at its end
   * while nobody it waits for wants to come in there (isWaitingInsideSafe), at most INSIDE_WAIT_S; else it
   * goes on, claiming what it can, and a meeting is stepHeadOn's.
   * Who goes first when cars come up to both mouths at once: the first the frame's loop drives (the
   * traffic's order of its cars), as the claim is made at once and the other sees it in the same frame.
   */
  private singleFileWait(graph: RoadGraph, c: AiCar, reach: number): number {
    const runs = this.singleFile;
    if (c.pilot || runs.size === 0) {
      c.claims.length = 0;
      c.mouthWait = null;
      return Infinity;
    }
    // One-way at this hour, nobody comes the other way: at its end it waits as on any road.
    const here = c.seg.oneway === 0 ? (runs.get(c.seg) ?? null) : null;
    const isInside = here !== null;
    // The roads on through the runs it is coming to, chosen now (upcoming(): the same choices it would
    // make on getting there), so that runs joined end to end are claimed together. Why: laid only as
    // far as the look's reach, a car claimed the first run of a chain of 4.3 m streets and drove on into
    // the next one unclaimed from inside it (138 of 166 meetings in a run at 高円寺南 and 銀座, Node, 12
    // seeds), and two such cars met where the runs join and stood there for good.
    let ahead = c.seg.length - c.s;
    for (const step of c.route) ahead += step.seg.length;
    while (ahead < SINGLE_FILE_CHAIN_M) {
      const last = c.route.at(-1);
      const isInRuns = last ? runs.has(last.seg) : isInside;
      const step = isInRuns ? this.upcoming(graph, c, c.route.length) : null;
      if (step === null) break;
      ahead += step.seg.length;
    }
    const entriesNow = () => runEntries(runs, c.seg, c.seg.length - c.s, c.route);
    let entries = entriesNow();
    if (here && this.turnFromTaken(graph, c, entries[0], reach)) entries = entriesNow();
    const isGoingOn = (joined: readonly RunClaim[]) => {
      if (!here) return false;
      const isTired = c.mouthWait === null && c.goesOnUntil > this.time;
      if (isTired) return true;
      return !this.isWaitingInsideSafe(c, { run: here, heading: headingIn(here, c.seg, c.dir) }, joined);
    };
    const since = c.mouthWait?.since ?? this.time;
    const isWaitedOut = isInside && this.time - since > INSIDE_WAIT_S;
    if (isWaitedOut) {
      c.goesOnUntil = this.time + INSIDE_GO_ON_S;
      c.mouthWait = null;
    }
    const stopAt = stepSingleFile(c, entries, {
      reach,
      now: this.time,
      isGoingOn,
      isOpposed: (run, heading, from) => this.isOpposed(c, run, heading, from),
      lineAt: ({ step }) => waitLine(graph, c.seg, c.seg.length - c.s, c.route, step, 2 * c.half + 1),
      isCommitted: (line) => {
        const brakingM = (c.speed * c.speed) / (2 * Math.max(0.5, c.decel));
        return line - c.half - 0.25 < brakingM - 0.5;
      },
    });
    return stopAt === null ? Infinity : stopAt + STOP_LINE_GAP;
  }

  /**
   * In a run already, with the next one on its way taken by someone coming: another way on, where the
   * junction has one that is free. The traffic has nowhere to be: which road it takes is a draw anyway.
   * Only while it still has room to turn off. Returns whether it has chosen another.
   */
  private turnFromTaken(graph: RoadGraph, c: AiCar, mouth: RunEntry | undefined, reach: number): boolean {
    const isNear = mouth !== undefined && mouth.at < reach;
    if (!isNear || mouth.at < TURN_OFF_M || c.mouthWait !== null) return false;
    const isClaimed = c.claims.some((k) => k.run === mouth.run && k.heading === mouth.heading);
    if (isClaimed || !this.isOpposed(c, mouth.run, mouth.heading)) return false;
    const before = mouth.step === 0 ? { seg: c.seg, dir: c.dir } : c.route[mouth.step - 1];
    const node = before.dir === 1 ? before.seg.to : before.seg.from;
    const isHeavy = isHeavyKind(c.vehicle?.kind);
    const free = this.exitsAfter(graph, before.seg, before.dir).filter((seg) => {
      const dir: 1 | -1 = seg.from === node ? 1 : -1;
      const run = seg.oneway === 0 ? this.singleFile.get(seg) : undefined;
      const isTaken = run !== undefined && this.isOpposed(c, run, headingIn(run, seg, dir));
      const isRoomy = !isHeavy || seg.line.width >= WIDE_ROAD_M;
      return !isTaken && isRoomy && runOf(seg) === null && this.exitsAfter(graph, seg, dir).length > 0;
    });
    if (free.length === 0) return false;
    c.serial = (c.serial * 1103515245 + 12345) >>> 0;
    const seg = free[(c.serial >>> 16) % free.length];
    c.route.length = mouth.step;
    c.route.push({ seg, dir: seg.from === node ? 1 : -1 });
    return true;
  }

  /**
   * Whether `user`, in `here`, may stand at its end until the runs `ahead` are free: none of those holding
   * them against it wants `here` the other way. If one does, each would wait for the other for good: it
   * goes on, and the two that meet are stepHeadOn's.
   * Why wait there at all (as #237 did not): a car in a run went on into the next one whoever was in it,
   * which is how the pairs left at 西新宿 met (five minutes and more, 2026-12), and how a traffic car
   * met the autopilot that had claimed the street first.
   */
  private isWaitingInsideSafe(user: SingleFileUser, here: RunClaim, ahead: readonly RunClaim[]): boolean {
    const wantsHere = (o: SingleFileUser) => o.wants.some((k) => isOtherWay(k, here));
    const holds = (o: SingleFileUser, inRun: RunClaim | null) =>
      ahead.some(
        (e) =>
          (inRun !== null && isOtherWay(inRun, e)) ||
          o.claims.some((k) => isOtherWay(k, e)) ||
          (o.mouthWait?.runs.some((k) => isOtherWay(k, e)) ?? false),
      );
    const isCarComing = this.cars.some((o) => {
      if (o === user || !o.alive || !wantsHere(o)) return false;
      const run = this.singleFile.get(o.seg);
      return holds(o, run ? { run, heading: headingIn(run, o.seg, o.dir) } : null);
    });
    if (isCarComing) return false;
    return !this.singleFileGuests.some(
      ({ user: o }, i) => o !== null && o !== user && wantsHere(o) && holds(o, this.guestRuns[i] ?? null),
    );
  }

  /** The runs and who holds them, for the vehicles outside the traffic that drive themselves. */
  readonly singleFileBook: SingleFileBook = ((ai: TrafficAI) => ({
    get runs() {
      return ai.singleFile;
    },
    now: () => ai.time,
    isOpposed: (user: SingleFileUser, run: SingleFileRun, heading: 0 | 1, since: number) =>
      ai.isOpposed(user, run, heading, since),
    isWaitingInsideSafe: (user: SingleFileUser, here: RunClaim, ahead: readonly RunClaim[]) =>
      ai.isWaitingInsideSafe(user, here, ahead),
  }))(this);

  /**
   * Whether a car other than `c` (null: any) is in `run` heading for its other end, or has claimed it
   * that way, or has stood waiting to go in that way since before `since` (when `c` came to wait; now
   * for one not waiting): no car goes in heading for `heading` then. The vehicles outside the traffic
   * count the same way (singleFileGuests), one driven by hand by where it is or is about to go in. Riders at the left edge are no
   * such car (they go by one coming the other way). A car given up on a standoff (`stuck`) holds no
   * claim nor wait, only the run it is in.
   * Why the earlier wait: as each car through a run was followed by the next one claiming it, a car
   * at the other mouth was never let in (#255's measure at 高円寺南: a queue head waited 421 s).
   */
  private isOpposed(
    c: SingleFileUser | null,
    run: SingleFileRun,
    heading: 0 | 1,
    since = this.time,
  ): boolean {
    if (this.isMetIn(c, run, heading)) return true;
    const way: RunClaim = { run, heading };
    const goesFirst = (o: SingleFileUser) =>
      o.claims.some((k) => isOtherWay(k, way)) ||
      (o.mouthWait !== null && o.mouthWait.since < since && o.mouthWait.runs.some((k) => isOtherWay(k, way)));
    for (const o of this.cars) {
      const isCounted = o !== c && o.alive && o.kerbRider === null && !o.stuck;
      if (isCounted && goesFirst(o)) return true;
    }
    return this.singleFileGuests.some((g) => g.user !== null && g.user !== c && goesFirst(g.user));
  }

  /** Whether a vehicle other than `c` is in `run` (a guest: or about to go in) heading for its other end. */
  private isMetIn(c: SingleFileUser | null, run: SingleFileRun, heading: 0 | 1): boolean {
    for (const o of this.cars) {
      const isOther = o !== c && o.alive && o.kerbRider === null;
      if (!isOther || this.singleFile.get(o.seg) !== run) continue;
      if (headingIn(run, o.seg, o.dir) !== heading) return true;
    }
    return this.guestRuns.some((k, i) => {
      const isOther = this.singleFileGuests[i]?.user !== c || c === null;
      return isOther && k !== null && k.run === run && k.heading !== heading;
    });
  }

  /**
   * Where a rider at the left edge (or a car, below) coming out of its road onto a clearly wider one
   * waits (route distance from its centre, as a stop line: Infinity when it need not), 第36条第2項「交通整理の行なわれ
   * ていない交差点においては、…その通行している道路の幅員よりも交差道路の幅員が明らかに広いものであるとき
   * は、当該交差道路を通行する車両等の進行妨害をしてはならない」: its front at the wider road's
   * carriageway edge, while a vehicle on it coming toward the junction (a traffic car or the player's
   * car, moving) would get there within the time the rider takes from where it is to clear it
   * (ROADWAY_ENTRY_YIELD). Turning left, it waits for those coming its new way only (from its right);
   * going straight on, for both ways. Not at a junction with signals for it, not once its front is
   * past the edge (it is committed), and not for a rider turning right (two roads only, no crossing).
   * Why (PR B3, the round-5 review): a rider out of a 4.3 m street at 高円寺南 seg 2037 rode into the
   * 25 m road's lane as a saloon came along it at 27–38 km/h, and the saloon went by it 0.3 m off;
   * with a kerbside path (CarPilot.turnLine) it still turned out 0.04 m from such a car in Node.
   * Going straight on across a road neither clearly wider nor clearly narrower, it waits the same way
   * for whoever comes along it from its left (第36条第1項第1号「車両である場合にあつては、その通行
   * している道路と交差する道路を左方から進行してくる車両の進行妨害をしてはならない」). Why (#185): at
   * 高円寺南 a saloon came from the left of a rider on a 4.3 m one-way street (seg 1639 into 1637 at
   * 26 km/h), the rider took it in only once it was in front, and the two stood overlapped −0.59 m for
   * 30 s; the look measures a car on another road only by its body across the rider's own line.
   * Why not the vehicles outside the AI (extraObstacles): no speed is known for them here.
   * The traffic's own cars wait the same way for a clearly wider road (第36条第2項), turning right too
   * (for both ways, as straight on), their time to clear from their everyday acceleration. Why (三原橋,
   * 2026-12): a car out of a 4.3 m street drove across 晴海通り (32.5 m, no signals) at 15 km/h in
   * front of the autopilot, which its look took in only once it was across its own lane. Why not the
   * peers from the left (第36条第1項第1号) for cars too: not measured on the busy narrow grids where
   * the single-file waits run (#194); left as it was.
   */
  private entryWait(graph: RoadGraph, c: AiCar, player: Vector3, pf: Vector3, ps: number): number {
    const toEnd = c.seg.length - c.s;
    const near = this.entryWaitAt(graph, c, c, toEnd, c.route[0], player, pf, ps);
    if (near !== null) return near;
    // Nothing to yield to at the end of its road: at the end of the next one when that is near, its
    // stop line maybe still on this road. Why (三原橋, 2026-12): the 4.3 m street's last piece before
    // 晴海通り (seg 1406) is 10.2 m long, shorter than from the node to the wide road's carriageway
    // edge (11.31 m), so a car was past the edge (committed) as soon as it was on it, and on the piece
    // before (seg 1425) the wide road was not at its end; 44 of 553 such mouths in the loaded area.
    const via = c.route[0];
    const after = c.route[1];
    if (!via || !after || toEnd + via.seg.length > ENTRY_LOOK_M) return Infinity;
    return this.entryWaitAt(graph, c, via, toEnd + via.seg.length, after, player, pf, ps) ?? Infinity;
  }

  /**
   * entryWait at the end node of `on` (the car's road or the next on its route), `toNode` m on from
   * the car's centre, going on into `next`: null when no road there is one it yields to.
   */
  private entryWaitAt(
    graph: RoadGraph,
    c: AiCar,
    on: { seg: Segment; dir: 1 | -1 },
    toNode: number,
    next: { seg: Segment; dir: 1 | -1 } | undefined,
    player: Vector3,
    pf: Vector3,
    ps: number,
  ): number | null {
    // Far from the end of its road the stop line would not slow it yet (followTarget reads a gap
    // from standstill + 18 m on): nothing is worked out there.
    const isFar = toNode > ENTRY_LOOK_M;
    const isStreet = runOf(on.seg) === null && next !== undefined && runOf(next.seg) === null;
    if (isFar || !isStreet || !next) return Infinity;
    // From the road's start (0): one past its signal's stop line is at that signal still.
    const signal = this.control?.nextStop(
      on.seg,
      on.dir,
      0,
      (ap) => ap.kind === "signal" && ap.site === "junction",
    );
    if (signal) return Infinity;
    const tIn = this.lanePoint(graph, on.seg, on.dir, on.seg.length).dir;
    const tOut = this.lanePoint(graph, next.seg, next.dir, 0).dir;
    const movement = movementOf(tIn, tOut);
    const isRider = c.kerbRider !== null;
    if (movement === "right" && isRider) return Infinity;
    const endNode = on.dir === 1 ? on.seg.to : on.seg.from;
    const { widerBy, paceMps, marginS, reachM } = ROADWAY_ENTRY_YIELD.value;
    const ownWidth = on.seg.line.width;
    // The roads it would cross into and yields to, and the stop line: its front at the farthest of
    // their carriageway edges from the node, along its own way. Clearly wider ones (第36条第2項); going
    // straight on, also those neither clearly wider nor clearly narrower, for whoever comes along them
    // from its left (第36条第1項第1号, `fromLeft`).
    const crossing: Segment[] = [];
    const fromLeft: Segment[] = [];
    let edgeM = 0;
    for (const id of graph.nodes.get(endNode) ?? []) {
      const x = graph.segments[id];
      // Turning right, the road it turns into too: what comes along it from the right crosses its
      // way to the far side (三原橋: carId 20 turned right out of the 4.3 m street across 晴海通り).
      const isInto = x === next.seg && movement !== "right";
      const isOther = x !== undefined && x !== on.seg && !isInto;
      if (!isOther) continue;
      const isWider = x.line.width >= ownWidth * widerBy - 1e-9;
      const isNarrower = ownWidth >= x.line.width * widerBy - 1e-9;
      const isPeer = isRider && movement === "through" && !isWider && !isNarrower;
      if (!isWider && !isPeer) continue;
      (isWider ? crossing : fromLeft).push(x);
      const xDir = this.lanePoint(graph, x, x.to === endNode ? 1 : -1, x.length).dir;
      const sin = Math.abs(tIn.x * xDir.z - tIn.z * xDir.x);
      edgeM = Math.max(edgeM, carriagewayWidth(x) / 2 / Math.max(0.5, sin));
    }
    if (crossing.length === 0 && fromLeft.length === 0) return null;
    const toFront = toNode - edgeM;
    const isCommitted = toFront <= 0.5;
    if (isCommitted) return Infinity;
    const clearM = movement === "left" ? edgeM : 2 * edgeM;
    const runM = toFront + clearM + 2 * c.half;
    // A rider at its pace; a car pulling away at its everyday acceleration (from a rider's 2 m/s a
    // car out of a 4.3 m street would wait 21 s for anything within 100 m of a 32.5 m road).
    const runS = isRider
      ? runM / Math.max(c.speed, paceMps)
      : (Math.sqrt(c.speed * c.speed + 2 * c.accel * runM) - c.speed) / c.accel;
    const clearS = runS + marginS;
    // Coming its new way (turning left) or across its way (straight on, a car's right turn), toward
    // the node.
    const isInWay = (heading: Vector3) =>
      movement === "left"
        ? heading.x * tOut.x + heading.z * tOut.z > 0.5
        : Math.abs(heading.x * tIn.x + heading.z * tIn.z) < 0.7;
    const isComing = (toNodeM: number, speed: number) =>
      speed > 1 && toNodeM < reachM && toNodeM / speed < clearS;
    // Headed across from its left to its right (leftOf(tIn) is (tIn.z, −tIn.x)).
    const isLeftToRight = (heading: Vector3) => heading.x * tIn.z - heading.z * tIn.x < -0.5;
    for (const o of this.cars) {
      const isOnFromLeft = fromLeft.includes(o.seg);
      const isOnCrossing =
        o.alive && o !== c && o.kerbRider === null && (crossing.includes(o.seg) || isOnFromLeft);
      if (!isOnCrossing) continue;
      // Not one turning into the rider's own road (by the road it has chosen): it crosses no way of
      // the rider's, and the rider standing in the mouth for it was swept by its body (0.01 m into
      // it, a saloon into a 4.3 m street); it waits for a rider coming out instead (turnInWait).
      const isTowardNode = (o.dir === 1 ? o.seg.to : o.seg.from) === endNode;
      const isIntoRidersRoad = o.route[0]?.seg === on.seg;
      if (!isTowardNode || isIntoRidersRoad) continue;
      const oIn = this.lanePoint(graph, o.seg, o.dir, o.seg.length).dir;
      const isYieldedTo = !isOnFromLeft || isLeftToRight(oIn);
      if (isYieldedTo && isInWay(oIn) && isComing(o.seg.length - o.s, o.speed))
        return toFront + STOP_LINE_GAP;
    }
    // The player's car: on one of those roads (within its carriageway), heading for the node.
    const node = graph.sample(on.seg, on.dir === 1 ? on.seg.length : 0).pos;
    const toPlayer = Math.hypot(node.x - player.x, node.z - player.z);
    const isPlayerToward = (node.x - player.x) * pf.x + (node.z - player.z) * pf.z > 0;
    const isPlayerNear = toPlayer < reachM && isPlayerToward && isInWay(pf) && isComing(toPlayer, ps);
    const isOnRoad = (x: Segment) =>
      Math.abs(graph.nearestOn(x, player).lateral) < carriagewayWidth(x) / 2 + 1;
    const isPlayerOnCrossing =
      isPlayerNear && (crossing.some(isOnRoad) || (isLeftToRight(pf) && fromLeft.some(isOnRoad)));
    return isPlayerOnCrossing ? toFront + STOP_LINE_GAP : Infinity;
  }

  /**
   * Where a car (not a rider) waits at a junction without signals for a rider at the left edge coming
   * across its way (route distance from its centre, as a stop line: Infinity when it need not): its
   * front at the carriageway edge of the rider's road, while the rider, moving toward the junction on
   * that road, would get there within the time the car takes from where it is to clear the crossing
   * (2 m/s or faster) and ROADWAY_ENTRY_YIELD's margin, or is crossing in front of it now. The car
   * yields where the rider's road is clearly wider than its own (第36条第2項), and where neither is
   * clearly wider than the other, to a rider coming from its left (第36条第1項第1号「その通行している
   * 道路と交差する道路を左方から進行してくる車両の進行妨害をしてはならない」). Going straight on or turning
   * right; turning left, only for a rider coming along the clearly wider road it turns into, from its
   * right (it keeps to the near corner, away from any other rider's line). Not at
   * a junction with signals for it, and not once it could no longer stop short of the edge at its
   * everyday braking (it is committed).
   * Why (#185): the riders waited for a car from their left (entryWait) and for the wider road's
   * traffic, but a traffic car kept no 第36条: on a crossroads of 4.3 m streets a saloon at 30 km/h
   * coming from a rider's right drove on into it as it crossed (−1.4 m in Node), and the look took the
   * rider in only once it was in the band in front. Turning left out of a 2.5 m street into a 9 m road
   * (高円寺南, real map in Node) it pulled out in front of a rider coming along the 9 m road from its
   * right (−1.47 m, about 31 s). The mirror of entryWait: where the rider does not
   * wait for the car, the car waits for the rider, and never both.
   */
  private riderYieldWait(graph: RoadGraph, c: AiCar): number {
    const isFar = c.seg.length - c.s > ENTRY_LOOK_M;
    const next = c.route[0];
    const isStreet = runOf(c.seg) === null && next !== undefined && runOf(next.seg) === null;
    if (isFar || !isStreet || !next || this.kerbRiders.length === 0) return Infinity;
    const endNode = c.dir === 1 ? c.seg.to : c.seg.from;
    // The riders first: most junctions have none about. (One on the road it turns into is past the
    // node: only a left turn's wait looks at it, below.)
    const riders = this.kerbRiders.filter(
      (o) => o.alive && o.kerbRider !== null && o !== c && o.seg !== c.seg,
    );
    if (riders.length === 0) return Infinity;
    const signal = this.control?.nextStop(
      c.seg,
      c.dir,
      0,
      (ap) => ap.kind === "signal" && ap.site === "junction",
    );
    if (signal) return Infinity;
    const tIn = this.lanePoint(graph, c.seg, c.dir, c.seg.length).dir;
    const tOut = this.lanePoint(graph, next.seg, next.dir, 0).dir;
    // Turning left it crosses no rider's way but that of one coming along the road it turns into, from
    // its right: it yields to such a rider on a clearly wider road (第36条第2項); on a peer the rider
    // yields to it (entryWait: the car comes from the rider's left).
    const isLeft = movementOf(tIn, tOut) === "left";
    const { widerBy, marginS, reachM } = ROADWAY_ENTRY_YIELD.value;
    const ownWidth = c.seg.line.width;
    // The roads at the node it yields to a rider on, and how wide: clearly wider ones for any rider,
    // the peers for one from its left. The stop line: its front at the farthest of their edges.
    const wider = new Set<Segment>();
    const peers = new Set<Segment>();
    let edgeM = 0;
    for (const id of graph.nodes.get(endNode) ?? []) {
      const x = graph.segments[id];
      const isOther = x !== undefined && x !== c.seg && x !== next.seg;
      if (!isOther) continue;
      const isWider = x.line.width >= ownWidth * widerBy - 1e-9;
      const isNarrower = ownWidth >= x.line.width * widerBy - 1e-9;
      if (isNarrower || (isLeft && !isWider)) continue;
      (isWider ? wider : peers).add(x);
      const xDir = this.lanePoint(graph, x, x.to === endNode ? 1 : -1, x.length).dir;
      const sin = Math.abs(tIn.x * xDir.z - tIn.z * xDir.x);
      edgeM = Math.max(edgeM, carriagewayWidth(x) / 2 / Math.max(0.5, sin));
    }
    if (wider.size === 0 && peers.size === 0) return Infinity;
    const toNode = c.seg.length - c.s;
    const toEdge = toNode - edgeM;
    const brakingM = (c.speed * c.speed) / (2 * Math.max(0.5, c.decel));
    const isCommitted = toEdge - c.half - 0.25 < brakingM - 0.5;
    if (isCommitted) return Infinity;
    const clearS = (toEdge + (isLeft ? 1 : 2) * edgeM + 2 * c.half) / Math.max(c.speed, 2) + marginS;
    // Headed across its way (more than about 45° off it), and from its left to its right.
    const isAcross = (h: Vector3) => Math.abs(h.x * tIn.x + h.z * tIn.z) < 0.7;
    const isLeftToRight = (h: Vector3) => h.x * tIn.z - h.z * tIn.x < -0.5;
    // Along the way it turns left into (from its right).
    const isAlongOut = (h: Vector3) => h.x * tOut.x + h.z * tOut.z > 0.5;
    const node = graph.sample(c.seg, c.dir === 1 ? c.seg.length : 0).pos;
    const boxM = Math.max(edgeM, carriagewayWidth(c.seg) / 2) + 1.5;
    for (const o of riders) {
      const heading = this.forwardOf(o.yaw);
      const isTowardNode = (o.dir === 1 ? o.seg.to : o.seg.from) === endNode;
      const isOnYielded = isLeft
        ? wider.has(o.seg) && isAlongOut(heading)
        : wider.has(o.seg) || (peers.has(o.seg) && isLeftToRight(heading));
      // Coming up to the node along a road it yields to, moving, and not turning into this car's own
      // road (it then crosses no way of this car's: entryWait's mirror).
      const isIntoCarsRoad = o.route[0]?.seg === c.seg;
      const riderToNode = o.seg.length - o.s;
      const isComing =
        isTowardNode &&
        isOnYielded &&
        !isIntoCarsRoad &&
        o.speed > 1 &&
        riderToNode < reachM &&
        riderToNode / o.speed < clearS &&
        isAcross(heading);
      // Or past the node already, still crossing in front of it (from its left, or along a wider road).
      const isNearNode = Math.hypot(o.object.position.x - node.x, o.object.position.z - node.z) < boxM;
      const isCrossingAhead = isLeft
        ? isAlongOut(heading) && (o.seg === next.seg || wider.has(o.seg))
        : o.seg !== next.seg &&
          isAcross(heading) &&
          (isLeftToRight(heading) || [...wider].some((x) => x === o.seg || o.turned?.from === x));
      const isInBox = isNearNode && isCrossingAhead && o.speed > 0.5;
      if (isComing || isInBox) return toEdge + STOP_LINE_GAP;
    }
    return Infinity;
  }

  /**
   * Where a car turning into a two-way road waits (route distance from its centre, as a stop line:
   * Infinity when it need not): before its turn's arc, while its turn takes its body over the centre
   * line of the road it turns into (the path's points on that road nearer the centre line than half
   * its width) and a rider on that road coming toward the junction would reach the stretch the turn
   * sweeps (up to where the path rejoins the lane) before the car is out of it, with TURN_IN_YIELD's
   * margin, or is in that stretch already; only a rider moving. Only on the streets, only before the
   * arc (inside it, it is committed and the look measures the rider by the bodies).
   * Why (PR B3): a saloon turning into a 4.3 m street swings its body 0.6 m over the street's centre
   * line on its arc and more as it catches up with it, and a rider coming out met its corner (−0.2 to
   * −0.5 m in Node). Why not stop on the arc instead: measuring its own body by its heading there, the
   * saloon and the rider took each other in and stood face to face 1–4 m apart for good.
   * Why not wait for every rider on that road: on a road wide enough to turn into on its own side the
   * rider coming out keeps to the other side, and the car would stand for nothing.
   */
  private turnInWait(graph: RoadGraph, c: AiCar): number {
    const turn = c.turn;
    const path = turn?.path ?? null;
    const isTurning = c.kerbRider === null && runOf(c.seg) === null && turn?.from === c.seg;
    const isIntoOneWay = turn?.to.oneway !== 0;
    if (!isTurning || !turn || isIntoOneWay) return Infinity;
    // With no path (none fits: a lorry turning right into a narrow street), it drives its lane to the
    // node and turns there, its body over the centre line, out of it a body's length on.
    const toNode = c.seg.length - c.s;
    const toArc = path ? toNode + path.arcStart : toNode - c.half;
    const sweptM = path ? path.end : 2 * c.half;
    const isCommitted = toArc <= 0.5;
    if (isCommitted) return Infinity;
    const into = turn.to;
    // The riders first: the path's points are each found on the road below (nearestOn), and that ran
    // every frame for every car short of a junction while most roads have no rider on them.
    const { marginS, reachM } = TURN_IN_YIELD.value;
    const clearS = (toNode + sweptM) / Math.max(c.speed, 2) + marginS;
    // The bicycles only (kerbRider): kerbRiders holds a 都営バス at its stop or pulling out of it as
    // well (ridersNow), and a car turning into its road waited for none before (#174 measured the
    // buses' stops without it).
    const isRiderComing = this.kerbRiders.some((o) => {
      const isComingOut = o.alive && o.kerbRider !== null && o.seg === into && o.dir !== turn.toDir;
      if (!isComingOut) return false;
      const riderToNode = o.seg.length - o.s;
      // Only a rider moving (one standing waits for this one, as rightTurnWait): a rider standing in
      // that stretch held a saloon short of its arc for good (Node, 3–11 m up a 4.3 m street).
      const isMoving = o.speed > 0.5;
      const toSwept = riderToNode - sweptM;
      const isInSwept = toSwept <= 0;
      const isComing = riderToNode < reachM && (isInSwept || toSwept / o.speed < clearS);
      return isMoving && isComing;
    });
    if (!isRiderComing) return Infinity;
    return this.isTurnOverCentre(graph, c, turn) ? toArc + STOP_LINE_GAP : Infinity;
  }

  /**
   * Whether the turn `c` is about to make takes its body over the centre line of the road it turns
   * into past the junction's mouth (turnInWait): along its path, a point on that road nearer the
   * centre line than half its width; with no path, a turn of TURN_MIN or more (turnPath's own bound)
   * onto a lane whose centre is nearer the centre line than half its width.
   * Why not every pathless one: under TURN_MIN there is no turn to make (straight on, or a kink the
   * lane rounds), and a car going straight on along a two-way road slowed to a walk short of the node
   * whenever a rider coming the other way on the next piece would pass it near the node (Fable's
   * round 4 review: 6 of 21 placements on 6, 9 and 16 m roads, 3–5 an hour at Ginza and 高円寺南).
   */
  private isTurnOverCentre(graph: RoadGraph, c: AiCar, turn: CarTurn): boolean {
    const path = turn.path;
    const into = turn.to;
    const halfWidth = c.vehicle ? c.vehicle.width / 2 : 0.92;
    if (!path) {
      // On to the lane of the road it enters at the node: over the centre line only where that lane's
      // centre is nearer it than half the car. Why: turning without an arc into roads of 9 m and more
      // (their lane 1.6 m off the centre line or more), a 10 t truck (1.25 m half) slowed from 37 to
      // 20 km/h and a bus from 26 to 17 km/h for a rider coming along them (Node at 高円寺南, the
      // round-5 review), its body nowhere near the rider's side.
      const tIn = this.lanePoint(graph, c.seg, c.dir, c.seg.length).dir;
      const tOut = this.lanePoint(graph, into, turn.toDir, 0).dir;
      const isTurn = tIn.x * tOut.x + tIn.z * tOut.z < Math.cos(TURN_MIN);
      return isTurn && laneCentreOffset(into, 0, 1) < halfWidth;
    }
    // Past the junction's mouth (half the road it leaves across): a right turn cuts the centre line
    // there on any road. Why not from the node: the car turning right into a 9 m road would wait for a
    // rider coming out 3 m clear of its body.
    const mouthM = carriagewayWidth(c.seg) / 2;
    return path.points.some((p) => {
      const on = graph.nearestOn(into, p);
      const fromNode = turn.toDir === 1 ? on.s : into.length - on.s;
      const isInInto = fromNode > mouthM && fromNode < into.length - 0.5;
      return isInInto && on.lateral * turn.toDir < halfWidth;
    });
  }

  /**
   * Where a car turning right at the end of its road waits (route distance from its centre, as a stop
   * line: Infinity when it need not), 第37条「車両等は、交差点で右折する場合において、当該交差点に
   * おいて直進し、又は左折しようとする車両等があるときは、当該車両等の進行妨害をしてはならない」:
   * before its turn's arc, while a vehicle coming the other way into the same junction (not turning
   * right itself, by the road it has chosen) would reach it within the time the turn takes to clear
   * (RIGHT_TURN_YIELD). Only on the streets, only before the arc (inside it, it is committed), and only
   * for a vehicle moving (one standing waits for this one). Riders at the left edge are yielded to;
   * cars too where RIGHT_TURN_YIELD.cars is true.
   * Why (PR B3): on a 4.3 m crossroads a car turning right that had pulled out to the middle and a
   * rider coming straight on took each other in as the car in front and stood for good (4 runs in 36).
   */
  private rightTurnWait(graph: RoadGraph, c: AiCar): number {
    const turn = c.turn;
    const path = turn?.path ?? null;
    const isTurning = c.kerbRider === null && runOf(c.seg) === null && turn?.from === c.seg;
    if (!isTurning || !turn || !path) return Infinity;
    const toArc = c.seg.length - c.s + path.arcStart;
    if (toArc <= 0.5) return Infinity;
    const tIn = this.lanePoint(graph, c.seg, c.dir, c.seg.length).dir;
    const tOut = this.lanePoint(graph, turn.to, turn.toDir, 0).dir;
    if (movementOf(tIn, tOut) !== "right") return Infinity;
    const node = c.dir === 1 ? c.seg.to : c.seg.from;
    const { clearM, marginS, reachM, cars } = RIGHT_TURN_YIELD.value;
    const clearS = (toArc + clearM) / Math.max(c.speed, 2) + marginS;
    for (const o of this.cars) {
      const isConsidered = o !== c && o.alive && (cars || o.kerbRider !== null);
      if (!isConsidered || o.seg === c.seg) continue;
      const isIntoNode = (o.dir === 1 ? o.seg.to : o.seg.from) === node;
      if (!isIntoNode) continue;
      const oIn = this.lanePoint(graph, o.seg, o.dir, o.seg.length).dir;
      const isOpposite = oIn.x * tIn.x + oIn.z * tIn.z < -0.7;
      if (!isOpposite) continue;
      // Turning right too (by the road it has chosen, no draw made here): no right of way over this one.
      const oNext = o.route[0];
      const isAlsoRight =
        oNext !== undefined &&
        movementOf(oIn, this.lanePoint(graph, oNext.seg, oNext.dir, 0).dir) === "right";
      if (isAlsoRight) continue;
      const toNode = o.seg.length - o.s;
      const isComing = o.speed > 0.5 && toNode < reachM && toNode / o.speed < clearS;
      if (isComing) return toArc + STOP_LINE_GAP;
    }
    return Infinity;
  }

  /**
   * The car's lane from where it is (`c.s` on `c.seg`) on along the roads it has chosen
   * (upcoming()), `reach` metres of it: every bend point of the segments and a point at least
   * every 5 m. Ends early at a dead end.
   */
  private lanePath(graph: RoadGraph, c: AiCar, reach: number): { points: Vector3[]; cum: number[] } {
    const points: Vector3[] = [];
    const cum: number[] = [];
    let done = 0;
    const push = (seg: Segment, dir: 1 | -1, s: number) => {
      // The car's lane on the expressway along its own run, as aheadPose has it (lane 0 elsewhere).
      const isSameRun = runOf(seg) !== null && runOf(seg) === runOf(c.seg);
      const p = this.lanePoint(graph, seg, dir, s, isSameRun ? c.xwLane : 0).pos;
      const last = points.at(-1);
      if (last) {
        const step = Math.hypot(p.x - last.x, p.z - last.z);
        if (step < 1e-3) return;
        done += step;
      }
      points.push(p);
      cum.push(done);
    };
    let seg = c.seg;
    let dir = c.dir;
    let from = Math.max(0, Math.min(seg.length, c.s));
    // At most 8 roads on (as aheadPose): a ring of road pieces of next to no length still ends.
    for (let k = -1; done < reach && k < 8; k++) {
      // Travel distances of the segment's bend points, then a point every 5 m between.
      const bends = seg.cum
        .map((d) => (dir === 1 ? d : seg.length - d))
        .filter((s) => s > from && s < seg.length);
      const stops = [from, ...bends, seg.length].sort((x, y) => x - y);
      const along: number[] = [];
      for (let i = 0; i + 1 < stops.length; i++) {
        for (let s = stops[i]; s < stops[i + 1]; s += 5) along.push(s);
      }
      along.push(seg.length);
      for (const s of along) {
        push(seg, dir, s);
        if (done >= reach) break;
      }
      if (done >= reach) break;
      const onward = this.upcoming(graph, c, k + 1);
      if (!onward) break;
      seg = onward.seg;
      dir = onward.dir;
      from = 0;
    }
    return { points, cum };
  }

  /**
   * Where the car goes on from where its body is (look's LookWay line): from its centre on through the
   * points it steers for (ahead(): its turn's path where it is on
   * or coming up to one, else its lane on along its route, its pilot's and the kerb's shifts in), a
   * point a metre, `reach` metres of them; the car is at the line's start.
   * Why not lanePath for every look: the look takes the other cars in by the lane's line and the
   * 2.2 m band, whose slack covers a turn; only a rider and a car meeting are measured by the bodies
   * (PR B3).
   */
  private drivePath(
    graph: RoadGraph,
    c: AiCar,
    reach: number,
  ): { points: Vector3[]; cum: number[]; selfAt: number } {
    const centre = c.rear.clone().addScaledVector(this.forwardOf(c.yaw), c.wheelbase / 2);
    const turn = this.turnFrame(c, centre);
    const points: Vector3[] = [centre];
    const cum: number[] = [0];
    let done = 0;
    for (let m = 1; m <= reach; m++) {
      const p = this.ahead(graph, c, m, turn).clone();
      const last = points[points.length - 1];
      done += Math.hypot(p.x - last.x, p.z - last.z);
      points.push(p);
      cum.push(done);
    }
    return { points, cum, selfAt: 0 };
  }

  /**
   * How far on along the way the car's body goes (drivePath) the player's car lies across it, as the
   * distance to a sedan's centre (the look's gap), or null where it does not within PLAYER_ACROSS_M.
   * Why (西新宿 35.6908,139.6817, 2026-12): the look takes the player's car in by its centre, within 2.2 m
   * of the lane's line. Standing aslant, working its way out from the kerb, its nose lay across the way of a
   * car coming round out of the side street with its centre 3–4 m off that line, and the car first saw it 3 m
   * off, or drove into it. Why not for the traffic's own cars: they keep to their lanes, where the centre tells.
   */
  private playerAcross(
    graph: RoadGraph,
    c: AiCar,
    player: Vector3,
    pf: Vector3,
    isFleeing: (along: Vector3) => boolean,
  ): number | null {
    const own = c.object.position;
    const isNear = Math.hypot(player.x - own.x, player.z - own.z) < PLAYER_ACROSS_M + PLAYER_HALF_LENGTH;
    const isSameLevel = Math.abs(player.y - (c.ground + 0.86)) < 3.5;
    if (!isNear || !isSameLevel || isFleeing(this.forwardOf(c.yaw))) return null;
    const { points, cum } = this.drivePath(graph, c, PLAYER_ACROSS_M);
    const half = c.vehicle ? c.vehicle.width / 2 : 0.92;
    const heading = this.forwardOf(c.yaw).clone();
    for (const [n, p] of points.entries()) {
      // Beside or under it already: standing would not help, and it is not ahead.
      if (cum[n] <= c.half) continue;
      const q = points[n - 1];
      const turned = (p.x - q.x) * heading.z - (p.z - q.z) * heading.x;
      const isTurning = Math.abs(turned) > 0.17 * Math.hypot(p.x - q.x, p.z - q.z);
      const width = half + (isTurning ? PLAYER_ACROSS_TURN_KEEP : PLAYER_ACROSS_KEEP);
      const dx = p.x - player.x;
      const dz = p.z - player.z;
      const along = Math.max(0, Math.abs(dx * pf.x + dz * pf.z) - PLAYER_HALF_LENGTH);
      const beside = Math.max(0, Math.abs(dx * pf.z - dz * pf.x) - PLAYER_HALF_WIDTH);
      // The half width counts ahead as well as beside: taken off again, so that one straight ahead is as
      // far as the look's own reading of its centre has it (it stopped 1 m shorter in the 4.3 m streets).
      if (Math.hypot(along, beside) < width) return cum[n] + width + 2.25;
    }
    return null;
  }

  /**
   * What the drive frame's look found, for traffic_contact (lookGap, firstSeen); no part of the
   * driving. Why no grace before forgetting: a few seconds of it joined two short sightings 40 m
   * apart into one, and the contact read as seen from 73 m (D3, #37: taken in at 73 m and at 33 m,
   * missed from 29.5 m to 5.8 m). A shoved car runs no look, so its last value stays.
   */
  private noteLook(c: AiCar, gap: number, playerAhead: number | null): void {
    c.lookGap = Number.isFinite(gap) ? gap : null;
    const isSeeingPlayer = playerAhead !== null;
    if (!isSeeingPlayer) {
      c.firstSeen = null;
      return;
    }
    c.firstSeen ??= { m: playerAhead, kmh: c.speed * 3.6 };
  }

  /** Whether car `o` heads along `along` (within 60°). */
  private isHeadedAlong(o: AiCar, along: Vector3): boolean {
    return Math.sin(o.yaw) * along.x + Math.cos(o.yaw) * along.z > 0.5;
  }

  /**
   * Count the seconds it stands face to face with `facing` (look()), or in a knot with `holder` (the
   * standing car it stops for stops for it too, whichever way each heads), and give up after
   * FACING_GIVE_UP_S: the younger of the two (the higher id), or this one when the other is not
   * counting, leaves once out of view (#186). Why not back up or pull aside: neither is modelled.
   * Why the knot: two cars meeting at an angle where two 4.3 m streets join (heading less than 120°
   * apart) each stopped for the other and were never face to face; 7 such pairs at 高円寺南 stood 100 s
   * or more with queues behind them (Node, 12 seeds, after #194).
   */
  private noteFacing(c: AiCar, facing: AiCar | null, holder: AiCar | null, dt: number): void {
    c.heldBy = holder;
    const other = facing ?? (holder !== null && holder.heldBy === c ? holder : null);
    const isStandoff = other !== null && c.speed < 0.2 && !c.pilot;
    c.facing = isStandoff ? c.facing + dt : 0;
    if (!isStandoff || c.facing < FACING_GIVE_UP_S) return;
    const isTheOneToGo = c.id > other.id || other.facing === 0 || other.pilot !== null;
    if (isTheOneToGo) c.stuck = true;
  }

  /** Where the car is, onto the way it came (trafficBackOff.ts). */
  private noteWay(c: AiCar, centre: Vector3): void {
    const last = c.trail.at(-1);
    const isNear = last !== undefined && Math.hypot(centre.x - last.x, centre.z - last.z) < TRAIL_STEP_M;
    if (isNear) return;
    const { yaw, steer, seg, dir } = c;
    const s = Math.max(0, Math.min(seg.length, c.s));
    const isInRun = this.singleFile.has(seg);
    noteTrail(c.trail, { x: centre.x, z: centre.z, yaw, steer, seg, dir, s }, isInRun);
  }

  /**
   * Two vehicles head on in a single-file street (`facing`, or `holder` with each held by the other, or a
   * guest standing before it) for HEAD_ON_S: one backs out the way it came, so that the other gets by. Of
   * two traffic cars the one with less far to go, whoever has the way behind it clear; before a vehicle
   * outside the traffic, the traffic's car. With no way back for either they stand, as before, and
   * #186's give-up takes one off once out of view.
   * Why not where nobody sees them: one is taken off sooner than it can back out, and at 高円寺南 (Node,
   * 4 seeds of 600 s) the queues behind the cars backing out made 38 stands of 40 s and more against 20.
   * Why it is needed with the mouths' wait there: a car already in a run goes on into the next one
   * unclaimed (singleFileWait), and one driven by hand goes in as it likes.
   * Why the traffic's car and not the player's: by hand it is the player's to decide, and the autopilot
   * has no more room behind it than the traffic's car has.
   */
  private stepHeadOn(
    graph: RoadGraph,
    c: AiCar,
    dir: Vector3,
    facing: AiCar | null,
    holder: AiCar | null,
    dt: number,
  ): void {
    const isStanding = !c.pilot && c.speed < 0.2 && this.singleFile.has(c.seg) && c.seg.oneway === 0;
    const other = facing ?? (holder !== null && holder.heldBy === c ? holder : null);
    const isOther = other !== null && other.backing === null;
    const guest = isStanding && !isOther ? this.guestHeadOn(c, dir) : -1;
    const isHeadOn = isStanding && (isOther || guest >= 0);
    c.headOnS = isHeadOn ? c.headOnS + dt : 0;
    if (c.headOnS < HEAD_ON_S) return;
    c.headOnS = HEAD_ON_S - BACK_OFF_RETRY_S;
    // Two of the traffic nobody sees: #186 takes one off after FACING_GIVE_UP_S.
    const isLeftToGiveUp =
      other !== null && !this.isSeen(c.object.position) && !this.isSeen(other.object.position);
    if (isLeftToGiveUp) return;
    const planFor = (car: AiCar, met: AiCar | null, by: number) =>
      car.pilot || car.noBackUntil > this.time
        ? null
        : this.planBackOff(graph, car, this.runsLeftTo(car, met, by), met);
    const mine = planFor(c, other, guest);
    const theirs = other ? planFor(other, c, -1) : null;
    const isTheirs = theirs !== null && (mine === null || theirs.metres < mine.metres);
    const plan = isTheirs ? theirs : mine;
    if (!plan) return;
    for (const [car, back] of plan.cars) this.startBackOff(car, back);
    const who = isTheirs && other ? other : c;
    log("traffic_back_off", {
      carId: who.id,
      segId: who.seg.id,
      metres: Math.round(plan.metres),
      cars: plan.cars.size,
      metGuest: other === null,
      isSeen: this.isSeen(who.object.position),
    });
  }

  /**
   * The guest standing head on before `c` in its run (the index in singleFileGuests; −1: none): coming
   * the other way along the run, just ahead. Why by the run and not by the two headings and the look's
   * band: met as `c` came round the corner at the mouth, the two stood at 130° with the other 3 m beside
   * its line (西新宿).
   */
  private guestHeadOn(c: AiCar, dir: Vector3): number {
    const run = this.singleFile.get(c.seg);
    if (!run) return -1;
    const heading = headingIn(run, c.seg, c.dir);
    const here = c.object.position;
    return this.singleFileGuests.findIndex((g, i) => {
      const isStanding = Math.abs(g.speed) < 0.5;
      const met = this.guestRuns[i] ?? null;
      const isAgainst = met !== null && met.run === run && met.heading !== heading;
      const dx = g.position.x - here.x;
      const dz = g.position.z - here.z;
      const away = Math.hypot(dx, dz);
      const isBefore = dx * dir.x + dz * dir.z > 0 && away < c.half + HEAD_ON_M;
      if (!isStanding || !isBefore) return false;
      if (isAgainst) return true;
      // Across its way at the junction ahead, each held by the other: the self-driving car lets by a car
      // from its left however long that stands (第36条), and that one stands for the car before it. Only
      // one that drives itself: by hand it may simply have stopped there.
      // Or it is working its way off a wall with the car close behind it, and needs the room, whatever that
      // car stands for: caught on the pole of a corner, it waited to back off for a motorbike that stood
      // there for a patrol caught on the same corner (西新宿, 89 s until the end).
      if (g.user?.isWorkingFree) return away < c.half + ACROSS_M;
      const isAcross = g.forward.x * dir.x + g.forward.z * dir.z < 0.5;
      const isHeld = c.lookGap !== null && c.lookGap <= away + 0.5;
      // Or beside it, the two turning into one street from two: as good as one heading, each behind the
      // other by its own look (西新宿, a patrol: 73 s until the end).
      const isMetThere = isAcross ? away < c.half + ACROSS_M : away < c.half + BESIDE_M;
      return g.user !== null && isMetThere && isHeld;
    });
  }

  /** The runs `c` has to be out of for the one it met to get by: that one's run, and those it goes on into. */
  private runsLeftTo(c: AiCar, other: AiCar | null, guest: number): Set<SingleFileRun> {
    const runs = new Set<SingleFileRun>();
    const g = guest >= 0 ? this.singleFileGuests[guest] : null;
    if (g) {
      const own = this.singleFile.get(c.seg);
      const met = this.guestRuns[guest] ?? null;
      const isAgainst = own !== undefined && met?.run === own && met.heading !== headingIn(own, c.seg, c.dir);
      // Of one working its way free, or beside it, only out of the way (BACK_OFF_LEAST_M), not out of the street.
      const isBeside = g.position.distanceTo(c.object.position) < c.half + BESIDE_M;
      if ((g.user?.isWorkingFree || isBeside) && !isAgainst) return runs;
      if (own) runs.add(own);
      // All it means to go through, not only what it has claimed: backed out of its street alone, the car
      // stood in the next one on the other's way, and the two waited for each other there.
      for (const k of g.user?.wants ?? []) runs.add(k.run);
    }
    if (!other) return runs;
    const otherRun = this.singleFile.get(other.seg);
    if (otherRun) runs.add(otherRun);
    for (const step of other.route) {
      const run = this.singleFile.get(step.seg);
      if (!run) break;
      runs.add(run);
    }
    return runs;
  }

  /**
   * How `c` backs out of `leave` along its trail, and the cars behind it that make room (each back along
   * its own); null: it cannot (its trail does not reach out of them, or something that does not move
   * stands behind it).
   */
  private planBackOff(
    graph: RoadGraph,
    c: AiCar,
    leave: ReadonlySet<SingleFileRun>,
    met: AiCar | null,
  ): { cars: Map<AiCar, BackOff>; metres: number } | null {
    this.addWayEnd(c);
    const to = this.wayOut(graph, c, leave);
    if (to === null) return null;
    const runs: RunClaim[] = [];
    for (let i = to; i < c.trail.length; i++) {
      const p = c.trail[i];
      const run = this.singleFile.get(p.seg);
      const isNew = run !== undefined && leave.has(run) && !runs.some((k) => k.run === run);
      if (isNew) runs.push({ run, heading: headingIn(run, p.seg, p.dir) });
    }
    const last = c.trail.length - 1;
    const cars = new Map<AiCar, BackOff>([[c, { at: last, to, mark: last, heldS: 0, runs, leave, met }]]);
    const queue: AiCar[] = [c];
    while (queue.length > 0) {
      const car = queue.shift() as AiCar;
      const back = cars.get(car) as BackOff;
      // The way its body goes over: its trail from its tail on, and its own half beyond where it stops.
      const swept = car.trail.slice(back.to, back.at + 1);
      const stop = car.trail[back.to];
      for (let m = 1; m <= car.half + 0.8; m += 1)
        swept.push({ ...stop, x: stop.x - Math.sin(stop.yaw) * m, z: stop.z - Math.cos(stop.yaw) * m });
      const isInWay = (b: Body) => swept.some((p) => distanceToBody(p.x, p.z, b) < BACK_OFF_CLEAR_M);
      const isBehind = (b: Body) =>
        (b.x - car.object.position.x) * Math.sin(car.yaw) +
          (b.z - car.object.position.z) * Math.cos(car.yaw) <
        0;
      // Only what stands within the way's length of it is measured against every place of the way.
      const reach = swept.length + 2 * car.half + BACK_OFF_CLEAR_M;
      const isNearby = (b: Body) =>
        Math.hypot(b.x - car.object.position.x, b.z - car.object.position.z) < reach + b.half;
      const isFixedBehind = this.fixedBodies().some((b) => isNearby(b) && isBehind(b) && isInWay(b));
      if (isFixedBehind) return null;
      for (const q of this.cars) {
        const isWeighed = !cars.has(q) && q.alive && Math.abs(q.speed) < 1;
        if (!isWeighed) continue;
        const body = bodyOf(q);
        // One backing out already goes by itself.
        if (q.backing || !isNearby(body) || !isBehind(body) || !isInWay(body)) continue;
        // It has to make room itself: back along its trail until it is clear of where this one stops.
        const isTooMany = cars.size > BACK_OFF_QUEUE || q.pilot !== null;
        if (isTooMany) return null;
        this.addWayEnd(q);
        const room = car.half + q.half + 1.2;
        const qTo = q.trail.findLastIndex((p) => Math.hypot(p.x - stop.x, p.z - stop.z) >= room);
        const isRoomless = qTo < 0;
        if (isRoomless) return null;
        const qLast = q.trail.length - 1;
        cars.set(q, { at: qLast, to: qTo, mark: qLast, heldS: 0, runs: [], leave: null, met: null });
        queue.push(q);
      }
    }
    return { cars, metres: trailLength(c.trail, to, last) };
  }

  /** Where the car stands now as the end of its trail. */
  private addWayEnd(c: AiCar): void {
    const at = c.object.position;
    const { yaw, steer, seg, dir } = c;
    const s = Math.max(0, Math.min(seg.length, c.s));
    const last = c.trail.at(-1);
    const isThere = last !== undefined && Math.hypot(at.x - last.x, at.z - last.z) < 0.05;
    if (!isThere) c.trail.push({ x: at.x, z: at.z, yaw, steer, seg, dir, s });
  }

  /**
   * The place on its trail (index) where `c` is out of `leave`, its front as far short of the mouth as a
   * car waiting there stands (singleFileWait); null: the trail does not reach it.
   */
  private wayOut(graph: RoadGraph, c: AiCar, leave: ReadonlySet<SingleFileRun>): number | null {
    const { trail } = c;
    const isLeft = (p: TrailPoint) => {
      const run = this.singleFile.get(p.seg);
      return run !== undefined && leave.has(run);
    };
    const out = trail.findLastIndex((p) => !isLeft(p));
    if (out < 0) return null;
    // Not in any of them itself (they met where two runs join): clear of the junction ahead of it.
    const into = trail[out + 1] ?? null;
    const node = into ? (into.dir === 1 ? into.seg.from : into.seg.to) : c.dir === 1 ? c.seg.to : c.seg.from;
    const at = this.nodeAt(graph, trail[out].seg, node);
    const line = into ? -waitLine(graph, trail[out].seg, 0, [into], 0, 2 * c.half + 1) : 2.5;
    const short = line + c.half + 0.25;
    // In none of them, it goes back so far at least from where they met: clear of the junction already, it
    // went back 0 m, rolled forward again and stopped the other as before, every 4 s for good (西新宿).
    const last = trail[trail.length - 1];
    const isFarEnough = (p: TrailPoint) =>
      into !== null || Math.hypot(p.x - last.x, p.z - last.z) >= BACK_OFF_LEAST_M;
    for (let i = out; i >= 0; i--) {
      const isShort = Math.hypot(trail[i].x - at.x, trail[i].z - at.z) >= short;
      if (isShort && isFarEnough(trail[i])) return i;
    }
    return null;
  }

  private nodeAt(graph: RoadGraph, seg: Segment, node: number): Vector3 {
    return graph.sample(seg, seg.from === node ? 0 : seg.length).pos;
  }

  /**
   * The bodies that do not make room for a car backing out: the parked cars, and those outside the
   * traffic, the player's car too when it was left standing (no guest then). Listed once a frame.
   */
  private fixedBodies(): readonly Body[] {
    if (this.fixedNow.at === this.time) return this.fixedNow.bodies;
    const half = CAR_HALF.z;
    const parked = this.parked.map(({ object: o }) => ({
      x: o.position.x,
      z: o.position.z,
      yaw: o.rotation.y,
      half,
    }));
    const guests = this.singleFileGuests.map(({ position: p, forward: f }) => ({
      x: p.x,
      z: p.z,
      yaw: Math.atan2(f.x, f.z),
      half,
    }));
    const at = this.lastPlayer;
    const way = this.lastPlayerForward;
    const own = at && way ? [{ x: at.x, z: at.z, yaw: Math.atan2(way.x, way.z), half }] : [];
    this.fixedNow = { at: this.time, bodies: [...parked, ...guests, ...own] };
    return this.fixedNow.bodies;
  }

  private peopleNow(): readonly Vector3[] {
    if (this.peopleAt.at !== this.time) this.peopleAt = { at: this.time, feet: this.people?.() ?? [] };
    return this.peopleAt.feet;
  }

  /** One frame of backing out along the trail; returns the centre. */
  private stepBackOff(c: AiCar, back: BackOff, dt: number): Vector3 {
    const isHeld = this.isBackOffHeld(c, back);
    const wanted = isHeld ? 0 : -BACK_OFF_MPS;
    // A stop is at once (walking pace), the start eased.
    c.speed = isHeld ? 0 : Math.max(wanted, c.speed - BACK_OFF_ACCEL * dt);
    // Since it last got on, not since it last stood: held off and on, it crept a few centimetres at a time
    // and never gave up (高円寺南 in Node: 100 s with a queue on both sides).
    const wasHeldS = back.heldS;
    const isGettingOn = back.at <= back.mark - BACK_OFF_STEP;
    if (isGettingOn) back.mark = back.at;
    back.heldS = isGettingOn ? 0 : wasHeldS + dt;
    const isAskDue = Math.floor(back.heldS / BACK_OFF_ASK_S) > Math.floor(wasHeldS / BACK_OFF_ASK_S);
    if (isAskDue) this.askForRoom(c, back);
    const from = trailAt(c.trail, back.at);
    const before = trailAt(c.trail, Math.ceil(back.at) - 1);
    // Its places lie a metre or so apart: the index falls by the share of the step it covers.
    const stepM = Math.max(0.05, Math.hypot(from.x - before.x, from.z - before.z));
    const share = Math.max(0.02, back.at - (Math.ceil(back.at) - 1));
    const moved = Math.min(share, (-c.speed * dt * share) / stepM);
    back.at = Math.max(back.to, back.at - moved);
    const p = trailAt(c.trail, back.at);
    c.seg = p.seg;
    c.dir = p.dir;
    c.s = p.s;
    c.yaw = p.yaw;
    c.steer = p.steer;
    const centre = this.tmpPos.set(p.x, 0, p.z);
    c.rear.copy(centre).addScaledVector(this.forwardOf(c.yaw), -c.wheelbase / 2);
    c.ground = this.groundAt(p.x, p.z) ?? c.ground;
    const isOut = back.at <= back.to + 1e-6;
    const isGivenUp = back.heldS > BACK_OFF_HELD_S;
    if (isOut || isGivenUp) this.endBackOff(c, back, isOut);
    return centre;
  }

  /**
   * Held by something behind it on its way out: planned again from here, so that a car come up behind it
   * since makes room as those there at the start do. Why: a motorbike still rolling up when the way was
   * planned stopped 5 m behind the car, which gave up and rolled forward again, over and over (西新宿).
   */
  private askForRoom(c: AiCar, back: BackOff): void {
    const graph = this.graph;
    if (!graph || !back.leave) return;
    // Its trail up to here, and here as its end (addWayEnd): what lies ahead of it is no way back.
    c.trail.length = Math.floor(back.at) + 1;
    const plan = this.planBackOff(graph, c, back.leave, back.met);
    back.at = c.trail.length - 1;
    back.mark = back.at;
    if (!plan) return;
    for (const [car, way] of plan.cars) {
      const isItself = car === c;
      if (isItself) Object.assign(back, way, { heldS: back.heldS });
      else this.startBackOff(car, way);
    }
  }

  private startBackOff(c: AiCar, back: BackOff): void {
    c.backing = back;
    c.claims.length = 0;
    c.mouthWait = null;
    c.speed = 0;
  }

  /** Out of the street (or given up on the way): it stands, and chooses its way on anew. */
  private endBackOff(c: AiCar, back: BackOff, isOut: boolean): void {
    c.trail.length = Math.floor(back.at) + 1;
    c.backing = null;
    c.speed = 0;
    c.route = [];
    c.turn = null;
    c.turned = null;
    c.facing = 0;
    c.headOnS = 0;
    c.stuck = false;
    if (!isOut) c.noBackUntil = this.time + BACK_OFF_REST_S;
    const holdS = back.runs.length > 0 ? GAVE_WAY_S : LET_ACROSS_S;
    c.gaveWay = isOut ? { runs: back.runs, until: this.time + holdS, met: back.met } : null;
  }

  /**
   * Whether something behind keeps a car backing out where it is: a body or a person within its way over
   * the next 1.5 m; and, before its tail leaves the street for the road it came from, a car moving there
   * that would come by it (第25条の2第1項: 他の車両等の正常な交通を妨害するおそれがあるときは、後退してはならない).
   */
  private isBackOffHeld(c: AiCar, back: BackOff): boolean {
    const next = trailAt(c.trail, Math.max(back.to, back.at - 1.5));
    const bx = -Math.sin(next.yaw);
    const bz = -Math.cos(next.yaw);
    const tailX = next.x + bx * c.half;
    const tailZ = next.z + bz * c.half;
    const isTailOn = (b: Body) => distanceToBody(tailX, tailZ, b) < BACK_OFF_CLEAR_M - 0.4;
    if (this.fixedBodies().some(isTailOn)) return true;
    const isPersonOn = (p: Vector3) => Math.hypot(p.x - tailX, p.z - tailZ) < BACK_OFF_PERSON_M;
    if (this.peopleNow().some(isPersonOn)) return true;
    const isInRun = this.singleFile.has(trailAt(c.trail, back.at).seg);
    const out = trailAt(c.trail, Math.max(back.to, back.at - c.half - 3));
    const isLeaving = isInRun && !this.singleFile.has(out.seg);
    const isComingBy = (at: Vector3, yaw: number, speed: number) => {
      if (!isLeaving || speed < 1) return false;
      const vx = Math.sin(yaw) * speed;
      const vz = Math.cos(yaw) * speed;
      for (let t = 0; t <= 5; t += 0.5)
        if (Math.hypot(at.x + vx * t - out.x, at.z + vz * t - out.z) < c.half + 1.5) return true;
      return false;
    };
    // Those outside the traffic too; not one before it, which only follows it back out of the street.
    const here = c.object.position;
    const isGuestComingBy = this.singleFileGuests.some(({ position: p, forward: f, speed }) => {
      const isBefore = (here.x - p.x) * bx + (here.z - p.z) * bz > c.half;
      return !isBefore && isComingBy(p, Math.atan2(f.x, f.z), speed);
    });
    if (isGuestComingBy) return true;
    // Nor while one of them goes by beside it: backing round into the side street, its nose swings out
    // (西新宿, 2026-12: the autopilot passed 0.2 m off a car still backing, and was brushed).
    // Only one on the move: from one standing beside it, it backs away (guestHeadOn).
    const isGuestBeside = this.singleFileGuests.some(({ position: p, speed }) => {
      if (Math.abs(speed) < 0.3) return false;
      const dx = p.x - here.x;
      const dz = p.z - here.z;
      const across = Math.abs(dx * bz - dz * bx);
      const isAlongside = Math.abs(dx * bx + dz * bz) < c.half + BACK_OFF_BESIDE_M;
      return isAlongside && across > GUEST_BESIDE_FROM_M && across < GUEST_BESIDE_TO_M;
    });
    if (isGuestBeside) return true;
    return this.cars.some((q) => {
      if (q === c || !q.alive) return false;
      return isTailOn(bodyOf(q)) || isComingBy(q.object.position, q.yaw, q.speed);
    });
  }

  /**
   * Whether a car that has backed out still stands for those coming through the street it left: while it
   * means to go in there again (it chose its way anew, `wants`); backed out of no street but only off
   * the junction, while the one it let across is near.
   */
  private isGivingWay(c: AiCar): boolean {
    const way = c.gaveWay;
    if (!way) return false;
    const here = c.object.position;
    const isNear = (p: Vector3, m = LET_ACROSS_M) => Math.hypot(p.x - here.x, p.z - here.z) < m;
    // One still at its manoeuvre is given the room it was backed off for as well.
    const roomFor = (g: SingleFileGuest) => LET_ACROSS_M + (g.user?.isWorkingFree ? BACK_OFF_LEAST_M : 0);
    const isMet =
      way.runs.length > 0
        ? way.runs.some((k) => c.wants.some((w) => w.run === k.run) && this.isMetIn(c, k.run, k.heading))
        : way.met
          ? way.met.alive && isNear(way.met.object.position)
          : this.singleFileGuests.some((g) => g.user !== null && isNear(g.position, roomFor(g)));
    const isOver = !isMet || this.time > way.until;
    if (isOver) c.gaveWay = null;
    return !isOver;
  }

  /**
   * Riders at the left edge about `c` (adopted with kerbRider, PR T1, design §3.3), measured from
   * where they really are and stepped through trafficKerb.ts: the one it is beside keeps its
   * decision, the nearest ahead is weighed by kerbPass, and its shift right (kerb.shift) moves here.
   * Null: no rider about and nothing held (the look is as before, and nothing here is asked: no road
   * ahead is picked, no random state moves). Not for a rider itself, nor on the expressway.
   */
  private kerbLook(
    graph: RoadGraph,
    c: AiCar,
    cruise: number,
    dt: number,
    player: Vector3,
    pf: Vector3,
    ps: number,
  ): KerbStep | null {
    const isWeighing = c.kerbRider === null && runOf(c.seg) === null && Number.isFinite(c.rear.x);
    const sights =
      isWeighing && this.kerbRiders.length > 0 ? this.riderSights(graph, c, cruise, player, pf, ps) : [];
    const mem = c.kerb;
    const isIdle = sights.length === 0 && mem.shift === 0 && !mem.latch && !mem.last && !mem.dropping;
    if (isIdle) return null;
    return stepKerb(mem, { half: c.half, speed: c.speed }, sights, dt);
  }

  /**
   * The riders at the left edge going `c`'s way, left of its lane's line (without its shift), from
   * LATCH_PAST_M behind it to the reach trafficKerb weighs ahead: where each is ahead and across (by
   * its real place, o.object.position: the look's laneSpot moves a piloted car back onto its lane),
   * and how kerbPass weighs it.
   */
  private riderSights(
    graph: RoadGraph,
    c: AiCar,
    cruise: number,
    player: Vector3,
    pf: Vector3,
    ps: number,
  ): RiderSight[] {
    const reach = Math.max(RIDER_LOOK_M, Math.abs(c.speed) * RIDER_LOOK_S) + c.half;
    const self = c.object.position;
    // None within reach as the crow flies: no path to lay (nor roads ahead to pick).
    const isAnyNear = this.kerbRiders.some((o) => o !== c && o.object.position.distanceTo(self) < reach + 10);
    if (!isAnyNear) return [];
    const path = this.lanePath(graph, c, reach);
    const selfAt = Math.max(0, placeOnRoute(path, self, 0, reach)?.at ?? 0);
    const lineEnd = path.cum.at(-1) ?? 0;
    // The lane at the car, without its shift: what is beside or behind it is measured from here.
    const here = this.lanePoint(graph, c.seg, c.dir, Math.min(c.s, c.seg.length));
    const across = (p: Vector3) => (p.x - here.pos.x) * here.dir.z - (p.z - here.pos.z) * here.dir.x;
    const along = (p: Vector3) => (p.x - here.pos.x) * here.dir.x + (p.z - here.pos.z) * here.dir.z;
    const selfAlong = along(self);
    const bodyLeft = across(self);
    const ownHalfWidth = c.vehicle ? c.vehicle.width / 2 : 0.92;
    const sights: RiderSight[] = [];
    for (const o of this.kerbRiders) {
      const flagged = this.riderOf(o);
      // A bus whose flag has come down (it shuts its doors to pull out, 第31条の2) stays in the sights
      // of a car still holding a decision on it, and of no other car: one beside it goes on by it with
      // its decision held, one not yet beside it stays behind it (STAY_BEHIND; none starts to go by it
      // now). Why: dropped from the sights, a car beside it or out to go by it went back to its line at
      // once, into the bus (0.16 m into it, two-way 10.25 m with はみ出し禁止; stepKerb keeps a car from
      // moving back left only toward a rider in its sights).
      const isHeldHere = flagged === null && isHeldBy(c.kerb, o);
      const rider = flagged ?? (isHeldHere ? { halfWidth: (o.vehicle?.width ?? 1.84) / 2 } : null);
      const isPlaced = Number.isFinite(o.rear.x);
      if (o === c || !rider || !o.alive || !isPlaced) continue;
      // A bus does not weigh a bus at its stop (a flag of its pilot's, up or held): it waits behind it
      // on the same line (laneSpot), as before buses had flags. Why: kerbPass weighs the room as if the
      // car keeps to its line, and a bus going by pulled in for its own stop just past the other's (its
      // pilot's shift, added in `shifted`) and moved left into the bus beside it (1.68 m into it, one-way
      // 3 lanes, its pole 24 m past the other's; PR review of 2026-12-05).
      // Why not every piloted car (`c.pilot !== null`): a car whose pilot does not stand at stops (the
      // tests' lorries under `onward`) has no pull-in of its own, and goes by as any car does.
      // Why not kerbPass weighing the car's own pull-in: it is shared with AutoDriver and has no input for it.
      const isBusBehindBus = o.kerbRider === null && c.pilot?.standingRider !== undefined;
      if (isBusBehindBus) continue;
      const isSameLevel = Math.abs(o.ground - c.ground) < 3.5;
      if (!isSameLevel || !this.isHeadedAlong(o, here.dir)) continue;
      const p = o.object.position;
      const on = placeOnRoute(path, p, 0, reach);
      const isAtLineEnd = on !== null && (on.at <= 1e-6 || on.at >= lineEnd - 1e-6);
      const isOffLineEnd = on !== null && isAtLineEnd && on.dist > Math.abs(on.lateral) + 1e-6;
      const isOnLine = on !== null && on.at > selfAt + 0.5 && !isOffLineEnd;
      const ahead = isOnLine ? on.at - selfAt : along(p) - selfAlong;
      const left = isOnLine ? on.lateral : across(p);
      const isNear = isOnLine || Math.abs(ahead) < c.half + o.half + LATCH_PAST_M.value + 2;
      // Left of its line (a rider right of it, or across the street, is weighed as any car).
      const isAtLeftEdge = left >= 0 && left < carriagewayWidth(o.seg);
      if (!isNear || !isAtLeftEdge) continue;
      const gapNow = sideGap(left, ownHalfWidth, rider.halfWidth) - TRAFFIC_GAP_MARGIN.value;
      const gapBody = sideGap(left - bodyLeft, ownHalfWidth, rider.halfWidth);
      const weigh = (held: Held): KerbPass =>
        flagged
          ? this.weighRider(graph, c, o, {
              gapNow,
              ahead,
              ownHalfWidth,
              cruise,
              here: here.dir,
              herePos: here.pos,
              bodyLeft,
              held,
              player,
              pf,
              ps,
            })
          : STAY_BEHIND;
      // Beside a standing bus it creeps by while still moving out (held, trafficKerb's latch): kerbPass
      // is not asked again there, so isRightClear is asked here, and the car keeps where its body is
      // (its latched shift and its shift, so "never back left while alongside" holds it there too).
      // Its cap is the creep's from the gap its body had when it latched. Why: a lorry creeping by
      // 1.12 m out went on to 1.46 m into a car coming up on its right.
      const latched = c.kerb.latch?.rider === o ? c.kerb.latch.decision : null;
      const bodyOut = Math.max(0, -bodyLeft);
      const latchedPass = latched?.action === "pass" ? latched : null;
      const isLatchedOut =
        flagged !== null &&
        o.kerbRider === null &&
        latchedPass !== null &&
        latchedPass.shift - bodyOut > OUT_TOLERANCE;
      const isBlockedBeside =
        isLatchedOut &&
        !this.isRightClear(c, o, latchedPass.shift, {
          here: here.dir,
          herePos: here.pos,
          bodyLeft,
          ownHalfWidth,
          player,
          pf,
          ps,
        });
      if (isBlockedBeside && latchedPass) {
        c.kerb.latch = { rider: o, decision: { ...latchedPass, shift: bodyOut } };
        c.kerb.shift = Math.min(c.kerb.shift, bodyOut);
      }
      sights.push({ rider: o, ahead, half: o.half, speed: o.speed, gapNow, gapBody, weigh });
    }
    return sights;
  }

  /**
   * kerbPass for rider `o` ahead of `c`, the traffic's way (design §3.3): room from the rider's road
   * (its carriageway and lane, KERB_ROOM_KEEP), across the centre only on a two-way road without
   * はみ出し禁止 whose left side is under 6 m and with nothing oncoming in time (第17条第5項第4号,
   * ONCOMING_LOOK); a left turn within LEFT_TURN_NO_PASS_M; a rider standing just before a 横断歩道 is
   * not passed (第38条第2項, follow "crosswalk"); a bus standing at its stop (its pilot's rider) is
   * not gone by more than STANDING_PASS_MAX_SHIFT_M out, nor moved out for with a road user on the
   * right that the move would cut into (isRightClear); a capped pass not faster than the rider is a follow.
   * `herePos`, `here`: `c`'s lane at the car (its line, without its shift); `bodyLeft`: its body's
   * centre left of that line (m).
   */
  private weighRider(
    graph: RoadGraph,
    c: AiCar,
    o: AiCar,
    at: {
      gapNow: number;
      ahead: number;
      ownHalfWidth: number;
      cruise: number;
      here: Vector3;
      herePos: Vector3;
      bodyLeft: number;
      held: Held;
      player: Vector3;
      pf: Vector3;
      ps: number;
    },
  ): KerbPass {
    // Its own pilot moving it left (a bus pulling in at its stop) toward the rider, now or where the
    // rider is: it stays behind. Why not take the pull-in off the gap: the gap is weighed on the
    // lane's line, and a bus pulled in 2.2–2.7 m off a road of two or three lanes each way went by a
    // rider let be up to 0.48 m into it (Fable's review); the stop comes after the rider anyway.
    const pullIn = Math.max(c.pilot?.shiftAt(c, 0) ?? 0, c.pilot?.shiftAt(c, Math.max(0, at.ahead)) ?? 0);
    if (pullIn > 0) return { action: "follow", reason: "noRoom" };
    // A car parked in its lane just past the rider (PR B3): it would stand for that car beside the
    // rider, which, held at the same car while a car behind moves out, stood with it for good (Node:
    // a 4.3 m street, the car 2.7 m behind and 2.3 m right of the rider, both 110 s). Staying behind,
    // it stands, and the rider goes out round the parked car. Why "noRoom": the parked car takes the
    // room the pass needs; no new reason for the logs. The bicycles only (kerbRider): a 都営バス at its
    // stop is weighed here too since #174, whose going by it was measured without this rule, and the
    // bus does not go out round the parked car as a rider does.
    const isBicycle = o.kerbRider !== null;
    const isParkedPast = isBicycle && this.isParkedInLane(graph, c, at.ahead, at.ahead + c.half * 2 + 4.75);
    if (isParkedPast) return { action: "follow", reason: "noRoom" };
    const seg = o.seg;
    const width = carriagewayWidth(seg);
    const isTwoWay = seg.oneway === 0;
    const room = kerbRoom(width, laneCentreOffset(seg, 0, 1), at.ownHalfWidth, isTwoWay);
    const mayTryCross = isTwoWay && !seg.noOvertake && width / 2 < 6;
    // Rule 3 needs nothing across: the oncoming look only when it would be read.
    const isOwnEnough = ENOUGH_GAP.value - at.gapNow <= room.roomOwn + 1e-9;
    // The speed it would pass at across the centre: under ENOUGH_GAP there, the band's cap, so the
    // pass takes longer and the oncoming comes farther in that time (not its cruise's time).
    const gapAcross = at.gapNow + Math.min(ENOUGH_GAP.value - at.gapNow, room.roomAcross);
    const acrossCap = gapAcross >= ENOUGH_GAP.value - 1e-9 ? Infinity : slowPassKmh(gapAcross) / 3.6;
    const passSpeed = Math.min(Math.max(c.speed, at.cruise), acrossCap);
    const isClear = mayTryCross && !isOwnEnough && this.isClearToCross(c, o, { ...at, passSpeed });
    const crossBlock = !isTwoWay
      ? null
      : seg.noOvertake
        ? "noOvertake"
        : mayTryCross && !isClear
          ? "oncoming"
          : null;
    const decision = kerbPass({
      gapNow: at.gapNow,
      roomOwn: room.roomOwn,
      roomAcross: room.roomAcross,
      mayCross: isClear,
      crossBlock,
      isRiderYielding: this.riderOf(o)?.isYielding?.() ?? false,
      isTurningLeftSoon: this.isTurningLeftWithin(graph, c, LEFT_TURN_NO_PASS_M.value),
      held: at.held,
    });
    // 第38条第2項 has no exception for bicycles (第30条 and 第38条第3項 do): staying behind keeps it
    // without the stop-then-go of its own (as AutoDriver.weighRider).
    const isAtCrosswalk = decision.action !== "follow" && this.isJustBeforeCrosswalk(o);
    if (isAtCrosswalk) return { action: "follow", reason: "crosswalk" };
    // Weighed only with a flag up (riderSights): without a kerbRider of its own, its pilot's flag.
    const isStandingBus = o.kerbRider === null;
    const isOutOfLooks =
      isStandingBus && decision.action === "pass" && decision.shift > STANDING_PASS_MAX_SHIFT_M;
    if (isOutOfLooks) return { action: "follow", reason: "noRoom" };
    const isWayOutBlocked =
      isStandingBus && decision.action === "pass" && this.isWayOutBlocked(c, o, decision.shift, at);
    if (isWayOutBlocked) return { action: "follow", reason: "noRoom" };
    // Only while its body still has to move out (right of its line by less than the pass's shift, by
    // more than trafficKerb's OUT_TOLERANCE). Why not once out too: a car already out keeps its line,
    // and turned to a follow by a car coming up on its right then, it would drop back or move back
    // beside the bus's tail; the one coming up is the one to mind it. Why the body and not kerb.shift:
    // the shift moves at SHIFT_RATE whether the car moves or not, and the body follows it only as the
    // car goes on: a slow car's shift was out in 1.3 s with its body 0.3 m out, and gated on the shift
    // its body went on 0.35–0.45 m out with a car coming up 20 m behind on its right.
    const isMovingOut =
      isStandingBus && decision.action === "pass" && decision.shift + at.bodyLeft > OUT_TOLERANCE;
    const isBlockedRight = isMovingOut && !this.isRightClear(c, o, decision.shift, at);
    if (isBlockedRight) {
      // Held where its body is: a follow it is too late for keeps the shift stepKerb commanded
      // (dropping back), and the body, behind that shift, went on 0.40 m out toward the car it had
      // found there (one coming up 20 m behind). Why here and not in stepKerb: that is
      // the riders' (T1) too, and a rider moving out keeps its shift for the reason it has there.
      c.kerb.shift = Math.min(c.kerb.shift, Math.max(0, -at.bodyLeft));
      return { action: "follow", reason: "noRoom" };
    }
    return withOvertakeMargin(decision, o.speed);
  }

  /**
   * Something standing on `c`'s way out past standing bus `o` (CarPilot.standingRider): its centre
   * ahead of `c`'s, within the looks' 2.2 m of `c`'s line moved `shift` right, and its rear short of
   * where `c` would stand behind it once its own rear is LATCH_PAST_M past the bus's front (the look's
   * standstill behind a sedan, WAY_OUT_STANDSTILL_M between the bodies): a traffic car under 1 m/s,
   * the player's car under 1 m/s, or a vehicle outside the AI (extraObstacles, the robotaxi: no speed
   * known), the bus itself left out. WAY_BACK_M farther on, the same right of its body were it on its
   * line (not on its line: one there is the car in front of a car back on its line, as on main).
   * Why: going by with such a car there, the cars came up to it and stood beside the bus, and the bus
   * could not pull out past them: 300 s on, the bus and 4–5 cars still stood (24 of 32 runs, the
   * player's car 2.4–3.2 m right of the line and 10–14 m past the bus; PR review of 2026-12-06). As on
   * main, they wait behind the bus, and it goes. Why WAY_BACK_M on: its body comes back to its line
   * only as it goes on, and the look (reaching right as far as the body is out) stood it behind the
   * player's car standing there with its body still out, for as long as that stood (103 of 180 runs
   * with it 20–40 m past the bus, the probe of 2026-12-06); before the look reached that far, it went
   * by it up to 0.41 m into it.
   * Why not the moving ones too: the look follows them as they go on, as any car ahead; one that comes
   * to a stop after the car is beside the bus holds the bus (follow's isCarBeside).
   * Why not leave the other riders at the left edge out (kerbPass weighs them in their turn): at the
   * left edge they are out of the band of a line moved right, and the tests went the same either way.
   */
  private isWayOutBlocked(
    c: AiCar,
    o: AiCar,
    shift: number,
    at: { ahead: number; ownHalfWidth: number; here: Vector3; herePos: Vector3; player: Vector3; ps: number },
  ): boolean {
    const dir = at.here;
    const self = c.object.position;
    const farEnd = at.ahead + o.half + LATCH_PAST_M.value + 2 * c.half + WAY_OUT_STANDSTILL_M;
    const isOnWayOut = (p: Vector3, half: number, halfWidth: number) => {
      const along = (p.x - self.x) * dir.x + (p.z - self.z) * dir.z;
      // Left of its line (leftOf is (z, −x)), and of the line moved `shift` right.
      const left = (p.x - at.herePos.x) * dir.z - (p.z - at.herePos.z) * dir.x;
      const isInBand = Math.abs(left + shift) < 2.2;
      const isSameLevel = Math.abs(p.y - self.y) < 3.5;
      const isAhead = along > 0 && isInBand && isSameLevel;
      const isRightOfLine = -left - halfWidth >= at.ownHalfWidth;
      const isOnWayBack = along - half < farEnd + WAY_BACK_M && isRightOfLine;
      return isAhead && (along - half < farEnd || isOnWayBack);
    };
    for (const x of this.cars) {
      const isOther = x !== c && x !== o && x.alive && Number.isFinite(x.rear.x);
      const isStanding = Math.abs(x.speed) < 1;
      const halfWidth = x.vehicle ? x.vehicle.width / 2 : 0.92;
      const isOnIt = isOnWayOut(x.object.position, x.half, halfWidth);
      if (isOther && isStanding && isOnIt) return true;
    }
    const isPlayerStanding = Math.abs(at.ps) < 1;
    if (isPlayerStanding && isOnWayOut(at.player, CAR_HALF.z, CAR_HALF.x)) return true;
    return this.extraObstacles.some((p) => isOnWayOut(p, CAR_HALF.z, CAR_HALF.x));
  }

  /**
   * Nothing on `c`'s right that moving out to `shift` right of its line would cut into or close in
   * front of (第26条の2第2項, as a rider's isRearClear): no road user on its level, right of its body
   * were it on its line and within SLOW_LEAST_GAP of where its body would be, that is alongside it (its
   * rear up to 1 m past `c`'s front, its front up to 1 m short of `c`'s rear), whatever its heading, or
   * behind it within ROADWAY_REAR_CHECK_M of `c`'s centre going its way (heading within 60°) and coming
   * on (1 m/s or more, as isRearClear: one standing comes on no more). The vehicles outside the AI
   * (extraObstacles, the robotaxi: no heading nor speed known) count as coming; the player's car is CAR_HALF.
   * Why not only one faster than `c` (or than the pass's cap): tried for a slower player's car `c` was
   * overtaking (6 m/s, in and out of the 25 m behind), it let `c` move out sooner and the player's car
   * then came up beside it: 0.58 m into it at worst instead of 0.15 m (the review's 90 runs of a
   * player's car ahead at 0–6 m/s, 2026-12-06).
   * Why not the look: it takes in only what is ahead of the car's centre, and moving out 1.04–1.39 m
   * past a standing bus the car drove into the player's car beside or behind it on its right (two-way
   * 14 m, 0.39–1.19 m into it; 0.2–0.6 m off before buses were passed, PR review of 2026-12-06).
   * Why not isRearClear itself: its band (1.5 m left to 4.5 m right of the rider) takes in the car
   * following on the same line, which the move does not cut in front of; it would hold a car with
   * anything behind it. Why "right of its body on its line": the same, for the car behind on its line
   * swaying by millimetres, or itself moving out for the same bus behind it (its look keeps it behind).
   * Why alongside whatever its heading: a body there is in the way of the move however it points (a
   * car turned across the road, reversing); behind, only one coming its way closes in.
   * Why SLOW_LEAST_GAP: the least gap kerbPass leaves beside anything moving; at it, the cars still
   * move out by 0.20–0.54 m for a bus on three lanes each way with the player's car in the next
   * lane's centre (3.25 m right, the review's).
   */
  private isRightClear(
    c: AiCar,
    o: AiCar,
    shift: number,
    at: {
      here: Vector3;
      herePos: Vector3;
      bodyLeft: number;
      ownHalfWidth: number;
      player: Vector3;
      pf: Vector3;
      ps: number;
    },
  ): boolean {
    const dir = at.here;
    const self = c.object.position;
    // Its body's right side, right of its line: on its line, and out there with the gap kept. Why
    // on its line and not where the body is now: partly out, its body's right side passed the left
    // side of the car it was moving out into, that car was taken for one following on its line, and
    // the body went on 0.35–0.41 m out into it.
    const rightOnLine = at.ownHalfWidth;
    const rightOut = shift + at.ownHalfWidth + SLOW_LEAST_GAP.value;
    const isInWay = (
      p: Vector3,
      heading: Vector3 | null,
      speed: number | null,
      half: number,
      halfWidth: number,
    ) => {
      // Its left side right of `c`'s line (leftOf is (z, −x), negated).
      const leftSide = -((p.x - at.herePos.x) * dir.z - (p.z - at.herePos.z) * dir.x) - halfWidth;
      const isOnRight = leftSide >= rightOnLine && leftSide < rightOut;
      const along = (p.x - self.x) * dir.x + (p.z - self.z) * dir.z;
      const reach = c.half + half + 1;
      const isAlongside = along >= -reach && along <= reach;
      const isSameWay = heading === null || heading.x * dir.x + heading.z * dir.z > 0.5;
      const isMoving = speed === null || speed >= 1;
      const isComing = isSameWay && isMoving && along < 0 && along >= -ROADWAY_REAR_CHECK_M.value;
      const isSameLevel = Math.abs(p.y - self.y) < 3;
      return isOnRight && (isAlongside || isComing) && isSameLevel;
    };
    const heading = new Vector3();
    for (const x of this.cars) {
      if (x === c || x === o) continue;
      const halfWidth = x.vehicle ? x.vehicle.width / 2 : 0.92;
      heading.set(Math.sin(x.yaw), 0, Math.cos(x.yaw));
      if (isInWay(x.object.position, heading, x.speed, x.half, halfWidth)) return false;
    }
    if (isInWay(at.player, at.pf, Math.abs(at.ps), CAR_HALF.z, CAR_HALF.x)) return false;
    return !this.extraObstacles.some((p) => isInWay(p, null, null, CAR_HALF.z, CAR_HALF.x));
  }

  /**
   * Whether a car parked in `c`'s lane (as the look takes one: within 0.9 m of the lane's line) lies
   * between `from` and `to` metres ahead of `c` along its lane.
   */
  private isParkedInLane(graph: RoadGraph, c: AiCar, from: number, to: number): boolean {
    const path = this.lanePath(graph, c, Math.max(0, to) + c.half);
    const selfAt = Math.max(0, placeOnRoute(path, c.object.position, 0, to + c.half)?.at ?? 0);
    return this.parked.some((p) => {
      const isNear = p.object.position.distanceTo(c.object.position) < to + 10;
      const on = isNear ? placeOnRoute(path, p.object.position, 0, to + c.half) : null;
      const ahead = on ? on.at - selfAt : -Infinity;
      return on !== null && on.dist < 0.9 && ahead > from && ahead < to;
    });
  }

  /**
   * Nothing oncoming in the time a pass across the centre takes (ONCOMING_LOOK): the traffic cars and
   * the player's car within its band heading against `c`'s way (more than 120° off it), and the
   * vehicles outside the AI (extraObstacles, the robotaxi: no heading nor speed known, so each in the
   * band counts as oncoming at the road's limit). Along the straight line of `c`'s lane at the car.
   */
  private isClearToCross(
    c: AiCar,
    o: AiCar,
    at: { ahead: number; passSpeed: number; here: Vector3; player: Vector3; pf: Vector3; ps: number },
  ): boolean {
    const { rangeM, rightM } = ONCOMING_LOOK.value;
    const self = c.object.position;
    const dir = at.here;
    const list: Oncoming[] = [];
    const add = (p: Vector3, heading: Vector3 | null, speed: number) => {
      const dx = p.x - self.x;
      const dz = p.z - self.z;
      const ahead = dx * dir.x + dz * dir.z;
      const right = -(dx * dir.z - dz * dir.x);
      const isInBand = ahead > 0 && ahead <= rangeM && right > -1 && right <= rightM;
      const isOncoming = heading === null || heading.x * dir.x + heading.z * dir.z < -0.5;
      if (isInBand && isOncoming && Math.abs(p.y - self.y) < 3.5 + 0.15 * ahead) list.push({ ahead, speed });
    };
    const heading = new Vector3();
    for (const x of this.cars) {
      if (x === c || x === o) continue;
      add(x.object.position, heading.set(Math.sin(x.yaw), 0, Math.cos(x.yaw)), x.speed);
    }
    add(at.player, at.pf, at.ps);
    const limit = speedLimit(c.seg) / 3.6;
    for (const p of this.extraObstacles) add(p, null, limit);
    return isOncomingClear(at.ahead, 2 * c.half, 2 * o.half, at.passSpeed, o.speed, list);
  }

  /** Whether `c` turns left at a junction within `metres` of its centre along its route (streets). */
  private isTurningLeftWithin(graph: RoadGraph, c: AiCar, metres: number): boolean {
    let toEnd = c.seg.length - c.s;
    let seg = c.seg;
    let dir = c.dir;
    for (let k = 0; k < 4 && toEnd < metres; k++) {
      const next = this.upcoming(graph, c, k);
      if (!next) return false;
      const tIn = this.lanePoint(graph, seg, dir, seg.length).dir;
      const tOut = this.lanePoint(graph, next.seg, next.dir, 0).dir;
      if (movementOf(tIn, tOut) === "left") return true;
      toEnd += next.seg.length;
      seg = next.seg;
      dir = next.dir;
    }
    return false;
  }

  /**
   * A rider standing with its front within CROSSWALK_JUST_BEFORE short of a 横断歩道 (or a metre over
   * it), on its road or the next one it takes (crossings; none known: never).
   */
  private isJustBeforeCrosswalk(o: AiCar): boolean {
    if (o.speed >= RIDER_STANDING || this.crossings.length === 0) return false;
    const front = o.s + o.half;
    const next = o.route[0];
    const isJustBefore = (seg: Segment, dir: 1 | -1, s: number, from: number) => {
      const d = from + (dir === 1 ? s : seg.length - s) - front;
      return d >= -1 && d <= CROSSWALK_JUST_BEFORE;
    };
    return this.crossings.some(
      (x) =>
        (x.seg === o.seg && isJustBefore(o.seg, o.dir, x.s, 0)) ||
        (next !== undefined && x.seg === next.seg && isJustBefore(next.seg, next.dir, x.s, o.seg.length)),
    );
  }

  /**
   * What kerbLook found, for the riders and the logs: a rider stayed behind (a follow, or a pass the
   * car is not out for yet: stuck so behind a standing rider, it is followed too) has a car following it now (followedS); traffic_kerb_pass when the decision on a rider
   * changes, traffic_kerb_follow once 10 s behind the same rider and every 30 s after.
   */
  private noteKerb(c: AiCar, step: KerbStep): void {
    const followed = step.followed;
    const isFollowing = followed !== null;
    const rider = followed ? (followed.rider as AiCar) : null;
    if (isFollowing && rider) rider.followedAt = this.time;
    const noted = step.noted;
    const r1 = (v: number) => Math.round(v * 10) / 10;
    if (!noted) {
      c.kerbLog.pass = null;
    } else {
      const d = noted.decision;
      const of = noted.rider as AiCar;
      const reason = d.action === "follow" ? d.reason : null;
      const capKmh = d.action === "pass" && Number.isFinite(d.capMps) ? r1(d.capMps * 3.6) : null;
      const crossesCentre = d.action === "pass" && d.crossesCentre;
      // Capped or not, not the cap itself: it moves with the gap by 0.1 km/h a frame.
      const key = `${of.id}/${d.action}/${reason}/${capKmh === null ? "free" : "capped"}/${crossesCentre}/${noted.beside}`;
      if (key !== c.kerbLog.pass) {
        c.kerbLog.pass = key;
        log("traffic_kerb_pass", {
          carId: c.id,
          riderId: of.id,
          segId: of.seg.id,
          action: d.action,
          reason,
          gapM: Math.round(noted.gap * 100) / 100,
          shiftM: Math.round((d.action === "pass" ? d.shift : 0) * 100) / 100,
          capKmh,
          crossesCentre,
          beside: noted.beside,
        });
      }
    }
    const kept = c.kerbLog.follow;
    const reason = followed?.reason;
    if (!rider || reason === undefined) {
      c.kerbLog.follow = null;
      return;
    }
    const isSameFollow = kept !== null && kept.riderId === rider.id;
    const follow = isSameFollow ? kept : { riderId: rider.id, since: this.time, nextAt: this.time + 10 };
    c.kerbLog.follow = follow;
    if (this.time < follow.nextAt) return;
    follow.nextAt = this.time + 30;
    log("traffic_kerb_follow", {
      carId: c.id,
      riderId: rider.id,
      segId: rider.seg.id,
      followS: r1(this.time - follow.since),
      reason,
      widthM: r1(carriagewayWidth(rider.seg)),
    });
  }

  /** A rider's followedS: counts while a car stays behind it, back to 0 a second after none does. */
  private tickFollowed(c: AiCar, dt: number): void {
    const since = this.time - c.followedAt;
    const isFollowed = since <= Math.max(0, dt) + 1e-6;
    if (isFollowed) c.followedS += Math.max(0, dt);
    else if (since > 1) c.followedS = 0;
  }

  /** The next car to appear, at a place and a speed (QA: a main-line car timed to a merge). */
  private placeNext: { seg: Segment; s: number; speed: number } | null = null;

  /**
   * Put a car on `seg` at `s` (m along its travel) driving at `speed` (m/s), on the next update (QA).
   * A negative `s` is that far before the segment's start, on the chunks of its run leading into it
   * (a main-line car timed to a merge starts further back than the trunk chunk is long).
   */
  placeCar(seg: Segment, s: number, speed: number): void {
    const at = this.graph ? backAlongRun(this.graph, seg, s) : { seg, s: Math.max(0, s) };
    this.placeNext = { ...at, speed };
  }

  /**
   * Put a car of `kind` on the road under a pilot, now (it is placed on its lane at the next update):
   * the traffic drives it as its own, but its pilot picks its roads, its cruise, where it halts and how
   * far left it drives (CarPilot). It is not counted against the hour's target, never taken off for
   * it, and never leaves by itself: its owner releases it (release()), or it is lost when a new graph
   * has no road for it (`alive` false). It draws nothing from the spawn's random state.
   * Null (nothing put): no graph, `seg` is not in it, or the kind's model is not loaded yet (a bus
   * drawn as a small car would keep a small car's gap and collider; the owner asks again later).
   * Where it appears is the owner's to choose (out of view, as a spawn): it is put where asked.
   */
  adopt(spec: AdoptSpec): AdoptedCar | null {
    const graph = this.graph;
    const isOnGraph = graph !== null && graph.segments.includes(spec.seg);
    if (!isOnGraph) return null;
    const look = (spec.loadSeed >>> 5) % VEHICLE_LOOKS;
    const vehicle = spec.vehicle ?? (hasVehicleModel(spec.kind) ? createVehicle(spec.kind, look) : null);
    if (!vehicle) return null;
    const { seg, dir } = spec;
    const s = Math.max(0, Math.min(seg.length, spec.s));
    const along = dir === 1 ? s : seg.length - s;
    const { pos } = graph.sample(seg, along);
    const deckY = seg.elev ? graph.surfaceY(seg, along) : null;
    const object = vehicle.object;
    // How to build it again for a saved violation's replay (replayClip.ts).
    object.userData.replay = { type: "vehicle", kind: spec.kind, look };
    this.scene.add(object);
    const seed = spec.loadSeed >>> 0;
    const car: AiCar = {
      id: this.nextId++,
      object,
      seg,
      dir,
      s,
      speed: spec.speed,
      taxi: false,
      vehicle,
      half: vehicle.length / 2,
      body: null,
      ground: deckY ?? this.groundAt(pos.x, pos.z) ?? 0,
      groundCheck: 0,
      // Read only where the pilot does not decide (nothing yet): the owner's seed, not the spawn's.
      serial: seed,
      served: -1,
      waited: 0,
      // Placed on its lane by drive() on the first update (isAdrift), as a spawned car is.
      rear: new Vector3(Number.POSITIVE_INFINITY, 0, 0),
      yaw: 0,
      steer: 0,
      lean: 0,
      wheelbase: spec.wheelbase ?? (spec.kind === "motorbike" ? 1.45 : Math.max(2.4, vehicle.length * 0.58)),
      front: vehicle.wheels.filter((w) => FRONT_WHEEL.test(w.name)),
      route: [],
      deadEnd: 0,
      facing: 0,
      heldBy: null,
      stuck: false,
      claims: [],
      mouthWait: null,
      trail: [],
      backing: null,
      headOnS: 0,
      wants: [],
      noBackUntil: 0,
      goesOnUntil: 0,
      gaveWay: null,
      xwLane: 0,
      lookGap: null,
      firstSeen: null,
      putBackHeld: false,
      placed: false,
      putBackAt: null,
      shovedAt: null,
      blowStoodOut: -1,
      pilot: spec.pilot,
      shiftLag: 0,
      alive: true,
      ...this.massOf(spec.kind, vehicle, seed),
      ...kerbFields(spec.kerbRider ?? null),
    };
    if (spec.accel !== undefined) car.accel = spec.accel;
    if (spec.decel !== undefined) car.decel = spec.decel;
    for (const w of car.front) w.rotation.order = "YXZ";
    this.cars.push(car);
    return car;
  }

  /**
   * Take an adopted car off the road (nothing if it is gone already). Called while update() runs (from
   * a pilot's callback), it takes the car off at the end of that update: `alive` stays true until then.
   * Why not at once: update() walks the cars by index and goes on with the car it is driving (it would
   * give a car already off the road a new body), and taking another car out would shift the index.
   */
  release(car: AdoptedCar): void {
    if (this.isUpdating) {
      this.releaseLater.push(car);
      return;
    }
    const i = this.cars.findIndex((c) => c === car);
    if (i < 0) return;
    const c = this.cars[i];
    this.remove(c);
    this.cars.splice(i, 1);
  }

  /** The cars on the expressway now, and the merges and diverges driven since the page loaded (QA). */
  expresswayStats(): { cars: number; onDeck: number; onRamps: number; merged: number; diverged: number } {
    const onDeck = this.cars.filter((c) => runOf(c.seg) !== null);
    const onRamps = onDeck.filter((c) => classOf(c.seg.line) === "ramp");
    return { cars: this.cars.length, onDeck: onDeck.length, onRamps: onRamps.length, ...this.branches };
  }

  private advance(graph: RoadGraph, c: AiCar): void {
    const next = this.peekNext(graph, c);
    if (next) c.route.shift();
    const link = next ? branchLink(graph.laneLinks, c.seg.id, next.seg.id) : null;
    if (link?.kind === "merge") this.branches.merged++;
    if (link?.kind === "diverge") this.branches.diverged++;
    if (!next) {
      // Dead end or one-way trap: stop at the end and leave once nobody is looking. Why not turn
      // round on the spot (as before): a car does not spin 180° in place. Only one kept in view
      // for long turns round (a three-point turn is not modelled).
      c.s = c.seg.length;
      c.deadEnd += 1 / 60;
      // An adopted car waits there for its pilot (or its owner) instead.
      if (c.deadEnd < 25 || c.pilot) return;
      c.deadEnd = 0;
      c.dir = c.dir === 1 ? -1 : 1;
      c.s = 0;
      return;
    }
    c.deadEnd = 0;
    // The turn into the road it moves on to is still driven out on it (turnFrame); the next one is planned anew.
    const turn = c.turn;
    const isThisTurn = turn?.path && turn.from === c.seg && turn.to === next.seg && turn.toDir === next.dir;
    c.turned = isThisTurn ? turn : null;
    c.turn = null;
    c.dir = next.dir;
    c.s = c.s - c.seg.length;
    c.seg = next.seg;
  }

  /**
   * The hour's target and wide-road mix from the game clock (trafficVolume.ts); logged when the target
   * changes. Without a clock both stay as they were set (the cap and LEGACY_MIX).
   */
  private followClock(): void {
    const ms = this.clock?.();
    if (ms === undefined) return;
    // The tables are read to the minute: nothing to work out again until the minute turns.
    const minute = Math.floor(ms / 60_000);
    if (minute === this.clockMinute) return;
    this.clockMinute = minute;
    const hour = jstHourOfMs(ms);
    const volume = volumeAtHour(hour);
    const target = targetCars(MAX_CARS, volume);
    this.mix = wideMixAt(hour);
    const isSame = target === this.target && this.isTargetLogged;
    this.target = target;
    if (isSame) return;
    this.isTargetLogged = true;
    const { bus, truck10t, truck8t } = this.mix;
    log("traffic_target_changed", {
      target,
      maxCars: MAX_CARS,
      volume: Math.round(volume * 100) / 100,
      clockH: Math.round(hour * 100) / 100,
      heavyPct: Math.round((bus + truck10t + truck8t) * 10) / 10,
      busPct: Math.round(bus * 10) / 10,
      cars: this.genericCount(),
    });
  }

  /**
   * Over the hour's target, take off one car this frame: the farthest from `focus` of those out of
   * view and beyond TRIM_MIN_M, never one placed by placeCar. None qualifying: wait for the next frame
   * (or for cars to leave by themselves). Cars already on the road keep driving whatever the hour (a
   * bus out at midnight drives on until it leaves or is trimmed); the clock only stops new ones.
   */
  private trimToTarget(focus: Vector3): void {
    if (this.genericCount() <= this.target) return;
    let farthest = -1;
    let farthestM = TRIM_MIN_M;
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      // Not yet placed on its lane (it stands at the origin until drive() puts it there).
      const isUnplaced = !Number.isFinite(car.rear.x);
      // Nor an adopted car: its owner decides when it leaves.
      if (car.placed || car.pilot || isUnplaced) continue;
      // Where it was drawn last frame: why not pose() (the lane's point now), it is worked out for
      // every car each frame the road is over the target, and a frame's travel does not matter here.
      const pos = car.object.position;
      const away = pos.distanceTo(focus);
      const isCandidate = away > farthestM && !this.isSeen(pos);
      if (!isCandidate) continue;
      farthest = i;
      farthestM = away;
    }
    if (farthest < 0) return;
    const c = this.cars[farthest];
    this.remove(c);
    this.cars.splice(farthest, 1);
  }

  private spawn(graph: RoadGraph, focus: Vector3): void {
    let tries = 0;
    while ((this.genericCount() < this.target || this.placeNext) && tries < 4) {
      tries++;
      this.serial = nextSpawnSerial(this.serial);
      // A car asked for at a place (the QA hook debug.expressway.trafficAt): there, at its speed.
      const placed = this.placeNext;
      this.placeNext = null;
      // One try in XW_SPAWN_EVERY on the expressway's decks (those that lead back to the streets):
      // drawn from all the segments, a few dozen chunks among two thousand streets would hardly
      // ever get a car. Without the expressway in the graph the draw is the streets' as before.
      const isXwTry = this.xwSpawn.length > 0 && (this.serial >>> 12) % XW_SPAWN_EVERY === 0;
      const seg =
        placed?.seg ??
        (isXwTry
          ? this.xwSpawn[(this.serial >>> 3) % this.xwSpawn.length]
          : graph.segments[this.serial % graph.segments.length]);
      const isCarRoad = seg.line.width >= 4 && isDrivable(seg.line, "traffic");
      if (!isCarRoad) continue;
      // A placed car goes where it is asked: the decks it is put on for a merge may not reach the
      // streets yet while the chunks beyond them are not loaded (it then waits at the end, unseen).
      const isDeadEnd = !placed && this.reach !== null && runOf(seg) !== null && !this.reach.has(seg.id);
      if (isDeadEnd) continue;
      const s = placed?.s ?? (((this.serial >>> 8) % 1000) / 1000) * seg.length;
      const { pos } = graph.sample(seg, s);
      const deckY = seg.elev ? graph.surfaceY(seg, s) : null;
      const d = pos.distanceTo(focus);
      // Appear only where the camera is not looking (open-world spawning), so cars never pop in.
      const isHidden = d <= SPAWN_RADIUS && d >= NEAR_PLAYER_M && !this.isSeen(pos);
      if (!placed && !isHidden) continue;
      // Nor beside a roadway rider (PR B3): on a street under 5.5 m its line is 0.8 m from the lane,
      // and a car put there stood in its body out of view (高円寺南 in Node: 0.16 m off it, then
      // −0.96 m, 2 in 9 rider-hours). Why not keep clear of every car: the draw never looked at the
      // others, and where it puts cars among them is not B3's to change. this.cars, not kerbRiders:
      // that is taken after spawn() runs.
      const isByRider = this.cars.some(
        (o) =>
          o.kerbRider !== null &&
          Math.hypot(o.object.position.x - pos.x, o.object.position.z - pos.z) < SPAWN_RIDER_CLEAR_M,
      );
      if (!placed && isByRider) continue;
      const dir: 1 | -1 = seg.oneway === -1 ? -1 : seg.oneway === 1 ? 1 : this.serial % 2 ? 1 : -1;
      // Nor into a single-file run another car is in, or has claimed, the other way (#194): it would
      // meet it face to face.
      const run = this.singleFile.get(seg);
      const isAgainstRun =
        run !== undefined && seg.oneway === 0 && this.isOpposed(null, run, headingIn(run, seg, dir));
      if (!placed && isAgainstRun) continue;
      // Tokyo's mix: route buses and trucks on the wider roads (their share by the hour, no route
      // bus before 6:00: trafficVolume.ts), motorbikes anywhere.
      const isWide = seg.line.width >= WIDE_ROAD_M;
      const drawn: VehicleKind | null = pickKind(kindRoll(this.serial), isWide, this.mix);
      // Where a timetabled bus runs, the bus drawn comes as an ordinary car: from the same bits, so
      // the draws and every later car stay the same.
      const isBusBarred = drawn === "bus" && this.noGenericBus !== null && this.noGenericBus(seg);
      const kind = isBusBarred ? null : drawn;
      const look = (this.serial >>> 9) % VEHICLE_LOOKS;
      const vehicle = kind && hasVehicleModel(kind) ? createVehicle(kind, look) : null;
      const taxi = !vehicle && this.serial % 5 < 2;
      const color = taxi ? 0x1d2a4a : COLORS[this.serial % COLORS.length];
      const dirt = (this.serial >>> 9) % CAR_DIRT.length;
      const object = vehicle?.object ?? createLowCar({ color, taxi, dirt });
      // How to build it again for a saved violation's replay (replayClip.ts).
      object.userData.replay =
        vehicle && kind ? { type: "vehicle", kind, look } : { type: "lowCar", color, taxi, dirt };
      this.scene.add(object);
      this.cars.push({
        id: this.nextId++,
        object,
        seg,
        dir,
        s: dir === 1 ? s : seg.length - s,
        // Into the flow of the expressway at its pace (it has no junction to start from).
        speed: placed?.speed ?? (deckY !== null ? (speedLimit(seg) / 3.6) * 0.7 : 5),
        taxi,
        vehicle,
        half: vehicle ? vehicle.length / 2 : 2.25,
        body: null,
        ground: deckY ?? this.groundAt(pos.x, pos.z) ?? 0,
        groundCheck: 0,
        serial: this.serial,
        served: -1,
        waited: 0,
        // Placed on its lane by drive() on the first update (isAdrift).
        rear: new Vector3(Number.POSITIVE_INFINITY, 0, 0),
        yaw: 0,
        steer: 0,
        lean: 0,
        wheelbase: kind === "motorbike" ? 1.45 : Math.max(2.4, (vehicle ? vehicle.length : 4.4) * 0.58),
        front: (vehicle?.wheels ?? []).filter((w) => FRONT_WHEEL.test(w.name)),
        route: [],
        deadEnd: 0,
        facing: 0,
        heldBy: null,
        stuck: false,
        claims: [],
        mouthWait: null,
        trail: [],
        backing: null,
        headOnS: 0,
        wants: [],
        noBackUntil: 0,
        goesOnUntil: 0,
        gaveWay: null,
        xwLane: 0,
        lookGap: null,
        firstSeen: null,
        putBackHeld: false,
        placed: placed !== null,
        putBackAt: null,
        shovedAt: null,
        blowStoodOut: -1,
        pilot: null,
        shiftLag: 0,
        alive: true,
        ...this.massOf(kind && vehicle ? kind : taxi ? "jpnTaxi" : "sedan", vehicle, this.serial),
        ...kerbFields(null),
      });
      for (const w of this.cars.at(-1)?.front ?? []) w.rotation.order = "YXZ";
    }
  }

  /**
   * Mass (with driver, people and load), yaw inertia and everyday acceleration and braking of a
   * traffic vehicle of a class: half its launch (grip or power from 36 km/h, as Vehicle drives) and
   * three quarters of its full brake, within what the traffic always did (2.2 and 6 m/s²).
   */
  private massOf(kind: VehicleKind | MassClass, vehicle: VehicleInstance | null, serial: number) {
    const massClass: MassClass =
      kind === "patrol" || kind === "unmarked" || kind === "shirobai" ? "sedan" : kind;
    const spec = VEHICLE_SPECS[massClass];
    const kg = laden(massClass, serial);
    const length = vehicle ? vehicle.length : 4.3;
    const width = vehicle ? vehicle.width : 1.84;
    const launch = Math.min(spec.launchG * 9.81, (spec.powerKw * 850) / (10 * kg));
    return {
      massClass,
      mass: new MassiveBody(kg, yawInertia(kg, length, width), SKID, "vehicle"),
      accel: Math.min(2.2, launch / 2),
      decel: Math.min(6, spec.brake * 0.75),
      hold: 0,
    };
  }

  /**
   * The car whose mass took a blow (massContacts.takeBlows): its scene object and its collider's
   * handle (null: no body). Null: not one of the traffic's cars (a parked car, a person).
   * Why not set the mass's owner: the blows' owner is what the people's loop in main.ts reads as a
   * person, and a car owned there would need telling apart again.
   */
  carOfMass(mass: MassiveBody): { object: Object3D; handle: number | null } | null {
    const c = this.cars.find((car) => car.mass === mass);
    return c ? { object: c.object, handle: c.body?.collider(0)?.handle ?? null } : null;
  }

  /** Class and mass of each car (for tests and the accident record), by its scene object. */
  massOfObject(object: Object3D): { massClass: MassClass; kg: number } | null {
    const c = this.cars.find((car) => car.object === object);
    return c ? { massClass: c.massClass, kg: c.mass.mass } : null;
  }

  private remove(c: AiCar): void {
    c.alive = false;
    retireObject(c.object);
    this.dropBody(c);
  }
}

function hashCoords(coords: number[]): number {
  let h = 2166136261;
  for (let i = 0; i < Math.min(coords.length, 8); i++) {
    h ^= Math.round(coords[i] * 1e5);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/**
 * Where `s` m along `seg`'s travel lies when `s` is negative: walked back over the one-way chunks of
 * the same run, each arriving where the next one leaves, until it falls inside one (or the run
 * starts: there).
 */
export function backAlongRun(graph: RoadGraph, seg: Segment, s: number): { seg: Segment; s: number } {
  const run = runOf(seg);
  const startOf = (x: Segment) => (x.oneway === -1 ? x.to : x.from);
  const endOf = (x: Segment) => (x.oneway === -1 ? x.from : x.to);
  let cur = seg;
  let at = s;
  const seen = new Set<number>([cur.id]);
  while (at < 0) {
    const isOnRun = run !== null && cur.oneway !== 0;
    if (!isOnRun) return { seg: cur, s: 0 };
    const node = startOf(cur);
    const prev = graph.segments.find(
      (p) => p.oneway !== 0 && endOf(p) === node && runOf(p) === run && !seen.has(p.id),
    );
    if (!prev) return { seg: cur, s: 0 };
    seen.add(prev.id);
    cur = prev;
    at += prev.length;
  }
  return { seg: cur, s: Math.min(at, cur.length) };
}
