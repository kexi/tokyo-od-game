import type { Material, MeshStandardMaterial } from "../gpu";
import { clamp, exp, materialColor, max, mix, texture, uniform, vec3 } from "../gpu/shader";

/** Road dust in the light it is seen in (linear). */
const DUST = [0.23, 0.2, 0.16] as const;

/**
 * How dirty the cars on the street are (1 = as the picture is painted): one is washed every week, one is
 * driven past a building site. A few steps and not a number for each car, so that cars of one colour
 * still share their material (draw-call budget).
 */
export const CAR_DIRT = [0.35, 0.75, 1.25] as const;

/**
 * Lets the paint's picture (scripts/textures/vehicle_wear.py) dirty a car by its own amount.
 * The picture is a multiplier, brown where road film lies. Multiplied alone (as the macOS app does) film
 * can only darken, and a black car would look clean: here the film also covers the paint with dust.
 */
export function dirtyPaint(m: MeshStandardMaterial, amount: number): void {
  if (!m.map) return;
  const picture = texture(m.map).rgb;
  const clean = materialColor.rgb.div(max(picture, vec3(0.01, 0.01, 0.01)));
  const much = uniform(amount);
  // Thin film shows at once, thick film never hides the colour whole: 1 − e^−x, not a straight line cut off.
  const film = exp(picture.r.sub(picture.b).mul(-4).mul(much)).oneMinus().mul(0.8);
  m.colorNode = mix(clean.mul(mix(vec3(1, 1, 1), picture, clamp(much, 0, 1))), vec3(...DUST), film);
}

/**
 * A vehicle's own surfaces reflect the sky alone; its windows also the street (world/streetMirror.ts).
 * Why: the mirror reads which way a surface faces from the picture's depth, and on a rounded body
 * neighbouring pixels then reflect to quite different places. On the Mac (2026-12-24) the sides of cars
 * were mottled white and blue by day and blocky on a rainy night.
 */
export function bodyMirrorsSky(m: Material): void {
  m.mirrorsStreet = m.name.startsWith("Glass");
}
