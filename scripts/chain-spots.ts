/**
 * Where the convenience stores, the coin car parks and the filling stations of the big chains stand in
 * the 23 wards, from OpenStreetMap, for the game's look-alike shop fronts (src/world/chainSpots.ts).
 *
 * Each OSM shop is sorted into one of the game's made-up chains (chainSpotsData.ts) by the real
 * chain's name in its brand / name / operator tags: only that sorting reads real names; the file and
 * the game carry the made-up chain's id. A car park or a station mapped as an area keeps its outline
 * (decimetres east and north of its centre), the canopy and the lot are laid out in it.
 *
 * Run: pnpm exec tsx scripts/chain-spots.ts   (just make-chain-spots; after `just fetch-regs` cached the PBF)
 * Knowledge: knowledge/chain-spots.md
 */
import { existsSync, realpathSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AreaIndex, type AreaFile } from "../src/geo/areas.ts";
import { CHAINS, type ChainId } from "../src/world/chainSpotsData.ts";
import { centreOf, joinRings, type Feature } from "./destinations.ts";
import {
  readNodeCoords,
  readRelations,
  readReplicationTimestamp,
  readTaggedNodes,
  readWays,
  readWaysById,
} from "./osm-pbf.ts";
import { log } from "../src/log.ts";
import { regionRun, writeItemsFile } from "./regionData.ts";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "public", "data", "chainspots.json");
const LICENSE_OUT = join(ROOT, "public", "data", "chainspots.LICENSE.txt");
const OSM_CACHE = join(ROOT, ".cache", "osm", "kanto-latest.osm.pbf");
const ODBL_NOTICE = `The shop, car park and filling station places in chainspots.json are extracted from OpenStreetMap.
© OpenStreetMap contributors — https://www.openstreetmap.org/copyright
This database is made available under the Open Database License (ODbL) 1.0:
https://opendatacommons.org/licenses/odbl/1-0/
Source extract: https://download.geofabrik.de/asia/japan/kanto-latest.osm.pbf (Geofabrik). Within the play regions
(the 23 wards and 千葉市中央区, src/geo/playArea.ts):
shop=convenience, amenity=parking and amenity=fuel of the large chains (sorted by their brand, name and
operator tags into the game's made-up chains) — see scripts/chain-spots.ts for the exact filters.
`;
// The play regions' boxes (src/geo/playArea.ts: the 23 wards, 千葉市中央区), or the one of --region
// (scripts/regionData.ts); the wards' own outlines (e-Stat 町丁 in public/data/areas.json) decide what is in.
const RUN = regionRun();
const M_LAT = 110_950;
const M_LON = M_LAT * Math.cos((35.68 * Math.PI) / 180);
/** Two objects of one chain this close are one shop mapped twice (a node and its building). */
export const SAME_SHOP = 40;
/** An outline is kept to this many corners at most (Douglas–Peucker, then the largest steps). */
const RING_MOST = 32;
/** Corners off the line by less than this go (m). */
const RING_TOLERANCE = 0.5;
/** Areas larger than this are not one lot or one station (a mapped 敷地 of a whole block) (m²). */
const AREA_MOST = 6000;

type LonLat = [number, number];
type Tags = Record<string, string>;

/** [chain, lat, lon, outline (dm east, dm north of the point, closed implicitly) or null]. */
export type Row = [ChainId, number, number, number[] | null];

const text = (t: Tags) =>
  ["brand", "brand:ja", "brand:en", "name", "name:ja", "name:en", "operator", "operator:ja", "operator:en"]
    .map((k) => t[k] ?? "")
    .join("|");

/**
 * The made-up chain an OSM object stands for, or null. Only the three big convenience chains, the
 * Times car parks and the filling stations (the big brands, and the rest as one plain chain); other
 * shops stay as they are.
 */
export function chainOf(t: Tags): ChainId | null {
  const s = text(t);
  if (t.shop === "convenience") {
    if (/ファミリーマート|ファミマ|family\s*mart/i.test(s)) return "conv_green";
    if (/ローソン|lawson/i.test(s)) return "conv_blue";
    if (/セブン[-‐ー－・\s]?イレブン|7[-‐－\s]?eleven|seven[-‐\s]?eleven/i.test(s)) return "conv_stripe";
    return null;
  }
  if (t.amenity === "parking") {
    const isLot = t.access !== "private" && !/^(underground|rooftop)$/.test(t.parking ?? "");
    if (isLot && /タイムズ|times(?!\s*car)|パーク24|park\s*24/i.test(s)) return "park_yellow";
    return null;
  }
  if (t.amenity === "fuel") {
    // Esso, Mobil and General became ENEOS (2019–20); Shell became apollostation with 出光 (2021–).
    if (/eneos|エネオス|jomo|ジョモ|esso|エッソ|mobil|モービル|ゼネラル|general/i.test(s)) return "fuel_red";
    if (/出光|idemitsu|apollo|アポロ|シェル|shell/i.test(s)) return "fuel_blue";
    if (/コスモ|cosmo/i.test(s)) return "fuel_navy";
    return "fuel_plain";
  }
  return null;
}

const isCandidate = (t: Tags) => chainOf(t) !== null;
const inBox = ([lon, lat]: LonLat) => RUN.isIn(lon, lat);

/** Points off the chord a→b by less than `tol` (m) dropped, recursively. */
function simplify(pts: Array<[number, number]>, tol: number): Array<[number, number]> {
  if (pts.length <= 2) return pts;
  const [ax, ay] = pts[0];
  const [bx, by] = pts[pts.length - 1];
  const len = Math.hypot(bx - ax, by - ay) || 1;
  let far = 0;
  let at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len;
    if (d > far) [far, at] = [d, i];
  }
  if (far < tol) return [pts[0], pts[pts.length - 1]];
  return [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}

/** Area of a ring in metres (shoelace, open ring). */
export function ringArea(pts: ReadonlyArray<readonly [number, number]>): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++)
    a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return Math.abs(a / 2);
}

/** The largest closed outer ring as decimetres from `at`, simplified; null for a point or a line. */
export function outlineOf(f: Feature, at: LonLat): number[] | null {
  const outer = f.parts.filter((p) => !p.inner && p.pts.length > 1).map((p) => p.pts);
  const rings = joinRings(outer).filter((r) => r.length >= 4 && `${r[0]}` === `${r[r.length - 1]}`);
  if (rings.length === 0) return null;
  const local = rings.map((r) =>
    r.slice(0, -1).map(([lon, lat]): [number, number] => [(lon - at[0]) * M_LON, (lat - at[1]) * M_LAT]),
  );
  local.sort((a, b) => ringArea(b) - ringArea(a));
  const ring = local[0];
  const area = ringArea(ring);
  if (area < 20 || area > AREA_MOST) return null;
  // A closed ring is cut at its corner farthest from the first, each half simplified on its own chord.
  let far = 1;
  for (let i = 1; i < ring.length; i++)
    if (
      Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]) >
      Math.hypot(ring[far][0] - ring[0][0], ring[far][1] - ring[0][1])
    )
      far = i;
  let pts = [
    ...simplify(ring.slice(0, far + 1), RING_TOLERANCE).slice(0, -1),
    ...simplify([...ring.slice(far), ring[0]], RING_TOLERANCE).slice(0, -1),
  ];
  while (pts.length > RING_MOST) {
    // Drop the corner whose triangle with its neighbours is smallest.
    let least = Infinity;
    let at2 = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length];
      const b = pts[i];
      const c = pts[(i + 1) % pts.length];
      const s = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]));
      if (s < least) [least, at2] = [s, i];
    }
    pts = pts.filter((_, i) => i !== at2);
  }
  if (pts.length < 3) return null;
  return pts.flatMap(([x, y]) => [Math.round(x * 10), Math.round(y * 10)]);
}

type Found = { chain: ChainId; at: LonLat; outline: number[] | null; osm: string };

/**
 * One row a shop: the objects of one chain within SAME_SHOP of each other are one (a car park's
 * pin and its outline, a store's node and its building). The outline is kept when any has one;
 * the point is the convenience store's node (where its door is mapped) or else the area's centre.
 */
export function buildRows(found: Found[]): Row[] {
  const order = (f: Found) => (f.osm[0] === "n" ? 0 : 1);
  const sorted = found.toSorted(
    (a, b) =>
      a.chain.localeCompare(b.chain) ||
      order(a) - order(b) ||
      Number(a.osm.slice(1)) - Number(b.osm.slice(1)),
  );
  const groups: Found[][] = [];
  for (const f of sorted) {
    const near = (g: Found[]) =>
      g[0].chain === f.chain &&
      g.some((o) => Math.hypot((o.at[0] - f.at[0]) * M_LON, (o.at[1] - f.at[1]) * M_LAT) < SAME_SHOP);
    const group = groups.find(near);
    if (group) group.push(f);
    else groups.push([f]);
  }
  const rows: Row[] = groups.map((g) => {
    const chain = g[0].chain;
    const withOutline = g.find((f) => f.outline !== null);
    const isStore = CHAINS[chain].kind === "conv";
    const node = g.find((f) => f.osm[0] === "n");
    const rep = isStore ? (node ?? g[0]) : (withOutline ?? g[0]);
    let outline = withOutline?.outline ?? null;
    if (outline && withOutline && rep !== withOutline) {
      // Re-centre the outline on the representative point.
      const dx = Math.round((withOutline.at[0] - rep.at[0]) * M_LON * 10);
      const dy = Math.round((withOutline.at[1] - rep.at[1]) * M_LAT * 10);
      outline = outline.map((v, i) => v + (i % 2 === 0 ? dx : dy));
    }
    // A store's building outline is not wanted: the shop front is found on the walls in the game.
    if (isStore) outline = null;
    return [chain, round6(rep.at[1]), round6(rep.at[0]), outline];
  });
  return rows.toSorted((a, b) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2] - b[2]);
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** The file's order of rows (as buildRows sorts them): chain, latitude, longitude. */
const compareRows = (a: Row, b: Row) => a[0].localeCompare(b[0]) || a[1] - b[1] || a[2] - b[2];

/** The candidates in the wards' box with their geometry. */
function extract(file: Uint8Array): Feature[] {
  const nodes = readTaggedNodes(file, isCandidate);
  const ways = readWays(file, isCandidate);
  const rels = readRelations(file, (t) => t.type === "multipolygon" && isCandidate(t));
  const memberIds = new Set(rels.flatMap((r) => r.members.filter((m) => m.type === "way").map((m) => m.ref)));
  const memberWays = new Map(readWaysById(file, memberIds).map((w) => [w.id, w]));
  const ids = new Set<number>();
  for (const w of [...ways, ...memberWays.values()]) for (const r of w.refs) ids.add(r);
  const coords = readNodeCoords(file, ids);
  const line = (refs: number[]) => refs.map((r) => coords.get(r)).filter((c): c is LonLat => c !== undefined);
  const out: Feature[] = [];
  for (const n of nodes) {
    const at: LonLat = [n.lon, n.lat];
    if (inBox(at)) out.push({ osm: `n${n.id}`, tags: n.tags, parts: [{ pts: [at], inner: false }] });
  }
  for (const w of ways) {
    const pts = line(w.refs);
    if (pts.some(inBox)) out.push({ osm: `w${w.id}`, tags: w.tags, parts: [{ pts, inner: false }] });
  }
  for (const r of rels) {
    const parts = r.members
      .filter((m) => m.type === "way" && memberWays.has(m.ref))
      .map((m) => ({ pts: line(memberWays.get(m.ref)?.refs ?? []), inner: m.role === "inner" }));
    if (parts.some((p) => p.pts.some(inBox))) out.push({ osm: `r${r.id}`, tags: r.tags, parts });
  }
  log("osm_read", { nodes: nodes.length, ways: ways.length, relations: rels.length, coords: coords.size });
  return out;
}

async function main(): Promise<void> {
  const started = Date.now();
  if (!existsSync(OSM_CACHE))
    throw new Error(
      `${OSM_CACHE} missing: run \`just fetch-regs\` (pnpm exec tsx scripts/regulations.ts signals)`,
    );
  const file = new Uint8Array(await readFile(OSM_CACHE));
  const areas = new AreaIndex(
    JSON.parse(await readFile(join(ROOT, "public", "data", "areas.json"), "utf8")) as AreaFile,
  );
  const found: Found[] = [];
  for (const f of extract(file)) {
    const chain = chainOf(f.tags);
    const at = centreOf(f);
    if (!chain || !at) continue;
    const isInWards = areas.lookup(at[1], at[0])?.ward !== undefined;
    if (!isInWards) continue;
    found.push({ chain, at, outline: outlineOf(f, at), osm: f.osm });
  }
  const rows = buildRows(found);
  const body = {
    source:
      "© OpenStreetMap contributors（ODbL 1.0）。Geofabrik の関東抽出（kanto-latest.osm.pbf）から遊べる範囲（23 区・千葉市中央区）のコンビニ・コインパーキング・ガソリンスタンドの位置を抽出し、ゲームの架空のチェーンに振り分けた（scripts/chain-spots.ts）",
    generatedAt: readReplicationTimestamp(file) ?? "",
    items: rows,
  };
  // [chain, lat, lon, outline]: a --region run replaces that region's rows alone (regionData.ts).
  await writeItemsFile(OUT, body, RUN, (r) => [r[2], r[1]], { generatedAt: body.generatedAt }, compareRows);
  await writeFile(LICENSE_OUT, ODBL_NOTICE);
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r[0]] = (counts[r[0]] ?? 0) + 1;
  log("chain_spots_written", {
    file: OUT,
    items: rows.length,
    counts,
    withOutline: rows.filter((r) => r[3] !== null).length,
    durationS: Math.round((Date.now() - started) / 1000),
  });
}

const isEntry = !!process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename;
if (isEntry) await main();
