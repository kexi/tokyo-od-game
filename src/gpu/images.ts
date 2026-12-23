import {
  Data3DTexture,
  DataArrayTexture,
  DataTexture,
  NearestFilter,
  FramebufferTexture,
  HalfFloatType,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
} from "./material";

type ImageResource = {
  texture: GPUTexture;
  view: GPUTextureView;
  sampler: GPUSampler;
  version: number;
  msaa?: GPUTexture;
  depth?: GPUTexture;
  /** The depth for a shader to read (RenderTarget readsDepth). */
  depthView?: GPUTextureView;
};

const mipShader = `
@group(0) @binding(0) var src:texture_2d<f32>;
@group(0) @binding(1) var smp:sampler;
struct V { @builtin(position) clip:vec4f, @location(0) uv:vec2f }
@vertex fn vs(@builtin(vertex_index) i:u32)->V{
 let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
 return V(vec4f(uv*vec2f(2,-2)+vec2f(-1,1),0,1),uv);
}
@fragment fn fs(v:V)->@location(0) vec4f{return textureSample(src,smp,v.uv);}
`;

export class Images {
  count = 0;
  private readonly cache = new WeakMap<Texture, ImageResource>();
  private readonly mips = new Map<GPUTextureFormat, GPURenderPipeline>();
  private readonly samplers = new Map<string, GPUSampler>();
  constructor(private readonly device: GPUDevice) {}
  private sampler(t: Texture) {
    const wrapR = t instanceof Data3DTexture ? t.wrapR : 0;
    const nearest = t.magFilter === NearestFilter;
    const code = [t.wrapS, t.wrapT, wrapR, t.anisotropy, +nearest].join("/");
    let s = this.samplers.get(code);
    if (!s) {
      const filter = nearest ? "nearest" : "linear";
      s = this.device.createSampler({
        addressModeU: t.wrapS === RepeatWrapping ? "repeat" : "clamp-to-edge",
        addressModeV: t.wrapT === RepeatWrapping ? "repeat" : "clamp-to-edge",
        addressModeW: wrapR === RepeatWrapping ? "repeat" : "clamp-to-edge",
        magFilter: filter,
        minFilter: filter,
        mipmapFilter: nearest ? "nearest" : "linear",
        // Anisotropic filtering requires linear filters.
        maxAnisotropy: nearest ? 1 : Math.min(16, Math.max(1, t.anisotropy)),
      });
      this.samplers.set(code, s);
    }
    return s;
  }
  private release(t: Texture) {
    const old = this.cache.get(t);
    if (!old) return;
    this.cache.delete(t);
    this.count--;
    old.texture.destroy();
    old.msaa?.destroy();
    old.depth?.destroy();
  }
  get(t: Texture): ImageResource {
    let entry = this.cache.get(t);
    if (entry?.version === t.version) return entry;
    const image = t.image;
    const width = Math.max(1, image.width),
      height = Math.max(1, image.height);
    const layers = "depth" in image ? (image.depth ?? 1) : 1;
    const is3d = t instanceof Data3DTexture;
    const format: GPUTextureFormat =
      t.type === HalfFloatType
        ? "rgba16float"
        : t.format === 1
          ? "r8unorm"
          : t.format === 2
            ? "rg8unorm"
            : t.colorSpace === SRGBColorSpace
              ? "rgba8unorm-srgb"
              : "rgba8unorm";
    const size = [width, height, layers];
    const mipLevelCount = t.generateMipmaps && !is3d ? Math.floor(Math.log2(Math.max(width, height))) + 1 : 1;
    const resize =
      entry &&
      (entry.texture.width !== width ||
        entry.texture.height !== height ||
        entry.texture.format !== format ||
        entry.texture.mipLevelCount !== mipLevelCount);
    if (!entry || resize) {
      if (entry) this.release(t);
      else t.addEventListener("dispose", () => this.release(t));
      const attachment = GPUTextureUsage.RENDER_ATTACHMENT;
      const texture = this.device.createTexture({
        size,
        dimension: is3d ? "3d" : "2d",
        format,
        mipLevelCount,
        usage:
          attachment | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      });
      entry = {
        texture,
        view: texture.createView({
          dimension: is3d ? "3d" : t instanceof DataArrayTexture ? "2d-array" : "2d",
        }),
        sampler: this.sampler(t),
        version: t.version,
      };
      const target = t.target;
      if (target) {
        const sampleCount = target.samples;
        if (sampleCount > 1)
          entry.msaa = this.device.createTexture({ size, format, sampleCount, usage: attachment });
        if (target.depthBuffer) {
          entry.depth = this.device.createTexture({
            size,
            format: "depth32float",
            sampleCount,
            usage: target.readsDepth ? attachment | GPUTextureUsage.TEXTURE_BINDING : attachment,
          });
          if (target.readsDepth) entry.depthView = entry.depth.createView();
        }
      }
      this.cache.set(t, entry);
      this.count++;
    }
    entry.version = t.version;
    if (t instanceof FramebufferTexture) return entry;
    const dst = { texture: entry.texture };
    const data = "data" in image ? image.data : undefined;
    if ((t instanceof DataTexture || is3d) && data && data.byteLength > 0) {
      const texel = data.BYTES_PER_ELEMENT * (t.type === HalfFloatType ? 4 : t.format);
      this.device.queue.writeTexture(
        dst,
        data as Uint8Array<ArrayBuffer>,
        { bytesPerRow: width * texel, rowsPerImage: height },
        size,
      );
    } else if (
      image instanceof HTMLCanvasElement ||
      image instanceof ImageBitmap ||
      image instanceof HTMLImageElement
    ) {
      this.device.queue.copyExternalImageToTexture({ source: image, flipY: t.flipY }, dst, size);
    } else {
      this.device.queue.writeTexture(dst, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
    }
    if (mipLevelCount > 1) {
      const encoder = this.device.createCommandEncoder();
      this.filter(encoder, entry);
      this.device.queue.submit([encoder.finish()]);
    }
    return entry;
  }
  filter(encoder: GPUCommandEncoder, entry: ImageResource) {
    const { texture, sampler } = entry;
    if (texture.mipLevelCount === 1) return;
    let pipeline = this.mips.get(texture.format);
    if (!pipeline) {
      const module = this.device.createShaderModule({ code: mipShader });
      pipeline = this.device.createRenderPipeline({
        layout: "auto",
        vertex: { module },
        fragment: { module, targets: [{ format: texture.format }] },
      });
      this.mips.set(texture.format, pipeline);
    }
    for (let layer = 0; layer < texture.depthOrArrayLayers; layer++) {
      const mip = (level: number) =>
        texture.createView({
          baseArrayLayer: layer,
          arrayLayerCount: 1,
          dimension: "2d",
          baseMipLevel: level,
          mipLevelCount: 1,
        });
      let src = mip(0);
      for (let i = 1; i < texture.mipLevelCount; i++) {
        const dst = mip(i);
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: dst, loadOp: "clear", storeOp: "store" }],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(
          0,
          this.device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: src },
              { binding: 1, resource: sampler },
            ],
          }),
        );
        pass.draw(3);
        pass.end();
        src = dst;
      }
    }
  }
}

export function unpackRows(bytes: Uint8Array, width: number, height: number) {
  const row = width * 4,
    stride = Math.ceil(row / 256) * 256;
  const result = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) result.set(bytes.subarray(y * stride, y * stride + row), y * row);
  return result;
}
