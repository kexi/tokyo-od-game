import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Right of the centre line by more than OVER_M (m, the car's centre) for more than HELD_MS. */
export const KEEP_LEFT = { OVER_M: -0.8, HELD_MS: 2000 } as const;

/** Only on a two-way street at least this wide (m, its line's width). */
export const KEEP_LEFT_WIDTH_M = 5.5;

/** Only above this speed (km/h). */
export const KEEP_LEFT_MIN_KMH = 10;

/** Only while running along the street: |forward · street| above this. */
export const KEEP_LEFT_ALIGN = 0.8;

/** One 右側通行 is booked at most once in this long (game ms). */
export const KEEP_LEFT_COOLDOWN_MS = 15000;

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
    const isTwoWay = road !== null && road.seg.oneway === 0 && road.seg.line.width >= KEEP_LEFT_WIDTH_M;
    // Positive lateral = left of the travel direction; well right of the centre line is 右側通行.
    const isRightSide =
      isTwoWay &&
      kmh > KEEP_LEFT_MIN_KMH &&
      Math.abs(align) > KEEP_LEFT_ALIGN &&
      road.lateral * Math.sign(align) < KEEP_LEFT.OVER_M;
    this.rightSince = heldSince(isRightSide, this.rightSince, now);
    if (hasHeldOver(this.rightSince, now, KEEP_LEFT.HELD_MS))
      out.push(violation(VIOLATIONS.keepLeft, KEEP_LEFT_COOLDOWN_MS));
  }
}
