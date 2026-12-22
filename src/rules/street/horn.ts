import type { Vector3 } from "../../gpu";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { isInForce } from "../../world/regulations";
import type { Segment } from "../../world/roads";
import { JARTIC, ruleInForce } from "../sections";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** How far into a 警笛鳴らせ segment (m) the horn must have sounded; shorter visits are not judged. */
const JUDGE_M = 30;
const MIN_M = 10;
/** A sound this long (ms) before entering still counts (the sign stands at the start). */
const BEFORE_MS = 3000;
/** For this long (ms) after leaving one the horn is still the law's (第54条第2項 ただし書). */
const AFTER_MS = 3000;
/**
 * Within this far (m) of a junction where a 警笛鳴らせ segment starts, the horn is the law's already:
 * a sound BEFORE_MS before entering counts for the duty, so it must not be a 警音器使用制限違反 there.
 * About 3 s at 40 km/h. (Found in the game: honked 8 m short of the segment, where the road the
 * car was on was the cross street, it was booked as 警音器使用制限違反.)
 */
const APPROACH_M = 30;
/** The car is on a 警笛鳴らせ segment only with |align| above this (running along it) ... */
export const HORN_ALIGN = 0.5;
/** It enters one (the horn is judged from then) only faster than this (km/h). */
export const HORN_MIN_KMH = 3;
/** One 警音器吹鳴義務違反 is booked at most once in this long (game ms). */
export const HORN_REQUIRED_COOLDOWN_MS = 15000;

/**
 * 警音器吹鳴義務違反 (JARTIC 77 警笛鳴らせ, 第54条第1項): each segment under the sign entered without the
 * horn sounding from just before the entry to JUDGE_M in (segments end at junctions: the 左右の見と
 * おしのきかない交差点 of 第54条第1項第1号). While the horn is required it is no 警音器使用制限違反
 * (第54条第2項 「法令の規定により警音器を鳴らさなければならない場合」): main.ts asks `isRequired`.
 */
export class HornRule implements Rule {
  readonly id = "horn";
  readonly kinds = ["hornRequired"] as const;
  private entry: { seg: Segment; at: number; travelled: number; last: Vector3; judged: boolean } | null =
    null;
  private requiredUntil = -Infinity;

  /** The horn is the law's here and now (a 警笛鳴らせ segment, or just left one). */
  isRequired(now: number): boolean {
    return now <= this.requiredUntil;
  }

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, now, car } = ctx;
    const isHornPlace = road !== null && Math.abs(ctx.align) > HORN_ALIGN && ruleInForce(ctx, JARTIC.horn);
    if (isHornPlace || isNearHornPlace(ctx)) this.requiredUntil = now + AFTER_MS;
    const e = this.entry;
    if (e && (!road || road.seg !== e.seg)) {
      if (e.travelled >= MIN_M) this.judge(ctx, out);
      this.entry = null;
    }
    if (!this.entry && isHornPlace && ctx.kmh > HORN_MIN_KMH)
      this.entry = { seg: road.seg, at: now, travelled: 0, last: car.clone(), judged: false };
    const cur = this.entry;
    if (!cur) return;
    cur.travelled += Math.hypot(car.x - cur.last.x, car.z - cur.last.z);
    cur.last.copy(car);
    if (cur.travelled >= JUDGE_M) this.judge(ctx, out);
  }

  jump(): void {
    this.entry = null;
  }

  private judge(ctx: RuleContext, out: RuleEvent[]): void {
    const e = this.entry;
    if (!e || e.judged) return;
    e.judged = true;
    if (ctx.hornAt >= e.at - BEFORE_MS) return;
    out.push(
      violation(
        VIOLATIONS.hornRequired,
        HORN_REQUIRED_COOLDOWN_MS,
        inJapanese("violationDetail.hornRequired"),
      ),
    );
  }
}

/** A junction within APPROACH_M of the car (an end of the segment it is on) starts a 警笛鳴らせ segment. */
function isNearHornPlace(ctx: RuleContext): boolean {
  const { road, graph, car, clock } = ctx;
  if (!road) return false;
  const ends: Array<[number, Vector3]> = [
    [road.seg.from, road.seg.pts[0]],
    [road.seg.to, road.seg.pts[road.seg.pts.length - 1]],
  ];
  return ends.some(([node, at]) => {
    if (Math.hypot(car.x - at.x, car.z - at.z) > APPROACH_M) return false;
    return (graph.nodes.get(node) ?? []).some((id) => {
      const seg = graph.segments[id];
      return seg !== road.seg && seg.rules.some((r) => r.code === JARTIC.horn && isInForce(r, clock));
    });
  });
}
