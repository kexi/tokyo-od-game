import { Vector3 } from "../../gpu";
import type { LocalFrame } from "../../geo/frame";
import { turnDeg } from "../centreline";
import { carriagewayWidth, lanesInCarriageway, sectionOf } from "../laneChange";
import type { RoadAreaPolygon } from "../pavements";
import { fitSegment, isOnPlateauRoad, roadAreaIndex } from "../plateauRoads";
import { PolygonIndex } from "../polygonIndex";
import type { AppliedRegulations } from "../regulations";
import {
  gapsOf,
  hasRoadsideBands,
  MARKING,
  markedLength,
  planMarkings,
  type MarkingLine,
} from "../roadMarkings";
import {
  lateralAt,
  PAINT_LIFT,
  ribbonRows,
  ROAD_AREA_RAISE,
  rowsOnCreases,
  stepAlong,
  lineBase,
  streetChord,
} from "../ribbon";
import type { GridOf } from "../terrainSurface";
import type { KerbCutDowns } from "../kerbCutDowns";
import { usesGroundSurface } from "../roadClass";
import { leftOf, type RoadGraph, type Segment } from "../roads";
import { designSpeed, SHAPE_LIMITS, verticalCurveMinR } from "./limits";
import {
  crosswalkKerbs,
  kerbHeights,
  missingSidewalks,
  narrowSidewalks,
  sidewalkGaps,
  steepSidewalks,
} from "./sidewalkRules";

/**
 * 道路の形のルール: what a street drawn in the game must look like, as one table that the check tool
 * (scripts/checkRoadShape.ts, `just check-road-shape`) and the test (tests/roadShape.test.ts) both
 * run, with the limits the generation keeps to (limits.ts; centreline.ts and ribbon.ts read them).
 * Not the traffic rules (src/rules/ judges driving): these judge the drawing. S1–S6 judge the
 * street's shape, L1–L5 its lanes and lines (knowledge/road-shape-rules.md), W2–W5 the 歩道 beside
 * it and K1–K2 its kerb (sidewalkRules.ts, knowledge/sidewalk-rules.md; W1 is S4).
 *
 * Every rule looks at the streets whose asphalt the surface lays (usesGroundSurface) and returns
 * one violation per place, with where it is (lat / lon) and how far over the limit it goes.
 */

export type ShapeRuleId =
  | "S1"
  | "S2"
  | "S3"
  | "S4"
  | "S5"
  | "S6"
  | "L1"
  | "L2"
  | "L3"
  | "L4"
  | "L5"
  | "W2"
  | "W3"
  | "W4"
  | "W5"
  | "K1"
  | "K2";

export type ShapeViolation = {
  rule: ShapeRuleId;
  /** Segment id in the graph the rule was measured on. */
  seg: number;
  lat: number;
  lon: number;
  /** The measured value, in the rule's unit (rounded to 0.01). */
  value: number;
};

/** A PLATEAU 歩道部 polygon in lon / lat: outer ring first, then holes, each [lon, lat, lon, lat, …]. */
export type SidewalkPolygon = { rings: number[][] };

export type ShapeInput = {
  graph: RoadGraph;
  frame: LocalFrame;
  /** PLATEAU 歩道部 round the graph; empty where PLATEAU has no LOD2 roads (S4 then finds nothing). */
  sidewalks: readonly SidewalkPolygon[];
  /** PLATEAU 車道部・車道交差部・島 round the graph; empty where there are none (S5 then finds nothing). */
  roadAreas?: readonly RoadAreaPolygon[];
  /**
   * The drawn ground's height (m) at a local (x, z), the one ground the asphalt, kerbs, people, cars
   * and colliders stand on (terrainSurface.ts); null where not loaded. Absent: S6 finds nothing.
   */
  heightAt?: (x: number, z: number) => number | null;
  /**
   * The drawn ground's grid at a local (x, z) (terrainSurface.ts drawnGridOf), on whose creases the
   * surface bends its painted lines (ribbon.ts rowsOnCreases). Absent: L5 measures the lines on their
   * rows alone, as the surface drew them before.
   */
  gridOf?: GridOf;
  /**
   * Whether a local (x, z) is on water (GSI waterarea). Where a street crosses water the game lays a
   * deck (water.ts spansOf: a GSI bridge, a wet run of 15 m or more, or one reaching the segment's
   * end), so S6 does not judge the ground under it. Absent: no water.
   */
  isOverWater?: (x: number, z: number) => boolean;
  /**
   * The regulations applied to the graph (applyRegulations): L3 reads their 横断歩道, where the lines
   * stop, as the surface does. Absent: no 横断歩道 (the lines stop only at junctions).
   */
  applied?: AppliedRegulations | null;
  /**
   * The kerb's height (m) over the carriageway at a 歩道's edge at a local (x, z) (K1, K2). Absent:
   * every 歩道 stands KERB high, as pavements.ts draws it.
   */
  kerbAt?: (x: number, z: number) => number;
  /**
   * The 横断歩道's cut-downs the paving is lowered at (kerbCutDowns.ts): the kerb K2 reads where no
   * kerbAt is given, and where K1 does not judge. Absent: none.
   */
  cutDowns?: KerbCutDowns;
};

export type ShapeRule = {
  id: ShapeRuleId;
  title: string;
  unit: "deg" | "m" | "m2" | "lanes" | "share" | "percent";
  limit: number;
  measure: (input: ShapeInput) => ShapeViolation[];
};

/** The rule table: one place for what is checked, read by the tool and the test alike. */
export const SHAPE_RULES: readonly ShapeRule[] = [
  {
    id: "S1",
    title: "中心線が急に折れない",
    unit: "deg",
    limit: SHAPE_LIMITS.maxSoftTurnDeg,
    measure: centrelineKinks,
  },
  {
    id: "S2",
    title: "舗装の縁が折り返さない",
    unit: "m",
    limit: 0,
    measure: edgeFolds,
  },
  {
    id: "S3",
    title: "幅が急に跳ばない",
    unit: "m",
    limit: SHAPE_LIMITS.maxWidthStepM,
    measure: widthSteps,
  },
  {
    id: "S4",
    title: "歩道が車線にかからない",
    unit: "m2",
    limit: SHAPE_LIMITS.sidewalkOnLanesM2,
    measure: sidewalkOnLanes,
  },
  {
    id: "S5",
    title: "車線が PLATEAU の車道の外に出ない",
    unit: "m2",
    limit: SHAPE_LIMITS.lanesOffCarriagewayM2,
    measure: lanesOffCarriageway,
  },
  {
    id: "S6",
    title: "路面が縦に波打たない",
    unit: "m",
    limit: SHAPE_LIMITS.surfaceWaveM,
    measure: surfaceWaves,
  },
  {
    id: "L1",
    title: "車道に線の無い帯が残らない",
    unit: "m",
    limit: SHAPE_LIMITS.unmarkedBandM,
    measure: unmarkedBands,
  },
  {
    id: "L2",
    title: "車道の幅に見合う車線がある",
    unit: "lanes",
    limit: 0,
    measure: lanesShort,
  },
  {
    id: "L3",
    title: "線を引く道に線が引かれている",
    unit: "share",
    limit: SHAPE_LIMITS.markedShareMin,
    measure: unmarkedStreets,
  },
  {
    id: "L4",
    title: "路側帯のある細い道に外側線が引かれている",
    unit: "share",
    limit: SHAPE_LIMITS.markedShareMin,
    measure: narrowUnmarked,
  },
  {
    id: "L5",
    title: "線がアスファルトに埋もれない",
    unit: "m",
    limit: SHAPE_LIMITS.buriedLineM,
    measure: buriedLines,
  },
  {
    id: "W2",
    title: "歩道の幅が足りる",
    unit: "m",
    limit: SHAPE_LIMITS.sidewalkLeastWidthM,
    measure: narrowSidewalks,
  },
  {
    id: "W3",
    title: "歩道を設ける道に歩道がある",
    unit: "share",
    limit: SHAPE_LIMITS.sidewalkShareMin,
    measure: missingSidewalks,
  },
  {
    id: "W4",
    title: "歩道が途切れない",
    unit: "m",
    limit: SHAPE_LIMITS.sidewalkGapM,
    measure: sidewalkGaps,
  },
  {
    id: "W5",
    title: "歩道が急坂にならない",
    unit: "percent",
    limit: SHAPE_LIMITS.sidewalkGradePct,
    measure: steepSidewalks,
  },
  {
    id: "K1",
    title: "縁石の高さが基準の範囲",
    unit: "m",
    limit: SHAPE_LIMITS.kerbLeastM,
    measure: kerbHeights,
  },
  {
    id: "K2",
    title: "横断歩道の端は段差 2 cm",
    unit: "m",
    limit: SHAPE_LIMITS.crosswalkStepM,
    measure: crosswalkKerbs,
  },
];

/** Every rule's violations, and their count per rule. */
export function checkShape(input: ShapeInput): {
  counts: Record<ShapeRuleId, number>;
  violations: ShapeViolation[];
} {
  const counts = {
    S1: 0,
    S2: 0,
    S3: 0,
    S4: 0,
    S5: 0,
    S6: 0,
    L1: 0,
    L2: 0,
    L3: 0,
    L4: 0,
    L5: 0,
    W2: 0,
    W3: 0,
    W4: 0,
    W5: 0,
    K1: 0,
    K2: 0,
  } satisfies Record<ShapeRuleId, number>;
  const violations: ShapeViolation[] = [];
  for (const rule of SHAPE_RULES) {
    const found = rule.measure(input);
    counts[rule.id] = found.length;
    violations.push(...found);
  }
  return { counts, violations };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

function violationAt(rule: ShapeRuleId, seg: Segment, frame: LocalFrame, at: Vector3, value: number) {
  const g = frame.toGeodetic(new Vector3(at.x, 0, at.z));
  return { rule, seg: seg.id, lat: g.lat, lon: g.lon, value: round2(value) };
}

/** Unit direction a → b in XZ, or null for a piece of no length. */
function unit(a: Vector3, b: Vector3): Vector3 | null {
  const d = new Vector3(b.x - a.x, 0, b.z - a.z);
  const isPoint = d.lengthSq() < 1e-12;
  return isPoint ? null : d.normalize();
}

/** The ends of laid streets at a node: the segment, and the direction along it into the node. */
function streetEndsAt(graph: RoadGraph, segById: Map<number, Segment>, node: number) {
  const ends: Array<{ seg: Segment; into: Vector3 | null }> = [];
  for (const id of new Set(graph.nodes.get(node) ?? [])) {
    const seg = segById.get(id);
    if (!seg) continue;
    const n = seg.pts.length;
    if (seg.from === node) ends.push({ seg, into: unit(seg.pts[1], seg.pts[0]) });
    if (seg.to === node) ends.push({ seg, into: unit(seg.pts[n - 2], seg.pts[n - 1]) });
  }
  return ends;
}

/**
 * The nodes where exactly two laid streets meet end to end (one street cut in two by GSI): a
 * junction, a dead end or a road of another kind there makes it something else.
 */
function throughNodes(graph: RoadGraph): Array<{
  a: { seg: Segment; into: Vector3 | null };
  b: { seg: Segment; into: Vector3 | null };
  at: Vector3;
}> {
  const segById = new Map(graph.segments.map((s) => [s.id, s]));
  const out = [];
  for (const node of graph.nodes.keys()) {
    const ends = streetEndsAt(graph, segById, node);
    const isThrough =
      ends.length === 2 && ends[0].seg !== ends[1].seg && ends.every((e) => usesGroundSurface(e.seg.line));
    if (!isThrough) continue;
    const [a, b] = ends;
    const at = a.seg.from === node ? a.seg.pts[0] : a.seg.pts[a.seg.pts.length - 1];
    out.push({ a, b, at });
  }
  return out;
}

/** A turn that is neither straight enough nor a real corner (an L-shaped street, a crank). */
const isKink = (turn: number) => turn > SHAPE_LIMITS.maxSoftTurnDeg && turn <= SHAPE_LIMITS.hardCornerDeg;

/**
 * S1: the drawn centreline turns by more than maxSoftTurnDeg at a point, short of a real corner
 * (hardCornerDeg): at a point inside a segment, and where one street continues as another.
 */
function centrelineKinks({ graph, frame }: ShapeInput): ShapeViolation[] {
  const out: ShapeViolation[] = [];
  for (const seg of graph.segments) {
    if (!usesGroundSurface(seg.line)) continue;
    for (let i = 1; i + 1 < seg.pts.length; i++) {
      const a = unit(seg.pts[i - 1], seg.pts[i]);
      const c = unit(seg.pts[i], seg.pts[i + 1]);
      if (!a || !c) continue;
      const turn = turnDeg(a, c);
      if (isKink(turn)) out.push(violationAt("S1", seg, frame, seg.pts[i], turn));
    }
  }
  for (const { a, b, at } of throughNodes(graph)) {
    if (!a.into || !b.into) continue;
    // In along a, out along b: b's direction into the node reversed.
    const turn = turnDeg(a.into, b.into.clone().negate());
    if (isKink(turn)) out.push(violationAt("S1", a.seg, frame, at, turn));
  }
  return out;
}

/** An edge that runs back by less than this (m) between two sections is rounding, not a fold. */
const FOLD_TOLERANCE_M = 0.01;

/**
 * S2: an edge of a street's asphalt (the ribbon the surface lays, GSI 幅員 wide, on ribbon.ts's
 * sections) runs backwards between two sections, so the strip folds over itself on the inside of a
 * turn. One violation per run of folding sections; the value is how far back it runs (m).
 * It reads the very rows the surface draws, after ribbon.ts has drawn the inner side in, so what it
 * guards is that drawing-in (a change that drops or breaks it shows here), not the centreline's
 * shape: S1 judges that. Only the full-width asphalt; the markings' strips are not measured.
 */
function edgeFolds({ graph, frame }: ShapeInput): ShapeViolation[] {
  const out: ShapeViolation[] = [];
  const left = new Vector3();
  for (const seg of graph.segments) {
    if (!usesGroundSurface(seg.line)) continue;
    const half = seg.line.width / 2;
    const rows = ribbonRows(graph, seg, 0, seg.length, { left: half, right: half });
    for (const side of [1, -1]) {
      const edges = rows.map((r) => r.pos.clone().add(leftOf(r.dir, lateralAt(r, side * half), left)));
      let worst = 0;
      let where: Vector3 | null = null;
      const flush = () => {
        if (where) out.push(violationAt("S2", seg, frame, where, worst));
        worst = 0;
        where = null;
      };
      for (let i = 0; i + 1 < rows.length; i++) {
        const d = stepAlong(rows[i], rows[i + 1]);
        const back = d
          ? -new Vector3()
              .subVectors(edges[i + 1], edges[i])
              .setY(0)
              .dot(d)
          : 0;
        const isFold = back > FOLD_TOLERANCE_M;
        if (!isFold) {
          flush();
          continue;
        }
        if (back > worst) {
          worst = back;
          where = new Vector3().addVectors(edges[i], edges[i + 1]).multiplyScalar(0.5);
        }
      }
      flush();
    }
  }
  return out;
}

/** S3: where one laid street continues as another, the asphalt (GSI 幅員) changes by more than maxWidthStepM. */
function widthSteps({ graph, frame }: ShapeInput): ShapeViolation[] {
  const out: ShapeViolation[] = [];
  for (const { a, b, at } of throughNodes(graph)) {
    const step = Math.abs(a.seg.line.width - b.seg.line.width);
    if (step > SHAPE_LIMITS.maxWidthStepM) out.push(violationAt("S3", a.seg, frame, at, step));
  }
  return out;
}

/** Sample spacing of S4 along the street and across its lanes (m). */
const S4_ALONG = 1;
const S4_ACROSS = 0.5;
/**
 * S4: PLATEAU 歩道部 over a street's lanes (the carriageway the lanes are split from,
 * carriagewayWidth, centred on the centreline), more than sidewalkOnLanesM2 on one segment. The
 * band is sampled every S4_ALONG m along and S4_ACROSS m across; the value is the area (m²), at the
 * middle of the covered samples.
 */
function sidewalkOnLanes({ graph, frame, sidewalks }: ShapeInput): ShapeViolation[] {
  if (sidewalks.length === 0) return [];
  const index = new PolygonIndex(
    sidewalks.map((p) => ({ kind: "sidewalk" as const, rings: p.rings })),
    frame,
  );
  const onSidewalk = (x: number, z: number) => index.has(x, z);
  const out: ShapeViolation[] = [];
  const left = new Vector3();
  const p = new Vector3();
  for (const seg of graph.segments) {
    if (!usesGroundSurface(seg.line)) continue;
    const half = carriagewayWidth(seg) / 2;
    const across = Math.max(1, Math.round((2 * half) / S4_ACROSS));
    const along = Math.max(1, Math.round(seg.length / S4_ALONG));
    const cell = (seg.length / along) * ((2 * half) / across);
    let area = 0;
    const centre = new Vector3();
    for (let i = 0; i < along; i++) {
      const { pos, dir } = graph.sample(seg, ((i + 0.5) * seg.length) / along);
      for (let k = 0; k < across; k++) {
        const off = -half + ((k + 0.5) * 2 * half) / across;
        p.copy(pos).add(leftOf(dir, off, left));
        if (!onSidewalk(p.x, p.z)) continue;
        area += cell;
        centre.add(p);
      }
    }
    // Rounded as reported: an area of a few samples lands on the limit itself, and the last bits of
    // the cell size differ between machines.
    if (round2(area) <= SHAPE_LIMITS.sidewalkOnLanesM2) continue;
    centre.divideScalar(area / cell);
    out.push(violationAt("S4", seg, frame, centre, area));
  }
  return out;
}

/**
 * The share of a segment's fit samples that must find PLATEAU's carriageway for S5 to judge it: a
 * street PLATEAU mostly covers, so the lanes off it are the lanes' fault, not PLATEAU's gap.
 */
const S5_COVERED = 0.6;

/**
 * S5: where PLATEAU's carriageway covers a street (fitSegment finds it at S5_COVERED of the samples),
 * the lanes (carriagewayWidth, centred on the centreline) off PLATEAU's road (車道部, 車道交差部 or
 * 島) by more than lanesOffCarriagewayM2 on the segment: over a sidewalk, a building, a gap. Sampled
 * as S4 is; the value is the area (m²), at the middle of the samples off the road.
 */
function lanesOffCarriageway({ graph, frame, roadAreas = [] }: ShapeInput): ShapeViolation[] {
  if (roadAreas.length === 0) return [];
  const index = roadAreaIndex(roadAreas, frame);
  const out: ShapeViolation[] = [];
  const left = new Vector3();
  const p = new Vector3();
  for (const seg of graph.segments) {
    const fit = fitSegment(graph, seg, index);
    const isCovered = fit !== null && fit.samples > 0 && fit.covered / fit.samples >= S5_COVERED;
    if (!isCovered) continue;
    const half = carriagewayWidth(seg) / 2;
    const across = Math.max(1, Math.round((2 * half) / S4_ACROSS));
    const along = Math.max(1, Math.round(seg.length / S4_ALONG));
    const cell = (seg.length / along) * ((2 * half) / across);
    let area = 0;
    const centre = new Vector3();
    for (let i = 0; i < along; i++) {
      const { pos, dir } = graph.sample(seg, ((i + 0.5) * seg.length) / along);
      for (let k = 0; k < across; k++) {
        const off = -half + ((k + 0.5) * 2 * half) / across;
        p.copy(pos).add(leftOf(dir, off, left));
        if (isOnPlateauRoad(index, p.x, p.z)) continue;
        area += cell;
        centre.add(p);
      }
    }
    if (round2(area) <= SHAPE_LIMITS.lanesOffCarriagewayM2) continue;
    centre.divideScalar(area / cell);
    out.push(violationAt("S5", seg, frame, centre, area));
  }
  return out;
}

/** S6 samples the street's surface this far apart (m). */
const S6_STEP = 2;
/** A street goes on through a junction into the segment that turns least, if that turn is at most this. */
const S6_THROUGH_DEG = 30;
/** A wet run at least this long (m) is a crossing the game decks over (water.ts spansOf). */
const DECK_MIN_RUN_M = 15;

/** A street's surface along its centreline, every S6_STEP m, and the smooth profile fitted to it. */
export type StreetProfile = {
  /** The segment's own samples, from `from` to `to`. */
  pos: Vector3[];
  /** The drawn ground at each sample (T.P. or local m, whatever heightAt gives). */
  h: number[];
  /** The smooth profile at each sample: the clamped quadratic fitted round it (fitProfileAt). */
  fit: number[];
  /** Samples on a deck over water (isOverWater): their h is the straight line between the banks. */
  deck: boolean[];
  /** Largest |h − fit| off the decks, and where. */
  worst: number;
  at: Vector3;
};

const isProfiled = (seg: Segment) =>
  usesGroundSurface(seg.line) && seg.line.bridge !== true && seg.elev === undefined;

/**
 * The samples a street's window reads past its end at `node`: along the segment there that goes on
 * most nearly straight (turning at most S6_THROUGH_DEG), up to `reach` m, nearest first; empty at a
 * dead end, a corner, or where the ground is not loaded. How the street leaves the node: `dir`.
 */
function samplesBeyond(
  graph: RoadGraph,
  seg: Segment,
  node: number,
  dir: Vector3,
  reach: number,
  heightAt: (x: number, z: number) => number | null,
  isOverWater?: (x: number, z: number) => boolean,
): Array<{ s: number; h: number }> {
  let best: { seg: Segment; forward: boolean; turn: number } | null = null;
  const away = new Vector3();
  for (const id of graph.nodes.get(node) ?? []) {
    const other = graph.segments[id];
    if (other === seg || !isProfiled(other) || other.length < S6_STEP) continue;
    const forward = other.from === node;
    graph.sample(other, forward ? 0.5 : other.length - 0.5, undefined, away);
    if (!forward) away.negate();
    const turn = (Math.acos(Math.max(-1, Math.min(1, away.x * dir.x + away.z * dir.z))) * 180) / Math.PI;
    if (turn <= S6_THROUGH_DEG && (best === null || turn < best.turn)) best = { seg: other, forward, turn };
  }
  if (best === null) return [];
  const out: Array<{ s: number; h: number }> = [];
  const p = new Vector3();
  for (let s = S6_STEP; s <= Math.min(reach, best.seg.length); s += S6_STEP) {
    graph.sample(best.seg, best.forward ? s : best.seg.length - s, p);
    if (isOverWater?.(p.x, p.z)) break;
    const y = heightAt(p.x, p.z);
    if (y === null) break;
    out.push({ s, h: y });
  }
  return out;
}

/**
 * The smooth profile's height at distance 0 from samples (s, h) round it: least squares
 * h ≈ c + b·s + a·s², with the bend a kept within what the road's vertical curves allow
 * (a = 1 / 2R: no tighter than `crest` over a hump, `sag` in a dip). Fewer than 3 samples: their mean.
 */
export function fitProfileAt(s: number[], h: number[], crest: number, sag: number): number {
  const n = s.length;
  if (n < 3) return h.reduce((t, v) => t + v, 0) / Math.max(1, n);
  let s1 = 0,
    s2 = 0,
    s3 = 0,
    s4 = 0,
    h0 = 0,
    h1 = 0,
    h2 = 0;
  for (let k = 0; k < n; k++) {
    const t = s[k];
    const t2 = t * t;
    s1 += t;
    s2 += t2;
    s3 += t2 * t;
    s4 += t2 * t2;
    h0 += h[k];
    h1 += t * h[k];
    h2 += t2 * h[k];
  }
  // The 3 × 3 normal equations [n s1 s2; s1 s2 s3; s2 s3 s4]·[c b a] = [h0 h1 h2], by Cramer's rule.
  const det = n * (s2 * s4 - s3 * s3) - s1 * (s1 * s4 - s3 * s2) + s2 * (s1 * s3 - s2 * s2);
  let a =
    Math.abs(det) > 1e-9
      ? (n * (s2 * h2 - s3 * h1) - s1 * (s1 * h2 - s3 * h0) + s2 * (s1 * h1 - s2 * h0)) / det
      : 0;
  a = Math.max(-1 / (2 * crest), Math.min(1 / (2 * sag), a));
  // The line through h − a·s² (least squares), at s = 0.
  const g0 = h0 - a * s2;
  const g1 = h1 - a * s3;
  const d2 = n * s2 - s1 * s1;
  const b = d2 > 1e-9 ? (n * g1 - s1 * g0) / d2 : 0;
  return (g0 - b * s1) / n;
}

/**
 * The surface along a street's centreline, sampled every S6_STEP m, and the smoothest profile its
 * design speed allows round each sample over SHAPE_LIMITS.surfaceWindowM: a straight line bent no
 * tighter than 道路構造令's vertical curves (limits.ts verticalCurveMinR), so a steady grade, a change
 * of grade and a vertical curve the law allows are no wave. The window goes on through a junction
 * into the street that continues most nearly straight, so a hump there is seen whole. Null where a
 * sample of its own has no ground, or the street is on a deck.
 */
export function streetProfile(
  graph: RoadGraph,
  seg: Segment,
  heightAt: (x: number, z: number) => number | null,
  isOverWater?: (x: number, z: number) => boolean,
): StreetProfile | null {
  if (!isProfiled(seg) || seg.length < S6_STEP * 2) return null;
  const n = Math.max(2, Math.round(seg.length / S6_STEP));
  const step = seg.length / n;
  const pos: Vector3[] = [];
  const h: number[] = [];
  for (let i = 0; i <= n; i++) {
    const p = graph.sample(seg, (seg.length * i) / n).pos.clone();
    const y = heightAt(p.x, p.z);
    if (y === null) return null;
    pos.push(p);
    h.push(y);
  }
  const deck = decksOf(seg, pos, step, isOverWater);
  if (deck.every(Boolean)) return null;
  bridgeDecks(h, deck);
  const half = SHAPE_LIMITS.surfaceWindowM / 2;
  const dirFrom = graph
    .sample(seg, Math.min(0.5, seg.length / 2))
    .dir.clone()
    .negate();
  const dirTo = graph.sample(seg, Math.max(seg.length - 0.5, seg.length / 2)).dir.clone();
  const before = samplesBeyond(graph, seg, seg.from, dirFrom, half, heightAt, isOverWater);
  const after = samplesBeyond(graph, seg, seg.to, dirTo, half, heightAt, isOverWater);
  // One line of distances along the street: before the start negative, past the end beyond its length.
  const along: number[] = [];
  const height: number[] = [];
  for (let k = before.length - 1; k >= 0; k--) {
    along.push(-before[k].s);
    height.push(before[k].h);
  }
  const first = along.length;
  for (let i = 0; i <= n; i++) {
    along.push(i * step);
    height.push(h[i]);
  }
  for (const b of after) {
    along.push(seg.length + b.s);
    height.push(b.h);
  }
  const { crest, sag } = verticalCurveMinR(designSpeed(seg.limit, seg.line.width));
  const fit: number[] = [];
  let worst = 0;
  let at = pos[0];
  let lo = 0;
  let hi = 0;
  const ws: number[] = [];
  const wh: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s0 = along[first + i];
    while (along[lo] < s0 - half - 1e-9) lo++;
    while (hi + 1 < along.length && along[hi + 1] <= s0 + half + 1e-9) hi++;
    ws.length = 0;
    wh.length = 0;
    for (let k = lo; k <= hi; k++) {
      ws.push(along[k] - s0);
      wh.push(height[k]);
    }
    const f = fitProfileAt(ws, wh, crest, sag);
    fit.push(f);
    if (deck[i]) continue;
    const dev = Math.abs(h[i] - f);
    if (dev > worst) {
      worst = dev;
      at = pos[i];
    }
  }
  return { pos, h, fit, deck, worst, at };
}

/**
 * Which of a segment's samples the game decks over: runs on water that are a crossing as water.ts
 * spansOf judges one (the line is a GSI bridge, the run is DECK_MIN_RUN_M or longer, or it reaches
 * the segment's end). A shorter run inside the segment is a bank road brushing the water's polygon,
 * left on the ground.
 */
function decksOf(
  seg: Segment,
  pos: Vector3[],
  step: number,
  isOverWater?: (x: number, z: number) => boolean,
): boolean[] {
  const wet = pos.map((p) => isOverWater?.(p.x, p.z) ?? false);
  const deck = wet.map(() => false);
  const n = pos.length - 1;
  let k = 0;
  while (k <= n) {
    if (!wet[k]) {
      k++;
      continue;
    }
    const first = k;
    while (k <= n && wet[k]) k++;
    const last = k - 1;
    const isCrossing =
      seg.line.bridge === true || (last - first) * step >= DECK_MIN_RUN_M || first === 0 || last === n;
    if (isCrossing) for (let m = first; m <= last; m++) deck[m] = true;
  }
  return deck;
}

/**
 * Heights on a deck as the straight line between the dry samples on either side (or the nearer one
 * at the segment's end): the deck's own profile is smooth, so only its ends are judged, against the
 * ground they land on.
 */
function bridgeDecks(h: number[], deck: boolean[]): void {
  let k = 0;
  while (k < h.length) {
    if (!deck[k]) {
      k++;
      continue;
    }
    const first = k;
    while (k < h.length && deck[k]) k++;
    const a = first - 1;
    const b = k;
    for (let m = first; m < b; m++) {
      const hasA = a >= 0;
      const hasB = b < h.length;
      h[m] = hasA && hasB ? h[a] + ((h[b] - h[a]) * (m - a)) / (b - a) : hasA ? h[a] : h[b];
    }
  }
}

/**
 * S6: a street's surface (the drawn ground under its asphalt) leaves the smoothest profile its
 * design speed allows (streetProfile: over 28 m, a line bent no tighter than 道路構造令's vertical
 * curves) by more than surfaceWaveM somewhere along the segment: a dip or hump a driver feels. The
 * value is the largest departure (m), where it is. Read on the terrain, a street the game lays on a
 * deck over water (water.deckAt) or over the expressway's cut is measured on the ground under it.
 * Before 2026-12-10 the profile was a straight line inside the segment, which also counted changes of
 * grade (3 % to level: 9.8 cm) and vertical curves (R 330: 11.4 cm) and saw half a hump at a junction.
 */
function surfaceWaves({ graph, frame, heightAt, isOverWater }: ShapeInput): ShapeViolation[] {
  if (!heightAt) return [];
  const out: ShapeViolation[] = [];
  for (const seg of graph.segments) {
    const profile = streetProfile(graph, seg, heightAt, isOverWater);
    if (!profile || round2(profile.worst) <= SHAPE_LIMITS.surfaceWaveM) continue;
    out.push(violationAt("S6", seg, frame, profile.at, profile.worst));
  }
  return out;
}

/**
 * PLATEAU's carriageway across a street, where its LOD2 車道部 was fitted (plateauRoads.ts): its width
 * with the 島 in it, and the 島. LOD1 is the whole road with its pavements, not a carriageway.
 */
function measuredCarriageway(seg: Segment): { width: number; median: number } | null {
  const fit = seg.plateau;
  const isCarriageway = fit !== undefined && fit.source !== "lod1";
  return isCarriageway ? { width: fit.width, median: fit.median } : null;
}

/** Width (m) between a street's outermost lines: its lanes both ways and the 中央帯 between. */
function linedSpan(seg: Segment): number {
  const section = sectionOf(seg);
  const isTwoWay = seg.oneway === 0;
  return isTwoWay
    ? 2 * section.lanes * section.laneWidth + section.median
    : section.lanes * section.laneWidth;
}

/**
 * L1: on a street fitted to PLATEAU's carriageway, the asphalt outside its outer lines (the
 * 車道外側線 at the lanes' edge) is wider than unmarkedBandM on a side: PLATEAU's measured width less
 * the lanes and 中央帯, halved (the centreline sits on PLATEAU's middle after the fit). The value is
 * that width (m), at the segment's middle. Streets too short for lines (planMarkings) are skipped.
 */
function unmarkedBands({ graph, frame }: ShapeInput): ShapeViolation[] {
  const out: ShapeViolation[] = [];
  for (const seg of graph.segments) {
    if (!usesGroundSurface(seg.line)) continue;
    const measured = measuredCarriageway(seg);
    if (!measured) continue;
    if (carriagewayWidth(seg) < MARKING.centreMinWidth) continue;
    const band = (measured.width - linedSpan(seg)) / 2;
    if (round2(band) <= SHAPE_LIMITS.unmarkedBandM) continue;
    out.push(violationAt("L1", seg, frame, graph.sample(seg, seg.length / 2).pos, band));
  }
  return out;
}

/**
 * L2: on a street fitted to PLATEAU's carriageway, fewer lanes a direction than its measured width
 * holds (laneChange.ts lanesInCarriageway: 3 m a lane once the 島, a 路肩 each side and a 停車帯 a
 * direction are taken off; the estimate the section itself uses where JARTIC and OSM give no count).
 * The value is the lanes a direction short. What is left after the estimate: streets whose JARTIC or
 * OSM count is lower than the width holds, and those the GSI 幅員 caps narrower than PLATEAU.
 */
function lanesShort({ graph, frame }: ShapeInput): ShapeViolation[] {
  const out: ShapeViolation[] = [];
  for (const seg of graph.segments) {
    if (!usesGroundSurface(seg.line)) continue;
    const measured = measuredCarriageway(seg);
    if (!measured) continue;
    const dirs = seg.oneway === 0 ? 2 : 1;
    const short =
      lanesInCarriageway(measured.width, dirs === 2 ? measured.median : 0, dirs) - Math.max(1, seg.lanes);
    if (short <= 0) continue;
    out.push(violationAt("L2", seg, frame, graph.sample(seg, seg.length / 2).pos, short));
  }
  return out;
}

/**
 * The streets judged by `id` at least markedMinLengthM long whose longitudinal lines cover less than
 * markedShareMin of their length: the plan's lines (planMarkings, cut short of each junction) less
 * where they stop (crossingGaps), as the surface draws them. The value is the share drawn, at the
 * segment's middle.
 */
function shortOfLines(
  { graph, frame, applied }: ShapeInput,
  id: "L3" | "L4",
  isJudged: (seg: Segment) => boolean,
): ShapeViolation[] {
  const out: ShapeViolation[] = [];
  const crosswalks = applied?.crossings ?? [];
  for (const seg of graph.segments) {
    if (!usesGroundSurface(seg.line)) continue;
    if (seg.length < SHAPE_LIMITS.markedMinLengthM || !isJudged(seg)) continue;
    const plan = planMarkings(graph, seg, applied ?? null);
    const share = markedLength(plan, gapsOf(graph, seg, crosswalks)) / seg.length;
    if (round2(share) >= SHAPE_LIMITS.markedShareMin) continue;
    out.push(violationAt(id, seg, frame, graph.sample(seg, seg.length / 2).pos, share));
  }
  return out;
}

/** L3: a street whose carriageway takes lines (MARKING.centreMinWidth or more) lacks them. */
function unmarkedStreets(input: ShapeInput): ShapeViolation[] {
  return shortOfLines(input, "L3", (seg) => carriagewayWidth(seg) >= MARKING.centreMinWidth);
}

/**
 * L4: a street narrower than MARKING.centreMinWidth with a paved band outside its carriageway
 * (PLATEAU's 車道部 runs MARKING.roadsideBandMin or more past it each side, hasRoadsideBands) lacks
 * its 車道外側線. Before the remodel's PR 3 these streets drew no line at all; L3 does not see them.
 */
function narrowUnmarked(input: ShapeInput): ShapeViolation[] {
  return shortOfLines(
    input,
    "L4",
    (seg) => carriagewayWidth(seg) < MARKING.centreMinWidth && hasRoadsideBands(seg),
  );
}

/** The pieces a line is drawn in (roadSurface.ts longitudinal): its dashes, or the whole of it. */
function piecesOf(l: MarkingLine): Array<[number, number]> {
  if (!l.dash) return [[l.from, l.to]];
  const pieces: Array<[number, number]> = [];
  for (let s = l.from; s + 1 < l.to; s += l.dash.length + l.dash.gap)
    pieces.push([s, Math.min(s + l.dash.length, l.to)]);
  return pieces;
}

/**
 * L5: a street's longitudinal lines sink under the asphalt beside them. The surface lays a line's
 * vertices PAINT_LIFT above the ground at its rows (ribbonRows, up to RIBBON_STEP apart; where
 * gridOf is given, also on the ground's creases and the asphalt's rows, rowsOnCreases, above both,
 * lineBase) and draws straight between them. Two asphalts lie under it: PLATEAU's, ROAD_AREA_RAISE above the ground and cut along the
 * ground mesh's creases (so bending where the ground does), and the street's own ribbon, straight
 * between its rows (streetChord: its rows along the whole segment, between them read at the line's
 * lateral; the ribbon's cut across its width is not followed). Probed every buriedProbeM between a
 * line's rows; the length under either is summed over the segment's lines. The value is the deepest
 * the line lies under one (m). Bridges and raised streets are not judged (isProfiled).
 */
function buriedLines({ graph, frame, heightAt, gridOf, applied }: ShapeInput): ShapeViolation[] {
  if (!heightAt) return [];
  const out: ShapeViolation[] = [];
  const left = new Vector3();
  for (const seg of graph.segments) {
    if (!isProfiled(seg)) continue;
    const plan = planMarkings(graph, seg, applied ?? null);
    const half = seg.line.width / 2;
    const street = ribbonRows(graph, seg, 0, seg.length, { left: half, right: half });
    let buried = 0;
    let deepest = 0;
    const at = new Vector3();
    for (const l of plan.lines) {
      const reach = { left: Math.max(0, l.offset + l.width / 2), right: Math.max(0, l.width / 2 - l.offset) };
      const ribbonAt = (s: number) => streetChord(street, s, l.offset, heightAt);
      for (const [a, z] of piecesOf(l)) {
        let prev: { x: number; z: number; s: number; h: number } | null = null;
        const along = ribbonRows(graph, seg, a, z, reach);
        const rows = gridOf
          ? rowsOnCreases(
              graph,
              seg,
              along,
              l.offset,
              gridOf,
              street.map((r) => r.s),
            )
          : along;
        for (const row of rows) {
          leftOf(row.dir, lateralAt(row, l.offset), left);
          const x = row.pos.x + left.x;
          const zz = row.pos.z + left.z;
          const h = gridOf ? lineBase(row, l.offset, heightAt, street) : heightAt(x, zz);
          const cur = h === null ? null : { x, z: zz, s: row.s, h: h + PAINT_LIFT };
          if (prev && cur) {
            const len = Math.hypot(cur.x - prev.x, cur.z - prev.z);
            const n = Math.max(1, Math.ceil(len / SHAPE_LIMITS.buriedProbeM));
            for (let k = 1; k < n; k++) {
              const t = k / n;
              const px = prev.x + t * (cur.x - prev.x);
              const pz = prev.z + t * (cur.z - prev.z);
              const ground = heightAt(px, pz);
              if (ground === null) continue;
              const ribbon = ribbonAt(prev.s + t * (cur.s - prev.s));
              const top = Math.max(ground + ROAD_AREA_RAISE, ribbon ?? -Infinity);
              const depth = top - (prev.h + t * (cur.h - prev.h));
              if (depth <= 0) continue;
              buried += len / n;
              if (depth > deepest) {
                deepest = depth;
                at.set(px, 0, pz);
              }
            }
          }
          prev = cur;
        }
      }
    }
    if (buried < SHAPE_LIMITS.buriedLineM) continue;
    out.push(violationAt("L5", seg, frame, at, deepest));
  }
  return out;
}
