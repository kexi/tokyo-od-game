import type { Vector3 } from "../gpu/math";
import {
  crosswalkAhead,
  CROSSWALK_HALF_M,
  isCrossingAllowed,
  walkersToLetBy,
  type CrosswalkWalker,
} from "../world/crosswalkYield";
import type { RoadGraph } from "../world/roads";
import type { PedLight } from "../world/trafficControl";
import type { CrossingRef } from "./autoTraffic";

/** m/s²: braking planned for a crosswalk with someone at it (the car stops for them only if this is enough). */
const STOP_MPS2 = 3.15;
const HARDEST_MPS2 = 4.5;
/**
 * The nose stands this far (m) short of the stripes, as a 停止線 does. Not less: the car's brakes follow
 * the wanted speed late, and with 1 m 13 of 16 stops on the real streets ended up to 0.3 m on the
 * stripes, 6 of them booked by the rule (Mac, 2026-12-22).
 */
const SHORT_M = 2;
/** The braking comes about this late (s) after the wanted speed: planned for from that much further back. */
const LATE_S = 0.4;
/** Standing at the stripes: slower than this (m/s) with the nose within this far of them (m). */
const STANDING_MPS = 0.25;
const AT_STRIPES_M = 4;
/** A 一時停止 before going past a vehicle standing there (s): a real one, which the rule sees too. */
const STOP_ONCE_S = 0.6;
/** Stood this long (s) for someone who waits on: they let the car go (the rule's WAVED_ON_MS is 2 s). */
const WAVE_ON_S = 4;
/** Stood this long (s) for anyone: something keeps them there, and the car goes on past them as past anyone standing. */
const GIVE_UP_S = 25;
/** A vehicle standing with its front no further than this (m) before the stripes (第38条第2項「直前」). */
const JUST_BEFORE_M = 5.5;
/** Beside the car's line: this far across (m). */
const BESIDE_MIN_M = 1;
const BESIDE_MAX_M = 6.5;
/** 第38条第3項: no passing a moving vehicle within this far (m) before the stripes, with a little to spare. */
const NO_PASS_M = 33;

/** A crosswalk on the route: the distance along it, and the driven line's place and way there. */
export type KeeperCrosswalk = { at: number; crossing: CrossingRef; pos: Vector3; dir: Vector3 };
/** Another vehicle placed on the route (autoTraffic.ts Seen's fields used here). */
export type KeeperVehicle = { at: number; lateral: number; half: number; along: number };

export type KeeperWorld = {
  graph: Pick<RoadGraph, "sample">;
  walkers: readonly CrosswalkWalker[];
  pedLight: (crossing: CrossingRef) => PedLight | null;
  vehicles: readonly KeeperVehicle[];
};

/**
 * What the self-driving car does at a 横断歩道 (第38条), read the way the rule on the player's car reads
 * it (crosswalkYield.ts, src/rules/street/crosswalk.ts), so that the autopilot does not book it:
 * - 第1項: stops short of the stripes for people crossing or waiting to, until they are past its line.
 * - 第2項: stops once before going past a vehicle standing at the crosswalk beside it.
 * - 第3項: in the 30 m before it, does not draw level with a slower vehicle moving in the next lane.
 */
export class CrosswalkKeeper {
  /** Seconds stood at each crosswalk near the car. */
  private readonly stood = new Map<CrossingRef, number>();
  /** Those who waited on while the car stood for them. */
  private wavedOn = new WeakSet<object>();
  /** The crosswalk the car is stopping or standing at for someone: kept to though the room is used up. */
  private yieldingAt: CrossingRef | null = null;

  /** The speed (m/s) that keeps to 第38条, for a car whose centre is `own` and nose `front` along the route. */
  cap(
    dt: number,
    own: number,
    front: number,
    speed: number,
    list: readonly KeeperCrosswalk[],
    w: KeeperWorld,
  ): number {
    let cap = Infinity;
    let yielding: CrossingRef | null = null;
    const near = new Set(list.map((c) => c.crossing));
    for (const c of this.stood.keys()) if (!near.has(c)) this.stood.delete(c);
    for (const c of list) {
      const light = w.pedLight(c.crossing);
      const toEdge = c.at - CROSSWALK_HALF_M - front;
      if (isCrossingAllowed(light)) cap = Math.min(cap, passCap(c.at, own, w.vehicles));
      // Past the edge it goes on, but for one it is stopping at: stood a little on the stripes rather
      // than driven through those it was letting by.
      if (toEdge < (this.yieldingAt === c.crossing ? -CROSSWALK_HALF_M : -0.3)) continue;
      const isStanding = Math.abs(speed) < STANDING_MPS && toEdge < AT_STRIPES_M;
      const stoodFor = (this.stood.get(c.crossing) ?? 0) + (isStanding ? dt : 0);
      this.stood.set(c.crossing, stoodFor);
      const isStopNeeded =
        this.isSomeoneToLetBy(c, light, stoodFor, w) ||
        (isCrossingAllowed(light) && stoodFor < STOP_ONCE_S && w.vehicles.some((v) => standsAt(v, c.at)));
      // Someone who comes to the kerb right in front of the car: no stopping short any more.
      const canStop = this.yieldingAt === c.crossing || (speed * speed) / (2 * HARDEST_MPS2) <= toEdge;
      if (!isStopNeeded || !canStop) continue;
      yielding ??= c.crossing;
      cap = Math.min(cap, Math.sqrt(2 * STOP_MPS2 * Math.max(0, toEdge - SHORT_M - speed * LATE_S)));
    }
    this.yieldingAt = yielding;
    return cap;
  }

  private isSomeoneToLetBy(
    c: KeeperCrosswalk,
    light: PedLight | null,
    stoodFor: number,
    w: KeeperWorld,
  ): boolean {
    if (stoodFor > GIVE_UP_S) return false;
    const at = crosswalkAhead(w.graph, c.crossing, c.pos, c.dir);
    if (!at) return false;
    const people = walkersToLetBy(at, w.walkers, light);
    if (stoodFor > WAVE_ON_S) for (const p of people) if (p.state === "waiting") this.wavedOn.add(p.key);
    return people.some((p) => p.state === "crossing" || !this.wavedOn.has(p.key));
  }
}

/** A vehicle standing beside the car's line with its front on the stripes (middle at `at`) or just before them. */
function standsAt(v: KeeperVehicle, at: number): boolean {
  const front = v.at + v.half;
  const isAtStripes = front >= at - CROSSWALK_HALF_M - JUST_BEFORE_M && front <= at + CROSSWALK_HALF_M;
  const across = Math.abs(v.lateral);
  return Math.abs(v.along) < 0.5 && isAtStripes && across > BESIDE_MIN_M && across < BESIDE_MAX_M;
}

/** The speed that does not draw level with a moving vehicle beside before the stripes at `at`. */
function passCap(at: number, own: number, vehicles: readonly KeeperVehicle[]): number {
  const isBefore = own > at - NO_PASS_M && own < at + CROSSWALK_HALF_M;
  if (!isBefore) return Infinity;
  let cap = Infinity;
  for (const v of vehicles) {
    const across = Math.abs(v.lateral);
    const isBeside = across > BESIDE_MIN_M && across < BESIDE_MAX_M;
    const ahead = v.at - own;
    if (!isBeside || v.along < 0.5 || ahead <= 0 || ahead > NO_PASS_M) continue;
    // Closing no faster than leaves a metre between the two centres at an easy braking.
    cap = Math.min(cap, v.along + Math.sqrt(2 * 1.5 * Math.max(0, ahead - 2)) - (ahead < 2 ? 0.5 : 0));
  }
  return cap;
}
