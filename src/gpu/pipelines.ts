import {
  AdditiveBlending,
  BackSide,
  CustomBlending,
  DoubleSide,
  NoBlending,
  type Material,
} from "./material";
import { InstancedBufferGeometry } from "./geometry";
import { InstancedMesh, LineSegments, Sprite, type Mesh } from "./scene";
import { program, type PassKind } from "./program";
import { DepthNode, UniformLayout, type Node, type ShaderInputs, type TextureNode } from "./shader";
import type { Images } from "./images";

export type Surface = {
  format: GPUTextureFormat;
  samples: number;
  depth: boolean;
  kind: PassKind;
  display: boolean;
  fog: Node | null;
  /** Its number in Pipelines, filled in by the first draw. */
  id?: number;
};
/** One pipeline, shared by every material whose program and fixed state come out the same. */
class Compiled {
  private made?: GPURenderPipeline;
  private pending?: Promise<void>;
  constructor(
    readonly id: number,
    private readonly device: GPUDevice,
    private readonly descriptor: GPURenderPipelineDescriptor,
    readonly layout?: GPUBindGroupLayout,
  ) {}
  /** For a draw: made at once, on the GPU's own time, when nobody asked for it before. */
  get pipeline() {
    return (this.made ??= this.device.createRenderPipeline(this.descriptor));
  }
  /**
   * Built off the frame's path (createRenderPipelineAsync), for compileAsync. A pipeline that a draw
   * needs before this is done is made a second time there; both are the same to the GPU. A refused
   * one resolves too: the draw then makes it again and its error reaches the log as any other.
   */
  ready(): Promise<void> {
    if (this.made) return Promise.resolve();
    this.pending ??= this.device.createRenderPipelineAsync(this.descriptor).then(
      (pipeline) => void (this.made ??= pipeline),
      () => void this.pipeline,
    );
    return this.pending;
  }
}
export type DrawState = {
  compiled: Compiled;
  names: string[];
  inputs: ShaderInputs;
  views: GPUTextureView[];
  group?: GPUBindGroup;
  fog: Node | null;
  /** The parameters hold the mesh's matrix too: no two meshes share a block. */
  blockPerMesh: boolean;
  /** false: the program reads nothing of the material, whatever block is bound. */
  readsParams: boolean;
  /** Bytes of a draw's parameters, rounded up to a dynamic offset's alignment. */
  stride: number;
  /** The material as this was built for: another version or map needs another program. */
  version: number;
  map: number | undefined;
};

const factor = (value: number) => (value ? "one" : "zero");
function blendState(m: Material): GPUBlendState | undefined {
  if (m.blending === NoBlending) return;
  if (m.blending === CustomBlending) {
    return {
      color: { srcFactor: factor(m.blendSrc), dstFactor: factor(m.blendDst) },
      alpha: { srcFactor: factor(m.blendSrcAlpha), dstFactor: factor(m.blendDstAlpha) },
    };
  }
  const add = m.blending === AdditiveBlending;
  if (!m.transparent && !add) return;
  const dstFactor = add ? "one" : "one-minus-src-alpha";
  return {
    color: { srcFactor: m.premultipliedAlpha ? "one" : "src-alpha", dstFactor },
    alpha: { srcFactor: "one", dstFactor },
  };
}

/** Whether a transform turns the triangles over (a negative determinant of its 3 × 3 part). */
function mirrors(e: ArrayLike<number>) {
  return (
    e[0] * (e[5] * e[10] - e[6] * e[9]) -
      e[4] * (e[1] * e[10] - e[2] * e[9]) +
      e[8] * (e[1] * e[6] - e[2] * e[5]) <
    0
  );
}

/** What a texture's binding looks like, by the letter its layout is kept under. */
const TEXTURE_LAYOUTS: Record<string, GPUTextureBindingLayout> = {
  t: {},
  a: { viewDimension: "2d-array" },
  "3": { viewDimension: "3d" },
  d: { sampleType: "depth" },
  m: { sampleType: "depth", multisampled: true },
};
function layoutOf(node: TextureNode) {
  if (node instanceof DepthNode) return node.target.samples > 1 ? "m" : "d";
  return node.dimension === "2d-array" ? "a" : node.dimension === "3d" ? "3" : "t";
}
function viewOf(node: TextureNode, images: Images, material: Material) {
  const image = images.get(node.valueFor(material));
  if (!(node instanceof DepthNode)) return image.view;
  if (!image.depthView) throw new Error("A target's depth is read, but it is not made with readsDepth");
  return image.depthView;
}

export class Pipelines {
  readonly shared = new UniformLayout();
  private byMaterial = new WeakMap<Material, Map<number, DrawState>>();
  private surfaces = new Map<string, number>();
  private compiled = new Map<string, Compiled>();
  private layouts = new Map<string, { pipeline: GPUPipelineLayout; textures?: GPUBindGroupLayout }>();
  private modules = new Map<string, GPUShaderModule>();
  readonly frameLayout: GPUBindGroupLayout;
  constructor(private device: GPUDevice) {
    const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    this.frameLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: both, buffer: { type: "uniform" } },
        { binding: 1, visibility: both, buffer: { type: "read-only-storage", hasDynamicOffset: true } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 6, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      ],
    });
  }
  private layout(inputs: ShaderInputs) {
    const key = inputs.textures.map(layoutOf).join("");
    const existing = this.layouts.get(key);
    if (existing) return existing;
    const entries: GPUBindGroupLayoutEntry[] = [];
    const visibility = GPUShaderStage.FRAGMENT;
    // A texture's bindings are 2i and 2i + 1, its sampler (program.ts): a depth has none.
    for (const [i, node] of inputs.textures.entries()) {
      entries.push({ binding: i * 2, visibility, texture: TEXTURE_LAYOUTS[key[i]] });
      if (!(node instanceof DepthNode)) entries.push({ binding: i * 2 + 1, visibility, sampler: {} });
    }
    const textures = key ? this.device.createBindGroupLayout({ entries }) : undefined;
    const pipeline = this.device.createPipelineLayout({
      bindGroupLayouts: textures ? [this.frameLayout, textures] : [this.frameLayout],
    });
    const result = { pipeline, textures };
    this.layouts.set(key, result);
    return result;
  }
  /** A small number for what of a surface picks the pipeline (the fog is compared by itself). */
  private surfaceId(s: Surface) {
    const key = `${s.kind}/${s.format}/${s.samples}/${+s.depth}/${+s.display}/${+!!s.fog}`;
    let id = this.surfaces.get(key);
    if (id === undefined) {
      id = this.surfaces.size;
      this.surfaces.set(key, id);
    }
    return id;
  }
  /**
   * The pipeline and inputs that draw this mesh with this material on this surface. Asked for every
   * draw of every pass, so what decides is packed into one number instead of being spelled out.
   */
  state(mesh: Mesh, m: Material, s: Surface): DrawState {
    s.id ??= this.surfaceId(s);
    const instanced = mesh instanceof InstancedMesh;
    const sprite = mesh instanceof Sprite;
    const lines = mesh instanceof LineSegments || m.wireframe;
    const a = mesh.geometry.attributes;
    // The left and right wheels share both their material and geometry, but one is mirrored.
    const mirrored = s.kind === "mesh" && !lines && !sprite && mirrors(mesh.matrixWorld.elements);
    const fixedSprite = sprite && !m.sizeAttenuation;
    const key =
      (a.normal ? 1 : 0) +
      (a.uv ? 2 : 0) +
      (instanced ? 4 : 0) +
      (instanced && mesh.instanceColor ? 8 : 0) +
      (sprite ? 16 : 0) +
      (lines ? 32 : 0) +
      (m.vertexColors ? (a.color?.itemSize ?? 0) << 6 : 0) + // 3 bits
      (mirrored ? 1 << 9 : 0) +
      (fixedSprite ? 1 << 10 : 0) +
      (mesh.geometry instanceof InstancedBufferGeometry ? 1 << 19 : 0) +
      (m.transparent ? 1 << 11 : 0) +
      (m.depthWrite ? 1 << 12 : 0) +
      (m.depthTest ? 1 << 13 : 0) +
      (m.wireframe ? 1 << 14 : 0) +
      (m.side << 15) + // 2 bits
      (m.blending << 17) + // 2 bits
      s.id * (1 << 20);
    let states = this.byMaterial.get(m);
    if (!states) {
      states = new Map();
      this.byMaterial.set(m, states);
    }
    const found = states.get(key);
    if (found && found.fog === s.fog && found.version === m.version && found.map === m.map?.id) return found;
    const built = program(mesh, m, s.kind, s.fog, s.display, this.shared);
    const { code, names, buffers, inputs } = built;
    const shadow = s.kind === "shadow";
    const cutsShadow = shadow && (m.alphaTest > 0 || m.maskNode !== null);
    const blend = blendState(m);
    const slope = m.polygonOffset ? m.polygonOffsetFactor : 0;
    const bias = m.polygonOffset ? Math.round(m.polygonOffsetUnits) : 0;
    const compiledKey = key + JSON.stringify([blend, bias, slope, buffers, m.colorWrite]) + code;
    let compiled = this.compiled.get(compiledKey);
    if (!compiled) {
      const layout = this.layout(inputs);
      const label = m.name || m.customProgramCacheKey();
      let module = this.modules.get(code);
      if (!module) {
        module = this.device.createShaderModule({ code, label });
        this.modules.set(code, module);
      }
      const descriptor: GPURenderPipelineDescriptor = {
        label,
        layout: layout.pipeline,
        vertex: { module, buffers },
        // A shadow caster cut out by its alpha keeps a fragment stage (it discards), with no colour.
        fragment:
          shadow && !cutsShadow
            ? undefined
            : {
                module,
                targets: shadow
                  ? []
                  : [{ format: s.format, blend, writeMask: m.colorWrite ? GPUColorWrite.ALL : 0 }],
              },
        primitive: {
          topology: lines ? "line-list" : "triangle-list",
          frontFace: mirrored ? "cw" : "ccw",
          cullMode:
            s.kind !== "mesh" || lines || m.side === DoubleSide
              ? "none"
              : m.side === BackSide
                ? "front"
                : "back",
        },
        multisample: { count: s.samples },
        depthStencil: s.depth
          ? {
              format: "depth32float",
              depthWriteEnabled: shadow || m.depthWrite,
              depthCompare: shadow || m.depthTest ? "greater-equal" : "always",
              depthBias: lines ? 0 : bias,
              depthBiasSlopeScale: lines ? 0 : slope,
            }
          : undefined,
      };
      compiled = new Compiled(this.compiled.size, this.device, descriptor, layout.textures);
      this.compiled.set(compiledKey, compiled);
    }
    const result = {
      compiled,
      names,
      inputs,
      views: [],
      fog: s.fog,
      blockPerMesh: built.blockPerMesh,
      readsParams: built.readsParams,
      stride: Math.ceil((inputs.slots * 16) / 256) * 256,
      version: m.version,
      map: m.map?.id,
    };
    states.set(key, result);
    return result;
  }
  bind(state: DrawState, images: Images, material: Material) {
    const { layout } = state.compiled;
    if (!layout) return;
    const textures = state.inputs.textures;
    let changed = !state.group;
    for (let i = 0; i < textures.length; i++) {
      const view = viewOf(textures[i], images, material);
      if (state.views[i] !== view) {
        state.views[i] = view;
        changed = true;
      }
    }
    if (changed) {
      const entries: GPUBindGroupEntry[] = [];
      for (const [i, node] of textures.entries()) {
        entries.push({ binding: i * 2, resource: state.views[i] });
        if (node instanceof DepthNode) continue;
        entries.push({ binding: i * 2 + 1, resource: images.get(node.valueFor(material)).sampler });
      }
      state.group = this.device.createBindGroup({ layout, entries });
    }
    return state.group;
  }
}
