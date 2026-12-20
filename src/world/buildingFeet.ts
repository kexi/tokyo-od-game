/**
 * 建物の足: a PLATEAU building's walls reach down to the drawn ground wherever that ground is lower
 * than the building's base. Never raised.
 *
 * Why: LOD1 extrudes each building from its own base height (PLATEAU's, from its own survey) to its
 * roof, while the game draws the ground from GSI DEM5A, smoothed and laid on a ~7.8 m grid of
 * triangles (terrainSurface.ts drawnHeightAt). Where the drawn ground is lower than the base (a DEM
 * that differs, a DEM gap filled with sea level, a ground override, the grid cutting a slope), the box
 * floated: 千葉港's warehouses up to a few metres over the quay (scripts/qa/views/chiba.json
 * port.port-tower, 2026-12-19), with sky under them.
 *
 * How (the rule, one per building = feature id of the tile mesh):
 * - its base vertices are those within BASE_BAND of its lowest vertex (LOD1: the bottom of every
 *   wall quad, and the floor);
 * - the drawn ground is read under them and along every wall's bottom edge every SAMPLE_STEP_M (the
 *   drawn ground is planar inside each grid triangle, so a long wall can hang over a dip between its
 *   corners), and the lowest of these is the building's ground;
 * - if the base is more than FEET.value.min over that ground, every base vertex goes down by the gap
 *   plus FEET.value.sink, along the ellipsoid's up at the building: one flat drop for the whole
 *   building.
 * Why one flat drop, not each vertex to the ground under it: the façade (facadeData.ts) and the
 * 袖看板 (signWalls.ts) take the base ring as the band within 0.3 m of the lowest vertex, and a
 * sloping bottom would drop walls out of that band (their signs with them). A flat bottom keeps the
 * box a box; the part of it below the ground on the higher side is simply not seen.
 * The façade keeps PLATEAU's base: the drop goes to the façade computation (`feet` by feature id),
 * which measures storeys, the shop front's row and the height rule from the base as it was, and the
 * 袖看板's walls are read from the vertices as PLATEAU has them; so the rule adds a skirt under a
 * building and restyles nothing.
 *
 * Left alone: a 無壁舎 raised into a slab (openStructures.ts; its floor is where the slab is meant
 * to be), a building whose ground is not known (a DEM tile that failed), and one whose base stands
 * CLEARANCE_HEIGHT (構造令 第12条, 4.5 m) or more over the ground: there is room for a street under it,
 * so it stands on something (a viaduct, a deck, a bridge) and a wall down to the ground would close
 * what runs under. 東京駅's buildings up on the railway viaduct (35.6813, 139.7675: 11–14 m over the
 * street, 2026-12-19) are such; the floating boxes the rule is for were all under 4.4 m (千葉港's
 * quays with main's DEM up to 3.9 m, 千葉駅東口 4.4 m with its plaza levelled). Counted as held.
 *
 * Where it runs: in the façade worker (buildingFacadeData.ts), which turns every vertex into ECEF
 * already, so the main thread only waits for the DEM tiles, hands over their grid vertices (feetInput)
 * and puts the moved vertices into the geometry when the answer comes (applyFeet), before the tile is
 * shown: the walls, the ECEF copy the landmark cut reads, and the colliders built from the triangles
 * all see the lowered walls. Why not on the main thread as the first version did: ~140 ns a vertex,
 * 360 ms over a town's load at 千葉駅 (2.6 M vertices) with meshes up to 16 ms, ten times the
 * façade's own main-thread share (2026-12-19, scripts/qa/building-feet.ts).
 */

import { type BufferGeometry, type Matrix4, Vector3 } from "../gpu";
import { TERRAIN_SEGMENTS, TERRAIN_ZOOM } from "../config";
import type { Assumption } from "../expressway/assumptions";
import { CLEARANCE_HEIGHT } from "../law/roadStandards";
import { WGS84_A, WGS84_E2, ecefToGeodetic, geodeticToEcef } from "../geo/ellipsoid";
import { type GridDem, drawnHeightAtGrid, gridI, gridJ } from "./terrainSurface";
import { BASE_BAND } from "./signWalls";
import { vertexOfTile } from "./tileDem";

/**
 * When the walls are taken down, and how far under the ground they end (m).
 * `min`: a base less than this over the drawn ground is left (a gap under it is below the asphalt and
 * the pavements, which stand STREET_LIFT_M 0.1 m and more over the drawn ground, so not seen from the
 * street). `sink`: how far below the lowest ground read the walls end, for the ground between the
 * samples (SAMPLE_STEP_M) that can still be a little lower.
 */
export const FEET: Assumption<{ min: number; sink: number }> = {
  value: { min: 0.1, sink: 0.2 },
  verified: false,
  reason:
    "未確認。min は舗装・歩道が描いた地面から 0.1 m 以上（STREET_LIFT_M）上に立ち、それより小さい隙間は通りから見えないとして置いた。sink は 3 m 刻みの読みの間で地面がまだ下がる分（7.8 m の三角形の中で数 cm）より十分深く、地下に隠れる長さとして置いた",
};

/**
 * The longest a near tile waits for the DEM tiles its buildings read (ms). A building whose tile is
 * still out then is left as PLATEAU has it, and the main thread lowers it when the tile comes
 * (BuildingFacadePlugin.retryFeet).
 */
export const FEET_WAIT: Assumption<number> = {
  value: 3000,
  verified: false,
  reason:
    "未確認。DEM タイル 1 枚（PNG と、穴があれば文字版と DEM10B）は普段 0.1〜1 s で来る。それより長い待ちで街のタイルの読み込みの枠を持ち続けないよう、後からの直し（retryFeet）に回す長さとして置いた",
};

/**
 * A building whose base stands this much or more over the drawn ground is held (left as it is): the
 * height a street needs under it (CLEARANCE_HEIGHT, 構造令 第12条 4.5 m), so it is taken to stand on
 * something (a viaduct, a deck, a bridge). A heuristic borrowing the statute's value, not its use.
 */
export const FEET_HOLD: Assumption<number> = {
  value: CLEARANCE_HEIGHT.value,
  verified: false,
  reason:
    "未確認。道路が下を通れる高さ（構造令 第12条の建築限界 4.5 m）で浮く建物は高架・床・橋の上に立つと見る。2026-12-19 に残した側を見て、東京駅・神田・浅草橋の高架の上の建物（10〜14 m）と粗い親タイルの壁の無い写し（50〜190 m）だった。飯田橋の 5.0 m の 2 棟（川・濠の縁か）は確かめていない。浮いた箱で下ろしたかったものは 4.4 m 以下（千葉駅東口 4.37 m、千葉港 3.86 m）",
};

/** The longest step (m) between ground reads along a wall's bottom edge: under half a grid cell (~7.8 m). */
export const SAMPLE_STEP_M = 3;

const S = TERRAIN_SEGMENTS;
// WGS84, for the ellipsoid's up at a vertex.
const A2 = WGS84_A ** 2;
const B2 = (WGS84_A * Math.sqrt(1 - WGS84_E2)) ** 2;
/** Grid steps round the world at TERRAIN_ZOOM (gridI's and gridJ's scale). */
const GRID_WORLD = 2 ** TERRAIN_ZOOM * S;

/**
 * What the main thread reads the ground from: the drawn ground's tiles (DemStore), whether they are
 * in, and the geoid (ellipsoidal).
 */
export type FeetGround = {
  /**
   * Whether a z15 tile is one the near terrain draws now (absent: every tile): only those are waited
   * for (feetInput); a tile beyond is read if it is loaded already.
   */
  isNear?(x: number, y: number): boolean;
  isLoaded(x: number, y: number): boolean;
  load(x: number, y: number): Promise<unknown>;
  tile(x: number, y: number): Float32Array | null;
  ellipsoidal(lat: number, lon: number, orthometric: number): number;
};

/**
 * What the worker reads the ground from: the drawn grid's vertices of the z15 tiles round the mesh
 * (S × S each, vertex (i, j) of tile (x, y) at grid[(j − S·y)·S + (i − S·x)]), the geoid at the
 * corners of the box they cover (bilinear between: the geoid bends by millimetres over a few km),
 * and openStructures' mask of the 無壁舎 it raised into slabs (liftOpenStructures' `raised`; null: none).
 */
export type FeetInput = {
  tiles: Array<{ x: number; y: number; grid: Float32Array }>;
  geoid: {
    lat0: number;
    lat1: number;
    lon0: number;
    lon1: number;
    n00: number;
    n01: number;
    n10: number;
    n11: number;
  };
  raised: Uint8Array | null;
};

/**
 * One building the rule looked at: where it stands, its base (WGS84 ellipsoidal m), its gap (m; NaN:
 * not known), its drop (m, 0: none).
 */
export type FootReads = {
  base: Float64Array;
  id: Int32Array;
  lat: Float64Array;
  lon: Float64Array;
  gap: Float32Array;
  drop: Float32Array;
  /** 1 where it was held (FEET_HOLD, or a street runs under it: buildingFeetStreets.ts). */
  held: Uint8Array;
};

/** What the rule did in a mesh, from the worker. */
export type FeetOutput = {
  /** The drop by feature id (m, 0: none), or null when nothing went down. */
  feet: Float32Array | null;
  /** The vertices it moved and where to (the mesh's frame, 3 a vertex). */
  moved: Uint32Array;
  to: Float32Array;
  reads: FootReads;
  /** Buildings looked at, lowered, left because the ground was not known, held (CLEARANCE_HEIGHT or more). */
  checked: number;
  lowered: number;
  unknown: number;
  held: number;
  /** Its time in the worker (ms). */
  ms: number;
};

/**
 * Where a mesh's buildings stand: each one's base, its up, a reference point for its lat/lon, and
 * the ground reads to take (grid coordinates), before any ground is read.
 */
export type FeetPlan = {
  /** The vertices' height along their building's up, their feature id. */
  height: Float64Array;
  ids: Int32Array;
  /** Per feature id: 1 for a building the rule looks at. */
  looked: Uint8Array;
  /** Per feature id: its lowest vertex's height along its up, its up (3 a feature). */
  low: Float64Array;
  up: Float64Array;
  /** Per feature id: its base's ellipsoidal height (m, NaN: no base found) and where (degrees). */
  base: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  /** The ground reads: grid i, grid j (2 a read), feature id; `count` of them. */
  samples: { grid: Float64Array; id: Int32Array; count: number };
};

/**
 * Plans the rule for a mesh: `world` its vertices in ECEF (doubles, 3 a vertex), `ids` their feature
 * ids, `index` its triangles (null: each three vertices in turn). A 無壁舎 openStructures raised into a
 * slab (`raised`) is left out, and so is a feature with no height over its base band (a flat piece:
 * all of it would go down). `only`, when given, limits the rule to those feature ids (the main thread's
 * retry of the buildings whose ground was not known). Null when no vertex has an id.
 * How it stays cheap: one pass for each building's up, lowest and highest vertex, then for each
 * building one exact geodetic conversion at its first base vertex and from there a linear map from
 * ECEF to the drawn grid's coordinates (over a building the Mercator's bend is a few millimetres).
 */
export function planFeet(
  world: Float64Array,
  ids: Int32Array,
  index: ArrayLike<number> | null,
  raised: Uint8Array | null,
  only: Uint8Array | null = null,
): FeetPlan | null {
  const n = ids.length;
  let maxId = -1;
  for (let i = 0; i < n; i++) if (ids[i] > maxId) maxId = ids[i];
  if (maxId < 0) return null;
  const features = maxId + 1;
  const height = new Float64Array(n);
  const up = new Float64Array(features * 3);
  const hasUp = new Uint8Array(features);
  const low = new Float64Array(features).fill(Infinity);
  const high = new Float64Array(features).fill(-Infinity);
  for (let i = 0; i < n; i++) {
    const id = ids[i];
    const isOut = id < 0 || (only !== null && only[id] !== 1);
    if (isOut) continue;
    const x = world[i * 3];
    const y = world[i * 3 + 1];
    const z = world[i * 3 + 2];
    // Each building's own up (the ellipsoid's normal at its first vertex): across a tile of a few km
    // one up for all would tilt by up to 0.03°, 5 cm over a 100 m building; within one it is < 1 mm.
    const isFirst = hasUp[id] === 0;
    if (isFirst) {
      const ux = x / A2;
      const uy = y / A2;
      const uz = z / B2;
      const len = Math.hypot(ux, uy, uz);
      up[id * 3] = ux / len;
      up[id * 3 + 1] = uy / len;
      up[id * 3 + 2] = uz / len;
      hasUp[id] = 1;
    }
    const h = x * up[id * 3] + y * up[id * 3 + 1] + z * up[id * 3 + 2];
    height[i] = h;
    if (h < low[id]) low[id] = h;
    if (h > high[id]) high[id] = h;
  }
  const looked = new Uint8Array(features);
  for (let id = 0; id < features; id++) {
    if (hasUp[id] === 0) continue;
    const isRaisedSlab = raised?.[id] === 1;
    const isFlat = high[id] - low[id] <= BASE_BAND;
    const isLeftOut = only !== null && only[id] !== 1;
    if (isRaisedSlab || isFlat || isLeftOut) continue;
    looked[id] = 1;
  }
  const base = new Float64Array(features).fill(Number.NaN);
  const lat = new Float64Array(features);
  const lon = new Float64Array(features);
  // Per feature: the reference point (3), its grid coordinates (2), and the grid's i and j per ECEF
  // metre (3 each): gi = gi0 + (p − ref)·toI, gj = gj0 + (p − ref)·toJ.
  const ref = new Float64Array(features * 3);
  const grid0 = new Float64Array(features * 2);
  const toI = new Float64Array(features * 3);
  const toJ = new Float64Array(features * 3);
  const isBase = new Uint8Array(n);
  let grid = new Float64Array(Math.max(64, n));
  let sampleId = new Int32Array(Math.max(32, n >> 1));
  let count = 0;
  const addSample = (id: number, x: number, y: number, z: number) => {
    const dx = x - ref[id * 3];
    const dy = y - ref[id * 3 + 1];
    const dz = z - ref[id * 3 + 2];
    const isFull = count === sampleId.length;
    if (isFull) {
      const g = new Float64Array(count * 4);
      g.set(grid);
      grid = g;
      const s = new Int32Array(count * 2);
      s.set(sampleId);
      sampleId = s;
    }
    grid[count * 2] = grid0[id * 2] + dx * toI[id * 3] + dy * toI[id * 3 + 1] + dz * toI[id * 3 + 2];
    grid[count * 2 + 1] = grid0[id * 2 + 1] + dx * toJ[id * 3] + dy * toJ[id * 3 + 1] + dz * toJ[id * 3 + 2];
    sampleId[count] = id;
    count++;
  };
  for (let i = 0; i < n; i++) {
    const id = ids[i];
    if (id < 0 || looked[id] === 0) continue;
    const onBase = height[i] < low[id] + BASE_BAND;
    if (!onBase) continue;
    isBase[i] = 1;
    const x = world[i * 3];
    const y = world[i * 3 + 1];
    const z = world[i * 3 + 2];
    const isFirstBase = Number.isNaN(base[id]);
    if (isFirstBase) {
      const g = ecefToGeodetic(x, y, z);
      // The base is the lowest vertex: this one's geodetic height less how far it is over it.
      base[id] = g.h - (height[i] - low[id]);
      lat[id] = g.lat;
      lon[id] = g.lon;
      ref[id * 3] = x;
      ref[id * 3 + 1] = y;
      ref[id * 3 + 2] = z;
      const phi = (g.lat * Math.PI) / 180;
      const lam = (g.lon * Math.PI) / 180;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);
      const w = Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
      const meridian = (WGS84_A * (1 - WGS84_E2)) / (w * w * w);
      const prime = WGS84_A / w;
      // gridI = (lon + 180) / 360 · GRID_WORLD; gridJ falls by GRID_WORLD · sec φ / 2π a radian north.
      const perEast = GRID_WORLD / (2 * Math.PI * prime * cosPhi);
      const perNorth = -GRID_WORLD / (2 * Math.PI * cosPhi * meridian);
      toI[id * 3] = -Math.sin(lam) * perEast;
      toI[id * 3 + 1] = Math.cos(lam) * perEast;
      toI[id * 3 + 2] = 0;
      toJ[id * 3] = -sinPhi * Math.cos(lam) * perNorth;
      toJ[id * 3 + 1] = -sinPhi * Math.sin(lam) * perNorth;
      toJ[id * 3 + 2] = cosPhi * perNorth;
      grid0[id * 2] = gridI(g.lon);
      grid0[id * 2 + 1] = gridJ(g.lat);
    }
    addSample(id, x, y, z);
  }
  // Along each wall's bottom edge: a triangle with exactly two base vertices (a wall's lower
  // triangle; the floor's have three, the upper triangle one).
  const triangles = Math.floor((index ? index.length : n) / 3);
  for (let t = 0; t < triangles; t++) {
    const a = index ? index[t * 3] : t * 3;
    const b = index ? index[t * 3 + 1] : t * 3 + 1;
    const c = index ? index[t * 3 + 2] : t * 3 + 2;
    const onBase = isBase[a] + isBase[b] + isBase[c];
    if (onBase !== 2) continue;
    const p = isBase[a] === 0 ? b : a;
    const q = isBase[c] === 0 ? b : c;
    const id = ids[p];
    const isOneBuilding = ids[q] === id;
    if (!isOneBuilding) continue;
    const dx = world[q * 3] - world[p * 3];
    const dy = world[q * 3 + 1] - world[p * 3 + 1];
    const dz = world[q * 3 + 2] - world[p * 3 + 2];
    const steps = Math.ceil(Math.hypot(dx, dy, dz) / SAMPLE_STEP_M);
    for (let s = 1; s < steps; s++) {
      const f = s / steps;
      addSample(id, world[p * 3] + dx * f, world[p * 3 + 1] + dy * f, world[p * 3 + 2] + dz * f);
    }
  }
  return { height, ids, looked, low, up, base, lat, lon, samples: { grid, id: sampleId, count } };
}

/** The drawn ground of a FeetInput: its vertices (null outside its tiles) and the geoid between its corners. */
export type FeetGrid = GridDem & { undulation(lat: number, lon: number): number };

/** FeetGrid over a FeetInput, keeping the tile read last (a building's reads are nearly all in one). */
export function feetGrid(input: Pick<FeetInput, "tiles" | "geoid">): FeetGrid {
  const byKey = new Map<number, Float32Array>();
  for (const { x, y, grid } of input.tiles) byKey.set(x * 65536 + y, grid);
  let lastKey = Number.NaN;
  let last: Float32Array | null = null;
  const { lat0, lat1, lon0, lon1, n00, n01, n10, n11 } = input.geoid;
  return {
    vertex(i, j) {
      const tx = Math.floor(i / S);
      const ty = Math.floor(j / S);
      const key = tx * 65536 + ty;
      const isOther = key !== lastKey;
      if (isOther) {
        lastKey = key;
        last = byKey.get(key) ?? null;
      }
      return last ? last[(j - ty * S) * S + (i - tx * S)] : null;
    },
    undulation(lat, lon) {
      const u = lon1 > lon0 ? Math.min(1, Math.max(0, (lon - lon0) / (lon1 - lon0))) : 0;
      const v = lat1 > lat0 ? Math.min(1, Math.max(0, (lat - lat0) / (lat1 - lat0))) : 0;
      return (n00 * (1 - u) + n01 * u) * (1 - v) + (n10 * (1 - u) + n11 * u) * v;
    },
  };
}

/**
 * Each looked-at building's gap over the lowest drawn ground read under its walls (NaN: a read fell
 * outside the tiles given) and its drop: the rule, pure.
 */
export function footReads(plan: FeetPlan, ground: FeetGrid): FootReads {
  const features = plan.looked.length;
  const lowest = new Float64Array(features).fill(Infinity);
  const isUnknown = new Uint8Array(features);
  const { grid, id: sid, count } = plan.samples;
  for (let k = 0; k < count; k++) {
    const id = sid[k];
    if (isUnknown[id] === 1) continue;
    const h = drawnHeightAtGrid(ground, grid[k * 2], grid[k * 2 + 1]);
    if (h === null) {
      isUnknown[id] = 1;
      continue;
    }
    if (h < lowest[id]) lowest[id] = h;
  }
  const list: number[] = [];
  for (let id = 0; id < features; id++) {
    const hasBase = plan.looked[id] === 1 && !Number.isNaN(plan.base[id]);
    if (hasBase) list.push(id);
  }
  const reads: FootReads = {
    base: Float64Array.from(list, (id) => plan.base[id]),
    id: Int32Array.from(list),
    lat: new Float64Array(list.length),
    lon: new Float64Array(list.length),
    gap: new Float32Array(list.length),
    drop: new Float32Array(list.length),
    held: new Uint8Array(list.length),
  };
  const { min, sink } = FEET.value;
  for (const [k, id] of list.entries()) {
    const lat = plan.lat[id];
    const lon = plan.lon[id];
    reads.lat[k] = lat;
    reads.lon[k] = lon;
    const isKnown = isUnknown[id] === 0 && Number.isFinite(lowest[id]);
    if (!isKnown) {
      reads.gap[k] = Number.NaN;
      continue;
    }
    // The ground is orthometric (T.P.), the base ellipsoidal: one geoid height for the building.
    const gap = plan.base[id] - (lowest[id] + ground.undulation(lat, lon));
    reads.gap[k] = gap;
    const isFloating = gap > min;
    // Room for a street under it: it stands on something (see the top of the file).
    const isHeld = gap >= FEET_HOLD.value;
    reads.held[k] = isHeld ? 1 : 0;
    reads.drop[k] = isFloating && !isHeld ? gap + sink : 0;
  }
  return reads;
}

/**
 * Takes the base vertices of each building with a drop down by it, along its up, in `world` (ECEF,
 * changed in place). Returns the drops by feature id and the vertices moved, or null when none went
 * down.
 */
export function lowerFeet(
  world: Float64Array,
  plan: FeetPlan,
  reads: FootReads,
): { feet: Float32Array; moved: Uint32Array } | null {
  const feet = new Float32Array(plan.looked.length);
  let isAny = false;
  for (let k = 0; k < reads.id.length; k++) {
    if (!(reads.drop[k] > 0)) continue;
    feet[reads.id[k]] = reads.drop[k];
    isAny = true;
  }
  if (!isAny) return null;
  const moved: number[] = [];
  const { height, ids, low, up } = plan;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (id < 0) continue;
    const drop = feet[id];
    const isLowered = drop > 0 && height[i] < low[id] + BASE_BAND;
    if (!isLowered) continue;
    world[i * 3] -= up[id * 3] * drop;
    world[i * 3 + 1] -= up[id * 3 + 1] * drop;
    world[i * 3 + 2] -= up[id * 3 + 2] * drop;
    moved.push(i);
  }
  return { feet, moved: Uint32Array.from(moved) };
}

/**
 * The rule in the worker over a mesh whose vertices are in `world` (ECEF; the moved ones are changed
 * in place), `ids` and `index` as planFeet, `toMesh` the inverse of its matrix (the moved vertices go
 * back to the mesh's frame for the main thread).
 */
export function runFeet(
  world: Float64Array,
  ids: Int32Array,
  index: ArrayLike<number> | null,
  toMesh: Matrix4,
  input: FeetInput,
): FeetOutput | null {
  const started = performance.now();
  const plan = planFeet(world, ids, index, input.raised);
  if (!plan) return null;
  const reads = footReads(plan, feetGrid(input));
  const lowered = lowerFeet(world, plan, reads);
  const moved = lowered?.moved ?? new Uint32Array(0);
  const to = new Float32Array(moved.length * 3);
  const v = new Vector3();
  for (const [k, i] of moved.entries()) {
    v.set(world[i * 3], world[i * 3 + 1], world[i * 3 + 2]).applyMatrix4(toMesh);
    to[k * 3] = v.x;
    to[k * 3 + 1] = v.y;
    to[k * 3 + 2] = v.z;
  }
  let lowCount = 0;
  let unknown = 0;
  let held = 0;
  for (let k = 0; k < reads.id.length; k++) {
    if (reads.drop[k] > 0) lowCount++;
    if (Number.isNaN(reads.gap[k])) unknown++;
    held += reads.held[k];
  }
  return {
    feet: lowered?.feet ?? null,
    moved,
    to,
    reads,
    checked: reads.id.length,
    lowered: lowCount,
    unknown,
    held,
    ms: performance.now() - started,
  };
}

/** The buffers of a FeetOutput, to transfer with the worker's reply. */
export function feetBuffers(output: FeetOutput | null | undefined): ArrayBuffer[] {
  if (!output) return [];
  const { feet, moved, to, reads } = output;
  return [feet, moved, to, reads.base, reads.id, reads.lat, reads.lon, reads.gap, reads.drop, reads.held]
    .filter((a) => a !== null)
    .map((a) => a.buffer as ArrayBuffer);
}

/** A mesh whose bounds cover more z15 tiles than this has its tiles found from its vertices (feetTiles). */
const BOX_TILES_MAX = 9;
/** Grid cells round a vertex whose tiles are taken (feetTiles): the +1 vertex read and the linear map's error. */
const TILE_MARGIN = 2;

/**
 * The z15 tiles under a lat/lon box and those east and south its edge reads take (drawnHeightAtGrid
 * reads the vertices ⌊gi⌋ … ⌊gi⌋ + 1, ⌊gj⌋ … ⌊gj⌋ + 1; gridJ grows southward), or null past
 * BOX_TILES_MAX (a coarse parent tile's box).
 */
function tilesOfBox(box: {
  lat0: number;
  lat1: number;
  lon0: number;
  lon1: number;
}): Array<[number, number]> | null {
  // One cell of margin all round (a vertex on the region's edge in float32, the +1 vertex read).
  const x0 = Math.floor((gridI(box.lon0) - 1) / S);
  const x1 = Math.floor((Math.floor(gridI(box.lon1)) + 2) / S);
  const y0 = Math.floor((gridJ(box.lat1) - 1) / S);
  const y1 = Math.floor((Math.floor(gridJ(box.lat0)) + 2) / S);
  const isLarge = (x1 - x0 + 1) * (y1 - y0 + 1) > BOX_TILES_MAX;
  if (isLarge) return null;
  const tiles: Array<[number, number]> = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push([x, y]);
  return tiles;
}

/**
 * The z15 tiles a mesh's reads can fall in, and its lat/lon box (the geoid's corners).
 * How: the tile's own bounding region (else the mesh's bounds taken to lat/lon: the loader leaves
 * most without, and computing them is a pass over the vertices), the tiles under it and those east
 * and south its edge vertices read. A coarse parent tile spans a ward with a few dozen buildings in it:
 * its box would ask for dozens of DEM tiles under nothing, so past BOX_TILES_MAX the tiles are those
 * within TILE_MARGIN cells of each vertex (a linear map from the mesh's centre to the grid: over 8 km
 * the Mercator bends by under a metre). Such a mesh has a few thousand vertices: why not do it for
 * every mesh: a near leaf has tens of thousands and its box is a tile or four.
 */
export function feetTiles(
  geometry: BufferGeometry,
  matrixWorld: Matrix4,
  region: ArrayLike<number> | null = null,
): {
  tiles: Array<[number, number]>;
  box: { lat0: number; lat1: number; lon0: number; lon1: number };
} | null {
  const pos = geometry.getAttribute("position");
  if (!pos || pos.count === 0) return null;
  let lat0 = Infinity;
  let lat1 = -Infinity;
  let lon0 = Infinity;
  let lon1 = -Infinity;
  const v = new Vector3();
  const hasRegion = region !== null && region.length >= 4;
  if (hasRegion) {
    // The tile's boundingVolume.region (radians: west, south, east, north): no pass over the vertices.
    lon0 = (region[0] * 180) / Math.PI;
    lat0 = (region[1] * 180) / Math.PI;
    lon1 = (region[2] * 180) / Math.PI;
    lat1 = (region[3] * 180) / Math.PI;
  } else {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const bounds = geometry.boundingBox;
    if (!bounds || bounds.isEmpty()) return null;
    for (let k = 0; k < 8; k++) {
      v.set(
        k & 1 ? bounds.max.x : bounds.min.x,
        k & 2 ? bounds.max.y : bounds.min.y,
        k & 4 ? bounds.max.z : bounds.min.z,
      ).applyMatrix4(matrixWorld);
      const g = ecefToGeodetic(v.x, v.y, v.z);
      lat0 = Math.min(lat0, g.lat);
      lat1 = Math.max(lat1, g.lat);
      lon0 = Math.min(lon0, g.lon);
      lon1 = Math.max(lon1, g.lon);
    }
  }
  const box = { lat0, lat1, lon0, lon1 };
  const boxTiles = tilesOfBox(box);
  if (boxTiles) return { tiles: boxTiles, box };
  // The linear map at the box's centre: east and north metres, then grid steps.
  const centre = { lat: (lat0 + lat1) / 2, lon: (lon0 + lon1) / 2 };
  const { x: cx, y: cy, z: cz } = geodeticToEcef(centre.lat, centre.lon, 0);
  const phi = (centre.lat * Math.PI) / 180;
  const lam = (centre.lon * Math.PI) / 180;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const w = Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
  const perEast = GRID_WORLD / (2 * Math.PI * (WGS84_A / w) * cosPhi);
  const perNorth = -GRID_WORLD / (2 * Math.PI * cosPhi * ((WGS84_A * (1 - WGS84_E2)) / (w * w * w)));
  const toI = [-Math.sin(lam) * perEast, Math.cos(lam) * perEast, 0];
  const toJ = [-sinPhi * Math.cos(lam) * perNorth, -sinPhi * Math.sin(lam) * perNorth, cosPhi * perNorth];
  const gi0 = gridI(centre.lon);
  const gj0 = gridJ(centre.lat);
  const e = matrixWorld.elements;
  const keys = new Set<number>();
  const tiles: Array<[number, number]> = [];
  let lastRange = Number.NaN;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const dx = e[0] * px + e[4] * py + e[8] * pz + e[12] - cx;
    const dy = e[1] * px + e[5] * py + e[9] * pz + e[13] - cy;
    const dz = e[2] * px + e[6] * py + e[10] * pz + e[14] - cz;
    const gi = gi0 + dx * toI[0] + dy * toI[1] + dz * toI[2];
    const gj = gj0 + dx * toJ[0] + dy * toJ[1] + dz * toJ[2];
    const tx0 = Math.floor((gi - TILE_MARGIN) / S);
    const ty0 = Math.floor((gj - TILE_MARGIN) / S);
    const tx1 = Math.floor((gi + 1 + TILE_MARGIN) / S);
    const ty1 = Math.floor((gj + 1 + TILE_MARGIN) / S);
    // Neighbouring vertices are nearly always in the same tiles as the last one.
    const range = ((tx0 * 4 + (tx1 - tx0)) * 65536 + ty0) * 4 + (ty1 - ty0);
    if (range === lastRange) continue;
    lastRange = range;
    for (let x = tx0; x <= tx1; x++)
      for (let y = ty0; y <= ty1; y++) {
        const key = x * 65536 + y;
        if (keys.has(key)) continue;
        keys.add(key);
        tiles.push([x, y]);
      }
  }
  return { tiles, box };
}

/** The grid vertices of a loaded z15 DEM tile (S × S, as FeetInput holds them). */
export function tileGrid(tile: Float32Array, x: number, y: number): Float32Array {
  const grid = new Float32Array(S * S);
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) grid[j * S + i] = vertexOfTile(tile, x, y, x * S + i, y * S + j);
  return grid;
}

/**
 * What the worker needs for a mesh (FeetInput), once the DEM tiles it reads are in: waits for those
 * the near terrain draws (ground.isNear) and not loaded yet (DemStore.load is shared with the terrain,
 * so such a tile is fetched once); a tile beyond is read if it is loaded already, and the buildings
 * on one that is not stay as PLATEAU has them (counted as unknown). `waited`: how many were waited for
 * and how long (ms). Null when the mesh has no bounds.
 * Why wait for the near ones rather than skip and mend the building later: the façade, the ECEF copy,
 * the colliders and the sign walls are all made from these vertices right after, and redoing them for
 * a tile already shown would cost more than the wait, mostly none in play (the terrain loads the DEM
 * round the car first). Why not wait for every tile: a coarse parent tile's buildings spread over a
 * ward, and their DEM (150–190 tiles at 丸の内, the tile holding its parse slot meanwhile) made the
 * town settle 4.8 s later (2026-12-19); beyond the terrain's square the ground drawn is the far ground.
 */
export async function feetInput(
  geometry: BufferGeometry,
  matrixWorld: Matrix4,
  ground: FeetGround,
  raised: Uint8Array | null,
  /** The grids made so far by tile (x · 65536 + y): a DEM tile does not change once loaded. */
  grids: Map<number, Float32Array> = new Map(),
  /** The 3D Tiles tile's boundingVolume.region (radians), when it has one. */
  region: ArrayLike<number> | null = null,
): Promise<{
  input: FeetInput;
  /** Every z15 tile the mesh reads (the retry waits for those not loaded). */
  tiles: Array<[number, number]>;
  waitedTiles: number;
  waitMs: number;
  mainMs: number;
} | null> {
  const started = performance.now();
  const area = feetTiles(geometry, matrixWorld, region);
  if (!area) return null;
  const isNear = (x: number, y: number) => ground.isNear?.(x, y) ?? true;
  const missing = area.tiles.filter(([x, y]) => !ground.isLoaded(x, y) && isNear(x, y));
  let mainMs = performance.now() - started;
  let waitMs = 0;
  if (missing.length > 0) {
    const waitStart = performance.now();
    // At most FEET_WAIT: a DEM tile that is slow leaves its buildings to the retry when it comes
    // (BuildingFacadePlugin.retryFeet), not the tile waiting on it.
    const loads = Promise.all(missing.map(([x, y]) => ground.load(x, y).catch(() => null)));
    await Promise.race([loads, new Promise((resolve) => setTimeout(resolve, FEET_WAIT.value))]);
    waitMs = performance.now() - waitStart;
  }
  const gridStart = performance.now();
  const tiles: FeetInput["tiles"] = [];
  for (const [x, y] of area.tiles) {
    const key = x * 65536 + y;
    const known = grids.get(key);
    if (known) {
      tiles.push({ x, y, grid: known });
      continue;
    }
    const tile = ground.tile(x, y);
    if (!tile) continue;
    const grid = tileGrid(tile, x, y);
    grids.set(key, grid);
    tiles.push({ x, y, grid });
  }
  const { lat0, lat1, lon0, lon1 } = area.box;
  const n = (lat: number, lon: number) => ground.ellipsoidal(lat, lon, 0);
  const geoid = {
    ...area.box,
    n00: n(lat0, lon0),
    n01: n(lat0, lon1),
    n10: n(lat1, lon0),
    n11: n(lat1, lon1),
  };
  mainMs += performance.now() - gridStart;
  return { input: { tiles, geoid, raised }, tiles: area.tiles, waitedTiles: missing.length, waitMs, mainMs };
}

/**
 * Puts the worker's moved vertices into the geometry (the main thread's copy) and grows the bounds
 * the loader set from the accessors by the largest drop, so the skirt is not culled.
 */
export function applyFeet(geometry: BufferGeometry, output: FeetOutput): void {
  if (output.moved.length === 0) return;
  const pos = geometry.getAttribute("position");
  const { moved, to } = output;
  for (let k = 0; k < moved.length; k++) pos.setXYZ(moved[k], to[k * 3], to[k * 3 + 1], to[k * 3 + 2]);
  pos.needsUpdate = true;
  let deepest = 0;
  if (output.feet) for (const drop of output.feet) deepest = Math.max(deepest, drop);
  if (geometry.boundingSphere) geometry.boundingSphere.radius += deepest;
  const box = geometry.boundingBox;
  if (box) {
    box.min.addScalar(-deepest);
    box.max.addScalar(deepest);
  }
}
