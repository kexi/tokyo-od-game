import { type Matrix4, Vector4 } from "../gpu/math";

/**
 * Keep the positive side of a camera-space plane in the reflected view.
 * Lengyel's oblique near-plane clipping, with WebGPU's reversed-Z clip inequality 0 ≤ z ≤ w.
 *
 * Set row₃ = row₄ − a·plane so that w − z ≥ 0 clips at the water. Preserve the farthest
 * corner Q (z = 0, w = 1) by solving row₃·Q = 0. The x, y and w rows must stay unchanged.
 */
export function clipNearTo(projection: Matrix4, plane: Vector4): void {
  const inverse = projection.clone().invert();
  const inClip = plane.clone().applyMatrix4(inverse.transpose());
  const corner = new Vector4(Math.sign(inClip.x), Math.sign(inClip.y), 0, 1);
  const distance = inClip.dot(corner);
  const outside = distance <= 0;
  if (outside) return;
  const a = 1 / distance;
  const e = projection.elements;
  e[2] = e[3] - a * plane.x;
  e[6] = e[7] - a * plane.y;
  e[10] = e[11] - a * plane.z;
  e[14] = e[15] - a * plane.w;
}
