import RAPIER from "@dimforge/rapier3d-compat";
import { Vector3 } from "../src/gpu";
import { PARAPET_HEIGHT, PARAPET_WIDTH } from "../src/expressway/assumptions.ts";
import { STATION_STRIDE, type XwChunk, type XwTileRun } from "../src/expressway/format.ts";
import { carriagewayWidth } from "../src/expressway/section.ts";
import { frameAt } from "../src/expressway/profile.ts";
import { LocalFrame } from "../src/geo/frame.ts";
import { boreWallBand } from "../src/world/expresswayBore.ts";
import { createDeckBody, deckArraySteps } from "../src/world/expresswayDeck.ts";
import { DeckIndex, MERGE_PAD_M, type RingSides, roleOf } from "../src/world/expresswayMarkings.ts";
import {
  type Divider,
  type DividerJog,
  MERGE_MAX_DZ,
  type NoseStep,
  seamWeight,
} from "../src/world/expresswayMerge.ts";
import { type PairPoint, pairPoints, type Project } from "./expresswayPairs.ts";

/**
 * The merged decks of a data folder probed by rays where the chunks alone say the seams and the
 * let-go points are (expresswayPairs.ts): for the data tests (tests/expresswayDrive.test.ts,
 * tests/expresswayLedger.test.ts) and the ledger tool (scripts/expresswayLedger.ts), which count the
 * seam cases from them. Needs RAPIER.init().
 */

const N = 36.9;

/**
 * Frames the probes run in, each over the chunks nearest to it: the colliders are float32, and
 * 4 km from a frame's origin a vertex rounds by ~0.25 mm, enough to read a millimetre step where
 * the data has none. Every chunk is probed in its nearest frame; each frame's world holds every
 * chunk within WORLD_REACH_M (so a pair's master is always there). The frames are the centres of
 * the tiles that hold chunks (P2.7-4: before, three points written by hand for the test section).
 */
const WORLD_REACH_M = 3000;

export type ProbeFrame = { lat: number; lon: number };

/** The centre of a z<zoom> tile <x>-<y>. */
export function tileCentre(key: string, zoom: number): ProbeFrame {
  const [x, y] = key.split("-").map(Number);
  const n = 2 ** zoom;
  const lon = ((x + 0.5) / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI;
  return { lat, lon };
}

/** The probe frames of a folder: the centres of its tiles that hold chunks, in key order. */
export function framesOf(
  tiles: ReadonlyMap<string, { chunks: readonly XwChunk[] }>,
  zoom: number,
): ProbeFrame[] {
  return [...tiles]
    .filter(([, t]) => t.chunks.length > 0)
    .map(([key]) => key)
    .sort()
    .map((key) => tileCentre(key, zoom));
}

export type SeamProbe = {
  chunk: string;
  with: string;
  s: number;
  dz: number;
  step: number | null;
  expected: number;
  inside: number | null;
};
export type LetGo = { chunk: string; with: string; s: number; alongStep: number | null };
/** The 分離壁 a chunk builds (expresswayMerge.ts dividersOf), with the chunk. */
export type ChunkDivider = Divider & { chunk: string };
/** A nose step a chunk builds (expresswayMerge.ts dividersOf), with the chunk. */
export type ChunkNoseStep = NoseStep & { chunk: string };
/** Where a chunk's 分離壁 starts or ends (expresswayMerge.ts dividerJogs), with the chunk. */
export type ChunkJog = DividerJog & { chunk: string };
/**
 * A drop with no wall at its edge (A1, test 22): the higher deck of a pair that has let go, its lanes
 * apart and the slabs overlapping by a wall's width, where a level ray from its lanes towards the other
 * deck, half the wall's due height over its road, meets nothing within the gap.
 */
export type BareDrop = { chunk: string; with: string; s: number; dzM: number; gapM: number };

/**
 * The tunnels' and cuts' openings as built (S7-4a, expresswayMerge.ts openBore), over the chunks
 * probed in their own frames: the opened stretches (per chunk, other run and side) with their tip
 * past the data's stretch, the other runs with no chunk (N1) and the stretches whose data side is the
 * other one (both left walled), and `wallHits`: level rays every metre along each opened stretch,
 * where the rings either side are both open on that side (no 分離壁, not walled again), 0.5 m over
 * the road from 1 m inside the carriageway's edge towards the opened side, that meet a face of the
 * chunk's own within the wall band (boreWallBand) past that edge (0: no wall of its own stands in an
 * opening; the other deck's far walls stand where the merge leaves them).
 */
export type BoreProbe = {
  opened: Array<{
    chunk: string;
    with: string;
    side: "left" | "right";
    s0: number;
    s1: number;
    tipM: number;
  }>;
  noPartner: Array<{ chunk: string; with: string }>;
  sideMismatch: Array<{ chunk: string; with: string; side: "left" | "right"; s0: number; s1: number }>;
  wallRays: number;
  wallHits: number;
};

/**
 * Every chunk merged (the DeckIndex always over all of them), and the probes of every seam and
 * let-go point, each in its nearest frame.
 */
export function probeGenerated(
  chunks: readonly XwChunk[],
  tileRuns: readonly XwTileRun[],
  frames: readonly ProbeFrame[],
): {
  seams: SeamProbe[];
  cuts: LetGo[];
  dividers: ChunkDivider[];
  steps: ChunkNoseStep[];
  jogs: ChunkJog[];
  bare: BareDrop[];
  bore: BoreProbe;
  worlds: RAPIER.World[];
} {
  const runs = new Map(tileRuns.map((r) => [r.id, r]));
  const index = new DeckIndex(runs);
  for (const c of chunks) index.add(c);
  const distanceTo = (c: XwChunk, a: ProbeFrame) => {
    const m = Math.floor(c.st.length / (2 * STATION_STRIDE)) * STATION_STRIDE;
    const kx = 111_320 * Math.cos((a.lat * Math.PI) / 180);
    return Math.hypot((c.st[m + 1] - a.lon) * kx, (c.st[m + 2] - a.lat) * 110_574);
  };
  const nearest = (c: XwChunk) =>
    frames.reduce((best, a, i) => (distanceTo(c, a) < distanceTo(c, frames[best]) ? i : best), 0);
  const seams: SeamProbe[] = [];
  const cuts: LetGo[] = [];
  const dividers: ChunkDivider[] = [];
  const steps: ChunkNoseStep[] = [];
  const jogs: ChunkJog[] = [];
  const bare: BareDrop[] = [];
  const bore: BoreProbe = { opened: [], noPartner: [], sideMismatch: [], wallRays: 0, wallHits: 0 };
  const worlds: RAPIER.World[] = [];
  frames.forEach((area, k) => {
    const own = new Set(chunks.filter((c) => nearest(c) === k).map((c) => c.id));
    const hasOwn = own.size > 0;
    if (!hasOwn) return;
    const frame = new LocalFrame(area.lat, area.lon, 40);
    const near = chunks.filter((c) => distanceTo(c, area) < WORLD_REACH_M);
    const res = probeIn(frame, near, own, runs, index);
    seams.push(...res.seams);
    cuts.push(...res.cuts);
    dividers.push(...res.dividers);
    steps.push(...res.steps);
    jogs.push(...res.jogs);
    bare.push(...res.bare);
    bore.opened.push(...res.bore.opened);
    bore.noPartner.push(...res.bore.noPartner);
    bore.sideMismatch.push(...res.bore.sideMismatch);
    bore.wallRays += res.bore.wallRays;
    bore.wallHits += res.bore.wallHits;
    worlds.push(res.world);
  });
  const byKey = (
    a: { chunk: string; with: string; s0: number },
    b: { chunk: string; with: string; s0: number },
  ) =>
    a.chunk !== b.chunk
      ? a.chunk < b.chunk
        ? -1
        : 1
      : a.with !== b.with
        ? a.with < b.with
          ? -1
          : 1
        : a.s0 - b.s0;
  return {
    seams,
    cuts,
    dividers: dividers.toSorted(byKey),
    steps: steps.toSorted(byKey),
    jogs,
    bare,
    bore,
    worlds,
  };
}

/**
 * Where a same-surface stretch misses by more than the game makes one slab (MERGE_MAX_DZ): per chunk
 * and partner, the stretch and the largest |Δz| (unpadded "same" stretches every 0.5 m, against the
 * other run's surface at the nearest point of its centre line). The deck builder leaves these apart
 * and logs expressway_merge_skipped.
 */
export function mergeMisses(
  chunks: readonly XwChunk[],
): Array<{ chunk: string; with: string; s0: number; s1: number; maxDzM: number }> {
  const known = new Set(chunks.map((c) => c.run));
  const found = new Map<string, { chunk: string; with: string; s0: number; s1: number; maxDzM: number }>();
  for (const p of pairPoints(chunks)) {
    const isApart = known.has(p.with) && Math.abs(p.dz) > MERGE_MAX_DZ;
    if (!isApart) continue;
    const key = `${p.chunk.id}|${p.with}`;
    const g = found.get(key) ?? { chunk: p.chunk.id, with: p.with, s0: p.s, s1: p.s, maxDzM: 0 };
    g.s0 = Math.min(g.s0, p.s);
    g.s1 = Math.max(g.s1, p.s);
    g.maxDzM = Math.max(g.maxDzM, Math.abs(p.dz));
    found.set(key, g);
  }
  return [...found.values()];
}

function probeIn(
  FRAME: LocalFrame,
  chunks: XwChunk[],
  own: ReadonlySet<string>,
  runs: Map<string, XwTileRun>,
  index: DeckIndex,
): {
  seams: SeamProbe[];
  cuts: LetGo[];
  dividers: ChunkDivider[];
  steps: ChunkNoseStep[];
  jogs: ChunkJog[];
  bare: BareDrop[];
  bore: BoreProbe;
  world: RAPIER.World;
} {
  const place = { frame: FRAME, ellipsoidal: (_a: number, _b: number, h: number) => h + N };
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  // A chunk's 分離壁 from its build in its own (nearest) frame only: every frame builds the chunks
  // within its reach, and each would count it again.
  const dividers: ChunkDivider[] = [];
  const noseSteps: ChunkNoseStep[] = [];
  const jogs: ChunkJog[] = [];
  const bore: BoreProbe = { opened: [], noPartner: [], sideMismatch: [], wallRays: 0, wallHits: 0 };
  const openedOf: Array<{
    chunk: XwChunk;
    side: "left" | "right";
    s0: number;
    s1: number;
    rings: ReadonlyArray<{ frame: { s: number } }>;
    sides: ReadonlyArray<RingSides>;
  }> = [];
  /** Each own chunk's colliders: an opening's rays count its own walls only (the other deck's stand where they may). */
  const handlesOf = new Map<string, Set<number>>();
  for (const c of chunks) {
    const steps = deckArraySteps(c, place, false, { index });
    let r = steps.next();
    while (!r.done) r = steps.next();
    const body = createDeckBody(world, r.value.collider, r.value.piers, null);
    const isOwn = own.has(c.id);
    if (!isOwn) continue;
    handlesOf.set(c.id, new Set(body.colliders.map((x) => x.handle)));
    const openings = r.value.openings;
    if (openings) {
      for (const x of openings.opened) {
        bore.opened.push({ chunk: c.id, with: x.with, side: x.side, s0: x.s0, s1: x.s1, tipM: x.tipM });
        openedOf.push({
          chunk: c,
          side: x.side,
          s0: x.s0,
          s1: x.s1,
          rings: r.value.rings,
          sides: r.value.sides,
        });
      }
      bore.noPartner.push(...openings.noPartner.map((w) => ({ chunk: c.id, with: w })));
      bore.sideMismatch.push(
        ...openings.sideMismatch.map((x) => ({
          chunk: c.id,
          with: x.with,
          side: x.side,
          s0: x.s0,
          s1: x.s1,
        })),
      );
    }
    dividers.push(...r.value.walls.map((d) => ({ ...d, chunk: c.id })));
    noseSteps.push(...r.value.steps.map((d) => ({ ...d, chunk: c.id })));
    jogs.push(...r.value.jogs.map((d) => ({ ...d, chunk: c.id })));
  }
  world.step();
  // Plan metres in the game's own frame (east, north = −z), each point at its own height (the
  // decks' vertices are; at height 0 a point 1.5 km from the origin would sit 1.4 cm off them).
  const project: Project = (lon, lat, z) => {
    const p = FRAME.toLocal(lat, lon, z + N);
    return [p.x, -p.z];
  };
  /** A plan point at the local height of the master's surface at its foot (rays start 0.5 m above). */
  const local = (x: number, y: number, p: PairPoint) => {
    const f = frameAt(p.other.chunk.st, p.other.s);
    return new Vector3(x, FRAME.toLocal(f.lat, f.lon, f.z + N).y, -y);
  };
  const down = (p: Vector3) => {
    const hit = world.castRay(
      new RAPIER.Ray({ x: p.x, y: p.y + 0.5, z: p.z }, { x: 0, y: -1, z: 0 }),
      3,
      true,
    );
    return hit ? p.y + 0.5 - hit.timeOfImpact : null;
  };
  const known = new Set(chunks.map((c) => c.run));
  const isCut = (p: PairPoint) => p.isSameWay && roleOf(runs, p.chunk.run, p.with) === "child";
  const all = pairPoints(chunks, 0.5, project).filter(
    (p) => own.has(p.chunk.id) && known.has(p.with) && isCut(p),
  );
  const seams: SeamProbe[] = [];
  for (const p of all) {
    const sign = p.offset >= 0 ? 1 : -1;
    const hw = p.edge - 0.5;
    // Its road (not only its parapet) lies past the master's edge here: the seam is driven over.
    const hasRoadOutside = Math.abs(p.offset) + hw > p.otherEdge + 0.02;
    const isMerged = Math.abs(p.dz) <= MERGE_MAX_DZ;
    if (!hasRoadOutside || !isMerged) continue;
    const nx = -p.other.dy * sign;
    const ny = p.other.dx * sign;
    const at = (u: number) => local(p.other.x + nx * u, p.other.y + ny * u, p);
    const inside = down(at(p.otherEdge - 0.002));
    const outside = down(at(p.otherEdge + 0.002));
    const step = inside === null || outside === null ? null : Math.abs(inside - outside);
    const master = at(0).y;
    seams.push({
      chunk: p.chunk.id,
      with: p.with,
      s: p.s,
      dz: p.dz,
      step,
      expected: (1 - seamWeight(p.dz)) * Math.abs(p.dz),
      inside: inside === null ? null : inside - master,
    });
  }
  // Where a merged pair lets go along the cut deck (|Δz| crosses MERGE_MAX_DZ, padded stretches),
  // the step along travel on its road beside the seam, over 4 cm less the grade's share.
  const padded = pairPoints(
    chunks.map((c) => ({
      ...c,
      decks: c.decks.map((d) => ({ ...d, s0: d.s0 - MERGE_PAD_M, s1: d.s1 + MERGE_PAD_M })),
    })),
    0.25,
    project,
  ).filter(
    (p) => own.has(p.chunk.id) && known.has(p.with) && isCut(p) && Math.abs(p.offset) - p.edge < p.otherEdge,
  );
  const cuts: LetGo[] = [];
  for (let i = 1; i < padded.length; i++) {
    const a = padded[i - 1];
    const b = padded[i];
    const isSameStretch = a.chunk === b.chunk && a.with === b.with && b.s - a.s < 0.3;
    const crosses = Math.abs(a.dz) <= MERGE_MAX_DZ !== Math.abs(b.dz) <= MERGE_MAX_DZ;
    if (!isSameStretch || !crosses) continue;
    const s = (a.s + b.s) / 2;
    const sign = b.offset >= 0 ? 1 : -1;
    // 0.3 m onto the cut deck's road past the master's edge (or its centre, if that is farther out).
    const u = Math.max(b.otherEdge + 0.3, Math.abs(b.offset)) * sign;
    const nx = -b.other.dy;
    const ny = b.other.dx;
    const pointAt = (ds: number) =>
      local(b.other.x + nx * u + b.other.dx * ds, b.other.y + ny * u + b.other.dy * ds, b);
    const y0 = down(pointAt(-0.02));
    const y1 = down(pointAt(0.02));
    const grade = frameAt(b.chunk.st, s).grade * 0.04;
    cuts.push({
      chunk: b.chunk.id,
      with: b.with,
      s: Math.round(s * 10) / 10,
      // Both run one way: the cut deck's grade is the climb along the master's direction too.
      alongStep: y0 === null || y1 === null ? null : Math.abs(y1 - y0 - grade),
    });
  }
  // Test 22: every drop of a pair let go, its lanes apart and its slabs overlapping by a wall's width,
  // has a wall on the higher deck at least half the height it is due (min(|Δz| − MERGE_MAX_DZ,
  // PARAPET_HEIGHT)): a level ray at that height from 0.3 m inside its lanes towards the other deck
  // meets it. Read from the chunks alone (pairPoints over the padded stretches), not from the sides.
  const bare: BareDrop[] = [];
  const isBore = (c: XwChunk) => c.structure === "tunnel" || c.structure === "cut";
  for (const p of pairPoints(
    chunks.map((c) => ({
      ...c,
      decks: c.decks.map((d) => ({ ...d, s0: d.s0 - MERGE_PAD_M, s1: d.s1 + MERGE_PAD_M })),
    })),
    0.5,
    project,
  )) {
    const isUpper = p.isSameWay && p.dz < -MERGE_MAX_DZ;
    const isOurs = own.has(p.chunk.id) && known.has(p.with) && !isBore(p.chunk) && !isBore(p.other.chunk);
    if (!isUpper || !isOurs) continue;
    // This deck lies left of the other's line (sign +1) or right; its facing lanes' edge and the other's.
    const sign = p.offset >= 0 ? 1 : -1;
    const ownLane = carriagewayWidth(p.chunk) / 2 - (sign > 0 ? p.chunk.shoulderR : p.chunk.shoulderL);
    const otherLane =
      carriagewayWidth(p.other.chunk) / 2 - (sign > 0 ? p.other.chunk.shoulderL : p.other.chunk.shoulderR);
    const gap = Math.abs(p.offset) - ownLane - otherLane;
    const overlap = p.edge + p.otherEdge - Math.abs(p.offset);
    const due = Math.min(Math.abs(p.dz) - MERGE_MAX_DZ, PARAPET_HEIGHT.value);
    // A stretch the compiler made two levels (above / below) is not a pair let go: the higher deck
    // keeps its own rail there (partnersAt leaves it out the same way).
    const isTwoLevel = p.chunk.decks.some(
      (d) => d.with === p.with && d.relation !== "same" && p.s >= d.s0 && p.s <= d.s1,
    );
    const isWalled = gap >= 0 && overlap >= PARAPET_WIDTH.value && due >= 0.05 && !isTwoLevel;
    if (!isWalled) continue;
    // Towards the other deck in the plan, square to this deck (its side: −sign of its own left).
    // Why not square to the other's line: where the two diverge the ray ran on past this chunk's end.
    const f = frameAt(p.chunk.st, p.s);
    const last = p.chunk.st[p.chunk.st.length - STATION_STRIDE];
    const g2 = frameAt(p.chunk.st, Math.min(last, p.s + 0.25));
    const g1 = frameAt(p.chunk.st, Math.max(p.chunk.st[0], p.s - 0.25));
    const [ax, ay] = project(g1.lon, g1.lat, g1.z);
    const [bx, by] = project(g2.lon, g2.lat, g2.z);
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const tx = (sign * (by - ay)) / len;
    const ty = (-sign * (bx - ax)) / len;
    const centre = FRAME.toLocal(f.lat, f.lon, f.z + N);
    // Is there a drop at all: just past this deck's slab edge, the first face within MERGE_MAX_DZ of
    // its road is one surface going on (a deck one slab with this one lies there, the drop at that
    // deck's own edge). Why not every point the pair's heights call a drop: such a point has no drop
    // to fall off (ship 44803854:13 by 157249384, a deck joined between). Why not down the middle of
    // the gap between the lanes' edges: a road run out to its slab edge (main's let-go) is there
    // too, and the drop past its edge was not counted.
    const mid = p.edge + 0.05;
    const down = world.castRay(
      new RAPIER.Ray({ x: p.x + tx * mid, y: centre.y + 2, z: -(p.y + ty * mid) }, { x: 0, y: -1, z: 0 }),
      40,
      true,
    );
    const isLevelOn = down !== null && Math.abs(2 - down.timeOfImpact) <= MERGE_MAX_DZ;
    if (isLevelOn) continue;
    const u = ownLane - 0.3;
    const o = { x: p.x + tx * u, y: centre.y + due / 2, z: -(p.y + ty * u) };
    // As far as this deck's slab reaches (its own rail at its edge counts too: it is no bare drop).
    const reach = 0.3 + Math.max(gap, p.edge - ownLane) + 0.05;
    const hit = world.castRay(new RAPIER.Ray(o, { x: tx, y: 0, z: -ty }), reach, true);
    if (hit === null) bare.push({ chunk: p.chunk.id, with: p.with, s: p.s, dzM: Math.abs(p.dz), gapM: gap });
  }
  // The opened stretches' level rays (BoreProbe.wallHits), square to the chunk at each metre.
  for (const { chunk: c, side, s0, s1, rings, sides } of openedOf) {
    const sign = side === "left" ? 1 : -1;
    // Only where the rings either side of s are both open on that side (no 分離壁, no wall): the
    // stretch's s0–s1 spans every opened ring, and between them a 分離壁 or a ring walled again
    // (apartOverlap, near the nose) stands by design. Why not count those too: then the count is
    // not 0 on a sound build (534 of 5,081 on ship/all) and says nothing.
    const isOpenAt = (s: number) => {
      let i = 0;
      while (i < rings.length - 2 && rings[i + 1].frame.s < s) i++;
      const isOpen = (k: number) => {
        const o = sides[k][side].opening;
        return o !== undefined && o !== null && !o.isDivider;
      };
      return isOpen(i) && isOpen(i + 1);
    };
    const hw = carriagewayWidth(c) / 2;
    const band = boreWallBand(c.structure as "tunnel" | "cut");
    const last = c.st[c.st.length - STATION_STRIDE];
    for (let s = s0 + 0.25; s <= s1 - 0.25; s += 1) {
      if (!isOpenAt(s)) continue;
      const f = frameAt(c.st, s);
      const g1 = frameAt(c.st, Math.max(c.st[0], s - 0.25));
      const g2 = frameAt(c.st, Math.min(last, s + 0.25));
      const [ax, ay] = project(g1.lon, g1.lat, g1.z);
      const [bx, by] = project(g2.lon, g2.lat, g2.z);
      const len = Math.hypot(bx - ax, by - ay) || 1;
      // Left of travel in plan (east, north): (−dy, dx); the local frame's z is −north.
      const lx = (-(by - ay) / len) * sign;
      const ly = ((bx - ax) / len) * sign;
      const centre = FRAME.toLocal(f.lat, f.lon, f.z + N);
      const u = hw - 1;
      const o = { x: centre.x + lx * u, y: centre.y + 0.5, z: centre.z - ly * u };
      const mine = handlesOf.get(c.id)!;
      const hit = world.castRay(
        new RAPIER.Ray(o, { x: lx, y: 0, z: -ly }),
        1 + band,
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        (x) => mine.has(x.handle),
      );
      bore.wallRays++;
      if (hit !== null) bore.wallHits++;
    }
  }
  return { seams, cuts, dividers, steps: noseSteps, jogs, bare, bore, world };
}
