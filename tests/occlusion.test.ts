import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  OcclusionQuery,
  PerspectiveCamera,
  Scene,
  type WebGPURenderer,
} from "../src/gpu";
import { WaterLayer } from "../src/world/water";

/** An answer the device gives when it is told to. */
function fakeDevice() {
  let samples = 0;
  let settle = { resolve() {}, reject() {} };
  const device = {
    createQuerySet: () => ({ destroy() {} }),
    createBuffer: () => ({
      mapAsync: () => new Promise<void>((resolve, reject) => (settle = { resolve, reject })),
      getMappedRange: () => new Uint32Array([samples, 0]).buffer,
      unmap() {},
      destroy() {},
    }),
  } as unknown as GPUDevice;
  return {
    device,
    async answer(n: number) {
      samples = n;
      settle.resolve();
      await new Promise((r) => setTimeout(r, 0));
    },
    async fail() {
      settle.reject();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}
const encoder = { resolveQuerySet() {}, copyBufferToBuffer() {} } as unknown as GPUCommandEncoder;

beforeEach(() => {
  vi.stubGlobal("GPUBufferUsage", { QUERY_RESOLVE: 512, COPY_SRC: 4, COPY_DST: 8, MAP_READ: 1 });
  vi.stubGlobal("GPUMapMode", { READ: 1 });
});
afterEach(() => vi.unstubAllGlobals());

describe("OcclusionQuery", () => {
  it("counts as seen until told otherwise, and asks one question at a time", async () => {
    const { device, answer } = fakeDevice();
    const query = new OcclusionQuery();
    for (const [samples, seen] of [
      [0, false],
      [7, true],
      [0, false],
    ] as const) {
      expect(query.ask(device)).not.toBeNull();
      query.resolve(encoder);
      query.read();
      expect(query.ask(device)).toBeNull();
      await answer(samples);
      expect(query.seen).toBe(seen);
    }
  });

  it("counts as seen, and asks no more, once the device fails it", async () => {
    const { device, answer, fail } = fakeDevice();
    const query = new OcclusionQuery();
    query.ask(device);
    query.read();
    await answer(0);
    query.ask(device);
    query.read();
    await fail();
    expect(query.seen).toBe(true);
    expect(query.ask(device)).toBeNull();
  });
});

describe("the water's reflection", () => {
  /** WaterLayer.renderReflection alone, over a plane 5 m under the eye. */
  function setup() {
    const camera = new PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(0, 5, 0);
    const water = Object.create(WaterLayer.prototype) as WaterLayer;
    const sight = new OcclusionQuery();
    const drawn: number[] = [];
    /** The water in view, or none. */
    const level = { y: 0 as number | null };
    const uniforms = { uPlaneY: { value: 0 }, uReflection: { value: null } };
    const parts = {
      material: { uniforms },
      sight,
      planeY: null as number | null,
      planeCheckedAt: -Infinity,
      nearestLevel: () => level.y,
      reflectFrame: 0,
      reflectionOn: 0,
      lastSeenAt: 0,
      isHidden: false,
      shownAt: -Infinity,
      cullCheckedAt: Infinity,
      culled: [],
      tiles: new Map(),
      mirror: camera,
      placeMirror() {},
      reflection: { width: 4, height: 4, texture: {}, setSize() {} },
    };
    Object.assign(water, parts);
    let now = 0;
    const renderer = {
      getDrawingBufferSize: (v: { set(x: number, y: number): unknown }) => v.set(8, 8),
      getRenderTarget: () => null,
      setRenderTarget() {},
      render: () => drawn.push(now),
    } as unknown as WebGPURenderer;
    const scene = new Scene();
    /** Frames of 20 ms until `to`; how many drew a reflection. */
    const run = (to: number) => {
      const from = drawn.length;
      for (; now < to; now += 20) water.renderReflection(renderer, scene, camera, now);
      return drawn.length - from;
    };
    const live = water as unknown as typeof parts;
    return { sight, run, live, camera, level };
  }

  it("is drawn every other frame while the water shows, and not once it has been hidden a while", () => {
    const { sight, run, live, camera } = setup();
    expect(run(1000)).toBe(26);
    expect(live.reflectionOn).toBe(1);
    expect(sight.camera).toBe(camera);
    sight.seen = false;
    run(1600);
    expect(live.reflectionOn).toBe(0);
    expect(run(3000)).toBe(0);
    // Still asked about: else nothing would tell it that the water shows again.
    expect(sight.camera).toBe(camera);
    sight.seen = true;
    expect(run(3100)).toBeGreaterThan(0);
    expect(live.reflectionOn).toBeGreaterThan(0);
    expect(live.reflectionOn).toBeLessThan(0.5);
    run(3400);
    expect(live.reflectionOn).toBe(1);
  });

  it("is there at once for water the camera turns to, whatever hid it before", () => {
    const { sight, run, live, level } = setup();
    sight.seen = false;
    run(1000);
    expect(live.reflectionOn).toBe(0);
    level.y = null;
    run(1300);
    expect(sight.camera).toBeNull();
    level.y = 0;
    expect(run(1600)).toBeGreaterThan(0);
    expect(live.reflectionOn).toBe(1);
  });
});

it("leaves a mesh's clones out of its question", () => {
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
  mesh.occlusion = new OcclusionQuery();
  expect(mesh.clone().occlusion).toBeNull();
});
