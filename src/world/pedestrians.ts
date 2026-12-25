import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Vector3, type Object3D, type Scene } from "../gpu";
import { log } from "../log";
import { MassiveBody, massContactsFor } from "../physics/massContacts";
import { personKg, VEHICLE_SPECS } from "../physics/masses";
import { retireObject } from "../render/retire";
import {
  BICYCLE_BOX,
  createBicycle,
  disposeBicycle,
  hasBicycleModel,
  holdFootDown,
  mountRider,
  rideBicycle,
  reachFor,
  setBicycleLamps,
  steeredGrip,
  type BicycleModel,
  type BicycleVariant,
} from "./bicycleModel";
import {
  animateHuman,
  createHuman,
  disposeHuman,
  FILM_GRIP,
  poseFilming,
  type HumanColors,
  type HumanModel,
} from "./human";
import type { CrosswalkWalker } from "./crosswalkYield";
import { phasePerMetre } from "./gait";
import { isFemaleId } from "./humanLook";
import type { Segment } from "./roads";
import { isRiderComing, riderComingReach, type SidewalkNetwork, type Walk } from "./sidewalks";
import {
  PAVEMENT_BICYCLE_ACCEL,
  PAVEMENT_BICYCLE_KERB_MARGIN,
  PAVEMENT_BICYCLE_KERBWARD,
  PAVEMENT_BICYCLE_LOOK_AHEAD,
  PAVEMENT_BICYCLE_LOOK_SIDE,
  PAVEMENT_BICYCLE_PAINTS,
  PAVEMENT_BICYCLE_PUSH_SIDE,
  PAVEMENT_BICYCLE_SLOW,
  PAVEMENT_BICYCLE_SPEED,
  PAVEMENT_BICYCLE_SPORT_SHARE,
  PAVEMENT_BICYCLE_STOP_AHEAD,
  PAVEMENT_BICYCLE_WAIT_S,
  STROLLER_DODGE_SPEED,
  STROLLER_DODGE_TURN,
  STROLLER_KG,
  STROLLER_PACE,
  STROLLER_PACE_STEP,
  STROLLER_REGRIP_S,
} from "./streetLifeAssumptions";
import {
  createStroller,
  FRONT_WHEEL_RADIUS,
  hasStrollerModel,
  PUSH_HAND_X,
  pushHand,
  REAR_WHEEL_RADIUS,
  STROLLER_BOX,
  strollerReach,
  type StrollerModel,
} from "./strollerModel";

export type PedestrianProfile = {
  id: number;
  name: string;
  age: string;
  role: string;
  mood: string;
};

export type Pedestrian = {
  profile: PedestrianProfile;
  object: Group;
  model: HumanModel;
  heading: number;
  speed: number;
  phase: number;
  state: "walk" | "talk" | "fallen" | "dodge" | "injured" | "film";
  stateTime: number;
  /** While filming: stateTime at which the phone is back down (then they walk on). */
  filmFor: number;
  /** The phone held up while filming (a child of the body), or null. */
  phone: Object3D | null;
  body: RAPIER.RigidBody | null;
  groundCheck: number;
  /** On the pavement network; null for people wandering a plaza or park. */
  walk: Walk | null;
  /** Seconds spent held at a kerb they were not meant to step off. */
  blocked: number;
  /** Body mass from age, sex and height, and motion for the collisions (massContacts). */
  mass: MassiveBody;
  /** The stroller they push (strollerModel.ts), or none. Optional, so a bare person is still one. */
  stroller?: StrollerRide;
  /**
   * The bicycle they ride on a 普通自転車歩道通行可 pavement or push elsewhere (bicycleModel.ts), or
   * none. While they have it, `object` is a group of its own holding the person and the bike.
   */
  bike?: PavementBike;
  /**
   * Seconds stood on end for a body just ahead: a roadway rider's (PR B3) or, by the same rule, a
   * car's (Pedestrians.carBodies; the name kept for the traces and the riders that read it). Absent:
   * never.
   */
  riderWaitS?: number;
  /**
   * Standing at a kerb for a red walk light this frame (their walk said wait, `byLight`), though their
   * pace is a walk's: the roadway riders take them as standing (PR B3).
   */
  isWaitingForLight?: boolean;
  /**
   * Waiting at a kerb to cross with no red light holding them this frame (for a car or a rider
   * coming: their walk said wait, not `byLight`): the roadway riders take them as about to cross
   * (第38条第1項「横断しようとする歩行者」, PR B3, round 8).
   */
  isWaitingToCross?: boolean;
  /**
   * Seconds on end they have not moved (update(), whatever held them: PR B3, round 8). The roadway
   * riders go by how they move, not by their state and pace (walkersOf).
   */
  stillS?: number;
};

/**
 * A body people on foot keep clear of: a roadway rider's (PR B3) or a car's (Pedestrians.carBodies).
 * Centre, heading (rad), half length and width (m), speed (m/s).
 */
export type RiderBox = { x: number; z: number; yaw: number; half: number; halfWidth: number; speed: number };

/**
 * How near (m) the edge of someone's body may come to a roadway rider's or a car's body along their
 * next steps before they stand, and how far ahead along their way they look (m).
 */
const RIDER_KEEP_M = 0.25;
const RIDER_LOOK_M = 1.2;
/**
 * After standing this long (s) for a rider or a car that does not move off (a red light, its dead-end
 * halt, a car left standing on the crossing), they turn back along their street, as someone who finds
 * the way blocked does.
 */
const RIDER_WAIT_TURN_S = 8;
/** No one appears within this (m) of a roadway rider's body (fill()). */
const RIDER_SPAWN_KEEP_M = 6;
/** The least gap (m) someone walking leaves between their body and a rider's or a car's box (keptOffBodies). */
const RIDER_TOUCH_KEEP_M = 0.02;
/** Moving less than this (m) over one update counts as not moving (Pedestrian.stillS). */
const STILL_MOVE_M = 0.002;

/**
 * A bicycle on the pavement (PR P1, design §3.8). Its rider is a pedestrian: on a JARTIC 81 stretch
 * (普通自転車歩道通行可, 道路交通法 第63条の4第1項第1号) they ride it at 徐行 nearer the carriageway and
 * stop for people on foot (第2項); anywhere else they get off and push it, and are a walker again
 * (第2条第3項第2号).
 */
export type PavementBike = {
  model: BicycleModel;
  /**
   * ride: on the saddle (the bike at the group's origin, the person under its tilt). push: walking
   * with it on their right, a hand on the handlebar (the person at the origin). down: lying where it
   * fell in the scene, out of their hands (the car hurt them; knockDown).
   */
  mode: "ride" | "push" | "down";
  /** The street and side (`seg.id:side`) the mode was last decided for ("" with no walk). */
  decidedFor: string;
  /** Riding speed now (m/s): up at PAVEMENT_BICYCLE_ACCEL, down at once (徐行 can stop at once). */
  speed: number;
  /** Slowing behind someone on foot, until they are half a metre past the look-ahead (hysteresis). */
  slowing: boolean;
  /** Seconds stopped on end behind someone standing (talking, filming, down): over WAIT_S they push. */
  waitS: number;
  /** Seconds under 0.3 m/s on end: the left foot goes down after a moment. */
  stillS: number;
  /** Last frame's heading, for the steering. */
  lastHeading: number;
  /** Whether its lamps are lit (Pedestrians.lampsLit). */
  lit: boolean;
  /** The bike's two ends on the ground (world), kept up to date: for obstaclePoints. */
  ends: [Vector3, Vector3];
  /** Pushing, which side of them it goes (their −X right or +X left): away from the carriageway. */
  pushSide: 1 | -1;
};

/** Someone hurt who was not walking in the crowd (Pedestrians.addCasualty): a roadway rider hit (PR B2). */
export type Casualty = {
  /** Where they lie (world, on the ground) and the way they faced (rad). */
  at: Vector3;
  heading: number;
  colors: HumanColors;
  /** Their profile (profileFor: the name the toast and the incident show) and looks: the rider's own number. */
  profileId: number;
  /** The person as they were, at height 1, handed over (out of the bike it rode); absent: made from `colors`. */
  human?: HumanModel;
  /** The bike they rode, handed over to lie beside them (moved into the scene); absent: none. */
  bike?: BicycleModel;
};

/** A stroller in someone's hands, or left standing while they are down. */
export type StrollerRide = {
  model: StrollerModel;
  /** In the hands (a child of the person's root) or standing on its own in the scene. */
  held: boolean;
  /** Its centre on the ground (world), kept up to date each frame: for obstaclePoints. */
  centre: Vector3;
  /** Seconds into the last step to its handle after getting up (−1: not there yet, or not doing that). */
  regrip: number;
  /** Where the person stood (world) and their heading when that last step began. */
  from: Vector3;
  fromYaw: number;
  /**
   * The heading they are turning toward at STROLLER_DODGE_TURN off the pavement network (a dodge, a
   * wanderer's turn at a wall), or null. Others turn at once; a stroller would spin round in a frame.
   */
  turnTo: number | null;
  /** Last frame's heading, for the casters' swivel. */
  lastHeading: number;
  /** The standing stroller's own kinematic body (left standing and near), or null. */
  stand: RAPIER.RigidBody | null;
  /** Its mass while it stands on its own (no owner: a blow on it books nothing). */
  standMass: MassiveBody;
};

const FAMILY = [
  "佐藤",
  "鈴木",
  "高橋",
  "田中",
  "伊藤",
  "渡辺",
  "山本",
  "中村",
  "小林",
  "加藤",
  "吉田",
  "山田",
  "松本",
  "井上",
  "木村",
  "林",
  "清水",
  "斎藤",
];
const GIVEN = [
  "さくら",
  "健太",
  "美咲",
  "翔",
  "陽菜",
  "大輝",
  "結衣",
  "蓮",
  "葵",
  "悠斗",
  "花子",
  "誠",
  "真由美",
  "亮",
  "千尋",
  "勇気",
  "あおい",
  "修",
];
const AGES = ["10代", "20代", "30代", "40代", "50代", "60代", "70代"];
/**
 * Age bands who may push a stroller: 4 of the 7 (parents and grandparents; no teenager, and 50代 and
 * 70代 left out as rarer). Assumed, as the design §3.9; the age and the role go into the conversation.
 */
const STROLLER_AGES = new Set(["20代", "30代", "40代", "60代"]);
/** The role someone pushing a stroller talks as (in place of profileFor's). */
export const STROLLER_ROLE = "ベビーカーで子どもと散歩中の人";
/** Salt of the id hash that picks who pushes a stroller (strollerHash). */
const STROLLER_SALT = 0x5f3759df;
/** Salts of the id hashes that pick who rides a pavement bicycle, its variant and its paint. */
const RIDER_SALT = 0x2545f491;
const VARIANT_SALT = 0x9e3779b9;
const PAINT_SALT = 0x7feb352d;

/**
 * A number in [0, 1) from a person's id, for picking who pushes a stroller: murmur3's finaliser.
 * Why not profileFor's multiplicative hash with another salt: consecutive ids step its values by a
 * constant, so with a salt next to the age's (h(3)) the pick would follow the age band.
 * Why a hash of the id and not Pedestrians' spawnSeed: drawing from that sequence would move every
 * later spawn's spot (and the tests pinning them).
 */
export function strollerHash(id: number): number {
  return idHash(id, STROLLER_SALT);
}

/** A number in [0, 1) from a person's id and a salt: murmur3's finaliser (strollerHash says why). */
function idHash(id: number, salt: number): number {
  let h = (id ^ salt) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 2 ** 32;
}

/**
 * Whether the person with this id pushes a stroller at a share of the crowd (strollerShare.ts): of the
 * age bands in STROLLER_AGES, with the hash under share × 7 / 4, so that over all ages the share is
 * the one asked (the age gate keeps 4 of 7). The cap on how many at once is the caller's.
 */
export function picksStroller(id: number, share: number): boolean {
  if (share <= 0) return false;
  const isOfAge = STROLLER_AGES.has(profileFor(id).age);
  if (!isOfAge) return false;
  return strollerHash(id) < (share * AGES.length) / STROLLER_AGES.size;
}

/** A number in [0, 1) from a person's id for picking who rides a pavement bicycle (as strollerHash). */
export function riderHash(id: number): number {
  return idHash(id, RIDER_SALT);
}

/** JARTIC 81: 普通自転車歩道通行可. */
const BIKE_ON_PAVEMENT = 81;

/**
 * Whether a street carries JARTIC 81 普通自転車歩道通行可 on either side (all day in the data, so read
 * as always on). Which pavement: ridesOn.
 */
export function allowsPavementCycling(seg: Segment): boolean {
  return seg.rules.some((r) => r.code === BIKE_ON_PAVEMENT);
}

/**
 * Whether someone walking this line may ride a bicycle on it: 81 on the side they walk (`side` as
 * Walk.side; a rule without a side covers both, a one-sided JARTIC row gives one), and a line
 * outside the carriageway (a pavement), not the edge of a street without one.
 */
export function ridesOn(seg: Segment, side: 1 | -1, lateral: number): boolean {
  const isOnPavement = lateral > seg.line.width / 2;
  const coversSide = seg.rules.some(
    (r) => r.code === BIKE_ON_PAVEMENT && (r.side === undefined || r.side === side),
  );
  return isOnPavement && coversSide;
}

/**
 * A pavement cyclist's line from the walkers' (both from the centreline): KERBWARD nearer the
 * carriageway (第63条の4第2項「歩道の中央から車道寄りの部分」), never inside the carriageway's half
 * width + KERB_MARGIN, and never further out than the walkers' line.
 */
export function riderLine(seg: Segment, walkLateral: number): number {
  const kerb = seg.line.width / 2 + PAVEMENT_BICYCLE_KERB_MARGIN.value;
  return Math.min(walkLateral, Math.max(kerb, walkLateral - PAVEMENT_BICYCLE_KERBWARD.value));
}
const ROLES = [
  "会社員",
  "大学生",
  "観光で来た人",
  "近所に住む人",
  "カフェの店員",
  "ジョギング中の人",
  "散歩中の人",
  "配達の途中の人",
  "お店の店主",
  "高校生",
  "仕事帰りの人",
  "旅行で来た外国出身の人",
];
const MOODS = [
  "明るくて話好き",
  "落ち着いていて丁寧",
  "ちょっと急いでいる",
  "のんびり屋",
  "物知りで少し自慢げ",
  "人見知りだけど親切",
];

// Filming the player's car with a phone (state "film").
const FILM_RAISE = 0.6; // seconds to get the phone out and up
const FILM_LOWER = 0.5; // seconds to put it away
const FILM_TRACK = 2.6; // rad/s: turning on the spot to keep the car in frame
const FILM_LOST = 120; // m: the car is gone, so they stop
// Sight lines: one ray per this many metres; two closed samples in a row are a building.
const SIGHT_STEP = 2.5;

// Someone shoved hard enough falls (and a car's blow throws them): above this speed (m/s) of the
// push they cannot keep their feet. Assumed, about a brisk step.
const BOWLED = 1.5;
// Knocked down, they are on the ground this many seconds later; a hurt cyclist's bike lies this far (m)
// to the side of them.
const FALL_S = 0.4;
const BIKE_ASIDE_M = 0.5;
// A body sliding and tumbling on asphalt slows at about 0.6 g (assumed; throw-distance studies use
// 0.5–0.8).
const BODY_GRIP = 0.6 * 9.81;

/**
 * Yaw inertia (kg·m²) of someone pushing a stroller, for the blows: large enough that a blow anywhere
 * on the pair moves the whole mass and turns nothing, so a hit on the stroller is a hit on the person
 * pushing it (the user's decision, design §3.9). Pedestrians never spin from a blow anyway (slide()
 * reads only the velocity), so this value only sets the mass the car meets.
 * Why not the pair's own inertia about the feet (kg × 0.025 + 15 kg × 0.76² ≈ 10): a car at 8 km/h
 * hitting the side of a stroller pushed across its path, the person outside it, gave the person a Δv
 * of 1.3 km/h (the lever of 0.76 m makes the mass met about 15 kg), under HURT_KMH, so no accident;
 * tests/strollers.test.ts has that case.
 */
const PUSHER_YAW_INERTIA = 1e6;

/** The mass of someone pushing a stroller: theirs and the stroller's with the child (STROLLER_KG). */
function pusherMass(kg: number): MassiveBody {
  return carrierMass(kg + STROLLER_KG.value);
}

/**
 * The mass of someone with a stroller or a bicycle in hand: both together, with PUSHER_YAW_INERTIA so
 * a blow on the stroller or the bike is a blow on them (its lever turns nothing).
 */
function carrierMass(kg: number): MassiveBody {
  return new MassiveBody(kg, PUSHER_YAW_INERTIA, BODY_GRIP, "person");
}

/** The pavement bicycle's own mass (masses.ts: a steel ママチャリ with its basket, assumed). */
const BIKE_KG = VEHICLE_SPECS.bicycle.curbKg;
/** Under this speed (m/s) for this long (s) a rider puts the left foot down. */
const FOOT_DOWN_MPS = 0.3;
const FOOT_DOWN_AFTER_S = 0.25;
/** The most the handlebar turns (rad) on the pavement. */
const MAX_STEER = 0.5;
/** Half the bike's length (m), for its ends in obstaclePoints. */
const BIKE_HALF_LENGTH = BICYCLE_BOX.length / 2;
/** Faster than this (m/s) along a rider's way, someone ahead walks the same way (yieldPace keeps to their pace). */
const SAME_WAY_MPS = 0.3;
/** A PavementBike.decidedFor no walk ever gives (`seg.id:side` or ""): the next frame decides again. */
const STALE_DECISION = "stale";

const SPAWN_MIN = 30;
const SPAWN_MAX = 180;
const DESPAWN = 230;
const BODY_RADIUS = 70;
// Within this (m) of the stroller's handle, someone getting it back steps to it rather than walks.
const REGRIP_REACH = 0.3;
// Thinning a crowd over its target (trimToCrowd): wait this long over it, then one person a second.
const TRIM_DELAY_S = 10;
const TRIM_INTERVAL_S = 1;

/**
 * Body mass (kg) of the person with this id: their age band and sex (a girl's or a boy's given name:
 * GIVEN alternates them) at the 国民健康・栄養調査 means, scaled to their height (masses.ts).
 */
export function pedestrianKg(id: number, heightScale: number): number {
  const h = (n: number) => Math.abs(Math.imul(id + 1, 2654435761 + n * 97) >>> 0);
  return personKg(AGES[h(3) % AGES.length], isFemalePedestrian(id), heightScale);
}

/** Whether the person with this id has a girl's given name (GIVEN alternates girls' and boys'). */
export function isFemalePedestrian(id: number): boolean {
  return isFemaleId(id);
}

/** Deterministic profile from an id so the same NPC always has the same name and personality. */
export function profileFor(id: number): PedestrianProfile {
  const h = (n: number) => Math.abs(Math.imul(id + 1, 2654435761 + n * 97) >>> 0);
  return {
    id,
    name: `${FAMILY[h(1) % FAMILY.length]} ${GIVEN[h(2) % GIVEN.length]}`,
    age: AGES[h(3) % AGES.length],
    role: ROLES[h(4) % ROLES.length],
    mood: MOODS[h(5) % MOODS.length],
  };
}

const SHIRTS = [
  0xd94f45, 0x3d6fd9, 0xf2c14e, 0x4caf7a, 0xeeeeee, 0x333842, 0x9c5fd1, 0xf08bb0, 0x5aa9c9, 0xc98a4b,
];
const PANTS = [0x2b3445, 0x1e1e22, 0x5b4b3a, 0x7a8696, 0x3f5e3a];
const HAIR = [0x1a1410, 0x3b2a1f, 0x6b4a2f, 0x888888, 0xb08a5a];
const SKIN = [0xf1c9a5, 0xe0ac86, 0xc68b62];

/**
 * A person's colours from their id, as the crowd draws them: the roadway riders (bicycles.ts) dress
 * from the same lists. A hash of the id, not a draw: nothing else moves.
 */
export function humanColorsFor(id: number): HumanColors {
  const pick = <T>(arr: T[], salt: number) => arr[Math.abs(Math.imul(id, 31 + salt)) % arr.length];
  return {
    shirt: pick(SHIRTS, 1),
    pants: pick(PANTS, 2),
    skin: pick(SKIN, 3),
    hair: pick(HAIR, 4),
    umbrella: pick([0x223355, 0xaa2233, 0x226644, 0xeeeeee], 5),
  };
}

/**
 * Street crowd around the player. Most walk the pavements of the road network and cross at
 * crosswalks with the signals (SidewalkNetwork); people away from any street wander open ground
 * (ray-tested against building colliders). They dodge fast cars, can be bumped (kinematic
 * capsules near the car) and talked to.
 */
export class Pedestrians {
  readonly list: Pedestrian[] = [];
  /** Whether a point is in the camera's view (set by the game each frame). */
  isSeen: (p: Vector3) => boolean = () => false;
  private nextId = 1;
  private spawnSeed = 7;
  raining = false;
  /**
   * Target crowd size; set from the 町丁's densities, the hour and the rain (main.ts, crowdVolume.ts).
   * Over it, fill() adds nobody and trimToCrowd() takes people off out of view.
   */
  crowd = 30;
  /**
   * Whether trimToCrowd() runs. Off under ?traffic=full (main.ts): the perf baselines were taken when
   * people only left beyond DESPAWN, and taking them off sooner would lighten those runs.
   */
  trimsToCrowd = true;
  /** Seconds over the target on end before trimToCrowd() starts (TRIM_DELAY_S; the tests set 0). */
  trimDelayS = TRIM_DELAY_S;
  /** Seconds between two people taken off (TRIM_INTERVAL_S; the tests set 0). */
  trimIntervalS = TRIM_INTERVAL_S;
  /**
   * The share of the people spawned who push a stroller, on a pavement walk (false) or off the streets
   * (true), from the town, the hour and the rain (main.ts, strollerShare.ts). Null: nobody does (the
   * tests, the tools and ?traffic=full keep the crowd as it was). Strollers are part of the crowd, not
   * added to it; someone already pushing one walks on when the share drops (to 0 at night).
   */
  strollerShare: ((offStreet: boolean) => number) | null = null;
  /** The most people pushing a stroller at once (strollerCap: 1 / 2 / 3 by crowdScale). */
  strollerMax = 1;
  /**
   * The chance that someone spawned on a JARTIC 81 pavement rides a bicycle (main.ts,
   * bicycleVolume.ts pavementBicycleShareOfCrowd: the crowd's own hour and rain divided out). Null:
   * nobody does (the tests, the tools and ?traffic=full). Riders are part of the crowd.
   */
  pavementBikeShare: (() => number) | null = null;
  /** The most people with a pavement bicycle at once (pavementBicycleCapAt: by crowdScale and hour). */
  pavementBikeMax = 0;
  /** Bicycle lamps lit (night: 道路交通法 第52条; set by the game). */
  lampsLit = false;
  /**
   * The roadway riders' bodies people walking the street keep clear of (main.ts from Bicycles.list,
   * PR B3); null: none (the tests, ?riders=off). Read once each update.
   */
  roadwayRiders: (() => readonly RiderBox[]) | null = null;
  private riderBoxes: readonly RiderBox[] = [];
  /**
   * The car bodies people on foot keep clear of (main.ts): the player's car (driven or left standing),
   * the robotaxi, the patrols and the traffic standing still. Null: none (the tests, the tools). Read
   * once each update.
   * Why: only the player's car coming fast was looked at (the dodge, and a crossing's isCarClear above
   * 2 m/s), so someone walked on into a car standing on their crossing or their street's edge, or a
   * creeping one, and through it: the player's car was shoved by the person (massContacts) and a
   * pedestrian_bump was logged, the traffic's cars were walked through (the user: "歩行者が車に
   * ぶつかってくる").
   */
  carBodies: (() => readonly RiderBox[]) | null = null;
  /** The riders' bodies and the cars' together: everything someone walking stands for and steps round. */
  private bodyBoxes: readonly RiderBox[] = [];
  /** Seconds the crowd has been over its target on end, and since the last one was taken off. */
  private overS = 0;
  private sinceTrimS = 0;
  private network: SidewalkNetwork | null = null;
  private car = { pos: new Vector3(), speed: 0, forward: new Vector3(0, 0, 1) };

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly groundAt: (x: number, z: number) => number | null,
    private readonly isOpen: (x: number, z: number, groundY: number) => boolean,
  ) {
    this.contacts = massContactsFor(world);
  }
  private readonly contacts: ReturnType<typeof massContactsFor>;

  /** Re-anchoring moved the world: shift everyone by the same rigid transform. */
  transform(offset: (p: Vector3) => Vector3, yawDelta: number): void {
    for (const p of this.list) {
      offset(p.object.position);
      p.heading += yawDelta;
      const ride = p.stroller;
      if (ride) {
        offset(ride.centre);
        offset(ride.from);
        ride.fromYaw += yawDelta;
        ride.lastHeading += yawDelta;
        if (ride.turnTo !== null) ride.turnTo += yawDelta;
        // One left standing is in the scene on its own: it moves with the world too.
        if (!ride.held) {
          offset(ride.model.object.position);
          ride.model.object.rotation.y += yawDelta;
        }
        // Made again where it now stands on the next frame.
        this.dropStand(ride);
        ride.standMass.x = ride.centre.x;
        ride.standMass.z = ride.centre.z;
      }
      const bike = p.bike;
      if (bike) {
        for (const end of bike.ends) offset(end);
        bike.lastHeading += yawDelta;
        // One lying where it fell is in the scene on its own: it moves with the world too.
        if (bike.mode === "down") {
          offset(bike.model.object.position);
          bike.model.object.rotation.y += yawDelta;
        }
      }
      this.dropBody(p);
      // Where they are now, so the next frame's motion is not the jump of the frame itself.
      p.mass.x = p.object.position.x;
      p.mass.z = p.object.position.z;
    }
  }

  /** New road network (area change or re-anchoring): everyone finds their street again. */
  setNetwork(network: SidewalkNetwork | null): void {
    this.network = network;
    for (const p of this.list) {
      p.walk = null;
      // Ride or push is decided again on the new graph, whose segment ids may repeat the old ones'.
      if (p.bike) p.bike.decidedFor = STALE_DECISION;
    }
  }

  /** Pavement polygons arrived: walking lines are chosen again from the next street on. */
  pavementsChanged(): void {
    this.network?.forgetLaterals();
  }

  /** `focus` is where the player is (car or on foot); `car` is used for dodging. */
  update(dt: number, focus: Vector3, car: Vector3, carSpeed: number, carForward: Vector3): void {
    this.car.pos.copy(car);
    this.car.speed = carSpeed;
    this.car.forward.copy(carForward);
    this.riderBoxes = this.roadwayRiders?.() ?? [];
    const carBoxes = this.carBodies?.() ?? [];
    this.bodyBoxes = carBoxes.length > 0 ? [...this.riderBoxes, ...carBoxes] : this.riderBoxes;
    // The crossings' look for riders coming (sidewalks.ts isCarClear).
    if (this.network)
      this.network.riders = this.riderBoxes.map((b) => ({
        pos: new Vector3(b.x, 0, b.z),
        speed: b.speed,
        forward: new Vector3(Math.sin(b.yaw), 0, Math.cos(b.yaw)),
      }));
    this.fill(focus);
    if (this.trimsToCrowd) this.trimToCrowd(focus, dt);
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      const pos = p.object.position;
      const dist = Math.hypot(pos.x - focus.x, pos.z - focus.z);
      // Only out of view (or far beyond it), so nobody vanishes in front of the camera.
      const isGone = dist > DESPAWN + 120 || (dist > DESPAWN && !this.isSeen(pos));
      if (isGone && p.state !== "injured") {
        this.remove(i);
        continue;
      }
      const x0 = pos.x;
      const z0 = pos.z;
      this.step(p, dt, car, carSpeed, carForward);
      // Around the whole step, so every way of being held counts (the kerb, a wall, a rider, a turn).
      // Why not per frame: a walker closing on their line stands every other frame (step()'s 2 cm).
      const isMoving = Math.hypot(pos.x - x0, pos.z - z0) > STILL_MOVE_M;
      p.stillS = isMoving ? 0 : (p.stillS ?? 0) + dt;
      // Their motion for the collisions: from how far they moved this frame (walking, dodging).
      const m = p.mass;
      const isMoved = dt > 0 && !m.shoved;
      m.setMotion(pos.x, pos.z, isMoved ? (pos.x - m.x) / dt : 0, isMoved ? (pos.z - m.z) / dt : 0, 0);
      const isNear = dist < BODY_RADIUS;
      const isDown = p.state === "fallen" || p.state === "injured";
      const wantsBody = isNear && !isDown;
      // The box rides on their body only while the stroller is in their hands; let go of it (or taken
      // back), the body is made again with or without it.
      const wantsBox = p.stroller?.held === true;
      const hasBox = p.body !== null && p.body.numColliders() > 1;
      const isBoxStale = p.stroller !== undefined && hasBox !== wantsBox;
      if (isBoxStale) this.dropBody(p);
      if (wantsBody && !p.body) this.createBody(p);
      else if (!wantsBody) this.dropBody(p);
      p.body?.setNextKinematicTranslation({ x: pos.x, y: pos.y + 0.9, z: pos.z });
      // The stroller's or the bike's box turns with them (the capsule alone is the same either way round).
      if (p.stroller || p.bike) p.body?.setNextKinematicRotation(yawQuaternion(p.heading));
      if (p.stroller) this.updateStandingStroller(p.stroller, isNear, dt);
    }
  }

  /**
   * A stroller left standing (they are down, or walking back to it) keeps a body of its own, so it
   * stays an obstacle the car hits and pushes along, upright (the user's decision: a collider, and it
   * does not fall over). Its mass has no owner, so a blow on it books nothing more: the person pushing
   * it already had the accident if there was one, and no harm to the child is shown (main.ts reads
   * only blows whose owner is a person). byCollider names its pusher, so the contact event is not
   * booked as something else either.
   */
  private updateStandingStroller(ride: StrollerRide, isNear: boolean, dt: number): void {
    const wantsStand = !ride.held && isNear;
    if (!wantsStand) {
      this.dropStand(ride);
      return;
    }
    const o = ride.model.object;
    const m = ride.standMass;
    // Pushed by a car: it rolls on along the blow, slowing, never into a building, still upright.
    if (m.shoved) {
      const nx = o.position.x + m.vx * dt;
      const nz = o.position.z + m.vz * dt;
      const g = this.groundAt(nx, nz);
      const isFree = g !== null && this.isOpen(nx, nz, g);
      if (isFree) o.position.set(nx, g, nz);
      else {
        m.vx = 0;
        m.vz = 0;
      }
      m.slow(dt);
      this.placeStandingCentre(ride);
    }
    m.setMotion(ride.centre.x, ride.centre.z, 0, 0, 0);
    if (!ride.stand) ride.stand = this.createStand(ride);
    ride.stand.setNextKinematicTranslation({
      x: ride.centre.x,
      y: o.position.y + STROLLER_BOX.halfHeight,
      z: ride.centre.z,
    });
    ride.stand.setNextKinematicRotation(yawQuaternion(o.rotation.y));
  }

  private createStand(ride: StrollerRide): RAPIER.RigidBody {
    const o = ride.model.object;
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(ride.centre.x, o.position.y + STROLLER_BOX.halfHeight, ride.centre.z)
        .setRotation(yawQuaternion(o.rotation.y)),
    );
    const box = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(
        STROLLER_BOX.halfWidth,
        STROLLER_BOX.halfHeight,
        STROLLER_BOX.halfLength,
      ).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      body,
    );
    this.contacts.add(box, ride.standMass);
    return body;
  }

  private dropStand(ride: StrollerRide): void {
    if (!ride.stand) return;
    for (let i = 0; i < ride.stand.numColliders(); i++) this.contacts.remove(ride.stand.collider(i));
    this.world.removeRigidBody(ride.stand);
    ride.stand = null;
  }

  /** A standing stroller's centre (world) from where it stands and its yaw. */
  private placeStandingCentre(ride: StrollerRide): void {
    const o = ride.model.object;
    const yaw = o.rotation.y;
    ride.centre.set(
      o.position.x + Math.sin(yaw) * STROLLER_BOX.centreZ,
      o.position.y,
      o.position.z + Math.cos(yaw) * STROLLER_BOX.centreZ,
    );
  }

  /** How many push a stroller now. */
  strollers(): number {
    return this.list.reduce((n, p) => n + (p.stroller ? 1 : 0), 0);
  }

  /** How many have a pavement bicycle now (riding it, pushing it, or hurt beside it). */
  pavementBikes(): number {
    return this.list.reduce((n, p) => n + (p.bike ? 1 : 0), 0);
  }

  /** How many ride a pavement bicycle now. */
  pavementRiders(): number {
    return this.list.reduce((n, p) => n + (p.bike?.mode === "ride" ? 1 : 0), 0);
  }

  /**
   * The people crossing a street or waiting at its kerb to, within `reach` (m) of `near`, for 第38条
   * (crosswalkYield.ts): the rule on the player's car and the self-driving one. Someone held by a red
   * walk light is not waiting for the cars.
   */
  crosswalkWalkers(near: Vector3, reach: number): CrosswalkWalker[] {
    const out: CrosswalkWalker[] = [];
    for (const p of this.list) {
      const leg = p.walk?.leg;
      if (p.state !== "walk" || !leg || p.isWaitingForLight) continue;
      const isWaiting = p.isWaitingToCross === true;
      if (!isWaiting && leg.i !== leg.crossTo) continue;
      const { position } = p.object;
      if (Math.hypot(position.x - near.x, position.z - near.z) > reach) continue;
      out.push({
        key: p,
        position,
        forward: new Vector3(Math.sin(p.heading), 0, Math.cos(p.heading)),
        state: isWaiting ? "waiting" : "crossing",
      });
    }
    return out;
  }

  /**
   * Where the autopilot and the robotaxi must not drive (TaxiWorld.obstacles): everyone's feet, and the
   * centre of each stroller (0.8 m in front of whoever pushes it, or where it was left standing).
   * People talking are left out, as before (the player stands with them), unless `isTalkingToo`: a car
   * backing up stops for them as well (main.ts, traffic.people).
   */
  obstaclePoints(isTalkingToo = false): Vector3[] {
    const points: Vector3[] = [];
    for (const p of this.list) {
      if (p.state === "talk" && !isTalkingToo) continue;
      points.push(p.object.position);
      if (p.stroller) points.push(p.stroller.centre);
      // A bike is 1.85 m long: its wheels reach most of a metre beyond its middle either way.
      if (p.bike) points.push(...p.bike.ends);
    }
    return points;
  }

  /** Closest pedestrian within range of a point, for the talk prompt. */
  nearest(point: Vector3, range: number): Pedestrian | null {
    let best: Pedestrian | null = null;
    let bestD = range;
    for (const p of this.list) {
      if (p.state === "fallen" || p.state === "injured") continue;
      const d = p.object.position.distanceTo(point);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  /**
   * People who can see `point` from where they stand: within `range`, on their feet and not busy
   * (talking, dodging, hurt), with no building in between. Nearest first. Those already filming
   * count (they film on).
   */
  witnessesOf(point: Vector3, range: number): Pedestrian[] {
    const isFree = (p: Pedestrian) => p.state === "walk" || p.state === "film";
    return this.list
      .filter((p) => isFree(p) && p.object.position.distanceTo(point) <= range)
      .filter((p) => this.hasSightLine(p.object.position, point))
      .toSorted((a, b) => a.object.position.distanceTo(point) - b.object.position.distanceTo(point));
  }

  /**
   * People walking across the carriageway in front of the car, within `range` metres ahead and a
   * lane or so either side: those a stopped car is letting cross (SocialFeed.maybePraise). Only
   * a crossing leg of the walk may step onto the carriageway, so being on it means crossing.
   */
  crossingAhead(car: Vector3, forward: Vector3, range: number): Pedestrian[] {
    const network = this.network;
    if (!network) return [];
    return this.list.filter((p) => {
      const pos = p.object.position;
      const dx = pos.x - car.x;
      const dz = pos.z - car.z;
      const ahead = dx * forward.x + dz * forward.z;
      const side = Math.abs(dx * forward.z - dz * forward.x);
      const isInFront = ahead > 1 && ahead < range && side < 4;
      return p.state === "walk" && isInFront && network.isRoadway(pos.x, pos.z);
    });
  }

  /**
   * Stop, turn to the car and film it for `seconds` (raising and lowering the phone included),
   * then walk on. Someone already filming just keeps at it for longer; `makePhone` is only called
   * for a new filmer. Returns whether this person started filming now.
   */
  startFilming(p: Pedestrian, seconds: number, makePhone: () => Object3D): boolean {
    if (p.state === "film") {
      p.filmFor = Math.max(p.filmFor, p.stateTime + seconds);
      return false;
    }
    if (!this.canFilm(p)) return false;
    p.state = "film";
    p.stateTime = 0;
    p.filmFor = Math.max(FILM_RAISE + FILM_LOWER, seconds);
    p.phone = makePhone();
    return true;
  }

  /**
   * Whether someone could start filming now: walking, with their hands free (not pushing a stroller).
   * WitnessPhones picks its filmers from these, so a violation seen only by a pusher still gets none
   * rather than a plan that films nothing.
   */
  canFilm(p: Pedestrian): boolean {
    return p.state === "walk" && !p.stroller && !p.bike;
  }

  /** Puts the phone away at once (dodging, being talked to, done). */
  stopFilming(p: Pedestrian): void {
    if (p.phone) retireObject(p.phone);
    p.phone = null;
    if (p.state !== "film") return;
    p.state = "walk";
    p.stateTime = 0;
  }

  /** How many are filming now. */
  filming(): number {
    return this.list.reduce((n, p) => n + (p.state === "film" ? 1 : 0), 0);
  }

  /**
   * Whether nothing big stands between a person (eye height) and a point. Samples the ground
   * every SIGHT_STEP metres with the same open-ground test the crowd walks by; one closed sample
   * is a parked car, a bus stop or a tree, two in a row (5 m and more) are a building.
   * Why not a ray between the two points: the colliders only know buildings as roofed volumes
   * hit from above, and isOpen already answers that for the pavements.
   */
  /**
   * An exact eye-to-point test through the solid world, set by the game (a ray through the building
   * and landmark colliders). Why preferred: the open-ground sampling below sees through walls that
   * have no roof, such as the landmarks' footprints.
   */
  lineOfSight: ((from: Vector3, to: Vector3) => boolean) | null = null;

  private hasSightLine(from: Vector3, to: Vector3): boolean {
    if (this.lineOfSight) return this.lineOfSight(from, to);
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const dist = Math.hypot(dx, dz);
    // Skip the person's own spot and the last metres round the subject (the car itself).
    let closed = 0;
    for (let s = 1; s < dist - 3; s += SIGHT_STEP) {
      const x = from.x + (dx / dist) * s;
      const z = from.z + (dz / dist) * s;
      const g = this.groundAt(x, z);
      const isClosed = g !== null && !this.isOpen(x, z, g);
      closed = isClosed ? closed + 1 : 0;
      if (closed >= 2) return false;
    }
    return true;
  }

  /**
   * Was this collider one of ours (the capsule, or the box of the stroller they push)? main.ts skips
   * the contact events of people (their blows are judged from massContacts), so a stroller's box must
   * answer here too, or a hit on it would be booked again as a hit on something else.
   */
  byCollider(handle: number): Pedestrian | null {
    const isOurs = (body: RAPIER.RigidBody) => {
      for (let i = 0; i < body.numColliders(); i++) if (body.collider(i).handle === handle) return true;
      return false;
    };
    // A stroller standing on its own names the person it belongs to (its blows book nothing).
    const isTheirs = (p: Pedestrian) =>
      (p.body !== null && isOurs(p.body)) || (p.stroller?.stand ? isOurs(p.stroller.stand) : false);
    return this.list.find(isTheirs) ?? null;
  }

  /**
   * Carried by a push: along its velocity, slowing on the ground, never into a building (the slide
   * stops at the wall), following the ground's height.
   */
  private slide(p: Pedestrian, dt: number): void {
    const m = p.mass;
    const pos = p.object.position;
    const nx = pos.x + m.vx * dt;
    const nz = pos.z + m.vz * dt;
    const g = this.groundAt(nx, nz);
    const isFree = g !== null && this.isOpen(nx, nz, g);
    if (!isFree) {
      m.vx = 0;
      m.vz = 0;
    } else {
      pos.set(nx, g, nz);
    }
    m.slow(dt);
  }

  /** Hit by a car: falls and stays down until the ambulance takes them (道路交通法 第72条). */
  knockDown(p: Pedestrian): void {
    if (p.state === "injured") return;
    p.state = "injured";
    p.stateTime = 0;
    this.dropBody(p);
    if (p.bike) this.leaveBike(p, p.bike);
    if (!p.stroller) return;
    // A hit on the stroller or on them is an injury to the one pushing it (the user's decision): the
    // stroller stays standing and no harm to the child is shown.
    this.leaveStroller(p);
    // The blow's numbers as the `accident` line of the same blow rounds them (main.ts kmh1 and
    // otherMassKg), so the two lines join on them as well as on their order.
    // Why not an otherRef on `accident`: that is main.ts's blow loop, outside what this change touches.
    const blow = p.mass.impact;
    log("stroller_pusher_injured", {
      pedestrianId: p.profile.id,
      otherDeltaVKmh: Math.round(blow.dvOther * 36) / 10,
      otherMassKg: Math.round(blow.otherKg),
    });
  }

  /**
   * Someone hurt who was not walking in the crowd: a roadway rider the player's car hit (bicycles.ts
   * hurt, PR B2). They lie at `at` (state injured, no body: as anyone knockDown left there) and the
   * ambulance takes them as it takes anyone (rescue); their bike, if given, lies 0.5 m to their left
   * (the kerb's side) as a hurt pavement cyclist's lies by them (leaveBike) and goes with them. From here on they are the crowd's: the
   * re-anchoring moves them and the bike, the autopilot sees both (obstaclePoints).
   * Why the profile from `profileId` and not the crowd's next id: drawing one would move the ids, and
   * with them the looks and the strollers and bikes, of everyone spawned after (spawnSeed is not drawn
   * either).
   */
  addCasualty(c: Casualty): Pedestrian {
    const profile = profileFor(c.profileId);
    // Height 1: a roadway rider's (the riding pose's skeleton, bicycleModel.ts mountRider).
    const model = c.human ?? createHuman(c.colors, 1, c.profileId, { rides: true });
    const object = new Group();
    object.position.copy(c.at);
    object.add(model.root);
    model.root.position.set(0, 0, 0);
    model.root.rotation.set(0, 0, 0);
    // Out of the riding lean (mountRider's), for the injured pose to tip them straight.
    model.body.position.set(0, 0, 0);
    model.body.rotation.set(0, 0, 0);
    // A saved violation's replay draws them as a person (not on the bike: they are off it).
    object.userData.replay = { type: "human", colors: c.colors, height: 1, variant: c.profileId };
    this.scene.add(object);
    const kg = pedestrianKg(c.profileId, 1);
    const p: Pedestrian = {
      profile,
      object,
      model,
      heading: c.heading,
      speed: 0,
      phase: c.profileId,
      state: "injured",
      stateTime: 0,
      filmFor: 0,
      phone: null,
      body: null,
      groundCheck: 0,
      walk: null,
      blocked: 0,
      mass: new MassiveBody(kg, kg * 0.025, BODY_GRIP, "person"),
    };
    if (c.bike) {
      p.bike = {
        model: c.bike,
        mode: "down",
        decidedFor: "",
        speed: 0,
        slowing: false,
        waitS: 0,
        stillS: 0,
        lastHeading: c.heading,
        lit: false,
        ends: [c.at.clone(), c.at.clone()],
        pushSide: -1,
      };
      // Half a metre to their left, on its left side away from them: the kerb's side of a roadway
      // rider, who keeps to the left edge (第18条第1項). Why not a ridden pavement bike's right
      // (leaveBike): on the carriageway that lays it out toward the lane, where the cars come.
      this.layBike(p, p.bike, 1, BIKE_ASIDE_M);
    }
    this.list.push(p);
    p.mass.setMotion(c.at.x, c.at.z, 0, 0, 0);
    p.mass.owner = p;
    return p;
  }

  /** Carried away by the ambulance. */
  rescue(p: Pedestrian): void {
    const i = this.list.indexOf(p);
    if (i >= 0) this.remove(i);
  }

  startTalk(p: Pedestrian, face: Vector3): void {
    this.stopFilming(p);
    p.state = "talk";
    const toFace = Math.atan2(face.x - p.object.position.x, face.z - p.object.position.z);
    // Someone with a stroller turns to the player over a moment (turnTo), not with a swing of it.
    // Someone with a bike in hand stays as they are (a bike does not swing round on the spot).
    if (p.stroller) p.stroller.turnTo = toFace;
    else if (!hasBikeInHand(p)) p.heading = toFace;
  }

  endTalk(p: Pedestrian): void {
    if (p.state === "talk") p.state = "walk";
  }

  /**
   * Whether a roadway rider's or a car's body (bodyBoxes) is in someone's way at `pos` heading
   * `heading`: one of their next RIDER_LOOK_M of steps would bring their body (the capsule's 0.28 m)
   * within RIDER_KEEP_M of the box. A box behind them does not hold them (they walk away from it).
   */
  private isBodyAhead(pos: Vector3, heading: number): boolean {
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    const reach = 0.28 + RIDER_KEEP_M;
    for (const b of this.bodyBoxes) {
      const toBox = (b.x - pos.x) * fx + (b.z - pos.z) * fz;
      const isNear = Math.hypot(b.x - pos.x, b.z - pos.z) < b.half + reach + RIDER_LOOK_M;
      if (!isNear || toBox <= 0) continue;
      const bx = Math.sin(b.yaw);
      const bz = Math.cos(b.yaw);
      // Only steps that bring them nearer than they stand now: one already beside the box who turns
      // away along it (a corner leg out past its front) is let go, and so is one already touching it
      // (standing there would keep them in the rider; walking on takes them out of it).
      let now = Number.POSITIVE_INFINITY;
      for (let t = 0; t <= RIDER_LOOK_M + 1e-9; t += RIDER_LOOK_M / 3) {
        const dx = pos.x + fx * t - b.x;
        const dz = pos.z + fz * t - b.z;
        const along = Math.abs(dx * bx + dz * bz) - b.half;
        const across = Math.abs(dx * bz - dz * bx) - b.halfWidth;
        const off = Math.hypot(Math.max(0, along), Math.max(0, across));
        const isFirst = t === 0;
        if (isFirst) now = off;
        const isNearer = !isFirst && off < now - 0.01;
        if (off < reach && isNearer) return true;
      }
    }
    return false;
  }

  /**
   * Where someone stepping to (x, z) stands kept off the roadway riders' and the cars' bodies
   * (bodyBoxes): their body (the capsule's 0.28 m) no nearer than RIDER_TOUCH_KEEP_M to a box, put
   * straight out from the box's nearest side. Why (round 8): turning back after standing 8 s for a rider, someone walked
   * their line past the front corner of one turned 0.43 rad into its left turn and through it
   * (−0.02 m, Node's grid of 4.3 m streets with 60 people); isBodyAhead holds them only for a box
   * ahead of them. Why not hold them for the corner too: the rider was waiting for them, and holding
   * them both ways would hold both for good.
   */
  private keptOffBodies(x: number, z: number): { x: number; z: number } {
    const reach = 0.28 + RIDER_TOUCH_KEEP_M;
    for (const b of this.bodyBoxes) {
      const isFar = Math.hypot(b.x - x, b.z - z) > b.half + b.halfWidth + reach;
      if (isFar) continue;
      const fx = Math.sin(b.yaw);
      const fz = Math.cos(b.yaw);
      const along = (x - b.x) * fx + (z - b.z) * fz;
      const across = (x - b.x) * fz - (z - b.z) * fx;
      const nearAlong = Math.max(-b.half, Math.min(b.half, along));
      const nearAcross = Math.max(-b.halfWidth, Math.min(b.halfWidth, across));
      let outAlong = along - nearAlong;
      let outAcross = across - nearAcross;
      let off = Math.hypot(outAlong, outAcross);
      if (off >= reach) continue;
      // Inside the box: out through whichever side is nearer.
      const isInside = off < 1e-6;
      if (isInside) {
        const isSideNearer = b.halfWidth - Math.abs(across) < b.half - Math.abs(along);
        outAlong = isSideNearer ? 0 : Math.sign(along) || 1;
        outAcross = isSideNearer ? Math.sign(across) || 1 : 0;
        off = 1;
      }
      const toAlong = nearAlong + (outAlong / off) * reach;
      const toAcross = nearAcross + (outAcross / off) * reach;
      x = b.x + fx * toAlong + fz * toAcross;
      z = b.z + fz * toAlong - fx * toAcross;
    }
    return { x, z };
  }

  /**
   * Whether someone's next RIDER_LOOK_M of steps take them from outside a roadway rider's way (the band
   * its box sweeps: its half width, their body and RIDER_KEEP_M) into it ahead of it, the rider coming
   * there too near to stop at ease for them (isRiderComing). Why (round 8, Node at 高円寺南): walking
   * a corner leg onto a 4.3 m street's line, someone stepped onto it 4.9 m ahead of a rider at 15 km/h
   * and was ridden into (−0.20 m); isBodyAhead looks only at where its box is now, and only a crossing
   * looked for riders coming. Why not someone already in its way: on a street under 5.5 m everyone
   * walks the riders' line, and the rider goes round them (bicycles.ts).
   */
  private isIntoComingRider(pos: Vector3, heading: number): boolean {
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    for (const b of this.riderBoxes) {
      // Not coming at any of the steps (isRiderComing): standing, or farther from where they are than
      // its reach and the steps' RIDER_LOOK_M. Why not the band first: this runs for everyone walking,
      // every frame, against every rider, and nearly all are far off (the round-8 review's nit).
      const isOutOfReach =
        b.speed <= 0.5 ||
        Math.hypot(pos.x - b.x, pos.z - b.z) >= riderComingReach(b.speed) + RIDER_LOOK_M + 1e-6;
      if (isOutOfReach) continue;
      const bx = Math.sin(b.yaw);
      const bz = Math.cos(b.yaw);
      const band = b.halfWidth + 0.28 + RIDER_KEEP_M;
      const acrossOf = (x: number, z: number) => Math.abs((x - b.x) * bz - (z - b.z) * bx);
      const isInWay = acrossOf(pos.x, pos.z) < band;
      const isBehind = (pos.x - b.x) * bx + (pos.z - b.z) * bz < -b.half;
      if (isInWay || isBehind) continue;
      const coming = {
        pos: this.tmpComingAt.set(b.x, 0, b.z),
        speed: b.speed,
        forward: this.tmpComingWay.set(bx, 0, bz),
      };
      const to = this.tmpComingTo;
      for (let t = RIDER_LOOK_M / 3; t <= RIDER_LOOK_M + 1e-9; t += RIDER_LOOK_M / 3) {
        to.set(pos.x + fx * t, 0, pos.z + fz * t);
        const isInto = acrossOf(to.x, to.z) < band && isRiderComing(to, coming);
        if (isInto) return true;
      }
    }
    return false;
  }

  private readonly tmpComingAt = new Vector3();
  private readonly tmpComingWay = new Vector3();
  private readonly tmpComingTo = new Vector3();

  private step(p: Pedestrian, dt: number, car: Vector3, carSpeed: number, carForward: Vector3): void {
    p.stateTime += dt;
    const pos = p.object.position;
    const m = p.mass;
    const ride = p.stroller;
    const bike = hasBikeInHand(p) ? p.bike : undefined;
    const x0 = pos.x;
    const z0 = pos.z;
    const isDown = p.state === "injured" || p.state === "fallen";
    // Shoved by a car (massContacts): hard enough, they go down; then the push carries them.
    const isBowled = m.shoved && !isDown && Math.hypot(m.vx, m.vz) > BOWLED;
    if (isBowled) {
      this.stopFilming(p);
      p.state = "fallen";
      p.stateTime = 0;
      this.dropBody(p);
      // The stroller stays standing where it was (it does not go down with them).
      if (ride) this.leaveStroller(p);
    }
    if (m.shoved) this.slide(p, dt);
    if (p.state === "injured") {
      const t = Math.min(1, p.stateTime / FALL_S);
      p.object.rotation.set(t * (Math.PI / 2), p.heading, 0);
      return;
    }
    if (p.state === "fallen") {
      // Tip over, lie for a moment, then get back up.
      const t = p.stateTime;
      const tip =
        t < FALL_S
          ? (t / FALL_S) * (Math.PI / 2)
          : t < 3
            ? Math.PI / 2
            : Math.max(0, Math.PI / 2 - (t - 3) * 2);
      const isUp = t > 3.8;
      if (isUp) p.state = "walk";
      // With a bike they go over sideways together with it (and get up with it).
      if (bike) tipBike(p, bike, isUp ? 0 : tip);
      else p.object.rotation.x = isUp ? 0 : tip;
      return;
    }
    // Up again: they take the stroller back before they walk on.
    const isStrollerLetGo = ride !== undefined && !ride.held;
    if (isStrollerLetGo) {
      this.regripStroller(p, dt);
      return;
    }

    // A car coming at speed straight at them: hop aside (most of the time).
    const toPed = new Vector3(pos.x - car.x, 0, pos.z - car.z);
    const ahead = toPed.dot(carForward);
    const lateral = Math.abs(toPed.x * carForward.z - toPed.z * carForward.x);
    const isThreatened = carSpeed > 4 && ahead > 0 && ahead < carSpeed * 1.2 && lateral < 2.2;
    // Someone with a bike does not hop aside with it: they stop where they are.
    const isBraking = bike !== undefined && isThreatened;
    if (isThreatened && !bike && p.state !== "dodge" && p.profile.id % 5 !== 0) {
      this.stopFilming(p);
      p.state = "dodge";
      p.stateTime = 0;
      const side = toPed.x * carForward.z - toPed.z * carForward.x > 0 ? 1 : -1;
      const away = Math.atan2(carForward.z * side, -carForward.x * side);
      if (ride) ride.turnTo = away;
      else p.heading = away;
    }
    if (p.state === "dodge" && p.stateTime > 0.9) p.state = "walk";
    if (p.state === "film") {
      this.stepFilming(p, dt);
      return;
    }

    const dodgeSpeed = ride ? STROLLER_DODGE_SPEED.value : 4.5;
    let speed = p.state === "talk" ? 0 : p.state === "dodge" ? dodgeSpeed : p.speed;
    const network = this.network;
    if (p.state === "walk" && network) p.walk ??= network.attach(pos, p.profile.id);
    if (bike) speed = this.bikePace(p, bike, speed, isBraking, dt);
    const isRiding = bike?.mode === "ride";
    // A roadway rider's body just ahead on their walk (PR B3): they stand until it has gone by, and
    // after RIDER_WAIT_TURN_S turn back. Why: the walkers of a street under 5.5 m keep to the same
    // line the riders ride (max(0.4, half − 0.5), sidewalks.ts), and a rider standing at a light, at
    // a dead end or held behind a car cannot move aside (a car only steers moving forward); the
    // rider goes round those walking or standing (bicycles.ts, 第18条第2項).
    // A stroller goes first: looked for from its centre.
    const front = p.stroller?.held ? p.stroller.centre : pos;
    // Nor do they step into the way of a rider coming (round 8), but on a crossing they are already
    // over or are waiting at to cross (第38条: the rider waits for them).
    const leg = p.walk?.leg;
    const isCrossing = leg !== undefined && leg !== null && leg.i === leg.crossTo;
    const isIntoRider =
      !isCrossing && p.isWaitingToCross !== true && this.isIntoComingRider(front, p.heading);
    // A car's body just ahead holds them the same way (carBodies): standing on their crossing or the
    // edge of their street, they wait for it, and go back after RIDER_WAIT_TURN_S as for a rider.
    const isHeldByBody =
      p.state === "walk" &&
      p.walk !== null &&
      !isRiding &&
      (this.isBodyAhead(front, p.heading) || isIntoRider);
    p.riderWaitS = isHeldByBody ? (p.riderWaitS ?? 0) + dt : 0;
    if (isHeldByBody) speed = 0;
    const isWaitedLong = isHeldByBody && p.walk !== null && p.riderWaitS > RIDER_WAIT_TURN_S;
    if (isWaitedLong && p.walk) {
      // On a corner or a crossing leg they give the leg up: the walk still holds the street they came
      // by (leg.next is taken only at the leg's end), so they go back along it. Why not only off a
      // leg (the first B3 version): at a T junction everyone who came round the corner onto a rider
      // standing at its dead-end halt stood on the leg for good (113–209 s, six on one spot).
      p.walk.leg = null;
      p.walk.dir = p.walk.dir === 1 ? -1 : 1;
      // Turned round at once: facing the rider still, the next look would hold them again.
      p.heading += Math.PI;
      p.riderWaitS = 0;
    }
    const isOnWalk = p.state === "walk" && network !== null && p.walk !== null;
    // On the pavement network the walk turns them (at 6 rad/s); a turn begun off it is dropped.
    const isWalkTurning = ride !== undefined && isOnWalk;
    if (isWalkTurning) ride.turnTo = null;
    const turnTo = ride?.turnTo ?? null;
    const isTurningSlowly = ride !== undefined && turnTo !== null;
    if (isTurningSlowly) {
      p.heading = turnToward(p.heading, turnTo, dt * STROLLER_DODGE_TURN.value);
      const isTurned = Math.abs(angleBetween(p.heading, turnTo)) < 0.01;
      if (isTurned) ride.turnTo = null;
    }
    p.isWaitingForLight = false;
    p.isWaitingToCross = false;
    if (p.state === "walk" && network && p.walk && !isHeldByBody) {
      const w = p.walk;
      const step = network.advance(w, speed * dt, p.profile.id, this.car, pos, speed);
      p.isWaitingForLight = step.waiting && step.byLight === true;
      p.isWaitingToCross = step.waiting && step.byLight !== true;
      // A rider keeps nearer the carriageway than the walkers on the street itself (a corner or a
      // crossing leg goes kerb to kerb as everyone's does).
      const target =
        isRiding && !w.leg ? network.point(w.seg, w.s, w.side, riderLine(w.seg, w.lateral)) : step.target;
      const dx = target.x - pos.x;
      const dz = target.z - pos.z;
      const gap = Math.hypot(dx, dz);
      // Chase the walking line a little faster than the walk, so a dodge or a corner is made up. A
      // rider never goes over their 徐行 (not even across a road).
      const pace = isRiding ? speed : (step.crossing ? 1.25 : 1) * speed * 1.5;
      const move = Math.min(gap, pace * dt);
      const stepX = pos.x + (gap > 0.02 ? (dx / gap) * move : 0);
      const stepZ = pos.z + (gap > 0.02 ? (dz / gap) * move : 0);
      const to = this.keptOffBodies(stepX, stepZ);
      const nx = to.x;
      const nz = to.z;
      // Put round a rider's box, they face the way they go round it. Why not their line still: it lies
      // a step off, and facing it they face the box and stand for it (isBodyAhead).
      const isPutRound = nx !== stepX || nz !== stepZ;
      const facing = isPutRound ? Math.atan2(nx - pos.x, nz - pos.z) : Math.atan2(dx, dz);
      // Only a crossing leg may step onto the carriageway; anyone else stops at the kerb (and, if
      // that goes on, takes a walking line on their own side back the way they came). Why back: joined
      // again as anyone joins (attach), most took the line that had led them there, and stood at that
      // kerb for good (minutes, 西新宿, 2026-12).
      const isStepOff = !step.crossing && network.isRoadway(nx, nz) && !network.isRoadway(pos.x, pos.z);
      if (isStepOff) {
        p.blocked += dt;
        if (p.blocked > 1.5) {
          p.walk = network.attachBack(pos, p.profile.id, p.heading);
          p.heading += Math.PI;
          p.blocked = 0;
        }
      } else if (gap > 0.02) {
        p.blocked = 0;
        pos.x = nx;
        pos.z = nz;
        p.heading = turnToward(p.heading, facing, dt * 6);
      }
      if (step.waiting && step.face) {
        p.heading = turnToward(p.heading, Math.atan2(step.face.x - pos.x, step.face.z - pos.z), dt * 4);
      }
      speed = step.waiting ? 0 : move / Math.max(dt, 1e-3);
    } else if (speed > 0) {
      const dx = Math.sin(p.heading) * speed * dt;
      const dz = Math.cos(p.heading) * speed * dt;
      const nx = pos.x + dx * 6; // look ~1 step ahead
      const nz = pos.z + dz * 6;
      const g = this.groundAt(nx, nz);
      // Wanderers keep off buildings and off the carriageway.
      const isBlocked = g === null || !this.isOpen(nx, nz, g) || (network?.isRoadway(nx, nz) ?? false);
      // Someone pushing a stroller turns over a moment (turnTo) and stands while turning away from a wall.
      const turn = (by: number) => {
        if (!ride) p.heading += by;
        else if (ride.turnTo === null) ride.turnTo = p.heading + by;
      };
      // Hopping aside from a car they stand against the wall they come to. Why not turn as at any wall: in a
      // street with no pavement that was a step away, and they ran back at 4.5 m/s into the car (西新宿,
      // 2026-12: most of the people the autopilot hit there).
      const isAgainstWall = isBlocked && p.state === "dodge";
      if (isAgainstWall) speed = 0;
      else if (isBlocked) {
        turn(Math.PI * (0.5 + ((p.profile.id * 7 + Math.floor(p.stateTime * 10)) % 10) / 10));
      } else {
        const to = this.keptOffBodies(pos.x + dx, pos.z + dz);
        pos.x = to.x;
        pos.z = to.z;
      }
      if (
        p.state === "walk" &&
        Math.floor(p.stateTime * 0.2 + p.profile.id) % 7 === 0 &&
        p.stateTime % 5 < dt
      ) {
        turn((((p.profile.id * 13) % 7) - 3) * 0.25);
      }
    }
    p.groundCheck -= dt;
    if (p.groundCheck <= 0) {
      p.groundCheck = 0.25;
      const g = this.groundAt(pos.x, pos.z);
      if (g !== null) pos.y = g;
    }

    p.object.rotation.set(0, p.heading, 0);
    p.phase += dt * speed * phasePerMetre(speed);
    if (bike) {
      // The walk may have come onto another street this frame (a corner's end): off or on the saddle
      // now, not a frame later.
      this.decideBike(p, bike);
      this.moveBike(p, bike, Math.hypot(pos.x - x0, pos.z - z0), speed, dt);
      return;
    }
    // Both hands on the handle: no umbrella (the hood stays as it is).
    animateHuman(p.model, p.phase, speed, this.raining && !ride);
    if (ride) this.pushStroller(p, ride, Math.hypot(pos.x - x0, pos.z - z0), dt);
  }

  /**
   * The push pose over the walk (as the umbrella: the legs keep animateHuman's stride), the wheels
   * rolled by the distance walked, the casters swivelled into the turn, and the stroller's centre.
   */
  private pushStroller(p: Pedestrian, ride: StrollerRide, moved: number, dt: number): void {
    const hand = pushHand();
    for (const k of [0, 1] as const)
      reachFor(p.model, k, handle.set((k === 0 ? -1 : 1) * PUSH_HAND_X, hand.y, hand.z));
    const { model } = ride;
    for (const w of model.frontWheels) w.rotation.x += moved / FRONT_WHEEL_RADIUS;
    for (const w of model.rearWheels) w.rotation.x += moved / REAR_WHEEL_RADIUS;
    // Casters trail, so in a turn to the left (+yaw) they point left: toward the yaw rate.
    const yawRate = dt > 0 ? angleBetween(ride.lastHeading, p.heading) / dt : 0;
    const swivel = Math.max(-0.9, Math.min(0.9, yawRate * 0.5));
    for (const c of model.casters) c.rotation.y += (swivel - c.rotation.y) * Math.min(1, dt * 8);
    ride.lastHeading = p.heading;
    this.placeCentre(p, ride);
  }

  /** The stroller's centre (world) in the hands: straight ahead of the person by its reach. */
  private placeCentre(p: Pedestrian, ride: StrollerRide): void {
    const pos = p.object.position;
    const reach = strollerReach(p.object.scale.x) + STROLLER_BOX.centreZ;
    ride.centre.set(pos.x + Math.sin(p.heading) * reach, pos.y, pos.z + Math.cos(p.heading) * reach);
  }

  /**
   * Lets go of the stroller where it is (they fell or were hit): it stays standing in the scene, upright
   * and turned as it was, while they go down.
   */
  private leaveStroller(p: Pedestrian): void {
    const ride = p.stroller;
    const isInHands = ride !== undefined && ride.held;
    if (!isInHands) return;
    const pos = p.object.position;
    const reach = strollerReach(p.object.scale.x);
    const o = ride.model.object;
    o.position.set(pos.x + Math.sin(p.heading) * reach, pos.y, pos.z + Math.cos(p.heading) * reach);
    o.rotation.set(0, p.heading, 0);
    o.scale.setScalar(1);
    this.scene.add(o);
    ride.held = false;
    ride.regrip = -1;
    this.placeStandingCentre(ride);
    // Standing still on its own from here (a car's push moves it: updateStandingStroller).
    const m = ride.standMass;
    m.shoved = false;
    m.setMotion(ride.centre.x, ride.centre.z, 0, 0, 0);
  }

  /**
   * Up again: they walk back to the stroller where it stands (a car may have pushed it, or them, metres
   * away), then step to its handle and turn to it over STROLLER_REGRIP_S, and it is theirs again (a
   * child of their root). The stroller itself never moves for this.
   * Why not bring the stroller to them (as at first): after a slide it was pulled back several metres
   * in 0.6 s, gliding on its own.
   */
  private regripStroller(p: Pedestrian, dt: number): void {
    const ride = p.stroller;
    if (!ride) return;
    const pos = p.object.position;
    const o = ride.model.object;
    const yaw = o.rotation.y;
    // Where their feet go to take the handle: the reach behind the stroller, along its yaw.
    const reach = strollerReach(p.object.scale.x);
    const spotX = o.position.x - Math.sin(yaw) * reach;
    const spotZ = o.position.z - Math.cos(yaw) * reach;
    const gap = Math.hypot(spotX - pos.x, spotZ - pos.z);
    const isWalkingBack = ride.regrip < 0 && gap > REGRIP_REACH;
    if (isWalkingBack) {
      // Straight to it at their pace (no pavement network for these few metres).
      const move = Math.min(gap, p.speed * dt);
      pos.x += ((spotX - pos.x) / gap) * move;
      pos.z += ((spotZ - pos.z) / gap) * move;
      p.heading = turnToward(
        p.heading,
        Math.atan2(spotX - pos.x, spotZ - pos.z),
        dt * STROLLER_DODGE_TURN.value,
      );
      p.object.rotation.set(0, p.heading, 0);
      p.phase += dt * p.speed * phasePerMetre(p.speed);
      animateHuman(p.model, p.phase, p.speed, false);
      return;
    }
    const isStarting = ride.regrip < 0;
    if (isStarting) {
      ride.from.copy(pos);
      ride.fromYaw = p.heading;
    }
    ride.regrip = Math.max(0, ride.regrip) + dt;
    const t = Math.min(1, ride.regrip / STROLLER_REGRIP_S.value);
    pos.x = ride.from.x + (spotX - ride.from.x) * t;
    pos.z = ride.from.z + (spotZ - ride.from.z) * t;
    p.heading = ride.fromYaw + angleBetween(ride.fromYaw, yaw) * t;
    p.object.rotation.set(0, p.heading, 0);
    animateHuman(p.model, p.phase, 0, false);
    const isBack = t >= 1;
    if (!isBack) return;
    this.holdStroller(p, ride);
  }

  /** The stroller in the hands: a child of the person's root, undoing the root's height scale. */
  private holdStroller(p: Pedestrian, ride: StrollerRide): void {
    const height = p.object.scale.x;
    const o = ride.model.object;
    p.object.add(o);
    o.position.set(0, 0, strollerReach(height) / height);
    o.rotation.set(0, 0, 0);
    o.scale.setScalar(1 / height);
    ride.held = true;
    ride.regrip = -1;
    ride.lastHeading = p.heading;
    this.placeCentre(p, ride);
  }

  /**
   * Standing, turned to the car and following it with the phone: raised over FILM_RAISE, held,
   * lowered over the last FILM_LOWER seconds, then walking on. A car that is gone (FILM_LOST)
   * ends it early.
   */
  private stepFilming(p: Pedestrian, dt: number): void {
    const pos = p.object.position;
    const car = this.car.pos;
    const dx = car.x - pos.x;
    const dz = car.z - pos.z;
    const dist = Math.hypot(dx, dz);
    const isLost = dist > FILM_LOST && p.filmFor > p.stateTime + FILM_LOWER;
    if (isLost) p.filmFor = p.stateTime + FILM_LOWER;
    const isDone = p.stateTime >= p.filmFor || !p.phone;
    if (isDone) {
      this.stopFilming(p);
      return;
    }
    if (dist > 0.5) p.heading = turnToward(p.heading, Math.atan2(dx, dz), dt * FILM_TRACK);
    p.object.rotation.set(0, p.heading, 0);
    // Standing (no umbrella: both hands are on the phone), then the arms go up to the phone.
    animateHuman(p.model, p.phase, 0, false);
    const raise = Math.min(p.stateTime / FILM_RAISE, (p.filmFor - p.stateTime) / FILM_LOWER, 1);
    const eye = pos.y + FILM_GRIP.y * p.object.scale.y;
    const pitch = Math.atan2(eye - car.y, Math.max(dist, 1));
    poseFilming(p.model, p.phone as Object3D, raise * raise * (3 - 2 * raise), Math.min(0.6, pitch));
  }

  private fill(car: Vector3): void {
    let attempts = 0;
    while (this.list.length < this.crowd && attempts < 6) {
      attempts++;
      this.spawnSeed = (this.spawnSeed * 1103515245 + 12345) >>> 0;
      const a = ((this.spawnSeed % 3600) / 3600) * Math.PI * 2;
      const r = SPAWN_MIN + (((this.spawnSeed >>> 12) % 1000) / 1000) * (SPAWN_MAX - SPAWN_MIN);
      let x = car.x + Math.cos(a) * r;
      let z = car.z + Math.sin(a) * r;
      // Mostly on a pavement: move the spot onto the nearest street's walking line.
      const walk = this.network?.attach(new Vector3(x, 0, z), this.nextId) ?? null;
      if (walk && this.network) {
        const at = this.network.point(walk.seg, walk.s, walk.side, walk.lateral);
        x = at.x;
        z = at.z;
      }
      const g = this.groundAt(x, z);
      if (g === null || !this.isOpen(x, z, g) || this.network?.isRoadway(x, z)) continue;
      // Appear only out of the camera's view.
      if (this.isSeen(new Vector3(x, g + 0.9, z))) continue;
      // Nor in a roadway rider's way (PR B3): on a street under 5.5 m the walking line is the riders'
      // line, and someone put there in front of a rider within its stopping room was ridden into.
      if (this.isByRider(x, z)) continue;
      // Off the streets (a plaza, a park) only where there is a network to be off: before the first one
      // arrives everyone's walk is null.
      const isOffStreet = this.network !== null && walk === null;
      const p = this.spawn(new Vector3(x, g, z), a * 3.1, isOffStreet, walk);
      p.walk = walk;
    }
  }

  /**
   * Whether a spot is beside a roadway rider (within RIDER_SPAWN_KEEP_M of its body) or where one is
   * coming that could not stop at ease for someone stepping out there (isRiderComing).
   * Why not only the rider's look (bicycles.ts takes people on 12 m and more ahead): someone who
   * appears 6 m in front of a rider at 17.7 km/h is inside the 6 m it needs to stop.
   */
  private isByRider(x: number, z: number): boolean {
    const at = new Vector3(x, 0, z);
    return this.riderBoxes.some((b) => {
      const isBeside = Math.hypot(b.x - x, b.z - z) < b.half + RIDER_SPAWN_KEEP_M;
      const forward = new Vector3(Math.sin(b.yaw), 0, Math.cos(b.yaw));
      return isBeside || isRiderComing(at, { pos: new Vector3(b.x, 0, b.z), speed: b.speed, forward });
    });
  }

  /** Whether the person with this id is to push a stroller now (the share, the model, the cap). */
  private wantsStroller(id: number, isOffStreet: boolean): boolean {
    const share = this.strollerShare?.(isOffStreet) ?? 0;
    const hasRoom = this.strollers() < this.strollerMax;
    return hasRoom && hasStrollerModel() && picksStroller(id, share);
  }

  /**
   * Whether the person with this id, spawned on `walk`, is to ride a pavement bicycle: on a JARTIC 81
   * pavement (ridesOn), with the id's hash under the share, under the cap, the model loaded.
   */
  private wantsBike(id: number, walk: Walk | null): boolean {
    const share = this.pavementBikeShare?.() ?? 0;
    const isOnRidablePavement = walk !== null && ridesOn(walk.seg, walk.side, walk.lateral);
    if (share <= 0 || !isOnRidablePavement) return false;
    const hasRoom = this.pavementBikes() < this.pavementBikeMax;
    return hasRoom && hasBicycleModel() && riderHash(id) < share;
  }

  /**
   * Over the crowd's target (the clock moved on, the rain began, a quieter town) for trimDelayS on end,
   * take off one person every trimIntervalS: the farthest from `focus` of those walking, out of the
   * camera's view and no nearer than SPAWN_MIN (where fill() would put a new one). Talking, filming,
   * dodging, fallen and hurt people stay (other parts of the game hold them, or they are in the middle
   * of something). None qualifying: try again next frame, or wait for people to leave by themselves
   * (beyond DESPAWN).
   *
   * Why not only wait for them to leave: someone standing still or circling a block keeps everyone
   * within DESPAWN for minutes, while the 60× clock runs from the evening rush to midnight in about 6
   * real minutes (as traffic-ai.ts trimToTarget).
   * Why one a second and not one a frame: crossing from 丸の内 (58 at noon) into the 皇居外苑 (18) took
   * 40 people off in about 0.7 s, and coming back put them all back. The clock needs one every 6 s at
   * most (3–5 a minute in the evening), so a second's pace still keeps up.
   * Why the delay: a short step over a town's border (or along it) and back stays under it, so nobody
   * is taken off to be put back a moment later (the target's own hysteresis).
   */
  private trimToCrowd(focus: Vector3, dt: number): void {
    const isOver = this.list.length > this.crowd;
    if (!isOver) {
      this.overS = 0;
      return;
    }
    this.overS += dt;
    this.sinceTrimS += dt;
    const isDue = this.overS >= this.trimDelayS && this.sinceTrimS >= this.trimIntervalS;
    if (!isDue) return;
    let farthest = -1;
    let farthestM = SPAWN_MIN;
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i];
      if (p.state !== "walk") continue;
      const pos = p.object.position;
      const dist = Math.hypot(pos.x - focus.x, pos.z - focus.z);
      const isFarther = dist > farthestM;
      if (!isFarther || this.isSeen(pos)) continue;
      farthest = i;
      farthestM = dist;
    }
    if (farthest < 0) return;
    this.remove(farthest);
    this.sinceTrimS = 0;
  }

  private spawn(at: Vector3, heading: number, isOffStreet = false, walk: Walk | null = null): Pedestrian {
    const id = this.nextId++;
    // Decided before the model is made (the stroller follows the height scale, a rider has height 1)
    // and from the id's hash alone, so the spawn sequence (spawnSeed) and everyone's looks stay as
    // they were. A stroller first, so its picks do not move.
    const isPusher = this.wantsStroller(id, isOffStreet);
    const isRider = !isPusher && this.wantsBike(id, walk);
    const drawn = profileFor(id);
    const profile = isPusher ? { ...drawn, role: STROLLER_ROLE } : drawn;
    const colors = humanColorsFor(profile.id);
    // The bike's riding pose was solved for the skeleton at height 1 (bicycleModel.ts mountRider).
    const height = isRider ? 1 : 0.92 + (profile.id % 7) * 0.025;
    const kg = pedestrianKg(profile.id, height);
    const model = createHuman(colors, height, profile.id, { rides: isRider });
    // How to build them again for a saved violation's replay (replayClip.ts).
    model.root.userData.replay = {
      type: "human",
      colors,
      height,
      variant: profile.id,
      ...(isPusher && { stroller: true }),
    };
    const bikeModel = isRider ? createBicycle(bikeVariantFor(profile.id), bikePaintFor(profile.id)) : null;
    // A rider is a group holding the person and the bike: mounting puts the person under the bike's
    // tilt (and poseBicycle moves them there), so their own root cannot be what the crowd moves.
    const object = bikeModel ? new Group() : model.root;
    if (bikeModel) {
      object.add(model.root, bikeModel.object);
      object.userData.replay = { ...model.root.userData.replay, bicycle: bikeModel.variant };
    }
    object.position.copy(at);
    this.scene.add(object);
    const speed = isPusher
      ? STROLLER_PACE.value + (profile.id % 3) * STROLLER_PACE_STEP.value
      : 1.1 + (profile.id % 5) * 0.12;
    const p: Pedestrian = {
      profile,
      object,
      model,
      heading,
      speed,
      phase: profile.id,
      state: "walk",
      stateTime: 0,
      filmFor: 0,
      phone: null,
      body: null,
      groundCheck: 0,
      walk: null,
      blocked: 0,
      // A standing person's yaw inertia is small (about 1.5 kg·m² for 60 kg); a blow mostly moves them.
      mass: isPusher
        ? pusherMass(kg)
        : bikeModel
          ? carrierMass(kg + BIKE_KG)
          : new MassiveBody(kg, kg * 0.025, BODY_GRIP, "person"),
    };
    if (isPusher) {
      p.stroller = {
        model: createStroller(),
        held: false,
        centre: new Vector3(),
        regrip: -1,
        from: new Vector3(),
        fromYaw: heading,
        turnTo: null,
        lastHeading: heading,
        stand: null,
        // The stroller and the child on their own; rolling on its wheels it slows gently (assumed).
        standMass: new MassiveBody(STROLLER_KG.value, STROLLER_KG.value * 0.1, 0.3 * 9.81, "person"),
      };
      this.holdStroller(p, p.stroller);
    }
    if (bikeModel) {
      p.bike = {
        model: bikeModel,
        mode: "push",
        decidedFor: "",
        speed: 0,
        slowing: false,
        waitS: 0,
        stillS: 0,
        lastHeading: heading,
        lit: false,
        ends: [at.clone(), at.clone()],
        pushSide: -1,
      };
      // In hand on foot first (its pose), then on the saddle on this 81 pavement (decideBike).
      this.dismountBike(p, p.bike, true);
      p.walk = walk;
      this.decideBike(p, p.bike);
      placeBikeEnds(p, p.bike);
    }
    this.list.push(p);
    p.mass.setMotion(at.x, at.z, 0, 0, 0);
    // A blow names its pedestrian (massContacts.takeBlows) even after their collider is dropped.
    p.mass.owner = p;
    return p;
  }

  private createBody(p: Pedestrian): void {
    const pos = p.object.position;
    // Turned to their heading from the first step: unturned, a stroller's box would stand on the
    // world's +Z side of them for that step and could touch a car that is not near the stroller.
    p.body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(pos.x, pos.y + 0.9, pos.z)
        .setRotation(yawQuaternion(p.heading)),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(0.55, 0.28).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      p.body,
    );
    this.contacts.add(collider, p.mass);
    if (p.bike && hasBikeInHand(p)) this.addBikeBox(p, p.bike);
    if (!p.stroller) return;
    // The stroller's box on the same body and the same mass: a blow on it is a blow on the person
    // pushing it (massContacts), and the cars' solver skips it as it skips the person.
    const height = p.object.scale.x;
    const box = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(STROLLER_BOX.halfWidth, STROLLER_BOX.halfHeight, STROLLER_BOX.halfLength)
        .setTranslation(0, STROLLER_BOX.halfHeight - 0.9, strollerReach(height) + STROLLER_BOX.centreZ)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      p.body,
    );
    this.contacts.add(box, p.mass);
  }

  /**
   * The bike's box (BICYCLE_BOX, the rider included) on the person's body and mass, as the stroller's:
   * a blow on it is a blow on them (the user's decision: a cyclist hit is an injury accident), and
   * main.ts's contact events skip it through byCollider. Under them riding, beside them pushing.
   */
  private addBikeBox(p: Pedestrian, bike: PavementBike): void {
    const body = p.body;
    if (!body) return;
    const isPushed = bike.mode === "push";
    const half = BICYCLE_BOX.height / 2;
    const box = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(BICYCLE_BOX.width / 2, half, BIKE_HALF_LENGTH)
        .setTranslation(isPushed ? bike.pushSide * PAVEMENT_BICYCLE_PUSH_SIDE.value : 0, half - 0.9, 0)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      body,
    );
    this.contacts.add(box, p.mass);
  }

  /**
   * What a bike-holder does now and at what pace: the mode for the street they walk (decideBike);
   * riding, 徐行 eased up from a stop and slowing or stopping for people on foot ahead (yieldPace);
   * pushing, their walking pace. Stopped either way when a car bears down on them.
   */
  private bikePace(
    p: Pedestrian,
    bike: PavementBike,
    walkPace: number,
    isBraking: boolean,
    dt: number,
  ): number {
    this.decideBike(p, bike);
    if (bike.mode !== "ride") return isBraking ? 0 : walkPace;
    const isHeld = p.state !== "walk" || isBraking;
    const wanted = isHeld ? 0 : this.yieldPace(p, bike, dt);
    // yieldPace may have got them off (waited out behind someone standing).
    if (bike.mode !== "ride") return walkPace;
    const isSlowing = wanted < bike.speed;
    bike.speed = isSlowing ? wanted : Math.min(wanted, bike.speed + PAVEMENT_BICYCLE_ACCEL.value * dt);
    return bike.speed;
  }

  /**
   * Ride or push, decided again whenever they come onto another street, side or way along it (the
   * walk's segment, side and direction; a corner or a crossing leg keeps what they had): ride on a
   * JARTIC 81 pavement (ridesOn), get off and push anywhere else and with no walk. The way along it
   * is in the key for the side the pushed bike goes (turning back at a dead end swaps it).
   */
  private decideBike(p: Pedestrian, bike: PavementBike): void {
    const w = p.walk;
    const key = w ? `${w.seg.id}:${w.side}:${w.dir}` : "";
    if (key === bike.decidedFor) return;
    bike.decidedFor = key;
    bike.waitS = 0;
    const isRidable = w !== null && ridesOn(w.seg, w.side, w.lateral);
    if (isRidable) this.mountBike(p, bike);
    else this.dismountBike(p, bike);
  }

  /**
   * Riding pace for the people on foot ahead (第63条の4第2項): behind someone within LOOK_AHEAD and
   * LOOK_SIDE of their way (kept until that person is half a metre further) they keep to that
   * person's own pace along the way when they walk the same way, else slow to SLOW; within
   * STOP_AHEAD they stop. Kept waiting behind someone standing (talking, filming, down) for WAIT_S,
   * they get off and push for the rest of the street. Other riders are let by: two riders meeting
   * would each stop for the other for good, and walkers pass through each other as it is.
   * Why match the pace and not slow to SLOW alone: a walker at 1.1–1.58 m/s pulled away from a rider
   * at 1 m/s, who rode up again at 2.1 m/s, a swing about every 3 s; there is no passing on the
   * pavement (the walkers' line is the rider's but for 0.45 m).
   */
  private yieldPace(p: Pedestrian, bike: PavementBike, dt: number): number {
    const pos = p.object.position;
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    let nearest = Infinity;
    let blocker: Pedestrian | null = null;
    for (const q of this.list) {
      const isOtherRider = q.bike?.mode === "ride";
      if (q === p || isOtherRider) continue;
      const dx = q.object.position.x - pos.x;
      const dz = q.object.position.z - pos.z;
      const ahead = dx * fx + dz * fz;
      const side = Math.abs(dx * fz - dz * fx);
      const isInTheWay = ahead > 0 && side < PAVEMENT_BICYCLE_LOOK_SIDE.value;
      if (!isInTheWay || ahead >= nearest) continue;
      nearest = ahead;
      blocker = q;
    }
    const reach = PAVEMENT_BICYCLE_LOOK_AHEAD.value + (bike.slowing ? 0.5 : 0);
    bike.slowing = nearest < reach;
    const isStopping = nearest <= PAVEMENT_BICYCLE_STOP_AHEAD.value;
    const isBehindSomeoneStanding = isStopping && blocker !== null && blocker.state !== "walk";
    bike.waitS = isBehindSomeoneStanding ? bike.waitS + dt : 0;
    const isWaitedOut = bike.waitS > PAVEMENT_BICYCLE_WAIT_S.value;
    if (isWaitedOut) {
      this.dismountBike(p, bike);
      return 0;
    }
    if (isStopping) return 0;
    if (!bike.slowing || !blocker) return PAVEMENT_BICYCLE_SPEED.value;
    // Their pace along the rider's way, from how far they moved last frame (massContacts' motion).
    const along = blocker.mass.vx * fx + blocker.mass.vz * fz;
    const isGoingTheSameWay = along > SAME_WAY_MPS;
    return isGoingTheSameWay ? Math.min(PAVEMENT_BICYCLE_SPEED.value, along) : PAVEMENT_BICYCLE_SLOW.value;
  }

  /** Onto the saddle: the bike at the group's origin, the person under its tilt (mountRider). */
  private mountBike(p: Pedestrian, bike: PavementBike): void {
    if (bike.mode === "ride") return;
    const b = bike.model;
    b.object.position.set(0, 0, 0);
    p.model.root.rotation.set(0, 0, 0);
    mountRider(b, p.model);
    bike.mode = "ride";
    bike.speed = 0;
    bike.slowing = false;
    bike.waitS = 0;
    // The bike's box moves under them: made again on the next frame.
    this.dropBody(p);
  }

  /**
   * Off the saddle to push it (or, `isFirst`, in hand as they appear; or onto another street while
   * pushing): the person at the group's origin standing upright (mountRider's lean undone), the bike
   * PUSH_SIDE to the side of them away from the carriageway (pushSideFor) with no rider on it.
   */
  private dismountBike(p: Pedestrian, bike: PavementBike, isFirst = false): void {
    const side = pushSideFor(p.walk);
    const isInPlace = bike.mode === "push" && !isFirst && side === bike.pushSide;
    if (isInPlace) return;
    const b = bike.model;
    b.rider = null;
    p.object.add(p.model.root);
    p.model.root.position.set(0, 0, 0);
    p.model.root.rotation.set(0, 0, 0);
    p.model.body.position.set(0, 0, 0);
    p.model.body.rotation.set(0, 0, 0);
    bike.pushSide = side;
    b.object.position.set(side * PAVEMENT_BICYCLE_PUSH_SIDE.value, 0, 0);
    holdFootDown(b, false);
    bike.mode = "push";
    bike.speed = 0;
    this.dropBody(p);
  }

  /**
   * One frame of the bike under them: riding, the wheels rolled by the distance, pedalling when on
   * the move, the handlebar into the turn, the left foot down once stopped (rideBicycle); pushing,
   * their walk with the right hand on the handlebar's left grip and the wheels rolling free. The lamps
   * follow lampsLit; the ends follow the bike.
   */
  private moveBike(p: Pedestrian, bike: PavementBike, moved: number, speed: number, dt: number): void {
    const b = bike.model;
    const actual = dt > 0 ? moved / dt : 0;
    bike.stillS = actual < FOOT_DOWN_MPS ? bike.stillS + dt : 0;
    const yawRate = dt > 0 ? angleBetween(bike.lastHeading, p.heading) / dt : 0;
    bike.lastHeading = p.heading;
    if (bike.lit !== this.lampsLit) {
      setBicycleLamps(b, this.lampsLit);
      bike.lit = this.lampsLit;
    }
    if (bike.mode === "ride") {
      // A bike turns about its rear wheel: tan(steer) = wheelbase × yaw rate / speed.
      const turn = Math.atan((b.spec.wheelbase * yawRate) / Math.max(actual, 1));
      rideBicycle(b, {
        distanceM: moved,
        dtS: dt,
        steer: Math.max(-MAX_STEER, Math.min(MAX_STEER, turn)),
        isPedalling: actual > FOOT_DOWN_MPS,
        isFootDown: bike.stillS > FOOT_DOWN_AFTER_S,
      });
    } else {
      animateHuman(p.model, p.phase, speed, false);
      rideBicycle(b, { distanceM: moved, dtS: dt, steer: 0, isPedalling: false, isFootDown: false });
      gripHandlebar(p.model, b, bike.pushSide);
    }
    placeBikeEnds(p, bike);
  }

  /**
   * The car hurt them: the bike is left lying where it was, on the side away from them, in the scene
   * on its own, and they lie at the group's origin (the injured pose tips the group). Their mass already
   * took the blow with the bike's (one accident, as the stroller's). Logs pavement_cyclist_injured,
   * right before the `accident` line of the same blow (main.ts calls knockDown first).
   */
  private leaveBike(p: Pedestrian, bike: PavementBike): void {
    if (bike.mode === "down") return;
    const wasRiding = bike.mode === "ride";
    // The bike's middle now (riding: under them; pushing: PUSH_SIDE to the side it was on), then half a
    // metre further out (riding: to their right), so it lies beside them rather than under them.
    const side = wasRiding ? -1 : bike.pushSide;
    const out = side * ((wasRiding ? 0 : PAVEMENT_BICYCLE_PUSH_SIDE.value) + BIKE_ASIDE_M);
    this.layBike(p, bike, side, out);
    const blow = p.mass.impact;
    log("pavement_cyclist_injured", {
      pedestrianId: p.profile.id,
      wasRiding,
      otherDeltaVKmh: Math.round(blow.dvOther * 36) / 10,
      otherMassKg: Math.round(blow.otherKg),
    });
  }

  /**
   * The bike lying in the scene on its own, `out` m to their side (+X their left) and on its `side`
   * away from them (the bike's left is +X, and a lean to its left is −rotation.z), and the person
   * standing straight at the group's origin, out of its saddle, for the injured pose to tip.
   */
  private layBike(p: Pedestrian, bike: PavementBike, side: 1 | -1, out: number): void {
    const b = bike.model;
    const pos = p.object.position;
    const yaw = p.heading;
    b.rider = null;
    this.scene.add(b.object);
    // Their local +X is (cos, −sin) in the world.
    b.object.position.set(pos.x + Math.cos(yaw) * out, pos.y, pos.z - Math.sin(yaw) * out);
    b.object.rotation.set(0, yaw, 0);
    holdFootDown(b, false);
    b.tilt.rotation.z = -side * (Math.PI / 2);
    p.object.add(p.model.root);
    p.model.root.position.set(0, 0, 0);
    p.model.root.rotation.set(0, 0, 0);
    p.model.body.position.set(0, 0, 0);
    p.model.body.rotation.set(0, 0, 0);
    bike.mode = "down";
    placeBikeEnds(p, bike);
  }

  private dropBody(p: Pedestrian): void {
    if (!p.body) return;
    for (let i = 0; i < p.body.numColliders(); i++) this.contacts.remove(p.body.collider(i));
    this.world.removeRigidBody(p.body);
    p.body = null;
  }

  private remove(i: number): void {
    const p = this.list[i];
    this.dropBody(p);
    // The model's own geometry first, then the objects: the renderer lets go of their render objects.
    // A stroller in the hands goes with the root; one left standing is retired on its own.
    disposeHuman(p.model);
    if (p.stroller) this.dropStand(p.stroller);
    const ride = p.stroller;
    const isLeftStanding = ride !== undefined && !ride.held;
    if (isLeftStanding) retireObject(ride.model.object);
    // A bike: its own lamps, then the objects (in the group, or lying in the scene on its own).
    const bike = p.bike;
    if (bike) disposeBicycle(bike.model);
    if (bike?.mode === "down") retireObject(bike.model.object);
    retireObject(p.object);
    this.list.splice(i, 1);
  }
}

/** Whether they have their bike in hand (riding or pushing it; not when it lies where they were hurt). */
function hasBikeInHand(p: Pedestrian): boolean {
  return p.bike !== undefined && p.bike.mode !== "down";
}

/** The pavement bike's variant from the id: the sport bike for PAVEMENT_BICYCLE_SPORT_SHARE of riders. */
function bikeVariantFor(id: number): BicycleVariant {
  return idHash(id, VARIANT_SALT) < PAVEMENT_BICYCLE_SPORT_SHARE.value ? "sport" : "city";
}

/** The pavement bike's paint from the id, of the few in PAVEMENT_BICYCLE_PAINTS. */
function bikePaintFor(id: number): number {
  const paints = PAVEMENT_BICYCLE_PAINTS.value;
  return paints[Math.floor(idHash(id, PAINT_SALT) * paints.length)];
}

/**
 * Going over (fallen) with the bike, by `angle` (0 upright … π/2 on the ground): riding, the bike
 * and the rider together onto its left side; pushing, the bike away from them and they forward, as
 * anyone falls. poseBicycle sets the tilt again once they ride or push on.
 */
function tipBike(p: Pedestrian, bike: PavementBike, angle: number): void {
  const isRiding = bike.mode === "ride";
  // The bike's left is +X: −rotation.z leans it left, so away from them is −pushSide.
  bike.model.tilt.rotation.z = isRiding ? -angle : -bike.pushSide * angle;
  if (!isRiding) p.model.root.rotation.x = angle;
}

/** The bike's two ends on the ground (world): its middle ± half its length along its heading. */
function placeBikeEnds(p: Pedestrian, bike: PavementBike): void {
  const o = bike.model.object;
  const isApart = bike.mode === "down";
  // In the group it sits at its local offset from them; lying in the scene, at its own spot.
  const yaw = isApart ? o.rotation.y : p.heading;
  const origin = isApart ? o.position : p.object.position;
  const lx = isApart ? 0 : o.position.x;
  const lz = isApart ? 0 : o.position.z;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  // A turn about +Y by yaw: local (x, z) goes to (x cos + z sin, −x sin + z cos).
  const cx = origin.x + lx * cos + lz * sin;
  const cz = origin.z - lx * sin + lz * cos;
  const [front, rear] = bike.ends;
  front.set(cx + sin * BIKE_HALF_LENGTH, origin.y, cz + cos * BIKE_HALF_LENGTH);
  rear.set(cx - sin * BIKE_HALF_LENGTH, origin.y, cz - cos * BIKE_HALF_LENGTH);
}

/** Scratch: where a hand holds the stroller's handle. */
const handle = new Vector3();

/**
 * Pushing: the hand on the bike's side on the handlebar's nearer grip (the right hand on the left grip
 * with the bike on their right, and the other way round), the arm solved as the rider's are
 * (bicycleModel.ts reachFor). The person stands at the group's origin, upright and at height 1; the
 * bike PUSH_SIDE to that side. The other arm keeps the walk's swing.
 */
function gripHandlebar(human: HumanModel, bike: BicycleModel, side: 1 | -1): void {
  const grip = steeredGrip(bike, side === -1 ? 1 : -1).add(bike.object.position);
  // [right, left]: their right hand is on their −X side.
  reachFor(human, side === -1 ? 0 : 1, grip);
}

/**
 * Which side of the person (−1 their right, +1 their left) a pushed bike goes: away from the
 * carriageway, so it never stands out into the road where they walk its very edge (a street of 5.5 m
 * and more with no room beside the carriageway: `half − 0.2`, sidewalks.ts). The carriageway is on
 * their right when they walk the street's left side its own way, or its right side the other way
 * (Walk.side +1 is the left of from → to, Walk.dir +1 is from → to). With no walk, their right.
 */
function pushSideFor(w: Walk | null): 1 | -1 {
  if (!w) return -1;
  const isCarriagewayOnTheRight = w.side === w.dir;
  return isCarriagewayOnTheRight ? 1 : -1;
}

/** Turn `from` toward `to` (radians) by at most `max`, the short way round. */
function turnToward(from: number, to: number, max: number): number {
  const d = angleBetween(from, to);
  return from + Math.max(-max, Math.min(max, d));
}

/** A turn about +Y by `yaw` (radians) as Rapier's quaternion. */
function yawQuaternion(yaw: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

/** The turn from `from` to `to` (radians), the short way round: −π … π. */
function angleBetween(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}
