// Minimal headless-Chrome driver over the DevTools Protocol (Node's built-in WebSocket), for the
// QA scripts. Each run uses a throwaway profile that is deleted afterwards: profiles cache
// hundreds of MB of map tiles (90 left behind once filled the disk with 35 GB).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/** The app inside a Chrome for Testing build's folder (Puppeteer's and Playwright's both ship it). */
const FOR_TESTING_APP = "Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";

/**
 * The Chrome for Testing builds on this machine, newest folder name first: /Applications, then
 * Puppeteer's (~/.cache/puppeteer/chrome/<build>/chrome-mac-*) and Playwright's
 * (~/Library/Caches/ms-playwright/chromium-<n>/chrome-mac*) caches.
 */
export function chromeForTestingPaths(home = homedir()) {
  const found = [join("/Applications", FOR_TESTING_APP)];
  const caches = [join(home, ".cache/puppeteer/chrome"), join(home, "Library/Caches/ms-playwright")];
  for (const cache of caches) {
    if (!existsSync(cache)) continue;
    const builds = readdirSync(cache)
      .filter((d) => !d.startsWith("."))
      .toSorted((a, b) => b.localeCompare(a, "en", { numeric: true }));
    for (const build of builds) {
      const dir = join(cache, build);
      const platforms = existsSync(dir) ? readdirSync(dir).filter((d) => d.startsWith("chrome-mac")) : [];
      for (const platform of platforms) found.push(join(dir, platform, FOR_TESTING_APP));
    }
  }
  return found.filter((path) => existsSync(path));
}

/**
 * The Chrome the QA scripts drive: $CHROME, else a Chrome for Testing build, else the installed
 * Google Chrome. Why not Google Chrome first, as before: macOS takes the headless one for the
 * person's own Chrome already running, and their Chrome then opened no window while a run lasted
 * (2026-12-13), whatever profile the run used. Chrome for Testing is an app of its own (and has the
 * GPU: the game ran at 60 fps in it).
 */
function chromePath() {
  if (process.env.CHROME) return process.env.CHROME;
  const forTesting = chromeForTestingPaths()[0];
  if (forTesting) return forTesting;
  console.warn(
    "[qa] Chrome for Testing not found: driving the installed Google Chrome, whose own windows will not open " +
      "while this runs (npx @puppeteer/browsers install chrome@stable, or set CHROME)",
  );
  return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
}

/** Resolved at the first launch, so that importing this module warns about nothing. */
let chromeBinary = null;

/**
 * Open `url` in a fresh headless Chrome. `preload` is page-side JS run in every document before the
 * page's own scripts (Page.addScriptToEvaluateOnNewDocument): the teaser's virtual clock. `headed`
 * opens a window instead (the GPU paces frames as for a player: headless Chrome's come in steps of
 * 16.7 ms, so a p95 there reads 33, 50 or 83 ms). `extraArgs` go to Chrome's command line as they are
 * (memory-buildings.ts caps V8's heap with --js-flags). The data notice before the game downloads
 * is answered for the page unless `dataNotice` (then the page asks, as for a new player).
 */
/**
 * The Chromes this process started and has not closed. A run that ends another way than close() (an
 * exception past its finally, a timeout's or a stop's SIGTERM, Ctrl-C) used to leave its headless
 * Chrome running for hours, on its GPU and memory (three were found 10–12 h old, S6 PR 7c): they are
 * killed when the process exits or is told to. Why not detach and leave it to the OS: a headless
 * Chrome does not die with its parent. A SIGKILL still leaves one behind (nothing runs then).
 */
const live = new Set();
let isReaperInstalled = false;
function installReaper() {
  if (isReaperInstalled) return;
  isReaperInstalled = true;
  const reap = () => {
    for (const c of live) c.kill();
    live.clear();
  };
  process.on("exit", reap);
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
    ["SIGHUP", 129],
  ])
    process.on(signal, () => {
      reap();
      process.exit(code);
    });
}

/**
 * How long one DevTools call may take before it fails (ms). A page whose promise never settles (the
 * game waiting on a tileset whose fetch failed: PLATEAU's root tileset over a flaky network, S6 PR
 * 7c's drives hung 80 min on `__game.advance`) used to hang its caller for good.
 */
export const CALL_TIMEOUT_MS = 180_000;

/**
 * How long a Chrome may take to offer its page (ms), headless and a window (over 10 s on a first
 * profile). launch() tries a second Chrome once after the first misses it. Why not 10 s headless (as
 * before): with other QA runs on the machine (load average over 300, 2026-11-15) headless Chromes
 * took longer, and five deck drives were lost as invalid that day.
 */
export const START_MS = 30_000;
export const HEADED_START_MS = 40_000;

/**
 * Page-side: speechSynthesis that speaks to no one. `--mute-audio` does not reach it: on macOS
 * Chrome's browser process speaks through the OS synthesiser and opens the speakers itself (seen
 * in `pmset -g assertions` with the flag on). speak() queues the utterance as the real one would,
 * fires `start`, then `end` after about as long as the line would take (callers that wait on `end`,
 * naviTv's newsreader, go on; navGuide's isSpeaking() stays busy as long), and `speaking` /
 * `pending` follow the queue. As in Chrome, inside an `end` handler the next line (if any) is
 * already the current one, and cancel() fires `error: interrupted` on the line being read only:
 * the lines behind it vanish without an event. Why not utterance.volume = 0 on the real one: the
 * OS synthesiser would still run (and with headless Chrome's voices that come and go, its timing
 * would be the OS's, not the page's).
 * Serialised into the page with addScriptToEvaluateOnNewDocument, so it uses nothing from here.
 */
export function quietSpeech() {
  const synth = globalThis.speechSynthesis;
  const hasSpeech = synth !== undefined;
  if (!hasSpeech) return;
  const nativeCancel = synth.cancel.bind(synth);
  const queue = [];
  let current = null;
  let timer = null;
  let isEnding = false;
  const fire = (u, type) => {
    const hasEvent = typeof SpeechSynthesisEvent === "function";
    u.dispatchEvent(hasEvent ? new SpeechSynthesisEvent(type, { utterance: u }) : new Event(type));
  };
  const fail = (u, error) => {
    const hasEvent = typeof SpeechSynthesisErrorEvent === "function";
    const event = hasEvent
      ? new SpeechSynthesisErrorEvent("error", { utterance: u, error })
      : new Event("error");
    u.dispatchEvent(event);
  };
  // Per character at rate 1, from the real voices on macOS (Chrome 157, rate 1.05): Japanese about
  // 4 characters a second (the 28-character guide line およそ300メートル先、芝公園出口です。斜め左方向です。
  // took 6.8 s), English about 14 (the 44-character In 300 meters, turn right at Shibakoen exit. took 3.2 s). Chinese is taken as Japanese,
  // one syllable a character. Why not one rate for all: 125 ms/char ran Japanese twice too fast
  // (3.3 s), so navGuide's isSpeaking() freed up early in QA only, and English too slow (5.2 s).
  const durationMs = (u) => {
    const text = String(u.text);
    // The utterance's lang decides; the script of the text only when no lang is set.
    const lang = u.lang ?? "";
    const hasLang = lang !== "";
    const isCjk = hasLang ? /^(ja|zh)/i.test(lang) : /[\u3040-\u30ff\u3400-\u9fff]/.test(text);
    const msPerChar = isCjk ? 240 : 75;
    return Math.max(200, (text.length * msPerChar) / (u.rate || 1));
  };
  const begin = () => {
    const u = current;
    const isStale = () => current !== u;
    timer = setTimeout(() => {
      if (isStale()) return;
      fire(u, "start");
      timer = setTimeout(() => {
        if (isStale()) return;
        // The next line is current before `end` fires, as in Chrome (speaking is false inside the
        // handler when nothing follows).
        current = queue.shift() ?? null;
        const following = current;
        isEnding = true;
        try {
          fire(u, "end");
        } finally {
          isEnding = false;
        }
        // A speak() or cancel() in the handler may have started or dropped a line itself.
        const isFollowingStill = following !== null && current === following;
        if (isFollowingStill) begin();
      }, durationMs(u));
    }, 0);
  };
  Object.defineProperty(synth, "speaking", { configurable: true, get: () => current !== null });
  Object.defineProperty(synth, "pending", { configurable: true, get: () => queue.length > 0 });
  synth.speak = (u) => {
    queue.push(u);
    const isIdle = current === null;
    if (!isIdle) return;
    current = queue.shift();
    begin();
  };
  synth.cancel = () => {
    // A cancel() inside an `end` handler drops the line that was next without an event, as in
    // Chrome: it had not begun.
    const interrupted = isEnding ? null : current;
    queue.length = 0;
    current = null;
    clearTimeout(timer);
    // As Chrome does (measured): the line being read is interrupted, the ones behind it vanish.
    if (interrupted) setTimeout(() => fail(interrupted, "interrupted"), 0);
    nativeCancel();
  };
}

/** Page-side: the data notice's yes for this tab (src/dataNotice.ts SESSION_KEY); about:blank has no storage. */
const ACKNOWLEDGE_DATA = `try { sessionStorage.setItem("tod.dataNotice", "ok"); } catch {}`;

export async function launch(
  url,
  {
    port = 9334,
    width = 1280,
    height = 800,
    preload = null,
    callTimeoutMs = CALL_TIMEOUT_MS,
    headed = false,
    startMs = headed ? HEADED_START_MS : START_MS,
    extraArgs = [],
    dataNotice = false,
  } = {},
) {
  // A Chrome left behind on the port (a run that crashed) would answer instead of the new one.
  const isTaken = await fetch(`http://127.0.0.1:${port}/json/version`)
    .then(() => true)
    .catch(() => false);
  if (isTaken) throw new Error(`port ${port} is already in use (an earlier Chrome still running?)`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  installReaper();
  /**
   * One Chrome on a fresh profile and its page target, or null when it offered none within
   * `startMs`: that Chrome is then killed and its profile removed before this returns. Why not leave
   * it to the reaper (as before): the reaper runs at the process's exit, and the live child kept the
   * process from exiting, so a drive-deck.ts whose launch timed out wrote its result and hung, and
   * its `--route all` left one Chrome behind on every try (on a busy machine, loading it more).
   */
  const start = async () => {
    const profile = mkdtempSync(join(tmpdir(), "tokyo-qa-"));
    const chrome = spawn(
      (chromeBinary ??= chromePath()),
      [
        // A window on a fresh profile first shows the first-run dialog instead of a page.
        ...(headed
          ? ["--no-first-run", "--no-default-browser-check", "--disable-extensions"]
          : ["--headless=new"]),
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        `--window-size=${width},${height}`,
        "--enable-gpu",
        "--use-angle=metal",
        "--ignore-gpu-blocklist",
        "--autoplay-policy=no-user-gesture-required",
        // Silent: QA runs (several at once, for hours) played the engine, effects and sirens out of
        // the Mac's speakers. Why not drop the autoplay flag instead: the AudioContext would then stay
        // suspended and the game's sound graph (spatialAudio's nodes and timers) would take another
        // path than a player's. Muting cuts the output alone; everything the tests read runs as is.
        "--mute-audio",
        ...extraArgs,
        "about:blank",
      ],
      { stdio: "ignore" },
    );
    live.add(chrome);
    const exited = new Promise((r) => chrome.once("exit", r));
    chrome.once("exit", () => live.delete(chrome));
    // A command that cannot run (a wrong CHROME) fails at once: no page will come.
    const run = { hasFailed: false };
    chrome.once("error", () => (run.hasFailed = true));
    // A Chrome that ended already (crashed at once, a bad argument) will offer no page either.
    const hasEnded = () => run.hasFailed || chrome.exitCode !== null || chrome.signalCode !== null;
    let targets = [];
    const deadline = Date.now() + startMs;
    while (!hasEnded() && Date.now() < deadline && !targets.some((t) => t.type === "page")) {
      targets = await fetch(`http://127.0.0.1:${port}/json`)
        .then((r) => r.json())
        .catch(() => []);
      await sleep(200);
    }
    const page = targets.find((t) => t.type === "page");
    if (page) return { chrome, profile, page, exited };
    if (!hasEnded()) {
      chrome.kill("SIGKILL");
      await exited;
    }
    live.delete(chrome);
    // Retried: a killed Chrome's helpers (GPU, renderer) outlive it a moment and may still write to
    // the profile; a removal that threw ENOTEMPTY would fail launch() with another error, untried.
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    return null;
  };
  // Once more after a Chrome that did not start in time (a machine busy with other runs).
  const started = (await start()) ?? (await start());
  if (!started) throw new Error("Chrome did not start (set CHROME to its path)");
  const { chrome, profile, page, exited } = started;
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0;
  /** The calls waiting for their answer, by id: { resolve, reject }. */
  const pending = new Map();
  const logs = [];
  /**
   * Fails every call still waiting once the DevTools connection is gone: no answer will come. Why not
   * leave them to the call timeout: a run then sat CALL_TIMEOUT_MS on each call after its Chrome
   * had dropped the socket (October's #27 lost it to one oversized reply and hung).
   */
  const failPending = (error) => {
    for (const call of pending.values()) call.reject(error);
    pending.clear();
  };
  ws.addEventListener("close", (event) => {
    const reason = event.reason ? `: ${event.reason}` : "";
    failPending(new Error(`DevTools connection closed (${event.code}${reason})`));
  });
  ws.addEventListener("error", () => failPending(new Error("DevTools connection failed")));
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id).resolve(msg);
      pending.delete(msg.id);
    } else if (msg.method === "Runtime.consoleAPICalled") {
      logs.push(`[${msg.params.type}] ${msg.params.args.map((a) => a.value ?? a.description).join(" ")}`);
    } else if (msg.method === "Runtime.exceptionThrown") {
      logs.push(
        `[exception] ${msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text}`,
      );
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const isOpen = ws.readyState === WebSocket.OPEN;
      if (!isOpen) {
        reject(new Error(`DevTools ${method}: the connection is not open`));
        return;
      }
      const mid = ++id;
      const timer = setTimeout(() => {
        pending.delete(mid);
        reject(new Error(`DevTools ${method} took over ${callTimeoutMs} ms (the page never answered)`));
      }, callTimeoutMs);
      pending.set(mid, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try {
        ws.send(JSON.stringify({ id: mid, method, params }));
      } catch (error) {
        pending.get(mid)?.reject(error);
        pending.delete(mid);
      }
    });
  await send("Runtime.enable");
  await send("Page.enable");
  // The exact viewport (the headless window's own chrome would take some height): even sizes
  // also keep the teaser's frames encodable.
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${quietSpeech})();` });
  // The data notice (src/dataNotice.ts) answered yes for the tab, as a player who said yes once: the
  // game loads at once, as it did before the notice. `dataNotice: true` leaves it to ask.
  if (!dataNotice) await send("Page.addScriptToEvaluateOnNewDocument", { source: ACKNOWLEDGE_DATA });
  if (preload) await send("Page.addScriptToEvaluateOnNewDocument", { source: preload });
  await send("Page.navigate", { url });
  const evaluate = async (expression) => {
    const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.result?.exceptionDetails)
      throw new Error(res.result.exceptionDetails.exception?.description ?? "evaluate failed");
    return res.result?.result?.value;
  };
  /** A .png file is written losslessly (the share card is cut from it); anything else as JPEG. */
  const screenshot = async (file, quality = 75) => {
    const isPng = file.endsWith(".png");
    const res = await send("Page.captureScreenshot", isPng ? { format: "png" } : { format: "jpeg", quality });
    writeFileSync(file, Buffer.from(res.result.data, "base64"));
    return file;
  };
  const close = async () => {
    ws.close();
    chrome.kill();
    // The exit seen since the start, not a new "exit" listener: a Chrome that ended already (it
    // crashed, or a script sent Browser.close) fires none, and close() waited for good with its
    // profile left behind.
    await exited;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  return { evaluate, screenshot, sleep, logs, close, send };
}
