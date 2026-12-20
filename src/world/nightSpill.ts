import { Vector4, type Node } from "../gpu";
import { clamp, diffuseContribution, exp, max, renderGroup, uniform } from "../gpu/shader";
import { plazaLuxNode, stationWallLux, stationWallLuxNode } from "./stationLight";

/**
 * The street lamps' light on what is not a road: the foot of the walls along the streets and the
 * ground beside them (plazas, the pavements PLATEAU leaves as terrain, the port's yards). Only the
 * road surfaces read the lamps' pools (streetLights.ts), so at night the walls were darker than the
 * asphalt and the sky, and the ground off the carriageway black (look-dev of 千葉, 2026-12-19,
 * knowledge/street-lighting-and-wet-roads.md). Real night streets are brightest near the ground.
 *
 * Rules, not lights: an illuminance (lx) for a wall by its height above the ground and for the
 * ground by what it is, times the lamps' light now (`lampLight`). How: one shared uniform and a few
 * instructions a fragment; no light list, no new pass.
 * Why not the pools themselves on walls and ground: the list holds the nearest 8–32 lamps, picked
 * for the road ahead, and walls face away from most of them; an average reads the same at every
 * distance, which is what the eye sees of a lit street once the pools are behind it.
 * Leaf module (no imports from streetLights.ts): the terrain and façade materials and their tests
 * read it without the street lights' physics; tests/nightSpill.test.ts checks these numbers against
 * streetLights.ts FAR_LUX. Round the stations the plazas' light tops it up (stationLight.ts,
 * wallNightLux / groundNightLux).
 */

/**
 * The street lamps' light now, rgb: the LED colour (4,000 K) × scene units per lux × the share of
 * lamps lit (streetLights.ts lampsOn). StreetLights writes it every frame (it is the roads' average
 * light, stFarLight), so it is 0 by day, follows the lamps' photocells at dusk and goes out with
 * `streetLights.enabled = false`.
 * Why not facadeUniforms.uNight: the lamps switch on by their photocells (earlier under rain) and
 * the A/B switch turns them off; the walls and ground should light with them, not with the sky.
 */
export const lampLight = uniform(new Vector4()).setGroup(renderGroup);

/**
 * Vertical illuminance (lx) at the foot of a wall from the street's lamps. **Assumed**: half of a
 * 9 m street's carriageway average (FAR_LUX.street, 12 lx). Cut-off luminaires throw their light
 * down onto the road; a wall 3–5 m behind the kerb catches the edge of the pools and what the road
 * and the pavement reflect, about 0.3–0.6 of the road's horizontal illuminance.
 */
export const WALL_FOOT_LUX = 6;
/**
 * Metres over which the lamps' light on a wall falls by e. **Assumed**: the lamps hang at 10–12 m
 * (streetLights.ts lampSpecFor); above them only the light the street reflects up reaches the wall.
 * exp(−h / 12): 0.43 at 10 m, 0.19 at 20 m.
 */
export const WALL_FALLOFF_M = 12;
/**
 * Extra illuminance (lx) at the foot of a shop front's wall while the shops are open: their show
 * windows light the pavement, the sign band and the storey above. **Assumed**: twice the street's
 * share; a lit 商店街 is the brightest stretch of a night street.
 */
export const SHOP_FOOT_LUX = 12;
/** Metres over which the shops' light falls by e: about a storey (3.5 m) and a little more. */
export const SHOP_FALLOFF_M = 4;

/**
 * Illuminance (lx) on built-up ground: hard surfaces (the paving between buildings, car parks, the
 * port's yards) that the terrain draws rather than PLATEAU. **Assumed**: a little under the paving
 * beside a lit street (streetLights.ts FAR_LUX.paving, 7 lx), as a lot away from the kerb gets less.
 * "Built-up" is decided by the ground's own materials (groundMaterials.ts): paving and asphalt are,
 * lawn, soil and gravel are not, the same "not green" rule as the far ground's city glow
 * (farGround.ts CITY_GLOW). Why not distance to the road network: no per-chunk road mask exists for
 * the terrain, and in the built-up play area every lot is within a block (≈ 50 m) of a lit street.
 */
export const BUILT_GROUND_LUX = 6;
/**
 * Illuminance (lx) on open ground: lawn, soil, gravel (parks, school grounds, cemeteries).
 * **Assumed**: a park's 防犯灯 at the low end of class B (SES E1901, about 1 lx), so a park beside a
 * lit plaza is dark but not a hole.
 */
export const OPEN_GROUND_LUX = 1;

/** Illuminance (lx) on a wall `h` m above its base; `shopsOpen` is the shops' lit share (0–1), 0 for a building without a shop front. */
export function wallSpillLux(h: number, shopsOpen: number): number {
  const height = Math.max(h, 0);
  const street = WALL_FOOT_LUX * Math.exp(-height / WALL_FALLOFF_M);
  const shops = SHOP_FOOT_LUX * Math.exp(-height / SHOP_FALLOFF_M) * clamp01(shopsOpen);
  return street + shops;
}

/** Illuminance (lx) on up-facing ground whose hard-surface share (paving + asphalt) is `hard` (0–1). */
export function groundSpillLux(hard: number): number {
  const share = clamp01(hard);
  return OPEN_GROUND_LUX + (BUILT_GROUND_LUX - OPEN_GROUND_LUX) * share;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * A wall's light with a station's plaza round it (stationLight.ts): the brighter of the street's
 * (wallSpillLux) and the station's ground floor (stationWallLux at the plaza's level `plaza` lx).
 * Why the brighter and not the sum: a shop front facing the plaza is lit by its own windows or the
 * plaza's canopies, not twice; and the sum would take a white shop wall's foot over the night's bloom
 * threshold (tests/nightSpill.test.ts).
 */
export function wallNightLux(h: number, shopsOpen: number, plaza: number): number {
  return Math.max(wallSpillLux(h, shopsOpen), stationWallLux(h, plaza));
}

/** The ground's light with a plaza round it: the street lamps' (groundSpillLux) topped up to the plaza's level `plaza` lx. */
export function groundNightLux(hard: number, plaza: number): number {
  return Math.max(groundSpillLux(hard), plaza);
}

/** wallSpillLux as a node: `h` metres above the base, `shopsOpen` the shops' lit share (0 without a shop front). */
export function wallSpillLuxNode(h: Node<"float">, shopsOpen: Node<"float">): Node<"float"> {
  const height = h.max(0);
  const street = exp(height.div(-WALL_FALLOFF_M)).mul(WALL_FOOT_LUX);
  const shops = exp(height.div(-SHOP_FALLOFF_M))
    .mul(SHOP_FOOT_LUX)
    .mul(clamp(shopsOpen, 0, 1));
  return street.add(shops);
}

/** groundSpillLux as a node. */
export function groundSpillLuxNode(hard: Node<"float">): Node<"float"> {
  return clamp(hard, 0, 1)
    .mul(BUILT_GROUND_LUX - OPEN_GROUND_LUX)
    .add(OPEN_GROUND_LUX);
}

/** wallNightLux as a node, the plaza's level read at the fragment (stationLight.ts plazaLuxNode). */
export function wallNightLuxNode(h: Node<"float">, shopsOpen: Node<"float">): Node<"float"> {
  return max(wallSpillLuxNode(h, shopsOpen), stationWallLuxNode(h, plazaLuxNode()));
}

/** groundNightLux as a node, the plaza's level read at the fragment. */
export function groundNightLuxNode(hard: Node<"float">): Node<"float"> {
  return max(groundSpillLuxNode(hard), plazaLuxNode());
}

/**
 * The diffuse radiance `lux` lx of the lamps' light gives the surface: albedo (the lighting's
 * `diffuse`, so glass and metal take less) / π × the light. Read after the lighting has declared
 * `diffuse` (a lighting model's stages or the emission).
 */
export function lampSpill(lux: Node<"float">): Node<"vec3"> {
  return diffuseContribution.mul(lampLight.xyz).mul(lux.mul(1 / Math.PI));
}
