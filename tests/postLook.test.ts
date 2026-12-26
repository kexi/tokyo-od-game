import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from "../src/gpu";
import { decodeDraco, type DracoModule } from "../src/gpu/decodeDraco";
import { GLTFLoader } from "../src/gpu/gltf";
import { program } from "../src/gpu/program";
import { UniformLayout } from "../src/gpu/shader";
import { SIGNAL_HEADS } from "../src/signals/heads";
import { texturedParts } from "../src/world/modelParts";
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

  it("shares the post's three projections between colour, gloss and relief, with no work in its shadow", () => {
    const [{ geometry, material }] = postParts(model("WornIron", "WornPorcelain"), { stands: true });
    const post = new Mesh(geometry, material);
    const { code, inputs, names } = program(post, material, "mesh", null, false, new UniformLayout());
    expect(names).toContain("rusts");
    expect(material.roughnessNode).toBeTruthy();
    expect(material.metalnessNode).toBeTruthy();
    // The two atlases, the wear tile and the neighbourhood's age. Three views all use one binding.
    expect(inputs.textures).toHaveLength(4);
    expect(code.match(/textureSample\(tex\d+,/g)).toHaveLength(6);
    expect(code).toContain("dpdx(");
    expect(code).toContain("dpdy(");
    const shadow = program(post, material, "shadow", null, false, new UniformLayout());
    expect(shadow.inputs.textures).toHaveLength(0);
    expect(shadow.code).not.toContain("dpdx(");
  });

  it("keeps a crossing arm's relief on the swinging arm as it moves through the city", () => {
    const [{ geometry, material }] = postParts(model("WornIron"), { swings: true });
    const mesh = new Mesh(geometry, material);
    const shared = new UniformLayout();
    const { code, inputs } = program(mesh, material, "mesh", null, false, shared);
    expect(shared.slots).toBe(0); // no city origin or age
    expect(inputs.textures).toHaveLength(3);
    expect(code).toContain("dpdx(");
  });
});

describe("the models that share the picture", () => {
  it("keeps each model's fittings in the same batch, within its bounds and behind the sign face", async ({
    onTestFinished,
  }) => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1 }));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const draco: DracoModule = await createRequire(import.meta.url)("draco3dgltf").createDecoderModule({});
    const loader = new GLTFLoader().setDRACOLoader({ decode: async (data) => decodeDraco(draco, data) });
    const equipment = {
      utility_pole: [
        "PoleBody",
        "PoleBand",
        "PoleHardware",
        "PoleInsulators",
        "PoleTransformer",
        "PoleClosure",
      ],
      rooftop_parts: Object.values(ROOFTOP_PARTS).map((part) => part.node),
      signs: [
        "SignRail",
        "SignBand",
        "SignalBand",
        "SignPostUnit",
        "SignPostCap",
        "BarrierBracket",
        "GirderHanger",
      ],
      guide_signs: [
        "GuideBoard",
        "GuidePole",
        "GuidePost",
        "GuideArm",
        "GuideFlange",
        "GantryLeg",
        "GantryFoot",
        "GantryTruss",
      ],
      signals: [
        ...Object.values(SIGNAL_HEADS).map((head) => head.node),
        "SignalPole",
        "SignalArm",
        "PushButtonBox",
      ],
      street_gear: [
        "Lamp",
        "CrossingPost",
        "CrossingPostShort",
        "CrossingBoard",
        "CrossingLamps",
        "CrossingGate",
        "CrossingArm",
        "CrossingTrack",
        "Hydrant",
      ],
    };
    for (const [file, nodes] of Object.entries(equipment)) {
      const { scene } = await loader.parseAsync(readFileSync(`public/models/${file}.glb`));
      for (const name of nodes) {
        const root = scene.getObjectByName(name)!;
        const parts = texturedParts(root);
        const original = parts.filter((p) => p.material.name.startsWith("Worn"));
        const initial = original.reduce((n, p) => n + p.geometry.index!.count, 0);
        const detailed = postParts(root, { swings: name === "CrossingArm" });
        const worn = detailed.filter((p) => p.material.name.startsWith("Worn"));
        expect(worn, name).toHaveLength(1);
        const { geometry } = worn[0];
        const added = (geometry.index!.count - initial) / 3;
        expect(added, name).toBeGreaterThan(0);
        expect(added, name).toBeLessThanOrEqual(192);
        const count = geometry.getAttribute("position").count;
        for (const attribute of ["normal", "uv", "rusts"])
          expect(geometry.getAttribute(attribute).count, name).toBe(count);
        const roof = Object.values(ROOFTOP_PARTS).find((part) => part.node === name);
        const start = original.reduce((n, p) => n + p.geometry.getAttribute("position").count, 0);
        const pos = geometry.getAttribute("position");
        if (roof) {
          const [w, h, d] = roof.size;
          let excess = 0;
          for (let i = start; i < count; i++)
            excess = Math.max(
              excess,
              Math.abs(pos.getX(i)) - w / 2,
              Math.abs(pos.getZ(i)) - d / 2,
              -pos.getY(i),
              pos.getY(i) - h,
            );
          expect(excess, name).toBeLessThan(1e-5);
          const far = scene.getObjectByName(`${name}Far`);
          if (far) {
            const plain = texturedParts(far).reduce((n, p) => n + p.geometry.index!.count, 0);
            expect(postParts(far)[0].geometry.index!.count).toBe(plain);
          }
        }
        const sign = ["GuideBoard", "SignRail", "SignBand", "SignalBand"].includes(name);
        if (sign) {
          for (let i = start; i < count; i++) expect(pos.getZ(i)).toBeLessThan(0);
          const board = name === "GuideBoard";
          if (board) {
            const face = parts.find((p) => p.material.name === "GuideFace")!;
            for (let i = start; i < count; i++) {
              expect(pos.getZ(i)).toBeGreaterThanOrEqual(-0.043);
              expect(Math.max(Math.abs(pos.getX(i)), Math.abs(pos.getY(i)))).toBeLessThanOrEqual(0.5);
            }
            const front = detailed.find((p) => p.material.name === "GuideFace")!.geometry;
            for (const attr of ["position", "uv", "normal"])
              expect(front.getAttribute(attr).array).toEqual(face.geometry.getAttribute(attr).array);
          }
        }
        const isLamp = name === "Lamp";
        if (isLamp) expect(geometry.index!.count / 3).toBeLessThan(400);
        const swings = name === "CrossingArm";
        if (swings) {
          geometry.computeBoundingBox();
          expect(geometry.boundingBox!.min.x).toBeCloseTo(0, 3);
          expect(geometry.boundingBox!.max.x).toBeCloseTo(1, 3);
        }
      }
    }
  });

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
