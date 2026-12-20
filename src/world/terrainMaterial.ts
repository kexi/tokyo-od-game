import {
  clamp,
  context,
  Fn,
  materialColor,
  materialReference,
  normalWorld,
  property,
  uv,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  SRGBColorSpace,
  type Texture,
} from "../gpu";
import { MeshStandardNodeMaterial, type Node } from "../gpu";
import { groundColour, groundWeights, type GroundWeights } from "./groundMaterials";
import { groundNightLuxNode, lampSpill } from "./nightSpill";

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

/**
 * No land-use area over the chunk: one empty RGBA texel (landuseData.ts), filtered like the masks
 * that replace it so the program stays the same (three keys WebGPU programs by the sampler).
 */
const NO_LANDUSE = new DataTexture(new Uint8Array(4), 1, 1, RGBAFormat);
NO_LANDUSE.magFilter = LinearFilter;
NO_LANDUSE.minFilter = LinearFilter;
NO_LANDUSE.needsUpdate = true;

/** A chunk's land-use mask (landuseData.ts landuseMask, rows north first) as its texture. */
export function landuseTexture(data: Uint8Array, size: number): DataTexture {
  const t = new DataTexture(data, size, size, RGBAFormat);
  t.magFilter = LinearFilter;
  t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

// Read per chunk through the material, as the water mask (one program for every chunk).
const landuseSample = materialReference("terrainGroundMap", "texture") as unknown as Node<"vec4">;
const landuseMask = context(landuseSample, { getUV: () => vec2(uv().x, uv().y.oneMinus()) });

/** Gives the chunk its land-use mask (or none, with null); the chunk's old mask is let go. */
export function bindTerrainLanduse(material: MeshStandardNodeMaterial, mask: DataTexture | null): void {
  const current = (material as MeshStandardNodeMaterial & { terrainGroundMap?: DataTexture })
    .terrainGroundMap;
  const ownsCurrent = current !== undefined && current !== NO_LANDUSE && current !== mask;
  if (ownsCurrent) current.dispose();
  Object.assign(material, { terrainGroundMap: mask ?? NO_LANDUSE });
}

/** The ground's hard-surface share (paving and asphalt), set by the colour stage for the lamps' light. */
const terrainHard = property("float", "terrainHard");

/**
 * Paving and asphalt: what groundColour leaves to the paving plus the car parks' asphalt, i.e. not
 * lawn, soil or gravel. The built-up ground of nightSpill.ts groundSpillLux.
 */
function hardShare(weights: GroundWeights): Node<"float"> {
  const soft = clamp(weights.gravel, 0, 1)
    .add(clamp(weights.soil, 0, 1))
    .add(clamp(weights.grass, 0, 1));
  return clamp(soft.oneMinus(), 0, 1);
}

let groundNode: Node<"vec4"> | null = null;
/**
 * The colour every chunk draws with: the ground materials near the camera, the photo (three's
 * colour times map, so the grey before it comes) far away (groundMaterials.ts). It also leaves the
 * hard-surface share for the lamps' light (terrainNight).
 * Why one node for every chunk: as with the water mask, a node per chunk would give each chunk its
 * own program key; the photo is read through the material's own `map`, which varies by value only.
 */
function terrainColour(): Node<"vec4"> {
  groundNode ??= Fn(() => {
    const photo = vec3(materialColor as unknown as Node<"vec3">);
    const weights = groundWeights(photo, landuseMask);
    terrainHard.assign(hardShare(weights));
    return vec4(groundColour(photo, weights), 1);
  })();
  return groundNode;
}

let nightNode: Node<"vec3"> | null = null;
/**
 * The street lamps' light on the ground off the roads (nightSpill.ts): the built-up average on hard
 * ground, a park's on lawn and soil, on up-facing ground only; 0 by day. Every distance: the ground
 * gets no pools near the camera, so the plaza beside a lit carriageway is not black. Round a
 * station, topped up to its plaza's level (stationLight.ts).
 * Why the emission: the terrain has no lighting model of its own, and the lighting declares the
 * albedo (`diffuse`) before the emission, so the colour graph is not built twice.
 */
function terrainNight(): Node<"vec3"> {
  nightNode ??= lampSpill(groundNightLuxNode(terrainHard)).mul(clamp(normalWorld.y, 0, 1));
  return nightNode;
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
  material.emissiveNode = terrainNight();
  bindTerrainLanduse(material, null);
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
