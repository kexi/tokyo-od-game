// Whether the traffic follows the game clock's hour (knowledge/traffic-volume-by-hour.md): opens the
// game at a ?time= preset, starts it, and every 3 s reads the cars the hour's target counts
// (TrafficAI.counts().generic: not the adopted 都営バス and roadway bicycles, which come and go as their
// owners say), the adopted ones, the hour's target and the cars by kind (window.__game.traffic, dev
// build only), one traffic_hour_sampled line each. With
// --jump <hour> it then sets the clock to that hour of the next day (Environment.startNextDay) and to
// 17:00, sampling each as long again. The player's car stands still throughout.
//
// Run: pnpm exec tsx scripts/qa/traffic-hour.ts --time night [--seconds 45] [--jump 3]
//        [--base http://localhost:5173/tokyo-od-game/]   (just measure-traffic-hour; a dev server)
// Writes .qa/traffic-hour/<time>[-jump<h>].json.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./browser.mjs";
import { freePort } from "./ports.ts";
import { log } from "../../src/log.ts";

type Sample = { clock: string; cars: number; adopted: number; target: number; kinds: Record<string, number> };

const flag = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const time = flag("time") ?? "day";
const seconds = Number(flag("seconds") ?? 45);
const jumpFlag = flag("jump");
const jump = jumpFlag === undefined ? null : Number(jumpFlag);
const base = flag("base") ?? "http://localhost:5173/tokyo-od-game/";
const url = new URL(base);
for (const [key, value] of Object.entries({ seed: "1", time, weather: "clear" }))
  url.searchParams.set(key, value);

/** Page-side: the traffic as it stands (TrafficAI.cars is private; read at run time only). */
const READ = `(() => {
  const G = window.__game;
  const jst = new Date(G.env.now().getTime() + 9 * 3600e3);
  const kinds = {};
  for (const c of G.traffic.cars) {
    const k = c.vehicle?.kind ?? (c.taxi ? "taxi" : "car");
    kinds[k] = (kinds[k] ?? 0) + 1;
  }
  const counts = G.traffic.counts();
  return { clock: jst.toISOString().slice(11, 16), cars: counts.generic, adopted: counts.adopted, target: G.traffic.targetCount(), kinds };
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
  // Wait for the road graph and the first cars (as the realism audit's sampler did).
  for (let i = 0; i < 60; i++) {
    await b.sleep(1500);
    const s = await b.evaluate<Sample>(READ);
    if (s.cars > 0 && i > 8) break;
  }
  const sample = async (phase: string) => {
    const t0 = Date.now();
    while (Date.now() - t0 < seconds * 1000) {
      const s = await b.evaluate<Sample>(READ);
      const row = { phase, elapsedS: Math.round((Date.now() - t0) / 1000), ...s };
      rows.push(row);
      log("traffic_hour_sampled", row);
      await b.sleep(3000);
    }
  };
  await sample(time);
  if (jump !== null) {
    await b.evaluate(`window.__game.env.startNextDay(${jump})`);
    await sample(`jump${jump}`);
    await b.evaluate("window.__game.env.startNextDay(17)");
    await sample("jump17");
  }
  const out = join(import.meta.dirname, "..", "..", ".qa", "traffic-hour");
  mkdirSync(out, { recursive: true });
  const name = jump === null ? time : `${time}-jump${jump}`;
  writeFileSync(join(out, `${name}.json`), `${JSON.stringify({ url: url.href, rows }, null, 2)}\n`);
} finally {
  await b.close();
}
