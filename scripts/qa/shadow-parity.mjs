// The stable shadow materials (src/render/stableShadow.ts), two ways.
// Default: a fixture page draws the same scene with three's shared shadow override and with the
// per-source overrides, on WebGPU and WebGL2, and compares every pixel (scripts/qa/shadow-parity.html).
// QA_LIVE=1: the game at night in the rain from 東京駅 (seed 20261006), 30 s into the drive, with the
// old behaviour (A: every caster drawn with three's one shared override, whose version alpha-tested
// and opaque draws toggle) and the new (B: StableShadowNode's override per source material)
// alternated A B B A B A A B for QA_SECONDS each (8 by default) in the same page, timing
// RenderObject.getMaterialCacheKey (the cost the toggling brings back every frame) and the frame.
// How A is made in the page: StableShadowNode.materialFor returns three's shared override instead
// of its own, which is the draw three makes without this node. Why not swap the light's shadowNode
// between modes: three builds the light's shadow node once, so a swap would not take effect.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./browser.mjs";

const base = process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/";
const port = Number(process.env.QA_PORT ?? 9368);
const isLive = process.env.QA_LIVE === "1";
const isCount = process.env.QA_COUNT === "1";
const isOrder = process.env.QA_ORDER === "1";

// The served tree's build label (GET <base>__log/build): the fixture page logs no session, so this
// is the report's only record of which tree served it.
const servedBuild = async () => {
  try {
    const res = await fetch(new URL("__log/build", base), { signal: AbortSignal.timeout(10_000) });
    const isOk = res.ok;
    return isOk ? ((await res.json()).build ?? null) : null;
  } catch {
    return null;
  }
};

async function fixture() {
  const servedAtStart = await servedBuild();
  const out = ".qa/perf/shadow-parity";
  mkdirSync(out, { recursive: true });
  const browser = await launch(new URL("scripts/qa/shadow-parity.html", base).href, { port });
  try {
    let ready = false;
    for (let i = 0; i < 30; i++) {
      ready = await browser.evaluate("Boolean(window.__shadowParity)");
      if (ready) break;
      await browser.sleep(500);
    }
    if (!ready) throw new Error("shadow fixture did not load");
    const rows = await browser.evaluate("window.__shadowParity");
    const errors = browser.logs.filter((row) => row.startsWith("[error]") || row.startsWith("[exception]"));
    const report = {
      served: { atStart: servedAtStart, atEnd: await servedBuild() },
      rows,
      logs: browser.logs,
    };
    writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
    await browser.screenshot(`${out}/fixture.png`);
    const hasErrors = errors.length > 0;
    if (hasErrors) throw new Error(JSON.stringify(errors));
    process.stdout.write(JSON.stringify(report) + "\n");
    // Every backend is recorded before the verdict (the page no longer stops at the first mismatch).
    const invalid = rows.filter((row) => !row.isValid);
    const hasInvalid = invalid.length > 0;
    if (hasInvalid)
      throw new Error(
        `parity failed on ${invalid.map((row) => row.backend).join(", ")}; see ${out}/report.json`,
      );
  } finally {
    await browser.close();
  }
}

async function live() {
  const seconds = Number(process.env.QA_SECONDS ?? 8);
  const out = join(".qa/perf", new Date().toISOString().replace(/[:.]/g, "-") + "-shadow-cache");
  mkdirSync(out, { recursive: true });
  const url = new URL(base);
  for (const [key, value] of Object.entries({
    seed: "20261006",
    start: "35.681236,139.767125",
    time: "night",
    weather: "rain",
  }))
    url.searchParams.set(key, value);
  const report = {
    // Why not the tool's own git commit and status (as first written): the tool and the page's
    // server can be different trees (scripts/qa/servedBuild.ts); the served label says which was measured.
    served: { atStart: await servedBuild(), atEnd: null },
    url: url.href,
    seconds,
    samples: [],
  };
  const save = () => writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  const browser = await launch(url.href, { port });
  try {
    let ready = false;
    for (let i = 0; i < 120 && !ready; i++) {
      ready = await browser.evaluate("window.__game?.getState() === 'ready'").catch(() => false);
      if (!ready) await browser.sleep(1000);
    }
    if (!ready) throw new Error("game did not become ready");
    await browser.evaluate("__game.start()");
    await browser.sleep(30000);
    report.context = await browser.evaluate(`(async () => {
      const G = __game;
      const { StableShadowNode } = await import(new URL('src/render/stableShadow.ts', location.href).href);
      const node = G.env.sun.shadow.shadowNode;
      const isStable = node instanceof StableShadowNode;
      if (!isStable) throw new Error('the sun has no StableShadowNode from this module');
      const materialFor = StableShadowNode.prototype.materialFor;
      window.__qaLegacy = false;
      StableShadowNode.prototype.materialFor = function (source) {
        const isLegacy = window.__qaLegacy;
        if (isLegacy) return this.getShadowMaterial();
        return materialFor.call(this, source);
      };
      const ro = G.renderer._objects._renderObjects.values().next().value;
      const proto = Object.getPrototypeOf(ro);
      const key = proto.getMaterialCacheKey;
      window.__qaKey = { ms: 0, calls: 0 };
      proto.getMaterialCacheKey = function (...args) {
        const t0 = performance.now();
        try { return key.apply(this, args); } finally { __qaKey.ms += performance.now() - t0; __qaKey.calls++; }
      };
      return { render: G.renderInfo, userAgent: navigator.userAgent,
        session: G.debug.logs.query({ event: 'session_start' }).at(-1)?.traceId };
    })()`);
    for (const mode of process.env.QA_MODES?.split(",") ?? ["A", "B", "B", "A", "B", "A", "A", "B"]) {
      const sample = await browser.evaluate(`(async () => {
        window.__qaLegacy = ${JSON.stringify(mode)} === 'A';
        // A second to settle into the mode (B builds its per-source overrides once).
        await new Promise((r) => setTimeout(r, 1000));
        __qaKey.ms = 0; __qaKey.calls = 0;
        const stamps = [];
        const until = performance.now() + ${seconds * 1000};
        await new Promise((resolve) => {
          const loop = (t) => { stamps.push(t); if (t >= until) resolve(); else requestAnimationFrame(loop); };
          requestAnimationFrame(loop);
        });
        const frames = stamps.length - 1;
        const gaps = stamps.slice(1).map((t, i) => t - stamps[i]).toSorted((a, b) => a - b);
        return { mode: ${JSON.stringify(mode)}, frames, keyMs: __qaKey.ms, keyCalls: __qaKey.calls,
          keyMsPerFrame: __qaKey.ms / frames, keyCallsPerFrame: __qaKey.calls / frames,
          frameP50: gaps[Math.floor(gaps.length / 2)], frameMax: gaps.at(-1) };
      })()`);
      report.samples.push(sample);
      save();
      process.stdout.write(JSON.stringify(sample) + "\n");
    }
    // How many per-source overrides the node holds (each a cloned NodeMaterial: the memory #5 adds).
    // Why not materials.size (as first written): materials is a WeakMap since 4a3572e and has no size.
    report.overrides = await browser.evaluate("__game.env.sun.shadow.shadowNode.copyCount()");
    report.served.atEnd = await servedBuild();
    report.errors = await browser.evaluate(
      "__game.debug.logs.query({event:/uncaught_error|road_network_failed|log_schema_invalid/})",
    );
    save();
    const hasErrors = report.errors.length > 0;
    if (hasErrors) throw new Error(`runtime errors: ${join(out, "report.json")}`);
    process.stdout.write(JSON.stringify({ report: join(out, "report.json") }) + "\n");
  } finally {
    await browser.close();
  }
}

/**
 * QA_COUNT=1: whether the per-source shadow copies level off on a long drive with traffic (the
 * review of #147: a Map held every source ever drawn, such as a retired car's cloned lamp material).
 * At night in the rain from 東京駅, the car warps between 東京駅 and 900 m north every 30 s for
 * QA_MINUTES (10 by default), so the town and its traffic come and go; every minute, after a forced
 * GC (and a second for the FinalizationRegistry to run), the node's copyCount, the distinct caster
 * materials in the scene and the heap are read.
 */
async function count() {
  const minutes = Number(process.env.QA_MINUTES ?? 10);
  const out = join(".qa/perf", new Date().toISOString().replace(/[:.]/g, "-") + "-shadow-copies");
  mkdirSync(out, { recursive: true });
  const url = new URL(base);
  for (const [key, value] of Object.entries({
    seed: "20261006",
    start: "35.681236,139.767125",
    time: "night",
    weather: "rain",
  }))
    url.searchParams.set(key, value);
  const report = {
    url: url.href,
    minutes,
    served: { atStart: await servedBuild(), atEnd: null },
    samples: [],
  };
  const save = () => writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  const browser = await launch(url.href, { port });
  try {
    let ready = false;
    for (let i = 0; i < 120 && !ready; i++) {
      ready = await browser.evaluate("window.__game?.getState() === 'ready'").catch(() => false);
      if (!ready) await browser.sleep(1000);
    }
    if (!ready) throw new Error("game did not become ready");
    await browser.evaluate("__game.start()");
    await browser.sleep(30000);
    const points = [
      { lat: 35.6812, lon: 139.7671 },
      { lat: 35.6893, lon: 139.7671 },
    ];
    const read = async (minute) => {
      await browser.send("HeapProfiler.collectGarbage");
      await browser.sleep(1000);
      await browser.send("HeapProfiler.collectGarbage");
      const heap = (await browser.send("Runtime.getHeapUsage")).result;
      // null on a tree without StableShadowNode (main), so the same drive's heap can be read there.
      // Why not materials.size as the fallback (as first written): materials is a WeakMap since 4a3572e.
      const copies = await browser.evaluate(
        "(() => { const n = __game.env.sun.shadow.shadowNode; return typeof n?.copyCount === 'function' ? n.copyCount() : null; })()",
      );
      const cars = await browser.evaluate("__game.traffic?.cars?.length ?? null").catch(() => null);
      // The distinct materials of the shadow casters in the scene now: copies over this are held for
      // sources that left the scene (collected later, or still held by something else).
      const sources = await browser.evaluate(`(() => {
        const seen = new Set();
        __game.scene.traverse((o) => {
          const isCaster = o.castShadow && o.material;
          if (!isCaster) return;
          for (const m of [o.material].flat()) seen.add(m);
        });
        return seen.size;
      })()`);
      const sample = { minute, copies, sources, cars, heapMB: Math.round(Number(heap.usedSize) / 1e6) };
      report.samples.push(sample);
      save();
      process.stdout.write(JSON.stringify(sample) + "\n");
    };
    await read(0);
    for (let minute = 1; minute <= minutes; minute++) {
      for (const p of [points[minute % 2], points[(minute + 1) % 2]]) {
        await browser.evaluate(
          `__game.debug.roads.warp({ name: "QA copies", kind: "QA", lat: ${p.lat}, lon: ${p.lon} })`,
        );
        await browser.sleep(30000);
      }
      await read(minute);
    }
    report.errors = await browser.evaluate(
      "__game.debug.logs.query({event:/uncaught_error|log_schema_invalid/})",
    );
    report.served.atEnd = await servedBuild();
    save();
    const hasErrors = report.errors.length > 0;
    if (hasErrors) throw new Error(`runtime errors: ${join(out, "report.json")}`);
    process.stdout.write(JSON.stringify({ report: join(out, "report.json") }) + "\n");
  } finally {
    await browser.close();
  }
}

/** QA_ORDER=1: the parity page's order run (window.__shadowOrder), written to .qa/perf/shadow-order/report.json. */
async function order() {
  const out = ".qa/perf/shadow-order";
  mkdirSync(out, { recursive: true });
  const servedAtStart = await servedBuild();
  const browser = await launch(new URL("scripts/qa/shadow-parity.html?order=1", base).href, { port });
  try {
    let ready = false;
    for (let i = 0; i < 30 && !ready; i++) {
      ready = await browser.evaluate("Boolean(window.__shadowOrder)");
      if (!ready) await browser.sleep(500);
    }
    if (!ready) throw new Error("order page did not load");
    const rows = await browser.evaluate("window.__shadowOrder");
    const report = {
      served: { atStart: servedAtStart, atEnd: await servedBuild() },
      rows,
      logs: browser.logs,
    };
    writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
    process.stdout.write(JSON.stringify({ report: `${out}/report.json` }) + "\n");
  } finally {
    await browser.close();
  }
}

await (isOrder ? order() : isCount ? count() : isLive ? live() : fixture());
