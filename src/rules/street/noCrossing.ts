import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import type { Segment } from "../../world/roads";
import { JARTIC, ruleInForce } from "../sections";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Beyond the right edge of the carriageway by this much (m), the car has left the road. */
const OFF_ROAD_M = 1;
/** This close to a segment's end (m) it is a junction: turning into a side street is no 横断. */
const JUNCTION_M = 15;
/** A crossing takes at most this long (ms) from the left half. */
const WINDOW_MS = 15000;
/** The left half is read only with |align| above this (running along the street). */
export const NO_CROSSING_ALIGN = 0.7;
/** ... and only faster than this (km/h). */
export const NO_CROSSING_MIN_KMH = 3;
/** One 指定横断等禁止違反 is booked at most once in this long (game ms). */
export const NO_CROSSING_COOLDOWN_MS = 20000;

/**
 * 指定横断等禁止違反 at a 車両横断禁止 (JARTIC 50, sign 312, 第25条の2第2項): the sign forbids crossing
 * the road to the right (to go off it, 道路外の施設又は場所に出入するための右横断). Judged when a car that
 * was on the left half of a two-way street under the rule goes off its right edge away from a
 * junction, within WINDOW_MS, without coming onto another street.
 */
export class NoCrossingRule implements Rule {
  readonly id = "noCrossing";
  readonly kinds = ["noCrossing"] as const;
  private onLeft: { seg: Segment; dir: 1 | -1; at: number } | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, align, now, car, graph } = ctx;
    const isOnLeftHalf =
      road !== null &&
      road.seg.oneway === 0 &&
      Math.abs(align) > NO_CROSSING_ALIGN &&
      ctx.kmh > NO_CROSSING_MIN_KMH &&
      road.lateral * Math.sign(align) > 0 &&
      ruleInForce(ctx, JARTIC.noVehicleCrossing);
    if (isOnLeftHalf) this.onLeft = { seg: road.seg, dir: align > 0 ? 1 : -1, at: now };
    const w = this.onLeft;
    if (!w) return;
    const isStale = now - w.at > WINDOW_MS;
    const isOnOtherStreet = road !== null && road.seg !== w.seg;
    if (isStale || isOnOtherStreet) {
      this.onLeft = null;
      return;
    }
    const at = graph.nearestOn(w.seg, car);
    const rightOfCentre = -at.lateral * w.dir;
    const fromEnds = Math.min(at.s, w.seg.length - at.s);
    const isOffRight = rightOfCentre > w.seg.line.width / 2 + OFF_ROAD_M;
    if (!isOffRight || fromEnds <= JUNCTION_M) return;
    out.push(
      violation(VIOLATIONS.noCrossing, NO_CROSSING_COOLDOWN_MS, inJapanese("violationDetail.noCrossing")),
    );
    this.onLeft = null;
  }

  jump(): void {
    this.onLeft = null;
  }
}
