/**
 * 3D Tiles 1.1 metadata of a glb tile: EXT_structural_metadata's property tables and
 * EXT_mesh_features' feature ids, as 3d-tiles-renderer 0.5.3's three plugins read them
 * (src/three/plugins/gltf/GLTFStructuralMetadataExtension.js, GLTFMeshFeaturesExtension.js and
 * metadata/classes/{ClassProperty,PropertySetAccessor,PropertyTableAccessor}.js, with
 * metadata/utilities/ClassPropertyHelpers.js). Ported because those import three.
 *
 * What differs: property textures and property attributes are not read (a StructuralMetadata here
 * has its tables only), and VEC and MAT values are plain number arrays, not three's vectors and
 * matrices. The PLATEAU tiles (src/world/buildingRecords.ts) use tables of scalars, strings and
 * enums.
 */
import type { GLTFExtension, GLTFParsed } from "../gpu/gltf";
import type { Object3D } from "../gpu";

type Scalar = number | bigint;
type Element = Scalar | string | boolean | number[];
export type PropertyValue = Element | Element[];

type ClassPropertyDef = {
  name?: string;
  description?: string;
  type: string;
  componentType?: string;
  enumType?: string;
  array?: boolean;
  count?: number;
  normalized?: boolean;
  offset?: number;
  scale?: number;
  max?: number;
  min?: number;
  required?: boolean;
  noData?: unknown;
  default?: unknown;
  semantic?: string;
};
type EnumDef = { valueType?: string; values: { name: string; value: number }[] };
type ClassDef = { properties: Record<string, ClassPropertyDef> };
type TablePropertyDef = {
  values: number;
  arrayOffsets?: number;
  stringOffsets?: number;
  arrayOffsetType?: string;
  stringOffsetType?: string;
  offset?: number;
  scale?: number;
  max?: number;
  min?: number;
};
type PropertyTableDef = {
  class: string;
  count: number;
  name?: string;
  properties: Record<string, TablePropertyDef>;
};
type Schema = { classes?: Record<string, ClassDef>; enums?: Record<string, EnumDef> };
type RootExtension = { schema?: Schema; schemaUri?: string; propertyTables?: PropertyTableDef[] };

/** `object[key]` when the key is there (even as undefined or null), else `def`, as the library's getField. */
function getField<T>(object: object | null | undefined, key: string, def: T): T {
  return object && key in object ? (object as Record<string, T>)[key] : def;
}

const isNumericType = (type: string) => type !== "BOOLEAN" && type !== "STRING" && type !== "ENUM";
const isFloatComponentType = (type: string | null) => (type ?? "").startsWith("FLOAT");
const isVectorType = (type: string) => type.startsWith("VEC");
const isMatrixType = (type: string) => type.startsWith("MAT");

export function typeToComponentCount(type: string): number {
  switch (type) {
    case "ENUM":
    case "SCALAR":
      return 1;
    case "VEC2":
      return 2;
    case "VEC3":
      return 3;
    case "VEC4":
    case "MAT2":
      return 4;
    case "MAT3":
      return 9;
    case "MAT4":
      return 16;
    default:
      return -1;
  }
}

type TypedArray =
  | Int8Array
  | Int16Array
  | Int32Array
  | BigInt64Array
  | Uint8Array
  | Uint16Array
  | Uint32Array
  | BigUint64Array
  | Float32Array
  | Float64Array;
type TypedArrayConstructor = new (buffer: ArrayBuffer) => TypedArray;

function getArrayConstructorFromComponentType(
  componentType: string | null,
  type: string | null = null,
): TypedArrayConstructor {
  switch (componentType) {
    case "INT8":
      return Int8Array;
    case "INT16":
      return Int16Array;
    case "INT32":
      return Int32Array;
    case "INT64":
      return BigInt64Array;
    case "UINT8":
      return Uint8Array;
    case "UINT16":
      return Uint16Array;
    case "UINT32":
      return Uint32Array;
    case "UINT64":
      return BigUint64Array;
    case "FLOAT32":
      return Float32Array;
    case "FLOAT64":
      return Float64Array;
  }
  switch (type) {
    case "BOOLEAN":
    case "STRING":
      return Uint8Array;
  }
  throw new Error("ClassProperty: invalid type.");
}

/** A scalar, or a VEC/MAT element's components from `offset`. */
function readDataFromBufferToType(buffer: TypedArray, offset: number, type: string): Element {
  const isComposite = isMatrixType(type) || isVectorType(type);
  if (!isComposite) return buffer[offset];
  return Array.from(buffer.subarray(offset, offset + typeToComponentCount(type)), Number);
}

function getTypeInstance(property: ClassProperty): Element {
  const { type, componentType } = property;
  switch (type) {
    case "SCALAR":
      return componentType === "INT64" ? 0n : 0;
    case "BOOLEAN":
      return false;
    case "STRING":
      return "";
    case "ENUM":
      return 0;
  }
  const isComposite = isMatrixType(type) || isVectorType(type);
  if (isComposite) return identityOrZero(type);
  throw new Error("ClassProperty: invalid type.");
}

/** three's `new Vector*()` (zeros) and `new Matrix*()` (identity), as arrays. */
function identityOrZero(type: string): number[] {
  const count = typeToComponentCount(type);
  const values = Array.from({ length: count }, () => 0);
  if (isMatrixType(type)) {
    const size = Math.round(Math.sqrt(count));
    for (let i = 0; i < size; i++) values[i * size + i] = 1;
  }
  return values;
}

function resolveDefaultElement(property: ClassProperty): Element {
  const defaultValue = property.default;
  const type = property.type;
  if (defaultValue === null) {
    switch (type) {
      case "SCALAR":
        return 0;
      case "BOOLEAN":
        return false;
      case "STRING":
      case "ENUM":
        return "";
    }
    const isComposite = isMatrixType(type) || isVectorType(type);
    if (isComposite) return identityOrZero(type);
    throw new Error("ClassProperty: invalid type.");
  }
  const isComposite = isMatrixType(type) || isVectorType(type);
  return isComposite ? Array.from(defaultValue as number[]) : (defaultValue as Element);
}

function resolveDefault(property: ClassProperty): PropertyValue {
  if (!property.array) return resolveDefaultElement(property);
  return Array.from({ length: property.count }, () => resolveDefaultElement(property));
}

function resolveNoData(property: ClassProperty, target: PropertyValue): PropertyValue {
  const noData = property.noData;
  if (noData === null) return target;
  const isComposite = isMatrixType(property.type) || isVectorType(property.type);
  const isNoData = (value: Element) => {
    if (!isComposite) return noData === value;
    const list = noData as number[];
    return list.every((v, i) => v === (value as number[])[i]);
  };
  const resolve = (value: Element) => (isNoData(value) ? resolveDefaultElement(property) : value);
  return property.array ? (target as Element[]).map(resolve) : resolve(target as Element);
}

function normalizeValue(componentType: string | null, v: Scalar): number {
  switch (componentType) {
    case "INT8":
      return Math.max(Number(v) / 127.0, -1.0);
    case "INT16":
      // As the library has it (a Math.max of the value and 32767): kept so values match it.
      return Math.max(Number(v), 32767.0, -1.0);
    case "INT32":
      return Math.max(Number(v) / 2147483647.0, -1.0);
    case "INT64":
      return Math.max(Number(v) / 2 ** 63, -1.0);
    case "UINT8":
      return Number(v) / 255.0;
    case "UINT16":
      return Number(v) / 65535.0;
    case "UINT32":
      return Number(v) / 4294967295.0;
    case "UINT64":
      return Number(v) / 2 ** 64;
  }
  return Number(v);
}

function adjustValueScaleOffset(property: ClassProperty, target: PropertyValue): PropertyValue {
  const { type, componentType, scale, offset, normalized } = property;
  const adjustScalar = (value: Scalar): Scalar => {
    let result = value;
    if (normalized) result = normalizeValue(componentType, result);
    if (normalized || isFloatComponentType(componentType)) result = Number(result) * scale + offset;
    return result;
  };
  const adjust = (value: Element): Element => {
    const isComposite = isMatrixType(type) || isVectorType(type);
    if (isComposite) return (value as number[]).map((v) => Number(adjustScalar(v)));
    return adjustScalar(value as Scalar);
  };
  return Array.isArray(target) && property.array
    ? (target as Element[]).map(adjust)
    : adjust(target as Element);
}

/** A class property of the schema, with a property table's overrides of its offset and scale. */
export class ClassProperty {
  readonly name: string | null;
  readonly description: string | null;
  readonly type: string;
  componentType: string | null;
  readonly enumType: string | null;
  readonly array: boolean;
  readonly count: number;
  readonly normalized: boolean;
  offset: number;
  scale: number;
  max: number;
  min: number;
  readonly required: boolean;
  readonly noData: unknown;
  readonly default: unknown;
  readonly semantic: string | null;
  readonly enumSet: EnumDef | null = null;

  constructor(
    enums: Record<string, EnumDef>,
    property: ClassPropertyDef,
    readonly accessorProperty: TablePropertyDef | null = null,
  ) {
    this.name = property.name || null;
    this.description = property.description || null;
    this.type = property.type;
    this.componentType = property.componentType || null;
    this.enumType = property.enumType || null;
    this.array = property.array || false;
    this.count = property.count || 0;
    this.normalized = property.normalized || false;
    this.offset = property.offset || 0;
    this.scale = getField(property, "scale", 1);
    this.max = getField(property, "max", Infinity);
    this.min = getField(property, "min", -Infinity);
    this.required = property.required || false;
    this.noData = getField(property, "noData", null);
    this.default = getField(property, "default", null);
    this.semantic = getField(property, "semantic", null);
    if (accessorProperty) {
      this.offset = getField(accessorProperty, "offset", this.offset);
      this.scale = getField(accessorProperty, "scale", this.scale);
      this.max = getField(accessorProperty, "max", this.max);
      this.min = getField(accessorProperty, "min", this.min);
    }
    if (property.type === "ENUM") {
      this.enumSet = enums[this.enumType ?? ""] ?? null;
      if (this.componentType === null)
        this.componentType = getField(this.enumSet ?? {}, "valueType", "UINT16");
    }
  }

  resolveDefault(): PropertyValue {
    return resolveDefault(this);
  }

  resolveNoData(target: PropertyValue): PropertyValue {
    return resolveNoData(this, target);
  }

  /** An enum's value as its name ("" for a value the enum does not list). */
  resolveEnumsToStrings(target: PropertyValue): PropertyValue {
    if (this.type !== "ENUM") return target;
    const values = this.enumSet?.values ?? [];
    const name = (index: Element) => values.find((e) => e.value === Number(index))?.name ?? "";
    return Array.isArray(target) && this.array ? (target as Element[]).map(name) : name(target as Element);
  }

  adjustValueScaleOffset(target: PropertyValue): PropertyValue {
    return isNumericType(this.type) ? adjustValueScaleOffset(this, target) : target;
  }
}

class PropertyTableClassProperty extends ClassProperty {
  readonly values: number | null;
  readonly valueLength: number;
  readonly arrayOffsets: number | null;
  readonly stringOffsets: number | null;
  readonly arrayOffsetType: string;
  readonly stringOffsetType: string;

  constructor(
    enums: Record<string, EnumDef>,
    classProperty: ClassPropertyDef,
    tableProperty: TablePropertyDef | null,
  ) {
    super(enums, classProperty, tableProperty);
    this.values = tableProperty?.values ?? null;
    this.valueLength = typeToComponentCount(this.type);
    this.arrayOffsets = getField(tableProperty, "arrayOffsets", null);
    this.stringOffsets = getField(tableProperty, "stringOffsets", null);
    this.arrayOffsetType = getField(tableProperty, "arrayOffsetType", "UINT32");
    this.stringOffsetType = getField(tableProperty, "stringOffsetType", "UINT32");
  }

  /** The element count of `id`'s array (from the array offsets when variable). */
  getArrayLengthFromId(buffers: (ArrayBuffer | null)[], id: number): number {
    if (this.arrayOffsets === null) return this.count;
    const Cons = getArrayConstructorFromComponentType(this.arrayOffsetType);
    const arr = new Cons(buffers[this.arrayOffsets]!);
    return Number(arr[id + 1]) - Number(arr[id]);
  }

  /** The element index `id`'s value starts at. */
  getIndexOffsetFromId(buffers: (ArrayBuffer | null)[], id: number): number {
    if (this.arrayOffsets !== null) {
      const Cons = getArrayConstructorFromComponentType(this.arrayOffsetType);
      return Number(new Cons(buffers[this.arrayOffsets]!)[id]);
    }
    return this.array ? id * this.count : id;
  }
}

/** One EXT_structural_metadata property table: `getPropertyValue(name, id)` reads one cell. */
export class PropertyTableAccessor {
  readonly isPropertyTableAccessor = true;
  readonly class: ClassDef;
  readonly className: string;
  readonly name: string | null;
  readonly count: number;
  readonly properties: Record<string, PropertyTableClassProperty> = {};

  constructor(
    readonly definition: PropertyTableDef,
    classes: Record<string, ClassDef> = {},
    readonly enums: Record<string, EnumDef> = {},
    readonly data: (ArrayBuffer | null)[] = [],
  ) {
    this.class = classes[definition.class];
    this.className = definition.class;
    this.name = "name" in definition ? (definition.name ?? null) : null;
    this.count = definition.count;
    for (const key in this.class.properties) {
      const tableProperty = definition.properties[key] ?? null;
      this.properties[key] = new PropertyTableClassProperty(enums, this.class.properties[key], tableProperty);
    }
  }

  getPropertyNames(): string[] {
    return Object.keys(this.class.properties);
  }

  includesData(name: string): boolean {
    return Boolean(this.definition.properties[name]);
  }

  getData(id: number): Record<string, PropertyValue> {
    const target: Record<string, PropertyValue> = {};
    for (const name in this.properties) target[name] = this.getPropertyValue(name, id);
    return target;
  }

  getPropertyValue(name: string, id: number): PropertyValue {
    if (id >= this.count)
      throw new Error("PropertyTableAccessor: Requested index is outside the range of the table.");
    const property = this.properties[name];
    if (!property) throw new Error("PropertyTableAccessor: Requested property does not exist.");
    if (!this.definition.properties[name]) return property.resolveDefault();
    const count = property.getArrayLengthFromId(this.data, id);
    let target: PropertyValue = property.array
      ? Array.from({ length: count }, (_, i) => this.readValueAtIndex(name, id, i))
      : this.readValueAtIndex(name, id, 0);
    target = property.adjustValueScaleOffset(target);
    target = property.resolveEnumsToStrings(target);
    return property.resolveNoData(target);
  }

  dispose(): void {}

  private readValueAtIndex(name: string, id: number, index: number): Element {
    const property = this.properties[name];
    const { componentType, type } = property;
    const buffers = this.data;
    const Cons = getArrayConstructorFromComponentType(componentType, type);
    const dataArray = new Cons(buffers[property.values!]!);
    const indexOffset = property.getIndexOffsetFromId(buffers, id);
    if (isNumericType(type) || type === "ENUM") {
      return readDataFromBufferToType(dataArray, (indexOffset + index) * property.valueLength, type);
    }
    if (type === "STRING") {
      let stringIndex = indexOffset + index;
      let stringLength = 0;
      if (property.stringOffsets !== null) {
        const OffsetCons = getArrayConstructorFromComponentType(property.stringOffsetType);
        const offsets = new OffsetCons(buffers[property.stringOffsets]!);
        stringLength = Number(offsets[stringIndex + 1]) - Number(offsets[stringIndex]);
        stringIndex = Number(offsets[stringIndex]);
      }
      return new TextDecoder().decode(new Uint8Array(dataArray.buffer, stringIndex, stringLength));
    }
    if (type === "BOOLEAN") {
      const offset = indexOffset + index;
      return ((Number(dataArray[Math.floor(offset / 8)]) >> (offset % 8)) & 1) === 1;
    }
    return getTypeInstance(property);
  }
}

/** A glb's EXT_structural_metadata: its schema and property tables (`tableAccessors`). */
export class StructuralMetadata {
  readonly schema: Schema;
  readonly tableAccessors: PropertyTableAccessor[];
  constructor(definition: RootExtension, buffers: (ArrayBuffer | null)[]) {
    const schema = definition.schema ?? {};
    const { classes = {}, enums = {} } = schema;
    this.schema = schema;
    this.tableAccessors = (definition.propertyTables ?? []).map(
      (table) => new PropertyTableAccessor(table, classes, enums, buffers),
    );
  }

  dispose(): void {
    for (const table of this.tableAccessors) table.dispose();
  }
}

type FeatureIdDef = {
  featureCount: number;
  attribute?: number;
  texture?: { index: number; texCoord?: number; channels?: number[] };
  propertyTable?: number;
  nullFeatureId?: number;
  label?: string;
};
export type FeatureInfo = {
  featureCount: number;
  attribute?: number;
  texture?: { index: number; texCoord: number; channels: number[] };
  propertyTable: number | null;
  nullFeatureId: number | null;
  label: string | null;
};

/** A primitive's EXT_mesh_features: its feature id sets (`getFeatureInfo()`), defaults filled in. */
export class MeshFeatures {
  readonly featureIds: FeatureInfo[];
  constructor(data: { featureIds: FeatureIdDef[] }) {
    this.featureIds = data.featureIds.map(({ texture, ...rest }) => ({
      label: null,
      propertyTable: null,
      nullFeatureId: null,
      ...rest,
      ...(texture ? { texture: { texCoord: 0, channels: [0], ...texture } } : {}),
    }));
  }

  getFeatureInfo(): FeatureInfo[] {
    return this.featureIds;
  }
}

const STRUCTURAL_METADATA = "EXT_structural_metadata";
const MESH_FEATURES = "EXT_mesh_features";

/** Each primitive mesh of the glb with its extension object of `name`, if it has one. */
function forEachPrimitive(
  parsed: GLTFParsed,
  name: string,
  callback: (mesh: Object3D, extension: Record<string, unknown> | undefined) => void,
): void {
  for (const [mesh, { mesh: meshIndex, primitive }] of parsed.associations) {
    const extensions = parsed.json.meshes[meshIndex]?.primitives[primitive]?.extensions as
      | Record<string, Record<string, unknown>>
      | undefined;
    callback(mesh, extensions?.[name]);
  }
}

/** The bufferViews the property tables read, as their own ArrayBuffers (typed arrays need alignment). */
function tableBuffers(parsed: GLTFParsed, tables: PropertyTableDef[] = []): (ArrayBuffer | null)[] {
  const buffers: (ArrayBuffer | null)[] = Array.from(
    { length: parsed.json.bufferViews?.length ?? 0 },
    () => null,
  );
  for (const { properties } of tables) {
    for (const key in properties) {
      const { values, arrayOffsets, stringOffsets } = properties[key];
      for (const index of [values, arrayOffsets, stringOffsets]) {
        if (index !== undefined && buffers[index] === null) buffers[index] = parsed.bufferView(index);
      }
    }
  }
  return buffers;
}

/**
 * EXT_structural_metadata: a StructuralMetadata on `scene.userData.structuralMetadata` and on each
 * primitive mesh's userData. A schemaUri is fetched against the glb's path. (The library builds a
 * primitive's own one when the primitive names property textures or attributes, not read here.)
 */
export class GLTFStructuralMetadataExtension implements GLTFExtension {
  readonly name = STRUCTURAL_METADATA;
  async afterRoot(parsed: GLTFParsed): Promise<void> {
    const isUsed = parsed.json.extensionsUsed?.includes(STRUCTURAL_METADATA) ?? false;
    if (!isUsed) return;
    let root = parsed.json.extensions?.[STRUCTURAL_METADATA] as RootExtension | undefined;
    if (!root) return;
    if (root.schemaUri) {
      const url = new URL(root.schemaUri, parsed.path ?? globalThis.location?.href).toString();
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Schema ${response.status}: ${url}`);
      root = { ...root, schema: (await response.json()) as Schema };
    }
    const metadata = new StructuralMetadata(root, tableBuffers(parsed, root.propertyTables));
    parsed.scene.userData.structuralMetadata = metadata;
    forEachPrimitive(parsed, STRUCTURAL_METADATA, (mesh) => {
      mesh.userData.structuralMetadata = metadata;
    });
  }
}

/** EXT_mesh_features: a MeshFeatures on each primitive mesh's `userData.meshFeatures`. */
export class GLTFMeshFeaturesExtension implements GLTFExtension {
  readonly name = MESH_FEATURES;
  afterRoot(parsed: GLTFParsed): void {
    const isUsed = parsed.json.extensionsUsed?.includes(MESH_FEATURES) ?? false;
    if (!isUsed) return;
    forEachPrimitive(parsed, MESH_FEATURES, (mesh, extension) => {
      if (extension)
        mesh.userData.meshFeatures = new MeshFeatures(extension as { featureIds: FeatureIdDef[] });
    });
  }
}
