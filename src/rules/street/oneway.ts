import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { isExpressway, sourceOf } from "../../world/roadClass";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/**
 * 一方通行 (JARTIC 11): driving against the permitted direction for 1.5 s is 通行禁止違反 (第8条第1項).
 * Not the OSM expressway: its 逆走 is 通行区分違反 (expresswayWatch.ts).
 */
export class OnewayRule implements Rule {
  readonly id = "oneway";
  readonly kinds = ["noEntry"] as const;
  private wrongWaySince: number | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, align, kmh, now } = ctx;
    const isOsmXw = road !== null && isExpressway(road.seg.line) && sourceOf(road.seg.line) === "osm";
    const isWrongWay =
      road !== null && !isOsmXw && road.seg.oneway !== 0 && kmh > 5 && align * road.seg.oneway < -0.7;
    this.wrongWaySince = heldSince(isWrongWay, this.wrongWaySince, now);
    if (hasHeldOver(this.wrongWaySince, now, 1500)) out.push(violation(VIOLATIONS.noEntry, 20000));
  }
}
