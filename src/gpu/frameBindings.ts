import type { DrawQueue } from "./drawQueue";
import { DRAW_BYTES, FRAME_FLOATS } from "./uniforms";

type FrameGroup = { view: GPUTextureView; sampler: GPUSampler; group: GPUBindGroup };

/** CPU staging grows for all candidate meshes. GPU storage only grows for the
 * packed visible runs. A dynamic window at the final offset still needs DRAW_BYTES. */
class Stream {
  data: Float32Array;
  buffer?: GPUBuffer;
  constructor(
    private readonly label: string,
    initialFloats: number,
    private readonly padding = 0,
  ) {
    this.data = new Float32Array(initialFloats);
  }
  reserve(floats: number) {
    if (floats <= this.data.length) return;
    this.data = new Float32Array(2 ** Math.ceil(Math.log2(floats)));
  }
  upload(device: GPUDevice, bytes: number) {
    const resize = !this.buffer || this.buffer.size < bytes + this.padding;
    if (resize) {
      const capacity = 2 ** Math.ceil(Math.log2(Math.max(256, bytes)));
      const next = device.createBuffer({
        label: this.label,
        size: capacity + this.padding,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.buffer?.destroy();
      this.buffer = next;
    }
    if (bytes) device.queue.writeBuffer(this.buffer!, 0, this.data.buffer as ArrayBuffer, 0, bytes);
    return resize;
  }
}

/** Shadow, street, mirrors and display passes share the same binding layout.
 * A texture or view discarded during a resize must not pin its old group. */
export class FrameBindings {
  readonly frame = new Float32Array(FRAME_FLOATS);
  readonly params = new Stream("draw parameters", 65536, DRAW_BYTES);
  readonly models = new Stream("model matrices", 16384);
  private readonly uniform: GPUBuffer;
  private readonly comparison: GPUSampler;
  private groups = new WeakMap<GPUTexture, WeakMap<GPUTextureView, FrameGroup>>();

  constructor(
    private readonly device: GPUDevice,
    private readonly layout: GPUBindGroupLayout,
  ) {
    this.uniform = device.createBuffer({
      label: "frame",
      size: this.frame.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.comparison = device.createSampler({
      compare: "greater-equal",
      magFilter: "linear",
      minFilter: "linear",
    });
  }
  reserve(schedule: DrawQueue) {
    this.params.reserve(schedule.parameterBytes / 4);
    this.models.reserve(schedule.modelCount * 16);
  }
  upload(schedule: DrawQueue, shadow: GPUTexture, sky: { view: GPUTextureView; sampler: GPUSampler }) {
    const { device } = this;
    const resizedParams = this.params.upload(device, schedule.parameterBytes);
    const resizedModels = this.models.upload(device, schedule.modelCount * 64);
    device.queue.writeBuffer(this.uniform, 0, this.frame);
    if (resizedParams || resizedModels) this.groups = new WeakMap();
    let skies = this.groups.get(shadow);
    if (!skies) {
      skies = new WeakMap();
      this.groups.set(shadow, skies);
    }
    const { view, sampler } = sky;
    const cached = skies.get(view);
    if (cached && cached.sampler === sampler) return cached.group;
    const group = device.createBindGroup({
      label: "frame bindings",
      layout: this.layout,
      entries: [
        { binding: 0, resource: { buffer: this.uniform } },
        { binding: 1, resource: { buffer: this.params.buffer!, size: DRAW_BYTES } },
        { binding: 2, resource: shadow.createView() },
        { binding: 3, resource: this.comparison },
        { binding: 4, resource: view },
        { binding: 5, resource: sampler },
        { binding: 6, resource: { buffer: this.models.buffer! } },
      ],
    });
    skies.set(view, { view, sampler, group });
    return group;
  }
}
