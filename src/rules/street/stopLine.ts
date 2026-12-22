import type { Vector3 } from "../../gpu";
import { SignalViolationCheck, type SignalViolationKind } from "../../game/signalViolations";
import { VIOLATIONS } from "../../game/traffic";
import type { Approach, TrafficControl } from "../../world/trafficControl";
import { violation, type Rule, type RuleContext, type RuleEvent } from "../types";

/** Stood still (below this, km/h) near a line: the 一時停止 a 止まれ sign and 赤色の灯火の点滅 ask. */
const STOOD_KMH = 3;
/** How long ago (ms) and how near the line's middle (m) the stop still counts. */
const STOOD_MS = 15000;
const STOOD_M = 12;
/** Cool-downs of the two bookings (ms): 信号無視 (either kind) and 指定場所一時不停止等. */
export const RED_LIGHT_COOLDOWN_MS = 10000;
export const STOP_SIGN_COOLDOWN_MS = 10000;

/** The car heads along the line's street within this of it (the dot of the two), or the line is not its. */
const LINE_ALIGN = 0.7;

/**
 * Whether a 止まれ line crossed is the car's: a line of a side street can reach over the wide road it
 * meets, and driving on along that road over it is no 不停止 (渋谷, a 都道 25 m wide, 2026-12-22).
 */
function isForCar(ap: Approach, ctx: RuleContext): boolean {
  const align = ctx.forward.x * ap.travel.x + ctx.forward.z * ap.travel.z;
  if (align < LINE_ALIGN) return false;
  const isOnAnother = ctx.road !== null && ctx.road.seg !== ap.seg;
  return !isOnAnother || Math.abs(ctx.align) < align + 0.05;
}

/**
 * Signals and 一時停止, judged when the car crosses a stop line heading into the junction:
 * 指定場所一時不停止等 (JARTIC 63・92, 第43条) at a 止まれ line not stood at, and 信号無視 (第7条) through
 * game/signalViolations.ts. A signal showing an arrow over red holds the crossing until the car
 * leaves by an arm: only then is it known whether the arrow allowed that movement.
 */
export class StopLineRule implements Rule {
  readonly id = "stopLine";
  readonly kinds = ["signal", "signalFlashing", "stopSign"] as const;
  private lastStop: { pos: Vector3; at: number } | null = null;
  private readonly check: SignalViolationCheck;
  /** Where the signal check's bookings go during a call (it books through a callback). */
  private sink: RuleEvent[] | null = null;

  constructor(private readonly control: Pick<TrafficControl, "crossed" | "permits" | "permitsBefore">) {
    this.check = new SignalViolationCheck(control, (_now, kind: SignalViolationKind) =>
      this.sink?.push(violation(VIOLATIONS[kind], RED_LIGHT_COOLDOWN_MS)),
    );
  }

  /** Whether a crossing under an arrow is waiting for the arm the car leaves by. */
  get isHolding(): boolean {
    return this.check.isHolding;
  }

  step(ctx: RuleContext, out: RuleEvent[]): void {
    const { car, now, prev } = ctx;
    if (Math.abs(ctx.kmh) < STOOD_KMH) this.lastStop = { pos: car.clone(), at: now };
    // Up on a deck the stop lines under the viaduct are another level's (control.crossed is in
    // plan): crossing over one is no 信号無視 (P6 review W5: booked on C1 over the 汐留 streets).
    const isContinuous = prev !== null && !ctx.jumped && !ctx.onDeck;
    const hasStoppedAt = (ap: Approach) => {
      const mid = ap.a.clone().add(ap.b).multiplyScalar(0.5);
      const last = this.lastStop;
      return last !== null && now - last.at < STOOD_MS && last.pos.distanceTo(mid) < STOOD_M;
    };
    this.sink = out;
    try {
      if (!prev || !isContinuous) {
        this.check.reset(now); // jumped (warp, respawn) or up on a deck
        return;
      }
      const crossed = this.control.crossed(prev, car);
      this.check.step(crossed, prev, car, ctx.forward, now, hasStoppedAt);
      for (const ap of crossed) {
        if (ap.kind !== "stop" || !isForCar(ap, ctx)) continue;
        if (hasStoppedAt(ap)) out.push({ type: "praise", what: "fullStop" });
        else out.push(violation(VIOLATIONS.stopSign, STOP_SIGN_COOLDOWN_MS));
      }
    } finally {
      this.sink = null;
    }
  }

  stop(now: number, out: RuleEvent[]): void {
    this.sink = out;
    try {
      this.check.reset(now);
    } finally {
      this.sink = null;
    }
  }
}
