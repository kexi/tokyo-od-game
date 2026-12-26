import { Vector3 } from "../gpu/math";
import { MAX_STEER, steerLimit, WHEELBASE, type DriveInput } from "../physics/vehicle";
import { isLaneChangeBanned, laneOfOffset, laneWidth } from "../world/laneChange";
import rules from "../physics/vehicleRules.json";
import type { CrosswalkWalker } from "../world/crosswalkYield";
import type { LaneUse, TurnRule } from "../world/regulations";
import {
  CENTRE_LINE_WIDTH_M,
  laneOffset,
  leftOf,
  speedLimit,
  type RoadGraph,
  type Segment,
} from "../world/roads";
import type { GameClock } from "../world/ruleTime";
import {
  headingIn,
  runEntries,
  stepSingleFile,
  waitLine,
  type SingleFileBook,
  type SingleFileUser,
} from "../world/singleFile";
import type { Approach, TrafficControl } from "../world/trafficControl";
import { isRoomBeyondBlocked } from "../world/levelCrossingPlace";
import { movementOf } from "../signals/movement";
import { driverAction, type Movement } from "../signals/plan";
import {
  backOffPath,
  HALF_LENGTH,
  HALF_WIDTH,
  isPushing,
  ManoeuvrePlanner,
  ManoeuvreRunner,
  manoeuvrePedals,
  StuckWatch,
  type ManoeuvreArea,
  type PathPose,
  type Pose,
} from "./autoRecovery";
import {
  crossesTurn,
  crossingsAhead,
  crosswalksOnRoute,
  followSpeed,
  frontSlant,
  IN_LANE,
  isInFrontBand,
  LINED_UP,
  NoseDrift,
  judgeAhead,
  junctionsAhead,
  OWN_HALF,
  OWN_WIDTH_HALF,
  PASS_GAP,
  passPlan,
  placeOnRoute,
  widthBeyond,
  slantOnPath,
  QUEUE_GAP,
  STANDING_SPEED,
  type CrossingRef,
  type DriveObstacle,
  type DriveSource,
  type JunctionAhead,
  type Seen,
  type Verdict,
} from "./autoTraffic";
import { CrosswalkKeeper } from "./crosswalkKeeper";
import { type Corner, laneCentre } from "./drivePath";
import {
  AUTOPILOT_GAP_MARGIN,
  AUTOPILOT_LANE_LINE_KEEP,
  AUTOPILOT_OVERTAKE_MARGIN,
  AUTOPILOT_SLOW_PASS_KMH,
  heldOf,
  kerbPass,
  LATCH_PAST_M,
  LEFT_TURN_NO_PASS_M,
  RIDER_HALF_WIDTH,
  SHIFT_RATE,
  sideGap,
  type KerbPass,
} from "./kerbPass";
import { signalSideOf } from "./junctionTurn";
import { axisAt, laneAt, progressOn, type Route } from "./navigation";
import { isOnGround } from "../world/roadClass";
import { crossingArms } from "../world/roadMarkings";
import { drivingRoute, isUturnBanned, routingState, type RouteStart } from "./drivingRoute";
import type { DrivingRoutePlanner } from "./drivingRoutePlanner";
import { log, newSpan, warn } from "../log";
import { runOf } from "../world/laneLinks";
import { bendSpeedAhead, mainCarsAt, mergeSpeedCap, taperOf } from "./merging";

/**
 * Another road user on the same level as `from`: not a car on the street under a viaduct, nor one
 * up on the deck over the street (they are metres apart in height and never meet). The allowance
 * grows with the distance, for a street's own slope.
 */
const isSameLevel = (from: Vector3, p: Vector3) => {
  const d = Math.hypot(p.x - from.x, p.z - from.z);
  return Math.abs(p.y - from.y) < 3 + 0.15 * d;
};

/**
 * PLATEAU paving under a segment: the street's, or none up on an expressway deck. The paving is a
 * plan (x, z) test, so over a deck it answers for the street's pavements metres below. Why not ask
 * it with the height: the PLATEAU paving has none (it is drawn on the ground), and a deck has its
 * kerbs (高欄) in the segment's own width.
 */
export function pavementUnder(
  seg: Segment,
  isPavement: ((x: number, z: number) => boolean) | undefined,
): ((x: number, z: number) => boolean) | undefined {
  return isOnGround(seg.line) ? isPavement : undefined;
}

/**
 * A node where every road is an expressway deck (a merge, a diverge, a seam): no 交差点. The merge
 * has its own rule (第75条の6, AutoDriver.merge). As a junction the main line was a priority road
 * crossing the ramp and the car slowed to 徐行 at every entrance's node with nobody about. A deck's
 * end joined straight to a street (another road at the node is no deck) stays a junction.
 */
export function isDeckOnlyNode(j: Pick<JunctionAhead, "inSeg" | "others">): boolean {
  return isDeckSeg(j.inSeg) && j.others.every(isDeckSeg);
}

const isDeckSeg = (seg: Segment) => runOf(seg) !== null;

/** junctionsAhead without the nodes of the decks (isDeckOnlyNode). */
function streetJunctionsAhead(route: Route, world: DriveWorld, from: number, to: number): JunctionAhead[] {
  return junctionsAhead(route, world.graph, world.control, from, to).filter((j) => !isDeckOnlyNode(j));
}

export { laneCentre } from "./drivePath";
export { isUturnBanned };
export type { DriveObstacle } from "./autoTraffic";

/**
 * Self-driving that keeps every rule (the robotaxi and the player's 自動運転モード): it drives the
 * legal route (one-way streets, 通行禁止 and 指定方向外進行禁止 in force), keeps left in its lane
 * at or under the limit, slows for turns, stops at the stop line for red and for yellow when it
 * can (施行令 第2条), stops fully at 一時停止 (第43条), and waits for people ahead.
 * Like a driver it only works the wheel and the pedals (DriveInput) of a car that the physics
 * moves: steering by pure pursuit of a point ahead on the route's driven path (in the lane and
 * round each corner as 第34条 has it, the curve the navigation shows), speed by feed-forward plus a
 * proportional term.
 *
 * Round other traffic (autoTraffic.ts): it keeps the 車間距離 of 第26条, waits in a queue, passes a
 * parked or stalled car where 第17条第5項・第30条 allow, yields at junctions (第36条・第37条・
 * 第43条) and does not enter a junction or crosswalk it could not leave (第50条). Off its lane
 * (autoRecovery.ts) — on a pavement, facing the wrong way, nose to a wall, at a dead end — it works
 * out a manoeuvre with reversing and 切り返し; stuck, it backs off and tries again, and after a few
 * failed goes it gives up (`gaveUp`) for the caller to hand the car back.
 */
export type DriveWorld = {
  graph: RoadGraph;
  control: TrafficControl;
  turnRules: TurnRule[];
  clock: GameClock;
  /** People in the road (and anything else to wait for): never passed. */
  obstacles: Vector3[];
  /** Vehicles about (traffic, parked cars, the player's car), to follow, queue behind or pass. */
  vehicles?: DriveObstacle[];
  /** PLATEAU paving: a lane that would put the car on it is not a lane (GSI 幅員 incl. 歩道). */
  isPavement?: (x: number, z: number) => boolean;
  /** 進行方向別通行区分 at junction approaches (第35条第1項). */
  laneUse?: readonly LaneUse[];
  /** 横断歩道 (第30条第3号・第50条第2項). */
  crossings?: readonly CrossingRef[];
  /** People crossing or waiting to cross near a place (第38条). Absent: only those in its way stop it. */
  walkersNear?: (p: Vector3) => readonly CrosswalkWalker[];
  /**
   * The single-file streets and who is in them (TrafficAI.singleFileBook): the car waits at the mouth of
   * one taken the other way, as the traffic does. Absent: it drives in as on any street.
   */
  singleFile?: SingleFileBook;
  /**
   * Whether the car's body at a pose (chassis centre x, z and heading) is clear of buildings, poles
   * and the other fixed colliders (autoRecovery.ts rapierClearance). Without it manoeuvres only
   * avoid the vehicles and people listed here.
   */
  isClear?: (x: number, z: number, yaw: number) => boolean;
  /**
   * Height of the ground (or the deck) at (x, z) beside the height `nearY`, null where it is not known.
   * Absent: the car takes every road for level.
   */
  groundAt?: (x: number, z: number, nearY: number) => number | null;
  /**
   * 緊急自動車 in an emergency (赤色の警光灯・サイレン): may go on at a red signal after slowing
   * to make sure it is safe (第39条第2項), so it creeps through instead of waiting.
   */
  isEmergency?: boolean;
  /**
   * Where the route is chosen off the page's frame (drivingRoutePlanner.ts): planAsync and update's
   * re-plans ask it and hold the brake until the reply. Absent: chosen at once, on this frame.
   */
  planner?: DrivingRoutePlanner;
};

const ACCEL = 1.8; // m/s², gentle for passengers
/** Game tuning for a lit pursuit on an open main road. Narrow streets and 30 zones keep their pace. */
const PURSUIT = { accel: 3, extraKmh: 25, maxKmh: 80, minLimit: 40 } as const;
/**
 * Not getting going (pressOn) for CLIMB_AFTER_S: so much more accelerator each second, at most (shares of
 * the pedal). On the level ACCEL has the car going before that, so it pulls off as gently as ever; and
 * well inside the 1.5 s after which a car pressing on against something backs off (StuckWatch).
 */
const CLIMB_AFTER_S = 0.65;
const CLIMB_RATE = 0.8;
const CLIMB_MOST = 0.35;
const BRAKE = 4.5;
/** m/s²: how firmly the speed is planned down before a corner, a turn or a junction it yields at. */
const SLOWING_MPS2 = 2.5;
/** A road falling by less than this (m per m) is braked on as a level one: the ground's own unevenness. */
const LEVEL_FALL = 0.02;
/** The steepest fall it brakes for: more is a step in the ground data (a wall's foot), not a road. */
const STEEPEST_FALL = 0.4;
/** How far apart (m) the ground ahead is asked, each beside the last: a deck's stays its own. */
const FALL_STEP_M = 4;
const FALL_LOOK_M = 40;
/** At most this share of a planned slowing is given up for the slope's pull. */
const EASED_MOST = 0.6;
const TURN_SPEED = 4.2; // m/s (15 km/h) through left/right turns
/** On a street, the curvature windows bendSpeedAhead reads start this far behind the car (m). */
const STREET_BEND_BEHIND = 15;
const STOP_GAP = 3.2; // front bumper this far before a stop line / obstacle
/** The car does not start over a 踏切 this few seconds (or less) before its alarm starts. */
const RAIL_START_MARGIN_S = 4;
const OFF_ROUTE = 14; // m from the route (bumped, spun): plan again from where the car is
// Throttle that balances the chassis' linear damping at a speed (0.12·m·v / engine force).
const DRAG_THROTTLE = 0.029;
/** The ground under the car is asked this far (m) before and behind its middle. */
const AXLE_M = WHEELBASE / 2;
/** Someone near the car: their feet and velocity (m/s), as seen over the last looks. */
type Walker = { feet: Vector3; x: number; z: number; vx: number; vz: number };
/** From the car's body, its middle at `at` and heading `yaw`, to the body of someone at a place (m; 0 or below: touching). */
const roomBeside = (at: { x: number; z: number }, yaw: number, x: number, z: number) => {
  const dx = x - at.x;
  const dz = z - at.z;
  const along = Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw)) - HALF_LENGTH;
  const across = Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw)) - HALF_WIDTH;
  const isOutside = along > 0 || across > 0;
  const toFeet = isOutside ? Math.hypot(Math.max(0, along), Math.max(0, across)) : Math.max(along, across);
  return toFeet - PERSON_HALF;
};
/** The pull (m/s²) along a road falling by `fall` metres a metre. */
const pullOf = (fall: number) => {
  const over = Math.max(0, Math.min(STEEPEST_FALL, fall) - LEVEL_FALL);
  return (rules.gravity * over) / Math.hypot(1, over);
};
const HOLD: DriveInput = { throttle: 0, brake: 1, steer: 0, handbrake: false, brakeOnly: true };
const DEG = Math.PI / 180;
/** Off its lane: further than this from the path, or turned further than MISALIGNED from it. */
const OFF_LANE = 4.5;
/** Beyond a road's half width a car still counts as on it (m), as carriagewaysAt's margin in offLane. */
const ROAD_MARGIN = 1;
const MISALIGNED = 50 * DEG;
/** Stuck this many times without getting 25 m on: give up. */
const MAX_ATTEMPTS = 3;
const ATTEMPT_PROGRESS = 25;
/** Waiting behind a blockage it may not pass (or something it cannot judge) this long: give up. */
const BLOCKED_GIVE_UP = 30;
const UNSURE_GIVE_UP = 60;
const SIGNAL_LEAD = 3; // s of 合図 before moving across (施行令 第21条: 3 秒前)
/** 発進: slower than this (m/s) the car is standing, and a new route arms the SIGNAL_LEAD of 合図. */
export const STANDING_MPS = 0.3;
/** 発進: wanting more than this, or moving faster than this (m/s), is moving off. */
export const MOVING_MPS = 0.5;
/** 発進: a stop to wait at or a car ahead within this (m) means it only goes on, without the 合図. */
export const MOVE_OFF_CLEAR_M = 15;
const PASS_TOP = 20 / 3.6; // m/s beside a parked car
const SLOW = 10 / 3.6; // 徐行 into a junction where the other road has priority (第36条第3項)
/** km/h at most through a red as an emergency vehicle (緊急自動車, 第39条第2項): slow enough to stop for anyone crossing. */
const EMERGENCY_CREEP_KMH = 15;
const YIELD_TIME = 4.5; // s: a vehicle this close in time to the junction has to be let by
/** People in the way (personAhead): looked for this far on (m), this near the path's middle, and straight on. */
const PERSON_LOOK_M = 40;
const PERSON_BESIDE_M = 1.7;
const PERSON_STRAIGHT_M = 8;
/** From the car's centre to its front, and a little (m). */
const PERSON_FRONT_M = 2.4;
/** People beside a turn (besideTurn): so far on along the path the body's sweep is followed, step by step (m). */
const SWEEP_AHEAD_M = 8;
const SWEEP_STEP_M = 0.4;
/** Turning this far within the sweep it is a turn, its side and rear cutting inside the path; its last degrees too, for stopping. */
const SWEEP_TURN = 10 * DEG;
const SWEEP_TURN_END = 3 * DEG;
/** Nearer to anyone's body than this (m) the car's does not go, */
const SWEEP_STOP_ROOM = 0.3;
/** and nearer than this, at a pace it stops from within a hand's breadth (m/s): it cuts up to 0.4 m inside its path. */
const SWEEP_SLOW_ROOM = 0.9;
const SWEEP_SLOW_MPS = 1;
/** Someone who only stands there and is cleared by this (m) is gone by after so long (s), slower still. */
const SWEEP_BARE_ROOM = 0.05;
const SWEEP_PAST_ROOM = 0.6;
const SWEEP_WAIT_S = 3;
/** Further on than this (m) that is taken as so much more (m): the sweep is a guess there, and is asked again. */
const SWEEP_SURE_M = 0.6;
const SWEEP_UNSURE_ROOM = 0.2;
const SWEEP_PAST_MPS = 0.6;
/** Cars crossing the way out of a manoeuvre (isCutAcross): looked for over this long (s), step by step, */
const CUT_LOOK_S = 3.5;
const CUT_STEP_S = 0.25;
/** met this much earlier or later (s) as well, within this far (m), and until so far on along the lane (m). */
const CUT_SPARE_S = 0.5;
const CUT_REACH_M = 40;
const JOIN_M = 15;
/** Half a person's width (m): the capsule of pedestrians.ts. */
const PERSON_HALF = 0.28;
/** Slower than this (m/s) someone stands; and where someone walking is looked for goes no further on (s). */
const WALKING_MPS = 0.3;
const WALK_AHEAD_S = 1.5;
const YIELD_MOST = 9; // s: …and on a wide road at most this close (oncoming)
/** A crossing vehicle that has stood this long (s) is not let by any longer (crossing). */
const STOOD_BY_S = 4;
/** The right turn's stretch weighed for traffic across it (acrossTurn): this far past the node (m). */
const TURN_EXIT_M = 20;
/** Traffic this far outside the junction box (m) is weighed for crossing the right turn. */
const TURN_LOOK_M = 8;
/** 第50条 (junctions): the junction boxes looked at, this far behind the car and ahead of it (m). */
export const BOX_BEHIND_M = 30;
export const BOX_AHEAD_M = 70;
/** How far past a box's start the front bumper counts as inside it (m). */
export const BOX_INSIDE_M = 0.5;
/** A vehicle beyond the box slower than this along the route is standing (m/s). */
export const BOX_SLOW_MPS = 2;
/** The room past the box that the car needs beyond its own length (m). */
export const BOX_ROOM_M = 1.5;
/** How far short of a box (or other stop) the front bumper stops (m). */
export const BOX_SHORT_M = 1;
const SIGHT = 60; // m: how far off a stopped vehicle is watched (to tell it has stalled)
const PLAN_MS = 4; // ms of manoeuvre search per look
/** A pass is weighed only this close behind the blockage (m, bumper to bumper). */
const PASS_DECIDE = 25;
/** Room (m) a gentle swing out by pure pursuit needs; closer, the pull-out is a manoeuvre. */
const SWING_OUT = 14;

/**
 * Walls standing in a street narrower than this (m) are looked for (lookAtWalls): so far ahead, passed at
 * the shift they need from WALL_SWING_M before to WALL_BEHIND_M past them, in steps up to the most (m).
 */
const WALL_STREET_M = 5.5;
const WALL_AHEAD_M = 22;
const WALL_SWING_M = 14;
const WALL_BEHIND_M = 3;
const WALL_STEP_M = 0.15;
const WALL_MOST_M = 1.2;
/** How far ahead (m) a single-file street is looked for, at least and by the way it takes to stop (m/s²). */
const SINGLE_FILE_LOOK_M = 25;
const SINGLE_FILE_SLOWING = 2.5;
/** How far on (m) the streets it means to go through are told to the traffic (SingleFileUser.wants). */
const SINGLE_FILE_WANTS_M = 300;

/**
 * The page's clock, for planAsync's main-thread time in route_plan_applied only: a measurement for
 * the log, never a time in the world (tests/gameClock.test.ts lists it).
 */
const pageMs = () => performance.now();

/** Where the car actually is: chassis position, heading (atan2(x, z)) and forward speed (m/s). */
export type CarPose = { position: Vector3; yaw: number; speed: number };

/** DriveWhy while the driver manoeuvres (切り返し, a pass's run): no limit applies. */
const MANOEUVRE_WHY: Readonly<DriveWhy> = {
  want: 0,
  cruise: 0,
  block: null,
  blockBy: null,
  stop: null,
  front: null,
  verdict: "clear",
  follow: null,
  junction: null,
  merge: null,
  yieldingAtMerge: false,
  signallingOff: false,
  pass: null,
};

/** A limit that applied, or null for none (Infinity), for DriveWhy. */
const finiteOrNull = (v: number | null) => (v !== null && Number.isFinite(v) ? v : null);

/**
 * What set the wanted speed (m/s) at the last drive look, limit by limit (null: none applied):
 * the stretch's own (`cruise`), the end of the route, the stop line or obstacle ahead
 * (`block`, m), the car in front (第26条), the junctions (第36条・第37条・第50条) and the merge
 * (第75条の6). Read for the log (main.ts autopilot_stop_trace), never for driving.
 */
export type DriveWhy = {
  want: number;
  cruise: number;
  block: number | null;
  blockBy: "stop" | "obstacle" | null;
  stop: {
    kind: string;
    dist: number;
    action: string;
    onward: boolean;
    /** A signal's main lamps, its controller and its plan's cycle (s); null for a stop sign. */
    light: string | null;
    controller: number | null;
    cycleS: number | null;
  } | null;
  front: { gap: number; along: number; stoppedFor: number; kind: string } | null;
  verdict: Verdict["kind"];
  follow: number | null;
  junction: number | null;
  merge: number | null;
  yieldingAtMerge: boolean;
  /** Holding still to show the right 合図 before moving off (施行令 第21条). */
  signallingOff: boolean;
  pass: string | null;
};

/**
 * One vehicle the last drive look weighed for the car in front (FrontPick): who it is, how far
 * along the route from the car (m, centre to centre), across the route's path (m, + left), across
 * from the car's own nose (`fromOwn`, the test against the band), its straight-line distance from
 * the car (m) and whether it was the one picked.
 */
export type FrontCandidate = {
  key: object | null;
  source: DriveSource | null;
  kind: DriveObstacle["kind"];
  ahead: number;
  lateral: number;
  fromOwn: number;
  straight: number;
  stoppedFor: number;
  picked: boolean;
};

/**
 * A vehicle near ahead of the car (straight line: 0.5–60 m along its heading, under 4 m across it)
 * that the look left out before the front was picked, and why: on another level (`level`), or more
 * than 12 m from the route's path or off the look's window (`offPath`).
 */
export type FrontDropped = {
  key: object | null;
  source: DriveSource | null;
  ahead: number;
  across: number;
  why: "level" | "offPath";
};

/**
 * The last pick of the car in front (traffic()): the nose across the path (`own`), the band, the
 * vehicles weighed and left out, the driver's update count when it was made. For the log only
 * (main.ts autopilot_front_pick); never read for driving.
 */
export type FrontPick = {
  tick: number;
  own: number;
  band: number;
  /** The slant the band swept by, and the heading's slant and the nose's drift it came from (D4 v2). */
  slant: number;
  headingSlant: number;
  drift: number;
  picked: object | null;
  candidates: FrontCandidate[];
  dropped: FrontDropped[];
};

/** How far ahead along the route (m) FrontPick lists the vehicles weighed: the follow's reach. */
const PICK_LIST_M = 60;

/** How far ahead (m, centre to centre along the route) a rider at the edge is weighed (design §3.7). */
const RIDER_LOOK_M = 40;
/** ... or as far as the car goes in this many seconds, when farther (m/s × s). */
const RIDER_LOOK_S = 5;
/** A pass's cap is reached this far (m) before the nose comes to the rider's tail (the pedals lag). */
const RIDER_CAP_BEFORE = 3;
/** How hard (m/s²) the car comes down to a pass's cap before its nose reaches the rider's tail. */
const RIDER_SLOWING = 1.5;
/** How near (m) the shift and the body's gap must be to what the pass needs before the car closes in. */
const OUT_TOLERANCE = 0.1;
/** How hard (m/s²) the car could still brake to stay behind a rider it was passing; harder, it is committed. */
const RIDER_COMMIT_DECEL = 3;
/** A standing rider this close (m, its front to the crosswalk) is 横断歩道の直前 (第38条第2項). */
const CROSSWALK_JUST_BEFORE = 5;

/** A rider decision that can be held while beside it (kerbPass.ts; a follow never comes alongside). */
type RiderDecision = Exclude<KerbPass, { action: "follow" }>;

/** What kerbRiders found: the riders it handled, the speed they allow, the one followed and its gap. */
type KerbLook = { handled: Set<Seen>; cap: number; follow: Seen | null; followGap: number };

/**
 * The last decision on a rider at the left edge (AutoDriver.riderPass), for the log only (PR B1's
 * autopilot_rider_pass): the action and a follow's reason, the gap the car measured from its line
 * plus the shift (m), the shift (m, right +), the cap (km/h, null: none), and whether it is beside
 * the rider with the decision held.
 */
export type RiderPassNote = {
  action: KerbPass["action"];
  reason: Extract<KerbPass, { action: "follow" }>["reason"] | null;
  gapM: number;
  shiftM: number;
  capKmh: number | null;
  beside: boolean;
};

/**
 * Moving traffic the junction rules (第36条・第37条) and a manoeuvre's look (第25条の2) give way to:
 * vehicles and riders (a bicycle is a 車両, 軽車両, 第2条第1項第8号・第11号).
 */
const isTraffic = (o: DriveObstacle) => o.kind === "vehicle" || o.kind === "rider";

/** A road user going the route's way at its place (its heading within 60° of the street's; none: yes). */
function isSameWay(route: Route, s: Seen): boolean {
  const h = s.o.heading;
  if (h === undefined) return true;
  const d = axisAt(route, Math.min(route.length, Math.max(0, s.at))).dir;
  return Math.sin(h) * d.x + Math.cos(h) * d.z > LINED_UP;
}

const SIGNAL_BEFORE = 30; // 右左折の合図は 30 m 手前から (施行令 第21条)
/** A lane change eased at 1 m per 10 m (drivePath LANE_SLOPE) takes about this long to cross a lane. */
const LANE_CROSSING_M = 35;
/** 合流の合図: this far before the merge node (the taper starts ~25 m before it; 3 s at 50 km/h more). */
const MERGE_SIGNAL_M = 70;
/** 合流の合図 goes on until this far past the merge node (m). */
export const MERGE_SIGNAL_PAST_M = 15;
/** The car is moving across to its target lane while the gap to it is above this (m): 合図 that way. */
export const MOVING_ACROSS_M = 0.3;
const LATERAL_ACCEL = 2.5; // m/s² round the bends of a street

const KERB_CLEARANCE = 1.4; // car centre from the kerb: half the width plus a margin
/**
 * The kerb is looked for on ahead of the car as far as the look-ahead and this much more (m), every
 * KERB_STEP_M, and the line kept clear of the nearest. Why (三原橋, 2026-12): along 晴海通り the
 * paving's edge comes in from 1.5 m to 0.46 m off the lane's line over 24 m; read only beside the car,
 * the line moved right after the car's body was over the kerb at 55 km/h, and it rode up onto the
 * pavement (3 of 3 runs on that way swung toward it, 1 left its lane).
 */
const KERB_AHEAD_M = 6;
const KERB_STEP_M = 2;
/**
 * A turn's curve this tight (radius, m) is driven slower and steered with a shorter look-ahead. Why
 * (三原橋, 2026-12): through a 3.6 m left turn out of a 4.3 m street at 17–20 km/h the look-ahead
 * (7.5 m) lay well round the curve before the car was at it, the car turned in 3.7 m early and its
 * front clipped the pole at the corner, 1.30 m from the path (0.21 m to spare).
 */
const TIGHT_TURN_RADIUS = 5;
/**
 * A turn's curve tighter than this (radius, m) is a kink of the street's line, not a curve to
 * follow: driven as before (TURN_SPEED, the usual look-ahead). Why (三原橋, 2026-12): the right turn
 * from seg 1404 into 1403 has radius 0.85 m; slowed to 5 km/h with a 2.5 m look-ahead the car began
 * to turn only at the kink, full lock could not bring it round (least turning circle 4.4 m), and it
 * stopped 50° off its path (lost lane in 4 of 4 runs, 0 of 6 before); with the long look-ahead it
 * starts turning about 5 m short and gets round, 1.8 m wide.
 */
const TIGHT_TURN_LEAST = 2;
/** A turn driven slower and steered with a shorter look-ahead: tight, or between two narrow streets. */
function isTightTurn(c: Corner): boolean {
  const isTurn = c.kind === "left" || c.kind === "right";
  const isTight = c.radius < TIGHT_TURN_RADIUS && c.radius >= TIGHT_TURN_LEAST;
  return isTurn && (isTight || c.isNarrow === true);
}
/** Through a turn between narrow streets it looks ahead this share of the radius: 0.8 cut the corner 0.5 m. */
const NARROW_LOOK_SHARE = 0.5;
/** The shortest look-ahead (m) through a tight turn. */
const TIGHT_LOOK_MIN = 2.5;
/** The car's tightest circle at full lock (m, its centre line). */
const LEAST_TURN_RADIUS = WHEELBASE / Math.tan(MAX_STEER);
/** The least speed a tight turn is slowed to for its steering (m/s). */
const STEERABLE_LEAST_MPS = 1.8;
/**
 * The speed (m/s) at which the wheels can still be turned a little more than an arc of `radius` m asks
 * (the car's centre; the rear axle's is tighter). Why (西新宿, 2026-12): round a corner of two 4.3 m
 * streets at 15 km/h the wheel stood at full lock and the car ran 0.8–1.1 m off its line.
 */
function steerableSpeed(radius: number): number {
  const rear = Math.sqrt(Math.max(1, radius * radius - (WHEELBASE / 2) ** 2));
  const need = Math.atan(WHEELBASE / rear) * 1.03;
  let v = TURN_SPEED;
  while (v > STEERABLE_LEAST_MPS && steerLimit(v) < need) v -= 0.1;
  return v;
}
/**
 * Through a left turn's curve tighter than the car can turn (LEAST_TURN_RADIUS), the line is moved
 * out (right) by this share of the difference, eased in and out over TURN_WIDEN_RAMP_M. Why (三原橋,
 * 2026-12): through the 3.6 m left turn out of the 4.3 m street, at 10 km/h on full lock the car
 * still swung 22° short of the path's heading (its circle 4.4 m), its body passed 1.11 m from the
 * corner pole's centre where 1.09 m is needed and touched it: a wider circle tangent to the same
 * lane lines passes nearer the inside corner (0.41 × the difference at 90°), so the line is moved
 * out by more than that.
 */
const TURN_WIDEN_SHARE = 0.5;
const TURN_WIDEN_RAMP_M = 8;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Distance left of `p` to the kerb: where PLATEAU paving starts, scanning out from the centreline
 * in 25 cm steps (GSI 幅員 includes the pavements, so the road width alone puts cars on them).
 * Infinity without paving data or paving within `max`.
 */
export function kerbLeft(
  p: Vector3,
  dir: Vector3,
  max: number,
  isPavement: ((x: number, z: number) => boolean) | undefined,
  /** Paving nearer than this is no kerb (keepLeftOffset: a median's). */
  from = 0.5,
): number {
  if (!isPavement) return Infinity;
  for (let d = from; d <= max; d += 0.25) {
    if (isPavement(p.x + dir.z * d, p.z - dir.x * d)) return d;
  }
  return Infinity;
}

/** A median starts this near the centreline (m), reaches no farther left of it, and has this much road beyond. */
const MEDIAN_FROM_M = 1;
const MEDIAN_REACH_M = 3;
const MEDIAN_ROAD_M = 2.5;

/**
 * How far left of the centreline the paving of a median (中央分離帯) reaches at `p` (m; 0: none there).
 * PLATEAU maps it with the pavements: paving at the centreline that ends within MEDIAN_REACH_M, with
 * MEDIAN_ROAD_M of road open beyond it. Paving that goes on farther is the street's pavement.
 */
export function medianLeft(
  p: Vector3,
  dir: Vector3,
  isPavement: ((x: number, z: number) => boolean) | undefined,
): number {
  if (!isPavement) return 0;
  const isPaved = (d: number) => isPavement(p.x + dir.z * d, p.z - dir.x * d);
  let start = 0;
  while (start <= MEDIAN_FROM_M && !isPaved(start)) start += 0.25;
  if (start > MEDIAN_FROM_M) return 0;
  let end = start;
  while (end <= MEDIAN_REACH_M && isPaved(end)) end += 0.25;
  if (end > MEDIAN_REACH_M) return 0;
  for (let d = end; d < end + MEDIAN_ROAD_M; d += 0.25) if (isPaved(d)) return 0;
  return end;
}

/** Lateral offset (left of the centreline) to drive at, kept clear of the kerb. */
export function keepLeftOffset(
  seg: Segment,
  lane: number,
  p: Vector3,
  dir: Vector3,
  isPavement?: (x: number, z: number) => boolean,
  lanes = seg.lanes,
  // Without 車両通行帯 the rule is 左側寄り (第18条第1項), one-way or not.
  wanted = lanes > 1 ? laneCentre(seg, lane, lanes) : laneOffset(seg),
): number {
  const isTwoWay = seg.oneway === 0;
  // Past a median: looked for from the centreline, its edge was the nearest paving, read as the kerb.
  // On 日比谷通り's 25 m by 丸の内二丁目 (2026-12) the line went to 1 m off the centreline whatever the
  // lane, and the car left its lane 4.5 m to the right, was brought back by a manoeuvre, and left again.
  const median = isTwoWay ? medianLeft(p, dir, isPavement) : 0;
  const kerb = kerbLeft(p, dir, seg.line.width / 2 + 1, isPavement, Math.max(0.5, median));
  // Two-way: stay left of the centreline even on a narrow carriageway.
  return Math.min(wanted, Math.max(isTwoWay ? 1 : -Infinity, kerb - KERB_CLEARANCE));
}

/**
 * Why the car is manoeuvring: off its lane, a dead end to turn in, stuck, turning back, or pulling
 * out round a blockage from close behind it.
 */
type Why = "align" | "uturn" | "stuck" | "reroute" | "pass";
type Mode =
  | { kind: "drive" }
  | { kind: "plan"; planner: ManoeuvrePlanner; why: Why }
  | { kind: "run"; runner: ManoeuvreRunner; why: Why; side: "left" | "right" | null; signalled: number };

/** Passing a blockage: 合図 (3 s), out beside it, back into the lane. */
type Pass = {
  phase: "signal" | "out" | "back";
  shift: number;
  endAt: number;
  t: number;
  chain: Set<DriveObstacle>;
  /** When the 合図 to go back in started (s into the pass), once the front is past the line. */
  backSignal: number | null;
  /** Seconds standing still while pulling out (came up short: pull out by manoeuvre instead). */
  standing: number;
};

export type DriveResult = {
  input: DriveInput;
  moved: number;
  done: boolean;
  /** Stuck after every go, or blocked where it may not pass: the caller takes the car back. */
  gaveUp: "stuck" | "blocked" | null;
};

export class AutoDriver {
  route: Route | null = null;
  speed = 0;
  /** Last known pose of the car (radians, atan2(x, z)). */
  readonly position = new Vector3();
  yaw = 0;
  /** Whether it is braking (for the brake lamps). */
  braking = false;
  /** In reverse (後退灯, 施行令 第21条). */
  reversing = false;
  /** 合図: the indicator to show (lane changes and turns). */
  signal: "left" | "right" | null = null;
  /** Current lane (0 = leftmost) and lateral offset from the centreline (left = +). */
  lane = 0;
  /** Why it stopped for good (see DriveResult). */
  gaveUp: "stuck" | "blocked" | null = null;
  private lateral: number | null = null;
  private creep = false;
  private at = 0;
  private hint = 0;
  private served = -1; // 一時停止 approach already stopped at
  private waited = 0;
  private readonly target = new Vector3();
  private graph: RoadGraph | null = null;
  private mode: Mode = { kind: "drive" };
  private readonly watch = new StuckWatch();
  private attempts = 0;
  private readonly attemptFrom = new Vector3();
  private lastSteer = 0;
  private readonly stood = new Map<object, number>();
  private readonly crosswalkKeeper = new CrosswalkKeeper();
  private pass: Pass | null = null;
  private passShift = 0;
  /**
   * Moving right within the lane past a rider at the left edge (kerbRiders, kerbPass.ts): the shift
   * now (m, left +, as passShift) and the decision held while beside a rider (LATCH_PAST_M). Why a
   * field of its own and not passShift: passing() zeroes passShift on every look without a pass.
   */
  private riderShift = 0;
  private riderLatch: { key: object; decision: RiderDecision } | null = null;
  /**
   * The rider the last look passed (or let be), and how: kerbPass's thresholds hold lower for it,
   * and it is held with this decision if it is found alongside without a latch.
   */
  private riderLast: { key: object; decision: RiderDecision } | null = null;
  /** The driven line off the path (m, left +) without riderShift, from the last steerFor. */
  private lineFromPath = 0;
  /** A rider at the edge is alongside (kerbRiders): steerFor holds the car from moving left. */
  private isBesideRider = false;
  /** The rider a too-late follow drops back from, shift kept, until the car is behind it again. */
  private riderDropping: object | null = null;
  /**
   * The last decision on a rider at the left edge (null: none in reach), for the log only: PR B1
   * logs autopilot_rider_pass when `riderPassChanges` moves. Why not a log line from here: the
   * driver does not know whose it is (the autopilot's or the robotaxi's), as with frontPick.
   */
  riderPass: RiderPassNote | null = null;
  riderPassChanges = 0;
  private blockedFor = 0;
  private unsureFor = 0;
  private rerouted = false;
  /** Seconds of the right 合図 still to show before moving off from a standstill (施行令 第21条). */
  private moveOff = 0;
  /** The 発進 合図 was given at this standstill: not again before the car has moved. */
  private hasSignalledOff = false;
  /** Bumper gap to the vehicle in front (m), from the last look. */
  private frontGap = Infinity;
  /** Waiting for planAsync's route: update() holds the brake until it comes. */
  planning = false;
  /** Bumped by every new plan and cancel: a reply for an older number is not taken. */
  private planSerial = 0;
  private planner: DrivingRoutePlanner | null = null;
  /** The world of the last update, which a reply is checked against (graph and rules). */
  private latestWorld: DriveWorld | null = null;
  /** Re-anchored while waiting: the next update plans again from the shifted pose. */
  private replanAfterTransform = false;
  /**
   * The route last taken, until the car first comes within OFF_ROUTE of it: one chosen from a plaza
   * or a pavement can start farther off than that, and update() then works the car onto it
   * (offLane) instead of asking the planner again.
   */
  private joining: Route | null = null;
  /** Giving way at a merge (第75条の6), from the last look: slowing or waiting at the ramp's end. */
  yieldingAtMerge = false;
  /**
   * QA only: merge without looking at the main line, to see the law check book 第75条の6. Nothing
   * in src sets it; a QA script sets it from the console on the autopilot's driver
   * (`__game.getAutopilot().driver`). Why not a mock in a test only: the booking in game goes
   * through the traffic AI's cars and the deck's real taper, which no unit test has.
   */
  ignoresMergeTraffic = false;
  /** Why the car was off its lane at the last look (null: on it). Read by QA scripts from the console. */
  lostWhy: LostWhy | null = null;
  /** What offLane() measured when it last found the car off its lane (main.ts autopilot_lost_lane). */
  lostAt: LostAt | null = null;
  /**
   * Updates so far, and the car's distance from its driven path (progressOn's `off`, m) at the
   * last drive update: for the log and the QA recorder only. Why fields and not a log line from
   * here: the recorder samples them every 0.1 s, and the offLane hold returns before traffic()
   * runs, so a pick older than `ticks` tells a stale front from a fresh one.
   */
  ticks = 0;
  pathOffM = 0;
  /** What the last pick of the car in front was made from (traffic(); frontPick reads it). */
  private readonly pick: {
    isMade: boolean;
    tick: number;
    vehicles: Seen[];
    front: Seen | null;
    own: number;
    band: number;
    slant: number;
    headingSlant: number;
    drift: number;
    at: number;
    x: number;
    z: number;
  } = {
    isMade: false,
    tick: 0,
    vehicles: [],
    front: null,
    own: 0,
    band: 0,
    slant: 0,
    headingSlant: 0,
    drift: 0,
    at: 0,
    x: 0,
    z: 0,
  };
  /** The nose's drift across the path (traffic(); D4 v2's slant), and the update it last ran at. */
  private readonly noseDrift = new NoseDrift();
  private trafficTick = -1;
  /** Vehicles the last look left out near ahead (look(); the same array, emptied each look). */
  private readonly dropped: FrontDropped[] = [];
  /**
   * What set the speed at the last drive look: each limit and what it came from. main.ts logs it
   * when the car has stood, moves off, or has an accident (autopilot_stop_trace). Why not log from
   * in here: the driver does not know when the car has stood long, nor of the accident.
   */
  why: DriveWhy | null = null;
  /** The parts of `why` that blockAhead() and traffic() see, gathered for update(). */
  private looked: Pick<DriveWhy, "stop" | "blockBy" | "front" | "verdict" | "follow" | "junction" | "merge"> =
    {
      stop: null,
      blockBy: null,
      front: null,
      verdict: "clear",
      follow: null,
      junction: null,
      merge: null,
    };

  /** Where a wall stands in the way on the narrow streets ahead (lookAtWalls), and the path looked at so far. */
  private readonly walls: { route: Route | null; upTo: number; past: Array<{ at: number; shift: number }> } =
    {
      route: null,
      upTo: 0,
      past: [],
    };
  /** How far left of its line the car goes for them now (m, eased). */
  private wallShift = 0;
  /** What the car holds of the single-file streets ahead (singleFile.ts), for the traffic to count. */
  readonly singleFile: SingleFileUser = { claims: [], wants: [], mouthWait: null };

  get remaining(): number {
    return this.route ? this.route.length - this.at : 0;
  }

  /** What it is doing, for the HUD and the logs. */
  /** The mode the driver is in: drive, or a manoeuvre's (for the log, main.ts autopilot_stop_trace). */
  get modeKind(): string {
    return this.mode.kind;
  }

  get activity(): "drive" | "manoeuvre" | "pass" | "gaveUp" {
    if (this.gaveUp) return "gaveUp";
    if (this.mode.kind !== "drive") return "manoeuvre";
    return this.pass ? "pass" : "drive";
  }

  heading(): Vector3 {
    return new Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /** Where the car is before the first update (for planning from there). */
  place(pos: Vector3, yaw: number): void {
    this.cancelPlanning();
    this.position.copy(pos);
    this.yaw = yaw;
    this.noseDrift.reset();
  }

  /**
   * Plan a route to `target` from where the car is (or from a given street position). From the
   * nearest street, only its legal way on a one-way street; on a two-way street the way the car
   * faces unless the other way is much shorter (turning round costs TURN_ROUND_COST, drivingRoute.ts),
   * and never a turn round where 転回禁止 is in force (第25条の2第2項). Chosen on this frame.
   */
  plan(world: DriveWorld, target: Vector3, from?: RouteStart): boolean {
    this.cancelPlanning();
    this.graph = world.graph;
    this.target.copy(target);
    const route = drivingRoute(world, this.position, this.yaw, target, from);
    if (!route) return false;
    return this.acceptRoute(route);
  }

  /**
   * plan() with the route chosen by world.planner (off the page's frame) when there is one: until
   * the reply update() holds the brake. Only the latest request of a car counts: a new plan, a
   * cancel, place() or transform() drops the one waiting (null). A reply planned on another graph
   * or under other rules than the last update's is asked again rather than taken. A failure of the
   * planner gives false, as no route does.
   */
  async planAsync(world: DriveWorld, target: Vector3, from?: RouteStart): Promise<boolean | null> {
    const hasPlanner = world.planner !== undefined;
    if (!hasPlanner) return this.plan(world, target, from);
    let workStart = pageMs();
    let mainMs = 0;
    let found = false;
    const span = newSpan("route");
    this.cancelPlanning();
    const serial = this.planSerial;
    this.planner = world.planner!;
    this.latestWorld = world;
    this.target.copy(target);
    this.planning = true;
    try {
      while (serial === this.planSerial) {
        const current = this.latestWorld!;
        const state = routingState(current);
        const hasNewGraph = this.graph !== current.graph;
        if (hasNewGraph) this.route = null;
        this.graph = current.graph;
        // A street start belongs to the graph it was named on.
        const start = current.graph === world.graph ? from : undefined;
        const pending = this.planner.plan(this, current, this.position, this.yaw, this.target, start, span);
        mainMs += pageMs() - workStart;
        const route = await pending;
        workStart = pageMs();
        const isCancelled = serial !== this.planSerial;
        if (isCancelled) return null;
        const latest = this.latestWorld!;
        const graphChanged = latest.graph !== current.graph;
        const rulesChanged = routingState(latest) !== state;
        const isObsolete = graphChanged || rulesChanged;
        if (isObsolete) {
          log("route_plan_discarded", { reason: graphChanged ? "graph" : "rules" }, span);
          continue;
        }
        const hasRoute = route !== null;
        if (!hasRoute) return false;
        found = this.acceptRoute(route);
        return found;
      }
      return null;
    } catch (error) {
      const isCurrent = serial === this.planSerial;
      if (!isCurrent) return null;
      warn("route_worker_failed", { error: String(error) }, span);
      return false;
    } finally {
      const isCurrent = serial === this.planSerial;
      if (isCurrent) {
        this.planning = false;
        mainMs += pageMs() - workStart;
        log("route_plan_applied", { mainMs, found }, span);
      }
    }
  }

  /** Drop the route request waiting, if any: its reply is not taken. */
  cancelPlanning(): void {
    this.planSerial++;
    this.planner?.cancel(this);
    this.planning = false;
    this.replanAfterTransform = false;
  }

  /** Take a newly chosen route: the driving state starts again on it. */
  private acceptRoute(route: Route): boolean {
    const isSameStart =
      this.route?.steps[0].seg === route.steps[0].seg && this.route?.steps[0].dir === route.steps[0].dir;
    // A manoeuvre under way aims at the old route's lane: keep it when the new route starts alike.
    if (!isSameStart) this.mode = { kind: "drive" };
    // A new route is a fresh start (a patrol re-planning its chase tries again).
    this.gaveUp = null;
    this.attempts = 0;
    this.rerouted = false;
    // Standing (at the kerb, a taxi with its passenger in): 発進 is moving out to the right. A
    // re-plan while the 合図 runs keeps its count, and once given it is not given again at the same
    // standstill: a patrol re-plans its chase every 2 s, which restarted the 3 s count for good.
    const isStanding = Math.abs(this.speed) < STANDING_MPS;
    if (!isStanding) this.moveOff = 0;
    else if (this.moveOff <= 0 && !this.hasSignalledOff) this.moveOff = SIGNAL_LEAD;
    this.route = route;
    this.joining = route;
    // The drift was measured along the old route's path.
    this.noseDrift.reset();
    // The lane it starts in (the car's own, see routeFrom in drivingRoute.ts): held there if a
    // yellow line starts here.
    this.lane = route.lanes[0]?.lane ?? 0;
    this.at = 0;
    this.hint = 0;
    this.served = -1;
    this.lateral = null;
    this.pass = null;
    this.passShift = 0;
    this.dropRider();
    return true;
  }

  /** Plan again asynchronously from where the car is; a car with no route there gives up (blocked). */
  private replan(world: DriveWorld): void {
    const pending = this.planAsync(world, this.target);
    const serial = this.planSerial;
    void pending.then((planned) => {
      const failed = planned === false && serial === this.planSerial;
      if (failed) this.gaveUp = "blocked";
    });
  }

  /** Start again after giving up (the robotaxi's remote assistance): plan anew from here. */
  retry(world: DriveWorld): boolean {
    this.blockedFor = 0;
    this.unsureFor = 0;
    this.rerouted = false;
    this.mode = { kind: "drive" };
    this.watch.reset();
    return this.plan(world, this.target);
  }

  /** Re-anchoring: shift the pose and the route rigidly. */
  transform(offset: (p: Vector3) => Vector3, yawDelta: number): void {
    // A reply would come in the old frame: drop it and plan again from the shifted pose.
    const wasPlanning = this.planning || this.replanAfterTransform;
    this.cancelPlanning();
    this.replanAfterTransform = wasPlanning;
    offset(this.position);
    this.yaw += yawDelta;
    offset(this.target);
    if (this.route) for (const p of this.route.points) offset(p);
    // A manoeuvre is planned in the old frame: work it out again from where the car is.
    this.mode = { kind: "drive" };
    this.watch.reset();
  }

  /**
   * One look at the road: from where the car is, the wheel and pedals to drive on, the distance
   * moved since the last look, whether the route is done (stopped at its end), and whether it
   * gave up.
   */
  update(dt: number, world: DriveWorld, car: CarPose): DriveResult {
    this.ticks++;
    const moved = Math.hypot(car.position.x - this.position.x, car.position.z - this.position.z);
    this.position.copy(car.position);
    this.yaw = car.yaw;
    this.speed = car.speed;
    this.reversing = false;
    this.latestWorld = world;
    const isPlanning = this.planning;
    if (isPlanning) {
      this.braking = true;
      this.lastSteer = 0;
      return { input: HOLD, moved, done: false, gaveUp: null };
    }
    // A new road graph (area change, re-anchoring): plan again from where the car is.
    const needsGraphPlan = (world.graph !== this.graph && this.route !== null) || this.replanAfterTransform;
    if (needsGraphPlan) {
      this.replanAfterTransform = false;
      const hasPlanner = world.planner !== undefined;
      if (hasPlanner) {
        this.replan(world);
        this.braking = true;
        return { input: HOLD, moved, done: false, gaveUp: null };
      }
      this.plan(world, this.target);
    }
    this.trackStops(world, dt);
    const out = (input: DriveInput, done = false): DriveResult => {
      this.braking = (input.brake > 0.05 && input.brakeOnly !== false) || Math.abs(this.speed) < 0.1;
      this.lastSteer = input.steer;
      return { input, moved, done, gaveUp: this.gaveUp };
    };
    // Not driving on along its route (given up, or at a manoeuvre): it holds no street for itself. Why
    // not keep the claims: a 切り返し in front of a wall kept the traffic out of a street 60 m on.
    const isOnItsWay = !this.gaveUp && this.mode.kind === "drive";
    if (!isOnItsWay) {
      this.singleFile.claims.length = 0;
      this.singleFile.wants.length = 0;
      this.singleFile.mouthWait = null;
    }
    this.singleFile.isWorkingFree = !this.gaveUp && this.mode.kind !== "drive";
    if (this.gaveUp) {
      this.signal = null;
      return out(HOLD);
    }
    let route = this.route;
    if (!route) return out(HOLD);
    let p = progressOn(route, this.position, this.hint);
    const isOffRoute = p.off > OFF_ROUTE;
    if (!isOffRoute) this.joining = null;
    if (this.mode.kind !== "drive") {
      this.hint = p.index;
      this.at = p.at;
      // No speed limits while it manoeuvres: a stand now is the manoeuvre's, not a wait. Why not
      // keep the last drive look (as before): a 切り返し's stands were logged with that look's
      // reasons and speeds, stale (D2, 大手町一丁目).
      this.why = MANOEUVRE_WHY;
      return out(this.manoeuvre(dt, world, route));
    }
    const hasPlanner = world.planner !== undefined;
    // Why not ask the planner again for a route the car has not reached yet (as the planner-less
    // branch below does every frame): its reply is that route again, and until it comes the car
    // holds the brake — for ever, as offLane, which works it onto the route, is never reached.
    const isJoining = route === this.joining;
    const canPlanAsync = isOffRoute && hasPlanner && !isJoining;
    if (canPlanAsync) {
      this.replan(world);
      return out(HOLD);
    }
    // The planner-less re-plan below starts the goes again on every such frame (plan zeroes them):
    // so here, or three failed goes on the way onto the route would hand back a car main keeps on.
    const isWorkingOnto = isOffRoute && hasPlanner;
    if (isWorkingOnto) {
      this.attempts = 0;
      this.rerouted = false;
    }
    if (isOffRoute && !hasPlanner && this.plan(world, this.target) && this.route) {
      route = this.route;
      p = progressOn(route, this.position, 0);
    }
    this.hint = p.index;
    this.at = p.at;
    this.pathOffM = p.off;
    // Off its lane: stop, then work out how to get back into it.
    const why = this.offLane(route, world, p.off);
    if (why) {
      this.pass = null;
      this.passShift = 0;
      this.dropRider();
      if (Math.abs(this.speed) > 0.4) return out({ ...HOLD, steer: 0 });
      this.startPlanning(world, route, why);
      return out(HOLD);
    }
    this.feelSlope(world, route);
    const remaining = route.length - this.at;
    const isAtEnd = remaining < 1;
    const inPursuit = world.isEmergency === true;
    const cruise = isAtEnd ? 0 : this.cruise(route, inPursuit);
    // Ease to a stop at the kerb at the end of the route.
    let want = Math.min(cruise, Math.sqrt(2 * this.eased(BRAKE * 0.6) * Math.max(0, remaining - 0.5)));
    want = Math.min(want, this.lookAtWalls(route, world, dt));
    want = Math.min(want, this.besideTurn(route, world, dt));
    if (this.at < this.joinEnd && this.isCutAcrossJoining(route, world)) want = 0;
    const block = this.blockAhead(route, world, dt);
    if (block < Infinity)
      want = Math.min(want, Math.sqrt(2 * this.eased(BRAKE * 0.7) * Math.max(0, block - STOP_GAP)));
    want = Math.min(want, this.traffic(route, world, dt));
    // Through a red as an emergency vehicle: slowly enough to stop for anyone crossing.
    if (this.creep) want = Math.min(want, EMERGENCY_CREEP_KMH / 3.6);
    this.why = {
      ...this.looked,
      want,
      cruise,
      block: finiteOrNull(block),
      follow: finiteOrNull(this.looked.follow),
      junction: finiteOrNull(this.looked.junction),
      merge: finiteOrNull(this.looked.merge),
      yieldingAtMerge: this.yieldingAtMerge,
      signallingOff: false,
      pass: this.pass?.phase ?? null,
    };
    this.creep = false;
    const steer = this.steerFor(route, dt, world);
    // 発進: from a standstill out into the traffic, 合図 3 s first (進路を右方に変える, 施行令
    // 第21条) — not where it waits at a stop line or in a queue, where it only goes on.
    const isMovingOff = this.moveOff > 0 && want > MOVING_MPS && Math.abs(this.speed) < STANDING_MPS;
    if (isMovingOff && block > MOVE_OFF_CLEAR_M && this.frontGap > MOVE_OFF_CLEAR_M) {
      if (this.why) this.why.signallingOff = true;
      this.moveOff -= dt;
      if (this.moveOff <= 0) this.hasSignalledOff = true;
      this.signal = "right";
      return out({ ...HOLD, steer });
    }
    const isMovedOff = Math.abs(this.speed) > MOVING_MPS;
    if (isMovedOff || block <= MOVE_OFF_CLEAR_M || this.frontGap <= MOVE_OFF_CLEAR_M) this.moveOff = 0;
    if (isMovedOff) this.hasSignalledOff = false;
    this.pressOn(want, dt);
    const input = this.pedals(want, steer, inPursuit ? PURSUIT.accel : ACCEL);
    if (this.gaveUp) return out(HOLD);
    // Pressing on and not moving (a wall, a kerb, a pole, a car it did not know of): back off.
    if (this.watch.update(dt, this.position, isPushing(input))) {
      this.failAttempt();
      if (!this.gaveUp) this.startBackOff(world, route);
      return out(HOLD);
    }
    if (this.attempts > 0 && this.position.distanceTo(this.attemptFrom) > ATTEMPT_PROGRESS) this.attempts = 0;
    // The road map only covers ~1 km round the car: at its edge, wait for the next one.
    return out(input, isAtEnd && Math.abs(this.speed) < 0.3 && route.reachesTarget);
  }

  /**
   * The accelerator pressed on further while the car hardly gets going, let up once it is at speed: what
   * the gentle ACCEL of the level lacks on a hill (`climb`, a share of the pedal). Why (西新宿, 2026-12):
   * turning at a walking pace on a 17 % slope, 1.8 m/s² did not move it, and it stood there till it gave up.
   */
  private pressOn(want: number, dt: number): void {
    const v = Math.abs(this.speed);
    const isHardlyMoving = want > 0.5 && v < 0.4 * want && v < 1;
    const isAtSpeed = want < 0.15 || v > want - 0.2;
    this.hardlyFor = isHardlyMoving ? this.hardlyFor + dt : 0;
    const isHeldBack = this.hardlyFor > CLIMB_AFTER_S;
    const change = isHeldBack ? CLIMB_RATE : isAtSpeed ? -CLIMB_RATE : 0;
    this.climb = Math.max(0, Math.min(CLIMB_MOST, this.climb + change * dt));
  }
  private climb = 0;
  /** How long it has hardly been moving though it wants to (s). */
  private hardlyFor = 0;

  /**
   * How hard the slope pulls the car on (m/s², 0 on the level and uphill): under it, and over the stretch
   * it would stop on. Why (西新宿, 2026-12): the brake below goes by the speed alone, and at a corner
   * falling by 0.3 it only held the car at 1.1 m/s: told to stop, it rolled on into someone crossing.
   */
  private feelSlope(world: DriveWorld, route: Route): void {
    const groundAt = world.groundAt;
    if (!groundAt) return;
    const { x, y, z } = this.position;
    const f = this.heading();
    const rear = groundAt(x - f.x * AXLE_M, z - f.z * AXLE_M, y);
    const front = groundAt(x + f.x * AXLE_M, z + f.z * AXLE_M, y);
    this.pullHere = rear === null || front === null ? 0 : pullOf((rear - front) / (2 * AXLE_M));
    // The stretch ahead is asked again every metre: it is up to ten looks at the ground.
    const isLooked = this.slopeRoute === route && Math.abs(this.at - this.slopeAt) < 1;
    if (isLooked) return;
    this.slopeRoute = route;
    this.slopeAt = this.at;
    const reach = Math.min(FALL_LOOK_M, 2 * FALL_STEP_M + (this.speed * this.speed) / (2 * SLOWING_MPS2));
    const end = Math.min(route.length, this.at + reach);
    this.pullAhead = 0;
    const own = groundAt(x, z, y);
    if (own === null) return;
    let last = own;
    let to = this.at;
    while (to < end) {
      const p = this.pathAt(route, Math.min(end, to + FALL_STEP_M));
      const next = groundAt(p.x, p.z, last);
      if (next === null) break;
      last = next;
      to = Math.min(end, to + FALL_STEP_M);
    }
    if (to > this.at) this.pullAhead = pullOf((own - last) / (to - this.at));
  }
  private pullHere = 0;
  private pullAhead = 0;
  private slopeRoute: Route | null = null;
  private slopeAt = 0;

  /**
   * A planned slowing (m/s²), less downhill, so the car starts to brake sooner. Why only half the pull: the
   * pedal makes up for all of it (pedals), which on a dry road it has the brakes for.
   */
  private eased(slowing: number): number {
    return Math.max(slowing * (1 - EASED_MOST), slowing - this.pullAhead / 2);
  }

  /** Accelerator or brake toward the wanted speed; at a standstill, hold the brake. */
  private pedals(want: number, steer: number, acceleration = ACCEL): DriveInput {
    const v = this.speed;
    if (want < 0.15 && v < 0.8) return { ...HOLD, steer };
    const err = want - v;
    // Downhill the brake holds the slope's pull as well, coming on over the first 0.5 m/s too fast. Why not
    // at or under the wanted speed too: the car would pull off downhill more slowly than it did.
    const holding = Math.min(1, Math.max(0, -err / 0.5)) * (this.pullHere / rules.brakeCar);
    if (err > -0.5) {
      if (holding > 0) return { throttle: 0, brake: holding, steer, handbrake: false, brakeOnly: true };
      // m·a / engine force on top of the drag.
      const cap = DRAG_THROTTLE * v + (acceleration * 1250) / 5200;
      const level = Math.min(cap, Math.max(0, DRAG_THROTTLE * want + 0.28 * err));
      const throttle = Math.min(1, level + this.climb);
      return { throttle, brake: 0, steer, handbrake: false, brakeOnly: true };
    }
    const brake = Math.min(1, Math.max(0.05, -err * 0.3) + holding);
    return { throttle: 0, brake, steer, handbrake: false, brakeOnly: true };
  }

  /** Speed to aim for on this stretch: the limit, less for the next turn. */
  private cruise(route: Route, inPursuit: boolean): number {
    const k = this.stepIndex(route);
    const seg = route.steps[k].seg;
    const limit = speedLimit(seg);
    const canClose = inPursuit && limit >= PURSUIT.minLimit && seg.line.width >= CENTRE_LINE_WIDTH_M;
    let v = canClose
      ? Math.min(limit + PURSUIT.extraKmh, PURSUIT.maxKmh) / 3.6
      : Math.max(5, limit / 3.6 - 1.5);
    // At turn speed (徐行, 第34条) where each turn's curve starts, and through it; along a bend of
    // the street no faster than its radius allows.
    for (const c of route.corners) {
      if (c.to <= this.at) continue;
      if (c.from - this.at > 150) break;
      const isTurn = c.kind === "left" || c.kind === "right" || c.kind === "uturn";
      // A tight turn's curve no faster than its radius allows (3.6 m: 11 km/h), others at TURN_SPEED.
      const vRadius = Math.sqrt(LATERAL_ACCEL * c.radius);
      const isTight = isTightTurn(c);
      // …nor faster than it can still steer round it: the lock lessens with speed (steerLimit).
      const vTurn = isTight ? Math.min(TURN_SPEED, vRadius, steerableSpeed(c.radius)) : TURN_SPEED;
      const vCorner = isTurn ? vTurn : Math.max(TURN_SPEED, vRadius);
      v = Math.min(
        v,
        Math.sqrt(vCorner * vCorner + 2 * this.eased(SLOWING_MPS2) * Math.max(0, c.from - this.at)),
      );
    }
    // Curves of the driven path, the expressway's and the streets' (both bend in many small kinks,
    // no corner of drivePath's: the chunks, and GSI's centrelines since they are drawn as a curve,
    // centreline.ts): no faster than their radius allows, slowing in time. On a street the corners
    // above are left out: a turn and a bend set their own speed, and a turn's rounded path is
    // tighter than the car is held to through it.
    // On a street the windows start one window behind the car, so the one it is in counts too:
    // a street's curve is short, and looking only ahead let the car speed up halfway round it as
    // the window ahead reached the straight.
    const isOnExpressway = runOf(seg) !== null;
    const vBend = isOnExpressway
      ? bendSpeedAhead(route, this.at)
      : bendSpeedAhead(route, this.at, STREET_BEND_BEHIND, route.corners);
    v = Math.min(v, vBend);
    // Turns without a curve of their own (a corner too cramped to round). Not the expressway's
    // merges and exits: they are slight, and their curve is the ramp's (bendSpeedAhead).
    const next = route.maneuvers.find((m) => m.at > this.at - 2 && !m.xw);
    const isRounded = next !== undefined && route.corners.some((c) => c.from <= next.at && next.at <= c.to);
    if (next && !isRounded) {
      const d = Math.max(0, next.at - this.at - 6);
      const vTurn = next.turn === "slightLeft" || next.turn === "slightRight" ? 7 : TURN_SPEED;
      v = Math.min(v, Math.sqrt(vTurn * vTurn + 2 * this.eased(SLOWING_MPS2) * d));
    }
    return v;
  }

  /** Distance to the nearest reason to stop ahead: a stop line, a person. */
  private blockAhead(route: Route, world: DriveWorld, dt: number): number {
    let block = Infinity;
    const k = this.stepIndex(route);
    const st = route.steps[k];
    const travel = route.stepEntry[k] + (this.at - route.stepStart[k]);
    const here = world.control.nextStop(st.seg, st.dir, travel);
    const next = here ?? this.signalOnward(route, k, world);
    this.looked.stop = null;
    this.looked.blockBy = null;
    if (next) {
      const { approach, dist } = next;
      const canStop = dist > (this.speed * this.speed) / (2 * BRAKE);
      // A signal: anything short of go stops it where it can, as traffic-ai.ts does. Why not "red
      // stops it however close": an arrow goes out straight into the all-red with no yellow between
      // (plan.ts), and braking past what the car can do would leave it standing in the box. 赤の点滅
      // (fullStop) is a 一時停止 at the line, then on: the stop sign's logic below.
      const action =
        approach.kind === "signal"
          ? driverAction(world.control.permits(approach, this.movementAt(route, approach, dist)), canStop)
          : "fullStop";
      // A 踏切 (第33条): held at the line while it is barred, unless already on its way over it.
      const rail = approach.kind === "rail" ? this.railHold(approach, world) : null;
      const isRailBarred = rail !== null && rail.isBarred && this.served !== approach.id;
      const mustStop = action === "stop" || isRailBarred;
      const isFullStopDue = action === "fullStop" && this.served !== approach.id;
      if (mustStop && world.isEmergency) this.creep = true;
      else if (mustStop) block = dist;
      else if (isFullStopDue) {
        const isStanding = dist < STOP_GAP + 0.6 && this.speed < 0.1;
        this.waited = isStanding ? this.waited + dt : 0;
        // 第43条 (and 赤の点滅 the same way): after the full stop, on only when nobody on the crossing
        // road has to be let by.
        // At a 踏切 the look is for the room beyond (第50条第2項) and an alarm about to start, not
        // for traffic on a crossing road.
        const isClearToGo = this.waited > 1.5 && (rail ? rail.isClear : !this.mustYield(route, world, true));
        if (isClearToGo) {
          this.served = approach.id;
          this.waited = 0;
        } else block = dist;
      }
      // For the log only: never in the way of driving. Why optional: the driving tests stand in a
      // TrafficControl with what driving reads (nextStop, permits), not the lamps' state.
      const isSignal = approach.kind === "signal" && typeof world.control.state === "function";
      this.looked.stop = {
        kind: approach.kind,
        dist,
        action,
        onward: here === null,
        light: isSignal ? world.control.state(approach) : null,
        controller: approach.controller?.id ?? null,
        cycleS: approach.controller?.plan.cycle ?? null,
      };
      if (block < Infinity) this.looked.blockBy = "stop";
    }
    const stopBlock = block;
    block = Math.min(block, this.personAhead(route, world) - PERSON_FRONT_M);
    const isObstacleNearer = block < stopBlock;
    if (isObstacleNearer) this.looked.blockBy = "obstacle";
    return block;
  }

  /**
   * How far on (m from the car's centre) the first person stands or walks in the way its body goes over:
   * within PERSON_BESIDE_M of its path over the next PERSON_LOOK_M, or straight ahead of where it points
   * for the first few metres (a car off its path goes there first).
   * Why the path and not only straight ahead, as before (2026-12): past a bend the first is somewhere else;
   * someone there came into the look only once the car had turned toward them, 3–8 m off at 25 km/h, and
   * was run into (西新宿 35.6918,139.6831, three times in 20 runs). And one straight ahead beyond the
   * bend, on the pavement, held it for nothing.
   */
  private personAhead(route: Route, world: DriveWorld): number {
    const here = this.position;
    const near = world.obstacles.filter((o) => {
      const d = Math.hypot(o.x - here.x, o.z - here.z);
      const isNear = d > 1 && d < PERSON_LOOK_M + PERSON_BESIDE_M;
      return isNear && isSameLevel(here, o) && !this.goneBy.has(o);
    });
    if (near.length === 0) return Infinity;
    let first = Infinity;
    const dir = this.heading();
    for (const o of near) {
      const dx = o.x - here.x;
      const dz = o.z - here.z;
      const ahead = dx * dir.x + dz * dir.z;
      const isBefore = Math.abs(dx * dir.z - dz * dir.x) < PERSON_BESIDE_M;
      if (isBefore && ahead > 0.5 && ahead < PERSON_STRAIGHT_M) first = Math.min(first, ahead);
    }
    const { points, cum } = route;
    const end = Math.min(route.length, this.at + PERSON_LOOK_M);
    let i = 1;
    while (i < points.length - 1 && cum[i] <= this.at) i++;
    for (; i < points.length && cum[i - 1] < end; i++) {
      const a = points[i - 1];
      const ex = points[i].x - a.x;
      const ez = points[i].z - a.z;
      const long = Math.hypot(ex, ez);
      if (long < 1e-6) continue;
      for (const o of near) {
        const dx = o.x - a.x;
        const dz = o.z - a.z;
        const t = Math.max(0, Math.min(long, (dx * ex + dz * ez) / long));
        const isInWay = Math.hypot(dx - (ex / long) * t, dz - (ez / long) * t) < PERSON_BESIDE_M;
        const ahead = cum[i - 1] + t - this.at;
        if (isInWay && ahead > 0.5 && ahead < PERSON_LOOK_M) first = Math.min(first, ahead);
      }
    }
    return first;
  }

  /**
   * The speed that keeps the car's sides and rear off the people beside a turn (m/s; Infinity: nobody near,
   * or no turn). Turning, the body goes over a band inside its path, and its rear goes over places its nose
   * has left behind; personAhead sees neither. Why (西新宿 35.69215,139.68371, 2026-12): at the corner of two
   * 4.3 m streets someone stood 0.4 m off the side of the turning car, took a step, and was hit at 8 km/h.
   * Only where the body comes nearer to them: someone it goes past in a straight line is personAhead's.
   */
  private besideTurn(route: Route, world: DriveWorld, dt: number): number {
    const people = this.watchPeople(world, dt);
    this.goneBy.clear();
    if (people.length === 0) {
      this.besideFor = 0;
      return Infinity;
    }
    const own = this.position;
    let yaw = this.yaw;
    const body = { x: own.x, z: own.z };
    /** The middle of the rear axle: drawn along behind the car's middle, which keeps to the path. */
    const axle = { x: own.x - Math.sin(yaw) * AXLE_M, z: own.z - Math.cos(yaw) * AXLE_M };
    const start = this.pathAt(route, this.at);
    const off = { x: own.x - start.x, z: own.z - start.z };
    const rooms = people.map((p) => roomBeside(body, yaw, p.x, p.z));
    const poses: Array<{ d: number; x: number; z: number; yaw: number }> = [];
    const end = Math.min(SWEEP_AHEAD_M, route.length - this.at);
    for (let d = SWEEP_STEP_M; d <= end; d += SWEEP_STEP_M) {
      const p = this.pathAt(route, this.at + d);
      // Back from beside its path within the turn's first metres.
      const share = Math.max(0, 1 - d / 5);
      body.x = p.x + off.x * share;
      body.z = p.z + off.z * share;
      yaw = Math.atan2(body.x - axle.x, body.z - axle.z);
      axle.x = body.x - Math.sin(yaw) * AXLE_M;
      axle.z = body.z - Math.cos(yaw) * AXLE_M;
      poses.push({ d, x: body.x, z: body.z, yaw });
    }
    const turnsBy = (angle: number) => poses.some((p) => Math.cos(p.yaw - this.yaw) < Math.cos(angle));
    const isTurn = turnsBy(SWEEP_TURN);
    if (!turnsBy(SWEEP_TURN_END)) {
      this.besideFor = 0;
      return Infinity;
    }
    let stopAt = Infinity;
    let slowAt = Infinity;
    const passable: Vector3[] = [];
    for (const [n, q] of people.entries()) {
      const isWalking = Math.hypot(q.vx, q.vz) > WALKING_MPS;
      // On the pavement they only matter coming off it: people stand at every corner.
      const isKept = !isWalking && (world.isPavement?.(q.x, q.z) ?? false);
      let least = Infinity;
      let nearAt = Infinity;
      for (const pose of poses) {
        const later = Math.min(WALK_AHEAD_S, pose.d / Math.max(SWEEP_SLOW_MPS, Math.abs(this.speed)));
        const there = isWalking ? later : 0;
        const room = roomBeside(pose, pose.yaw, q.x + q.vx * there, q.z + q.vz * there);
        least = Math.min(least, pose.d > SWEEP_SURE_M ? room + SWEEP_UNSURE_ROOM : room);
        // Still beside them, too: a step brings them to the side of a car already past its nearest.
        const isBeside = Math.min(room, rooms[n]) < SWEEP_SLOW_ROOM;
        if (isTurn && isBeside && !isKept) slowAt = Math.min(slowAt, pose.d);
        // Nearer than it may be already: not a step nearer.
        if (room < SWEEP_STOP_ROOM && room < rooms[n] - 0.02) nearAt = Math.min(nearAt, pose.d);
      }
      // Beside it already: someone further ahead is waited for where personAhead stops for them.
      const isBesideNow = rooms[n] < SWEEP_PAST_ROOM;
      const isPassable = isTurn && !isWalking && isBesideNow && least > SWEEP_BARE_ROOM;
      if (isPassable) passable.push(q.feet);
      const isGoneBy = isPassable && this.besideFor > SWEEP_WAIT_S;
      const isTooNear = rooms[n] < SWEEP_STOP_ROOM && nearAt < Infinity;
      if (!isGoneBy) stopAt = Math.min(stopAt, isTooNear ? 0 : nearAt);
    }
    // Why not wait for good: someone standing beside a car waits for it to go as well. personAhead, which
    // stops for them too (a turning car points at them), leaves them out then.
    const isHeld = Math.abs(this.speed) < WALKING_MPS || this.besideFor > SWEEP_WAIT_S;
    this.besideFor = passable.length > 0 && isHeld ? this.besideFor + dt : 0;
    if (this.besideFor > SWEEP_WAIT_S) for (const feet of passable) this.goneBy.add(feet);
    const to = (mps: number, d: number) =>
      Math.sqrt(mps * mps + 2 * this.eased(BRAKE * 0.7) * Math.max(0, d - SWEEP_STEP_M));
    const pace = this.goneBy.size > 0 ? SWEEP_PAST_MPS : SWEEP_SLOW_MPS;
    return Math.min(to(pace, slowAt), to(0, stopAt));
  }
  /** How long it has stood beside people standing at the turn, whom it clears (s), and those gone by now. */
  private besideFor = 0;
  private readonly goneBy = new Set<Vector3>();

  /** The people near enough for the body's sweep, with the velocity each has had over the last looks. */
  private watchPeople(world: DriveWorld, dt: number): readonly Walker[] {
    const before = this.people;
    const reach = SWEEP_AHEAD_M + HALF_LENGTH + 2;
    this.people = [];
    for (const o of world.obstacles) {
      const d = Math.hypot(o.x - this.position.x, o.z - this.position.z);
      // Under a metre off, too (personAhead leaves those out as the car itself): right at its side.
      const isAbout = d > HALF_WIDTH * 0.9 && d < reach && isSameLevel(this.position, o);
      if (!isAbout) continue;
      // The list names nobody: the same person is the nearest of the last look, within a step.
      let same: Walker | null = null;
      let nearest = 0.4;
      for (const w of before) {
        const gap = Math.hypot(w.x - o.x, w.z - o.z);
        if (gap < nearest) [same, nearest] = [w, gap];
      }
      const share = same && dt > 0 ? 1 - Math.exp(-dt / 0.2) : 0;
      const eased = (v: number, moved: number) => v + (moved / Math.max(dt, 1e-3) - v) * share;
      this.people.push({
        feet: o,
        x: o.x,
        z: o.z,
        vx: same ? eased(same.vx, o.x - same.x) : 0,
        vz: same ? eased(same.vz, o.z - same.z) : 0,
      });
    }
    return this.people;
  }
  private people: Walker[] = [];

  /**
   * A 踏切 ahead (a `rail` approach): whether it is barred now (alarm, arms down or moving), and
   * whether the car may go on after its stop: the room beyond clear of standing vehicles (第50条第2項)
   * and the alarm not about to start. Read through the control when it can tell (the driving tests'
   * stand-ins may not): else open.
   */
  private railHold(approach: Approach, world: DriveWorld): { isBarred: boolean; isClear: boolean } {
    const control = world.control as Partial<Pick<TrafficControl, "railState">>;
    const state = typeof control.railState === "function" ? control.railState(approach) : null;
    const isBarred = state?.isBarred ?? false;
    const others = (world.vehicles ?? []).map((v) => ({ position: v.position, speed: v.speed ?? 0 }));
    const hasRoom =
      approach.rail === null || !isRoomBeyondBlocked(approach.rail, approach.travel, 4.5, others);
    const isSoon = state !== null && state.untilAlarm <= RAIL_START_MARGIN_S;
    return { isBarred, isClear: !isBarred && hasRoom && !isSoon };
  }

  /**
   * Seconds each vehicle in sight (60 m) has stood still, by its key, for telling a stalled car:
   * the driver can only count from when it could see it.
   */
  private trackStops(world: DriveWorld, dt: number): void {
    const present = new Set<object>();
    for (const o of world.vehicles ?? []) {
      const isInSight = o.position.distanceTo(this.position) < SIGHT;
      if (!o.key || !isInSight) continue;
      present.add(o.key);
      const isStill = o.kind === "parked" || Math.abs(o.speed ?? 0) < 0.3;
      this.stood.set(o.key, isStill ? (this.stood.get(o.key) ?? 0) + dt : 0);
    }
    for (const key of this.stood.keys()) if (!present.has(key)) this.stood.delete(key);
  }

  /** The vehicles and people about, placed on the route (60 m back to 220 m ahead). */
  private look(route: Route, world: DriveWorld): Seen[] {
    const seen: Seen[] = [];
    // Far enough ahead for oncoming traffic to be seen through a whole pass (第17条第5項).
    const from = this.at - 60;
    const to = this.at + 220;
    const dir = this.heading();
    this.dropped.length = 0;
    // For the log only (FrontDropped): a vehicle near ahead in a straight line that this look
    // leaves out. Why the straight line and not the route: what the route does not place is the
    // question, so it cannot be the measure.
    const noteDropped = (o: DriveObstacle, dx: number, dz: number, why: FrontDropped["why"]) => {
      const ahead = dx * dir.x + dz * dir.z;
      const across = dx * dir.z - dz * dir.x;
      const isNearAhead = o.kind !== "person" && ahead > 0.5 && ahead < 60 && Math.abs(across) < 4;
      if (!isNearAhead) return;
      this.dropped.push({ key: o.key ?? null, source: o.source ?? null, ahead, across, why });
    };
    const add = (o: DriveObstacle) => {
      const dx = o.position.x - this.position.x;
      const dz = o.position.z - this.position.z;
      const d2 = dx * dx + dz * dz;
      const isItself = d2 < 1;
      if (isItself || d2 > 240 * 240) return;
      const isOtherLevel = !isSameLevel(this.position, o.position);
      if (isOtherLevel) return noteDropped(o, dx, dz, "level");
      const place = placeOnRoute(route, o.position, from, to, Math.max(1, this.hint - 15));
      const isOffPath = !place || place.dist > 12;
      if (isOffPath) return noteDropped(o, dx, dz, "offPath");
      const h = o.heading;
      const along =
        h === undefined ? 0 : (o.speed ?? 0) * (Math.sin(h) * place.dir.x + Math.cos(h) * place.dir.z);
      const stoppedFor = o.kind === "parked" ? Infinity : o.key ? (this.stood.get(o.key) ?? 0) : 0;
      const half = o.halfLength ?? (o.kind === "person" ? 0.4 : 2.25);
      const wide = widthBeyond(o, half, place.dir);
      seen.push({ o, at: place.at, lateral: place.lateral, half, along, stoppedFor, wide });
    };
    for (const o of world.vehicles ?? []) add(o);
    for (const p of world.obstacles) add({ position: p, kind: "person" });
    return seen.toSorted((a, b) => a.at - b.at);
  }

  /**
   * Keeps what the pick of the car in front was made from (frontPick builds the log's form from
   * it): the look's vehicles, the one picked, the nose across the path, the band, where the car was
   * along the route. Why references and not the log's form here: this runs every frame for each
   * driver (the autopilot and the robotaxi), and the log reads it only when the front changes or
   * at an accident.
   */
  private notePick(
    vehicles: Seen[],
    front: Seen | undefined,
    own: number,
    band: number,
    slant: number,
    headingSlant: number,
    drift: number,
  ): void {
    this.pick.tick = this.ticks;
    this.pick.vehicles = vehicles;
    this.pick.front = front ?? null;
    this.pick.own = own;
    this.pick.band = band;
    this.pick.slant = slant;
    this.pick.headingSlant = headingSlant;
    this.pick.drift = drift;
    this.pick.at = this.at;
    this.pick.x = this.position.x;
    this.pick.z = this.position.z;
    this.pick.isMade = true;
  }

  /** The update count the last pick of the car in front was made at (null: none yet), read as is. */
  get frontPickTick(): number | null {
    return this.pick.isMade ? this.pick.tick : null;
  }

  /** The key of the vehicle the last pick took as the car in front (null: none), read as is. */
  get frontPickKey(): object | null {
    return this.pick.front?.o.key ?? null;
  }

  /**
   * The last pick of the car in front in the log's form (null: none yet): the vehicles placed up
   * to PICK_LIST_M ahead, the one picked, and those look() left out. For the log only
   * (autopilot_front_pick). The straight-line distances are from where the car was at the pick to
   * where the others are now (the same frame when the front has just changed).
   */
  get frontPick(): FrontPick | null {
    const p = this.pick;
    if (!p.isMade) return null;
    const candidates: FrontCandidate[] = [];
    for (const s of p.vehicles) {
      const ahead = s.at - p.at;
      const isListed = ahead > -5 && ahead < PICK_LIST_M;
      if (!isListed) continue;
      const q = s.o.position;
      candidates.push({
        key: s.o.key ?? null,
        source: s.o.source ?? null,
        kind: s.o.kind,
        ahead,
        lateral: s.lateral,
        fromOwn: s.lateral - p.own,
        straight: Math.hypot(q.x - p.x, q.z - p.z),
        stoppedFor: s.stoppedFor,
        picked: s === p.front,
      });
    }
    return {
      tick: p.tick,
      own: p.own,
      band: p.band,
      slant: p.slant,
      headingSlant: p.headingSlant,
      drift: p.drift,
      picked: p.front?.o.key ?? null,
      candidates,
      dropped: this.dropped.slice(),
    };
  }

  /**
   * The traffic ahead: the speed it allows (第26条 車間距離 to the car in front, the stops of
   * 第36条・第37条・第50条), and passing a blockage (第17条第5項, see autoTraffic.ts passPlan).
   */
  private traffic(route: Route, world: DriveWorld, dt: number): number {
    const seen = this.look(route, world);
    // Where the car's nose is across the path (it leads in a pass).
    const nose = this.position.clone().addScaledVector(this.heading(), 1.6);
    const nosePlace = placeOnRoute(route, nose, this.at - 6, this.at + 10, Math.max(1, this.hint - 4));
    const own = nosePlace?.lateral ?? 0;
    // Riders at the left edge first (kerbPass.ts): those it lets be or passes within the lane are
    // no car in front, one it stays behind is followed here. None of them is weighed by judgeAhead
    // (a rider never stalls) or by the front's band. With no rider the look is as before.
    const kerb = this.kerbRiders(route, world, seen, own, dt);
    const vehicles = seen.filter((s) => s.o.kind !== "person" && !kerb.handled.has(s));
    // Lined up with the street (not crossing it in a junction).
    const isAligned = (s: Seen) => {
      const h = s.o.heading;
      if (h === undefined) return true;
      const d = axisAt(route, Math.min(route.length, Math.max(0, s.at))).dir;
      return Math.abs(Math.sin(h) * d.x + Math.cos(h) * d.z) > LINED_UP;
    };
    const inLane = vehicles.filter(
      (s) => s.at > this.at + 0.5 && Math.abs(s.lateral) < IN_LANE + s.wide && isAligned(s),
    );
    const people = seen
      .filter((s) => s.o.kind === "person" && Math.abs(s.lateral) < IN_LANE)
      .map((s) => s.at);
    const verdict = judgeAhead(inLane, (at) => this.isWaitingPoint(route, world, at), people);
    let cap = Infinity;
    this.frontGap = Infinity;
    // 第26条: behind whatever is in front of the car now (in its lane, or beside the line it passes).
    const band = this.pass ? 1.95 : IN_LANE;
    // At a slant to the path (D4, 大手町一丁目: 5–7° off it at 55 km/h) a car standing on the car's
    // course is across where the nose is headed, not where it is: the band sweeps from one to the
    // other (autoTraffic.ts isInFrontBand), by the smaller of the heading's slant and the nose's
    // drift when both point the same way (frontSlant). No slant in a pass, off the path's line, or
    // standing: as before.
    const headingSlant = nosePlace ? slantOnPath(this.heading(), nosePlace.dir, this.pass !== null) : 0;
    const isStanding = this.speed < STANDING_SPEED;
    const isFreshLook = this.trafficTick === this.ticks - 1;
    this.trafficTick = this.ticks;
    const isDriftLost = isStanding || !isFreshLook || !nosePlace;
    if (isDriftLost) this.noseDrift.reset();
    const drift = nosePlace && !isStanding ? this.noseDrift.note(nosePlace.at, own) : 0;
    const slant = frontSlant(headingSlant, drift, isStanding);
    const noseAt = nosePlace?.at ?? this.at;
    const front = vehicles.find(
      (s) => s.at > this.at + 0.5 && isInFrontBand(s.lateral, own, slant, s.at - noseAt, band + s.wide),
    );
    this.notePick(vehicles, front, own, band, slant, headingSlant, drift);
    this.looked.front = null;
    this.looked.follow = null;
    this.looked.verdict = verdict.kind;
    if (front) {
      const gap = front.at - front.half - (this.at + OWN_HALF);
      this.frontGap = gap;
      const isPassing = this.pass?.phase !== "signal" && (this.pass?.chain.has(front.o) ?? false);
      const standstill = isPassing ? 1 : verdict.kind === "queue" || front.along > 1 ? QUEUE_GAP : PASS_GAP;
      const follow = followSpeed(gap - standstill);
      cap = Math.min(cap, follow);
      this.looked.front = { gap, along: front.along, stoppedFor: front.stoppedFor, kind: front.o.kind };
      this.looked.follow = follow;
    }
    // A rider it stays behind (or has not yet moved out for) is the car in front when nearer.
    const ridden = kerb.follow;
    const isRiderNearer = ridden !== null && (!front || ridden.at < front.at);
    if (ridden && isRiderNearer) {
      this.frontGap = kerb.followGap;
      this.looked.front = {
        gap: kerb.followGap,
        along: ridden.along,
        stoppedFor: ridden.stoppedFor,
        kind: "rider",
      };
    }
    if (kerb.cap < cap) {
      cap = kerb.cap;
      this.looked.follow = kerb.cap;
    }
    const junction = Math.min(
      this.junctions(route, world, vehicles, kerb.follow),
      this.crosswalks(dt, route, world, vehicles),
    );
    const merge = this.merge(route, world);
    const mouth = this.singleFileCap(route, world);
    this.looked.junction = Math.min(junction, mouth);
    this.looked.merge = merge;
    cap = Math.min(cap, junction, merge, mouth);
    // Road users on this street (not on one alongside, within the 12 m the look takes in).
    const width = route.steps[this.stepIndex(route)].seg.line.width;
    const onStreet = seen.filter((s) => Math.abs(s.lateral) < width);
    this.passing(route, world, verdict, onStreet, dt);
    if (this.pass && this.pass.phase !== "signal") cap = Math.min(cap, PASS_TOP);
    return cap;
  }

  /**
   * Riders at the left edge (第18条第3項, kerbPass.ts, design §3.7): DriveObstacle kind rider, going
   * the car's way, left of its driven line. The one it is beside keeps its decision (besideRider)
   * until the car's rear is LATCH_PAST_M past it. The nearest ahead is weighed (aheadRider) with the
   * car kept in its lane (room to the lane's right line, never across the centre, no 合図):
   * - free: no car in front;
   * - pass: move right by the shift (riderShift, SHIFT_RATE), and under ENOUGH_GAP be down to
   *   AUTOPILOT_SLOW_PASS_KMH before the nose reaches its tail. It stays the car in front until the
   *   body is out where the shift puts it: the eased lateral and pure pursuit lag the shift;
   * - follow (or a capped pass no faster than the rider by AUTOPILOT_OVERTAKE_MARGIN): the car in
   *   front at QUEUE_GAP (第26条). It never counts as stalled, so the car never gives up behind it.
   * Whatever is decided, the shift never moves back left while a rider is alongside.
   * Returns those handled here (out of judgeAhead and the front's band), the speed they allow, and
   * the rider followed with the gap to its tail.
   */
  private kerbRiders(
    route: Route,
    world: DriveWorld,
    seen: readonly Seen[],
    own: number,
    dt: number,
  ): KerbLook {
    const look: KerbLook = { handled: new Set<Seen>(), cap: Infinity, follow: null, followGap: Infinity };
    const line = this.lineFromPath;
    const riders = seen.filter((s) => s.o.kind === "rider" && s.lateral - line >= 0 && isSameWay(route, s));
    let target = 0;
    let noted: { decision: KerbPass; gap: number } | null = null;
    const beside = this.besideRider(riders);
    if (beside) {
      look.handled.add(beside.rider);
      const held = beside.decision;
      if (held.action === "pass") {
        target = -held.shift;
        look.cap = held.capMps;
      }
      noted = { decision: held, gap: this.riderPass?.gapM ?? 0 };
    }
    // Far enough to have moved out before the following distance (第26条) would slow the car: 45 m
    // at 56 km/h, more than the 40 m of the design.
    const reach = Math.max(RIDER_LOOK_M, Math.abs(this.speed) * RIDER_LOOK_S);
    const front = this.at + OWN_HALF;
    // The rider it drops back from stays the one weighed (and followed) though alongside.
    const isDroppingFrom = (s: Seen) => this.riderDropping !== null && s.o.key === this.riderDropping;
    const isAheadInReach = (s: Seen) =>
      s !== beside?.rider && (s.at - s.half > front - 0.5 || isDroppingFrom(s)) && s.at - this.at < reach;
    const next = riders.find(isAheadInReach);
    if (next) {
      const ahead = this.aheadRider(route, world, next, own, look);
      target = Math.min(target, ahead.target);
      noted = { decision: ahead.decision, gap: ahead.gap };
    }
    const last = this.riderLast;
    const isLastGone = !next && last !== null && !riders.some((s) => s.o.key === last.key);
    if (isLastGone) this.riderLast = null;
    const dropping = this.riderDropping;
    const isDroppingGone = dropping !== null && !riders.some((s) => s.o.key === dropping);
    if (isDroppingGone) this.riderDropping = null;
    // Never back left toward a rider alongside, whatever the latest decision says: a pass that turns
    // to a follow (a left turn coming within 30 m) a few metres short of its tail is too late to stop
    // behind it, and moving back put the car beside it at 0.76 m at 42 km/h (review, 2026-12-04).
    const isAnyAlongside = riders.some((s) => this.isAlongside(s));
    if (isAnyAlongside) target = Math.min(target, this.riderShift);
    this.isBesideRider = isAnyAlongside;
    const step = SHIFT_RATE.value * dt;
    this.riderShift += Math.max(-step, Math.min(step, target - this.riderShift));
    this.noteRiderPass(noted?.decision ?? null, noted?.gap ?? 0, this.riderLatch !== null);
    return look;
  }

  /** From the nose at its tail until the rear is LATCH_PAST_M past its front. */
  private isAlongside(s: Seen): boolean {
    const isNoseAtTail = this.at + OWN_HALF > s.at - s.half;
    return isNoseAtTail && !this.isPastRider(s);
  }

  /** The car's rear is LATCH_PAST_M past the rider's front. */
  private isPastRider(s: Seen): boolean {
    return this.at - OWN_HALF > s.at + s.half + LATCH_PAST_M.value;
  }

  /**
   * The rider the car is beside with its decision held (riderLatch), or null. The look at which the
   * nose came to its tail may have been stepped over (a long frame, or closing faster than 0.5 m a
   * look, as on a stopped rider at 56 km/h): a rider alongside now that the last look passed or let
   * be (riderLast) is held with that decision. Past it, both are let go.
   */
  private besideRider(riders: readonly Seen[]): { rider: Seen; decision: RiderDecision } | null {
    const latch = this.riderLatch;
    const latched = latch ? riders.find((s) => s.o.key === latch.key) : undefined;
    const last = this.riderLast;
    const isMissed = (s: Seen) => last !== null && s.o.key === last.key && this.isAlongside(s);
    const missed = !latched && last ? riders.find(isMissed) : undefined;
    const held = latched && latch ? latch : missed && last ? last : null;
    const rider = latched ?? missed;
    this.riderLatch = null;
    if (!held || !rider) return null;
    if (this.isPastRider(rider)) {
      if (last?.key === held.key) this.riderLast = null;
      return null;
    }
    this.riderLatch = held;
    return { rider, decision: held.decision };
  }

  /**
   * The nearest rider ahead: weighed (weighRider), followed or passed into `look`, held once the
   * nose comes to its tail. A follow right after a pass of the same rider, when the car could no
   * longer stop behind it at ease (its closing speed's stopping distance at RIDER_COMMIT_DECEL, plus
   * a metre, is more than the gap to its tail), is too late (a hole in design §3.3, review
   * 2026-12-04): whatever the reason, the car keeps its shift and drops back behind the rider at the
   * follow's 第26条 speed (riderDropping), never finishing the pass. Returns the shift it wants (left +) and the decision with its gap, for the log.
   */
  private aheadRider(
    route: Route,
    world: DriveWorld,
    next: Seen,
    own: number,
    look: KerbLook,
  ): { target: number; decision: KerbPass; gap: number } {
    look.handled.add(next);
    const weighed = this.weighRider(route, world, next);
    const front = this.at + OWN_HALF;
    const tail = next.at - next.half - front;
    const key = next.o.key;
    const decision = weighed.decision;
    const expected = weighed.gapNow + (decision.action === "pass" ? decision.shift : 0);
    const passing = decision.action === "follow" ? null : decision;
    const wasPassing = key !== undefined && this.riderLast?.key === key;
    this.riderLast = passing && key ? { key, decision: passing } : null;
    // A follow too late to stay behind with ease (its closing speed's stopping distance at
    // RIDER_COMMIT_DECEL, plus a metre, more than the gap to its tail), right after a pass of the
    // same rider: whatever the reason, keep the shift and come down to the follow's speed until the
    // car is back behind it (riderDropping). Why not finish the pass instead: the follow may be the
    // rider moving out (round a parked car, design §3.4), and finishing went by at 56 km/h 0.10 m
    // from it (review, 2026-12-04).
    const closing = Math.max(0, this.speed - next.along);
    const isCommitted = tail < closing ** 2 / (2 * RIDER_COMMIT_DECEL) + 1;
    const isFollow = decision.action === "follow";
    const isLateFollow = isFollow && wasPassing && isCommitted;
    if (isLateFollow && key) this.riderDropping = key;
    const isDroppingFromIt = isFollow && key !== undefined && this.riderDropping === key;
    const isBackBehind = !isCommitted && tail > 0;
    // Overshot a standing rider (came to a stop with the nose past its front): it is behind now, no
    // car in front to follow. Following it held the car there for good (re-review: on a crosswalk,
    // 120 s). The shift stays by the rule for a rider alongside. A moving rider gets ahead again.
    const isStanding = next.along < STANDING_SPEED;
    const isOvershot = isDroppingFromIt && isStanding && front > next.at + next.half;
    const isDroppedBack = isDroppingFromIt && (isBackBehind || isOvershot);
    if (isDroppedBack) this.riderDropping = null;
    if (isOvershot) return { target: this.riderShift, decision, gap: expected };
    const isStillDropping = isDroppingFromIt && !isBackBehind;
    const isPassingAgain = !isFollow && key !== undefined && this.riderDropping === key;
    if (isPassingAgain) this.riderDropping = null;
    const isAlongside = front > next.at - next.half;
    const isHeldNow = isAlongside && passing !== null && key !== undefined;
    if (isHeldNow && passing && key) this.riderLatch = { key, decision: passing };
    if (decision.action === "free") return { target: 0, decision, gap: expected };
    const isOut = decision.action === "pass" && this.isOutFor(route, next, own, decision.shift, expected);
    if (decision.action === "pass" && Number.isFinite(decision.capMps)) {
      const slowed = Math.sqrt(
        decision.capMps ** 2 + 2 * RIDER_SLOWING * Math.max(0, tail - RIDER_CAP_BEFORE),
      );
      look.cap = Math.min(look.cap, slowed);
    }
    if (!isOut) {
      look.follow = next;
      look.followGap = tail;
      look.cap = Math.min(look.cap, followSpeed(tail - QUEUE_GAP));
    }
    if (isStillDropping) return { target: this.riderShift, decision, gap: expected };
    const target = decision.action === "pass" ? -decision.shift : 0;
    return { target, decision, gap: expected };
  }

  /**
   * Whether the car is out where a pass's shift puts it: the shift within OUT_TOLERANCE of what it
   * needs, and the gap from the body's left side (the nose leads a move right, the centre lags it)
   * within OUT_TOLERANCE of the gap the pass expects.
   */
  private isOutFor(route: Route, rider: Seen, own: number, shift: number, expected: number): boolean {
    const isShifted = Math.abs(this.riderShift + shift) <= OUT_TOLERANCE;
    if (!isShifted) return false;
    const centre = placeOnRoute(route, this.position, this.at - 6, this.at + 10, Math.max(1, this.hint - 4));
    const body = Math.max(own, centre?.lateral ?? own);
    const gapBody = sideGap(rider.lateral - body, OWN_WIDTH_HALF, rider.o.halfWidth ?? RIDER_HALF_WIDTH);
    return gapBody >= expected - OUT_TOLERANCE;
  }

  /**
   * kerbPass for a rider ahead, the self-driving car's way: the gap from its driven line less
   * AUTOPILOT_GAP_MARGIN, room to its lane's right line (AUTOPILOT_LANE_LINE_KEEP), never across
   * the centre, a cap no lower than AUTOPILOT_SLOW_PASS_KMH's (kept unless the rider yields), and a
   * capped pass not faster than the rider by AUTOPILOT_OVERTAKE_MARGIN turned into a follow.
   * `gapNow` is the measured gap (without the margin).
   */
  private weighRider(route: Route, world: DriveWorld, rider: Seen): { decision: KerbPass; gapNow: number } {
    const line = this.lineFromPath;
    const gapNow = sideGap(rider.lateral - line, OWN_WIDTH_HALF, rider.o.halfWidth ?? RIDER_HALF_WIDTH);
    const k = this.stepIndex(route);
    const seg = route.steps[k].seg;
    const plan = laneAt(route, this.at, this.hint);
    const lanes = Math.max(1, plan.count);
    const lane = Math.min(this.lane, lanes - 1);
    // The lane's right line (the centre line of a two-way street of one lane each way).
    const rightLine = laneCentre(seg, lane, lanes) - laneWidth(seg, lanes) / 2;
    const rightSide = plan.offset + line - OWN_WIDTH_HALF;
    const roomOwn = Math.max(0, rightSide - rightLine - AUTOPILOT_LANE_LINE_KEEP.value);
    const isTurningLeftSoon = route.maneuvers.some(
      (m) =>
        m.at > this.at &&
        m.at - this.at < LEFT_TURN_NO_PASS_M.value &&
        (m.turn === "left" || m.turn === "slightLeft"),
    );
    const isSameRider = rider.o.key !== undefined && this.riderLast?.key === rider.o.key;
    const decision = kerbPass({
      gapNow: gapNow - AUTOPILOT_GAP_MARGIN.value,
      roomOwn,
      roomAcross: roomOwn,
      mayCross: false,
      isRiderYielding: rider.o.yielding === true,
      isTurningLeftSoon,
      held: isSameRider ? heldOf(this.riderLast?.decision ?? null) : null,
    });
    // 第38条第2項 has no exception for bicycles (第30条 and 第38条第3項 do): passing one standing just
    // before a 横断歩道 needs a stop before getting ahead of it. Why stay behind instead of the stop:
    // the stop and the go after it need a state of their own; staying behind keeps the article too.
    const riderFront = rider.at + rider.half;
    const isStanding = rider.along < STANDING_SPEED;
    const crossings = isStanding
      ? crossingsAhead(route, world.crossings ?? [], riderFront - 1, riderFront + CROSSWALK_JUST_BEFORE)
      : [];
    const isAtCrosswalk = crossings.length > 0;
    if (isAtCrosswalk && decision.action !== "follow")
      return { decision: { action: "follow", reason: "crosswalk" }, gapNow };
    if (decision.action !== "pass") return { decision, gapNow };
    const isYieldCap = rider.o.yielding === true && decision.capMps < AUTOPILOT_SLOW_PASS_KMH.value / 3.6;
    const capMps = Number.isFinite(decision.capMps)
      ? isYieldCap
        ? decision.capMps
        : Math.min(decision.capMps, AUTOPILOT_SLOW_PASS_KMH.value / 3.6)
      : Infinity;
    const isTooSlow = capMps < rider.along + AUTOPILOT_OVERTAKE_MARGIN.value;
    if (isTooSlow) return { decision: { action: "follow", reason: "noRoom" }, gapNow };
    return { decision: { ...decision, capMps }, gapNow };
  }

  /** Keeps the last rider decision for the log (riderPass), counting the changes. */
  private noteRiderPass(decision: KerbPass | null, gap: number, beside: boolean): void {
    const last = this.riderPass;
    if (!decision) {
      if (last !== null && !beside) {
        this.riderPass = null;
        this.riderPassChanges++;
      }
      return;
    }
    const reason = decision.action === "follow" ? decision.reason : null;
    const shiftM = decision.action === "pass" ? decision.shift : 0;
    const capKmh =
      decision.action === "pass" && Number.isFinite(decision.capMps) ? decision.capMps * 3.6 : null;
    const isSame =
      last !== null &&
      last.action === decision.action &&
      last.reason === reason &&
      last.beside === beside &&
      last.capKmh === capKmh;
    if (isSame) return;
    this.riderPass = { action: decision.action, reason, gapM: gap, shiftM, capKmh, beside };
    this.riderPassChanges++;
  }

  /** Forgets the riders (a new route, off the lane, a manoeuvre): back to the lane's line. */
  private dropRider(): void {
    this.riderShift = 0;
    this.isBesideRider = false;
    this.riderDropping = null;
    this.riderLatch = null;
    this.riderLast = null;
  }

  /**
   * 合流 (第75条の6): on a ramp's last MERGE_LOOK_M before it runs into a main line, the speed
   * that lets every main-line vehicle by that the car would otherwise make brake (merging.ts), down
   * to waiting at the end of the ramp. Sets `yieldingAtMerge` for the law check (a stop to give
   * way is no 駐停車).
   */
  private merge(route: Route, world: DriveWorld): number {
    this.yieldingAtMerge = false;
    if (this.ignoresMergeTraffic) return Infinity;
    const k = this.stepIndex(route);
    const run = runOf(route.steps[k].seg);
    const link = route.links?.find((l) => l.kind === "merge" && l.run === run && l.at > this.at - 1);
    if (!link || link.trunk === null) return Infinity;
    const toMerge = link.at - this.at;
    // Not the car itself (the world's vehicles include the player's car, which this may drive).
    const isItself = (o: DriveObstacle) => o.position.distanceToSquared(this.position) < 1;
    const others = (world.vehicles ?? [])
      .filter((o) => o.kind === "vehicle" && o.heading !== undefined && !isItself(o))
      .map((o) => ({
        position: o.position,
        heading: o.heading!,
        speed: o.speed ?? 0,
        half: o.halfLength ?? 2.25,
      }));
    const cars = mainCarsAt(world.graph, link, others, link.toLane);
    const { cap, yielding } = mergeSpeedCap(toMerge, this.speed, cars, taperOf(world.graph, link));
    this.yieldingAtMerge = yielding;
    return cap;
  }

  /** The 合図, the shift out and back, and whether a blockage may be passed at all. */
  private passing(route: Route, world: DriveWorld, verdict: Verdict, others: Seen[], dt: number): void {
    const k = this.stepIndex(route);
    const seg = route.steps[k].seg;
    const plan = laneAt(route, this.at, this.hint);
    const ahead = { from: this.at - 5, to: this.at + 120 };
    const permit = (chain: readonly Seen[]) =>
      passPlan({
        at: this.at,
        speed: this.speed,
        chain,
        others,
        junctions: streetJunctionsAhead(route, world, ahead.from, ahead.to),
        crossings: crossingsAhead(route, world.crossings ?? [], ahead.from, ahead.to),
        route,
        laneOffset: plan.offset,
        seg,
      });
    const pass = this.pass;
    if (!pass) {
      this.passShift = 0;
      this.unsureFor = verdict.kind === "unsure" && this.speed < STANDING_SPEED ? this.unsureFor + dt : 0;
      if (this.unsureFor > UNSURE_GIVE_UP) this.whenBlocked(world, route);
      if (verdict.kind !== "blockage") {
        this.blockedFor = 0;
        return;
      }
      // Weighed close behind it, as a driver does (and with the oncoming traffic of then): early
      // enough at speed that after the 3 s 合図 there is still room to swing out.
      const gap = verdict.leader.at - verdict.leader.half - (this.at + OWN_HALF);
      if (gap > Math.max(PASS_DECIDE, SWING_OUT + SIGNAL_LEAD * this.speed)) return;
      const ok = permit(verdict.chain);
      if ("shift" in ok) {
        const chain = new Set(verdict.chain.map((s) => s.o));
        this.pass = {
          phase: "signal",
          shift: ok.shift,
          endAt: ok.endAt,
          t: 0,
          chain,
          backSignal: null,
          standing: 0,
        };
        this.blockedFor = 0;
        return;
      }
      this.blockedFor = this.speed < STANDING_SPEED ? this.blockedFor + dt : this.blockedFor;
      if (this.blockedFor > BLOCKED_GIVE_UP) this.whenBlocked(world, route);
      return;
    }
    pass.t += dt;
    const chain = others.filter((s) => pass.chain.has(s.o));
    const head = chain[chain.length - 1];
    if (pass.phase === "signal") {
      const gap = chain.length ? chain[0].at - chain[0].half - (this.at + OWN_HALF) : 0;
      const isClose = gap < 15 || this.speed < STANDING_SPEED;
      if (pass.t < SIGNAL_LEAD || !isClose) return;
      const ok = chain.length ? permit(chain) : null;
      if (!ok || !("shift" in ok)) {
        this.pass = null;
        return;
      }
      pass.phase = "out";
      pass.shift = ok.shift;
      pass.endAt = ok.endAt;
      this.passShift = ok.shift;
      if (gap < SWING_OUT) this.startPullOut(world, route, chain, ok.shift);
      return;
    }
    if (pass.phase === "out") {
      const isNoseBeside = head !== undefined && this.at + OWN_HALF > chain[0].at - chain[0].half;
      // Swinging out came up short (stopped behind it, still in its way): pull out by manoeuvre.
      pass.standing = !isNoseBeside && Math.abs(this.speed) < 0.1 ? pass.standing + dt : 0;
      if (pass.standing > 2) {
        pass.standing = 0;
        this.startPullOut(world, route, chain, pass.shift);
        return;
      }
      // Not yet beside the line and something comes: back into the lane and wait again.
      if (!isNoseBeside && chain.length) {
        const ok = permit(chain);
        if (!("shift" in ok)) {
          this.pass = null;
          this.passShift = 0;
          return;
        }
      }
      if (head) pass.endAt = head.at + head.half + OWN_HALF + 2;
      const isFrontPast = !head || this.at + OWN_HALF > head.at + head.half;
      if (isFrontPast && pass.backSignal === null) pass.backSignal = pass.t;
      const isClear = this.at >= pass.endAt;
      const isSignalled = pass.backSignal !== null && pass.t - pass.backSignal >= SIGNAL_LEAD;
      if (isClear && isSignalled) {
        pass.phase = "back";
        this.passShift = 0;
      }
      return;
    }
    // Back in the lane: done once the car is there.
    const isBack = this.lateral === null || Math.abs(this.lateral - plan.offset) < 0.3;
    if (isBack) this.pass = null;
  }

  /**
   * Blocked for good where it may not pass: turn round onto another way to the target if the
   * street allows it (two-way, no 転回禁止), once; else give up.
   */
  private whenBlocked(world: DriveWorld, route: Route): void {
    this.blockedFor = 0;
    this.unsureFor = 0;
    const k = this.stepIndex(route);
    const st = route.steps[k];
    const canTurn = !this.rerouted && st.seg.oneway === 0 && !isUturnBanned(st.seg, world.clock);
    if (canTurn) {
      const s = world.graph.nearestOn(st.seg, this.position).s;
      const back: 1 | -1 = st.dir === 1 ? -1 : 1;
      const other = drivingRoute(world, this.position, this.yaw, this.target, { seg: st.seg, s, dir: back });
      // Only a way round that does not come back up this street in the blocked direction.
      const isAround = other !== null && !other.steps.some((x) => x.seg === st.seg && x.dir === st.dir);
      if (other && isAround) {
        this.rerouted = true;
        this.route = other;
        this.at = 0;
        this.hint = 0;
        this.lateral = null;
        this.startPlanning(world, other, "reroute");
        return;
      }
    }
    this.gaveUp = "blocked";
  }

  /**
   * Where a stopped car may be waiting for something (a queue, not a blockage): a red or yellow
   * light or a 一時停止 just ahead of it, a junction, a crosswalk.
   */
  private isWaitingPoint(route: Route, world: DriveWorld, at: number): boolean {
    const k = this.stepAt(route, at);
    const st = route.steps[k];
    const travel = route.stepEntry[k] + (at - route.stepStart[k]);
    const stop = world.control.nextStop(st.seg, st.dir, travel - 2);
    const isAtStop =
      stop !== null &&
      stop.dist < 17 &&
      (stop.approach.kind === "stop" ||
        stop.approach.kind === "rail" ||
        driverAction(
          world.control.permits(stop.approach, this.movementAt(route, stop.approach, stop.dist, at)),
          true,
        ) !== "go");
    if (isAtStop) return true;
    const isAtJunction = streetJunctionsAhead(route, world, at - 2, at + 20).length > 0;
    const isAtCrossing = crossingsAhead(route, world.crossings ?? [], at - 2, at + 10).length > 0;
    return isAtJunction || isAtCrossing;
  }

  /**
   * Junctions ahead: the speed that lets the car stop where it must.
   * - 第50条: not into a junction box (or onto a crosswalk) when the traffic beyond would leave it
   *   standing there.
   * - 第37条: turning right, let oncoming traffic by (waiting just short of the junction centre).
   * - 第36条: where no signal controls it, let by traffic from a priority or clearly wider road, and
   *   on equal roads traffic from the left; 徐行 into a junction whose crossing road has priority.
   */
  private junctions(
    route: Route,
    world: DriveWorld,
    vehicles: readonly Seen[],
    /** A rider at the edge it follows (kerbRiders): the car in front for 第50条 too, wherever across. */
    followed: Seen | null = null,
  ): number {
    let cap = Infinity;
    const front = this.at + OWN_HALF;
    // Front bumper a metre short of route distance `at`.
    const stopBefore = (at: number) => {
      const d = at - BOX_SHORT_M - front;
      cap = Math.min(cap, Math.sqrt(2 * this.eased(BRAKE * 0.7) * Math.max(0, d)));
    };
    const zones: Array<{ start: number; end: number }> = [];
    const list = streetJunctionsAhead(route, world, this.at - BOX_BEHIND_M, this.at + BOX_AHEAD_M);
    // The box as the rule on the player's car has it (boxBlocked.ts): none where nothing crosses.
    for (const j of list) {
      const widest = Math.max(0, ...crossingArms(world.graph, j.node, j.inSeg).map((s) => s.line.width));
      const half = Math.max(3, widest / 2);
      if (widest > 0) zones.push({ start: j.at - half, end: j.at + half });
    }
    for (const c of crossingsAhead(route, world.crossings ?? [], this.at - 10, this.at + 70))
      zones.push({ start: c - 2, end: c + 2 });
    for (const z of zones) {
      const isInside = front > z.start + BOX_INSIDE_M;
      if (isInside) continue;
      // The first slow car in our lane past the start of the zone: room for us beyond it?
      const isSlowPast = (s: Seen) => s.at + s.half > z.start && s.along < BOX_SLOW_MPS;
      const inLane = vehicles.find((s) => isSlowPast(s) && Math.abs(s.lateral) < IN_LANE + s.wide);
      const isRiderNearer = followed !== null && isSlowPast(followed) && (!inLane || followed.at < inLane.at);
      const beyond = isRiderNearer ? followed : inLane;
      if (!beyond) continue;
      const room = beyond.at - beyond.half - z.end;
      if (room < 2 * OWN_HALF + BOX_ROOM_M) stopBefore(z.start);
    }
    for (const j of list) {
      const isPast = front > j.at + j.half;
      if (isPast) continue;
      const turn = route.maneuvers.find((m) => Math.abs(m.at - j.at) < 1)?.turn;
      // Waiting to turn right where the turn's curve begins, still clear of the oncoming lane (the
      // curve heads across it toward the inside of the centre); once on the curve, it is committed.
      const isRight = turn === "right" || turn === "slightRight";
      const curve = route.corners.find((c) => c.from <= j.at && j.at <= c.to + 1);
      const waitAt = Math.min(j.at - 1, curve ? curve.from + 1 : j.at - j.half);
      const isBeforeTurn = front < waitAt + 0.5;
      const isToYield =
        isRight &&
        isBeforeTurn &&
        (this.oncoming(route, j, waitAt, world).length > 0 || this.acrossTurn(route, j, world));
      if (isToYield) stopBefore(waitAt);
      if (j.signalled) continue;
      // Standing short of the way across, it has not gone in yet, box or no box: it waited there for the
      // single-file street beyond (singleFileCap), and set off across a car from its left (西新宿).
      const isShortOfIt = Math.abs(this.speed) < 0.5 && front < j.at - 1;
      const isEntered = front > j.at - j.half && !isShortOfIt;
      if (isEntered) continue;
      const yieldTo = this.crossing(j, world, false);
      if (yieldTo.priority)
        cap = Math.min(
          cap,
          Math.sqrt(SLOW * SLOW + 2 * this.eased(SLOWING_MPS2) * Math.max(0, j.at - j.half - front - 1)),
        );
      if (yieldTo.must) stopBefore(j.at - j.half);
    }
    return cap;
  }

  /**
   * The speed that stops it at the mouth of a single-file street (singleFile.ts) with a car in it, or
   * going first into it, the other way; free, it claims the street for its own way, and the traffic waits.
   * In one already, it waits at its end for the next as the traffic does (isWaitingInsideSafe). An emergency vehicle claims and does not wait (第41条の2:
   * the others keep out of its way).
   * Why here and not left to the car in front (第26条): that look sees a car coming only as something in
   * its lane once both are in, and on 4.3 m neither can go by (西新宿, 2026-12: it stood there for good).
   */
  private singleFileCap(route: Route, world: DriveWorld): number {
    const book = world.singleFile;
    if (!book || book.runs.size === 0) return Infinity;
    const k = this.stepIndex(route);
    const here = route.steps[k].seg;
    // Not the whole route: `wants` says what a car backing out has to leave free, and it was to clear
    // streets kilometres on, which no way back reaches.
    const isNear = (i: number) => route.stepStart[i] - this.at < SINGLE_FILE_WANTS_M;
    let last = k + 1;
    while (last < route.steps.length && isNear(last)) last++;
    const steps = route.steps.slice(k + 1, last);
    const toEnd = (route.stepStart[k + 1] ?? route.length) - this.at;
    const v2 = this.speed * this.speed;
    const stopAt = stepSingleFile(this.singleFile, runEntries(book.runs, here, toEnd, steps), {
      reach: Math.max(SINGLE_FILE_LOOK_M, OWN_HALF + v2 / (2 * this.eased(SINGLE_FILE_SLOWING)) + 10),
      now: book.now(),
      isGoingOn: (joined) => {
        if (world.isEmergency) return true;
        const run = here.oneway === 0 ? book.runs.get(here) : undefined;
        if (!run) return false;
        const inside = { run, heading: headingIn(run, here, route.steps[k].dir) };
        return !book.isWaitingInsideSafe(this.singleFile, inside, joined);
      },
      isOpposed: (run, heading, since) => book.isOpposed(this.singleFile, run, heading, since),
      lineAt: ({ step }) => waitLine(world.graph, here, toEnd, steps, step, 2 * OWN_HALF + BOX_SHORT_M),
      // Only past what its brakes can do: easing down to the line it is always nearer than at ease.
      isCommitted: (line) => line - OWN_HALF < v2 / (2 * BRAKE) - 0.5,
    });
    if (stopAt === null) return Infinity;
    const d = stopAt - BOX_SHORT_M - OWN_HALF;
    return Math.sqrt(2 * this.eased(SINGLE_FILE_SLOWING) * Math.max(0, d));
  }

  /** The speed that keeps to 第38条 at the crosswalks ahead (crosswalkKeeper.ts). */
  private crosswalks(dt: number, route: Route, world: DriveWorld, vehicles: readonly Seen[]): number {
    // An ambulance or a patrol on a call goes on past waiting people, who keep back for it (第41条の2).
    if (!world.walkersNear || world.isEmergency) return Infinity;
    const list = crosswalksOnRoute(route, world.crossings ?? [], this.at - 5, this.at + 60);
    if (list.length === 0) return Infinity;
    return this.crosswalkKeeper.cap(
      dt,
      this.at,
      this.at + OWN_HALF,
      this.speed,
      list.map((c) => ({ ...c, pos: this.pathAt(route, c.at), dir: axisAt(route, c.at).dir })),
      {
        graph: world.graph,
        walkers: world.walkersNear(this.position),
        pedLight: (c) => world.control.pedLight(c.seg, c.pos),
        vehicles: vehicles.filter((s) => s.o.kind !== "rider" && isSameWay(route, s)),
      },
    );
  }

  /**
   * Whether a vehicle in or at junction `j` crosses the stretch of the right turn still to drive
   * (第37条, autoTraffic.ts crossesTurn): from where the car is to TURN_EXIT_M past the node, its
   * course over YIELD_TIME. Only traffic within TURN_LOOK_M of the box (one beyond it is the signal's
   * or 第36条's to stop: its course at its speed now would run through a red it slows for) and not
   * going the car's way (its heading's dot with the way in under LINED_UP: those beside or behind
   * the car turn or go on with it). Why besides oncoming(): see crossesTurn.
   */
  private acrossTurn(route: Route, j: JunctionAhead, world: DriveWorld): boolean {
    const reach = Math.max(j.half, j.inSeg.line.width / 2) + TURN_LOOK_M;
    const near = (world.vehicles ?? []).filter((o) => {
      if (o.kind !== "vehicle" || o.heading === undefined) return false;
      const isNear = Math.hypot(o.position.x - j.pos.x, o.position.z - j.pos.z) < reach;
      const isWithUs = Math.sin(o.heading) * j.inDir.x + Math.cos(o.heading) * j.inDir.z > LINED_UP;
      return isNear && !isWithUs && (o.speed ?? 0) > 0.5;
    });
    if (near.length === 0) return false;
    const end = Math.min(route.length, j.at + TURN_EXIT_M);
    const path: Vector3[] = [];
    for (let d = this.at; d < end; d += 1) path.push(this.pathAt(route, d));
    path.push(this.pathAt(route, end));
    return near.some((o) =>
      crossesTurn(path, { position: o.position, heading: o.heading!, speed: o.speed ?? 0 }, YIELD_TIME),
    );
  }

  /**
   * Oncoming vehicles that will reach (or are in) junction `j` before the turn is over (第37条): within
   * YIELD_TIME, or as long as the car takes from where it waits (`waitAt`, its front) until its rear is
   * off the oncoming half of the road. Why not YIELD_TIME alone: over the 20 m of a 40 m road it takes
   * about 8 s, and a truck 6 s away ran into its side (西新宿, 2026-12).
   * One standing with its rear past the street turned into has gone by, wherever the box ends. Why: on
   * that road the box is ±20 m, and a car standing between two mouths 10.6 m apart, waiting to turn into
   * the other, kept the car from turning in behind it for good.
   */
  private oncoming(route: Route, j: JunctionAhead, waitAt: number, world: DriveWorld): DriveObstacle[] {
    const crossing = j.at + j.inSeg.line.width / 2 + 2 * OWN_HALF - waitAt;
    const yieldS = Math.min(YIELD_MOST, Math.max(YIELD_TIME, crossing / TURN_SPEED));
    const into = route.steps[route.stepStart.findIndex((d) => Math.abs(d - j.at) < 1)]?.seg;
    const mouthHalf = into ? into.line.width / 2 : j.half;
    return (world.vehicles ?? []).filter((o) => {
      if (!isTraffic(o) || o.heading === undefined) return false;
      const hx = Math.sin(o.heading);
      const hz = Math.cos(o.heading);
      const isOpposite = hx * j.inDir.x + hz * j.inDir.z < -0.7;
      if (!isOpposite) return false;
      const dx = j.pos.x - o.position.x;
      const dz = j.pos.z - o.position.z;
      const toNode = dx * hx + dz * hz;
      const across = Math.abs(dx * hz - dz * hx);
      const isOnStreet = across < j.inSeg.line.width / 2 + 2;
      const v = Math.max(0, o.speed ?? 0);
      // Only one that stands: creeping on past the mouth it may still be in the turn's way.
      const past = v < 0.5 ? Math.min(j.half, mouthHalf + (o.halfLength ?? 2.25)) : j.half;
      const isComing = toNode > -past && (toNode < j.half + 2 || (v > 0.5 && toNode / v < yieldS));
      return isOnStreet && isComing && toNode < 80;
    });
  }

  /**
   * Crossing traffic at an unsignalled junction (第36条): whether the crossing road has priority over
   * ours (a centre line — GSI 5.5 m and wider — against none, or clearly wider: 1.5×), and whether a
   * vehicle with the right of way is close enough in time that we must let it by. `all`: let every
   * crossing vehicle by (after a 一時停止, 第43条). Coming out of a single-file street, not one that has
   * stood there for STOOD_BY_S: it waits for this car to come out (西新宿, 2026-12: a patrol and the car
   * waiting for it stood there for good). Why only there: elsewhere it stands for a light or a queue, and
   * may set off as this car goes in.
   */
  private crossing(j: JunctionAhead, world: DriveWorld, all: boolean): { priority: boolean; must: boolean } {
    const ours = j.inSeg.line.width;
    const widest = Math.max(0, ...j.others.map((s) => s.line.width));
    const isOursPriority = ours >= 5.5 && widest < 5.5;
    const priority = !isOursPriority && ((widest >= 5.5 && ours < 5.5) || widest >= ours * 1.5);
    const left = leftOf(j.inDir, 1);
    const isFromNarrow = world.singleFile?.runs.has(j.inSeg) === true;
    const must = (world.vehicles ?? []).some((o) => {
      if (!isTraffic(o) || o.heading === undefined) return false;
      const hx = Math.sin(o.heading);
      const hz = Math.cos(o.heading);
      const isCrossing = Math.abs(hx * j.inDir.x + hz * j.inDir.z) < 0.7;
      const isWaitingForUs = isFromNarrow && o.key !== undefined && (this.stood.get(o.key) ?? 0) > STOOD_BY_S;
      if (!isCrossing || isWaitingForUs) return false;
      const dx = j.pos.x - o.position.x;
      const dz = j.pos.z - o.position.z;
      const toNode = dx * hx + dz * hz;
      const across = Math.abs(dx * hz - dz * hx);
      const v = Math.max(0, o.speed ?? 0);
      const isComing =
        across < 6 && toNode > -2 && (toNode < j.half + 2 || (v > 0.5 && toNode / v < YIELD_TIME));
      if (!isComing || toNode > 40) return false;
      const isFromLeft = -dx * left.x + -dz * left.z > 0;
      return all || priority || (!isOursPriority && isFromLeft);
    });
    return { priority, must };
  }

  /** At a 一時停止: the junction just ahead has crossing traffic to let by. */
  private mustYield(route: Route, world: DriveWorld, all: boolean): boolean {
    const j = streetJunctionsAhead(route, world, this.at, this.at + 25)[0];
    return j ? this.crossing(j, world, all).must : false;
  }

  private stepIndex(route: Route): number {
    let i = Math.max(1, this.hint);
    while (i < route.cum.length - 1 && route.cum[i] < this.at) i++;
    return route.stepOf[Math.min(i, route.stepOf.length - 1)] ?? 0;
  }

  /**
   * The movement the route makes at the junction `approach` leads into, `dist` beyond route distance
   * `at`: the way in against the route's way `exitM` past the node (clear of a box of several nodes,
   * as the violation check judges it). A route ending before then counts as through — the safe side,
   * since an arrow for a turn does not let it go.
   */
  private movementAt(route: Route, approach: Approach, dist: number, at = this.at): Movement {
    const nodeAt = at + dist + approach.toNodeM;
    const outAt = nodeAt + approach.exitM;
    if (outAt > route.length) return "through";
    return movementOf(approach.travel, axisAt(route, outAt).dir);
  }

  /**
   * A signal's stop line on the route's next step, its distance counted from the car. Why look past
   * the end of this step: a 単路 crossing's stop line can stand a metre into its segment, and the
   * car would otherwise first see it too close to stop for a red.
   */
  private signalOnward(
    route: Route,
    k: number,
    world: DriveWorld,
  ): { approach: Approach; dist: number } | null {
    const onward = route.steps[k + 1];
    if (!onward) return null;
    // The next step's travel distance where the car is now: negative, it is short of that step.
    const s = route.stepEntry[k + 1] - (route.stepStart[k + 1] - this.at);
    return world.control.nextStop(onward.seg, onward.dir, s, (ap) => ap.kind === "signal");
  }

  /** Step of the route at route distance `at`. */
  private stepAt(route: Route, at: number): number {
    let k = 0;
    while (k < route.stepStart.length - 1 && route.stepStart[k + 1] <= at) k++;
    return k;
  }

  /** 合図 through a turn's curve: its side. */
  private cornerSignal(route: Route): "left" | "right" | null {
    const corner = route.corners.find((c) => c.from <= this.at && this.at < c.to);
    if (corner?.kind === "left") return "left";
    if (corner?.kind === "right" || corner?.kind === "uturn") return "right";
    return null;
  }

  /**
   * 合図 outside a turn's curve, the first that applies: from 30 m before a turn (施行令 第21条), while
   * the car is moving across to its target lane (gap: target minus where it is, left +), and for a
   * lane change the path itself plans (plannedLaneChange). The turn comes first: the move into the
   * turn's lane and out of it after the turn read as a change to the other side.
   */
  private laneSignal(route: Route, world: DriveWorld, gap: number): "left" | "right" | null {
    const next = route.maneuvers.find((m) => m.at > this.at);
    // A turn the 合図 check reads where the street at the node goes straight on and turns a corner
    // within the junction's reach (junctionTurn.ts): no maneuver, but the check asks for its side.
    const judged = route.turns?.find((t) => t.at > this.at && signalSideOf(t) !== null);
    const isJudgedFirst = judged !== undefined && (next === undefined || judged.at < next.at - 1);
    if (isJudgedFirst && judged.at - this.at < SIGNAL_BEFORE) return signalSideOf(judged);
    const isTurnAhead = next !== undefined && next.at - this.at < SIGNAL_BEFORE && next.turn !== "straight";
    if (isTurnAhead) return next.turn === "left" || next.turn === "slightLeft" ? "left" : "right";
    const isMovingAcross = Math.abs(gap) > MOVING_ACROSS_M;
    if (isMovingAcross) return gap > 0 ? "left" : "right";
    return this.plannedLaneChange(route, world);
  }

  /**
   * 進路変更 the path itself plans (a lane for a diverge, back to the left after a merge, an approach
   * lane): the side to signal from 3 s (at least 30 m) before the path crosses a lane line until the
   * crossing is over (施行令 第21条: 進路変更が終わるまで). The lanes are counted as main.ts counts
   * them (laneOfOffset on the street under the path, from its left edge line), on the step the car
   * is on: a lane index of the plan is no lane line (2 → 4 lanes at 浜崎橋 JCT keep the index 0 and
   * move a lane). Null where a turn, a merge or a diverge lies ahead in the window: they have their own
   * 合図 (the curve, the 30 m, the merge's), and the lanes on either side of them are not one road's.
   * A turn behind cuts the window at the end of its curve. Why not null for it too (as before): out of a
   * right turn into the lane by the centre line of a 3-lane road the path eases back to the left lane
   * at once and crosses the first lane line 19 m on, and that went unsignalled (丸の内二丁目, 2026-12).
   * Why not the gap between the car and its target alone: the target is the path's eased offset,
   * which the car keeps up with, so a planned change never opened a gap and went unsignalled.
   */
  private plannedLaneChange(route: Route, world: DriveWorld): "left" | "right" | null {
    let from = Math.max(0, this.at - LANE_CROSSING_M);
    let to = Math.min(route.length, this.at + Math.max(SIGNAL_BEFORE, 3 * Math.abs(this.speed)));
    const isIn = (at: number) => at > from && at < to;
    for (const c of route.corners) if (c.to <= this.at) from = Math.max(from, c.to + 0.5);
    const isTurnInWindow =
      route.corners.some((c) => c.to > from && c.from < to) ||
      route.maneuvers.some((m) => m.turn !== "straight" && isIn(m.at));
    if (isTurnInWindow) return null;
    // A merge's or a diverge's node cuts the window: the lanes beyond it are another road's.
    for (const l of route.links ?? []) {
      if (!isIn(l.at)) continue;
      if (l.at <= this.at) from = l.at + 0.5;
      else to = l.at - 0.5;
    }
    const k = this.stepIndex(route);
    const step = route.steps[k];
    if (step.seg.lanes < 2) return null;
    // A point on another step: its offset from that step's centreline, read on this step's lanes.
    // Steps meet at a shared node, so the centrelines meet there: where the lanes drop from 4 to 2
    // the move happens just past the seam and is still a crossing of this chunk's lane line. Why
    // not this step's centreline extended: on a curve the path is metres off its tangent 40 m on.
    const laneAtD = (d: number) => {
      let i = 0;
      while (i < route.stepStart.length - 1 && route.stepStart[i + 1] <= d) i++;
      const on = route.steps[i];
      const p = this.pathAt(route, d);
      const lane = laneOfOffset(step.seg, world.graph.nearestOn(on.seg, p).lateral * on.dir);
      return lane >= 0 && lane < step.seg.lanes ? lane : null;
    };
    const here = laneAtD(this.at);
    if (here === null) return null;
    const ahead = laneAtD(to);
    if (ahead !== null && ahead !== here) return ahead > here ? "right" : "left";
    const behind = laneAtD(from);
    if (behind !== null && behind !== here) return here > behind ? "right" : "left";
    return null;
  }

  /**
   * The wheel: the lane the route plans (eased across over a few seconds; one off PLATEAU paving,
   * clear of the kerb, never across a yellow line), 合図, then pure pursuit — steer along the arc
   * through a point a speed-dependent distance ahead on the path, shifted by how far the car's lane
   * differs from the planned one. Through a corner it follows the curve itself. Passing a blockage
   * shifts the lane to the right by what the pass needs.
   */
  private steerFor(route: Route, dt: number, world: DriveWorld): number {
    const k = this.stepIndex(route);
    const seg = route.steps[k].seg;
    const plan = laneAt(route, this.at, this.hint);
    // The street's own centreline, for the paving and kerb checks (the path is in the lane).
    const { pos: centre, dir } = axisAt(route, this.at);
    if (dir.lengthSq() < 1e-6) dir.copy(this.heading());
    const lanes = plan.count;
    let lane = isLaneChangeBanned(seg) ? Math.min(this.lane, lanes - 1) : plan.lane;
    const isPavement = pavementUnder(seg, world.isPavement);
    const onPavement = (i: number) => {
      const p = centre.clone().add(leftOf(dir, laneCentre(seg, i, lanes)));
      return isPavement?.(p.x, p.z) ?? false;
    };
    while (lane < lanes - 1 && onPavement(lane)) lane++;
    this.lane = lane;
    const wanted = lane === plan.lane ? plan.offset : laneCentre(seg, lane, lanes);
    // Pure pursuit's look-ahead (below), shorter coming up to and through a tight turn's curve: no
    // farther round it than 0.8 of its radius.
    const nearest = this.pass?.phase === "out" ? 3.5 : 5;
    let lookahead = Math.min(18, Math.max(nearest, 4.5 + 0.55 * Math.abs(this.speed)));
    const tight = route.corners.find((c) => isTightTurn(c) && c.to > this.at && c.from - this.at < lookahead);
    if (tight) {
      const share = tight.isNarrow ? NARROW_LOOK_SHARE : 0.8;
      const round = Math.max(0, tight.from - this.at) + share * tight.radius;
      lookahead = Math.min(lookahead, Math.max(TIGHT_LOOK_MIN, round));
    }
    const kept = plan.corner
      ? plan.offset
      : this.keptLeft(route, seg, lane, isPavement, lanes, wanted, lookahead + KERB_AHEAD_M);
    const line = kept + this.passShift - this.turnWiden(route);
    this.lineFromPath = line - plan.offset;
    // In the lane past a rider at the edge: no 合図 (no 進路変更), and eased (SHIFT_RATE) so the
    // gap to the target stays under laneSignal's 0.3 m.
    // Beside a rider at the edge, not even the lane's own line moves the car left toward it (the
    // path keeps to the left edge before a left turn, 第34条第1項): it holds where it is until past.
    const isHeldBeside = this.isBesideRider && this.lateral !== null && !plan.corner;
    const target =
      isHeldBeside && this.lateral !== null
        ? Math.min(line + this.riderShift, this.lateral)
        : line + this.riderShift + this.wallShift;
    this.lateral ??= target;
    // Fast enough to keep up with the plan's own easing (1 m per 10 m travelled); on a curve the
    // planned offset is only interpolated between two streets, so the car simply follows the curve.
    // Pulling out round a blockage and back goes quicker (a 3 m shift in about 12 m).
    const pace = this.pass ? 0.35 : 0.12;
    const rate = Math.max(this.pass ? 1.5 : 0.8, Math.abs(this.speed) * pace) * dt;
    const gap = plan.corner ? 0 : target - this.lateral;
    this.lateral = plan.corner ? target : this.lateral + Math.max(-rate, Math.min(rate, gap));
    const cornerSide = this.cornerSignal(route);
    this.signal = cornerSide ?? this.laneSignal(route, world, gap);
    // 合流 is a 進路変更 (第53条): the indicator toward the main line from MERGE_SIGNAL_M before the
    // node (a ramp on the main line's left moves right into it) until past it.
    const merging = route.links?.find(
      (l) => l.kind === "merge" && l.at - this.at < MERGE_SIGNAL_M && this.at - l.at < MERGE_SIGNAL_PAST_M,
    );
    // Past the node, a move across that is still under way shows its own side: where the ramp's
    // lane runs on as another lane of a wider main line (2 → 4 at 浜崎橋 JCT) the path moves the
    // other way just past the node, and the merge's side would have been the wrong one.
    const isMovingOnPastNode = merging !== undefined && this.at > merging.at && this.signal !== null;
    if (merging && !cornerSide && !isMovingOnPastNode)
      this.signal = merging.side === "left" ? "right" : "left";
    // A pass: right from 3 s before pulling out until beside the line, left from 3 s before going back.
    const pass = this.pass;
    if (pass) {
      const isGoingBack = pass.phase === "back" || pass.backSignal !== null;
      const isBackIn = pass.phase === "back" && Math.abs(gap) <= 0.3;
      this.signal = !isGoingBack ? "right" : isBackIn ? null : "left";
    }
    // Pure pursuit: curvature 2·y / d² to the look-ahead point (y = its offset to the left).
    // Pulling out round a blockage: a shorter look-ahead turns the wheel out sooner.
    const along = Math.min(route.length, this.at + lookahead);
    const aim = this.pathAt(route, along);
    const aimDir = this.pathAt(route, Math.min(route.length, along + 2))
      .sub(aim)
      .setY(0);
    if (aimDir.lengthSq() < 1e-6) aimDir.copy(dir);
    aim.add(leftOf(aimDir.normalize(), this.lateral - plan.offset));
    const f = this.heading();
    const dx = aim.x - this.position.x;
    const dz = aim.z - this.position.z;
    const left = dx * f.z - dz * f.x;
    const curvature = (2 * left) / Math.max(1, dx * dx + dz * dz);
    const angle = Math.atan(curvature * WHEELBASE);
    return Math.max(-1, Math.min(1, angle / steerLimit(this.speed)));
  }

  /**
   * On a narrow street, where a wall or a pole stands in the way the car would go over (PLATEAU's
   * buildings do not always keep off GSI's 4.3 m streets): how far beside its path the car goes there
   * (wallShift, eased in and out), and the speed to go by at (m/s; Infinity: nothing in the way).
   * Asked once for each metre of the path, WALL_AHEAD_M before the car is there, of the same query of the
   * body the manoeuvres use (DriveWorld.isClear). Not in the turns: their curve is laid clear of the
   * corners (drivePath.ts narrowSwing).
   */
  private lookAtWalls(route: Route, world: DriveWorld, dt: number): number {
    const { walls } = this;
    if (walls.route !== route) Object.assign(walls, { route, upTo: this.at, past: [] });
    const isNarrow = (seg: Segment) => seg.line.width < WALL_STREET_M && isOnGround(seg.line);
    const end = Math.min(route.length - 1, this.at + WALL_AHEAD_M);
    for (let d = Math.max(walls.upTo + 1, this.at + 1); world.isClear && d <= end; d += 1) {
      walls.upTo = d;
      const isTurning = route.corners.some((c) => c.kind !== "bend" && c.from <= d && d <= c.to);
      if (isTurning || !isNarrow(route.steps[this.stepAt(route, d)].seg)) continue;
      const shift = this.clearBeside(route, world.isClear, d);
      if (shift !== 0) walls.past.push({ at: d, shift });
    }
    walls.past = walls.past.filter((w) => w.at > this.at - WALL_BEHIND_M);
    const near = walls.past.filter((w) => w.at < this.at + WALL_SWING_M);
    const widest = near.reduce((most, w) => (Math.abs(w.shift) > Math.abs(most) ? w.shift : most), 0);
    const step = Math.max(0.5, Math.abs(this.speed) * 0.12) * dt;
    this.wallShift += Math.max(-step, Math.min(step, widest - this.wallShift));
    const first = walls.past[0];
    if (!first) return Infinity;
    const toIt = Math.max(0, first.at - WALL_SWING_M / 2 - this.at);
    return Math.sqrt(TURN_SPEED * TURN_SPEED + 2 * this.eased(SLOWING_MPS2) * toIt);
  }

  /** The least shift beside the path (m, + left) with the car's body clear at route distance `d`; 0: none needed, or none found. */
  private clearBeside(route: Route, isClear: NonNullable<DriveWorld["isClear"]>, d: number): number {
    const p = this.pathAt(route, d);
    const way = this.pathAt(route, d + 1).sub(this.pathAt(route, d - 1));
    if (way.setY(0).lengthSq() < 1e-6) return 0;
    way.normalize();
    const yaw = Math.atan2(way.x, way.z);
    const isFree = (shift: number) => {
      const q = leftOf(way, shift).add(p);
      return isClear(q.x, q.z, yaw);
    };
    if (isFree(0)) return 0;
    for (let m = WALL_STEP_M; m <= WALL_MOST_M; m += WALL_STEP_M)
      for (const side of [1, -1]) if (isFree(side * m)) return side * m;
    return 0;
  }

  /**
   * How far right of the path the line moves through a left turn's curve tighter than the car can
   * turn (TURN_WIDEN_SHARE), eased in before it and out after it (m, 0 elsewhere).
   */
  private turnWiden(route: Route): number {
    let widen = 0;
    for (const c of route.corners) {
      const isTooTight = c.kind === "left" && c.radius >= TIGHT_TURN_LEAST && c.radius < LEAST_TURN_RADIUS;
      if (!isTooTight) continue;
      const off = Math.max(c.from - this.at, this.at - c.to, 0);
      if (off >= TURN_WIDEN_RAMP_M) continue;
      const full = TURN_WIDEN_SHARE * (LEAST_TURN_RADIUS - c.radius);
      widen = Math.max(widen, full * (1 - off / TURN_WIDEN_RAMP_M));
    }
    return widen;
  }

  /**
   * The line kept clear of the kerb (keepLeftOffset) beside the car and on ahead `reach` m along the
   * same street, every KERB_STEP_M up to the next corner: the least of them (KERB_AHEAD_M).
   */
  private keptLeft(
    route: Route,
    seg: Segment,
    lane: number,
    isPavement: ((x: number, z: number) => boolean) | undefined,
    lanes: number,
    wanted: number,
    reach: number,
  ): number {
    const here = axisAt(route, this.at);
    if (here.dir.lengthSq() < 1e-6) here.dir.copy(this.heading());
    let line = keepLeftOffset(seg, lane, here.pos, here.dir, isPavement, lanes, wanted);
    if (!isPavement) return line;
    const corner = route.corners.find((c) => c.to > this.at && c.from > this.at)?.from ?? Infinity;
    const end = Math.min(route.length, this.at + reach, corner);
    for (let d = this.at + KERB_STEP_M; d <= end; d += KERB_STEP_M) {
      if (route.steps[this.stepAt(route, d)].seg !== seg) break;
      const { pos, dir } = axisAt(route, d);
      if (dir.lengthSq() < 1e-6) continue;
      line = Math.min(line, keepLeftOffset(seg, lane, pos, dir, isPavement, lanes, wanted));
    }
    return line;
  }

  /** Point on the route's driven path at route distance `d`. */
  private pathAt(route: Route, d: number): Vector3 {
    // A route of one point (the car stands on its target): that point. Why a guard and not "never
    // plan such a route": planRoute returns it legitimately, and indexing points[1] threw.
    const isSinglePoint = route.points.length < 2;
    if (isSinglePoint) return route.points[0].clone();
    let i = 1;
    while (i < route.cum.length - 1 && route.cum[i] < d) i++;
    const a = route.points[i - 1];
    const b = route.points[i];
    const t = (d - route.cum[i - 1]) / Math.max(1e-6, route.cum[i] - route.cum[i - 1]);
    return a.clone().lerp(b, Math.min(1, Math.max(0, t)));
  }

  // ---------- Off the lane: manoeuvres (autoRecovery.ts) ----------

  /**
   * Whether the car has to manoeuvre into its lane: standing (or crashed) on a pavement or off every
   * carriageway, turned more than 50° from its way, or more than 4.5 m from its lane; or at a dead
   * end's U-turn, which no car turns in one go.
   */
  private offLane(route: Route, world: DriveWorld, off: number): Why | null {
    const pos = this.position;
    const stepSeg = route.steps[this.stepIndex(route)].seg;
    const isOnPavement = pavementUnder(stepSeg, world.isPavement)?.(pos.x, pos.z) ?? false;
    // On a deck there is no street under the car (carriagewaysAt has the ground only): the deck is
    // its road. Asked only when slow (a search of every segment).
    const isOffRoad = () =>
      world.graph.carriagewaysAt(pos, ROAD_MARGIN).length === 0 &&
      !this.isOnRouteRoad(world, route, pos.x, pos.z, ROAD_MARGIN) &&
      world.graph.nearestOnSurface(pos, 15, (seg) => !isOnGround(seg.line)) === null;
    const d = this.pathAt(route, Math.min(route.length, this.at + 1)).sub(
      this.pathAt(route, Math.max(0, this.at - 1)),
    );
    const yawError = d.lengthSq() > 1e-6 ? Math.abs(wrap(Math.atan2(d.x, d.z) - this.yaw)) : 0;
    const isSlow = Math.abs(this.speed) < 3;
    const isMisaligned = isSlow && yawError > MISALIGNED;
    const isOff = off > OFF_LANE;
    this.lostWhy = lostReason({ isOnPavement, isOff, isMisaligned, isOffRoad: () => isSlow && isOffRoad() });
    if (this.lostWhy) {
      this.lostAt = {
        segId: stepSeg.id,
        lane: this.lane,
        lanes: stepSeg.lanes,
        off,
        yawErrorDeg: (yawError * 180) / Math.PI,
        speed: this.speed,
        isOnPavement,
        isOff,
        isMisaligned,
      };
      return "align";
    }
    const uturn = route.corners.find((c) => c.kind === "uturn" && c.from - this.at < 5 && c.to > this.at);
    return uturn ? "uturn" : null;
  }

  /**
   * Whether (x, z) is on a ground road the route runs along near the car (its step and the two
   * either side), within `margin` of its half width. The ramps' at-grade connectors are such roads,
   * and carriagewaysAt does not answer for them (usesGroundSurface: streets only): standing on one at
   * the red of 汐留出口's foot, the car counted as off every road and 切り返し'd over the stop line. Why
   * not let carriagewaysAt answer for the connectors: its callers (pedestrians, kerbs, the traffic AI's
   * placing) read it as "a street", and a connector is a ramp.
   */
  private isOnRouteRoad(world: DriveWorld, route: Route, x: number, z: number, margin: number): boolean {
    const k = this.stepIndex(route);
    const p = new Vector3(x, 0, z);
    for (let i = Math.max(0, k - 2); i <= Math.min(route.steps.length - 1, k + 2); i++) {
      const seg = route.steps[i].seg;
      if (!isOnGround(seg.line)) continue;
      const isOnIt = world.graph.nearestOn(seg, p).dist < seg.line.width / 2 + margin;
      if (isOnIt) return true;
    }
    return false;
  }

  /**
   * Poses along the lane to get into: chassis centres on the driven path (or `shift` metres left
   * of it, beside a blockage), its direction.
   */
  private laneGoal(route: Route, from: number, length: number, shift = 0): Pose[] {
    const goal: Pose[] = [];
    for (let d = from; d <= Math.min(route.length, from + length); d += 1) {
      const p = this.pathAt(route, d);
      const q = this.pathAt(route, Math.min(route.length, d + 1));
      const r = this.pathAt(route, Math.max(0, d - 1));
      const dir = q.sub(r).setY(0);
      if (dir.lengthSq() < 1e-6) continue;
      dir.normalize();
      p.add(leftOf(dir, shift));
      goal.push({ x: p.x, z: p.z, yaw: Math.atan2(dir.x, dir.z) });
    }
    return goal;
  }

  /**
   * Where the search may take the car. Its body must be clear of fixed colliders (isClear) and of the
   * vehicles and people about. From the road it stays on the carriageway — never onto a pavement
   * (第17条第1項); from a pavement or a plaza it may cross them, at three times the cost per metre,
   * so it leaves them by the shortest way.
   */
  private area(world: DriveWorld): ManoeuvreArea {
    const here = this.position;
    const probe = new Vector3();
    const route = this.route;
    const onRoad = (x: number, z: number) => {
      const isPaved = world.isPavement?.(x, z) ?? false;
      if (isPaved) return false;
      const isStreet = world.graph.carriagewaysAt(probe.set(x, 0, z), 0.3).length > 0;
      return isStreet || (route !== null && this.isOnRouteRoad(world, route, x, z, 0.3));
    };
    const startsOnRoad = onRoad(here.x, here.z);
    const near = this.near(world);
    return {
      isFree: (x, z, yaw) => (world.isClear?.(x, z, yaw) ?? true) && !near.some((o) => touches(x, z, yaw, o)),
      costAt: (x, z) => (onRoad(x, z) ? 1 : startsOnRoad ? Infinity : 3),
    };
  }

  /** Vehicles and people within 60 m (not the car itself). */
  private near(world: DriveWorld): DriveObstacle[] {
    const here = this.position;
    const isNear = (p: Vector3) => p.distanceTo(here) > 1 && p.distanceTo(here) < 60;
    return [
      ...(world.vehicles ?? []).filter((o) => isNear(o.position)),
      ...world.obstacles.filter(isNear).map((p): DriveObstacle => ({ position: p, kind: "person" })),
    ];
  }

  private startPlanning(world: DriveWorld, route: Route, why: Why, lane?: Pose[]): void {
    const from =
      why === "uturn"
        ? (route.corners.find((c) => c.kind === "uturn" && c.to > this.at)?.to ?? this.at) + 2
        : this.at + 2;
    const goal = lane ?? this.laneGoal(route, from, 32);
    const start = { x: this.position.x, z: this.position.z, yaw: this.yaw };
    // From far out on a plaza: room (and nodes) enough to reach the street.
    const far = Math.min(...goal.map((g) => Math.hypot(g.x - start.x, g.z - start.z)));
    const reach = Math.max(45, far + 25);
    const budget = reach > 45 ? 30000 : 20000;
    this.mode = {
      kind: "plan",
      planner: new ManoeuvrePlanner(start, goal, this.area(world), budget, reach),
      why,
    };
    this.watch.reset(this.position);
  }

  /**
   * Pulling out round a blockage from close behind it: a manoeuvre (a reverse first if it must) to
   * the pass line beside the first car of the line — the search keeps the body clear of it, where
   * a pure-pursuit swing from a few metres behind clipped its corner or stopped short.
   */
  private startPullOut(world: DriveWorld, route: Route, chain: readonly Seen[], shift: number): void {
    const first = chain[0];
    if (!first) return;
    // The pass line: `shift` from the driven path (as the lane target is, see steerFor).
    const lane = this.laneGoal(route, first.at - first.half, 2 * first.half + 6, shift);
    this.startPlanning(world, route, "pass", lane);
  }

  /** Stuck: reverse 3 m (opposite lock first) where the body has room, then drive on. */
  private startBackOff(world: DriveWorld, route: Route, metres = 3): void {
    const start = { x: this.position.x, z: this.position.z, yaw: this.yaw };
    const path = backOffPath(start, this.lastSteer, this.area(world).isFree, metres);
    if (!path) {
      this.startPlanning(world, route, "stuck");
      return;
    }
    // Reversing at once: the back-off needs no 3 s of 合図, only the 後退灯.
    this.mode = {
      kind: "run",
      runner: new ManoeuvreRunner(path),
      why: "stuck",
      side: null,
      signalled: SIGNAL_LEAD,
    };
    this.watch.reset(this.position);
  }

  private failAttempt(): void {
    if (this.attempts === 0) this.attemptFrom.copy(this.position);
    this.attempts++;
    if (this.attempts > MAX_ATTEMPTS) this.gaveUp = "stuck";
  }

  /** Planning or driving a manoeuvre: the pedals and wheel for this look. */
  private manoeuvre(dt: number, world: DriveWorld, route: Route): DriveInput {
    const mode = this.mode;
    // A pull-out keeps its pass (driving on beside the line after it); anything else ends one.
    const isPullOut = mode.kind !== "drive" && mode.why === "pass";
    if (!isPullOut) {
      this.pass = null;
      this.passShift = 0;
      this.dropRider();
    }
    if (mode.kind === "plan") {
      this.signal = null;
      // A few milliseconds a look: the car stands still while it works the way out.
      const state = mode.planner.step(2000, performance.now() + PLAN_MS);
      if (state === "searching") return HOLD;
      const path = mode.planner.result;
      if (state === "found" && path) {
        if (path.length < 2) {
          this.mode = { kind: "drive" };
          return HOLD;
        }
        const start = { x: this.position.x, z: this.position.z, yaw: this.yaw };
        // A pull-out was signalled for 3 s already (the pass's 合図, right).
        const side = isPullOut ? "right" : sideOf(path, start);
        this.mode = {
          kind: "run",
          runner: new ManoeuvreRunner(path),
          why: mode.why,
          side,
          signalled: isPullOut ? SIGNAL_LEAD : 0,
        };
        return HOLD;
      }
      // No way out round the blockage: back to waiting behind it.
      if (isPullOut) {
        this.mode = { kind: "drive" };
        this.pass = null;
        this.passShift = 0;
        return HOLD;
      }
      // No way found: count it as a failed go and back off to look again from elsewhere.
      this.failAttempt();
      if (this.gaveUp) return HOLD;
      this.startBackOff(world, route);
      return HOLD;
    }
    if (mode.kind !== "run") return HOLD;
    const runner = mode.runner;
    this.signal = mode.side;
    // 後退灯 from when it is about to reverse (施行令 第21条: その行為をしようとするとき).
    this.reversing = runner.gear < 0;
    // Before moving off: 合図 for 3 s (施行令 第21条), and only when nobody's normal way is disturbed
    // (第25条の2第1項: 横断・転回・後退). The same look before each stretch in reverse.
    if (runner.isStretchStart) {
      if (mode.signalled < SIGNAL_LEAD) {
        mode.signalled += dt;
        return HOLD;
      }
      const isReverse = runner.gear < 0;
      const isFirst = mode.signalled < SIGNAL_LEAD + dt * 1.5;
      if ((isReverse || isFirst) && this.disturbs(runner.remainingPoses(), world)) return HOLD;
    }
    mode.signalled += dt;
    const pose = { x: this.position.x, z: this.position.z, yaw: this.yaw };
    const step = runner.update(dt, pose, this.speed);
    if (step.done) {
      this.mode = { kind: "drive" };
      this.lateral = null;
      this.joinEnd = isPullOut ? 0 : this.at + JOIN_M;
      this.watch.reset(this.position);
      return { ...HOLD, brake: 0, brakeOnly: true, throttle: 0.1 };
    }
    if (step.lost) {
      this.startPlanning(world, route, mode.why);
      return HOLD;
    }
    // Someone moved into the next few metres (the fixed colliders were checked by the plan).
    const near = this.near(world);
    const isBlocked = runner
      .remainingPoses()
      .slice(2, 14)
      .some((p) => near.some((o) => touches(p.x, p.z, p.yaw, o)));
    if (isBlocked && !step.atCusp) return HOLD;
    const pace = Math.max(1.2, Math.abs(this.speed));
    if (this.isCutAcross(runner.remainingPoses(), (t) => pace * t, world)) return HOLD;
    const input = manoeuvrePedals(step.want, this.speed, step.steer);
    this.reversing = step.gear < 0 || this.speed < -0.1;
    // Stuck on the way: going forward, back off; in reverse, look for another way from here.
    if (this.watch.update(dt, this.position, isPushing(input))) {
      this.failAttempt();
      if (this.gaveUp) return HOLD;
      if (step.gear > 0) this.startBackOff(world, route);
      else this.startPlanning(world, route, "stuck");
      return HOLD;
    }
    return input;
  }

  /** isCutAcross for the first metres in the lane, still picking up speed. */
  private isCutAcrossJoining(route: Route, world: DriveWorld): boolean {
    const poses: Pose[] = [{ x: this.position.x, z: this.position.z, yaw: this.yaw }];
    const start = this.pathAt(route, this.at);
    for (let d = 0.5; d <= JOIN_M && this.at + d < route.length; d += 0.5) {
      const p = this.pathAt(route, this.at + d);
      const next = this.pathAt(route, this.at + d + 0.5);
      const share = Math.max(0, 1 - d / 5);
      const x = p.x + (this.position.x - start.x) * share;
      const z = p.z + (this.position.z - start.z) * share;
      poses.push({ x, z, yaw: Math.atan2(next.x - p.x, next.z - p.z) });
    }
    const v = Math.abs(this.speed);
    return this.isCutAcross(poses, (t) => v * t + (ACCEL / 2) * t * t, world);
  }
  /** Route distance up to which it still joins the lane after a manoeuvre (JOIN_M). */
  private joinEnd = 0;

  /**
   * Whether a moving vehicle, going on as it goes, would meet the car on its way along `poses` (`gone`: how
   * far it is after t seconds) but not if it stood: then it lets it by, as the look before moving
   * off does (disturbs, 第25条の2第1項). Why (西新宿 35.6908,139.6817, 2026-12): that look
   * was the only one at moving traffic; 3–5 s later a car came round out of the side street, each
   * first saw the other 3 m off, and they met at 5–8 km/h. Why not hold for one it would not get out of the
   * way of by standing: it is in its way already, and going on is the way out.
   */
  private isCutAcross(poses: readonly Pose[], gone: (t: number) => number, world: DriveWorld): boolean {
    const others = (world.vehicles ?? []).filter((o) => {
      const d = o.position.distanceTo(this.position);
      const isMoving = isTraffic(o) && Math.abs(o.speed ?? 0) >= 0.5 && o.heading !== undefined;
      return isMoving && d > 1 && d < CUT_REACH_M && isSameLevel(this.position, o.position);
    });
    if (others.length === 0 || poses.length === 0) return false;
    const later = (o: DriveObstacle, t: number): DriveObstacle => {
      const position = o.position.clone();
      position.x += Math.sin(o.heading!) * (o.speed ?? 0) * t;
      position.z += Math.cos(o.heading!) * (o.speed ?? 0) * t;
      return { ...o, position };
    };
    const { x, z } = this.position;
    const own: Array<{ t: number; pose: Pose }> = [];
    let k = 0;
    let cum = 0;
    for (let t = CUT_STEP_S; t <= CUT_LOOK_S; t += CUT_STEP_S) {
      const to = gone(t);
      while (k < poses.length - 1 && cum < to) {
        cum += Math.hypot(poses[k + 1].x - poses[k].x, poses[k + 1].z - poses[k].z);
        k++;
      }
      own.push({ t, pose: poses[k] });
    }
    return others.some((o) => {
      const isMet = own.some(({ t, pose }) =>
        [0, -CUT_SPARE_S, CUT_SPARE_S].some((spare) =>
          touches(pose.x, pose.z, pose.yaw, later(o, Math.max(0, t + spare))),
        ),
      );
      if (!isMet) return false;
      const isMetStanding = own.some(({ t }) => touches(x, z, this.yaw, later(o, t)));
      return !isMetStanding;
    });
  }

  /**
   * 第25条の2第1項: would reversing or turning here disturb anyone? A vehicle that will be inside the
   * manoeuvre's area (its path + 3 m) within 6 s at its speed, or a person within 1.5 m of it.
   */
  private disturbs(poses: Pose[], world: DriveWorld): boolean {
    if (poses.length === 0) return false;
    const minX = Math.min(...poses.map((p) => p.x)) - 3;
    const maxX = Math.max(...poses.map((p) => p.x)) + 3;
    const minZ = Math.min(...poses.map((p) => p.z)) - 3;
    const maxZ = Math.max(...poses.map((p) => p.z)) + 3;
    const isIn = (x: number, z: number, m = 0) =>
      x > minX - m && x < maxX + m && z > minZ - m && z < maxZ + m;
    const isPersonNear = world.obstacles.some((p) => p.distanceTo(this.position) > 1 && isIn(p.x, p.z, 1.5));
    if (isPersonNear) return true;
    return (world.vehicles ?? []).some((o) => {
      const isItself = o.position.distanceTo(this.position) < 1;
      const v = o.speed ?? 0;
      if (isItself || !isTraffic(o) || Math.abs(v) < 0.5 || o.heading === undefined) return false;
      for (let t = 0; t <= 6; t += 0.5) {
        const x = o.position.x + Math.sin(o.heading) * v * t;
        const z = o.position.z + Math.cos(o.heading) * v * t;
        if (isIn(x, z)) return true;
      }
      return false;
    });
  }
}

/** 合図 for a manoeuvre: the way it turns (a 転回 always right, 施行令 第21条), or the way it moves over. */
type LostWhy = "pavement" | "offLane" | "misaligned" | "offRoad";

/**
 * The car off its lane, as offLane() saw it: the route's segment and lane, how far it was from the
 * driven path (m), its heading against the path's (degrees), its speed (m/s), and which test held.
 */
export type LostAt = {
  segId: number;
  lane: number;
  lanes: number;
  off: number;
  yawErrorDeg: number;
  speed: number;
  isOnPavement: boolean;
  isOff: boolean;
  isMisaligned: boolean;
};

/** The first reason a car is off its lane (offLane), in the order they are asked. */
function lostReason(c: {
  isOnPavement: boolean;
  isOff: boolean;
  isMisaligned: boolean;
  isOffRoad: () => boolean;
}): LostWhy | null {
  if (c.isOnPavement) return "pavement";
  if (c.isOff) return "offLane";
  if (c.isMisaligned) return "misaligned";
  if (c.isOffRoad()) return "offRoad";
  return null;
}

function sideOf(path: readonly PathPose[], start: Pose): "left" | "right" | null {
  const end = path[path.length - 1];
  const turned = wrap(end.yaw - start.yaw);
  if (Math.abs(turned) > 2.3) return "right";
  if (Math.abs(turned) > 0.35) return turned > 0 ? "left" : "right";
  const lateral = (end.x - start.x) * Math.cos(start.yaw) - (end.z - start.z) * Math.sin(start.yaw);
  if (Math.abs(lateral) < 0.5) return null;
  return lateral > 0 ? "left" : "right";
}

/**
 * Whether the car's body at a chassis-centre pose (with 15 cm to spare) touches a road user: a
 * vehicle as a box along its heading, a person as a 0.4 m disc.
 */
function touches(x: number, z: number, yaw: number, o: DriveObstacle): boolean {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const dx = o.position.x - x;
  const dz = o.position.z - z;
  if (dx * dx + dz * dz > 64) return false;
  const along = dx * fx + dz * fz;
  const across = dx * fz - dz * fx;
  if (o.kind === "person" || o.heading === undefined) {
    const r = o.kind === "person" ? 0.4 : 1.2;
    return Math.abs(along) < HALF_LENGTH + 0.15 + r && Math.abs(across) < HALF_WIDTH + 0.15 + r;
  }
  // Two boxes: separated along one of the four axes (SAT).
  const half = o.halfLength ?? 2.25;
  const gx = Math.sin(o.heading);
  const gz = Math.cos(o.heading);
  const axes: Array<[number, number]> = [
    [fx, fz],
    [fz, -fx],
    [gx, gz],
    [gz, -gx],
  ];
  return axes.every(([ax, az]) => {
    const reachA =
      (HALF_LENGTH + 0.15) * Math.abs(ax * fx + az * fz) + (HALF_WIDTH + 0.15) * Math.abs(ax * fz - az * fx);
    const reachB = half * Math.abs(ax * gx + az * gz) + 0.95 * Math.abs(ax * gz - az * gx);
    return Math.abs(dx * ax + dz * az) < reachA + reachB;
  });
}
