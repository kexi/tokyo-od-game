/**
 * Where the 懸垂式 monorail's trains are (monorailTrains.ts draws them): pure, no GPU, so it is tested
 * (tests/monorailTrains.test.ts).
 *
 * - Routes: the planned monorail tracks (railViaductPlan.ts TrackPlan, cut at tile seams and state
 *   changes) joined end to end where their ends meet (JOIN), at a switch the straightest way on.
 *   Each route keeps the girder's underside (soffit) along it: the car hangs from there.
 * - Direction: left-hand running (左側通行, as Japan's railways). A route whose neighbouring track of the
 *   same line lies on its right runs the way it was digitised, one with its neighbour on its left runs
 *   back. A route with no neighbour (a single track) runs the way it was digitised.
 * - Trains: 2-car sets that enter at a route's start at cruising speed every headway, slow to a stop
 *   at each station (the stretches under a drawn station roof, M4) for a dwell, and leave at the end.
 *   They are stepped each frame (stepTrain), not read off the clock: a route is only the loaded 3×3
 *   tiles, and a place computed from the route's start would jump whenever the window moves. When the
 *   viaducts are built again the trains are put back on the new routes where they were (reseat).
 * - Pose: each car from two bogie points on the route (the chord), hung at their soffits' mean.
 */

export type TrainService = {
  headway: number;
  cruise: number;
  accel: number;
  decel: number;
  dwell: number;
};

/** What the routes are made from: a planned monorail track's samples (TrackPlan's arrays). */
export type RouteTrack = {
  n: number;
  x: ArrayLike<number>;
  z: ArrayLike<number>;
  /** The girder's underside at each sample. */
  soffit: ArrayLike<number>;
};

export type Route = {
  x: Float64Array;
  z: Float64Array;
  y: Float64Array;
  /** Distance along the route at each point. */
  s: Float64Array;
  length: number;
  /** +1: trains run from the first point to the last; -1: back. */
  dir: 1 | -1;
  /** Where trains stop, as distance travelled from the route's entry end (ascending). */
  stops: number[];
  /** Whether trains run on it: a route shorter than MIN_RUN (a crossover, a cut end) carries none. */
  runs: boolean;
  /** Seconds the route's timetable is shifted by, so the tracks' sets do not all enter at once. */
  offset: number;
};

export type Train = {
  route: number;
  /** Distance travelled from the route's entry end to the front of the set. */
  d: number;
  v: number;
  /** Seconds left standing at a station (0 when moving). */
  dwell: number;
  /** The index in its route's stops of the next stop ahead. */
  next: number;
  /** Held still where it is (a QA shot). */
  held?: boolean;
};

/** Track ends this close are one point (railViaductPlan.ts JOIN). */
export const JOIN = 1.5;
/** A switch turns less than this between the two ways on (cosine): no hairpins. */
const STRAIGHT_ENOUGH = 0.5;
/** Station stretches shorter than this are not a stop (a roof's corner over the track). */
const MIN_STATION = 20;
/**
 * Routes shorter than this carry no trains: the switches' crossovers and the 4–6 m pieces the tile
 * seams leave at a junction (2 号線, 2026-12-19) would show a set appearing and gone at once.
 */
export const MIN_RUN = 120;
/** Neighbouring tracks of one line are this far apart (GSI's 2813 lines round 千葉駅: 5–6 m). */
const NEIGHBOUR_MIN = 2.5;
const NEIGHBOUR_MAX = 9;

type End = { track: number; atStart: boolean; x: number; z: number; ox: number; oz: number };

/** A track end's key in the links. */
const key = (e: { track: number; atStart: boolean }) => `${e.track}:${e.atStart ? "s" : "e"}`;

/** A track's end: its point and the direction out of the track there. */
function endOf(t: RouteTrack, track: number, atStart: boolean): End {
  const [i, j] = atStart ? [0, 1] : [t.n - 1, t.n - 2];
  const dx = t.x[i] - t.x[j];
  const dz = t.z[i] - t.z[j];
  const len = Math.hypot(dx, dz) || 1;
  return { track, atStart, x: t.x[i], z: t.z[i], ox: dx / len, oz: dz / len };
}

/**
 * Join the tracks into routes where their ends meet. At a meeting of three or more ends (a switch)
 * each end takes the end that goes on straightest from it, and two ends are joined only if each is
 * the other's choice.
 */
export function chainTracks(tracks: readonly RouteTrack[]): number[][] {
  const usable = tracks.map((t) => t.n >= 2);
  const ends: End[] = [];
  tracks.forEach((t, k) => {
    if (!usable[k]) return;
    ends.push(endOf(t, k, true), endOf(t, k, false));
  });
  const best = new Map<End, End>();
  for (const a of ends) {
    let pick: End | null = null;
    let pickDot = STRAIGHT_ENOUGH;
    for (const b of ends) {
      if (b.track === a.track) continue;
      if (Math.hypot(a.x - b.x, a.z - b.z) > JOIN) continue;
      // Going out of a and into b: b's way in is against its way out.
      const dot = -(a.ox * b.ox + a.oz * b.oz);
      if (dot <= pickDot) continue;
      pick = b;
      pickDot = dot;
    }
    if (pick) best.set(a, pick);
  }
  const link = new Map<string, End>();
  for (const [a, b] of best) if (best.get(b) === a) link.set(key(a), b);
  const used = new Set<number>();
  const chains: number[][] = [];
  /** Walk on from a track entered at `atStart` (true: entered at its start, so leaves by its end). */
  const walk = (first: number, firstForward: boolean): number[] => {
    const chain: number[] = [];
    let track = first;
    let forward = firstForward;
    while (!used.has(track)) {
      used.add(track);
      chain.push(forward ? track : -track - 1);
      const out = link.get(key({ track, atStart: !forward }));
      if (!out) break;
      track = out.track;
      forward = out.atStart;
    }
    return chain;
  };
  // Open chains first, from an end nothing joins; what is left are loops.
  for (const e of ends) {
    if (used.has(e.track) || link.has(key(e))) continue;
    chains.push(walk(e.track, e.atStart));
  }
  for (const e of ends) if (!used.has(e.track)) chains.push(walk(e.track, e.atStart));
  return chains;
}

/**
 * The routes of the tracks: joined (chainTracks), with their direction (left-hand running) and stops.
 * `isStation(x, z)` says whether a point is under a drawn station roof.
 */
export function buildRoutes(
  tracks: readonly RouteTrack[],
  isStation: (x: number, z: number) => boolean = () => false,
): Route[] {
  const routes = chainTracks(tracks).map((chain) => joinChain(tracks, chain));
  for (const r of routes) r.dir = sideOfNeighbour(r, routes);
  for (const r of routes) r.stops = stopsOf(r, isStation);
  // Keyed on the length (10 m steps) and the way it runs (which of the four quarters its entry → exit
  // points to): the same tiles give the same shift on every build, and the two tracks of a line (often
  // the same length, running opposite ways) do not have their sets side by side.
  for (const r of routes) r.offset = hash01(Math.round(r.length / 10) * 4 + quarterOf(r));
  return routes;
}

/** One route's points from its chain of (signed: negative = reversed) track indices. */
function joinChain(tracks: readonly RouteTrack[], chain: number[]): Route {
  const xs: number[] = [];
  const zs: number[] = [];
  const ys: number[] = [];
  for (const signed of chain) {
    const t = tracks[signed >= 0 ? signed : -signed - 1];
    for (let k = 0; k < t.n; k++) {
      const i = signed >= 0 ? k : t.n - 1 - k;
      const isSeam = xs.length > 0 && Math.hypot(t.x[i] - xs.at(-1)!, t.z[i] - zs.at(-1)!) < 0.05;
      if (isSeam) continue;
      xs.push(t.x[i]);
      zs.push(t.z[i]);
      ys.push(t.soffit[i]);
    }
  }
  const s = new Float64Array(xs.length);
  for (let i = 1; i < xs.length; i++) s[i] = s[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
  return {
    x: Float64Array.from(xs),
    z: Float64Array.from(zs),
    y: Float64Array.from(ys),
    s,
    length: s.at(-1) ?? 0,
    dir: 1,
    stops: [],
    runs: (s.at(-1) ?? 0) >= MIN_RUN,
    offset: 0,
  };
}

/** The point (x, z, y) and unit direction at distance `at` along the route (clamped to its ends). */
export function pointAt(r: Route, at: number): { x: number; z: number; y: number; ux: number; uz: number } {
  const n = r.s.length;
  const a = Math.max(0, Math.min(r.length, at));
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (r.s[mid] <= a) lo = mid;
    else hi = mid;
  }
  const span = r.s[hi] - r.s[lo] || 1;
  const f = (a - r.s[lo]) / span;
  const dx = r.x[hi] - r.x[lo];
  const dz = r.z[hi] - r.z[lo];
  const len = Math.hypot(dx, dz) || 1;
  return {
    x: r.x[lo] + dx * f,
    z: r.z[lo] + dz * f,
    y: r.y[lo] + (r.y[hi] - r.y[lo]) * f,
    ux: dx / len,
    uz: dz / len,
  };
}

/** The distance along a route of the point on it nearest (x, z), and how far that is. */
export function nearestOn(
  r: Route,
  x: number,
  z: number,
): { at: number; off: number; ux: number; uz: number } {
  let best = { at: 0, off: Infinity, ux: 1, uz: 0 };
  for (let i = 0; i + 1 < r.s.length; i++) {
    const dx = r.x[i + 1] - r.x[i];
    const dz = r.z[i + 1] - r.z[i];
    const len2 = dx * dx + dz * dz;
    if (len2 === 0) continue;
    const u = Math.max(0, Math.min(1, ((x - r.x[i]) * dx + (z - r.z[i]) * dz) / len2));
    const off = Math.hypot(x - r.x[i] - dx * u, z - r.z[i] - dz * u);
    if (off >= best.off) continue;
    const len = Math.sqrt(len2);
    best = { at: r.s[i] + len * u, off, ux: dx / len, uz: dz / len };
  }
  return best;
}

/**
 * Left-hand running: which way a route runs, from the side its neighbouring track lies on. Sampled
 * every 20 m; the side most samples see wins. Travel left in the game frame (+X east, −Z north) is
 * (uz, −ux).
 */
function sideOfNeighbour(r: Route, routes: readonly Route[]): 1 | -1 {
  let vote = 0;
  for (let at = 10; at < r.length - 10; at += 20) {
    const p = pointAt(r, at);
    let nearest: { x: number; z: number; off: number } | null = null;
    for (const other of routes) {
      if (other === r) continue;
      const q = nearestOn(other, p.x, p.z);
      const isNeighbour = q.off >= NEIGHBOUR_MIN && q.off <= NEIGHBOUR_MAX;
      const isParallel = Math.abs(q.ux * p.ux + q.uz * p.uz) > 0.8;
      if (!isNeighbour || !isParallel || (nearest && q.off >= nearest.off)) continue;
      const o = pointAt(other, q.at);
      nearest = { x: o.x, z: o.z, off: q.off };
    }
    if (!nearest) continue;
    const left = (nearest.x - p.x) * p.uz + (nearest.z - p.z) * -p.ux;
    vote += left > 0 ? -1 : 1;
  }
  return vote < 0 ? -1 : 1;
}

/** The middles of the station stretches, as distance travelled from the entry end. */
function stopsOf(r: Route, isStation: (x: number, z: number) => boolean): number[] {
  const stops: number[] = [];
  let from: number | null = null;
  const step = 2;
  for (let at = 0; at <= r.length + step; at += step) {
    const isIn = at <= r.length && isStation(pointAt(r, at).x, pointAt(r, at).z);
    if (isIn && from === null) from = at;
    if (isIn || from === null) continue;
    const to = Math.min(at - step, r.length);
    if (to - from >= MIN_STATION) stops.push((from + to) / 2);
    from = null;
  }
  const travelled = stops.map((s) => (r.dir === 1 ? s : r.length - s));
  return travelled.toSorted((a, b) => a - b);
}

/** Which quarter (0–3: +x, −x, +z, −z) a route's entry → exit runs toward. */
function quarterOf(r: Route): number {
  const n = r.x.length - 1;
  const dx = (r.x[n] - r.x[0]) * r.dir;
  const dz = (r.z[n] - r.z[0]) * r.dir;
  if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? 0 : 1;
  return dz >= 0 ? 2 : 3;
}

/** A number in [0, 1) from an integer. */
function hash01(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Seconds since the last set entered the route by its timetable (clock in s). */
export function timetablePhase(r: Route, clock: number, svc: TrainService): number {
  const t = clock + r.offset * svc.headway;
  return ((t % svc.headway) + svc.headway) % svc.headway;
}

/** The distance along the route (from its first point) of a train's distance travelled. */
export function alongOf(r: Route, d: number): number {
  return r.dir === 1 ? d : r.length - d;
}

/** The length of a set: two cars coupled. */
export const setLength = (carLength: number) => 2 * carLength;

/**
 * Move a train on by dt: at cruise, braking to stop at its next stop (front at the stop + half the
 * set, so the set stands under the roof), standing for the dwell, starting off again.
 */
export function stepTrain(t: Train, r: Route, dt: number, svc: TrainService, carLength: number): void {
  if (t.held) return;
  let left = dt;
  while (left > 1e-9) {
    if (t.dwell > 0) {
      const used = Math.min(t.dwell, left);
      t.dwell -= used;
      left -= used;
      continue;
    }
    const stop = t.next < r.stops.length ? r.stops[t.next] + carLength : Infinity;
    const toStop = stop - t.d;
    const brake = (t.v * t.v) / (2 * svc.decel);
    const isBraking = toStop <= brake + 1e-6;
    if (isBraking) {
      const a = toStop > 1e-3 ? (t.v * t.v) / (2 * toStop) : Infinity;
      const tStop = a === Infinity ? 0 : t.v / a;
      if (tStop <= left) {
        t.d = stop;
        t.v = 0;
        t.next++;
        t.dwell = svc.dwell;
        left -= tStop;
        continue;
      }
      t.d += t.v * left - 0.5 * a * left * left;
      t.v -= a * left;
      left = 0;
      continue;
    }
    // Speed up toward cruise, no further than the point braking must start.
    const room = toStop - brake;
    const a = t.v < svc.cruise ? svc.accel : 0;
    let h = left;
    if (a > 0) h = Math.min(h, (svc.cruise - t.v) / a);
    const ahead = t.v * h + 0.5 * a * h * h;
    if (ahead > room) {
      // Reach the braking point within this step: go to it, then brake from the next pass.
      h = a > 0 ? (-t.v + Math.sqrt(t.v * t.v + 2 * a * room)) / a : room / Math.max(t.v, 1e-6);
      h = Math.max(h, 1e-6);
    }
    t.d += t.v * h + 0.5 * a * h * h;
    t.v = Math.min(svc.cruise, t.v + a * h);
    left -= h;
  }
}

/**
 * The trains a route starts with: one each headway apart as the timetable would have them, the clock
 * (s) setting where the first is. Each is placed by its time since entering, run through stepTrain,
 * so it is where a train entered `k` headways ago would be.
 */
export function seedTrains(
  r: Route,
  route: number,
  clock: number,
  svc: TrainService,
  carLength: number,
): Train[] {
  const trains: Train[] = [];
  if (!r.runs) return trains;
  const phase = timetablePhase(r, clock, svc);
  const out = r.length + setLength(carLength);
  for (let age = phase; ; age += svc.headway) {
    const t: Train = { route, d: 0, v: svc.cruise, dwell: 0, next: 0 };
    stepTrain(t, r, age, svc, carLength);
    if (t.d > out) break;
    trains.push(t);
    if (trains.length > 64) break;
  }
  return trains;
}

/** Where a train's front is, in the build frame, and which way it is going. */
export function trainPoint(t: Train, r: Route): { x: number; z: number; ux: number; uz: number } {
  const p = pointAt(r, alongOf(r, t.d));
  return { x: p.x, z: p.z, ux: p.ux * r.dir, uz: p.uz * r.dir };
}

/**
 * Put trains (front point and heading, in the new routes' frame) on the new routes: each on the route
 * nearest its front within JOIN · 2, running the same way; kept as it was (speed, dwell) with its
 * distance travelled measured on the new route. Ones with no route near are dropped.
 */
export function reseat(
  old: ReadonlyArray<{ x: number; z: number; ux: number; uz: number; v: number; dwell: number }>,
  routes: readonly Route[],
  carLength: number,
): Train[] {
  const trains: Train[] = [];
  for (const o of old) {
    let pick: { route: number; at: number; off: number } | null = null;
    routes.forEach((r, k) => {
      const q = nearestOn(r, o.x, o.z);
      const isSameWay = (q.ux * o.ux + q.uz * o.uz) * r.dir > 0.5;
      if (!isSameWay || q.off > JOIN * 2) return;
      if (!pick || q.off < pick.off) pick = { route: k, at: q.at, off: q.off };
    });
    if (!pick) continue;
    const { route, at } = pick;
    const r = routes[route];
    const d = r.dir === 1 ? at : r.length - at;
    // The next stop is one whose standing place (front a car past it) is still ahead; a train standing
    // at a station has passed it (its next was counted on when it stopped).
    const margin = o.dwell > 0 ? 1 : -0.5;
    const next = r.stops.findIndex((s) => s + carLength > d + margin);
    trains.push({ route, d, v: o.v, dwell: o.dwell, next: next < 0 ? r.stops.length : next });
  }
  return trains;
}

/**
 * The pose of each car of a train: its middle (x, y, z: the hanging point between its bogies, at
 * their soffits' mean) and its forward unit vector (fx, fy, fz) along the chord between the bogies,
 * pointing the way the car's cab faces. Car 0 leads (cab forward), car 1 trails turned round. Cars
 * off either end of the route are left out.
 */
export function carPoses(
  t: Train,
  r: Route,
  carLength: number,
  bogie: number,
): Array<{ car: number; x: number; y: number; z: number; fx: number; fy: number; fz: number }> {
  const poses = [];
  for (let car = 0; car < 2; car++) {
    const middle = t.d - carLength * (car + 0.5);
    const isOn = middle - bogie / 2 >= 0 && middle + bogie / 2 <= r.length;
    if (!isOn) continue;
    const front = pointAt(r, alongOf(r, middle + bogie / 2));
    const back = pointAt(r, alongOf(r, middle - bogie / 2));
    let fx = front.x - back.x;
    let fy = front.y - back.y;
    let fz = front.z - back.z;
    const len = Math.hypot(fx, fy, fz) || 1;
    // The trailing car is turned round: its cab faces back.
    const sign = car === 0 ? 1 : -1;
    fx = (fx / len) * sign;
    fy = (fy / len) * sign;
    fz = (fz / len) * sign;
    poses.push({
      car,
      x: (front.x + back.x) / 2,
      y: (front.y + back.y) / 2,
      z: (front.z + back.z) / 2,
      fx,
      fy,
      fz,
    });
  }
  return poses;
}
