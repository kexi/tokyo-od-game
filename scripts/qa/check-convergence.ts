// The review loop's verdict for one view table: reads .qa/reviews/<table>/round-NN.jsonl and each
// round's shoot record (.qa/views/<table>/round-NN/run.json), writes what is new, gone and carried
// in each round (diff-NN.json) and the verdict (verdict.json), and logs it.
//
//   just check-convergence <table>
//
// A round whose shoot is missing, failed or partial (--only) is not quiet: convergence needs two
// complete, fully reviewed rounds. Exit 0 whatever the verdict (it is a status; read verdict.json or
// the log line); 1 when a file does not parse or the table does not.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { log } from "../../src/log";
import { diffRecord } from "./reviewLoop.ts";
import { readViewTable } from "./readViewTable.ts";
import { readReviews } from "./readReviews.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const [table, ...rest] = process.argv.slice(2);
if (!table) throw new Error("usage: check-convergence.ts <table> [--reviews DIR] [--views DIR]");
const flag = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const reviewsDir = join(flag("reviews") ?? join(ROOT, ".qa", "reviews"), table);
const viewsDir = join(flag("views") ?? join(ROOT, ".qa", "views"), table);
const verdict = readReviews(readViewTable(table), reviewsDir, viewsDir);
if (!verdict) throw new Error(`no reviews yet: ${reviewsDir} (write round-01.jsonl first)`);
for (const d of verdict.diffs) {
  const file = join(reviewsDir, `diff-${String(d.round).padStart(2, "0")}.json`);
  writeFileSync(file, `${JSON.stringify(diffRecord(d), null, 2)}\n`);
}
const last = verdict.diffs[verdict.diffs.length - 1];
writeFileSync(
  join(reviewsDir, "verdict.json"),
  `${JSON.stringify({ table, verdict: verdict.verdict, round: verdict.round, quietRounds: verdict.quietRounds, reason: verdict.reason }, null, 2)}\n`,
);
log("review_round_checked", {
  viewTable: table,
  round: verdict.round,
  newBlocking: last.newBlocking,
  gone: last.gone.length,
  openCritical: last.openCritical,
  verdict: verdict.verdict,
  reason: verdict.reason,
});
