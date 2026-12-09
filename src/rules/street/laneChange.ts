import { VIOLATIONS } from "../../game/traffic";
import { isLaneChangeBanned, laneOfOffset } from "../../world/laneChange";
import type { Segment } from "../../world/roads";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/**
 * 進路変更禁止 (JARTIC 52・119, 第26条の2第3項): crossing a yellow lane line, lanes counted from the left
 * kerb with the same lanes and the same "where" as the route's lane plan (src/world/laneChange.ts).
 */
export class LaneChangeRule implements Rule {
  readonly id = "laneChange";
  readonly kinds = ["laneChange"] as const;
  private track: { seg: Segment; lane: number } | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, align, kmh } = ctx;
    const seg = road?.seg;
    if (!road || !seg || !isLaneChangeBanned(seg) || kmh <= 5 || Math.abs(align) <= 0.8 || ctx.isTurning) {
      this.track = null;
      return;
    }
    const lane = laneOfOffset(seg, road.lateral * Math.sign(align));
    // From lane to lane only: coming in over the edge or the centre line (a turn's curve, a street
    // that widens) crosses no yellow lane line.
    const t = this.track;
    const isLaneChange =
      t !== null &&
      t.seg === seg &&
      t.lane !== lane &&
      t.lane >= 0 &&
      t.lane < seg.lanes &&
      lane >= 0 &&
      lane < seg.lanes;
    if (isLaneChange) out.push(violation(VIOLATIONS.laneChange, 15000));
    this.track = { seg, lane };
  }

  jump(): void {
    this.track = null;
  }
}
