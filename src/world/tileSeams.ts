import { latToTileY, lonToTileX } from "../geo/tiles";
import { clipPolyline } from "./railViaductPlan";
import { type RoadLine, vertexKey } from "./roads";

/**
 * GSI's z16 tiles repeat the lines near their edge in the neighbouring tile (a buffer round the
 * tile), so laying tiles side by side doubled those streets: about 5 % of the network was two
 * segments on one place, with two sets of lanes and cars. Each tile keeps only the part of a line in
 * its own square (ownPieces), and the parts that a tile edge cut are joined again (stitchTileSeams),
 * so a street that crosses an edge is one line with GSI's own points, as if there were no tiles.
 */

type Point = readonly [number, number];

/** Points within this of the tile's edge, in the tile's own units, are on it (rounding of the clip). */
const EDGE_EPS = 1e-6;

/**
 * The parts of a line (in a tile's own coordinates) that belong to the tile: inside [0, extent]², and
 * not along its far edges (x or y = extent), which are the next tile's near ones. So a street that
 * runs exactly along an edge is one tile's.
 */
export function ownPieces(points: readonly Point[], extent: number): Point[][] {
  const isFar = (a: Point, b: Point, axis: 0 | 1) => a[axis] === extent && b[axis] === extent;
  const runs: Array<Array<[number, number]>> = [];
  let run: Array<[number, number]> = [];
  points.forEach((p, i) => {
    const before = points[i - 1];
    const isNextTiles = before !== undefined && (isFar(before, p, 0) || isFar(before, p, 1));
    if (isNextTiles) {
      runs.push(run);
      run = [];
    }
    run.push([p[0], p[1]]);
  });
  runs.push(run);
  const onEdge = (v: number) => (Math.abs(v) < EDGE_EPS ? 0 : Math.abs(v - extent) < EDGE_EPS ? extent : v);
  return runs
    .flatMap((r) => clipPolyline(r, 0, extent))
    .map((piece) => {
      const own = piece.map(([x, y]): Point => [onEdge(x), onEdge(y)]);
      return own.filter((p, i) => i === 0 || p[0] !== own[i - 1][0] || p[1] !== own[i - 1][1]);
    })
    .filter((piece) => piece.length >= 2);
}

/**
 * How far apart two tiles' cuts of one street may lie. A tile's copy ends at its buffer, rounded to
 * the tile's grid (0.15 m), which turns the last piece a little and moves the cut along the edge.
 * The same reach as the Mac version's (native Navigation.cpp joins nodes within 1.75 m).
 */
export const SEAM_REACH_M = 1.75;

/**
 * A cut this close to the straight line between its neighbours is only the edge's cut and is
 * dropped; one farther off is a point GSI drew on the edge, and stays (2 grid steps).
 */
const SEAM_BEND_M = 0.3;

/** How near an edge a point is on it (tile units; 1e-6 of a z16 tile is 0.5 mm). */
const TILE_EPS = 1e-6;
const ZOOM = 16;
/** Ground metres of a z16 tile unit at the equator (× cos latitude). */
const TILE_M = 40_075_016.7 / 2 ** ZOOM;

/** An end of a line on a tile edge, in z16 tile coordinates, with the tile its line is in. */
type SeamEnd = { line: number; atStart: boolean; x: number; y: number; tile: string };

const isWhole = (v: number) => Math.abs(v - Math.round(v)) < TILE_EPS;

/** Same street on both sides of the edge: everything GSI says of the lines is the same. */
function isSameStreet(a: RoadLine, b: RoadLine): boolean {
  const { coords: _a, ...ofA } = a;
  const { coords: _b, ...ofB } = b;
  const keys = new Set([...Object.keys(ofA), ...Object.keys(ofB)]) as Set<keyof typeof ofA>;
  return [...keys].every((k) => ofA[k] === ofB[k]);
}

/**
 * Joins the lines that tile edges cut (ownPieces) across those edges. Two ends join where each is the
 * other's nearest across the edge. Where a third line has a point there (a junction on the edge), or
 * the two are not the same street, they stay two lines and share the point, which makes a node of it.
 * Lines away from every edge come back as they were; none of the given lines is changed.
 */
export function stitchTileSeams(lines: readonly RoadLine[]): RoadLine[] {
  const ends = lines.flatMap((line, i) => seamEndsOf(line, i));
  if (ends.length === 0) return [...lines];
  const partnerOf = nearestAcross(ends);

  // How many lines have a point at a place, as the graph counts them (splitAtJunctions).
  const uses = new Map<string, Set<number>>();
  lines.forEach((line, i) => {
    for (let k = 0; k < line.coords.length; k += 2) {
      const key = vertexKey(line.coords[k], line.coords[k + 1]);
      const at = uses.get(key);
      if (at) at.add(i);
      else uses.set(key, new Set([i]));
    }
  });
  const keyOf = (e: SeamEnd) => vertexKey(...endPoint(lines[e.line], e.atStart));

  /** The end each joined end goes on into; the place two ends that stay apart share. */
  const joined = new Map<SeamEnd, SeamEnd>();
  const moved = new Map<SeamEnd, Point>();
  for (const [a, b] of partnerOf) {
    const isDone = joined.has(a) || moved.has(b) || moved.has(a);
    if (isDone || partnerOf.get(b) !== a) continue;
    const at = new Set([...uses.get(keyOf(a))!, ...uses.get(keyOf(b))!]);
    const isJunction = [...at].some((i) => i !== a.line && i !== b.line);
    if (!isJunction && isSameStreet(lines[a.line], lines[b.line])) {
      joined.set(a, b);
      joined.set(b, a);
      continue;
    }
    // The end that other lines meet keeps its place.
    const isBShared = [...uses.get(keyOf(b))!].some((i) => i !== a.line && i !== b.line);
    if (isBShared) moved.set(a, endPoint(lines[b.line], b.atStart));
    else moved.set(b, endPoint(lines[a.line], a.atStart));
  }

  const endAt = new Map(ends.map((e) => [`${e.line}/${e.atStart}`, e]));
  const coordsOf = (i: number): number[] => {
    const coords = [...lines[i].coords];
    const start = moved.get(endAt.get(`${i}/true`)!);
    const end = moved.get(endAt.get(`${i}/false`)!);
    if (start) coords.splice(0, 2, ...start);
    if (end) coords.splice(-2, 2, ...end);
    return coords;
  };

  const out: RoadLine[] = [];
  const isUsed = new Set<number>();
  /** The line that starts with line `i` read from its start (or its end), through its joined ends. */
  const follow = (i: number, fromStart: boolean): RoadLine => {
    let coords: number[] = [];
    let at = i;
    let isForward = fromStart;
    for (;;) {
      isUsed.add(at);
      const next = isForward ? coordsOf(at) : reversed(coordsOf(at));
      coords = coords.length === 0 ? next : joinedAt(coords, next);
      const leaving = endAt.get(`${at}/${!isForward}`);
      const into = leaving && joined.get(leaving);
      if (!into || isUsed.has(into.line)) break;
      at = into.line;
      isForward = into.atStart;
    }
    return { ...lines[i], coords };
  };
  const isJoined = (i: number, atStart: boolean) => {
    const end = endAt.get(`${i}/${atStart}`);
    return end !== undefined && joined.has(end);
  };
  // From the open ends first; what is left are rings, which start anywhere.
  for (const isRing of [false, true])
    lines.forEach((line, i) => {
      if (isUsed.has(i)) return;
      const [start, end] = [isJoined(i, true), isJoined(i, false)];
      if (start && end && !isRing) return;
      const isAlone =
        !start && !end && !moved.has(endAt.get(`${i}/true`)!) && !moved.has(endAt.get(`${i}/false`)!);
      if (isAlone) {
        isUsed.add(i);
        out.push(line);
        return;
      }
      out.push(follow(i, !start || isRing));
    });
  return out;
}

const endPoint = (line: RoadLine, atStart: boolean): [number, number] => {
  const i = atStart ? 0 : line.coords.length - 2;
  return [line.coords[i], line.coords[i + 1]];
};

/** The ends of a line that lie on a z16 tile edge. */
function seamEndsOf(line: RoadLine, index: number): SeamEnd[] {
  const n = line.coords.length / 2;
  const at = (k: number): Point => [
    lonToTileX(line.coords[k * 2], ZOOM),
    latToTileY(line.coords[k * 2 + 1], ZOOM),
  ];
  return [true, false].flatMap((atStart) => {
    const [x, y] = at(atStart ? 0 : n - 1);
    if (!isWhole(x) && !isWhole(y)) return [];
    const [bx, by] = at(atStart ? 1 : n - 2);
    // The tile the line's last piece is in; one along an edge is the tile's whose near edge it is.
    const tile = `${Math.floor((x + bx) / 2 + TILE_EPS)}/${Math.floor((y + by) / 2 + TILE_EPS)}`;
    return [{ line: index, atStart, x, y, tile }];
  });
}

/** Each end's nearest end of another tile on the same edge, within SEAM_REACH_M. */
function nearestAcross(ends: readonly SeamEnd[]): Map<SeamEnd, SeamEnd> {
  const byEdge = new Map<string, SeamEnd[]>();
  const edgesOf = (e: SeamEnd) => [
    ...(isWhole(e.x) ? [`x${Math.round(e.x)}`] : []),
    ...(isWhole(e.y) ? [`y${Math.round(e.y)}`] : []),
  ];
  for (const e of ends)
    for (const edge of edgesOf(e)) {
      const list = byEdge.get(edge);
      if (list) list.push(e);
      else byEdge.set(edge, [e]);
    }
  const out = new Map<SeamEnd, SeamEnd>();
  for (const e of ends) {
    // Web Mercator: a tile is cos(latitude) = 1 / cosh(y) of its size at the equator.
    const metres = TILE_M / Math.cosh(Math.PI * (1 - (2 * e.y) / 2 ** ZOOM));
    let best = SEAM_REACH_M;
    for (const other of edgesOf(e).flatMap((edge) => byEdge.get(edge)!)) {
      if (other.tile === e.tile) continue;
      const gap = Math.hypot(other.x - e.x, other.y - e.y) * metres;
      if (gap >= best) continue;
      best = gap;
      out.set(e, other);
    }
  }
  return out;
}

function reversed(coords: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = coords.length - 2; i >= 0; i -= 2) out.push(coords[i], coords[i + 1]);
  return out;
}

/** `a` then `b`, which starts where `a` ends (to the reach): one point there, or none on a straight. */
function joinedAt(a: readonly number[], b: readonly number[]): number[] {
  const [px, py] = a.slice(-4, -2);
  const [cx, cy] = a.slice(-2);
  const [nx, ny] = b.slice(2, 4);
  const degM = 111_320;
  const kx = degM * Math.cos((cy * Math.PI) / 180);
  const [ux, uy] = [(nx - px) * kx, (ny - py) * degM];
  const length = Math.hypot(ux, uy);
  const off = length === 0 ? Infinity : Math.abs(ux * (cy - py) * degM - uy * (cx - px) * kx) / length;
  // A cut within the bend but beyond the piece's ends is a turn back, not a straight.
  const isCut = off <= SEAM_BEND_M && (cx - px) * kx * ux + (cy - py) * degM * uy > 0;
  return isCut ? [...a.slice(0, -2), ...b.slice(2)] : [...a, ...b.slice(2)];
}
