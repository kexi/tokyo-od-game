import type { TrafficControl } from "../world/trafficControl";
import { BoxBlockedRule } from "./street/boxBlocked";
import { BusLaneRule } from "./street/busLane";
import { BusPriorityRule } from "./street/busPriority";
import { ClosedRoadRule } from "./street/closedRoad";
import { CrosswalkRule } from "./street/crosswalk";
import { HornRule } from "./street/horn";
import { JunctionYieldRule } from "./street/junctionYield";
import { KeepLeftRule } from "./street/keepLeft";
import { LaneChangeRule } from "./street/laneChange";
import { LaneDirectionRule } from "./street/laneDirection";
import { LaneUseRule } from "./street/laneUse";
import { NoCrossingRule } from "./street/noCrossing";
import { OnewayRule } from "./street/oneway";
import { OvertakeRule } from "./street/overtake";
import { RailCrossingRule } from "./street/railCrossing";
import { SidewalkDrivingRule } from "./street/sidewalkDriving";
import { SlowRule } from "./street/slow";
import { SpeedRule } from "./street/speed";
import { StopLineRule } from "./street/stopLine";
import { TailgatingRule } from "./street/tailgating";
import { TurnBanRule } from "./street/turnBan";
import { UturnRule } from "./street/uturn";
import type { Rule, RuleContext, RuleEvent, RuleId } from "./types";

/**
 * The street rules the player's car is judged by, in one place (道路交通法 from the road and its
 * signs). main.ts builds a RuleContext every law-check step and books what `step` returns; the rules
 * themselves never book, notify or log a violation (coverage.ts says which sign each rule enforces).
 *
 * Why a list of objects and not one function: each rule keeps its own memory between steps (how long
 * a condition has held, the street it came from). Kept apart, a rule can be tested on its own with a
 * made-up road, and a new one is added here without touching the others' state in main.ts.
 */
export class RuleEngine {
  readonly rules: readonly Rule[];

  constructor(rules: readonly Rule[]) {
    const ids = new Set<RuleId>();
    for (const r of rules) {
      if (ids.has(r.id)) throw new Error(`rule ${r.id} listed twice`);
      ids.add(r.id);
    }
    this.rules = rules;
  }

  /** One law-check step: what every rule found, in the order of the list. */
  step(ctx: RuleContext): RuleEvent[] {
    const out: RuleEvent[] = [];
    if (ctx.jumped) for (const r of this.rules) r.jump?.(ctx.now, out);
    for (const r of this.rules) r.step(ctx, out);
    return out;
  }

  /** The checks stopped (not driving): what the rules still had open, settled. */
  stop(now: number): RuleEvent[] {
    const out: RuleEvent[] = [];
    for (const r of this.rules) r.stop?.(now, out);
    return out;
  }

  rule<T extends Rule>(id: RuleId): T | undefined {
    return this.rules.find((r) => r.id === id) as T | undefined;
  }
}

/** What the rules ask the signals and stop lines. */
export type RuleControl = Pick<
  TrafficControl,
  "crossed" | "permits" | "permitsBefore" | "pedLight" | "nextStop"
>;

/**
 * The street rules of the game: first the ones main.ts judged before the engine, in its order, then
 * the ones added for the signs that stood without a check (追越し禁止, はみ出し禁止, the bus lanes,
 * 警笛鳴らせ, 車両横断禁止), the 踏切 (第33条・第50条第2項), and the ones toward other road users that no
 * sign says: people at a crosswalk (第38条), a blocked junction (第50条), 車間距離 (第26条), who goes
 * first at a junction (第36条・第37条) and the 歩道 (第17条第1項).
 */
export function streetRules(control: RuleControl): Rule[] {
  return [
    new SpeedRule(),
    new KeepLeftRule(),
    new OnewayRule(),
    new ClosedRoadRule(),
    new SlowRule(),
    new UturnRule(),
    new TurnBanRule(),
    new LaneDirectionRule(),
    new LaneUseRule(),
    new LaneChangeRule(),
    new StopLineRule(control),
    new OvertakeRule(control),
    new BusLaneRule(),
    new BusPriorityRule(),
    new HornRule(),
    new NoCrossingRule(),
    new RailCrossingRule(control),
    new CrosswalkRule(control),
    new BoxBlockedRule(),
    new TailgatingRule(),
    new JunctionYieldRule(control),
    new SidewalkDrivingRule(),
  ];
}
