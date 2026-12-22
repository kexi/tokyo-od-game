import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from "../src/gpu";
import { postParts } from "../src/world/postLook";
import { ROOFTOP_PARTS, ROOFTOP_PART_NAMES } from "../src/world/rooftopSpec";

const box = (name: string, x: number) => {
  const material = new MeshStandardMaterial();
  material.name = name;
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), material);
  mesh.position.set(x, 0, 0);
  return mesh;
};
const model = (...materials: string[]) => {
  const root = new Group();
  materials.forEach((name, i) => root.add(box(name, i)));
  return root;
};

type Gltf = {
  nodes: { name: string; mesh?: number }[];
  meshes: { primitives: { material: number; attributes: Record<string, number> }[] }[];
  materials: { name: string }[];
};
function gltfOf(file: string): Gltf {
  const bytes = readFileSync(`public/models/${file}.glb`);
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8")) as Gltf;
}

describe("postParts", () => {
  it("makes one part of all the worn stuff, and leaves the sign's face as it is", () => {
    const parts = postParts(model("WornIron", "SignFace", "WornPorcelain"));
    expect(parts).toHaveLength(2);
    const [worn, face] = parts;
    expect(face.material.name).toBe("SignFace");
    expect(worn.geometry.getAttribute("position").count).toBe(48);
    const rusts = worn.geometry.getAttribute("rusts");
    // The iron's corners rust, the porcelain's do not.
    expect(rusts.getX(0)).toBeGreaterThan(0.5);
    expect(rusts.getX(47)).toBe(0);
  });

  it("shares one material between models, another for what stands on its foot", () => {
    const hung = postParts(model("WornPost"))[0].material;
    expect(postParts(model("WornWall"))[0].material).toBe(hung);
    expect(postParts(model("WornWall"), { stands: true })[0].material).not.toBe(hung);
  });
});

describe("the models that share the picture", () => {
  const files = ["utility_pole", "signals", "signs", "guide_signs", "rooftop_parts"];
  // Drawn by the game itself: the faces and the lamps.
  const OWN = ["SignFace", "GuideFace", "Lens", "PedLens", "WaitLens"];
  it.each(files)("%s: every other material is one of the picture's, with a place on it", (file) => {
    const { meshes, materials } = gltfOf(file);
    for (const { primitives } of meshes)
      for (const { material, attributes } of primitives) {
        const { name } = materials[material];
        if (OWN.includes(name)) continue;
        expect(name).toMatch(/^Worn[A-Z]/);
        expect(attributes).toHaveProperty("TEXCOORD_0");
      }
  });

  it("rooftop_parts: each part but the railing has its plain shape for far away", () => {
    const names = new Set(gltfOf("rooftop_parts").nodes.map((n) => n.name));
    for (const part of ROOFTOP_PART_NAMES) {
      const { node } = ROOFTOP_PARTS[part];
      expect(names).toContain(node);
      expect(names.has(`${node}Far`), node).toBe(part !== "rail");
    }
  });
});
