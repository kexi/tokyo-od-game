import RAPIER from "@dimforge/rapier3d-compat";
import type { Tile } from "3d-tiles-renderer/core";
import { beforeAll, describe, expect, it } from "vitest";
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PerspectiveCamera,
  Scene,
  Vector2,
  Vector3,
} from "../src/gpu";
import { LocalFrame } from "../src/geo/frame";
import { Buildings } from "../src/world/buildings";
import type { BuildingFacadePlugin } from "../src/world/buildingFacadePlugin";

/**
 * The landmarks' cut-outs as Buildings wires them (BuildingFootprints keeps each ring's box between
 * tiles). What this guarantees: a tile loaded after rings were added (addHiddenRings: the
 * expressway's cuts and portals) or after the frame moved (setFrame) is cut by the rings as they
 * are now, near and far, and a tile away from every ring is left whole. A box kept from before
 * either change would skip the tile (its vertices fall outside every stale box).
 */

beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.65, 139.751, 40);

/** The lon/lat ring of the local rectangle (x0, z0)–(x1, z1) in `frame`. */
function lonLatRing(x0: number, z0: number, x1: number, z1: number): Array<[number, number]> {
  return [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ].map(([x, z]) => {
    const g = frame.toGeodetic(new Vector3(x, 0, z));
    return [g.lon, g.lat];
  });
}

/** An LOD1 box in ECEF, as a tile hands it over: from local (x0, z0)–(x1, z1) of `frame`, y 0 to 20. */
function ecefBox(x0: number, z0: number, x1: number, z1: number): Group {
  const corners: Vector3[] = [];
  for (const y of [0, 20])
    for (const [x, z] of [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ])
      corners.push(new Vector3(x, y, z));
  // Relative to a centre on the mesh (as CESIUM_RTC does): ECEF in float32 alone is ~0.5 m coarse.
  const toEcef = frame.ecefToLocal.clone().invert();
  const centre = corners[0].clone().applyMatrix4(toEcef);
  const position = new Float32Array(
    corners.flatMap((v) => v.clone().applyMatrix4(toEcef).sub(centre).toArray()),
  );
  const quads = [
    [4, 5, 6, 7],
    [0, 1, 2, 3],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(position, 3));
  g.setAttribute("_batchid", new BufferAttribute(new Float32Array(8), 1));
  g.setIndex(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]));
  const mesh = new Mesh(g, new MeshBasicMaterial());
  mesh.position.copy(centre);
  const group = new Group();
  group.add(mesh);
  return group;
}

/** How many of the tile's triangles are collapsed onto their first vertex. */
function collapsed(tile: Group): number {
  const index = ((tile.children[0] as Mesh).geometry as BufferGeometry).getIndex()!;
  let n = 0;
  for (let t = 0; t < index.count / 3; t++) {
    const a = index.getX(t * 3);
    const isCollapsed = index.getX(t * 3 + 1) === a && index.getX(t * 3 + 2) === a;
    if (isCollapsed) n++;
  }
  return n;
}

type FarInternals = { farPending: Object3D[]; farScenes: Set<Object3D>; isFarCompiled: boolean };

function make() {
  const buildings = new Buildings(
    new Scene(),
    new RAPIER.World({ x: 0, y: -9.81, z: 0 }),
    new PerspectiveCamera(60, 1, 0.5, 40000),
    { getSize: (v: Vector2) => v.set(1280, 720) },
    frame,
  );
  const preparation = buildings.tiles.getPluginByName("BUILDING_FACADE_PLUGIN") as BuildingFacadePlugin;
  // As the renderer does: the façade preparation is awaited before load-model is dispatched.
  const loadNear = async (tile: Group) => {
    await preparation.processTileModel(tile, {} as Tile);
    buildings.tiles.dispatchEvent({ type: "load-model", scene: tile, tile: {}, url: "" } as never);
  };
  // The far skyline's preparation (prepareFarTiles), on a tile its load-model left pending.
  const loadFar = (tile: Group) => {
    const far = buildings as unknown as FarInternals & { prepareFarTiles(): void };
    far.isFarCompiled = true;
    far.farPending.push(tile);
    far.farScenes.add(tile);
    far.prepareFarTiles();
  };
  return { buildings, loadNear, loadFar };
}

describe("the landmarks' cut-outs of tiles loaded later (Buildings with BuildingFootprints)", () => {
  it("cuts a tile inside a ring added after the landmarks' (addHiddenRings), near and far, and leaves one outside", async () => {
    const { buildings, loadNear, loadFar } = make();
    buildings.hideFootprints([lonLatRing(-200, -200, -180, -180)], []);
    buildings.addHiddenRings([lonLatRing(-10, -10, 10, 10)]);
    const inside = ecefBox(-5, -5, 5, 5);
    const outside = ecefBox(30, 30, 40, 40);
    await loadNear(inside);
    await loadNear(outside);
    expect(collapsed(inside)).toBe(12);
    expect(collapsed(outside)).toBe(0);
    const farInside = ecefBox(-5, -5, 5, 5);
    const farOutside = ecefBox(30, 30, 40, 40);
    loadFar(farInside);
    loadFar(farOutside);
    expect(collapsed(farInside)).toBe(12);
    expect(collapsed(farOutside)).toBe(0);
  });

  it("cuts by the landmarks' and the added rings in a new frame (setFrame), near and far", async () => {
    const { buildings, loadNear, loadFar } = make();
    buildings.hideFootprints([lonLatRing(-60, -60, -40, -40)], []);
    buildings.addHiddenRings([lonLatRing(-10, -10, 10, 10)]);
    // 600 m east: the rings' local coordinates all move by about that much.
    const g = frame.toGeodetic(new Vector3(600, 0, 0));
    buildings.setFrame(new LocalFrame(g.lat, g.lon, 40));
    const landmark = ecefBox(-55, -55, -45, -45);
    const added = ecefBox(-5, -5, 5, 5);
    const outside = ecefBox(30, 30, 40, 40);
    await loadNear(landmark);
    await loadNear(added);
    await loadNear(outside);
    expect(collapsed(landmark)).toBe(12);
    expect(collapsed(added)).toBe(12);
    expect(collapsed(outside)).toBe(0);
    const farAdded = ecefBox(-5, -5, 5, 5);
    const farOutside = ecefBox(30, 30, 40, 40);
    loadFar(farAdded);
    loadFar(farOutside);
    expect(collapsed(farAdded)).toBe(12);
    expect(collapsed(farOutside)).toBe(0);
  });
});
