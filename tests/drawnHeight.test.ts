import type RAPIER from "@dimforge/rapier3d-compat";
import { Scene } from "../src/gpu";
import type { WebGPURenderer } from "../src/gpu";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TERRAIN_SEGMENTS, TERRAIN_ZOOM } from "../src/config";
import { LocalFrame } from "../src/geo/frame";
import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../src/geo/tiles";
import type { DemStore } from "../src/world/dem";
import { Terrain } from "../src/world/terrain";
import {
  drawnEllipsoidalAt,
  drawnGroundY,
  drawnHeightAt,
  meshHeightAt,
  type DemSampler,
} from "../src/world/terrainSurface";
import { FAR, LEANING_GEOID, MOAT, SPAWN, chunkTiles, storeWith } from "./cityDem";

const S = TERRAIN_SEGMENTS;

/** main's meshHeightAt before drawnHeightAt (origin/main b76e26c), the formula it must still give. */
function meshHeightBefore(dem: DemSampler, lat: number, lon: number): number {
  const gi = lonToTileX(lon, TERRAIN_ZOOM) * S;
  const gj = latToTileY(lat, TERRAIN_ZOOM) * S;
  const i0 = Math.floor(gi);
  const j0 = Math.floor(gj);
  const u = gi - i0;
  const v = gj - j0;
  const h = (i: number, j: number) => dem.sampleGlobal((i / S) * 256, (j / S) * 256);
  const isNearA = u + v <= 1;
  if (isNearA) {
    const a = h(i0, j0);
    return a + u * (h(i0 + 1, j0) - a) + v * (h(i0, j0 + 1) - a);
  }
  const d = h(i0 + 1, j0 + 1);
  return d + (1 - u) * (h(i0, j0 + 1) - d) + (1 - v) * (h(i0 + 1, j0) - d);
}

/**
 * The expressway decks' terrainAt before PR 2 of ground-unify (terrainSurface.ts meshOf over
 * DemStore.heightAt, origin/main 055c8b9): the DEM's bilinear ellipsoidal height read at the grid's
 * vertices by latitude and longitude, joined by the same triangles.
 */
function meshOfBefore(dem: DemStore): (lat: number, lon: number) => number | null {
  return (lat, lon) => {
    const gi = lonToTileX(lon, TERRAIN_ZOOM) * S;
    const gj = latToTileY(lat, TERRAIN_ZOOM) * S;
    const i0 = Math.floor(gi);
    const j0 = Math.floor(gj);
    const u = gi - i0;
    const v = gj - j0;
    const h = (i: number, j: number) =>
      dem.heightAt(tileYToLat(j / S, TERRAIN_ZOOM), tileXToLon(i / S, TERRAIN_ZOOM));
    const isNearA = u + v <= 1;
    const corner = isNearA
      ? [h(i0, j0), h(i0 + 1, j0), h(i0, j0 + 1)]
      : [h(i0 + 1, j0 + 1), h(i0, j0 + 1), h(i0 + 1, j0)];
    if (corner.some((c) => c === null)) return null;
    const [a, b, c] = corner as number[];
    return isNearA ? a + u * (b - a) + v * (c - a) : a + (1 - u) * (b - a) + (1 - v) * (c - a);
  };
}

/** Points over a rectangle of z15 tile coordinates: a scatter, and lines along the tile edges inside it. */
function pointsIn(x0: number, y0: number, x1: number, y1: number): Array<{ lat: number; lon: number }> {
  const out: Array<{ lat: number; lon: number }> = [];
  for (let k = 0; k < 600; k++) {
    const fx = x0 + (x1 - x0) * ((k * 0.618034) % 1);
    const fy = y0 + (y1 - y0) * ((k * 0.414214 + 0.13) % 1);
    out.push({ lat: tileYToLat(fy, TERRAIN_ZOOM), lon: tileXToLon(fx, TERRAIN_ZOOM) });
  }
  for (let k = 1; k < 200; k++) {
    const t = k / 200;
    // On the tiles' shared edges, and a hair either side of them.
    for (const e of [-1e-7, 0, 1e-7]) {
      for (let tx = Math.floor(x0) + 1; tx < x1; tx++)
        out.push({
          lat: tileYToLat(y0 + (y1 - y0) * t, TERRAIN_ZOOM),
          lon: tileXToLon(tx + e, TERRAIN_ZOOM),
        });
      for (let ty = Math.floor(y0) + 1; ty < y1; ty++)
        out.push({
          lat: tileYToLat(ty + e, TERRAIN_ZOOM),
          lon: tileXToLon(x0 + (x1 - x0) * t, TERRAIN_ZOOM),
        });
    }
  }
  return out;
}

/** The real terrain with the chunks (x, y) built from the store, as the game builds them. */
async function terrainWith(dem: DemStore, frame: LocalFrame, chunks: Array<{ x: number; y: number }>) {
  // The chunk asks for its photo once it is built: a canvas with no 2D context ends that at once.
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
  const terrain = new Terrain(new Scene(), {} as RAPIER.World, dem, {} as WebGPURenderer, frame);
  const build = terrain as unknown as { buildChunk(x: number, y: number, ring: number): Promise<void> };
  for (const c of chunks) await build.buildChunk(c.x, c.y, 0);
  return terrain;
}

afterEach(() => vi.unstubAllGlobals());

/** The point (i, j) grid steps into the moat tile (i, j = S on its east and south edges). */
const moatAt = (i: number, j: number) => ({
  lat: tileYToLat(MOAT.y + j / S, TERRAIN_ZOOM),
  lon: tileXToLon(MOAT.x + i / S, TERRAIN_ZOOM),
});

describe("the drawn ground (drawnHeightAt)", () => {
  it("reads at each vertex of a chunk the very pixel the chunk's mesh is built on, edges included", () => {
    const dem = storeWith(chunkTiles(MOAT.x, MOAT.y));
    for (let j = 0; j <= S; j++) {
      for (let i = 0; i <= S; i++) {
        // The read for vertex (i, j): terrainData.ts terrainSteps samples the tiles as sampleGlobal does
        // (tests/terrainWorker.test.ts holds the two to the same values).
        const built = dem.sampleGlobal((MOAT.x + i / S) * 256, (MOAT.y + j / S) * 256);
        expect(dem.vertex(MOAT.x * S + i, MOAT.y * S + j)).toBe(built);
      }
    }
  });

  it("gives the pixel's own height at a grid point", () => {
    const dem = storeWith(chunkTiles(MOAT.x, MOAT.y));
    for (const [i, j] of [
      [0, 0],
      [17, 3],
      [S - 1, S - 1],
      [S, 12],
      [5, S],
    ]) {
      const lat = tileYToLat(MOAT.y + j / S, TERRAIN_ZOOM);
      const lon = tileXToLon(MOAT.x + i / S, TERRAIN_ZOOM);
      const pixel = dem.sampleGlobal((MOAT.x + i / S) * 256, (MOAT.y + j / S) * 256);
      expect(drawnHeightAt(dem, lat, lon)).toBeCloseTo(pixel, 7);
    }
  });

  it("gives what meshHeightAt gave before it, at scattered points and across tile edges", () => {
    const dem = storeWith([
      ...chunkTiles(MOAT.x, MOAT.y),
      { x: MOAT.x + 2, y: MOAT.y },
      { x: MOAT.x + 2, y: MOAT.y + 1 },
    ]);
    const points = pointsIn(MOAT.x, MOAT.y, MOAT.x + 2, MOAT.y + 1);
    expect(points.length).toBeGreaterThan(1000);
    for (const p of points) {
      const before = meshHeightBefore(dem, p.lat, p.lon);
      expect(drawnHeightAt(dem, p.lat, p.lon)).toBe(before);
      // The wrap the water's walls and the expressway's probe read (a sampler, no "not loaded").
      expect(meshHeightAt(dem, p.lat, p.lon)).toBe(before);
    }
  });

  describe("is null when a tile of any of the triangle's three vertices is missing, never a 0 mixed in", () => {
    // The tile's south-east cell (S − 1, S − 1): its corners a = (S − 1, S − 1), b = (S, S − 1),
    // c = (S − 1, S) and d = (S, S) are pixels of four tiles (own, east, south, south-east). The corner-a triangle
    // reads a, b, c; the corner-d triangle reads d, c, b. One tile missing at a time.
    const sideA = moatAt(S - 0.8, S - 0.7);
    const sideD = moatAt(S - 0.2, S - 0.3);
    const tiles = {
      own: MOAT,
      east: { x: MOAT.x + 1, y: MOAT.y },
      south: { x: MOAT.x, y: MOAT.y + 1 },
      southEast: { x: MOAT.x + 1, y: MOAT.y + 1 },
    };
    const without = (missing: keyof typeof tiles) =>
      storeWith(Object.entries(tiles).flatMap(([name, t]) => (name === missing ? [] : [t])));
    const cases: Array<{ side: "a" | "d"; missing: keyof typeof tiles; isNull: boolean }> = [
      { side: "a", missing: "own", isNull: true },
      { side: "a", missing: "east", isNull: true },
      { side: "a", missing: "south", isNull: true },
      // The corner-a triangle does not read d.
      { side: "a", missing: "southEast", isNull: false },
      // The corner-d triangle does not read a: the tile's own pixels are not needed there.
      { side: "d", missing: "own", isNull: false },
      { side: "d", missing: "east", isNull: true },
      { side: "d", missing: "south", isNull: true },
      { side: "d", missing: "southEast", isNull: true },
    ];
    it.each(cases)("the corner-$side triangle without the $missing tile: null $isNull", (c) => {
      const p = c.side === "a" ? sideA : sideD;
      const got = drawnHeightAt(without(c.missing), p.lat, p.lon);
      if (c.isNull) {
        expect(got).toBeNull();
        return;
      }
      // The three tiles it reads are there: the height of the full set, not one pulled to a 0.
      const full = drawnHeightAt(storeWith(Object.values(tiles)), p.lat, p.lon);
      expect(got).toBe(full);
    });

    it("leaves the sampler's wrap (meshHeightAt) pulled towards the 0 a missing tile reads as", () => {
      const p = moatAt(S - 0.7, 20.2);
      // The east column's corner-a triangle: vertex i = S is pixel 0 of the east tile.
      expect(drawnHeightAt(storeWith([MOAT]), p.lat, p.lon)).toBeNull();
      expect(meshHeightAt(storeWith([MOAT]), p.lat, p.lon)).not.toBeCloseTo(
        drawnHeightAt(storeWith(chunkTiles(MOAT.x, MOAT.y)), p.lat, p.lon)!,
        1,
      );
    });
  });
});

describe("the drawn ground's ellipsoidal height (drawnEllipsoidalAt), what the expressway decks and the views read", () => {
  it("is drawnHeightAt with the geoid at the point added, and null where drawnHeightAt is", () => {
    const dem = storeWith([MOAT], LEANING_GEOID);
    const inside = moatAt(20.3, 30.6);
    const orthometric = drawnHeightAt(dem, inside.lat, inside.lon)!;
    expect(drawnEllipsoidalAt(dem, inside.lat, inside.lon)).toBe(
      dem.ellipsoidal(inside.lat, inside.lon, orthometric),
    );
    // The east column reads the east tile, which is not loaded.
    const edge = moatAt(S - 0.7, 20.2);
    expect(drawnEllipsoidalAt(dem, edge.lat, edge.lon)).toBeNull();
  });

  it("is the surface the decks read before (meshOf over heightAt) within 1 mm, by whole vertices and one geoid", () => {
    // A leaning geoid: meshOf added it at each vertex, this at the point; linear, so they agree.
    const dem = storeWith(chunkTiles(MOAT.x, MOAT.y), LEANING_GEOID);
    const before = meshOfBefore(dem);
    let worst = 0;
    let compared = 0;
    for (const p of pointsIn(MOAT.x + 0.001, MOAT.y + 0.001, MOAT.x + 1.98, MOAT.y + 1.98)) {
      const now = drawnEllipsoidalAt(dem, p.lat, p.lon);
      const was = before(p.lat, p.lon);
      if (now === null || was === null) continue;
      worst = Math.max(worst, Math.abs(now - was));
      compared++;
    }
    expect(compared).toBeGreaterThan(500);
    expect(worst).toBeLessThan(0.001);
  });
});

describe("the ground everything stands on (drawnGroundY)", () => {
  it("is the height of the chunks' triangles as the terrain builds and reads them, within 1 cm", async () => {
    const frame = new LocalFrame(SPAWN.lat, SPAWN.lon, 40);
    for (const chunk of [MOAT, FAR]) {
      const chunks = [chunk, { x: chunk.x + 1, y: chunk.y }];
      // The mesh adds the geoid at each vertex; a leaning one shows a height that takes it elsewhere.
      const dem = storeWith(
        [...chunkTiles(chunk.x, chunk.y), ...chunkTiles(chunk.x + 1, chunk.y)],
        LEANING_GEOID,
      );
      const terrain = await terrainWith(dem, frame, chunks);
      let worst = 0;
      let compared = 0;
      let cracks = 0;
      // Keep off the outer edges of the pair: surfaceAt covers the built chunks only.
      const points = pointsIn(chunk.x + 0.001, chunk.y + 0.001, chunk.x + 1.999, chunk.y + 0.999);
      for (const p of points) {
        const local = frame.toLocal(p.lat, p.lon, 40);
        const y = drawnGroundY(dem, frame, local.x, local.z);
        expect(y).not.toBeNull();
        const drawn = terrain.surfaceAt(local.x, local.z);
        // A hair on the chunks' shared edge can fall between their float32 vertices (the game then
        // falls back to groundY): no triangle to compare with.
        if (drawn === null) {
          cracks++;
          continue;
        }
        worst = Math.max(worst, Math.abs(y! - drawn));
        compared++;
      }
      expect(compared).toBeGreaterThan(1000);
      expect(cracks).toBeLessThan(points.length * 0.01);
      // 5 mm held on the 15.5 m grid (worst 0.7 mm); the 7.7 m grid's steeper facets turn the same
      // sub-centimetre slip between the two reads' placing of a point into more height (MOAT
      // 1.7 mm, FAR, kilometres from the frame's origin, 5.0 mm), so 1 cm.
      expect(worst).toBeLessThan(0.01);
    }
  });

  it("is null where the drawn ground's tiles are not loaded", () => {
    const frame = new LocalFrame(SPAWN.lat, SPAWN.lon, 40);
    const dem = storeWith(chunkTiles(MOAT.x, MOAT.y), LEANING_GEOID);
    const loaded = frame.toLocal(
      tileYToLat(MOAT.y + 0.5, TERRAIN_ZOOM),
      tileXToLon(MOAT.x + 0.5, TERRAIN_ZOOM),
      40,
    );
    const away = frame.toLocal(
      tileYToLat(MOAT.y + 0.5, TERRAIN_ZOOM),
      tileXToLon(MOAT.x - 0.5, TERRAIN_ZOOM),
      40,
    );
    expect(drawnGroundY(dem, frame, loaded.x, loaded.z)).not.toBeNull();
    expect(drawnGroundY(dem, frame, away.x, away.z)).toBeNull();
  });
});
