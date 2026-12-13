import { Vector3 } from "../gpu";
import { laneOfPoint } from "../world/laneChange";
import { isInForce, type LaneUse, type TurnRule } from "../world/regulations";
import { isDrivable as isRoutable } from "../world/roadClass";
import type { RoadGraph, Segment } from "../world/roads";
import { inForce, type GameClock } from "../world/ruleTime";
import { planRoute, type Route } from "./navigation";

/**
 * What choosing a car's route reads: the graph, the rules in force and the clock. Nothing of the
 * car's physics, drawing or driver state, so the route worker (drivingRoute.worker.ts) runs it on a
 * restored snapshot and the page on the live graph, with the same answer.
 */
export type RouteWorld = {
  graph: RoadGraph;
  turnRules: TurnRule[];
  clock: GameClock;
  laneUse?: readonly LaneUse[];
};
export type RouteStart = { seg: Segment; s: number; dir: 1 | -1 };

/** A 転回 at the start costs this much route (m) when choosing which way to go. */
export const TURN_ROUND_COST = 60;
const isDrivable = (seg: Segment) => isRoutable(seg.line, "autopilot") && seg.line.width >= 3;

/** 転回禁止 (JARTIC 51) in force on a street (第25条の2第2項). */
export function isUturnBanned(seg: Segment, clock: GameClock): boolean {
  return seg.rules.some((r) => r.code === 51 && inForce(r.time, clock));
}

/**
 * The route a car at `position` facing `yaw` drives to `target`: from `from` when the caller names
 * the street, otherwise from the street bestStart picks. Pure: it reads the world and changes
 * nothing, which is what lets the worker answer for the page (drivingRouteData.ts).
 */
export function drivingRoute(
  world: RouteWorld,
  position: Vector3,
  yaw: number,
  target: Vector3,
  from?: RouteStart,
): Route | null {
  const hasStart = from !== undefined;
  if (hasStart) return routeFrom(world, position, target, from);
  return bestStart(world, position, yaw, target);
}

function routeFrom(
  world: RouteWorld,
  position: Vector3,
  target: Vector3,
  start: RouteStart,
  aimInReach = true,
) {
  // From the lane the car is in: on a 進路変更禁止 stretch the route must keep to it (drivePath).
  const leftOfTravel = world.graph.nearestOn(start.seg, position).lateral * start.dir;
  const lane = laneOfPoint(start.seg, leftOfTravel) ?? 0;
  return planRoute(
    world.graph,
    { ...start, lane },
    target,
    world.clock,
    world.turnRules,
    "car",
    world.laneUse,
    aimInReach,
  );
}

/**
 * The street to start from. First the old way: the street the car stands on, the way it faces
 * (legal there). Failing that — on a pavement or a plaza, facing the wrong way on a one-way
 * street, on a street that leads nowhere — every open street within 25 m (60 m, 120 m from a
 * plaza), each legal way, scored by the route's length plus how far off the carriageway the car
 * is (×3) plus turning round (TURN_ROUND_COST, never where 転回禁止 is in force); the best few are
 * planned and the cheapest kept. The manoeuvre into the lane follows (AutoDriver.offLane). All of
 * that first towards the road nearest the target; only when no start has a route there, towards the
 * nearest one each start can reach (planRoute's aimInReach, S6 PR 7c1, F2). Why that order: where
 * two decks share a slab the car is located on either (45021972 on 45021976's at 浜崎橋), and the
 * wrong one reaches only its own far end; aimed at what it reaches first, it won over the right
 * deck beside it and the car followed it off its route.
 */
function bestStart(world: RouteWorld, position: Vector3, yaw: number, target: Vector3): Route | null {
  return (
    startTowards(world, position, yaw, target, false) ?? startTowards(world, position, yaw, target, true)
  );
}

/** bestStart's search, the routes aimed at the road nearest the target or (aimInReach) at what each start reaches. */
function startTowards(
  world: RouteWorld,
  here: Vector3,
  yaw: number,
  target: Vector3,
  aimInReach: boolean,
): Route | null {
  const graph = world.graph;
  const heading = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  // The deck the car is on when it is up on one, else the street (as nearest always answered).
  const hit = graph.locate(here, 25, isDrivable);
  const hasHit = hit !== null;
  if (hasHit) {
    const facing: 1 | -1 = hit.dir.dot(heading) >= 0 ? 1 : -1;
    const isOnIt = Math.abs(hit.lateral) < hit.seg.line.width / 2 + 0.5;
    const isLegal = hit.seg.oneway === 0 || hit.seg.oneway === facing;
    const isFacing = Math.abs(hit.dir.dot(heading)) > 0.7;
    const isStartable = isOnIt && isLegal && isFacing && !hit.seg.closed;
    const route = isStartable
      ? routeFrom(world, here, target, { seg: hit.seg, s: hit.s, dir: facing }, aimInReach)
      : null;
    const hasRoute = route !== null;
    if (hasRoute) return route;
  }
  for (const radius of [25, 60, 120]) {
    type Start = RouteStart & { extra: number };
    const starts: Start[] = [];
    for (const seg of graph.segments) {
      const isUsable = isDrivable(seg) && !seg.closed;
      if (!isUsable) continue;
      const q = graph.nearestOn(seg, here);
      const isBeyondRadius = q.dist > radius;
      if (isBeyondRadius) continue;
      const along = graph.sample(seg, q.s).dir.dot(heading);
      const off = Math.max(0, q.dist - seg.line.width / 2);
      const ways: Array<1 | -1> = seg.oneway !== 0 ? [seg.oneway] : [1, -1];
      for (const dir of ways) {
        const isTurnRound = along * dir < -0.3;
        const isBanned = isTurnRound && off === 0 && isUturnBanned(seg, world.clock);
        if (isBanned) continue;
        const turn = ((1 - along * dir) / 2) * TURN_ROUND_COST;
        starts.push({ seg, s: q.s, dir, extra: off * 3 + turn });
      }
    }
    let best: { route: Route; cost: number } | null = null;
    for (const st of starts.toSorted((a, b) => a.extra - b.extra).slice(0, 6)) {
      const route = routeFrom(world, here, target, st, aimInReach);
      const hasRoute = route !== null;
      if (!hasRoute) continue;
      // Dead-end U-turns on the way are manoeuvres too.
      const uturns = route.maneuvers.filter((m) => m.turn === "uturn").length;
      const cost = route.length + st.extra + uturns * 100;
      const isBetter = best === null || cost < best.cost;
      if (isBetter) best = { route, cost };
    }
    const found = best;
    const hasBest = found !== null;
    if (hasBest) return found.route;
  }
  return null;
}

/**
 * The parts of the world that change a route: each street's direction, closure, lanes, 進路変更禁止
 * and 転回禁止 in force, and the turn and lane rules. A reply planned under another state is stale.
 * Why not compare the clock: its fractional minutes move every frame, and a reply would never be
 * taken while the rules it was planned under still hold.
 */
export function routingState(world: RouteWorld): string {
  const state: Array<number | boolean | string> = [];
  for (const seg of world.graph.segments) {
    state.push(seg.oneway, seg.closed, seg.lanes, seg.noLaneChange, seg.line.width, seg.line.kind);
    state.push(isUturnBanned(seg, world.clock));
  }
  for (const rule of world.turnRules)
    state.push(rule.node, rule.approach.id, rule.dir, rule.mask, isInForce(rule, world.clock));
  for (const rule of world.laneUse ?? [])
    state.push(rule.node, rule.seg.id, rule.dir, JSON.stringify(rule.lanes));
  return JSON.stringify(state);
}
