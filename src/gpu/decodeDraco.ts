type DracoMesh = {
  num_faces(): number;
  num_points(): number;
};

type DracoAttribute = {
  ptr: number;
  num_components(): number;
};

type Decoder = {
  DecodeArrayToMesh(
    data: Int8Array,
    size: number,
    mesh: DracoMesh,
  ): {
    ok(): boolean;
    error_msg(): string;
  };
  GetTrianglesUInt32Array(mesh: DracoMesh, size: number, ptr: number): boolean;
  GetAttributeByUniqueId(mesh: DracoMesh, id: number): DracoAttribute;
  GetAttributeDataArrayForAllPoints(
    mesh: DracoMesh,
    attr: DracoAttribute,
    type: number,
    size: number,
    ptr: number,
  ): boolean;
};

export type DracoModule = {
  Decoder: new () => Decoder;
  Mesh: new () => DracoMesh;
  DT_FLOAT32: number;
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(ptr: number): void;
  destroy(object: DracoMesh | Decoder): void;
};

export type CompressedMesh = {
  data: Uint8Array<ArrayBuffer>;
  attributes: Record<string, number>;
};

export type DecodedMesh = {
  indices: Uint32Array<ArrayBuffer>;
  attributes: Record<string, Float32Array<ArrayBuffer>>;
};

/** Draco's output views point into WASM memory that can move on the next allocation. */
function extract(
  module: DracoModule,
  count: number,
  read: (size: number, ptr: number) => boolean,
): ArrayBuffer {
  const size = count * 4;
  const { _malloc: allocate, _free: free } = module;
  const ptr = allocate(size);
  if (!ptr) throw new Error("Draco allocation failed");
  try {
    const ok = read(size, ptr);
    if (!ok) throw new Error("Invalid Draco mesh data");
    return module.HEAPU8.slice(ptr, ptr + size).buffer;
  } finally {
    free(ptr);
  }
}

export function decodeDraco(module: DracoModule, source: CompressedMesh): DecodedMesh {
  const decoder = new module.Decoder();
  const mesh = new module.Mesh();
  try {
    const { buffer, byteOffset, byteLength } = source.data;
    const status = decoder.DecodeArrayToMesh(new Int8Array(buffer, byteOffset, byteLength), byteLength, mesh);
    if (!status.ok()) throw new Error(status.error_msg());
    const indices = new Uint32Array(
      extract(module, mesh.num_faces() * 3, (size, ptr) => decoder.GetTrianglesUInt32Array(mesh, size, ptr)),
    );
    const attributes: DecodedMesh["attributes"] = {};
    for (const [name, id] of Object.entries(source.attributes)) {
      const attr = decoder.GetAttributeByUniqueId(mesh, id);
      if (!attr.ptr) throw new Error(`Missing Draco attribute ${name}`);
      const count = mesh.num_points() * attr.num_components();
      attributes[name] = new Float32Array(
        extract(module, count, (size, ptr) =>
          decoder.GetAttributeDataArrayForAllPoints(mesh, attr, module.DT_FLOAT32, size, ptr),
        ),
      );
    }
    return { indices, attributes };
  } finally {
    module.destroy(mesh);
    module.destroy(decoder);
  }
}
