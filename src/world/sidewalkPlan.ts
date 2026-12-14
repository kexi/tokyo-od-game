import { Vector3 } from "../gpu";
import type { LocalFrame } from "../geo/frame";
import { CYCLE_PAVEMENT_WIDTH, PAVEMENT_WIDTH, PAVEMENT_WIDTH_LEAST } from "../law/roadStandards";
import { carriagewayWidth } from "./laneChange";
import type { PavementPolygon } from "./pavements";
import { PolygonIndex } from "./polygonIndex";
import { MARKING } from "./roadMarkings";
import { usesGroundSurface } from "./roadClass";
import { leftOf, type RoadGraph, type Segment } from "./roads";
import { endClearance, sidewalkEdge } from "./shapeRules/sidewalkRules";

/**
 * 歩道の計画 (knowledge/sidewalk-rules.md, PR 2): for each side of each street, the 歩道 it has and
 * where that comes from, and the paving to draw where PLATEAU LOD2 draws none. In order of the
 * evidence:
 *
 * 1. PLATEAU LOD2's 歩道部 (pavements.ts): drawn as it is. A street fitted to LOD2's 車道部, or lying
 *    on it (drawn narrower than it), takes no other 歩道: LOD2 surveys the whole road, so a side with
 *    no 歩道部 has none.
 * 2. PLATEAU LOD1's whole road (every ward, pavements included): where the street is placed by it
 *    (Segment.plateau source "lod1"), what lies past the carriageway each side is the 歩道 when it is
 *    at least PAVEMENT_WIDTH_LEAST (1.5 m) wide, else a 路側帯 and no 歩道.
 * 3. The rule (構造令 第11条): a carriageway of MARKING.centreMinWidth (5.5 m) or more has a 歩道 on
 *    each side, PAVEMENT_WIDTH's 3.5 m on a 国道・都道 or a carriageway of BUSY_CARRIAGEWAY_M,
 *    CYCLE_PAVEMENT_WIDTH's 3 m where JARTIC 81 lets bicycles on it, else 2 m. Narrower streets have
 *    none (most of Tokyo's back streets: a 路側帯 at most).
 *
 * A planned 歩道 is cut where it would lie on another street's carriageway or LOD2's road areas, where
 * another carriageway lies within FACING_GAP past it (a 中央帯), within a junction's
 * clearance, where something stands on it (`isOpen`: a building), or where PLATEAU's own 歩道 lies
 * within reach. The planned paving is drawn as PLATEAU's is (Pavements: raised a kerb, a collider).
 */

/** Spacing (m) of the plan's samples along a street. */
const STEP = 2;
/** How far past the edge (m) a PLATEAU 歩道 makes the side PLATEAU's (SHAPE_LIMITS.sidewalkReachM). */
const PLATEAU_REACH = 3.5;
/** Step (m) of that look across. */
const ACROSS = 0.5;
/**
 * 仮定: a carriageway this wide (m) or more carries the traffic of a road whose 歩道 is 3.5 m
 * (構造令 第11条第3項 「歩行者の交通量が多い道路」; the data has no pedestrian counts). Four lanes of
 * 3.25 m.
 */
export const BUSY_CARRIAGEWAY_M = 13;
/**
 * 仮定: the widest (m) a 歩道 read from LOD1's band is drawn. LOD1's road reaches the 官民境界, and a
 * wider band holds a 植樹帯, a 停車帯 or a forecourt the data does not tell apart; 4.5 m is a 3.5 m
 * 歩道 with its 並木 (第11条第4項 1.5 m) less the kerb.
 */
export const LOD1_WIDEST_M = 4.5;
/**
 * How far past a planned 歩道 (m) another carriageway makes the side a 中央帯's or a road's alongside:
 * a 歩道 there would be an island between two carriageways.
 */
const FACING_GAP = 3;
/** PLATEAU LOD2's road areas: a street on them is surveyed. */
const LOD2_ROAD_KINDS: ReadonlySet<string> = new Set(["carriageway", "junction", "island"]);
/** Longest piece (m) a planned 歩道 is drawn in. */
const PIECE = 20;
/** Shortest run (m) of a planned 歩道: shorter pieces are left out (a driveway's worth). */
const SHORTEST_RUN = 6;

export type SidewalkSource = "plateau" | "lod1" | "rule" | "none";

/** One side of one street in the plan. */
export type PlannedSide = {
  seg: Segment;
  side: 1 | -1;
  source: SidewalkSource;
  /** Width (m) of the planned 歩道 (0 for "plateau" and "none": PLATEAU's own, or none). */
  width: number;
  /** Where along the street (m) the planned 歩道 is drawn, as [from, to] runs. */
  runs: Array<[number, number]>;
};

export type SidewalkPlanInput = {
  graph: RoadGraph;
  frame: LocalFrame;
  /** PLATEAU LOD2's 歩道部 (and 島), lon/lat. */
  paving: ReadonlyArray<{ rings: number[][] }>;
  /**
   * PLATEAU LOD2's road areas (車道部・車道交差部・島; LOD1's whole roads are left out): a street lying
   * on them is surveyed, and its 歩道 is PLATEAU's (none planned); nor is one planned onto them.
   */
  roadAreas?: ReadonlyArray<{ kind: string; rings: number[][] }>;
  /** Whether nothing stands at (x, z) (a building, water): absent, everywhere is open. */
  isOpen?: (x: number, z: number) => boolean;
};

export type SidewalkPlan = { sides: PlannedSide[]; polygons: PavementPolygon[] };

/** The route classes the plan gives a 3.5 m 歩道: 国道 and 都道 (PLATEAU's name, else GSI's class). */
export const isMainRoad = (seg: Pick<Segment, "line" | "plateauRoute">) =>
  /^(国道|都道)/.test(seg.plateauRoute ?? "") ||
  seg.line.kind === "national" ||
  seg.line.kind === "prefectural";

/** The 歩道 a side takes, before what is in the way: where from, and how wide. */
export function sidewalkFor(seg: Segment): { source: SidewalkSource; width: number } {
  const fit = seg.plateau;
  const isLod2 = fit !== undefined && fit.source !== "lod1";
  if (isLod2) return { source: "plateau", width: 0 };
  const carriageway = carriagewayWidth(seg);
  if (fit?.source === "lod1") {
    const band = (fit.width - carriageway) / 2;
    const isPavement = band >= PAVEMENT_WIDTH_LEAST.value;
    return isPavement
      ? { source: "lod1", width: Math.min(band, LOD1_WIDEST_M) }
      : { source: "none", width: 0 };
  }
  if (carriageway < MARKING.centreMinWidth) return { source: "none", width: 0 };
  const isBusy = isMainRoad(seg) || carriageway >= BUSY_CARRIAGEWAY_M;
  const width = isBusy
    ? PAVEMENT_WIDTH.value.busy
    : seg.rules.some((r) => r.code === 81)
      ? CYCLE_PAVEMENT_WIDTH.value.other
      : PAVEMENT_WIDTH.value.other;
  return { source: "rule", width };
}

/**
 * How far past another street's carriageway (m) a planned 歩道 keeps: the asphalt is drawn to the
 * wider of its 幅員 and its lanes, and the kerb stands a little off it.
 */
const KEEP_OFF = 0.25;

/**
 * Whether (x, z) is on another street's carriageway (or within KEEP_OFF of it), the carriageway
 * taken as the widest of the GSI 幅員, the lanes (carriagewayWidth: JARTIC's can be wider) and
 * PLATEAU's fit (sidewalkEdge). Not even a twin's or the next segment's: paving on lanes is S4's.
 */
function isOnOtherLanes(graph: RoadGraph, seg: Segment, q: Vector3, alongDir?: Vector3): boolean {
  return graph.carriagewaysAt(q, OTHER_LOOK, seg).some((o) => {
    const isAcross =
      alongDir !== undefined && Math.abs(o.dir.x * alongDir.z - o.dir.z * alongDir.x) > ALONG_SIN;
    if (isAcross) return false;
    const half = Math.max(o.seg.line.width / 2, sidewalkEdge(o.seg));
    return graph.nearestOn(o.seg, q).dist < half + KEEP_OFF;
  });
}

/**
 * A carriageway past a planned 歩道 makes it a 中央帯's or a road alongside's only when it runs
 * along the street (within 30°): a side street's end just past the 歩道 is a junction's mouth, and
 * cutting the 歩道 for it left 5–12 m holes (W4) where the side street does not reach the lanes.
 */
const ALONG_SIN = Math.sin((30 * Math.PI) / 180);

/** Cell (m) of the fold check's centreline points: wider than any edge (half a carriageway). */
const FOLD_CELL = 12;
/** How far past a street's 幅員 (m) the look for its carriageway goes (lanes wider than it). */
const OTHER_LOOK = 6;

/** The plan in steps (one a street), for FrameWork.run; planSidewalks runs it at once. */
export function* planSidewalkSteps(input: SidewalkPlanInput): Generator<void, SidewalkPlan> {
  const { graph, frame, isOpen } = input;
  const plateau = new PolygonIndex(
    input.paving.map((p) => ({ kind: "sidewalk" as const, rings: p.rings })),
    frame,
  );
  const lod2 = new PolygonIndex(
    (input.roadAreas ?? [])
      .filter((a) => LOD2_ROAD_KINDS.has(a.kind))
      .map((a) => ({ kind: "road" as const, rings: a.rings })),
    frame,
  );
  const sides: PlannedSide[] = [];
  const polygons: PavementPolygon[] = [];
  const p = new Vector3();
  const left = new Vector3();
  for (const seg of graph.segments) {
    if (!usesGroundSurface(seg.line) || seg.closed || seg.line.bridge || seg.line.tunnel) continue;
    yield;
    const planned = sidewalkFor(seg);
    const edge = sidewalkEdge(seg);
    const clearFrom = endClearance(graph, seg, seg.from);
    const clearTo = seg.length - endClearance(graph, seg, seg.to);
    const n = Math.max(1, Math.round(seg.length / STEP));
    const step = seg.length / n;
    for (const side of [1, -1] as const) {
      const drawn: PlannedSide = { seg, side, source: planned.source, width: planned.width, runs: [] };
      sides.push(drawn);
      if (planned.width === 0) continue;
      const at = (pos: Vector3, dir: Vector3, off: number) => p.copy(pos).add(leftOf(dir, side * off, left));
      // The street's centreline every metre in cells of FOLD_CELL m, for the fold check below.
      const line = new Map<string, Vector3[]>();
      const cellOf = (x: number, z: number) => `${Math.floor(x / FOLD_CELL)},${Math.floor(z / FOLD_CELL)}`;
      for (let t = 0; t <= seg.length; t += 1) {
        const c = graph.sample(seg, t).pos.clone();
        const key = cellOf(c.x, c.z);
        const list = line.get(key);
        if (list) list.push(c);
        else line.set(key, [c]);
      }
      /** Whether q lies farther than the edge from every point of the centreline. */
      const isOffOwn = (q: Vector3) => {
        const cx = Math.floor(q.x / FOLD_CELL);
        const cz = Math.floor(q.z / FOLD_CELL);
        for (let dx = -1; dx <= 1; dx++)
          for (let dz = -1; dz <= 1; dz++)
            for (const c of line.get(`${cx + dx},${cz + dz}`) ?? [])
              if (Math.hypot(c.x - q.x, c.z - q.z) < edge - KEEP_OFF) return false;
        return true;
      };
      /**
       * Whether the 歩道 across the street at s is clear, every ACROSS m: off its own lanes (on the
       * inside of a sharp bend the offset folds back over them), on no other street's carriageway,
       * with nothing standing there.
       */
      const isClearAt = (s: number) => {
        const { pos, dir } = graph.sample(seg, s);
        for (let off = edge + ACROSS / 2; off < edge + planned.width; off += ACROSS) {
          const q = at(pos, dir, off);
          const isClear =
            isOffOwn(q) &&
            !lod2.has(q.x, q.z) &&
            !isOnOtherLanes(graph, seg, q) &&
            (isOpen?.(q.x, q.z) ?? true);
          if (!isClear) return false;
        }
        // Another carriageway just past it: the side faces a 中央帯 or a road alongside, not 民地.
        for (let off = edge + planned.width + 1; off <= edge + planned.width + FACING_GAP; off += 1)
          if (isOnOtherLanes(graph, seg, at(pos, dir, off), dir)) return false;
        return true;
      };
      // The piece between two samples' bounds is drawn whole: its bounds are checked too.
      const bounds: boolean[] = [];
      for (let i = 0; i <= n; i++) bounds.push(isClearAt(Math.min(i * step, seg.length - 0.01)));
      const isFree: boolean[] = [];
      let hasPlateau = false;
      for (let i = 0; i < n; i++) {
        const s = (i + 0.5) * step;
        if (s < clearFrom || s > clearTo) {
          isFree.push(false);
          continue;
        }
        const { pos, dir } = graph.sample(seg, s);
        // On LOD2's carriageway, or PLATEAU's own 歩道 within reach: the side is PLATEAU's here
        // (a street drawn narrower than LOD2's carriageway has its 歩道 past that, or none).
        let isPlateau = lod2.has(pos.x, pos.z);
        for (let off = edge + ACROSS / 2; off < edge + PLATEAU_REACH && !isPlateau; off += ACROSS) {
          const q = at(pos, dir, off);
          isPlateau = plateau.has(q.x, q.z);
        }
        hasPlateau ||= isPlateau;
        isFree.push(!isPlateau && bounds[i] && bounds[i + 1] && isClearAt(s));
      }
      for (const [a, b] of runsOf(isFree)) {
        const from = a === 0 ? 0 : a * step;
        const to = b === n - 1 ? seg.length : (b + 1) * step;
        if (to - from < SHORTEST_RUN) continue;
        drawn.runs.push([from, to]);
        // In pieces of at most PIECE m: a long strip's box holds hundreds of points to test.
        const pieces = Math.ceil((to - from) / PIECE);
        for (let k = 0; k < pieces; k++) {
          const a0 = from + ((to - from) * k) / pieces;
          const b0 = from + ((to - from) * (k + 1)) / pieces;
          polygons.push({
            kind: "sidewalk",
            rings: [strip(graph, frame, seg, side, a0, b0, edge, planned.width)],
          });
        }
      }
      // PLATEAU's 歩道 along the side and nothing left to fill: the side is PLATEAU's.
      if (hasPlateau && drawn.runs.length === 0) drawn.source = "plateau";
    }
  }
  return { sides, polygons };
}

/** The plan at once (tests, the check tool). */
export function planSidewalks(input: SidewalkPlanInput): SidewalkPlan {
  const steps = planSidewalkSteps(input);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

/** Runs of consecutive true entries, as [first, last] indices. */
function runsOf(flags: ReadonlyArray<boolean>): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= flags.length; i++) {
    const isIn = i < flags.length && flags[i];
    if (isIn && start < 0) start = i;
    if (!isIn && start >= 0) {
      runs.push([start, i - 1]);
      start = -1;
    }
  }
  return runs;
}

/**
 * The 歩道 from `from` to `to` along a street, `edge` to `edge + width` out on one side, as one ring
 * in lon/lat: the inner edge forward, the outer edge back, a point every STEP m.
 */
function strip(
  graph: RoadGraph,
  frame: LocalFrame,
  seg: Segment,
  side: 1 | -1,
  from: number,
  to: number,
  edge: number,
  width: number,
): number[] {
  const n = Math.max(1, Math.ceil((to - from) / STEP));
  const inner: number[] = [];
  const outer: number[] = [];
  const q = new Vector3();
  const left = new Vector3();
  for (let i = 0; i <= n; i++) {
    const { pos, dir } = graph.sample(seg, from + ((to - from) * i) / n);
    for (const [list, off] of [
      [inner, edge],
      [outer, edge + width],
    ] as const) {
      const g = frame.toGeodetic(q.copy(pos).add(leftOf(dir, side * off, left)));
      list.push(g.lon, g.lat);
    }
  }
  const back: number[] = [];
  for (let k = outer.length - 2; k >= 0; k -= 2) back.push(outer[k], outer[k + 1]);
  return [...inner, ...back];
}

/** The planned 歩道's length (km) by where it comes from, both sides counted, for the logs. */
export function planSummary(plan: SidewalkPlan): Record<"lod1" | "rule", number> & { polygons: number } {
  const km = { lod1: 0, rule: 0 };
  for (const s of plan.sides) {
    if (s.source !== "lod1" && s.source !== "rule") continue;
    km[s.source] += s.runs.reduce((sum, [a, b]) => sum + (b - a), 0) / 1000;
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return { lod1: round(km.lod1), rule: round(km.rule), polygons: plan.polygons.length };
}
