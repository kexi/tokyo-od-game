import {
  ClampToEdgeWrapping,
  Data3DTexture,
  DataUtils,
  FloatType,
  HalfFloatType,
  LinearFilter,
  RGBAFormat,
} from "three";
import { LUTCubeLoader } from "three/addons/loaders/LUTCubeLoader.js";
import { lut3D } from "three/addons/tsl/display/Lut3DNode.js";
import type { Node } from "three/webgpu";
import { Fn, If, texture3D, uniform, vec4 } from "three/tsl";
import lutUrl from "../../assets/grade/street.cube?url";
import { warn } from "../log";
import { TONE_MAP, TONE_MAPS } from "./toneMap";

/**
 * The grade: a colour table (assets/grade/street.cube, drawn by src/render/gradeLook.ts) looked up with
 * the finished display colour, after the tone map and the sRGB encoding. One texture tap per pixel in
 * the output pass the frame has anyway. At strength 0 (a tone map without a grade, as under 画質 色調整
 * off; the table not loaded) the colour passes untouched and the tap is skipped.
 */

const SIZE = 17;

/** `?grade=0…1` scales the grade (to compare), whatever the tone map. */
function askedStrength(): number | null {
  const raw = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("grade");
  const value = raw === null || raw === "" ? Number.NaN : Number(raw);
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : null;
}

// Exported for the tests. Half floats: 8 bits would round the table before the 8-bit canvas rounds again, and a 32-bit float
// texture is not filterable everywhere.
export const table = new Data3DTexture(new Uint16Array(SIZE ** 3 * 4), SIZE, SIZE, SIZE);
table.format = RGBAFormat;
table.type = HalfFloatType;
table.magFilter = LinearFilter;
table.minFilter = LinearFilter;
table.wrapS = ClampToEdgeWrapping;
table.wrapT = ClampToEdgeWrapping;
table.wrapR = ClampToEdgeWrapping;
// Uploaded empty from the start: for a texture that has never been marked, three binds a 2D stand-in,
// which the 3D binding refuses, and the whole output pass draws black (seen with the table not loaded).
table.needsUpdate = true;
const strength = uniform(0);
const full = askedStrength() ?? TONE_MAPS[TONE_MAP].grade;

/** Fetch the table (once, as the renderer starts). The picture is ungraded until it is in. */
export async function loadGrade(): Promise<void> {
  const hasGrade = full > 0;
  if (!hasGrade) return;
  try {
    const cube = await new LUTCubeLoader().setType(FloatType).loadAsync(lutUrl);
    if (cube.size !== SIZE) throw new Error(`the table is ${cube.size} a side, not ${SIZE}`);
    const from = cube.texture3D.image.data as Float32Array;
    (table.image.data as Uint16Array).set(Array.from(from, (x) => DataUtils.toHalfFloat(x)));
    table.needsUpdate = true;
    strength.value = full;
  } catch (error) {
    warn("grade_lut_failed", { error: String(error) });
  }
}

/** The graded colour of a finished display colour (sRGB-encoded), opaque. */
export function graded(shown: Node<"vec4">): Node<"vec4"> {
  return Fn(() => {
    const colour = vec4(shown.rgb, 1).toVar();
    If(strength.greaterThan(0), () => {
      colour.assign(lut3D(colour, texture3D(table), SIZE, strength));
    });
    return colour;
  })() as Node<"vec4">;
}
