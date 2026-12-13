import { warn } from "../log";
import { BufferGeometry } from "./geometry";
import { Images, unpackRows } from "./images";
import { Color, Frustum, Matrix4, Vector2, Vector3 } from "./math";
import { HalfFloatType, Material, RenderTarget, Texture } from "./material";
import {
  Camera,
  DirectionalLight,
  InstancedMesh,
  Light,
  LineSegments,
  Mesh,
  Scene,
  type Object3D,
} from "./scene";
import { Pipelines, type DrawState, type Surface } from "./pipelines";
import type { PassKind } from "./program";
import { DRAW_BYTES, drawData, FRAME_FLOATS, frameData, setPassCamera } from "./uniforms";
import { Vertices } from "./vertices";
import { ACESFilmicToneMapping, type Node, type ToneMapping } from "./shader";

export class QuadMesh extends Mesh<BufferGeometry, Material> {
  readonly camera = new Camera();
  constructor(material: Material) {
    super(new BufferGeometry(), material);
    this.frustumCulled = false;
  }
  render(renderer: WebGPURenderer) {
    renderer.render(this, this.camera);
  }
}
type Options = { canvas: HTMLCanvasElement; antialias: boolean; alpha?: boolean };
type Draw = {
  mesh: Mesh;
  material: Material;
  state: DrawState;
  start: number;
  count: number;
  z: number;
  offset: number;
};
const order = (a: Draw, b: Draw) =>
  Number(a.material.transparent) - Number(b.material.transparent) ||
  a.mesh.renderOrder - b.mesh.renderOrder ||
  (a.material.transparent ? b.z - a.z : a.material.id - b.material.id || a.z - b.z);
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
  private readonly frustum = new Frustum();
  private readonly vp = new Matrix4();
  private readonly position = new Vector3();
  private readonly draws: Draw[] = [];
  private readonly lights: Light[] = [];
  private readonly environment = new QuadMesh(new Material());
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
  /** Makes the GPU texture now (its upload included), as three's initTexture. */
  initTexture(texture: Texture) {
    this.images.get(texture);
  }
  /** What render/layerUpload.ts reads: the device and a texture's GPUTexture. */
  get backend() {
    return {
      isWebGPUBackend: true,
      device: this.device,
      get: (texture: Texture) => ({ texture: this.images.get(texture).texture }),
    };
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
  private surface(kind: PassKind, scene: Object3D): Surface {
    const target = this.target;
    const fog = (scene as { fogNode?: Node }).fogNode ?? null;
    return {
      kind,
      format: target ? (target.texture.type === HalfFloatType ? "rgba16float" : "rgba8unorm") : this.format,
      samples: kind === "shadow" || (!target && kind === "quad") ? 1 : (target?.samples ?? this.samples),
      depth: kind === "shadow" || (target?.depthBuffer ?? kind === "mesh"),
      display: !target,
      fog,
    };
  }
  async compileAsync(obj: Object3D, _cam: Camera, scene: Object3D | null = obj) {
    const surface = this.surface(obj instanceof QuadMesh ? "quad" : "mesh", scene ?? obj);
    obj.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material])
        this.pipelines.state(o, m, surface);
    });
  }
  renderEnvironment(m: Material, target: RenderTarget) {
    const old = this.target;
    this.environment.material = m;
    this.target = target;
    try {
      this.draw(this.environment, this.environment.camera, "sky");
    } finally {
      this.target = old;
    }
  }
  clear(color = true, depth = true, _stencil = true) {
    const encoder = this.device.createCommandEncoder();
    this.pass(encoder, "mesh", color, depth, null).end();
    this.device.queue.submit([encoder.finish()]);
  }
  render(root: Object3D, camera: Camera) {
    root.updateMatrixWorld();
    camera.updateWorldMatrix(true, false);
    this.lights.length = 0;
    if (root instanceof Scene)
      root.traverseVisible((o) => {
        if (o instanceof Light && o.layers.test(camera.layers)) this.lights.push(o);
      });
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
      this.draw(root, eye, "shadow");
    }
    this.draw(root, camera, root instanceof QuadMesh ? "quad" : "mesh", sun);
  }
  private pass(
    encoder: GPUCommandEncoder,
    kind: PassKind,
    clearColor: boolean,
    clearDepth: boolean,
    background: Color | null,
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
      depth = target ? target.depth : kind === "mesh" ? this.canvasDepth : undefined;
      const msaa = target ? target.msaa : kind === "mesh" ? this.canvasMsaa : undefined;
      const color = background ?? this.clearColor;
      const view = dst.createView({ mipLevelCount: 1 });
      colors.push({
        view: msaa?.createView() ?? view,
        resolveTarget: msaa ? view : undefined,
        loadOp: clearColor ? "clear" : "load",
        storeOp: "store",
        clearValue: [color.r, color.g, color.b, this.alpha],
      });
    }
    return encoder.beginRenderPass({
      colorAttachments: colors,
      depthStencilAttachment: depth
        ? {
            view: depth.createView(),
            depthClearValue: 0,
            depthLoadOp: clearDepth || shadow ? "clear" : "load",
            depthStoreOp: "store",
          }
        : undefined,
    });
  }
  private collect(root: Object3D, camera: Camera, s: Surface) {
    const list = this.draws;
    list.length = 0;
    const shadow = s.kind === "shadow";
    this.frustum.setFromProjectionMatrix(
      this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    let offset = 0;
    root.traverseVisible((o) => {
      if (!(o instanceof Mesh) || !o.layers.test(camera.layers) || (shadow && !o.castShadow)) return;
      if (o instanceof InstancedMesh && !o.count) return;
      if (o.frustumCulled && !this.frustum.intersectsObject(o)) return;
      const z = -this.position.setFromMatrixPosition(o.matrixWorld).applyMatrix4(camera.matrixWorldInverse).z;
      const add = (material: Material, start: number, count: number) => {
        if (!material?.visible || !count) return;
        const state = this.pipelines.state(o, material, s);
        list.push({ mesh: o, material, state, start, count, z, offset });
        const bytes = state.inputs.slots * 16;
        if (bytes > DRAW_BYTES) throw new Error("Too many parameters for " + material.name);
        offset += Math.ceil(bytes / 256) * 256;
      };
      if (Array.isArray(o.material)) {
        for (const g of o.geometry.groups) add(o.material[g.materialIndex], g.start, g.count);
      } else add(o.material, 0, Infinity);
    });
    list.sort(order);
    if (offset > this.params.byteLength)
      this.params = new Float32Array(2 ** Math.ceil(Math.log2(offset / 4)));
    if (!this.paramBuffer || this.paramBuffer.size < this.params.byteLength + DRAW_BYTES) {
      this.paramBuffer?.destroy();
      this.paramBuffer = this.device.createBuffer({
        size: this.params.byteLength + DRAW_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
    }
    for (const item of list) {
      if (!shadow) item.mesh.onBeforeRender?.(this, root, camera);
      drawData(this.params, item.offset / 4, item.mesh, item.material, item.state.inputs);
    }
    if (offset) this.device.queue.writeBuffer(this.paramBuffer, 0, this.params.buffer, 0, offset);
  }
  private draw(root: Object3D, camera: Camera, kind: PassKind, sun?: DirectionalLight) {
    setPassCamera(camera);
    const surface = this.surface(kind, root);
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
    );
    this.device.queue.writeBuffer(this.frameBuffer, 0, this.frame);
    const group = this.device.createBindGroup({
      layout: this.pipelines.frameLayout,
      entries: [
        { binding: 0, resource: { buffer: this.frameBuffer } },
        { binding: 1, resource: { buffer: this.paramBuffer!, size: DRAW_BYTES } },
        { binding: 2, resource: (useShadows ? this.shadow! : this.placeholder).createView() },
        { binding: 3, resource: this.shadowSampler },
        { binding: 4, resource: env.view },
        { binding: 5, resource: env.sampler },
      ],
    });
    const encoder = this.device.createCommandEncoder();
    const pass = this.pass(
      encoder,
      kind,
      this.autoClear && this.autoClearColor,
      this.autoClear && this.autoClearDepth,
      scene?.background ?? null,
    );
    const stats = this.info.render;
    let previous: GPURenderPipeline | undefined;
    for (const { state, mesh, offset, material, start, count, z } of this.draws) {
      if (previous !== state.pipeline) {
        pass.setPipeline(state.pipeline);
        previous = state.pipeline;
      }
      pass.setBindGroup(0, group, [offset]);
      const bindings = this.pipelines.bind(state, this.images, material);
      if (bindings) pass.setBindGroup(1, bindings);
      if (root instanceof QuadMesh) {
        pass.draw(3);
        continue;
      }
      const data = this.vertices.bind(pass, mesh, state.names, material.wireframe);
      const range = mesh.geometry.drawRange;
      const scale = material.wireframe ? 2 : 1;
      const from = Math.max(range.start, start) * scale;
      const size = Math.min((range.start + range.count) * scale, (start + count) * scale, data.count) - from;
      if (size <= 0 || !data.instances || !Number.isFinite(z)) continue;
      if (data.indexed) pass.drawIndexed(size, data.instances, from);
      else pass.draw(size, data.instances, from);
      stats.calls++;
      if (!(mesh instanceof LineSegments) && !material.wireframe)
        stats.triangles += (size * data.instances) / 3;
    }
    pass.end();
    if (!shadow && this.target?.texture.generateMipmaps)
      this.images.filter(encoder, this.images.get(this.target.texture));
    this.device.queue.submit([encoder.finish()]);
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
