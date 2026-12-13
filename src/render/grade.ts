import {
  ClampToEdgeWrapping,
  Data3DTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  RGBAFormat,
} from "../gpu";
import type { Node } from "../gpu";
import { mix, texture3D, uniform, vec4 } from "../gpu/shader";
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
// Uploaded empty from the start, so the output pass always has a 3D texture to bind.
table.needsUpdate = true;
const strength = uniform(0);
const full = askedStrength() ?? TONE_MAPS[TONE_MAP].grade;

/** Fetch the table (once, as the renderer starts). The picture is ungraded until it is in. */
export async function loadGrade(): Promise<void> {
  const hasGrade = full > 0;
  if (!hasGrade) return;
  try {
    const response = await fetch(lutUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const rgb = parseCube(await response.text());
    const data = table.image.data as Uint16Array;
    for (let i = 0; i < SIZE ** 3; i++) {
      for (let c = 0; c < 3; c++) data[i * 4 + c] = DataUtils.toHalfFloat(rgb[i * 3 + c]!);
      data[i * 4 + 3] = DataUtils.toHalfFloat(1);
    }
    table.needsUpdate = true;
    strength.value = full;
  } catch (error) {
    warn("grade_lut_failed", { error: String(error) });
  }
}

/**
 * The rows of an Adobe .cube table (red fastest, then green, then blue: the texture's x, y and z), checked to be
 * SIZE a side. Exported for the tests.
 */
export function parseCube(text: string): Float32Array {
  let size = 0;
  const rows: number[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const words = trimmed.split(/\s+/);
    if (words[0] === "LUT_3D_SIZE") size = Number(words[1]);
    else if (/^[-\d.]/.test(words[0]!)) rows.push(Number(words[0]), Number(words[1]), Number(words[2]));
  }
  if (size !== SIZE) throw new Error(`the table is ${size} a side, not ${SIZE}`);
  if (rows.length !== SIZE ** 3 * 3)
    throw new Error(`the table has ${rows.length / 3} rows, not ${SIZE ** 3}`);
  return Float32Array.from(rows);
}

/** The graded colour of a finished display colour (sRGB-encoded), opaque. */
export function graded(shown: Node<"vec4">): Node<"vec4"> {
  // Texel centres: 0 sits on the first texel's middle and 1 on the last one's.
  const at = shown.rgb
    .saturate()
    .mul((SIZE - 1) / SIZE)
    .add(0.5 / SIZE);
  const looked = texture3D(table, at).rgb;
  return vec4(mix(shown.rgb, looked, strength), 1) as Node<"vec4">;
}
