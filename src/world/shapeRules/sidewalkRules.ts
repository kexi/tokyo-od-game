import { Vector3 } from "../../gpu";
import { PLANTING_STRIP } from "../../law/roadStandards";
import { KERB } from "../kerb";
import { carriagewayWidth } from "../laneChange";
import { PolygonIndex } from "../polygonIndex";
import { gapsOf, junctionClearance, MARKING } from "../roadMarkings";
import { usesGroundSurface } from "../roadClass";
import { leftOf, type RoadGraph, type Segment } from "../roads";
import { SHAPE_LIMITS } from "./limits";
import type { ShapeInput, ShapeRuleId, ShapeViolation } from "./rules";

/**
 * 歩道と縁石のルール (W2–W5, K1, K2; knowledge/sidewalk-rules.md): what the 歩道 beside a street and
 * its kerb must be, measured on the 歩道 the game draws (PLATEAU 歩道部 today; the sidewalk plan of
 * PR 2 adds the rest). W1 is S4 (歩道が車線にかからない, rules.ts). The values come from 道路構造令 and
 * 移動等円滑化基準 (src/law/roadStandards.ts) through SHAPE_LIMITS.
 *
 * Every rule reads one scan of each street's two sides (sidesOf): every SIDE_STEP m along, outward
 * from the carriageway's edge, where a 歩道 starts (within sidewalkReachM) and how wide it runs.
 * The edge follows PLATEAU LOD2's 車道部 where it runs past the drawn carriageway (edgeAt). A sample
 * is not judged where the street's lines stop (a junction box, a 横断歩道, another road's
 * carriageway: gapsOf), within a junction's clearance of either end, or where another carriageway
 * lies within FACING_REACH past the edge with no 歩道 between (a divided road's 中央帯 side, a road
 * alongside).
 */

/** Spacing (m) of a side's samples along the street. */
const SIDE_STEP = 2;
/** Step (m) of the scan across, outward from the carriageway's edge. */
const ACROSS = 0.25;
/** Step (m) of the look past the edge for another carriageway (a 中央帯, a road alongside). */
const FACING_PROBE = 1;
/**
 * How far past the edge (m) that look goes: on 丸の内〜銀座 the other carriageway of a divided road
 * lies 4–8 m off with no 歩道 between (都道316号).
 */
const FACING_REACH = 10;
/** Farthest (m) the edge follows PLATEAU's 車道部 past the drawn carriageway (edgeAt). */
const EDGE_FOLLOW_MOST = 6;
/** W4 breaks found within this (m) of one another are one. */
const SAME_PLACE = 3;
/** Step (m) along which W4 finds where a break in the 歩道 begins and ends. */
const GAP_STEP = 0.25;
/** How far past the edge (m) W4 looks for a side street's carriageway across the 歩道's line. */
const MOUTH_PROBE = 1;
/** A street meeting at more than 30° to this one is a side street's mouth, not one alongside. */
const MOUTH_SIN = Math.sin((30 * Math.PI) / 180);
/** A side judged for fewer metres than this is too short to say a 歩道 is missing (W3). */
const W3_JUDGED_LEAST = 10;

type SideSample = {
  s: number;
  /** The street's centreline point and direction at s. */
  pos: Vector3;
  dir: Vector3;
  /**
   * Lateral offset (m, outward, from the centreline) where the 歩道 starts, at the carriageway's
   * edge at the nearest (what lies on the lanes is S4's); 0 with no 歩道.
   */
  inner: number;
  /** The 歩道's width (m) across from `inner`; 0 where no 歩道 lies within reach. */
  width: number;
  /**
   * The 歩道 reaches onto the lanes (S4): the street is not where PLATEAU's paving says, so W2 does
   * not judge its width. With `width` 0, a 歩道 lies only on the lanes: there is one (W3, W4).
   */
  onLanes: boolean;
};

/** One side of a street: a sample every SIDE_STEP m, null where the side is not judged. */
export type SidewalkSide = { seg: Segment; side: 1 | -1; step: number; samples: Array<SideSample | null> };

const round2 = (v: number) => Math.round(v * 100) / 100;

function violationAt(input: ShapeInput, rule: ShapeRuleId, seg: Segment, at: Vector3, value: number) {
  const g = input.frame.toGeodetic(new Vector3(at.x, 0, at.z));
  return { rule, seg: seg.id, lat: g.lat, lon: g.lon, value: round2(value) };
}

/** The sidewalk polygons as an index, once per input. */
const indexes = new WeakMap<ShapeInput, (x: number, z: number) => boolean>();
function onSidewalkOf(input: ShapeInput): (x: number, z: number) => boolean {
  const known = indexes.get(input);
  if (known) return known;
  const index = new PolygonIndex(
    input.sidewalks.map((p) => ({ kind: "sidewalk" as const, rings: p.rings })),
    input.frame,
  );
  const has = (x: number, z: number) => index.has(x, z);
  indexes.set(input, has);
  return has;
}

/** The kerb's height over the carriageway at a 歩道's edge: the input's, else the drawn KERB. */
const kerbOf = (input: ShapeInput): ((x: number, z: number) => number) => {
  const { kerbAt, cutDowns } = input;
  if (kerbAt) return kerbAt;
  return cutDowns ? (x, z) => cutDowns.kerbAt(x, z) : () => KERB;
};

/**
 * Half the carriageway (m) the 歩道 lies beside: the lanes' (carriagewayWidth), or PLATEAU's 車道部
 * where the street is fitted to a wider one (the band between is 停車帯 or 路肩, not 歩道).
 */
export function sidewalkEdge(seg: Segment): number {
  const fit = seg.plateau;
  const plateau = fit && fit.source !== "lod1" ? fit.width : 0;
  return Math.max(carriagewayWidth(seg), plateau) / 2;
}

/** A junction's clearance at a street's end (junctionClearance), or 0 where it is no junction. */
export function endClearance(graph: RoadGraph, seg: Segment, node: number): number {
  const isJunction = new Set(graph.nodes.get(node) ?? []).size >= 3;
  return isJunction ? junctionClearance(graph, node, seg) : 0;
}

/**
 * Where the 歩道 lies across from the carriageway's edge (`half` from the centreline) at a
 * centreline point: scanned outward every ACROSS m from near the centreline (the centreline is moved
 * onto PLATEAU's carriageway by its largest offset along the segment, plateauRoads.ts, and a street
 * placed off PLATEAU's paving can lie over its 歩道), in steps that meet the edge (else a 歩道
 * starting at the edge began a step inside it and read as on the lanes), the first point on a 歩道
 * within sidewalkReachM past the edge starts it, and it runs as far as the points stay on one (at
 * most sidewalkWidestM: what lies beyond is a plaza, not another 歩道). The width is what lies past
 * the edge; a piece ending on the lanes is skipped, and pieces parted by no more than a 植樹帯 count
 * as one 歩道 as wide as its widest piece.
 */
function scanAcross(
  pos: Vector3,
  dir: Vector3,
  side: 1 | -1,
  half: number,
  onSidewalk: (x: number, z: number) => boolean,
): { inner: number; width: number; onLanes: boolean } {
  const p = new Vector3();
  const left = new Vector3();
  const at = (off: number) => p.copy(pos).add(leftOf(dir, side * off, left));
  const first = -Math.floor(half / ACROSS);
  const reach = Math.round(SHAPE_LIMITS.sidewalkReachM / ACROSS);
  const most = Math.round(SHAPE_LIMITS.sidewalkWidestM / ACROSS);
  let isOnLanesOnly = false;
  for (let k = first; k < reach; k++) {
    const inner = half + k * ACROSS;
    const start = at(inner + ACROSS / 2);
    if (!onSidewalk(start.x, start.z)) continue;
    let n = 1;
    while (n < most) {
      const q = at(inner + (n + 0.5) * ACROSS);
      if (!onSidewalk(q.x, q.z)) break;
      n++;
    }
    // Only what lies past the edge is the 歩道 beside the street; a piece wholly on the lanes is
    // S4's, and the scan goes on past it.
    const outer = inner + n * ACROSS;
    if (outer < half + ACROSS) {
      isOnLanesOnly = true;
      k += n;
      continue;
    }
    const from = Math.max(inner, half);
    // A 植樹帯 or a kerbside strip (PLATEAU draws some as their own pieces) may part the paving: the
    // pieces within PLANTING_STRIP of each other are one 歩道, and its width is the widest piece's.
    const onLanes = inner < half;
    let widest = { inner: from, width: outer - from, onLanes };
    if (n >= most) return widest;
    let end = outer;
    const gapMost = Math.round(PLANTING_STRIP.value / ACROSS);
    while (end - from < SHAPE_LIMITS.sidewalkWidestM) {
      let gap = 0;
      while (gap <= gapMost) {
        const q = at(end + (gap + 0.5) * ACROSS);
        if (onSidewalk(q.x, q.z)) break;
        gap++;
      }
      if (gap > gapMost || gap === 0) break;
      const next = end + gap * ACROSS;
      let m = 1;
      while (m < most) {
        const q = at(next + (m + 0.5) * ACROSS);
        if (!onSidewalk(q.x, q.z)) break;
        m++;
      }
      if (m * ACROSS > widest.width) widest = { inner: next, width: m * ACROSS, onLanes };
      end = next + m * ACROSS;
    }
    return widest;
  }
  // Only a piece on the lanes: a 歩道 is there, but the street lies over it (S4).
  return isOnLanesOnly ? { inner: half, width: 0, onLanes: true } : { inner: 0, width: 0, onLanes: false };
}

/** PLATEAU LOD2's 車道部 and 車道交差部 as an index, once per input (null without road areas). */
const carriageways = new WeakMap<ShapeInput, ((x: number, z: number) => boolean) | null>();
function onCarriagewayOf(input: ShapeInput): ((x: number, z: number) => boolean) | null {
  if (carriageways.has(input)) return carriageways.get(input) ?? null;
  const areas = (input.roadAreas ?? []).filter((a) => a.kind === "carriageway" || a.kind === "junction");
  const index = areas.length ? new PolygonIndex(areas, input.frame) : null;
  const has = index ? (x: number, z: number) => index.has(x, z) : null;
  carriageways.set(input, has);
  return has;
}

/**
 * cos of the turn (the outgoing directions' angle from opposite) below which a street meeting this
 * one at a node goes on from it: about 45°. A bend just past it still continues the street; a
 * branch leaving the node the same way (a slip road, a road alongside sharing its first node) does
 * not.
 */
const CONTINUE_COS = 0.7;
/** A street shorter than this (m) between two nodes is a link the street continues through. */
const SHORT_LINK = 20;
/** |cos| above which another carriageway runs alongside: the side faces it (about 30°). */
const PARALLEL_COS = 0.85;

/** The streets whose carriageway covers `seg`'s centreline point `pos` (its twins drawn over it). */
function streetsUnder(graph: RoadGraph, seg: Segment, pos: Vector3): Set<number> {
  return new Set(graph.carriagewaysAt(pos, 0, seg).map((o) => o.seg.id));
}

/** The direction (unit) in which `seg` leaves `node`. */
function leaving(graph: RoadGraph, seg: Segment, node: number): Vector3 {
  const s = Math.min(3, seg.length / 2);
  if (seg.from === node) return graph.sample(seg, s).dir.clone();
  return graph
    .sample(seg, seg.length - s)
    .dir.clone()
    .negate();
}

/**
 * How near (m) the node where it meets this street a continuation is the same street: its rounded
 * end and the bend lie here; farther on it may run alongside (two streets 12 m apart joined at an
 * end, 35.66636,139.76509), and there it is another street.
 */
const CONTINUE_NEAR = 20;

const continuationCache = new WeakMap<RoadGraph, Map<number, Map<number, Vector3>>>();

/** A node's point: the end of a segment there. */
const nodePoint = (seg: Segment, node: number) =>
  seg.from === node ? seg.pts[0] : (seg.pts.at(-1) as Vector3);

/**
 * The segments that continue `seg` as one street: met at either end with a turn under about 45°
 * (CONTINUE_COS), and on through links shorter than SHORT_LINK (a street cut twice at close
 * nodes), each with the point of the node where it meets the street. Their rounded ends bulge beside
 * this one; counted as another street, they made 1 km of 中央帯 sides 6 km on 丸の内〜銀座, and
 * dropped street ends as facing.
 */
function continuationsOf(graph: RoadGraph, seg: Segment): Map<number, Vector3> {
  let byGraph = continuationCache.get(graph);
  if (!byGraph) continuationCache.set(graph, (byGraph = new Map()));
  const known = byGraph.get(seg.id);
  if (known) return known;
  const out = new Map<number, Vector3>();
  const walk = (from: Segment, node: number, run: number) => {
    const out1 = leaving(graph, from, node);
    for (const id of graph.nodes.get(node) ?? []) {
      if (id === seg.id || out.has(id)) continue;
      const next = graph.segments[id];
      if (next.from === next.to) continue;
      const isOn = out1.dot(leaving(graph, next, node)) < -CONTINUE_COS;
      if (!isOn) continue;
      out.set(id, nodePoint(next, node));
      const far = next.from === node ? next.to : next.from;
      if (next.length < SHORT_LINK && run + next.length < SHORT_LINK * 2) walk(next, far, run + next.length);
    }
  };
  if (seg.from !== seg.to) {
    walk(seg, seg.from, 0);
    walk(seg, seg.to, 0);
  }
  byGraph.set(seg.id, out);
  return out;
}

/**
 * Another street's carriageway at (x, z), not one continuing this street within CONTINUE_NEAR of
 * where it meets it (continuationsOf):
 * `alongside` when one runs within about 30° of `dir` (PARALLEL_COS), else `across` (a street
 * crossing at a junction), else null. Not a street whose carriageway covers this one's centreline
 * there (`under`, streetsUnder): GSI draws some streets twice over one another, and the twin is the
 * same street (taken as one alongside, it dropped 1.07 km of sides on 丸の内〜銀座).
 */
function otherStreetAt(
  graph: RoadGraph,
  seg: Segment,
  p: Vector3,
  dir: Vector3,
  under: ReadonlySet<number>,
): "alongside" | "across" | null {
  const same = continuationsOf(graph, seg);
  let found: "alongside" | "across" | null = null;
  for (const o of graph.carriagewaysAt(p, 0, seg)) {
    const meets = same.get(o.seg.id);
    const isSame = meets !== undefined && Math.hypot(p.x - meets.x, p.z - meets.z) < CONTINUE_NEAR;
    if (isSame || under.has(o.seg.id)) continue;
    if (Math.abs(o.dir.dot(dir)) > PARALLEL_COS) return "alongside";
    found = "across";
  }
  return found;
}

/**
 * The carriageway's edge (m from the centreline) on one side at a centreline point: `half`
 * (sidewalkEdge), or farther where PLATEAU LOD2's 車道部 runs on past it with no 歩道 on it (a
 * street drawn narrower than PLATEAU's carriageway and not fitted to it, a bus bay), by at most
 * EDGE_FOLLOW_MOST. Following it stops at another street's carriageway; `facing`: one running
 * alongside (the other half of a divided road, PLATEAU drawing both as one 車道部), so the side
 * faces it and takes no 歩道. A street crossing at a junction only stops it.
 */
function edgeAt(
  graph: RoadGraph,
  seg: Segment,
  pos: Vector3,
  dir: Vector3,
  side: 1 | -1,
  half: number,
  onSidewalk: (x: number, z: number) => boolean,
  onCarriageway: ((x: number, z: number) => boolean) | null,
): { edge: number; facing: boolean } {
  if (!onCarriageway) return { edge: half, facing: false };
  const under = streetsUnder(graph, seg, pos);
  const p = new Vector3();
  const left = new Vector3();
  let edge = half;
  while (edge < half + EDGE_FOLLOW_MOST) {
    p.copy(pos).add(leftOf(dir, side * (edge + ACROSS / 2), left));
    if (onSidewalk(p.x, p.z) || !onCarriageway(p.x, p.z)) break;
    // Another street: the other half of a divided road alongside is faced; a street crossing at a
    // junction only ends the edge (its 横断歩道's ends are judged, K2).
    const other = otherStreetAt(graph, seg, p, dir, under);
    if (other === "alongside") return { edge, facing: true };
    if (other === "across") break;
    edge += ACROSS;
  }
  return { edge, facing: false };
}

/**
 * Whether another street's carriageway running alongside lies within FACING_REACH past the edge with
 * no 歩道 between: the 中央帯 side of a divided road, or a road alongside. Such a side takes no 歩道, so it is not
 * judged. Probed every metre outward; a 歩道 met first ends the look.
 */
function facesCarriageway(
  graph: RoadGraph,
  seg: Segment,
  pos: Vector3,
  dir: Vector3,
  side: 1 | -1,
  edge: number,
  onSidewalk: (x: number, z: number) => boolean,
): boolean {
  const under = streetsUnder(graph, seg, pos);
  const p = new Vector3();
  const left = new Vector3();
  for (let off = FACING_PROBE; off <= FACING_REACH; off += FACING_PROBE) {
    p.copy(pos).add(leftOf(dir, side * (edge + off), left));
    if (onSidewalk(p.x, p.z)) return false;
    if (otherStreetAt(graph, seg, p, dir, under) === "alongside") return true;
  }
  return false;
}

const sideCache = new WeakMap<ShapeInput, SidewalkSide[]>();

/** Both sides of every street the surface lays (not closed to traffic), scanned once per input. */
export function sidesOf(input: ShapeInput): SidewalkSide[] {
  const known = sideCache.get(input);
  if (known) return known;
  const { graph, applied } = input;
  const onSidewalk = onSidewalkOf(input);
  const crosswalks = applied?.crossings ?? [];
  const onCarriageway = onCarriagewayOf(input);
  const out: SidewalkSide[] = [];
  for (const seg of graph.segments) {
    if (!usesGroundSurface(seg.line) || seg.closed) continue;
    const half = sidewalkEdge(seg);
    const gaps = gapsOf(graph, seg, crosswalks);
    const clearFrom = endClearance(graph, seg, seg.from);
    const clearTo = seg.length - endClearance(graph, seg, seg.to);
    const n = Math.max(1, Math.round(seg.length / SIDE_STEP));
    const step = seg.length / n;
    for (const side of [1, -1] as const) {
      const samples: Array<SideSample | null> = [];
      for (let i = 0; i < n; i++) {
        const s = (i + 0.5) * step;
        const isOpen = s < clearFrom || s > clearTo || gaps.some(([a, b]) => s >= a && s <= b);
        if (isOpen) {
          samples.push(null);
          continue;
        }
        const { pos, dir } = graph.sample(seg, s);
        const { edge, facing } = edgeAt(graph, seg, pos, dir, side, half, onSidewalk, onCarriageway);
        const across = scanAcross(pos, dir, side, edge, onSidewalk);
        const isFacing =
          facing ||
          (across.width === 0 &&
            !across.onLanes &&
            facesCarriageway(graph, seg, pos, dir, side, edge, onSidewalk));
        samples.push(isFacing ? null : { s, pos: pos.clone(), dir: dir.clone(), ...across });
      }
      out.push({ seg, side, step, samples });
    }
  }
  sideCache.set(input, out);
  return out;
}

/** A point at `off` m outward from a sample's centreline point, on its side. */
function outward(sample: SideSample, side: 1 | -1, off: number): Vector3 {
  return sample.pos.clone().add(leftOf(sample.dir, side * off, new Vector3()));
}

/** Whether a 歩道 lies beside the street at a sample: past the edge, or only on the lanes (S4). */
const hasSidewalk = (s: { width: number; onLanes: boolean }) => s.width > 0 || s.onLanes;

/** Runs of consecutive samples that pass `isIn`, each as [first, last] indices. */
function runsOf(
  samples: ReadonlyArray<SideSample | null>,
  isIn: (s: SideSample) => boolean,
): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let start = -1;
  for (let i = 0; i <= samples.length; i++) {
    const sample = i < samples.length ? samples[i] : null;
    const isInside = sample !== null && isIn(sample);
    if (isInside && start < 0) start = i;
    if (!isInside && start >= 0) {
      runs.push([start, i - 1]);
      start = -1;
    }
  }
  return runs;
}

/**
 * W2: a 歩道 narrower than sidewalkLeastWidthM (移動等円滑化基準 第4条's 1.5 m) for
 * sidewalkNarrowRunM or more along a side. Where the 歩道 reaches onto the lanes the street lies off
 * PLATEAU's paving (S4 counts it) and the width says nothing, so it is not judged. The value is the
 * narrowest width (m), where it is.
 */
export function narrowSidewalks(input: ShapeInput): ShapeViolation[] {
  const out: ShapeViolation[] = [];
  for (const { seg, side, step, samples } of sidesOf(input)) {
    const narrow = (s: SideSample) => s.width > 0 && !s.onLanes && s.width < SHAPE_LIMITS.sidewalkLeastWidthM;
    for (const [a, b] of runsOf(samples, narrow)) {
      if ((b - a + 1) * step < SHAPE_LIMITS.sidewalkNarrowRunM) continue;
      let worst = samples[a] as SideSample;
      for (let i = a; i <= b; i++) {
        const sample = samples[i] as SideSample;
        if (sample.width < worst.width) worst = sample;
      }
      const at = outward(worst, side, worst.inner + worst.width / 2);
      out.push(violationAt(input, "W2", seg, at, worst.width));
    }
  }
  return out;
}

/** The share of a side's judged samples that have a 歩道, and how long it is judged (m). */
function shareOf({ step, samples }: SidewalkSide): { share: number; judgedM: number } {
  const judged = samples.filter((s): s is SideSample => s !== null);
  const paved = judged.filter(hasSidewalk).length;
  return { share: judged.length ? paved / judged.length : 0, judgedM: judged.length * step };
}

/** Streets the law gives a 歩道 on each side in the game's reading: a carriageway of 5.5 m or more. */
const needsSidewalks = (seg: Segment) =>
  carriagewayWidth(seg) >= MARKING.centreMinWidth && seg.length >= SHAPE_LIMITS.markedMinLengthM;

/**
 * W3: a side of a street of 5.5 m or more (構造令 第11条第1項: a 第四種 road has a 歩道 on each side;
 * whether a street is 第四級 is not in the data) with a 歩道 along less than sidewalkShareMin of
 * what is judged. One violation a side; the value is the share, at the side's middle.
 */
export function missingSidewalks(input: ShapeInput): ShapeViolation[] {
  const out: ShapeViolation[] = [];
  for (const side of sidesOf(input)) {
    if (!needsSidewalks(side.seg)) continue;
    const { share, judgedM } = shareOf(side);
    if (judgedM < W3_JUDGED_LEAST || round2(share) >= SHAPE_LIMITS.sidewalkShareMin) continue;
    const half = sidewalkEdge(side.seg);
    const { pos, dir } = input.graph.sample(side.seg, side.seg.length / 2);
    const at = pos.clone().add(leftOf(dir, side.side * (half + 1), new Vector3()));
    out.push(violationAt(input, "W3", side.seg, at, share));
  }
  return out;
}

/**
 * W4: a side that has a 歩道 (sidewalkShareMin of it) breaks off for more than sidewalkGapM away
 * from junctions and crossings: a run with no 歩道 between two runs with one (a run reaching the
 * judged part's end is a corner, not a gap). A side street's mouth in the run is a junction too: what
 * counts is the longest part of it on neither (holeIn). The value is that length (m), at the run's
 * middle.
 */
export function sidewalkGaps(input: ShapeInput): ShapeViolation[] {
  const out: ShapeViolation[] = [];
  const found: Vector3[] = [];
  const onSidewalk = onSidewalkOf(input);
  for (const side of sidesOf(input)) {
    if (round2(shareOf(side).share) < SHAPE_LIMITS.sidewalkShareMin) continue;
    const { seg, samples } = side;
    const half = sidewalkEdge(seg);
    /** Whether a 歩道 lies beside the street at s (scanned as the samples are). */
    const onCarriageway = onCarriagewayOf(input);
    const isPaved = (s: number) => {
      const { pos, dir } = input.graph.sample(seg, s);
      const { edge } = edgeAt(input.graph, seg, pos, dir, side.side, half, onSidewalk, onCarriageway);
      return hasSidewalk(scanAcross(pos, dir, side.side, edge, onSidewalk));
    };
    for (const [a, b] of runsOf(samples, (s) => !hasSidewalk(s))) {
      const before = samples[a - 1];
      const after = samples[b + 1];
      const isClosed = !!before && hasSidewalk(before) && !!after && hasSidewalk(after);
      if (!isClosed || !before || !after) continue;
      // The break's ends found to GAP_STEP between the samples either side of it.
      let from = (samples[a] as SideSample).s;
      while (from - GAP_STEP > before.s && !isPaved(from - GAP_STEP)) from -= GAP_STEP;
      let to = (samples[b] as SideSample).s;
      while (to + GAP_STEP < after.s && !isPaved(to + GAP_STEP)) to += GAP_STEP;
      const length = holeIn(input.graph, seg, side.side, half, from, to);
      if (round2(length) <= SHAPE_LIMITS.sidewalkGapM) continue;
      const mid = samples[Math.floor((a + b) / 2)] as SideSample;
      const at = outward(mid, side.side, half + 1);
      // Two streets drawn over each other (a split way, a ramp's line) find one break twice.
      const isSeen = found.some((p) => p.distanceTo(at) < SAME_PLACE);
      if (isSeen) continue;
      found.push(at);
      out.push(violationAt(input, "W4", seg, at, length));
    }
  }
  return out;
}

/**
 * The longest part (m) of a break from `from` to `to` along a side that is not another street's
 * mouth: where a side street meets the street (often with no node between them on the lines), its
 * carriageway crosses the 歩道's line, and the 歩道 rightly stops either side of it. What is left
 * either side is the hole (a 歩道 stopping short of the corner). GAP_STEP to the step.
 */
function holeIn(
  graph: RoadGraph,
  seg: Segment,
  side: 1 | -1,
  half: number,
  from: number,
  to: number,
): number {
  const q = new Vector3();
  const left = new Vector3();
  let longest = 0;
  let run = 0;
  for (let s = from; s <= to + 1e-6; s += GAP_STEP) {
    const { pos, dir } = graph.sample(seg, Math.min(seg.length, s));
    q.copy(pos).add(leftOf(dir, side * (half + MOUTH_PROBE), left));
    const isMouth = graph
      .carriagewaysAt(q, 0, seg)
      .some((o) => Math.abs(o.dir.x * dir.z - o.dir.z * dir.x) > MOUTH_SIN);
    run = isMouth ? 0 : run + GAP_STEP;
    longest = Math.max(longest, run);
  }
  return longest;
}

/**
 * W5: a 歩道 steeper along than sidewalkGradePct (移動等円滑化基準 第6条: 5 %, 8 % where
 * unavoidable) over sidewalkGradeWindowM of drawn ground, read at the 歩道's middle. Counted only:
 * the 歩道 follows the ground the street does. Not judged on a bridge or over water, nor without
 * heights. One violation a side; the value is the steepest grade (%).
 */
export function steepSidewalks(input: ShapeInput): ShapeViolation[] {
  const { heightAt, isOverWater } = input;
  if (!heightAt) return [];
  const out: ShapeViolation[] = [];
  for (const { seg, side, step, samples } of sidesOf(input)) {
    if (seg.line.bridge) continue;
    const span = Math.max(1, Math.round(SHAPE_LIMITS.sidewalkGradeWindowM / step));
    const heights = samples.map((s) => {
      if (s === null || s.width === 0) return null;
      const p = outward(s, side, s.inner + s.width / 2);
      if (isOverWater?.(p.x, p.z)) return null;
      return heightAt(p.x, p.z);
    });
    let worst = 0;
    let where: Vector3 | null = null;
    for (let i = 0; i + span < samples.length; i++) {
      const window = heights.slice(i, i + span + 1);
      if (window.some((h) => h === null)) continue;
      const grade = (Math.abs((heights[i + span] as number) - (heights[i] as number)) / (span * step)) * 100;
      if (grade <= worst) continue;
      worst = grade;
      const mid = samples[i + Math.floor(span / 2)] as SideSample;
      where = outward(mid, side, mid.inner + mid.width / 2);
    }
    if (where && round2(worst) > SHAPE_LIMITS.sidewalkGradePct)
      out.push(violationAt(input, "W5", seg, where, worst));
  }
  return out;
}

/**
 * K1: a 歩道's kerb stands lower than kerbLeastM (移動等円滑化基準 第7条, 15 cm) or higher than
 * kerbMostM (25 cm, on a bridge or in a tunnel) over the carriageway, read at the 歩道's edge (the
 * input's kerbAt, else the drawn KERB). Crossings are not judged here (K2), nor where their
 * cut-downs lower the kerb (the input's cutDowns, kerbCutDowns.ts). One violation a side; the value
 * is the height furthest out of the range (m).
 */
export function kerbHeights(input: ShapeInput): ShapeViolation[] {
  const kerbAt = kerbOf(input);
  const { cutDowns } = input;
  const out: ShapeViolation[] = [];
  for (const { seg, side, samples } of sidesOf(input)) {
    let worst: { off: number; kerb: number; at: Vector3 } | null = null;
    for (const s of samples) {
      if (s === null || s.width === 0) continue;
      const at = outward(s, side, s.inner + ACROSS / 2);
      const isCutDown = cutDowns !== undefined && cutDowns.kerbAt(at.x, at.z) < KERB;
      if (isCutDown) continue;
      const kerb = kerbAt(at.x, at.z);
      const off = Math.max(SHAPE_LIMITS.kerbLeastM - kerb, kerb - SHAPE_LIMITS.kerbMostM);
      if (round2(kerb) >= SHAPE_LIMITS.kerbLeastM && round2(kerb) <= SHAPE_LIMITS.kerbMostM) continue;
      if (!worst || off > worst.off) worst = { off, kerb, at };
    }
    if (worst) out.push(violationAt(input, "K1", seg, worst.at, worst.kerb));
  }
  return out;
}

/**
 * K2: where a 横断歩道 (the applied regulations' crossings) reaches a 歩道, the 歩道's edge stands
 * over the carriageway by more than crosswalkStepM (移動等円滑化基準 第9条, 2 cm): read on the
 * crosswalk's line, at the first point on a 歩道 within sidewalkReachM past each carriageway edge.
 * One violation an end; the value is the step (m).
 */
export function crosswalkKerbs(input: ShapeInput): ShapeViolation[] {
  const { graph, applied } = input;
  const crossings = applied?.crossings ?? [];
  if (crossings.length === 0) return [];
  const onSidewalk = onSidewalkOf(input);
  const onCarriageway = onCarriagewayOf(input);
  const kerbAt = kerbOf(input);
  const out: ShapeViolation[] = [];
  for (const c of crossings) {
    if (!usesGroundSurface(c.seg.line)) continue;
    const half = sidewalkEdge(c.seg);
    const { pos, dir } = graph.sample(c.seg, c.s);
    for (const side of [1, -1] as const) {
      const { edge, facing } = edgeAt(graph, c.seg, pos, dir, side, half, onSidewalk, onCarriageway);
      if (facing) continue;
      const { width, inner } = scanAcross(pos, dir, side, edge, onSidewalk);
      if (width === 0) continue;
      const at = pos.clone().add(leftOf(dir, side * (inner + ACROSS / 2), new Vector3()));
      const step = kerbAt(at.x, at.z);
      if (round2(step) <= SHAPE_LIMITS.crosswalkStepM) continue;
      out.push(violationAt(input, "K2", c.seg, at, step));
    }
  }
  return out;
}

/**
 * How much of the streets that take a 歩道 (needsSidewalks) has one, side by side: the judged
 * length and the length with a 歩道 (km), for the check tool's summary.
 */
export function sidewalkCoverage(input: ShapeInput): { judgedKm: number; sidewalkKm: number } {
  let judged = 0;
  let paved = 0;
  for (const { seg, step, samples } of sidesOf(input)) {
    if (!needsSidewalks(seg)) continue;
    for (const s of samples) {
      if (s === null) continue;
      judged += step;
      if (hasSidewalk(s)) paved += step;
    }
  }
  return { judgedKm: round2(judged / 1000), sidewalkKm: round2(paved / 1000) };
}
