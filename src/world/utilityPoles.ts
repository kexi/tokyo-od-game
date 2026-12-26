import RAPIER from "@dimforge/rapier3d-compat";
import {
  BufferAttribute,
  BufferGeometry,
  type Camera,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  Object3D,
  PerspectiveCamera,
  Vector3,
  type Quaternion,
  type Scene,
} from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import {
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  cross,
  length as lengthOf,
  max,
  min,
  normalize,
  positionLocal,
  sign,
  uniform,
  varying,
  vec4,
} from "../gpu/shader";
import { MeshStandardNodeMaterial } from "../gpu";
import { GRAPHICS } from "../device";
import type { GraphicsSettings } from "../graphics";
import { log, warn } from "../log";
import { FrameWork } from "../game/frameWork";
import { PROP_GROUPS } from "../physics/groups";
import { reanchorCollider } from "../physics/reanchor";
import { postParts } from "./postLook";
import { sharedDraco } from "../render/draco";
import { retireObject } from "../render/retire";
import { DeckOverhead, MAX_MARGIN, poleReachesDeck } from "./deckOverhead";
import { KerbLine } from "./kerbLine";
import { carriagewayWidth } from "./laneChange";
import { postPart } from "./signClash/gather";
import type { ClashPart } from "./signClash/rules";
import { POSTER_REACH, PolePosters } from "./polePosters";
import { GIRDER_DEPTH } from "../expressway/assumptions";
import {
  ARTERIAL_FROM,
  BAND_RULE,
  CLOSURE_SHARE,
  CORNER_CLEARANCE,
  CROSSWALK_CLEARANCE,
  DROP_LINE,
  DROP_SHARE,
  FURNITURE_CLEARANCE,
  MAX_SPAN,
  MOVE_IN_SETBACK,
  POLE_FREE_DISTRICTS,
  POLE_SETBACK,
  POLE_SPACING,
  SAG_RATIO,
  SPAN_ROADSIDE,
  TRANSFORMER_SHARE,
  type PoleFreeDistrict,
} from "./polesAssumptions";
import { RoadInstances } from "./roadInstances";
import { hasRoadside } from "./roadClass";
import { DECK_REACH, leftOf, type RoadGraph, type RoadLine, type Segment } from "./roads";
import { lampSpecFor, sidesFor, stations } from "./streetLights";
import { POLE_SPEC } from "./utilityPoleSpec";

/**
 * 電柱 and 電線 along Tokyo's residential streets: concrete distribution poles on one side of every
 * ground street that is neither an arterial (国道・都道 or a 幅員 of 13 m and more, whose lines the
 * city has put underground) nor in a district undergrounded as a whole (丸の内, 汐留, 臨海副都心 …),
 * every ~30 m just behind the road edge (道路法施行令 第11条: 路端に近接, the same side for one line),
 * with the 高圧・低圧・通信 wires hung between them in a sag, across the streets they meet at a
 * junction, and a few 引込線 to the houses. See knowledge/utility-poles.md for the sources, the
 * assumptions (polesAssumptions.ts) and the measurements.
 *
 * How it is drawn: the poles are a handful of InstancedMeshes (one per part of
 * public/models/utility_pole.glb: shaft, band, hardware, insulators, transformer, closure), refilled
 * with the poles near the camera, and one plain far pole for the rest; the wires are ribbons merged
 * per 150 m tile, built only for the tiles near the camera, whose vertex shader widens each wire to
 * at least about a pixel and fades it by how much it was widened. Why not draw the wires as they are:
 * a 14 mm wire is under a pixel past ~15 m, and with no TAA such a thin triangle flickers in and out
 * as the car moves. Why not three's Line2: its width is in pixels at every distance, so a wire
 * close by would be as thin as one far off.
 */

// ---------- placement (pure: tests/utilityPoles.test.ts) ----------

/** Something on the street a pole must keep clear of (sign post, signal pole, lamp, hydrant). */
export type Obstacle = { x: number; z: number };

/** Why a station along a street got no pole. */
export type SkipReason =
  | "arterial"
  | "district"
  | "bridge"
  | "carriageway"
  | "corner"
  | "clearance"
  | "crosswalk";
const SKIP_REASONS: readonly SkipReason[] = [
  "arterial",
  "district",
  "bridge",
  "carriageway",
  "corner",
  "clearance",
  "crosswalk",
];

export type PoleSite = {
  x: number;
  z: number;
  /** Unit vector from the pole towards the carriageway (the 腕金's +Z). */
  ax: number;
  az: number;
  /** Half the street's GSI 幅員: the road edge is this far from the centreline. */
  half: number;
  /** Beyond the GSI edge in metres, including the step out onto PLATEAU's paving. */
  setback: number;
  /** A later building may take this spot. Only move in if the foot will still clear the road. */
  canMoveIn: boolean;
  /** The street it stands on, the station along it, and the side (+1 left of the points' order). */
  seg: Segment;
  s: number;
  side: 1 | -1;
  /** In [0, 1), from where it stands on the earth (lon/lat), not from the local frame. */
  seed: number;
  transformer: boolean;
  closure: boolean;
  /** Carries the yellow-and-black 電柱標識板 (BAND_RULE: where a vehicle comes close). */
  band: boolean;
  /** Deck surfaces over the foot and over the end of the arm (empty off the expressway). */
  overhead: { foot: number[]; head: number[] };
};

/** Two poles a set of wires hangs between; `crossing` when the span passes over a street. */
export type PoleSpan = { a: number; b: number; crossing: boolean; overhead: number[] };

export type PolePlan = { poles: PoleSite[]; spans: PoleSpan[]; skipped: Record<SkipReason, number> };

export type PlanInput = {
  /** PLATEAU's carriageways, junctions and the paving drawn over them. */
  kerb?: KerbLine;
  /** Sign posts, signal poles, lamps, hydrants: kept FURNITURE_CLEARANCE away. */
  furniture?: readonly Obstacle[];
  /** 横断歩道 centres: kept CROSSWALK_CLEARANCE away. */
  crosswalks?: readonly Obstacle[];
  districts?: readonly PoleFreeDistrict[];
};

type PlaceGraph = Pick<
  RoadGraph,
  "segments" | "nodes" | "sample" | "carriagewaysAt" | "nearestOn" | "surfaceY"
>;

/**
 * 国道・都道, or a street as wide as one: the city's lines run under it. (The expressway is not a
 * street with a roadside at all: streetWithoutPoles leaves it out before this is asked.)
 */
export function isArterial(line: RoadLine): boolean {
  const isRouteRoad = line.kind === "national" || line.kind === "prefectural";
  return isRouteRoad || line.width >= ARTERIAL_FROM.value;
}

/** The lon/lat of a line's middle point (by index), for the district test. */
export function lineMiddle(line: RoadLine): [number, number] {
  const n = line.coords.length / 2;
  const i = Math.floor((n - 1) / 2);
  const j = Math.min(n - 1, i + 1);
  const isOdd = n % 2 === 1;
  if (isOdd) return [line.coords[i * 2], line.coords[i * 2 + 1]];
  return [
    (line.coords[i * 2] + line.coords[j * 2]) / 2,
    (line.coords[i * 2 + 1] + line.coords[j * 2 + 1]) / 2,
  ];
}

export function inPoleFreeDistrict(
  lon: number,
  lat: number,
  districts: readonly PoleFreeDistrict[] = POLE_FREE_DISTRICTS.value,
): PoleFreeDistrict | null {
  return districts.find((d) => lat >= d.south && lat <= d.north && lon >= d.west && lon <= d.east) ?? null;
}

/** Why a street carries no poles at all, or null when it does. Not a street on the ground: "none". */
export function streetWithoutPoles(
  line: RoadLine,
  districts: readonly PoleFreeDistrict[] = POLE_FREE_DISTRICTS.value,
): SkipReason | "none" | null {
  if (!hasRoadside(line)) return "none";
  const isOverWater = line.bridge === true || line.tunnel === true;
  if (isOverWater) return "bridge";
  if (isArterial(line)) return "arterial";
  const [lon, lat] = lineMiddle(line);
  if (inPoleFreeDistrict(lon, lat, districts)) return "district";
  return null;
}

/** A number in [0, 1) from two others (positions in 1e-5° steps). */
export function hashUnit(a: number, b: number): number {
  return ((((Math.round(a) * 73856093) ^ (Math.round(b) * 19349663)) >>> 0) % 1_000_003) / 1_000_003;
}

/** The side of a street its poles stand on: the one its lamps do not (streetLights sidesFor). */
export function poleSide(line: RoadLine, dir: Vector3): 1 | -1 {
  const spec = lampSpecFor(line);
  const lit = spec ? sidesFor(spec, dir)[0].side : 1;
  return -lit as 1 | -1;
}

/** Points kept in 16 m cells, for "is anything within r of here" (the kerbside plan uses it too). */
export class PointGrid {
  private readonly cells = new Map<string, Obstacle[]>();
  private static readonly CELL = 16;

  add(p: Obstacle): void {
    const k = `${Math.floor(p.x / PointGrid.CELL)},${Math.floor(p.z / PointGrid.CELL)}`;
    const list = this.cells.get(k);
    if (list) list.push(p);
    else this.cells.set(k, [p]);
  }

  /** The points within r of (x, z). */
  within(x: number, z: number, r: number): Obstacle[] {
    const found: Obstacle[] = [];
    const cx = Math.floor(x / PointGrid.CELL);
    const cz = Math.floor(z / PointGrid.CELL);
    const reach = Math.ceil(r / PointGrid.CELL);
    for (let i = cx - reach; i <= cx + reach; i++)
      for (let j = cz - reach; j <= cz + reach; j++)
        for (const p of this.cells.get(`${i},${j}`) ?? [])
          if (Math.hypot(p.x - x, p.z - z) < r) found.push(p);
    return found;
  }

  near(x: number, z: number, r: number): boolean {
    const cx = Math.floor(x / PointGrid.CELL);
    const cz = Math.floor(z / PointGrid.CELL);
    const reach = Math.ceil(r / PointGrid.CELL);
    for (let i = cx - reach; i <= cx + reach; i++)
      for (let j = cz - reach; j <= cz + reach; j++)
        for (const p of this.cells.get(`${i},${j}`) ?? []) {
          const isNear = Math.hypot(p.x - x, p.z - z) < r;
          if (isNear) return true;
        }
    return false;
  }
}

/** Shifts tried along the street (m) when a station's own spot is taken. */
const SHIFTS = [0, 3, -3, 6, -6];
/** Pole radius at the ground plus a little: what must stay off another street's carriageway. */
const FOOT = POLE_SPEC.radiusGround + 0.1;

// The centre alone misses a foot straddling a kerb. The four probes enclose the
// collider even where the edge crosses it diagonally (FOOT / √2 > radiusGround).
function onAsphalt(kerb: KerbLine, x: number, z: number): boolean {
  const isUnknown = kerb === KerbLine.none;
  if (isUnknown) return false;
  return (
    kerb.isOnAsphalt(x, z) ||
    kerb.isOnAsphalt(x + FOOT, z) ||
    kerb.isOnAsphalt(x - FOOT, z) ||
    kerb.isOnAsphalt(x, z + FOOT) ||
    kerb.isOnAsphalt(x, z - FOOT)
  );
}

/**
 * Stations along a street `length` long for spacing `spacing`, kept `fromReach` / `toReach` clear of
 * its ends (a junction's corner; 0 at a free end or a join). As many as the lamps' stations() would
 * put there (round(length / spacing), at least one), but a junction end gets its pole right at the
 * edge of the corner, so the wires of the streets meeting there go round it over the junction; a free
 * end keeps half a spacing, so the poles of two segments that continue each other stand about one
 * spacing apart. Why not add a corner pole on top of the stations: it put a third more poles up.
 */
export function poleStations(length: number, spacing: number, fromReach: number, toReach: number): number[] {
  const a = fromReach;
  const b = length - toReach;
  const room = b - a;
  if (room < 0) return [];
  const isFromJunction = fromReach > 0;
  const isToJunction = toReach > 0;
  const plain = stations(length, spacing);
  const count = plain.length;
  if (count === 0) return isFromJunction || isToJunction ? [isFromJunction ? a : b] : [];
  if (!isFromJunction && !isToJunction) return plain;
  if (count === 1) return [isFromJunction ? a : b];
  const freeEnds = (isFromJunction ? 0 : 0.5) + (isToJunction ? 0 : 0.5);
  const gap = room / (count - 1 + freeEnds);
  const first = a + (isFromJunction ? 0 : gap / 2);
  return Array.from({ length: count }, (_, k) => first + k * gap);
}

/** Why a pole carries the 電柱標識板, or null for a plain grey pole (BAND_RULE). */
export type BandReason = "corner" | "narrow" | "bend" | "other";

/**
 * Whether the pole at station `s` of `seg` carries the striped 電柱標識板, and why: by a junction's
 * corner (`fromReach` / `toReach` > 0 at a junction end, as poleStations() takes them), on a street
 * BAND_RULE.narrowWidth wide or narrower, where the street bends, or for a share of the rest from the
 * pole's seed. Pure, so the same pole gets the same sleeve from any frame origin.
 */
export function poleBand(
  graph: Pick<PlaceGraph, "sample">,
  seg: Segment,
  s: number,
  fromReach: number,
  toReach: number,
  seed: number,
): BandReason | null {
  const rule = BAND_RULE.value;
  const isByFromCorner = fromReach > 0 && s - fromReach <= rule.cornerReach;
  const isByToCorner = toReach > 0 && seg.length - s - toReach <= rule.cornerReach;
  if (isByFromCorner || isByToCorner) return "corner";
  if (seg.line.width <= rule.narrowWidth) return "narrow";
  const back = graph.sample(seg, Math.max(0, s - rule.bendSpan)).dir;
  const ahead = graph.sample(seg, Math.min(seg.length, s + rule.bendSpan)).dir;
  const cos = Math.min(1, Math.max(-1, back.x * ahead.x + back.z * ahead.z));
  const turn = (Math.acos(cos) * 180) / Math.PI;
  if (turn >= rule.bendDeg) return "bend";
  if (hashUnit(seed * 1e6, 41) < rule.otherShare) return "other";
  return null;
}

export function planPoles(graph: PlaceGraph, input: PlanInput = {}): PolePlan {
  const steps = planPoleSteps(graph, input);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

/**
 * Stations every POLE_SPACING along each street with poles (stations(): half a spacing in from each
 * end, so segments meet about one spacing apart), each on the side its lamps leave free, then the
 * spans: along each street, and at each junction a shortest tree between the end poles of the
 * streets meeting there (no span over MAX_SPAN, none across an arterial).
 */
export function* planPoleSteps(graph: PlaceGraph, input: PlanInput = {}): Generator<void, PolePlan> {
  const kerb = input.kerb ?? KerbLine.none;
  const districts = input.districts ?? POLE_FREE_DISTRICTS.value;
  const skipped = Object.fromEntries(SKIP_REASONS.map((r) => [r, 0])) as Record<SkipReason, number>;
  const furniture = new PointGrid();
  for (const p of input.furniture ?? []) furniture.add(p);
  const crosswalks = new PointGrid();
  for (const p of input.crosswalks ?? []) crosswalks.add(p);
  const placed = new PointGrid();
  const decks = new DeckOverhead(graph);
  const poles: PoleSite[] = [];
  const bySeg = new Map<number, number[]>();
  // Room each junction's corner keeps: the widest other street's half width plus the clearance.
  const cornerReach = (node: number, own: Segment): number => {
    const ids = graph.nodes.get(node) ?? [];
    const isJunction = ids.length >= 3;
    if (!isJunction) return 0;
    let widest = 0;
    for (const id of ids) {
      if (id === own.id) continue;
      widest = Math.max(widest, graph.segments[id].line.width / 2);
    }
    return widest + CORNER_CLEARANCE.value + 0.5;
  };
  const probe = new Vector3();
  const moved = new Vector3();
  const out = new Vector3();
  const crosswalkAt = new Vector3();
  for (const seg of graph.segments) {
    yield;
    const why = streetWithoutPoles(seg.line, districts);
    if (why === "none") continue;
    if (why !== null) {
      const along = stations(seg.length, POLE_SPACING.value);
      skipped[why] += along.length;
      continue;
    }
    const half = seg.line.width / 2;
    const side = poleSide(seg.line, graph.sample(seg, seg.length / 2).dir);
    const fromReach = cornerReach(seg.from, seg);
    const toReach = cornerReach(seg.to, seg);
    const along = poleStations(seg.length, POLE_SPACING.value, fromReach, toReach);
    const wanted = half + POLE_SETBACK.value;
    for (const s0 of along) {
      let first: SkipReason | null = null;
      let site: PoleSite | null = null;
      for (const shift of SHIFTS) {
        let lateral = wanted;
        const s = s0 + shift;
        const isOff = s < 0.5 || s > seg.length - 0.5;
        if (isOff) continue;
        const reason = (() => {
          const isCorner = s < fromReach - 1e-6 || seg.length - s < toReach - 1e-6;
          if (isCorner) return "corner" as const;
          const { pos, dir } = graph.sample(seg, s);
          leftOf(dir, side * lateral, out);
          probe.set(pos.x + out.x, 0, pos.z + out.z);
          const crossesStreet = graph.carriagewaysAt(probe, FOOT).length > 0;
          if (crossesStreet) return "carriageway" as const;
          // At 高円寺駅 the actual carriageway reaches almost 4 m past the GSI edge.
          // Keep clear shoulders unchanged; only step out onto known paving.
          const onRoad = onAsphalt(kerb, probe.x, probe.z);
          if (onRoad) {
            const setback = POLE_SETBACK.value;
            lateral = kerb.across(seg, pos, dir, side, wanted, setback, setback, true);
            const noPavingAhead = lateral <= wanted;
            if (noPavingAhead) return "carriageway" as const;
            leftOf(dir, side * lateral, out);
            probe.set(pos.x + out.x, 0, pos.z + out.z);
            const isBlocked =
              onAsphalt(kerb, probe.x, probe.z) || graph.carriagewaysAt(probe, FOOT).length > 0;
            if (isBlocked) return "carriageway" as const;
          }
          // A crosswalk on this street (its centre on the centreline) closer along it than the clearance.
          const isByCrosswalk = crosswalks
            .within(probe.x, probe.z, lateral + CROSSWALK_CLEARANCE.value + 2)
            .some((c) => {
              const on = graph.nearestOn(seg, crosswalkAt.set(c.x, 0, c.z));
              return on.dist < half + 1 && Math.abs(on.s - s) < CROSSWALK_CLEARANCE.value;
            });
          if (isByCrosswalk) return "crosswalk" as const;
          const isCrowded =
            furniture.near(probe.x, probe.z, FURNITURE_CLEARANCE.value) ||
            placed.near(probe.x, probe.z, FURNITURE_CLEARANCE.value);
          if (isCrowded) return "clearance" as const;
          return null;
        })();
        if (reason) {
          first ??= reason;
          continue;
        }
        const ax = -out.x / lateral;
        const az = -out.z / lateral;
        // Check in this plan's frame: a reanchor before the building arrives
        // would put a late query outside the original kerb index.
        const inward = POLE_SETBACK.value - MOVE_IN_SETBACK.value;
        moved.set(probe.x + ax * inward, 0, probe.z + az * inward);
        const canMoveIn =
          lateral === wanted &&
          !onAsphalt(kerb, moved.x, moved.z) &&
          graph
            .carriagewaysAt(moved, FOOT)
            .every(
              ({ seg: road }) =>
                graph.nearestOn(road, moved).dist >= carriagewayWidth(road) / 2 + POLE_SPEC.radiusGround,
            );
        const seed = hashUnit(seg.line.coords[0] * 1e5 + s, seg.line.coords[1] * 1e5 + side);
        const armEnd = POLE_SPEC.high.armCentre + POLE_SPEC.high.armLength / 2;
        site = {
          x: probe.x,
          z: probe.z,
          ax,
          az,
          half,
          setback: lateral === wanted ? POLE_SETBACK.value : lateral - half,
          canMoveIn,
          seg,
          s,
          side,
          seed,
          transformer: hashUnit(seed * 1e6, 17) < TRANSFORMER_SHARE.value,
          closure: hashUnit(seed * 1e6, 29) < CLOSURE_SHARE.value,
          band: poleBand(graph, seg, s, fromReach, toReach, seed) !== null,
          overhead: decks.isEmpty
            ? { foot: [], head: [] }
            : {
                foot: decks.surfacesOver(probe.x, probe.z, MAX_MARGIN),
                head: decks.surfacesOver(probe.x + ax * armEnd, probe.z + az * armEnd, DECK_REACH),
              },
        };
        break;
      }
      if (!site) {
        skipped[first ?? "clearance"]++;
        continue;
      }
      const id = poles.length;
      poles.push(site);
      placed.add(site);
      const list = bySeg.get(seg.id);
      if (list) list.push(id);
      else bySeg.set(seg.id, [id]);
    }
  }
  yield;
  const spans = yield* spanSteps(graph, poles, bySeg, decks);
  return { poles, spans, skipped };
}

function* spanSteps(
  graph: PlaceGraph,
  poles: PoleSite[],
  bySeg: Map<number, number[]>,
  decks: DeckOverhead,
): Generator<void, PoleSpan[]> {
  const spans: PoleSpan[] = [];
  const seen = new Set<string>();
  const mid = new Vector3();
  const pointA = new Vector3();
  const pointB = new Vector3();
  /**
   * The span between two poles, or null where none may hang: longer than MAX_SPAN, over an
   * arterial, or (between two streets) cutting across a corner plot instead of following the
   * streets: every point of it must lie over a carriageway or within SPAN_ROADSIDE beside it.
   */
  const spanOf = (a: number, b: number): PoleSpan | null => {
    const pa = poles[a];
    const pb = poles[b];
    const length = Math.hypot(pa.x - pb.x, pa.z - pb.z);
    if (length > MAX_SPAN.value || a === b) return null;
    pointA.set(pa.x, 0, pa.z);
    pointB.set(pb.x, 0, pb.z);
    const isOwnStreet = pa.seg === pb.seg;
    const band = POLE_SETBACK.value + SPAN_ROADSIDE.value;
    let crossing = false;
    const pieces = Math.max(4, Math.ceil(length / 2));
    const overhead: number[] = [];
    for (let k = 1; k < pieces; k++) {
      const t = k / pieces;
      mid.set(pa.x + (pb.x - pa.x) * t, 0, pa.z + (pb.z - pa.z) * t);
      for (const hit of graph.carriagewaysAt(mid, 0)) {
        if (isArterial(hit.seg.line)) return null;
        // Over a street when the two ends lie on opposite sides of it (its own street too).
        const sideA = graph.nearestOn(hit.seg, pointA).lateral;
        const sideB = graph.nearestOn(hit.seg, pointB).lateral;
        if (Math.sign(sideA) !== Math.sign(sideB)) crossing = true;
      }
      const isOverPlot = !isOwnStreet && graph.carriagewaysAt(mid, band).length === 0;
      if (isOverPlot) return null;
      const isSampled = k % 4 === 0 || k === Math.floor(pieces / 2);
      if (!decks.isEmpty && isSampled) overhead.push(...decks.surfacesOver(mid.x, mid.z, DECK_REACH));
    }
    return { a, b, crossing, overhead };
  };
  const push = (a: number, b: number) => {
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (seen.has(key)) return;
    const s = spanOf(a, b);
    if (!s) return;
    seen.add(key);
    spans.push(s);
  };
  // Along each street, in station order; and the end poles of each street at its two nodes.
  const ends = new Map<number, number[]>();
  const addEnd = (node: number, id: number) => {
    const list = ends.get(node);
    if (!list) ends.set(node, [id]);
    else if (!list.includes(id)) list.push(id);
  };
  for (const [segId, ids] of bySeg) {
    yield;
    const seg = graph.segments[segId];
    const sorted = ids.toSorted((i, j) => poles[i].s - poles[j].s);
    for (let k = 1; k < sorted.length; k++) push(sorted[k - 1], sorted[k]);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const reach = POLE_SPACING.value;
    if (poles[first].s <= reach) addEnd(seg.from, first);
    if (seg.length - poles[last].s <= reach) addEnd(seg.to, last);
  }
  // Prim's tree over each node's end poles, by the spans that may hang: the wires go on round the
  // corner and across (an end pole no allowed span reaches is left out of the tree).
  for (const ids of ends.values()) {
    if (ids.length < 2) continue;
    yield;
    const allowed = new Map<string, PoleSpan>();
    for (const a of ids)
      for (const b of ids) {
        if (a >= b) continue;
        const s = spanOf(a, b);
        if (s) allowed.set(`${a}:${b}`, s);
      }
    const inTree = new Set([ids[0]]);
    while (inTree.size < ids.length) {
      let best: [number, number, number] | null = null;
      for (const a of inTree)
        for (const b of ids) {
          if (inTree.has(b)) continue;
          const key = a < b ? `${a}:${b}` : `${b}:${a}`;
          if (!allowed.has(key)) continue;
          const d = Math.hypot(poles[a].x - poles[b].x, poles[a].z - poles[b].z);
          if (!best || d < best[2]) best = [a, b, d];
        }
      if (!best) {
        const rest = ids.find((id) => !inTree.has(id));
        if (rest === undefined) break;
        inTree.add(rest);
        continue;
      }
      inTree.add(best[1]);
      push(best[0], best[1]);
    }
  }
  return spans;
}

/** Whether a pole on `ground` would reach into a viaduct over it (streetLights isUnderDeck). */
export function poleUnderDeck(site: Pick<PoleSite, "overhead">, ground: number): boolean {
  const isFootCovered = site.overhead.foot.some((y) => y > ground - 0.5);
  if (isFootCovered) return true;
  return poleReachesDeck(site.overhead.head, ground, ground + POLE_SPEC.height + GIRDER_DEPTH.value);
}

// ---------- wires ----------

export type WireClass = "high" | "low" | "comm" | "drop";

/** Where each wire is held on a pole, in the pole's frame (y up, z towards the road). */
export function wireHolds(quality: UtilityPoleQuality): Array<{ cls: WireClass; y: number; z: number }> {
  const h = POLE_SPEC.high;
  const high = h.z.map((z) => ({ cls: "high" as const, y: h.armY + 0.0375 + h.insulator, z }));
  const lowAll = POLE_SPEC.low.y.map((y) => ({ cls: "low" as const, y, z: POLE_SPEC.low.z + 0.03 }));
  const commAll = POLE_SPEC.comm.y.map((y) => ({ cls: "comm" as const, y, z: POLE_SPEC.comm.z }));
  if (quality === "simple") return [...high, lowAll[1], commAll[0]];
  return [...high, ...lowAll, ...commAll];
}

/** A wire's run between two poles, in plan. */
export type WireRun = { ax: number; az: number; bx: number; bz: number };

/**
 * Each wire's run as a line in plan: where it is held on the 腕金 and the racks, not the poles' axes (the
 * innermost 高圧 runs 0.7 m nearer the walls).
 */
export function wireRuns(
  poles: ReadonlyArray<Pick<PoleSite, "x" | "z" | "ax" | "az">>,
  spans: ReadonlyArray<Pick<PoleSpan, "a" | "b">>,
): WireRun[] {
  // The classes held at about the same distance from the axis are one line.
  const offsets = [...new Set(wireHolds("full").map((h) => Math.round(h.z * 10) / 10))];
  return spans.flatMap(({ a, b }) => {
    const from = poles[a];
    const to = poles[b];
    return offsets.map((z) => ({
      ax: from.x + from.ax * z,
      az: from.z + from.az * z,
      bx: to.x + to.ax * z,
      bz: to.z + to.az * z,
    }));
  });
}

/** Height below the chord at `t` of a span `length` long sagging SAG_RATIO (a parabola). */
export function sagAt(t: number, length: number, ratio = SAG_RATIO.value): number {
  return 4 * ratio * length * t * (1 - t);
}

/** Lowest point (y) of a wire from height ya to yb over a span `length` long. */
export function lowestOfSpan(ya: number, yb: number, length: number, ratio = SAG_RATIO.value): number {
  let low = Infinity;
  for (let k = 0; k <= 32; k++) {
    const t = k / 32;
    low = Math.min(low, ya + (yb - ya) * t - sagAt(t, length, ratio));
  }
  return low;
}

/** Pieces each span's wire is cut into (the sag is a smooth curve; 8 is enough at 30 m). */
const PIECES = 8;

/**
 * Collects wire ribbons: each wire is a strip of (PIECES + 1) × 2 vertices on its centreline, the
 * two of a pair told apart by the sign of aWire.w (|w| is the radius); the shader moves them apart.
 */
export class WireBuilder {
  private positions: number[] = [];
  private wires: number[] = [];
  private index: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  /** A wire from a to b sagging `sag` at its middle (a parabola in the vertical). */
  add(a: Vector3, b: Vector3, radius: number, sag: number): void {
    const base = this.vertexCount;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    for (let k = 0; k <= PIECES; k++) {
      const t = k / PIECES;
      const x = a.x + dx * t;
      const y = a.y + dy * t - 4 * sag * t * (1 - t);
      const z = a.z + dz * t;
      // Tangent: the chord plus the slope of the sag.
      const ty = dy - 4 * sag * (1 - 2 * t);
      const len = Math.hypot(dx, ty, dz) || 1;
      for (const side of [-1, 1]) {
        this.positions.push(x, y, z);
        this.wires.push(dx / len, ty / len, dz / len, side * radius);
      }
    }
    for (let k = 0; k < PIECES; k++) {
      const i = base + k * 2;
      this.index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    }
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    const n = this.vertexCount;
    g.setAttribute("position", new BufferAttribute(new Float32Array(this.positions), 3));
    g.setAttribute("aWire", new BufferAttribute(new Float32Array(this.wires), 4));
    // Lit as from above: a wire is too thin for its own facing to show.
    const normals = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) normals[i * 3 + 1] = 1;
    g.setAttribute("normal", new BufferAttribute(normals, 3));
    const index = n > 65535 ? new Uint32Array(this.index) : new Uint16Array(this.index);
    g.setIndex(new BufferAttribute(index, 1));
    return g;
  }
}

/** World size of a pixel at 1 m (2·tan(fov/2) / drawing height), written each frame. */
const pixelAtOneMetre = uniform(0.001);

/**
 * The wires' material: each ribbon is pushed out across the view, to its radius or to 0.75 px,
 * whichever is wider, and drawn with the coverage that leaves (radius ÷ drawn half width), so a far
 * wire fades instead of flickering. Lit (a day sky behind it shows it dark, the night makes it dark),
 * with the scene's fog.
 */
function wireMaterial(): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial({ color: 0x17181a, roughness: 0.6, metalness: 0.15 });
  m.transparent = true;
  m.depthWrite = false;
  const a = attribute<"vec4">("aWire", "vec4");
  const radius = abs(a.w);
  const toEye = cameraPosition.sub(positionLocal);
  const dist = lengthOf(toEye);
  const across = cross(a.xyz, toEye);
  const unit = across.div(max(lengthOf(across), 1e-4));
  const half = max(radius, dist.mul(pixelAtOneMetre).mul(0.75));
  m.positionNode = positionLocal.add(unit.mul(sign(a.w).mul(half)));
  m.opacityNode = min(varying(radius.div(half)).mul(1.15), 1);
  m.normalNode = normalize(cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz);
  return m;
}

// ---------- the poles in the world ----------

export type UtilityPoleQuality = GraphicsSettings["utilityPoles"];

/**
 * Per quality: near-model distance, far-pole distance, wire distance and the distance within which
 * the 引込線 are added (m from the camera). Why the wires stop at 360 m: at 720 px a 14 mm wire is
 * drawn under 5 % opaque past ~130 m, and nothing of it shows past ~350 m. The 引込線 wait until the
 * buildings' colliders are there to find a wall by (config.ts: 260 m round the car).
 */
export const POLE_LOD: Record<
  UtilityPoleQuality,
  { near: number; far: number; wires: number; drops: number }
> = {
  full: { near: 110, far: 1400, wires: 360, drops: 200 },
  simple: { near: 60, far: 400, wires: 220, drops: 0 },
};

export type UtilityPoleDeps = {
  groundAt: (x: number, z: number) => number | null;
  /** Open ground at (x, z) on `g`, not inside a building (a ray down onto the colliders). */
  isOpen: (x: number, z: number, g: number) => boolean;
  /** Inside a cut's hole (groundCuts). */
  isCut?: (x: number, z: number) => boolean;
  /** The drawing buffer's height in pixels, for the wires' pixel width. */
  viewHeight: () => number;
  /** ?posters=off: no 貼り紙 or はり札 on the poles (polePosters.ts). */
  postersOff?: boolean;
};

type Pole = PoleSite & {
  ground: number | null;
  hidden: boolean;
  collider: RAPIER.Collider | null;
  /** Wire tiles its spans are drawn in; `home` is the one its 引込線 are drawn in. */
  tiles: Set<Tile>;
  home: Tile | null;
};

type Part = Array<{ geometry: BufferGeometry; material: Material }>;
type Kit = {
  body: Part;
  band: Part;
  hardware: Part;
  insulators: Part;
  transformer: Part;
  closure: Part;
  far: Part;
};

/**
 * A group of spans drawn as one mesh. Its centre moves with the frame (reanchor), so which spans it
 * holds never changes after a rebuild. `withDrops`: the mesh holds the 引込線 (built near enough).
 */
type Tile = {
  spans: number[];
  mesh: Mesh | null;
  dirty: boolean;
  /** Built since it was last dropped (a tile with no span to hang has no mesh, and is still built). */
  built: boolean;
  x: number;
  z: number;
  withDrops: boolean;
};

/** Wire tiles (m). */
const TILE = 150;
/** Room for the near parts' instances (poles within POLE_LOD.near): grown when outrun. */
const NEAR_CAPACITY = 512;
/** Where the stand-in instances wait until the first refill (below any street). */
const UNDERGROUND = new Matrix4().makeTranslation(0, -60, 0);

export class UtilityPoles {
  /** Debug switch (window.__game.utilityPoles.enabled) for A/B checks: off hides poles and wires. */
  enabled = true;
  /** Hidden (not taken down) until this time (performance.now ms): the views' hide (suppress). */
  private hiddenUntil = -Infinity;
  private kit: Kit | null = null;
  private hasFailed = false;
  private plan: PolePlan | null = null;
  private poles: Pole[] = [];
  private tiles: Tile[] = [];
  private builtTiles = 0;
  private readonly instances = new RoadInstances();
  private nearMeshes: Array<{ mesh: InstancedMesh; only?: "transformer" | "closure" | "band" }> = [];
  private farMeshes: InstancedMesh[] = [];
  private body: RAPIER.RigidBody | null = null;
  private readonly material = wireMaterial();
  /** A tiny wire kept in the scene until a tile is built, so precompile builds the wires' pipeline. */
  private readonly sample: Mesh;
  /** While true, every part keeps an instance underground so precompile builds its pipeline. */
  private isPrewarming = false;
  private readonly tmp = new Object3D();
  // Half a period after the street lights' (2 s from -Infinity): the two never settle in one frame.
  private lastSettle = performance.now() - 1000;
  private lastLod = -Infinity;
  private lodAt = new Vector3(Infinity, 0, Infinity);
  private lodDirty = true;
  private quality: UtilityPoleQuality = GRAPHICS.settings.utilityPoles;
  private readonly loading: Promise<void>;
  /** The 貼り紙 and はり札 on the near poles (refilled with the near parts). */
  readonly posters: PolePosters;

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly deps: UtilityPoleDeps,
  ) {
    this.posters = new PolePosters(scene, deps.postersOff === true);
    const w = new WireBuilder();
    w.add(new Vector3(0, -50, 0), new Vector3(0.01, -50, 0), 0.001, 0);
    this.sample = new Mesh(w.geometry(), this.material);
    this.sample.frustumCulled = false;
    this.sample.matrixAutoUpdate = false;
    scene.add(this.sample);
    this.loading = this.load().catch((error: unknown) => {
      this.hasFailed = true;
      warn("utility_poles_model_failed", { error: String(error) });
    });
  }

  private async load(): Promise<void> {
    const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
    const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/utility_pole.glb`);
    const part = (name: string): Part => {
      const o = gltf.scene.getObjectByName(name);
      if (!o) throw new Error(`utility_pole.glb has no ${name}`);
      // All seven meshes share the pole's origin at the pavement, even the hardware high above it.
      return postParts(o, { stands: true });
    };
    this.kit = {
      body: part("PoleBody"),
      band: part("PoleBand"),
      hardware: part("PoleHardware"),
      insulators: part("PoleInsulators"),
      transformer: part("PoleTransformer"),
      closure: part("PoleClosure"),
      far: part("PoleFar"),
    };
    // A plan made before the model arrived gets its meshes now.
    if (this.plan) this.makeMeshes();
  }

  /** Poles standing (placed, not hidden), for tests and the console. */
  get count(): number {
    return this.poles.filter((p) => !p.hidden).length;
  }

  get spanCount(): number {
    return this.plan?.spans.length ?? 0;
  }

  /** The poles' feet, read-only, for the checks (debug hooks and headless tests). */
  sites(): Array<{
    x: number;
    z: number;
    ax: number;
    az: number;
    half: number;
    hidden: boolean;
    ground: number | null;
    transformer: boolean;
  }> {
    return this.poles.map((p) => ({
      x: p.x,
      z: p.z,
      ax: p.ax,
      az: p.az,
      half: p.half,
      hidden: p.hidden,
      ground: p.ground,
      transformer: p.transformer,
    }));
  }

  /** The poles standing now as the clash rules' boxes (src/world/signClash, family "utility"). */
  debugClashParts(): ClashPart[] {
    return this.poles.flatMap((p, i) =>
      p.hidden || p.ground === null
        ? []
        : [
            postPart(
              "utility",
              String(i),
              "pole",
              { x: p.x, y: p.ground, z: p.z },
              POLE_SPEC.radiusGround,
              POLE_SPEC.height,
            ),
          ],
    );
  }

  /** The wires in plan, for what hangs over the street (signboards.ts). */
  wireLines(): WireRun[] {
    return wireRuns(this.poles, this.plan?.spans ?? []);
  }

  /**
   * Hide poles and wires for the next `ms` (the review views' hide, called every frame while a view
   * is placed). Why not set the meshes' visible from outside: update() sets it every frame.
   */
  suppress(ms = 250): void {
    this.hiddenUntil = performance.now() + ms;
  }

  private get isShown(): boolean {
    return this.enabled && !this.hasFailed && performance.now() > this.hiddenUntil;
  }

  /** Draw calls and triangles of what is shown now (for the performance notes). */
  stats(): { drawCalls: number; triangles: number; wireTiles: number; wireVertices: number } {
    let drawCalls = 0;
    let triangles = 0;
    const count = (geometry: BufferGeometry, instances: number) => {
      const index = geometry.index;
      const tris = (index ? index.count : geometry.getAttribute("position").count) / 3;
      drawCalls++;
      triangles += tris * instances;
    };
    for (const { mesh } of this.nearMeshes)
      if (mesh.visible && mesh.count > 0) count(mesh.geometry, mesh.count);
    for (const mesh of this.farMeshes) if (mesh.visible && mesh.count > 0) count(mesh.geometry, mesh.count);
    let wireTiles = 0;
    let wireVertices = 0;
    for (const t of this.tiles) {
      if (!t.mesh?.visible) continue;
      wireTiles++;
      wireVertices += t.mesh.geometry.getAttribute("position").count;
      count(t.mesh.geometry, 1);
    }
    return { drawCalls, triangles, wireTiles, wireVertices };
  }

  rebuild(graph: RoadGraph | null, input: PlanInput = {}): void {
    for (const _ of this.rebuildSteps(graph, input)) {
      /* synchronous compatibility path */
    }
  }

  rebuildAsync(graph: RoadGraph | null, input: PlanInput, work: FrameWork): Promise<void> {
    return work.run(this.rebuildSteps(graph, input));
  }

  /** Resolves once the model and the posters' artwork have loaded (or failed to). */
  ready(): Promise<void> {
    return Promise.all([this.loading, this.posters.ready()]).then(() => undefined);
  }

  /**
   * Around precompile (main.ts): while on, every part keeps one instance underground and the wires'
   * sample stays, so their pipelines are built on the loading screen even with no pole in reach.
   */
  setPrewarm(on: boolean): void {
    this.isPrewarming = on;
    this.lodDirty = true;
    this.lastLod = -Infinity;
    if (!on) return;
    // precompile runs before the road network's poles are placed: the parts' meshes are made now
    // (a pool of one), and the plan's own makeMeshes grows them later.
    const hasMeshes = this.nearMeshes.length > 0;
    if (!hasMeshes) this.makeMeshes();
    this.refreshInstances(this.lodAt);
    for (const { mesh } of this.nearMeshes) mesh.visible = this.isShown && mesh.count > 0;
    for (const mesh of this.farMeshes) mesh.visible = this.isShown && mesh.count > 0;
    this.posters.setShown(this.isShown, on);
  }

  /**
   * The plan is made first, over as many frames as it takes, while the poles of the last plan stay
   * up; then they are swapped in one slice. Why not clear first (as the street lights do): every
   * pole, wire and collider was gone for the whole planning.
   */
  private *rebuildSteps(graph: RoadGraph | null, input: PlanInput): Generator<void | boolean> {
    if (!graph) {
      this.clear();
      this.instances.end();
      return;
    }
    const t0 = performance.now();
    const plan = yield* planPoleSteps(graph, input);
    this.clear();
    this.plan = plan;
    this.poles = plan.poles.map((site) => ({
      ...site,
      ground: this.deps.groundAt(site.x, site.z),
      hidden: this.deps.isCut?.(site.x, site.z) ?? false,
      collider: null,
      tiles: new Set<Tile>(),
      home: null,
    }));
    this.layTiles();
    // The body stays at the origin: colliders are placed in the current frame and moved one by one on
    // reanchor. Why not move the body (as reanchorBody does): a collider placed after that by settle
    // was offset by the body's move.
    this.body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    if (!this.hasFailed) for (const pole of this.poles) this.placeCollider(pole);
    if (this.kit) this.makeMeshes();
    else this.instances.end();
    this.lodDirty = true;
    this.lastLod = -Infinity;
    log("utility_poles_placed", {
      poles: this.poles.length,
      transformers: this.poles.filter((p) => p.transformer).length,
      closures: this.poles.filter((p) => p.closure).length,
      spans: plan.spans.length,
      crossings: plan.spans.filter((sp) => sp.crossing).length,
      skipped: plan.skipped,
      durationMs: Math.round(performance.now() - t0),
    });
  }

  /**
   * Takes the last plan down. The pooled meshes stay in the scene hidden (RoadInstances.begin) until
   * makeMeshes takes them again, so their identities (and the pipelines keyed by them) survive.
   */
  private clear(): void {
    this.instances.begin();
    this.nearMeshes = [];
    this.farMeshes = [];
    for (const tile of this.tiles) this.dropTileMesh(tile);
    this.tiles = [];
    if (this.body) this.world.removeRigidBody(this.body);
    this.body = null;
    this.poles = [];
    this.plan = null;
    this.posters.begin();
    this.posters.end(false);
  }

  /** Sort the spans into wire tiles by their middles (none built yet: refreshWires builds them). */
  private layTiles(): void {
    const byKey = new Map<string, Tile>();
    for (const [i, span] of (this.plan?.spans ?? []).entries()) {
      const a = this.poles[span.a];
      const b = this.poles[span.b];
      const cx = Math.floor((a.x + b.x) / 2 / TILE);
      const cz = Math.floor((a.z + b.z) / 2 / TILE);
      const key = `${cx},${cz}`;
      let tile = byKey.get(key);
      if (!tile) {
        tile = {
          spans: [],
          mesh: null,
          dirty: true,
          built: false,
          x: (cx + 0.5) * TILE,
          z: (cz + 0.5) * TILE,
          withDrops: false,
        };
        byKey.set(key, tile);
      }
      tile.spans.push(i);
      a.tiles.add(tile);
      b.tiles.add(tile);
      a.home ??= tile;
      b.home ??= tile;
    }
    this.tiles = [...byKey.values()];
  }

  private dropTileMesh(tile: Tile): void {
    tile.built = false;
    if (!tile.mesh) return;
    tile.mesh.geometry.dispose();
    retireObject(tile.mesh);
    tile.mesh = null;
    this.builtTiles--;
  }

  private makeMeshes(): void {
    const kit = this.kit;
    if (!kit) return;
    this.instances.begin();
    const n = Math.max(1, this.poles.length);
    const take = (part: Part, capacity: number, shadow: boolean) =>
      part.map(({ geometry, material }) => {
        const mesh = this.instances.take(geometry, material, capacity);
        mesh.count = 0;
        mesh.frustumCulled = false; // instances span the whole area
        mesh.castShadow = shadow;
        this.scene.add(mesh);
        return mesh;
      });
    const near = Math.min(n, NEAR_CAPACITY);
    this.nearMeshes = [
      ...take(kit.body, near, true).map((mesh) => ({ mesh })),
      ...take(kit.band, near, false).map((mesh) => ({ mesh, only: "band" as const })),
      ...take(kit.hardware, near, true).map((mesh) => ({ mesh })),
      ...take(kit.insulators, near, false).map((mesh) => ({ mesh })),
      ...take(kit.transformer, near, true).map((mesh) => ({ mesh, only: "transformer" as const })),
      ...take(kit.closure, near, false).map((mesh) => ({ mesh, only: "closure" as const })),
    ];
    // Far poles cast no shadow: the shadow pass would take every one of them out to 1.4 km.
    this.farMeshes = take(kit.far, n, false);
    this.instances.end();
    this.lodDirty = true;
    this.lastLod = -Infinity;
  }

  private isLive(pole: Pole): boolean {
    return !pole.hidden && pole.ground !== null && !poleUnderDeck(pole, pole.ground);
  }

  private placeCollider(pole: Pole): void {
    if (pole.collider) this.world.removeCollider(pole.collider, false);
    pole.collider = null;
    if (!this.body || this.hasFailed || !this.isLive(pole) || pole.ground === null) return;
    const h = POLE_SPEC.height;
    pole.collider = this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(h / 2, POLE_SPEC.radiusGround)
        .setTranslation(pole.x, pole.ground + h / 2, pole.z)
        .setCollisionGroups(PROP_GROUPS),
      this.body,
    );
  }

  update(camera: Camera, now: number): void {
    const quality = GRAPHICS.settings.utilityPoles;
    if (quality !== this.quality) {
      this.quality = quality;
      this.lodDirty = true;
      for (const tile of this.tiles) tile.dirty = true;
    }
    const isPerspective = camera instanceof PerspectiveCamera;
    const fov = isPerspective ? camera.fov : 60;
    pixelAtOneMetre.value = (2 * Math.tan((fov * Math.PI) / 360)) / Math.max(1, this.deps.viewHeight());
    const eye = camera.position;
    if (now - this.lastSettle > 2000) {
      this.lastSettle = now;
      this.settle(eye);
    }
    const hasMoved = Math.hypot(eye.x - this.lodAt.x, eye.z - this.lodAt.z) > 6;
    const isDue = now - this.lastLod > 400 && (hasMoved || this.lodDirty);
    if (isDue) {
      this.lastLod = now;
      this.lodAt.copy(eye);
      this.lodDirty = false;
      this.refreshInstances(eye);
    }
    this.refreshWires(eye);
    const isShown = this.isShown;
    for (const { mesh } of this.nearMeshes) mesh.visible = isShown && mesh.count > 0;
    for (const mesh of this.farMeshes) mesh.visible = isShown && mesh.count > 0;
    this.posters.setShown(isShown, this.isPrewarming);
  }

  /** Near poles to the detailed parts, the rest within reach to the far pole. */
  private refreshInstances(eye: Vector3): void {
    const lod = POLE_LOD[this.quality];
    const o = this.tmp;
    const counts = this.nearMeshes.map(() => 0);
    let far = 0;
    const posterReach = POSTER_REACH[this.quality];
    this.posters.begin();
    for (const pole of this.poles) {
      if (!this.isLive(pole) || pole.ground === null) continue;
      const d = Math.hypot(pole.x - eye.x, pole.z - eye.z);
      if (d > lod.far) continue;
      o.position.set(pole.x, pole.ground, pole.z);
      o.rotation.set(0, Math.atan2(pole.ax, pole.az), 0);
      o.scale.setScalar(1);
      o.updateMatrix();
      const isNear = d < lod.near && counts[0] < NEAR_CAPACITY;
      if (!isNear) {
        for (const mesh of this.farMeshes) mesh.setMatrixAt(far, o.matrix);
        far++;
        continue;
      }
      this.nearMeshes.forEach(({ mesh, only }, k) => {
        const isCarried = only === undefined || pole[only];
        if (!isCarried) return;
        mesh.setMatrixAt(counts[k]++, o.matrix);
      });
      if (d < posterReach) this.posters.add(pole.x, pole.ground, pole.z, o.rotation.y, pole.seed, pole.band);
    }
    this.posters.end(this.isPrewarming);
    const finish = (mesh: InstancedMesh, n: number) => {
      const isStandIn = n === 0 && this.isPrewarming;
      if (isStandIn) mesh.setMatrixAt(0, UNDERGROUND);
      mesh.count = isStandIn ? 1 : n;
      mesh.visible = this.isShown && mesh.count > 0;
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16);
      mesh.instanceMatrix.needsUpdate = true;
    };
    this.nearMeshes.forEach(({ mesh }, k) => finish(mesh, counts[k]));
    for (const mesh of this.farMeshes) finish(mesh, far);
  }

  /** Build the wire tiles near the camera (a few a frame), show those in reach, drop the far ones. */
  private refreshWires(eye: Vector3): void {
    const lod = POLE_LOD[this.quality];
    let budget = 3;
    for (const tile of this.tiles) {
      const d = Math.max(0, Math.hypot(tile.x - eye.x, tile.z - eye.z) - TILE * 0.71);
      const isInReach = d < lod.wires;
      const wantsDrops = d < lod.drops && !tile.withDrops;
      // Why `built` and not a mesh: a tile whose poles are all hidden or not grounded yet has none,
      // and was built again every frame, taking the budget from the tiles after it.
      const needsBuild = isInReach && (tile.dirty || !tile.built || wantsDrops) && budget > 0;
      if (needsBuild) {
        budget--;
        this.buildTile(tile, d < lod.drops);
      }
      const isFarGone = tile.mesh !== null && d > lod.wires + TILE * 2;
      if (isFarGone) this.dropTileMesh(tile);
      if (tile.mesh) tile.mesh.visible = this.isShown && isInReach;
    }
    this.sample.visible = this.builtTiles === 0 || this.isPrewarming;
  }

  private holdOf(pole: Pole, y: number, z: number, out: Vector3): Vector3 {
    return out.set(pole.x + pole.ax * z, (pole.ground ?? 0) + y, pole.z + pole.az * z);
  }

  private buildTile(tile: Tile, withDrops: boolean): void {
    tile.dirty = false;
    tile.withDrops = withDrops;
    this.dropTileMesh(tile);
    tile.built = true;
    const plan = this.plan;
    if (!plan || this.hasFailed) return;
    const w = new WireBuilder();
    const holds = wireHolds(this.quality);
    const high = holds.filter((h) => h.cls === "high");
    const rest = holds.filter((h) => h.cls !== "high");
    const pa = new Vector3();
    const pb = new Vector3();
    const across = new Vector3();
    const listA: Vector3[] = high.map(() => new Vector3());
    const listB: Vector3[] = high.map(() => new Vector3());
    for (const i of tile.spans) {
      const span = plan.spans[i];
      const a = this.poles[span.a];
      const b = this.poles[span.b];
      if (!this.isLive(a) || !this.isLive(b) || a.ground === null || b.ground === null) continue;
      const midGround = (a.ground + b.ground) / 2;
      const isUnderDeckSpan = poleReachesDeck(
        span.overhead,
        midGround - 0.5,
        midGround + POLE_SPEC.height + GIRDER_DEPTH.value,
      );
      if (isUnderDeckSpan) continue;
      const length = Math.hypot(a.x - b.x, a.z - b.z);
      const sag = SAG_RATIO.value * length;
      // The three 高圧 wires paired by where they lie across the span, so poles turned against
      // each other (a span across the street) do not cross their wires.
      across.set(b.z - a.z, 0, a.x - b.x).normalize();
      high.forEach((h, k) => {
        this.holdOf(a, h.y, h.z, listA[k]);
        this.holdOf(b, h.y, h.z, listB[k]);
      });
      const byAcross = (v: Vector3) => v.x * across.x + v.z * across.z;
      const sortedA = listA.toSorted((p, q) => byAcross(p) - byAcross(q));
      const sortedB = listB.toSorted((p, q) => byAcross(p) - byAcross(q));
      for (let k = 0; k < high.length; k++) w.add(sortedA[k], sortedB[k], POLE_SPEC.wireRadius.high, sag);
      for (const h of rest) {
        this.holdOf(a, h.y, h.z, pa);
        this.holdOf(b, h.y, h.z, pb);
        const radius = h.cls === "low" ? POLE_SPEC.wireRadius.low : POLE_SPEC.wireRadius.comm;
        w.add(pa, pb, radius, sag);
      }
    }
    if (withDrops && this.quality === "full") this.addDrops(tile, w);
    if (w.vertexCount === 0) return;
    const mesh = new Mesh(w.geometry(), this.material);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    // The shader reads positionLocal as world: the mesh's matrix must stay the identity. Why not move
    // the mesh on reanchor: the geometry is moved instead (reanchor), the matrix never.
    mesh.matrixAutoUpdate = false;
    this.scene.add(mesh);
    tile.mesh = mesh;
    this.builtTiles++;
  }

  /**
   * 引込線: from the lowest 低圧 hold of some poles (each drawn in its home tile only) to a building
   * beside the street (behind the pole, or across the street), ending where the first spot with no
   * open ground (a wall) is: DROP_LINE.behind up behind, DROP_LINE.across up across the street.
   */
  private addDrops(tile: Tile, w: WireBuilder): void {
    const plan = this.plan;
    if (!plan) return;
    const drop = DROP_LINE.value;
    const seen = new Set<number>();
    for (const i of tile.spans)
      for (const id of [plan.spans[i].a, plan.spans[i].b]) {
        if (seen.has(id)) continue;
        seen.add(id);
        const pole = this.poles[id];
        const isHome = pole.home === tile;
        if (!isHome || !this.isLive(pole) || pole.ground === null) continue;
        const isDropping = hashUnit(pole.seed * 1e6, 41) < DROP_SHARE.value;
        if (!isDropping) continue;
        const from = this.holdOf(pole, POLE_SPEC.low.y[2], POLE_SPEC.low.z + 0.03, new Vector3());
        const drops = hashUnit(pole.seed * 1e6, 43) < drop.twoShare ? 2 : 1;
        for (let k = 0; k < drops; k++) {
          const isAcross = hashUnit(pole.seed * 1e6, 47 + k) < drop.acrossShare;
          const sideways = (hashUnit(pole.seed * 1e6, 53 + k) - 0.5) * drop.sideways;
          // Behind the pole: away from the road; across: beyond the far road edge.
          const out = isAcross ? 1 : -1;
          const start = isAcross ? pole.half * 2 + pole.setback + 1 : 1.5;
          for (let d = start; d < start + drop.search; d += 1) {
            const x = pole.x + pole.ax * out * d - pole.az * sideways;
            const z = pole.z + pole.az * out * d + pole.ax * sideways;
            const g = this.deps.groundAt(x, z);
            if (g === null) break;
            const isWall = !this.deps.isOpen(x, z, g);
            if (!isWall) continue;
            const to = new Vector3(x, g + (isAcross ? drop.across : drop.behind), z);
            w.add(from, to, POLE_SPEC.wireRadius.drop, drop.sag);
            break;
          }
        }
      }
  }

  /**
   * The ground and the buildings stream in after the graph: re-seat poles near the camera on it,
   * move one in to the road edge where its spot is built on, and hide those with no room at all.
   */
  private settle(focus: Vector3): void {
    for (const pole of this.poles) {
      const d = Math.hypot(pole.x - focus.x, pole.z - focus.z);
      if (d > 350) continue;
      const g = this.deps.groundAt(pole.x, pole.z);
      if (g === null) continue;
      const wasLive = this.isLive(pole);
      const hasMoved = pole.ground === null || Math.abs(g - pole.ground) > 0.05;
      pole.ground = g;
      let changed = hasMoved;
      const isNear = d < 220;
      const isInCut = this.deps.isCut?.(pole.x, pole.z) ?? false;
      if (isInCut) {
        changed = changed || !pole.hidden;
        pole.hidden = true;
      } else if (isNear && !pole.hidden && !this.deps.isOpen(pole.x, pole.z, g)) {
        this.moveIn(pole);
        changed = true;
      }
      if (!changed && wasLive === this.isLive(pole)) continue;
      this.placeCollider(pole);
      for (const tile of pole.tiles) tile.dirty = true;
      this.lodDirty = true;
    }
  }

  /** A building arrived. Use only the fallback checked against the road at planning time. */
  private moveIn(pole: Pole): void {
    if (pole.canMoveIn) {
      const setback = MOVE_IN_SETBACK.value;
      const shift = pole.setback - setback;
      const x = pole.x + pole.ax * shift;
      const z = pole.z + pole.az * shift;
      const g = this.deps.groundAt(x, z);
      const isFree = g !== null && this.deps.isOpen(x, z, g) && !this.deps.isCut?.(x, z);
      if (isFree) {
        pole.x = x;
        pole.z = z;
        pole.ground = g;
        pole.setback = setback;
        pole.canMoveIn = false;
        return;
      }
    }
    pole.hidden = true;
  }

  reanchor(matrix: Matrix4, rotation: Quaternion): void {
    const point = new Vector3();
    const direction = new Vector3();
    const moveY = (x: number, z: number) => (y: number) => point.set(x, y, z).applyMatrix4(matrix).y;
    // Spans first, while the poles still hold the old frame's positions.
    for (const span of this.plan?.spans ?? []) {
      if (span.overhead.length === 0) continue;
      const a = this.poles[span.a];
      span.overhead = span.overhead.map(moveY(a.x, a.z));
    }
    for (const pole of this.poles) {
      const ground = pole.ground ?? 0;
      const hasDeck = pole.overhead.foot.length > 0 || pole.overhead.head.length > 0;
      if (hasDeck)
        pole.overhead = {
          foot: pole.overhead.foot.map(moveY(pole.x, pole.z)),
          head: pole.overhead.head.map(moveY(pole.x, pole.z)),
        };
      point.set(pole.x, ground, pole.z).applyMatrix4(matrix);
      pole.x = point.x;
      pole.z = point.z;
      if (pole.ground !== null) pole.ground = point.y;
      direction.set(pole.ax, 0, pole.az).applyQuaternion(rotation);
      pole.ax = direction.x;
      pole.az = direction.z;
      if (pole.collider) reanchorCollider(pole.collider, matrix, rotation);
    }
    // The wires are moved where they are (positions, and the tangents in aWire): none disappear.
    for (const tile of this.tiles) {
      point.set(tile.x, 0, tile.z).applyMatrix4(matrix);
      tile.x = point.x;
      tile.z = point.z;
      const geometry = tile.mesh?.geometry;
      if (!geometry) continue;
      geometry.getAttribute("position").applyMatrix4(matrix);
      const wire = geometry.getAttribute("aWire") as BufferAttribute;
      for (let i = 0; i < wire.count; i++) {
        direction.set(wire.getX(i), wire.getY(i), wire.getZ(i)).applyQuaternion(rotation);
        wire.setXYZ(i, direction.x, direction.y, direction.z);
      }
      geometry.getAttribute("position").needsUpdate = true;
      wire.needsUpdate = true;
      geometry.computeBoundingSphere();
    }
    // Refill the instances on the next update, whatever the time since the last.
    this.lodDirty = true;
    this.lastLod = -Infinity;
    this.lastSettle = performance.now() - 1000;
  }
}
