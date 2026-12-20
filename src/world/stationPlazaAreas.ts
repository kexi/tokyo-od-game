import { z as zod } from "zod";
import type { Assumption } from "../expressway/assumptions";

/**
 * The 駅前広場 themselves, for their light at night (stationLight.ts): which stations have one, how
 * bright it is, and where it is, from OpenStreetMap's areas (scripts/station-plazas.ts →
 * public/data/station-plazas.json). GPU-free, so the data script and the tests read it without the
 * renderer.
 *
 * Why areas and not a circle round the station's point (the first version, 2026-12-20): the circle
 * also lit transfer stations without any plaza (八丁堀: JR 京葉線 underground and 日比谷線; 水道橋)
 * and the plain streets round a hub. A station's plaza is where OSM maps a bus station, a taxi rank,
 * a square, a pedestrian area or the station's own outline near it, or, where it maps none of those
 * (千葉駅東口: only an underground mall and a 2 m taxi strip), where the station's bus stops cluster.
 */

export type StationTier = "terminal" | "major" | "general";

/**
 * Operators (destinations.json's note) that run on the surface, whose stations have a 駅前広場 with
 * buses and taxis. The others (東京メトロ, 都営, りんかい線, ゆりかもめ, the monorails, つくばエクスプレス
 * in the wards) are underground or elevated stops with entrances on the pavement and no plaza.
 */
export const SURFACE_OPERATORS: Assumption<ReadonlyArray<string>> = {
  value: [
    "JR東日本",
    "JR東海",
    "京成",
    "京急",
    "京王",
    "小田急",
    "東急",
    "東武",
    "西武",
    "北総鉄道",
    "Tojoouter",
  ],
  verified: false,
  reason:
    "仮定。地上を走る JR と大手私鉄の駅には駅前広場（バス・タクシーの乗り場）がある、地下鉄・新交通・モノレールの駅は歩道の出入口だけ、という見立て。都営は地下鉄と都電・舎人ライナーをまとめた名前なので地上に数えない。Tojoouter は OSM の東武東上線の operator の書き損じ（池袋駅）",
};

/**
 * A station's plaza class, from its operators (the note, `・`-separated): `terminal` where three
 * or more operators meet (東京・新宿・渋谷・池袋・品川: platforms spread far, plazas on several
 * sides) and `major` where a JR line meets one other operator, both JIS Z 9110 の「駅前広場、
 * 空港広場（交通量大）」; `general` (「駅前広場（一般）」) for any other station with a surface operator, or with none known;
 * none (null) for subway, new-transit and monorail stops.
 */
export function stationTier(note: string | null): StationTier | null {
  const operators = (note ?? "")
    .split("・")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
  const isUnknown = operators.length === 0;
  if (isUnknown) return "general";
  const surface = SURFACE_OPERATORS.value;
  const hasJr = operators.some((o) => o.startsWith("JR"));
  const isTerminal = operators.length >= 3;
  if (isTerminal) return "terminal";
  const isHub = hasJr && operators.length >= 2;
  if (isHub) return "major";
  const hasSurface = operators.some((o) => surface.includes(o));
  return hasSurface ? "general" : null;
}

/**
 * Each class's plaza: `radius` m from the station's point within which its plaza's areas are looked
 * for (and cut off), `lux` the illuminance it tops the ground and the station's ground floor up to.
 *
 * Levels: JIS Z 9110-1979 付表9「交通関係広場」(as quoted in 環境省「地域照明環境計画策定マニュアル」表Ⅰ-2-1):
 * 駅前広場・空港広場（交通量大）10〜75 lx, 駅前広場（一般）2〜30 lx. The 1979 table is superseded (JIS Z
 * 9110:2010 no longer lists 屋外 plazas this way) and the pairing of rows and values is read from the
 * manual's text order; the picks within the ranges are ours. They are kept low in the ranges by the
 * night's bloom threshold (a white wall at 20 lx sits at 0.51 of the 0.55, tests/nightSpill.test.ts).
 * Radius: the point (OSM) lies in the middle of the platforms, not at the plaza. 千葉駅's east plaza
 * reaches 60–230 m east of it; 東京駅's 丸の内 plaza ends on 行幸通り 210 m west of its point (both
 * from the view tables' coordinates). The radii are the first version's circles, so the light now is
 * where a circle and a plaza overlap, never outside the old circle.
 */
export const STATION_PLAZA: Assumption<Record<StationTier, { radius: number; lux: number }>> = {
  value: {
    terminal: { radius: 350, lux: 20 },
    major: { radius: 250, lux: 20 },
    general: { radius: 90, lux: 10 },
  },
  verified: false,
  reason:
    "仮定（値の範囲は出典つき）。JIS Z 9110-1979 付表9 の交通関係広場（環境省の地域照明環境計画策定マニュアル 表Ⅰ-2-1 の引用、行と値の対応は文の並びから読んだ。2010 年版で置き換わった版）: 交通量大 10〜75 lx、一般 2〜30 lx。範囲の中の 20・10 lx は選んだ値で、白い壁の足元がブルームの閾値の下に残る上限から低めにした。半径は駅の点（ホームの中ほど）から広場の端まで: 千葉駅東口は 60〜230 m（JR とモノレールの 2 社 → major 250 m）、東京駅丸の内は行幸通りの西の端が 210 m（3 社以上の大きな駅は広場が離れ、両側にあるので terminal 350 m）。どちらも視点表の座標から測った値で、他の駅は確かめていない。広場の面はこの半径の内だけを使う（前の版の円の外は照らさない）",
};

// ---------- which OSM areas are a station's plaza ----------

export type PlazaKind = "bus_station" | "taxi" | "square" | "pedestrian" | "station" | "bus_bays";

/** The plaza kind of an OSM area's tags, or null. A closed highway=pedestrian way needs area=yes (else it is a loop of street). */
export function plazaKind(tags: Readonly<Record<string, string>>): PlazaKind | null {
  if (tags.amenity === "bus_station") return "bus_station";
  if (tags.amenity === "taxi") return "taxi";
  if (tags.place === "square") return "square";
  const isPedestrianArea =
    (tags.highway === "pedestrian" && tags.area === "yes") || tags["area:highway"] === "pedestrian";
  if (isPedestrianArea) return "pedestrian";
  if (tags.public_transport === "station" || tags.railway === "station") return "station";
  return null;
}

/**
 * Whether an OSM feature is below the street or indoors, where no plaza's light reaches the ground:
 * a negative layer (千葉駅's underground mall, way 289213910, is a highway=pedestrian area at layer −1),
 * levels all below ground (八重洲's bus terminal 地下A is level=-1 with no layer), location
 * underground/indoor, any indoor=* (東京駅's indoor squares), or a tunnel.
 */
export function isBelowStreet(tags: Readonly<Record<string, string>>): boolean {
  const layer = Number.parseFloat(tags.layer ?? "0");
  if (layer < 0) return true;
  const levels = (tags.level ?? "")
    .split(";")
    .map((l) => Number.parseFloat(l))
    .filter((l) => Number.isFinite(l));
  const isAllBelow = levels.length > 0 && levels.every((l) => l < 0);
  if (isAllBelow) return true;
  const isUnderground = tags.location === "underground" || tags.location === "indoor";
  if (isUnderground) return true;
  const isIndoor = tags.indoor !== undefined && tags.indoor !== "no";
  if (isIndoor) return true;
  return tags.tunnel !== undefined && tags.tunnel !== "no";
}

/**
 * m²: areas smaller than this are left out. A 2 m strip of a taxi rank (千葉駅東口, 132 m²), a bus
 * stop's platform (八重洲南口, 118 m²) or a corner of pavement (水道橋, 185 m²) is not a plaza; a bus
 * terminal's island or a station square is a thousand and more. **Assumed.**
 */
export const MIN_PLAZA_AREA_M2 = 300;

/**
 * The bus bays of a station's plaza where OSM maps no area of it: the station's own bus stops (named
 * `<station>駅…`: 千葉駅, 東京駅八重洲口) linked within `linkM` of each other, in a cluster of at least
 * `minStops`, outlined by their hull grown by `padM` (the bays' kerb, the waiting space and the
 * walkway to the station's front on one side, the rotary's lanes on the other). **Assumed**: a 駅前広場's bus terminal has a pole per bay, 4 and more
 * together (千葉駅東口 has 17 within 250 m of the point), while a station on a street has a stop or
 * two each way (八丁堀駅 1, 水道橋駅前 2).
 */
export const BUS_BAYS: Assumption<{ linkM: number; minStops: number; padM: number }> = {
  value: { linkM: 60, minStops: 4, padM: 25 },
  verified: false,
  reason:
    "仮定。駅前広場のバス乗り場はのりばごとに標柱が立ち、4 本以上がまとまる（千葉駅東口は駅の点から 250 m の内に「千葉駅」が 17 本、東京駅八重洲口は 16 本）。通りの駅は上下 1〜2 本（八丁堀駅 1、水道橋駅前 2）。60 m は乗り場の島の間隔、25 m は乗り場の縁石から待合・駅ビルの前の歩道と車路まで（15 m では千葉駅東口の駅ビルの前 35.6128, 140.1143 が 8 lx にとどまった）。調べた駅は千葉・東京・八丁堀・水道橋の 4 つ",
};

/** ケ・ヶ・ヵ・が of place names (市ケ谷・市ヶ谷・市が谷) as one letter, so a stop's name matches its station's either way. */
const sameKe = (name: string) => name.replace(/[ケヶヵが]/g, "ケ");

/** Whether a bus stop is the station's own (its name starts with the station's: 千葉駅 → 千葉駅西口). */
export function isStationStop(stopName: string, stationName: string): boolean {
  return sameKe(stopName).startsWith(sameKe(stationName));
}

/** A flat [x, z, x, z, …] ring or point list in metres. */
export type FlatXZ = number[];

/** The z of (a − o) × (b − o): > 0 where o → a → b turns counter-clockwise. */
const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
  (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Convex hull (counter-clockwise in x/z, first point not repeated) of flat x/z points; monotone chain. */
export function convexHull(points: FlatXZ): FlatXZ {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i + 1 < points.length; i += 2) pts.push([points[i], points[i + 1]]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts.flat();
  const lower: Array<[number, number]> = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Array<[number, number]> = [];
  for (const p of pts.toReversed()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)].flat();
}

/** The clusters (indices) of points linked within `linkM` of another of the cluster (single linkage). */
export function linkClusters(points: FlatXZ, linkM: number): number[][] {
  const n = points.length / 2;
  const seen = new Uint8Array(n);
  const out: number[][] = [];
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    seen[s] = 1;
    const cluster = [s];
    for (let k = 0; k < cluster.length; k++) {
      const i = cluster[k];
      for (let j = 0; j < n; j++) {
        if (seen[j]) continue;
        const isLinked =
          Math.hypot(points[i * 2] - points[j * 2], points[i * 2 + 1] - points[j * 2 + 1]) <= linkM;
        if (!isLinked) continue;
        seen[j] = 1;
        cluster.push(j);
      }
    }
    out.push(cluster);
  }
  return out;
}

/**
 * m within which two stop nodes are one pole: OSM often maps a pole twice (a highway=bus_stop and a
 * public_transport=platform node side by side, or under two spellings: 市ケ谷駅 and 市ヶ谷駅前 at
 * the same place), which would count a street's two poles as four.
 */
export const SAME_STOP_M = 8;

/** Flat x/z stops with those within SAME_STOP_M of one kept before dropped. */
export function distinctStops(stops: FlatXZ): FlatXZ {
  const out: FlatXZ = [];
  for (let i = 0; i + 1 < stops.length; i += 2) {
    let isSeen = false;
    for (let k = 0; k < out.length && !isSeen; k += 2)
      isSeen = Math.hypot(out[k] - stops[i], out[k + 1] - stops[i + 1]) < SAME_STOP_M;
    if (!isSeen) out.push(stops[i], stops[i + 1]);
  }
  return out;
}

/** The outlines (flat x/z hulls) of the bus-bay clusters among `stops` (flat x/z), BUS_BAYS. */
export function busBayOutlines(all: FlatXZ): FlatXZ[] {
  const { linkM, minStops, padM } = BUS_BAYS.value;
  const stops = distinctStops(all);
  const out: FlatXZ[] = [];
  for (const cluster of linkClusters(stops, linkM)) {
    if (cluster.length < minStops) continue;
    // Each stop grown to an octagon of padM: the hull of those is the stops' hull grown by about padM.
    const grown: FlatXZ = [];
    for (const i of cluster)
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        grown.push(stops[i * 2] + padM * Math.cos(a), stops[i * 2 + 1] + padM * Math.sin(a));
      }
    out.push(convexHull(grown));
  }
  return out;
}

/** Shoelace area (m²) of a flat x/z ring (open or closed). */
export function ringAreaXZ(ring: FlatXZ): number {
  let sum = 0;
  const n = ring.length / 2;
  for (let i = 0, k = n - 1; i < n; k = i++)
    sum += ring[k * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[k * 2 + 1];
  return Math.abs(sum) / 2;
}

/**
 * The part of a flat x/z ring within `r` m of (cx, cz): Sutherland–Hodgman against the circle as a
 * 48-gon (convex clipper, so any ring works; a ring cut in two keeps a thin seam along the edge,
 * which adds no area). Empty when nothing is inside.
 */
export function clipToCircle(ring: FlatXZ, cx: number, cz: number, r: number): FlatXZ {
  const SIDES = 48;
  let poly: Array<[number, number]> = [];
  for (let i = 0; i + 1 < ring.length; i += 2) poly.push([ring[i], ring[i + 1]]);
  const isClosed =
    poly.length > 1 && poly[0][0] === poly[poly.length - 1][0] && poly[0][1] === poly[poly.length - 1][1];
  if (isClosed) poly.pop();
  for (let s = 0; s < SIDES && poly.length > 0; s++) {
    const a0 = (s * 2 * Math.PI) / SIDES;
    const a1 = ((s + 1) * 2 * Math.PI) / SIDES;
    const [ax, az] = [cx + r * Math.cos(a0), cz + r * Math.sin(a0)];
    const [bx, bz] = [cx + r * Math.cos(a1), cz + r * Math.sin(a1)];
    // Inside: left of a→b (the 48-gon runs counter-clockwise).
    const side = (p: [number, number]) => (bx - ax) * (p[1] - az) - (bz - az) * (p[0] - ax);
    const next: Array<[number, number]> = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) next.push(p);
      const isCrossing = sp >= 0 !== sq >= 0;
      if (!isCrossing) continue;
      const t = sp / (sp - sq);
      next.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
    poly = next;
  }
  return poly.flat();
}

/** How far (m) a point is from a flat x/z ring: 0 inside (even–odd), else to its nearest edge. */
export function ringDistance(ring: FlatXZ, x: number, z: number): number {
  const n = ring.length / 2;
  let inside = false;
  let best = Infinity;
  for (let i = 0, k = n - 1; i < n; k = i++) {
    const [xi, zi, xk, zk] = [ring[i * 2], ring[i * 2 + 1], ring[k * 2], ring[k * 2 + 1]];
    const isCrossing = zi > z !== zk > z && x < ((xk - xi) * (z - zi)) / (zk - zi) + xi;
    if (isCrossing) inside = !inside;
    const dx = xk - xi;
    const dz = zk - zi;
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.min(1, Math.max(0, ((x - xi) * dx + (z - zi) * dz) / len2));
    best = Math.min(best, Math.hypot(x - (xi + t * dx), z - (zi + t * dz)));
  }
  return inside ? 0 : best;
}

// ---------- the shader's boxes ----------

/** An area's box: centre, half extents along its own axes, and the axes' direction (cos, sin of the x axis). */
export type PlazaBox = { cx: number; cz: number; hx: number; hz: number; cos: number; sin: number };

/**
 * The smallest-area box round a flat x/z ring (one side along an edge of its hull: rotating
 * calipers by brute force, the hulls have tens of points). The shader lights boxes, not rings: a
 * box is two vec4 and a few ops a fragment, a ring would be a loop over its edges. An L-shaped plaza
 * is lit over its box's corner too.
 */
export function fitBox(ring: FlatXZ): PlazaBox {
  const hull = convexHull(ring);
  const n = hull.length / 2;
  let best: PlazaBox = { cx: hull[0] ?? 0, cz: hull[1] ?? 0, hx: 0, hz: 0, cos: 1, sin: 0 };
  let bestArea = Infinity;
  for (let i = 0; i < Math.max(n, 1); i++) {
    const j = (i + 1) % n;
    const ex = (hull[j * 2] ?? 0) - (hull[i * 2] ?? 0);
    const ez = (hull[j * 2 + 1] ?? 0) - (hull[i * 2 + 1] ?? 0);
    const len = Math.hypot(ex, ez);
    const cos = len > 0 ? ex / len : 1;
    const sin = len > 0 ? ez / len : 0;
    let [minU, maxU, minV, maxV] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < n; k++) {
      const u = hull[k * 2] * cos + hull[k * 2 + 1] * sin;
      const v = -hull[k * 2] * sin + hull[k * 2 + 1] * cos;
      [minU, maxU, minV, maxV] = [Math.min(minU, u), Math.max(maxU, u), Math.min(minV, v), Math.max(maxV, v)];
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area >= bestArea) continue;
    bestArea = area;
    const u = (minU + maxU) / 2;
    const v = (minV + maxV) / 2;
    best = {
      cx: u * cos - v * sin,
      cz: u * sin + v * cos,
      hx: (maxU - minU) / 2,
      hz: (maxV - minV) / 2,
      cos,
      sin,
    };
  }
  return best;
}

/**
 * How much a box may grow when two of a station's areas are lit as one: the merged box's area over
 * the two boxes' areas. **Assumed**: a quarter more of lit ground (mostly the band between two
 * pieces of one plaza, which the edge's light half fills already) buys a slot. Why merge at all: the
 * shader reads MAX_PLAZAS boxes, and a hub's plaza mapped as many pieces (中野駅 23, 新宿駅 31)
 * left part of it dark round the camera (0.74 of the level on average at 中野 before merging).
 */
export const MERGE_GROWTH = 1.25;

const boxArea = (b: PlazaBox) => 4 * b.hx * b.hz;

/**
 * A station's areas (flat x/z rings) merged greedily, the cheapest pair first, while the box of the
 * pair's hull is at most MERGE_GROWTH times their two boxes' areas. Returns the groups (indices of
 * the input) and each group's ring (the hull of its rings; a lone ring is kept as it is).
 */
export function mergeCloseAreas(rings: readonly FlatXZ[]): Array<{ members: number[]; ring: FlatXZ }> {
  const groups = rings.map((ring, i) => ({ members: [i], ring, area: boxArea(fitBox(ring)) }));
  for (;;) {
    let best: { a: number; b: number; ring: FlatXZ; area: number; growth: number } | null = null;
    for (let a = 0; a < groups.length; a++)
      for (let b = a + 1; b < groups.length; b++) {
        const ring = convexHull([...groups[a].ring, ...groups[b].ring]);
        const area = boxArea(fitBox(ring));
        const growth = area / Math.max(groups[a].area + groups[b].area, 1e-6);
        const isCheaper = growth <= MERGE_GROWTH && (!best || growth < best.growth);
        if (isCheaper) best = { a, b, ring, area, growth };
      }
    if (!best) break;
    const merged = {
      members: [...groups[best.a].members, ...groups[best.b].members],
      ring: best.ring,
      area: best.area,
    };
    groups.splice(best.b, 1);
    groups.splice(best.a, 1, merged);
  }
  return groups.map(({ members, ring }) => ({ members: members.toSorted((p, q) => p - q), ring }));
}

/** How far (m) a point is from a box: 0 inside. */
export function boxDistance(b: PlazaBox, x: number, z: number): number {
  const dx = x - b.cx;
  const dz = z - b.cz;
  const u = Math.abs(dx * b.cos + dz * b.sin) - b.hx;
  const v = Math.abs(-dx * b.sin + dz * b.cos) - b.hz;
  return Math.hypot(Math.max(u, 0), Math.max(v, 0));
}

/**
 * m beyond a plaza's edge out to which it is fully lit, and where its light ends (smoothstep
 * between). **Assumed**: the plaza's high lights (10–15 m masts) and the canopies light a band about
 * their height past the paved area, over the rotary's lanes between a pedestrian area and the bus
 * bays and onto the station's front and the shops facing the plaza, whose walls stand on the area's
 * edge or across a road from it (the walls and their lit ground floor read the level at the wall).
 */
export const PLAZA_EDGE_M: Assumption<{ full: number; end: number }> = {
  value: { full: 6, end: 30 },
  verified: false,
  reason:
    "仮定。広場の高所照明（10〜15 m の柱）と上屋は、舗装の縁の外へ灯の高さくらいまで照らす。広場の面の縁に立つ駅ビル・店の壁と、歩行者の面とバス乗り場の間の車路が明るさの内に入る幅。6 m まで全部、30 m で 0",
};

/** Share (0–1) of a plaza's level at `d` m from its area (0 inside). */
export function plazaEdgeShare(d: number): number {
  const { full, end } = PLAZA_EDGE_M.value;
  const t = Math.min(1, Math.max(0, (d - full) / (end - full)));
  return 1 - t * t * (3 - 2 * t);
}

/** m over which the farthest picked boxes fade out as the next unpicked one nears them (no popping). */
export const PLAZA_PICK_FADE_M = 60;

/**
 * The indices of the `most` boxes nearest (x, z) (distance to their edge), nearest first, and each
 * one's weight: 1, falling to 0 as the nearest box left out comes within PLAZA_PICK_FADE_M of it, so
 * a box leaves the slots already dark.
 */
export function pickPlazaBoxes(
  boxes: ReadonlyArray<PlazaBox>,
  x: number,
  z: number,
  most: number,
): Array<{ index: number; weight: number }> {
  const gaps = boxes.map((b, index) => ({ index, gap: boxDistance(b, x, z) }));
  gaps.sort((a, b) => a.gap - b.gap || a.index - b.index);
  const next = gaps[most]?.gap ?? Infinity;
  return gaps.slice(0, most).map(({ index, gap }) => ({
    index,
    weight: Math.min(1, Math.max(0, (next - gap) / PLAZA_PICK_FADE_M)),
  }));
}

// ---------- the data file ----------

const TIERS = ["terminal", "major", "general"] as const;
const KINDS = ["bus_station", "taxi", "square", "pedestrian", "station", "bus_bays"] as const;

/** One plaza area of public/data/station-plazas.json (scripts/station-plazas.ts). */
export const PlazaRowSchema = zod.object({
  /** OSM element (`way/…`, `relation/…`), or `bays/<station>/<n>` for a bus-bay cluster. */
  id: zod.string(),
  kind: zod.enum(KINDS),
  /** The station (destinations.json's name) whose plaza it is: the brightest within reach. */
  station: zod.string(),
  tier: zod.enum(TIERS),
  /** [lon, lat] of the ring's middle (the row's place for --region runs). */
  at: zod.tuple([zod.number(), zod.number()]),
  /** The outline cut to the station's radius: flat [lon, lat, …], not closed. */
  ring: zod.array(zod.number()).min(6),
});
export type PlazaRow = zod.infer<typeof PlazaRowSchema>;

export const PlazaFileSchema = zod.object({
  source: zod.string(),
  /** The OSM extract's replication time. */
  extract: zod.string().nullable(),
  items: zod.array(PlazaRowSchema),
});
export type PlazaFile = zod.infer<typeof PlazaFileSchema>;
