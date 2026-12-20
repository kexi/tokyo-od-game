/**
 * Station buildings PLATEAU does not name: a 運輸倉庫施設 that an elevated railway runs along through,
 * the station on that line (a 無壁舎 too while it stays solid, standing in for its station, as
 * openStructures.ts leaves one an undrawn monorail runs through or a drawn one only clips; one raised
 * to a slab is a roof). The tile's records then read 駅舎 for it (districtRules.ts
 * USAGES), as for a building whose gml:name names a station (buildingRecords.ts), and the façade
 * draws it in the station's bands (stationFacade.ts).
 *
 * Why: 千葉駅東口's tallest wall in the plaza is the 千葉都市モノレール's station (運輸倉庫施設, 24.4 m,
 * 42 × 56 m, no name), which the monorail's tracks (GSI 2813) run into; as 運輸倉庫施設 it was drawn
 * as a warehouse of metal panels and loading doors. An elevated line only runs into a transport
 * building at a station: depots and goods sheds are at grade.
 * Why not OSM building=train_station: the game loads no OSM building footprints, and the GSI lines
 * are fetched for the 無壁舎 already (openStructures.ts gsiWays, the road layer's cache).
 *
 * How: on the main thread, before the façade preparation (buildingFacadePlugin.ts), the outlines and
 * heights of the tile's 運輸倉庫施設 are read from its geometry and tested against the GSI elevated
 * railways (2803) and monorails (2813) of the tiles round them, with the share the monorail's station
 * roofs use (a line it only clips is not its line). Only the near town's tiles: the far skyline
 * reads no GSI ways (its records keep 運輸倉庫施設 there).
 */
import { type BufferGeometry, type Matrix4, Vector3 } from "../gpu";
import type { Assumption } from "../expressway/assumptions";
import { latToTileY, lonToTileX } from "../geo/tiles";
import type { BuildingRecords } from "./buildingRecords";
import { USAGES } from "./districtRules";
import { alongShare, crossesLine, gsiWays, openHulls, type WaysOf } from "./openStructures";
import { ROAD_TILE_ZOOM } from "./roadTiles";

const TRANSPORT = USAGES.indexOf("運輸倉庫施設");
const STATION = USAGES.indexOf("駅舎");

/**
 * Lowest height (m) of a station on an elevated line: its platforms are on the deck (about 8 m up)
 * and their roof over them. Lower, a 運輸倉庫施設 the line runs along is under the deck (高架下 sheds and
 * garages), not its station. **Assumed**.
 */
export const ELEVATED_STATION_MIN_HEIGHT: Assumption<number> = {
  value: 12,
  verified: false,
  reason:
    "仮定。高架の床版は地上 8 m ほど、ホームの上屋がその上に 4〜5 m。これより低い運輸倉庫施設は高架下の倉庫・車庫と見る（千葉都市モノレール千葉駅は 24.4 m）",
};

/**
 * Share of a building's longest extent an elevated line must run inside it (openStructures.ts
 * alongShare): the same as the monorail's station roofs (MONORAIL_ROOF_SHARE), so a line that only
 * clips a corner does not make it a station.
 */
export const ELEVATED_STATION_ALONG = 0.5;

/** Each feature's height (m) from its vertices' distance from the earth's centre, for the masked ids. */
function heightsOf(geometry: BufferGeometry, matrixWorld: Matrix4, mask: Uint8Array): Map<number, number> {
  const ids = geometry.getAttribute("_batchid") ?? geometry.getAttribute("_feature_id_0");
  const pos = geometry.getAttribute("position");
  const low = new Map<number, number>();
  const high = new Map<number, number>();
  if (!ids || !pos) return new Map();
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    const id = ids.getX(i);
    if (mask[id] !== 1) continue;
    const r = v.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld).length();
    low.set(id, Math.min(low.get(id) ?? Infinity, r));
    high.set(id, Math.max(high.get(id) ?? -Infinity, r));
  }
  return new Map([...low].map(([id, lo]) => [id, (high.get(id) ?? lo) - lo]));
}

/**
 * Marks the tile's unnamed elevated stations as 駅舎 in `records` (in place) and returns how many.
 * `open`: the tile's 無壁舎; `slabs`: those raised to slabs (openOverStreets; never a station here: a
 * roof). A 無壁舎 left solid that an elevated line crosses at all is one openStructures.ts kept
 * standing in for its station (a monorail clips it or an undrawn one runs through it): it needs no
 * share along it. 千葉駅's 100 × 123 m one (26 m, the monorail's tracks clip it) stood beside the
 * monorail's station as a metal-panelled warehouse.
 */
export async function markElevatedStations(
  geometry: BufferGeometry,
  matrixWorld: Matrix4,
  records: BuildingRecords,
  open: Uint8Array | null | undefined,
  slabs: Uint8Array | null | undefined,
  ways: WaysOf = gsiWays,
): Promise<number> {
  const mask = new Uint8Array(records.usage.length);
  let candidates = 0;
  for (let id = 0; id < mask.length; id++) {
    const isCandidate = records.usage[id] === TRANSPORT && slabs?.[id] !== 1;
    if (!isCandidate) continue;
    mask[id] = 1;
    candidates++;
  }
  if (candidates === 0) return 0;
  const heights = heightsOf(geometry, matrixWorld, mask);
  for (const [id, h] of heights) if (h < ELEVATED_STATION_MIN_HEIGHT.value) mask[id] = 0;
  const hulls = openHulls(geometry, matrixWorld, mask);
  if (hulls.size === 0) return 0;
  const tiles = new Map<string, [number, number]>();
  for (const hull of hulls.values()) {
    const xs = hull.map((p) => Math.floor(lonToTileX(p[0], ROAD_TILE_ZOOM)));
    const ys = hull.map((p) => Math.floor(latToTileY(p[1], ROAD_TILE_ZOOM)));
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++)
      for (let y = Math.min(...ys); y <= Math.max(...ys); y++) tiles.set(`${x}/${y}`, [x, y]);
  }
  const { viaducts, monorails = [] } = await ways([...tiles.values()]);
  const lines = [...viaducts, ...monorails];
  let marked = 0;
  for (const [id, hull] of hulls) {
    const isStandIn = open?.[id] === 1;
    const isCrossed = crossesLine(hull, lines);
    const isStation = isCrossed && (isStandIn || alongShare(hull, lines) >= ELEVATED_STATION_ALONG);
    if (!isStation) continue;
    records.usage[id] = STATION;
    marked++;
  }
  return marked;
}
