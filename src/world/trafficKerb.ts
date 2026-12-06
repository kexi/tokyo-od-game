import type { Assumption } from "../expressway/assumptions";
import {
  AUTOPILOT_OVERTAKE_MARGIN,
  LATCH_PAST_M,
  SHIFT_RATE,
  SLOW_LEAST_GAP,
  YIELD_PASS,
  type Held,
  type KerbPass,
  heldOf,
  slowPassKmh,
} from "../game/kerbPass";

/**
 * A traffic car behind a rider at the left edge (PR T1, design §3.3): the frame-to-frame part of
 * passing it, around kerbPass.ts's decision. The rules are the self-driving car's
 * (AutoDriver.kerbRiders, knowledge/autopilot-recovery.md「左端の自転車の横を抜く」) so the two drive
 * alike: a decision held from the nose at the rider's tail until the rear is LATCH_PAST_M past its
 * front, never back left while alongside, a too-late follow keeping its shift and dropping back, an
 * overshot standing rider let be. Pure: TrafficAI (traffic-ai.ts) measures the riders and applies
 * the shift and the cap; kept out of traffic-ai.ts so the PRs that touch the traffic's spawn and
 * pilots (the buses) and this one meet in as few lines as possible.
 */

/** A decision that can be held while beside a rider (a follow never comes alongside). */
export type RiderDecision = Exclude<KerbPass, { action: "follow" }>;

/** What a traffic car keeps from frame to frame about the riders at the left edge. */
export type KerbMemory = {
  /** How far right of its lane it drives now (m, ≥ 0), moved at SHIFT_RATE. */
  shift: number;
  /** The rider it is beside, with the decision taken when its nose came to the rider's tail. */
  latch: { rider: object; decision: RiderDecision } | null;
  /** The rider the last look passed or let be, and how (kerbPass's `held`). */
  last: { rider: object; decision: RiderDecision; isLetBy: boolean } | null;
  /** The rider a too-late follow drops back from, shift kept, until the car is behind it again. */
  dropping: object | null;
};

export const freshKerbMemory = (): KerbMemory => ({ shift: 0, latch: null, last: null, dropping: null });

/** A rider at the left edge going the car's way, as the car sees it this frame. */
export type RiderSight = {
  rider: object;
  /** Its centre ahead of the car's centre along the car's lane (m; negative: behind). */
  ahead: number;
  /** Half its length (m). */
  half: number;
  /** Its speed (m/s). */
  speed: number;
  /**
   * Gap between the bodies (m) were the car on its lane's line without its shift, less
   * TRAFFIC_GAP_MARGIN: what kerbPass weighs (`weigh` is given it).
   */
  gapNow: number;
  /** Gap between the bodies (m) as the car's body is now, measured (no margin taken off). */
  gapBody: number;
  /** kerbPass on it with this hysteresis, the caller's rules added (crosswalk, the overtake margin). */
  weigh: (held: Held) => KerbPass;
};

/** The car behind: half its length (m) and its speed (m/s). */
export type KerbCar = { half: number; speed: number };

/** What one frame of stepKerb found. */
export type KerbStep = {
  /** Riders that are no car in front this frame: let be, passed with the car out, held alongside, overshot. */
  letBy: Set<object>;
  /** The speed riders allow (m/s; Infinity: none): a pass's cap, reached before the nose is at the tail. */
  cap: number;
  /** The rider the car stays behind (a follow, or a pass it has not moved out for), or null. */
  followed: { rider: object; reason: KerbFollowReason } | null;
  /**
   * The rider a too-late follow drops back from, with its centre's place ahead (m): the car in front
   * even with its centre behind the car's (the look only takes in what is ahead of the centre).
   */
  dropBack: { rider: object; ahead: number; half: number } | null;
  /**
   * The decision on the rider weighed or held this frame (for the log), the gap it expects (m) and
   * whether it is held beside the rider.
   */
  noted: { rider: object; decision: KerbPass; gap: number; beside: boolean } | null;
};

/** Why the car stays behind a rider: kerbPass's follow, or "moving" while it moves out for a pass. */
export type KerbFollowReason = Extract<KerbPass, { action: "follow" }>["reason"] | "moving";

/** How far ahead (m, centre to centre) the nearest rider is weighed: AutoDriver's RIDER_LOOK_M. */
export const RIDER_LOOK_M = 40;
/** ... or as far as the car goes in this many seconds, when farther (AutoDriver's RIDER_LOOK_S). */
export const RIDER_LOOK_S = 5;
/** A pass's cap is reached this far (m) before the nose comes to the rider's tail. */
const RIDER_CAP_BEFORE = 3;
/** How hard (m/s²) the car comes down to a pass's cap before its nose reaches the rider's tail. */
const RIDER_SLOWING = 1.5;
/** How near (m) the shift and the body's gap must be to what the pass needs before the car closes in. */
export const OUT_TOLERANCE = 0.1;
/** How hard (m/s²) the car could still brake to stay behind a rider it was passing; harder, it is committed. */
const RIDER_COMMIT_DECEL = 3;
/** Below this speed (m/s) a rider is standing (overshooting one ends a drop-back). */
export const RIDER_STANDING = 0.5;
/** A standing rider this close (m, its front to the crosswalk) is 横断歩道の直前 (AutoDriver's CROSSWALK_JUST_BEFORE). */
export const CROSSWALK_JUST_BEFORE = 5;

/** What the car leaves to the centre line (two-way) and to the far edge of the carriageway (m). */
export const KERB_ROOM_KEEP: Assumption<{ centreM: number; edgeM: number }> = {
  value: { centreM: 0.1, edgeM: 0.3 },
  verified: false,
  reason:
    "仮定（設計 §3.3・§4）。自分の側の中で右へ寄るのは中央線の 0.1 m 手前まで、中央を越えるとき・一方通行では車道の右の端の 0.3 m 手前まで。条文の値ではない",
};

/**
 * The look for oncoming traffic before crossing the centre (第17条第5項第4号「反対の方向からの交通を
 * 妨げるおそれがない場合に限る」): the pass takes T = (to the rider + both lengths + clearM) ÷ the
 * closing speed, in which the car goes D; each oncoming road user within rightM right of the car's
 * line and rangeM ahead must be farther than D + its speed × T + marginM, and D + marginM must be in
 * sight (rangeM).
 */
export const ONCOMING_LOOK: Assumption<{ rangeM: number; rightM: number; marginM: number; clearM: number }> =
  {
    value: { rangeM: 220, rightM: 5, marginM: 20, clearM: 6 },
    verified: false,
    reason:
      "仮定（設計 §3.3・§4）。条文は「妨げるおそれがない」とだけ書く。距離ではなく時間で見る（自動運転の passPlan の考え方）。見える範囲 220 m・横 5 m・余り 20 m・前後の空き 6 m",
  };

/**
 * What a traffic car takes off the gap it measures before kerbPass weighs it (m), as the self-driving
 * car's AUTOPILOT_GAP_MARGIN: the car steers onto its shifted line by pure pursuit and only nears it,
 * and keeps swaying about it by millimetres once there. Aimed at ENOUGH_GAP exactly, a bus that was
 * out at 1 m when it closed in went by 0.9986 m off (two-way 9 m, across the centre, 30 km/h), a
 * sedan 1.00003 m; aimed this much wider, the body reaches the gap decided in time and keeps it.
 */
export const TRAFFIC_GAP_MARGIN: Assumption<number> = {
  value: 0.05,
  verified: false,
  reason:
    "仮定。交通の車は寄せた線に純追跡で近づくだけで、寄り終わった後も mm 単位で揺れる。余り 0 では、寄り終わって 1.0 m で近づいたバスが横で 0.9986 m（対面 9 m・中央を越える・30 km/h）、セダンは 1.00003 m だった（tests/trafficKerbPass.test.ts の道、2026-12-05）。自動運転の余り（0.1 m）の半分。代わりに幅 9 m の対面の道の大型車の自分の側の中の 0.51 m は 0.46 m になり、上限つきでは抜かずに付く",
};

/** Every entry, for the test that each says it is unverified and why. */
export const TRAFFIC_KERB_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  KERB_ROOM_KEEP,
  ONCOMING_LOOK,
  TRAFFIC_GAP_MARGIN,
};

/**
 * How far right (m) a car may move for a rider: within its own side (two-way: to KERB_ROOM_KEEP's
 * centreM short of the centre line; one-way: to its edgeM short of the right edge) and across the
 * centre (to edgeM short of the right edge). `laneLeft`: its lane's centre left of the centreline
 * (laneCentreOffset(seg, 0, 1)); `carriageway`: the 車道 width (carriagewayWidth).
 */
export function kerbRoom(
  carriageway: number,
  laneLeft: number,
  ownHalfWidth: number,
  isTwoWay: boolean,
): { roomOwn: number; roomAcross: number } {
  const { centreM, edgeM } = KERB_ROOM_KEEP.value;
  // Its body's right side, left of the centreline.
  const right = laneLeft - ownHalfWidth;
  const across = Math.max(0, right + carriageway / 2 - edgeM);
  const own = isTwoWay ? Math.max(0, right - centreM) : across;
  return { roomOwn: own, roomAcross: across };
}

/** An oncoming road user in the look's band: how far ahead of the car's centre (m) and its speed (m/s). */
export type Oncoming = { ahead: number; speed: number };

/**
 * Whether nothing oncoming stops a pass across the centre (ONCOMING_LOOK): `toRider` m to the
 * rider's centre, the two lengths (m), the speed it passes at and the rider's (m/s).
 */
export function isOncomingClear(
  toRider: number,
  ownLength: number,
  riderLength: number,
  passSpeed: number,
  riderSpeed: number,
  oncoming: readonly Oncoming[],
): boolean {
  const { rangeM, marginM, clearM } = ONCOMING_LOOK.value;
  const t = (Math.max(0, toRider) + ownLength + riderLength + clearM) / Math.max(1, passSpeed - riderSpeed);
  const d = passSpeed * t;
  const isInSight = d + marginM <= rangeM;
  if (!isInSight) return false;
  return oncoming.every((o) => o.ahead > d + Math.max(0, o.speed) * t + marginM);
}

/**
 * A capped pass that would not get by: its cap not faster than the rider by the self-driving car's
 * margin (a 20 km/h cap beside a 21 km/h Sport bike would hold the car alongside for good) is a
 * follow. Why the self-driving car's constant: the same reason and the same value (kerbPass.ts).
 */
export function withOvertakeMargin(decision: KerbPass, riderSpeed: number): KerbPass {
  if (decision.action !== "pass" || !Number.isFinite(decision.capMps)) return decision;
  const isTooSlow = decision.capMps < riderSpeed + AUTOPILOT_OVERTAKE_MARGIN.value;
  return isTooSlow ? { action: "follow", reason: "noRoom" } : decision;
}

const tailOf = (car: KerbCar, s: RiderSight) => s.ahead - s.half - car.half;
/** The car's rear is LATCH_PAST_M past the rider's front. */
const isPast = (car: KerbCar, s: RiderSight) => -car.half > s.ahead + s.half + LATCH_PAST_M.value;
/** From the nose at its tail until the rear is LATCH_PAST_M past its front. */
const isAlongside = (car: KerbCar, s: RiderSight) => car.half > s.ahead - s.half && !isPast(car, s);

/**
 * One frame of a traffic car among the riders at the left edge (`sights`, any order): the one it is
 * beside keeps its decision; the nearest ahead within max(RIDER_LOOK_M, speed × RIDER_LOOK_S) is
 * weighed. The shift moves toward what they want at SHIFT_RATE, never back left while a rider is
 * alongside. Writes `mem`.
 */
export function stepKerb(mem: KerbMemory, car: KerbCar, sights: readonly RiderSight[], dt: number): KerbStep {
  const step: KerbStep = { letBy: new Set(), cap: Infinity, followed: null, dropBack: null, noted: null };
  let target = 0;
  const beside = besideRider(mem, car, sights);
  if (beside) {
    step.letBy.add(beside.sight.rider);
    const held = beside.decision;
    if (held.action === "pass") {
      target = held.shift;
      step.cap = held.capMps;
    }
    step.noted = {
      rider: beside.sight.rider,
      decision: held,
      gap: beside.sight.gapNow + shiftOf(held),
      beside: true,
    };
  }
  const reach = Math.max(RIDER_LOOK_M, Math.abs(car.speed) * RIDER_LOOK_S);
  const isDroppingFrom = (s: RiderSight) => mem.dropping !== null && s.rider === mem.dropping;
  const isAheadInReach = (s: RiderSight) =>
    s.rider !== beside?.sight.rider &&
    (s.ahead - s.half > car.half - 0.5 || isDroppingFrom(s)) &&
    s.ahead < reach;
  const next = sights.filter(isAheadInReach).toSorted((a, b) => a.ahead - b.ahead)[0];
  if (next) target = Math.max(target, aheadRider(mem, car, next, step));
  const isLastGone = !next && mem.last !== null && !sights.some((s) => s.rider === mem.last?.rider);
  if (isLastGone) mem.last = null;
  const isDroppingGone = mem.dropping !== null && !sights.some((s) => s.rider === mem.dropping);
  if (isDroppingGone) mem.dropping = null;
  // A standing rider the car's nose is past, neither held, weighed nor dropped back from, is behind
  // it: no car in front, every frame. Why every frame and not only the frame it was overshot: the
  // look takes in anything whose centre is ahead of the car's, and a car stopped with its nose past
  // the rider's tail but its centre short of the rider's stood there for good (Fable's review).
  for (const s of sights) {
    const isPassedStanding = s.speed < RIDER_STANDING && car.half > s.ahead - s.half;
    const isHandled = s.rider === beside?.sight.rider || s.rider === next?.rider || s.rider === mem.dropping;
    if (isPassedStanding && !isHandled) step.letBy.add(s.rider);
  }
  // Never back left toward a rider alongside, whatever the latest decision says (A1's review: a pass
  // turned to a follow a few metres short of its tail put the car beside it at 0.76 m at 42 km/h).
  const isAnyAlongside = sights.some((s) => isAlongside(car, s));
  if (isAnyAlongside) target = Math.max(target, mem.shift);
  const stepM = SHIFT_RATE.value * Math.max(0, dt);
  mem.shift += Math.max(-stepM, Math.min(stepM, target - mem.shift));
  return step;
}

const shiftOf = (d: KerbPass) => (d.action === "pass" ? d.shift : 0);

/**
 * The speed (m/s) a pass allows beside a standing rider at the gap the body has now (`gap`, m), or
 * null when that gap is too narrow to come up beside it at all: slowPassKmh from SLOW_LEAST_GAP (no
 * cap from ENOUGH_GAP), and below it YIELD_PASS's speed from its gap, as beside a rider stopped at
 * the edge to let the car by; never more than the pass's own cap. Why YIELD_PASS for any standing
 * rider below SLOW_LEAST_GAP: a bus that followed a rider until the oncoming had gone, then stood
 * behind it when it stopped, is 0.23 m off in its lane (two-way 9 m) and would wait for good.
 */
function creepCap(decision: Extract<KerbPass, { action: "pass" }>, gap: number): number | null {
  if (gap < YIELD_PASS.value.gapM - 1e-9) return null;
  const isSlowBand = gap >= SLOW_LEAST_GAP.value - 1e-9 && decision.isYield !== true;
  const allowed = isSlowBand ? slowPassKmh(gap) / 3.6 : YIELD_PASS.value.kmh / 3.6;
  return Math.min(decision.capMps, allowed);
}

/**
 * The rider the car is beside with its decision held, or null. The frame its nose came to the tail
 * may have been stepped over (a long frame, closing fast on a standing rider): a rider alongside now
 * that the last look passed or let be is held with that decision. Past it, both are let go.
 */
function besideRider(
  mem: KerbMemory,
  car: KerbCar,
  sights: readonly RiderSight[],
): { sight: RiderSight; decision: RiderDecision } | null {
  const latch = mem.latch;
  const latched = latch ? sights.find((s) => s.rider === latch.rider) : undefined;
  const last = mem.last;
  // Only a decision that let the rider be (free, or a pass the car was out for): one still moving
  // out, held, had the car accelerate by 0.27 m off it (Fable's review of T1).
  const missed =
    !latched && last?.isLetBy ? sights.find((s) => s.rider === last.rider && isAlongside(car, s)) : undefined;
  const held = latched && latch ? latch : missed && last ? last : null;
  const sight = latched ?? missed;
  mem.latch = null;
  if (!held || !sight) return null;
  if (isPast(car, sight)) {
    if (last?.rider === held.rider) mem.last = null;
    return null;
  }
  mem.latch = held;
  return { sight, decision: held.decision };
}

/**
 * The nearest rider ahead, weighed and folded into `step`; returns the shift it wants (m, right +).
 * A follow right after a pass of the same rider that the car could no longer stop behind at ease
 * (its closing speed's stopping distance at RIDER_COMMIT_DECEL, plus a metre, more than the gap to
 * its tail) is too late: whatever the reason, the car keeps its shift and drops back behind it,
 * never finishing the pass (A1's re-review: the follow may be the rider moving out round a parked
 * car). So is a pass the car is not yet out for when its nose comes to the rider's tail (the rider
 * moved out, and the wider pass is still being moved into): it drops back with its shift kept until
 * out, and only a pass it is out for (or a creep at its cap) is held beside the rider (Fable's
 * review: held, such a pass went by 0.27–0.38 m off at 30–35 km/h). Overshooting a standing rider
 * while dropping back ends the drop-back: it is behind now.
 */
function aheadRider(mem: KerbMemory, car: KerbCar, next: RiderSight, step: KerbStep): number {
  const isSameRider = mem.last?.rider === next.rider;
  const weighed = next.weigh(isSameRider ? heldOf(mem.last?.decision ?? null) : null);
  const tail = tailOf(car, next);
  const expected = next.gapNow + shiftOf(weighed);
  step.noted = { rider: next.rider, decision: weighed, gap: expected, beside: false };
  const slowedTo = (cap: number) =>
    Math.sqrt(cap ** 2 + 2 * RIDER_SLOWING * Math.max(0, tail - RIDER_CAP_BEFORE));
  // A pass lets the rider be once the body is out where the shift puts it (pure pursuit lags): the
  // measured gap at the gap decided, which the margin's wider aim lets it reach in time. Beside a
  // standing rider the car creeps by at what the gap it has now allows. Why not stay behind it until
  // out there: a car only moves sideways moving forward, and one standing behind a standing rider
  // (a rider that yields, 第27条第2項) would never be out, both waiting for good.
  let decision = weighed;
  let isLetBy = weighed.action === "free";
  if (weighed.action === "pass") {
    const isShifted = Math.abs(mem.shift - weighed.shift) <= OUT_TOLERANCE;
    const isOut = isShifted && next.gapBody >= expected - 1e-9;
    const creep = isOut || next.speed >= RIDER_STANDING ? null : creepCap(weighed, next.gapBody);
    // A creep is held at its own cap, never as the pass without one.
    if (creep !== null) decision = { ...weighed, capMps: creep };
    isLetBy = isOut || creep !== null;
  }
  const passing = decision.action === "follow" ? null : decision;
  mem.last = passing ? { rider: next.rider, decision: passing, isLetBy } : null;
  const closing = Math.max(0, car.speed - next.speed);
  const isCommitted = tail < closing ** 2 / (2 * RIDER_COMMIT_DECEL) + 1;
  const isFollow = decision.action === "follow";
  const isLateFollow = isFollow && isSameRider && isCommitted;
  // The nose at its tail (where it stops being the rider ahead) with a pass not yet out for.
  const isNoseAtTail = car.half > next.ahead - next.half - 0.5;
  const isLateMove = decision.action === "pass" && !isLetBy && (isNoseAtTail || isCommitted);
  if (isLateFollow || isLateMove) mem.dropping = next.rider;
  const isDroppingFromIt = !isLetBy && mem.dropping === next.rider;
  const isBackBehind = !isCommitted && tail > 0;
  // Past a standing rider: its nose past the front, or come to rest with its nose past the tail (a car
  // does not back up, so it would never be behind again: it stood beside the rider for good). Having
  // stopped, it goes on (第38条第2項 asks for the stop before getting ahead).
  const isStandingRider = next.speed < RIDER_STANDING;
  const isPastFront = car.half > next.ahead + next.half;
  const isAtRestBeside = car.speed < RIDER_STANDING && car.half > next.ahead - next.half;
  const isOvershot = isDroppingFromIt && isStandingRider && (isPastFront || isAtRestBeside);
  if (isDroppingFromIt && (isBackBehind || isOvershot)) mem.dropping = null;
  if (isOvershot) {
    // Behind the car now: no car in front (following it held the car there for good, A1).
    step.letBy.add(next.rider);
    return mem.shift;
  }
  const isStillDropping = isDroppingFromIt && !isBackBehind;
  if (isLetBy && mem.dropping === next.rider) mem.dropping = null;
  const isHeldNow = car.half > next.ahead - next.half && passing !== null && isLetBy;
  if (isHeldNow && passing) mem.latch = { rider: next.rider, decision: passing };
  if (decision.action === "free") {
    step.letBy.add(next.rider);
    return 0;
  }
  if (isStillDropping) step.dropBack = { rider: next.rider, ahead: next.ahead, half: next.half };
  if (decision.action === "pass") {
    if (Number.isFinite(decision.capMps)) step.cap = Math.min(step.cap, slowedTo(decision.capMps));
    if (isLetBy) step.letBy.add(next.rider);
    else step.followed = { rider: next.rider, reason: "moving" };
    return isStillDropping ? Math.max(decision.shift, mem.shift) : decision.shift;
  }
  step.followed = { rider: next.rider, reason: decision.reason };
  return isStillDropping ? mem.shift : 0;
}
