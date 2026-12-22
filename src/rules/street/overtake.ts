import { Vector3 } from "../../gpu";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { CAR_HALF } from "../../physics/carBody";
import { leftOf } from "../../world/roads";
import { JARTIC, ruleInForce } from "../sections";
import { KEEP_LEFT } from "./keepLeft";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/**
 * When a pass is an 追越し (第2条第1項第21号: 追いついた車両の「進路を変えて」側方を通過し、前方に出る):
 * the car was right behind the other in its line (ahead of it by less than BEHIND_M, sideways less
 * than IN_LINE_M) within WINDOW_MS, and then its centre went past the other's centre beside it
 * (sideways less than BESIDE_M). Game thresholds, not the law's.
 */
export const OVERTAKE = {
  BEHIND_M: 30,
  IN_LINE_M: 1.2,
  BESIDE_M: 6,
  WINDOW_MS: 15000,
  /** A vehicle slower than this (m/s, about 5 km/h) is standing: going round it is no 追越し. */
  MOVING_MPS: 1.4,
} as const;

/** The other vehicle goes the car's way: forward · its forward above this. */
export const OVERTAKE_ALIGN = 0.7;

/** One 追越し違反 or one はみ出し is booked at most once in this long (game ms). */
export const OVERTAKE_COOLDOWN_MS = 15000;

/** A pass over the yellow line is settled at most this long (ms) after keepLeft.ts would have booked it. */
export const SETTLE_AFTER_MS = 500;

/**
 * 追越し違反 (JARTIC 53 追越し禁止, 第30条) and 通行区分違反 at a yellow centre line (JARTIC 17
 * はみ出し禁止, 第17条第4項 since 第17条第5項第4号 does not let the car out there): an overtaking of a
 * moving vehicle other than a 軽車両 (第30条 「他の車両（軽車両を除く。）」), judged the step the car
 * draws level with it.
 * - 追越し禁止 in force on the street: any such overtaking.
 * - はみ出し禁止 (a two-way street's yellow centre line): only if part of the car's body was right of
 *   the centre line (its centre less than its half width left of it) during the manoeuvre. Going
 *   round a standing car is 第17条第5項第2号 and is not looked at.
 * Why bicycles are left out of the yellow line's check too: the autopilot and the traffic pass kerb
 * riders inside the lane (kerbPass.ts); a pass over the line past a rider would need 第17条第5項 read
 * for 軽車両, which no source here settles.
 */
export class OvertakeRule implements Rule {
  readonly id = "overtake";
  readonly kinds = ["overtake", "centreLine"] as const;
  private readonly seen = new WeakMap<object, { behindAt: number; along: number }>();
  /** The car's centre left of the centre line (m) at each step of the last WINDOW_MS. */
  private offsets: Array<{ at: number; left: number }> = [];
  /**
   * A pass over a yellow line waiting until the car is back on its own half (or HELD_MS + 0.5 s on):
   * only then is it known whether keepLeft.ts booked it as 右側通行 (the same 第17条第4項).
   */
  private pending: { since: number; at: number } | null = null;
  private readonly rel = new Vector3();
  private readonly left = new Vector3();

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, align, car, forward, now } = ctx;
    if (road && road.seg.oneway === 0 && Math.abs(align) > OVERTAKE_ALIGN)
      this.offsets.push({ at: now, left: road.lateral * Math.sign(align) });
    this.offsets = this.offsets.filter((o) => now - o.at <= OVERTAKE.WINDOW_MS);
    this.settle(now, out);
    leftOf(forward, 1, this.left);
    for (const o of ctx.others) {
      const isLight = o.kind === "bicycle";
      const isSameWay = o.forward.dot(forward) > OVERTAKE_ALIGN;
      const isMoving = o.speed > OVERTAKE.MOVING_MPS;
      if (isLight || !isSameWay || !isMoving) {
        this.seen.delete(o.key);
        continue;
      }
      const rel = this.rel.copy(o.position).sub(car).setY(0);
      const along = rel.dot(forward);
      const side = rel.dot(this.left);
      const rec = this.seen.get(o.key) ?? { behindAt: -Infinity, along };
      const isBehindIt = along > 0 && along < OVERTAKE.BEHIND_M && Math.abs(side) < OVERTAKE.IN_LINE_M;
      if (isBehindIt) rec.behindAt = now;
      const isDrawnLevel = rec.along > 0 && along <= 0 && Math.abs(side) < OVERTAKE.BESIDE_M;
      const hasPulledOut = now - rec.behindAt < OVERTAKE.WINDOW_MS;
      if (isDrawnLevel && hasPulledOut) {
        this.judge(ctx, rec.behindAt, out);
        rec.behindAt = -Infinity;
      }
      rec.along = along;
      this.seen.set(o.key, rec);
    }
  }

  jump(): void {
    this.offsets = [];
    this.pending = null;
  }

  private judge(ctx: RuleContext, since: number, out: RuleEvent[]): void {
    const { road } = ctx;
    if (!road) return;
    if (ruleInForce(ctx, JARTIC.noOvertake)) {
      out.push(violation(VIOLATIONS.overtake, OVERTAKE_COOLDOWN_MS, inJapanese("violationDetail.overtake")));
      return;
    }
    const isYellowLine = road.seg.noOvertake && road.seg.oneway === 0;
    const leastLeft = Math.min(...this.offsets.filter((o) => o.at >= since).map((o) => o.left));
    if (isYellowLine && leastLeft < CAR_HALF.x) this.pending ??= { since, at: ctx.now };
  }

  private settle(now: number, out: RuleEvent[]): void {
    const p = this.pending;
    if (!p) return;
    const latest = this.offsets.at(-1);
    const isBack = latest !== undefined && latest.at === now && latest.left >= CAR_HALF.x;
    const isLong = now - p.at > KEEP_LEFT.HELD_MS + SETTLE_AFTER_MS;
    if (!isBack && !isLong) return;
    this.pending = null;
    const during = this.offsets.filter((o) => o.at >= p.since);
    // Well over for longer than keepLeft.ts waits: that rule has booked the same 第17条第4項 already.
    const isKeepLeftsCase = longestRun(during, (o) => o.left < KEEP_LEFT.OVER_M) > KEEP_LEFT.HELD_MS;
    if (!isKeepLeftsCase)
      out.push(
        violation(VIOLATIONS.centreLine, OVERTAKE_COOLDOWN_MS, inJapanese("violationDetail.centreLine")),
      );
  }
}

/** How long (ms) the samples in a row met `test`, at the longest. */
function longestRun(
  samples: ReadonlyArray<{ at: number }>,
  test: (s: { at: number; left: number }) => boolean,
): number {
  let best = 0;
  let start: number | null = null;
  for (const s of samples as ReadonlyArray<{ at: number; left: number }>) {
    if (!test(s)) {
      start = null;
      continue;
    }
    start ??= s.at;
    best = Math.max(best, s.at - start);
  }
  return best;
}
