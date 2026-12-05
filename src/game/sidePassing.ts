import type { Assumption } from "../expressway/assumptions";
import type { RiderView } from "../world/bicycles";
import { ROADWAY_REAR_CHECK_M } from "../world/streetLifeAssumptions";
import { isSidePassOffence, RIDER_HALF_WIDTH } from "./kerbPass";

/**
 * 歩行者等側方安全通過義務違反 of the player's car (道路交通法 第18条第3項, PR L1; design
 * .qa/realism-design/bicycles-strollers.md §3.6, knowledge/road-traffic-law.md「歩行者等側方安全通過
 * 義務違反」). A pure watch fed once a frame (main.ts) with the car and the roadway riders:
 *
 * - the moment: the frame the car's centre goes from behind a rider's centre to level with or past it,
 *   measured along the car's heading, the rider going the car's way (headings' dot > SAME_WAY);
 * - the offence: kerbPass's isSidePassOffence on the gap between the bodies then (across the CAR's
 *   heading: across the rider's it comes out small when the two are not parallel, B1's review) and the
 *   car's speed — under 1.0 m above 30 km/h, the far ends of the police guideline, NOT values of the law;
 * - not counted when the rider closed the gap itself: its move toward the car inside the window
 *   (windowOf) added back to the gap leaves no offence (the A1 and B1 handovers). The move is read
 *   off the rider's own line (Bicycles' extraLeft), not from positions;
 * - once a SIDE_PASS_REPEAT_S per rider; only a car on the rider's right (the article's 「右側を通過」);
 *   not a rider standing (SIDE_PASS_STANDING_MPS: the article's 「進行している」, a change from design
 *   §3.6 decided in the L1 review).
 *
 * The article's 追越し (moving out and in ahead, 第28条第4項) is not told apart from 通過 (design §3.6).
 */

/** Same way: the dot of the car's and the rider's headings above this (design §3.6). */
export const SIDE_PASS_SAME_WAY: Assumption<number> = {
  value: 0.7,
  verified: false,
  reason:
    "設計 §3.6 の値（ゲームの閾値）。条文は「同一の方向に進行している」とだけ書く。約 45° より開いた向きは交差・合流で、横を抜く形ではない",
};

/** One offence per rider at most this often (s). */
export const SIDE_PASS_REPEAT_S: Assumption<number> = {
  value: 30,
  verified: false,
  reason:
    "設計 §3.6 の値（ゲームの閾値）。同じ自転車の横を並んで行き来しても、1 回の通過として数えるため。条文には無い",
};

/**
 * The window before the crossing in which a rider's move toward the car is the rider's doing: at
 * least this many seconds (s), whatever the speed.
 */
export const SIDE_PASS_LOOK_S: Assumption<number> = {
  value: 3,
  verified: false,
  reason:
    "仮定。見て（0.75 s）から車線の中で 1 m 右へ寄る（0.8 m/s で 1.25 s）か、50 → 30 km/h に落とす（3 m/s² で 1.9 s）までの時間に余りを持たせた。B1 の申し送り「後ろの車が 3 s で届く距離」",
};

/**
 * The window's longest reach back (s): it runs from when the car came within ROADWAY_REAR_CHECK_M
 * behind the rider, but not further back than this.
 */
export const SIDE_PASS_WINDOW_CAP_S: Assumption<number> = {
  value: 10,
  verified: false,
  reason:
    "仮定。止まった自車（1 m/s 未満）の横へ自転車が寄ってから、自車が 30 km/h 超まで加速して横に届くまで（2.5 m/s² で 3.3 s、後ろ 25 m からなら 5 s 前後）を含む長さ。それより前に寄った自転車は、運転者が寄った後の位置を見てから抜いたので数える",
};

/** Height between the car and the rider (m) beyond which they are on different levels (deck over street). */
export const SIDE_PASS_LEVEL_M: Assumption<number> = {
  value: 3,
  verified: false,
  reason: "仮定。scripts/qa/bicycles.ts と同じ。高架の床版の上から真下の道の自転車を「越えた」と数えない",
};

/** A move this long (m) from one frame to the next is a teleport or a rebased origin: start again. */
export const SIDE_PASS_JUMP_M: Assumption<number> = {
  value: 10,
  verified: false,
  reason: "仮定。1 フレーム（最大 0.05 s）で 10 m は 720 km/h。置き直し・原点の移し替え（recenter）の跳び",
};

/** A gap this long (s) between two looks (out of the car, frozen, a replay): the car's last place is stale. */
export const SIDE_PASS_STALE_S: Assumption<number> = {
  value: 0.5,
  verified: false,
  reason:
    "仮定。毎フレーム（最大 0.05 s）呼ぶので、0.5 s 空けば降りていたか止めていた。その間に越えたかは見ていないので、前の位置だけを捨てる",
};

/**
 * Below this (m/s) the rider stands (at a light, or yielding at the edge, 第27条第2項): not 「進行して
 * いる」, and a pass beside it is not weighed. The value of Bicycles' STANDING_MPS (bicycles.ts), where
 * its foot goes down.
 */
export const SIDE_PASS_STANDING_MPS: Assumption<number> = {
  value: 0.3,
  verified: false,
  reason:
    "仮定（bicycles.ts の STANDING_MPS と同じ値、足を着く速さ）。条文は「同一の方向に進行している」自転車に限る。端に寄って止まり譲った自転車（第27条第2項）の横は対面 9 m で 0.76 m・5.5 m で 0.63 m しか空かず、抜くたびに 2 点になるため外す（L1 のレビュー、2026-12-05）。Why not import: bicycles.ts は B2 が並行して触るので、値だけを根拠つきで置いた",
};

/** All entries, for the test that each says it is unverified and why. */
export const SIDE_PASS_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  SIDE_PASS_SAME_WAY,
  SIDE_PASS_REPEAT_S,
  SIDE_PASS_LOOK_S,
  SIDE_PASS_WINDOW_CAP_S,
  SIDE_PASS_LEVEL_M,
  SIDE_PASS_JUMP_M,
  SIDE_PASS_STALE_S,
  SIDE_PASS_STANDING_MPS,
};

/** The player's car this frame (the game's frame: forward is (sin yaw, cos yaw)). */
export type SidePassCar = { x: number; y: number; z: number; yaw: number; kmh: number; halfWidth: number };

/** A roadway rider this frame. */
export type SidePassRider = {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Its speed (m/s). */
  speed: number;
  halfWidth: number;
  /**
   * m off its own riding line toward the kerb (Bicycles' extraLeft: + in to yield, − out round a
   * parked car): what the rider itself did, apart from the road's curve and its width.
   */
  kerbward: number;
};

/**
 * What a crossing came to: offence (book it), excused (the rider's move made the gap), repeat (an
 * offence on the same rider within SIDE_PASS_REPEAT_S), clear (no offence: enough gap or slow
 * enough), leftSide (the car went by on the rider's left: not 第18条第3項), standing (the rider stood,
 * under SIDE_PASS_STANDING_MPS: not 「進行している」).
 */
export type SidePassOutcome = "offence" | "excused" | "repeat" | "clear" | "leftSide" | "standing";

export type SidePassCrossing = {
  riderId: number;
  /** Gap between the bodies across the car's heading (m) and the car's speed (km/h) at the crossing. */
  gapM: number;
  kmh: number;
  /** The rider's move toward the car inside the window (m, ≥ 0) and how far back the window ran (s). */
  shiftM: number;
  windowS: number;
  outcome: SidePassOutcome;
};

/**
 * The figures a crossing is recorded with (the log and the violation's detail): the gap cut down to
 * cm and never below 0 (bodies overlapping), the speed rounded up to 0.1 km/h. Why not plain
 * rounding: 0.996 m at 30.04 km/h would read 「1.00 m・30 km/h」, on the line it was booked for
 * crossing (review nit-4).
 */
export function recordedFigures(c: Pick<SidePassCrossing, "gapM" | "kmh">): { gapM: number; kmh: number } {
  const gapM = Math.max(0, Math.floor(c.gapM * 100 + 1e-9) / 100);
  // The allowance of isSidePassOffence's speed (1e-6 km/h) times 10: 30.0000005 km/h, no offence, stays 30.
  const kmh = Math.ceil(c.kmh * 10 - 1e-5) / 10;
  return { gapM, kmh };
}

/** A rider's state between frames. */
type Sample = { t: number; ahead: number; kerbward: number };
type Track = { x: number; z: number; lastAhead: number | null; samples: Sample[] };

/** The roadway riders as the watch reads them: Bicycles.list() (no pavement rider is in it: those are pedestrians). */
export function roadwayRiders(list: readonly RiderView[]): SidePassRider[] {
  return list.map((r) => ({
    id: r.id,
    x: r.x,
    y: r.y,
    z: r.z,
    yaw: r.yaw,
    speed: r.speed,
    halfWidth: RIDER_HALF_WIDTH,
    kerbward: r.extraLeft,
  }));
}

/**
 * How far back (s, from the last sample) the window runs: back over the samples while the car was
 * behind the rider within ROADWAY_REAR_CHECK_M, or less than SIDE_PASS_LOOK_S ago; the samples
 * themselves go back no further than SIDE_PASS_WINDOW_CAP_S (SidePassWatch drops older ones). Why
 * only behind: a move while the car was ahead of the rider is not one toward a car coming by. Why the 25 m: B1's riders move right with no moving car that close behind
 * (第26条の2第2項), so a move inside it is toward a car standing there (the stopped-car case) — and
 * a car standing behind a rider takes seconds to be past it above 30 km/h, longer than any fixed look.
 * Why not from the window's first value but the most kerbward in it: a rider that yielded in and came
 * back out inside the window has moved toward the car by the way back (yield and return, B1).
 */
function windowOf(samples: readonly Sample[], now: number): Sample[] {
  const look = SIDE_PASS_LOOK_S.value;
  const near = ROADWAY_REAR_CHECK_M.value;
  let first = samples.length;
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i];
    const isRecent = s.t >= now - look;
    const isNearBehind = s.ahead >= 0 && s.ahead <= near;
    if (!isRecent && !isNearBehind) break;
    first = i;
  }
  return samples.slice(first);
}

/**
 * The watch: call update() once a frame while the player drives with the roadway riders (main.ts).
 * It keeps each rider's recent samples, finds the crossings and weighs them.
 */
export class SidePassWatch {
  private readonly tracks = new Map<number, Track>();
  /** When each rider last gave an offence (s). */
  private readonly offendedAt = new Map<number, number>();
  private last: { t: number; x: number; z: number } | null = null;

  /** `t`: the game's seconds (main.ts's step `now` / 1000, never the wall clock). */
  update(t: number, car: SidePassCar, riders: readonly SidePassRider[]): SidePassCrossing[] {
    const jump = SIDE_PASS_JUMP_M.value;
    const prev = this.last;
    const isStale = prev !== null && t - prev.t > SIDE_PASS_STALE_S.value;
    const isCarJump = prev !== null && Math.hypot(car.x - prev.x, car.z - prev.z) > jump;
    // Across a teleport, a rebased origin or a pause the car's "behind" and "past" are two places,
    // not a pass (scripts/qa/bicycles.ts teleports the car): the last place is dropped. Why not the
    // samples too: they are relative (ahead of the car, off the rider's line) and still say how the
    // rider moved before (review nit-2).
    const isHistoryBroken = isStale || isCarJump;
    if (isHistoryBroken) for (const track of this.tracks.values()) track.lastAhead = null;
    this.last = { t, x: car.x, z: car.z };
    for (const [id, at] of this.offendedAt) {
      const isOver = t - at >= SIDE_PASS_REPEAT_S.value;
      if (isOver) this.offendedAt.delete(id);
    }
    const fx = Math.sin(car.yaw);
    const fz = Math.cos(car.yaw);
    const out: SidePassCrossing[] = [];
    const seen = new Set<number>();
    for (const r of riders) {
      seen.add(r.id);
      let track = this.tracks.get(r.id);
      if (!track) {
        track = { x: r.x, z: r.z, lastAhead: null, samples: [] };
        this.tracks.set(r.id, track);
      }
      const isRiderJump = Math.hypot(r.x - track.x, r.z - track.z) > jump;
      if (isRiderJump) track.lastAhead = null;
      track.x = r.x;
      track.z = r.z;
      const dx = r.x - car.x;
      const dz = r.z - car.z;
      const ahead = dx * fx + dz * fz;
      // + : the rider is on the car's left, i.e. the car on the rider's right.
      const leftward = dx * fz - dz * fx;
      const isLevel = Math.abs(r.y - car.y) <= SIDE_PASS_LEVEL_M.value;
      const isSameWay = fx * Math.sin(r.yaw) + fz * Math.cos(r.yaw) > SIDE_PASS_SAME_WAY.value;
      track.samples.push({ t, ahead, kerbward: r.kerbward });
      while (track.samples.length > 0 && track.samples[0].t < t - SIDE_PASS_WINDOW_CAP_S.value)
        track.samples.shift();
      const wasBehind = track.lastAhead !== null && track.lastAhead > 0;
      track.lastAhead = isLevel ? ahead : null;
      const isCrossing = wasBehind && ahead <= 0 && isLevel && isSameWay;
      if (!isCrossing) continue;
      out.push(this.weigh(t, car, r, leftward, track.samples));
    }
    for (const id of this.tracks.keys()) {
      const isGone = !seen.has(id);
      if (isGone) this.tracks.delete(id);
    }
    return out;
  }

  private weigh(
    t: number,
    car: SidePassCar,
    r: SidePassRider,
    leftward: number,
    samples: readonly Sample[],
  ): SidePassCrossing {
    const gapM = Math.abs(leftward) - car.halfWidth - r.halfWidth;
    const kmh = car.kmh;
    const window = windowOf(samples, t);
    const windowS = window.length > 0 ? t - window[0].t : 0;
    const base = { riderId: r.id, gapM, kmh, windowS };
    const isStanding = r.speed < SIDE_PASS_STANDING_MPS.value;
    if (isStanding) return { ...base, shiftM: 0, outcome: "standing" };
    const isOnRight = leftward > 0;
    if (!isOnRight) return { ...base, shiftM: 0, outcome: "leftSide" };
    const mostKerbward = Math.max(r.kerbward, ...window.map((s) => s.kerbward));
    const shiftM = mostKerbward - r.kerbward;
    const isOffence = isSidePassOffence(gapM, kmh);
    if (!isOffence) return { ...base, shiftM, outcome: "clear" };
    // Had the rider kept the line it held in the window, would the gap have been an offence? The
    // same function with the move added back, so the 1.0 m / 30 km/h edges round as kerbPass's do.
    const isOffenceOnItsLine = isSidePassOffence(gapM + shiftM, kmh);
    if (!isOffenceOnItsLine) return { ...base, shiftM, outcome: "excused" };
    const isRepeat = this.offendedAt.has(r.id);
    if (isRepeat) return { ...base, shiftM, outcome: "repeat" };
    this.offendedAt.set(r.id, t);
    return { ...base, shiftM, outcome: "offence" };
  }
}
