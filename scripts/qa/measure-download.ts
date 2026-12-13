// How much a player downloads, measured on the wire (DevTools' encodedDataLength: compressed bytes
// with headers) in a fresh headless Chrome with an empty cache: before the data notice is answered
// (a build that has it: the page alone should come), up to the title screen's スタート being ready,
// from スタート until the loading screen lifts, and for `--tail` seconds after it (the far skyline
// comes in then). By host, so the game's own files, PLATEAU's tiles and GSI's show apart. The
// numbers in the data notice (src/dataNotice.ts DATA_SIZES) come from this (knowledge/data-notice.md).
// Only the page is watched: what a Worker fetches (the pedestrians' voice model, ~6 MB) is not counted.
//
//   pnpm exec tsx scripts/qa/measure-download.ts --label prod                      (the published game)
//   pnpm exec tsx scripts/qa/measure-download.ts --label local --base http://127.0.0.1:4173/tokyo-od-game/
//   flags: --places Shinjuku,Asakusa (default all five), --tail 120 (s; 30 ran out mid-download on a
//          slow line), --mobile (an Android phone's user agent: the phone's 画質 and town, as
//          perf-buildings.ts --mobile), --out <file> (.qa/download/<label>.json)
//
// Needs the network to the tile servers (PLATEAU, GSI): run it on a machine that reaches them.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { launch } from "./browser.mjs";
import { freePort } from "./ports";

const ROOT = join(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const flag = (name: string, fallback: string | null): string | null => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};
const label = flag("label", "prod") ?? "prod";
const base = flag("base", "https://kexi.github.io/tokyo-od-game/") ?? "";
const tailS = Number(flag("tail", "120"));
const isMobile = args.includes("--mobile");
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const out = flag("out", join(ROOT, ".qa/download", `${label}.json`)) ?? "";

/** The start places of measure-arrival.mjs: the town's centre, old town, and the station. */
const PLACES = [
  { name: "Shinjuku", lat: 35.6896, lon: 139.7006 },
  { name: "Asakusa", lat: 35.7148, lon: 139.7967 },
  { name: "Ikebukuro", lat: 35.7295, lon: 139.7109 },
  { name: "Shibuya", lat: 35.658, lon: 139.7016 },
  { name: "TokyoStation", lat: 35.681236, lon: 139.767125 },
];
const only = flag("places", null)?.split(",") ?? null;
const places = only ? PLACES.filter((p) => only.includes(p.name)) : PLACES;

type Request = { url: string; host: string; bytes: number; failed: boolean };
type Phase = "notice" | "title" | "start" | "tail";

/** The page's requests through a second DevTools client on the same target, each with its bytes. */
async function watchNetwork(port: number) {
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as Array<{
    type: string;
    webSocketDebuggerUrl: string;
  }>;
  const page = targets.find((t) => t.type === "page");
  if (!page) throw new Error("no page target");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  const urls = new Map<string, string>();
  /** Bytes received so far by request: what a cancelled tile cost before it was dropped. */
  const partial = new Map<string, number>();
  const done: Request[] = [];
  let lastActivity = Date.now();
  const finish = (id: string, bytes: number, failed: boolean) => {
    const url = urls.get(id);
    if (!url) return;
    urls.delete(id);
    partial.delete(id);
    const host = url.startsWith("data:") || url.startsWith("blob:") ? "inline" : new URL(url).host;
    done.push({ url, host, bytes, failed });
  };
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    const p = msg.params;
    if (!msg.method?.startsWith("Network.")) return;
    lastActivity = Date.now();
    if (msg.method === "Network.requestWillBeSent") urls.set(p.requestId, p.request.url);
    if (msg.method === "Network.dataReceived")
      partial.set(p.requestId, (partial.get(p.requestId) ?? 0) + (p.encodedDataLength ?? 0));
    if (msg.method === "Network.loadingFinished") finish(p.requestId, p.encodedDataLength, false);
    if (msg.method === "Network.loadingFailed") finish(p.requestId, partial.get(p.requestId) ?? 0, true);
  });
  ws.send(JSON.stringify({ id: 1, method: "Network.enable", params: {} }));
  // An empty cache for every request, also for the second load of a file the page asks for again.
  ws.send(JSON.stringify({ id: 2, method: "Network.setCacheDisabled", params: { cacheDisabled: true } }));
  await new Promise((r) => setTimeout(r, 200));
  return {
    /** Everything finished since the last call. */
    take: () => done.splice(0),
    inFlight: () => urls.size,
    quietMs: () => Date.now() - lastActivity,
    close: () => ws.close(),
  };
}

const mb = (bytes: number) => Math.round(bytes / 1e4) / 100;
function summarise(requests: Request[]) {
  const byHost = new Map<string, { requests: number; bytes: number }>();
  for (const r of requests) {
    const h = byHost.get(r.host) ?? { requests: 0, bytes: 0 };
    h.requests++;
    h.bytes += r.bytes;
    byHost.set(r.host, h);
  }
  const total = requests.reduce((s, r) => s + r.bytes, 0);
  return {
    requests: requests.length,
    failed: requests.filter((r) => r.failed).length,
    mb: mb(total),
    hosts: Object.fromEntries(
      [...byHost]
        .toSorted((a, b) => b[1].bytes - a[1].bytes)
        .map(([h, v]) => [h, { requests: v.requests, mb: mb(v.bytes) }]),
    ),
    largest: requests
      .toSorted((a, b) => b.bytes - a.bytes)
      .slice(0, 8)
      .map((r) => ({ url: r.url.slice(0, 160), mb: mb(r.bytes) })),
  };
}

const report: Record<string, unknown> = {
  label,
  base,
  tailS,
  isMobile,
  at: new Date().toISOString(),
  places: [],
};
const save = () => {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 2));
};

for (const place of places) {
  const url = new URL(base);
  url.searchParams.set("start", `${place.lat},${place.lon}`);
  url.searchParams.set("time", "day");
  url.searchParams.set("weather", "clear");
  const port = await freePort();
  const b = await launch("about:blank", { port, width: 1280, height: 720, dataNotice: true });
  const until = async (expr: string, timeoutS: number): Promise<boolean> => {
    for (let i = 0; i < timeoutS; i++) {
      const v = await b.evaluate(expr).catch(() => null);
      if (v) return true;
      await b.sleep(1000);
    }
    return false;
  };
  const phases: Partial<Record<Phase, ReturnType<typeof summarise> & { seconds: number }>> = {};
  try {
    const net = await watchNetwork(port);
    if (isMobile) await b.send("Emulation.setUserAgentOverride", { userAgent: ANDROID_UA });
    let t = Date.now();
    const close = (phase: Phase) => {
      phases[phase] = { ...summarise(net.take()), seconds: Math.round((Date.now() - t) / 100) / 10 };
      t = Date.now();
    };
    await b.send("Page.navigate", { url: url.href });
    // A build with the data notice asks first: what came before the answer is its own phase (it
    // should be the page alone), then this says yes. A build without one goes straight to the title.
    const isAsked = await until(
      `!!document.querySelector('#data-notice')?.open || !!(document.querySelector('#start') && !document.querySelector('#start').disabled)`,
      240,
    );
    if (isAsked && (await b.evaluate("!!document.querySelector('#data-notice')?.open"))) {
      for (let i = 0; i < 20 && net.quietMs() < 3000; i++) await b.sleep(500);
      close("notice");
      await b.evaluate("document.querySelector('#data-notice-ok').click()");
    }
    const isTitleReady = await until(
      "(() => { const s = document.querySelector('#start'); return !!s && !s.disabled; })()",
      240,
    );
    if (!isTitleReady) throw new Error("スタート never became ready");
    for (let i = 0; i < 20 && net.quietMs() < 3000; i++) await b.sleep(500);
    close("title");
    await b.evaluate("document.querySelector('#start').click()");
    await until("document.querySelector('#arrival')?.open", 20);
    const isLifted = await until("!document.querySelector('#arrival')?.open", 240);
    if (!isLifted) throw new Error("the loading screen never lifted");
    close("start");
    await b.sleep(tailS * 1000);
    close("tail");
    net.close();
  } catch (error) {
    (report.places as unknown[]).push({ ...place, error: String(error), phases });
    save();
    await b.close();
    continue;
  }
  await b.close();
  const total = (["notice", "title", "start", "tail"] as const).reduce((s, k) => s + (phases[k]?.mb ?? 0), 0);
  (report.places as unknown[]).push({ ...place, totalMb: Math.round(total * 100) / 100, phases });
  save();
  process.stdout.write(
    `${JSON.stringify({
      place: place.name,
      notice: phases.notice?.mb,
      title: phases.title?.mb,
      start: phases.start?.mb,
      tail: phases.tail?.mb,
      total: Math.round(total * 100) / 100,
    })}\n`,
  );
}
save();
process.stdout.write(`wrote ${out}\n`);
