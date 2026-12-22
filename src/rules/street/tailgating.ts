import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { CAR_HALF } from "../../physics/carBody";
import { isExpressway } from "../../world/roadClass";
import { halfOf, violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/**
 * 車間距離: bumper to bumper under this many seconds at the car's speed. 第26条 gives no figure (「直前の
 * 車両等が急に停止したときにおいてもこれに追突するのを避けることができるため必要な距離」); under a driver's
 * reaction time (0.75 s, autoTraffic.ts REACTION) the car would hit it before it braked. 0.6 s keeps a
 * margin under that, so following close in a moving queue is not booked. A game threshold.
 */
export const TAILGATING_S = 0.6;
/** Slower than these (km/h) it is a queue. */
export const TAILGATING_MIN_KMH = 25;
/** Held for longer than this (game ms): someone who cut in front is given time to be let ahead. */
export const TAILGATING_HELD_MS = 4000;
/** The vehicle ahead pulls away faster than this (m/s): the gap is opening by itself. */
const OPENING_MPS = 1;
/** In the car's line: no further across than this (m), headed its way (the dot above ALIGN). */
const IN_LINE_M = 1.2;
const ALIGN = 0.9;
/** One 車間距離不保持 is booked at most once in this long (game ms). */
export const TAILGATING_COOLDOWN_MS = 30_000;

/**
 * 車間距離不保持 (第26条): right behind the same moving vehicle in the car's line, under 0.6 s at 25 km/h
 * or more, for 4 s. On the expressway it is 高速自動車国道等車間距離不保持 (2 points). A bicycle ahead is
 * sidePassing.ts's.
 */
export class TailgatingRule implements Rule {
  readonly id = "tailgating";
  readonly kinds = ["tailgating", "xwTailgating"] as const;
  private since: number | null = null;
  private behind: object | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { kmh, now, road } = ctx;
    const own = kmh / 3.6;
    const lead = kmh >= TAILGATING_MIN_KMH ? leaderOf(ctx) : null;
    const isClose = lead !== null && lead.gap < own * TAILGATING_S && lead.speed - own < OPENING_MPS;
    const key = isClose ? lead.key : null;
    if (key !== this.behind) this.since = null;
    this.behind = key;
    this.since = heldSince(isClose, this.since, now);
    if (!lead || !hasHeldOver(this.since, now, TAILGATING_HELD_MS)) return;
    const kind = road !== null && isExpressway(road.seg.line) ? "xwTailgating" : "tailgating";
    const detail = inJapanese("violationDetail.tailgating", {
      kmh: Math.round(kmh),
      gap: (Math.round(Math.max(0, lead.gap) * 10) / 10).toFixed(1),
    });
    out.push(violation(VIOLATIONS[kind], TAILGATING_COOLDOWN_MS, detail));
  }

  jump(): void {
    this.reset();
  }

  stop(): void {
    this.reset();
  }

  private reset(): void {
    this.since = null;
    this.behind = null;
  }
}

/** The nearest vehicle ahead in the car's line: its bumper to the car's nose (m) and its speed (m/s). */
function leaderOf(ctx: RuleContext): { key: object; gap: number; speed: number } | null {
  let best: { key: object; gap: number; speed: number } | null = null;
  for (const o of ctx.others) {
    if (o.kind === "bicycle" || o.forward.dot(ctx.forward) < ALIGN) continue;
    const dx = o.position.x - ctx.car.x;
    const dz = o.position.z - ctx.car.z;
    const along = dx * ctx.forward.x + dz * ctx.forward.z;
    const across = Math.abs(dx * ctx.forward.z - dz * ctx.forward.x);
    if (along <= 0 || across > IN_LINE_M) continue;
    const gap = along - halfOf(o) - CAR_HALF.z;
    if (!best || gap < best.gap) best = { key: o.key, gap, speed: o.speed };
  }
  return best;
}
