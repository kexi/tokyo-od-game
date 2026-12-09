import { Vector3 } from "three";
import type { LocalFrame } from "../geo/frame";
import type { RoadAreaKind, RoadAreaPolygon } from "./pavements";
import { PolygonIndex } from "./polygonIndex";
import { usesGroundSurface } from "./roadClass";
import { leftOf, type RoadGraph, type Segment } from "./roads";

/** Samples along a segment (m apart), and none this close to either end (the junction's box). */
const FIT_STEP = 2;
const FIT_END_SKIP = 3;
/** Across the street, steps of this much (m), and no farther than FIT_REACH from the centreline. */
const FIT_ACROSS = 0.25;
const FIT_REACH = 30;
/** How far either side of the centreline the carriageway is looked for when the centre is off it (m). */
const FIT_SEEK_EXTRA = 3;

const ROADWAY: ReadonlySet<RoadAreaKind> = new Set(["carriageway", "island"]);
const CARRIAGEWAY: ReadonlySet<RoadAreaKind> = new Set(["carriageway"]);
const JUNCTION: ReadonlySet<RoadAreaKind> = new Set(["junction"]);
const ANY_ROAD: ReadonlySet<RoadAreaKind> = new Set(["carriageway", "junction", "island"]);

/** PLATEAU's road areas in the frame, asked which kind a ground point is on. */
export function roadAreaIndex(
  areas: readonly RoadAreaPolygon[],
  frame: LocalFrame,
): PolygonIndex<RoadAreaKind> {
  return new PolygonIndex(areas, frame);
}

/** Whether (x, z) is on PLATEAU's road (carriageway, junction box or 島). */
export const isOnPlateauRoad = (index: PolygonIndex<RoadAreaKind>, x: number, z: number): boolean =>
  index.has(x, z, ANY_ROAD);

/**
 * What PLATEAU's carriageway is across one segment: at each sample (every FIT_STEP m, not in a
 * junction box), the carriageway's two edges found by walking out from the centreline through
 * 車道部 and 島 (a median's 島 belongs to the street), from the nearest carriageway when the centre
 * itself is not on it. `offset` is the middle of the two edges, left of the coords positive;
 * `width` the distance between them. Medians of the per-sample values, and the share of samples
 * that found a carriageway (`covered`, of `samples`).
 */
export type CarriagewayFit = { samples: number; covered: number; offset: number; width: number };

export function fitSegment(
  graph: RoadGraph,
  seg: Segment,
  index: PolygonIndex<RoadAreaKind>,
): CarriagewayFit | null {
  if (!usesGroundSurface(seg.line)) return null;
  const usable = seg.length - 2 * FIT_END_SKIP;
  if (usable <= 0) return { samples: 0, covered: 0, offset: 0, width: 0 };
  const n = Math.max(1, Math.round(usable / FIT_STEP));
  const offsets: number[] = [];
  const widths: number[] = [];
  const left = new Vector3();
  const p = new Vector3();
  let samples = 0;
  const seek = seg.line.width / 2 + FIT_SEEK_EXTRA;
  for (let i = 0; i <= n; i++) {
    const s = FIT_END_SKIP + (usable * i) / n;
    const { pos, dir } = graph.sample(seg, s);
    const at = (lateral: number) => p.copy(pos).add(leftOf(dir, lateral, left));
    const isIn = (lateral: number, kinds: ReadonlySet<RoadAreaKind>) => {
      const q = at(lateral);
      return index.has(q.x, q.z, kinds);
    };
    if (isIn(0, JUNCTION)) continue;
    samples++;
    // The carriageway nearest the centreline, within the 幅員's half and a little.
    let start: number | null = null;
    for (let d = 0; d <= seek && start === null; d += FIT_ACROSS) {
      if (isIn(d, CARRIAGEWAY)) start = d;
      else if (d > 0 && isIn(-d, CARRIAGEWAY)) start = -d;
    }
    if (start === null) continue;
    let hi = start;
    while (hi - start < FIT_REACH && isIn(hi + FIT_ACROSS, ROADWAY)) hi += FIT_ACROSS;
    let lo = start;
    while (start - lo < FIT_REACH && isIn(lo - FIT_ACROSS, ROADWAY)) lo -= FIT_ACROSS;
    // The edges sit half a step past the last cell inside.
    const edgeL = hi + FIT_ACROSS / 2;
    const edgeR = lo - FIT_ACROSS / 2;
    offsets.push((edgeL + edgeR) / 2);
    widths.push(edgeL - edgeR);
  }
  return { samples, covered: offsets.length, offset: median(offsets), width: median(widths) };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
