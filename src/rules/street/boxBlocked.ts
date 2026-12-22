import type { Vector3 } from "../../gpu";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { CAR_HALF } from "../../physics/carBody";
import { crosswalkAhead, CROSSWALK_HALF_M } from "../../world/crosswalkYield";
import type { Crossing } from "../../world/regulations";
import { crossingArms } from "../../world/roadMarkings";
import { usesGroundSurface } from "../../world/roadClass";
import { halfOf, violation, type Rule, type RuleContext, type RuleEvent, type RuleVehicle } from "../types";

/** Junctions and crosswalks this near (m) are watched. */
const WATCH_M = 40;
/** The vehicle ahead was no faster than this (m/s) when the car went in: there was no going on to see. */
const SLOW_AHEAD_MPS = 2;
/** The room needed beyond the box or the stripes: the car's length and this (m). */
const ROOM_SPARE_M = 0.5;
/** The nose is in it once this far (m) past its edge: the edges are worked out from the maps' widths. */
const IN_BY_M = 0.5;
/** In the car's line: no further across than this (m), headed its way (the dot above ALIGN). */
const IN_LINE_M = 1.5;
const ALIGN = 0.7;
/** The car stands (below this, km/h) in it for longer than this (game ms) behind that vehicle. */
const STOOD_KMH = 2;
export const BOX_HELD_MS = 3000;
/** One 交差点等進入禁止違反 is booked at most once in this long (game ms). */
export const BOX_COOLDOWN_MS = 20_000;

/** A stretch of the car's way it may not stop in: along its nose from its centre (m). */
type Zone = { key: Crossing | number; what: "junction" | "crosswalk"; start: number; end: number };

type Entry = {
  /** Whether the nose was already past the start at the last step. */
  isIn: boolean;
  /** The vehicle there was no room behind when the car went in (null: there was room). */
  behind: object | null;
  stoodSince: number | null;
  isBooked: boolean;
};

/**
 * 交差点等進入禁止違反 (第50条): into a junction (第1項) or onto a crosswalk (第2項) with the traffic
 * ahead leaving no room beyond, so that the car stands in it. Judged by what came of it: the vehicle
 * ahead was already slow or standing with less than a car's length free past the box when the car's
 * nose went in, and the car then stood there for 3 s behind it.
 *
 * Why not at the entry alone: 第50条 asks whether the car 「停止することとなるおそれがある」, and a
 * queue that moves off as the car goes in was no such case. Why the vehicle ahead has to be past the
 * box: a car waiting in the middle to turn right (第37条), or behind another that does, is where the
 * law sends it. 踏切 (the same 第2項) are railCrossing.ts's.
 */
export class BoxBlockedRule implements Rule {
  readonly id = "boxBlocked";
  readonly kinds = ["boxBlocked"] as const;
  private readonly entries = new Map<Zone["key"], Entry>();
  /**
   * The junctions seen ahead along the car's street, by node: kept until they are out of reach. Why
   * not found anew each step: in the box itself the nearest street is as often the one crossing.
   */
  private readonly junctions = new Map<number, { pos: Vector3; half: number }>();

  step(ctx: RuleContext, out: RuleEvent[]): void {
    if (ctx.onDeck || ctx.prev === null || ctx.jumped) {
      this.forget();
      return;
    }
    this.noteJunctions(ctx);
    const seen = new Set<Zone["key"]>();
    for (const zone of [...crosswalksOf(ctx), ...this.junctionZones(ctx)]) {
      seen.add(zone.key);
      this.judge(ctx, zone, out);
    }
    for (const key of this.entries.keys()) if (!seen.has(key)) this.entries.delete(key);
  }

  jump(): void {
    this.forget();
  }

  stop(): void {
    this.forget();
  }

  private forget(): void {
    this.entries.clear();
    this.junctions.clear();
  }

  private noteJunctions(ctx: RuleContext): void {
    const { graph, car, road } = ctx;
    for (const [node, j] of this.junctions)
      if (Math.hypot(j.pos.x - car.x, j.pos.z - car.z) > WATCH_M) this.junctions.delete(node);
    if (!road || Math.abs(ctx.align) <= ALIGN) return;
    const { seg } = road;
    for (const [node, pos] of [
      [seg.from, seg.pts[0]],
      [seg.to, seg.pts[seg.pts.length - 1]],
    ] as const) {
      if (this.junctions.has(node) || Math.hypot(pos.x - car.x, pos.z - car.z) > WATCH_M) continue;
      const arms = [...new Set(graph.nodes.get(node) ?? [])].map((id) => graph.segments[id]);
      const crossing = crossingArms(graph, node, seg);
      const isJunction =
        arms.length >= 3 && crossing.length > 0 && arms.every((s) => usesGroundSurface(s.line));
      // The box ends at the kerb line of the widest road crossing (its half width). Only what crosses:
      // the car's own wide road drawn twice made a box of its width with no junction there (銀座).
      if (isJunction)
        this.junctions.set(node, { pos, half: Math.max(...crossing.map((s) => s.line.width)) / 2 });
    }
  }

  private *junctionZones(ctx: RuleContext): Generator<Zone> {
    const { car, forward } = ctx;
    for (const [node, j] of this.junctions) {
      const mid = (j.pos.x - car.x) * forward.x + (j.pos.z - car.z) * forward.z;
      yield { key: node, what: "junction", start: mid - j.half, end: mid + j.half };
    }
  }

  private judge(ctx: RuleContext, zone: Zone, out: RuleEvent[]): void {
    const isIn = zone.start + IN_BY_M < CAR_HALF.z && zone.end > -CAR_HALF.z;
    const known = this.entries.get(zone.key);
    const e: Entry = known ?? { isIn, behind: null, stoodSince: null, isBooked: false };
    this.entries.set(zone.key, e);
    const isEntering = known !== undefined && !e.isIn && isIn;
    if (isEntering) e.behind = blockerOf(ctx, zone)?.key ?? null;
    if (!isIn) {
      e.behind = null;
      e.isBooked = false;
    }
    e.isIn = isIn;
    const isHeld =
      isIn && e.behind !== null && Math.abs(ctx.kmh) < STOOD_KMH && blockerOf(ctx, zone)?.key === e.behind;
    e.stoodSince = isHeld ? (e.stoodSince ?? ctx.now) : null;
    const isDue = e.stoodSince !== null && ctx.now - e.stoodSince > BOX_HELD_MS;
    if (!isDue || e.isBooked) return;
    e.isBooked = true;
    const key =
      zone.what === "junction" ? "violationDetail.boxBlockedJunction" : "violationDetail.boxBlockedCrosswalk";
    out.push(violation(VIOLATIONS.boxBlocked, BOX_COOLDOWN_MS, inJapanese(key)));
  }
}

/** The slow vehicle ahead in the car's line past `zone` with too little room behind it, or null. */
function blockerOf(ctx: RuleContext, zone: Zone): RuleVehicle | null {
  const { car, forward } = ctx;
  let best: RuleVehicle | null = null;
  let bestAlong = Infinity;
  for (const o of ctx.others) {
    const dx = o.position.x - car.x;
    const dz = o.position.z - car.z;
    const along = dx * forward.x + dz * forward.z;
    const across = Math.abs(dx * forward.z - dz * forward.x);
    const isAhead = along > 0 && across < IN_LINE_M && o.forward.dot(forward) > ALIGN;
    if (!isAhead || along >= bestAlong) continue;
    best = o;
    bestAlong = along;
  }
  if (!best || Math.abs(best.speed) > SLOW_AHEAD_MPS) return null;
  const isBeyond = bestAlong > zone.end;
  const room = bestAlong - halfOf(best) - zone.end;
  return isBeyond && room < 2 * CAR_HALF.z + ROOM_SPARE_M ? best : null;
}

/** The crosswalks on the car's way, near it. */
function* crosswalksOf(ctx: RuleContext): Generator<Zone> {
  const { graph, car, forward } = ctx;
  for (const crossing of ctx.applied?.crossings ?? []) {
    if (Math.hypot(crossing.pos.x - car.x, crossing.pos.z - car.z) > WATCH_M) continue;
    const at = crosswalkAhead(graph, crossing, car, forward);
    if (!at) continue;
    const { toMiddle } = at;
    yield {
      key: crossing,
      what: "crosswalk",
      start: toMiddle - CROSSWALK_HALF_M,
      end: toMiddle + CROSSWALK_HALF_M,
    };
  }
}
