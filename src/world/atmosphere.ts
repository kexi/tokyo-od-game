import { type Fog, Vector3, Vector4 } from "../gpu";
import type { Node } from "../gpu";
import {
  abs,
  cameraPosition,
  dot,
  exp,
  float,
  fog,
  inverseSqrt,
  length,
  max,
  output,
  positionWorld,
  rangeFogFactor,
  reference,
  renderGroup,
  select,
  smoothstep,
  uniform,
  vec3,
} from "../gpu/shader";
import { HAZE_G, RAYLEIGH } from "./airModel";

/**
 * Depth fog as the air does it, for every material with `fog` on (the scene's fogNode): the light of
 * a surface dies out along the view ray and the air's own light takes its place, by the medium of
 * airModel.ts (molecules and haze), the one the sky is drawn from (skyView.ts).
 * - Extinction follows Beer–Lambert, 1 − exp(−τ), for each colour: blue goes first, so a far
 *   dark wall turns blue before it turns pale, and a far lamp or a white wall turns warm.
 * - The haze thins with height (exp(−h/H)): τ is integrated along the ray, so the tops of towers
 *   stand out of the haze that swallows the streets at the same distance.
 * - The haze comes from the meteorological visibility V (Koschmieder: V = 3.912 / σ₀, the distance at
 *   which a black object's contrast falls to 2%).
 * - The air's light is airModel.ts airlight: sunlight scattered once by the molecules and by the haze
 *   (each by its phase function: bright and sun-coloured towards the sun), and everything scattered
 *   more than once, the same from all sides. Environment.update sets the three every frame, with
 *   the night's city glow and the rain in the last.
 * - It is a radiance like the lit surfaces' (the water reflects it as its horizon). Node materials mix
 *   the fog in linear light and the frame is tone-mapped once at the end (render/frame.ts), so
 *   the haze is tone-mapped exactly as the surface it veils.
 * - A light much brighter than the haze around it keeps LIGHT_FLOOR of its radiance however far it
 *   is (lightsThrough): a floodlit tower in the rain at night, a lamp across the bay.
 * The old linear ramp (fogNear → fogFar) stays as a floor at the edge of the drawn world (the far
 * ground's reach, farGround.ts), so its end never shows. It used to sit at 2–4 km, the end of the
 * streamed tiles, where it painted the city fog-coloured in front of the far towers and their feet
 * vanished into it: the towers seemed to float.
 *
 * Why not three's FogExp2: exp(−(ρd)²) is not how light is attenuated (it keeps the near field too
 * clean and then closes abruptly) and it has no height or sun. Why not a post-process depth pass:
 * it would need a depth texture of the whole frame and could not tell sky from far geometry; doing
 * it per material costs a few ALU ops in shaders that already compute fog.
 *
 * The parameters are shared vectors: Environment.update writes their fields every frame, and the
 * uniforms below read them by reference (render group: uploaded once per render call).
 */
export const ATMOSPHERE = {
  /** x: unused; y: the haze's scale height H (m); z: ground height (m); w: unused. */
  fogAtmo: new Vector4(0, 1200, 0, 1),
  /** The haze's extinction at the ground (1/m) for red, green and blue. */
  fogHaze: new Vector3(1, 1, 1).multiplyScalar(3.912 / 25000),
  /** Unit vector to the sun. */
  fogSun: new Vector3(0, 1, 0),
  /** The air's own light (radiance), airModel.ts Airlight: by the molecules, times rayleighPhase… */
  fogMolecules: new Vector3(),
  /** …by the haze, times hazePhase… */
  fogHazeLight: new Vector3(),
  /** …and from all around alike: scattered again and again, the city's glow, the rain's grey. */
  fogAround: new Vector3(),
};

/** The fog's shared parameters as TSL uniforms (the sky's horizon haze reads them too). */
export const FOG_UNIFORMS = {
  atmo: uniform(ATMOSPHERE.fogAtmo).setGroup(renderGroup),
  haze: uniform(ATMOSPHERE.fogHaze).setGroup(renderGroup),
  sun: uniform(ATMOSPHERE.fogSun).setGroup(renderGroup),
  molecules: uniform(ATMOSPHERE.fogMolecules).setGroup(renderGroup),
  hazeLight: uniform(ATMOSPHERE.fogHazeLight).setGroup(renderGroup),
  around: uniform(ATMOSPHERE.fogAround).setGroup(renderGroup),
};

/**
 * Share of a light's own radiance that shows through any depth of haze, and the brightness (relative
 * to the haze's) from which a light starts to keep it and keeps it fully. Why: Koschmieder's
 * visibility is the distance at which a black object's contrast falls to 2 %; lights are seen much
 * farther (Allard's law: at night a lamp is seen many times the visibility away), because their
 * luminance is thousands of times the airlight's. The frame's lights are only some ten times the
 * night haze (a floodlit tower ~1.3, the rainy night's haze ~0.11), so Beer–Lambert alone put out
 * the lit Tokyo Tower 8 km off in the rain (transmission 6·10⁻⁴); the floor keeps it a faint
 * lit outline there, while dark walls at the same distance go into the haze.
 */
export const LIGHT_FLOOR = 0.04;
export const PIERCE_FROM = 2;
export const PIERCE_FULL = 8;

const smooth = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * How much of the haze's colour covers a surface (the fog factor, 0–1), for an optical depth τ, the
 * linear floor's factor and the surface's brightness relative to the haze's (the shader's curve).
 */
export function hazeCover(tau: number, floorFactor: number, brightness: number): number {
  const lightsThrough = smooth(brightness, PIERCE_FROM, PIERCE_FULL);
  const veil = (1 - Math.exp(-tau)) * (1 - LIGHT_FLOOR * lightsThrough);
  return Math.max(veil, floorFactor);
}

/** Koschmieder's optical depth at the visibility: a black object's contrast falls to 2 % (−ln 0.02). */
export const VISIBILITY_DEPTH = 3.912;
/** The least visibility (m) the haze is drawn for. */
export const LEAST_VISIBILITY = 50;

/** Below this rise over the scale height a ray counts as level: opticalDepth takes the series there. */
export const LEVEL_RISE = 0.001;

/** Koschmieder: extinction coefficient (1/m) for a meteorological visibility (m). */
export const extinctionFor = (visibility: number) =>
  VISIBILITY_DEPTH / Math.max(LEAST_VISIBILITY, visibility);

/** The air's own light towards the eye from a view direction (unit vector): airModel.ts airlight. */
export function hazeTint(direction: Node<"vec3">): Node<"vec3"> {
  const u = FOG_UNIFORMS;
  const c = dot(direction, u.sun);
  const byMolecules = c
    .mul(c)
    .add(1)
    .mul(3 / (16 * Math.PI));
  const g2 = HAZE_G * HAZE_G;
  // Henyey–Greenstein: 1 / x^1.5 as inverseSqrt(x) / x.
  const x = float(1 + g2).sub(c.mul(2 * HAZE_G));
  const byHaze = inverseSqrt(x)
    .div(x)
    .mul((1 - g2) / (4 * Math.PI));
  return u.molecules.mul(byMolecules).add(u.hazeLight.mul(byHaze)).add(u.around);
}

/** A reference uploaded once per render call, as three's own scene fog does (ReferenceNode has
 * setGroup; its typings do not list it). */
function perRender(node: unknown): Node {
  return (node as { setGroup(group: typeof renderGroup): Node }).setGroup(renderGroup);
}

/**
 * Optical depth, by colour, from the eye (height h₀) along `ray` (of length `dist`, rising by Δh):
 * the haze's σ₀·exp(−h/H), τ = σ₀ · d · exp(−h₀/H) · (1 − exp(−Δh/H)) / (Δh/H), and the molecules',
 * whose 8 km scale height is level over anything drawn. Near level rays take the series (the
 * quotient is 0/0 there; select keeps it out of the result).
 */
function opticalDepth(ray: Node<"vec3">, dist: Node<"float">): Node<"vec3"> {
  const u = FOG_UNIFORMS;
  const k = ray.y.div(u.atmo.y);
  const rise = select(
    abs(k).greaterThan(LEVEL_RISE),
    float(1).sub(exp(k.negate())).div(k),
    float(1).sub(k.mul(0.5)),
  );
  const base = exp(max(cameraPosition.y.sub(u.atmo.z), 0).negate().div(u.atmo.y));
  const molecules = vec3(RAYLEIGH.r, RAYLEIGH.g, RAYLEIGH.b);
  return u.haze.mul(base.mul(rise)).add(molecules).mul(dist);
}

/**
 * Share of a bright light's radiance that reaches the eye from a point `ray` away: 1 − hazeCover of a
 * light at PIERCE_FULL or more without the linear floor (23 km and beyond, past all that uses it), for what is added onto the picture (farLights.ts). Why not the fog
 * node there: it mixes the haze's own colour in, which an additive quad would lay over the picture a
 * second time.
 */
export function lightThrough(ray: Node<"vec3">): Node<"float"> {
  const veil = float(1).sub(exp(opticalDepth(ray, length(ray)).y.negate()));
  return float(1).sub(veil.mul(1 - LIGHT_FLOOR));
}

/**
 * The scene's fog node (scene.fogNode) for a three Fog whose near and far the environment sets: the
 * linear ramp is the floor, the air's optical depth the rest.
 */
export function atmosphereFog(sceneFog: Fog): Node<"vec4"> {
  const near = perRender(reference("near", "float", sceneFog)) as Node<"float">;
  const far = perRender(reference("far", "float", sceneFog)) as Node<"float">;
  const floorFactor = rangeFogFactor(near, far);
  const ray = positionWorld.sub(cameraPosition);
  const dist = length(ray);
  const tau = opticalDepth(ray, dist);
  const tint = hazeTint(ray.div(max(dist, 1e-3)));
  // How: `output` is the surface's colour (NodeMaterial.setupFog assigns it before the fog node).
  const luma = vec3(0.2126, 0.7152, 0.0722);
  const brightness = dot(output.rgb, luma).div(max(dot(tint, luma), 1e-4));
  const lightsThrough = smoothstep(PIERCE_FROM, PIERCE_FULL, brightness);
  const veil = vec3(1).sub(exp(tau.negate())).mul(lightsThrough.mul(-LIGHT_FLOOR).add(1));
  return fog(tint, max(veil, floorFactor));
}
