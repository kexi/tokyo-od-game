/**
 * Which building a wall belongs to, for the walls of one tile's collider: its façade value (the `facade`
 * attribute's x, facadeData.ts) by a point on the wall, in plan. Read on the first question about a
 * tile, over the frames it takes (a dense one is ~20 ms), and kept with its collider. Pure: no three.js.
 *
 * Why not the triangle a ray hit: Rapier answers face 0 for every trimesh, from a ray as from a
 * projection (0.21, measured on the real tiles).
 */
export class WallFacades {
  private readonly cells = new Map<string, number[]>();
  /** ax, az, bx, bz and the façade value of each wall triangle's run in plan. */
  private readonly runs: number[] = [];
  private static readonly CELL = 6;
  isRead = false;
  /** Let go of once read: it holds the collider's points and triangles. */
  private steps: Generator<void> | null;

  /** `vertices` (xyz) and `indices` as the collider was built from; `facadeOf` a vertex of them. */
  constructor(
    vertices: ArrayLike<number>,
    indices: ArrayLike<number>,
    facadeOf: (vertex: number) => number | null,
  ) {
    this.steps = this.readSteps(vertices, indices, facadeOf);
  }

  /** Reads on for about `ms`; whether it is done. */
  readOn(ms = Infinity): boolean {
    const t0 = performance.now();
    while (this.steps && performance.now() - t0 < ms) {
      this.isRead = this.steps.next().done === true;
      if (this.isRead) this.steps = null;
    }
    return this.isRead;
  }

  private *readSteps(
    vertices: ArrayLike<number>,
    indices: ArrayLike<number>,
    facadeOf: (vertex: number) => number | null,
  ): Generator<void> {
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const isChunkStart = t % 768 === 0;
      if (isChunkStart) yield;
      const i = indices[t];
      const j = indices[t + 1];
      const k = indices[t + 2];
      const [ix, iz, jx, jz] = [vertices[i * 3], vertices[i * 3 + 2], vertices[j * 3], vertices[j * 3 + 2]];
      const [kx, kz] = [vertices[k * 3], vertices[k * 3 + 2]];
      // A wall seen from above is a line: what area it has there is its lean.
      const area = Math.abs((jx - ix) * (kz - iz) - (kx - ix) * (jz - iz));
      const ij = Math.hypot(jx - ix, jz - iz);
      const jk = Math.hypot(kx - jx, kz - jz);
      const ki = Math.hypot(ix - kx, iz - kz);
      const longest = Math.max(ij, jk, ki);
      const isWall = longest > 0.05 && area / longest < 0.2;
      if (!isWall) continue;
      const value = facadeOf(i);
      if (value === null) continue;
      const run = longest === ij ? [ix, iz, jx, jz] : longest === jk ? [jx, jz, kx, kz] : [kx, kz, ix, iz];
      this.add(run[0], run[1], run[2], run[3], value);
    }
  }

  private add(ax: number, az: number, bx: number, bz: number, value: number): void {
    const n = this.runs.length / 5;
    this.runs.push(ax, az, bx, bz, value);
    const size = WallFacades.CELL;
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / (size / 2));
    let last = "";
    for (let s = 0; s <= steps; s++) {
      const key = `${Math.floor((ax + ((bx - ax) * s) / steps) / size)},${Math.floor((az + ((bz - az) * s) / steps) / size)}`;
      if (key === last) continue;
      last = key;
      const list = this.cells.get(key);
      if (list) list.push(n);
      else this.cells.set(key, [n]);
    }
  }

  /** The value of the wall nearest (x, z) within `reach` m, or null. */
  at(x: number, z: number, reach = 0.5): number | null {
    const size = WallFacades.CELL;
    let best = reach;
    let found: number | null = null;
    for (let cx = Math.floor((x - reach) / size); cx <= Math.floor((x + reach) / size); cx++)
      for (let cz = Math.floor((z - reach) / size); cz <= Math.floor((z + reach) / size); cz++)
        for (const n of this.cells.get(`${cx},${cz}`) ?? []) {
          const ax = this.runs[n * 5];
          const az = this.runs[n * 5 + 1];
          const bx = this.runs[n * 5 + 2];
          const bz = this.runs[n * 5 + 3];
          const dx = bx - ax;
          const dz = bz - az;
          const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
          const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
          if (d >= best) continue;
          best = d;
          found = this.runs[n * 5 + 4];
        }
    return found;
  }
}
