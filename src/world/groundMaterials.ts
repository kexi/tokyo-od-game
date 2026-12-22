import type { Texture } from "../gpu";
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
  vec3,
} from "../gpu/shader";
import type { Node } from "../gpu";
import pavingUrl from "../../assets/ground/textures/ground_paving.jpg?url";
import grassUrl from "../../assets/ground/textures/ground_grass.jpg?url";
import soilUrl from "../../assets/ground/textures/ground_soil.jpg?url";
import gravelUrl from "../../assets/ground/textures/ground_gravel.jpg?url";
import asphaltUrl from "../../assets/road/textures/asphalt_albedo.jpg?url";
import { valueNoise } from "../render/shaderMath";
import { groundTile, groundWear, wornGround } from "./groundWear";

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

const tile = (url: string) => groundTile(url, true);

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
 * Planted ground from the photo, 0–1, on values close to the photo's sRGB (√ of the decoded linear
 * colour): green above red ((G − R) / (G + R), the green–red vegetation index, which a blue cast
 * does not move) and not bluer than green ((G − B) / (G + B) above −0.1, which keeps out the bluish
 * shadows of aerial photos, where red is low too).
 * Why not the excess green (2G − R − B) / (R + G + B) of the first version: the GSI photo's tree
 * crowns are a dark blue-green, green barely above red and blue about as high, which it put below
 * its threshold, so most of 日比谷公園 came out as concrete (knowledge/ground-materials.md).
 */
export function photoGreen(photo: Node<"vec3">, isStrict = false): Node<"float"> {
  const c = photo.max(0).sqrt();
  const greenRed = c.g.sub(c.r).div(max(c.g.add(c.r), 0.05));
  const greenBlue = c.g.sub(c.b).div(max(c.g.add(c.b), 0.05));
  // Strict (outside any land-use area): the bluish shadows of houses and their gardens' trees are
  // alike in the photo, and a residential lot read as lawn looked wrong where concrete did not.
  return isStrict
    ? smoothstep(0.04, 0.11, greenRed).mul(smoothstep(-0.04, 0.03, greenBlue))
    : smoothstep(0.01, 0.07, greenRed).mul(smoothstep(-0.1, -0.02, greenBlue));
}

/**
 * The photo's green with a ragged edge: a 1 m value noise pushes the share either way before a
 * steep step, so lawn ends in tufts rather than a blur (the photo is 0.6–2.4 m a pixel, which near
 * the camera spread the green like a stain on the concrete).
 */
function raggedGreen(green: Node<"float">): Node<"float"> {
  const tufts = valueNoise(positionWorld.xz.mul(1.1)).sub(0.5).mul(0.3);
  return smoothstep(0.4, 0.6, green.add(tufts));
}

/**
 * The mask's share made sharper: the mask is 3.9 m a pixel and linearly filtered, which blurred a
 * car park's edge over a few metres; the step leaves about a third of that.
 */
const crisp = (share: Node<"float">) => smoothstep(0.3, 0.7, share);

/**
 * The weights from the chunk's land-use mask (landuseData.ts: R earth, G lawn, B gravel, A paved,
 * landuseClasses.ts) and the photo's green. Inside a class the green is read as that class says:
 * - no area (all 0): green is lawn, the rest concrete paving;
 * - earth (parks, playgrounds, dirt pitches, farms): green is lawn, the rest soil;
 * - gravel (cemeteries, rail yards): green is lawn, the rest gravel;
 * - lawn: lawn whatever the photo shows; paved (car parks): asphalt whatever the photo shows.
 * Outside every area the green is read strictly (photoGreen's isStrict).
 */
export function groundWeights(photo: Node<"vec3">, mask: Node<"vec4">): GroundWeights {
  const m = { earth: crisp(mask.r), lawn: crisp(mask.g), gravel: crisp(mask.b), paved: crisp(mask.a) };
  const unknown = clamp(m.earth.add(m.lawn).add(m.gravel).add(m.paved), 0, 1).oneMinus();
  const green = raggedGreen(photoGreen(photo));
  const strictGreen = raggedGreen(photoGreen(photo, true));
  return {
    asphalt: m.paved,
    gravel: green.oneMinus().mul(m.gravel),
    soil: green.oneMinus().mul(m.earth),
    grass: green.mul(m.earth.add(m.gravel)).add(strictGreen.mul(unknown)).add(m.lawn),
  };
}

const share = (w: Node<"float">) => clamp(w, 0, 1);

/**
 * The ground's colour: the material mix near the camera, the photo far away.
 * Repetition: each tile is drawn with a slow brightness variation (40–250 m value noise), and the
 * lawn and the paving with a second, larger sample of themselves, so the 4 m tile does not read as
 * a grid. Cracks, oil, damp and mended places lie over it by where the ground is (groundWear.ts).
 */
export function groundColour(photo: Node<"vec3">, weights: GroundWeights): Node<"vec3"> {
  const t = groundTiles();
  const uv = positionWorld.xz.div(TILE_M);
  const sample = (tex: Texture) => texture(tex, uv).rgb;
  // Each tile again at 0.23 times (17 m) under itself: the 4 m grid of the joints and tufts fades.
  const twice = (tex: Texture, part: number) =>
    mix(sample(tex), texture(tex, uv.mul(0.23).add(0.37)).rgb, part);
  const grass = twice(t.grass, 0.4);
  const paving = twice(t.paving, 0.2);
  // A weighted sum: the shares add up to 1 with paving taking what the others leave.
  const others = share(weights.asphalt)
    .add(share(weights.gravel))
    .add(share(weights.soil))
    .add(share(weights.grass));
  const wear = groundWear();
  const pavingShare = clamp(others.oneMinus(), 0, 1);
  // Concrete goes green where it stays damp, most of all in old places.
  const moss = smoothstep(0.93, 0.8, wear.tone).mul(wear.age).mul(0.35).mul(pavingShare);
  const ground = paving
    .mul(pavingShare)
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
  // Earth and lawn do not crack, nor does oil stay on them: there only the tone changes.
  const hard = clamp(pavingShare.add(share(weights.asphalt)), 0, 1);
  // Nor are they mended with asphalt: the tile's darkest places are left out.
  const tone = mix(max(wear.tone, 0.86), wear.tone, hard);
  const worn = wornGround(mix(ground, vec3(0.055, 0.075, 0.035), moss).mul(macro), { ...wear, tone }, hard);
  return mix(photo, worn, near);
}
