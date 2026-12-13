import { RepeatWrapping, SRGBColorSpace, Texture, TextureLoader } from "three";
import {
  clamp,
  length,
  max,
  mix,
  positionView,
  positionWorld,
  smoothstep,
  texture,
  uniform,
} from "three/tsl";
import type { Node } from "three/webgpu";
import pavingUrl from "../../assets/ground/textures/ground_paving.jpg?url";
import grassUrl from "../../assets/ground/textures/ground_grass.jpg?url";
import soilUrl from "../../assets/ground/textures/ground_soil.jpg?url";
import gravelUrl from "../../assets/ground/textures/ground_gravel.jpg?url";
import asphaltUrl from "../../assets/road/textures/asphalt_albedo.jpg?url";
import { valueNoise } from "../render/shaderMath";

/**
 * The land off the road: near the camera the terrain draws a ground material (paving, lawn, school
 * dust, gravel, asphalt) instead of the aerial photo, which from the street shows roofs, shadows and
 * cars smeared over the ground. The photo stays as the colour far away, where the materials would
 * all read as one grey and the photo's parks and rivers still help.
 *
 * Which material: the weights below, from the chunk's land-use mask (OSM areas, landuseClasses.ts)
 * and the photo's green. What is left is paving: the concrete of the lots between Tokyo's buildings.
 */

/** Every tile is 4 m (scripts/textures/ground_textures.py, asphalt_textures.py), laid in world XZ. */
const TILE_M = 4;
/** Distances (m from the camera) over which the materials give way to the photo. */
export const GROUND_NEAR_M = 80;
export const GROUND_FAR_M = 520;
/** 1 draws the materials, 0 the photo alone everywhere (main.ts ?ground=photo, for comparing). */
export const groundDetail = uniform(1);

/**
 * Why not load in Node: the tests build terrain materials without a DOM, and TextureLoader needs
 * one; an empty texture keeps the material's shape (and its program key) the same.
 */
function tile(url: string): Texture {
  const isBrowser = typeof document !== "undefined";
  const t = isBrowser ? new TextureLoader().load(url) : new Texture();
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = SRGBColorSpace;
  return t;
}

let tiles: Record<"paving" | "grass" | "soil" | "gravel" | "asphalt", Texture> | null = null;
/** Loaded on the first terrain material, once, and shared by every chunk (one program). */
function groundTiles(): NonNullable<typeof tiles> {
  tiles ??= {
    paving: tile(pavingUrl),
    grass: tile(grassUrl),
    soil: tile(soilUrl),
    gravel: tile(gravelUrl),
    asphalt: tile(asphaltUrl),
  };
  return tiles;
}

/** Shares of the ground that are not paving, each 0–1, adding up to 1 at most (paving is the rest). */
export type GroundWeights = {
  asphalt: Node<"float">;
  gravel: Node<"float">;
  soil: Node<"float">;
  grass: Node<"float">;
};

/**
 * Planted ground from the photo: excess green normalised by brightness ((2G − R − B) / (R + G + B),
 * the usual vegetation index for RGB aerial photos), on values close to the photo's sRGB (√ of the
 * decoded linear colour), so shaded lawns count as much as lit ones.
 * Why the thresholds: grey roofs and paving sit near 0 and the GSI photo's blue cast below it; lawns
 * and tree crowns are 0.1 and more. Trees count as lawn, which is the ground under them.
 */
export function photoGreen(photo: Node<"vec3">): Node<"float"> {
  const c = photo.max(0).sqrt();
  const sum = max(c.r.add(c.g).add(c.b), 0.05);
  const exg = c.g.mul(2).sub(c.r).sub(c.b).div(sum);
  return smoothstep(0.05, 0.14, exg);
}

/**
 * The weights from the chunk's land-use mask (landuseData.ts: R earth, G lawn, B gravel, A paved,
 * landuseClasses.ts) and the photo's green. Inside a class the green is read as that class says:
 * - no area (all 0): green is lawn, the rest concrete paving;
 * - earth (parks, playgrounds, dirt pitches, farms): green is lawn, the rest soil;
 * - gravel (cemeteries, rail yards): green is lawn, the rest gravel;
 * - lawn: lawn whatever the photo shows; paved (car parks): asphalt whatever the photo shows.
 * The mask is linearly filtered, so a boundary blends over a pixel (about 4 m).
 */
export function groundWeights(photo: Node<"vec3">, mask: Node<"vec4">): GroundWeights {
  const green = photoGreen(photo);
  const unknown = clamp(mask.r.add(mask.g).add(mask.b).add(mask.a), 0, 1).oneMinus();
  return {
    asphalt: mask.a,
    gravel: green.oneMinus().mul(mask.b),
    soil: green.oneMinus().mul(mask.r),
    grass: green.mul(unknown.add(mask.r).add(mask.b)).add(mask.g),
  };
}

const share = (w: Node<"float">) => clamp(w, 0, 1);

/**
 * The ground's colour: the material mix near the camera, the photo far away.
 * Repetition: each tile is drawn with a slow brightness variation (40–250 m value noise) and the
 * lawn with a second, larger sample of itself, so the 4 m tile does not read as a grid.
 */
export function groundColour(photo: Node<"vec3">, weights: GroundWeights): Node<"vec3"> {
  const t = groundTiles();
  const uv = positionWorld.xz.div(TILE_M);
  const sample = (tex: Texture) => texture(tex, uv).rgb;
  const grass = mix(sample(t.grass), texture(t.grass, uv.mul(0.23).add(0.37)).rgb, 0.4);
  // A weighted sum: the shares add up to 1 with paving taking what the others leave.
  const others = share(weights.asphalt)
    .add(share(weights.gravel))
    .add(share(weights.soil))
    .add(share(weights.grass));
  const ground = sample(t.paving)
    .mul(clamp(others.oneMinus(), 0, 1))
    .add(sample(t.asphalt).mul(share(weights.asphalt)))
    .add(sample(t.gravel).mul(share(weights.gravel)))
    .add(sample(t.soil).mul(share(weights.soil)))
    .add(grass.mul(share(weights.grass)));
  const macro = valueNoise(positionWorld.xz.mul(0.025))
    .mul(0.6)
    .add(valueNoise(positionWorld.xz.mul(0.004).add(11)).mul(0.4))
    .sub(0.5)
    .mul(0.18)
    .add(1);
  const near = smoothstep(GROUND_FAR_M, GROUND_NEAR_M, length(positionView)).mul(groundDetail);
  return mix(photo, ground.mul(macro), near);
}
