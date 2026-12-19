import type { VectorTile } from "@mapbox/vector-tile";
import { tileXToLon, tileYToLat } from "../geo/tiles";
import { CLEARANCE_HEIGHT } from "../law/roadStandards";
import {
  CATENARY_POLE,
  COLUMN_SPACING,
  DECK_DEPTH,
  DECK_SHOULDER,
  LEVEL_STEP,
  OPEN_UNDER,
  RAIL_GRADE,
  RAIL_GROUND_SMOOTH,
  RAIL_LEVEL,
  SHARED_DECK_REACH,
  THIN_DECK_DEPTH,
  TRACK_HALF,
} from "./railViaductAssumptions";

/**
 * The railway viaducts' plan: where each track on a 橋・高架 runs, how high its deck is, how wide, where
 * its columns stand, and the rules it keeps (RAIL_RULES). Pure: numbers in, numbers out, no GPU and no
 * physics; railViaducts.ts draws it.
 *
 * Data: GSI's optimised vector tiles (experimental_bvmap, layer `railway`), the same z16 tiles the
 * streets come from. At 1:2,500 (orgGILvl 2500) every track is its own 鉄道中心線 with ftCode 2801
 * 通常部, 2802 その他, 2803 橋・高架 and 2804 トンネル; a line is cut where its state changes, so a viaduct's
 * end shares its end point with the ground or tunnel line it goes on as. The 1:25,000 lines (ftCode
 * 8201) bundle a route's tracks into one line with a 階層 (lvOrder); they are read only to tell which
 * of two crossing tracks goes over (resolveCrossings). Why not use lvOrder as the height: it is the
 * drawing order against the roads, not a level (the 有楽町・新橋・東京 station stretches are lvOrder 2
 * with no track under them, 2026-12-19).
 *
 * GSI gives no height, so the heights are a rule over the ground (assumptions in
 * railViaductAssumptions.ts): a deck wants to be RAIL_LEVEL over the smoothed ground, never dips
 * faster than RAIL_GRADE (so it bridges hollows), and comes down to the ground at a viaduct end that
 * goes on as a ground or tunnel line, at no more than RAIL_GRADE (the ground there is the DEM's, so an
 * embankment's top counts as ground and a short bridge between embankments stays level on them).
 */

/**
 * ground 通常部 (2801), viaduct 橋・高架 (2803), tunnel トンネル (2804), other その他 (2802: what it is
 * is not documented; it runs beside the 東京〜新橋 viaduct and past 浜松町, so it is not taken as
 * ground: a viaduct end at one is left open).
 */
export type RailState = "ground" | "viaduct" | "tunnel" | "other";

/** A track of the 1:2,500 鉄道中心線: [lon0, lat0, lon1, lat1, …]. */
export type RailLine = { coords: number[]; state: RailState };

/** A 1:25,000 railway line on a 橋・高架 (ftCode 8201, railState 1) and its 階層. */
export type LevelLine = { coords: number[]; level: number };

export type RailTile = { lines: RailLine[]; levels: LevelLine[] };

const STATE_BY_CODE: Readonly<Record<number, RailState>> = {
  2801: "ground",
  2802: "other",
  2803: "viaduct",
  2804: "tunnel",
};
const LEVEL_CODE = 8201;
const LEVEL_VIADUCT_STATE = 1;

/**
 * The railway lines of one decoded tile (x, y at `zoom`), clipped to the tile. Why clip: GSI's tiles
 * carry a buffer round the tile (778 of 4,469 railway points of the 銀座〜丸の内 tiles lie outside it),
 * so the same track came twice from two neighbouring tiles.
 */
export function railTileOf(tile: VectorTile, x: number, y: number, zoom: number): RailTile {
  const layer = tile.layers.railway;
  const out: RailTile = { lines: [], levels: [] };
  if (!layer) return out;
  const ext = layer.extent;
  const toCoords = (piece: Array<[number, number]>) =>
    piece.flatMap(([px, py]) => [tileXToLon(x + px / ext, zoom), tileYToLat(y + py / ext, zoom)]);
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 2) continue;
    const p = f.properties as Record<string, number | string>;
    const code = Number(p.ftCode);
    const state = STATE_BY_CODE[code];
    const isLevel = code === LEVEL_CODE && Number(p.railState) === LEVEL_VIADUCT_STATE;
    if (!state && !isLevel) continue;
    for (const ring of f.loadGeometry()) {
      const points = ring.map((pt) => [pt.x, pt.y] as [number, number]);
      for (const piece of clipPolyline(points, 0, ext)) {
        const coords = toCoords(piece);
        if (state) out.lines.push({ coords, state });
        else out.levels.push({ coords, level: Number(p.lvOrder ?? 1) });
      }
    }
  }
  return out;
}

/** The parts of a polyline inside the square [lo, hi]² (Liang–Barsky on each piece). */
export function clipPolyline(
  points: ReadonlyArray<[number, number]>,
  lo: number,
  hi: number,
): Array<Array<[number, number]>> {
  const out: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  const flush = () => {
    if (current.length >= 2) out.push(current);
    current = [];
  };
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const dx = bx - ax;
    const dy = by - ay;
    let t0 = 0;
    let t1 = 1;
    let isOut = false;
    for (const [p, q] of [
      [-dx, ax - lo],
      [dx, hi - ax],
      [-dy, ay - lo],
      [dy, hi - ay],
    ]) {
      if (p === 0) {
        if (q < 0) isOut = true;
        continue;
      }
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
    }
    if (isOut || t0 > t1) {
      flush();
      continue;
    }
    const start: [number, number] = [ax + dx * t0, ay + dy * t0];
    const end: [number, number] = [ax + dx * t1, ay + dy * t1];
    const last = current[current.length - 1];
    const isJoined = last !== undefined && t0 === 0 && last[0] === start[0] && last[1] === start[1];
    if (!isJoined) {
      flush();
      current.push(start);
    }
    current.push(end);
    if (t1 < 1) flush();
  }
  flush();
  return out;
}

/** A line in the local frame: [x0, z0, x1, z1, …] (m). */
export type LocalLine = { xz: number[]; state: RailState };
export type LocalLevel = { xz: number[]; level: number };

export type PlanDeps = {
  /** The drawn ground's height (local y), or null where it is not loaded. */
  groundAt: (x: number, z: number) => number | null;
  /** Open water (no bridge deck): no column stands in it. */
  isWater: (x: number, z: number) => boolean;
  /** A street (its 幅員 and a column's side) is there: no column stands on it (RAIL_RULES V1). */
  streetAt: (x: number, z: number) => boolean;
};

/** One track on a viaduct, sampled every ~SAMPLE_STEP m. Left is the side of (−uz, ux). */
export type TrackPlan = {
  n: number;
  x: Float64Array;
  z: Float64Array;
  /** Unit direction along the track. */
  ux: Float64Array;
  uz: Float64Array;
  ground: Float64Array;
  /** Rail level (the deck's top). */
  top: Float64Array;
  /** The deck's underside; under the ground where `solid`. */
  soffit: Float64Array;
  left: Float64Array;
  right: Float64Array;
  /** 1 where that side is the viaduct's outer edge (girder face, 高欄); 0 where it shares a deck. */
  outerL: Uint8Array;
  outerR: Uint8Array;
  /** 1 where the deck is too low to pass under (OPEN_UNDER): drawn solid to the ground. */
  solid: Uint8Array;
  /** The track ends there without going on as another viaduct track: the end is closed. */
  capStart: boolean;
  capEnd: boolean;
  /**
   * The end goes on as a ground or tunnel line: its cap reaches down into the ground (an abutment),
   * where V2 holds the deck up over a street near the end and it cannot come down to the ground.
   */
  abutStart: boolean;
  abutEnd: boolean;
};

/** A column or a 電化柱: a square post from `bottom` to `top`, turned along (ux, uz). */
export type Post = {
  x: number;
  z: number;
  bottom: number;
  top: number;
  ux: number;
  uz: number;
  side: number;
};

/** What the rules found (RAIL_RULES), logged with each build and checked by the tests. */
export type RailRuleCounts = {
  /** V1: columns left out because a street is there. */
  columnsOffStreets: number;
  /** V2: deck samples over a street with less than CLEARANCE_HEIGHT under them (open but low). */
  lowOverStreet: number;
  /** V2: deck samples over a street drawn solid (the street is blocked there). */
  blockedStreet: number;
  /** V3: sample steps steeper than RAIL_GRADE. */
  steep: number;
  /** V4: places where two tracks cross. */
  crossings: number;
  /** V4: of those, raised so the upper track passes LEVEL_STEP over the lower. */
  crossingsRaised: number;
  /** V4: of those, still less than LEVEL_STEP apart (no 1:25,000 level tells which goes over). */
  crossingsClash: number;
};

/**
 * The rules the plan keeps, in order (AGENTS.md: a rule system before ad-hoc fixes). Each is either
 * enforced by the plan or counted in RailRuleCounts when it cannot be.
 */
export const RAIL_RULES = [
  { id: "V1", rule: "柱は街路（幅員）と水面に立てない。柱を抜いた所は桁が長く渡る" },
  {
    id: "V2",
    rule: "街路の上の桁下は建築限界（構造令 第12条 4.5 m）を空ける。足りない所は桁を薄くし、それでも低い所は数える",
  },
  { id: "V3", rule: "線路の勾配は RAIL_GRADE を超えない（高架の端は地表へ、窪地は渡る）" },
  { id: "V4", rule: "交差する線路は LEVEL_STEP 以上離す。上を通る線は 1/25,000 の階層の高い方" },
] as const;

export type ViaductPlan = { tracks: TrackPlan[]; columns: Post[]; poles: Post[]; rules: RailRuleCounts };

/** Spacing of the samples along a track (m). */
export const SAMPLE_STEP = 5;
/** End points this close are the same point (tile seams, a line's state change). */
const JOIN = 1.5;
/**
 * A ground or tunnel line shorter than this does not bring a viaduct down: the clipping at tile edges
 * leaves 0–1 m pieces of them at the ends of viaduct tracks (東京駅 north, 2026-12-19).
 */
const MIN_GROUND_LINE = 5;
/** A その他 piece at most this long with viaduct tracks at both ends is viaduct too (bridgedStates). */
const OTHER_BRIDGE = 40;
/** Neighbouring tracks whose decks differ more than this in height do not share a deck. */
const SHARED_HEIGHT = 1;
/** What a shared deck's half reaches past the middle between the tracks, so the two meet. */
const SHARED_OVERLAP = 0.2;
/** A crossing this close to a track's end is a switch, not a crossing. */
const CROSSING_END_GAP = 3;
/** Reach of the 1:25,000 line read for a track's level at a crossing. */
const LEVEL_REACH = 30;
/**
 * Columns of neighbouring tracks closer than this: only the first stands. About every other track of a
 * bundle carries columns (tracks are ~4 m apart), as a double-track rigid-frame viaduct has two columns
 * across; at 2.5 m the 有楽町 viaduct stood on a column under every track every 10 m (Mac, 2026-12-19).
 */
const COLUMN_GAP = 5.5;
const YIELD_EVERY = 400;

type EndKind = "ground" | "link" | "open";

/** The plan for the lines (local frame). A generator: it yields between pieces of work. */
export function* planSteps(
  lines: readonly LocalLine[],
  levels: readonly LocalLevel[],
  deps: PlanDeps,
): Generator<void, ViaductPlan> {
  const rules: RailRuleCounts = {
    columnsOffStreets: 0,
    lowOverStreet: 0,
    blockedStreet: 0,
    steep: 0,
    crossings: 0,
    crossingsRaised: 0,
    crossingsClash: 0,
  };
  const empty: ViaductPlan = { tracks: [], columns: [], poles: [], rules };
  const ends = endClusters(lines);
  const lengths = lines.map((line) => lineLength(line.xz));
  const states = bridgedStates(lines, lengths, ends);
  const viaducts = lines.flatMap((line, id) => (states[id] === "viaduct" && line.xz.length >= 4 ? [id] : []));
  if (viaducts.length === 0) return empty;

  // --- Ends: which viaduct ends go on as ground/tunnel, which as another viaduct track.
  const endKind = (id: number, atStart: boolean): { kind: EndKind; links: EndRef[]; grounds: EndRef[] } => {
    const cluster = ends.clusterOf(id, atStart);
    const links: EndRef[] = [];
    const grounds: EndRef[] = [];
    for (const e of cluster) {
      if (e.id === id && e.atStart === atStart) continue;
      const state = states[e.id];
      if (state === "viaduct") links.push(e);
      else if ((state === "ground" || state === "tunnel") && lengths[e.id] >= MIN_GROUND_LINE)
        grounds.push(e);
    }
    return { kind: grounds.length > 0 ? "ground" : links.length > 0 ? "link" : "open", links, grounds };
  };
  yield;

  // --- Samples along each viaduct track.
  type Raw = { line: number; x: number[]; z: number[]; s: number[]; ground: number[] };
  const raws: Raw[] = [];
  for (const id of viaducts) {
    const raw = resample(lines[id].xz);
    if (!raw) continue;
    const ground = raw.x.map((x, i) => deps.groundAt(x, raw.z[i]));
    const filled = fillUnknown(ground);
    if (!filled) continue;
    raws.push({ line: id, ...raw, ground: filled });
    if (raws.length % 16 === 0) yield;
  }
  if (raws.length === 0) return empty;
  const offsets: number[] = [];
  let total = 0;
  for (const r of raws) {
    offsets.push(total);
    total += r.x.length;
  }
  const trackOf = new Int32Array(total);
  raws.forEach((r, t) => trackOf.fill(t, offsets[t], offsets[t] + r.x.length));
  const X = new Float64Array(total);
  const Z = new Float64Array(total);
  const G = new Float64Array(total);
  const smooth = new Float64Array(total);
  raws.forEach((r, t) => {
    const o = offsets[t];
    r.x.forEach((x, i) => {
      X[o + i] = x;
      Z[o + i] = r.z[i];
      G[o + i] = r.ground[i];
    });
    smoothAlong(r.ground, r.s, RAIL_GROUND_SMOOTH.value).forEach((g, i) => (smooth[o + i] = g));
  });

  // --- The graph of samples: along each track, and across the ends that go on as another track.
  const nb: number[][] = Array.from({ length: total }, () => []);
  const nd: number[][] = Array.from({ length: total }, () => []);
  const link = (a: number, b: number, d: number) => {
    nb[a].push(b);
    nd[a].push(d);
    nb[b].push(a);
    nd[b].push(d);
  };
  const tByLine = new Map(raws.map((r, t) => [r.line, t]));
  const endSample = (t: number, atStart: boolean) => offsets[t] + (atStart ? 0 : raws[t].x.length - 1);
  const groundEnds: Array<{ at: number; height: number }> = [];
  const caps: Array<{ start: boolean; end: boolean; abutStart: boolean; abutEnd: boolean }> = [];
  raws.forEach((r, t) => {
    for (let i = 1; i < r.x.length; i++) link(offsets[t] + i - 1, offsets[t] + i, r.s[i] - r.s[i - 1]);
    const cap = { start: true, end: true, abutStart: false, abutEnd: false };
    for (const atStart of [true, false]) {
      const { kind, links, grounds } = endKind(r.line, atStart);
      const a = endSample(t, atStart);
      if (kind === "ground") {
        groundEnds.push({ at: a, height: groundEndHeight(G[a], grounds, lines, deps) });
        if (atStart) cap.abutStart = true;
        else cap.abutEnd = true;
      }
      if (links.length > 0) {
        if (atStart) cap.start = false;
        else cap.end = false;
      }
      for (const other of links) {
        const u = tByLine.get(other.id);
        if (u === undefined || u < t) continue;
        const b = endSample(u, other.atStart);
        if (u === t && b === a) continue;
        link(a, b, Math.hypot(X[a] - X[b], Z[a] - Z[b]));
      }
    }
    caps.push(cap);
  });
  yield;

  // --- Directions along the tracks.
  const ux = new Float64Array(total);
  const uz = new Float64Array(total);
  for (let t = 0; t < raws.length; t++) {
    const o = offsets[t];
    const n = raws[t].x.length;
    for (let i = 0; i < n; i++) {
      const a = o + Math.max(0, i - 1);
      const b = o + Math.min(n - 1, i + 1);
      const len = Math.hypot(X[b] - X[a], Z[b] - Z[a]) || 1;
      ux[o + i] = (X[b] - X[a]) / len;
      uz[o + i] = (Z[b] - Z[a]) / len;
    }
  }
  const outer = TRACK_HALF.value + DECK_SHOULDER.value;
  /** A street under the deck at sample i: at the track or under either outer edge. */
  const isStreetUnder = (i: number) =>
    deps.streetAt(X[i], Z[i]) ||
    deps.streetAt(X[i] - uz[i] * outer, Z[i] + ux[i] * outer) ||
    deps.streetAt(X[i] + uz[i] * outer, Z[i] - ux[i] * outer);
  const overStreet = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    overStreet[i] = isStreetUnder(i) ? 1 : 0;
    if (i % YIELD_EVERY === 0) yield;
  }

  // --- Heights (V3): the target over the smoothed ground, bridged over hollows, brought down at ends,
  // and (V2) never so low over a street that it closes it: a street wins over a ground end.
  const clearance = CLEARANCE_HEIGHT.value;
  const target = new Float64Array(total);
  for (let i = 0; i < total; i++) target[i] = smooth[i] + RAIL_LEVEL.value;
  const floor = new Float64Array(total).fill(-Infinity);
  for (let i = 0; i < total; i++) if (overStreet[i]) floor[i] = G[i] + clearance + THIN_DECK_DEPTH.value;
  const grade = RAIL_GRADE.value;
  const lifted = envelope(floor, nb, nd, grade, "upper");
  const heights = (): Float64Array => {
    const high = envelope(target, nb, nd, grade, "upper");
    const seed = new Float64Array(total).fill(Infinity);
    for (const { at, height } of groundEnds) seed[at] = Math.min(seed[at], height);
    const low = envelope(seed, nb, nd, grade, "lower");
    const top = new Float64Array(total);
    for (let i = 0; i < total; i++) top[i] = Math.max(Math.min(high[i], low[i]), lifted[i]);
    return top;
  };
  let top = heights();
  yield;

  // --- Crossings (V4): the upper track by the 1:25,000 階層 goes LEVEL_STEP over the lower.
  const segs = segmentIndex(
    X,
    Z,
    raws.map((r) => r.x.length),
    offsets,
  );
  const crossings = findCrossings(X, Z, trackOf, raws, offsets, segs);
  rules.crossings = crossings.length;
  let isRaised = false;
  for (const c of crossings) {
    const la = levelAt(levels, c.px, c.pz, c.a, X, Z);
    const lb = levelAt(levels, c.px, c.pz, c.b, X, Z);
    if (la === lb) continue;
    const [upper, lower] = la > lb ? [c.a, c.b] : [c.b, c.a];
    const want = lerpAt(top, lower) + LEVEL_STEP.value;
    for (const i of [upper.i, upper.i + 1]) target[i] = Math.max(target[i], want);
    isRaised = true;
  }
  if (isRaised) top = heights();
  for (const c of crossings) {
    const gap = Math.abs(lerpAt(top, c.a) - lerpAt(top, c.b));
    if (gap >= LEVEL_STEP.value - 0.01) rules.crossingsRaised++;
    else rules.crossingsClash++;
  }
  yield;

  // --- Deck depth, open or solid (V2).
  const soffit = new Float64Array(total);
  const solid = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const room = top[i] - G[i];
    let depth = DECK_DEPTH.value;
    if (room - depth < clearance) depth = Math.max(THIN_DECK_DEPTH.value, room - clearance);
    const isSolid = room - depth < OPEN_UNDER.value;
    solid[i] = isSolid ? 1 : 0;
    soffit[i] = isSolid ? G[i] - 0.5 : top[i] - depth;
  }

  // --- Widths: tracks closer than SHARED_DECK_REACH at about the same height share one deck.
  const left = new Float64Array(total);
  const right = new Float64Array(total);
  const outerL = new Uint8Array(total);
  const outerR = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    for (const side of [1, -1]) {
      const nx = -uz[i] * side;
      const nz = ux[i] * side;
      const hit = rayToTrack(X[i], Z[i], nx, nz, SHARED_DECK_REACH.value, trackOf[i], X, Z, trackOf, segs);
      const isShared = hit !== null && Math.abs(lerpAt(top, hit) - top[i]) <= SHARED_HEIGHT;
      const half = isShared ? Math.max(0.5, hit.d / 2 + SHARED_OVERLAP) : outer;
      if (side === 1) {
        left[i] = half;
        outerL[i] = isShared ? 0 : 1;
      } else {
        right[i] = half;
        outerR[i] = isShared ? 0 : 1;
      }
    }
    if (i % YIELD_EVERY === 0) yield;
  }

  // --- Rules V2/V3 counted on the samples.
  for (let i = 0; i < total; i++) {
    const isStreet = overStreet[i] === 1;
    if (isStreet && solid[i]) rules.blockedStreet++;
    else if (isStreet && soffit[i] - G[i] < clearance - 0.01) rules.lowOverStreet++;
    const isNext = i + 1 < total && trackOf[i + 1] === trackOf[i];
    if (!isNext) continue;
    const d = Math.hypot(X[i + 1] - X[i], Z[i + 1] - Z[i]) || 1;
    // The chord between samples is a little shorter than the line along a curve: 2 % slack.
    if (Math.abs(top[i + 1] - top[i]) / d > grade * 1.02) rules.steep++;
  }
  yield;

  // --- Columns (V1) and 電化柱.
  const columns: Post[] = [];
  const poles: Post[] = [];
  const placed = new Map<string, Array<[number, number]>>();
  const cell = (x: number, z: number) => `${Math.floor(x / COLUMN_GAP)},${Math.floor(z / COLUMN_GAP)}`;
  const isCrowded = (x: number, z: number) => {
    const cx = Math.floor(x / COLUMN_GAP);
    const cz = Math.floor(z / COLUMN_GAP);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const [px, pz] of placed.get(`${cx + dx},${cz + dz}`) ?? [])
          if (Math.hypot(px - x, pz - z) < COLUMN_GAP) return true;
    return false;
  };
  const spacing = COLUMN_SPACING.value;
  const poleSpacing = CATENARY_POLE.value.spacing;
  for (let t = 0; t < raws.length; t++) {
    const o = offsets[t];
    const s = raws[t].s;
    let nextColumn = spacing / 2;
    let nextPole = poleSpacing / 2;
    for (let k = 0; k < s.length; k++) {
      const i = o + k;
      if (s[k] >= nextPole) {
        nextPole += poleSpacing;
        for (const side of [1, -1]) {
          const isOuter = side === 1 ? outerL[i] : outerR[i];
          if (!isOuter) continue;
          const half = (side === 1 ? left[i] : right[i]) - 0.3;
          poles.push({
            x: X[i] - uz[i] * side * half,
            z: Z[i] + ux[i] * side * half,
            bottom: top[i],
            top: top[i] + CATENARY_POLE.value.height,
            ux: ux[i],
            uz: uz[i],
            side,
          });
        }
      }
      if (s[k] < nextColumn) continue;
      nextColumn += spacing;
      const isOpen = !solid[i] && soffit[i] - G[i] >= OPEN_UNDER.value;
      if (!isOpen || deps.isWater(X[i], Z[i])) continue;
      if (deps.streetAt(X[i], Z[i])) {
        rules.columnsOffStreets++;
        continue;
      }
      if (isCrowded(X[i], Z[i])) continue;
      const key = cell(X[i], Z[i]);
      placed.set(key, [...(placed.get(key) ?? []), [X[i], Z[i]]]);
      columns.push({
        x: X[i],
        z: Z[i],
        bottom: G[i] - 0.3,
        top: soffit[i] + 0.05,
        ux: ux[i],
        uz: uz[i],
        side: 0,
      });
    }
    if (t % 16 === 0) yield;
  }

  const tracks: TrackPlan[] = raws.map((r, t) => {
    const o = offsets[t];
    const n = r.x.length;
    const cut = <T extends Float64Array | Uint8Array>(a: T): T => a.slice(o, o + n) as T;
    return {
      n,
      x: cut(X),
      z: cut(Z),
      ux: cut(ux),
      uz: cut(uz),
      ground: cut(G),
      top: cut(top),
      soffit: cut(soffit),
      left: cut(left),
      right: cut(right),
      outerL: cut(outerL),
      outerR: cut(outerR),
      solid: cut(solid),
      capStart: caps[t].start,
      capEnd: caps[t].end,
      abutStart: caps[t].abutStart,
      abutEnd: caps[t].abutEnd,
    };
  });
  return { tracks, columns, poles, rules };
}

/** Run planSteps to the end at once (tests, tools). */
export function planViaducts(
  lines: readonly LocalLine[],
  levels: readonly LocalLevel[],
  deps: PlanDeps,
): ViaductPlan {
  const steps = planSteps(lines, levels, deps);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

// ---------- pieces ----------

type EndRef = { id: number; atStart: boolean };

/** The end points of all lines, grouped where they are within JOIN of each other. */
function endClusters(lines: readonly LocalLine[]): { clusterOf: (id: number, atStart: boolean) => EndRef[] } {
  const refs: EndRef[] = [];
  const xs: number[] = [];
  const zs: number[] = [];
  lines.forEach((line, id) => {
    const n = line.xz.length;
    if (n < 4) return;
    refs.push({ id, atStart: true }, { id, atStart: false });
    xs.push(line.xz[0], line.xz[n - 2]);
    zs.push(line.xz[1], line.xz[n - 1]);
  });
  const parent = refs.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const grid = new Map<string, number[]>();
  const key = (cx: number, cz: number) => `${cx},${cz}`;
  refs.forEach((_, i) => {
    const cx = Math.floor(xs[i] / JOIN);
    const cz = Math.floor(zs[i] / JOIN);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const j of grid.get(key(cx + dx, cz + dz)) ?? [])
          if (Math.hypot(xs[i] - xs[j], zs[i] - zs[j]) <= JOIN) parent[find(i)] = find(j);
    const k = key(cx, cz);
    grid.set(k, [...(grid.get(k) ?? []), i]);
  });
  const members = new Map<number, EndRef[]>();
  refs.forEach((ref, i) => {
    const root = find(i);
    members.set(root, [...(members.get(root) ?? []), ref]);
  });
  const index = new Map<string, number>();
  refs.forEach((ref, i) => index.set(`${ref.id}/${ref.atStart ? 0 : 1}`, i));
  return {
    clusterOf: (id, atStart) => {
      const i = index.get(`${id}/${atStart ? 0 : 1}`);
      return i === undefined ? [] : (members.get(find(i)) ?? []);
    },
  };
}

/**
 * The lines' states, with a short その他 piece between two viaduct tracks taken as viaduct: north of
 * 東京駅 2–28 m その他 pieces cut every track of the viaduct, which left a gap across it (2026-12-19).
 */
function bridgedStates(
  lines: readonly LocalLine[],
  lengths: readonly number[],
  ends: { clusterOf: (id: number, atStart: boolean) => EndRef[] },
): RailState[] {
  const meetsViaduct = (id: number, atStart: boolean) =>
    ends.clusterOf(id, atStart).some((e) => e.id !== id && lines[e.id].state === "viaduct");
  return lines.map((line, id) => {
    const isBridge =
      line.state === "other" &&
      lengths[id] <= OTHER_BRIDGE &&
      meetsViaduct(id, true) &&
      meetsViaduct(id, false);
    return isBridge ? "viaduct" : line.state;
  });
}

/** How far along the ground line beyond a viaduct's end its embankment top is looked for. */
const EMBANKMENT_REACH = 15;

/**
 * The height a viaduct comes down to at a ground end: the highest ground at the end or along the
 * ground lines it goes on as, within EMBANKMENT_REACH. Why not the ground at the end point alone: a
 * short bridge's end often lies over the street's edge or the river bank below the embankment it
 * meets, and the deck then dipped to the street (跨道橋).
 */
function groundEndHeight(
  atEnd: number,
  grounds: readonly EndRef[],
  lines: readonly LocalLine[],
  deps: PlanDeps,
): number {
  let best = atEnd;
  for (const g of grounds) {
    const xz = lines[g.id].xz;
    const n = xz.length / 2;
    const order = g.atStart ? [...Array(n).keys()] : [...Array(n).keys()].reverse();
    let walked = 0;
    for (let k = 1; k < order.length && walked < EMBANKMENT_REACH; k++) {
      const [ax, az] = [xz[order[k - 1] * 2], xz[order[k - 1] * 2 + 1]];
      const [bx, bz] = [xz[order[k] * 2], xz[order[k] * 2 + 1]];
      const len = Math.hypot(bx - ax, bz - az);
      for (let d = 0; d <= len && walked + d <= EMBANKMENT_REACH; d += SAMPLE_STEP) {
        const u = len > 0 ? d / len : 0;
        const h = deps.groundAt(ax + (bx - ax) * u, az + (bz - az) * u);
        if (h !== null) best = Math.max(best, h);
      }
      walked += len;
    }
  }
  return best;
}

function lineLength(xz: readonly number[]): number {
  let length = 0;
  for (let k = 2; k < xz.length; k += 2) length += Math.hypot(xz[k] - xz[k - 2], xz[k + 1] - xz[k - 1]);
  return length;
}

/** Points every ~SAMPLE_STEP m along a line (its ends included), with the distance along it. */
export function resample(xz: readonly number[]): { x: number[]; z: number[]; s: number[] } | null {
  const cum = [0];
  for (let k = 2; k < xz.length; k += 2)
    cum.push(cum[cum.length - 1] + Math.hypot(xz[k] - xz[k - 2], xz[k + 1] - xz[k - 1]));
  const length = cum[cum.length - 1];
  if (length < 1) return null;
  const n = Math.max(1, Math.ceil(length / SAMPLE_STEP));
  const x: number[] = [];
  const z: number[] = [];
  const s: number[] = [];
  let seg = 1;
  for (let i = 0; i <= n; i++) {
    const at = (i / n) * length;
    while (seg < cum.length - 1 && cum[seg] < at) seg++;
    const span = cum[seg] - cum[seg - 1] || 1;
    const t = Math.min(1, Math.max(0, (at - cum[seg - 1]) / span));
    const k = (seg - 1) * 2;
    x.push(xz[k] + (xz[k + 2] - xz[k]) * t);
    z.push(xz[k + 1] + (xz[k + 3] - xz[k + 1]) * t);
    s.push(at);
  }
  return { x, z, s };
}

/** Unknown heights taken from the nearest known one along the line; null when none is known. */
export function fillUnknown(values: ReadonlyArray<number | null>): number[] | null {
  const known = values.flatMap((v, i) => (v === null ? [] : [i]));
  if (known.length === 0) return null;
  let k = 0;
  return values.map((v, i) => {
    if (v !== null) return v;
    while (k + 1 < known.length && Math.abs(known[k + 1] - i) <= Math.abs(known[k] - i)) k++;
    return values[known[k]] as number;
  });
}

/** The mean of the values within `reach` (m, each way) along the line. */
export function smoothAlong(values: readonly number[], s: readonly number[], reach: number): number[] {
  return values.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let j = i; j >= 0 && s[i] - s[j] <= reach; j--) {
      sum += values[j];
      count++;
    }
    for (let j = i + 1; j < values.length && s[j] - s[i] <= reach; j++) {
      sum += values[j];
      count++;
    }
    return sum / count;
  });
}

/**
 * The upper (or lower) envelope of `seed` with slopes of at most `grade` along the graph: for
 * "upper", the least function ≥ seed that falls no faster than grade (a deck spanning a hollow); for
 * "lower", the greatest ≤ seed that rises no faster (a deck coming down to its ground ends). Dijkstra
 * on the values.
 */
export function envelope(
  seed: Float64Array,
  nb: readonly number[][],
  nd: readonly number[][],
  grade: number,
  kind: "upper" | "lower",
): Float64Array {
  const sign = kind === "upper" ? -1 : 1;
  const value = Float64Array.from(seed);
  const heap = new MinHeap();
  for (let i = 0; i < value.length; i++) if (Number.isFinite(value[i])) heap.push(sign * value[i], i);
  const done = new Uint8Array(value.length);
  for (;;) {
    const top = heap.pop();
    if (!top) break;
    const i = top.item;
    if (done[i]) continue;
    done[i] = 1;
    for (let k = 0; k < nb[i].length; k++) {
      const j = nb[i][k];
      const candidate = value[i] + sign * grade * nd[i][k];
      const isBetter = kind === "upper" ? candidate > value[j] : candidate < value[j];
      if (!isBetter) continue;
      value[j] = candidate;
      heap.push(sign * candidate, j);
    }
  }
  return value;
}

class MinHeap {
  private readonly keys: number[] = [];
  private readonly items: number[] = [];
  push(key: number, item: number): void {
    const k = this.keys;
    const it = this.items;
    k.push(key);
    it.push(item);
    let i = k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [it[p], it[i]] = [it[i], it[p]];
      i = p;
    }
  }
  pop(): { key: number; item: number } | null {
    const k = this.keys;
    const it = this.items;
    if (k.length === 0) return null;
    const out = { key: k[0], item: it[0] };
    const lastKey = k.pop()!;
    const lastItem = it.pop()!;
    if (k.length > 0) {
      k[0] = lastKey;
      it[0] = lastItem;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]];
        [it[m], it[i]] = [it[i], it[m]];
        i = m;
      }
    }
    return out;
  }
}

/** A point on a track's sample segment i → i + 1 at fraction u. */
type SegPoint = { i: number; u: number; d: number };

const SEG_CELL = 16;

/** Segments (first sample index of each, i → i + 1) by grid cell. */
function segmentIndex(
  X: Float64Array,
  Z: Float64Array,
  counts: number[],
  offsets: number[],
): Map<string, number[]> {
  const grid = new Map<string, number[]>();
  counts.forEach((n, t) => {
    for (let k = 0; k + 1 < n; k++) {
      const i = offsets[t] + k;
      const x0 = Math.floor(Math.min(X[i], X[i + 1]) / SEG_CELL);
      const x1 = Math.floor(Math.max(X[i], X[i + 1]) / SEG_CELL);
      const z0 = Math.floor(Math.min(Z[i], Z[i + 1]) / SEG_CELL);
      const z1 = Math.floor(Math.max(Z[i], Z[i + 1]) / SEG_CELL);
      for (let cx = x0; cx <= x1; cx++)
        for (let cz = z0; cz <= z1; cz++) {
          const key = `${cx},${cz}`;
          const list = grid.get(key);
          if (list) list.push(i);
          else grid.set(key, [i]);
        }
    }
  });
  return grid;
}

/** Where segment p0→p1 meets q0→q1: the fractions along each, or null. */
function intersect(
  p0x: number,
  p0z: number,
  p1x: number,
  p1z: number,
  q0x: number,
  q0z: number,
  q1x: number,
  q1z: number,
): { t: number; u: number } | null {
  const rx = p1x - p0x;
  const rz = p1z - p0z;
  const sx = q1x - q0x;
  const sz = q1z - q0z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qpx = q0x - p0x;
  const qpz = q0z - p0z;
  const t = (qpx * sz - qpz * sx) / den;
  const u = (qpx * rz - qpz * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u } : null;
}

/** The nearest other track's segment along the ray from (x, z) in (nx, nz), within reach. */
function rayToTrack(
  x: number,
  z: number,
  nx: number,
  nz: number,
  reach: number,
  own: number,
  X: Float64Array,
  Z: Float64Array,
  trackOf: Int32Array,
  segs: Map<string, number[]>,
): SegPoint | null {
  const ex = x + nx * reach;
  const ez = z + nz * reach;
  let best: SegPoint | null = null;
  const seen = new Set<number>();
  for (let cx = Math.floor(Math.min(x, ex) / SEG_CELL); cx <= Math.floor(Math.max(x, ex) / SEG_CELL); cx++)
    for (let cz = Math.floor(Math.min(z, ez) / SEG_CELL); cz <= Math.floor(Math.max(z, ez) / SEG_CELL); cz++)
      for (const i of segs.get(`${cx},${cz}`) ?? []) {
        if (trackOf[i] === own || seen.has(i)) continue;
        seen.add(i);
        const hit = intersect(x, z, ex, ez, X[i], Z[i], X[i + 1], Z[i + 1]);
        if (!hit) continue;
        const d = hit.t * reach;
        if (d < 0.05) continue;
        if (!best || d < best.d) best = { i, u: hit.u, d };
      }
  return best;
}

/** A track's value at a point on one of its segments. */
function lerpAt(values: Float64Array, p: { i: number; u: number }): number {
  return values[p.i] + (values[p.i + 1] - values[p.i]) * p.u;
}

type Crossing = { a: SegPoint; b: SegPoint; px: number; pz: number };

/** Places where segments of two tracks cross away from their ends (a switch meets at an end). */
function findCrossings(
  X: Float64Array,
  Z: Float64Array,
  trackOf: Int32Array,
  raws: ReadonlyArray<{ s: number[] }>,
  offsets: number[],
  segs: Map<string, number[]>,
): Crossing[] {
  const out: Crossing[] = [];
  const seen = new Set<string>();
  const nearEnd = (i: number, u: number) => {
    const t = trackOf[i];
    const k = i - offsets[t];
    const s = raws[t].s;
    const at = s[k] + (s[k + 1] - s[k]) * u;
    return at < CROSSING_END_GAP || s[s.length - 1] - at < CROSSING_END_GAP;
  };
  for (const list of segs.values()) {
    for (let p = 0; p < list.length; p++)
      for (let q = p + 1; q < list.length; q++) {
        const i = list[p];
        const j = list[q];
        if (trackOf[i] === trackOf[j]) continue;
        const key = i < j ? `${i}/${j}` : `${j}/${i}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const hit = intersect(X[i], Z[i], X[i + 1], Z[i + 1], X[j], Z[j], X[j + 1], Z[j + 1]);
        if (!hit || nearEnd(i, hit.t) || nearEnd(j, hit.u)) continue;
        const px = X[i] + (X[i + 1] - X[i]) * hit.t;
        const pz = Z[i] + (Z[i + 1] - Z[i]) * hit.t;
        // A crossing on a sample is found on both segments at it: once per pair of tracks and place.
        const isKnown = out.some(
          (c) =>
            Math.hypot(c.px - px, c.pz - pz) < 1 &&
            new Set([trackOf[c.a.i], trackOf[c.b.i], trackOf[i], trackOf[j]]).size === 2,
        );
        if (isKnown) continue;
        out.push({ a: { i, u: hit.t, d: 0 }, b: { i: j, u: hit.u, d: 0 }, px, pz });
      }
  }
  return out;
}

/**
 * The 階層 of the 1:25,000 line nearest (px, pz) that runs along the track's segment (within 30°), or
 * 0 where none is within LEVEL_REACH.
 */
function levelAt(
  levels: readonly LocalLevel[],
  px: number,
  pz: number,
  at: SegPoint,
  X: Float64Array,
  Z: Float64Array,
): number {
  const dx = X[at.i + 1] - X[at.i];
  const dz = Z[at.i + 1] - Z[at.i];
  const len = Math.hypot(dx, dz) || 1;
  let best = { d: LEVEL_REACH, level: 0 };
  // Not `line`: tests/roadClass.test.ts keeps `line.level` for the road lines' readers (roadClass.ts).
  for (const rail of levels) {
    const c = rail.xz;
    for (let k = 0; k + 3 < c.length; k += 2) {
      const sx = c[k + 2] - c[k];
      const sz = c[k + 3] - c[k + 1];
      const sl = Math.hypot(sx, sz) || 1;
      const cos = Math.abs((sx * dx + sz * dz) / (sl * len));
      if (cos < Math.cos(Math.PI / 6)) continue;
      const u = Math.max(0, Math.min(1, ((px - c[k]) * sx + (pz - c[k + 1]) * sz) / (sl * sl)));
      const d = Math.hypot(px - c[k] - sx * u, pz - c[k + 1] - sz * u);
      if (d < best.d) best = { d, level: rail.level };
    }
  }
  return best.level;
}

// ---------- the deck's outline ----------

/** The left and right edge points of a track's sample at height y. */
export function edges(t: TrackPlan, i: number): { lx: number; lz: number; rx: number; rz: number } {
  const nx = -t.uz[i];
  const nz = t.ux[i];
  return {
    lx: t.x[i] + nx * t.left[i],
    lz: t.z[i] + nz * t.left[i],
    rx: t.x[i] - nx * t.right[i],
    rz: t.z[i] - nz * t.right[i],
  };
}

// ---------- what the deck covers ----------

const COVER_CELL = 8;
export const coverKey = (x: number, z: number) =>
  `${Math.floor(x / COVER_CELL)},${Math.floor(z / COVER_CELL)}`;

/** Every deck quad by the cells its box touches. */
export function coverIndex(tracks: readonly TrackPlan[]): Map<string, number[][]> {
  const grid = new Map<string, number[][]>();
  for (const t of tracks) {
    for (let i = 0; i + 1 < t.n; i++) {
      const e0 = edges(t, i);
      const e1 = edges(t, i + 1);
      const q = [e0.lx, e0.lz, e1.lx, e1.lz, e1.rx, e1.rz, e0.rx, e0.rz];
      const xs = [q[0], q[2], q[4], q[6]];
      const zs = [q[1], q[3], q[5], q[7]];
      for (
        let cx = Math.floor(Math.min(...xs) / COVER_CELL);
        cx <= Math.floor(Math.max(...xs) / COVER_CELL);
        cx++
      )
        for (
          let cz = Math.floor(Math.min(...zs) / COVER_CELL);
          cz <= Math.floor(Math.max(...zs) / COVER_CELL);
          cz++
        ) {
          const key = `${cx},${cz}`;
          const list = grid.get(key);
          if (list) list.push(q);
          else grid.set(key, [q]);
        }
    }
  }
  return grid;
}

/** Even-odd test of (x, z) in a quad's four corners. */
export function inQuad(q: readonly number[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const [xi, zi, xj, zj] = [q[i * 2], q[i * 2 + 1], q[j * 2], q[j * 2 + 1]];
    const crosses = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}
