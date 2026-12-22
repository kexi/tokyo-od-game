import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  type Camera,
  type Material,
  type Object3D,
  type Scene,
} from "../gpu";
import { facadeMaterial } from "./facade";

type Compiler = {
  compileAsync?(object: Object3D, camera: Camera, targetScene?: Scene | null): Promise<unknown>;
};

/** The stand-ins' mesh name (the QA scripts tell them from the tiles' meshes by it). */
export const STAND_IN_NAME = "facade-layout-stand-in";

/**
 * The vertex layouts of the near PLATEAU tiles' meshes once load-model has given them the façade
 * attribute: position, normal, facade and an index, with the b3dm's feature id interleaved as its
 * glTF holds it (surveyed on the live tiles at 東京駅 and after warps to 吾妻橋 and back,
 * knowledge/facade-shader-layout-performance.md). A pipeline holds the layout of the vertex buffers
 * its shader reads (src/gpu/program.ts), so the stand-ins have the tiles' own.
 * Why not one non-interleaved `_batchid` as the October PR had: no tile has it today, and its key
 * matched none of them.
 */
export const SURVEYED_LAYOUTS = [
  { id: "_batchid", array: Uint8Array, stride: 4 },
  { id: "_batchid", array: Uint16Array, stride: 2 },
  { id: "_feature_id_0", array: Uint16Array, stride: 2 },
] as const;

/**
 * Builds the near façade's pipelines for the surveyed layouts before any tile needs them, and again
 * when 夜の窓 changes the material. How: one three-vertex mesh a layout with a façade material of its
 * own, never added to the scene, built with compileAsync. The renderer keeps a pipeline by its shader
 * and fixed state (src/gpu/pipelines.ts), so every tile whose program comes out the same takes it.
 * Why: at the start, and after a change of 夜の窓, the first tile's preparation (buildings.ts
 * prepareTile) otherwise waits for the build before the tile can be shown. A layout not surveyed
 * builds in its first tile's preparation.
 */
export class FacadeShaderLayouts {
  private readonly group = new Group();
  private readonly meshes: Mesh[] = [];
  /** The materials' versions at the last finished build (a 夜の窓 change bumps them). */
  private versions: number[] = [];
  private pending: Promise<void> | null = null;
  private disposed = false;

  constructor(
    private readonly camera: Camera,
    private readonly scene: Scene,
    private readonly renderer: Compiler,
  ) {
    for (const layout of SURVEYED_LAYOUTS) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
      geometry.setAttribute("normal", new BufferAttribute(new Float32Array(9), 3));
      geometry.setAttribute("facade", new BufferAttribute(new Float32Array(6), 2));
      geometry.setIndex(new BufferAttribute(new Uint32Array([0, 1, 2]), 1));
      const ids = new InterleavedBuffer(new layout.array(3 * layout.stride), layout.stride);
      geometry.setAttribute(layout.id, new InterleavedBufferAttribute(ids, 1, 0));
      const mesh = new Mesh(geometry, facadeMaterial());
      mesh.name = STAND_IN_NAME;
      // As the tiles' meshes; a culled mesh would not be built.
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  /**
   * Builds the layouts' shaders unless they are built for the materials as they are now, or always
   * with `again` (the scene's fog is in the shader too, which a caller may know to have changed; a
   * build of an unchanged shader costs nothing). Callers at the same time share
   * one build; a build that failed is not counted, so the next call tries again.
   */
  async prepare(again = false): Promise<void> {
    const isDisposed = this.disposed;
    if (isDisposed) return;
    const pending = this.pending;
    const isPending = pending !== null;
    if (isPending) return pending;
    const isBuilt = this.meshes.every((mesh, i) => (mesh.material as Material).version === this.versions[i]);
    const isCurrent = isBuilt && !again;
    if (isCurrent) return;
    this.pending = this.prepareLayouts();
    try {
      await this.pending;
    } finally {
      this.pending = null;
    }
  }

  private async prepareLayouts(): Promise<void> {
    try {
      await this.compile();
      this.versions = this.meshes.map((mesh) => (mesh.material as Material).version);
    } finally {
      for (const mesh of this.meshes) mesh.geometry.dispose();
      const wasDisposed = this.disposed;
      if (wasDisposed) this.releaseMaterials();
    }
  }

  /** compileAsync again while a material changed during the build (its node graph was swapped). */
  private async compile(): Promise<void> {
    const compileAsync = this.renderer.compileAsync;
    const hasCompiler = typeof compileAsync === "function";
    if (!hasCompiler) return;
    for (;;) {
      const versions = this.meshes.map((mesh) => (mesh.material as Material).version);
      await compileAsync.call(this.renderer, this.group, this.camera, this.scene);
      const isSettled = this.meshes.every((mesh, i) => (mesh.material as Material).version === versions[i]);
      if (isSettled) return;
    }
  }

  private releaseMaterials(): void {
    for (const mesh of this.meshes) (mesh.material as Material).dispose();
  }

  /** Lets the materials go (after a build still running, if one is). */
  dispose(): void {
    const wasDisposed = this.disposed;
    if (wasDisposed) return;
    this.disposed = true;
    const isPending = this.pending !== null;
    if (!isPending) this.releaseMaterials();
  }
}
