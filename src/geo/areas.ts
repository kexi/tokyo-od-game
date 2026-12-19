/**
 * 町丁 (small-area) lookup from e-Stat census boundaries, shared by the build script (POI
 * validation) and the game (current ward/town, crowd density by night and by day). Replaces calls to GSI's reverse
 * geocoder, which GSI provides mainly for its own map site.
 *
 * File format (public/data/areas.json): coordinates are integers in 1e-5° units, each ring
 * delta-encoded, to keep ~3,200 polygons around 1 MB before gzip.
 */
export type AreaFile = {
  source: string;
  wards: string[];
  towns: Array<{
    w: number; // index into wards
    n: string; // town name (町丁・字)
    d: number; // residents per km² (2020 census)
    // People there in the daytime per km² (東京都 第11表 町丁・字等別昼間人口, scripts/daytimePopulation.ts).
    // Optional: a file from before 2026-12-03 (a browser's or a service worker's cache) has none.
    dd?: number;
    b: [number, number, number, number]; // bbox minLon,minLat,maxLon,maxLat (1e-5°)
    r: number[][]; // rings, delta-encoded [x0,y0,dx,dy,…] (1e-5°)
  }>;
};

/**
 * The file with the towns of the 23 wards alone (the wards list kept whole, so `w` still indexes it):
 * for what is defined over the 23 wards, as the 都市高速's scope (src/expressway/scope.ts). Why
 * not by index: the other regions' wards are named in playArea.ts, the 23 wards nowhere in src.
 */
export function tokyo23Only(file: AreaFile): AreaFile {
  const others = new Set(PLAY_REGIONS.flatMap((r) => r.wards));
  return { ...file, towns: file.towns.filter((t) => !others.has(file.wards[t.w])) };
}

/** density: residents per km²; dayDensity: people there in the daytime per km². */
export type AreaHit = { ward: string; town: string; density: number; dayDensity: number };

import { PLAY_REGIONS } from "./playArea";

const Q = 1e5;
const CELL = 1000; // 0.01° grid cells in 1e-5° units

type Town = {
  ward: string;
  town: string;
  density: number;
  dayDensity: number;
  bbox: [number, number, number, number];
  rings: Int32Array[];
};

export class AreaIndex {
  private readonly towns: Town[];
  private readonly grid = new Map<string, number[]>();

  constructor(file: AreaFile) {
    this.towns = file.towns.map((t) => ({
      ward: file.wards[t.w],
      town: t.n,
      density: t.d,
      // No daytime density (an older file): the residents' one, so the crowd keeps a number (as before
      // the field, day and night alike) instead of NaN, which would let nobody appear.
      dayDensity: t.dd ?? t.d,
      bbox: t.b,
      rings: t.r.map(decodeRing),
    }));
    this.towns.forEach((t, i) => {
      for (let gx = Math.floor(t.bbox[0] / CELL); gx <= Math.floor(t.bbox[2] / CELL); gx++) {
        for (let gy = Math.floor(t.bbox[1] / CELL); gy <= Math.floor(t.bbox[3] / CELL); gy++) {
          const key = `${gx}/${gy}`;
          const list = this.grid.get(key);
          if (list) list.push(i);
          else this.grid.set(key, [i]);
        }
      }
    });
  }

  /** Wards whose bounding box overlaps the given lon/lat box. */
  wardsIn(minLon: number, minLat: number, maxLon: number, maxLat: number): string[] {
    const box = [minLon * Q, minLat * Q, maxLon * Q, maxLat * Q];
    const hit = new Set<string>();
    for (const t of this.towns) {
      const [x0, y0, x1, y1] = t.bbox;
      if (x1 >= box[0] && x0 <= box[2] && y1 >= box[1] && y0 <= box[3]) hit.add(t.ward);
    }
    return [...hit];
  }

  /**
   * Every town with a point inside it to go to (the start map's search, game/startMap.ts): the
   * middle of its bounding box when that is in the town, else the mean of its outer ring's corners.
   */
  townPoints(): Array<{ ward: string; town: string; lat: number; lon: number }> {
    return this.towns.map((t) => {
      const cx = Math.round((t.bbox[0] + t.bbox[2]) / 2);
      const cy = Math.round((t.bbox[1] + t.bbox[3]) / 2);
      if (insideRings(t.rings, cx, cy)) return { ward: t.ward, town: t.town, lat: cy / Q, lon: cx / Q };
      const ring = t.rings[0];
      let sx = 0;
      let sy = 0;
      for (let i = 0; i < ring.length; i += 2) {
        sx += ring[i];
        sy += ring[i + 1];
      }
      const n = ring.length / 2;
      return { ward: t.ward, town: t.town, lat: sy / n / Q, lon: sx / n / Q };
    });
  }

  /** Every town's rings with its ward (x = lon, y = lat, in 1e-5°), to draw a map of the wards. */
  forEachRing(fn: (ward: string, ring: Int32Array) => void): void {
    for (const t of this.towns) for (const r of t.rings) fn(t.ward, r);
  }

  lookup(lat: number, lon: number): AreaHit | null {
    const x = Math.round(lon * Q);
    const y = Math.round(lat * Q);
    const candidates = this.grid.get(`${Math.floor(x / CELL)}/${Math.floor(y / CELL)}`) ?? [];
    for (const i of candidates) {
      const t = this.towns[i];
      const isInBox = x >= t.bbox[0] && x <= t.bbox[2] && y >= t.bbox[1] && y <= t.bbox[3];
      if (isInBox && insideRings(t.rings, x, y))
        return { ward: t.ward, town: t.town, density: t.density, dayDensity: t.dayDensity };
    }
    return null;
  }
}

export function encodeRing(ring: number[]): number[] {
  const out: number[] = [];
  let px = 0;
  let py = 0;
  for (let i = 0; i < ring.length; i += 2) {
    const x = Math.round(ring[i] * Q);
    const y = Math.round(ring[i + 1] * Q);
    out.push(x - px, y - py);
    px = x;
    py = y;
  }
  return out;
}

function decodeRing(deltas: number[]): Int32Array {
  const out = new Int32Array(deltas.length);
  let x = 0;
  let y = 0;
  for (let i = 0; i < deltas.length; i += 2) {
    x += deltas[i];
    y += deltas[i + 1];
    out[i] = x;
    out[i + 1] = y;
  }
  return out;
}

/** Even-odd rule over all rings, so shapefile holes need no special handling. */
function insideRings(rings: Int32Array[], x: number, y: number): boolean {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const yi = r[i + 1];
      const yj = r[j + 1];
      const crosses = yi > y !== yj > y && x < ((r[j] - r[i]) * (y - yi)) / (yj - yi) + r[i];
      if (crosses) inside = !inside;
    }
  }
  return inside;
}
