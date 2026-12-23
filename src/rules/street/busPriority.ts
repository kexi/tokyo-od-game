import { Vector3 } from "../../gpu";
import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { leftOf } from "../../world/roads";
import { JARTIC } from "../sections";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";
import { inBusLane, isTurningLeftSoon } from "./busLane";

/** A bus this close behind (m) in the car's line is 後方から接近してきた. Game thresholds. */
export const BUS_BEHIND_M = 30;
export const IN_LINE_M = 1.5;
/** How long (ms) the car may take to move out once a bus is behind it (「速やかに」). */
export const MOVE_OUT_MS = 5000;
/** Only above this speed (km/h) does being in the 優先通行帯 count. */
export const BUS_PRIORITY_MIN_KMH = 5;
/** One 路線バス等優先通行帯違反 is booked at most once in this long (game ms). */
export const BUS_PRIORITY_COOLDOWN_MS = 60000;
/** A bus going the car's way: its forward · the car's above this. */
export const BUS_SAME_WAY = 0.7;

/**
 * 路線バス等優先通行帯違反 (JARTIC 24, 第20条の2第2項): in the priority lane while it is in force with a
 * 路線バス等 coming up behind in the same lane, not moved out within 5 s. Every traffic bus (kind
 * "bus": the Toei buses and the generic ones, drawn as the same city bus) counts as a 路線バス等.
 * Not looked at: the 第20条の2第2項 case where the lane is so crowded the car could not get out.
 */
export class BusPriorityRule implements Rule {
  readonly id = "busPriority";
  readonly kinds = ["busPriority"] as const;
  private since: number | null = null;
  private readonly rel = new Vector3();
  private readonly left = new Vector3();

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const isIn =
      ctx.kmh > BUS_PRIORITY_MIN_KMH && inBusLane(ctx, JARTIC.busPriority) && !isTurningLeftSoon(ctx);
    const isBusBehind = isIn && this.busBehind(ctx);
    this.since = heldSince(isBusBehind, this.since, ctx.now);
    if (hasHeldOver(this.since, ctx.now, MOVE_OUT_MS))
      out.push(
        violation(
          VIOLATIONS.busPriority,
          BUS_PRIORITY_COOLDOWN_MS,
          inJapanese("violationDetail.busPriority"),
        ),
      );
  }

  private busBehind(ctx: RuleContext): boolean {
    const { car, forward } = ctx;
    leftOf(forward, 1, this.left);
    return ctx.others.some((o) => {
      if (o.kind !== "bus" || o.forward.dot(forward) < BUS_SAME_WAY) return false;
      const rel = this.rel.copy(o.position).sub(car).setY(0);
      const along = rel.dot(forward);
      return along < 0 && along > -BUS_BEHIND_M && Math.abs(rel.dot(this.left)) < IN_LINE_M;
    });
  }
}
