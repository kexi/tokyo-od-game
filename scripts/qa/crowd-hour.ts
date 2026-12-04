// Whether the street crowd follows the town's day and night densities and the clock's hour
// (knowledge/crowd-by-hour.md): opens the game at a start point and a ?time= preset, starts it, and every
// 3 s reads the crowd's target (Pedestrians.crowd), the people walking now (Pedestrians.list) and what
// the target comes from (window.__game.getCrowd: the town, its two densities, crowdScale, the rain; dev
// build only) and the people pushing a stroller with the share they were drawn at (strollerShare.ts),
// one crowd_hour_sampled line each. With --jump <hour> it then sets the clock to that hour
// of the next day (Environment.startNextDay) and samples as long again. The player's car stands still,
// so the people walking catch up with a lower target only as Pedestrians.trimToCrowd takes them off.
//
// Run: pnpm exec tsx scripts/qa/crowd-hour.ts --start 35.6717,139.7650 --time day [--seconds 30]
//        [--jump 3] [--weather clear] [--label ginza4] [--base http://localhost:5173/tokyo-od-game/]
//        (just measure-crowd-hour; a dev server)
// Writes .qa/crowd-hour/<label>-<time>[-jump<h>].json.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { freePort } from "./ports.ts";
import { log } from "../../src/log.ts";

type Sample = {
  clock: string;
  target: number;
  people: number;
  town: string | null;
  density: number | null;
  dayDensity: number | null;
  crowdScale: number;
  raining: boolean;
  /** People pushing a stroller now, those of them off the streets, everyone off the streets. */
  strollers: number;
  strollersOffStreet: number;
  offStreet: number;
  /** Pedestrians.strollerShare for a pavement walk and off the streets (null: none set). */
  strollerShare: number | null;
  strollerShareOffStreet: number | null;
};

const flag = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const start = flag("start") ?? "35.6717,139.7650";
const time = flag("time") ?? "day";
const weather = flag("weather") ?? "clear";
const seconds = Number(flag("seconds") ?? 30);
const jumpFlag = flag("jump");
const jump = jumpFlag === undefined || jumpFlag === "" ? null : Number(jumpFlag);
const label = flag("label") ?? start.replace(/[^0-9.]+/g, "_");
const base = flag("base") ?? "http://localhost:5173/tokyo-od-game/";
const url = new URL(base);
for (const [key, value] of Object.entries({ seed: "1", time, weather, start }))
  url.searchParams.set(key, value);

/**
 * Page-side: the crowd as it stands, and the strollers in it (knowledge/bicycles-and-strollers.md).
 * Off the streets is walk === null once a network is there (Pedestrians.fill's test for the park share).
 */
const READ = `(() => {
  const G = window.__game;
  const P = G.pedestrians;
  const jst = new Date(G.env.now().getTime() + 9 * 3600e3);
  const off = P.list.filter((p) => p.walk === null);
  const share = (offStreet) => (P.strollerShare ? P.strollerShare(offStreet) : null);
  return {
    clock: jst.toISOString().slice(11, 16),
    target: P.crowd,
    people: P.list.length,
    ...G.getCrowd(),
    strollers: P.strollers(),
    strollersOffStreet: off.filter((p) => p.stroller).length,
    offStreet: off.length,
    strollerShare: share(false),
    strollerShareOffStreet: share(true),
  };
})()`;

const rows: Array<Sample & { phase: string; elapsedS: number }> = [];
const b = await launch(url.href, { port: await freePort(), width: 1280, height: 800 });
try {
  for (let i = 0; i < 120; i++) {
    await b.sleep(1500);
    const state = await b.evaluate<string | null>("window.__game?.getState() ?? null").catch(() => null);
    if (state === "ready") break;
  }
  await b.evaluate("window.__game.start()");
  // Wait for the town to be found and the first people (the pavements come with the road graph).
  for (let i = 0; i < 60; i++) {
    await b.sleep(1500);
    const s = await b.evaluate<Sample>(READ);
    if (s.town !== null && s.people > 0 && i > 8) break;
  }
  const sample = async (phase: string) => {
    const t0 = Date.now();
    while (Date.now() - t0 < seconds * 1000) {
      const s = await b.evaluate<Sample>(READ);
      const row = { phase, elapsedS: Math.round((Date.now() - t0) / 1000), ...s };
      rows.push(row);
      log("crowd_hour_sampled", row);
      await b.sleep(3000);
    }
  };
  await sample(time);
  if (jump !== null) {
    await b.evaluate(`window.__game.env.startNextDay(${jump})`);
    await sample(`jump${jump}`);
  }
  const out = join(import.meta.dirname, "..", "..", ".qa", "crowd-hour");
  mkdirSync(out, { recursive: true });
  const name = jump === null ? `${label}-${time}` : `${label}-${time}-jump${jump}`;
  writeFileSync(join(out, `${name}.json`), `${JSON.stringify({ url: url.href, rows }, null, 2)}\n`);
} finally {
  await b.close();
}
