import { ShapeUtils, Vector2 } from "../gpu";
import type { GridOf } from "./terrainSurface";

/** A point this near a crease (grid units, ~1.5 mm) is on it, so no sliver is cut off beside it. */
const ON = 1e-4;
/** A triangle smaller than this (m²) is a collinear run: dropped, as the Rapier trimesh gets it. */
const MIN_AREA = 1e-6;

/** The three families of the drawn mesh's creases, each a whole value of one of these. */
type Crease = (i: number, j: number) => number;
export const CREASES: readonly Crease[] = [(i) => i, (_, j) => j, (i, j) => i + j];

/** Whole values strictly between lo and hi, further than ON from both, ascending. */
function wholeBetween(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let w = Math.floor(lo + ON) + 1; w < hi - ON; w++) out.push(w);
  return out;
}

/** Is there a whole value strictly between lo and hi, further than ON from both? */
const hasWholeBetween = (lo: number, hi: number) => Math.floor(lo + ON) + 1 < hi - ON;

/**
 * Where a point is, to the millimetre (below ON's 1.5 mm): two cuts of one edge from either side land
 * on one key. How: x and z in mm packed in one number, exact while |z| < 33 km (2^25 mm).
 */
const keyOf = (x: number, z: number) => Math.round(x * 1e3) * 2 ** 26 + Math.round(z * 1e3);

/** The points of a polygon's paving with their grid coordinates; a point made on an edge is made once. */
class Points {
  readonly pts: Vector2[] = [];
  private readonly gi: number[] = [];
  private readonly gj: number[] = [];
  private readonly made = new Map<number, number>();

  add(p: Vector2, i: number, j: number): number {
    const k = this.pts.length;
    this.pts.push(p);
    this.gi.push(i);
    this.gj.push(j);
    const key = keyOf(p.x, p.y);
    if (!this.made.has(key)) this.made.set(key, k);
    return k;
  }

  crease(k: number, f: Crease): number {
    return f(this.gi[k], this.gj[k]);
  }

  /** Does any crease pass through the triangle (a, b, c), away from its corners? */
  isCrossed(a: number, b: number, c: number): boolean {
    for (const f of CREASES) {
      const fa = this.crease(a, f);
      const fb = this.crease(b, f);
      const fc = this.crease(c, f);
      if (hasWholeBetween(Math.min(fa, fb, fc), Math.max(fa, fb, fc))) return true;
    }
    return false;
  }

  /**
   * The point a fraction t from p to q. How: a key on its position (1 mm), so the two triangles
   * either side of an edge share the point they each cut it at, and a cut that lands on a ring's
   * crossing takes it. The triangulator (earcut) leaves out a ring point in line with its neighbours
   * (most crossings on a straight side), so its triangles span the side and the cut finds the point
   * again: the ring edges stay the triangles' edges and the kerb meets the paving.
   * Why not a key on (edge, crease): an edge already cut by one family is cut by the next in pieces,
   * which the two triangles name apart.
   */
  between(p: number, q: number, t: number): number {
    const a = this.pts[p];
    const b = this.pts[q];
    const x = a.x + (b.x - a.x) * t;
    const z = a.y + (b.y - a.y) * t;
    const known = this.made.get(keyOf(x, z));
    if (known !== undefined) return known;
    return this.add(
      new Vector2(x, z),
      this.gi[p] + (this.gi[q] - this.gi[p]) * t,
      this.gj[p] + (this.gj[q] - this.gj[p]) * t,
    );
  }
}

/** A ring with a vertex wherever one of its edges crosses a crease (one where two cross together). */
function ringOnCreases(ring: Vector2[], gridOf: GridOf, points: Points): Vector2[] {
  const grid = ring.map((p) => gridOf(p.x, p.y));
  const out: Vector2[] = [];
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    const ga = grid[k];
    const gb = grid[(k + 1) % ring.length];
    points.add(a, ga.i, ga.j);
    out.push(a);
    const ts: number[] = [];
    for (const f of CREASES) {
      const fa = f(ga.i, ga.j);
      const fb = f(gb.i, gb.j);
      for (const w of wholeBetween(Math.min(fa, fb), Math.max(fa, fb))) ts.push((w - fa) / (fb - fa));
    }
    ts.sort((p, q) => p - q);
    const span = Math.hypot(gb.i - ga.i, gb.j - ga.j);
    let last = 0;
    for (const t of ts) {
      // Through one of the mesh's vertices the three families cross at one point: one vertex.
      const isApart = (t - last) * span > ON;
      if (!isApart) continue;
      const p = a.clone().lerp(b, t);
      points.add(p, ga.i + (gb.i - ga.i) * t, ga.j + (gb.j - ga.j) * t);
      out.push(p);
      last = t;
    }
  }
  return out;
}

/** A convex polygon split along the crease f = w: the part at or below it, and the part at or above. */
function splitAt(poly: number[], f: Crease, w: number, points: Points): [number[], number[]] {
  const below: number[] = [];
  const above: number[] = [];
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k];
    const q = poly[(k + 1) % poly.length];
    const sp = points.crease(p, f) - w;
    const sq = points.crease(q, f) - w;
    if (sp <= ON) below.push(p);
    if (sp >= -ON) above.push(p);
    const isCrossing = (sp < -ON && sq > ON) || (sp > ON && sq < -ON);
    if (!isCrossing) continue;
    const m = points.between(p, q, sp / (sp - sq));
    below.push(m);
    above.push(m);
  }
  return [below, above];
}

/** A triangle cut along every crease through it, into convex pieces inside one mesh triangle each. */
function piecesOf(tri: number[], points: Points): number[][] {
  // Most of a densely ringed polygon's triangles lie inside one mesh triangle already.
  const isWhole = !points.isCrossed(tri[0], tri[1], tri[2]);
  if (isWhole) return [tri];
  let pieces = [tri];
  for (const f of CREASES) {
    const next: number[][] = [];
    for (const poly of pieces) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const k of poly) {
        const v = points.crease(k, f);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      let rest = poly;
      for (const w of wholeBetween(lo, hi)) {
        const [below, above] = splitAt(rest, f, w, points);
        if (below.length >= 3) next.push(below);
        rest = above;
      }
      if (rest.length >= 3) next.push(rest);
    }
    pieces = next;
  }
  return pieces;
}

/**
 * A pavement polygon's paving, cut along the drawn ground's creases (terrainSurface.ts gridI, gridJ:
 * the lines i = n, j = n and i + j = n), so every triangle lies inside one of the mesh's triangles,
 * where the ground is a plane: ground + KERB at its corners is ground + KERB all over it, and a person
 * at groundY + KERB stands on its top.
 * How: the rings get a vertex wherever an edge crosses a crease (the kerb along them follows the
 * ground too), the polygon is triangulated from the rings as before, and each triangle is split along
 * the creases through it into convex pieces, fanned into triangles. `rings` are the cut rings, `pts`
 * their points in order (as `rings.flat()`) and then the points made inside, `tris` index `pts`.
 * Why not more ring vertices (EDGE_STEP) or a finer mesh: a chord between two points either side of a
 * crease leaves the plane by up to (slope change × length / 4) however short it is (0.27 m over p0's
 * cut at 4 m, ground-unify.md 6.6), and a wide pavement's triangles span tens of metres.
 * Why not cut the polygon into pieces before triangulating: every ring edge gets a kerb face and a
 * collider wall (pavements.ts), so each cut would stand a wall inside the paving.
 */
export function pavingOnCreases(
  rings: Vector2[][],
  gridOf: GridOf,
): { rings: Vector2[][]; pts: Vector2[]; tris: number[][] } {
  const points = new Points();
  const cut = rings.map((ring) => ringOnCreases(ring, gridOf, points));
  const tris: number[][] = [];
  for (const tri of ShapeUtils.triangulateShape(cut[0], cut.slice(1))) {
    for (const piece of piecesOf(tri, points)) {
      for (let k = 1; k + 1 < piece.length; k++) {
        const a = points.pts[piece[0]];
        const b = points.pts[piece[k]];
        const c = points.pts[piece[k + 1]];
        const area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
        const isSliver = area < MIN_AREA;
        if (isSliver) continue;
        tris.push([piece[0], piece[k], piece[k + 1]]);
      }
    }
  }
  return { rings: cut, pts: points.pts, tris };
}
