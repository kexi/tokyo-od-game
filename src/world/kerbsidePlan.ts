import { Vector3 } from "../gpu";
import {
  NO_PARKING_CODES,
  NO_PARKING_HYDRANT,
  NO_STOPPING_NEAR,
  ROOM_ON_THE_RIGHT,
} from "../law/parkingStandards";
import { isAllDay } from "../time/ruleTime";
import {
  BIKE_ROW,
  CORNER_VENDING,
  FRONTAGE_GAP,
  FRONTAGE_REACH,
  FRONTAGE_SHARE,
  FRONTAGE_SPACING,
  KERB_CAR,
  KERB_CAR_BUS_STOP,
  KERB_CAR_CORNER,
  KERB_STRAIGHT,
  LANE_CLEAR,
  PARKING_ALLOWED_CODES,
  PAVEMENT_CLEAR,
  TIDY_DISTRICT_FACTOR,
  VENDING_ROW,
  WALKING_BAND,
  type Frontage,
  type FrontageKind,
} from "./kerbsideAssumptions";
import { KERBSIDE_SPEC } from "./kerbsideSpec";
import { carriagewayWidth, laneCentreOffset, streetRoom } from "./laneChange";
import { hasRoadside } from "./roadClass";
import { leftOf, type RoadGraph, type Segment } from "./roads";
import { PointGrid, inPoleFreeDistrict, isArterial, lineMiddle, type Obstacle } from "./utilityPoles";

/**
 * Where the vending machines, the rows of parked bicycles and the parked cars of the kerbside stand.
 * Pure (tests/kerbside.test.ts); kerbside.ts draws them. Two steps:
 *
 * 1. planKerbsideSteps, once a road network: the places along the streets (`FrontageSlot`s beside the
 *    road, `KerbSlot`s on the carriageway), from the graph, the regulations and the street furniture.
 * 2. fitFrontage / fitKerb, once a place is near the camera: what stands there, from the wall behind
 *    it and the pavement, which stream in after the graph. Pure in what it asks of `KerbWorld`, so
 *    fitting a place again gives the same things.
 *
 * Why most cars stand off the road, between its edge and the houses: 第45条第2項 wants 3.5 m left on a
 * parked car's right, which no 4.25 m street (the GSI class of most of Tokyo's streets) has, posted or
 * not. The carriageway's own (KerbSlot) are left to the few streets with the room and no ban.
 */

export type KerbKind = "vending" | "bin" | "bike" | "kei" | "sedan";
export type KerbItem = {
  kind: KerbKind;
  /** The middle of its box on the ground, and its heading (its +Z is (sin yaw, cos yaw)). */
  x: number;
  z: number;
  yaw: number;
  /** In [0, 1), for its colour and its lit window. */
  look: number;
};

/** A place beside a street, `s` along it on side `side` (+1 left of the points' order). */
export type FrontageSlot = {
  key: string;
  seed: number;
  seg: Segment;
  s: number;
  side: 1 | -1;
  /** The road's edge there, the unit vector from the road to the plots, and the one along the street. */
  x: number;
  z: number;
  ox: number;
  oz: number;
  ax: number;
  az: number;
  isByCorner: boolean;
  isTidy: boolean;
};

/** A place for a car on the carriageway at its left edge, facing (hx, hz) with the traffic. */
export type KerbSlot = {
  key: string;
  seed: number;
  seg: Segment;
  s: number;
  side: 1 | -1;
  hx: number;
  hz: number;
  kind: "kei" | "sedan";
  /** How near the centreline the car's right side may come (m): the driving lane lies inside it. */
  inner: number;
};

export type KerbSkip = "bend" | "corner" | "crosswalk" | "hydrant" | "banned" | "narrow" | "bridge";
const KERB_SKIPS: readonly KerbSkip[] = [
  "bend",
  "corner",
  "crosswalk",
  "hydrant",
  "banned",
  "narrow",
  "bridge",
];

export type KerbsidePlan = {
  frontage: FrontageSlot[];
  kerb: KerbSlot[];
  /** Places along the carriageway no car may take, by the first reason. */
  skipped: Record<KerbSkip, number>;
  furniture: PointGrid;
};

export type KerbsideInput = {
  /** Sign posts, signal poles, lamps, utility poles: nothing stands on them. */
  furniture?: readonly Obstacle[];
  hydrants?: readonly Obstacle[];
  crosswalks?: ReadonlyArray<{ seg: Segment; s: number }>;
};

type PlaceGraph = Pick<RoadGraph, "segments" | "nodes" | "sample" | "carriagewaysAt" | "nearestOn">;

/** FNV-1a over the key: the same place on the earth has the same seed in every frame. */
export function seedOf(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** The `n`th random number in [0, 1) of a place. */
export function draw(seed: number, n: number): number {
  let h = Math.imul(seed ^ Math.imul(n + 1, 0x9e3779b1), 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * A street's length by its coordinates (m), for how many places it has. Why not `length`: measured in
 * the local frame, it differs by a few µm from one origin to the next, and a street at the edge of one
 * more place would lose or gain it, and every place's key with it.
 */
function lengthOnEarth(seg: Segment): number {
  const c = seg.line.coords;
  let sum = 0;
  for (let i = 2; i + 1 < c.length; i += 2) {
    const north = (c[i + 1] - c[i - 1]) * 110_950;
    const east = (c[i] - c[i - 2]) * 111_320 * Math.cos((c[i + 1] * Math.PI) / 180);
    sum += Math.hypot(east, north);
  }
  return sum;
}

/**
 * A street's own name on the earth, from its coordinates (the local frame's move with the origin): its
 * ends, and its points folded into a number, for two streets may join the same two junctions.
 */
function streetKey(seg: Segment): string {
  const c = seg.line.coords;
  const ends = [c[0], c[1], c[c.length - 2], c[c.length - 1]].map((v) => v.toFixed(6)).join(",");
  return `${ends}/${seedOf(c.map((v) => v.toFixed(6)).join(",")).toString(36)}`;
}

/** How far from a node its junction's side edge lies along `own` (0 where no other street meets). */
function sideEdge(graph: PlaceGraph, node: number, own: Segment): number {
  const ids = graph.nodes.get(node) ?? [];
  const isJunction = ids.length >= 3;
  if (!isJunction) return 0;
  // The widest of all the streets there, this one too, as main.ts's noStoppingAt judges the player.
  return Math.max(own.line.width, ...ids.map((id) => graph.segments[id].line.width)) / 2;
}

/** A stretch of road met going on from a place: it begins `start` m on, at `s0` along `seg`, and runs `way`. */
type Stretch = { seg: Segment; start: number; s0: number; way: 1 | -1 };

/**
 * The road on from (seg, s) the way `way` up to `reach` m, over the nodes where only two segments meet (a
 * street is cut into pieces by its data as much as by its junctions); and the junction it ends at, if
 * it comes to one within the reach.
 */
function roadOn(
  graph: PlaceGraph,
  seg: Segment,
  s: number,
  way: 1 | -1,
  reach: number,
): { stretches: Stretch[]; junction: { node: number; at: number; seg: Segment } | null } {
  const stretches: Stretch[] = [];
  let here: Stretch = { seg, start: 0, s0: s, way };
  // A loop of short pieces ends too: no more of them than metres.
  while (stretches.length <= reach) {
    stretches.push(here);
    const at = here.start + (here.way === 1 ? here.seg.length - here.s0 : here.s0);
    if (at > reach) break;
    const node = here.way === 1 ? here.seg.to : here.seg.from;
    const ids = graph.nodes.get(node) ?? [];
    const isJunction = ids.length >= 3;
    if (isJunction) return { stretches, junction: { node, at, seg: here.seg } };
    const nextId = ids.find((id) => id !== here.seg.id);
    if (nextId === undefined) break;
    const next = graph.segments[nextId];
    const isForward = next.from === node;
    here = { seg: next, start: at, s0: isForward ? 0 : next.length, way: isForward ? 1 : -1 };
  }
  return { stretches, junction: null };
}

type Crosswalks = ReadonlyMap<Segment, readonly number[]>;

/** Whether a crosswalk's middle lies within `keep` m of (seg, s) along the road, either way. */
function isCrosswalkWithin(
  graph: PlaceGraph,
  crosswalks: Crosswalks,
  seg: Segment,
  s: number,
  keep: number,
): boolean {
  if (crosswalks.size === 0) return false;
  return ([1, -1] as const).some((way) =>
    roadOn(graph, seg, s, way, keep).stretches.some(({ seg: on, start, s0, way: w }) =>
      (crosswalks.get(on) ?? []).some((c) => {
        const ahead = start + (c - s0) * w;
        return ahead >= -1e-6 && ahead < keep;
      }),
    ),
  );
}

/** Whether a junction's side edge lies within `keep` m of (seg, s) along the road, either way. */
function isJunctionWithin(graph: PlaceGraph, seg: Segment, s: number, keep: number): boolean {
  const widest = 20; // half a 40 m road: how far a side edge lies from its junction's node at most
  return ([1, -1] as const).some((way) => {
    const { junction } = roadOn(graph, seg, s, way, keep + widest);
    return junction !== null && junction.at < sideEdge(graph, junction.node, junction.seg) + keep;
  });
}

/**
 * Whether the road turns more than `angle` (rad) from its way at (seg, s) within `reach` m, either way: each
 * piece of it is looked at, however short. Why not its way every few metres: a jog of the centreline
 * (aside and straight on again within 2 m) fell between two looks, and a car stood across it.
 */
function isTurningWithin(graph: PlaceGraph, seg: Segment, s: number, reach: number, angle: number): boolean {
  const here = graph.sample(seg, s).dir.clone();
  const least = Math.cos(angle);
  return ([1, -1] as const).some((way) => {
    const { stretches } = roadOn(graph, seg, s, way, reach);
    return stretches.some(({ seg: on, start, s0, way: w }) => {
      const s1 = s0 + (reach - start) * w;
      const [low, high] = [Math.min(s0, s1), Math.max(s0, s1)];
      return on.pts.some((p, i) => {
        const isOutside = i === 0 || on.cum[i] <= low || on.cum[i - 1] >= high;
        if (isOutside) return false;
        const from = on.pts[i - 1];
        const length = Math.hypot(p.x - from.x, p.z - from.z);
        const isPoint = length < 0.01;
        if (isPoint) return false;
        const along = ((p.x - from.x) * here.x + (p.z - from.z) * here.z) / length;
        return along * w * way < least;
      });
    });
  });
}

/** Room a frontage place keeps beyond a junction's side edge (half a common row; a wider one that reaches the street is left out). */
const FRONTAGE_CORNER = 3;
/** Rows of two streets' places would meet nearer than this (m). */
const FRONTAGE_APART = 7.5;

export function planKerbside(graph: PlaceGraph, input: KerbsideInput = {}): KerbsidePlan {
  const steps = planKerbsideSteps(graph, input);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

export function* planKerbsideSteps(
  graph: PlaceGraph,
  input: KerbsideInput = {},
): Generator<void, KerbsidePlan> {
  const furniture = new PointGrid();
  for (const p of input.furniture ?? []) furniture.add(p);
  const hydrants = new PointGrid();
  for (const p of input.hydrants ?? []) hydrants.add(p);
  const crosswalks = new Map<Segment, number[]>();
  for (const { seg, s } of input.crosswalks ?? []) {
    const list = crosswalks.get(seg);
    if (list) list.push(s);
    else crosswalks.set(seg, [s]);
  }
  const skipped = Object.fromEntries(KERB_SKIPS.map((r) => [r, 0])) as Record<KerbSkip, number>;
  const found: FrontageSlot[] = [];
  const kerb: KerbSlot[] = [];
  for (const seg of graph.segments) {
    yield;
    if (!hasRoadside(seg.line)) continue;
    const isOverWater = seg.line.bridge === true || seg.line.tunnel === true;
    if (isOverWater) {
      skipped.bridge++;
      continue;
    }
    addFrontage(graph, seg, crosswalks, found);
    addKerb(graph, seg, crosswalks, { hydrants }, kerb, skipped);
  }
  yield;
  return { frontage: thinned(found), kerb, skipped, furniture };
}

/** Places every FRONTAGE_SPACING along both sides of a street, off its corners and crosswalks. */
function addFrontage(graph: PlaceGraph, seg: Segment, crosswalks: Crosswalks, into: FrontageSlot[]) {
  const spacing = FRONTAGE_SPACING.value;
  const fromEdge = sideEdge(graph, seg.from, seg);
  const toEdge = sideEdge(graph, seg.to, seg);
  const from = fromEdge > 0 ? fromEdge + FRONTAGE_CORNER : spacing / 2;
  const to = seg.length - (toEdge > 0 ? toEdge + FRONTAGE_CORNER : spacing / 2);
  const room = to - from;
  const count = Math.floor((room + lengthOnEarth(seg) - seg.length) / spacing) + 1;
  const hasNoPlace = room < 0 || count < 1;
  if (hasNoPlace) return;
  const start = from + Math.max(0, room - (count - 1) * spacing) / 2;
  const [lon, lat] = lineMiddle(seg.line);
  const isTidy = isArterial(seg.line) && inPoleFreeDistrict(lon, lat) !== null;
  const street = streetKey(seg);
  const out = new Vector3();
  for (let k = 0; k < count; k++) {
    const s = start + k * spacing;
    // A crosswalk is 4 m wide; nobody leaves a row of machines at its mouth.
    const isByCrosswalk = isCrosswalkWithin(graph, crosswalks, seg, s, 2 + FRONTAGE_CORNER);
    const isOnCorner = isJunctionWithin(graph, seg, s, FRONTAGE_CORNER - 1e-6);
    if (isByCrosswalk || isOnCorner) continue;
    const { pos, dir } = graph.sample(seg, s);
    for (const side of [1, -1] as const) {
      leftOf(dir, side, out);
      const key = `${street}:${k}:${side}`;
      const { withinM } = CORNER_VENDING.value;
      const isByCorner =
        (fromEdge > 0 && s - fromEdge < withinM) || (toEdge > 0 && seg.length - s - toEdge < withinM);
      into.push({
        key,
        seed: seedOf(key),
        seg,
        s,
        side,
        x: pos.x + (out.x * seg.line.width) / 2,
        z: pos.z + (out.z * seg.line.width) / 2,
        ox: out.x,
        oz: out.z,
        ax: dir.x,
        az: dir.z,
        isByCorner,
        isTidy,
      });
    }
  }
}

/**
 * Of places of different streets too near each other, the one with the lowest seed stays. Each is
 * judged against all the others, not against those kept so far: the result does not depend on the order
 * the streets come in (which changes with the tiles loaded).
 */
function thinned(slots: FrontageSlot[]): FrontageSlot[] {
  const grid = new PointGrid();
  for (const slot of slots) grid.add(slot);
  return slots.filter((slot) =>
    (grid.within(slot.x, slot.z, FRONTAGE_APART) as FrontageSlot[]).every(
      (other) =>
        other.seg === slot.seg ||
        slot.seed < other.seed ||
        (slot.seed === other.seed && slot.key < other.key),
    ),
  );
}

/** Where the middle of the nearest lane's traffic leaves off: a kerb car's right side stays outside it. */
export function laneClearOf(seg: Segment): number {
  const { halfWidth, gap } = LANE_CLEAR.value;
  return laneCentreOffset(seg, 0) + halfWidth + gap;
}

/**
 * Where the road's left edge is taken to be for a parked car (m from the centreline): the 幅員's, less the
 * pavement the section takes off a wide one (streetRoom, PAVED_FROM) where PLATEAU's is not known.
 */
export function roadsideEdge(seg: Segment): number {
  const { room } = streetRoom(seg.line.width, seg.oneway);
  return Math.min(seg.line.width, Math.max(room, carriagewayWidth(seg))) / 2;
}

/** The larger car that fits between the lane's traffic and `edge` (m left of the centreline), if any. */
export function kerbCarFor(seg: Segment, edge: number, wantsSedan: boolean): "kei" | "sedan" | null {
  const inner = laneClearOf(seg);
  const fits = (kind: "kei" | "sedan") => {
    const right = edge - KERB_CAR.value.edge - KERBSIDE_SPEC[kind].width;
    // 第45条第2項, measured over the 車道 alone: what the 幅員 has beyond it may be pavement.
    const roomRight = right + carriagewayWidth(seg) / 2;
    return right >= inner - 1e-9 && roomRight >= ROOM_ON_THE_RIGHT.value;
  };
  if (wantsSedan && fits("sedan")) return "sedan";
  return fits("kei") ? "kei" : null;
}

type Grids = { hydrants: PointGrid };

function addKerb(
  graph: PlaceGraph,
  seg: Segment,
  crosswalks: Crosswalks,
  grids: Grids,
  into: KerbSlot[],
  skipped: Record<KerbSkip, number>,
) {
  const edge = roadsideEdge(seg);
  const { spacing, allowed, elsewhere } = KERB_CAR.value;
  const count = Math.floor(lengthOnEarth(seg) / spacing);
  if (count < 1) return;
  const isNarrow = kerbCarFor(seg, edge, false) === null;
  if (isNarrow) {
    skipped.narrow += count;
    return;
  }
  // The signs' bans whatever the hour: a car left standing does not go when the ban begins. A street
  // one-way for part of the day has its lanes elsewhere for the rest; a closed one takes no car.
  const isBanned =
    seg.rules.some((r) => NO_PARKING_CODES.value.includes(r.code)) ||
    seg.closures.length > 0 ||
    (seg.onewayRule !== null && !isAllDay(seg.onewayRule.time));
  if (isBanned) {
    skipped.banned += count;
    return;
  }
  const isAllowed = seg.rules.some((r) => PARKING_ALLOWED_CODES.value.includes(r.code));
  const street = streetKey(seg);
  const start = (seg.length - (count - 1) * spacing) / 2;
  const at = new Vector3();
  const left = new Vector3();
  // 左側端: both sides of a two-way street, the left of the way it runs on a one-way one.
  const sides = seg.oneway === 0 ? ([1, -1] as const) : ([seg.oneway] as const);
  for (let k = 0; k < count; k++) {
    const s = start + k * spacing;
    for (const side of sides) {
      const key = `${street}:kerb${k}:${side}`;
      const seed = seedOf(key);
      const isWanted = draw(seed, 1) < (isAllowed ? allowed : elsewhere);
      if (!isWanted) continue;
      const kind = kerbCarFor(seg, edge, draw(seed, 2) < 0.6);
      if (!kind) continue;
      const { pos, dir } = graph.sample(seg, s);
      const reach = KERBSIDE_SPEC[kind].length / 2;
      at.copy(pos).add(leftOf(dir, side * (edge - KERBSIDE_SPEC[kind].width / 2), left));
      const reason = ((): KerbSkip | null => {
        if (isJunctionWithin(graph, seg, s, KERB_CAR_CORNER.value + reach)) return "corner";
        // A まがりかど (第44条第1項第2号, 5 m) is within this reach too, and turns far more.
        if (isTurningWithin(graph, seg, s, 8 + reach, KERB_STRAIGHT.value)) return "bend";
        // A crosswalk is 4 m wide: its sides are 2 m either way of its middle.
        const keep = 2 + NO_STOPPING_NEAR.value.crosswalk + reach;
        if (isCrosswalkWithin(graph, crosswalks, seg, s, keep)) return "crosswalk";
        if (grids.hydrants.near(at.x, at.z, NO_PARKING_HYDRANT.value + reach)) return "hydrant";
        const isOnOther = [-reach, 0, reach].some(
          (d) =>
            graph.carriagewaysAt(new Vector3(at.x + dir.x * d, 0, at.z + dir.z * d), 0.3, seg).length > 0,
        );
        return isOnOther ? "corner" : null;
      })();
      if (reason) {
        skipped[reason]++;
        continue;
      }
      into.push({
        key,
        seed,
        seg,
        s,
        side,
        hx: dir.x * side,
        hz: dir.z * side,
        kind,
        inner: laneClearOf(seg),
      });
    }
  }
}

// ---------- what stands at a place ----------

/** A wall `d` m away; `front` null where the building is a landmark's, whose fronts are its own. */
export type Wall = { d: number; front: Frontage | null };

/** What a place asks of the streamed world round it. */
export type KerbWorld = {
  /** The first building from (x, z) along (dx, dz) within `reach`: how far, and what it is. */
  wall(x: number, z: number, dx: number, dz: number, reach: number): Wall | null;
  isPaving(x: number, z: number): boolean;
  /**
   * On a road as PLATEAU has it (its carriageways and junctions, and LOD1's whole roads, pavements
   * included): wider than the GSI 幅員 on about a third of the places, and drawn as asphalt.
   */
  isRoad(x: number, z: number): boolean;
  /** Ground with nothing built over it. */
  isOpen(x: number, z: number): boolean;
  /**
   * The walkers' line along the pavement of this side of a street (pavementWalk), or null where none is
   * mapped. A street's one answer, so the world may keep it.
   */
  pavementWalk(seg: Segment, side: 1 | -1): number | null;
  /** Whether a bus stop's post stands within `reach` of (x, z). */
  isByBusStop(x: number, z: number, reach: number): boolean;
};

/** Why nothing stands at a place. */
export type FitNone = "noWall" | "farWall" | "notDrawn" | "noRoom" | "blocked" | "busStop" | "walkers";
export type Fit = { items: KerbItem[] } | { none: FitNone };

type Size = { width: number; length: number };
/** An item's box on the ground. */
export function sizeOf(kind: KerbKind): Size {
  if (kind === "vending" || kind === "bin") {
    const { width, depth } = KERBSIDE_SPEC[kind];
    return { width, length: depth };
  }
  const { width, length } = KERBSIDE_SPEC[kind === "bike" ? "bicycle" : kind];
  return { width, length };
}

/** The corners and the side middles of an item's box. */
export function outline(item: KerbItem): Array<{ x: number; z: number }> {
  const { width, length } = sizeOf(item.kind);
  const sin = Math.sin(item.yaw);
  const cos = Math.cos(item.yaw);
  const at = (u: number, v: number) => ({
    x: item.x + cos * u * (width / 2) + sin * v * (length / 2),
    z: item.z - sin * u * (width / 2) + cos * v * (length / 2),
  });
  return [at(-1, -1), at(0, -1), at(1, -1), at(1, 0), at(1, 1), at(0, 1), at(-1, 1), at(-1, 0)];
}

/** How far a point is outside an item's box (0 inside). */
export function distanceTo(item: KerbItem, x: number, z: number): number {
  const { width, length } = sizeOf(item.kind);
  const dx = x - item.x;
  const dz = z - item.z;
  const sin = Math.sin(item.yaw);
  const cos = Math.cos(item.yaw);
  const u = Math.abs(dx * cos - dz * sin) - width / 2;
  const v = Math.abs(dx * sin + dz * cos) - length / 2;
  return Math.hypot(Math.max(0, u), Math.max(0, v));
}

/** Whether two items' boxes meet (each one's corners and side middles against the other). */
export function overlap(a: KerbItem, b: KerbItem): boolean {
  const isFar = Math.hypot(a.x - b.x, a.z - b.z) > 5;
  if (isFar) return false;
  return (
    outline(a).some((p) => distanceTo(b, p.x, p.z) === 0) ||
    outline(b).some((p) => distanceTo(a, p.x, p.z) === 0)
  );
}

/** Streets narrower than this have no walkers beside them (sidewalks.ts NARROW: they keep to its edge inside). */
const WALKED_BESIDE_FROM = 5.5;

/**
 * The walkers' line beside a street (m from the centreline), where PLATEAU's pavement has it: what
 * SidewalkNetwork.pavementLateral finds, by the same three stations and steps (the test holds the two
 * together). Why a copy: sidewalks.ts keeps it private and keeps what it first answered for a street,
 * so asking the network before the pavements are there would move the walkers.
 */
export function pavementWalk(
  graph: Pick<RoadGraph, "sample">,
  isPaving: (x: number, z: number) => boolean,
  seg: Segment,
  side: 1 | -1,
): number | null {
  const stations = [0.25, 0.5, 0.75].map((t) => graph.sample(seg, seg.length * t));
  const out = new Vector3();
  let start: number | null = null;
  for (let l = 1; l <= seg.line.width / 2 + 8; l += 0.5) {
    // Added up as SidewalkNetwork.point does: a kerb on a step of the scan must fall on the same side.
    const hits = stations.filter(({ pos, dir }) => {
      out.copy(pos).add(leftOf(dir, side * l));
      return isPaving(out.x, out.z);
    }).length;
    const isPaved = hits >= 2;
    if (isPaved) start ??= l;
    const isEnd = start !== null && (!isPaved || l - start >= 3);
    if (isEnd) return start! + Math.min(1.2, (l - start!) / 2);
  }
  return null;
}

/**
 * Where along the way out from the centreline (m) things may begin at a place: outside the road, the
 * road PLATEAU has where it is wider, the walkers' line (pavementWalk; without a pavement the farthest SidewalkNetwork.besideCarriageway tries)
 * and, for what may not stand on a pavement, the pavement at this place.
 */
export function beginsAt(slot: FrontageSlot, world: KerbWorld, maySitOnPaving: boolean): number {
  const { seg, side } = slot;
  const half = seg.line.width / 2;
  const { half: band, beside } = WALKING_BAND.value;
  const road = half + FRONTAGE_GAP.value.road;
  const isWalkedBeside = seg.line.width >= WALKED_BESIDE_FROM;
  const walked = isWalkedBeside ? (world.pavementWalk(seg, side) ?? half + beside) + band : road;
  const isPavedAt = (l: number) =>
    world.isPaving(slot.x + slot.ox * (l - half), slot.z + slot.oz * (l - half));
  // From near the carriageway's edge: an island in the middle of the road is paving too.
  const from = Math.max(1, carriagewayWidth(seg) / 2 - 1.5);
  let kerb: number | null = null;
  let end: number | null = null;
  for (let l = from; l <= half + 8 && end === null; l += 0.25) {
    const isPaved = isPavedAt(l);
    if (isPaved) kerb ??= l;
    else if (kerb !== null) end = l;
  }
  let beyond = Math.max(road, walked);
  const isRoadAt = (l: number) => world.isRoad(slot.x + slot.ox * (l - half), slot.z + slot.oz * (l - half));
  const isBlocked = (l: number) => isRoadAt(l) && !(maySitOnPaving && isPavedAt(l));
  while (beyond < half + 8 && isBlocked(beyond)) beyond += 0.1;
  if (kerb === null) return beyond;
  if (maySitOnPaving) return Math.max(beyond, kerb + PAVEMENT_CLEAR.value);
  return Math.max(beyond, (end ?? half + 8) + FRONTAGE_GAP.value.road);
}

/** Which kind is tried at a place before `front`: at most one. */
export function kindAt(
  slot: Pick<FrontageSlot, "seed" | "isByCorner" | "isTidy">,
  front: Frontage,
): FrontageKind | null {
  const share = FRONTAGE_SHARE.value[front];
  const tidy = slot.isTidy ? TIDY_DISTRICT_FACTOR.value : 1;
  const isHome = front === "house" || front === "flats";
  const corner = slot.isByCorner && isHome ? CORNER_VENDING.value.factor : 1;
  const chances: Array<[FrontageKind, number]> = [
    ["vending", share.vending * tidy * corner],
    ["bikes", share.bikes * tidy],
    ["car", share.car],
  ];
  let left = draw(slot.seed, 3);
  for (const [kind, chance] of chances) {
    if (left < chance) return kind;
    left -= chance;
  }
  return null;
}

function pickCount(weights: readonly number[], r: number): number {
  let left = r;
  for (const [i, w] of weights.entries()) {
    if (left < w) return i + 1;
    left -= w;
  }
  return weights.length;
}

/** An item in the row's own frame: `u` along the wall, `v` out from the wall to the street, `turn` from facing the street. */
type Laid = { kind: KerbKind; u: number; v: number; turn: number; look: number };

/** What stands before a wall with `free` m between it and where things may begin. */
export function layOut(
  kind: FrontageKind,
  seed: number,
  free: number,
): { width: number; laid: Laid[] } | null {
  const gap = FRONTAGE_GAP.value.wall;
  const r = (n: number) => draw(seed, 10 + n);
  if (kind === "vending") {
    const { width, depth } = KERBSIDE_SPEC.vending;
    if (free < depth + gap) return null;
    const count = pickCount(VENDING_ROW.value, r(0));
    const hasBin = r(1) < 0.65;
    const pitch = width + 0.03;
    const bin = KERBSIDE_SPEC.bin;
    const total = count * pitch + (hasBin ? bin.width + 0.06 : 0);
    const laid: Laid[] = Array.from({ length: count }, (_, i) => ({
      kind: "vending" as const,
      u: -total / 2 + pitch * (i + 0.5),
      v: gap + depth / 2,
      turn: 0,
      look: r(20 + i),
    }));
    if (hasBin)
      laid.push({ kind: "bin", u: total / 2 - bin.width / 2, v: gap + bin.depth / 2, turn: 0, look: r(30) });
    return { width: total, laid };
  }
  if (kind === "bikes") {
    const { width, length } = KERBSIDE_SPEC.bicycle;
    const { min, max, pitch, stray } = BIKE_ROW.value;
    const count = min + Math.floor(r(0) * (max - min + 1));
    const nose = r(1) < 0.75 ? Math.PI : 0;
    const spread = Math.sin(stray) * (length / 2);
    const row = (angle: number) => {
      const depth = length * Math.cos(angle) + width * Math.sin(angle) + spread;
      if (free < depth + gap) return null;
      const step = pitch / Math.cos(angle);
      const total = (count - 1) * step + length * Math.sin(angle) + width * Math.cos(angle) + spread * 2;
      const laid = Array.from({ length: count }, (_, i) => ({
        kind: "bike" as const,
        u: (i - (count - 1) / 2) * step,
        v: gap + depth / 2,
        turn: nose + angle + (r(40 + i) * 2 - 1) * stray,
        look: r(60 + i),
      }));
      return { width: total, laid };
    };
    const across = row(0) ?? row(Math.PI / 4);
    if (across) return across;
    if (free < width + gap) return null;
    // Along the wall, one behind the other: no more than two.
    const laid = [-1, 1].map((i) => ({
      kind: "bike" as const,
      u: (i * (length + 0.15)) / 2,
      v: gap + width / 2,
      turn: Math.PI / 2,
      look: r(60 + i),
    }));
    return { width: 2 * length + 0.15, laid };
  }
  const wants = r(0) < 0.5 ? (["sedan", "kei"] as const) : (["kei", "sedan"] as const);
  const isAcross = r(1) < 0.75;
  const margin = 0.25;
  if (isAcross)
    for (const car of wants) {
      const { width, length } = KERBSIDE_SPEC[car];
      if (free < length + margin) continue;
      // Nose to the street more often than not (前向き発進), a little nearer or further from the wall.
      const turn = r(2) < 0.6 ? 0 : Math.PI;
      const v = margin + length / 2 + r(3) * Math.min(0.6, free - length - margin);
      return { width, laid: [{ kind: car, u: 0, v, turn, look: r(4) }] };
    }
  for (const car of wants) {
    const { width, length } = KERBSIDE_SPEC[car];
    if (free < width + margin) continue;
    const turn = r(2) < 0.5 ? Math.PI / 2 : -Math.PI / 2;
    return { width: length, laid: [{ kind: car, u: 0, v: margin + width / 2, turn, look: r(4) }] };
  }
  return null;
}

/** Least distance from an item's box to a post's middle (a pole's radius, 0.17 m, and a little). */
const POST_CLEAR = 0.2;

export function fitFrontage(
  slot: FrontageSlot,
  world: KerbWorld,
  graph: PlaceGraph,
  furniture: PointGrid,
): Fit {
  const reach = FRONTAGE_REACH.value;
  const at = (u: number) =>
    world.wall(slot.x + slot.ax * u, slot.z + slot.az * u, slot.ox, slot.oz, reach + 1);
  const middle = at(0);
  if (!middle) return { none: "noWall" };
  if (middle.d > reach) return { none: "farWall" };
  const kind = middle.front && kindAt(slot, middle.front);
  if (!kind) return { none: "notDrawn" };
  const half = slot.seg.line.width / 2;
  const begins = beginsAt(slot, world, kind === "bikes") - half;
  const placed = layAlong(kind, slot.seed, at, middle.d, begins);
  if (!placed) return { none: "noRoom" };
  const { laid, base, angle, wallOut } = placed;
  // Along the wall and out of it, towards the street.
  const tx = slot.ax * Math.cos(angle) + slot.ox * Math.sin(angle);
  const tz = slot.az * Math.cos(angle) + slot.oz * Math.sin(angle);
  const nx = slot.ax * Math.sin(angle) - slot.ox * Math.cos(angle);
  const nz = slot.az * Math.sin(angle) - slot.oz * Math.cos(angle);
  const wallX = slot.x + slot.ox * base;
  const wallZ = slot.z + slot.oz * base;
  const facing = Math.atan2(nx, nz);
  const items = laid.map(({ kind: k, u, v, turn, look }) => ({
    kind: k,
    x: wallX + tx * u + nx * v,
    z: wallZ + tz * u + nz * v,
    yaw: facing + turn,
    look,
  }));
  const isClear = items.every(
    (item) =>
      isInFrontOf(item, slot, wallOut) && isFrontageClear(item, slot, begins, world, graph, furniture),
  );
  return isClear ? { items } : { none: "blocked" };
}

/** How far apart the wall behind a row is measured (m). */
const WALL_STEP = 0.5;

/**
 * The row laid before the wall as it runs behind the whole of it: measured every WALL_STEP over the row's
 * width, laid against the line through it where it is straight and against its nearest point where
 * it is not, and measured again where that left less depth and so a longer row. Null: no room, or (for
 * what leans on a wall) no wall behind part of it.
 */
function layAlong(
  kind: FrontageKind,
  seed: number,
  at: (u: number) => Wall | null,
  middle: number,
  begins: number,
): { laid: Laid[]; base: number; angle: number; wallOut: (u: number) => number } | null {
  let row = layOut(kind, seed, middle - begins);
  // Each turn the row may only grow (less depth, a flatter angle): three shapes at most.
  for (let turn = 0; row && turn < 3; turn++) {
    const { width } = row;
    const count = Math.max(2, Math.ceil(width / WALL_STEP));
    const outs = Array.from({ length: count + 1 }, (_, i) => at(width * (i / count - 0.5))?.d ?? Infinity);
    const nearest = Math.min(...outs);
    // Machines and bicycles lean on a wall: not over an alley's mouth, nor a step of the wall.
    const isBroken = kind !== "car" && outs.some((d) => d > nearest + 1.2);
    if (isBroken) return null;
    const slope = (outs[count] - outs[0]) / width;
    const centre = (outs[0] + outs[count]) / 2;
    const isStraight =
      Math.abs(slope) < 0.35 &&
      outs.every((d, i) => Math.abs(d - (centre + slope * width * (i / count - 0.5))) < 0.1);
    const angle = isStraight ? Math.atan(slope) : 0;
    const base = isStraight ? centre : nearest;
    // The row's lean takes room at its near end.
    const fitted = layOut(kind, seed, base - begins - Math.abs(Math.sin(angle)) * (width / 2));
    if (!fitted) return null;
    const isMeasured = fitted.width <= width + 1e-6;
    if (isMeasured) {
      const wallOut = (u: number) => {
        // A thing square to a slanted wall reaches aside of its row: what stands there is asked for.
        const isBeyond = Math.abs(u) > width / 2 + 0.01;
        if (isBeyond) return at(u)?.d ?? Infinity;
        const i = Math.min(count - 1, Math.max(0, Math.floor((u / width + 0.5) * count)));
        const isOpening = !Number.isFinite(outs[i] + outs[i + 1]);
        if (isOpening) return Math.min(outs[i], outs[i + 1]);
        const t = Math.min(1, Math.max(0, (u / width + 0.5) * count - i));
        return outs[i] + (outs[i + 1] - outs[i]) * t;
      };
      return { laid: fitted.laid, base, angle, wallOut };
    }
    row = fitted;
  }
  return null;
}

/** Whether every point of an item's box is on the street's side of the wall measured behind its row. */
function isInFrontOf(item: KerbItem, slot: FrontageSlot, wallOut: (u: number) => number): boolean {
  return outline(item).every((p) => {
    const u = (p.x - slot.x) * slot.ax + (p.z - slot.z) * slot.az;
    const out = (p.x - slot.x) * slot.ox + (p.z - slot.z) * slot.oz;
    return out <= wallOut(u) + 0.01;
  });
}

/** Judged on the item as it stands, whatever laid it: off every road and walking line, on open ground. */
function isFrontageClear(
  item: KerbItem,
  slot: FrontageSlot,
  begins: number,
  world: KerbWorld,
  graph: PlaceGraph,
  furniture: PointGrid,
): boolean {
  const point = new Vector3();
  const mayPave = item.kind === "bike";
  for (const p of outline(item)) {
    const out = (p.x - slot.x) * slot.ox + (p.z - slot.z) * slot.oz;
    if (out < begins - 0.05) return false;
    if (graph.carriagewaysAt(point.set(p.x, 0, p.z), 0.02).length > 0) return false;
    const isPaved = world.isPaving(p.x, p.z);
    const isOnRoad = isPaved ? !mayPave : world.isRoad(p.x, p.z);
    if (isOnRoad) return false;
  }
  if (!world.isOpen(item.x, item.z)) return false;
  return isOffPosts(item, furniture);
}

function isOffPosts(item: KerbItem, furniture: PointGrid): boolean {
  return furniture.within(item.x, item.z, 3).every((post) => distanceTo(item, post.x, post.z) >= POST_CLEAR);
}

/**
 * Whether the walkers of this side keep to the carriageway's own edge, where the car would stand: what
 * SidewalkNetwork.besideCarriageway falls back to where the nearest line beside the road is built on at
 * any of the three points it looks at.
 */
function walksOnRoad(slot: KerbSlot, world: KerbWorld, graph: PlaceGraph): boolean {
  const half = slot.seg.line.width / 2;
  const out = new Vector3();
  return [0.25, 0.5, 0.75].some((t) => {
    const { pos, dir } = graph.sample(slot.seg, slot.seg.length * t);
    leftOf(dir, slot.side * (half + 0.6), out);
    return !world.isOpen(pos.x + out.x, pos.z + out.z);
  });
}

/** The car of a kerb place, against the pavement's kerb where one is mapped, else the road's edge (roadsideEdge). */
export function fitKerb(slot: KerbSlot, world: KerbWorld, graph: PlaceGraph, furniture: PointGrid): Fit {
  const { width, length } = KERBSIDE_SPEC[slot.kind];
  const half = slot.seg.line.width / 2;
  const out = new Vector3();
  const { pos, dir } = graph.sample(slot.seg, slot.s);
  leftOf(dir, slot.side, out);
  const keep = KERB_CAR_BUS_STOP.value + length / 2;
  if (world.isByBusStop(pos.x + out.x * half, pos.z + out.z * half, keep)) return { none: "busStop" };
  if (walksOnRoad(slot, world, graph)) return { none: "walkers" };
  let edge = roadsideEdge(slot.seg);
  for (const d of [-length / 2, 0, length / 2]) {
    const here = graph.sample(slot.seg, slot.s + d);
    leftOf(here.dir, slot.side, out);
    for (let l = slot.inner; l < edge; l += 0.1)
      // The kerb lies within the step before the first paved point.
      if (world.isPaving(here.pos.x + out.x * l, here.pos.z + out.z * l)) edge = l - 0.1;
  }
  const lateral = edge - KERB_CAR.value.edge - width / 2;
  const hasRoom = lateral - width / 2 >= slot.inner - 1e-9;
  if (!hasRoom) return { none: "noRoom" };
  leftOf(dir, slot.side, out);
  const item: KerbItem = {
    kind: slot.kind,
    x: pos.x + out.x * lateral,
    z: pos.z + out.z * lateral,
    yaw: Math.atan2(slot.hx, slot.hz),
    look: draw(slot.seed, 4),
  };
  const isOffPaving = outline(item).every((p) => !world.isPaving(p.x, p.z));
  const isClear = isOffPaving && world.isOpen(item.x, item.z) && isOffPosts(item, furniture);
  return isClear ? { items: [item] } : { none: "blocked" };
}
