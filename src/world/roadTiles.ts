import type { VectorTile } from "@mapbox/vector-tile";
import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../geo/tiles";
import { warn } from "../log";
import { gsiVectorTile } from "./gsiVectorTiles";
import { isGsiExpressway, kindFromGsi } from "./roadClass";
import type { RoadLine } from "./roads";
import { ownPieces, stitchTileSeams } from "./tileSeams";

/**
 * Road centrelines from GSI's optimised vector tiles (地理院ベクトルタイル, real-time use with
 * attribution like the other 地理院タイル). Layer `road`, ftCode 27xx = 道路中心線, with
 * 道路種別 rdCtg, 幅員区分 rnkWidth, 幅員 Width (m, when known) and 階層 lvOrder (0 = ground).
 * The tiles come through the shared cache, which the water layer reads too.
 */
export const ROAD_TILE_ZOOM = 16;

/**
 * GSI's 庭園路 (ftCode 2711, 2713): paths inside parks and gardens (皇居外苑・東御苑, 隅田川の
 * 堤防の園路), not public roads. The game built them as two-lane streets over moat banks and
 * stone walls; 23 of the 77 sections of 丸の内〜銀座 whose surface still waved by 0.3 m or more
 * after the ground fit were these (2026-12-10). Not read as streets, unless a 国道 or 都道府県道
 * (isParkPath).
 */
export const GARDEN_PATH_CODES: ReadonlySet<number> = new Set([2711, 2713]);

/**
 * A 庭園路 that is not a 国道 or 都道府県道 (rdCtg 0, 1): those are public roads through a park (the
 * 都道 across 皇居外苑, 70 m wide, 2026-12-10) and stay streets.
 */
export const isParkPath = (ftCode: number, rdCtg: number): boolean =>
  GARDEN_PATH_CODES.has(ftCode) && rdCtg !== 0 && rdCtg !== 1;
const ZOOM = ROAD_TILE_ZOOM;

/**
 * GSI's 幅員区分 (rnkWidth): 0 <3 m, 1 3–5.5 m, 2 5.5–13 m, 3 13–19.5 m, 4 ≥19.5 m, and the width a
 * line of the class is given where GSI has no exact Width (the class midpoint; 22 m for the open
 * class). One table: the lines' widths and the bands' tests of a class's bounds (streetBands, P2.7
 * R1-2b) read it.
 */
export const WIDTH_CLASSES = [
  { lower: 0, upper: 3, given: 2.5 },
  { lower: 3, upper: 5.5, given: 4.3 },
  { lower: 5.5, upper: 13, given: 9 },
  { lower: 13, upper: 19.5, given: 16 },
  { lower: 19.5, upper: Infinity, given: 22 },
] as const;
const WIDTH_BY_RANK = WIDTH_CLASSES.map((c) => c.given);

/**
 * The bounds a line's 幅員 may lie in: its class's where the width is a class's given value, else the
 * exact width GSI gave (both bounds).
 */
export function widthBoundsOf(width: number): { lower: number; upper: number } {
  const byClass = WIDTH_CLASSES.find((c) => c.given === width);
  return byClass ? { lower: byClass.lower, upper: byClass.upper } : { lower: width, upper: width };
}

export class RoadTiles {
  private readonly cache = new Map<string, Promise<RoadLine[]>>();

  /**
   * Ground-level centrelines from the 3×3 z16 tiles (~1.8 km square) around a point, a street that
   * crosses from tile to tile in one line (stitchTileSeams).
   */
  async around(lat: number, lon: number): Promise<RoadLine[]> {
    const cx = Math.floor(lonToTileX(lon, ZOOM));
    const cy = Math.floor(latToTileY(lat, ZOOM));
    const jobs: Promise<RoadLine[]>[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) jobs.push(this.tile(cx + dx, cy + dy));
    return stitchTileSeams((await Promise.all(jobs)).flat());
  }

  private tile(x: number, y: number): Promise<RoadLine[]> {
    const key = `${x}/${y}`;
    let p = this.cache.get(key);
    if (!p) {
      p = this.fetchTile(x, y).catch((error: unknown) => {
        warn("road_tile_failed", { key, error: String(error) });
        this.cache.delete(key);
        return [];
      });
      this.cache.set(key, p);
    }
    return p;
  }

  private async fetchTile(x: number, y: number): Promise<RoadLine[]> {
    const tile = await gsiVectorTile(ZOOM, x, y);
    return tile ? roadLinesOfTile(tile, x, y) : [];
  }
}

/**
 * The ground-level centrelines of one decoded z16 tile (x, y), with the raised ends of ground bridges
 * (isBridgeEndOverBank), each cut to the tile: GSI's tiles repeat their neighbours' lines in a buffer
 * round them. Lines of several tiles go through stitchTileSeams. Exported for the build-time terrain
 * probe (scripts/expresswayTerrainProbe.ts), which reads the same streets the game lays.
 */
export function roadLinesOfTile(tile: VectorTile, x: number, y: number): RoadLine[] {
  const layer = tile.layers.road;
  if (!layer) return [];
  const lines: RoadLine[] = [];
  const bridgeEnds = groundBridgeEnds(tile);
  const water = waterRingsOf(tile, layer.extent);
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const p = f.properties as Record<string, number>;
    const isCentreline = Math.floor(p.ftCode / 100) === 27;
    if (!isCentreline || f.type !== 2) continue;
    if (isParkPath(p.ftCode, p.rdCtg)) continue;
    const width = p.Width && p.Width > 0 ? p.Width : (WIDTH_BY_RANK[p.rnkWidth] ?? 4.3);
    for (const ring of f.loadGeometry()) {
      // Elevated roads (the 都市高速 etc.) have no drivable surface in the game yet, except the
      // raised end of a ground bridge over its riverside path (isBridgeEndOverBank).
      const isGround = (p.lvOrder ?? 0) === 0;
      const points = ring.map((pt) => [pt.x, pt.y] as const);
      const isKept = isGround || isBridgeEndOverBank(p, points, bridgeEnds, water);
      if (!isKept) continue;
      for (const piece of ownPieces(points, layer.extent)) {
        const coords = piece.flatMap(([px, py]) => [
          tileXToLon(x + px / layer.extent, ZOOM),
          tileYToLat(y + py / layer.extent, ZOOM),
        ]);
        lines.push({
          coords,
          width,
          oneway: 0,
          kind: kindFromGsi(p.rdCtg, p.motorway),
          bridge: p.ftCode === 2703,
          ...(p.ftCode === 2704 ? { tunnel: true } : {}),
        });
      }
    }
  }
  return lines;
}

/** GSI's 橋・高架 centreline (ftCode 2703). */
const BRIDGE_CODE = 2703;

/** A point in a tile's own coordinates (0..extent). */
export type TilePoint = readonly [number, number];

/** The key an end point has in isBridgeEndOverBank's set of ground-bridge ends. */
export const tilePointKey = ([px, py]: TilePoint): string => `${px},${py}`;

/** The end points of the tile's ground-level (lvOrder 0) 橋 centrelines. */
function groundBridgeEnds(tile: VectorTile): Set<string> {
  const ends = new Set<string>();
  const layer = tile.layers.road;
  if (!layer) return ends;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const p = f.properties as Record<string, number>;
    const isGroundBridge = p.ftCode === BRIDGE_CODE && (p.lvOrder ?? 0) === 0 && f.type === 2;
    if (!isGroundBridge) continue;
    for (const ring of f.loadGeometry()) {
      if (ring.length === 0) continue;
      ends.add(tilePointKey([ring[0].x, ring[0].y]));
      ends.add(tilePointKey([ring[ring.length - 1].x, ring[ring.length - 1].y]));
    }
  }
  return ends;
}

/** Every ring of the tile's waterarea polygons, scaled to the road layer's `extent`. */
function waterRingsOf(tile: VectorTile, extent: number): TilePoint[][] {
  const layer = tile.layers.waterarea;
  if (!layer) return [];
  const scale = extent / layer.extent;
  const rings: TilePoint[][] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 3) continue;
    for (const ring of f.loadGeometry()) rings.push(ring.map((pt) => [pt.x * scale, pt.y * scale] as const));
  }
  return rings;
}

/** Even-odd test over all rings (outer rings and holes alike). */
function isInRings(rings: readonly (readonly TilePoint[])[], px: number, py: number): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      const crosses = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
      if (crosses) inside = !inside;
    }
  }
  return inside;
}

/** Tile units between the points that test a line against the water (~2 m at z16's 4096 extent). */
const WATER_PROBE_STEP = 16;

/**
 * GSI raises the end of a ground bridge to 階層 1 where it passes over the riverside path (隅田川
 * テラス): 駒形橋's west end is 50 m of lvOrder 1 between 江戸通り and the lvOrder 0 span (17 such
 * places in 2,750 z16 tiles over the 23 wards' middle and east). Dropped like an elevated road, the
 * bridge started over the water, so the shore's 護岸 and 胸壁 stood across the street
 * (?start=35.70474,139.79452, 2026-12-13). Such a piece is laid as a ground street, so the water
 * layer builds its deck from the bank: a 橋 centreline (not a 高速道路) that continues a ground-level
 * 橋 (an end shared in the tile) and lies partly over the tile's water. Whole elevated bridges (船堀橋,
 * 平井大橋: lvOrder 1 bank to bank) and 跨線橋 touch no ground 橋 and stay out: their approaches over
 * streets have no deck to stand on.
 */
export function isBridgeEndOverBank(
  props: Readonly<Record<string, number>>,
  line: readonly TilePoint[],
  groundBridgeEndKeys: ReadonlySet<string>,
  water: readonly (readonly TilePoint[])[],
): boolean {
  const isStreetBridge = props.ftCode === BRIDGE_CODE && !isGsiExpressway(props.rdCtg, props.motorway);
  if (!isStreetBridge || line.length < 2) return false;
  const ends = [line[0], line[line.length - 1]];
  const continuesGroundBridge = ends.some((end) => groundBridgeEndKeys.has(tilePointKey(end)));
  if (!continuesGroundBridge) return false;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const [bx, by] = line[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / WATER_PROBE_STEP));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      if (isInRings(water, ax + (bx - ax) * t, ay + (by - ay) * t)) return true;
    }
  }
  return false;
}
