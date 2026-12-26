import {
  BoxGeometry,
  type BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Matrix4,
  mergeGeometries,
} from "../gpu";

// apartment_small in building_textures.py. Coordinates are in pixels before the wear pass doubles them.
const BAY_W = 128;
const STOREY_H = 140;
export const WALL_AC = {
  centre: 100 / BAY_W,
  foot: (STOREY_H - 102) / STOREY_H,
  width: 0.86,
  height: 1.51,
  depth: 0.41,
};

/** Restore the laps behind the flat compressor and pipe, even on cut bays too narrow for a unit. */
export function sidingBehindUnits(rgb: Uint8ClampedArray, width: number, height: number) {
  const scale = width / (4 * BAY_W);
  for (let y = 0; y < height; y++) {
    const row = (y / scale) % STOREY_H;
    const unit = row >= 69 && row < 105;
    const pipe = row >= 28 && row < 69;
    if (!unit && !pipe) continue;
    for (let i = 0; i < 4; i++) {
      const start = i * BAY_W;
      const left = Math.round((start + (unit ? 79 : 109)) * scale);
      const right = Math.round((start + 121) * scale);
      for (let c = 0; c < 3; c++) {
        const at = y * width * 4 + c;
        const a = rgb[at + 4 * left];
        const b = rgb[at + 4 * right];
        for (let x = left + 1; x < right; x++) rgb[at + 4 * x] = a + (b - a) * ((x - left) / (right - left));
      }
    }
  }
}

const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);

/** +Z points away from the wall. One vertex-coloured batch for the casing, recessed rotor and mounts. */
export function wallAircon() {
  const parts: BufferGeometry[] = [];
  const paint = 0xd4d1be,
    metal = 0x878a87,
    dark = 0x282c2e;
  const add = (g: BufferGeometry, shade: number, x: number, y: number, z: number) => {
    const rgb = new Color(shade);
    const colours = new Float32Array(3 * g.getAttribute("position").count);
    for (let i = 0; i < colours.length; i += 3) rgb.toArray(colours, i);
    g.setAttribute("color", new Float32BufferAttribute(colours, 3));
    parts.push(g.translate(x, y, z));
  };
  for (const x of [-0.3, 0.3]) {
    add(box(0.044, 0.51, 0.038), metal, x, 0.265, 0.008);
    add(box(0.049, 0.036, 0.394), metal, x, 0.022, 0.19);
    add(box(0.077, 0.026, 0.24), dark, x, 0.052, 0.223);
  }
  add(box(0.84, 0.56, 0.3), paint, 0, 0.344, 0.223);
  add(box(WALL_AC.width, 0.022, 0.315), 0xe3e1d6, 0, 0.627, 0.223);
  add(box(0.071, WALL_AC.height - 0.18, 0.059), 0xd0cabc, 0.32, (0.18 + WALL_AC.height) / 2, 0.024);
  add(box(0.075, 0.059, 0.079), paint, 0.32, 0.21, 0.066);
  for (const y of [0.85, 1.41]) add(box(0.089, 0.036, 0.071), metal, 0.32, y, 0.03);
  add(box(0.127, 0.358, 0.008), dark, 0.297, 0.326, 0.374);
  for (let i = 0; i < 9; i++)
    add(box(0.136, 0.022, 0.019).rotateX(0.52), paint, 0.297, 0.16 + 0.041 * i, 0.381);
  add(box(0.091, 0.037, 0.008), metal, 0.298, 0.557, 0.375);
  const fan = (g: BufferGeometry, colour: number, z: number) => add(g, colour, -0.101, 0.348, z);
  fan(new CircleGeometry(0.238, 24), dark, 0.375);
  for (let i = 0; i < 3; i++) {
    const a = (Math.PI * 2 * i) / 3;
    const blade = new CircleGeometry(0.094, 10)
      .applyMatrix4(new Matrix4().makeScale(1, 0.59, 1))
      .rotateZ(0.35);
    fan(blade.translate(0.111, 0, 0).rotateZ(a), 0x565a58, 0.38);
  }
  fan(new CylinderGeometry(0.043, 0.05, 0.021, 10).rotateX(Math.PI / 2), metal, 0.389);
  // The very short open frustums face the viewer like concentric, slightly bevelled guard rings.
  for (const r of [0.071, 0.111, 0.15, 0.19, 0.233])
    fan(new CylinderGeometry(r - 0.004, r + 0.004, 0.003, 20, 1, true).rotateX(Math.PI / 2), metal, 0.398);
  for (let i = 0; i < 4; i++) fan(box(0.478, 0.006, 0.006).rotateZ((i * Math.PI) / 4), metal, 0.401);
  return mergeGeometries(parts);
}
