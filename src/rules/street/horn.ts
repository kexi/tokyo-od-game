import type { Vector3 } from "three";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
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
    const isHornPlace = road !== null && Math.abs(ctx.align) > 0.5 && ruleInForce(ctx, JARTIC.horn);
    if (isHornPlace) this.requiredUntil = now + AFTER_MS;
    const e = this.entry;
    if (e && (!road || road.seg !== e.seg)) {
      if (e.travelled >= MIN_M) this.judge(ctx, out);
      this.entry = null;
    }
    if (!this.entry && isHornPlace && ctx.kmh > 3)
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
    out.push(violation(VIOLATIONS.hornRequired, 15000, inJapanese("violationDetail.hornRequired")));
  }
}
