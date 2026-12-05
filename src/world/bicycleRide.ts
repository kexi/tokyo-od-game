import type { Vector3 } from "three";
import { kerbPass, sideGap } from "../game/kerbPass";
import { movementOf } from "../signals/movement";
import type { Movement } from "../signals/plan";
import { carriagewayWidth, laneCentreOffset } from "./laneChange";
import { allowsBicycles, isDrivable } from "./roadClass";
import type { RoadGraph, Segment } from "./roads";
import {
  CITY_CRUISE_KMH,
  ROADWAY_RIDER_LINE,
  ROADWAY_RIDER_ROAD,
  ROADWAY_STRAIGHT_SHARE,
  ROADWAY_YIELD,
  SPORT_CRUISE_KMH,
} from "./streetLifeAssumptions";
import type { PilotStep } from "./traffic-ai";
import { kerbRoom, TRAFFIC_GAP_MARGIN } from "./trafficKerb";

/**
 * The roadway riders' rules as pure functions (PR B1, design .qa/realism-design/bicycles-strollers.md
 * §3.3 and §3.4): which roads they ride, the line they keep, which way they go at a junction, the
 * check behind before moving right, and whether stopping at the edge lets the car behind by. The owner
 * (src/world/bicycles.ts) and the tests call them; nothing here holds state or draws a random number.
 * Why apart from bicycles.ts: the tests check the rules without a scene, as trafficKerb.ts does for T1.
 */

/**
 * Half the widest traffic vehicle's width (m): bus.glb's 2.49 m (knowledge/large-vehicles-blender.md;
 * the trucks are no wider). A rider yields only where even it gets by (isYieldPassable).
 */
export const WIDEST_HALF_WIDTH = 1.245;

/** Where a rider rides (m left of the centreline): ROADWAY_RIDER_LINE in from the carriageway's left edge. */
export function riderLeft(seg: Segment): number {
  const { carriagewayM, roadEdgeM } = ROADWAY_RIDER_LINE.value;
  return Math.min(carriagewayWidth(seg) / 2 - carriagewayM, seg.line.width / 2 - roadEdgeM);
}

/**
 * Where a rider stops to let a car by (m left of the centreline, 第27条第2項「できる限り道路の左側端に
 * 寄つて」): ROADWAY_YIELD's beyondCarriagewayM outside the carriageway, kept roadEdgeKeepM in from the
 * road's edge; never right of its riding line.
 */
export function yieldLeft(seg: Segment): number {
  const { beyondCarriagewayM, roadEdgeKeepM } = ROADWAY_YIELD.value;
  const edge = Math.min(carriagewayWidth(seg) / 2 + beyondCarriagewayM, seg.line.width / 2 - roadEdgeKeepM);
  return Math.max(riderLeft(seg), edge);
}

/** A line `left` m left of the centreline as CarPilot.shiftAt gives it: left of the traffic's lane centre. */
export function shiftOf(seg: Segment, left: number): number {
  return left - laneCentreOffset(seg, 0, 1);
}

/**
 * Whether a saloon (0.92 m half width) gets by a rider on its line (kerbPass, with across the centre
 * where the road allows it and nothing comes): the design's class E is never ridden (§3.3).
 */
function isSaloonPassable(seg: Segment): boolean {
  const halfWidth = 0.92;
  const width = carriagewayWidth(seg);
  const lane = laneCentreOffset(seg, 0, 1);
  const isTwoWay = seg.oneway === 0;
  const room = kerbRoom(width, lane, halfWidth, isTwoWay);
  const decision = kerbPass({
    gapNow: sideGap(riderLeft(seg) - lane, halfWidth) - TRAFFIC_GAP_MARGIN.value,
    roomOwn: room.roomOwn,
    roomAcross: room.roomAcross,
    mayCross: isTwoWay && !seg.noOvertake && width / 2 < 6,
    isRiderYielding: false,
    isTurningLeftSoon: false,
  });
  return decision.action !== "follow";
}

/**
 * Whether a roadway rider rides this road in PR B1: a street on the ground the traffic drives, at
 * least ROADWAY_RIDER_ROAD's width with its side room outside the carriageway on each side, open,
 * and passable by a saloon. Narrower streets come with PR B3 (the pedestrians at the same edge).
 */
export function ridesOn(seg: Segment): boolean {
  const line = seg.line;
  if (!allowsBicycles(line) || !isDrivable(line, "traffic") || seg.closed) return false;
  const { minWidthM, sideRoomM } = ROADWAY_RIDER_ROAD.value;
  if (line.width < minWidthM) return false;
  const isRoomBeside = (line.width - carriagewayWidth(seg)) / 2 >= sideRoomM - 1e-9;
  return isRoomBeside && isSaloonPassable(seg);
}

/**
 * Whether stopping at the yield line lets a vehicle `halfWidth` wide by within its own side: kerbPass
 * at that line with the rider yielding (rule 6 or better), the gap less the traffic's own margin, as
 * the traffic weighs it (traffic-ai.ts weighRider). Where it does not, a rider stopping would only
 * hold the car behind for good (T1's hand-over), so it rides on instead.
 */
export function isYieldPassable(seg: Segment, halfWidth = WIDEST_HALF_WIDTH): boolean {
  const width = carriagewayWidth(seg);
  const lane = laneCentreOffset(seg, 0, 1);
  const room = kerbRoom(width, lane, halfWidth, seg.oneway === 0);
  const decision = kerbPass({
    gapNow: sideGap(yieldLeft(seg) - lane, halfWidth) - TRAFFIC_GAP_MARGIN.value,
    roomOwn: room.roomOwn,
    roomAcross: room.roomAcross,
    mayCross: false,
    isRiderYielding: true,
    isTurningLeftSoon: false,
  });
  return decision.action !== "follow";
}

/** The way of travel (unit, XZ) at the start or the end of a road driven in `dir`. */
function travelDir(graph: RoadGraph, seg: Segment, dir: 1 | -1, at: "start" | "end"): Vector3 {
  const isCoordEnd = (at === "end") === (dir === 1);
  const sample = graph.sample(seg, isCoordEnd ? seg.length : 0);
  if (dir === -1) sample.dir.negate();
  return sample.dir;
}

/** A way on from a junction: the road and its way, and the turn it makes there. */
export type RiderChoice = { step: PilotStep; movement: Movement };

/**
 * The ways on a rider may take at the end of `last` (`endNode`) from `options`: roads it rides
 * (ridesOn), never back, and no right turn where three or more roads meet (第34条第3項's two-stage
 * right turn does not fit the traffic's one line; a small right turn would show an unlawful way). A
 * node of two roads is a bend: its way on is taken whichever side it turns.
 */
export function riderChoices(
  graph: RoadGraph,
  last: PilotStep,
  endNode: number,
  options: readonly Segment[],
): RiderChoice[] {
  const isBend = (graph.nodes.get(endNode)?.length ?? 0) <= 2;
  const arriving = travelDir(graph, last.seg, last.dir, "end");
  const out: RiderChoice[] = [];
  for (const seg of options) {
    if (seg === last.seg || !ridesOn(seg)) continue;
    const dir: 1 | -1 = seg.from === endNode ? 1 : -1;
    const movement = movementOf(arriving, travelDir(graph, seg, dir, "start"));
    const isBack = movement === "uturn";
    const isRightTurn = movement === "right" && !isBend;
    if (isBack || isRightTurn) continue;
    out.push({ step: { seg, dir }, movement });
  }
  return out;
}

/** The node a road driven in `dir` ends at. */
export const endOf = (step: PilotStep): number => (step.dir === 1 ? step.seg.to : step.seg.from);

/** Whether a rider can go on from the end of `step` (one road's look ahead: not into a dead end). */
export function hasWayOn(graph: RoadGraph, step: PilotStep): boolean {
  const end = endOf(step);
  return riderChoices(graph, step, end, graph.exits(end, step.seg.id)).length > 0;
}

/**
 * One of `choices` from two uniform draws: those with a way on first (`hasOnward`), then straight on
 * (ROADWAY_STRAIGHT_SHARE where a left turn is open too) or left; a bend's way on when that is all.
 * Null: none.
 */
export function pickChoice(
  choices: readonly RiderChoice[],
  u: number,
  v: number,
  hasOnward: (c: RiderChoice) => boolean = () => true,
): RiderChoice | null {
  const onward = choices.filter(hasOnward);
  const pool = onward.length > 0 ? onward : choices;
  const through = pool.filter((c) => c.movement === "through");
  const left = pool.filter((c) => c.movement === "left");
  const isTurnOrStraight = through.length > 0 || left.length > 0;
  if (!isTurnOrStraight) return pool[0] ?? null;
  const isStraight = through.length > 0 && (left.length === 0 || u < ROADWAY_STRAIGHT_SHARE.value);
  const list = isStraight ? through : left;
  return list[Math.min(list.length - 1, Math.floor(v * list.length))];
}

/**
 * A road user a rider looks back for: where, its heading (null: unknown), half its length (m) and its
 * speed (m/s; null: unknown).
 */
export type RoadUser = { position: Vector3; forward: Vector3 | null; half: number; speed: number | null };

/** Below this (m/s) a road user behind the rider stands: it is not 後方から進行してくる. */
const STANDING_BEHIND_MPS = 1;

/**
 * Nothing that a move right would make brake or swerve (第26条の2第2項「…後方から進行してくる車両等の
 * 速度又は方向を急に変更させることとなるおそれがあるときは」): no road user going the rider's way
 * (heading within 60°, or unknown) from `metres` behind its centre to alongside it (its centre up to
 * its half + 1 m ahead), within 4.5 m to its right or 1.5 m to its left, on its level. One standing
 * behind (under STANDING_BEHIND_MPS; unknown speed counts as moving) does not count; alongside always.
 * Why not count a standing car: it comes on no more, and a car stopped right behind a rider held at a
 * parked car, or one waiting to turn left, would hold the rider (and with it the car) for good.
 */
export function isRearClear(
  position: Vector3,
  forward: Vector3,
  users: readonly RoadUser[],
  metres: number,
): boolean {
  for (const u of users) {
    const dx = u.position.x - position.x;
    const dz = u.position.z - position.z;
    const along = dx * forward.x + dz * forward.z;
    // Left of the rider's way (leftOf: (z, −x)).
    const left = dx * forward.z - dz * forward.x;
    const isBehindOrBeside = along >= -metres && along <= u.half + 1;
    const isOnItsSide = left > -4.5 && left < 1.5;
    const isSameLevel = Math.abs(u.position.y - position.y) < 3;
    const isSameWay = u.forward === null || u.forward.x * forward.x + u.forward.z * forward.z > 0.5;
    const isBeside = along >= -u.half - 1;
    const isComing = u.speed === null || u.speed >= STANDING_BEHIND_MPS || isBeside;
    if (isBehindOrBeside && isOnItsSide && isSameLevel && isSameWay && isComing) return false;
  }
  return true;
}

/**
 * Whether a road user going the rider's way (heading within 60°, or unknown), standing or not, has
 * its front within `metres` behind the rider's rear, or is alongside it (its centre up to its half
 * + 1 m ahead), within 4.5 m to its right or 1.5 m to its left, on its level: the car a yielding rider
 * waits to be passed by (design §3.3「後ろが 10 m 以内にいなくなったら走り出す」).
 * Why not isRearClear: that one measures from the centres and lets a standing car be, so a bus
 * following 13.9 m centre to centre (its front 8.6 m behind) counted as gone after a second
 * (Fable's review); here the car waiting behind the standing rider is what it waits for.
 */
export function isCarBehind(
  position: Vector3,
  forward: Vector3,
  riderHalf: number,
  users: readonly RoadUser[],
  metres: number,
): boolean {
  for (const u of users) {
    const dx = u.position.x - position.x;
    const dz = u.position.z - position.z;
    const along = dx * forward.x + dz * forward.z;
    const left = dx * forward.z - dz * forward.x;
    const frontBehindRear = -along - u.half - riderHalf;
    const isNear = frontBehindRear <= metres && along <= u.half + 1;
    const isOnItsSide = left > -4.5 && left < 1.5;
    const isSameLevel = Math.abs(u.position.y - position.y) < 3;
    const isSameWay = u.forward === null || u.forward.x * forward.x + u.forward.z * forward.z > 0.5;
    if (isNear && isOnItsSide && isSameLevel && isSameWay) return true;
  }
  return false;
}

/**
 * The nearest road user going the rider's way behind it (or alongside: a negative gap), standing or
 * not, within 4.5 m to its right or 1.5 m to its left, on its level, with its front within `metres`
 * of the rider's rear: that gap (m) and its speed (m/s; null: unknown). Null: none. For the record of
 * a rider's move right (roadway_cyclist_injured), as isCarBehind measures.
 * Why not isRearClear's reach: it lets a standing car be, and a car standing behind a rider that
 * moved out and then driving off past it is the case the record is for (L1's hand-over).
 */
export function nearestBehind(
  position: Vector3,
  forward: Vector3,
  riderHalf: number,
  users: readonly RoadUser[],
  metres: number,
): { gapM: number; speed: number | null } | null {
  let best: { gapM: number; speed: number | null } | null = null;
  for (const u of users) {
    const dx = u.position.x - position.x;
    const dz = u.position.z - position.z;
    const along = dx * forward.x + dz * forward.z;
    const left = dx * forward.z - dz * forward.x;
    const gapM = -along - u.half - riderHalf;
    const isNear = gapM <= metres && along <= u.half + 1;
    const isOnItsSide = left > -4.5 && left < 1.5;
    const isSameLevel = Math.abs(u.position.y - position.y) < 3;
    const isSameWay = u.forward === null || u.forward.x * forward.x + u.forward.z * forward.z > 0.5;
    const isNearest = best === null || gapM < best.gapM;
    if (isNear && isOnItsSide && isSameLevel && isSameWay && isNearest) best = { gapM, speed: u.speed };
  }
  return best;
}

/**
 * `current` moved toward `target` by at most `step` (m; + is left), but not right (down) when
 * `mayGoRight` is false: a rider holds its line rather than move out in front of a car (第26条の2第2項).
 */
export function sideStep(current: number, target: number, step: number, mayGoRight: boolean): number {
  const isRightward = target < current;
  if (isRightward && !mayGoRight) return current;
  return current + Math.max(-step, Math.min(step, target - current));
}

/**
 * A rider's cruise (km/h) from two uniform draws: the ママチャリ's normal (CITY_CRUISE_KMH, Box–Muller,
 * cut to its range), the sport bike's even over SPORT_CRUISE_KMH.
 */
export function cruiseKmh(variant: "city" | "sport", u: number, v: number): number {
  if (variant === "sport") {
    const [low, high] = SPORT_CRUISE_KMH.value;
    return low + u * (high - low);
  }
  const { mean, sd, min, max } = CITY_CRUISE_KMH.value;
  const z = Math.sqrt(-2 * Math.log(Math.max(1e-9, u))) * Math.cos(2 * Math.PI * v);
  return Math.min(max, Math.max(min, mean + z * sd));
}

/**
 * A 32-bit LCG (Numerical Recipes' constants, as the traffic's spawn): the riders' own random state,
 * seeded from ?seed=. Why not Math.random: it is the page's seeded generator, and drawing from it would
 * move every other draw of the session.
 */
export class RiderRandom {
  private state: number;
  constructor(seed: number) {
    this.state = seed >>> 0;
  }
  /** The next draw as a uint32. */
  nextU32(): number {
    this.state = (this.state * 1664525 + 1013904223) >>> 0;
    return this.state;
  }
  /** The next draw in [0, 1). */
  next(): number {
    return this.nextU32() / 0x1_0000_0000;
  }
}
