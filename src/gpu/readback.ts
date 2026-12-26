import { unpackRows } from "./images";

// Exposure and the flare read tiny targets often. Reuse an unmapped buffer of the
// right size only after its caller has a separate copy. Don't retain full-size captures.
const MAX_RETAINED_BYTES = 64 * 1024;
const MAX_IDLE = 4;

export class Readback {
  private readonly idle: GPUBuffer[] = [];
  constructor(private readonly device: GPUDevice) {}

  async rgba8(texture: GPUTexture, x: number, y: number, width: number, height: number) {
    const invalid =
      ![x, y, width, height].every(Number.isInteger) ||
      x < 0 ||
      y < 0 ||
      width < 1 ||
      height < 1 ||
      x + width > texture.width ||
      y + height > texture.height;
    if (invalid) throw new RangeError("Readback rectangle outside render target");
    const unsupported = texture.format !== "rgba8unorm" && texture.format !== "rgba8unorm-srgb";
    if (unsupported) throw new Error("Readback requires a resolved RGBA8 target");
    const bytesPerRow = Math.ceil(width / 64) * 256;
    const size = bytesPerRow * height;
    const index = this.idle.findIndex((b) => b.size === size);
    const buffer =
      index < 0
        ? this.device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
        : this.idle.splice(index, 1)[0];
    let pooled = false;
    try {
      const encoder = this.device.createCommandEncoder({ label: "readback" });
      encoder.copyTextureToBuffer({ texture, origin: [x, y] }, { buffer, bytesPerRow }, [width, height]);
      this.device.queue.submit([encoder.finish()]);
      await buffer.mapAsync(GPUMapMode.READ);
      const pixels = unpackRows(new Uint8Array(buffer.getMappedRange()), width, height);
      buffer.unmap();
      pooled = size <= MAX_RETAINED_BYTES && this.idle.length < MAX_IDLE;
      if (pooled) this.idle.push(buffer);
      return pixels;
    } finally {
      if (!pooled) buffer.destroy();
    }
  }
}
