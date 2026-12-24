// Counts what the divided-road rule (src/world/regulations.ts dividedCarriageways) makes one-way, for one
// data folder, on the GSI z16 road tiles at hand. Each z16 tile whose 3 × 3 are all at hand is a centre:
// its 3 × 3 network is built as the game's worker builds it (scripts/gameStreets.ts, no expressway joined,
// no PLATEAU fit), and only what lies in the centre tile is counted (segments by their middle point, nodes
// by their place), so nothing is counted twice and no network's edge is seen.
//
// Run from the repository's root:
//   pnpm exec tsx <this file> <data dir> <gsi tiles dir (16-x-y.pbf)> <out.json> [minLon,minLat,maxLon,maxLat]
// e.g.  pnpm exec tsx countOneway.ts public/data .qa/chiba/gsi after.json 140.07,35.53,140.19,35.64
//
// - onewayPieces / onewayKm: ground street segments that run one way (at all; the ones that differ between
//   two runs are the rule's)
// - exitless: nodes of two segments and more where every segment only leaves, or only arrives
// - turnBack: nodes of two segments and more where a car arriving by some segment has no other to leave by,
//   or that no car can reach
import { readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [dataDir, tilesDir, out, boxArg] = process.argv.slice(2);
if (!dataDir || !tilesDir || !out) throw new Error("usage: countOneway.ts <data> <tiles> <out.json> [box]");
const from = (p: string) => import(pathToFileURL(resolve(p)).href);
const { gsiTileReader, regulationReader, gameStreetGraph } = await from("scripts/gameStreets.ts");
const { LocalFrame } = await from("src/geo/frame.ts");
const { tileXToLon, tileYToLat, lonToTileX, latToTileY } = await from("src/geo/tiles.ts");
const { stitchTileSeams } = await from("src/world/tileSeams.ts");
const { runOf } = await from("src/world/laneLinks.ts");

const box = (boxArg ?? "-180,-85,180,85").split(",").map(Number);
const at = new Set(
  (await readdir(tilesDir))
    .map((n) => /^16-(\d+)-(\d+)\.pbf$/.exec(n))
    .filter((m) => m !== null)
    .map((m) => `${m![1]}-${m![2]}`),
);
const readTile = gsiTileReader(tilesDir);
const readRegs = regulationReader(resolve(dataDir));
const NO_XW = { lines: [], ends: [] };
const result = {
  centres: 0,
  segments: 0,
  km: 0,
  onewayPieces: 0,
  onewayKm: 0,
  nodes: 0,
  exitless: [] as string[],
  turnBack: [] as string[],
  oneway: {} as Record<string, number>,
  onewayM: {} as Record<string, number>,
};
for (const key of [...at].toSorted()) {
  const [cx, cy] = key.split("-").map(Number);
  const lon = tileXToLon(cx + 0.5, 16);
  const lat = tileYToLat(cy + 0.5, 16);
  const isInBox = lon >= box[0] && lat >= box[1] && lon <= box[2] && lat <= box[3];
  const round = [-1, 0, 1].flatMap((j) => [-1, 0, 1].map((i) => `${cx + i}-${cy + j}`));
  if (!isInBox || !round.every((k) => at.has(k))) continue;
  const lines = [];
  for (const k of round) {
    const [x, y] = k.split("-").map(Number);
    lines.push(...((await readTile(x, y)) ?? []));
  }
  const frame = new LocalFrame(lat, lon, 40);
  const { graph } = gameStreetGraph(stitchTileSeams(lines), NO_XW as never, frame, await readRegs(cx, cy));
  const geo = (p: { x: number; y: number; z: number }) => {
    const g = frame.toGeodetic(p as never);
    return { lon: g.lon, lat: g.lat };
  };
  const isCentre = (g: { lon: number; lat: number }) =>
    Math.floor(lonToTileX(g.lon, 16)) === cx && Math.floor(latToTileY(g.lat, 16)) === cy;
  const name = (g: { lon: number; lat: number }) => `${g.lat.toFixed(5)},${g.lon.toFixed(5)}`;
  result.centres++;
  for (const seg of graph.segments) {
    if (runOf(seg) !== null || seg.line.kind === "highway") continue;
    const g = geo(graph.sample(seg, seg.length / 2).pos);
    if (!isCentre(g)) continue;
    result.segments++;
    result.km += seg.length / 1000;
    if (seg.oneway === 0) continue;
    result.onewayPieces++;
    result.onewayKm += seg.length / 1000;
    const d = graph.sample(seg, seg.length / 2).dir;
    const bearing = Math.round(
      ((Math.atan2(d.x * seg.oneway, -d.z * seg.oneway) * 180) / Math.PI + 360) % 360,
    );
    result.oneway[name(g)] = bearing;
    result.onewayM[name(g)] = Math.round(seg.length);
  }
  for (const [node, ids] of graph.nodes) {
    const segs = ids.map((id: number) => graph.segments[id]);
    if (segs.length < 2) continue;
    const s0 = segs[0];
    const g = geo(graph.sample(s0, s0.from === node ? 0 : s0.length).pos);
    if (!isCentre(g)) continue;
    result.nodes++;
    const canLeave = segs.map(
      (s) => s.from === s.to || s.oneway === 0 || (s.oneway === 1) === (s.from === node),
    );
    const canArrive = segs.map(
      (s) => s.from === s.to || s.oneway === 0 || (s.oneway === 1) === (s.to === node),
    );
    if (canLeave.every((v) => !v) || canArrive.every((v) => !v)) result.exitless.push(name(g));
    const isStuck =
      canArrive.some((v, i) => v && !canLeave.some((w, k) => w && k !== i)) || canArrive.every((v) => !v);
    if (isStuck) result.turnBack.push(name(g));
  }
}
result.km = Math.round(result.km * 100) / 100;
result.onewayKm = Math.round(result.onewayKm * 100) / 100;
await writeFile(out, JSON.stringify(result, null, 1));
const { exitless, turnBack, oneway: _o, onewayM: _m, ...rest } = result;
console.log(JSON.stringify({ ...rest, exitless: exitless.length, turnBack: turnBack.length }));
