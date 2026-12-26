import { Color, Matrix4, Vector2, Vector3, Vector4 } from "./math";
import {
  AmbientLight,
  DirectionalLight,
  HemisphereLight,
  MAX_BOUNCE_PATCHES,
  type BouncePatch,
  PointLight,
  SpotLight,
  Sprite,
  type Camera,
  type Mesh,
  type Light,
} from "./scene";
import type { Material } from "./material";
import { PASS_SLOTS, type ShaderInputs, type UniformLayout } from "./shader";

// Separate buffers let every draw keep the same bind group across a pass.
// The queue receives two writes, even when a view has thousands of objects.
export const DRAW_BYTES = 4096;
const SHARED_OFFSET = 76 + 16 * 16;
const BOUNCE_OFFSET = SHARED_OFFSET + 4 * PASS_SLOTS;
export const FRAME_FLOATS = BOUNCE_OFFSET + MAX_BOUNCE_PATCHES * 8;

function rgb(a: Float32Array, o: number, color: Color, gain = 1) {
  a[o] = color.r * gain;
  a[o + 1] = color.g * gain;
  a[o + 2] = color.b * gain;
}
function set(a: Float32Array, o: number, value: number | Color | Vector2 | Vector3 | Vector4 | Matrix4) {
  if (typeof value === "number") {
    a[o] = value;
    return;
  }
  if (value instanceof Color) {
    rgb(a, o, value);
    return;
  }
  if (value instanceof Matrix4) {
    value.toArray(a, o);
    return;
  }
  a[o] = value.x;
  a[o + 1] = value.y;
  if (value instanceof Vector2) return;
  a[o + 2] = value.z;
  if (value instanceof Vector4) a[o + 3] = value.w;
}
/**
 * A material's values, as the program reads them from `params`. Of the mesh it holds the matrix
 * (read there only by a program with a block per mesh), whether it takes shadows and a sprite's centre.
 */
export function drawData(a: Float32Array, offset: number, mesh: Mesh, m: Material, inputs: ShaderInputs) {
  a.set(mesh.matrixWorld.elements, offset);
  a[offset + 27] = Number(mesh.receiveShadow);
  if (mesh instanceof Sprite) set(a, offset + 28, mesh.center);
  rgb(a, offset + 16, m.color);
  a[offset + 19] = m.opacity;
  rgb(a, offset + 20, m.emissive, m.emissiveIntensity);
  a[offset + 24] = m.roughness;
  a[offset + 25] = m.metalness;
  a[offset + 26] = m.alphaTest;
  a[offset + 30] = m.normalScale.x;
  a[offset + 31] = m.normalScale.y;
  a[offset + 32] = m.clearcoat;
  a[offset + 33] = m.clearcoatRoughness;
  a[offset + 34] = Number(m.mirrorsStreet);
  rgb(a, offset + 36, m.sheenColor);
  a[offset + 39] = m.sheenRoughness;
  writeUniforms(a, offset, inputs, mesh);
}
/** The camera of the render pass being written (uniforms' onRenderUpdate read it). */
let passCamera: Camera | null = null;
export function setPassCamera(camera: Camera | null) {
  passCamera = camera;
}
type Updated = { renderUpdate?: ((frame: { camera: Camera | null }) => unknown) | null; value: unknown };
function writeUniforms(a: Float32Array, offset: number, inputs: UniformLayout, mesh?: Mesh) {
  for (const { slot, source } of inputs.uniforms) {
    const update = (source as Updated).renderUpdate;
    if (update) {
      const next = update({ camera: passCamera });
      if (next !== undefined) (source as Updated).value = next;
    }
    const v = mesh && source.objectUpdate ? source.objectUpdate(mesh) : source.value;
    const start = offset + slot * 4;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) set(a, start + i * 4, v[i]);
    } else set(a, start, v);
  }
}

const dir = new Vector3(),
  pos = new Vector3(),
  to = new Vector3(),
  vp = new Matrix4();
export function frameData(
  a: Float32Array,
  camera: Camera,
  lights: Light[],
  width: number,
  height: number,
  exposure: number,
  env: number,
  shared: UniformLayout,
  sun?: DirectionalLight,
  shadows = false,
  marksMirrors = false,
  bounce?: readonly BouncePatch[],
) {
  a.fill(0);
  camera.matrixWorldInverse.toArray(a);
  camera.projectionMatrix.toArray(a, 16);
  pos.setFromMatrixPosition(camera.matrixWorld).toArray(a, 32);
  a[35] = exposure;
  a[36] = 1 / width;
  a[37] = 1 / height;
  a[38] = performance.now() / 1000;
  a[39] = env;
  if (sun) {
    dir
      .setFromMatrixPosition(sun.matrixWorld)
      .sub(to.setFromMatrixPosition(sun.target.matrixWorld))
      .normalize()
      .toArray(a, 48);
    rgb(a, 52, sun.color, sun.intensity);
    const { camera: eye, bias, normalBias } = sun.shadow;
    vp.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse).toArray(a, 56);
    a[72] = Number(shadows);
    a[73] = -bias;
    a[74] = normalBias;
  } else a[49] = 1;
  let n = 0;
  for (const l of lights) {
    if (l === sun || !l.intensity) continue;
    if (l instanceof HemisphereLight || l instanceof AmbientLight) {
      rgb(a, 40, l.color, l.intensity);
      rgb(a, 44, l instanceof HemisphereLight ? l.groundColor : l.color, l.intensity);
      continue;
    }
    if (n === 16) continue;
    const o = 76 + n * 16;
    rgb(a, o + 4, l.color, l.intensity);
    a[o + 13] = Number(l.diffuseOnly);
    if (l instanceof PointLight) {
      pos.setFromMatrixPosition(l.matrixWorld).toArray(a, o);
      a[o + 3] = l.distance || 10000;
      a[o + 7] = l.decay;
      if (l instanceof SpotLight) {
        dir
          .setFromMatrixPosition(l.target.matrixWorld)
          .sub(pos)
          .normalize()
          .toArray(a, o + 8);
        a[o + 11] = Math.cos(l.angle);
        a[o + 12] = Math.cos(l.angle * (1 - l.penumbra));
      }
    } else if (l instanceof DirectionalLight) {
      a[o + 3] = -1;
      dir
        .setFromMatrixPosition(l.matrixWorld)
        .sub(to.setFromMatrixPosition(l.target.matrixWorld))
        .normalize()
        .toArray(a, o + 8);
    }
    n++;
  }
  a[47] = Number(marksMirrors);
  a[75] = n;
  writeUniforms(a, SHARED_OFFSET, shared);
  if (!bounce) return;
  const count = Math.min(bounce.length, MAX_BOUNCE_PATCHES);
  a[43] = count;
  for (let i = 0; i < count; i++) {
    const p = bounce[i];
    const o = BOUNCE_OFFSET + i * 8;
    a[o] = p.x;
    a[o + 1] = p.y;
    a[o + 2] = p.z;
    a[o + 3] = p.radius * p.radius;
    a[o + 4] = p.r;
    a[o + 5] = p.g;
    a[o + 6] = p.b;
  }
}
