// The app renders every pixel. Chrome only lays out thumbnails for the shared review loop.
import { spawnSync } from "node:child_process";
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { log, warn } from "../../src/log";
import { escape, writeSheet } from "./contactSheet";
import { metalPlan, measureExposure } from "./metalShots";
import { nextRound, type RunRecord } from "./runRecord";
import { parseViewTable, shotKeys } from "./viewTable";

const table = parseViewTable(JSON.parse(readFileSync("scripts/qa/views/metal.json", "utf8")));
const { commands, frames } = metalPlan(table);
const [tiles = ".qa/mac/tiles", mode] = process.argv.slice(2);
if (mode !== undefined && mode !== "--live") throw new Error("Usage: metalViews.ts [tiles [--live]]");
const base = join(".qa/views", table.name);
const reviews = join(".qa/reviews", table.name);
mkdirSync(base, { recursive: true });
mkdirSync(reviews, { recursive: true });
const runs = new Map<number, unknown>();
for (const dir of readdirSync(base)) {
  const m = /^round-(\d+)$/.exec(dir);
  if (!m) continue;
  const file = join(base, dir, "run.json");
  runs.set(Number(m[1]), existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
}
const round = nextRound(runs, shotKeys(table));
const roundName = "round-" + String(round).padStart(2, "0");
const out = join(base, roundName);
const evidence = join(out, "engine");
mkdirSync(evidence, { recursive: true });
const run: RunRecord = { table: table.name, round, only: null, complete: false, failed: [], shots: [] };
const save = (name: string, value: unknown) =>
  writeFileSync(join(out, name), JSON.stringify(value, null, 2) + "\n");
const lines = (items: unknown[]) => items.map((row) => JSON.stringify(row) + "\n").join("");
const fail = (shot: string, error: string) => {
  run.failed.push({ shot, error });
  warn("views_shot_failed", { viewTable: table.name, viewId: shot, error });
};
const response = z
  .object({
    ok: z.boolean(),
    op: z.string(),
    requestId: z.string(),
    traceId: z.string(),
    error: z.object({ message: z.string() }).optional(),
  })
  .passthrough();

const exposures = new Map<string, ReturnType<typeof measureExposure>>();
const drive = (...args: string[]) =>
  spawnSync("out/drive", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const check = (kind: string, file: string) => {
  const result = drive("--check-schema", kind, file);
  if (result.status !== 0) throw result.error ?? new Error(result.stdout + result.stderr);
};
function shoot() {
  const script = join(evidence, "commands.jsonl");
  const responses = join(evidence, "responses.jsonl");
  const logs = join(evidence, "logs");
  writeFileSync(script, lines(commands));
  check("request", script);
  const batch = drive(
    "--script",
    script,
    "--tiles",
    tiles,
    ...(mode ? [mode] : []),
    "--out",
    evidence,
    "--logs",
    logs,
  );
  if (batch.error) throw batch.error;
  writeFileSync(responses, batch.stdout);
  writeFileSync(join(evidence, "stderr.jsonl"), batch.stderr);
  check("response", responses);
  check("log", join(logs, "latest.jsonl"));
  const rows = batch.stdout
    .trim()
    .split("\n")
    .map((line) => response.parse(JSON.parse(line)));
  const complete =
    rows.length === commands.length &&
    rows.every(
      (row, i) =>
        row.op === commands[i].op &&
        row.traceId === rows[0].traceId &&
        (row.op !== "capture" || row.requestId === commands[i].requestId),
    );
  if (!complete) throw new Error("Missing, reordered or mixed responses in " + responses);
  // A setup command can fail while subsequent captures succeed in the previous city.
  const rejected = rows.find((row) => !row.ok && row.op !== "capture");
  if (rejected) throw new Error(rejected.op + " " + rejected.requestId + " " + rejected.error?.message);
  for (const row of rows) {
    if (row.op !== "capture") continue;
    const key = row.requestId;
    const frame = frames.get(key);
    if (!frame) throw new Error("Unexpected shot " + key);
    try {
      if (!row.ok) throw new Error(row.error?.message);
      const measured = measureExposure(frame, row.state, row.result);
      const image = key + ".png";
      copyFileSync(measured.path, join(out, image), constants.COPYFILE_FICLONE);
      save(key + ".json", {
        ...row,
        shot: key,
        image,
        view: frame.view,
        look: frame.look,
        expect: frame.view.expect,
        target: null,
        projection: null,
        aimErrorPx: measured.aimError,
      });
      exposures.set(key, measured);
      run.shots.push(key);
      log("views_shot", {
        viewTable: table.name,
        viewId: key,
        file: join(out, image),
        targetId: null,
        isInView: true,
        offCentre: null,
      });
    } catch (error) {
      fail(key, String(error));
    }
  }
  if (batch.status !== 0 && run.failed.length === 0) throw new Error("Renderer failed, see " + evidence);
}

save("run.json", run);
try {
  shoot();
  const measured = [...exposures.values()];
  if (!measured.length) throw new Error("No usable shots");
  const values = new Map([
    ["max-aim-error", Math.max(...measured.map((m) => m.aimError))],
    ["min-visible", Math.min(...measured.map((m) => m.visible))],
  ]);
  const metrics = table.metrics.map(({ name, min, max, unit }) => {
    const value = values.get(name);
    if (value === undefined) throw new Error("Unknown metric " + name);
    return { type: "metric", round, name, value, min, max, unit };
  });
  writeFileSync(join(out, "metrics.jsonl"), lines(metrics));
  // Only this invocation's successful shots belong on the sheet, even on a retry.
  const contactSheet = await writeSheet(
    out,
    run.shots.map((shot) => ({
      image: shot + ".png",
      captionHtml: "<b>" + escape(shot) + "</b>",
      isFlagged: (exposures.get(shot)?.aimError ?? Infinity) > 0.5,
    })),
    { title: "Tokyo Open Drive · Metal · " + roundName },
  );
  const complete = run.failed.length === 0 && exposures.size === frames.size;
  save("review-template.json", {
    table: table.name,
    round,
    isComplete: complete,
    contactSheet,
    writeTo: join(reviews, roundName + ".jsonl"),
    requiredMetrics: table.metrics,
    metrics,
    failed: run.failed,
    shots: run.shots.map((shot) => ({
      shot,
      image: join(out, shot + ".png"),
      json: join(out, shot + ".json"),
      expect: frames.get(shot)?.view.expect,
    })),
    exampleReview: { type: "review", round, perspective: "取付", views: run.shots },
    exampleFinding: {
      type: "finding",
      round,
      id: run.shots[0] + ":short-name",
      view: run.shots[0],
      perspective: "取付",
      severity: "Warning",
      status: "open",
      finding: "指摘",
      basis: "画像と JSON の根拠",
    },
  });
  run.complete = complete;
} catch (error) {
  fail("batch", String(error));
}
save("run.json", run);
log("views_done", {
  viewTable: table.name,
  round,
  shots: run.shots.length,
  failed: run.failed.length,
  outDir: out,
});
if (!run.complete) process.exitCode = 1;
