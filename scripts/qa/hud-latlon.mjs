// The HUD's latitude/longitude line and ?start= following the car (src/game/positionLink.ts), in a
// headless Chrome against a running dev server: nothing written on the title screen; written once
// the car is on its street, then every 20 m / 1 s while it drives, with every other parameter left
// as it was, no reload and no history entry; the HUD line a few times a second, on the ward's line,
// the panel no taller than without it (desktop, phone, narrow window); the line's digits under
// nothing (the time bar, the toolbar; along their top, middle and bottom rows) at desktop widths
// 722–1200, phone sizes 667×375–932×430 and taller touch screens 960×600–1180×820, under the town
// in windows where the time bar reaches the ward's line (and the bus line kept where it does not),
// under the ward on touch screens, in Japanese, English and Chinese; a click and a tap (also on a
// tablet) that copy and say so (and say when the clipboard refuses); written at once where a warp
// lands; the walker followed on foot; the written URL loaded again starts there, with that place
// selected in the start picker; a session started at ?start=here that writes nothing until a warp
// takes the car more than 1 km from the browser's position, and the 自宅 it sets kept out of the URL
// after a reload of a written URL and on another day (no position held); a home saved without the
// mark (before it existed) marked by a tab holding the position near it, and on a day with no
// position held when 現在地 was the start chosen last (自宅へ移動 then writes nothing). Screenshots and
// report.json go to QA_OUT. Exit code 1 when a check fails. Not looked at: the taxi (its pick-up
// does not come within a run), real devices, Safari, Firefox.
//
//   QA_URL=http://localhost:6200/tokyo-od-game/ QA_CDP_PORT=6201 node scripts/qa/hud-latlon.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./browser.mjs";

const base = new URL(process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/");
const out = process.env.QA_OUT ?? join(import.meta.dirname, "../../.qa/realism-design/hud-latlon");
mkdirSync(out, { recursive: true });
const START = "35.68124,139.76712";
const TOWER = { lat: 35.658581, lon: 139.745433 };
// 新宿駅 as the browser's own position, and a "home" 120 m from it (the warp 自宅 would be).
const HERE = { lat: 35.6896, lon: 139.7006 };
const NEAR_HERE = { lat: 35.6906, lon: 139.7012 };
// Parameters the game must leave alone: a bare flag and an encoded value among them, start between.
const firstUrl = `${base.href}?seed=20261207&start=${START}&time=day&weather=clear&qaflag&qa=a%2Cb`;
const hereUrl = `${base.href}?seed=20261207&start=here&time=day&weather=clear&qaflag`;
const nextDayUrl = `${base.href}?seed=20261207&time=day&weather=clear&qaflag`;
/**
 * How long a wait for the streets may take (the car put on its street, a write after it). 12 s on a
 * quiet machine; why not the 30 s of before: with other runs on the machine (load average 70,
 * 2026-12-07) the first write came after it.
 */
const SETTLE_MS = 90_000;
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 16; Pixel 11 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";

const report = {
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  status: execFileSync("git", ["status", "--short"], { encoding: "utf8" }),
  url: firstUrl,
  checks: [],
  phases: {},
};
const save = () => writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
const check = (name, ok, detail) => {
  report.checks.push({ name, ok, detail });
  process.stdout.write(JSON.stringify({ check: name, ok, detail }) + "\n");
};

const startOf = (search) => new URLSearchParams(search).get("start");
const withoutStart = (search) =>
  search
    .replace(/^\?/, "")
    .split("&")
    .filter((pair) => pair.split("=")[0] !== "start")
    .join("&");
const metres = (a, b) => {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6371008.8;
};
/** The distance driven along the samples (a jump over 50 m between two is a warp, not driven). */
const pathLength = (from) => {
  let at = from;
  const path = { metres: 0 };
  path.add = (p) => {
    const step = metres(at, p);
    if (step < 50) path.metres += step;
    at = p;
  };
  return path;
};
const parse = (value) => {
  const [lat, lon] = (value ?? "").split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
};

/**
 * 設定 › 緯度・経度 turned on in every document (off by default since 2026-12-13): the rest of the
 * settings as the page last saved them.
 */
const LATLON_ON = `(() => {
  const saved = JSON.parse(localStorage.getItem("tod.controls") ?? "{}") ?? {};
  localStorage.setItem("tod.controls", JSON.stringify({ ...saved, latlon: true }));
})()`;
const browser = await launch(firstUrl, { port: Number(process.env.QA_CDP_PORT ?? 9373), preload: LATLON_ON });
const READ = `(() => {
  const G = window.__game;
  const geo = (p) => {
    const g = G.getFrame().toGeodetic(p);
    return { lat: g.lat, lon: g.lon };
  };
  const mode = G.getMode();
  return {
    search: location.search,
    hud: document.querySelector('#latlon').textContent.trim(),
    car: geo(G.vehicle.position()),
    mode,
    walker: mode === 'foot' ? geo(G.walker.position()) : null,
    kmh: G.vehicle.speedKmh(),
    historyLength: history.length,
    marker: window.__qaMarker ?? null,
    home: G.getHome(),
    state: G.getState(),
    autopilot: !!G.getAutopilot(),
    errors: G.debug.logs.query({ event: /uncaught_error|log_schema_invalid/ }).length,
  };
})()`;
const read = () => browser.evaluate(READ);
const waitFor = async (what, test, ms, every = 250) => {
  const until = Date.now() + ms;
  for (;;) {
    const state = await read();
    if (test(state)) return state;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(state)}`);
    await browser.sleep(every);
  }
};
const waitReady = async () => {
  for (let i = 0; i < 240; i++) {
    const ready = await browser.evaluate("window.__game?.getState() === 'ready'").catch(() => false);
    if (ready) return;
    await browser.sleep(1000);
  }
  throw new Error("game did not become ready");
};
/** Keeps the autopilot on (its first tries can find no route while the streets come in). */
const drive = async (seconds, onSample) => {
  const until = Date.now() + seconds * 1000;
  let lastTry = 0;
  while (Date.now() < until) {
    const s = await read();
    if (!s.autopilot && Date.now() - lastTry > 2000) {
      lastTry = Date.now();
      await browser.evaluate("window.__game.startAutopilot()");
    }
    onSample?.(s);
    await browser.sleep(250);
  }
};
const rectOf = (selector) =>
  browser.evaluate(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  })()`);
const shootClip = async (file, selector, margin = 8) => {
  const r = await rectOf(selector);
  const clip = { x: Math.max(0, r.x - margin), y: Math.max(0, r.y - margin), width: r.width + margin * 2 };
  const res = await browser.send("Page.captureScreenshot", {
    format: "png",
    clip: { ...clip, height: r.height + margin * 2, scale: 2 },
  });
  writeFileSync(join(out, file), Buffer.from(res.result.data, "base64"));
  return r;
};
/** The boxes of the place panel, its line and its neighbours below in the left column. */
const layout = () =>
  browser.evaluate(`(() => {
    const box = (s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
    };
    const line = document.querySelector('#latlon');
    return {
      coarse: matchMedia('(pointer: coarse)').matches,
      viewport: [innerWidth, innerHeight],
      panel: box('#hud-location'),
      license: box('#hud-license'),
      toolbar: box('#hud-toolbar'),
      lineBox: box('#latlon'),
      // Where its CSS puts it: the round gauge is hidden while the cockpit's own is in view.
      speed: (() => {
        const css = getComputedStyle(document.querySelector('#hud-speed'));
        return { top: innerHeight - parseFloat(css.bottom) - parseFloat(css.height) };
      })(),
      line: { clientWidth: line.clientWidth, scrollWidth: line.scrollWidth, fontSize: getComputedStyle(line).fontSize, text: line.textContent.trim() },
    };
  })()`);
const click = async (selector) => {
  const r = await rectOf(selector);
  const at = { x: r.x + r.width / 2, y: r.y + r.height / 2, button: "left", clickCount: 1 };
  await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  await browser.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await browser.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
};
/**
 * How much of the line's digits is under something else (elementFromPoint every 2 px along the top,
 * middle and bottom rows of their ink: the toolbar of a touch screen comes up to the bottom of it,
 * the time bar down to the top; the worst row counts), and the boxes round it. The digits' ink is
 * measured on a canvas in the line's font: why not the text's box, a Chinese font's is 17 px tall
 * for 12 px digits and runs into the lines above and below with nothing drawn there (nor the comma,
 * whose tail reaches the next line's box). The line's own ancestors
 * (the panel, under its rounded corners) are not over it. `main` is the panel as main draws it: no
 * line, and the bus line back where style.css moves the line under the town (order 1) and hides
 * the bus line for it.
 */
const COVERAGE = `(() => {
  const line = document.querySelector('#latlon');
  const range = document.createRange();
  range.selectNodeContents(line);
  const t = range.getBoundingClientRect();
  const css = getComputedStyle(line);
  const pen = document.createElement('canvas').getContext('2d');
  pen.font = css.fontWeight + ' ' + css.fontSize + ' ' + css.fontFamily;
  const m = pen.measureText('0123456789');
  const baseline = t.top + m.fontBoundingBoxAscent;
  const ink = { top: baseline - m.actualBoundingBoxAscent, bottom: baseline + m.actualBoundingBoxDescent };
  let covered = 0;
  let samples = 0;
  const by = new Set();
  for (const y of [ink.top + 1, (ink.top + ink.bottom) / 2, ink.bottom - 1]) {
    let rowCovered = 0;
    let rowSamples = 0;
    for (let x = t.left + 1; x < t.right; x += 2) {
      rowSamples++;
      const el = document.elementFromPoint(x, y);
      const isLine = el === line || (el !== null && el.contains(line));
      if (isLine) continue;
      rowCovered++;
      by.add(el ? el.id || el.closest('[id]')?.id || el.tagName : 'none');
    }
    covered = Math.max(covered, rowCovered);
    samples = rowSamples;
  }
  const box = (s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  };
  const panel = box('#hud-location');
  const transit = document.querySelector('#transit');
  const transitShown = getComputedStyle(transit).display !== 'none';
  const isMoved = getComputedStyle(line).order === '1';
  line.style.display = 'none';
  if (isMoved) transit.style.display = 'block';
  const main = box('#hud-location');
  line.style.display = '';
  transit.style.display = '';
  return {
    viewport: [innerWidth, innerHeight],
    lang: document.documentElement.lang,
    coarse: matchMedia('(pointer: coarse)').matches,
    font: getComputedStyle(line).fontSize,
    text: { left: t.left, top: t.top, right: t.right, bottom: t.bottom, value: line.textContent.trim() },
    ink,
    coveredPx: covered * 2,
    ofPx: samples * 2,
    by: [...by],
    isMoved,
    transitShown,
    panel,
    main,
    ward: box('#ward'),
    town: box('#town'),
    time: box('#hud-time'),
    license: box('#hud-license'),
    toolbar: box('#hud-toolbar'),
    nav: box('#nav'),
  };
})()`;
/** COVERAGE at each [width, height], as a phone (touch, scale 2) or a desktop window; pictures of `shoot`. */
const sweep = async (sizes, { phone, shoot = [], prefix }) => {
  const results = {};
  for (const [width, height] of sizes) {
    await browser.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: phone ? 2 : 1,
      mobile: phone,
    });
    // The phone opens by itself on some events (a post, a message) and covers the panel's corner.
    await browser.evaluate("window.__game.phone?.close?.()");
    await browser.sleep(1200);
    const name = `${width}x${height}`;
    results[name] = await browser.evaluate(COVERAGE);
    if (shoot.includes(name)) await browser.screenshot(join(out, `${prefix}-${name}.jpg`));
  }
  return results;
};
const coveredOf = (results) =>
  Object.fromEntries(Object.entries(results).map(([name, r]) => [name, { px: r.coveredPx, by: r.by }]));
/**
 * Under the town: where the time bar reaches the ward's line (style.css). By the digits' ink: a
 * Chinese font's text box runs 2 px into the line above with nothing drawn there.
 */
const isUnderTown = (r) => r.ink.top >= r.town.bottom - 1;
const isOnWardLine = (r) => r.ink.top < r.ward.bottom && r.ink.bottom > r.ward.top;
const lastToast = () =>
  browser.evaluate("[...document.querySelectorAll('#toasts .toast')].at(-1)?.textContent ?? null");
const warp = async (name, place) => {
  const landed = await browser.evaluate("window.__game.debug.logs.query({ event: 'warp_landed' }).length");
  await browser.evaluate(
    `window.__game.debug.roads.warp({ name: ${JSON.stringify(name)}, kind: 'QA', lat: ${place.lat}, lon: ${place.lon} })`,
  );
  const since = Date.now();
  for (;;) {
    const n = await browser.evaluate("window.__game.debug.logs.query({ event: 'warp_landed' }).length");
    if (n > landed) return Date.now() - since;
    if (Date.now() - since > 90_000) throw new Error(`warp to ${name} did not land`);
    await browser.sleep(200);
  }
};

const DESKTOP_SIZES = [
  [1200, 800],
  [1199, 800],
  [1100, 800],
  [1024, 800],
  [1023, 800],
  [960, 800],
  [864, 800],
  [760, 800],
  [722, 800],
];
/** Touch screens taller than a phone (max-height 520 px is a phone): tablets held sideways. */
const TABLET_SIZES = [
  [1180, 820],
  [1080, 810],
  [1024, 768],
  [1023, 768],
  [960, 600],
  [800, 600],
];
const PHONE_SIZES = [
  [932, 430],
  [915, 412],
  [900, 412],
  [899, 412],
  [844, 390],
  [780, 360],
  [740, 360],
];
/** Under the town (the bus line hidden) where the time bar reaches the ward's line: style.css. */
const movedUpTo = (lang) => (lang === "en" ? 1199 : 1023);
const checkDesktops = (lang, results) => {
  check(
    `layout ${lang}: desktop windows 722–1200 px leave the digits uncovered`,
    Object.values(results).every((r) => r.coveredPx === 0),
    coveredOf(results),
  );
  const placed = Object.fromEntries(
    Object.entries(results).map(([name, r]) => {
      const isMoved = r.viewport[0] <= movedUpTo(lang);
      const isPlaced = isMoved ? isUnderTown(r) && !r.transitShown : isOnWardLine(r) && r.transitShown;
      return [
        name,
        {
          underTown: isUnderTown(r),
          onWardLine: isOnWardLine(r),
          transitShown: r.transitShown,
          panelBottom: r.panel.bottom,
          mainBottom: r.main.bottom,
          ok: isPlaced && r.panel.bottom <= r.main.bottom + 0.5,
        },
      ];
    }),
  );
  check(
    `layout ${lang}: under the town (no bus line) at ${movedUpTo(lang)} px and less, on the ward's line with the bus line above; the panel no taller than main's`,
    Object.values(placed).every((p) => p.ok),
    placed,
  );
};
/**
 * Touch screens taller than a phone: under the ward where the time bar reaches the ward's line
 * (Japanese and Chinese under 1024 px, English under 1168 px), the digits under nothing and above
 * the toolbar; English 800×600 is recorded, not checked (the bar's left edge is 67 px in: nothing on
 * the panel's top lines is out of its way, knowledge/logging.md).
 */
const checkTablets = (lang, results) => {
  const isKnownCovered = (name) => lang === "en" && name === "800x600";
  const checked = Object.entries(results).filter(([name]) => !isKnownCovered(name));
  check(
    `layout ${lang}: touch screens 960×600–1180×820 leave the digits uncovered (top, middle and bottom rows)`,
    checked.every(([, r]) => r.coveredPx === 0),
    coveredOf(results),
  );
  const placed = Object.fromEntries(
    checked.map(([name, r]) => {
      const isUnder = r.viewport[0] <= (lang === "en" ? 1167 : 1023);
      const isUnderWard = r.ink.top >= r.ward.bottom - 1 && r.ink.bottom <= r.town.top + 1;
      return [
        name,
        {
          underWard: isUnderWard,
          onWardLine: isOnWardLine(r),
          inkBottom: r.ink.bottom,
          toolbarTop: r.toolbar.top,
          ok: (isUnder ? isUnderWard : isOnWardLine(r)) && r.ink.bottom <= r.toolbar.top,
        },
      ];
    }),
  );
  check(
    `layout ${lang}: on touch screens under the ward below ${lang === "en" ? 1168 : 1024} px, on the ward's line above, the digits above the toolbar`,
    Object.values(placed).every((p) => p.ok),
    placed,
  );
  if (lang === "en")
    report.phases.layoutTabletsEn800 = results["800x600"] && {
      covered: results["800x600"].coveredPx,
      of: results["800x600"].ofPx,
    };
};
const checkPhones = (lang, results) => {
  check(
    `layout ${lang}: phones 740×360–932×430 leave the digits uncovered`,
    Object.values(results).every((r) => r.coveredPx === 0),
    coveredOf(results),
  );
  // The line drops under the ward (10 px) under 772 px (English: 900 px): the panel grows by it.
  const gaps = Object.fromEntries(
    Object.entries(results).map(([name, r]) => [
      name,
      {
        gap: r.license.top - r.panel.bottom,
        grew: r.panel.bottom - r.main.bottom,
        wardLine: isOnWardLine(r),
      },
    ]),
  );
  check(
    `layout ${lang}: on phones the place panel ends above the licence panel, as tall as main's while on the ward's line`,
    Object.values(gaps).every((g) => g.gap >= 2 && (!g.wardLine || g.grew <= 0.5)),
    gaps,
  );
};

/** A tap on the line (touch events, as on a phone or a tablet); the toast it leaves. */
const tapLine = async () => {
  const r = await rectOf("#latlon");
  const point = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  await browser.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await browser.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await browser.sleep(600);
  return lastToast();
};
/** Loads `url` afresh as a touch screen (device.ts picks the phone's settings at load) and starts. */
const loadTouch = async (url, width, height) => {
  await browser.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await browser.send("Emulation.setUserAgentOverride", { userAgent: ANDROID_UA });
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await browser.send("Page.navigate", { url });
  await browser.sleep(2000);
  await waitReady();
  await browser.evaluate("window.__game.start()");
  await waitFor("the HUD line on a touch screen", (s) => /^\d+\.\d{5}, \d+\.\d{5}$/.test(s.hud), SETTLE_MS);
  await browser.sleep(6000);
  await browser.evaluate("window.__game.phone?.close?.()");
};
/** Loads `url` afresh as a desktop window 1280×800 and starts. */
const loadDesktop = async (url) => {
  await browser.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await browser.send("Emulation.setUserAgentOverride", { userAgent: "" });
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await browser.send("Page.navigate", { url });
  await browser.sleep(2000);
  await waitReady();
  await browser.evaluate("window.__game.start()");
  await waitFor("the HUD line in a window", (s) => /^\d+\.\d{5}, \d+\.\d{5}$/.test(s.hud), SETTLE_MS);
  await browser.sleep(6000);
};

/** 自宅へ移動 as the player presses it (the button in the 移動 dialog), until the car lands. */
const warpHome = async () => {
  const landed = await browser.evaluate("window.__game.debug.logs.query({ event: 'warp_landed' }).length");
  await browser.evaluate("document.querySelector('#warp-home').click()");
  const since = Date.now();
  for (;;) {
    const n = await browser.evaluate("window.__game.debug.logs.query({ event: 'warp_landed' }).length");
    if (n > landed) return Date.now() - since;
    if (Date.now() - since > 90_000) throw new Error("the warp home did not land");
    await browser.sleep(200);
  }
};

try {
  // ---------- the title screen ----------
  await waitReady();
  await browser.evaluate("window.__qaMarker = 'same page'");
  const title = await read();
  await browser.sleep(3000);
  const titleLater = await read();
  report.phases.title = { title, titleLater };
  check(
    "title: the URL is left as it was while the title screen is up",
    titleLater.search === new URL(firstUrl).search,
    titleLater.search,
  );

  // ---------- the start: written once the car is on its street ----------
  await browser.evaluate("window.__game.start()");
  const startedAt = Date.now();
  const first = await waitFor("the first write", (s) => startOf(s.search) !== START, SETTLE_MS);
  const firstWrite = parse(startOf(first.search));
  report.phases.start = { msToFirstWrite: Date.now() - startedAt, first };
  check(
    "start: ?start= is written with 5 decimals",
    /^\d+\.\d{5},\d+\.\d{5}$/.test(startOf(first.search)),
    startOf(first.search),
  );
  check(
    "start: the written place is the car's (< 3 m)",
    metres(firstWrite, first.car) < 3,
    metres(firstWrite, first.car),
  );
  check(
    "start: every other parameter is kept byte for byte",
    withoutStart(first.search) === withoutStart(new URL(firstUrl).search),
    first.search,
  );

  // ---------- driving: every 20 m and 1 s, the HUD a few times a second ----------
  await browser.evaluate(`(() => {
    window.__qaHudChanges = [];
    new MutationObserver(() => __qaHudChanges.push(performance.now()))
      .observe(document.querySelector('#latlon'), { childList: true, characterData: true, subtree: true });
  })()`);
  const writes = [{ at: Date.now(), value: startOf(first.search) }];
  let maxHudGapM = 0;
  let jumps = 0;
  let lastJumpAt = -Infinity;
  let prevCar = first.car;
  const path = pathLength(first.car);
  await drive(40, (s) => {
    path.add(s.car);
    // A jump (the autopilot's put-back, a respawn) is shown at the next refresh, up to 0.3 s on.
    const isJump = metres(prevCar, s.car) > 30;
    prevCar = s.car;
    if (isJump) {
      jumps++;
      lastJumpAt = Date.now();
    }
    const value = startOf(s.search);
    if (value !== writes.at(-1).value) writes.push({ at: Date.now(), value });
    const shown = parse(s.hud.replace(" ", ""));
    const isSettled = Date.now() - lastJumpAt > 600;
    if (shown && isSettled) maxHudGapM = Math.max(maxHudGapM, metres(shown, s.car) - (s.kmh / 3.6) * 0.4);
  });
  const driven = await read();
  const hudChanges = await browser.evaluate("window.__qaHudChanges");
  const steps = writes.slice(1).map((w, i) => ({
    ms: w.at - writes[i].at,
    m: metres(parse(w.value), parse(writes[i].value)),
  }));
  const hudSpanS = hudChanges.length > 1 ? (hudChanges.at(-1) - hudChanges[0]) / 1000 : 0;
  const hudPerSecond = hudSpanS > 0 ? (hudChanges.length - 1) / hudSpanS : 0;
  report.phases.drive = {
    pathM: path.metres,
    writes,
    steps,
    hudChanges: hudChanges.length,
    hudPerSecond,
    maxHudGapM,
    jumps,
    driven,
  };
  check("drive: the car drove over 100 m", path.metres > 100, path.metres);
  check("drive: ?start= followed it (3 writes or more)", writes.length >= 3, writes.length);
  // Sampled every 250 ms, so a gap reads up to 250 ms short; the 5 decimals round up to 1.6 m off.
  check(
    "drive: no two writes within 20 m (rounding aside) or under 1 s (sampling aside)",
    steps.every((s) => s.m >= 18 && s.ms >= 750),
    steps,
  );
  check("drive: the HUD line changes at most 4 times a second", hudPerSecond <= 4.2, hudPerSecond);
  check("drive: the HUD line follows the car (within 0.4 s of its speed + 3 m)", maxHudGapM < 3, maxHudGapM);
  check(
    "drive: other parameters kept, no reload (same page) and no history entry",
    withoutStart(driven.search) === withoutStart(new URL(firstUrl).search) &&
      driven.marker === "same page" &&
      driven.historyLength === title.historyLength,
    { search: driven.search, marker: driven.marker, history: [title.historyLength, driven.historyLength] },
  );
  await browser.screenshot(join(out, "drive-desktop.jpg"));
  const panel = await shootClip("hud-desktop.png", "#hud-location");
  report.phases.drive.panel = panel;
  // The box under the place panel on a desktop (#nav, top 150px), also with the AI chip's line
  // (shown while the model downloads): as far as without the line (= main), at the same moment
  // (a 🚌 line is 2 px taller than the status line, on main too).
  const desk = await browser.evaluate(`(() => {
    const chip = document.querySelector('#ai-chip');
    const line = document.querySelector('#latlon');
    const wasHidden = chip.hidden;
    const gap = () => document.querySelector('#nav').getBoundingClientRect().top -
      document.querySelector('#hud-location').getBoundingClientRect().bottom;
    const gaps = () => {
      const plain = gap();
      chip.hidden = false;
      chip.textContent ||= 'AI';
      const withChip = gap();
      chip.hidden = wasHidden;
      return { plain, withChip };
    };
    const shown = gaps();
    line.style.display = 'none';
    const main = gaps();
    line.style.display = '';
    const box = line.getBoundingClientRect();
    const ward = document.querySelector('#ward').getBoundingClientRect();
    return { shown, main, sameLineAsWard: box.top < ward.bottom && box.bottom > ward.top };
  })()`);
  report.phases.drive.desktop = desk;
  check(
    "desktop: the line is on the ward's line and the panel ends as far above #nav as on main",
    desk.sameLineAsWard && desk.shown.plain === desk.main.plain && desk.shown.withChip === desk.main.withChip,
    desk,
  );
  // Desktop windows: the time bar is centred over the panel's top right (review r1: 721–990 px hid
  // the last digits). Nothing over the digits; under the town from 1199 px down, the panel no
  // taller than main's (there the bus line gives its place up).
  const desktops = await sweep(DESKTOP_SIZES, {
    phone: false,
    shoot: ["1199x800", "960x800", "864x800", "760x800"],
    prefix: "layout-ja",
  });
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });
  report.phases.layoutDesktop = desktops;
  checkDesktops("ja", desktops);

  // ---------- the copy ----------
  await browser.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const granted = await browser
    .send("Browser.grantPermissions", {
      origin: base.origin,
      permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
    })
    .then(() => true)
    .catch((e) => String(e));
  const shownBefore = (await read()).hud;
  await click("#latlon");
  await browser.sleep(600);
  const copiedToast = await lastToast();
  const clipboard = await browser.evaluate(
    "navigator.clipboard.readText().catch((e) => 'read failed: ' + e)",
  );
  const focus = await browser.evaluate("document.activeElement?.id ?? null");
  await browser.screenshot(join(out, "copied-toast.jpg"));
  await browser.evaluate(
    "navigator.clipboard.writeText = () => Promise.reject(new DOMException('refused', 'NotAllowedError'))",
  );
  await click("#latlon");
  await browser.sleep(600);
  const refusedToast = await lastToast();
  await browser.screenshot(join(out, "refused-toast.jpg"));
  report.phases.copy = { granted, shownBefore, copiedToast, clipboard, focus, refusedToast };
  check(
    "copy: a click copies lat,lon and the toast says so",
    copiedToast?.startsWith("緯度・経度をコピーしました: ") === true &&
      clipboard === copiedToast.split(": ")[1] &&
      /^\d+\.\d{5},\d+\.\d{5}$/.test(clipboard),
    { copiedToast, clipboard },
  );
  check("copy: the button lets go of the focus (Space keeps driving)", focus !== "latlon", focus);
  check(
    "copy: a refused clipboard is said in the toast",
    refusedToast?.startsWith("コピーできませんでした") === true,
    refusedToast,
  );

  // ---------- a warp: written at once where the car is put down ----------
  const landMs = await warp("QA 東京タワー", TOWER);
  const landedAt = Date.now();
  const atTower = await waitFor(
    "the write at the tower",
    (s) => {
      const p = parse(startOf(s.search));
      return p !== null && metres(p, TOWER) < 400;
    },
    SETTLE_MS,
  );
  report.phases.warp = { landMs, msFromLandingToWrite: Date.now() - landedAt, atTower };
  check(
    "warp: ?start= is written where the warp put the car (< 400 m from the tower, < 3 m from the car)",
    metres(parse(startOf(atTower.search)), atTower.car) < 3,
    { start: startOf(atTower.search), toTowerM: metres(parse(startOf(atTower.search)), TOWER) },
  );

  // ---------- on foot: the walker is followed, not the parked car ----------
  // Frames driven by the dev hook with the keys held (main.ts advance): CDP key events would leave
  // this headless page hidden, with no rAF from then on (review r2).
  await browser.evaluate("window.__game.advance(0.3, ['KeyQ'])");
  await browser.evaluate("window.__game.advance(1)");
  const gotOut = await read();
  const walkSearches = new Set([gotOut.search]);
  let worstHudVsWalkerM = 0;
  for (let i = 0; i < 25 && gotOut.mode === "foot"; i++) {
    await browser.evaluate("window.__game.advance(1, ['KeyW'])");
    const s = await read();
    walkSearches.add(s.search);
    const shown = parse(s.hud.replace(" ", ""));
    if (shown && s.walker) worstHudVsWalkerM = Math.max(worstHudVsWalkerM, metres(shown, s.walker));
  }
  await browser.evaluate("window.__game.advance(1.5)");
  const walked = await read();
  const walkedStart = parse(startOf(walked.search));
  report.phases.onFoot = {
    gotOut,
    walked,
    walkedM: walked.walker && gotOut.walker ? metres(walked.walker, gotOut.walker) : null,
    writes: walkSearches.size - 1,
    worstHudVsWalkerM,
  };
  check(
    "on foot: getting out walks (mode foot), and walking 25 s moves over 40 m",
    gotOut.mode === "foot" && walked.walker !== null && metres(walked.walker, gotOut.walker) > 40,
    { mode: gotOut.mode, walkedM: report.phases.onFoot.walkedM },
  );
  // 20 m between writes, and the last one is due once the walker is 20 m past it (plus rounding).
  check(
    "on foot: ?start= follows the walker (2 writes or more, the last within 22 m of the walker) and the HUD shows the walker's place",
    walkSearches.size >= 3 &&
      walkedStart !== null &&
      walked.walker !== null &&
      metres(walkedStart, walked.walker) < 22 &&
      worstHudVsWalkerM < 3,
    {
      writes: walkSearches.size - 1,
      urlToWalkerM: walkedStart && walked.walker && metres(walkedStart, walked.walker),
      urlToCarM: walkedStart && metres(walkedStart, walked.car),
      worstHudVsWalkerM,
    },
  );
  await browser.screenshot(join(out, "on-foot.jpg"));

  const errorsFirst = (await read()).errors;
  check("first page: no uncaught_error or log_schema_invalid", errorsFirst === 0, errorsFirst);

  // ---------- a phone held sideways (Pixel ~915×412, knowledge/headless-browser-testing.md) ----------
  // Loaded afresh as a phone: device.ts picks the phone's settings at load, not on a resize.
  await browser.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: 915,
    height: 412,
    deviceScaleFactor: 2.6,
    mobile: true,
  });
  await browser.send("Emulation.setUserAgentOverride", { userAgent: ANDROID_UA });
  // The address bar as the warp left it: loading it again is a reload (or a shared link).
  const written = await browser.evaluate("location.href");
  const writtenPlace = parse(startOf(new URL(written).search));
  await browser.send("Page.navigate", { url: written });
  await browser.sleep(2000);
  await waitReady();
  const picker = await browser.evaluate(`(() => {
    const s = document.querySelector('#opt-start');
    return { value: s.value, text: s.selectedOptions[0]?.textContent ?? null };
  })()`);
  await browser.evaluate("window.__game.start()");
  await browser.sleep(8000);
  const reloaded = await waitFor(
    "the HUD line on the phone",
    (s) => /^\d+\.\d{5}, \d+\.\d{5}$/.test(s.hud),
    SETTLE_MS,
  );
  report.phases.reload = { written, picker, car: reloaded.car };
  check(
    "reload: the written URL starts the drive where the car was (< 30 m)",
    metres(reloaded.car, writtenPlace) < 30,
    metres(reloaded.car, writtenPlace),
  );
  check(
    "reload: the start picker shows that place as its own entry, not the default",
    picker.value === startOf(new URL(written).search) && picker.text?.startsWith("指定地点（") === true,
    picker,
  );
  const phone = await layout();
  await browser.screenshot(join(out, "phone.jpg"));
  await shootClip("hud-phone.png", "#hud-location");
  // A tap (touch events, as on the phone) copies as a click does.
  const tapToast = await tapLine();
  report.phases.reload.tapToast = tapToast;
  check(
    "phone: a tap on the line copies and says so",
    tapToast?.startsWith("緯度・経度をコピーしました: ") === true,
    tapToast,
  );
  // Phones of other sizes, sideways (the 780×360 of review r1 hid the last digit under the time bar).
  const phones = await sweep([...PHONE_SIZES, [667, 375]], {
    phone: true,
    shoot: ["780x360", "740x360", "667x375"],
    prefix: "layout-ja",
  });
  report.phases.layoutPhones = phones;
  const { "667x375": small, ...rest } = phones;
  checkPhones("ja", rest);
  // Touch screens taller than a phone (review r2: the time bar hid the longitude on tablets).
  const tablets = await sweep(TABLET_SIZES, {
    phone: true,
    shoot: ["1023x768", "960x600"],
    prefix: "tablet-ja",
  });
  report.phases.layoutTablets = tablets;
  checkTablets("ja", tablets);
  check(
    "layout ja: at 667×375 the line is under the ward, uncovered, the panel above the licence panel",
    small.coveredPx === 0 && !isOnWardLine(small) && small.panel.bottom < small.license.top,
    { covered: small.coveredPx, panel: small.panel, license: small.license },
  );
  // A narrow window (max-width 720 px) with a mouse: the panel shows every line there.
  await browser.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: 700,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await browser.sleep(1500);
  // The phone app opened on the wide start covers the corner: put it away for the picture.
  await browser.evaluate("window.__game.phone.close()");
  await browser.sleep(800);
  const narrow = await layout();
  await browser.screenshot(join(out, "narrow.jpg"));
  await shootClip("hud-narrow.png", "#hud-location");
  report.phases.layout = { phone, narrow };
  check(
    "phone: the coarse-pointer layout is in force and the line fits the panel unclipped",
    phone.coarse &&
      phone.line.scrollWidth <= phone.line.clientWidth &&
      phone.panel.right <= 6 + 915 * 0.3 + 1,
    phone,
  );
  check(
    "phone: the place panel ends above the licence panel, which ends above the speedometer",
    phone.panel.bottom + 4 <= phone.license.top && phone.license.bottom <= phone.speed.top,
    { panel: phone.panel, license: phone.license, speed: phone.speed },
  );
  // The toolbar's two rows (top 58px) already cover the panel's clock line on main: not this line.
  check(
    "phone: the line's target is 24 px tall or more (a finger's)",
    phone.lineBox.bottom - phone.lineBox.top >= 24,
    phone.lineBox,
  );
  check(
    "phone: the line sits on the ward's line, clear of the toolbar",
    phone.lineBox.bottom <= phone.toolbar.top && phone.lineBox.top < phone.panel.top + 30,
    { line: phone.lineBox, toolbar: phone.toolbar, panel: phone.panel },
  );
  check(
    "narrow window: the line fits and the place panel ends above the licence panel",
    !narrow.coarse &&
      narrow.line.scrollWidth <= narrow.line.clientWidth &&
      narrow.panel.bottom + 4 <= narrow.license.top,
    { panel: narrow.panel, license: narrow.license, line: narrow.line },
  );
  await browser.send("Emulation.setUserAgentOverride", { userAgent: "" });
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });

  // ---------- review r2: a home saved before Home.nearHere existed ----------
  // Unmarked in tod.home, 120 m from the browser's position this tab holds: loading marks and saves it.
  await browser.evaluate(
    `localStorage.setItem('tod.home', ${JSON.stringify(JSON.stringify(NEAR_HERE))}); sessionStorage.setItem('tokyo-od-game:start-here', ${JSON.stringify(JSON.stringify(HERE))})`,
  );
  await browser.send("Page.navigate", { url: nextDayUrl });
  await browser.sleep(2000);
  await waitReady();
  const legacy = await browser.evaluate(
    "({ home: window.__game.getHome(), stored: JSON.parse(localStorage.getItem('tod.home') ?? 'null') })",
  );
  report.phases.legacyHome = legacy;
  check(
    "privacy: a home saved without the mark, near the position the tab holds, is marked and saved so on load",
    legacy.home?.nearHere === true && legacy.stored?.nearHere === true && legacy.stored.lat === NEAR_HERE.lat,
    legacy,
  );

  // ---------- a session started at the browser's own position ----------
  // No home yet (the first page set one at 東京駅): this session's first drive sets it, near HERE.
  await browser.evaluate(
    `localStorage.removeItem('tod.home'); sessionStorage.setItem('tokyo-od-game:start-here', ${JSON.stringify(JSON.stringify(HERE))})`,
  );
  await browser.send("Page.navigate", { url: hereUrl });
  await browser.sleep(2000);
  await waitReady();
  await browser.evaluate("window.__game.start()");
  await browser.sleep(12_000);
  const hereStart = await read();
  const hereSearches = new Set();
  const herePath = pathLength(hereStart.car);
  await drive(40, (s) => {
    herePath.add(s.car);
    hereSearches.add(s.search);
  });
  const hereDriven = await read();
  report.phases.here = {
    start: hereStart,
    driven: hereDriven,
    pathM: herePath.metres,
    searches: [...hereSearches],
  };
  check(
    "here: the browser's position starts the drive (< 300 m)",
    metres(hereStart.car, HERE) < 300,
    metres(hereStart.car, HERE),
  );
  // 自宅 is set once the car stands on its street and the opening drive begins (main.ts needsTrip).
  const withHome = await waitFor("the 自宅 of the first drive", (s) => s.home !== null, SETTLE_MS).catch(
    () => hereStart,
  );
  check(
    "here: the 自宅 set by the first drive is marked as near the browser's position",
    withHome.home?.nearHere === true && metres(withHome.home, HERE) < 1000,
    withHome.home,
  );
  check(
    "here: driving writes nothing (?start=here stays) while the HUD shows the place",
    // Past URL_MIN_METRES (20 m) and its rounding: a write would have come by now.
    herePath.metres > 25 &&
      [...hereSearches].every((s) => s === new URL(hereUrl).search) &&
      /^\d+\.\d{5}, \d+\.\d{5}$/.test(hereDriven.hud),
    { pathM: herePath.metres, searches: [...hereSearches], hud: hereDriven.hud },
  );
  await warp("QA 自宅", NEAR_HERE);
  await browser.sleep(10_000);
  const homeAgain = await read();
  report.phases.here.home = homeAgain;
  check(
    "here: a warp that lands within 1 km of it (自宅) writes nothing",
    homeAgain.search === new URL(hereUrl).search,
    homeAgain.search,
  );
  await warp("QA 東京タワー", TOWER);
  const away = await waitFor(
    "the write after warping away",
    (s) => {
      const p = parse(startOf(s.search));
      return p !== null && metres(p, TOWER) < 400;
    },
    SETTLE_MS,
  );
  report.phases.here.away = away;
  check(
    "here: a warp far from it writes the new place, other parameters kept",
    withoutStart(away.search) === withoutStart(new URL(hereUrl).search),
    away.search,
  );
  check("here page: no uncaught_error or log_schema_invalid", away.errors === 0, away.errors);

  // ---------- review r1: that URL loaded again in the same tab, then 自宅へ移動 ----------
  // sessionStorage still holds the browser's position; the page's ?start= is the tower's.
  const writtenAway = await browser.evaluate("location.href");
  await browser.send("Page.navigate", { url: writtenAway });
  await browser.sleep(2000);
  await waitReady();
  await browser.evaluate("window.__game.start()");
  // Once the car is down on its street near the tower it is written there (a few metres off).
  await waitFor(
    "the write after the reload",
    (s) => s.search !== new URL(writtenAway).search,
    SETTLE_MS,
  ).catch(() => null);
  await browser.sleep(2000);
  const reloadedAway = await read();
  await warpHome();
  await browser.sleep(10_000);
  const reloadHome = await read();
  const reloadHomeStart = parse(startOf(reloadHome.search));
  report.phases.privacyReload = { before: reloadedAway, after: reloadHome };
  check(
    "privacy: after a reload of a written URL, 自宅へ移動 writes nothing near 自宅 (the address bar keeps the last place)",
    reloadHome.search === reloadedAway.search &&
      reloadHomeStart !== null &&
      metres(reloadHomeStart, reloadHome.home) > 1000 &&
      metres(reloadHome.car, reloadHome.home) < 300,
    {
      before: reloadedAway.search,
      after: reloadHome.search,
      urlToHomeM: reloadHomeStart && metres(reloadHomeStart, reloadHome.home),
      carToHomeM: metres(reloadHome.car, reloadHome.home),
    },
  );
  await browser.screenshot(join(out, "privacy-reload-warp-home.jpg"));

  // ---------- review r1: another day (no position held), the default start, 自宅へ移動 ----------
  await browser.evaluate("sessionStorage.removeItem('tokyo-od-game:start-here')");
  await browser.send("Page.navigate", { url: nextDayUrl });
  await browser.sleep(2000);
  await waitReady();
  await browser.evaluate("window.__game.start()");
  const nextDay = await waitFor(
    "the first write on another day",
    (s) => startOf(s.search) !== null,
    SETTLE_MS,
  );
  await warpHome();
  await browser.sleep(10_000);
  const nextDayHome = await read();
  const nextDayStart = parse(startOf(nextDayHome.search));
  report.phases.privacyNextDay = { before: nextDay, after: nextDayHome };
  check(
    "privacy: on another day 自宅へ移動 writes nothing near the 自宅 a here session set",
    nextDayHome.search === nextDay.search &&
      nextDayStart !== null &&
      metres(nextDayStart, nextDayHome.home) > 1000 &&
      metres(nextDayHome.car, nextDayHome.home) < 300 &&
      nextDayHome.home?.nearHere === true,
    {
      before: nextDay.search,
      after: nextDayHome.search,
      urlToHomeM: nextDayStart && metres(nextDayStart, nextDayHome.home),
      home: nextDayHome.home,
    },
  );
  check(
    "privacy pages: no uncaught_error or log_schema_invalid",
    nextDayHome.errors === 0,
    nextDayHome.errors,
  );

  // ---------- review r3: an old unmarked home, 現在地 the start chosen last, no position held ----------
  // tod.start stays "here" across days (titlePrefs.ts); with the tab's position gone readStart falls
  // back to 東京駅, and 自宅へ移動 lands on a home that an older version saved without the mark.
  await browser.evaluate(
    `localStorage.setItem('tod.home', ${JSON.stringify(JSON.stringify(NEAR_HERE))}); localStorage.setItem('tod.start', 'here'); sessionStorage.removeItem('tokyo-od-game:start-here')`,
  );
  await browser.send("Page.navigate", { url: nextDayUrl });
  await browser.sleep(2000);
  await waitReady();
  await browser.evaluate("window.__game.start()");
  const chosenHere = await waitFor(
    "the first write with 現在地 chosen last",
    (s) => startOf(s.search) !== null,
    SETTLE_MS,
  );
  await warpHome();
  await browser.sleep(10_000);
  const chosenHereHome = await read();
  const chosenHereStored = await browser.evaluate("JSON.parse(localStorage.getItem('tod.home') ?? 'null')");
  // The English and Chinese pages below start from ?start= of their own: the choice is put away.
  await browser.evaluate("localStorage.removeItem('tod.start')");
  const chosenHereStart = parse(startOf(chosenHereHome.search));
  report.phases.privacyChosenHere = { before: chosenHere, after: chosenHereHome, stored: chosenHereStored };
  check(
    "privacy: with 現在地 chosen last and no position held, an old unmarked home is marked and saved, and 自宅へ移動 writes nothing near it",
    chosenHereHome.search === chosenHere.search &&
      chosenHereStart !== null &&
      metres(chosenHereStart, NEAR_HERE) > 1000 &&
      metres(chosenHereHome.car, NEAR_HERE) < 300 &&
      chosenHereHome.home?.nearHere === true &&
      chosenHereStored?.nearHere === true &&
      chosenHereStored.lat === NEAR_HERE.lat,
    {
      before: chosenHere.search,
      after: chosenHereHome.search,
      urlToHomeM: chosenHereStart && metres(chosenHereStart, NEAR_HERE),
      carToHomeM: metres(chosenHereHome.car, NEAR_HERE),
      home: chosenHereHome.home,
      stored: chosenHereStored,
    },
  );
  check(
    "現在地 page: no uncaught_error or log_schema_invalid",
    chosenHereHome.errors === 0,
    chosenHereHome.errors,
  );

  // ---------- English: its time bar is one row, wider than Japanese's ----------
  await browser.evaluate("localStorage.setItem('tod.lang', 'en')");
  await loadDesktop(firstUrl);
  const desktopsEn = await sweep(DESKTOP_SIZES, {
    phone: false,
    shoot: ["1100x800", "864x800"],
    prefix: "layout-en",
  });
  report.phases.layoutDesktopEn = desktopsEn;
  checkDesktops("en", desktopsEn);
  await loadTouch(firstUrl, 915, 412);
  // 667×375 is left out: the English bar wraps there over main's own town line too.
  const phonesEn = await sweep([...PHONE_SIZES, [667, 375]], {
    phone: true,
    shoot: ["844x390", "780x360"],
    prefix: "layout-en",
  });
  report.phases.layoutPhonesEn = phonesEn;
  const { "667x375": smallEn, ...restEn } = phonesEn;
  report.phases.layoutPhonesEn667 = { covered: smallEn.coveredPx, by: smallEn.by };
  checkPhones("en", restEn);
  const tabletsEn = await sweep([...TABLET_SIZES, [1000, 600], [999, 600], [984, 600], [940, 600]], {
    phone: true,
    shoot: ["1080x810", "960x600", "800x600"],
    prefix: "tablet-en",
  });
  report.phases.layoutTabletsEn = tabletsEn;
  checkTablets("en", tabletsEn);
  // The tablet of review r2 (iPad-sized, held sideways): the tap lands on the line, not the toolbar.
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width: 1024,
    height: 768,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await browser.sleep(1200);
  const tabletTap = await tapLine();
  await browser.screenshot(join(out, "tablet-en-1024x768.jpg"));
  report.phases.tabletTap = tabletTap;
  check(
    "tablet en 1024×768: a tap on the line copies and says so",
    tabletTap?.startsWith("Copied the latitude and longitude: ") === true,
    tabletTap,
  );
  const errorsEn = (await read()).errors;
  check("English pages: no uncaught_error or log_schema_invalid", errorsEn === 0, errorsEn);

  // ---------- Chinese: its time bar wraps as Japanese's does ----------
  await browser.evaluate("localStorage.setItem('tod.lang', 'zh')");
  await loadDesktop(firstUrl);
  const desktopsZh = await sweep(DESKTOP_SIZES, { phone: false, shoot: ["1024x800"], prefix: "layout-zh" });
  report.phases.layoutDesktopZh = desktopsZh;
  checkDesktops("zh", desktopsZh);
  await loadTouch(firstUrl, 915, 412);
  const phonesZh = await sweep(PHONE_SIZES, { phone: true, shoot: ["780x360"], prefix: "layout-zh" });
  report.phases.layoutPhonesZh = phonesZh;
  checkPhones("zh", phonesZh);
  const tabletsZh = await sweep(TABLET_SIZES, { phone: true, shoot: ["960x600"], prefix: "tablet-zh" });
  report.phases.layoutTabletsZh = tabletsZh;
  checkTablets("zh", tabletsZh);
  const errorsZh = (await read()).errors;
  check("Chinese pages: no uncaught_error or log_schema_invalid", errorsZh === 0, errorsZh);
} catch (error) {
  check("run", false, String(error));
} finally {
  save();
  await browser.close();
}
const failed = report.checks.filter((c) => !c.ok);
process.stdout.write(JSON.stringify({ report: join(out, "report.json"), failed: failed.length }) + "\n");
process.exit(failed.length > 0 ? 1 : 0);
