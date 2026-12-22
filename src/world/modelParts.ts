import {
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  Mesh,
  type MeshStandardMaterial,
  type Object3D,
} from "../gpu";
import { mergeGeometries } from "../gpu";

/** A model's meshes in root's frame (plain floats, `lift` m up), those of one material as one: a draw call each. */
export function texturedParts(
  root: Object3D,
  lift = 0,
): { geometry: BufferGeometry; material: MeshStandardMaterial }[] {
  root.updateWorldMatrix(true, true);
  const toRoot = root.matrixWorld.clone().invert();
  const byName = new Map<string, { geometries: BufferGeometry[]; material: MeshStandardMaterial }>();
  const m = new Matrix4();
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const from = o.geometry as BufferGeometry;
    const geometry = new BufferGeometry();
    // Plain floats: Draco leaves some parts quantized, and mergeGeometries wants one kind.
    for (const name of ["position", "normal", "uv"] as const) {
      const a = from.getAttribute(name);
      if (!a) continue;
      const size = name === "uv" ? 2 : 3;
      const values = new Float32Array(a.count * size);
      for (let i = 0; i < a.count; i++) {
        values[i * size] = a.getX(i);
        values[i * size + 1] = a.getY(i);
        if (size === 3) values[i * size + 2] = a.getZ(i);
      }
      geometry.setAttribute(name, new BufferAttribute(values, size));
    }
    const count = from.getAttribute("position").count;
    geometry.setIndex(from.index ? Array.from(from.index.array) : Array.from({ length: count }, (_, i) => i));
    geometry.applyMatrix4(m.multiplyMatrices(toRoot, o.matrixWorld)).translate(0, lift, 0);
    const material = o.material as MeshStandardMaterial;
    const same = byName.get(material.name);
    if (same) same.geometries.push(geometry);
    else byName.set(material.name, { geometries: [geometry], material });
  });
  return [...byName.values()].map(({ geometries, material }) => ({
    geometry: geometries.length > 1 ? mergeGeometries(geometries)! : geometries[0],
    material,
  }));
}
