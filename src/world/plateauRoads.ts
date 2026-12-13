import { Vector3 } from "../gpu";
import type { LocalFrame } from "../geo/frame";
import { resolveSection } from "./laneChange";
import type { RoadAreaKind, RoadAreaPolygon } from "./pavements";
import { PolygonIndex } from "./polygonIndex";
import { isExpressway, usesGroundSurface } from "./roadClass";
import { isExpresswayName } from "../game/roadNames";
import { leftOf, type RoadGraph, type Segment } from "./roads";

/** Samples along a segment (m apart), and none this close to either end (the junction's box). */
const FIT_STEP = 2;
const FIT_END_SKIP = 3;
/** Across the street, steps of this much (m). */
const FIT_ACROSS = 0.25;
/** How far past the 幅員's half the carriageway is looked for and walked (m). */
const FIT_SEEK_EXTRA = 3;
/** Another street within this angle runs alongside: the walk stops halfway to it. */
const PARALLEL_COS = Math.cos((25 * Math.PI) / 180);
/**
 * A fit is taken where it found PLATEAU's carriageway at this share of at least FIT_MIN_SAMPLES
 * samples, the samples agree (their offsets' p10–p90 within FIT_SPREAD m: the median stands for
 * them), and the move is at least FIT_MIN_SHIFT (less is not worth bending the line) and at most
 * FIT_MAX_SHIFT and half the 幅員.
 */
const FIT_COVERED = 0.6;
const FIT_MIN_SAMPLES = 3;
const FIT_SPREAD = 1.5;
const FIT_MIN_SHIFT = 0.3;
const FIT_MAX_SHIFT = 4;
/** The moved centreline leaves and rejoins GSI's at no more than this slope (3°). */
const SHIFT_SLOPE = Math.tan((3 * Math.PI) / 180);
/** A junction's move along a street fades out over this much of it (m). */
const ALONG_FADE = 15;
/** Where the move bends a piece, a point at least every this many metres along it. */
const SHIFT_SPACING = 4;

/** Which road areas a fit walks: where it starts, what it crosses, what is a 島, what is a junction box. */
type FitKinds = {
  carriageway: ReadonlySet<RoadAreaKind>;
  roadway: ReadonlySet<RoadAreaKind>;
  island: ReadonlySet<RoadAreaKind>;
  junction: ReadonlySet<RoadAreaKind>;
};
/** LOD2: the 車道部, through its 島, away from the 車道交差部. */
const LOD2_KINDS: FitKinds = {
  carriageway: new Set(["carriageway"]),
  roadway: new Set(["carriageway", "island"]),
  island: new Set(["island"]),
  junction: new Set(["junction"]),
};
/** LOD1: the whole road (pavements included), away from its 交差部. */
const LOD1_KINDS: FitKinds = {
  carriageway: new Set(["road"]),
  roadway: new Set(["road"]),
  island: new Set(),
  junction: new Set(["roadJunction"]),
};
/** Areas that carry a route and a section (gml_name, sectionType), LOD2's first. */
const NAMED_LOD2: ReadonlySet<RoadAreaKind> = new Set(["carriageway", "junction"]);
const NAMED_LOD1: ReadonlySet<RoadAreaKind> = new Set(["road", "roadJunction"]);
const ANY_ROAD: ReadonlySet<RoadAreaKind> = new Set(["carriageway", "junction", "island"]);

/** PLATEAU's road areas in the frame, asked which kind a ground point is on. */
export function roadAreaIndex(
  areas: readonly RoadAreaPolygon[],
  frame: LocalFrame,
): PolygonIndex<RoadAreaKind, RoadAreaPolygon> {
  return new PolygonIndex<RoadAreaKind, RoadAreaPolygon>(areas, frame);
}

/** Whether (x, z) is on PLATEAU's road (carriageway, junction box or 島). */
export const isOnPlateauRoad = (
  index: PolygonIndex<RoadAreaKind, RoadAreaPolygon>,
  x: number,
  z: number,
): boolean => index.has(x, z, ANY_ROAD);

/**
 * What PLATEAU's carriageway is across one segment: at each sample (every FIT_STEP m, not in a
 * junction box), the carriageway's two edges found by walking out from the nearest 車道部 through
 * 車道部 and 島 (a median's 島 belongs to the street), never past the 幅員's half and FIT_SEEK_EXTRA,
 * nor past halfway to another street running alongside (a divided road drawn as two lines, a
 * service road), and ending on 車道部 (a 島 at the kerb is not carriageway). `offset` is the middle
 * of the two edges, left of the coords positive; `width` the distance between them; `median` the 島
 * between them. Medians of the per-sample values; `spread` the offsets' p10–p90; `covered` the
 * samples that found a carriageway, of `samples`.
 */
export type CarriagewayFit = {
  samples: number;
  covered: number;
  offset: number;
  width: number;
  median: number;
  spread: number;
};

export function fitSegment(
  graph: RoadGraph,
  seg: Segment,
  index: PolygonIndex<RoadAreaKind, RoadAreaPolygon>,
  kinds: FitKinds = LOD2_KINDS,
): CarriagewayFit | null {
  const { carriageway: CARRIAGEWAY, roadway: ROADWAY, island: ISLAND, junction: JUNCTION } = kinds;
  if (!usesGroundSurface(seg.line)) return null;
  const usable = seg.length - 2 * FIT_END_SKIP;
  const empty = { samples: 0, covered: 0, offset: 0, width: 0, median: 0, spread: 0 };
  if (usable <= 0) return empty;
  const n = Math.max(1, Math.round(usable / FIT_STEP));
  const offsets: number[] = [];
  const widths: number[] = [];
  const medians: number[] = [];
  const left = new Vector3();
  const p = new Vector3();
  let samples = 0;
  const reach = seg.line.width / 2 + FIT_SEEK_EXTRA;
  for (let i = 0; i <= n; i++) {
    const s = FIT_END_SKIP + (usable * i) / n;
    const { pos, dir } = graph.sample(seg, s);
    const isIn = (lateral: number, kinds: ReadonlySet<RoadAreaKind>) => {
      const q = p.copy(pos).add(leftOf(dir, lateral, left));
      return index.has(q.x, q.z, kinds);
    };
    if (isIn(0, JUNCTION)) continue;
    samples++;
    const { limitL, limitR } = alongsideLimits(graph, seg, pos, dir, reach);
    // The carriageway nearest the centreline.
    let start: number | null = null;
    for (let d = 0; start === null && (d <= limitL || d <= limitR); d += FIT_ACROSS) {
      if (d <= limitL && isIn(d, CARRIAGEWAY)) start = d;
      else if (d > 0 && d <= limitR && isIn(-d, CARRIAGEWAY)) start = -d;
    }
    if (start === null) continue;
    const walk = (sign: 1 | -1, limit: number) => {
      let at = start;
      let lastCarriageway = start;
      let island = 0;
      let islandSinceCarriageway = 0;
      // `limit` bounds how far out on this side (sign · lateral), wherever the walk started.
      while (sign * (at + sign * FIT_ACROSS) <= limit && isIn(at + sign * FIT_ACROSS, ROADWAY)) {
        at += sign * FIT_ACROSS;
        const isIsland = isIn(at, ISLAND) && !isIn(at, CARRIAGEWAY);
        if (isIsland) islandSinceCarriageway += FIT_ACROSS;
        else {
          lastCarriageway = at;
          island += islandSinceCarriageway;
          islandSinceCarriageway = 0;
        }
      }
      return { edge: lastCarriageway + (sign * FIT_ACROSS) / 2, island };
    };
    const l = walk(1, limitL);
    const r = walk(-1, limitR);
    offsets.push((l.edge + r.edge) / 2);
    widths.push(l.edge - r.edge);
    medians.push(l.island + r.island);
  }
  const sorted = offsets.toSorted((a, b) => a - b);
  const spread = sorted.length
    ? sorted[Math.floor(0.9 * (sorted.length - 1))] - sorted[Math.floor(0.1 * (sorted.length - 1))]
    : 0;
  return {
    samples,
    covered: offsets.length,
    offset: median(offsets),
    width: median(widths),
    median: median(medians),
    spread,
  };
}

/**
 * How far left and right (m) the walk across a segment at `pos` may go: `reach`, and no farther than
 * halfway to another street (not one joined to this segment) running alongside within 25°.
 */
function alongsideLimits(
  graph: RoadGraph,
  seg: Segment,
  pos: Vector3,
  dir: Vector3,
  reach: number,
): { limitL: number; limitR: number } {
  let limitL = reach;
  let limitR = reach;
  const isJoined = (o: Segment) =>
    o.from === seg.from || o.from === seg.to || o.to === seg.from || o.to === seg.to;
  for (const other of graph.groundSegmentsNear(pos, 2 * reach)) {
    if (other === seg || !usesGroundSurface(other.line) || isJoined(other)) continue;
    const near = nearestOn(other, pos);
    if (!near || near.dist > 2 * reach) continue;
    const isAlongside = Math.abs(near.dir.dot(dir)) >= PARALLEL_COS;
    if (!isAlongside) continue;
    // Its side and distance across this street.
    const lateral = (near.point.x - pos.x) * dir.z - (near.point.z - pos.z) * dir.x;
    if (lateral > 0) limitL = Math.min(limitL, lateral / 2);
    else limitR = Math.min(limitR, -lateral / 2);
  }
  return { limitL, limitR };
}

/** The point of a segment nearest p, its distance and the segment's direction there. */
function nearestOn(seg: Segment, p: Vector3): { point: Vector3; dist: number; dir: Vector3 } | null {
  let best: { point: Vector3; dist: number; dir: Vector3 } | null = null;
  for (let i = 1; i < seg.pts.length; i++) {
    const a = seg.pts[i - 1];
    const b = seg.pts[i];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const len2 = abx * abx + abz * abz;
    if (len2 < 1e-9) continue;
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * abx + (p.z - a.z) * abz) / len2));
    const point = new Vector3(a.x + abx * t, 0, a.z + abz * t);
    const dist = Math.hypot(point.x - p.x, point.z - p.z);
    if (!best || dist < best.dist) {
      const len = Math.sqrt(len2);
      best = { point, dist, dir: new Vector3(abx / len, 0, abz / len) };
    }
  }
  return best;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Whether a fit is good enough to move the street onto PLATEAU's carriageway and take its width. */
export function isUsableFit(seg: Segment, fit: CarriagewayFit | null): fit is CarriagewayFit {
  if (!fit || fit.samples < FIT_MIN_SAMPLES) return false;
  const isCovered = fit.covered / fit.samples >= FIT_COVERED;
  const isConsistent = fit.spread <= FIT_SPREAD;
  const isWithinReach = Math.abs(fit.offset) <= Math.min(FIT_MAX_SHIFT, seg.line.width / 2);
  return isCovered && isConsistent && isWithinReach;
}

export type PlateauFitSummary = {
  /** Street segments PLATEAU's carriageway was fitted to (their section takes its width). */
  fitted: number;
  /** Segments whose centreline moved (by more than 5 cm somewhere), and the largest move (m). */
  moved: number;
  maxShift: number;
  /** Fitted segments whose PLATEAU width the GSI 幅員 capped. */
  capped: number;
  /** Chains of streets joined end to end between junctions. */
  chains: number;
  /** Junctions and dead ends moved with their streets. */
  movedNodes: number;
  /** Streets placed by LOD1's whole road where LOD2 has no carriageway (no width evidence). */
  fromLod1: number;
  /** Streets given PLATEAU's route (Segment.plateauRoute). */
  named: number;
  /**
   * GSI's 橋 and トンネル flags against PLATEAU's section on the same streets (a check, nothing is
   * changed): on both, on GSI's only, on PLATEAU's only.
   */
  sections: {
    bridgeBoth: number;
    bridgeGsiOnly: number;
    bridgePlateauOnly: number;
    tunnelBoth: number;
    tunnelGsiOnly: number;
    tunnelPlateauOnly: number;
  };
  /** Each moved segment's GSI points, for matching the regulations on them (applyRegulations). */
  originals: Map<Segment, Vector3[]>;
};

/**
 * Fit the streets to PLATEAU's carriageway, before the regulations are applied (so stop lines,
 * crosswalks and posts are placed on the moved line): each street segment PLATEAU covers well
 * (isUsableFit) takes its carriageway's width and 中央帯 as section evidence (Segment.plateau,
 * resolveSection), and the centreline is moved sideways onto the carriageway's middle.
 *
 * The move is along chains of segments joined end to end (a street GSI cut at points of no
 * junction): an offset profile through the fitted segments' middles (0 at a segment PLATEAU covers
 * but does not fit, nothing at one too short to measure), 0 at the chain's two ends (junctions and
 * dead ends: where their streets agree, junctionMoves moves the node itself, so every street
 * meeting there moves its end alike and still meets), and nowhere steeper than 3°. Why not move
 * each segment by its own offset and taper at both its ends: 880 fitted segments are under 20 m,
 * and their tapers kinked the line by up to 25° (design review). Why move the junctions: with
 * every chain back at 0 there, the streets could reach their carriageway only 20 m from each
 * junction at 1 m, and the sidewalks on the lanes went down by a quarter only (2026-12-10).
 */
export function fitGraphToPlateau(
  graph: RoadGraph,
  areas: readonly RoadAreaPolygon[],
  frame: LocalFrame,
): PlateauFitSummary {
  const summary: PlateauFitSummary = {
    fitted: 0,
    moved: 0,
    maxShift: 0,
    capped: 0,
    chains: 0,
    movedNodes: 0,
    fromLod1: 0,
    named: 0,
    sections: {
      bridgeBoth: 0,
      bridgeGsiOnly: 0,
      bridgePlateauOnly: 0,
      tunnelBoth: 0,
      tunnelGsiOnly: 0,
      tunnelPlateauOnly: 0,
    },
    originals: new Map(),
  };
  if (areas.length === 0) return summary;
  const index = roadAreaIndex(areas, frame);
  const fits = new Map<Segment, CarriagewayFit>();
  // LOD2's carriageway where it fits; else LOD1's whole road, for where the street lies only (its
  // width takes the pavements in, so it is no evidence of the carriageway's).
  const fromLod1 = new Set<Segment>();
  for (const seg of graph.segments) {
    const fit = fitSegment(graph, seg, index);
    if (!fit) continue;
    const isLod2Usable = isUsableFit(seg, fit);
    // LOD1 only where LOD2 found no carriageway at all (below).
    const hasLod2 = fit.covered > 0;
    if (isLod2Usable || hasLod2) {
      fits.set(seg, fit);
      continue;
    }
    // Where LOD2 is there but does not fit (spread, coverage), LOD1's whole road, pavements and all,
    // moved lanes onto LOD2's sidewalks (S4 949 → 960): so LOD1 only where LOD2 found nothing.
    const lod1 = fitSegment(graph, seg, index, LOD1_KINDS);
    // A LOD1 road narrower than half the 幅員 is a walk the street alongside cut short, not this road.
    const isLod1Usable = isUsableFit(seg, lod1) && lod1 !== null && lod1.width >= seg.line.width / 2;
    if (isLod1Usable) fromLod1.add(seg);
    fits.set(seg, isLod1Usable ? lod1 : fit);
  }
  for (const [seg, fit] of fits) {
    if (!isUsableFit(seg, fit)) continue;
    if (fromLod1.has(seg)) {
      summary.fromLod1++;
      seg.plateau = { width: fit.width, median: 0, shift: 0, source: "lod1" };
      continue;
    }
    summary.fitted++;
    if (fit.width > seg.line.width) summary.capped++;
    seg.plateau = { width: fit.width, median: fit.median, shift: 0 };
    const section = resolveSection(seg.line.width, seg.line.oneway, { plateau: seg.plateau });
    seg.section = section;
    seg.lanes = section.lanes;
  }
  nameStreets(graph, index, summary);
  const chains = chainsOf(graph);
  // Junctions move by LOD2's carriageway only: LOD1's whole roads moved them in grids of narrow
  // streets and kinked the short chains between (世田谷 3 × 3 tiles: S1 3 → 30).
  const carriagewayFits = new Map([...fits].filter(([seg]) => !fromLod1.has(seg)));
  const nodeMoves = junctionMoves(graph, chains, carriagewayFits);
  summary.movedNodes = nodeMoves.size;
  for (const chain of chains) {
    summary.chains++;
    const moved = moveChain(graph, chain, fits, nodeMoves, summary.originals);
    summary.moved += moved.segments;
    summary.maxShift = Math.max(summary.maxShift, moved.max);
  }
  return summary;
}

type ChainLink = { seg: Segment; forward: boolean };

/** The laid streets in chains joined end to end at nodes where nothing else meets. */
function chainsOf(graph: RoadGraph): ChainLink[][] {
  const segById = new Map(graph.segments.map((s) => [s.id, s]));
  const streetsAt = (node: number) =>
    [...new Set(graph.nodes.get(node) ?? [])]
      .map((id) => segById.get(id))
      .filter((s): s is Segment => s !== undefined);
  /** The other street through a node where exactly two laid streets end, else null. */
  const through = (node: number, from: Segment): Segment | null => {
    const here = streetsAt(node);
    const isThrough = here.length === 2 && here.every((s) => usesGroundSurface(s.line) && s.from !== s.to);
    return isThrough ? (here.find((s) => s !== from) ?? null) : null;
  };
  const seen = new Set<Segment>();
  const chains: ChainLink[][] = [];
  for (const start of graph.segments) {
    if (seen.has(start) || !usesGroundSurface(start.line)) continue;
    seen.add(start);
    const chain: ChainLink[] = [{ seg: start, forward: true }];
    // Forward from start's end, then backward from its start.
    for (const ahead of [true, false]) {
      let seg = start;
      let node = ahead ? start.to : start.from;
      for (;;) {
        const next = through(node, seg);
        if (!next || seen.has(next)) break;
        seen.add(next);
        const forward = next.from === node;
        const link = { seg: next, forward: ahead ? forward : !forward };
        if (ahead) chain.push(link);
        else chain.unshift(link);
        seg = next;
        node = forward ? next.to : next.from;
      }
    }
    chains.push(chain);
  }
  return chains;
}

/** Move one chain's centreline onto PLATEAU's carriageway (fitGraphToPlateau). */
function moveChain(
  graph: RoadGraph,
  chain: ChainLink[],
  fits: ReadonlyMap<Segment, CarriagewayFit>,
  nodeMoves: ReadonlyMap<number, Vector3>,
  originals: Map<Segment, Vector3[]>,
): { segments: number; max: number } {
  // The chain's points in its own direction, each segment's first point shared with the last's end.
  const pts: Vector3[] = [];
  const firstOf: number[] = [];
  for (const { seg, forward } of chain) {
    const own = forward ? seg.pts : seg.pts.toReversed();
    firstOf.push(Math.max(0, pts.length - 1));
    pts.push(...(pts.length === 0 ? own : own.slice(1)));
  }
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const total = cum[cum.length - 1];
  // The two end nodes' moves (junctionMoves), and how far across the chain each is.
  const first = chain[0];
  const last = chain[chain.length - 1];
  const startNode = first.forward ? first.seg.from : first.seg.to;
  const endNode = last.forward ? last.seg.to : last.seg.from;
  const startMove = nodeMoves.get(startNode) ?? new Vector3();
  const endMove = nodeMoves.get(endNode) ?? new Vector3();
  const across = (move: Vector3, a: Vector3, b: Vector3) => {
    const d = new Vector3().subVectors(b, a).setY(0).normalize();
    return move.x * d.z - move.z * d.x;
  };
  const startOffset = across(startMove, pts[0], pts[1]);
  const endOffset = across(endMove, pts[pts.length - 2], pts[pts.length - 1]);
  // Control points: each segment PLATEAU measured, at its middle.
  const controls: Array<{ s: number; offset: number }> = [{ s: 0, offset: startOffset }];
  chain.forEach(({ seg, forward }, k) => {
    const fit = fits.get(seg);
    if (!fit || fit.samples === 0) return;
    const isMoved = isUsableFit(seg, fit) && Math.abs(fit.offset) >= FIT_MIN_SHIFT;
    const offset = isMoved ? (forward ? fit.offset : -fit.offset) : 0;
    controls.push({ s: cum[firstOf[k]] + seg.length / 2, offset });
  });
  controls.push({ s: total, offset: endOffset });
  const hasMove = controls.some((c) => c.offset !== 0) || startMove.lengthSq() > 0 || endMove.lengthSq() > 0;
  if (!hasMove) return { segments: 0, max: 0 };
  // The profile on a metre grid: through the controls, then no steeper than SHIFT_SLOPE.
  const n = Math.max(1, Math.ceil(total));
  const step = total / n;
  const profile: number[] = [];
  let c = 0;
  for (let i = 0; i <= n; i++) {
    const s = i * step;
    while (c + 1 < controls.length - 1 && controls[c + 1].s <= s) c++;
    const a = controls[c];
    const b = controls[Math.min(c + 1, controls.length - 1)];
    const t = b.s > a.s ? Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s))) : 0;
    profile.push(a.offset + (b.offset - a.offset) * t);
  }
  // Both ends stay at 0 and each pass pulls a value toward its neighbour, until no step is steeper
  // than SHIFT_SLOPE: one pass each way is not enough, the second undoing the first near an end.
  const most = SHIFT_SLOPE * step;
  const clampTo = (i: number, j: number) => {
    const next = Math.min(profile[j] + most, Math.max(profile[j] - most, profile[i]));
    const change = Math.abs(next - profile[i]);
    profile[i] = next;
    return change;
  };
  for (let round = 0; round < 64; round++) {
    profile[0] = startOffset;
    profile[n] = endOffset;
    let change = 0;
    for (let i = 1; i < n; i++) change = Math.max(change, clampTo(i, i - 1));
    for (let i = n - 1; i > 0; i--) change = Math.max(change, clampTo(i, i + 1));
    if (change < 1e-9) break;
  }
  profile[0] = startOffset;
  profile[n] = endOffset;
  // Ends too far apart for the slope (a node shrink that did not settle): the straight line between
  // them, the gentlest there is, rather than a step at one end.
  const isUnreachable = Math.abs(endOffset - startOffset) > most * n + 1e-9;
  if (isUnreachable)
    for (let i = 0; i <= n; i++) profile[i] = startOffset + ((endOffset - startOffset) * i) / n;
  const offsetAt = (s: number) => {
    const x = Math.min(n, Math.max(0, s / step));
    const i = Math.min(n - 1, Math.floor(x));
    return profile[i] + (profile[i + 1] - profile[i]) * (x - i);
  };
  // Each point moves along the normal of its two neighbours' chord; a piece the move bends gets
  // points every SHIFT_SPACING m, so a straight segment between two GSI points can bend too.
  // The ends go where their node goes, along the street too: that part fades out over the first and
  // last ALONG_FADE m (never more than half the fade, so no piece is squeezed backwards), so the short
  // pieces by a junction are stretched or shortened, not turned.
  const fade = Math.max(1e-6, Math.min(ALONG_FADE, total / 2));
  const along = (move: Vector3, a: Vector3, b: Vector3) => {
    const d = new Vector3().subVectors(b, a).setY(0).normalize();
    const value = move.x * d.x + move.z * d.z;
    return Math.max(-fade / 2, Math.min(fade / 2, value));
  };
  const startAlong = along(startMove, pts[0], pts[1]);
  const endAlong = along(endMove, pts[pts.length - 2], pts[pts.length - 1]);
  const alongAt = (s: number) =>
    startAlong * Math.max(0, 1 - s / fade) + endAlong * Math.max(0, 1 - (total - s) / fade);
  // Across along the bisector of the two pieces, widened as a mitre (1 / cos of half the turn, at
  // most twice), so each piece moves parallel to itself and a corner keeps its angle.
  const moved = pts.map((p, i) => {
    const prev = new Vector3().subVectors(p, pts[Math.max(0, i - 1)]).setY(0);
    const next = new Vector3().subVectors(pts[Math.min(pts.length - 1, i + 1)], p).setY(0);
    if (prev.lengthSq() < 1e-12) prev.copy(next);
    if (next.lengthSq() < 1e-12) next.copy(prev);
    prev.normalize();
    next.normalize();
    const dir = new Vector3().addVectors(prev, next);
    if (dir.lengthSq() < 1e-9) dir.copy(next);
    dir.normalize();
    const mitre = 1 / Math.max(0.5, dir.dot(next));
    // The ends go exactly where their node goes, so every street meeting there still meets.
    if (i === 0) return p.clone().add(startMove);
    if (i === pts.length - 1) return p.clone().add(endMove);
    const offset = offsetAt(cum[i]);
    const slide = alongAt(cum[i]);
    if (Math.abs(offset) < 1e-6 && Math.abs(slide) < 1e-6) return p.clone();
    return p
      .clone()
      .add(leftOf(dir, offset * mitre))
      .addScaledVector(dir, slide);
  });
  const between = (i: number): Vector3[] => {
    const len = cum[i + 1] - cum[i];
    const isBent = [cum[i], (cum[i] + cum[i + 1]) / 2, cum[i + 1]].some(
      (s) => Math.abs(offsetAt(s)) > 1e-6 || Math.abs(alongAt(s)) > 1e-6,
    );
    const count = isBent ? Math.ceil(len / SHIFT_SPACING) - 1 : 0;
    const dir = new Vector3()
      .subVectors(pts[i + 1], pts[i])
      .setY(0)
      .normalize();
    const out: Vector3[] = [];
    for (let k = 1; k <= count; k++) {
      const t = k / (count + 1);
      const at = cum[i] + len * t;
      const p = pts[i].clone().lerp(pts[i + 1], t);
      out.push(p.add(leftOf(dir, offsetAt(at))).addScaledVector(dir, alongAt(at)));
    }
    return out;
  };
  let segments = 0;
  let max = 0;
  chain.forEach(({ seg, forward }, k) => {
    const first = firstOf[k];
    const last = first + seg.pts.length - 1;
    // Whether it moves at all: any point displaced (its ends by a node's move along it count too,
    // review: a street a node moved only along was left behind, 4 m from the others' ends).
    let displaced = 0;
    for (let i = first; i <= last; i++) displaced = Math.max(displaced, moved[i].distanceTo(pts[i]));
    let biggest = 0;
    for (let i = first; i <= last; i++)
      for (const s of i < last ? [cum[i], (cum[i] + cum[i + 1]) / 2] : [cum[i]]) {
        const shift = offsetAt(s);
        if (Math.abs(shift) > Math.abs(biggest)) biggest = shift;
      }
    // Inserted points (a straight piece bent across) count too: `biggest` is the profile along it.
    if (Math.max(displaced, Math.abs(biggest)) <= 0.01) return;
    segments++;
    max = Math.max(max, Math.abs(biggest));
    const own: Vector3[] = [];
    for (let i = first; i <= last; i++) {
      own.push(moved[i]);
      if (i < last) own.push(...between(i));
    }
    originals.set(seg, seg.pts);
    graph.reshape(seg, forward ? own : own.toReversed());
    if (seg.plateau) seg.plateau.shift = forward ? biggest : -biggest;
  });
  return { segments, max };
}

/**
 * Two nodes' moves across the chain between them differ by no more than this per metre of it: the
 * profile's own slope, or its ends could not both be met (review: at 4.5° the profile kept a step
 * by its start).
 */
const NODE_MOVE_SLOPE = SHIFT_SLOPE;
/** A junction whose streets disagree by more than this (m) about where it should go stays put. */
const NODE_MOVE_DISAGREEMENT = 1;

/**
 * Where each chain end node (a junction or a dead end) moves: the move whose sideways part, across
 * each street ending there that PLATEAU fits, is that street's offset (least squares over the
 * streets; a dead end or streets all in one line take their mean offset across). A node stays put
 * where a road other than a laid street meets it (the expressway's ramps keep their ends), where
 * the streets disagree by more than NODE_MOVE_DISAGREEMENT, or where the move would be under
 * FIT_MIN_SHIFT; never more than FIT_MAX_SHIFT.
 */
function junctionMoves(
  graph: RoadGraph,
  chains: ChainLink[][],
  fits: ReadonlyMap<Segment, CarriagewayFit>,
): Map<number, Vector3> {
  const ends = new Set<number>();
  for (const chain of chains) {
    const first = chain[0];
    const last = chain[chain.length - 1];
    ends.add(first.forward ? first.seg.from : first.seg.to);
    ends.add(last.forward ? last.seg.to : last.seg.from);
  }
  const segById = new Map(graph.segments.map((s) => [s.id, s]));
  const moves = new Map<number, Vector3>();
  for (const node of ends) {
    const here = [...new Set(graph.nodes.get(node) ?? [])]
      .map((id) => segById.get(id))
      .filter((s): s is Segment => !!s);
    const isStreetsOnly = here.every((s) => usesGroundSurface(s.line));
    if (!isStreetsOnly) continue;
    const wants: Array<{ n: Vector3; o: number }> = [];
    for (const seg of here) {
      const fit = fits.get(seg) ?? null;
      if (!isUsableFit(seg, fit)) continue;
      const atStart = seg.from === node;
      const a = atStart ? seg.pts[0] : seg.pts[seg.pts.length - 2];
      const b = atStart ? seg.pts[1] : seg.pts[seg.pts.length - 1];
      const d = new Vector3().subVectors(b, a).setY(0).normalize();
      // Left of the segment's own coords, as the fit's offset is.
      wants.push({ n: new Vector3(d.z, 0, -d.x), o: fit.offset });
    }
    if (wants.length === 0) continue;
    let sxx = 0;
    let sxz = 0;
    let szz = 0;
    let bx = 0;
    let bz = 0;
    for (const { n, o } of wants) {
      sxx += n.x * n.x;
      sxz += n.x * n.z;
      szz += n.z * n.z;
      bx += o * n.x;
      bz += o * n.z;
    }
    const det = sxx * szz - sxz * sxz;
    const move =
      det > 0.05 * wants.length * wants.length
        ? new Vector3((szz * bx - sxz * bz) / det, 0, (sxx * bz - sxz * bx) / det)
        : // All in one line: their mean offset across, along the first's normal.
          wants[0].n
            .clone()
            .multiplyScalar(
              wants.reduce((sum, w) => sum + w.o * Math.sign(w.n.dot(wants[0].n) || 1), 0) / wants.length,
            );
    const disagreement = Math.max(...wants.map(({ n, o }) => Math.abs(move.dot(n) - o)));
    const isAgreed = disagreement <= NODE_MOVE_DISAGREEMENT;
    const size = move.length();
    if (!isAgreed || size < FIT_MIN_SHIFT) continue;
    if (size > FIT_MAX_SHIFT) move.multiplyScalar(FIT_MAX_SHIFT / size);
    moves.set(node, move);
  }
  // A dead end no fit moves goes with the junction at its chain's other end: the stub moves whole.
  const endsOf = (chain: ChainLink[]) => {
    const first = chain[0];
    const last = chain[chain.length - 1];
    const a = first.forward ? first.seg.from : first.seg.to;
    const b = last.forward ? last.seg.to : last.seg.from;
    const da = new Vector3().subVectors(chainPoint(chain, 1), chainPoint(chain, 0)).setY(0).normalize();
    const db = new Vector3().subVectors(chainPoint(chain, -1), chainPoint(chain, -2)).setY(0).normalize();
    return { a, b, da, db, length: chain.reduce((sum, l) => sum + l.seg.length, 0) };
  };
  const degree = (node: number) => new Set(graph.nodes.get(node) ?? []).size;
  for (const chain of chains) {
    const { a, b } = endsOf(chain);
    if (degree(a) === 1 && !moves.has(a) && moves.has(b)) moves.set(a, moves.get(b)!.clone());
    if (degree(b) === 1 && !moves.has(b) && moves.has(a)) moves.set(b, moves.get(a)!.clone());
  }
  // No chain between two nodes steeper than NODE_MOVE_SLOPE across: the larger move shrinks.
  const across = (move: Vector3 | undefined, d: Vector3) => (move ? move.x * d.z - move.z * d.x : 0);
  for (let round = 0; round < 64; round++) {
    let isSettled = true;
    for (const chain of chains) {
      const { a, b, da, db, length } = endsOf(chain);
      const oa = across(moves.get(a), da);
      const ob = across(moves.get(b), db);
      const allowed = NODE_MOVE_SLOPE * length;
      const gap = Math.abs(oa - ob);
      if (gap <= allowed + 1e-9) continue;
      isSettled = false;
      // Shrink the node that moves the more, as far as it takes (and not past still).
      const [big, bigOffset, other] = Math.abs(oa) >= Math.abs(ob) ? [a, oa, ob] : [b, ob, oa];
      const target = other + Math.sign(bigOffset - other) * allowed;
      const scale = Math.abs(bigOffset) > 1e-9 ? Math.max(0, target / bigOffset) : 0;
      const move = moves.get(big);
      if (move) move.multiplyScalar(Math.min(1, scale));
    }
    if (isSettled) break;
  }
  for (const [node, move] of moves) if (move.length() < FIT_MIN_SHIFT / 2) moves.delete(node);
  return moves;
}

/** A point of a chain in its own direction: index i from its start, or -1, -2 … from its end. */
function chainPoint(chain: ChainLink[], i: number): Vector3 {
  const link = i >= 0 ? chain[0] : chain[chain.length - 1];
  const own = link.forward ? link.seg.pts : link.seg.pts.toReversed();
  return i >= 0 ? own[Math.min(i, own.length - 1)] : own[Math.max(0, own.length + i)];
}

/**
 * Each laid street's PLATEAU route and section: the most common among the road areas under five
 * points of its centreline (LOD2's carriageway and junctions first, else LOD1's road), a route on
 * Segment.plateauRoute, and the section counted against GSI's 橋 and トンネル flags (summary.sections).
 */
function nameStreets(
  graph: RoadGraph,
  index: PolygonIndex<RoadAreaKind, RoadAreaPolygon>,
  summary: PlateauFitSummary,
): void {
  for (const seg of graph.segments) {
    // The laid streets, and the streets on GSI's 橋 decks: not the expressway (a viaduct took the
    // route of the street under it).
    const isStreetOnDeck = seg.line.bridge === true && !isExpressway(seg.line);
    if (!usesGroundSurface(seg.line) && !isStreetOnDeck) continue;
    const routes = new Map<string, number>();
    const sections = new Map<string, number>();
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const { pos } = graph.sample(seg, seg.length * f);
      // LOD2's where it says, else LOD1's (LOD2's carriageway often carries no route or section).
      const lod2 = index.first(pos.x, pos.z, NAMED_LOD2);
      const lod1 = index.first(pos.x, pos.z, NAMED_LOD1);
      // LOD2's carriageway includes the urban expressway's own (named as the name layer reads it,
      // isExpresswayName): under a viaduct the street takes LOD1's route.
      const lod2Route = lod2?.route && !isExpresswayName(lod2.route) ? lod2.route : undefined;
      const route = lod2Route ?? lod1?.route;
      const section = lod2?.section ?? lod1?.section;
      if (route) routes.set(route, (routes.get(route) ?? 0) + 1);
      if (section) sections.set(section, (sections.get(section) ?? 0) + 1);
    }
    const most = (votes: Map<string, number>) =>
      [...votes].filter(([, n]) => n >= 3).toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const route = most(routes);
    if (route) {
      seg.plateauRoute = route;
      summary.named++;
    }
    const section = most(sections);
    const isPlateauBridge = section !== null && section.includes("橋");
    const isPlateauTunnel = section !== null && section.includes("トンネル");
    const isGsiBridge = seg.line.bridge === true;
    const isGsiTunnel = seg.line.tunnel === true;
    const s = summary.sections;
    if (isGsiBridge && isPlateauBridge) s.bridgeBoth++;
    else if (isGsiBridge && section !== null) s.bridgeGsiOnly++;
    else if (isPlateauBridge) s.bridgePlateauOnly++;
    if (isGsiTunnel && isPlateauTunnel) s.tunnelBoth++;
    else if (isGsiTunnel && section !== null) s.tunnelGsiOnly++;
    else if (isPlateauTunnel) s.tunnelPlateauOnly++;
  }
}
