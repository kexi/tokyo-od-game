import type { DataArrayTexture, WebGPURenderer } from "../gpu";
import { LayerMipmapper } from "./layerMips";

/** Writes one layer of a DataArrayTexture on the GPU, leaving the others and their mipmaps alone. */
export type LayerUploader = {
  /** Copies the picture into the layer and draws that layer's mipmaps. */
  write(layer: number, image: ImageBitmap): void;
  /** Lets go of the array's own data: the GPU has it, and only `write` changes it from now on. */
  releaseCpuCopy(): void;
};

/**
 * Why not DataArrayTexture's needsUpdate: it uploads every layer again and draws the mipmaps of all
 * of them (20–57 ms for a pool of sign faces), where one face changes at a time.
 */
export function layerUploader(renderer: WebGPURenderer, texture: DataArrayTexture): LayerUploader {
  const { device } = renderer;
  const gpu = renderer.gpuTexture(texture);
  const mips = new LayerMipmapper(device);
  return {
    write(layer, image) {
      device.queue.copyExternalImageToTexture(
        { source: image, flipY: false },
        { texture: gpu, mipLevel: 0, origin: { x: 0, y: 0, z: layer }, premultipliedAlpha: false },
        { width: gpu.width, height: gpu.height, depthOrArrayLayers: 1 },
      );
      mips.generate(gpu, layer);
    },
    releaseCpuCopy() {
      texture.image.data = new Uint8Array(0);
    },
  };
}
