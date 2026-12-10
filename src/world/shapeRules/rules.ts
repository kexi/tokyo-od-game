import { Vector3 } from "three";
import type { LocalFrame } from "../../geo/frame";
import { turnDeg } from "../centreline";
import { carriagewayWidth } from "../laneChange";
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

export type ShapeRuleId = "S1" | "S2" | "S3" | "S4";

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
];

/** Every rule's violations, and their count per rule. */
export function checkShape(input: ShapeInput): {
  counts: Record<ShapeRuleId, number>;
  violations: ShapeViolation[];
} {
  const counts = { S1: 0, S2: 0, S3: 0, S4: 0 } satisfies Record<ShapeRuleId, number>;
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
/** Cell size of the sidewalk index (m). */
const CELL = 32;

type LocalPolygon = {
  rings: Array<Array<{ x: number; z: number }>>;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
};

function insideRing(x: number, z: number, ring: ReadonlyArray<{ x: number; z: number }>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    const crosses = a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** Whether (x, z) is on a sidewalk: inside a polygon's outer ring and none of its holes. */
function sidewalkIndex(sidewalks: readonly SidewalkPolygon[], frame: LocalFrame) {
  const polys: LocalPolygon[] = [];
  const cells = new Map<string, number[]>();
  const v = new Vector3();
  for (const poly of sidewalks) {
    const rings = poly.rings.map((ring) => {
      const pts: Array<{ x: number; z: number }> = [];
      for (let i = 0; i + 1 < ring.length; i += 2) {
        frame.toLocal(ring[i + 1], ring[i], frame.origin.h, v);
        pts.push({ x: v.x, z: v.z });
      }
      return pts;
    });
    if (rings.length === 0 || rings[0].length < 3) continue;
    const xs = rings[0].map((p) => p.x);
    const zs = rings[0].map((p) => p.z);
    const p: LocalPolygon = {
      rings,
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
    };
    const k = polys.push(p) - 1;
    for (let cx = Math.floor(p.minX / CELL); cx <= Math.floor(p.maxX / CELL); cx++)
      for (let cz = Math.floor(p.minZ / CELL); cz <= Math.floor(p.maxZ / CELL); cz++) {
        const key = `${cx},${cz}`;
        const list = cells.get(key) ?? [];
        list.push(k);
        cells.set(key, list);
      }
  }
  return (x: number, z: number): boolean => {
    for (const k of cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      const p = polys[k];
      const isOutside = x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ;
      if (isOutside || !insideRing(x, z, p.rings[0])) continue;
      const isInHole = p.rings.slice(1).some((hole) => insideRing(x, z, hole));
      if (!isInHole) return true;
    }
    return false;
  };
}

/**
 * S4: PLATEAU 歩道部 over a street's lanes (the carriageway the lanes are split from,
 * carriagewayWidth, centred on the centreline), more than sidewalkOnLanesM2 on one segment. The
 * band is sampled every S4_ALONG m along and S4_ACROSS m across; the value is the area (m²), at the
 * middle of the covered samples.
 */
function sidewalkOnLanes({ graph, frame, sidewalks }: ShapeInput): ShapeViolation[] {
  if (sidewalks.length === 0) return [];
  const onSidewalk = sidewalkIndex(sidewalks, frame);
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
