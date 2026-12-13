// The near buildings' GPU unload, old (the library's UnloadTilesPlugin) against new
// (BuildingGpuUnloadPlugin), in scripts/qa/building-gpu-parity.html: 8 buildings hidden, unloaded and
// shown again 3 times on WebGPU and WebGL2, day and night rain, every 夜の窓 setting; the pixels
// compared, the shader builds of each re-show timed, the GPU geometries and node-builder states
// counted, and a 夜の窓 change while hidden checked against a fresh draw. Needs the dev server.
//
//   just measure-building-gpu
//   QA_URL=http://localhost:6460/tokyo-od-game/ QA_PORT=6461 pnpm exec tsx scripts/qa/perf-building-gpu.mjs
//
// Output: .qa/perf/<time>-building-gpu/report.json, and the summary as one JSON line on stdout.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { servedBuild as readServed, servedRecord, warnIfNotSame } from "./servedBuild.ts";

/** A run's shader builds while its buildings were shown again (none in the hidden-change rows). */
const restore = (run) => run?.restoreBuilds;

const out = join(".qa/perf", new Date().toISOString().replace(/[:.]/g, "-") + "-building-gpu");
mkdirSync(out, { recursive: true });
const base = process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/";
// The served tree's build label (servedBuild.ts), at the start and the end: the fixture page logs
// no session, so this is the report's only record of which tree served it.
const servedBuild = () => readServed(base);
const servedAtStart = await servedBuild();
const loadAtStart = loadavg();
const browser = await launch(new URL("scripts/qa/building-gpu-parity.html", base).href, {
  port: Number(process.env.QA_PORT ?? 9373),
});
try {
  let ready = false;
  for (let i = 0; i < 90; i++) {
    ready = await browser.evaluate("Boolean(window.__buildingGpuParity)");
    if (ready) break;
    await browser.sleep(500);
  }
  const isLoaded = ready;
  if (!isLoaded) throw new Error("building GPU fixture did not load: " + browser.logs.join("\n"));
  const rows = await browser.evaluate("window.__buildingGpuParity");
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
      rows: rows.map((r) => ({
        backend: r.backend,
        mode: r.mode,
        night: r.night,
        valid: r.valid,
        beforeRestoreBuilds: restore(r.before)?.length,
        afterRestoreBuilds: restore(r.after)?.length,
        beforeRestoreMs: restore(r.before)?.reduce((a, b) => a + b.ms, 0),
        afterRestoreMs: restore(r.after)?.reduce((a, b) => a + b.ms, 0),
      })),
    }) + "\n",
  );
} finally {
  await browser.close();
}
