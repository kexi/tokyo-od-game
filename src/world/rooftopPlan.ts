import { PENTHOUSE_SHARE } from "../law/rooftopStandards";
import type { BuildingFacts } from "./districtRules";
import {
  BILLBOARD_ON,
  ROOFTOP_GAP,
  ROOFTOP_INSET,
  ROOM_SCALE,
  ROW_ROOM,
  TANK_ON_ROOM,
} from "./rooftopAssumptions";
import { rooftopRule, type RooftopRule } from "./rooftopRules";
import { ROOFTOP_PARTS, type RooftopPart } from "./rooftopSpec";

/**
 * Where the things on a roof stand (rooftopRules.ts says what), from the roof's own triangles in the
 * LOD1 mesh. Pure: no three.js, local metres (x, z on the plan, y up).
 *
 * How a part is kept on the roof: its rectangle's middle lies inside the roof (even-odd over the roof's
 * boundary) and no boundary edge comes into the rectangle widened by the margin. Why not its four
 * corners alone: over an L-shaped roof or a light well all four corners can be inside with the notch in
 * the middle.
 */

// ---------- the roof's shape ----------

export type RoofMesh = {
  count: number;
  /** Vertex i in the local frame. */
  at: (vertex: number, into: Float64Array) => void;
  idAt: (vertex: number) => number;
  /** The triangles' vertices (null: each three in turn). */
  index: ArrayLike<number> | null;
};

export type RoofShape = {
  id: number;
  /** Height of the whole measured tower when y is the top of its street-facing podium. */
  measuredHeight?: number;
  /** Original height of an open pedestrian canopy, after its shell became a thin slab. */
  canopyHeight?: number;
  /** The roof's height, and the building's foot. */
  y: number;
  base: number;
  area: number;
  /** Four a boundary edge (ax, az, bx, bz), the roof on its left: (b − a) turned by +90° (−dz, dx) points in. */
  edges: number[];
};

/** Within this of the building's top a vertex is on its roof (m). */
const ROOF_BAND = 0.3;
const CHUNK = 1024;
/** Buildings whose outline is gathered between two yields. */
const SHAPE_CHUNK = 32;
/** A corner to the centimetre as one whole number (exact within ±300 km of the frame's origin). */
const corner = (x: number, z: number) =>
  (Math.round(x * 100) + 2 ** 25) * 2 ** 26 + (Math.round(z * 100) + 2 ** 25);

/**
 * The roof of every building of a mesh that `isWanted`: the level triangles at its top, and the edges
 * only one of them has. Triangles collapsed by a landmark's or a cut's ring have no area and are left
 * out, so a building wholly left out has no roof here.
 */
export function* roofShapeSteps(
  mesh: RoofMesh,
  isWanted: (id: number) => boolean,
): Generator<void, RoofShape[]> {
  // `corners` numbers the roof's corners, so an edge's key is two small numbers and not a string: a
  // dense tile has tens of thousands of edges.
  type Found = RoofShape & { high: number; corners: Map<number, number>; seen: Map<number, number[] | null> };
  const byId = new Map<number, Found>();
  const points = new Float64Array(mesh.count * 3);
  const p = new Float64Array(3);
  for (let i = 0; i < mesh.count; i++) {
    const isChunkStart = i % CHUNK === 0;
    if (isChunkStart) yield;
    const id = mesh.idAt(i);
    if (!isWanted(id)) continue;
    mesh.at(i, p);
    points.set(p, i * 3);
    const found = byId.get(id);
    if (found) {
      found.base = Math.min(found.base, p[1]);
      found.high = Math.max(found.high, p[1]);
    } else
      byId.set(id, {
        id,
        y: 0,
        base: p[1],
        high: p[1],
        area: 0,
        edges: [],
        corners: new Map(),
        seen: new Map(),
      });
  }
  const triangles = Math.floor((mesh.index ? mesh.index.length : mesh.count) / 3);
  for (let t = 0; t < triangles; t++) {
    const isChunkStart = t % CHUNK === 0;
    if (isChunkStart) yield;
    const i = mesh.index ? mesh.index[t * 3] : t * 3;
    const found = byId.get(mesh.idAt(i));
    if (!found) continue;
    const j = mesh.index ? mesh.index[t * 3 + 1] : t * 3 + 1;
    const k = mesh.index ? mesh.index[t * 3 + 2] : t * 3 + 2;
    const floor = found.high - ROOF_BAND;
    const isAtTop = points[i * 3 + 1] > floor && points[j * 3 + 1] > floor && points[k * 3 + 1] > floor;
    if (!isAtTop) continue;
    const [ax, az] = [points[i * 3], points[i * 3 + 2]];
    const [bx, bz] = [points[j * 3], points[j * 3 + 2]];
    const [cx, cz] = [points[k * 3], points[k * 3 + 2]];
    const twice = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    const isFlat = Math.abs(twice) > 1e-3;
    if (!isFlat) continue;
    found.area += Math.abs(twice) / 2;
    // Round the triangle with its inside on the left.
    const ring = twice > 0 ? [ax, az, bx, bz, cx, cz] : [ax, az, cx, cz, bx, bz];
    for (let e = 0; e < 3; e++) {
      const [px, pz] = [ring[e * 2], ring[e * 2 + 1]];
      const [qx, qz] = [ring[((e + 1) % 3) * 2], ring[((e + 1) % 3) * 2 + 1]];
      const from = numberOf(found.corners, corner(px, pz));
      const to = numberOf(found.corners, corner(qx, qz));
      if (from === to) continue;
      const key = Math.min(from, to) * 2 ** 20 + Math.max(from, to);
      found.seen.set(key, found.seen.has(key) ? null : [px, pz, qx, qz]);
    }
  }
  yield;
  const shapes: RoofShape[] = [];
  let n = 0;
  for (const { id, base, high, area, seen } of byId.values()) {
    const isChunkStart = ++n % SHAPE_CHUNK === 0;
    if (isChunkStart) yield;
    const edges = [...seen.values()].flatMap((edge) => edge ?? []);
    const hasRoof = area > 1 && edges.length >= 3 * 4;
    if (hasRoof) shapes.push({ id, y: high, base, area, edges });
  }
  return shapes;
}

function numberOf(numbers: Map<number, number>, key: number): number {
  let n = numbers.get(key);
  if (n === undefined) numbers.set(key, (n = numbers.size));
  return n;
}

/** Whether (x, z) lies in the roof. */
export function isOverRoof(edges: readonly number[], x: number, z: number): boolean {
  let isIn = false;
  for (let e = 0; e < edges.length; e += 4) {
    const [ax, az, bx, bz] = [edges[e], edges[e + 1], edges[e + 2], edges[e + 3]];
    const isCrossing = az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax;
    if (isCrossing) isIn = !isIn;
  }
  return isIn;
}

/** A rectangle on the plan: its middle, the unit vector of its long side, its half sizes. */
export type Rect = { x: number; z: number; ux: number; uz: number; hx: number; hz: number };

/** Whether `rect`, widened by `margin`, lies in the roof. */
export function isRectOnRoof(edges: readonly number[], rect: Rect, margin: number): boolean {
  return !boundaryHitsRect(edges, rect, margin) && isOverRoof(edges, rect.x, rect.z);
}

/** Touching an edge is allowed. Crossing it would put a balcony through a neighbouring wall. */
export function boundaryHitsRect(edges: readonly number[], rect: Rect, margin = 0): boolean {
  const { x, z, ux, uz } = rect;
  const hx = rect.hx + margin;
  const hz = rect.hz + margin;
  for (let e = 0; e < edges.length; e += 4) {
    const ax = edges[e] - x;
    const az = edges[e + 1] - z;
    const bx = edges[e + 2] - x;
    const bz = edges[e + 3] - z;
    // The edge in the rectangle's own axes, cut to its two bands (Liang–Barsky).
    const p = ax * ux + az * uz;
    const q = -ax * uz + az * ux;
    const dp = bx * ux + bz * uz - p;
    const dq = -bx * uz + bz * ux - q;
    let from = 0;
    let to = 1;
    for (const [s, d, h] of [
      [p, dp, hx],
      [q, dq, hz],
    ]) {
      const isParallel = Math.abs(d) < 1e-9;
      if (isParallel) {
        if (Math.abs(s) >= h) to = -1;
        continue;
      }
      const a = (-h - s) / d;
      const b = (h - s) / d;
      from = Math.max(from, Math.min(a, b));
      to = Math.min(to, Math.max(a, b));
    }
    const isInside = from < to;
    if (isInside) return true;
  }
  return false;
}

/** Whether two rectangles stand at least `gap` apart along one of their axes. */
export function areApart(a: Rect, b: Rect, gap: number): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const cos = Math.abs(a.ux * b.ux + a.uz * b.uz);
  const sin = Math.abs(a.ux * b.uz - a.uz * b.ux);
  return (
    Math.abs(dx * a.ux + dz * a.uz) >= a.hx + b.hx * cos + b.hz * sin + gap - 1e-9 ||
    Math.abs(-dx * a.uz + dz * a.ux) >= a.hz + b.hx * sin + b.hz * cos + gap - 1e-9 ||
    Math.abs(dx * b.ux + dz * b.uz) >= b.hx + a.hx * cos + a.hz * sin + gap - 1e-9 ||
    Math.abs(-dx * b.uz + dz * b.ux) >= b.hz + a.hx * sin + a.hz * cos + gap - 1e-9
  );
}

/** One side of the roof: its ends, length, unit direction, and how the boundary turns at each end (rad, + = out at a convex corner). */
export type RoofSide = {
  ax: number;
  az: number;
  length: number;
  dx: number;
  dz: number;
  turnA: number;
  turnB: number;
};

/** Sides that turn less than this many degrees are one wall. */
const STRAIGHT_DEG = 5;
const STRAIGHT = (STRAIGHT_DEG * Math.PI) / 180;

/**
 * The roof's sides, going round each ring with the pieces of one straight wall joined; null when the
 * boundary does not close (a coarse copy): nothing is put along such an edge.
 */
export function roofSides(edges: readonly number[]): RoofSide[] | null {
  const next = new Map<number, number[]>();
  for (let e = 0; e < edges.length; e += 4) {
    const key = corner(edges[e], edges[e + 1]);
    const list = next.get(key);
    if (list) list.push(e);
    else next.set(key, [e]);
  }
  const sides: RoofSide[] = [];
  const used = new Set<number>();
  for (let start = 0; start < edges.length; start += 4) {
    if (used.has(start)) continue;
    const ring: Array<[number, number]> = [];
    let e: number | undefined = start;
    while (e !== undefined && !used.has(e)) {
      used.add(e);
      ring.push([edges[e], edges[e + 1]]);
      e = next.get(corner(edges[e + 2], edges[e + 3]))?.find((k) => !used.has(k) || k === start);
    }
    const isClosed = e === start && ring.length >= 3;
    if (!isClosed) return null;
    sides.push(...ringSides(ring));
  }
  return sides;
}

/** How far the way a → b → c turns at b (−π…π, + = towards the inside: a convex corner). */
function turnAt(a: [number, number], b: [number, number], c: [number, number]): number {
  const turn = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
  return Math.atan2(Math.sin(turn), Math.cos(turn));
}

/** A wall's pieces are one line when none of their joints lies farther than this from it (m). */
const BOW = 0.05;

/**
 * The first point of `wall` and those after it, but its last, where it leaves the straight line: a front
 * that bends a few degrees at a time has no corner, and its chord cut a metre off the roof or hung over it.
 */
function bends(wall: ReadonlyArray<[number, number]>): Array<[number, number]> {
  const [a, b] = [wall[0], wall[wall.length - 1]];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let at = 0;
  let far = BOW;
  for (let i = 1; i < wall.length - 1; i++) {
    const off = Math.abs((wall[i][0] - a[0]) * (b[1] - a[1]) - (wall[i][1] - a[1]) * (b[0] - a[0])) / length;
    if (off <= far) continue;
    at = i;
    far = off;
  }
  const isStraight = at === 0;
  return isStraight ? [a] : [...bends(wall.slice(0, at + 1)), ...bends(wall.slice(at))];
}

function ringSides(ring: ReadonlyArray<[number, number]>): RoofSide[] {
  const n = ring.length;
  const corners = ring.flatMap((b, i) =>
    Math.abs(turnAt(ring[(i + n - 1) % n], b, ring[(i + 1) % n])) >= STRAIGHT ? [i] : [],
  );
  // A round tower has no corner at all: every point of it counts.
  const ends = corners.length >= 3 ? corners : ring.map((_, i) => i);
  const kept = ends.flatMap((from, k) => {
    const to = ends[(k + 1) % ends.length];
    const count = (to - from + n) % n;
    const wall = Array.from({ length: count + 1 }, (_, i) => ring[(from + i) % n]);
    return bends(wall);
  });
  const m = kept.length;
  return kept.map((a, i) => {
    const b = kept[(i + 1) % m];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return {
      ax: a[0],
      az: a[1],
      length,
      dx: (b[0] - a[0]) / length,
      dz: (b[1] - a[1]) / length,
      turnA: turnAt(kept[(i + m - 1) % m], a, b),
      turnB: turnAt(a, b, kept[(i + 2) % m]),
    };
  });
}

// ---------- the things on it ----------

/** A part standing on a roof: its middle's foot, the unit vector of its long side (+X), its scales. */
export type RoofItem = {
  part: RooftopPart;
  x: number;
  y: number;
  z: number;
  ux: number;
  uz: number;
  sx: number;
  sy: number;
  sz: number;
};

/** A building's k-th own number in [0, 1), the same on every load. */
export function roofRandom(seed: number, k: number): number {
  let h = Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul((k + 0x7f1) | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** The plan rectangle an item covers. */
export function rectOf(item: RoofItem): Rect {
  const [w, , d] = ROOFTOP_PARTS[item.part].size;
  return { x: item.x, z: item.z, ux: item.ux, uz: item.uz, hx: (w * item.sx) / 2, hz: (d * item.sz) / 2 };
}

type Placed = { rect: Rect; gap: number; part: RooftopPart };

/** Grid points tried across the roof each way, at most, and how close they are at least (m). */
const TRIES = 14;
const TRY_STEP = 0.6;
const triesAcross = (half: number) => Math.min(TRIES, Math.max(1, Math.floor((half * 2) / TRY_STEP)));
/** Places of a row of machines tried, at most (a vast, ragged roof). */
const ROW_TRIES = 900;
const { gap: ROW_GAP, aisle: AISLE } = ROW_ROOM.value;
/**
 * The placing's own small sizes (m) and spreads, named so that native/RooftopRules.cmake reads them
 * rather than a copy: a 塔屋's scale is roomLeast + roomRange × its draw of the most the eighth allows; a
 * tank on a machine room stands tankAlong of its length off its middle (over the tall part); a row keeps
 * rowMargin farther in than the edge's gap, and its machines their gap less rowSlack apart; a 屋上広告
 * stands billboardInside within the 手すり's line, its back billboardBack more; the shortest パラペット and
 * 手すり, and the margin a 手すり's line keeps on the roof.
 */
const PLACING = {
  roomLeast: 0.88,
  roomRange: 0.12,
  tankAlong: 0.2,
  rowMargin: 0.02,
  rowSlack: 0.01,
  billboardInside: 0.1,
  billboardBack: 0.05,
  parapetLeast: 0.3,
  railLeast: 0.6,
  railMargin: 0.05,
} as const;

const ruleOf = (shape: RoofShape, facts: BuildingFacts, seed: number) =>
  rooftopRule(facts, shape.area, (k) => roofRandom(seed, k));

/**
 * The 塔屋, the machines and the 屋上広告 on one roof, from its shape and the building's record. `seed`:
 * the gml:id's hash, so the same building has the same things on every load.
 */
export function planThings(shape: RoofShape, facts: BuildingFacts, seed: number): RoofItem[] {
  const rule = ruleOf(shape, facts, seed);
  const isBare = !rule.parapet;
  if (isBare) return [];
  return new RoofPlanner(shape, rule, (k) => roofRandom(seed, k)).things();
}

/**
 * The 手すり and パラペット round the roof. Apart from planThings: they are most of the pieces and are drawn
 * only close by (rooftops.ts).
 */
export function planEdging(shape: RoofShape, facts: BuildingFacts, seed: number): RoofItem[] {
  const rule = ruleOf(shape, facts, seed);
  const isBare = !rule.parapet;
  if (isBare) return [];
  return new RoofPlanner(shape, rule, (k) => roofRandom(seed, k)).edging();
}

/**
 * A direction no wall is likely to run at right angles to (a little north of east): a side's two ways
 * round are told apart by it, and not by which the mesh happens to list first.
 */
const REFERENCE_ANGLE = 0.31;
const REFERENCE = { x: Math.cos(REFERENCE_ANGLE), z: Math.sin(REFERENCE_ANGLE) };
const towardsReference = (s: Pick<RoofSide, "dx" | "dz">) => s.dx * REFERENCE.x + s.dz * REFERENCE.z;
/** Sides whose lengths differ by less are equally long (m): a rectangle always has two. */
const SAME_LENGTH = 0.05;

/** The direction of the longest side, the same whatever order and way round the mesh gives the sides in. */
function mainDirection(sides: readonly RoofSide[]): { ux: number; uz: number } {
  const longest = sides.reduce((m, s) => Math.max(m, s.length), 0);
  const ways = sides
    .filter((s) => s.length >= longest - SAME_LENGTH)
    .map((s) => (towardsReference(s) < 0 ? { dx: -s.dx, dz: -s.dz } : s));
  if (ways.length === 0) return { ux: 1, uz: 0 };
  const best = ways.reduce((m, s) => (towardsReference(s) > towardsReference(m) + 1e-4 ? s : m));
  return { ux: best.dx, uz: best.dz };
}

class RoofPlanner {
  private readonly items: RoofItem[] = [];
  private readonly placed: Placed[] = [];
  private readonly sides: RoofSide[] | null;
  /** The roof's main direction (along its longest side) and its box in those axes about (cx, cz). */
  private readonly ux: number;
  private readonly uz: number;
  private readonly cx: number;
  private readonly cz: number;
  private readonly hu: number;
  private readonly hv: number;

  constructor(
    private readonly shape: RoofShape,
    private readonly rule: RooftopRule,
    private readonly random: (k: number) => number,
  ) {
    this.sides = roofSides(shape.edges);
    const { edges } = shape;
    const { ux, uz } = mainDirection(this.sides ?? []);
    this.ux = ux;
    this.uz = uz;
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let e = 0; e < edges.length; e += 4) {
      const u = edges[e] * ux + edges[e + 1] * uz;
      const v = -edges[e] * uz + edges[e + 1] * ux;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const [mu, mv] = [(u0 + u1) / 2, (v0 + v1) / 2];
    this.cx = mu * ux - mv * uz;
    this.cz = mu * uz + mv * ux;
    this.hu = (u1 - u0) / 2;
    this.hv = (v1 - v0) / 2;
  }

  edging(): RoofItem[] {
    this.addParapet();
    if (this.rule.rail) this.addRail();
    return this.items;
  }

  things(): RoofItem[] {
    const { rule, random } = this;
    const gap = ROOFTOP_GAP.value;
    // Corners of the roof's box the groups start from: the 塔屋 at one, the machines at another.
    const su = random(10) < 0.5 ? -1 : 1;
    const sv = random(11) < 0.5 ? -1 : 1;
    if (rule.billboard) this.addBillboard();
    const rooms = this.addRooms(su, sv);
    if (rule.tank) this.addTank(rooms[0] ?? null, su, sv);
    if (rule.cubicle) this.seat("cubicle", -su, sv, gap.cubicle);
    this.addRow("cooling", rule.cooling, -su, -sv, gap.cooling);
    this.addRow("acLarge", rule.acLarge, su, -sv, gap.ac);
    this.addRow("acSmall", rule.acSmall, -su, -sv, gap.ac);
    return this.items;
  }

  private point(u: number, v: number): { x: number; z: number } {
    return { x: this.cx + u * this.ux - v * this.uz, z: this.cz + u * this.uz + v * this.ux };
  }

  private isFree(
    rect: Rect,
    part: RooftopPart,
    gap: number,
    margin: number = ROOFTOP_GAP.value.edge,
  ): boolean {
    const isClear = this.placed.every((p) => {
      const isRowMate = p.part === part;
      return areApart(p.rect, rect, isRowMate ? ROW_GAP - PLACING.rowSlack : Math.max(p.gap, gap));
    });
    return isClear && isRectOnRoof(this.shape.edges, rect, margin);
  }

  private put(part: RooftopPart, rect: Rect, gap: number, scale: [number, number, number]): RoofItem {
    const item: RoofItem = {
      part,
      x: rect.x,
      y: this.shape.y,
      z: rect.z,
      ux: rect.ux,
      uz: rect.uz,
      sx: scale[0],
      sy: scale[1],
      sz: scale[2],
    };
    this.placed.push({ rect, gap, part });
    this.items.push(item);
    return item;
  }

  /** One part as near the (su, sv) corner of the roof as it fits, its front to the roof's middle. */
  private seat(
    part: RooftopPart,
    su: number,
    sv: number,
    gap: number,
    scale: [number, number, number] = [1, 1, 1],
    near: { x: number; z: number } = this.point(su * this.hu, sv * this.hv),
  ): RoofItem | null {
    const [w, , d] = ROOFTOP_PARTS[part].size;
    const hx = (w * scale[0]) / 2;
    const hz = (d * scale[2]) / 2;
    const nu = triesAcross(this.hu);
    const nv = triesAcross(this.hv);
    let best: Rect | null = null;
    let bestAt = Infinity;
    for (let i = 0; i <= nu; i++)
      for (let j = 0; j <= nv; j++) {
        const { x, z } = this.point(this.hu * ((2 * i) / nu - 1), this.hv * ((2 * j) / nv - 1));
        const at = Math.hypot(x - near.x, z - near.z);
        // Two places as near as each other: the first in the roof's own axes, not the one a rounding picks.
        if (at > bestAt - 1e-6) continue;
        for (const isTurned of [false, true]) {
          const ux = isTurned ? -this.uz : this.ux;
          const uz = isTurned ? this.ux : this.uz;
          // The front (+Z is (−uz, ux)) looks at the middle of the roof, where there is room to stand.
          const isFacing = (this.cx - x) * -uz + (this.cz - z) * ux >= 0;
          const rect = { x, z, ux: isFacing ? ux : -ux, uz: isFacing ? uz : -uz, hx, hz };
          if (!this.isFree(rect, part, gap)) continue;
          best = rect;
          bestAt = at;
          break;
        }
      }
    return best && this.put(part, best, gap, scale);
  }

  /** The 塔屋: no more of the roof than the eighth that keeps it from being a storey (施行令 第2条). */
  private addRooms(su: number, sv: number): RoofItem[] {
    const { rule, random, shape } = this;
    const gap = ROOFTOP_GAP.value.room;
    const found: RoofItem[] = [];
    const kinds = rule.room === "machine" ? (["machine", "stair"] as const) : (["stair"] as const);
    if (rule.room === "none") return found;
    for (const kind of kinds) {
      const [w, , d] = ROOFTOP_PARTS[kind].size;
      const most = Math.sqrt((shape.area * PENTHOUSE_SHARE.value) / rule.rooms / (w * d));
      const scale =
        Math.min(ROOM_SCALE.value.most, most) * (PLACING.roomLeast + PLACING.roomRange * random(12));
      const isTooSmall = scale < ROOM_SCALE.value.least;
      if (isTooSmall) continue;
      const height = Math.min(ROOM_SCALE.value.high, Math.max(ROOM_SCALE.value.low, scale));
      for (let k = 0; k < rule.rooms; k++) {
        const side = k === 0 ? 1 : -1;
        const room = this.seat(kind, su * side, sv * side, gap, [scale, height, scale]);
        if (room) found.push(room);
      }
      if (found.length > 0) return found;
    }
    return found;
  }

  /** 高置水槽: on top of the 塔屋 (for the head) or beside it. */
  private addTank(room: RoofItem | null, su: number, sv: number): void {
    const isOnTop = room !== null && this.random(13) < TANK_ON_ROOM.value;
    if (!isOnTop) {
      const near = room ? { x: room.x, z: room.z } : undefined;
      this.seat("tank", su, -sv, ROOFTOP_GAP.value.tank, undefined, near);
      return;
    }
    const isMachine = room.part === "machine";
    const [w, h] = ROOFTOP_PARTS[room.part].size;
    // Over the tall part of a machine room (its left three fifths), across a stair's head.
    const along = isMachine ? -w * PLACING.tankAlong * room.sx : 0;
    this.items.push({
      part: "tank",
      x: room.x + room.ux * along,
      y: room.y + h * room.sy,
      z: room.z + room.uz * along,
      ux: -room.uz,
      uz: room.ux,
      sx: 1,
      sy: 1,
      sz: 1,
    });
  }

  /** `count` machines in rows along the roof's main direction, from its (su, sv) corner. */
  private addRow(
    part: "cooling" | "acLarge" | "acSmall",
    count: number,
    su: number,
    sv: number,
    gap: number,
  ) {
    if (count === 0) return;
    const [w, , d] = ROOFTOP_PARTS[part].size;
    const margin = ROOFTOP_GAP.value.edge + PLACING.rowMargin;
    const pitchU = w + ROW_GAP;
    const pitchV = d + AISLE;
    const cols = Math.floor((this.hu * 2 - margin * 2 + ROW_GAP) / pitchU);
    const rows = Math.floor((this.hv * 2 - margin * 2 + AISLE) / pitchV);
    let left = count;
    let tries = 0;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const isDone = left === 0 || tries++ > ROW_TRIES;
        if (isDone) return;
        const { x, z } = this.point(
          su * (this.hu - margin - w / 2 - c * pitchU),
          sv * (this.hv - margin - d / 2 - r * pitchV),
        );
        const rect = { x, z, ux: -sv * this.ux, uz: -sv * this.uz, hx: w / 2, hz: d / 2 };
        if (!this.isFree(rect, part, gap)) continue;
        this.put(part, rect, gap, [1, 1, 1]);
        left--;
      }
  }

  /** The bare frame of a 屋上広告 along one of the long sides, its front out over the edge (never past it). */
  private addBillboard(): void {
    const [w, , d] = ROOFTOP_PARTS.billboard.size;
    const long = (this.sides ?? [])
      .filter((s) => s.length >= BILLBOARD_ON.value.edge)
      .toSorted((a, b) => {
        const isLonger = Math.abs(a.length - b.length) > SAME_LENGTH;
        return isLonger ? b.length - a.length : towardsReference(b) - towardsReference(a);
      })
      .slice(0, 3);
    if (long.length === 0) return;
    const first = Math.floor(this.random(14) * long.length);
    // Behind the 手すり, which may run along any side.
    const inside = ROOFTOP_INSET.value.rail + PLACING.billboardInside;
    const inset = d / 2 + inside + PLACING.billboardBack;
    for (let k = 0; k < long.length; k++) {
      const s = long[(first + k) % long.length];
      const [nx, nz] = [-s.dz, s.dx];
      const x = s.ax + (s.dx * s.length) / 2 + nx * inset;
      const z = s.az + (s.dz * s.length) / 2 + nz * inset;
      // +Z is (−uz, ux) and must look out: (−nx, −nz).
      const rect = { x, z, ux: -nz, uz: nx, hx: w / 2, hz: d / 2 };
      if (!this.isFree(rect, "billboard", ROOFTOP_GAP.value.billboard, inside)) continue;
      this.put("billboard", rect, ROOFTOP_GAP.value.billboard, [1, 1, 1]);
      return;
    }
  }

  private addAlong(part: "rail" | "parapet", s: RoofSide, inset: number, from: number, to: number): void {
    const module = ROOFTOP_PARTS[part].size[0];
    // A parapet is one box however long; the 手すり keeps its posts about a module apart.
    const pieces = part === "parapet" ? 1 : Math.max(1, Math.round((to - from) / module));
    const length = (to - from) / pieces;
    const [nx, nz] = [-s.dz, s.dx];
    for (let k = 0; k < pieces; k++) {
      const t = from + length * (k + 0.5);
      this.items.push({
        part,
        x: s.ax + s.dx * t + nx * inset,
        y: this.shape.y,
        z: s.az + s.dz * t + nz * inset,
        ux: s.dx,
        uz: s.dz,
        sx: length / module,
        sy: 1,
        sz: 1,
      });
    }
  }

  private addParapet(): void {
    const out = ROOFTOP_INSET.value.parapet;
    const thick = ROOFTOP_PARTS.parapet.size[2];
    /**
     * How far from a corner the box starts. Turning in (concave), past it by the thickness, to meet the
     * next side's. At a convex corner, where the box's corner nearest the next wall is `out` from it: at a
     * sharp one that is the inner corner, which would stand out through the next wall.
     */
    const startAt = (turn: number) => {
      const isConcave = turn <= 0;
      if (isConcave) return -(out + thick);
      const depth = turn > Math.PI / 2 ? out + thick : out;
      return (out - depth * Math.cos(turn)) / Math.max(Math.sin(turn), 0.05);
    };
    for (const s of this.sides ?? []) {
      const isOver = (t: number, depth: number) =>
        isOverRoof(this.shape.edges, s.ax + s.dx * t - s.dz * depth, s.az + s.dz * t + s.dx * depth);
      // Past a concave corner of a jog narrower than the box there is no roof to stand on: it stops there.
      const isPastRoof = (t: number) => !isOver(t, out + 0.01) || !isOver(t, out + thick - 0.01);
      let from = startAt(s.turnA);
      let to = s.length - startAt(s.turnB);
      if (from < 0 && isPastRoof(from + 0.01)) from = 0;
      if (to > s.length && isPastRoof(to - 0.01)) to = s.length;
      const isTooShort = to - from < PLACING.parapetLeast;
      if (isTooShort) continue;
      this.addAlong("parapet", s, out + thick / 2, from, to);
    }
  }

  private addRail(): void {
    const inset = ROOFTOP_INSET.value.rail;
    for (const s of this.sides ?? []) {
      // The line set in by `inset` is shorter at a convex corner and longer at a concave one.
      const from = inset * Math.tan(s.turnA / 2);
      const to = s.length - inset * Math.tan(s.turnB / 2);
      const isTooShort = to - from < PLACING.railLeast;
      if (isTooShort) continue;
      const rect = {
        x: s.ax + (s.dx * (from + to)) / 2 - s.dz * inset,
        z: s.az + (s.dz * (from + to)) / 2 + s.dx * inset,
        ux: s.dx,
        uz: s.dz,
        hx: (to - from) / 2,
        hz: ROOFTOP_PARTS.rail.size[2] / 2,
      };
      // A neck of roof narrower than two insets: the line would leave it on the other side.
      if (!isRectOnRoof(this.shape.edges, rect, PLACING.railMargin)) continue;
      this.addAlong("rail", s, inset, from, to);
    }
  }
}
