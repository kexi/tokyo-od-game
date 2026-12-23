/** Whether any part of the meshes that carry one (`Mesh.occlusion`) shows in one camera's picture. */
export class OcclusionQuery {
  /** The view asked about, or null for none: mirrors and photos draw the same meshes. */
  camera: object | null = null;
  /**
   * The last answer. It comes a few frames after the pass it is about, and is about the pixels left
   * once all that was drawn before them hides them: give the meshes a renderOrder past the rest's.
   */
  seen = true;
  private gpu: { set: GPUQuerySet; result: GPUBuffer; answer: GPUBuffer } | null = null;
  private isWaiting = false;

  /** What a pass that is to ask needs, or null while the last answer is on its way. */
  ask(device: GPUDevice): GPUQuerySet | null {
    if (this.isWaiting) return null;
    this.gpu ??= {
      set: device.createQuerySet({ type: "occlusion", count: 1 }),
      result: device.createBuffer({
        size: 8,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      }),
      answer: device.createBuffer({ size: 8, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }),
    };
    return this.gpu.set;
  }

  /** After the pass, in its encoder. */
  resolve(encoder: GPUCommandEncoder): void {
    const { set, result, answer } = this.gpu!;
    encoder.resolveQuerySet(set, 0, 1, result, 0);
    encoder.copyBufferToBuffer(result, 0, answer, 0, 8);
  }

  /** After the submit. */
  read(): void {
    const { answer } = this.gpu!;
    this.isWaiting = true;
    void answer
      .mapAsync(GPUMapMode.READ)
      .then(() => {
        const [low, high] = new Uint32Array(answer.getMappedRange());
        this.seen = low > 0 || high > 0;
        answer.unmap();
        this.isWaiting = false;
      })
      // Disposed of, or the device is lost: nothing is asked again, and the meshes count as seen.
      .catch(() => {
        this.seen = true;
      });
  }

  dispose(): void {
    this.camera = null;
    this.gpu?.set.destroy();
    this.gpu?.result.destroy();
    this.gpu?.answer.destroy();
    this.gpu = null;
  }
}
