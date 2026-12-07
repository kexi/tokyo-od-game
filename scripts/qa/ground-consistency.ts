// The one ground, headless (PR 1 of .qa/realism-design/ground-unify.md §7; knowledge/terrain-and-geoid.md
// 「地面は 1 つ」). The game's groundY must give the drawn terrain (the mesh the car's collider and the
// asphalt are on, Terrain.surfaceAt), so whatever is put with it stands on the asphalt. Phases:
//
// 1. scan: the street centre lines every 2 m (on the ground: no decks, bridges, cuts or viaducts) round
//    SPAWN and round p0: |surfaceAt − groundY| ≤ 0.005 m at every sample, none over 0.3 m. The value
//    the DEM's bilinear height gave (main's groundY before PR 1, worked out in the page from
//    dem.heightAt, which PR 1 leaves as it was) is reported beside it on the same samples.
//    The centre line's grade (|Δ groundY| between neighbouring samples of a street) too, for PR 3 (the
//    DEM's blanks filled from the survey): the length over 10/15/20/30 %, and every pair over 15 %;
//    with --before, the length over 15 % must be shorter than the base run's, and the pairs steep now
//    that were not (none of the base's within 1.5 m) are listed.
// 2. spots: p0 (a real cut, 27 %), p1 and p2 (where DEM10B filled the DEM's blanks by the moat), each
//    on a page of its own started there. Read where things really are, not from groundY:
//    - poles within 50 m: lamps (the foot of each drawn instance), signal poles and sign and guide
//      posts (the foot of their cylinder colliders), each against the mesh plus the kerb its placer
//      adds (lamps on a pavement: KERB; signal and sign posts: none), ±0.10 m;
//    - people within 50 m, looked at once a second for 20 s: those standing (moved under 5 cm since
//      the last look), foot against the mesh (+ KERB on a pavement), ±0.10 m; the walking reported;
//    - the pavement's top vertices within 50 m against the mesh + KERB + their liftedHeights lift,
//      ±0.10 m; at p0 within 30 m, against groundY + KERB + lift, ±0.01 m;
//    - the pavement collider hit by a ray down on a 1 m grid within 30 m, at p0 (it was a 1.4 m
//      "kerb"): hit − groundY within 0.25 m, and the kerb faces' top edges every 0.5 m too (a miss
//      split into the vertices' lift and the chord); a person's view on the same grid, the paving's
//      top over feet at groundY + KERB (main.ts's pedestrians' ground), ±0.10 m. The numbers before
//      PR 1 come from a run of the base build (knowledge/terrain-and-geoid.md): the paving is cut
//      along the mesh's creases now (meshCreases.ts), so its triangles cannot be put back on the DEM
//      in the page to stand for it;
//    - at p0 (and p1, for the shot), a car put with placeCar (its `placed` mark) and left to stop:
//      its drawn origin over the asphalt against its model's on level ground, ±0.10 m;
//    - at p1 and p2 (PR 3), the sections across the street through the point and through the paving
//      nearest it within 50 m: the paving's top over the asphalt (mesh + STREET_LIFT_M) 0.05 ± 0.10 m
//      wherever there is paving (n/a with none).
//    Shots in the compositions of the report's floating/*.png (their anchors pinned): <shots>/
//    p0-control-car, p0-control-pavement, p1-float-car, p1-float-pavement, p1-float-high and
//    p2-sunk-high (the revetment by the moat; floating/probe.mts's `high`: 12 m back along the street
//    and 9 m aside, 7 m over the mesh at the point).
// 3. perf: groundY over every road-graph point of 東京駅 and then 吾妻橋 (as perf-ground-queries.mjs
//    on perf/ground-height-queries-r2), against the DEM's path in the same page, alternating 24
//    times: groundY's median ≤ 1.1 × the old one in both.
// 4. decks (PR 2 of the design, the readers that bypassed groundY), round SPAWN and round p0 (with the
//    expressway's decks):
//    - every bridge deck's end (water.ts's spans, which take their banks from groundLocal): the deck
//      there against the drawn ground 2 m further along the street, as the asphalt on and off the deck
//      stands (both + STREET_LIFT_M). Ends where the next 2 m is another span's deck (a bridge split
//      into segments) or water are counted apart; an end at a node, whose own deck answers deckAt 2 m
//      on, is measured. Where a street's centre line passes on or off a deck (every 0.5 m, its nodes
//      included), groundY off it − the deck on it. With --before (a base run's result.json), per
//      region: the largest |step| at an end no larger than the base's, no more crossings over 0.3 m
//      than the base's and the largest no larger, and the keys of the ends that entered or left the
//      count;
//    - the expressway decks' terrainAt (expresswayDeck.ts, what an embankment's walls meet) at their
//      slab edges and a cut's wall reach: against base's formula worked out in the page (meshOf over
//      dem.heightAt, copied below), within 0.002 m, samples with a tile not loaded apart; with
//      --before, the same samples' values against the base's run, within 0.002 m (with --ground-moves,
//      for a change that moves the ground itself, only reported). Reported beside:
//      how far a cut's wall top (the DEM, groundAt) is from the drawn ground's top over its reach.
// 5. water: the levels at 駒形・両国・日本橋・御茶ノ水 and the palace moat by p2 (water.ts levelAt at
//    the water nearest the point, and the drawn surface's nearest vertex), each on a page started
//    there; with --before, equal to the base's, and on each page the bridges' bar of 4 against the
//    base's same page.
// Every page: no uncaught_error, no log_schema_invalid. A class with nothing seen is "n/a", never a
// pass, and at p0 (where every class has always been seen) a failure. Lamps, the paving's meshes,
// people, the traffic's cars, the bridge spans, the water's levels and the expressway's terrainAt are
// read from their private fields (read only). Why not debug hooks (AGENTS.md, src/debug/viewHooks.ts):
// they would be src surface for this tool alone, and the same probe must read base's build, which has
// none; p0's failing n/a keeps a rename from passing quietly.
//
// Run: pnpm exec tsx scripts/qa/ground-consistency.ts [--phases scan,spots,perf,decks,water]
//        [--spots p0-control,…] [--port 5901] [--base http://localhost:5900/tokyo-od-game/]
//        [--out .qa/ground-consistency] [--shots DIR] [--before <base's result.json>]
//        [--ground-moves] (just
//        check-ground; a dev server). Writes <out>/result.json; exit 1 on a failed check.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { freePort } from "./ports.ts";

const flag = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const phases = (flag("phases") ?? "scan,spots,perf,decks,water").split(",");
/** The spots to visit (default all three). */
const only = flag("spots")?.split(",") ?? null;
const base = flag("base") ?? "http://localhost:5173/tokyo-od-game/";
const ROOT = join(import.meta.dirname, "..", "..");
const out = flag("out") ?? join(ROOT, ".qa", "ground-consistency");
const shots = flag("shots") ?? join(out, "shots");
const port = flag("port") ? Number(flag("port")) : undefined;
/**
 * The change moves the ground itself (PR 3 fills the DEM's blanks differently): the expressway's
 * terrainAt against the base run's is reported, not judged, as it moves with the ground by design.
 */
const groundMoves = process.argv.includes("--ground-moves");
/** A base run's result.json (the decks' and the water's values before the change), or null. */
const before = flag("before")
  ? (JSON.parse(readFileSync(flag("before")!, "utf8")) as {
      scan?: Record<string, Scan>;
      decks?: Record<string, DecksRead>;
      water?: Record<string, WaterRead>;
    })
  : null;
mkdirSync(out, { recursive: true });
mkdirSync(shots, { recursive: true });

/** The report's points (floating-report.md) and the scan's two regions. */
const SPAWN = "35.68075,139.76345";
const SPOTS = [
  { tag: "p0-control", at: "35.66420,139.75628" },
  { tag: "p1-float", at: "35.685924,139.760224" },
  { tag: "p2-sunk", at: "35.687611,139.758867" },
];
/**
 * The report's shots, pinned (floating/p0-control.json, p1-float.json): the pavement point the camera
 * aimed at (local m from the point, which is the frame's origin when started there), and how far the
 * placed car was from the point when it was shot (p0: stopped there; p1: on its way, 11 m short).
 */
const PINNED: Record<string, { pavement: { x: number; z: number }; carShotDistM: number | null }> = {
  "p0-control": { pavement: { x: 3, z: -1 }, carShotDistM: null },
  "p1-float": { pavement: { x: 22, z: 12 }, carShotDistM: 11 },
};
/** Tolerances of the design's PR 1 bar (§7.1, §7.2 PR 1). */
const STREET_TOL = 0.005;
const STANDING_TOL = 0.1;
const VERTEX_TOL = 0.01;
const KERB_TOL = 0.25;
const PERF_RATIO = 1.1;

type Browser = Awaited<ReturnType<typeof launch>>;
type Line = { event: string; level?: string; [k: string]: unknown };

/** A check's verdict; null: nothing of the kind was there to look at (not a pass). */
type Verdict = boolean | null;
const checks: Array<{ name: string; ok: Verdict; detail: unknown }> = [];
const check = (name: string, ok: Verdict, detail: unknown) => {
  checks.push({ name, ok, detail });
  const mark = ok === null ? "n/a " : ok ? "ok  " : "FAIL";
  process.stdout.write(`${mark} ${name} ${JSON.stringify(detail)}\n`);
};
const result: Record<string, unknown> = { base, phases, at: new Date().toISOString() };
const save = () => writeFileSync(join(out, "result.json"), JSON.stringify({ ...result, checks }, null, 2));

const url = (over: Record<string, string>) => {
  const u = new URL(base);
  for (const [key, value] of Object.entries(over)) u.searchParams.set(key, value);
  return u.href;
};
/** The report's probe page: the point as the start (the frame's origin), day, clear, one seed, decks. */
const spotUrl = (at: string) =>
  url({ start: at, time: "day", weather: "clear", seed: "20261110", expressway: "" });

async function open(href: string): Promise<Browser> {
  const b = await launch(href, { port: port ?? (await freePort()), width: 1280, height: 720 });
  for (let i = 0; i < 180; i++) {
    const state = await b.evaluate<string | null>("window.__game?.getState() ?? null").catch(() => null);
    if (state === "ready") break;
    await b.sleep(1000);
  }
  await b.evaluate("window.__game.start()");
  for (let i = 0; i < 150; i++) {
    const isSettled = await b.evaluate<boolean>("window.__game.debug.settled().isSettled").catch(() => false);
    if (isSettled) break;
    await b.sleep(1000);
  }
  await b.sleep(4000);
  return b;
}

function logLines(b: Browser): Line[] {
  return b.logs.flatMap((raw) => {
    try {
      const l = JSON.parse(raw.replace(/^[a-z]+: /, "")) as Line;
      return typeof l.event === "string" ? [l] : [];
    } catch {
      return [];
    }
  });
}

async function checkLogs(phase: string, b: Browser): Promise<void> {
  const lines = await b
    .evaluate<Line[]>(`window.__game.debug.logs.query({ event: /^(uncaught_error|log_schema_invalid)$/ })`)
    .catch(() => logLines(b));
  const errors = lines.filter((l) => l.event === "uncaught_error");
  check(`${phase}: no uncaught_error`, errors.length === 0, errors.slice(0, 3));
  const invalid = lines.filter((l) => l.event === "log_schema_invalid");
  check(`${phase}: no log_schema_invalid`, invalid.length === 0, invalid.slice(0, 3));
}

/** Page-side helpers shared by the phases: the mesh, the new and the old ground. */
const HELP = `
  const G = window.__game; const f = G.getFrame(); const V = G.camera.position.constructor;
  const r3 = (v) => v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 1000) / 1000;
  const mesh = (x, z) => G.terrain.surfaceAt(x, z);
  const ground = (x, z) => G.groundY(x, z);
  // main's groundY before PR 1 (no nearY): the bridge deck, else the DEM's bilinear height.
  const demGround = (x, z) => { const d = G.water.deckAt(x, z); if (d !== null) return d;
    const g = f.toGeodetic(new V(x, 0, z)); const h = G.dem.heightAt(g.lat, g.lon); return h === null ? null : f.toLocal(g.lat, g.lon, h).y; };
  const geo = (x, z) => { const g = f.toGeodetic(new V(x, 0, z)); return { lat: +g.lat.toFixed(6), lon: +g.lon.toFixed(6) }; };
`;

const CLEAN = `(() => {
  const st = document.createElement('style'); st.id = 'qa-clean';
  st.textContent = '* { visibility: hidden !important } #scene { visibility: visible !important }';
  document.head.append(st); const G = window.__game;
  for (const m of [G.field?.beams, G.field?.gems]) if (m) m.visible = false; })()`;

// ---------- 1. scan ----------
/** A pair of neighbouring centre-line samples steeper than 15 %: its middle, grade and length. */
type SteepPair = { lat: number; lon: number; grade: number; lenM: number };
type Grade = {
  /** Centre line between two samples both read (m). */
  gradedM: number;
  over10M: number;
  over15M: number;
  over20M: number;
  over30M: number;
  max: number;
  steep: SteepPair[];
};
type Scan = {
  groundStreetM: number;
  samples: number;
  skippedM: Record<string, number>;
  after: { maxAbs: number; overTolM: number; over03M: number };
  before: { maxAbs: number; over03M: { floating: number; sunk: number } };
  worstAfter: unknown[];
  worstBefore: unknown[];
  grade: Grade;
};
/** The centre line a list of steep pairs covers (m). */
const lengthOf = (list: SteepPair[]) => Math.round(list.reduce((sum, p) => sum + p.lenM, 0));
/** Metres between two latitude/longitude points a few metres apart (equirectangular). */
const nearM = (a: SteepPair, b: SteepPair) =>
  Math.hypot((a.lat - b.lat) * 111_000, (a.lon - b.lon) * 111_000 * Math.cos((a.lat * Math.PI) / 180));
async function scan(region: string, at: string): Promise<void> {
  const b = await open(url({ start: at, time: "day", weather: "clear", seed: "20261110", expressway: "" }));
  try {
    const r = await b.evaluate<Scan>(`(async () => { ${HELP}
      const rc = await import(new URL('src/world/roadClass.ts', location.href).href);
      const g = G.getRoadGraph(); const cut = G.debug.roads.surface.cutAt;
      const STEP = 2; let total = 0, samples = 0; const skipped = { notGround: 0, deck: 0, cut: 0, noMesh: 0 };
      const after = { maxAbs: 0, overTolM: 0, over03M: 0 }; const before = { maxAbs: 0, over03M: { floating: 0, sunk: 0 } };
      const worstA = [], worstB = [];
      // The centre line's grade between neighbouring samples of a street (groundY), a skipped
      // sample breaking the run.
      const grade = { gradedM: 0, over10M: 0, over15M: 0, over20M: 0, over30M: 0, max: 0, steep: [] };
      for (const seg of g.segments) {
        if (seg.line.xid !== undefined || seg.elev) continue;
        const onGround = rc.usesGroundSurface(seg.line);
        let prev = null;
        for (let i = 0; i + 1 < seg.pts.length; i++) {
          const a = seg.pts[i], c = seg.pts[i + 1];
          const len = Math.hypot(c.x - a.x, c.z - a.z); const n = Math.max(1, Math.round(len / STEP)); const L = len / n;
          for (let k = 0; k < n; k++) {
            const t = (k + 0.5) / n; const x = a.x + (c.x - a.x) * t, z = a.z + (c.z - a.z) * t;
            if (!onGround) { skipped.notGround += L; prev = null; continue; }
            if (G.water.deckAt(x, z) !== null) { skipped.deck += L; prev = null; continue; }
            if (cut && cut(x, z)) { skipped.cut += L; prev = null; continue; }
            const m = mesh(x, z), y = ground(x, z), d = demGround(x, z);
            if (m === null || y === null || d === null) { skipped.noMesh += L; prev = null; continue; }
            if (prev) {
              const run = Math.hypot(x - prev.x, z - prev.z); const gr = run > 1e-6 ? Math.abs(y - prev.y) / run : 0;
              grade.gradedM += run; if (gr > grade.max) grade.max = gr;
              if (gr > 0.1) grade.over10M += run; if (gr > 0.15) grade.over15M += run;
              if (gr > 0.2) grade.over20M += run; if (gr > 0.3) grade.over30M += run;
              if (gr > 0.15) grade.steep.push({ ...geo((x + prev.x) / 2, (z + prev.z) / 2), grade: r3(gr), lenM: r3(run) });
            }
            prev = { x, z, y };
            total += L; samples++;
            const da = y - m, db = d - m;
            if (Math.abs(da) > after.maxAbs) after.maxAbs = Math.abs(da);
            if (Math.abs(da) > ${STREET_TOL}) after.overTolM += L;
            if (Math.abs(da) > 0.3) after.over03M += L;
            if (Math.abs(db) > before.maxAbs) before.maxAbs = Math.abs(db);
            if (db > 0.3) before.over03M.floating += L;
            if (db < -0.3) before.over03M.sunk += L;
            if (Math.abs(da) > 0.002) worstA.push({ x, z, d: da });
            if (Math.abs(db) > 1) worstB.push({ x, z, d: db });
          }
        }
      }
      const top = (list) => list.sort((p, q) => Math.abs(q.d) - Math.abs(p.d)).slice(0, 8).map((p) => ({ ...geo(p.x, p.z), x: r3(p.x), z: r3(p.z), diff: r3(p.d) }));
      const R = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v)]));
      return { groundStreetM: Math.round(total), samples, skippedM: R(skipped),
        after: { maxAbs: +after.maxAbs.toFixed(4), overTolM: Math.round(after.overTolM), over03M: Math.round(after.over03M) },
        before: { maxAbs: +before.maxAbs.toFixed(3), over03M: R(before.over03M) }, worstAfter: top(worstA), worstBefore: top(worstB),
        grade: { ...grade, gradedM: Math.round(grade.gradedM), over10M: Math.round(grade.over10M), over15M: Math.round(grade.over15M),
          over20M: Math.round(grade.over20M), over30M: Math.round(grade.over30M), max: r3(grade.max) } };
    })()`);
    (result.scan as Record<string, unknown>)[region] = r;
    checkGrade(region, r.grade);
    check(`scan ${region}: street samples seen`, r.samples > 1000, {
      samples: r.samples,
      groundStreetM: r.groundStreetM,
    });
    check(`scan ${region}: every street sample within ${STREET_TOL} m of the mesh`, r.after.overTolM === 0, {
      maxAbs: r.after.maxAbs,
      overTolM: r.after.overTolM,
      before: r.before.maxAbs,
    });
    check(`scan ${region}: no street over 0.3 m off the mesh`, r.after.over03M === 0, {
      over03M: r.after.over03M,
      before: r.before.over03M,
    });
    await checkLogs(`scan ${region}`, b);
  } finally {
    await b.close();
  }
}

/**
 * PR 3's bar on a region's centre line: shorter over 15 % than the base run's (n/a without
 * --before), with the pairs steep now that were not, as the fill can tilt a shore cell while the
 * total shrinks.
 */
function checkGrade(region: string, now: Grade): void {
  const was = before?.scan?.[region]?.grade;
  const isComparable = was !== undefined;
  const fresh = isComparable ? now.steep.filter((p) => !was.steep.some((q) => nearM(p, q) <= 1.5)) : [];
  const gone = isComparable ? was.steep.filter((q) => !now.steep.some((p) => nearM(p, q) <= 1.5)) : [];
  check(
    `scan ${region}: centre line over 15 % ${isComparable ? "shorter than the base run's" : "read"}`,
    isComparable ? now.over15M < was.over15M : null,
    {
      gradedM: now.gradedM,
      over: { "10": now.over10M, "15": now.over15M, "20": now.over20M, "30": now.over30M },
      max: now.max,
      before: was
        ? {
            over: { "10": was.over10M, "15": was.over15M, "20": was.over20M, "30": was.over30M },
            max: was.max,
          }
        : null,
      newlySteep: isComparable
        ? {
            pairs: fresh.length,
            lengthM: lengthOf(fresh),
            worst: fresh.toSorted((p, q) => q.grade - p.grade).slice(0, 8),
          }
        : null,
      noLongerSteep: isComparable ? { pairs: gone.length, lengthM: lengthOf(gone) } : null,
    },
  );
}

// ---------- 2. spots ----------
type Stats = {
  n: number;
  min: number | null;
  p50: number | null;
  p90: number | null;
  max: number | null;
  over025: number;
};
type Pole = {
  kind: string;
  dist: number;
  foot: number;
  mesh: number;
  kerb: number;
  off: number;
  pav: boolean;
};
type Spot = {
  P: { x: number; z: number };
  street: { segId: number; s: number; dx: number; dz: number; width: number; kind: string } | null;
  groundY: number | null;
  surfaceAt: number | null;
  demGround: number | null;
  poles: Pole[];
  polesExcluded: { onStructure: number; onDeck: number; noMesh: number };
  people: Array<{
    id: string;
    dist: number;
    standing: boolean;
    pav: boolean;
    off: number;
    overPaving: number | null;
  }>;
  vertices: {
    near50: number;
    near30: number;
    maxOffMesh50: number | null;
    maxOffGround30: number | null;
    lifted: { n: number; max: number; p90: number };
    worst: unknown[];
  };
  rays: null | {
    n: number;
    max: number;
    min: number;
    bins: Record<string, number>;
    misses: number;
    over: Array<{
      x: number;
      z: number;
      above: number;
      lift: number;
      chord: number;
      rest: number;
      triangleSideM: number | null;
    }>;
    after: Stats;
    kerb: Stats;
    overByCause: { lift: number; chord: number; rest: number };
    /** The paving's top − (groundY + KERB) on the grid: positive is a person sunk into it. */
    person: Stats & { over010: number };
  };
  /** Across the street through the point every 1 m: the paving's top over the asphalt where paved. */
  section: SectionRow[] | null;
  /** The same through the paving nearest the point within 50 m, across the street nearest it. */
  pavedSection: { at: { lat: number; lon: number; dist: number }; segId: number; rows: SectionRow[] } | null;
};
type SectionRow = {
  k: number;
  pav: boolean;
  asphalt: number | null;
  pavTop: number | null;
  stepOverAsphalt: number | null;
};
/** The kerb as drawn (pavements.ts, roadSurface.ts): paving KERB over the mesh, asphalt STREET_LIFT_M. */
const PAVING_OVER_ASPHALT = 0.05;
async function spot(tag: string, at: string): Promise<void> {
  const b = await open(spotUrl(at));
  try {
    await b.evaluate(CLEAN);
    const [lat, lon] = at.split(",").map(Number);
    // People within 50 m, once a second for 20 s: standing (moved under 5 cm since the last look) or not.
    const people: Spot["people"] = [];
    await b.evaluate(`window.__seenPeople = new Map()`);
    for (let i = 0; i <= 20; i++) {
      const now = await b.evaluate<Spot["people"]>(`(async () => { ${HELP}
        const { KERB } = await import(new URL('src/world/pavements.ts', location.href).href);
        const P = f.toLocal(${lat}, ${lon}, f.origin.h); const seen = window.__seenPeople; const out = [];
        for (const p of G.pedestrians.list) {
          const q = p.object.position; const was = seen.get(p.object.uuid); seen.set(p.object.uuid, { x: q.x, z: q.z });
          const isNear = was && Math.hypot(q.x - P.x, q.z - P.z) <= 50 && G.water.deckAt(q.x, q.z) === null;
          if (!isNear) continue;
          const m = mesh(q.x, q.z); if (m === null) continue; const onPav = G.pavements.contains(q.x, q.z);
          const top = onPav ? G.world.castRay({ origin: { x: q.x, y: q.y + 3, z: q.z }, dir: { x: 0, y: -1, z: 0 } }, 6, true, undefined, undefined, undefined, undefined, (c) => c.parent()?.handle === G.pavements.body?.handle) : null;
          out.push({ id: p.object.uuid, dist: Math.round(Math.hypot(q.x - P.x, q.z - P.z)), standing: Math.hypot(was.x - q.x, was.z - q.z) < 0.05,
            pav: onPav, off: r3(q.y - m - (onPav ? KERB : 0)), overPaving: top ? r3(top.timeOfImpact - 3) : null });
        }
        return out; })()`);
      people.push(...now);
      await b.sleep(1000);
    }
    const r = await b.evaluate<Spot>(`(async () => { ${HELP}
      const { KERB, liftedHeights } = await import(new URL('src/world/pavements.ts', location.href).href);
      const { PROP_GROUPS } = await import(new URL('src/physics/groups.ts', location.href).href);
      const P = f.toLocal(${lat}, ${lon}, f.origin.h);
      const flat = (x, z) => Math.hypot(x - P.x, z - P.z);
      const g = G.getRoadGraph(); const hit = g.nearest(P, 30, (s) => !s.line.xid && !s.elev);
      const pav = (x, z) => G.pavements.contains(x, z);
      // ----- poles -----
      const poles = []; const excluded = { onStructure: 0, onDeck: 0, noMesh: 0 };
      const push = (kind, x, z, foot, kerb) => {
        if (flat(x, z) > 50) return;
        if (G.water.deckAt(x, z) !== null) { excluded.onDeck++; return; }
        const m = mesh(x, z); if (m === null) { excluded.noMesh++; return; }
        poles.push({ kind, dist: Math.round(flat(x, z)), foot: r3(foot), mesh: r3(m), kerb, off: r3(foot - m - kerb), pav: pav(x, z) });
      };
      // Lamps where they are drawn: the foot of each pole's instance (its matrix in the instanced
      // mesh, through the mesh's own matrix), a hidden one (scale 0) left out. Why not lamp.ground:
      // that is the record the placing wrote, not what is on the screen. Why not Matrix4.decompose
      // for the scale: it gave 1 for a hidden lamp's all-zero columns; the column's length is 0.
      const lampColliders = new Set();
      const lights = G.streetLights; const metal = lights.metal;
      const M4 = metal ? metal.matrixWorld.constructor : null; const inst = M4 ? new M4() : null;
      metal?.updateMatrixWorld();
      (lights.lamps ?? []).forEach((l, i) => {
        if (l.collider) lampColliders.add(l.collider.handle);
        if (!metal || i >= metal.count) return;
        metal.getMatrixAt(i, inst); inst.premultiply(metal.matrixWorld); const e = inst.elements;
        const isHidden = Math.hypot(e[4], e[5], e[6]) < 1e-6; if (isHidden) return;
        push('lamp', e[12], e[14], e[13], pav(e[12], e[14]) ? KERB : 0);
      });
      // Signal poles where they stand: the foot of their cylinder colliders (trafficControl.ts puts
      // one on each pole drawn). The poles' records only say which colliders are theirs.
      const signalAt = (G.control.signalPoles ?? []).map((q) => q.pos);
      // Sign and guide posts: the foot of every prop cylinder that is not a lamp's nor a signal pole's.
      // One standing on a structure (an expressway deck: something solid right under its foot that is
      // not the terrain) is left out.
      G.world.forEachCollider((c) => {
        if (c.collisionGroups() !== PROP_GROUPS || c.shapeType() !== 10) return;
        if (lampColliders.has(c.handle)) return;
        const t = c.translation(); const foot = t.y - c.halfHeight();
        if (flat(t.x, t.z) > 50) return;
        const isSignal = signalAt.some((p) => Math.hypot(p.x - t.x, p.z - t.z) < 0.05);
        if (isSignal) { push('signalPole', t.x, t.z, foot, 0); return; }
        const m = mesh(t.x, t.z);
        const isHigh = m !== null && foot - m > 2.5;
        if (isHigh) {
          const below = G.world.castRay({ origin: { x: t.x, y: foot + 0.2, z: t.z }, dir: { x: 0, y: -1, z: 0 } }, 0.7, true, undefined, undefined, c);
          if (below) { excluded.onStructure++; return; }
        }
        push('post', t.x, t.z, foot, 0);
      });
      // ----- pavement vertices -----
      const tops = G.pavements.meshes.filter((m) => m.material === G.pavements.materials.sidewalk || m.material === G.pavements.materials.island);
      const pts = [], ys = [], tris = []; const v = new V();
      for (const m of tops) {
        m.updateMatrixWorld(); const pos = m.geometry.getAttribute('position'); const idx = m.geometry.getIndex();
        const count = Math.min(idx.count, m.geometry.drawRange.count); const map = new Map();
        for (let k = 0; k < count; k++) {
          const i = idx.getX(k); let j = map.get(i);
          if (j === undefined) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); j = pts.length; map.set(i, j); pts.push({ x: v.x, y: v.z }); ys.push(v.y); }
          if (k % 3 === 0) tris.push([j]); else tris[tris.length - 1].push(j);
        }
      }
      const G15 = (x, z) => (ground(x, z) ?? 0) + KERB;
      const expected = liftedHeights(pts, tris, G15);
      const vert = { near50: 0, near30: 0, maxOffMesh50: null, maxOffGround30: null, lifts: [], worst: [] };
      pts.forEach((p, i) => {
        const d = flat(p.x, p.y); if (d > 50) return;
        if (G.water.deckAt(p.x, p.y) !== null) return;
        const m = mesh(p.x, p.y); if (m === null) return;
        const lift = expected[i] - G15(p.x, p.y);
        vert.near50++; vert.lifts.push(lift);
        const offMesh = ys[i] - (m + KERB + lift);
        if (vert.maxOffMesh50 === null || Math.abs(offMesh) > Math.abs(vert.maxOffMesh50)) vert.maxOffMesh50 = offMesh;
        if (d <= 30) {
          vert.near30++; const offGround = ys[i] - expected[i];
          if (vert.maxOffGround30 === null || Math.abs(offGround) > Math.abs(vert.maxOffGround30)) vert.maxOffGround30 = offGround;
        }
        if (Math.abs(offMesh) > ${STANDING_TOL}) vert.worst.push({ x: r3(p.x), z: r3(p.y), y: r3(ys[i]), mesh: r3(m), lift: r3(lift), offMesh: r3(offMesh) });
      });
      const ls = vert.lifts.slice().sort((a, c) => a - c);
      const vertices = { near50: vert.near50, near30: vert.near30, maxOffMesh50: r3(vert.maxOffMesh50), maxOffGround30: vert.maxOffGround30 === null ? null : +vert.maxOffGround30.toFixed(4),
        lifted: { n: ls.filter((l) => l > 0.01).length, max: r3(ls.at(-1) ?? 0), p90: r3(ls[Math.floor(ls.length * 0.9)] ?? 0) }, worst: vert.worst.slice(0, 10) };
      // ----- the pavement collider, from above (p0's 1.4 m "kerb") -----
      const body = G.pavements.body;
      const ray = (x, z) => body ? G.world.castRay({ origin: { x, y: (ground(x, z) ?? 0) + 6, z }, dir: { x: 0, y: -1, z: 0 } }, 12, true, undefined, undefined, undefined, undefined, (c) => c.parent()?.handle === body.handle) : null;
      // The top triangle under (x, z) and its barycentric weights, for splitting a miss.
      const under = (x, z) => {
        for (const t of tris) {
          const [a, b2, c] = t.map((i) => pts[i]);
          const det = (b2.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b2.y - a.y); if (Math.abs(det) < 1e-9) continue;
          const u = ((x - a.x) * (c.y - a.y) - (c.x - a.x) * (z - a.y)) / det, w = ((b2.x - a.x) * (z - a.y) - (x - a.x) * (b2.y - a.y)) / det;
          if (u >= -1e-6 && w >= -1e-6 && u + w <= 1 + 1e-6) return { t, wts: [1 - u - w, u, w] };
        }
        return null;
      };
      const stats = (a) => { const s = a.slice().sort((x, y) => x - y); const at = (q) => r3(s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? null);
        return { n: s.length, min: r3(s[0] ?? null), p50: at(0.5), p90: at(0.9), max: r3(s.at(-1) ?? null), over025: s.filter((v) => Math.abs(v) > ${KERB_TOL}).length }; };
      const list = [], over = []; const byCause = { lift: 0, chord: 0, rest: 0 };
      // A person on the paving stands at their ground + KERB (main.ts's pedestrians' ground): the
      // paving's top over their feet.
      const person = [];
      for (let dx = -30; dx <= 30; dx++) for (let dz = -30; dz <= 30; dz++) {
        const x = P.x + dx, z = P.z + dz; if (Math.hypot(dx, dz) > 30 || !pav(x, z)) continue;
        if (G.water.deckAt(x, z) !== null) continue;
        const h = ray(x, z); const gy = ground(x, z); const m = mesh(x, z); if (!h || gy === null || m === null) continue;
        const top = (gy + 6) - h.timeOfImpact; const above = top - gy; list.push(above);
        person.push(above - KERB);
        if (Math.abs(above) <= ${KERB_TOL}) continue;
        const tri = under(x, z);
        let lift = 0, chord = 0;
        if (tri) tri.t.forEach((i, k) => { const p = pts[i]; const gv = ground(p.x, p.y) ?? 0; lift += tri.wts[k] * (expected[i] - gv - KERB); chord += tri.wts[k] * gv; });
        if (tri) chord -= gy;
        const rest = above - KERB - lift - chord;
        const cause = Math.abs(rest) > Math.max(Math.abs(lift), Math.abs(chord)) ? 'rest' : Math.abs(lift) >= Math.abs(chord) ? 'lift' : 'chord';
        byCause[cause]++;
        // The paving's triangle there: its longest side (a long one bridges the mesh's creases).
        const side = tri ? Math.max(...tri.t.map((i, k) => { const a = pts[i], c = pts[tri.t[(k + 1) % 3]]; return Math.hypot(a.x - c.x, a.y - c.y); })) : null;
        over.push({ x: r3(x), z: r3(z), above: r3(above), lift: r3(lift), chord: r3(chord), rest: r3(rest), triangleSideM: r3(side) });
      }
      // The kerb itself: the top edge of every kerb face within 30 m, every 0.5 m (its vertices are the
      // paving's ring vertices, so between them it is the chord of a 4 m side at most).
      const kerbMesh = G.pavements.meshes.find((m) => m.material === G.pavements.kerbMaterial);
      const kerbTop = [];
      if (kerbMesh) {
        kerbMesh.updateMatrixWorld(); const kp = kerbMesh.geometry.getAttribute('position'); const edges = Math.floor(kerbMesh.geometry.drawRange.count / 12);
        const a = new V(), c = new V();
        for (let e = 0; e < edges; e++) {
          a.fromBufferAttribute(kp, 4 * e).applyMatrix4(kerbMesh.matrixWorld); c.fromBufferAttribute(kp, 4 * e + 1).applyMatrix4(kerbMesh.matrixWorld);
          const isNear = flat((a.x + c.x) / 2, (a.z + c.z) / 2) <= 30; if (!isNear) continue;
          const n = Math.max(1, Math.round(Math.hypot(c.x - a.x, c.z - a.z) / 0.5));
          for (let k = 0; k <= n; k++) {
            const t = k / n; const x = a.x + (c.x - a.x) * t, z = a.z + (c.z - a.z) * t;
            if (G.water.deckAt(x, z) !== null) continue;
            const gy = ground(x, z), m = mesh(x, z); if (gy === null || m === null) continue;
            kerbTop.push(a.y + (c.y - a.y) * t - gy);
          }
        }
      }
      const bins = { upTo025: 0, upTo05: 0, upTo1: 0, over1: 0 };
      for (const v2 of list) { const k = Math.abs(v2) <= ${KERB_TOL} ? 'upTo025' : Math.abs(v2) <= 0.5 ? 'upTo05' : Math.abs(v2) <= 1 ? 'upTo1' : 'over1'; bins[k]++; }
      const rays = list.length === 0 ? null : { n: list.length, max: r3(Math.max(...list)), min: r3(Math.min(...list)), bins, misses: over.length,
        over: over.sort((p, q) => Math.abs(q.above) - Math.abs(p.above)).slice(0, 20), overByCause: byCause,
        after: stats(list), kerb: stats(kerbTop),
        person: { ...stats(person), over010: person.filter((s) => Math.abs(s) > ${STANDING_TOL}).length } };
      // ----- a section across the street through the point: the paving's top over the asphalt -----
      const across = (O, street) => Array.from({ length: 33 }, (_, i) => i - 16).map((k) => {
        const n = { x: -street.dir.z, z: street.dir.x }; const x = O.x + n.x * k, z = O.z + n.z * k; const m = mesh(x, z); const onPav = pav(x, z);
        const h = onPav ? ray(x, z) : null; const gy = ground(x, z);
        return { k, pav: onPav, asphalt: r3(m === null ? null : m + 0.1), pavTop: h && gy !== null ? r3(gy + 6 - h.timeOfImpact) : null,
          stepOverAsphalt: h && gy !== null && m !== null ? r3(gy + 6 - h.timeOfImpact - m - 0.1) : null };
      });
      const section = hit ? across(P, hit) : null;
      // And through the paving nearest the point within 50 m (p1's street has none within 16 m of
      // the point; its paving is the report's pinned one, 25 m off), across the street nearest it.
      let paved = null;
      for (let dx = -50; dx <= 50; dx++) for (let dz = -50; dz <= 50; dz++) {
        const d = Math.hypot(dx, dz); const x = P.x + dx, z = P.z + dz;
        const isCloser = d <= 50 && (paved === null || d < paved.d); if (!isCloser || !pav(x, z) || G.water.deckAt(x, z) !== null) continue;
        paved = { x, z, d };
      }
      const pavedHit = paved ? g.nearest({ x: paved.x, y: 0, z: paved.z }, 30, (s) => !s.line.xid && !s.elev) : null;
      const pavedSection = paved && pavedHit ? { at: { ...geo(paved.x, paved.z), dist: Math.round(paved.d) }, segId: pavedHit.seg.id, rows: across(paved, pavedHit) } : null;
      return { P: { x: r3(P.x), z: r3(P.z) },
        street: hit ? { segId: hit.seg.id, s: hit.s, dx: hit.dir.x, dz: hit.dir.z, width: hit.seg.line.width, kind: hit.seg.line.kind } : null,
        groundY: r3(ground(P.x, P.z)), surfaceAt: r3(mesh(P.x, P.z)), demGround: r3(demGround(P.x, P.z)),
        poles, polesExcluded: excluded, vertices, rays, section, pavedSection };
    })()`);
    r.people = people;
    const record: Record<string, unknown> = { ...r };
    // p0's 50 m are known to hold lamps, signal poles, posts, pavement vertices and people (the
    // report, and every run since): none seen there means the read broke (a private field renamed),
    // so it fails rather than reads n/a. p1 and p2 may hold none of some kinds.
    const isP0 = tag === "p0-control";
    const unseen: Verdict = isP0 ? false : null;
    const byKind = (kind: string) => r.poles.filter((p) => p.kind === kind);
    for (const kind of ["lamp", "signalPole", "post"]) {
      const list = byKind(kind);
      const worst = list.reduce<Pole | null>(
        (w, p) => (w && Math.abs(w.off) >= Math.abs(p.off) ? w : p),
        null,
      );
      const seen = list.length > 0;
      check(
        `${tag}: ${kind}s within 50 m ${seen ? "" : "(none seen) "}stand on the mesh ±${STANDING_TOL} m`,
        seen ? list.every((p) => Math.abs(p.off) <= STANDING_TOL) : unseen,
        {
          n: list.length,
          worst,
        },
      );
    }
    const standing = r.people.filter((p) => p.standing);
    const walking = r.people.filter((p) => !p.standing);
    const worstOff = (list: Spot["people"]) => list.reduce((w, p) => Math.max(w, Math.abs(p.off)), 0);
    // Nobody standing in 20 s can happen; nobody at all at p0 is the read broken.
    const noPeople = r.people.length === 0 ? unseen : null;
    check(
      `${tag}: standing people within 50 m ${standing.length ? "" : "(none seen) "}on the mesh ±${STANDING_TOL} m`,
      standing.length > 0 ? standing.every((p) => Math.abs(p.off) <= STANDING_TOL) : noPeople,
      {
        looks: standing.length,
        people: new Set(standing.map((p) => p.id)).size,
        worstOff: worstOff(standing),
        // Walking people follow the ground every 0.25 s (PR 4 makes it every frame): reported only.
        walking: {
          looks: walking.length,
          worstOff: worstOff(walking),
          over010: walking.filter((p) => Math.abs(p.off) > STANDING_TOL).length,
        },
      },
    );
    const hasVertices = r.vertices.near50 > 0;
    check(
      `${tag}: pavement vertices within 50 m ${hasVertices ? "" : "(none) "}at mesh + KERB + lift ±${STANDING_TOL} m`,
      hasVertices ? Math.abs(r.vertices.maxOffMesh50 ?? 1) <= STANDING_TOL : unseen,
      { n: r.vertices.near50, maxOff: r.vertices.maxOffMesh50, lifted: r.vertices.lifted },
    );
    if (isP0) {
      check(
        `${tag}: pavement vertices within 30 m at groundY + KERB + lift ±${VERTEX_TOL} m`,
        r.vertices.near30 > 0 && Math.abs(r.vertices.maxOffGround30 ?? 1) <= VERTEX_TOL,
        {
          n: r.vertices.near30,
          maxOff: r.vertices.maxOffGround30,
        },
      );
      checkPaving(tag, r);
    }
    const isMoat = tag === "p1-float" || tag === "p2-sunk";
    if (isMoat) checkSection(tag, r);
    if (isMoat) await shotHigh(b, tag, r);
    await shotPavement(b, tag, r);
    const car = await placedCar(b, tag, r);
    record.car = car;
    if (isP0) {
      const isStill = car !== null && car.placed && car.stopped;
      check(
        `${tag}: a placed car, stopped, has its origin at its model's height over the asphalt ±${STANDING_TOL} m`,
        isStill && Math.abs(car.originOff ?? 1) <= STANDING_TOL,
        car,
      );
    }
    await checkLogs(tag, b);
    (result.spots as Record<string, unknown>)[tag] = record;
  } finally {
    await b.close();
  }
}

/** The larger of a set's two ends, unsigned. */
const reach = (s: Stats) => Math.max(Math.abs(s.max ?? 0), Math.abs(s.min ?? 0));

/**
 * p0's paving within 30 m (design §7.2 PR 1 bar 5): the collider from above and the kerb faces' top
 * edges within 0.25 m of groundY, as the car meets them, and the paving's top within ±0.10 m of the
 * feet of a person standing on it (groundY + KERB), as people stand on it. All of them hold only with
 * the paving cut along the mesh's creases (meshCreases.ts): long triangles from the ring alone span
 * p0's cut, and before that cut the collider stood up to 1.41 m over the ground and people sank up to
 * 1.26 m into the paving (knowledge/terrain-and-geoid.md「歩道を折れ目で切る」).
 */
function checkPaving(tag: string, r: Spot): void {
  const rays = r.rays;
  const hasRays = rays !== null && rays.n > 0;
  if (!hasRays) {
    check(`${tag}: the pavement collider within 30 m was hit from above`, false, rays);
    return;
  }
  check(`${tag}: the pavement collider within 30 m within ${KERB_TOL} m of groundY`, rays.misses === 0, {
    n: rays.n,
    max: rays.max,
    min: rays.min,
    misses: rays.misses,
    bins: rays.bins,
    overByCause: rays.overByCause,
    worst: rays.over.slice(0, 5),
  });
  const hasKerb = rays.kerb.n > 0;
  check(
    `${tag}: the kerb's top edge within 30 m ${hasKerb ? "" : "(none) "}within ${KERB_TOL} m of groundY`,
    hasKerb && rays.kerb.over025 === 0,
    rays.kerb,
  );
  const onPaving = r.people.filter((p) => p.pav && p.overPaving !== null);
  check(
    `${tag}: a person on the paving within 30 m (groundY + KERB) on its top ±${STANDING_TOL} m`,
    reach(rays.person) <= STANDING_TOL,
    {
      // Paving top − feet on the 1 m grid: positive is sunk into it.
      grid: rays.person,
      // People seen on the paving within 50 m: feet − the paving's top (negative is sunk).
      seen: {
        looks: onPaving.length,
        standing: onPaving.filter((p) => p.standing).length,
        worstSink: onPaving.reduce((w, p) => Math.min(w, p.overPaving ?? 0), 0),
      },
    },
  );
}

/**
 * PR 3's bar at p1 and p2: across the street through the point and through the paving nearest it
 * within 50 m, the paving's top over the asphalt is the drawn kerb's 0.05 m ±0.10 m wherever there is
 * paving. p2 had no paving within 50 m in PR 1's runs: none is n/a, not a pass.
 */
function checkSection(tag: string, r: Spot): void {
  const rows = [...(r.section ?? []), ...(r.pavedSection?.rows ?? [])];
  const steps = rows
    .filter((s) => s.pav && s.stepOverAsphalt !== null)
    .map((s) => s.stepOverAsphalt as number);
  const hasPaving = steps.length > 0;
  check(
    `${tag}: the paving's top over the asphalt across the street ${hasPaving ? "" : "(no paving within 50 m) "}${PAVING_OVER_ASPHALT} ±${STANDING_TOL} m`,
    hasPaving ? steps.every((s) => Math.abs(s - PAVING_OVER_ASPHALT) <= STANDING_TOL) : null,
    {
      n: steps.length,
      min: hasPaving ? Math.min(...steps) : null,
      max: hasPaving ? Math.max(...steps) : null,
      street: r.street,
      paved: r.pavedSection ? { at: r.pavedSection.at, segId: r.pavedSection.segId } : null,
    },
  );
}

/**
 * floating/probe.mts's `high` shot (the report's p2-sunk-high.png: the revetment by the moat): 12 m
 * back along the nearest street and 9 m aside, 7 m over the mesh at the point, looking at it.
 */
async function shotHigh(b: Browser, tag: string, r: Spot): Promise<void> {
  const st = r.street;
  if (!st) return;
  await b.evaluate(`(() => { ${HELP} const P = { x: ${r.P.x}, z: ${r.P.z} }; const d = { x: ${st.dx}, z: ${st.dz} };
    G.setDebugCamera((cam) => { const n = { x: -d.z, z: d.x }; const y0 = mesh(P.x, P.z);
      cam.position.set(P.x - d.x * 12 + n.x * 9, y0 + 7, P.z - d.z * 12 + n.z * 9); cam.lookAt(P.x, y0, P.z); cam.fov = 60;
      cam.updateProjectionMatrix(); cam.updateMatrixWorld(); }); })()`);
  await b.sleep(2500);
  await b.screenshot(join(shots, `${tag}-high.png`));
}

/** The report's pavement shot: from 8 m off the pinned point towards the street's point, 2.2 m up. */
async function shotPavement(b: Browser, tag: string, r: Spot): Promise<void> {
  const pin = PINNED[tag];
  if (!pin) return;
  await b.evaluate(`(() => { ${HELP} const P = { x: ${r.P.x}, z: ${r.P.z} }; const o = ${JSON.stringify(pin.pavement)};
    G.setDebugCamera((cam) => { const dx = P.x - o.x, dz = P.z - o.z; const L = Math.hypot(dx, dz) || 1;
      const cx = o.x + (dx / L) * 8 + (-dz / L) * 3, cz = o.z + (dz / L) * 8 + (dx / L) * 3; const y0 = mesh(cx, cz);
      cam.position.set(cx, y0 + 2.2, cz); cam.lookAt(o.x, mesh(o.x, o.z) + 0.5, o.z); cam.fov = 60; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); }); })()`);
  await b.sleep(2500);
  await b.screenshot(join(shots, `${tag}-pavement.png`));
}

type CarRead = {
  dist: number;
  speed: number;
  placed: boolean;
  model: string;
  y: number;
  ground: number;
  mesh: number | null;
  /** Its origin over the asphalt (mesh + STREET_LIFT_M), as drawn. */
  overAsphalt: number | null;
  /** Where its model's origin sits over the asphalt on level ground (traffic-ai.ts's pose). */
  baselineOverAsphalt: number;
  /** overAsphalt − baselineOverAsphalt: the bar's ±0.10 m. */
  originOff: number | null;
  /** Reported beside it: the ground the car keeps (c.ground) against the mesh. */
  groundOffMesh: number | null;
};
/**
 * The report's car: put 40, 25 and 55 m back along the street at 4 m/s (placeCar takes one per update),
 * the one placed (traffic-ai.ts's `placed` mark: not a car the traffic spawned meanwhile) nearest the
 * point followed from the side; read once it has stood still for 1 s (p0), or shot where the report's
 * was (p1, 11 m short), else after 25 s. Judged by its drawn origin over the asphalt against where its
 * model's origin sits on level ground: a model's origin is on the ground, a low car's 0.86 m above it
 * (traffic-ai.ts, `c.ground + (c.vehicle ? 0 : 0.86)`), so 0.76 m over the asphalt, the report's
 * 0.73–0.77 m. Why not c.ground − mesh: c.ground is the value under test.
 */
async function placedCar(
  b: Browser,
  tag: string,
  r: Spot,
): Promise<(CarRead & { stopped: boolean; file: string | null }) | null> {
  const st = r.street;
  const pin = PINNED[tag];
  const isWide = st !== null && st.width >= 4;
  if (!pin || !isWide) return null;
  await b.evaluate(`(() => { window.__before = new Set(window.__game.traffic.objects()); })()`);
  for (const ds of [-40, -25, -55]) {
    await b.evaluate(
      `(() => { const G = window.__game; const seg = G.getRoadGraph().segments.find((s) => s.id === ${st.segId}); if (seg) G.traffic.placeCar(seg, ${st.s} + ${ds}, 4); })()`,
    );
    await b.sleep(700);
  }
  const found = await b.evaluate<boolean>(`(() => { ${HELP} const P = { x: ${r.P.x}, y: 0, z: ${r.P.z} };
    const fresh = G.traffic.cars.filter((c) => c.placed && !window.__before.has(c.object)).map((c) => c.object);
    fresh.sort((a, c) => Math.hypot(a.position.x - P.x, a.position.z - P.z) - Math.hypot(c.position.x - P.x, c.position.z - P.z));
    window.__floatCar = fresh[0] ?? null; if (!window.__floatCar) return false;
    G.setDebugCamera((cam) => { const o = window.__floatCar; const p = o.position; const e = o.matrixWorld.elements; const L = Math.hypot(e[8], e[10]) || 1; const fx = e[8] / L, fz = e[10] / L;
      const n = { x: -fz, z: fx }; const cx = p.x + n.x * 6.5, cz = p.z + n.z * 6.5; const y0 = mesh(cx, cz) ?? p.y - 0.8;
      cam.position.set(cx, y0 + 0.8, cz); cam.lookAt(p.x, (mesh(p.x, p.z) ?? y0) + 0.6, p.z); cam.fov = 45; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); });
    return true; })()`);
  if (!found) return null;
  const READ = `(async () => { ${HELP} const P = { x: ${r.P.x}, z: ${r.P.z} }; const o = window.__floatCar; const p = o.position;
    const { STREET_LIFT_M } = await import(new URL('src/world/terrainSurface.ts', location.href).href);
    const c = G.traffic.cars.find((k) => k.object === o); if (!c) return null; const m = mesh(p.x, p.z);
    const baseline = (c.vehicle ? 0 : 0.86) - STREET_LIFT_M; const over = m === null ? null : p.y - m - STREET_LIFT_M;
    const replay = o.userData.replay ?? {};
    return { dist: Math.round(Math.hypot(p.x - P.x, p.z - P.z)), speed: +c.speed.toFixed(3), placed: c.placed === true, model: replay.kind ?? replay.type ?? '?',
      y: r3(p.y), ground: r3(c.ground), mesh: r3(m), overAsphalt: r3(over), baselineOverAsphalt: r3(baseline),
      originOff: over === null ? null : r3(over - baseline), groundOffMesh: m === null ? null : r3(c.ground - m) }; })()`;
  let still = 0;
  let last: CarRead | null = null;
  for (let i = 0; i < 125; i++) {
    const now = await b.evaluate<CarRead | null>(READ);
    if (!now) break;
    last = now;
    still = now.speed < 0.05 ? still + 1 : 0;
    const isShotHere = pin.carShotDistM !== null && now.dist <= pin.carShotDistM;
    const isStopped = pin.carShotDistM === null && still >= 5;
    if (isShotHere || isStopped) break;
    await b.sleep(200);
  }
  if (!last) return null;
  const file = join(shots, `${tag}-car.png`);
  await b.screenshot(file);
  const after = await b.evaluate<CarRead | null>(READ);
  return { ...(after ?? last), stopped: (after ?? last).speed < 0.05, file };
}

// ---------- 3. perf ----------
type PerfRow = {
  region: string;
  points: number;
  oldMs: number;
  newMs: number;
  ratio: number;
  newFaster: number;
  maxChange: number;
  nulls: { old: number; new: number };
};
async function perf(): Promise<void> {
  const b = await open(
    url({ seed: "20261006", start: "35.681236,139.767125", time: "night", weather: "rain" }),
  );
  try {
    await b.sleep(26000);
    const MEASURE = (region: string) => `(async () => { ${HELP}
      const frame = () => new Promise(requestAnimationFrame);
      const points = G.getRoadGraph().segments.flatMap((s) => s.pts.map((p) => new V(p.x, 0, p.z)));
      const q = { old: (p) => demGround(p.x, p.z), new: (p) => G.groundY(p.x, p.z) };
      let maxChange = 0; const nulls = { old: 0, new: 0 };
      for (const p of points) { const a = q.old(p), c = q.new(p); if (a === null) nulls.old++; if (c === null) nulls.new++;
        if (a !== null && c !== null) maxChange = Math.max(maxChange, Math.abs(a - c)); }
      // 4 passes a timing: performance.now() is coarse next to one pass of a few ms.
      const run = (mode) => { let sum = 0; for (let k = 0; k < 4; k++) for (const p of points) sum += q[mode](p) ?? 0; return sum; };
      for (let i = 0; i < 4; i++) { run('old'); run('new'); await frame(); }
      const ms = { old: [], new: [] }; let newFaster = 0;
      for (let repeat = 0; repeat < 24; repeat++) {
        await frame(); const t = {};
        for (const mode of repeat % 2 === 0 ? ['old', 'new'] : ['new', 'old']) { const s = performance.now(); run(mode); t[mode] = (performance.now() - s) / 4; ms[mode].push(t[mode]); }
        if (t.new < t.old) newFaster++;
      }
      const med = (a) => { const s = a.slice().sort((x, y) => x - y); return (s[11] + s[12]) / 2; };
      return { region: '${region}', points: points.length, oldMs: +med(ms.old).toFixed(3), newMs: +med(ms.new).toFixed(3), ratio: +(med(ms.new) / med(ms.old)).toFixed(3), newFaster, maxChange: +maxChange.toFixed(3), nulls };
    })()`;
    const rows: PerfRow[] = [await b.evaluate<PerfRow>(MEASURE("tokyo"))];
    await b.evaluate(
      `window.__game.debug.roads.warp({ name: 'QA ground Azuma', kind: 'QA', lat: 35.7101, lon: 139.8015 })`,
    );
    for (let i = 0; i < 360; i++) {
      const isDone = await b.evaluate<boolean>(
        `(() => { const G = window.__game; const l = G.debug.logs.query({ event: 'warp_landed' }).at(-1); return l?.to === 'QA ground Azuma' && !G.debug.roads.input().loading; })()`,
      );
      if (isDone) break;
      await b.sleep(250);
    }
    await b.sleep(15000);
    rows.push(await b.evaluate<PerfRow>(MEASURE("azuma")));
    result.perf = rows;
    for (const row of rows)
      check(`perf ${row.region}: groundY within ${PERF_RATIO}× the DEM's path`, row.ratio <= PERF_RATIO, row);
    await checkLogs("perf", b);
  } finally {
    await b.close();
  }
}

// ---------- 4. decks ----------
/** The expressway's terrainAt against base's (m): the same surface by another formula (design §7 PR 2). */
const XW_TOL = 0.002;

type BridgeEnd = {
  /** The segment's two ends (lat/lon to 1e-5°) and which end of the span: the same across builds. */
  key: string;
  lat: number;
  lon: number;
  deck: number;
  beyond: number;
  /** deck − beyond: the asphalt over the deck's end over the asphalt 2 m on. */
  step: number;
  /** deck − the drawn ground under the end itself (null where none is drawn there). */
  offGround?: number | null;
  /** Whether the span ends at its segment's end (a node) rather than inside it. */
  atNode?: boolean;
  /** Whether the point 2 m on is on this span's own deck (a node's end): measured, not a joint. */
  ownDeckAhead?: boolean;
};
type Bridges = {
  spans: number;
  ends: BridgeEnd[];
  /** joint: another span's deck 2 m on; mirror: the page's copy of deckAt's test disagreed with it. */
  skipped: { joint: number; wet: number; noGround: number; mirror?: number };
  maxAbsStep: number | null;
  /**
   * PR 1's measure: street centre lines on and off a deck (their nodes included), groundY off − deck
   * on, |step| for max and p50; with --before, part of the bar per page (checkBridgesAgainstBase).
   */
  pr1: {
    n: number;
    p50: number | null;
    max: number | null;
    over03: number;
    worst: Array<{ lat: number; lon: number; step: number }>;
  };
};
type DecksRead = Bridges & {
  /** With --ground-moves: the expressway's terrainAt against the base run's, measured only. */
  xwVsBefore?: { common: number; maxAbs: number; maxLoose: number; nullFlips: number };
  xw: null | {
    chunks: number;
    samples: number;
    /** Samples whose grid cell has a vertex in a tile not loaded (base's could read a 0 there). */
    loose: number;
    nulls: { real: number; old: number };
    /** |terrainAt − base's formula| over the samples with every tile loaded, and over the rest. */
    maxVsOld: number | null;
    maxVsOldLoose: number | null;
    /** |terrainAt − drawnHeightAt + geoid| (0 once terrainAt is the drawn ground). */
    maxVsDrawn: number | null;
    /** A cut's wall top (DEM, groundAt) − the drawn ground's top over the same reach, per ring and side. */
    cut: { sides: number; min: number | null; max: number | null };
    /** key (chunk|ring|offset) → [terrainAt, loose 0/1], for the run after. */
    values: Record<string, [number | null, number]>;
  };
};

/** Page code: every bridge span's two ends against the drawn ground 2 m on (Bridges). */
const BRIDGES = `(() => {
  const W = G.water; const wg = W.graph; const toCur = W.deckToCurrent;
  const ends = []; const skipped = { joint: 0, wet: 0, noGround: 0, mirror: 0 };
  const ll = (v) => { const p = v.clone().applyMatrix4(toCur); const q = geo(p.x, p.z); return q.lat.toFixed(5) + ',' + q.lon.toFixed(5); };
  // water.ts deckAt's test (deckHit: nearestOnSegment, dist ≤ half, s in [s0, s1], not past an end
  // the span marks open) for one span, in the decks' frame. Why not deckAt: it answers a height, not
  // whose; at a node a span's own end answers for the point 2 m past it where another span reaches
  // the node (nearestOnSegment clamps to the node, 2 m ≤ half), and such an end is no joint. A build
  // without span.open (before PR 3) clamps at every node, as its deckAt did.
  const covers = (span, p) => {
    const pts = span.seg.pts; const last = pts.length - 1; let best = { s: 0, dist: Infinity, past: 0 };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]; const ex = pts[i].x - a.x, ez = pts[i].z - a.z; const len = Math.hypot(ex, ez);
      if (len < 1e-6) continue;
      const along = ((p.x - a.x) * ex + (p.z - a.z) * ez) / len; const t = Math.min(len, Math.max(0, along));
      const dist = Math.hypot(a.x + (ex / len) * t - p.x, a.z + (ez / len) * t - p.z);
      if (dist < best.dist) best = { s: span.seg.cum[i - 1] + t, dist, past: i === 1 && along < 0 ? along : i === last && along > len ? along - len : 0 };
    }
    const open = span.open ?? [false, false];
    const isPastOpenEnd = (open[0] && best.past < 0) || (open[1] && best.past > 0);
    return best.dist <= span.half && best.s >= span.s0 && best.s <= span.s1 && !isPastOpenEnd;
  };
  if (wg) for (const span of W.spans) {
    const seg = span.seg; const name = ll(seg.pts[0]) + '>' + ll(seg.pts[seg.pts.length - 1]);
    for (const end of ['s0', 's1']) {
      const s = span[end]; const way = end === 's0' ? -1 : 1;
      const { pos: at, dir } = wg.sample(seg, s, new V(), new V());
      const sb = s + way * 2;
      const isAlong = sb >= 0 && sb <= seg.length;
      const ahead = isAlong ? wg.sample(seg, sb, new V()).pos : at.clone().addScaledVector(dir, way * 2);
      const h = end === 's0' ? span.heights[0] : span.heights[span.heights.length - 1];
      const e = new V(at.x, h, at.z).applyMatrix4(toCur); const b = ahead.clone().applyMatrix4(toCur);
      const isDeckAhead = W.deckAt(b.x, b.z) !== null;
      const pd = new V(b.x, 0, b.z).applyMatrix4(W.currentToDeck); // as deckAt reads the point
      const isOwnCover = covers(span, pd); const isOtherCover = W.spans.some((o) => o !== span && covers(o, pd));
      if (isDeckAhead !== (isOwnCover || isOtherCover)) { skipped.mirror++; continue; }
      if (isOtherCover) { skipped.joint++; continue; }
      if (W.isWaterLocal(b.x, b.z)) { skipped.wet++; continue; }
      // On its own deck, groundY there answers the deck: only the mesh is the ground 2 m on.
      const gy = mesh(b.x, b.z) ?? (isOwnCover ? null : ground(b.x, b.z));
      if (gy === null) { skipped.noGround++; continue; }
      const q = geo(e.x, e.z);
      // Why the step is left: the deck off the ground at its own end (it ends short of its bank, at a
      // segment's node), or the ground falling away past a bank that is the top of a rise.
      const under = mesh(e.x, e.z); const atNode = s <= 1e-6 || s >= seg.length - 1e-6;
      ends.push({ key: name + '|' + end, lat: q.lat, lon: q.lon, deck: r3(e.y), beyond: r3(gy), step: r3(e.y - gy), offGround: under === null ? null : r3(e.y - under), atNode, ownDeckAhead: isOwnCover });
    }
  }
  ends.sort((a, c) => Math.abs(c.step) - Math.abs(a.step));
  const maxAbsStep = ends.length === 0 ? null : Math.abs(ends[0].step);
  // PR 1's measure (knowledge/terrain-and-geoid.md, review-1306z probe4): every street centre line
  // every 0.5 m, where it passes on or off a deck, groundY off it − the deck on it. Each segment's two
  // nodes are samples too: a deck that ends at a node (deckHit, PR 3) is left between the node and the
  // next segment's first sample, which a segment's own samples alone never see.
  const crossings = [];
  for (const seg of G.getRoadGraph().segments) {
    if (seg.line.xid !== undefined || seg.elev) continue;
    const at = (x, z) => ({ x, z, deck: W.deckAt(x, z) });
    const first = seg.pts[0], last = seg.pts[seg.pts.length - 1];
    const samples = [at(first.x, first.z)];
    for (let i = 0; i + 1 < seg.pts.length; i++) {
      const a = seg.pts[i], c = seg.pts[i + 1]; const n = Math.max(1, Math.round(Math.hypot(c.x - a.x, c.z - a.z) / 0.5));
      for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; samples.push(at(a.x + (c.x - a.x) * t, a.z + (c.z - a.z) * t)); }
    }
    samples.push(at(last.x, last.z));
    for (let k = 1; k < samples.length; k++) {
      const prev = samples[k - 1], cur = samples[k];
      const isEdge = (prev.deck === null) !== (cur.deck === null);
      if (!isEdge) continue;
      const on = cur.deck === null ? prev : cur, off = cur.deck === null ? cur : prev; const gy = ground(off.x, off.z);
      if (gy !== null && mesh(off.x, off.z) !== null) crossings.push({ ...geo(off.x, off.z), step: r3(gy - on.deck) });
    }
  }
  const abs = crossings.map((e) => Math.abs(e.step)).sort((p, q) => p - q);
  crossings.sort((p, q) => Math.abs(q.step) - Math.abs(p.step));
  const pr1 = { n: abs.length, p50: abs.length ? abs[Math.floor(abs.length / 2)] : null, max: abs.at(-1) ?? null, over03: abs.filter((v) => v > 0.3).length, worst: crossings.slice(0, 5) };
  return { spans: W.spans.length, ends, skipped, maxAbsStep, pr1 };
})()`;

/** Page code: the expressway decks' terrainAt at their slab edges and a cut's wall reach (DecksRead.xw). */
const EXPRESSWAY = `(async () => {
  const X = G.expressway; if (!X) return null;
  const at = (path) => import(new URL(path, location.href).href);
  const merge = await at('src/world/expresswayMerge.ts'); const bore = await at('src/world/expresswayBore.ts');
  const surf = await at('src/world/terrainSurface.ts'); const tiles = await at('src/geo/tiles.ts'); const cfg = await at('src/config.ts');
  const S = cfg.TERRAIN_SEGMENTS, Z = cfg.TERRAIN_ZOOM; const dem = G.dem;
  // Base's terrainAt: terrainSurface.ts meshOf over dem.heightAt (deleted by PR 2), copied as it was.
  const oldAt = (lat, lon) => {
    const gi = tiles.lonToTileX(lon, Z) * S, gj = tiles.latToTileY(lat, Z) * S;
    const i0 = Math.floor(gi), j0 = Math.floor(gj), u = gi - i0, v = gj - j0;
    const h = (i, j) => dem.heightAt(tiles.tileYToLat(j / S, Z), tiles.tileXToLon(i / S, Z));
    const isNearA = u + v <= 1;
    const c = isNearA ? [h(i0, j0), h(i0 + 1, j0), h(i0, j0 + 1)] : [h(i0 + 1, j0 + 1), h(i0, j0 + 1), h(i0 + 1, j0)];
    if (c.some((x) => x === null)) return null;
    return isNearA ? c[0] + u * (c[1] - c[0]) + v * (c[2] - c[0]) : c[0] + (1 - u) * (c[1] - c[0]) + (1 - v) * (c[2] - c[0]);
  };
  const drawnAt = (lat, lon) => { const h = surf.drawnHeightAt(dem, lat, lon); return h === null ? null : dem.ellipsoidal(lat, lon, h); };
  const isLoose = (lat, lon) => { const i0 = Math.floor(tiles.lonToTileX(lon, Z) * S), j0 = Math.floor(tiles.latToTileY(lat, Z) * S);
    return [[0, 0], [1, 0], [0, 1], [1, 1]].some(([a, b]) => dem.vertex(i0 + a, j0 + b) === null); };
  const localY = (lat, lon, h) => h === null ? null : f.toLocal(lat, lon, h).y;
  const place = { frame: f, ellipsoidal: (lat, lon, h) => dem.ellipsoidal(lat, lon, h) };
  const values = {}; const nulls = { real: 0, old: 0 }; const cut = { sides: 0, min: null, max: null };
  let chunks = 0, samples = 0, loose = 0, maxVsOld = null, maxVsOldLoose = null, maxVsDrawn = null;
  const most = (m, d) => m === null ? d : Math.max(m, d);
  for (const chunk of X.known.values()) {
    chunks++;
    const cr = merge.chunkRings(chunk, place);
    const offsets = [...bore.EMBANKMENT_SIDE_REACH.map((d) => cr.edge + d), ...bore.CUT_WALL_GROUND_REACH.map((d) => cr.hw + d)];
    cr.rings.forEach((r, k) => {
      for (const side of [1, -1]) {
        for (const off of offsets) {
          const g = f.toGeodetic(merge.ringPoint(r, side * off, 0));
          const real = X.terrainAt(g.lat, g.lon), old = oldAt(g.lat, g.lon), drawn = drawnAt(g.lat, g.lon), isL = isLoose(g.lat, g.lon);
          samples++; if (isL) loose++; if (real === null) nulls.real++; if (old === null) nulls.old++;
          values[chunk.id + '|' + k + '|' + (side * off).toFixed(2)] = [real === null ? null : +real.toFixed(5), isL ? 1 : 0];
          if (real !== null && old !== null) { const d = Math.abs(real - old); if (isL) maxVsOldLoose = most(maxVsOldLoose, d); else maxVsOld = most(maxVsOld, d); }
          if (real !== null && drawn !== null) maxVsDrawn = most(maxVsDrawn, Math.abs(real - drawn));
        }
        if (chunk.structure !== 'cut') continue;
        const tops = bore.CUT_WALL_GROUND_REACH.map((d) => { const g = f.toGeodetic(merge.ringPoint(r, side * (cr.hw + d), 0));
          return { dem: localY(g.lat, g.lon, dem.heightAt(g.lat, g.lon)), drawn: localY(g.lat, g.lon, drawnAt(g.lat, g.lon)) }; });
        if (tops.some((t) => t.dem === null || t.drawn === null)) continue;
        const shift = Math.max(...tops.map((t) => t.dem)) - Math.max(...tops.map((t) => t.drawn));
        cut.sides++; cut.min = cut.min === null ? shift : Math.min(cut.min, shift); cut.max = cut.max === null ? shift : Math.max(cut.max, shift);
      }
    });
  }
  const r5 = (v) => v === null ? null : +v.toFixed(5);
  return { chunks, samples, loose, nulls, maxVsOld: r5(maxVsOld), maxVsOldLoose: r5(maxVsOldLoose), maxVsDrawn: r5(maxVsDrawn),
    cut: { sides: cut.sides, min: r3(cut.min), max: r3(cut.max) }, values };
})()`;

/** The bridge ends counted now and not in the base run (entered) and the other way (left), by key. */
function endsMoved(now: Bridges, was: Bridges | undefined): { entered: string[]; left: string[] } | null {
  if (!was) return null;
  const nowKeys = new Set(now.ends.map((e) => e.key));
  const wasKeys = new Set(was.ends.map((e) => e.key));
  return {
    entered: [...nowKeys].filter((k) => !wasKeys.has(k)),
    left: [...wasKeys].filter((k) => !nowKeys.has(k)),
  };
}

async function decks(region: string, at: string): Promise<void> {
  const b = await open(spotUrl(at));
  try {
    const bridges = await b.evaluate<Bridges>(`(() => { ${HELP} return ${BRIDGES}; })()`);
    const xw = await b.evaluate<DecksRead["xw"]>(`(async () => { ${HELP} return await ${EXPRESSWAY}; })()`);
    const r: DecksRead = { ...bridges, xw };
    (result.decks as Record<string, DecksRead>)[region] = r;
    check(`decks ${region}: bridge ends seen`, r.ends.length > 0 ? true : null, {
      spans: r.spans,
      ends: r.ends.length,
      skipped: r.skipped,
      maxAbsStep: r.maxAbsStep,
      worst: r.ends.slice(0, 3),
      pr1: { n: r.pr1.n, p50: r.pr1.p50, max: r.pr1.max, over03: r.pr1.over03 },
      moved: endsMoved(r, before?.decks?.[region]),
    });
    if (before) checkBridgesAgainstBase(`decks ${region}`, r, before.decks?.[region]);
    // An end the copy of deckAt's test (covers) and deckAt disagree on is left out of the bar: none
    // may be, or a change to deckAt would drop ends from the count without a word.
    check(`decks ${region}: deckAt and its copy agree at every end`, r.skipped.mirror === 0, {
      mirror: r.skipped.mirror,
      ends: r.ends.length,
      endsBefore: before?.decks?.[region]?.ends.length ?? null,
    });
    const isXwHere = xw !== null && xw.samples > 0;
    if (isXwHere)
      check(
        `decks ${region}: expressway terrainAt within ${XW_TOL} m of base's formula`,
        (xw.maxVsOld ?? 0) <= XW_TOL,
        {
          chunks: xw.chunks,
          samples: xw.samples,
          loose: xw.loose,
          nulls: xw.nulls,
          maxVsOld: xw.maxVsOld,
          maxVsOldLoose: xw.maxVsOldLoose,
          maxVsDrawn: xw.maxVsDrawn,
          cutWallTopVsDrawn: xw.cut,
        },
      );
    const was = before?.decks?.[region]?.xw?.values;
    if (isXwHere && was) {
      let common = 0;
      let maxAbs = 0;
      let maxLoose = 0;
      let nullFlips = 0;
      for (const [key, [real, isLoose]] of Object.entries(xw.values)) {
        const prior = was[key];
        if (!prior) continue;
        common++;
        const isBothKnown = real !== null && prior[0] !== null;
        if (!isBothKnown) {
          if ((real === null) !== (prior[0] === null)) nullFlips++;
          continue;
        }
        const d = Math.abs(real - prior[0]!);
        if (isLoose || prior[1]) maxLoose = Math.max(maxLoose, d);
        else maxAbs = Math.max(maxAbs, d);
      }
      const vsBase = { common, maxAbs: +maxAbs.toFixed(5), maxLoose: +maxLoose.toFixed(5), nullFlips };
      // A change that moves the ground itself moves terrainAt with it: measured, not judged.
      if (groundMoves) {
        r.xwVsBefore = vsBase;
        process.stdout.write(
          `measure decks ${region}: expressway terrainAt − the base run's ${JSON.stringify(vsBase)}\n`,
        );
      } else {
        check(
          `decks ${region}: expressway terrainAt within ${XW_TOL} m of the base run's`,
          common > 0 ? maxAbs <= XW_TOL : null,
          vsBase,
        );
      }
    }
    await checkLogs(`decks ${region}`, b);
  } finally {
    await b.close();
  }
}

/**
 * A page's bridges against the base run's on the same page (design §7 PR 2, PR 3's review): the
 * largest |step| at a bridge's end no larger, no more places where a street's centre line passes on
 * or off a deck with a step over 0.3 m, and the largest such step no larger. n/a without that page in
 * the base run.
 * Why per page, not the largest over every page as before: one region's worst end hid another's
 * getting worse (SPAWN's end 0.422 → 0.452 m and its crossing 0.294 → 0.86 m under p0's 1.837 m).
 */
function checkBridgesAgainstBase(name: string, now: Bridges, was: Bridges | null | undefined): void {
  const isComparable = was !== undefined && was !== null;
  const endAfter = now.maxAbsStep;
  const endBefore = isComparable ? was.maxAbsStep : null;
  const isEndComparable = endAfter !== null && endBefore !== null;
  check(
    `${name}: the largest step at a bridge's end no larger than the base run's`,
    isEndComparable ? endAfter <= endBefore + 0.0005 : null,
    {
      after: endAfter,
      before: endBefore,
      ends: now.ends.length,
      endsBefore: isComparable ? was.ends.length : null,
    },
  );
  const crossings = {
    after: { n: now.pr1.n, over03: now.pr1.over03, max: now.pr1.max, worst: now.pr1.worst },
    before: isComparable ? { n: was.pr1.n, over03: was.pr1.over03, max: was.pr1.max } : null,
  };
  check(
    `${name}: no more street crossings onto a deck over 0.3 m than the base run's`,
    isComparable ? now.pr1.over03 <= was.pr1.over03 : null,
    crossings,
  );
  const isMaxComparable = isComparable && now.pr1.max !== null && was.pr1.max !== null;
  check(
    `${name}: the largest step where a street crosses onto a deck no larger than the base run's`,
    isMaxComparable ? (now.pr1.max ?? 0) <= (was.pr1.max ?? 0) + 0.0005 : null,
    crossings,
  );
}

// ---------- 5. water ----------
/** The rivers of knowledge/rivers-and-water.md's game run, at their bridges. */
const WATER_PLACES = [
  { tag: "komagata", at: "35.70747,139.79735" },
  { tag: "ryogoku", at: "35.69395,139.78970" },
  { tag: "nihonbashi", at: "35.68405,139.77445" },
  { tag: "ochanomizu", at: "35.69985,139.76400" },
  // The palace moat by p2, whose PNG blanks PR 3 fills from the survey (its surface 6.96–7.00 m).
  { tag: "palace-moat", at: "35.687611,139.758867" },
];
type WaterRead = {
  at: { lat: number; lon: number };
  dist: number;
  /** water.ts levelAt at the water nearest the point: T.P. m, its source and tide share. */
  level: number;
  source: string;
  tide: number;
  /** The drawn surface's vertex nearest that water (nearestShore): T.P. m and tide share. */
  surface: number;
  surfaceTide: number;
  bridges: Bridges;
} | null;

async function water(tag: string, at: string): Promise<void> {
  const b = await open(url({ start: at, time: "day", weather: "clear", seed: "20261110" }));
  try {
    const [lat, lon] = at.split(",").map(Number);
    // The gauges and the water tile there (its shores carry the levels) before reading.
    for (let i = 0; i < 60; i++) {
      const isReady =
        await b.evaluate<boolean>(`(() => { ${HELP} const W = G.water; const P = f.toLocal(${lat}, ${lon}, f.origin.h);
        return W.gaugeList.length > 0 && W.isKnownLocal(P.x, P.z) && [...W.tiles.values()].some((t) => t.shores); })()`);
      if (isReady) break;
      await b.sleep(1000);
    }
    const r = await b.evaluate<WaterRead>(`(async () => { ${HELP}
      const tiles = await import(new URL('src/geo/tiles.ts', location.href).href);
      const { WATER_ZOOM } = await import(new URL('src/world/waterGeometry.ts', location.href).href);
      const W = G.water; const P = f.toLocal(${lat}, ${lon}, f.origin.h); let best = null;
      for (let dz = -120; dz <= 120; dz += 2) for (let dx = -120; dx <= 120; dx += 2) {
        const d = Math.hypot(dx, dz); if (best && d >= best.d) continue;
        if (W.isWaterLocal(P.x + dx, P.z + dz)) best = { x: P.x + dx, z: P.z + dz, d };
      }
      if (!best) return null;
      const g = f.toGeodetic(new V(best.x, 0, best.z));
      const c = W.levelAt(tiles.lonToTileX(g.lon, WATER_ZOOM), tiles.latToTileY(g.lat, WATER_ZOOM));
      const s = W.nearestShore(best.x, best.z); const r4 = (v) => +v.toFixed(4);
      return { at: geo(best.x, best.z), dist: Math.round(best.d), level: r4(c.level), source: c.source, tide: r4(c.tide),
        surface: r4(s.level), surfaceTide: r4(s.tide), bridges: ${BRIDGES} };
    })()`);
    (result.water as Record<string, WaterRead>)[tag] = r;
    const was = before?.water?.[tag];
    const isComparable = r !== null && was !== undefined && was !== null;
    const isSame =
      isComparable &&
      Math.abs(r.level - was.level) <= 0.0005 &&
      r.source === was.source &&
      Math.abs(r.surface - was.surface) <= 0.0005;
    check(
      `water ${tag}: level ${was === undefined ? "read" : "as the base run's"}`,
      r === null ? null : was === undefined ? true : isSame,
      {
        level: r?.level,
        source: r?.source,
        surface: r?.surface,
        before: was ? { level: was.level, source: was.source, surface: was.surface } : null,
        bridgeMaxAbsStep: r?.bridges.maxAbsStep,
        bridgeEndsMoved: r ? endsMoved(r.bridges, was?.bridges) : null,
      },
    );
    if (before && r !== null) checkBridgesAgainstBase(`water ${tag}`, r.bridges, was?.bridges);
    await checkLogs(`water ${tag}`, b);
  } finally {
    await b.close();
  }
}

result.scan = {};
result.spots = {};
result.decks = {};
result.water = {};
try {
  if (phases.includes("scan")) {
    await scan("spawn", SPAWN);
    save();
    await scan("p0", SPOTS[0].at);
    save();
  }
  if (phases.includes("spots")) {
    for (const s of SPOTS.filter((x) => only === null || only.includes(x.tag))) {
      await spot(s.tag, s.at);
      save();
    }
  }
  if (phases.includes("perf")) await perf();
  if (phases.includes("decks")) {
    await decks("spawn", SPAWN);
    save();
    await decks("p0", SPOTS[0].at);
    save();
  }
  if (phases.includes("water")) {
    for (const p of WATER_PLACES) {
      await water(p.tag, p.at);
      save();
    }
  }
} finally {
  save();
}
const failed = checks.filter((c) => c.ok === false);
const unseen = checks.filter((c) => c.ok === null);
const passed = checks.length - failed.length - unseen.length;
process.stdout.write(
  `${passed} passed, ${failed.length} failed, ${unseen.length} with nothing seen; ${join(out, "result.json")}\n`,
);
if (failed.length > 0) process.exit(1);
