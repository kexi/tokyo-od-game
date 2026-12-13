// The terrain's photos changing values only (src/world/terrainMaterial.ts), two ways.
// Default: a fixture page (scripts/qa/terrain-imagery-parity.html) draws eight terrain tiles with the
// old material (no map until the photo, then map, mask and needsUpdate) and the new (the white
// placeholder map and the dry mask from the start, values swapped later), in nine states (grey, water
// before the photo, first photo, sharper, other style, water replaced, origin moved, a tile replaced,
// its photo), on WebGPU and WebGL2 by day and night, and compares every pixel and counts the terrain's
// node builds (NodeBuilder.build) after the first frame.
// QA_LIVE=1: the game at night in the rain from 東京駅 (seed 20261006, as perf-road-streaming.mjs),
// 30 s into the drive and once the first road graph is in, then the warps that script ends with
// (QA_MODES, coldWarp,latestWarp by default: 吾妻橋 not loaded yet, and 新宿 replaced by 東京駅), each
// counted from the warp to 10 s after the new roads are in and on until every new chunk has its photo:
// the terrain chunks' synchronous and async node builds and their page time, the render pipelines
// built for a terrain chunk (pipelineCount.ts), and the frames. To compare trees, serve each in turn
// (another server on QA_URL, or the same one with the files swapped): the tree served is recorded.
// The warm-up's builds are recorded once window.__game is there, so a first build made before it
// (the loading screen's compileAsync) is missed: compare the warps, not the warm-up.
// Why not perf-road-streaming.mjs: that script is the baseline later changes are compared with and
// stays as it is (frame-attribution.ts); it records no node builds.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { COUNT_PIPELINES, countKinds } from "./pipelineCount.ts";
import { servedBuild, servedRecord, warnIfNotSame } from "./servedBuild.ts";

const base = process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/";
// QA_PORT: another Chrome DevTools port, for runs side by side.
const port = Number(process.env.QA_PORT ?? 9370);
const isLive = process.env.QA_LIVE === "1";
const label = process.env.QA_LABEL ?? (isLive ? "terrain-imagery-live" : "terrain-imagery");
const out = join(".qa/perf", new Date().toISOString().replace(/[:.]/g, "-") + "-" + label);
mkdirSync(out, { recursive: true });
const sources = {};
for (const file of [
  "src/world/terrain.ts",
  "src/world/terrainMaterial.ts",
  "scripts/qa/terrain-imagery-parity.html",
]) {
  const source = readFileSync(file, "utf8");
  sources[file] = createHash("sha256").update(source).digest("hex");
  writeFileSync(join(out, file.replaceAll("/", "-") + ".txt"), source);
}
const tool = {
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  status: execFileSync("git", ["status", "--short"], { encoding: "utf8" }),
  sources,
};

async function fixture() {
  const servedAtStart = await servedBuild(base);
  const browser = await launch(new URL("scripts/qa/terrain-imagery-parity.html", base).href, { port });
  try {
    let ready = false;
    for (let i = 0; i < 90; i++) {
      ready = await browser.evaluate("Boolean(window.__terrainImageryParity)");
      if (ready) break;
      await browser.sleep(500);
    }
    const isFixtureMissing = !ready;
    if (isFixtureMissing) throw new Error("terrain imagery fixture not ready: " + browser.logs.join("\n"));
    const rows = await browser.evaluate("window.__terrainImageryParity");
    const version = (await browser.send("Browser.getVersion")).result;
    const served = servedRecord(servedAtStart, await servedBuild(base));
    const report = { tool, served, rows, version, host: { cpu: cpus()[0]?.model, load: loadavg() } };
    report.logs = browser.logs;
    writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
    warnIfNotSame(served, join(out, "report.json"));
    const invalid = rows.filter((row) => !row.valid);
    const hasInvalid = invalid.length > 0;
    if (hasInvalid) throw new Error(JSON.stringify({ report: join(out, "report.json"), invalid }));
    const errors = browser.logs.filter((row) => row.startsWith("[error]") || row.startsWith("[exception]"));
    const hasErrors = errors.length > 0;
    if (hasErrors) throw new Error(JSON.stringify(errors));
    process.stdout.write(JSON.stringify({ report: join(out, "report.json"), rows }) + "\n");
  } finally {
    await browser.close();
  }
}

/** Page-side: every node build with its object's name and page time, sync (in a frame) and async apart. */
const RECORD_BUILDS = `(() => {
  const renderer = window.__game?.renderer;
  if (!renderer) return false;
  if (window.__qaBuilds) return true;
  const builds = (window.__qaBuilds = []);
  // photo: the build was for a chunk drawn with its photo (Terrain.loadImagery's CanvasTexture).
  const record = (builder, at, sync) => ({ at, ms: performance.now() - at, sync,
    object: builder.object?.name ?? "", photo: builder.material?.map?.isCanvasTexture === true });
  const original = renderer.debug.onNodeBuilderCreated;
  renderer.debug.onNodeBuilderCreated = (builder, renderObject) => {
    original?.(builder, renderObject);
    const build = builder.build;
    builder.build = function (...args) {
      const at = performance.now();
      try { return build.apply(this, args); }
      finally { builds.push(record(this, at, true)); }
    };
    const buildAsync = builder.buildAsync;
    if (buildAsync) builder.buildAsync = async function (...args) {
      const at = performance.now();
      try { return await buildAsync.apply(this, args); }
      finally { builds.push(record(this, at, false)); }
    };
  };
  return true;
})()`;

/**
 * Page-side: a function that waits up to `ms` for every terrain chunk to have its photo and none to be
 * loading one, and gives the chunks counted and the time waited.
 */
const PHOTOS_IN = `(async (ms) => {
  const start = performance.now();
  const count = () => {
    const chunks = [...__game.terrain.chunks.values()];
    const withPhoto = chunks.filter((c) => c.imageryZoom > 0 && !c.imageryLoading).length;
    return { chunks: chunks.length, withPhoto };
  };
  let seen = count();
  while (seen.withPhoto < seen.chunks && performance.now() - start < ms) {
    await new Promise((r) => setTimeout(r, 250));
    seen = count();
  }
  return { ...seen, waitedMs: performance.now() - start };
})`;

async function live() {
  const url = new URL(base);
  for (const [key, value] of Object.entries({
    seed: "20261006",
    start: "35.681236,139.767125",
    time: "night",
    weather: "rain",
    traffic: "full",
  }))
    url.searchParams.set(key, value);
  for (const [key, value] of new URLSearchParams(process.env.QA_PARAMS ?? ""))
    url.searchParams.set(key, value);
  const servedAtStart = await servedBuild(base);
  const report = { tool, url: url.href, host: { cpu: cpus()[0]?.model, load: loadavg() }, samples: [] };
  const save = () => writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  const browser = await launch(url.href, { port });
  try {
    let ready = false;
    for (let i = 0; i < 120 && !ready; i++) {
      // The recorders go in as soon as the renderer is there, so the first grey chunks count too.
      await browser.evaluate(RECORD_BUILDS);
      await browser.evaluate(COUNT_PIPELINES);
      ready = await browser.evaluate("window.__game?.getState() === 'ready'");
      if (!ready) await browser.sleep(1000);
    }
    if (!ready) throw new Error("game did not become ready");
    await browser.evaluate("__game.start()");
    await browser.sleep(30000);
    let warmed = false;
    for (let i = 0; i < 180 && !warmed; i++) {
      warmed = await browser.evaluate(`__game.getState() === 'playing' &&
        __game.debug.roads.input().lines.length > 100 && !__game.debug.roads.input().loading`);
      if (!warmed) await browser.sleep(1000);
    }
    if (!warmed) throw new Error("game or road data not ready after warmup (check for HMR)");
    report.warmupPhotos = await browser.evaluate(`${PHOTOS_IN}(30000)`);
    report.session = await browser.evaluate(
      "__game.debug.logs.query({event:'session_start'}).at(-1)?.traceId ?? null",
    );
    report.warmup = await browser.evaluate(`(() => {
      const terrain = __qaBuilds.filter((b) => b.object.startsWith('terrain-'));
      return { terrainSync: terrain.filter((b) => b.sync).length, terrainAsync: terrain.filter((b) => !b.sync).length,
        terrainMs: terrain.reduce((n, b) => n + b.ms, 0), builds: __qaBuilds.length, terrain };
    })()`);
    const modes = process.env.QA_MODES?.split(",") ?? ["coldWarp", "latestWarp"];
    for (const mode of modes) {
      const loadBefore = loadavg();
      const scene = await browser.evaluate(`(async () => {
        const G = __game, mode = ${JSON.stringify(mode)};
        const {frameStats} = await import(new URL('src/game/perf.ts', location.href).href);
        const stamps = [];
        let finished = false;
        const frames = new Promise((resolve) => {
          const loop = (t) => { stamps.push(t); if (finished) resolve(stamps); else requestAnimationFrame(loop); };
          requestAnimationFrame(loop);
        });
        const beforeLines = G.debug.roads.input().lines;
        const start = performance.now();
        const cold = mode === 'coldWarp';
        if (!cold) G.debug.roads.warp({name:'QA obsolete', kind:'QA', lat:35.6896, lon:139.6917});
        const goal = cold ? {lat:35.7101, lon:139.8015} : {lat:35.6813, lon:139.7671};
        const name = cold ? 'QA cold Azuma bridge' : 'QA latest';
        G.debug.roads.warp({name, kind:'QA', ...goal});
        for (let i = 0; i < 360; i++) {
          const input = G.debug.roads.input();
          const landed = G.debug.logs.query({event:'warp_landed'}).at(-1);
          const near = Math.abs(input.center.lat-goal.lat) < 0.002 && Math.abs(input.center.lon-goal.lon) < 0.002;
          const done = landed?.to === name && input.lines !== beforeLines && near && !input.loading;
          if (done) break;
          if (i === 359) throw new Error('warp or new road data did not finish');
          await new Promise((r) => setTimeout(r, 250));
        }
        await new Promise((r) => setTimeout(r, 10000));
        // Until the new chunks have their photos, so the window holds the photos' arrival.
        const photos = await ${PHOTOS_IN}(30000);
        const end = performance.now();
        finished = true;
        const result = await frames;
        const inside = __qaBuilds.filter((b) => b.at >= start && b.at < end);
        const terrain = inside.filter((b) => b.object.startsWith('terrain-'));
        const inFrame = terrain.filter((b) => b.sync), ahead = terrain.filter((b) => !b.sync);
        const gaps = result.slice(1).map((t, i) => t - result[i]);
        return { mode, start, end, elapsed: end - start, frames: frameStats(result),
          over50: gaps.filter((g) => g > 50).length, longest: Math.max(...gaps),
          terrain: { sync: inFrame.length, syncMs: inFrame.reduce((n, b) => n + b.ms, 0),
            syncMaxMs: Math.max(0, ...inFrame.map((b) => b.ms)), async: ahead.length,
            asyncMs: ahead.reduce((n, b) => n + b.ms, 0) },
          builds: { sync: inside.filter((b) => b.sync).length, async: inside.filter((b) => !b.sync).length },
          photos, terrainBuilds: terrain.map((b) => ({ ...b, at: b.at - start })),
          // The loading screen's span (arrival.ts) on the same clock as the builds: under it or in play.
          arrival: G.debug.logs.query({event:/arrival_shown|arrival_lifted|arrival_timeout/})
            .map((e) => ({ event: e.event, at: Date.parse(e.ts) - performance.timeOrigin - start }))
            .filter((e) => e.at >= 0),
          pipelines: { at: __pipelines.at.filter((t) => t >= start && t < end),
            kinds: __pipelines.kinds.filter((_, i) => __pipelines.at[i] >= start && __pipelines.at[i] < end) },
          session: G.debug.logs.query({event:'session_start'}).at(-1)?.traceId ?? null,
          errors: G.debug.logs.query({event:/uncaught_error|road_network_failed|pavements_failed|road_worker_failed|route_worker_failed|water_worker_failed|water_tile_failed|terrain_worker_failed|terrain_build_failed|log_schema_invalid/}) };
      })()`);
      scene.pipelines = countKinds(scene.pipelines.at, scene.pipelines.kinds, scene.start, scene.end);
      scene.load = { before: loadBefore, after: loadavg() };
      report.samples.push(scene);
      save();
      const isOtherSession = scene.session !== report.session;
      if (isOtherSession) throw new Error("HMR changed the measured session");
      const hasErrors = scene.errors.length > 0;
      if (hasErrors) throw new Error(`${mode} logged a runtime failure; see ${out}/report.json`);
      const { terrain, pipelines, longest, over50, load } = scene;
      process.stdout.write(JSON.stringify({ mode, terrain, pipelines, longest, over50, load }) + "\n");
      await browser.sleep(1000);
    }
    await browser.screenshot(join(out, "night-rain.png"));
    report.served = servedRecord(servedAtStart, await servedBuild(base));
    report.host.loadAfter = loadavg();
    save();
    warnIfNotSame(report.served, join(out, "report.json"));
    process.stdout.write(JSON.stringify({ report: join(out, "report.json"), served: report.served }) + "\n");
  } finally {
    await browser.close();
  }
}

await (isLive ? live() : fixture());
