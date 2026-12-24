/**
 * The terrain chunk's collider triangles with the water and the expressway's cut-outs taken away
 * (terrain.ts), one square of the chunk at a time. Pure: grid tests and positions in, a trimesh out.
 *
 * Water drops only the triangles wholly on it (all three corners and the middle): the shore and
 * streams narrower than the grid keep their ground. A cut-out (P9, groundCuts.ts) is narrower than a
 * grid cell too, but a triangle spanning it would roof the cut over, and dropping every triangle it
 * touches left the ground beside a portal without a collider for up to 15 m (cars on the streets there
 * fell through: review of P9, C1). So a triangle the cut-out touches is split into CUT_SUBDIVISIONS²
 * pieces on its own plane (the same heights the drawn ground has), and the pieces clear of the cut-out
 * are kept: the ground keeps its collider to within a piece (~0.5 m) of the hole.
 *
 * The pieces are found by halving the triangle, and those no hole reaches are kept together in the
 * largest triangle that holds: the ground covered is the same as with every piece on its own, with a fraction
 * of the triangles. Why: a chunk with a few cuts had 64,000–94,000 triangles in place of 32,768, and
 * Rapier's time goes by their number (knowledge/road-streaming-performance.md).
 */

/** Pieces a side of a triangle the cut-out touches (a power of two: they come of halving it). */
export const CUT_SUBDIVISIONS = 16;

/** Whether a point of the chunk's grid (i, j in 0…S, fractional) is on water / in a cut-out. */
export type GridTest = (i: number, j: number) => boolean;

/**
 * A cut-out's test over a box of the grid (`isAll`: all of the box is in the cut-out), narrowed to a box
 * in it by `within`: null where no hole reaches.
 */
export type CutGridTest = GridTest & {
  readonly isAll: boolean;
  within(i0: number, j0: number, i1: number, j1: number): CutGridTest | null;
};

export type ColliderMesh = { vertices: Float32Array; indices: Uint32Array };

/** Cells a side of a square of the chunk (a chunk's collider is one trimesh a square). */
export const COLLIDER_SQUARE = 32;

/** The points the pieces' corners stand on: CUT_SUBDIVISIONS to a cell, numbered row by row. */
const latticeWidth = (S: number) => S * CUT_SUBDIVISIONS + 1;

/**
 * The ground kept in the square of cells from (i0, j0), as triangles of lattice points: three numbers
 * each, counter-clockwise from above. They do not depend on the frame or the heights, so an equal list
 * is equal ground. Yields between cells that a cut-out reaches (each up to ~1 ms).
 */
export function* keptGroundSteps(
  S: number,
  i0: number,
  j0: number,
  isWet: GridTest | null,
  isCut: CutGridTest | null,
): Generator<void, Uint32Array> {
  const n = CUT_SUBDIVISIONS;
  const width = latticeWidth(S);
  const out: number[] = [];
  const cut = isCut?.within(i0, j0, i0 + COLLIDER_SQUARE, j0 + COLLIDER_SQUARE) ?? null;
  const cell = new CellCut();

  /** The triangle with its square corner at lattice (p, q), its legs of `s` toward + (or −, `isUpper`). */
  const add = (p: number, q: number, s: number, isUpper: boolean) => {
    const at = q * width + p;
    if (isUpper) out.push(at - s * width, at - s, at);
    else out.push(at, at + s * width, at + s);
  };
  /** Adds the pieces of a triangle that are kept; true when it is kept whole (and nothing is added). */
  const isWhole = (p: number, q: number, s: number, isUpper: boolean, test: CutGridTest): boolean => {
    const far = isUpper ? -s : s;
    const near = test.within(
      Math.min(p, p + far) / n,
      Math.min(q, q + far) / n,
      Math.max(p, p + far) / n,
      Math.max(q, q + far) / n,
    );
    if (!near) return true;
    if (near.isAll) return false;
    if (s === 1) return cell.isClear(p, q, far, near);
    const h = s / 2;
    const step = far / 2;
    const parts: Array<[number, number, boolean]> = [
      [p, q, isUpper],
      [p + step, q, isUpper],
      [p, q + step, isUpper],
      // The middle one is turned round: its square corner is the middle of the long side.
      [p + step, q + step, !isUpper],
    ];
    const whole = parts.map(([a, b, up]) => isWhole(a, b, h, up, near));
    if (whole.every(Boolean)) return true;
    parts.forEach(([a, b, up], k) => whole[k] && add(a, b, h, up));
    return false;
  };

  for (let j = j0; j < j0 + COLLIDER_SQUARE; j++)
    for (let i = i0; i < i0 + COLLIDER_SQUARE; i++) {
      const near = cut?.within(i, j, i + 1, j + 1) ?? null;
      if (near) {
        yield;
        cell.start(i * n, j * n);
      }
      for (const isUpper of [false, true]) {
        const isOnWater =
          isWet !== null &&
          isWet(i + 1, j) &&
          isWet(i, j + 1) &&
          (isUpper ? isWet(i + 1, j + 1) : isWet(i, j)) &&
          isWet(i + (isUpper ? 2 : 1) / 3, j + (isUpper ? 2 : 1) / 3);
        if (isOnWater) continue;
        const p = (isUpper ? i + 1 : i) * n;
        const q = (isUpper ? j + 1 : j) * n;
        if (!near || isWhole(p, q, n, isUpper, near)) add(p, q, n, isUpper);
      }
    }
  return new Uint32Array(out);
}

/** The cut-out at one cell's lattice points, each asked once (six pieces meet at a point). */
class CellCut {
  private static readonly side = CUT_SUBDIVISIONS + 1;
  /** 0 not asked, 1 clear, 2 in the cut-out. */
  private readonly known = new Uint8Array(CellCut.side ** 2);
  private p0 = 0;
  private q0 = 0;

  start(p0: number, q0: number): void {
    this.known.fill(0);
    this.p0 = p0;
    this.q0 = q0;
  }

  /** Whether the corners and the middle of the smallest piece at (p, q) are clear. */
  isClear(p: number, q: number, far: number, test: GridTest): boolean {
    if (this.isCut(p, q, test) || this.isCut(p + far, q, test) || this.isCut(p, q + far, test)) return false;
    return !test((p + far / 3) / CUT_SUBDIVISIONS, (q + far / 3) / CUT_SUBDIVISIONS);
  }

  private isCut(p: number, q: number, test: GridTest): boolean {
    const k = (q - this.q0) * CellCut.side + (p - this.p0);
    if (this.known[k] === 0) this.known[k] = test(p / CUT_SUBDIVISIONS, q / CUT_SUBDIVISIONS) ? 2 : 1;
    return this.known[k] === 2;
  }
}

/**
 * The trimesh of a square's kept ground (keptGroundSteps). `positions` are the grid's (S + 1)² vertices
 * (row j, column i: k = j·(S + 1) + i), each cell split along b–c as terrainData.ts draws it; `matrix`
 * (column-major, affine) places them.
 */
export function groundMesh(
  kept: Uint32Array,
  positions: ArrayLike<number>,
  S: number,
  matrix: ArrayLike<number>,
): ColliderMesh {
  const n = CUT_SUBDIVISIONS;
  const width = latticeWidth(S);
  const vertexAt = new Map<number, number>();
  const vertices: number[] = [];
  const indices = new Uint32Array(kept.length);
  const local = [0, 0, 0];
  for (let t = 0; t < kept.length; t++) {
    const id = kept[t];
    let vertex = vertexAt.get(id);
    if (vertex === undefined) {
      const p = id % width;
      const q = Math.floor(id / width);
      const i = Math.min(S - 1, Math.floor(p / n));
      const j = Math.min(S - 1, Math.floor(q / n));
      const fx = p / n - i;
      const fz = q / n - j;
      const b = (j * (S + 1) + i + 1) * 3;
      const c = ((j + 1) * (S + 1) + i) * 3;
      const isUpper = fx + fz > 1;
      const corner = isUpper ? c + 3 : b - 3;
      const wb = isUpper ? 1 - fz : fx;
      const wc = isUpper ? 1 - fx : fz;
      const w = 1 - wb - wc;
      for (let d = 0; d < 3; d++)
        local[d] = positions[corner + d] * w + positions[b + d] * wb + positions[c + d] * wc;
      const [x, y, z] = local;
      vertex = vertices.length / 3;
      for (let d = 0; d < 3; d++)
        vertices.push(matrix[d] * x + matrix[d + 4] * y + matrix[d + 8] * z + matrix[d + 12]);
      vertexAt.set(id, vertex);
    }
    indices[t] = vertex;
  }
  return { vertices: new Float32Array(vertices), indices };
}
