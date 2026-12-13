/**
 * PLATEAU's 無壁舎 (bldg:class 普通無壁舎 / 堅ろう無壁舎: a roof with no walls, such as a ペデストリアン
 * デッキ, a station's platform roof or a canopy) drawn as what they are: a slab up in the air with the
 * space under it open, not a solid block down to the ground.
 *
 * Why: LOD1 extrudes every building from the ground to its measured height, so a deck that spans a
 * street became a wall across it. 秋葉原駅前 (35.69954, 139.77263): a 普通無壁舎 21 × 93 m and 8.7 m
 * high (the deck from 秋葉原ダイビル to UDX) stood across the 25 m street between them, and the
 * 総武線 platform roofs (232 × 26 m, 20 m high) stood on the ground as long walls.
 *
 * How: every vertex of such a building below its top less OPEN_SLAB.value is raised to that height,
 * along the ellipsoid's up. The LOD1 walls are single quads from the ground to the roof, so this keeps
 * a closed box (walls, roof and floor), only shorter. A low one (a carport, a small canopy) whose slab
 * would leave less than CLEARANCE_HEIGHT (構造令 第12条, 4.5 m) under it is left as it is: no car
 * drives under it anyway, and a slab at knee height would only be a bar to hit.
 *
 * Run on the tile's geometry before the façade preparation (buildingFacadePlugin.ts), so the walls,
 * the ECEF copy the landmark cut reads, and the colliders built from the triangles all see the slab.
 */

import { type BufferGeometry, type Matrix4, Vector3 } from "../gpu";
import type { Assumption } from "../expressway/assumptions";
import { CLEARANCE_HEIGHT } from "../law/roadStandards";

/** How thick the slab of a 無壁舎 is drawn (m): the deck or roof and its edge. */
export const OPEN_SLAB: Assumption<number> = {
  value: 1,
  verified: false,
  reason:
    "未確認。LOD1 は屋根の高さしか持たず、床版・屋根の厚さはデータに無い。歩道橋・デッキの桁と高欄、駅の上屋の屋根が遠目に板に見える厚さとして決めた",
};

/** PLATEAU's bldg:class for a building with no walls (codelist: 3003 普通無壁舎, 3004 堅ろう無壁舎). */
export function isOpenClass(value: unknown): boolean {
  return typeof value === "string" && value.includes("無壁舎");
}

/** 1 for each feature id whose bldg:class is a 無壁舎; null when the tile has none (nothing to do). */
export function openFeatures(classes: ArrayLike<unknown> | null): Uint8Array | null {
  if (!classes) return null;
  const open = new Uint8Array(classes.length);
  let count = 0;
  for (let i = 0; i < classes.length; i++) {
    if (!isOpenClass(classes[i])) continue;
    open[i] = 1;
    count++;
  }
  return count > 0 ? open : null;
}

// WGS84, for the ellipsoid's up at the mesh.
const A2 = 6378137 ** 2;
const B2 = 6356752.314245 ** 2;

/**
 * Raise the floors of the 無壁舎 in `geometry` (positions in the mesh's frame, `matrixWorld` taking
 * them to ECEF). `open[id]` is 1 for a 無壁舎 feature. Returns how many buildings were raised.
 * Why one up for the whole mesh: a tile spans a few km at most, and over a 20 m height the
 * ellipsoid's up turns by less than a centimetre across it.
 */
export function liftOpenStructures(geometry: BufferGeometry, matrixWorld: Matrix4, open: Uint8Array): number {
  const ids = geometry.getAttribute("_batchid") ?? geometry.getAttribute("_feature_id_0");
  const pos = geometry.getAttribute("position");
  if (!ids || !pos || pos.count === 0) return 0;
  const n = pos.count;
  const v = new Vector3();
  const world = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld);
    world[i * 3] = v.x;
    world[i * 3 + 1] = v.y;
    world[i * 3 + 2] = v.z;
  }
  const up = new Vector3(world[0] / A2, world[1] / A2, world[2] / B2).normalize();
  const height = new Float64Array(n);
  const low = new Map<number, number>();
  const high = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const id = ids.getX(i);
    if (open[id] !== 1) continue;
    const h = world[i * 3] * up.x + world[i * 3 + 1] * up.y + world[i * 3 + 2] * up.z;
    height[i] = h;
    low.set(id, Math.min(low.get(id) ?? Infinity, h));
    high.set(id, Math.max(high.get(id) ?? -Infinity, h));
  }
  const floors = new Map<number, number>();
  for (const [id, top] of high) {
    const floor = top - OPEN_SLAB.value;
    const isClear = floor - low.get(id)! >= CLEARANCE_HEIGHT.value;
    if (isClear) floors.set(id, floor);
  }
  if (floors.size === 0) return 0;
  const back = matrixWorld.clone().invert();
  for (let i = 0; i < n; i++) {
    const floor = floors.get(ids.getX(i));
    const isBelow = floor !== undefined && height[i] < floor;
    if (!isBelow) continue;
    const rise = floor - height[i];
    v.set(world[i * 3] + up.x * rise, world[i * 3 + 1] + up.y * rise, world[i * 3 + 2] + up.z * rise);
    v.applyMatrix4(back);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  return floors.size;
}
