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
 * Each LOD1 wall is a single quad between the roof and the ground. Moving its lower vertices
 * up to the underside preserves a closed mesh. A low roof over a road gets the shallow fascia
 * only when it still leaves CLEARANCE_HEIGHT free underneath.
 *
 * A separate pedestrian canopy may stand away from the carriageway. Its original height
 * goes to the near detail batch for posts and beams. Never put a post on a road or a rail
 * right of way. Short carports and undrawn rail infrastructure keep their original shapes.
 *
 * Run on the tile's geometry before the façade preparation (buildingFacadePlugin.ts), so the walls,
 * the ECEF copy the landmark cut reads, and the colliders built from the triangles all see the slab.
 */

import type { VectorTile } from "@mapbox/vector-tile";
import { type BufferGeometry, type Matrix4, Vector3 } from "../gpu";
import type { Assumption } from "../expressway/assumptions";
import { ecefToGeodetic } from "../geo/ellipsoid";
import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../geo/tiles";
import { CLEARANCE_HEIGHT } from "../law/roadStandards";
import { gsiVectorTile } from "./gsiVectorTiles";
import { isSuspendedMonorailAt } from "./railViaductStyles";
import { OSM_EXPRESSWAY_KIND } from "./roadClass";
import type { RoadLine } from "./roads";
import { ROAD_TILE_ZOOM, roadLinesOfTile } from "./roadTiles";

/** How thick the slab of a 無壁舎 is drawn (m): the deck or roof and its edge. */
export const OPEN_SLAB: Assumption<number> = {
  value: 1,
  verified: false,
  reason:
    "未確認。LOD1 は屋根の高さしか持たず、床版・屋根の厚さはデータに無い。歩道橋・デッキの桁と高欄、駅の上屋の屋根が遠目に板に見える厚さとして決めた",
};

const supported = new WeakMap<BufferGeometry, Map<number, number>>();
export const canopyHeight = (geometry: BufferGeometry, id: number) => supported.get(geometry)?.get(id);
// A shallow fascia and steel beams. A walkway does not need the road deck's deep girder.
export const CANOPY_SLAB = 0.38;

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
export function liftOpenStructures(
  geometry: BufferGeometry,
  matrixWorld: Matrix4,
  open: Uint8Array,
  undersides?: Map<number, number>,
  canopies?: Uint8Array,
): number {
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
  const highest = new Map<number, [number, number, number]>();
  for (let i = 0; i < n; i++) {
    const id = ids.getX(i);
    const selected = open[id] === 1 || canopies?.[id] === 1;
    if (!selected) continue;
    const h = world[i * 3] * up.x + world[i * 3 + 1] * up.y + world[i * 3 + 2] * up.z;
    height[i] = h;
    low.set(id, Math.min(low.get(id) ?? Infinity, h));
    const isHighest = h > (high.get(id) ?? -Infinity);
    if (isHighest) highest.set(id, [world[i * 3], world[i * 3 + 1], world[i * 3 + 2]]);
    high.set(id, Math.max(high.get(id) ?? -Infinity, h));
  }
  const floors = new Map<number, number>();
  for (const [id, top] of high) {
    const span = top - low.get(id)!;
    const pedestrian = canopies?.[id] === 1 && !open[id];
    // The convex hull of a concave portico can include the end of a street. Give
    // those low roofs a shallow fascia too, while keeping full driving clearance.
    const shallow = pedestrian || span < OPEN_SLAB.value + CLEARANCE_HEIGHT.value;
    const depth = shallow ? CANOPY_SLAB : OPEN_SLAB.value;
    const eligible = pedestrian ? span >= 2.8 && span <= 22 : span >= depth + CLEARANCE_HEIGHT.value;
    if (!eligible) continue;
    if (pedestrian) {
      const map = supported.get(geometry) ?? new Map<number, number>();
      map.set(id, span);
      supported.set(geometry, map);
    }
    const floor = top - depth;
    floors.set(id, floor);
    if (!undersides) continue;
    // The slab's underside as a height over the ellipsoid (the local frame's): its highest point's
    // height less the slab thickness.
    const top3 = highest.get(id)!;
    undersides.set(id, ecefToGeodetic(top3[0], top3[1], top3[2]).h - depth);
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

/** [lon, lat]. */
export type LonLat = [number, number];
export type IslandCheck = (hull: LonLat[]) => Promise<boolean>;

/** A complete roof on one raised island. Corners alone miss a notch or a road in a hole. */
export function islandCovers(hull: LonLat[], rings: number[][]): boolean {
  const simple = hull.length >= 3 && rings.length === 1 && rings[0].length >= 6;
  if (!simple) return false;
  const ring = rings[0];
  const outline: LonLat[] = [];
  for (let i = 0; i < ring.length; i += 2) outline.push([ring[i], ring[i + 1]]);
  const inside = hull.every(([x, y]) => isInside(outline, x, y));
  return inside && !crossesLine(hull, [{ coords: [...ring, ring[0], ring[1]] }]);
}

/**
 * Each 無壁舎's outline seen from above: the convex hull (lon/lat) of its vertices. Why a hull, not
 * the footprint ring: LOD1 gives triangles, not rings, and a deck or a roof is a strip or a box.
 */
export function openHulls(
  geometry: BufferGeometry,
  matrixWorld: Matrix4,
  open: Uint8Array,
): Map<number, LonLat[]> {
  const ids = geometry.getAttribute("_batchid") ?? geometry.getAttribute("_feature_id_0");
  const pos = geometry.getAttribute("position");
  const points = new Map<number, LonLat[]>();
  if (!ids || !pos) return points;
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    const id = ids.getX(i);
    if (open[id] !== 1) continue;
    v.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld);
    const g = ecefToGeodetic(v.x, v.y, v.z);
    const list = points.get(id);
    const point: LonLat = [g.lon, g.lat];
    if (list) list.push(point);
    else points.set(id, [point]);
  }
  const hulls = new Map<number, LonLat[]>();
  for (const [id, list] of points) hulls.set(id, convexHull(list));
  return hulls;
}

/** Twice the signed area of o, a, b: > 0 when b is left of o → a. */
function cross(o: LonLat, a: LonLat, b: LonLat): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** Andrew's monotone chain, counter-clockwise, no repeated first point. */
function convexHull(points: LonLat[]): LonLat[] {
  const sorted = points.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: LonLat[]) => {
    const out: LonLat[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}

function isInside(hull: LonLat[], x: number, y: number): boolean {
  let isIn = false;
  for (let i = 0, j = hull.length - 1; i < hull.length; j = i++) {
    const [ax, ay] = hull[i];
    const [bx, by] = hull[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) isIn = !isIn;
  }
  return isIn;
}

function segmentsCross(a: LonLat, b: LonLat, c: LonLat, d: LonLat): boolean {
  const side = (p: LonLat, q: LonLat, r: LonLat) => Math.sign(cross(p, q, r));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** Metres per degree, for the shares below (the regions' latitude: the hulls are tens of metres). */
const M_PER_DEG_LAT = 110_950;
const M_PER_DEG_LON = 90_400;

/**
 * How much of `hull` the `lines` run along: the length of them inside it over its longest extent
 * (its diameter), both in metres, the lines sampled every metre or so.
 */
export function alongShare(hull: LonLat[], lines: readonly Polyline[]): number {
  if (hull.length < 3) return 0;
  let diameter = 0;
  for (const a of hull)
    for (const b of hull)
      diameter = Math.max(diameter, Math.hypot((a[0] - b[0]) * M_PER_DEG_LON, (a[1] - b[1]) * M_PER_DEG_LAT));
  if (diameter === 0) return 0;
  let inside = 0;
  for (const line of lines) {
    const c = line.coords;
    for (let k = 0; k + 3 < c.length; k += 2) {
      const length = Math.hypot((c[k + 2] - c[k]) * M_PER_DEG_LON, (c[k + 3] - c[k + 1]) * M_PER_DEG_LAT);
      const steps = Math.max(1, Math.ceil(length));
      for (let i = 0; i < steps; i++) {
        const t = (i + 0.5) / steps;
        const isIn = isInside(hull, c[k] + (c[k + 2] - c[k]) * t, c[k + 1] + (c[k + 3] - c[k + 1]) * t);
        if (isIn) inside += length / steps;
      }
    }
  }
  return inside / diameter;
}

/**
 * The share of a 無壁舎's diameter a drawn monorail must run along for the 無壁舎 to be its station's
 * roof (lifted into a slab the girders hang from). A building the track only clips (千葉駅's JR
 * station building, round 3 of scripts/qa/views/chiba.json: lifted, it floated as a slab over the
 * plaza where nothing is drawn under it) stays solid. Assumed (unverified): a station roof runs along
 * the track for most of its length; 0.5 tells the two apart at 千葉駅.
 */
const MONORAIL_ROOF_SHARE = 0.5;

/** A line seen from above: [lon0, lat0, lon1, lat1, …], as RoadLine's coords. */
export type Polyline = { coords: number[] };

/** Whether one of `lines` runs under `hull`: a point of it inside, or a piece across an edge. */
export function crossesLine(hull: LonLat[], lines: readonly Polyline[]): boolean {
  if (hull.length < 3) return false;
  const xs = hull.map((p) => p[0]);
  const ys = hull.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (const line of lines) {
    const c = line.coords;
    for (let k = 0; k + 3 < c.length; k += 2) {
      const a: LonLat = [c[k], c[k + 1]];
      const b: LonLat = [c[k + 2], c[k + 3]];
      const isAwayX = Math.max(a[0], b[0]) < x0 || Math.min(a[0], b[0]) > x1;
      const isAwayY = Math.max(a[1], b[1]) < y0 || Math.min(a[1], b[1]) > y1;
      if (isAwayX || isAwayY) continue;
      if (isInside(hull, a[0], a[1]) || isInside(hull, b[0], b[1])) return true;
      for (let i = 0, j = hull.length - 1; i < hull.length; j = i++) {
        if (segmentsCross(a, b, hull[j], hull[i])) return true;
      }
    }
  }
  return false;
}

/**
 * What runs round the 無壁舎 of a tile: `streets`, the GSI ground centrelines a slab may be raised over
 * (no expressway, no tunnel), and `viaducts`, the elevated railways (GSI 鉄道中心線 橋・高架).
 */
export type Ways = {
  streets: Polyline[];
  viaducts: Polyline[];
  /**
   * Monorails' elevated tracks (2813). Drawn ones (isSuspendedMonorailAt) count as viaducts; a 無壁舎
   * an undrawn one runs through stays solid. Absent: none.
   */
  monorails?: Polyline[];
};
export type WaysOf = (tiles: ReadonlyArray<[number, number]>) => Promise<Ways>;

/**
 * GSI 鉄道中心線 on a bridge or viaduct (railState 橋・高架), at 1:2,500: 2803 of the ordinary
 * railways, which railViaducts.ts draws, and 2813 of the 特殊鉄道 (the 千葉都市モノレール's track at
 * 千葉駅 and 千葉みなと, z16 58274–58275/25821–25822, read 2026-12-19), which railViaducts.ts draws
 * in 千葉 (its monorail style) and nothing draws in Tokyo.
 * The Mac version reads both constants from this file (native/StreetRules.cmake): keep them literal.
 */
const VIADUCT_CODE = 2803;
const SPECIAL_VIADUCT_CODE = 2813;

/** The lines of one decoded z16 tile (x, y) of the railway layer whose ftCode is `code`. */
function railwayLinesOfTile(tile: VectorTile, x: number, y: number, code: number): Polyline[] {
  const layer = tile.layers.railway;
  if (!layer) return [];
  const lines: Polyline[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const isWanted = f.properties.ftCode === code && f.type === 2;
    if (!isWanted) continue;
    for (const ring of f.loadGeometry()) {
      const coords: number[] = [];
      for (const pt of ring) {
        coords.push(
          tileXToLon(x + pt.x / layer.extent, ROAD_TILE_ZOOM),
          tileYToLat(y + pt.y / layer.extent, ROAD_TILE_ZOOM),
        );
      }
      lines.push({ coords });
    }
  }
  return lines;
}

/** The elevated railways of one decoded z16 tile (x, y), which railViaducts.ts draws. */
export function viaductsOfTile(tile: VectorTile, x: number, y: number): Polyline[] {
  return railwayLinesOfTile(tile, x, y, VIADUCT_CODE);
}

/** The 特殊鉄道's (monorails') elevated tracks of one decoded z16 tile (railViaducts.ts draws 千葉's). */
export function monorailsOfTile(tile: VectorTile, x: number, y: number): Polyline[] {
  return railwayLinesOfTile(tile, x, y, SPECIAL_VIADUCT_CODE);
}

/**
 * The GSI ways of the tiles, through the cache the road layer fills (the tiles round the car are
 * there already). A tile that fails gives none: its 無壁舎 then stay solid, as before.
 */
export const gsiWays: WaysOf = async (tiles) => {
  const read = async ([x, y]: [number, number]): Promise<Ways> => {
    try {
      const tile = await gsiVectorTile(ROAD_TILE_ZOOM, x, y);
      if (!tile) return { streets: [], viaducts: [], monorails: [] };
      const isStreet = (line: RoadLine) => line.kind !== OSM_EXPRESSWAY_KIND && !line.tunnel;
      return {
        streets: roadLinesOfTile(tile, x, y).filter(isStreet),
        viaducts: viaductsOfTile(tile, x, y),
        monorails: monorailsOfTile(tile, x, y),
      };
    } catch {
      return { streets: [], viaducts: [], monorails: [] };
    }
  };
  const all = await Promise.all(tiles.map(read));
  return {
    streets: all.flatMap((w) => w.streets),
    viaducts: all.flatMap((w) => w.viaducts),
    monorails: all.flatMap((w) => w.monorails ?? []),
  };
};

/**
 * 1 for each 無壁舎 to raise (liftOpenStructures): a street runs under it, or an elevated railway runs
 * through it; null for none. One on a viaduct is a station's platform roof (南千住駅, 総武線 秋葉原駅):
 * from #288 until the viaducts were drawn (railViaducts.ts, 2026-12-19) it stayed solid, standing in
 * for the viaduct (its slab would have floated over nothing), and blocked the streets under the
 * viaduct; now its slab is over the drawn deck. `stations` (when given) gets the outline of each one a
 * drawn monorail runs through: the monorail's station roofs, which its girders hang from
 * (monorailStations.ts).
 */
export async function openOverStreets(
  geometry: BufferGeometry,
  matrixWorld: Matrix4,
  open: Uint8Array,
  ways: WaysOf = gsiWays,
  drawsMonorailAt: (lat: number, lon: number) => boolean = isSuspendedMonorailAt,
  stations?: Map<number, LonLat[]>,
  canopies?: Uint8Array,
  isOnIsland?: IslandCheck,
): Promise<Uint8Array | null> {
  const hulls = openHulls(geometry, matrixWorld, open);
  if (hulls.size === 0) return null;
  const tiles = new Map<string, [number, number]>();
  for (const hull of hulls.values()) {
    const xs = hull.map((p) => Math.floor(lonToTileX(p[0], ROAD_TILE_ZOOM)));
    const ys = hull.map((p) => Math.floor(latToTileY(p[1], ROAD_TILE_ZOOM)));
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++)
      for (let y = Math.min(...ys); y <= Math.max(...ys); y++) tiles.set(`${x}/${y}`, [x, y]);
  }
  const { streets, viaducts, monorails = [] } = await ways([...tiles.values()]);
  const isDrawn = (line: Polyline) => drawsMonorailAt(line.coords[1], line.coords[0]);
  const drawnMonorails = monorails.filter(isDrawn);
  const undrawnMonorails = monorails.filter((line) => !isDrawn(line));
  const lift = new Uint8Array(open.length);
  let count = 0;
  for (const [id, hull] of hulls) {
    // A drawn monorail's track (the 千葉都市モノレール, railViaducts.ts's monorail style) runs through it
    // (千葉駅's monorail station): its slab is over the drawn girders, as a station's on a rail viaduct.
    // Only one the track runs along (MONORAIL_ROOF_SHARE): one it only clips stays solid, as below.
    const isMonorailRoof =
      crossesLine(hull, drawnMonorails) && alongShare(hull, drawnMonorails) >= MONORAIL_ROOF_SHARE;
    const overRail = crossesLine(hull, viaducts) || isMonorailRoof;
    const overStreet = crossesLine(hull, streets);
    // An undrawn one's (Tokyo's 特殊鉄道), or a drawn one clipping it: nothing carries a slab there, so
    // it stays solid, standing in for the station, as the stations on rail viaducts did before
    // railViaducts.ts drew them.
    const isUnderMonorail =
      crossesLine(hull, undrawnMonorails) || (crossesLine(hull, drawnMonorails) && !isMonorailRoof);
    if (isUnderMonorail) continue;
    // One GSI line represents both carriageways of a divided avenue. A roof standing
    // entirely on its surveyed median is a pedestrian shelter, even on that centreline.
    const onIsland = !overRail && overStreet && canopies && isOnIsland && (await isOnIsland(hull));
    const besideRoad = !overRail && (!overStreet || onIsland);
    if (besideRoad) {
      // Only long, walkable shelters. A small awning has no room for a row of piers.
      const candidate =
        canopies &&
        hull.length >= 3 &&
        hull.some((a) =>
          hull.some((b) => Math.hypot((a[0] - b[0]) * M_PER_DEG_LON, (a[1] - b[1]) * M_PER_DEG_LAT) >= 7),
        );
      if (candidate) canopies[id] = 1;
      continue;
    }
    if (isMonorailRoof) stations?.set(id, hull);
    lift[id] = 1;
    count++;
  }
  return count > 0 ? lift : null;
}
