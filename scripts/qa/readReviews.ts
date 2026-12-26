import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { judge, parseRound, type ReviewContext } from "./reviewLoop.ts";
import { roundRead } from "./runRecord.ts";
import { shotKeys, type ViewTable } from "./viewTable.ts";

/** Re-evaluate the review log. A verdict file can predate a re-shoot or a correction. */
export function readReviews(spec: ViewTable, reviewsDir: string, viewsDir: string) {
  if (!existsSync(reviewsDir)) return null;
  const ctx: ReviewContext = { shots: shotKeys(spec), metrics: spec.metrics };

  const rounds = readdirSync(reviewsDir)
    .map((f) => /^round-(\d+)\.jsonl$/.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => {
      const n = Number(m[1]);
      const runFile = join(viewsDir, `round-${m[1]}`, "run.json");
      const run: unknown = existsSync(runFile) ? JSON.parse(readFileSync(runFile, "utf8")) : null;
      // Each round against the shots it took, complete only if it took every shot of the table now.
      const { shots, isShootComplete } = roundRead(run, ctx.shots);
      const round = parseRound(n, readFileSync(join(reviewsDir, m[0]), "utf8"), { ...ctx, shots });
      return { ...round, shots, isShootComplete };
    });

  return rounds.length ? judge(rounds, ctx) : null;
}
