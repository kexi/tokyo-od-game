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
  tallM: number;
  rule: SignboardRule;
};

/** A wall's triangle leans at most this (the normal's share along up). */
const MAX_LEAN = 0.3;
/** Height (m) over the building's lowest vertex within which a vertex is on its base. */
const BASE_BAND = 0.3;
/** Ends closer than this (m) are one corner. */
const CORNER_M = 0.02;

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
  const byId = new Map(candidates.map((c) => [c.id, { c, low: Infinity, edges: [] as number[] }]));
  const points = new Float64Array(count * 3);
  const heights = new Float64Array(count);
  const p = new Float64Array(3);
  // "Up" for the tile: the radial direction at its first vertex, as facadeAttributeSteps takes it at
  // its centre (a tile is a few hundred metres across: 0.01°).
  ecefAt(0, p);
  const length = Math.hypot(p[0], p[1], p[2]) || 1;
  const up = [p[0] / length, p[1] / length, p[2] / length];
  for (let i = 0; i < count; i++) {
    const isChunkStart = i % 4096 === 0;
    if (isChunkStart) yield;
    const building = byId.get(idAt(i));
    if (!building) continue;
    ecefAt(i, p);
    points.set(p, i * 3);
    heights[i] = p[0] * up[0] + p[1] * up[1] + p[2] * up[2];
    building.low = Math.min(building.low, heights[i]);
  }
  const triangles = Math.floor((index ? index.length : count) / 3);
  for (let t = 0; t < triangles; t++) {
    const isChunkStart = t % 4096 === 0;
    if (isChunkStart) yield;
    const corners = [0, 1, 2].map((k) => (index ? index[t * 3 + k] : t * 3 + k));
    const building = byId.get(idAt(corners[0]));
    if (!building) continue;
    const onBase = corners.filter((v) => heights[v] - building.low < BASE_BAND);
    const isBaseEdge = onBase.length === 2;
    if (!isBaseEdge) continue;
    const [a, b, c] = corners.map((v) => v * 3);
    const ux = points[b] - points[a];
    const uy = points[b + 1] - points[a + 1];
    const uz = points[b + 2] - points[a + 2];
    const vx = points[c] - points[a];
    const vy = points[c + 1] - points[a + 1];
    const vz = points[c + 2] - points[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const size = Math.hypot(n[0], n[1], n[2]);
    const isFlat = size < 1e-6;
    if (isFlat) continue;
    const isWall = Math.abs(n[0] * up[0] + n[1] * up[1] + n[2] * up[2]) / size < MAX_LEAN;
    if (!isWall) continue;
    const [e, f] = onBase.map((v) => v * 3);
    const ex = points[f] - points[e];
    const ey = points[f + 1] - points[e + 1];
    const ez = points[f + 2] - points[e + 2];
    // (b − a) × up along the triangle's outward normal, else the edge the other way round.
    const out =
      (ey * up[2] - ez * up[1]) * n[0] + (ez * up[0] - ex * up[2]) * n[1] + (ex * up[1] - ey * up[0]) * n[2];
    const [from, to] = out > 0 ? [e, f] : [f, e];
    for (const at of [from, to]) building.edges.push(points[at], points[at + 1], points[at + 2]);
  }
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
    tallM: Float32Array.from(whole, (b) => b.c.tallM),
    start,
    edges,
  };
}

/** Whether the edges go round in rings: as many leave every corner as arrive at it. */
function isClosed(edges: readonly number[]): boolean {
  const isTooFew = edges.length < 3 * 6;
  if (isTooFew) return false;
  const corners: Array<{ x: number; y: number; z: number; balance: number }> = [];
  for (let i = 0; i < edges.length; i += 3) {
    const [x, y, z] = [edges[i], edges[i + 1], edges[i + 2]];
    const step = i % 6 === 0 ? 1 : -1;
    const known = corners.find((c) => Math.hypot(c.x - x, c.y - y, c.z - z) < CORNER_M);
    if (known) known.balance += step;
    else corners.push({ x, y, z, balance: step });
  }
  return corners.every((c) => c.balance === 0);
}
