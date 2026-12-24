import { Color, Matrix4, Vector2, Vector3, Vector4, type Matrix3 } from "./math";
import type { Camera, Mesh } from "./scene";
import type { Material, Texture } from "./material";

// Game shaders are expressions. Emit a shared subexpression once in its lexical
// block so a noise octave (or a sampled texel) doesn't expand at every use.
type Kind = "float" | "int" | "uint" | "bool" | "vec2" | "vec3" | "vec4" | "mat3" | "mat4";
const spelling = {
  float: "f32",
  int: "i32",
  uint: "u32",
  bool: "bool",
  vec2: "vec2f",
  vec3: "vec3f",
  vec4: "vec4f",
  mat3: "mat3x3f",
  mat4: "mat4x4f",
};
export type Node<K extends string = string> = Expr & { readonly resultType?: K };
type Arg = Expr | number;
export type NodeBuilder = {
  context: { reflectedLight: Record<string, Expr> };
  /** The material whose program is being written. */
  material: Material;
};
type Value = number | Vector2 | Vector3 | Vector4 | Color | Matrix4;
type Input = {
  value: Value | Value[];
  /** Called with each mesh as its draw is written; what it returns is the value for that draw. */
  objectUpdate?: ((mesh: Mesh) => Value | Value[]) | null;
};
export type Binding = { source: Input; slot: number };
// Kept per renderer. Shared values have one stable address across all the
// pipelines in a view, even when their material-specific inputs differ.
export const PASS_SLOTS = 160;
export class UniformLayout {
  readonly uniforms: Binding[] = [];
  constructor(public slots = 0) {}
  slot(source: Input) {
    const existing = this.uniforms.find((b) => b.source === source);
    if (existing) return existing.slot;
    const slot = this.slots;
    const v = source.value;
    this.slots += Array.isArray(v) ? v.length : v instanceof Matrix4 ? 4 : 1;
    this.uniforms.push({ source, slot });
    return slot;
  }
}
export class ShaderInputs extends UniformLayout {
  readonly textures: TextureNode[] = [];
  readonly properties = new Map<string, Kind>();
  readonly attributes = new Map<string, Kind>();
  readonly varyings = new Map<Expr, string>();
  constructor(readonly pass = new UniformLayout()) {
    super(10);
  }
  address(source: Input, shared: boolean) {
    if (!shared) return "params[" + this.slot(source);
    const slot = this.pass.slot(source);
    if (this.pass.slots > PASS_SLOTS) throw new Error("Too many shared WebGPU parameters");
    return "frame.sharedValues[" + slot;
  }
}
const stack: Writer[] = [];
function active() {
  const current = stack.at(-1);
  if (!current) throw new Error("Shader statement outside its block");
  return current;
}
export class Writer {
  private next = 0;
  private cache = new Map<Expr, string>();
  lines: string[] = [];
  builder: NodeBuilder | null = null;
  constructor(
    readonly inputs: ShaderInputs,
    readonly vertex = false,
  ) {}
  name() {
    return "n" + this.next++;
  }
  line(line: string) {
    this.lines.push(line);
  }
  block(body: () => void) {
    const outer = this.cache;
    this.cache = new Map(outer);
    try {
      body();
    } finally {
      this.cache = outer;
    }
    this.line("}");
  }
  emit(a: Arg): string {
    if (typeof a === "number") return literal(a);
    const hit = this.cache.get(a);
    if (hit) return hit;
    stack.push(this);
    try {
      const result = a.generate(this);
      const id = a.inline ? result : this.name();
      if (!a.inline) this.line("let " + id + " = " + result + ";");
      this.cache.set(a, id);
      return id;
    } finally {
      stack.pop();
    }
  }
  run(f: () => void) {
    stack.push(this);
    try {
      f();
    } finally {
      stack.pop();
    }
  }
  vary(a: Expr) {
    if (this.vertex) return this.emit(a);
    const varyings = this.inputs.varyings;
    if (!varyings.has(a)) varyings.set(a, "v" + varyings.size);
    return "io." + varyings.get(a);
  }
}
function literal(v: number) {
  if (!Number.isFinite(v)) throw new Error("Non-finite shader literal");
  return v + "f";
}
function type(a: Arg) {
  return typeof a === "number" ? "float" : a.kind;
}
function widest(args: Arg[]): Kind {
  let kind: Kind = "float";
  for (const a of args) {
    const k = type(a);
    if (k.startsWith("vec")) return k;
    if (k !== "float") kind = k;
  }
  return kind;
}
function widen(w: Writer, a: Arg, k: Kind) {
  if (k === "int" && typeof a === "number") return Math.trunc(a) + "i";
  if (k === "uint" && typeof a === "number") return (Math.trunc(a) >>> 0) + "u";
  const value = w.emit(a);
  return k.startsWith("vec") && type(a) === "float" ? spelling[k] + "(" + value + ")" : value;
}
function binary(a: Arg, b: Arg, op: string, comparison = false) {
  const k = widest([a, b]);
  const matrix = type(a).startsWith("mat") || type(b).startsWith("mat");
  return new Expr(comparison ? "bool" : k, (w) =>
    matrix ? w.emit(a) + " " + op + " " + w.emit(b) : widen(w, a, k) + " " + op + " " + widen(w, b, k),
  );
}
export class Expr {
  constructor(
    readonly kind: Kind,
    readonly generate: (w: Writer) => string,
    readonly inline = false,
  ) {}
  private swizzle(s: string) {
    return new Expr(
      (s.length === 1 ? "float" : "vec" + s.length) as Kind,
      (w) => w.emit(this) + "." + s,
      true,
    );
  }
  get x() {
    return this.swizzle("x");
  }
  get y() {
    return this.swizzle("y");
  }
  get z() {
    return this.swizzle("z");
  }
  get w() {
    return this.swizzle("w");
  }
  get r() {
    return this.swizzle("r");
  }
  get g() {
    return this.swizzle("g");
  }
  get b() {
    return this.swizzle("b");
  }
  get a() {
    return this.swizzle("a");
  }
  get xx() {
    return this.swizzle("xx");
  }
  get xy() {
    return this.swizzle("xy");
  }
  get xz() {
    return this.swizzle("xz");
  }
  get yx() {
    return this.swizzle("yx");
  }
  get yz() {
    return this.swizzle("yz");
  }
  get zw() {
    return this.swizzle("zw");
  }
  get zy() {
    return this.swizzle("zy");
  }
  get rg() {
    return this.swizzle("rg");
  }
  get xxy() {
    return this.swizzle("xxy");
  }
  get xyz() {
    return this.swizzle("xyz");
  }
  get yxx() {
    return this.swizzle("yxx");
  }
  get yxz() {
    return this.swizzle("yxz");
  }
  get yzx() {
    return this.swizzle("yzx");
  }
  get yzz() {
    return this.swizzle("yzz");
  }
  get zyx() {
    return this.swizzle("zyx");
  }
  get rgb() {
    return this.swizzle("rgb");
  }
  add(b: Arg) {
    return binary(this, b, "+");
  }
  sub(b: Arg) {
    return binary(this, b, "-");
  }
  mul(b: Arg) {
    return binary(this, b, "*");
  }
  div(b: Arg) {
    return binary(this, b, "/");
  }
  pow(b: Arg) {
    return pow(this, b);
  }
  clamp(lo: Arg = 0, hi: Arg = 1) {
    return clamp(this, lo, hi);
  }
  oneMinus() {
    return binary(1, this, "-");
  }
  negate() {
    return new Expr(this.kind, (w) => "-" + w.emit(this));
  }
  greaterThan(b: Arg) {
    return binary(this, b, ">", true);
  }
  greaterThanEqual(b: Arg) {
    return binary(this, b, ">=", true);
  }
  lessThan(b: Arg) {
    return binary(this, b, "<", true);
  }
  lessThanEqual(b: Arg) {
    return binary(this, b, "<=", true);
  }
  equal(b: Arg) {
    return binary(this, b, "==", true);
  }
  and(b: Arg) {
    return binary(this, b, "&&", true);
  }
  or(b: Arg) {
    return binary(this, b, "||", true);
  }
  not() {
    return new Expr("bool", (w) => "!" + w.emit(this));
  }
  toInt(): Expr {
    return new Expr("int", (w) => "i32(" + w.emit(this) + ")");
  }
  toUint(): Expr {
    return new Expr("uint", (w) => "u32(" + w.emit(this) + ")");
  }
  toFloat(): Expr {
    return new Expr("float", (w) => "f32(" + w.emit(this) + ")");
  }
  max(b: Arg): Expr {
    return max(this, b);
  }
  min(b: Arg): Expr {
    return min(this, b);
  }
  dot(b: Arg): Expr {
    return dot(this, b);
  }
  cross(b: Arg): Expr {
    return cross(this, b);
  }
  abs(): Expr {
    return abs(this);
  }
  sqrt(): Expr {
    return sqrt(this);
  }
  length(): Expr {
    return length(this);
  }
  normalize(): Expr {
    return normalize(this);
  }
  saturate(): Expr {
    return saturate(this);
  }
  floor(): Expr {
    return floor(this);
  }
  fract(): Expr {
    return fract(this);
  }
  mod(b: Arg): Expr {
    return mod(this, b);
  }
  shiftRight(b: Arg): Expr {
    return binary(this, b, ">>");
  }
  shiftLeft(b: Arg): Expr {
    return binary(this, b, "<<");
  }
  bitXor(b: Arg): Expr {
    return binary(this, b, "^");
  }
  bitAnd(b: Arg): Expr {
    return binary(this, b, "&");
  }
  toVar(): Expr {
    const w = stack.at(-1);
    if (!w) return this;
    const id = w.name();
    w.line("var " + id + " = " + w.emit(this) + ";");
    return raw(this.kind, id);
  }
  assign(other: Arg) {
    const w = active();
    w.line(w.emit(this) + " = " + widen(w, other, this.kind) + ";");
  }
  addAssign(other: Arg) {
    this.assign(this.add(other));
  }
  subAssign(other: Arg) {
    this.assign(this.sub(other));
  }
  mulAssign(other: Arg) {
    this.assign(this.mul(other));
  }
}
export function raw(k: Kind, code: string) {
  return new Expr(k, () => code, true);
}
export function property(k: Kind, name: string) {
  return new Expr(
    k,
    (w) => {
      w.inputs.properties.set(name, k);
      return name;
    },
    true,
  );
}
/**
 * A shader function body, run where it is used (its If and assign write statements there). The
 * builder gives the material being written. The result is a vec4 unless `kind` says otherwise.
 */
export function Fn(f: (builder: NodeBuilder) => Expr, kind: Kind = "vec4") {
  return () =>
    new Expr(
      kind,
      (w) => {
        if (!w.builder) throw new Error("Fn outside a material program");
        return w.emit(f(w.builder));
      },
      true,
    );
}
/** three's nodeObject: every value here is already a node. */
export const nodeObject = <T>(node: T): T => node;
export function If(test: Expr, body: () => void) {
  const w = active();
  w.line("if (" + w.emit(test) + "){");
  w.block(body);
}
export function Loop(
  options: { start: Expr; end: Expr; type: "int"; condition: "<" },
  body: (v: { i: Expr }) => void,
) {
  const w = active(),
    i = w.name();
  w.line(
    "for(var " + i + "=" + w.emit(options.start) + ";" + i + "<" + w.emit(options.end) + ";" + i + "++){",
  );
  w.block(() => body({ i: raw("int", i) }));
}
export function Discard(test: Expr) {
  const w = active();
  w.line("if(" + w.emit(test) + "){discard;}");
}
const call =
  (name: string, k?: Kind, match = false) =>
  (...args: Arg[]) => {
    const kind = k ?? widest(args);
    return new Expr(
      kind,
      (w) => name + "(" + args.map((a) => (match ? widen(w, a, kind) : w.emit(a))).join(",") + ")",
    );
  };
export const abs = call("abs"),
  acos = call("acos"),
  asin = call("asin"),
  tan = call("tan"),
  sign = call("sign"),
  log = call("log"),
  ceil = call("ceil"),
  round = call("round"),
  trunc = call("trunc"),
  cos = call("cos"),
  sin = call("sin"),
  exp = call("exp"),
  exp2 = call("exp2"),
  floor = call("floor"),
  fract = call("fract"),
  fwidth = call("fwidth"),
  sqrt = call("sqrt"),
  inverseSqrt = call("inverseSqrt"),
  log2 = call("log2"),
  normalize = call("normalize"),
  saturate = call("saturate"),
  dFdx = call("dpdx"),
  dFdy = call("dpdy");
/** atan(y, x) is atan2, as in three's TSL; atan(x) the one-argument arc tangent. */
export function atan(y: Arg, x?: Arg): Expr {
  return x === undefined ? call("atan")(y) : call("atan2")(y, x);
}
export const length = call("length", "float"),
  dot = call("dot", "float"),
  cross = call("cross", "vec3"),
  distance = call("distance", "float"),
  reflect = call("reflect", "vec3"),
  sRGBTransferEOTF = call("linearize", "vec3"),
  sRGBTransferOETF = call("encode", "vec3");
export const min = call("min", undefined, true),
  max = call("max", undefined, true),
  step = call("step", undefined, true),
  smoothstep = call("smoothstep", undefined, true),
  mix = call("mix", undefined, true),
  clamp = call("clamp", undefined, true);
/** three's hash(): a PCG hash of the value's bits as uint, in [0, 1). */
export function hash(seed: Arg): Expr {
  return new Expr("float", (w) => {
    const v = w.emit(seed);
    const k = type(seed);
    return "pcgHash(" + (k === "uint" ? v : "u32(" + v + ")") + ")";
  });
}
export function pow(a: Arg, b: Arg): Expr {
  return b === 2 ? binary(a, a, "*") : call("pow", undefined, true)(a, b);
}
export function add(a: Arg, b: Arg) {
  return binary(a, b, "+");
}
export function mod(a: Arg, b: Arg) {
  return binary(a, floor(binary(a, b, "/")).mul(b), "-");
}
export function select(c: Expr, a: Arg, b: Arg) {
  const kind = widest([a, b]);
  return new Expr(
    kind,
    (w) => "select(" + widen(w, b, kind) + "," + widen(w, a, kind) + "," + w.emit(c) + ")",
  );
}
const width = (k: Kind) => (k.startsWith("vec") ? Number(k.slice(3)) : 1);
function construct(k: Kind) {
  return (...args: Arg[]) => {
    const one = args.length === 1 ? args[0] : null;
    if (one instanceof Expr && type(one) === k) return one;
    if (one instanceof Expr && k.startsWith("vec") && type(one).startsWith("vec")) {
      const from = width(type(one)),
        to = width(k);
      // Narrowed by a swizzle; widened as three converts (zeros, and alpha 1 for a vec4).
      if (from > to) return new Expr(k, (w) => w.emit(one) + "." + "xyzw".slice(0, to), true);
      const pad = Array.from({ length: to - from }, (_, i) => (from + i === 3 ? "1" : "0"));
      return new Expr(k, (w) => spelling[k] + "(" + [w.emit(one), ...pad].join(",") + ")");
    }
    if (one instanceof Expr && k.startsWith("vec") && (type(one) === "int" || type(one) === "uint"))
      return new Expr(k, (w) => spelling[k] + "(f32(" + w.emit(one) + "))");
    return call(spelling[k], k)(...args);
  };
}
export const vec2 = construct("vec2"),
  vec3 = construct("vec3"),
  vec4 = construct("vec4"),
  float = construct("float"),
  int = construct("int"),
  uint = construct("uint");
export const bool = (v: boolean) => raw("bool", String(v));
export const mat3 = (m: Matrix3) => raw("mat3", "mat3x3f(" + Array.from(m.elements, literal).join(",") + ")");
export const varying = (n: Expr) => new Expr(n.kind, (w) => w.vary(n), true);
export function attribute<K extends Kind>(name: string, kind: K): Node<K> {
  return varying(
    new Expr(
      kind,
      (w) => {
        w.inputs.attributes.set(name, kind);
        return "input." + name;
      },
      true,
    ),
  );
}
export const renderGroup = Symbol("perPass");
function vectorType(x: Value): Kind {
  if (typeof x === "number") return "float";
  if (x instanceof Vector4) return "vec4";
  if (x instanceof Matrix4) return "mat4";
  if (x instanceof Vector2) return "vec2";
  return "vec3";
}
const part = (kind: Kind) =>
  kind === "float" ? ".x" : kind === "vec2" ? ".xy" : kind === "vec3" ? ".xyz" : "";
export class UniformNode<K extends string = string, T extends Value = Value> extends Expr {
  declare readonly uniformType?: K;
  readonly isUniformNode = true;
  private shared = false;
  constructor(public value: T) {
    const kind = vectorType(value);
    super(
      kind,
      (w) => {
        const address = w.inputs.address(this, this.shared);
        return kind === "mat4"
          ? "mat4x4f(" + [0, 1, 2, 3].map((i) => address + "+" + i + "]").join(",") + ")"
          : address + "]" + part(kind);
      },
      true,
    );
  }
  setGroup(group: typeof renderGroup) {
    this.shared = group === renderGroup;
    return this;
  }
  /** Called with the drawing camera before each render pass; a returned value replaces `value`. */
  renderUpdate: ((frame: { camera: Camera | null }) => T | undefined) | null = null;
  onRenderUpdate(update: (frame: { camera: Camera | null }) => T | undefined) {
    this.renderUpdate = update;
    return this;
  }
}
export function uniform<T extends Value>(value: T) {
  return new UniformNode<never, T extends number ? number : T>(value as T extends number ? number : T);
}
export function uniformArray<K extends Kind>(values: Value[], kind: K) {
  const input: Input = { value: values };
  let shared = false;
  return {
    /** Gives each mesh values of its own (three's onObjectUpdate), as many as the array has. */
    onObjectUpdate(update: (mesh: Mesh) => Value[]) {
      input.objectUpdate = update;
      return this;
    },
    setGroup(group: typeof renderGroup) {
      shared = group === renderGroup;
      return this;
    },
    element(i: Expr) {
      return new Expr(kind, (w) => w.inputs.address(input, shared) + "+" + w.emit(i) + "]" + part(kind));
    },
  };
}
export function reference<T, K extends keyof T>(key: K, _type: string, obj: T) {
  const result = uniform(obj[key] as Value);
  Object.defineProperty(result, "value", { get: () => obj[key] });
  return result;
}
export class TextureNode extends Expr {
  constructor(
    public value: Texture,
    readonly uvNode: Expr = uv(),
  ) {
    super("vec4", (w) => w.emit(this.sample(uvNode)), true);
  }
  sample(at: Expr) {
    return new Sample(this, at);
  }
  /** The layer of an array texture (three's texture(…).depth(layer)). */
  depth(layer: Expr) {
    return this.sample(this.uvNode).depth(layer);
  }
  level(lod: Expr) {
    return this.sample(this.uvNode).level(lod);
  }
  /** The texture bound for a draw of `material` (materialReference reads it from the material). */
  valueFor(_material: Material): Texture {
    return this.value;
  }
  /** "2d", "2d-array" or "3d": the binding's view dimension. */
  get dimension(): GPUTextureViewDimension {
    return (this.value as { isDataArrayTexture?: boolean }).isDataArrayTexture === true ? "2d-array" : "2d";
  }
}
/** A texture read from a property of the material being drawn (three's materialReference). */
class MaterialTextureNode extends TextureNode {
  constructor(
    readonly property: string,
    at?: Expr,
  ) {
    super(placeholderTexture(), at);
  }
  override sample(at: Expr) {
    return new Sample(this, at);
  }
  override valueFor(material: Material): Texture {
    return ((material as unknown as Record<string, Texture | undefined>)[this.property] ??
      this.value) as Texture;
  }
}
class Texture3DNode extends TextureNode {
  override get dimension(): GPUTextureViewDimension {
    return "3d";
  }
}
/**
 * The depth a render target holds (RenderTarget `readsDepth`), for a full-screen pass drawn after what
 * wrote it: reversed, 1 at the near plane and 0 where nothing was drawn. It has no sampler: a
 * multisampled texture can only be read texel by texel.
 */
export class DepthNode extends TextureNode {
  constructor(readonly target: { readonly texture: Texture; readonly samples: number }) {
    super(target.texture);
  }
  /** The depth of the pixel's first sample at whole-pixel coordinates. */
  load(pixel: Expr): Expr {
    return new Expr(
      "float",
      // How: the last argument is the sample of a multisampled texture, the mip level of another.
      (w) => "textureLoad(tex" + textureSlot(w, this) + ",vec2i(" + w.emit(pixel) + "),0)",
    );
  }
}
function textureSlot(w: Writer, node: TextureNode) {
  const list = w.inputs.textures;
  const i = list.indexOf(node);
  return i < 0 ? list.push(node) - 1 : i;
}
let placeholder: Texture | null = null;
function placeholderTexture(): Texture {
  placeholder ??= new textureClass!();
  return placeholder;
}
let textureClass: (new () => Texture) | null = null;
/** material.ts hands its Texture class over (shader.ts cannot import it: material.ts imports this). */
export function setTextureClass(t: new () => Texture) {
  textureClass = t;
}
class Sample extends Expr {
  private lod?: Expr;
  private slice?: Expr;
  constructor(source: TextureNode, coord: Expr) {
    super("vec4", (w) => {
      const i = textureSlot(w, source);
      const args = ["tex" + i, "smp" + i, w.emit(coord)];
      if (this.slice) args.push("i32(" + w.emit(this.slice) + ")");
      if (this.lod) args.push(w.emit(this.lod));
      return (this.lod ? "textureSampleLevel" : "textureSample") + "(" + args.join(",") + ")";
    });
  }
  depth(v: Expr) {
    this.slice = v;
    return this;
  }
  level(v: Expr) {
    this.lod = v;
    return this;
  }
}
export const texture = (t: Texture, at?: Expr) => new TextureNode(t, at);
/** A 3D texture, sampled at a vec3 (texture3D(t).sample(coord)). */
export const texture3D = (t: Texture, at?: Expr) => new Texture3DNode(t, at ?? raw("vec3", "vec3f(0)"));
export function materialReference(property: string, _type: "texture") {
  return new MaterialTextureNode(property);
}
/**
 * How much of the sun reaches a point of the world (0–1), by the shadow map: 1 beyond the map's reach and
 * where shadows are off. In a full-screen pass, only with the quad's `sun` set (QuadMesh).
 */
export const sunVisibility = (at: Expr) =>
  new Expr("float", (w) => "visibility(" + w.emit(at) + ",vec3f(0))");
/** three's context(): here only a texture's getUV, which samples it there. */
export function context(node: Expr, options: { getUV?: () => Expr }) {
  const isTexture = node instanceof TextureNode && options.getUV !== undefined;
  return isTexture ? node.sample(options.getUV!()) : node;
}
export const uv = (index = 0): Expr => (index === 0 ? raw("vec2", "io.uv") : attribute("uv" + index, "vec2"));
export const screenUV = raw("vec2", "(io.clip.xy * frame.screen.xy)"),
  screenSize = raw("vec2", "(vec2f(1) / frame.screen.xy)"),
  time = raw("float", "frame.screen.z"),
  toneMappingExposure = raw("float", "frame.eye.w");
export const cameraPosition = raw("vec3", "frame.eye.xyz"),
  cameraViewMatrix = raw("mat4", "frame.view"),
  cameraProjectionMatrix = raw("mat4", "frame.proj"),
  modelWorldMatrix = raw("mat4", "model"),
  modelViewMatrix = raw("mat4", "(frame.view * model)"),
  modelViewProjection = raw("vec4", "io.clip");
// The geometry normals as three has them: the model's, not turned to face a double-sided face's
// viewer (the street trees light both sides of a card as the crown's outside).
export const normalWorld = raw("vec3", "N"),
  normalWorldGeometry = raw("vec3", "normalize(io.normal)"),
  normalView = raw("vec3", "viewN"),
  normalViewGeometry = raw("vec3", "(view * normalize(io.normal))"),
  positionView = raw("vec3", "(frame.view * vec4f(io.world, 1)).xyz"),
  positionWorld = raw("vec3", "io.world"),
  positionGeometry = raw("vec3", "input.position"),
  positionLocal = raw("vec3", "local"),
  positionViewDirection = raw("vec3", "viewDir");
export const materialColor = raw("vec4", "base"),
  materialRoughness = raw("float", "surface.x"),
  materialMetalness = raw("float", "surface.y"),
  materialOpacity = raw("float", "tint.a"),
  diffuseContribution = raw("vec3", "diffuse"),
  roughness = raw("float", "rough"),
  output = raw("vec4", "result");
export const rangeFogFactor = (near: Expr, far: Expr) =>
  smoothstep(near, far, distance(positionWorld, cameraPosition));
export const fog = (tint: Expr, amount: Expr) => vec4(mix(output.rgb, tint, amount), output.a);
/** three's tone mapping constants (the values its renderer takes), for renderOutput. */
export const NoToneMapping = 0,
  ACESFilmicToneMapping = 4,
  AgXToneMapping = 6,
  NeutralToneMapping = 7;
export type ToneMapping = number;
const toneMapFunctions: Record<number, string> = {
  [ACESFilmicToneMapping]: "toneMapAces",
  [AgXToneMapping]: "toneMapAgx",
  [NeutralToneMapping]: "toneMapNeutral",
};
/** The exposed, tone-mapped and sRGB-encoded colour of a linear HDR colour (alpha passes). */
export function renderOutput(input: Expr, toneMapping: ToneMapping = ACESFilmicToneMapping) {
  const fn = toneMapFunctions[toneMapping];
  return new Expr("vec4", (w) => {
    const c = w.emit(input);
    const exposed = c + ".rgb*frame.eye.w";
    return "vec4f(encode(" + (fn ? fn + "(" + exposed + ")" : c + ".rgb") + ")," + c + ".a)";
  });
}
export function wgslType(expr: Expr) {
  return spelling[expr.kind];
}
