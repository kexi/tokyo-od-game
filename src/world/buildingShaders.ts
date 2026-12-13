import { Mesh, type Camera, type Object3D, type Scene } from "../gpu";

type Compiler = {
  compileAsync?(object: Object3D, camera: Camera, targetScene?: Scene | null): Promise<unknown>;
};

/**
 * Prepare the actual tile's shaders before the tile loader exposes its ECEF scene: drawn for the
 * first time inside a frame while no other tile held them, the façade's node material build stalled
 * that frame (11–27 ms for the 8 buildings of scripts/qa/building-shader-parity.html).
 * Why the tile itself, in the real scene with the real camera, not a stand-in mesh as the far
 * skyline's compileFar: the pipeline depends on the tile's own attribute layout (the id attribute's
 * name, interleaving) and the scene's lights and shadows, and a stand-in that differs builds a cache
 * entry the first draw does not use. Without compileAsync the first draw builds them, as before.
 */
export async function prepareBuildingShaders(
  object: Object3D,
  camera: Camera,
  scene: Scene,
  renderer: Compiler,
): Promise<void> {
  const hasCompiler = typeof renderer.compileAsync === "function";
  if (!hasCompiler) return;
  const meshes: Mesh[] = [];
  object.traverse((item) => {
    const isMesh = item instanceof Mesh;
    if (isMesh) meshes.push(item);
  });
  const culling = meshes.map((mesh) => mesh.frustumCulled);
  // The parser has not attached the ECEF model under the floating-origin group yet: culled against
  // the camera, every mesh would lie ~6,370 km off and be skipped.
  for (const mesh of meshes) mesh.frustumCulled = false;
  try {
    // Again while a material changed during the wait (夜の窓 switched: setWindows bumps its version).
    for (;;) {
      const materials = meshes.flatMap((mesh) =>
        Array.isArray(mesh.material) ? mesh.material : [mesh.material],
      );
      const versions = materials.map((material) => material.version);
      await renderer.compileAsync!(object, camera, scene);
      const changed = materials.some((material, i) => material.version !== versions[i]);
      if (!changed) return;
    }
  } finally {
    meshes.forEach((mesh, i) => {
      mesh.frustumCulled = culling[i];
    });
  }
}
