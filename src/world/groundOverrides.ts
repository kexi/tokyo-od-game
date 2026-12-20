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
