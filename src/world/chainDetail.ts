import { BoxGeometry, ExtrudeGeometry, type BufferGeometry } from "../gpu";
import { linear } from "./chainGeometry";
import type { Face } from "./chainParts";
import { CHAIN_IDS, CHAIN_SHEET } from "./chainSpotsData";

const steel = 0xa8afb2;
const rubber = 0x282e33;

/** The same cells as the painted controls on chain_parts.glb. Preserve the text,
 * orientation and glow on raised keys by projecting their positions back to the sheet. */
const panels = {
  pay: { w: 0.505, h: 1.19, base: 0.115, z: 0.227 },
  pump: { w: 0.85, h: 1.25, base: 0.14, z: 0.271 },
};

/** Compiled once with the original parts. The additional fittings are in the same
 * sheet batch, with the existing per-store transform, visibility and light levels. */
export function chainDetail(name: string, faces: Face[]) {
  function add(geometry: BufferGeometry, colour: number, art?: Float32Array) {
    const { position, normal } = geometry.attributes;
    faces.push({
      mat: art ? "Art" : "Trim",
      colour: linear(colour),
      isWorn: false,
      pos: position.array,
      nor: normal.array,
      uvs: art ?? new Float32Array(position.count * 2),
      idx: geometry.index?.array ?? Array.from({ length: position.count }, (_, i) => i),
    });
  }
  function bar(x: number, y: number, z: number, w: number, h: number, d: number, colour: number) {
    add(new BoxGeometry(w, h, d).translate(x, y, z), colour);
  }
  function controls(kind: keyof typeof panels, side: number) {
    const p = panels[kind];
    const cell = CHAIN_SHEET.art[kind];
    const x = (u: number) => side * (u - 0.5) * p.w;
    const y = (v: number) => p.base + (1 - v) * p.h;
    const key = (u: number, v: number, w: number, h: number) => {
      const a = (w * p.w) / 2 - 0.005,
        b = (h * p.h) / 2 - 0.005;
      const g = new ExtrudeGeometry(
        [
          [-a, -b],
          [a, -b],
          [a, b],
          [-a, b],
        ],
        0.006,
        0.003,
      ).translate(x(u), y(v), side * (p.z + 0.003));
      const points = g.attributes.position;
      const uv = new Float32Array(points.count * 2);
      for (let i = 0; i < points.count; i++) {
        const s = (side * points.getX(i)) / p.w + 0.5;
        const t = 1 - (points.getY(i) - p.base) / p.h;
        uv[2 * i] = (cell.x + 1 + s * (cell.w - 2)) / CHAIN_SHEET.width;
        uv[2 * i + 1] = (cell.y + 1 + t * (cell.h - 2)) / (CHAIN_SHEET.row * CHAIN_IDS.length);
      }
      add(g, 0xffffff, uv);
    };
    const frame = (u0: number, v0: number, u1: number, v1: number) => {
      const z = side * (p.z + 0.006);
      for (const v of [v0, v1]) bar(0, y(v), z, p.w * (u1 - u0) + 0.014, 0.014, 0.02, rubber);
      for (const u of [u0, u1]) bar(x(u), y((v0 + v1) / 2), z, 0.014, p.h * (v1 - v0) - 0.014, 0.02, rubber);
    };
    const parking = kind === "pay";
    if (parking) {
      frame(0.14, 0.31, 0.86, 0.42);
      for (let k = 0; k < 12; k++)
        key(0.2325 + 0.155 * (k % 3), 0.473 + 0.045 * Math.floor(k / 3), 0.125, 0.036);
      for (const row of [0.5, 0.585]) key(0.76, row, 0.16, 0.06);
      bar(x(0.39), y(0.665), 0.236, 0.244, 0.013, 0.032, steel);
      bar(0, y(0.825), 0.241, 0.225, 0.018, 0.039, steel);
      return;
    }
    frame(0.07, 0.05, 0.93, 0.33);
    for (let k = 0; k < 3; k++) key(0.207 + 0.293 * k, 0.42, 0.274, 0.1);
  }
  switch (name) {
    case "PayMachine":
    case "Pump": {
      const pay = name === "PayMachine";
      controls(pay ? "pay" : "pump", 1);
      if (!pay) controls("pump", -1);
      for (const side of [-1, 1]) {
        for (let k = 0; k < (pay ? 5 : 6); k++) {
          const y = pay ? 0.327 + k * 0.035 : 0.31 + k * 0.05;
          add(
            new BoxGeometry(0.021, 0.006, pay ? 0.2 : 0.3)
              .rotateZ(-side * 0.37)
              .translate(side * (pay ? 0.282 : 0.458), y, pay ? -0.05 : 0),
            steel,
          );
        }
      }
      break;
    }
    case "Door":
      bar(0, 0.026, 0.042, 1.86, 0.024, 0.105, steel);
      for (const s of [-1, 1]) {
        bar(s * 0.941, 1.1, 0.025, 0.014, 2, 0.042, rubber);
        for (const y of [0.82, 1.28]) bar(s * 0.105, y, 0.018, 0.046, 0.053, 0.034, steel);
      }
      break;
    case "Window":
      for (const s of [-1, 1]) bar(s * 0.746, 1.29, 0.016, 0.014, 2.376, 0.028, rubber);
      break;
    case "Bins":
      for (const s of [-1, 1]) bar((s * 1.33) / 6, 0.49, 0.214, 0.013, 0.82, 0.015, steel);
      for (const k of [-1, 0, 1]) bar((k * 1.33) / 3, 0.68, 0.225, 0.33, 0.015, 0.037, steel);
      break;
    case "CanopyLamp":
      for (const s of [-1, 1]) bar(s * 0.583, -0.049, 0, 0.016, 0.027, 0.382, steel);
      break;
    case "Pillar":
      bar(0.078, 1.56, 0.321, 0.014, 0.116, 0.024, steel);
      for (const y of [1.32, 1.78]) bar(-0.093, y, 0.315, 0.019, 0.053, 0.019, steel);
      break;
  }
}
