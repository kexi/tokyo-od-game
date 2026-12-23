import { Vector3 } from "../gpu/math";
import { laneOfOffset } from "../world/laneChange";
import { isInForce, type LaneDirection, type LaneUse, type TurnRule } from "../world/regulations";
import type { GameClock } from "../world/ruleTime";
import { leftOf, type RoadGraph, type Segment } from "../world/roads";
import { log } from "../log";
import { drivePath, type Corner, type LanePlan } from "./drivePath";
import { bendsAlong, junctionTurns, type JunctionTurn } from "./junctionTurn";
import {
  allowsPedestrians,
  classOf,
  isDrivable as isRoutable,
  isExpressway,
  sourceOf,
} from "../world/roadClass";
import { branchLink, runOf, type LaneLink } from "../world/laneLinks";

/**
 * カーナビ: a legal route over the road graph around the player and turn-by-turn guidance
 * ("およそ 300 メートル先、右方向です"). Routes obey one-way streets and 通行禁止 (with their time
 * windows, days and exclusions, via RoadGraph.setClock) and 指定方向外進行禁止 in force, so
 * following the guidance never books a violation. The graph only covers the area around the player; a farther target is routed to
 * the reachable road closest to it, and the route is planned again as the graph moves along.
 */
export type Turn = "straight" | "slightLeft" | "left" | "slightRight" | "right" | "uturn";
export type Step = { seg: Segment; dir: 1 | -1 };
/**
 * A merge or diverge of the expressway the route takes (laneLinks.ts): its route distance (the
 * node), and the run the car is on before it (for the lane to take on the way there).
 */
export type RouteLink = LaneLink & { at: number; run: string | null; toRun: string | null };
/**
 * What an expressway maneuver is (the navi calls it in its own words): onto the expressway from a
 * street, off it by an exit ramp, or onto another main line at a branch (JCT). `name` is the
 * ramp's (OSM name, 「芝公園出口」) and `ref` the 路線記号 of the main line it leads to; never the
 * operator's name (the data has none, network.ts).
 */
export type XwManeuver = { kind: "enter" | "exit" | "branch"; name: string | null; ref: string | null };
/** A turn to announce: route distance of its node, the node, and the travel direction arriving. */
export type Maneuver = { at: number; turn: Turn; pos: Vector3; node: number; dir: Vector3; xw?: XwManeuver };
export type Route = {
  steps: Step[];
  maneuvers: Maneuver[];
  /**
   * The way to go, from the start position to the end. By car the driven path (drivePath): in the
   * lane and round each corner the way 第34条 has it; on foot the streets' centrelines.
   */
  points: Vector3[];
  /** Route distance at each point, measured along the centrelines (what `at` and maneuvers use). */
  cum: number[];
  /** Index into `steps` for each point (a junction point belongs to the step it leaves). */
  stepOf: number[];
  /** The lane planned at each point (all 0 on foot). */
  lanes: LanePlan[];
  /**
   * The turn at each junction as the 合図 check reads it (junctionTurn.ts), by route distance: what
   * the autopilot signals for, beside its maneuvers. Absent on a route written by hand.
   */
  turns?: JunctionTurn[];
  /** The rounded corners, by route distance. */
  corners: Corner[];
  /** レーン案内 for the 進行方向別通行区分 approaches on the route (car routes). */
  hints: LaneHint[];
  /** Route distance where each step starts, and the travel distance along its segment there. */
  stepStart: number[];
  stepEntry: number[];
  length: number;
  /** False when the target lies outside the graph and the route ends at the nearest road. */
  reachesTarget: boolean;
  /** The expressway's merges and diverges on the way (absent: none, or a route on foot). */
  links?: RouteLink[];
};

/** Turn class the law checks use (指定方向外進行禁止 masks): 1 left, 2 straight, 4 right. */
export function turnBit(tIn: Vector3, tOut: Vector3): number {
  const side = leftOf(tIn, 1).dot(tOut);
  return side > 0.57 ? 1 : side < -0.57 ? 4 : 2;
}

/** Finer class for guidance: the angle between the incoming and outgoing directions. */
export function classifyTurn(tIn: Vector3, tOut: Vector3): Turn {
  const angle = (Math.atan2(leftOf(tIn, 1).dot(tOut), tIn.dot(tOut)) * 180) / Math.PI; // + = left
  if (Math.abs(angle) > 150) return "uturn";
  if (angle > 50) return "left";
  if (angle > 22) return "slightLeft";
  if (angle < -50) return "right";
  if (angle < -22) return "slightRight";
  return "straight";
}

/**
 * レーン案内 at a junction on the route: the lanes of a 進行方向別通行区分 approach (left first),
 * which of them lead the route's way, and the way it goes there.
 */
export type LaneHint = {
  at: number;
  node: number;
  /** The approach (the step that arrives at the junction). */
  seg: Segment;
  dir: 1 | -1;
  lanes: LaneDirection[][];
  ok: boolean[];
  take: Turn;
};

/** Lane (0 = leftmost) a point is in on a designated approach of `n` lanes. */
export function laneIndex(graph: RoadGraph, seg: Segment, dir: 1 | -1, n: number, p: Vector3): number {
  const lane = laneOfOffset(seg, graph.nearestOn(seg, p).lateral * dir, n);
  return Math.max(0, Math.min(n - 1, lane));
}

const ACCEPTS: Record<Turn, LaneDirection[]> = {
  straight: ["through"],
  slightLeft: ["slight_left", "left", "through"],
  left: ["left", "slight_left"],
  slightRight: ["slight_right", "right", "through"],
  right: ["right", "slight_right"],
  uturn: ["reverse", "right"],
};

/** Whether a lane allowing `set` may be used to go `turn` (第35条第1項). */
export function laneAllows(set: LaneDirection[], turn: Turn): boolean {
  return set.some((d) => ACCEPTS[turn].includes(d));
}

/** The street centreline at route distance d (whatever the path does there). */
export function axisAt(route: Route, d: number): { pos: Vector3; dir: Vector3 } {
  let k = 0;
  while (k < route.stepStart.length - 1 && route.stepStart[k + 1] <= d) k++;
  const st = route.steps[k];
  const seg = st.seg;
  const travel = route.stepEntry[k] + (d - route.stepStart[k]);
  const s = Math.min(seg.length, Math.max(0, st.dir === 1 ? travel : seg.length - travel));
  let i = 1;
  while (i < seg.cum.length - 1 && seg.cum[i] < s) i++;
  const a = seg.pts[i - 1];
  const b = seg.pts[i];
  const t = (s - seg.cum[i - 1]) / Math.max(1e-6, seg.cum[i] - seg.cum[i - 1]);
  const dir = b.clone().sub(a).setY(0).normalize().multiplyScalar(st.dir);
  return { pos: a.clone().lerp(b, Math.min(1, Math.max(0, t))), dir };
}

/** The planned lane at route distance d, the offset interpolated between path points. */
export function laneAt(route: Route, d: number, hint = 1): LanePlan {
  let i = Math.max(1, Math.min(hint, route.cum.length - 1));
  while (i > 1 && route.cum[i - 1] > d) i--;
  while (i < route.cum.length - 1 && route.cum[i] < d) i++;
  const a = route.lanes[i - 1];
  const b = route.lanes[i];
  if (!a || !b) return a ?? b ?? { offset: 0, lane: 0, count: 1, corner: false };
  const t = Math.min(
    1,
    Math.max(0, (d - route.cum[i - 1]) / Math.max(1e-6, route.cum[i] - route.cum[i - 1])),
  );
  return { ...(t < 0.5 ? a : b), offset: a.offset + (b.offset - a.offset) * t, corner: a.corner || b.corner };
}

/** Lane hints along a route, for every designated approach it passes through. */
export function laneHints(route: Route, laneUse: readonly LaneUse[]): LaneHint[] {
  const byApproach = new Map(laneUse.map((u) => [`${u.seg.id}:${u.dir}`, u]));
  const hints: LaneHint[] = [];
  for (let k = 0; k < route.steps.length - 1; k++) {
    const step = route.steps[k];
    const use = byApproach.get(`${step.seg.id}:${step.dir}`);
    if (!use) continue;
    const at = route.stepStart[k + 1];
    // Directions well before and after the junction box (its short inner segments mislead).
    const arrive = axisAt(route, at)
      .pos.sub(axisAt(route, Math.max(0, at - 15)).pos)
      .setY(0);
    const leave = axisAt(route, Math.min(route.length, at + 25))
      .pos.sub(axisAt(route, at).pos)
      .setY(0);
    if (arrive.lengthSq() < 1e-6 || leave.lengthSq() < 1e-6) continue;
    const take = classifyTurn(arrive.normalize(), leave.normalize());
    const ok = use.lanes.map((set) => laneAllows(set, take));
    if (!ok.some(Boolean)) continue;
    hints.push({ at, node: use.node, seg: step.seg, dir: step.dir, lanes: use.lanes, ok, take });
  }
  return hints;
}

/**
 * The turns in Japanese, for text that is kept in Japanese (violation records, read back by Y's
 * posters and the AI). The panel and the voice use navPhrases.ts, in the language in force.
 */
export const TURN_WORDS: Record<Turn, string> = {
  straight: "直進",
  slightLeft: "斜め左方向",
  left: "左方向",
  slightRight: "斜め右方向",
  right: "右方向",
  uturn: "U ターン",
};

// Extra cost (metres) for turning: right turns wait for oncoming traffic in Japan.
const TURN_COST: Record<Turn, number> = {
  straight: 0,
  slightLeft: 4,
  left: 10,
  slightRight: 6,
  right: 25,
  uturn: 400,
};

const isDrivable = (seg: Segment) => isRoutable(seg.line, "navigation") && seg.line.width >= 3;
const isWalkable = (seg: Segment) => allowsPedestrians(seg.line);

/** Who the route is for: cars obey one-way streets, turn bans and closures; walkers do not. */
export type TravelMode = "car" | "walk";
const exitNode = (st: Step) => (st.dir === 1 ? st.seg.to : st.seg.from);
/** Travel direction at the end (or start) of a step. */
const tangent = (graph: RoadGraph, st: Step, atEnd: boolean) => {
  const s = atEnd === (st.dir === 1) ? Math.max(0, st.seg.length - 2) : Math.min(2, st.seg.length);
  return graph.sample(st.seg, s).dir.clone().multiplyScalar(st.dir);
};

/** Cost per metre of the expressway against a street's 1 (planRoute). */
const XW_COST = 0.6;

/** A street this much farther from the target than the closest one is a goal too (planRoute, m). */
const GOAL_BAND_M = 30;
/**
 * The widest reach planRoute asks the road cells for; past it, every street is projected (m). Why
 * not let the cells answer up to the index's own limit (nearestCandidates gives up only once the
 * cells to visit outnumber those it holds): a target kilometres off the loaded roads walked 25 +
 * 81 + 289 + 1,089 mostly empty cells by 512 m, against ~2,000 in the index, then projected every
 * street at 1,024 m all the same, and those plans came out 2–6 % slower than projecting everything
 * at once (review of the port of PR #12, a target 3.6 km off at 東京駅 and 吾妻橋). A target that
 * cannot have a street within this less GOAL_BAND_M (graph.distanceOutsideGround) skips the cells
 * too: with this cap alone, the 25 + 81 + 289 empty cells still left AutoDriver plans to such a
 * target at 吾妻橋 2.5–5.6 % slower than main's in three runs of three calls each (2026-12-07).
 */
const CELL_REACH_MAX_M = 256;
/** A route whose goal road passes this close to the target reaches it (Route.reachesTarget, m). */
const REACHED_TARGET_M = 40;
/** Times a car route is planned again round turns its lanes cannot reach (drivePath's `blocked`). */
const LANE_REPLANS = 8;

export function planRoute(
  graph: RoadGraph,
  /** `lane`: the car's lane there (0 = leftmost; drivePath's startLane), when known. */
  start: { seg: Segment; s: number; dir: 1 | -1; lane?: number },
  target: Vector3,
  clock: GameClock,
  turnRules: TurnRule[],
  mode: TravelMode = "car",
  /** 進行方向別通行区分, for the lanes of a car's path. */
  laneUse: readonly LaneUse[] = [],
  /**
   * Whether a goal the start cannot reach may give way to the nearest one it can (F2). False: null
   * as before 7c1, for a caller that tries other starts first (bestStart in drivingRoute.ts).
   */
  aimInReach = true,
): Route | null {
  const isWalk = mode === "walk";
  const usable = isWalk ? isWalkable : (seg: Segment) => isDrivable(seg) && !seg.closed;
  // Where the target meets the streets near it; the goal is the closest street (and any within
  // GOAL_BAND_M of it). The candidates (graph.projectionCandidates: every street within the reach)
  // come in reaches doubling from 64 m (every street past CELL_REACH_MAX_M) until the goals fit
  // inside one: then no street beyond it can be the closest or a goal, and proj holds all that
  // isGoal asks. Why not every street, as before: each plan projected all ~1,200–2,400 of them to
  // keep a handful of goals. Why not a ring for the closest and a pass for the band after it (the
  // October PR #12): the ring's cell margin (32 m) already held the band, so the streets the pass
  // added lay past it and were never goals.
  const proj = new Map<number, { s: number; dist: number }>();
  let nearest = Infinity;
  let isEveryStreetProjected = false;
  // Segments already offered to project, by id (ids are indices in graph.segments). Why not
  // proj.has: the unusable ones never enter proj, and a pass over every street looked each of the
  // ~2,000 up in the Map again.
  const offered = new Uint8Array(graph.segments.length);
  const project = (candidates: Iterable<Segment>) => {
    for (const seg of candidates) {
      const isOffered = offered[seg.id] === 1;
      if (isOffered) continue;
      offered[seg.id] = 1;
      if (!usable(seg)) continue;
      const p = graph.nearestOn(seg, target);
      proj.set(seg.id, { s: p.s, dist: p.dist });
      nearest = Math.min(nearest, p.dist);
    }
  };
  // Far off the streets (none can be within CELL_REACH_MAX_M − GOAL_BAND_M: the box round the ground
  // segments, the ones with cells), the reaches would walk empty cells and end in every street all
  // the same. The decks and tunnels are projected first: when the closest of them and its band lie
  // nearer than any street can be, no street is the closest or a goal, and the streets are skipped
  // (a target past the ground's edge beside a deck that runs on). Otherwise every segment.
  const groundOff = graph.distanceOutsideGround(target);
  const isOffStreets = groundOff + GOAL_BAND_M > CELL_REACH_MAX_M;
  if (isOffStreets) {
    project(graph.offGroundSegments());
    const isDeckBandClear = nearest + GOAL_BAND_M < groundOff;
    if (!isDeckBandClear) {
      project(graph.segments);
      isEveryStreetProjected = true;
    }
  } else {
    for (let reach = 64; ; reach *= 2) {
      const isPastCells = reach > CELL_REACH_MAX_M;
      const candidates = isPastCells ? graph.segments : graph.projectionCandidates(target, reach);
      project(candidates);
      isEveryStreetProjected = candidates === graph.segments;
      const hasGoals = nearest + GOAL_BAND_M <= reach || isEveryStreetProjected;
      if (hasGoals) break;
    }
  }
  if (!Number.isFinite(nearest)) return null;
  // When no route reaches that goal, the closest street the start can reach instead (and any within
  // 30 m of it; S6 PR 7c1, F2): the closest of all may be one the car cannot get to (an on-ramp of
  // the other carriageway), and a goal made of it alone left no route although the next one was
  // in reach (芝公園 → 汐留, 45068172:1 at 175 m against 24402125:0 at 224 m). Why not the reachable
  // ones always: a start on the wrong one of two decks sharing a slab (45021972 on 45021976's at
  // 浜崎橋) then got a route to its own far end, where before it failed and bestStart in drivingRoute.ts
  // tried the deck beside it.
  // Not for a target on the road map (a road within REACHED_TARGET_M) whose reachable roads all
  // stop short of it: that route would not reach the target, and a driver waits at its end for a
  // road map that has it already (AutoDriver never finishes, robotaxi.board() needs a route that
  // reaches); null there, as before 7c1 (review of 7c1).
  // The reachable streets are projected here, wherever they lie: the closest of them can be far past
  // the reach projected above. Only they can end a route, so the goals among them are all the
  // search can meet.
  const aimAtReachable = () => {
    const reached = reachableSegments(graph, start, usable, isWalk);
    if (!isEveryStreetProjected) project([...reached].map((id) => graph.segments[id]));
    let best = Infinity;
    for (const id of reached) best = Math.min(best, proj.get(id)?.dist ?? Infinity);
    const isOnMap = nearest < REACHED_TARGET_M;
    const isShort = isOnMap && best >= REACHED_TARGET_M;
    const isOther = Number.isFinite(best) && best > nearest && !isShort;
    if (isOther) nearest = best;
    return isOther;
  };
  const isGoal = (seg: Segment) => (proj.get(seg.id)?.dist ?? Infinity) <= nearest + GOAL_BAND_M;
  // Driving past the goal point costs nothing extra, but a street far from the target is worse.
  const goalCost = (st: Step, entered: number) => {
    const p = proj.get(st.seg.id);
    if (!p) return Infinity;
    const along = st.dir === 1 ? p.s - entered : entered - p.s;
    return along < 0 ? Infinity : along + p.dist * 2;
  };

  const key = (st: Step) => st.seg.id * 2 + (st.dir === 1 ? 1 : 0);
  const rulesAt = new Map<string, TurnRule[]>();
  for (const r of turnRules) {
    if (isWalk || !isInForce(r, clock)) continue;
    const k = `${r.node}:${r.approach.id}:${r.dir}`;
    rulesAt.set(k, [...(rulesAt.get(k) ?? []), r]);
  }
  const startStep: Step = { seg: start.seg, dir: start.dir };
  // By car: a route whose turn the lanes cannot reach without crossing a yellow lane line
  // (進路変更禁止, drivePath's `blocked`) is planned again without that turn, a few times at most.
  // Why not lanes in the search itself: the graph knows streets, not lanes; the stretches and the
  // room to change lanes are only known along a whole route.
  const bannedMoves = new Set<string>();
  let route: Route | null = null;
  for (let attempt = 0; attempt <= LANE_REPLANS; attempt++) {
    let steps = search(bannedMoves);
    const isRetry = !steps && attempt === 0 && aimInReach && aimAtReachable();
    if (isRetry) steps = search(bannedMoves);
    if (!steps) break;
    const endS = proj.get(steps[steps.length - 1].seg.id)?.s ?? 0;
    const centre = buildRoute(graph, steps, start.s, endS, nearest < REACHED_TARGET_M);
    if (isWalk) return centre;
    // The lanes and the curves through the corners (drivePath), with the レーン案内 they follow.
    const hints = laneHints(centre, laneUse);
    const { blocked, ...path } = drivePath(graph, centre, hints, start.lane ?? 0);
    route = { ...centre, ...path, hints };
    if (blocked.length === 0) break;
    const moves = blocked.flatMap((at) => {
      const i = centre.stepStart.findIndex((s0, k) => k > 0 && Math.abs(s0 - at) < 1e-6);
      return i > 0 ? [`${key(steps[i - 1])}>${key(steps[i])}`] : [];
    });
    const isLast = attempt === LANE_REPLANS || moves.every((m) => bannedMoves.has(m));
    log("route_lane_blocked", { turns: blocked.length, attempt, replanned: !isLast });
    if (isLast) break;
    for (const m of moves) bannedMoves.add(m);
  }
  return route;

  /** The cheapest legal step list to the goal (Dijkstra over street directions), or null. */
  function search(banned: ReadonlySet<string>): Step[] | null {
    // Step key → cost at its exit node, and the step before, in arrays indexed by the key: segment
    // ids are their indices in graph.segments, so the keys are dense. Why not Maps (as before):
    // they hash every key on each look-up for the same answer.
    const best = new Float64Array(graph.segments.length * 2).fill(Infinity);
    const prev: Array<Step | undefined> = [];
    // Goal entries carry the step they were reached from: the same street can be both a goal
    // (stop part-way along it) and a through street with a different best predecessor.
    type Entry = { cost: number; step: Step; goal: boolean; from: Step | null };
    const open: Entry[] = [];
    const push = (cost: number, step: Step, goal: boolean, from: Step | null = null) => {
      open.push({ cost, step, goal, from });
      // Small graphs (~1,200 segments): a sorted insert keeps the code short and fast enough.
      for (let i = open.length - 1; i > 0 && open[i].cost > open[i - 1].cost; i--) {
        [open[i], open[i - 1]] = [open[i - 1], open[i]];
      }
    };
    const remaining = start.dir === 1 ? start.seg.length - start.s : start.s;
    best[key(startStep)] = remaining;
    push(remaining, startStep, false);
    if (isGoal(start.seg)) {
      const c = goalCost(startStep, start.s);
      if (Number.isFinite(c)) push(c, startStep, true);
    }

    let goal: Entry | null = null;
    while (open.length) {
      const entry = open.pop() as Entry;
      const { cost, step } = entry;
      if (entry.goal) {
        goal = entry;
        break;
      }
      if (cost > best[key(step)]) continue;
      const node = exitNode(step);
      const ids = graph.nodes.get(node) ?? [];
      const tIn = tangent(graph, step, true);
      const bans = rulesAt.get(`${node}:${step.seg.id}:${step.dir}`) ?? [];
      for (const id of ids) {
        const seg = graph.segments[id];
        if (!usable(seg)) continue; // incl. 通行禁止 in force (車両通行止め, 歩行者用道路 …) for cars
        const dir: 1 | -1 = seg.from === node ? 1 : -1;
        if (seg === step.seg && ids.length > 1) continue; // U-turn only at a dead end
        if (!isWalk && seg.oneway !== 0 && seg.oneway !== dir) continue;
        const next: Step = { seg, dir };
        const tOut = tangent(graph, next, false);
        if (bans.some((r) => !(r.mask & turnBit(tIn, tOut)))) continue;
        if (banned.has(`${key(step)}>${key(next)}`)) continue;
        const turn = classifyTurn(tIn, tOut);
        // Drivers: narrow streets are slower, prefer the main roads like a real navigator.
        // Walkers: the shortest way, with a little extra for each road to cross.
        // The expressway (OSM decks and ramps) is quicker than the streets it bypasses: no
        // signals, 50–60 km/h. Why a factor and not travel time: the streets' costs are lengths
        // (with their own factors) and a time cost would re-weigh every street route.
        const isXw = !isWalk && isExpressway(seg.line) && sourceOf(seg.line) === "osm";
        const slow = isXw ? XW_COST : !isWalk && seg.line.width < 5.5 ? 1.4 : 1;
        const base = cost + (isWalk ? (turn === "straight" ? 0 : 3) : TURN_COST[turn]);
        const through = base + seg.length * slow;
        if (through < best[key(next)]) {
          best[key(next)] = through;
          prev[key(next)] = step;
          push(through, next, false);
        }
        if (isGoal(seg)) {
          const g = goalCost(next, dir === 1 ? 0 : seg.length);
          if (Number.isFinite(g)) push(base + g * slow, next, true, step);
        }
      }
    }
    if (!goal) return null;

    const steps: Step[] = [goal.step];
    let cur = goal.from;
    for (let guard = 0; cur && guard < graph.segments.length * 2; guard++) {
      steps.unshift(cur);
      if (key(cur) === key(startStep)) break;
      cur = prev[key(cur)] ?? null;
    }
    return steps;
  }
}

/**
 * The ids of the segments a route from `start` can enter (start's own included): the graph walked
 * once from its direction, by `usable` segments and, by car, with each one-way's direction. Turn
 * restrictions are left to the search (a street reached only through a banned turn is still a goal
 * candidate, as every street was before). Why not the search itself: it stops at the first goal,
 * and the goal set must be known before it starts.
 */
function reachableSegments(
  graph: RoadGraph,
  start: { seg: Segment; dir: 1 | -1 },
  usable: (seg: Segment) => boolean,
  isWalk: boolean,
): Set<number> {
  const reached = new Set<number>([start.seg.id]);
  const seen = new Set<number>();
  const keyOf = (st: Step) => st.seg.id * 2 + (st.dir === 1 ? 1 : 0);
  const queue: Step[] = [{ seg: start.seg, dir: start.dir }];
  seen.add(keyOf(queue[0]));
  while (queue.length > 0) {
    const step = queue.pop()!;
    const node = exitNode(step);
    for (const id of graph.nodes.get(node) ?? []) {
      const seg = graph.segments[id];
      if (!usable(seg)) continue;
      const dir: 1 | -1 = seg.from === node ? 1 : -1;
      const isAgainstOneway = !isWalk && seg.oneway !== 0 && seg.oneway !== dir;
      if (isAgainstOneway) continue;
      const next: Step = { seg, dir };
      const key = keyOf(next);
      if (seen.has(key)) continue;
      seen.add(key);
      reached.add(seg.id);
      queue.push(next);
    }
  }
  return reached;
}

/**
 * Centreline polyline and maneuvers for a step list starting at `startS` and ending at `endS`:
 * every vertex of the streets plus points at most 5 m apart, so route distances are exact.
 */
function buildRoute(
  graph: RoadGraph,
  steps: Step[],
  startS: number,
  endS: number,
  reachesTarget: boolean,
): Route {
  const points: Vector3[] = [];
  const cum: number[] = [];
  const stepOf: number[] = [];
  const stepEntry: number[] = [];
  const stepStart: number[] = [];
  const maneuvers: Maneuver[] = [];
  let travelled = 0;
  steps.forEach((st, i) => {
    const isFirst = i === 0;
    const isLast = i === steps.length - 1;
    const entry = st.dir === 1 ? 0 : st.seg.length;
    const exit = st.dir === 1 ? st.seg.length : 0;
    const from = isFirst ? startS : entry;
    const to = isLast ? endS : exit;
    stepStart.push(travelled);
    stepEntry.push(st.dir === 1 ? from : st.seg.length - from);
    // Distances along the segment to sample: both ends, the vertices between, every ≤ 5 m.
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const marks = [lo, ...st.seg.cum.filter((c) => c > lo + 1e-6 && c < hi - 1e-6), hi];
    const ss: number[] = [];
    marks.forEach((m, k) => {
      if (k > 0) {
        const gap = m - marks[k - 1];
        const n = Math.ceil(gap / 5);
        for (let q = 1; q < n; q++) ss.push(marks[k - 1] + (gap * q) / n);
      }
      ss.push(m);
    });
    if (from > to) ss.reverse();
    // The junction point was the previous step's last point.
    ss.forEach((s, k) => {
      if (points.length && k === 0) return;
      points.push(graph.sample(st.seg, s).pos.clone());
      cum.push(travelled + Math.abs(s - from));
      stepOf.push(i);
    });
    travelled += Math.abs(to - from);
  });
  // Turns at each node between steps.
  for (let i = 1; i < steps.length; i++) {
    const tIn = tangent(graph, steps[i - 1], true);
    const turn = classifyTurn(tIn, tangent(graph, steps[i], false));
    const node = exitNode(steps[i - 1]);
    const atNode = steps[i].dir === 1 ? steps[i].seg.pts[0] : steps[i].seg.pts[steps[i].seg.pts.length - 1];
    const isJunction = (graph.nodes.get(node)?.length ?? 0) >= 3;
    if (turn !== "straight" && (isJunction || turn === "uturn")) {
      maneuvers.push({ at: stepStart[i], turn, pos: atNode.clone(), node, dir: tIn });
    }
  }
  const links: RouteLink[] = [];
  for (let i = 1; i < steps.length; i++) {
    const link = branchLink(graph.laneLinks, steps[i - 1].seg.id, steps[i].seg.id);
    if (link)
      links.push({ ...link, at: stepStart[i], run: runOf(steps[i - 1].seg), toRun: runOf(steps[i].seg) });
  }
  addExpresswayManeuvers(graph, steps, stepStart, links, maneuvers);
  const turns = junctionTurns(bendsAlong(graph, steps)).map((t) => ({ ...t, at: t.at - stepEntry[0] }));
  return {
    steps,
    maneuvers,
    turns,
    points,
    cum,
    stepOf,
    ...(links.length > 0 ? { links } : {}),
    lanes: points.map(() => ({ offset: 0, lane: 0, count: 1, corner: false })),
    corners: [],
    hints: [],
    stepStart,
    stepEntry,
    length: travelled,
    reachesTarget,
  };
}

const isOsmExpressway = (seg: Segment) => isExpressway(seg.line) && sourceOf(seg.line) === "osm";
/** Whether the route from step `from` reaches a main line before it leaves the expressway. */
const leadsToMainLine = (steps: readonly Step[], from: number): boolean => {
  for (let k = from; k < steps.length; k++) {
    const seg = steps[k].seg;
    if (!isOsmExpressway(seg)) return false;
    if (classOf(seg.line) === "expressway") return true;
  }
  return false;
};
/** The 路線記号 of the first main line from step `from` on (the one an entrance leads to). */
const refAhead = (steps: readonly Step[], from: number): string | null =>
  steps.slice(from).find((st) => st.seg.line.ref !== undefined)?.seg.line.ref ?? null;

/**
 * The expressway's maneuvers on a route, in order with the turns: where it leaves a street for an
 * entrance ramp (`enter`), and each diverge it takes, onto an exit ramp (`exit`) or another main line
 * (`branch`). A diverge is a slight turn to its side; an entrance takes the turn at the street
 * junction when there is one (the maneuver already there gets the expressway's words).
 */
function addExpresswayManeuvers(
  graph: RoadGraph,
  steps: readonly Step[],
  stepStart: readonly number[],
  links: readonly RouteLink[],
  maneuvers: Maneuver[],
): void {
  const add = (i: number, turn: Turn, xw: XwManeuver) => {
    const existing = maneuvers.find((m) => Math.abs(m.at - stepStart[i]) < 1e-6);
    if (existing) {
      existing.xw = xw;
      return;
    }
    const st = steps[i];
    const atNode = st.dir === 1 ? st.seg.pts[0] : st.seg.pts[st.seg.pts.length - 1];
    const node = exitNode(steps[i - 1]);
    maneuvers.push({
      at: stepStart[i],
      turn,
      pos: atNode.clone(),
      node,
      dir: tangent(graph, steps[i - 1], true),
    });
    maneuvers[maneuvers.length - 1].xw = xw;
  };
  for (let i = 1; i < steps.length; i++) {
    const isEntering = !isOsmExpressway(steps[i - 1].seg) && isOsmExpressway(steps[i].seg);
    if (!isEntering) continue;
    // The entrance ramp's own name: its steps up to the main line (not an exit's further on).
    const firstMain = steps.findIndex((st, k) => k >= i && classOf(st.seg.line) === "expressway");
    const rampSteps = steps.slice(i, firstMain < 0 ? undefined : firstMain);
    const ramp = rampSteps.find((st) => st.seg.line.name !== undefined)?.seg.line.name ?? null;
    const turn = classifyTurn(tangent(graph, steps[i - 1], true), tangent(graph, steps[i], false));
    add(i, turn, { kind: "enter", name: ramp, ref: refAhead(steps, i) });
  }
  for (const link of links) {
    if (link.kind !== "diverge") continue;
    const i = stepStart.findIndex((s, k) => k > 0 && Math.abs(s - link.at) < 1e-6);
    if (i <= 0) continue;
    const to = steps[i].seg;
    // An exit leads off the expressway; a JCT branch onto another main line, by a connecting ramp
    // or directly: told by where the route goes after it, not by the class of the road it takes.
    const isExit = !leadsToMainLine(steps, i);
    const turn: Turn = link.side === "right" ? "slightRight" : "slightLeft";
    const name = isExit ? (to.line.name ?? null) : null;
    add(i, turn, { kind: isExit ? "exit" : "branch", name, ref: isExit ? null : refAhead(steps, i) });
  }
  maneuvers.sort((a, b) => a.at - b.at);
}

/** Distance along the route of the point nearest to p, searching around the last known index. */
export function progressOn(route: Route, p: Vector3, hint = 0): { at: number; off: number; index: number } {
  let best = { at: 0, off: Infinity, index: hint };
  const lo = Math.max(1, hint - 20);
  const hi = Math.min(route.points.length - 1, hint + 60);
  for (let i = lo; i <= hi; i++) {
    const a = route.points[i - 1];
    const b = route.points[i];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const len2 = abx * abx + abz * abz;
    const t = len2 < 1e-9 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * abx + (p.z - a.z) * abz) / len2));
    const off = Math.hypot(a.x + abx * t - p.x, a.z + abz * t - p.z);
    // Route distance, not length along the path: they differ in the lane and on the curves.
    if (off < best.off)
      best = { at: route.cum[i - 1] + (route.cum[i] - route.cum[i - 1]) * t, off, index: i };
  }
  return best;
}
