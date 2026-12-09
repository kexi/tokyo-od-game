import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { servedBuild, servedRecord, warnIfNotSame } from "./servedBuild.ts";

// The landmarks' cut-outs of real PLATEAU meshes: the reference commit's Buildings.cutFootprints
// (main before BuildingFootprints, which scanned every triangle of every tile) against
// BuildingFootprints.cut, at Tokyo Station and, after a warp, Azumabashi: the 16 largest near and
// 8 largest far meshes of each, and up to 8 more near meshes that meet a ring's box (the largest;
// the ones still scanned), with their real rings, and once more each with a 4 m ring around one of
// its own triangles (so every mesh is cut, not only skipped). Every attribute, the index, the GPU
// versions, the ECEF input and the timed outputs are compared with Object.is; then each side cuts
// each mesh 4 times, old and new alternating, one frame apart (the clone and the compare are not timed).
//   QA_URL=http://localhost:5173/tokyo-od-game/ [QA_PORT=<DevTools port>] just measure-building-footprints
// Why not keep the October script's binary dump of every value (528 files, ~280 MB a run): the
// outputs' SHA-256 are kept instead; the values themselves are the real tiles', re-fetchable.
const reference = "4d6aa55e52cd84d22a546b2b6e87d1cc6b2a69ef";
const out = join(".qa/perf", new Date().toISOString().replace(/[:.]/g, "-") + "-building-footprints");
const refDir = ".qa/reference/building-footprints";
mkdirSync(out, { recursive: true });
mkdirSync(refDir, { recursive: true });
const url = new URL(process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/");
for (const [key, value] of Object.entries({
  seed: "20261006",
  start: "35.681236,139.767125",
  time: "night",
  weather: "rain",
  traffic: "full",
}))
  url.searchParams.set(key, value);
const legacy = execFileSync("git", ["show", reference + ":src/world/buildings.ts"], { encoding: "utf8" });
writeFileSync(join(out, "buildings-legacy.ts.txt"), legacy);
writeFileSync(
  join(refDir, "buildings.ts"),
  legacy.replace(
    /from (["'])(\.[^"']+)\1/g,
    (_match, _quote, specifier) =>
      `from "${new URL(specifier, new URL("src/world/buildings.ts", url)).href}"`,
  ),
);
const sources = {};
for (const file of [
  "src/world/buildings.ts",
  "src/world/buildingFootprints.ts",
  "scripts/qa/perf-building-footprints.mjs",
  "scripts/qa/browser.mjs",
]) {
  const source = readFileSync(file, "utf8");
  sources[file] = createHash("sha256").update(source).digest("hex");
  writeFileSync(join(out, file.replaceAll("/", "-") + ".txt"), source);
}
const served = await servedBuild(url.href);
const report = {
  reference,
  legacySha256: createHash("sha256").update(legacy).digest("hex"),
  sources,
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  status: execFileSync("git", ["status", "--short"], { encoding: "utf8" }),
  host: { cpu: cpus()[0]?.model, loadAtStart: loadavg() },
  url: url.href,
};
const save = () => writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
/** The sum of `ms`, to 0.1 ms. */
const sum = (ms) => Math.round(ms.reduce((a, b) => a + b, 0) * 10) / 10;
// QA_PORT: the DevTools port, for runs side by side (browser.mjs refuses a port that answers).
const browser = await launch(url.href, { port: Number(process.env.QA_PORT ?? 9375) });
try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
    ready = await browser.evaluate("window.__game?.getState() === 'ready'");
    if (ready) break;
    await browser.sleep(1000);
  }
  const isUnavailable = !ready;
  if (isUnavailable) throw new Error("game did not become ready");
  await browser.evaluate("__game.start()");
  await browser.sleep(30000);
  report.version = (await browser.send("Browser.getVersion")).result;
  report.result = await browser.evaluate(`(async () => {
    const G = __game;
    const T = await import(new URL('node_modules/.vite/deps/three.js', location.href).href);
    const {BuildingFootprints} = await import(new URL('src/world/buildingFootprints.ts', location.href).href);
    const {Buildings} = await import(new URL('.qa/reference/building-footprints/buildings.ts', location.href).href);
    const {GRAPHICS} = await import(new URL('src/device.ts', location.href).href);
    // main's cutFootprints projects the ECEF and hands it to collapseInside (shared with addHiddenRings).
    const oldCut = Reflect.get(Buildings.prototype, 'cutFootprints');
    const collapseInside = Reflect.get(Buildings.prototype, 'collapseInside');
    const oldHost = (matrix, rings) => ({frame: {ecefToLocal: matrix}, hidden: rings, collapseInside});
    const frame = () => new Promise(requestAnimationFrame);
    let compared = 0;
    const same = (a, b, label) => {
      const hasOtherLength = a.length !== b.length;
      if (hasOtherLength) throw new Error(label + ' length changed');
      for (let i = 0; i < a.length; i++) {
        const differs = !Object.is(a[i], b[i]);
        if (differs) throw new Error(label + ' value changed at ' + i);
        compared++;
      }
    };
    const versionOf = (a) => a.version ?? a.data?.version;
    // The live arrays (each clone has its own), or copies of them (the source mesh before the cuts).
    const arrays = (g, isCopy = false) => ({
      index: g.index ? (isCopy ? g.index.array.slice() : g.index.array) : new Uint8Array(0),
      attributes: Object.fromEntries(Object.entries(g.attributes).map(([key, a]) => {
        const values = a.isInterleavedBufferAttribute ? a.data.array : a.array;
        return [key, isCopy ? values.slice() : values];
      })),
      indexVersion: g.index?.version ?? 0,
      positionVersion: versionOf(g.getAttribute('position')),
    });
    const compare = (a, b) => {
      same(a.index, b.index, 'index');
      for (const [key, values] of Object.entries(a.attributes)) same(values, b.attributes[key], key);
      const hasOtherVersions = a.indexVersion !== b.indexVersion || a.positionVersion !== b.positionVersion;
      if (hasOtherVersions) throw new Error('GPU versions changed');
    };
    const sha = async (arraysToHash) => {
      const total = arraysToHash.reduce((n, a) => n + a.byteLength, 0), bytes = new Uint8Array(total);
      let offset = 0;
      for (const a of arraysToHash) { bytes.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), offset); offset += a.byteLength; }
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, '0')).join('');
    };
    const inputs = [], areas = [];
    const collect = (region) => {
      const local = G.getFrame(), rings = G.buildings.hidden.map((r) => r.map((p) => p.clone()));
      const cutter = new BuildingFootprints();
      cutter.setRings(rings);
      const boxes = rings.map((r) => [Math.min(...r.map((p) => p.x)), Math.max(...r.map((p) => p.x)), Math.min(...r.map((p) => p.z)), Math.max(...r.map((p) => p.z))]);
      let count = 0, ringCount = 0;
      const taken = new Set();
      // The largest near and far meshes (mostly away from every ring), then the largest near meshes
      // that do meet a ring's box (the ones still scanned triangle by triangle).
      for (const [detail, tiles, limit, isRingOnly] of [['near', G.buildings.tiles, 16, false], ['far', G.buildings.far, 8, false], ['nearRing', G.buildings.tiles, 8, true]]) {
        const candidates = [];
        tiles?.forEachLoadedModel((scene, tile) => {
          const walk = (o, parent) => {
            const matrix = parent ? new T.Matrix4().multiplyMatrices(parent, o.matrix) : o.matrix.clone();
            const isPrepared = o.isMesh && o.geometry.hasAttribute('facade') && !taken.has(o.geometry);
            if (isPrepared) candidates.push({geometry: o.geometry, matrix, url: new URL(tile.content.uri, tile.internal.basePath + '/').href});
            for (const child of o.children) walk(child, matrix);
          };
          walk(scene, null);
        });
        const sorted = candidates.toSorted((a, b) => b.geometry.getAttribute('position').count - a.geometry.getAttribute('position').count);
        let picked = 0;
        for (const item of sorted) {
          const isFull = picked >= limit;
          if (isFull) break;
          const position = item.geometry.getAttribute('position'), ecef = new Float32Array(position.count * 3), p = new T.Vector3();
          for (let i = 0; i < position.count; i++) { p.fromBufferAttribute(position, i).applyMatrix4(item.matrix); ecef.set([p.x, p.y, p.z], i * 3); }
          const matrix = local.ecefToLocal.clone(), m = matrix.elements;
          let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
          for (let i = 0; i < position.count; i++) {
            const x = Math.fround(m[0]*ecef[i*3] + m[4]*ecef[i*3+1] + m[8]*ecef[i*3+2] + m[12]);
            const z = Math.fround(m[2]*ecef[i*3] + m[6]*ecef[i*3+1] + m[10]*ecef[i*3+2] + m[14]);
            x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
          }
          const meetsRing = boxes.some((b) => !(x1 < b[0] || x0 > b[1] || z1 < b[2] || z0 > b[3]));
          const isSkipped = isRingOnly && !meetsRing;
          if (isSkipped) continue;
          taken.add(item.geometry);
          inputs.push({...item, region, detail, ecef, cutter, rings, matrix, meetsRing});
          picked++;
          if (isRingOnly) ringCount++;
          else count++;
        }
      }
      const hasTooFew = count < 12;
      if (hasTooFew) throw new Error('too few real building meshes: ' + region);
      areas.push({region, meshes: count, ringMeshes: ringCount, rings: rings.length, ringPoints: rings.reduce((n, r) => n + r.length, 0), origin: {...local.origin}});
    };
    collect('tokyo');
    G.debug.roads.warp({name: 'QA footprints Azuma', kind: 'QA', lat: 35.7101, lon: 139.8015});
    for (let i = 0; i < 360; i++) {
      const landed = G.debug.logs.query({event: 'warp_landed'}).at(-1);
      const isLanded = landed?.to === 'QA footprints Azuma' && !G.debug.roads.input().loading;
      if (isLanded) break;
      const isTimedOut = i === 359;
      if (isTimedOut) throw new Error('warp did not finish');
      await new Promise((r) => setTimeout(r, 250));
    }
    await new Promise((r) => setTimeout(r, 15000));
    collect('azuma');
    const stableFrame = G.getFrame(), rows = [];
    for (const input of inputs) {
      const {geometry, ecef, cutter, rings, matrix} = input;
      const original = arrays(geometry, true), originalIndex = original.index, before = Float32Array.from(ecef);
      const expected = geometry.clone(), actual = geometry.clone();
      oldCut.call(oldHost(matrix, rings), expected, ecef);
      const cuts = cutter.cut(actual, ecef, matrix);
      compare(arrays(expected), arrays(actual));
      compare(original, arrays(geometry));
      same(before, ecef, 'input ECEF');
      // A 4 m ring around one of the mesh's own triangles still standing: both sides must cut there.
      const index = geometry.index, n = ecef.length / 3, tris = index ? index.count / 3 : n / 3;
      let chosen = null;
      for (let t = 0; t < tris; t++) {
        const a = index ? index.getX(t*3) : t*3, b = index ? index.getX(t*3+1) : t*3+1, c = index ? index.getX(t*3+2) : t*3+2;
        const isStanding = a !== b && a !== c && b !== c;
        if (isStanding) { chosen = [a, b, c]; break; }
      }
      const hasNoTriangle = chosen === null;
      if (hasNoTriangle) throw new Error('mesh has no triangle left standing');
      const centre = chosen.map((i) => new T.Vector3(ecef[i*3], ecef[i*3+1], ecef[i*3+2]).applyMatrix4(matrix));
      const x = centre.reduce((s, p) => s + Math.fround(p.x), 0) / 3, z = centre.reduce((s, p) => s + Math.fround(p.z), 0) / 3;
      const forcedRings = [[new T.Vector3(x-2, 0, z-2), new T.Vector3(x+2, 0, z-2), new T.Vector3(x+2, 0, z+2), new T.Vector3(x-2, 0, z+2)]];
      const probe = new BuildingFootprints();
      probe.setRings(forcedRings);
      const forcedOld = geometry.clone(), forcedNew = geometry.clone();
      oldCut.call(oldHost(matrix, forcedRings), forcedOld, ecef);
      const forcedCuts = probe.cut(forcedNew, ecef, matrix);
      compare(arrays(forcedOld), arrays(forcedNew));
      const isNotCut = forcedCuts === 0;
      if (isNotCut) throw new Error('the forced ring around a real triangle cut nothing');
      const exp = arrays(actual);
      // Triangles the game's own cut collapsed already (a tile under a landmark or a cut).
      let alreadyCollapsed = 0;
      for (let t = 0; t < originalIndex.length / 3; t++) {
        const a = originalIndex[t*3], isCollapsed = originalIndex[t*3+1] === a && originalIndex[t*3+2] === a;
        if (isCollapsed) alreadyCollapsed++;
      }
      input.expected = exp;
      const layout = Object.fromEntries(Object.entries(geometry.attributes).map(([key, a]) => [key,
        {type: (a.isInterleavedBufferAttribute ? a.data.array : a.array).constructor.name, size: a.itemSize, normalized: a.normalized, interleaved: !!a.isInterleavedBufferAttribute}]));
      rows.push({region: input.region, detail: input.detail, url: input.url, vertices: n, triangles: tris,
        alreadyCollapsed,
        meetsRing: input.meetsRing, cuts, forcedCuts, layout, indexType: geometry.index?.array.constructor.name ?? null,
        versions: {index: exp.indexVersion, position: exp.positionVersion},
        ecefSha256: await sha([ecef]), outputSha256: await sha([exp.index, ...Object.values(exp.attributes)]),
        forcedSha256: await sha([arrays(forcedNew).index, ...Object.values(arrays(forcedNew).attributes)])});
      expected.dispose(); forcedOld.dispose(); forcedNew.dispose();
      input.actual = actual;
      await frame();
    }
    const samples = [];
    for (let repeat = 0; repeat < 4; repeat++) for (const mode of repeat % 2 === 0 ? ['old', 'new'] : ['new', 'old']) {
      const measurements = [];
      for (const input of inputs) {
        await frame();
        const geometry = input.geometry.clone(), isOld = mode === 'old', start = performance.now();
        if (isOld) oldCut.call(oldHost(input.matrix, input.rings), geometry, input.ecef);
        else input.cutter.cut(geometry, input.ecef, input.matrix);
        const ms = performance.now() - start;
        compare(input.expected, arrays(geometry));
        geometry.dispose();
        measurements.push({region: input.region, detail: input.detail, vertices: input.ecef.length / 3, meetsRing: input.meetsRing, ms});
      }
      samples.push({repeat, mode, measurements});
    }
    for (const input of inputs) input.actual.dispose();
    const hasChanged = G.getFrame() !== stableFrame || __game !== G;
    if (hasChanged) throw new Error('game or frame changed during the comparison');
    const errors = G.debug.logs.query({event: /uncaught_error|road_network_failed|building_worker_failed|building_shader_failed|log_schema_invalid/});
    return {areas, rows, samples, compared, render: G.renderInfo, graphics: GRAPHICS.settings, userAgent: navigator.userAgent,
      session: G.debug.logs.query({limit: 1}).at(-1)?.traceId, errors};
  })()`);
  report.host.loadAtEnd = loadavg();
  report.served = servedRecord(served, await servedBuild(url.href));
  save();
  warnIfNotSame(report.served, join(out, "report.json"));
  await browser.screenshot(join(out, "night-rain.png"));
  process.stdout.write(
    JSON.stringify({
      report: join(out, "report.json"),
      compared: report.result.compared,
      session: report.result.session,
      load: [report.host.loadAtStart[0], report.host.loadAtEnd[0]],
      areas: report.result.areas.map((a) => ({
        region: a.region,
        meshes: a.meshes,
        ringMeshes: a.ringMeshes,
        rings: a.rings,
      })),
      meetsRing: report.result.rows.filter((r) => r.meetsRing).length,
      samples: report.result.samples.map((s) => ({
        mode: s.mode,
        repeat: s.repeat,
        cpuMs: sum(s.measurements.map((m) => m.ms)),
        maxMs: Math.max(...s.measurements.map((m) => m.ms)),
      })),
      errors: report.result.errors.length,
    }) + "\n",
  );
} finally {
  await browser.close();
}
