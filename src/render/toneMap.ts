import { ACESFilmicToneMapping, AgXToneMapping, NeutralToneMapping, type ToneMapping } from "../gpu";
import { GRAPHICS } from "../device";
import type { GraphicsSettings } from "../graphics";

/**
 * The curve that takes the frame's radiance to the screen (knowledge/tone-mapping.md):
 * - `aces`: three's ACES fit, what the game was first lit for. Contrasty; bright orange turns yellow.
 * - `agx`: AgX, softer in the highlights and steady in hue. Flat on its own: a grade follows it
 *   (render/grade.ts).
 * - `neutral`: Khronos PBR Neutral, true to the materials' colours up to 0.76 and then a hard
 *   shoulder. For comparison.
 */
export type ToneMapId = "aces" | "agx" | "neutral";

export type ToneMapSpec = {
  three: ToneMapping;
  /**
   * What the scene's exposure (skyLight.ts) is multiplied by, so that an 18 % grey shows as ACES shows
   * it (display 128): the lights are balanced once, for every curve. AgX gives the same grey with no gain.
   */
  gain: number;
  /** The strength of the grade (render/grade.ts) after it. The table is drawn for AgX's flat picture. */
  grade: number;
};

export const TONE_MAPS: Readonly<Record<ToneMapId, ToneMapSpec>> = {
  aces: { three: ACESFilmicToneMapping, gain: 1, grade: 0 },
  agx: { three: AgXToneMapping, gain: 1, grade: 1 },
  neutral: { three: NeutralToneMapping, gain: 1.41, grade: 0 },
};

/**
 * The tone map for 画質 › 色調整: on, AgX and its grade; off (低, a phone), ACES as the game had it.
 * Why not AgX without the grade for off: on its own it is flat and grey (shadows lifted, whites held
 * at 202 where ACES shows 227), worse than what those players had.
 */
export const toneMapFor = (grading: GraphicsSettings["grading"]): ToneMapId =>
  grading === "on" ? "agx" : "aces";

/** `?tonemap=aces|agx|neutral` (to compare), over the setting; null for anything else. */
export function readToneMap(search: string): ToneMapId | null {
  const asked = new URLSearchParams(search).get("tonemap") ?? "";
  return Object.hasOwn(TONE_MAPS, asked) ? (asked as ToneMapId) : null;
}

/**
 * This page's tone map. Why fixed for the page and not a live switch: the lamps' materials carry its
 * inverse in their shaders (render/untonemapped.ts), so changing it would rebuild every pipeline.
 */
export const TONE_MAP: ToneMapId =
  (typeof location === "undefined" ? null : readToneMap(location.search)) ??
  toneMapFor(GRAPHICS.settings.grading);

/**
 * The exposure of the scene without the tone map's own gain: what a threshold on the light in the
 * scene is measured in (the bloom's, the flare's), so the same lights spill under every tone map
 * (but for the lamps drawn through the inverse, whose radiance is the tone map's: world/bloom.ts).
 */
export function sceneExposure(renderer: { toneMappingExposure: number }): number {
  return renderer.toneMappingExposure / TONE_MAPS[TONE_MAP].gain;
}
