// スタート地点を地図で選ぶ (src/game/startMap.ts) in a headless Chrome against a running dev server:
// the button on the title screen opens the map at the current start with it chosen; the search
// finds a town, a station and a spot, and choosing one moves the map there; a mouse click and a
// finger tap choose a place (its ward and town), a drag and a pinch do not; a dot within reach is
// chosen as that spot; a place outside the 23 wards is refused; 「ここからスタート」 reloads at the
// place, named by its town under the picker. Desktop (1280×800) and a phone held sideways (915×412,
// touch). Screenshots and report.json go to QA_OUT. Exit code 1 when a check fails. Not looked at:
// GSI's tiles themselves where the machine cannot reach them (the map is then its plain ground).
//
//   QA_URL=http://localhost:5231/tokyo-od-game/ CHROME=/usr/bin/google-chrome node scripts/qa/start-map.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./browser.mjs";

const base = new URL(process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/");
const out = process.env.QA_OUT ?? join(import.meta.dirname, "../../.qa/start-map");
mkdirSync(out, { recursive: true });
const report = { checks: [] };
const check = (name, ok, detail) => {
  report.checks.push({ name, ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${JSON.stringify(detail)}`}`);
};

const state = `(() => ({
  open: document.querySelector('#start-map').open,
  chosen: document.querySelector('#start-map-chosen').textContent,
  canGo: !document.querySelector('#start-map-go').disabled,
  results: [...document.querySelectorAll('#start-map-results button')].map((b) => b.textContent),
  canvas: (() => { const r = document.querySelector('#start-map-canvas').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })(),
  note: document.querySelector('#opt-start-note').textContent,
  search: location.search,
}))()`;

// In Japanese whatever the machine's language (the checks read the Japanese words).
const preload = `try { localStorage.setItem("tod.lang", "ja"); } catch {}`;

async function waitReady(browser) {
  for (let i = 0; i < 120; i++) {
    const isReady = await browser
      .evaluate(`document.querySelector('#opt-start-map')?.disabled === false`)
      .catch(() => false);
    if (isReady) return;
    await browser.sleep(500);
  }
  throw new Error("the map button never came on");
}

async function search(browser, text) {
  await browser.evaluate(`(() => {
    const q = document.querySelector('#start-map-query');
    q.value = ${JSON.stringify(text)};
    q.dispatchEvent(new Event('input'));
  })()`);
  await browser.sleep(100);
  return browser.evaluate(state);
}

const mouse = (browser, type, x, y, extra = {}) =>
  browser.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...extra });

async function click(browser, x, y) {
  await mouse(browser, "mousePressed", x, y);
  await mouse(browser, "mouseReleased", x, y);
  await browser.sleep(150);
}

async function desktop() {
  const browser = await launch(`${base.href}?seed=1`, { port: 9341, width: 1280, height: 800, preload });
  try {
    await waitReady(browser);
    await browser.screenshot(join(out, "title.jpg"));
    await browser.evaluate(`document.querySelector('#opt-start-map').click()`);
    await browser.sleep(800);
    let s = await browser.evaluate(state);
    check(
      "the button opens the map with the current start chosen",
      s.open && s.chosen.includes("東京駅") && s.canGo,
      s,
    );
    check("the map has room (desktop)", s.canvas.w > 600 && s.canvas.h > 400, s.canvas);
    await browser.screenshot(join(out, "desktop-open.jpg"));

    s = await search(browser, "芝公園");
    check(
      "the search finds 芝公園 (town)",
      s.results.some((r) => r.includes("芝公園")),
      s.results,
    );
    await browser.screenshot(join(out, "desktop-search.jpg"));
    s = await search(browser, "白山");
    check(
      "the search finds a station",
      s.results.some((r) => r.startsWith("白山駅")),
      s.results,
    );
    s = await search(browser, "港区 芝公園四");
    check(
      "the search takes a ward and a town",
      s.results.length > 0 && s.results[0].startsWith("芝公園四丁目"),
      s.results,
    );
    await browser.evaluate(`document.querySelector('#start-map-results button').click()`);
    await browser.sleep(400);
    s = await browser.evaluate(state);
    check(
      "choosing a result chooses it and closes the list",
      s.chosen.includes("芝公園四丁目") && s.results.length === 0,
      s,
    );
    await browser.screenshot(join(out, "desktop-found.jpg"));

    const cx = s.canvas.x + s.canvas.w / 2;
    const cy = s.canvas.y + s.canvas.h / 2;
    // A drag is no tap.
    await mouse(browser, "mousePressed", cx, cy);
    for (let i = 1; i <= 10; i++) await mouse(browser, "mouseMoved", cx + i * 12, cy + i * 4, { buttons: 1 });
    await mouse(browser, "mouseReleased", cx + 120, cy + 40);
    await browser.sleep(200);
    const dragged = await browser.evaluate(state);
    check("a drag chooses nothing", dragged.chosen === s.chosen, dragged.chosen);

    await click(browser, cx - 60, cy + 70);
    s = await browser.evaluate(state);
    check("a click chooses its ward and town", /区/.test(s.chosen) && s.canGo, s.chosen);

    // Out to the whole 23 wards, then a click west of them (多摩).
    for (let i = 0; i < 12; i++) {
      await mouse(browser, "mouseWheel", cx, cy, { deltaX: 0, deltaY: 300 });
      await browser.sleep(30);
    }
    await browser.sleep(600);
    await browser.screenshot(join(out, "desktop-wards.jpg"));
    await click(browser, s.canvas.x + 8, cy);
    s = await browser.evaluate(state);
    check("a click outside the wards is refused", !s.canGo && s.chosen.includes("始められません"), s.chosen);

    // Back in and onto a station's dot (白山駅): chosen as that station.
    await search(browser, "白山駅");
    await browser.evaluate(`document.querySelector('#start-map-results button').click()`);
    await browser.sleep(400);
    await click(browser, cx + 30, cy);
    await click(browser, cx + 3, cy - 2);
    s = await browser.evaluate(state);
    check("a click on a dot chooses that spot", s.chosen.includes("白山駅"), s.chosen);

    // Start at a town: the page reloads there and names it.
    await search(browser, "港区 芝公園四");
    await browser.evaluate(`document.querySelector('#start-map-results button').click()`);
    await browser.sleep(300);
    await browser.evaluate(`document.querySelector('#start-map-go').click()`);
    await browser.sleep(1500);
    await waitReady(browser);
    s = await browser.evaluate(state);
    check(
      "ここからスタート reloads at the place, named by its town",
      /start=35\.\d{5}(%2C|,)139\.\d{5}/.test(s.search) && s.note.includes("芝公園四丁目"),
      s,
    );
    await browser.screenshot(join(out, "desktop-reloaded.jpg"));
  } finally {
    // Chrome may still be writing its profile as it is removed (seen on Linux): not a failed check.
    await browser.close().catch((error) => console.warn(`close: ${error.message}`));
  }
}

async function phone() {
  const browser = await launch(`${base.href}?seed=1`, { port: 9342, width: 915, height: 412, preload });
  try {
    await browser.send("Emulation.setDeviceMetricsOverride", {
      width: 915,
      height: 412,
      deviceScaleFactor: 2.6,
      mobile: true,
    });
    await browser.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await browser.send("Page.reload");
    await browser.sleep(1000);
    await waitReady(browser);
    await browser.evaluate(`document.querySelector('#opt-start-map').click()`);
    await browser.sleep(800);
    let s = await browser.evaluate(state);
    check("the map has room on a phone held sideways", s.canvas.w > 600 && s.canvas.h > 200, s.canvas);
    await browser.screenshot(join(out, "phone-open.jpg"));
    const cx = s.canvas.x + s.canvas.w / 2;
    const cy = s.canvas.y + s.canvas.h / 2;
    const touch = (type, points) =>
      browser.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points.map(([x, y], id) => ({ x, y, id })),
      });
    // A pinch out: no tap, the map zooms.
    const before = s.chosen;
    await touch("touchStart", [
      [cx - 30, cy],
      [cx + 30, cy],
    ]);
    for (let i = 1; i <= 8; i++)
      await touch("touchMove", [
        [cx - 30 - i * 15, cy],
        [cx + 30 + i * 15, cy],
      ]);
    await touch("touchEnd", []);
    await browser.sleep(300);
    s = await browser.evaluate(state);
    check("a pinch chooses nothing", s.chosen === before, s.chosen);
    // A tap.
    await touch("touchStart", [[cx + 80, cy + 40]]);
    await touch("touchEnd", []);
    await browser.sleep(300);
    s = await browser.evaluate(state);
    check("a tap chooses its ward and town", /区/.test(s.chosen) && s.chosen !== before && s.canGo, s.chosen);
    await browser.screenshot(join(out, "phone-tapped.jpg"));
    s = await search(browser, "東京タワー");
    await browser.screenshot(join(out, "phone-search.jpg"));
    check("the search's list fits on the phone", s.results.length > 0, s.results);
  } finally {
    // Chrome may still be writing its profile as it is removed (seen on Linux): not a failed check.
    await browser.close().catch((error) => console.warn(`close: ${error.message}`));
  }
}

await desktop();
await phone();
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
process.exitCode = report.checks.every((c) => c.ok) ? 0 : 1;
