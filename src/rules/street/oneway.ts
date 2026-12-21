import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { isExpressway, sourceOf } from "../../world/roadClass";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Against the one-way street only above this speed (km/h). */
export const ONEWAY_MIN_KMH = 5;

/** Against it: the car's forward · the permitted direction below minus this. */
export const ONEWAY_AGAINST_ALIGN = 0.7;

/** Booked once against it for longer than this (game ms, lawTimers.ts hasHeldOver). */
export const ONEWAY_HELD_MS = 1500;

/** One 逆走 is booked at most once in this long (game ms). */
export const ONEWAY_COOLDOWN_MS = 20000;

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
      road !== null &&
      !isOsmXw &&
      road.seg.oneway !== 0 &&
      kmh > ONEWAY_MIN_KMH &&
      align * road.seg.oneway < -ONEWAY_AGAINST_ALIGN;
    this.wrongWaySince = heldSince(isWrongWay, this.wrongWaySince, now);
    if (hasHeldOver(this.wrongWaySince, now, ONEWAY_HELD_MS))
      out.push(violation(VIOLATIONS.noEntry, ONEWAY_COOLDOWN_MS));
  }
}
