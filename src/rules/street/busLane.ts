import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { laneOfOffset } from "../../world/laneChange";
import { isInForce } from "../../world/regulations";
import { JARTIC } from "../sections";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Before a left turn (route) or a junction this near (m), being in the bus lane is 左折の準備. */
export const LEFT_TURN_PREP_M = 50;
export const JUNCTION_M = 30;
/** The car runs along the street: |forward · the segment's direction| above this. */
export const BUS_LANE_ALIGN = 0.8;
/** Only above this speed (km/h) does being in the 専用通行帯 count. */
export const BUS_LANE_MIN_KMH = 10;
/** In the 専用通行帯 longer than this (ms), it is booked. */
export const BUS_LANE_HELD_MS = 3000;
/** One 通行帯違反 of the 専用通行帯 is booked at most once in this long (game ms). */
export const BUS_LANE_COOLDOWN_MS = 60000;

/**
 * Whether the car is in a bus lane of this code now: the code in force on the segment for the car's
 * way (a one-sided row covers the traffic whose left kerb it is on, regulations.ts
 * laneSectionMatcher), the street has 2 lanes or more that way and the car is in the leftmost.
 * Why not a street with one lane a side: whether its only lane is the bus lane (and the car may not
 * use the street at all) is not something the data says.
 */
export function inBusLane(ctx: RuleContext, code: number): boolean {
  const { road, align, clock } = ctx;
  if (!road || Math.abs(align) <= BUS_LANE_ALIGN || road.seg.lanes < 2) return false;
  const dir = align > 0 ? 1 : -1;
  const rule = road.seg.rules.find(
    (r) => r.code === code && isInForce(r, clock) && (r.side === undefined || r.side === dir),
  );
  if (!rule) return false;
  return laneOfOffset(road.seg, road.lateral * Math.sign(align)) === 0;
}

/** In the leftmost lane to turn left (第20条の2第1項 「左折し…」, 第34条第1項) or close to a junction. */
export function isTurningLeftSoon(ctx: RuleContext): boolean {
  const { road, align, route, routeAt } = ctx;
  if (!road) return false;
  const toNode = align > 0 ? road.seg.length - road.s : road.s;
  if (toNode < JUNCTION_M) return true;
  const next = route?.maneuvers.find((m) => m.at > routeAt);
  return next !== undefined && next.at - routeAt < LEFT_TURN_PREP_M && /left/i.test(next.turn);
}

/**
 * 通行帯違反 in a 路線バス等専用通行帯 (JARTIC 1112, 第20条の2第1項): in the bus lane while it is in force
 * above 10 km/h for 3 s, other than getting ready to turn left.
 */
export class BusLaneRule implements Rule {
  readonly id = "busLane";
  readonly kinds = ["busLane"] as const;
  private since: number | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const isIn = ctx.kmh > BUS_LANE_MIN_KMH && inBusLane(ctx, JARTIC.busLane) && !isTurningLeftSoon(ctx);
    this.since = heldSince(isIn, this.since, ctx.now);
    if (hasHeldOver(this.since, ctx.now, BUS_LANE_HELD_MS))
      out.push(violation(VIOLATIONS.busLane, BUS_LANE_COOLDOWN_MS, inJapanese("violationDetail.busLane")));
  }
}
