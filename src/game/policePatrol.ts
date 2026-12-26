import type RAPIER from "@dimforge/rapier3d-compat";
import { BoxGeometry, Mesh, MeshStandardMaterial, Vector3, type Scene } from "../gpu";
import { CAR_RIDE_HEIGHT } from "../physics/carBody";
import { OFFICER_KG, RIDER_KG } from "../physics/masses";
import { Vehicle, type DriveInput } from "../physics/vehicle";
import { createVehicle, setBeacons, type VehicleInstance } from "./vehicleModels";
import type { SingleFileUser } from "../world/singleFile";
import { SURFACE_GATE, type RoadGraph, type Segment } from "../world/roads";
import { laneCentreOffset } from "../world/laneChange";
import { AutoDriver, type DriveWorld } from "./autoDriver";
import { patrolRoadAhead } from "./patrolRoad";
import type { ViolationRecord } from "./traffic";
import { isPatrolStreet } from "../world/roadClass";
import { retireObject } from "../render/retire";

/**
 * 巡回中のパトカー. Violations only count once the police see them (現認): a patrol that sees one
 * turns on its 赤色の警光灯 and siren, follows the car and calls it over by loudspeaker
 * (「前の車、左に寄って止まってください」). What follows — the roadside stop, the escalation of a
 * driver who does not stop (backup, the helicopter, a 検問), the getaway and the arrest — is run by
 * pursuitDirector.ts, which sets `managed` on the units it directs; this class drives them.
 *
 * Driving goes through the same AutoDriver and physics as the robotaxi; in pursuit it may go
 * on at red signals after slowing (緊急自動車, 第39条第2項).
 */
export type PatrolState = "cruising" | "pursuing" | "ticketing" | "leaving";
/** 白黒のパトカー, 覆面パトカー or 白バイ (the models from scripts/blender/police_*.py). */
export type PatrolKind = "patrol" | "unmarked" | "shirobai";
export const PATROL_LABEL: Record<PatrolKind, string> = {
  patrol: "パトカー",
  unmarked: "覆面パトカー",
  shirobai: "白バイ",
};
/**
 * 覆面パトカー follow quietly first: an unmarked car tails a speeding car to measure it (追尾測定)
 * and only then raises its beacon and calls it over. 緊急自動車 must show the red light when acting
 * as one (道路交通法施行令 第14条), but may leave the siren off while catching speeding (同ただし書).
 */
const UNMARKED_TAIL_MS = 6000;
export type PatrolEvent = "pursuit" | "callout" | "ticket" | "lost" | null;

const SIGHT = 70; // m: shared with the Mac patrol when no line-of-sight probe is available
const CLEAR_SIGHT = 100; // m: use the longer range only when buildings can occlude the driver
const SIGHT_NEAR = 25; // m: noticed in any direction (mirrors, side windows)
const FIELD_DEG = 75; // half the field of view ahead the officers watch beyond SIGHT_NEAR
const FIELD = Math.cos((FIELD_DEG * Math.PI) / 180);
const LOST = 450; // m: the car got away (the plate was read, so a notice follows)
const STOPPED = 2.5; // s the pursued car must stand still near the patrol
const CALLOUT_EVERY = 9000; // ms between loudspeaker calls
/**
 * A pursuing unit plans its way to the car again every `everyMs` (ms of the game's clock), and at once
 * within `closingM` (m) of its route's end.
 */
export const CHASE_REPLAN = { everyMs: 2000, closingM: 15 } as const;
/** Within closingM it plans again only once the car has moved this far (m) from where the last way led. */
const CLOSING_MOVED_M = 2;
/** A way that ends farther than this (m) from the car stops short of it: the car stands off the roads. */
const CLOSING_SHORT_M = 25;
/** Look along the same street for the next plan's interval; never guess through a junction. */
const LEAD = { minSpeed: 5, maxM: 45, endMargin: 2, alignment: 0.85 } as const;

/** Units on patrol around the player at most, the first one due this long (ms) into the drive and the next every PATROL_EVERY_MS. */
export const MAX_PATROLS = 3;
export const PATROL_FIRST_MS = 7000;
export const PATROL_EVERY_MS = 10000;
/** Keep some units on side streets and others passing along the same corridor as the driver. */
export const ONCOMING_SHARE = 0.6;
/** The draw (0–1) under which a new unit is a パトカー, else under which a 白バイ, else a 覆面パトカー. */
export const PATROL_KIND_AT = { patrol: 0.5, shirobai: 0.8 } as const;
/** A unit not dealing with the player goes off duty this far (m) from them. */
export const OFF_DUTY_M = 800;
/**
 * A unit sent off after a stop still within LINGER_NEAR_M of the player LINGER_AFTER_MS later goes off
 * duty once out of view, or after LINGER_MAX_MS whatever (main.ts updatePolice).
 */
export const LINGER = { afterMs: 8000, nearM: 60, maxMs: 20000 } as const;
/** Where a unit is put: a street at least this wide and long, its middle this far from the player. */
export const SPAWN = { widthM: 5.5, lengthM: 40, nearM: 250, farM: 450 } as const;
/** main.ts spawnPatrol: this many spots tried at once before the unit waits for the next turn. */
export const SPAWN_TRIES = 4;
/**
 * A spot is taken within this many metres (horizontally) of another unit, the traffic, the player's
 * car or the taxi (main.ts isSpotClear when a unit spawns).
 */
export const SPAWN_CLEAR_M = 8;
/** The physics car's colour (the police model carries its own paint). */
export const PATROL_PAINT = 0xf4f4f2;
/** Where it patrols to: a street's middle this far from the unit, and within reach of the player. */
export const CRUISE = { nearM: 300, farM: 900, reachM: 900 } as const;
/** Within this many metres of the route's end it picks the next street to patrol to. */
export const CRUISE_ARRIVED_M = 20;
/**
 * A unit that found no way to its next street, or none worth driving, looks for another after this long
 * (ms). Why not at once: from a street that leads nowhere nearly every one is out of reach, and one unit
 * asked up to 25 times a second, 919 times in three minutes of 銀座 for 7 routes.
 */
const CRUISE_RETRY_MS = 2000;
/** Given up on its way this long (s), a patrol cruises to somewhere else. */
const STALLED_S = 10;
/** How long (ms) a unit released after a stop drives on as leaving before it patrols again. */
export const LEAVE_MS = 20000;
/** A 白バイ's physics body: half its width and half its length (m). */
export const BIKE_BODY = { halfWidth: 0.42, halfLength: 1.1 } as const;

/** The kind of a new unit for a draw `r` in [0, 1). */
export const patrolKind = (r: number): PatrolKind =>
  r < PATROL_KIND_AT.patrol ? "patrol" : r < PATROL_KIND_AT.shirobai ? "shirobai" : "unmarked";

/** Each unmarked car of a drive has another colour than the last. */
let unmarkedCars = 0;

export class PolicePatrol {
  state: PatrolState = "cruising";
  readonly car: Vehicle;
  /** Violations it saw and will ticket. */
  readonly seen: ViolationRecord[] = [];
  private readonly driver = new AutoDriver();
  private input: DriveInput = { throttle: 0, brake: 1, steer: 0, handbrake: false, brakeOnly: true };
  private readonly bar: Mesh;
  private readonly model: VehicleInstance | null;
  private readonly barMaterial: MeshStandardMaterial;
  /** Seconds since it gave up on its way while cruising (update). */
  private stalledS = 0;
  private stoppedFor = 0;
  private lastCallout = -Infinity;
  private cruiseTarget: Vector3 | null = null;
  private leaveUntil = 0;
  /** When the red lights go on in a pursuit (later for an unmarked car tailing first). */
  private lightsAt = 0;
  /** The game's clock (ms) up to which an unmarked car's quiet tail has run, or was held. */
  private tailedAt = 0;
  /**
   * In a pursuit run by pursuitScene.ts (緊急配備, the 検問): the scene decides when the car is
   * stopped or lost, so this unit neither opens the ticket nor gives up on its own. `target` is
   * where it heads (the car, or where it was last seen).
   */
  managed = false;
  target: Vector3 | null = null;
  /** The game's clock (ms) when it was sent off after a stop (null: not since it last engaged). */
  releasedAt: number | null = null;
  /** Where the last way of a pursuit was planned to. */
  private readonly chaseGoal = new Vector3(Infinity, 0, 0);
  private nextPlanAt = -Infinity;
  private ledTarget = false;
  /** No next street is looked for before this (the game's clock, ms). */
  private cruiseAgainAt = -Infinity;
  /** A newly placed car with no legal route goes off duty after the asynchronous reply. */
  routeUnavailable = false;

  constructor(
    scene: Scene,
    world: RAPIER.World,
    private readonly groundAt: (x: number, z: number) => number | null,
    /**
     * The game's clock (ms, main.ts gameNow): the lights' tail, the callouts and the release are
     * set here and compared in update() and main.ts against the frame's `now`, which is that clock.
     * Why not performance.now() here (as before): the frame's `now` became the game's clock, and a
     * time set on the wall clock and compared on the game's drifts apart on a slow page.
     */
    private readonly clock: () => number,
    readonly kind: PatrolKind = "patrol",
  ) {
    // The physics car drives; the police model (scripts/blender/police_*.py) is what is seen. Its
    // origin is on the ground, the physics body's at chassis height. A 白バイ gets a bike-sized body.
    const isBike = kind === "shirobai";
    this.car = new Vehicle(
      world,
      {
        color: PATROL_PAINT,
        halfWidth: isBike ? BIKE_BODY.halfWidth : undefined,
        halfLength: isBike ? BIKE_BODY.halfLength : undefined,
      },
      kind,
    );
    this.setOfficerOut(false);
    this.barMaterial = new MeshStandardMaterial({ color: 0x550000, emissive: 0x000000 });
    this.bar = new Mesh(new BoxGeometry(1.1, 0.14, 0.32), this.barMaterial);
    this.model = createVehicle(kind, kind === "unmarked" ? unmarkedCars++ : undefined);
    if (this.model) {
      for (const child of this.car.object.children) child.visible = false;
      this.model.object.position.y = -CAR_RIDE_HEIGHT;
      this.car.object.add(this.model.object);
    } else {
      this.bar.position.set(0, 0.86, -0.15);
      this.car.object.add(this.bar);
    }
    scene.add(this.car.object);
  }

  /** What it holds of the single-file streets ahead (AutoDriver.singleFile), for the traffic to count. */
  get singleFile(): SingleFileUser {
    return this.driver.singleFile;
  }

  get position(): Vector3 {
    return this.car.object.position;
  }

  /**
   * Who is aboard: two officers in a car (driver on the right, the other beside them), the rider on
   * a 白バイ. At a roadside stop one officer is out at the window (pursuitDirector.ts), so one fewer.
   */
  setOfficerOut(out: boolean): void {
    const isBike = this.kind === "shirobai";
    if (isBike) {
      this.car.setOccupants(out ? [] : [{ seat: "rider", kg: RIDER_KG }]);
      return;
    }
    const driver = { seat: "driver" as const, kg: OFFICER_KG };
    this.car.setOccupants(out ? [driver] : [driver, { seat: "front", kg: OFFICER_KG }]);
  }

  /** Put the patrol on a street 250–450 m from `near`, cruising. */
  spawn(graph: RoadGraph, world: DriveWorld, near: Vector3, forward?: Vector3): boolean {
    if (forward) {
      const spot = patrolRoadAhead(
        graph,
        near,
        forward,
        {
          min: SPAWN.nearM + Math.random() * 100,
          max: SPAWN.farM,
          width: SPAWN.widthM,
          before: SPAWN.lengthM / 2,
          after: SPAWN.lengthM / 2,
          oncoming: true,
        },
        world,
      );
      const isOncoming = spot && spot.pos.distanceTo(near) > SPAWN.nearM;
      if (isOncoming) {
        this.enterLane(spot.seg, spot.pos, spot.along.negate());
        // The original point on this street, never a moving target while on patrol.
        return this.cruise(world, near, near.clone());
      }
    }
    const streets = graph.segments.filter((seg) => {
      const isTooSmall = seg.line.width < SPAWN.widthM || seg.length < SPAWN.lengthM;
      if (!isPatrolStreet(seg.line) || isTooSmall || seg.closed) return false;
      const d = graph.sample(seg, seg.length / 2).pos.distanceTo(near);
      return d > SPAWN.nearM && d < SPAWN.farM;
    });
    const seg: Segment | undefined = streets[Math.floor(Math.random() * streets.length)];
    if (!seg) return false;
    const dir: 1 | -1 = seg.oneway !== 0 ? (seg.oneway as 1 | -1) : Math.random() < 0.5 ? 1 : -1;
    const { pos, dir: d } = graph.sample(seg, seg.length / 2);
    this.enterLane(seg, pos, d.multiplyScalar(dir));
    return this.cruise(world, near);
  }

  private enterLane(seg: Segment, pos: Vector3, travel: Vector3): void {
    // The left lane's centre (laneChange.ts), not a quarter of the GSI 幅員 (which may hold the pavement).
    const at = pos.add(new Vector3(travel.z, 0, -travel.x).multiplyScalar(laneCentreOffset(seg, 0)));
    at.y = (this.groundAt(at.x, at.z) ?? at.y) + CAR_RIDE_HEIGHT;
    this.car.setCoasting(true);
    this.car.teleport(at, Math.atan2(travel.x, travel.z));
    this.car.syncVisuals();
    this.driver.place(at, Math.atan2(travel.x, travel.z));
  }

  /** Whether the officers would notice something happening at `p`. */
  sees(p: Vector3, sight?: (from: Vector3, to: Vector3) => boolean): boolean {
    if (this.state === "ticketing") return false;
    const here = this.car.position();
    const dx = p.x - here.x;
    const dz = p.z - here.z;
    const d = Math.hypot(dx, dz);
    const reach = sight ? CLEAR_SIGHT : SIGHT;
    const isBeyond = d > reach || Math.abs(p.y - here.y) > SURFACE_GATE + 0.08 * d;
    if (isBeyond) return false;
    const yaw = this.car.yaw();
    const inView = d < SIGHT_NEAR || dx * Math.sin(yaw) + dz * Math.cos(yaw) > FIELD * d;
    return inView && (sight?.(here, p) ?? true);
  }

  /** A violation it saw: chase the car (an unmarked car tails it quietly first). */
  witness(record: ViolationRecord): PatrolEvent {
    this.seen.push(record);
    if (this.state === "pursuing") return null;
    this.driver.cancelPlanning();
    this.nextPlanAt = -Infinity;
    this.state = "pursuing";
    this.stoppedFor = 0;
    this.releasedAt = null;
    // The pursuit's end (stopped, lost) is decided by pursuitDirector.ts, also during an unmarked
    // car's quiet tail: a stop then waits for its lights rather than opening a ticket at once.
    this.managed = true;
    this.tailedAt = this.clock();
    this.lightsAt = this.tailedAt + (this.kind === "unmarked" ? UNMARKED_TAIL_MS : 0);
    return this.kind === "unmarked" ? null : "pursuit";
  }

  /**
   * Red lights on (pursuing past the quiet tail, or ticketing). As of the last `update`: a tail held under a
   * story is put off there, so read during a pause this may tell lights the car does not show.
   */
  get lightsOn(): boolean {
    const isPursuing = this.state === "pursuing" || this.state === "ticketing";
    return isPursuing && this.clock() >= this.lightsAt;
  }

  /**
   * Called in as backup (緊急配備): pursuing at once with the lights and siren on, toward
   * `target` (the scene moves it as the car goes).
   */
  join(target: Vector3): void {
    this.driver.cancelPlanning();
    this.nextPlanAt = -Infinity;
    this.state = "pursuing";
    this.managed = true;
    this.releasedAt = null;
    this.target = target;
    this.stoppedFor = 0;
    this.lightsAt = this.clock();
    this.lastCallout = this.clock();
  }

  /** Stop where it is with the lights on (the car has stopped, or it is posted at a 検問). */
  hold(): void {
    this.driver.cancelPlanning();
    this.state = "ticketing";
    this.lightsAt = Math.min(this.lightsAt, this.clock());
  }

  /** Put it at `at` facing `yaw` and hold it there (behind the stopped car, across a lane). */
  placeAt(at: Vector3, yaw: number): void {
    const p = at.clone();
    p.y = (this.groundAt(p.x, p.z) ?? p.y) + CAR_RIDE_HEIGHT;
    this.car.teleport(p, yaw);
    this.car.syncVisuals();
    this.driver.place(p, yaw);
    this.hold();
  }

  /** The car got away (or the case is closed): back on patrol, nothing seen kept. */
  giveUp(world: DriveWorld | null, near: Vector3): void {
    this.seen.length = 0;
    this.managed = false;
    this.target = null;
    this.state = "cruising";
    if (world) this.cruise(world, near);
  }

  /** The ticket was handed over: drive on, siren off. */
  release(world: DriveWorld, near: Vector3): void {
    this.seen.length = 0;
    this.managed = false;
    this.target = null;
    this.releasedAt = this.clock();
    this.state = "leaving";
    this.leaveUntil = this.clock() + LEAVE_MS;
    this.cruise(world, near);
  }

  step(timestep: number): void {
    if (!this.car.isCoasting) this.car.update(timestep, this.input);
  }

  dispose(): void {
    this.driver.cancelPlanning();
    retireObject(this.car.object);
    this.car.dispose();
  }

  /**
   * A moving car's last position would be a destination to brake to a standstill at.
   * Lead it only along the last leg that both cars are following, up to its end.
   */
  private chaseAim(world: DriveWorld, goal: Vector3, speed: number): Vector3 {
    const step = this.driver.route?.steps.at(-1);
    const canLead = step && speed > LEAD.minSpeed && Number.isFinite(this.nextPlanAt);
    if (!canLead) return goal;
    const { seg, dir } = step;
    const on = world.graph.nearestOn(seg, goal);
    const isOnLeg = on.dist <= seg.line.width / 2;
    if (!isOnLeg) return goal;
    const movement = goal.clone().sub(this.chaseGoal).setY(0);
    const along = world.graph.sample(seg, on.s).dir.multiplyScalar(dir);
    const isFollowing =
      movement.length() > CLOSING_MOVED_M && movement.normalize().dot(along) >= LEAD.alignment;
    if (!isFollowing) return goal;
    const room = (dir === 1 ? seg.length - on.s : on.s) - LEAD.endMargin;
    const lead = Math.min(room, LEAD.maxM, (speed * CHASE_REPLAN.everyMs) / 1000);
    const hasRoom = lead > CLOSING_MOVED_M;
    return hasRoom ? world.graph.sample(seg, on.s + dir * lead).pos.setY(goal.y) : goal;
  }

  update(
    dt: number,
    world: DriveWorld,
    ground: { hasCollider: boolean; night: boolean },
    player: { position: Vector3; speed: number },
    now: number,
    /** A story is told (pursuitDirector.story): the player's car is held, and with it a quiet tail. */
    isStoryOn: boolean,
  ): PatrolEvent {
    let event: PatrolEvent = null;
    const isPursuing = this.state === "pursuing" || this.state === "ticketing";
    const here = this.car.position();
    const gap = Math.hypot(player.position.x - here.x, player.position.z - here.z);
    if (this.state === "pursuing") {
      // Follow the car: re-plan toward it as it moves (a managed unit toward where it was seen).
      const goal = this.managed && this.target ? this.target : player.position;
      const drive = { ...world, isEmergency: now >= this.lightsAt };
      // Within 15 m of the route's end it is planned again at once, on the page, as the car moves on:
      // each new route is that short again. Why not ask the worker there too: the car holds the brake
      // until a reply, the next frame asks again, and it stood 15 m short of the car it chased, posting
      // a request every few frames (tests/drivingRouteWorker.test.ts). Why not on every frame: for a
      // goal that has not moved the answer is the way it already drives, and following a car through
      // 銀座 the search was 18 % of the page's time. A way that stops short waits for its turn below:
      // the next one would end where it did.
      const route = this.driver.route;
      const isNearEnd = route !== null && this.driver.remaining < CHASE_REPLAN.closingM;
      const isShort = isNearEnd && route.points.at(-1)!.distanceTo(goal) > CLOSING_SHORT_M;
      const isClosingIn = isNearEnd && !isShort;
      const hasMoved = this.chaseGoal.distanceTo(goal) > CLOSING_MOVED_M;
      const hasSlowed = this.ledTarget && player.speed <= LEAD.minSpeed;
      const isDue = !this.driver.planning && (now >= this.nextPlanAt || hasSlowed);
      const hasPlanner = world.planner !== undefined;
      const isPlanning = isClosingIn ? hasMoved || hasSlowed : isDue;
      if (isPlanning) {
        const aim = drive.isEmergency ? this.chaseAim(world, goal, player.speed) : goal;
        this.ledTarget = aim !== goal;
        this.nextPlanAt = now + CHASE_REPLAN.everyMs;
        this.chaseGoal.copy(goal);
        if (isClosingIn || !hasPlanner) this.driver.plan(drive, aim);
        else void this.driver.planAsync(drive, aim);
      }
      // Why not let the tail run on under a story: pursuitDirector.begin refuses the pursuit it ends in, and
      // after an identification no stop's end comes to send the unit off. It stayed on the car with its
      // lights and siren on and no pursuit, and 移動, 復帰 and the day's end were refused from then on.
      const isTailing = this.kind === "unmarked" && this.lastCallout < this.lightsAt;
      const isTailHeld = isStoryOn && isTailing;
      // Why not put it off by dt: the game's clock also runs on frames that update no unit (paused, 設定,
      // the map, a replay). A pause in the story ran the tail out, and the unit was left as above.
      if (isTailHeld) this.lightsAt += now - this.tailedAt;
      this.tailedAt = now;
      // The unmarked car's beacon comes up when its tail is done: that is when the pursuit shows.
      const isLightsUp = now >= this.lightsAt;
      if (this.kind === "unmarked" && isLightsUp && this.lastCallout < this.lightsAt) event = "pursuit";
      if (isLightsUp && now - this.lastCallout > CALLOUT_EVERY) {
        this.lastCallout = now;
        event ??= "callout";
      }
      const isPulledOver = gap < 22 && Math.abs(player.speed) < 1;
      this.stoppedFor = isPulledOver ? this.stoppedFor + dt : 0;
      if (this.stoppedFor > STOPPED && !this.managed) {
        this.state = "ticketing";
        event = "ticket";
      }
      if (gap > LOST && !this.managed) {
        this.state = "cruising";
        event = "lost";
      }
    } else if (this.state === "leaving" && now > this.leaveUntil) {
      this.state = "cruising";
    }
    if (this.state === "cruising" || this.state === "leaving") {
      const isArrived =
        !this.driver.planning && (!this.driver.route || this.driver.remaining < CRUISE_ARRIVED_M);
      if (isArrived && now >= this.cruiseAgainAt) {
        this.cruiseAgainAt = now + CRUISE_RETRY_MS;
        this.cruise(world, player.position);
      }
    }
    this.car.setCoasting(!ground.hasCollider);
    const pose = { position: this.car.position(), yaw: this.car.yaw(), speed: this.car.forwardSpeed() };
    const drive = { ...world, isEmergency: this.state === "pursuing" && now >= this.lightsAt };
    const { input, gaveUp } = this.driver.update(dt, drive, pose);
    // Given up on its way (stuck after every go, or blocked for good): somewhere else, after a pause, as
    // the robotaxi starts again. Why: it held its brake where it was for good, and the traffic and the
    // player's car stood behind it in a street too narrow to go by (西新宿, 2026-12).
    const isStalled = gaveUp !== null && this.state === "cruising";
    this.stalledS = isStalled ? this.stalledS + dt : 0;
    if (this.stalledS > STALLED_S) {
      this.stalledS = 0;
      this.cruise(world, player.position);
    }
    // Ticketing: stand behind the stopped car.
    this.input = this.state === "ticketing" ? { ...input, throttle: 0, brake: 1, brakeOnly: true } : input;
    if (!ground.hasCollider) this.car.coast(dt, this.input, this.groundAt);
    this.car.syncVisuals();
    this.car.lightOverride = {
      brake: this.driver.braking,
      left: this.driver.signal === "left",
      right: this.driver.signal === "right",
    };
    this.car.updateLights(ground.night);
    // 赤色の警光灯: flashing while pursuing and while issuing the ticket.
    const isLit = isPursuing && now >= this.lightsAt;
    const isFlashOn = isLit && Math.floor(now / 180) % 2 === 0;
    this.barMaterial.emissive.setHex(isFlashOn ? 0xff1a1a : 0x000000);
    if (this.model) {
      setBeacons(this.model, isLit, now);
      for (const w of this.model.wheels) w.rotation.x += (this.car.forwardSpeed() * dt) / 0.334;
    }
    return event;
  }

  /** A random street 300–900 m away to patrol toward. */
  private nextStreet(world: DriveWorld, near: Vector3): Vector3 | null {
    const graph = world.graph;
    const here = this.car.position();
    const streets = graph.segments.filter((seg) => {
      if (!isPatrolStreet(seg.line) || seg.line.width < SPAWN.widthM || seg.closed) return false;
      const p = graph.sample(seg, seg.length / 2).pos;
      const d = p.distanceTo(here);
      return d > CRUISE.nearM && d < CRUISE.farM && p.distanceTo(near) < CRUISE.reachM;
    });
    const seg = streets[Math.floor(Math.random() * streets.length)];
    return seg ? graph.sample(seg, seg.length / 2).pos : null;
  }

  private cruise(world: DriveWorld, near: Vector3, target = this.nextStreet(world, near)): boolean {
    if (!target) return false;
    this.cruiseTarget = target;
    const hasPlanner = world.planner !== undefined;
    if (hasPlanner) {
      this.routeUnavailable = false;
      void this.driver.planAsync(world, this.cruiseTarget).then((planned) => {
        const failed = planned === false && this.driver.route === null;
        if (failed) this.routeUnavailable = true;
      });
      return true;
    }
    return this.driver.plan(world, this.cruiseTarget);
  }
}
