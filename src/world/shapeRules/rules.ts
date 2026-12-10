import { Vector3 } from "three";
import type { LocalFrame } from "../../geo/frame";
import { turnDeg } from "../centreline";
import { carriagewayWidth } from "../laneChange";
import type { RoadAreaPolygon } from "../pavements";
import { fitSegment, isOnPlateauRoad, roadAreaIndex } from "../plateauRoads";
import { PolygonIndex } from "../polygonIndex";
import { lateralAt, ribbonRows, stepAlong } from "../ribbon";
import { usesGroundSurface } from "../roadClass";
import { leftOf, type RoadGraph, type Segment } from "../roads";
import { SHAPE_LIMITS } from "./limits";

/**
 * 道路の形のルール: what a street drawn in the game must look like, as one table that the check tool
 * (scripts/checkRoadShape.ts, `just check-road-shape`) and the test (tests/roadShape.test.ts) both
 * run, with the limits the generation keeps to (limits.ts; centreline.ts and ribbon.ts read them).
 * Not the traffic rules (src/rules/ judges driving): these judge the drawing.
 *
 * Every rule looks at the streets whose asphalt the surface lays (usesGroundSurface) and returns
 * one violation per place, with where it is (lat / lon) and how far over the limit it goes.
 */

export type ShapeRuleId = "S1" | "S2" | "S3" | "S4" | "S5" | "S6";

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
};

export type ShapeRule = {
  id: ShapeRuleId;
  title: string;
  unit: "deg" | "m" | "m2";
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
];

/** Every rule's violations, and their count per rule. */
export function checkShape(input: ShapeInput): {
  counts: Record<ShapeRuleId, number>;
  violations: ShapeViolation[];
} {
  const counts = { S1: 0, S2: 0, S3: 0, S4: 0, S5: 0, S6: 0 } satisfies Record<ShapeRuleId, number>;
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

/** S6 samples the street's surface this far apart (m), against the straight line through this window (m). */
const S6_STEP = 2;
const S6_WINDOW = 28;

/**
 * The surface along a street's centreline, sampled every S6_STEP m: how far it leaves the straight
 * line fitted to it over S6_WINDOW m (the window clipped at the segment's ends; a steady grade is no
 * wave). Null where a sample has no ground or the street is on a deck.
 */
export function surfaceProfile(
  graph: RoadGraph,
  seg: Segment,
  heightAt: (x: number, z: number) => number | null,
): { worst: number; at: Vector3 } | null {
  const isOnDeck = seg.line.bridge === true || seg.elev !== undefined;
  if (isOnDeck || seg.length < S6_STEP * 2) return null;
  const n = Math.max(2, Math.round(seg.length / S6_STEP));
  const pos: Vector3[] = [];
  const h: number[] = [];
  for (let i = 0; i <= n; i++) {
    const p = graph.sample(seg, (seg.length * i) / n).pos.clone();
    const y = heightAt(p.x, p.z);
    if (y === null) return null;
    pos.push(p);
    h.push(y);
  }
  const step = seg.length / n;
  const half = Math.max(1, Math.round(S6_WINDOW / 2 / step));
  let worst = 0;
  let at = pos[0];
  for (let i = 0; i <= n; i++) {
    const lo = Math.max(0, i - half);
    const hi = Math.min(n, i + half);
    // The straight line through the window (least squares), so a steady grade is no wave, even
    // where the window is cut short at the segment's end.
    let sk = 0;
    let sh = 0;
    let skk = 0;
    let skh = 0;
    const m = hi - lo + 1;
    for (let k = lo; k <= hi; k++) {
      sk += k;
      sh += h[k];
      skk += k * k;
      skh += k * h[k];
    }
    const denom = m * skk - sk * sk;
    const slope = denom > 0 ? (m * skh - sk * sh) / denom : 0;
    const line = (sh - slope * sk) / m + slope * i;
    const dev = Math.abs(h[i] - line);
    if (dev > worst) {
      worst = dev;
      at = pos[i];
    }
  }
  return { worst, at };
}

/**
 * S6: a street's surface (the drawn ground under its asphalt) leaves the straight line through it
 * over 28 m by more than surfaceWaveM somewhere along the segment: a dip or hump a driver feels. The
 * value is the largest departure (m), where it is. What it counts besides waves: a change of grade
 * (3 % to level gives 9.8 cm, 5 % gives 16.4 cm) and a vertical curve tighter than about R 300 m
 * (R 330: 11.4 cm, R 200: 18.8 cm); and, read on the terrain, a street the game lays on a deck over
 * water (water.deckAt) or over the expressway's cut is measured on the ground under it. The window
 * stays inside one segment, so a hump at a junction is half seen from each side.
 */
function surfaceWaves({ graph, frame, heightAt }: ShapeInput): ShapeViolation[] {
  if (!heightAt) return [];
  const out: ShapeViolation[] = [];
  for (const seg of graph.segments) {
    if (!usesGroundSurface(seg.line)) continue;
    const profile = surfaceProfile(graph, seg, heightAt);
    if (!profile || round2(profile.worst) <= SHAPE_LIMITS.surfaceWaveM) continue;
    out.push(violationAt("S6", seg, frame, profile.at, profile.worst));
  }
  return out;
}
