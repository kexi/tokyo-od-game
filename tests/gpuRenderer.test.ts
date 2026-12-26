import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BoxGeometry,
  Color,
  DataTexture,
  DirectionalLight,
  Group,
  InstancedMesh,
  KEEP_ALL,
  KEEP_DEPTH,
  KEEP_PICTURE,
  KEEP_SAMPLES,
  Mesh,
  MeshBasicMaterial,
  NoBlending,
  NodeMaterial,
  PerspectiveCamera,
  QuadMesh,
  RenderTarget,
  Scene,
  Vector4,
  WebGPURenderer,
} from "../src/gpu";
import { float, int, positionLocal, texture, uniformArray, varying, vec2, vec4 } from "../src/gpu/shader";

// The renderer against a device that only writes down what it is told: which draws a scene becomes,
// what the shaders read for each of them, and what every pass loads and stores.

type DrawCall = { count: number; instances: number; first: number; offset: number };
type Pass = { descriptor: GPURenderPassDescriptor; draws: DrawCall[]; calls: Record<string, number> };
type Buffer = { size: number; bytes: Uint8Array; destroy(): void };

function fakeDevice() {
  const passes: Pass[] = [];
  const pipelines: GPURenderPipelineDescriptor[] = [];
  let asyncPipelines: Array<{ resolve(): void; reject(e: Error): void }> = [];
  /** Group 0's buffers as they stood at each pass's submit. */
  const seen: Array<{ params: Float32Array; models: Float32Array }> = [];
  let frame: GPUBindGroupEntry[] = [];
  const texture = (d: GPUTextureDescriptor) => {
    const [width, height] = d.size as number[];
    return {
      ...d,
      width,
      height,
      mipLevelCount: 1,
      createView: () => ({ of: d }),
      destroy() {},
    };
  };
  const beginRenderPass = (descriptor: GPURenderPassDescriptor) => {
    const pass: Pass = { descriptor, draws: [], calls: {} };
    passes.push(pass);
    const count = (name: string) => (pass.calls[name] = (pass.calls[name] ?? 0) + 1);
    let offset = 0;
    return {
      setPipeline: () => count("setPipeline"),
      setVertexBuffer: () => count("setVertexBuffer"),
      setIndexBuffer: () => count("setIndexBuffer"),
      setBindGroup(group: number, entries: GPUBindGroupEntry[], offsets?: Uint32Array) {
        count("setBindGroup");
        if (group !== 0) return;
        frame = entries;
        offset = offsets?.[0] ?? 0;
      },
      drawIndexed: (n: number, instances: number, _from: number, _base: number, first: number) =>
        pass.draws.push({ count: n, instances, first, offset }),
      draw: (n: number, instances = 1, _from = 0, first = 0) =>
        pass.draws.push({ count: n, instances, first, offset }),
      end() {
        const buffer = (binding: number) => {
          const entry = frame.find((e) => e.binding === binding)?.resource as { buffer?: Buffer } | undefined;
          return new Float32Array(entry?.buffer?.bytes.slice().buffer ?? new ArrayBuffer(0));
        };
        seen.push({ params: buffer(1), models: buffer(6) });
      },
    };
  };
  const device = {
    limits: { maxTextureDimension2D: 8192 },
    lost: new Promise(() => {}),
    addEventListener() {},
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createShaderModule: (d: GPUShaderModuleDescriptor) => d,
    createRenderPipeline(d: GPURenderPipelineDescriptor) {
      pipelines.push(d);
      return d;
    },
    createRenderPipelineAsync: (d: GPURenderPipelineDescriptor) =>
      new Promise((resolve, reject) => asyncPipelines.push({ resolve: () => resolve(d), reject })),
    createBuffer: ({ size }: { size: number }): Buffer => ({
      size,
      bytes: new Uint8Array(size),
      destroy() {},
    }),
    createTexture: texture,
    createSampler: () => ({}),
    createBindGroup: ({ entries }: { entries: GPUBindGroupEntry[] }) => entries,
    createCommandEncoder: () => ({ beginRenderPass, finish: () => ({}) }),
    queue: {
      submit() {},
      writeTexture() {},
      writeBuffer(to: Buffer, at: number, from: ArrayBuffer, start: number, bytes: number) {
        to.bytes.set(new Uint8Array(from, start, bytes), at);
      },
    },
  };
  return {
    device,
    passes,
    pipelines,
    seen,
    settle(how: "resolve" | "reject") {
      for (const p of asyncPipelines) {
        if (how === "resolve") p.resolve();
        else p.reject(new Error("refused"));
      }
      asyncPipelines = [];
    },
  };
}

let gpu: ReturnType<typeof fakeDevice>;
let renderer: WebGPURenderer;
const camera = new PerspectiveCamera(60, 1, 0.1, 100);
let target: RenderTarget;
let box: BoxGeometry;

beforeEach(async () => {
  vi.stubGlobal("GPUShaderStage", { VERTEX: 1, FRAGMENT: 2 });
  vi.stubGlobal("GPUColorWrite", { ALL: 15 });
  vi.stubGlobal("GPUBufferUsage", { VERTEX: 32, INDEX: 16, COPY_DST: 8, STORAGE: 128, UNIFORM: 64 });
  vi.stubGlobal("GPUTextureUsage", {
    RENDER_ATTACHMENT: 16,
    COPY_SRC: 1,
    COPY_DST: 2,
    TEXTURE_BINDING: 4,
  });
  for (const name of ["HTMLCanvasElement", "ImageBitmap", "HTMLImageElement"]) vi.stubGlobal(name, class {});
  gpu = fakeDevice();
  target = new RenderTarget(8, 8, { samples: 4 });
  box = new BoxGeometry(1, 1, 1);
  vi.stubGlobal("navigator", {
    gpu: {
      requestAdapter: async () => ({ requestDevice: async () => gpu.device }),
      getPreferredCanvasFormat: () => "bgra8unorm",
    },
  });
  const canvas = { width: 8, height: 8, getContext: () => ({ configure() {}, getCurrentTexture() {} }) };
  renderer = new WebGPURenderer({ canvas: canvas as unknown as HTMLCanvasElement, antialias: true });
  await renderer.init();
  renderer.setRenderTarget(target);
});
afterEach(() => vi.unstubAllGlobals());

const paint = (color = 0xffffff) => new MeshBasicMaterial({ color });
const at = (mesh: Mesh, x: number, z: number) => {
  mesh.position.set(x, 0, z);
  return mesh;
};
/** Where each instance of a draw is, as its vertex shader reads it. */
const places = (pass: number, draw: DrawCall) =>
  Array.from({ length: draw.instances }, (_, i) => {
    const m = gpu.seen[pass].models.subarray((draw.first + i) * 16);
    return [m[12], m[14]];
  });

describe("the draws a scene becomes", () => {
  it("draws meshes of one geometry and material at once, each with its own matrix", () => {
    const scene = new Scene();
    const material = paint();
    const other = new BoxGeometry(2, 2, 2);
    scene.add(
      at(new Mesh(box, material), 1, -9),
      at(new Mesh(other, material), -1, -5),
      at(new Mesh(box, material), 2, -3),
      at(new Mesh(box, material), 0, -6),
    );
    renderer.render(scene, camera);
    const [{ draws, calls }] = gpu.passes;
    expect(draws.map((d) => d.instances)).toEqual([3, 1]);
    // Near to far within the draw, and the draws by their nearest mesh.
    expect(places(0, draws[0])).toEqual([
      [2, -3],
      [0, -6],
      [1, -9],
    ]);
    expect(places(0, draws[1])).toEqual([[-1, -5]]);
    expect(calls.setPipeline).toBe(1);
  });

  it("keeps explicit order boundaries even with identical geometry and material", () => {
    const s = new Scene();
    const material = paint();
    const a = at(new Mesh(box, material), 1, -7);
    const b = at(new Mesh(box, material), 2, -2);
    a.renderOrder = -1;
    s.add(b, a);
    renderer.render(s, camera);
    const { draws } = gpu.passes[0];
    expect(draws.map((d) => d.instances)).toEqual([1, 1]);
    expect(draws.map((d) => places(0, d)[0][0])).toEqual([1, 2]);
    a.renderOrder = 0;
    renderer.render(s, camera);
    expect(gpu.passes[1].draws.map((d) => d.instances)).toEqual([2]);
  });

  it("does not leave holes in the model stream for explicitly instanced meshes", () => {
    const s = new Scene();
    const m = paint();
    const many = new InstancedMesh(box, m, 4);
    many.frustumCulled = false;
    many.renderOrder = -1;
    s.add(many, at(new Mesh(box, m), 1, -4), at(new Mesh(box, m), 2, -3));
    renderer.render(s, camera);
    const { draws } = gpu.passes[0];
    expect(draws[1].first).toBe(0);
    expect(places(0, draws[1])).toEqual([
      [2, -3],
      [1, -4],
    ]);
  });

  it("keeps materials apart, with their own values", () => {
    const scene = new Scene();
    scene.add(at(new Mesh(box, paint(0xff0000)), 0, -4), at(new Mesh(box, paint(0x0000ff)), 1, -4));
    renderer.render(scene, camera);
    const [{ draws }] = gpu.passes;
    expect(draws).toHaveLength(2);
    const colours = draws.map((d) => [...gpu.seen[0].params.subarray(d.offset / 4 + 16, d.offset / 4 + 19)]);
    expect(colours).toEqual([
      [1, 0, 0],
      [0, 0, 1],
    ]);
  });

  it("preserves different displacement textures when batching the same caster geometry", () => {
    const scene = new Scene();
    const sun = new DirectionalLight(0xffffff, 1);
    sun.castShadow = true;
    sun.position.set(0, 5, 0);
    scene.add(sun, sun.target);
    for (const x of [0, 1]) {
      const material = new NodeMaterial();
      const pixels = new DataTexture(new Uint8Array([x * 255, 0, 0, 255]), 1, 1);
      material.positionNode = positionLocal.add(texture(pixels).sample(vec2(0.5, 0.5)).level(float(0)).xyz);
      const mesh = at(new Mesh(box, material), x, -3);
      mesh.castShadow = true;
      scene.add(mesh);
    }
    renderer.shadowMap.enabled = true;
    renderer.render(scene, camera);
    expect(gpu.passes[0].draws.map((draw) => draw.instances)).toEqual([1, 1]);
  });

  it("keeps transparent meshes back to front, whatever they share", () => {
    const scene = new Scene();
    const glass = new MeshBasicMaterial({ transparent: true, opacity: 0.5 });
    const smoke = new MeshBasicMaterial({ transparent: true, opacity: 0.2 });
    scene.add(
      at(new Mesh(box, glass), 0, -2),
      at(new Mesh(box, smoke), 0, -4),
      at(new Mesh(box, glass), 0, -6),
      at(new Mesh(box, glass), 0, -8),
    );
    renderer.render(scene, camera);
    const [{ draws }] = gpu.passes;
    expect(draws.flatMap((d) => places(0, d).map(([, z]) => z))).toEqual([-8, -6, -4, -2]);
  });

  it("splits meshes that do and do not take shadows, and those turned inside out", () => {
    const scene = new Scene();
    const material = paint();
    const shaded = at(new Mesh(box, material), 0, -2);
    shaded.receiveShadow = true;
    const mirrored = at(new Mesh(box, material), 0, -4);
    mirrored.scale.x = -1;
    scene.add(shaded, mirrored, at(new Mesh(box, material), 0, -3));
    renderer.render(scene, camera);
    expect(gpu.passes[0].draws).toHaveLength(3);
    expect(gpu.pipelines.map((p) => p.primitive?.frontFace).toSorted()).toEqual(["ccw", "cw"]);
  });

  it("gives an instanced mesh its own matrix beside its instances", () => {
    const scene = new Scene();
    const material = paint();
    const many = new InstancedMesh(box, material, 5);
    many.position.set(3, 0, -7);
    many.frustumCulled = false;
    const row = at(new Mesh(box, material), 0, -3);
    scene.add(many, row);
    renderer.render(scene, camera);
    const draws = gpu.passes[0].draws.toSorted((a, b) => b.instances - a.instances);
    expect(draws.map((d) => d.instances)).toEqual([5, 1]);
    expect(draws[0].first).toBe(0);
    expect(gpu.seen[0].params[draws[0].offset / 4 + 12]).toBe(3);
  });

  it("asks a mesh that changes its material's values before each of its draws", () => {
    const scene = new Scene();
    const material = paint();
    const meshes = [0.25, 0.5].map((red, i) => {
      const mesh = at(new Mesh(box, material), i, -3);
      mesh.onBeforeRender = () => material.color.copy(new Color(red, 0, 0));
      return mesh;
    });
    scene.add(...meshes);
    renderer.render(scene, camera);
    const reds = gpu.passes[0].draws.map((d) => gpu.seen[0].params[d.offset / 4 + 16]);
    expect(reds.toSorted()).toEqual([0.25, 0.5]);
  });

  // People share their material and geometry, and each has a pose (src/world/body.ts).
  it.each(["position", "varying"])("gives each mesh the values it has of its own, read by a %s", (reader) => {
    const poses = new Map<Mesh, Vector4[]>();
    const pose = uniformArray([new Vector4()], "vec4").onObjectUpdate((mesh) => poses.get(mesh)!);
    const material = new NodeMaterial();
    if (reader === "position") material.positionNode = positionLocal.add(pose.element(int(float(0))).xyz);
    else material.colorNode = varying(pose.element(int(float(0))));
    const scene = new Scene();
    const sun = new DirectionalLight(0xffffff, 1);
    sun.castShadow = true;
    sun.position.set(0, 5, 0);
    scene.add(sun, sun.target);
    for (const [i, turn] of [101, 202, 303].entries()) {
      const mesh = at(new Mesh(box, material), i - 1, -4);
      mesh.castShadow = true;
      poses.set(mesh, [new Vector4(turn, 0, 0, 1)]);
      scene.add(mesh);
    }
    renderer.shadowMap.enabled = true;
    renderer.render(scene, camera);
    const turns = gpu.passes.map(({ draws }, pass) =>
      draws
        .map(({ offset }) => gpu.seen[pass].params.subarray(offset / 4, offset / 4 + 64))
        .map((block) => [101, 202, 303].filter((turn) => block.includes(turn))),
    );
    const own = [[101], [202], [303]];
    expect(turns.at(-1)!.toSorted()).toEqual(own);
    // Their shadows too, where the pose places them.
    if (reader === "position") expect(turns[0].toSorted()).toEqual(own);
    expect(gpu.passes).toHaveLength(2);
  });

  it("leaves out hidden groups, other layers and what is behind the camera", () => {
    const scene = new Scene();
    const hidden = new Group();
    hidden.visible = false;
    hidden.add(at(new Mesh(box, paint()), 0, -3));
    const elsewhere = at(new Mesh(box, paint()), 0, -3);
    elsewhere.layers.set(3);
    scene.add(hidden, elsewhere, at(new Mesh(box, paint()), 0, 9));
    renderer.render(scene, camera);
    expect(gpu.passes[0].draws).toEqual([]);
  });

  it("updates the scene's matrices only where the caller has not", () => {
    const scene = new Scene();
    const mesh = at(new Mesh(box, paint()), 0, -3);
    scene.add(mesh);
    scene.matrixWorldAutoUpdate = false;
    const update = vi.spyOn(mesh, "updateMatrixWorld");
    renderer.render(scene, camera);
    expect(update).not.toHaveBeenCalled();
    scene.matrixWorldAutoUpdate = true;
    renderer.render(scene, camera);
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe("what a pass keeps for the next", () => {
  const ops = ({ descriptor }: Pass) => {
    const [colour] = [...descriptor.colorAttachments] as GPURenderPassColorAttachment[];
    const depth = descriptor.depthStencilAttachment;
    return [colour.loadOp, colour.storeOp, depth?.depthLoadOp, depth?.depthStoreOp];
  };

  it.each([
    [KEEP_ALL, "store", "store"],
    [KEEP_SAMPLES, "store", "discard"],
    [KEEP_DEPTH, "discard", "store"],
    [KEEP_PICTURE, "discard", "discard"],
  ])("stores the samples and the depth as asked (%o)", (keep, colour, depth) => {
    renderer.render(new Scene(), camera, keep);
    expect(ops(gpu.passes[0])).toEqual(["clear", colour, "clear", depth]);
    const [attachment] = [...gpu.passes[0].descriptor.colorAttachments];
    expect(attachment?.resolveTarget).toBeDefined();
  });

  it("always stores a picture that is not multisampled: there is no other copy", () => {
    renderer.setRenderTarget(new RenderTarget(8, 8, { samples: 1 }));
    renderer.render(new Scene(), camera, KEEP_PICTURE);
    expect(ops(gpu.passes[0])[1]).toBe("store");
  });

  it("reads nothing back for a full-screen pass that covers the target, and leaves its depth alone", () => {
    const material = new NodeMaterial();
    material.fragmentNode = vec4(1, 0, 0, 1);
    material.blending = NoBlending;
    const quad = new QuadMesh(material);
    renderer.autoClear = false;
    quad.render(renderer, KEEP_SAMPLES);
    quad.render(renderer, KEEP_PICTURE);
    expect(gpu.passes.map(ops)).toEqual([
      ["clear", "store", undefined, undefined],
      ["clear", "store", undefined, undefined],
    ]);
    // The last one draws into the picture itself.
    expect(gpu.pipelines.map((p) => p.multisample?.count)).toEqual([4, 1]);
    material.blending = 1;
    material.transparent = true;
    quad.render(renderer, KEEP_SAMPLES);
    expect(ops(gpu.passes[2])[0]).toBe("load");
  });
});

describe("compileAsync", () => {
  it("waits for the pipelines, which the draws then use", async () => {
    const scene = new Scene();
    scene.add(at(new Mesh(box, paint()), 0, -3));
    let isReady = false;
    const compiled = renderer.compileAsync(scene, camera).then(() => (isReady = true));
    await Promise.resolve();
    expect(isReady).toBe(false);
    gpu.settle("resolve");
    await compiled;
    renderer.render(scene, camera);
    expect(gpu.pipelines).toEqual([]);
    expect(gpu.passes[0].draws).toHaveLength(1);
  });

  it("makes a pipeline at once for a draw that comes first, and does not reject for a refused one", async () => {
    const scene = new Scene();
    scene.add(at(new Mesh(box, paint()), 0, -3));
    const compiled = renderer.compileAsync(scene, camera);
    renderer.render(scene, camera);
    expect(gpu.pipelines).toHaveLength(1);
    gpu.settle("reject");
    await compiled;
    expect(gpu.pipelines).toHaveLength(1);
  });
});
