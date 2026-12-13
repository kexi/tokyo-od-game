import { Vector3 } from "../gpu";
import type { LocalFrame } from "../geo/frame";
import { isExpressway } from "../world/roadClass";
import type { Segment } from "../world/roads";

/**
 * The streets a 都営バス route runs on (design toei-bus-gtfs §3.3, knowledge/transit-buses.md): no
 * generic route bus appears there (TrafficAI.noGenericBus), the timetabled ones run there instead.
 * Built once a graph: the shapes' edges near the graph go into a grid of COVER_CELL_M cells, and a
 * street is on a route when its 1/4, 1/2 and 3/4 points all lie within COVER_NEAR_M of an edge.
 * Pure: no clock, no log, no state kept between graphs.
 *
 * Why three points and not the road's mean distance: a cross street that only touches the shape at
 * its junction has one end near it, and a road that runs beside the shape for part of its length
 * (a slip road leaving it) has its middle off; all three near is the road the shape follows.
 * Why 12 m: the shape lies within 8 m of GSI's centreline at p90 and 10.8 m at p95 (toei-bus-gtfs.md);
 * a parallel street a block away is 30 m or more off.
 * Why not the route matcher's answers (routeMatch.ts): it matches only the patterns whose buses are
 * on the road, one junction at a time; a generic bus spawns anywhere in the graph.
 */

/** The grid's cell (m): an edge goes into every cell within COVER_NEAR_M of it. */
export const COVER_CELL_M = 50;
/** A street carries a route when its 1/4, 1/2 and 3/4 points all lie this near a shape (m). */
export const COVER_NEAR_M = 12;
/** Where along a street it is probed (its length's share): the middle first, the likeliest miss. */
const PROBES = [0.5, 0.25, 0.75];
/** Degrees of latitude per metre (the box test only: generous on purpose). */
const DEG_PER_M = 1 / 110_000;

/** A shape as the bundled data has it: [lat, lon] points, with their box (degrees). */
export type CoverShape = {
  points: ReadonlyArray<readonly [number, number]>;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
};

export type RouteCover = {
  /** The streets a route runs on. */
  roads: Set<Segment>;
  /** Streets probed (not the expressway's). */
  streets: number;
  /** Shapes with an edge near the graph, and those edges. */
  shapes: number;
  edges: number;
};

/** A shape's box, once when the data is loaded. */
export function coverShape(points: ReadonlyArray<readonly [number, number]>): CoverShape {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const [lat, lon] of points) {
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
  }
  return { points, minLat, maxLat, minLon, maxLon };
}

/**
 * The streets of `segments` that the `shapes` run on, in `frame` (the graph's). Only the shapes'
 * edges whose box meets the graph's are put in the local frame: the whole bundled network is some
 * 34,000 points, the graph round the player 1.5 km across.
 */
export function routeCover(
  segments: readonly Segment[],
  shapes: readonly CoverShape[],
  frame: LocalFrame,
): RouteCover {
  const streets = segments.filter((seg) => !isExpressway(seg.line) && seg.pts.length >= 2);
  const roads = new Set<Segment>();
  if (streets.length === 0) return { roads, streets: 0, shapes: 0, edges: 0 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const seg of streets) {
    for (const p of seg.pts) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
  }
  minX -= COVER_NEAR_M;
  minZ -= COVER_NEAR_M;
  maxX += COVER_NEAR_M;
  maxZ += COVER_NEAR_M;
  const box = geoBox(frame, minX, maxX, minZ, maxZ);
  const nx = Math.max(1, Math.ceil((maxX - minX) / COVER_CELL_M));
  const nz = Math.max(1, Math.ceil((maxZ - minZ) / COVER_CELL_M));
  const cells: Array<number[] | undefined> = Array.from({ length: nx * nz }, () => undefined);
  // The edges, flat: x0 z0 x1 z1 for each.
  const ends: number[] = [];
  const a = new Vector3();
  const b = new Vector3();
  let near = 0;

  /** The edge from a to b into every cell within COVER_NEAR_M of it, in pieces of at most a cell. */
  const add = () => {
    const edge = ends.length / 4;
    ends.push(a.x, a.z, b.x, b.z);
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const pieces = Math.max(1, Math.ceil(len / COVER_CELL_M));
    for (let k = 0; k < pieces; k++) {
      const t0 = k / pieces;
      const t1 = (k + 1) / pieces;
      const x0 = a.x + (b.x - a.x) * t0;
      const z0 = a.z + (b.z - a.z) * t0;
      const x1 = a.x + (b.x - a.x) * t1;
      const z1 = a.z + (b.z - a.z) * t1;
      const i0 = Math.max(0, Math.floor((Math.min(x0, x1) - COVER_NEAR_M - minX) / COVER_CELL_M));
      const i1 = Math.min(nx - 1, Math.floor((Math.max(x0, x1) + COVER_NEAR_M - minX) / COVER_CELL_M));
      const j0 = Math.max(0, Math.floor((Math.min(z0, z1) - COVER_NEAR_M - minZ) / COVER_CELL_M));
      const j1 = Math.min(nz - 1, Math.floor((Math.max(z0, z1) + COVER_NEAR_M - minZ) / COVER_CELL_M));
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const at = i * nz + j;
          const list = (cells[at] ??= []);
          // A piece after the first lands mostly in cells the first had: once each.
          if (list[list.length - 1] !== edge) list.push(edge);
        }
      }
    }
  };

  for (const shape of shapes) {
    const isOff =
      shape.maxLat < box.minLat ||
      shape.minLat > box.maxLat ||
      shape.maxLon < box.minLon ||
      shape.minLon > box.maxLon;
    if (isOff) continue;
    const pts = shape.points;
    // The index of the point now in `b` (-1: none), so a run of near edges converts each point once.
    let inB = -1;
    let hasEdge = false;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [lat0, lon0] = pts[i];
      const [lat1, lon1] = pts[i + 1];
      const isEdgeOff =
        Math.max(lat0, lat1) < box.minLat ||
        Math.min(lat0, lat1) > box.maxLat ||
        Math.max(lon0, lon1) < box.minLon ||
        Math.min(lon0, lon1) > box.maxLon;
      if (isEdgeOff) continue;
      const isRunOn = inB === i;
      if (isRunOn) a.copy(b);
      else frame.toLocal(lat0, lon0, frame.origin.h, a);
      frame.toLocal(lat1, lon1, frame.origin.h, b);
      inB = i + 1;
      add();
      hasEdge = true;
    }
    if (hasEdge) near++;
  }

  const isNear = (x: number, z: number): boolean => {
    const i = Math.floor((x - minX) / COVER_CELL_M);
    const j = Math.floor((z - minZ) / COVER_CELL_M);
    const isOutside = i < 0 || j < 0 || i >= nx || j >= nz;
    if (isOutside) return false;
    const list = cells[i * nz + j];
    if (!list) return false;
    for (const edge of list) {
      const k = edge * 4;
      const isClose = distSq(x, z, ends[k], ends[k + 1], ends[k + 2], ends[k + 3]) <= COVER_NEAR_M ** 2;
      if (isClose) return true;
    }
    return false;
  };

  const p = { x: 0, z: 0 };
  for (const seg of streets) {
    let isOnRoute = true;
    for (const share of PROBES) {
      pointAt(seg, share * seg.length, p);
      const isOff = !isNear(p.x, p.z);
      if (isOff) {
        isOnRoute = false;
        break;
      }
    }
    if (isOnRoute) roads.add(seg);
  }
  return { roads, streets: streets.length, shapes: near, edges: ends.length / 4 };
}

/** The graph's box in degrees, from its local box's corners, padded by COVER_CELL_M. */
function geoBox(frame: LocalFrame, minX: number, maxX: number, minZ: number, maxZ: number) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  const v = new Vector3();
  for (const [x, z] of [
    [minX, minZ],
    [minX, maxZ],
    [maxX, minZ],
    [maxX, maxZ],
  ]) {
    const g = frame.toGeodetic(v.set(x, 0, z));
    minLat = Math.min(minLat, g.lat);
    maxLat = Math.max(maxLat, g.lat);
    minLon = Math.min(minLon, g.lon);
    maxLon = Math.max(maxLon, g.lon);
  }
  // A shape's long edge whose ends both lie outside the box but cross it is kept by the edge test;
  // the pad only covers the tangent plane's bend (a few cm over the graph) many times over.
  const padLat = COVER_CELL_M * DEG_PER_M;
  const padLon = padLat / Math.max(0.1, Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180)));
  return {
    minLat: minLat - padLat,
    maxLat: maxLat + padLat,
    minLon: minLon - padLon,
    maxLon: maxLon + padLon,
  };
}

/** The point `s` m along a segment's points (x, z). */
function pointAt(seg: Segment, s: number, out: { x: number; z: number }): void {
  const { pts, cum } = seg;
  let i = 1;
  while (i < pts.length - 1 && cum[i] < s) i++;
  const span = cum[i] - cum[i - 1];
  const t = span > 1e-9 ? Math.min(1, Math.max(0, (s - cum[i - 1]) / span)) : 0;
  out.x = pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t;
  out.z = pts[i - 1].z + (pts[i].z - pts[i - 1].z) * t;
}

/** Squared distance from (x, z) to the edge (x0, z0)–(x1, z1). */
function distSq(x: number, z: number, x0: number, z0: number, x1: number, z1: number): number {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len2 = dx * dx + dz * dz;
  const t = len2 > 1e-12 ? Math.min(1, Math.max(0, ((x - x0) * dx + (z - z0) * dz) / len2)) : 0;
  const ex = x0 + dx * t - x;
  const ez = z0 + dz * t - z;
  return ex * ex + ez * ez;
}
