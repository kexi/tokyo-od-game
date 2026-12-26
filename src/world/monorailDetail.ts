import { BufferAttribute, Color, ExtrudeGeometry, Matrix4, Vector3, type BufferGeometry } from "../gpu";
import { MONORAIL_CAR, MONORAIL_HANG } from "./railViaductAssumptions";

/** Keep the finishes of the individual parts even after batching the entire train body. */
export function trainFinish(part: BufferGeometry, color: Color, roughness: number, metalness: number) {
  const count = part.attributes.position.count;
  const tint = new Float32Array(count * 3);
  const finish = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    color.toArray(tint, 3 * i);
    finish[2 * i] = roughness;
    finish[2 * i + 1] = metalness;
  }
  part.setAttribute("color", new BufferAttribute(tint, 3));
  part.setAttribute("finish", new BufferAttribute(finish, 2));
  return part;
}

type Finish = [Color, number, number];
const rubber: Finish = [new Color(0x272a2b), 0.78, 0];
const inset: Finish = [new Color(0x383e42), 0.68, 0.16];
const panel: Finish = [new Color(0x808689), 0.51, 0.27];
const steel: Finish = [new Color(0xbec3c7), 0.34, 0.64];

/** Positions follow the door openings, five facets of the rounded skirt and lamps of
 * monorail_car.glb. These service fittings are illustrative. Nothing hangs below the car. */
export function trainFittings() {
  const pieces: BufferGeometry[] = [];
  const halfWidth = MONORAIL_CAR.value.bodyWidth / 2;
  const skirtRadius = 0.55;
  const baseX = halfWidth - 0.02 - skirtRadius;
  const baseY = -MONORAIL_HANG.value + skirtRadius;
  function plate(width: number, height: number, depth: number, finish: Finish) {
    const b = Math.min(height / 6, width / 6, depth / 4, 0.005);
    const w = width / 2 - b,
      h = height / 2 - b;
    const geometry = new ExtrudeGeometry(
      [
        [-w, -h],
        [w, -h],
        [w, h],
        [-w, h],
      ],
      depth - b * 2,
      b,
    );
    pieces.push(trainFinish(geometry, ...finish));
    return geometry;
  }

  for (const side of [-1, 1]) {
    // Local +Z is the outer normal. A vertical slab would float above the curved skirt.
    function frame(x: number, y: number, z: number, slope: number) {
      const c = Math.cos(slope),
        s = Math.sin(slope);
      return new Matrix4()
        .makeBasis(new Vector3(0, 0, -side), new Vector3(side * s, c, 0), new Vector3(side * c, -s, 0))
        .setPosition(side * x, y, z);
    }
    for (const z of [-3.4, 2]) {
      const door = frame(halfWidth, -2.5, z, 0);
      plate(0.034, 1.5, 0.017, rubber).translate(0, 0.75, 0.003).applyMatrix4(door);
      plate(1.28, 0.036, 0.028, panel).translate(0, 1.53, 0.008).applyMatrix4(door);
      const lower = frame(halfWidth, -2.5, z, Math.atan(0.02 / 0.4));
      plate(0.034, 0.39, 0.017, rubber).translate(0, -0.195, 0.003).applyMatrix4(lower);
      plate(1.27, 0.045, 0.035, steel).translate(0, -0.392, 0.011).applyMatrix4(lower);
    }

    const apothem = skirtRadius * Math.cos(Math.PI / 20);
    for (const z of [-5.8, -2.68, 0.44, 3.56]) {
      const skirt = (angle: number) =>
        frame(baseX + apothem * Math.cos(angle), baseY - apothem * Math.sin(angle), z, angle);
      const grille = skirt((3 * Math.PI) / 20);
      plate(1.82, 0.15, 0.018, inset).translate(0, 0, 0.003).applyMatrix4(grille);
      for (const y of [-0.043, 0, 0.043]) {
        plate(1.73, 0.018, 0.021, panel).rotateX(-0.3).translate(0, y, 0.018).applyMatrix4(grille);
      }
      const hatch = skirt((7 * Math.PI) / 20);
      plate(3.03, 0.149, 0.019, inset).translate(0, 0, 0.003).applyMatrix4(hatch);
      plate(2.99, 0.117, 0.015, panel).translate(0, 0, 0.016).applyMatrix4(hatch);
      for (const end of [-1, 1]) {
        plate(0.1, 0.039, 0.018, steel)
          .translate(end * 1.38, 0, 0.026)
          .applyMatrix4(hatch);
      }
    }
    // The original lens face sits 30 mm ahead of the nose. Keep its aperture clear.
    const front = MONORAIL_CAR.value.bodyLength / 2;
    plate(0.33, 0.17, 0.032, inset).translate(side * 0.42, -2.57, front + 0.009);
    plate(0.304, 0.144, 0.012, steel).translate(side * 0.42, -2.57, front + 0.021);
  }
  return pieces;
}
