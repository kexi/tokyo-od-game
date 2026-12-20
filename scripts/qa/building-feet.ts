// The feet rule's counts (src/world/buildingFeet.ts, knowledge/building-feet.md): at each sample
// area, how many PLATEAU buildings within --radius of the start the rule read, how many it took down
// and by how much (the gap closed: p50 / p90 / max), how many stand partly in the ground (the drawn
// ground higher than their base) and the largest gaps with where they are (to look at: a foot on a
// street would be a new wall across it). Also the near town's preparation cost over the load, from
// the page's building_facade_prepared lines (computeMs, mainMs, the rule's feetMs and its DEM wait).
//
// How: the dev build keeps every building the rule read (window.__game.debug.buildingFeet, by gml:id
// seed, so a coarse parent tile's copy and the building's own tile are one row). Each area is a fresh
// page started there; it is read once the town has settled and gone quiet.
//
//   pnpm exec tsx scripts/qa/building-feet.ts [--label L] [--base URL] [--points a,b] [--radius M]
//     [--feet off]   (the rule off: the cost lines only, for the A/B)
//
// Output: .qa/building-feet/<label>.json (the areas, their largest gaps and the cost) and one
// building_feet_area log line per area.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { log, warn } from "../../src/log";
import { FEET_HOLD } from "../../src/world/buildingFeet";
import { launch } from "./browser.mjs";
import { freePort } from "./ports.ts";
import { waitQuiet } from "./quietWatch.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const label = flag("label") ?? "run";
const base = flag("base") ?? "http://localhost:5173/tokyo-od-game/";
const radius = Number(flag("radius") ?? 500);
const isFeetOff = flag("feet") === "off";
/** The rule's `min` (FEET.value.min): a gap under it is left. */
const MIN_GAP = 0.1;
const QUIET_MS = 5000;
const QUIET_MAX_MS = 120_000;

const POINTS = [
  { id: "marunouchi", what: "丸の内（東京駅の西）", start: [35.6812, 139.7649] },
  { id: "akihabara", what: "秋葉原駅前", start: [35.6984, 139.7731] },
  { id: "shibuya", what: "渋谷駅前（谷）", start: [35.659, 139.7006] },
  { id: "koenji", what: "高円寺駅のあたり", start: [35.7053, 139.6497] },
  { id: "chiba-station", what: "千葉駅東口", start: [35.6128, 140.1152] },
  { id: "chiba-port", what: "千葉港（ポートタワーの東）", start: [35.604, 140.101] },
] as const;
const only = flag("points")?.split(",");
const points = only ? POINTS.filter((p) => only.some((o) => p.id.startsWith(o))) : POINTS;

type Row = { lat: number; lon: number; gap: number | null; drop: number; held?: boolean };
type Prepared = Record<string, number | string>;

const metres = (lat0: number, lon0: number, lat: number, lon: number) => {
  const dy = (lat - lat0) * 110_950;
  const dx = (lon - lon0) * 111_320 * Math.cos((lat0 * Math.PI) / 180);
  return Math.hypot(dx, dy);
};
const quantile = (sorted: number[], q: number) =>
  sorted.length === 0
    ? null
    : Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 100) / 100;

function summarise(rows: Row[], lat0: number, lon0: number) {
  const near = rows.filter((r) => metres(lat0, lon0, r.lat, r.lon) <= radius);
  const known = near.filter((r) => r.gap !== null) as Array<Row & { gap: number }>;
  const lowered = known.filter((r) => r.drop > 0);
  const gaps = lowered.map((r) => r.gap).toSorted((a, b) => a - b);
  const buried = known
    .filter((r) => r.gap < -MIN_GAP)
    .map((r) => -r.gap)
    .toSorted((a, b) => a - b);
  return {
    buildings: near.length,
    unknown: near.length - known.length,
    lowered: lowered.length,
    loweredShare: known.length === 0 ? null : Math.round((lowered.length / known.length) * 1000) / 10,
    gapP50: quantile(gaps, 0.5),
    gapP90: quantile(gaps, 0.9),
    gapMax: quantile(gaps, 1),
    over1m: gaps.filter((g) => g > 1).length,
    over3m: gaps.filter((g) => g > 3).length,
    held: known.filter((r) => r.gap >= FEET_HOLD.value).length,
    // Held because a street or an elevated railway runs under them (buildingFeetMain.ts holdOverStreets).
    heldOverStreets: known
      .filter((r) => r.held && r.gap < FEET_HOLD.value)
      .map((r) => ({ lat: +r.lat.toFixed(6), lon: +r.lon.toFixed(6), gap: +r.gap.toFixed(2) })),
    buried: buried.length,
    buriedP50: quantile(buried, 0.5),
    buriedP90: quantile(buried, 0.9),
    largest: lowered
      .toSorted((a, b) => b.gap - a.gap)
      .slice(0, 8)
      .map((r) => ({
        lat: Math.round(r.lat * 1e6) / 1e6,
        lon: Math.round(r.lon * 1e6) / 1e6,
        gap: Math.round(r.gap * 100) / 100,
      })),
  };
}

/** The building_facade_prepared lines of the page summed (ms, counts). */
function sumPrepared(logs: string[]) {
  const lines: Prepared[] = [];
  for (const line of logs) {
    const at = line.indexOf('{"ts"');
    if (at < 0 || !line.includes('"building_facade_prepared"')) continue;
    try {
      lines.push(JSON.parse(line.slice(at)) as Prepared);
    } catch {
      // A line cut by the console's length limit: not counted.
    }
  }
  const keys = [
    "meshes",
    "vertices",
    "computeMs",
    "mainMs",
    "readMs",
    "waitMs",
    "feetMeshes",
    "feetMs",
    "feetMainMs",
    "feetChecked",
    "feetLowered",
    "feetUnknown",
    "feetHeld",
    "feetStreetChecks",
    "feetStreetMs",
    "feetStreetHeld",
    "feetRetries",
    "feetRetryKnown",
    "feetRetryLowered",
    "feetRetryMs",
    "feetWaitedTiles",
    "feetWaitMs",
  ];
  const out: Record<string, number> = { lines: lines.length };
  for (const key of keys) out[key] = Math.round(lines.reduce((n, l) => n + Number(l[key] ?? 0), 0) * 10) / 10;
  out.maxMainMs = Math.max(0, ...lines.map((l) => Number(l.maxMainMs ?? 0)));
  out.maxFeetMs = Math.max(0, ...lines.map((l) => Number(l.maxFeetMs ?? 0)));
  out.maxFeetMainMs = Math.max(0, ...lines.map((l) => Number(l.maxFeetMainMs ?? 0)));
  return out;
}

const results: Array<Record<string, unknown>> = [];
const outDir = join(ROOT, ".qa", "building-feet");
mkdirSync(outDir, { recursive: true });
for (const point of points) {
  const feetParam = isFeetOff ? "&feet=off" : "";
  const url = `${base}?start=${point.start.join(",")}&time=day&weather=clear&seed=20261219${feetParam}`;
  const b = await launch("about:blank", { width: 1280, height: 720, port: await freePort() });
  const until = async <T>(expr: string, tries = 180): Promise<T> => {
    for (let i = 0; i < tries; i++) {
      const v = await b.evaluate<T>(expr).catch(() => null);
      if (v) return v;
      await b.sleep(1000);
    }
    throw new Error(`timeout: ${expr}`);
  };
  try {
    const t0 = Date.now();
    await b.send("Page.navigate", { url });
    await until("window.__game?.getState() === 'ready'");
    await b.evaluate("window.__game.start()");
    await until("__game.debug.settled().isSettled", 150);
    const { quiet, waitedS } = await waitQuiet(b, QUIET_MS, QUIET_MAX_MS);
    const settleS = Math.round((Date.now() - t0) / 100) / 10;
    // A last line for what is still summed (the tally writes on idle; give it a frame or two).
    await b.sleep(1500);
    // Filtered in the page: the whole survey (every building of the near town, 40 k+) in one reply
    // is megabytes, and an oversized reply drops the DevTools socket.
    const [lat0, lon0] = point.start;
    const rows =
      (await b.evaluate<Row[] | null>(`(() => {
        const all = __game.debug.buildingFeet();
        if (!all) return null;
        const near = (r) => Math.hypot((r.lat - ${lat0}) * 110950, (r.lon - ${lon0}) * 111320 * Math.cos(${lat0} * Math.PI / 180)) <= ${radius};
        return all.filter(near);
      })()`)) ?? [];
    const area = summarise(rows, point.start[0], point.start[1]);
    // The held ones (base FEET_HOLD or more over the ground) of the whole near town, to look at: is each
    // up on a viaduct or a deck, or a box the hold leaves floating?
    const held = await b.evaluate<Row[]>(`(__game.debug.buildingFeet() ?? [])
      .filter((r) => r.gap !== null && r.gap >= ${FEET_HOLD.value})
      .sort((a, b) => b.gap - a.gap)
      .slice(0, 40)
      .map((r) => ({ lat: +r.lat.toFixed(6), lon: +r.lon.toFixed(6), gap: +r.gap.toFixed(2) }))`);
    const cost = sumPrepared(b.logs);
    const result = {
      id: point.id,
      what: point.what,
      start: point.start,
      radius,
      feetOff: isFeetOff,
      settleS,
      quiet,
      quietWaitS: waitedS,
      surveyed: rows.length,
      area,
      held,
      cost,
    };
    results.push(result);
    log("building_feet_area", {
      area: point.id,
      settleS,
      buildings: area.buildings,
      lowered: area.lowered,
      held: area.held,
      unknown: area.unknown,
      buried: area.buried,
      gapP50: area.gapP50,
      gapP90: area.gapP90,
      gapMax: area.gapMax,
    });
  } catch (error) {
    results.push({ id: point.id, error: String(error) });
    warn("building_feet_area_failed", { area: point.id, error: String(error) });
  } finally {
    await b.close();
  }
}
writeFileSync(
  join(outDir, `${label}.json`),
  `${JSON.stringify({ label, base, radius, results }, null, 2)}\n`,
);
