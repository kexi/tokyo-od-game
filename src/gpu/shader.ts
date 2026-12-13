import { Color, Matrix4, Vector2, Vector3, Vector4, type Matrix3 } from "./math";
import type { Texture } from "./material";

// Game shaders are expressions. Emit a shared subexpression once in its lexical
// block so a noise octave (or a sampled texel) doesn't expand at every use.
type Kind = "float" | "int" | "bool" | "vec2" | "vec3" | "vec4" | "mat3" | "mat4";
const spelling = {
  float: "f32",
  int: "i32",
  bool: "bool",
  vec2: "vec2f",
  vec3: "vec3f",
  vec4: "vec4f",
  mat3: "mat3x3f",
  mat4: "mat4x4f",
};
export type Node<K extends string = string> = Expr & { readonly resultType?: K };
type Arg = Expr | number;
export type NodeBuilder = { context: { reflectedLight: Record<string, Expr> } };
type Value = number | Vector2 | Vector3 | Vector4 | Color | Matrix4;
type Input = { value: Value | Value[] };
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
  clamp(lo: Arg, hi: Arg) {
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
export function Fn(f: () => Expr) {
  return () => new Expr("vec4", (w) => w.emit(f()), true);
}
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
  atan = call("atan2"),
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
function construct(k: Kind) {
  return (...args: Arg[]) => {
    if (args.length === 1 && type(args[0]) === k && args[0] instanceof Expr) return args[0];
    return call(spelling[k], k)(...args);
  };
}
export const vec2 = construct("vec2"),
  vec3 = construct("vec3"),
  vec4 = construct("vec4"),
  float = construct("float"),
  int = construct("int");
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
}
export function uniform<T extends Value>(value: T) {
  return new UniformNode<never, T extends number ? number : T>(value as T extends number ? number : T);
}
export function uniformArray<K extends Kind>(values: Value[], kind: K) {
  const input = { value: values };
  let shared = false;
  return {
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
    at: Expr = uv(),
  ) {
    super("vec4", (w) => w.emit(this.sample(at)), true);
  }
  sample(at: Expr) {
    return new Sample(this, at);
  }
}
class Sample extends Expr {
  private lod?: Expr;
  private slice?: Expr;
  constructor(source: TextureNode, coord: Expr) {
    super("vec4", (w) => {
      const list = w.inputs.textures;
      let i = list.indexOf(source);
      if (i < 0) i = list.push(source) - 1;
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
export const uv = () => raw("vec2", "io.uv");
export const screenUV = raw("vec2", "(io.clip.xy * frame.screen.xy)"),
  time = raw("float", "frame.screen.z"),
  toneMappingExposure = raw("float", "frame.eye.w");
export const cameraPosition = raw("vec3", "frame.eye.xyz"),
  cameraViewMatrix = raw("mat4", "frame.view"),
  cameraProjectionMatrix = raw("mat4", "frame.proj"),
  modelWorldMatrix = raw("mat4", "model"),
  modelViewMatrix = raw("mat4", "(frame.view * model)"),
  modelViewProjection = raw("vec4", "io.clip");
export const normalWorld = raw("vec3", "N"),
  normalWorldGeometry = raw("vec3", "geomNormal"),
  normalView = raw("vec3", "viewN"),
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
export const renderOutput = (input: Expr) => call("displayColor", "vec4")(input);
export function wgslType(expr: Expr) {
  return spelling[expr.kind];
}
