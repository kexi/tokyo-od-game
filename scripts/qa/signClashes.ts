// 標識の貫通のルール (src/world/signClash/rules.ts, knowledge/sign-clash-rules.md) at fixed places of
// the running game: each place is loaded, the car let settle, the building colliders round it built,
// and window.__game.debug.signClashes() asked for X1–X8 over what stands: the signs (the street's
// plates, the 案内標識, the decks' signs), the signals' and lamps' poles, the 電柱, the street trees and
// the kerbside's things. The decks and the crosswalks' mouths are
// judged over every sign, the buildings over those within the hook's radius of the car (where their
// colliders stand).
//
//   pnpm exec tsx scripts/qa/signClashes.ts --label first [--base URL] [--only shibakoen,ginza4]
//
// Output: .qa/sign-clash/<label>/<place>.json (the hook's report: rules, what was checked, every
// violation with lat / lon) and summary.json (counts per place and rule). One sign_clash_rule log
// line per place and rule, one sign_clashes_checked per place. Exit 1 when a place could not be
// checked; the violations themselves do not fail the run (the counts are the result).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { log, warn } from "../../src/log";
import type { SignClashReport } from "../../src/world/signClash/gather";
import type { ClashRuleId } from "../../src/world/signClash/rules";
import { launch, type Browser } from "./browser.mjs";
import { freePort } from "./ports.ts";

const ROOT = join(import.meta.dirname, "..", "..");

/**
 * Under the 都市高速's decks of the shipped data (浜崎橋〜芝公園〜汐留: knowledge/expressway-generation.md)
 * and in the dense centre (the 案内標識's survey places: knowledge/road-markings-and-signs.md);
 * marunouchi-x: signal poles were found standing in a crosswalk's mouth on both kerbs (X5, 2026-12-13).
 */
const PLACES = [
  { id: "shibakoen", start: [35.6537, 139.7508] },
  { id: "hamazakibashi", start: [35.6531, 139.7535] },
  { id: "kanasugibashi", start: [35.6552, 139.7415] },
  { id: "shiodome", start: [35.6612, 139.7612] },
  { id: "marunouchi", start: [35.68075, 139.76345] },
  { id: "ginza4", start: [35.67165, 139.76506] },
  { id: "kasumigaseki", start: [35.67345, 139.75045] },
  { id: "kudanshita", start: [35.6955, 139.7514] },
  { id: "marunouchi-x", start: [35.6801, 139.7628] },
] as const;

const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const label = flag("label");
if (!label) throw new Error("usage: signClashes.ts --label NAME [--base URL] [--only ids]");
const only = flag("only")?.split(",") ?? null;
const base = flag("base") || process.env.QA_URL || "http://localhost:5173/tokyo-od-game/";
const outDir = join(ROOT, ".qa", "sign-clash", label);
mkdirSync(outDir, { recursive: true });

async function until<T>(b: Browser, expression: string, seconds: number, every = 500): Promise<T | null> {
  const deadline = performance.now() + seconds * 1000;
  while (performance.now() < deadline) {
    const v = await b.evaluate<T>(expression).catch(() => null);
    if (v) return v;
    await b.sleep(every);
  }
  return null;
}

/** Page-side: how many sign parts stand (the street's plates, the guide signs, the decks'). */
const PART_COUNT = `(() => {
  const r = __game.debug.signClashes(0);
  return r.checked.parts;
})()`;

async function checkPlace(place: (typeof PLACES)[number]): Promise<SignClashReport> {
  const url = new URL(base);
  url.searchParams.set("start", `${place.start[0]},${place.start[1]}`);
  url.searchParams.set("time", "day");
  url.searchParams.set("weather", "clear");
  url.searchParams.set("seed", "20261213");
  const b = await launch(url.href, { port: await freePort(), width: 960, height: 540 });
  try {
    const isReady = await until<boolean>(b, "window.__game?.getState() === 'ready'", 180, 1000);
    if (!isReady) throw new Error(`page not ready: ${url.href}`);
    await b.evaluate("window.__game.start()");
    const isSettled = await until<boolean>(b, "__game.debug.settled().isSettled", 180, 1000);
    if (!isSettled) throw new Error("not settled");
    // The signs are rebuilt as the roads and the guide plans come in: wait until their parts hold.
    let last = -1;
    for (let i = 0; i < 40; i++) {
      const n = await b.evaluate<number>(PART_COUNT);
      if (n > 0 && n === last) break;
      last = n;
      await b.sleep(3000);
    }
    if (last <= 0) throw new Error("no sign parts");
    // Every building collider round the car, not only those its last ticks got to.
    await b.evaluate("__game.buildings.buildCollidersNear(__game.vehicle.position())");
    return await b.evaluate<SignClashReport>("__game.debug.signClashes()");
  } finally {
    await b.close();
  }
}

const keepAlive = setInterval(() => {}, 1000);
const summary: Record<string, Record<ClashRuleId, number> | { failed: string }> = {};
let failed = 0;
for (const place of PLACES) {
  if (only && !only.includes(place.id)) continue;
  let report: SignClashReport;
  try {
    report = await checkPlace(place);
  } catch (error) {
    failed++;
    summary[place.id] = { failed: String(error) };
    warn("sign_clashes_place_failed", { label, place: place.id, reason: String(error) });
    continue;
  }
  const file = join(outDir, `${place.id}.json`);
  writeFileSync(file, `${JSON.stringify({ place: place.id, start: place.start, ...report }, null, 1)}\n`);
  const rules = Object.fromEntries(report.rules.map((r) => [r.id, r.count])) as Record<ClashRuleId, number>;
  summary[place.id] = rules;
  for (const r of report.rules)
    log("sign_clash_rule", {
      label,
      place: place.id,
      rule: r.id,
      title: r.title,
      count: r.count,
      limit: r.limit,
      unit: r.unit === "m" ? "m" : "share",
    });
  log("sign_clashes_checked", {
    label,
    place: place.id,
    start: [...place.start],
    parts: report.checked.parts,
    nearParts: report.checked.nearParts,
    signs: report.checked.signs,
    nearSigns: report.checked.nearSigns,
    buildingColliders: report.checked.buildingColliders,
    radius: report.checked.radius,
    rules,
    file: file.slice(ROOT.length + 1),
  });
}
writeFileSync(join(outDir, "summary.json"), `${JSON.stringify(summary, null, 1)}\n`);
clearInterval(keepAlive);
process.exit(failed > 0 ? 1 : 0);
