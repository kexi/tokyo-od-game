import type { VectorTile } from "@mapbox/vector-tile";
import { decodeTranTile, type RoadAreaPolygon } from "../pavements";
import type { SidewalkPolygon } from "./rules";

/**
 * PLATEAU 道路モデル LOD2 of one decoded z16 MVT tile, in lon / lat, each polygon clipped to the tile
 * as pavements.ts draws it, for the shape rules: the 歩道部 (S4) and the road areas, 車道部・車道交差部・
 * 島 (S5). pavements.ts's own decoder.
 */
export function shapeInputOfTile(
  tile: VectorTile,
  x: number,
  y: number,
): { sidewalks: SidewalkPolygon[]; roadAreas: RoadAreaPolygon[] } {
  const { paving, roads } = decodeTranTile(tile, x, y);
  return { sidewalks: paving.filter((p) => p.kind === "sidewalk"), roadAreas: roads };
}
