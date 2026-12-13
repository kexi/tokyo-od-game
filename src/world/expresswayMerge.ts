import { Vector3 } from "../gpu";
import { SAME_SURFACE_ALLOWED_DZ_M } from "../expressway/allowlist";
import { DIVIDER_MIN_WIDTH, PARAPET_HEIGHT, PARAPET_WIDTH } from "../expressway/assumptions";
import {
  STATION_STRIDE,
  type XwChunk,
  type XwClass,
  type XwOpening,
  type XwRunSummary,
} from "../expressway/format";
import { SAME_SURFACE_M } from "../expressway/overlap";
import {
  frameAt,
  ST,
  surfaceAt,
  type SurfaceFrame,
  surfaceHeight,
  surfaceSamples,
} from "../expressway/profile";
import { carriagewayWidth } from "../expressway/section";
import type { LocalFrame } from "../geo/frame";
import { boreWallBand } from "./expresswayBore";
import { type DeckIndex, type DeckSide, type RingSides, roleOf } from "./expresswayMarkings";
import type { Ellipsoidal } from "./expresswayRoads";

/**
 * Where two decks of one surface become one slab (knowledge/road-redesign-plan.md 4.2, P3.5).
 *
 * The compiler couples the runs whose carriageways lie over one another and records the stretches
 * on each chunk (`decks`: the other run, the relation, [s0, s1]). Where the relation is "same" the
 * two decks are within 5 cm of each other, and drawn as two slabs they flickered (each showed
 * through the other) and a car crossing from one to the other met a step of up to 5 cm. Here the
 * decks of such a pair are made one:
 *
 * - Same direction (a 分合流): the deck that ends on the other (the ramp, `roleOf` "child"; between
 *   two that do not, the lower-ranked one) is cut at the other's slab edge. Its road surface stops
 *   on that edge, at the other deck's face height there (`seam`, a point of the other deck's own
 *   edge vertices), so the two faces meet with no step; the overlapping part is the other deck's
 *   face alone. The other deck (the master) drops its 壁高欄 on that side wherever the cut deck's
 *   slab reaches past its edge and runs its road out to its slab edge instead.
 * - Opposite directions (the two carriageways of C1 side by side): one slab, cut in the middle of
 *   the overlap, with one 分離壁 there (the run that sorts first builds it; `water.ts`'s
 *   otherDeckAt keeps one rail between two bridge decks the same way).
 *
 * Which decks are paired comes from `chunk.decks` alone (DeckIndex.partnersAt). Where they stand
 * comes from the decks' own rings in the local frame, the same vertices their meshes are made of,
 * so a seam is exact to the float. Why not NEIGHBOUR_DZ over all loaded decks (P3, W7): it found
 * pairs the compiler had not coupled and missed none it had, but its answer depended on heights
 * within 1.5 m, which near a two-level changeover paired decks a level apart.
 */

export type GeoToLocal = {
  frame: LocalFrame;
  /** WGS84 ellipsoidal height of an orthometric (T.P.) one at a point. */
  ellipsoidal: Ellipsoidal;
  /**
   * The terrain's ellipsoidal height at a point (the DEM the ground is drawn from), where known: a
   * cut's retaining walls reach it at their own positions (P2.7-5). Absent: the station's ground only.
   */
  groundAt?: (lat: number, lon: number) => number | null;
  /**
   * The drawn terrain's ellipsoidal height (its mesh: terrainSurface.ts drawnEllipsoidalAt), where
   * known: an embankment's walls meet it (P2.7-6 PR 7b). Absent: groundAt.
   */
  terrainAt?: (lat: number, lon: number) => number | null;
};

/** A cross-section of a deck in the local frame: the centre, its direction along the deck, the surface there. */
export type DeckRing = {
  c: Vector3;
  /** Horizontal unit tangent (direction of travel). Left of travel is (t.z, 0, −t.x). */
  t: Vector3;
  groundY: number;
  frame: SurfaceFrame;
  isStation: boolean;
};

/** A chunk's rings as its deck is built, with its section (metres from the centre). */
export type ChunkRings = {
  chunk: XwChunk;
  rings: DeckRing[];
  /** Half the carriageway (to the 壁高欄's inner face) and to the slab edge. */
  hw: number;
  edge: number;
  /** The lanes' left and right edges (left +). */
  laneL: number;
  laneR: number;
  bank: boolean;
  /** Plan extent in the local frame (x, z), for finding the decks near another. */
  box: { minX: number; maxX: number; minZ: number; maxZ: number };
};

/**
 * Decks farther apart than this at a ring are not made one there, whatever the relation says: the
 * compiler couples the pair softly (|Δz| ≤ 5 cm, overlap.ts SAME_SURFACE_M) and its allowlist accepts
 * up to SAME_SURFACE_ALLOWED_DZ_M (0.14 m at 浜崎橋 JCT) as one surface and metres at the C1
 * changeover, where one slab would be a cliff. 1 cm over the allowlist, so every accepted miss is
 * drawn as one slab (tests/expresswayData.test.ts lists the same stretches past it).
 */
export const MERGE_MAX_DZ = SAME_SURFACE_ALLOWED_DZ_M + 0.01;
/**
 * Up to this the seam stands at the master's face exactly; from here to MERGE_MAX_DZ it slides to
 * the cut deck's own height (seamY = ownY + (masterY − ownY)·w), so where the pair lets go the road
 * runs on with no step across travel (review of P3.5, W1: a 0.15 m face across the road at the guard).
 */
export const MERGE_FULL_DZ = SAME_SURFACE_M;
/** How far below the master's face the hidden corners of a cut deck are put (no coplanar slivers). */
export const MERGE_TUCK = 0.03;
/**
 * How far below its own road a 壁高欄 standing partly on the master's slab starts (the master's face
 * may be up to MERGE_MAX_DZ lower there: no slit under the wall).
 */
export const MERGE_SKIRT = 0.2;
/**
 * Over this much of a cut deck's road next to the seam it goes from the master's face height to its
 * own (≤ MERGE_MAX_DZ: ≤ 15 % across, ≤ 3 % at the 5 cm the compiler aims at). Why not to the centre:
 * where the centre is a few centimetres from the seam that was a kerb-like step under the wheels.
 */
export const MERGE_RAMP = 1;

const PARAPET = PARAPET_WIDTH.value;
const DIVIDER_MIN = DIVIDER_MIN_WIDTH.value;
const PARAPET_HIGH = PARAPET_HEIGHT.value;
/**
 * How far past a nose step's cut the lower road runs on under the higher deck (A1), m: hidden under
 * its riser's foot (MERGE_SKIRT below the lower face). Why not end both roads on the cut exactly: a
 * ray (a wheel's probe) down the cut met neither (45019020:40 s 4081.2).
 */
const STEP_TUCK = 0.05;

/** The cross-section at fraction t from station offset o to q (t = 0: the station itself). */
function ringAt(chunk: XwChunk, place: GeoToLocal, o: number, q: number, t: number) {
  const st = chunk.st;
  const s = st[o + ST.s] + (st[q + ST.s] - st[o + ST.s]) * t;
  // The station itself is read as stored (no interpolation error at the seams between chunks).
  const f = t === 0 ? frameAt(st, st[o + ST.s]) : frameAt(st, s);
  const z = t === 0 ? st[o + ST.z] : f.z;
  const lon = t === 0 ? st[o + ST.lon] : f.lon;
  const lat = t === 0 ? st[o + ST.lat] : f.lat;
  return {
    c: place.frame.toLocal(lat, lon, place.ellipsoidal(lat, lon, z)),
    groundY: place.frame.toLocal(lat, lon, place.ellipsoidal(lat, lon, f.ground)).y,
    frame: { ...f, lon, lat, z },
    isStation: t === 0,
  };
}

/** The local-frame direction of a compiled heading at station i (a short step along it, mapped). */
function headingTangent(chunk: XwChunk, i: number, heading: number, place: GeoToLocal): Vector3 {
  const o = i * STATION_STRIDE;
  const lon = chunk.st[o + ST.lon];
  const lat = chunk.st[o + ST.lat];
  const step = 1e-5;
  const kx = Math.cos((lat * Math.PI) / 180);
  const p = place.frame.toLocal(lat, lon, 0);
  const q = place.frame.toLocal(lat + Math.sin(heading) * step, lon + (Math.cos(heading) * step) / kx, 0);
  return new Vector3(q.x - p.x, 0, q.z - p.z).normalize();
}

const ringCache = new WeakMap<LocalFrame, WeakMap<XwChunk, ChunkRings[]>>();

/**
 * The rings of a chunk ("cross-sections" where profile.ts samples the surface: every station and as
 * many more as the Hermite surface needs to stay within 1 cm of the slab's straight faces), with
 * their tangents: central differences, and at the ends the compiled heading, which the neighbouring
 * chunk shares (a one-sided difference left the deck edges up to 0.31 m apart at seams on curves).
 * Cached per frame and chunk object (a cut deck reads its master's rings). Why not by chunk id: a
 * test or a reloaded tile may hand another object under the same id.
 */
export function chunkRings(chunk: XwChunk, place: GeoToLocal, bank = false): ChunkRings {
  let cache = ringCache.get(place.frame);
  const cached = cache?.get(chunk)?.[bank ? 1 : 0];
  if (cached) return cached;
  const n = chunk.st.length / STATION_STRIDE;
  const base = surfaceSamples(chunk.st).map(({ i, t }) => {
    const o = i * STATION_STRIDE;
    return ringAt(chunk, place, o, Math.min(o + STATION_STRIDE, (n - 1) * STATION_STRIDE), t);
  });
  const m = base.length;
  const rings: DeckRing[] = base.map((r, i) => {
    const a = base[Math.max(0, i - 1)].c;
    const b = base[Math.min(m - 1, i + 1)].c;
    return { ...r, t: new Vector3(b.x - a.x, 0, b.z - a.z).normalize() };
  });
  rings[0].t = headingTangent(chunk, 0, chunk.h0, place);
  rings[m - 1].t = headingTangent(chunk, n - 1, chunk.h1, place);
  const hw = carriagewayWidth(chunk) / 2;
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const r of rings) {
    box.minX = Math.min(box.minX, r.c.x);
    box.maxX = Math.max(box.maxX, r.c.x);
    box.minZ = Math.min(box.minZ, r.c.z);
    box.maxZ = Math.max(box.maxZ, r.c.z);
  }
  const out: ChunkRings = {
    chunk,
    rings,
    hw,
    edge: hw + PARAPET,
    laneL: hw - chunk.shoulderL,
    laneR: -(hw - chunk.shoulderR),
    bank,
    box,
  };
  if (!cache) {
    cache = new WeakMap();
    ringCache.set(place.frame, cache);
  }
  const both = cache.get(chunk) ?? [];
  both[bank ? 1 : 0] = out;
  cache.set(chunk, both);
  return out;
}

/** Height offset of the surface `u` metres left of a ring's centre (profile.ts surfaceHeight). */
export function liftAt(ring: Pick<DeckRing, "frame">, u: number, bank: boolean): number {
  return surfaceHeight(ring.frame, u, bank) - ring.frame.z;
}

/** A deck's point `u` metres left of a ring's centre, `v` above its centre height. */
export function ringPoint(ring: Pick<DeckRing, "c" | "t">, u: number, v: number): Vector3 {
  return new Vector3(ring.c.x + ring.t.z * u, ring.c.y + v, ring.c.z - ring.t.x * u);
}

/** A run's rings joined across its consecutive chunks, with the section at each ring. */
type Line = {
  rings: DeckRing[];
  /** The chunk each ring belongs to (its own sides, for a master that is itself cut). */
  owner: ChunkRings[];
  edge: number[];
  laneL: number[];
  laneR: number[];
  bank: boolean;
};

type Foot = { line: Line; k: number; tau: number; point: Vector3; tangent: Vector3 };

/** Where a ring's cross-section line meets one edge of another deck: offset along the line and the point. */
type Crossing = { u: number; point: Vector3; edge: 1 | -1 };

/**
 * A place where another run's section changes at a chunk seam (linesNear keeps that ring twice): its
 * rings k and k + 1 of the line lie at one place, with the edge before and the edge after.
 */
export type EdgeStep = { run: string; line: number; k: number };

/**
 * Which side of an EdgeStep a ring's sides are read on: −1 the edge before it (its segments up to
 * ring k), +1 the edge after it (from ring k + 1).
 */
export type StepSide = { step: EdgeStep; side: -1 | 1 };

/** Plan cross product a × b of (x, z) vectors. */
const cross = (ax: number, az: number, bx: number, bz: number) => ax * bz - az * bx;

/** The side of a ring with no other deck: road to the 壁高欄's inner face, rail at its place. */
export function openSide(own: Pick<ChunkRings, "hw" | "edge">): DeckSide {
  return {
    joined: null,
    otherLaneEdge: null,
    reach: own.hw,
    wall: { inner: own.hw, outer: own.edge },
    seam: null,
    seamOf: null,
    seamWeight: 1,
    divider: null,
    clearTo: null,
    parted: null,
  };
}

/** Order of the classes as masters: the main line, then a structure's street, then a ramp. */
const CLASS_RANK: Readonly<Record<XwClass, number>> = { expressway: 0, street: 1, ramp: 2 };

/**
 * Rank of a deck among same-direction peers: by class (CLASS_RANK), then by id; a total order, so
 * of two decks exactly one outranks the other. Why not "the main line, else neither" (P3.5): with a
 * street (P7) a street and a ramp each took the other for its master (45177678 × 4848755).
 */
export function outranks(
  runs: ReadonlyMap<string, Pick<XwRunSummary, "cls">>,
  a: string,
  b: string,
): boolean {
  const ra = CLASS_RANK[runs.get(a)?.cls ?? "ramp"];
  const rb = CLASS_RANK[runs.get(b)?.cls ?? "ramp"];
  if (ra !== rb) return ra < rb;
  return a < b;
}

/**
 * The geometry of the merges in one local frame. One per deck build: the rings it reads are cached
 * per frame (chunkRings), the lines per chunk here.
 */
export class DeckMerge {
  private readonly lines = new Map<string, Line[]>();

  constructor(
    private readonly index: DeckIndex,
    private readonly place: GeoToLocal,
    private readonly bank = false,
  ) {}

  ringsOf(chunk: XwChunk): ChunkRings {
    return chunkRings(chunk, this.place, this.bank);
  }

  /**
   * The rings of `run` near `own`'s chunk (its known chunks whose plan extent comes within `reach`,
   * 40 m but for an opening's tip followed back to its stretch: tipBreak), joined across consecutive
   * chunks (the seam ring is shared, so it is kept once).
   */
  private linesNear(run: string, own: ChunkRings, reach = 40): Line[] {
    const key = `${run}|${own.chunk.id}|${reach}`;
    const hit = this.lines.get(key);
    if (hit) return hit;
    const near = this.index
      .chunksOf(run)
      .map((c) => this.ringsOf(c))
      .filter(
        (r) =>
          r.box.maxX >= own.box.minX - reach &&
          r.box.minX <= own.box.maxX + reach &&
          r.box.maxZ >= own.box.minZ - reach &&
          r.box.minZ <= own.box.maxZ + reach,
      );
    const out: Line[] = [];
    let prevK = -2;
    for (const r of near) {
      const isNext = r.chunk.k === prevK + 1 && out.length > 0;
      const line: Line = isNext
        ? out[out.length - 1]
        : { rings: [], owner: [], edge: [], laneL: [], laneR: [], bank: r.bank };
      if (!isNext) out.push(line);
      // The seam ring is shared, so it is kept once; but where the section changes there (a 4-lane
      // master narrowing to 2 lanes at a split) it is kept twice, with each chunk's edge, so the edge
      // polyline steps square at the seam. Why not once: the edge then slanted from the wide to the
      // narrow width over the next ring interval, a cut deck met that slant instead of the narrow
      // edge, and a sliver between them was left uncovered (813455519:0 s 4.6–6.6 under 45554540).
      const isSameEdge = isNext && Math.abs(line.edge[line.edge.length - 1] - r.edge) < 1e-6;
      const from = isNext && isSameEdge ? 1 : 0;
      for (let i = from; i < r.rings.length; i++) {
        line.rings.push(r.rings[i]);
        line.owner.push(r);
        line.edge.push(r.edge);
        line.laneL.push(r.laneL);
        line.laneR.push(r.laneR);
      }
      prevK = r.chunk.k;
    }
    this.lines.set(key, out);
    return out;
  }

  /** The nearest point of another run's centre line to p (plan), on the lines near `own`. */
  private footOf(lines: Line[], p: Vector3): Foot | null {
    let best: Foot | null = null;
    let bestD = Infinity;
    for (const line of lines) {
      for (let k = 0; k + 1 < line.rings.length; k++) {
        const a = line.rings[k].c;
        const b = line.rings[k + 1].c;
        const ex = b.x - a.x;
        const ez = b.z - a.z;
        const len2 = ex * ex + ez * ez;
        if (len2 < 1e-9) continue;
        const tau = Math.min(1, Math.max(0, ((p.x - a.x) * ex + (p.z - a.z) * ez) / len2));
        const d = Math.hypot(a.x + ex * tau - p.x, a.z + ez * tau - p.z);
        if (d >= bestD) continue;
        bestD = d;
        best = { line, k, tau, point: a.clone().lerp(b, tau), tangent: new Vector3() };
      }
    }
    if (!best) return null;
    const { line, k, tau } = best;
    best.tangent = line.rings[k].t
      .clone()
      .lerp(line.rings[k + 1].t, tau)
      .normalize();
    return best;
  }

  /**
   * The point of a line's left (+1) or right (−1) slab edge at ring k: its mesh vertex there. With
   * `inset` PARAPET_WIDTH, the carriageway's edge instead (S7-4a, openBore).
   */
  private edgePoint(line: Line, k: number, sign: 1 | -1, inset = 0): Vector3 {
    const r = line.rings[k];
    const u = sign * (line.edge[k] - inset);
    return ringPoint(r, u, liftAt(r, u, line.bank));
  }

  /**
   * Where the cross-section line of `ring` meets the other deck's left (+1) or right (−1) slab edge
   * near the foot: the edge is the polyline of that deck's own edge vertices, so a point on it lies
   * on the other deck's face to the float. Null where the line meets no segment there.
   */
  private crossEdge(
    ring: DeckRing,
    foot: Foot,
    sign: 1 | -1,
    side: -1 | 1 | null = null,
    stepK = -1,
    inset = 0,
  ): Crossing | null {
    const lx = ring.t.z;
    const lz = -ring.t.x;
    const { line } = foot;
    let best: Crossing | null = null;
    // On one side of a step (`stepK`, its ring k): only the segments of that side's edge, the one next
    // to the step running on past it. Why not every segment there: the line of a ring near the step
    // meets the edge before it, the step's own piece and the edge after it, and the nearest of the
    // three (the outer edge) was taken on both sides of it, so the seam left the inner edge a ring
    // early and a sliver up to the step's width was left uncovered (157249373:0 under 44804029).
    const first = side === 1 ? Math.max(stepK + 1, foot.k - 6) : Math.max(0, foot.k - 6);
    const last = side === -1 ? Math.min(stepK, foot.k + 7) : Math.min(line.rings.length - 1, foot.k + 7);
    for (let k = first; k < last; k++) {
      const p = this.edgePoint(line, k, sign, inset);
      const q = this.edgePoint(line, k + 1, sign, inset);
      const ex = q.x - p.x;
      const ez = q.z - p.z;
      const den = cross(lx, lz, ex, ez);
      const isParallel = Math.abs(den) < 1e-9;
      if (isParallel) continue;
      const wx = p.x - ring.c.x;
      const wz = p.z - ring.c.z;
      const tau = cross(wx, wz, lx, lz) / den;
      const isPastStep = (side === -1 && k + 1 === stepK) || (side === 1 && k === stepK + 1);
      const lowest = side === 1 && isPastStep ? -Infinity : -1e-9;
      const highest = side === -1 && isPastStep ? Infinity : 1 + 1e-9;
      const isOnSegment = tau >= lowest && tau <= highest;
      if (!isOnSegment) continue;
      const u = cross(wx, wz, ex, ez) / den;
      const isNearer = best === null || Math.abs(u) < Math.abs(best.u);
      const share = isPastStep ? tau : Math.min(1, Math.max(0, tau));
      if (isNearer) best = { u, point: p.clone().lerp(q, share), edge: sign };
    }
    return best;
  }

  /**
   * The other deck's edge vertices on its left (+1) or right (−1) near `own`, as polylines: a cut
   * deck puts a ring through each one inside a cut stretch (expresswayDeck.ts), so its seam follows
   * the master's edge vertex for vertex.
   */
  edgeLines(run: string, sign: 1 | -1, own: ChunkRings): Vector3[][] {
    return this.linesNear(run, own).map((line) => line.rings.map((_, k) => this.edgePoint(line, k, sign)));
  }

  /**
   * The places where the other deck's section changes near `own` (EdgeStep): rings k and k + 1 of
   * one of its lines (edgeLines' order) at one place, from two chunks.
   */
  edgeSteps(run: string, own: ChunkRings): EdgeStep[] {
    const out: EdgeStep[] = [];
    this.linesNear(run, own).forEach((line, i) => {
      for (let k = 0; k + 1 < line.rings.length; k++) {
        const a = line.rings[k].c;
        const b = line.rings[k + 1].c;
        const isOnePlace = line.owner[k] !== line.owner[k + 1] && Math.hypot(b.x - a.x, b.z - a.z) < 1e-6;
        if (isOnePlace) out.push({ run, line: i, k });
      }
    });
    return out;
  }

  /**
   * Where a pair the compiler made one surface was left apart, by chunk: the other run, why, the
   * s range and the largest miss (expresswayDeck.ts logs one expressway_merge_skipped per chunk).
   * Only rings inside an unpadded "same" stretch count: past its end the decks are meant to part.
   */
  readonly skipped = new Map<string, MergeSkip[]>();

  private skip(own: ChunkRings, s: number, other: string, reason: MergeSkip["reason"], dz: number): void {
    const isInStretch = own.chunk.decks.some(
      (d) => d.with === other && d.relation === "same" && s >= d.s0 && s <= d.s1,
    );
    if (!isInStretch) return;
    const list = this.skipped.get(own.chunk.id) ?? [];
    const last = list.find((x) => x.with === other && x.reason === reason);
    if (last) {
      last.s0 = Math.min(last.s0, s);
      last.s1 = Math.max(last.s1, s);
      last.maxDzM = Math.max(last.maxDzM, Math.abs(dz));
    } else list.push({ with: other, reason, s0: s, s1: s, maxDzM: Math.abs(dz) });
    this.skipped.set(own.chunk.id, list);
  }

  /** What one partner is at a ring: its foot, where its slab crosses this ring's line, its height. */
  private partnerAt(own: ChunkRings, ring: DeckRing, other: string, at: StepSide | null = null) {
    const lines = this.linesNear(other, own);
    const foot = this.footOf(lines, ring.c);
    if (!foot) return null;
    const lx = ring.t.z;
    const lz = -ring.t.x;
    const d = (foot.point.x - ring.c.x) * lx + (foot.point.z - ring.c.z) * lz;
    const isAtStep = at !== null && at.step.run === other && lines[at.step.line] === foot.line;
    const side = isAtStep ? at.side : null;
    const stepK = isAtStep ? at.step.k : -1;
    const left = this.crossEdge(ring, foot, 1, side, stepK);
    const right = this.crossEdge(ring, foot, -1, side, stepK);
    // Where the cross-section misses one of its edges (its run ends there) the pair is left apart.
    if (!left || !right) return null;
    const [lo, hi] = left.u < right.u ? [left, right] : [right, left];
    const isOverlapping = lo.u < own.edge && hi.u > -own.edge;
    if (!isOverlapping) return null;
    // Heights compared where this deck's centre is: the other's face there (its centre plus its
    // bank × the offset of this centre in its own frame), against this centre. Both centres are
    // read from the compiled surfaces (the Hermite of each chunk at the ring's s and at the foot's).
    // Why not the meshes' centres (ring.c.y, foot.point.y): those lie on the chords between rings,
    // up to 1 cm off each surface, so the miss read from them was 1–16 mm off the data's; the seam
    // then left the master's face (seamWeight) and let go up to 0.6 m away from where the data's
    // |Δz| crosses MERGE_FULL_DZ and MERGE_MAX_DZ, and stood 3–4 mm off that face where the data
    // has the pair within 5 cm (S6 PR 5: 45019020:40・:41, 4848889:0), or let go where the data
    // still has it within MERGE_MAX_DZ (24402125:0, a 15.8 cm face over the master's edge).
    const { line, k, tau } = foot;
    const r = line.rings[k];
    const q = line.rings[k + 1];
    const theirU = (ring.c.x - foot.point.x) * foot.tangent.z - (ring.c.z - foot.point.z) * foot.tangent.x;
    const theirLift = liftAt(r, theirU, line.bank) * (1 - tau) + liftAt(q, theirU, line.bank) * tau;
    const footS = r.frame.s + (q.frame.s - r.frame.s) * tau;
    const theirChunk = chunkHolding(line.owner[k].chunk, line.owner[k + 1].chunk, footS);
    const theirZ = compiledZ(theirChunk, footS);
    const ownZ = compiledZ(own.chunk, ring.frame.s);
    const dz = theirZ + theirLift - ownZ;
    const isSameWay = foot.tangent.dot(ring.t) > 0;
    // Their face u metres left of this centre, over this deck's own face there (both compiled, as dz):
    // the point's offset in their frame is their offset of this centre plus u along the two lefts.
    const along = ring.t.dot(foot.tangent);
    const faceOver = (u: number) => {
      const v = theirU + u * along;
      const lift = liftAt(r, v, line.bank) * (1 - tau) + liftAt(q, v, line.bank) * tau;
      return theirZ + lift - ownZ - liftAt(ring, u, own.bank);
    };
    return { other, foot, d, lo, hi, dz, isSameWay, faceOver, theirChunk };
  }

  /**
   * The two sides of a ring of `own` as the decks it shares a surface with leave them (DeckSide):
   * where its road ends, which 壁高欄 stand, the seam on a master's edge, and what the markings need.
   *
   * Same-direction partners first, then opposite ones, so the answer does not depend on the order of
   * `decks`: a seam on a same-direction master is kept (an opposite deck beyond it does not move the
   * road's end off the master's face), and the master's road out to its edge is then cut back by a
   * 分離壁 there. `depth` 1 is a master's own sides, read to see whether it is cut itself. `at` reads
   * one partner's edges on one side of a step in its section (a cut deck's two rings there).
   */
  sides(own: ChunkRings, ring: DeckRing, depth = 0, at: StepSide | null = null): RingSides {
    const run = own.chunk.run;
    const out: RingSides = { left: openSide(own), right: openSide(own) };
    const partners = this.index
      .partnersAt(own.chunk, ring.frame.s)
      .map((other) => this.partnerAt(own, ring, other, at))
      .filter((p) => p !== null)
      .toSorted((a, b) => Number(b.isSameWay) - Number(a.isSameWay));
    const isEdge = this.edgesOf(own, partners, null);
    for (const p of partners) {
      // The side the other deck lies on; at a nose (centres on one point) its left.
      const sign: 1 | -1 = p.d >= 0 ? 1 : -1;
      const sideKey = sign > 0 ? "left" : "right";
      const isApart = Math.abs(p.dz) > MERGE_MAX_DZ;
      if (p.isSameWay) {
        const isMaster = outranksAsMaster(this.index, run, p.other);
        if (isApart) {
          this.skip(own, ring.frame.s, p.other, "level_apart", p.dz);
          // Both facing sides 縁: this one (above), the other's asked of its own sides (the cut deck
          // asks only that; a master asks whether the other stands by the wall too, which holds only
          // where its side is a 縁). Why not this deck's side alone: a master one slab with a deck
          // joined beside it stood the wall between its lanes and that deck, under its seam (ship
          // 4854234:29 on 44803854, 85 seam probes up to 7.7 cm off).
          const isBothEdges = isEdge[sideKey] && (!isMaster || this.partnerIsEdge(own, ring, p.foot));
          const divider = isBothEdges
            ? this.dividerOf(own, out[sideKey], { ...p, sign, isOwnMaster: !isMaster })
            : null;
          // A master stands by the wall only where the deck cut at its edge has let go too: each reads
          // |Δz| at its own centre, and near the let-go point the cut deck may still end on a seam on
          // the master's edge. Why not ask the cut deck too: it then kept its own rail, in the
          // master's lane 0, for the metres it had let go and the master not yet (汐留 s 93.8–93.9);
          // its wall over the master's road, still out to its edge below, leaves no slit. Why not
          // ask neither: where the master let go first its road drew back under the wall while the
          // ramp, still cut on it, ran on to meet it over the master's lane 0 (汐留 s 4951, 0.16 m up;
          // tests/expresswayDivider.test.ts 13).
          const isShared =
            divider !== null &&
            (isMaster || depth > 1 || this.partnerSeesDivider(own, ring, { ...p, sign }, depth + 1));
          if (divider && isShared) {
            out[sideKey] = { ...out[sideKey], ...divider.side };
            if (depth === 0 && divider.record) this.record(own, ring.frame.s, p.other, divider.record);
            continue;
          }
          if (!isMaster) this.letGo(out, own, p.lo, p.hi, sign);
          continue;
        }
        // A master whose own road is closed here (tucked under its own master, as 1号羽田線's end is
        // under C1 at 浜崎橋) shows no face to meet: the pair is left to the decks that do show.
        // Why not cut at its edge anyway: the seam would hang over nothing (holes at 813455519:0).
        const isHidden = isMaster && depth === 0 && this.isMasterClosed(p.foot);
        if (isHidden) continue;
        const shortfall = isMaster && depth === 0 ? this.masterShortfall(p.foot, ring) : 0;
        this.joinSameWay(out, own, ring, { ...p, sign, isMaster, shortfall });
        continue;
      }
      if (isApart) {
        this.skip(own, ring.frame.s, p.other, "level_apart", p.dz);
        continue;
      }
      const side = out[sideKey];
      // A seam on a same-direction master stays: the road ends on that master's face.
      if (side.seam) continue;
      // 分離壁 in the middle of the overlap, once it is a wall wide: below that the two rails at
      // their own places already overlap each other, and moving one to the middle would jump.
      const nearEnd = sign > 0 ? p.lo.u : p.hi.u;
      const overlap = sign * (sign * own.edge - nearEnd);
      const isWide = overlap >= PARAPET;
      if (!isWide) continue;
      const middle = Math.abs((sign * own.edge + nearEnd) / 2);
      const keepsWall = run < p.other;
      const reach = keepsWall ? middle - PARAPET / 2 : middle;
      out[sideKey] = {
        ...side,
        reach: Math.min(side.reach, reach),
        wall: keepsWall ? { inner: middle - PARAPET / 2, outer: middle + PARAPET / 2 } : null,
      };
    }
    if (isBoreChunk(own.chunk)) this.openBore(own, ring, out, depth);
    return out;
  }

  /**
   * The openings of a run's loaded chunks (format.ts XwOpening) as stretches of the run: pieces on
   * consecutive chunks with the same side and other run whose ends meet within 1 cm are one. Why not
   * each chunk's own: an opening crossing a chunk's border leaves 5–11 cm in the next chunk (S7-3
   * review 2, N1), and that chunk alone would read it as a wall's end there.
   */
  private openingsOfRun(run: string): XwOpening[] {
    const known = this.runOpenings.get(run);
    if (known) return known;
    const pieces = this.index
      .chunksOf(run)
      .flatMap((c) => c.openings ?? [])
      .toSorted((a, b) => a.s0 - b.s0);
    const out: XwOpening[] = [];
    for (const o of pieces) {
      const last = out.find((x) => x.side === o.side && x.with === o.with && Math.abs(x.s1 - o.s0) <= 0.01);
      if (last) last.s1 = Math.max(last.s1, o.s1);
      else out.push({ ...o });
    }
    this.runOpenings.set(run, out);
    return out;
  }

  private readonly runOpenings = new Map<string, XwOpening[]>();

  /**
   * Another run's carriageway across a ring's line (openBore): its foot, its two carriageway edges
   * (offsets left of this centre, lo ≤ hi) and its centre's offset `d`; null where the line misses
   * one of its edges (before its start, past its end).
   */
  private besideAt(own: ChunkRings, ring: DeckRing, other: string, reach = 40) {
    const foot = this.footOf(this.linesNear(other, own, reach), ring.c);
    if (!foot) return null;
    const left = this.crossEdge(ring, foot, 1, null, -1, PARAPET);
    const right = this.crossEdge(ring, foot, -1, null, -1, PARAPET);
    if (!left || !right) return null;
    const [lo, hi] = left.u < right.u ? [left, right] : [right, left];
    const d = (foot.point.x - ring.c.x) * ring.t.z - (foot.point.z - ring.c.z) * ring.t.x;
    // The other's face over this centre against this centre, from the compiled surfaces: partnerAt's
    // dz, the one the merge's one-slab and 分離壁 rules read (S7-4 review 1, addendum 2).
    const { line, k, tau } = foot;
    const r = line.rings[k];
    const q = line.rings[k + 1];
    const theirU = (ring.c.x - foot.point.x) * foot.tangent.z - (ring.c.z - foot.point.z) * foot.tangent.x;
    const theirLift = liftAt(r, theirU, line.bank) * (1 - tau) + liftAt(q, theirU, line.bank) * tau;
    const footS = r.frame.s + (q.frame.s - r.frame.s) * tau;
    const theirChunk = chunkHolding(line.owner[k].chunk, line.owner[k + 1].chunk, footS);
    const dz = compiledZ(theirChunk, footS) + theirLift - compiledZ(own.chunk, ring.frame.s);
    return { foot, lo, hi, d, dz };
  }

  /**
   * Whether the other run's carriageway stays inside this bore's wall band (`band`, from its centre)
   * all the way from the opening's stretch end to run distance s (S7-4 review 1, must 1): read on
   * this run's own line every TIP_STEP_M. Why: a ramp that leaves, then crosses over or under the
   * main line and comes back into its wall band farther on is not the opening's tip, and the main
   * line's wall must stand there (大橋 JCT's ramps turn over the main line). Why not by height: past
   * the stretch the two part in height too, as a rule, and that would need a new threshold. A tip
   * reaching past the run's loaded line (40 m round this chunk) is taken as broken. Null where it is
   * unbroken, else why not (TipBreak: counted, S7-4 review 1, addendum 2's C).
   */
  private tipBreak(own: ChunkRings, s: number, o: XwOpening, sign: 1 | -1, band: number): TipBreak | null {
    const from = s > o.s1 ? o.s1 : o.s0;
    const dir = Math.sign(s - from);
    // Both runs' lines as far as the stretch's end from this chunk (rounded up to 50 m, so the cache
    // keeps a few): a tip running over a whole chunk past its stretch found this run's line unloaded
    // and stood its wall over the other carriageway (S7-4 review 1, addendum 2's C: 1 ring on ship).
    const reach = Math.max(40, Math.ceil((Math.abs(s - from) + 40) / 50) * 50);
    const lines = this.linesNear(own.chunk.run, own, reach);
    for (let t = from + dir * TIP_STEP_M; dir * (s - t) > 1e-6; t += dir * TIP_STEP_M) {
      const line = lines.find((l) => l.rings[0].frame.s <= t && l.rings[l.rings.length - 1].frame.s >= t);
      if (!line) return "ownLine";
      let k = 0;
      while (k < line.rings.length - 2 && line.rings[k + 1].frame.s < t) k++;
      const a = line.rings[k];
      const b = line.rings[k + 1];
      const tau = (t - a.frame.s) / (b.frame.s - a.frame.s || 1);
      const at = ringBetween(a, b, Math.min(1, Math.max(0, tau)), false);
      const beside = this.besideAt(own, at, o.with, reach);
      // No crossing of its carriageway with this ring's line: out of the band if even its centre line
      // lies farther than the band plus its own half slab (it has turned away); its run's own end if
      // the nearest point of it is that end (40636701 ends 1 m past 888066399's stretch, and comes back
      // 170 m on as another stretch of road: a real break); else its line is not loaded (unknown).
      const foot = beside ? null : this.footOf(this.linesNear(o.with, own, reach), at.c);
      const isFarOff =
        foot !== null &&
        Math.hypot(foot.point.x - at.c.x, foot.point.z - at.c.z) - foot.line.edge[foot.k] > band;
      const isRunEnd =
        foot !== null &&
        ((foot.k === 0 && foot.tau <= 1e-9 && foot.line.owner[0].chunk.prev === null) ||
          (foot.k + 2 === foot.line.rings.length &&
            foot.tau >= 1 - 1e-9 &&
            foot.line.owner[foot.k + 1].chunk.next === null));
      if (!beside) return isFarOff ? "band" : isRunEnd ? "otherEnd" : "otherLine";
      const near = sign > 0 ? beside.lo.u : -beside.hi.u;
      const isInBand = near < band;
      if (!isInBand) return "band";
    }
    return null;
  }

  /** Whether any loaded chunk of a run has an opening (its bore's walls follow them: refineRings). */
  hasOpenings(run: string): boolean {
    return this.openingsOfRun(run).length > 0;
  }

  /**
   * What each tunnel or cut chunk's openings came to, by chunk (expresswayDeck.ts logs one
   * expressway_bore_opening per chunk): the rings opened (s range per other run and side, and how far
   * past the data's stretch), the openings whose other run has no loaded chunk (N1: left walled),
   * and the rings where the other run lies on the other side from the data's (left walled).
   */
  readonly boreOpenings = new Map<string, BoreOpeningRecord>();

  private boreRecord(chunk: string): BoreOpeningRecord {
    const known = this.boreOpenings.get(chunk);
    if (known) return known;
    const fresh: BoreOpeningRecord = {
      opened: [],
      noPartner: [],
      sideMismatch: [],
      tipBreaks: { band: 0, otherEnd: 0, otherLine: 0, ownLine: 0 },
      overlap: { rings: 0, maxFromStretchM: 0, apart: 0 },
      dividerRings: 0,
      apartOverlap: 0,
    };
    this.boreOpenings.set(chunk, fresh);
    return fresh;
  }

  /**
   * A tunnel or cut's sides opened to the runs its openings name (S7-4a), on `out` as the merge left
   * it. A side opens where the ring lies in one of its run's opening stretches, or past one while
   * the other run's carriageway still comes inside this chunk's wall band (boreWallBand: no room for
   * the wall there), and only where that run's line is loaded and its carriageway crosses this
   * ring's line (N1: no chunk, no opening). The side is the data's, checked against the other run's
   * centre: where that lies 1 m or more to the other side, the wall stays and the ring is counted
   * (S7-4 review 0: half of S7-3's sides were reversed). Within 1 m it cannot tell, so the data's.
   *
   * The opened side's floor runs out: where this deck is cut at the other's edge (it is the child)
   * to its seam there, as the merge put it; where it is the master, inside the stretch or where the
   * merge ran its road out, to its slab edge (the child's seam lies on it); an opened side floors its
   * wall band too (to its slab edge, unless it ends on a seam). An open tip runs out to the farther of
   * that and the other carriageway's edge + STEP_TUCK (rule C); only a 分離壁 (the two roads more than
   * MERGE_MAX_DZ apart) stops at halfway between the two carriageways' edges. Why not a bore's
   * own rule for the floor inside the stretch: the seam and its probes would be two (joinSameWay is
   * the viaduct's, tested and measured).
   */
  private openBore(own: ChunkRings, ring: DeckRing, out: RingSides, depth: number): void {
    const structure = own.chunk.structure as "tunnel" | "cut";
    const band = own.hw + boreWallBand(structure);
    const s = ring.frame.s;
    const record = depth === 0 ? this.boreRecord(own.chunk.id) : null;
    for (const o of this.openingsOfRun(own.chunk.run)) {
      const sign: 1 | -1 = o.side === "left" ? 1 : -1;
      const key = o.side;
      const side = out[key];
      if (side.opening) continue;
      const isInStretch = s >= o.s0 - 1e-6 && s <= o.s1 + 1e-6;
      const hasChunks = this.index.chunksOf(o.with).length > 0;
      if (!hasChunks) {
        const isOwnPiece = (own.chunk.openings ?? []).some((x) => x.with === o.with && x.side === o.side);
        const isNew = isOwnPiece && record !== null && !record.noPartner.includes(o.with);
        if (isNew) record!.noPartner.push(o.with);
        continue;
      }
      const beside = this.besideAt(own, ring, o.with);
      // The ring's line misses the other carriageway (before its start, past its end): nothing beside.
      if (!beside) continue;
      const { foot, lo, hi, d, dz } = beside;
      // The other run 1 m or more on the side opposite the data's: walled, counted inside the stretch
      // (past it there is no opening to check).
      const isSure = Math.abs(d) >= SIDE_SURE_M;
      const isOtherSide = isSure && Math.sign(d) !== sign;
      if (isOtherSide) {
        if (record && isInStretch) addStretch(record.sideMismatch, o, s);
        continue;
      }
      // Its carriageway's nearest edge on the opening's side, metres from this centre towards it (its
      // carriageway's edge, not its slab's: crossEdge with PARAPET).
      const near = sign > 0 ? lo.u : -hi.u;
      const isPast = !isInStretch && near < band;
      const broken = isPast ? this.tipBreak(own, s, o, sign, band) : null;
      if (isPast && broken !== null && record) record.tipBreaks[broken]++;
      const isOnFromStretch = isPast && broken === null;
      // Rule A (addendum 3): past the stretch but the two carriageways still overlap: the stretch goes
      // on (the data's end lies 0.2–2 m short of where they part), its rules, no 分離壁.
      const isOverlap = isOnFromStretch && near < own.hw;
      const isApart = Math.abs(dz) > MERGE_MAX_DZ;
      if (isOverlap && record) {
        const from = s > o.s1 ? o.s1 : o.s0;
        record.overlap.rings++;
        record.overlap.maxFromStretchM = Math.max(record.overlap.maxFromStretchM, Math.abs(s - from));
        if (isApart) record.overlap.apart++;
      }
      // On the stretch the side opens only where the other's slab reaches past this edge (in plan, as
      // the merge's joinSameWay reads it) or the merge has let this rail go anyway (a deck cut on the
      // other's). Why not wherever the data's stretch
      // runs: near the nose the other lies wholly inside this slab, and an opened side there ended
      // its floor at the slab's edge over nothing (28127108:5 s 1148–1330 by 190617371).
      const slabL = this.crossEdge(ring, foot, 1);
      const slabR = this.crossEdge(ring, foot, -1);
      const farSlab =
        slabL && slabR ? (sign > 0 ? Math.max(slabL.u, slabR.u) : -Math.min(slabL.u, slabR.u)) : -Infinity;
      const isPastEdge = farSlab > own.edge;
      const isBesideHere = side.wall === null || isPastEdge;
      const isInside = (isInStretch || isOverlap) && isBesideHere;
      const isTip = isOnFromStretch && !isOverlap;
      if (!isInside && !isTip) continue;
      // Addenda 2 and 5: wherever the two roads are more than MERGE_MAX_DZ apart, on the stretch too (the
      // data's stretch is where the other comes inside the wall band in plan, not one surface), a
      // 分離壁 halfway between the two carriageways. Where they overlap there is no room for it: both
      // keep their walls, as on main (two boxes of different heights over one another in plan, which
      // the runtime cannot draw: counted for the compiler).
      const isOverlapping = near < own.hw;
      if (isApart && isOverlapping) {
        if (record) record.apartOverlap++;
        continue;
      }
      const isDivider = isApart;
      if (isDivider && record) record.dividerRings++;
      const isOwnCut = outranksAsMaster(this.index, own.chunk.run, o.with);
      const isCutHere = isOwnCut && side.seam !== null && side.seamOf?.run === o.with;
      const isMasterOut = !isOwnCut && (isInside || side.reach >= own.edge - 1e-9);
      // What the stretch's rule spans here: the seam a cut deck ends on, a master's slab edge, else its
      // own carriageway's edge (rule B: never short of it).
      const stretchReach = isCutHere ? side.reach : isMasterOut ? own.edge : own.hw;
      const middle = (own.hw + near) / 2;
      // Rule C (addendum 3): an open tip spans out to the farther of the stretch's reach and the other
      // carriageway's edge + STEP_TUCK, whatever the other side does at its own rings (they switch at
      // different places, and a floor stopped halfway left a strip under neither). Only the 分離壁
      // stops at the middle. Why not halfway for both, as before: each side computed where the other
      // would stop and the two lines did not meet (28127106:0 s 114.43, 4849055:1 s 92.61).
      // Rule B (never short of its own carriageway's edge) needs no term here: a tip and a 分離壁 come
      // only where near ≥ hw (else rule A or apartOverlap), so near + STEP_TUCK and the middle are past
      // hw already. Why not keep max(…, hw) to be safe: it never acted (review of #120, a dead term).
      const tipReach = Math.max(stretchReach, near + STEP_TUCK);
      // Addendum 5: an opened side floors its wall band too, at road height, out to its slab edge (a
      // groove under the removed wall where the other's floor did not reach), unless it ends on a seam.
      // Not on a seam's side: its reach is the seam's, which lies past this centre where the other covers
      // it (negative), and a floor at 0 there dropped the seam (98848277:0 under 331922709).
      const bandReach = isCutHere ? -Infinity : own.edge;
      const reach = isDivider ? middle : Math.max(isTip ? tipReach : stretchReach, bandReach);
      const keepsSeam = isCutHere && reach <= side.reach + 1e-9;
      out[key] = {
        ...side,
        wall: null,
        reach,
        seam: keepsSeam ? side.seam : null,
        seamOf: keepsSeam ? side.seamOf : null,
        seamWeight: keepsSeam ? side.seamWeight : 1,
        opening: { with: o.with, isTip: isTip && !isInside, ...(isDivider ? { isDivider: true } : {}) },
      };
      if (record) addStretch(record.opened, o, s);
      // The other side of a deck cut at the other's edge, where its slab edge lies on the other's
      // slab (the merge's joinSameWay drops that rail too): no wall there either, its floor and ceiling
      // out to where the merge ends its road. Why not keep it, as the opening's rule alone says: near
      // the nose the ramp lies over the main line's lanes, and its far wall stood in them (a car on the
      // main line ran into it, tests/expresswayBoreOpenings.test.ts D).
      const farKey = sign > 0 ? "right" : "left";
      const far = out[farKey];
      const farEdge = -sign * own.edge;
      const isFarOnIt =
        isOwnCut &&
        !far.opening &&
        slabL !== null &&
        slabR !== null &&
        farEdge >= Math.min(slabL.u, slabR.u) &&
        farEdge <= Math.max(slabL.u, slabR.u);
      if (isFarOnIt) out[farKey] = { ...far, wall: null, opening: { with: o.with, isTip, isCovered: true } };
    }
  }

  /**
   * The sides of a ring that are no 縁 (edge): a same-direction deck at its height is one slab with
   * it there (it cut on that deck, or that deck running on past its slab edge). A 分離壁 stands only
   * between two 縁; past a side that is none the drop is that other deck's, not this one's.
   * `exclude`: a run not to count (the deck asking, when another deck asks about this one).
   */
  private edgesOf(
    own: ChunkRings,
    partners: ReadonlyArray<{
      other: string;
      isSameWay: boolean;
      dz: number;
      d: number;
      lo: Crossing;
      hi: Crossing;
    }>,
    exclude: string | null,
  ): { left: boolean; right: boolean } {
    const isEdge = { left: true, right: true };
    for (const p of partners) {
      const isOneSlab = p.isSameWay && Math.abs(p.dz) <= MERGE_MAX_DZ && p.other !== exclude;
      if (!isOneSlab) continue;
      const sign = p.d >= 0 ? 1 : -1;
      const farEnd = sign > 0 ? p.hi.u : p.lo.u;
      const isCut = outranksAsMaster(this.index, own.chunk.run, p.other);
      const isPast = sign * farEnd > own.edge;
      if (isCut || isPast) isEdge[sign > 0 ? "left" : "right"] = false;
    }
    return isEdge;
  }

  /**
   * Whether the other deck's side facing this ring, at the foot, is a 縁 (edgesOf, this deck left out:
   * the pair itself may still be one slab in the other's reading near the let-go point).
   */
  private partnerIsEdge(own: ChunkRings, ring: DeckRing, foot: Foot): boolean {
    const { line, k, tau } = foot;
    const at = ringBetween(line.rings[k], line.rings[k + 1], tau, false);
    const other = ownerHolding(line, k, at.frame.s);
    const partners = this.index
      .partnersAt(other.chunk, at.frame.s)
      .map((x) => this.partnerAt(other, at, x, null))
      .filter((x) => x !== null);
    const edges = this.edgesOf(other, partners, own.chunk.run);
    const u = (ring.c.x - at.c.x) * at.t.z - (ring.c.z - at.c.z) * at.t.x;
    return u >= 0 ? edges.left : edges.right;
  }

  /**
   * Whether the other deck stands by a 分離壁 on the side facing this ring, read at the foot of this
   * deck's slab edge on that side (`p.sign`) on the other's line.
   */
  private partnerSeesDivider(
    own: ChunkRings,
    ring: DeckRing,
    p: { other: string; foot: Foot; sign: 1 | -1 },
    depth: number,
  ): boolean {
    // Read the other at the foot of this deck's slab edge on its side (where the seam lies), not of
    // this ring's centre: the other's cross-section through that edge point is the one whose answer
    // holds there. Why not the centre's foot: it lands 4.75 m × the angle between the lines off
    // (8 cm a degree), and there this deck stood the wall while the other, a few centimetres on,
    // still ended on a seam on its edge (ship 28127732:1 s 303.7 on 44351599). Why not the other's
    // point whose own foot falls on this ring: still the centre's, reversed, and it opened a drop
    // with no wall elsewhere (24402611:25 s 4099.1 on 45554540).
    const edgeAt = ringPoint(ring, p.sign * own.edge, 0);
    const foot = this.footOf(this.linesNear(p.other, own), edgeAt) ?? p.foot;
    const { line, k, tau } = foot;
    const at = ringBetween(line.rings[k], line.rings[k + 1], tau, false);
    const other = ownerHolding(line, k, at.frame.s);
    const sd = this.sides(other, at, depth);
    const u = (ring.c.x - at.c.x) * at.t.z - (ring.c.z - at.c.z) * at.t.x;
    const side = u >= 0 ? sd.left : sd.right;
    return side.clearTo !== null;
  }

  /** Whether a master's road is closed at the foot: nothing of it shows (tucked under its own master). */
  private isMasterClosed(foot: Foot): boolean {
    const { line, k, tau } = foot;
    const at = ringBetween(line.rings[k], line.rings[k + 1], tau, false);
    const master = ownerHolding(line, k, at.frame.s);
    const sd = this.sides(master, at, 1);
    return sd.left.reach + sd.right.reach <= 1e-3;
  }

  /**
   * How far a master's own road stops short of its slab edge on the side facing this ring (0: it
   * runs out to its edge, or its own 壁高欄 stands at its place). Short where a 分離壁 stands on that
   * side (it shares a slab with an opposite carriageway there) or it is itself cut by its own master:
   * a seam on its nominal edge would then meet no face of it.
   */
  private masterShortfall(foot: Foot, ring: DeckRing): number {
    const { line, k, tau } = foot;
    const at = ringBetween(line.rings[k], line.rings[k + 1], tau, false);
    const master = ownerHolding(line, k, at.frame.s);
    const sd = this.sides(master, at, 1);
    const u = (ring.c.x - at.c.x) * at.t.z - (ring.c.z - at.c.z) * at.t.x;
    const side = u >= 0 ? sd.left : sd.right;
    const isOwnWall =
      side.wall !== null && Math.abs(side.wall.inner - master.hw) < 1e-3 && side.seam === null;
    if (isOwnWall) return 0;
    return Math.max(0, master.edge - side.reach);
  }

  /**
   * A master whose pair has let go (MERGE_MAX_DZ): its 壁高欄 returns only where it stands clear of
   * the other deck's carriageway; over it the road still runs out to the slab edge (the two faces are
   * then a step apart, never a wall in the other's shoulder: review of P3.5, W1 at 4853798 s 198).
   */
  private letGo(out: RingSides, own: ChunkRings, lo: Crossing, hi: Crossing, sign: 1 | -1): void {
    const side = out[sign > 0 ? "left" : "right"];
    // Its carriageway: its slab less the parapets at both edges.
    const [from, to] = [lo.u + PARAPET, hi.u - PARAPET];
    const reachesWall = sign > 0 ? to > own.hw && from < own.edge : from < -own.hw && to > -own.edge;
    // A 分離壁 that side (another partner, A1) stays: it stands between the lanes, in no one's lane,
    // and without it the drop to that partner had no wall (ship 44804029:4 s 511–617, 0.6–1.6 m).
    const isDivided = side.divider !== null;
    if (!reachesWall || isDivided) return;
    side.wall = null;
    side.reach = Math.max(side.reach, own.edge);
  }

  /**
   * The 分離壁 between two same-direction decks that have let go of one surface (A1, 汐留): where
   * their lanes do not overlap (g ≥ 0) and their slabs still overlap by a wall's width, one wall
   * stands between the lanes' edges instead of each deck's own 壁高欄 (the higher deck's rail stood
   * in the lower one's lane 0 at 汐留). The higher deck builds it (its outer face reaching down past
   * the lower deck's face); the lower one runs its road on under it to the wall's centre, as the
   * opposite pair's deck without the 分離壁 does. Null where the rule does not apply: the lanes
   * overlap (a 合流's wedge, left as it was), the slabs overlap by less than PARAPET (the two rails
   * at their own places already overlap, moving one would jump), the other deck is a cut or a
   * tunnel (its walls are its own, S7-4), or that side already ends on a master's seam.
   *
   * Where the lanes' edges are closer than DIVIDER_MIN the wall fills the gap between them exactly (a
   * plate where they touch), as high as the drop past MERGE_MAX_DZ, up to PARAPET_HEIGHT: low at a
   * nose (1 cm at 45021972:3), a full rail where two decks metres apart in height touch (ship). Under
   * the full height it is the ledger's nose-step, a full wall thinner than PARAPET its thin-divider.
   * Why not a wall DIVIDER_MIN wide there: it stood up to 0.11 m inside both lanes, 8 m alone at
   * 45021972:3 s 642–650. Why not no wall (both roads cut in the middle of the gap): ship had drops
   * of up to 6.75 m with nothing at their edge. Why not a wall only past some drop: a new threshold.
   * Why not each deck's own rail as before: the ramp's rail then stood a metre inside the other's
   * lane 0.
   *
   * Why not move the ramp's plan off the main line (`--ramp-shift`, PR 4): 2.26 m at 汐留 over
   * MAX_LATERAL_SHIFT, and the component solved again moves the main line too. Why not hold the pair
   * to one surface longer (`--nose-surface overlap`): the network's heights move, T3 and the overlaps
   * grew (PR 4's B).
   */
  private dividerOf(
    own: ChunkRings,
    side: DeckSide,
    p: {
      lo: Crossing;
      hi: Crossing;
      sign: 1 | -1;
      d: number;
      dz: number;
      foot: Foot;
      theirChunk: XwChunk;
      other: string;
      faceOver: (u: number) => number;
      /** This deck is the master over the other (the other is the deck cut at its edge). */
      isOwnMaster: boolean;
    },
  ): { side: Partial<DeckSide>; record: DividerSample | null } | null {
    if (side.seam !== null || isBoreChunk(p.theirChunk) || isBoreChunk(own.chunk)) return null;
    const { sign, d, foot } = p;
    const { line, k, tau } = foot;
    const at = (arr: number[]) => arr[k] + (arr[k + 1] - arr[k]) * tau;
    // The two lanes' facing edges, measured from this centre towards the other deck (a ≤ b).
    const itsLeft = d + at(line.laneL);
    const itsRight = d + at(line.laneR);
    const nearEdge = sign > 0 ? Math.min(itsLeft, itsRight) : Math.max(itsLeft, itsRight);
    const a = sign > 0 ? own.laneL : -own.laneR;
    const b = sign * nearEdge;
    const g = b - a;
    const isLaneOverlap = g < 0;
    if (isLaneOverlap) return null;
    const nearEnd = sign > 0 ? p.lo.u : p.hi.u;
    const overlap = own.edge - sign * nearEnd;
    const isNarrow = overlap < PARAPET;
    if (isNarrow) return null;
    const isUpper = p.dz < 0;
    // The lower deck, where the other is the deck cut at its edge (this the master), keeps its road out
    // to its slab edge, under the wall and the other's slab: where the other still ends on a seam on
    // that edge a few millimetres on (each reads |Δz| at its own centre) the face is there. Why not
    // draw the road back under the wall: at the let-go point the cut deck's seam hung past the road's
    // end for those millimetres (ship 28127732:1 s 303.7, 28188269:1 s 67.1, 60867241:1 s 244: a seam
    // probe there met the cut deck's road 0.14–0.15 m up).
    const keep = (u: number) => (p.isOwnMaster ? Math.max(u, own.edge) : u);
    const isTight = g < DIVIDER_MIN;
    if (isTight) {
      // The wall fills the gap between the lanes' edges exactly (g wide, 0 where they touch), as high
      // over the higher road as the drop has opened past MERGE_MAX_DZ, up to a 壁高欄's height; its
      // outer face reaches down past the lower face, and the lower road runs on under it.
      if (!isUpper)
        return {
          side: {
            wall: null,
            reach: keep(a + STEP_TUCK),
            divider: null,
            clearTo: a,
            otherLaneEdge: nearEdge,
            parted: p.other,
          },
          record: null,
        };
      const dz = -p.faceOver(sign * b);
      const rise = Math.min(PARAPET_HIGH, Math.max(0, dz - MERGE_MAX_DZ));
      const isFull = rise >= PARAPET_HIGH - 1e-9;
      return {
        side: {
          wall: { inner: a, outer: b },
          reach: a,
          divider: { drop: dz + MERGE_SKIRT, rise: isFull ? null : rise },
          clearTo: a,
          otherLaneEdge: nearEdge,
          parted: p.other,
        },
        record: { kind: isFull ? "wall" : "step", width: g, drop: dz + MERGE_SKIRT, dz, gap: g },
      };
    }
    const width = Math.min(PARAPET, g);
    // The middle of the slabs' overlap (where the two rails at their own places would meet), held so
    // both faces stay off both lanes (g ≥ width, so it fits).
    const middle = (own.edge + sign * nearEnd) / 2;
    const centre = Math.min(b - width / 2, Math.max(a + width / 2, middle));
    const inner = centre - width / 2;
    const outer = centre + width / 2;
    if (!isUpper)
      return {
        side: {
          wall: null,
          reach: keep(centre),
          divider: null,
          clearTo: inner,
          otherLaneEdge: nearEdge,
          parted: p.other,
        },
        record: null,
      };
    const drop = -p.faceOver(sign * outer) + MERGE_SKIRT;
    return {
      side: {
        wall: { inner, outer },
        reach: inner,
        divider: { drop, rise: null },
        clearTo: inner,
        otherLaneEdge: nearEdge,
        parted: p.other,
      },
      record: { kind: "wall", width, drop, dz: drop - MERGE_SKIRT, gap: g },
    };
  }

  /**
   * The 分離壁 a chunk builds (A1), per partner: the s range, the thinnest and its largest drop, and
   * each stretch where it is thinner than PARAPET (the ledger's thin-divider); and the stretches where
   * the wall filling the gap between the lanes' edges is lower than a 壁高欄 (nose-step). Only the
   * rings of the chunk's own build (depth 0) count, on the higher deck.
   */
  dividersOf(chunk: string): { walls: Divider[]; steps: NoseStep[] } {
    const walls: Divider[] = [];
    const steps: NoseStep[] = [];
    const byOther = this.dividerSamples.get(chunk);
    if (!byOther) return { walls, steps };
    for (const [other, samples] of [...byOther].toSorted(([x], [y]) => (x < y ? -1 : 1))) {
      const list = samples.toSorted((x, y) => x.s - y.s);
      // Consecutive samples (by s) where `holds`, as stretches.
      const runsOf = (holds: (x: DividerSampleAt) => boolean) => {
        const out: DividerSampleAt[][] = [];
        let current: DividerSampleAt[] = [];
        for (const x of list) {
          if (holds(x)) {
            current.push(x);
            continue;
          }
          if (current.length > 0) out.push(current);
          current = [];
        }
        if (current.length > 0) out.push(current);
        return out;
      };
      const wallSamples = list.filter((x) => x.kind === "wall");
      const hasWall = wallSamples.length > 0;
      if (hasWall)
        walls.push({
          with: other,
          s0: wallSamples[0].s,
          s1: wallSamples[wallSamples.length - 1].s,
          minWidthM: Math.min(...wallSamples.map((x) => x.width)),
          maxDropM: Math.max(...wallSamples.map((x) => x.drop)),
          thin: runsOf((x) => x.kind === "wall" && x.width < PARAPET - 1e-9).map((r) => ({
            s0: r[0].s,
            s1: r[r.length - 1].s,
            minWidthM: Math.min(...r.map((x) => x.width)),
            maxDzM: Math.max(...r.map((x) => x.dz)),
          })),
        });
      for (const r of runsOf((x) => x.kind === "step"))
        steps.push({
          with: other,
          s0: r[0].s,
          s1: r[r.length - 1].s,
          maxDzM: Math.max(...r.map((x) => x.dz)),
          minGapM: Math.min(...r.map((x) => x.gap)),
        });
    }
    return { walls, steps };
  }

  private readonly dividerSamples = new Map<string, Map<string, DividerSampleAt[]>>();

  private record(own: ChunkRings, s: number, other: string, x: DividerSample): void {
    const byOther = this.dividerSamples.get(own.chunk.id) ?? new Map<string, DividerSampleAt[]>();
    const list = byOther.get(other) ?? [];
    list.push({ ...x, s });
    byOther.set(other, list);
    this.dividerSamples.set(own.chunk.id, byOther);
  }

  /** One same-direction partner's effect on a ring (DeckMerge.sides). */
  private joinSameWay(
    out: RingSides,
    own: ChunkRings,
    ring: DeckRing,
    p: {
      lo: Crossing;
      hi: Crossing;
      sign: 1 | -1;
      d: number;
      dz: number;
      foot: Foot;
      other: string;
      isMaster: boolean;
      shortfall: number;
    },
  ): void {
    const { lo, hi, sign, d, foot, other, isMaster } = p;
    const sideKey = sign > 0 ? "left" : "right";
    const { line, k, tau } = foot;
    const at = (arr: number[]) => arr[k] + (arr[k + 1] - arr[k]) * tau;
    // Its lanes in this deck's offsets (it runs the same way: its left is ours).
    const itsLeft = d + at(line.laneL);
    const itsRight = d + at(line.laneR);
    const nearEdge = sign > 0 ? Math.min(itsLeft, itsRight) : Math.max(itsLeft, itsRight);
    const side = out[sideKey];
    const isNearer = side.otherLaneEdge === null || Math.abs(nearEdge) < Math.abs(side.otherLaneEdge);
    if (isNearer) {
      side.joined = isMaster ? "child" : "parent";
      side.otherLaneEdge = nearEdge;
    }
    if (isMaster) {
      // Cut at its edge: the road ends on its near edge, at its face there (sliding to this deck's
      // own height as the miss grows past MERGE_FULL_DZ). A side whose slab edge lies on it loses
      // its rail (it would stand in the other deck's carriageway).
      const end = sign > 0 ? lo : hi;
      // A master whose road stops short of its edge (masterShortfall) is met where its road ends,
      // under the 分離壁 or at the seam that cut it: this deck's road runs on towards the master's centre to meet it.
      // Why not leave the pair apart there: the two faces would overlap again and flicker.
      const reach = sign * end.u + p.shortfall;
      const lx = ring.t.z;
      const lz = -ring.t.x;
      const point = end.point.clone().add(new Vector3(sign * lx * p.shortfall, 0, sign * lz * p.shortfall));
      // Where the master's edge lies in this deck's parapet zone the road runs out to it (the wall
      // there goes, below), so the two still meet.
      const isNearerCut = side.seam === null || reach < side.reach;
      if (isNearerCut) {
        const w = seamWeight(p.dz);
        const ownY = ring.c.y + liftAt(ring, sign * reach, own.bank);
        side.reach = reach;
        side.seam = new Vector3(point.x, ownY + (point.y - ownY) * w, point.z);
        side.seamOf = { run: other, edge: end.edge };
        side.seamWeight = w;
      }
      for (const key of ["left", "right"] as const) {
        const edgeU = key === "left" ? own.edge : -own.edge;
        const isOnIt = edgeU >= lo.u && edgeU <= hi.u;
        const isDivided = out[key].divider !== null;
        if (isOnIt && !isDivided) out[key].wall = null;
      }
      // Covered past the centre, the near reach goes below zero; past the far end, nothing of this
      // deck shows (−right.reach ≥ left.reach) and expresswayDeck.ts tucks the ring under the master.
      return;
    }
    // This deck is the master: where the other's slab reaches past this edge, this rail would stand
    // inside the one slab; the road runs out to the slab edge instead.
    const farEnd = sign > 0 ? hi.u : lo.u;
    const isPast = sign * farEnd > own.edge;
    const isDivided = side.divider !== null;
    if (!isPast || isDivided) return;
    side.wall = null;
    side.reach = Math.max(side.reach, own.edge);
  }
}

/** A stretch of a "same" pair left apart at a chunk (expressway_merge_skipped). */
export type MergeSkip = {
  with: string;
  /** level_apart: |Δz| > MERGE_MAX_DZ there. */
  reason: "level_apart";
  s0: number;
  s1: number;
  maxDzM: number;
};

/**
 * Where another run's centre lies at least this far to one side of a bore's centre, its side is
 * known; nearer, as at the 分合流's node where the two centre lines meet, the data's side holds
 * (S7-4 review 0). Why 1 m: the review's line, half a lane.
 */
const SIDE_SURE_M = 1;

/**
 * How finely an opening's tip is followed back to its stretch (DeckMerge.tipBreak), m: a gap
 * shorter than this between two stretches inside the band is taken as none. Why 1 m: the merge's own
 * probe step (SLIDE_PROBE_M); a crossing ramp leaves the band for metres, not centimetres.
 */
const TIP_STEP_M = 1;

/** What a tunnel or cut chunk's openings came to (DeckMerge.boreOpenings). */
export type BoreOpeningRecord = {
  /** Rings opened per opening: their s range, and how much of it lies past the data's stretch (`tipM`). */
  opened: BoreStretch[];
  /** Other runs named by this chunk's openings with no loaded chunk: walls kept (N1). */
  noPartner: string[];
  /** Rings where the other run lies 1 m or more on the other side from the data's: walls kept. */
  sideMismatch: BoreStretch[];
  /** Rings past a stretch, the other carriageway inside the band, walled for this reason (TipBreak). */
  tipBreaks: Record<TipBreak, number>;
  /** Rings past a stretch where the two carriageways still overlap (rule A), how far past it at most, and those more than MERGE_MAX_DZ apart. */
  overlap: { rings: number; maxFromStretchM: number; apart: number };
  /** Rings with a 分離壁 (addenda 2 and 5). */
  dividerRings: number;
  /** Rings the two roads are more than MERGE_MAX_DZ apart with their carriageways overlapping: both walled (addendum 5). */
  apartOverlap: number;
};

/**
 * Why a tip ring was walled though the other carriageway lies inside the band: it left the band on
 * the way from the stretch, the other run ends on the way, the other's line has no crossing there
 * otherwise, or this run's line is not loaded (the last two: not known, counted to be 0).
 */
export type TipBreak = "band" | "otherEnd" | "otherLine" | "ownLine";
/**
 * Rings of one opening (other run and side) in a chunk: the s range they span and their count, and
 * the run's stretch of that opening in the data (`data`); past it is the tip (`tipM`, the part of the
 * range outside it).
 */
export type BoreStretch = {
  with: string;
  side: "left" | "right";
  s0: number;
  s1: number;
  rings: number;
  data: { s0: number; s1: number };
  tipM: number;
};

/** Adds ring s of opening `o` to its stretch in `list`. */
function addStretch(list: BoreStretch[], o: XwOpening, s: number): void {
  let known = list.find((x) => x.with === o.with && x.side === o.side && x.data.s0 === o.s0);
  if (!known) {
    known = { with: o.with, side: o.side, s0: s, s1: s, rings: 0, data: { s0: o.s0, s1: o.s1 }, tipM: 0 };
    list.push(known);
  }
  known.s0 = Math.min(known.s0, s);
  known.s1 = Math.max(known.s1, s);
  known.rings++;
  known.tipM = Math.max(0, known.data.s0 - known.s0) + Math.max(0, known.s1 - known.data.s1);
}

/** Whether a chunk is a cut or a tunnel (its walls are its own: no 分離壁 against it, S7-4). */
const isBoreChunk = (c: Pick<XwChunk, "structure">) => c.structure === "tunnel" || c.structure === "cut";

/** A 分離壁 at one ring: its kind, width and drop, the drop between the faces and the lanes' gap (DeckSide.divider). */
type DividerSample = {
  /** wall: a 分離壁 as high as a 壁高欄, width wide; step: lower (the drop under MERGE_MAX_DZ + PARAPET_HEIGHT). */
  kind: "wall" | "step";
  width: number;
  drop: number;
  /** The higher face over the lower at the wall's outer face (or the cut), and the lanes' gap g. */
  dz: number;
  gap: number;
};
type DividerSampleAt = DividerSample & { s: number };

/** The 分離壁 a chunk builds against one partner (expressway_divider_built, the ledger's thin-divider). */
export type Divider = {
  with: string;
  s0: number;
  s1: number;
  minWidthM: number;
  maxDropM: number;
  /** Each stretch of rings where the full wall is thinner than PARAPET (thin-divider), and its largest drop. */
  thin: Array<{ s0: number; s1: number; minWidthM: number; maxDzM: number }>;
};

/** A stretch where the wall between the lanes' edges is lower than a 壁高欄 (nose-step): the drop under 1.25 m. */
export type NoseStep = { with: string; s0: number; s1: number; maxDzM: number; minGapM: number };

/**
 * Where a 分離壁 starts or ends along a deck (a1-answer3, the ledger's divider-jog): its face towards
 * this deck's lanes (the wall's inner face on the higher deck, the face over its road on the lower)
 * against the side's face on the ring next to it with no 分離壁 (its own rail's inner face, or its
 * road's end where it has none), `jogM` across. Read from the deck's rings and sides as built.
 */
export type DividerJog = {
  with: string;
  end: "start" | "end";
  s: number;
  jogM: number;
  /** This deck stands the wall (the higher), and the drop there; else the lower deck and 0. */
  isUpper: boolean;
  dzM: number;
  /** The side (+1 left) and the two faces (metres from the centre towards it): the plain ring's, the 分離壁's. */
  side: 1 | -1;
  fromU: number;
  toU: number;
};

/**
 * The divider jogs of a deck's rings: where a side starts or stops standing by a 分離壁, how far the
 * face beside its lanes moves across: from the side's own rail to the 分離壁's inner face (the higher
 * deck), or from its rail or its road's end to the 分離壁's face over the road (the lower). Where the
 * plain side is one slab with the other (a seam), or the higher deck has no rail there, the wall only
 * starts or ends: its end face, no jog. The rings at one place around the flip are read together: the wall-less ring between the two
 * (the end face closed at the wall) is not the 分離壁's.
 */
export function dividerJogs(rings: readonly DeckRing[], sides: readonly RingSides[]): DividerJog[] {
  const out: DividerJog[] = [];
  const isAt = (i: number, j: number) =>
    j >= 0 && j < rings.length && Math.abs(rings[i].frame.s - rings[j].frame.s) < 1e-6;
  for (let i = 0; i + 1 < rings.length; i++)
    for (const key of ["left", "right"] as const) {
      const a = sides[i][key];
      const b = sides[i + 1][key];
      const flips = (a.clearTo === null) !== (b.clearTo === null);
      if (!flips) continue;
      const isStart = a.clearTo === null;
      const plain = isStart ? a : b;
      // The 分離壁's own ring: past a wall-less ring at the same place, if there is one.
      let k = isStart ? i + 1 : i;
      const next = isStart ? k + 1 : k - 1;
      const isBare = sides[k][key].wall === null && sides[k][key].divider === null;
      const isWallNext = isAt(k, next) && sides[next][key].wall !== null && sides[next][key].divider !== null;
      if (isBare && isWallNext) k = next;
      const divided = sides[k][key];
      const isUpper = divided.divider !== null;
      // The plain side's face: its own rail; on the lower deck with no rail, its road's end (what
      // moves under the higher deck's overhang). One slab with the other (a seam): the 分離壁 only
      // starts or ends there, its end face, no jog.
      const isOneSlab = plain.seam !== null || plain.joined !== null;
      const plainFace = plain.wall ? plain.wall.inner : isUpper || isOneSlab ? null : plain.reach;
      const hasFaces = plainFace !== null && (isUpper ? divided.wall !== null : divided.wall === null);
      if (!hasFaces) continue;
      const face = isUpper ? divided.wall!.inner : divided.clearTo!;
      out.push({
        with: divided.parted ?? "",
        end: isStart ? "start" : "end",
        s: rings[k].frame.s,
        jogM: Math.abs(face - plainFace!),
        isUpper,
        dzM: isUpper ? divided.divider!.drop - MERGE_SKIRT : 0,
        side: key === "left" ? 1 : -1,
        fromU: plainFace!,
        toU: face,
      });
    }
  return out;
}

/** A chunk's compiled surface height (T.P. m) at run distance s, s held within the chunk. */
function compiledZ(chunk: XwChunk, s: number): number {
  const st = chunk.st;
  const held = Math.min(Math.max(s, st[ST.s]), st[st.length - STATION_STRIDE + ST.s]);
  return surfaceAt(st, held).z;
}

/**
 * The chunk rings of a line's segment k (its two rings' owners) whose stations hold s. Why not by
 * τ < 0.5 (P3.5): at a chunk seam that picked the chunk whose stations end short of s, and its
 * compiled height (compiledZ holds s at the chunk's end) was up to 0.29 m off (0.48 m in ship;
 * review of PR 5, W1).
 */
function ownerHolding(line: Line, k: number, s: number): ChunkRings {
  const a = line.owner[k];
  const b = line.owner[k + 1];
  return chunkHolding(a.chunk, b.chunk, s) === a.chunk ? a : b;
}

/** Of the chunks of a segment's two rings (one, or two at a chunk seam), the one whose stations hold s. */
function chunkHolding(a: XwChunk, b: XwChunk, s: number): XwChunk {
  const isSame = a === b;
  if (isSame) return a;
  const end = a.st[a.st.length - STATION_STRIDE + ST.s];
  return s <= end ? a : b;
}

/**
 * How far the seam stands at the master's face (1) or at the cut deck's own height (0): a smoothstep
 * of the miss between MERGE_FULL_DZ and MERGE_MAX_DZ, flat at both ends. Why not linear (P3.5): at the
 * let-go point the seam then leaves the cut deck's own height at full slope, (MERGE_MAX_DZ / 0.1 m) ×
 * the change of the miss; with rings 0.1 m apart there (expresswayDeck.ts LET_GO_RINGS_M, then every 0.1 m) 6 let-go
 * points of ship still climbed 1.1–2.8 mm over 4 cm along travel (LET_GO_MAX_STEP_M 1 mm), 1 with it.
 * The seam probes' `expected` ((1 − w)·|Δz| of the data, scripts/expresswaySeams.ts) is not the mesh's
 * step: between rings the seam is linear in s, and the decks lie on chords up to 1 cm off the data.
 */
export function seamWeight(dz: number): number {
  const miss = Math.abs(dz);
  const x = Math.min(1, Math.max(0, (MERGE_MAX_DZ - miss) / (MERGE_MAX_DZ - MERGE_FULL_DZ)));
  return x * x * (3 - 2 * x);
}

/** A ring on the straight piece between two rings (the slab's face there, unchanged). */
export function ringBetween(a: DeckRing, b: DeckRing, tau: number, alongChord: boolean): DeckRing {
  const lerp = (x: number, y: number) => x + (y - x) * tau;
  const c = a.c.clone().lerp(b.c, tau);
  // Through a master's edge vertex the ring runs square to the chord: the vertex, the chord's
  // perpendicular foot, lies on its cross-section line exactly.
  const t = alongChord
    ? new Vector3(b.c.x - a.c.x, 0, b.c.z - a.c.z).normalize()
    : a.t.clone().lerp(b.t, tau).normalize();
  const f = a.frame;
  const g = b.frame;
  return {
    c,
    t,
    groundY: lerp(a.groundY, b.groundY),
    frame: {
      s: lerp(f.s, g.s),
      lon: lerp(f.lon, g.lon),
      lat: lerp(f.lat, g.lat),
      z: lerp(f.z, g.z),
      grade: lerp(f.grade, g.grade),
      bank: lerp(f.bank, g.bank),
      ground: lerp(f.ground, g.ground),
    },
    isStation: false,
  };
}

/** Whether `other` is the master over `run` (run is the one cut): the parent, or the higher rank. */
function outranksAsMaster(index: DeckIndex, run: string, other: string): boolean {
  const role = roleOf(index.runs, run, other);
  if (role === "child") return true;
  if (role === "parent") return false;
  return outranks(index.runs, other, run);
}
