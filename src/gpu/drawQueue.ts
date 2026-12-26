import type { WebGPURenderer } from "./device";
import type { BufferGeometry } from "./geometry";
import type { Material } from "./material";
import { Frustum, Matrix4 } from "./math";
import type { OcclusionQuery } from "./occlusion";
import type { DrawState, Pipelines, Surface } from "./pipelines";
import { InstancedMesh, Sprite, type Camera, type Mesh, type Object3D } from "./scene";
import { DRAW_BYTES, drawData } from "./uniforms";

type Command = {
  mesh: Mesh;
  material: Material;
  state: DrawState;
  start: number;
  count: number;
  z: number;
  batch: number;
  offset: number;
  model: number;
  instances: number;
  next?: Command;
};

// Glass keeps painter's order, including ties. Opaque faces and shadow casters are
// scheduled by material, then pipeline. The first occurrence of a geometry wins.
const backToFront = (a: Command, b: Command) => a.mesh.renderOrder - b.mesh.renderOrder || b.z - a.z;
const frontToBack = (a: Command, b: Command) =>
  a.mesh.renderOrder - b.mesh.renderOrder ||
  a.batch - b.batch ||
  a.state.compiled.id - b.state.compiled.id ||
  a.z - b.z;

function sharesParameters(a: Command, b: Command) {
  const separate =
    a.state.blockPerMesh ||
    b.state.blockPerMesh ||
    a.mesh.onBeforeRender ||
    b.mesh.onBeforeRender ||
    a.mesh instanceof Sprite ||
    b.mesh instanceof Sprite;
  if (separate) return false;
  if (!b.state.readsParams) return !a.state.readsParams;
  return a.state === b.state && a.material === b.material && a.mesh.receiveShadow === b.mesh.receiveShadow;
}

function canInstance(a: Command, b: Command) {
  return (
    a.state.compiled === b.state.compiled &&
    a.offset === b.offset &&
    a.mesh.geometry === b.mesh.geometry &&
    a.start === b.start &&
    a.count === b.count &&
    a.mesh.renderOrder === b.mesh.renderOrder &&
    a.mesh.occlusion === b.mesh.occlusion &&
    !a.state.blockPerMesh &&
    !b.state.blockPerMesh
  );
}

/** One reusable scheduler per device. Only the packed draws reach the command encoder.
 * Private per-mesh uniforms and explicit instance streams consume no model slots. */
export class DrawQueue {
  private readonly pool: Command[] = [];
  private readonly opaque: Command[] = [];
  private readonly blended: Command[] = [];
  private readonly tails = new Map<BufferGeometry, Command>();
  private readonly frustum = new Frustum();
  private readonly vp = new Matrix4();
  readonly commands: Command[] = [];
  query: OcclusionQuery | null = null;
  parameterBytes = 0;
  modelCount = 0;

  collect(meshes: readonly Mesh[], camera: Camera, surface: Surface, pipelines: Pipelines) {
    this.query = null;
    this.modelCount = this.parameterBytes = 0;
    this.commands.length = this.opaque.length = this.blended.length = 0;
    this.frustum.setFromProjectionMatrix(
      this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const view = camera.matrixWorldInverse.elements;
    const shadow = surface.kind === "shadow";
    let used = 0;
    const queue = (mesh: Mesh, z: number, material: Material, start: number, count: number) => {
      if (!material?.visible || !count) return;
      const state = pipelines.state(mesh, material, surface);
      if (state.stride > DRAW_BYTES) throw new Error("Too many parameters for " + material.name);
      const cmd = (this.pool[used++] ??= {
        mesh,
        material,
        state,
        start,
        count,
        z,
        batch: 0,
        model: 0,
        offset: 0,
        instances: 1,
      });
      cmd.mesh = mesh;
      cmd.material = material;
      cmd.state = state;
      cmd.start = start;
      cmd.count = count;
      cmd.z = z;
      cmd.next = undefined;
      cmd.instances = 1;
      cmd.batch = state.readsParams ? material.id : -state.compiled.id;
      this.parameterBytes += state.stride;
      if (!state.blockPerMesh) this.modelCount++;
      const list = material.transparent && !shadow ? this.blended : this.opaque;
      list.push(cmd);
    };
    for (const mesh of meshes) {
      const hidden =
        !mesh.layers.test(camera.layers) ||
        (shadow && !mesh.castShadow) ||
        (mesh instanceof InstancedMesh && !mesh.count) ||
        (mesh.frustumCulled && !this.frustum.intersectsObject(mesh));
      if (hidden) continue;
      const m = mesh.matrixWorld.elements;
      const z = -(view[2] * m[12] + view[6] * m[13] + view[10] * m[14] + view[14]);
      if (!Number.isFinite(z)) continue;
      if (mesh.occlusion?.camera === camera) this.query = mesh.occlusion;
      const materials = mesh.material;
      if (!Array.isArray(materials)) {
        queue(mesh, z, materials, 0, Infinity);
        continue;
      }
      for (const group of mesh.geometry.groups)
        queue(mesh, z, materials[group.materialIndex], group.start, group.count);
    }
    this.opaque.sort(frontToBack);
    this.blended.sort(backToFront);
  }

  /** Build runs before encoding, so a shared draw needs a single set of bindings.
   * Reorder only inside opaque batches. Linked tails avoid an array per geometry. */
  pack(
    renderer: WebGPURenderer,
    root: Object3D,
    camera: Camera,
    shadow: boolean,
    params: Float32Array,
    models: Float32Array,
  ) {
    let bytes = 0,
      slots = 0;
    let block: Command | undefined;
    let previous: Command | undefined;
    const emit = (cmd: Command) => {
      const { mesh, material, state } = cmd;
      if (!shadow) mesh.onBeforeRender?.(renderer, root, camera);
      cmd.model = 0;
      if (!state.blockPerMesh) {
        cmd.model = slots++;
        models.set(mesh.matrixWorld.elements, cmd.model * 16);
      }
      if (block && sharesParameters(block, cmd)) {
        cmd.offset = block.offset;
      } else {
        cmd.offset = bytes;
        drawData(params, bytes / 4, mesh, material, state.inputs);
        bytes += state.stride;
        block = cmd;
      }
      if (previous && canInstance(previous, cmd)) {
        previous.instances++;
        return;
      }
      previous = cmd;
      this.commands.push(cmd);
    };
    const { opaque, tails } = this;
    for (let i = 0; i < opaque.length;) {
      const first = opaque[i];
      const batchStart = i;
      let heads = i;
      do {
        const cur = opaque[i++];
        const key = cur.mesh.geometry;
        const tail = tails.get(key);
        if (tail) tail.next = cur;
        else opaque[heads++] = cur;
        tails.set(key, cur);
      } while (
        i < opaque.length &&
        first.batch === opaque[i].batch &&
        first.state.compiled === opaque[i].state.compiled &&
        first.mesh.renderOrder === opaque[i].mesh.renderOrder
      );
      tails.clear();
      // Heads are contiguous at the start of this batch, not at the end.
      for (let j = batchStart; j < heads; j++)
        for (let cur: Command | undefined = opaque[j]; cur; cur = cur.next) emit(cur);
    }
    for (const cmd of this.blended) emit(cmd);
    this.parameterBytes = bytes;
    this.modelCount = slots;
  }
}
