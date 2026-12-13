import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeDraco, type DracoModule } from "../src/gpu/decodeDraco";
import { GLTFLoader } from "../src/gpu/gltf";
import { Matrix4, Sphere, Vector3 } from "../src/gpu/math";
import { Group, Mesh, PerspectiveCamera } from "../src/gpu/scene";
import { GLTFExtensionsPlugin, LoadRegionPlugin, SphereRegion, TilesRenderer } from "../src/tiles";

afterEach(() => vi.unstubAllGlobals());

describe("binary glTF", () => {
  it("decodes the bundled meshes, keeping part names, material variants and extras", async () => {
    // The Node and worker decoders use the same WASM. Only native image decoding needs a browser.
    const require = createRequire(import.meta.url);
    const draco: DracoModule = await require("draco3dgltf").createDecoderModule({});
    vi.stubGlobal("createImageBitmap", async (blob: Blob) => {
      expect(blob.size).toBeGreaterThan(0);
      return { width: 1, height: 1 };
    });
    const loader = new GLTFLoader().setDRACOLoader({ decode: async (data) => decodeDraco(draco, data) });
    const files = readdirSync("public/models").filter((file) => file.endsWith(".glb"));
    const names = new Set<string>();
    for (const file of files) {
      const { scene, materials } = await loader.parseAsync(readFileSync(`public/models/${file}`));
      scene.updateMatrixWorld(true);
      let meshes = 0;
      scene.traverse((node) => {
        if (!(node instanceof Mesh)) return;
        const { index, attributes } = (node as Mesh).geometry;
        const count = attributes.position.count;
        expect(count).toBeGreaterThan(0);
        expect(attributes.normal.count).toBe(count);
        // Every UV set under the name the shaders read (uv, uv1, …), not glTF's TEXCOORD_n.
        expect(
          Object.keys(attributes).filter((name) => /^texcoord/i.test(name)),
          file,
        ).toEqual([]);
        if (file === "street_trees.glb") expect(attributes.uv1?.count, node.name).toBe(count);
        expect(index?.count).toBeGreaterThan(0);
        expect(index?.array.some((i) => i >= count)).toBe(false);
        expect(node.matrixWorld.elements.every(Number.isFinite)).toBe(true);
        meshes++;
      });
      expect(meshes, file).toBeGreaterThan(0);
      for (const material of materials) {
        names.add(material.name);
        if (material.map) expect(material.map.flipY).toBe(false);
      }
      if (file === "police.glb") expect(scene.userData.police).toBeDefined();
      if (file === "car.glb") {
        expect(scene.getObjectByName("Body")).toBeInstanceOf(Group);
        const paint = materials.find((material) => material.name === "Paint");
        expect(paint?.clearcoat).toBe(1);
        expect(paint?.clearcoatRoughness).toBeCloseTo(0.04);
      }
      if (file === "mirror_charms.glb") {
        const fur = materials.find((material) => material.name === "CharmFur");
        expect(fur?.sheenColor.r).toBeCloseTo(0.871);
        expect(fur?.sheenRoughness).toBeCloseTo(0.45);
        expect(fur?.normalScale.x).toBeCloseTo(0.8);
      }
      if (file === "tokyo_skytree.glb") {
        const day = materials.find((material) => material.name === "Day_SK_Far");
        const night = materials.find((material) => material.name === "Light_iki_SK_Far");
        expect(day?.map).toBeTruthy();
        expect(night?.map).toBe(day?.map);
        expect(night?.emissiveMap).not.toBe(day?.emissiveMap);
      }
      if (file === "cockpit.glb") expect(scene.getObjectByName("DriverEye")).toBeDefined();
    }
    expect(names.has("Paint")).toBe(true);
    expect(names.has("Light_floodlight_TS_GraniteWhite")).toBe(true);
  });
});

function tileBytes(): ArrayBuffer {
  const vertices = new Float32Array([0, 0, 0, 5, 1, 0, 0, 5, 0, 1, 0, 5]);
  const document = {
    asset: { version: "2.0" },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: [1, 2, 3] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, _BATCHID: 1 } }] }],
    accessors: [
      { bufferView: 0, type: "VEC3", componentType: 5126, count: 3 },
      { bufferView: 0, type: "SCALAR", componentType: 5126, count: 3, byteOffset: 12 },
    ],
    bufferViews: [{ buffer: 0, byteLength: vertices.byteLength, byteStride: 16 }],
    buffers: [{ byteLength: vertices.byteLength }],
    extensions: { CESIUM_RTC: { center: [10, 20, 30] } },
  };
  const json = JSON.stringify(document);
  const chunk = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4));
  const length = chunk.length + 28 + vertices.byteLength;
  const buffer = new ArrayBuffer(length + 28);
  new Uint32Array(buffer, 0, 7).set([0x6d643362, 1, buffer.byteLength, 0, 0, 0, 0]);
  new Uint32Array(buffer, 28, 5).set([0x46546c67, 2, length, chunk.length, 0x4e4f534a]);
  new Uint8Array(buffer, 48, chunk.length).set(chunk);
  new Uint32Array(buffer, 48 + chunk.length, 2).set([vertices.byteLength, 0x004e4942]);
  new Float32Array(buffer, 56 + chunk.length).set(vertices);
  return buffer;
}

describe("PLATEAU tiles", () => {
  it("streams behind the camera within the load regions, placed by RTC, up axis and tile transform, then frees it", async () => {
    const base = "https://example.invalid/";
    vi.stubGlobal("window", { location: { href: base } });
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(callback, 0));
    vi.stubGlobal("cancelAnimationFrame", clearTimeout);
    const translate = new Matrix4().makeTranslation(100, 0, 0);
    const root = {
      geometricError: 0,
      boundingVolume: { sphere: [0, 0, 100, 10] },
      content: { uri: "city.b3dm" },
      transform: translate.toArray(),
    };
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith(".json")
        ? Response.json({ asset: { version: "1.0" }, geometricError: 0, root })
        : new Response(tileBytes()),
    );
    const tiles = new TilesRenderer(base + "tileset.json");
    tiles.registerPlugin(new GLTFExtensionsPlugin({ rtc: true, dracoLoader: { decode: vi.fn() } }));
    const detail = new SphereRegion({ sphere: new Sphere(new Vector3(), 250) });
    const regions = new LoadRegionPlugin();
    const mask = new SphereRegion({ mask: true, errorTarget: 1e9, sphere: new Sphere(new Vector3(), 2800) });
    regions.addRegion(mask);
    regions.addRegion(detail);
    tiles.registerPlugin(regions);
    const camera = new PerspectiveCamera(60, 1, 0.5, 40000);
    camera.updateMatrixWorld();
    tiles.setCamera(camera);
    tiles.setResolution(camera, 720, 720);
    const dispose = vi.fn();
    try {
      await vi.waitFor(
        () => {
          tiles.update();
          expect(tiles.group.children).toHaveLength(1);
        },
        { interval: 10 },
      );
      const scene = tiles.group.children[0];
      scene.updateMatrixWorld(true);
      const mesh = scene.children[0] as Mesh;
      const point = new Vector3().fromBufferAttribute(mesh.geometry.getAttribute("position"), 2);
      // Y-up vertices and node offsets rotated to Z-up, then RTC, then the tile's transform.
      expect(point.applyMatrix4(mesh.matrixWorld).distanceTo(new Vector3(111, 17, 33))).toBeLessThan(1e-8);
      expect(mesh.geometry.getAttribute("_batchid").getX(1)).toBe(5);
      mesh.geometry.addEventListener("dispose", dispose);
      // Out of the masking region: hidden, then (no other renderer holds it) let go.
      mask.sphere.radius = 10;
      detail.sphere.radius = 10;
      tiles.update();
      expect(tiles.group.children).toHaveLength(0);
    } finally {
      tiles.dispose();
    }
    expect(dispose).toHaveBeenCalled();
  });
});
