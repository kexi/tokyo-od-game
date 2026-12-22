import type { Object3D } from "../gpu";

/**
 * Takes an object that will not be drawn again out of its parent and tells the renderer so: every
 * object in it (the root and all its descendants) gets `dispose()`, on which the renderer destroys
 * what it holds for that object alone (an InstancedMesh's instance buffers, src/gpu/vertices.ts).
 *
 * Geometries, materials and textures are left alone: the caller disposes what is its own, before
 * calling this (disposeHuman for a pedestrian's own geometry), and what is shared stays usable.
 */
export function retireObject(root: Object3D): void {
  root.removeFromParent();
  root.traverse((o) => o.dispose());
}
