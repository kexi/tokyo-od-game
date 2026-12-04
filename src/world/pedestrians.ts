import RAPIER from "@dimforge/rapier3d-compat";
import { Vector3, type Group, type Object3D, type Scene } from "three";
import { log } from "../log";
import { MassiveBody, massContactsFor } from "../physics/massContacts";
import { personKg } from "../physics/masses";
import { retireObject } from "../render/retire";
import { animateHuman, createHuman, disposeHuman, FILM_GRIP, poseFilming, type HumanModel } from "./human";
import type { SidewalkNetwork, Walk } from "./sidewalks";
import {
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
  PUSH_FOREARM,
  PUSH_UPPER_ARM,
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

/**
 * A number in [0, 1) from a person's id, for picking who pushes a stroller: murmur3's finaliser.
 * Why not profileFor's multiplicative hash with another salt: consecutive ids step its values by a
 * constant, so with a salt next to the age's (h(3)) the pick would follow the age band.
 * Why a hash of the id and not Pedestrians' spawnSeed: drawing from that sequence would move every
 * later spawn's spot (and the tests pinning them).
 */
export function strollerHash(id: number): number {
  let h = (id ^ STROLLER_SALT) >>> 0;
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
  return new MassiveBody(kg + STROLLER_KG.value, PUSHER_YAW_INERTIA, BODY_GRIP, "person");
}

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
  const isFemale = (h(2) % GIVEN.length) % 2 === 0;
  return personKg(AGES[h(3) % AGES.length], isFemale, heightScale);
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
      this.dropBody(p);
      // Where they are now, so the next frame's motion is not the jump of the frame itself.
      p.mass.x = p.object.position.x;
      p.mass.z = p.object.position.z;
    }
  }

  /** New road network (area change or re-anchoring): everyone finds their street again. */
  setNetwork(network: SidewalkNetwork | null): void {
    this.network = network;
    for (const p of this.list) p.walk = null;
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
      this.step(p, dt, car, carSpeed, carForward);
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
      // The stroller's box turns with them (the capsule alone is the same either way round).
      if (p.stroller) p.body?.setNextKinematicRotation(yawQuaternion(p.heading));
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

  /**
   * Where the autopilot and the robotaxi must not drive (TaxiWorld.obstacles): everyone's feet, and the
   * centre of each stroller (0.8 m in front of whoever pushes it, or where it was left standing).
   * People talking are left out, as before (the player stands with them).
   */
  obstaclePoints(): Vector3[] {
    const points: Vector3[] = [];
    for (const p of this.list) {
      if (p.state === "talk") continue;
      points.push(p.object.position);
      if (p.stroller) points.push(p.stroller.centre);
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
    return p.state === "walk" && !p.stroller;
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
    if (p.stroller) p.stroller.turnTo = toFace;
    else p.heading = toFace;
  }

  endTalk(p: Pedestrian): void {
    if (p.state === "talk") p.state = "walk";
  }

  private step(p: Pedestrian, dt: number, car: Vector3, carSpeed: number, carForward: Vector3): void {
    p.stateTime += dt;
    const pos = p.object.position;
    const m = p.mass;
    const ride = p.stroller;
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
      const t = Math.min(1, p.stateTime / 0.4);
      p.object.rotation.set(t * (Math.PI / 2), p.heading, 0);
      return;
    }
    if (p.state === "fallen") {
      // Tip over, lie for a moment, then get back up.
      const t = p.stateTime;
      p.object.rotation.x =
        t < 0.4 ? (t / 0.4) * (Math.PI / 2) : t < 3 ? Math.PI / 2 : Math.max(0, Math.PI / 2 - (t - 3) * 2);
      if (t > 3.8) {
        p.state = "walk";
        p.object.rotation.x = 0;
      }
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
    if (isThreatened && p.state !== "dodge" && p.profile.id % 5 !== 0) {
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
    if (p.state === "walk" && network && p.walk) {
      const step = network.advance(p.walk, speed * dt, p.profile.id, this.car, pos, speed);
      const dx = step.target.x - pos.x;
      const dz = step.target.z - pos.z;
      const gap = Math.hypot(dx, dz);
      // Chase the walking line a little faster than the walk, so a dodge or a corner is made up.
      const pace = (step.crossing ? 1.25 : 1) * speed;
      const move = Math.min(gap, pace * 1.5 * dt);
      const nx = pos.x + (gap > 0.02 ? (dx / gap) * move : 0);
      const nz = pos.z + (gap > 0.02 ? (dz / gap) * move : 0);
      // Only a crossing leg may step onto the carriageway; anyone else stops at the kerb (and, if
      // that goes on, picks a walking line on their own side again).
      const isStepOff = !step.crossing && network.isRoadway(nx, nz) && !network.isRoadway(pos.x, pos.z);
      if (isStepOff) {
        p.blocked += dt;
        if (p.blocked > 1.5) {
          p.walk = null;
          p.blocked = 0;
        }
      } else if (gap > 0.02) {
        p.blocked = 0;
        pos.x = nx;
        pos.z = nz;
        p.heading = turnToward(p.heading, Math.atan2(dx, dz), dt * 6);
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
      if (isBlocked) {
        turn(Math.PI * (0.5 + ((p.profile.id * 7 + Math.floor(p.stateTime * 10)) % 10) / 10));
      } else {
        pos.x += dx;
        pos.z += dz;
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
    p.phase += dt * speed * 4.2;
    // Both hands on the handle: no umbrella (the hood stays as it is).
    animateHuman(p.model, p.phase, speed, this.raining && !ride);
    if (ride) this.pushStroller(p, ride, Math.hypot(pos.x - x0, pos.z - z0), dt);
  }

  /**
   * The push pose over the walk (as the umbrella: the legs keep animateHuman's stride), the wheels
   * rolled by the distance walked, the casters swivelled into the turn, and the stroller's centre.
   */
  private pushStroller(p: Pedestrian, ride: StrollerRide, moved: number, dt: number): void {
    for (const k of [0, 1] as const) {
      p.model.arms[k].rotation.set(PUSH_UPPER_ARM, 0, 0);
      p.model.forearms[k].rotation.set(PUSH_FOREARM, 0, 0);
    }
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
      p.phase += dt * p.speed * 4.2;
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
      // Off the streets (a plaza, a park) only where there is a network to be off: before the first one
      // arrives everyone's walk is null.
      const isOffStreet = this.network !== null && walk === null;
      const p = this.spawn(new Vector3(x, g, z), a * 3.1, isOffStreet);
      p.walk = walk;
    }
  }

  /** Whether the person with this id is to push a stroller now (the share, the model, the cap). */
  private wantsStroller(id: number, isOffStreet: boolean): boolean {
    const share = this.strollerShare?.(isOffStreet) ?? 0;
    const hasRoom = this.strollers() < this.strollerMax;
    return hasRoom && hasStrollerModel() && picksStroller(id, share);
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

  private spawn(at: Vector3, heading: number, isOffStreet = false): Pedestrian {
    const id = this.nextId++;
    // Decided before the model is made (the stroller follows the height scale) and from the id's hash
    // alone, so the spawn sequence (spawnSeed) and everyone's looks stay as they were.
    const isPusher = this.wantsStroller(id, isOffStreet);
    const drawn = profileFor(id);
    const profile = isPusher ? { ...drawn, role: STROLLER_ROLE } : drawn;
    const pick = <T>(arr: T[], salt: number) => arr[Math.abs(Math.imul(profile.id, 31 + salt)) % arr.length];
    const colors = {
      shirt: pick(SHIRTS, 1),
      pants: pick(PANTS, 2),
      skin: pick(SKIN, 3),
      hair: pick(HAIR, 4),
      umbrella: pick([0x223355, 0xaa2233, 0x226644, 0xeeeeee], 5),
    };
    const height = 0.92 + (profile.id % 7) * 0.025;
    const kg = pedestrianKg(profile.id, height);
    const model = createHuman(colors, height, profile.id);
    // How to build them again for a saved violation's replay (replayClip.ts).
    model.root.userData.replay = {
      type: "human",
      colors,
      height,
      variant: profile.id,
      ...(isPusher && { stroller: true }),
    };
    model.root.position.copy(at);
    this.scene.add(model.root);
    const speed = isPusher
      ? STROLLER_PACE.value + (profile.id % 3) * STROLLER_PACE_STEP.value
      : 1.1 + (profile.id % 5) * 0.12;
    const p: Pedestrian = {
      profile,
      object: model.root,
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
      mass: isPusher ? pusherMass(kg) : new MassiveBody(kg, kg * 0.025, BODY_GRIP, "person"),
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
    retireObject(p.object);
    this.list.splice(i, 1);
  }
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
