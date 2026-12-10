import type { VectorTile } from "@mapbox/vector-tile";
import { tileXToLon, tileYToLat } from "../../geo/tiles";
import { polygonsOf } from "../pavements";
import type { SidewalkPolygon } from "./rules";

/**
 * PLATEAU 道路モデル LOD2's 歩道部 (TrafficArea) of one decoded z16 MVT tile, in lon / lat, each
 * clipped to the tile as pavements.ts draws them, for S4 (rules.ts). Kept apart from pavements.ts's
 * fetch: the check tool and the fixture read tiles from disk.
 */
export function sidewalksOfTile(tile: VectorTile, x: number, y: number, zoom = 16): SidewalkPolygon[] {
  const layer = tile.layers.TrafficArea;
  if (!layer) return [];
  const out: SidewalkPolygon[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const isSidewalk = f.type === 3 && f.properties.tran_function === "歩道部";
    if (!isSidewalk) continue;
    for (const rings of polygonsOf(f.loadGeometry(), layer.extent))
      out.push({
        rings: rings.map((ring) =>
          ring.flatMap((pt) => [
            tileXToLon(x + pt.x / layer.extent, zoom),
            tileYToLat(y + pt.y / layer.extent, zoom),
          ]),
        ),
      });
  }
  return out;
}
