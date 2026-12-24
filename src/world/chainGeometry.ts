import { BufferAttribute, BufferGeometry } from "../gpu";
import { CHAIN_IDS, CHAIN_SHEET } from "./chainSpotsData";
import type { BoxPart, SheetCell } from "./chainSpotsPlan";

/** The sheet's texture coordinates of a cell in a chain's row: u0, v0, u1, v1 (v up), a texel and a half in. */
export function cellUv(cell: SheetCell | "white", row: number): [number, number, number, number] {
  const r = cell === "white" ? CHAIN_SHEET.white : CHAIN_SHEET[cell];
  const y = cell === "white" ? r.y : row * CHAIN_SHEET.row + r.y;
  const W = CHAIN_SHEET.width;
  const H = CHAIN_SHEET.row * CHAIN_IDS.length;
  const inset = UV_INSET;
  return [(r.x + inset) / W, 1 - (y + r.h - inset) / H, (r.x + r.w - inset) / W, 1 - (y + inset) / H];
}

/** A cell's texture coordinates keep this far in from its edges (texels): mip levels do not bring in the next cell. */
const UV_INSET = 1.5;

/** What a vertex says to the chains' material: its light at night, and how much it is glass (0–1). */
export const GLOW = "chainGlow";
export const GLOSS = "chainGloss";

/** A colour of the plan (#rrggbb as a number) in linear light, as the sheet's pixels are read. */
export function linear(colour: number): [number, number, number] {
  const share = (shift: number) => {
    const v = ((colour >> shift) & 255) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [share(16), share(8), share(0)];
}

/** What a writer holds, as plain arrays: a place's own, kept to be written again when the camera moves on. */
export type Chunk = {
  pos: Float32Array;
  nor: Float32Array;
  uvs: Float32Array;
  col: Float32Array;
  glow: Float32Array;
  gloss: Float32Array;
  idx: Uint32Array;
};

/** Boxes and parts of models into one indexed geometry: what a vertex holds is in Chunk. */
export class GeometryWriter {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uvs: number[] = [];
  private readonly col: number[] = [];
  private readonly glow: number[] = [];
  private readonly gloss: number[] = [];
  private readonly idx: number[] = [];

  get isEmpty(): boolean {
    return this.idx.length === 0;
  }

  /** One face: centre c, normal n, its right a (unit, square to n), half sizes along a and along b = n × a. */
  quad(
    c: readonly [number, number, number],
    n: readonly [number, number, number],
    a: readonly [number, number, number],
    ha: number,
    hb: number,
    uvRect: [number, number, number, number],
    colour: number,
    glow: number,
  ): void {
    const b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
    const base = this.pos.length / 3;
    const corners: Array<[number, number, number, number]> = [
      [-1, -1, uvRect[0], uvRect[1]],
      [1, -1, uvRect[2], uvRect[1]],
      [1, 1, uvRect[2], uvRect[3]],
      [-1, 1, uvRect[0], uvRect[3]],
    ];
    const [r, g, bl] = linear(colour);
    for (const [sa, sb, u, v] of corners) {
      this.pos.push(
        c[0] + a[0] * sa * ha + b[0] * sb * hb,
        c[1] + a[1] * sa * ha + b[1] * sb * hb,
        c[2] + a[2] * sa * ha + b[2] * sb * hb,
      );
      this.nor.push(n[0], n[1], n[2]);
      this.uvs.push(u, v);
      this.col.push(r, g, bl);
      this.glow.push(glow);
      this.gloss.push(0);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** One vertex of a model; the triangles come by `triangle`. Gives its number. */
  vertex(
    x: number,
    y: number,
    z: number,
    normal: readonly [number, number, number],
    u: number,
    v: number,
    colour: readonly [number, number, number],
    glow: number,
    gloss: number,
  ): number {
    this.pos.push(x, y, z);
    this.nor.push(...normal);
    this.uvs.push(u, v);
    this.col.push(...colour);
    this.glow.push(glow);
    this.gloss.push(gloss);
    return this.glow.length - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  /** A part: its faces, the art ones white-tinted with the chain's cell, the rest its plain colour. */
  box(p: BoxPart, row: number): void {
    const fl = Math.hypot(p.fx, p.fz) || 1;
    const f = [p.fx / fl, 0, p.fz / fl] as const;
    // Right of a face looking at it: up × n.
    const r = [f[2], 0, -f[0]] as const;
    const up = [0, 1, 0] as const;
    const cy = p.y + p.h / 2;
    const at = (along: number, side: number, h: number) =>
      [p.x + f[0] * along + r[0] * side, cy + h, p.z + f[2] * along + r[2] * side] as const;
    const white = cellUv("white", row);
    const face = (cell: SheetCell | undefined): [[number, number, number, number], number, number] =>
      cell ? [cellUv(cell, row), 0xffffff, p.glow ?? 0] : [white, p.colour, 0];
    // Front and back (the back's right is the front's left).
    this.quad(at(p.d / 2, 0, 0), f, r, p.w / 2, p.h / 2, ...face(p.front));
    this.quad(at(-p.d / 2, 0, 0), neg(f), neg(r), p.w / 2, p.h / 2, ...face(p.back));
    // Right and left sides.
    this.quad(at(0, p.w / 2, 0), r, neg(f), p.d / 2, p.h / 2, ...face(p.sides));
    this.quad(at(0, -p.w / 2, 0), neg(r), f, p.d / 2, p.h / 2, ...face(p.sides));
    // Top, and the under side (a canopy's lamps).
    this.quad(at(0, 0, p.h / 2), up, r, p.w / 2, p.d / 2, white, p.colour, 0);
    this.quad(
      at(0, 0, -p.h / 2),
      neg(up),
      r,
      p.w / 2,
      p.d / 2,
      white,
      p.underGlow ? 0xffffff : p.colour,
      p.underGlow ?? 0,
    );
  }

  chunk(): Chunk {
    return {
      pos: new Float32Array(this.pos),
      nor: new Float32Array(this.nor),
      uvs: new Float32Array(this.uvs),
      col: new Float32Array(this.col),
      glow: new Float32Array(this.glow),
      gloss: new Float32Array(this.gloss),
      idx: new Uint32Array(this.idx),
    };
  }

  geometry(): BufferGeometry {
    return joined([this.chunk()]);
  }
}

/** Several places' vertices as one geometry. `names`: what the material calls the last two numbers. */
export function joined(chunks: readonly Chunk[], names = { glow: GLOW, gloss: GLOSS }): BufferGeometry {
  const g = new BufferGeometry();
  const join = (key: Exclude<keyof Chunk, "idx">, size: number) => {
    const out = new Float32Array(chunks.reduce((n, c) => n + c[key].length, 0));
    let at = 0;
    for (const c of chunks) {
      out.set(c[key], at);
      at += c[key].length;
    }
    return new BufferAttribute(out, size);
  };
  g.setAttribute("position", join("pos", 3));
  g.setAttribute("normal", join("nor", 3));
  g.setAttribute("uv", join("uvs", 2));
  g.setAttribute("color", join("col", 3));
  g.setAttribute(names.glow, join("glow", 1));
  g.setAttribute(names.gloss, join("gloss", 1));
  const vertices = chunks.reduce((n, c) => n + c.glow.length, 0);
  const count = chunks.reduce((n, c) => n + c.idx.length, 0);
  const idx = vertices > 65535 ? new Uint32Array(count) : new Uint16Array(count);
  let at = 0;
  let base = 0;
  for (const c of chunks) {
    for (const i of c.idx) idx[at++] = i + base;
    base += c.glow.length;
  }
  g.setIndex(new BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

const neg = (v: readonly [number, number, number]) => [-v[0], -v[1], -v[2]] as const;
