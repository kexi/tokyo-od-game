import {
  type Camera,
  type Keep,
  FramebufferTexture,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoBlending,
  NoColorSpace,
  type Object3D,
  RenderTarget,
  type Texture,
  UnsignedByteType,
  Vector2,
  type Node,
  NodeMaterial,
  QuadMesh,
  type TextureNode,
  type ToneMapping,
  type WebGPURenderer,
  KEEP_ALL,
  KEEP_DEPTH,
  KEEP_PICTURE,
  KEEP_SAMPLES,
} from "../gpu";
import { renderOutput, screenUV, texture } from "../gpu/shader";
import { graded, loadGrade } from "./grade";
import { advanceFilm, grained, throughLens } from "./lens";
import { GRAPHICS } from "../device";

/**
 * A full-screen effect on the street: the world as the main camera drew it, before anything close to
 * the eye (the wiper arms, the interior, the rain on the glass) is drawn over it.
 */
export type StreetPass = {
  readonly name: string;
  /** Whether it changes the frame this time; an idle pass costs nothing. */
  isActive(): boolean;
  /** The street after this pass, from the street before it (a texture), built once. */
  build(street: TextureNode): Node<"vec4">;
  /**
   * Work of its own before its full-screen pass, reading the street before it (bloom: the bright
   * parts filtered down and up a chain of smaller targets). It may bind other targets.
   */
  prepare?(street: Texture): void;
  /** Whether it reads the street's depth (`FrameComposer.target` through shader.ts DepthNode). */
  readonly readsDepth?: boolean;
  /** Whether it reads how much of the sky each surface reflects from the street's alpha (marksMirrors). */
  readonly readsMirrors?: boolean;
  /** Builds the pipelines of its own work before it first runs. It may bind other targets. */
  precompile?(): Promise<void>;
};

/**
 * Reads the finished frame (street, wipers, interior, glass), in linear HDR, just before it is
 * tone-mapped: a measurement on the GPU for later frames (the lens flare's sun probe).
 */
export type FrameReader = {
  readonly name: string;
  isActive(): boolean;
  read(frame: Texture): void;
};

/** One format for all scene cameras keeps the HDR and reversed depth pipelines reusable. */
export function sceneTarget(
  renderer: WebGPURenderer,
  width: number,
  height: number,
  readsDepth = false,
): RenderTarget {
  return new RenderTarget(width, height, {
    type: HalfFloatType,
    samples: renderer.samples,
    depthBuffer: true,
    readsDepth,
  });
}

/** Lights whose shadow maps are drawn for the main view only (see holdShadows). */
const shadowLights = new Set<{ shadow: { autoUpdate: boolean } }>();

/** Register a shadow-casting light (the sun). */
export function drawShadowsOf(light: { shadow: { autoUpdate: boolean } }): void {
  shadowLights.add(light);
}

/**
 * Run `fn` (renders from cameras other than the main one: the near camera, the mirrors, a
 * bystander's phone) with the shadow maps as they are. Why: WebGPURenderer redraws a shadow map
 * once per frame for every camera that renders a lit material, and these views would each redraw
 * the sun's (the same picture: the map follows the player, not the camera).
 */
export function holdShadows<T>(fn: () => T): T {
  const lights = [...shadowLights].filter((l) => l.shadow.autoUpdate);
  for (const l of lights) l.shadow.autoUpdate = false;
  try {
    return fn();
  } finally {
    for (const l of lights) l.shadow.autoUpdate = true;
  }
}

/**
 * The frame, drawn into one linear HDR target and tone-mapped to the canvas once at the end:
 *
 *   world (main camera, near 0.5 m)
 *   → street passes, on the street only: the air's light (shafts, lamps in haze) → bloom → lens flare → motion blur
 *   → drawn over it with the near camera (2 cm): the wiper arms
 *   → a copy for the windscreen water (street + wipers), with water on the glass
 *   → the interior (near camera, depth cleared), then the glass refracting the copy
 *   → frame readers (the lens flare's sun probe reads the finished frame)
 *   → present: tone mapping (render/toneMap.ts, the exposure the environment sets), sRGB and the
 *     grade (render/grade.ts), to the canvas.
 *
 * The copies read linear HDR values: lights stay above 1 in what the motion blur smears and the
 * drops refract, as they are in the scene.
 */
export class FrameComposer {
  readonly target: RenderTarget;
  /** Effects on the street, in order. Bloom and the lens flare go before the motion blur. */
  readonly streetPasses: StreetPass[] = [];
  /** Run on the street once its passes are done, before anything close to the eye is drawn over it. */
  readonly streetReaders: FrameReader[] = [];
  /** Run on the finished frame before present() tone-maps it. */
  readonly frameReaders: FrameReader[] = [];
  private readonly size = new Vector2();
  // A stand-in until the first copy: a street pass must never be built sampling the target it
  // draws into.
  private streetCopy = halfFloatCopy(1, 1, false);
  private glassCopy: FramebufferTexture | null = null;
  // Between two street passes (the last one draws into the frame itself).
  private readonly between = [0, 1].map(
    () => new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false }),
  );
  private readonly streetQuads = new Map<StreetPass, { quad: QuadMesh; input: TextureNode }>();
  private readonly output: { quad: QuadMesh; input: TextureNode };
  private readonly develop: { quad: QuadMesh; input: TextureNode };
  // By size: a bystander's probes and photo alternate sizes, and resizing would reallocate each time.
  private readonly developTargets = new Map<string, RenderTarget>();

  constructor(private readonly renderer: WebGPURenderer) {
    this.target = sceneTarget(renderer, 1, 1, true);
    void loadGrade();
    this.output = this.outputQuad(renderer.toneMapping);
    this.develop = this.outputQuad(renderer.toneMapping);
  }

  /** The scene target sized to the canvas (in device pixels) and bound for drawing. */
  begin(): void {
    const { width, height } = this.renderer.getDrawingBufferSize(this.size);
    const isResized = this.target.width !== width || this.target.height !== height;
    if (isResized) {
      this.target.setSize(width, height);
      for (const t of this.between) t.setSize(width, height);
    }
    this.renderer.setRenderTarget(this.target);
  }

  /** The active street passes, in order. */
  private activePasses(): StreetPass[] {
    return this.streetPasses.filter((p) => p.isActive());
  }

  /**
   * The world from the main camera, over a cleared target. Its depth is kept only for a street pass
   * that reads it: whatever is drawn over it starts on a cleared depth buffer (drawOver).
   * `isLast`: nothing is drawn over the street after its passes (any view but the driver's seat).
   */
  drawWorld(scene: Object3D, camera: Camera, isLast = false): void {
    const r = this.renderer;
    r.setRenderTarget(this.target);
    const autoClear = r.autoClear;
    r.autoClear = true;
    // The last street pass covers the target: the world's own samples are read by no one then.
    const active = this.activePasses();
    const isCovered = isLast || active.length > 0;
    const isDepthRead = active.some((p) => p.readsDepth);
    r.marksMirrors = active.some((p) => p.readsMirrors);
    r.render(scene, camera, isDepthRead ? KEEP_DEPTH : isCovered ? KEEP_PICTURE : KEEP_SAMPLES);
    r.marksMirrors = false;
    r.autoClear = autoClear;
  }

  /**
   * Draw `scene` from `camera` over what is there, on a cleared depth buffer (what is close to the
   * eye, drawn with a near plane of a few centimetres, never clipped by the street's depth).
   * `keepDepth`: test against the depth the last draw left (the glass behind the interior).
   * `keep`: what is drawn over this in turn needs (KEEP_ALL before a draw with keepDepth,
   * KEEP_PICTURE for the frame's last).
   */
  drawOver(scene: Object3D, camera: Camera, keepDepth = false, keep: Keep = KEEP_ALL): void {
    const r = this.renderer;
    r.setRenderTarget(this.target);
    const { autoClear, autoClearColor, autoClearDepth } = r;
    // How: one render pass that clears its depth as it begins (renderer.clearDepth() would be a
    // pass of its own).
    r.autoClear = !keepDepth;
    r.autoClearColor = false;
    r.autoClearDepth = true;
    holdShadows(() => r.render(scene, camera, keep));
    Object.assign(r, { autoClear, autoClearColor, autoClearDepth });
  }

  /** Only a single active effect needs a separate copy to avoid feedback. `isLast`: as drawWorld's. */
  street(isLast = false): void {
    this.drawPasses(isLast);
    const readers = this.streetReaders.filter((reader) => reader.isActive());
    for (const reader of readers) reader.read(this.target.texture);
    if (readers.length > 0) this.renderer.setRenderTarget(this.target);
  }

  private drawPasses(isLast: boolean): void {
    const active = this.activePasses();
    if (active.length === 0) return;
    const r = this.renderer;
    const single = active.length === 1;
    if (single) this.streetCopy = this.copyInto(this.streetCopy, false);
    let source: Texture = single ? this.streetCopy : this.target.texture;
    const autoClear = r.autoClear;
    r.autoClear = false;
    active.forEach((pass, i) => {
      const isFinal = i === active.length - 1;
      const into = isFinal ? this.target : this.between[i % 2];
      const { quad, input } = this.streetQuad(pass);
      pass.prepare?.(source);
      input.value = source;
      r.setRenderTarget(into);
      quad.render(r, isLast || !isFinal ? KEEP_PICTURE : KEEP_SAMPLES);
      source = into.texture;
    });
    r.autoClear = autoClear;
    r.setRenderTarget(this.target);
  }

  /** A copy of the frame so far, with mipmaps (the windscreen's drops sample it minified). */
  copyForGlass(): FramebufferTexture {
    this.glassCopy = this.copyInto(this.glassCopy, true);
    return this.glassCopy;
  }

  /** Tone-map the frame to the canvas (after the frame readers). */
  present(): void {
    const r = this.renderer;
    for (const reader of this.frameReaders) if (reader.isActive()) reader.read(this.target.texture);
    r.setRenderTarget(null);
    advanceFilm(GRAPHICS.settings.film === "on");
    this.output.input.value = this.target.texture;
    this.output.quad.render(r);
  }

  /**
   * Tone-map `source` (linear HDR) into an 8-bit target of its size, as the screen shows it (for a
   * picture that is read back: a bystander's photo). The returned target is reused.
   */
  toDisplay(source: Texture, width: number, height: number): RenderTarget {
    const r = this.renderer;
    const key = `${width}x${height}`;
    let t = this.developTargets.get(key);
    if (!t) {
      t = new RenderTarget(width, height, { type: UnsignedByteType, depthBuffer: false });
      // Encoded by the output node: an -srgb format would encode a second time.
      t.texture.colorSpace = NoColorSpace;
      this.developTargets.set(key, t);
    }
    this.develop.input.value = source;
    r.setRenderTarget(t);
    this.develop.quad.render(r);
    return t;
  }

  /** Build the street passes' pipelines before they first run (into the frame's target). */
  async precompile(): Promise<void> {
    const r = this.renderer;
    // Each may be the frame's last street pass, under the interior or not, or one before it.
    const pending = this.streetPasses.flatMap((pass) => {
      const { quad } = this.streetQuad(pass);
      r.setRenderTarget(this.target);
      return [KEEP_PICTURE, KEEP_SAMPLES].map((keep) => r.compileAsync(quad, quad.camera, quad, keep));
    });
    for (const pass of this.streetPasses) if (pass.precompile) pending.push(pass.precompile());
    r.setRenderTarget(null);
    await Promise.all(pending);
  }

  private outputQuad(toneMapping: ToneMapping): { quad: QuadMesh; input: TextureNode } {
    const input = texture(this.target.texture, screenUV);
    const material = new NodeMaterial();
    // Opaque: the canvas is, and so is a photo. The frame's alpha is not coverage: the lens flare's
    // sun probe writes 0 there to mark the sun (lensFlare.ts). renderOutput treats its input as
    // premultiplied (unpremultiply, tone-map, premultiply again), so the frame's own alpha would
    // multiply the colour by it, and the probe showed as a black square on the sun. Read as opaque.
    // フィルムの質感 (lens.ts): the lens's fringes and fall-off on the linear frame, the grain on the
    // finished colour.
    material.fragmentNode = grained(graded(renderOutput(throughLens(input), toneMapping) as Node<"vec4">));
    material.blending = NoBlending;
    material.depthTest = false;
    material.depthWrite = false;
    material.name = "frame-output";
    return { quad: new QuadMesh(material), input };
  }

  private streetQuad(pass: StreetPass): { quad: QuadMesh; input: TextureNode } {
    let q = this.streetQuads.get(pass);
    if (q) return q;
    const input = texture(this.streetCopy, screenUV);
    const material = new NodeMaterial();
    material.fragmentNode = pass.build(input);
    material.blending = NoBlending;
    material.depthTest = false;
    material.depthWrite = false;
    material.name = `street-${pass.name}`;
    q = { quad: new QuadMesh(material), input };
    this.streetQuads.set(pass, q);
    return q;
  }

  /** Copy the target's (resolved) colour into a half-float texture of its size. */
  private copyInto(copy: FramebufferTexture | null, hasMips: boolean): FramebufferTexture {
    const r = this.renderer;
    const { width, height } = this.target;
    const isResized = !copy || copy.image.width !== width || copy.image.height !== height;
    if (isResized) copy?.dispose();
    const into = isResized || !copy ? halfFloatCopy(width, height, hasMips) : copy;
    r.setRenderTarget(this.target);
    r.copyFramebufferToTexture(into);
    return into;
  }
}

/** A texture to copy the frame into: half float like the target (a copy needs the same format). */
function halfFloatCopy(width: number, height: number, hasMips: boolean): FramebufferTexture {
  const copy = new FramebufferTexture(width, height);
  copy.type = HalfFloatType;
  copy.magFilter = LinearFilter;
  copy.minFilter = hasMips ? LinearMipmapLinearFilter : LinearFilter;
  copy.generateMipmaps = hasMips;
  return copy;
}
