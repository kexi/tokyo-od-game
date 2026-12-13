import { Vector3 } from "../gpu";
import { log, warn } from "../log";
import { carriagewayWidth } from "../world/laneChange";
import type { RoadGraph, Segment } from "../world/roads";
import type { AdoptedCar, CarPilot, KerbRider, PilotStep } from "../world/traffic-ai";
import {
  DOOR_DELAY_S,
  DOOR_S,
  doorShare,
  HOLD_MAX_S,
  isBlinkLit,
  kerbShift,
  mustYield,
  PULL_FROM_M,
  pullInRamp,
  pullInShare,
  pullOutLength,
  pullOutShare,
  QUEUE_M,
  QUEUE_S,
  STUCK_S,
  SIGNAL_S,
  TERMINUS_S,
  YIELD_STANDING_S,
  AT_REST_MPS,
  type YieldPlayer,
} from "./busStop";
import { chooseExit, trackM, type RouteLine, type RouteMemo, type RouteStep } from "./routeMatch";
import type { Phase } from "./schedule";

/**
 * The pilot of a 都営バス driven as a traffic car (TrafficAI.adopt, CarPilot; design §3.2, §3.5,
 * knowledge/transit-buses.md): which road it takes at each junction (PR C's matcher along its
 * pattern's shape), how fast it cruises (the rubber band to its ledger entry's reference position)
 * and where it halts (the front door at a stop's pole). The traffic does the rest: signals, the look
 * ahead, the body and the collisions.
 *
 * It keeps its own chain of the roads it has handed the traffic, each with the shape distance at its
 * end, because CarPilot.next gets only the road it extends from (`last`) and is asked ahead of the
 * car. Its own distance along the shape is interpolated on the road it is on, from where the chain
 * was anchored. On a new graph (setGraph re-keys every road) it anchors again from where the car
 * stands (trackM). Nothing here reads a clock (the dwell counts the traffic's dt), draws from the
 * traffic's random state or calls TrafficAI.release (the owner, src/world/transit.ts, does, outside
 * the traffic's update).
 *
 * At a stop (design §3.5, busStop.ts): it signals left, pulls in to the kerb (shiftAt), stands with
 * its front door at the pole, opens and shuts its doors, holds for time when early, signals right,
 * waits for the player's car coming up on its right (第31条の2) and pulls out. Its doors and
 * indicators are state here (`look`); Transit puts them on the model (busBody.ts).
 */

/** The shape distance at which the rubber band's errors start: late beyond 40 m, early beyond 60 m. */
export const LATE_M = 40;
export const EARLY_M = -60;
/** Cruise: min(limit, 50 km/h) × 0.85, three quarters of that when early (design §3.2). */
const CRUISE_CAP_MPS = 50 / 3.6;
const CRUISE_SHARE = 0.85;
const EARLY_SHARE = 0.75;
/**
 * The front door's centre ahead of the bus's centre (m): bus.glb's door opening runs z 4.90 → 3.95
 * (scripts/blender/bus.py DOOR_F).
 */
export const FRONT_DOOR_Z = 4.425;
/** A pole projects onto a road within this (m); farther, the stop is passed (design §3.5). */
const POLE_REACH_M = 25;
/** The roads (the one the bus is on and those after) a pole may project onto. */
const POLE_ROADS = 5;
/** A pole's road must hold its stop's shape distance within this (m): not the other pass of a shape. */
const POLE_WINDOW_M = 30;
/** Within this route distance of a pole (m) the bus decides whether to call there (design §3.5). */
const APPROACH_M = 60;

/**
 * The route distance to a pole (m) at which a bus at `speed` decides on it: APPROACH_M, or farther
 * so its left indicator is on SIGNAL_S before the pull-in starts at PULL_FROM_M before its rest (施行
 * 令第21条), with 5 m to spare. Why not APPROACH_M alone: at the 40 km/h roads' cruise (9.4 m/s) 3 s
 * is 28 m, so the pull-in started at 28 m and ended 5 m short of the rest point, and a bus pulled in
 * 3 m stood 4.3° askew (tests/transitBusStops.test.ts).
 */
function approachOf(speed: number): number {
  return Math.max(APPROACH_M, FRONT_DOOR_Z + PULL_FROM_M + SIGNAL_S * speed + 5);
}
/** Standing: slower than this (m/s) and within this of its halt (m). */
const STANDING_MPS = 0.2;
const STANDING_M = 1.5;
/** The dwell at a stop (s): 8–20 by the trip and the stop, 6 when late (design §3.5, §4). */
const DWELL_MIN_S = 8;
const DWELL_SPAN_S = 12;
const DWELL_LATE_S = 6;
/** The share of stops called at (the first and the last always): design §3.5's assumption. */
const CALL_SHARE = 0.85;
/** The record's place is measured this long after it stands (s): it creeps the last few cm first. */
const SETTLE_S = 3;
/** The braking a bus may use to call at a stop it decides on (m/s²): gentler than the traffic's 5. */
const CALL_DECEL = 2.5;

/** What the owner says the bus follows: its entry's reference and phase; null when it has none. */
export type PilotReference = { m: number | null; phase: Phase } | null;

/** One pattern's shape and poles in a graph's frame (the owner builds one per graph and pattern). */
export type PilotRoute = {
  line: RouteLine;
  /** Each stop's pole in the graph's frame (x, z), in the order of the pattern's stops. */
  poles: ReadonlyArray<{ x: number; z: number }>;
};

/** What a pilot needs from its owner: the same for all the buses of one Transit. */
export type PilotWorld = {
  /** The graph the traffic drives now. */
  graph(): RoadGraph | null;
  /** The pattern's route in `graph`'s frame. */
  route(graph: RoadGraph, pattern: number): PilotRoute;
  memo: RouteMemo;
  /** The patterns whose bridge was logged already (transit_route_bridged once a pattern). */
  bridgedPatterns: Set<number>;
  /** The player's car as it was this frame, for the start-off protection (null or absent: none). */
  player?: () => YieldPlayer | null;
  /** Whether another 都営バス stands ahead of `car` within `withinM` on its line (absent: never). */
  busAhead?: (car: AdoptedCar, withinM: number) => boolean;
};

/** A bus's trip as the pilot sees it. */
export type PilotTrip = {
  busId: string;
  /** The trip followed when it appeared (seeds the dwell and the stops called at). */
  tripId: string;
  pattern: number;
  patternId: string;
  stopIds: readonly string[];
  stopM: readonly number[];
};

/** A road of the chain: driven from s0 (shape distance m0 there) to its end (shape distance endM). */
type Link = { seg: Segment; dir: 1 | -1; s0: number; m0: number; endM: number; key: string | null };

export type CallKind = "first" | "stop" | "terminus";

/**
 * A stop called at, as transit_bus_stop logs it: made when the bus stands (doorOffM, kerbGapM),
 * holdS and yieldS filled in when it leaves.
 */
export type StopRecord = {
  stopIndex: number;
  kind: CallKind;
  dwellS: number;
  holdS: number;
  yieldS: number;
  doorOffM: number;
  /** How far it pulled in from its lane's centre (m). */
  shiftM: number;
  /** Its left side's distance inside the carriageway's edge, at its centre (m; null: no graph). */
  kerbGapM: number | null;
  errM: number | null;
  /** It stood short of its pole behind something (QUEUE_S) and called there. */
  queued: boolean;
};

/** A stop it calls at, from the decision to the moment it pulls out. */
type Call = {
  stop: number;
  kind: CallKind;
  stage: "approach" | "standing" | "closing" | "signalling" | "done";
  /** Seconds in the stage. */
  t: number;
  /** It stands where it is (put at or past its first pole, or queued): no pole to line up with. */
  here: boolean;
  queued: boolean;
  dwellLeft: number;
  dwellS: number;
  holdChecked: boolean;
  holding: boolean;
  holdS: number;
  yieldS: number;
  /** Of yieldS, the seconds the player's car has been at rest on end (YIELD_STANDING_S). */
  restYieldS: number;
  /** Its place has been measured again SETTLE_S after it stood (the record's doorOffM, kerbGapM). */
  settled: boolean;
  /** The whole pull-in (m left of the lane's centre). */
  shift: number;
  /** Metres of the pole's road before where the centre rests (the pull-in starts on it). */
  roadRoom: number;
  /** The pilot's clock when the left indicator came on. */
  leftAt: number | null;
  /** Where the pull-in ramp runs (m before the rest point), once the indicator has been on SIGNAL_S. */
  ramp: { from: number; to: number } | null;
  /** Its distance to the rest point when the indicator had been on SIGNAL_S (the ramp starts there or nearer). */
  gateAt: number | null;
  /** Seconds standing short of its halt within QUEUE_M. */
  blockedS: number;
  record: StopRecord | null;
};

/** What the bus shows: the doors' share open (0–1) and whether each indicator is lit this frame. */
export type BusLook = { doors: number; left: boolean; right: boolean };

/** FNV-1a: a stable number in [0, 1) from a text (the trip and the stop), not the traffic's draw. */
export function shareOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0) / 0x1_0000_0000;
}

/** The cruise of a bus (m/s) on a road whose limit is `limitMps`, `errorM` behind its reference. */
export function cruiseFor(limitMps: number, errorM: number | null): number {
  const base = Math.min(limitMps, CRUISE_CAP_MPS) * CRUISE_SHARE;
  if (errorM === null) return base;
  if (errorM > LATE_M) return limitMps;
  if (errorM < EARLY_M) return base * EARLY_SHARE;
  return base;
}

const POLE = new Vector3();

export class BusPilot implements CarPilot {
  /** The car it drives (set by the owner after adopt()). */
  car: AdoptedCar | null = null;
  /** What it follows, set by the owner once a ledger update. */
  reference: PilotReference = null;
  /** Its own distance along the shape (m), never going back on one graph. */
  selfM: number;
  /** The reference minus selfM at the last frame (null: no reference). */
  errorM: number | null = null;
  /** The route was lost ahead (the matcher found no road): where, along the shape. */
  lost: { atM: number } | null = null;
  /** The route ends ahead: at the shape's end, or at the graph's edge (nothing to log). */
  ended: "terminus" | "edge" | null = null;
  /** It stands at its last stop (the trip is done): the owner retires it once out of sight. */
  finished = false;
  /** The stops called at, for the owner and the tests. */
  readonly calls: StopRecord[] = [];

  private graph: RoadGraph | null = null;
  private route: PilotRoute | null = null;
  private chain: Link[] = [];
  /** The rest of a bridge (RouteLeg.steps after the first), handed one at a time. */
  private bridge: RouteStep[] = [];
  /** The memo keys the chain was extended from on this graph: a key asked again is a loop. */
  private extended = new Set<string>();
  private nextStop: number;
  /** The stop it is calling at: decided, then standing (dwell counting down). */
  private call: Call | null = null;
  /** Stops decided against (passed): not decided again. */
  private passed = new Set<number>();
  /** Seconds and metres it has driven itself (the traffic's dt, its speed): no clock of its own. */
  private clock = 0;
  private odo = 0;
  /** Route distance from the centre to where it comes to rest for its call (m; Infinity: none). */
  private restAhead = Infinity;
  /** The pull-out after a stop (or a call given up): from `fromOdo`, `shift` back to 0 over `len` m. */
  private leaving: { fromOdo: number; shift: number; len: number } | null = null;
  private signal: "left" | "right" | null = null;
  private signalAt = 0;
  private primed = false;
  /** What standingRider gives while it stands (one, made at the first ask). */
  private rider: KerbRider | null = null;

  constructor(
    private readonly world: PilotWorld,
    readonly trip: PilotTrip,
    startM: number,
  ) {
    this.selfM = startM;
    const stopM = trip.stopM;
    // The first stop ahead (a bus put just past a pole does not call there).
    let k = 0;
    while (k < stopM.length - 1 && stopM[k] < startM - 5) k++;
    this.nextStop = k;
  }

  // ---------- CarPilot ----------

  next(graph: RoadGraph, last: PilotStep, endNode: number, options: Segment[]): PilotStep | null {
    const car = this.car;
    if (!car) return null;
    if (graph !== this.graph) this.anchor(graph, car);
    const route = this.route;
    if (!route) return null;
    const i = this.findLink(last);
    // A road the chain does not know: not the pilot's to extend (the traffic asks from its own route).
    if (i < 0) return null;
    const isEarlier = i < this.chain.length - 1;
    if (isEarlier) this.truncate(i);
    const from = this.chain[i];
    const atM = from.endM;
    const bridged = this.bridge[0];
    const isBridgeNext = bridged !== undefined && startsAt(bridged, endNode);
    if (isBridgeNext) {
      this.bridge.shift();
      return this.extend(bridged, atM, null);
    }
    this.bridge = [];
    const key = `${last.seg.id}:${last.dir}:${Math.round(atM)}`;
    // The matcher keeps no guard against coming round to the same road at the same distance: a key
    // the chain was extended from already (and not dropped since) is a loop, so the end (lost).
    const isLoop = this.extended.has(key);
    const memo = this.world.memo;
    const known = isLoop ? undefined : memo.get(graph, route.line, last, atM);
    const choice = isLoop
      ? ({ kind: "end", reason: "lost" } as const)
      : (known ?? chooseExit(graph, route.line, atM, endNode, options, last));
    if (!isLoop && !known) memo.set(graph, route.line, last, atM, choice);
    if (choice.kind === "end") {
      this.noteEnd(choice.reason, atM, last, isLoop);
      return null;
    }
    const [first, ...rest] = choice.steps;
    // A leg that does not go on along the shape is a loop the matcher made: the end too.
    const isStalled = !choice.bridged && first.endM < atM - 1;
    if (isStalled) {
      this.noteEnd("lost", atM, last, true);
      return null;
    }
    if (choice.bridged) this.noteBridge(choice.pathM, choice.landM, atM, choice.steps.length);
    this.bridge = rest;
    return this.extend(first, atM, key);
  }

  cruise(limitMps: number): number {
    return cruiseFor(limitMps, this.errorM);
  }

  haltAhead(car: AdoptedCar, dt: number): number {
    const graph = this.world.graph();
    if (!graph) return Infinity;
    if (graph !== this.graph) this.anchor(graph, car);
    this.prime(car);
    const step = Math.max(0, dt);
    this.clock += step;
    this.odo += car.speed * step;
    this.follow(car);
    const ref = this.reference;
    this.errorM = ref && ref.m !== null ? ref.m - this.selfM : null;
    const halt = this.stopHalt(graph, car, dt);
    this.restAhead = Number.isFinite(halt) ? halt - (0.25 + car.half) : Infinity;
    const isOut = this.leaving !== null && this.odo - this.leaving.fromOdo >= this.leaving.len;
    if (isOut) this.leaving = null;
    this.noteSignal();
    return halt;
  }

  /**
   * Left of its lane's centre `ahead` m on (m): the pull-in ramp to the stop it calls at, the
   * pull-out ramp after it, by where along its route the point is. Cheap: the other cars' looks ask
   * it too (traffic-ai.ts laneSpot); it reads what haltAhead left.
   */
  shiftAt(car: AdoptedCar, ahead: number): number {
    this.prime(car);
    const call = this.call;
    let shift = call ? this.pullIn(call, ahead) : 0;
    const out = this.leaving;
    if (out) shift = Math.max(shift, out.shift * pullOutShare(this.odo - out.fromOdo + ahead, out.len));
    return shift;
  }

  /**
   * While it stands at a stop with its doors open (its first stop's wait, a dwell, the terminus's
   * 20 s), a rider at the left edge that yields: the cars behind go by it where kerbPass finds room,
   * as by a rider stopped at the edge (第27条第2項's YIELD_PASS), instead of queueing up to 120 s.
   * Why not while it shuts its doors and signals right: a car then starting to go by would be
   * alongside as it pulls out (第31条の2; with the flag in every stage, cars started passing during
   * the right indicator, triage of 2026-12-05).
   */
  standingRider(car: AdoptedCar): KerbRider | null {
    const isStanding = this.call?.stage === "standing";
    if (!isStanding) return null;
    this.rider ??= { halfWidth: halfWidthOf(car), isYielding: () => true };
    return this.rider;
  }

  // ---------- the owner's ----------

  /** Forgets the rest of a bridge (RouteMemo.sync dropped the answers it came from). */
  dropBridge(): void {
    this.bridge = [];
  }

  /** Whether the bus is calling at a stop now (decided on it or standing there). */
  get isCalling(): boolean {
    return this.call !== null;
  }

  /** What its doors and indicators show now (Transit puts it on the model each frame). */
  get look(): BusLook {
    const call = this.call;
    let doors = 0;
    if (call?.stage === "standing") doors = doorShare("opening", call.t);
    if (call?.stage === "closing") doors = doorShare("closing", call.t);
    const isLit = isBlinkLit(this.clock - this.signalAt);
    return { doors, left: this.signal === "left" && isLit, right: this.signal === "right" && isLit };
  }

  /** The indicator switched on (blinking or not), the call's stage and the shift: QA and tests. */
  get stopState(): { signal: "left" | "right" | null; stage: Call["stage"] | null; shift: number } {
    const car = this.car;
    return { signal: this.signal, stage: this.call?.stage ?? null, shift: car ? this.shiftAt(car, 0) : 0 };
  }

  // ---------- the chain ----------

  /** Anchors the chain on `graph` from where the car stands (a new graph: every road is new). */
  private anchor(graph: RoadGraph, car: AdoptedCar): void {
    this.graph = graph;
    this.route = this.world.route(graph, this.trip.pattern);
    this.bridge = [];
    this.extended.clear();
    const at = { seg: car.seg, dir: car.dir };
    const endM = trackM(graph, this.route.line, at, car.s, this.selfM);
    this.chain = [{ seg: car.seg, dir: car.dir, s0: car.s, m0: this.selfM, endM, key: null }];
    this.lost = null;
    this.ended = null;
  }

  /** The chain's link for `step`, the latest such (−1: none). */
  private findLink(step: PilotStep): number {
    for (let i = this.chain.length - 1; i >= 0; i--) {
      const link = this.chain[i];
      if (link.seg === step.seg && link.dir === step.dir) return i;
    }
    return -1;
  }

  /** Drops the links after `i` (the traffic asks from an earlier road: its route was cut). */
  private truncate(i: number): void {
    for (const link of this.chain.splice(i + 1)) if (link.key) this.extended.delete(link.key);
    this.bridge = [];
  }

  private extend(step: RouteStep, atM: number, key: string | null): PilotStep {
    this.chain.push({ seg: step.seg, dir: step.dir, s0: 0, m0: atM, endM: Math.max(atM, step.endM), key });
    if (key) this.extended.add(key);
    return { seg: step.seg, dir: step.dir };
  }

  /** Moves the chain up to the road the car is on and interpolates selfM there. */
  private follow(car: AdoptedCar): void {
    const isOn = (link: Link) => link.seg === car.seg && link.dir === car.dir;
    let i = this.chain.findIndex(isOn);
    if (i < 0) {
      // The car is on a road the chain never gave (it cannot be, but for a graph the pilot missed).
      if (this.graph) this.anchor(this.graph, car);
      i = 0;
    }
    if (i > 0) this.chain.splice(0, i);
    const link = this.chain[0];
    const span = link.seg.length - link.s0;
    const share = span > 1e-6 ? Math.min(1, Math.max(0, (car.s - link.s0) / span)) : 1;
    this.selfM = Math.max(this.selfM, link.m0 + share * (link.endM - link.m0));
  }

  private noteEnd(reason: "terminus" | "edge" | "lost", atM: number, last: PilotStep, isLoop: boolean): void {
    if (reason !== "lost") {
      this.ended = reason;
      return;
    }
    const isNew = this.lost === null;
    this.lost = { atM };
    if (!isNew) return;
    warn("transit_route_lost", {
      busId: this.trip.busId,
      patternId: this.trip.patternId,
      atM: Math.round(atM),
      segId: last.seg.id,
      loop: isLoop,
    });
  }

  private noteBridge(pathM: number, landM: number, atM: number, steps: number): void {
    const seen = this.world.bridgedPatterns;
    if (seen.has(this.trip.pattern)) return;
    seen.add(this.trip.pattern);
    log("transit_route_bridged", {
      busId: this.trip.busId,
      patternId: this.trip.patternId,
      atM: Math.round(atM),
      landM: Math.round(landM),
      pathM: Math.round(pathM),
      steps,
    });
  }

  // ---------- stops ----------

  /**
   * Route distance from the car's centre to the point its front halts at for the stop it calls at
   * (Infinity: none). The front stops STOP_LINE_GAP short of where TrafficAI's follow puts a stop
   * line, so the centre rests where haltAhead = 0.25 + half (standstill 4.75 + half less the 4.5 m
   * gap): at a pole d m ahead, haltAhead = d − FRONT_DOOR_Z + 0.25 + half puts the front door on the
   * pole. Why not design §3.5's d + 0.85: that is the same rule for a 10.5 m bus with the door 0.2 m
   * short of the pole at full rest; written from the parts it stays right for another body.
   */
  private stopHalt(graph: RoadGraph, car: AdoptedCar, dt: number): number {
    const route = this.route;
    if (!route) return Infinity;
    const rest = 0.25 + car.half;
    const { stopM } = this.trip;
    const current = this.call;
    // Standing where it is (the first stop it was put at or past, a queue): no pole to line up with.
    if (current?.here) return this.hold(car, current, rest, dt, rest);
    // A trip waiting at its first stop does not leave, whether or not the bus can line up with the
    // pole: most shapes begin at their first pole (529 of 691 have stopM[0] < 5 m), so a bus put
    // there stands at or past it and would otherwise skip the stop and go. It calls where it is.
    if (this.isWaitingStart()) {
      const pole = this.poleAhead(graph, car, route, 0);
      // The pole ahead of the front door: it drives up to it and calls (decide wants room >= 0).
      const canLineUp = pole !== null && pole.d - FRONT_DOOR_Z >= 0;
      if (!canLineUp) return this.hold(car, this.startHere(car), rest, dt, rest);
    }
    for (;;) {
      const k = this.nextStop;
      if (k >= stopM.length) return Infinity;
      const isPassedByShape = stopM[k] < this.selfM - POLE_WINDOW_M && this.call?.stop !== k;
      if (isPassedByShape) {
        this.skip(k, car);
        continue;
      }
      const pole = this.poleAhead(graph, car, route, k);
      if (pole === null) {
        // No road of the chain holds this pole (yet, or ever: a pole 50 m off its line): wait for the
        // chain to grow; the shape distance passes it on.
        const call = this.call;
        if (call?.stop !== k) return Infinity;
        // Standing there already (a new graph moved the pole off the chain's roads): it stays where it
        // stands and goes on counting.
        if (call.stage !== "approach") return this.hold(car, call, rest, dt, rest);
        // Decided on it, but its road left the chain (a new graph, a route cut short): the call is
        // dropped, or it would hold the stop and the bus would never call at another. Decided again
        // if the pole comes back onto the chain before the bus passes it.
        this.dropCall(car);
        return Infinity;
      }
      const halt = pole.d - FRONT_DOOR_Z + rest;
      const call = this.call;
      if (call?.stop === k) {
        if (call.stage === "approach") {
          call.shift = kerbShift(pole.seg, halfWidthOf(car));
          call.roadRoom = pole.d - FRONT_DOOR_Z - pole.roadAhead;
        }
        return this.hold(car, call, rest, dt, halt);
      }
      const isBehind = halt < rest - STANDING_M;
      if (isBehind) {
        this.skip(k, car);
        continue;
      }
      if (pole.d > approachOf(car.speed)) return Infinity;
      if (this.passed.has(k)) return Infinity;
      const isCalled = this.decide(car, k, halt - rest);
      if (!isCalled) {
        this.passed.add(k);
        return Infinity;
      }
      const decided = this.newCall(k, kerbShift(pole.seg, halfWidthOf(car)), false);
      decided.roadRoom = pole.d - FRONT_DOOR_Z - pole.roadAhead;
      // The left indicator from now (第53条第1項): the pull-in waits SIGNAL_S for it (施行令第21条).
      decided.leftAt = this.clock;
      this.call = decided;
      return halt;
    }
  }

  private isWaitingStart(): boolean {
    return this.reference?.phase === "waiting" && this.nextStop === 0 && this.call === null;
  }

  private newCall(k: number, shift: number, here: boolean): Call {
    const last = this.trip.stopM.length - 1;
    return {
      stop: k,
      kind: k === last ? "terminus" : k === 0 ? "first" : "stop",
      stage: "approach",
      t: 0,
      here,
      queued: false,
      dwellLeft: 0,
      dwellS: 0,
      holdChecked: false,
      holding: false,
      holdS: 0,
      yieldS: 0,
      restYieldS: 0,
      settled: false,
      shift,
      roadRoom: Infinity,
      leftAt: null,
      ramp: null,
      gateAt: null,
      blockedS: 0,
      record: null,
    };
  }

  /**
   * The first stop, the bus put at or past its pole while the trip waits (most shapes begin at the
   * pole): it calls where it stands, pulled in from the start (it is put out of view, so it appears
   * at the kerb; at no speed it could not slide there).
   */
  private startHere(car: AdoptedCar): Call {
    const call = this.newCall(0, kerbShift(car.seg, halfWidthOf(car)), true);
    this.call = call;
    return call;
  }

  /**
   * Before the first look (TrafficAI asks shiftAt before haltAhead, and places a new car on its
   * shifted lane): whether the bus stands at its first stop where it was put, so its very first place
   * is at the kerb.
   */
  private prime(car: AdoptedCar): void {
    if (this.primed) return;
    this.primed = true;
    const graph = this.world.graph();
    if (!graph) return;
    if (graph !== this.graph) this.anchor(graph, car);
    const route = this.route;
    if (!route || !this.isWaitingStart()) return;
    const pole = this.poleAhead(graph, car, route, 0);
    const canLineUp = pole !== null && pole.d - FRONT_DOOR_Z >= 0;
    if (!canLineUp) this.startHere(car);
  }

  /** Whether to call at stop k, `room` m before it halts: the first and last always; can it stop. */
  private decide(car: AdoptedCar, k: number, room: number): boolean {
    const last = this.trip.stopM.length - 1;
    const isEnd = k === 0 || k === last;
    const isDrawn = isEnd || shareOf(`${this.trip.tripId}#${k}`) < CALL_SHARE;
    if (!isDrawn) return false;
    const canStop = room >= (car.speed * car.speed) / (2 * CALL_DECEL);
    return canStop;
  }

  /**
   * The halt while calling: on the way in (the pull-in ramp once the left indicator has been on
   * SIGNAL_S), standing (doors open after DOOR_DELAY_S over DOOR_S; the dwell, the wait for the trip
   * at its first stop, holding for time when early), closing the doors, the right indicator SIGNAL_S
   * and the wait for the player's car (第31条の2), then off (Infinity) with the pull-out ramp. At the
   * terminus it stands TERMINUS_S, shuts its doors and is finished.
   */
  private hold(car: AdoptedCar, call: Call, rest: number, dt: number, halt: number): number {
    const step = Math.max(0, dt);
    call.t += step;
    switch (call.stage) {
      case "approach": {
        const restAhead = halt - rest;
        const isSignalled = call.leftAt !== null && this.clock - call.leftAt >= SIGNAL_S;
        if (call.gateAt === null && isSignalled) call.gateAt = restAhead;
        // Again each frame: the pole's road (roadRoom) may be known only once the chain reaches it.
        if (call.gateAt !== null) call.ramp = pullInRamp(call.gateAt, call.roadRoom);
        const isSlow = car.speed < STANDING_MPS;
        const isStanding = isSlow && restAhead < STANDING_M;
        const isBlocked = isSlow && !isStanding && restAhead <= QUEUE_M;
        call.blockedS = isBlocked ? call.blockedS + step : 0;
        const isLongBlocked = call.blockedS >= STUCK_S;
        const isBehindBus =
          call.blockedS >= QUEUE_S && (this.world.busAhead?.(car, restAhead + car.half + 3) ?? false);
        const isQueued = isBehindBus || isLongBlocked;
        if (!isStanding && !isQueued) return halt;
        // Where it stands it is pulled in as far as it got (at no speed it cannot slide further).
        call.shift = this.pullIn(call, 0);
        call.here ||= isQueued;
        call.queued = isQueued;
        this.stand(car, call);
        return isQueued ? rest : halt;
      }
      case "standing": {
        call.dwellLeft -= step;
        // The record's place once it has settled: at the flip to standing it still creeps (0.25–0.31 m
        // of doorOffM became 0.03–0.08 m 3 s later in the review's probe).
        const isSettling = call.record !== null && !call.settled && call.t >= SETTLE_S;
        if (isSettling) this.settle(car, call);
        if (call.kind === "terminus") {
          if (call.dwellLeft <= 0) this.enter(call, "closing");
          return halt;
        }
        const isWaitingStart = this.reference?.phase === "waiting";
        const isOpen = call.t >= DOOR_DELAY_S + DOOR_S;
        if (call.dwellLeft > 0 || isWaitingStart || !isOpen) return halt;
        if (!call.holdChecked) {
          // Holding for time (design §3.2): early beyond EARLY_M when its dwell is done, it waits
          // until its reference comes up to it, HOLD_MAX_S at most.
          call.holdChecked = true;
          call.holding = this.errorM !== null && this.errorM < EARLY_M;
        }
        if (call.holding) {
          const isOnTime = this.errorM === null || this.errorM >= 0;
          const isHeld = !isOnTime && call.holdS < HOLD_MAX_S;
          if (isHeld) {
            call.holdS += step;
            return halt;
          }
          call.holding = false;
        }
        this.enter(call, "closing");
        return halt;
      }
      case "closing": {
        if (call.t < DOOR_S) return halt;
        if (call.kind === "terminus") {
          this.enter(call, "done");
          this.finished = true;
          this.noteDone(call);
          return halt;
        }
        this.enter(call, "signalling");
        return halt;
      }
      case "signalling": {
        if (call.t < SIGNAL_S) return halt;
        const p = car.object.position;
        const bus = { x: p.x, z: p.z, yaw: car.object.rotation.y, half: car.half, shift: call.shift };
        const player = this.world.player?.() ?? null;
        const isAtRest = player !== null && player.speed < AT_REST_MPS;
        // A car at rest holds it YIELD_STANDING_S at most (busStop.ts): one left there is no queue.
        call.restYieldS = isAtRest ? call.restYieldS : 0;
        const isLeftThere = isAtRest && call.restYieldS >= YIELD_STANDING_S;
        if (!isLeftThere && mustYield(bus, player)) {
          call.yieldS += step;
          if (isAtRest) call.restYieldS += step;
          return halt;
        }
        this.depart(car, call);
        return Infinity;
      }
      case "done":
        return halt;
    }
  }

  private enter(call: Call, stage: Call["stage"]): void {
    call.stage = stage;
    call.t = 0;
  }

  private stand(car: AdoptedCar, call: Call): void {
    this.enter(call, "standing");
    call.dwellS = this.dwellOf(call);
    call.dwellLeft = call.dwellS;
    this.noteCall(car, call);
  }

  /** Off from the stop: the next stop, and the pull-out ramp from where it stood. */
  private depart(car: AdoptedCar, call: Call): void {
    this.noteDone(call);
    this.call = null;
    this.nextStop = call.stop + 1;
    this.pullOut(car, call.shift);
  }

  /** A call given up on the way in: back out from as far as it pulled in, never at once. */
  private dropCall(car: AdoptedCar): void {
    const call = this.call;
    if (!call) return;
    const shift = this.pullIn(call, 0);
    this.call = null;
    this.pullOut(car, shift);
  }

  private pullOut(car: AdoptedCar, shift: number): void {
    const isPulledIn = shift > 0.01;
    this.leaving = isPulledIn
      ? { fromOdo: this.odo, shift, len: pullOutLength(car.seg.length - car.s) }
      : null;
  }

  /** The shift (m) the call puts `ahead` m on: the ramp on the way in, all of it once standing. */
  private pullIn(call: Call, ahead: number): number {
    const isIn = call.here || call.stage !== "approach";
    if (isIn) return call.shift;
    if (!call.ramp) return 0;
    return call.shift * pullInShare(this.restAhead - ahead, call.ramp.from, call.ramp.to);
  }

  private dwellOf(call: Call): number {
    if (call.kind === "terminus") return TERMINUS_S;
    const isLate = this.errorM !== null && this.errorM > LATE_M;
    if (isLate) return DWELL_LATE_S;
    return DWELL_MIN_S + shareOf(`${this.trip.tripId}@${call.stop}`) * DWELL_SPAN_S;
  }

  private skip(k: number, car: AdoptedCar): void {
    if (this.call?.stop === k) this.dropCall(car);
    this.nextStop = k + 1;
  }

  /** Which indicator is on, from the call and the pull-out (a change restarts the blink). */
  private noteSignal(): void {
    const call = this.call;
    const isLeft = call?.stage === "approach" && !call.here && call.leftAt !== null;
    const isRight = call?.stage === "signalling" || this.leaving !== null;
    const side = isLeft ? "left" : isRight ? "right" : null;
    if (side === this.signal) return;
    this.signal = side;
    this.signalAt = this.clock;
  }

  /**
   * Route distance from the car's centre to stop k's pole projected onto the chain's roads (this
   * one and up to 4 after), the first road within POLE_REACH_M whose shape span holds the stop; with
   * that road and the route distance to its start (negative: the car is on it).
   */
  private poleAhead(
    graph: RoadGraph,
    car: AdoptedCar,
    route: PilotRoute,
    k: number,
  ): { d: number; seg: Segment; roadAhead: number } | null {
    const pole = route.poles[k];
    const stopM = this.trip.stopM[k];
    POLE.set(pole.x, 0, pole.z);
    let before = -car.s;
    const n = Math.min(this.chain.length, POLE_ROADS);
    for (let i = 0; i < n; i++) {
      const link = this.chain[i];
      const isInSpan = stopM >= link.m0 - POLE_WINDOW_M && stopM <= link.endM + POLE_WINDOW_M;
      if (isInSpan) {
        const on = graph.nearestOn(link.seg, POLE);
        const isNear = on.dist <= POLE_REACH_M;
        const along = link.dir === 1 ? on.s : link.seg.length - on.s;
        // A pole a little past the road's end is "nearest" at that end: it belongs to the road after
        // (its stop lies on along the shape beyond this road), or the bus stops at the joint and opens
        // its doors in the mouth of the junction (4.7–19.7 m short in the review's probe).
        const isPastEnd = isNear && along >= link.seg.length - 1e-3 && stopM > link.endM;
        if (isPastEnd) {
          const hasNext = i + 1 < this.chain.length;
          if (hasNext) {
            before += link.seg.length;
            continue;
          }
          // The road after is not chosen yet: as if this road went on straight to it, until it is.
          // Not where the route ends there (a terminus past the last road): the end is where it stops.
          if (this.ended === null) {
            const end = before + link.seg.length;
            return { d: end + on.dist, seg: link.seg, roadAhead: end };
          }
        }
        if (isNear) return { d: before + along, seg: link.seg, roadAhead: before };
      }
      before += link.seg.length;
    }
    return null;
  }

  /** It stands at the stop: the record (doorOffM, the kerb gap) the owner and the tests read. */
  private noteCall(car: AdoptedCar, call: Call): void {
    const k = call.stop;
    const at = this.measure(car, k);
    if (!at) return;
    const record: StopRecord = {
      stopIndex: k,
      kind: call.kind,
      dwellS: round1(call.dwellS),
      holdS: 0,
      yieldS: 0,
      doorOffM: at.doorOffM,
      shiftM: round2(call.shift),
      kerbGapM: at.kerbGapM,
      errM: this.errorM === null ? null : Math.round(this.errorM),
      queued: call.queued,
    };
    call.record = record;
    this.calls.push(record);
  }

  private settle(car: AdoptedCar, call: Call): void {
    call.settled = true;
    const at = this.measure(car, call.stop);
    if (!at || !call.record) return;
    call.record.doorOffM = at.doorOffM;
    call.record.kerbGapM = at.kerbGapM;
  }

  /**
   * Where it stands against stop k's pole and the kerb: the pole ahead of its front door along its
   * heading (m; +: the door is short) and its left side inside the carriageway's edge at its centre.
   */
  private measure(car: AdoptedCar, k: number): { doorOffM: number; kerbGapM: number | null } | null {
    const route = this.route;
    if (!route) return null;
    const pole = route.poles[k];
    const p = car.object.position;
    const yaw = car.object.rotation.y;
    // Along the bus's heading: how far the pole is ahead of its front door (+: the door is short).
    const doorOffM = (pole.x - p.x) * Math.sin(yaw) + (pole.z - p.z) * Math.cos(yaw) - FRONT_DOOR_Z;
    const on = this.graph ? this.graph.nearestOn(car.seg, p) : null;
    const leftOfTravel = on ? (car.dir === 1 ? on.lateral : -on.lateral) : null;
    const kerbGapM =
      leftOfTravel === null ? null : carriagewayWidth(car.seg) / 2 - leftOfTravel - halfWidthOf(car);
    return { doorOffM: round2(doorOffM), kerbGapM: kerbGapM === null ? null : round2(kerbGapM) };
  }

  /**
   * It leaves the stop (at the terminus: its TERMINUS_S are done): transit_bus_stop, now that the
   * time held for the timetable and the time waited for the player's car are known.
   */
  private noteDone(call: Call): void {
    const record = call.record;
    if (!record) return;
    record.holdS = round1(call.holdS);
    record.yieldS = round1(call.yieldS);
    log("transit_bus_stop", {
      busId: this.trip.busId,
      stopId: this.trip.stopIds[record.stopIndex] ?? "",
      stopIndex: record.stopIndex,
      kind: record.kind,
      dwellS: record.dwellS,
      holdS: record.holdS,
      yieldS: record.yieldS,
      errM: record.errM,
      doorOffM: record.doorOffM,
      shiftM: record.shiftM,
      kerbGapM: record.kerbGapM,
      queued: record.queued,
    });
  }
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Half the bus's width (m): bus.glb's 2.49 m when there is no model to read. */
const halfWidthOf = (car: AdoptedCar) => (car.vehicle ? car.vehicle.width / 2 : 1.245);

const startsAt = (step: RouteStep, node: number) => (step.dir === 1 ? step.seg.from : step.seg.to) === node;
