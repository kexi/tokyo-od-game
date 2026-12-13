import {
  AdditiveBlending,
  BackSide,
  CustomBlending,
  DoubleSide,
  NoBlending,
  type Material,
} from "./material";
import { InstancedMesh, LineSegments, Sprite, type Mesh } from "./scene";
import { program, type PassKind } from "./program";
import { UniformLayout, type Node, type ShaderInputs } from "./shader";
import type { Images } from "./images";

export type Surface = {
  format: GPUTextureFormat;
  samples: number;
  depth: boolean;
  kind: PassKind;
  display: boolean;
  fog: Node | null;
};
type Compiled = { pipeline: GPURenderPipeline; layout?: GPUBindGroupLayout };
export type DrawState = Compiled & {
  names: string[];
  inputs: ShaderInputs;
  views: GPUTextureView[];
  group?: GPUBindGroup;
  fog: Node | null;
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

export class Pipelines {
  readonly shared = new UniformLayout();
  private byMaterial = new WeakMap<Material, Map<string, DrawState>>();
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
      ],
    });
  }
  private layout(inputs: ShaderInputs) {
    const key = inputs.textures
      .map((n) => (n.dimension === "2d-array" ? "a" : n.dimension === "3d" ? "3" : "t"))
      .join("");
    const existing = this.layouts.get(key);
    if (existing) return existing;
    const entries: GPUBindGroupLayoutEntry[] = [];
    const visibility = GPUShaderStage.FRAGMENT;
    for (const t of key) {
      entries.push({
        binding: entries.length,
        visibility,
        texture: { viewDimension: t === "a" ? "2d-array" : t === "3" ? "3d" : "2d" },
      });
      entries.push({ binding: entries.length, visibility, sampler: {} });
    }
    const textures = key ? this.device.createBindGroupLayout({ entries }) : undefined;
    const pipeline = this.device.createPipelineLayout({
      bindGroupLayouts: textures ? [this.frameLayout, textures] : [this.frameLayout],
    });
    const result = { pipeline, textures };
    this.layouts.set(key, result);
    return result;
  }
  state(mesh: Mesh, m: Material, s: Surface): DrawState {
    const instanced = mesh instanceof InstancedMesh;
    const lines = mesh instanceof LineSegments || m.wireframe;
    const a = mesh.geometry.attributes;
    const features =
      (a.normal ? 1 : 0) +
      (a.uv ? 2 : 0) +
      (instanced ? 4 : 0) +
      (instanced && mesh.instanceColor ? 8 : 0) +
      (mesh instanceof Sprite ? 16 : 0) +
      (lines ? 32 : 0) +
      (m.vertexColors ? (a.color?.itemSize ?? 0) * 64 : 0);
    // The left and right wheels share both their material and geometry, but one is mirrored.
    const mirrored =
      s.kind === "mesh" && !lines && !(mesh instanceof Sprite) && mesh.matrixWorld.determinant() < 0;
    const fixedSprite = mesh instanceof Sprite && !m.sizeAttenuation;
    const flags = `${s.kind}/${s.format}/${s.samples}/${+s.depth}/${+s.display}/${features}/${m.side}/${+m.transparent}/${m.blending}/${+m.depthWrite}/${+m.depthTest}/${+m.wireframe}/${+mirrored}/${+fixedSprite}`;
    const key = `${flags}/${m.version}/${m.map?.id}/${+!!s.fog}`;
    let states = this.byMaterial.get(m);
    if (!states) {
      states = new Map();
      this.byMaterial.set(m, states);
    }
    const found = states.get(key);
    if (found && found.fog === s.fog) return found;
    const { code, names, buffers, inputs } = program(mesh, m, s.kind, s.fog, s.display, this.shared);
    const shadow = s.kind === "shadow";
    const cutsShadow = shadow && (m.alphaTest > 0 || m.maskNode !== null);
    const blend = blendState(m);
    const slope = m.polygonOffset ? m.polygonOffsetFactor : 0;
    const bias = m.polygonOffset ? Math.round(m.polygonOffsetUnits) : 0;
    const compiledKey = flags + JSON.stringify([blend, bias, slope, buffers, m.colorWrite]) + code;
    let compiled = this.compiled.get(compiledKey);
    if (!compiled) {
      const layout = this.layout(inputs);
      const label = m.name || m.customProgramCacheKey();
      let module = this.modules.get(code);
      if (!module) {
        module = this.device.createShaderModule({ code, label });
        this.modules.set(code, module);
      }
      const pipeline = this.device.createRenderPipeline({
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
      });
      compiled = { pipeline, layout: layout.textures };
      this.compiled.set(compiledKey, compiled);
    }
    const result = { ...compiled, names, inputs, views: [], fog: s.fog };
    if (states.size >= 12) states.clear();
    states.set(key, result);
    return result;
  }
  bind(state: DrawState, images: Images, material: Material) {
    if (!state.layout) return;
    const textures = state.inputs.textures;
    let changed = !state.group;
    for (let i = 0; i < textures.length; i++) {
      const view = images.get(textures[i].valueFor(material)).view;
      if (state.views[i] !== view) {
        state.views[i] = view;
        changed = true;
      }
    }
    if (changed) {
      const entries: GPUBindGroupEntry[] = [];
      for (const node of textures) {
        const { view, sampler } = images.get(node.valueFor(material));
        entries.push(
          { binding: entries.length, resource: view },
          { binding: entries.length + 1, resource: sampler },
        );
      }
      state.group = this.device.createBindGroup({ layout: state.layout, entries });
    }
    return state.group;
  }
}
