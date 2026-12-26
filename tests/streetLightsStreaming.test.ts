import RAPIER from "@dimforge/rapier3d-compat";
import { type InstancedMesh, MAX_BOUNCE_PATCHES, Object3D, PerspectiveCamera, Scene } from "../src/gpu";
import { beforeAll, expect, it } from "vitest";
import { FrameWork } from "../src/game/frameWork";
import { LocalFrame } from "../src/geo/frame";
import { RoadGraph } from "../src/world/roads";
import { StreetLights } from "../src/world/streetLights";

beforeAll(() => RAPIER.init());

/** What the game sees of the lamps: the light in the street's shading, the meshes drawn, the poles. */
type Internals = {
  fillLights: (...args: unknown[]) => [number, number];
  lens: InstancedMesh | null;
  metal: InstancedMesh | null;
};

it("keeps every lamp lit, drawn and solid at night until the next road network's are in (the street went black at speed)", async () => {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const scene = new Scene();
  let holeEast = false;
  const lights = new StreetLights(scene, world, {
    groundAt: () => 0,
    isOpen: () => true,
    isCut: (x) => holeEast && x > 0,
    control: { approaches: [], state: () => "green" },
    traffic: { forEachCar: () => {} },
    player: { object: new Object3D(), headlights: [] },
  });
  const frame = new LocalFrame(35.68, 139.76, 40);
  const street = (east: number) =>
    new RoadGraph(
      [{ coords: [139.759, 35.68, 139.76 + east, 35.68], width: 9, kind: "local", oneway: 0 }],
      frame,
    );
  const camera = new PerspectiveCamera();
  const env = {
    wetness: 1,
    nightFactor: 1,
    weather: "rain",
    isRaining: () => true,
    getObservation: () => null,
  };
  const internals = lights as unknown as Internals;
  let lit = 0;
  const fill = internals.fillLights.bind(lights);
  internals.fillLights = (...args) => {
    const filled = fill(...args);
    lit = filled[0];
    return filled;
  };
  const isDrawn = (m: InstancedMesh | null) => m !== null && m.parent === scene && m.visible;
  /** One frame of the game: what it shows of the lamps. */
  const draw = (now: number) => {
    lit = 0;
    lights.update(0.016, camera, env, now);
    const colours = internals.lens?.instanceColor?.array ?? [];
    return {
      count: lights.count,
      lit,
      poles: world.colliders.len(),
      isDrawn: isDrawn(internals.metal) && isDrawn(internals.lens) && internals.lens?.count === lights.count,
      // A lit lens is far brighter than 1 (the bloom's); a grey one is a lamp seen switched off.
      isLensLit: Math.max(...Array.from(colours).slice(0, lights.count * 3)) > 1,
    };
  };
  try {
    lights.rebuild(street(0.004));
    const before = draw(100);
    expect(before.lit).toBeGreaterThan(5);
    expect(scene.bounce.length).toBeGreaterThan(0);
    expect(scene.bounce.length).toBeLessThanOrEqual(MAX_BOUNCE_PATCHES);
    expect(scene.bounce.every((p) => p.y === 0 && p.radius > 0)).toBe(true);
    expect(scene.bounce.some((p) => p.r > 0)).toBe(true);
    expect(before).toMatchObject({ isDrawn: true, isLensLit: true, poles: before.count });
    const during: Array<ReturnType<typeof draw>> = [];
    const lens = internals.lens;
    const work = new FrameWork(0, () => {
      during.push(draw(101 + during.length));
      // A cut's hole read while the next lamps are prepared.
      if (during.length === 2) {
        holeEast = true;
        lights.hideInCuts();
      }
      return Promise.resolve();
    });
    await lights.rebuildAsync(street(0.002), work);
    const after = draw(1000);
    expect(after.count).toBeLessThan(before.count);
    expect(during.length).toBeGreaterThan(2);
    for (const shown of during) {
      const isOld = shown.count === before.count;
      const isNew = shown.count === after.count;
      expect(isOld || isNew).toBe(true);
      expect(shown.lit).toBeGreaterThan(0);
      expect(shown).toMatchObject({ isDrawn: true, isLensLit: true });
    }
    // The same mesh: a new one would have its pipelines built again.
    expect(internals.lens).toBe(lens);
    // The hole that came meanwhile is out of the new lamps too, and the old lamps' poles are gone.
    expect(lights.hiddenCount).toBeGreaterThan(0);
    expect(after.poles).toBe(after.count - lights.hiddenCount);
    lights.enabled = false;
    draw(1001);
    expect(scene.bounce).toHaveLength(0);
  } finally {
    lights.rebuild(null);
    expect(world.bodies.len()).toBe(0);
    world.free();
  }
});

it("hides the lamps inside a cut's or a portal's hole wherever the camera is, at build and when a hole comes later (P2.7-5)", () => {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  let holeEast = false;
  const lights = new StreetLights(new Scene(), world, {
    groundAt: () => 0,
    isOpen: () => true,
    isCut: (x) => holeEast && x > 0,
    control: { approaches: [], state: () => "green" },
    traffic: { forEachCar: () => {} },
    player: { object: new Object3D(), headlights: [] },
  });
  const graph = new RoadGraph(
    [{ coords: [139.759, 35.68, 139.761, 35.68], width: 9, kind: "local", oneway: 0 }],
    new LocalFrame(35.68, 139.76, 40),
  );
  try {
    // The hole arrives after the lamps: hideInCuts takes the east ones, with no camera near.
    lights.rebuild(graph);
    expect(lights.count).toBeGreaterThan(1);
    expect(lights.hiddenCount).toBe(0);
    holeEast = true;
    const hidden = lights.hideInCuts();
    expect(hidden).toBeGreaterThan(0);
    expect(lights.hiddenCount).toBe(hidden);
    expect(lights.hiddenCount).toBeLessThan(lights.count);
    expect(lights.hideInCuts()).toBe(0);
    // The hole already there: the same lamps are hidden as they are built.
    lights.rebuild(graph);
    expect(lights.hiddenCount).toBe(hidden);
  } finally {
    lights.rebuild(null);
    world.free();
  }
});
