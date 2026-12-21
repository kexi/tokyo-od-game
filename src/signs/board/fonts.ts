import type { Colour, Measure, SignName } from "./boxes";
import { romanHeight } from "./letters";

/**
 * The board fonts as CSS font strings, and the widths of names measured with them. Noto Sans JP,
 * M PLUS 1 and Overpass are subset by scripts/textures/guide_fonts.py and loaded by
 * src/world/guideArt.ts under these family names; the system's gothic stands in until they load.
 */
export const JP = `GuideJP, "Hiragino Sans", "Noto Sans JP", "Yu Gothic", sans-serif`;
/**
 * The 日本字 of the 都市高速's green boards: M PLUS 1, an open (OFL) gothic of even, square-cut
 * strokes, for the look of the old expressway lettering (「公団ゴシック」). The one font made after
 * those letters (GD-高速道路ゴシックJA) may not be bundled without the author's leave, so this is a
 * look-alike, not that lettering. A character M PLUS 1 lacks falls through to GuideJP.
 */
export const XW = `GuideXW, ${JP}`;
export const LATIN = `GuideLatin, "Helvetica Neue", Arial, sans-serif`;
/** Overpass's capital height is 0.70 em: the font size that makes capitals a given height. */
export const LATIN_CAP = 0.7;
/** px per cm the layout measures at (the widths are then divided back to cm). */
export const MEASURE_K = 4;

/** Which 日本字 a text uses: the ordinary boards' (`jp`) or the 都市高速's (`xw`). */
export type JpFace = "jp" | "xw";
export type TextFont = JpFace | "latin";
/** The 日本字 for a board's field: green boards are the 都市高速's. */
export const faceOf = (field: Colour): JpFace => (field === "green" ? "xw" : "jp");

export const jpFont = (cm: number, k: number, face: JpFace = "jp") =>
  `700 ${Math.round(cm * k)}px ${face === "xw" ? XW : JP}`;
export const latinFont = (cm: number, k: number) => `700 ${Math.round((cm / LATIN_CAP) * k)}px ${LATIN}`;

/** Two-character names are spaced out as on the real boards (「上 馬」「大 森」, 図 016). */
export const spacedName = (n: SignName) =>
  n.ja.length === 2 && !n.expressway ? `${n.ja[0]} ${n.ja[1]}` : n.ja;

/** 漢字, a gap, the English line: the height of a name block in letter heights. */
const NAME_BLOCK = 1.75;
export const NAME_H = (h: number) => NAME_BLOCK * h;

/** Width (cm) of a name block: the wider of its Japanese and its English (half height). */
export function nameWidth(measure: Measure, n: SignName, h: number, face: JpFace = "jp"): number {
  const k = MEASURE_K;
  const jp = measure(jpFont(h, k, face), spacedName(n)) / k;
  const en = n.en ? measure(latinFont(romanHeight(h), k), n.en) / k : 0;
  return Math.max(jp, en) + (n.expressway ? 0.5 * h : 0);
}

/** Width (cm) of a text in one of the fonts at a height. */
export function textWidth(measure: Measure, font: TextFont, cm: number, text: string): number {
  const k = MEASURE_K;
  return measure(textFont(font, cm, k), text) / k;
}

/** The CSS font of a text in one of the fonts at a height (cm) and scale (px per cm). */
export const textFont = (font: TextFont, cm: number, k: number) =>
  font === "latin" ? latinFont(cm, k) : jpFont(cm, k, font);
