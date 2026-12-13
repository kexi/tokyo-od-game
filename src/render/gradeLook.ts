/**
 * The street's grade: what the colour table after the tone map does to a display colour (sRGB-encoded,
 * 0…1). The one definition; scripts/gradeLut.ts samples it into assets/grade/street.cube
 * (`just make-grade-lut`), and the game only reads the file. Drawn for AgX (knowledge/tone-mapping.md):
 * - AgX shows the same middle grey as ACES with lifted shadows and held-down highlights, a flat picture
 *   meant to be graded. An S-curve on the luma gives the contrast back (black, middle and white stay).
 * - A little more saturation, cooler shadows and warmer highlights.
 * - The statute's lamp colours pass through: the grade fades out as a colour nears full saturation, so
 *   a red, amber or green lens shows the colour it has before the table (tests/grade.test.ts).
 */
export type Rgb = readonly [number, number, number];

export const GRADE_LUT_PATH = "assets/grade/street.cube";
/**
 * Points on each side. Why not 33 (the usual size): a megabyte of text for a difference under one
 * display step; the look is smooth.
 */
export const GRADE_SIZE = 17;

const CONTRAST = 0.5;
const SATURATION = 1.1;
/** Added at the middle of the shadows and of the highlights, sRGB-encoded. */
const SHADOWS: Rgb = [-0.004, 0, 0.01];
const HIGHLIGHTS: Rgb = [0.012, 0.003, -0.01];
/** Saturation ((max − min) / max) from which the grade fades, and where it is gone. */
const KEEP_FROM = 0.7;
const KEEP_FULL = 0.85;
/**
 * Brightness (the brightest channel) from which a saturated colour is kept, and fully. Why not at any
 * brightness: near black the table's neighbours of a grey are all saturated, and the greys between two
 * points took their ungraded value, brighter than the next point's.
 */
const KEEP_BRIGHT = [0.12, 0.35] as const;

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
const smoothstep = (x: number, a: number, b: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The S-curve: down in the shadows, up in the highlights, still at 0, ½ and 1. */
export const gradeContrast = (x: number): number =>
  x - (CONTRAST / (2 * Math.PI)) * Math.sin(2 * Math.PI * x);

export function gradeColour(c: Rgb): [number, number, number] {
  const brightest = Math.max(...c);
  const saturation = brightest > 0 ? (brightest - Math.min(...c)) / brightest : 0;
  const amount =
    1 - smoothstep(saturation, KEEP_FROM, KEEP_FULL) * smoothstep(brightest, KEEP_BRIGHT[0], KEEP_BRIGHT[1]);
  const luma = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const y = gradeContrast(luma);
  // Where the curve darkens, the colour goes down with it: kept as it was, a dusk road turned navy
  // and a night one red-brown.
  const chroma = SATURATION * Math.min(luma > 0 ? y / luma : 1, 1);
  // 0 at black, middle grey and white, so that greys there stay grey.
  const shade = luma < 0.5 ? Math.sin(2 * Math.PI * luma) : 0;
  const light = luma > 0.5 ? -Math.sin(2 * Math.PI * luma) : 0;
  return c.map((x, i) => {
    const graded = y + (x - luma) * chroma + SHADOWS[i] * shade + HIGHLIGHTS[i] * light;
    return clamp01(x + (clamp01(graded) - x) * amount);
  }) as [number, number, number];
}

/** The table as a .cube file: red changes fastest, as the format has it. */
export function gradeCube(): string {
  const n = GRADE_SIZE;
  const at = (i: number) => i / (n - 1);
  const lines = ['TITLE "street"', `LUT_3D_SIZE ${n}`];
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++)
        lines.push(
          gradeColour([at(r), at(g), at(b)])
            .map((x) => x.toFixed(4))
            .join(" "),
        );
  return `${lines.join("\n")}\n`;
}
