// The 都営バス on the road, headless (design toei-bus-gtfs §3.6, knowledge/transit-buses.md). Opens the
// game at Ginza 4-chome and checks, from the page's logs and a per-frame watch of the buses:
//
// 1. preset (?time=day, the bus clock at 60×): over --seconds of play, at least one bus appears,
//    every bus that stands at its pole (not queued; at least one) has its front door within 1.0 m of
//    it (transit_bus_stop doorOffM), no uncaught_error, and no bus in view moves more than 3 m in a frame beyond its speed.
//    Midway the road graph is rebuilt (a new graph: setGraph re-keys every road), and every bus is
//    then checked to lie on its shape (within 25 m, heading its way): the wider re-attach of an
//    adopted car (PR D) must not put a bus on another road. At the stops (PR F): a bus opens its
//    doors, the left and the right indicators are seen, a bus pulls in with its left side 0.2–0.8 m
//    inside the carriageway's edge (transit_bus_stop kerbGapM), every hold for time is within 60 s;
//    the Y post's jam (main.ts `standing >= 6`) with a bus at its stop near the focus is reported.
//    PR G: the road graph's streets a 都営バス route runs on are found (transit_route_cover, at least
//    one round Ginza), no generic route bus (the traffic's own, not a 都営バス) appears on one of them
//    (its street where it is first seen: it may drive onto one later), and no generic bus shows a lit
//    indicator. The cover's build is timed in the page (Transit.rebuildCover) and reported.
// 2. clock: the time presets (evening, then night) are chosen in turn: transit_clock_jump appears and
//    the buses on the road never exceed the cap (Transit.cap) while the detached run out.
// 3. live: リアル時刻 with the page's clock moved to a weekday 08:30 JST and the ODPT feed answered by a
//    feed made here from the bundled timetable (the real feed is empty at night and its trips are not
//    at the shifted clock), until the ledger follows it (transit_source_changed live); then
//    api-public.odpt.org is blocked (Network.setBlockedURLs) and the ledger must go back to the
//    timetable (feed_stale, after FEED_FRESH_MS) with buses still on the road.
//
// Run: pnpm exec tsx scripts/qa/transit-buses.ts [--phases preset,clock,live] [--seconds 120]
//        [--start 35.6717,139.7650] [--base http://localhost:5173/tokyo-od-game/]
//      (just check-transit-buses; a dev server). Writes .qa/transit-buses/result.json; exit 1 on a
//      failed check.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { freePort } from "./ports.ts";
import { log } from "../../src/log.ts";
import type { ToeiBusNetwork, ToeiBusTimetable } from "../../src/transit/data.ts";
import { timetableEntries } from "../../src/transit/ledger.ts";
import { buildTripIndex } from "../../src/transit/tripIndex.ts";

const flag = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const phases = (flag("phases") ?? "preset,clock,live").split(",");
const seconds = Number(flag("seconds") ?? 120);
const start = flag("start") ?? "35.6717,139.7650";
const base = flag("base") ?? "http://localhost:5173/tokyo-od-game/";
const ROOT = join(import.meta.dirname, "..", "..");
/**
 * The most times one trip may be put on the road in a phase: once, once more when it is put back on
 * its reference (replaced), and once after REAPPEAR_HOLD_MS (60 s) in a 120 s phase.
 */
const MAX_APPEARANCES = 3;

type Line = { event: string; level: string; [k: string]: unknown };
type Watch = {
  frames: number;
  seenBusFrames: number;
  maxRawM: number;
  maxExcessM: number;
  worst: { busId: string; rawM: number; excessM: number; dtS: number } | null;
  maxShown: number;
  overCap: number;
  // PR F: at the stops (the snapshot's doors, signal, stage, shift).
  doorsOpened: string[];
  leftFrames: number;
  rightFrames: number;
  maxShiftM: number;
  // The Y post's jam (main.ts: 6 or more cars slower than 1.5 m/s within 80 m of the focus) at the
  // focus, and around each 都営バス at its stop as if the player stood by it; the cars standing on its
  // line within 40 m behind it.
  jamFrames: number;
  maxStanding: number;
  busAtStopFrames: number;
  jamWithBusFrames: number;
  maxStandingWithBus: number;
  maxQueueBehindBus: number;
  // PR G: the generic route buses as first seen (where they appeared), those on a 都営バス street,
  // and the frames a generic bus showed a lit indicator.
  genericBuses: number;
  genericOnRoute: Array<{ x: number; z: number }>;
  genericLitFrames: number;
  // The 都営バス's own metres driven, and of them those on a street the cover counts as on a route:
  // a measure of the cover apart from the bar it feeds (reported, not judged).
  toeiM: number;
  toeiOnRouteM: number;
};

/** Page-side: a watch of the buses every frame (the 3 m rule needs every frame, not a poll). */
const WATCH = `(() => {
  const G = window.__game;
  const st = { frames: 0, seenBusFrames: 0, maxRawM: 0, maxExcessM: 0, worst: null, maxShown: 0, overCap: 0,
    doorsOpened: [], leftFrames: 0, rightFrames: 0, maxShiftM: 0,
    jamFrames: 0, maxStanding: 0, busAtStopFrames: 0, jamWithBusFrames: 0, maxStandingWithBus: 0,
    maxQueueBehindBus: 0, genericBuses: 0, genericOnRoute: [], genericLitFrames: 0,
    toeiM: 0, toeiOnRouteM: 0 };
  // The traffic's own route buses already seen (TrafficAI's cars: read here for the QA only).
  const seenGeneric = new WeakSet();
  let last = new Map();
  let frame = G.getFrame();
  let prevT = performance.now();
  const V = G.camera.position.constructor;
  const tick = (t) => {
    const dtS = (t - prevT) / 1000;
    prevT = t;
    const f = G.getFrame();
    // A recentre moves everything at once: not a jump of a bus.
    if (f !== frame) { frame = f; last = new Map(); }
    const list = G.transit.snapshot();
    st.maxShown = Math.max(st.maxShown, list.length);
    if (list.length > G.transit.cap()) st.overCap++;
    const now = new Map();
    for (const b of list) {
      const seen = G.traffic.isSeen(new V(b.x, b.y, b.z));
      const prev = last.get(b.busId);
      if (prev && prev.seen && seen) {
        const rawM = Math.hypot(b.x - prev.x, b.z - prev.z);
        const excessM = rawM - Math.max(prev.speed, b.speed) * dtS;
        st.maxRawM = Math.max(st.maxRawM, rawM);
        if (excessM > st.maxExcessM) {
          st.maxExcessM = excessM;
          st.worst = { busId: b.busId, rawM, excessM, dtS };
        }
      }
      if (seen) st.seenBusFrames++;
      now.set(b.busId, { x: b.x, z: b.z, speed: b.speed, seen });
    }
    last = now;
    const focus = G.vehicle.position();
    const slow = [];
    G.traffic.forEachCar((o, speed) => {
      if (Math.abs(speed) < 1.5) slow.push(o.position);
    });
    const standingAround = (x, z) => slow.filter((p) => Math.hypot(p.x - x, p.z - z) < 80).length;
    const standing = standingAround(focus.x, focus.z);
    if (standing >= 6) st.jamFrames++;
    st.maxStanding = Math.max(st.maxStanding, standing);
    let busAtStop = false;
    let around = 0;
    let behind = 0;
    for (const b of list) {
      if (b.doors >= 1 && !st.doorsOpened.includes(b.busId)) st.doorsOpened.push(b.busId);
      if (b.signal === "left") st.leftFrames++;
      if (b.signal === "right") st.rightFrames++;
      st.maxShiftM = Math.max(st.maxShiftM, b.shiftM);
      const isAtStop = b.stage !== null && b.stage !== "approach";
      if (!isAtStop) continue;
      busAtStop = true;
      // As if the player stood by this bus: the Y post's count around it, and the cars standing on
      // its line within 40 m behind it (its own queue).
      around = Math.max(around, standingAround(b.x, b.z));
      const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
      const queue = slow.filter((p) => {
        const dx = p.x - b.x, dz = p.z - b.z;
        const along = dx * fx + dz * fz;
        return along < -1 && along > -40 && Math.abs(dx * fz - dz * fx) < 5;
      }).length;
      behind = Math.max(behind, queue);
    }
    if (busAtStop) {
      st.busAtStopFrames++;
      if (around >= 6) st.jamWithBusFrames++;
      st.maxStandingWithBus = Math.max(st.maxStandingWithBus, around);
      st.maxQueueBehindBus = Math.max(st.maxQueueBehindBus, behind);
    }
    for (const c of G.traffic.cars) {
      if (c.pilot) {
        const metres = Math.abs(c.speed) * dtS;
        st.toeiM += metres;
        if (G.transit.carriesRoute(c.seg)) st.toeiOnRouteM += metres;
      }
      const isGenericBus = c.vehicle?.kind === "bus" && !c.pilot;
      if (!isGenericBus) continue;
      const lamps = c.vehicle.lamps;
      const isLit = ["IndicatorL", "IndicatorR"].some((n) => (lamps.get(n)?.emissiveIntensity ?? 0) > 0);
      if (isLit) st.genericLitFrames++;
      if (seenGeneric.has(c)) continue;
      seenGeneric.add(c);
      st.genericBuses++;
      if (G.transit.carriesRoute(c.seg)) st.genericOnRoute.push({ x: c.object.position.x, z: c.object.position.z });
    }
    st.frames++;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__busWatch = st;
  return true;
})()`;

/** The log_schema_invalid lines read from any phase's page (the check at the end), by their text. */
const invalidSeen = new Map<string, Line>();
const linesOf = (logs: string[]): Line[] => {
  const lines = parseLines(logs);
  for (const l of lines) if (l.event === "log_schema_invalid") invalidSeen.set(JSON.stringify(l), l);
  return lines;
};
const parseLines = (logs: string[]): Line[] =>
  logs.flatMap((l) => {
    const at = l.indexOf("{");
    if (at < 0) return [];
    try {
      const parsed = JSON.parse(l.slice(at)) as Line;
      return typeof parsed.event === "string" ? [parsed] : [];
    } catch {
      return [];
    }
  });

const url = (over: Record<string, string>) => {
  const u = new URL(base);
  for (const [key, value] of Object.entries({ seed: "1", weather: "clear", start, ...over }))
    u.searchParams.set(key, value);
  return u.href;
};

type Browser = Awaited<ReturnType<typeof launch>>;

async function ready(b: Browser): Promise<void> {
  for (let i = 0; i < 120; i++) {
    await b.sleep(1500);
    const state = await b.evaluate<string | null>("window.__game?.getState() ?? null").catch(() => null);
    if (state === "ready") break;
  }
  await b.evaluate("window.__game.start()");
}

const sleepS = (b: Browser, s: number) => b.sleep(s * 1000);
const checks: Array<{ name: string; ok: boolean; detail: unknown }> = [];
const check = (name: string, ok: boolean, detail: unknown) => {
  checks.push({ name, ok, detail });
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name} ${JSON.stringify(detail)}\n`);
};
const result: Record<string, unknown> = { start, seconds, phases };
const wallStart = Date.now();

// ---------- 1. preset ----------
if (phases.includes("preset")) {
  const b = await launch(url({ time: "day" }), { port: await freePort(), width: 1280, height: 800 });
  try {
    await ready(b);
    await b.evaluate(WATCH);
    const half = Math.round(seconds / 2);
    await sleepS(b, half);
    const before = await b.evaluate<unknown[]>("window.__game.transit.snapshot()");
    const graphBefore = await b.evaluate<boolean>("(window.__qaGraph = window.__game.getRoadGraph(), true)");
    await b.evaluate("window.__game.debug.roads.rebuild()");
    // The new graph is installed after the worker answers.
    let swapped = false;
    for (let i = 0; i < 40 && !swapped; i++) {
      await sleepS(b, 1);
      swapped = await b.evaluate<boolean>("window.__game.getRoadGraph() !== window.__qaGraph");
    }
    await sleepS(b, 5);
    type Snap = { busId: string; offShapeM: number | null; alignment: number | null; lost: boolean };
    const after = await b.evaluate<Snap[]>("window.__game.transit.snapshot()");
    // The fleet against the cap and the trips it could take, every 5 s (a spawn loop that starves
    // shows as few buses with many trips waiting).
    const fleet: Array<{ shown: number; cap: number; spawnable: number }> = [];
    for (let left = seconds - half; left > 0; left -= 5) {
      await sleepS(b, Math.min(5, left));
      fleet.push(
        await b.evaluate(
          "({ shown: __game.transit.shown(), cap: __game.transit.cap(), spawnable: __game.transit.spawnableNear() })",
        ),
      );
    }
    const watch = await b.evaluate<Watch>("window.__busWatch");
    // PR G: the cover's build on the graph in force, timed in the page (nothing in Transit reads a clock).
    const coverTiming = await b.evaluate<{ ms: number[]; cover: unknown }>(`(() => {
      const ms = [];
      let cover = null;
      for (let i = 0; i < 20; i++) {
        const t = performance.now();
        cover = window.__game.transit.rebuildCover();
        ms.push(performance.now() - t);
      }
      return { ms, cover };
    })()`);
    const lines = linesOf(b.logs);
    const appeared = lines.filter((l) => l.event === "transit_bus_appeared");
    const stops = lines.filter((l) => l.event === "transit_bus_stop");
    const errors = lines.filter((l) => l.event === "uncaught_error");
    const left = lines.filter((l) => l.event === "transit_bus_left");
    const near = stops.filter((l) => Math.abs(Number(l.doorOffM)) <= 1);
    const offShape = after.filter(
      (s) => s.offShapeM !== null && (s.offShapeM > 25 || (s.alignment ?? 1) < 0.7),
    );
    result.preset = {
      appeared: appeared.length,
      stops: stops.map((l) => ({
        busId: l.busId,
        stopId: l.stopId,
        kind: l.kind,
        doorOffM: l.doorOffM,
        errM: l.errM,
        dwellS: l.dwellS,
        holdS: l.holdS,
        yieldS: l.yieldS,
        shiftM: l.shiftM,
        kerbGapM: l.kerbGapM,
        queued: l.queued,
      })),
      left: countBy(left, "reason"),
      lost: lines.filter((l) => l.event === "transit_route_lost").length,
      bridged: lines.filter((l) => l.event === "transit_route_bridged").length,
      jumps: lines.filter((l) => l.event === "transit_clock_jump").map((l) => [l.kind, l.kept, l.detached]),
      errors: errors.map((l) => l.error ?? l.message),
      watch,
      graphSwap: { swapped, graphBefore, busesBefore: before.length, after, offShape },
      fleet,
      schemaInvalid: lines.filter((l) => l.event === "log_schema_invalid").length,
    };
    const covers = lines.filter((l) => l.event === "transit_route_cover");
    const sortedMs = coverTiming.ms.toSorted((x, y) => x - y);
    (result.preset as Record<string, unknown>).cover = {
      // The graphs met in play (before the timing's rebuilds, which log too).
      graphs: covers.slice(0, Math.max(0, covers.length - coverTiming.ms.length)).map((l) => ({
        streets: l.streets,
        onRoute: l.onRoute,
        shapes: l.shapes,
        edges: l.edges,
      })),
      timed: coverTiming.cover,
      firstMs: round(coverTiming.ms[0] ?? NaN),
      medianMs: round(sortedMs[Math.floor(sortedMs.length / 2)] ?? NaN),
      maxMs: round(sortedMs.at(-1) ?? NaN),
      genericBuses: watch.genericBuses,
      genericOnRoute: watch.genericOnRoute,
      genericLitFrames: watch.genericLitFrames,
      toeiM: round(watch.toeiM),
      toeiOnRouteShare: watch.toeiM > 0 ? round(watch.toeiOnRouteM / watch.toeiM) : null,
    };
    const trips = tripsOf(lines);
    (result.preset as Record<string, unknown>).trips = trips;
    check("a bus appears", appeared.length >= 1, appeared.length);
    check(`no trip appears more than ${MAX_APPEARANCES} times`, trips.most <= MAX_APPEARANCES, trips);
    // Every call at its pole (a queued one stands short of it on purpose), and at least one: a pole
    // projected onto the wrong road (a joint) shows as a door metres short.
    const atPole = stops.filter((l) => !l.queued);
    const isEveryNear = atPole.length >= 1 && atPole.every((l) => Math.abs(Number(l.doorOffM)) <= 1);
    check("every bus stops with |doorOffM| <= 1.0 (at least one)", isEveryNear, {
      near: near.length,
      atPole: atPole.length,
      stops: stops.length,
    });
    check("no uncaught_error", errors.length === 0, errors.length);
    // Not passed by default: buses must have been in view.
    check("no jump over 3 m in view", watch.seenBusFrames > 0 && watch.maxExcessM <= 3, {
      maxExcessM: round(watch.maxExcessM),
      seenBusFrames: watch.seenBusFrames,
      worst: watch.worst,
    });
    const isOnShape = swapped && after.length > 0 && offShape.length === 0;
    check("the graph was swapped and every bus (at least one) stays on its shape", isOnShape, {
      swapped,
      buses: after.length,
      offShape,
    });
    // PR F: the doors, the indicators, the pull-in and holding for time (design §3.5).
    check("a bus opens its doors at a stop", watch.doorsOpened.length >= 1, watch.doorsOpened);
    check(
      "the buses signal left before a stop and right as they pull out",
      watch.leftFrames > 0 && watch.rightFrames > 0,
      {
        leftFrames: watch.leftFrames,
        rightFrames: watch.rightFrames,
      },
    );
    // The pull-in: every stop's left side at least 0.2 m inside the carriageway's edge, and 0.2–0.8 m
    // where the 3 m cap did not hold it short (Ginza's wide streets mostly cap it: then the gap is more).
    const gapOf = (l: Line) => (l.kerbGapM === null ? null : Number(l.kerbGapM));
    const measured = stops.filter((l) => gapOf(l) !== null && !l.queued);
    const uncapped = measured.filter((l) => Number(l.shiftM) < 2.99);
    const isOverKerb = measured.some((l) => gapOf(l)! < 0.2);
    const isOffKerb = uncapped.some((l) => gapOf(l)! > 0.8);
    check(
      "the buses pull in to the kerb: left side ≥ 0.2 m inside the edge, ≤ 0.8 m where not capped at 3 m",
      measured.length > 0 && measured.every((l) => Number(l.shiftM) > 0) && !isOverKerb && !isOffKerb,
      {
        measured: measured.length,
        uncapped: uncapped.length,
        gaps: measured.map((l) => [l.shiftM, l.kerbGapM]),
        maxShiftM: round(watch.maxShiftM),
      },
    );
    const held = stops.filter((l) => Number(l.holdS) > 0);
    // Not required to happen in 120 s (the bus must be early beyond 60 m when its dwell is done):
    // tests/transitBusStops.test.ts proves it; here every hold is within its 60 s.
    check(
      "every hold for time is within 60 s",
      stops.every((l) => Number(l.holdS) <= 60.1),
      {
        held: held.map((l) => ({ busId: l.busId, holdS: l.holdS, errM: l.errM })),
      },
    );
    // PR G: generic route buses off the 都営バス streets. Passed with no generic bus seen too (round
    // Ginza most wide streets carry a route): the count is in the detail, and the unit tests
    // (tests/transitRouteCover.test.ts) prove the bar where buses do appear.
    const onRouteStreets = Number(covers.at(-1)?.onRoute ?? 0);
    check(
      "the 都営バス streets are found round the start (transit_route_cover onRoute ≥ 1)",
      onRouteStreets >= 1,
      {
        onRoute: onRouteStreets,
        streets: covers.at(-1)?.streets ?? null,
      },
    );
    check("no generic route bus appears on a 都営バス street", watch.genericOnRoute.length === 0, {
      genericBuses: watch.genericBuses,
      onRoute: watch.genericOnRoute,
    });
    check("no generic route bus shows a lit indicator", watch.genericLitFrames === 0, {
      genericBuses: watch.genericBuses,
      litFrames: watch.genericLitFrames,
    });
    // The Y post's jam with buses standing at their stops: reported, looked at by hand.
    (result.preset as Record<string, unknown>).jam = {
      frames: watch.frames,
      jamFrames: watch.jamFrames,
      busAtStopFrames: watch.busAtStopFrames,
      jamWithBusFrames: watch.jamWithBusFrames,
      maxStanding: watch.maxStanding,
      maxStandingWithBus: watch.maxStandingWithBus,
      maxQueueBehindBus: watch.maxQueueBehindBus,
    };
  } finally {
    await b.close();
  }
}

// ---------- 2. clock ----------
if (phases.includes("clock")) {
  const b = await launch(url({ time: "day" }), { port: await freePort(), width: 1280, height: 800 });
  try {
    await ready(b);
    await b.evaluate(WATCH);
    await sleepS(b, 40);
    await b.evaluate(`window.__game.env.timeMode = "evening"`);
    await sleepS(b, 40);
    await b.evaluate(`window.__game.env.timeMode = "night"`);
    await sleepS(b, 40);
    const watch = await b.evaluate<Watch>("window.__busWatch");
    const cap = await b.evaluate<number>("window.__game.transit.cap()");
    const lines = linesOf(b.logs);
    const jumps = lines.filter((l) => l.event === "transit_clock_jump");
    const errors = lines.filter((l) => l.event === "uncaught_error");
    result.clock = {
      cap,
      jumps: jumps.map((l) => ({
        kind: l.kind,
        fromH: l.fromH,
        toH: l.toH,
        kept: l.kept,
        detached: l.detached,
      })),
      left: countBy(
        lines.filter((l) => l.event === "transit_bus_left"),
        "reason",
      ),
      watch,
      errors: errors.length,
    };
    check("the presets jump the bus clock", jumps.length >= 2, jumps.length);
    const isWithinCap = watch.maxShown > 0 && watch.overCap === 0 && watch.maxShown <= cap;
    check("the buses on the road (some) stay within the cap", isWithinCap, {
      cap,
      maxShown: watch.maxShown,
      framesOverCap: watch.overCap,
    });
    check("no uncaught_error (clock)", errors.length === 0, errors.length);
  } finally {
    await b.close();
  }
}

// ---------- 3. live ----------
if (phases.includes("live")) {
  const dir = join(ROOT, "public", "data", "toei-bus");
  const network = JSON.parse(readFileSync(join(dir, "network.json"), "utf8")) as ToeiBusNetwork;
  const timetable = JSON.parse(readFileSync(join(dir, "timetable.json"), "utf8")) as ToeiBusTimetable;
  const index = buildTripIndex(network, timetable);
  // The page's clock: the next weekday 08:30 JST.
  const target = nextWeekdayJst(Date.now(), 8, 30);
  const offsetMs = target - Date.now();
  const preload = `(() => {
    const Real = Date;
    const offset = ${offsetMs};
    class Shifted extends Real {
      constructor(...a) { if (a.length === 0) super(Real.now() + offset); else super(...a); }
      static now() { return Real.now() + offset; }
    }
    globalThis.Date = Shifted;
    const realFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, init) => {
      const href = typeof input === "string" ? input : input.url;
      const isOdpt = String(href).includes("api-public.odpt.org");
      if (isOdpt && window.__odptFeed) return Promise.resolve(new Response(window.__odptFeed, { status: 200, headers: { "Content-Type": "application/json" } }));
      return realFetch(input, init);
    };
  })();`;
  const b = await launch(url({ time: "real" }), {
    port: await freePort(),
    width: 1280,
    height: 800,
    preload,
  });
  const push = async () => {
    const feed = JSON.stringify(syntheticFeed(index, network, Date.now() + offsetMs));
    await b.evaluate(`window.__odptFeed = ${JSON.stringify(feed)}; true`);
  };
  try {
    await push();
    await ready(b);
    await b.evaluate(WATCH);
    let isLive = false;
    for (let i = 0; i < 24 && !isLive; i++) {
      await push();
      await sleepS(b, 5);
      isLive = linesOf(b.logs).some((l) => l.event === "transit_source_changed" && l.source === "live");
    }
    await sleepS(b, 20);
    const shownLive = await b.evaluate<number>("window.__game.transit.shown()");
    // Block the feed: the page's own fetch goes out and Chrome refuses it.
    await b.evaluate("delete window.__odptFeed; true");
    await b.send("Network.enable");
    await b.send("Network.setBlockedURLs", { urls: ["*api-public.odpt.org*"] });
    const blockedAt = Date.now();
    let isBack = false;
    for (let i = 0; i < 60 && !isBack; i++) {
      await sleepS(b, 5);
      isBack = linesOf(b.logs).some(
        (l) => l.event === "transit_source_changed" && l.source === "timetable" && l.reason === "feed_stale",
      );
    }
    const backAfterS = Math.round((Date.now() - blockedAt) / 1000);
    await sleepS(b, 15);
    const shownAfter = await b.evaluate<number>("window.__game.transit.shown()");
    const lines = linesOf(b.logs);
    const errors = lines.filter((l) => l.event === "uncaught_error");
    result.live = {
      pageClock: new Date(target).toISOString(),
      sources: lines
        .filter((l) => l.event === "transit_source_changed")
        .map((l) => ({ source: l.source, reason: l.reason, buses: l.buses, joined: l.joined })),
      pollFailed: lines.filter((l) => l.event === "odpt_poll_failed").length,
      shownLive,
      shownAfter,
      backAfterS,
      errors: errors.length,
    };
    const trips = tripsOf(lines);
    (result.live as Record<string, unknown>).trips = trips;
    check("the ledger follows the live feed", isLive, { shownLive });
    check(`no trip appears more than ${MAX_APPEARANCES} times (live)`, trips.most <= MAX_APPEARANCES, trips);
    check("blocking ODPT goes back to the timetable and the buses run on", isBack && shownAfter > 0, {
      backAfterS,
      shownAfter,
    });
    check("no uncaught_error (live)", errors.length === 0, errors.length);
  } finally {
    await b.close();
  }
}

check(
  "no log_schema_invalid",
  invalidSeen.size === 0,
  [...invalidSeen.values()].map((l) => l.invalidEvent),
);
result.checks = checks;
result.wallS = Math.round((Date.now() - wallStart) / 1000);
const out = join(ROOT, ".qa", "transit-buses");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
const failed = checks.filter((c) => !c.ok).map((c) => c.name);
log("transit_buses_checked", {
  phases,
  checks: checks.length,
  failed,
  out: ".qa/transit-buses/result.json",
  seconds: result.wallS as number,
});
process.exit(failed.length > 0 ? 1 : 0);

// ---------- helpers ----------

/**
 * The buses put on the road by trip: how many trips, how many times the most-put one, and the leaves
 * by reason. The first version put the same trip on the road again every 1–5 s (put at 450 m, taken
 * off at 450 m out of view): 20 appearances of 10 trips, one of them 11 times.
 */
function tripsOf(lines: Line[]): {
  appeared: number;
  distinct: number;
  most: number;
  mostTrip: string | null;
  left: Record<string, number>;
} {
  const appeared = lines.filter((l) => l.event === "transit_bus_appeared");
  const byTrip = countBy(appeared, "tripId");
  const [mostTrip, most] = Object.entries(byTrip).reduce<[string | null, number]>(
    (best, [trip, n]) => (n > best[1] ? [trip, n] : best),
    [null, 0],
  );
  const left = countBy(
    lines.filter((l) => l.event === "transit_bus_left"),
    "reason",
  );
  return { appeared: appeared.length, distinct: Object.keys(byTrip).length, most, mostTrip, left };
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

function countBy(lines: Line[], key: string): Record<string, number> {
  const tally: Record<string, number> = {};
  for (const l of lines) tally[String(l[key])] = (tally[String(l[key])] ?? 0) + 1;
  return tally;
}

/** The epoch ms of the next weekday (Mon–Fri) at h:mi JST after `fromMs` (tomorrow or later). */
function nextWeekdayJst(fromMs: number, h: number, mi: number): number {
  const JST = 9 * 3_600_000;
  for (let d = 1; d <= 7; d++) {
    const day = new Date(fromMs + JST + d * 86_400_000);
    const dow = day.getUTCDay();
    const isWeekday = dow >= 1 && dow <= 5;
    if (!isWeekday) continue;
    return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, mi) - JST;
  }
  throw new Error("no weekday in a week");
}

/**
 * An odpt:Bus feed for the bus clock `busMs` made from the bundled timetable: one record per trip
 * running, between the stop it last reached and the next, left that stop 20 s ago (ids in ODPT's
 * forms: knowledge/transit-buses.md "ID の対応").
 */
function syntheticFeed(
  index: ReturnType<typeof buildTripIndex>,
  network: ToeiBusNetwork,
  busMs: number,
): unknown[] {
  const date = new Date(busMs).toISOString();
  const pole = (stop: number) => {
    const [id] = network.poles[stop];
    const [a, c] = id.split("-");
    return `odpt.BusstopPole:Toei.QA.${Number(a)}.${Number(c)}`;
  };
  return timetableEntries(index, busMs)
    .entries.filter((e) => e.phase === "running" && e.m !== null)
    .map((e) => {
      const p = index.patterns[e.pattern];
      const [shapeA, shapeB] = p.shape.split("-");
      const next = Math.min(e.stop + 1, p.stops.length - 1);
      return {
        "owl:sameAs": `odpt.Bus:Toei.QA.${e.id}`,
        "dc:date": date,
        "odpt:note": p.note,
        "odpt:busTimetable": `odpt.BusTimetable:Toei.QA.${e.id}`,
        "odpt:busroutePattern": `odpt.BusroutePattern:Toei.QA.${Number(shapeA)}.${shapeB}`,
        "odpt:fromBusstopPole": pole(p.stops[e.stop]),
        "odpt:toBusstopPole": pole(p.stops[next]),
        "odpt:fromBusstopPoleTime": new Date(busMs - 20_000).toISOString(),
      };
    });
}
