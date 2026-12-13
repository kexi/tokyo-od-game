import type { Tile } from "3d-tiles-renderer/core";
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type Object3D,
} from "three";
import { estimateBytesUsed } from "three/addons/utils/BufferGeometryUtils.js";
import { describe, expect, it, vi } from "vitest";
import { BuildingFacadePlugin } from "../src/world/buildingFacadePlugin";
import { addFacadeAttribute } from "../src/world/facade";

/** Two buildings (ids 0 and 1) of a tile, its vertices a few metres apart. */
const geometry = () => {
  const g = new BufferGeometry();
  g.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([0, 0, 0, 1, 9, 0, 0, 3, 1, 5, 0, 5, 6, 20, 5, 5, 1, 6]), 3),
  );
  g.setAttribute("_batchid", new BufferAttribute(new Uint16Array([0, 0, 0, 1, 1, 1]), 1));
  return g;
};

/** A detached tile scene as the parser hands it over: its world matrix is the tileset's ECEF one. */
const tileScene = () => {
  const model = new Group();
  model.position.set(-3_959_000, 3_352_000, 3_697_000);
  const mesh = new Mesh(geometry(), new MeshStandardMaterial());
  model.add(mesh);
  return { model, mesh };
};

describe("near building tiles prepared before the loader shows them (BuildingFacadePlugin)", () => {
  it("puts the façade on only while the scene is prepared, so the loader counts the tile's bytes as before", async () => {
    const { model, mesh } = tileScene();
    const bytesBefore = estimateBytesUsed(mesh.geometry);
    let seen: BufferAttribute | undefined;
    const plugin = new BuildingFacadePlugin(undefined, async (scene: Object3D) => {
      const prepared = (scene.children[0] as Mesh).geometry.getAttribute("facade") as BufferAttribute;
      seen = prepared;
    });
    await plugin.processTileModel(model, {} as Tile);
    expect(seen).toBeInstanceOf(BufferAttribute);
    expect(mesh.geometry.hasAttribute("facade")).toBe(false);
    expect(estimateBytesUsed(mesh.geometry)).toBe(bytesBefore);

    const ecef = plugin.attach(mesh);
    expect(mesh.geometry.getAttribute("facade")).toBe(seen);
    // What the load-model handler computed before the move: the same ECEF vertices and façade values.
    model.updateMatrixWorld(true);
    const expected = new Float32Array(18);
    const v = new Vector3();
    const pos = mesh.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++)
      expected.set(v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).toArray(), i * 3);
    expect(Array.from(ecef)).toEqual(Array.from(expected));
    const reference = geometry();
    const ids = reference.getAttribute("_batchid");
    addFacadeAttribute(reference, expected, (i) => ids.getX(i));
    expect(Array.from(mesh.geometry.getAttribute("facade").array)).toEqual(
      Array.from(reference.getAttribute("facade").array),
    );
    expect(() => plugin.attach(mesh)).toThrow("before façade preparation finished");
    plugin.dispose();
  });

  it.each([false, true])(
    "awaits the scene's preparation before finishing the tile (disposed=%s)",
    async (disposed) => {
      let finish!: () => void;
      const ready = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const prepareScene = vi.fn(async (scene: Object3D) => {
        expect((scene.children[0] as Mesh).geometry.hasAttribute("facade")).toBe(true);
        await ready;
      });
      const plugin = new BuildingFacadePlugin(undefined, prepareScene);
      const { model, mesh } = tileScene();
      const releaseGeometry = vi.spyOn(mesh.geometry, "dispose"),
        releaseMaterial = vi.spyOn(mesh.material, "dispose");
      const pending = plugin.processTileModel(model, {} as Tile);
      const finished = vi.fn();
      void pending.then(finished, () => {});
      await vi.waitFor(() => expect(prepareScene).toHaveBeenCalledOnce());
      expect(finished).not.toHaveBeenCalled();
      if (disposed) plugin.dispose();
      expect(releaseGeometry).not.toHaveBeenCalled();
      expect(releaseMaterial).not.toHaveBeenCalled();
      finish();
      if (disposed) await expect(pending).rejects.toThrow("disposed");
      else await pending;
      expect(releaseGeometry).toHaveBeenCalledTimes(disposed ? 1 : 0);
      expect(releaseMaterial).toHaveBeenCalledTimes(disposed ? 1 : 0);
      plugin.dispose();
    },
  );

  it("abandons an evicted tile and releases its prepared GPU data after compilation finishes", async () => {
    let finish!: () => void, signal!: AbortSignal;
    const ready = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const prepareScene = vi.fn(async (_scene: Object3D, _tile: Tile, value: AbortSignal) => {
      signal = value;
      await ready;
    });
    const plugin = new BuildingFacadePlugin(undefined, prepareScene);
    const { model, mesh } = tileScene();
    const tile = {} as Tile;
    const releaseGeometry = vi.spyOn(mesh.geometry, "dispose"),
      releaseMaterial = vi.spyOn(mesh.material, "dispose");
    const pending = plugin.processTileModel(model, tile);
    await vi.waitFor(() => expect(prepareScene).toHaveBeenCalledOnce());
    plugin.disposeTile(tile);
    expect(signal.aborted).toBe(true);
    expect(releaseGeometry).not.toHaveBeenCalled();
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    finish();
    await rejected;
    expect(releaseGeometry).toHaveBeenCalledOnce();
    expect(releaseMaterial).toHaveBeenCalledOnce();
    plugin.dispose();
  });

  it("keeps a new request for the same tile cancellable when the old request finishes", async () => {
    const finishers: Array<() => void> = [];
    const prepareScene = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishers.push(resolve);
        }),
    );
    const plugin = new BuildingFacadePlugin(undefined, prepareScene);
    const tile = {} as Tile;
    const first = plugin.processTileModel(tileScene().model, tile);
    const firstRejected = expect(first).rejects.toMatchObject({ name: "AbortError" });
    // The façade is computed first (a worker, or inline slices): the scene's preparation follows.
    await vi.waitFor(() => expect(prepareScene).toHaveBeenCalledTimes(1));
    plugin.disposeTile(tile);
    const second = plugin.processTileModel(tileScene().model, tile);
    const secondRejected = expect(second).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(prepareScene).toHaveBeenCalledTimes(2));
    finishers[0]();
    await firstRejected;
    plugin.disposeTile(tile);
    finishers[1]();
    await secondRejected;
    plugin.dispose();
  });
});
