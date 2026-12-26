import {
  type BufferGeometry,
  type Camera,
  Frustum,
  KEEP_PICTURE,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PerspectiveCamera,
  type Scene,
  Sphere,
  Vector3,
  type WebGPURenderer,
} from "../gpu";
import {
  cameraPosition,
  clamp,
  dot,
  float,
  max,
  mix,
  normalWorldGeometry,
  normalize,
  positionWorld,
  reflect,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { holdShadows, sceneTarget } from "../render/frame";
import { MIRROR_MIDDLE } from "./kerbsidePlan";
import { KERBSIDE_SPEC } from "./kerbsideSpec";

const { out, diameter } = KERBSIDE_SPEC.mirrorFace.mirror;
// The centre of the actual dome, 4 mm in front of the frame and 50 mm deeper than its rim.
const DEPTH = out + 0.004 + 0.05;
const MAX_DISTANCE = 42;
const PICTURES = 2;
const LIFT = new Matrix4().makeTranslation(0, 0, 0.002);

/** The frame's intersection bisector already includes the tilt down to the driver's eye.
 * Reflect the incoming sight line, so moving the eye changes which arm of the crossing is seen. */
export function aimRoadMirror(face: Matrix4, eye: Vector3, camera: PerspectiveCamera) {
  const centre = camera.position.set(0, MIRROR_MIDDLE, DEPTH).applyMatrix4(face);
  const axis = new Vector3(0, 0, 1).transformDirection(face);
  const ray = centre.clone().sub(eye).normalize();
  ray.addScaledVector(axis, -2 * ray.dot(axis));
  camera.lookAt(centre.clone().add(ray));
  camera.updateMatrixWorld();
  return axis;
}

function newPicture(renderer: WebGPURenderer, scene: Scene, geometry: BufferGeometry, simple: boolean) {
  const side = simple ? 128 : 256;
  const target = sceneTarget(renderer, side, side);
  const view = uniform(new Matrix4());
  const axis = uniform(new Vector3());
  // The model exaggerates the rim normals to 30° for its sky-only material. A 50 mm deep,
  // 800 mm wide dish leans about 14° at the rim. Project the reflected *directions* into the
  // last image so moving the eye between refreshes still moves the street in the glass.
  const normal = normalize(mix(axis, normalWorldGeometry, 0.47));
  const incoming = normalize(positionWorld.sub(cameraPosition));
  const projected = view.mul(vec4(reflect(incoming, normal), 0));
  // WebGPU targets start at the upper left. The reflection itself reverses the horizontal axis.
  const uv = projected.xy.div(max(projected.w, 0.001)).mul(vec2(0.5, -0.5)).add(0.5);
  const silver = texture(target.texture)
    .sample(clamp(uv, 0.001, 0.999))
    .level(float(0));
  const shade = clamp(dot(normal, incoming.negate()).mul(0.4).add(0.63), 0.5, 1);
  const material = new MeshBasicNodeMaterial();
  material.name = "road-mirror-reflection";
  material.colorNode = silver.rgb.mul(vec3(0.91, 0.94, 0.96)).mul(shade);
  // Use the same dome as the instanced, sky-only glass. Keep it underneath as the fallback
  // for the far street and during other reflections, without rebuilding the instance buffer.
  const mesh = new Mesh(geometry, material);
  mesh.name = material.name;
  mesh.visible = false;
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  return { mesh, target, view, axis, face: null as Matrix4 | null, refreshed: -Infinity };
}

/** Two nearby mirrors can face opposite streets on the same pole. Limit their combined cost to
 * one small offscreen pass per frame, and only while the glass is within the camera frustum. */
export class RoadMirrors {
  private readonly lens = new PerspectiveCamera(88, 1, 0.42, 250);
  private readonly frustum = new Frustum();
  private readonly combined = new Matrix4();
  private readonly bound = new Sphere(new Vector3(), diameter / 2 + 0.01);
  private readonly eye = new Vector3();
  private readonly axis = new Vector3();
  private readonly toEye = new Vector3();
  private readonly pictures: ReturnType<typeof newPicture>[] = [];

  constructor(
    private readonly scene: Scene,
    private readonly glass: BufferGeometry,
  ) {}

  reset() {
    for (const slot of this.pictures) {
      slot.face = null;
      slot.mesh.visible = false;
    }
  }

  render(renderer: WebGPURenderer, camera: Camera, faces: readonly Matrix4[], now: number, simple: boolean) {
    const empty = faces.length === 0;
    if (empty) return this.reset();
    camera.getWorldPosition(this.eye);
    this.frustum.setFromProjectionMatrix(
      this.combined.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const candidates: { face: Matrix4; score: number }[] = [];
    for (const face of faces) {
      const centre = this.bound.center.set(0, MIRROR_MIDDLE, DEPTH).applyMatrix4(face);
      const distance = this.toEye.subVectors(this.eye, centre).length();
      const outside =
        distance > MAX_DISTANCE || distance < 0.55 || !this.frustum.intersectsSphere(this.bound);
      if (outside) continue;
      const facing = this.axis.set(0, 0, 1).transformDirection(face).dot(this.toEye) / distance;
      const edgeOn = facing < 0.16;
      if (edgeOn) continue;
      candidates.push({ face, score: (distance * distance) / facing });
    }
    const none = candidates.length === 0;
    if (none) return this.reset();
    const selected =
      candidates.length <= PICTURES
        ? candidates
        : candidates.toSorted((a, b) => a.score - b.score).slice(0, PICTURES);
    for (const slot of this.pictures) {
      const retained = selected.some(({ face }) => slot.face === face);
      if (retained) continue;
      slot.face = null;
      slot.mesh.visible = false;
    }
    for (const { face } of selected) {
      const retained = this.pictures.some((slot) => slot.face === face);
      if (retained) continue;
      let slot = this.pictures.find((s) => !s.face);
      if (!slot) {
        slot = newPicture(renderer, this.scene, this.glass, simple);
        this.pictures.push(slot);
      }
      slot.face = face;
      slot.refreshed = -Infinity;
    }
    let next: (typeof this.pictures)[number] | undefined;
    for (const p of this.pictures) {
      const oldest = p.face && (!next || p.refreshed < next.refreshed);
      if (oldest) next = p;
    }
    if (!next?.face) return;
    const due = now - next.refreshed >= (simple ? 150 : 80);
    if (!due) return;
    const side = simple ? 128 : 256;
    next.target.setSize(side, side);
    const face = next.face;
    next.axis.value.copy(aimRoadMirror(face, this.eye, this.lens));
    next.view.value.multiplyMatrices(this.lens.projectionMatrix, this.lens.matrixWorldInverse);
    next.mesh.matrix.multiplyMatrices(face, LIFT);
    next.mesh.matrixWorldNeedsUpdate = true;
    const target = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    try {
      // A texture cannot be sampled while it is a colour attachment. Suppress every live
      // image as we draw the street, including the picture facing the other approach.
      for (const slot of this.pictures) slot.mesh.visible = false;
      renderer.autoClear = true;
      renderer.setRenderTarget(next.target);
      holdShadows(() => renderer.render(this.scene, this.lens, KEEP_PICTURE));
      next.refreshed = now;
    } finally {
      renderer.setRenderTarget(target);
      renderer.autoClear = autoClear;
      for (const slot of this.pictures) slot.mesh.visible = !!slot.face && Number.isFinite(slot.refreshed);
    }
  }
}
