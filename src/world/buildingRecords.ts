import type { Mesh, Object3D } from "../gpu";
import { warn } from "../log";
import { USAGES, usageCode, zoneCode } from "./districtRules";
import { isOpenClass, openFeatures } from "./openStructures";
import { isStationName } from "./stationFacade";

/**
 * What the district rules read of each building in a tile mesh, indexed by the mesh's feature id
 * (`_batchid` / `_feature_id_0`): a few bytes a building, read on the main thread while the tile's
 * batch or property table is still there (BuildingFacadePlugin.processTileModel for the near town,
 * the far skyline's load-model before dropLoadRecords) and handed to the façade computation.
 */
export type BuildingRecords = {
  /** USAGES index (0: none). */
  usage: Uint8Array;
  /** ZONES index (0: none). */
  zone: Uint8Array;
  /** 地上階数, 0: none (1–255). */
  storeys: Uint8Array;
  /** A hash of the building's gml:id (0: none), so a building looks the same in every tile. */
  seed: Uint32Array;
};
export type RecordSource = "b3dm" | "glb" | "none";
/**
 * readBuildingRecords' answer. `open`: 1 for each feature id whose bldg:class is a 無壁舎
 * (openStructures.ts), null or left out when the tile has none or no table.
 */
export type RecordsRead = {
  records: BuildingRecords | null;
  source: RecordSource;
  open?: Uint8Array | null;
};

/** PLATEAU's property names, the same in the b3dm batch tables and the 3D Tiles 1.1 property tables. */
export const RECORD_KEYS = {
  usage: "bldg:usage",
  storeys: "bldg:storeysAboveGround",
  zone: "uro:BuildingDetailAttribute_uro:districtsAndZonesType",
  id: "gml_id",
  class: "bldg:class",
  name: "gml:name",
} as const;

/** The usage byte of a station building (districtRules.ts USAGES' 駅舎). */
const STATION_USAGE = USAGES.indexOf("駅舎");

/** FNV-1a over the UTF-16 units: 0 is kept for "no id". */
export function idSeed(id: unknown): number {
  const isText = typeof id === "string" && id.length > 0;
  if (!isText) return 0;
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return h >>> 0 || 1;
}

/** 地上階数 as a byte: null, the property tables' noData (-128), negatives and fractions read as none. */
export function storeyCount(value: unknown): number {
  const isCount = typeof value === "number" && Number.isInteger(value) && value > 0;
  if (!isCount) return 0;
  return Math.min(value, 255);
}

/** Columns read from either kind of table, `count` long (a missing column reads as all none). */
type Column = (key: string) => ArrayLike<unknown> | null;

function fromColumns(count: number, column: Column): BuildingRecords {
  const records: BuildingRecords = {
    usage: new Uint8Array(count),
    zone: new Uint8Array(count),
    storeys: new Uint8Array(count),
    seed: new Uint32Array(count),
  };
  const usage = column(RECORD_KEYS.usage);
  const zone = column(RECORD_KEYS.zone);
  const storeys = column(RECORD_KEYS.storeys);
  const ids = column(RECORD_KEYS.id);
  const names = column(RECORD_KEYS.name);
  const classes = column(RECORD_KEYS.class);
  for (let i = 0; i < count; i++) {
    // A station by its name, unless it is a 無壁舎 (platform roofs: 東京駅's four, openStructures.ts).
    const isStation = isStationName(names?.[i]) && !isOpenClass(classes?.[i]);
    records.usage[i] = isStation ? STATION_USAGE : usageCode(usage?.[i]);
    records.zone[i] = zoneCode(zone?.[i]);
    records.storeys[i] = storeyCount(storeys?.[i]);
    records.seed[i] = idSeed(ids?.[i]);
  }
  return records;
}

/** The b3dm loader's BatchTable (3d-tiles-renderer): JSON arrays and binary columns alike. */
type BatchTableLike = {
  count: number;
  getKeys(): string[];
  getPropertyArray(key: string): ArrayLike<unknown> | null;
};
/** A 3D Tiles 1.1 property table (3d-tiles-renderer's PropertyTableAccessor). */
type PropertyTableLike = {
  count: number;
  properties: Record<string, unknown>;
  getPropertyValue(name: string, id: number): unknown;
};
type StructuralMetadataLike = { tableAccessors?: PropertyTableLike[] };
type MeshFeaturesLike = { getFeatureInfo?(): Array<{ propertyTable?: number | null }> };

function isBatchTable(value: unknown): value is BatchTableLike {
  const table = value as Partial<BatchTableLike> | null | undefined;
  return typeof table?.getPropertyArray === "function" && typeof table.count === "number";
}

/** What readBuildingRecords hands back from a table: the records and the 無壁舎 (openStructures.ts). */
type TableRead = { records: BuildingRecords; open: Uint8Array | null };

function fromTable(count: number, column: Column): TableRead {
  return { records: fromColumns(count, column), open: openFeatures(column(RECORD_KEYS.class)) };
}

function fromBatchTable(table: BatchTableLike): TableRead {
  const keys = new Set(table.getKeys());
  return fromTable(table.count, (key) => (keys.has(key) ? table.getPropertyArray(key) : null));
}

/**
 * One property at a time through getPropertyValue. Why not getPropertyTableData: it decodes every
 * column of a row, the long `attributes` JSON string and the flood columns among them.
 */
function fromPropertyTable(table: PropertyTableLike): TableRead {
  return fromTable(table.count, (key) => {
    const hasKey = key in table.properties;
    if (!hasKey) return null;
    return Array.from({ length: table.count }, (_, id) => table.getPropertyValue(key, id));
  });
}

/**
 * A mesh's records: the scene's b3dm batch table, else the mesh's EXT_structural_metadata table
 * (the one its feature ids point at), else none (the height rule then decides). A table the
 * library cannot read (a column of a type it does not know) is none too, with a warning: the tile
 * must still load (load-model's handlers and the façade preparation run after this).
 */
export function readBuildingRecords(scene: Object3D, mesh: Mesh): RecordsRead {
  const batchTable = (scene as { batchTable?: unknown }).batchTable;
  if (isBatchTable(batchTable)) return guarded("b3dm", () => fromBatchTable(batchTable));
  const metadata = mesh.userData.structuralMetadata as StructuralMetadataLike | undefined;
  const features = mesh.userData.meshFeatures as MeshFeaturesLike | undefined;
  const table = guardedTable(metadata, features);
  if (!table) return { records: null, source: "none" };
  return guarded("glb", () => fromPropertyTable(table));
}

function guardedTable(
  metadata: StructuralMetadataLike | undefined,
  features: MeshFeaturesLike | undefined,
): PropertyTableLike | undefined {
  try {
    const tableIndex = features?.getFeatureInfo?.()[0]?.propertyTable ?? 0;
    return metadata?.tableAccessors?.[tableIndex];
  } catch {
    return undefined;
  }
}

function guarded(source: "b3dm" | "glb", read: () => TableRead): RecordsRead {
  try {
    return { ...read(), source };
  } catch (error) {
    warn("building_records_failed", { source, error: String(error) });
    return { records: null, source: "none" };
  }
}

/** Usage labels that say nothing (the height rule decides, as for none). */
const UNKNOWN_USAGES = new Set<number>(["", "不明", "その他"].map((name) => USAGES.indexOf(name as never)));

/** How many of a mesh's buildings had a telling usage and a storey count (for the log). */
export type RecordCounts = { buildings: number; usage: number; unknownUsage: number; storeys: number };

export function countRecords(records: BuildingRecords | null): RecordCounts {
  const counts: RecordCounts = { buildings: 0, usage: 0, unknownUsage: 0, storeys: 0 };
  if (!records) return counts;
  counts.buildings = records.usage.length;
  for (let i = 0; i < records.usage.length; i++) {
    const hasUsage = !UNKNOWN_USAGES.has(records.usage[i]);
    if (hasUsage) counts.usage++;
    else counts.unknownUsage++;
    const hasStoreys = records.storeys[i] > 0;
    if (hasStoreys) counts.storeys++;
  }
  return counts;
}
