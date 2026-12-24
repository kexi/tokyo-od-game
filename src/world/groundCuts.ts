import { Vector3 } from "../gpu";
import type { XwChunk } from "../expressway/format";
import { TERRAIN_ZOOM } from "../config";
import type { LocalFrame } from "../geo/frame";
import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../geo/tiles";
import { boreHoles } from "./expresswayBore";
import type { GroundWater } from "./terrain";
import { coverage, WATER_ZOOM, type WaterPolygon } from "./waterGeometry";

/**
 * A point test over a z15 chunk (u east, v south, 0–1), with `within`: the test for the points of a
 * box of the chunk, from only the outlines that matter there, or null when no hole reaches the box.
 * `isAll`: the whole box is in a hole.
 */
export type CutTest = ((u: number, v: number) => boolean) & {
  readonly isAll: boolean;
  within(u0: number, v0: number, u1: number, v1: number): CutTest | null;
};

/** Pixels a side of a z15 chunk's cut-out (~2 m: the walls are drawn to the hole's edge). */
const SIZE = 512;

/**
 * The terrain's cut-outs (P9): the water layer's (rivers, the bay) and, over the expressway's cuts
 * and the portals of its tunnels, the ground taken away so the road below shows (expresswayBore.ts
 * boreHoles). The terrain asks one provider (GroundWater); this one answers for both. The expressway
 * part is also offered as an exact test (`cutTest`): the terrain clips its collider to the holes
 * (terrainCut.ts), where water only drops the triangles wholly on it (a triangle spanning a cut would
 * roof it over, and dropping whole triangles left the ground beside a portal bare).
 *
 * Why not cut the terrain's mesh itself: its 15 m grid cannot follow a 12 m wide cut, and the water
 * already cuts the ground by a mask per z15 chunk, which this extends.
 */
export class GroundCuts implements GroundWater {
  /** Expressway holes by z15 chunk ("x/y"), in global z16 tile units (as water polygons). */
  private readonly holes = new Map<string, WaterPolygon[]>();
  private readonly versions = new Map<string, number>();
  /** The mask of a z15 chunk's first `holes` holes (cutAt). */
  private readonly cache = new Map<string, { holes: number; data: Uint8Array }>();
  private readonly seen = new Set<string>();
  /**
   * Every hole in the order it came: `ringsLonLat` lists them so, and CutRelay takes the new ones
   * from its end. Why not the z15 map's order: a later hole in an earlier key landed mid-list and
   * the relay skipped it (PR #71 review W2).
   */
  private readonly arrivals: WaterPolygon[] = [];
  /** Each arrival's outline's box, in the same order. */
  private readonly boxes: Array<[number, number, number, number]> = [];

  constructor(private readonly water: GroundWater | null) {}

  /** Cut the ground over a chunk of the expressway (nothing for a viaduct). Idempotent per chunk. */
  addChunk(chunk: XwChunk): void {
    if (this.seen.has(chunk.id)) return;
    this.seen.add(chunk.id);
    const polys = boreHoles(chunk, (lon, lat) => [lonToTileX(lon, WATER_ZOOM), latToTileY(lat, WATER_ZOOM)]);
    const k = 2 ** (WATER_ZOOM - TERRAIN_ZOOM);
    for (const poly of polys) {
      this.arrivals.push(poly);
      this.boxes.push(boxOf(poly[0]));
      const ring = poly[0];
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let i = 0; i + 1 < ring.length; i += 2) {
        x0 = Math.min(x0, ring[i]);
        x1 = Math.max(x1, ring[i]);
        y0 = Math.min(y0, ring[i + 1]);
        y1 = Math.max(y1, ring[i + 1]);
      }
      for (let ty = Math.floor(y0 / k); ty <= Math.floor(y1 / k); ty++) {
        for (let tx = Math.floor(x0 / k); tx <= Math.floor(x1 / k); tx++) {
          const key = `${tx}/${ty}`;
          this.holes.set(key, [...(this.holes.get(key) ?? []), poly]);
          this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
        }
      }
    }
  }

  /** Every hole as a lon/lat ring, in the order they came (the buildings leave out what stands in one). */
  ringsLonLat(): Array<Array<[number, number]>> {
    const out: Array<Array<[number, number]>> = [];
    for (const poly of this.arrivals) {
      const ring: Array<[number, number]> = [];
      for (let i = 0; i + 1 < poly[0].length; i += 2)
        ring.push([tileXToLon(poly[0][i], WATER_ZOOM), tileYToLat(poly[0][i + 1], WATER_ZOOM)]);
      out.push(ring);
    }
    return out;
  }

  /** Whether any hole has been cut (the road surfaces and pavements skip their test without one). */
  isEmpty(): boolean {
    return this.holes.size === 0;
  }

  /** How many holes have come so far (it only grows): a cache of something made from them keys on it. */
  get count(): number {
    return this.arrivals.length;
  }

  /** Whether a point (lon/lat) lies in a hole: the ground there is taken away for a cut or portal. */
  containsLonLat(lon: number, lat: number): boolean {
    const x = lonToTileX(lon, WATER_ZOOM);
    const y = latToTileY(lat, WATER_ZOOM);
    const k = 2 ** (WATER_ZOOM - TERRAIN_ZOOM);
    const polys = this.holes.get(`${Math.floor(x / k)}/${Math.floor(y / k)}`) ?? [];
    return polys.some((poly) => isInside(poly[0], x, y));
  }

  /**
   * Whether a ring (flat lon/lat pairs) reaches into a hole: a vertex or a point every ~2 m of its
   * edges in one, or a hole's vertex inside it. The pavements drop such a polygon (its kerb and
   * collider would roof the cut over); a ring wholly inside a hole is caught by its vertices.
   */
  touchesLonLat(ring: readonly number[]): boolean {
    if (this.isEmpty()) return false;
    const n = ring.length / 2;
    const tiles: number[] = [];
    for (let i = 0; i < n; i++)
      tiles.push(lonToTileX(ring[i * 2], WATER_ZOOM), latToTileY(ring[i * 2 + 1], WATER_ZOOM));
    // Neither can reach into the other where their boxes are apart, as nearly every pavement's and every
    // hole's are: asked point by point, a load's pavements took 60 ms in one frame.
    const [x0, y0, x1, y1] = boxOf(tiles);
    const near = this.arrivals.filter((_, i) => {
      const [hx0, hy0, hx1, hy1] = this.boxes[i];
      return hx0 <= x1 && hx1 >= x0 && hy0 <= y1 && hy1 >= y0;
    });
    if (near.length === 0) return false;
    const STEP_DEG = 2e-5;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = [ring[i * 2], ring[i * 2 + 1]];
      const [bx, by] = [ring[((i + 1) % n) * 2], ring[((i + 1) % n) * 2 + 1]];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / STEP_DEG));
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        if (this.containsLonLat(ax + (bx - ax) * t, ay + (by - ay) * t)) return true;
      }
    }
    for (const [hole] of near)
      for (let i = 0; i + 1 < hole.length; i += 2) if (isInside(tiles, hole[i], hole[i + 1])) return true;
    return false;
  }

  versionAt(x: number, y: number): number {
    // Distinct for every pair of versions (the water's count up by small steps).
    return (this.water?.versionAt(x, y) ?? 0) * 4096 + (this.versions.get(`${x}/${y}`) ?? 0);
  }

  maskAt(x: number, y: number): { data: Uint8Array; size: number } | null {
    const wet = this.water?.maskAt(x, y) ?? null;
    const cut = this.cutAt(x, y);
    if (!cut) return wet;
    if (!wet) return cut;
    // Both: drawn at the finer of the two sizes (nearest pixel), the larger share per pixel.
    const size = Math.max(wet.size, cut.size);
    const data = new Uint8Array(size * size);
    const sample = (m: { data: Uint8Array; size: number }, i: number, j: number) =>
      m.data[Math.floor((j * m.size) / size) * m.size + Math.floor((i * m.size) / size)];
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) data[j * size + i] = Math.max(sample(wet, i, j), sample(cut, i, j));
    return { data, size };
  }

  /**
   * The exact test of the expressway's holes over a z15 chunk (u east, v south, 0–1 across it), or
   * null when none reaches it: the terrain clips its collider to it (terrainCut.ts).
   */
  cutTest(x: number, y: number): CutTest | null {
    const polys = this.holes.get(`${x}/${y}`);
    if (!polys) return null;
    const k = 2 ** (WATER_ZOOM - TERRAIN_ZOOM);
    const testOf = (outlines: Outline[]): CutTest => {
      const test = (u: number, v: number) => {
        const px = (x + u) * k;
        const py = (y + v) * k;
        return outlines.some((outline) => isInOutline(outline, px, py));
      };
      const within = (u0: number, v0: number, u1: number, v1: number): CutTest | null => {
        const near: Outline[] = [];
        for (const outline of outlines) {
          const part = outlineIn(outline, (x + u0) * k, (y + v0) * k, (x + u1) * k, (y + v1) * k);
          const isClear = part.edges.length === 0 && !part.isFilled;
          if (!isClear) near.push(part);
        }
        return near.length === 0 ? null : testOf(near);
      };
      const isAll = outlines.some((o) => o.edges.length === 0 && o.isFilled);
      return Object.assign(test, { isAll, within });
    };
    return testOf(polys.map((poly) => ({ edges: edgesOf(poly[0]), isFilled: false })));
  }

  /** The expressway's holes alone over a z15 chunk (rows north first, 0–255), or null if none. */
  cutAt(x: number, y: number): { data: Uint8Array; size: number } | null {
    const key = `${x}/${y}`;
    const polys = this.holes.get(key);
    if (!polys) return null;
    const cached = this.cache.get(key);
    if (cached?.holes === polys.length) return { data: cached.data, size: SIZE };
    const k = 2 ** (WATER_ZOOM - TERRAIN_ZOOM);
    // One polygon at a time: the raster is even–odd, and two stretches that overlap on a curve would
    // cancel where they overlap. The shares added (up to all of a pixel), not the larger kept: two chunks' holes meet edge to
    // edge at their shared station, and with the larger the pixels on that line kept half each, so
    // the terrain showed through as a seam across the road (P2.7-6 PR 7b, the terrain probe: every
    // point over a road there was on such a line). Where two overlap the sum only cuts a little more.
    // Holes only come, at the list's end: the new ones are added to the last sum. Made from the first
    // each time, a chunk's twelve took 33 ms again with every one that came. A copy, as the last sum
    // may still be a texture's.
    const data = cached ? cached.data.slice() : new Uint8Array(SIZE * SIZE);
    for (const poly of polys.slice(cached?.holes ?? 0)) {
      const one = coverage([poly], x * k, y * k, k, SIZE);
      for (let i = 0; i < one.length; i++) data[i] = Math.min(255, data[i] + one[i]);
    }
    this.cache.set(key, { holes: polys.length, data });
    return { data, size: SIZE };
  }
}

/** Even–odd point-in-polygon of a flat ring [x0, y0, x1, y1, …]. */
function isInside(ring: readonly number[], x: number, y: number): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const yi = ring[i * 2 + 1];
    const yj = ring[j * 2 + 1];
    const isCrossing = yi > y !== yj > y;
    if (!isCrossing) continue;
    const xCross = ring[i * 2] + ((y - yi) / (yj - yi)) * (ring[j * 2] - ring[i * 2]);
    if (x < xCross) inside = !inside;
  }
  return inside;
}

/**
 * A hole's outline as far as the points of some box go: the edges to count crossings of ([x, y] of
 * each vertex, then of the one before it), and whether a point past none of them is inside (`isFilled`).
 */
type Outline = { edges: number[]; isFilled: boolean };

function edgesOf(ring: readonly number[]): number[] {
  const edges: number[] = [];
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++)
    edges.push(ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]);
  return edges;
}

/** isInside, of an outline. */
function isInOutline({ edges, isFilled }: Outline, x: number, y: number): boolean {
  let inside = isFilled;
  for (let e = 0; e < edges.length; e += 4) {
    const yi = edges[e + 1];
    const yj = edges[e + 3];
    const isCrossing = yi > y !== yj > y;
    if (!isCrossing) continue;
    const xCross = edges[e] + ((y - yi) / (yj - yi)) * (edges[e + 2] - edges[e]);
    if (x < xCross) inside = !inside;
  }
  return inside;
}

/**
 * The outline for the points of a box: without the edges none of them counts, and those every one of
 * them counts taken into `isFilled`. With no edge left the box is wholly in the hole or clear of it.
 * Why not the outline's box alone: a long curve's reaches far beside the hole, and the ground there
 * asked every edge of it at every piece's corner (terrainCut.ts).
 */
function outlineIn(outline: Outline, x0: number, y0: number, x1: number, y1: number): Outline {
  const from = outline.edges;
  const edges: number[] = [];
  let isFilled = outline.isFilled;
  /** Whether an edge may run through the box: where none does, one point of it answers for all. */
  let isMixed = false;
  for (let e = 0; e < from.length; e += 4) {
    const top = Math.min(from[e + 1], from[e + 3]);
    const bottom = Math.max(from[e + 1], from[e + 3]);
    const isBeside = bottom <= y0 || top > y1 || Math.max(from[e], from[e + 2]) < x0;
    if (isBeside) continue;
    const isPast = Math.min(from[e], from[e + 2]) > x1;
    if (isPast && top <= y0 && bottom > y1) {
      isFilled = !isFilled;
      continue;
    }
    isMixed ||= !isPast;
    edges.push(from[e], from[e + 1], from[e + 2], from[e + 3]);
  }
  if (isMixed) return { edges, isFilled };
  return { edges: [], isFilled: isInOutline({ edges, isFilled }, x0, y0) };
}

/** Bounding box [x0, y0, x1, y1] of a flat ring. */
function boxOf(ring: readonly number[]): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    x0 = Math.min(x0, ring[i]);
    x1 = Math.max(x1, ring[i]);
    y0 = Math.min(y0, ring[i + 1]);
    y1 = Math.max(y1, ring[i + 1]);
  }
  return [x0, y0, x1, y1];
}

/** How many triangles are asked for between two turns (dropCutSteps): about 1 ms with holes near. */
const CUT_STEP_TRIANGLES = 2000;

/** The road triangles (indices into `pos`, x y z per vertex) left once those in a hole are dropped. */
export function* dropCutSteps(
  pos: readonly number[],
  idx: number[],
  cut: (x: number, z: number) => boolean,
): Generator<void, number[]> {
  const kept: number[] = [];
  for (let t = 0; t + 2 < idx.length; t += 3) {
    if (t > 0 && t % (3 * CUT_STEP_TRIANGLES) === 0) yield;
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    const x = (pos[a] + pos[b] + pos[c]) / 3;
    const z = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3;
    // Any corner in the hole as well as the centre: a long road triangle with its centre outside
    // reached into the cut as a wedge through the retaining wall (P2.7-5, 麻布台's south portal).
    // Why not clip at the outline: the walls stand over the hole's edge, so a triangle short of it
    // leaves no gap to see; a clip of every road triangle against every ring costs far more.
    const isCut = cut(x, z) || cut(pos[a], pos[a + 2]) || cut(pos[b], pos[b + 2]) || cut(pos[c], pos[c + 2]);
    if (!isCut) kept.push(idx[t], idx[t + 1], idx[t + 2]);
  }
  return kept;
}

/** The side of the cells the holes' boxes are looked up by (m). */
const CUT_CELL_M = 64;
/** A cell of the frame as one number: a street build asks for hundreds of thousands. */
const cutCell = (cx: number, cz: number) => (cx + 0x8000) * 0x10000 + (cz + 0x8000);

/** How far past a hole's corners its box in a local frame reaches (m): the frame is flat, the earth not. */
const LOCAL_BOX_MARGIN_M = 2;

/**
 * Whether a local point (x east, z south, `frameOf()`'s) lies in a hole, for the many points of a
 * street build (RoadSurface.cutAt, RoadAreaSurface.cutAt: every corner of every triangle). A point
 * outside every hole's box in the frame is answered at once; only the rest go to geodetic and the
 * exact test. The boxes are made again when the frame or the holes change. Why: toGeodetic is
 * ~0.4 µs and dropCut asks it four times a triangle in one step, and most triangles lie far from any
 * hole (the warp's long frames, knowledge/perf-baseline.md: roadSurface dropCut → cutAt →
 * toGeodetic). The boxes are looked up by cell: gone through one by one, they were 60–80 % of it.
 */
export function localCutTest(cuts: GroundCuts, frameOf: () => LocalFrame): (x: number, z: number) => boolean {
  let boxes = new Map<number, number[]>();
  let boxFrame: LocalFrame | null = null;
  let boxCount = -1;
  const corner = new Vector3();
  const point = new Vector3();
  return (x, z) => {
    if (cuts.isEmpty()) return false;
    const frame = frameOf();
    const isStale = frame !== boxFrame || cuts.count !== boxCount;
    if (isStale) {
      boxes = new Map();
      for (const ring of cuts.ringsLonLat()) {
        let x0 = Infinity;
        let z0 = Infinity;
        let x1 = -Infinity;
        let z1 = -Infinity;
        for (const [lon, lat] of ring) {
          frame.toLocal(lat, lon, 0, corner);
          x0 = Math.min(x0, corner.x);
          x1 = Math.max(x1, corner.x);
          z0 = Math.min(z0, corner.z);
          z1 = Math.max(z1, corner.z);
        }
        const m = LOCAL_BOX_MARGIN_M;
        const box = [x0 - m, z0 - m, x1 + m, z1 + m];
        const [cx0, cz0, cx1, cz1] = box.map((v) => Math.floor(v / CUT_CELL_M));
        for (let cx = cx0; cx <= cx1; cx++)
          for (let cz = cz0; cz <= cz1; cz++) {
            const key = cutCell(cx, cz);
            const list = boxes.get(key);
            if (list) list.push(...box);
            else boxes.set(key, [...box]);
          }
      }
      boxFrame = frame;
      boxCount = cuts.count;
    }
    const here = boxes.get(cutCell(Math.floor(x / CUT_CELL_M), Math.floor(z / CUT_CELL_M)));
    if (!here) return false;
    let isNear = false;
    for (let i = 0; i < here.length && !isNear; i += 4)
      isNear = x >= here[i] && x <= here[i + 2] && z >= here[i + 1] && z <= here[i + 3];
    if (!isNear) return false;
    const g = frame.toGeodetic(point.set(x, 0, z));
    return cuts.containsLonLat(g.lon, g.lat);
  };
}

type Ring = Array<[number, number]>;

/**
 * When the streets and pavements are laid again round new holes (main.ts): the holes not laid round
 * yet, and those that came while the streets were loading, held until the load is done. Why held:
 * the pavements of that load come on their own and may already be built without the hole, and the
 * relay used to be skipped then and never run, so a PLATEAU 歩道 kept its kerb inside 麻布台's box
 * as a pale slab (P2.7-5; the view shooter's --pick found an unnamed Mesh 4.5 m off, no vertex colour).
 */
export class CutRelay {
  private relayed = 0;
  private pending: Ring[] = [];

  /**
   * The holes to lay round now, given every hole so far, whether one of them lies in the area laid
   * and whether the streets are loading; null when there is nothing to lay (or it waits for the load).
   */
  take(
    holes: readonly Ring[],
    isInArea: (rings: readonly Ring[]) => boolean,
    isLoading: boolean,
  ): Ring[] | null {
    const fresh = [...this.pending, ...holes.slice(this.relayed)];
    this.relayed = holes.length;
    this.pending = [];
    const isNothing = fresh.length === 0 || !isInArea(fresh);
    if (isNothing) return null;
    if (isLoading) {
      this.pending = fresh;
      return null;
    }
    return fresh;
  }

  /** Whether holes wait for the load to finish. */
  get hasPending(): boolean {
    return this.pending.length > 0;
  }

  /**
   * Whether the end of the load will lay round holes (take() then returns some): holes wait for it
   * and one lies in the area laid. Why not hasPending alone: a 移動 ends a load without take(), and
   * the holes it held, far from the next load's area, then wait through that load and are not laid.
   */
  willRelay(isInArea: (rings: readonly Ring[]) => boolean): boolean {
    return this.hasPending && isInArea(this.pending);
  }
}
