import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../geo/tiles";
import { warn } from "../log";

/**
 * The street trees of Tokyo's 都道 as surveyed one by one (東京都建設局「都道の街路樹」, CC BY 4.0;
 * scripts/streetTrees.ts cuts it into public/data/trees). This module is the tiles' format, for the
 * script that writes them, the tests and the game, and the game's reader.
 *
 * A tile is a run of 9-byte records, little-endian: x and y within the z14 tile (1/65536 of it, 3 cm),
 * the species (an index into meta.json's names), the height (0.2 m), the crown's spread (0.1 m) and the
 * trunk's girth (2 cm), 0 where the survey has none.
 * Why not JSON as the other tiles: 83,000 trees are 0.7 MB this way and 2 MB as numbers in text.
 */
export const TREE_ZOOM = 14;
export const TREE_RECORD_BYTES = 9;
const FINE = 65536;
/** The road network covers the 3 × 3 z16 tiles round the player (roadTiles.ts). */
const ROAD_ZOOM = 16;
/** How long a tile may take before it counts as failed (ms). */
const TIMEOUT_MS = 15_000;

export type SurveyedTree = {
  lon: number;
  lat: number;
  /** Index into TreeMeta.species. */
  species: number;
  /** m. */
  height: number;
  /** Crown diameter (m), 0 unknown. */
  spread: number;
  /** Trunk circumference at breast height (m), 0 unknown. */
  girth: number;
};

export type TreeMeta = {
  zoom: number;
  tiles: string[];
  /** The survey's own species names, by how many trees have them. */
  species: string[];
  trees: number;
  source: { title: string; publisher: string; license: string; url: string; sha256: string; updated: string };
};

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** The z14 tile a tree lies in, as its file is named. */
export function treeTileKey(lat: number, lon: number): string {
  return `${Math.floor(lonToTileX(lon, TREE_ZOOM))}-${Math.floor(latToTileY(lat, TREE_ZOOM))}`;
}

/** `trees` must all lie in the tile `key`. */
export function encodeTrees(key: string, trees: readonly SurveyedTree[]): Uint8Array<ArrayBuffer> {
  const [tx, ty] = key.split("-").map(Number);
  const bytes = new Uint8Array(trees.length * TREE_RECORD_BYTES);
  const view = new DataView(bytes.buffer);
  trees.forEach((t, i) => {
    const at = i * TREE_RECORD_BYTES;
    const fine = (v: number) => Math.max(0, Math.min(FINE - 1, Math.round(v * FINE)));
    view.setUint16(at, fine(lonToTileX(t.lon, TREE_ZOOM) - tx), true);
    view.setUint16(at + 2, fine(latToTileY(t.lat, TREE_ZOOM) - ty), true);
    view.setUint16(at + 4, t.species, true);
    view.setUint8(at + 6, byte(t.height / 0.2));
    view.setUint8(at + 7, byte(t.spread / 0.1));
    view.setUint8(at + 8, byte(t.girth / 0.02));
  });
  return bytes;
}

export function decodeTrees(key: string, buffer: ArrayBuffer): SurveyedTree[] {
  const isWhole = buffer.byteLength % TREE_RECORD_BYTES === 0;
  if (!isWhole) throw new Error(`trees ${key}: ${buffer.byteLength} bytes is no whole number of records`);
  const [tx, ty] = key.split("-").map(Number);
  const view = new DataView(buffer);
  return Array.from({ length: buffer.byteLength / TREE_RECORD_BYTES }, (_, i) => {
    const at = i * TREE_RECORD_BYTES;
    return {
      lon: tileXToLon(tx + view.getUint16(at, true) / FINE, TREE_ZOOM),
      lat: tileYToLat(ty + view.getUint16(at + 2, true) / FINE, TREE_ZOOM),
      species: view.getUint16(at + 4, true),
      height: view.getUint8(at + 6) * 0.2,
      spread: view.getUint8(at + 7) * 0.1,
      girth: view.getUint8(at + 8) * 0.02,
    };
  });
}

/** The z14 tiles under the road network round a point. */
export function treeTilesAround(lat: number, lon: number): string[] {
  const shift = 2 ** (ROAD_ZOOM - TREE_ZOOM);
  const cx = Math.floor(lonToTileX(lon, ROAD_ZOOM));
  const cy = Math.floor(latToTileY(lat, ROAD_ZOOM));
  const keys = new Set<string>();
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++)
      keys.add(`${Math.floor((cx + dx) / shift)}-${Math.floor((cy + dy) / shift)}`);
  return [...keys];
}

/** The survey round a place: its trees, and the names their `species` index. */
export type TreeSurvey = {
  trees: SurveyedTree[];
  species: readonly string[];
  /**
   * Whether the survey reached a place: its z14 tile has a surveyed tree. Outside the 23 wards there are 都道 and
   * 県道 too, which nobody surveyed here.
   */
  covers: (lat: number, lon: number) => boolean;
};

export class StreetTreeTiles {
  private readonly base = `${import.meta.env.BASE_URL}data/trees/`;
  private meta: Promise<TreeMeta> | null = null;
  private readonly cache = new Map<string, Promise<SurveyedTree[]>>();

  /** Null when the index or a tile could not be read: the caller then knows the survey is missing, not empty. */
  async around(lat: number, lon: number): Promise<TreeSurvey | null> {
    try {
      const meta = await this.index();
      const listed = new Set(meta.tiles);
      const keys = treeTilesAround(lat, lon).filter((key) => listed.has(key));
      const tiles = await Promise.all(keys.map((key) => this.tile(key)));
      return {
        trees: tiles.flat(),
        species: meta.species,
        covers: (atLat, atLon) => listed.has(treeTileKey(atLat, atLon)),
      };
    } catch (error) {
      warn("street_tree_tiles_failed", { error: String(error) });
      return null;
    }
  }

  private index(): Promise<TreeMeta> {
    this.meta ??= this.read("meta.json")
      .then((res) => res.json() as Promise<TreeMeta>)
      .catch((error: unknown) => {
        this.meta = null;
        throw error;
      });
    return this.meta;
  }

  private tile(key: string): Promise<SurveyedTree[]> {
    let p = this.cache.get(key);
    if (!p) {
      p = this.read(`${key}.bin`)
        .then(async (res) => decodeTrees(key, await res.arrayBuffer()))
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
