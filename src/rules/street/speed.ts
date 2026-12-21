import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { speedViolation } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { isExpressway } from "../../world/roadClass";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** 速度超過 is over the limit by more than this (km/h). */
export const SPEED_OVER_KMH = 1;

/** Booked once over the limit for longer than this (game ms, lawTimers.ts hasHeldOver). */
export const SPEED_HELD_MS = 3000;

/** One 速度超過 is booked at most once in this long (game ms). */
export const SPEED_COOLDOWN_MS = 20000;

/**
 * 速度超過 (第22条): over the limit by more than 1 km/h for 3 s. On the expressway (高速自動車国道等)
 * 30–40 km/h over is still a 反則行為 (traffic.ts speedViolation).
 */
export class SpeedRule implements Rule {
  readonly id = "speed";
  readonly kinds = ["speed"] as const;
  private overSince: number | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { limit, kmh, now, road } = ctx;
    const isOver = limit !== null && kmh > limit + SPEED_OVER_KMH;
    this.overSince = heldSince(isOver, this.overSince, now);
    if (!hasHeldOver(this.overSince, now, SPEED_HELD_MS) || limit === null) return;
    const isOnExpressway = road !== null && isExpressway(road.seg.line);
    const v = speedViolation(kmh - limit, isOnExpressway);
    // Recorded in Japanese (stored, read by Y and the AI); violationDetail() shows it translated.
    const key = ctx.limitKind === "sign" ? "violationDetail.speedSign" : "violationDetail.speedStatutory";
    const over = Math.round(kmh - limit);
    const detail = inJapanese(key, { limit, kmh: Math.round(kmh), over });
    if (v) out.push(violation(v, SPEED_COOLDOWN_MS, detail));
  }
}
