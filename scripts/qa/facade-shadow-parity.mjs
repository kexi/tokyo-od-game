import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { servedBuild as readServed, servedRecord, warnIfNotSame } from "./servedBuild.ts";

const out = join(".qa/perf", new Date().toISOString().replace(/[:.]/g, "-") + "-facade-shadow");
mkdirSync(out, { recursive: true });
const base = process.env.QA_URL ?? "http://localhost:5173/tokyo-od-game/";
// The served tree's build label (servedBuild.ts), at the start and the end: the fixture page logs
// no session, so this is the report's only record of which tree served it.
const servedBuild = () => readServed(base);
const servedAtStart = await servedBuild();
const browser = await launch(new URL("scripts/qa/facade-shadow-parity.html", base).href, {
  port: Number(process.env.QA_PORT ?? 9367),
});
try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    ready = await browser.evaluate("Boolean(window.__facadeShadowParity)");
    if (ready) break;
    await browser.sleep(500);
  }
  const isLoaded = ready;
  if (!isLoaded) throw new Error("facade shadow fixture did not load: " + browser.logs.join("\n"));
  const rows = await browser.evaluate("window.__facadeShadowParity");
  const report = {
    commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    served: servedRecord(servedAtStart, await servedBuild()),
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
  process.stdout.write(JSON.stringify({ report: join(out, "report.json"), rows }) + "\n");
} finally {
  await browser.close();
}
