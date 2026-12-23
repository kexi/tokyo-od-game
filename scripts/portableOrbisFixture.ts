/**
 * Writes tests/fixtures/portable-orbis.json: hash32 of keys the 可搬式オービス uses (day|i|j, and its
 * |u, |v and |dir draws) and the unit's id as the Web computes them, for the Mac build to check its own
 * hash32 and id against (native/tests/Orbis.cpp checkPortableHash). Integers, not unitOf's doubles: a JSON reader may round a
 * double, and both builds divide by 2^32 themselves. Run: pnpm exec tsx scripts/portableOrbisFixture.ts
 */
import { writeFileSync } from "node:fs";
import { dayKey, hash32, PORTABLE, portableId, type GameDay } from "../src/world/portableOrbis";

const days: GameDay[] = [
  { y: 2026, m: 6, d: 15 },
  { y: 2026, m: 10, d: 5 },
  { y: 2026, m: 12, d: 31 },
  { y: 2027, m: 1, d: 1 },
];
// Cells round 東京駅 and 大森: the indices are floor(lon / cellLon) and floor(lat / cellLat).
const places = [
  [139.7671, 35.6812],
  [139.735, 35.5678],
];
const cells = [];
for (const day of days)
  for (const [lon, lat] of places)
    for (const [di, dj] of [
      [0, 0],
      [1, 0],
      [0, -1],
    ]) {
      const i = Math.floor(lon / PORTABLE.cellLon) + di;
      const j = Math.floor(lat / PORTABLE.cellLat) + dj;
      const key = `${dayKey(day)}|${i}|${j}`;
      cells.push({
        day: dayKey(day),
        i,
        j,
        hash: hash32(key),
        u: hash32(`${key}|u`),
        v: hash32(`${key}|v`),
        dir: hash32(`${key}|dir`),
        id: portableId(key),
      });
    }
const hashes = ["", "a", "orbis", "2026-10-05|42356|13215"].map((key) => ({ key, hash: hash32(key) }));
writeFileSync("tests/fixtures/portable-orbis.json", `${JSON.stringify({ hashes, cells }, null, 2)}\n`);
