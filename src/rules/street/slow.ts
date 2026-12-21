import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";
import { JARTIC, ruleInForce } from "../sections";

/** Faster than this is not 徐行 (km/h). */
export const SLOW_OVER_KMH = 10;

/** Booked once faster for longer than this (game ms, lawTimers.ts hasHeldOver). */
export const SLOW_HELD_MS = 1500;

/** One 徐行違反 is booked at most once in this long (game ms). */
export const SLOW_COOLDOWN_MS = 20000;

/** 徐行 (JARTIC 61, 第42条): faster than a speed at which the car can stop at once (about 10 km/h). */
export class SlowRule implements Rule {
  readonly id = "slow";
  readonly kinds = ["slow"] as const;
  private slowSince: number | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const isFastWhereSlow = ruleInForce(ctx, JARTIC.slow) && ctx.kmh > SLOW_OVER_KMH;
    this.slowSince = heldSince(isFastWhereSlow, this.slowSince, ctx.now);
    if (hasHeldOver(this.slowSince, ctx.now, SLOW_HELD_MS))
      out.push(violation(VIOLATIONS.slow, SLOW_COOLDOWN_MS));
  }
}
