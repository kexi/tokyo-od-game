import { log } from "../../log";
import type { MessageKey } from "../../i18n";
import { inJapanese } from "../../i18n/reverse";
import { classifyTurn, laneAllows, laneIndex, type Turn } from "../../game/navigation";
import { TURN_JUDGED_M } from "../../game/signalOmission";
import { VIOLATIONS } from "../../game/traffic";
import type { LaneUse } from "../../world/regulations";
import type { Vector3 } from "../../gpu";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** The turn as the records write it (the words TURN_WORDS had), translated back on screen. */
const TURN_RECORD: Record<Turn, MessageKey> = {
  straight: "violationWord.straight",
  slightLeft: "violationWord.turnSlightLeft",
  left: "violationWord.turnLeft",
  slightRight: "violationWord.turnSlightRight",
  right: "violationWord.turnRight",
  uturn: "violationWord.turnUturn",
};
/** A lane's painted arrows as the records write them. */
const LANE_RECORD: Partial<Record<string, MessageKey>> = {
  left: "violationWord.left",
  slight_left: "violationWord.slightLeft",
  through: "violationWord.straight",
  slight_right: "violationWord.slightRight",
  right: "violationWord.right",
  reverse: "violationWord.reverse",
};

/** A lane's arrow in the records' words (the data's own word for one we don't know). */
function laneWords(d: string): string {
  const key = LANE_RECORD[d];
  return key ? inJapanese(key) : d;
}

/** How close to the junction (m) the lane held still counts as the lane the car turned from. */
const APPROACH_M = 40;

/**
 * 指定通行区分 (第35条第1項, 進行方向別通行区分): the lane held over the last 40 m of a designated
 * approach, against the way the car leaves, judged 25 m past the junction (clear of its box).
 */
export class LaneDirectionRule implements Rule {
  readonly id = "laneDirection";
  readonly kinds = ["laneDirection"] as const;
  private atJunction: { use: LaneUse; lane: number; tIn: Vector3; node: Vector3 } | null = null;

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { road, align, kmh, graph, car } = ctx;
    if (road && Math.abs(align) > 0.7 && kmh > 4) {
      const dir: 1 | -1 = align > 0 ? 1 : -1;
      const use = ctx.applied?.laneUse.find((u) => u.seg === road.seg && u.dir === dir);
      const toNode = dir === 1 ? road.seg.length - road.s : road.s;
      if (use && toNode < APPROACH_M) {
        const lane = laneIndex(graph, use.seg, use.dir, use.lanes.length, car);
        const node = graph.sample(use.seg, dir === 1 ? use.seg.length : 0).pos;
        this.atJunction = { use, lane, tIn: road.dir.clone().multiplyScalar(dir), node };
      }
    }
    const j = this.atJunction;
    if (!j || !road || j.use.seg === road.seg) return;
    if (Math.hypot(car.x - j.node.x, car.z - j.node.z) <= TURN_JUDGED_M) return;
    this.atJunction = null;
    // By the street it left on, as the 合図 is judged: a curve past the junction is no turn there. The
    // heading only where that street is not known.
    const made = ctx.movementFrom?.(j.use.seg, j.use.dir) ?? null;
    const turn = made ?? classifyTurn(j.tIn, ctx.forward.clone().setY(0).normalize());
    if (laneAllows(j.use.lanes[j.lane], turn)) return;
    log("lane_turn_disallowed", {
      lanes: j.use.lanes.map((l) => l.join("+")),
      lane: j.lane,
      turn,
      source: j.use.source,
    });
    // In Japanese, as recorded: 「直進・左折の車線（左から 1 番目）から右方向」.
    const allowed = j.use.lanes[j.lane].map(laneWords).join("・");
    const detail = inJapanese("violationDetail.laneDirection", {
      allowed,
      n: j.lane + 1,
      turn: inJapanese(TURN_RECORD[turn]),
    });
    out.push(violation(VIOLATIONS.laneDirection, 15000, detail));
  }

  jump(): void {
    this.atJunction = null;
  }
}
