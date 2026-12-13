// The walls at the ends with nothing going on (R1-1b 3.2–3.5), built in Node as the game builds the
// decks (deckArraySteps over a DeckIndex of the whole folder) and probed with rays (Rapier):
// - per end wall, level rays from 0.25 m inside the end face outward, across the road every 0.25 m
//   and from 0.1 m over the road to 0.05 m under the wall's top every 0.25 m: each meets a collider,
//   or (`onRoad`) another deck's road lies just past the face (a child ending across its parent's
//   end); any other is a miss, a gap. A hidden end (no wall, under or on its parent) is rayed alike.
// - per end where the road goes on as another run (3.1 (c)), the widest stretch of its end face with
//   neither a box nor that run's road (≤ PARAPET_WIDTH to pass), listed apart where the deck boxes the
//   face (`onwardsBoxed`) and where it does not, a cut's or a tunnel's section (`onwardsSeen`, not judged).
// - per mouth of the folder's scorecard (an unwritten run hung on a written one), the parent's 壁高欄
//   on that side within ±30 m, and no branch line or ゼブラ there, where no written run shares the
//   parent's surface. One JSON file and one log line; exit 1 on a miss, an open face or a broken mouth.
//   just check-expressway-end-walls <dir> "--report <scorecard>"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import RAPIER from "@dimforge/rapier3d-compat";
import { Vector3 } from "../src/gpu";
import { PARAPET_HEIGHT, PARAPET_WIDTH } from "../src/expressway/assumptions.ts";
import { ST, STATION_STRIDE, type XwChunk } from "../src/expressway/format.ts";
import { ReportSchema } from "../src/expressway/report.ts";
import { LocalFrame } from "../src/geo/frame.ts";
import { log } from "../src/log.ts";
import { CAR_HALF } from "../src/physics/carBody.ts";
import { createDeckBody, deckArraySteps, type GeoToLocal, SLAB } from "../src/world/expresswayDeck.ts";
import { endAhead, rangeOfChunks } from "../src/world/expresswayEnds.ts";
import { DeckIndex } from "../src/world/expresswayMarkings.ts";
import { liftAt, MERGE_MAX_DZ, ringPoint } from "../src/world/expresswayMerge.ts";
import { NEIGHBOUR_REACH_DEG, stationBox } from "../src/world/expresswayBore.ts";
import { readExpresswayFiles } from "./expresswayFiles.ts";

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const dir = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
const files = readExpresswayFiles(dir);
const name = files.dir.split("/").filter(Boolean).pop();
const out = flag("out") ?? `.qa/expressway/end-walls-${name}.json`;
const reportPath = flag("report");

await RAPIER.init();
/** The geoid's offset used by the probes (scripts/expresswaySeams.ts): a constant, enough for local geometry. */
const N = 36.9;
const runs = new Map(files.runs.map((r) => [r.id, { id: r.id, cls: r.cls, start: r.start, end: r.end }]));
const index = new DeckIndex(runs);
for (const c of files.chunks) index.add(c);
const context = { index };
const rangeOf = (run: string) => rangeOfChunks(index.chunksOf(run), STATION_STRIDE);
/** How near a chunk's middle must be to a probe's frame to be built into its world (m). */
const REACH_M = 400;

const midOf = (c: XwChunk) => {
  const m = Math.floor(c.st.length / (2 * STATION_STRIDE)) * STATION_STRIDE;
  return { lon: c.st[m + ST.lon], lat: c.st[m + ST.lat] };
};
const metres = (a: { lon: number; lat: number }, b: { lon: number; lat: number }) =>
  Math.hypot((a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180), (a.lat - b.lat) * 110_574);
type Built = ReturnType<typeof build>;
function build(c: XwChunk, place: GeoToLocal) {
  const steps = deckArraySteps(c, place, false, context);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** A world in a frame at a point with every chunk within REACH_M built, and the builds by id. */
function worldAt(at: { lon: number; lat: number }) {
  const frame = new LocalFrame(at.lat, at.lon, 40);
  const place: GeoToLocal = { frame, ellipsoidal: (_a, _b, h) => h + N };
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const builds = new Map<string, Built>();
  for (const c of files.chunks) {
    const isNear = metres(midOf(c), at) < REACH_M;
    if (!isNear) continue;
    const b = build(c, place);
    builds.set(c.id, b);
    createDeckBody(world, b.collider, b.piers, null);
  }
  world.step();
  return { world, builds, frame };
}
const cast = (world: RAPIER.World, from: Vector3, toward: Vector3, max: number) =>
  world.castRay(new RAPIER.Ray(from, toward), max, true);
/** --raise <m>: the boxes' tops raised by this much in the check alone, to see the check catch them. */
const RAISE_M = Number(flag("raise") ?? 0);

/**
 * Another run's chunk near an end: its world alone, its centre line in plan (from its stations), its
 * carriageway's half width, its build (rings and sides, for where its road reaches), and whether the
 * end shares one surface with its run (DeckIndex.partnersAt: `same`, as the rule leaves it out).
 */
type Other = {
  chunk: XwChunk;
  world: RAPIER.World;
  line: Array<[number, number]>;
  hw: number;
  built: Built;
  isSame: boolean;
  /**
   * Its run's nearest dead end to the end face, along the face's normal (either way), and whether it
   * lies within one car's length (the run ends here, R1-1b 追記 4 D3/D6): null where it has none loaded.
   */
  endM: number | null;
  goesOn: boolean;
};

/** A run's nearest dead end (endAhead: not ahead) to an end face along its normal (m, unsigned), or null. */
function deadEndFrom(run: string, ring: Built["rings"][number], frame: LocalFrame): number | null {
  let best: number | null = null;
  for (const e of ["start", "end"] as const) {
    const answer = endAhead(runs, rangeOf, run, e);
    if (answer.ahead) continue;
    const list = index.chunksOf(run);
    const last = e === "start" ? list.find((c) => c.prev === null) : list.find((c) => c.next === null);
    if (!last) continue;
    const o = e === "start" ? 0 : last.st.length - STATION_STRIDE;
    const at = frame.toLocal(last.st[o + ST.lat], last.st[o + ST.lon], 0);
    const along = Math.abs((at.x - ring.c.x) * ring.t.x + (at.z - ring.c.z) * ring.t.z);
    best = best === null ? along : Math.min(best, along);
  }
  return best;
}

/**
 * The chunks of other runs whose station box comes within NEIGHBOUR_REACH_DEG of an end node, each
 * in a world of its own (to tell what a ray met), with its centre line from its stations in `frame`.
 */
function othersAt(
  builds: Map<string, Built>,
  own: XwChunk,
  at: { lon: number; lat: number },
  frame: LocalFrame,
  partners: readonly string[],
  ring: Built["rings"][number],
) {
  const r = NEIGHBOUR_REACH_DEG;
  const out: Other[] = [];
  for (const [id, x] of builds) {
    const c = files.chunks.find((k) => k.id === id)!;
    if (c.run === own.run) continue;
    const [x0, y0, x1, y1] = stationBox(c);
    const isNear = x1 >= at.lon - r && x0 <= at.lon + r && y1 >= at.lat - r && y0 <= at.lat + r;
    if (!isNear) continue;
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    createDeckBody(world, x.collider, x.piers, null);
    world.step();
    const line: Array<[number, number]> = [];
    for (let i = 0; i < c.st.length; i += STATION_STRIDE) {
      const p = frame.toLocal(c.st[i + ST.lat], c.st[i + ST.lon], 0);
      line.push([p.x, p.z]);
    }
    out.push({
      chunk: c,
      world,
      line,
      hw: (c.lanes * c.laneWidth + c.shoulderL + c.shoulderR) / 2,
      built: x,
      isSame: partners.includes(c.run),
      ...(() => {
        const endM = deadEndFrom(c.run, ring, frame);
        return { endM, goesOn: endM === null || endM > FOLLOW_M };
      })(),
    });
  }
  return out;
}

/** A point's distance in plan from a polyline, and whether it lies alongside it (not past its ends). */
function offLine(line: Array<[number, number]>, x: number, z: number): { d: number; isAlong: boolean } {
  let best = { d: Infinity, isAlong: false };
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, az] = line[i];
    const [bx, bz] = line[i + 1];
    const lx = bx - ax;
    const lz = bz - az;
    const len2 = lx * lx + lz * lz || 1;
    const t = ((x - ax) * lx + (z - az) * lz) / len2;
    const tc = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - (ax + tc * lx), z - (az + tc * lz));
    if (d < best.d) best = { d, isAlong: t >= 0 && t <= 1 };
  }
  return best;
}

/**
 * Whether a point in plan lies over a deck's road as its build reaches (R1-1b 追記 3 C3 (b)): between
 * two of its rings, from the right side's road end to the left's (DeckSide.reach, or the 壁高欄's or
 * 分離壁's inner face where it stands nearer), the two rings' ends taken in proportion along. Why not
 * the stations' half width for a `same` partner: it runs on past the 分離壁 and the seam over this
 * deck, and counts the partner's walls' tops as its road. With it, the built road's height there
 * (the two rings' road points at that u, in proportion): to tell, in the list, a road met from the
 * top of a wall standing over the reach.
 */
function onReach(built: Built, x: number, z: number): { isOn: boolean; roadY: number | null } {
  const face = (d: Built["sides"][number]["left"]) => (d.wall ? Math.min(d.wall.inner, d.reach) : d.reach);
  const ends = built.sides.map((sd) => ({ lo: -face(sd.right), hi: face(sd.left) }));
  for (let i = 0; i + 1 < built.rings.length; i++) {
    const a = built.rings[i];
    const b = built.rings[i + 1];
    const lx = b.c.x - a.c.x;
    const lz = b.c.z - a.c.z;
    const len2 = lx * lx + lz * lz;
    // A seam's ring kept twice (one place, two sections) has no length to be between.
    const isSeam = len2 < 1e-8;
    if (isSeam) continue;
    const tau = ((x - a.c.x) * lx + (z - a.c.z) * lz) / len2;
    const isBetween = tau >= 0 && tau <= 1;
    if (!isBetween) continue;
    const cx = a.c.x + lx * tau;
    const cz = a.c.z + lz * tau;
    const tx = a.t.x + (b.t.x - a.t.x) * tau;
    const tz = a.t.z + (b.t.z - a.t.z) * tau;
    const tl = Math.hypot(tx, tz) || 1;
    // Left of travel is (t.z, −t.x), as ringPoint.
    const u = ((x - cx) * tz - (z - cz) * tx) / tl;
    const lo = ends[i].lo + (ends[i + 1].lo - ends[i].lo) * tau;
    const hi = ends[i].hi + (ends[i + 1].hi - ends[i].hi) * tau;
    const isOn = u >= lo && u <= hi;
    if (!isOn) continue;
    const ya = ringPoint(a, u, liftAt(a, u, false)).y;
    const yb = ringPoint(b, u, liftAt(b, u, false)).y;
    return { isOn, roadY: ya + (yb - ya) * tau };
  }
  return { isOn: false, roadY: null };
}

/**
 * Whether a point in plan lies in one of a deck's own end walls (its boxes, PARAPET_WIDTH back from
 * its end face, lo..hi across): where two runs end on each other, a ray down meets the other's end
 * wall first, over its road's reach, and that is a wall, not its road.
 */
function inEndWall(built: Built, x: number, z: number): boolean {
  for (const w of built.endWalls) {
    const ring = built.rings[w.end === "start" ? 0 : built.rings.length - 1];
    const back = w.end === "start" ? 1 : -1;
    const along = back * ((x - ring.c.x) * ring.t.x + (z - ring.c.z) * ring.t.z);
    const u = (x - ring.c.x) * ring.t.z - (z - ring.c.z) * ring.t.x;
    const isInDepth = along >= -1e-3 && along <= PARAPET_WIDTH.value + 1e-3;
    const isAcross = w.boxes.some((b) => u >= b.lo - 1e-3 && u <= b.hi + 1e-3);
    if (isInDepth && isAcross) return true;
  }
  return false;
}

/**
 * What a ray met on another run's chunk, by where in plan (its stations) and how high, at `d` back
 * from the end face, with the reads of "its road" side by side (R1-1b 追記 3 C3): `onReach` over its
 * built road's reach (b), `level` within MERGE_MAX_DZ of this road (c). `same`: the end shares one
 * surface with that run (DeckIndex.partnersAt), and its road is read by (b); any other by its
 * stations' half width (追記 2 B3).
 */
type Touch = {
  run: string;
  chunk: string;
  u: number;
  d: number;
  kind: "road" | "underside" | "parapet" | "retaining" | "girder" | "other";
  dyM: number;
  /** The box's top over the face's underside (face − SLAB): over 0, it stands into that slab. */
  overM: number;
  /** The face over that run's built road there (on its reach), or null off its reach. */
  overRoadM: number | null;
  same: boolean;
  onReach: boolean;
  level: boolean;
  /** The point lies in that run's own end wall (inEndWall), its box met from above or from within. */
  inEndWall: boolean;
};

/**
 * Where an end wall's boxes stand on another run's carriageway (R1-1b 追記 2 B3): down from each box's
 * top (+ `raise`) every 0.25 m across, at the face, the middle and the back of the box, in each other
 * chunk's world alone, the first face met down to MERGE_MAX_DZ under this road. A face met on that
 * chunk's road is where the box stands on it (or in its slab), by `top − face` (`pokeM`): for a run
 * the end shares one surface with (`same`), over its road as its build reaches (追記 3 C3 (b)); for
 * any other, within its carriageway half width of its centre line (from its stations, not the rule's
 * strip). Faces met elsewhere are its 壁高欄 (within PARAPET_WIDTH past the carriageway), its
 * retaining wall or girder, or other: listed, not counted. Set beside it, not judged (C3 (c)):
 * `levelM`, the same over any face met within MERGE_MAX_DZ of this road, and `offWallM`, pokeM
 * without the faces inside the other's own end wall (inEndWall: a read proposed, not the line). The
 * check is the physical slab, not the rule's function.
 */
function pokeOf(
  others: readonly Other[],
  ring: Built["rings"][number],
  end: "start" | "end",
  box: { lo: number; hi: number; top: number },
  raise: number,
): { pokeM: number; rawM: number; levelM: number; offWallM: number; touches: Touch[]; deep: Touch[] } {
  const back = end === "start" ? 1 : -1;
  const top = box.top + raise;
  let pokeM = -Infinity;
  let rawM = -Infinity;
  const deep: Touch[] = [];
  let levelM = -Infinity;
  let offWallM = -Infinity;
  const touches: Touch[] = [];
  for (const u of acrossOf(box.lo, box.hi))
    for (const d of [0.02, PARAPET_WIDTH.value / 2, PARAPET_WIDTH.value - 0.02]) {
      const road = ringPoint(ring, u, liftAt(ring, u, false)).addScaledVector(ring.t, back * d);
      const from = road.clone().setY(top - 0.001);
      // Down to this road − SLAB (追記 4 D6: a road within this slab's thickness, 756785283 at
      // 203832847:start's back at −0.152 m); the faces met under − MERGE_MAX_DZ are listed apart.
      const reach = from.y - (road.y - SLAB);
      for (const o of others) {
        const hit = cast(o.world, from, new Vector3(0, -1, 0), reach);
        if (!hit) continue;
        const y = from.y - hit.timeOfImpact;
        const isDeep = y < road.y - MERGE_MAX_DZ;
        if (isDeep) {
          const reachedDeep = onReach(o.built, from.x, from.z);
          const overDeep = top - (y - SLAB);
          deep.push(
            touchAt(
              o,
              u,
              d,
              "road",
              y,
              road.y,
              overDeep,
              reachedDeep,
              false,
              inEndWall(o.built, from.x, from.z),
            ),
          );
          continue;
        }
        const off = offLine(o.line, from.x, from.z);
        const reached = onReach(o.built, from.x, from.z);
        const isLevel = Math.abs(y - road.y) <= MERGE_MAX_DZ;
        // A `same` partner's road is where its build reaches (追記 3 C3 (b)); any other's, its
        // stations' carriageway half width (追記 2 B3).
        const isRoad = o.isSame ? reached.isOn : off.isAlong && off.d <= o.hw;
        const kind: Touch["kind"] = isRoad
          ? "road"
          : off.d <= o.hw + PARAPET_WIDTH.value
            ? "parapet"
            : o.chunk.structure === "embankment" || o.chunk.structure === "cut"
              ? "retaining"
              : o.chunk.structure === "viaduct"
                ? "girder"
                : "other";
        // The faces a car meets are the road and the 壁高欄 (the slab's bottom is not solid): a road met is
        // that deck's top, its underside SLAB under it.
        const overM = top - (y - SLAB);
        const isEndWall = inEndWall(o.built, from.x, from.z);
        // The line (追記 4 D6): the road of a run going on past the end; any run's road, raw (b), beside it.
        if (isRoad) rawM = Math.max(rawM, overM);
        if (isRoad && o.goesOn) pokeM = Math.max(pokeM, overM);
        if (isRoad && !isEndWall) offWallM = Math.max(offWallM, overM);
        if (isLevel) levelM = Math.max(levelM, overM);
        touches.push(touchAt(o, u, d, kind, y, road.y, overM, reached, isLevel, isEndWall));
      }
      // And up from 5 cm over this road to SLAB over the top: the road of a deck over the end, met
      // from below (its slab's bottom is not solid), its underside SLAB under it. Why both: a ray
      // down from a top inside another deck's slab meets nothing (--raise 0.1 under 24402125).
      const low = road.clone().setY(road.y + 0.05);
      for (const o of others) {
        const hit = cast(o.world, low, new Vector3(0, 1, 0), top + SLAB - low.y);
        if (!hit) continue;
        const y = low.y + hit.timeOfImpact;
        const off = offLine(o.line, low.x, low.z);
        const reached = onReach(o.built, low.x, low.z);
        const isLevel = Math.abs(y - road.y) <= MERGE_MAX_DZ;
        const isUnderRoad = o.isSame ? reached.isOn : off.isAlong && off.d <= o.hw;
        const overM = top - (y - SLAB);
        if (isLevel) levelM = Math.max(levelM, overM);
        if (!isUnderRoad) continue;
        // A ray up from inside the other's end wall meets that box's top from within.
        const isEndWall = inEndWall(o.built, low.x, low.z);
        rawM = Math.max(rawM, overM);
        if (o.goesOn) pokeM = Math.max(pokeM, overM);
        if (!isEndWall) offWallM = Math.max(offWallM, overM);
        touches.push(touchAt(o, u, d, "underside", y, road.y, overM, reached, isLevel, isEndWall));
      }
    }
  return { pokeM, rawM, levelM, offWallM, touches, deep };
}

/** Metres to the millimetre. */
const mm = (v: number) => Math.round(v * 1000) / 1000;
/** A maximum to the millimetre, or null where nothing was met. */
const r3 = (v: number) => (Number.isFinite(v) ? mm(v) : null);

/** One touch at a face met at `y` over this road at `roadY`, rounded for the list. */
function touchAt(
  o: Other,
  u: number,
  d: number,
  kind: Touch["kind"],
  y: number,
  roadY: number,
  overM: number,
  reached: { isOn: boolean; roadY: number | null },
  isLevel: boolean,
  isEndWall: boolean,
): Touch {
  return {
    run: o.chunk.run,
    chunk: o.chunk.id,
    u: Math.round(u * 100) / 100,
    d,
    kind,
    dyM: mm(y - roadY),
    overM: mm(overM),
    overRoadM: reached.roadY === null ? null : mm(y - reached.roadY),
    same: o.isSame,
    onReach: reached.isOn,
    level: isLevel,
    inEndWall: isEndWall,
  };
}

/** A wall's touches of one run and kind: across where, how high over this road, how many points, how many on its reach (b) and level (c). */
type TouchGroup = {
  run: string;
  kind: string;
  same: boolean;
  uFrom: number;
  uTo: number;
  dyMin: number;
  dyMax: number;
  points: number;
  onReach: number;
  level: number;
};

/** The touches of a wall summed by the run and kind met. */
function touchesOf(list: Touch[]): TouchGroup[] {
  const by = new Map<string, TouchGroup>();
  for (const t of list) {
    const key = `${t.run}|${t.kind}`;
    const g = by.get(key) ?? {
      run: t.run,
      kind: t.kind,
      same: t.same,
      uFrom: t.u,
      uTo: t.u,
      dyMin: t.dyM,
      dyMax: t.dyM,
      points: 0,
      onReach: 0,
      level: 0,
    };
    g.uFrom = Math.min(g.uFrom, t.u);
    g.uTo = Math.max(g.uTo, t.u);
    g.dyMin = Math.min(g.dyMin, t.dyM);
    g.dyMax = Math.max(g.dyMax, t.dyM);
    g.points++;
    if (t.onReach) g.onReach++;
    if (t.level) g.level++;
    by.set(key, g);
  }
  return [...by.values()];
}

/**
 * The points where the reads of a `same` partner's road part (R1-1b 追記 3 C3: (b) on its reach and
 * (c) level with this road, one but not the other), and every point counted as standing on a road,
 * each with where (u across, d back from the face) and how high: for the one-by-one list.
 */
const pointsOf = (list: Touch[]) =>
  list.filter(
    (t) => (t.same && t.onReach !== t.level) || t.kind === "road" || t.kind === "underside" || t.inEndWall,
  );

const endChunks = files.chunks.filter((c) => c.prev === null || c.next === null);
type WallRow = {
  chunk: string;
  end: "start" | "end";
  widthM: number;
  heightM: number;
  loweredM: number;
  noneM: number;
  /** The width left to roads going on past the end, those runs, and the largest height between the roads (追記 4 D3). */
  yieldedM: number;
  yieldTo: string[];
  yieldPastDzM: number;
  yieldFootDzM: number;
  boxes: number;
  pokeM: number | null;
  /** The same over any face level with this road (追記 3 C3 (c)): set beside pokeM, not judged. */
  levelM: number | null;
  /** pokeM without the faces inside the other's own end wall (proposed, not judged). */
  offWallM: number | null;
  /** Raw (b): pokeM over any run's road, the ones ending here too (追記 4 D6: the line before). */
  rawM: number | null;
  /** Faces met under this road − MERGE_MAX_DZ, down to − SLAB (追記 4 D6), listed apart. */
  deep: Touch[];
  uncounted: Array<{ run: string; same: boolean; endM: number | null }>;
  others: string[];
  /** The runs the end shares one surface with (DeckIndex.partnersAt at the end node). */
  same: string[];
  touches: TouchGroup[];
  points: Touch[];
  structure: string;
  rays: number;
  misses: number;
  onRoad: number;
  /** The widest gap in the wall with no road past the face (a stretch given way under the foot alone), open. */
  openM: number;
};
const walls: WallRow[] = [];
const skips: Array<{
  chunk: string;
  end: string;
  reason: string;
  parent: string | null;
  misses: number;
  rays: number;
  onRoad: number;
}> = [];
const onwards: Array<{
  chunk: string;
  end: string;
  kind: string;
  via: string;
  uncoveredM: number;
  pattern: string;
}> = [];
const STEP = 0.25;
/**
 * Places across `lo..hi` about STEP apart, each the middle of its share; one at least. Why not from
 * `lo + STEP / 2` on: a box narrower than STEP (a wall cut every OPEN_SAMPLE_M under another deck) had none.
 */
function acrossOf(lo: number, hi: number): number[] {
  const n = Math.max(1, Math.round((hi - lo) / STEP));
  return Array.from({ length: n }, (_, i) => lo + ((i + 0.5) * (hi - lo)) / n);
}

/** How far a road met past an end face is followed for the wall that closes it (R1-1b 追記 4 D6): one car's length. */
// --follow <m>: a longer follow in the check alone, to see a road given way end at its wall (追記 5 E4).
const FOLLOW_M = Number(flag("follow") ?? 2 * CAR_HALF.z);

/**
 * Whether the road met past an end face (at `road`, outward along `toward`) is closed or runs on
 * (R1-1b 追記 4 D6 網 1): a level ray out to FOLLOW_M meets what stands there (the other
 * run's end wall, any wall), and down-rays every STEP from 0.3 m out to that, or to FOLLOW_M, find a
 * road within 0.3 m of the last one each time. A road that breaks before the ray meets anything is
 * open (a miss); one met through to its wall, or going on past FOLLOW_M, is not. Why not the road
 * just past the face alone (the first check): it passed a road that ended a little further on with
 * no wall (110def4: 45392984:2 end and 806097479:0 end gave way to roads 12.3 m and 3.8 m up).
 */
function isRoadClosed(world: RAPIER.World, road: Vector3, toward: Vector3): boolean {
  // Level at 0.5 m over this road from 0.25 m inside the face, as the onward check: a wall lower than
  // the ray that missed (a 壁高欄 under an end wall's top) still closes the road. Why not the missed
  // ray's own height: over 224864769:end's wall it passed the ones above that wall and read the
  // child's road there as open.
  const from = road
    .clone()
    .setY(road.y + 0.5)
    .addScaledVector(toward, -0.25);
  const hit = cast(world, from, toward, FOLLOW_M + 0.25);
  const until = hit === null ? FOLLOW_M : hit.timeOfImpact - 0.25;
  let last = road.y;
  for (let x = 0.3; x <= until + 1e-9; x += STEP) {
    const above = road
      .clone()
      .addScaledVector(toward, x)
      .setY(last + 0.6);
    const below = cast(world, above, new Vector3(0, -1, 0), 1.2);
    const y = below === null ? null : above.y - below.timeOfImpact;
    const isOn = y !== null && Math.abs(y - last) < 0.3;
    if (!isOn) return false;
    last = y!;
  }
  return true;
}

/**
 * Level rays at a run's end ring towards its end face over `lo..hi`, from 0.1 m over the road to
 * `top − 0.05`. A ray meeting nothing where another deck's road lies past the face at this one's
 * height follows that road (isRoadClosed): `onRoad` where it is closed or goes on, a miss where it
 * breaks open. `open` (no ray met anything and no road lies past the face) is told apart for the
 * stretches with no box (an end wall's gaps, 追記 4 D6: open up to PARAPET_WIDTH).
 */
function rayFace(world: RAPIER.World, b: Built, end: "start" | "end", lo: number, hi: number, top: number) {
  const k = end === "start" ? 0 : b.rings.length - 1;
  const ring = b.rings[k];
  const outward = end === "start" ? -1 : 1;
  const toward = ring.t.clone().multiplyScalar(outward);
  let rays = 0;
  let misses = 0;
  let onRoad = 0;
  let open = 0;
  for (const u of acrossOf(lo, hi)) {
    const road = ringPoint(ring, u, liftAt(ring, u, false));
    // Where another deck's road lies just past the face at this one's height (a child ending across
    // its parent's end, 224864773:end), the car rolls on onto it: followed to what closes it.
    const past = road
      .clone()
      .addScaledVector(ring.t, outward * 0.3)
      .setY(road.y + 0.6);
    const below = cast(world, past, new Vector3(0, -1, 0), 1.2);
    const isRoadPast = below !== null && Math.abs(past.y - below.timeOfImpact - road.y) < 0.3;
    for (let y = road.y + 0.1; y <= top - 0.05 + 1e-9; y += STEP) {
      const from = ringPoint(ring, u, y - ring.c.y).addScaledVector(ring.t, -outward * 0.25);
      rays++;
      const isHit = cast(world, from, toward, 0.6) !== null;
      if (isHit) continue;
      const isFollowed = isRoadPast && isRoadClosed(world, road, toward);
      if (isFollowed) onRoad++;
      else if (isRoadPast) misses++;
      else open++;
    }
  }
  return { rays, misses, onRoad, open };
}

/** The stretches of `lo..hi` no box covers (an end wall's gaps: given way, or left to a parent). */
function gapsOf(lo: number, hi: number, boxes: ReadonlyArray<{ lo: number; hi: number }>) {
  const out: Array<{ lo: number; hi: number }> = [];
  let at = lo;
  for (const x of [...boxes].toSorted((a, b) => a.lo - b.lo)) {
    if (x.lo > at + 1e-6) out.push({ lo: at, hi: x.lo });
    at = Math.max(at, x.hi);
  }
  if (hi > at + 1e-6) out.push({ lo: at, hi });
  return out;
}

for (const c of endChunks) {
  const at =
    c.prev === null
      ? { lon: c.st[1], lat: c.st[2] }
      : { lon: c.st[c.st.length - 6], lat: c.st[c.st.length - 5] };
  const sidesToCheck = (["start", "end"] as const).filter((e) =>
    e === "start" ? c.prev === null : c.next === null,
  );
  const answers = sidesToCheck.map((e) => ({ end: e, a: endAhead(runs, rangeOf, c.run, e) }));
  const isInteresting = answers.some(({ a }) => !a.ahead || a.why === "onward");
  if (!isInteresting) continue;
  const { world, builds, frame } = worldAt(at);
  const b = builds.get(c.id)!;
  for (const w of b.endWalls) {
    const k = w.end === "start" ? 0 : b.rings.length - 1;
    const ring = b.rings[k];
    // The other runs' chunks round this end's node, each alone, for what the wall stands on (R1-1b
    // 追記 2). Why the node and not `at`: a one-chunk run holds both ends, and `at` is its start.
    const node = w.end === "start" ? 0 : c.st.length - STATION_STRIDE;
    // The runs it shares one surface with there, asked as the rule asks (expresswayDeck.ts decksOver).
    const same = index.partnersAt(c, c.st[node + ST.s]);
    const others = othersAt(
      builds,
      c,
      { lon: c.st[node + ST.lon], lat: c.st[node + ST.lat] },
      frame,
      same,
      ring,
    );
    // Over each box, up to its own top (read from the box built, not from heightM: a box under
    // another deck stops at that deck's underside).
    let rays = 0;
    let misses = 0;
    let onRoad = 0;
    let pokeM = -Infinity;
    let levelM = -Infinity;
    let offWallM = -Infinity;
    let rawM = -Infinity;
    const touches: Touch[] = [];
    const deep: Touch[] = [];
    // The whole face, the box's stretches and the gaps between (追記 5 E2: the first check rayed
    // the boxes alone and never looked at a stretch given way). In a box rays meet the box; in a gap
    // they pass only over a road going on and closed (isRoadClosed); a gap with no road past it is
    // open, counted a miss where wider than PARAPET_WIDTH.
    const sd = b.sides[k];
    const faceLo = -(sd.right.wall ? sd.right.wall.inner : sd.right.reach);
    const faceHi = sd.left.wall ? sd.left.wall.inner : sd.left.reach;
    const highest = w.boxes.reduce((m, x) => Math.max(m, x.top), -Infinity);
    let openM = 0;
    for (const gap of gapsOf(faceLo, faceHi, w.boxes)) {
      const gapTop = Number.isFinite(highest) ? highest : ringPoint(ring, 0, PARAPET_HEIGHT.value).y;
      const r = rayFace(world, b, w.end, gap.lo, gap.hi, gapTop);
      rays += r.rays;
      misses += r.misses;
      onRoad += r.onRoad;
      const isOpen = r.open > 0;
      if (isOpen) openM = Math.max(openM, gap.hi - gap.lo);
      const isTooWide = isOpen && gap.hi - gap.lo > PARAPET_WIDTH.value + 1e-9;
      if (isTooWide) misses += r.open;
    }
    for (const box of w.boxes) {
      const r = rayFace(world, b, w.end, box.lo, box.hi, box.top);
      rays += r.rays;
      misses += r.misses + r.open;
      onRoad += r.onRoad;
      const poke = pokeOf(others, ring, w.end, box, RAISE_M);
      pokeM = Math.max(pokeM, poke.pokeM);
      levelM = Math.max(levelM, poke.levelM);
      offWallM = Math.max(offWallM, poke.offWallM);
      rawM = Math.max(rawM, poke.rawM);
      touches.push(...poke.touches);
      deep.push(...poke.deep);
    }

    walls.push({
      chunk: c.id,
      end: w.end,
      widthM: w.widthM,
      heightM: w.heightM,
      loweredM: w.loweredM,
      noneM: w.noneM,
      yieldedM: w.yieldedM,
      yieldTo: w.yieldTo,
      yieldPastDzM: w.yieldPastDzM,
      yieldFootDzM: w.yieldFootDzM,
      boxes: w.boxes.length,
      pokeM: r3(pokeM),
      levelM: r3(levelM),
      offWallM: r3(offWallM),
      rawM: r3(rawM),
      deep,
      // The runs whose road a box stands on and the line does not count (they end here), each with
      // how far its dead end lies from the face (追記 4 D6: kept, not dropped in silence).
      uncounted: [
        ...new Map(
          others
            .filter(
              (x) =>
                !x.goesOn &&
                touches.some((t) => t.chunk === x.chunk.id && (t.kind === "road" || t.kind === "underside")),
            )
            .map((x) => [
              x.chunk.run,
              { run: x.chunk.run, same: x.isSame, endM: x.endM === null ? null : mm(x.endM) },
            ]),
        ).values(),
      ],
      touches: touchesOf(touches),
      points: pointsOf(touches),
      others: others.map((x) => x.chunk.id),
      same,
      structure: c.structure,
      rays,
      misses,
      onRoad,
      openM: Math.round(openM * 1000) / 1000,
    });
    for (const x of others) x.world.free();
  }
  for (const s of b.endSkips) {
    const a = endAhead(runs, rangeOf, c.run, s.end);
    // A hidden end: rays over the child's own road at its end ring meet the parent's wall or deck.
    const k = s.end === "start" ? 0 : b.rings.length - 1;
    const sd = b.sides[k];
    const lo = -(sd.right.wall ? sd.right.wall.inner : sd.right.reach);
    const hi = sd.left.wall ? sd.left.wall.inner : sd.left.reach;
    const r = rayFace(
      world,
      b,
      s.end,
      lo,
      hi,
      ringPoint(b.rings[k], 0, liftAt(b.rings[k], 0, false)).y + 1.1,
    );
    // A hidden end has no gap to leave open: a ray meeting nothing there is a miss.
    skips.push({
      chunk: c.id,
      end: s.end,
      reason: s.reason,
      parent: a.via ?? null,
      rays: r.rays,
      misses: r.misses + r.open,
      onRoad: r.onRoad,
    });
  }
  for (const { end, a } of answers) {
    if (!(a.ahead && a.why === "onward")) continue;
    // The end face across its whole width: covered by a box (a level ray meets it) or by the onward
    // run's road (a ray down 0.3 m past the face meets a road within 0.3 m of this one's).
    const k = end === "start" ? 0 : b.rings.length - 1;
    const ring = b.rings[k];
    const outDir = end === "start" ? -1 : 1;
    const half = (c.lanes * c.laneWidth + c.shoulderL + c.shoulderR) / 2;
    let run = 0;
    let worst = 0;
    // Right to left, one letter a 0.25 m: B a box (or wall), R the onward run's road, . neither.
    let pattern = "";
    for (let u = -half + STEP / 2; u < half; u += STEP) {
      const road = ringPoint(ring, u, liftAt(ring, u, false));
      const level = road
        .clone()
        .setY(road.y + 0.5)
        .addScaledVector(ring.t, -outDir * 1.0);
      const isBox = cast(world, level, ring.t.clone().multiplyScalar(outDir), 1.6) !== null;
      const above = road
        .clone()
        .addScaledVector(ring.t, outDir * 0.3)
        .setY(road.y + 0.6);
      const hit = cast(world, above, new Vector3(0, -1, 0), 1.2);
      const isRoad = hit !== null && Math.abs(above.y - hit.timeOfImpact - road.y) < 0.3;
      const isCovered = isBox || isRoad;
      pattern += isBox ? "B" : isRoad ? "R" : ".";
      run = isCovered ? 0 : run + STEP;
      worst = Math.max(worst, run);
    }
    onwards.push({
      chunk: c.id,
      end,
      kind: runs.get(c.run)![end].kind,
      via: a.via!,
      uncoveredM: worst,
      pattern,
    });
  }
  world.free();
}

// The mouths of the folder's scorecard: the parent's wall on the child's side within ±30 m, no branch
// line nor ゼブラ painted there.
const mouths: Array<{
  run: string;
  s: number;
  child: string;
  side: string;
  wallMissingRings: number;
  sharedRings: number;
  branchLines: number;
  zebras: number;
}> = [];
if (reportPath) {
  const report = ReportSchema.parse(JSON.parse(readFileSync(reportPath, "utf8")));
  for (const m of report.ends?.mouths ?? []) {
    const chunks = index.chunksOf(m.run).filter((c) => {
      const s0 = c.st[0];
      const s1 = c.st[c.st.length - STATION_STRIDE];
      return s1 >= m.s - 30 && s0 <= m.s + 30;
    });
    if (chunks.length === 0 || !m.side) continue;
    const { world, builds } = worldAt(midOf(chunks[0]));
    let wallMissingRings = 0;
    let sharedRings = 0;
    let branchLines = 0;
    let zebras = 0;
    const sideKey = m.side;
    for (const c of chunks) {
      const b = builds.get(c.id);
      if (!b) continue;
      // A written run sharing the parent's surface there (a 分合流 of its own, 32404414 beside
      // 45661183 at 11842 m) drops the wall and paints its ゼブラ: not the mouth's doing. Asked as
      // the merge asks (DeckIndex.partnersAt, with its padding).
      const isSharedAt = (s: number) =>
        index.partnersAt(c, s).some((other) => other !== m.child && runs.has(other));
      b.rings.forEach((r, i) => {
        const isNear = Math.abs(r.frame.s - m.s) <= 30;
        if (!isNear || b.sides[i][sideKey].wall !== null) return;
        if (isSharedAt(r.frame.s)) sharedRings++;
        else wallMissingRings++;
      });
      branchLines += b.marks.lines.filter(
        (l) =>
          l.kind === "branch" &&
          l.to >= m.s - 30 &&
          l.from <= m.s + 30 &&
          !isSharedAt(l.from) &&
          !isSharedAt(l.to),
      ).length;
      zebras += b.marks.zebras.filter(
        (z) => z.s.some((s) => Math.abs(s - m.s) <= 30) && !z.s.some((s) => isSharedAt(s)),
      ).length;
    }
    world.free();
    mouths.push({
      run: m.run,
      s: m.s,
      child: m.child,
      side: sideKey,
      wallMissingRings,
      sharedRings,
      branchLines,
      zebras,
    });
  }
}

// The ends where the deck boxes the face (expresswayDeck.ts widthSteps: not in a cut's or a tunnel's
// section, whose bore it leaves out) and those only looked at here (5170834:end, a seam in a cut: its
// width step is the run's own, as on main).
const isBored = (chunk: string) => {
  const c = files.chunks.find((x) => x.id === chunk);
  return c?.structure === "cut" || c?.structure === "tunnel";
};
const onwardsBoxed = onwards.filter((o) => !isBored(o.chunk));
const onwardsSeen = onwards.filter((o) => isBored(o.chunk));
const result = {
  dir: files.dir,
  walls,
  skips,
  onwardsBoxed,
  onwardsSeen,
  mouths,
  summary: {
    walls: walls.length,
    wallMisses: walls.reduce((n, w) => n + w.misses, 0),
    // R1-1b 追記 4 D6: walls standing on the road of a run going on past the end (the line), and
    // raw (b), any run's road (the line before), beside it.
    poking: walls.filter((w) => w.pokeM !== null && w.pokeM > 1e-3).length,
    pokingRaw: walls.filter((w) => w.rawM !== null && w.rawM > 1e-3).length,
    deepPoints: walls.reduce((n, w) => n + w.deep.length, 0),
    uncountedFarthestEndM: walls.reduce((m, w) => Math.max(m, ...w.uncounted.map((x) => x.endM ?? 0)), 0),
    openM: walls.reduce((m, w) => Math.max(m, w.openM), 0),
    // 追記 3 C3: the same counted over faces level with this road (c), and the walls where (b) and
    // (c) part on a `same` partner: set beside, not judged.
    pokingLevel: walls.filter((w) => w.levelM !== null && w.levelM > 1e-3).length,
    readsPart: walls.filter((w) => w.points.some((t) => t.same && t.onReach !== t.level)).length,
    pokingOffEndWalls: walls.filter((w) => w.offWallM !== null && w.offWallM > 1e-3).length,
    lowered: walls.filter((w) => w.loweredM > 0 || w.noneM > 0).length,
    covered: skips.filter((s) => s.reason === "covered").length,
    hidden: skips.filter((s) => s.reason === "hidden").length,
    tunnel: skips.filter((s) => s.reason === "tunnel").length,
    hiddenMisses: skips.reduce((n, s) => n + s.misses, 0),
    onwardsBoxed: onwardsBoxed.length,
    onwardsSeen: onwardsSeen.length,
    onwardOverWidth: onwardsBoxed.filter((o) => o.uncoveredM > PARAPET_WIDTH.value + 1e-9).length,
    mouths: mouths.length,
    mouthsBroken: mouths.filter((m) => m.wallMissingRings > 0 || m.branchLines > 0 || m.zebras > 0).length,
  },
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(result, null, 1) + "\n");
log("expressway_end_walls_probed", { dir: files.dir, out, ...result.summary });
const isFailed =
  result.summary.poking > 0 ||
  result.summary.wallMisses > 0 ||
  result.summary.hiddenMisses > 0 ||
  result.summary.onwardOverWidth > 0 ||
  result.summary.mouthsBroken > 0 ||
  result.summary.tunnel > 0;
process.exitCode = isFailed ? 1 : 0;
