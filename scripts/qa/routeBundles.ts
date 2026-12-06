import type { DeckRoute } from "./deckRoutes.ts";
import { routeGameSeconds } from "./districtRoutes.ts";

/**
 * A generated table's drives cut into bundles that each fit one lock of the measuring machine (25 min,
 * knowledge「P2.7 R1-5 PR A」手順 0), their order for that (packRoutes), and the round's estimate in
 * real time (the user's line: about 11 h, 2026-11-29). Pure. drive-deck.ts `--budget-min` cuts with
 * the same rule as cutLikeDriveDeck.
 */

/** A route driven on a page already open: the game's 移動 there, settle, place twice, blocker (s; 手順 0: 9.1–31.9, mean 21.6). */
export const MOVE_S = 21.6;
/** A new page to settled, with the lock and the dev server (s; the re-trial of 2026-11-28: about 35, the boot alone 30–31). */
export const OPEN_S = 35;
/** A page is opened again after this many routes (手順 0: the heap stayed 201–704 MB over 8; the coordinator's N). */
export const REOPEN_EVERY = 10;
/**
 * Real seconds per game second while driving a cruise or a wall route: 1.25 on the shared machine
 * (the re-trial of 2026-11-28, weighted by game time over 6 routes, 1.07–1.47; 手順 0 had 0.92–1.03 on
 * a quieter one).
 */
export const WALL_PER_GAME = 1.25;
/**
 * Real seconds per `advance(1)` (60 frames): an autopilot route's limit counts these, not game
 * seconds (drive-deck.ts driveAuto), and a frame under the 50 ms cap (MAX_FRAME_S) takes about that
 * long while it draws (手順 0: advance(10) 26–29 s). Its worst case is limit × this.
 */
export const WALL_PER_ADVANCE_S = 2.9;

/** A route's worst real time on a page already open (s): its whole limit (drive-deck.ts --budget-min). */
export const routeWorstSeconds = (r: DeckRoute) =>
  r.seconds * (r.kind === "auto" ? WALL_PER_ADVANCE_S : WALL_PER_GAME) + MOVE_S;

/**
 * Real seconds per game second on the autopilot (R1-1b's auto-shibakoen-shiodome: 210–233 s of game
 * time in 345–375 s with 58 s of opening, about 1.4): the traffic and the planner cost more frames.
 */
export const AUTO_WALL_PER_GAME = 1.4;

/** A route's real time on a page already open (s). */
export const routeWallSeconds = (r: DeckRoute) =>
  routeGameSeconds(r) * (r.kind === "auto" ? AUTO_WALL_PER_GAME : WALL_PER_GAME) + MOVE_S;

/** The budget a bundle is cut to (min): `just check-district-drive`'s default, 5 min under the 25 min lock. */
export const BUDGET_MIN = 20;

type Bundle = { ids: string[]; seconds: number; over: boolean };

/**
 * The routes cut in order as drive-deck.ts `--budget-min` cuts them: a route starts only while the
 * real time spent and its worst case (and a page opened again) fit the budget; the first of a
 * bundle always starts. `seconds` is the bundle's expected real time. `over`: a bundle whose first
 * route alone is worse than the budget.
 */
export function cutLikeDriveDeck(routes: readonly DeckRoute[], budgetS: number): Bundle[] {
  const out: Bundle[] = [];
  let cur: Bundle | null = null;
  for (const r of routes) {
    const n = cur?.ids.length ?? 0;
    const reopen = n > 0 && n % REOPEN_EVERY === 0 ? OPEN_S : 0;
    const isOver = cur !== null && cur.seconds + routeWorstSeconds(r) + reopen > budgetS;
    if (cur === null || isOver) {
      if (cur) out.push(cur);
      cur = { ids: [], seconds: OPEN_S, over: routeWorstSeconds(r) + OPEN_S > budgetS };
    }
    cur.ids.push(r.id);
    cur.seconds += routeWallSeconds(r) + (cur.ids.length > 1 ? reopen : 0);
  }
  if (cur) out.push(cur);
  return out.map((b) => ({ ...b, seconds: Math.round(b.seconds) }));
}

/**
 * The routes in an order that cuts into few bundles: first fit by worst case, the worst first. A
 * route goes into the first bundle where the time expected so far and its own worst case fit the
 * budget (the rule cutLikeDriveDeck and drive-deck.ts cut by), so a bundle starts with its long
 * routes (a main line's 12 km piece, an autopilot route) and is filled with the short ones.
 * Why not the table's own order (as first): an autopilot route's worst case (240 advance(1) calls,
 * 11.6 min) or a long main piece came after a bundle's first routes and cut it short, 4.4 routes a
 * bundle on central. Ties keep the table's order (the same table from the same data).
 */
export function packRoutes(routes: readonly DeckRoute[], budgetS: number): DeckRoute[] {
  const order = routes
    .map((r, i) => ({ r, i, worst: routeWorstSeconds(r) }))
    .toSorted((a, b) => b.worst - a.worst || a.i - b.i);
  const bins: Array<{ routes: DeckRoute[]; seconds: number }> = [];
  for (const { r, worst } of order) {
    const fits = (b: { routes: DeckRoute[]; seconds: number }) => {
      const reopen = b.routes.length > 0 && b.routes.length % REOPEN_EVERY === 0 ? OPEN_S : 0;
      return b.seconds + worst + reopen <= budgetS;
    };
    const bin = bins.find(fits);
    const target = bin ?? { routes: [], seconds: OPEN_S };
    if (!bin) bins.push(target);
    const reopen = target.routes.length > 0 && target.routes.length % REOPEN_EVERY === 0 ? OPEN_S : 0;
    target.routes.push(r);
    target.seconds += routeWallSeconds(r) + reopen;
  }
  return bins.flatMap((b) => b.routes);
}

/** The round's estimate: game and real hours, and the bundles of BUDGET_MIN as drive-deck.ts cuts them. */
export function estimateRound(routes: readonly DeckRoute[]) {
  const game = routes.reduce((a, r) => a + routeGameSeconds(r), 0);
  const bundles = cutLikeDriveDeck(routes, BUDGET_MIN * 60);
  const wall = bundles.reduce((a, b) => a + b.seconds, 0);
  return {
    routes: routes.length,
    gameH: Math.round((game / 3600) * 100) / 100,
    wallH: Math.round((wall / 3600) * 100) / 100,
    bundles: bundles.length,
    overBudget: bundles.filter((b) => b.over).map((b) => b.ids[0]),
  };
}
