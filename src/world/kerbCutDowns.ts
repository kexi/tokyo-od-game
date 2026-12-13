import { Vector2 } from "../gpu";
import { CROSSWALK_STEP, CUT_DOWN_HALF, CUT_DOWN_RAMP, KERB } from "./kerb";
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
};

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
    const begins = (side: 1 | -1) => {
      if (!onPaving) return edge;
      // Where paving begins past the carriageway: a street drawn on a 歩道 (S4) starts on paving.
      let wasOn = true;
      for (let d = 0; d <= edge + SCAN_REACH; d += SCAN_STEP) {
        const isOn = onPaving(pos.x + side * dz * d, pos.z - side * dx * d);
        if (isOn && !wasOn && d >= edge - SCAN_INSIDE) return Math.max(edge, d);
        wasOn = isOn;
      }
      return edge;
    };
    const flat: [number, number] = [begins(1) + CUT_DOWN_FLAT.value, begins(-1) + CUT_DOWN_FLAT.value];
    out.push({ x: pos.x, z: pos.z, dx, dz, flat });
  }
  return out;
}

/** The kerb (m over the carriageway) one cut-down leaves at (x, z): KERB outside it. */
export function cutDownKerb(c: KerbCutDown, x: number, z: number): number {
  const ox = x - c.x;
  const oz = z - c.z;
  const along = Math.abs(ox * c.dx + oz * c.dz);
  const across = ox * c.dz - oz * c.dx;
  const beyond = across >= 0 ? across - c.flat[0] : -across - c.flat[1];
  const t = Math.max(along - CUT_DOWN_HALF, beyond, 0) / CUT_DOWN_RAMP;
  return t >= 1 ? KERB : CROSSWALK_STEP + (KERB - CROSSWALK_STEP) * t;
}

const CELL = 32;
const keyOf = (cx: number, cz: number) => `${cx},${cz}`;
/** Densified ring edges near a cut-down: a vertex at least this often (m), so the kerb follows it. */
export const CUT_DOWN_EDGE_STEP = 0.5;
/** Interior edges near a cut-down longer than this (m) are halved. */
const REFINE_LONGEST = 1;
/** …and so are edges down to REFINE_SHORTEST whose middle stands off their chord by more than this (m). */
const REFINE_OFF = 0.003;
const REFINE_SHORTEST = 0.25;
/** Halving rounds at most: 1 m edges from a 7.7 m triangle take 3–4. */
const REFINE_ROUNDS = 6;

/** One key for the edge (i, j) either way round. */
const edgeKey = (i: number, j: number) => (i < j ? i * 2 ** 26 + j : j * 2 ** 26 + i);

/** A set of cut-downs, looked up through a 32 m grid. */
export class KerbCutDowns {
  private readonly grid = new Map<string, number[]>();
  readonly boxes: Array<{ minX: number; minZ: number; maxX: number; maxZ: number }> = [];

  constructor(readonly cuts: readonly KerbCutDown[] = []) {
    for (const [i, c] of cuts.entries()) {
      // The rectangle's corners, ramps included.
      const along = CUT_DOWN_HALF + CUT_DOWN_RAMP;
      const box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
      for (const a of [-along, along])
        for (const d of [c.flat[0] + CUT_DOWN_RAMP, -(c.flat[1] + CUT_DOWN_RAMP)]) {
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
      kerb = Math.min(kerb, cutDownKerb(this.cuts[i], x, z));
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

  /** The ring edge step (m) from a to b: CUT_DOWN_EDGE_STEP near a cut-down, else `step`. */
  edgeStep(a: Vector2, b: Vector2, step: number): number {
    return this.cuts.length > 0 && this.touches(a.x, a.y, b.x, b.y) ? CUT_DOWN_EDGE_STEP : step;
  }

  /**
   * A paving's triangles halved near the cut-downs until each edge there is REFINE_LONGEST or less, or
   * bends with the kerb by under REFINE_OFF: the paving's heights are linear on a triangle, the cut-down
   * is not (its flat meets its ramps). `pts` gets the new points; the returned triangles index it.
   * How: an edge is halved for both triangles on it (one key a pair of points), so no crack opens; a
   * triangle with 1, 2 or 3 halved edges splits into 2, 3 or 4. Edges on one triangle only (the rings',
   * where the kerb faces stand) are never halved: their vertices come from the rings (edgeStep).
   * Every new point lies inside its triangle, so a triangle inside one of the ground mesh's stays so
   * (meshCreases.ts).
   */
  refine(pts: Vector2[], tris: number[][]): number[][] {
    if (this.cuts.length === 0) return tris;
    let current = tris;
    for (let round = 0; round < REFINE_ROUNDS; round++) {
      const uses = new Map<number, number>();
      for (const [a, b, c] of current)
        for (const [i, j] of [
          [a, b],
          [b, c],
          [c, a],
        ])
          uses.set(edgeKey(i, j), (uses.get(edgeKey(i, j)) ?? 0) + 1);
      const mids = new Map<number, number>();
      const midOf = (i: number, j: number): number | undefined => mids.get(edgeKey(i, j));
      for (const [a, b, c] of current) {
        for (const [i, j] of [
          [a, b],
          [b, c],
          [c, a],
        ]) {
          const key = edgeKey(i, j);
          if (mids.has(key) || uses.get(key) !== 2) continue;
          const p = pts[i];
          const q = pts[j];
          const len = p.distanceTo(q);
          if (len <= REFINE_SHORTEST || !this.touches(p.x, p.y, q.x, q.y)) continue;
          const mx = (p.x + q.x) / 2;
          const mz = (p.y + q.y) / 2;
          const off = Math.abs(this.kerbAt(mx, mz) - (this.kerbAt(p.x, p.y) + this.kerbAt(q.x, q.y)) / 2);
          if (len <= REFINE_LONGEST && off <= REFINE_OFF) continue;
          mids.set(key, pts.length);
          pts.push(new Vector2(mx, mz));
        }
      }
      if (mids.size === 0) break;
      const next: number[][] = [];
      for (const t of current) {
        const m = [midOf(t[0], t[1]), midOf(t[1], t[2]), midOf(t[2], t[0])];
        const halved = m.filter((v) => v !== undefined).length;
        if (halved === 0) {
          next.push(t);
          continue;
        }
        if (halved === 3) {
          const [ab, bc, ca] = m as number[];
          next.push([t[0], ab, ca], [ab, t[1], bc], [ca, bc, t[2]], [ab, bc, ca]);
          continue;
        }
        // Turn the triangle so its first halved edge is (v0, v1): edges k = 0, 1, 2 run v_k → v_k+1.
        const k = m.findIndex((v) => v !== undefined);
        const v = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]];
        const mm = [m[k], m[(k + 1) % 3], m[(k + 2) % 3]];
        if (halved === 1) {
          next.push([v[0], mm[0]!, v[2]], [mm[0]!, v[1], v[2]]);
        } else if (mm[1] !== undefined) {
          // (v0, v1) and (v1, v2) halved.
          next.push([mm[0]!, v[1], mm[1]], [v[0], mm[0]!, mm[1]], [v[0], mm[1], v[2]]);
        } else {
          // (v0, v1) and (v2, v0) halved.
          next.push([v[0], mm[0]!, mm[2]!], [mm[0]!, v[1], v[2]], [mm[0]!, v[2], mm[2]!]);
        }
      }
      current = next;
    }
    return current;
  }
}
