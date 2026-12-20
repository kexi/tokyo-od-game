import type { SignboardRule } from "./districtRules";

/**
 * The walls of a tile's buildings that carry 袖看板 (districtRules.ts signboardRule), taken in the
 * façade worker from the LOD1 triangles: the bottom edge of every wall, in order for the outward side.
 * Which wall faces a street is decided on the main thread (signboardPlan.ts), where the roads are.
 * Pure: no three.js.
 *
 * ECEF in doubles. Why not the façade's Float32 ECEF copy: at 6,370 km a float32 step is 0.5 m, which
 * would leave a sign inside the wall or hanging clear of it.
 */
export type SignWalls = {
  /** buildingRecords.ts idSeed of each building (never 0). */
  seed: Uint32Array;
  columns: Uint8Array;
  panels: Uint8Array;
  /** ZONES index. */
  zone: Uint8Array;
  storeyM: Float32Array;
  tallM: Float32Array;
  /** Building k's walls are `start[k]` … `start[k + 1] − 1`. */
  start: Uint32Array;
  /**
   * Six a wall: the bottom edge's ends a and b (ECEF, m), so that (b − a) × up points out of the
   * building.
   */
  edges: Float64Array;
};

/** A building that carries signs, as the façade computation found it (facadeData.ts). */
export type SignCandidate = {
  id: number;
  seed: number;
  zone: number;
  storeyM: number;
  rule: SignboardRule;
};

/** A wall's triangle leans at most this (the normal's share along up). */
const MAX_LEAN = 0.3;
/** Height (m) over the building's lowest vertex within which a vertex is on its base. */
export const BASE_BAND = 0.3;

/** The buffers to transfer with a worker's reply. */
export function signWallBuffers(walls: SignWalls): ArrayBuffer[] {
  return Object.values(walls).map((array) => array.buffer as ArrayBuffer);
}

/**
 * The walls of `candidates` in a tile mesh of `count` vertices. `ecefAt` gives a vertex in doubles,
 * `index` the triangles (null: each three vertices in turn). A building whose bottom edges do not
 * close into rings is left out: the coarse parent tiles hold such simplified copies, and the
 * building's own tile brings it whole.
 */
export function* signWallSteps(
  count: number,
  ecefAt: (vertex: number, into: Float64Array) => void,
  idAt: (vertex: number) => number,
  index: ArrayLike<number> | null,
  candidates: readonly SignCandidate[],
): Generator<void, SignWalls | null> {
  const isEmpty = candidates.length === 0 || count === 0;
  if (isEmpty) return null;
  const byId = new Map(
    candidates.map((c) => [c.id, { c, low: Infinity, high: -Infinity, edges: [] as number[] }]),
  );
  const points = new Float64Array(count * 3);
  const heights = new Float64Array(count);
  const p = new Float64Array(3);
  // "Up" for the tile: the radial direction at its first vertex, as facadeAttributeSteps takes it at
  // its centre (a tile is a few hundred metres across: 0.01°).
  ecefAt(0, p);
  const length = Math.hypot(p[0], p[1], p[2]) || 1;
  const ux = p[0] / length;
  const uy = p[1] / length;
  const uz = p[2] / length;
  for (let i = 0; i < count; i++) {
    const isChunkStart = i % 4096 === 0;
    if (isChunkStart) yield;
    const building = byId.get(idAt(i));
    if (!building) continue;
    ecefAt(i, p);
    points.set(p, i * 3);
    heights[i] = p[0] * ux + p[1] * uy + p[2] * uz;
    building.low = Math.min(building.low, heights[i]);
    building.high = Math.max(building.high, heights[i]);
  }
  const triangles = Math.floor((index ? index.length : count) / 3);
  // No arrays per triangle: a dense tile has tens of thousands, most of them of no candidate.
  for (let t = 0; t < triangles; t++) {
    const isChunkStart = t % 4096 === 0;
    if (isChunkStart) yield;
    const v0 = index ? index[t * 3] : t * 3;
    const building = byId.get(idAt(v0));
    if (!building) continue;
    const v1 = index ? index[t * 3 + 1] : t * 3 + 1;
    const v2 = index ? index[t * 3 + 2] : t * 3 + 2;
    const base = building.low + BASE_BAND;
    const is0 = heights[v0] < base;
    const is1 = heights[v1] < base;
    const is2 = heights[v2] < base;
    const isBaseEdge = Number(is0) + Number(is1) + Number(is2) === 2;
    if (!isBaseEdge) continue;
    const a = v0 * 3;
    const b = v1 * 3;
    const c = v2 * 3;
    const px = points[b] - points[a];
    const py = points[b + 1] - points[a + 1];
    const pz = points[b + 2] - points[a + 2];
    const qx = points[c] - points[a];
    const qy = points[c + 1] - points[a + 1];
    const qz = points[c + 2] - points[a + 2];
    const nx = py * qz - pz * qy;
    const ny = pz * qx - px * qz;
    const nz = px * qy - py * qx;
    const size = Math.hypot(nx, ny, nz);
    const isFlat = size < 1e-6;
    if (isFlat) continue;
    const isWall = Math.abs(nx * ux + ny * uy + nz * uz) / size < MAX_LEAN;
    if (!isWall) continue;
    const e = is0 ? a : b;
    const f = is2 ? c : b;
    const ex = points[f] - points[e];
    const ey = points[f + 1] - points[e + 1];
    const ez = points[f + 2] - points[e + 2];
    // (b − a) × up along the triangle's outward normal, else the edge the other way round.
    const out = (ey * uz - ez * uy) * nx + (ez * ux - ex * uz) * ny + (ex * uy - ey * ux) * nz;
    const isForward = out > 0;
    const from = isForward ? e : f;
    const to = isForward ? f : e;
    building.edges.push(points[from], points[from + 1], points[from + 2]);
    building.edges.push(points[to], points[to + 1], points[to + 2]);
  }
  yield;
  const whole = [...byId.values()].filter((b) => isClosed(b.edges));
  if (whole.length === 0) return null;
  const start = new Uint32Array(whole.length + 1);
  for (const [k, b] of whole.entries()) start[k + 1] = start[k] + b.edges.length / 6;
  const edges = new Float64Array(start[whole.length] * 6);
  for (const [k, b] of whole.entries()) edges.set(b.edges, start[k] * 6);
  return {
    seed: Uint32Array.from(whole, (b) => b.c.seed),
    columns: Uint8Array.from(whole, (b) => b.c.rule.columns),
    panels: Uint8Array.from(whole, (b) => b.c.rule.panels),
    zone: Uint8Array.from(whole, (b) => b.c.zone),
    storeyM: Float32Array.from(whole, (b) => b.c.storeyM),
    // Measured here in doubles: the façade's own height is up to 0.3 m off (Float32 ECEF), and the top
    // sign would stand over the roof by it.
    tallM: Float32Array.from(whole, (b) => b.high - b.low),
    start,
    edges,
  };
}

/**
 * Whether the edges go round in rings: as many leave every corner as arrive at it. The corners of one
 * building are copies of the same vertices, so equal to the centimetre.
 */
function isClosed(edges: readonly number[]): boolean {
  const isTooFew = edges.length < 3 * 6;
  if (isTooFew) return false;
  const balance = new Map<string, number>();
  for (let i = 0; i < edges.length; i += 3) {
    const corner = `${Math.round(edges[i] * 100)},${Math.round(edges[i + 1] * 100)},${Math.round(edges[i + 2] * 100)}`;
    balance.set(corner, (balance.get(corner) ?? 0) + (i % 6 === 0 ? 1 : -1));
  }
  return [...balance.values()].every((n) => n === 0);
}
