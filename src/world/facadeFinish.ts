import type { Node } from "../gpu";
import {
  abs,
  dot,
  float,
  floor,
  fract,
  If,
  max,
  min,
  mix,
  mod,
  round,
  select,
  smoothstep,
  step,
  varying,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { FACADE_USE_BITS, S } from "./facadeData";

// The four draws are cladding hue, glass hue, surface polish and blind setting.
// Compute them from the same packed gml:id tint in both passes, on the vertices:
// a hash of the interpolated fraction sparkles on a large oblique triangle.
export const FINISH_DRAWS = [13, 67, 239, 733] as const;
export const PANEL_BAYS = [1, 2, 4] as const;

/** One set of finishes per building. No extra per-vertex data or per-tile material. */
export function facadeFinish(packed: Node<"float">) {
  const style = mod(floor(packed), FACADE_USE_BITS);
  const draw = fract(fract(packed).mul(vec4(...FINISH_DRAWS)));
  const dark = style.equal(S.office_glass);
  const tile = style.equal(S.office_tile);
  // Linear multipliers on the painted textures. A mineral finish can mute the baked orange tiles
  // towards buff limestone, whereas a curtain wall keeps its dark anodised frame.
  const stone = mix(vec3(0.74, 0.91, 1.09), vec3(1.16, 0.97, 0.76), draw.x);
  const shade = mix(0.74, 1.22, draw.z);
  const desaturate = select(tile, draw.w.mul(0.69), draw.w.mul(0.18));
  const wall = varying(vec4(stone.mul(shade), desaturate));
  // The baked blue vision panes need a stronger red channel for neutral and bronze coatings.
  const coat = mix(
    vec3(0.68, 1.05, 1.12),
    select(dark, vec3(1.78, 1.01, 0.6), vec3(1.38, 1.0, 0.76)),
    smoothstep(0.14, 0.9, draw.y),
  );
  const glass = varying(vec4(coat, draw.z));
  // Only the office sheets have matching openings in *every* cell. Moving the other sheets
  // would move the compressor behind its 3D model, or put a factory shutter on an upper floor.
  const office = style.lessThanEqual(S.office_tile);
  const shift = select(office, floor(draw.xy.mul(4)).mul(0.25), vec2(0));
  const [wide, regular, narrow] = PANEL_BAYS;
  const repeat = select(
    draw.z.lessThan(0.34),
    float(wide),
    select(draw.z.lessThan(0.74), float(regular), float(narrow)),
  );
  const pattern = varying(vec4(shift, repeat, draw.w));
  return { wall, glass, pattern };
}

type Finish = ReturnType<typeof facadeFinish>;

/** Apply the same palette to a near texel or to the last mip's mean, using its window coverage. */
export function finishColour(rgb: Node<"vec3">, coverage: Node<"float">, { wall, glass }: Finish) {
  const grey = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  const surface = mix(rgb, vec3(grey), wall.w.mul(coverage.oneMinus()));
  return surface.mul(mix(wall.rgb, glass.rgb, coverage));
}

/** A recessed gasket along the panel edge and a folded return just inside it. All derivatives
 * belong in the caller: this branch skips distant, transparent and non-panelled surfaces. */
export function panelJoints(
  enabled: Node<"bool">,
  cell: Node<"vec2">,
  fw: Node<"vec2">,
  { pattern }: Finish,
  colour: Node<"vec3">,
) {
  const recess = float(0).toVar();
  const pixel = max(fw.x.mul(3.2), fw.y.mul(3.5));
  If(enabled.and(pixel.lessThan(0.13)), () => {
    // 3.2 m bays subdivide into 1, 2 or 4 panels, and share the floor line with the real sill.
    const subdivisions = round(pattern.z);
    const fraction = fract(cell.mul(vec2(subdivisions, 1)));
    const edges = min(fraction, fraction.oneMinus()).mul(vec2(float(3.2).div(subdivisions), 3.5));
    const edge = min(edges.x, edges.y);
    const halfPixel = max(pixel.mul(0.5), 0.001);
    const strip = (width: number) =>
      smoothstep(float(width).sub(halfPixel), halfPixel.add(width), edge).oneMinus();
    const near = smoothstep(0.022, 0.13, pixel).oneMinus();
    const groove = strip(0.012).mul(near);
    const lip = strip(0.033).mul(near).sub(groove);
    // A folded cap over the spandrel. Vary the height independently of the number of panels.
    const band = abs(fraction.y.sub(0.91));
    const width = pattern.w.mul(0.045).add(0.02);
    const cap = smoothstep(width, width.add(max(fw.y, 0.004)), band)
      .oneMinus()
      .mul(near);
    colour.mulAssign(float(1).sub(groove.mul(0.51)).add(lip.mul(0.14)).sub(cap.mul(0.19)));
    recess.assign(groove.mul(0.009).sub(lip.mul(0.002)).sub(cap.mul(0.004)));
  });
  return recess;
}

/** The same slat spacing seen in reflected daylight and in transmitted light at night. */
export function blindSlats(row: Node<"float">, fw: Node<"float">, { pattern }: Finish) {
  const count = mix(31, 53, step(0.56, pattern.w));
  const slat = step(0.5, fract(row.mul(count)))
    .mul(0.25)
    .add(0.75);
  return mix(slat, 0.875, smoothstep(0.2, 0.6, fw.mul(count)));
}

/** The small rental's two roller blinds stop at different heights. The photograph-like
 * shading needs a meeting rail between them, otherwise the open panes make a single black L.
 * Bake these details once before mip generation, in building_textures.py's 128 × 140 units. */
export function detailSashes(
  colour: Uint8ClampedArray,
  mask: Uint8ClampedArray,
  width: number,
  height: number,
) {
  const sx = width / 512;
  const sy = height / 560;
  for (let bay = 0; bay < 4; bay++) {
    const left = (bay * 128 + 19) * sx;
    const right = (bay * 128 + 69) * sx;
    for (let x = Math.ceil(left); x < right; x++) {
      const u = (x + 0.5 - left) / sx;
      const meeting = Math.abs(u - 25);
      const jamb = Math.min(u, 50 - u, meeting);
      const fold = Math.cos(u * 2.3) * 0.07 + Math.cos(u * 0.61) * 0.045;
      for (let y = 0; y < height; y++) {
        const i = 4 * (y * width + x);
        const outside = mask[i] < 128;
        if (outside) continue;
        const v = (((y + 0.5) / sy) % 140) - 33;
        const rail = meeting < 1.25;
        if (rail) {
          const aluminium = meeting > 0.9 ? 62 : u > 25 ? 202 : 126;
          colour[i] = aluminium;
          colour[i + 1] = aluminium + 3;
          colour[i + 2] = aluminium + 5;
          mask[i] = 0;
          continue;
        }
        // Roller fabric and seam over the existing pane. Leave the alpha untouched so
        // the street can still reflect across the covered part and the blind glows at night.
        const closed = colour[i] > 130;
        const shade = (0.7 + 0.3 * Math.min(jamb / 4, 1)) * (0.62 + 0.38 * Math.min(v / 8, 1));
        if (closed) {
          const next = i + width * 4;
          const hem = mask[next] < 128 || colour[next] < 130;
          const light = shade * (hem ? 0.67 : 0.9 + fold + 0.065 * Math.cos(v * 2.8));
          for (let c = 0; c < 3; c++) colour[i + c] *= light;
          continue;
        }
        const reflected = shade * (1.17 - v * 0.003);
        colour[i] = (colour[i] + 22) * reflected;
        colour[i + 1] = (colour[i + 1] + 24) * reflected;
        colour[i + 2] = (colour[i + 2] + 26) * reflected;
      }
    }
  }
}
