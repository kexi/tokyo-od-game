import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Readback } from "../src/gpu/readback";

beforeEach(() => {
  vi.stubGlobal("GPUMapMode", { READ: 1 });
  vi.stubGlobal("GPUBufferUsage", { COPY_DST: 1, MAP_READ: 2 });
});
afterEach(() => vi.unstubAllGlobals());

const image = { width: 512, height: 512, format: "rgba8unorm" } as GPUTexture;
function device() {
  const destroy = vi.fn();
  const mapAsync = vi.fn().mockResolvedValue(undefined);
  const createBuffer = vi.fn(({ size }: { size: number }) => ({
    size,
    destroy,
    mapAsync,
    unmap: vi.fn(),
    getMappedRange: () => new ArrayBuffer(size),
  }));
  const reader = new Readback({
    queue: { submit: vi.fn() },
    createBuffer,
    createCommandEncoder: () => ({ copyTextureToBuffer: vi.fn(), finish: vi.fn() }),
  } as unknown as GPUDevice);
  return { createBuffer, destroy, mapAsync, reader };
}

it("holds a separate buffer per pending exposure and reuses completed reads only", async () => {
  const { createBuffer, reader } = device();
  const read = () => reader.rgba8(image, 0, 0, 32, 18);
  const [a, b] = await Promise.all([read(), read()]);
  expect(a.length).toBe(32 * 18 * 4);
  expect(a.buffer).not.toBe(b.buffer);
  await read();
  expect(createBuffer).toHaveBeenCalledTimes(2);
});
it("releases a rejected read and large photographs immediately", async () => {
  const { createBuffer, destroy, mapAsync, reader } = device();
  mapAsync.mockRejectedValueOnce(new Error("device lost"));
  await expect(reader.rgba8(image, 0, 0, 1, 1)).rejects.toThrow("device lost");
  await reader.rgba8(image, 0, 0, 1, 1);
  await reader.rgba8(image, 0, 0, 512, 512);
  expect(createBuffer).toHaveBeenCalledTimes(3);
  expect(destroy).toHaveBeenCalledTimes(2);
});
it("rejects invalid copies before allocating GPU storage", async () => {
  const { reader, createBuffer } = device();
  await expect(reader.rgba8(image, 512, 0, 1, 1)).rejects.toThrow(RangeError);
  await expect(reader.rgba8({ ...image, format: "rgba16float" } as GPUTexture, 0, 0, 1, 1)).rejects.toThrow(
    "RGBA8",
  );
  expect(createBuffer).not.toHaveBeenCalled();
});
