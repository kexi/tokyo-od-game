import { warn } from "../log";
import { LANDUSE_CLASSES, LANDUSE_CHANNEL } from "./landuseClasses";
import { coverage } from "./waterMasks";

/** Zoom of the land-use tiles under public/data/landuse (scripts/landuse.ts). */
export const LANDUSE_ZOOM = 14;
/** The terrain chunks' zoom (terrainData.ts TERRAIN_ZOOM): one mask per z15 chunk. */
const CHUNK_ZOOM = 15;
/** Pixels a side of a chunk's mask: about 3.9 m a pixel over a z15 tile at Tokyo's latitude. */
export const LANDUSE_MASK_SIZE = 256;

/** A tile row: [class index, rings], each ring flat [lon, lat, …] (outer first, then holes). */
export type LanduseRow = [number, number[][]];

const lonToX = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
const latToY = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
};

/**
 * The chunk's mask (rows north first, as the water's, RGBA per pixel): each class's share of the
 * pixel in its channel (LANDUSE_CHANNEL), 0–255, all 0 where no area lies. Rows come largest area
 * first and each is painted over what is there (its share replaces as much of the others), so
 * smaller areas inside win. Null without any area.
 */
export function landuseMask(
  rows: readonly LanduseRow[],
  x: number,
  y: number,
  size: number,
): Uint8Array | null {
  const out = new Uint8Array(size * size * 4);
  let painted = 0;
  for (const [cls, rings] of rows) {
    const name = LANDUSE_CLASSES[cls];
    if (name === undefined) continue;
    const local = rings.map((ring) => {
      const pts: number[] = [];
      for (let i = 0; i < ring.length; i += 2)
        pts.push(lonToX(ring[i], CHUNK_ZOOM), latToY(ring[i + 1], CHUNK_ZOOM));
      return pts;
    });
    const outer = local[0];
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (let i = 0; i < outer.length; i += 2) {
      minX = Math.min(minX, outer[i]);
      maxX = Math.max(maxX, outer[i]);
      minY = Math.min(minY, outer[i + 1]);
      maxY = Math.max(maxY, outer[i + 1]);
    }
    const isOff = maxX < x || minX > x + 1 || maxY < y || minY > y + 1;
    if (isOff) continue;
    // Coverage (4×4 samples a pixel), not the pixel's centre: the shader steps the share at a half,
    // which then follows a slanted edge within a pixel instead of the raster's stairs.
    const share = coverage([local], x, y, 1, size);
    const channel = LANDUSE_CHANNEL[name];
    for (let p = 0; p < share.length; p++) {
      const c = share[p];
      if (c === 0) continue;
      const o = p * 4;
      const keep = 1 - c / 255;
      for (let k = 0; k < 4; k++) out[o + k] = Math.round(out[o + k] * keep);
      out[o + channel] = Math.min(255, out[o + channel] + c);
      painted++;
    }
  }
  return painted > 0 ? out : null;
}

/**
 * The land-use tiles, fetched once each, and the chunks' masks made from them.
 * Why on the main thread: a chunk's mask is a few areas of a few hundred points over 256 rows
 * (about a millisecond), made once when the chunk is built.
 */
export class LanduseStore {
  private readonly base = `${import.meta.env.BASE_URL}data/landuse/`;
  private index: Promise<Set<string>> | null = null;
  private readonly tiles = new Map<string, Promise<LanduseRow[]>>();

  /** The chunk's mask, or null where no area of a known class lies (or the data is missing). */
  async maskAt(x: number, y: number): Promise<Uint8Array | null> {
    const shift = CHUNK_ZOOM - LANDUSE_ZOOM;
    const key = `${x >> shift}-${y >> shift}`;
    const index = await this.tileIndex();
    if (!index.has(key)) return null;
    const rows = await this.tile(key);
    return landuseMask(rows, x, y, LANDUSE_MASK_SIZE);
  }

  private tileIndex(): Promise<Set<string>> {
    this.index ??= this.json("meta.json").then(
      (m) => new Set((m as { tiles?: string[] } | null)?.tiles ?? []),
    );
    return this.index;
  }

  private tile(key: string): Promise<LanduseRow[]> {
    let p = this.tiles.get(key);
    if (!p) {
      p = this.json(`${key}.json`).then((rows) => (Array.isArray(rows) ? (rows as LanduseRow[]) : []));
      this.tiles.set(key, p);
    }
    return p;
  }

  private json(path: string): Promise<unknown> {
    return fetch(this.base + path)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<unknown>;
      })
      .catch((error: unknown) => {
        warn("landuse_tile_failed", { path, error: String(error) });
        return null;
      });
  }
}
