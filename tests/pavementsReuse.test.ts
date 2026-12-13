import RAPIER from "@dimforge/rapier3d-compat";
import { Mesh, Scene, Vector3 } from "../src/gpu";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { KerbCutDowns, type KerbCutDown } from "../src/world/kerbCutDowns";
import { DRAWN_CUT_DOWN, Pavements, type PavementPolygon } from "../src/world/pavements";

// The paving is laid 2–4 times a load and again each 300 m: a polygon whose build would come out
// the same is taken from the last one (Pavements.reusable), and the paving drawn and its collider
// are what a fresh build makes.

beforeAll(() => RAPIER.init());
afterEach(() => vi.unstubAllGlobals());

const frame = new LocalFrame(35.68, 139.76, 40);
const ring = (f: LocalFrame, x: number, z: number, w: number, d: number) =>
  [
    [x, z],
    [x + w, z],
    [x + w, z + d],
    [x, z + d],
  ].flatMap(([px, pz]) => {
    const g = f.toGeodetic(new Vector3(px, 0, pz));
    return [g.lon, g.lat];
  });
/** A row of sidewalk strips 4 m deep and 60 m long, 20 m apart, one with a hole. */
const strips = (): PavementPolygon[] => [
  ...Array.from({ length: 5 }, (_, i) => ({
    kind: "sidewalk" as const,
    rings: [ring(frame, i * 80, 0, 60, 4)],
  })),
  { kind: "island", rings: [ring(frame, 0, 40, 30, 30), ring(frame, 10, 50, 10, 10)] },
];
/** A sloping, waving ground, so the heights and the crease cuts matter. */
const ground = (x: number, z: number): number | null => 0.04 * x + Math.sin(z / 7) + 0.3 * Math.cos(x / 11);
const fakeCanvas = () =>
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => ({ fillRect: () => {} }) }),
  });
/** A 横断歩道's cut-down at the near edge of the strip starting at x. */
const cutAt = (x: number): KerbCutDown => ({ x: x + 30, z: -2, dx: 1, dz: 0, flat: [4, 4] });

/** What is drawn and what is solid: every pavements mesh's points and triangles, every collider's. */
function laid(scene: Scene, world: RAPIER.World): string[] {
  const drawn = scene.children
    .filter((o): o is Mesh => o instanceof Mesh && o.name === "pavements")
    .map((m) => {
      // Its triangles' corners (the buffers keep room to spare: updateRoadGeometry), with their uv.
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

function fresh(polys: PavementPolygon[], cuts: KerbCutDowns, groundAt = ground) {
  const scene = new Scene();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const pavements = new Pavements(scene, world, groundAt);
  pavements.rebuild(polys, frame, cuts);
  const out = laid(scene, world);
  pavements.clear();
  world.free();
  return out;
}

it("takes every polygon from the last build when nothing changed, and lays the same", () => {
  fakeCanvas();
  const polys = strips();
  const scene = new Scene();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const pavements = new Pavements(scene, world, ground);
  try {
    pavements.rebuild(polys, frame);
    expect(pavements.lastBuild).toEqual({ reused: 0, built: polys.length, inWorker: 0 });
    pavements.rebuild(polys, frame);
    expect(pavements.lastBuild).toEqual({ reused: polys.length, built: 0, inWorker: 0 });
    expect(laid(scene, world)).toEqual(fresh(polys, new KerbCutDowns()));
    // A load 300 m on: the polygons it still has are taken, the new one built.
    const next = [...polys.slice(2), { kind: "sidewalk" as const, rings: [ring(frame, 400, 0, 60, 4)] }];
    pavements.rebuild(next, frame);
    expect(pavements.lastBuild).toEqual({ reused: next.length - 1, built: 1, inWorker: 0 });
    expect(laid(scene, world)).toEqual(fresh(next, new KerbCutDowns()));
  } finally {
    pavements.clear();
    world.free();
  }
});

it("builds again only the polygons a changed cut-down reaches", () => {
  fakeCanvas();
  const polys = strips();
  const scene = new Scene();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const pavements = new Pavements(scene, world, ground);
  try {
    // Laid before the streets (no cut-downs), then with them: one at strip 1.
    pavements.rebuild(polys, frame);
    const cuts = new KerbCutDowns([cutAt(80)], DRAWN_CUT_DOWN);
    pavements.rebuild(polys, frame, cuts);
    expect(pavements.lastBuild).toEqual({ reused: polys.length - 1, built: 1, inWorker: 0 });
    expect(laid(scene, world)).toEqual(fresh(polys, cuts));
    // The same cut-downs again (a new KerbCutDowns, as each lay makes): all taken.
    pavements.rebuild(polys, frame, new KerbCutDowns([cutAt(80)], DRAWN_CUT_DOWN));
    expect(pavements.lastBuild).toEqual({ reused: polys.length, built: 0, inWorker: 0 });
    // Moved 0.5 m: strip 1 again.
    const moved = new KerbCutDowns([{ ...cutAt(80), x: 110.5 }], DRAWN_CUT_DOWN);
    pavements.rebuild(polys, frame, moved);
    expect(pavements.lastBuild).toEqual({ reused: polys.length - 1, built: 1, inWorker: 0 });
    expect(laid(scene, world)).toEqual(fresh(polys, moved));
  } finally {
    pavements.clear();
    world.free();
  }
});

it("builds a polygon again when paving comes or goes beside it (no kerb on a shared edge)", () => {
  fakeCanvas();
  const a: PavementPolygon = { kind: "sidewalk", rings: [ring(frame, 0, 0, 30, 4)] };
  const b: PavementPolygon = { kind: "sidewalk", rings: [ring(frame, 30, 0, 30, 4)] };
  const far: PavementPolygon = { kind: "sidewalk", rings: [ring(frame, 200, 0, 30, 4)] };
  const scene = new Scene();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const pavements = new Pavements(scene, world, ground);
  try {
    pavements.rebuild([a, far], frame);
    // b's piece of 歩道 comes on a's east edge: a loses that kerb, far stays as it was.
    pavements.rebuild([a, far, b], frame);
    expect(pavements.lastBuild).toEqual({ reused: 1, built: 2, inWorker: 0 });
    expect(laid(scene, world)).toEqual(fresh([a, far, b], new KerbCutDowns()));
    pavements.rebuild([a, far], frame);
    expect(pavements.lastBuild).toEqual({ reused: 1, built: 1, inWorker: 0 });
    expect(laid(scene, world)).toEqual(fresh([a, far], new KerbCutDowns()));
  } finally {
    pavements.clear();
    world.free();
  }
});

it("builds everything again in a new frame (after a recentre)", () => {
  fakeCanvas();
  const polys = strips();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const pavements = new Pavements(new Scene(), world, ground);
  try {
    pavements.rebuild(polys, frame);
    pavements.rebuild(polys, new LocalFrame(35.681, 139.761, 40));
    expect(pavements.lastBuild).toEqual({ reused: 0, built: polys.length, inWorker: 0 });
  } finally {
    pavements.clear();
    world.free();
  }
});

it("keeps no polygon built on ground not loaded yet, nor where the ground may change (a deck)", () => {
  fakeCanvas();
  const polys = strips();
  // The ground east of x = 200 not loaded: strips 2–4 read 0 there.
  const partly = (x: number, z: number) => (x > 200 ? null : ground(x, z));
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const scene = new Scene();
  // A bridge deck over strip 0 (x 0–60, z 0–4).
  const isSteady = (minX: number, _minZ: number, _maxX: number, _maxZ: number) => minX > 70;
  const pavements = new Pavements(scene, world, partly, isSteady);
  try {
    pavements.rebuild(polys, frame);
    pavements.rebuild(polys, frame);
    // Built again: strip 0 and the island (by the deck), strips 2–4 (reaching past x = 200).
    expect(pavements.lastBuild).toEqual({ reused: 1, built: 5, inWorker: 0 });
    expect(laid(scene, world)).toEqual(fresh(polys, new KerbCutDowns(), partly));
  } finally {
    pavements.clear();
    world.free();
  }
});

it("keeps the last laid build when a rebuild is dropped", async () => {
  fakeCanvas();
  const polys = strips();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const pavements = new Pavements(new Scene(), world, ground);
  const { FrameWork } = await import("../src/game/frameWork");
  try {
    pavements.rebuild(polys, frame);
    const other = [{ kind: "sidewalk" as const, rings: [ring(frame, 900, 0, 60, 4)] }];
    const work = new FrameWork(0, async () => {});
    expect(await pavements.rebuildAsync(other, frame, work, () => true)).toBe(false);
    pavements.rebuild(polys, frame);
    expect(pavements.lastBuild).toEqual({ reused: polys.length, built: 0, inWorker: 0 });
  } finally {
    pavements.clear();
    world.free();
  }
});
