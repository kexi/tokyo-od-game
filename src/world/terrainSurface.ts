import { Vector3 } from "three";
import { TERRAIN_SEGMENTS, TERRAIN_ZOOM } from "../config";
import type { LocalFrame } from "../geo/frame";
import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../geo/tiles";

const S = TERRAIN_SEGMENTS;

/** The streets' asphalt over the drawn ground (roadSurface.ts), which the collider and renderer share. */
export const STREET_LIFT_M = 0.1;

/** Whatever answers the DEM's bilinear orthometric height at global z15 pixels (DemStore, or a build-time DEM). */
export type DemSampler = { sampleGlobal(gx: number, gy: number): number };

/**
 * The drawn terrain's vertices (DemStore.vertex): (i, j) counts grid steps from the z15 origin,
 * TERRAIN_SEGMENTS of them per tile, so vertex (i, j) is pixel 256 / S · (i mod S) of tile ⌊i / S⌋.
 * T.P. m, or null where that tile is not loaded.
 */
export type GridDem = { vertex(i: number, j: number): number | null };

/**
 * The drawn mesh's grid coordinates of a longitude (i) and a latitude (j): TERRAIN_SEGMENTS per z15
 * tile from the z15 origin, as GridDem counts its vertices. The mesh is flat inside each triangle
 * and creases on the lines i = n, j = n and i + j = n (n whole): meshCreases.ts cuts along them.
 */
export const gridI = (lon: number): number => lonToTileX(lon, TERRAIN_ZOOM) * S;
export const gridJ = (lat: number): number => latToTileY(lat, TERRAIN_ZOOM) * S;

/**
 * Height (T.P. m) of the drawn ground at a point: the chunks' grid triangles (TERRAIN_SEGMENTS per
 * z15 tile, ~15 m), which is what the car's collider, the asphalt and a wall stand on, rather than
 * the 5 m DEM between grid points (up to 4 m off it where the DEM bends inside a cell). Null when any
 * of the triangle's three vertices is not loaded: never a 0 in its place.
 * Pure (no scene, no browser): scripts/expresswayTerrainProbe.ts reads the game's ground with it.
 * Why not in terrain.ts as before: that module pulls in the renderer and Vite's globs, which a
 * script run by tsx cannot load.
 */
export function drawnHeightAt(dem: GridDem, lat: number, lon: number): number | null {
  const gi = gridI(lon);
  const gj = gridJ(lat);
  const i0 = Math.floor(gi);
  const j0 = Math.floor(gj);
  const u = gi - i0;
  const v = gj - j0;
  // Each cell is split along its b–c diagonal (see terrain.ts buildChunk): corner a = (i, j) on one side.
  const isNearA = u + v <= 1;
  if (isNearA) {
    const a = dem.vertex(i0, j0);
    if (a === null) return null;
    const b = dem.vertex(i0 + 1, j0);
    if (b === null) return null;
    const c = dem.vertex(i0, j0 + 1);
    if (c === null) return null;
    return a + u * (b - a) + v * (c - a);
  }
  const d = dem.vertex(i0 + 1, j0 + 1);
  if (d === null) return null;
  const c = dem.vertex(i0, j0 + 1);
  if (c === null) return null;
  const b = dem.vertex(i0 + 1, j0);
  if (b === null) return null;
  return d + (1 - u) * (c - d) + (1 - v) * (b - d);
}

/**
 * The drawn ground as meshHeightAt always read it: from a sampler of the DEM at whole pixels, which
 * has no "not loaded" (DemStore.sampleGlobal gives 0 there). Same triangles as drawnHeightAt, as it
 * is a thin wrap of it, so there is one formula.
 */
export function meshHeightAt(dem: DemSampler, lat: number, lon: number): number {
  const grid: GridDem = { vertex: (i, j) => dem.sampleGlobal((i / S) * 256, (j / S) * 256) };
  return drawnHeightAt(grid, lat, lon) ?? 0;
}

/** What drawnGroundY needs of the DEM: the vertices and the geoid (DemStore). */
export type DrawnDem = GridDem & { ellipsoidal(lat: number, lon: number, orthometric: number): number };

const queryPoint = new Vector3();
const groundPoint = new Vector3();

/**
 * The drawn ground's height (local y) under (x, z) of the frame, or null where it is not loaded:
 * main.ts groundY's terrain, which traffic, pavements, people, signals, signs and lamps stand on.
 * How: the point's latitude and longitude, drawnHeightAt, the geoid once at the point (the mesh adds
 * it at each vertex; over a 15.5 m cell the two differ by far under a millimetre), back to local.
 * Away from the frame's origin the point's normal leans off the local vertical, so the height read
 * is that of a spot a hair aside (the ground's height over y = 0 times distance / Earth's radius):
 * under 3 mm 3 km out on a 30 % slope (tests/drawnHeight.test.ts).
 * Why not Terrain.surfaceAt: it is null until the chunk is drawn, and what is put once (a lamp, a
 * pavement) would then stand on the DEM instead. Why not meshOf(DemStore.heightAt): 12 pixels and
 * 3 geoids a query, and at a tile's edge the vertex's latitude and longitude can round into the
 * neighbour, where heightAt reads 0 for a tile not loaded rather than null.
 */
export function drawnGroundY(dem: DrawnDem, frame: LocalFrame, x: number, z: number): number | null {
  const g = frame.toGeodetic(queryPoint.set(x, 0, z));
  const h = drawnHeightAt(dem, g.lat, g.lon);
  if (h === null) return null;
  return frame.toLocal(g.lat, g.lon, dem.ellipsoidal(g.lat, g.lon, h), groundPoint).y;
}

/** Local (x, z) → the drawn mesh's grid coordinates (gridI, gridJ). */
export type GridOf = (x: number, z: number) => { i: number; j: number };

/**
 * The grid coordinates of the frame's local (x, z), by the same latitude and longitude drawnGroundY
 * reads the ground at, so a cut along a crease is where groundY bends.
 */
export function drawnGridOf(frame: LocalFrame): GridOf {
  const at = new Vector3();
  return (x, z) => {
    const g = frame.toGeodetic(at.set(x, 0, z));
    return { i: gridI(g.lon), j: gridJ(g.lat) };
  };
}

/**
 * The drawn terrain (its grid triangles, as meshHeightAt) from a sampler of the DEM's bilinear
 * height at any point (DemStore.heightAt: ellipsoidal, null where not loaded), read at the grid's
 * vertices. The geoid is taken at each vertex, which over a 15.5 m cell is the same to well under a
 * millimetre. Why from the sampler: the decks get only that (main.ts), not the DemStore.
 */
export function meshOf(
  heightAt: (lat: number, lon: number) => number | null,
): (lat: number, lon: number) => number | null {
  return (lat, lon) => {
    const gi = lonToTileX(lon, TERRAIN_ZOOM) * S;
    const gj = latToTileY(lat, TERRAIN_ZOOM) * S;
    const i0 = Math.floor(gi);
    const j0 = Math.floor(gj);
    const u = gi - i0;
    const v = gj - j0;
    const h = (i: number, j: number) =>
      heightAt(tileYToLat(j / S, TERRAIN_ZOOM), tileXToLon(i / S, TERRAIN_ZOOM));
    const isNearA = u + v <= 1;
    const corner = isNearA
      ? [h(i0, j0), h(i0 + 1, j0), h(i0, j0 + 1)]
      : [h(i0 + 1, j0 + 1), h(i0, j0 + 1), h(i0 + 1, j0)];
    if (corner.some((c) => c === null)) return null;
    const [a, b, c] = corner as number[];
    return isNearA ? a + u * (b - a) + v * (c - a) : a + (1 - u) * (b - a) + (1 - v) * (c - a);
  };
}
