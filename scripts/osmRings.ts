// Rings of OSM areas as flat [lon, lat, lon, lat, …] arrays, for the pipelines that cut areas into
// tiles (scripts/landuse.ts for the ground's classes, scripts/woods.ts for the woods' trees): the
// shoelace area, an even–odd test, Douglas–Peucker and the joining of a multipolygon's member ways.
// Equirectangular at Tokyo's latitude, as the areas are small.

export type Ring = number[];

export const M_PER_DEG_LAT = 110_950;
export const M_PER_DEG_LON = 90_400;

/** Shoelace area of a flat lon/lat ring, in m² (equirectangular at Tokyo's latitude). */
export function ringArea(ring: Ring): number {
  let sum = 0;
  const n = ring.length / 2;
  for (let i = 0, k = n - 1; i < n; k = i++) {
    sum += ring[k * 2] * ring[i * 2 + 1] - ring[i * 2] * ring[k * 2 + 1];
  }
  return (Math.abs(sum) / 2) * M_PER_DEG_LAT * M_PER_DEG_LON;
}

/** Whether the point lies inside the ring (even–odd). */
export function contains(ring: Ring, x: number, y: number): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, k = n - 1; i < n; k = i++) {
    const [xi, yi, xk, yk] = [ring[i * 2], ring[i * 2 + 1], ring[k * 2], ring[k * 2 + 1]];
    const isCrossing = yi > y !== yk > y && x < ((xk - xi) * (y - yi)) / (yk - yi) + xi;
    if (isCrossing) inside = !inside;
  }
  return inside;
}

/**
 * Douglas–Peucker over a closed ring (first point repeated last), dropping points closer than
 * `toleranceM` to the line through their neighbours; null if it collapses.
 */
export function simplify(ring: Ring, toleranceM: number): Ring | null {
  const n = ring.length / 2;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  // The ring's first and last point are the same, so split it at its farthest point first.
  let far = 0;
  let farD = -1;
  for (let i = 1; i < n - 1; i++) {
    const d = Math.hypot(
      (ring[i * 2] - ring[0]) * M_PER_DEG_LON,
      (ring[i * 2 + 1] - ring[1]) * M_PER_DEG_LAT,
    );
    if (d > farD) [far, farD] = [i, d];
  }
  if (far > 0) {
    keep[far] = 1;
    stack[0] = [0, far];
    stack.push([far, n - 1]);
  }
  while (stack.length > 0) {
    const [a, b] = stack.pop() as [number, number];
    const ax = ring[a * 2] * M_PER_DEG_LON;
    const ay = ring[a * 2 + 1] * M_PER_DEG_LAT;
    const dx = ring[b * 2] * M_PER_DEG_LON - ax;
    const dy = ring[b * 2 + 1] * M_PER_DEG_LAT - ay;
    const len = Math.hypot(dx, dy) || 1;
    let best = -1;
    let bestD = toleranceM;
    for (let i = a + 1; i < b; i++) {
      const px = ring[i * 2] * M_PER_DEG_LON - ax;
      const py = ring[i * 2 + 1] * M_PER_DEG_LAT - ay;
      const d = Math.abs(px * dy - py * dx) / len;
      if (d > bestD) [best, bestD] = [i, d];
    }
    if (best < 0) continue;
    keep[best] = 1;
    stack.push([a, best], [best, b]);
  }
  const out: Ring = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(ring[i * 2], ring[i * 2 + 1]);
  return out.length >= 8 ? out : null;
}

/**
 * Closed rings from a multipolygon's member ways: ways joined end to end (either way round) until
 * they close. Open leftovers (members cut off by the extract's edge) are dropped.
 */
export function joinRings(ways: number[][]): number[][] {
  const left = ways.filter((w) => w.length >= 2).map((w) => [...w]);
  const rings: number[][] = [];
  while (left.length > 0) {
    const ring = left.pop() as number[];
    let isGrowing = true;
    while (ring[0] !== ring[ring.length - 1] && isGrowing) {
      isGrowing = false;
      const end = ring[ring.length - 1];
      for (let i = 0; i < left.length; i++) {
        const w = left[i];
        const piece = w[0] === end ? w : w[w.length - 1] === end ? w.toReversed() : null;
        if (!piece) continue;
        ring.push(...piece.slice(1));
        left.splice(i, 1);
        isGrowing = true;
        break;
      }
    }
    const isClosed = ring.length >= 4 && ring[0] === ring[ring.length - 1];
    if (isClosed) rings.push(ring);
  }
  return rings;
}

/** The ring's box: [minLon, minLat, maxLon, maxLat]. */
export function ringBox(ring: Ring): [number, number, number, number] {
  let minLon = Infinity,
    minLat = Infinity,
    maxLon = -Infinity,
    maxLat = -Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    minLon = Math.min(minLon, ring[i]);
    maxLon = Math.max(maxLon, ring[i]);
    minLat = Math.min(minLat, ring[i + 1]);
    maxLat = Math.max(maxLat, ring[i + 1]);
  }
  return [minLon, minLat, maxLon, maxLat];
}
