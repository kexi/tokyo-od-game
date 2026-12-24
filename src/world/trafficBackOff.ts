// Backing out of a single-file street (singleFile.ts): two cars that have met head on in one stand for
// good unless one of them makes way, and the only way it can is back the way it came in.
//
// Each traffic car keeps the way it came (its trail): where its centre was, its heading and its front
// wheels every metre. Backing out is driving that trail the other way round, so the body goes only
// where it has just been. Why not steer it in reverse along its lane: pure pursuit is unstable backward,
// and round the corner at the mouth the lane's points meet at an angle no car can follow.
import type { Segment } from "./roads";

/** One place on the way a car came: its centre, heading and front wheels, and its place on its road. */
export type TrailPoint = {
  x: number;
  z: number;
  yaw: number;
  steer: number;
  seg: Segment;
  dir: 1 | -1;
  s: number;
};

/** A place is kept every this many metres. */
export const TRAIL_STEP_M = 1;
/** Farther than this from the last place (m): the car was put there, it did not drive; the trail starts anew. */
const TRAIL_JUMP_M = 3;
/**
 * How much of the way is kept (m): through single-file streets, the longest run and the ones claimed with
 * it (120 m) with some to spare; elsewhere, enough to make room for a car backing out of a mouth ahead.
 */
const TRAIL_IN_RUNS_M = 240;
const TRAIL_ELSEWHERE_M = 40;

/** Adds where the car is now to its trail (`isInRun`: it is in a single-file street). */
export function noteTrail(trail: TrailPoint[], now: TrailPoint, isInRun: boolean): void {
  const last = trail.at(-1);
  const moved = last ? Math.hypot(now.x - last.x, now.z - last.z) : Infinity;
  if (last && moved < TRAIL_STEP_M) return;
  if (last && moved > TRAIL_JUMP_M) trail.length = 0;
  trail.push(now);
  // Trimmed on the way out of a run only little by little: a mouth just passed may yet be backed out of.
  const most = isInRun ? TRAIL_IN_RUNS_M : TRAIL_ELSEWHERE_M;
  const over = trail.length - most;
  if (over > 0) trail.splice(0, Math.min(over, 4));
}

/** The place `at` along the trail (its index, between two places by share). */
export function trailAt(trail: readonly TrailPoint[], at: number): TrailPoint {
  const i = Math.max(0, Math.min(trail.length - 1, Math.floor(at)));
  const a = trail[i];
  const b = trail[i + 1];
  const share = b ? Math.max(0, Math.min(1, at - i)) : 0;
  if (!b || share === 0) return a;
  const turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  const isSameRoad = a.seg === b.seg && a.dir === b.dir;
  return {
    x: a.x + (b.x - a.x) * share,
    z: a.z + (b.z - a.z) * share,
    yaw: a.yaw + turn * share,
    steer: a.steer + (b.steer - a.steer) * share,
    seg: a.seg,
    dir: a.dir,
    s: isSameRoad ? a.s + (b.s - a.s) * share : Math.min(a.seg.length, a.s + share * TRAIL_STEP_M),
  };
}

/** Metres along the trail from place `to` up to place `from`. */
export function trailLength(trail: readonly TrailPoint[], to: number, from: number): number {
  let m = 0;
  for (let i = Math.max(0, Math.ceil(to)); i < Math.floor(from); i++) {
    m += Math.hypot(trail[i + 1].x - trail[i].x, trail[i + 1].z - trail[i].z);
  }
  return m;
}

/** A body on the road: its centre, heading and half length (m). */
export type Body = { x: number; z: number; yaw: number; half: number };

/** The least distance (m) from a point to the middle line of a body, nose to tail. */
export function distanceToBody(x: number, z: number, body: Body): number {
  const fx = Math.sin(body.yaw);
  const fz = Math.cos(body.yaw);
  // The middle line stops half a width short of either end, so the distance is to the sides all round.
  const reach = Math.max(0, body.half - 0.9);
  const along = Math.max(-reach, Math.min(reach, (x - body.x) * fx + (z - body.z) * fz));
  return Math.hypot(x - body.x - fx * along, z - body.z - fz * along);
}
