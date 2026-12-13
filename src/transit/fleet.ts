import type { LedgerEntry, ShownBus } from "./ledger";

/**
 * Which 都営バス are on the road (design §3.4, knowledge/transit-buses.md): the cap, when a bus leaves,
 * when one is put back on its reference, which bus gives way to a nearer candidate, and which buses
 * keep their trip through a reassign. Pure: src/world/transit.ts measures the distances and the views
 * and acts on the answers.
 */

/** The buses on the road at most: max(3, round(maxAiCars × 0.3)), 3 / 7 / 10 by the traffic setting. */
export function busCap(maxAiCars: number): number {
  return Math.max(3, Math.round(maxAiCars * 0.3));
}

/** A bus appears at least this far from the focus, out of view (m): TrafficAI's NEAR_PLAYER_M. */
export const SPAWN_MIN_M = 60;
/**
 * A candidate's reference, and the point it is put at, within this of the focus (m). It must reach
 * past the 400 m the game's view test sees (main.ts isSeen): a trip coming straight at the camera is
 * in view everywhere inside 400 m, so the band from 400 to 450 m is the only place it can be put.
 * - The second version spawned within 350 m (a hysteresis 100 m inside LEAVE_UNSEEN_M, after the
 *   churn below): a bus coming down the road the camera looks along then never came into view (the
 *   review: 0 of 16,200 frames, oncoming, following and standing; 35–61 % at 450 m).
 * - What stops the churn (the first version put buses at 450 m and took them off at 450 m out of
 *   view, the same trip every 1–5 s) is the hold on a trip that left (REAPPEAR_HOLD_MS) and the
 *   leave distance 50 m beyond this (LEAVE_UNSEEN_M), not a smaller spawn radius.
 * Why not design §3.4's 600 m: LEAVE_FAR_M takes a bus off at 600 m, seen or not.
 */
export const SPAWN_MAX_M = 450;
/** Leaves beyond this, seen or not (m): TrafficAI's FAR. */
export const LEAVE_FAR_M = 600;
/**
 * Leaves beyond this out of view (m). 50 m beyond SPAWN_MAX_M so that a bus put at the edge of the
 * band is not taken off the next tick by the noise of a few metres (the place it is put is where the
 * shape lies on a road, not exactly its reference) or by a camera turned away; a trip whose bus does
 * go out is held for REAPPEAR_HOLD_MS. Why not 600 m: a bus seen beyond 450 m is not seen sharply,
 * and the cap's slots are better given to trips nearer.
 */
export const LEAVE_UNSEEN_M = 500;
/**
 * The rules that take a bus off out of view near the focus (its trip done, its route ended, no trip)
 * wait until it is at least this far (m): the player can look behind (a key), and a bus 15 m away
 * vanishing there would be seen. TrafficAI's NEAR_PLAYER_M.
 */
export const LEAVE_NEAR_M = 60;
/**
 * A trip whose bus left is not given a bus again for this long (wall ms). Why 60 s: the churn it
 * stops came back every 1–5 s; in 60 s a reference moves about 200 m at the timetable's median
 * 3.4 m/s, out of the place where its bus left, and at 60× the hour turns (and the trips are
 * reassigned) every 60 s anyway. Why not a distance alone: a trip waiting at its first stop does not
 * move.
 */
export const REAPPEAR_HOLD_MS = 60_000;
/**
 * A trip whose bus left because its route ended or was lost waits this long on the same graph
 * (wall ms): the matcher's answers are the same on one graph, so a bus put again while its reference
 * is still before that place ends there again. Why 180 s and not the whole graph (the second
 * version): a player standing still keeps one graph for good, and the trip never came back even
 * once its reference had gone on past the loss. In 180 s a reference moves about 600 m at 3.4 m/s,
 * past the 300 m the spawn looks ahead from anywhere within 450 m of the loss; a place still before
 * it is refused by that look ahead anyway.
 */
export const REAPPEAR_ROUTE_HOLD_MS = 180_000;
/** Put back on its reference when this far from it (m) and neither place is in view (design §3.2). */
export const REPLACE_M = 250;
/** A full fleet makes room for a candidate this much nearer (m) than its farthest bus out of view. */
export const EVICT_GAIN_M = 100;

/** What leave() and the rest need of a bus on the road. */
export type FleetBus = {
  /** Distance from the focus (m). */
  distM: number;
  /** In the camera's view. */
  seen: boolean;
  /** Its trip was lost (no entry follows it): it runs on and leaves out of view. */
  detached: boolean;
  /** The pilot's route ends ahead: lost (the matcher), terminus or edge, or it stands at its last stop. */
  lost: boolean;
  ended: boolean;
  finished: boolean;
  /** Standing still (slower than 0.2 m/s): a bus whose route ended leaves only once it stands there. */
  standing: boolean;
  /** Still driven by the traffic (false: lost when the graph was swapped). */
  alive: boolean;
};

export type LeaveReason =
  | "graph"
  | "far"
  | "out_of_sight"
  | "terminus"
  | "route_lost"
  | "route_end"
  | "detached"
  | "replaced"
  | "cap";

/**
 * Why a bus leaves now (null: it stays). Never in view but for `graph` (the traffic has dropped it
 * already) and `far` (600 m: the traffic's own FAR, where nothing is drawn sharply).
 */
export function leaveReason(bus: FleetBus): LeaveReason | null {
  if (!bus.alive) return "graph";
  if (bus.distM > LEAVE_FAR_M) return "far";
  if (bus.seen) return null;
  if (bus.distM > LEAVE_UNSEEN_M) return "out_of_sight";
  const isNear = bus.distM < LEAVE_NEAR_M;
  if (isNear) return null;
  if (bus.finished) return "terminus";
  if (bus.lost) return "route_lost";
  // `ended` is seen as soon as the look ahead reaches the last road: it drives there first.
  if (bus.ended && bus.standing) return "route_end";
  if (bus.detached) return "detached";
  return null;
}

/**
 * What keeps a trip from a new bus after its bus left (Transit keeps one per trip id): a time, and
 * a longer one on the graph its route ended on.
 */
export type ReappearBar = { untilMs: number; graph: object | null; graphUntilMs: number };

/** The bar for a trip whose bus left for `reason` at wall time `wallMs` on `graph` (null: none). */
export function reappearBar(reason: LeaveReason, wallMs: number, graph: object | null): ReappearBar | null {
  // Put back on its reference at once (replaced), or making room (cap): the trip may come back.
  const isFree = reason === "replaced" || reason === "cap";
  if (isFree) return null;
  const isRouteEnd = reason === "route_end" || reason === "route_lost";
  return {
    untilMs: wallMs + REAPPEAR_HOLD_MS,
    graph: isRouteEnd ? graph : null,
    graphUntilMs: isRouteEnd ? wallMs + REAPPEAR_ROUTE_HOLD_MS : 0,
  };
}

/** Whether a bar still holds at wall time `wallMs` on `graph`. */
export function isBarred(bar: ReappearBar | undefined, wallMs: number, graph: object | null): boolean {
  if (!bar) return false;
  const isSameGraph = bar.graph !== null && bar.graph === graph;
  return wallMs < bar.untilMs || (isSameGraph && wallMs < bar.graphUntilMs);
}

/** Whether to put a bus back on its reference: `errorM` beyond REPLACE_M and neither place in view. */
export function shouldReplace(errorM: number | null, isBusSeen: boolean, isReferenceSeen: boolean): boolean {
  const isFar = errorM !== null && Math.abs(errorM) > REPLACE_M;
  return isFar && !isBusSeen && !isReferenceSeen;
}

/**
 * Which bus gives way to a candidate `candidateM` from the focus when the fleet is at `cap`: the
 * farthest bus out of view, if the candidate is at least EVICT_GAIN_M nearer (index into `buses`;
 * null: none, or room left). The detached count: they are on the road until out of view, so a fleet
 * that took new trips past them would run over the cap at every hour's turn at 60× (knowledge/
 * transit-buses.md: 45–65 % of the buses are detached each time).
 */
export function evictFor(
  buses: ReadonlyArray<Pick<FleetBus, "distM" | "seen">>,
  cap: number,
  candidateM: number,
): number | null {
  const hasRoom = buses.length < cap;
  if (hasRoom) return null;
  let farthest = -1;
  for (let i = 0; i < buses.length; i++) {
    const bus = buses[i];
    if (bus.seen) continue;
    const isFarther = farthest < 0 || bus.distM > buses[farthest].distM;
    if (isFarther) farthest = i;
  }
  if (farthest < 0) return null;
  const isWorth = candidateM + EVICT_GAIN_M <= buses[farthest].distM;
  return isWorth ? farthest : null;
}

/**
 * The buses to hand TransitLedger.reassign, and those that keep their trip without it: a bus whose
 * own entry is still there with no reference (`m` null, a stretch too fast for the timetable) would
 * be detached by reassign (it pairs only references), though nothing about its trip changed.
 */
export function splitForReassign(
  shown: readonly ShownBus[],
  entries: ReadonlyMap<string, LedgerEntry>,
): { held: ShownBus[]; asked: ShownBus[] } {
  const held: ShownBus[] = [];
  const asked: ShownBus[] = [];
  for (const bus of shown) {
    const own = entries.get(bus.id);
    const isHeld = own !== undefined && own.m === null && own.pattern === bus.pattern;
    if (isHeld) held.push(bus);
    else asked.push(bus);
  }
  return { held, asked };
}
