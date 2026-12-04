import type { Segment } from "../world/roads";
import { carriagewayWidth, laneCentreOffset } from "../world/laneChange";

/**
 * A 都営バス at its stop (design toei-bus-gtfs §3.5, knowledge/transit-buses.md): how far it pulls in
 * to the kerb and where along its route, its doors, its indicators and when it must wait before it
 * pulls out (第31条の2). Pure: the pilot (pilot.ts) keeps the state and counts the traffic's dt.
 *
 * Statutes (道路交通法・道路交通法施行令, e-Gov, as the design quotes them, read 2026-12-03; 第31条の2
 * and 第53条第1項 read again from the e-Gov law API on 2026-12-05):
 * - 第47条第1項: a vehicle stopping to let people on or off stops as close to the left edge of the
 *   road as it can. → the pull-in to the kerb.
 * - 第53条第1項, 施行令第21条: the signal for a change of course is given 3 s before it, and kept on
 *   until the change is done. → left from 3 s before it pulls in, right from 3 s before it pulls out.
 * - 第31条の2: once a 乗合自動車 that stood at its stop to let people on and off signals to pull out,
 *   the vehicles behind must not hinder its change of course, unless they would have to change their
 *   speed or course suddenly (penalty 第120条第1項第2号). → the traffic behind waits on its line
 *   (traffic-ai.ts laneSpot); the player's car is not booked, the bus waits for it (mustYield).
 * - 第44条第1項第5号, 第2項第1号: no stopping or parking within 10 m of a stop's pole while the
 *   buses run, except a 乗合自動車 at a stop of its own route letting people on or off or holding for
 *   time. → the bus stands at its pole; nothing here books another car there (not decided, design §5).
 */

/** The bus's left side this far inside the carriageway's edge when pulled in (m; design §3.5). */
export const KERB_GAP_M = 0.35;
/** The most a bus pulls in from its lane's centre (m; design §3.5). */
export const MAX_SHIFT_M = 3;
/** It pulls in between these distances before where its centre comes to rest (m; design §3.5). */
export const PULL_FROM_M = 35;
export const PULL_TO_M = 12;
/** It is back in its lane this far after pulling out (m; design §3.5). */
export const PULL_OUT_M = 25;
/** The indicator is on this long before the change of course (s; 第53条第1項, 施行令第21条). */
export const SIGNAL_S = 3;
/** The indicators blink at 1.5 Hz (design §3.5). */
export const BLINK_HZ = 1.5;
/** The doors start to open this long after it stands, and take this long to open or close (s). */
export const DOOR_DELAY_S = 0.5;
export const DOOR_S = 1.5;
/** The longest it holds for time when early (s; design §3.2, §4). */
export const HOLD_MAX_S = 60;
/** It stands this long at its last stop before its trip is done (s; design §3.5). */
export const TERMINUS_S = 20;
/** 第31条の2: the player's car within this far behind (m) and alongside within this (s) is waited for. */
export const YIELD_BEHIND_M = 30;
export const YIELD_WITHIN_S = 3;
/**
 * Standing short of its halt by at most QUEUE_M (m, to where its centre would rest), it calls where it
 * stands: after QUEUE_S behind another 都営バス (a terminus where the bus before has finished its trip
 * and stands until out of view, a busy stop), after STUCK_S behind anything else (a car parked by the
 * kerb its pull-in runs into). Why not wait for the pole: a bus behind one that has finished its trip
 * never reaches it, and at the terminus it would never finish either. Why the longer wait when no bus
 * is ahead: a queue at a red signal also stands it short of a stop just past the junction, and its
 * doors should not open there. 90 s: the longest red the game's signals show is the 60 s the cars
 * wait through a 78 s cycle with a pedestrian scramble phase (src/signals/plan.ts), so a bus that
 * starts waiting at the very start of that red has moved before 90 s.
 */
export const QUEUE_M = 25;
export const QUEUE_S = 10;
export const STUCK_S = 90;
/**
 * A car standing still alongside or behind on the right holds a bus about to pull out this long at
 * most (s); a car moving holds it as long as it comes. Why a limit and not "never wait for a car at
 * rest": a car stopped in the lane beside the bus (a queue at a red) is in its way, and pulling out
 * into it is the collision 第31条の2 is about. Why a limit at all: a car left there (the player got
 * out, or parked) would hold the bus, and the traffic queued behind it on the same line, for ever.
 * 90 s, as STUCK_S: longer than any red the signals show, so a car still standing is not queuing.
 * After it the bus pulls out at its usual pace (no slow pull-out is implemented); its own look and the
 * mass collisions are all that handle the car beside, and its look misses a car alongside behind its
 * centre, so with a 2.2 m pull-in the two can graze (knowledge/transit-buses.md).
 */
export const YIELD_STANDING_S = 90;
/** The player's car is at rest below this (m/s). */
export const AT_REST_MPS = 0.5;
/** Half a sedan's length (m): the player's car, for alongside. */
const PLAYER_HALF_M = 2.25;
/** Half a street lane (m; a lane of about 3.5 m, an assumption): the lane the bus pulls out into. */
const LANE_HALF_M = 1.75;

/**
 * How far left of its lane's centre a bus of half-width `halfWidth` stands at a stop on `seg` (m):
 * its left side KERB_GAP_M inside the carriageway's edge, 0–MAX_SHIFT_M. The traffic's lane on a
 * street is laneCentreOffset(seg, 0, 1) (one line each way, traffic-ai.ts lanePoint).
 */
export function kerbShift(seg: Segment, halfWidth: number): number {
  const edge = carriagewayWidth(seg) / 2;
  const shift = edge - KERB_GAP_M - halfWidth - laneCentreOffset(seg, 0, 1);
  return Math.max(0, Math.min(MAX_SHIFT_M, shift));
}

const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/**
 * The share of the pull-in at `x` m before where the centre comes to rest, the ramp running from
 * `from` (0) to `to` (1) m before it; beyond the rest point it stays pulled in.
 */
export function pullInShare(x: number, from: number, to: number): number {
  if (x >= from) return 0;
  if (x <= to) return 1;
  return smooth((from - x) / Math.max(1e-6, from - to));
}

/** The share of the pull-in left `y` m after the place it pulled out from, back to 0 over `len` m. */
export function pullOutShare(y: number, len: number): number {
  return 1 - smooth(y / Math.max(1e-6, len));
}

/**
 * Where the pull-in ramp runs, once the left indicator has been on SIGNAL_S (施行令第21条): from
 * PULL_FROM_M, or from where the bus is if it is nearer by then (a fast bus decides 60 m out and
 * has driven on); not before the road the stop is on starts (`roadRoom` m of it before the rest
 * point), so it does not cut a corner into the kerb. The ramp keeps its 23 m where it can.
 */
export function pullInRamp(restAhead: number, roadRoom: number): { from: number; to: number } {
  const from = Math.max(0, Math.min(PULL_FROM_M, restAhead, roadRoom));
  const to = Math.max(0, Math.min(PULL_TO_M, from - (PULL_FROM_M - PULL_TO_M)));
  return { from, to };
}

/** The pull-out's length: PULL_OUT_M, shorter if its road ends sooner (not across a junction), ≥ 8 m. */
export function pullOutLength(roadLeft: number): number {
  return Math.max(8, Math.min(PULL_OUT_M, roadLeft));
}

/** What the doors do: shut, opening (`t` s after it stood), open, or closing (`t` s into it). */
export type DoorStage = "shut" | "opening" | "closing";

/** The doors' share open (0 shut, 1 open) `t` s into a stage. */
export function doorShare(stage: DoorStage, t: number): number {
  if (stage === "opening") return Math.max(0, Math.min(1, (t - DOOR_DELAY_S) / DOOR_S));
  if (stage === "closing") return Math.max(0, Math.min(1, 1 - t / DOOR_S));
  return 0;
}

/** Whether a blinking indicator is lit `t` s after it was switched on (lit the first half of each blink). */
export function isBlinkLit(t: number): boolean {
  const phase = (t * BLINK_HZ) % 1;
  return phase < 0.5;
}

/**
 * Whether `other` lies ahead of a bus at (x, z) heading `yaw` on its line and goes its way: 0–`withinM`
 * m on along its heading, within 3.5 m to either side (a bus pulled in at the stop ahead, or one in
 * the lane) and heading within 60° of it. Why the heading: on a two-way street narrower than about
 * 6.8 m the oncoming lane's line lies within 3.5 m, and a bus passing the other way is no queue.
 */
export function isAheadOnLine(
  bus: { x: number; z: number; yaw: number },
  other: { x: number; z: number; yaw: number },
  withinM: number,
): boolean {
  const fx = Math.sin(bus.yaw);
  const fz = Math.cos(bus.yaw);
  const dx = other.x - bus.x;
  const dz = other.z - bus.z;
  const along = dx * fx + dz * fz;
  const lateral = Math.abs(dx * fz - dz * fx);
  const isSameWay = Math.cos(other.yaw - bus.yaw) > 0.5;
  return along > 0 && along <= withinM && lateral < 3.5 && isSameWay;
}

/** A standing bus as mustYield reads it (the frame's x and z; yaw as traffic-ai.ts has it). */
export type YieldBus = { x: number; z: number; yaw: number; half: number; shift: number };
/** The player's car: where, its heading (unit, x and z) and speed (m/s). */
export type YieldPlayer = { x: number; z: number; fx: number; fz: number; speed: number };

/**
 * 第31条の2 the other way round: the bus about to pull out waits for the player's car when it is
 * alongside on the right (it cannot pull over into it), or behind on the right within YIELD_BEHIND_M
 * and coming up alongside within YIELD_WITHIN_S. "On the right": the lane it pulls out into, from
 * half a lane (LANE_HALF_M) short of its lane's centre (its `shift` to its right) to 3.5 m beyond it.
 * A bus that pulled in little (a narrow street) pulls out into the line of a car straight behind it,
 * so that car counts; behind a bus pulled in 2 m or more it does not (it passes on its own line).
 * Why the bus waits and the player is not booked: design §3.5 makes no offence for the player (the
 * 急な変更 exception needs a judgement the game cannot make); a bus that pulled out into the player's
 * car would make the collision instead. A car standing alongside holds the bus while it stands there;
 * the pilot lets a car at rest hold it YIELD_STANDING_S at most (pilot.ts).
 */
export function mustYield(bus: YieldBus, player: YieldPlayer | null): boolean {
  if (!player) return false;
  const fx = Math.sin(bus.yaw);
  const fz = Math.cos(bus.yaw);
  const dx = player.x - bus.x;
  const dz = player.z - bus.z;
  const along = dx * fx + dz * fz;
  // Left of its heading is (fz, −fx) (roads.ts leftOf): right is minus that.
  const rightward = -(dx * fz - dz * fx);
  const isOnRight = rightward > bus.shift - LANE_HALF_M && rightward <= bus.shift + 3.5;
  // Its own way only: on a street of one lane each way the oncoming lane's centre lies 3.3 m beyond
  // the bus's lane, inside the band; a car standing there at its signal is not in the bus's way.
  const isSameWay = player.fx * fx + player.fz * fz > 0.5;
  if (!isOnRight || !isSameWay) return false;
  const reach = bus.half + PLAYER_HALF_M;
  const isAlongside = Math.abs(along) < reach;
  if (isAlongside) return true;
  const gap = -along - reach;
  const isBehind = gap > 0 && gap <= YIELD_BEHIND_M;
  if (!isBehind) return false;
  const closing = player.speed * (player.fx * fx + player.fz * fz);
  return closing > 0.1 && gap / closing <= YIELD_WITHIN_S;
}
