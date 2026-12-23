import { Vector3 } from "../gpu";
import {
  HIGHEST_EDGE,
  LOWEST_EDGE,
  PROJECTION_FROM_BUILDING,
  PROJECTION_OVER_ROAD,
} from "../law/signboardStandards";
import { DeckOverhead, MAX_MARGIN } from "./deckOverhead";
import { SHOP_KINDS, STOREY_ROUND, ZONES } from "./districtRules";
import { hash } from "./facadeData";
import { hasRoadside } from "./roadClass";
import { DECK_REACH, type RoadGraph, type Segment } from "./roads";
import {
  EMPTY_PANEL_SHARE,
  SIGNBOARD_CLEARANCE,
  SIGNBOARD_SIZE,
  SIGNBOARD_WALL,
} from "./signboardAssumptions";
import type { SignboardShop } from "./signboardShops";

/**
 * Where a building's 袖看板 hang: on a wall that faces a street, near its corner, standing out over the
 * road by no more than the 条例 allows (src/law/signboardStandards.ts), clear of poles, wires, signals
 * and decks; one sign a storey from the second, never lower than 4.5 m over the road. Pure (the road
 * graph is only read): tests/signboards.test.ts. The same building gets the same signs on every load,
 * from its seed (the hash of its gml:id).
 */

/** A wall's bottom edge in the local frame (x, z), ordered so that (b − a) × up points out of the building. */
export type Wall = { ax: number; az: number; bx: number; bz: number };

/** A building that carries signs, in the local frame. */
export type SignBuilding = {
  seed: number;
  columns: number;
  /** ZONES index. */
  zone: number;
  walls: readonly Wall[];
};

/** A column of signs on a wall: where its frame meets the wall, which way it stands out and how far. */
export type SignColumn = {
  /** On the wall, at the column's middle. */
  x: number;
  z: number;
  /** Unit vector out of the wall, over the street. */
  ox: number;
  oz: number;
  /** Width of the signs (m), from `wallGap` off the wall. */
  width: number;
};

/** Why a building got fewer columns than its rule asked for (the last reason met). */
export type SignSkip = "no-street" | "narrow" | "carriageway" | "furniture" | "wires" | "deck";
export const SIGN_SKIPS: readonly SignSkip[] = [
  "no-street",
  "narrow",
  "carriageway",
  "furniture",
  "wires",
  "deck",
];

export type SignStreet = Pick<RoadGraph, "segments" | "carriagewaysAt" | "nearestOn" | "sample" | "surfaceY">;

/** Something that stands on the street: kept `clear` m away. */
export type SignObstacle = { x: number; z: number; clear: number };
/** A run of wires between two poles (its ends' x, z). */
export type WireLine = { ax: number; az: number; bx: number; bz: number };

function put<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** The streets and what stands and hangs over them, indexed for many buildings. */
export class SignSurroundings {
  private static readonly CELL = 16;
  private readonly points = new Map<string, SignObstacle[]>();
  private readonly wires = new Map<string, WireLine[]>();
  readonly decks: DeckOverhead;

  /**
   * @param isPaving whether (x, z) is on paving drawn (KerbLine.isPaving): a 歩道 between a wall and the
   * 幅員's edge counts as the road (streetWalls). None known: the 幅員's edge alone, as before.
   */
  constructor(
    readonly graph: SignStreet,
    obstacles: readonly SignObstacle[] = [],
    wires: readonly WireLine[] = [],
    readonly isPaving: (x: number, z: number) => boolean = () => false,
  ) {
    this.decks = new DeckOverhead(graph);
    const cell = (v: number) => Math.floor(v / SignSurroundings.CELL);
    for (const o of obstacles) put(this.points, `${cell(o.x)},${cell(o.z)}`, o);
    for (const w of wires)
      for (let i = cell(Math.min(w.ax, w.bx)); i <= cell(Math.max(w.ax, w.bx)); i++)
        for (let j = cell(Math.min(w.az, w.bz)); j <= cell(Math.max(w.az, w.bz)); j++)
          put(this.wires, `${i},${j}`, w);
  }

  private *near<T>(map: Map<string, T[]>, x: number, z: number): Generator<T> {
    const i = Math.floor(x / SignSurroundings.CELL);
    const j = Math.floor(z / SignSurroundings.CELL);
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++) yield* map.get(`${i + di},${j + dj}`) ?? [];
  }

  /** Whether a post stands too near the sign reaching from (ax, az) to (bx, bz). */
  isCrowded(ax: number, az: number, bx: number, bz: number): boolean {
    for (const o of this.near(this.points, ax, az))
      if (distanceToSegment(o.x, o.z, ax, az, bx, bz) < o.clear) return true;
    return false;
  }

  /** Whether wires pass over or within SIGNBOARD_CLEARANCE.wire beside the sign. */
  isWired(ax: number, az: number, bx: number, bz: number): boolean {
    for (const w of this.near(this.wires, ax, az)) {
      const apart = segmentsApart(ax, az, bx, bz, w.ax, w.az, w.bx, w.bz);
      if (apart < SIGNBOARD_CLEARANCE.value.wire) return true;
    }
    return false;
  }
}

/** Distance from (px, pz) to the segment a–b. */
export function distanceToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 < 1e-9 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(ax + dx * t - px, az + dz * t - pz);
}

/** Which side of the line p–q the point r lies on (−1, 0, 1). */
const side = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) =>
  Math.sign((qx - px) * (rz - pz) - (qz - pz) * (rx - px));

/** Least distance between the segments a–b and c–d in the plane (0 where they cross). */
export function segmentsApart(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): number {
  const isCrossing =
    side(ax, az, bx, bz, cx, cz) !== side(ax, az, bx, bz, dx, dz) &&
    side(cx, cz, dx, dz, ax, az) !== side(cx, cz, dx, dz, bx, bz);
  if (isCrossing) return 0;
  return Math.min(
    distanceToSegment(ax, az, cx, cz, dx, dz),
    distanceToSegment(bx, bz, cx, cz, dx, dz),
    distanceToSegment(cx, cz, ax, az, bx, bz),
    distanceToSegment(dx, dz, ax, az, bx, bz),
  );
}

/** Streets a building's signs may face: on the ground, with a roadside, not over water or under ground. */
function isSignStreet(seg: Segment): boolean {
  const { line } = seg;
  return hasRoadside(line) && line.bridge !== true && line.tunnel !== true;
}

/** A wall that faces a street: how far it stands back from the road's edge, and how wide the road is. */
type StreetWall = {
  wall: Wall;
  length: number;
  ox: number;
  oz: number;
  setback: number;
  road: number;
  /** Found across a 歩道 drawn, past maxSetback from the 幅員's edge (pavedSetback). */
  paved: boolean;
};

/** The wall faces a street it looks at within this angle (cosine: 37°). */
const FACING = 0.8;

const probe = new Vector3();
const onRoad = new Vector3();

/** Walls turning less than this (degrees) from the one before go on as one front. */
const STRAIGHT_DEG = 5;
const STRAIGHT = Math.cos((STRAIGHT_DEG * Math.PI) / 180);
/** Wall ends meet where they round to the same 1 / JOIN_PER_M m (5 cm). */
const JOIN_PER_M = 20;

/**
 * The walls with the pieces of one straight front joined: LOD1 cuts a front where a neighbour or a survey
 * point meets it, and a sign belongs at the building's corner, not at such a cut.
 */
export function wholeWalls(walls: readonly Wall[]): Wall[] {
  const key = (x: number, z: number) => `${Math.round(x * JOIN_PER_M)},${Math.round(z * JOIN_PER_M)}`;
  const from = new Map(walls.map((w) => [key(w.ax, w.az), w]));
  const isStraightOn = (w: Wall, next: Wall): boolean => {
    const [ux, uz, vx, vz] = [w.bx - w.ax, w.bz - w.az, next.bx - next.ax, next.bz - next.az];
    return (ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1) > STRAIGHT;
  };
  // Walks start at the corners, so that no front is cut where a walk happens to begin; a ring without
  // one (a round tower) starts anywhere.
  const midway = new Set<Wall>();
  for (const w of walls) {
    const next = from.get(key(w.bx, w.bz));
    if (next && isStraightOn(w, next)) midway.add(next);
  }
  const starts = [...walls.filter((w) => !midway.has(w)), ...midway];
  const taken = new Set<Wall>();
  const fronts: Wall[] = [];
  for (const start of starts) {
    let at: Wall | undefined = start;
    let front: Wall | null = null;
    while (at && !taken.has(at)) {
      taken.add(at);
      // Against the whole front so far, so a round tower does not become one wall.
      if (front && isStraightOn(front, at)) {
        front.bx = at.bx;
        front.bz = at.bz;
      } else {
        front = { ...at };
        fronts.push(front);
      }
      at = from.get(key(at.bx, at.bz));
    }
  }
  return fronts;
}

/**
 * The walls that face a street within SIGNBOARD_WALL.maxSetback of its edge, by wallRank, then the
 * widest road first, then the longest wall.
 */
export function streetWalls(
  walls: readonly Wall[],
  graph: SignStreet,
  isPaving: (x: number, z: number) => boolean = () => false,
): StreetWall[] {
  const { minLength, maxSetback, pavedReach } = SIGNBOARD_WALL.value;
  const found: StreetWall[] = [];
  for (const wall of walls) {
    const dx = wall.bx - wall.ax;
    const dz = wall.bz - wall.az;
    const length = Math.hypot(dx, dz);
    if (length < minLength) continue;
    // (b − a) × up in this frame (x east, y up, z south).
    const ox = -dz / length;
    const oz = dx / length;
    probe.set((wall.ax + wall.bx) / 2, 0, (wall.az + wall.bz) / 2);
    // The streets within maxSetback of the 幅員's edge first, as before the 歩道 drawn was read: a wall
    // that faces one keeps it (and its signs). Only a wall that faces none looks across a 歩道 drawn.
    let best: StreetWall | null = null;
    let paved: StreetWall | null = null;
    for (const { seg } of graph.carriagewaysAt(probe, maxSetback + pavedReach)) {
      if (!isSignStreet(seg)) continue;
      const on = graph.nearestOn(seg, probe);
      graph.sample(seg, on.s, onRoad);
      const toRoad = Math.max(on.dist, 1e-6);
      const facing = ((onRoad.x - probe.x) * ox + (onRoad.z - probe.z) * oz) / toRoad;
      if (facing < FACING) continue;
      const road = seg.line.width;
      const setback = on.dist - road / 2;
      // Strictly inside, as carriagewaysAt(probe, maxSetback) found them.
      const isNear = setback < maxSetback;
      if (isNear) {
        const isWider = best === null || road > best.road;
        if (isWider) best = { wall, length, ox, oz, setback, road, paved: false };
        continue;
      }
      // Past the 幅員's edge: a wall at the back of a 歩道 drawn still faces the street.
      const isWiderPaved = paved === null || road > paved.road;
      const isBehindPaving =
        isWiderPaved && pavedSetback(probe, onRoad, toRoad, setback, isPaving) <= maxSetback;
      if (isBehindPaving) paved = { wall, length, ox, oz, setback, road, paved: true };
    }
    const chosen = best ?? paved;
    if (chosen) found.push(chosen);
  }
  return found.toSorted((a, b) => wallRank(a) - wallRank(b) || b.road - a.road || b.length - a.length);
}

/**
 * Which walls get the signs first: the walls found across a 歩道 drawn come after the rest, so that a
 * building's columns go where they went before that was read; but an alley's walls (SIGNBOARD_WALL.alley)
 * come after both, for a building that runs through from a shopping street to the alley behind it has its
 * front on the street. Why not the widest road first, paved or not: at 高円寺 the signs then left the
 * walls they hung on for ones behind the wires.
 */
function wallRank({ road, paved }: StreetWall): number {
  const isAlley = road < SIGNBOARD_WALL.value.alley;
  return (isAlley ? 2 : 0) + (paved ? 1 : 0);
}

/** The step (m) of the walk from a wall across the 歩道 drawn, and the longest unpaved gap it steps over. */
const PAVED_STEP = 0.25;
const PAVED_HOLE = 0.5;
/** The walk starts this far (m) off the wall: the wall's own line is the building's, not the paving's. */
const OFF_WALL = 0.2;

/**
 * How far a wall at `wallAt` stands back from the outer edge of the 歩道 drawn in front of it: walking from
 * the wall towards `roadAt` (its street's centreline, `toRoad` m away), the unpaved strip before the
 * paving begins. Infinity where no paving begins within SIGNBOARD_WALL.maxSetback of the wall, or where
 * the paving stops more than maxSetback short of the 幅員's edge (`byWidth` m from the wall): that paving
 * is a plaza's or another street's, not this street's 歩道.
 * Why walk from the wall and not out from the kerb (kerbsidePlan.ts kerbLineAt): the kerb is the 歩道's
 * inner edge; the 道路境界 a wall stands on is its outer edge, which only the walk from the wall meets.
 */
export function pavedSetback(
  wallAt: { x: number; z: number },
  roadAt: { x: number; z: number },
  toRoad: number,
  byWidth: number,
  isPaving: (x: number, z: number) => boolean,
): number {
  return pavedRun(wallAt, roadAt, toRoad, byWidth, isPaving).setback;
}

/**
 * The walk of pavedSetback, with what it met (for the debug readout, Signboards.explain): where the
 * paving begins (`start`, m from the wall; null: not within maxSetback), the last paved step before a
 * hole longer than PAVED_HOLE or the 幅員's edge (`lastPaved`), and the setback it makes.
 */
export function pavedRun(
  wallAt: { x: number; z: number },
  roadAt: { x: number; z: number },
  toRoad: number,
  byWidth: number,
  isPaving: (x: number, z: number) => boolean,
): { start: number | null; lastPaved: number | null; setback: number } {
  const { maxSetback } = SIGNBOARD_WALL.value;
  const ux = (roadAt.x - wallAt.x) / toRoad;
  const uz = (roadAt.z - wallAt.z) / toRoad;
  const isPavedAt = (l: number) => isPaving(wallAt.x + ux * l, wallAt.z + uz * l);
  let l = OFF_WALL;
  while (l <= maxSetback && !isPavedAt(l)) l += PAVED_STEP;
  const isPavingNear = l <= maxSetback;
  if (!isPavingNear) return { start: null, lastPaved: null, setback: Infinity };
  const start = l;
  const gap = l - OFF_WALL;
  let lastPaved = l;
  while (l < byWidth && l - lastPaved <= PAVED_HOLE) {
    l += PAVED_STEP;
    if (isPavedAt(l)) lastPaved = l;
  }
  const isShortOfStreet = byWidth - lastPaved > maxSetback;
  return { start, lastPaved, setback: isShortOfStreet ? Infinity : gap };
}

/** One street a wall was weighed against (explainWalls). */
export type WallStreet = {
  segId: number;
  width: number;
  /** Wall's middle to the centreline, and past the 幅員's edge (m). */
  dist: number;
  setback: number;
  /** Cosine between the wall's outward normal and the way to the street. */
  facing: number;
  /** Whether carriagewaysAt(maxSetback + pavedReach) returns it (streetWalls only sees those). */
  listed: boolean;
  isSignStreet: boolean;
  paved: ReturnType<typeof pavedRun> | null;
};

/**
 * Why a building's walls face a street or not: every whole wall, with every street within
 * maxSetback + pavedReach of its middle (all the segments, not only those carriagewaysAt lists), and
 * what streetWalls made of it. Debug only (Signboards.explain): it walks every segment.
 */
export function explainWalls(
  walls: readonly Wall[],
  graph: SignStreet,
  isPaving: (x: number, z: number) => boolean,
): Array<{
  wall: Wall;
  length: number;
  ox: number;
  oz: number;
  streets: WallStreet[];
  chosen: StreetWall | null;
}> {
  const { maxSetback, pavedReach } = SIGNBOARD_WALL.value;
  const whole = wholeWalls(walls);
  return whole.map((wall) => {
    const dx = wall.bx - wall.ax;
    const dz = wall.bz - wall.az;
    const length = Math.hypot(dx, dz);
    const ox = -dz / (length || 1);
    const oz = dx / (length || 1);
    const at = new Vector3((wall.ax + wall.bx) / 2, 0, (wall.az + wall.bz) / 2);
    const listed = new Set(graph.carriagewaysAt(at, maxSetback + pavedReach).map(({ seg }) => seg.id));
    const streets: WallStreet[] = [];
    for (const seg of graph.segments) {
      const on = graph.nearestOn(seg, at);
      const setback = on.dist - seg.line.width / 2;
      const isFar = setback >= maxSetback + pavedReach;
      if (isFar) continue;
      const road = new Vector3();
      graph.sample(seg, on.s, road);
      const toRoad = Math.max(on.dist, 1e-6);
      const facing = ((road.x - at.x) * ox + (road.z - at.z) * oz) / toRoad;
      const isPast = setback >= maxSetback;
      streets.push({
        segId: seg.id,
        width: seg.line.width,
        dist: on.dist,
        setback,
        facing,
        listed: listed.has(seg.id),
        isSignStreet: isSignStreet(seg),
        paved: isPast ? pavedRun(at, road, toRoad, setback, isPaving) : null,
      });
    }
    const chosen = streetWalls([wall], graph, isPaving)[0] ?? null;
    return { wall, length, ox, oz, streets: streets.toSorted((a, b) => a.setback - b.setback), chosen };
  });
}

/** Columns on one building keep this far apart (m). */
const COLUMNS_APART = 4;

/**
 * The salts of a building's own draws (facadeData.ts hash): the signs' width, the corner a column
 * starts at, the storeys left empty, the walk through the shops (its step and its first) and each
 * shop's own hours. Named so the Mac edition reads the same numbers (native/SignboardRules.cmake).
 */
export const SIGN_DRAWS = {
  width: 0x71d7,
  corner: 0xe4d,
  empty: 0x3e17,
  step: 0xfa7,
  first: 0xface,
  hours: 0x40c5,
} as const;
/** The signs' width sought: SIGNBOARD_SIZE.width times least + range × the building's draw. */
const WIDTH_DRAW = { least: 0.85, range: 0.3 } as const;
/** A storey's draws are numbered `storey + column × STOREY_STRIDE`, so the columns' never meet. */
const STOREY_STRIDE = 64;

/** The building's columns of signs, and why it got fewer than its rule asked for. */
export function planColumns(
  building: SignBuilding,
  around: SignSurroundings,
): { columns: SignColumn[]; skip: SignSkip | null } {
  const { graph, decks } = around;
  const size = SIGNBOARD_SIZE.value;
  const { cornerInset } = SIGNBOARD_WALL.value;
  // Under a deck a building is drawn cut down to its soffit (buildingCut.ts): its walls are no longer
  // as tall as its record, so it carries none.
  const isCutDown =
    !decks.isEmpty && building.walls.some((w) => decks.surfacesOver(w.ax, w.az, MAX_MARGIN).length > 0);
  if (isCutDown) return { columns: [], skip: "deck" };
  const walls = streetWalls(wholeWalls(building.walls), graph, around.isPaving);
  const columns: SignColumn[] = [];
  let skip: SignSkip | null = walls.length === 0 ? "no-street" : null;
  const wanted = size.width * (WIDTH_DRAW.least + WIDTH_DRAW.range * hash(building.seed, SIGN_DRAWS.width));
  const startsAtB = hash(building.seed, SIGN_DRAWS.corner) < 0.5;
  for (const { wall, length, ox, oz, setback } of walls) {
    // Out of the wall by 1.5 m at most, over the road's edge by 1 m at most.
    const reach = Math.min(PROJECTION_FROM_BUILDING.value, setback + PROJECTION_OVER_ROAD.value);
    const width = Math.min(wanted, reach - size.wallGap);
    if (width < size.minWidth) {
      skip = "narrow";
      continue;
    }
    const along = cornerInset / length;
    const ends = startsAtB ? [1 - along, along] : [along, 1 - along];
    for (const t of ends) {
      const isDone = columns.length >= building.columns;
      if (isDone) return { columns, skip: null };
      const x = wall.ax + (wall.bx - wall.ax) * t;
      const z = wall.az + (wall.bz - wall.az) * t;
      const isBesideAnother = columns.some((c) => Math.hypot(c.x - x, c.z - z) < COLUMNS_APART);
      if (isBesideAnother) continue;
      const tipX = x + ox * (size.wallGap + width);
      const tipZ = z + oz * (size.wallGap + width);
      const why = whyNot(around, x, z, tipX, tipZ);
      if (why) {
        skip = why;
        continue;
      }
      columns.push({ x, z, ox, oz, width });
    }
  }
  const isShort = columns.length < building.columns;
  return { columns, skip: isShort ? skip : null };

  function whyNot(s: SignSurroundings, x: number, z: number, tipX: number, tipZ: number): SignSkip | null {
    // Any street's edge, not only the one the wall faces (a corner, a side street meeting it).
    probe.set(tipX, 0, tipZ);
    const isTooFarOut = graph
      .carriagewaysAt(probe, 0)
      .some(
        ({ seg }) =>
          seg.line.width / 2 - graph.nearestOn(seg, probe).dist > PROJECTION_OVER_ROAD.value + 1e-3,
      );
    if (isTooFarOut) return "carriageway";
    if (s.isCrowded(x, z, tipX, tipZ)) return "furniture";
    if (s.isWired(x, z, tipX, tipZ)) return "wires";
    const isUnderDeck = !decks.isEmpty && decks.surfacesOver(tipX, tipZ, DECK_REACH).length > 0;
    return isUnderDeck ? "deck" : null;
  }
}

/** One sign: its storey (1: the second floor) and its lower and upper edges (y, the local frame). */
export type SignPanel = { storey: number; bottom: number; top: number };

const RESIDENTIAL_ZONES = new Set(
  ["第1種住居地域", "第2種住居地域", "準住居地域"].map((name) =>
    ZONES.indexOf(name as (typeof ZONES)[number]),
  ),
);

/**
 * The signs of a column, one a storey from the second: between `base` (the building's foot) and its
 * top, none lower than 4.5 m over the street under it (`street`), none reaching over the wall or the
 * 条例's height. A storey with less than minHeight left, or left empty, has none.
 */
export function panelsOf(
  building: { seed: number; panels: number; storeyM: number; tallM: number; zone: number },
  column: number,
  base: number,
  street: number,
): SignPanel[] {
  const { between, minHeight } = SIGNBOARD_SIZE.value;
  const lowest = street + LOWEST_EDGE.value.shared;
  const { residential, other } = HIGHEST_EDGE.value;
  const limit = RESIDENTIAL_ZONES.has(building.zone) ? residential : other;
  const highest = Math.min(base + building.tallM, street + limit);
  const out: SignPanel[] = [];
  const storeys = Math.floor(building.tallM / building.storeyM + STOREY_ROUND);
  // A storey too low over the street does not use up a sign: a shop-house's one sign goes up to the
  // first storey with room for it.
  let left = building.panels;
  for (let storey = 1; storey < storeys && left > 0; storey++) {
    const foot = base + storey * building.storeyM;
    const bottom = Math.max(foot + between / 2, lowest);
    const top = Math.min(foot + building.storeyM - between / 2, highest);
    const isTooLow = top - bottom < minHeight;
    if (isTooLow) continue;
    left--;
    const isEmpty =
      building.panels > 1 &&
      hash(building.seed ^ SIGN_DRAWS.empty, storey + column * STOREY_STRIDE) < EMPTY_PANEL_SHARE.value;
    if (isEmpty) continue;
    out.push({ storey, bottom, top });
  }
  return out;
}

/** More storeys than any building with signs has (SIGNBOARD_MAX_HEIGHT over the least drawn storey). */
const SIGNBOARD_MAX_STOREYS = 18;

/** The steps faceOf walks the shops by: primes, so most share no factor with the shops' count. */
const FACE_STEPS = [5, 7, 11, 13, 17, 19, 23];

/** 商業地域 and 近隣商業地域: where the bars' signs are used. */
const NIGHT_ZONES = new Set(
  ["近隣商業地域", "商業地域"].map((name) => ZONES.indexOf(name as (typeof ZONES)[number])),
);

/**
 * The face (index into `shops`) of each storey's sign, none twice on a building: from the seed, and no
 * bar outside the commercial zones. Deterministic, so a building keeps its tenants.
 */
export function faceOf(
  building: { seed: number; zone: number },
  column: number,
  storey: number,
  shops: readonly SignboardShop[],
): number {
  const hasBars = NIGHT_ZONES.has(building.zone) || building.zone === 0;
  const allowed = [...shops.keys()].filter((i) => hasBars || shops[i].kind !== "bar");
  // A walk through them by a step that shares no factor with their count meets each once before any
  // twice.
  const n = allowed.length;
  const steps = FACE_STEPS.filter((s) => n % s !== 0);
  const step = steps[Math.floor(hash(building.seed, SIGN_DRAWS.step) * steps.length)];
  const first = Math.floor(hash(building.seed, SIGN_DRAWS.first) * n);
  return allowed[(first + (storey + column * SIGNBOARD_MAX_STOREYS) * step) % n];
}

/** The shop's own ±30 min on its kind's hours (districtRules.ts isShopOpen's `shift`). */
export function hoursShift(seed: number, column: number, storey: number): number {
  return hash(seed ^ SIGN_DRAWS.hours, storey + column * STOREY_STRIDE) - 0.5;
}

/** SHOP_KINDS index of each face's kind. */
export function kindsOf(shops: readonly SignboardShop[]): number[] {
  return shops.map((s) => SHOP_KINDS.findIndex((k) => k.name === s.kind));
}
