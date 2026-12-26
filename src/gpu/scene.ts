import { Box3, Color, Euler, Matrix4, Quaternion, Ray, Sphere, Vector2, Vector3 } from "./math";
import { BufferGeometry, Float32BufferAttribute, InstancedBufferAttribute, PlaneGeometry } from "./geometry";
import {
  BackSide,
  DoubleSide,
  LineBasicMaterial,
  MeshBasicMaterial,
  type Material,
  type SpriteMaterial,
  type Texture,
} from "./material";
import type { OcclusionQuery } from "./occlusion";

class Layers {
  mask = 1;

  set(layer: number): void {
    this.mask = 1 << layer;
  }
  enable(layer: number): void {
    this.mask |= 1 << layer;
  }
  enableAll(): void {
    this.mask = -1;
  }
  test(other: Layers): boolean {
    return (this.mask & other.mask) !== 0;
  }
}

let nextId = 0;
const rightAxis = new Vector3(1, 0, 0);
const vertical = new Vector3(0, 1, 0);
const forward = new Vector3(0, 0, 1);

/** Hierarchical transforms are evaluated in double precision up to the GPU upload. */
export class Object3D extends EventTarget {
  readonly id = nextId++;
  name = "";
  // Any, as three types it: callers keep their own shapes there.
  // oxlint-disable-next-line no-explicit-any
  userData: Record<string, any> = {};
  parent: Object3D | null = null;
  readonly children: Object3D[] = [];
  readonly layers = new Layers();
  visible = true;
  frustumCulled = true;
  renderOrder = 0;
  castShadow = false;
  receiveShadow = false;
  readonly position = new Vector3();
  readonly scale = new Vector3(1, 1, 1);
  readonly quaternion = new Quaternion();
  readonly rotation = new Euler();
  readonly up = new Vector3(0, 1, 0);
  readonly matrix = new Matrix4();
  readonly matrixWorld = new Matrix4();
  matrixAutoUpdate = true;
  matrixWorldAutoUpdate = true;
  matrixWorldNeedsUpdate = true;

  constructor() {
    super();
    this.rotation.onChange(() => this.quaternion.setFromEuler(this.rotation, false));
    this.quaternion.onChange(() =>
      this.rotation.setFromQuaternion(this.quaternion, this.rotation.order, false),
    );
  }

  add(...objects: Object3D[]): this {
    for (const child of objects) {
      const self = child === this;
      if (self) throw new Error("An object cannot parent itself");
      for (let node = this.parent; node; node = node.parent) {
        const cyclic = child === node;
        if (cyclic) throw new Error("Cycle in scene graph");
      }
      child.removeFromParent();
      this.children.push(child);
      child.parent = this;
      child.matrixWorldNeedsUpdate = true;
    }
    return this;
  }

  remove(...objects: Object3D[]): this {
    for (const child of objects) {
      const index = this.children.indexOf(child);
      const attached = index >= 0;
      if (!attached) continue;
      this.children.splice(index, 1);
      child.parent = null;
      child.matrixWorldNeedsUpdate = true;
    }
    return this;
  }

  removeFromParent(): this {
    this.parent?.remove(this);
    return this;
  }

  clear(): this {
    for (const child of this.children) {
      child.parent = null;
      child.matrixWorldNeedsUpdate = true;
    }
    this.children.length = 0;
    return this;
  }

  getObjectByName(name: string): Object3D | undefined {
    const match = this.name === name;
    if (match) return this;
    for (const child of this.children) {
      const found = child.getObjectByName(name);
      if (found) return found;
    }
  }

  traverse(visit: (object: Object3D) => void): void {
    visit(this);
    for (const child of this.children) child.traverse(visit);
  }

  traverseVisible(visit: (object: Object3D) => void): void {
    if (!this.visible) return;
    visit(this);
    for (const child of this.children) child.traverseVisible(visit);
  }

  protected copyTo<T extends Object3D>(copy: T, recursive: boolean): T {
    copy.name = this.name;
    copy.userData = { ...this.userData };
    copy.visible = this.visible;
    copy.frustumCulled = this.frustumCulled;
    copy.renderOrder = this.renderOrder;
    copy.castShadow = this.castShadow;
    copy.receiveShadow = this.receiveShadow;
    copy.layers.mask = this.layers.mask;
    copy.position.copy(this.position);
    copy.rotation.order = this.rotation.order;
    copy.quaternion.copy(this.quaternion);
    copy.scale.copy(this.scale);
    copy.up.copy(this.up);
    copy.matrix.copy(this.matrix);
    copy.matrixWorld.copy(this.matrixWorld);
    copy.matrixAutoUpdate = this.matrixAutoUpdate;
    copy.matrixWorldAutoUpdate = this.matrixWorldAutoUpdate;
    if (recursive) for (const child of this.children) copy.add(child.clone());
    return copy;
  }

  clone(recursive = true): Object3D {
    return this.copyTo(new Object3D(), recursive);
  }

  updateMatrix(): void {
    this.matrix.compose(this.position, this.quaternion, this.scale);
    this.matrixWorldNeedsUpdate = true;
  }

  protected updateTransform(): void {
    if (!this.matrixWorldAutoUpdate) return;
    if (this.parent) this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
    else this.matrixWorld.copy(this.matrix);
  }

  updateMatrixWorld(force = false): void {
    if (this.matrixAutoUpdate) this.updateMatrix();
    const changed = force || this.matrixWorldNeedsUpdate;
    if (changed) {
      this.updateTransform();
      this.matrixWorldNeedsUpdate = false;
    }
    for (const child of this.children) child.updateMatrixWorld(changed);
  }

  updateWorldMatrix(parents: boolean, children: boolean): void {
    if (parents) this.parent?.updateWorldMatrix(true, false);
    if (this.matrixAutoUpdate) this.updateMatrix();
    this.updateTransform();
    if (children) for (const child of this.children) child.updateWorldMatrix(false, true);
  }

  applyMatrix4(transform: Matrix4): this {
    if (this.matrixAutoUpdate) this.updateMatrix();
    this.matrix.premultiply(transform).decompose(this.position, this.quaternion, this.scale);
    this.matrixWorldNeedsUpdate = true;
    return this;
  }

  localToWorld(point: Vector3): Vector3 {
    this.updateWorldMatrix(true, false);
    return point.applyMatrix4(this.matrixWorld);
  }

  worldToLocal(point: Vector3): Vector3 {
    this.updateWorldMatrix(true, false);
    return point.applyMatrix4(this.matrixWorld.clone().invert());
  }

  getWorldPosition(out: Vector3): Vector3 {
    this.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(this.matrixWorld);
  }

  getWorldQuaternion(out: Quaternion): Quaternion {
    this.updateWorldMatrix(true, false);
    this.matrixWorld.decompose(new Vector3(), out, new Vector3());
    return out;
  }

  getWorldDirection(out: Vector3): Vector3 {
    this.updateWorldMatrix(true, false);
    return out.set(0, 0, this instanceof Camera ? -1 : 1).transformDirection(this.matrixWorld);
  }

  lookAt(x: number | Vector3, y?: number, z?: number): void {
    const target = typeof x === "number" ? new Vector3(x, y, z) : x;
    const eye = this.getWorldPosition(new Vector3());
    const negativeZ = this instanceof Camera || this instanceof Light;
    const m = negativeZ
      ? new Matrix4().lookAt(eye, target, this.up)
      : new Matrix4().lookAt(target, eye, this.up);
    this.quaternion.setFromRotationMatrix(m);
    if (this.parent) this.quaternion.premultiply(this.parent.getWorldQuaternion(new Quaternion()).invert());
  }

  private rotate(axis: Vector3, radians: number): this {
    this.quaternion.multiply(new Quaternion().setFromAxisAngle(axis, radians));
    return this;
  }

  rotateX(radians: number): this {
    return this.rotate(rightAxis, radians);
  }
  rotateY(radians: number): this {
    return this.rotate(vertical, radians);
  }
  rotateZ(radians: number): this {
    return this.rotate(forward, radians);
  }

  translateX(distance: number): this {
    this.position.addScaledVector(rightAxis.clone().applyQuaternion(this.quaternion), distance);
    return this;
  }

  translateY(distance: number): this {
    this.position.addScaledVector(vertical.clone().applyQuaternion(this.quaternion), distance);
    return this;
  }

  translateZ(distance: number): this {
    this.position.addScaledVector(forward.clone().applyQuaternion(this.quaternion), distance);
    return this;
  }

  /** Tells whoever keeps GPU state for this object (none per object today) that it is gone. */
  dispose(): void {
    this.dispatchEvent(new Event("dispose"));
  }
}

export class Group extends Object3D {
  override clone(recursive = true): Group {
    return this.copyTo(new Group(), recursive);
  }
}

/** Horizontal patches of diffuse radiance in scene-linear units. */
export type BouncePatch = {
  x: number;
  y: number;
  z: number;
  radius: number;
  r: number;
  g: number;
  b: number;
};
export const MAX_BOUNCE_PATCHES = 8;

export class Scene extends Object3D {
  readonly bounce: BouncePatch[] = [];
  background: Color | null = null;
  environment: Texture | null = null;
  environmentIntensity = 1;
  fog: Fog | null = null;
}

export class Camera extends Object3D {
  readonly projectionMatrix = new Matrix4();
  readonly projectionMatrixInverse = new Matrix4();
  readonly matrixWorldInverse = new Matrix4();
  zoom = 1;

  constructor(
    public near = 0.1,
    public far = 2000,
  ) {
    super();
  }

  protected override updateTransform(): void {
    super.updateTransform();
    this.matrixWorldInverse.copy(this.matrixWorld).invert();
  }
}

export class PerspectiveCamera extends Camera {
  constructor(
    public fov = 50,
    public aspect = 1,
    near = 0.1,
    far = 2000,
  ) {
    super(near, far);
    this.updateProjectionMatrix();
  }

  updateProjectionMatrix(): void {
    const top = (this.near * Math.tan((this.fov * Math.PI) / 360)) / this.zoom;
    const extent = this.aspect * top;
    this.projectionMatrix.makePerspective(-extent, extent, top, -top, this.near, this.far);
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}

export class OrthographicCamera extends Camera {
  constructor(
    public left = -1,
    public right = 1,
    public top = 1,
    public bottom = -1,
    near = 0.1,
    far = 2000,
  ) {
    super(near, far);
    this.updateProjectionMatrix();
  }

  updateProjectionMatrix(): void {
    const cx = (this.left + this.right) / 2,
      cy = (this.top + this.bottom) / 2;
    const dx = (this.right - this.left) / (2 * this.zoom),
      dy = (this.top - this.bottom) / (2 * this.zoom);
    this.projectionMatrix.makeOrthographic(cx - dx, cx + dx, cy + dy, cy - dy, this.near, this.far);
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}

export class Mesh<
  G extends BufferGeometry = BufferGeometry,
  M extends Material | Material[] = Material | Material[],
> extends Object3D {
  readonly isMesh = true;
  onBeforeRender?: (renderer: unknown, scene: Object3D, camera: Camera) => void;
  /** Asks whether this mesh, or another with the same one, shows (its clones are not asked about). */
  occlusion: OcclusionQuery | null = null;
  material: M;

  geometry: G;

  constructor(geometry?: G, material?: M) {
    super();
    this.geometry = geometry ?? (new BufferGeometry() as G);
    this.material = material ?? (new MeshBasicMaterial() as M);
  }

  override clone(recursive = true): Mesh<G, M> {
    const mesh = new Mesh(this.geometry, this.material);
    mesh.onBeforeRender = this.onBeforeRender;
    return this.copyTo(mesh, recursive);
  }
}

export class InstancedMesh extends Mesh {
  readonly isInstancedMesh = true;
  readonly instanceMatrix: InstancedBufferAttribute;
  instanceColor: InstancedBufferAttribute | null = null;
  boundingSphere: Sphere | null = null;
  boundingBox: Box3 | null = null;

  constructor(
    geometry: BufferGeometry,
    material: Material,
    public count: number,
  ) {
    super(geometry, material);
    this.instanceMatrix = new InstancedBufferAttribute(new Float32Array(count * 16), 16);
    const identity = new Matrix4();
    for (let i = 0; i < count; i++) this.setMatrixAt(i, identity);
  }

  setMatrixAt(index: number, matrix: Matrix4): void {
    this.instanceMatrix.array.set(matrix.elements, index * 16);
    this.boundingBox = this.boundingSphere = null;
  }

  getMatrixAt(index: number, out: Matrix4): void {
    out.fromArray(this.instanceMatrix.array, index * 16);
  }

  setColorAt(index: number, color: Color): void {
    this.instanceColor ??= new InstancedBufferAttribute(
      new Float32Array(this.instanceMatrix.count * 3).fill(1),
      3,
    );
    this.instanceColor.setXYZ(index, color.r, color.g, color.b);
  }

  getColorAt(index: number, out: Color): void {
    const c = this.instanceColor;
    if (!c) return;
    out.setRGB(c.getX(index), c.getY(index), c.getZ(index));
  }

  computeBoundingSphere(): void {
    const noSphere = this.geometry.boundingSphere === null;
    if (noSphere) this.geometry.computeBoundingSphere();
    // No positions yet: no bound either (culling draws it), asked again next frame.
    if (this.geometry.boundingSphere === null) return;
    const sphere = new Sphere(),
      combined = new Sphere(),
      matrix = new Matrix4();
    for (let i = 0; i < this.count; i++) {
      this.getMatrixAt(i, matrix);
      combined.union(sphere.copy(this.geometry.boundingSphere!).applyMatrix4(matrix));
    }
    this.boundingSphere = combined;
  }

  override dispose(): void {
    this.dispatchEvent(new Event("dispose"));
  }
}

export class LineSegments extends Mesh<BufferGeometry, LineBasicMaterial> {
  readonly isLineSegments = true;
}

export class Sprite extends Mesh<PlaneGeometry, SpriteMaterial> {
  readonly isSprite = true;
  readonly center = new Vector2(0.5, 0.5);
  constructor(material: SpriteMaterial) {
    super(new PlaneGeometry(1, 1), material);
  }
}

export class GridHelper extends LineSegments {
  constructor(size: number, divisions: number, center: number, grid: number) {
    const geometry = new BufferGeometry();
    const pos: number[] = [],
      colors: number[] = [];
    const h = size / 2;
    for (let i = 0; i <= divisions; i++) {
      const d = (size * i) / divisions - h;
      pos.push(-h, 0, d, h, 0, d, d, 0, -h, d, 0, h);
      const color = new Color(2 * i === divisions ? center : grid);
      for (let j = 0; j < 4; j++) colors.push(color.r, color.g, color.b);
    }
    geometry.setAttribute("position", new Float32BufferAttribute(pos, 3));
    geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
    super(geometry, new LineBasicMaterial({ vertexColors: true }));
  }
}

export class Fog {
  readonly color: Color;
  constructor(
    color: number,
    public near: number,
    public far: number,
  ) {
    this.color = new Color(color);
  }
}

export class Light extends Object3D {
  readonly isLight = true;
  readonly color: Color;
  /** Lights only diffusely the surfaces whose lighting model asks (diffuseOnlyForMarkedLights). */
  diffuseOnly = false;
  constructor(
    color = 0xffffff,
    public intensity = 1,
  ) {
    super();
    this.color = new Color(color);
  }
}

export class AmbientLight extends Light {}

export class HemisphereLight extends Light {
  readonly groundColor: Color;
  constructor(sky: number, ground: number, intensity: number) {
    super(sky, intensity);
    this.groundColor = new Color(ground);
    this.position.y = 1;
  }
}

export class DirectionalLight extends Light {
  readonly target = new Object3D();
  readonly shadow = {
    camera: new OrthographicCamera(-5, 5, 5, -5, 0.5, 500),
    mapSize: new Vector2(512, 512),
    bias: 0,
    normalBias: 0,
    autoUpdate: true,
  };

  constructor(color: number, intensity: number) {
    super(color, intensity);
    this.position.y = 1;
  }
}

export class PointLight extends Light {
  constructor(
    color: number,
    intensity: number,
    public distance = 0,
    public decay = 2,
  ) {
    super(color, intensity);
  }
}

export class SpotLight extends PointLight {
  readonly target = new Object3D();
  constructor(
    color: number,
    intensity: number,
    distance: number,
    public angle: number,
    public penumbra: number,
    decay: number,
  ) {
    super(color, intensity, distance, decay);
  }
}

/** `face`: the numbers of the triangle's vertices in the geometry's attributes. */
type Hit = {
  object: Mesh;
  point: Vector3;
  distance: number;
  face: { a: number; b: number; c: number };
};

/** Picking for the model inspector, and a geometric reference for pavement tests. */
export class Raycaster {
  readonly ray: Ray;

  constructor(origin = new Vector3(), direction = new Vector3(0, 0, -1)) {
    this.ray = new Ray(origin, direction);
  }

  setFromCamera(ndc: Vector2, camera: PerspectiveCamera): void {
    camera.getWorldPosition(this.ray.origin);
    this.ray.direction.set(ndc.x, ndc.y, 1).unproject(camera).sub(this.ray.origin).normalize();
  }

  intersectObject(root: Object3D, recursive = true): Hit[] {
    return this.intersectObjects([root], recursive);
  }

  intersectObjects(roots: Object3D[], recursive = true): Hit[] {
    const hits: Hit[] = [];
    const visit = (obj: Object3D) => {
      const triangles = obj instanceof Mesh && !(obj instanceof LineSegments);
      if (!triangles) return;
      const { geometry, material, matrixWorld }: Mesh = obj;
      const pos = geometry.attributes.position,
        idx = geometry.index;
      if (!pos) return;
      const a = new Vector3(),
        b = new Vector3(),
        c = new Vector3(),
        hit = new Vector3();
      const { start, count } = geometry.drawRange;
      const end = Math.min(start + count, idx?.count ?? pos.count);
      const numberOf = (at: number) => idx?.getX(at) ?? at;
      const vertex = (point: Vector3, at: number) =>
        point.fromBufferAttribute(pos, numberOf(at)).applyMatrix4(matrixWorld);
      const mirrored = matrixWorld.determinant() < 0;
      for (let i = start; i + 2 < end; i += 3) {
        const m = Array.isArray(material)
          ? material[geometry.groups.find((g) => i >= g.start && i < g.start + g.count)?.materialIndex ?? 0]
          : material;
        const hidden = !m?.visible;
        if (hidden) continue;
        vertex(a, i);
        vertex(b, i + 1);
        vertex(c, i + 2);
        const reverse = (m.side === BackSide) !== mirrored;
        const result = this.ray.intersectTriangle(
          a,
          reverse ? c : b,
          reverse ? b : c,
          m.side !== DoubleSide,
          hit,
        );
        if (result)
          hits.push({
            object: obj,
            point: hit.clone(),
            distance: hit.distanceTo(this.ray.origin),
            face: { a: numberOf(i), b: numberOf(i + 1), c: numberOf(i + 2) },
          });
      }
    };
    for (const root of roots) {
      if (recursive) root.traverseVisible(visit);
      else if (root.visible) visit(root);
    }
    return hits.toSorted((a, b) => a.distance - b.distance);
  }
}
