import { warn } from "../log";
import { BufferGeometry } from "./geometry";
import { Images } from "./images";
import { Color, Vector2, Vector3 } from "./math";
import { Material, NoBlending, RenderTarget, Texture } from "./material";
import { Camera, DirectionalLight, Light, LineSegments, Mesh, Scene, type Object3D } from "./scene";
import { DrawQueue } from "./drawQueue";
import { Pipelines, type DrawState, type Surface } from "./pipelines";
import type { PassKind } from "./program";
import { FrameBindings } from "./frameBindings";
import { frameData, setPassCamera } from "./uniforms";
import { Vertices } from "./vertices";
import { ACESFilmicToneMapping, type Node, type ToneMapping } from "./shader";

import { RenderPasses, KEEP_ALL, type Keep } from "./renderPasses";
import { Readback } from "./readback";
export { KEEP_ALL, KEEP_DEPTH, KEEP_SAMPLES, KEEP_PICTURE, type Keep } from "./renderPasses";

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
const covers = (m: Material) => m.blending === NoBlending && !m.maskNode && m.alphaTest === 0;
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
  private passes!: RenderPasses;
  private readback!: Readback;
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
  private studio = new Texture();
  private bindings!: FrameBindings;
  private readonly position = new Vector3();
  private readonly schedule = new DrawQueue();
  private readonly meshes: Mesh[] = [];
  private readonly lights: Light[] = [];
  private readonly environment = new QuadMesh(new Material());
  private readonly dynamicOffset = new Uint32Array(1);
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
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({
      device,
      format,
      alphaMode: this.options.alpha ? "premultiplied" : "opaque",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    this.images = new Images(device);
    this.passes = new RenderPasses(device, context, format, this.samples, this.images);
    this.readback = new Readback(device);
    this.vertices = new Vertices(device);
    this.pipelines = new Pipelines(device);
    this.bindings = new FrameBindings(device, this.pipelines.frameLayout);
    this.placeholder = this.depth(1);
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
      this.passes.resize();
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
    const fog = (scene as { fogNode?: Node }).fogNode ?? null;
    return this.passes.describe(kind, this.target, fog, keep);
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
    const surface = this.passes.describe("mesh", this.target, null, KEEP_ALL);
    this.passes
      .begin(encoder, surface, this.target, undefined, KEEP_ALL, this.clearColor, this.alpha, color, depth)
      .end();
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
  /** The visible meshes and lights under `root`, in one walk for all the passes of a render. */
  private walk(o: Object3D) {
    if (!o.visible) return;
    if (o instanceof Mesh) this.meshes.push(o);
    else if (o instanceof Light) this.lights.push(o);
    const { children } = o;
    for (let i = 0; i < children.length; i++) this.walk(children[i]);
  }
  private prepare(root: Object3D, camera: Camera, surface: Surface) {
    const { schedule } = this;
    schedule.collect(this.meshes, camera, surface, this.pipelines);
    this.bindings.reserve(schedule);
    schedule.pack(
      this,
      root,
      camera,
      surface.kind === "shadow",
      this.bindings.params.data,
      this.bindings.models.data,
    );
  }

  private draw(root: Object3D, camera: Camera, kind: PassKind, keep: Keep, sun?: DirectionalLight) {
    setPassCamera(camera);
    const surface = this.surface(kind, root, keep);
    this.prepare(root, camera, surface);
    const shadow = kind === "shadow";
    const scene = root instanceof Scene ? root : null;
    const useShadows = !!(sun?.castShadow && this.shadowMap.enabled && this.shadow && !shadow);
    const environment = scene?.environment;
    const env = this.images.get(environment ?? this.studio);
    const width = this.target?.width ?? this.domElement.width,
      height = this.target?.height ?? this.domElement.height;
    frameData(
      this.bindings.frame,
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
      scene?.bounce,
    );
    const group = this.bindings.upload(this.schedule, useShadows ? this.shadow! : this.placeholder, env);
    const encoder = this.device.createCommandEncoder();
    const { query: occlusion, commands } = this.schedule;
    const querySet = occlusion?.ask(this.device) ?? undefined;
    const pass = this.passes.begin(
      encoder,
      surface,
      this.target,
      this.shadow,
      keep,
      scene?.background ?? this.clearColor,
      this.alpha,
      // A full-screen pass that blends nothing covers what was there: reading it back is wasted.
      (this.autoClear && this.autoClearColor) || (root instanceof QuadMesh && covers(root.material)),
      this.autoClear && this.autoClearDepth,
      querySet,
    );
    // One question over all the meshes that ask it: they are drawn one after another.
    let query: "before" | "within" | "after" = querySet ? "before" : "after";
    const stats = this.info.render;
    let pipeline: DrawState["compiled"] | undefined;
    let boundState: DrawState | undefined;
    let boundTextures: GPUBindGroup | undefined;
    let boundOffset = -1;
    this.vertices.begin();
    for (const first of commands) {
      const { state, mesh, offset, material, start, count, instances: run } = first;
      const { geometry } = mesh;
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
      // A material's textures do not change within a pass (onBeforeRender ran in pack).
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
    return this.readback.rgba8(this.images.get(target.texture).texture, x, y, width, height);
  }
}
