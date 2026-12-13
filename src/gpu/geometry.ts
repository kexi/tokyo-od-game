import earcut from "earcut";
import { Box3, Matrix3, Matrix4, Quaternion, Sphere, Vector2, Vector3 } from "./math";

type AttributeArray =
  | Float32Array
  | Uint32Array
  | Int32Array
  | Uint16Array
  | Int16Array
  | Uint8Array
  | Int8Array;

export class BufferAttribute {
  readonly isInstancedBufferAttribute: boolean = false;
  version = 0;
  readonly updateRanges: Array<{ start: number; count: number }> = [];

  constructor(
    public array: AttributeArray,
    readonly itemSize: number,
    readonly normalized = false,
  ) {}

  get count(): number {
    return this.array.length / this.itemSize;
  }

  set needsUpdate(dirty: boolean) {
    if (dirty) this.version++;
  }

  addUpdateRange(start: number, count: number): void {
    this.updateRanges.push({ start, count });
  }

  clearUpdateRanges(): void {
    this.updateRanges.length = 0;
  }

  clone(): BufferAttribute {
    const Attribute = this.isInstancedBufferAttribute ? InstancedBufferAttribute : BufferAttribute;
    return new Attribute(this.array.slice(), this.itemSize, this.normalized);
  }

  getX(index: number): number {
    return this.array[index * this.itemSize];
  }
  getY(index: number): number {
    return this.array[index * this.itemSize + 1];
  }
  getZ(index: number): number {
    return this.array[index * this.itemSize + 2];
  }

  setX(index: number, value: number): this {
    this.array[index * this.itemSize] = value;
    return this;
  }

  setY(index: number, value: number): this {
    this.array[index * this.itemSize + 1] = value;
    return this;
  }

  setXYZ(index: number, x: number, y: number, z: number): this {
    const offset = index * this.itemSize;
    this.array[offset] = x;
    this.array[offset + 1] = y;
    this.array[offset + 2] = z;
    return this;
  }
}

export class Float32BufferAttribute extends BufferAttribute {
  constructor(data: ArrayLike<number>, itemSize: number) {
    super(new Float32Array(data), itemSize);
  }
}

export class InstancedBufferAttribute extends BufferAttribute {
  override readonly isInstancedBufferAttribute = true;
}

type GeometryGroup = { start: number; count: number; materialIndex: number };

export class BufferGeometry extends EventTarget {
  readonly attributes: Record<string, BufferAttribute> = {};
  index: BufferAttribute | null = null;
  readonly groups: GeometryGroup[] = [];
  readonly drawRange = { start: 0, count: Infinity };
  boundingBox: Box3 | null = null;
  boundingSphere: Sphere | null = null;

  getAttribute(name: string): BufferAttribute {
    return this.attributes[name];
  }

  setAttribute(name: string, data: BufferAttribute): this {
    this.attributes[name] = data;
    return this;
  }

  getIndex(): BufferAttribute | null {
    return this.index;
  }

  setIndex(data: BufferAttribute | number[] | null): this {
    if (Array.isArray(data)) {
      const IndexArray = data.some((v) => v >= 65536) ? Uint32Array : Uint16Array;
      this.index = new BufferAttribute(new IndexArray(data), 1);
      return this;
    }
    this.index = data;
    return this;
  }

  setDrawRange(start: number, count: number): void {
    this.drawRange.start = start;
    this.drawRange.count = count;
  }

  clone(): BufferGeometry {
    const copy = new BufferGeometry();
    for (const [key, data] of Object.entries(this.attributes)) copy.setAttribute(key, data.clone());
    copy.index = this.index?.clone() ?? null;
    copy.groups.push(...this.groups.map((group) => ({ ...group })));
    copy.setDrawRange(this.drawRange.start, this.drawRange.count);
    copy.boundingBox = this.boundingBox?.clone() ?? null;
    copy.boundingSphere = this.boundingSphere?.clone() ?? null;
    return copy;
  }

  dispose(): void {
    this.dispatchEvent(new Event("dispose"));
  }

  computeBoundingBox(): void {
    this.boundingBox = new Box3().setFromBufferAttribute(this.attributes.position);
  }

  computeBoundingSphere(): void {
    const p = this.attributes.position;
    const centre = new Box3().setFromBufferAttribute(p).getCenter(new Vector3());
    let radiusSquared = 0;
    const v = new Vector3();
    for (let i = 0; i < p.count; i++) {
      const d = v.fromBufferAttribute(p, i).distanceToSquared(centre);
      radiusSquared = Math.max(d, radiusSquared);
    }
    this.boundingSphere = new Sphere(centre, Math.sqrt(radiusSquared));
  }

  computeVertexNormals(): void {
    const p = this.attributes.position;
    const idx = this.index;
    const count = idx?.count ?? p.count;
    const normals = new Float32Array(p.count * 3);
    const a = new Vector3(),
      b = new Vector3(),
      c = new Vector3();
    for (let i = 0; i + 2 < count; i += 3) {
      const ia = idx?.getX(i) ?? i,
        ib = idx?.getX(i + 1) ?? i + 1,
        ic = idx?.getX(i + 2) ?? i + 2;
      b.fromBufferAttribute(p, ib);
      a.fromBufferAttribute(p, ia).sub(b);
      c.fromBufferAttribute(p, ic).sub(b).cross(a);
      for (const j of [ia, ib, ic]) {
        normals[3 * j] += c.x;
        normals[3 * j + 1] += c.y;
        normals[3 * j + 2] += c.z;
      }
    }
    for (let i = 0; i < normals.length; i += 3) {
      const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
      normals[i] /= length;
      normals[i + 1] /= length;
      normals[i + 2] /= length;
    }
    this.setAttribute("normal", new BufferAttribute(normals, 3));
  }

  applyMatrix4(m: Matrix4): this {
    const p = this.attributes.position,
      n = this.attributes.normal;
    const v = new Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    p.needsUpdate = true;
    if (n) {
      const normalMatrix = new Matrix3().getNormalMatrix(m);
      for (let i = 0; i < n.count; i++) {
        v.fromBufferAttribute(n, i).applyNormalMatrix(normalMatrix);
        n.setXYZ(i, v.x, v.y, v.z);
      }
      n.needsUpdate = true;
    }
    const hadBox = this.boundingBox !== null,
      hadSphere = this.boundingSphere !== null;
    if (hadBox) this.computeBoundingBox();
    if (hadSphere) this.computeBoundingSphere();
    return this;
  }

  translate(x: number, y: number, z: number): this {
    return this.applyMatrix4(new Matrix4().makeTranslation(x, y, z));
  }

  applyQuaternion(rotation: Quaternion): this {
    return this.applyMatrix4(new Matrix4().compose(new Vector3(), rotation, new Vector3(1, 1, 1)));
  }

  rotateX(angle: number): this {
    return this.applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), angle));
  }

  rotateZ(angle: number): this {
    return this.applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle));
  }
}

export class InstancedBufferGeometry extends BufferGeometry {
  instanceCount = Infinity;
}

/** All procedural primitives use the same vertex layout so lamp components can be batched. */
class Surface {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = [];
  readonly indices: number[] = [];

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    return this.positions.length / 3 - 1;
  }

  /** Positive u cross positive v points outwards. */
  grid(cols: number, rows: number, emit: (u: number, v: number) => void): void {
    const base = this.positions.length / 3;
    for (let row = 0; row <= rows; row++) {
      for (let col = 0; col <= cols; col++) {
        emit(col / cols, row / rows);
        const edge = row === rows || col === cols;
        if (edge) continue;
        const i = base + row * (cols + 1) + col,
          j = i + cols + 1;
        this.indices.push(i, i + 1, j, j, i + 1, j + 1);
      }
    }
  }

  write(target: BufferGeometry): void {
    target.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    target.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    target.setAttribute("uv", new Float32BufferAttribute(this.uvs, 2));
    target.setIndex(this.indices);
  }
}

export class PlaneGeometry extends BufferGeometry {
  constructor(width = 1, height = 1) {
    super();
    const face = new Surface();
    face.grid(1, 1, (u, v) => face.vertex((u - 0.5) * width, (v - 0.5) * height, 0, 0, 0, 1, u, v));
    face.write(this);
  }
}

export class BoxGeometry extends BufferGeometry {
  readonly parameters: { width: number; height: number; depth: number };
  constructor(width = 1, height = 1, depth = 1, columns = 1, rows = 1, slices = 1) {
    super();
    this.parameters = { width, height, depth };
    const faces = new Surface();
    const dimensions = [width, height, depth],
      divisions = [columns, rows, slices];
    // Material indices are used by vehicles and signs. Their printed front points along +Z.
    for (const [axis, horizontal, vertical] of [
      [0, 2, 1],
      [1, 0, 2],
      [2, 0, 1],
    ]) {
      for (const sign of [1, -1]) {
        const start = faces.indices.length;
        const p = [0, 0, 0],
          normal = [0, 0, 0];
        p[axis] = (sign * dimensions[axis]) / 2;
        normal[axis] = sign;
        faces.grid(divisions[horizontal], divisions[vertical], (u, v) => {
          p[horizontal] = (u - 0.5) * dimensions[horizontal] * (axis === 0 ? -sign : axis === 2 ? sign : 1);
          p[vertical] = (v - 0.5) * dimensions[vertical] * (axis === 1 ? -sign : 1);
          faces.vertex(p[0], p[1], p[2], normal[0], normal[1], normal[2], u, v);
        });
        this.groups.push({ start, count: faces.indices.length - start, materialIndex: this.groups.length });
      }
    }
    faces.write(this);
  }
}

export class CylinderGeometry extends BufferGeometry {
  constructor(
    top = 1,
    bottom = 1,
    height = 1,
    sides = 32,
    rows = 1,
    open = false,
    start = 0,
    arc = 2 * Math.PI,
  ) {
    super();
    const face = new Surface();
    const slope = (bottom - top) / height;
    const n = 1 / Math.hypot(slope, 1);
    face.grid(sides, rows, (u, v) => {
      const theta = start + arc * u;
      const x = Math.sin(theta),
        z = Math.cos(theta);
      const radius = bottom + (top - bottom) * v;
      face.vertex(x * radius, (v - 0.5) * height, z * radius, x * n, slope * n, z * n, u, v);
    });
    const cap = (sign: number, radius: number) => {
      const y = (sign * height) / 2;
      const center = face.vertex(0, y, 0, 0, sign, 0, 0.5, 0.5);
      for (let i = 0; i <= sides; i++) {
        const theta = start + (arc * i) / sides;
        const x = Math.sin(theta),
          z = Math.cos(theta);
        const at = face.vertex(x * radius, y, z * radius, 0, sign, 0, 0.5 + x / 2, 0.5 - (sign * z) / 2);
        const first = i === 0;
        if (first) continue;
        const topFace = sign === 1;
        if (topFace) face.indices.push(center, at - 1, at);
        else face.indices.push(center, at, at - 1);
      }
    };
    const hasTop = !open && top > 0,
      hasBottom = !open && bottom > 0;
    if (hasTop) cap(1, top);
    if (hasBottom) cap(-1, bottom);
    face.write(this);
  }
}

export class ConeGeometry extends CylinderGeometry {
  constructor(radius = 1, height = 1, sides = 32, rows = 1, open = false) {
    super(0, radius, height, sides, rows, open);
  }
}

export class CircleGeometry extends BufferGeometry {
  constructor(radius = 1, sides = 32) {
    super();
    const face = new Surface();
    face.vertex(0, 0, 0, 0, 0, 1, 0.5, 0.5);
    for (let i = 0; i <= sides; i++) {
      const angle = (i * 2 * Math.PI) / sides;
      const x = Math.cos(angle),
        y = Math.sin(angle);
      face.vertex(radius * x, radius * y, 0, 0, 0, 1, 0.5 + x / 2, 0.5 + y / 2);
      const first = i === 0;
      if (!first) face.indices.push(0, i, i + 1);
    }
    face.write(this);
  }
}

export class SphereGeometry extends BufferGeometry {
  constructor(radius = 1, sides = 32, rows = 16) {
    super();
    const face = new Surface();
    face.grid(sides, rows, (u, v) => {
      const az = 2 * Math.PI * u,
        el = Math.PI * (v - 0.5);
      const x = Math.sin(az) * Math.cos(el),
        y = Math.sin(el),
        z = Math.cos(az) * Math.cos(el);
      face.vertex(radius * x, radius * y, radius * z, x, y, z, u, v);
    });
    face.write(this);
  }
}

export class OctahedronGeometry extends BufferGeometry {
  constructor(radius = 1) {
    super();
    const face = new Surface();
    for (const x of [-1, 1])
      for (const y of [-1, 1])
        for (const z of [-1, 1]) {
          const nx = x / Math.sqrt(3),
            ny = y / Math.sqrt(3),
            nz = z / Math.sqrt(3);
          const a = face.vertex(x * radius, 0, 0, nx, ny, nz, 0, 0);
          const b = face.vertex(0, y * radius, 0, nx, ny, nz, 1, 0);
          const c = face.vertex(0, 0, z * radius, nx, ny, nz, 0.5, 1);
          const positive = x * y * z > 0;
          if (positive) face.indices.push(a, b, c);
          else face.indices.push(a, c, b);
        }
    face.write(this);
  }
}

export function mergeGeometries(parts: BufferGeometry[]): BufferGeometry {
  const merged = new BufferGeometry();
  const indices: number[] = [];
  let offset = 0;
  for (const part of parts) {
    const positions = part.attributes.position;
    const n = part.index?.count ?? positions.count;
    for (let i = 0; i < n; i++) indices.push(offset + (part.index?.getX(i) ?? i));
    offset += positions.count;
  }
  for (const [key, attr] of Object.entries(parts[0].attributes)) {
    const values = new Float32Array(offset * attr.itemSize);
    let cursor = 0;
    for (const part of parts) {
      const src = part.attributes[key];
      const compatible = src && src.itemSize === attr.itemSize;
      if (!compatible) throw new Error(`Incompatible vertex attribute ${key}`);
      values.set(src.array, cursor);
      cursor += src.array.length;
    }
    merged.setAttribute(key, new BufferAttribute(values, attr.itemSize));
  }
  return merged.setIndex(indices);
}

export const ShapeUtils = {
  triangulateShape(outer: Vector2[], holes: Vector2[][]): number[][] {
    const vertices: number[] = [];
    const starts: number[] = [];
    for (const ring of [outer, ...holes]) {
      const isHole = ring !== outer;
      if (isHole) starts.push(vertices.length / 2);
      for (const pt of ring) vertices.push(pt.x, pt.y);
    }
    const indices = earcut(vertices, starts);
    const triangles: number[][] = [];
    for (let i = 0; i < indices.length; i += 3) triangles.push([indices[i], indices[i + 1], indices[i + 2]]);
    return triangles;
  },
};

/** Closed, bevelled arrow profile centred on the XY plane. */
export class ExtrudeGeometry extends BufferGeometry {
  constructor(profile: [number, number][], depth: number, bevel: number) {
    super();
    const points = profile.map(([x, y]) => new Vector2(x, y));
    const n = points.length;
    const normal = (i: number) => {
      const a = points[i],
        b = points[(i + 1) % n];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      return new Vector2((b.y - a.y) / length, (a.x - b.x) / length);
    };
    const area = points.reduce((sum, p, i) => {
      const q = points[(i + 1) % n];
      return sum + p.x * q.y - p.y * q.x;
    }, 0);
    const clockwise = area < 0;
    if (clockwise) points.reverse();

    // Intersect the two offset edges at each vertex, including inside corners.
    const shell = points.map((p, i) => {
      const a = normal((i + n - 1) % n),
        b = normal(i);
      const distance = bevel / (1 + a.x * b.x + a.y * b.y);
      return new Vector2(p.x + (a.x + b.x) * distance, p.y + (a.y + b.y) * distance);
    });
    const vertices: number[] = [];
    const level = depth / 2;
    const capZ = level + bevel;
    const add = (p: Vector2, z: number) => vertices.push(p.x, p.y, z);
    for (const [a, b, c] of ShapeUtils.triangulateShape(points, [])) {
      add(points[a], capZ);
      add(points[b], capZ);
      add(points[c], capZ);
      add(points[c], -capZ);
      add(points[b], -capZ);
      add(points[a], -capZ);
    }
    const band = (low: Vector2[], high: Vector2[], z0: number, z1: number) => {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        add(low[i], z0);
        add(low[j], z0);
        add(high[i], z1);
        add(high[i], z1);
        add(low[j], z0);
        add(high[j], z1);
      }
    };
    band(points, shell, -capZ, -level);
    band(shell, shell, -level, level);
    band(shell, points, level, capZ);
    this.setAttribute("position", new Float32BufferAttribute(vertices, 3));
    this.computeVertexNormals();
  }
}
