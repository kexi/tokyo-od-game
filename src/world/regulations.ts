import { Vector3 } from "../gpu";
import { displayPlace } from "../game/roadNames";
import type { LocalFrame } from "../geo/frame";
import { latToTileY, lonToTileX } from "../geo/tiles";
import { warn, type LogFields } from "../log";
import { anchors, M_LAT, M_LON, reversed } from "./anchors";
import { leftOf, type RoadGraph, type Segment } from "./roads";
import { CLOSURE, MAX_CLOSURE_AREA_KM2, readClosureRow, ringAreaKm2, type ClosureKind } from "./closures";
import { ALWAYS, inForce, readTime, timeNote, type GameClock, type RuleTime } from "./ruleTime";
import { auxPlatesFor, type AuxPlate } from "../signs/auxPlates";
import { SIGN } from "../signs/game";
import { SIGN_KERB } from "../signs/mountAssumptions";
import { isEnterable, takesJarticRules } from "./roadClass";
import { resolveSection, STREET, streetRoom, type LaneEvidence } from "./laneChange";
import { isDirectionOnly, ROAD_LANES_COLUMN } from "./roadLanesData";
import { OSM_ONEWAY_REACH, WHOLE_ROAD_81_REACH } from "./streetAssumptions";

/**
 * Traffic regulations for the area around the player, as tiled by scripts/regulations.ts:
 * JARTIC 交通規制情報 (one-way, 規制速度, 横断歩道, 停止線, 一時停止, sign posts, lane and
 * overtaking rules) and OpenStreetMap traffic signals. All coordinates are lon/lat; `applyRegulations` maps them onto a RoadGraph.
 */
export type RegulationData = {
  speed: number[][]; // [limit, lon0, lat0, …]
  speedZone: number[][]; // [limit, ring…]
  oneway: number[][]; // [TIME…, …coords in permitted travel order] (TIME: ruleTime.ts)
  crosswalk: number[][]; // [lon1, lat1, lon2, lat2] kerb to kerb
  stopLine: number[][]; // [lon, lat]
  stopSign: number[][]; // [lon, lat]
  sections: number[][]; // [code, bothWays, TIME…, …coords]: 115 駐車禁止, 65 駐停車禁止, 51 転回禁止, 61 徐行
  turns: number[][]; // 指定方向外進行禁止: [centreLon, centreLat, entryLon, entryLat, mask, TIME…]
  closures: number[][]; // 通行禁止: [shape (2 line, 3 area), kind (CLOSURE), TIME…, …coords]
  noOvertake: number[][]; // はみ出し禁止 sections: coords
  lanes: number[][]; // 車両通行帯: [lanes or 0, …coords]
  noLaneChange: number[][]; // 進路変更禁止 sections: coords
  laneArrows: number[][]; // 進行方向別通行区分 approaches: [lanes or 0, …coords]
  signals: number[][]; // [lon, lat]
  /** OSM: 交差点名 on signal nodes, [lon, lat, name, English name or ""]. */
  junctions: Array<[number, number, string, string]>;
  /** OSM: pedestrian bridge decks, [width or 0, deck coords, [stair coords from the deck down]…]. */
  footbridges: Array<[number, number[], number[][]]>;
  /** OSM: turn:lanes at junction approaches, [lon, lat, bearing°, "left;through|through|right"]. */
  turnlanes: Array<[number, number, number, string]>;
  /**
   * OSM: street lanes, [forward, backward (0 = not mapped), one-way 1/0, width dm (0 = none),
   * …coords in the forward order] (scripts/roadLanes.ts).
   */
  roadlanes: number[][];
};

/** A direction a lane may take at the junction (OSM turn:lanes vocabulary). */
export type LaneDirection = "left" | "slight_left" | "through" | "slight_right" | "right" | "reverse";
const LANE_DIRECTIONS = new Set<string>([
  "left",
  "slight_left",
  "through",
  "slight_right",
  "right",
  "reverse",
]);

/**
 * 進行方向別通行区分 (道路交通法 第35条第1項) at a junction approach: the directions allowed from
 * each lane, left lane first. From OSM turn:lanes where mapped; otherwise, where JARTIC lists the
 * regulation, the usual Tokyo pattern for the lane count (左折・直進 | 直進 … | 右折).
 */
export type LaneUse = {
  seg: Segment;
  dir: 1 | -1;
  node: number;
  lanes: LaneDirection[][];
  source: "osm" | "assumed";
};

/**
 * Sign types (codes in PlacedSign.type). The table lives with the sign definitions, which say which
 * 別表第一 number and face each type shows (src/signs/game.ts, src/signs/defs).
 */
export { SIGN } from "../signs/game";

const REG_ZOOM = 14;
const ROAD_ZOOM = 16; // RoadTiles covers the 3×3 z16 tiles around the player

const empty = (): RegulationData => ({
  speed: [],
  speedZone: [],
  oneway: [],
  crosswalk: [],
  stopLine: [],
  stopSign: [],
  sections: [],
  turns: [],
  closures: [],
  noOvertake: [],
  lanes: [],
  noLaneChange: [],
  laneArrows: [],
  signals: [],
  junctions: [],
  footbridges: [],
  turnlanes: [],
  roadlanes: [],
});

/**
 * regs/meta.json: the JARTIC edition of the 23 wards' tiles, and under `regions` that of each play
 * region built on its own (scripts/regionData.ts: 千葉市中央区 from 千葉県's file).
 */
export type RegulationMeta = {
  targetMonth: string;
  releaseDay: string;
  fetchedAt: string;
  url: string;
  regions?: Record<string, { targetMonth: string; releaseDay: string; fetchedAt: string }>;
};

export class RegulationTiles {
  private readonly base = `${import.meta.env.BASE_URL}data/`;
  private readonly index = new Map<string, Promise<Set<string>>>();
  private readonly cache = new Map<string, Promise<unknown>>();

  /** Regulations on the z14 tiles that overlap the road area around a point, de-duplicated. */
  async around(lat: number, lon: number): Promise<RegulationData> {
    const shift = 2 ** (ROAD_ZOOM - REG_ZOOM);
    const cx = Math.floor(lonToTileX(lon, ROAD_ZOOM));
    const cy = Math.floor(latToTileY(lat, ROAD_ZOOM));
    const keys = new Set<string>();
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        keys.add(`${Math.floor((cx + dx) / shift)}-${Math.floor((cy + dy) / shift)}`);
    const osmDirs = ["signals", "junctions", "footbridges", "turnlanes", "roadlanes"] as const;
    const [regIndex, ...osmIndex] = await Promise.all([
      this.tileIndex("regs"),
      ...osmDirs.map((d) => this.tileIndex(d)),
    ]);
    const out = empty();
    const seen = new Map<unknown[], Set<string>>();
    const add = (list: unknown[], items: unknown[]) => {
      const listed = seen.get(list) ?? new Set<string>();
      seen.set(list, listed);
      for (const item of items) {
        // Lines crossing a tile edge are stored in every tile they touch.
        const key = JSON.stringify(item);
        if (listed.has(key)) continue;
        listed.add(key);
        list.push(item);
      }
    };
    await Promise.all(
      [...keys].map(async (key) => {
        if (regIndex.has(key)) {
          const t = (await this.json(`regs/${key}.json`)) as Omit<
            RegulationData,
            "signals" | "junctions" | "footbridges" | "turnlanes" | "roadlanes"
          > | null;
          if (t) for (const k of Object.keys(t) as (keyof typeof t)[]) add(out[k], t[k]);
        }
        await Promise.all(
          osmDirs.map(async (dir, i) => {
            if (!osmIndex[i].has(key)) return;
            const items = (await this.json(`${dir}/${key}.json`)) as unknown[] | null;
            if (items) add(out[dir], items);
          }),
        );
      }),
    );
    return out;
  }

  /** JARTIC edition and download date, for the credit line the licence asks for. */
  async meta(): Promise<RegulationMeta | null> {
    return (await this.json("regs/meta.json")) as RegulationMeta | null;
  }

  private tileIndex(dir: string): Promise<Set<string>> {
    let p = this.index.get(dir);
    if (!p) {
      p = this.json(`${dir}/meta.json`).then((m) => new Set((m as { tiles?: string[] } | null)?.tiles ?? []));
      this.index.set(dir, p);
    }
    return p;
  }

  private json(path: string): Promise<unknown> {
    let p = this.cache.get(path);
    if (!p) {
      p = fetch(this.base + path)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json() as Promise<unknown>;
        })
        .catch((error: unknown) => {
          warn("regulation_tile_failed", { path, error: String(error) });
          this.cache.delete(path);
          return null;
        });
      this.cache.set(path, p);
    }
    return p;
  }
}

// ---------- matching onto the road graph ----------

type Piece<T> = { owner: T; ax: number; az: number; bx: number; bz: number };
type Hit<T> = { owner: T; dist: number; t: number; dx: number; dz: number; lateral: number };

/** Uniform grid over polyline pieces (local frame, metres) for nearest-line queries. */
export class LineGrid<T> {
  private readonly cells = new Map<string, Piece<T>[]>();

  constructor(private readonly size = 25) {}

  add(owner: T, pts: Vector3[]): void {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const piece: Piece<T> = { owner, ax: a.x, az: a.z, bx: b.x, bz: b.z };
      const x0 = Math.floor(Math.min(a.x, b.x) / this.size);
      const x1 = Math.floor(Math.max(a.x, b.x) / this.size);
      const z0 = Math.floor(Math.min(a.z, b.z) / this.size);
      const z1 = Math.floor(Math.max(a.z, b.z) / this.size);
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) {
          const key = `${x},${z}`;
          const list = this.cells.get(key);
          if (list) list.push(piece);
          else this.cells.set(key, [piece]);
        }
    }
  }

  /**
   * Nearest piece within maxDist (≤ grid size) whose direction passes `accept`. `lateral` is
   * positive when the point lies left of the piece's direction (x east, z south).
   */
  nearest(
    x: number,
    z: number,
    maxDist: number,
    accept?: (dx: number, dz: number) => boolean,
  ): Hit<T> | null {
    let best: Hit<T> | null = null;
    const cx = Math.floor(x / this.size);
    const cz = Math.floor(z / this.size);
    const seen = new Set<Piece<T>>();
    for (let gx = cx - 1; gx <= cx + 1; gx++)
      for (let gz = cz - 1; gz <= cz + 1; gz++) {
        for (const p of this.cells.get(`${gx},${gz}`) ?? []) {
          if (seen.has(p)) continue;
          seen.add(p);
          const ex = p.bx - p.ax;
          const ez = p.bz - p.az;
          const len = Math.hypot(ex, ez);
          if (len < 1e-3) continue;
          const dx = ex / len;
          const dz = ez / len;
          if (accept && !accept(dx, dz)) continue;
          const t = Math.min(len, Math.max(0, (x - p.ax) * dx + (z - p.az) * dz));
          const dist = Math.hypot(p.ax + dx * t - x, p.az + dz * t - z);
          if (dist > maxDist || (best && dist >= best.dist)) continue;
          const lateral = (x - p.ax) * dz - (z - p.az) * dx;
          best = { owner: p.owner, dist, t, dx, dz, lateral };
        }
      }
    return best;
  }
}

export type StopLine = {
  seg: Segment;
  dir: 1 | -1; // travel direction it applies to (AI convention: 1 = from → to)
  at: number; // distance along that travel direction
  pos: Vector3;
};
export type StopSign = { pos: Vector3; line: StopLine };
/** A sign post resolved onto the road edge, facing traffic that travels along `travel`. */
export type PlacedSign = {
  type: number;
  value: number;
  pos: Vector3; // foot of the post, left of the carriageway for that traffic
  travel: Vector3; // unit travel direction of the traffic it addresses
  seg: Segment;
  s: number; // along-distance on seg (coordinate order)
  dir: 1 | -1; // travel direction relative to seg coordinates
  /** 補助標識 under the plate (src/signs/auxPlates.ts), e.g. 502 ["7-8:30", "土・日・休日を除く"]. */
  aux?: AuxPlate[];
  /** 進行方向別通行区分: lanes from the left, e.g. [["left","through"],["right"]]. */
  lanes?: LaneDirection[][];
};
/** A crosswalk snapped onto a street: centred at `s`, spanning the carriageway. */
export type Crossing = { seg: Segment; s: number; pos: Vector3 };
/** 指定方向外進行禁止 at a junction node, for traffic arriving on `approach` in `dir`. */
export type TurnRule = {
  node: number;
  approach: Segment;
  dir: 1 | -1;
  mask: number;
  time: RuleTime;
};
export type AppliedRegulations = {
  crossings: Crossing[];
  signs: PlacedSign[];
  turnRules: TurnRule[];
  stopLines: StopLine[];
  stopSigns: StopSign[];
  signals: Vector3[];
  /** 交差点名 at signalled junctions (OSM), for the name plates on the signal arms. */
  junctionNames: Array<{ pos: Vector3; name: string; en: string }>;
  /** Footbridge decks and their stairs in the local frame (OSM). */
  footbridges: Array<{ width: number; deck: Vector3[]; stairs: Vector3[][] }>;
  /** 進行方向別通行区分 at junction approaches. */
  laneUse: LaneUse[];
  hasMarkings: boolean;
};

const toLocal = (frame: LocalFrame, coords: number[], from = 0): Vector3[] => {
  const pts: Vector3[] = [];
  for (let i = from; i + 1 < coords.length; i += 2) {
    const v = frame.toLocal(coords[i + 1], coords[i], frame.origin.h);
    v.y = 0;
    pts.push(v);
  }
  return pts;
};

// GSI centrelines and JARTIC lines are digitised independently; a few metres apart is normal.
const MATCH_DIST = 6;
const PARALLEL = Math.cos((25 * Math.PI) / 180);
/**
 * Where a segment is asked for its JARTIC lines (applyRegulations): at these shares of its length,
 * and at its middle alone below SHORT_SEGMENT_M. A rule holds where most of them find it.
 * Native City.cpp reads all three (native/StreetRules.cmake).
 */
export const SHORT_SEGMENT_M = 20;
export const SHORT_SEGMENT_FRACTIONS: readonly number[] = [0.5];
export const SEGMENT_FRACTIONS: readonly number[] = [0.2, 0.5, 0.8];
/** Lane-level sections may be digitised on either carriageway half: half the width and this (m). */
export const HALF_WIDTH_REACH_M = 2;
// 区域規制 cover the streets inside the ring, not the roads it runs along: JARTIC traces the ring on
// the bounding roads and never marks 面規制の外周道路有無 in Tokyo, which the spec uses to say a
// bounding road is included. A point counts as inside only this far from the ring.
const AREA_EDGE = 8;
/** JARTIC 81 普通自転車歩道通行可: read by pedestrians.ts (ridesOn), side and all. */
const BIKE_ON_PAVEMENT = 81;
/** 24 路線バス等優先通行帯 and 1112 路線バス等専用通行帯: lanes of one side (laneSectionMatcher). */
const LANE_SECTIONS: ReadonlySet<number> = new Set([24, 1112]);
/** Streets narrower than this have no pavement (sidewalks.ts NARROW: people walk the edge). */
const PAVED_FROM_WIDTH = 5.5;

/**
 * The side of its own coordinate order (+1 left, −1 right) a one-sided JARTIC section row
 * (r[1] === 0, 片側) covers. Measured on the data (2026-12-05): of the one-sided rows with a
 * one-sided row of the same code running the other way 5–40 m beside them, that row lay on the
 * coordinate order's right for 81 in 23 of 23, for 65 in 187 of 187 and for 115 in 159 of 160; and
 * within 4 m of a JARTIC one-way line, the one-sided 81 rows ran the way of travel in 17 of 17
 * (knowledge/road-markings-and-signs.md). JARTIC's specification is not at hand to say it.
 * The plates (signAnchors) and 81's pavements (pavementCyclingMatcher) both read sectionSides, so
 * a correction here moves the plates and the riders together.
 */
const ONE_SIDED_ROW_SIDE: 1 | -1 = 1;
const BOTH_SIDES: ReadonlyArray<1 | -1> = [1, -1];
const ONE_SIDE: ReadonlyArray<1 | -1> = [ONE_SIDED_ROW_SIDE];

/** The sides of its own coordinate order (+1 left, −1 right) a JARTIC section row covers. */
export function sectionSides(row: readonly number[]): ReadonlyArray<1 | -1> {
  const isBothWays = row[1] === 1;
  return isBothWays ? BOTH_SIDES : ONE_SIDE;
}

/** A sample point on a segment: where, the segment's way (unit, from → to), the reach of a section. */
type SectionSample = { x: number; z: number; dx: number; dz: number; wide: number; isPavedGround: boolean };
/** A section's vote at a sample: its hours, and whether it covers the left (+1) and right (−1) side. */
type SectionVote = { time: RuleTime; left: boolean; right: boolean };
/** The rows of one section code, and their vote at a sample point. */
type SectionMatcher = { add(row: number[]): void; vote(at: SectionSample): SectionVote | null };

/** A code's rows, any within the reach and parallel: a vote for the whole street, both sides. */
function sectionMatcher(frame: LocalFrame): SectionMatcher {
  const grid = new LineGrid<RuleTime>();
  return {
    add(row) {
      const { time, next } = readTime(row, 2);
      grid.add(time, toLocal(frame, row, next));
    },
    vote({ x, z, dx, dz, wide }) {
      const hit = grid.nearest(x, z, wide, (ex, ez) => Math.abs(ex * dx + ez * dz) > PARALLEL);
      return hit && { time: hit.owner, left: true, right: true };
    },
  };
}

/**
 * 81's rows, by side: a 両方向 row within the reach covers both pavements; a one-sided row running
 * along the segment covers the segment's side its own (sectionSides), one running against it the
 * other. Why each way asked apart: the nearest row alone missed the second of two one-sided rows
 * running opposite ways either side of a wide road, and took a pavement that is allowed away.
 * Only where no 81 row is within the reach does a 両方向 row as far as WHOLE_ROAD_81_REACH count, on
 * a ground street with pavements: JARTIC draws a divided road's 81 as one line over the middle.
 * Why not a one-sided row that far: it is drawn over its own carriageway, not over the middle.
 */
function pavementCyclingMatcher(frame: LocalFrame): SectionMatcher {
  return sidedMatcher(frame, true);
}

/**
 * A lane's rows (24 路線バス等優先通行帯, 1112 路線バス等専用通行帯), by side as 81's: a bus lane is the
 * leftmost lane of the traffic one way, so the rules need to know which way it covers (src/rules
 * busLane.ts). Why not the whole-road reach: a lane row is drawn over its own carriageway.
 */
function laneSectionMatcher(frame: LocalFrame): SectionMatcher {
  return sidedMatcher(frame, false);
}

function sidedMatcher(frame: LocalFrame, reachesWholeRoad: boolean): SectionMatcher {
  const bothWays = new LineGrid<RuleTime>();
  const oneSided = new LineGrid<{ time: RuleTime; side: 1 | -1 }>();
  return {
    add(row) {
      const { time, next } = readTime(row, 2);
      const pts = toLocal(frame, row, next);
      const sides = sectionSides(row);
      const isBothWays = sides.length === 2;
      if (isBothWays) bothWays.add(time, pts);
      else oneSided.add({ time, side: sides[0] }, pts);
    },
    vote({ x, z, dx, dz, wide, isPavedGround }) {
      const isParallel = (ex: number, ez: number) => Math.abs(ex * dx + ez * dz) > PARALLEL;
      const isAlong = (ex: number, ez: number) => ex * dx + ez * dz > PARALLEL;
      const isAgainst = (ex: number, ez: number) => ex * dx + ez * dz < -PARALLEL;
      const near = bothWays.nearest(x, z, wide, isParallel);
      const along = oneSided.nearest(x, z, wide, isAlong);
      const against = oneSided.nearest(x, z, wide, isAgainst);
      const isUnmatched = near === null && along === null && against === null;
      const takesWholeRoad = reachesWholeRoad && isUnmatched && isPavedGround;
      const reach = Math.max(wide, WHOLE_ROAD_81_REACH.value);
      const whole = takesWholeRoad ? bothWays.nearest(x, z, reach, isParallel) : near;
      const time = whole?.owner ?? along?.owner.time ?? against?.owner.time;
      if (time === undefined) return null;
      const covers = (side: 1 | -1) =>
        whole !== null || along?.owner.side === side || against?.owner.side === -side;
      return { time, left: covers(1), right: covers(-1) };
    },
  };
}

function insidePolygon(x: number, z: number, ring: Vector3[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    const crosses = a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function distanceToRing(x: number, z: number, ring: Vector3[]): number {
  let best = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1];
    const b = ring[i];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const len2 = ex * ex + ez * ez;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - a.x) * ex + (z - a.z) * ez) / len2)) : 0;
    best = Math.min(best, Math.hypot(a.x + ex * t - x, a.z + ez * t - z));
  }
  return best;
}

// Share of the streets that may carry a 通行禁止 before it is reported. The densest real case seen,
// the all-day 歩行者用道路 zones of 太子堂, is about 14 %; the misread 環七 truck ban made it 99 %.
const CLOSED_SHARE_WARN = 0.5;

/**
 * A guard for any misread that shuts a whole district, whatever its cause: logged, not undone,
 * since which record is wrong cannot be told from here.
 */
export type RegulationDiagnostic =
  | { event: "closures_implausible_share"; fields: LogFields<"closures_implausible_share"> }
  | { event: "closure_area_implausible"; fields: LogFields<"closure_area_implausible"> };
type ReportDiagnostic = (diagnostic: RegulationDiagnostic) => void;
const reportDiagnostic: ReportDiagnostic = ({ event, fields }) => warn(event, fields);

function warnIfDistrictClosed(graph: RoadGraph, report: ReportDiagnostic): void {
  const streets = graph.segments.filter((s) => takesJarticRules(s.line));
  const closed = streets.filter((s) => s.closures.length > 0).length;
  const isImplausible = closed >= 200 && closed > streets.length * CLOSED_SHARE_WARN;
  if (!isImplausible) return;
  report({
    event: "closures_implausible_share",
    fields: { closed, streets: streets.length, maxShare: CLOSED_SHARE_WARN },
  });
}

/**
 * Transfer regulations onto the graph's segments (one-way rule, posted limit) and resolve the
 * point features (stop lines, stop signs) to the segment and travel direction they govern.
 */
export function applyRegulations(
  graph: RoadGraph,
  data: RegulationData,
  frame: LocalFrame,
  report: ReportDiagnostic = reportDiagnostic,
  /**
   * Streets moved onto PLATEAU's carriageway (plateauRoads.ts), with the GSI points they had: the
   * rules are matched on those (one-way, limits, sections, closures, lanes stay what GSI's line
   * matched: JARTIC traces its lines along GSI's, and matching on the moved line lost one-ways),
   * and the stop lines, crosswalks and posts are placed on the moved streets.
   */
  matchOn: ReadonlyMap<Segment, Vector3[]> | null = null,
): AppliedRegulations {
  const moved = new Map<Segment, Vector3[]>();
  for (const [seg, pts] of matchOn ?? []) {
    moved.set(seg, seg.pts);
    graph.reshape(seg, pts);
  }
  const oneways = new LineGrid<RuleTime>();
  for (const r of data.oneway) {
    const { time, next } = readTime(r, 0);
    oneways.add(time, toLocal(frame, r, next));
  }
  type Closure = { kind: ClosureKind; time: RuleTime };
  const closureLines = new LineGrid<Closure>();
  const closureAreas: Array<{ closure: Closure; ring: Vector3[] }> = [];
  for (const r of data.closures) {
    const { isArea, kind, time, coordsFrom: next } = readClosureRow(r);
    const closure = { kind, time };
    if (!isArea) {
      closureLines.add(closure, toLocal(frame, r, next));
      continue;
    }
    // The data build drops these already; tiles built before that check may still carry one (the
    // 環七 truck ban read as 通行止め closed a whole district), so drop it here too, with a log.
    const areaKm2 = ringAreaKm2(r, next);
    if (areaKm2 > MAX_CLOSURE_AREA_KM2) {
      report({
        event: "closure_area_implausible",
        fields: {
          areaKm2: Math.round(areaKm2 * 10) / 10,
          maxKm2: MAX_CLOSURE_AREA_KM2,
          kind: closure.kind,
          at: r.slice(next, next + 2),
        },
      });
      continue;
    }
    closureAreas.push({ closure, ring: toLocal(frame, r, next) });
  }
  const limits = new LineGrid<number>();
  for (const r of data.speed) limits.add(r[0], toLocal(frame, r, 1));
  const zones = data.speedZone.map((r) => ({ limit: r[0], ring: toLocal(frame, r, 1) }));
  const noOvertake = new LineGrid<true>();
  for (const r of data.noOvertake) noOvertake.add(true, toLocal(frame, r));
  const noLaneChange = new LineGrid<true>();
  for (const r of data.noLaneChange) noLaneChange.add(true, toLocal(frame, r));
  const laneLines = new LineGrid<number>();
  for (const r of data.lanes) laneLines.add(r[0], toLocal(frame, r, 1));
  // Street index, shared by the OSM lane matcher (mutual nearest) and the point features below.
  let segs = new LineGrid<Segment>();
  for (const seg of graph.segments) if (takesJarticRules(seg.line)) segs.add(seg, seg.pts);
  const osmWays = osmWayGrid(graph, data, frame);
  const osmLanes = osmLaneMatcher(osmWays?.laned ?? null, segs);
  const jarticOneway = new Map<Segment, { dir: 1 | -1; time: RuleTime }>();
  for (const seg of graph.segments) {
    if (!takesJarticRules(seg.line)) continue;
    const rule = jarticOnewayOf(graph, seg, oneways);
    if (rule) jarticOneway.set(seg, rule);
  }
  const known = new Map([...jarticOneway].map(([seg, rule]) => [seg, rule.dir]));
  const divided = dividedCarriageways(graph, osmWays, segs, known);
  // One matcher a code, in the order the data first lists the codes: seg.rules keeps that order.
  const sectionMatchers = new Map<number, SectionMatcher>();
  for (const r of data.sections) {
    const isBikeOnPavement = r[0] === BIKE_ON_PAVEMENT;
    const isLaneRow = LANE_SECTIONS.has(r[0]);
    const matcher =
      sectionMatchers.get(r[0]) ??
      (isBikeOnPavement
        ? pavementCyclingMatcher(frame)
        : isLaneRow
          ? laneSectionMatcher(frame)
          : sectionMatcher(frame));
    matcher.add(r);
    sectionMatchers.set(r[0], matcher);
  }

  const pos = new Vector3();
  const dir = new Vector3();
  for (const seg of graph.segments) {
    // Only what JARTIC decides is reset: a line outside it (the expressway) keeps the limit and
    // lanes its own data gave the segment (RoadGraph: OSM maxspeed, line.section).
    if (!takesJarticRules(seg.line)) continue;
    // Back to what the line itself says (GSI lines: no limit, one lane), then JARTIC on top.
    const carriageway = divided.get(seg);
    seg.onewayRule =
      jarticOneway.get(seg) ?? (carriageway === undefined ? null : { dir: carriageway, time: ALWAYS });
    seg.limit = seg.line.limit ?? null;
    seg.limitKind = seg.line.limit === undefined ? "statutory" : "sign";
    seg.noOvertake = false;
    seg.noLaneChange = false;
    seg.lanes = seg.line.section?.lanes ?? 1;
    seg.rules = [];
    seg.closures = [];
    const fractions = seg.length < SHORT_SEGMENT_M ? SHORT_SEGMENT_FRACTIONS : SEGMENT_FRACTIONS;
    // A divided road's carriageway on the ground, with pavements to ride (WHOLE_ROAD_81_REACH). Why
    // not its 4.3 m underpass: the 81 line runs over it, within the usual reach already. Why not
    // leave bridges out as well: a rider would then get off and push at every bridge.
    const isPavedGround = !seg.line.tunnel && seg.line.width >= PAVED_FROM_WIDTH;
    const limitVotes = new Map<number, number>();
    let overtakeVotes = 0;
    let laneChangeVotes = 0;
    let laneVotes = 0;
    let laneCount = 0;
    const ruleVotes = new Map<number, { n: number; left: number; right: number; time: RuleTime }>();
    const closureVotes = new Map<Closure, number>();
    // The sample points, kept for the OSM lane matcher (which votes at the same points).
    const samples: LaneSample[] = [];
    for (const f of fractions) {
      graph.sample(seg, seg.length * f, pos, dir);
      samples.push({ x: pos.x, z: pos.z, dx: dir.x, dz: dir.z });
      const isParallel = (dx: number, dz: number) => Math.abs(dx * dir.x + dz * dir.z) > PARALLEL;
      const lim = limits.nearest(pos.x, pos.z, MATCH_DIST, isParallel);
      if (lim) limitVotes.set(lim.owner, (limitVotes.get(lim.owner) ?? 0) + 1);
      // Lane-level sections may be digitised on either carriageway half: allow half the width.
      const wide = Math.max(MATCH_DIST, seg.line.width / 2 + HALF_WIDTH_REACH_M);
      if (noOvertake.nearest(pos.x, pos.z, wide, isParallel)) overtakeVotes++;
      if (noLaneChange.nearest(pos.x, pos.z, wide, isParallel)) laneChangeVotes++;
      const at: SectionSample = { x: pos.x, z: pos.z, dx: dir.x, dz: dir.z, wide, isPavedGround };
      for (const [code, matcher] of sectionMatchers) {
        const vote = matcher.vote(at);
        if (!vote) continue;
        const v = ruleVotes.get(code) ?? { n: 0, left: 0, right: 0, time: vote.time };
        v.n++;
        if (vote.left) v.left++;
        if (vote.right) v.right++;
        ruleVotes.set(code, v);
      }
      // A closure shuts the whole street, so its line lies on the centreline: matching within
      // half the width (as for lane-level sections) closed 内堀通り because of the closed paths
      // of 皇居外苑 running beside it.
      const closed = closureLines.nearest(pos.x, pos.z, MATCH_DIST, isParallel);
      if (closed) closureVotes.set(closed.owner, (closureVotes.get(closed.owner) ?? 0) + 1);
      // Not the bounding roads: a 歩行者用道路 zone in 太子堂 traced on 国道246 closed it all day.
      for (const area of closureAreas) {
        const isInside =
          insidePolygon(pos.x, pos.z, area.ring) && distanceToRing(pos.x, pos.z, area.ring) > AREA_EDGE;
        if (isInside) closureVotes.set(area.closure, (closureVotes.get(area.closure) ?? 0) + 1);
      }
      const lane = laneLines.nearest(pos.x, pos.z, wide, isParallel);
      if (lane) {
        laneVotes++;
        laneCount = Math.max(laneCount, lane.owner);
      }
    }
    const majority = Math.ceil(fractions.length / 2);
    for (const [closure, n] of closureVotes) if (n >= majority) seg.closures.push(closure);
    seg.noOvertake = overtakeVotes >= majority;
    seg.noLaneChange = laneChangeVotes >= majority;
    // A line with its own section keeps its lanes: the section is the stronger evidence (P7's 臨港道路).
    const hasSection = seg.line.section !== undefined;
    if (!hasSection) {
      const evidence: LaneEvidence = {
        ...osmLanes(seg, samples),
        jartic: laneVotes >= majority ? laneCount : null,
      };
      const section = streetSectionOf(seg, evidence);
      seg.section = section;
      seg.lanes = section.lanes;
    }
    for (const [code, v] of ruleVotes) {
      if (v.n < majority) continue;
      // Both pavements, or neither by a majority of its own (a row along and one against, each at
      // a sample): no side, as before. Why not drop the rule there: no street loses what it had.
      const isLeft = v.left >= majority;
      const isRight = v.right >= majority;
      const isOneSide = isLeft !== isRight;
      if (!isOneSide) seg.rules.push({ code, time: v.time });
      else seg.rules.push({ code, time: v.time, side: isLeft ? 1 : -1 });
    }
    const posted = [...limitVotes].filter(([, n]) => n >= majority).toSorted((a, b) => b[1] - a[1])[0];
    if (posted) {
      seg.limit = posted[0];
      seg.limitKind = "sign";
      continue;
    }
    // 区域規制 (e.g. ゾーン30): roads inside the area, but not the arterials that bound it.
    graph.sample(seg, seg.length / 2, pos, dir);
    const zone = zones.find(
      (z) => insidePolygon(pos.x, pos.z, z.ring) && distanceToRing(pos.x, pos.z, z.ring) > AREA_EDGE,
    );
    if (zone) {
      seg.limit = zone.limit;
      seg.limitKind = "zone";
    }
  }
  warnIfDistrictClosed(graph, report);
  // Matched: the moved streets back, and the point features placed on them.
  if (moved.size > 0) {
    for (const [seg, pts] of moved) graph.reshape(seg, pts);
    segs = new LineGrid<Segment>();
    for (const seg of graph.segments) if (takesJarticRules(seg.line)) segs.add(seg, seg.pts);
  }

  // Segment index for the point features.
  const resolveStopLine = (p: Vector3): StopLine | null => {
    const hit = segs.nearest(p.x, p.z, 10);
    if (!hit) return null;
    const seg = hit.owner;
    const near = graph.nearestOn(seg, p);
    // Keep-left: a line left of the coordinate direction stops traffic moving along it.
    // The rule, not seg.oneway: the clock has not been applied to a freshly built graph yet.
    const oneway = seg.onewayRule?.dir ?? seg.line.oneway;
    let travel: 1 | -1;
    if (oneway !== 0) travel = oneway;
    else if (Math.abs(near.lateral) >= 0.6) travel = near.lateral > 0 ? 1 : -1;
    else travel = near.s > seg.length / 2 ? 1 : -1;
    const at = travel === 1 ? near.s : seg.length - near.s;
    return { seg, dir: travel, at, pos: p };
  };
  const stopLines: StopLine[] = [];
  for (const [lon, lat] of data.stopLine) {
    const line = resolveStopLine(toLocal(frame, [lon, lat])[0]);
    if (line) stopLines.push(line);
  }
  const stopSigns: StopSign[] = [];
  for (const [lon, lat] of data.stopSign) {
    const p = toLocal(frame, [lon, lat])[0];
    // A sign sits at the kerb beside its stop line; prefer that line's resolved direction.
    let best: StopLine | null = null;
    let bestD = 12;
    for (const l of stopLines) {
      const d = l.pos.distanceTo(p);
      if (d < bestD) {
        bestD = d;
        best = l;
      }
    }
    const line = best ?? resolveStopLine(p);
    if (line) stopSigns.push({ pos: p, line });
  }
  // Crosswalks: JARTIC gives kerb-to-kerb points digitised independently of the GSI centrelines,
  // so only their position along the street is used; the marking itself follows the street.
  const crossings: Crossing[] = [];
  for (const c of data.crosswalk) {
    const [p, q] = toLocal(frame, c);
    const mid = p.clone().add(q).multiplyScalar(0.5);
    const hit = segs.nearest(mid.x, mid.z, 12);
    if (!hit) continue;
    const seg = hit.owner;
    const across = q.clone().sub(p).normalize();
    const { s } = graph.nearestOn(seg, mid);
    const { dir: along } = graph.sample(seg, s);
    // A crosswalk runs across its street; one parallel to it belongs to the crossing street.
    const isAcross = Math.abs(across.dot(along)) < 0.6;
    const isDuplicate = crossings.some((c2) => c2.seg === seg && Math.abs(c2.s - s) < 4);
    if (!isAcross || isDuplicate || s < 2 || s > seg.length - 2) continue;
    crossings.push({ seg, s, pos: graph.sample(seg, s).pos.clone() });
  }
  const signs = placeSigns(graph, data, frame, segs, crossings);
  const laneUse = resolveLaneUse(graph, data, frame, segs);
  // 進行方向別通行区分 (327の7) on the approach, some 35 m before the junction, at the kerb.
  for (const use of laneUse) {
    const seg = use.seg;
    const back = Math.min(35, seg.length * 0.6);
    const s = use.dir === 1 ? seg.length - back : back;
    const { pos, dir } = graph.sample(seg, s);
    const travel = dir.clone().multiplyScalar(use.dir);
    signs.push({
      type: SIGN.laneArrows,
      value: 0,
      pos: pos.clone().add(leftOf(travel, seg.line.width / 2 + SIGN_KERB.value)),
      travel,
      seg,
      s,
      dir: use.dir,
      lanes: use.lanes,
    });
  }
  return {
    laneUse,
    crossings,
    signs,
    turnRules: resolveTurns(graph, data, frame),
    stopLines,
    stopSigns,
    signals: data.signals.map(([lon, lat]) => toLocal(frame, [lon, lat])[0]),
    // Through the name layer: a few OSM junction names carry the real operator's (「…出入口」).
    junctionNames: data.junctions.map(([lon, lat, name, en]) => ({
      pos: toLocal(frame, [lon, lat])[0],
      name: displayPlace(name),
      en: displayPlace(en, "en"),
    })),
    footbridges: data.footbridges.map(([width, deck, stairs]) => ({
      width,
      deck: toLocal(frame, deck),
      stairs: stairs.map((c) => toLocal(frame, c)),
    })),
    hasMarkings: data.crosswalk.length + data.stopLine.length > 0,
  };
}

/** Travel direction at the `dir` end of a segment (toward the node it arrives at). */
function arrivingDir(seg: Segment, dir: 1 | -1): Vector3 {
  const n = seg.pts.length;
  const [a, b] = dir === 1 ? [seg.pts[n - 2], seg.pts[n - 1]] : [seg.pts[1], seg.pts[0]];
  return b.clone().sub(a).setY(0).normalize();
}

/** Directions one can leave a node in, coming along `seg` in `dir` (one-way streets respected). */
function exitDirections(graph: RoadGraph, seg: Segment, dir: 1 | -1): Set<LaneDirection> {
  const node = dir === 1 ? seg.to : seg.from;
  const inbound = arrivingDir(seg, dir);
  const out = new Set<LaneDirection>();
  for (const next of graph.exits(node, seg.id)) {
    // Every road a car can turn into counts, an on-ramp too (isEnterable): the arrows say where
    // the lanes lead, not which roads JARTIC covers.
    if (!isEnterable(next.line)) continue;
    const forward = next.from === node;
    const n = next.pts.length;
    const [a, b] = forward ? [next.pts[0], next.pts[1]] : [next.pts[n - 1], next.pts[n - 2]];
    const d = b.clone().sub(a).setY(0).normalize();
    const cross = inbound.x * d.z - inbound.z * d.x; // > 0: to the right (−Z north, +X east)
    const dot = inbound.dot(d);
    if (dot > 0.7) out.add("through");
    else if (dot < -0.7) continue;
    else out.add(cross > 0 ? "right" : "left");
  }
  return out;
}

/** The usual Tokyo pattern for `n` lanes: 左折・直進 | 直進 … | 右折 (2 lanes: 直進・右折). */
export function assumedLanes(n: number, exits: Set<LaneDirection>): LaneDirection[][] {
  const lanes: LaneDirection[][] = [];
  for (let i = 0; i < n; i++) {
    const isLeft = i === 0;
    const isRight = i === n - 1;
    const set: LaneDirection[] = [];
    if (isLeft && exits.has("left")) set.push("left");
    const isThrough = !isRight || n === 2 || !exits.has("right");
    if (exits.has("through") && isThrough) set.push("through");
    if (isRight && exits.has("right")) set.push("right");
    lanes.push(set.length ? set : ["through"]);
  }
  return lanes;
}

function resolveLaneUse(
  graph: RoadGraph,
  data: RegulationData,
  frame: LocalFrame,
  segs: LineGrid<Segment>,
): LaneUse[] {
  const out = new Map<string, LaneUse>();
  const key = (seg: Segment, dir: number) => `${seg.id}:${dir}`;
  // OSM: the approach ending within 30 m of the way end, arriving within 40° of its bearing.
  for (const [lon, lat, bearing, value] of data.turnlanes) {
    const p = toLocal(frame, [lon, lat])[0];
    const rad = (bearing * Math.PI) / 180;
    const heading = new Vector3(Math.sin(rad), 0, -Math.cos(rad));
    let best: { seg: Segment; dir: 1 | -1; d: number } | null = null;
    for (const seg of graph.segments) {
      if (!takesJarticRules(seg.line)) continue;
      for (const dir of [1, -1] as const) {
        const end = dir === 1 ? seg.pts[seg.pts.length - 1] : seg.pts[0];
        const d = end.distanceTo(p);
        if (d > 30 || (best && d >= best.d)) continue;
        if (arrivingDir(seg, dir).dot(heading) < Math.cos((40 * Math.PI) / 180)) continue;
        best = { seg, dir, d };
      }
    }
    if (!best) continue;
    const lanes = value.split("|").map((lane) => {
      const set = lane.split(";").filter((t) => LANE_DIRECTIONS.has(t)) as LaneDirection[];
      return set.length ? set : (["through"] as LaneDirection[]); // none / merge_to_*: no arrow
    });
    if (lanes.length < 2) continue;
    const node = best.dir === 1 ? best.seg.to : best.seg.from;
    out.set(key(best.seg, best.dir), { seg: best.seg, dir: best.dir, node, lanes, source: "osm" });
  }
  // JARTIC: the regulated approach, its direction by the side of the street it lies on.
  for (const r of data.laneArrows) {
    const pts = toLocal(frame, r, 1);
    if (pts.length < 2) continue;
    const mid = pts[0].clone().lerp(pts[pts.length - 1], 0.5);
    const hit = segs.nearest(mid.x, mid.z, 14);
    if (!hit) continue;
    const seg = hit.owner;
    const near = graph.nearestOn(seg, mid);
    const oneway = seg.onewayRule?.dir ?? seg.line.oneway;
    const dir: 1 | -1 =
      oneway !== 0
        ? oneway
        : Math.abs(near.lateral) >= 0.6
          ? near.lateral > 0
            ? 1
            : -1
          : near.s > seg.length / 2
            ? 1
            : -1;
    if (out.has(key(seg, dir))) continue;
    const n = Math.min(r[0] > 0 ? r[0] : seg.lanes, 5);
    if (n < 2) continue;
    const exits = exitDirections(graph, seg, dir);
    if (exits.size < 2) continue;
    const node = dir === 1 ? seg.to : seg.from;
    out.set(key(seg, dir), { seg, dir, node, lanes: assumedLanes(n, exits), source: "assumed" });
  }
  return [...out.values()];
}

/**
 * A street's section from the evidence (resolveSection: JARTIC 車両通行帯, whose count is often blank
 * and, when it cannot fit one direction at ≥3 m a lane, is the total for both; then OSM lanes; then
 * the GSI 幅員). The one-way here is the rule's, not the clock's: lanes do not change with the time
 * of day.
 */
function streetSectionOf(seg: Segment, evidence: LaneEvidence) {
  // LOD1 places a street but says nothing of its carriageway (its width takes the pavements in).
  const isCarriagewayFit = seg.plateau !== undefined && seg.plateau.source !== "lod1";
  const plateau = isCarriagewayFit ? { width: seg.plateau!.width, median: seg.plateau!.median } : null;
  return resolveSection(seg.line.width, seg.onewayRule?.dir ?? seg.line.oneway, { ...evidence, plateau });
}

/** One more vote for `value` (a count of 0 is no vote). */
const vote = (map: Map<number, number>, value: number) => {
  if (value > 0) map.set(value, (map.get(value) ?? 0) + 1);
};

/** A point the regulation pass sampled on a segment, with the segment's direction there. */
type LaneSample = { x: number; z: number; dx: number; dz: number };

/** An OSM way's lanes as matched: forward / backward along the way, one-way, width (m), OSM layer. */
type OsmWayLanes = { forward: number; backward: number; oneway: boolean; width: number; layer: number };
/** LineGrid.nearest looks no farther than its cell (25 m): the widest reach asked of it. */
const GRID_REACH = 25;

/**
 * Whether a lon/lat line (from coordinate `from` of a row) has a point within `margin` m of the
 * graph's extent, tested in degrees so that far rows are skipped before any frame conversion.
 */
function nearGraph(
  graph: RoadGraph,
  frame: LocalFrame,
  margin: number,
): (row: number[], from: number) => boolean {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const seg of graph.segments)
    for (const p of seg.pts) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
  const isEmpty = minX > maxX;
  if (isEmpty) return () => false;
  const sw = frame.toGeodetic(new Vector3(minX - margin, 0, maxZ + margin));
  const ne = frame.toGeodetic(new Vector3(maxX + margin, 0, minZ - margin));
  return (row, from) => {
    for (let i = from; i + 1 < row.length; i += 2) {
      const isInside = row[i] >= sw.lon && row[i] <= ne.lon && row[i + 1] >= sw.lat && row[i + 1] <= ne.lat;
      if (isInside) return true;
    }
    return false;
  };
}

/** JARTIC's 一方通行 along a segment, where most of its sample points find the line. */
function jarticOnewayOf(
  graph: RoadGraph,
  seg: Segment,
  oneways: LineGrid<RuleTime>,
): { dir: 1 | -1; time: RuleTime } | null {
  const samples = samplesOf(graph, seg);
  let votes = 0;
  let time: RuleTime | null = null;
  for (const { x, z, dx, dz } of samples) {
    const hit = oneways.nearest(x, z, MATCH_DIST, (ex, ez) => Math.abs(ex * dx + ez * dz) > PARALLEL);
    if (!hit) continue;
    votes += Math.sign(hit.dx * dx + hit.dz * dz);
    time = hit.owner;
  }
  const isMost = time !== null && Math.abs(votes) >= Math.ceil(samples.length / 2);
  return isMost ? { dir: votes > 0 ? 1 : -1, time: time! } : null;
}

/**
 * The OSM street ways of `roadlanes` near the graph: all of them, those with lanes or a width (the
 * lane matcher's: a way of its direction alone is no evidence of lanes), and the one-way ones for a
 * wider reach.
 */
type OsmWays = Record<"all" | "laned" | "oneways", LineGrid<OsmWayLanes>>;

/** The OSM street ways round the graph; null where the area has none. */
function osmWayGrid(graph: RoadGraph, data: RegulationData, frame: LocalFrame): OsmWays | null {
  const hasData = data.roadlanes.length > 0;
  if (!hasData) return null;
  const C = ROAD_LANES_COLUMN;
  const all = new LineGrid<OsmWayLanes>();
  const laned = new LineGrid<OsmWayLanes>();
  const oneways = new LineGrid<OsmWayLanes>(DIVIDED_REACH_M);
  // Only the ways near the graph: the z14 tiles reach far beyond the 3×3 z16 roads, and turning
  // every vertex into the local frame was most of the matcher's cost (review perf).
  const isNear = nearGraph(graph, frame, DIVIDED_REACH_M);
  for (const r of data.roadlanes) {
    if (!isNear(r, C.coords)) continue;
    const lanes = {
      forward: r[C.forward],
      backward: r[C.backward],
      oneway: r[C.oneway] === 1,
      width: r[C.widthDm] / 10,
      layer: r[C.layer],
    };
    const line = toLocal(frame, r, C.coords);
    all.add(lanes, line);
    if (!isDirectionOnly(r)) laned.add(lanes, line);
    if (lanes.oneway) oneways.add(lanes, line);
  }
  return { all, laned, oneways };
}

/** How far apart (m, centreline to centreline) the two carriageways of a divided road may run. */
const DIVIDED_REACH_M = 60;
/**
 * The narrowest 幅員 taken for a carriageway of a divided road: two lanes and their 路肩 (構造令 第6条
 * divides roads of four lanes and more). Why not narrower: a narrow one-way street is one by a
 * 一方通行 sign, which JARTIC would list, and the next street of a grid of them, a block away, passes
 * for the opposite carriageway.
 */
const DIVIDED_FROM_WIDTH_M = 2 * STREET.laneWidth + 2 * STREET.shoulder;

/**
 * The carriageways of divided roads that GSI draws as two lines (行幸通り, 昭和通り beside its
 * underpass, 環七): GSI's lines carry no direction and JARTIC lists no 一方通行 there (the median
 * makes it one, not a sign), so both sides came out two-way, with cars driving against the traffic.
 * A segment runs one way where, at most of its sample points,
 * - an OSM way that is one-way lies on its line (MATCH_DIST) with this segment as its nearest, and no
 *   one-way way against it lies within the segment's own width (that is one GSI line for both sides);
 * - the opposite carriageway, an OSM way that is one-way against it, lies on its right within
 *   DIVIDED_REACH_M (Japan drives on the left), with another street line on it (else GSI draws one
 *   line where OSM draws two, and the traffic against it would have no street left).
 * Never walks along the street (knowledge/oneway-divided-streets.md, why). `known`: JARTIC's directions.
 */
function dividedCarriageways(
  graph: RoadGraph,
  ways: OsmWays | null,
  streets: LineGrid<Segment>,
  known: ReadonlyMap<Segment, 1 | -1>,
): Map<Segment, 1 | -1> {
  const out = new Map<Segment, 1 | -1>();
  if (!ways) return out;
  const own = new Map<Segment, 1 | -1>();
  for (const seg of graph.segments) {
    const isAsked =
      takesJarticRules(seg.line) &&
      seg.line.oneway === 0 &&
      seg.line.width >= DIVIDED_FROM_WIDTH_M &&
      !known.has(seg);
    if (!isAsked) continue;
    const dir = osmDirectionOf(graph, seg, ways.all, streets);
    if (dir !== 0) own.set(seg, dir);
  }
  for (const [seg, dir] of own) {
    const samples = samplesOf(graph, seg);
    const beside = samples.filter(({ x, z, dx, dz }) => {
      const isOpposite = (ex: number, ez: number) => (ex * dx + ez * dz) * dir < -PARALLEL;
      const other = ways.oneways.nearest(x, z, DIVIDED_REACH_M, isOpposite);
      // The other carriageway has this one on its right as well (lateral: left +).
      const isOnTheRight = other !== null && other.lateral < 0;
      if (!isOnTheRight) return false;
      const isParallel = (ex: number, ez: number) => Math.abs(ex * other.dx + ez * other.dz) > PARALLEL;
      const [wx, wz] = [x - other.lateral * other.dz, z + other.lateral * other.dx];
      const line = streets.nearest(wx, wz, MATCH_DIST, isParallel);
      return line !== null && line.owner !== seg;
    });
    if (beside.length >= Math.ceil(samples.length / 2)) out.set(seg, dir);
  }
  carryStraightOn(graph, known, out);
  leaveNodesOpen(graph, known, out);
  return out;
}

/**
 * Gives a carriageway's direction to the piece of the same street straight on from it, where the two
 * meet alone (GSI cuts its lines at any change of a street's attributes, and OSM's ways have gaps):
 * the piece would stay two-way and send cars into the carriageway against it. One piece on and no
 * further, so that the answer stays the piece's and its neighbour's (no walk along the street).
 */
function carryStraightOn(
  graph: RoadGraph,
  known: ReadonlyMap<Segment, 1 | -1>,
  given: Map<Segment, 1 | -1>,
): void {
  const carried = new Map<Segment, 1 | -1>();
  for (const ids of graph.nodes.values()) {
    if (ids.length !== 2) continue;
    const pair = ids.map((id) => graph.segments[id]);
    for (const [from, to] of [pair, pair.toReversed()]) {
      const dir = given.get(from);
      const isOpen =
        dir !== undefined &&
        from !== to &&
        !given.has(to) &&
        !known.has(to) &&
        takesJarticRules(to.line) &&
        to.line.oneway === 0 &&
        to.line.width >= DIVIDED_FROM_WIDTH_M;
      if (!isOpen) continue;
      const isHeadToTail = from.from === to.to || from.to === to.from;
      carried.set(to, isHeadToTail ? dir : dir === 1 ? -1 : 1);
    }
  }
  for (const [seg, dir] of carried) given.set(seg, dir);
}

/**
 * Takes back the directions that would leave a node nothing to leave by, or to come in by (OSM and
 * JARTIC disagree there). A segment taken back is two-way, which closes no node, so once is enough.
 */
function leaveNodesOpen(
  graph: RoadGraph,
  known: ReadonlyMap<Segment, 1 | -1>,
  given: Map<Segment, 1 | -1>,
): void {
  const closed = new Set<Segment>();
  for (const [node, ids] of graph.nodes) {
    const segs = ids.map((id) => graph.segments[id]);
    const isLeaving = (seg: Segment) => {
      const dir = given.get(seg) ?? known.get(seg) ?? seg.line.oneway;
      return dir === 0 ? null : (dir === 1) === (seg.from === node);
    };
    const ways = segs.map(isLeaving);
    const isClosed = segs.length > 1 && ways[0] !== null && ways.every((way) => way === ways[0]);
    if (isClosed) for (const seg of segs) if (given.has(seg)) closed.add(seg);
  }
  for (const seg of closed) given.delete(seg);
}

/** A segment's sample points, where the lines of the data are matched onto it. */
function samplesOf(graph: RoadGraph, seg: Segment): LaneSample[] {
  const fractions = seg.length < SHORT_SEGMENT_M ? SHORT_SEGMENT_FRACTIONS : SEGMENT_FRACTIONS;
  return fractions.map((f) => {
    const { pos, dir } = graph.sample(seg, seg.length * f);
    return { x: pos.x, z: pos.z, dx: dir.x, dz: dir.z };
  });
}

/** The way the one OSM one-way on a segment's line runs at most of its sample points; 0: none, or both. */
function osmDirectionOf(
  graph: RoadGraph,
  seg: Segment,
  ways: LineGrid<OsmWayLanes>,
  streets: LineGrid<Segment>,
): 1 | -1 | 0 {
  const samples = samplesOf(graph, seg);
  const isBridge = seg.line.bridge === true;
  let votes = 0;
  for (const { x, z, dx, dz } of samples) {
    const wayAlong = (sense: 1 | -1, reach: number) => {
      const hit = ways.nearest(x, z, reach, (ex, ez) => sense * (ex * dx + ez * dz) > PARALLEL);
      const isOnItsLevel = hit !== null && (hit.owner.layer === 0 || (hit.owner.layer > 0 && isBridge));
      return isOnItsLevel && hit.owner.oneway ? hit : null;
    };
    const wide = Math.min(GRID_REACH, Math.max(MATCH_DIST, seg.line.width / 2));
    const [along, against] = [wayAlong(1, wide), wayAlong(-1, wide)];
    const hit = along ?? against;
    const isOneCarriageway = hit !== null && (along === null || against === null) && hit.dist <= MATCH_DIST;
    if (!isOneCarriageway) continue;
    const isParallel = (ex: number, ez: number) => Math.abs(ex * hit.dx + ez * hit.dz) > PARALLEL;
    const [wx, wz] = [x - hit.lateral * hit.dz, z + hit.lateral * hit.dx];
    const isMutual = streets.nearest(wx, wz, MATCH_DIST, isParallel)?.owner === seg;
    if (isMutual) votes += along ? 1 : -1;
  }
  const isMost = Math.abs(votes) >= Math.ceil(samples.length / 2);
  return isMost ? (votes > 0 ? 1 : -1) : 0;
}

/**
 * Matches the OSM street ways of `roadlanes` onto the segments, as the JARTIC lines are (votes at
 * 20/50/80 % of the segment, parallel within 25°). A way carrying both directions lies on the
 * centreline, so within MATCH_DIST as JARTIC's lines; a one-way way (one carriageway of a divided
 * road) may lie a quarter of the width off, so within half the 幅員 plus OSM_ONEWAY_REACH. Two
 * guards against the parallel street a few metres away: the way's point must have this segment as
 * its nearest parallel GSI centreline (mutual nearest), and its lanes must fit the room the 幅員
 * leaves (streetRoom, the same room the section is laid out in). A bridge way (layer > 0) is taken
 * only onto a GSI 橋. A way running against the segment gives its backward lanes as the segment's
 * forward ones; a one-way way gives only the direction it runs. Returns the evidence for
 * resolveSection.
 */
function osmLaneMatcher(
  ways: LineGrid<OsmWayLanes> | null,
  streets: LineGrid<Segment>,
): (
  seg: Segment,
  samples: readonly LaneSample[],
) => Pick<LaneEvidence, "osm" | "osmWidth" | "osmSeparation"> {
  const none = { osm: null, osmWidth: null, osmSeparation: null };
  // No street lanes in the area: nothing to match (the regulation pass runs on every rebuild).
  if (!ways) return () => none;
  return (seg, samples) => {
    const reach = Math.min(GRID_REACH, seg.line.width / 2 + OSM_ONEWAY_REACH.value);
    const isBridge = seg.line.bridge === true;
    const mutual = new Map<OsmWayLanes, boolean>();
    const votes = { forward: new Map<number, number>(), backward: new Map<number, number>() };
    const widths = new Map<number, number>();
    // A divided road: the gap between its two one-way carriageways' ways, by sample (dm).
    const separations: number[] = [];
    const travel = seg.onewayRule?.dir ?? seg.line.oneway;
    const isOneWay = travel !== 0;
    const { fitting } = streetRoom(seg.line.width, travel);
    for (const { x, z, dx: ax, dz: az } of samples) {
      // Each way along the segment and each against it: a divided road has one of each.
      const carriageways: Array<{ x: number; z: number }> = [];
      for (const sense of [1, -1] as const) {
        const isAligned = (dx: number, dz: number) => sense * (dx * ax + dz * az) > PARALLEL;
        // One query to the reach of a one-way carriageway; a two-way way that far off is another road.
        // Why not a query per kind: two scans of the grid per sample were most of the matcher's time.
        const hit = ways.nearest(x, z, reach, isAligned);
        if (!hit) continue;
        const isTooFarForTwoWay = !hit.owner.oneway && hit.dist > MATCH_DIST;
        if (isTooFarForTwoWay) continue;
        const isOnItsLevel = hit.owner.layer === 0 || (hit.owner.layer > 0 && isBridge);
        if (!isOnItsLevel) continue;
        // The point of the way nearest the sample; its nearest parallel street must be this one.
        const wx = x - hit.lateral * hit.dz;
        const wz = z + hit.lateral * hit.dx;
        // Asked once per way and segment: the 3 samples of one way give the same answer.
        let isMutual = mutual.get(hit.owner);
        if (isMutual === undefined) {
          const isParallel = (dx: number, dz: number) => Math.abs(dx * hit.dx + dz * hit.dz) > PARALLEL;
          isMutual = streets.nearest(wx, wz, reach, isParallel)?.owner === seg;
          mutual.set(hit.owner, isMutual);
        }
        if (!isMutual) continue;
        const way = hit.owner;
        // Lanes along the segment and against it: a one-way way gives only the side it runs on.
        const along = way.oneway ? (sense === 1 ? way.forward : 0) : sense === 1 ? way.forward : way.backward;
        const against = way.oneway
          ? sense === 1
            ? 0
            : way.forward
          : sense === 1
            ? way.backward
            : way.forward;
        const fits = Math.max(along, against) <= fitting;
        if (!fits) continue;
        vote(votes.forward, along);
        vote(votes.backward, against);
        // OSM width is the way's carriageway: the segment's whole one only when the way carries
        // both directions, or the segment is one-way too.
        const isWhole = !way.oneway || isOneWay;
        if (isWhole) vote(widths, Math.round(way.width * 10));
        if (way.oneway) carriageways.push({ x: wx, z: wz });
      }
      // Across the segment (its normal), how far apart the two carriageways run.
      const isDivided = carriageways.length === 2 && !isOneWay;
      if (isDivided) {
        const [a, b] = carriageways;
        separations.push(Math.abs((a.x - b.x) * -az + (a.z - b.z) * ax));
      }
    }
    const majority = Math.ceil(samples.length / 2);
    const winner = (map: Map<number, number>) => {
      const best = [...map]
        .filter(([, n]) => n >= majority)
        .toSorted((a, b) => b[1] - a[1] || b[0] - a[0])[0];
      return best?.[0] ?? 0;
    };
    const forward = winner(votes.forward);
    const backward = winner(votes.backward);
    const width = winner(widths) / 10;
    const isSeparated = separations.length >= majority;
    const separation = isSeparated ? separations.toSorted((a, b) => a - b)[separations.length >> 1] : 0;
    const isMatched = forward + backward > 0 || width > 0;
    if (!isMatched) return none;
    return {
      osm: forward + backward > 0 ? { forward, backward } : null,
      osmWidth: width || null,
      osmSeparation: separation || null,
    };
  };
}

/**
 * Where 道路標識 stand, derived from the regulated sections: [type, value, lon, lat, heading°]
 * (heading = travel direction of the traffic the sign faces). Signs sit 3 m into a section and
 * repeat along long ones; 車両進入禁止 faces wrong-way traffic at a one-way street's exit.
 */
export function signAnchors(data: RegulationData): number[][] {
  const out: number[][] = [];
  const along = (type: number, value: number, coords: number[], spacing: number, bothWays: boolean) => {
    for (const a of anchors(coords, spacing)) out.push([type, value, ...a]);
    if (bothWays) for (const a of anchors(reversed(coords), spacing)) out.push([type, value, ...a]);
  };
  for (const [limit, ...coords] of data.speed) along(SIGN.speed, limit, coords, 300, true);
  for (const r of data.oneway) {
    const travel = r.slice(readTime(r, 0).next);
    along(SIGN.oneway, 0, travel, 150, false);
    const [exit] = anchors(reversed(travel), 1e9);
    if (exit) out.push([SIGN.noEntry, 0, ...exit]);
  }
  // [sign, spacing (m)]: the sign at a section's start and repeated along it.
  const bySection: Record<number, [number, number]> = {
    115: [SIGN.noParking, 200],
    65: [SIGN.noStopping, 200],
    51: [SIGN.noUturn, 300],
    61: [SIGN.slow, 200],
    14: [SIGN.noPedestrianCrossing, 150],
    21: [SIGN.vehicleClass, 300],
    24: [SIGN.busPriority, 200],
    50: [SIGN.noVehicleCrossing, 200],
    53: [SIGN.noOvertake, 300],
    70: [SIGN.parkingAllowed, 150],
    71: [SIGN.parkingAllowed, 150],
    116: [SIGN.parkingAllowed, 150],
    72: [SIGN.timedParking, 100],
    77: [SIGN.horn, 200],
    81: [SIGN.bikeOnPavement, 150],
    1111: [SIGN.bikeLane, 150],
    1112: [SIGN.busLane, 200],
  };
  // はみ出し禁止 (yellow centre line): 314 at the start, repeated every 400 m, both ways.
  for (const coords of data.noOvertake) along(SIGN.noOvertakeRight, 0, coords, 400, true);
  for (const r of data.sections) {
    const kind = bySection[r[0]];
    if (!kind) continue;
    const coords = r.slice(readTime(r, 2).next);
    // A plate stands at the left kerb of the traffic it faces: the coordinate order's for the left.
    for (const side of sectionSides(r))
      for (const a of anchors(side === 1 ? coords : reversed(coords), kind[1])) out.push([kind[0], 0, ...a]);
  }
  for (const [cx, cy, ex, ey, mask] of data.turns) {
    // On the approach, ~12 m before the junction centre.
    const dx = (cx - ex) * M_LON;
    const dy = (cy - ey) * M_LAT;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) continue;
    const back = Math.min(dist, 12) / dist;
    const heading = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    out.push([SIGN.turn, mask, cx - (cx - ex) * back, cy - (cy - ey) * back, heading]);
  }
  return out;
}

/** 指定方向外進行禁止 resolved to a junction node and the approach segment it governs. */
function resolveTurns(graph: RoadGraph, data: RegulationData, frame: LocalFrame): TurnRule[] {
  const rules: TurnRule[] = [];
  const ends: Array<{ node: number; pos: Vector3 }> = [];
  for (const [node, ids] of graph.nodes) {
    if (ids.length < 3) continue;
    const seg = graph.segments[ids[0]];
    ends.push({ node, pos: seg.from === node ? seg.pts[0] : seg.pts[seg.pts.length - 1] });
  }
  for (const t of data.turns) {
    const [cx, cy, ex, ey, mask] = t;
    const { time } = readTime(t, 5);
    const [centre, entry] = toLocal(frame, [cx, cy, ex, ey]);
    let best: { node: number; pos: Vector3 } | null = null;
    let bestD = 20;
    for (const e of ends) {
      const d = Math.hypot(e.pos.x - centre.x, e.pos.z - centre.z);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (!best) continue;
    const toEntry = entry.clone().sub(best.pos).setY(0).normalize();
    let approach: Segment | null = null;
    let bestDot = 0.6;
    for (const id of graph.nodes.get(best.node) ?? []) {
      const seg = graph.segments[id];
      // Direction leaving the node along this segment.
      const away =
        seg.from === best.node
          ? graph.sample(seg, Math.min(5, seg.length)).dir.clone()
          : graph
              .sample(seg, Math.max(0, seg.length - 5))
              .dir.clone()
              .negate();
      const dot = away.dot(toEntry);
      if (dot > bestDot) {
        bestDot = dot;
        approach = seg;
      }
    }
    if (!approach) continue;
    const dir: 1 | -1 = approach.to === best.node ? 1 : -1;
    // A rule that forbids every way on is on the wrong node: snapped to the nearest one with three
    // streets, it can land where no street goes its way (the apex of the 東京駅丸の内 forecourt
    // loop, where a left-only rule left the loop with no exit). Kept, it made a dead end of the
    // street for the route planner and would book a turn the sign cannot mean.
    if (!allowsAWayOn(graph, best.node, approach, dir, mask)) continue;
    rules.push({ node: best.node, approach, dir, mask, time });
  }
  return rules;
}

/**
 * Whether some street leaving `node` (one-way streets only their way, unless the one-way holds only
 * at times) lies in a direction `mask` allows for traffic arriving on `approach`: 1 left, 2
 * straight, 4 right, as navigation.ts turnBit classes a turn. Dead ends count as allowed.
 */
function allowsAWayOn(graph: RoadGraph, node: number, approach: Segment, dir: 1 | -1, mask: number): boolean {
  // Directions 2 m from the node, as the route planner measures a turn (navigation.ts tangent).
  const end = dir === 1 ? Math.max(0, approach.length - 2) : Math.min(2, approach.length);
  const tIn = graph.sample(approach, end).dir.clone().multiplyScalar(dir);
  const exits = (graph.nodes.get(node) ?? [])
    .map((id) => graph.segments[id])
    .filter((seg) => seg !== approach);
  if (exits.length === 0) return true;
  return exits.some((seg) => {
    const leaving: 1 | -1 = seg.from === node ? 1 : -1;
    const rule = seg.onewayRule;
    const isAllDay =
      rule !== null && rule.time.off.length === 0 && rule.time.on.some(([a, b]) => a === 0 && b >= 1440);
    const oneway = rule && isAllDay ? rule.dir : seg.line.oneway;
    if (oneway !== 0 && oneway !== leaving) return false;
    const tOut = graph
      .sample(seg, leaving === 1 ? Math.min(2, seg.length) : Math.max(0, seg.length - 2))
      .dir.clone()
      .multiplyScalar(leaving);
    const side = leftOf(tIn, 1).dot(tOut);
    const bit = side > 0.57 ? 1 : side < -0.57 ? 4 : 2;
    return (mask & bit) !== 0;
  });
}

/** Whether a regulation with its 規制時間・曜日 and 除外 conditions is in force at `clock`. */
export function isInForce(rule: { time: RuleTime }, clock: GameClock): boolean {
  return inForce(rule.time, clock);
}

/** Heading (0 = north, clockwise) → unit vector in the local frame (x east, z south). */
const headingVector = (deg: number) => {
  const r = (deg * Math.PI) / 180;
  return new Vector3(Math.sin(r), 0, -Math.cos(r));
};

/**
 * Put the data's sign anchors onto the left kerb of the street they belong to, and add the
 * entry signs of 区域規制 (zone 30 etc.) where a street crosses into the zone.
 */
function placeSigns(
  graph: RoadGraph,
  data: RegulationData,
  frame: LocalFrame,
  segs: LineGrid<Segment>,
  crossings: Crossing[],
): PlacedSign[] {
  const placed: PlacedSign[] = [];
  // A post never stands in another road (a junction the section starts at) or on a crosswalk.
  const isClear = (seg: Segment, s: number, foot: Vector3) =>
    graph.carriagewaysAt(foot, 0.5, seg).length === 0 &&
    !crossings.some((c) => c.seg === seg && Math.abs(c.s - s) < 3.5);
  const put = (type: number, value: number, seg: Segment, s0: number, dir: 1 | -1, aux?: AuxPlate[]) => {
    // Slide along the travel direction, past the junction, until the kerb is clear.
    let s = s0;
    let pos = new Vector3();
    let d = new Vector3();
    let foot: Vector3 | null = null;
    for (let k = 0; k < 15; k++, s += dir * 3) {
      if (s < 1 || s > seg.length - 1) break;
      ({ pos, dir: d } = graph.sample(seg, s));
      const travelHere = d.clone().multiplyScalar(dir);
      const candidate = pos.clone().add(leftOf(travelHere, seg.line.width / 2 + SIGN_KERB.value));
      if (isClear(seg, s, candidate)) {
        foot = candidate;
        break;
      }
    }
    if (!foot) return;
    const travel = d.clone().multiplyScalar(dir);
    const isDuplicate = placed.some(
      (o) =>
        o.type === type && o.value === value && o.pos.distanceTo(foot) < 15 && o.travel.dot(travel) > 0.7,
    );
    if (isDuplicate) return;
    const hasAux = aux !== undefined && aux.length > 0;
    placed.push({ type, value, pos: foot, travel, seg, s, dir, ...(hasAux ? { aux } : {}) });
  };
  for (const [type, value, lon, lat, heading] of signAnchors(data)) {
    const p = toLocal(frame, [lon, lat])[0];
    const want = headingVector(heading);
    const hit = segs.nearest(p.x, p.z, 15, (dx, dz) => Math.abs(dx * want.x + dz * want.z) > 0.7);
    if (!hit) continue;
    const seg = hit.owner;
    const { s } = graph.nearestOn(seg, p);
    const { dir: d } = graph.sample(seg, s);
    const dir: 1 | -1 = d.dot(want) >= 0 ? 1 : -1;
    // 車両進入禁止 only ever faces wrong-way traffic on a one-way street; nothing else does.
    const oneway = seg.onewayRule?.dir ?? seg.line.oneway;
    const isAgainstFlow = oneway !== 0 && oneway !== dir;
    const fits = type === SIGN.noEntry ? isAgainstFlow : !isAgainstFlow;
    if (!fits) continue;
    put(type, value, seg, s, dir);
  }
  // The closure's sign (歩行者専用, 通行止め, 車両通行止め …) at each end of a closed street that
  // joins an open one, facing traffic about to turn in, with its hours and days on a 補助標識
  // when it is not closed round the clock.
  const closureSign: Record<ClosureKind, number> = {
    [CLOSURE.pedestrianRoad]: SIGN.pedestrianRoad,
    [CLOSURE.all]: SIGN.roadClosed,
    [CLOSURE.vehicles]: SIGN.closed,
    [CLOSURE.motor]: SIGN.motorClosed,
  };
  for (const seg of graph.segments) {
    const closure = seg.closures[0];
    if (!closure || seg.length < 8) continue;
    const time = closure.time;
    for (const [node, dir, s] of [
      [seg.from, 1, 3],
      [seg.to, -1, seg.length - 3],
    ] as const) {
      const isEntrance = (graph.nodes.get(node) ?? []).some((id) => graph.segments[id].closures.length === 0);
      if (isEntrance) put(closureSign[closure.kind], 0, seg, s, dir, auxPlatesFor(closure));
      // 歩行者用道路 for the school run: the ward's 通学路 plate on the same post.
      const isSchoolRun = closure.kind === CLOSURE.pedestrianRoad && timeNote(time) !== null;
      if (isEntrance && isSchoolRun) put(SIGN.schoolRoute, 0, seg, s, dir);
    }
  }
  // Zone entrances: a zone street whose end joins a street outside the zone.
  for (const seg of graph.segments) {
    if (seg.limitKind !== "zone" || seg.limit === null || seg.length < 12) continue;
    for (const [node, dir, s] of [
      [seg.from, 1, 4],
      [seg.to, -1, seg.length - 4],
    ] as const) {
      const isEntry = (graph.nodes.get(node) ?? []).some((id) => graph.segments[id].limitKind !== "zone");
      const oneway = seg.onewayRule?.dir ?? seg.line.oneway;
      if (isEntry && (oneway === 0 || oneway === dir)) put(SIGN.speed, seg.limit, seg, s, dir);
    }
  }
  return placed;
}
