import { BufferAttribute, BufferGeometry } from "./geometry";
import { DoubleSide, MeshStandardMaterial, SRGBColorSpace, Texture, RepeatWrapping } from "./material";
import { Group, Mesh, type Object3D } from "./scene";
import { DRACOLoader } from "./draco";

export { DRACOLoader };

type TextureInfo = { index: number };
type MaterialDef = {
  name?: string;
  pbrMetallicRoughness?: {
    baseColorFactor?: [number, number, number, number];
    baseColorTexture?: TextureInfo;
    metallicFactor?: number;
    roughnessFactor?: number;
    metallicRoughnessTexture?: TextureInfo;
  };
  emissiveFactor?: [number, number, number];
  emissiveTexture?: TextureInfo;
  normalTexture?: TextureInfo & { scale?: number };
  extensions?: {
    KHR_materials_emissive_strength?: { emissiveStrength: number };
    KHR_materials_clearcoat?: { clearcoatFactor?: number; clearcoatRoughnessFactor?: number };
    KHR_materials_sheen?: { sheenColorFactor?: [number, number, number]; sheenRoughnessFactor?: number };
  };
  doubleSided?: boolean;
  alphaMode?: "BLEND" | "MASK" | "OPAQUE";
  alphaCutoff?: number;
};
type Primitive = {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
  extensions?: {
    KHR_draco_mesh_compression?: { bufferView: number; attributes: Record<string, number> };
  } & Record<string, unknown>;
};
type NodeDef = {
  name?: string;
  extras?: Record<string, unknown>;
  children?: number[];
  mesh?: number;
  translation?: number[];
  rotation?: [number, number, number, number];
  scale?: number[];
  matrix?: number[];
};
type Document = {
  scene?: number;
  scenes: { name?: string; nodes: number[]; extras?: Record<string, unknown> }[];
  nodes: NodeDef[];
  meshes: { primitives: Primitive[] }[];
  materials?: MaterialDef[];
  textures?: { source: number; sampler?: number }[];
  samplers?: { wrapS?: number; wrapT?: number }[];
  images?: { mimeType: string; bufferView: number }[];
  accessors: {
    type: "SCALAR" | "VEC2" | "VEC3" | "VEC4";
    componentType: number;
    count: number;
    normalized?: boolean;
    bufferView?: number;
    byteOffset?: number;
  }[];
  bufferViews: { byteLength: number; byteOffset?: number; byteStride?: number }[];
  extensionsUsed?: string[];
  extensions?: { CESIUM_RTC?: { center: number[] } } & Record<string, unknown>;
};

export type GLTF = {
  scene: Group;
  materials: MeshStandardMaterial[];
};

/**
 * A parsed glb as an extension sees it after the scene is built (three's GLTFLoader plugin
 * `afterRoot`): the JSON, a bufferView's bytes, and which mesh and primitive each Mesh came from.
 */
export type GLTFParsed = {
  scene: Group;
  json: Document;
  /** The bufferView's bytes, copied into their own ArrayBuffer (typed arrays over it need alignment). */
  bufferView(index: number): ArrayBuffer;
  associations: Map<Object3D, { mesh: number; primitive: number }>;
  /** The URL the glb's relative URIs resolve against (three's `parser.options.path`), if known. */
  path: string | null;
};
export type GLTFExtension = { readonly name: string; afterRoot(parsed: GLTFParsed): Promise<void> | void };

const widths = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const attributeNames: Record<string, string> = {
  POSITION: "position",
  NORMAL: "normal",
  TEXCOORD_0: "uv",
  // As three names them, and as uv(1) reads them (src/gpu/shader.ts): the street trees' second UV.
  TEXCOORD_1: "uv1",
  TEXCOORD_2: "uv2",
  TEXCOORD_3: "uv3",
  COLOR_0: "color",
};

/** Binary glTF 2.0 as emitted by Blender and PLATEAU. All resources are embedded in the GLB. */
function unpack(bytes: Uint8Array<ArrayBuffer>) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (offset: number) => data.getUint32(offset, true);
  const isGlb = word(0) === 0x46546c67 && word(4) === 2 && word(16) === 0x4e4f534a;
  if (!isGlb) throw new Error("Expected GLB 2.0");
  const end = 20 + word(12);
  const json: Document = JSON.parse(new TextDecoder().decode(bytes.subarray(20, end)));
  const size = word(end);
  const hasBin = word(end + 4) === 0x004e4942 && end + 8 + size <= data.byteLength;
  if (!hasBin) throw new Error("Missing GLB binary chunk");
  const view = (index: number) => {
    const { byteOffset = 0, byteLength } = json.bufferViews[index];
    const invalid = byteOffset < 0 || byteLength < 0 || byteOffset + byteLength > size;
    if (invalid) throw new Error("Invalid GLB buffer view");
    return bytes.subarray(end + 8 + byteOffset, end + 8 + byteOffset + byteLength);
  };
  return { json, view };
}

type Binary = ReturnType<typeof unpack>;

/** Non-compressed attributes may be interleaved. Deinterleave before GPU upload. */
function readAccessor({ json, view }: Binary, index: number, isIndex = false): BufferAttribute {
  const { bufferView, byteOffset = 0, type, count, normalized, componentType } = json.accessors[index];
  if (bufferView === undefined) throw new Error("Missing GLB accessor buffer");
  const bytes = view(bufferView);
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = widths[type];
  const step = componentType <= 5121 ? 1 : componentType <= 5123 ? 2 : 4;
  const stride = json.bufferViews[bufferView].byteStride ?? width * step;
  const end = byteOffset + (count - 1) * stride + width * step;
  if (end > data.byteLength) throw new Error("Truncated GLB attribute");
  const values = isIndex ? new Uint32Array(count) : new Float32Array(count * width);
  function read(i: number) {
    switch (componentType) {
      case 5120:
        return normalized ? Math.max(-1, data.getInt8(i) / 127) : data.getInt8(i);
      case 5121:
        return data.getUint8(i) / (normalized ? 255 : 1);
      case 5122:
        return normalized ? Math.max(-1, data.getInt16(i, true) / 32767) : data.getInt16(i, true);
      case 5123:
        return data.getUint16(i, true) / (normalized ? 65535 : 1);
      case 5125:
        return data.getUint32(i, true);
      case 5126:
        return data.getFloat32(i, true);
      default:
        throw new Error("Unsupported GLB component type");
    }
  }
  for (let i = 0; i < count; i++)
    for (let j = 0; j < width; j++) values[i * width + j] = read(byteOffset + i * stride + j * step);
  return new BufferAttribute(values, width);
}

async function materials({ json, view }: Binary): Promise<MeshStandardMaterial[]> {
  const textures = new Map<string, Promise<Texture>>();
  async function loadTexture(index: number, color: boolean) {
    const entry = json.textures![index];
    const image = json.images![entry.source];
    const blob = new Blob([view(image.bufferView)], { type: image.mimeType });
    // Hardware sampling decodes sRGB. A second conversion or premultiplication here tints the glass.
    const bitmap = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const texture = new Texture(bitmap);
    const sampler = entry.sampler === undefined ? undefined : json.samplers?.[entry.sampler];
    if ((sampler?.wrapS ?? 10497) === 10497) texture.wrapS = RepeatWrapping;
    if ((sampler?.wrapT ?? 10497) === 10497) texture.wrapT = RepeatWrapping;
    if (color) texture.colorSpace = SRGBColorSpace;
    texture.flipY = false;
    texture.needsUpdate = true;
    return texture;
  }
  function get(info?: TextureInfo, color = false) {
    if (!info) return null;
    // Lighting variants can wrap the same embedded image in dozens of texture entries.
    const { source, sampler } = json.textures![info.index];
    const key = `${source}/${sampler}/${color}`;
    const map = textures.get(key) ?? loadTexture(info.index, color);
    textures.set(key, map);
    return map;
  }
  return Promise.all(
    (json.materials ?? []).map(async (def) => {
      const pbr = def.pbrMetallicRoughness;
      const [r, g, b, a] = pbr?.baseColorFactor ?? [1, 1, 1, 1];
      const m = new MeshStandardMaterial();
      m.name = def.name ?? "";
      m.color.setRGB(r, g, b);
      m.roughness = pbr?.roughnessFactor ?? 1;
      m.metalness = pbr?.metallicFactor ?? 1;
      if (def.emissiveFactor) m.emissive.setRGB(...def.emissiveFactor);
      m.emissiveIntensity = def.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
      const coat = def.extensions?.KHR_materials_clearcoat;
      m.clearcoat = coat?.clearcoatFactor ?? 0;
      m.clearcoatRoughness = coat?.clearcoatRoughnessFactor ?? 0;
      const sheen = def.extensions?.KHR_materials_sheen;
      if (sheen?.sheenColorFactor) m.sheenColor.setRGB(...sheen.sheenColorFactor);
      m.sheenRoughness = sheen?.sheenRoughnessFactor ?? 0;
      const scale = def.normalTexture?.scale ?? 1;
      m.normalScale.set(scale, scale);
      if (def.doubleSided) m.side = DoubleSide;
      m.transparent = def.alphaMode === "BLEND";
      m.opacity = m.transparent || def.alphaMode === "MASK" ? a : 1;
      m.depthWrite = !m.transparent;
      m.alphaTest = def.alphaMode === "MASK" ? (def.alphaCutoff ?? 0.5) : 0;
      [m.map, m.normalMap, m.emissiveMap, m.metalnessMap] = await Promise.all([
        get(pbr?.baseColorTexture, true),
        get(def.normalTexture),
        get(def.emissiveTexture, true),
        get(pbr?.metallicRoughnessTexture),
      ]);
      m.roughnessMap = m.metalnessMap;
      return m;
    }),
  );
}

async function loadGeometry(binary: Binary, primitive: Primitive, draco?: Pick<DRACOLoader, "decode">) {
  const isTriangles = (primitive.mode ?? 4) === 4;
  if (!isTriangles) throw new Error("Expected GLB triangles");
  const geometry = new BufferGeometry();
  const compressed = primitive.extensions?.KHR_draco_mesh_compression;
  if (compressed && !draco) throw new Error("Draco decoder is required");
  const decoded =
    compressed &&
    draco &&
    (await draco.decode({
      data: binary.view(compressed.bufferView).slice(),
      attributes: compressed.attributes,
    }));
  for (const [name, index] of Object.entries(primitive.attributes)) {
    const values = decoded?.attributes[name];
    const { type, count } = binary.json.accessors[index];
    const attr = values ? new BufferAttribute(values, widths[type]) : readAccessor(binary, index);
    if (attr.count !== count) throw new Error(`Invalid GLB attribute ${name}`);
    geometry.setAttribute(attributeNames[name] ?? name.toLowerCase(), attr);
  }
  if (decoded) geometry.setIndex(new BufferAttribute(decoded.indices, 1));
  else if (primitive.indices !== undefined) geometry.setIndex(readAccessor(binary, primitive.indices, true));
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  return geometry;
}

export class GLTFLoader {
  private draco?: Pick<DRACOLoader, "decode">;
  private readonly extensions: GLTFExtension[] = [];

  /** Adds an extension run on every glb parsed (three's `register`); one per name. */
  register(extension: GLTFExtension): this {
    const isNew = !this.extensions.some((e) => e.name === extension.name);
    if (isNew) this.extensions.push(extension);
    return this;
  }

  setDRACOLoader(draco: Pick<DRACOLoader, "decode">): this {
    this.draco = draco;
    return this;
  }

  async loadAsync(url: string): Promise<GLTF> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`GLB ${response.status}: ${url}`);
    return this.parseAsync(new Uint8Array(await response.arrayBuffer()), url);
  }

  async parseAsync(bytes: Uint8Array<ArrayBuffer>, path: string | null = null): Promise<GLTF> {
    const binary = unpack(bytes);
    const { json } = binary;
    const [mats, geometries] = await Promise.all([
      materials(binary),
      Promise.all(
        json.meshes.map((mesh) =>
          Promise.all(mesh.primitives.map((p) => loadGeometry(binary, p, this.draco))),
        ),
      ),
    ]);
    const info = json.scenes[json.scene ?? 0];
    const scene = new Group();
    scene.name = info.name ?? "";
    Object.assign(scene.userData, info.extras);
    const associations = new Map<Object3D, { mesh: number; primitive: number }>();
    const center = json.extensions?.CESIUM_RTC?.center;
    if (center) scene.position.fromArray(center);

    function build(index: number): Object3D {
      const def = json.nodes[index];
      const meshId = def.mesh;
      const meshes =
        meshId === undefined
          ? []
          : json.meshes[meshId].primitives.map(
              (p, i) =>
                new Mesh(
                  geometries[meshId][i],
                  p.material === undefined ? new MeshStandardMaterial() : mats[p.material],
                ),
            );
      for (const [primitive, mesh] of meshes.entries()) associations.set(mesh, { mesh: meshId!, primitive });
      // An articulated part with several materials has one pivot shared by its primitives.
      const object = meshes.length === 1 ? meshes[0] : new Group().add(...meshes);
      object.name = def.name ?? "";
      Object.assign(object.userData, def.extras);
      if (def.matrix) {
        object.matrix.fromArray(def.matrix).decompose(object.position, object.quaternion, object.scale);
      } else {
        if (def.translation) object.position.fromArray(def.translation);
        if (def.rotation) object.quaternion.set(...def.rotation);
        if (def.scale) object.scale.fromArray(def.scale);
      }
      for (const child of def.children ?? []) object.add(build(child));
      return object;
    }
    for (const root of info.nodes) scene.add(build(root));
    const bufferView = (index: number) => binary.view(index).slice().buffer;
    for (const extension of this.extensions)
      await extension.afterRoot({ scene, json, bufferView, associations, path });
    return { scene, materials: mats };
  }
}
