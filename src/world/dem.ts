import { GSI, TERRAIN_SEGMENTS, TERRAIN_ZOOM } from "../config";
import type { Geoid } from "../geo/geoid";
import { decodeGsiDem, latToTileY, lonToTileX } from "../geo/tiles";
import { log, warn } from "../log";

import { DemCompute } from "./demCompute";
import { overrideGround } from "./groundOverrides";
import type { TerrainInput } from "./terrainData";
import { demTileKey, tileVertex } from "./tileDem";
export { parseDemText, smoothGround } from "./demData";

const SIZE = 256;

async function fetchPixels(url: string): Promise<Uint8ClampedArray | null> {
  const res = await fetch(url);
  if (!res.ok) return null;
  // Colour management or premultiplication would corrupt the packed elevation bits.
  const bitmap = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: "none",
    premultiplyAlpha: "none",
  });
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return ctx.getImageData(0, 0, SIZE, SIZE).data;
}

function decodeTile(rgba: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < out.length; i++) {
    out[i] = decodeGsiDem(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  }
  return out;
}

/**
 * Orthometric elevation store backed by GSI DEM5A (5 m, z15). The PNG edition's blanks (water, and
 * land beside it) are filled from DEM5A's text edition where it reads land, the surveyed
 * neighbours' heights carried in where it reads the water's surface or nothing — DEM5B (z15) before
 * them where DEM5A has no survey at all — then DEM10B (z14), then sea level (demData.ts fillBlanks, as scripts/demTiles.ts builds the same ground).
 */
export class DemStore {
  private readonly compute = new DemCompute();
  private readonly pending = new Map<string, Promise<Float32Array>>();
  private readonly loaded = new Map<string, Float32Array>();
  /** DEM5A's text edition (NaN where it has no value), for reading surveyed water surfaces. */
  private readonly surveyed = new Map<string, Promise<Float32Array | null>>();
  private readonly surveyedReady = new Map<string, Float32Array | null>();
  /**
   * The surveyed tile surveyedAt read last: a shore point's level reads ~113 samples, nearly all in
   * one tile. Why not a key string and a Map lookup per sample: with isWater's they were a large
   * share of the shore's CPU (knowledge/water-sample-performance.md). Forgotten whenever a tile
   * arrives (loadSurveyed), so it never outlives what surveyedReady holds.
   */
  private surveyedTile: { x: number; y: number; data: Float32Array } | null = null;
  private readonly coarse = new Map<string, Promise<Float32Array | null>>();

  constructor(private readonly geoid: Geoid) {}

  load(x: number, y: number): Promise<Float32Array> {
    const key = `${x}/${y}`;
    let p = this.pending.get(key);
    if (!p) {
      p = this.fetchTile(x, y).then((data) => {
        this.loaded.set(key, data);
        return data;
      });
      this.pending.set(key, p);
    }
    return p;
  }

  isLoaded(x: number, y: number): boolean {
    return this.loaded.has(`${x}/${y}`);
  }

  /**
   * What a chunk's mesh is made from (terrainData.ts): its own tile and the east, south and
   * south-east ones (the vertices at i, j = S read their pixel 0), the store's own arrays, and a copy
   * of the geoid grid. Why the tiles and not this store: the mesh is made in a Worker, which has no
   * store; terrainCompute.ts copies the tiles for it, so these stay for driving's height reads.
   */
  async loadTerrainInput(x: number, y: number): Promise<TerrainInput> {
    const tiles = await Promise.all([
      this.load(x, y),
      this.load(x + 1, y),
      this.load(x, y + 1),
      this.load(x + 1, y + 1),
    ]);
    return { x, y, zoom: TERRAIN_ZOOM, segments: TERRAIN_SEGMENTS, tiles, geoid: this.geoid.snapshot() };
  }

  /** Bilinear orthometric height at global z15 pixel coordinates (pixel-corner convention). */
  sampleGlobal(gx: number, gy: number): number {
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const tx = gx - x0;
    const ty = gy - y0;
    const a = this.pixel(x0, y0);
    const b = this.pixel(x0 + 1, y0);
    const c = this.pixel(x0, y0 + 1);
    const d = this.pixel(x0 + 1, y0 + 1);
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }

  /**
   * The drawn terrain's vertex (i, j) (terrainSurface.ts GridDem): the one smoothed pixel the chunk
   * puts there (terrainData.ts terrainSteps samples loadTerrainInput's tiles as sampleGlobal does, at
   * whole pixels, every 256 / S-th), T.P. m, or null when its tile is not loaded. How: one tile
   * lookup by the integer indices. Why not sampleGlobal: it reads 4 pixels for the 1 it keeps, and
   * gives 0 for a tile not loaded where the drawn ground must say "unknown".
   */
  vertex(i: number, j: number): number | null {
    return tileVertex(this.loaded, i, j);
  }

  /**
   * The loaded z15 tile (x, y) as the drawn ground reads it (null: not loaded), for a reader of many
   * vertices that keeps the tile it read last (buildingFeet.ts) rather than a key string a vertex.
   */
  tile(x: number, y: number): Float32Array | null {
    return this.loaded.get(demTileKey(x, y)) ?? null;
  }

  /**
   * Copies of the loaded tiles x0…x1, y0…y1 (z15) and of the geoid grid: the ground the paving Worker
   * reads (tileDem.ts), the same as this store's drawn ground where they are loaded.
   */
  tilesIn(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): { tiles: Map<string, Float32Array>; geoid: ReturnType<Geoid["snapshot"]> } {
    const tiles = new Map<string, Float32Array>();
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const tile = this.loaded.get(demTileKey(x, y));
        if (tile) tiles.set(demTileKey(x, y), tile.slice());
      }
    return { tiles, geoid: this.geoid.snapshot() };
  }

  /** WGS84 ellipsoidal ground height, or null when the covering tile is not loaded yet. */
  heightAt(lat: number, lon: number): number | null {
    const gx = lonToTileX(lon, TERRAIN_ZOOM) * SIZE;
    const gy = latToTileY(lat, TERRAIN_ZOOM) * SIZE;
    const isReady = this.isLoaded(Math.floor(gx / SIZE), Math.floor(gy / SIZE));
    if (!isReady) return null;
    return this.sampleGlobal(gx, gy) + this.geoid.undulation(lat, lon);
  }

  /**
   * Load DEM5A's text edition of a z15 tile (CORS *, ~75 KB gzipped): the water's levels read it, and
   * it fills the PNG's blanks. Why not the PNG the ground is built from: its 2026 edition leaves water
   * blank (日本橋川, 神田川 at 御茶ノ水, the palace moat) and some land beside it, while the text
   * edition (2025) still carries the water surface the laser survey measured and that land.
   */
  loadSurveyed(x: number, y: number): Promise<Float32Array | null> {
    const key = `${x}/${y}`;
    const known = this.surveyed.get(key);
    if (known) return known;
    const p = fetch(GSI.dem5aText(TERRAIN_ZOOM, x, y))
      .then(async (r) => {
        const isMissing = r.status === 404;
        if (isMissing) return null;
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return this.compute.parse(await r.text());
      })
      .then(
        (tile) => {
          this.surveyedReady.set(key, tile);
          this.surveyedTile = null;
          return tile;
        },
        (error: unknown) => {
          // Forgotten, so the next water read asks again; a terrain tile already filled from the
          // neighbours keeps that fill until the page reloads. Why not keep the null as before: one
          // failed fetch then left even the water's reads on the neighbours for the session.
          this.surveyed.delete(key);
          warn("dem_text_failed", { key, error: String(error) });
          return null;
        },
      );
    this.surveyed.set(key, p);
    return p;
  }

  /**
   * DEM5A as surveyed at global z15 pixel coordinates (nearest pixel, T.P. m): NaN where it has no
   * value or the tile is not loaded (loadSurveyed). Unlike sampleGlobal it is neither filled nor
   * smoothed, so channels narrower than the median window keep their surveyed water surface.
   */
  surveyedAt(gx: number, gy: number): number {
    const x = Math.floor(gx);
    const y = Math.floor(gy);
    const tx = Math.floor(x / SIZE);
    const ty = Math.floor(y / SIZE);
    const last = this.surveyedTile;
    const isLastTile = last != null && last.x === tx && last.y === ty;
    const tile = isLastTile ? last.data : this.surveyedReady.get(`${tx}/${ty}`);
    // A tile not loaded (or 404) is not remembered: its arrival must be seen on the next read.
    const isMissing = !tile;
    if (isMissing) return Number.NaN;
    const isNewTile = !isLastTile;
    if (isNewTile) this.surveyedTile = { x: tx, y: ty, data: tile };
    return tile[(((y % SIZE) + SIZE) % SIZE) * SIZE + (((x % SIZE) + SIZE) % SIZE)];
  }

  ellipsoidal(lat: number, lon: number, orthometric: number): number {
    return orthometric + this.geoid.undulation(lat, lon);
  }

  private pixel(gx: number, gy: number): number {
    const tile = this.loaded.get(`${Math.floor(gx / SIZE)}/${Math.floor(gy / SIZE)}`);
    if (!tile) return 0;
    const px = ((gx % SIZE) + SIZE) % SIZE;
    const py = ((gy % SIZE) + SIZE) % SIZE;
    return tile[py * SIZE + px];
  }

  private async fetchTile(x: number, y: number): Promise<Float32Array> {
    // Places the DEM surveyed mid-dig (groundOverrides.ts) set to their level before smoothing, as BuildDem does.
    return this.compute.smooth(overrideGround(await this.fetchRaw(x, y), x, y));
  }

  private async fetchRaw(x: number, y: number): Promise<Float32Array> {
    const z = TERRAIN_ZOOM;
    const fine = await fetchPixels(GSI.dem5a(z, x, y)).catch(() => null);
    const data = fine ? decodeTile(fine) : new Float32Array(SIZE * SIZE).fill(Number.NaN);
    const hasHoles = data.some((v) => Number.isNaN(v));
    if (!hasHoles) return data;
    // Both at once: the chunk waits for the later of the two. The text edition is the water's
    // (loadSurveyed), so a tile by the water costs no second fetch.
    const started = performance.now();
    const timed = <T>(p: Promise<T>) =>
      p.then((value) => ({ value, ms: Math.round(performance.now() - started) }));
    const [surveyed, coarse, photo] = await Promise.all([
      timed(this.loadSurveyed(x, y)),
      timed(this.loadCoarse(x >> 1, y >> 1)),
      fetchPixels(GSI.dem5b(z, x, y))
        .then((rgba) => (rgba ? decodeTile(rgba) : null))
        .catch(() => null),
    ]);
    const filled = await this.compute.fill(data, {
      surveyed: surveyed.value,
      coarse: coarse.value,
      photo,
      quarter: [x & 1, y & 1],
    });
    log("dem_blanks_filled", {
      key: `${x}/${y}`,
      pixels: filled.counts,
      hasText: surveyed.value !== null,
      textMs: surveyed.ms,
      coarseMs: coarse.ms,
    });
    return filled.data;
  }

  private loadCoarse(x: number, y: number): Promise<Float32Array | null> {
    const key = `${x}/${y}`;
    let p = this.coarse.get(key);
    if (!p) {
      p = fetchPixels(GSI.dem10(TERRAIN_ZOOM - 1, x, y))
        .then((rgba) => (rgba ? decodeTile(rgba) : null))
        .catch(() => null);
      this.coarse.set(key, p);
    }
    return p;
  }
}
