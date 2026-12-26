import {
  CENTRE_LINE_DIMENSIONS,
  MARKING_DIMENSIONS,
  MARKING_SYMBOL_DIMENSIONS,
  PAVEMENT_WIDTH_LEAST,
  SHOULDER,
} from "../law/roadStandards";
import { CROSSWALK_DEPTH, DIAMOND_LENGTH, DIAMOND_LINE } from "./streetAssumptions";
import type { KerbLine } from "./kerbLine";
import { ribbonRows } from "./ribbon";
import { carriagewayWidth, isLaneChangeBanned, laneLeftEdge, sectionOf } from "./laneChange";
import type { AppliedRegulations } from "./regulations";
import { Vector3 } from "../gpu";
import { leftOf, type RoadGraph, type Segment } from "./roads";

/**
 * Which lines are painted on a street, where, and how: a pure plan (MarkingPlan) from the segment,
 * the graph's junctions and the applied regulations. roadSurface.ts only drapes what it says on
 * the terrain; the expressway deck (P3) will take the same plan. The lane lines come from the same
 * definitions the violation check reads (laneChange.ts: the lane widths, isLaneChangeBanned), so
 * a yellow line is painted exactly where 進路変更禁止 is booked (tests/roadMarkings.test.ts).
 *
 * Offsets are metres left of the centreline, `from` / `to` metres along the segment. Lines sit on
 * the section (laneChange.ts): the 車道外側線 at the lanes' edge, a 路肩 (構造令 第8条) inside the
 * carriageway's edge, and each 車線境界線 a lane width further in from it (laneLeftEdge − k·laneWidth).
 */

/**
 * Sizes as painted, each inside the range of 標識令 別表第四・第六 (src/law/roadStandards.ts;
 * tests/roadMarkings.test.ts checks): 中央線, 車線境界線, 車道外側線, the yellow lines, 停止線,
 * 横断歩道's bars and gaps, ◇'s width and line. Not in the figures, so not checked against them:
 * the crosswalk's depth along the road and its clearance from the edges, and ◇'s length
 * (knowledge/road-standards.md).
 */
export const MARKING = {
  /** 区画線 width: 中央線, 車線境界線 (102: 0.10–0.15 m), 車道外側線 (103: 0.15–0.20 m). */
  lineWidth: 0.15,
  /** Dashed 中央線 / 車線境界線: painted and gap, urban standard 5 m + 5 m (MLIT). */
  dash: 5,
  gap: 5,
  /** 停止線 depth along the road. */
  stopDepth: 0.45,
  /** 横断歩道 (201): bars 0.45 m wide every 0.9 m (gaps 0.45 m), 0.3 m clear of each edge. */
  crosswalkBar: 0.45,
  crosswalkPitch: 0.9,
  crosswalkDepth: CROSSWALK_DEPTH.value,
  crosswalkEdge: 0.6,
  /** 車道中央線 only on carriageways of 5.5 m or more (命令 別表第三). */
  centreMinWidth: 5.5,
  /**
   * A street narrower than centreMinWidth gets 車道外側線 at its carriageway's edges where PLATEAU's
   * carriageway runs at least this far past them on each side (the 第4種 路肩, 構造令 第8条): the
   * paved band outside is the 路側帯 / 路肩 the line parts off. Aerial photos (seamlessphoto z18, 11
   * one-lane streets round 丸の内・銀座・日本橋) show white lines 4.0–5.5 m apart, near the GSI 4.3 m,
   * with PLATEAU's 5.75–8 m reaching over the band outside them (knowledge/road-shape-rules.md).
   */
  roadsideBandMin: SHOULDER.value.type4Left,
  /**
   * Where only LOD1's whole road is known (the outer wards: 68 % of street length, 2026-12-13), its
   * width takes the pavements in. A band this wide each side (路側帯's 0.75 m) and narrower than a
   * 歩道 (PAVEMENT_WIDTH_LEAST: sidewalkPlan.ts plans a raised 歩道 there instead, and no line) is
   * taken as 路側帯, which the narrow street's 車道外側線 parts off.
   */
  lod1RoadsideBandMin: 0.75,
  /**
   * …and only on carriageways this wide or more. Aerial photos of LOD1-only narrow streets
   * (2026-12-13, 17 streets) showed real 外側線 on about half of those the band rule picked, 2.8–3.8 m
   * apart; GSI's narrowest class (2.5 m, 103 km of them) leaves no room for a car between two lines.
   */
  lod1EdgeLineMinCarriageway: 3,
  /** Solid white centre line from this half width (片側 6 m 以上). */
  solidCentreHalf: 6,
  /** ◇ (210): 1.5 m across (別表第六); one outline, its line and length assumed (streetAssumptions). */
  diamondLength: DIAMOND_LENGTH.value,
  diamondWidth: MARKING_SYMBOL_DIMENSIONS.value.diamondWidth,
  diamondLine: DIAMOND_LINE.value,
} as const;

export type MarkingKind = "edge" | "centre" | "lane";
/** White, or yellow for the 規制標示 (はみ出し禁止 102, 進路変更禁止 102 の 2, 命令 別表第六). */
export type MarkingColour = "white" | "yellow";

/** A line along the street. Dashed lines start a dash at `from`. */
export type MarkingLine = {
  kind: MarkingKind;
  offset: number;
  from: number;
  to: number;
  colour: MarkingColour;
  width: number;
  dash: { length: number; gap: number } | null;
};

/** A white strip across part of the street: a 停止線 or one bar of a 横断歩道. */
export type MarkingBar = {
  kind: "stop" | "crosswalk";
  from: number;
  to: number;
  offset: number;
  width: number;
};

export type MarkingPlan = { lines: MarkingLine[]; bars: MarkingBar[] };

const EMPTY: MarkingPlan = { lines: [], bars: [] };

/** Whether a node is a junction (3 or more segments meet). */
const isJunction = (graph: RoadGraph, node: number) => (graph.nodes.get(node)?.length ?? 0) >= 3;

/** Cosine of the largest turn (30°) at which another segment at a node goes on as the same street. */
const THROUGH_COS = Math.cos((30 * Math.PI) / 180);

/** Unit direction (XZ) of a segment at its end on `node`: into the node, or out of it. */
function endDirection(seg: Segment, node: number, isInto: boolean): Vector3 {
  const atTo = seg.to === node;
  const n = seg.pts.length;
  const [a, b] = atTo ? [seg.pts[n - 2], seg.pts[n - 1]] : [seg.pts[1], seg.pts[0]];
  const into = new Vector3(b.x - a.x, 0, b.z - a.z).normalize();
  return isInto ? into : into.negate();
}

/**
 * Distance from a junction node to the kerb line of the widest road crossing there (the GSI 幅員,
 * not the carriageway: the junction box is the asphalt, and where the 幅員 includes the pavement the
 * crosswalk belongs past it). The street itself does not count, nor the segment that goes on from it
 * within 30° (the same street cut at the node): a wide street meeting a lane keeps its lines and its
 * stop line up to the lane's kerb. With no crossing road, the street's own width. The 停止線 the
 * surface paints (planMarkings) and the one the signals hold traffic at (trafficControl.ts) both
 * measure from it. Without `seg`, the widest road at the node.
 */
export function junctionClearance(graph: RoadGraph, node: number, seg?: Segment): number {
  const ids = [...new Set(graph.nodes.get(node) ?? [])];
  if (!seg) return Math.max(...ids.map((id) => graph.segments[id].line.width)) / 2 + 1.5;
  const into = endDirection(seg, node, true);
  let through: Segment | null = null;
  let best = THROUGH_COS;
  for (const id of ids) {
    const other = graph.segments[id];
    if (other === seg || other.pts.length < 2) continue;
    const straightness = endDirection(other, node, false).dot(into);
    if (straightness > best) {
      best = straightness;
      through = other;
    }
  }
  const crossing = ids.map((id) => graph.segments[id]).filter((o) => o !== seg && o !== through);
  const widest = crossing.length ? Math.max(...crossing.map((o) => o.line.width)) : seg.line.width;
  return widest / 2 + 1.5;
}

/**
 * The streets that cross `seg` at its end on `node` or turn off there: those of the node's other
 * streets not within 30° of its own line, either way. None at a node where a street's lines are only
 * cut or drawn twice (at 銀座 123 of 693 nodes with three or more streets had all in one line,
 * 2026-12-22): no 交差点, though three or more meet.
 */
export function crossingArms(graph: RoadGraph, node: number, seg: Segment): Segment[] {
  const into = endDirection(seg, node, true);
  return [...new Set(graph.nodes.get(node) ?? [])]
    .map((id) => graph.segments[id])
    .filter(
      (o) => o !== seg && o.pts.length > 1 && Math.abs(endDirection(o, node, false).dot(into)) <= THROUGH_COS,
    );
}

/** Bends sharper than this (the angle between the two streets at the node, rad) trim their lines. */
const BEND_TRIM_ANGLE = (150 * Math.PI) / 180;
/**
 * Below this angle (rad) the two segments are not a corner but a road splitting in two from a point
 * (a divided road's carriageways meeting, both nearly parallel): trimmed by |offset| / tan(α / 2) its
 * lines lost up to 53 m (136 lines over 8 m in 23 wards, 2026-12-13), so they are left whole.
 */
const BEND_TRIM_LEAST = (60 * Math.PI) / 180;

/**
 * How far short of `node` (m) a line `offset` left of `seg`'s centreline stops where the street bends
 * there (two segments and no junction): on the inside of the bend it meets the next segment's line
 * |offset| / tan(α / 2) before the node (α the angle between the two), and ran on to cross it (a
 * narrow street's 車道外側線 crossed about 1 m at a right-angled corner in 中野, 2026-12-13). The
 * outside's lines end at the node, leaving that much open outside the corner. Not at a split
 * (BEND_TRIM_LEAST).
 */
export function bendTrim(graph: RoadGraph, seg: Segment, node: number, offset: number): number {
  if (offset === 0) return 0;
  const ids = [...new Set(graph.nodes.get(node) ?? [])];
  if (ids.length !== 2) return 0;
  const other = ids.map((id) => graph.segments[id]).find((o) => o !== seg);
  if (!other || other.pts.length < 2 || seg.pts.length < 2) return 0;
  // Rays out of the node: back along this segment, and on along the other.
  const back = endDirection(seg, node, true).negate();
  const on = endDirection(other, node, false);
  const alpha = Math.acos(Math.max(-1, Math.min(1, back.dot(on))));
  if (alpha >= BEND_TRIM_ANGLE || alpha < BEND_TRIM_LEAST) return 0;
  // The line's side: left of the segment's own direction (from → to).
  const along = seg.to === node ? back.clone().negate() : back;
  const left = leftOf(along, 1);
  const isInside = Math.sign(left.dot(on)) === Math.sign(offset);
  if (!isInside) return 0;
  return Math.min(Math.abs(offset) / Math.tan(alpha / 2), seg.length / 2);
}

/** How far past a junction's clearance (m) a 停止線 or 横断歩道 still belongs to that junction. */
export const JUNCTION_REACH = 20;

/**
 * The surveyed (JARTIC) 停止線 for traffic on `seg` travelling `dir` that lies nearest the node it
 * heads into, 2 m to `reach` back from it: its distance back from the node (m), or null.
 */
export function surveyedStopBack(
  seg: Segment,
  dir: 1 | -1,
  applied: AppliedRegulations | null,
  reach: number,
): number | null {
  let best: number | null = null;
  for (const l of applied?.stopLines ?? []) {
    if (l.seg !== seg || l.dir !== dir) continue;
    // `at` runs along the travel, so the node traffic heads into is at seg.length.
    const back = seg.length - l.at;
    if (back < 2 || back > reach) continue;
    if (best === null || back < best) best = back;
  }
  return best;
}

/**
 * The surveyed 横断歩道 on `seg` nearest the node traffic travelling `dir` heads into, within
 * `reach` of it and nearer that junction's carriageway edge than the edge of the junction the
 * segment starts from (a crosswalk just out of the last junction is that junction's): its centre's
 * distance back from the node (m), or null.
 */
export function crosswalkBack(
  graph: RoadGraph,
  seg: Segment,
  dir: 1 | -1,
  applied: AppliedRegulations | null,
  reach: number,
): number | null {
  const ahead = dir === 1 ? seg.to : seg.from;
  const behind = dir === 1 ? seg.from : seg.to;
  const clearAhead = junctionClearance(graph, ahead, seg);
  const clearBehind = isJunction(graph, behind) ? junctionClearance(graph, behind, seg) : null;
  let best: number | null = null;
  for (const c of applied?.crossings ?? []) {
    if (c.seg !== seg) continue;
    const back = dir === 1 ? seg.length - c.s : c.s;
    if (back > reach) continue;
    const isBehind = clearBehind !== null && seg.length - back - clearBehind < back - clearAhead;
    if (isBehind) continue;
    if (best === null || back < best) best = back;
  }
  return best;
}

/**
 * How far (m) before the junction at `end` a street's longitudinal lines stop: at the surveyed 停止線
 * for traffic into that end where there is one (nearer or farther than the clearance), else at the
 * near edge of a surveyed 横断歩道 there, else, where the area's markings are surveyed, just past
 * the other roads' carriageway (junctionClearance + 1 m: the end has neither), else at the 停止線
 * planMarkings synthesises (2 m before the 横断歩道 it centres 2 m past the kerb line). Only a
 * surveyed 停止線 may cut past the middle.
 */
function junctionCut(graph: RoadGraph, seg: Segment, end: "from" | "to", applied: AppliedRegulations | null) {
  const node = end === "from" ? seg.from : seg.to;
  const clear = junctionClearance(graph, node, seg);
  // Traffic into `to` travels along the coordinates (dir 1), into `from` against them.
  const into = end === "to" ? 1 : -1;
  const reach = clear + JUNCTION_REACH;
  const stop = surveyedStopBack(seg, into, applied, reach);
  const crosswalk = crosswalkBack(graph, seg, into, applied, reach);
  // A surveyed stop line holds wherever it is: past the middle, the street keeps no line there.
  if (stop !== null) return stop;
  let cut: number;
  if (crosswalk !== null) cut = crosswalk + MARKING.crosswalkDepth / 2;
  else if (applied?.hasMarkings) cut = clear + 1;
  else cut = clear + 2 + MARKING.crosswalkDepth / 2 + 2;
  return Math.min(seg.length / 2, cut);
}

/**
 * The lane section can stop well inside the kerbs (呉服橋). The 幅員 alone also includes
 * sidewalks, so only extend across known 車道部・車道交差部 to the first paving on each side.
 * Keep the old pitch and phase: loading a kerb must not shift paint across the travel lanes.
 */
function extraCrosswalkBars(
  graph: RoadGraph,
  seg: Segment,
  s: number,
  kerb: KerbLine,
  side: 1 | -1,
  edge: number,
): number {
  const { crosswalkPitch: pitch, crosswalkDepth: depth, crosswalkEdge } = MARKING;
  const limit = seg.line.width / 2;
  const clearance = crosswalkEdge / 2;
  const canExtend = limit >= edge + pitch + clearance;
  if (!canExtend) return 0;
  // Use the same bisectors and end points as the drawn strip. Skip a tight turn
  // where the inside of the strip would be trimmed to prevent a fold.
  const spansLink = s < depth / 2 || s + depth / 2 > seg.length;
  if (spansLink) return 0;
  const rows = ribbonRows(graph, seg, s - depth / 2, s + depth / 2, {
    left: side > 0 ? limit : 0,
    right: side < 0 ? limit : 0,
  });
  const folds = rows.some((row) => row.keepL < 1 || row.keepR < 1);
  if (folds) return 0;
  const { pos, dir } = graph.sample(seg, s);
  const across = leftOf(dir, side);
  const step = pitch / 4;
  let fullDepth = true;
  let supported = edge;
  for (let d = edge; d <= limit + step; d += step) {
    const x = pos.x + across.x * Math.min(d, limit);
    const z = pos.z + across.z * Math.min(d, limit);
    const atKerb = kerb.isPaving(x, z);
    if (atKerb) return Math.max(0, Math.floor((supported - edge - clearance) / pitch));
    const missingRoad = !kerb.isAsphalt(x, z);
    if (missingRoad) return 0;
    // A slanting kerb or an island may meet a corner of the stripe before its middle.
    fullDepth &&= rows.every((row) => {
      const distance = d * side * row.miter;
      return kerb.isOnAsphalt(row.pos.x + row.dir.z * distance, row.pos.z - row.dir.x * distance);
    });
    if (fullDepth) supported = d;
  }
  return 0;
}

/** The bars of a 横断歩道 centred `s` along the segment, across the whole carriageway. */
export function planCrosswalk(
  seg: Segment,
  s: number,
  street?: { graph: RoadGraph; kerb: KerbLine },
): MarkingBar[] {
  const w = carriagewayWidth(seg);
  const count = Math.max(1, Math.floor((w - MARKING.crosswalkEdge) / MARKING.crosswalkPitch));
  const first = -((count - 1) * MARKING.crosswalkPitch) / 2;
  const half = MARKING.crosswalkDepth / 2;
  const bars: MarkingBar[] = [];
  const edge = -first + MARKING.crosswalkBar / 2;
  const extra = (side: 1 | -1) =>
    street ? extraCrosswalkBars(street.graph, seg, s, street.kerb, side, edge) : 0;
  const end = count + extra(1);
  for (let i = -extra(-1); i < end; i++) {
    const offset = first + i * MARKING.crosswalkPitch;
    bars.push({ kind: "crosswalk", from: s - half, to: s + half, offset, width: MARKING.crosswalkBar });
  }
  return bars;
}

/**
 * 停止線 at `s` along the segment for traffic travelling `travel` (+1 along the coordinates): from
 * the centre line (or the 中央帯) to the left 車道外側線 on a two-way street (別表第六 203's figure),
 * edge line to edge line on a one-way one.
 */
export function planStopLine(seg: Segment, s: number, travel: 1 | -1): MarkingBar {
  const edge = laneLeftEdge(seg);
  const isTwoWay = seg.oneway === 0;
  const inner = isTwoWay ? sectionOf(seg).median / 2 : -edge;
  const offset = travel * ((edge + inner) / 2);
  const width = edge - inner;
  const half = MARKING.stopDepth / 2;
  return { kind: "stop", from: s - half, to: s + half, offset, width };
}

/**
 * Lines along one street, and (where the area has no surveyed markings) a synthesised 横断歩道 and
 * 停止線 at each junction end: 車道外側線 both sides (on a carriageway under 5.5 m only these, at its
 * edges, and only where a paved band lies outside: hasRoadsideBands); 中央線 on two-way carriageways ≥ 5.5 m (yellow
 * where はみ出し禁止, else white, solid for 2+ lanes or ≥ 6 m a direction); 車線境界線 between the
 * lanes of each direction (yellow where 進路変更禁止). Markings stop short of each junction at its
 * 停止線 (junctionCut).
 */
export function planMarkings(
  graph: RoadGraph,
  seg: Segment,
  applied: AppliedRegulations | null,
  kerb?: KerbLine,
): MarkingPlan {
  const w = carriagewayWidth(seg);
  const startCut = isJunction(graph, seg.from) ? junctionCut(graph, seg, "from", applied) : 0;
  const endCut = isJunction(graph, seg.to) ? junctionCut(graph, seg, "to", applied) : 0;
  const isLong = seg.length - startCut - endCut > 4;
  if (!isLong) return EMPTY;
  const from = startCut;
  const to = seg.length - endCut;
  const dashed = { length: MARKING.dash, gap: MARKING.gap };
  const lines: MarkingLine[] = [];
  const add = (kind: MarkingKind, offset: number, colour: MarkingColour, isDashed: boolean) => {
    // At a bend (no junction) the inside line stops where it meets the next segment's (bendTrim).
    const a = startCut > 0 ? from : from + bendTrim(graph, seg, seg.from, offset);
    const z = endCut > 0 ? to : to - bendTrim(graph, seg, seg.to, offset);
    if (z - a <= 0) return;
    lines.push({
      kind,
      offset,
      from: a,
      to: z,
      colour,
      width: MARKING.lineWidth,
      dash: isDashed ? dashed : null,
    });
  };
  if (w < MARKING.centreMinWidth) {
    // A narrow street: only the 車道外側線 parting the carriageway from a paved band outside it.
    if (!hasRoadsideBands(seg)) return EMPTY;
    const at = w / 2 - MARKING.lineWidth / 2;
    add("edge", -at, "white", false);
    add("edge", at, "white", false);
    return { lines, bars: [] };
  }

  const isTwoWay = seg.oneway === 0;
  const lanes = seg.lanes;
  const section = sectionOf(seg);
  // The lanes' edge: the carriageway's edge less the 路肩 (構造令 第8条), where laneOfOffset counts from.
  const edge = laneLeftEdge(seg);
  // A one-way line with its own section (the expressway) has its own right shoulder; a street's
  // edges mirror each other.
  const hasOwnRight = !isTwoWay && seg.line.section !== undefined;
  const rightEdge = hasOwnRight ? w / 2 - section.shoulderR : edge;
  add("edge", -rightEdge, "white", false);
  add("edge", edge, "white", false);
  const median = section.median;
  const hasMedian = isTwoWay && median > 0;
  // A divided road: the 中央帯 parts the directions, each bounded by an edge line along it.
  if (hasMedian) for (const side of [-1, 1]) add("edge", side * (median / 2), "white", false);
  const hasCentreLine = isTwoWay && !hasMedian;
  if (hasCentreLine) {
    const isSolid = lanes >= 2 || w / 2 >= MARKING.solidCentreHalf;
    add("centre", 0, seg.noOvertake ? "yellow" : "white", !seg.noOvertake && !isSolid);
  }
  if (lanes >= 2) {
    const laneWidth = section.laneWidth;
    const isBanned = isLaneChangeBanned(seg);
    // From each direction's left edge line inwards; a one-way street's lanes span edge to edge.
    for (let k = 1; k < lanes; k++) {
      const inner = edge - k * laneWidth;
      const offsets = isTwoWay ? [inner, -inner] : [inner];
      for (const o of offsets) add("lane", o, isBanned ? "yellow" : "white", !isBanned);
    }
  }

  const isSurveyed = applied?.hasMarkings ?? false;
  if (isSurveyed) return { lines, bars: [] };
  const bars: MarkingBar[] = [];
  // 横断歩道 2 m beyond the kerb line, and the 停止線 2 m before it on the approaching half.
  const ends: Array<[boolean, number, 1 | -1]> = [
    [isJunction(graph, seg.from), junctionClearance(graph, seg.from, seg) + 2, 1],
    [isJunction(graph, seg.to), seg.length - junctionClearance(graph, seg.to, seg) - 2, -1],
  ];
  for (const [isEnd, at, side] of ends) {
    const isRoom = isEnd && at >= 4 && at <= seg.length - 4;
    if (!isRoom) continue;
    bars.push(...planCrosswalk(seg, at, kerb && { graph, kerb }));
    // The traffic heading into the junction moves along −side.
    bars.push(planStopLine(seg, at + side * (MARKING.crosswalkDepth / 2 + 2), side === 1 ? -1 : 1));
  }
  return { lines, bars };
}

/**
 * Whether PLATEAU's measured carriageway (LOD2 車道部) runs MARKING.roadsideBandMin or more past the
 * game's carriageway on each side, or, where only LOD1's whole road is known (pavements taken in),
 * a 路側帯's band: MARKING.lod1RoadsideBandMin up to a 歩道's PAVEMENT_WIDTH_LEAST. The fit puts the
 * centreline on PLATEAU's middle, so the band is the same both sides.
 */
export function hasRoadsideBands(seg: Segment): boolean {
  const fit = seg.plateau;
  if (fit === undefined) return false;
  const band = (fit.width - carriagewayWidth(seg)) / 2;
  if (fit.source !== "lod1") return band >= MARKING.roadsideBandMin - 1e-9;
  const isWideEnough = carriagewayWidth(seg) >= MARKING.lod1EdgeLineMinCarriageway - 1e-9;
  return isWideEnough && band >= MARKING.lod1RoadsideBandMin - 1e-9 && band < PAVEMENT_WIDTH_LEAST.value;
}

/** Half the stretch (m) a longitudinal line leaves open round a 横断歩道 the regulations place. */
const CROSSWALK_GAP_HALF = 2.6;
/** Spacing (m) along a street at which crossingGaps looks for another road's carriageway. */
const CROSSING_STEP = 1.5;
/**
 * Where a street's longitudinal lines stop, as ranges along it (m): round each 横断歩道 of the street
 * (CROSSWALK_GAP_HALF either side) and where it runs through another road's carriageway at more than
 * about 32° (big junctions are several GSI nodes joined by short links, so planMarkings' cuts at the
 * nodes miss most of the box). Yields every 48 m so the surface can spread it over frames; the rules
 * (shapeRules/rules.ts L3) run it through with gapsOf. One function, so the lines the rule measures
 * are the lines the surface draws.
 */
export function* crossingGaps(
  graph: RoadGraph,
  seg: Segment,
  crosswalks: readonly { seg: Segment; s: number }[],
): Generator<void, Array<[number, number]>> {
  const list: Array<[number, number]> = [];
  for (const c of crosswalks)
    if (c.seg === seg) list.push([c.s - CROSSWALK_GAP_HALF, c.s + CROSSWALK_GAP_HALF]);
  let start: number | null = null;
  for (let s = 0; s <= seg.length + CROSSING_STEP; s += CROSSING_STEP) {
    const checkpoint = s % 48 === 0;
    if (checkpoint) yield;
    const at = Math.min(s, seg.length);
    const { pos, dir } = graph.sample(seg, at);
    const isCrossing =
      s <= seg.length && graph.carriagewaysAt(pos, 0.5, seg).some((o) => Math.abs(o.dir.dot(dir)) < 0.85);
    if (isCrossing && start === null) start = at;
    if (!isCrossing && start !== null) {
      list.push([start - CROSSING_STEP, at + 1]);
      start = null;
    }
  }
  return list;
}

/** crossingGaps run through at once (Node tools, the rules). */
export function gapsOf(
  graph: RoadGraph,
  seg: Segment,
  crosswalks: readonly { seg: Segment; s: number }[],
): Array<[number, number]> {
  const steps = crossingGaps(graph, seg, crosswalks);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

/** The union of ranges [from, to] as disjoint ranges in order; empty ranges dropped. */
function unionOf(ranges: ReadonlyArray<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [a, b] of ranges.filter(([lo, hi]) => hi > lo).toSorted((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * How much of a street's length (m) has a longitudinal line drawn on it: the union of the plan's
 * lines from / to, less the gaps (crossingGaps). The surface interrupts each line at the gaps the
 * same way (roadSurface.ts longitudinal).
 */
export function markedLength(plan: MarkingPlan, gaps: ReadonlyArray<[number, number]>): number {
  const lined = unionOf(plan.lines.map((l): [number, number] => [l.from, l.to]));
  let length = 0;
  for (const [a, b] of lined) {
    const cuts = unionOf(gaps.map(([g0, g1]): [number, number] => [Math.max(a, g0), Math.min(b, g1)]));
    length += b - a - cuts.reduce((sum, [c0, c1]) => sum + (c1 - c0), 0);
  }
  return length;
}

/**
 * The ranges of 標識令 別表第四・第六 the plan's marks must sit inside (for the tests): lines by kind
 * and colour, and the bars and symbols by what they are.
 */
export const MARKING_LIMITS = {
  lane: MARKING_DIMENSIONS.value.laneLine,
  laneYellow: CENTRE_LINE_DIMENSIONS.value.noLaneChange,
  edge: MARKING_DIMENSIONS.value.edgeLine,
  centreDashed: CENTRE_LINE_DIMENSIONS.value.dashed,
  centreSolid: CENTRE_LINE_DIMENSIONS.value.solid,
  centreYellow: CENTRE_LINE_DIMENSIONS.value.noOvertake,
  stopLine: MARKING_SYMBOL_DIMENSIONS.value.stopLine,
  crosswalkBar: MARKING_SYMBOL_DIMENSIONS.value.crosswalkBar,
  crosswalkGap: MARKING_SYMBOL_DIMENSIONS.value.crosswalkGap,
} as const;

/**
 * How the streets' sections rest, for the log after each rebuild (road_sections): segments by
 * basis, and those whose OSM lanes differ by direction (drawn and judged with the larger count
 * both ways until P6 passes the direction through).
 */
export function sectionSummary(graph: RoadGraph): {
  segments: number;
  byBasis: Record<string, number>;
  asymmetric: number;
} {
  const byBasis: Record<string, number> = {};
  let asymmetric = 0;
  for (const seg of graph.segments) {
    const section = seg.section;
    if (!section) continue;
    byBasis[section.basis] = (byBasis[section.basis] ?? 0) + 1;
    const isAsymmetric = section.forward > 0 && section.backward > 0 && section.forward !== section.backward;
    if (isAsymmetric) asymmetric++;
  }
  return { segments: graph.segments.length, byBasis, asymmetric };
}

/**
 * Streets whose lanes reach into PLATEAU's pavement (pavement_over_lanes): at the middle of each
 * segment, a point 0.3 m inside each edge line lies in a pavement polygon. Counts where the GSI
 * 幅員 held less than the carriageway the evidence asked for, or the centreline lies off the road's
 * middle, so the pavement assumption (streetAssumptions PAVED_FROM) can be checked against PLATEAU.
 */
export function lanesUnderPavement(
  graph: RoadGraph,
  isPavement: (x: number, z: number) => boolean,
): { checked: number; under: number } {
  let checked = 0;
  let under = 0;
  for (const seg of graph.segments) {
    if (!seg.section || seg.length < 20) continue;
    checked++;
    const { pos, dir } = graph.sample(seg, seg.length / 2);
    const inside = laneLeftEdge(seg) - 0.3;
    const isUnder = [1, -1].some((side) =>
      isPavement(pos.x - dir.z * side * inside, pos.z + dir.x * side * inside),
    );
    if (isUnder) under++;
  }
  return { checked, under };
}
