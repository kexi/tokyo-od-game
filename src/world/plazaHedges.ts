import { Vector3 } from "../gpu";
import type { LocalFrame } from "../geo/frame";
import { latToTileY, lonToTileX } from "../geo/tiles";
import { LANDUSE_CLASSES } from "./landuseClasses";
import type { LanduseStore } from "./landuseData";
import { hasRoadside } from "./roadClass";
import type { RoadGraph, Segment } from "./roads";
import { ringAreaXZ, ringDistance, type PlazaRow } from "./stationPlazaAreas";
import { CYCLISTS_CLEAR } from "./streetTreeAssumptions";
import { seedAt, type TreePlan } from "./streetTreePlan";
import type { StreetTreeDeps } from "./streetTrees";

/** Each ring is flat lon, lat pairs. Land-use tiles repeat whole areas at their seams. */
export type PlazaBed = { lawn: number[]; hard: number[][] };

/** OSM's small lawns inside bus terminals. A stop cluster includes lanes and waiting areas, so
 * it only selects where to look. Only the mapped lawn itself can host a row. Low evergreen
 * borders, their spacing and height are visual estimates. Skip complex sites with cut-outs. */
export async function plazaBeds(
  store: Pick<LanduseStore, "rowsAt"> | null,
  plazas: Promise<readonly PlazaRow[]>,
  centre: { lat: number; lon: number },
): Promise<PlazaBed[]> {
  if (!store) return [];
  const beds = new Map<string, PlazaBed>();
  const nearby = (await plazas).filter(
    ({ kind, at }) =>
      (kind === "bus_station" || kind === "bus_bays") &&
      Math.hypot((at[0] - centre.lon) * 90430, (at[1] - centre.lat) * 110950) < 1100,
  );
  const tiles = await Promise.all(
    nearby.map(({ at }) =>
      store.rowsAt(Math.floor(lonToTileX(at[0], 15)), Math.floor(latToTileY(at[1], 15))),
    ),
  );
  for (const [i, rows] of tiles.entries()) {
    const plaza = nearby[i].ring;
    const hard = rows.filter(([cls]) => LANDUSE_CLASSES[cls] === "paved").map(([, rings]) => rings[0]);
    for (const [cls, rings] of rows) {
      const lawn = rings[0];
      const eligible =
        LANDUSE_CLASSES[cls] === "lawn" && rings.length === 1 && lawn.length >= 8 && lawn.length <= 128;
      if (!eligible) continue;
      const inside = ringDistance(plaza, lawn[0], lawn[1]) === 0;
      if (!inside) continue;
      let whole = true;
      for (let j = 2; j < lawn.length; j += 2) {
        const outside = ringDistance(plaza, lawn[j], lawn[j + 1]) > 0;
        if (outside) {
          whole = false;
          break;
        }
      }
      // Tiles cover several kilometres. Only project paving within reach of a bed (100 m).
      if (whole) {
        const paving = hard.filter((r) => ringDistance(r, lawn[0], lawn[1]) < 0.0015);
        beds.set(lawn.join(","), { lawn, hard: paving });
      }
    }
  }
  return [...beds.values()];
}

/** Includes the tips of the Small1 leaf cards and their wind displacement. */
export const HEDGE_RADIUS = 0.72;
const SPACING = 0.78;
const INSET = 0.93;
const MAX_SHRUBS = 224;
type Walk = { seg: Segment; side: 1 | -1; distance: number };
export type Shrub = { x: number; z: number; seed: number; walks: Walk[]; ground: number | null };

function local(ring: number[], frame: LocalFrame) {
  const out: number[] = [];
  for (let i = 0; i < ring.length; i += 2) {
    const p = frame.toLocal(ring[i + 1], ring[i], frame.origin.h);
    out.push(p.x, p.z);
  }
  return out;
}

/** Keep the entire crown in the lawn, even at acute corners of concave beds. */
function fits(ring: number[], x: number, z: number) {
  const outside = ringDistance(ring, x, z) > 0;
  if (outside) return false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const dx = ring[i] - ring[j],
      dz = ring[i + 1] - ring[j + 1];
    const u = x - ring[j],
      v = z - ring[j + 1];
    const t = Math.max(0, Math.min(1, (u * dx + v * dz) / (dx * dx + dz * dz || 1)));
    const close = Math.hypot(u - t * dx, v - t * dz) < HEDGE_RADIUS;
    if (close) return false;
  }
  return true;
}

/** The margin outside the full street also clears the outermost unpaved walking line
 * (1.6 m + pedestrian spread + shoulder). Paved walking lines can be farther out and
 * change with the streamed pavements, so retain each that can come near the bed. */
function walksAt(graph: RoadGraph, roads: Segment[], at: Vector3): Walk[] | null {
  const walks: Walk[] = [];
  let besideStreet = false;
  for (const seg of roads) {
    const { dist, lateral } = graph.nearestOn(seg, at);
    const gap = dist - seg.line.width / 2;
    const conflict =
      gap < 3 ||
      [seg.pts[0], seg.pts[seg.pts.length - 1]].some(
        (p) => Math.hypot(at.x - p.x, at.z - p.z) < seg.line.width / 2 + 5,
      );
    if (conflict) return null;
    const nearby = gap < 30;
    if (nearby) besideStreet = true;
    const reachable = gap < 10;
    if (reachable) walks.push({ seg, side: lateral >= 0 ? 1 : -1, distance: dist });
  }
  return besideStreet ? walks : null;
}

export function* planHedges(
  beds: readonly PlazaBed[],
  frame: LocalFrame,
  graph: RoadGraph,
  isFree: TreePlan["isFree"],
): Generator<void, Shrub[]> {
  const sites: Shrub[] = [];
  const at = new Vector3();
  for (const bed of beds) {
    const lawn = local(bed.lawn, frame);
    const area = ringAreaXZ(lawn);
    const small = area >= 10 && area <= 450;
    if (!small) continue;
    const hard = bed.hard.map((r) => local(r, frame));
    const anchor = at.set(lawn[0], 0, lawn[1]);
    let reach = 0;
    for (let i = 0; i < lawn.length; i += 2)
      reach = Math.max(reach, Math.hypot(lawn[i] - anchor.x, lawn[i + 1] - anchor.z));
    const longStrip = reach > 100;
    if (longStrip) continue;
    const roads: Segment[] = [];
    for (const [i, seg] of graph.segments.entries()) {
      if (i % 128 === 0) yield;
      const near =
        hasRoadside(seg.line) && graph.nearestOn(seg, anchor).dist <= reach + seg.line.width / 2 + 30;
      if (near) roads.push(seg);
    }
    let tried = 0;
    for (let i = 0, j = lawn.length - 2; i < lawn.length; j = i, i += 2) {
      const dx = lawn[i] - lawn[j],
        dz = lawn[i + 1] - lawn[j + 1];
      const length = Math.hypot(dx, dz);
      const count = Math.floor(length / SPACING);
      for (let k = 0; k < count; k++) {
        if (tried++ % 8 === 0) yield;
        const t = (k + 0.5) / count;
        for (const s of [-1, 1]) {
          const x = lawn[j] + t * dx + (s * INSET * dz) / length,
            z = lawn[j + 1] + t * dz - (s * INSET * dx) / length;
          const open =
            fits(lawn, x, z) &&
            !hard.some((r) => ringDistance(r, x, z) < HEDGE_RADIUS) &&
            !sites.some((p) => Math.hypot(p.x - x, p.z - z) < 0.65);
          if (!open) continue;
          const walks = walksAt(graph, roads, at.set(x, 0, z));
          const safe = walks !== null && isFree(x, z, HEDGE_RADIUS);
          if (!safe) continue;
          const { lon, lat } = frame.toGeodetic(at);
          sites.push({ x, z, seed: seedAt(lon, lat), ground: null, walks });
          const full = sites.length >= MAX_SHRUBS;
          if (full) return sites;
        }
      }
    }
  }
  return sites;
}

/** Recheck as the building, deck, footway and bus-stop data arrive. Leave out a whole shrub
 * when the ground is unknown or rises abruptly under it. Never slide it towards a walking line. */
export function hedgeGround(
  site: Shrub,
  deps: StreetTreeDeps,
  walk: (seg: Segment, side: 1 | -1) => number | null,
) {
  const { x, z } = site;
  for (const { seg, side, distance } of site.walks) {
    const offset = walk(seg, side);
    const onPath = offset !== null && Math.abs(offset - distance) < HEDGE_RADIUS + CYCLISTS_CLEAR.value;
    if (onPath) return null;
  }
  const g = deps.groundAt(x, z);
  const blocked =
    g === null || deps.isByBusStop(x, z, 4) || deps.isUnderDeck?.(x, z, g) || deps.isWoodBlocked?.(x, z);
  if (blocked) return null;
  for (const [dx, dz] of [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const a = x + dx * HEDGE_RADIUS,
      b = z + dz * HEDGE_RADIUS;
    const y = deps.groundAt(a, b);
    const unsuitable =
      y === null ||
      Math.abs(y - g) > 0.08 ||
      deps.isPaving(a, b) ||
      deps.isCut(a, b) ||
      !deps.isOpen(a, b, y);
    if (unsuitable) return null;
  }
  return g;
}
