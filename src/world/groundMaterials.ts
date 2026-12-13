import { RepeatWrapping, SRGBColorSpace, Texture, TextureLoader } from "three";
import { clamp, float, length, max, mix, positionView, positionWorld, smoothstep, texture } from "three/tsl";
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
 * Which material: the weights below. Today from the photo alone (green on the photo is planted
 * ground); a land-use mask per chunk takes over where it has data (the next step, knowledge/
 * ground-materials.md). What is left is paving: the concrete of the lots between Tokyo's buildings.
 */

/** Every tile is 4 m (scripts/textures/ground_textures.py, asphalt_textures.py), laid in world XZ. */
const TILE_M = 4;
/** Distances (m from the camera) over which the materials give way to the photo. */
export const GROUND_NEAR_M = 80;
export const GROUND_FAR_M = 520;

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

/** Shares of the ground that are not paving, each 0–1, applied in this order (later on top). */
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

/** The weights where nothing better is known: lawn where the photo is green, paving elsewhere. */
export function photoWeights(photo: Node<"vec3">): GroundWeights {
  return { asphalt: float(0), gravel: float(0), soil: float(0), grass: photoGreen(photo) };
}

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
  let ground: Node<"vec3"> = sample(t.paving);
  ground = mix(ground, sample(t.asphalt), clamp(weights.asphalt, 0, 1));
  ground = mix(ground, sample(t.gravel), clamp(weights.gravel, 0, 1));
  ground = mix(ground, sample(t.soil), clamp(weights.soil, 0, 1));
  ground = mix(ground, grass, clamp(weights.grass, 0, 1));
  const macro = valueNoise(positionWorld.xz.mul(0.025))
    .mul(0.6)
    .add(valueNoise(positionWorld.xz.mul(0.004).add(11)).mul(0.4))
    .sub(0.5)
    .mul(0.18)
    .add(1);
  const near = smoothstep(GROUND_FAR_M, GROUND_NEAR_M, length(positionView));
  return mix(photo, ground.mul(macro), near);
}
