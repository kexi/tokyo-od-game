import { Vector4, type Node } from "../gpu";
import {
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
import type { Assumption } from "../expressway/assumptions";

/**
 * The 駅前広場's light at night: the plaza's high lights over the rotary, the lit canopies of the bus
 * and taxi stops, the station's entrances and ground floor and the shops facing it. Real station
 * plazas are among the brightest places of a night street; with the street lamps alone 千葉駅東口
 * stayed as dark as any street (owner's review, 2026-12-20, knowledge/street-lighting-and-wet-roads.md).
 *
 * Rule, not lights: round each railway station's point (destinations.json, OSM railway=station /
 * public_transport=station, already loaded for the kerbside's 駅前) the ground and the walls are
 * lit to at least the plaza's level, falling off with distance; it tops the street lamps' light up
 * (max), it does not add to it, as the plaza's lighting standard is a level for the whole place and
 * the lamps along its roads are part of it. Lit by the street lamps' shared uniform (nightSpill.ts
 * lampLight), so it is 0 by day, comes on with the lamps' photocells and goes out with
 * `streetLights.enabled = false`.
 * How: the plazas of the nearest MAX_PLAZAS stations sit in one shared uniform array, written once a
 * frame (StationPlazas.update); a fragment reads at most four distances. No light list, no pass.
 * Why not OSM's plaza polygons (amenity=bus_station, highway=pedestrian areas, the taxi ranks): the
 * game loads none, and the extract is not cached here; the station's point is what is loaded.
 * Leaf module: nightSpill.ts, streetLights.ts and the tests read it without the street lights.
 */

export type StationTier = "terminal" | "major" | "general";

/**
 * Operators (destinations.json's note) that run on the surface, whose stations have a 駅前広場 with
 * buses and taxis. The others (東京メトロ, 都営, りんかい線, ゆりかもめ, the monorails, つくばエクスプレス
 * in the wards) are underground or elevated stops with entrances on the pavement and no plaza.
 */
export const SURFACE_OPERATORS: Assumption<ReadonlyArray<string>> = {
  value: [
    "JR東日本",
    "JR東海",
    "京成",
    "京急",
    "京王",
    "小田急",
    "東急",
    "東武",
    "西武",
    "北総鉄道",
    "Tojoouter",
  ],
  verified: false,
  reason:
    "仮定。地上を走る JR と大手私鉄の駅には駅前広場（バス・タクシーの乗り場）がある、地下鉄・新交通・モノレールの駅は歩道の出入口だけ、という見立て。都営は地下鉄と都電・舎人ライナーをまとめた名前なので地上に数えない。Tojoouter は OSM の東武東上線の operator の書き損じ（池袋駅）",
};

/**
 * A station's plaza class, from its operators (the note, `・`-separated): `terminal` where three
 * or more operators meet (東京・新宿・渋谷・池袋・品川: platforms spread far, plazas on several
 * sides) and `major` where a JR line meets one other operator, both JIS Z 9110 の「駅前広場、
 * 空港広場（交通量大）」; `general` (「駅前広場（一般）」) for any other station with a surface operator, or with none known;
 * none (null) for subway, new-transit and monorail stops.
 */
export function stationTier(note: string | null): StationTier | null {
  const operators = (note ?? "")
    .split("・")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
  const isUnknown = operators.length === 0;
  if (isUnknown) return "general";
  const surface = SURFACE_OPERATORS.value;
  const hasJr = operators.some((o) => o.startsWith("JR"));
  const isTerminal = operators.length >= 3;
  if (isTerminal) return "terminal";
  const isHub = hasJr && operators.length >= 2;
  if (isHub) return "major";
  const hasSurface = operators.some((o) => surface.includes(o));
  return hasSurface ? "general" : null;
}

/**
 * Each class's plaza: `radius` m from the station's point where its light ends, `lux` the
 * illuminance it tops the ground and the station's ground floor up to.
 *
 * Levels: JIS Z 9110-1979 付表9「交通関係広場」(as quoted in 環境省「地域照明環境計画策定マニュアル」表Ⅰ-2-1):
 * 駅前広場・空港広場（交通量大）10〜75 lx, 駅前広場（一般）2〜30 lx. The 1979 table is superseded (JIS Z
 * 9110:2010 no longer lists 屋外 plazas this way) and the pairing of rows and values is read from the
 * manual's text order; the picks within the ranges are ours. They are kept low in the ranges by the
 * night's bloom threshold (a white wall at 20 lx sits at 0.51 of the 0.55, tests/nightSpill.test.ts).
 * Radius: the point (OSM) lies in the middle of the platforms, not at the plaza. 千葉駅's east plaza
 * reaches 60–230 m east of it; 東京駅's 丸の内 plaza ends on 行幸通り 210 m west of its point (both
 * from the view tables' coordinates). A plaza is full out to half the radius (PLAZA_CORE) and fades
 * out to it; a local station's is a small square by its exit.
 */
export const STATION_PLAZA: Assumption<Record<StationTier, { radius: number; lux: number }>> = {
  value: {
    terminal: { radius: 350, lux: 20 },
    major: { radius: 250, lux: 20 },
    general: { radius: 90, lux: 10 },
  },
  verified: false,
  reason:
    "仮定（値の範囲は出典つき）。JIS Z 9110-1979 付表9 の交通関係広場（環境省の地域照明環境計画策定マニュアル 表Ⅰ-2-1 の引用、行と値の対応は文の並びから読んだ。2010 年版で置き換わった版）: 交通量大 10〜75 lx、一般 2〜30 lx。範囲の中の 20・10 lx は選んだ値で、白い壁の足元がブルームの閾値の下に残る上限から低めにした。半径は駅の点（ホームの中ほど）から広場の端まで: 千葉駅東口は 60〜230 m（JR とモノレールの 2 社 → major 250 m）、東京駅丸の内は行幸通りの西の端が 210 m（3 社以上の大きな駅は広場が離れ、両側にあるので terminal 350 m）。どちらも視点表の座標から測った値で、他の駅は確かめていない",
};

/** Share of the radius out to which a plaza is fully lit; it fades out (smoothstep) beyond. */
export const PLAZA_CORE = 0.5;

/**
 * Metres over which the station's light on a wall falls by e: the canopies, the entrances and the
 * shops' windows light the ground floor (4–6 m) and little above. **Assumed**: exp(−h / 6): 0.51 at
 * 4 m, 0.19 at 10 m (the street lamps' 12 m, the shops' 4 m in nightSpill.ts).
 */
export const STATION_WALL_FALLOFF_M = 6;

/**
 * The plaza's level (lx) from which the walls' ground storey is lit through the evening: the
 * station's concourse and entrances and the shops facing the plaza stay open late. **Assumed**: a
 * quarter of a hub's level, i.e. within about 290 m of a terminal's point, 210 m of a hub's and
 * 70 m of a local station's.
 */
export const PLAZA_FLOOR_LIT_LUX = 5;

/** Whether a wall's ground storey is lit by the plaza (PLAZA_FLOOR_LIT_LUX) where its level is `level` lx. */
export function isPlazaFloorLit(level: number): boolean {
  return level >= PLAZA_FLOOR_LIT_LUX;
}

/** Share (0–1) of a plaza's level at `d` m from its station's point. */
export function plazaShare(d: number, radius: number): number {
  const inner = radius * PLAZA_CORE;
  const t = Math.min(1, Math.max(0, (d - inner) / (radius - inner)));
  return 1 - t * t * (3 - 2 * t);
}

/** The plaza's level (lx) at `d` m from a station of this class. */
export function plazaLux(d: number, tier: StationTier): number {
  const { radius, lux } = STATION_PLAZA.value[tier];
  return lux * plazaShare(d, radius);
}

/** The station's light (lx) on a wall `h` m above its base where the plaza's level is `level` lx. */
export function stationWallLux(h: number, level: number): number {
  return level * Math.exp(-Math.max(h, 0) / STATION_WALL_FALLOFF_M);
}

// ---------- the shader's plazas ----------

/** The nearest plazas a fragment reads: a station's light seldom reaches another's (radius ≤ 250 m). */
export const MAX_PLAZAS = 4;
const slots = Array.from({ length: MAX_PLAZAS }, () => new Vector4(1e7, 1e7, 1, 0));
/** x, z (world), radius (m), level (lx; 0 for an empty slot). Shared, uploaded once per render. */
const plazaSlots = uniformArray<"vec4">(slots, "vec4").setGroup(renderGroup);

let plazaNode: Node<"float"> | null = null;
/** The plazas' level (lx) at this fragment: the brightest of the nearest plazas (plazaLux). */
export function plazaLuxNode(): Node<"float"> {
  if (plazaNode) return plazaNode;
  let level: Node<"float"> = float(0);
  for (let i = 0; i < MAX_PLAZAS; i++) {
    const slot = plazaSlots.element(int(i));
    const d = length(positionWorld.xz.sub(vec2(slot.x, slot.y)));
    const share = smoothstep(slot.z.mul(PLAZA_CORE), slot.z, d).oneMinus();
    level = max(level, share.mul(slot.w));
  }
  plazaNode = level;
  return level;
}

/** stationWallLux as a node: `h` m above the wall's base, `level` the plazas' level there. */
export function stationWallLuxNode(h: Node<"float">, level: Node<"float">): Node<"float"> {
  return level.mul(exp(h.max(0).div(-STATION_WALL_FALLOFF_M)));
}

export type StationPoint = { lat: number; lon: number; tier: StationTier };

/**
 * The stations with a plaza and the shader's slots: the nearest MAX_PLAZAS plazas to the camera
 * (by distance to their edge), in the current frame. The stations' local places are worked out
 * again whenever the frame changes (re-anchoring), so the pools never lag the world.
 */
export class StationPlazas {
  private stations: StationPoint[] = [];
  private xs = new Float64Array(0);
  private zs = new Float64Array(0);
  private frameKey: unknown = null;
  private readonly order: number[] = [];

  /** Keeps the stations that have a plaza (stationTier). */
  setStations(points: ReadonlyArray<StationPoint>): void {
    this.stations = [...points];
    this.xs = new Float64Array(points.length);
    this.zs = new Float64Array(points.length);
    this.frameKey = null;
  }

  get count(): number {
    return this.stations.length;
  }

  /**
   * Writes this frame's plazas round (x, z). `frameKey` names the frame `toLocal` places in: a new
   * one recomputes every station's place.
   */
  update(
    frameKey: unknown,
    toLocal: (lat: number, lon: number) => { x: number; z: number },
    x: number,
    z: number,
  ): void {
    const n = this.stations.length;
    if (frameKey !== this.frameKey) {
      for (let i = 0; i < n; i++) {
        const p = toLocal(this.stations[i].lat, this.stations[i].lon);
        this.xs[i] = p.x;
        this.zs[i] = p.z;
      }
      this.frameKey = frameKey;
    }
    const picked = nearestPlazas(this.xs, this.zs, this.stations, x, z, this.order);
    for (let k = 0; k < MAX_PLAZAS; k++) {
      const i = picked[k];
      if (i === undefined) {
        slots[k].set(1e7, 1e7, 1, 0);
        continue;
      }
      const { radius, lux } = STATION_PLAZA.value[this.stations[i].tier];
      slots[k].set(this.xs[i], this.zs[i], radius, lux);
    }
  }
}

/** The indices of the MAX_PLAZAS plazas whose edges are nearest (x, z), nearest first. */
export function nearestPlazas(
  xs: ArrayLike<number>,
  zs: ArrayLike<number>,
  stations: ReadonlyArray<{ tier: StationTier }>,
  x: number,
  z: number,
  out: number[] = [],
): number[] {
  out.length = 0;
  const gap = (i: number) => Math.hypot(xs[i] - x, zs[i] - z) - STATION_PLAZA.value[stations[i].tier].radius;
  for (let i = 0; i < stations.length; i++) {
    const g = gap(i);
    let at = out.length;
    while (at > 0 && gap(out[at - 1]) > g) at--;
    if (at >= MAX_PLAZAS) continue;
    out.splice(at, 0, i);
    if (out.length > MAX_PLAZAS) out.length = MAX_PLAZAS;
  }
  return out;
}
