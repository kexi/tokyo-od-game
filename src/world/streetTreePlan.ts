import { Vector3 } from "../gpu";
import { GIRDER_DEPTH } from "../expressway/assumptions";
import type { LocalFrame } from "../geo/frame";
import { DeckOverhead, MAX_MARGIN } from "./deckOverhead";
import { ARM_MOUNT } from "../signals/mounts";
import { carriagewayWidth, laneCentreOffset, streetRoom, streetSection } from "./laneChange";
import { hasRoadside } from "./roadClass";
import { leftOf, type RoadGraph, type Segment } from "./roads";
import { stations } from "./streetLights";
import {
  ADDED_APART,
  ADDED_FROM_WIDTH,
  ADDED_PAVEMENT,
  ADDED_SHARE,
  ADDED_SPACING,
  ADDED_SPECIES,
  BARK_FROM_KERB,
  CORNER_FREE,
  CORNER_SWEEP,
  CROWN_CLEAR,
  MOVE_OUT_MOST,
  SIGHT,
  SLIDES,
  STRETCH,
  TREE_CLEARANCE,
  TRUNK_FROM_KERB,
  TRUNK_RADIUS,
  UNDER_DECK,
} from "./streetTreeAssumptions";
import type { TreeSurvey } from "./streetTreeData";
import { treeKindOf, type TreeKind } from "./streetTreeKinds";
import { TREE_SPEC } from "./streetTreeSpec";

/**
 * Where the street trees stand. Pure (tests/streetTrees.test.ts); streetTrees.ts draws them.
 *
 * Along the 都道 they are the survey's own trees (streetTreeData.ts), each where it was measured,
 * moved only as far as the game's street makes it: off the carriageway, along from a post. The survey
 * has every tree of the 都道, so a stretch of them without one has none, and nothing is added there.
 * Along the streets it does not cover, the state's 国道 and the wide 区道, rows of one species a street are
 * added at an even spacing (assumptions: streetTreeAssumptions.ts ADDED_*).
 *
 * Why the carriageway is asked of the lanes and PLATEAU's areas and not of the street's width
 * (RoadGraph.carriagewaysAt): GSI's 幅員 of a wide street takes its pavements in, and along 表参道
 * almost every tree stands within it.
 *
 * The signals and the signs must be seen past them, for the game judges the player by them. What hangs
 * over the lanes is kept high by the model's own shader (streetTrees.ts, CROWN_CLEAR); here the lower
 * branches in a driver's sight of a signal's head or a sign's plate are taken off (`lift`), as the city
 * prunes them, and a tree that would lose too much by it is left out.
 */

type Point = { x: number; z: number };

export type TreeSite = Point & {
  kind: TreeKind;
  /** m: to the top of the crown (cut down under a viaduct), the crown's diameter, the trunk's radius. */
  height: number;
  spread: number;
  radius: number;
  /** In [0, 1), from where it stands on the earth. */
  seed: number;
  /** One of the survey's; else added. */
  isSurveyed: boolean;
  /** One of a wood's (woodTrees.ts), not a street's: no planting pit, stood apart from the street trees. */
  isWood?: boolean;
  /** The street it stands by and the side of it (+1 left of the points' order); null off every street. */
  seg: Segment | null;
  side: 1 | -1;
  /** The street's way there, for the planting pit. */
  yaw: number;
  /**
   * The carriageway's edge as the tree sees it: the unit vector to the carriageway, and how far along it the
   * cars begin (m from the trunk). Null where no carriageway is near.
   */
  kerb: { x: number; z: number; d: number } | null;
  /** The lowest its leaves hang (m over the ground). */
  lift: number;
  /** Within a street's 幅員, which is all asphalt where PLATEAU maps no pavement. */
  isOnStreet: boolean;
  /** The expressway surfaces over the trunk and over the crown (graph frame, m). */
  overhead: { foot: number[]; crown: number[] };
};

/** Why a tree was left out. */
export type TreeSkip =
  | "noModel"
  | "carriageway"
  | "corner"
  | "post"
  | "signal"
  | "parked"
  | "crosswalk"
  | "near"
  | "sight";
const SKIPS: readonly TreeSkip[] = [
  "noModel",
  "carriageway",
  "corner",
  "post",
  "signal",
  "parked",
  "crosswalk",
  "near",
  "sight",
];

export type TreePlan = {
  trees: TreeSite[];
  surveyed: number;
  added: number;
  /** Of the surveyed, those set out of the carriageway or along from something. */
  moved: number;
  /** Those whose lower branches were taken off for a signal or a sign. */
  pruned: number;
  skipped: Record<TreeSkip, number>;
  /** Whether a trunk `radius` thick may stand at (x, z): off the carriageway, the corners and the furniture. */
  isFree: (x: number, z: number, radius: number) => boolean;
};

/** A driver's line of sight: from an eye to a signal's head or a sign's plate `toY` over the ground. */
export type SightLine = { from: Point; to: Point; toY: number };

export type TreeInput = {
  frame: LocalFrame;
  /** Null: not read (the added rows are left out too, for nobody knows where the surveyed ones are). */
  survey: TreeSurvey | null;
  /** PLATEAU's 車道部・車道交差部 (LOD2) at (x, z); always false where it has none. */
  isCarriageway: (x: number, z: number) => boolean;
  /** Posts and hydrants, the signals' poles, the 路上駐車. */
  posts?: readonly Point[];
  signals?: readonly Point[];
  parked?: readonly Point[];
  sights?: readonly SightLine[];
  crosswalks?: ReadonlyArray<{ seg: Segment; s: number; pos: Point }>;
};

type PlaceGraph = Pick<
  RoadGraph,
  "segments" | "nodes" | "sample" | "carriagewaysAt" | "nearest" | "nearestOn" | "surfaceY"
>;

/** Points in 16 m cells. Why not utilityPoles.ts's PointGrid: it is private there. */
class Near<T extends Point> {
  private readonly cells = new Map<string, T[]>();
  private static readonly CELL = 16;

  constructor(points: readonly T[] = []) {
    for (const p of points) this.add(p);
  }

  add(p: T): void {
    const key = `${Math.floor(p.x / Near.CELL)},${Math.floor(p.z / Near.CELL)}`;
    const list = this.cells.get(key);
    if (list) list.push(p);
    else this.cells.set(key, [p]);
  }

  some(x: number, z: number, r: number, test: (p: T) => boolean = () => true): boolean {
    const C = Near.CELL;
    for (let i = Math.floor((x - r) / C); i <= Math.floor((x + r) / C); i++)
      for (let j = Math.floor((z - r) / C); j <= Math.floor((z + r) / C); j++)
        for (const p of this.cells.get(`${i},${j}`) ?? [])
          if (Math.hypot(p.x - x, p.z - z) < r && test(p)) return true;
    return false;
  }

  each(x: number, z: number, r: number, visit: (p: T) => void): void {
    this.some(x, z, r, (p) => {
      visit(p);
      return false;
    });
  }
}

/** A number in [0, 1) from a place on the earth (1e-5°, about a metre). */
export function seedAt(lon: number, lat: number): number {
  let h = Math.imul(Math.round(lon * 1e5), 73856093) ^ Math.imul(Math.round(lat * 1e5), 19349663);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** An added tree's size against its species' median: least + range × its own seed (0.85–1.15). */
export const ADDED_SIZE = { least: 0.85, range: 0.3 } as const;

const textSeed = (text: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};

/**
 * The radius of the trunk's collider: the surveyed girth's, but never past the bark that is drawn, which is
 * the model's scaled with the crown, nor far inside it. Nobody should hit what they do not see.
 */
export function trunkRadius(kind: TreeKind, girth: number, height: number, spread: number): number {
  const { least, most, unknownPerHeight } = TRUNK_RADIUS.value;
  const surveyed = girth > 0 ? girth / (2 * Math.PI) : height * unknownPerHeight;
  const drawn = TREE_SPEC[kind.form].trunk * treeScale(kind, height, spread).across;
  const kept = Math.min(drawn, Math.max(drawn * 0.75, surveyed));
  return Math.min(most, Math.max(least, kept));
}

/** How a form's model is scaled to a tree's height and spread. */
export function treeScale(kind: TreeKind, height: number, spread: number): { across: number; up: number } {
  const spec = TREE_SPEC[kind.form];
  const { least, most } = STRETCH.value;
  const up = height / spec.height;
  const across = Math.min(up * most, Math.max(up * least, spread / spec.spread));
  return { across, up };
}

export function planStreetTrees(graph: PlaceGraph, input: TreeInput): TreePlan {
  const steps = planStreetTreeSteps(graph, input);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

export function* planStreetTreeSteps(graph: PlaceGraph, input: TreeInput): Generator<void, TreePlan> {
  const skipped = Object.fromEntries(SKIPS.map((r) => [r, 0])) as Record<TreeSkip, number>;
  const posts = new Near(input.posts);
  const signals = new Near(input.signals);
  const parked = new Near(input.parked);
  const crosswalks = new Near(
    (input.crosswalks ?? []).map(({ seg, s, pos }) => ({ x: pos.x, z: pos.z, seg, s })),
  );
  const placed = new Near<TreeSite>();
  const decks = new DeckOverhead(graph);
  const p = new Vector3();
  const c = new Vector3();
  const { frame, survey } = input;

  /** On the lanes the game draws and drives (its 中央帯 aside), or on PLATEAU's carriageway. */
  const isDriven = (x: number, z: number): boolean => {
    if (input.isCarriageway(x, z)) return true;
    p.set(x, 0, z);
    return graph.carriagewaysAt(p, 0).some(({ seg }) => {
      const lateral = Math.abs(graph.nearestOn(seg, p).lateral);
      return lateral < carriagewayWidth(seg) / 2 && lateral >= streetSection(seg).median / 2;
    });
  };
  const isClearOfCars = (x: number, z: number, radius: number): boolean => {
    if (isDriven(x, z)) return false;
    const r = Math.max(TRUNK_FROM_KERB.value, radius + BARK_FROM_KERB.value);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      if (isDriven(x + Math.cos(a) * r, z + Math.sin(a) * r)) return false;
    }
    return true;
  };
  /** Where two streets that cross both have their 幅員: what a turning car cuts across. */
  const isOnCorner = (x: number, z: number): boolean => {
    const [first, ...others] = graph.carriagewaysAt(p.set(x, 0, z), CORNER_SWEEP.value);
    if (!first) return false;
    return others.some(({ dir }) => Math.abs(dir.x * first.dir.z - dir.z * first.dir.x) > 0.35);
  };
  const taken = (x: number, z: number): TreeSkip | null => {
    const clear = TREE_CLEARANCE.value;
    if (isOnCorner(x, z)) return "corner";
    if (signals.some(x, z, clear.signal)) return "signal";
    if (posts.some(x, z, clear.post)) return "post";
    if (parked.some(x, z, clear.parked)) return "parked";
    const isByCrosswalk = crosswalks.some(x, z, 40, (walk) => {
      const on = graph.nearestOn(walk.seg, c.set(x, 0, z));
      const isBeside = on.dist < walk.seg.line.width / 2 + 4;
      return isBeside && Math.abs(on.s - walk.s) < clear.crosswalk;
    });
    return isByCrosswalk ? "crosswalk" : null;
  };
  const isFree = (x: number, z: number, radius: number) =>
    isClearOfCars(x, z, radius) && taken(x, z) === null;
  const plan: TreePlan = { trees: [], surveyed: 0, added: 0, moved: 0, pruned: 0, skipped, isFree };
  if (!survey) return plan;

  const overheadOf = (x: number, z: number, spread: number) => {
    if (decks.isEmpty) return { foot: [], crown: [] };
    const foot = decks.surfacesOver(x, z, MAX_MARGIN);
    const crown = new Set(foot);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const at = (r: number) => decks.surfacesOver(x + Math.cos(a) * r, z + Math.sin(a) * r, MAX_MARGIN);
      for (const y of at(spread / 2)) crown.add(y);
    }
    return { foot, crown: [...crown] };
  };
  /** Where the cars begin, from a trunk towards its street's middle. */
  const kerbOf = (x: number, z: number, seg: Segment | null, side: 1 | -1): TreeSite["kerb"] => {
    if (!seg) return null;
    const { dir } = graph.sample(seg, graph.nearestOn(seg, p.set(x, 0, z)).s);
    const STEP = 0.2;
    // A tree of a 中央帯 has lanes on both its sides: the nearer ones are kept clear.
    const ways = streetSection(seg).median > 1 ? [-side, side] : [-side];
    for (let d = STEP; d < 8; d += STEP)
      for (const way of ways) {
        const out = leftOf(dir, way);
        if (isDriven(x + out.x * d, z + out.z * d)) return { x: out.x, z: out.z, d: d - STEP };
      }
    return null;
  };
  type Planted = Omit<TreeSite, "overhead" | "isOnStreet" | "kerb" | "lift" | "yaw">;
  const push = (site: Planted) => {
    const isOnStreet = graph.carriagewaysAt(p.set(site.x, 0, site.z), 0).length > 0;
    const { seg } = site;
    const way = seg ? graph.sample(seg, graph.nearestOn(seg, p.set(site.x, 0, site.z)).s).dir : null;
    const { pavement, most } = CROWN_CLEAR.value;
    const tree: TreeSite = {
      ...site,
      isOnStreet,
      yaw: way ? Math.atan2(way.x, way.z) : site.seed * Math.PI,
      kerb: kerbOf(site.x, site.z, seg, site.side),
      lift: Math.min(pavement, site.height * most),
      overhead: overheadOf(site.x, site.z, site.spread),
    };
    plan.trees.push(tree);
    placed.add(tree);
  };

  let count = 0;
  for (const t of survey.trees) {
    if (count++ % 16 === 0) yield;
    frame.toLocal(t.lat, t.lon, frame.origin.h, p);
    const x0 = p.x;
    const z0 = p.z;
    const hit = graph.nearest(p, 30, (seg) => hasRoadside(seg.line));
    // Beyond the road network there is nothing to stand beside (its tiles reach further than it does).
    if (!hit && graph.nearest(p, 120) === null) continue;
    const { kind } = treeKindOf(survey.species[t.species] ?? "");
    if (!kind) {
      skipped.noModel++;
      continue;
    }
    const spread = t.spread > 0 ? t.spread : t.height * STRETCH.value.spreadPerHeight;
    const radius = trunkRadius(kind, t.girth, t.height, spread);
    let why: TreeSkip | null = null;
    let spot: Point | null = null;
    for (const slide of hit ? SLIDES.value : [0]) {
      const at = { x: x0 + (hit ? hit.dir.x * slide : 0), z: z0 + (hit ? hit.dir.z * slide : 0) };
      const out = movedOut(graph, at, (x, z) => isClearOfCars(x, z, radius));
      const reason = out ? taken(out.x, out.z) : "carriageway";
      if (!reason) {
        spot = out;
        break;
      }
      why ??= reason;
    }
    if (!spot) {
      skipped[why ?? "carriageway"]++;
      continue;
    }
    if (placed.some(spot.x, spot.z, 0.8)) {
      skipped.near++;
      continue;
    }
    const isMoved = Math.hypot(spot.x - x0, spot.z - z0) > 0.01;
    if (isMoved) plan.moved++;
    plan.surveyed++;
    push({
      ...spot,
      kind,
      height: t.height,
      spread,
      radius,
      seed: seedAt(t.lon, t.lat),
      isSurveyed: true,
      seg: hit?.seg ?? null,
      // Of where it stands: one of a 中央帯 may have been moved over the middle.
      side: hit && graph.nearestOn(hit.seg, p.set(spot.x, 0, spot.z)).lateral < 0 ? -1 : 1,
    });
  }

  for (const seg of graph.segments) {
    yield;
    const row = addedRow(seg, survey.covers);
    if (!row) continue;
    const corner = (node: number) => {
      const others = (graph.nodes.get(node) ?? []).filter((id) => id !== seg.id);
      if (others.length < 2) return 0;
      return Math.max(...others.map((id) => graph.segments[id].line.width)) / 2 + CORNER_FREE.value;
    };
    const from = corner(seg.from);
    const to = seg.length - corner(seg.to);
    const { species } = row;
    const { kind } = treeKindOf(species.species);
    if (!kind) continue;
    const street = seg.line.coords.map((v) => v.toFixed(6)).join(",");
    for (const side of [1, -1] as const)
      for (const [k, s] of stations(seg.length, ADDED_SPACING.value).entries()) {
        if (s < from || s > to) continue;
        const { pos, dir } = graph.sample(seg, s);
        const lateral = addedLateral(graph, seg, s, side, isDriven);
        if (lateral === null) continue;
        const out = leftOf(dir, side * lateral);
        const x = pos.x + out.x;
        const z = pos.z + out.z;
        const isBySurveyed = placed.some(x, z, ADDED_APART.value, (tree) => tree.isSurveyed);
        if (isBySurveyed || placed.some(x, z, ADDED_SPACING.value * 0.6)) {
          skipped.near++;
          continue;
        }
        // By its street and its number along it: its place, rounded, could fall either way as the origin moves.
        const seed = textSeed(`${street}/${k}/${side}`);
        const size = ADDED_SIZE.least + ADDED_SIZE.range * seed;
        const height = species.height * size;
        const spread = species.spread * size;
        const radius = trunkRadius(kind, species.girth * size, height, spread);
        const reason = isClearOfCars(x, z, radius) ? taken(x, z) : "carriageway";
        if (reason) {
          skipped[reason]++;
          continue;
        }
        plan.added++;
        push({ x, z, kind, height, spread, radius, seed, isSurveyed: false, seg, side });
      }
  }

  const isLost = yield* prunedForSight(plan, placed, input.sights ?? []);
  plan.trees = plan.trees.filter((tree) => !isLost.has(tree));
  for (const tree of isLost) {
    skipped.sight++;
    if (tree.isSurveyed) plan.surveyed--;
    else plan.added--;
  }
  return plan;
}

/** How far past the kerb the crown has been folded up to CROWN_CLEAR's road (m; the shader's slope). */
const KERB_SLOPE = 1;

/**
 * Takes the lower branches off the trees in a line of sight, up over it (`lift`); those that would keep too
 * little of their crown are returned, to be left out. Over the lanes a crown is in nobody's way: what
 * hangs there is kept above every line (streetTrees.ts).
 */
function* prunedForSight(
  plan: TreePlan,
  trees: Near<TreeSite>,
  sights: readonly SightLine[],
): Generator<void, Set<TreeSite>> {
  const lost = new Set<TreeSite>();
  const { eye, room } = SIGHT.value;
  const { most } = CROWN_CLEAR.value;
  const STEP = 0.5;
  /** The widest crown there is, by its half. */
  const REACH = 9;
  const raised = new Set<TreeSite>();
  for (const [i, { from, to, toY }] of sights.entries()) {
    if (i % 24 === 0) yield;
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const near = new Set<TreeSite>();
    for (let along = 0; along <= length + REACH; along += REACH) {
      const t = Math.min(1, along / length);
      trees.each(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t, REACH * 1.2, (tree) =>
        near.add(tree),
      );
    }
    for (const tree of near) {
      if (lost.has(tree)) continue;
      const half = (tree.spread / 2) * 1.1;
      /** The highest the line passes through the crown, its part over the treetop aside. */
      let top = 0;
      for (let along = 0; along <= length; along += STEP) {
        const t = along / length;
        const dx = from.x + (to.x - from.x) * t - tree.x;
        const dz = from.z + (to.z - from.z) * t - tree.z;
        if (Math.hypot(dx, dz) > half) continue;
        // The shader has the crown up only a metre past the kerb.
        const isOverLanes =
          tree.kerb !== null && dx * tree.kerb.x + dz * tree.kerb.z > tree.kerb.d + KERB_SLOPE;
        const y = eye + (toY - eye) * t;
        if (!isOverLanes && y <= tree.height) top = Math.max(top, y);
      }
      const isClear = top === 0 || top + room <= tree.lift;
      if (isClear) continue;
      const lift = top + room;
      if (lift > tree.height * most) {
        lost.add(tree);
        continue;
      }
      tree.lift = lift;
      raised.add(tree);
    }
  }
  plan.pruned = [...raised].filter((tree) => !lost.has(tree)).length;
  return lost;
}

type Head = { seg: Segment; dir: 1 | -1; at: number; head: Point | null };
type Plate = { pos: Point; travel: Point; y: number };

/**
 * What the drivers must see past the trees: each signal's head from the outer and the inner lane, and
 * each sign's plate from the lane beside it, every few metres of the way to it (SIGHT).
 */
export function sightLines(
  graph: Pick<RoadGraph, "sample" | "nearest">,
  heads: readonly Head[],
  plates: readonly Plate[],
): SightLine[] {
  const { signal, sign } = SIGHT.value;
  const lines: SightLine[] = [];
  /** An eye `back` m before `s` of the way `dir`, `left` m left of the centreline as it drives. */
  const eyeAt = (seg: Segment, dir: 1 | -1, s: number, back: number, left: number): Point => {
    const at = s - dir * back;
    const on = Math.max(0, Math.min(seg.length, at));
    const { pos, dir: way } = graph.sample(seg, on);
    const beyond = at - on;
    const out = leftOf(way, dir * left);
    return { x: pos.x + way.x * beyond + out.x, z: pos.z + way.z * beyond + out.z };
  };
  for (const { seg, dir, at, head } of heads) {
    if (!head) continue;
    const s = dir === 1 ? at : seg.length - at;
    const lanes = new Set([0, seg.lanes - 1]);
    for (const lane of lanes)
      for (let back = 5; back <= signal; back += 10) {
        const from = eyeAt(seg, dir, s, back, laneCentreOffset(seg, lane));
        lines.push({ from, to: head, toY: HEAD_HEIGHT });
      }
  }
  const p = new Vector3();
  for (const { pos, travel, y } of plates) {
    const hit = graph.nearest(p.set(pos.x, 0, pos.z), 30, (seg) => hasRoadside(seg.line));
    if (!hit) continue;
    const dir = hit.dir.x * travel.x + hit.dir.z * travel.z >= 0 ? 1 : -1;
    for (const back of [sign, sign * 0.65, sign * 0.35])
      lines.push({ from: eyeAt(hit.seg, dir, hit.s, back, laneCentreOffset(hit.seg, 0)), to: pos, toY: y });
  }
  return lines;
}

/** The middle of a vehicle signal's head over the road (m). */
const HEAD_HEIGHT = ARM_MOUNT.centreHeightM;

/**
 * The nearest place beside the street under `at` where a trunk is clear of the cars, within
 * MOVE_OUT_MOST; `at` itself where it already is; null where there is none (deep in a junction, in the
 * lanes of a wide road). Outwards first; towards the middle where the street has a 中央帯 to stand on.
 */
function movedOut(
  graph: PlaceGraph,
  at: Point,
  isClearOfCars: (x: number, z: number) => boolean,
): Point | null {
  if (isClearOfCars(at.x, at.z)) return at;
  const hit = graph.nearest(new Vector3(at.x, 0, at.z), 40, (seg) => hasRoadside(seg.line));
  if (!hit) return null;
  const { mapped, guessed, median } = MOVE_OUT_MOST.value;
  const isMapped = hit.seg.plateau !== undefined && hit.seg.plateau.source !== "lod1";
  const hasMedian = streetSection(hit.seg).median > 1;
  const isByMiddle = Math.abs(hit.lateral) < (carriagewayWidth(hit.seg) / 2) * median;
  // A tree of the 中央分離帯 on a street the game gives none.
  if (!isMapped && isByMiddle && !hasMedian) return null;
  const most = isMapped ? mapped : guessed;
  const out = leftOf(hit.dir, hit.lateral >= 0 ? 1 : -1);
  const STEP = 0.25;
  for (let d = STEP; d <= most + 1e-9; d += STEP)
    for (const way of isByMiddle && hasMedian ? [-1, 1] : [1]) {
      const x = at.x + out.x * d * way;
      const z = at.z + out.z * d * way;
      if (isClearOfCars(x, z)) return { x, z };
    }
  return null;
}

type Added = (typeof ADDED_SPECIES.value)[number];

/**
 * The neighbourhood a street with no PLATEAU route is keyed by (degrees of longitude and latitude, some
 * 720 m each way): its pieces, cut at every junction, fall in the same cell and so take one species.
 */
export const ADDED_STREET_GRID = { lon: 0.008, lat: 0.0065 } as const;

/** The species a street the survey does not cover is planted with, or null where it has no trees. */
export function addedRow(
  seg: Segment,
  isSurveyed: (lat: number, lon: number) => boolean,
): { species: Added } | null {
  const { line } = seg;
  if (!hasRoadside(line) || line.bridge === true || line.tunnel === true) return null;
  const isNational = line.kind === "national";
  if (!isNational && line.width < ADDED_FROM_WIDTH.value) return null;
  // One answer a street: by its route where PLATEAU names it, else by the neighbourhood, for its
  // pieces are cut at every junction.
  const n = line.coords.length;
  const [lon, lat] = [(line.coords[0] + line.coords[n - 2]) / 2, (line.coords[1] + line.coords[n - 1]) / 2];
  // The survey is the 都道's of the 23 wards: what it leaves out there has no trees.
  if (line.kind === "prefectural" && isSurveyed(lat, lon)) return null;
  const street =
    seg.plateauRoute ??
    `${line.kind}:${Math.round(lon / ADDED_STREET_GRID.lon)},${Math.round(lat / ADDED_STREET_GRID.lat)}`;
  const has = textSeed(`${street}:has`) < ADDED_SHARE.value[isNational ? "national" : "other"];
  if (!has) return null;
  const all = ADDED_SPECIES.value;
  let left = textSeed(`${street}:species`) * all.reduce((sum, s) => sum + s.weight, 0);
  const species = all.find((s) => (left -= s.weight) < 0) ?? all[0];
  return { species };
}

/**
 * How far from the centreline an added tree stands at `s`: a metre onto the pavement, where the street has
 * one wide enough. The pavement begins where the section rules take it off the 幅員 (streetRoom), or at the
 * carriageway where that is wider. Why not always at the carriageway: with no word of its lanes a 20 m street
 * has one each way, and the row stood in the middle of its asphalt.
 */
function addedLateral(
  graph: PlaceGraph,
  seg: Segment,
  s: number,
  side: 1 | -1,
  isDriven: (x: number, z: number) => boolean,
): number | null {
  const { pos, dir } = graph.sample(seg, s);
  const half = seg.line.width / 2;
  const isOff = (lateral: number) => {
    const out = leftOf(dir, side * lateral);
    return !isDriven(pos.x + out.x, pos.z + out.z);
  };
  const isMapped = seg.plateau !== undefined && seg.plateau.source !== "lod1";
  const given = isMapped ? 0 : streetRoom(seg.line.width, seg.oneway).room / 2;
  let edge = Math.max(carriagewayWidth(seg) / 2, given);
  while (!isOff(edge) && edge < half + 2) edge += 0.25;
  const room = half - edge;
  if (room < ADDED_PAVEMENT.value) return null;
  return edge + 1;
}

/**
 * The height a tree keeps on `ground` by the decks round it, or null where it cannot stand: its trunk under a
 * deck (nothing grows there, and the ray that looks for open ground would hide it as the deck's collider
 * came in), or its crown into one: it is cut to pass below the girders, if that leaves enough of it. A
 * deck below the ground (a tunnel) is in nobody's way.
 */
export function heightUnderDecks(site: Pick<TreeSite, "height" | "overhead">, ground: number): number | null {
  const { least, gap } = UNDER_DECK.value;
  const isOver = (y: number) => y > ground - 0.5;
  if (site.overhead.foot.some(isOver)) return null;
  const above = site.overhead.crown.filter(isOver);
  if (above.length === 0) return site.height;
  const room = Math.min(...above) - GIRDER_DEPTH.value - gap - ground;
  if (room >= site.height) return site.height;
  return room >= site.height * least && room > 2.5 ? room : null;
}

/**
 * Where SidewalkNetwork.besideCarriageway may have the people walk where no pavement is mapped (m from the
 * centreline): just inside the 幅員's edge at the least, and beyond it at the most, each with their spread.
 */
export const walkersWithoutPavement = (seg: Segment): { inside: number; beyond: number } => ({
  inside: seg.line.width / 2 - 0.2,
  beyond: seg.line.width / 2 + 1.6 + 0.3,
});

/**
 * The walkers' line along a side of a street (m from the centreline), as SidewalkNetwork.lateralFor
 * has it for the pavements PLATEAU maps, or null where it maps none (they then walk beyond the 幅員,
 * or at its edge, clear of the trees inside it). Why not ask the network: its first answer is kept, and
 * one asked for before the pavements are laid would move the people off them.
 */
export function walkersLine(
  graph: Pick<RoadGraph, "sample">,
  isPaving: (x: number, z: number) => boolean,
  seg: Segment,
  side: 1 | -1,
): number | null {
  const at = [0.25, 0.5, 0.75].map((t) => {
    const { pos, dir } = graph.sample(seg, seg.length * t);
    return { pos: pos.clone(), dir: dir.clone() };
  });
  const p = new Vector3();
  let start: number | null = null;
  for (let l = 1; l <= seg.line.width / 2 + 8; l += 0.5) {
    const hits = at.filter(({ pos, dir }) => {
      p.copy(pos).add(leftOf(dir, side * l));
      return isPaving(p.x, p.z);
    }).length;
    const isPaved = hits >= 2;
    if (isPaved) start ??= l;
    const isEnd = start !== null && (!isPaved || l - start >= 3);
    if (isEnd) return start! + Math.min(1.2, (l - start!) / 2);
  }
  return null;
}
