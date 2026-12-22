import { afterEach, expect, it, vi } from "vitest";
import {
  BufferAttribute,
  BufferGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
} from "../src/gpu/geometry";
import { MeshBasicMaterial, SpriteMaterial } from "../src/gpu/material";
import { Color, Matrix4 } from "../src/gpu/math";
import { Pipelines, type Surface } from "../src/gpu/pipelines";
import { InstancedMesh, Mesh, Sprite } from "../src/gpu/scene";
import { Vertices } from "../src/gpu/vertices";

afterEach(() => vi.unstubAllGlobals());

it("distinguishes mirrored wheels and screen-size pins when reusing a pipeline", () => {
  vi.stubGlobal("GPUShaderStage", { VERTEX: 1, FRAGMENT: 2 });
  vi.stubGlobal("GPUColorWrite", { ALL: 15 });
  const pipelines = new Pipelines({
    createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}),
    createShaderModule: (descriptor: GPUShaderModuleDescriptor) => descriptor,
    createRenderPipeline: (descriptor: GPURenderPipelineDescriptor) => descriptor,
  } as unknown as GPUDevice);
  const surface: Surface = {
    format: "rgba16float",
    samples: 4,
    depth: true,
    kind: "mesh",
    display: false,
    fog: null,
  };
  const mesh = new Mesh(new PlaneGeometry(), new MeshBasicMaterial());
  const draw = () =>
    pipelines.state(mesh, mesh.material, surface).compiled.pipeline as unknown as GPURenderPipelineDescriptor;
  const left = draw();
  expect(left.primitive?.frontFace).toBe("ccw");
  mesh.matrixWorld.makeScale(-1, 1, 1);
  expect(draw().primitive?.frontFace).toBe("cw");
  mesh.matrixWorld.identity();
  expect(draw()).toBe(left);

  const pin = new Sprite(new SpriteMaterial());
  const program = () =>
    pipelines.state(pin, pin.material, surface).compiled.pipeline as unknown as GPURenderPipelineDescriptor;
  const worldSize = program().vertex.module;
  pin.material.sizeAttenuation = false;
  expect(program().vertex.module).not.toBe(worldSize);
});

function recorder() {
  vi.stubGlobal("GPUBufferUsage", { VERTEX: 32, INDEX: 16, COPY_DST: 8 });
  type Buffer = { size: number; destroy: ReturnType<typeof vi.fn>; bytes: Uint8Array };
  const upload = vi.fn((buf: Buffer, offset: number, src: ArrayBuffer, from: number, bytes: number) => {
    expect(offset % 4).toBe(0);
    expect(bytes % 4).toBe(0);
    buf.bytes.set(new Uint8Array(src, from, bytes), offset);
  });
  const create = vi.fn(({ size }: { size: number }): Buffer => ({
    size,
    destroy: vi.fn(),
    bytes: new Uint8Array(size),
  }));
  const device = { createBuffer: create, queue: { writeBuffer: upload } } as unknown as GPUDevice;
  const slots: Buffer[] = [];
  let current: Buffer;
  const pass = {
    setVertexBuffer(slot: number, buf: Buffer) {
      slots[slot] = buf;
    },
    setIndexBuffer(buf: Buffer, type: string) {
      expect(type).toBe("uint32");
      current = buf;
    },
  } as unknown as GPURenderPassEncoder;
  return {
    vertices: new Vertices(device),
    pass,
    upload,
    create,
    slots,
    index: () => [...new Uint32Array(current.bytes.buffer)],
    attribute: (i: number) => [...new Float32Array(slots[i].bytes.buffer)],
  };
}

it("retains shared buffers across batches and uploads only the updated instance range", () => {
  const { vertices, pass, upload, create, slots, attribute } = recorder();
  const geometry = new PlaneGeometry(),
    material = new MeshBasicMaterial();
  const a = new InstancedMesh(geometry, material, 2);
  const b = new InstancedMesh(geometry, material, 1);
  const names = ["position", "instanceMatrix", "instanceColor"];
  for (const batch of [a, b]) batch.setColorAt(0, new Color(0xff0000));
  a.setMatrixAt(1, new Matrix4().makeTranslation(2, 3, 4));
  expect(vertices.bind(pass, a, names, false)).toEqual({ indexed: true, count: 6, instances: 2 });
  expect(attribute(1).slice(28, 32)).toEqual([2, 3, 4, 1]);
  expect(attribute(2)).toEqual([1, 0, 0, 1, 1, 1]);
  const [shared, matrixA, colorA] = slots;
  vertices.bind(pass, a, names, false);
  expect(upload).toHaveBeenCalledTimes(4);
  expect(vertices.bind(pass, b, names, false).instances).toBe(1);
  expect(create).toHaveBeenCalledTimes(6);
  expect(vertices.geometries).toBe(1);
  expect(slots[0]).toBe(shared);
  const matrixB = slots[1];
  a.setColorAt(1, new Color(0x00ff00));
  a.instanceColor!.addUpdateRange(3, 3);
  a.instanceColor!.needsUpdate = true;
  vertices.bind(pass, a, names, false);
  expect(upload).toHaveBeenLastCalledWith(colorA, 12, expect.any(ArrayBuffer), 12, 12);
  expect(attribute(2)).toEqual([1, 0, 0, 0, 1, 0]);
  a.dispose();
  expect(matrixA.destroy).toHaveBeenCalledOnce();
  expect(colorA.destroy).toHaveBeenCalledOnce();
  expect(shared.destroy).not.toHaveBeenCalled();
  expect(matrixB.destroy).not.toHaveBeenCalled();
  geometry.dispose();
  expect(shared.destroy).toHaveBeenCalledOnce();
  expect(vertices.geometries).toBe(0);
});

it("uploads views and normalized components, reusing storage until capacity changes", () => {
  const { vertices, pass, slots, attribute } = recorder();
  const storage = new Float32Array([123, 1, 2, 3, 456]);
  const geometry = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(storage.subarray(1, 4), 3))
    .setAttribute("normal", new BufferAttribute(new Int8Array([-128, 0, 127]), 3, true))
    .setAttribute("color", new BufferAttribute(new Uint8Array([0, 255, 0]), 3, true));
  const mesh = new Mesh(geometry);
  const bind = () => vertices.bind(pass, mesh, ["position", "normal", "color"], false);
  expect(bind()).toEqual({ indexed: false, count: 1, instances: 1 });
  expect(attribute(0)).toEqual([1, 2, 3]);
  expect(attribute(1)).toEqual([-1, 0, 1]);
  expect(attribute(2)).toEqual([0, 1, 0]);
  const original = slots[0];
  geometry.setAttribute("position", new BufferAttribute(new Float32Array([5, 6, 7]), 3));
  bind();
  expect(slots[0]).toBe(original);
  expect(attribute(0)).toEqual([5, 6, 7]);
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
  bind();
  expect(slots[0]).not.toBe(original);
  expect(original.destroy).toHaveBeenCalledOnce();
});

it("builds wire indices for both indexed and unindexed triangles and keeps the solid index intact", () => {
  const { vertices, pass, index } = recorder();
  const g = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
  const mesh = new Mesh(g);
  const bind = (wire: boolean) => vertices.bind(pass, mesh, ["position"], wire);
  expect(bind(true).count).toBe(6);
  expect(index()).toEqual([0, 1, 1, 2, 2, 0]);
  g.setIndex([0, 2, 1]);
  bind(true);
  expect(index()).toEqual([0, 2, 2, 1, 1, 0]);
  expect(bind(false).count).toBe(3);
  expect(index()).toEqual([0, 2, 1]);
  g.index!.setX(1, 0).needsUpdate = true;
  bind(true);
  expect(index()).toEqual([0, 0, 0, 1, 1, 0]);
});

it("uses the live drop count, including an empty frame, with per-instance attributes", () => {
  const { vertices, pass } = recorder();
  const g = new InstancedBufferGeometry()
    .setAttribute("position", new BufferAttribute(new Float32Array(9), 3))
    .setAttribute("aDrop", new InstancedBufferAttribute(new Float32Array(128), 4));
  const mesh = new Mesh(g);
  for (const count of [10, 0, 12]) {
    g.instanceCount = count;
    expect(vertices.bind(pass, mesh, ["position", "aDrop"], false).instances).toBe(count);
  }
});
