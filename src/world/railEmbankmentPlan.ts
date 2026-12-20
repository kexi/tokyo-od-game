import {
  EMBANKMENT,
  CATENARY_POLE,
  DECK_SHOULDER,
  SHARED_DECK_REACH,
  TRACK_HALF,
} from "./railViaductAssumptions";
import {
  endClusters,
  fillUnknown,
  lerpAt,
  lineLength,
  rayToTrack,
  resample,
  segmentIndex,
  smoothAlong,
  type LocalLine,
  type Post,
  type SegPoint,
} from "./railViaductPlan";

/**
 * Railway embankments (盛土): where a ground track (GSI 鉄道中心線 2801 通常部) runs higher than the
 * streets beside it, it is drawn as what it is: ballast and rails on a level formation, with a
 * retaining wall (擁壁) down to the street on the side that drops. Pure: numbers in, numbers out;
 * railViaducts.ts draws it in the viaducts' mesh.
 *
 * Why: the game drew no railway on the ground, and the DEM's smoothing (5×5 median, then a 3×3 blur
 * of 5 m pixels) turns an embankment into a round grassy hump 20–40 m wide (千葉駅東口, the four tracks
 * of 総武本線・外房線 at 35.6130–35.6134, 140.1147–140.1167, 4–5 m over the plaza, 2026-12-20).
 * Why not flatten the terrain at the wall's foot: the drawn ground's grid is ~8 m (128 segments a z15
 * tile) and its only edit is a hand-written row (groundOverrides.ts); a band a few metres wide cannot
 * be cut into it. So the embankment is drawn over the hump instead: the formation sits on the hump's
 * top and the wall stands where the ramp has come down to the street (or a 歩道's width short of the
 * street), so the ramp is inside the box the formation and the wall make.
 *
 * Rules (EMBANKMENT_RULES, thresholds in railViaductAssumptions.ts EMBANKMENT):
 * - E1: a stretch is an embankment where its formation is at least `rise` over the street beside it
 *   (the drawn ground at the nearest carriageway running along the track within `reach`; with none,
 *   the lowest drawn ground there), and carries on at its ends while at least `fade`; but not where
 *   ground within `reach` of either outside is `overtop` over the formation (a cliff's foot, a cutting).
 * - E2: the wall keeps `kerbGap` off a carriageway; where that leaves no room past the track's
 *   shoulder, no wall is drawn (counted).
 * - E3: a street crossing the track (an underpass the game draws on the ground, or a 踏切) breaks the
 *   embankment: nothing is drawn across a carriageway (counted).
 */

export const EMBANKMENT_RULES = [
  {
    id: "E1",
    rule: "地上の線路（2801）が横の街路より rise 以上高い区間を盛土として描く（街路が無ければ reach 内の一番低い地面と比べる）。reach 内に施工基面より overtop 以上高い地面がある線路（崖下・切土）は描かない",
  },
  {
    id: "E2",
    rule: "擁壁は街路の車道から kerbGap 離す。線路の路肩より外に置けない所は壁を描かず数える",
  },
  {
    id: "E3",
    rule: "線路を横切る街路（下をくぐる道・踏切）の上には描かない。そこで盛土を切り、数える",
  },
] as const;

export type EmbankmentDeps = {
  /** The drawn ground's height (local y), or null where it is not loaded. */
  groundAt: (x: number, z: number) => number | null;
  /** Any carriageway covers (x, z): a street crossing the track there (E3). */
  streetAt: (x: number, z: number) => boolean;
  /**
   * A carriageway at (x, z) running along (ux, uz) (not across it) and on the ground (not a tunnel):
   * a street beside the track, whose level the embankment is measured from (E1). Absent: streetAt.
   */
  streetAlongAt?: (x: number, z: number, ux: number, uz: number) => boolean;
};

/** One ground track's samples (every ~5 m), with the drawn stretches. Left is the side of (−uz, ux). */
export type EmbankmentTrack = {
  n: number;
  x: Float64Array;
  z: Float64Array;
  ux: Float64Array;
  uz: Float64Array;
  /** The drawn ground under the track (the highest across its width). */
  ground: Float64Array;
  /** The formation's level (rail level). */
  top: Float64Array;
  /** The formation's edges from the track's centre. */
  left: Float64Array;
  right: Float64Array;
  /** 1 where that side is a retaining wall down to `bottomL/R`; else an edge face to the ground. */
  wallL: Uint8Array;
  wallR: Uint8Array;
  /** 1 where that side is the embankment's outside (no neighbouring track sharing the formation). */
  outerL: Uint8Array;
  outerR: Uint8Array;
  bottomL: Float64Array;
  bottomR: Float64Array;
  /** 1 where the embankment is drawn. */
  run: Uint8Array;
  /** The line goes on at its start (end) as another track's drawn stretch: no end face there. */
  openStart: boolean;
  openEnd: boolean;
};

export type EmbankmentRuleCounts = {
  /** E1: tracks with a drawn stretch, and their drawn samples. */
  embankmentTracks: number;
  embankmentSamples: number;
  /** E1/E2: drawn samples with a retaining wall on a side. */
  wallSamples: number;
  /** E2: outer sides over `rise` with no room for a wall off the street. */
  wallsOffStreets: number;
  /** E3: places a street crossing the track broke an embankment (samples over a carriageway). */
  streetGaps: number;
  /** E1: samples over `rise` left out because ground within reach is over the formation. */
  overtopped: number;
};

export type EmbankmentPlan = { tracks: EmbankmentTrack[]; poles: Post[]; rules: EmbankmentRuleCounts };

const PROBE_STEP = 2;
/** Rounds of carrying the formation's level and the rise across neighbouring tracks (a 4-track bundle). */
const SPREAD_ROUNDS = 3;
/** Along-track window (m, each way) the formation's level is smoothed over (its peaks kept). */
const TOP_SMOOTH = 10;
/** Along-track window (m, each way) the wall's distance from the track is averaged over. */
const WALL_SMOOTH = 10;
/** The least shelf (m) past the track's shoulder for a wall: closer, the street is under the shoulder. */
const MIN_SHELF = 0.3;
/** How far under the street level the wall's foot goes (into the ground, so no gap shows). */
const FOOT_DEPTH = 0.5;
/** Ground lines shorter than this are tile-seam scraps (as railViaductPlan MIN_GROUND_LINE). */
const MIN_LINE = 5;
const YIELD_EVERY = 200;
/** The rise of a sample with no outer side of its own (an inner track of a bundle). */
const NO_RISE = -1e6;

const noRules = (): EmbankmentRuleCounts => ({
  embankmentTracks: 0,
  embankmentSamples: 0,
  wallSamples: 0,
  wallsOffStreets: 0,
  streetGaps: 0,
  overtopped: 0,
});

/**
 * The embankments of the ground tracks among `lines` (railways only: the monorail is all viaduct). A
 * generator: it yields between pieces of work.
 */
export function* embankmentSteps(
  lines: readonly LocalLine[],
  deps: EmbankmentDeps,
): Generator<void, EmbankmentPlan> {
  const rules = noRules();
  const empty: EmbankmentPlan = { tracks: [], poles: [], rules };
  const e = EMBANKMENT.value;
  const ground = lines.filter(
    (l) => l.state === "ground" && (l.style ?? "rail") === "rail" && lineLength(l.xz) >= MIN_LINE,
  );
  if (ground.length === 0) return empty;
  const trackHalf = TRACK_HALF.value;
  const edge = trackHalf + DECK_SHOULDER.value;
  const along = deps.streetAlongAt ?? ((x: number, z: number) => deps.streetAt(x, z));

  // --- Samples along each ground track, and the drawn ground under it (the highest across its width).
  type Raw = { line: number; x: number[]; z: number[]; s: number[] };
  const raws: Raw[] = [];
  const heights: number[][] = [];
  for (let id = 0; id < ground.length; id++) {
    const raw = resample(ground[id].xz);
    if (!raw) continue;
    const n = raw.x.length;
    const g: Array<number | null> = [];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      const len = Math.hypot(raw.x[b] - raw.x[a], raw.z[b] - raw.z[a]) || 1;
      const nx = -(raw.z[b] - raw.z[a]) / len;
      const nz = (raw.x[b] - raw.x[a]) / len;
      let best: number | null = null;
      for (const d of [0, trackHalf, -trackHalf]) {
        const h = deps.groundAt(raw.x[i] + nx * d, raw.z[i] + nz * d);
        if (h !== null && (best === null || h > best)) best = h;
      }
      g.push(best);
    }
    const filled = fillUnknown(g);
    if (!filled) continue;
    raws.push({ line: id, ...raw });
    heights.push(filled);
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
  const X = new Float64Array(total);
  const Z = new Float64Array(total);
  const G = new Float64Array(total);
  raws.forEach((r, t) => {
    const o = offsets[t];
    trackOf.fill(t, o, o + r.x.length);
    r.x.forEach((x, i) => {
      X[o + i] = x;
      Z[o + i] = r.z[i];
      G[o + i] = heights[t][i];
    });
  });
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
  yield;

  // --- Neighbouring tracks on each side (they share the formation, as tracks share a viaduct's deck).
  const segs = segmentIndex(
    X,
    Z,
    raws.map((r) => r.x.length),
    offsets,
  );
  const reach = SHARED_DECK_REACH.value;
  const hitL: Array<SegPoint | null> = Array.from({ length: total }, () => null);
  const hitR: Array<SegPoint | null> = Array.from({ length: total }, () => null);
  for (let i = 0; i < total; i++) {
    hitL[i] = rayToTrack(X[i], Z[i], -uz[i], ux[i], reach, trackOf[i], X, Z, trackOf, segs);
    hitR[i] = rayToTrack(X[i], Z[i], uz[i], -ux[i], reach, trackOf[i], X, Z, trackOf, segs);
    if (i % YIELD_EVERY === 0) yield;
  }
  /** The highest of a value at a sample and at its neighbours across, carried `SPREAD_ROUNDS` tracks. */
  const spread = (v: Float64Array): Float64Array => {
    let cur = v;
    for (let round = 0; round < SPREAD_ROUNDS; round++) {
      const next = Float64Array.from(cur);
      for (let i = 0; i < total; i++)
        for (const hit of [hitL[i], hitR[i]]) if (hit) next[i] = Math.max(next[i], lerpAt(cur, hit));
      cur = next;
    }
    return cur;
  };

  // --- The formation's level: the drawn ground's peaks along the track, the same across a bundle.
  const top = spread(G);
  raws.forEach((r, t) => {
    const o = offsets[t];
    const n = r.x.length;
    const own = Array.from(top.subarray(o, o + n));
    const smooth = smoothAlong(own, r.s, TOP_SMOOTH);
    for (let i = 0; i < n; i++) top[o + i] = Math.max(smooth[i], own[i]) + e.lift;
  });
  yield;

  // --- E3: a street crossing the track.
  const onStreet = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const nx = -uz[i];
    const nz = ux[i];
    const isStreet = [0, trackHalf, -trackHalf].some((d) => deps.streetAt(X[i] + nx * d, Z[i] + nz * d));
    onStreet[i] = isStreet ? 1 : 0;
    if (i % YIELD_EVERY === 0) yield;
  }

  // --- E1: the street level beside each outer side, the rise over it, and where a wall would stand.
  type Side = { rise: number; base: number; wall: number; maxWall: number };
  const sides: Array<[Side | null, Side | null]> = Array.from({ length: total }, () => [null, null]);
  /** Ground over the formation by more than `overtop` within reach on an outer side (E1). */
  const over = new Float64Array(total);
  const probeSide = (i: number, sign: 1 | -1): Side | null => {
    const nx = -uz[i] * sign;
    const nz = ux[i] * sign;
    const at = (d: number) => deps.groundAt(X[i] + nx * d, Z[i] + nz * d);
    // Cheap first: no drop worth a look within reach, or ground over the formation (a cliff's foot).
    const g1 = at(edge + 8);
    const g2 = at(e.reach);
    const lows = [g1, g2].filter((g): g is number => g !== null);
    if (lows.some((g) => g > top[i] + e.overtop)) over[i] = 1;
    if (lows.length === 0 || top[i] - Math.min(...lows) < e.fade) return null;
    const probes: Array<[number, number]> = [];
    let streetD: number | null = null;
    // E2: any carriageway (a dead end at the embankment, a street leaving it obliquely) is a limit for
    // the wall and the formation, though only a street along the track sets the street level.
    let crossD: number | null = null;
    let streetLevel = 0;
    for (let d = edge; d <= e.reach; d += PROBE_STEP) {
      const g = at(d);
      if (g === null) continue;
      if (g > top[i] + e.overtop) over[i] = 1;
      if (crossD === null && deps.streetAt(X[i] + nx * d, Z[i] + nz * d)) crossD = d;
      if (along(X[i] + nx * d, Z[i] + nz * d, ux[i], uz[i])) {
        streetD = d;
        streetLevel = g;
        break;
      }
      probes.push([d, g]);
    }
    const base = streetD !== null ? streetLevel : Math.min(...probes.map((p) => p[1]), ...lows);
    const foot = probes.find(([, g]) => g <= base + e.footTol)?.[0] ?? streetD ?? e.reach;
    const limit = Math.min(streetD ?? Infinity, crossD ?? Infinity);
    const maxWall = Number.isFinite(limit) ? limit - e.kerbGap : e.reach;
    return { rise: top[i] - base, base, wall: Math.min(foot, maxWall), maxWall };
  };
  // Why not −Infinity for none: spread() interpolates between samples, and −∞ − −∞ is NaN.
  const rise = new Float64Array(total).fill(NO_RISE);
  for (let i = 0; i < total; i++) {
    const l = hitL[i] ? null : probeSide(i, 1);
    const r = hitR[i] ? null : probeSide(i, -1);
    sides[i] = [l, r];
    rise[i] = Math.max(l?.rise ?? NO_RISE, r?.rise ?? NO_RISE);
    if (i % YIELD_EVERY === 0) yield;
  }
  // An inner track of a bundle has no outside of its own: it is as high over the streets as the bundle.
  const bundleRise = spread(rise);
  // A bundle with ground over its formation on an outside is at a cliff's foot or in a cutting: the
  // DEM's smoothing bled the slope onto the tracks (西日暮里〜田端 under 道灌山, 2026-12-20), so their
  // ground reads high and the other side would get a wall of up to 8 m. Not an embankment.
  const bundleOver = spread(over);
  for (let i = 0; i < total; i++) if (bundleOver[i] > 0 && bundleRise[i] >= e.rise) rules.overtopped++;

  // --- Stretches: a core over `rise`, carried on while over `fade`, dips up to `gapFill` bridged.
  const run = new Uint8Array(total);
  /** Short stretches reaching a line's end: kept only where they go on in the next line's stretch. */
  const shortAtEnds: Array<{ t: number; a: number; b: number }> = [];
  raws.forEach((r, t) => {
    const o = offsets[t];
    const n = r.x.length;
    const isOpen = (k: number) => !onStreet[o + k] && bundleOver[o + k] === 0;
    const isCarried = (k: number) => isOpen(k) && bundleRise[o + k] >= e.fade;
    const isCore = (k: number) => isOpen(k) && bundleRise[o + k] >= e.rise;
    let k = 0;
    while (k < n) {
      if (!isCarried(k)) {
        k++;
        continue;
      }
      let end = k;
      while (end + 1 < n && isCarried(end + 1)) end++;
      let hasCore = false;
      for (let j = k; j <= end; j++) hasCore ||= isCore(j);
      if (hasCore) for (let j = k; j <= end; j++) run[o + j] = 1;
      k = end + 1;
    }
    // Bridge dips (not streets) between two stretches.
    let last = -1;
    for (let j = 0; j < n; j++) {
      if (!run[o + j]) continue;
      const isDip = last >= 0 && j - last > 1 && r.s[j] - r.s[last] <= e.gapFill;
      let isClear = true;
      for (let m = last + 1; m < j; m++) isClear &&= !onStreet[o + m];
      if (isDip && isClear) for (let m = last + 1; m < j; m++) run[o + m] = 1;
      last = j;
    }
    // Drop stretches whose core (over `rise`) is short, inside the line (one reaching a line's end
    // may go on in the next line). Why the core's length: the formation's level is smoothed along the
    // track, which carries any bump `TOP_SMOOTH` further each way over `fade`.
    let a = 0;
    while (a < n) {
      if (!run[o + a]) {
        a++;
        continue;
      }
      let b = a;
      while (b + 1 < n && run[o + b + 1]) b++;
      let first = -1;
      let lastCore = -1;
      for (let m = a; m <= b; m++) {
        if (!isCore(m)) continue;
        if (first < 0) first = m;
        lastCore = m;
      }
      const isShort = first < 0 || r.s[lastCore] - r.s[first] < e.minRun;
      const isInside = a > 0 && b < n - 1;
      if (isShort && isInside) for (let m = a; m <= b; m++) run[o + m] = 0;
      else if (isShort) shortAtEnds.push({ t, a, b });
      a = b + 1;
    }
    for (let j = 1; j < n; j++) if (onStreet[o + j] && run[o + j - 1]) rules.streetGaps++;
    for (let j = 0; j + 1 < n; j++) if (onStreet[o + j] && run[o + j + 1]) rules.streetGaps++;
  });
  yield;

  // --- Ends that go on as another track's drawn stretch (tile seams, a line cut where it changes).
  const ends = endClusters(ground);
  const tByLine = new Map(raws.map((r, t) => [r.line, t]));
  const runAtEnd = (t: number, atStart: boolean) =>
    run[offsets[t] + (atStart ? 0 : raws[t].x.length - 1)] === 1;
  const isOpen = (t: number, atStart: boolean) =>
    ends.clusterOf(raws[t].line, atStart).some((other) => {
      if (other.id === raws[t].line && other.atStart === atStart) return false;
      const u = tByLine.get(other.id);
      return u !== undefined && runAtEnd(u, other.atStart);
    });
  // A short stretch at a line's end that goes on in no other line is a sliver: a lone sample drew
  // a free-standing end wall 12–22 m wide across the formation (千葉駅 west, 2026-12-20). Dropping one
  // can close a neighbour's end, so a few rounds.
  for (let round = 0; round < SPREAD_ROUNDS; round++) {
    let isDropped = false;
    for (const st of shortAtEnds) {
      const o = offsets[st.t];
      const n = raws[st.t].x.length;
      if (!run[o + st.a]) continue;
      const goesOn = (st.a === 0 && isOpen(st.t, true)) || (st.b === n - 1 && isOpen(st.t, false));
      if (goesOn) continue;
      for (let m = st.a; m <= st.b; m++) run[o + m] = 0;
      isDropped = true;
    }
    if (!isDropped) break;
  }

  // --- Edges and walls (E2): the wall's distance averaged along the stretch, kept off the street.
  const left = new Float64Array(total);
  const right = new Float64Array(total);
  const wallL = new Uint8Array(total);
  const wallR = new Uint8Array(total);
  const outerL = new Uint8Array(total);
  const outerR = new Uint8Array(total);
  const bottomL = new Float64Array(total);
  const bottomR = new Float64Array(total);
  const poles: Post[] = [];
  const pole = CATENARY_POLE.value;
  raws.forEach((r, t) => {
    const o = offsets[t];
    const n = r.x.length;
    for (const sign of [1, -1] as const) {
      const k = sign === 1 ? 0 : 1;
      const hits = sign === 1 ? hitL : hitR;
      const half = sign === 1 ? left : right;
      const walls = sign === 1 ? wallL : wallR;
      const outer = sign === 1 ? outerL : outerR;
      const bottom = sign === 1 ? bottomL : bottomR;
      const wanted = Array.from({ length: n }, (_, j) => {
        const side = sides[o + j][k];
        return side && side.rise >= e.fade ? side.wall : edge;
      });
      const smooth = smoothAlong(wanted, r.s, WALL_SMOOTH);
      let nextPole = pole.spacing / 2;
      for (let j = 0; j < n; j++) {
        const i = o + j;
        const hit = hits[i];
        if (hit) {
          half[i] = Math.max(0.5, hit.d / 2 + 0.2);
          continue;
        }
        outer[i] = 1;
        const nx = -uz[i] * sign;
        const nz = ux[i] * sign;
        const side = sides[i][k];
        const isHigh = side !== null && side.rise >= e.fade;
        const wall = isHigh ? Math.min(smooth[j], side.maxWall) : edge;
        const isRoom = wall >= edge + MIN_SHELF;
        if (run[i] && isHigh && side.rise >= e.rise && !isRoom) rules.wallsOffStreets++;
        if (isHigh && isRoom) {
          walls[i] = 1;
          half[i] = wall;
          const g = deps.groundAt(X[i] + nx * wall, Z[i] + nz * wall) ?? side.base;
          bottom[i] = Math.min(side.base, g) - FOOT_DEPTH;
        } else {
          half[i] = edge;
          const g = deps.groundAt(X[i] + nx * edge, Z[i] + nz * edge) ?? G[i];
          bottom[i] = Math.min(g, top[i]) - FOOT_DEPTH;
        }
        if (run[i] && r.s[j] >= nextPole) {
          nextPole = r.s[j] + pole.spacing;
          const d = trackHalf + 0.6;
          poles.push({
            x: X[i] + nx * d,
            z: Z[i] + nz * d,
            bottom: top[i],
            top: top[i] + pole.height,
            ux: ux[i],
            uz: uz[i],
            side: sign,
          });
        }
      }
    }
  });
  yield;

  const tracks: EmbankmentTrack[] = [];
  raws.forEach((r, t) => {
    const o = offsets[t];
    const n = r.x.length;
    let count = 0;
    for (let j = 0; j < n; j++) count += run[o + j];
    if (count === 0) return;
    rules.embankmentTracks++;
    rules.embankmentSamples += count;
    for (let j = 0; j < n; j++) if (run[o + j] && (wallL[o + j] || wallR[o + j])) rules.wallSamples++;
    const cut = <T extends Float64Array | Uint8Array>(a: T): T => a.slice(o, o + n) as T;
    tracks.push({
      n,
      x: cut(X),
      z: cut(Z),
      ux: cut(ux),
      uz: cut(uz),
      ground: cut(G),
      top: cut(top),
      left: cut(left),
      right: cut(right),
      wallL: cut(wallL),
      wallR: cut(wallR),
      outerL: cut(outerL),
      outerR: cut(outerR),
      bottomL: cut(bottomL),
      bottomR: cut(bottomR),
      run: cut(run),
      openStart: runAtEnd(t, true) && isOpen(t, true),
      openEnd: runAtEnd(t, false) && isOpen(t, false),
    });
  });
  return { tracks, poles, rules };
}

/** Run embankmentSteps to the end at once (tests, tools). */
export function planEmbankments(lines: readonly LocalLine[], deps: EmbankmentDeps): EmbankmentPlan {
  const steps = embankmentSteps(lines, deps);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

/** The left and right edge points of an embankment track's sample. */
export function bankEdges(t: EmbankmentTrack, i: number): { lx: number; lz: number; rx: number; rz: number } {
  const nx = -t.uz[i];
  const nz = t.ux[i];
  return {
    lx: t.x[i] + nx * t.left[i],
    lz: t.z[i] + nz * t.left[i],
    rx: t.x[i] - nx * t.right[i],
    rz: t.z[i] - nz * t.right[i],
  };
}
