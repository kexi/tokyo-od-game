// The near PLATEAU façade's shader builds over a load, the warps and a purge of the near town
// (knowledge/facade-shader-layout-performance.md): every node build three makes, synchronous (inside
// a frame) or asynchronous (compileAsync: a tile's preparation, buildings.ts prepareTile, or the
// stand-ins), told façade or not, main or shadow pass, and whether it was for a tile's mesh (shown
// or hidden: since BuildingGpuUnloadPlugin a hidden tile hangs nowhere) or for the stand-ins
// (src/world/facadeShaderLayouts.ts, told by their mesh name); the tiles' preparations that built
// something (building_shader_prepared); the render pipelines by kind (pipelineCount.ts); and after
// each scene the cache keys of the live façade render objects, so a stand-in's key can be checked
// against the tiles' (the retention holds only when they are equal), and whether each stand-in's
// node build is still the one three's cache hands out.
//
// How: page-side JS installed before the page's own wraps `renderer.debug.onNodeBuilderCreated`
// (three calls it for every node builder, before build or buildAsync) as soon as the renderer is
// there, so the loading screen's precompile is counted too. The scenes are frame-attribution.ts's:
// night rain at 東京駅 (seed 20261006, ?traffic=full), start, 30 s and settled roads, then coldWarp
// (吾妻橋, not loaded yet) and latestWarp (新宿 replaced by 東京駅: back where the drive began).
// purge (not by default) then drops every near tile from the CPU cache at once (the LRU's limits
// set to 0 for one unloadUnusedContent), as the LRU does to a layout's last tile, and waits for the
// town to load again: each tile's material is disposed with it, so a layout's build is kept only by
// a stand-in.
// Why not frame-attribution.ts: its profile tells three's build from the rest, not whose material it
// built. Why not perf-road-streaming.mjs: that script stays as it is (the baseline every PR is
// compared with).
//
//   just measure-facade-layouts label base [args]
//   pnpm exec tsx scripts/qa/facade-layouts.ts --label L [--base URL] [--modes coldWarp,latestWarp,purge]
//     [--webgl] [--cdp PORT]
//
// --webgl starts the page on 画質 › 描画方式 WebGL (localStorage tod.graphics) instead of WebGPU.
// --cdp fixes Chrome's DevTools port (a free one by default).
// Output: .qa/facade-layouts/<label>.json, and one JSON line a scene on stdout.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { COUNT_PIPELINES, countKinds } from "./pipelineCount.ts";
import { freePort } from "./ports.ts";
import { servedBuild, servedRecord, warnIfNotSame } from "./servedBuild.ts";

/**
 * The stand-ins' mesh name, facadeShaderLayouts.ts STAND_IN_NAME (tests/facadeLayoutsQa.test.ts
 * holds them equal). Why not imported: that module brings three and the façade's textures into Node.
 */
export const STAND_IN_NAME = "facade-layout-stand-in";

/** One node build as the page records it. */
export type Build = {
  at: number;
  ms: number;
  sync: boolean;
  facade: boolean;
  shadow: boolean;
  /** A near tile's mesh, shown or hidden; false for a stand-in. */
  near: boolean;
  geometryKey: string | null;
  cacheKey: number | null;
  context: number | null;
};

type Tally = { n: number; ms: number; maxMs: number };
const round = (ms: number) => Math.round(ms * 10) / 10;

function tally(builds: readonly Build[]): Tally {
  const ms = builds.reduce((a, b) => a + b.ms, 0);
  const maxMs = builds.reduce((a, b) => Math.max(a, b.ms), 0);
  return { n: builds.length, ms: round(ms), maxMs: round(maxMs) };
}

/**
 * The builds whose start is in [from, to), split: the façade's by sync/async, pass (main/shadow) and
 * whose mesh (near tile or stand-in), and the rest by sync/async; with the near façade builds'
 * geometry keys counted (which vertex layouts the real tiles have).
 */
export function summarizeBuilds(builds: readonly Build[], from: number, to: number) {
  const inside = builds.filter((b) => b.at >= from && b.at < to);
  const facade = inside.filter((b) => b.facade);
  const part = (sync: boolean, shadow: boolean, near: boolean) =>
    tally(facade.filter((b) => b.sync === sync && b.shadow === shadow && b.near === near));
  const layouts: Record<string, number> = {};
  for (const b of facade) {
    const isNearKey = b.near && b.geometryKey !== null;
    if (isNearKey) layouts[b.geometryKey as string] = (layouts[b.geometryKey as string] ?? 0) + 1;
  }
  return {
    facade: {
      near: {
        syncMain: part(true, false, true),
        syncShadow: part(true, true, true),
        asyncMain: part(false, false, true),
        asyncShadow: part(false, true, true),
      },
      standIn: { syncMain: part(true, false, false), asyncMain: part(false, false, false) },
    },
    other: {
      sync: tally(inside.filter((b) => !b.facade && b.sync)),
      async: tally(inside.filter((b) => !b.facade && !b.sync)),
    },
    layouts,
    /** Each main-pass façade build: when, how long, and for which key. */
    facadeMain: facade
      .filter((b) => !b.shadow)
      .map(({ at, ms, sync, near, geometryKey, cacheKey, context }) => ({
        at: round(at),
        ms: round(ms),
        sync,
        near,
        geometryKey,
        cacheKey,
        context,
      })),
  };
}

/**
 * Live façade render objects' keys ("main:<cacheKey>:<context>") for near tiles and stand-ins, and
 * for each stand-in's main-pass key whether its node build is the one three's cache holds under it
 * (NodeManager.nodeBuilderCache): a tile drawn while a stand-in's asynchronous build ran builds the
 * same key itself, and when that tile goes three deletes the key from the cache, the stand-in's
 * build with it.
 */
export type KeySnapshot = {
  near: Record<string, number>;
  standIn: Record<string, number>;
  standInCached: Record<string, boolean>;
};

/** The near tiles' main-pass keys that no stand-in holds (a near layout the stand-ins do not keep). */
export function uncoveredKeys(snapshot: KeySnapshot): string[] {
  const held = new Set(Object.keys(snapshot.standIn));
  return Object.keys(snapshot.near).filter((key) => key.startsWith("main:") && !held.has(key));
}

/** The stand-ins' main-pass keys whose build three's cache no longer hands out. */
export function orphanedKeys(snapshot: KeySnapshot): string[] {
  return Object.entries(snapshot.standInCached)
    .filter(([, isCached]) => !isCached)
    .map(([key]) => key);
}

/** Frame gaps (ms) whose frame ends in [from, to): the longest and how many are over 50 ms. */
function frameStats(frames: readonly number[], from: number, to: number) {
  let longest = 0;
  let over50 = 0;
  for (let i = 1; i < frames.length; i++) {
    const isInside = frames[i] >= from && frames[i] < to;
    if (!isInside) continue;
    const gap = frames[i] - frames[i - 1];
    longest = Math.max(longest, gap);
    const isLong = gap > 50;
    if (isLong) over50++;
  }
  return { longestMs: round(longest), over50 };
}

/**
 * Page-side JS for the near tiles' shader preparations that really built something in [from, to)
 * (buildings.ts logs building_shader_prepared only for those, SHADER_LOG_MIN_MS): how many, their
 * summed and longest wait (ms). Page time from the log's wall clock by the page's time origin.
 */
function preparedQuery(from: number, to: number): string {
  return `(() => {
    const t0 = performance.timeOrigin;
    const rows = __game.debug.logs.query({ event: 'building_shader_prepared' }).filter((e) => {
      const at = Date.parse(e.ts) - t0;
      return at >= ${from} && at < ${to};
    });
    const ms = rows.reduce((a, e) => a + e.durationMs, 0);
    const maxMs = Math.max(0, ...rows.map((e) => e.durationMs));
    return { n: rows.length, ms: Math.round(ms * 10) / 10, maxMs: Math.round(maxMs * 10) / 10 };
  })()`;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const ROOT = join(import.meta.dirname, "..", "..");
  const argv = process.argv.slice(2);
  const flag = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const label = flag("label") ?? "run";
  const base = flag("base") ?? "http://localhost:5173/tokyo-od-game/";
  const modes = (flag("modes") ?? "coldWarp,latestWarp").split(",");
  const MODES = ["coldWarp", "latestWarp", "purge"];
  const unknown = modes.filter((m) => !MODES.includes(m));
  const hasUnknown = unknown.length > 0;
  if (hasUnknown) throw new Error(`unknown --modes ${unknown.join(",")} (${MODES.join(", ")})`);
  const isWebgl = argv.includes("--webgl");
  const dir = join(ROOT, ".qa", "facade-layouts");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${label}.json`);
  const url = new URL(base);
  for (const [key, value] of Object.entries({
    seed: "20261006",
    start: "35.681236,139.767125",
    time: "night",
    weather: "rain",
    traffic: "full",
  }))
    url.searchParams.set(key, value);

  // The façade is told by its program key (facade.ts FacadeMaterial: ":plateau-facade-<windows>"),
  // a stand-in by its mesh name (facadeShaderLayouts.ts STAND_IN_NAME), and every other façade is a
  // near tile's (the far skyline has a material of its own). Why not the near tiles' group among the
  // mesh's parents: a hidden tile hangs nowhere (BuildingGpuUnloadPlugin keeps its material), and its
  // render objects counted as stand-ins. The object's own material is the façade in the shadow pass
  // too (the pass draws it with a shadow material of its own).
  const PRELOAD = `
${isWebgl ? 'try { localStorage.setItem("tod.graphics", JSON.stringify({ backend: "webgl" })); } catch {}' : ""}
(() => {
  const S = (window.__fl = { builds: [], frames: [] });
  const isFacade = (m) => typeof m?.customProgramCacheKey === "function" && String(m.customProgramCacheKey()).includes("plateau-facade");
  window.__flIsFacade = isFacade;
  window.__flIsNear = (o) => o?.name !== ${JSON.stringify(STAND_IN_NAME)};
  const install = () => {
    const r = window.__game?.renderer;
    if (!r?.debug || r.__flHooked) return;
    r.__flHooked = true;
    const prior = r.debug.onNodeBuilderCreated;
    r.debug.onNodeBuilderCreated = (builder, ro) => {
      prior?.(builder, ro);
      if (!ro?.isRenderObject) return;
      const record = (sync, at) => {
        const facade = isFacade(ro.object?.material);
        S.builds.push({ at, ms: performance.now() - at, sync, facade,
          shadow: ro.material?.isShadowPassMaterial === true,
          near: window.__flIsNear(ro.object),
          geometryKey: facade ? ro.getGeometryCacheKey() : null,
          cacheKey: facade ? ro.initialCacheKey : null,
          context: ro.context?.id ?? null });
      };
      const build = builder.build;
      builder.build = function (...args) { const at = performance.now(); try { return build.apply(this, args); } finally { record(true, at); } };
      const buildAsync = builder.buildAsync;
      if (buildAsync) builder.buildAsync = async function (...args) { const at = performance.now(); try { return await buildAsync.apply(this, args); } finally { record(false, at); } };
    };
  };
  const tick = (now) => { S.frames.push(now); install(); ${COUNT_PIPELINES}; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
})();`;

  const KEYS = `(() => {
    const out = { near: {}, standIn: {}, standInCached: {} };
    const nodes = __game.renderer._nodes;
    for (const ro of __game.renderer._objects._renderObjects) {
      if (!window.__flIsFacade(ro.object?.material)) continue;
      const pass = ro.material?.isShadowPassMaterial === true ? 'shadow' : 'main';
      const key = pass + ':' + ro.initialCacheKey + ':' + ro.context?.id;
      const isNear = window.__flIsNear(ro.object);
      const into = isNear ? out.near : out.standIn;
      into[key] = (into[key] ?? 0) + 1;
      const isStandInMain = !isNear && pass === 'main';
      if (isStandInMain)
        out.standInCached[key] = nodes.nodeBuilderCache.get(ro.initialCacheKey) === nodes.get(ro).nodeBuilderState;
    }
    return out;
  })()`;

  // Every near tile out of the CPU cache at once, then the town loaded again (+ 10 s). How: the
  // LRU's limits at 0 for one unloadUnusedContent after markAllUnused (its first loop then evicts to
  // the byte limit, used or not), put back at once; the next update asks for the tiles in view again.
  const PURGE = `(async () => {
    const G = __game;
    const lru = G.buildings.tiles.lruCache;
    await new Promise((r) => setTimeout(r, 150));
    const limits = { minSize: lru.minSize, maxSize: lru.maxSize, minBytesSize: lru.minBytesSize, maxBytesSize: lru.maxBytesSize };
    const before = { items: lru.itemList.length, loaded: G.buildings.loadedCount };
    const start = performance.now();
    Object.assign(lru, { minSize: 0, maxSize: 0, minBytesSize: 0, maxBytesSize: 0 });
    lru.markAllUnused();
    lru.unloadUnusedContent();
    Object.assign(lru, limits);
    const left = lru.itemList.length;
    let reloadedMs = null;
    for (let i = 0; i < 480; i++) {
      await new Promise((r) => setTimeout(r, 250));
      const isReloaded = G.buildings.loadedCount > before.loaded && G.buildings.nearbyLoadProgress() >= 0.999;
      if (isReloaded) { reloadedMs = performance.now() - start; break; }
      if (i === 479) throw new Error('the near town did not load again after the purge');
    }
    await new Promise((r) => setTimeout(r, 10000));
    return { start, end: performance.now(), reloadedMs,
      purged: { items: before.items, left, loadedAgain: G.buildings.loadedCount - before.loaded },
      errors: G.debug.logs.query({ event: /uncaught_error|log_schema_invalid|facade_layouts_failed/ }) };
  })()`;

  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", cwd: ROOT }).trim();
  const servedAtStart = await servedBuild(base);
  const report: Record<string, unknown> & { scenes: unknown[] } = {
    label,
    commit: git("rev-parse", "HEAD"),
    status: git("status", "--short"),
    served: servedRecord(servedAtStart, null),
    url: url.href,
    backend: isWebgl ? "webgl" : "auto",
    loadBefore: loadavg(),
    scenes: [],
  };
  const save = () => writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  const cdp = flag("cdp");
  const b = await launch("about:blank", { port: cdp ? Number(cdp) : await freePort(), preload: PRELOAD });
  type Page = { builds: Build[]; frames: number[]; pipelines?: { at: number[]; kinds?: string[] } };
  const read = () =>
    b.evaluate<Page>("({ builds: __fl.builds, frames: __fl.frames, pipelines: window.__pipelines })");
  const scene = async (name: string, from: number, to: number, extra: Record<string, unknown> = {}) => {
    const page = await read();
    const keys = await b.evaluate<KeySnapshot>(KEYS);
    const prepared = await b.evaluate<{ n: number; ms: number; maxMs: number }>(preparedQuery(from, to));
    const summary = {
      name,
      fromMs: Math.round(from),
      toMs: Math.round(to),
      ...summarizeBuilds(page.builds, from, to),
      prepared,
      pipelines: countKinds(page.pipelines?.at ?? [], page.pipelines?.kinds, from, to),
      frames: frameStats(page.frames, from, to),
      keys,
      uncovered: uncoveredKeys(keys),
      orphaned: orphanedKeys(keys),
      load: loadavg(),
      ...extra,
    };
    report.scenes.push(summary);
    save();
    const { facade, frames, pipelines, uncovered, orphaned } = summary;
    const counts = { uncovered: uncovered.length, orphaned: orphaned.length };
    process.stdout.write(`${JSON.stringify({ name, facade, prepared, frames, pipelines, ...counts })}\n`);
  };
  try {
    await b.send("Page.navigate", { url: url.href });
    let readyAt: number | null = null;
    for (let i = 0; i < 480 && readyAt === null; i++) {
      await b.sleep(250);
      const isReady = await b.evaluate<boolean>("window.__game?.getState() === 'ready'").catch(() => false);
      if (isReady) readyAt = await b.evaluate<number>("performance.now()");
    }
    if (readyAt === null) throw new Error("game did not become ready");
    report.context = await b.evaluate(`({ render: __game.renderInfo, userAgent: navigator.userAgent,
      session: __game.debug.logs.query({ event: 'session_start' }).at(-1)?.traceId,
      compiled: __game.debug.logs.query({ event: 'pipelines_compiled' }).at(-1) ?? null })`);
    await scene("load", 0, readyAt);
    const startAt = await b.evaluate<number>(
      "(() => { const t = performance.now(); __game.start(); return t; })()",
    );
    await b.sleep(30000);
    const WARM = `__game.getState() === 'playing' &&
      __game.debug.roads.input().lines.length > 100 && !__game.debug.roads.input().loading`;
    let isWarm = await b.evaluate<boolean>(WARM);
    for (let i = 0; i < 90 && !isWarm; i++) {
      await b.sleep(1000);
      isWarm = await b.evaluate<boolean>(WARM);
    }
    if (!isWarm) throw new Error("game or road data not ready after warmup");
    await scene("drive", startAt, await b.evaluate<number>("performance.now()"));
    for (const mode of modes) {
      const isPurge = mode === "purge";
      if (isPurge) {
        const run = await b.evaluate<Record<string, unknown> & { start: number; end: number }>(PURGE);
        await scene(mode, run.start, run.end, {
          purged: run.purged,
          reloadedMs: run.reloadedMs,
          errors: run.errors,
        });
        const hasErrors = Array.isArray(run.errors) && run.errors.length > 0;
        if (hasErrors) throw new Error(`${mode} logged a failure; see ${file}`);
        await b.sleep(1000);
        continue;
      }
      // The same warps and waits as frame-attribution.ts (and perf-road-streaming.mjs).
      const run = await b.evaluate<Record<string, unknown> & { start: number; end: number }>(`(async () => {
        const G = __game;
        const mode = ${JSON.stringify(mode)};
        await new Promise((r) => setTimeout(r, 150));
        const beforeLines = G.debug.roads.input().lines;
        const start = performance.now();
        const isCold = mode === 'coldWarp';
        if (!isCold) G.debug.roads.warp({ name: 'QA obsolete', kind: 'QA', lat: 35.6896, lon: 139.6917 });
        const goal = isCold ? { lat: 35.7101, lon: 139.8015 } : { lat: 35.6813, lon: 139.7671 };
        const name = isCold ? 'QA cold Azuma bridge' : 'QA latest';
        G.debug.roads.warp({ name, kind: 'QA', ...goal });
        let landedAt = null;
        for (let i = 0; i < 360; i++) {
          const input = G.debug.roads.input();
          const landed = G.debug.logs.query({ event: 'warp_landed' }).at(-1);
          const isNear = Math.abs(input.center.lat - goal.lat) < 0.002 && Math.abs(input.center.lon - goal.lon) < 0.002;
          const isDone = landed?.to === name && input.lines !== beforeLines && isNear && !input.loading;
          if (isDone) { landedAt = performance.now() - start; break; }
          if (i === 359) throw new Error('warp or new road data did not finish');
          await new Promise((r) => setTimeout(r, 250));
        }
        await new Promise((r) => setTimeout(r, 10000));
        return { start, end: performance.now(), landedAtMs: landedAt,
          errors: G.debug.logs.query({ event: /uncaught_error|road_network_failed|pavements_failed|road_worker_failed|log_schema_invalid|facade_layouts_failed|precompile_failed/ }) };
      })()`);
      await scene(mode, run.start, run.end, { landedAtMs: run.landedAtMs, errors: run.errors });
      const hasErrors = Array.isArray(run.errors) && run.errors.length > 0;
      if (hasErrors) throw new Error(`${mode} logged a failure; see ${file}`);
      await b.sleep(1000);
    }
    report.loadAfter = loadavg();
    report.served = servedRecord(servedAtStart, await servedBuild(base));
    save();
    warnIfNotSame(report.served as ReturnType<typeof servedRecord>, file);
    process.stdout.write(`${JSON.stringify({ report: file, served: report.served })}\n`);
  } finally {
    await b.close();
  }
}
