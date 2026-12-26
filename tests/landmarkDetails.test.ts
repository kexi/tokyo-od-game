import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "../src/gpu";
import { decodeDraco, type DracoModule } from "../src/gpu/decodeDraco";
import { GLTFLoader } from "../src/gpu/gltf";
import { fitLandmarkDetails } from "../src/world/landmarkDetails";
import { LandmarkFileSchema } from "../src/world/landmarkEntry";

afterEach(() => vi.unstubAllGlobals());

it("adds solid details to every shipped near model and none to its silhouette", async () => {
  const require = createRequire(import.meta.url);
  const entries = LandmarkFileSchema.parse(JSON.parse(readFileSync("public/data/landmarks.json", "utf8")));
  const draco: DracoModule = await require("draco3dgltf").createDecoderModule({});
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1 }));
  const loader = new GLTFLoader().setDRACOLoader({ decode: async (data) => decodeDraco(draco, data) });
  const matrix = new Matrix4();
  for (const entry of entries) {
    const far = await loader.parseAsync(readFileSync("public/" + entry.farModel));
    expect(fitLandmarkDetails(far.scene), entry.id).toHaveLength(0);
    const model = await loader.parseAsync(readFileSync("public/" + entry.model));
    const node = model.scene.getObjectByName(entry.nodes.near)!;
    const details = fitLandmarkDetails(node);
    expect(details.length, entry.id).toBeGreaterThan(0);
    expect(details.length, entry.id).toBeLessThanOrEqual(3);
    const door = details.find((d) => d.mesh.name === "Day_CC_Door_Trim")?.mesh.parent;
    const entrance =
      door instanceof Mesh ? new Box3().setFromBufferAttribute(door.geometry.attributes.position) : null;
    const unit = new Box3(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5));
    const sides = new Set<number>();
    for (const { mesh, range } of details) {
      expect(mesh.count, entry.id).toBeGreaterThan(0);
      expect(mesh.count, entry.id).toBeLessThan(4000);
      expect(mesh.visible).toBe(false);
      expect(mesh.userData.dayMaterial).toBe(mesh.material);
      expect(range, entry.id).toBeLessThan(entry.farDistance);
      let smallest = Infinity;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        smallest = Math.min(smallest, matrix.determinant());
        sides.add(Math.sign(matrix.elements[14]));
        const grille = mesh.name === "Day_CC_Wall_Trim" && entrance;
        if (grille) expect(unit.clone().applyMatrix4(matrix).intersectsBox(grille)).toBe(false);
      }
      expect(smallest, entry.id).toBeGreaterThan(0);
      expect(mesh.instanceMatrix.array.every(Number.isFinite), entry.id).toBe(true);
    }
    expect(sides.has(-1) && sides.has(1), entry.id).toBe(true);
  }
});

it("keeps the nine castle bars over the grille for either diagonal and reversed UVs", () => {
  for (const indices of [
    [0, 1, 2, 2, 3, 0],
    [0, 1, 3, 1, 2, 3],
  ]) {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(new Float32Array([0, 0, 0, 4, 0, 0, 4, 4, 0, 0, 4, 0]), 3),
    );
    geometry.setAttribute(
      "normal",
      new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3),
    );
    geometry.setAttribute("uv", new BufferAttribute(new Float32Array([1, 1, 0, 1, 0, 0, 1, 0]), 2));
    geometry.setIndex(indices);
    const material = new MeshStandardMaterial();
    material.name = "Day_CC_Wall";
    const [{ mesh }] = fitLandmarkDetails(new Mesh(geometry, material));
    expect(mesh.count).toBe(11);
    const matrix = new Matrix4();
    for (let j = 0; j < 9; j++) {
      mesh.getMatrixAt(j, matrix);
      expect(matrix.elements[12]).toBeCloseTo(1.2 + j * 0.2);
      expect(matrix.elements[13]).toBeCloseTo(1.95);
      expect(matrix.elements[14]).toBeCloseTo(0.085 / 2);
    }
  }
});
