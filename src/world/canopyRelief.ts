import type { Part } from "./facadeRelief";
import type { Pavement } from "./hillsideShops";
import { isRectOnRoof, type RoofShape, type RoofSide } from "./rooftopPlan";

/**
 * An open pedestrian roof has neither a shop nor a wall. Set its supports
 * back from its perimeter, including the inner edges of an L-shaped canopy.
 * The deck/rail crossing rules never mark those roofs as pedestrian canopies.
 */
export function canopySupports(shape: RoofShape, height: number, sides: RoofSide[], pavement?: Pavement) {
  const ground = shape.y - height;
  const soffit = shape.base;
  const tall = height >= 7;
  const pier = tall ? 0.31 : 0.21;
  const beam = Math.min(tall ? 0.33 : 0.19, soffit - ground - 2.16);
  const posts: Array<{ x: number; z: number }> = [];
  const fronts: Array<{ side: RoofSide; parts: Part[] }> = [];
  const invalid = beam < 0.08 || shape.y - soffit > 0.65 || shape.y - soffit < 0.1;
  if (invalid) return fronts;
  const walls = sides
    .filter((s) => s.length >= 1.2)
    .toSorted((a, b) => b.length - a.length)
    .slice(0, 24);
  for (const side of walls) {
    const { ax, az, dx, dz, length } = side;
    const parts: Part[] = [];
    const trim = (
      kind: Part["kind"],
      along: number,
      inset: number,
      bottom: number,
      width: number,
      h: number,
      depth: number,
      colour: number,
    ) => {
      parts.push({
        kind,
        x: ax + dx * along - dz * inset,
        z: az + dz * along + dx * inset,
        y: bottom + h / 2,
        width,
        height: h,
        depth,
        colour,
      });
    };
    trim("flashing", length / 2, 0.015, shape.y - 0.095, length, 0.095, 0.125, 0xbec3c5);
    trim("beam", length / 2, 0.075, soffit, length, shape.y - soffit - 0.085, 0.185, 0x667177);
    const inset = tall ? 0.47 : 0.36;
    trim("beam", length / 2, inset, soffit - beam, length - 0.18, beam + 0.015, pier + 0.09, 0x47535a);
    const intervals = Math.min(20, Math.max(1, Math.ceil((length - 1.2) / (tall ? 6.8 : 5.3))));
    for (let i = 0; i <= intervals; i++) {
      const along = 0.6 + ((length - 1.2) * i) / intervals;
      const x = ax + dx * along - dz * inset,
        z = az + dz * along + dx * inset;
      const half = pier / 2 + 0.065;
      const supported = isRectOnRoof(shape.edges, { x, z, ux: dx, uz: dz, hx: half, hz: half }, 0.025);
      if (!supported) continue;
      const repeated = posts.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 1.1 ** 2);
      if (repeated) continue;
      const foot = pavement?.(x, z) ?? ground;
      const span = soffit - beam - foot;
      const unsafe = span < 2.02 || Math.abs(foot - ground) > 3.5;
      if (unsafe) continue;
      posts.push({ x, z });
      trim("column", along, inset, foot - 0.045, pier, span + 0.06, pier, 0xb3b7b5);
      trim("columnFoot", along, inset, foot - 0.055, pier + 0.11, 0.32, pier + 0.11, 0x777a76);
      trim("columnHead", along, inset, soffit - beam - 0.115, pier + 0.13, 0.13, pier + 0.13, 0x727d82);
    }
    fronts.push({ side, parts });
  }
  return fronts;
}
