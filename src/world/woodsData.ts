import { latToTileY, lonToTileX } from "../geo/tiles";
import { warn } from "../log";

/**
 * The woods of the play regions (OSM natural=wood・landuse=forest, scripts/woods.ts cuts them into
 * public/data/woods) and the paths through them: the tiles' format, for the script that writes them,
 * the tests and the game's reader. woodTrees.ts plants the trees in them.
 *
 * A tile is JSON `{ areas, paths, lanes }`: `areas` a list of areas, each a list of flat [lon, lat, …]
 * rings (the outer first, then its holes); `paths` the footways, paths and steps and `lanes` the service
 * roads and tracks where they run through a wood, flat [lon, lat, …] lines. Each is in every tile its
 * box touches.
 */
export const WOODS_ZOOM = 14;
/** How long a tile may take before it counts as failed (ms). */
const TIMEOUT_MS = 15_000;

export type WoodsTile = { areas: number[][][]; paths: number[][]; lanes: number[][] };
export type WoodsMeta = { zoom: number; tiles: string[]; extract: string | null; fetchedAt: string };

/** The z14 tiles a circle of `radiusM` round a point touches. */
export function woodsTilesAround(lat: number, lon: number, radiusM: number): string[] {
  const dLat = radiusM / 110_950;
  const dLon = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  const x0 = Math.floor(lonToTileX(lon - dLon, WOODS_ZOOM));
  const x1 = Math.floor(lonToTileX(lon + dLon, WOODS_ZOOM));
  const y0 = Math.floor(latToTileY(lat + dLat, WOODS_ZOOM));
  const y1 = Math.floor(latToTileY(lat - dLat, WOODS_ZOOM));
  const keys: string[] = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) keys.push(`${x}-${y}`);
  return keys;
}

/**
 * The woods' tiles, fetched once each. `around` merges the tiles round a point, each area and path
 * once (a large wood lies in several tiles: kept by its first point and length).
 */
export class WoodsTiles {
  private readonly base = `${import.meta.env.BASE_URL}data/woods/`;
  private meta: Promise<Set<string>> | null = null;
  private readonly cache = new Map<string, Promise<WoodsTile>>();

  /** Null when the index or a tile could not be read (the woods are then left as they are). */
  async around(lat: number, lon: number, radiusM: number): Promise<WoodsTile | null> {
    try {
      const listed = await this.index();
      const keys = woodsTilesAround(lat, lon, radiusM).filter((k) => listed.has(k));
      const tiles = await Promise.all(keys.map((k) => this.tile(k)));
      return mergeWoodsTiles(tiles);
    } catch (error) {
      warn("woods_tiles_failed", { error: String(error) });
      return null;
    }
  }

  private index(): Promise<Set<string>> {
    this.meta ??= this.read("meta.json")
      .then(async (res) => new Set(((await res.json()) as WoodsMeta).tiles))
      .catch((error: unknown) => {
        this.meta = null;
        throw error;
      });
    return this.meta;
  }

  private tile(key: string): Promise<WoodsTile> {
    let p = this.cache.get(key);
    if (!p) {
      p = this.read(`${key}.json`)
        .then((res) => res.json() as Promise<WoodsTile>)
        .catch((error: unknown) => {
          this.cache.delete(key);
          throw error;
        });
      this.cache.set(key, p);
    }
    return p;
  }

  private async read(path: string): Promise<Response> {
    const res = await fetch(this.base + path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${path}`);
    return res;
  }
}

/** A line's identity across tiles: its first point and its length. */
const lineKey = (line: readonly number[]) => `${line[0]},${line[1]},${line.length}`;

/** The tiles' areas and paths, each once. */
export function mergeWoodsTiles(tiles: readonly WoodsTile[]): WoodsTile {
  const seen = new Set<string>();
  const once = <T extends readonly number[]>(id: T) => {
    const k = lineKey(id);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  return {
    areas: tiles.flatMap((t) => t.areas.filter((rings) => rings.length > 0 && once(rings[0]))),
    paths: tiles.flatMap((t) => t.paths.filter((line) => line.length >= 4 && once(line))),
    lanes: tiles.flatMap((t) => (t.lanes ?? []).filter((line) => line.length >= 4 && once(line))),
  };
}
