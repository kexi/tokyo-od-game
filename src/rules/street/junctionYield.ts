import type { Vector3 } from "../../gpu";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { CAR_HALF } from "../../physics/carBody";
import { usesGroundSurface } from "../../world/roadClass";
import { crossingArms } from "../../world/roadMarkings";
import type { Segment } from "../../world/roads";
import type { TrafficControl } from "../../world/trafficControl";
import { halfOf, violation, type Rule, type RuleContext, type RuleEvent, type RuleVehicle } from "../types";

/** The junction is watched from this far before its node (m) to PAST_M past it. */
const APPROACH_M = 30;
const PAST_M = 25;
/** The car is in the junction this far (m) outside the widest crossing road's half width. */
const BOX_SPARE_M = 6;
/** Only while the car moves faster than this (km/h); a car standing in the way is boxBlocked.ts's. */
const MIN_KMH = 5;
/** The other vehicle moves (m/s): one standing gives way already. */
const MOVING_MPS = 2;
/** Beside each other's body (m): the other's half width, with a little to spare. */
const OTHER_HALF_WIDTH_M = 0.95;
/**
 * 進行妨害 (第2条第1項第22号): the other would have to brake harder than this (m/s², 0.3 G) to let the
 * car clear its way first, as judged at the expressway's merges (expresswayLaw.ts MERGE_LAW).
 */
export const HARD_BRAKE_MS2 = 3;
/** Where neither road says who goes first by its width: one this many times wider is 「明らかに広い」. */
const WIDER_BY = 1.5;
/** A road this wide (m) has a centre line; against one without it is the wider (autoDriver.ts crossing). */
const CENTRE_LINE_M = 5.5;
/** One of these is booked at most once in this long (game ms). */
export const JUNCTION_YIELD_COOLDOWN_MS = 15_000;

type Junction = {
  node: number;
  pos: Vector3;
  /** The street the car came by, and its way into the node. */
  seg: Segment;
  dir: 1 | -1;
  tIn: Vector3;
  half: number;
  isBooked: boolean;
};

/**
 * Cutting off a vehicle that goes first at a junction, judged by the braking it takes to miss the car
 * (brakeToClear), once a junction:
 * - 交差点優先車妨害: turning right in front of an oncoming vehicle going straight on or turning left
 *   (第37条); at a junction without signals, a vehicle from the left (第36条第1項第1号).
 * - 優先道路通行車妨害等: a vehicle on a road clearly wider than the car's (第36条第2項).
 * - 指定場所一時不停止等: any vehicle on the crossing road, from a street with a 止まれ (第43条後段).
 * Not looked at: 優先道路 by sign (the data has none), and 環状交差点 (第37条の2).
 */
export class JunctionYieldRule implements Rule {
  readonly id = "junctionYield";
  readonly kinds = ["turnObstruct", "priorityObstruct", "stopSign"] as const;
  private at: Junction | null = null;

  constructor(private readonly control: Pick<TrafficControl, "nextStop">) {}

  step(ctx: RuleContext, out: RuleEvent[]): void {
    if (ctx.onDeck || ctx.prev === null || ctx.jumped) {
      this.at = null;
      return;
    }
    this.track(ctx);
    const j = this.at;
    if (!j || j.isBooked || ctx.kmh <= MIN_KMH) return;
    const toNode = Math.hypot(ctx.car.x - j.pos.x, ctx.car.z - j.pos.z);
    if (toNode > j.half + BOX_SPARE_M) return;
    // Right of the way in: leftOf(tIn) is (tIn.z, −tIn.x).
    const goingRight = -(ctx.forward.x * j.tIn.z - ctx.forward.z * j.tIn.x);
    for (const o of ctx.others) {
      if (o.speed < MOVING_MPS || o.kind === "bicycle") continue;
      const found = this.judge(ctx, j, o, goingRight);
      if (!found) continue;
      j.isBooked = true;
      out.push(found);
      return;
    }
  }

  jump(): void {
    this.at = null;
  }

  stop(): void {
    this.at = null;
  }

  private track(ctx: RuleContext): void {
    const { road, align, graph, car } = ctx;
    const j = this.at;
    if (j && Math.hypot(car.x - j.pos.x, car.z - j.pos.z) > PAST_M + j.half) this.at = null;
    if (!road || Math.abs(align) <= 0.7) return;
    const dir: 1 | -1 = align > 0 ? 1 : -1;
    const { seg } = road;
    const toNode = dir === 1 ? seg.length - road.s : road.s;
    const node = dir === 1 ? seg.to : seg.from;
    if (toNode > APPROACH_M || this.at?.node === node) return;
    const arms = [...new Set(graph.nodes.get(node) ?? [])].map((id) => graph.segments[id]);
    const isJunction = arms.length >= 3 && crossingArms(graph, node, seg).length > 0;
    if (!isJunction || !arms.every((s) => usesGroundSurface(s.line))) return;
    const end = graph.sample(seg, dir === 1 ? seg.length : 0);
    this.at = {
      node,
      pos: end.pos,
      seg,
      dir,
      tIn: end.dir.multiplyScalar(dir),
      half: Math.max(3, ...arms.filter((s) => s !== seg).map((s) => s.line.width / 2)),
      isBooked: false,
    };
  }

  private judge(ctx: RuleContext, j: Junction, o: RuleVehicle, goingRight: number): RuleEvent | null {
    const facing = o.forward.dot(j.tIn);
    const isOncoming = facing < -0.7;
    const isCrossing = Math.abs(facing) < 0.7;
    if (!isOncoming && !isCrossing) return null;
    // Turning right: the nose is already well round (about 12°), so the street is not just bending.
    if (isOncoming && goingRight < 0.2) return null;
    const brake = brakeToClear(ctx, o);
    if (brake < HARD_BRAKE_MS2) return null;
    if (isOncoming) return found("turnObstruct", "violationDetail.turnObstruct");
    if (this.hasSignal(j.seg, j.dir)) return null;
    const street = ctx.graph.nearest(o.position, 15);
    if (!street || street.seg === j.seg) return null;
    const oDir: 1 | -1 = o.forward.dot(street.dir) >= 0 ? 1 : -1;
    const isTowardNode = (oDir === 1 ? street.seg.to : street.seg.from) === j.node;
    // It has to stop itself, or the lights are for it: then the car goes first or by the signal.
    if (!isTowardNode || this.hasStopSign(street.seg, oDir) || this.hasSignal(street.seg, oDir)) return null;
    if (this.hasStopSign(j.seg, j.dir)) return found("stopSign", "violationDetail.stopSignObstruct");
    const ours = j.seg.line.width;
    const theirs = street.seg.line.width;
    if (isWider(theirs, ours)) return found("priorityObstruct", "violationDetail.priorityObstruct");
    // From the left: it goes to the right across the car's way in.
    const isFromLeft = o.forward.x * j.tIn.z - o.forward.z * j.tIn.x < 0;
    return isFromLeft && !isWider(ours, theirs)
      ? found("turnObstruct", "violationDetail.leftObstruct")
      : null;
  }

  private hasSignal(seg: Segment, dir: 1 | -1): boolean {
    return this.lastLine(seg, dir) === "signal";
  }

  private hasStopSign(seg: Segment, dir: 1 | -1): boolean {
    return this.lastLine(seg, dir) === "stop";
  }

  /** What the stop line before the junction at the end of `seg` is for (null: there is none). */
  private lastLine(seg: Segment, dir: 1 | -1): "signal" | "stop" | "rail" | null {
    const from = Math.max(0, seg.length - LINE_REACH_M);
    return this.control.nextStop(seg, dir, from, (ap) => ap.site === "junction")?.approach.kind ?? null;
  }
}

/** A junction's stop line is within this far (m) of its node. */
const LINE_REACH_M = 45;

const found = (
  kind: "turnObstruct" | "priorityObstruct" | "stopSign",
  detail: Parameters<typeof inJapanese>[0],
): RuleEvent => violation(VIOLATIONS[kind], JUNCTION_YIELD_COOLDOWN_MS, inJapanese(detail));

/** Whether a road `a` m wide goes before one `b` m wide by its width (第36条第2項「明らかに広い」). */
const isWider = (a: number, b: number) => a >= b * WIDER_BY || (a >= CENTRE_LINE_M && b < CENTRE_LINE_M);

/**
 * The braking (m/s²) the other vehicle needs so as not to reach the car before it has cleared the
 * other's way, both going straight on as they are now; 0 when it need not brake, or the car is not
 * going across its way.
 */
export function brakeToClear(ctx: Pick<RuleContext, "car" | "forward" | "kmh">, o: RuleVehicle): number {
  const dx = ctx.car.x - o.position.x;
  const dz = ctx.car.z - o.position.z;
  const ahead = dx * o.forward.x + dz * o.forward.z;
  const across = dx * o.forward.z - dz * o.forward.x;
  const cos = Math.abs(ctx.forward.x * o.forward.x + ctx.forward.z * o.forward.z);
  const sinLeft = ctx.forward.x * o.forward.z - ctx.forward.z * o.forward.x;
  const sin = Math.abs(sinLeft);
  // The car's box as seen along the other's way, and across it.
  const reachAlong = CAR_HALF.z * cos + CAR_HALF.x * sin;
  const reachAcross = CAR_HALF.z * sin + CAR_HALF.x * cos + OTHER_HALF_WIDTH_M;
  if (Math.abs(across) >= reachAcross) return 0;
  const gap = ahead - reachAlong - halfOf(o);
  if (ahead <= 0) return 0;
  const speedAcross = (ctx.kmh / 3.6) * sinLeft;
  if (Math.abs(speedAcross) < 0.3) return 0;
  const clearS = (reachAcross - across * Math.sign(speedAcross)) / Math.abs(speedAcross);
  const v = o.speed;
  if (v * clearS <= gap) return 0;
  if (gap <= 0) return Infinity;
  // Slowed evenly over clearS it is at the car's place just as the car leaves it; where that would
  // stop it sooner, it stops short.
  const toArrive = (2 * (v * clearS - gap)) / (clearS * clearS);
  return toArrive * clearS <= v ? toArrive : (v * v) / (2 * gap);
}
