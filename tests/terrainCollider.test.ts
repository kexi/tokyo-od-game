import RAPIER from "@dimforge/rapier3d-compat";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TERRAIN_SEGMENTS, TERRAIN_ZOOM } from "../src/config";
import { LocalFrame } from "../src/geo/frame";
import { tileXToLon, tileYToLat } from "../src/geo/tiles";
import { Scene, type WebGPURenderer } from "../src/gpu";
import { Terrain } from "../src/world/terrain";
import { COLLIDER_SQUARE } from "../src/world/terrainCut";
import { MOAT, SPAWN, chunkTiles, storeWith } from "./cityDem";

type ChunkView = {
  squares: Array<{ collider: RAPIER.Collider | null } | null>;
  colliderWork: Generator<void> | null;
};
type TerrainInside = {
  chunks: Map<string, ChunkView>;
  buildChunk(x: number, y: number, ring: number): Promise<void>;
  applyWater(chunk: ChunkView, version: number): void;
  colliderSteps(chunk: ChunkView): Generator<void>;
};

const SIZE = 64;
const SQUARES = TERRAIN_SEGMENTS / COLLIDER_SQUARE;
let world: RAPIER.World;

beforeAll(() => RAPIER.init());
beforeEach(() => {
  world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  // The chunk asks for its photo once it is built: a canvas with no 2D context ends that at once.
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
});
afterEach(() => {
  world.free();
  vi.unstubAllGlobals();
});

async function built() {
  const frame = new LocalFrame(SPAWN.lat, SPAWN.lon, 40);
  const renderer = { getMaxAnisotropy: () => 8 } as unknown as WebGPURenderer;
  const terrain = new Terrain(new Scene(), world, storeWith(chunkTiles(MOAT.x, MOAT.y)), renderer, frame);
  const water = { data: new Uint8Array(SIZE * SIZE), version: 1 };
  terrain.setWater({ versionAt: () => water.version, maskAt: () => ({ data: water.data, size: SIZE }) });
  const inside = terrain as unknown as TerrainInside;
  await inside.buildChunk(MOAT.x, MOAT.y, 0);
  const chunk = inside.chunks.get(`${MOAT.x}/${MOAT.y}`)!;
  chunk.colliderWork = inside.colliderSteps(chunk);
  /** The drawn ground's height over the collider's, at a point of the chunk (0–1 across it). */
  const gap = (u: number, v: number, at = frame) => {
    const p = at.toLocal(tileYToLat(MOAT.y + v, TERRAIN_ZOOM), tileXToLon(MOAT.x + u, TERRAIN_ZOOM), 40);
    world.step();
    const ray = new RAPIER.Ray({ x: p.x, y: p.y + 200, z: p.z }, { x: 0, y: -1, z: 0 });
    const hit = world.castRay(ray, 400, true);
    if (!hit) return null;
    return terrain.surfaceAt(p.x, p.z)! - (p.y + 200 - hit.timeOfImpact);
  };
  const lat = tileYToLat(MOAT.y + 0.5, TERRAIN_ZOOM);
  const lon = tileXToLon(MOAT.x + 0.5, TERRAIN_ZOOM);
  const hasCollider = () => terrain.hasColliderAt(lat, lon);
  return { terrain, inside, chunk, water, gap, hasCollider };
}

const finish = (chunk: ChunkView) => {
  for (const _ of chunk.colliderWork!) {
    /* to the end of the pass */
  }
  chunk.colliderWork = null;
};
const collidersOf = (chunk: ChunkView) => chunk.squares.map((square) => square?.collider ?? null);

describe("地形の当たり（升目ごと）", () => {
  it("stands on the drawn ground once every square is built, and not before", async () => {
    const { chunk, gap, hasCollider } = await built();
    for (let n = 0; n < SQUARES ** 2; n++) {
      expect(hasCollider()).toBe(false);
      chunk.colliderWork!.next();
    }
    expect(hasCollider()).toBe(true);
    expect(world.colliders.len()).toBe(SQUARES ** 2);
    for (const [u, v] of [
      [0.03, 0.04],
      [0.251, 0.49],
      [0.6, 0.37],
      [0.97, 0.96],
    ])
      expect(Math.abs(gap(u, v)!), `${u}, ${v}`).toBeLessThan(0.002);
  });

  it("replaces only the squares new water reaches, and keeps the ground whole meanwhile", async () => {
    const { inside, chunk, water, gap, hasCollider } = await built();
    finish(chunk);
    const before = collidersOf(chunk);

    // Water known afresh with nothing new in it, as when a dry tile comes in.
    inside.applyWater(chunk, 2);
    finish(chunk);
    expect(collidersOf(chunk).every((c, n) => c === before[n])).toBe(true);

    // A pond within the first square (its northwest eighth of the chunk).
    water.data = water.data.slice();
    for (let j = 0; j < SIZE / 8; j++) water.data.fill(255, j * SIZE, j * SIZE + SIZE / 8);
    inside.applyWater(chunk, 3);
    expect(gap(0.05, 0.05)).not.toBeNull();
    expect(hasCollider()).toBe(true);
    finish(chunk);
    const after = collidersOf(chunk);
    expect(after.flatMap((c, n) => (c === before[n] ? [] : [n]))).toEqual([0]);
    expect(world.colliders.len()).toBe(SQUARES ** 2);
    expect(gap(0.05, 0.05)).toBeNull();
    expect(gap(0.2, 0.2)).not.toBeNull();
  });

  it("goes on with a half-built chunk after a re-anchor, old squares and new in the same place", async () => {
    const { terrain, chunk, gap, hasCollider } = await built();
    for (let n = 0; n < 5; n++) chunk.colliderWork!.next();
    const next = new LocalFrame(SPAWN.lat + 0.004, SPAWN.lon - 0.005, 40);
    terrain.setFrame(next);
    finish(chunk);
    expect(hasCollider()).toBe(true);
    for (const [u, v] of [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.4, 0.4],
      [0.9, 0.9],
    ])
      expect(Math.abs(gap(u, v, next)!), `${u}, ${v}`).toBeLessThan(0.01);
  });
});
