/**
 * The roads the far traffic's lights run along (farLights.ts): public/data/farlights/roads.json,
 * written by scripts/far-roads.ts (`just make-far-roads`) from the route tiles (which streets are
 * 国道・主要地方道) and the lane tiles (lanes, one-way, layer), both OSM extracts already in
 * public/data. This module is the file's format, shared by the writer and the game.
 *
 * Why a file of its own and not the two tile sets at run time: 8 km around the player are some 70
 * tiles of each (about 3 MB), to be joined, chained and thinned on the page; this is one file.
 */

/** Degrees per unit of a stored coordinate (about 1 m, as the tiles it comes from). */
export const FAR_ROAD_UNIT = 1e-5;
export const FAR_ROADS_VERSION = 1;

/** From vertex `at` on: the lanes along the coordinates and against them, and the OSM layer. */
export type FarRoadSection = { at: number; forward: number; backward: number; layer: number };

/** One road: OSM ways joined end to end. A one-way road's coordinates run the way it is driven. */
export type FarRoad = {
  /** 0 一般国道, 1 主要地方道, 2 一般都道府県道 (guidePlan.ts RoadClass). */
  cls: number;
  oneway: boolean;
  /** lon, lat, … (degrees). */
  coords: number[];
  /** In order of `at`, the first at 0. */
  sections: FarRoadSection[];
};

/** [class, one-way 1/0, [lon, lat, Δlon, Δlat, …] (FAR_ROAD_UNIT), [at, forward, backward, layer, …]] */
export type FarRoadRow = [number, 0 | 1, number[], number[]];
export type FarRoadsFile = { version: number; roads: FarRoadRow[] };

const SECTION_STRIDE = 4;

export function encodeFarRoad(road: FarRoad): FarRoadRow {
  const units = road.coords.map((v) => Math.round(v / FAR_ROAD_UNIT));
  const deltas = units.map((v, i) => (i < 2 ? v : v - units[i - 2]));
  const sections = road.sections.flatMap((s) => [s.at, s.forward, s.backward, s.layer]);
  return [road.cls, road.oneway ? 1 : 0, deltas, sections];
}

export function decodeFarRoad([cls, oneway, deltas, flat]: FarRoadRow): FarRoad {
  const units: number[] = [];
  for (const [i, v] of deltas.entries()) units.push(i < 2 ? v : v + units[i - 2]);
  const sections: FarRoadSection[] = [];
  for (let i = 0; i < flat.length; i += SECTION_STRIDE)
    sections.push({ at: flat[i], forward: flat[i + 1], backward: flat[i + 2], layer: flat[i + 3] });
  return { cls, oneway: oneway === 1, coords: units.map((v) => v * FAR_ROAD_UNIT), sections };
}

/** The file's roads, or null for a version this code does not read. */
export function readFarRoads(file: FarRoadsFile): FarRoad[] | null {
  if (file.version !== FAR_ROADS_VERSION) return null;
  return file.roads.map(decodeFarRoad);
}
