// A glb building tile's attributes (3D Tiles 1.1: EXT_structural_metadata + EXT_mesh_features), as
// PLATEAU's glb wards (台東区…) carry them, through the tiles' glTF set-up to the building records.
// The port onto src/gpu (#262) first dropped these: usage, storeys and 無壁舎 read as none there.
import { describe, expect, it } from "vitest";
import { GLTFLoader } from "../src/gpu/gltf";
import { Mesh } from "../src/gpu/scene";
import { GLTFExtensionsPlugin, PropertyTableAccessor, type TilesRenderer } from "../src/tiles";
import { readBuildingRecords } from "../src/world/buildingRecords";
import { usageCode } from "../src/world/districtRules";

const encoder = new TextEncoder();

/** Strings as a property table column: the UTF-8 bytes and their UINT32 offsets. */
function strings(values: string[]): [Uint8Array, Uint32Array] {
  const parts = values.map((v) => encoder.encode(v));
  const offsets = new Uint32Array(values.length + 1);
  parts.forEach((p, i) => (offsets[i + 1] = offsets[i] + p.length));
  const bytes = new Uint8Array(offsets[values.length]);
  parts.forEach((p, i) => bytes.set(p, offsets[i]));
  return [bytes, offsets];
}

/** A one-triangle glb whose three vertices are buildings 0, 1 and 2 of a property table. */
function tileBytes(): Uint8Array<ArrayBuffer> {
  const usage = strings(["共同住宅", "商業施設", "その他"]);
  const ids = strings(["bldg_a", "bldg_b", "bldg_c"]);
  const classes = strings(["普通建物", "普通建物", "無壁舎"]);
  const views: ArrayBufferView[] = [
    new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), // 0 POSITION
    new Float32Array([0, 1, 2]), // 1 _FEATURE_ID_0
    ...usage, // 2, 3
    new Uint8Array([5, 12, 255]), // 4 storeys (255: no data)
    ...ids, // 5, 6
    ...classes, // 7, 8
    new Uint16Array([0, 1, 1, 0]), // 9 an enum column (padded)
    new Float32Array([1, 2, 3]), // 10 a scaled float
  ];
  let length = 0;
  const bufferViews = views.map((v) => {
    const view = { buffer: 0, byteOffset: length, byteLength: v.byteLength };
    length += Math.ceil(v.byteLength / 8) * 8;
    return view;
  });
  const bin = new Uint8Array(length);
  views.forEach((v, i) =>
    bin.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), bufferViews[i].byteOffset),
  );
  const document = {
    asset: { version: "2.0" },
    extensionsUsed: ["EXT_mesh_features", "EXT_structural_metadata"],
    extensions: {
      EXT_structural_metadata: {
        schema: {
          id: "plateau",
          enums: {
            Kind: {
              valueType: "UINT16",
              values: [
                { name: "ground", value: 0 },
                { name: "roof", value: 1 },
              ],
            },
          },
          classes: {
            Building: {
              properties: {
                "bldg:usage": { type: "STRING" },
                "bldg:storeysAboveGround": { type: "SCALAR", componentType: "UINT8", noData: 255 },
                gml_id: { type: "STRING" },
                "bldg:class": { type: "STRING" },
                kind: { type: "ENUM", enumType: "Kind" },
                height: { type: "SCALAR", componentType: "FLOAT32" },
                absent: { type: "SCALAR", componentType: "UINT8", default: 7 },
              },
            },
          },
        },
        propertyTables: [
          {
            class: "Building",
            count: 3,
            properties: {
              "bldg:usage": { values: 2, stringOffsets: 3 },
              "bldg:storeysAboveGround": { values: 4 },
              gml_id: { values: 5, stringOffsets: 6 },
              "bldg:class": { values: 7, stringOffsets: 8 },
              kind: { values: 9 },
              height: { values: 10, scale: 2, offset: 0.5 },
            },
          },
        ],
      },
    },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, _FEATURE_ID_0: 1 },
            extensions: {
              EXT_mesh_features: { featureIds: [{ featureCount: 3, attribute: 0, propertyTable: 0 }] },
            },
          },
        ],
      },
    ],
    accessors: [
      { bufferView: 0, type: "VEC3", componentType: 5126, count: 3 },
      { bufferView: 1, type: "SCALAR", componentType: 5126, count: 3 },
    ],
    bufferViews,
    buffers: [{ byteLength: length }],
  };
  const json = JSON.stringify(document);
  const chunk = encoder.encode(json.padEnd(Math.ceil(encoder.encode(json).length / 4) * 4 + 4));
  const padded = new Uint8Array(Math.ceil(chunk.length / 4) * 4).fill(0x20);
  padded.set(chunk);
  const total = 12 + 8 + padded.length + 8 + bin.length;
  const bytes = new Uint8Array(total);
  const words = new DataView(bytes.buffer);
  words.setUint32(0, 0x46546c67, true);
  words.setUint32(4, 2, true);
  words.setUint32(8, total, true);
  words.setUint32(12, padded.length, true);
  words.setUint32(16, 0x4e4f534a, true);
  bytes.set(padded, 20);
  words.setUint32(20 + padded.length, bin.length, true);
  words.setUint32(24 + padded.length, 0x004e4942, true);
  bytes.set(bin, 28 + padded.length);
  return bytes;
}

/** The tiles' glTF loader as GLTFExtensionsPlugin sets it up (metadata on by default). */
function tilesLoader(metadata?: boolean): GLTFLoader {
  const gltfLoader = new GLTFLoader();
  new GLTFExtensionsPlugin({ rtc: true, metadata }).init({ gltfLoader } as unknown as TilesRenderer);
  return gltfLoader;
}

describe("a glb building tile's attributes", () => {
  it("reach the building records: usage, storeys, ids and 無壁舎 from the feature ids' table", async () => {
    const { scene } = await tilesLoader().parseAsync(tileBytes());
    const mesh = scene.children[0] as Mesh;
    expect(mesh.geometry.getAttribute("_feature_id_0").getX(2)).toBe(2);
    const { records, source, open } = readBuildingRecords(scene, mesh);
    expect(source).toBe("glb");
    expect(Array.from(records!.usage)).toEqual([
      usageCode("共同住宅"),
      usageCode("商業施設"),
      usageCode("その他"),
    ]);
    expect(records!.usage[0]).toBeGreaterThan(0);
    // 255 is the column's noData: the class default (none) stands, so the height rule decides.
    expect(Array.from(records!.storeys)).toEqual([5, 12, 0]);
    expect(records!.seed.every((seed) => seed !== 0)).toBe(true);
    expect(Array.from(open!)).toEqual([0, 0, 1]);
  });

  it("reads each kind of column as the library does: enums by name, scale and offset, defaults", async () => {
    const { scene } = await tilesLoader().parseAsync(tileBytes());
    const table = (scene.userData.structuralMetadata as { tableAccessors: PropertyTableAccessor[] })
      .tableAccessors[0];
    expect(table.count).toBe(3);
    expect(table.getPropertyValue("kind", 1)).toBe("roof");
    expect(table.getPropertyValue("height", 2)).toBeCloseTo(6.5);
    expect(table.getPropertyValue("absent", 0)).toBe(7);
    expect(table.getPropertyValue("bldg:storeysAboveGround", 2)).toBe(0);
    expect(table.getData(0)).toMatchObject({ gml_id: "bldg_a", "bldg:usage": "共同住宅", kind: "ground" });
    expect(() => table.getPropertyValue("height", 3)).toThrow();
    const features = (scene.children[0] as Mesh).userData.meshFeatures as { getFeatureInfo(): unknown[] };
    expect(features.getFeatureInfo()).toEqual([
      { featureCount: 3, attribute: 0, propertyTable: 0, nullFeatureId: null, label: null },
    ]);
  });

  it("are left out when the plugin is set up without metadata", async () => {
    const { scene } = await tilesLoader(false).parseAsync(tileBytes());
    const mesh = scene.children[0] as Mesh;
    expect(mesh.userData.structuralMetadata).toBeUndefined();
    expect(readBuildingRecords(scene, mesh).source).toBe("none");
  });
});
