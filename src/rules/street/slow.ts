import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";
import { JARTIC, ruleInForce } from "../sections";

/** 徐行 (JARTIC 61, 第42条): faster than a speed at which the car can stop at once (about 10 km/h). */
export class SlowRule implements Rule {
  readonly id = "slow";
  readonly kinds = ["slow"] as const;
  private slowSince: number | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const isFastWhereSlow = ruleInForce(ctx, JARTIC.slow) && ctx.kmh > 10;
    this.slowSince = heldSince(isFastWhereSlow, this.slowSince, ctx.now);
    if (hasHeldOver(this.slowSince, ctx.now, 1500)) out.push(violation(VIOLATIONS.slow, 20000));
  }
}
