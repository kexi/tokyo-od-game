import type { Vector3 } from "../../gpu";
import { VIOLATIONS } from "../../game/traffic";
import { isRoomBeyondBlocked } from "../../world/levelCrossingPlace";
import { railCrossingState, type Approach, type TrafficControl } from "../../world/trafficControl";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Stood still (below this, km/h) before the 踏切: the stop 第33条第1項 asks. */
const STOOD_KMH = 3;
/** How long ago (ms) and how near the stop line's middle (m) the stop still counts: 「直前」. */
const STOOD_MS = 15000;
const STOOD_M = 10;
/** The car's length for the room beyond (m): an ordinary car's 4.5 m (第50条第2項). */
const CAR_LENGTH_M = 4.5;

/**
 * 踏切 (level crossings), judged when the car crosses a crossing's stop line heading over it
 * (levelCrossingPlace.ts P4, a `rail` approach of trafficControl.ts):
 * - 第33条第2項 遮断踏切立入り: the alarm sounding or the arms closing or down (the crossing's cycle,
 *   levelCrossingCycle.ts). Not while the arms rise after the alarm has stopped: 第2項 names the
 *   closing, the closed and the alarm, and the game does not stretch it to the opening.
 * - 第33条第1項 踏切不停止等: not stood still within STOOD_M before the line in the last STOOD_MS
 *   (「踏切の直前で停止し」). Where a signal runs the crossing there is no stop line to judge
 *   (ただし書): trafficControl.ts gives it no approach.
 * - 第50条第2項 交差点等進入禁止違反: a vehicle standing in the room beyond, so that the car would
 *   stop on the crossing.
 * The safety check of 第1項 (「安全であることを確認した後」) is not judged: the game cannot see where the
 * driver looked.
 */
export class RailCrossingRule implements Rule {
  readonly id = "railCrossing";
  readonly kinds = ["railStop", "railBarred", "railNoRoom"] as const;
  private lastStop: { pos: Vector3; at: number } | null = null;

  constructor(private readonly control: Pick<TrafficControl, "crossed">) {}

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { car, now, prev } = ctx;
    if (Math.abs(ctx.kmh) < STOOD_KMH) this.lastStop = { pos: car.clone(), at: now };
    const isContinuous = prev !== null && !ctx.jumped && !ctx.onDeck;
    if (!prev || !isContinuous) return;
    for (const ap of this.control.crossed(prev, car)) {
      if (ap.kind !== "rail" || ap.rail === null) continue;
      const { phase } = railCrossingState(ap.rail, now / 1000);
      const isBarred = phase === "alarm" || phase === "closing" || phase === "closed";
      if (isBarred) {
        out.push(violation(VIOLATIONS.railBarred, 10000));
        continue;
      }
      if (this.hasStoppedAt(ap, now)) out.push({ type: "praise", what: "fullStop" });
      else out.push(violation(VIOLATIONS.railStop, 10000));
      const others = ctx.others.map((o) => ({ position: o.position, speed: o.speed }));
      if (isRoomBeyondBlocked(ap.rail, ap.travel, CAR_LENGTH_M, others))
        out.push(violation(VIOLATIONS.railNoRoom, 10000));
    }
  }

  private hasStoppedAt(ap: Approach, now: number): boolean {
    const last = this.lastStop;
    if (last === null || now - last.at >= STOOD_MS) return false;
    const mid = ap.a.clone().add(ap.b).multiplyScalar(0.5);
    const back = (mid.x - last.pos.x) * ap.travel.x + (mid.z - last.pos.z) * ap.travel.z;
    return last.pos.distanceTo(mid) < STOOD_M && back > -1;
  }
}
