// The near façade's stand-ins (src/world/facadeShaderLayouts.ts) in scripts/qa/facade-layouts-parity.html:
// 8 buildings in the three surveyed PLATEAU layouts drawn as a tile, the tile evicted, and a fresh
// tile drawn, each prepared before it is shown as buildings.ts prepareTile does, without the
// stand-ins (as main) and with them, on WebGPU and WebGL2, day and night rain, every 夜の窓 setting
// and a setting changed between the tiles; the pixels compared, the tiles' façade builds counted
// (in their preparation or inside a frame) with the preparations' time, the stand-ins' keys checked
// against the tiles' and against three's cache, and the node-builder states compared once
// everything is disposed. Needs the dev server.
//
//   just measure-facade-layouts-parity
//   QA_URL=http://localhost:6561/tokyo-od-game/ QA_PORT=6562 pnpm exec tsx scripts/qa/perf-facade-layouts.mjs
//
// Output: .qa/perf/<time>-facade-layouts/report.json, and the summary as one JSON line on stdout.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { servedBuild as readServed, servedRecord, warnIfNotSame } from "./servedBuild.ts";

const out = join(".qa/perf", new Date().toISOString().replace(/[:.]/g, "-") + "-facade-layouts");
mkdirSync(out, { recursive: true });
const base = process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/";
// The served tree's build label (servedBuild.ts), at the start and the end: the fixture page logs
// no session, so this is the report's only record of which tree served it.
const servedBuild = () => readServed(base);
const servedAtStart = await servedBuild();
const loadAtStart = loadavg();
const browser = await launch(new URL("scripts/qa/facade-layouts-parity.html", base).href, {
  port: Number(process.env.QA_PORT ?? 9374),
});
try {
  let ready = false;
  for (let i = 0; i < 180; i++) {
    ready = await browser.evaluate("Boolean(window.__facadeLayoutsParity)");
    if (ready) break;
    await browser.sleep(500);
  }
  const isLoaded = ready;
  if (!isLoaded) throw new Error("façade layouts fixture did not load: " + browser.logs.join("\n"));
  const rows = await browser.evaluate("window.__facadeLayoutsParity");
  const report = {
    commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    served: servedRecord(servedAtStart, await servedBuild()),
    load: { atStart: loadAtStart, atEnd: loadavg() },
    rows,
    logs: browser.logs,
  };
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  warnIfNotSame(report.served, join(out, "report.json"));
  const invalid = rows.filter((r) => !r.valid);
  const hasInvalid = invalid.length > 0;
  if (hasInvalid) throw new Error(JSON.stringify({ report: join(out, "report.json"), invalid }));
  const errors = browser.logs.filter((r) => r.startsWith("[error]") || r.startsWith("[exception]"));
  const hasErrors = errors.length > 0;
  if (hasErrors) throw new Error(JSON.stringify(errors));
  process.stdout.write(
    JSON.stringify({
      report: join(out, "report.json"),
      load: report.load,
      values: rows.reduce((a, r) => a + r.differences.first.values + r.differences.reload.values, 0),
      rows: rows.map((r) => ({
        backend: r.backend,
        night: r.night,
        mode: r.mode,
        valid: r.valid,
        before: {
          first: r.before.firstAsyncMain,
          reload: r.before.reloadAsyncMain,
          inFrame: r.before.firstSyncMain.n + r.before.reloadSyncMain.n,
          preparationMs: [r.before.firstPreparationMs, r.before.reloadPreparationMs],
        },
        after: {
          first: r.after.firstAsyncMain,
          reload: r.after.reloadAsyncMain,
          inFrame: r.after.firstSyncMain.n + r.after.reloadSyncMain.n,
          preparationMs: [r.after.firstPreparationMs, r.after.reloadPreparationMs],
          standIns: r.after.standInAsync,
        },
      })),
    }) + "\n",
  );
} finally {
  await browser.close();
}
