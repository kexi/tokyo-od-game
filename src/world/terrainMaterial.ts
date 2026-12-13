import { context, materialColor, materialReference, uv, vec2, vec3, vec4 } from "three/tsl";
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace, type Texture } from "three";
import { MeshStandardNodeMaterial, type Node } from "three/webgpu";
import { groundColour, photoWeights } from "./groundMaterials";

/**
 * The map a chunk draws with until its photo arrives: one white texel, which times the grey colour
 * draws the grey ground as before. How it keeps the program: three (0.186) keys it by whether there
 * is a map, its mapping and, on WebGPU, its filters and wraps, not by which texture it is
 * (RenderObject.getMaterialCacheKey). The colour space is baked into the sampling code without being
 * in that key, so the texel is sRGB like the photo: another one would leave the photo decoded as the
 * texel. Filters, mipmaps and flipY are set as Terrain.loadImagery's CanvasTexture has them too.
 */
const WHITE_MAP = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
WHITE_MAP.magFilter = LinearFilter;
WHITE_MAP.minFilter = LinearMipmapLinearFilter;
WHITE_MAP.generateMipmaps = true;
WHITE_MAP.flipY = true;
WHITE_MAP.colorSpace = SRGBColorSpace;
WHITE_MAP.needsUpdate = true;

// Texture references yield vec4 samples; the upstream raw-reference declaration lacks TSL chaining.
const waterSample = materialReference("terrainWaterMap", "texture") as unknown as Node<"vec4">;
const waterMask = context(waterSample, {
  getUV: () => vec2(uv().x, uv().y.oneMinus()),
}).r.lessThanEqual(0.5);

/**
 * Share shader code while the material reference keeps each chunk's current mask separate.
 * How: three's materialReference reads `terrainWaterMap` from the material being drawn (each render
 * object's own binding), as three's own `map` does. The premise: terrain chunks cast no shadow. In a
 * shadow pass the material drawn is three's shadow material, which has no `terrainWaterMap`, so the
 * mask would break there without a word; a chunk that casts shadows needs a maskShadowNode made with
 * a reference bound to its own material (as Renderer._getShadowNodes does for `map`).
 */
export function bindTerrainMask(material: MeshStandardNodeMaterial, mask: Texture): void {
  // A per-chunk TextureNode in maskNode would give identical shaders different cache keys.
  // Why not keep the chunk's TextureNode and only swap its value: the first build already keyed
  // each chunk's program by its own node, so every chunk would still compile once.
  Object.assign(material, { terrainWaterMap: mask });
  material.maskNode = waterMask;
}

let groundNode: Node<"vec4"> | null = null;
/**
 * The colour every chunk draws with: the ground materials near the camera, the photo (three's
 * colour times map, so the grey before it comes) far away (groundMaterials.ts).
 * Why one node for every chunk: as with the water mask, a node per chunk would give each chunk its
 * own program key; the photo is read through the material's own `map`, which varies by value only.
 */
function terrainColour(): Node<"vec4"> {
  const photo = vec3(materialColor as unknown as Node<"vec3">);
  groundNode ??= vec4(groundColour(photo, photoWeights(photo)), 1);
  return groundNode;
}

/**
 * A new chunk's material: the grey ground of before, already built as the photo's program (the white
 * map and the shared water mask, here the dry texel), so the photo only changes values.
 * Why not start without a map and mask and set needsUpdate when the photo comes (as before): that
 * changes the program's key, and three builds the new program synchronously inside the frame that
 * first draws the chunk with its photo.
 */
export function createTerrainMaterial(dry: Texture): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial({
    color: 0x8a8f86,
    roughness: 0.97,
    metalness: 0,
    map: WHITE_MAP,
  });
  material.colorNode = terrainColour();
  bindTerrainMask(material, dry);
  return material;
}

/**
 * The chunk's photo (first, sharper, coarser or another style) and its water mask: values only, the
 * material's version is not raised. Why not needsUpdate: nothing the program is keyed by changes.
 */
export function setTerrainImagery(material: MeshStandardNodeMaterial, photo: Texture, mask: Texture): void {
  disposeTerrainImagery(material);
  material.map = photo;
  material.color.set(0xffffff);
  bindTerrainMask(material, mask);
}

/** Lets go of the chunk's own photo; the shared white texel stays. */
export function disposeTerrainImagery(material: MeshStandardNodeMaterial): void {
  // Why not material.map?.dispose(): the single white texel belongs to every still-loading chunk,
  // not the retiring one; disposing it would drop its GPU copy under the chunks still drawing it.
  const map = material.map;
  const ownsMap = map !== null && map !== WHITE_MAP;
  if (ownsMap) map.dispose();
}
