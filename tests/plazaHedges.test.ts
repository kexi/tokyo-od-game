import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import RAPIER from "@dimforge/rapier3d-compat";
import { expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { Vector3, InstancedMesh, Scene, PerspectiveCamera, Matrix4 } from "../src/gpu";
import { GLTFLoader } from "../src/gpu/gltf";
import { decodeDraco, type DracoModule } from "../src/gpu/decodeDraco";
import { FrameWork } from "../src/game/frameWork";
import { GRAPHICS } from "../src/device";
import { type LanduseRow } from "../src/world/landuseData";
import { PlazaFileSchema, ringDistance } from "../src/world/stationPlazaAreas";
import { HEDGE_RADIUS, hedgeGround, planHedges, plazaBeds, type PlazaBed } from "../src/world/plazaHedges";
import { StreetTrees, type StreetTreeDeps } from "../src/world/streetTrees";
import { SWAY } from "../src/world/streetTreeAssumptions";
import { RoadGraph } from "../src/world/roads";

const centre = { lat: 35.61225, lon: 140.1165 };
const frame = new LocalFrame(centre.lat, centre.lon, 40);
const data = (name: string) => JSON.parse(readFileSync("public/data/" + name + ".json", "utf8"));
const plazas = PlazaFileSchema.parse(data("station-plazas")).items;
const rows: LanduseRow[] = data("landuse/14568-6455");
const graph = new RoadGraph(
  [{ coords: [140.1143, 35.6124, 140.1166, 35.6124], oneway: 0, kind: "prefectural", width: 8 }],
  frame,
);
const bedsAtStation = () =>
  plazaBeds(
    { rowsAt: async (x, y) => (x === 29137 && y === 12911 ? rows : []) },
    Promise.resolve(plazas),
    centre,
  );
const clear: StreetTreeDeps = {
  groundAt: () => 2,
  isPaving: () => false,
  isByBusStop: () => false,
  isOpen: () => true,
  isCut: () => false,
  pavingCount: () => 0,
  day: () => 150,
};
function sites(beds: PlazaBed[], roads: RoadGraph, isFree = () => true) {
  const steps = planHedges(beds, frame, roads, isFree);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}
it("requires mapped lawns even inside the Chiba Station bus-stop cluster", async () => {
  const beds = await bedsAtStation();
  expect(beds).toHaveLength(4);
  expect(await plazaBeds({ rowsAt: async () => [] }, Promise.resolve(plazas), centre)).toHaveLength(0);
  expect(await plazaBeds({ rowsAt: async () => rows }, Promise.resolve([]), centre)).toHaveLength(0);
  const candidates = sites(beds, graph);
  expect(candidates.length).toBeGreaterThan(0);
  for (const { x, z } of candidates) {
    const p = new Vector3(x, 0, z);
    const { lon, lat } = frame.toGeodetic(p);
    expect(beds.some((b) => ringDistance(b.lawn, lon, lat) === 0)).toBe(true);
    expect(beds.some((b) => b.hard.some((r) => ringDistance(r, lon, lat) === 0))).toBe(false);
    expect(graph.carriagewaysAt(p, 3)).toHaveLength(0);
  }
  expect(sites(beds, graph, () => false)).toHaveLength(0);
});

it("keeps a full crown off the walking line, late paving, slopes and bus stops", async () => {
  const candidates = sites(await bedsAtStation(), graph);
  const shrub = candidates.find((p) => p.walks.length > 0)!;
  const y = (deps: Partial<StreetTreeDeps>) => hedgeGround(shrub, { ...clear, ...deps }, () => null);
  expect(y({})).toBe(2);
  expect(hedgeGround(shrub, clear, () => shrub.walks[0].distance)).toBeNull();
  expect(y({ isByBusStop: () => true })).toBeNull();
  expect(y({ isUnderDeck: () => true })).toBeNull();
  expect(y({ isPaving: (x) => x > shrub.x + 0.4 })).toBeNull();
  expect(y({ groundAt: (x) => 2 + (x - shrub.x) * 0.3 })).toBeNull();
  expect(y({ isOpen: () => false })).toBeNull();
  expect(y({ isCut: () => true })).toBeNull();
  expect(y({ groundAt: () => null })).toBeNull();
});

it("fits the original evergreen crowns in the beds with no collision bodies or pits", async () => {
  const draco: DracoModule = await createRequire(import.meta.url)("draco3dgltf").createDecoderModule({});
  const loader = new GLTFLoader().setDRACOLoader({ decode: async (bytes) => decodeDraco(draco, bytes) });
  await RAPIER.init();
  const physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const settings = GRAPHICS.settings;
  try {
    GRAPHICS.settings = { ...settings, streetTrees: "full" };
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1 }));
    const model = await loader.parseAsync(readFileSync("public/models/street_trees.glb"));
    const scene = new Scene();
    const trees = new StreetTrees(scene, physics, { ...clear, model: async () => model.scene });
    await trees.ready();
    await trees.rebuildAsync(
      graph,
      {
        frame,
        survey: { trees: [], species: [], covers: () => true },
        isCarriageway: () => false,
        beds: await bedsAtStation(),
      },
      new FrameWork(),
    );
    const eye = new PerspectiveCamera();
    eye.position.copy(frame.toLocal(35.61262, 140.11524, 43));
    for (let i = 0; i < 30; i++) trees.update(eye, 1000 + i * 40, 3, 0);
    const live = scene.children.filter(
      (o): o is InstancedMesh => o instanceof InstancedMesh && o.visible && o.count > 0,
    );
    expect(live).toHaveLength(1);
    expect(trees.stats().pits).toBe(0);
    expect(physics.colliders.len()).toBe(0);
    const mesh = live[0];
    const pos = mesh.geometry.attributes.position;
    const m = new Matrix4(),
      p = new Vector3();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      let radius = 0,
        top = 0;
      for (let k = 0; k < pos.count; k++) {
        p.fromBufferAttribute(pos, k);
        const gust = 3 * (SWAY.value.top * 1.1 * (p.y / 10) ** 2 + SWAY.value.leaf);
        p.applyMatrix4(m);
        top = Math.max(top, p.y - 2);
        radius = Math.max(radius, Math.hypot(p.x - m.elements[12], p.z - m.elements[14]) + gust);
      }
      expect(radius).toBeLessThan(HEDGE_RADIUS);
      expect(top).toBeGreaterThan(0.5);
      expect(top).toBeLessThan(0.7);
    }
    GRAPHICS.settings = { ...settings, streetTrees: "off" };
    trees.update(eye, 4000, 3, 0);
    expect(trees.stats().drawCalls).toBe(0);
  } finally {
    GRAPHICS.settings = settings;
    vi.unstubAllGlobals();
    physics.free();
  }
});
