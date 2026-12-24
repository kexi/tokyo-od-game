import type { Vector3 } from "../gpu";
import type { Route, Turn } from "../game/navigation";
import type { Violation, ViolationKind } from "../game/traffic";
import type { CrosswalkWalker } from "../world/crosswalkYield";
import type { AppliedRegulations } from "../world/regulations";
import type { RoadGraph, RoadHit, Segment } from "../world/roads";
import type { GameClock } from "../world/ruleTime";

/**
 * What one law-check step (main.ts, every 200 ms while the player drives) knows about the car and
 * the road under it. Built once a step by main.ts and handed to every rule, so no rule searches the
 * road graph or reads the clock on its own: they all judge the same road at the same moment.
 */
export type RuleContext = {
  /** Game time (ms, frameClock.ts gameStep): the timers and cool-downs run on it. */
  now: number;
  /** Game clock for the 規制時間 (時間帯・曜日) of the rules in force. */
  clock: GameClock;
  /** The car's speed (km/h, as the speedometer shows it). */
  kmh: number;
  car: Vector3;
  /** The car's nose, level (y 0), unit length. */
  forward: Vector3;
  /** Where the car was at the last step (null after a stop of the checks or a jump). */
  prev: Vector3 | null;
  /** The car moved LAW_JUMP_M or more since the last step (warp, respawn, re-placing): spans restart. */
  jumped: boolean;
  /** Up on an expressway deck: the stop lines under the viaduct are another level's. */
  onDeck: boolean;
  graph: RoadGraph;
  /** The regulations applied to the graph (turn rules, lane use), null until the first build. */
  applied: AppliedRegulations | null;
  /** The road the car is on (within its width + 1.5 m), on its own level. */
  road: RoadHit | null;
  /** cos of the angle between the car's nose and the segment's direction (0 off the road). */
  align: number;
  /** The speed limit there (km/h; null off the road) and where it comes from. */
  limit: number | null;
  limitKind: "sign" | "zone" | "statutory" | null;
  /** The car is going round a turn at a junction (signalOmission.ts isInTurn): no lane is counted. */
  isTurning: boolean;
  /**
   * The way the car went at the junction `seg` (driven `dir`) ends at, by the street it left on
   * (junctionTurn.ts JunctionTurns.movementFrom); null where the streets do not tell.
   */
  movementFrom?: (seg: Segment, dir: 1 | -1) => Turn | null;
  /** The navigation's route and how far along it the car is (m), for 右折の準備 (第20条第3項). */
  route: Route | null;
  routeAt: number;
  /** The other vehicles the traffic drives (adopted buses and bicycles included). */
  others: readonly RuleVehicle[];
  /** The people on foot on, or about to step onto, a crossing near the car (第38条). */
  walkers: readonly CrosswalkWalker[];
  /** The car's middle is on a 歩道 (PLATEAU's or the planned one) and on no street's carriageway. */
  onPavement: boolean;
  /** When the horn last sounded (game ms; −Infinity: not yet). */
  hornAt: number;
};

/** Another vehicle as the rules see it. */
export type RuleVehicle = {
  /** Stable while the vehicle lives (its Object3D): what a rule remembers it by. */
  key: object;
  position: Vector3;
  /** Its nose, level, unit length. */
  forward: Vector3;
  /** m/s. */
  speed: number;
  /** vehicleModels.ts kind (null: an ordinary car): "bus", "bicycle", … */
  kind: string | null;
  /** Half its length (m); an ordinary car's where absent. */
  half?: number;
};

/** Half an ordinary car's length (m), for a vehicle whose own is not given. */
const OTHER_HALF_M = 2.25;
export const halfOf = (o: RuleVehicle): number => o.half ?? OTHER_HALF_M;

/** What a rule found at a step. */
export type RuleEvent =
  | {
      type: "violation";
      violation: Violation;
      /** law.commit's per-kind cool-down (ms). */
      cooldownMs: number;
      /** In Japanese, as recorded (violationDetail() translates it for the screen). */
      detail?: string;
    }
  | { type: "praise"; what: "fullStop" };

/**
 * One 道路交通法 rule judged from the road and its signs. A rule keeps its own memory between steps
 * (how long a condition has held, the street it came from) and says what it found as events; it never
 * books anything itself, so a test can drive it with made-up roads and read what it would book.
 */
export interface Rule {
  /** Stable name, used by the coverage table (coverage.ts) and the tests. */
  readonly id: RuleId;
  /** The violations it may book (src/world/coverage.ts names them per JARTIC code). */
  readonly kinds: readonly ViolationKind[];
  step(ctx: RuleContext, out: RuleEvent[]): void;
  /** The car jumped (ctx.jumped): memory that spans steps would mislead at the new place. */
  jump?(now: number, out: RuleEvent[]): void;
  /** The checks stopped (the player left the car, the game froze, the licence was suspended). */
  stop?(now: number, out: RuleEvent[]): void;
}

export const RULE_IDS = [
  "speed",
  "keepLeft",
  "oneway",
  "closedRoad",
  "slow",
  "uturn",
  "turnBan",
  "laneDirection",
  "laneUse",
  "laneChange",
  "stopLine",
  "overtake",
  "busLane",
  "busPriority",
  "horn",
  "noCrossing",
  "railCrossing",
  "crosswalk",
  "boxBlocked",
  "tailgating",
  "junctionYield",
  "sidewalkDriving",
] as const;
export type RuleId = (typeof RULE_IDS)[number];

/** A violation event with a cool-down. */
export function violation(v: Violation, cooldownMs: number, detail?: string): RuleEvent {
  return detail === undefined
    ? { type: "violation", violation: v, cooldownMs }
    : { type: "violation", violation: v, cooldownMs, detail };
}
