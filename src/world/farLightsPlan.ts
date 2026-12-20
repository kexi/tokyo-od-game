import { Vector3 } from "../gpu";
import { ST, STATION_STRIDE, type XwChunk, type XwTile } from "../expressway/format";
import type { LocalFrame } from "../geo/frame";
import {
  EXPRESSWAY_FLOW,
  LAMP_HEIGHT,
  LANE_M,
  LAYER_HEIGHT,
  type LaneFlow,
  POINT,
  SLOT_M,
  SLOWING_POWER,
  STREET_FLOW,
} from "./farLightsAssumptions";
import { CARPET } from "./farGround";
import type { FarRoad } from "./farLightsData";
import { volumeAtHour } from "./trafficVolume";

/**
 * The far traffic's lights without a scene: which lanes carry them, the places (slots) the cars pass
 * through, how many of them the hour fills and how fast they go; and the shader's arithmetic
 * (farLights.ts), here for the tests.
 *
 * How the stream runs: every lane is cut into places SLOT_M long, counted from the road's start. All
 * cars of one kind of road move at the same pace, so at phase φ (0–1) the car in place k stands at
 * (k + φ + its own jitter) · SLOT_M, and when φ wraps it is the next place's car. A car is then
 * number (k − wraps) of its lane for as long as it drives: whether it is on the road at this hour and
 * how it looks come from a hash of that number, never from the place. The GPU works all of it out
 * from two numbers a frame (φ and wraps).
 */

/** The flows, in the order of the shader's `flow`. */
export const FLOW = { street: 0, expressway: 1 } as const;
export type FlowKind = (typeof FLOW)[keyof typeof FLOW];
const FLOWS: readonly LaneFlow[] = [STREET_FLOW.value, EXPRESSWAY_FLOW.value];

/** Cars numbered on a lane before the numbers come round again (a power of two, over any road's places). */
export const CAR_CYCLE = 4096;
/** Slots a car number's hash fades in over, as the hour fills the road (share of all the cars). */
const FILL_BAND = 0.04;

/** Vertices from `at` on: lanes along the line and against it, and metres over `heights`' ground. */
export type PathSection = { at: number; forward: number; backward: number; lift: number };

/** A road the lights run along. */
export type LightPath = {
  /** Its number among the paths: the cars' hashes start from it. */
  id: number;
  flow: FlowKind;
  oneway: boolean;
  /** lon, lat, …. */
  coords: number[];
  /** Metres from the start at each vertex. */
  cum: number[];
  /** Road surface at each vertex (T.P. m), or null where it lies on the ground drawn. */
  heights: number[] | null;
  sections: PathSection[];
  /** [west, south, east, north] (degrees). */
  box: [number, number, number, number];
};

const DEG = Math.PI / 180;
const LAT_M = 110_950;
/** Metres per degree of longitude on the equator (lonMetres scales it by the latitude's cosine). */
const LON_M = 111_320;
const lonMetres = (lat: number) => LON_M * Math.cos(lat * DEG);

function pathOf(
  id: number,
  flow: FlowKind,
  oneway: boolean,
  coords: number[],
  heights: number[] | null,
  sections: PathSection[],
): LightPath {
  const cum = [0];
  const perLon = lonMetres(coords[1]);
  const box: LightPath["box"] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < coords.length; i += 2) {
    box[0] = Math.min(box[0], coords[i]);
    box[1] = Math.min(box[1], coords[i + 1]);
    box[2] = Math.max(box[2], coords[i]);
    box[3] = Math.max(box[3], coords[i + 1]);
    if (i === 0) continue;
    const step = Math.hypot((coords[i] - coords[i - 2]) * perLon, (coords[i + 1] - coords[i - 1]) * LAT_M);
    cum.push(cum[cum.length - 1] + step);
  }
  return { id, flow, oneway, coords, cum, heights, sections, box };
}

/** The streets' paths: farLightsData.ts's roads, on the ground (a bridge by its OSM layer over it). */
export function streetPaths(roads: FarRoad[]): LightPath[] {
  return roads.map((r, i) =>
    pathOf(
      i,
      FLOW.street,
      r.oneway,
      r.coords,
      null,
      r.sections.map((s) => ({
        at: s.at,
        forward: s.forward,
        backward: s.backward,
        lift: s.layer * LAYER_HEIGHT.value,
      })),
    ),
  );
}

/** A chunk lights are drawn on: a 本線 or a structure's street, in the open. */
const isLitChunk = (c: XwChunk): boolean => {
  const isMain = c.cls !== "ramp";
  const isOpen = c.structure !== "tunnel" && c.structure !== "cut";
  return isMain && isOpen;
};

/**
 * The decks' paths, numbered from `firstId`: each run's chunks in order, cut where it goes
 * underground. Runs are one-way, along their stations. Ramps are left out: one lane of few cars, and
 * the traffic's data has no share for them.
 */
export function deckPaths(tiles: XwTile[], firstId: number): LightPath[] {
  const runs = new Map<string, XwChunk[]>();
  for (const tile of tiles)
    for (const c of tile.chunks) if (isLitChunk(c)) runs.set(c.run, [...(runs.get(c.run) ?? []), c]);
  const out: LightPath[] = [];
  // By name, so a path keeps its number whatever order the tiles came in.
  for (const run of [...runs.keys()].toSorted()) {
    const chunks = (runs.get(run) ?? []).toSorted((a, b) => a.k - b.k);
    let stretch: XwChunk[] = [];
    const flush = () => {
      if (stretch.length > 0) out.push(deckPath(firstId + out.length, stretch));
      stretch = [];
    };
    for (const c of chunks) {
      const isNext = stretch.length === 0 || stretch[stretch.length - 1].k + 1 === c.k;
      if (!isNext) flush();
      stretch.push(c);
    }
    flush();
  }
  return out;
}

function deckPath(id: number, chunks: XwChunk[]): LightPath {
  const coords: number[] = [];
  const heights: number[] = [];
  const sections: PathSection[] = [];
  for (const c of chunks) {
    // A chunk starts on the station the one before it ends on.
    const first = coords.length === 0 ? 0 : 1;
    sections.push({ at: Math.max(0, heights.length - 1), forward: c.lanes, backward: 0, lift: 0 });
    for (let i = first * STATION_STRIDE; i < c.st.length; i += STATION_STRIDE) {
      coords.push(c.st[i + ST.lon], c.st[i + ST.lat]);
      heights.push(c.st[i + ST.z]);
    }
  }
  const flow = chunks[0].cls === "street" ? FLOW.street : FLOW.expressway;
  return pathOf(id, flow, true, coords, heights, sections);
}

// ---------- the hour ----------

/** Mean speed (km/h) and cars per kilometre of lane at a share (0–1) of the busiest hour's traffic. */
export function flowAt(kind: FlowKind, share: number): { kmh: number; perKm: number } {
  const f = FLOWS[kind];
  const held = Math.min(1, Math.max(0, share));
  const kmh = f.freeKmh - (f.freeKmh - f.peakKmh) * held ** SLOWING_POWER.value;
  return { kmh, perKm: (f.peakPerHour * held) / kmh };
}

/** Share of a lane's slots that hold a car at a clock hour (JST, 0–24), and the speed (m/s). */
export function streamAt(kind: FlowKind, hour: number): { fill: number; mps: number } {
  const { kmh, perKm } = flowAt(kind, volumeAtHour(hour));
  return { fill: Math.min(1, (perKm * SLOT_M.value) / 1000), mps: kmh / 3.6 };
}

// ---------- the slots ----------

/** Floats per slot: p0, p1, p2 (the lane at its start, one and two slots on), then SLOT_INFO. */
export const SLOT_FLOATS = 13;
/** Offsets in a slot's last four floats. */
export const SLOT_INFO = { seed: 9, slot: 10, ends: 11, kind: 12 } as const;
/** `ends`: the lane starts at this slot, ends at it (bits). */
export const ENDS = { first: 1, last: 2 } as const;
/**
 * `kind`: EXPRESSWAY_KIND for the 都市高速's pace (0: a street's), and added to it how far the slot goes
 * up with the far ground (m, 0 … CARPET), which that ground's shader raises over the low city.
 */
export const EXPRESSWAY_KIND = 64;
/** Lane numbers kept apart per path: up to 8 each way. */
const LANES_PER_WAY = 8;

/** Where the ground is drawn (Terrain.shownGround), WGS84 height. */
export type GroundAt = (lat: number, lon: number) => { height: number; isFar: boolean } | null;

export type SlotInput = {
  paths: LightPath[];
  frame: LocalFrame;
  centre: { lat: number; lon: number };
  /** Metres from `centre` the lanes are laid out to. */
  reach: number;
  ground: GroundAt;
  /** T.P. → WGS84 height (the decks' own heights). */
  ellipsoidal: (lat: number, lon: number, orthometric: number) => number;
  out: Float32Array;
};

export type SlotCount = {
  slots: number;
  /** Slots that did not fit `out`. */
  dropped: number;
  /** Places within reach whose ground is not loaded yet. */
  unplaced: number;
};

/** `raise`: how far it goes up where the far ground under it is raised in full (m). */
type Place = { pos: Vector3; left: Vector3; section: PathSection; raise: number };

/**
 * The lanes' slots within reach, written into `out` in the frame's local coordinates. Positions are
 * counted from each road's own start, so laying them out again from another centre puts the same cars
 * in the same places. Yields now and then (FrameWork).
 */
export function* slotSteps(input: SlotInput): Generator<void, SlotCount> {
  const { paths, centre, reach, out } = input;
  const total: SlotCount = { slots: 0, dropped: 0, unplaced: 0 };
  const perLon = lonMetres(centre.lat);
  const reachLon = reach / perLon;
  const reachLat = reach / LAT_M;
  for (const path of paths) {
    const [west, south, east, north] = path.box;
    const isOutside =
      west > centre.lon + reachLon ||
      east < centre.lon - reachLon ||
      south > centre.lat + reachLat ||
      north < centre.lat - reachLat;
    if (isOutside) continue;
    const places = placesOf(path, input, perLon, total);
    yield;
    layLanes(path, places, out, total);
    yield;
  }
  return total;
}

/** The path's points SLOT_M apart, null where out of reach or not on loaded ground. */
function placesOf(path: LightPath, input: SlotInput, perLon: number, total: SlotCount): Array<Place | null> {
  const { coords, cum, heights, sections } = path;
  const { frame, centre, reach } = input;
  const count = Math.floor(cum[cum.length - 1] / SLOT_M.value) + 1;
  const places: Array<Place | null> = [];
  let v = 0;
  let sectionIndex = 0;
  for (let k = 0; k < count; k++) {
    const s = k * SLOT_M.value;
    while (v < cum.length - 2 && cum[v + 1] < s) v++;
    while (sectionIndex < sections.length - 1 && sections[sectionIndex + 1].at <= v) sectionIndex++;
    const t = Math.min(1, (s - cum[v]) / Math.max(1e-6, cum[v + 1] - cum[v]));
    const lon = coords[v * 2] + (coords[v * 2 + 2] - coords[v * 2]) * t;
    const lat = coords[v * 2 + 1] + (coords[v * 2 + 3] - coords[v * 2 + 1]) * t;
    const isInReach = Math.hypot((lon - centre.lon) * perLon, (lat - centre.lat) * LAT_M) <= reach;
    if (!isInReach) {
      places.push(null);
      continue;
    }
    const section = sections[sectionIndex];
    const ground = input.ground(lat, lon);
    const deck = heights ? input.ellipsoidal(lat, lon, heights[v] + (heights[v + 1] - heights[v]) * t) : null;
    const height = deck ?? ground?.height ?? null;
    if (height === null) {
      total.unplaced++;
      places.push(null);
      continue;
    }
    const pos = frame.toLocal(lat, lon, height + section.lift + LAMP_HEIGHT.value);
    // The left of the way the line runs: x is east and −z north (frame.ts).
    const dx = (coords[v * 2 + 2] - coords[v * 2]) * perLon;
    const dz = -(coords[v * 2 + 3] - coords[v * 2 + 1]) * LAT_M;
    const len = Math.max(1e-6, Math.hypot(dx, dz));
    // A street goes up with the far ground; a deck only by what the raised ground would stand over it
    // (6 in 10 of the decks' stations are under CARPET above their ground: the lights went under it).
    const above = deck !== null && ground ? deck - ground.height : 0;
    const raise = ground?.isFar ? Math.min(CARPET, Math.max(0, CARPET - above)) : 0;
    places.push({ pos, left: new Vector3(dz / len, 0, -dx / len), section, raise });
  }
  return places;
}

/**
 * How far left of the line lane `i` runs (m, from the left edge inwards on a one-way road). Keeping
 * left (道路交通法 第17条): on a two-way road each way's lanes lie left of the centre line.
 */
export function laneLeft(oneway: boolean, lanes: number, i: number): number {
  if (oneway) return ((lanes - 1) / 2 - i) * LANE_M.value;
  return (lanes - i - 0.5) * LANE_M.value;
}

function layLanes(path: LightPath, places: Array<Place | null>, out: Float32Array, total: SlotCount): void {
  const kind = path.flow === FLOW.expressway ? EXPRESSWAY_KIND : 0;
  for (const way of [1, -1] as const) {
    const lanesAt = (k: number): number => {
      const section = places[k]?.section;
      if (!section) return 0;
      return Math.min(LANES_PER_WAY, way === 1 ? section.forward : section.backward);
    };
    // The places in the order they are driven.
    const last = places.length - 1;
    const index = (n: number) => (way === 1 ? n : last - n);
    let most = 0;
    for (let k = 0; k < places.length; k++) most = Math.max(most, lanesAt(k));
    for (let lane = 0; lane < most; lane++) {
      const isOpen = (n: number) =>
        n >= 0 &&
        n + 2 <= last &&
        lanesAt(index(n)) > lane &&
        lanesAt(index(n + 1)) > lane &&
        lanesAt(index(n + 2)) > lane;
      for (let n = 0; n + 2 <= last; n++) {
        if (!isOpen(n)) continue;
        const isFull = (total.slots + 1) * SLOT_FLOATS > out.length;
        if (isFull) {
          total.dropped++;
          continue;
        }
        const at = total.slots * SLOT_FLOATS;
        for (let j = 0; j < 3; j++) {
          const place = places[index(n + j)] as Place;
          const off = laneLeft(path.oneway, lanesAt(index(n + j)), lane) * way;
          out[at + j * 3] = place.pos.x + place.left.x * off;
          out[at + j * 3 + 1] = place.pos.y;
          out[at + j * 3 + 2] = place.pos.z + place.left.z * off;
        }
        out[at + SLOT_INFO.seed] = path.id * LANES_PER_WAY * 2 + lane + (way === 1 ? 0 : LANES_PER_WAY);
        out[at + SLOT_INFO.slot] = n;
        out[at + SLOT_INFO.ends] = (isOpen(n - 1) ? 0 : ENDS.first) + (isOpen(n + 1) ? 0 : ENDS.last);
        out[at + SLOT_INFO.kind] = kind + (places[index(n)]?.raise ?? 0);
        total.slots++;
      }
    }
  }
}

// ---------- the shader's arithmetic ----------

/** The number a slot's car has on its lane, 0 … CAR_CYCLE − 1. */
export const carNumber = (slot: number, wraps: number): number =>
  (((slot - wraps) % CAR_CYCLE) + CAR_CYCLE) % CAR_CYCLE;

/** three's TSL hash() (PCG) of a whole number, 0 ≤ h < 1. */
export function hash01(seed: number): number {
  const state = (Math.imul(seed >>> 0, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return (((word >>> 22) ^ word) >>> 0) / 2 ** 32;
}

/** The car's hashes: `pick` 0 its jitter, 1 whether it is on the road at this hour, 2 its look. */
export const carHash = (seed: number, car: number, pick: 0 | 1 | 2): number =>
  hash01((seed * CAR_CYCLE + car) * 3 + pick);

/** How much of a car (0–1) is there when `fill` of the slots are to hold one. */
export const onRoad = (fill: number, h: number): number => Math.min(1, Math.max(0, (fill - h) / FILL_BAND));
export const FILL_STEEPNESS = 1 / FILL_BAND;

/** What a car shows to an eye, from the cosine between its way and the way to the eye (0–1 each). */
export function facing(cos: number): { head: number; tail: number } {
  const ease = (x: number) => {
    const t = Math.min(1, Math.max(0, x / FACING_EDGE));
    return t * t * (3 - 2 * t);
  };
  return { head: ease(cos), tail: ease(-cos) };
}
/** The cosine from which the lamps are seen in full: broadside (0) neither end is. */
export const FACING_EDGE = 0.35;

/** Radius drawn (px) and the share of the radiance kept, for a glare disc `px` pixels in radius. */
export function pointSize(px: number): { px: number; dim: number } {
  const drawn = Math.max(px, POINT.value.minPx);
  return { px: drawn, dim: Math.max(px / drawn, POINT.value.leastDim) };
}
