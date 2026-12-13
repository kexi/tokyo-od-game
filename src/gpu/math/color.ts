// Hex and CSS inputs are display colours. Numeric components and GLB factors are linear RGB.
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const display = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const encode = (v: number) => Math.round(255 * Math.min(1, Math.max(0, display(v))));
const named: Record<string, number> = {
  red: 0xff0000,
  green: 0x008000,
  blue: 0x0000ff,
  black: 0,
  white: 0xffffff,
};

export class Color {
  r = 1;
  g = 1;
  b = 1;
  constructor(value: number | string | Color = 0xffffff, g?: number, b?: number) {
    const isLinear = typeof value === "number" && g !== undefined && b !== undefined;
    if (isLinear) this.setRGB(value, g, b);
    else this.set(value);
  }
  set(value: number | string | Color) {
    const isHex = typeof value === "number";
    if (isHex) return this.setHex(value);
    const isColor = value instanceof Color;
    if (isColor) return this.copy(value);
    const name = value.toLowerCase();
    const key = name.replace(/^#/, "");
    const hex = key.length === 3 ? key.replace(/./g, "$&$&") : key;
    const number = named[name] ?? Number.parseInt(hex, 16);
    const invalid = !Number.isFinite(number);
    if (invalid) throw new Error(`Unknown colour: ${value}`);
    return this.setHex(number);
  }
  setHex(rgb: number) {
    return this.setRGB(((rgb >> 16) & 255) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, "srgb");
  }
  getHex() {
    return (encode(this.r) << 16) | (encode(this.g) << 8) | encode(this.b);
  }
  getHexString() {
    return this.getHex().toString(16).padStart(6, "0");
  }
  setRGB(r: number, g: number, b: number, colorSpace = "linear") {
    const isSrgb = colorSpace === "srgb";
    this.r = isSrgb ? linear(r) : r;
    this.g = isSrgb ? linear(g) : g;
    this.b = isSrgb ? linear(b) : b;
    return this;
  }
  setScalar(k: number) {
    return this.setRGB(k, k, k);
  }
  copy({ r, g, b }: Color) {
    return this.setRGB(r, g, b);
  }
  clone() {
    return new Color(this.r, this.g, this.b);
  }
  lerp(c: Color, t: number) {
    return this.setRGB(this.r + t * (c.r - this.r), this.g + t * (c.g - this.g), this.b + t * (c.b - this.b));
  }
  multiplyScalar(k: number) {
    return this.setRGB(this.r * k, this.g * k, this.b * k);
  }
  toArray(): number[];
  toArray<T extends Float32Array | number[]>(array: T, i?: number): T;
  toArray(array: Float32Array | number[] = [], i = 0) {
    array[i] = this.r;
    array[i + 1] = this.g;
    array[i + 2] = this.b;
    return array;
  }
}
