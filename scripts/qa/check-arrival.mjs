// What the loading screen after a 移動 or スタート does, checked headless on a running dev server
// (knowledge/warp-arrival.md): it is up when スタート or 移動 returns, opaque over the whole view, deaf
// to the keys and the pad's close, gone after its 20 s with the road tiles stuck, never up for a
// refused 移動, it shows the last place of warps chosen in a row, a 移動 close by while the streets
// load (or to the same place twice in a row) reads the place's streets, a paving download a 移動 dropped
// does not hold the next place's screen, the toasts wait for it, and the car it lets go after スタート and
// 移動 stands on its springs and is not thrown up by the first throttle.
//
//   node scripts/qa/check-arrival.mjs --base http://127.0.0.1:6120/tokyo-od-game/
//   flags: --cdp 9423, --shots <dir> (.qa/arrival/shots), --out <file> (.qa/arrival/check.json),
//          --disk-cache <dir> (Chrome's HTTP cache kept there)
// Exit code 1 when a check fails.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./browser.mjs";

const ROOT = join(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const base = new URL(flag("base", "http://127.0.0.1:5173/tokyo-od-game/"));
const CDP = Number(flag("cdp", 9423));
const SHOTS = flag("shots", join(ROOT, ".qa/arrival/shots"));
const OUT = flag("out", join(ROOT, ".qa/arrival/check.json"));
for (const [k, v] of Object.entries({
  seed: "20261006",
  start: "35.681236,139.767125",
  time: "day",
  weather: "clear",
}))
  base.searchParams.set(k, v);
mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, pass, detail = {}) => {
  checks.push({ name, pass: Boolean(pass), ...detail });
  process.stdout.write(JSON.stringify({ name, pass: Boolean(pass), ...detail }) + "\n");
};
// --disk-cache <dir>: Chrome's HTTP cache kept there (measure-arrival.mjs: a slow tile server).
const DISK_CACHE = flag("disk-cache", null);
const browser = await launch(base.href, {
  port: CDP,
  extraArgs: DISK_CACHE ? [`--disk-cache-dir=${DISK_CACHE}`] : [],
});
const ev = (s) => browser.evaluate(s);
const KEYS = { KeyP: ["p", 80], KeyX: ["x", 88], KeyR: ["r", 82], KeyW: ["w", 87], Escape: ["Escape", 27] };
const press = async (code, holdMs = 30) => {
  const [key, vk] = KEYS[code];
  await browser.send("Input.dispatchKeyEvent", { type: "keyDown", code, key, windowsVirtualKeyCode: vk });
  await sleep(holdMs);
  await browser.send("Input.dispatchKeyEvent", { type: "keyUp", code, key, windowsVirtualKeyCode: vk });
};
const logs = (event) => ev(`JSON.stringify(__game.debug.logs.query({event:${event}}))`).then(JSON.parse);
const isOpen = (sel) => ev(`!!document.querySelector(${JSON.stringify(sel)})?.open`);
const waitFor = async (expr, ms) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await ev(expr)) return true;
    await sleep(100);
  }
  return false;
};
const liftedSince = (t0) =>
  ev(`__game.debug.logs.query({event:'arrival_lifted'}).filter((l) => Date.parse(l.ts) >= ${t0}).length`);
/** The road work quiet and no screen up (the next step starts clean). */
const waitQuiet = () =>
  waitFor(
    `!document.querySelector('#arrival').open && !__game.debug.roads.input().loading &&
     Date.now() - Date.parse(__game.debug.logs.query({event:/road_network_built|pavements_built/}).at(-1)?.ts ?? 0) > 2000`,
    90_000,
  );
/** The car's height over the ground under it (m), its speed, whether its body sleeps, its springs. */
const carNow = () =>
  ev(`(() => { const v = __game.vehicle; const p = v.position(); const g = __game.groundY(p.x, p.z, p.y + 2);
    return { clearance: g === null ? null : +(p.y - g).toFixed(3), kmh: +v.speedKmh().toFixed(2),
      sleeping: v.body.isSleeping(), springs: [0, 1, 2, 3].map((i) => +(v.controller.wheelSuspensionLength(i) ?? NaN).toFixed(3)) }; })()`);
/**
 * The car let go by the screen: its height over the ground 0.3 s after the screen closed, then how far
 * that height rises over the 1.2 s from a 0.25 s throttle, and how fast the car went (review r3: held
 * without its springs, it slept on its body 0.38 m up, and the first throttle threw it up 0.41–0.48 m).
 */
const releasedRide = async () => {
  await sleep(300);
  const rest = await carNow();
  await ev(`(() => { const G = __game; const P = (window.__ride = []); const t = Date.now();
    const loop = () => { const p = G.vehicle.position(); const g = G.groundY(p.x, p.z, p.y + 2);
      if (g !== null) P.push([p.y - g, Math.abs(G.vehicle.speedKmh())]);
      if (Date.now() - t < 1200) requestAnimationFrame(loop); };
    requestAnimationFrame(loop); return true; })()`);
  await press("KeyW", 250);
  await sleep(1100);
  const trace = await ev("JSON.stringify(window.__ride)").then(JSON.parse);
  const top = Math.max(...trace.map(([c]) => c));
  return {
    rest,
    riseM: rest.clearance === null ? null : +(top - rest.clearance).toFixed(3),
    kmh: +Math.max(0, ...trace.map(([, k]) => k)).toFixed(1),
    frames: trace.length,
  };
};
/** On its springs when let go (0.78 m up in the base), no throw on the first throttle, and it moved. */
const isRideSound = (ride) =>
  ride.rest.clearance !== null && ride.rest.clearance >= 0.7 && ride.riseM <= 0.1 && ride.kmh > 1;
const warp = (name, lat, lon) =>
  ev(`(() => { __game.debug.roads.warp({name:${JSON.stringify(name)},kind:'QA',lat:${lat},lon:${lon}});
    return { open: document.querySelector('#arrival').open, title: document.querySelector('#arrival-title').textContent,
      t: Date.parse(__game.debug.logs.query({event:'warp_start'}).at(-1)?.ts ?? 0) }; })()`);

try {
  for (let i = 0; i < 400; i++) {
    if (await ev("window.__game?.getState() === 'ready'").catch(() => false)) break;
    await sleep(500);
  }
  // Every toast made, with whether the screen was up then.
  await ev(`(() => { window.__toasts = [];
    new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes)
      if (n.classList?.contains('toast')) window.__toasts.push({ t: Date.now(), text: n.textContent, covered: document.querySelector('#arrival').open });
    }).observe(document.querySelector('#toasts'), { childList: true }); return true; })()`);

  // ----- スタート: up at once, opaque over the whole view -----
  const shown = await ev(`(() => { __game.start(); const d = document.querySelector('#arrival');
    const r = d.getBoundingClientRect(); const cs = getComputedStyle(d);
    return { open: d.open, rect: [r.x, r.y, r.width, r.height], view: [innerWidth, innerHeight], bg: cs.backgroundColor, opacity: cs.opacity }; })()`);
  const alpha = /rgba\([^)]*,\s*([\d.]+)\)/.exec(shown.bg)?.[1] ?? (shown.bg.startsWith("rgb(") ? "1" : "0");
  check("start: up when スタート returns", shown.open, { shown });
  check(
    "start: whole viewport, opaque ground",
    shown.rect[0] === 0 &&
      shown.rect[1] === 0 &&
      shown.rect[2] === shown.view[0] &&
      shown.rect[3] === shown.view[1] &&
      Number(alpha) === 1 &&
      shown.opacity === "1",
    { bg: shown.bg },
  );
  const [started] = await logs("'drive_started'");
  const [arrShown] = await logs("'arrival_shown'");
  const gap = Date.parse(arrShown?.ts ?? 0) - Date.parse(started?.ts ?? 0);
  check("start: arrival_shown within 50 ms of drive_started", Math.abs(gap) <= 50, { gapMs: gap });
  await sleep(1500);
  await browser.screenshot(join(SHOTS, "start-covered.png"));
  const liftedStart = await waitFor("!document.querySelector('#arrival').open", 60_000);
  await browser.screenshot(join(SHOTS, "start-lifted.png"));
  check("start: lifted", liftedStart, { lifted: await logs("'arrival_lifted'") });
  const rideStart = await releasedRide();
  check(
    "start: let go on its springs (0.7 m or more up), no rise over 0.1 m on the first throttle",
    isRideSound(rideStart),
    rideStart,
  );
  await sleep(500);
  const toastsStart = await ev("JSON.stringify(window.__toasts)").then(JSON.parse);
  check(
    "start: no toast while the screen is up, the start's toasts after it",
    toastsStart.length > 0 && toastsStart.every((t) => !t.covered),
    {
      toasts: toastsStart.map((t) => t.text),
    },
  );

  // ----- 移動 under the keys and the pad's close -----
  await waitQuiet();
  await ev("window.__toasts.length = 0");
  const w1 = await warp("Shibuya", 35.658, 139.7016);
  check("warp: up when 移動 returns", w1.open, { title: w1.title });
  await browser.screenshot(join(SHOTS, "warp-covered.png"));
  // Every close the keys cause, however short (the screen opens itself again at once).
  await ev(`(() => { window.__arrivalCloses = 0;
    document.querySelector('#arrival').addEventListener('close', () => window.__arrivalCloses++); return true; })()`);
  for (const code of ["KeyP", "Escape", "KeyX", "KeyR", "Escape", "Escape"]) await press(code);
  const closesByKeys = await ev("window.__arrivalCloses");
  await press("KeyW", 1000);
  await ev(`(() => { const d = document.querySelector('#arrival'); d.requestClose?.(); return true; })()`);
  await sleep(100);
  const afterRequestClose = await isOpen("#arrival");
  await ev("document.querySelector('#arrival').close()");
  await sleep(100);
  const state =
    await ev(`(() => ({ paused: !document.querySelector('#paused').hidden, settings: document.querySelector('#settings').open,
    warp: document.querySelector('#warp').open, open: document.querySelector('#arrival').open, kmh: __game.vehicle.speedKmh(),
    arrival: (({ lifted, clockMs, gatesMs } = __game.debug.arrival() ?? {}) => ({ lifted, clockMs, gatesMs }))() }))()`);
  check(
    "warp: keys and the pad's close do nothing under the screen",
    !state.paused &&
      !state.settings &&
      !state.warp &&
      state.open &&
      afterRequestClose &&
      closesByKeys === 0 &&
      Math.abs(state.kmh) < 0.5,
    { state, afterRequestClose, closesByKeys },
  );
  const lifted1 = await waitFor("!document.querySelector('#arrival').open", 60_000);
  await browser.screenshot(join(SHOTS, "warp-lifted.png"));
  check("warp: lifted once", lifted1 && (await liftedSince(w1.t)) === 1);
  const rideWarp = await releasedRide();
  check(
    "warp: let go on its springs (0.7 m or more up), no rise over 0.1 m on the first throttle",
    isRideSound(rideWarp),
    rideWarp,
  );
  const toastsWarp = await ev("JSON.stringify(window.__toasts)").then(JSON.parse);
  check(
    "warp: no toast while the screen is up, toast.warped after it",
    toastsWarp.every((t) => !t.covered) && toastsWarp.some((t) => t.text.includes("Shibuya")),
    { toasts: toastsWarp.map((t) => t.text) },
  );

  // ----- 移動 chosen while paused -----
  await waitQuiet();
  await press("KeyP");
  const isPaused = await ev("!document.querySelector('#paused').hidden");
  const w2 = await warp("Asakusa", 35.7148, 139.7967);
  const pausedAfterWarp = await ev("!document.querySelector('#paused').hidden");
  const lifted2 = await waitFor("!document.querySelector('#arrival').open", 60_000);
  check(
    "warp while paused: goes on and lifts",
    isPaused && w2.open && !pausedAfterWarp && lifted2 && (await liftedSince(w2.t)) === 1,
    {
      isPaused,
      pausedAfterWarp,
    },
  );

  // ----- two 移動 in a row: the last place, one lift -----
  await waitQuiet();
  await warp("Ikebukuro", 35.7295, 139.7109);
  const w3 = await warp("TokyoStation(back)", 35.681236, 139.767125);
  const lifted3 = await waitFor("!document.querySelector('#arrival').open", 60_000);
  const lifts3 = await ev(
    `JSON.stringify(__game.debug.logs.query({event:'arrival_lifted'}).filter((l) => Date.parse(l.ts) >= ${w3.t}).map((l) => l.to))`,
  ).then(JSON.parse);
  check(
    "warps in a row: the last place shown, one lift for it",
    w3.open &&
      w3.title.includes("TokyoStation") &&
      lifted3 &&
      lifts3.length === 1 &&
      lifts3[0] === "TokyoStation(back)",
    { title: w3.title, lifts: lifts3 },
  );

  // ----- the same place again (within 300 m: no new road load): placed without the 10 s kerb wait -----
  await waitQuiet();
  const w5 = await warp("TokyoStation(back)", 35.681236, 139.767125);
  const lifted5 = await waitFor("!document.querySelector('#arrival').open", 60_000);
  const [lift5] = await ev(
    `JSON.stringify(__game.debug.logs.query({event:'arrival_lifted'}).filter((l) => Date.parse(l.ts) >= ${w5.t}))`,
  ).then(JSON.parse);
  const placedAfterLandingMs = (lift5?.gatesMs?.onStreet ?? Infinity) - (lift5?.gatesMs?.landed ?? 0);
  check(
    "same place again: placed without waiting out the kerbs' 10 s",
    w5.open && lifted5 && placedAfterLandingMs < 5000,
    {
      gatesMs: lift5?.gatesMs,
      placedAfterLandingMs,
    },
  );

  // ----- a 移動 close by while a road load is in flight (the car drove 300 m): the place's streets are
  // read, not left to the dropped load's centre. Driving there is stood in for by moving the car 350 m
  // east, which starts the load as driving does. -----
  await waitQuiet();
  const before = await ev(`(() => { const g = __game.getFrame().toGeodetic(__game.vehicle.position());
    return { lat: g.lat, lon: g.lon }; })()`);
  const eastDeg = (m) => m / (111320 * Math.cos((before.lat * Math.PI) / 180));
  await ev(`(() => { const G = __game; const fr = G.getFrame(); const at = fr.toLocal(${before.lat}, ${before.lon + eastDeg(350)}, fr.origin.h);
    at.y = G.vehicle.position().y + 1; G.vehicle.teleport(at, 0); return true; })()`);
  const isLoading = await waitFor("__game.debug.roads.input().loading", 5000);
  const w6 = await warp("Nearby(in flight)", before.lat, before.lon + eastDeg(390));
  const lifted6 = await waitFor("!document.querySelector('#arrival').open", 30_000);
  const [lift6] = await ev(
    `JSON.stringify(__game.debug.logs.query({event:'arrival_lifted'}).filter((l) => Date.parse(l.ts) >= ${w6.t}))`,
  ).then(JSON.parse);
  check(
    "移動 close by while the streets load: the place's streets read, lifted well before 20 s",
    isLoading && w6.open && lifted6 && lift6?.reason !== "timeout" && lift6.durationMs < 15_000,
    { isLoading, reason: lift6?.reason, durationMs: lift6?.durationMs, gatesMs: lift6?.gatesMs },
  );

  // ----- the same place twice, 0.7 s apart: the second drops the first's load and reads it again -----
  await waitQuiet();
  await warp("Ueno", 35.7138, 139.7773);
  await sleep(700);
  const w7 = await warp("Ueno", 35.7138, 139.7773);
  const lifted7 = await waitFor("!document.querySelector('#arrival').open", 30_000);
  const [lift7] = await ev(
    `JSON.stringify(__game.debug.logs.query({event:'arrival_lifted'}).filter((l) => Date.parse(l.ts) >= ${w7.t}))`,
  ).then(JSON.parse);
  const roads7 = await ev(`(() => { const inp = __game.debug.roads.input();
    return { lines: inp.lines.length, centre: inp.center }; })()`);
  const offUenoDeg = Math.hypot(roads7.centre.lat - 35.7138, roads7.centre.lon - 139.7773);
  check(
    "the same place twice in a row: its streets read, lifted before 20 s",
    lifted7 && lift7?.reason !== "timeout" && roads7.lines > 0 && offUenoDeg < 0.003,
    { reason: lift7?.reason, durationMs: lift7?.durationMs, roads: roads7 },
  );

  // ----- a 移動 that dropped a paving download in flight: the next place's screen does not wait for it
  // (review r2: Shibuya's paving stuck, then Kawaguchi, with no PLATEAU paving, timed out at 20 s) -----
  await waitQuiet();
  await browser.send("Fetch.enable", { patterns: [{ urlPattern: "*13113_shibuya-ku*" }] });
  await warp("Shibuya(paving stuck)", 35.658, 139.7016);
  await sleep(6000);
  const w8 = await warp("Kawaguchi", 35.8019, 139.7175);
  const lifted8 = await waitFor("!document.querySelector('#arrival').open", 30_000);
  const [lift8] = await ev(
    `JSON.stringify(__game.debug.logs.query({event:'arrival_lifted'}).filter((l) => Date.parse(l.ts) >= ${w8.t}))`,
  ).then(JSON.parse);
  await browser.send("Fetch.disable");
  check(
    "a 移動 that dropped a paving download: the next place lifts before 20 s",
    w8.open && lifted8 && lift8?.reason !== "timeout" && lift8.durationMs < 19_000,
    { reason: lift8?.reason, durationMs: lift8?.durationMs, gatesMs: lift8?.gatesMs },
  );

  // ----- a refused 移動 (取り締まり中): no screen -----
  await waitQuiet();
  const refusedBefore = await ev("__game.debug.logs.query({event:/warp_start|arrival_shown/}).length");
  await ev("document.querySelector('#suspended').hidden = false");
  await ev("__game.debug.roads.warp({name:'Refused',kind:'QA',lat:35.6896,lon:139.7006})");
  const refused = {
    open: await isOpen("#arrival"),
    lines: await ev("__game.debug.logs.query({event:/warp_start|arrival_shown/}).length"),
  };
  await ev("document.querySelector('#suspended').hidden = true");
  check(
    "refused 移動: no screen, no arrival_shown",
    !refused.open && refused.lines === refusedBefore,
    refused,
  );

  // ----- the 20 s cap with the road tiles stuck -----
  await waitQuiet();
  await browser.send("Fetch.enable", { patterns: [{ urlPattern: "*experimental_bvmap*" }] });
  const timeoutsBefore = await ev("__game.debug.logs.query({event:'arrival_timeout'}).length");
  // The close timed in the page (its close event), not by this poll.
  await ev(`(() => { window.__arrivalClosedAt = null;
    document.querySelector('#arrival').addEventListener('close', () => (window.__arrivalClosedAt ??= Date.now()));
    return true; })()`);
  await ev("window.__toasts.length = 0");
  const w4 = await warp("Nerima(stuck)", 35.7356, 139.6517);
  const closed = await waitFor("!document.querySelector('#arrival').open", 30_000);
  const closedAfterMs = (await ev("window.__arrivalClosedAt")) - w4.t;
  await sleep(300);
  const toastsStuck = await ev("JSON.stringify(window.__toasts.map((t) => t.text))").then(JSON.parse);
  const timeouts = await ev(
    `JSON.stringify(__game.debug.logs.query({event:'arrival_timeout'}).slice(${timeoutsBefore}))`,
  ).then(JSON.parse);
  await press("KeyX");
  const warpOpens = await isOpen("#warp");
  await press("Escape");
  await browser.send("Fetch.disable");
  // 20 s and the 250 ms fade: it lifts on the last frame before its 20 s (src/game/arrival.ts).
  check(
    "stuck road tiles: gone within 20 s + fade, arrival_timeout once, 移動 opens after",
    w4.open && closed && closedAfterMs <= 20_000 + 250 && timeouts.length === 1 && warpOpens,
    { closedAfterMs, liftedAfterMs: timeouts[0]?.durationMs ?? null, timeouts, warpOpens },
  );
  // The car still held when the cap lifts the screen: one toast says it is still loading (any locale).
  const isCarHeld = timeouts[0]?.missing?.some((g) => g === "landed" || g === "onStreet") ?? false;
  const STILL_LOADING = ["読み込みが続いています", "Still loading", "仍在加载"];
  check(
    "stuck road tiles: the still-loading toast first when the car is still held",
    !isCarHeld || STILL_LOADING.some((text) => toastsStuck[0]?.includes(text)),
    { isCarHeld, toasts: toastsStuck },
  );

  const errors = await logs("/uncaught_error|log_schema/");
  check("no uncaught_error or log_schema lines", errors.length === 0, { errors });

  // ----- a 移動 on the title (X opens it there too): no screen, whose frame only play steps -----
  await browser.send("Page.reload", { ignoreCache: false });
  await sleep(1500);
  for (let i = 0; i < 400; i++) {
    if (await ev("window.__game?.getState() === 'ready'").catch(() => false)) break;
    await sleep(500);
  }
  await ev("__game.debug.roads.warp({name:'Title',kind:'QA',lat:35.6896,lon:139.7006})");
  await sleep(500);
  check("移動 on the title: no screen", !(await isOpen("#arrival")));
} catch (e) {
  check("ran to the end", false, { error: String(e?.stack ?? e) });
} finally {
  await browser.close();
  writeFileSync(OUT, JSON.stringify({ url: base.href, at: new Date().toISOString(), checks }, null, 2));
  const failed = checks.filter((c) => !c.pass);
  process.stdout.write(
    JSON.stringify({ out: OUT, passed: checks.length - failed.length, failed: failed.map((c) => c.name) }) +
      "\n",
  );
  process.exitCode = failed.length ? 1 : 0;
}
