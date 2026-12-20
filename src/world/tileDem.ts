// The drawn ground's vertices read from DEM tiles held by key, as DemStore does, without the store:
// what the paving Worker (pavingCompute.ts) reads the ground from (terrainSurface.ts drawnGroundY).
import { TERRAIN_SEGMENTS } from "../config";
import type { GeoidGrid } from "../data/schema";
import { Geoid } from "../geo/geoid";
import type { DrawnDem } from "./terrainSurface";

/** The z15 tile key `x/y` a DEM tile is held by (DemStore). */
export const demTileKey = (x: number, y: number) => `${x}/${y}`;

/**
 * The drawn terrain's vertex (i, j) from `tiles` (z15 DEM tiles by demTileKey, 256 × 256 T.P. m): the
 * one smoothed pixel the chunk puts there, or null when its tile is not there. DemStore.vertex.
 */
export function tileVertex(tiles: ReadonlyMap<string, Float32Array>, i: number, j: number): number | null {
  const tx = Math.floor(i / TERRAIN_SEGMENTS);
  const ty = Math.floor(j / TERRAIN_SEGMENTS);
  const tile = tiles.get(demTileKey(tx, ty));
  if (!tile) return null;
  return vertexOfTile(tile, tx, ty, i, j);
}

/** The drawn terrain's vertex (i, j) in its tile (tx, ty) = (⌊i / S⌋, ⌊j / S⌋): tileVertex's pixel. */
export function vertexOfTile(tile: Float32Array, tx: number, ty: number, i: number, j: number): number {
  const step = DEM_SIZE / TERRAIN_SEGMENTS;
  return tile[(j - ty * TERRAIN_SEGMENTS) * step * DEM_SIZE + (i - tx * TERRAIN_SEGMENTS) * step];
}

/** A DEM tile's side (pixels). */
export const DEM_SIZE = 256;

/** DemStore's drawn ground over a copy of some of its tiles and its geoid. */
export class TileDem implements DrawnDem {
  private readonly geoid: Geoid;

  constructor(
    private readonly tiles: ReadonlyMap<string, Float32Array>,
    geoid: GeoidGrid | null,
  ) {
    this.geoid = new Geoid(geoid);
  }

  vertex(i: number, j: number): number | null {
    return tileVertex(this.tiles, i, j);
  }

  ellipsoidal(lat: number, lon: number, orthometric: number): number {
    return orthometric + this.geoid.undulation(lat, lon);
  }
}
