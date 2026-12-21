/**
 * The 踏切 (level crossings) of the play regions, as scripts/level-crossings.ts extracts them from
 * OpenStreetMap and the game reads them (public/data/level-crossings.json, one row per line).
 *
 * How (pure, shared by the pipeline and the tests): the nodes tagged railway=level_crossing (a road
 * over the rails; railway=crossing is a footpath's and is only counted) are grouped per crossing:
 * nodes on one road way within CLUSTER_M of each other are one 踏切, whatever number of tracks it
 * has (OSM draws a double track as two ways, each crossing the road at its own node), and so are
 * nodes on two road ways within PAIR_M that run within PAIR_DEG of each other: a road split between
 * the tracks, or the two carriageways of a divided road (OSM draws them as two one-way ways 6–12 m
 * apart; the game's GSI centreline is often one line between them). Each track keeps its own short
 * centreline through its node (TRACK_REACH_M either way along the railway way), so the game draws
 * the rails where they are and at the angle they cross. Tram-only crossings (railway=tram, 都電荒川線)
 * are left out: the tram runs on its own way and its crossings are not the railway kind the rules
 * are written for. light_rail (東急世田谷線) is kept: where its crossings are run by a road traffic
 * signal (若林, 環七), the game's signal stands there and the crossing takes no stop of its own
 * (trafficControl.ts buildRailCrossings).
 *
 * What is kept of the tags: crossing:barrier (遮断機), crossing:light (警報灯), crossing:bell (警報音),
 * crossing:supervision / supervised (踏切保安係). Not the railway's operator or name: the game draws
 * no names, and the rows carry only what the drawing and the rules use.
 */

/** A track through a crossing: [lonA, latA, lonB, latB], TRACK_REACH_M either side of its node. */
export type CrossingTrack = {
  line: [number, number, number, number];
  /** railway=* of the way: rail, light_rail, narrow_gauge, subway… */
  railway: string;
  /** Tracks the way stands for (OSM tracks=*, 1 when untagged). */
  count: number;
  /** Gauge in mm (OSM gauge=*), null when untagged. */
  gauge: number | null;
  /** OSM electrified=* (contact_line, rail, no…), null when untagged. */
  electrified: string | null;
};

/** One 踏切 as the game reads it. */
export type LevelCrossingRow = {
  /** `node/<smallest node id of the crossing>`. */
  id: string;
  /** Middle of its nodes, [lon, lat], 6 decimals. */
  at: [number, number];
  /** The road through it: [lonA, latA, lonB, latB], ROAD_REACH_M either side of the middle. */
  road: [number, number, number, number];
  /** highway=* of the road way. */
  highway: string;
  /** crossing:barrier as tagged (full, half, double_half, yes, no), null when untagged. */
  barrier: string | null;
  /** crossing:light (警報灯): true / false, null when untagged. */
  light: boolean | null;
  /** crossing:bell (警報音): true / false, null when untagged. */
  bell: boolean | null;
  /** crossing:supervision / supervised (attendant, yes, no…), null when untagged. */
  supervision: string | null;
  tracks: CrossingTrack[];
};

export type LevelCrossingFile = {
  source: string;
  extract: string | null;
  regions?: Record<string, unknown>;
  items: LevelCrossingRow[];
};

/** Nodes of one crossing are this close (m) along the same road way. */
export const CLUSTER_M = 30;
/** Nodes on two road ways this close (m)… */
export const PAIR_M = 15;
/** …whose ways run within this many degrees of each other are one crossing too. */
export const PAIR_DEG = 25;
/** How far (m) a track's line runs either side of its node. */
export const TRACK_REACH_M = 15;
/** How far (m) the road's line runs either side of the crossing's middle. */
export const ROAD_REACH_M = 12;

/** The railway=* values whose crossings are kept (a tram's are counted apart). */
export const RAILWAYS: ReadonlySet<string> = new Set([
  "rail",
  "light_rail",
  "narrow_gauge",
  "subway",
  "preserved",
  "tram",
]);

export type OsmLikeNode = { id: number; lat: number; lon: number; tags: Record<string, string> };
export type OsmLikeWay = { id: number; refs: number[]; tags: Record<string, string> };

const M_PER_DEG_LAT = 110_950;
const M_PER_DEG_LON = 90_400;
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** yes / no tags as booleans (null when untagged or anything else). */
export function yesNo(v: string | undefined): boolean | null {
  if (v === "yes") return true;
  if (v === "no") return false;
  return null;
}

/** OSM gauge=* in mm (the first of several, "1067;1435"), null when untagged or unreadable. */
export function gaugeOf(v: string | undefined): number | null {
  const n = Number.parseInt((v ?? "").split(";")[0], 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * The 踏切 kind the drawing and the rules use, from the tags (鉄道に関する技術上の基準を定める省令の
 * 解釈基準 の種別): 第1種 has 遮断機 and 警報機 (or a 踏切保安係), 第3種 the 警報機 only, 第4種
 * neither. Untagged barriers count as there (LEVEL_CROSSING.defaultBarrier): most crossings of the
 * lines in these regions are 第1種. A 警報機 is assumed with a barrier and wherever crossing:light is
 * not "no".
 */
export function crossingClass(row: Pick<LevelCrossingRow, "barrier" | "light" | "supervision">): 1 | 3 | 4 {
  const hasBarrier = row.barrier === null || row.barrier !== "no";
  const isSupervised = row.supervision !== null && row.supervision !== "no";
  if (hasBarrier || isSupervised) return 1;
  const hasLight = row.light !== false;
  return hasLight ? 3 : 4;
}

/** Point `d` metres along a polyline of node ids from index `i` (negative: backwards), [lon, lat]. */
function along(
  refs: readonly number[],
  i: number,
  d: number,
  coords: ReadonlyMap<number, [number, number]>,
): [number, number] | null {
  const step = d < 0 ? -1 : 1;
  let left = Math.abs(d);
  let here = coords.get(refs[i]);
  if (!here) return null;
  let last: [number, number] | null = null;
  for (let k = i + step; k >= 0 && k < refs.length; k += step) {
    const next = coords.get(refs[k]);
    if (!next) return null;
    const dx = (next[0] - here[0]) * M_PER_DEG_LON;
    const dz = (next[1] - here[1]) * M_PER_DEG_LAT;
    const len = Math.hypot(dx, dz);
    if (len >= left) {
      const t = left / len;
      return [here[0] + (next[0] - here[0]) * t, here[1] + (next[1] - here[1]) * t];
    }
    left -= len;
    if (len > 0) last = [dx / len, dz / len];
    here = next;
  }
  // The way ends before: on straight along its last piece. Why not stop at its end: a way split at
  // the crossing (the next way joins there) would give a line that ends at the node.
  if (!last) {
    // No piece this way at all: the other way's first piece, backwards.
    const back = coords.get(refs[i - step]);
    if (!back) return null;
    const dx = (here[0] - back[0]) * M_PER_DEG_LON;
    const dz = (here[1] - back[1]) * M_PER_DEG_LAT;
    const len = Math.hypot(dx, dz);
    if (len === 0) return null;
    last = [dx / len, dz / len];
  }
  return [here[0] + (last[0] * left) / M_PER_DEG_LON, here[1] + (last[1] * left) / M_PER_DEG_LAT];
}

/** The line [lonA, latA, lonB, latB] `reach` m either side of node index `i` along the way. */
function lineThrough(
  refs: readonly number[],
  i: number,
  reach: number,
  coords: ReadonlyMap<number, [number, number]>,
): [number, number, number, number] | null {
  const a = along(refs, i, -reach, coords);
  const b = along(refs, i, reach, coords);
  if (!a || !b) return null;
  const isPoint = a[0] === b[0] && a[1] === b[1];
  if (isPoint) return null;
  return [round6(a[0]), round6(a[1]), round6(b[0]), round6(b[1])];
}

/** Unit direction (east, north) of a line. */
function directionOf(line: readonly number[]): [number, number] {
  const dx = (line[2] - line[0]) * M_PER_DEG_LON;
  const dz = (line[3] - line[1]) * M_PER_DEG_LAT;
  const len = Math.hypot(dx, dz) || 1;
  return [dx / len, dz / len];
}

export type CrossingCounts = {
  /** railway=level_crossing nodes in the boxes. */
  nodes: number;
  /** railway=crossing nodes (footpaths), not kept. */
  footCrossings: number;
  /** Nodes on no railway way of RAILWAYS. */
  noRailway: number;
  /** Nodes on no highway way. */
  noRoad: number;
  /** Nodes whose railways are all trams. */
  tram: number;
  /** Crossings written. */
  crossings: number;
  /** Tracks in them (a way of tracks=2 counts 2). */
  tracks: number;
};

/**
 * The crossings of `nodes` (railway=level_crossing) on `railWays` and `roadWays` (the ways through
 * them; coordinates of their nodes in `coords`). Sorted by id.
 */
export function buildCrossings(
  nodes: readonly OsmLikeNode[],
  railWays: readonly OsmLikeWay[],
  roadWays: readonly OsmLikeWay[],
  coords: ReadonlyMap<number, [number, number]>,
): { rows: LevelCrossingRow[]; counts: Omit<CrossingCounts, "footCrossings"> } {
  const counts = { nodes: nodes.length, noRailway: 0, noRoad: 0, tram: 0, crossings: 0, tracks: 0 };
  const railsAt = new Map<number, OsmLikeWay[]>();
  const roadsAt = new Map<number, OsmLikeWay[]>();
  const ids = new Set(nodes.map((n) => n.id));
  for (const w of railWays)
    for (const r of w.refs) if (ids.has(r)) railsAt.set(r, [...(railsAt.get(r) ?? []), w]);
  for (const w of roadWays)
    for (const r of w.refs) if (ids.has(r)) roadsAt.set(r, [...(roadsAt.get(r) ?? []), w]);
  const kept: OsmLikeNode[] = [];
  for (const n of nodes) {
    const rails = railsAt.get(n.id) ?? [];
    const roads = roadsAt.get(n.id) ?? [];
    if (rails.length === 0) counts.noRailway++;
    else if (roads.length === 0) counts.noRoad++;
    else if (rails.every((w) => w.tags.railway === "tram")) counts.tram++;
    else kept.push(n);
  }
  // Union the nodes on one road way within CLUSTER_M (the tracks of one 踏切).
  const parent = new Map<number, number>(kept.map((n) => [n.id, n.id]));
  const find = (id: number): number => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r) as number;
    parent.set(id, r);
    return r;
  };
  const byId = new Map(kept.map((n) => [n.id, n]));
  const metres = (a: OsmLikeNode, b: OsmLikeNode) =>
    Math.hypot((a.lon - b.lon) * M_PER_DEG_LON, (a.lat - b.lat) * M_PER_DEG_LAT);
  for (const w of roadWays) {
    const on = w.refs.filter((r) => byId.has(r));
    for (let i = 0; i < on.length; i++)
      for (let k = i + 1; k < on.length; k++) {
        const a = byId.get(on[i]) as OsmLikeNode;
        const b = byId.get(on[k]) as OsmLikeNode;
        if (metres(a, b) <= CLUSTER_M) parent.set(find(a.id), find(b.id));
      }
  }
  // Nodes on two parallel road ways close by: a road split between the tracks, a divided road.
  const roadDir = new Map<number, [number, number]>();
  for (const n of kept) {
    const way = (roadsAt.get(n.id) as OsmLikeWay[])[0];
    const line = lineThrough(way.refs, way.refs.indexOf(n.id), ROAD_REACH_M, coords);
    if (line) roadDir.set(n.id, directionOf(line));
  }
  const cosPair = Math.cos((PAIR_DEG * Math.PI) / 180);
  const sorted = kept.toSorted((a, b) => a.lat - b.lat);
  const pairLat = PAIR_M / M_PER_DEG_LAT;
  for (let i = 0; i < sorted.length; i++)
    for (let k = i + 1; k < sorted.length && sorted[k].lat - sorted[i].lat <= pairLat; k++) {
      const a = sorted[i];
      const b = sorted[k];
      if (metres(a, b) > PAIR_M) continue;
      const da = roadDir.get(a.id);
      const db = roadDir.get(b.id);
      const isParallel =
        da !== undefined && db !== undefined && Math.abs(da[0] * db[0] + da[1] * db[1]) > cosPair;
      if (isParallel) parent.set(find(a.id), find(b.id));
    }
  const groups = new Map<number, OsmLikeNode[]>();
  for (const n of kept) groups.set(find(n.id), [...(groups.get(find(n.id)) ?? []), n]);
  const rows: LevelCrossingRow[] = [];
  for (const members of groups.values()) {
    members.sort((a, b) => a.id - b.id);
    const lon = members.reduce((s, n) => s + n.lon, 0) / members.length;
    const lat = members.reduce((s, n) => s + n.lat, 0) / members.length;
    // The road: the first node's road way (the widest class first would need a ranking the game does
    // not use: it snaps to its own streets by place and direction).
    const first = members[0];
    const roadWay = (roadsAt.get(first.id) as OsmLikeWay[])[0];
    const road = lineThrough(roadWay.refs, roadWay.refs.indexOf(first.id), ROAD_REACH_M, coords);
    if (!road) continue;
    // Shift the road's line onto the middle of the members (it was through the first node).
    const [ex, ez] = directionOf(road);
    const offE = (lon - first.lon) * M_PER_DEG_LON;
    const offN = (lat - first.lat) * M_PER_DEG_LAT;
    const t = offE * ex + offN * ez;
    const shift = [(ex * t) / M_PER_DEG_LON, (ez * t) / M_PER_DEG_LAT];
    const roadLine: [number, number, number, number] = [
      round6(road[0] + shift[0]),
      round6(road[1] + shift[1]),
      round6(road[2] + shift[0]),
      round6(road[3] + shift[1]),
    ];
    const tracks: CrossingTrack[] = [];
    for (const n of members) {
      const seen: Array<[number, number]> = [];
      for (const w of railsAt.get(n.id) ?? []) {
        if (w.tags.railway === "tram") continue;
        const line = lineThrough(w.refs, w.refs.indexOf(n.id), TRACK_REACH_M, coords);
        if (!line) continue;
        // A way split at the node gives the same track twice (two ways, one direction).
        const [dx, dz] = directionOf(line);
        const isSame = seen.some(([sx, sz]) => Math.abs(sx * dx + sz * dz) > Math.cos((10 * Math.PI) / 180));
        if (isSame) continue;
        seen.push([dx, dz]);
        const count = Math.max(1, Number.parseInt(w.tags.tracks ?? "1", 10) || 1);
        tracks.push({
          line,
          railway: w.tags.railway,
          count,
          gauge: gaugeOf(w.tags.gauge),
          electrified: w.tags.electrified ?? null,
        });
      }
    }
    if (tracks.length === 0) continue;
    const tag = (k: string) => members.map((n) => n.tags[k]).find((v) => v !== undefined);
    rows.push({
      id: `node/${first.id}`,
      at: [round6(lon), round6(lat)],
      road: roadLine,
      highway: roadWay.tags.highway ?? "road",
      barrier: tag("crossing:barrier") ?? null,
      light: yesNo(tag("crossing:light")),
      bell: yesNo(tag("crossing:bell")),
      supervision: tag("crossing:supervision") ?? tag("supervised") ?? null,
      tracks,
    });
    counts.crossings++;
    counts.tracks += tracks.reduce((s, tr) => s + tr.count, 0);
  }
  rows.sort(compareCrossings);
  return { rows, counts };
}

/** The file's order: by id, numerically. */
export const compareCrossings = (a: LevelCrossingRow, b: LevelCrossingRow) =>
  a.id.localeCompare(b.id, "en", { numeric: true });

/**
 * public/data/level-crossings.json's rows, or [] when it is missing or malformed (no crossing is
 * placed). Checked loosely: a row needs its id, middle, road line and tracks.
 */
export async function loadLevelCrossings(): Promise<LevelCrossingRow[]> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/level-crossings.json`);
    if (!res.ok) return [];
    const file = (await res.json()) as Partial<LevelCrossingFile>;
    const items = Array.isArray(file.items) ? file.items : [];
    return items.filter(
      (r) =>
        typeof r?.id === "string" && r.at?.length === 2 && r.road?.length === 4 && Array.isArray(r.tracks),
    );
  } catch (error) {
    const { warn } = await import("../log");
    warn("data_load_failed", { file: "level-crossings.json", error: String(error) });
    return [];
  }
}
