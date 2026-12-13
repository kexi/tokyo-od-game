// The way from a 移動 or スタート to driving, measured headless on a running dev server: when the car
// can be driven, what was in at that moment (the town within 300 m, the road work, the car on its
// street, the traffic), and the frames and road work after it (knowledge/warp-arrival.md).
//
// Any tree is read the same way, from page-side wrappers on objects every tree exposes (the base
// without the loading screen, the screen's own tree): "drivable" is the car's release, the first
// vehicle.update after the landing that drives it (the base: as it is placed on its street, or after the
// 15 s give-up; the screen: once its fade has closed it, about 0.3 s after arrival_lifted). Why not the
// screen's arrival_lifted: the car is still held through the fade, and the base's placing lets it go.
// Each warp starts once the road work is quiet, so one warp's install never runs into the next.
//
//   node scripts/qa/measure-arrival.mjs --label after --base http://127.0.0.1:6120/tokyo-od-game/
//   node scripts/qa/measure-arrival.mjs --compare .qa/arrival/base.json .qa/arrival/after.json
//   node scripts/qa/measure-arrival.mjs --merge .qa/arrival/after.json after-1.json after-2.json …
//     (single rounds taken in turns with the other tree's, joined; fairer on a busy machine)
//   flags: --rounds 3 (each of the 5 places), --starts 3 (page loads timed from スタート),
//          --cdp 9421, --tail 6000 (ms watched after driving), --out <file> (.qa/arrival/<label>.json)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { dirname, join } from "node:path";
import { launch } from "./browser.mjs";

const ROOT = join(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const PLACES = [
  { name: "Shinjuku", lat: 35.6896, lon: 139.7006 },
  { name: "Asakusa", lat: 35.7148, lon: 139.7967 },
  { name: "Ikebukuro", lat: 35.7295, lon: 139.7109 },
  { name: "Shibuya", lat: 35.658, lon: 139.7016 },
  { name: "TokyoStation(back)", lat: 35.681236, lon: 139.767125 },
];
const TOWN_READY = 0.999;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nums = (xs) => xs.filter((x) => typeof x === "number" && Number.isFinite(x));
const median = (xs) => {
  const v = nums(xs).toSorted((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const max = (xs) => (nums(xs).length ? Math.max(...nums(xs)) : null);
const stat = (xs) => ({ median: median(xs), max: max(xs), n: nums(xs).length });
/** Frame gaps' count, median, 90th percentile and longest (ms). */
const spread = (gaps) => {
  const v = gaps.toSorted((x, y) => x - y);
  const quantile = (p) => (v.length ? Math.round(v[Math.floor((v.length - 1) * p)]) : null);
  return { n: v.length, p50: quantile(0.5), p90: quantile(0.9), max: quantile(1) };
};
const isInWindow = (l, from, to) => l.t > from && l.t <= to;
const ratio = (x, y) => (x === null || y === null || y === 0 ? null : Math.round((x / y) * 100) / 100);
const metres = (a, b) => {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

if (args.includes("--compare")) {
  const i = args.indexOf("--compare");
  compare(JSON.parse(readFileSync(args[i + 1], "utf8")), JSON.parse(readFileSync(args[i + 2], "utf8")));
  process.exit(0);
}
// Runs taken in turns with another tree's (one round each, on a busy machine) joined into one result:
// --merge <out> <run.json>...
if (args.includes("--merge")) {
  const i = args.indexOf("--merge");
  const runs = args.slice(i + 2).map((f) => JSON.parse(readFileSync(f, "utf8")));
  const merged = {
    label: runs.map((r) => r.label).join("+"),
    url: runs[0].url,
    screen: runs[0].screen,
    host: { cpu: runs[0].host.cpu, loads: runs.map((r) => [r.host.loadBefore?.[0], r.host.loadAfter?.[0]]) },
    runs: runs.map((r) => ({
      label: r.label,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      fatal: r.fatal,
    })),
    starts: runs.flatMap((r) => r.starts),
    warps: runs.flatMap((r, n) => r.warps.map((w) => ({ ...w, round: n + 1 }))),
  };
  merged.summary = summarise(merged);
  mkdirSync(dirname(args[i + 1]), { recursive: true });
  writeFileSync(args[i + 1], JSON.stringify(merged, null, 2));
  process.stdout.write(JSON.stringify({ merged: args[i + 1], summary: merged.summary }) + "\n");
  process.exit(0);
}

const label = flag("label", "run");
const base = new URL(flag("base", "http://127.0.0.1:5173/tokyo-od-game/"));
const ROUNDS = Number(flag("rounds", 3));
const STARTS = Number(flag("starts", 3));
const TAIL = Number(flag("tail", 6000));
const ONLY = flag("places", null)?.split(",") ?? null;
const CDP = Number(flag("cdp", 9421));
const OUT = flag("out", join(ROOT, ".qa/arrival", `${label}.json`));
for (const [k, v] of Object.entries({
  seed: "20261006",
  start: "35.681236,139.767125",
  time: "day",
  weather: "clear",
}))
  base.searchParams.set(k, v);

// Page-side: wrappers that time the car's teleports and release, the worker builds, the paving and
// the installs (traffic.rebuildParkedAsync opens one, streetLights.rebuildAsync closes it), the
// toasts, and every frame; a sample of the world every 100 ms. Date.now() throughout (the logs' ts).
const INSTALL = `(() => {
  const G = __game;
  const Q = window.__arr = { tele: [], upd: [], frames: [], samples: [], toasts: [], pav: [], builds: [],
    inflight: { build: 0, pav: 0, install: 0 }, lastActivity: Date.now() };
  const busy = (kind, d) => { Q.inflight[kind] += d; Q.lastActivity = Date.now(); };
  const wrapAsync = (obj, name, kind, row) => {
    const o = obj[name];
    obj[name] = function (...a) {
      busy(kind, 1);
      const r = row ? { start: Date.now(), ...row(a) } : null;
      if (r) Q[kind === 'pav' ? 'pav' : 'builds'].push(r);
      const out = o.apply(this, a);
      const done = () => { busy(kind, -1); if (r) r.end = Date.now(); };
      Promise.resolve(out).then(done, done);
      return out;
    };
  };
  wrapAsync(G.debug.roads.builder, 'build', 'build', (a) => ({ lines: a[0].length }));
  wrapAsync(G.pavements, 'rebuildAsync', 'pav', (a) => ({ polys: a[0].length }));
  const oParked = G.traffic.rebuildParkedAsync;
  G.traffic.rebuildParkedAsync = function (...a) { busy('install', 1); return oParked.apply(this, a); };
  const oLights = G.streetLights.rebuildAsync;
  G.streetLights.rebuildAsync = function (...a) {
    const out = oLights.apply(this, a);
    const done = () => busy('install', -1);
    Promise.resolve(out).then(done, done);
    return out;
  };
  const oTele = G.vehicle.teleport;
  G.vehicle.teleport = function (...a) {
    const by = new Error().stack.split('\\n').slice(2, 6).join(' ');
    const r = oTele.apply(this, a);
    Q.tele.push({ t: Date.now(), placed: /placeOnStreet/.test(by), by: by.replace(/\\s+/g, ' ').slice(0, 160) });
    return r;
  };
  let lastUpd = 0;
  const oUpd = G.vehicle.update;
  const arrivalDialog = document.querySelector('#arrival');
  G.vehicle.update = function (...a) {
    // Under the screen the held car rides its springs with no pedals (main.ts HELD_UNDER_SCREEN): not
    // a release. The screen closes in the same task that lets the car go.
    if (arrivalDialog?.open) return oUpd.apply(this, a);
    const n = Date.now();
    if (n - lastUpd > 300) Q.upd.push({ t: n, gap: n - lastUpd });
    lastUpd = n;
    return oUpd.apply(this, a);
  };
  const isCovered = () => !!document.querySelector('#arrival')?.open;
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes)
      if (n.classList?.contains('toast')) Q.toasts.push({ t: Date.now(), text: n.textContent, covered: isCovered() });
  }).observe(document.querySelector('#toasts'), { childList: true });
  const near = (arr, p, r) => { let n = 0; for (const q of arr) if (Math.hypot(q.x - p.x, q.z - p.z) < r) n++; return n; };
  const sample = () => {
    const car = G.vehicle.position();
    const fr = G.getFrame();
    const g = fr.toGeodetic(car);
    const inp = G.debug.roads.input();
    const tp = G.traffic.positions();
    return { t: Date.now(), nearby: G.buildings.nearbyLoadProgress(), cLat: inp.center.lat, cLon: inp.center.lon,
      loading: inp.loading, lines: inp.lines.length, lat: g.lat, lon: g.lon, origin: [fr.origin.lat, fr.origin.lon],
      traffic: tp.length, generic: G.traffic.counts().generic, target: G.traffic.targetCount(), near150: near(tp, car, 150),
      kmh: G.vehicle.speedKmh(), covered: isCovered(), ...Q.inflight };
  };
  let lastSample = 0;
  const loop = (ts) => {
    Q.frames.push([Date.now(), ts]);
    if (Q.frames.length > 40000) Q.frames.splice(0, 10000);
    if (ts - lastSample >= 100) { lastSample = ts; try { Q.samples.push(sample()); } catch (e) { Q.err = String(e); } }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  return true;
})()`;

const LOG_EVENTS =
  "/^(warp_|arrival_|road_network_built|pavements_built|frame_recentered|drive_started|uncaught_error|log_schema|car_respawned)/";

const report = {
  label,
  url: base.href,
  host: { cpu: cpus()[0]?.model, loadBefore: loadavg() },
  startedAt: new Date().toISOString(),
  rounds: ROUNDS,
  tailMs: TAIL,
  starts: [],
  warps: [],
  errors: [],
};
const save = () => {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 2));
};

// --disk-cache <dir>: Chrome's HTTP cache kept there across runs (and shared by the trees compared),
// so a warmed cache serves the map and town tiles. Why: with the tile servers at 3–20 s a tile
// (2026-12-07), every arrival ran to its 20 s on the network alone, in both trees. The tiles' own
// headers decide what is reused (PLATEAU max-age 3600; GSI by its Last-Modified).
const DISK_CACHE = flag("disk-cache", null);
report.diskCache = DISK_CACHE;
const browser = await launch(base.href, {
  port: CDP,
  extraArgs: DISK_CACHE ? [`--disk-cache-dir=${DISK_CACHE}`] : [],
});
const ev = (s) => browser.evaluate(s);
let session = null;

/** Everything recorded since the last snapshot, and the log lines of interest (the ring's last 2,000). */
const snapshot = () =>
  ev(`(() => { const Q = window.__arr;
    if (!Q) throw new Error('window.__arr missing: page reloaded');
    const out = { session: __game.debug.logs.query({event:'session_start'}).at(-1)?.traceId,
      tele: Q.tele.splice(0), upd: Q.upd.splice(0), frames: Q.frames.splice(0), samples: Q.samples.splice(0),
      toasts: Q.toasts.splice(0), pav: Q.pav.splice(0), builds: Q.builds.splice(0),
      logs: __game.debug.logs.query({event:${LOG_EVENTS}}).map((l) => ({ ts: l.ts, level: l.level, event: l.event, to: l.to,
        kind: l.kind, lat: l.lat, lon: l.lon, durationMs: l.durationMs, cpuMs: l.cpuMs, maxSliceMs: l.maxSliceMs, yields: l.yields,
        segments: l.segments, polygons: l.polygons, reason: l.reason, gatesMs: l.gatesMs, missing: l.missing, error: l.error })) };
    return JSON.stringify(out); })()`)
    .then(JSON.parse)
    .then((x) => {
      session ??= x.session;
      if (x.session !== session)
        throw new Error(`session changed (page reloaded): ${session} -> ${x.session}`);
      return x;
    });

const waitReady = async () => {
  for (let i = 0; i < 400; i++) {
    const isReady = await ev("window.__game?.getState() === 'ready'").catch(() => false);
    if (isReady) return;
    await sleep(500);
  }
  throw new Error("game did not become ready");
};

/** The road work quiet for 2 s, no screen up and the last warp landed (or none). */
const waitQuiet = async () => {
  for (let i = 0; i < 480; i++) {
    const quiet = await ev(`(() => { const Q = window.__arr; const inp = __game.debug.roads.input();
      const last = (e) => Date.parse(__game.debug.logs.query({event:e}).at(-1)?.ts ?? 0) || 0;
      const isLanded = last('warp_landed') >= last('warp_start');
      return !inp.loading && Q.inflight.build === 0 && Q.inflight.pav === 0 && Q.inflight.install === 0 &&
        !document.querySelector('#arrival')?.open && isLanded && Date.now() - Q.lastActivity > 2000; })()`);
    if (quiet) return i * 250;
    await sleep(250);
  }
  throw new Error("road work never went quiet");
};

const hasScreen = () => ev("!!document.querySelector('#arrival')");

/** What the samples, frames and logs of one arrival say, from t0 (the choice) to its tail. */
function analyse(kind, place, snap, choiceT, isScreen) {
  const all = snap.logs.map((l) => ({ ...l, t: Date.parse(l.ts) }));
  // A start with the screen is timed by the screen's own count where it is the longer (its
  // arrival_lifted.durationMs back from that line): it ran 0.2–2.6 s over the lines' ts from
  // drive_started (review r1; why is not known), and the shorter read would flatter the screen.
  const startLift = all.find((l) => l.event === "arrival_lifted" && l.kind === "start" && l.t >= choiceT - 5);
  const isScreenStart = kind === "start" && isScreen && typeof startLift?.durationMs === "number";
  const t0 = isScreenStart ? Math.min(choiceT, startLift.t - startLift.durationMs) : choiceT;
  const L = all.filter((l) => l.t >= t0 - 5);
  const samples = snap.samples.filter((s) => s.t >= t0);
  const isPlace = (l) => kind === "start" || l.to === place.name;
  const landed =
    kind === "start" ? { t: t0 } : (L.find((l) => l.event === "warp_landed" && isPlace(l)) ?? null);
  const lifted = L.find((l) => l.event === "arrival_lifted" && isPlace(l)) ?? null;
  const timeouts = L.filter((l) => l.event === "arrival_timeout");
  const placedTele = landed ? (snap.tele.find((x) => x.t >= landed.t - 1 && x.placed) ?? null) : null;
  const gaveUp = !placedTele && landed !== null;
  // Drivable: the car let go (`release`, the first update driving it after the landing). The base lets it
  // go once it is placed (or after the 15 s search); the screen once its fade has closed it, about
  // 0.3 s after arrival_lifted (the fade's 250 ms and the frame it ends in; summary.releasedAfterLiftedMs).
  // Without a release in the tail, the old marks: the lifting, the placing, the 15 s give-up.
  const release = snap.upd.find((u) => u.t >= (landed?.t ?? t0)) ?? null;
  const drivableT =
    release?.t ?? (isScreen ? (lifted?.t ?? null) : (placedTele?.t ?? (landed ? landed.t + 15000 : null)));
  const rel = (t) => (typeof t === "number" ? Math.round(t - t0) : null);
  const at = (t) => (t === null ? null : (samples.find((s) => s.t >= t) ?? samples.at(-1) ?? null));
  const dest = kind === "start" ? null : place;
  const isNearDest = (lat, lon) =>
    dest === null || (Math.abs(lat - dest.lat) < 0.004 && Math.abs(lon - dest.lon) < 0.004);
  // The road data of the place: the streets' data centre moved to it (start: the first data at all).
  const firstCenter = samples[0] ? [samples[0].cLat, samples[0].cLon] : null;
  const roadDataS = samples.find((s) =>
    dest
      ? isNearDest(s.cLat, s.cLon) && s.lines > 0
      : s.lines > 0 && (s.cLat !== firstCenter?.[0] || s.cLon !== firstCenter?.[1]),
  );
  const recentered = dest
    ? (L.find((l) => l.event === "frame_recentered" && isNearDest(l.lat, l.lon)) ?? null)
    : { t: t0 };
  // The town within 300 m of the car as it is when it can drive: the start of the last unbroken run
  // at TOWN_READY that reaches that moment (none: the town was short then).
  let townT = null;
  if (drivableT !== null && recentered) {
    const run = samples.filter((s) => s.t >= recentered.t && s.t <= drivableT + 60);
    for (let i = run.length - 1; i >= 0; i--) {
      if (run[i].nearby < TOWN_READY) break;
      townT = run[i].t;
    }
  }
  // The town's first readiness: TOWN_READY again after its first dip below it (its load for the place
  // began), from the choice; t0 when it never dipped. Unlike townT, a re-wait the car's placing caused
  // after it is counted against what follows.
  const dip = samples.find((s) => s.nearby < TOWN_READY);
  const townFirstS = dip ? samples.find((s) => s.t > dip.t && s.nearby >= TOWN_READY) : { t: t0 };
  const nearbyTrace = [];
  for (const s of samples) {
    const bucket = Math.floor((s.t - t0) / 500);
    if (nearbyTrace.at(-1)?.[0] === bucket * 500) continue;
    nearbyTrace.push([bucket * 500, Math.round(s.nearby * 1000) / 1000]);
  }
  // With the screen: the finish began once the last of its gates was met (gatesMs, from the screen's start).
  const gateTimes = lifted?.gatesMs
    ? ["landed", "town", "roadsIdle", "onStreet"].map((k) => lifted.gatesMs[k])
    : [];
  const finishStartT = gateTimes.length && nums(gateTimes).length === 4 ? t0 + Math.max(...gateTimes) : null;
  const s0 = at(drivableT);
  const installs = L.filter((l) => l.event === "road_network_built").map((l) => ({
    start: l.t - (l.durationMs ?? 0),
    end: l.t,
    yields: l.yields,
    cpuMs: Math.round(l.cpuMs ?? 0),
    durationMs: Math.round(l.durationMs ?? 0),
    segments: l.segments,
  }));
  const after5 = drivableT === null ? [] : L.filter((l) => isInWindow(l, drivableT, drivableT + 5000));
  const moved5 =
    drivableT === null || !s0
      ? null
      : Math.max(
          0,
          ...samples.filter((s) => s.t > drivableT && s.t <= drivableT + 5000).map((s) => metres(s0, s)),
        );
  let longest2 = null;
  const gapsBefore = [];
  const gapsFinish = [];
  const gapsAfter = [];
  /** Frames over 100 ms in the 2 s after driving: [ms after it, the frame's ms]. */
  const longAfter = [];
  for (let i = 1; i < snap.frames.length; i++) {
    const [d, ts] = snap.frames[i];
    const gap = ts - snap.frames[i - 1][1];
    const isBefore = d >= t0 && (drivableT === null || d <= drivableT);
    if (isBefore) gapsBefore.push(gap);
    const isFinishing = finishStartT !== null && drivableT !== null && d > finishStartT && d <= drivableT;
    if (isFinishing) gapsFinish.push(gap);
    if (drivableT === null || d <= drivableT || d > drivableT + 2000) continue;
    gapsAfter.push(gap);
    if (gap > 100) longAfter.push([Math.round(d - drivableT), Math.round(gap)]);
    longest2 = Math.max(longest2 ?? 0, gap);
  }
  const placedT = placedTele?.t ?? null;
  const pavLaid = snap.pav.filter(
    (c) => c.start >= t0 && c.end != null && placedT !== null && c.end <= placedT + 1,
  );
  // "ok": this load's paving was laid before the car was put; "waited": put without it after its
  // 10 s (from the choice, when the paving is asked for, or from the landing); "stale": neither (the
  // base put cars by the last place's paving).
  const hasWaited =
    placedT !== null && (placedT - t0 >= 10000 || (landed !== null && placedT - landed.t >= 10000));
  const kerbs = placedT === null ? null : pavLaid.length > 0 ? "ok" : hasWaited ? "waited" : "stale";
  const isInstallOpen = (t) => installs.some((x) => x.start <= t && t < x.end);
  return {
    kind,
    place: place?.name ?? "start",
    loadavg1m: Math.round(loadavg()[0] * 10) / 10,
    ms: {
      drivable: rel(drivableT),
      lifted: rel(lifted?.t ?? null),
      placed: rel(placedT),
      released: rel(release?.t ?? null),
      landed: rel(landed?.t ?? null),
      recentered: rel(recentered?.t ?? null),
      roadData: rel(roadDataS?.t ?? null),
      town: rel(townT),
      // From the later of the town and the road data to driving: what the screen adds on top of them.
      afterTownAndRoads:
        drivableT !== null && townT !== null && roadDataS
          ? Math.round(drivableT - Math.max(townT, roadDataS.t))
          : null,
      townFirst: rel(townFirstS?.t ?? null),
      afterFirstTownAndRoads:
        drivableT !== null && townFirstS && roadDataS
          ? Math.round(drivableT - Math.max(townFirstS.t, roadDataS.t))
          : null,
      afterLanded: drivableT !== null && landed ? Math.round(drivableT - landed.t) : null,
      finishStart: rel(finishStartT),
      lastInstallEnd: rel(installs.at(-1)?.end ?? null),
    },
    gaveUp15s: gaveUp,
    liftReason: lifted?.reason ?? null,
    gatesMs: lifted?.gatesMs ?? null,
    timeouts: timeouts.map((l) => ({ at: rel(l.t), missing: l.missing })),
    atDrivable: s0 && {
      nearby: Math.round(s0.nearby * 1000) / 1000,
      traffic: s0.traffic,
      generic: s0.generic,
      target: s0.target,
      trafficShare: s0.target > 0 ? Math.round((s0.generic / s0.target) * 100) / 100 : 1,
      near150: s0.near150,
      kmh: Math.round(s0.kmh * 10) / 10,
      roadsLoading: s0.loading,
      buildsInFlight: s0.build,
      pavInFlight: s0.pav,
      installsInFlight: s0.install,
      installOpenByLog: drivableT !== null && isInstallOpen(drivableT),
      landedBefore: landed !== null && drivableT !== null && landed.t <= drivableT,
      placedBefore: placedT !== null && drivableT !== null && placedT <= drivableT,
    },
    after5s: {
      roadNetworkBuilt: after5.filter((l) => l.event === "road_network_built").length,
      pavementsBuilt: after5.filter((l) => l.event === "pavements_built").length,
      movedM: moved5 === null ? null : Math.round(moved5),
    },
    longestFrame2sMs: longest2 === null ? null : Math.round(longest2),
    framesBeforeDrivable: spread(gapsBefore),
    framesInFinish: spread(gapsFinish),
    framesAfter2s: spread(gapsAfter),
    longFramesAfter2s: longAfter,
    nearbyTrace,
    kerbs,
    pavementsLaidBeforePlaced: pavLaid.map((c) => ({ start: rel(c.start), end: rel(c.end), polys: c.polys })),
    installs: installs
      .filter((x) => x.end >= t0)
      .map((x) => ({
        ...x,
        start: rel(x.start),
        end: rel(x.end),
        beforeDrivable: drivableT !== null && x.end <= drivableT,
      })),
    builds: snap.builds.map((b) => ({ start: rel(b.start), end: rel(b.end ?? null), lines: b.lines })),
    toasts: snap.toasts.map((x) => ({ at: rel(x.t), text: x.text, covered: x.covered })),
    respawns: L.filter((l) => l.event === "car_respawned").map((l) => ({ at: rel(l.t) })),
    errors: L.filter((l) => /uncaught_error|log_schema/.test(l.event)).map((l) => ({
      at: rel(l.t),
      event: l.event,
      error: l.error,
    })),
  };
}

try {
  const isScreen = await (async () => {
    await waitReady();
    return hasScreen();
  })();
  report.screen = isScreen;
  // ----- starts: one page load each -----
  for (let n = 1; n <= STARTS; n++) {
    if (n > 1) {
      session = null;
      await browser.send("Page.reload", { ignoreCache: false });
      await sleep(1500);
      await waitReady();
    }
    await ev(INSTALL);
    await sleep(300);
    await snapshot();
    const shown = await ev(
      "(() => { __game.start(); return !!document.querySelector('#arrival')?.open; })()",
    );
    const t0 = await ev("Date.parse(__game.debug.logs.query({event:'drive_started'}).at(-1)?.ts)");
    for (let i = 0; i < 160; i++) {
      await sleep(250);
      const isDrivable = await ev(
        isScreen
          ? "__game.debug.logs.query({event:'arrival_lifted'}).length > 0"
          : "window.__arr.tele.some((x) => x.placed)",
      );
      if (isDrivable) break;
    }
    await sleep(TAIL);
    const snap = await snapshot();
    const a = analyse("start", null, snap, t0, isScreen);
    a.coverOpenWhenStartReturned = shown;
    report.starts.push(a);
    process.stdout.write(JSON.stringify({ start: n, ms: a.ms, atDrivable: a.atDrivable }) + "\n");
  }
  // ----- warps -----
  for (let round = 1; round <= ROUNDS; round++) {
    for (const place of PLACES.filter((p) => ONLY === null || ONLY.includes(p.name))) {
      const waitedMs = await waitQuiet();
      await snapshot();
      const before = await ev("__game.debug.logs.query({event:'warp_start'}).at(-1)?.ts ?? ''");
      await ev(
        `__game.debug.roads.warp({name:${JSON.stringify(place.name)},kind:'QA',lat:${place.lat},lon:${place.lon}})`,
      );
      const after = await ev("__game.debug.logs.query({event:'warp_start'}).at(-1)?.ts ?? ''");
      if (after === before) {
        report.warps.push({ round, place: place.name, error: "warp refused (warpTo returned early)" });
        continue;
      }
      const t0 = Date.parse(after);
      const drivable = isScreen
        ? `__game.debug.logs.query({event:'arrival_lifted'}).some((l) => l.to === ${JSON.stringify(place.name)} && Date.parse(l.ts) >= ${t0})`
        : `(() => { const l = __game.debug.logs.query({event:'warp_landed'}).find((x) => x.to === ${JSON.stringify(place.name)} && Date.parse(x.ts) >= ${t0});
            return !!l && (window.__arr.tele.some((x) => x.placed && x.t >= Date.parse(l.ts) - 1) || Date.now() - Date.parse(l.ts) > 15000); })()`;
      let isDone = false;
      for (let i = 0; i < 360 && !isDone; i++) {
        await sleep(250);
        isDone = await ev(drivable);
      }
      if (!isDone) {
        report.warps.push({ round, place: place.name, error: "not drivable within 90 s" });
        continue;
      }
      await sleep(TAIL);
      const a = analyse("warp", place, await snapshot(), t0, isScreen);
      a.round = round;
      a.quietWaitMs = waitedMs;
      report.warps.push(a);
      process.stdout.write(
        JSON.stringify({ round, place: place.name, ms: a.ms, atDrivable: a.atDrivable }) + "\n",
      );
    }
  }
  report.summary = summarise(report);
  report.host.loadAfter = loadavg();
  report.finishedAt = new Date().toISOString();
} catch (e) {
  report.fatal = String(e?.stack ?? e);
  process.stderr.write(report.fatal + "\n");
  process.exitCode = 1;
} finally {
  await browser.close();
  save();
  process.stdout.write(JSON.stringify({ report: OUT, summary: report.summary }) + "\n");
}

/** The medians and maxima over the warps and the starts, and the counts the acceptance asks for. */
function summarise(r) {
  const w = r.warps.filter((x) => x.ms);
  const s = r.starts.filter((x) => x.ms);
  return {
    warps: w.length,
    drivableMs: stat(w.map((x) => x.ms.drivable)),
    afterTownAndRoadsMs: stat(w.map((x) => x.ms.afterTownAndRoads)),
    afterFirstTownAndRoadsMs: stat(w.map((x) => x.ms.afterFirstTownAndRoads)),
    afterLandedMs: stat(w.map((x) => x.ms.afterLanded)),
    liftedMs: stat(w.map((x) => x.ms.lifted)),
    releasedAfterLiftedMs: stat(
      w.map((x) => (x.ms.released !== null && x.ms.lifted !== null ? x.ms.released - x.ms.lifted : null)),
    ),
    // Each place's own: the slowest warps are one place's (the town's 12 s at 池袋), and the max line
    // reads differently against a base whose slowest run was another's.
    drivableByPlace: Object.fromEntries(
      [...new Set(w.map((x) => x.place))].map((p) => [
        p,
        stat(w.filter((x) => x.place === p).map((x) => x.ms.drivable)),
      ]),
    ),
    townFirstMs: stat(w.map((x) => x.ms.townFirst)),
    finishFrameP50Ms: stat(w.map((x) => x.framesInFinish?.p50)),
    after2sFrameP50Ms: stat(w.map((x) => x.framesAfter2s?.p50)),
    roadDataMs: stat(w.map((x) => x.ms.roadData)),
    townMs: stat(w.map((x) => x.ms.town)),
    landedMs: stat(w.map((x) => x.ms.landed)),
    longestFrame2sMs: stat(w.map((x) => x.longestFrame2sMs)),
    near150AtDrivable: stat(w.map((x) => x.atDrivable?.near150)),
    trafficShareAtDrivable: stat(w.map((x) => x.atDrivable?.trafficShare)),
    underHalfTraffic: w.filter((x) => (x.atDrivable?.trafficShare ?? 0) < 0.5).length,
    townShortAtDrivable: w.filter((x) => (x.atDrivable?.nearby ?? 0) < TOWN_READY).length,
    roadWorkAtDrivable: w.filter(
      (x) =>
        x.atDrivable &&
        (x.atDrivable.roadsLoading ||
          x.atDrivable.buildsInFlight ||
          x.atDrivable.pavInFlight ||
          x.atDrivable.installOpenByLog),
    ).length,
    roadEventsWithin5s: w.filter(
      (x) => (x.after5s.movedM ?? 0) < 300 && x.after5s.roadNetworkBuilt + x.after5s.pavementsBuilt > 0,
    ).length,
    kerbsStale: w.filter((x) => x.kerbs === "stale").length,
    kerbsWaited: w.filter((x) => x.kerbs === "waited").length,
    maxYieldsBeforeDrivable: max(
      w.flatMap((x) => x.installs.filter((i) => i.beforeDrivable && i.end >= 0).map((i) => i.yields)),
    ),
    yieldsBeforeDrivable: stat(
      w.flatMap((x) => x.installs.filter((i) => i.beforeDrivable && i.end >= 0).map((i) => i.yields)),
    ),
    liftReasons: Object.fromEntries(
      [...new Set(w.map((x) => x.liftReason))].map((k) => [k, w.filter((x) => x.liftReason === k).length]),
    ),
    toastsUnderCover: w.reduce((n, x) => n + x.toasts.filter((t) => t.covered).length, 0),
    errors: [...w, ...s].reduce((n, x) => n + x.errors.length, 0),
    start: {
      n: s.length,
      drivableMs: stat(s.map((x) => x.ms.drivable)),
      releasedAfterLiftedMs: stat(
        s.map((x) => (x.ms.released !== null && x.ms.lifted !== null ? x.ms.released - x.ms.lifted : null)),
      ),
      lastInstallEndMs: stat(s.map((x) => x.ms.lastInstallEnd)),
      installAfterDrivable: s.filter((x) => x.installs.some((i) => !i.beforeDrivable)).length,
      longestFrame2sMs: stat(s.map((x) => x.longestFrame2sMs)),
      toastsUnderCover: s.reduce((n, x) => n + x.toasts.filter((t) => t.covered).length, 0),
    },
  };
}

/** The acceptance's comparisons of a base run with an after run (same machine, one after the other). */
function compare(before, after) {
  const b = before.summary;
  const a = after.summary;
  const rows = {
    warpDrivableMedian: {
      before: b.drivableMs.median,
      after: a.drivableMs.median,
      ratio: ratio(a.drivableMs.median, b.drivableMs.median),
      bar: "<= 0.60",
    },
    warpDrivableMax: {
      before: b.drivableMs.max,
      after: a.drivableMs.max,
      ratio: ratio(a.drivableMs.max, b.drivableMs.max),
      bar: "<= 0.70",
    },
    warpDrivableByPlace: Object.fromEntries(
      Object.keys(a.drivableByPlace ?? {}).map((p) => [
        p,
        { before: b.drivableByPlace?.[p] ?? null, after: a.drivableByPlace[p] },
      ]),
    ),
    afterTownAndRoads: {
      before: b.afterTownAndRoadsMs,
      after: a.afterTownAndRoadsMs,
      bar: "median <= 2500, max <= 5000",
    },
    afterFirstTownAndRoads: { before: b.afterFirstTownAndRoadsMs, after: a.afterFirstTownAndRoadsMs },
    townFirst: { before: b.townFirstMs, after: a.townFirstMs },
    afterLanded: { before: b.afterLandedMs, after: a.afterLandedMs },
    finishVsAfterFrames: { finishP50: a.finishFrameP50Ms, after2sP50: a.after2sFrameP50Ms },
    startDrivableMedian: {
      before: b.start.drivableMs.median,
      after: a.start.drivableMs.median,
      ratio: ratio(a.start.drivableMs.median, b.start.drivableMs.median),
      bar: "<= 1.15",
    },
    longestFrame2s: { before: b.longestFrame2sMs, after: a.longestFrame2sMs, bar: "after max <= before max" },
    near150AtDrivable: { before: b.near150AtDrivable, after: a.near150AtDrivable, bar: "after median >= 3" },
    underHalfTraffic: { before: b.underHalfTraffic, after: a.underHalfTraffic, bar: "after <= 1 of 15" },
    yieldsBeforeDrivable: {
      before: b.yieldsBeforeDrivable,
      after: a.yieldsBeforeDrivable,
      bar: "after max <= 40",
    },
    kerbsStale: { before: b.kerbsStale, after: a.kerbsStale, bar: "after 0" },
    roadWorkAtDrivable: { before: b.roadWorkAtDrivable, after: a.roadWorkAtDrivable, bar: "after 0" },
    roadEventsWithin5s: { before: b.roadEventsWithin5s, after: a.roadEventsWithin5s, bar: "after 0" },
    townShortAtDrivable: {
      before: b.townShortAtDrivable,
      after: a.townShortAtDrivable,
      liftReasons: a.liftReasons,
    },
    startInstallAfterDrivable: {
      before: b.start.installAfterDrivable,
      after: a.start.installAfterDrivable,
      bar: "after 0",
    },
    errors: { before: b.errors, after: a.errors, bar: "0" },
  };
  process.stdout.write(JSON.stringify(rows, null, 2) + "\n");
}
