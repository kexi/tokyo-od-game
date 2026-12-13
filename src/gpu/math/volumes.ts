import { Matrix4, Vector3, Vector4, type PositionAttribute, type XYZ } from "./linear";
import type { Object3D } from "../scene";
import type { BufferGeometry } from "../geometry";

export class Box3 {
  constructor(
    public min = new Vector3(Infinity, Infinity, Infinity),
    public max = new Vector3(-Infinity, -Infinity, -Infinity),
  ) {}
  makeEmpty() {
    this.min.setScalar(Infinity);
    this.max.setScalar(-Infinity);
    return this;
  }
  isEmpty() {
    return this.max.x < this.min.x || this.max.y < this.min.y || this.max.z < this.min.z;
  }
  copy(other: Box3) {
    this.min.copy(other.min);
    this.max.copy(other.max);
    return this;
  }
  clone() {
    return new Box3().copy(this);
  }
  getCenter(target: Vector3) {
    return this.isEmpty() ? target.setScalar(0) : target.addVectors(this.min, this.max).multiplyScalar(0.5);
  }
  getSize(target: Vector3) {
    return this.isEmpty() ? target.setScalar(0) : target.subVectors(this.max, this.min);
  }
  getBoundingSphere(sphere: Sphere) {
    this.getCenter(sphere.center);
    sphere.radius = this.isEmpty() ? -1 : 0.5 * this.min.distanceTo(this.max);
    return sphere;
  }
  expandByPoint({ x, y, z }: XYZ) {
    const { min, max } = this;
    min.x = Math.min(min.x, x);
    min.y = Math.min(min.y, y);
    min.z = Math.min(min.z, z);
    max.x = Math.max(max.x, x);
    max.y = Math.max(max.y, y);
    max.z = Math.max(max.z, z);
    return this;
  }
  union(box: Box3) {
    const empty = box.isEmpty();
    if (empty) return this;
    return this.expandByPoint(box.min).expandByPoint(box.max);
  }
  setFromBufferAttribute(a: PositionAttribute) {
    this.makeEmpty();
    const p = new Vector3();
    for (let i = 0; i < a.count; i++) this.expandByPoint(p.fromBufferAttribute(a, i));
    return this;
  }
  setFromObject(root: Object3D) {
    return this.makeEmpty().expandByObject(root);
  }
  expandByObject(root: Object3D) {
    const part = new Box3();
    root.updateWorldMatrix(true, true);
    root.traverse((node) => {
      const geometry = (node as { geometry?: BufferGeometry }).geometry;
      if (!geometry) return;
      const needsBounds = !geometry.boundingBox;
      if (needsBounds) geometry.computeBoundingBox();
      if (geometry.boundingBox) this.union(part.copy(geometry.boundingBox).applyMatrix4(node.matrixWorld));
    });
    return this;
  }
  containsPoint({ x, y, z }: XYZ) {
    const { min, max } = this;
    return x >= min.x && x <= max.x && y >= min.y && y <= max.y && z >= min.z && z <= max.z;
  }
  intersectsBox(box: Box3) {
    const { min, max } = this;
    return !(
      box.max.x < min.x ||
      box.min.x > max.x ||
      box.max.y < min.y ||
      box.min.y > max.y ||
      box.max.z < min.z ||
      box.min.z > max.z
    );
  }
  applyMatrix4(m: Matrix4) {
    const empty = this.isEmpty();
    if (empty) return this;
    const low = this.min.clone(),
      high = this.max.clone(),
      point = new Vector3();
    this.makeEmpty();
    for (let mask = 0; mask < 8; mask++) {
      point.set(mask & 1 ? high.x : low.x, mask & 2 ? high.y : low.y, mask & 4 ? high.z : low.z);
      this.expandByPoint(point.applyMatrix4(m));
    }
    return this;
  }
}

export class Sphere {
  constructor(
    public center = new Vector3(),
    public radius = -1,
  ) {}
  set(center: XYZ, radius: number) {
    this.center.copy(center);
    this.radius = radius;
    return this;
  }
  copy(other: Sphere) {
    return this.set(other.center, other.radius);
  }
  clone() {
    return new Sphere().copy(this);
  }
  distanceToPoint(p: XYZ) {
    return this.center.distanceTo(p) - this.radius;
  }
  containsPoint(p: XYZ) {
    return this.center.distanceToSquared(p) <= this.radius * this.radius;
  }
  intersectsSphere(other: Sphere) {
    const r = this.radius + other.radius;
    return this.center.distanceToSquared(other.center) <= r * r;
  }
  applyMatrix4(m: Matrix4) {
    this.center.applyMatrix4(m);
    this.radius *= m.getMaxScaleOnAxis();
    return this;
  }
  union(other: Sphere) {
    const otherEmpty = other.radius < 0;
    if (otherEmpty) return this;
    const d = this.center.distanceTo(other.center);
    const contained = this.radius < 0 || d + this.radius <= other.radius;
    if (contained) return this.copy(other);
    const contains = d + other.radius <= this.radius;
    if (contains) return this;
    const radius = (d + this.radius + other.radius) / 2;
    this.center.lerp(other.center, (radius - this.radius) / d);
    this.radius = radius;
    return this;
  }
}

export class Plane {
  constructor(
    public normal = new Vector3(1, 0, 0),
    public constant = 0,
  ) {}
  setComponents(x: number, y: number, z: number, w: number) {
    this.normal.set(x, y, z);
    const length = this.normal.length() || 1;
    this.normal.divideScalar(length);
    this.constant = w / length;
    return this;
  }
  applyMatrix4(m: Matrix4) {
    const p = new Vector4(this.normal.x, this.normal.y, this.normal.z, this.constant).applyMatrix4(
      m.clone().invert().transpose(),
    );
    return this.setComponents(p.x, p.y, p.z, p.w);
  }
  distanceToPoint(p: XYZ) {
    return this.normal.dot(p) + this.constant;
  }
  setFromNormalAndCoplanarPoint(normal: XYZ, point: XYZ) {
    this.normal.copy(normal);
    this.constant = -this.normal.dot(point);
    return this;
  }
  negate() {
    this.constant *= -1;
    this.normal.negate();
    return this;
  }
  copy(plane: Plane) {
    this.normal.copy(plane.normal);
    this.constant = plane.constant;
    return this;
  }
}

type Cullable = {
  matrixWorld: Matrix4;
  geometry: BufferGeometry;
  boundingSphere?: Sphere | null;
  computeBoundingSphere?: () => void;
};

export class Frustum {
  readonly planes = Array.from({ length: 6 }, () => new Plane());
  private readonly worldSphere = new Sphere();
  setFromProjectionMatrix(m: Matrix4) {
    // WebGPU clip inequalities: -w ≤ x,y ≤ w and 0 ≤ z ≤ w.
    const e = m.elements;
    for (let axis = 0; axis < 3; axis++) {
      this.planes[2 * axis].setComponents(
        e[3] - e[axis],
        e[7] - e[axis + 4],
        e[11] - e[axis + 8],
        e[15] - e[axis + 12],
      );
      const depth = axis === 2;
      const w = depth ? 0 : 1;
      this.planes[2 * axis + 1].setComponents(
        w * e[3] + e[axis],
        w * e[7] + e[axis + 4],
        w * e[11] + e[axis + 8],
        w * e[15] + e[axis + 12],
      );
    }
    return this;
  }
  intersectsSphere(sphere: Sphere) {
    for (const plane of this.planes) {
      const outside = plane.distanceToPoint(sphere.center) < -sphere.radius;
      if (outside) return false;
    }
    return true;
  }
  intersectsObject(mesh: Cullable) {
    // An instanced mesh owns a bound enclosing all instances. A plain mesh shares geometry.
    const owner = mesh.computeBoundingSphere ? mesh : mesh.geometry;
    const pending = !owner.boundingSphere;
    if (pending) owner.computeBoundingSphere?.();
    const local = owner.boundingSphere;
    if (!local) return true;
    return this.intersectsSphere(this.worldSphere.copy(local).applyMatrix4(mesh.matrixWorld));
  }
}

export class Ray {
  constructor(
    public origin = new Vector3(),
    public direction = new Vector3(0, 0, -1),
  ) {}
  at(t: number, target: Vector3) {
    return target.copy(this.origin).addScaledVector(this.direction, t);
  }
  applyMatrix4(m: Matrix4) {
    this.origin.applyMatrix4(m);
    this.direction.transformDirection(m);
    return this;
  }
  copy(ray: Ray) {
    this.origin.copy(ray.origin);
    this.direction.copy(ray.direction);
    return this;
  }
  intersectTriangle(a: XYZ, b: XYZ, c: XYZ, backfaceCulling: boolean, target: Vector3) {
    // Möller–Trumbore, in scalars to keep mesh picking allocation-free.
    const ux = b.x - a.x,
      uy = b.y - a.y,
      uz = b.z - a.z;
    const vx = c.x - a.x,
      vy = c.y - a.y,
      vz = c.z - a.z;
    const d = this.direction;
    const px = d.y * vz - d.z * vy,
      py = d.z * vx - d.x * vz,
      pz = d.x * vy - d.y * vx;
    const det = ux * px + uy * py + uz * pz;
    const culled = det === 0 || (backfaceCulling && det < 0);
    if (culled) return null;
    const x = this.origin.x - a.x,
      y = this.origin.y - a.y,
      z = this.origin.z - a.z;
    const u = (x * px + y * py + z * pz) / det;
    const outsideU = u < 0 || u > 1;
    if (outsideU) return null;
    const qx = y * uz - z * uy,
      qy = z * ux - x * uz,
      qz = x * uy - y * ux;
    const v = (d.x * qx + d.y * qy + d.z * qz) / det;
    const outsideV = v < 0 || u + v > 1;
    if (outsideV) return null;
    const t = (vx * qx + vy * qy + vz * qz) / det;
    return t < 0 ? null : this.at(t, target);
  }
}
