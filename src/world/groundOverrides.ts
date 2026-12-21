import { TERRAIN_ZOOM } from "../config";
import { latToTileY, lonToTileX } from "../geo/tiles";

const SIZE = 256;

/**
 * Places where GSI's DEM5A no longer matches the ground: it was surveyed while a site was dug out,
 * and the dig is now built over. Each is set to one level before the DEM is smoothed, in the game
 * (DemStore) and the build (scripts/demTiles.ts BuildDem) alike, so the drawn ground, the asphalt
 * and the expressway build read the same corrected ground. A decision, not a rule: one row per place,
 * with what was measured and who decided it.
 */
export type GroundOverride = {
  id: string;
  /** The outline, [lon, lat] in order (either direction), not closed. */
  ring: ReadonlyArray<readonly [number, number]>;
  /** The level (T.P. m) the DEM is set to inside: the ground round it. */
  level: number;
  reason: string;
  decidedBy: string;
  decidedAt: string;
};

export const GROUND_OVERRIDES: readonly GroundOverride[] = [
  {
    id: "nihonbashi-1-dig",
    // 日本橋一丁目 by 日本橋川 (centre ≈ 35.6830, 139.7753), z15 tile 15/29106/12903 only.
    ring: [
      [139.7741561, 35.6833386],
      [139.7747426, 35.6835173],
      [139.7759628, 35.6835173],
      [139.7764778, 35.6833779],
      [139.7764778, 35.6831304],
      [139.7759448, 35.6822645],
      [139.7741561, 35.6829909],
    ],
    level: 3.67,
    reason:
      "DEM5A holds a dig about 202 × 124 m, bottom −6.02 m (998 pixels below 2.62 m, the ring 20–60 m round it at 3.62 m), where the aerial photo shows finished buildings and a plaza. The game laid lumpy ground over it and 15 streets waved by up to 1.5 m (S6). The outline covers the dig dilated by 1 pixel and keeps 26 m off 日本橋川, 35 m off the nearest bridge; the level is the median of the pixels 1–4 out (3.67 m; west 3.94, east 3.39). With it the 15 streets wave 0.08 m or less (2026-12-10, measured on the build's DEM). The smaller hollow east of it (35.6828, 139.7764, down to −0.98 m) is left: an underpass ramp starts there.",
    decidedBy: "けいさん (thread 道路の凸凹を滑らかにする, card 小さい直しを先に)",
    decidedAt: "2026-12-10",
  },
  {
    id: "chiba-station-east-plaza",
    // 千葉駅東口の駅前広場 (centre ≈ 35.6125, 140.1152): the bus and taxi rotary between the elevated
    // station building OSM way 204659198 (building=train_station, layer 3, unnamed: taken to be the monorail's 千葉駅), the long building north of it (way 1548525461), 千葉駅前大通り and
    // マインズ千葉, with the ground under the 外房線 viaduct at its south-west corner.
    // Outline r6a (2026-12-20, decided by けいさん; the level is unchanged): the north-west corner moved
    // west round the box at 35.6125, 140.1146 (see the reason). The first outline started 140.11455
    // 35.61295 and ended … 140.11445 35.61205.
    ring: [
      [140.11463, 35.61295],
      [140.1158, 35.61295],
      [140.11582, 35.6125],
      [140.11565, 35.61224],
      [140.1153, 35.61182],
      [140.11505, 35.6116],
      [140.11445, 35.61205],
      [140.1144, 35.61265],
      [140.11451, 35.61278],
    ],
    level: 5.87,
    reason:
      "DEM5A reads the plaza's west and north edges and the ground under the 外房線 viaduct at 9–10.8 m (the deck, the viaduct and the station fronts taken as ground), so the drawn ground rose 4–5 m in a ramp 20–40 m wide across the rotary (scripts/qa/views/building-feet.json station-front-low, 2026-12-19), where the reference photos show the plaza and the bus terminal flat at street level with the stations' ground floors opening onto it. The level is the median of the drawn ground along the streets at its east and south edge (千葉駅前大通り ways 387956242 / 336139763 / 400100601, the rotary's east side, ways 1239096557 / 143031569: 5.82–5.95 m) = 5.87 m. The west edge runs 2–4 m west of the service road along the monorail station's east side (way 265042172, which first ended on the blend at 6.6–6.9 m, a 9.8 % bump) and inside that station, the north edge inside the building north of the plaza (the step to the 10.5 m 台地 and the rail embankment hides in them, and their walls reach down to the plaza: buildingFeet.ts); the 台地 west and north of the stations is left. Why a row, not a rule (AGENTS.md): OSM has no surface area for this plaza (its pedestrian area 289213910 is the underground mall, layer −1; the taxi area 336139762 is a strip), and a rule levelling every station front to its streets would move the DEM round every station in the region and in the build (scripts/demTiles.ts) on one place's evidence. Outline r6a (decided 2026-12-20, see decidedBy): the box at 35.6125, 140.1146 (PLATEAU base 9.00 m, gap 3.13 m) is held by the feet rule, rightly (two GSI centrelines of the rotary run about 40 m through it, as the bus passage under the station box in the 2024 photo), and the first west edge ran through it, so the ground under its open bottom rose to 10.76 m at the back. The edge now runs along its west and north-west faces: the ground under it is 6.0 m on average, at most 8.9 m at the back wall (under its base; estimated on the build's DEM). The strip sharing its north-west face (base 10.75 m) keeps a gap of 2.80 m in the page (3.32 m before) and is still lowered; an edge 3 m further west put it at 4.83 m, over FEET_HOLD, and it floated.",
    decidedBy:
      "けいさん (project thread 千葉駅や千葉市中央区を実装, decision card 「千葉駅東口の広場を、まわりの道路の高さにそろえたままにしますか?」: そろえたままにする — the reference photos show the plaza and bus terminal flat at street level)",
    decidedAt: "2026-12-20",
  },
];

/** Global pixel coordinates at TERRAIN_ZOOM of a ring, and its bounding box. */
function pixelRing(ring: GroundOverride["ring"]) {
  const pts = ring.map(([lon, lat]) => ({
    x: lonToTileX(lon, TERRAIN_ZOOM) * SIZE,
    y: latToTileY(lat, TERRAIN_ZOOM) * SIZE,
  }));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { pts, minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

function isInside(pts: Array<{ x: number; y: number }>, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    const crosses = a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

/**
 * A z15 DEM tile (x, y) with the overrides applied: every pixel whose point (DemStore.sampleGlobal's
 * pixel-corner convention: pixel (px, py) stands at global (256x + px, 256y + py)) lies inside an
 * outline takes its level. The tile itself when none reaches it, otherwise a copy.
 */
export function overrideGround(
  data: Float32Array,
  x: number,
  y: number,
  overrides: readonly GroundOverride[] = GROUND_OVERRIDES,
): Float32Array {
  let out: Float32Array | null = null;
  for (const override of overrides) {
    const ring = pixelRing(override.ring);
    const x0 = Math.max(0, Math.ceil(ring.minX - x * SIZE));
    const x1 = Math.min(SIZE - 1, Math.floor(ring.maxX - x * SIZE));
    const y0 = Math.max(0, Math.ceil(ring.minY - y * SIZE));
    const y1 = Math.min(SIZE - 1, Math.floor(ring.maxY - y * SIZE));
    for (let py = y0; py <= y1; py++)
      for (let px = x0; px <= x1; px++) {
        if (!isInside(ring.pts, x * SIZE + px, y * SIZE + py)) continue;
        out ??= Float32Array.from(data);
        out[py * SIZE + px] = override.level;
      }
  }
  return out ?? data;
}
