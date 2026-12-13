import { Vector3 } from "../gpu";
import type { LocalFrame } from "../geo/frame";

/** Cell size of the index (m). */
const CELL = 32;

type LocalPolygon<K, P> = {
  kind: K;
  source: P;
  rings: Array<Array<{ x: number; z: number }>>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
};

function insideRing(x: number, z: number, ring: ReadonlyArray<{ x: number; z: number }>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    const crosses = a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

/**
 * Lon / lat polygons (outer ring, then holes) of some kinds, in a local frame, with a 32 m grid to
 * ask which kind a ground point is on. The shape rules (S4's sidewalks) and the street network's
 * fit to PLATEAU's carriageway (plateauRoads.ts) read the same one.
 */
export class PolygonIndex<
  K extends string,
  P extends { kind: K; rings: readonly number[][] } = { kind: K; rings: readonly number[][] },
> {
  private readonly polys: Array<LocalPolygon<K, P>> = [];
  private readonly cells = new Map<string, number[]>();

  constructor(polygons: ReadonlyArray<P>, frame: LocalFrame) {
    const v = new Vector3();
    for (const poly of polygons) {
      const rings = poly.rings.map((ring) => {
        const pts: Array<{ x: number; z: number }> = [];
        for (let i = 0; i + 1 < ring.length; i += 2) {
          frame.toLocal(ring[i + 1], ring[i], frame.origin.h, v);
          pts.push({ x: v.x, z: v.z });
        }
        return pts;
      });
      if (rings.length === 0 || rings[0].length < 3) continue;
      const xs = rings[0].map((p) => p.x);
      const zs = rings[0].map((p) => p.z);
      const p: LocalPolygon<K, P> = {
        kind: poly.kind,
        source: poly,
        rings,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minZ: Math.min(...zs),
        maxZ: Math.max(...zs),
      };
      const k = this.polys.push(p) - 1;
      for (let cx = Math.floor(p.minX / CELL); cx <= Math.floor(p.maxX / CELL); cx++)
        for (let cz = Math.floor(p.minZ / CELL); cz <= Math.floor(p.maxZ / CELL); cz++) {
          const key = `${cx},${cz}`;
          const list = this.cells.get(key) ?? [];
          list.push(k);
          this.cells.set(key, list);
        }
    }
  }

  get size(): number {
    return this.polys.length;
  }

  /** Whether (x, z) is inside a polygon of one of `kinds` (inside its outer ring and none of its holes). */
  has(x: number, z: number, kinds: ReadonlySet<K> | null = null): boolean {
    return this.first(x, z, kinds) !== null;
  }

  /** The first polygon of one of `kinds` that (x, z) is inside, as it was given, or null. */
  first(x: number, z: number, kinds: ReadonlySet<K> | null = null): P | null {
    for (const k of this.cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      const p = this.polys[k];
      if (kinds && !kinds.has(p.kind)) continue;
      const isOutside = x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ;
      if (isOutside || !insideRing(x, z, p.rings[0])) continue;
      const isInHole = p.rings.slice(1).some((hole) => insideRing(x, z, hole));
      if (!isInHole) return p.source;
    }
    return null;
  }
}
