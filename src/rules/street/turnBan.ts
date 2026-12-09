import { VIOLATIONS } from "../../game/traffic";
import { isInForce } from "../../world/regulations";
import { leftOf, type Segment } from "../../world/roads";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Turn bits of a 指定方向外進行禁止 mask (JARTIC 12, regulations.ts TurnRule.mask). */
export const TURN_BIT = { left: 1, straight: 2, right: 4 } as const;

/**
 * 指定方向外進行禁止 (JARTIC 12, 第8条第1項): judged when the car leaves the approach for the next
 * street. Left / straight / right from the side of the way out (sin > 0.57, about 35°).
 */
export class TurnBanRule implements Rule {
  readonly id = "turnBan";
  readonly kinds = ["turnBan"] as const;
  private lastStreet: { seg: Segment; dir: 1 | -1 } | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, align, kmh, graph, clock } = ctx;
    if (!road || Math.abs(align) <= 0.7 || kmh <= 4) return;
    const dir: 1 | -1 = align > 0 ? 1 : -1;
    const prev = this.lastStreet;
    if (prev && prev.seg !== road.seg) {
      const node = prev.dir === 1 ? prev.seg.to : prev.seg.from;
      const isNext = road.seg.from === node || road.seg.to === node;
      const rule = isNext
        ? ctx.applied?.turnRules.find(
            (r) => r.node === node && r.approach === prev.seg && r.dir === prev.dir && isInForce(r, clock),
          )
        : undefined;
      if (rule) {
        const leaving = road.seg.from === node ? 1 : -1;
        const tIn = graph
          .sample(prev.seg, prev.dir === 1 ? prev.seg.length - 1 : 1)
          .dir.multiplyScalar(prev.dir);
        const tOut = graph
          .sample(road.seg, leaving === 1 ? 1 : road.seg.length - 1)
          .dir.multiplyScalar(leaving);
        const side = leftOf(tIn, 1).dot(tOut);
        const turn = side > 0.57 ? TURN_BIT.left : side < -0.57 ? TURN_BIT.right : TURN_BIT.straight;
        if (!(rule.mask & turn)) out.push(violation(VIOLATIONS.turnBan, 15000));
      }
    }
    this.lastStreet = { seg: road.seg, dir };
  }
}
