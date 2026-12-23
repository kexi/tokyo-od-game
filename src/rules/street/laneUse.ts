import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { isLaneChangeBanned, laneOfOffset } from "../../world/laneChange";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** How far ahead (m along the route) a right turn makes the right lane 右折の準備 (第20条第3項). */
export const RIGHT_TURN_PREP_M = 150;

/** Only above this speed (km/h) does driving in the right lane count. */
export const LANE_USE_MIN_KMH = 10;

/** The car runs along the street: |forward · the segment's direction| above this. */
export const LANE_USE_ALIGN = 0.8;

/** Held in the right lane longer than this (ms), it is booked. */
export const LANE_USE_HELD_MS = 20000;

/** One 通行帯違反 is booked at most once in this long (game ms). */
export const LANE_USE_COOLDOWN_MS = 60000;

/**
 * 通行帯違反 (第20条第1項): the rightmost lane of a two-way street with 2 lanes or more a side is for
 * overtaking and getting ready to turn right, not for driving along: held for 20 s it is booked.
 */
export class LaneUseRule implements Rule {
  readonly id = "laneUse";
  readonly kinds = ["laneUse"] as const;
  private rightLaneSince: number | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, align, kmh, now } = ctx;
    if (
      !road ||
      road.seg.lanes < 2 ||
      road.seg.oneway !== 0 ||
      kmh <= LANE_USE_MIN_KMH ||
      Math.abs(align) <= LANE_USE_ALIGN
    ) {
      this.rightLaneSince = null;
      return;
    }
    const s = road.seg;
    const lane = laneOfOffset(s, road.lateral * Math.sign(align));
    const turnAhead = ctx.route?.maneuvers.find((m) => m.at > ctx.routeAt);
    const isPreparingRight =
      turnAhead !== undefined &&
      turnAhead.at - ctx.routeAt < RIGHT_TURN_PREP_M &&
      /right|uturn/i.test(turnAhead.turn);
    // 第20条第3項: staying in the lane a yellow lane line keeps it in (第26条の2第3項) is no 通行帯違反.
    const isRightLane = lane === s.lanes - 1 && !isPreparingRight && !isLaneChangeBanned(s);
    this.rightLaneSince = heldSince(isRightLane, this.rightLaneSince, now);
    if (hasHeldOver(this.rightLaneSince, now, LANE_USE_HELD_MS))
      out.push(violation(VIOLATIONS.laneUse, LANE_USE_COOLDOWN_MS));
  }
}
