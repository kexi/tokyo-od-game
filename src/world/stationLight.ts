import { Vector4, type Node } from "../gpu";
import {
  abs,
  exp,
  float,
  int,
  length,
  max,
  positionWorld,
  renderGroup,
  smoothstep,
  uniformArray,
  vec2,
} from "../gpu/shader";
import { warn } from "../log";
import {
  boxDistance,
  fitBox,
  pickPlazaBoxes,
  plazaEdgeShare,
  PLAZA_EDGE_M,
  PlazaFileSchema,
  type PlazaBox,
  type PlazaRow,
} from "./stationPlazaAreas";

export { SURFACE_OPERATORS, STATION_PLAZA, stationTier, type StationTier } from "./stationPlazaAreas";
import { STATION_PLAZA } from "./stationPlazaAreas";

/**
 * The 駅前広場's light at night: the plaza's high lights over the rotary, the lit canopies of the bus
 * and taxi stops, the station's entrances and ground floor and the shops facing it. Real station
 * plazas are among the brightest places of a night street; with the street lamps alone 千葉駅東口
 * stayed as dark as any street (owner's review, 2026-12-20, knowledge/street-lighting-and-wet-roads.md).
 *
 * Rule, not lights: round each plaza's area (public/data/station-plazas.json, OSM's bus stations, taxi
 * ranks, squares, pedestrian areas and station outlines near a station, or its bus bays' outline:
 * stationPlazaAreas.ts) the ground and the walls are lit to at least the plaza's level, full out to
 * PLAZA_EDGE_M.full past the area's edge and gone at .end; it tops the street lamps' light up (max),
 * it does not add to it, as the plaza's lighting standard is a level for the whole place and the
 * lamps along its roads are part of it. Lit by the street lamps' shared uniform (nightSpill.ts
 * lampLight), so it is 0 by day, comes on with the lamps' photocells and goes out with
 * `streetLights.enabled = false`.
 * How: each area is lit over its box (fitBox, worked out in the current frame); the MAX_PLAZAS boxes
 * nearest the camera sit in two shared uniform arrays, picked again when the camera has moved
 * PICK_STEP_M or the frame changed; a fragment reads MAX_PLAZAS box distances. No light list, no pass.
 * Why boxes in uniforms and not a mask texture of the rings round the camera: the materials that read
 * the level (terrain, roads, façades near and far) share the render group's uniforms already, and no
 * world-placed data texture is bound to all of them; a box is two vec4 and a few ops. An L-shaped
 * plaza is lit over its box's empty corner too.
 * Why not the first version's circle round the station's point: it lit transfer stations without a
 * plaza (八丁堀, 水道橋) and the plain streets round a hub (stationPlazaAreas.ts).
 * Leaf module: nightSpill.ts, streetLights.ts and the tests read it without the street lights.
 */

/**
 * Metres over which the station's light on a wall falls by e: the canopies, the entrances and the
 * shops' windows light the ground floor (4–6 m) and little above. **Assumed**: exp(−h / 6): 0.51 at
 * 4 m, 0.19 at 10 m (the street lamps' 12 m, the shops' 4 m in nightSpill.ts).
 */
export const STATION_WALL_FALLOFF_M = 6;

/**
 * The plaza's level (lx) from which the walls' ground storey is lit through the evening: the
 * station's concourse and entrances and the shops facing the plaza stay open late. **Assumed**: a
 * quarter of a hub's level, i.e. out to about 21 m past a hub's plaza area and 17 m past a local
 * station's (PLAZA_EDGE_M).
 */
export const PLAZA_FLOOR_LIT_LUX = 5;

/** Whether a wall's ground storey is lit by the plaza (PLAZA_FLOOR_LIT_LUX) where its level is `level` lx. */
export function isPlazaFloorLit(level: number): boolean {
  return level >= PLAZA_FLOOR_LIT_LUX;
}

/** The station's light (lx) on a wall `h` m above its base where the plaza's level is `level` lx. */
export function stationWallLux(h: number, level: number): number {
  return level * Math.exp(-Math.max(h, 0) / STATION_WALL_FALLOFF_M);
}

// ---------- the shader's plazas ----------

/**
 * The nearest plaza boxes a fragment reads. 新宿駅's 31 areas are 15 boxes once its pieces are
 * merged (stationPlazaAreas.ts mergeCloseAreas), 東京駅's 11 are 7; the camera sees the near ones,
 * and a box leaving the slots has faded out (pickPlazaBoxes).
 */
export const MAX_PLAZAS = 12;
/** m the camera moves before the boxes are picked again (they fade over PLAZA_PICK_FADE_M = 60 m). */
const PICK_STEP_M = 8;
const EMPTY_A = [1e7, 1e7, 1, 0] as const;
const EMPTY_B = [0, 0, 0, 0] as const;
const slotsA = Array.from({ length: MAX_PLAZAS }, () => new Vector4(...EMPTY_A));
const slotsB = Array.from({ length: MAX_PLAZAS }, () => new Vector4(...EMPTY_B));
/** cx, cz (world), cos, sin of the box's x axis. Shared, uploaded once per render. */
const plazaAxes = uniformArray<"vec4">(slotsA, "vec4").setGroup(renderGroup);
/** hx, hz (m), level (lx, the pick's fade applied; 0 for an empty slot), unused. */
const plazaSizes = uniformArray<"vec4">(slotsB, "vec4").setGroup(renderGroup);

let plazaNode: Node<"float"> | null = null;
/** The plazas' level (lx) at this fragment: the brightest of the nearest boxes (plazaBoxLux). */
export function plazaLuxNode(): Node<"float"> {
  if (plazaNode) return plazaNode;
  const { full, end } = PLAZA_EDGE_M.value;
  let level: Node<"float"> = float(0);
  for (let i = 0; i < MAX_PLAZAS; i++) {
    const a = plazaAxes.element(int(i));
    const b = plazaSizes.element(int(i));
    const dx = positionWorld.x.sub(a.x);
    const dz = positionWorld.z.sub(a.y);
    const u = abs(dx.mul(a.z).add(dz.mul(a.w)))
      .sub(b.x)
      .max(0);
    const v = abs(dz.mul(a.z).sub(dx.mul(a.w)))
      .sub(b.y)
      .max(0);
    const share = smoothstep(full, end, length(vec2(u, v))).oneMinus();
    level = max(level, share.mul(b.z));
  }
  plazaNode = level;
  return level;
}

/** stationWallLux as a node: `h` m above the wall's base, `level` the plazas' level there. */
export function stationWallLuxNode(h: Node<"float">, level: Node<"float">): Node<"float"> {
  return level.mul(exp(h.max(0).div(-STATION_WALL_FALLOFF_M)));
}

/** public/data/station-plazas.json's rows, or [] when it is missing or malformed (no plaza is lit). */
export async function loadStationPlazas(): Promise<PlazaRow[]> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/station-plazas.json`);
    if (!res.ok) return [];
    return PlazaFileSchema.parse(await res.json()).items;
  } catch (error) {
    warn("data_load_failed", { file: "station-plazas.json", error: String(error) });
    return [];
  }
}

/**
 * The plazas' areas and the shader's slots: the MAX_PLAZAS boxes nearest the camera (by distance to
 * their edge), in the current frame. The boxes are fitted again whenever the frame changes
 * (re-anchoring), so the slots never lag the world.
 */
export class StationPlazas {
  private rows: PlazaRow[] = [];
  private boxes: PlazaBox[] = [];
  private frameKey: unknown = null;
  private pickedAt: { x: number; z: number } | null = null;

  /** Keeps the plazas' areas (station-plazas.json). */
  setAreas(rows: ReadonlyArray<PlazaRow>): void {
    this.rows = [...rows];
    this.boxes = [];
    this.frameKey = null;
  }

  get count(): number {
    return this.rows.length;
  }

  /**
   * Writes this frame's plazas round (x, z). `frameKey` names the frame `toLocal` places in: a new
   * one fits every area's box again.
   */
  update(
    frameKey: unknown,
    toLocal: (lat: number, lon: number) => { x: number; z: number },
    x: number,
    z: number,
  ): void {
    const isNewFrame = frameKey !== this.frameKey;
    if (isNewFrame) {
      this.boxes = this.rows.map((row) => {
        const ring: number[] = [];
        for (let i = 0; i + 1 < row.ring.length; i += 2) {
          const p = toLocal(row.ring[i + 1], row.ring[i]);
          ring.push(p.x, p.z);
        }
        return fitBox(ring);
      });
      this.frameKey = frameKey;
    }
    const last = this.pickedAt;
    const isNear = !isNewFrame && last !== null && Math.hypot(x - last.x, z - last.z) < PICK_STEP_M;
    if (isNear) return;
    this.pickedAt = { x, z };
    const picked = pickPlazaBoxes(this.boxes, x, z, MAX_PLAZAS);
    for (let k = 0; k < MAX_PLAZAS; k++) {
      const p = picked[k];
      if (!p) {
        slotsA[k].set(...EMPTY_A);
        slotsB[k].set(...EMPTY_B);
        continue;
      }
      const b = this.boxes[p.index];
      const lux = STATION_PLAZA.value[this.rows[p.index].tier].lux;
      slotsA[k].set(b.cx, b.cz, b.cos, b.sin);
      slotsB[k].set(b.hx, b.hz, lux * p.weight, 0);
    }
  }

  /** The level (lx) the slots give at (x, z): what plazaLuxNode reads there, for the tests. */
  levelAt(x: number, z: number): number {
    let best = 0;
    for (let k = 0; k < MAX_PLAZAS; k++) {
      const box: PlazaBox = {
        cx: slotsA[k].x,
        cz: slotsA[k].y,
        cos: slotsA[k].z,
        sin: slotsA[k].w,
        hx: slotsB[k].x,
        hz: slotsB[k].y,
      };
      best = Math.max(best, plazaBoxLux(box, slotsB[k].z, x, z));
    }
    return best;
  }
}

/** A plaza box's level (lx) at (x, z), `lux` its level inside: plazaLuxNode on the CPU. */
export function plazaBoxLux(box: PlazaBox, lux: number, x: number, z: number): number {
  return lux * plazaEdgeShare(boxDistance(box, x, z));
}
