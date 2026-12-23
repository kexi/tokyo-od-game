import { warn } from "../log";
import { BufferGeometry } from "./geometry";
import { Images, unpackRows } from "./images";
import { Color, Frustum, Matrix4, Vector2, Vector3 } from "./math";
import { HalfFloatType, Material, NoBlending, RenderTarget, Texture } from "./material";
import {
  Camera,
  DirectionalLight,
  InstancedMesh,
  Light,
  LineSegments,
  Mesh,
  Scene,
  Sprite,
  type Object3D,
} from "./scene";
import type { OcclusionQuery } from "./occlusion";
import { Pipelines, type DrawState, type Surface } from "./pipelines";
import type { PassKind } from "./program";
import { DRAW_BYTES, drawData, FRAME_FLOATS, frameData, setPassCamera } from "./uniforms";
import { Vertices } from "./vertices";
import { ACESFilmicToneMapping, type Node, type ToneMapping } from "./shader";

/**
 * What a later pass into the same target still needs of this one, beside its picture (the resolved
 * texture, always written): the multisampled colour, to draw over it, and the depth, to test against.
 * Why ask: a tile-based GPU (Apple's, a phone's) holds both in its own memory during a pass, and each
 * one kept is written out to main memory and read back by the next: at 4 samples of half-float
 * colour and 32-bit depth, 48 bytes a pixel each way.
 */
export type Keep = { readonly samples: boolean; readonly depth: boolean };
export const KEEP_ALL: Keep = { samples: true, depth: true };
export const KEEP_SAMPLES: Keep = { samples: true, depth: false };
/** For a full-screen pass that reads the depth before anything is drawn over the picture. */
export const KEEP_DEPTH: Keep = { samples: false, depth: true };
/** The last pass into its target. */
export const KEEP_PICTURE: Keep = { samples: false, depth: false };

export class QuadMesh extends Mesh<BufferGeometry, Material> {
  readonly camera = new Camera();
  /** The sun whose shadow map, as it was last drawn, the pass reads (shader.ts sunVisibility). */
  sun: DirectionalLight | null = null;
  constructor(material: Material) {
    super(new BufferGeometry(), material);
    this.frustumCulled = false;
  }
  render(renderer: WebGPURenderer, keep?: Keep) {
    renderer.render(this, this.camera, keep);
  }
}
type Options = { canvas: HTMLCanvasElement; antialias: boolean; alpha?: boolean };
type Draw = {
  mesh: Mesh;
  material: Material;
  state: DrawState;
  start: number;
  count: number;
  /** Distance ahead of the camera. */
  z: number;
  transparent: number;
  /** Draws are kept together by this: the material, or in a shadow map the pipeline. */
  batch: number;
  /** One material's programs (a mirrored wheel's, a mesh's without uv) apart from each other. */
  variant: number;
  /** Where the material's block is in the parameters, in bytes. */
  offset: number;
  /** Where the mesh's matrix is in the models. */
  model: number;
};
type FrameGroup = {
  group: GPUBindGroup;
  params: GPUBuffer;
  models: GPUBuffer;
  shadow: GPUTexture;
  sky: GPUTextureView;
  sampler: GPUSampler;
};
/** With and without shadows, for the sky, the studio and a sky being swapped, and for full-screen passes. */
const FRAME_GROUPS = 8;
/** Opaque before transparent; opaque by material and front to back, transparent back to front. */
const order = (a: Draw, b: Draw) =>
  a.transparent - b.transparent ||
  a.mesh.renderOrder - b.mesh.renderOrder ||
  (a.transparent ? b.z - a.z : a.batch - b.batch || a.variant - b.variant || a.z - b.z);
const covers = (m: Material) => m.blending === NoBlending && !m.maskNode && m.alphaTest === 0;
const sameBatch = (a: Draw, b: Draw) =>
  a.batch === b.batch &&
  a.variant === b.variant &&
  a.transparent === b.transparent &&
  a.mesh.renderOrder === b.mesh.renderOrder;
let shared: GPUDevice | undefined;

export class WebGPURenderer {
  readonly domElement: HTMLCanvasElement;
  readonly samples: number;
  readonly shadowMap = { enabled: false };
  autoClear = true;
  autoClearColor = true;
  autoClearDepth = true;
  toneMappingExposure = 1;
  /** What renderOutput passes are built with (the scene's own direct draws to the canvas use ACES). */
  toneMapping: ToneMapping = ACESFilmicToneMapping;
  outputColorSpace = "srgb";
  readonly info = { memory: { geometries: 0, textures: 0 }, render: { calls: 0, triangles: 0 } };
  device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;
  private ratio = 1;
  /**
   * While set, opaque lit materials write 1 − the share of the reflected sky they took into the
   * target's alpha instead of their own (world/streetMirror.ts).
   */
  marksMirrors = false;
  private clearColor = new Color(0);
  private alpha = 1;
  private target: RenderTarget | null = null;
  private images!: Images;
  private vertices!: Vertices;
  private pipelines!: Pipelines;
  private shadow?: GPUTexture;
  private placeholder!: GPUTexture;
  private shadowSampler!: GPUSampler;
  private studio = new Texture();
  private canvasDepth?: GPUTexture;
  private canvasMsaa?: GPUTexture;
  private frame = new Float32Array(FRAME_FLOATS);
  private params = new Float32Array(65536);
  private frameBuffer!: GPUBuffer;
  private paramBuffer?: GPUBuffer;
  private models = new Float32Array(1024 * 16);
  private modelBuffer?: GPUBuffer;
  private readonly frustum = new Frustum();
  private readonly vp = new Matrix4();
  private readonly position = new Vector3();
  private readonly draws: Draw[] = [];
  /** The draws' objects, used again by every pass. */
  private readonly pool: Draw[] = [];
  private readonly byGeometry = new Map<BufferGeometry, Draw[]>();
  private readonly meshes: Mesh[] = [];
  private readonly lights: Light[] = [];
  /** The question the meshes of the pass being drawn ask, if its view is the one asked about. */
  private occlusion: OcclusionQuery | null = null;
  private readonly environment = new QuadMesh(new Material());
  private readonly dynamicOffset = new Uint32Array(1);
  private readonly frameGroups: FrameGroup[] = [];
  constructor(private options: Options) {
    this.domElement = options.canvas;
    this.samples = options.antialias ? 4 : 1;
  }
  static shared(opts: Options) {
    if (!shared) throw new Error("WebGPU has not started");
    const renderer = new WebGPURenderer(opts);
    renderer.configure(shared);
    return renderer;
  }
  async init() {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter)
      throw new Error("WebGPU を利用できません。HTTPS または localhost から対応ブラウザで開いてください。");
    const device = await adapter.requestDevice();
    const reported = new Set<string>();
    device.addEventListener("uncapturederror", (e) => {
      const error = e.error.message;
      if (reported.has(error) || reported.size >= 50) return;
      reported.add(error);
      warn("gpu_error", { error });
    });
    void device.lost.then((lost) => {
      if (shared === device) shared = undefined;
      warn("gpu_device_lost", { reason: lost.reason, error: lost.message });
    });
    this.configure(device);
    shared = device;
  }
  private configure(device: GPUDevice) {
    const context = this.domElement.getContext("webgpu");
    if (!context) throw new Error("WebGPU canvas unavailable");
    this.device = device;
    this.context = context;
    this.format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({
      device,
      format: this.format,
      alphaMode: this.options.alpha ? "premultiplied" : "opaque",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    this.images = new Images(device);
    this.vertices = new Vertices(device);
    this.pipelines = new Pipelines(device);
    this.frameBuffer = device.createBuffer({
      size: this.frame.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.placeholder = this.depth(1);
    this.shadowSampler = device.createSampler({
      compare: "greater-equal",
      magFilter: "linear",
      minFilter: "linear",
    });
  }
  private depth(n: number) {
    return this.device.createTexture({
      size: [n, n],
      format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
  }
  setPixelRatio(ratio: number) {
    this.ratio = ratio;
  }
  setSize(w: number, h: number, style = true) {
    const max = this.device.limits.maxTextureDimension2D;
    const scale = Math.min(this.ratio, max / Math.max(1, w, h));
    const width = Math.max(1, Math.floor(w * scale)),
      height = Math.max(1, Math.floor(h * scale));
    const canvas = this.domElement;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      this.canvasDepth?.destroy();
      this.canvasMsaa?.destroy();
      this.canvasDepth = this.canvasMsaa = undefined;
    }
    if (style) {
      canvas.style.width = w + "px";
      canvas.style.height = h + "px";
    }
  }
  getSize(out: Vector2) {
    return this.getDrawingBufferSize(out).multiplyScalar(1 / this.ratio);
  }
  getDrawingBufferSize(out: Vector2) {
    return out.set(this.domElement.width, this.domElement.height);
  }
  getMaxAnisotropy() {
    return 16;
  }
  /** The texture on the GPU, made and uploaded now if no draw has needed it yet. */
  gpuTexture(texture: Texture): GPUTexture {
    return this.images.get(texture).texture;
  }
  setRenderTarget(t: RenderTarget | null) {
    this.target = t;
  }
  getRenderTarget() {
    return this.target;
  }
  getClearColor(c: Color) {
    return c.copy(this.clearColor);
  }
  getClearAlpha() {
    return this.alpha;
  }
  setClearColor(c: number | Color, a = 1) {
    this.clearColor.set(c);
    this.alpha = a;
  }
  private surface(kind: PassKind, scene: Object3D, keep = KEEP_ALL): Surface {
    const target = this.target;
    const fog = (scene as { fogNode?: Node }).fogNode ?? null;
    return {
      kind,
      format: target ? (target.texture.type === HalfFloatType ? "rgba16float" : "rgba8unorm") : this.format,
      samples:
        kind === "shadow" || (kind === "quad" && (!target || !keep.samples))
          ? 1
          : (target?.samples ?? this.samples),
      // A full-screen pass neither tests nor writes depth: what the target holds stays as it is.
      depth: kind === "shadow" || (kind === "mesh" && (target?.depthBuffer ?? true)),
      display: !target,
      fog,
    };
  }
  /**
   * Builds what drawing `obj` into the current target takes, off the frame's path. What to build is
   * collected before this returns: `obj` may change or go at once.
   */
  compileAsync(obj: Object3D, _cam: Camera, scene: Object3D | null = obj, keep = KEEP_ALL): Promise<void> {
    const surface = this.surface(obj instanceof QuadMesh ? "quad" : "mesh", scene ?? obj, keep);
    const pending: Array<Promise<void>> = [];
    obj.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material])
        pending.push(this.pipelines.state(o, m, surface).compiled.ready());
    });
    return Promise.all(pending).then(() => undefined);
  }
  renderEnvironment(m: Material, target: RenderTarget) {
    const old = this.target;
    this.environment.material = m;
    this.target = target;
    this.find(this.environment, this.environment.camera);
    try {
      this.draw(this.environment, this.environment.camera, "sky", KEEP_ALL);
    } finally {
      this.target = old;
    }
  }
  clear(color = true, depth = true, _stencil = true) {
    const encoder = this.device.createCommandEncoder();
    this.pass(encoder, "mesh", color, depth, null, KEEP_ALL).end();
    this.device.queue.submit([encoder.finish()]);
  }
  private find(root: Object3D, camera: Camera) {
    this.meshes.length = this.lights.length = 0;
    this.walk(root);
    let n = 0;
    for (const light of this.lights) if (light.layers.test(camera.layers)) this.lights[n++] = light;
    this.lights.length = n;
  }
  render(root: Object3D, camera: Camera, keep = KEEP_ALL) {
    // A caller that draws several views of one pose updates the scene once itself (render/sceneMatrices.ts).
    if (root.matrixWorldAutoUpdate) root.updateMatrixWorld();
    camera.updateWorldMatrix(true, false);
    this.find(root, camera);
    const sun = this.lights.find((o): o is DirectionalLight => o instanceof DirectionalLight);
    if (sun?.castShadow && sun.shadow.autoUpdate && this.shadowMap.enabled) {
      const size = sun.shadow.mapSize.x;
      if (this.shadow?.width !== size) {
        this.shadow?.destroy();
        this.shadow = this.depth(size);
      }
      const eye = sun.shadow.camera;
      eye.position.setFromMatrixPosition(sun.matrixWorld);
      eye.lookAt(this.position.setFromMatrixPosition(sun.target.matrixWorld));
      eye.updateProjectionMatrix();
      eye.updateMatrixWorld();
      this.draw(root, eye, "shadow", KEEP_ALL);
    }
    if (root instanceof QuadMesh) this.draw(root, camera, "quad", keep, root.sun ?? undefined);
    else this.draw(root, camera, "mesh", keep, sun);
  }
  /**
   * The depth of what casts shadows under `root`, seen from `camera`, into the depth of `target` (made
   * with `readsDepth`, one sample): with the shadow map's own pipelines, so nothing new is compiled.
   */
  renderCasters(root: Object3D, camera: Camera, target: RenderTarget) {
    if (root.matrixWorldAutoUpdate) root.updateMatrixWorld();
    camera.updateWorldMatrix(true, false);
    this.find(root, camera);
    const sunMap = this.shadow;
    this.shadow = this.images.get(target.texture).depth;
    try {
      this.draw(root, camera, "shadow", KEEP_ALL);
    } finally {
      this.shadow = sunMap;
    }
  }
  private pass(
    encoder: GPUCommandEncoder,
    kind: PassKind,
    clearColor: boolean,
    clearDepth: boolean,
    background: Color | null,
    keep: Keep,
    occlusionQuerySet?: GPUQuerySet,
  ) {
    const shadow = kind === "shadow";
    const colors: GPURenderPassColorAttachment[] = [];
    let depth: GPUTexture | undefined;
    if (shadow) depth = this.shadow;
    else {
      const target = this.target ? this.images.get(this.target.texture) : null;
      const dst = target?.texture ?? this.context.getCurrentTexture();
      if (!target && kind === "mesh" && !this.canvasDepth) {
        const size = [dst.width, dst.height];
        const usage = GPUTextureUsage.RENDER_ATTACHMENT;
        const sampleCount = this.samples;
        this.canvasDepth = this.device.createTexture({ size, format: "depth32float", sampleCount, usage });
        if (sampleCount > 1)
          this.canvasMsaa = this.device.createTexture({ size, format: this.format, sampleCount, usage });
      }
      const quad = kind !== "mesh";
      depth = quad ? undefined : target ? target.depth : this.canvasDepth;
      // The last full-screen pass writes the picture itself: every sample of a pixel is the same.
      const msaa = quad && !(target && keep.samples) ? undefined : target ? target.msaa : this.canvasMsaa;
      const color = background ?? this.clearColor;
      const view = dst.createView({ mipLevelCount: 1 });
      colors.push({
        view: msaa?.createView() ?? view,
        resolveTarget: msaa ? view : undefined,
        loadOp: clearColor ? "clear" : "load",
        storeOp: msaa && !keep.samples ? "discard" : "store",
        clearValue: [color.r, color.g, color.b, this.alpha],
      });
    }
    return encoder.beginRenderPass({
      colorAttachments: colors,
      occlusionQuerySet,
      depthStencilAttachment: depth
        ? {
            view: depth.createView(),
            depthClearValue: 0,
            depthLoadOp: clearDepth || shadow ? "clear" : "load",
            depthStoreOp: shadow || keep.depth ? "store" : "discard",
          }
        : undefined,
    });
  }
  /** The visible meshes and lights under `root`, in one walk for all the passes of a render. */
  private walk(o: Object3D) {
    if (!o.visible) return;
    if (o instanceof Mesh) this.meshes.push(o);
    else if (o instanceof Light) this.lights.push(o);
    const { children } = o;
    for (let i = 0; i < children.length; i++) this.walk(children[i]);
  }
  /**
   * Meshes of one batch that share a geometry follow one another, from the nearest of them on: they
   * are then a single instanced draw. The others keep their order, near to far.
   */
  private gather(list: Draw[]) {
    const groups = this.byGeometry;
    for (let from = 0; from < list.length;) {
      const first = list[from];
      let to = from + 1;
      while (to < list.length && !first.transparent && sameBatch(first, list[to])) to++;
      if (to - from > 2) {
        for (let i = from; i < to; i++) {
          const { geometry } = list[i].mesh;
          const group = groups.get(geometry);
          if (group) group.push(list[i]);
          else groups.set(geometry, [list[i]]);
        }
        if (groups.size < to - from) {
          let at = from;
          for (const group of groups.values()) for (const item of group) list[at++] = item;
        }
        groups.clear();
      }
      from = to;
    }
  }
  private collect(root: Object3D, camera: Camera, s: Surface) {
    const list = this.draws;
    list.length = 0;
    const shadow = s.kind === "shadow";
    this.occlusion = null;
    this.frustum.setFromProjectionMatrix(
      this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const view = camera.matrixWorldInverse.elements;
    let bytes = 0;
    const add = (mesh: Mesh, z: number, material: Material, start: number, count: number) => {
      if (!material?.visible || !count) return;
      const state = this.pipelines.state(mesh, material, s);
      if (state.stride > DRAW_BYTES) throw new Error("Too many parameters for " + material.name);
      bytes += state.stride;
      let item = this.pool[list.length];
      if (!item) {
        item = {
          mesh,
          material,
          state,
          start,
          count,
          z,
          transparent: 0,
          batch: 0,
          variant: 0,
          offset: 0,
          model: 0,
        };
        this.pool.push(item);
      }
      item.mesh = mesh;
      item.material = material;
      item.state = state;
      item.start = start;
      item.count = count;
      item.z = z;
      item.transparent = Number(material.transparent && !shadow);
      item.batch = state.readsParams ? material.id : -state.compiled.id;
      item.variant = state.readsParams ? state.compiled.id : 0;
      list.push(item);
    };
    for (const o of this.meshes) {
      if (!o.layers.test(camera.layers) || (shadow && !o.castShadow)) continue;
      if (o instanceof InstancedMesh && !o.count) continue;
      if (o.frustumCulled && !this.frustum.intersectsObject(o)) continue;
      const at = o.matrixWorld.elements;
      const z = -(view[2] * at[12] + view[6] * at[13] + view[10] * at[14] + view[14]);
      // A matrix with a NaN in it has no place on the screen.
      if (!Number.isFinite(z)) continue;
      if (o.occlusion?.camera === camera) this.occlusion = o.occlusion;
      if (Array.isArray(o.material)) {
        for (const g of o.geometry.groups) add(o, z, o.material[g.materialIndex], g.start, g.count);
      } else add(o, z, o.material, 0, Infinity);
    }
    list.sort(order);
    this.gather(list);
    this.reserve(bytes, list.length);
    let offset = 0;
    let block: Draw | null = null;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const { mesh, material, state } = item;
      if (!shadow) mesh.onBeforeRender?.(this, root, camera);
      item.model = i;
      if (!state.blockPerMesh) this.models.set(mesh.matrixWorld.elements, i * 16);
      // Sorted by material, so one block serves its whole run. A mesh with onBeforeRender may have
      // changed the material's values for itself.
      const isShared =
        block !== null &&
        !state.blockPerMesh &&
        !mesh.onBeforeRender &&
        !block.mesh.onBeforeRender &&
        !(mesh instanceof Sprite) &&
        (state.readsParams
          ? block.state === state &&
            block.material === material &&
            block.mesh.receiveShadow === mesh.receiveShadow
          : !block.state.readsParams);
      if (isShared) {
        item.offset = block!.offset;
        continue;
      }
      drawData(this.params, offset / 4, mesh, material, state.inputs);
      item.offset = offset;
      offset += state.stride;
      block = item;
    }
    const { queue } = this.device;
    if (offset) queue.writeBuffer(this.paramBuffer!, 0, this.params.buffer, 0, offset);
    if (list.length) queue.writeBuffer(this.modelBuffer!, 0, this.models.buffer, 0, list.length * 64);
  }
  /** Room for `bytes` of parameters and `count` matrices, here and on the GPU. */
  private reserve(bytes: number, count: number) {
    const size = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));
    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
    if (bytes > this.params.byteLength) this.params = new Float32Array(size(bytes / 4));
    if (!this.paramBuffer || this.paramBuffer.size < this.params.byteLength + DRAW_BYTES) {
      this.paramBuffer?.destroy();
      this.paramBuffer = this.device.createBuffer({ size: this.params.byteLength + DRAW_BYTES, usage });
    }
    if (count * 16 > this.models.length) this.models = new Float32Array(size(count) * 16);
    if (!this.modelBuffer || this.modelBuffer.size < this.models.byteLength) {
      this.modelBuffer?.destroy();
      this.modelBuffer = this.device.createBuffer({ size: this.models.byteLength, usage });
    }
  }
  /** Group 0 of a pass. The buffers and maps it binds rarely change, so the last few are kept. */
  private frameGroup(shadow: GPUTexture, sky: { view: GPUTextureView; sampler: GPUSampler }) {
    const params = this.paramBuffer!;
    const models = this.modelBuffer!;
    const found = this.frameGroups.find(
      (g) =>
        g.params === params &&
        g.models === models &&
        g.shadow === shadow &&
        g.sky === sky.view &&
        g.sampler === sky.sampler,
    );
    if (found) return found.group;
    const group = this.device.createBindGroup({
      layout: this.pipelines.frameLayout,
      entries: [
        { binding: 0, resource: { buffer: this.frameBuffer } },
        { binding: 1, resource: { buffer: params, size: DRAW_BYTES } },
        { binding: 2, resource: shadow.createView() },
        { binding: 3, resource: this.shadowSampler },
        { binding: 4, resource: sky.view },
        { binding: 5, resource: sky.sampler },
        { binding: 6, resource: { buffer: models } },
      ],
    });
    this.frameGroups.push({ group, params, models, shadow, sky: sky.view, sampler: sky.sampler });
    if (this.frameGroups.length > FRAME_GROUPS) this.frameGroups.shift();
    return group;
  }
  private draw(root: Object3D, camera: Camera, kind: PassKind, keep: Keep, sun?: DirectionalLight) {
    setPassCamera(camera);
    const surface = this.surface(kind, root, keep);
    this.collect(root, camera, surface);
    const shadow = kind === "shadow";
    const scene = root instanceof Scene ? root : null;
    const useShadows = !!(sun?.castShadow && this.shadowMap.enabled && this.shadow && !shadow);
    const environment = scene?.environment;
    const env = this.images.get(environment ?? this.studio);
    const width = this.target?.width ?? this.domElement.width,
      height = this.target?.height ?? this.domElement.height;
    frameData(
      this.frame,
      camera,
      this.lights,
      width,
      height,
      this.toneMappingExposure,
      environment ? scene.environmentIntensity : -1,
      this.pipelines.shared,
      sun,
      useShadows,
      this.marksMirrors,
    );
    this.device.queue.writeBuffer(this.frameBuffer, 0, this.frame);
    const group = this.frameGroup(useShadows ? this.shadow! : this.placeholder, env);
    const encoder = this.device.createCommandEncoder();
    const { occlusion } = this;
    const querySet = occlusion?.ask(this.device) ?? undefined;
    const pass = this.pass(
      encoder,
      kind,
      // A full-screen pass that blends nothing covers what was there: reading it back is wasted.
      (this.autoClear && this.autoClearColor) || (root instanceof QuadMesh && covers(root.material)),
      this.autoClear && this.autoClearDepth,
      scene?.background ?? null,
      keep,
      querySet,
    );
    // One question over all the meshes that ask it: they are drawn one after another.
    let query: "before" | "within" | "after" = querySet ? "before" : "after";
    const stats = this.info.render;
    const { draws } = this;
    let pipeline: DrawState["compiled"] | undefined;
    let boundState: DrawState | undefined;
    let boundTextures: GPUBindGroup | undefined;
    let boundOffset = -1;
    this.vertices.begin();
    for (let i = 0; i < draws.length;) {
      const first = draws[i];
      const { state, mesh, offset, material, start, count } = first;
      const { geometry } = mesh;
      let run = 1;
      while (i + run < draws.length && !state.blockPerMesh) {
        const next = draws[i + run];
        const isSame =
          next.state.compiled === state.compiled &&
          next.offset === offset &&
          next.mesh.geometry === geometry &&
          next.start === start &&
          next.count === count &&
          !next.state.blockPerMesh;
        if (!isSame) break;
        run++;
      }
      i += run;
      const isAsked = mesh.occlusion !== null && mesh.occlusion === occlusion;
      if (query === "before" && isAsked) {
        pass.beginOcclusionQuery(0);
        query = "within";
      } else if (query === "within" && !isAsked) {
        pass.endOcclusionQuery();
        query = "after";
      }
      if (pipeline !== state.compiled) {
        pass.setPipeline(state.compiled.pipeline);
        pipeline = state.compiled;
      }
      if (boundOffset !== offset) {
        this.dynamicOffset[0] = offset;
        pass.setBindGroup(0, group, this.dynamicOffset, 0, 1);
        boundOffset = offset;
      }
      // A material's textures do not change within a pass (onBeforeRender ran in collect).
      if (boundState !== state) {
        const textures = this.pipelines.bind(state, this.images, material);
        if (textures && textures !== boundTextures) {
          pass.setBindGroup(1, textures);
          boundTextures = textures;
        }
        boundState = state;
      }
      if (root instanceof QuadMesh) {
        pass.draw(3);
        continue;
      }
      const data = this.vertices.bind(pass, mesh, state.names, material.wireframe);
      const range = geometry.drawRange;
      const scale = material.wireframe ? 2 : 1;
      const from = Math.max(range.start, start) * scale;
      const size = Math.min((range.start + range.count) * scale, (start + count) * scale, data.count) - from;
      if (size <= 0 || !data.instances) continue;
      const instances = state.blockPerMesh ? data.instances : run;
      const at = state.blockPerMesh ? 0 : first.model;
      if (data.indexed) pass.drawIndexed(size, instances, from, 0, at);
      else pass.draw(size, instances, from, at);
      stats.calls++;
      if (!(mesh instanceof LineSegments) && !material.wireframe) stats.triangles += (size * instances) / 3;
    }
    if (query === "within") pass.endOcclusionQuery();
    pass.end();
    if (querySet) occlusion!.resolve(encoder);
    if (!shadow && this.target?.texture.generateMipmaps)
      this.images.filter(encoder, this.images.get(this.target.texture));
    this.device.queue.submit([encoder.finish()]);
    if (querySet) occlusion!.read();
    this.info.memory.textures = this.images.count;
    this.info.memory.geometries = this.vertices.geometries;
  }
  copyFramebufferToTexture(texture: Texture) {
    if (!this.target) throw new Error("Expected HDR frame");
    const source = this.images.get(this.target.texture);
    const copy = this.images.get(texture);
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToTexture({ texture: source.texture }, { texture: copy.texture }, [
      this.target.width,
      this.target.height,
    ]);
    this.images.filter(encoder, copy);
    this.device.queue.submit([encoder.finish()]);
  }
  async readRenderTargetPixelsAsync(
    target: RenderTarget,
    x: number,
    y: number,
    width: number,
    height: number,
  ) {
    const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
    const buffer = this.device.createBuffer({
      size: bytesPerRow * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer(
      { texture: this.images.get(target.texture).texture, origin: [x, y] },
      { buffer, bytesPerRow },
      [width, height],
    );
    this.device.queue.submit([encoder.finish()]);
    try {
      await buffer.mapAsync(GPUMapMode.READ);
      return unpackRows(new Uint8Array(buffer.getMappedRange()), width, height);
    } finally {
      buffer.destroy();
    }
  }
}
