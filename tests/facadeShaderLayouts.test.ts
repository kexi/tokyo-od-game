import { BufferGeometry, Group, Mesh, PerspectiveCamera, Scene, type Material } from "../src/gpu";
import { describe, expect, it, vi } from "vitest";
import { FacadeShaderLayouts, STAND_IN_NAME } from "../src/world/facadeShaderLayouts";

/**
 * A geometry's vertex layout as the engine's pipelines see it: each attribute's name and width,
 * sorted, then the index. Every attribute is uploaded as 32-bit floats (src/gpu/vertices.ts), so
 * the batch ids' array types (Uint16 or Float32), which three's keys told apart, do not count here.
 */
async function geometryKey(geometry: BufferGeometry): Promise<string> {
  const names = Object.keys(geometry.attributes).toSorted();
  const attributes = names.map((name) => `${name},${geometry.attributes[name].itemSize},`).join("");
  return attributes + (geometry.index ? "index," : "");
}

/**
 * The near tiles' layouts at 東京駅 and after warps to 吾妻橋 and back (scripts/qa/facade-layouts.ts,
 * 2026-12-08 on 56e58ea6, and again on 92421063 and 7c8acaa8 on 2026-12-09).
 */
const LIVE_TILE_KEYS = [
  // Float32 and Uint16 batch ids (three's "_batchid,4,1," and "_batchid,2,1,").
  "_batchid,1,facade,2,normal,3,position,3,index,",
  "_batchid,1,facade,2,normal,3,position,3,index,",
  "_feature_id_0,1,facade,2,normal,3,position,3,index,",
];

describe("the near façade's shaders kept for the tiles' vertex layouts", () => {
  it("builds one mesh a live tile layout outside the scene, frees its vertices and keeps its material", async () => {
    const scene = new Scene(),
      camera = new PerspectiveCamera();
    const geometryDisposed: unknown[] = [],
      materialDisposed: unknown[] = [];
    const keys: string[] = [];
    const compileAsync = vi.fn(async (group: Group, view: unknown, target: unknown) => {
      expect(view).toBe(camera);
      expect(target).toBe(scene);
      expect(group.parent).toBe(null);
      for (const child of group.children) {
        const mesh = child as Mesh;
        keys.push(await geometryKey(mesh.geometry));
        expect(mesh.name).toBe(STAND_IN_NAME);
        expect(mesh.receiveShadow).toBe(true);
        expect(mesh.frustumCulled).toBe(false);
        expect(mesh.geometry.getAttribute("position").count).toBe(3);
        geometryDisposed.push(vi.spyOn(mesh.geometry, "dispose"));
        materialDisposed.push(vi.spyOn(mesh.material as never, "dispose"));
      }
    });
    const layouts = new FacadeShaderLayouts(camera, scene, { compileAsync });
    await layouts.prepare();
    await layouts.prepare();
    expect(compileAsync).toHaveBeenCalledOnce();
    expect(keys.toSorted()).toEqual(LIVE_TILE_KEYS.toSorted());
    for (const dispose of geometryDisposed) expect(dispose).toHaveBeenCalledOnce();
    for (const dispose of materialDisposed) expect(dispose).not.toHaveBeenCalled();
    layouts.dispose();
    for (const dispose of materialDisposed) expect(dispose).toHaveBeenCalledOnce();
    expect(scene.children).toHaveLength(0);
  });

  it("builds again once a material changed (a 夜の窓 change), and again while one changes during the build", async () => {
    const meshes: Mesh[] = [];
    let bumpDuringBuild = false;
    const compileAsync = vi.fn(async (group: Group) => {
      meshes.splice(0, meshes.length, ...(group.children as Mesh[]));
      if (!bumpDuringBuild) return;
      bumpDuringBuild = false;
      (meshes[0].material as Material).needsUpdate = true;
    });
    const layouts = new FacadeShaderLayouts(new PerspectiveCamera(), new Scene(), { compileAsync });
    await layouts.prepare();
    expect(compileAsync).toHaveBeenCalledTimes(1);
    (meshes[1].material as Material).needsUpdate = true;
    bumpDuringBuild = true;
    await layouts.prepare();
    expect(compileAsync).toHaveBeenCalledTimes(3);
    await layouts.prepare();
    expect(compileAsync).toHaveBeenCalledTimes(3);
    layouts.dispose();
  });

  it("builds again when asked to whatever the materials (the scene's part of three's key may have changed)", async () => {
    const compileAsync = vi.fn(async () => {});
    const layouts = new FacadeShaderLayouts(new PerspectiveCamera(), new Scene(), { compileAsync });
    await layouts.prepare();
    await layouts.prepare();
    expect(compileAsync).toHaveBeenCalledTimes(1);
    await layouts.prepare(true);
    expect(compileAsync).toHaveBeenCalledTimes(2);
    layouts.dispose();
    await layouts.prepare(true);
    expect(compileAsync).toHaveBeenCalledTimes(2);
  });

  it("shares a build still running and frees the materials after a dispose during it", async () => {
    const scene = new Scene(),
      camera = new PerspectiveCamera();
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const disposals: unknown[] = [];
    const compileAsync = vi.fn((group: Group) => {
      for (const mesh of group.children as Mesh[])
        disposals.push(vi.spyOn(mesh.material as never, "dispose"));
      return held;
    });
    const layouts = new FacadeShaderLayouts(camera, scene, { compileAsync });
    const first = layouts.prepare(),
      second = layouts.prepare();
    expect(compileAsync).toHaveBeenCalledOnce();
    layouts.dispose();
    for (const dispose of disposals) expect(dispose).not.toHaveBeenCalled();
    release?.();
    await Promise.all([first, second]);
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledOnce();
    await layouts.prepare();
    expect(compileAsync).toHaveBeenCalledOnce();
  });

  it("does not count a failed build as built, so the next call tries again", async () => {
    const compileAsync = vi.fn(async () => {});
    compileAsync.mockRejectedValueOnce(new Error("compile failed"));
    const layouts = new FacadeShaderLayouts(new PerspectiveCamera(), new Scene(), { compileAsync });
    await expect(layouts.prepare()).rejects.toThrow("compile failed");
    await layouts.prepare();
    expect(compileAsync).toHaveBeenCalledTimes(2);
    layouts.dispose();
  });
});
