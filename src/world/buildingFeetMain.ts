/**
 * The main thread's part of the feet rule (buildingFeet.ts) that the façade worker cannot do:
 * - hold a building a street runs under (the GSI ground centrelines and the elevated railways, the
 *   same lookup as openStructures' 無壁舎): lowering it would put a new wall across the street;
 * - lower, later, the buildings whose ground was not known when their tile was prepared (a DEM tile
 *   beyond the near terrain's square, or slower than FEET_WAIT), once their DEM tiles have come.
 * Why a separate module: the worker imports buildingFeet.ts, and openStructures pulls in the GSI
 * vector tiles (a decoder the worker has no use for).
 */

import type { BufferAttribute, BufferGeometry, InterleavedBufferAttribute, Matrix4 } from "../gpu";
import { Vector3 } from "../gpu";
import type { Assumption } from "../expressway/assumptions";
import { TERRAIN_SEGMENTS } from "../config";
import { WGS84_A, WGS84_E2 } from "../geo/ellipsoid";
import {
  type FeetGrid,
  type FeetGround,
  type FeetOutput,
  type FootReads,
  footReads,
  lowerFeet,
  planFeet,
} from "./buildingFeet";
import { openOverStreets, type WaysOf } from "./openStructures";
import { BASE_BAND } from "./signWalls";
import { vertexOfTile } from "./tileDem";

/**
 * A building lowered by this much or more is checked for a street or an elevated railway under it
 * (m): under that no car passes beneath it on PLATEAU's base either, so lowering it closes nothing.
 */
export const FEET_STREET: Assumption<number> = {
  value: 1.5,
  verified: false,
  reason:
    "未確認。乗用車の高さ（1.5 m 前後）より低い隙間の下は PLATEAU の基礎のままでも車が通れず、下ろしても道は新しくふさがらないとして置いた",
};

const A2 = WGS84_A ** 2;
const B2 = (WGS84_A * Math.sqrt(1 - WGS84_E2)) ** 2;

/**
 * The mesh's vertices in ECEF (doubles) and their feature ids (−1 without). With `only` (1 by
 * feature id), only those features' vertices are transformed (the rest stay 0): a retry is about a
 * few buildings of a mesh of tens of thousands of vertices.
 */
export function meshWorld(
  geometry: BufferGeometry,
  matrix: Matrix4,
  only: Uint8Array | null = null,
): { world: Float64Array; ids: Int32Array } {
  const pos = geometry.getAttribute("position");
  const idAttr = geometry.getAttribute("_batchid") ?? geometry.getAttribute("_feature_id_0");
  const n = pos.count;
  const world = new Float64Array(n * 3);
  const ids = new Int32Array(n).fill(-1);
  const e = matrix.elements;
  for (let i = 0; i < n; i++) {
    if (idAttr) ids[i] = Math.round(idAttr.getX(i));
    const isOut = only !== null && only[ids[i]] !== 1;
    if (isOut) continue;
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    world[i * 3] = e[0] * x + e[4] * y + e[8] * z + e[12];
    world[i * 3 + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
    world[i * 3 + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  }
  return { world, ids };
}

/**
 * The façade's storeys per metre of each building in `drops` (facadeData.ts y = height over the base
 * × scale): its highest vertex's y over its height above the base, both read before it was lowered.
 * `world` the vertices before, `facadeY(i)` the façade's y of a vertex not moved.
 */
function facadeScales(
  world: Float64Array,
  ids: Int32Array,
  drops: ReadonlyMap<number, number>,
  facadeY: (i: number) => number,
): Map<number, number> {
  const up = new Map<number, [number, number, number]>();
  const low = new Map<number, number>();
  const top = new Map<number, { h: number; i: number }>();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (!drops.has(id)) continue;
    const [x, y, z] = [world[i * 3], world[i * 3 + 1], world[i * 3 + 2]];
    let u = up.get(id);
    if (!u) {
      const len = Math.hypot(x / A2, y / A2, z / B2);
      u = [x / A2 / len, y / A2 / len, z / B2 / len];
      up.set(id, u);
    }
    const h = x * u[0] + y * u[1] + z * u[2];
    low.set(id, Math.min(low.get(id) ?? Infinity, h));
    const best = top.get(id);
    if (!best || h > best.h) top.set(id, { h, i });
  }
  const scales = new Map<number, number>();
  for (const [id, t] of top) {
    const tall = t.h - low.get(id)!;
    if (tall > BASE_BAND) scales.set(id, facadeY(t.i) / tall);
  }
  return scales;
}

/**
 * Holds the buildings of a worker's answer lowered by FEET_STREET or more that a street or an
 * elevated railway runs under (openOverStreets on their hulls), before `output` is applied: their
 * vertices come out of `moved`, their drop goes to 0, `held` to 1, and the façade y the worker sank
 * for them (`facade`, 2 a vertex) goes back up. `geometry` is still PLATEAU's here. Returns how many
 * it held, or null when there was nothing to check (no building lowered FEET_STREET or more).
 */
export async function holdOverStreets(
  geometry: BufferGeometry,
  matrixWorld: Matrix4,
  output: FeetOutput,
  facade: Float32Array | null,
  ways?: WaysOf,
): Promise<{ held: number } | null> {
  const feet = output.feet;
  if (!feet) return null;
  const { reads } = output;
  const candidates = new Uint8Array(feet.length);
  let count = 0;
  for (let k = 0; k < reads.id.length; k++) {
    const isDeep = reads.drop[k] > 0 && reads.gap[k] >= FEET_STREET.value;
    if (!isDeep) continue;
    candidates[reads.id[k]] = 1;
    count++;
  }
  if (count === 0) return null;
  const over = await openOverStreets(geometry, matrixWorld, candidates, ways);
  if (!over) return { held: 0 };
  const drops = new Map<number, number>();
  for (let k = 0; k < reads.id.length; k++) {
    const id = reads.id[k];
    if (over[id] !== 1) continue;
    drops.set(id, feet[id]);
    reads.drop[k] = 0;
    reads.held[k] = 1;
    feet[id] = 0;
  }
  const released = new Uint8Array(feet.length);
  for (const id of drops.keys()) released[id] = 1;
  const { world, ids } = meshWorld(geometry, matrixWorld, released);
  const keep: number[] = [];
  const back: number[] = [];
  for (let k = 0; k < output.moved.length; k++) {
    const isReleased = drops.has(ids[output.moved[k]]);
    (isReleased ? back : keep).push(k);
  }
  if (facade) {
    const scales = facadeScales(world, ids, drops, (i) => facade[i * 2 + 1]);
    for (const k of back) {
      const i = output.moved[k];
      facade[i * 2 + 1] += (drops.get(ids[i]) ?? 0) * (scales.get(ids[i]) ?? 0);
    }
  }
  output.moved = Uint32Array.from(keep, (k) => output.moved[k]);
  output.to = Float32Array.from(
    { length: keep.length * 3 },
    (_, j) => output.to[keep[Math.floor(j / 3)] * 3 + (j % 3)],
  );
  output.lowered -= drops.size;
  output.held += drops.size;
  return { held: drops.size };
}

/** A FeetGrid over the ground's loaded tiles (the main thread's retry), keeping the tile read last. */
export function groundGrid(ground: FeetGround): FeetGrid {
  const S = TERRAIN_SEGMENTS;
  let lastX = Number.NaN;
  let lastY = Number.NaN;
  let last: Float32Array | null = null;
  return {
    vertex(i, j) {
      const tx = Math.floor(i / S);
      const ty = Math.floor(j / S);
      const isOther = tx !== lastX || ty !== lastY;
      if (isOther) {
        lastX = tx;
        lastY = ty;
        last = ground.tile(tx, ty);
      }
      return last ? vertexOfTile(last, tx, ty, i, j) : null;
    },
    undulation: (lat, lon) => ground.ellipsoidal(lat, lon, 0),
  };
}

/**
 * The rule again on the buildings `unknown` (1 by feature id) of a mesh already shown, now that
 * (some of) their DEM tiles are in: reads, holds those a street runs under, moves their base vertices
 * (`matrix` the mesh's frame to ECEF, constant for its tile), sinks their façade y by the same storeys
 * the worker would have, and grows the bounds. Returns the reads (those still not known keep NaN) and
 * the drops by feature id applied (null: none).
 */
export async function retryFeet(
  geometry: BufferGeometry,
  matrix: Matrix4,
  raised: Uint8Array | null,
  unknown: Uint8Array,
  ground: FeetGround,
  ways?: WaysOf,
): Promise<{ reads: FootReads; feet: Float32Array | null; ms: number } | null> {
  let started = performance.now();
  let ms = 0;
  const { world, ids } = meshWorld(geometry, matrix, unknown);
  const before = world.slice();
  const index = geometry.getIndex()?.array ?? null;
  const plan = planFeet(world, ids, index, raised, unknown);
  if (!plan) return null;
  const reads = footReads(plan, groundGrid(ground));
  const lowered = lowerFeet(world, plan, reads);
  if (!lowered) return { reads, feet: null, ms: performance.now() - started };
  const output: FeetOutput = {
    feet: lowered.feet,
    moved: lowered.moved,
    to: new Float32Array(0),
    reads,
    checked: reads.id.length,
    lowered: 0,
    unknown: 0,
    held: 0,
    ms: 0,
  };
  // Held ones keep PLATEAU's vertices: `world` is only written for the moved that stay.
  ms += performance.now() - started;
  await holdOverStreets(geometry, matrix, output, null, ways);
  started = performance.now();
  if (output.moved.length === 0) return { reads, feet: null, ms };
  const pos = geometry.getAttribute("position");
  const facadeAttr = geometry.getAttribute("facade") as
    | BufferAttribute
    | InterleavedBufferAttribute
    | undefined;
  const drops = new Map<number, number>();
  for (const i of output.moved) drops.set(ids[i], lowered.feet[ids[i]]);
  const scales = facadeAttr
    ? facadeScales(before, ids, drops, (i) => facadeAttr.getY(i))
    : new Map<number, number>();
  const back = matrix.clone().invert();
  const v = new Vector3();
  let deepest = 0;
  for (const i of output.moved) {
    v.set(world[i * 3], world[i * 3 + 1], world[i * 3 + 2]).applyMatrix4(back);
    pos.setXYZ(i, v.x, v.y, v.z);
    const drop = drops.get(ids[i]) ?? 0;
    deepest = Math.max(deepest, drop);
    if (facadeAttr) facadeAttr.setY(i, facadeAttr.getY(i) - drop * (scales.get(ids[i]) ?? 0));
  }
  pos.needsUpdate = true;
  if (facadeAttr && "needsUpdate" in facadeAttr) (facadeAttr as BufferAttribute).needsUpdate = true;
  if (geometry.boundingSphere) geometry.boundingSphere.radius += deepest;
  const box = geometry.boundingBox;
  if (box) {
    box.min.addScalar(-deepest);
    box.max.addScalar(deepest);
  }
  return { reads, feet: output.feet, ms: ms + performance.now() - started };
}
