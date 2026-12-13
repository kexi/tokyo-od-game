import type RAPIER from "@dimforge/rapier3d-compat";
import type { Tile, Tileset } from "3d-tiles-renderer/core";
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  type Object3D,
  type Vector2,
} from "../src/gpu";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GRAPHICS } from "../src/device";
import { LocalFrame } from "../src/geo/frame";
import { recentLogs } from "../src/log";
import { Buildings } from "../src/world/buildings";
import type { BuildingFacadePlugin } from "../src/world/buildingFacadePlugin";
import { STAND_IN_NAME } from "../src/world/facadeShaderLayouts";

type Compile = (object: Object3D, camera: unknown, target?: unknown) => Promise<unknown>;

/** A near town on a renderer that only compiles (the stand-ins' and the tiles' preparations). */
function town(compileAsync: Compile) {
  const scene = new Scene();
  const buildings = new Buildings(
    scene,
    {} as RAPIER.World,
    new PerspectiveCamera(),
    { getSize: (target: Vector2) => target.set(800, 600), compileAsync },
    new LocalFrame(35.681236, 139.767125, 0),
  );
  return { scene, buildings };
}

/** What was compiled, in order: "stand-ins" for the stand-ins' group, else the tile's model. */
function compiled(compileAsync: ReturnType<typeof vi.fn<Compile>>, models: Object3D[]): string[] {
  return compileAsync.mock.calls.map(([object]) => {
    const isStandIns = object.children.length > 0 && object.children.every((o) => o.name === STAND_IN_NAME);
    return isStandIns ? "stand-ins" : `tile ${models.indexOf(object)}`;
  });
}

/**
 * A tile with one mesh loaded into the town as the renderer does: the preparation awaited (façade,
 * material, shaders), then load-model. Returns the model and what dispose-model needs.
 */
async function load(buildings: Buildings, url: string) {
  const model = new Group();
  model.add(new Mesh(new BoxGeometry(10, 20, 10), new MeshStandardMaterial()));
  const tile = { engineData: { scene: model }, content: { uri: url } } as unknown as Tile;
  const preparation = buildings.tiles.getPluginByName("BUILDING_FACADE_PLUGIN") as BuildingFacadePlugin;
  await preparation.processTileModel(model, tile);
  buildings.tiles.dispatchEvent({ type: "load-model", scene: model, tile, url });
  return { model, disposal: { type: "dispose-model" as const, scene: model, tile } };
}

/** After the promises the dispatched events started. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The near town builds the façade's stand-ins (facadeShaderLayouts.ts) when its tileset arrives,
 * before any tile; each tile's preparation asks for them first and builds them again only after a
 * 夜の窓 change; the loading screen's precompile builds them again for the scene of that moment;
 * and a failed build is logged, never thrown at the loading screen or the tile.
 */
describe("the near town's façade stand-ins", () => {
  const settings = GRAPHICS.settings;
  beforeEach(() => {
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn(() => 0),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    recentLogs.clear();
  });
  afterEach(() => {
    GRAPHICS.set(settings);
    vi.unstubAllGlobals();
  });

  it("builds the stand-ins when the tileset arrives, then before a tile only after a 夜の窓 change, and again in the precompile", async () => {
    GRAPHICS.set({ ...settings, windows: "flat" });
    const compileAsync = vi.fn<Compile>(async () => {});
    const { scene, buildings } = town(compileAsync);
    const loaded: Array<Awaited<ReturnType<typeof load>>> = [];
    const models = () => loaded.map((l) => l.model);
    try {
      // Not at construction: the scene's environment, in three's key, comes with the first frames.
      expect(compileAsync).not.toHaveBeenCalled();
      buildings.tiles.dispatchEvent({ type: "load-tileset", tileset: {} as Tileset, url: "tileset.json" });
      await settle();
      expect(compiled(compileAsync, models())).toEqual(["stand-ins"]);
      const [group, , target] = compileAsync.mock.calls[0];
      expect(target).toBe(scene);
      expect(group.parent).toBe(null);
      expect(group.children).toHaveLength(3);
      loaded.push(await load(buildings, "a.b3dm"));
      expect(compiled(compileAsync, models())).toEqual(["stand-ins", "tile 0"]);
      // 夜の窓 changed: the next tile's preparation builds the stand-ins again, before the tile.
      GRAPHICS.set({ ...settings, windows: "rooms" });
      loaded.push(await load(buildings, "b.b3dm"));
      expect(compiled(compileAsync, models())).toEqual(["stand-ins", "tile 0", "stand-ins", "tile 1"]);
      await buildings.precompile();
      expect(compiled(compileAsync, models()).at(-1)).toBe("stand-ins");
      expect(compileAsync).toHaveBeenCalledTimes(5);
    } finally {
      for (const { disposal } of loaded) buildings.tiles.dispatchEvent(disposal);
      buildings.tiles.dispose();
    }
  });

  it("runs the stand-ins' build and a tile's one after the other, never side by side", async () => {
    let running = 0;
    let overlapped = false;
    const compileAsync = vi.fn<Compile>(async () => {
      running++;
      overlapped ||= running > 1;
      await settle();
      running--;
    });
    const { buildings } = town(compileAsync);
    const loaded: Array<Awaited<ReturnType<typeof load>>> = [];
    try {
      buildings.tiles.dispatchEvent({ type: "load-tileset", tileset: {} as Tileset, url: "tileset.json" });
      const tiles = Promise.all([load(buildings, "a.b3dm"), load(buildings, "b.b3dm")]);
      const precompile = buildings.precompile();
      loaded.push(...(await tiles));
      await precompile;
      expect(compileAsync.mock.calls.length).toBeGreaterThanOrEqual(4);
      expect(overlapped).toBe(false);
    } finally {
      for (const { disposal } of loaded) buildings.tiles.dispatchEvent(disposal);
      buildings.tiles.dispose();
    }
  });

  it("logs a failed build instead of rejecting, and builds again before the next tile", async () => {
    const compileAsync = vi.fn<Compile>(async () => {});
    compileAsync.mockRejectedValueOnce(new Error("compile failed"));
    const { buildings } = town(compileAsync);
    const loaded: Array<Awaited<ReturnType<typeof load>>> = [];
    try {
      await expect(buildings.precompile()).resolves.toBeUndefined();
      const failed = recentLogs.query({ event: "facade_layouts_failed" });
      expect(failed).toHaveLength(1);
      expect(failed[0].error).toContain("compile failed");
      loaded.push(await load(buildings, "a.b3dm"));
      expect(compiled(compileAsync, [loaded[0].model])).toEqual(["stand-ins", "stand-ins", "tile 0"]);
      expect(recentLogs.query({ event: "building_shader_failed" })).toHaveLength(0);
    } finally {
      for (const { disposal } of loaded) buildings.tiles.dispatchEvent(disposal);
      buildings.tiles.dispose();
    }
  });
});
