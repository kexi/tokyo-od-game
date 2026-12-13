import type RAPIER from "@dimforge/rapier3d-compat";
import { Scene, type BufferGeometry, type Mesh, type Texture } from "../src/gpu";
import type { MeshStandardNodeMaterial, WebGPURenderer } from "../src/gpu";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { Terrain } from "../src/world/terrain";
import { MOAT, SPAWN, chunkTiles, storeWith } from "./cityDem";

type TerrainMaterial = MeshStandardNodeMaterial & { terrainWaterMap: Texture };
type ChunkView = {
  mesh: Mesh<BufferGeometry, TerrainMaterial>;
  imageryZoom: number;
  water: { value: Texture };
  waterMask: Uint8Array | null;
};
type TerrainInside = {
  chunks: Map<string, ChunkView>;
  buildChunk(x: number, y: number, ring: number): Promise<void>;
  applyWater(chunk: ChunkView, version: number): void;
  loadImagery(chunk: ChunkView, zoom: number): Promise<void>;
};

afterEach(() => vi.unstubAllGlobals());

describe("terrain imagery and the water cut-out", () => {
  it("keeps the grey ground uncut until its photo arrives, then cuts and follows later water changes, without rebuilding the material", async () => {
    // The chunk asks for its photo once it is built: a canvas with no 2D context ends that at once.
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    const renderer = { getMaxAnisotropy: () => 8 } as unknown as WebGPURenderer;
    const terrain = new Terrain(
      new Scene(),
      {} as RAPIER.World,
      storeWith(chunkTiles(MOAT.x, MOAT.y)),
      renderer,
      new LocalFrame(SPAWN.lat, SPAWN.lon, 40),
    );
    const inside = terrain as unknown as TerrainInside;
    let data: Uint8Array = new Uint8Array(16).fill(255);
    terrain.setWater({ versionAt: () => 1, maskAt: () => ({ data, size: 4 }) });
    await inside.buildChunk(MOAT.x, MOAT.y, 0);
    const chunk = inside.chunks.get(`${MOAT.x}/${MOAT.y}`)!;
    const material = chunk.mesh.material;
    const dry = material.terrainWaterMap,
      placeholder = material.map,
      version = material.version;

    // Water known before the photo: kept on the chunk (the collider's cut), not cut out of the grey.
    inside.applyWater(chunk, 1);
    expect(chunk.waterMask).toBe(data);
    expect(material.terrainWaterMap).not.toBe(chunk.water.value);
    inside.applyWater(chunk, 2);
    expect(material.terrainWaterMap).toBe(dry);
    expect(material.map).toBe(placeholder);
    expect(material.color.getHex()).toBe(0x8a8f86);

    // The photo arrives (its tiles fail here, so it keeps the canvas' fill): the water is cut then.
    const ctx = { fillStyle: "", fillRect: () => undefined, drawImage: () => undefined };
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) });
    vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
    await inside.loadImagery(chunk, 16);
    expect(chunk.imageryZoom).toBe(16);
    expect(material.map).not.toBe(placeholder);
    expect(material.color.getHex()).toBe(0xffffff);
    expect(material.terrainWaterMap).toBe(chunk.water.value);

    // Later water follows on the photo.
    data = new Uint8Array(16);
    inside.applyWater(chunk, 3);
    expect(chunk.waterMask).toBe(data);
    expect(material.terrainWaterMap).toBe(chunk.water.value);

    // Values only: three's program for the chunk is never rebuilt for the photo or the water.
    expect(material.version).toBe(version);
    terrain.dispose();
  });
});
