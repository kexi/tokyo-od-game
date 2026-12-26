import type { Images } from "./images";
import { HalfFloatType, type RenderTarget } from "./material";
import type { Color } from "./math";
import type { Surface } from "./pipelines";
import type { PassKind } from "./program";
import type { Node } from "./shader";

export type Keep = { readonly samples: boolean; readonly depth: boolean };
export const KEEP_ALL: Keep = { samples: true, depth: true };
export const KEEP_SAMPLES: Keep = { samples: true, depth: false };
export const KEEP_DEPTH: Keep = { samples: false, depth: true };
export const KEEP_PICTURE: Keep = { samples: false, depth: false };

/** Both the pipeline and the render pass read this same description. A full-screen
 * resolve can bypass MSAA and leave depth alone. An overlay that will be drawn
 * into again must preserve the original samples, even though it doesn't need depth. */
export class RenderPasses {
  private readonly attachments = new WeakMap<GPUTexture, GPUTextureView>();
  private canvas?: { depth: GPUTexture; msaa?: GPUTexture };
  constructor(
    private readonly device: GPUDevice,
    private readonly context: GPUCanvasContext,
    private readonly format: GPUTextureFormat,
    private readonly samples: number,
    private readonly images: Images,
  ) {}

  describe(kind: PassKind, target: RenderTarget | null, fog: Node | null, keep: Keep): Surface {
    const shadow = kind === "shadow";
    const resolve = kind === "quad" && (!target || !keep.samples);
    const format = target?.texture.type === HalfFloatType ? "rgba16float" : "rgba8unorm";
    return {
      kind,
      format: target ? format : this.format,
      samples: shadow || resolve ? 1 : (target?.samples ?? this.samples),
      depth: shadow || (kind === "mesh" && (target?.depthBuffer ?? true)),
      display: !target,
      fog,
    };
  }

  private view(texture: GPUTexture) {
    let view = this.attachments.get(texture);
    if (view) return view;
    // A sampled texture view may include mip levels. An attachment must select just level zero.
    view = texture.createView({ mipLevelCount: 1 });
    this.attachments.set(texture, view);
    return view;
  }

  resize() {
    this.canvas?.depth.destroy();
    this.canvas?.msaa?.destroy();
    this.canvas = undefined;
  }

  private canvasBuffers(dst: GPUTexture) {
    const cached = this.canvas;
    if (cached && cached.depth.width === dst.width && cached.depth.height === dst.height) return cached;
    this.resize();
    const make = (format: GPUTextureFormat) =>
      this.device.createTexture({
        size: [dst.width, dst.height],
        format,
        sampleCount: this.samples,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    const depth = make("depth32float");
    const msaa = this.samples > 1 ? make(this.format) : undefined;
    return (this.canvas = { depth, msaa });
  }

  begin(
    encoder: GPUCommandEncoder,
    surface: Surface,
    target: RenderTarget | null,
    shadowMap: GPUTexture | undefined,
    keep: Keep,
    colour: Color,
    alpha: number,
    clearColour: boolean,
    clearDepth: boolean,
    occlusionQuerySet?: GPUQuerySet,
  ) {
    const depthAttachment = (
      texture: GPUTexture,
      clear: boolean,
      store: boolean,
    ): GPURenderPassDepthStencilAttachment => ({
      view: this.view(texture),
      depthClearValue: 0,
      depthLoadOp: clear ? "clear" : "load",
      depthStoreOp: store ? "store" : "discard",
    });
    const shadow = surface.kind === "shadow";
    if (shadow) {
      if (!shadowMap) throw new Error("Expected a shadow depth attachment");
      return encoder.beginRenderPass({
        label: "shadow",
        colorAttachments: [],
        occlusionQuerySet,
        depthStencilAttachment: depthAttachment(shadowMap, true, true),
      });
    }
    const offscreen = target ? this.images.get(target.texture) : undefined;
    const dst = offscreen?.texture ?? this.context.getCurrentTexture();
    const buffers = offscreen ?? (surface.depth || surface.samples > 1 ? this.canvasBuffers(dst) : undefined);
    const msaa = surface.samples > 1 ? buffers?.msaa : undefined;
    const depth = surface.depth ? buffers?.depth : undefined;
    const missing = (surface.samples > 1 && !msaa) || (surface.depth && !depth);
    if (missing) throw new Error("Missing WebGPU pass attachment");
    return encoder.beginRenderPass({
      label: surface.kind,
      occlusionQuerySet,
      colorAttachments: [
        {
          view: this.view(msaa ?? dst),
          resolveTarget: msaa ? this.view(dst) : undefined,
          loadOp: clearColour ? "clear" : "load",
          storeOp: msaa && !keep.samples ? "discard" : "store",
          clearValue: [colour.r, colour.g, colour.b, alpha],
        },
      ],
      depthStencilAttachment: depth && depthAttachment(depth, clearDepth, keep.depth),
    });
  }
}
