import { VIOLATIONS } from "../../game/traffic";
import type { Segment } from "../../world/roads";
import { JARTIC, ruleInForce } from "../sections";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** The heading is read only with |align| above this (running along the segment). */
export const UTURN_ALIGN = 0.7;

/** ... and only faster than this (km/h; reversing is negative and never counts). */
export const UTURN_MIN_KMH = 4;

/** A flip of the heading within this long of the last reading is a U-turn (game ms). */
export const UTURN_WITHIN_MS = 20000;

/** One 転回禁止違反 is booked at most once in this long (game ms). */
export const UTURN_COOLDOWN_MS = 20000;

/**
 * 転回禁止 (JARTIC 51, 第25条の2第2項): the heading along the same street flips within 20 s. Going
 * round the block and back along it the other way is not a U-turn, so the record resets on any other
 * street.
 */
export class UturnRule implements Rule {
  readonly id = "uturn";
  readonly kinds = ["uturn"] as const;
  private lastHeading: { seg: Segment; sgn: number; at: number } | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, align, kmh, now } = ctx;
    if (this.lastHeading && road && road.seg !== this.lastHeading.seg) this.lastHeading = null;
    if (!road || Math.abs(align) <= UTURN_ALIGN || kmh <= UTURN_MIN_KMH) return;
    const sgn = Math.sign(align);
    const last = this.lastHeading;
    const isUturn =
      last !== null && last.seg === road.seg && last.sgn !== sgn && now - last.at < UTURN_WITHIN_MS;
    if (isUturn && ruleInForce(ctx, JARTIC.noUturn)) out.push(violation(VIOLATIONS.uturn, UTURN_COOLDOWN_MS));
    this.lastHeading = { seg: road.seg, sgn, at: now };
  }
}
