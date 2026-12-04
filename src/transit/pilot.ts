import { Vector3 } from "three";
import { log, warn } from "../log";
import type { RoadGraph, Segment } from "../world/roads";
import type { AdoptedCar, CarPilot, PilotStep } from "../world/traffic-ai";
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
 * Not in this PR (PR F): pulling to the kerb (shiftAt is 0), the doors and indicators, holding for
 * time at a stop, and the start-off protection of 第31条の2.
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
/** Within this route distance of a pole (m) the bus decides whether to call there. */
const APPROACH_M = 60;
/** Standing: slower than this (m/s) and within this of its halt (m). */
const STANDING_MPS = 0.2;
const STANDING_M = 1.5;
/** The dwell at a stop (s): 8–20 by the trip and the stop, 6 when late (design §3.5, §4). */
const DWELL_MIN_S = 8;
const DWELL_SPAN_S = 12;
const DWELL_LATE_S = 6;
/** The share of stops called at (the first and the last always): design §3.5's assumption. */
const CALL_SHARE = 0.85;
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

/** A stop called at (transit_bus_stop), as the owner may read it after the log. */
export type StopRecord = { stopIndex: number; dwellS: number; doorOffM: number; errM: number | null };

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
  private call: { stop: number; standing: boolean; dwellLeft: number } | null = null;
  /** Stops decided against (passed): not decided again. */
  private passed = new Set<number>();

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
    this.follow(car);
    const ref = this.reference;
    this.errorM = ref && ref.m !== null ? ref.m - this.selfM : null;
    return this.stopHalt(graph, car, dt);
  }

  shiftAt(): number {
    return 0;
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
    // A trip waiting at its first stop does not leave, whether or not the bus can line up with the
    // pole: most shapes begin at their first pole (529 of 691 have stopM[0] < 5 m), so a bus put
    // there stands at or past it and would otherwise skip the stop and go. It stands where it is.
    const isWaitingStart = this.reference?.phase === "waiting" && this.nextStop === 0 && this.call === null;
    if (isWaitingStart) {
      const d = this.poleAhead(graph, car, route, 0);
      // The pole ahead of the front door: it drives up to it and calls (decide wants room >= 0).
      const canLineUp = d !== null && d - FRONT_DOOR_Z >= 0;
      if (!canLineUp) return rest;
    }
    for (;;) {
      const k = this.nextStop;
      if (k >= stopM.length) return Infinity;
      const isPassedByShape = stopM[k] < this.selfM - POLE_WINDOW_M && this.call?.stop !== k;
      if (isPassedByShape) {
        this.skip(k);
        continue;
      }
      const d = this.poleAhead(graph, car, route, k);
      if (d === null) {
        // No road of the chain holds this pole (yet, or ever: a pole 50 m off its line): wait for the
        // chain to grow; the shape distance passes it on.
        const call = this.call;
        if (call?.stop !== k) return Infinity;
        // Standing there already (a new graph moved the pole off the chain's roads): it stays where it
        // stands and counts its dwell down.
        if (call.standing) return this.hold(car, k, rest, dt, rest);
        // Decided on it, but its road left the chain (a new graph, a route cut short): the call is
        // dropped, or it would hold the stop and the bus would never call at another. Decided again
        // if the pole comes back onto the chain before the bus passes it.
        this.call = null;
        return Infinity;
      }
      const halt = d - FRONT_DOOR_Z + rest;
      if (this.call?.stop === k) return this.hold(car, k, rest, dt, halt);
      const isBehind = halt < rest - STANDING_M;
      if (isBehind) {
        this.skip(k);
        continue;
      }
      if (d > APPROACH_M) return Infinity;
      if (this.passed.has(k)) return Infinity;
      const isCalled = this.decide(car, k, halt - rest);
      if (!isCalled) {
        this.passed.add(k);
        return Infinity;
      }
      this.call = { stop: k, standing: false, dwellLeft: 0 };
      return halt;
    }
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

  /** The halt while calling at stop k: standing counts the dwell down, then on to the next stop. */
  private hold(car: AdoptedCar, k: number, rest: number, dt: number, halt: number): number {
    const call = this.call;
    if (!call) return halt;
    const isStanding = car.speed < STANDING_MPS && halt - rest < STANDING_M;
    if (!call.standing && isStanding) {
      call.standing = true;
      call.dwellLeft = this.dwellOf(k);
      this.noteCall(car, k, call.dwellLeft);
    }
    if (!call.standing) return halt;
    const last = this.trip.stopM.length - 1;
    if (k === last) {
      this.finished = true;
      return halt;
    }
    const isWaitingStart = this.reference?.phase === "waiting";
    call.dwellLeft -= Math.max(0, dt);
    const isDone = call.dwellLeft <= 0 && !isWaitingStart;
    if (!isDone) return halt;
    this.call = null;
    this.nextStop = k + 1;
    return Infinity;
  }

  private dwellOf(k: number): number {
    const isLate = this.errorM !== null && this.errorM > LATE_M;
    if (isLate) return DWELL_LATE_S;
    return DWELL_MIN_S + shareOf(`${this.trip.tripId}@${k}`) * DWELL_SPAN_S;
  }

  private skip(k: number): void {
    if (this.call?.stop === k) this.call = null;
    this.nextStop = k + 1;
  }

  /**
   * Route distance from the car's centre to stop k's pole projected onto the chain's roads (this
   * one and up to 4 after), the first road within POLE_REACH_M whose shape span holds the stop.
   */
  private poleAhead(graph: RoadGraph, car: AdoptedCar, route: PilotRoute, k: number): number | null {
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
        if (isNear) return before + (link.dir === 1 ? on.s : link.seg.length - on.s);
      }
      before += link.seg.length;
    }
    return null;
  }

  private noteCall(car: AdoptedCar, k: number, dwellS: number): void {
    const route = this.route;
    if (!route) return;
    const pole = route.poles[k];
    const p = car.object.position;
    const yaw = car.object.rotation.y;
    // Along the bus's heading: how far the pole is ahead of its front door (+: the door is short).
    const doorOffM = (pole.x - p.x) * Math.sin(yaw) + (pole.z - p.z) * Math.cos(yaw) - FRONT_DOOR_Z;
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const record: StopRecord = {
      stopIndex: k,
      dwellS: r1(dwellS),
      doorOffM: Math.round(doorOffM * 100) / 100,
      errM: this.errorM === null ? null : Math.round(this.errorM),
    };
    this.calls.push(record);
    log("transit_bus_stop", {
      busId: this.trip.busId,
      stopId: this.trip.stopIds[k] ?? "",
      stopIndex: k,
      dwellS: record.dwellS,
      // Holding for time is PR F's (design §5): none yet.
      holdS: 0,
      errM: record.errM,
      doorOffM: record.doorOffM,
    });
  }
}

const startsAt = (step: RouteStep, node: number) => (step.dir === 1 ? step.seg.from : step.seg.to) === node;
