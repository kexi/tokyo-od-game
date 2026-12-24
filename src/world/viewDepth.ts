import type { Node, TextureNode } from "../gpu";
import { abs, float, floor, fract, max, min, screenSize, screenUV, select, vec2, vec4 } from "../gpu/shader";

/**
 * What the street passes that work from the frame's depth share (streetAir.ts, contactShade.ts): the
 * depth in metres, the 4 × 4 pattern of offsets a march spreads its samples by, and the average over
 * that pattern that keeps to one surface.
 */

/** Depths (m) further than this are the sky, all alike (half float holds up to 65504). */
export const SKY_DEPTH = 60_000;
/** How sharply two depths are told apart, on their relative difference squared: half the weight at 2.6 %. */
const SAME_SURFACE = 1500;
/** What a pixel of another surface still counts: a corner with no like neighbour would show its one offset. */
const OTHER_SURFACE = 0.03;

type F = Node<"float">;

/** The offset (0–1) of a pixel's samples: sixteen different ones in every 4 × 4 pixels. */
export function sampleOffset(x: number, y: number): number {
  const cross = x ^ y;
  const rank = ((cross & 1) << 3) + ((y & 1) << 2) + (cross & 2) + ((y & 2) >> 1);
  return (rank + 0.5) / 16;
}

/** sampleOffset in the shader. */
export function offsetNode(pixel: Node<"vec2">): F {
  const x = pixel.x.toUint();
  const y = pixel.y.toUint();
  const cross = x.bitXor(y).toVar();
  const rank = cross.bitAnd(1).mul(8).add(y.bitAnd(1).mul(4)).add(cross.bitAnd(2)).add(y.bitAnd(2).div(2));
  return rank.toFloat().add(0.5).div(16);
}

/**
 * How far ahead of the camera (m) a depth lies. `lens`: the projection's depth terms (elements 10 and
 * 14), metres = y / (depth + x).
 */
export function metresAhead(depth: F, lens: Node<"vec2">): F {
  return min(lens.y.div(max(depth.add(lens.x), lens.y.div(SKY_DEPTH))), SKY_DEPTH);
}

/** How far two depths (m) are of one surface: 1 when alike, next to nothing 10 % apart. */
export function alike(a: F, b: F): F {
  const apart = abs(a.sub(b)).div(max(min(a, b), 0.1));
  return float(1).div(apart.mul(apart).mul(SAME_SURFACE).add(1));
}

/**
 * The average over the sixteen offsets of a march, of the pixels at one depth (to be called inside
 * Fn). `march` holds what was marched in rgb and how deep the pixel lies (m) in alpha. `stride`: pixels
 * between the ones averaged; 4 over an average already taken spreads it to sixteen by sixteen.
 */
export function averageOffsets(march: TextureNode, stride = 1): Node<"vec4"> {
  const pixel = vec2(1).div(screenSize);
  const at = (x: number, y: number) => march.sample(screenUV.add(pixel.mul(vec2(x, y)))).level(float(0));
  const here = at(0, 0).w.toVar();
  const nearness = float(1).div(here).toVar();
  // How: 1/depth runs evenly across a flat surface on the picture, so its slope tells the rest of a
  // wall seen at a slant from what stands before or behind it. The gentler of the two sides: one
  // may already lie on another surface.
  const slope = (dx: number, dy: number) => {
    const after = float(1).div(at(dx, dy).w).sub(nearness).toVar();
    const before = nearness.sub(float(1).div(at(-dx, -dy).w)).toVar();
    return select(abs(after).lessThan(abs(before)), after, before).toVar();
  };
  const across = slope(1, 0);
  const down = slope(0, 1);
  const sum = vec4(0).toVar();
  for (let y = -1; y <= 2; y++)
    for (let x = -1; x <= 2; x++) {
      const texel = at(x * stride, y * stride).toVar();
      const flat = nearness.add(across.mul(x * stride)).add(down.mul(y * stride));
      const apart = float(1).div(texel.w).sub(flat).mul(here);
      const same = float(1).div(apart.mul(apart).mul(SAME_SURFACE).add(1));
      sum.addAssign(vec4(texel.rgb, 1).mul(same.add(OTHER_SURFACE)));
    }
  return vec4(sum.rgb.div(max(sum.w, 1e-6)), here) as Node<"vec4">;
}

/**
 * What a march at a fraction of the picture's size says of this pixel of the picture (to be called
 * inside Fn): of the four pixels of the march round it, by how near they are on the picture and in depth.
 * `averaged`: averageOffsets' picture; `here`: the pixel's own depth (m); `divisor`: picture pixels
 * per pixel of the march.
 */
export function fromMarch(averaged: TextureNode, here: F, divisor: F): Node<"vec3"> {
  const count = screenSize.div(divisor);
  const at = screenUV.mul(count).sub(0.5).toVar();
  const corner = floor(at).toVar();
  const part = fract(at).toVar();
  const sum = vec4(0).toVar();
  for (const [dx, dy] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]) {
    const texel = averaged
      .sample(corner.add(vec2(dx + 0.5, dy + 0.5)).div(count))
      .level(float(0))
      .toVar();
    const near = (dx ? part.x : part.x.oneMinus()).mul(dy ? part.y : part.y.oneMinus());
    const weight = near.add(1e-3).mul(alike(texel.w, here).add(1e-4));
    sum.addAssign(vec4(texel.rgb, 1).mul(weight));
  }
  return sum.rgb.div(max(sum.w, 1e-6)) as Node<"vec3">;
}
