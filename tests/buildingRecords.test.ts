import { BatchTable } from "3d-tiles-renderer/core";
import { Group, Mesh } from "../src/gpu";
import { describe, expect, it } from "vitest";
import {
  countRecords,
  idSeed,
  readBuildingRecords,
  storeyCount,
  RECORD_KEYS,
} from "../src/world/buildingRecords";
import { usageCode, zoneCode } from "../src/world/districtRules";

/**
 * A b3dm batch table laid out as PLATEAU's are (seen in 13101/13104/13115 tiles on 2026-12-10):
 * strings as JSON arrays, 地上階数 either a JSON array with nulls or a binary BYTE column.
 */
function batchTable(json: Record<string, unknown>, binary: Uint8Array, count: number): BatchTable {
  const header = new TextEncoder().encode(JSON.stringify(json));
  // The JSON header is padded to 8 bytes, as the format requires before the binary body.
  const headerLength = Math.ceil(header.length / 8) * 8;
  const buffer = new Uint8Array(headerLength + binary.length);
  buffer.fill(0x20, 0, headerLength);
  buffer.set(header, 0);
  buffer.set(binary, headerLength);
  return new BatchTable(buffer.buffer, count, 0, headerLength, binary.length);
}

const scene = (table: unknown) => Object.assign(new Group(), { batchTable: table });

describe("readBuildingRecords from a b3dm batch table", () => {
  it("reads usage, zone, 地上階数 and the id seed from JSON columns, nulls as none", () => {
    const table = batchTable(
      {
        [RECORD_KEYS.usage]: ["業務施設", "不明", "店舗等併用住宅"],
        [RECORD_KEYS.zone]: ["商業地域", "商業地域", "第1種低層住居専用地域"],
        [RECORD_KEYS.storeys]: [35, null, 3],
        [RECORD_KEYS.id]: ["bldg_a", "bldg_b", "bldg_c"],
      },
      new Uint8Array(0),
      3,
    );
    const { records, source } = readBuildingRecords(scene(table), new Mesh());
    expect(source).toBe("b3dm");
    expect([...records!.usage]).toEqual([
      usageCode("業務施設"),
      usageCode("不明"),
      usageCode("店舗等併用住宅"),
    ]);
    expect([...records!.zone]).toEqual([
      zoneCode("商業地域"),
      zoneCode("商業地域"),
      zoneCode("第1種低層住居専用地域"),
    ]);
    expect([...records!.storeys]).toEqual([35, 0, 3]);
    expect([...records!.seed]).toEqual([idSeed("bldg_a"), idSeed("bldg_b"), idSeed("bldg_c")]);
    expect(countRecords(records)).toEqual({ buildings: 3, usage: 2, unknownUsage: 1, storeys: 2 });
  });

  it("reads a binary BYTE 地上階数 column through the same table", () => {
    const table = batchTable(
      {
        [RECORD_KEYS.usage]: ["共同住宅", "業務施設"],
        [RECORD_KEYS.storeys]: { byteOffset: 0, componentType: "BYTE", type: "SCALAR" },
      },
      new Uint8Array([4, 37, 0, 0, 0, 0, 0, 0]),
      2,
    );
    const { records } = readBuildingRecords(scene(table), new Mesh());
    expect([...records!.storeys]).toEqual([4, 37]);
    expect([...records!.zone]).toEqual([0, 0]); // no column: none
    expect([...records!.seed]).toEqual([0, 0]);
  });
});

describe("readBuildingRecords from a 3D Tiles 1.1 property table", () => {
  it("reads the table the mesh's feature ids point at, one property at a time", () => {
    const asked: string[] = [];
    const rows = [
      { "bldg:usage": "商業施設", "bldg:storeysAboveGround": 5, gml_id: "bldg_x" },
      { "bldg:usage": null, "bldg:storeysAboveGround": null, gml_id: "bldg_y" },
    ];
    const table = {
      count: 2,
      properties: { "bldg:usage": {}, "bldg:storeysAboveGround": {}, gml_id: {}, attributes: {} },
      getPropertyValue(name: string, id: number) {
        asked.push(name);
        return (rows[id] as Record<string, unknown>)[name];
      },
    };
    const mesh = new Mesh();
    mesh.userData.structuralMetadata = { tableAccessors: [{ count: 0, properties: {} }, table] };
    mesh.userData.meshFeatures = { getFeatureInfo: () => [{ propertyTable: 1 }] };
    const { records, source } = readBuildingRecords(new Group(), mesh);
    expect(source).toBe("glb");
    expect([...records!.usage]).toEqual([usageCode("商業施設"), 0]);
    expect([...records!.storeys]).toEqual([5, 0]);
    expect(records!.seed[0]).toBe(idSeed("bldg_x"));
    expect(asked).not.toContain("attributes");
  });

  it("returns none when the tile has neither table", () => {
    expect(readBuildingRecords(new Group(), new Mesh())).toEqual({ records: null, source: "none" });
  });
});

describe("value parsing", () => {
  it("takes only whole positive storey counts", () => {
    expect([
      storeyCount(3),
      storeyCount(-128),
      storeyCount(null),
      storeyCount(2.5),
      storeyCount(400),
    ]).toEqual([3, 0, 0, 0, 255]);
  });

  it("gives every id a non-zero seed and none to a missing id", () => {
    expect(idSeed("")).toBe(0);
    expect(idSeed(undefined)).toBe(0);
    expect(idSeed("bldg_fb375c04-254e-4c23-ad92-17f377a5d4f3")).not.toBe(0);
    expect(idSeed("bldg_a")).not.toBe(idSeed("bldg_b"));
  });
});

describe("station buildings by gml:name", () => {
  it("reads a building named as a station as 駅舎 whatever its usage, but not a 無壁舎 or a name beside a station", () => {
    const table = batchTable(
      {
        [RECORD_KEYS.usage]: ["業務施設", "運輸倉庫施設", "不明", "商業施設"],
        [RECORD_KEYS.class]: ["堅ろう建物", "普通無壁舎", "不明", "堅ろう建物"],
        [RECORD_KEYS.name]: ["千葉駅", "東京駅", "渋谷警察署渋谷駅前交番", null],
        [RECORD_KEYS.id]: ["bldg_a", "bldg_b", "bldg_c", "bldg_d"],
      },
      new Uint8Array(0),
      4,
    );
    const { records } = readBuildingRecords(scene(table), new Mesh());
    expect([...records!.usage]).toEqual([
      usageCode("駅舎"),
      usageCode("運輸倉庫施設"),
      usageCode("不明"),
      usageCode("商業施設"),
    ]);
  });
});
