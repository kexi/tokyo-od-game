import { afterEach, describe, expect, it, vi } from "vitest";
import { unpackRows } from "../src/gpu/images";
import {
  int,
  ShaderInputs,
  vec3,
  Writer,
  UniformLayout,
  uniformArray,
  uniform,
  renderGroup,
} from "../src/gpu/shader";
import { RenderTarget, WebGPURenderer } from "../src/gpu";
import { createRenderer, readPixels } from "../src/render/renderer";

describe("WebGPU", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reports the localized error without requesting another canvas backend", async () => {
    vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => null } });
    const getContext = vi.fn();
    const quality = { antialias: true, pixelRatio: 1, shadows: false };
    await expect(
      createRenderer({ getContext } as unknown as HTMLCanvasElement, quality, "WebGPU が必要です"),
    ).rejects.toThrow("WebGPU が必要です");
    expect(getContext).not.toHaveBeenCalled();
  });

  it("compares an integer street light count with an i32 literal", () => {
    const writer = new Writer(new ShaderInputs());
    writer.emit(int(2).greaterThan(0));
    expect(writer.lines.join("\n")).toContain("> 0i");
  });

  it("splats scalar operands when adding them to a vector", () => {
    const writer = new Writer(new ShaderInputs());
    writer.emit(vec3(1).add(2));
    expect(writer.lines.join("\n")).toContain("+ vec3f(2f)");
  });

  it("shares street light arrays across draws and keeps material parameters separate", () => {
    const shared = new UniformLayout();
    const lamps = uniformArray([1, 2, 3], "float").setGroup(renderGroup);
    for (const value of [5, 6]) {
      const inputs = new ShaderInputs(shared);
      const writer = new Writer(inputs);
      writer.emit(lamps.element(int(1)).mul(uniform(value)));
      expect(writer.lines.join("\n")).toContain("frame.sharedValues[0+");
      expect(inputs.slots).toBe(11);
    }
    expect(shared.slots).toBe(3);
    expect(shared.uniforms).toHaveLength(1);
  });

  it.each([1, 37, 64, 65])(
    "keeps the RGBA channels and bottom-left origin of a %i pixel wide photo",
    async (width) => {
      const row = width * 4;
      const stride = Math.ceil(row / 256) * 256;
      const bytes = new Uint8Array(stride * 2).fill(255);
      const top = Uint8Array.from({ length: row }, (_, i) => i % 51);
      const bottom = Uint8Array.from({ length: row }, (_, i) => 200 - (i % 51));
      bytes.set(top);
      bytes.set(bottom, stride);
      const renderer = new WebGPURenderer({ canvas: {} as HTMLCanvasElement, antialias: false });
      vi.spyOn(renderer, "readRenderTargetPixelsAsync").mockResolvedValue(unpackRows(bytes, width, 2));
      const pixels = await readPixels(renderer, new RenderTarget(width, 2), width, 2);
      expect(pixels).toEqual(new Uint8Array([...bottom, ...top]));
    },
  );
});
