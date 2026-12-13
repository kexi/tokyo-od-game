/**
 * How long the car waits to be put on its street after スタート or a 移動 (main.ts needsStreetSpawn,
 * placeOnStreet): the start points are stations, plazas, towers and the browser's position, not
 * roads, so the car is held there until a street near it is in and it can stand in its lane.
 *
 * Before (until 2026-12-13) the search gave up 15 s after the start whatever the roads were doing,
 * and a start whose streets took longer to read and build (a slow machine or line, the 都市高速's
 * decks on by default since PR #221) left the car where the place itself was: on the plaza in front
 * of the station, in a park. The user asked for the start to be on a nearby road (2026-12-13), so
 * the search now runs on while the place's streets are still coming, and gives up only once they are
 * in and none was found within placeOnStreet's 1 km, or at the cap.
 */

/** The search goes on at least this long (ms), as before: the kerbs and the ground can come late. */
export const STREET_SEARCH_MS = 15_000;
/**
 * The search gives up at this (ms) even with the streets still coming: a road load that never ends
 * (a tile that fails again and again) must not hold the car for good. Assumed: 3 times the 20 s of
 * the loading screen (arrival.ts ARRIVAL_TIMEOUT_MS), well past the 17.7 s a start's paving once
 * took (knowledge/warp-arrival.md, review r2).
 */
export const STREET_SEARCH_CAP_MS = 60_000;

/** Why the search for a street gave up: none near with the streets in, or the cap with them not. */
export type StreetSearchEnd = "no_street" | "cap";

/**
 * Whether the street search ends now, `waitedMs` after it began, `streetsIn` whether the place's
 * streets and kerbs are in with nothing left in the road work (main.ts areStreetsIn): the reason it
 * gives up, or null to go on looking.
 */
export function streetSearchEnd(waitedMs: number, streetsIn: boolean): StreetSearchEnd | null {
  if (waitedMs > STREET_SEARCH_CAP_MS) return "cap";
  const isLongEnough = waitedMs > STREET_SEARCH_MS;
  if (isLongEnough && streetsIn) return "no_street";
  return null;
}
