import { Vector3 } from "../gpu";
import {
  NO_PARKING_CODES,
  NO_PARKING_HYDRANT,
  NO_STOPPING_NEAR,
  NO_STOPPING_LEVEL_CROSSING,
  ROOM_ON_THE_RIGHT,
} from "../law/parkingStandards";
import { PAVEMENT_LEFT } from "../law/bicycleParkingStandards";
import { AWNING_OVER_ROAD, OCCUPANCY_APART } from "../law/roadOccupancyStandards";
import { isAllDay } from "../time/ruleTime";
import {
  BIKE_RACK,
  BIKE_ROW,
  CORNER_VENDING,
  FENCE,
  FRONTAGE_GAP,
  FRONTAGE_REACH,
  FRONTAGE_SHARE,
  FRONTAGE_SPACING,
  GOODS_SHARE,
  KERB_CAR,
  KERB_CAR_BUS_STOP,
  KERB_CAR_CORNER,
  KERB_STRAIGHT,
  LANE_CLEAR,
  MAP_BOARDS,
  MIRROR_AIM,
  MIRROR_FACES,
  MIRROR_RULE,
  MIRROR_SITE,
  NOBORI_ROW,
  PARKING_ALLOWED_CODES,
  PAVEMENT_CLEAR,
  PLANT_ROW,
  ROADWORKS_CORNER,
  ROADWORKS_EVERY,
  SMALL_CORNER,
  SMALL_SHARE,
  STATION_NEAR,
  STATION_TRIES,
  STORE_WALL,
  STORE_WIDTH,
  STOREFRONT_SHARE,
  TAXI_STAND,
  TIDY_DISTRICT_FACTOR,
  VENDING_ROW,
  WALKING_BAND,
  WIDE_ROAD,
  type Frontage,
  type FrontageKind,
  type SmallKind,
} from "./kerbsideAssumptions";
import { KERBSIDE_SPEC } from "./kerbsideSpec";
import { carriagewayWidth, laneCentreOffset, streetRoom } from "./laneChange";
import { hasRoadside } from "./roadClass";
import { leftOf, type RoadGraph, type Segment } from "./roads";
import { isMainRoad } from "./sidewalkPlan";
import { PointGrid, inPoleFreeDistrict, isArterial, lineMiddle, type Obstacle } from "./utilityPoles";

/**
 * Where the vending machines, the rows of parked bicycles and the parked cars of the kerbside stand; the
 * small things before the buildings (pots, 室外機, ゴミ集積所, のぼり, 立て看板, postboxes); the 日よけ, the
 * shutters and the goods of shops; the fences and the roadworks of wide roads; the bicycle racks, the タクシーのりば
 * and the 周辺案内図 round the stations; and the カーブミラー of narrow junctions. Pure (tests/kerbside.test.ts); kerbside.ts draws them. Two steps:
 *
 * 1. planKerbsideSteps, once a road network: the places along the streets (`FrontageSlot`s beside the
 *    road, main and `minor` between them, `StoreSlot`s on the walls of the main ones, `KerbSlot`s on the
 *    carriageway, `FenceSlot`s along a wide road's kerb, `RackSlot`s and `StationSlot`s on the pavements round a
 *    station, `MirrorSlot`s across a narrow street's mouth), from the graph, the regulations, the junctions' control and the street furniture.
 * 2. fitFrontage / fitStore / fitKerb / fitFence / fitRack / fitStation / fitMirror, once a place is near the camera: what stands there, from the wall behind
 *    it and the pavement, which stream in after the graph. Pure in what it asks of `KerbWorld`, so
 *    fitting a place again gives the same things.
 *
 * Why most cars stand off the road, between its edge and the houses: 第45条第2項 wants 3.5 m left on a
 * parked car's right, which no 4.25 m street (the GSI class of most of Tokyo's streets) has, posted or
 * not. The carriageway's own (KerbSlot) are left to the few streets with the room and no ban.
 */

export type KerbKind =
  | "vending"
  | "bin"
  | "bike"
  | "kei"
  | "sedan"
  | "pot"
  | "planter"
  | "aircon"
  | "garbageNet"
  | "garbageBox"
  | "noboriA"
  | "noboriB"
  | "standBoard"
  | "postbox"
  | "awningRed"
  | "awningGreen"
  | "awningPlain"
  | "shutter"
  | "goodsFruit"
  | "goodsWagon"
  | "fence"
  | "roadworks"
  | "bikeRack"
  | "taxiSign"
  | "mapBoard"
  | "mirrorPole"
  | "mirrorFace";
export type KerbItem = {
  kind: KerbKind;
  /** The middle of its box on the ground, and its heading (its +Z is (sin yaw, cos yaw)). */
  x: number;
  z: number;
  yaw: number;
  /** In [0, 1), for its colour and its lit window. */
  look: number;
  /** A mirror's: where it hangs from (x, z), its pole, whose ground it stands by (m in the plane). */
  hang?: { x: number; z: number };
  /** A mirror's: how far its face leans down from level (rad), about its own middle. */
  tilt?: number;
  /** An awning's or a shutter's: how wide this one is (m), where its model is KERBSIDE_SPEC's width. */
  wide?: number;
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
  /** Between two main places: only small things (SMALL_SHARE), which make way for the main places' (kerbside.ts). */
  minor: boolean;
  /** A minor one's: the main place before it draws a closed shutter, and the two are one shop: no のぼり, no 立て看板. */
  shut?: boolean;
  /** Within STATION_NEAR of a station. */
  isByStation?: boolean;
};

/**
 * What hangs on the wall of a main place whose first storey is a shop (STOREFRONT_SHARE), or the goods under
 * its awning: a place of its own, so the main place's things stand as they did without it. The goods are one more
 * place: they stand on the ground and may have to make way, the awning over them not.
 */
export type StoreSlot = {
  key: string;
  seed: number;
  kind: "awning" | "shutter" | "goods";
  at: FrontageSlot;
};

/**
 * A カーブミラー across the crossed street from a narrow street's mouth (MIRROR_RULE): the pole's first
 * choice and the way along the crossed street's edge it may slide (MIRROR_SITE), and each mirror's
 * heading (its face looks along (sin, cos)), turned to show the driver in the mouth one arm of the crossed street.
 */
export type MirrorSlot = {
  key: string;
  seed: number;
  x: number;
  z: number;
  ax: number;
  az: number;
  /** Away from the junction, square to the crossed street: the pole may come nearer its edge along it (MIRROR_SITE.edges). */
  bx: number;
  bz: number;
  faces: number[];
  /** Each mirror's downward lean (rad), as `faces` (mirrorAim). */
  tilts: number[];
  /** Why it is there: the stem has a 一時停止, is the stem of a T, or neither. */
  why: "stop" | "tee" | "other";
};

/** Some panels in a row of a 歩行者用の柵 (FENCE) along one side of a wide road: each stands or not on its own. */
export type FenceSlot = {
  key: string;
  seed: number;
  seg: Segment;
  side: 1 | -1;
  /** Where along the street each panel's middle is (m). */
  panels: number[];
};

/** A place on the pavement beside a street, (seg, s) across from it. */
export type PavementSpot = { seg: Segment; s: number; side: 1 | -1 };

/** A rack of bicycles on a pavement near a station (BIKE_RACK). */
export type RackSlot = PavementSpot & { key: string; seed: number };

/**
 * A station's タクシーのりば or one of its 周辺案内図: `spots` are the pavements it may stand on, the nearest to the
 * station's point first (STATION_TRIES). It stands at the first that has the room.
 */
export type StationSlot = {
  key: string;
  seed: number;
  kind: "taxiSign" | "mapBoard";
  x: number;
  z: number;
  spots: PavementSpot[];
};

/** A place on the carriageway at its left edge, for a car or a roadworks, facing (hx, hz) with the traffic. */
export type KerbSlot = {
  key: string;
  seed: number;
  seg: Segment;
  s: number;
  side: 1 | -1;
  hx: number;
  hz: number;
  kind: "kei" | "sedan" | "roadworks";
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
  stores: StoreSlot[];
  kerb: KerbSlot[];
  /** Roadworks (ROADWORKS_EVERY), where a car could stand but for the signs' bans. */
  works: KerbSlot[];
  fences: FenceSlot[];
  racks: RackSlot[];
  stations: StationSlot[];
  mirrors: MirrorSlot[];
  /** Places along the carriageway no car may take, by the first reason. */
  skipped: Record<KerbSkip, number>;
  furniture: PointGrid;
  hydrants: PointGrid;
};

export type KerbsideInput = {
  /** Sign posts, signal poles, lamps, utility poles: nothing stands on them. */
  furniture?: readonly Obstacle[];
  hydrants?: readonly Obstacle[];
  crosswalks?: ReadonlyArray<{ seg: Segment; s: number }>;
  /** The 踏切 (levelCrossingPlace.ts): the middle along its segment and half its length; no car stands near (第44条第1項第6号). */
  levelCrossings?: ReadonlyArray<{ seg: Segment; s: number; half: number }>;
  /** The junctions' approaches (TrafficControl): a signal's junction has no mirror; a 一時停止 makes one likelier. */
  junctions?: ReadonlyArray<{ seg: Segment; dir: 1 | -1; kind: "signal" | "stop" | "rail" }>;
  /** The railway stations' points, with their places on the earth (destinations.json). */
  stations?: ReadonlyArray<StationPoint>;
};

/** `name`: its coordinates on the earth, the same whatever the local frame. */
export type StationPoint = Obstacle & { name: string };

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
/** Whether a 踏切 or its NO_STOPPING_LEVEL_CROSSING either side is within `reach` of (seg, s), along the road. */
function isLevelCrossingWithin(
  graph: PlaceGraph,
  crossings: Grids["levelCrossings"],
  seg: Segment,
  s: number,
  reach: number,
): boolean {
  if (crossings.size === 0) return false;
  const most =
    Math.max(...[...crossings.values()].flat().map((c) => c.half)) + NO_STOPPING_LEVEL_CROSSING.value + reach;
  return ([1, -1] as const).some((way) =>
    roadOn(graph, seg, s, way, most).stretches.some(({ seg: on, start, s0, way: w }) =>
      (crossings.get(on) ?? []).some((c) => {
        const ahead = start + (c.s - s0) * w;
        return (
          ahead >= -(c.half + NO_STOPPING_LEVEL_CROSSING.value + reach) &&
          ahead < c.half + NO_STOPPING_LEVEL_CROSSING.value + reach
        );
      }),
    ),
  );
}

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

/** Whether a junction's side edge lies within `keep` m of (seg, s) along the road, either way (or `ways` alone). */
function isJunctionWithin(
  graph: PlaceGraph,
  seg: Segment,
  s: number,
  keep: number,
  ways: ReadonlyArray<1 | -1> = [1, -1],
): boolean {
  const widest = 20; // half a 40 m road: how far a side edge lies from its junction's node at most
  return ways.some((way) => {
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
  const levelCrossings = new Map<Segment, Array<{ s: number; half: number }>>();
  for (const c of input.levelCrossings ?? []) {
    const list = levelCrossings.get(c.seg) ?? [];
    list.push({ s: c.s, half: c.half });
    levelCrossings.set(c.seg, list);
  }
  const skipped = Object.fromEntries(KERB_SKIPS.map((r) => [r, 0])) as Record<KerbSkip, number>;
  const found: FrontageSlot[] = [];
  const small: FrontageSlot[] = [];
  const kerb: KerbSlot[] = [];
  const works: KerbSlot[] = [];
  const fences: FenceSlot[] = [];
  const signalled = signalledNodes(input.junctions ?? []);
  const stations = input.stations ?? [];
  const racks: RackSlot[] = [];
  for (const seg of graph.segments) {
    yield;
    if (!hasRoadside(seg.line)) continue;
    const isOverWater = seg.line.bridge === true || seg.line.tunnel === true;
    if (isOverWater) {
      skipped.bridge++;
      continue;
    }
    addFrontage(graph, seg, crosswalks, found, small);
    addKerb(graph, seg, crosswalks, { hydrants, levelCrossings }, kerb, skipped);
    addWorks(graph, seg, crosswalks, { hydrants, levelCrossings }, works);
    addFences(graph, seg, crosswalks, signalled, fences);
    if (stations.length > 0) addRacks(graph, seg, crosswalks, stations, racks);
  }
  yield;
  const mirrors = yield* planMirrors(graph, input.junctions ?? []);
  // Each set on its own: the main places stand as they did before the small things came.
  const main = yield* thinned(found);
  const stores = main.flatMap(storesOf);
  const frontage = [...main, ...(yield* thinned(small))];
  for (const slot of stations.length > 0 ? frontage : [])
    slot.isByStation = stations.some(
      (p) => Math.hypot(p.x - slot.x, p.z - slot.z) < STATION_NEAR.value.within,
    );
  yield;
  const atStations: StationSlot[] = [];
  for (const station of stations) {
    atStations.push(...stationSlots(graph, crosswalks, station));
    yield;
  }
  return {
    frontage,
    stores,
    kerb,
    works,
    fences,
    racks,
    stations: atStations,
    mirrors,
    skipped,
    furniture,
    hydrants,
  };
}

/**
 * What a place's wall carries if its first storey is a shop, from its seed alone (the numbers 100 and on, which
 * nothing else draws): whether it is a shop is known only where the wall is (fitStore).
 */
export function storefrontAt(
  slot: Pick<FrontageSlot, "seed" | "isTidy"> & { seg: Segment },
): "shutter" | "awning" | null {
  const { shutter, awning, streetM, streetFactor } = STOREFRONT_SHARE.value;
  const tidy = slot.isTidy ? TIDY_DISTRICT_FACTOR.value : 1;
  const isShopStreet = carriagewayWidth(slot.seg) <= streetM + 1e-6;
  const left = draw(slot.seed, 100) - shutter * tidy;
  if (left < 0) return "shutter";
  return left < awning * tidy * (isShopStreet ? streetFactor : 1) ? "awning" : null;
}

function storesOf(at: FrontageSlot): StoreSlot[] {
  const kind = storefrontAt(at);
  if (!kind) return [];
  const front: StoreSlot = { key: `${at.key}:front`, seed: at.seed, kind, at };
  const hasGoods = kind === "awning" && draw(at.seed, 101) < GOODS_SHARE.value;
  return hasGoods ? [front, { key: `${at.key}:goods`, seed: at.seed, kind: "goods", at }] : [front];
}

/**
 * Places every FRONTAGE_SPACING along both sides of a street, off its corners and crosswalks; and the
 * minor ones halfway between two of them (`small`).
 */
function addFrontage(
  graph: PlaceGraph,
  seg: Segment,
  crosswalks: Crosswalks,
  into: FrontageSlot[],
  small: FrontageSlot[],
) {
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
  // k: the main places; k + 0.5: the minor one after k, where the street goes on to another.
  for (let half = 0; half < 2 * count - 1; half++) {
    const k = half / 2;
    const isMinor = half % 2 === 1;
    const s = start + k * spacing;
    // A crosswalk is 4 m wide; nobody leaves a row of machines at its mouth.
    const isByCrosswalk = isCrosswalkWithin(graph, crosswalks, seg, s, 2 + FRONTAGE_CORNER);
    const isOnCorner = isJunctionWithin(graph, seg, s, FRONTAGE_CORNER - 1e-6);
    if (isByCrosswalk || isOnCorner) continue;
    const { pos, dir } = graph.sample(seg, s);
    for (const side of [1, -1] as const) {
      leftOf(dir, side, out);
      const key = isMinor ? `${street}:${Math.floor(k)}m:${side}` : `${street}:${k}:${side}`;
      const { withinM } = CORNER_VENDING.value;
      const before = { seed: seedOf(`${street}:${Math.floor(k)}:${side}`), isTidy, seg };
      const isShut = isMinor && storefrontAt(before) === "shutter";
      const isByCorner =
        (fromEdge > 0 && s - fromEdge < withinM) || (toEdge > 0 && seg.length - s - toEdge < withinM);
      (isMinor ? small : into).push({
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
        minor: isMinor,
        ...(isShut ? { shut: true } : {}),
      });
    }
  }
}

/**
 * Of places of different streets too near each other, the one with the lowest seed stays. Each is
 * judged against all the others, not against those kept so far: the result does not depend on the order
 * the streets come in (which changes with the tiles loaded).
 */
function* thinned(slots: FrontageSlot[]): Generator<void, FrontageSlot[]> {
  const grid = new PointGrid();
  for (const slot of slots) grid.add(slot);
  const kept: FrontageSlot[] = [];
  for (const [i, slot] of slots.entries()) {
    if (i % 200 === 0) yield;
    const isKept = (grid.within(slot.x, slot.z, FRONTAGE_APART) as FrontageSlot[]).every(
      (other) =>
        other.seg === slot.seg ||
        slot.seed < other.seed ||
        (slot.seed === other.seed && slot.key < other.key),
    );
    if (isKept) kept.push(slot);
  }
  return kept;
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

/** Whether a road is wide for its fences and roadworks (WIDE_ROAD). */
export function isWideRoad(seg: Segment): boolean {
  return carriagewayWidth(seg) >= WIDE_ROAD.value - 1e-6 || isMainRoad(seg);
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

/**
 * The grids of what keeps a car off the kerb: the hydrants, and the 踏切 by segment (the middle along
 * it and half the crossing's length).
 */
type Grids = {
  hydrants: PointGrid;
  levelCrossings: ReadonlyMap<Segment, ReadonlyArray<{ s: number; half: number }>>;
};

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
      const isByJunction = isJunctionWithin(graph, seg, s, KERB_CAR_CORNER.value + reach);
      const reason = isByJunction ? "corner" : whyNotAtKerb(graph, seg, s, at, dir, reach, crosswalks, grids);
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

/** Why nothing may stand at the kerb at `at`, (seg, s) across from it, `reach` m either way, junctions aside; null where it may. */
function whyNotAtKerb(
  graph: PlaceGraph,
  seg: Segment,
  s: number,
  at: Vector3,
  dir: Vector3,
  reach: number,
  crosswalks: Crosswalks,
  grids: Grids,
): KerbSkip | null {
  // A まがりかど (第44条第1項第2号, 5 m) is within this reach too, and turns far more.
  if (isTurningWithin(graph, seg, s, 8 + reach, KERB_STRAIGHT.value)) return "bend";
  // A crosswalk is 4 m wide: its sides are 2 m either way of its middle.
  const keep = 2 + NO_STOPPING_NEAR.value.crosswalk + reach;
  if (isCrosswalkWithin(graph, crosswalks, seg, s, keep)) return "crosswalk";
  // 第44条第1項第6号: none on a 踏切 nor within 10 m of either side (counted with the crosswalks).
  if (isLevelCrossingWithin(graph, grids.levelCrossings, seg, s, reach)) return "crosswalk";
  if (grids.hydrants.near(at.x, at.z, NO_PARKING_HYDRANT.value + reach)) return "hydrant";
  const isOnOther = [-reach, 0, reach].some(
    (d) => graph.carriagewaysAt(new Vector3(at.x + dir.x * d, 0, at.z + dir.z * d), 0.3, seg).length > 0,
  );
  return isOnOther ? "corner" : null;
}

// ---------- 幹線道路 ----------

/**
 * Roadworks on a wide road, rare (ROADWORKS_EVERY), at the left edge where a car could stand. Not the
 * carriageway's car places themselves: those are left out under a parking ban, as most wide roads have, and the
 * bans are on parking, not on the road's own works.
 */
function addWorks(
  graph: PlaceGraph,
  seg: Segment,
  crosswalks: Crosswalks,
  grids: Grids,
  into: KerbSlot[],
): void {
  const isOut = !isWideRoad(seg) || seg.closures.length > 0;
  if (isOut) return;
  const { width, length } = sizeOf("roadworks");
  const edge = roadsideEdge(seg);
  const inner = laneClearOf(seg);
  const hasRoom = edge - KERB_CAR.value.edge - width >= inner - 1e-9;
  if (!hasRoom) return;
  const { spacing } = KERB_CAR.value;
  const count = Math.floor(lengthOnEarth(seg) / spacing);
  const start = (seg.length - (count - 1) * spacing) / 2;
  const street = streetKey(seg);
  const sides = seg.oneway === 0 ? ([1, -1] as const) : ([seg.oneway] as const);
  const left = new Vector3();
  for (let k = 0; k < count; k++)
    for (const side of sides) {
      const key = `${street}:works${k}:${side}`;
      const seed = seedOf(key);
      const isWanted = draw(seed, 1) < spacing / 1000 / ROADWORKS_EVERY.value;
      if (!isWanted) continue;
      const s = start + k * spacing;
      const { pos, dir } = graph.sample(seg, s);
      const at = pos.clone().add(leftOf(dir, side * (edge - width / 2), left));
      const { ahead, behind } = ROADWORKS_CORNER.value;
      const isByJunction =
        isJunctionWithin(graph, seg, s, ahead + length / 2, [side]) ||
        isJunctionWithin(graph, seg, s, behind + length / 2, [side === 1 ? -1 : 1]);
      if (isByJunction || whyNotAtKerb(graph, seg, s, at, dir, length / 2, crosswalks, grids)) continue;
      into.push({ key, seed, seg, s, side, hx: dir.x * side, hz: dir.z * side, kind: "roadworks", inner });
    }
}

/** Panels to a FenceSlot: 10 m, so that what is near one is near its place (kerbside.ts judges by places). */
const FENCE_GROUP = 5;

const signalledNodes = (junctions: NonNullable<KerbsideInput["junctions"]>): Set<number> =>
  new Set(junctions.filter((j) => j.kind === "signal").map((j) => (j.dir === 1 ? j.seg.to : j.seg.from)));

/**
 * The fences of a wide road's two ends (FENCE), on both sides: where a junction has a signal or its approach a
 * crosswalk, for a fence keeps people to the crosswalk there. Where the approaches of a short street meet, the
 * one from its first end goes on and the other stops short of it.
 */
function addFences(
  graph: PlaceGraph,
  seg: Segment,
  crosswalks: Crosswalks,
  signalled: ReadonlySet<number>,
  into: FenceSlot[],
): void {
  if (!isWideRoad(seg) || seg.closed) return;
  const { pitch, mouth, reach, crosswalk } = FENCE.value;
  const from = sideEdge(graph, seg.from, seg);
  const to = sideEdge(graph, seg.to, seg);
  // Where there is no crosswalk, people cross a street's mouth 1.2 m past the side edge (sidewalks.ts endInsetAt).
  const past = 1.2 + mouth + pitch / 2;
  const street = streetKey(seg);
  const ends = [
    { node: seg.from, edge: from, at: (d: number) => d, name: "a" },
    { node: seg.to, edge: to, at: (d: number) => seg.length - d, name: "b" },
  ];
  let taken = -Infinity;
  for (const { node, edge, at, name } of ends) {
    const isJunction = edge > 0;
    if (!isJunction) continue;
    const isCrossed = (crosswalks.get(seg) ?? []).some((c) => Math.abs(c - at(0)) < edge + CROSSED_WITHIN);
    if (!isCrossed && !signalled.has(node)) continue;
    const all: number[] = [];
    for (let d = edge + past; d + pitch / 2 <= edge + reach + 1e-6; d += pitch) all.push(at(d));
    const panels = all.filter(
      (s) =>
        (name === "a" || s - taken > pitch) &&
        s > (from > 0 ? from + past : pitch / 2) - 1e-6 &&
        s < seg.length - (to > 0 ? to + past : pitch / 2) + 1e-6 &&
        !isCrosswalkWithin(graph, crosswalks, seg, s, crosswalk + pitch / 2),
    );
    if (name === "a") taken = Math.max(-Infinity, ...panels);
    for (const side of [1, -1] as const)
      for (let g = 0; g * FENCE_GROUP < all.length; g++) {
        const inGroup = new Set(all.slice(g * FENCE_GROUP, (g + 1) * FENCE_GROUP));
        const own = panels.filter((s) => inGroup.has(s));
        if (own.length === 0) continue;
        const key = `${street}:fence${name}${g}:${side}`;
        into.push({ key, seed: seedOf(key), seg, side, panels: own });
      }
  }
}

// ---------- 駅前 ----------

/** Whether what is put on a pavement at (seg, s), `reach` m either way, keeps off the corners and the crosswalks (OCCUPANCY_APART). */
function isOffCorners(
  graph: PlaceGraph,
  crosswalks: Crosswalks,
  seg: Segment,
  s: number,
  reach: number,
): boolean {
  const { corner } = OCCUPANCY_APART.value;
  // A crosswalk is 4 m wide: its sides are 2 m either way of its middle.
  return (
    !isJunctionWithin(graph, seg, s, corner + reach) &&
    !isCrosswalkWithin(graph, crosswalks, seg, s, 2 + corner + reach)
  );
}

/** The racks' places along both sides of a street round the stations (BIKE_RACK). */
function addRacks(
  graph: PlaceGraph,
  seg: Segment,
  crosswalks: Crosswalks,
  stations: ReadonlyArray<StationPoint>,
  into: RackSlot[],
): void {
  const { from, to, spacing, share } = BIKE_RACK.value;
  const count = Math.floor(lengthOnEarth(seg) / spacing);
  if (count < 1) return;
  const start = (seg.length - (count - 1) * spacing) / 2;
  const street = streetKey(seg);
  for (let k = 0; k < count; k++) {
    const s = start + k * spacing;
    const { pos } = graph.sample(seg, s);
    const nearest = Math.min(...stations.map((p) => Math.hypot(p.x - pos.x, p.z - pos.z)));
    const isInReach = nearest >= from && nearest <= to;
    if (!isInReach || !isOffCorners(graph, crosswalks, seg, s, KERBSIDE_SPEC.bikeRack.width / 2)) continue;
    for (const side of [1, -1] as const) {
      const key = `${street}:rack${k}:${side}`;
      const seed = seedOf(key);
      if (draw(seed, 1) < share) into.push({ key, seed, seg, s, side });
    }
  }
}

/** The タクシーのりば and the 周辺案内図 of one station, each with the spots it may stand on. */
function stationSlots(graph: PlaceGraph, crosswalks: Crosswalks, station: StationPoint): StationSlot[] {
  const { step, most } = STATION_TRIES.value;
  const { x, z, name } = station;
  /** The spots along the streets within `reach` m of the station's point that `isOn` takes, the nearest first. */
  const spotsWithin = (reach: number, isOn: (seg: Segment) => boolean, half: number): PavementSpot[] => {
    const found: Array<{ spot: PavementSpot; d: number; key: string }> = [];
    const out = new Vector3();
    for (const seg of graph.segments) {
      const isOut = !hasRoadside(seg.line) || seg.line.bridge || seg.line.tunnel || seg.closed || !isOn(seg);
      if (isOut || graph.nearestOn(seg, out.set(x, 0, z)).dist > reach + seg.line.width / 2) continue;
      const count = Math.floor(lengthOnEarth(seg) / step);
      const start = (seg.length - (count - 1) * step) / 2;
      for (let k = 0; k < count; k++) {
        const s = start + k * step;
        const { pos, dir } = graph.sample(seg, s);
        for (const side of [1, -1] as const) {
          leftOf(dir, (side * seg.line.width) / 2, out);
          const d = Math.hypot(pos.x + out.x - x, pos.z + out.z - z);
          if (d > reach) continue;
          found.push({
            spot: { seg, s, side },
            d: Math.round(d * 10),
            key: `${streetKey(seg)}:${k}:${side}`,
          });
        }
      }
    }
    return found
      .toSorted((a, b) => a.d - b.d || (a.key < b.key ? -1 : 1))
      .filter(({ spot }) => isOffCorners(graph, crosswalks, spot.seg, spot.s, half))
      .slice(0, most)
      .map(({ spot }) => spot);
  };
  const slots: StationSlot[] = [];
  const add = (kind: StationSlot["kind"], n: number, spots: PavementSpot[]) => {
    const key = `station:${name}:${kind}${n}`;
    if (spots.length > 0) slots.push({ key, seed: seedOf(key), kind, x, z, spots });
  };
  add("taxiSign", 0, spotsWithin(TAXI_STAND.value.within, isWideRoad, 0));
  const { within, second, apart } = MAP_BOARDS.value;
  const boards = spotsWithin(within, () => true, KERBSIDE_SPEC.mapBoard.width / 2);
  add("mapBoard", 0, boards);
  const hasSecond = draw(seedOf(`station:${name}`), 1) < second;
  if (hasSecond && boards.length > 0) {
    // On the far side of the first choice, so that the two do not stand together wherever the first one ends up.
    const at = ({ seg, s }: PavementSpot) => graph.sample(seg, s).pos.clone();
    const first = at(boards[0]);
    const far = boards.filter((spot) => at(spot).distanceTo(first) > apart);
    add("mapBoard", 1, far);
  }
  return slots;
}

/** A crosswalk this near a junction's side edge (m) is its approach's. */
const CROSSED_WITHIN = 15;

/**
 * Where the kerb line of one side runs at `s` (m from the centreline): the first pavement out from the
 * carriageway's edge, to a centimetre. Null where none is mapped.
 */
function kerbLineAt(
  graph: Pick<RoadGraph, "sample">,
  isPaving: (x: number, z: number) => boolean,
  seg: Segment,
  s: number,
  side: 1 | -1,
): { at: number; pos: Vector3; out: Vector3 } | null {
  const { pos, dir } = graph.sample(seg, s);
  const out = leftOf(dir, side, new Vector3());
  const middle = pos.clone();
  const isPavedAt = (l: number) => isPaving(middle.x + out.x * l, middle.z + out.z * l);
  // From near the carriageway's edge, as beginsAt: an island in the middle of the road is paving too.
  const from = Math.max(1, carriagewayWidth(seg) / 2 - 1.5);
  const most = seg.line.width / 2 + 3;
  let l = from;
  while (l <= most && !isPavedAt(l)) l += 0.1;
  if (l > most) return null;
  // Paved from the first look on: the kerb is nearer the middle than it can be.
  if (l === from) return null;
  let [low, high] = [l - 0.1, l];
  while (high - low > 0.01) {
    const mid = (low + high) / 2;
    if (isPavedAt(mid)) high = mid;
    else low = mid;
  }
  return { at: high, pos: middle, out };
}

/** The panels of a FenceSlot that stand: along the kerb line, on a pavement wide enough to walk on past them, off posts and stops. */
export function fitFence(slot: FenceSlot, world: KerbWorld, graph: PlaceGraph, furniture: PointGrid): Fit {
  const { seg, side } = slot;
  const { pitch, inset, busStop, pavement } = FENCE.value;
  // Where no pavement is mapped along most of the street, its walkers keep by the 幅員's edge: 0.2 m inside it at
  // the nearest (SidewalkNetwork.besideCarriageway). What paving there is may still have its fence.
  const walk = world.pavementWalk(seg, side) ?? seg.line.width / 2 - 0.2;
  const items: KerbItem[] = [];
  const point = new Vector3();
  for (const s of slot.panels) {
    const [a, b] = [-pitch / 2, pitch / 2].map((d) =>
      kerbLineAt(graph, world.isPaving, seg, Math.min(seg.length, Math.max(0, s + d)), side),
    );
    // A kerb that jogs within a panel (a lay-by, an entrance) has none.
    const isAlong = a && b && Math.abs(a.at - b.at) < 0.3;
    if (!isAlong) continue;
    const l = (a.at + b.at) / 2;
    const isOffWalk = walk - (l + inset) >= WALKING_BAND.value.half;
    const onLine = ({ at, pos, out }: typeof a, off: number) => ({
      x: pos.x + out.x * (at + off),
      z: pos.z + out.z * (at + off),
    });
    const isPaved = [0.1, pavement / 2, pavement].every((off) =>
      [a, b].every((end) => {
        const p = onLine(end, off);
        return world.isPaving(p.x, p.z);
      }),
    );
    // Another carriageway just past it: an island between two, not a pavement.
    const isIsland = [1.5, 3].some((off) => {
      const p = onLine(a, off);
      return graph.carriagewaysAt(point.set(p.x, 0, p.z), 0, seg).length > 0;
    });
    if (!isOffWalk || !isPaved || isIsland) continue;
    const p = onLine(a, inset);
    const q = onLine(b, inset);
    // Square to the line through its ends, its face to the road.
    const [nx, nz] = [q.z - p.z, p.x - q.x];
    const toRoad = nx * a.out.x + nz * a.out.z < 0 ? 1 : -1;
    const item: KerbItem = {
      kind: "fence",
      x: (p.x + q.x) / 2,
      z: (p.z + q.z) / 2,
      yaw: Math.atan2(nx * toRoad, nz * toRoad),
      look: 0,
    };
    const isClear =
      !world.isByBusStop(item.x, item.z, busStop) &&
      world.isOpen(item.x, item.z) &&
      isOffPosts(item, furniture) &&
      outline(item).every((c) => graph.carriagewaysAt(point.set(c.x, 0, c.z), 0, seg).length === 0);
    if (isClear) items.push(item);
  }
  return items.length >= FENCE.value.least ? { items } : { none: "blocked" };
}

/** The pavement beside a street at `s`: from its kerb line to where it ends, `most` m in at most. */
function pavementAt(
  graph: Pick<RoadGraph, "sample">,
  isPaving: (x: number, z: number) => boolean,
  { seg, side }: Pick<PavementSpot, "seg" | "side">,
  s: number,
  most: number,
): { kerb: number; end: number; pos: Vector3; out: Vector3 } | null {
  const line = kerbLineAt(graph, isPaving, seg, s, side);
  if (!line) return null;
  const { at: kerb, pos, out } = line;
  let end = kerb;
  // Out in steps of 10 cm, then of 1 cm: a rack's room is told to the centimetre (BIKE_RACK.pavement).
  for (const step of [0.1, 0.01])
    while (end < kerb + most && isPaving(pos.x + out.x * (end + step), pos.z + out.z * (end + step)))
      end += step;
  return { kerb, end, pos, out };
}

/**
 * A straight stretch of pavement `length` m long about a spot: what its kerb line and its back leave between them
 * all along it, and the way from its own frame to the ground (`u` along the kerb, `v` m from the kerb line in).
 * Null where there is none, or the kerb jogs.
 */
function stretchAt(
  graph: Pick<RoadGraph, "sample">,
  world: KerbWorld,
  spot: PavementSpot,
  length: number,
  most: number,
): { width: number; at: (u: number, v: number) => { x: number; z: number }; facing: number } | null {
  const { seg, s } = spot;
  const isInside = s - length / 2 >= 0 && s + length / 2 <= seg.length;
  if (!isInside) return null;
  const count = Math.max(2, Math.ceil(length / 1.5));
  const marks = Array.from({ length: count + 1 }, (_, i) =>
    pavementAt(graph, world.isPaving, spot, s + length * (i / count - 0.5), most),
  );
  const [a, b] = [marks[0], marks[count]];
  if (!a || !b) return null;
  const onKerb = (m: typeof a) => ({ x: m.pos.x + m.out.x * m.kerb, z: m.pos.z + m.out.z * m.kerb });
  const [p, q] = [onKerb(a), onKerb(b)];
  const run = Math.hypot(q.x - p.x, q.z - p.z);
  const [tx, tz] = [(q.x - p.x) / run, (q.z - p.z) / run];
  // Into the pavement, square to the line between the ends' kerbs.
  const way = tz * a.out.x - tx * a.out.z > 0 ? 1 : -1;
  const [nx, nz] = [tz * way, -tx * way];
  let width = Infinity;
  for (const m of marks) {
    if (!m) return null;
    const k = onKerb(m);
    const bulge = (k.x - p.x) * nx + (k.z - p.z) * nz;
    if (Math.abs(bulge) > KERB_JOG) return null;
    width = Math.min(width, m.end - m.kerb - Math.abs(bulge));
  }
  const middle = { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 };
  const at = (u: number, v: number) => ({ x: middle.x + tx * u + nx * v, z: middle.z + tz * u + nz * v });
  return { width, at, facing: Math.atan2(-nx, -nz) };
}

/** A kerb line this far (m) off straight along what stands by it is a lay-by's or an entrance's. */
const KERB_JOG = 0.3;

/**
 * On paving all round, on open ground, off every post and every other street: what stands by itself on the pavement
 * of `seg`. Its own street is not asked: the 幅員 takes the pavement in on many a wide road.
 */
function isOnPavement(
  item: KerbItem,
  seg: Segment,
  world: KerbWorld,
  graph: PlaceGraph,
  { furniture, hydrants }: Posts,
): boolean {
  const point = new Vector3();
  const { corner } = OCCUPANCY_APART.value;
  const reach = Math.hypot(boxOf(item).width, boxOf(item).length) / 2;
  const isByHydrant = hydrants
    .within(item.x, item.z, corner + reach)
    .some((p) => distanceTo(item, p.x, p.z) < corner);
  return (
    !isByHydrant &&
    world.isOpen(item.x, item.z) &&
    isOffPosts(item, furniture) &&
    outline(item).every(
      (p) => world.isPaving(p.x, p.z) && graph.carriagewaysAt(point.set(p.x, 0, p.z), 0, seg).length === 0,
    )
  );
}

/**
 * How far in from the kerb line (m) the near side of what stands at a pavement's back may come: off the walkers'
 * line, with PAVEMENT_LEFT to walk on. Null where the street's walkers have no line on its pavement (none is mapped
 * along most of it): they keep by the 幅員's edge, which may be anywhere on the paving there is.
 */
function leftToWalk(spot: PavementSpot, kerb: number, world: KerbWorld): number | null {
  const walk = world.pavementWalk(spot.seg, spot.side);
  if (walk === null) return null;
  return Math.max(PAVEMENT_LEFT.value.other, walk - kerb + WALKING_BAND.value.half);
}

/** What already stands on the pavements: a plan's posts of every kind, and its hydrants. */
type Posts = Pick<KerbsidePlan, "furniture" | "hydrants">;

/** A rack at the back of a pavement near a station, with a bicycle in most of its places. */
export function fitRack(slot: RackSlot, world: KerbWorld, graph: PlaceGraph, posts: Posts): Fit {
  const { width, depth, bikes, pitch, turn } = KERBSIDE_SPEC.bikeRack;
  const { pavement, back, filled } = BIKE_RACK.value;
  const stretch = stretchAt(graph, world, slot, width, back);
  const isWide = stretch !== null && stretch.width >= pavement - 0.03;
  if (!isWide) return { none: "noRoom" };
  const line = kerbLineAt(graph, world.isPaving, slot.seg, slot.s, slot.side);
  const v = stretch.width - 0.02 - depth / 2;
  const clear = line && leftToWalk(slot, line.at, world);
  const hasRoom = clear !== null && v - depth / 2 >= clear;
  if (!hasRoom) return { none: "noRoom" };
  const middle = stretch.at(0, v);
  const keep = OCCUPANCY_APART.value.busStop + width / 2;
  if (world.isByBusStop(middle.x, middle.z, keep)) return { none: "busStop" };
  const rack: KerbItem = { kind: "bikeRack", ...middle, yaw: stretch.facing, look: 0 };
  const items: KerbItem[] = [rack];
  // Along the rack's own +X: (cos, −sin) of its heading.
  const [cos, sin] = [Math.cos(stretch.facing), Math.sin(stretch.facing)];
  for (let i = 0; i < bikes; i++) {
    const isEmpty = draw(slot.seed, 10 + i) >= filled;
    if (isEmpty) continue;
    const u = (i - (bikes - 1) / 2) * pitch;
    // Its nose to the back, turned `turn` off square to the kerb, as the model's hoops are.
    const yaw = stretch.facing + Math.PI - turn;
    items.push({
      kind: "bike",
      x: middle.x + cos * u,
      z: middle.z - sin * u,
      yaw,
      look: draw(slot.seed, 30 + i),
    });
  }
  const isClear = items.every((item) => isOnPavement(item, slot.seg, world, graph, posts));
  return isClear ? { items } : { none: "blocked" };
}

/** A station's sign or board at the first of its spots with the room: the sign at the kerb, its faces along the road; the board at the pavement's back, facing the walk. */
export function fitStation(slot: StationSlot, world: KerbWorld, graph: PlaceGraph, posts: Posts): Fit {
  const isSign = slot.kind === "taxiSign";
  const { width, length: depth } = sizeOf(slot.kind);
  for (const spot of slot.spots) {
    const stretch = stretchAt(graph, world, spot, isSign ? 1.5 : width, BIKE_RACK.value.back);
    const line = stretch && kerbLineAt(graph, world.isPaving, spot.seg, spot.s, spot.side);
    if (!stretch || !line) continue;
    const clear = leftToWalk(spot, line.at, world);
    if (clear === null) continue;
    const v = isSign ? TAXI_STAND.value.inset : stretch.width - 0.1 - depth / 2;
    // The sign stands between the kerb and the walkers, the board behind them.
    const isOffWalk = isSign ? stretch.width >= PAVEMENT_LEFT.value.other : v - depth / 2 >= clear;
    if (!isOffWalk) continue;
    const at = stretch.at(0, v);
    if (world.isByBusStop(at.x, at.z, OCCUPANCY_APART.value.busStop)) continue;
    const yaw = stretch.facing + (isSign ? Math.PI / 2 : 0);
    const item: KerbItem = { kind: slot.kind, ...at, yaw, look: 0 };
    if (isOnPavement(item, spot.seg, world, graph, posts)) return { items: [item] };
  }
  return { none: "noRoom" };
}

// ---------- カーブミラー ----------

/** One street leaving a junction: the unit vector from the node into it, over its first few metres. */
type Leg = { seg: Segment; out: Vector3; width: number };

/** How far into each street its way out of the junction is read (m). */
const LEG_LOOK = 6;
/** Two legs this near opposite (cos) are one street going straight on. */
const STRAIGHT_ON = -0.8;
/** A driver waits this far (m) back from the crossed street's edge, and looks this far (m) down each arm. */
const DRIVER_BACK = 2;
const ARM_LOOK = 25;
/** Two mirrors of one pole closer in heading than this (rad) would stand in each other: one is enough. */
const FACES_APART = 0.6;

function legsAt(graph: PlaceGraph, node: number): { at: Vector3; legs: Leg[] } | null {
  const legs: Leg[] = [];
  let at: Vector3 | null = null;
  for (const id of graph.nodes.get(node) ?? []) {
    const seg = graph.segments[id];
    const isLoop = seg.from === seg.to;
    if (isLoop) return null;
    const isFrom = seg.from === node;
    const end = isFrom ? seg.pts[0] : seg.pts[seg.pts.length - 1];
    const look = Math.min(LEG_LOOK, seg.length / 2);
    const { pos } = graph.sample(seg, isFrom ? look : seg.length - look);
    const out = new Vector3(pos.x - end.x, 0, pos.z - end.z);
    const isPoint = out.length() < 0.01;
    if (isPoint) return null;
    at ??= end.clone();
    legs.push({ seg, out: out.normalize(), width: seg.line.width });
  }
  return at ? { at, legs } : null;
}

/** A node's own name on the earth: the coordinates its first street ends at there. */
function nodeKey(graph: PlaceGraph, node: number): string | null {
  const id = (graph.nodes.get(node) ?? [])[0];
  if (id === undefined) return null;
  const seg = graph.segments[id];
  const c = seg.line.coords;
  const [lon, lat] = seg.from === node ? [c[0], c[1]] : [c[c.length - 2], c[c.length - 1]];
  return `${lon.toFixed(6)},${lat.toFixed(6)}`;
}

/** How high a mirror's middle hangs over the ground its pole stands on (m). */
export const MIRROR_MIDDLE =
  KERBSIDE_SPEC.mirrorFace.mirror.bottom + KERBSIDE_SPEC.mirrorFace.mirror.diameter / 2 + 0.03;

/**
 * The heading and the downward lean of a mirror at `p` that shows a driver's eye at `driver` what comes
 * from `arm` (points on the ground): its face square to the bisector of the two, in three dimensions.
 * Hung 3 m up and seen from 1.2 m, a mirror turned only about the vertical shows the driver the sky
 * over the crossed street; leaning down, it shows the cars on it (MIRROR_AIM).
 *
 * The lean stops at `leanMost`. Why not the bisector's whole lean: to an arm nearly ahead of the driver the
 * two directions cancel in the plane, the bisector points at the ground (over 45°), and the glass's lower
 * edge goes through the pole. The glass is convex, so within the limit the horizon only moves up or down on it.
 */
export function mirrorAim(p: Vector3, driver: Vector3, arm: Vector3): { yaw: number; tilt: number } {
  const { eye, target, leanMost } = MIRROR_AIM.value;
  const a = new Vector3(driver.x - p.x, eye - MIRROR_MIDDLE, driver.z - p.z).normalize();
  const b = new Vector3(arm.x - p.x, target - MIRROR_MIDDLE, arm.z - p.z).normalize();
  const n = a.add(b);
  const lean = Math.atan2(-n.y, Math.hypot(n.x, n.z));
  return { yaw: Math.atan2(n.x, n.z), tilt: Math.min(lean, (leanMost * Math.PI) / 180) };
}

/**
 * The mirrors of the network's unsignalled junctions (MIRROR_RULE): for each narrow street a driver comes
 * out of, maybe a pole across the crossed street from its mouth, a mirror for each arm. Keyed by the
 * junction's and the stem's places on the earth, so the same in every frame and whatever order.
 */
export function* planMirrors(
  graph: PlaceGraph,
  junctions: NonNullable<KerbsideInput["junctions"]>,
): Generator<void, MirrorSlot[]> {
  const { stemMax, crossMax, stop, tee, other, perJunction } = MIRROR_RULE.value;
  const signalled = signalledNodes(junctions);
  const stopped = new Set(
    junctions
      .filter((j) => j.kind === "stop")
      .map((j) => `${j.seg.id}:${j.dir === 1 ? j.seg.to : j.seg.from}`),
  );
  const mirrors: MirrorSlot[] = [];
  let n = 0;
  for (const [node, ids] of graph.nodes) {
    if (++n % 200 === 0) yield;
    const isJunction = ids.length === 3 || ids.length === 4;
    if (!isJunction || signalled.has(node)) continue;
    const found = legsAt(graph, node);
    const name = nodeKey(graph, node);
    if (!found || !name) continue;
    const { at, legs } = found;
    const isStreets = legs.every(
      ({ seg }) => hasRoadside(seg.line) && seg.line.bridge !== true && seg.line.tunnel !== true,
    );
    if (!isStreets) continue;
    const stems = legs
      .filter((leg) => leg.width <= stemMax + 1e-6)
      .map((leg) => ({ leg, key: `mirror:${name}:${streetKey(leg.seg)}` }))
      .toSorted((a, b) => (a.key < b.key ? -1 : 1));
    let placed = 0;
    for (const { leg, key } of stems) {
      if (placed >= perJunction) break;
      const rest = legs.filter((l) => l !== leg);
      const opposite = rest.find((l) => l.out.dot(leg.out) < STRAIGHT_ON) ?? null;
      const cross = rest.filter((l) => l !== opposite);
      // A street going straight on through a junction of three is no stem: the side street is.
      const isStem = cross.length === 2 && !(legs.length === 3 && opposite);
      if (!isStem) continue;
      const crossWidth = Math.max(...cross.map((l) => l.width));
      if (crossWidth > crossMax + 1e-6) continue;
      const why = stopped.has(`${leg.seg.id}:${node}`) ? "stop" : legs.length === 3 ? "tee" : "other";
      const seed = seedOf(key);
      const chance = why === "stop" ? stop : why === "tee" ? tee : other;
      if (draw(seed, 1) >= chance) continue;
      // Across the crossed street from the mouth; at a crossroads, beside the mouth of the street opposite.
      const back = leg.out.clone().negate();
      const p = at.clone().addScaledVector(back, crossWidth / 2 + MIRROR_SITE.value.edges[0]);
      let ax = back.z;
      let az = -back.x;
      if (opposite) {
        const side = draw(seed, 2) < 0.5 ? 1 : -1;
        ax *= side;
        az *= side;
        const aside = opposite.width / 2 + 0.6;
        p.x += ax * aside;
        p.z += az * aside;
      }
      const driver = at.clone().addScaledVector(leg.out, crossWidth / 2 + DRIVER_BACK);
      // One mirror or two (MIRROR_FACES): one alone shows the arm on the driver's right, whose cars come
      // in the near lane (左側通行).
      const ahead = back;
      const right = new Vector3(-ahead.z, 0, ahead.x);
      const byRight = cross.toSorted((a, b) => b.out.dot(right) - a.out.dot(right));
      const shown = draw(seed, 4) < MIRROR_FACES.value.two ? byRight : byRight.slice(0, 1);
      const faces: number[] = [];
      const tilts: number[] = [];
      for (const arm of shown) {
        const { yaw, tilt } = mirrorAim(p, driver, at.clone().addScaledVector(arm.out, ARM_LOOK));
        const isApart = faces.every(
          (f) => Math.abs(Math.atan2(Math.sin(f - yaw), Math.cos(f - yaw))) > FACES_APART,
        );
        if (!isApart) continue;
        faces.push(yaw);
        tilts.push(tilt);
      }
      mirrors.push({ key, seed, x: p.x, z: p.z, ax, az, bx: back.x, bz: back.z, faces, tilts, why });
      placed++;
    }
  }
  return mirrors;
}

/**
 * The mirrors of a pole side by side on its bar, and the bar's heading (it runs along (cos, −sin)): square
 * to the way between the faces, each mirror on the side it is turned to. One alone hangs before the pole.
 */
export function mirrorsOnBar(faces: readonly number[]): {
  yaw: number;
  hung: Array<{ face: number; hang: { x: number; z: number } }>;
} {
  const sum = (f: (a: number) => number) => faces.reduce((total, face) => total + f(face), 0);
  const yaw = Math.atan2(sum(Math.sin), sum(Math.cos));
  const { aside } = KERBSIDE_SPEC.mirrorFace.mirror;
  const hung = faces.map((face) => {
    const d = faces.length > 1 ? Math.sign(Math.sin(face - yaw)) * aside : 0;
    return { face, hang: { x: Math.cos(yaw) * d, z: -Math.sin(yaw) * d } };
  });
  return { yaw, hung };
}

/** The pole of a mirror place, slid along the crossed street's edge until it stands on open ground clear of every road and post. */
export function fitMirror(slot: MirrorSlot, world: KerbWorld, graph: PlaceGraph, furniture: PointGrid): Fit {
  const point = new Vector3();
  const pole = KERBSIDE_SPEC.mirrorPole.width / 2;
  const { edges, slide } = MIRROR_SITE.value;
  const sites = edges.flatMap((edge) => slide.map((d) => ({ out: edge - edges[0], d })));
  const { yaw, hung } = mirrorsOnBar(slot.faces);
  const tilt = (face: number) => slot.tilts[slot.faces.indexOf(face)] ?? 0;
  for (const { out, d } of sites) {
    const x = slot.x + slot.ax * d + slot.bx * out;
    const z = slot.z + slot.az * d + slot.bz * out;
    const isOnRoad = graph.carriagewaysAt(point.set(x, 0, z), pole + 0.04).length > 0;
    if (isOnRoad || !world.isOpen(x, z)) continue;
    const isOnPost = furniture.within(x, z, 2).some((post) => Math.hypot(post.x - x, post.z - z) < 0.45);
    if (isOnPost) continue;
    // Built up to where a mirror hangs: the next site.
    const isWalled = hung.some(({ hang }) => !world.isOpen(x + hang.x, z + hang.z));
    if (isWalled) continue;
    const items: KerbItem[] = [
      { kind: "mirrorPole", x, z, yaw, look: draw(slot.seed, 3) },
      ...hung.map(({ face, hang }) => ({
        kind: "mirrorFace" as const,
        x,
        z,
        yaw: face,
        look: 0,
        hang,
        tilt: tilt(face),
      })),
    ];
    return { items };
  }
  return { none: "blocked" };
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
  /** The same wall as `wall`'s, `up` m over the ground: how far, or null where it does not stand so high. */
  wallUp(x: number, z: number, dx: number, dz: number, reach: number, up: number): number | null;
  /** Whether another shop's front is built on the wall within `reach` of (x, z) (chainSpots.ts). */
  isOtherFront(x: number, z: number, reach: number): boolean;
  /** Whether a bus stop's post stands within `reach` of (x, z). */
  isByBusStop(x: number, z: number, reach: number): boolean;
};

/** Why nothing stands at a place. */
export type FitNone = "noWall" | "farWall" | "notDrawn" | "noRoom" | "blocked" | "busStop" | "walkers";
export type Fit = { items: KerbItem[] } | { none: FitNone };

type Size = { width: number; length: number };
/** The KERBSIDE_SPEC entry of the kinds not named as their own: those that differ in their print share one. */
const SHARED_SPEC = {
  bike: "bicycle",
  noboriA: "nobori",
  noboriB: "nobori",
  awningRed: "awning",
  awningGreen: "awning",
  awningPlain: "awning",
  goodsFruit: "goods",
  goodsWagon: "goods",
} as const;
export function specOf(kind: KerbKind): keyof typeof KERBSIDE_SPEC {
  return kind in SHARED_SPEC
    ? SHARED_SPEC[kind as keyof typeof SHARED_SPEC]
    : (kind as Exclude<KerbKind, keyof typeof SHARED_SPEC>);
}
/** The kinds that hang on a wall, over or behind what stands on the ground: the two never meet (meets). */
export const HUNG: ReadonlySet<KerbKind> = new Set(["awningRed", "awningGreen", "awningPlain", "shutter"]);
/**
 * An item's box on the ground. A mirror's is its pole's: the mirror hangs 2.55 m up, over the road's edge,
 * where nothing on the ground meets it.
 */
export function sizeOf(kind: KerbKind): Size {
  if (kind === "mirrorFace") return sizeOf("mirrorPole");
  const spec = KERBSIDE_SPEC[specOf(kind)];
  return "length" in spec
    ? { width: spec.width, length: spec.length }
    : { width: spec.width, length: spec.depth };
}
/** How tall an item stands (m). */
export function heightOf(kind: KerbKind): number {
  return KERBSIDE_SPEC[specOf(kind)].height;
}

/** An item's own box on the ground: its kind's, or as wide as it is made (`wide`). */
export function boxOf(item: Pick<KerbItem, "kind" | "wide">): Size {
  const { width, length } = sizeOf(item.kind);
  return { width: item.wide ?? width, length };
}

/** The corners and the side middles of an item's box. */
export function outline(item: KerbItem): Array<{ x: number; z: number }> {
  const { width, length } = boxOf(item);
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
  const { width, length } = boxOf(item);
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

/** Whether two items are in each other's way: what hangs on a wall only in that of another hung there. */
export function meets(a: KerbItem, b: KerbItem): boolean {
  return HUNG.has(a.kind) === HUNG.has(b.kind) && overlap(a, b);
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

/** Which kind is tried at a place before `front`: at most one. A minor place tries only the small things (SMALL_SHARE). */
export function kindAt(
  slot: Pick<FrontageSlot, "seed" | "isByCorner" | "isTidy" | "shut" | "isByStation"> & { minor?: boolean },
  front: Frontage,
): FrontageKind | null {
  if (slot.minor) return smallKindAt(slot, front);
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

function smallKindAt(
  slot: Pick<FrontageSlot, "seed" | "isByCorner" | "isTidy" | "shut" | "isByStation">,
  front: Frontage,
): SmallKind | null {
  const share = SMALL_SHARE.value[front];
  const tidy = slot.isTidy ? TIDY_DISTRICT_FACTOR.value : 1;
  const corner = slot.isByCorner ? SMALL_CORNER.value : 1;
  const station = slot.isByStation ? STATION_NEAR.value.postbox : 1;
  // The postbox is the last: a likelier one takes from the empty places alone.
  const kinds: readonly SmallKind[] = ["plants", "aircon", "garbage", "nobori", "board", "postbox"];
  let left = draw(slot.seed, 3);
  for (const kind of kinds) {
    // A postbox is the post's, not the shop's: a tidy district has its postboxes too.
    const chance = (share[kind] ?? 0) * (kind === "postbox" ? corner * station : tidy);
    // A closed shop puts no flag and no board out: its place stays empty, the others as they were.
    const isOfClosedShop = slot.shut === true && front === "shop" && (kind === "nobori" || kind === "board");
    if (left < chance) return isOfClosedShop ? null : kind;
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
  const isSmall = kind !== "vending" && kind !== "bikes" && kind !== "car";
  if (isSmall) return laySmall(kind, r, free, gap);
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

/** A row of one of the small kinds, as layOut's. Those on the wall stand against it; the のぼり, the board and the postbox stand out towards the street. */
function laySmall(
  kind: SmallKind,
  r: (n: number) => number,
  free: number,
  gap: number,
): { width: number; laid: Laid[] } | null {
  const against = (k: KerbKind, u: number, look: number): Laid => ({
    kind: k,
    u,
    v: gap + sizeOf(k).length / 2,
    turn: 0,
    look,
  });
  /** Items side by side along the wall, `apart` between them, centred on the place. */
  const row = (kinds: KerbKind[], apart: number) => {
    const widths = kinds.map((k) => sizeOf(k).width);
    const total = widths.reduce((a, b) => a + b, 0) + apart * (kinds.length - 1);
    let u = -total / 2;
    const laid = kinds.map((k, i) => {
      const item = against(k, u + widths[i] / 2, r(60 + i));
      u += widths[i] + apart;
      return item;
    });
    return { width: total, laid };
  };
  const deepest = (kinds: KerbKind[]) => Math.max(...kinds.map((k) => sizeOf(k).length));
  if (kind === "plants") {
    const { min, max, planter } = PLANT_ROW.value;
    const count = min + Math.floor(r(0) * (max - min + 1));
    const kinds = Array.from({ length: count }, (_, i): KerbKind =>
      r(40 + i) < planter ? "planter" : "pot",
    );
    // Where a round pot has no room, the long planters alone.
    const fits = free >= deepest(kinds) + gap;
    if (fits) return row(kinds, 0.05);
    if (free < sizeOf("planter").length + gap) return null;
    return row(
      kinds.map((): KerbKind => "planter"),
      0.05,
    );
  }
  if (kind === "aircon") {
    if (free < sizeOf("aircon").length + gap) return null;
    return row(r(0) < 0.7 ? ["aircon"] : ["aircon", "aircon"], 0.15);
  }
  if (kind === "garbage") {
    const k: KerbKind = r(0) < 0.6 ? "garbageNet" : "garbageBox";
    if (free < sizeOf(k).length + gap) return null;
    return row([k], 0);
  }
  /** One that stands free, turned by `turn`: its box's reach along the wall and out of it. */
  const turned = (k: KerbKind, turn: number) => {
    const { width, length } = sizeOf(k);
    const c = Math.abs(Math.cos(turn));
    const s = Math.abs(Math.sin(turn));
    return { along: width * c + length * s, out: width * s + length * c };
  };
  /** How far out from the wall a free one stands: towards the street by up to `most` of the room left. */
  const outFrom = (out: number, most: number) =>
    gap + out / 2 + Math.max(0, Math.min(most, free - out - gap)) * r(5);
  if (kind === "nobori") {
    const { min, max, pitch, turn: angle } = NOBORI_ROW.value;
    const turn = r(2) < 0.5 ? angle : -angle;
    const { along, out } = turned("noboriA", turn);
    if (free < out + gap) return null;
    const count = min + Math.floor(r(0) * (max - min + 1));
    const k: KerbKind = r(1) < 0.55 ? "noboriA" : "noboriB";
    const step = Math.max(pitch, along + 0.05);
    const v = outFrom(out, 0.8);
    const laid = Array.from({ length: count }, (_, i) => ({
      kind: k,
      u: (i - (count - 1) / 2) * step,
      v,
      turn,
      look: r(60 + i),
    }));
    return { width: (count - 1) * step + along, laid };
  }
  if (kind === "board") {
    const turn = (r(1) - 0.5) * 0.5;
    const { along, out } = turned("standBoard", turn);
    if (free < out + gap) return null;
    return { width: along, laid: [{ kind: "standBoard", u: 0, v: outFrom(out, 0.6), turn, look: r(3) }] };
  }
  const { length } = sizeOf("postbox");
  if (free < length + gap) return null;
  return {
    width: sizeOf("postbox").width,
    laid: [{ kind: "postbox", u: 0, v: outFrom(length, 0.4), turn: 0, look: r(3) }],
  };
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
  const onWall = wallFrame(slot, base, angle);
  const items = laid.map(({ kind: k, u, v, turn, look }) => ({ kind: k, ...onWall(u, v, turn), look }));
  const isClear = items.every(
    (item) =>
      isInFrontOf(item, slot, wallOut) && isFrontageClear(item, slot, begins, world, graph, furniture),
  );
  return isClear ? { items } : { none: "blocked" };
}

/** From a row's own frame (Laid's u, v and turn) to the ground, before a wall `base` m behind the road's edge and turned by `angle`. */
function wallFrame(
  slot: FrontageSlot,
  base: number,
  angle: number,
): (u: number, v: number, turn: number) => { x: number; z: number; yaw: number } {
  // Along the wall and out of it, towards the street.
  const tx = slot.ax * Math.cos(angle) + slot.ox * Math.sin(angle);
  const tz = slot.az * Math.cos(angle) + slot.oz * Math.sin(angle);
  const nx = slot.ax * Math.sin(angle) - slot.ox * Math.cos(angle);
  const nz = slot.az * Math.sin(angle) - slot.oz * Math.cos(angle);
  const wallX = slot.x + slot.ox * base;
  const wallZ = slot.z + slot.oz * base;
  const facing = Math.atan2(nx, nz);
  return (u, v, turn) => ({
    x: wallX + tx * u + nx * v,
    z: wallZ + tz * u + nz * v,
    yaw: facing + turn,
  });
}

/** A shop's front at a place: the awning or the shutter as it hangs, and where its wall is. */
type Hung = { item: KerbItem; onWall: ReturnType<typeof wallFrame> };

/**
 * The awning or the shutter of a main place (StoreSlot): on a straight wall of a shop, high enough for it, where no
 * other shop's front is. An awning stands out over the road no further than the 都's criteria let it
 * (AWNING_OVER_ROAD), and no post stands in it.
 */
function hangFront(
  slot: FrontageSlot,
  kind: "awning" | "shutter",
  world: KerbWorld,
  graph: PlaceGraph,
  furniture: PointGrid,
): Hung | { none: FitNone } {
  const reach = FRONTAGE_REACH.value;
  const at = (u: number) =>
    world.wall(slot.x + slot.ax * u, slot.z + slot.az * u, slot.ox, slot.oz, reach + 1);
  const middle = at(0);
  if (!middle) return { none: "noWall" };
  if (middle.d > reach) return { none: "farWall" };
  if (middle.front !== "shop") return { none: "notDrawn" };
  const { least, most } = STORE_WIDTH.value;
  const wide = least + (most - least) * draw(slot.seed, 102);
  const { straight, up } = STORE_WALL.value;
  const count = Math.ceil(wide / WALL_STEP);
  const us = Array.from({ length: count + 1 }, (_, i) => wide * (i / count - 0.5));
  const outs = us.map((u) => at(u)?.d ?? Infinity);
  const slope = (outs[count] - outs[0]) / wide;
  const base = (outs[0] + outs[count]) / 2;
  const isStraight =
    Math.abs(slope) < 0.35 && outs.every((d, i) => Math.abs(d - (base + slope * us[i])) < straight);
  // Open above its first storey's foot (a fence, a step back): an awning would hang in the air.
  const isTall = [0, Math.floor(count / 2), count].every((i) => {
    const d = world.wallUp(
      slot.x + slot.ax * us[i],
      slot.z + slot.az * us[i],
      slot.ox,
      slot.oz,
      reach + 1,
      up,
    );
    return d !== null && Math.abs(d - outs[i]) < straight;
  });
  const onWall = wallFrame(slot, base, Math.atan(slope));
  const { length: depth } = sizeOf(kind === "shutter" ? "shutter" : "awningPlain");
  const cloths = ["awningRed", "awningGreen", "awningPlain", "awningPlain"] as const;
  const item: KerbItem = {
    kind: kind === "shutter" ? "shutter" : cloths[Math.floor(draw(slot.seed, 103) * cloths.length)],
    ...onWall(0, depth / 2, 0),
    look: draw(slot.seed, 104),
    wide,
  };
  if (!isStraight || !isTall || world.isOtherFront(item.x, item.z, wide / 2)) return { none: "blocked" };
  if (kind === "shutter") return { item, onWall };
  const isOver = isOverRoadAsAllowed(item, slot, world, graph);
  const isFree = isOver && world.isOpen(item.x, item.z) && isOffPosts(item, furniture);
  return isFree ? { item, onWall } : { none: "blocked" };
}

/** Whether an awning stands out over the road no further than AWNING_OVER_ROAD lets it, and over no 車道 beyond a pavement. */
function isOverRoadAsAllowed(
  item: KerbItem,
  slot: FrontageSlot,
  world: KerbWorld,
  graph: PlaceGraph,
): boolean {
  const { seg, side } = slot;
  const { pavement, narrow, wideFrom } = AWNING_OVER_ROAD.value;
  const hasPavement = world.pavementWalk(seg, side) !== null;
  const over = hasPavement || seg.line.width >= wideFrom ? pavement : narrow;
  const point = new Vector3();
  return outline(item).every((p) => {
    const out = (p.x - slot.x) * slot.ox + (p.z - slot.z) * slot.oz;
    const isOverCarriageway = hasPavement && seg.line.width / 2 + out < carriagewayWidth(seg) / 2;
    const isOnOther = graph.carriagewaysAt(point.set(p.x, 0, p.z), 0, seg).length > 0;
    return out >= -over && !isOverCarriageway && !isOnOther;
  });
}

/** What hangs on a shop's wall, or stands before it under its awning (StoreSlot). */
export function fitStore(store: StoreSlot, world: KerbWorld, graph: PlaceGraph, furniture: PointGrid): Fit {
  const { at: slot, kind } = store;
  const front = hangFront(slot, kind === "shutter" ? "shutter" : "awning", world, graph, furniture);
  if ("none" in front) return front;
  if (kind !== "goods") return { items: [front.item] };
  const begins = beginsAt(slot, world, false) - slot.seg.line.width / 2;
  // Beside what the main place has out there, under the awning still.
  const main = fitFrontage(slot, world, graph, furniture);
  const taken = "items" in main ? main.items : [];
  const { width, length } = sizeOf("goodsFruit");
  const aside = (front.item.wide ?? width) / 2 - width / 2;
  const kindOfGoods = draw(slot.seed, 105) < 0.6 ? "goodsFruit" : "goodsWagon";
  const first = draw(slot.seed, 106) < 0.5 ? 1 : -1;
  for (const u of [0, first * aside * 0.5, -first * aside * 0.5, first * aside, -first * aside]) {
    const item: KerbItem = {
      kind: kindOfGoods,
      ...front.onWall(u, FRONTAGE_GAP.value.wall + length / 2, 0),
      look: draw(slot.seed, 107),
    };
    const isClear =
      taken.every((other) => !overlap(item, other)) &&
      isFrontageClear(item, slot, begins, world, graph, furniture);
    if (isClear) return { items: [item] };
  }
  return { none: "noRoom" };
}

/** The kinds whose rows stand against the wall: the rest (cars, のぼり, boards, postboxes) stand free of it. */
const LEANS_ON_WALL: ReadonlySet<FrontageKind> = new Set(["vending", "bikes", "plants", "aircon", "garbage"]);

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
    // Machines, bicycles and the things of a home lean on a wall: not over an alley's mouth, nor a step of the wall.
    const isBroken = LEANS_ON_WALL.has(kind) && outs.some((d) => d > nearest + 1.2);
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

/** The car, or the roadworks, of a kerb place, against the pavement's kerb where one is mapped, else the road's edge (roadsideEdge). */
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
