import RAPIER from "@dimforge/rapier3d-compat";
import { Mesh, Scene, Vector3 } from "../src/gpu";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { TERRAIN_ZOOM } from "../src/config";
import { FrameWork } from "../src/game/frameWork";
import { LocalFrame } from "../src/geo/frame";
import { latToTileY, lonToTileX } from "../src/geo/tiles";
import { KerbCutDowns } from "../src/world/kerbCutDowns";
import { DRAWN_CUT_DOWN, Pavements, type PavementPolygon } from "../src/world/pavements";
import { PavingCompute } from "../src/world/pavingCompute";
import { buildPaving, type PavingRequest } from "../src/world/pavingJob";
import { drawnGroundY } from "../src/world/terrainSurface";
import { DEM_SIZE, TileDem, demTileKey } from "../src/world/tileDem";

// The paving's polygons built in the Worker (pavingCompute.ts, pavingJob.ts) come out as the page
// builds them: same drawn triangles, same collider.

beforeAll(() => RAPIER.init());
afterEach(() => vi.unstubAllGlobals());

const frame = new LocalFrame(35.68, 139.76, 40);
const ring = (x: number, z: number, w: number, d: number) =>
  [
    [x, z],
    [x + w, z],
    [x + w, z + d],
    [x, z + d],
  ].flatMap(([px, pz]) => {
    const g = frame.toGeodetic(new Vector3(px, 0, pz));
    return [g.lon, g.lat];
  });
/** 24 strips of 歩道 in two rows meeting end to end (shared edges, no kerb there), and an island. */
const polys: PavementPolygon[] = [
  ...Array.from({ length: 24 }, (_, i) => ({
    kind: "sidewalk" as const,
    rings: [ring((i % 12) * 30 - 180, Math.floor(i / 12) * 40, 30, 4)],
  })),
  { kind: "island", rings: [ring(0, 80, 30, 30), ring(10, 90, 10, 10)] },
];
/** z15 DEM tiles round the frame's origin, a rolling ground, but tile (cx + 1, cy) missing. */
const cx = Math.floor(lonToTileX(139.76, TERRAIN_ZOOM));
const cy = Math.floor(latToTileY(35.68, TERRAIN_ZOOM));
const tiles = new Map<string, Float32Array>();
for (let x = cx - 2; x <= cx + 2; x++)
  for (let y = cy - 2; y <= cy + 2; y++) {
    if (x === cx + 1 && y === cy) continue;
    const t = new Float32Array(DEM_SIZE * DEM_SIZE);
    for (let j = 0; j < DEM_SIZE; j++)
      for (let i = 0; i < DEM_SIZE; i++) {
        const [gx, gy] = [x * DEM_SIZE + i, y * DEM_SIZE + j];
        t[j * DEM_SIZE + i] = 20 + 3 * Math.sin(gx / 9) + 2 * Math.cos(gy / 13);
      }
    tiles.set(demTileKey(x, y), t);
  }
const dem = new TileDem(tiles, null);
const groundAt = (x: number, z: number) => drawnGroundY(dem, frame, x, z);
const store = {
  tilesIn: (x0: number, y0: number, x1: number, y1: number) => {
    const out = new Map<string, Float32Array>();
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const t = tiles.get(demTileKey(x, y));
        if (t) out.set(demTileKey(x, y), t.slice());
      }
    return { tiles: out, geoid: null };
  },
};
const cuts = () => new KerbCutDowns([{ x: 15, z: -2, dx: 1, dz: 0, flat: [4, 4] }], DRAWN_CUT_DOWN);

/** A Worker that runs the job here, answering a turn later (or with an error). */
class FakeWorker {
  private readonly listeners = new Map<string, Array<(event: unknown) => void>>();
  jobs = 0;
  constructor(private readonly fails = false) {}
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  postMessage(request: PavingRequest) {
    this.jobs++;
    // As structured clone would: nothing of the page's objects crosses.
    const copy = structuredClone(request);
    setTimeout(() => {
      const data = this.fails
        ? { id: copy.id, error: "boom" }
        : { id: copy.id, pieces: buildPaving(copy), computeMs: 1 };
      for (const l of this.listeners.get("message") ?? []) l({ data });
    }, 0);
  }
  terminate() {}
}

const fakeCanvas = () =>
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => ({ fillRect: () => {} }) }),
  });

function laid(scene: Scene, world: RAPIER.World): string[] {
  const drawn = scene.children
    .filter((o): o is Mesh => o instanceof Mesh && o.name === "pavements")
    .map((m) => {
      const pos = m.geometry.getAttribute("position");
      const uv = m.geometry.getAttribute("uv");
      const idx = m.geometry.index!;
      const corners: string[] = [];
      for (let i = 0; i < m.geometry.drawRange.count; i++) {
        const v = idx.getX(i);
        corners.push(`${pos.getX(v)},${pos.getY(v)},${pos.getZ(v)},${uv?.getX(v)},${uv?.getY(v)}`);
      }
      return `mesh ${corners.join(" ")}`;
    });
  const solid: string[] = [];
  world.colliders.forEach((c) => {
    solid.push(`collider ${Array.from(c.vertices()).join(",")} | ${Array.from(c.indices() ?? []).join(",")}`);
  });
  return [...drawn.toSorted(), ...solid.toSorted()];
}

async function lay(worker: FakeWorker | null, isSteady = (_x: number) => true) {
  const scene = new Scene();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const pavements = new Pavements(scene, world, groundAt, (minX) => isSteady(minX));
  if (worker) pavements.compute = new PavingCompute(store, () => worker as unknown as Worker);
  const work = new FrameWork(0, () => new Promise((r) => setTimeout(r, 0)));
  try {
    expect(await pavements.rebuildAsync(polys, frame, work, () => false, cuts())).toBe(true);
    return { out: laid(scene, world), lastBuild: pavements.lastBuild, pavements };
  } finally {
    pavements.clear();
    world.free();
  }
}

it("lays what the page lays, its polygons built in the Worker", async () => {
  fakeCanvas();
  const page = await lay(null);
  const worker = new FakeWorker();
  const off = await lay(worker);
  expect(worker.jobs).toBe(1);
  expect(off.lastBuild).toEqual({ reused: 0, built: polys.length, inWorker: polys.length });
  expect(off.out).toEqual(page.out);
});

it("builds on the page what stands by a deck, and everything once the Worker fails", async () => {
  fakeCanvas();
  const page = await lay(null);
  // A deck by the strips west of x = −100.
  const byDeck = await lay(new FakeWorker(), (minX) => minX > -100);
  expect(byDeck.lastBuild.inWorker).toBeLessThan(polys.length);
  expect(byDeck.lastBuild.inWorker).toBeGreaterThan(0);
  expect(byDeck.out).toEqual(page.out);
  const failed = await lay(new FakeWorker(true));
  expect(failed.lastBuild).toEqual({ reused: 0, built: polys.length, inWorker: 0 });
  expect(failed.out).toEqual(page.out);
});

it("reads the ground the Worker gets as the page's DemStore draws it, null where a tile is missing", () => {
  const copy = new TileDem(store.tilesIn(cx - 1, cy - 1, cx + 1, cy + 1).tiles, null);
  for (const [x, z] of [
    [0, 0],
    [-170, 30],
    [123.4, -56.7],
  ]) {
    expect(drawnGroundY(copy, frame, x, z)).toBe(groundAt(x, z));
    expect(groundAt(x, z)).not.toBeNull();
  }
  // The missing tile, about 1 km east.
  const east = frame.toLocal(35.68, ((cx + 1.5) / 2 ** TERRAIN_ZOOM) * 360 - 180, 0);
  expect(groundAt(east.x, east.z)).toBeNull();
});
