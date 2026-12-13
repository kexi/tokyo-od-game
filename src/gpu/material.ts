import { Color, Vector2 } from "./math";
import { raw, type Node, type NodeBuilder } from "./shader";

export const DoubleSide = 2,
  BackSide = 1,
  RepeatWrapping = 1,
  LinearFilter = 1,
  LinearMipmapLinearFilter = 2;
export const NoBlending = 0,
  NormalBlending = 1,
  AdditiveBlending = 2,
  CustomBlending = 3,
  AddEquation = 1,
  OneFactor = 1,
  ZeroFactor = 0;
export const SRGBColorSpace = "srgb",
  NoColorSpace = "";
export const HalfFloatType = 1,
  UnsignedByteType = 0,
  RedFormat = 1,
  RGFormat = 2;
let serial = 0;
class Resource {
  readonly id = ++serial;
  name = "";
  version = 0;
  private listeners = new Set<() => void>();
  set needsUpdate(value: boolean) {
    if (value) this.version++;
  }
  addEventListener(_event: "dispose", fn: () => void) {
    this.listeners.add(fn);
  }
  dispose() {
    for (const fn of this.listeners) fn();
    this.listeners.clear();
  }
}
export type Pixels = { width: number; height: number; depth?: number; data?: Uint8Array };
export class Texture extends Resource {
  readonly isTexture = true;
  colorSpace = "";
  flipY = true;
  generateMipmaps = true;
  anisotropy = 1;
  wrapS = 0;
  wrapT = 0;
  magFilter = LinearFilter;
  minFilter = LinearMipmapLinearFilter;
  format = 4;
  type = UnsignedByteType;
  target: RenderTarget | null = null;
  get isRenderTargetTexture() {
    return this.target !== null;
  }
  constructor(
    public image: Pixels | HTMLCanvasElement | HTMLImageElement | ImageBitmap = { width: 1, height: 1 },
  ) {
    super();
  }
}
export class CanvasTexture extends Texture {
  constructor(image: HTMLCanvasElement) {
    super(image);
    this.needsUpdate = true;
  }
}
export class TextureLoader {
  load(url: string, ready?: (t: Texture) => void, _progress?: unknown, fail?: (e: unknown) => void) {
    const t = new Texture();
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.addEventListener("load", () => {
      t.image = img;
      t.needsUpdate = true;
      ready?.(t);
    });
    img.addEventListener("error", (e) => fail?.(e));
    img.src = url;
    return t;
  }
  loadAsync(url: string) {
    return new Promise<Texture>((resolve, reject) => this.load(url, resolve, undefined, reject));
  }
}
export class DataTexture extends Texture {
  constructor(data: Uint8Array, width: number, height: number, format = 4, type = UnsignedByteType) {
    super({ width, height, data });
    this.format = format;
    this.type = type;
    this.flipY = false;
    this.generateMipmaps = false;
  }
}
export class DataArrayTexture extends DataTexture {
  constructor(data: Uint8Array, width: number, height: number, depth: number) {
    super(data, width, height);
    this.image = { data, width, height, depth };
  }
}
export class FramebufferTexture extends Texture {
  constructor(width: number, height: number) {
    super({ width, height });
    this.flipY = false;
    this.generateMipmaps = false;
  }
}
type TargetOptions = {
  type?: number;
  samples?: number;
  depthBuffer?: boolean;
  generateMipmaps?: boolean;
  minFilter?: number;
  magFilter?: number;
  format?: number;
};
export class RenderTarget extends Resource {
  readonly texture: Texture;

  readonly samples: number;
  readonly depthBuffer: boolean;
  constructor(
    public width: number,
    public height: number,
    opts: TargetOptions = {},
  ) {
    super();
    this.samples = opts.samples ?? 1;
    this.depthBuffer = opts.depthBuffer ?? true;
    this.texture = new FramebufferTexture(width, height);
    this.texture.target = this;
    this.texture.type = opts.type ?? UnsignedByteType;
    this.texture.generateMipmaps = opts.generateMipmaps ?? false;
  }
  setSize(width: number, height: number) {
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.texture.image = { width, height };
    this.texture.needsUpdate = true;
  }
  override dispose() {
    super.dispose();
    this.texture.dispose();
  }
}

export type MeshStandardNodeMaterialParameters = Partial<
  Pick<
    Material,
    | "visible"
    | "name"
    | "roughness"
    | "metalness"
    | "emissiveIntensity"
    | "opacity"
    | "transparent"
    | "map"
    | "normalMap"
    | "emissiveMap"
    | "roughnessMap"
    | "metalnessMap"
    | "side"
    | "alphaTest"
    | "depthTest"
    | "depthWrite"
    | "colorWrite"
    | "fog"
    | "toneMapped"
    | "vertexColors"
    | "blending"
    | "polygonOffset"
    | "polygonOffsetFactor"
    | "polygonOffsetUnits"
    | "premultipliedAlpha"
    | "wireframe"
    | "sizeAttenuation"
    | "flatShading"
    | "normalScale"
  >
> & { color?: Color | number | string; emissive?: Color | number | string };

export class Material extends Resource {
  color = new Color(0xffffff);
  emissive = new Color(0);
  emissiveIntensity = 1;
  roughness = 1;
  metalness = 0;
  clearcoat = 0;
  clearcoatRoughness = 0;
  sheenColor = new Color(0);
  sheenRoughness = 1;
  map: Texture | null = null;
  normalMap: Texture | null = null;
  emissiveMap: Texture | null = null;
  metalnessMap: Texture | null = null;
  roughnessMap: Texture | null = null;
  normalScale = new Vector2(1, 1);
  fog = true;
  transparent = false;
  opacity = 1;
  side = 0;
  depthTest = true;
  depthWrite = true;
  colorWrite = true;
  flatShading = false;
  alphaTest = 0;
  wireframe = false;
  vertexColors = false;
  visible = true;
  polygonOffset = false;
  polygonOffsetFactor = 0;
  polygonOffsetUnits = 0;
  blending = NormalBlending;
  blendEquation = AddEquation;
  blendEquationAlpha = AddEquation;
  blendSrc = 1;
  blendDst = 0;
  blendSrcAlpha = 1;
  blendDstAlpha = 0;
  sizeAttenuation = true;
  premultipliedAlpha = false;
  toneMapped = true;
  userData: Record<string, unknown> = {};
  colorNode: Node | null = null;
  positionNode: Node | null = null;
  maskNode: Node | null = null;
  roughnessNode: Node | null = null;
  metalnessNode: Node | null = null;
  normalNode: Node | null = null;
  emissiveNode: Node | null = null;
  vertexNode: Node | null = null;
  fragmentNode: Node | null = null;
  constructor(opts: MeshStandardNodeMaterialParameters = {}) {
    super();
    const { color, emissive, ...other } = opts;
    Object.assign(this, other);
    if (color !== undefined) this.color.set(color);
    if (emissive !== undefined) this.emissive.set(emissive);
  }
  clone(): this {
    const copy = Object.create(Object.getPrototypeOf(this)) as this;
    return Object.assign(copy, this, {
      ...new Resource(),
      name: this.name,
      color: this.color.clone(),
      emissive: this.emissive.clone(),
      sheenColor: this.sheenColor.clone(),
      normalScale: this.normalScale.clone(),
      userData: { ...this.userData },
    });
  }
  customProgramCacheKey() {
    return this.constructor.name;
  }
  setupLightingModel() {
    return new PhysicalLightingModel();
  }
  setupLighting(_builder: NodeBuilder): Node {
    return raw("vec3", "lit");
  }
}
export class PhysicalLightingModel {
  start(_builder: NodeBuilder) {}
  ambientOcclusion(_builder: NodeBuilder) {}
}
export class MeshBasicMaterial extends Material {}
export class MeshStandardMaterial extends Material {
  readonly isMeshStandardMaterial = true;
}
export class LineBasicMaterial extends Material {}
export class SpriteMaterial extends Material {}
export class MeshStandardNodeMaterial extends MeshStandardMaterial {}
export class MeshBasicNodeMaterial extends MeshBasicMaterial {}
export class NodeMaterial extends Material {}
export class SpriteNodeMaterial extends SpriteMaterial {}
