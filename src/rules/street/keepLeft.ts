import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Right of the centre line by more than OVER_M (m, the car's centre) for more than HELD_MS. */
export const KEEP_LEFT = { OVER_M: -0.8, HELD_MS: 2000 } as const;

/**
 * 通行区分違反 (第17条第4項, 右側通行): on a two-way street 5.5 m wide or more, well right of the centre
 * line (lateral < −0.8 m of the travel direction) above 10 km/h for 2 s.
 */
export class KeepLeftRule implements Rule {
  readonly id = "keepLeft";
  readonly kinds = ["keepLeft"] as const;
  private rightSince: number | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, align, kmh, now } = ctx;
    const isTwoWay = road !== null && road.seg.oneway === 0 && road.seg.line.width >= 5.5;
    // Positive lateral = left of the travel direction; well right of the centre line is 右側通行.
    const isRightSide =
      isTwoWay && kmh > 10 && Math.abs(align) > 0.8 && road.lateral * Math.sign(align) < KEEP_LEFT.OVER_M;
    this.rightSince = heldSince(isRightSide, this.rightSince, now);
    if (hasHeldOver(this.rightSince, now, KEEP_LEFT.HELD_MS)) out.push(violation(VIOLATIONS.keepLeft, 15000));
  }
}
