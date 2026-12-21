/**
 * 用途地域 (use districts) for the buildings whose PLATEAU records carry none (千葉市: no building of
 * its LOD1 tiles has uro:districtsAndZonesType), from PLATEAU's 都市計画決定情報 polygons the build
 * writes under public/data/zones (scripts/useDistricts.ts). The zone is filled into the tile's
 * records before anything reads them (BuildingFacadePlugin.processTileModel for the near town,
 * prepareFarTile for the far skyline), so the façade, the 袖看板, the roofs and the kerbside all see
 * the same zone, as they would read PLATEAU's own.
 *
 * Only a building whose record has no zone is filled: Tokyo's tiles carry theirs, and the folder has
 * no polygon there, so its buildings cannot change.
 *
 * How a building is placed: the mean of its vertices (ECEF) taken to latitude and longitude, looked
 * up in the z14 tile holding it. A building on a district's edge goes by its middle.
 */
import { ecefToGeodetic } from "../geo/ellipsoid";
import { warn } from "../log";
import type { BuildingRecords } from "./buildingRecords";

/** Zoom of the zone tiles under public/data/zones. */
export const ZONE_TILE_ZOOM = 14;
/** A tile row: [ZONES index, rings], each ring flat [lon, lat, …] (outer first, then holes). */
export type ZoneRow = [number, number[][]];

/** A row with its box, for the lookup. */
type IndexedRow = { zone: number; rings: number[][]; box: [number, number, number, number] };

const tileX = (lon: number) => Math.floor(((lon + 180) / 360) * 2 ** ZONE_TILE_ZOOM);
const tileY = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** ZONE_TILE_ZOOM);
};
/** The zone tile key (`x-y`) holding a point. */
export const zoneTileKey = (lon: number, lat: number): string => `${tileX(lon)}-${tileY(lat)}`;

function indexRows(rows: readonly ZoneRow[]): IndexedRow[] {
  return rows.map(([zone, rings]) => {
    const outer = rings[0] ?? [];
    const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < outer.length; i += 2) {
      box[0] = Math.min(box[0], outer[i]);
      box[1] = Math.min(box[1], outer[i + 1]);
      box[2] = Math.max(box[2], outer[i]);
      box[3] = Math.max(box[3], outer[i + 1]);
    }
    return { zone, rings, box };
  });
}

function inRing(ring: readonly number[], lon: number, lat: number): boolean {
  let isIn = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [ax, ay, bx, by] = [ring[2 * i], ring[2 * i + 1], ring[2 * j], ring[2 * j + 1]];
    const isCrossing = ay > lat !== by > lat && lon < ((bx - ax) * (lat - ay)) / (by - ay) + ax;
    if (isCrossing) isIn = !isIn;
  }
  return isIn;
}

/** The zone (ZONES index) of the polygon holding the point (inside its outer ring, outside its holes), 0 if none. */
export function zoneInRows(rows: readonly ZoneRow[], lon: number, lat: number): number {
  return zoneInIndexed(indexRows(rows), lon, lat);
}

function zoneInIndexed(rows: readonly IndexedRow[], lon: number, lat: number): number {
  for (const { zone, rings, box } of rows) {
    const isNear = lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3];
    if (!isNear) continue;
    const isInOuter = inRing(rings[0], lon, lat);
    if (!isInOuter) continue;
    const isInHole = rings.slice(1).some((hole) => inRing(hole, lon, lat));
    if (!isInHole) return zone;
  }
  return 0;
}

/**
 * Each feature's middle (the mean of its vertices) as [lon, lat]: `idAt(i)` the feature id of vertex
 * i, `xyzAt(i, into)` its ECEF position. Only the features `wanted` says yes to.
 */
export function featurePoints(
  count: number,
  idAt: (i: number) => number,
  xyzAt: (i: number, into: Float64Array) => void,
  wanted: (id: number) => boolean,
): Map<number, [number, number]> {
  const sums = new Map<number, [number, number, number, number]>();
  const p = new Float64Array(3);
  for (let i = 0; i < count; i++) {
    const id = idAt(i);
    if (!wanted(id)) continue;
    xyzAt(i, p);
    const sum = sums.get(id);
    if (sum) {
      sum[0] += p[0];
      sum[1] += p[1];
      sum[2] += p[2];
      sum[3]++;
    } else sums.set(id, [p[0], p[1], p[2], 1]);
  }
  const points = new Map<number, [number, number]>();
  for (const [id, [x, y, z, n]] of sums) {
    const g = ecefToGeodetic(x / n, y / n, z / n);
    points.set(id, [g.lon, g.lat]);
  }
  return points;
}

/** The ids of `records` that have a usable gml:id seed but no zone: the ones to fill. */
export function missingZones(records: BuildingRecords): (id: number) => boolean {
  return (id) => id < records.zone.length && records.zone[id] === 0 && records.seed[id] !== 0;
}

/**
 * Writes the zone of each point into `records` (in place) where the record has none and a polygon
 * holds it; returns how many were filled. `lookup` gives the zone of a point (0: none known).
 */
export function fillZones(
  records: BuildingRecords,
  points: ReadonlyMap<number, [number, number]>,
  lookup: (lon: number, lat: number) => number,
): number {
  let filled = 0;
  for (const [id, [lon, lat]] of points) {
    const hasZone = records.zone[id] !== 0;
    if (hasZone) continue;
    const zone = lookup(lon, lat);
    if (zone === 0) continue;
    records.zone[id] = zone;
    filled++;
  }
  return filled;
}

/**
 * The zone tiles, fetched once each. `zoneAt` answers only from tiles already here (the far
 * skyline's preparation is synchronous); `load` fetches the tiles under some points first.
 */
export class UseDistricts {
  private readonly base: string;
  private index: Promise<Set<string>> | null = null;
  /** The index once read (null before): the far skyline's synchronous gate. */
  private known: Set<string> | null = null;
  private readonly tiles = new Map<string, Promise<IndexedRow[]>>();
  private readonly loaded = new Map<string, IndexedRow[]>();

  constructor(base = `${import.meta.env.BASE_URL}data/zones/`) {
    this.base = base;
  }

  /**
   * Whether a zone tile lies within `reach` tiles of the point (the index is fetched first). The
   * gate before a mesh's vertex pass: a Tokyo tile is nowhere near one and is left at once.
   */
  async isNear(lon: number, lat: number, reach: number): Promise<boolean> {
    await this.tileIndex();
    return this.isNearNow(lon, lat, reach);
  }

  /** isNear from the index already read: false (and the index fetched) before it is. */
  isNearNow(lon: number, lat: number, reach: number): boolean {
    const known = this.known;
    if (!known) {
      void this.tileIndex();
      return false;
    }
    if (known.size === 0) return false;
    const [x0, y0] = zoneTileKey(lon, lat).split("-").map(Number);
    for (let dx = -reach; dx <= reach; dx++)
      for (let dy = -reach; dy <= reach; dy++) if (known.has(`${x0 + dx}-${y0 + dy}`)) return true;
    return false;
  }

  /** Fetches the index and the tiles under the points. */
  async load(points: Iterable<[number, number]>): Promise<void> {
    const index = await this.tileIndex();
    const keys = new Set<string>();
    for (const [lon, lat] of points) {
      const key = zoneTileKey(lon, lat);
      if (index.has(key)) keys.add(key);
    }
    await Promise.all([...keys].map((key) => this.tile(key)));
  }

  /** The zone at the point from the tiles already loaded (0: none, or its tile not here yet). */
  zoneAt(lon: number, lat: number): number {
    const rows = this.loaded.get(zoneTileKey(lon, lat));
    if (!rows) return 0;
    return zoneInIndexed(rows, lon, lat);
  }

  private tileIndex(): Promise<Set<string>> {
    this.index ??= this.json("meta.json").then((m) => {
      this.known = new Set((m as { tiles?: string[] } | null)?.tiles ?? []);
      return this.known;
    });
    return this.index;
  }

  private tile(key: string): Promise<IndexedRow[]> {
    let p = this.tiles.get(key);
    if (!p) {
      p = this.json(`${key}.json`).then((rows) => {
        const indexed = indexRows(Array.isArray(rows) ? (rows as ZoneRow[]) : []);
        this.loaded.set(key, indexed);
        return indexed;
      });
      this.tiles.set(key, p);
    }
    return p;
  }

  private json(path: string): Promise<unknown> {
    return fetch(this.base + path)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<unknown>;
      })
      .catch((error: unknown) => {
        warn("use_districts_tile_failed", { path, error: String(error) });
        return null;
      });
  }
}

/** The game's one store (the near town and the far skyline share the tiles). */
let shared: UseDistricts | null = null;
export function useDistricts(): UseDistricts {
  shared ??= new UseDistricts();
  return shared;
}

/** How far (z14 tiles, ~2.3 km) from a near-town mesh's first vertex a zone tile may lie and be read. */
const NEAR_REACH = 1;
/** …and from a far-skyline mesh's (its coarse tiles span several kilometres). */
const FAR_REACH = 3;

/** [lon, lat] of an ECEF point. */
function lonLatOf(x: number, y: number, z: number): [number, number] {
  const g = ecefToGeodetic(x, y, z);
  return [g.lon, g.lat];
}

/** A tile mesh's vertices as the fill reads them: feature ids and positions (three's attributes). */
type FeatureGeometry = {
  getAttribute(
    name: string,
  ): { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number } | undefined;
};

/**
 * The near town's fill (BuildingFacadePlugin.processTileModel): the zone tiles under the tile's
 * zoneless buildings are fetched, then their zones written into `records`. `matrixWorld`: the
 * mesh's ECEF matrix (elements, column-major). Returns how many were filled.
 * Why the matrix's elements and not three's Matrix4: scripts/useDistricts.ts and the tests import
 * this module in Node, without the renderer.
 */
export async function fillUseDistricts(
  geometry: FeatureGeometry,
  matrixWorld: { elements: ArrayLike<number> },
  records: BuildingRecords,
  store: UseDistricts = useDistricts(),
): Promise<number> {
  const wanted = missingZones(records);
  const hasMissing = records.zone.some((_, id) => wanted(id));
  if (!hasMissing) return 0;
  const ids = geometry.getAttribute("_batchid") ?? geometry.getAttribute("_feature_id_0");
  const pos = geometry.getAttribute("position");
  if (!ids || !pos) return 0;
  const m = matrixWorld.elements;
  const [x0, y0, z0] = [pos.getX(0), pos.getY(0), pos.getZ(0)];
  const first = lonLatOf(
    m[0] * x0 + m[4] * y0 + m[8] * z0 + m[12],
    m[1] * x0 + m[5] * y0 + m[9] * z0 + m[13],
    m[2] * x0 + m[6] * y0 + m[10] * z0 + m[14],
  );
  const isNear = pos.count > 0 && (await store.isNear(first[0], first[1], NEAR_REACH));
  if (!isNear) return 0;
  const points = featurePoints(
    pos.count,
    (i) => Math.round(ids.getX(i)),
    (i, into) => {
      const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      for (let k = 0; k < 3; k++) into[k] = m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
    },
    wanted,
  );
  await store.load(points.values());
  return fillZones(records, points, (lon, lat) => store.zoneAt(lon, lat));
}

/**
 * The far skyline's fill (prepareFarTile, synchronous): from the zone tiles already loaded, and a
 * fetch of the missing ones for the tiles after it. `ecef`: the mesh's vertices (x, y, z each).
 * A far tile prepared before the near town fetched its zone tiles keeps no zone: its first storeys
 * light by the zoneless rule (a few pixels at that distance).
 */
export function fillUseDistrictsNow(
  ecef: ArrayLike<number>,
  idAt: (i: number) => number,
  records: BuildingRecords,
  store: UseDistricts = useDistricts(),
): number {
  const wanted = missingZones(records);
  const hasMissing = records.zone.some((_, id) => wanted(id));
  if (!hasMissing) return 0;
  const isNear = ecef.length >= 3 && store.isNearNow(...lonLatOf(ecef[0], ecef[1], ecef[2]), FAR_REACH);
  if (!isNear) return 0;
  const points = featurePoints(
    ecef.length / 3,
    (i) => Math.round(idAt(i)),
    (i, into) => {
      into[0] = ecef[i * 3];
      into[1] = ecef[i * 3 + 1];
      into[2] = ecef[i * 3 + 2];
    },
    wanted,
  );
  void store.load(points.values());
  return fillZones(records, points, (lon, lat) => store.zoneAt(lon, lat));
}
