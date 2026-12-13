import { Vector2 } from "../gpu";
import { CROSSWALK_STEP, CUT_DOWN_HALF, CUT_DOWN_RAMP, KERB } from "./kerb";
import { PAVEMENT_GRADE } from "../law/roadStandards";
import type { Crossing } from "./regulations";
import { usesGroundSurface } from "./roadClass";
import type { RoadGraph } from "./roads";
import { sidewalkEdge } from "./shapeRules/sidewalkRules";
import { CUT_DOWN_FLAT } from "./streetAssumptions";

/**
 * 横断歩道の切り下げ (knowledge/sidewalk-rules.md, PR 3): where a 横断歩道 meets the 歩道, the
 * paving comes down to a 2 cm step over the carriageway (移動等円滑化基準 第9条) and rises back to
 * the kerb's 15 cm at 5 % (第6条). One cut-down a crossing: a rectangle on the crossing's centre,
 * flat (CROSSWALK_STEP) for the crosswalk's depth along the street (CUT_DOWN_HALF either side) and
 * across it out to CUT_DOWN_FLAT past where the 歩道 begins on each side, then a ramp of
 * CUT_DOWN_RAMP on every side. It lowers whatever paving lies in it, so a 島 the crossing passes
 * over comes down too.
 * Where the 歩道 begins: where paving begins on the crossing's line (off it, then on it) from
 * SCAN_INSIDE inside the street's 歩道 edge (sidewalkEdge) out to SCAN_REACH past it, else that edge. Why look: GSI's line lies off
 * PLATEAU's paving by metres in places (丸の内's fixture: 120 of 175 ends 1–7 m past the edge), and
 * a cut-down short of the 歩道 leaves the 15 cm step the crossing was to lose.
 */
export type KerbCutDown = {
  /** The crossing's centre on the street (local x, z). */
  x: number;
  z: number;
  /** The street's direction there (unit, x and z). */
  dx: number;
  dz: number;
  /**
   * How far across the street (m, from the centre) the flat reaches: on the side at +(dz, −dx)
   * from the centre, and on the other.
   */
  flat: [number, number];
  /**
   * Where the 歩道 begins across the street (m from the centre, the same two sides), as the scan found
   * it: the flat starts no nearer than the street's 歩道 edge, the paving may start up to SCAN_INSIDE
   * before it. The 誘導用ブロック stand back from here (tactilePaving.ts). Absent: flat − CUT_DOWN_FLAT.
   */
  begins?: [number, number];
};

/**
 * How low a cut-down comes and how long its ramp back up to KERB is (m). The law's (LAW_CUT_DOWN)
 * is CROSSWALK_STEP over the carriageway, what the shape rules judge; the paving the game draws
 * takes its own step over the drawn asphalt (cutDownShape, pavements.ts DRAWN_CUT_DOWN).
 */
export type CutDownShape = { step: number; ramp: number };

/** A cut-down down to `step` (m), rising back to KERB at the 歩道's grade along (第6条, 5 %). */
export const cutDownShape = (step: number): CutDownShape => ({
  step,
  ramp: (KERB - step) / PAVEMENT_GRADE.value.along.standard,
});

/** The law's cut-down: 2 cm (第9条), 2.6 m of ramp. */
export const LAW_CUT_DOWN: CutDownShape = { step: CROSSWALK_STEP, ramp: CUT_DOWN_RAMP };

/** Where the scan for a crossing's 歩道 starts, inside the street's 歩道 edge (m). */
const SCAN_INSIDE = 2;
/** …and how far past the edge it looks (m): the sidewalk rules' 12 m cap on where a 歩道 starts. */
const SCAN_REACH = 12;
const SCAN_STEP = 0.25;

/**
 * The cut-downs of the regulations' 横断歩道 (applyRegulations), on streets on the ground, against
 * the paving drawn (`onPaving`, local x, z; absent: the 歩道 begins at the street's 歩道 edge).
 */
export function crosswalkCutDowns(
  graph: RoadGraph,
  crossings: readonly Crossing[],
  onPaving?: (x: number, z: number) => boolean,
): KerbCutDown[] {
  const out: KerbCutDown[] = [];
  for (const c of crossings) {
    if (!usesGroundSurface(c.seg.line)) continue;
    const { pos, dir } = graph.sample(c.seg, c.s);
    const len = Math.hypot(dir.x, dir.z) || 1;
    const [dx, dz] = [dir.x / len, dir.z / len];
    const edge = sidewalkEdge(c.seg);
    const beginsAt = (side: 1 | -1) => {
      if (!onPaving) return edge;
      // Where paving begins past the carriageway: a street drawn on a 歩道 (S4) starts on paving.
      let wasOn = true;
      for (let d = 0; d <= edge + SCAN_REACH; d += SCAN_STEP) {
        const isOn = onPaving(pos.x + side * dz * d, pos.z - side * dx * d);
        if (isOn && !wasOn && d >= edge - SCAN_INSIDE) return d;
        wasOn = isOn;
      }
      return edge;
    };
    const begins: [number, number] = [beginsAt(1), beginsAt(-1)];
    const flat: [number, number] = [
      Math.max(edge, begins[0]) + CUT_DOWN_FLAT.value,
      Math.max(edge, begins[1]) + CUT_DOWN_FLAT.value,
    ];
    out.push({ x: pos.x, z: pos.z, dx, dz, flat, begins });
  }
  return out;
}

/**
 * Which of a cut-down's linear pieces (x, z) lies on: 0 the flat, 1 / 2 the ramp along the street
 * ahead / behind, 3 / 4 the ramp across it on the +(dz, −dx) side / the other, TOP outside. The kerb
 * is linear on each, and each but TOP is convex: a triangle with its corners on one of them is flat
 * to the kerb (it bends only where they meet).
 */
export function cutDownPiece(c: KerbCutDown, x: number, z: number, s = LAW_CUT_DOWN): number {
  const ox = x - c.x;
  const oz = z - c.z;
  const along = ox * c.dx + oz * c.dz;
  const across = ox * c.dz - oz * c.dx;
  const ea = Math.abs(along) - CUT_DOWN_HALF;
  const eb = across >= 0 ? across - c.flat[0] : -across - c.flat[1];
  const most = Math.max(ea, eb);
  if (most <= 0) return 0;
  if (most >= s.ramp) return TOP;
  if (ea >= eb) return along >= 0 ? 1 : 2;
  return across >= 0 ? 3 : 4;
}

/** The kerb (m over the carriageway) one cut-down leaves at (x, z): KERB outside it. */
export function cutDownKerb(c: KerbCutDown, x: number, z: number, s = LAW_CUT_DOWN): number {
  const ox = x - c.x;
  const oz = z - c.z;
  const along = Math.abs(ox * c.dx + oz * c.dz);
  const across = ox * c.dz - oz * c.dx;
  const beyond = across >= 0 ? across - c.flat[0] : -across - c.flat[1];
  const t = Math.max(along - CUT_DOWN_HALF, beyond, 0) / s.ramp;
  return t >= 1 ? KERB : s.step + (KERB - s.step) * t;
}

/**
 * Whether the convex hull of `pts` (2 or 3 points) reaches inside a cut-down's rectangle, ramps
 * included (separating axes: the rectangle's two and the hull's edge normals).
 */
function reachesInto(c: KerbCutDown, pts: readonly Vector2[], s: CutDownShape): boolean {
  const ext = CUT_DOWN_HALF + s.ramp - ON;
  const [lo, hi] = [-(c.flat[1] + s.ramp) + ON, c.flat[0] + s.ramp - ON];
  const local = pts.map((p) => {
    const ox = p.x - c.x;
    const oz = p.y - c.z;
    return { a: ox * c.dx + oz * c.dz, b: ox * c.dz - oz * c.dx };
  });
  if (local.every((p) => p.a >= ext) || local.every((p) => p.a <= -ext)) return false;
  if (local.every((p) => p.b >= hi) || local.every((p) => p.b <= lo)) return false;
  const rect = [
    { a: -ext, b: lo },
    { a: ext, b: lo },
    { a: ext, b: hi },
    { a: -ext, b: hi },
  ];
  for (let k = 0; k < local.length; k++) {
    const p = local[k];
    const q = local[(k + 1) % local.length];
    const [na, nb] = [q.b - p.b, p.a - q.a];
    const proj = (v: { a: number; b: number }) => v.a * na + v.b * nb;
    const own = local.map(proj);
    const theirs = rect.map(proj);
    const isApart = Math.max(...theirs) <= Math.min(...own) || Math.min(...theirs) >= Math.max(...own);
    if (isApart) return false;
  }
  return true;
}

const CELL = 32;
/** The cell (m) new points are looked up by when refine finds those on other polygons' edges. */
const FRESH_CELL = 4;
/** One number for a grid cell (|cell| < 2^20, 33,000 km). */
const keyOf = (cx: number, cz: number) => (cx + 2 ** 20) * 2 ** 21 + (cz + 2 ** 20);
/** The top (KERB, outside the cut-down) in cutDownPiece. */
const TOP = 5;
/** A point this near a line (m) is on it: no sliver is cut off beside a vertex. */
const ON = 1e-4;
/** A triangle smaller than this (m²) is a collinear run: dropped, as the Rapier trimesh gets it. */
const MIN_AREA = 1e-6;
/** Where a point is, to the millimetre: two cuts of one edge from either side land on one key. */
const pointKey = (x: number, z: number) => Math.round(x * 1e3) * 2 ** 26 + Math.round(z * 1e3);

/**
 * The bend lines (bendLines' indices) round each of a cut-down's pieces (cutDownPiece): the flat's
 * four edges, each ramp's foot, top and the two diagonals it meets the ramps across by, the top's
 * four ramp tops.
 */
const BORDERS: Readonly<Record<number, readonly number[]>> = {
  0: [0, 1, 4, 6],
  1: [0, 2, 8, 10],
  2: [1, 3, 9, 11],
  3: [4, 5, 8, 9],
  4: [6, 7, 10, 11],
  [TOP]: [2, 3, 5, 7],
};
/** Cuts at most into one triangle for one cut-down (the 12 lines, and some to spare). */
const MAX_CUTS = 16;

/** A line n · (x, z) = w, n a unit vector. */
type Line = { nx: number; nz: number; w: number };

/**
 * The lines a cut-down's kerb bends along, where its pieces meet (cutDownPiece): the flat's edges
 * and the ramps' tops, along and across the street, and the four diagonals where a ramp along meets
 * one across at a corner. Each runs on past where it bends; cut along those parts the paving only
 * gets an edge it did not need.
 */
export function bendLines(c: KerbCutDown, s = LAW_CUT_DOWN): Line[] {
  const [h, r] = [CUT_DOWN_HALF, s.ramp];
  const [f0, f1] = c.flat;
  const line = (ax: number, az: number, off: number): Line => {
    const len = Math.hypot(ax, az);
    return { nx: ax / len, nz: az / len, w: (ax * c.x + az * c.z + off) / len };
  };
  const [ux, uz, vx, vz] = [c.dx, c.dz, c.dz, -c.dx];
  return [
    line(ux, uz, h),
    line(ux, uz, -h),
    line(ux, uz, h + r),
    line(ux, uz, -(h + r)),
    line(vx, vz, f0),
    line(vx, vz, f0 + r),
    line(vx, vz, -f1),
    line(vx, vz, -(f1 + r)),
    // |along| − h = across − f0 on the + side, = −across − f1 on the other.
    line(ux - vx, uz - vz, h - f0),
    line(-ux - vx, -uz - vz, h - f0),
    line(ux + vx, uz + vz, h - f1),
    line(-ux + vx, -uz + vz, h - f1),
  ];
}

/** A set of cut-downs, looked up through a 32 m grid. */
/** A length (m) in whole 0.1 mm: what KerbCutDowns.keyIn compares. */
const tenthMm = (v: number) => Math.round(v * 1e4);

export class KerbCutDowns {
  private readonly grid = new Map<number, number[]>();
  readonly boxes: Array<{ minX: number; minZ: number; maxX: number; maxZ: number }> = [];

  /** `shape`: how low the cut-downs come (the law's, or the drawn paving's over the asphalt). */
  constructor(
    readonly cuts: readonly KerbCutDown[] = [],
    readonly shape: CutDownShape = LAW_CUT_DOWN,
  ) {
    const ramp = shape.ramp;
    for (const [i, c] of cuts.entries()) {
      // The rectangle's corners, ramps included.
      const along = CUT_DOWN_HALF + ramp;
      const box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
      for (const a of [-along, along])
        for (const d of [c.flat[0] + ramp, -(c.flat[1] + ramp)]) {
          const x = c.x + a * c.dx + d * c.dz;
          const z = c.z + a * c.dz - d * c.dx;
          box.minX = Math.min(box.minX, x);
          box.maxX = Math.max(box.maxX, x);
          box.minZ = Math.min(box.minZ, z);
          box.maxZ = Math.max(box.maxZ, z);
        }
      this.boxes.push(box);
      for (let cx = Math.floor(box.minX / CELL); cx <= Math.floor(box.maxX / CELL); cx++)
        for (let cz = Math.floor(box.minZ / CELL); cz <= Math.floor(box.maxZ / CELL); cz++) {
          const list = this.grid.get(keyOf(cx, cz)) ?? [];
          list.push(i);
          this.grid.set(keyOf(cx, cz), list);
        }
    }
  }

  get count(): number {
    return this.cuts.length;
  }

  /** The kerb (m over the carriageway) a pavement at (x, z) stands: KERB, lower in a cut-down. */
  kerbAt(x: number, z: number): number {
    let kerb = KERB;
    for (const i of this.grid.get(keyOf(Math.floor(x / CELL), Math.floor(z / CELL))) ?? [])
      kerb = Math.min(kerb, cutDownKerb(this.cuts[i], x, z, this.shape));
    return kerb;
  }

  /** Does the box (x0, z0)–(x1, z1) reach a cut-down's box? */
  touches(x0: number, z0: number, x1: number, z1: number): boolean {
    const [minX, maxX] = x0 < x1 ? [x0, x1] : [x1, x0];
    const [minZ, maxZ] = z0 < z1 ? [z0, z1] : [z1, z0];
    for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++)
      for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz++)
        for (const i of this.grid.get(keyOf(cx, cz)) ?? []) {
          const b = this.boxes[i];
          if (b.minX <= maxX && b.maxX >= minX && b.minZ <= maxZ && b.maxZ >= minZ) return true;
        }
    return false;
  }

  /**
   * What of these cut-downs reaches the box (minX, minZ)–(maxX, maxZ), as text: "" with none, else
   * the shape and each one's place, direction and flat (to 0.1 mm), in a fixed order. Equal keys:
   * paving in the box is cut down the same (Pavements reuses what it built there).
   */
  keyIn(minX: number, minZ: number, maxX: number, maxZ: number): string {
    const near = this.near(minX, minZ, maxX, maxZ);
    if (near.length === 0) return "";
    const each = near.map((i) => {
      const c = this.cuts[i];
      return [c.x, c.z, c.dx, c.dz, c.flat[0], c.flat[1]].map(tenthMm).join(",");
    });
    return `${this.shape.step},${this.shape.ramp}|${each.toSorted().join("|")}`;
  }

  /** The cut-downs whose boxes reach the box (minX, minZ)–(maxX, maxZ), by index. */
  private near(minX: number, minZ: number, maxX: number, maxZ: number): number[] {
    const out: number[] = [];
    for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx++)
      for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz++)
        for (const i of this.grid.get(keyOf(cx, cz)) ?? []) {
          const b = this.boxes[i];
          const isIn = b.minX <= maxX && b.maxX >= minX && b.minZ <= maxZ && b.maxZ >= minZ;
          if (isIn && !out.includes(i)) out.push(i);
        }
    return out;
  }

  /**
   * The cut-downs bending the kerb over the convex hull of `corners` (an edge's two ends, a triangle's
   * three): their corners lie on different pieces of one (cutDownPiece), or all outside it while the
   * hull reaches into it (TOP is not convex: the hull can pass over a cut-down's corner).
   */
  private bendingOver(corners: readonly Vector2[]): KerbCutDown[] {
    let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of corners) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.y);
      maxZ = Math.max(maxZ, p.y);
    }
    const out: KerbCutDown[] = [];
    for (const i of this.near(minX, minZ, maxX, maxZ)) {
      const c = this.cuts[i];
      const piece = cutDownPiece(c, corners[0].x, corners[0].y, this.shape);
      const isBent =
        corners.some((p) => cutDownPiece(c, p.x, p.y, this.shape) !== piece) ||
        (piece === TOP && reachesInto(c, corners, this.shape));
      if (isBent) out.push(c);
    }
    return out;
  }

  /** Whether the kerb bends between a and b (at a meeting of a cut-down's pieces). */
  bends(a: Vector2, b: Vector2): boolean {
    return this.bendingOver([a, b]).length > 0;
  }

  /**
   * Where the kerb bends between a and b, as fractions of the way (0–1, ascending): the crossings of
   * the bend lines of the cut-downs bending it. What a ring edge gets vertices at, so its kerb face
   * follows the cut-down and meets the paving cut along the same lines (refine).
   */
  bendsAt(a: Vector2, b: Vector2): number[] {
    const ts: number[] = [];
    const len = a.distanceTo(b);
    for (const c of this.bendingOver([a, b]))
      for (const l of bendLines(c, this.shape)) {
        const sa = l.nx * a.x + l.nz * a.y - l.w;
        const sb = l.nx * b.x + l.nz * b.y - l.w;
        const isCrossing = (sa < -ON && sb > ON) || (sa > ON && sb < -ON);
        if (!isCrossing) continue;
        const t = sa / (sa - sb);
        if (t * len > ON && (1 - t) * len > ON) ts.push(t);
      }
    // Two lines through one point (a diagonal meets the flat's end on the kerb): one vertex.
    return ts.toSorted((p, q) => p - q).filter((t, i, all) => i === 0 || (t - all[i - 1]) * len > ON);
  }

  /**
   * A paving's triangles cut along the bend lines of the cut-downs bending the kerb over them, so the
   * paving, linear on each triangle, follows the kerb exactly: the flat, the ramps and the top each
   * get triangles of their own. Triangles away from every bend stay as they were. `pts` gets the new
   * points; the returned triangles index it.
   * How: each bent triangle is split into convex pieces (meshCreases.ts splits along the ground's
   * creases the same way), along a bend line round a piece one of its corners lies on, again until
   * each lies on one piece (the lines run on past their bends: only where they bend do they cut); a point is made once for its position to the
   * millimetre, so two triangles cutting their shared edge share the point. A neighbour that does not
   * bend there, or a piece cut by other lines, gets the point too where it lies on one of its edges
   * (no T-junction to crack). Ring edges got their points beforehand (bendsAt), so the kerb faces
   * meet the cut. Every new point lies in its triangle: a triangle inside one of the ground mesh's
   * stays so (meshCreases.ts).
   */
  refine(pts: Vector2[], tris: number[][]): number[][] {
    if (this.cuts.length === 0) return tris;
    // Most polygons lie away from every cut-down: left as they are without a look at their triangles.
    let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of pts) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.y);
      maxZ = Math.max(maxZ, p.y);
    }
    if (!this.touches(minX, minZ, maxX, maxZ)) return tris;
    // The points there are, so a cut through one of them (a ring's vertex at a bend) takes it.
    const made = new Map<number, number>();
    for (const [k, p] of pts.entries()) if (!made.has(pointKey(p.x, p.y))) made.set(pointKey(p.x, p.y), k);
    const fresh: number[] = [];
    const pointAt = (x: number, z: number): number => {
      const key = pointKey(x, z);
      const known = made.get(key);
      if (known !== undefined) return known;
      const k = pts.push(new Vector2(x, z)) - 1;
      made.set(key, k);
      fresh.push(k);
      return k;
    };
    const splitBy = (poly: number[], l: Line): number[][] => {
      const side = poly.map((k) => l.nx * pts[k].x + l.nz * pts[k].y - l.w);
      if (side.every((v) => v >= -ON) || side.every((v) => v <= ON)) return [poly];
      const below: number[] = [];
      const above: number[] = [];
      for (let k = 0; k < poly.length; k++) {
        const [p, q] = [poly[k], poly[(k + 1) % poly.length]];
        const [sp, sq] = [side[k], side[(k + 1) % poly.length]];
        if (sp <= ON) below.push(p);
        if (sp >= -ON) above.push(p);
        const isCrossing = (sp < -ON && sq > ON) || (sp > ON && sq < -ON);
        if (!isCrossing) continue;
        const t = sp / (sp - sq);
        const m = pointAt(pts[p].x + (pts[q].x - pts[p].x) * t, pts[p].y + (pts[q].y - pts[p].y) * t);
        below.push(m);
        above.push(m);
      }
      return [below, above].filter((piece) => piece.length >= 3);
    };
    const polys: number[][] = [];
    for (const t of tris) {
      const corners = t.map((k) => pts[k]);
      const [pa, pb, pc] = corners;
      const isNear = this.touches(
        Math.min(pa.x, pb.x, pc.x),
        Math.min(pa.y, pb.y, pc.y),
        Math.max(pa.x, pb.x, pc.x),
        Math.max(pa.y, pb.y, pc.y),
      );
      if (!isNear) {
        polys.push(t);
        continue;
      }
      let pieces = [t];
      for (const c of this.bendingOver(corners)) {
        const lines = bendLines(c, this.shape);
        /** A convex piece cut along the bend lines of the pieces it lies on, until it lies on one. */
        const cutAlong = (poly: number[], depth: number): number[][] => {
          const at = poly.map((k) => pts[k]);
          const cx = at.reduce((sum, p) => sum + p.x, 0) / at.length;
          const cz = at.reduce((sum, p) => sum + p.y, 0) / at.length;
          // Each corner's piece a hair inside the polygon: a corner on a line belongs to its side.
          const on = at.map((p) =>
            cutDownPiece(c, p.x + (cx - p.x) * 1e-3, p.y + (cz - p.y) * 1e-3, this.shape),
          );
          const isOne = on.every((v) => v === on[0]) && !(on[0] === TOP && reachesInto(c, at, this.shape));
          if (isOne || depth > MAX_CUTS) return [poly];
          for (const piece of new Set(on))
            for (const k of BORDERS[piece]) {
              const halves = splitBy(poly, lines[k]);
              if (halves.length === 2) return halves.flatMap((h) => cutAlong(h, depth + 1));
            }
          return [poly];
        };
        pieces = pieces.flatMap((poly) => cutAlong(poly, 0));
      }
      polys.push(...pieces);
    }
    if (fresh.length === 0) return tris;
    // The new points by FRESH_CELL, to find those on another polygon's edges.
    const cells = new Map<number, number[]>();
    for (const k of fresh) {
      const key = keyOf(Math.floor(pts[k].x / FRESH_CELL), Math.floor(pts[k].y / FRESH_CELL));
      const list = cells.get(key) ?? [];
      list.push(k);
      cells.set(key, list);
    }
    const onEdge = (p: number, q: number): number[] => {
      const [a, b] = [pts[p], pts[q]];
      const len = a.distanceTo(b);
      if (len < ON) return [];
      const found: Array<[number, number]> = [];
      const [x0, x1] = [
        Math.floor(Math.min(a.x, b.x) / FRESH_CELL),
        Math.floor(Math.max(a.x, b.x) / FRESH_CELL),
      ];
      const [z0, z1] = [
        Math.floor(Math.min(a.y, b.y) / FRESH_CELL),
        Math.floor(Math.max(a.y, b.y) / FRESH_CELL),
      ];
      for (let cx = x0; cx <= x1; cx++)
        for (let cz = z0; cz <= z1; cz++)
          for (const k of cells.get(keyOf(cx, cz)) ?? []) {
            if (k === p || k === q) continue;
            const m = pts[k];
            const t = ((m.x - a.x) * (b.x - a.x) + (m.y - a.y) * (b.y - a.y)) / (len * len);
            if (t * len <= ON || (1 - t) * len <= ON) continue;
            const off = Math.abs((m.x - a.x) * (b.y - a.y) - (m.y - a.y) * (b.x - a.x)) / len;
            if (off <= ON) found.push([t, k]);
          }
      return found.toSorted((x, y) => x[0] - y[0]).map(([, k]) => k);
    };
    const out: number[][] = [];
    for (const poly of polys) {
      const ring: number[] = [];
      for (let k = 0; k < poly.length; k++) {
        ring.push(poly[k]);
        ring.push(...onEdge(poly[k], poly[(k + 1) % poly.length]));
      }
      if (ring.length === 3) {
        out.push(ring);
        continue;
      }
      // A convex polygon, maybe with points in line along its sides: fanned from a point inside it,
      // so every point keeps its triangles (from a corner, those in line with it would drop out).
      const cx = ring.reduce((sum, k) => sum + pts[k].x, 0) / ring.length;
      const cz = ring.reduce((sum, k) => sum + pts[k].y, 0) / ring.length;
      const hasInLine = ring.some((k, i) => {
        const [a, b, c] = [pts[ring.at(i - 1)!], pts[k], pts[ring[(i + 1) % ring.length]]];
        return Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2 < MIN_AREA;
      });
      const hub = hasInLine ? pointAt(cx, cz) : ring[0];
      for (let i = 0; i < ring.length; i++) {
        const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
        if (a === hub || b === hub) continue;
        const [pa, pb, pc] = [pts[hub], pts[a], pts[b]];
        const area = Math.abs((pb.x - pa.x) * (pc.y - pa.y) - (pc.x - pa.x) * (pb.y - pa.y)) / 2;
        if (area >= MIN_AREA) out.push([hub, a, b]);
      }
    }
    return out;
  }
}
