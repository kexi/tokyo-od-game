import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Box3, Matrix4, Mesh, MeshStandardMaterial, Vector3, type Object3D } from "../src/gpu";
import { decodeDraco, type DracoModule } from "../src/gpu/decodeDraco";
import { GLTFLoader } from "../src/gpu/gltf";
import {
  detailCheckpoint,
  detailOrbis,
  detailPoliceHeli,
  detailPortableOrbis,
} from "../src/world/enforcementDetails";

const loader = new GLTFLoader();
beforeAll(async () => {
  const draco: DracoModule = await createRequire(import.meta.url)("draco3dgltf").createDecoderModule({});
  loader.setDRACOLoader({ decode: async (data) => decodeDraco(draco, data) });
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1 }));
});
afterAll(() => vi.unstubAllGlobals());
const load = (file: string) => loader.parseAsync(readFileSync(`public/models/${file}.glb`));

function meshes(root: Object3D) {
  const out: Mesh[] = [];
  root.traverse((o) => {
    const primitive = o instanceof Mesh;
    if (primitive) out.push(o);
  });
  return out;
}

const models = [
  {
    file: "orbis",
    coated: "CameraGlass",
    fit: detailOrbis,
    nodes: ["LaneUnit", "GantryPole", "GantryBeam", "GantryPost", "PolePost", "WarningSign"],
    untouched: ["Strobe", "SignFace", "Grating"],
  },
  {
    file: "portable_orbis",
    coated: "CameraGlass",
    fit: detailPortableOrbis,
    nodes: ["PortableUnit"],
    untouched: ["Strobe", "RadarFace"],
  },
  {
    file: "checkpoint",
    coated: "ConeRed",
    fit: detailCheckpoint,
    nodes: ["Cone", "Baton", "ConeBar", "Lamp", "Sign"],
    untouched: ["SignFace", "LampRed", "BatonLight", "ConeReflective"],
  },
  {
    file: "police_heli",
    coated: "SearchBody",
    fit: detailPoliceHeli,
    nodes: ["Body", "MainRotor", "TailRotor", "Searchlight"],
    untouched: ["Paint", "Band", "AntiCollision", "Strobe", "NavRed", "NavGreen", "SearchLens", "BladeTip"],
  },
];

it.each(models)(
  "adds relief inside the original $file extents without extra draws or changed pivots",
  async ({ file, fit, nodes, untouched, coated }) => {
    const { scene, materials } = await load(file);
    scene.updateMatrixWorld(true);
    const saved = meshes(scene).map((mesh) => ({
      mesh,
      parent: mesh.parent,
      transform: mesh.matrixWorld.clone(),
      geometry: mesh.geometry,
      material: mesh.material as MeshStandardMaterial,
      emission: (mesh.material as MeshStandardMaterial).emissiveIntensity,
    }));
    const groups = nodes.map((name) => {
      const node = scene.getObjectByName(name)!;
      const members = meshes(node);
      const parts = saved.filter((p) => members.includes(p.mesh));
      const bounds = new Box3();
      for (const part of parts)
        bounds.union(new Box3().setFromBufferAttribute(part.geometry.attributes.position));
      return { name, parts, bounds };
    });
    fit(scene);
    scene.updateMatrixWorld(true);
    const shell = materials.find((m) => m.name === coated)!;
    expect(shell.clearcoat).toBeGreaterThan(0);
    expect(shell.clearcoatRoughness).toBeLessThan(shell.roughness);
    expect(meshes(scene)).toHaveLength(saved.length);
    for (const { mesh, parent, transform, material, emission } of saved) {
      expect(mesh.parent).toBe(parent);
      expect(mesh.material).toBe(material);
      expect(material.emissiveIntensity).toBe(emission);
      expect(mesh.matrixWorld.elements).toEqual(transform.elements);
    }
    for (const name of untouched) {
      const protectedParts = saved.filter((p) => p.material.name === name);
      expect(protectedParts.length, name).toBeGreaterThan(0);
      for (const { mesh, geometry } of protectedParts) expect(mesh.geometry, name).toBe(geometry);
    }
    for (const { name, parts, bounds } of groups) {
      let added = 0;
      const box = new Box3();
      for (const { mesh, geometry } of parts) {
        const changed = mesh.geometry !== geometry;
        if (!changed) continue;
        const { position, normal, uv } = mesh.geometry.attributes;
        added += (mesh.geometry.index!.count - geometry.index!.count) / 3;
        expect(normal.count).toBe(position.count);
        expect(uv.count).toBe(position.count);
        for (const [key, attr] of Object.entries(geometry.attributes)) {
          const merged = mesh.geometry.attributes[key].array;
          expect(merged.every(Number.isFinite)).toBe(true);
          expect(attr.array.every((value, i) => value === merged[i])).toBe(true);
        }
        const p = new Vector3();
        for (let i = geometry.attributes.position.count; i < position.count; i++) {
          box.expandByPoint(p.fromBufferAttribute(position, i));
        }
        expect(mesh.geometry.index!.array.every((i) => i >= 0 && i < position.count)).toBe(true);
      }
      expect(added, name).toBeGreaterThan(0);
      expect(added, name).toBeLessThan(6000);
      for (const axis of ["x", "y", "z"] as const) {
        expect(box.min[axis], name + " min " + axis).toBeGreaterThanOrEqual(bounds.min[axis] - 0.001);
        expect(box.max[axis], name + " max " + axis).toBeLessThanOrEqual(bounds.max[axis] + 0.001);
      }
    }
  },
);

it.each([
  {
    file: "orbis",
    fit: detailOrbis,
    centre: new Vector3(-0.27, 0.43, 0),
    head: new Matrix4().makeRotationX(Math.PI / 15),
    aperture: new Vector3(0, 0.01, 0.312),
    radius: 0.088,
  },
  {
    file: "portable_orbis",
    fit: detailPortableOrbis,
    centre: new Vector3(0, 1.36, 0),
    head: new Matrix4().makeRotationY(Math.PI / 18),
    aperture: new Vector3(-0.11, 0.02, 0.176),
    radius: 0.059,
  },
])(
  "recesses the glass inside the open barrel on the tilted $file head",
  async ({ file, fit, centre, head, aperture, radius }) => {
    const { scene } = await load(file);
    const pieces = meshes(scene).map((mesh) => ({
      mesh,
      name: (mesh.material as MeshStandardMaterial).name,
      start: mesh.geometry.attributes.position.count,
    }));
    fit(scene);
    const toLocal = head.invert();
    let deepest = 0,
      lip = 0,
      clear = Infinity;
    const p = new Vector3();
    for (const { mesh, name, start } of pieces) {
      const { position } = mesh.geometry.attributes;
      for (let i = start; i < position.count; i++) {
        p.fromBufferAttribute(position, i).sub(centre).applyMatrix4(toLocal).sub(aperture);
        const glass = name === "CameraGlass";
        if (glass) deepest = Math.max(deepest, p.z);
        const near = !glass && p.z > 0.002 && Math.hypot(p.x, p.y) < radius * 1.1;
        if (!near) continue;
        lip = Math.max(lip, p.z);
        clear = Math.min(clear, Math.hypot(p.x, p.y));
      }
    }
    expect(deepest).toBeCloseTo(radius * 0.32, 5);
    expect(clear).toBeCloseTo(radius * 0.7, 5);
    expect(lip).toBeGreaterThan(deepest + 0.01);
  },
);
