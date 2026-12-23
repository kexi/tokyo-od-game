import type { FarRoad, FarRoadSection } from "./farLightsData";
import { SECONDARY_LANES } from "./farLightsAssumptions";
import type { RouteTile } from "./guidePlan";
import { isDirectionOnly, ROAD_LANES_COLUMN } from "./roadLanesData";

/**
 * The roads of farLightsData.ts from the route and lane tiles: pure functions for the writer
 * (scripts/far-roads.ts) and its tests. Both tile sets keep each OSM way's own points, so a way is
 * found in the other by its coordinates.
 */

/** Ways whose lanes are not tagged are bridged only when this short (m) and between two that are. */
export const GAP_FILL_M = 150;
/** Turning more than this at a joint (degrees), a way is another road. */
const JOINT_MAX_DEG = 50;
/** A road shorter than this (m) has no room for a stream of lights. */
const SHORTEST_ROAD_M = 100;
/** How far a thinned line may leave the OSM one (m). */
const THIN_M = 2.5;

type Way = { cls: number; name: string; coords: number[]; metres: number };
type LanedWay = Way & { oneway: boolean; forward: number; backward: number; layer: number };

export type FarRoadCounts = {
  /** Kilometres of the routes' ways of the classes taken, the 都道 of one lane each way left out. */
  routesKm: number;
  /** Left out: no lanes tagged (or in a tunnel, which the lane tiles leave out), and too long to bridge. */
  untaggedKm: number;
  /** Bridged between two laned ways (GAP_FILL_M). */
  bridgedKm: number;
  roads: number;
  roadsKm: number;
  laneKm: number;
};

const metresPer = (lat: number) => ({
  lon: 111_320 * Math.cos((lat * Math.PI) / 180),
  lat: 110_950,
});

export function lineMetres(c: number[]): number {
  const m = metresPer(c[1]);
  let sum = 0;
  for (let i = 2; i < c.length; i += 2)
    sum += Math.hypot((c[i] - c[i - 2]) * m.lon, (c[i + 1] - c[i - 1]) * m.lat);
  return sum;
}

const reversed = (c: number[]): number[] => {
  const out: number[] = [];
  for (let i = c.length - 2; i >= 0; i -= 2) out.push(c[i], c[i + 1]);
  return out;
};
const startOf = (c: number[]) => `${c[0]},${c[1]}`;
const endOf = (c: number[]) => `${c[c.length - 2]},${c[c.length - 1]}`;

/** Degrees turned from the end of `a` into the start of `b`. */
function turnInto(a: number[], b: number[]): number {
  const m = metresPer(a[1]);
  const n = a.length;
  const ax = (a[n - 2] - a[n - 4]) * m.lon;
  const ay = (a[n - 1] - a[n - 3]) * m.lat;
  const bx = (b[2] - b[0]) * m.lon;
  const by = (b[3] - b[1]) * m.lat;
  return (Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * 180) / Math.PI;
}

/** A way driven the other way: its points and lanes swapped (a two-way road only). */
const turned = (w: LanedWay): LanedWay => ({
  ...w,
  coords: reversed(w.coords),
  forward: w.backward,
  backward: w.forward,
});

/** The ways of the classes taken, with their lanes; and those without any, apart. */
function joinLanes(routes: RouteTile[], lanes: number[][][]): { laned: LanedWay[]; bare: Way[] } {
  const C = ROAD_LANES_COLUMN;
  const laneOf = new Map<string, number[]>();
  for (const tile of lanes)
    for (const row of tile) if (!isDirectionOnly(row)) laneOf.set(row.slice(C.coords).join(), row);
  const seen = new Set<string>();
  const laned: LanedWay[] = [];
  const bare: Way[] = [];
  for (const tile of routes)
    for (const row of tile.roads) {
      const [cls, , name] = row;
      const coords = row.slice(4) as number[];
      const key = coords.join();
      // A way crossing a tile edge is stored in every tile it touches.
      const isTaken = cls > 2 || seen.has(key);
      if (isTaken) continue;
      seen.add(key);
      const way: Way = { cls, name, coords, metres: lineMetres(coords) };
      const lane = laneOf.get(key);
      if (!lane) {
        bare.push(way);
        continue;
      }
      const oneway = lane[C.oneway] === 1;
      // 0: the lanes are not mapped (only the width is): one each way.
      const forward = Math.max(1, lane[C.forward]);
      const backward = oneway ? 0 : Math.max(1, lane[C.backward]);
      const isSmall = cls === 2 && Math.max(forward, backward) < SECONDARY_LANES.value;
      if (isSmall) continue;
      laned.push({ ...way, oneway, forward, backward, layer: lane[C.layer] });
    }
  return { laned, bare };
}

/**
 * The short ways without lanes between two laned ones of the same kind, as those before them.
 * Why not every such way: the lane tiles leave tunnels out without a word (scripts/roadLanes.ts), so
 * a long one may be 国道357 under the harbour, and lights would run over the water there.
 */
function bridge(laned: LanedWay[], bare: Way[]): LanedWay[] {
  const ends = new Map<string, LanedWay[]>();
  const starts = new Map<string, LanedWay[]>();
  const add = (map: Map<string, LanedWay[]>, key: string, w: LanedWay) =>
    map.set(key, [...(map.get(key) ?? []), w]);
  for (const w of laned) {
    add(ends, endOf(w.coords), w);
    add(starts, startOf(w.coords), w);
    if (w.oneway) continue;
    add(ends, startOf(w.coords), turned(w));
    add(starts, endOf(w.coords), turned(w));
  }
  const out: LanedWay[] = [];
  for (const w of bare) {
    if (w.metres > GAP_FILL_M) continue;
    const before = (ends.get(startOf(w.coords)) ?? []).find((b) => b.cls === w.cls);
    const after = (starts.get(endOf(w.coords)) ?? []).find(
      (a) => a.cls === w.cls && a.oneway === before?.oneway,
    );
    const isBetween = before !== undefined && after !== undefined;
    if (!isBetween) continue;
    const { oneway, forward, backward, layer } = before;
    out.push({ ...w, oneway, forward, backward, layer });
  }
  return out;
}

/** Ways joined end to end into roads, the straightest way on at each joint, the same name first. */
function chain(ways: LanedWay[]): LanedWay[][] {
  const at = new Map<string, LanedWay[]>();
  for (const w of ways)
    for (const key of [startOf(w.coords), endOf(w.coords)]) at.set(key, [...(at.get(key) ?? []), w]);
  const used = new Set<LanedWay>();
  /** The way on from the end of `from`, turned to run on from it. */
  const onward = (from: LanedWay): LanedWay | null => {
    const joint = endOf(from.coords);
    // A one-way road walked back from its start (turned) has its lanes on the `backward` side.
    const isAgainst = from.oneway && from.forward === 0;
    let best: { way: LanedWay; source: LanedWay; score: number } | null = null;
    for (const source of at.get(joint) ?? []) {
      const isOther = used.has(source) || source.cls !== from.cls || source.oneway !== from.oneway;
      if (isOther) continue;
      const canRunOn = startOf(source.coords) === joint && !isAgainst;
      const canRunBack = endOf(source.coords) === joint && (!from.oneway || isAgainst);
      const options = [...(canRunOn ? [source] : []), ...(canRunBack ? [turned(source)] : [])];
      for (const way of options) {
        const angle = turnInto(from.coords, way.coords);
        if (angle > JOINT_MAX_DEG) continue;
        const score = angle + (source.name === from.name ? 0 : JOINT_MAX_DEG);
        if (best === null || score < best.score) best = { way, source, score };
      }
    }
    if (best) used.add(best.source);
    return best?.way ?? null;
  };
  const walk = (from: LanedWay): LanedWay[] => {
    const out: LanedWay[] = [];
    for (let w = onward(from); w; w = onward(w)) out.push(w);
    return out;
  };
  const roads: LanedWay[][] = [];
  for (const seed of ways.toSorted((a, b) => b.metres - a.metres)) {
    if (used.has(seed)) continue;
    used.add(seed);
    const ahead = walk(seed);
    const behind = walk(turned(seed)).toReversed().map(turned);
    roads.push([...behind, seed, ...ahead]);
  }
  return roads;
}

/** Indices of the points kept (Douglas–Peucker at THIN_M), both ends always. */
function thinned(c: number[], from: number, to: number): number[] {
  const m = metresPer(c[1]);
  const x = (i: number) => c[i * 2] * m.lon;
  const y = (i: number) => c[i * 2 + 1] * m.lat;
  const dx = x(to) - x(from);
  const dy = y(to) - y(from);
  const len = Math.hypot(dx, dy);
  let far = -1;
  let most = THIN_M;
  for (let i = from + 1; i < to; i++) {
    const px = x(i) - x(from);
    const py = y(i) - y(from);
    const off = len < 1e-6 ? Math.hypot(px, py) : Math.abs(px * dy - py * dx) / len;
    if (off <= most) continue;
    most = off;
    far = i;
  }
  if (far < 0) return [from, to];
  return [...thinned(c, from, far), ...thinned(c, far, to).slice(1)];
}

/** One road from its ways: the points thinned, a section wherever the lanes or the layer change. */
function roadOf(ways: LanedWay[]): FarRoad {
  const coords: number[] = [ways[0].coords[0], ways[0].coords[1]];
  const sections: FarRoadSection[] = [];
  let run: number[] = [...ways[0].coords];
  let current = ways[0];
  const flush = () => {
    const kept = thinned(run, 0, run.length / 2 - 1);
    sections.push({
      at: coords.length / 2 - 1,
      forward: current.forward,
      backward: current.backward,
      layer: current.layer,
    });
    for (const i of kept.slice(1)) coords.push(run[i * 2], run[i * 2 + 1]);
  };
  for (const w of ways.slice(1)) {
    const isSame =
      w.forward === current.forward && w.backward === current.backward && w.layer === current.layer;
    if (isSame) {
      run.push(...w.coords.slice(2));
      continue;
    }
    flush();
    run = [...w.coords];
    current = w;
  }
  flush();
  return { cls: ways[0].cls, oneway: ways[0].oneway, coords, sections };
}

export function buildFarRoads(
  routes: RouteTile[],
  lanes: number[][][],
): { roads: FarRoad[]; counts: FarRoadCounts } {
  const { laned, bare } = joinLanes(routes, lanes);
  const bridged = bridge(laned, bare);
  const chains = chain([...laned, ...bridged]).filter(
    (ways) => ways.reduce((sum, w) => sum + w.metres, 0) >= SHORTEST_ROAD_M,
  );
  // By place, not by the order the ways were met: the file then changes only where the data does.
  const roads = chains
    .map(roadOf)
    .toSorted((a, b) => a.coords[0] - b.coords[0] || a.coords[1] - b.coords[1] || a.cls - b.cls);
  const km = (ways: Way[]) => Math.round(ways.reduce((sum, w) => sum + w.metres, 0) / 1000);
  const bareKm = km(bare);
  const bridgedKm = km(bridged);
  return {
    roads,
    counts: {
      routesKm: km([...laned, ...bare]),
      untaggedKm: bareKm - bridgedKm,
      bridgedKm,
      roads: roads.length,
      roadsKm: km(chains.flat()),
      laneKm: Math.round(
        chains.flat().reduce((sum, w) => sum + (w.metres * (w.forward + w.backward)) / 1000, 0),
      ),
    },
  };
}
