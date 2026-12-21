import { VIOLATIONS } from "../../game/traffic";
import { isLaneChangeBanned, laneOfOffset } from "../../world/laneChange";
import type { Segment } from "../../world/roads";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Lanes are counted only faster than this (km/h). */
export const LANE_CHANGE_MIN_KMH = 5;

/** ... and only with |align| above this (running along the segment, not across it). */
export const LANE_CHANGE_ALIGN = 0.8;

/** One 進路変更禁止違反 is booked at most once in this long (game ms). */
export const LANE_CHANGE_COOLDOWN_MS = 15000;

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
    if (
      !road ||
      !seg ||
      !isLaneChangeBanned(seg) ||
      kmh <= LANE_CHANGE_MIN_KMH ||
      Math.abs(align) <= LANE_CHANGE_ALIGN ||
      ctx.isTurning
    ) {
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
    if (isLaneChange) out.push(violation(VIOLATIONS.laneChange, LANE_CHANGE_COOLDOWN_MS));
    this.track = { seg, lane };
  }

  jump(): void {
    this.track = null;
  }
}
