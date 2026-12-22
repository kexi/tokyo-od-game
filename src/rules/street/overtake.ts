import { Vector3 } from "../../gpu";
import { VIOLATIONS } from "../../game/traffic";
import { inJapanese } from "../../i18n/reverse";
import { CAR_HALF } from "../../physics/carBody";
import { crosswalkAhead, CROSSWALK_HALF_M, isCrossingAllowed } from "../../world/crosswalkYield";
import { usesGroundSurface } from "../../world/roadClass";
import { crossingArms } from "../../world/roadMarkings";
import { leftOf } from "../../world/roads";
import type { TrafficControl } from "../../world/trafficControl";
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

/** 第30条第3号・第38条第3項: this far (m) before a junction or a crosswalk, and in it. */
export const NO_PASS_BEFORE_M = 30;
/** Passing beside another vehicle, not one it follows: further across than this (m, centre to centre). */
const PASS_BESIDE_MIN_M = 1.2;
/** A road this wide (m) has a centre line; one without it crossing it leaves it 優先道路 (autoDriver.ts). */
const CENTRE_LINE_M = 5.5;

/**
 * 追越し違反 (JARTIC 53 追越し禁止, 第30条) and 通行区分違反 at a yellow centre line (JARTIC 17
 * はみ出し禁止, 第17条第4項 since 第17条第5項第4号 does not let the car out there): an overtaking of a
 * moving vehicle other than a 軽車両 (第30条 「他の車両（軽車両を除く。）」), judged the step the car
 * draws level with it.
 * - 追越し禁止 in force on the street: any such overtaking.
 * - はみ出し禁止 (a two-way street's yellow centre line): only if part of the car's body was right of
 *   the centre line (its centre less than its half width left of it) during the manoeuvre. Going
 *   round a standing car is 第17条第5項第2号 and is not looked at.
 * - 法定の追越し禁止場所 (第30条), where no sign stands: a crosswalk people may cross and the 30 m
 *   before it (第3号) on any street; a junction and the 30 m before it (第3号, not along the wider road:
 *   its 括弧書's 優先道路) and a tunnel (第2号, 「車両通行帯の設けられた道路以外」) on a street with one
 *   lane a side. Why the junction only there: with more lanes, getting into the lane for the next turn
 *   and going by the queue in the other is not 「追い越すため」, and the game cannot see which it was.
 * - 横断歩行者等妨害等 (第38条第3項): in the 30 m before such a crosswalk, passing a moving vehicle
 *   without having pulled out from behind it (追抜き; a pull-out there is the 第30条第3号 above).
 * Why bicycles are left out of the yellow line's check too: the autopilot and the traffic pass kerb
 * riders inside the lane (kerbPass.ts); a pass over the line past a rider would need 第17条第5項 read
 * for 軽車両, which no source here settles.
 */
export class OvertakeRule implements Rule {
  readonly id = "overtake";
  readonly kinds = ["overtake", "centreLine", "pedestrianCrossing"] as const;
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

  constructor(private readonly control: Pick<TrafficControl, "pedLight">) {}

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
      } else if (isDrawnLevel && Math.abs(side) > PASS_BESIDE_MIN_M && this.isBeforeCrosswalk(ctx)) {
        out.push(
          violation(
            VIOLATIONS.pedestrianCrossing,
            OVERTAKE_COOLDOWN_MS,
            inJapanese("violationDetail.crosswalkPass"),
          ),
        );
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
    const place = this.statutoryPlace(ctx);
    if (place) {
      out.push(violation(VIOLATIONS.overtake, OVERTAKE_COOLDOWN_MS, inJapanese(place)));
      return;
    }
    const isYellowLine = road.seg.noOvertake && road.seg.oneway === 0;
    const leastLeft = Math.min(...this.offsets.filter((o) => o.at >= since).map((o) => o.left));
    if (isYellowLine && leastLeft < CAR_HALF.x) this.pending ??= { since, at: ctx.now };
  }

  /** Where 第30条第2号・第3号 forbids overtaking without a sign, as the record says it (null: nowhere). */
  private statutoryPlace(ctx: RuleContext) {
    const { road } = ctx;
    if (!road || ctx.onDeck) return null;
    if (this.isBeforeCrosswalk(ctx)) return "violationDetail.overtakeCrosswalk";
    if (road.seg.lanes >= 2 || !usesGroundSurface(road.seg.line)) return null;
    if (road.seg.line.tunnel) return "violationDetail.overtakeTunnel";
    return isBeforeJunction(ctx) ? "violationDetail.overtakeJunction" : null;
  }

  /** In the 30 m before a crosswalk people may cross now, or on it (第38条第2項の括弧書, 第3項の「次項において同じ」). */
  private isBeforeCrosswalk(ctx: RuleContext): boolean {
    if (ctx.onDeck) return false;
    return (ctx.applied?.crossings ?? []).some((c) => {
      const reach = NO_PASS_BEFORE_M + CROSSWALK_HALF_M;
      if (Math.hypot(c.pos.x - ctx.car.x, c.pos.z - ctx.car.z) > reach + 1) return false;
      const at = crosswalkAhead(ctx.graph, c, ctx.car, ctx.forward);
      const isIn = at !== null && at.toMiddle <= reach && at.toMiddle >= -CROSSWALK_HALF_M;
      return isIn && isCrossingAllowed(this.control.pedLight(c.seg, c.pos));
    });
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

/** In the 30 m before a junction on the car's way, other than one its road goes through as the wider. */
function isBeforeJunction(ctx: RuleContext): boolean {
  const { road, align, graph } = ctx;
  if (!road) return false;
  const dir = align > 0 ? 1 : -1;
  const toNode = dir === 1 ? road.seg.length - road.s : road.s;
  if (toNode > NO_PASS_BEFORE_M) return false;
  const node = dir === 1 ? road.seg.to : road.seg.from;
  const others = new Set(graph.nodes.get(node) ?? []);
  others.delete(road.seg.id);
  const arms = crossingArms(graph, node, road.seg);
  if (others.size < 2 || arms.length === 0) return false;
  // The narrowest arms cross a road with a centre line: that road goes on through as 優先道路.
  const crossing = arms.map((s) => s.line.width).toSorted((a, b) => a - b);
  const isPriority = road.seg.line.width >= CENTRE_LINE_M && crossing[0] < CENTRE_LINE_M;
  return !isPriority;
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
