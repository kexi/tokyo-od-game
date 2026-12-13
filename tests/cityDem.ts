import { GEOID_FALLBACK } from "../src/config";
import type { GeoidGrid } from "../src/data/schema";
import { Geoid } from "../src/geo/geoid";
import { DemStore } from "../src/world/dem";

const SIZE = 256;

/** SPAWN (丸の内), where the game's frame starts. */
export const SPAWN = { lat: 35.68075, lon: 139.76345 };
/** The z15 tile of p1 and p2 by the palace moat (ground-unify.md 2.2), 0.7 km from SPAWN. */
export const MOAT = { x: 29105, y: 12902 };
/** A tile 3 km east of SPAWN: the far ring of chunks, past where the frame is re-anchored (1.5 km). */
export const FAR = { x: 29108, y: 12903 };

/**
 * Ground like the city's (T.P. m): a gentle slope, a 5 m step every 37 pixels (a moat wall, an
 * embankment: what the mesh turns into a 15.5 m ramp) and a 4 m deep cut 6 pixels wide (p0's
 * 築地虎ノ門 approach), so the drawn triangles are steep where the DEM bends.
 */
function cityTile(tx: number, ty: number): Float32Array {
  const out = new Float32Array(SIZE * SIZE);
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      // Pixels from a corner west and north of the tiles used, so the slope stays a few metres.
      const gx = (tx - 29100) * SIZE + px;
      const gy = (ty - 12900) * SIZE + py;
      const step = Math.floor((gx + 2 * gy) / 37) % 2 === 0 ? 0 : 5;
      const isCut = (gx - gy + 4000) % 61 < 6;
      out[py * SIZE + px] = 3 + 0.004 * gx - 0.003 * gy + step - (isCut ? 4 : 0) + Math.sin(gx * 0.7) * 0.3;
    }
  }
  return out;
}

/**
 * A geoid that leans 1 m per 0.01° north and 0.5 m per 0.01° east over the 23 wards (Tokyo's real one
 * leans about a hundredth of that), so a height that takes it at the wrong point is metres off.
 * Linear, so the mesh's geoid at each vertex and one taken at the point agree inside a cell. The
 * fallback's value at SPAWN, so the ground stays near the frame's origin height there (as the game's
 * frame starts on the ground): far out, a height over the origin's tilts the read off the vertical.
 */
export const LEANING_GEOID: GeoidGrid = (() => {
  const lat0 = 35.5;
  const lon0 = 139.5;
  const nLat = 41;
  const nLon = 61;
  const step = 0.01;
  const values: number[] = [];
  for (let iy = 0; iy < nLat; iy++)
    for (let ix = 0; ix < nLon; ix++) {
      const lat = lat0 + iy * step;
      const lon = lon0 + ix * step;
      values.push(GEOID_FALLBACK + ((lat - SPAWN.lat) / step) * 1 + ((lon - SPAWN.lon) / step) * 0.5);
    }
  return { lat0, lon0, dLat: step, dLon: step, nLat, nLon, values };
})();

/** A DemStore holding the given z15 tiles as loaded (the network is not touched). */
export function storeWith(tiles: Array<{ x: number; y: number }>, geoid: GeoidGrid | null = null): DemStore {
  const dem = new DemStore(new Geoid(geoid));
  const inside = dem as unknown as {
    loaded: Map<string, Float32Array>;
    pending: Map<string, Promise<Float32Array>>;
  };
  for (const t of tiles) {
    const data = cityTile(t.x, t.y);
    inside.loaded.set(`${t.x}/${t.y}`, data);
    inside.pending.set(`${t.x}/${t.y}`, Promise.resolve(data));
  }
  return dem;
}

/** The tiles a chunk's mesh reads (its own and the east, south and south-east neighbours'). */
export const chunkTiles = (x: number, y: number) => [
  { x, y },
  { x: x + 1, y },
  { x, y: y + 1 },
  { x: x + 1, y: y + 1 },
];
