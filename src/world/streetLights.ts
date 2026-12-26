import { reanchorBody } from "../physics/reanchor";
import RAPIER from "@dimforge/rapier3d-compat";
import {
  type BouncePatch,
  type Camera,
  Color,
  InstancedMesh,
  MAX_BOUNCE_PATCHES,
  MeshBasicMaterial,
  Object3D,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  Vector4,
  type Matrix4,
  type Scene,
  MeshStandardNodeMaterial,
  PhysicalLightingModel,
  type MeshStandardNodeMaterialParameters,
  type Node,
  type NodeBuilder,
} from "../gpu";
import { snowCover, snowNodes } from "./snowSurface";
import { CrosswalkMouths } from "./crosswalkMouths";
import { KerbLine } from "./kerbLine";
import {
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp as clampN,
  cross,
  diffuseContribution,
  dot,
  exp,
  exp2,
  float,
  floor,
  Fn,
  fract,
  fwidth,
  If,
  int,
  inverseSqrt,
  length,
  Loop,
  materialColor,
  materialRoughness,
  max,
  min,
  mix,
  normalize,
  normalView,
  normalWorld,
  normalWorldGeometry,
  positionWorld,
  property,
  renderGroup,
  roughness,
  select,
  sin,
  smoothstep as smoothstepN,
  sqrt,
  step,
  uniform,
  uniformArray,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { GRAPHICS } from "../device";
import type { GraphicsSettings } from "../graphics";
import { log } from "../log";
import { FrameWork } from "../game/frameWork";
import { RoadInstances } from "./roadInstances";
import { hash12, valueNoise } from "../render/shaderMath";
import { PROP_GROUPS } from "../physics/groups";
import { DECK_REACH, leftOf, type RoadGraph, type RoadLine, type Segment } from "./roads";
import { lampLight } from "./nightSpill";
import { gearParts, gearShape } from "./streetGear";
import { PLAZA_FLOOR_LIT_LUX, plazaLuxNode } from "./stationLight";
import type { Approach, LightState } from "./trafficControl";
import { hasRoadside, isExpressway, structureOf } from "./roadClass";
import { DeckOverhead, MAX_MARGIN } from "./deckOverhead";
import type { ClashPart } from "./signClash/rules";
import { GIRDER_DEPTH, PARAPET_WIDTH } from "../expressway/assumptions";
import { lampLayout, VEHICLE_HEAD } from "../signals/heads";
import { SIGNAL_MOUNTS } from "../signals/mounts";

/**
 * 道路照明 (street lights) along the streamed road network, and the shading of the street surfaces
 * that they and the weather act on: wet asphalt, puddles and rain ripples from `env.wetness`, light
 * pools from the nearest lamps, and the long streaky reflections of lamps, signals and car lamps on
 * a wet road. See knowledge/street-lighting-and-wet-roads.md for the sources and measurements.
 *
 * Why not point lights: every PointLight is evaluated by every lit material and changing
 * their number recompiles every pipeline. Here only the street surfaces (StreetMaterial: asphalt,
 * paint, paving, kerbs) read a small uniform array of the nearest lamps, refilled each frame as the
 * car moves, in their lighting model.
 * Why not screen-space reflections: the frame has no depth/normal pre-pass, so SSR would cost one
 * over the whole frame; the streaks come instead from an anisotropic specular lobe over the same
 * lamp list, and the sky from the scene environment map.
 */

// ---------- lamp placement (道路照明施設設置基準 / JIS Z 9111 / 防犯灯) ----------

/** 灯具の配列: one side, staggered (千鳥), or opposite pairs (向き合わせ). */
export type Arrangement = "one-side" | "staggered" | "opposite";

export type LampSpec = {
  name: "arterial" | "main" | "street" | "residential" | "lane" | "expressway";
  /** Mounting height H (m): ground to the luminaire. */
  height: number;
  /** Spacing S (m) between lamps on the same side of the street. */
  spacing: number;
  /** Overhang (m): how far the arm holds the luminaire out over the carriageway. */
  reach: number;
  arrangement: Arrangement;
  /** Luminous intensity towards the nadir (cd); the distribution is `luminaire`. */
  candela: number;
};

/**
 * Lighting class for a street, from its GSI carriageway width (rnkWidth midpoints 2.5 / 4.3 / 9 /
 * 16 m, or the real width above 19.5 m). The continuous-lighting rules keep the spacing S ≤ 3.5 H
 * and choose the arrangement by width W: one side for W ≤ H, staggered for W ≤ 1.5 H, opposite
 * beyond. Streets under 5.5 m get 防犯灯 (small crime-prevention lights) instead, sparser.
 * Roads without street furniture (hasRoadside: the expressway, decks) get none here: the decks'
 * lamps stand on their 壁高欄 (deckLampSpec, placeDeckLampSteps).
 */
export function lampSpecFor(line: RoadLine): LampSpec | null {
  if (!hasRoadside(line)) return null;
  const width = line.width;
  if (width >= 19.5)
    return { name: "arterial", height: 12, spacing: 40, reach: 2.4, arrangement: "opposite", candela: 2400 };
  if (width >= 13)
    return { name: "main", height: 12, spacing: 38, reach: 2.2, arrangement: "staggered", candela: 2200 };
  if (width >= 5.5)
    return { name: "street", height: 10, spacing: 35, reach: 1.8, arrangement: "one-side", candela: 1500 };
  if (width >= 3)
    return {
      name: "residential",
      height: 5.5,
      spacing: 40,
      reach: 0.7,
      arrangement: "one-side",
      candela: 220,
    };
  return { name: "lane", height: 4.5, spacing: 50, reach: 0.5, arrangement: "one-side", candela: 150 };
}

/** A lamp: pole foot (x, z), the arm's direction towards the carriageway, and its light. */
export type LampSite = {
  x: number;
  z: number;
  /** Unit vector from the pole over the carriageway. */
  ax: number;
  az: number;
  spec: LampSpec;
  sodium: boolean;
  /** Darkness at which its photocell switches it on (they do not all switch at once). */
  threshold: number;
  /**
   * The expressway surfaces over the pole's foot and over its luminaire (graph frame, m; empty
   * where none passes over): a lamp under a viaduct is left out (isUnderDeck).
   */
  overhead: Overhead;
  /**
   * A lamp on the expressway's 壁高欄 (placeDeckLamps): the deck's road surface under its pole (graph
   * frame, m), which stands for the ground. Absent on the streets' lamps.
   */
  deckY?: number;
};

/** The deck surfaces over a lamp's pole foot and over its luminaire (DeckOverhead.surfacesOver). */
export type Overhead = { foot: number[]; head: number[] };
const NO_DECK: Overhead = { foot: [], head: [] };

/**
 * Past the deck's carriageway (its `width`) for the pole's foot: the parapet and the slab's edge
 * (DECK_REACH), and the pole's own radius with a little room, so a pole at the deck's edge counts.
 */
const FOOT_MARGIN = MAX_MARGIN;
/**
 * For the luminaire: the slab's edge only (DECK_REACH). Why not FOOT_MARGIN: a luminaire whose
 * centre is outside the slab hangs beside the deck, not in it, and was left out for nothing.
 */
const HEAD_MARGIN = DECK_REACH;

/**
 * Whether a lamp `height` m tall standing on `ground` is one the viaduct over it leaves no room
 * for (see LampSite.overhead):
 *
 * - a deck over its foot, at any height over the foot: under a viaduct the road is lit from the
 *   girders, and a pole that stops under a deck put its luminaire in the box girder or just under
 *   it (a deck only 1–2.2 m over the lamp's top). Tunnels and cuts below the foot do not count.
 * - a deck over its luminaire (the pole beside the deck) lower than the lamp's top plus the girder's
 *   depth (GIRDER_DEPTH): the arm and the luminaire reach into the girder or through the slab.
 *
 * Why not the open-ground test alone (StreetLightDeps.isOpen, a ray down onto the colliders): the
 * decks' colliders are built only near the car and the lamps are settled every 2 s, so whether a
 * lamp under a viaduct was hidden before the car on the deck reached its pole depended on the
 * order the two streamed in. Its collider then stopped the car from 47 km/h in one step on
 * 24402611:27 (knowledge/expressway-generation.md「床版の走行検査が 24402611:27 で一瞬止まる」).
 */
export function isUnderDeck(overhead: Overhead, ground: number, height: number): boolean {
  const isFootCovered = overhead.foot.some((y) => y > ground - 0.5);
  if (isFootCovered) return true;
  const top = ground + height + GIRDER_DEPTH.value;
  return overhead.head.some((y) => y > ground - 0.5 && y < top);
}

/** A lamp pole's radius (its collider and the pole drawn): its box for the sign clash rules, m. */
const LAMP_FOOT_M = 0.11;

/** Pole foot behind the carriageway edge (on the pavement, clear of the kerb). */
const SETBACK = 0.6;
/**
 * …and on a 歩道 too narrow to leave 1.5 m behind it (kerbLine.ts WALK_CLEAR): just behind the
 * 150 mm kerb block, in the 0.5 m 路上施設帯 (構造令 第11条第3項).
 */
const SETBACK_LEAST = 0.25;
// A fixed bearing (not along the usual N–S / E–W grid) that picks the lit side of one-sided
// streets: the same physical side whichever way a segment's points run.
const SIDE_PICK = new Vector3(0.6, 0, -0.8);

/**
 * Stations along a segment of length L for spacing S: n = round(L / S) lamps evenly spread at
 * (k + 0.5)·L/n, so consecutive segments meet with about one spacing between their end lamps.
 * `half` shifts by half a spacing (the other side of a staggered street), which puts the first and
 * last at the segment's ends.
 */
export function stations(segmentLength: number, spacing: number, half = false): number[] {
  const n = Math.round(segmentLength / spacing);
  const isShort = n === 0;
  if (isShort) return segmentLength >= spacing * 0.35 && !half ? [segmentLength / 2] : [];
  const gap = segmentLength / n;
  const out: number[] = [];
  if (half) for (let k = 0; k <= n; k++) out.push(k * gap);
  else for (let k = 0; k < n; k++) out.push((k + 0.5) * gap);
  return out;
}

/** Sides of the segment (+1 left of its point order) to light, with whether they are offset. */
export function sidesFor(spec: LampSpec, dir: Vector3): Array<{ side: 1 | -1; half: boolean }> {
  if (spec.arrangement === "opposite")
    return [
      { side: 1, half: false },
      { side: -1, half: false },
    ];
  const left = leftOf(dir, 1);
  const lit: 1 | -1 = left.dot(SIDE_PICK) >= 0 ? 1 : -1;
  if (spec.arrangement === "one-side") return [{ side: lit, half: false }];
  return [
    { side: lit, half: false },
    { side: -lit as 1 | -1, half: true },
  ];
}

/** Hash of two numbers into [0, 1). */
const hash2 = (a: number, b: number) =>
  ((((Math.round(a) * 73856093) ^ (Math.round(b) * 19349663)) >>> 0) % 1_000_003) / 1_000_003;

/**
 * Some 国道 sections keep 高圧ナトリウム lamps (orange, ~2100 K): LED replacement goes with each
 * luminaire's renewal since the 2011 MLIT LED guideline. Assumed: a quarter of 国道 by ~400 m
 * stretch (by geography, so it survives re-anchoring), all other roads LED 4000 K.
 */
function isSodium(seg: Segment): boolean {
  if (seg.line.kind !== "national") return false;
  const lon = seg.line.coords[0];
  const lat = seg.line.coords[1];
  return hash2(lon / 0.004, lat / 0.004) < 0.25;
}

type PlaceGraph = Pick<RoadGraph, "segments" | "sample" | "carriagewaysAt" | "nearestOn" | "surfaceY">;

/**
 * Lamps for every surface street: stations per side by the lighting class, each pole just behind
 * the kerb, skipped where it would stand in another carriageway (junction boxes, narrow crossings)
 * or within 0.4 S of a lamp already placed (segment joins, the corner of a crossing street).
 */
export function placeLamps(graph: PlaceGraph, at: LampKerb = {}): LampSite[] {
  const steps = placeLampSteps(graph, at);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

/**
 * What the street lamps stand against: the kerb drawn (KerbLine: the pole SETBACK behind it, not
 * behind the 幅員's edge) and the 横断歩道's mouths, where walkers step off (no pole there).
 */
export type LampKerb = { kerb?: KerbLine; mouths?: CrosswalkMouths };

/** Half the pole's foot (m): the 横断歩道's mouth is kept clear of it. */
const POLE_FOOT = 0.15;

// The perpendicular through a lamp can miss the tapered end of a traffic island
// (高円寺駅). Try nearby paving along the street and outwards, nearest first.
// A longer search could jump to a different street or into another lamp's bay.
const ISLAND_STEPS = (() => {
  const steps = [];
  for (let out = 0; out <= 3; out += 0.5)
    for (let along = -3; along <= 3; along += 0.5) {
      const distance = Math.hypot(along, out);
      const nearby = distance > 0 && distance <= 3;
      if (nearby) steps.push({ along, out, distance });
    }
  return steps.toSorted((a, b) => a.distance - b.distance);
})();

function moveLampOffAsphalt(
  graph: PlaceGraph,
  kerb: KerbLine,
  mouths: CrosswalkMouths,
  foot: Vector3,
  out: Vector3,
): boolean {
  const onRoad = kerb.isOnAsphalt(foot.x, foot.z);
  if (!onRoad) return true;
  const len = Math.hypot(out.x, out.z) || 1;
  const dx = out.x / len;
  const dz = out.z / len;
  const x0 = foot.x;
  const z0 = foot.z;
  let hasIsland = false;
  for (const shift of ISLAND_STEPS) {
    const x = x0 + dx * shift.out - dz * shift.along;
    const z = z0 + dz * shift.out + dx * shift.along;
    const isPaving = kerb.isPaving(x, z);
    if (!isPaving) continue;
    hasIsland = true;
    // Moving off asphalt alone may put the pole into an unstreamed building.
    // Keep the whole base on the island, including where its edge runs diagonally.
    const paved =
      kerb.isPaving(x - SETBACK_LEAST, z) &&
      kerb.isPaving(x + SETBACK_LEAST, z) &&
      kerb.isPaving(x, z - SETBACK_LEAST) &&
      kerb.isPaving(x, z + SETBACK_LEAST);
    if (!paved) continue;
    foot.set(x, 0, z);
    const safe = mouths.isClear(x, z, POLE_FOOT) && !kerb.inRoad(graph, foot, 0.3);
    if (safe) return true;
  }
  // Without a nearby island or sidewalk the asphalt includes the shoulder.
  // Preserve the existing roadside positions of the residential 防犯灯 there.
  return !hasIsland;
}

export function* placeLampSteps(graph: PlaceGraph, at: LampKerb = {}): Generator<void, LampSite[]> {
  const kerb = at.kerb ?? KerbLine.none;
  const mouths = at.mouths ?? CrosswalkMouths.none;
  const sites: LampSite[] = [];
  const grid = new Map<string, number[]>();
  const CELL = 16;
  const key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  const isCrowded = (x: number, z: number, r: number) => {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const reach = Math.ceil(r / CELL);
    for (let i = cx - reach; i <= cx + reach; i++)
      for (let j = cz - reach; j <= cz + reach; j++)
        for (const id of grid.get(`${i},${j}`) ?? []) {
          const isNear = Math.hypot(sites[id].x - x, sites[id].z - z) < r;
          if (isNear) return true;
        }
    return false;
  };
  const probe = new Vector3();
  const out = new Vector3();
  const decks = new DeckOverhead(graph);
  for (const seg of graph.segments) {
    yield;
    const spec = lampSpecFor(seg.line);
    if (!spec) continue;
    const half = seg.line.width / 2;
    const middle = graph.sample(seg, seg.length / 2).dir.clone();
    const sodium = isSodium(seg);
    for (const { side, half: offset } of sidesFor(spec, middle)) {
      for (const s of stations(seg.length, spec.spacing, offset)) {
        const { pos, dir } = graph.sample(seg, s);
        leftOf(dir, side * (half + SETBACK), out);
        probe.set(pos.x + out.x, 0, pos.z + out.z);
        if (graph.carriagewaysAt(probe, 0.3).length > 0) continue;
        // SETBACK behind the kerb drawn: inside the 幅員's edge where it takes the 歩道 in, there
        // only when clear of every street's lanes (else at the 幅員's edge, as before).
        const across = kerb.across(seg, pos, dir, side, half + SETBACK, SETBACK, SETBACK_LEAST);
        if (across !== half + SETBACK) {
          leftOf(dir, side * across, out);
          probe.set(pos.x + out.x, 0, pos.z + out.z);
          if (kerb.inRoad(graph, probe, 0.3)) {
            leftOf(dir, side * (half + SETBACK), out);
            probe.set(pos.x + out.x, 0, pos.z + out.z);
          }
        }
        // Not at a crosswalk's end (横断歩道の渡り口, crosswalkMouths.ts): along the street to just
        // past it, and still off every street's lanes there. The sign clash rule X5 counts lamps
        // that still stand in one.
        const spot = mouths.stepOut(probe.x, probe.z, POLE_FOOT, dir);
        if (!spot) continue;
        const isMoved = spot.x !== probe.x || spot.z !== probe.z;
        probe.set(spot.x, 0, spot.z);
        if (isMoved && kerb.inRoad(graph, probe, 0.3)) continue;
        const hasFooting = moveLampOffAsphalt(graph, kerb, mouths, probe, out);
        if (!hasFooting) continue;
        const x = probe.x;
        const z = probe.z;
        if (isCrowded(x, z, spec.spacing * 0.4)) continue;
        const id = sites.length;
        const outLen = Math.hypot(out.x, out.z) || 1;
        const ax = -out.x / outLen;
        const az = -out.z / outLen;
        // The pole and the luminaire at the end of its arm (over the street under the deck).
        const overhead = decks.isEmpty
          ? NO_DECK
          : {
              foot: decks.surfacesOver(x, z, FOOT_MARGIN),
              head: decks.surfacesOver(x + ax * spec.reach, z + az * spec.reach, HEAD_MARGIN),
            };
        sites.push({
          x,
          z,
          ax,
          az,
          spec,
          sodium,
          // Photocells (自動点滅器) differ: switch-on spread over a darkness band.
          threshold: 0.2 + 0.12 * hash2(seg.line.coords[0] * 1e5 + s, seg.line.coords[1] * 1e5 + side),
          overhead,
        });
        const k = key(x, z);
        const list = grid.get(k) ?? [];
        list.push(id);
        grid.set(k, list);
      }
    }
  }
  return sites;
}

// ---------- the expressway's lamps (on the decks' 壁高欄) ----------

/**
 * 道路照明 on the expressway's decks: poles on the 壁高欄 with the luminaire over the lanes, as the
 * continuous lighting of a 自動車専用道路 (道路照明施設設置基準: 連続照明). H is from the road
 * surface (the pole stands on the parapet, its foot hidden in it), S ≤ 3.5 H as the streets', and a
 * little brighter than the main streets' (the standard asks a higher luminance of the expressway).
 * Assumed, not checked against the operator's drawings: H 10 m, S 35 m, 2400 cd. The arrangement by
 * width as the streets': one side (the left of the way the cars go: the shoulder's side) up to H,
 * staggered up to 1.5 H, opposite beyond.
 */
export function deckLampSpec(line: RoadLine): LampSpec | null {
  const isDeck = isExpressway(line) && line.xid !== undefined;
  // A tunnel has its own ceiling lamps (expresswayDeck.ts tunnelExtras).
  const isTunnel = structureOf(line) === "tunnel";
  if (!isDeck || isTunnel) return null;
  return deckLampAt(line.width);
}

/** The deck lamps of a carriageway `width` m wide (deckLampSpec). */
function deckLampAt(width: number): LampSpec {
  const height = 10;
  const arrangement: Arrangement =
    width <= height ? "one-side" : width <= height * 1.5 ? "staggered" : "opposite";
  return { name: "expressway", height, spacing: 35, reach: 1.8, arrangement, candela: 2400 };
}

/** The pole's foot off the carriageway's edge: the middle of the 壁高欄 (PARAPET_WIDTH). */
const PARAPET_MIDDLE = PARAPET_WIDTH.value / 2;
/**
 * A deck surface this far from the lamp's own (m) is another deck at the same level beside it (a
 * merge, two decks side by side with no parapet between): the pole would stand in its lanes.
 */
const SAME_LEVEL = 1.5;
/** A deck this far over the lamp's own surface is one over it (a ramp crossing, an upper deck). */
const OVER_OWN = 1;

/** Sides of a deck segment to light: the one-sided lamps on the left of the way the cars go. */
function deckSides(spec: LampSpec, oneway: number): Array<{ side: 1 | -1; half: boolean }> {
  // A one-way line against its points (oneway −1) has its left on the points' right.
  const lit: 1 | -1 = oneway === -1 ? -1 : 1;
  if (spec.arrangement === "opposite")
    return [
      { side: 1, half: false },
      { side: -1, half: false },
    ];
  if (spec.arrangement === "one-side") return [{ side: lit, half: false }];
  return [
    { side: lit, half: false },
    { side: -lit as 1 | -1, half: true },
  ];
}

/**
 * Lamps on every expressway deck of the graph (deckLampSpec): stations per side, each pole on the
 * 壁高欄 with its arm over the lanes, skipped where another deck's lanes at the same level cover its
 * foot (a merge's nose: no parapet there) or within 0.4 S of a lamp already placed. A deck over the
 * lamp is in `overhead` (isUnderDeck leaves it out), the lamp's own deck not.
 */
export function* placeDeckLampSteps(graph: PlaceGraph): Generator<void, LampSite[]> {
  const decks = new DeckOverhead(graph);
  if (decks.isEmpty) return [];
  const sites: LampSite[] = [];
  const out = new Vector3();
  const isCrowded = (x: number, z: number, y: number, r: number) =>
    sites.some((l) => Math.hypot(l.x - x, l.z - z) < r && Math.abs((l.deckY ?? 0) - y) < SAME_LEVEL);
  for (const seg of graph.segments) {
    const spec = deckLampSpec(seg.line);
    if (!spec || seg.closed) continue;
    yield;
    const offset = seg.line.width / 2 + PARAPET_MIDDLE;
    for (const { side, half } of deckSides(spec, seg.oneway)) {
      for (const s of stations(seg.length, spec.spacing, half)) {
        const y = graph.surfaceY(seg, s);
        if (y === null) continue;
        const { pos, dir } = graph.sample(seg, s);
        leftOf(dir, side * offset, out);
        const x = pos.x + out.x;
        const z = pos.z + out.z;
        const isInLanes = decks.surfacesOver(x, z, 0).some((other) => Math.abs(other - y) < SAME_LEVEL);
        if (isInLanes) continue;
        if (isCrowded(x, z, y, spec.spacing * 0.4)) continue;
        const ax = -out.x / offset;
        const az = -out.z / offset;
        const over = (px: number, pz: number, margin: number) =>
          decks.surfacesOver(px, pz, margin).filter((other) => other > y + OVER_OWN);
        sites.push({
          x,
          z,
          ax,
          az,
          spec,
          sodium: false,
          threshold: 0.2 + 0.12 * hash2(seg.line.coords[0] * 1e5 + s, seg.line.coords[1] * 1e5 + side),
          overhead: {
            foot: over(x, z, FOOT_MARGIN),
            head: over(x + ax * spec.reach, z + az * spec.reach, HEAD_MARGIN),
          },
          deckY: y,
        });
      }
    }
  }
  return sites;
}

export function placeDeckLamps(graph: PlaceGraph): LampSite[] {
  const steps = placeDeckLampSteps(graph);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

/**
 * How far below a deck lamp its light still reaches (m, under the luminaire): its own deck and no
 * further. Why: the lamps light by a list in the street shader, with no shadows, and a deck lamp's
 * pool showed on the street under the viaduct through the slab. 0 (the streets' lamps): no limit.
 */
export function lightDepth(lamp: Pick<LampSite, "deckY" | "spec">): number {
  return lamp.deckY === undefined ? 0 : lamp.spec.height + SAME_LEVEL;
}

// ---------- photometry ----------

/**
 * Cut-off road luminaire, relative to its nadir intensity, by the cosine of the angle γ from the
 * nadir: rising towards ~70° to spread light along the road (batwing), then cut off above ~75–80°
 * to limit glare. The illuminance on flat ground is I(γ)·cos³γ / H².
 */
export function luminaire(cosGamma: number): number {
  if (cosGamma <= 0) return 0;
  const s2 = 1 - cosGamma * cosGamma;
  return (1 + 2 * s2) * smoothstep(0.17, 0.42, cosGamma);
}

/** Horizontal illuminance (lx) on flat ground `d` metres from the pole foot of a lamp H high. */
export function groundLux(spec: Pick<LampSpec, "height" | "candela">, d: number): number {
  const r = Math.hypot(d, spec.height);
  const c = spec.height / r;
  return (spec.candela * luminaire(c) * c) / (r * r);
}

/** Representative linear road albedo across a whole pool, including wheel paths.
 * A wet film redirects energy into the road's specular lobe, away from diffuse return. */
export function roadBounce(spec: Pick<LampSpec, "height" | "candela">, wetness: number, snow: number) {
  const cover = clamp(snow, 0, 1);
  const road = 0.09 * (1 - 0.5 * clamp(wetness, 0, 1));
  const albedo = road * (1 - cover) + 0.56 * cover;
  // Sample halfway out in area on a disc of radius 0.85 H.
  return (groundLux(spec, 0.6 * spec.height) * LUX * albedo) / Math.PI;
}

/**
 * Average horizontal illuminance (lx) over a straight carriageway `width` m wide under an endless
 * row of these lamps: their arrangement and spacing, the poles SETBACK behind the kerb, the
 * luminaires `reach` over the road. What a street's lamps add up to once their pools are too far
 * off to tell apart (farLux).
 */
export function averageLux(spec: LampSpec, width: number): number {
  const half = width / 2;
  const across = half + SETBACK - spec.reach;
  const heads: Array<[number, number]> = [];
  for (let k = -8; k <= 8; k++) {
    heads.push([k * spec.spacing, -across]);
    if (spec.arrangement === "opposite") heads.push([k * spec.spacing, across]);
    if (spec.arrangement === "staggered") heads.push([(k + 0.5) * spec.spacing, across]);
  }
  const ALONG = 24;
  const ACROSS = 8;
  let sum = 0;
  for (let i = 0; i < ALONG; i++)
    for (let j = 0; j < ACROSS; j++) {
      const x = ((i + 0.5) / ALONG) * spec.spacing;
      const y = -half + ((j + 0.5) / ACROSS) * width;
      for (const [hx, hy] of heads) sum += groundLux(spec, Math.hypot(x - hx, y - hy));
    }
  return sum / (ALONG * ACROSS);
}

/**
 * The carriageway width (m) each lighting class's average is worked out at: the GSI rnkWidth
 * midpoints that fall in it (lampSpecFor) and a 2-lane deck with its shoulders.
 */
const CLASS_WIDTH: Record<LampSpec["name"], number> = {
  arterial: 22,
  main: 16,
  street: 9,
  residential: 4.3,
  lane: 2.5,
  expressway: 7,
};

/**
 * Sidewalks, islands and kerbs beside a lit street get less than its carriageway: the cut-off
 * luminaires hang over the road, so the paving behind the poles is lit by the edge of their pools.
 * Assumed (not measured): about 60 % of a 9 m street's average.
 */
const PAVING_SHARE = 0.6;

/** The average light (lx) of one lighting class's lamps at its CLASS_WIDTH (averageLux). */
function classLux(name: LampSpec["name"]): number {
  const width = CLASS_WIDTH[name];
  const street: RoadLine = { coords: [0, 0, 1e-3, 0], width, oneway: 0, kind: "local" };
  const spec = name === "expressway" ? deckLampAt(width) : lampSpecFor(street);
  if (spec?.name !== name) throw new Error(`no ${name} lamps at ${width} m`);
  return averageLux(spec, width);
}

/**
 * The average light (lx) of the lamps of each class, and of the paving beside a street: what a
 * road far off, out of reach of the nearest lamps in the shader's list, gets instead of their
 * pools (farLight, StreetLights.fillFar).
 */
export const FAR_LUX = (() => {
  const street = classLux("street");
  return {
    arterial: classLux("arterial"),
    main: classLux("main"),
    street,
    residential: classLux("residential"),
    lane: classLux("lane"),
    expressway: classLux("expressway"),
    paving: street * PAVING_SHARE,
  };
})();

/**
 * The share of a surface `d` m from the lamps' ranking point that takes the average light
 * (FAR_LUX) rather than the pools of the listed lamps: 0 well inside the list, rising as those
 * lamps fade out (edgeFade), 1 from the first lamp left out. With no lamps listed (街灯の光 なし)
 * the average lights every street; with every lamp listed there are no streets beyond them.
 */
export function farShare(d: number, cutoff: number, listed: number): number {
  if (listed === 0) return 1;
  return 1 - edgeFade(d, cutoff);
}

/** Share of the lamps lit at darkness `dark` (their thresholds spread over 0.2–0.32: placeLamps). */
export function lampsOn(dark: number): number {
  const STEPS = 12;
  let sum = 0;
  for (let k = 0; k < STEPS; k++) sum += lampOn(dark, 0.2 + (0.12 * (k + 0.5)) / STEPS);
  return sum / STEPS;
}

/**
 * Light the lamps reflect towards a wet road's viewer at grazing angles leaves the luminaire well
 * above its cut-off, where `luminaire` is near zero; the housing's glare and the lens edge still
 * shine there. The streaks use at least this fraction of the nadir intensity.
 */
const GLARE_FLOOR = 0.3;
/** Scene units per lux: the scene's sun is ~3, so a 15 lx street reads as an overcast day. */
export const LUX = 0.1;

/** Darkness rain clouds add to the night factor (the photocells switch on a little earlier). */
export const RAIN_DARKNESS = 0.12;

/** Darkness the photocells see: the night factor, a little earlier under rain clouds. */
export function darkness(nightFactor: number, raining: boolean): number {
  return nightFactor + (raining ? RAIN_DARKNESS : 0);
}

/** How far on a lamp with this switch-on threshold is (ramps over a short band). */
export function lampOn(dark: number, threshold: number): number {
  return clamp((dark - threshold) / 0.04, 0, 1);
}

// Colour temperatures, white-balanced as a night photo is (~5000 K): LED 4000 K reads warm
// white, 高圧ナトリウム 2100 K orange.
const WHITE_BALANCE = 5000;
export const LED_KELVIN = 4000;
export const SODIUM_KELVIN = 2100;

/** Tanner Helland's fit of the blackbody colour (sRGB, 0–1) for 1000–40000 K. */
export function kelvinRgb(kelvin: number): [number, number, number] {
  const t = kelvin / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g =
    t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [r, g, b].map((v) => clamp(v / 255, 0, 1)) as [number, number, number];
}

/** Linear colour of a lamp of this temperature after the white balance. */
function lampColour(kelvin: number): Color {
  const c = kelvinRgb(kelvin);
  const w = kelvinRgb(WHITE_BALANCE);
  return new Color().setRGB(c[0] / w[0], c[1] / w[1], c[2] / w[2], SRGBColorSpace);
}

// ---------- wet surfaces ----------

/**
 * Wet-road state from `env.wetness` w (0 dry – 1 soaked) and how hollow a spot is (h: about 0–1.5,
 * value-noise sags plus the kerb gutter and the wheel ruts). The street shader below uses the same numbers.
 * - The film (darker, glossier) covers average spots once w passes ~0.5 and is gone below ~0.3.
 * - Puddles fill the hollows as w rises and, while drying, shrink into the deepest spots (the
 *   gutter) and outlast the film: the threshold only reaches the gutter's depth near w ≈ 0.1.
 */
export const WET = {
  filmLo: 0.35,
  filmHi: 0.65,
  /** Hollower spots wet earlier and dry later (film offset per unit of h). */
  lowSpot: 0.35,
  average: 0.55,
  levelDry: 1.32,
  levelWet: 0.78,
  levelLo: 0.05,
  levelHi: 0.9,
  edge: 0.03,
  /** Damp ring round a drying puddle (h below the water line). */
  halo: 0.15,
};

export function filmWetness(w: number, h: number): number {
  if (w <= 0) return 0;
  return smoothstep(WET.filmLo, WET.filmHi, w + (h - WET.average) * WET.lowSpot);
}

/** Hollowness above which a spot holds a puddle at wetness w. */
export function puddleLevel(w: number): number {
  return WET.levelDry + (WET.levelWet - WET.levelDry) * smoothstep(WET.levelLo, WET.levelHi, w);
}

export function puddleCover(w: number, h: number): number {
  if (w <= 0) return 0;
  const level = puddleLevel(w);
  return smoothstep(level, level + WET.edge, h);
}

/** Rainfall (mm/h) → share of ripple cells with a drop: drizzle sparse, 本降り (8 mm/h) dense. */
export function rippleAmount(mmPerHour: number): number {
  if (mmPerHour <= 0) return 0;
  return clamp(0.2 + mmPerHour / 10, 0, 1);
}

// ---------- nearest-lamp selection ----------

/**
 * The `n` live lamps nearest (x, z), nearest first, into `out`; returns how many and the distance
 * of the nearest lamp left out (Infinity if none), which `edgeFade` uses so a lamp has faded to
 * nothing by the time it drops out of the set.
 */
export function nearestLamps(
  xs: Float32Array,
  zs: Float32Array,
  live: Uint8Array,
  x: number,
  z: number,
  n: number,
  out: Int32Array,
  dist: Float32Array,
): { count: number; cutoff: number } {
  let count = 0;
  let cutoff = Infinity;
  for (let i = 0; i < xs.length; i++) {
    if (!live[i]) continue;
    const d = Math.hypot(xs[i] - x, zs[i] - z);
    const isFull = count === n;
    if (isFull && d >= dist[n - 1]) {
      cutoff = Math.min(cutoff, d);
      continue;
    }
    if (isFull) cutoff = Math.min(cutoff, dist[n - 1]);
    let k = isFull ? n - 1 : count++;
    while (k > 0 && dist[k - 1] > d) {
      dist[k] = dist[k - 1];
      out[k] = out[k - 1];
      k--;
    }
    dist[k] = d;
    out[k] = i;
  }
  return { count, cutoff };
}

/** 1 well inside the selection, 0 at the distance of the first lamp left out. */
export function edgeFade(d: number, cutoff: number): number {
  if (!Number.isFinite(cutoff)) return 1;
  return 1 - smoothstep(cutoff * 0.7, cutoff, d);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

// ---------- shading of the street surfaces ----------

/**
 * Lights in the shader's arrays: up to 32 lamps (画質「街灯の光」picks 0 / 8 / 16 / 32), then the
 * glints (signal heads, car lamps), fewer with fewer lamps.
 */
const MAX_LAMPS = 32;
const MAX_GLINTS = 16;
const MAX_LIGHTS = MAX_LAMPS + MAX_GLINTS;
/** Glint budget by lamp count: signal heads and cars (two glints each, head and tail lamps). */
const GLINTS: Record<string, { signals: number; cars: number }> = {
  "0": { signals: 0, cars: 0 },
  "8": { signals: 2, cars: 1 },
  "16": { signals: 4, cars: 3 },
  "32": { signals: 6, cars: 5 },
};

const lightSlots = Array.from({ length: MAX_LIGHTS }, () => new Vector4());
const colourSlots = Array.from({ length: MAX_LIGHTS }, () => new Vector4());

/**
 * Shared by every street material, in the render uniform group: written once per frame, uploaded
 * once per render for all of them. stLight: xyz world position, w intensity (scene units × cd);
 * stColor: rgb linear colour, w how far below a lamp it lights (lightDepth, 0: no limit); stState: x lamps, y glints (after the lamps), z wetness, w time (s);
 * stRain: the share of ripple cells with a drop. stFar, stFarLight: the average light of the lamps
 * not in the list, on the streets beyond them (farLight).
 */
export const STREET_LIGHT_UNIFORMS = {
  stLight: uniformArray<"vec4">(lightSlots, "vec4").setGroup(renderGroup),
  stColor: uniformArray<"vec4">(colourSlots, "vec4").setGroup(renderGroup),
  stState: uniform(new Vector4()).setGroup(renderGroup),
  stRain: uniform(0).setGroup(renderGroup),
  /** The lamps' ranking point (x, z) and the distances over which the average light takes over (farShare). */
  stFar: uniform(new Vector4(0, 0, 1e7, 2e7)).setGroup(renderGroup),
  /**
   * The average light's colour × scene units per lux × the share of lamps lit (rgb). The same
   * uniform lights the walls' feet and the ground off the roads (nightSpill.ts lampLight).
   */
  stFarLight: lampLight,
};

export type SurfaceKind = "asphalt" | "porous" | "paint" | "paving" | "concrete";

/**
 * How each surface takes the water (Lagarde 2013, "Water drop 2b"): porous asphalt and concrete
 * darken most, paint little; the film's roughness; and `drain` lowers how hollow every spot counts
 * (permeable paving and kerbs hold few puddles).
 */
const SURFACE: Record<SurfaceKind, { darken: number; wetRough: number; drain: number }> = {
  asphalt: { darken: 0.5, wetRough: 0.32, drain: 0 },
  // 排水性舗装 (the expressway's surface course): the water runs down through its voids, so it
  // darkens but holds little standing water and its film stays rough (deckSurface.ts).
  porous: { darken: 0.55, wetRough: 0.5, drain: 0.38 },
  paint: { darken: 0.8, wetRough: 0.25, drain: 0.04 },
  paving: { darken: 0.62, wetRough: 0.42, drain: 0.32 },
  concrete: { darken: 0.62, wetRough: 0.45, drain: 0.45 },
};

/** 画質「雨の路面」: off = dry always, simple = darker and glossy, full = puddles and ripples too. */
type WetMode = GraphicsSettings["wetRoads"];
const wetMode = (): WetMode => GRAPHICS.settings.wetRoads;

// The wet film and the standing water on this fragment: worked out in the colour stage, read by the
// roughness and normal stages and by the lamps' streaks.
const stFilm = property("float", "stFilm");
const stPuddle = property("float", "stPuddle");

/**
 * `aStreet`: lateral offset from the centreline (left +), half width, lane width, lane origin. On
 * PLATEAU's road areas y is minus half the area's width (no cross-section: no ruts nor gutter).
 */
const aStreet = attribute<"vec4">("aStreet", "vec4");

/**
 * How hollow a spot is: sags of 0.5–5 m and of the road profile, the gutter the 1.5–2 % crossfall
 * drains into, and the wheel ruts (±0.85 m from each lane centre).
 */
function hollow(xz: Node<"vec2">, kind: SurfaceKind, hasStreet: boolean): Node<"float"> {
  let h = valueNoise(xz.mul(0.23))
    .mul(0.6)
    .add(valueNoise(xz.mul(0.71).add(17)).mul(0.28))
    .add(valueNoise(xz.mul(2.3).add(5)).mul(0.12))
    .add(valueNoise(xz.mul(0.035).add(3)).sub(0.5).mul(0.25));
  if (hasStreet) {
    const halfWidth = aStreet.y;
    const gutter = smoothstepN(halfWidth.sub(1.1), halfWidth.sub(0.15), abs(aStreet.x)).mul(0.38);
    const laneWidth = max(aStreet.z, 1);
    const fromCentre = abs(fract(aStreet.x.sub(aStreet.w).div(laneWidth)).sub(0.5)).mul(laneWidth);
    const ruts = smoothstepN(0.18, 0.42, abs(fromCentre.sub(0.85)))
      .oneMinus()
      .mul(0.2);
    h = h.add(select(halfWidth.greaterThan(0.5), gutter.add(ruts), float(0)));
  }
  return h.sub(SURFACE[kind].drain);
}

/**
 * Raindrop rings in puddles: one drop per 0.38 m cell and cycle (two offset layers), the share of
 * cells with a drop set by the rain. `fade` is 0 where a cell gets smaller than a few pixels.
 */
function ripples(
  q0: Node<"vec2">,
  t: Node<"float">,
  amount: Node<"float">,
  fade: Node<"float">,
): Node<"vec2"> {
  let g: Node<"vec2"> = vec2(0, 0);
  for (let k = 0; k < 2; k++) {
    const q = q0.add(vec2(0.53, 0.29).mul(k));
    const cell = floor(q).add(k * 37);
    const h1 = hash12(cell);
    const h2 = hash12(cell.add(11));
    const h3 = hash12(cell.add(23));
    const age = fract(t.mul(0.85).add(h1));
    const isDrop = step(h2, amount);
    const d = fract(q)
      .sub(0.5)
      .sub(
        vec2(h3, fract(h1.mul(7.3)))
          .sub(0.5)
          .mul(0.3),
      );
    const r = length(d);
    const x = r.sub(age.mul(0.42)).mul(24);
    const wave = sin(x.mul(2.4))
      .mul(exp(x.mul(x).mul(-0.35)))
      .mul(age.oneMinus())
      .mul(age.oneMinus());
    g = g.add(d.mul(isDrop.mul(wave).div(max(r, 1e-3))));
  }
  return g.mul(fade).mul(0.35);
}

/** What a street material draws under the water, in place of its colour, roughness or normal. */
export type StreetBase = {
  /** Albedo and alpha (default: the material's colour and map). */
  color?: Node<"vec4">;
  /** Roughness before the water (default: the material's). */
  roughness?: Node<"float">;
  /** Shading normal in view space, read in the normal stage (default: the geometry's). */
  normal?: Node<"vec3">;
  /**
   * How much of the rain reaches this fragment, 0–1 (default 1): the deck's soffit and the piers
   * under it stay dry while its road and 壁高欄 get wet (deckSurface.ts). Scales env.wetness.
   */
  exposure?: Node<"float">;
};

type StreetNodes = Pick<MeshStandardNodeMaterial, "colorNode" | "roughnessNode" | "normalNode">;

const graphs = new Map<string, StreetNodes>();
let winter = false;

/**
 * The colour, roughness and normal stages for one surface and 雨の路面 setting. Materials without
 * their own base share one graph (and so one pipeline per kind and setting).
 */
function streetNodes(kind: SurfaceKind, hasStreet: boolean, mode: WetMode, base: StreetBase): StreetNodes {
  const isShared =
    base.color === undefined &&
    base.roughness === undefined &&
    base.normal === undefined &&
    base.exposure === undefined;
  const key = `${kind}:${hasStreet}:${mode}:${winter}`;
  const shared = isShared ? graphs.get(key) : undefined;
  if (shared) return shared;
  const nodes = winter
    ? snowNodes(kind, hasStreet ? aStreet : undefined, base, stFilm, stPuddle)
    : buildStreetNodes(kind, hasStreet, mode, base);
  if (isShared) graphs.set(key, nodes);
  return nodes;
}

function buildStreetNodes(
  kind: SurfaceKind,
  hasStreet: boolean,
  mode: WetMode,
  base: StreetBase,
): StreetNodes {
  const s = SURFACE[kind];
  const baseRoughness = base.roughness ?? materialRoughness;
  const isDry = mode === "off";
  if (isDry)
    return {
      colorNode: base.color ?? null,
      roughnessNode: base.roughness ?? null,
      normalNode: base.normal ?? null,
    };
  const colorNode = Fn(() => {
    // How: read the albedo (and its texture) first, in uniform control flow, then the water.
    const albedo = (base.color ?? materialColor).toVar();
    const up = normalWorldGeometry.y.toVar();
    stFilm.assign(0);
    stPuddle.assign(0);
    const w = base.exposure ? UNIFORMS.stState.z.mul(base.exposure).toVar() : UNIFORMS.stState.z;
    If(w.greaterThan(0), () => {
      if (mode === "simple") {
        stFilm.assign(smoothstepN(WET.filmLo, WET.filmHi, w));
        return;
      }
      const h = hollow(positionWorld.xz, kind, hasStreet).toVar();
      const level = mix(WET.levelDry, WET.levelWet, smoothstepN(WET.levelLo, WET.levelHi, w)).toVar();
      // Water stands only on up-facing surfaces: kerb faces just get wet.
      const isFlat = smoothstepN(0.85, 0.97, up);
      stPuddle.assign(smoothstepN(level, level.add(WET.edge), h).mul(isFlat));
      const film = smoothstepN(WET.filmLo, WET.filmHi, w.add(h.sub(WET.average).mul(WET.lowSpot)));
      stFilm.assign(max(film, smoothstepN(level.sub(WET.halo), level, h)));
    });
    const wetness = mix(1, s.darken, stFilm).mul(mix(1, 0.8, stPuddle));
    return vec4(albedo.rgb.mul(wetness), albedo.a);
  })();
  const film = mix(baseRoughness, min(baseRoughness, s.wetRough), stFilm);
  const roughnessNode = mix(film, 0.02, stPuddle);
  // Water fills the texture: the puddle is flat (and the film half fills it), then the rings.
  const normalNode = Fn(() => {
    const shading = base.normal ?? normalView;
    const n = normalize(mix(shading, normalView, max(stPuddle, stFilm.mul(0.5)))).toVar();
    if (mode === "full") {
      const q0 = positionWorld.xz.mul(2.6).toVar();
      // How: the derivative before the branch (uniform control flow, as WGSL requires).
      const fw = max(fwidth(q0.x), fwidth(q0.y));
      const fade = smoothstepN(0.2, 0.55, fw).oneMinus().toVar();
      const rain = UNIFORMS.stRain;
      If(rain.greaterThan(0).and(stPuddle.greaterThan(0)), () => {
        const ripple = ripples(q0, UNIFORMS.stState.w, rain, fade).mul(stPuddle);
        n.assign(normalize(n.sub(cameraViewMatrix.mul(vec4(ripple.x, 0, ripple.y, 0)).xyz)));
      });
    }
    return n;
  })();
  return { colorNode, roughnessNode, normalNode };
}

/** Cut-off luminaire by cos γ from the nadir (luminaire() above). */
export const luminaireNode = (c: Node<"float">) =>
  c
    .mul(c)
    .oneMinus()
    .mul(2)
    .add(1)
    .mul(smoothstepN(0.17, 0.42, c));

type Lobe = {
  V: Node<"vec3">;
  N: Node<"vec3">;
  T: Node<"vec3">;
  B: Node<"vec3">;
  NoV: Node<"float">;
  a: Node<"float">;
  aT: Node<"float">;
  aB: Node<"float">;
};

/**
 * Specular of a point source: anisotropic GGX (Burley's D) with Hammon's approximation of the
 * height-correlated Smith term (no square roots) and Schlick's Fresnel.
 */
function lobe(L: Node<"vec3">, NoL: Node<"float">, { V, N, T, B, NoV, a, aT, aB }: Lobe): Node<"float"> {
  const H = normalize(L.add(V));
  const ToH = dot(T, H);
  const BoH = dot(B, H);
  const NoH = dot(N, H);
  const k = ToH.mul(ToH)
    .div(aT.mul(aT))
    .add(BoH.mul(BoH).div(aB.mul(aB)))
    .add(NoH.mul(NoH));
  const D = float(1 / Math.PI).div(aT.mul(aB).mul(k).mul(k));
  const Vis = float(0.5).div(mix(NoL.mul(NoV).mul(2), NoL.add(NoV), a));
  const VoH = clampN(dot(V, H), 0, 1);
  const fresnel = exp2(VoH.mul(-5.55473).sub(6.98316).mul(VoH));
  return D.mul(Vis).mul(mix(0.04, 1, fresnel));
}

type LightAccumulators = Record<"directDiffuse" | "directSpecular", Node<"vec3">>;

/**
 * The average illuminance (lx, FAR_LUX) of the lamps along this surface: by the street's width
 * where the geometry carries it (aStreet.y, half of it; the classes of lampSpecFor), the deck's
 * lamps on the expressway, the edge of the pools on the paving. The classes split at the widths
 * lampSpecFor does (19.5 / 13 / 5.5 / 3 m).
 */
function farLuxNode(surface: SurfaceKind, hasStreet: boolean): Node<"float"> {
  if (surface === "porous") return float(FAR_LUX.expressway);
  if (surface === "paving" || surface === "concrete") return float(FAR_LUX.paving);
  if (!hasStreet) return float(FAR_LUX.street);
  // PLATEAU's road areas carry minus half their width (roadSurface.ts RoadAreaSurface).
  const width = abs(aStreet.y).mul(2);
  // Nothing to go by (arrows, numerals): a 9 m street's lamps.
  return select(
    width.greaterThanEqual(19.5),
    float(FAR_LUX.arterial),
    select(
      width.greaterThanEqual(13),
      float(FAR_LUX.main),
      select(
        width.greaterThanEqual(5.5),
        float(FAR_LUX.street),
        select(
          width.greaterThanEqual(3),
          float(FAR_LUX.residential),
          select(width.greaterThan(1), float(FAR_LUX.lane), float(FAR_LUX.street)),
        ),
      ),
    ),
  );
}

/**
 * The plaza's level (lx) from which it, not the street's own lamps beyond the list, sets the far
 * light of a road on it (plazaRoadLux). **Assumed**: the level a plaza's ground storey is lit from
 * (PLAZA_FLOOR_LIT_LUX, a quarter of a hub's level): inside it, the place counts as the plaza.
 */
export const PLAZA_OWNS_FAR_LUX = PLAZA_FLOOR_LIT_LUX;

/** How far (0–1) the plaza's level replaces the street's average beyond the listed lamps. */
export function plazaOwnsFar(plaza: number): number {
  return Math.min(Math.max(plaza / PLAZA_OWNS_FAR_LUX, 0), 1);
}

/**
 * A road surface's light (lx) from the station plazas' level (stationLight.ts) and the lamps: the
 * listed lamps' pools at this point, the average of the lamps beyond them (`average` × `share`,
 * farLight), topped up to the plaza's level where they fall short (a max, not a sum). Inside a
 * plaza (plazaOwnsFar) the plaza's level stands for the average beyond the list. What farLight
 * draws, on the CPU for the tests.
 * Why nothing here goes by the street's average inside a plaza: the GSI ribbons of two streets
 * overlap at the same height at a junction (roadSurface.ts lays each to its full width, 1 mm
 * apart) and the average goes by each ribbon's own width (farLuxNode). The r6 rule (plaza −
 * average) topped a 16 m ribbon (main 25 lx) up by 0 and the 9 m one under it by 7.6 lx, so
 * whichever ribbon won the depth test pixel by pixel showed as blotches metres across in 千葉駅東口's
 * plaza at night (2026-12-20); with the pools in its place, 街灯の光 なし (every street on the
 * average) still showed 25 against 20 lx. The pools and the plaza's level are the same for every
 * ribbon at a point.
 */
export function plazaRoadLux(pools: number, average: number, share: number, plaza: number): number {
  const far = average * share * (1 - plazaOwnsFar(plaza));
  return far + Math.max(plaza - pools - far, 0);
}

/**
 * The streets beyond the listed lamps: lit by the average of their lamps (farLuxNode) instead of
 * pools, fading in as the listed lamps fade out (farShare), on up-facing surfaces. Why: only the
 * nearest 8–32 lamps make pools, so past them (often under 100 m ahead) the streets went black at
 * night while the far ground glows (farGround.ts CITY_GLOW). Diffuse only, at every distance (no
 * 300 m cut: it is a few instructions and the haze takes it over). Round a station, topped up to
 * its plaza's level (plazaRoadLux); `pools` is the listed lamps' light here (streetLights).
 */
function farLight(
  light: LightAccumulators,
  surface: SurfaceKind,
  hasStreet: boolean,
  pools: Node<"vec3">,
): void {
  const far = UNIFORMS.stFar;
  const d = length(positionWorld.xz.sub(far.xy));
  const share = smoothstepN(far.z, far.w, d);
  const up = clampN(normalize(normalWorld).y, 0, 1);
  const albedo = diffuseContribution.mul(1 / Math.PI);
  const lit = UNIFORMS.stFarLight.xyz;
  const streetAverage = farLuxNode(surface, hasStreet).mul(share).mul(up);
  // Not on the expressway's deck: it is above the plaza, not of it.
  if (surface === "porous") {
    light.directDiffuse.addAssign(lit.mul(streetAverage).mul(albedo));
    return;
  }
  const level = plazaLuxNode();
  const average = lit.mul(streetAverage.mul(clampN(level.div(PLAZA_OWNS_FAR_LUX), 0, 1).oneMinus()));
  // Per channel: the pools of a sodium lamp are another colour than the LED level.
  const plaza = lit.mul(level.mul(up));
  const topUp = max(plaza.sub(pools).sub(average), vec3(0));
  light.directDiffuse.addAssign(average.add(topUp).mul(albedo));
}

/**
 * The lamps' pools and streaks, and the glints, added to the direct light. A wet road's
 * microfacets spread the reflection of a light towards the viewer (long vertical streaks) and keep
 * it narrow across: anisotropic GGX in a frame with B along the view direction laid on the surface
 * and T across it, alpha_B / alpha_T growing with the water film.
 */
function streetLights(light: LightAccumulators, hasGlints: boolean): Node<"vec3"> {
  const lamps = int(UNIFORMS.stState.x).toVar();
  // The pools' irradiance here (scene units, before the albedo): what farLight tops up.
  const pools = vec3(0).toVar();
  const glints = int(UNIFORMS.stState.y).toVar();
  // How: everything the loops read is fixed before the branch, so no shared value is first
  // computed inside it.
  const P = positionWorld;
  const toEye = cameraPosition.sub(P).toVar();
  const N = normalize(normalWorld).toVar();
  const albedo = diffuseContribution.mul(1 / Math.PI).toVar();
  const surfaceRoughness = roughness.toVar();
  const film = stFilm.toVar();
  // Beyond 300 m the haze has the street and the lamps' pools are a few pixels.
  const isNear = lamps.add(glints).greaterThan(0).and(dot(toEye, toEye).lessThanEqual(90000));
  If(isNear, () => {
    const V = normalize(toEye).toVar();
    const NoV = clampN(dot(N, V), 1e-3, 1).toVar();
    const along = V.sub(N.mul(dot(N, V)));
    const alongLength = length(along);
    const B = select(
      alongLength.greaterThan(1e-4),
      along.div(alongLength),
      normalize(cross(N, vec3(1, 0, 0))),
    ).toVar();
    const T = cross(N, B).toVar();
    const a = max(surfaceRoughness.mul(surfaceRoughness), 2e-3).toVar();
    const stretch = sqrt(mix(1, 3.5, film));
    const frame: Lobe = { V, N, T, B, NoV, a, aT: a.div(stretch).toVar(), aB: a.mul(stretch).toVar() };
    // Pole lamps: the pool (their distribution) and the streak (at least the glare of the housing).
    Loop({ start: int(0), end: lamps, type: "int", condition: "<" }, ({ i }) => {
      const source = UNIFORMS.stLight.element(i).toVar();
      const toLight = source.xyz.sub(P);
      const d2 = max(dot(toLight, toLight), 0.04).toVar();
      const L = toLight.mul(inverseSqrt(d2)).toVar();
      const NoL = dot(N, L).toVar();
      // stColor.w: how far below the lamp it lights (lightDepth; 0: no limit).
      const depth = UNIFORMS.stColor.element(i).w;
      const isReached = depth.lessThanEqual(0).or(toLight.y.lessThan(depth));
      If(NoL.greaterThan(0).and(isReached), () => {
        const shape = luminaireNode(L.y).toVar();
        const E = UNIFORMS.stColor.element(i).xyz.mul(source.w.mul(NoL).div(d2)).toVar();
        pools.addAssign(E.mul(shape));
        light.directDiffuse.addAssign(E.mul(shape).mul(albedo));
        light.directSpecular.addAssign(E.mul(max(shape, GLARE_FLOOR).mul(lobe(L, NoL, frame))));
      });
    });
    if (!hasGlints) return;
    // Glints (signal heads, car lamps): only their reflection, so only on the carriageway (asphalt,
    // paint) and only once it is wet or glossy: on dry asphalt the lobe spreads them to nothing.
    const isDull = film.lessThan(0.02).and(surfaceRoughness.greaterThan(0.55));
    If(isDull.not(), () => {
      Loop({ start: int(0), end: glints, type: "int", condition: "<" }, ({ i }) => {
        const slot = lamps.add(i);
        const source = UNIFORMS.stLight.element(slot).toVar();
        const toLight = source.xyz.sub(P);
        const d2 = max(dot(toLight, toLight), 0.04).toVar();
        const L = toLight.mul(inverseSqrt(d2)).toVar();
        const NoL = dot(N, L).toVar();
        If(NoL.greaterThan(0), () => {
          const E = UNIFORMS.stColor.element(slot).xyz.mul(source.w.mul(NoL).div(d2));
          light.directSpecular.addAssign(E.mul(lobe(L, NoL, frame)));
        });
      });
    });
  });
  return pools;
}

/** Three's physical lighting plus the street lamps' light (Why not PointLights: see the top). */
class StreetLightingModel extends PhysicalLightingModel {
  constructor(
    private readonly surface: SurfaceKind,
    private readonly hasStreet: boolean,
  ) {
    super();
  }

  override start(builder: NodeBuilder): void {
    super.start(builder);
    const { reflectedLight } = builder.context as { reflectedLight: LightAccumulators };
    const surface = this.surface;
    const isCarriageway = surface === "asphalt" || surface === "porous" || surface === "paint";
    const pools = streetLights(reflectedLight, isCarriageway);
    farLight(reflectedLight, surface, this.hasStreet, pools);
  }
}

export type StreetMaterialOptions = MeshStandardNodeMaterialParameters & {
  /** The geometry carries `aStreet`, which puts puddles in the gutter and the wheel ruts. */
  hasStreet?: boolean;
  base?: StreetBase;
};

/**
 * A street surface (asphalt, markings, paving, kerbs): the standard material under the wet
 * shading of 雨の路面 and the light of the nearest street lamps (StreetLights.update).
 */
export class StreetMaterial extends MeshStandardNodeMaterial {
  readonly surface: SurfaceKind;
  readonly hasStreet: boolean;
  wetRoads: WetMode;
  private snow = winter;
  private readonly base: StreetBase;

  constructor(
    surface: SurfaceKind,
    { hasStreet = false, base = {}, ...parameters }: StreetMaterialOptions = {},
  ) {
    super(parameters);
    this.surface = surface;
    this.hasStreet = hasStreet;
    this.base = base;
    this.wetRoads = wetMode();
    Object.assign(this, streetNodes(surface, hasStreet, this.wetRoads, base));
    shaded.add(this);
    this.addEventListener("dispose", () => shaded.delete(this));
  }

  /** Switches the wet shading (rebuilt on the next draw). */
  setWetRoads(mode: WetMode): void {
    const isSame = mode === this.wetRoads && this.snow === winter;
    if (isSame) return;
    this.wetRoads = mode;
    this.snow = winter;
    Object.assign(this, streetNodes(this.surface, this.hasStreet, mode, this.base));
    this.needsUpdate = true;
  }

  override setupLightingModel(): PhysicalLightingModel {
    return new StreetLightingModel(this.surface, this.hasStreet);
  }

  // The lighting model is not a node, so the surface goes into the key: kinds must not share one.
  override customProgramCacheKey(): string {
    return `${super.customProgramCacheKey()}:street-${this.surface}-${this.hasStreet}-${this.wetRoads}${this.snow ? "-snow" : ""}`;
  }
}

/** Every street material, to switch when 雨の路面 changes. */
const shaded = new Set<StreetMaterial>();
GRAPHICS.onChange((settings) => {
  for (const m of shaded) m.setWetRoads(settings.wetRoads);
});

// ---------- lamp models ----------

/** The model (streetGear.ts Lamp, LampLens) is a lamp at H = 10 m, pole foot at the origin, the arm along +Z; scaled by H / 10. */
const MODEL_HEIGHT = 10;
const MODEL_REACH = 1.8;
const LENS_DROP = 0.07; // lens centre below the arm's end

// ---------- the lights in the world ----------

type EnvLike = {
  snowCover?: number;
  outdoorSnow?: number;
  wetness: number;
  nightFactor: number;
  weather: string;
  isRaining(): boolean;
  getObservation(): { precip10m: number | null } | null;
};

export type StreetLightDeps = {
  /** Height of the walking surface at (x, z): the paving where PLATEAU has a pavement. */
  groundAt: (x: number, z: number) => number | null;
  /** False where a building stands over (x, z) (GSI 幅員 wider than the street). */
  isOpen: (x: number, z: number, groundY: number) => boolean;
  /**
   * True inside the terrain's cut-outs over a cut or a tunnel portal (groundCuts.ts, P9): the
   * ground there is the box's or the walls', so a street lamp on the ground would stand inside the
   * tunnel (P2.7-5: one stood in 麻布台's box at night). Absent: none.
   */
  isCut?: (x: number, z: number) => boolean;
  control: { approaches: Approach[]; state(ap: Approach): LightState };
  traffic: { forEachCar(visit: (object: Object3D, speed: number, kind: string | null) => void): void };
  /** The player's car: its tail lamps glint behind it while its lights are on. */
  player: { object: Object3D; headlights: Array<{ intensity: number }> };
};

const SIGNAL_HEIGHT = 5.2; // trafficControl's head height above the ground
const SIGNAL_CANDELA = 400;
const HEAD_CANDELA = 3000; // a pair of low beams, towards the road ahead
const TAIL_CANDELA = 40;
const LENS_GLOW = 10; // lens radiance (× colour) when on: well above 1 for the bloom
// A flashing lamp glints steadily at its colour (the glint is a soft wash, not the lamp itself);
// a dark signal adds nothing.
const SIGNAL_COLOURS: Record<LightState, Color> = {
  green: new Color(0x19e6b4),
  yellow: new Color(0xffc21a),
  red: new Color(0xff2a1a),
  flashingYellow: new Color(0xffc21a),
  flashingRed: new Color(0xff2a1a),
  off: new Color(0x000000),
};
const HEAD_COLOUR = new Color(0xfff2d6);
const TAIL_COLOUR = new Color(0xff1a0d);
const HALF_LENGTH: Record<string, number> = { bus: 5.5, truck10t: 5.2, truck8t: 4.2, motorbike: 1 };

/** Half the way between a car's left and right lamps (m); a motorbike has one of each. */
const LAMP_HALF_GAUGE: Record<string, number> = { bus: 1, truck10t: 1, truck8t: 1, motorbike: 0 };
/** From here (m) on a car's two lamps are one light: a few pixels apart. */
const ONE_LAMP_FROM = 70;

/** How far to the driver's right of a signal head's centre each of its lamps is (m), as it is drawn. */
const SIGNAL_LENS_X = new Map(
  lampLayout(VEHICLE_HEAD).map(({ lamp, x }) => [
    lamp as string,
    x * SIGNAL_MOUNTS[VEHICLE_HEAD.mount].drawScale,
  ]),
);

/**
 * Where the lit lamp of a signal head facing (faceX, faceZ) is from its centre, sideways. Why not the
 * centre: the glow in the air (streetAir.ts) lit the dark middle lens as red as the lit one.
 */
export function litLens(state: LightState, faceX: number, faceZ: number): { x: number; z: number } {
  const colour = state === "flashingRed" ? "red" : state === "flashingYellow" ? "yellow" : state;
  const right = SIGNAL_LENS_X.get(colour) ?? 0;
  return { x: faceZ * right, z: -faceX * right };
}

type Lamp = LampSite & { ground: number | null; hidden: boolean; collider: RAPIER.Collider | null };
type Head = { x: number; y: number; z: number; faceX: number; faceZ: number; approach: Approach };

/** One road network's lamps: what lights the street, stands solid on it and glints, replaced as a whole. */
type LampSet = {
  readonly lamps: Lamp[];
  /** Where each lamp's light is, and whether it gives any (for nearestLamps, every frame). */
  readonly xs: Float32Array;
  readonly zs: Float32Array;
  readonly live: Uint8Array;
  readonly heads: Head[];
  /** The poles' colliders. */
  readonly body: RAPIER.RigidBody | null;
};
const lampSet = (lamps: Lamp[], heads: Head[], body: RAPIER.RigidBody | null): LampSet => ({
  lamps,
  xs: new Float32Array(lamps.length),
  zs: new Float32Array(lamps.length),
  live: new Uint8Array(lamps.length),
  heads,
  body,
});

/**
 * 道路照明 along the road graph: instanced poles and luminaires (two draw calls), solid poles, and
 * each frame the nearest lamps, signal heads and car lamps written into the street shading.
 */
const UNIFORMS = STREET_LIGHT_UNIFORMS;

export class StreetLights {
  /** Debug switch (window.__game.streetLights.enabled) for A/B frame timing. */
  enabled = true;
  /** Debug override of 街灯の光 (lamps in the shaders) for frame-time checks; null = the setting. */
  limit: number | null = null;
  private readonly instances = new RoadInstances();
  /** The lamps in the world now; a rebuild prepares the next ones beside them (rebuildSteps). */
  private set = lampSet([], [], null);
  /** The body of the lamps being prepared, until they are in the world. */
  private stagedBody: RAPIER.RigidBody | null = null;
  private metal: InstancedMesh | null = null;
  private lens: InstancedMesh | null = null;
  private readonly lensMaterial = new MeshBasicMaterial({ color: 0xffffff });
  private readonly led = lampColour(LED_KELVIN);
  private readonly sodium = lampColour(SODIUM_KELVIN);
  private lastSettle = -Infinity;
  private lastDark = -1;
  private time = 0;
  private rain = 0;
  private readonly picked = new Int32Array(MAX_LAMPS);
  private readonly pickedDist = new Float32Array(MAX_LAMPS);
  private readonly patches = Array.from({ length: MAX_BOUNCE_PATCHES }, (): BouncePatch => ({
    x: 0,
    y: 0,
    z: 0,
    radius: 0,
    r: 0,
    g: 0,
    b: 0,
  }));
  private readonly tmp = new Object3D();
  private readonly forward = new Vector3();
  private readonly colour = new Color();

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly deps: StreetLightDeps,
  ) {}

  get count(): number {
    return this.lamps.length;
  }

  private get lamps(): readonly Lamp[] {
    return this.set.lamps;
  }

  /**
   * The street's lamp poles standing now as the sign clash rules' boxes (family "lamp", role "pole"):
   * the review hook (window.__game.debug.signClashes) judges them by X5. Not the decks' lamps, nor
   * hidden ones, nor those under a viaduct (not drawn), nor one whose ground is not known yet.
   */
  debugClashParts(): ClashPart[] {
    const parts: ClashPart[] = [];
    this.lamps.forEach((lamp, i) => {
      const isStanding = lamp.deckY === undefined && !lamp.hidden && lamp.ground !== null;
      if (!isStanding) return;
      // One a viaduct leaves no room for is neither drawn nor solid (isUnderDeck).
      const isLeftOut = isUnderDeck(lamp.overhead, lamp.ground ?? 0, lamp.spec.height);
      if (isLeftOut) return;
      const h = lamp.spec.height;
      parts.push({
        sign: String(i),
        family: "lamp",
        role: "pole",
        cls: "support",
        centre: { x: lamp.x, y: (lamp.ground ?? 0) + h / 2, z: lamp.z },
        half: [
          { x: LAMP_FOOT_M, y: 0, z: 0 },
          { x: 0, y: h / 2, z: 0 },
          { x: 0, y: 0, z: LAMP_FOOT_M },
        ],
      });
    });
    return parts;
  }

  private get live(): Uint8Array {
    return this.set.live;
  }

  /**
   * Hide every lamp inside a cut's hole now (a hole that arrived after the lamps: expressway.onBore),
   * whatever its distance from the camera. Returns how many it hid.
   */
  hideInCuts(): number {
    let hidden = 0;
    this.lamps.forEach((lamp, i) => {
      const isNewlyCut =
        !lamp.hidden && lamp.deckY === undefined && (this.deps.isCut?.(lamp.x, lamp.z) ?? false);
      if (!isNewlyCut) return;
      lamp.hidden = true;
      this.place(lamp, i);
      hidden++;
    });
    return hidden;
  }

  /** The lamps' pole feet, for the street furniture that must keep clear of them (utilityPoles.ts). */
  feet(): Array<{ x: number; z: number }> {
    // A deck's lamps stand on the deck, out of the way of anything on the ground.
    return this.lamps.filter((l) => l.deckY === undefined).map((l) => ({ x: l.x, z: l.z }));
  }

  /** Lamps hidden (inside a building or a cut's hole), for tests and the console. */
  get hiddenCount(): number {
    return this.lamps.filter((l) => l.hidden).length;
  }

  update(dt: number, camera: Camera, env: EnvLike, now: number): void {
    if (now - this.lastSettle > 2000) {
      this.lastSettle = now;
      this.settle(camera.position);
    }
    const raining = env.isRaining();
    snowCover.value = env.snowCover ?? 0;
    const packed = (env.outdoorSnow ?? snowCover.value) > 0;
    const changingSeason = packed !== winter;
    if (changingSeason) {
      winter = packed;
      for (const m of shaded) m.setWetRoads(m.wetRoads);
    }
    const dark = darkness(env.nightFactor, raining || env.weather === "snow");
    if (Math.abs(dark - this.lastDark) > 0.004) {
      this.lastDark = dark;
      this.paintLenses(dark, env.nightFactor);
    }
    this.time = (this.time + dt) % 1000;
    // Rings start and stop with the rain over about a second.
    const mm = raining
      ? Math.max(env.weather === "rain" ? 8 : 0, (env.getObservation()?.precip10m ?? 0) * 6)
      : 0;
    this.rain += (rippleAmount(mm) - this.rain) * Math.min(1, dt * 1.5);
    const isWet = this.enabled && wetMode() !== "off";
    const state = UNIFORMS.stState.value;
    state.z = isWet ? env.wetness : 0;
    state.w = this.time;
    UNIFORMS.stRain.value = isWet && this.rain > 0.01 ? this.rain : 0;
    const setting = GRAPHICS.settings.streetLights;
    const lamps = this.limit ?? Number(setting);
    const glints = GLINTS[String(this.limit ?? setting)] ?? GLINTS["32"];
    this.scene.bounce.length = 0;
    const [lit, glinting] = this.enabled ? this.fillLights(camera, dark, env, lamps, glints) : [0, 0];
    if (!this.enabled) UNIFORMS.stFarLight.value.set(0, 0, 0, 0);
    state.x = lit;
    state.y = glinting;
    if (this.metal) this.metal.visible = this.enabled;
    if (this.lens) this.lens.visible = this.enabled;
  }

  /** Never during a rebuild (main.ts runs both in roadUpdates, one after the other): only `set` moves. */
  reanchor(matrix: Matrix4, rotation: Quaternion): void {
    this.instances.reanchor(matrix);
    const { xs, zs, heads, body } = this.set;
    const point = new Vector3();
    const direction = new Vector3();
    for (const [i, lamp] of this.lamps.entries()) {
      const ground = lamp.ground ?? 0;
      point.set(xs[i], ground + lamp.spec.height, zs[i]).applyMatrix4(matrix);
      xs[i] = point.x;
      zs[i] = point.z;
      const moveY = (y: number) => point.set(lamp.x, y, lamp.z).applyMatrix4(matrix).y;
      const hasDeck = lamp.overhead.foot.length > 0 || lamp.overhead.head.length > 0;
      if (hasDeck)
        lamp.overhead = { foot: lamp.overhead.foot.map(moveY), head: lamp.overhead.head.map(moveY) };
      point.set(lamp.x, ground, lamp.z).applyMatrix4(matrix);
      lamp.x = point.x;
      lamp.z = point.z;
      if (lamp.ground !== null) lamp.ground = point.y;
      if (lamp.deckY !== undefined) lamp.deckY = lamp.ground ?? lamp.deckY;
      direction.set(lamp.ax, 0, lamp.az).applyQuaternion(rotation);
      lamp.ax = direction.x;
      lamp.az = direction.z;
    }
    for (const head of heads) {
      point.set(head.x, head.y, head.z).applyMatrix4(matrix);
      head.x = point.x;
      head.y = point.y;
      head.z = point.z;
      direction.set(head.faceX, 0, head.faceZ).applyQuaternion(rotation);
      head.faceX = direction.x;
      head.faceZ = direction.z;
    }
    if (body) reanchorBody(body, matrix, rotation);
    this.lastSettle = performance.now();
  }

  rebuild(graph: RoadGraph | null, at: LampKerb = {}): void {
    for (const _ of this.rebuildSteps(graph, at)) {
      /* synchronous compatibility path */
    }
  }

  /** `at`: the kerb drawn and the 横断歩道's mouths the street lamps stand against (LampKerb). */
  rebuildAsync(graph: RoadGraph, work: FrameWork, at: LampKerb = {}): Promise<void> {
    return work.run(this.rebuildSteps(graph, at));
  }

  /**
   * The lamps of a new road network, worked out over many frames while the old ones stay lit, then
   * put in their place in one go (swapIn). Why not take the old ones down first (as before): the
   * network is built again every 10–15 s at 110 km/h, and from the first step to the last no lamp
   * shone, stood or glinted: at night the whole street went black for 2–4 frames each time
   * (knowledge/street-lighting-and-wet-roads.md).
   */
  private *rebuildSteps(graph: RoadGraph | null, at: LampKerb = {}): Generator<void | boolean> {
    // Left by a rebuild that threw before its lamps were in.
    if (this.stagedBody) this.world.removeRigidBody(this.stagedBody);
    this.stagedBody = null;
    if (!graph) {
      this.clear(true);
      this.instances.end();
      return;
    }
    const t0 = performance.now();
    const streetSites = yield* placeLampSteps(graph, at);
    const sites = [...streetSites, ...(yield* placeDeckLampSteps(graph))];
    // A lamp in a cut's hole is hidden from the start, wherever the camera is (settle only looks
    // within 220 m every 2 s: a view shot far off showed one standing in 麻布台's box, P2.7-5).
    // A deck's lamp stands on its deck (deckY), whatever the ground or a cut's hole below it.
    const lamps = sites.map((s) => ({
      ...s,
      ground: s.deckY ?? this.deps.groundAt(s.x, s.z),
      hidden: s.deckY === undefined && (this.deps.isCut?.(s.x, s.z) ?? false),
      collider: null,
    }));
    const n = lamps.length;
    this.stagedBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const next = lampSet(lamps, this.signalHeads(), this.stagedBody);
    // Why not write into new meshes: the instanced meshes are kept for good (RoadInstances), and the
    // old lamps are still drawn with them.
    const matrices = new Float32Array(n * 16);
    for (const [i, lamp] of next.lamps.entries()) {
      this.arrange(next, lamp, i).toArray(matrices, i * 16);
      const checkpoint = i % 32 === 0;
      if (checkpoint) yield;
    }
    const swapStart = performance.now();
    this.swapIn(next, matrices);
    const swapMs = performance.now() - swapStart;
    // The frame that draws them first does no more of the streets' work.
    yield true;
    log("street_lights_placed", {
      lamps: n,
      sodium: lamps.filter((l) => l.sodium).length,
      // Of the lamps whose ground is known: before the terrain has loaded a lamp's height is a guess.
      underDeck: lamps.filter((l) => l.ground !== null && isUnderDeck(l.overhead, l.ground, l.spec.height))
        .length,
      byClass: Object.fromEntries(
        ["arterial", "main", "street", "residential", "lane", "expressway"].map((c) => [
          c,
          lamps.filter((l) => l.spec.name === c).length,
        ]),
      ),
      signals: next.heads.length,
      durationMs: Math.round(performance.now() - t0),
      swapMs: Math.round(swapMs * 10) / 10,
    });
  }

  private clear(reuse = false): void {
    if (reuse) this.instances.begin();
    else this.instances.clear();
    for (const m of [this.metal, this.lens]) if (m) this.scene.remove(m);
    this.metal = this.lens = null;
    if (this.set.body) this.world.removeRigidBody(this.set.body);
    this.set = lampSet([], [], null);
  }

  /**
   * The prepared lamps in the old ones' place, all at once: no yield in here, so no frame is drawn
   * without lamps, or with the lamps' light and not their lenses.
   */
  private swapIn(next: LampSet, matrices: Float32Array): void {
    this.clear(true);
    this.set = next;
    this.stagedBody = null;
    const n = next.lamps.length;
    const [metal] = gearParts("Lamp");
    this.metal = this.instances.take(metal.geometry, metal.material, n);
    this.lens = this.instances.take(gearShape("LampLens"), this.lensMaterial, n);
    for (let i = 0; i < n; i++) this.lens.setColorAt(i, this.colour.setScalar(0.2));
    for (const m of [this.metal, this.lens]) {
      m.instanceMatrix.array.set(matrices);
      m.instanceMatrix.needsUpdate = true;
      m.frustumCulled = false; // instances span the whole area
      this.scene.add(m);
    }
    this.metal.castShadow = true;
    // The next update(), before the next frame is drawn, gives the lenses their colours.
    this.lastDark = -1;
    this.instances.end();
    // A cut's hole that came while they were prepared was taken out of the old lamps only.
    this.hideInCuts();
  }

  /** Lamp i of the lamps in the world, at its current ground height (arrange), and its instance. */
  private place(lamp: Lamp, i: number): void {
    const matrix = this.arrange(this.set, lamp, i);
    for (const m of [this.metal, this.lens]) {
      if (!m) continue;
      m.setMatrixAt(i, matrix);
      m.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Collider and light position of lamp i of `set` at its current ground height; returns where its
   * pole and luminaire are drawn (a matrix used again by the next call).
   */
  private arrange(set: LampSet, lamp: Lamp, i: number): Matrix4 {
    const scale = lamp.spec.height / MODEL_HEIGHT;
    const g = lamp.ground ?? 0;
    const isGone = lamp.hidden || isUnderDeck(lamp.overhead, g, lamp.spec.height);
    const o = this.tmp;
    o.position.set(lamp.x, g, lamp.z);
    o.rotation.set(0, Math.atan2(lamp.ax, lamp.az), 0);
    o.scale.setScalar(isGone ? 0 : scale);
    o.updateMatrix();
    // The light source: the lens under the end of the arm.
    const out = (MODEL_REACH + 0.2) * scale;
    set.xs[i] = lamp.x + lamp.ax * out;
    set.zs[i] = lamp.z + lamp.az * out;
    set.live[i] = isGone || lamp.ground === null ? 0 : 1;
    if (lamp.collider) this.world.removeCollider(lamp.collider, false);
    lamp.collider = null;
    // A deck's pole stands in the 壁高欄, which keeps a car off it.
    const isOnDeck = lamp.deckY !== undefined;
    if (isGone || isOnDeck || !set.body) return o.matrix;
    const h = lamp.spec.height - 0.3 * scale;
    lamp.collider = this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(h / 2, 0.11 * scale)
        .setTranslation(lamp.x, g + h / 2, lamp.z)
        .setCollisionGroups(PROP_GROUPS),
      set.body,
    );
    return o.matrix;
  }

  /**
   * The ground and the paving stream in after the graph: re-seat lamps near the camera on it, and
   * hide those that turn out to stand inside a building.
   */
  private settle(focus: Vector3): void {
    this.lamps.forEach((lamp, i) => {
      const isOnDeck = lamp.deckY !== undefined;
      if (isOnDeck || lamp.hidden || Math.hypot(lamp.x - focus.x, lamp.z - focus.z) > 350) return;
      const g = this.deps.groundAt(lamp.x, lamp.z);
      if (g === null) return;
      const isNear = Math.hypot(lamp.x - focus.x, lamp.z - focus.z) < 220;
      const isInCut = this.deps.isCut?.(lamp.x, lamp.z) ?? false;
      const isInside = isNear && (isInCut || !this.deps.isOpen(lamp.x, lamp.z, g));
      const hasMoved = lamp.ground === null || Math.abs(g - lamp.ground) > 0.05;
      if (!isInside && !hasMoved) return;
      lamp.ground = g;
      lamp.hidden = isInside;
      this.place(lamp, i);
    });
  }

  /** Lens colours: off (a grey lens by day), or lit once each lamp's photocell says so. */
  private paintLenses(dark: number, night: number): void {
    const lens = this.lens;
    if (!lens) return;
    const off = 0.03 + 0.25 * (1 - night);
    this.lamps.forEach((lamp, i) => {
      const on = lampOn(dark, lamp.threshold);
      const base = lamp.sodium ? this.sodium : this.led;
      const lit = LENS_GLOW * on;
      const unlit = off * (1 - on);
      this.colour.setRGB(base.r * lit + unlit, base.g * lit + unlit, base.b * lit + unlit);
      lens.setColorAt(i, this.colour);
    });
    if (lens.instanceColor) lens.instanceColor.needsUpdate = true;
  }

  /**
   * Signal heads where trafficControl hangs them (Approach.head: beyond the junction, or just past
   * a 単路 crossing's crosswalk, over the approach's lane). Why not work the place out here: a
   * copy of the junction rule put a 単路 crossing's glow at the segment's end, the next junction.
   */
  private signalHeads(): Head[] {
    const heads: Head[] = [];
    for (const ap of this.deps.control.approaches) {
      const at = ap.head;
      if (ap.kind !== "signal" || !at) continue;
      const g = this.deps.groundAt(at.x, at.z) ?? 0;
      heads.push({
        x: at.x,
        y: g + SIGNAL_HEIGHT,
        z: at.z,
        faceX: -ap.travel.x,
        faceZ: -ap.travel.z,
        approach: ap,
      });
    }
    return heads;
  }

  /**
   * The average light of the lamps left out of the list (farLight): from `cutoff` (farShare's
   * band) round the ranking point (x, z), in the LED colour, as far on as the lamps are.
   */
  private fillFar(x: number, z: number, dark: number, listed: number, cutoff: number): void {
    const far = UNIFORMS.stFar.value;
    const light = UNIFORMS.stFarLight.value;
    const on = this.enabled ? lampsOn(dark) : 0;
    const c = this.led;
    light.set(c.r * LUX * on, c.g * LUX * on, c.b * LUX * on, 0);
    // farShare as a smoothstep band: everywhere (no lamps listed), from 0.7–1 × cutoff, or nowhere.
    const isEverywhere = listed === 0;
    const isNowhere = !isEverywhere && !Number.isFinite(cutoff);
    if (isEverywhere) far.set(x, z, -2, -1);
    else if (isNowhere) far.set(x, z, 1e7, 2e7);
    else far.set(x, z, cutoff * 0.7, cutoff);
  }

  /** Writes this frame's lamps, then glints, into the shared uniforms; returns how many of each. */
  private fillLights(
    camera: Camera,
    dark: number,
    env: EnvLike,
    maxLamps: number,
    budget: { signals: number; cars: number },
  ): [number, number] {
    let n = 0;
    const push = (x: number, y: number, z: number, intensity: number, c: Color, depth = 0) => {
      if (intensity <= 1e-4 || n >= MAX_LIGHTS) return;
      lightSlots[n].set(x, y, z, intensity);
      colourSlots[n].set(c.r, c.g, c.b, depth);
      n++;
    };
    camera.getWorldDirection(this.forward);
    const eye = camera.position;
    // Rank lamps round a point ahead of the camera: those in view matter most.
    const fx = eye.x + this.forward.x * 25;
    const fz = eye.z + this.forward.z * 25;
    const wanted = Math.min(MAX_LAMPS, Math.max(0, maxLamps));
    this.fillFar(fx, fz, dark, 0, Infinity);
    const isLit = dark > 0.18 && wanted > 0;
    if (isLit) {
      const picked = this.picked.subarray(0, wanted);
      const dist = this.pickedDist.subarray(0, wanted);
      const { xs, zs } = this.set;
      const { count, cutoff } = nearestLamps(xs, zs, this.live, fx, fz, wanted, picked, dist);
      this.fillFar(fx, fz, dark, count, cutoff);
      // A smaller list needs its own fade before a different lamp takes the last slot.
      const end = count > MAX_BOUNCE_PATCHES ? dist[MAX_BOUNCE_PATCHES] : Infinity;
      for (let k = 0; k < count; k++) {
        const i = picked[k];
        const lamp = this.lamps[i];
        const on = lampOn(dark, lamp.threshold) * edgeFade(dist[k], cutoff);
        const y = (lamp.ground ?? 0) + lamp.spec.height - LENS_DROP * (lamp.spec.height / MODEL_HEIGHT);
        const colour = lamp.sodium ? this.sodium : this.led;
        push(xs[i], y, zs[i], lamp.spec.candela * LUX * on, colour, lightDepth(lamp));
        const ground = lamp.ground;
        const outside = k >= MAX_BOUNCE_PATCHES || on <= 0 || ground === null;
        if (outside) continue;
        const fade = edgeFade(dist[k], end);
        const reflected = on * fade * roadBounce(lamp.spec, env.wetness, snowCover.value);
        const p = this.patches[k];
        p.x = xs[i];
        p.y = ground;
        p.z = zs[i];
        p.radius = lamp.spec.height * 0.85;
        p.r = colour.r * reflected;
        p.g = colour.g * reflected;
        p.b = colour.b * reflected;
        this.scene.bounce.push(p);
      }
    }
    const lamps = n;
    // Glints show at night, and faintly on a wet road by day (dry asphalt by day: nothing to see).
    const glint = Math.max(env.nightFactor, 0.3 * env.wetness);
    const hasGlints = glint > 0.02 && budget.signals + budget.cars > 0;
    if (!hasGlints) return [lamps, 0];
    const facing = (x: number, z: number, faceX: number, faceZ: number) => {
      const dx = eye.x - x;
      const dz = eye.z - z;
      const d = Math.hypot(dx, dz) || 1;
      return smoothstep(-0.2, 0.5, (dx * faceX + dz * faceZ) / d);
    };
    // Signal heads: the lit lamp of the nearest heads facing the camera.
    const heads = this.set.heads
      .map((h) => ({ h, d: Math.hypot(h.x - eye.x, h.z - eye.z) }))
      .filter((e) => e.d < 220)
      .toSorted((a, b) => a.d - b.d)
      .slice(0, budget.signals);
    for (const { h, d } of heads) {
      const w = facing(h.x, h.z, h.faceX, h.faceZ) * (1 - smoothstep(150, 220, d));
      const state = this.deps.control.state(h.approach);
      const lens = litLens(state, h.faceX, h.faceZ);
      push(h.x + lens.x, h.y, h.z + lens.z, SIGNAL_CANDELA * LUX * glint * w, SIGNAL_COLOURS[state]);
    }
    // Car lamps: the nearest cars (traffic and the player's, when its lights are on).
    const cars: Array<{ o: Object3D; half: number; gauge: number; d: number; isHeadOn: boolean }> = [];
    const isPlayerLit =
      this.deps.player.object.visible && this.deps.player.headlights.some((l) => l.intensity > 0);
    const isNight = env.nightFactor > 0.3;
    this.deps.traffic.forEachCar((o, _speed, kind) => {
      if (!o.visible) return;
      const d = Math.hypot(o.position.x - eye.x, o.position.z - eye.z);
      const half = HALF_LENGTH[kind ?? ""] ?? 2.2;
      if (d < 160) cars.push({ o, half, gauge: LAMP_HALF_GAUGE[kind ?? ""] ?? 0.65, d, isHeadOn: isNight });
    });
    if (isPlayerLit) {
      const o = this.deps.player.object;
      cars.push({
        o,
        half: 2.2,
        gauge: 0.65,
        d: Math.hypot(o.position.x - eye.x, o.position.z - eye.z),
        isHeadOn: false,
      });
    }
    cars.sort((a, b) => a.d - b.d);
    const fwd = this.forward;
    /** A pair of lamps `gauge` either side of the car's middle, or one light far off. */
    const pushPair = (at: Vector3, intensity: number, colour: Color, gauge: number) => {
      const sides = gauge > 0 ? [-gauge, gauge] : [0];
      for (const side of sides)
        push(at.x + fwd.z * side, at.y, at.z - fwd.x * side, intensity / sides.length, colour);
    };
    const at = new Vector3();
    for (const { o, half, gauge, d, isHeadOn } of cars.slice(0, budget.cars)) {
      fwd.set(0, 0, 1).applyQuaternion(o.quaternion).setY(0).normalize();
      const fade = 1 - smoothstep(110, 160, d);
      const p = o.position;
      const apart = d < ONE_LAMP_FROM ? gauge : 0;
      if (isHeadOn) {
        const x = p.x + fwd.x * half;
        const z = p.z + fwd.z * half;
        const lit = HEAD_CANDELA * LUX * glint * fade * facing(x, z, fwd.x, fwd.z);
        pushPair(at.set(x, p.y + 0.1, z), lit, HEAD_COLOUR, apart);
      }
      const x = p.x - fwd.x * half;
      const z = p.z - fwd.z * half;
      const lit = TAIL_CANDELA * LUX * glint * fade * facing(x, z, -fwd.x, -fwd.z);
      pushPair(at.set(x, p.y + 0.2, z), lit, TAIL_COLOUR, apart);
    }
    return [lamps, n - lamps];
  }
}
