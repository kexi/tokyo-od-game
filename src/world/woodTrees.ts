import type { Assumption } from "../expressway/assumptions";
import { seedAt, trunkRadius, type TreeSite } from "./streetTreePlan";
import { treeKindOf, type TreeKind } from "./streetTreeKinds";
import type { WoodsTile } from "./woodsData";

/**
 * Trees in the woods: OSM's natural=wood and landuse=forest areas (public/data/woods, woodsData.ts) are
 * planted with the street trees' models (streetTrees.ts draws them with the same instances, leaves and
 * seasons). Pure (tests/woodTrees.test.ts). knowledge/wood-trees.md has the sources and the checks.
 *
 * How: a grid fixed to the earth (WOOD_GRID, in degrees, so the same tree stands at the same spot
 * whoever asks and from wherever), one candidate a cell, set off its cell's middle by a hash of the
 * cell. A candidate is a tree when it lies in a wood (not in a hole of it), WOOD_CLEAR from the wood's
 * edge and from the paths through it, and within WOOD_REACH of the camera; the nearest are kept up to
 * WOOD_REACH's most. The species, height and spread come from the same hash, in WOOD_MIX's shares.
 * Buildings, water, the expressway and the roads are asked where the tree is stood (streetTrees.ts
 * settleWood), as for the street trees.
 *
 * Why not every leisure=park: OSM draws a park's polygon round its lawns, plazas and ponds; where it is
 * wooded, the wood is mapped as its own area (亥鼻公園: leisure=park and four landuse=forest ways).
 */

/** Spacing of the grid (m) and how far a tree is set off its cell's middle (share of the cell). */
export const WOOD_GRID: Assumption<{ spacing: number; jitter: number }> = {
  value: { spacing: 6, jitter: 0.8 },
  verified: false,
  reason:
    "仮定。都市の公園林・社寺林の高木は 1 ha に 200〜400 本ほど（樹冠 6〜9 m が接する間隔）。6 m の格子は 1 ha に約 280 本で、樹冠がほぼ閉じる。格子の目が並んで見えないよう、セルの 8 割の幅で散らす",
};

/** Room from a wood's outline and from the middle of a path through it (m). */
export const WOOD_CLEAR: Assumption<{ edge: number; path: number; service: number }> = {
  value: { edge: 1.5, path: 1.8, service: 3.2 },
  verified: false,
  reason:
    "仮定。OSM の林の輪郭は道路・園路の縁に引かれることが多いので幹を 1.5 m 内へ。園路（footway・path・steps）は幅 2 m ほどとして中心から半幅 + 0.8 m、service・track は幅 4 m ほどとして半幅 + 1.2 m",
};

/** How far round the camera woods are planted (m), at most how many trees, and how far the camera goes before they are planted again (m). */
export const WOOD_REACH: Assumption<{ radius: number; most: number; replan: number }> = {
  value: { radius: 600, most: 3000, replan: 120 },
  verified: false,
  reason:
    "仮定。街路樹の中景（230 m）と遠景（900 m）の間。明治神宮のような大きな林でカメラの周り 600 m を全部植えると 2 万本を超えるので、近い順に 3,000 本まで（遠景の段の 18 三角形で 5.4 万三角形。遠景の段の器 4,096 本に街路樹と合わせて収まる数）。120 m 動くと植え直す",
};

/**
 * The species of the woods and their shares, heights and spreads (m). The names go through the street
 * trees' table (streetTreeKinds.ts), which picks the model and the season.
 */
export const WOOD_MIX: Assumption<
  ReadonlyArray<{ species: string; weight: number; height: [number, number]; spread: number }>
> = {
  value: [
    { species: "スダジイ", weight: 26, height: [10, 15], spread: 0.55 },
    { species: "シラカシ", weight: 14, height: [9, 13], spread: 0.5 },
    { species: "クスノキ", weight: 8, height: [11, 16], spread: 0.6 },
    { species: "ケヤキ", weight: 12, height: [13, 18], spread: 0.55 },
    { species: "コナラ", weight: 8, height: [10, 14], spread: 0.5 },
    { species: "サクラ", weight: 8, height: [7, 10], spread: 0.8 },
    { species: "クロマツ", weight: 8, height: [10, 14], spread: 0.4 },
    { species: "ヤブツバキ", weight: 16, height: [3.5, 6], spread: 0.6 },
  ],
  verified: false,
  reason:
    "仮定。関東の台地の社寺林・公園林に多い組（シイ・カシ類の常緑広葉樹、ケヤキ・コナラの落葉樹、マツ、下木のヤブツバキ）と、亥鼻公園のソメイヨシノ（Wikipedia『亥鼻公園』で約 100 本）。林ごとの樹種の調査は引いていない。常緑が 7 割、冬は落葉樹が裸になる。枝張は樹高の 4〜6 割（林の木は街路樹の剪定とは違って上に伸び、幹が細い。8 割だと幹がモデルの拡大で太くなった）",
};

/** Why a candidate was left out. */
export type WoodSkip = "outside" | "edge" | "path" | "far" | "most" | "noModel";

export type WoodPlan = { trees: TreeSite[]; skipped: Record<WoodSkip, number>; areas: number; paths: number };

export type WoodInput = {
  woods: WoodsTile;
  /** lon/lat to the game's frame (x, z). */
  toLocal: (lat: number, lon: number) => { x: number; z: number };
  centre: { lat: number; lon: number };
  /** Defaults: WOOD_REACH. */
  radius?: number;
  most?: number;
};

const M_LAT = 110_950;
/** Degrees of longitude are counted at this latitude for the grid (the regions' middle), so it is one grid. */
const M_LON = 111_320 * Math.cos((35.65 * Math.PI) / 180);

/** Four numbers in [0, 1) from a grid cell. */
export function cellHash(i: number, j: number): [number, number, number, number] {
  let h = Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ 0x5bd1e995;
  const next = () => {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
  };
  return [next(), next(), next(), next()];
}

/** Segments in a grid of 12 m cells, in metres east and north of an origin. */
class Segments {
  private readonly cells = new Map<string, Array<[number, number, number, number, number]>>();
  private static readonly CELL = 12;

  add(ax: number, ay: number, bx: number, by: number, clear: number): void {
    const C = Segments.CELL;
    const seg: [number, number, number, number, number] = [ax, ay, bx, by, clear];
    for (
      let i = Math.floor((Math.min(ax, bx) - clear) / C);
      i <= Math.floor((Math.max(ax, bx) + clear) / C);
      i++
    )
      for (
        let j = Math.floor((Math.min(ay, by) - clear) / C);
        j <= Math.floor((Math.max(ay, by) + clear) / C);
        j++
      ) {
        const key = `${i},${j}`;
        const list = this.cells.get(key);
        if (list) list.push(seg);
        else this.cells.set(key, [seg]);
      }
  }

  /** Whether (x, y) is within a segment's own room of it. */
  isNear(x: number, y: number): boolean {
    const C = Segments.CELL;
    for (const [ax, ay, bx, by, clear] of this.cells.get(`${Math.floor(x / C)},${Math.floor(y / C)}`) ?? []) {
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
      if (Math.hypot(x - (ax + dx * t), y - (ay + dy * t)) < clear) return true;
    }
    return false;
  }
}

/** Whether (x, y) is inside the flat ring (even–odd). */
function contains(ring: readonly number[], x: number, y: number): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, k = n - 1; i < n; k = i++) {
    const xi = ring[i * 2];
    const yi = ring[i * 2 + 1];
    const xk = ring[k * 2];
    const yk = ring[k * 2 + 1];
    const isCrossing = yi > y !== yk > y && x < ((xk - xi) * (y - yi)) / (yk - yi) + xi;
    if (isCrossing) inside = !inside;
  }
  return inside;
}

const KINDS = new Map<string, TreeKind | null>();
const kindOf = (species: string) => {
  if (!KINDS.has(species)) KINDS.set(species, treeKindOf(species).kind);
  return KINDS.get(species) ?? null;
};

/** The species line of a hash in [0, 1), by WOOD_MIX's weights. */
export function woodSpecies(u: number): (typeof WOOD_MIX.value)[number] {
  const mix = WOOD_MIX.value;
  const total = mix.reduce((s, m) => s + m.weight, 0);
  let left = u * total;
  for (const m of mix) {
    left -= m.weight;
    if (left < 0) return m;
  }
  return mix[mix.length - 1];
}

/** Every wood's trees round the centre. */
export function planWoodTrees(input: WoodInput): WoodPlan {
  const steps = planWoodTreesSteps(input);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

/** planWoodTrees, yielding after each wood (a large one is a few thousand cells). */
export function* planWoodTreesSteps(input: WoodInput): Generator<void, WoodPlan> {
  const radius = input.radius ?? WOOD_REACH.value.radius;
  const most = input.most ?? WOOD_REACH.value.most;
  const { spacing, jitter } = WOOD_GRID.value;
  const clear = WOOD_CLEAR.value;
  const skipped: Record<WoodSkip, number> = { outside: 0, edge: 0, path: 0, far: 0, most: 0, noModel: 0 };
  const { lat: lat0, lon: lon0 } = input.centre;
  const mLon = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  // Metres east and north of the centre: the clearances are measured in them.
  const east = (lon: number) => (lon - lon0) * mLon;
  const north = (lat: number) => (lat - lat0) * M_LAT;
  const dLat = spacing / M_LAT;
  const dLon = spacing / M_LON;

  const paths = new Segments();
  const lines = [
    ...input.woods.paths.map((line) => ({ line, room: clear.path })),
    ...input.woods.lanes.map((line) => ({ line, room: clear.service })),
  ];
  for (const { line, room } of lines)
    for (let i = 0; i + 3 < line.length; i += 2)
      paths.add(east(line[i]), north(line[i + 1]), east(line[i + 2]), north(line[i + 3]), room);
  const pathCount = lines.length;

  type Candidate = { lon: number; lat: number; d: number; u: number; v: number };
  const found: Candidate[] = [];
  const reachLat = radius / M_LAT;
  const reachLon = radius / mLon;
  let areas = 0;
  for (const rings of input.woods.areas) {
    yield;
    const outer = rings[0];
    let minLon = Infinity,
      minLat = Infinity,
      maxLon = -Infinity,
      maxLat = -Infinity;
    for (let i = 0; i < outer.length; i += 2) {
      minLon = Math.min(minLon, outer[i]);
      maxLon = Math.max(maxLon, outer[i]);
      minLat = Math.min(minLat, outer[i + 1]);
      maxLat = Math.max(maxLat, outer[i + 1]);
    }
    minLon = Math.max(minLon, lon0 - reachLon);
    maxLon = Math.min(maxLon, lon0 + reachLon);
    minLat = Math.max(minLat, lat0 - reachLat);
    maxLat = Math.min(maxLat, lat0 + reachLat);
    const isOff = minLon > maxLon || minLat > maxLat;
    if (isOff) continue;
    areas++;
    const edges = new Segments();
    for (const ring of rings)
      for (let i = 0; i + 3 < ring.length; i += 2)
        edges.add(east(ring[i]), north(ring[i + 1]), east(ring[i + 2]), north(ring[i + 3]), clear.edge);
    for (let i = Math.floor(minLon / dLon); i <= Math.floor(maxLon / dLon); i++) {
      for (let j = Math.floor(minLat / dLat); j <= Math.floor(maxLat / dLat); j++) {
        const [a, b, u, v] = cellHash(i, j);
        const lon = (i + 0.5 + (a - 0.5) * jitter) * dLon;
        const lat = (j + 0.5 + (b - 0.5) * jitter) * dLat;
        const x = east(lon);
        const y = north(lat);
        const d = Math.hypot(x, y);
        if (d > radius) {
          skipped.far++;
          continue;
        }
        const isIn = contains(outer, lon, lat) && !rings.slice(1).some((hole) => contains(hole, lon, lat));
        if (!isIn) {
          skipped.outside++;
          continue;
        }
        if (edges.isNear(x, y)) {
          skipped.edge++;
          continue;
        }
        if (paths.isNear(x, y)) {
          skipped.path++;
          continue;
        }
        found.push({ lon, lat, d, u, v });
      }
    }
  }
  // Nearest first; two woods sharing an edge can both offer a cell: kept once.
  found.sort((p, q) => p.d - q.d);
  const seen = new Set<string>();
  const trees: TreeSite[] = [];
  for (const c of found) {
    const key = `${c.lon.toFixed(7)},${c.lat.toFixed(7)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (trees.length >= most) {
      skipped.most++;
      continue;
    }
    const line = woodSpecies(c.u);
    const kind = kindOf(line.species);
    if (!kind) {
      skipped.noModel++;
      continue;
    }
    const height = line.height[0] + (line.height[1] - line.height[0]) * c.v;
    const spread = height * line.spread;
    const { x, z } = input.toLocal(c.lat, c.lon);
    trees.push({
      x,
      z,
      kind,
      height,
      spread,
      radius: trunkRadius(kind, 0, height, spread),
      seed: seedAt(c.lon, c.lat),
      isSurveyed: false,
      isWood: true,
      seg: null,
      side: 1,
      yaw: 0,
      kerb: null,
      lift: 0,
      isOnStreet: false,
      overhead: { foot: [], crown: [] },
    });
  }
  return { trees, skipped, areas, paths: pathCount };
}
