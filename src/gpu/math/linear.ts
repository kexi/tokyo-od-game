// CPU transforms stay in double precision until upload. A float32 ECEF translation alone
// can lose half a metre before the local origin is subtracted.
export type XY = { x: number; y: number };
export type XYZ = XY & { z: number };
export type XYZW = XYZ & { w: number };
type BufferValues = number[] | Float32Array | Float64Array;
export type PositionAttribute = {
  count: number;
  getX(i: number): number;
  getY(i: number): number;
  getZ(i: number): number;
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const MathUtils = {
  clamp,
  lerp,
  degToRad: (degrees: number) => degrees * (Math.PI / 180),
  smoothstep: (x: number, lo: number, hi: number) => {
    const t = clamp((x - lo) / (hi - lo), 0, 1);
    return t * t * (3 - 2 * t);
  },
};

export class Vector2 {
  constructor(
    public x = 0,
    public y = 0,
  ) {}
  get width() {
    return this.x;
  }
  get height() {
    return this.y;
  }
  set(x: number, y: number) {
    this.x = x;
    this.y = y;
    return this;
  }
  copy(v: XY) {
    return this.set(v.x, v.y);
  }
  clone() {
    return new Vector2(this.x, this.y);
  }
  lerp(v: XY, t: number) {
    return this.set(lerp(this.x, v.x, t), lerp(this.y, v.y, t));
  }
  distanceTo(v: XY) {
    return Math.hypot(this.x - v.x, this.y - v.y);
  }
  multiplyScalar(k: number) {
    return this.set(this.x * k, this.y * k);
  }
  floor() {
    return this.set(Math.floor(this.x), Math.floor(this.y));
  }
  equals(v: XY) {
    return this.x === v.x && this.y === v.y;
  }
  toArray() {
    return [this.x, this.y];
  }
}

export class Vector3 {
  constructor(
    public x = 0,
    public y = 0,
    public z = 0,
  ) {}
  set(x: number, y: number, z: number) {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }
  setX(x: number) {
    this.x = x;
    return this;
  }
  setY(y: number) {
    this.y = y;
    return this;
  }
  setZ(z: number) {
    this.z = z;
    return this;
  }
  setScalar(k: number) {
    return this.set(k, k, k);
  }
  clone() {
    return new Vector3(this.x, this.y, this.z);
  }
  copy(v: XYZ) {
    return this.set(v.x, v.y, v.z);
  }
  equals(v: XYZ) {
    return this.x === v.x && this.y === v.y && this.z === v.z;
  }
  toArray(): number[];
  toArray<T extends BufferValues>(out: T, offset?: number): T;
  toArray(out: BufferValues = [], offset = 0) {
    out[offset] = this.x;
    out[offset + 1] = this.y;
    out[offset + 2] = this.z;
    return out;
  }
  fromArray(a: ArrayLike<number>, i = 0) {
    return this.set(a[i], a[i + 1], a[i + 2]);
  }
  fromBufferAttribute(a: PositionAttribute, i: number) {
    return this.set(a.getX(i), a.getY(i), a.getZ(i));
  }
  add(v: XYZ) {
    return this.addVectors(this, v);
  }
  addVectors(a: XYZ, b: XYZ) {
    return this.set(a.x + b.x, a.y + b.y, a.z + b.z);
  }
  addScaledVector(v: XYZ, k: number) {
    return this.set(this.x + v.x * k, this.y + v.y * k, this.z + v.z * k);
  }
  sub(v: XYZ) {
    return this.subVectors(this, v);
  }
  subVectors(a: XYZ, b: XYZ) {
    return this.set(a.x - b.x, a.y - b.y, a.z - b.z);
  }
  multiplyScalar(k: number) {
    return this.set(this.x * k, this.y * k, this.z * k);
  }
  divideScalar(k: number) {
    return this.multiplyScalar(1 / k);
  }
  negate() {
    return this.multiplyScalar(-1);
  }
  dot(v: XYZ) {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }
  cross(v: XYZ) {
    return this.crossVectors(this, v);
  }
  crossVectors(a: XYZ, b: XYZ) {
    return this.set(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
  }
  lengthSq() {
    return this.dot(this);
  }
  length() {
    return Math.sqrt(this.lengthSq());
  }
  normalize() {
    return this.divideScalar(this.length() || 1);
  }
  setLength(length: number) {
    return this.normalize().multiplyScalar(length);
  }
  distanceToSquared(v: XYZ) {
    const x = this.x - v.x,
      y = this.y - v.y,
      z = this.z - v.z;
    return x * x + y * y + z * z;
  }
  distanceTo(v: XYZ) {
    return Math.sqrt(this.distanceToSquared(v));
  }
  lerp(v: XYZ, t: number) {
    return this.lerpVectors(this, v, t);
  }
  lerpVectors(a: XYZ, b: XYZ, t: number) {
    return this.set(lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t));
  }
  setFromMatrixPosition(m: Matrix4) {
    return this.fromArray(m.elements, 12);
  }
  setFromMatrixColumn(m: Matrix4, index: number) {
    return this.fromArray(m.elements, index * 4);
  }
  addScalar(s: number) {
    return this.set(this.x + s, this.y + s, this.z + s);
  }
  clamp(min: XYZ, max: XYZ) {
    return this.set(
      Math.max(min.x, Math.min(max.x, this.x)),
      Math.max(min.y, Math.min(max.y, this.y)),
      Math.max(min.z, Math.min(max.z, this.z)),
    );
  }
  applyMatrix3(m: Matrix3) {
    const { x, y, z } = this,
      e = m.elements;
    return this.set(
      e[0] * x + e[3] * y + e[6] * z,
      e[1] * x + e[4] * y + e[7] * z,
      e[2] * x + e[5] * y + e[8] * z,
    );
  }
  applyNormalMatrix(m: Matrix3) {
    return this.applyMatrix3(m).normalize();
  }
  applyMatrix4(m: Matrix4) {
    const { x, y, z } = this,
      e = m.elements;
    const w = e[3] * x + e[7] * y + e[11] * z + e[15];
    return this.set(
      (e[0] * x + e[4] * y + e[8] * z + e[12]) / w,
      (e[1] * x + e[5] * y + e[9] * z + e[13]) / w,
      (e[2] * x + e[6] * y + e[10] * z + e[14]) / w,
    );
  }
  transformDirection(m: Matrix4) {
    const { x, y, z } = this,
      e = m.elements;
    return this.set(
      e[0] * x + e[4] * y + e[8] * z,
      e[1] * x + e[5] * y + e[9] * z,
      e[2] * x + e[6] * y + e[10] * z,
    ).normalize();
  }
  applyAxisAngle(axis: XYZ, angle: number) {
    return this.applyQuaternion(new Quaternion().setFromAxisAngle(axis, angle));
  }
  applyQuaternion(q: XYZW) {
    // Rotate with t = 2(q.xyz × v), v' = v + q.w t + q.xyz × t.
    const a = 2 * (q.y * this.z - q.z * this.y),
      b = 2 * (q.z * this.x - q.x * this.z),
      c = 2 * (q.x * this.y - q.y * this.x);
    return this.set(
      this.x + q.w * a + q.y * c - q.z * b,
      this.y + q.w * b + q.z * a - q.x * c,
      this.z + q.w * c + q.x * b - q.y * a,
    );
  }
  project(camera: { matrixWorldInverse: Matrix4; projectionMatrix: Matrix4 }) {
    return this.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
  }
  unproject(camera: { matrixWorld: Matrix4; projectionMatrixInverse: Matrix4 }) {
    return this.applyMatrix4(camera.projectionMatrixInverse).applyMatrix4(camera.matrixWorld);
  }
}

export class Vector4 {
  constructor(
    public x = 0,
    public y = 0,
    public z = 0,
    public w = 1,
  ) {}
  set(x: number, y: number, z: number, w: number) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.w = w;
    return this;
  }
  clone() {
    return new Vector4(this.x, this.y, this.z, this.w);
  }
  copy(v: XYZW) {
    return this.set(v.x, v.y, v.z, v.w);
  }
  dot(v: XYZW) {
    return this.x * v.x + this.y * v.y + this.z * v.z + this.w * v.w;
  }
  toArray() {
    return [this.x, this.y, this.z, this.w];
  }
  applyMatrix4(m: Matrix4) {
    const { x, y, z, w } = this,
      e = m.elements;
    return this.set(
      e[0] * x + e[4] * y + e[8] * z + e[12] * w,
      e[1] * x + e[5] * y + e[9] * z + e[13] * w,
      e[2] * x + e[6] * y + e[10] * z + e[14] * w,
      e[3] * x + e[7] * y + e[11] * z + e[15] * w,
    );
  }
}

// The car, camera and skeleton use these two intrinsic rotation orders.
export type EulerOrder = "XYZ" | "YXZ";
export class Euler {
  private changed?: () => void;
  constructor(
    private pitch = 0,
    private yaw = 0,
    private roll = 0,
    private sequence: EulerOrder = "XYZ",
  ) {}
  onChange(fn: () => void) {
    this.changed = fn;
    return this;
  }
  get x() {
    return this.pitch;
  }
  set x(v: number) {
    this.pitch = v;
    this.changed?.();
  }
  get y() {
    return this.yaw;
  }
  set y(v: number) {
    this.yaw = v;
    this.changed?.();
  }
  get z() {
    return this.roll;
  }
  set z(v: number) {
    this.roll = v;
    this.changed?.();
  }
  get order() {
    return this.sequence;
  }
  set order(v: EulerOrder) {
    this.sequence = v;
    this.changed?.();
  }
  set(x: number, y: number, z: number, order = this.order, update = true) {
    this.pitch = x;
    this.yaw = y;
    this.roll = z;
    this.sequence = order;
    if (update) this.changed?.();
    return this;
  }
  copy(v: Euler) {
    return this.set(v.x, v.y, v.z, v.order);
  }
  setFromQuaternion({ x, y, z, w }: XYZW, order = this.order, update = true) {
    // At gimbal lock choose roll zero. Derive the remaining angle from the stable pair.
    const yawFirst = order === "YXZ";
    if (yawFirst) {
      const sine = clamp(2 * (w * x - y * z), -1, 1);
      const locked = Math.abs(sine) > 1 - 1e-10;
      return this.set(
        Math.asin(sine),
        locked
          ? Math.atan2(2 * (w * y - x * z), 1 - 2 * (y * y + z * z))
          : Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)),
        locked ? 0 : Math.atan2(2 * (x * y + w * z), 1 - 2 * (x * x + z * z)),
        order,
        update,
      );
    }
    const sine = clamp(2 * (x * z + w * y), -1, 1);
    const locked = Math.abs(sine) > 1 - 1e-10;
    return this.set(
      locked
        ? Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + z * z))
        : Math.atan2(2 * (w * x - y * z), 1 - 2 * (x * x + y * y)),
      Math.asin(sine),
      locked ? 0 : Math.atan2(2 * (w * z - x * y), 1 - 2 * (y * y + z * z)),
      order,
      update,
    );
  }
}

export class Quaternion {
  private changed?: () => void;
  constructor(
    private i = 0,
    private j = 0,
    private k = 0,
    private real = 1,
  ) {}
  onChange(fn: () => void) {
    this.changed = fn;
    return this;
  }
  get x() {
    return this.i;
  }
  set x(v: number) {
    this.i = v;
    this.changed?.();
  }
  get y() {
    return this.j;
  }
  set y(v: number) {
    this.j = v;
    this.changed?.();
  }
  get z() {
    return this.k;
  }
  set z(v: number) {
    this.k = v;
    this.changed?.();
  }
  get w() {
    return this.real;
  }
  set w(v: number) {
    this.real = v;
    this.changed?.();
  }
  set(x: number, y: number, z: number, w: number, update = true) {
    this.i = x;
    this.j = y;
    this.k = z;
    this.real = w;
    if (update) this.changed?.();
    return this;
  }
  identity() {
    return this.set(0, 0, 0, 1);
  }
  clone() {
    return new Quaternion(this.x, this.y, this.z, this.w);
  }
  copy(q: XYZW) {
    return this.set(q.x, q.y, q.z, q.w);
  }
  fromArray(a: ArrayLike<number>, i = 0) {
    return this.set(a[i], a[i + 1], a[i + 2], a[i + 3]);
  }
  toArray() {
    return [this.x, this.y, this.z, this.w];
  }
  setFromEuler(e: Euler, update = true) {
    const a = Math.cos(e.x / 2),
      b = Math.cos(e.y / 2),
      c = Math.cos(e.z / 2);
    const x = Math.sin(e.x / 2),
      y = Math.sin(e.y / 2),
      z = Math.sin(e.z / 2);
    const sign = e.order === "XYZ" ? 1 : -1;
    return this.set(
      x * b * c + a * y * z,
      a * y * c - x * b * z,
      a * b * z + sign * x * y * c,
      a * b * c - sign * x * y * z,
      update,
    );
  }
  setFromAxisAngle(axis: XYZ, angle: number) {
    const s = Math.sin(angle / 2);
    return this.set(axis.x * s, axis.y * s, axis.z * s, Math.cos(angle / 2));
  }
  setFromUnitVectors(a: XYZ, b: XYZ) {
    const dot = a.x * b.x + a.y * b.y + a.z * b.z;
    const antiparallel = 1 + dot < 1e-12;
    if (antiparallel) {
      const useX = Math.abs(a.x) > Math.abs(a.z);
      return useX ? this.setUnit(-a.y, a.x, 0, 0) : this.setUnit(0, -a.z, a.y, 0);
    }
    return this.setUnit(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x, 1 + dot);
  }
  setFromRotationMatrix(m: Matrix4) {
    // Divide by the largest quaternion component to avoid cancellation at half turns.
    const e = m.elements,
      a = e[0],
      b = e[5],
      c = e[10],
      trace = a + b + c;
    const positive = trace > 0;
    if (positive) {
      const s = 2 * Math.sqrt(1 + trace);
      return this.set((e[6] - e[9]) / s, (e[8] - e[2]) / s, (e[1] - e[4]) / s, s / 4);
    }
    const xLargest = a >= b && a >= c;
    if (xLargest) {
      const s = 2 * Math.sqrt(1 + a - b - c);
      return this.set(s / 4, (e[4] + e[1]) / s, (e[8] + e[2]) / s, (e[6] - e[9]) / s);
    }
    const yLargest = b >= c;
    if (yLargest) {
      const s = 2 * Math.sqrt(1 + b - a - c);
      return this.set((e[4] + e[1]) / s, s / 4, (e[9] + e[6]) / s, (e[8] - e[2]) / s);
    }
    const s = 2 * Math.sqrt(1 + c - a - b);
    return this.set((e[8] + e[2]) / s, (e[9] + e[6]) / s, s / 4, (e[1] - e[4]) / s);
  }
  private setUnit(x: number, y: number, z: number, w: number) {
    const norm = Math.sqrt(x * x + y * y + z * z + w * w);
    const isZero = norm === 0;
    if (isZero) return this.identity();
    return this.set(x / norm, y / norm, z / norm, w / norm);
  }
  normalize() {
    return this.setUnit(this.x, this.y, this.z, this.w);
  }
  invert() {
    return this.set(-this.x, -this.y, -this.z, this.w);
  }
  conjugate() {
    return this.invert();
  }
  dot(v: XYZW) {
    return this.x * v.x + this.y * v.y + this.z * v.z + this.w * v.w;
  }
  angleTo(q: XYZW) {
    return 2 * Math.acos(clamp(Math.abs(this.dot(q)), 0, 1));
  }
  multiply(q: XYZW) {
    return this.multiplyQuaternions(this, q);
  }
  premultiply(q: XYZW) {
    return this.multiplyQuaternions(q, this);
  }
  multiplyQuaternions(a: XYZW, b: XYZW) {
    return this.set(
      a.w * b.x + b.w * a.x + a.y * b.z - a.z * b.y,
      a.w * b.y + b.w * a.y + a.z * b.x - a.x * b.z,
      a.w * b.z + b.w * a.z + a.x * b.y - a.y * b.x,
      a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    );
  }
  slerp(q: Quaternion, t: number) {
    return this.slerpQuaternions(this, q, t);
  }
  slerpQuaternions(a: Quaternion, b: Quaternion, t: number) {
    const dot = a.dot(b);
    const cosine = Math.abs(dot);
    const nearlySame = cosine > 0.999999;
    const theta = nearlySame ? 0 : Math.acos(cosine);
    const x = nearlySame ? 1 - t : Math.sin((1 - t) * theta) / Math.sin(theta);
    const y = (dot < 0 ? -1 : 1) * (nearlySame ? t : Math.sin(t * theta) / Math.sin(theta));
    return this.setUnit(a.x * x + b.x * y, a.y * x + b.y * y, a.z * x + b.z * y, a.w * x + b.w * y);
  }
}

/** Public set() takes rows. Arrays are always column-major to match glTF and WGSL. */
export class Matrix3 {
  readonly elements: number[] = [];
  constructor(a = 1, b = 0, c = 0, d = 0, e = 1, f = 0, g = 0, h = 0, i = 1) {
    this.set(a, b, c, d, e, f, g, h, i);
  }
  set(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) {
    const m = this.elements;
    m[0] = a;
    m[3] = b;
    m[6] = c;
    m[1] = d;
    m[4] = e;
    m[7] = f;
    m[2] = g;
    m[5] = h;
    m[8] = i;
    return this;
  }
  clone() {
    const [a, d, g, b, e, h, c, f, i] = this.elements;
    return new Matrix3(a, b, c, d, e, f, g, h, i);
  }
  invert() {
    const [a, d, g, b, e, h, c, f, i] = this.elements;
    const u = e * i - f * h,
      v = f * g - d * i,
      w = d * h - e * g;
    const det = a * u + b * v + c * w;
    const singular = det === 0;
    if (singular) return this.set(0, 0, 0, 0, 0, 0, 0, 0, 0);
    return this.set(
      u / det,
      (c * h - b * i) / det,
      (b * f - c * e) / det,
      v / det,
      (a * i - c * g) / det,
      (c * d - a * f) / det,
      w / det,
      (b * g - a * h) / det,
      (a * e - b * d) / det,
    );
  }
  multiply(m: Matrix3) {
    return this.multiplyMatrices(this, m);
  }
  premultiply(m: Matrix3) {
    return this.multiplyMatrices(m, this);
  }
  multiplyMatrices(a: Matrix3, b: Matrix3) {
    const x = a.elements.slice(),
      y = b.elements.slice(),
      m = this.elements;
    for (let c = 0; c < 3; c++)
      for (let r = 0; r < 3; r++)
        m[c * 3 + r] = x[r] * y[c * 3] + x[3 + r] * y[c * 3 + 1] + x[6 + r] * y[c * 3 + 2];
    return this;
  }
  transpose() {
    const [a, d, g, b, e, h, c, f, i] = this.elements;
    return this.set(a, d, g, b, e, h, c, f, i);
  }
  copy(m: Matrix3) {
    this.elements.splice(0, 9, ...m.elements);
    return this;
  }
  setFromMatrix4(m: Matrix4) {
    const e = m.elements;
    return this.set(e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]);
  }
  getNormalMatrix(m: Matrix4) {
    const e = m.elements;
    return this.set(e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]).invert();
  }
}

export class Matrix4 {
  readonly elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  set(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
    g: number,
    h: number,
    i: number,
    j: number,
    k: number,
    l: number,
    m: number,
    n: number,
    o: number,
    p: number,
  ) {
    const v = this.elements;
    v[0] = a;
    v[4] = b;
    v[8] = c;
    v[12] = d;
    v[1] = e;
    v[5] = f;
    v[9] = g;
    v[13] = h;
    v[2] = i;
    v[6] = j;
    v[10] = k;
    v[14] = l;
    v[3] = m;
    v[7] = n;
    v[11] = o;
    v[15] = p;
    return this;
  }
  identity() {
    return this.set(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  }
  fromArray(a: ArrayLike<number>, offset = 0) {
    for (let i = 0; i < 16; i++) this.elements[i] = a[i + offset];
    return this;
  }
  toArray(): number[];
  toArray<T extends BufferValues>(out: T, offset?: number): T;
  toArray(out: BufferValues = [], offset = 0) {
    for (let i = 0; i < 16; i++) out[i + offset] = this.elements[i];
    return out;
  }
  clone() {
    return new Matrix4().copy(this);
  }
  copy(m: Matrix4) {
    return this.fromArray(m.elements);
  }
  transpose() {
    const e = this.elements;
    return this.set(
      e[0],
      e[1],
      e[2],
      e[3],
      e[4],
      e[5],
      e[6],
      e[7],
      e[8],
      e[9],
      e[10],
      e[11],
      e[12],
      e[13],
      e[14],
      e[15],
    );
  }
  multiply(m: Matrix4) {
    return this.multiplyMatrices(this, m);
  }
  premultiply(m: Matrix4) {
    return this.multiplyMatrices(m, this);
  }
  multiplyMatrices(left: Matrix4, right: Matrix4) {
    // Snapshot the left matrix. The right one can be overwritten a column at a time.
    const [a, e, i, m, b, f, j, n, c, g, k, o, d, h, l, p] = left.elements;
    const src = right.elements,
      dst = this.elements;
    for (let col = 0; col < 16; col += 4) {
      const x = src[col],
        y = src[col + 1],
        z = src[col + 2],
        w = src[col + 3];
      dst[col] = a * x + b * y + c * z + d * w;
      dst[col + 1] = e * x + f * y + g * z + h * w;
      dst[col + 2] = i * x + j * y + k * z + l * w;
      dst[col + 3] = m * x + n * y + o * z + p * w;
    }
    return this;
  }
  determinant() {
    const [a, e, i, m, b, f, j, n, c, g, k, o, d, h, l, p] = this.elements;
    // Expand along pairs of rows.
    return (
      (a * f - b * e) * (k * p - l * o) -
      (a * g - c * e) * (j * p - l * n) +
      (a * h - d * e) * (j * o - k * n) +
      (b * g - c * f) * (i * p - l * m) -
      (b * h - d * f) * (i * o - k * m) +
      (c * h - d * g) * (i * n - j * m)
    );
  }
  invert() {
    // The twelve 2×2 minors of the top and bottom row pairs also give all sixteen cofactors.
    const [a, e, i, m, b, f, j, n, c, g, k, o, d, h, l, p] = this.elements;
    const ab = a * f - b * e,
      ac = a * g - c * e,
      ad = a * h - d * e,
      bc = b * g - c * f,
      bd = b * h - d * f,
      cd = c * h - d * g;
    const ij = i * n - j * m,
      ik = i * o - k * m,
      il = i * p - l * m,
      jk = j * o - k * n,
      jl = j * p - l * n,
      kl = k * p - l * o;
    const det = ab * kl - ac * jl + ad * jk + bc * il - bd * ik + cd * ij;
    const singular = det === 0;
    if (singular) {
      this.elements.fill(0);
      return this;
    }
    const t = 1 / det;
    return this.set(
      (f * kl - g * jl + h * jk) * t,
      (-b * kl + c * jl - d * jk) * t,
      (n * cd - o * bd + p * bc) * t,
      (-j * cd + k * bd - l * bc) * t,
      (-e * kl + g * il - h * ik) * t,
      (a * kl - c * il + d * ik) * t,
      (-m * cd + o * ad - p * ac) * t,
      (i * cd - k * ad + l * ac) * t,
      (e * jl - f * il + h * ij) * t,
      (-a * jl + b * il - d * ij) * t,
      (m * bd - n * ad + p * ab) * t,
      (-i * bd + j * ad - l * ab) * t,
      (-e * jk + f * ik - g * ij) * t,
      (a * jk - b * ik + c * ij) * t,
      (-m * bc + n * ac - o * ab) * t,
      (i * bc - j * ac + k * ab) * t,
    );
  }
  setPosition(x: number | XYZ, y = 0, z = 0) {
    const e = this.elements;
    const fromVector = typeof x !== "number";
    e[12] = fromVector ? x.x : x;
    e[13] = fromVector ? x.y : y;
    e[14] = fromVector ? x.z : z;
    return this;
  }
  makeTranslation(x: number | XYZ, y = 0, z = 0) {
    return this.identity().setPosition(x, y, z);
  }
  scale(v: XYZ) {
    const e = this.elements;
    for (let i = 0; i < 4; i++) {
      e[i] *= v.x;
      e[4 + i] *= v.y;
      e[8 + i] *= v.z;
    }
    return this;
  }
  makeScale(x: number, y: number, z: number) {
    return this.set(x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1);
  }
  makeRotationX(angle: number) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    return this.set(1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1);
  }
  makeRotationY(angle: number) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    return this.set(c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1);
  }
  makeRotationZ(angle: number) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    return this.set(c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  }
  makeRotationFromQuaternion(q: XYZW) {
    return this.compose({ x: 0, y: 0, z: 0 }, q, { x: 1, y: 1, z: 1 });
  }
  makeBasis(right: XYZ, up: XYZ, back: XYZ) {
    return this.set(right.x, up.x, back.x, 0, right.y, up.y, back.y, 0, right.z, up.z, back.z, 0, 0, 0, 0, 1);
  }
  lookAt(eye: XYZ, target: XYZ, up: XYZ) {
    const back = new Vector3().subVectors(eye, target).normalize();
    const coincident = back.lengthSq() === 0;
    if (coincident) back.z = 1;
    const right = new Vector3().crossVectors(up, back);
    const pole = right.lengthSq() < 1e-16;
    if (pole) {
      const vertical = Math.abs(back.y) > 0.9;
      right.crossVectors(vertical ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 }, back);
    }
    right.normalize();
    return this.makeBasis(right, new Vector3().crossVectors(back, right), back);
  }
  compose(position: XYZ, { x, y, z, w }: XYZW, scale: XYZ) {
    const sx = scale.x,
      sy = scale.y,
      sz = scale.z;
    return this.set(
      (1 - 2 * (y * y + z * z)) * sx,
      2 * (x * y - z * w) * sy,
      2 * (x * z + y * w) * sz,
      position.x,
      2 * (x * y + z * w) * sx,
      (1 - 2 * (x * x + z * z)) * sy,
      2 * (y * z - x * w) * sz,
      position.y,
      2 * (x * z - y * w) * sx,
      2 * (y * z + x * w) * sy,
      (1 - 2 * (x * x + y * y)) * sz,
      position.z,
      0,
      0,
      0,
      1,
    );
  }
  private axisSize(i: number) {
    const e = this.elements;
    return Math.sqrt(e[i] * e[i] + e[i + 1] * e[i + 1] + e[i + 2] * e[i + 2]);
  }
  getMaxScaleOnAxis() {
    return Math.max(this.axisSize(0), this.axisSize(4), this.axisSize(8));
  }
  extractRotation(m: Matrix4) {
    const sx = m.axisSize(0) * (m.determinant() < 0 ? -1 : 1),
      sy = m.axisSize(4),
      sz = m.axisSize(8),
      e = m.elements;
    const collapsed = sx * sy * sz === 0;
    if (collapsed) return this.identity();
    return this.set(
      e[0] / sx,
      e[4] / sy,
      e[8] / sz,
      0,
      e[1] / sx,
      e[5] / sy,
      e[9] / sz,
      0,
      e[2] / sx,
      e[6] / sy,
      e[10] / sz,
      0,
      0,
      0,
      0,
      1,
    );
  }
  decompose(position: Vector3, rotation: Quaternion, scale: Vector3) {
    position.setFromMatrixPosition(this);
    scale.set(this.axisSize(0) * (this.determinant() < 0 ? -1 : 1), this.axisSize(4), this.axisSize(8));
    rotation.setFromRotationMatrix(new Matrix4().extractRotation(this));
    return this;
  }
  // Right handed camera looks along −Z. In WebGPU clip space 0 ≤ z ≤ w.
  // Reverse depth maps −near to 1 and −far to 0 for both projection types.
  makePerspective(left: number, right: number, top: number, bottom: number, near: number, far: number) {
    const width = right - left,
      height = top - bottom;
    const depth = near / (far - near);
    return this.set(
      (2 * near) / width,
      0,
      (right + left) / width,
      0,
      0,
      (2 * near) / height,
      (top + bottom) / height,
      0,
      0,
      0,
      depth,
      near * (1 + depth),
      0,
      0,
      -1,
      0,
    );
  }
  makeOrthographic(left: number, right: number, top: number, bottom: number, near: number, far: number) {
    const width = right - left,
      height = top - bottom,
      depth = far - near;
    return this.set(
      2 / width,
      0,
      0,
      -(right + left) / width,
      0,
      2 / height,
      0,
      -(top + bottom) / height,
      0,
      0,
      1 / depth,
      far / depth,
      0,
      0,
      0,
      1,
    );
  }
}
