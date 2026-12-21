import { hasHeldOver, heldSince } from "../../game/lawTimers";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { CLOSURE_WORDS } from "../../world/closures";
import { inForce as isInForceTime, timeNote } from "../../world/ruleTime";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** On a closed street only above this speed (km/h). */
export const CLOSED_ROAD_MIN_KMH = 5;

/** Booked once on it for longer than this (game ms, lawTimers.ts hasHeldOver). */
export const CLOSED_ROAD_HELD_MS = 1500;

/** One 通行禁止違反 is booked at most once in this long (game ms). */
export const CLOSED_ROAD_COOLDOWN_MS = 20000;

/**
 * 通行禁止 (JARTIC 1 歩行者用道路, 4 通行止め, 5 車両通行止め) in force: entering the street at all is
 * 通行禁止違反 (第8条第1項), booked once the car has been on it above 5 km/h for 1.5 s.
 */
export class ClosedRoadRule implements Rule {
  readonly id = "closedRoad";
  readonly kinds = ["closedRoad"] as const;
  private closedSince: number | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, kmh, now, clock } = ctx;
    const isOnClosed = road?.seg.closed === true && kmh > CLOSED_ROAD_MIN_KMH;
    this.closedSince = heldSince(isOnClosed, this.closedSince, now);
    if (!hasHeldOver(this.closedSince, now, CLOSED_ROAD_HELD_MS) || !road) return;
    const active = road.seg.closures.find((c) => isInForceTime(c.time, clock));
    const what = active ? CLOSURE_WORDS[active.kind] : null;
    const note = active ? timeNote(active.time) : null;
    const detail =
      what === null
        ? inJapanese("violationDetail.closedRoadAny")
        : note
          ? inJapanese("violationDetail.closedRoadTimed", { what, note })
          : inJapanese("violationDetail.closedRoad", { what });
    out.push(violation(VIOLATIONS.closedRoad, CLOSED_ROAD_COOLDOWN_MS, detail));
  }
}
