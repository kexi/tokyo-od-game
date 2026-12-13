// The bounding-volume maths of 3d-tiles-renderer's three.js layer (0.5.3, src/three/renderer/math),
// ported onto src/gpu: oriented boxes, the WGS84 ellipsoid and its regions, the frustum with
// corners, and a tile's bounding volume. Kept to the library's own arithmetic so a tile loads, and a
// region or a gate opens, exactly where it did with three (tests/plateauRoot.test.ts).
import { WGS84_HEIGHT, WGS84_RADIUS } from "3d-tiles-renderer/core";
import { Box3, Frustum, Matrix3, Matrix4, Plane, Sphere, Vector3, type XYZ } from "../gpu/math";

const vNorm = new Vector3();
const vMin = new Vector3();
const vMax = new Vector3();

/** An oriented box: `box` in the frame `transform` puts into the parent's (ECEF for tiles). */
export class OBB {
  readonly box: Box3;
  readonly transform: Matrix4;
  readonly inverseTransform = new Matrix4();
  readonly points = Array.from({ length: 8 }, () => new Vector3());
  readonly planes = Array.from({ length: 6 }, () => new Plane());

  constructor(box = new Box3(), transform = new Matrix4()) {
    this.box = box.clone();
    this.transform = transform.clone();
  }

  copy(source: OBB): this {
    this.box.copy(source.box);
    this.transform.copy(source.transform);
    this.update();
    return this;
  }

  clone(): OBB {
    return new OBB().copy(this);
  }

  clampPoint(point: XYZ, result: Vector3): Vector3 {
    return result
      .copy(point)
      .applyMatrix4(this.inverseTransform)
      .clamp(this.box.min, this.box.max)
      .applyMatrix4(this.transform);
  }

  distanceToPoint(point: Vector3): number {
    return this.clampPoint(point, vNorm).distanceTo(point);
  }

  containsPoint(point: XYZ): boolean {
    vNorm.copy(point).applyMatrix4(this.inverseTransform);
    return this.box.containsPoint(vNorm);
  }

  /** Recomputes the inverse, the corners and the face planes after `box` or `transform` changed. */
  update(): void {
    const { points, transform, box } = this;
    this.inverseTransform.copy(transform).invert();
    const { min, max } = box;
    let index = 0;
    for (let x = -1; x <= 1; x += 2)
      for (let y = -1; y <= 1; y += 2)
        for (let z = -1; z <= 1; z += 2)
          points[index++]
            .set(x < 0 ? min.x : max.x, y < 0 ? min.y : max.y, z < 0 ? min.z : max.z)
            .applyMatrix4(transform);
    vMin.copy(box.min).applyMatrix4(transform);
    vMax.copy(box.max).applyMatrix4(transform);
    const axes: [number, number, number][] = [
      [0, 0, 1],
      [0, 1, 0],
      [1, 0, 0],
    ];
    axes.forEach(([x, y, z], i) => {
      vNorm.set(x, y, z).transformDirection(transform);
      this.planes[2 * i].setFromNormalAndCoplanarPoint(vNorm, vMin);
      this.planes[2 * i + 1].setFromNormalAndCoplanarPoint(vNorm, vMax).negate();
    });
  }

  intersectsSphere(sphere: Sphere): boolean {
    this.clampPoint(sphere.center, vNorm);
    return vNorm.distanceToSquared(sphere.center) <= sphere.radius * sphere.radius;
  }

  intersectsFrustum(frustum: ExtendedFrustum): boolean {
    return this.intersectsPlaneShape(frustum.planes, frustum.points);
  }

  intersectsOBB(obb: OBB): boolean {
    return this.intersectsPlaneShape(obb.planes, obb.points);
  }

  /** Separating planes: neither shape's faces have the other wholly outside. */
  private intersectsPlaneShape(otherPlanes: readonly Plane[], otherPoints: readonly Vector3[]): boolean {
    const isOutside = (planes: readonly Plane[], points: readonly Vector3[]) =>
      planes.some((plane) => points.every((p) => plane.distanceToPoint(p) < 0));
    return !isOutside(otherPlanes, this.points) && !isOutside(this.planes, otherPoints);
  }
}

const vEllipse = new Vector3();

/** An ellipsoid of revolution (x = y), centred at the origin, z its polar axis (ECEF). */
export class Ellipsoid {
  readonly radius: Vector3;
  name = "";

  constructor(x = 1, y = 1, z = 1) {
    this.radius = new Vector3(x, y, z);
  }

  clone(): Ellipsoid {
    const ellipsoid = new Ellipsoid().copy(this);
    ellipsoid.name = this.name;
    return ellipsoid;
  }

  copy(source: Ellipsoid): this {
    this.radius.copy(source.radius);
    return this;
  }

  /** The surface normal at a latitude and longitude (radians). */
  getCartographicToNormal(lat: number, lon: number, target: Vector3): Vector3 {
    return target
      .set(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat))
      .normalize();
  }

  /** The point at a latitude, a longitude (radians) and a height above the surface (m). */
  getCartographicToPosition(lat: number, lon: number, height: number, target: Vector3): Vector3 {
    // Cesium's Ellipsoid.cartographicToCartesian, as the library does it.
    const normal = this.getCartographicToNormal(lat, lon, new Vector3());
    const { radius } = this;
    vEllipse.set(normal.x * radius.x ** 2, normal.y * radius.y ** 2, normal.z * radius.z ** 2);
    const gamma = Math.sqrt(normal.dot(vEllipse));
    vEllipse.divideScalar(gamma);
    return target.copy(vEllipse).addScaledVector(normal, height);
  }
}

export const WGS84_ELLIPSOID = new Ellipsoid(WGS84_RADIUS, WGS84_RADIUS, WGS84_HEIGHT);
WGS84_ELLIPSOID.name = "WGS84 Earth";

const INFLATE_EPSILON = 1e-13;
const HALF_PI = Math.PI / 2;
const orthoX = new Vector3();
const orthoY = new Vector3();
const orthoZ = new Vector3();
const vRegion = new Vector3();
const invRegion = new Matrix4();
const boxRegion = new Box3();
const matrixRegion = new Matrix4();

/** A latitude-longitude-height box on an ellipsoid (3D Tiles' `region`, radians and metres). */
export class EllipsoidRegion extends Ellipsoid {
  constructor(
    x = 1,
    y = 1,
    z = 1,
    public latStart = -HALF_PI,
    public latEnd = HALF_PI,
    public lonStart = 0,
    public lonEnd = 2 * Math.PI,
    public heightStart = 0,
    public heightEnd = 0,
  ) {
    super(x, y, z);
  }

  private get nearEquatorLat(): number {
    if (this.latStart > 0) return this.latStart;
    if (this.latEnd < 0) return this.latEnd;
    return 0;
  }

  /** The region's oriented bounding box: `box` in the frame `matrix` puts into ECEF. */
  getBoundingBox(box: Box3, matrix: Matrix4): void {
    const { latStart, latEnd, lonStart, lonEnd, heightStart, heightEnd } = this;
    const latMid = (latStart + latEnd) * 0.5;
    const lonMid = (lonStart + lonEnd) * 0.5;
    const nearEquatorLat = this.nearEquatorLat;
    const at = (lat: number, lon: number, height: number) =>
      this.getCartographicToPosition(lat, lon, height, vRegion).applyMatrix4(invRegion);
    const { min, max } = box;
    min.setScalar(Infinity);
    max.setScalar(-Infinity);
    if (lonEnd - lonStart <= Math.PI) {
      this.getCartographicToNormal(latMid, lonMid, orthoZ);
      orthoY.set(0, 0, 1);
      orthoX.crossVectors(orthoY, orthoZ).normalize();
      orthoY.crossVectors(orthoZ, orthoX).normalize();
      matrix.makeBasis(orthoX, orthoY, orthoZ);
      invRegion.copy(matrix).invert();
      max.x = Math.abs(at(nearEquatorLat, lonStart, heightEnd).x);
      min.x = -max.x;
      max.y = at(latEnd, lonStart, heightEnd).y;
      max.y = Math.max(at(latEnd, lonMid, heightEnd).y, max.y);
      min.y = at(latStart, lonStart, heightEnd).y;
      min.y = Math.min(at(latStart, lonMid, heightEnd).y, min.y);
      max.z = at(latMid, lonMid, heightEnd).z;
      min.z = at(latStart, lonStart, heightStart).z;
      min.z = Math.min(at(latEnd, lonStart, heightStart).z, min.z);
    } else {
      this.getCartographicToPosition(nearEquatorLat, lonMid, heightEnd, orthoZ);
      orthoZ.z = 0;
      if (orthoZ.length() < 1e-10) orthoZ.set(1, 0, 0);
      else orthoZ.normalize();
      orthoY.set(0, 0, 1);
      orthoX.crossVectors(orthoZ, orthoY).normalize();
      matrix.makeBasis(orthoX, orthoY, orthoZ);
      invRegion.copy(matrix).invert();
      max.x = Math.abs(at(nearEquatorLat, lonMid + HALF_PI, heightEnd).x);
      min.x = -max.x;
      max.y = at(latEnd, 0, latEnd < 0 ? heightStart : heightEnd).y;
      min.y = at(latStart, 0, latStart > 0 ? heightStart : heightEnd).y;
      max.z = at(nearEquatorLat, lonMid, heightEnd).z;
      min.z = at(nearEquatorLat, lonEnd, heightEnd).z;
    }
    box.getCenter(vRegion);
    box.min.sub(vRegion).multiplyScalar(1 + INFLATE_EPSILON);
    box.max.sub(vRegion).multiplyScalar(1 + INFLATE_EPSILON);
    vRegion.applyMatrix4(matrix);
    matrix.setPosition(vRegion.x, vRegion.y, vRegion.z);
  }

  /** The region's bounding sphere (ECEF). */
  getBoundingSphere(sphere: Sphere): void {
    this.getBoundingBox(boxRegion, matrixRegion);
    sphere.center.setFromMatrixPosition(matrixRegion);
    let radiusSq = 0;
    const { latStart, latEnd, lonStart, lonEnd, heightStart, heightEnd } = this;
    const latMid = (latStart + latEnd) * 0.5;
    const lonMid = (lonStart + lonEnd) * 0.5;
    const nearEquatorLat = this.nearEquatorLat;
    const reach = (lat: number, lon: number, height: number) => {
      this.getCartographicToPosition(lat, lon, height, vRegion);
      radiusSq = Math.max(radiusSq, vRegion.distanceToSquared(sphere.center));
    };
    reach(nearEquatorLat, lonStart, heightEnd);
    reach(latEnd, lonStart, heightEnd);
    reach(latEnd, lonMid, heightEnd);
    reach(latStart, lonStart, heightEnd);
    reach(latStart, lonMid, heightEnd);
    reach(latMid, lonMid, heightEnd);
    reach(latStart, lonStart, heightStart);
    if (lonEnd - lonStart > Math.PI) reach(nearEquatorLat, lonMid + Math.PI, heightEnd);
    sphere.radius = Math.sqrt(radiusSq) * (1 + INFLATE_EPSILON);
  }
}

const mFrustum = new Matrix3();

/** A frustum that also keeps its eight corners (for the box-against-frustum test). */
export class ExtendedFrustum extends Frustum {
  readonly points = Array.from({ length: 8 }, () => new Vector3());

  override setFromProjectionMatrix(m: Matrix4): this {
    super.setFromProjectionMatrix(m);
    const p = this.planes;
    // Every corner where an x plane, a y plane and a depth plane meet.
    const corners: [Plane, Plane, Plane][] = [
      [p[0], p[3], p[4]],
      [p[1], p[3], p[4]],
      [p[0], p[2], p[4]],
      [p[1], p[2], p[4]],
      [p[0], p[3], p[5]],
      [p[1], p[3], p[5]],
      [p[0], p[2], p[5]],
      [p[1], p[2], p[5]],
    ];
    corners.forEach(([a, b, c], i) => {
      mFrustum.set(
        a.normal.x,
        a.normal.y,
        a.normal.z,
        b.normal.x,
        b.normal.y,
        b.normal.z,
        c.normal.x,
        c.normal.y,
        c.normal.z,
      );
      this.points[i].set(-a.constant, -b.constant, -c.constant).applyMatrix3(mFrustum.invert());
    });
    return this;
  }
}

const vX = new Vector3();
const vY = new Vector3();
const vZ = new Vector3();

/** A tile's bounds: a sphere, an oriented box, or a region (with its box), as the tileset gives them. */
export class TileBoundingVolume {
  sphere: Sphere | null = null;
  obb: OBB | null = null;
  region: EllipsoidRegion | null = null;
  regionObb: OBB | null = null;

  private get box(): OBB | null {
    return this.obb ?? this.regionObb;
  }

  distanceToPoint(point: Vector3): number {
    const sphereDistance = this.sphere ? Math.max(this.sphere.distanceToPoint(point), 0) : -Infinity;
    const obbDistance = this.box ? this.box.distanceToPoint(point) : -Infinity;
    return sphereDistance > obbDistance ? sphereDistance : obbDistance;
  }

  intersectsFrustum(frustum: ExtendedFrustum): boolean {
    const { sphere, box } = this;
    if (sphere && !frustum.intersectsSphere(sphere)) return false;
    if (box && !box.intersectsFrustum(frustum)) return false;
    return Boolean(sphere || box);
  }

  intersectsSphere(other: Sphere): boolean {
    const { sphere, box } = this;
    if (sphere && !sphere.intersectsSphere(other)) return false;
    if (box && !box.intersectsSphere(other)) return false;
    return Boolean(sphere || box);
  }

  intersectsOBB(other: OBB): boolean {
    const { sphere, box } = this;
    if (sphere && !other.intersectsSphere(sphere)) return false;
    if (box && !box.intersectsOBB(other)) return false;
    return Boolean(sphere || box);
  }

  getSphere(target: Sphere): Sphere {
    if (this.sphere) return target.copy(this.sphere);
    if (this.region) {
      this.region.getBoundingSphere(target);
      return target;
    }
    const box = this.box!;
    box.box.getBoundingSphere(target);
    return target.applyMatrix4(box.transform);
  }

  setObbData(data: readonly number[], transform: Matrix4): void {
    const obb = new OBB();
    vX.set(data[3], data[4], data[5]);
    vY.set(data[6], data[7], data[8]);
    vZ.set(data[9], data[10], data[11]);
    const scaleX = vX.length();
    const scaleY = vY.length();
    const scaleZ = vZ.length();
    vX.normalize();
    vY.normalize();
    vZ.normalize();
    if (scaleX === 0) vX.crossVectors(vY, vZ);
    if (scaleY === 0) vY.crossVectors(vX, vZ);
    if (scaleZ === 0) vZ.crossVectors(vX, vY);
    obb.transform
      .set(vX.x, vY.x, vZ.x, data[0], vX.y, vY.y, vZ.y, data[1], vX.z, vY.z, vZ.z, data[2], 0, 0, 0, 1)
      .premultiply(transform);
    obb.box.min.set(-scaleX, -scaleY, -scaleZ);
    obb.box.max.set(scaleX, scaleY, scaleZ);
    obb.update();
    this.obb = obb;
  }

  setSphereData(x: number, y: number, z: number, radius: number, transform: Matrix4): void {
    this.sphere = new Sphere(new Vector3(x, y, z), radius).applyMatrix4(transform);
  }

  setRegionData(
    ellipsoid: Ellipsoid,
    west: number,
    south: number,
    east: number,
    north: number,
    minHeight: number,
    maxHeight: number,
  ): void {
    const { x, y, z } = ellipsoid.radius;
    const region = new EllipsoidRegion(x, y, z, south, north, west, east, minHeight, maxHeight);
    const obb = new OBB();
    region.getBoundingBox(obb.box, obb.transform);
    obb.update();
    this.region = region;
    this.regionObb = obb;
  }
}
