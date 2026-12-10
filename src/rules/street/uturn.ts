import { VIOLATIONS } from "../../game/traffic";
import type { Segment } from "../../world/roads";
import { JARTIC, ruleInForce } from "../sections";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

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
    if (!road || Math.abs(align) <= 0.7 || kmh <= 4) return;
    const sgn = Math.sign(align);
    const last = this.lastHeading;
    const isUturn = last !== null && last.seg === road.seg && last.sgn !== sgn && now - last.at < 20000;
    if (isUturn && ruleInForce(ctx, JARTIC.noUturn)) out.push(violation(VIOLATIONS.uturn, 20000));
    this.lastHeading = { seg: road.seg, sgn, at: now };
  }
}
