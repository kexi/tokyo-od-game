import { Vector3 } from "../gpu";
import { carriagewayWidth } from "./laneChange";
import type { RoadGraph } from "./roads";
import { streetProfile } from "./shapeRules/rules";
import type { GridDem, GridOf } from "./terrainSurface";

/**
 * 地面を道に沿って整える (design: 「地面を道に沿って整える設計」, 2026-12-10): heights to add to the
 * drawn terrain's vertices (terrainSurface.ts GridDem, ~15.5 m apart) so the ground under a street
 * follows its smooth profile (shapeRules/rules.ts streetProfile) rather than the DEM's pixel noise.
 * Pure, not yet read by the game: `just check-road-shape` estimates what it would change (PR 1); the
 * game would add the offsets where it reads the vertices (DemStore.vertex, terrainSteps), so the mesh,
 * the collider, groundY and the pavements move together.
 *
 * The offsets solve one least-squares problem: each sample on a street asks the drawn surface there
 * (the triangle's three vertices, as drawnHeightAt weighs them) to move by its `delta`; every moved
 * vertex is pulled toward its 4 neighbours (and toward 0 where the neighbour does not move), and
 * lightly toward 0 itself. Offsets past ±maxM are held there and the rest solved again. fitStreets
 * repeats it a few rounds, reading the streets' profiles again on the fitted ground.
 */

export type GroundFitSample = {
  /** The point's grid coordinates (terrainSurface.ts gridI / gridJ). */
  i: number;
  j: number;
  /** How far the surface there should move (m): the smooth profile − the drawn ground. */
  delta: number;
  weight: number;
};

export type GroundFitOptions = {
  /** Pull of a vertex toward 0 (per sample weight), so a vertex no sample pins stays put. */
  lambda: number;
  /** Pull between neighbouring vertices, and of a moved vertex toward an unmoved neighbour. */
  mu: number;
  /** Largest offset (m); past it a vertex is held at ±maxM. */
  maxM: number;
  /** Vertices that must not move (water, a deck's bank, an expressway cut). */
  isFrozen?: (i: number, j: number) => boolean;
};

export const GROUND_FIT_DEFAULTS: GroundFitOptions = { lambda: 0.01, mu: 0.1, maxM: 0.3 };

/**
 * Rounds of fitStreets: each street's smooth profile is fitted to the ground it stands on, bump
 * included, so one round takes out only part of a bump; the next reads the profile again on the
 * fitted ground. On a 0.6 m bump under a street (tests/groundFit.test.ts) S6's departure goes
 * 0.18 → 0.12 m in 1 round, 0.07 m in 3.
 */
export const GROUND_FIT_ROUNDS = 3;

/** One number per vertex: i below 2^21 (z15 · 64), so i · 2^21 + j stays an exact double. */
const SPAN = 2 ** 21;
export const vertexKey = (i: number, j: number): number => i * SPAN + j;
const keyI = (key: number) => Math.floor(key / SPAN);
const keyJ = (key: number) => key - keyI(key) * SPAN;

/**
 * The three vertices of the drawn triangle a grid point lies in and their weights, as drawnHeightAt
 * interpolates (each cell split along its b–c diagonal).
 */
export function triangleOf(gi: number, gj: number): Array<{ key: number; w: number }> {
  const i0 = Math.floor(gi);
  const j0 = Math.floor(gj);
  const u = gi - i0;
  const v = gj - j0;
  if (u + v <= 1)
    return [
      { key: vertexKey(i0, j0), w: 1 - u - v },
      { key: vertexKey(i0 + 1, j0), w: u },
      { key: vertexKey(i0, j0 + 1), w: v },
    ];
  return [
    { key: vertexKey(i0 + 1, j0 + 1), w: u + v - 1 },
    { key: vertexKey(i0, j0 + 1), w: 1 - u },
    { key: vertexKey(i0 + 1, j0), w: 1 - v },
  ];
}

export type GroundFit = {
  /** Offset (m) per vertex key; vertices absent are 0. */
  offsets: Map<number, number>;
  /** Vertices held at ±maxM. */
  clamped: number;
  /** Conjugate-gradient iterations, both passes. */
  iterations: number;
};

/**
 * The offsets for a set of street samples (see the module comment). How: the normal equations,
 * matrix-free, by conjugate gradients over the vertices the samples' triangles touch; a second pass
 * with the vertices past ±maxM held there.
 */
export function fitGround(
  samples: GroundFitSample[],
  options: GroundFitOptions = GROUND_FIT_DEFAULTS,
): GroundFit {
  const rows = samples.map((s) => ({ tri: triangleOf(s.i, s.j), delta: s.delta, weight: s.weight }));
  const index = new Map<number, number>();
  for (const row of rows)
    for (const { key } of row.tri) {
      const isFrozen = options.isFrozen?.(keyI(key), keyJ(key)) ?? false;
      if (!isFrozen && !index.has(key)) index.set(key, index.size);
    }
  const keys = [...index.keys()];
  const n = keys.length;
  // Each row's vertices as unknown indices (−1: frozen, offset 0).
  const rowIdx = rows.map((row) => row.tri.map(({ key }) => index.get(key) ?? -1));
  // The 4 neighbours of each unknown: an index, or −1 for a vertex that stays at 0.
  const neighbours = keys.map((key) => {
    const i = keyI(key);
    const j = keyJ(key);
    return [vertexKey(i + 1, j), vertexKey(i - 1, j), vertexKey(i, j + 1), vertexKey(i, j - 1)].map(
      (k) => index.get(k) ?? -1,
    );
  });
  const held = new Float64Array(n).fill(Number.NaN);
  let iterations = 0;
  const isFree = (k: number) => Number.isNaN(held[k]);
  const solve = () => {
    // b = Aᵀ W δ minus what the held vertices already give.
    const b = new Float64Array(n);
    rows.forEach((row, r) => {
      let fixed = 0;
      row.tri.forEach(({ w }, t) => {
        const k = rowIdx[r][t];
        if (k >= 0 && !isFree(k)) fixed += w * held[k];
      });
      row.tri.forEach(({ w }, t) => {
        const k = rowIdx[r][t];
        if (k >= 0 && isFree(k)) b[k] += row.weight * w * (row.delta - fixed);
      });
    });
    for (let k = 0; k < n; k++) {
      if (!isFree(k)) continue;
      for (const m of neighbours[k]) if (m >= 0 && !isFree(m)) b[k] += options.mu * held[m];
    }
    const apply = (x: Float64Array, out: Float64Array) => {
      out.fill(0);
      rows.forEach((row, r) => {
        let v = 0;
        row.tri.forEach(({ w }, t) => {
          const k = rowIdx[r][t];
          if (k >= 0 && isFree(k)) v += w * x[k];
        });
        row.tri.forEach(({ w }, t) => {
          const k = rowIdx[r][t];
          if (k >= 0 && isFree(k)) out[k] += row.weight * w * v;
        });
      });
      for (let k = 0; k < n; k++) {
        if (!isFree(k)) continue;
        out[k] += options.lambda * x[k];
        for (const m of neighbours[k]) {
          out[k] += options.mu * x[k];
          if (m >= 0 && isFree(m)) out[k] -= options.mu * x[m];
        }
      }
    };
    const x = new Float64Array(n);
    const r = Float64Array.from(b);
    const p = Float64Array.from(r);
    const ap = new Float64Array(n);
    let rr = r.reduce((t, v) => t + v * v, 0);
    const tol = 1e-12 * Math.max(1, rr);
    for (let it = 0; it < 4 * n + 10 && rr > tol; it++) {
      iterations++;
      apply(p, ap);
      const pap = p.reduce((t, v, k) => t + v * ap[k], 0);
      if (pap <= 0) break;
      const alpha = rr / pap;
      for (let k = 0; k < n; k++) {
        x[k] += alpha * p[k];
        r[k] -= alpha * ap[k];
      }
      const next = r.reduce((t, v) => t + v * v, 0);
      const beta = next / rr;
      rr = next;
      for (let k = 0; k < n; k++) p[k] = r[k] + beta * p[k];
    }
    return x;
  };
  let x = solve();
  let clamped = 0;
  for (let k = 0; k < n; k++)
    if (Math.abs(x[k]) > options.maxM) {
      held[k] = Math.sign(x[k]) * options.maxM;
      clamped++;
    }
  if (clamped > 0) x = solve();
  const offsets = new Map<number, number>();
  for (let k = 0; k < n; k++) {
    const v = Number.isNaN(held[k]) ? Math.max(-options.maxM, Math.min(options.maxM, x[k])) : held[k];
    if (v !== 0) offsets.set(keys[k], v);
  }
  return { offsets, clamped, iterations };
}

/** The drawn ground with the offsets added at its vertices. */
export function withOffsets(dem: GridDem, offsets: Map<number, number>): GridDem {
  return {
    vertex: (i, j) => {
      const h = dem.vertex(i, j);
      return h === null ? null : h + (offsets.get(vertexKey(i, j)) ?? 0);
    },
  };
}

/** Weight of the samples across the asphalt (each side) against the centreline's. */
const SIDE_WEIGHT = 0.5;
/** Where across the carriageway the side samples are, as a share of its half width. */
const SIDE_AT = 0.8;

/**
 * What each street asks of the ground: at each sample of its profile (rules.ts streetProfile, every
 * 2 m) the drawn ground should move by fit − h, at the centreline and at both sides of the
 * carriageway alike (the street's cross-fall is kept, only its length is smoothed). Streets with no
 * profile (decks, not loaded) and samples on a deck over water ask nothing.
 */
export function streetSamples(
  graph: RoadGraph,
  gridOf: GridOf,
  heightAt: (x: number, z: number) => number | null,
  isOverWater?: (x: number, z: number) => boolean,
): GroundFitSample[] {
  const out: GroundFitSample[] = [];
  const side = new Vector3();
  for (const seg of graph.segments) {
    const profile = streetProfile(graph, seg, heightAt, isOverWater);
    if (!profile) continue;
    const half = (carriagewayWidth(seg) / 2) * SIDE_AT;
    const { pos, h, fit } = profile;
    for (let k = 0; k < pos.length; k++) {
      // The ground under a deck is not what the street drives on.
      if (profile.deck[k]) continue;
      const delta = fit[k] - h[k];
      const centre = gridOf(pos[k].x, pos[k].z);
      out.push({ i: centre.i, j: centre.j, delta, weight: 1 });
      const prev = pos[Math.max(0, k - 1)];
      const next = pos[Math.min(pos.length - 1, k + 1)];
      side
        .set(next.z - prev.z, 0, prev.x - next.x)
        .normalize()
        .multiplyScalar(half);
      for (const sign of [1, -1]) {
        const g = gridOf(pos[k].x + sign * side.x, pos[k].z + sign * side.z);
        out.push({ i: g.i, j: g.j, delta, weight: SIDE_WEIGHT });
      }
    }
  }
  return out;
}

/**
 * The ground fitted to the streets over GROUND_FIT_ROUNDS rounds (see GROUND_FIT_ROUNDS): each round
 * reads every street's profile on the ground fitted so far and adds what fitGround gives; the sum
 * is held within ±maxM. `heightOn` reads a ground (GridDem) at the frame's (x, z).
 */
export function fitStreets(
  graph: RoadGraph,
  gridOf: GridOf,
  dem: GridDem,
  heightOn: (ground: GridDem) => (x: number, z: number) => number | null,
  options: GroundFitOptions = GROUND_FIT_DEFAULTS,
  rounds = GROUND_FIT_ROUNDS,
  isOverWater?: (x: number, z: number) => boolean,
): GroundFit & { samples: number } {
  const total = new Map<number, number>();
  let iterations = 0;
  let samples = 0;
  for (let round = 0; round < rounds; round++) {
    const asked = streetSamples(graph, gridOf, heightOn(withOffsets(dem, total)), isOverWater);
    samples = asked.length;
    const fit = fitGround(asked, options);
    iterations += fit.iterations;
    for (const [key, v] of fit.offsets) {
      const sum = (total.get(key) ?? 0) + v;
      total.set(key, Math.max(-options.maxM, Math.min(options.maxM, sum)));
    }
  }
  const clamped = [...total.values()].filter((v) => Math.abs(v) >= options.maxM - 1e-9).length;
  return { offsets: total, clamped, iterations, samples };
}
