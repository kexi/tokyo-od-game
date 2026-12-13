import {
  BoxGeometry,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  Object3D,
  SRGBColorSpace,
  type Scene,
  TextureLoader,
  Vector3,
} from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import sheetUrl from "../../assets/expressway/entrance/entrance.png?url";
import { PARAPET_HEIGHT, PARAPET_WIDTH } from "../expressway/assumptions";
import { ST, type XwChunk, type XwEntrance } from "../expressway/format";
import { lastS, type RampLink } from "./entranceRamp";
export { rampChain, type RampLink } from "./entranceRamp";
import { frameAt } from "../expressway/profile";
import { carriagewayWidth } from "../expressway/section";
import { warn } from "../log";
import { retireObject } from "../render/retire";
import {
  BAR_TRIGGER,
  ENTRANCE_BOARDS,
  ENTRANCE_PAVING,
  ETC_GATE,
  ETC_ROAD_TEXT,
} from "./entranceAssumptions";
import type { GeoToLocal } from "./expresswayMerge";

/**
 * The marks of a 都市高速 entrance on its ramp (knowledge/expressway-entrances.md): what the
 * operator's photo of an entrance shows besides the 103-A・104 on the street (entranceBoards.ts)
 * and the 325 自動車専用 on the 壁高欄 (signPlan.ts):
 * - 立入防止カラー舗装: yellow and white checks along both edges and across the two ends of the
 *   ramp's first metres (ENTRANCE_PAVING);
 * - on the 壁高欄 at the mouth, the 大型注意喚起看板 「都市高速入口 / 歩行者 自転車 原付 立入禁止!!」 on the
 *   left and the 「はいっちゃだめ」 board on the right (ENTRANCE_BOARDS);
 * - an ETC gate up the ramp (ETC_GATE): a 門型 on the 壁高欄 with the purple 「ETC専用」 board facing
 *   the cars coming up, the white 「ETC」 on the lane before it, and the 開閉バー on its cabinet,
 *   lifted while a car is at the gate (BAR_TRIGGER).
 *
 * Where: along the entrance's ramp from its ground end (XwEntrance.run's first chunk, on through the
 * `next` chunks and the runs seamed onto its end: ExpresswayDecks.rampFrom). Nothing stands where
 * the ramp shares one slab with another deck (`decks` "same") or runs under one ("below"): the
 * 壁高欄 a board would hang on, or the room over the gantry, may not be there.
 *
 * Planning is pure (planEntranceMarks, from the chunks and a point converter); EntranceMarks turns
 * the plans into two meshes (the structure in vertex colours, the faces from one sheet,
 * assets/expressway/entrance/entrance.png) and a bar per gate.
 */

/** The sheet's regions in px (x, y from the top left, width, height): scripts/textures/entrance_textures.py SHEET. */
export const ENTRANCE_SHEET = {
  width: 2048,
  height: 1024,
  regions: {
    banner: [0, 0, 2048, 456],
    keepOut: [0, 456, 1152, 384],
    etcBoard: [1152, 456, 896, 384],
    roadText: [0, 840, 768, 184],
    barStripes: [768, 840, 1280, 64],
  },
} as const;
export type SheetRegion = keyof typeof ENTRANCE_SHEET.regions;

/** A point of the ramp's centre line in the local frame: the road surface there and the travel up it. */
export type RampPoint = { pos: Vector3; travel: Vector3; chunk: XwChunk; s: number; hw: number };
/** Run distance (T.P. height) to the local frame. */
export type ToLocal = (lat: number, lon: number, z: number) => Vector3;

/** Four corners round the face (bottom-left, bottom-right, top-right, top-left as its texture lies). */
export type Quad = {
  corners: [Vector3, Vector3, Vector3, Vector3];
  /** The way the face looks (the winding is turned to it). */
  facing: Vector3;
  colour?: number;
  region?: SheetRegion;
};
/** A box: its centre, its three unit axes and its half sizes along them. */
export type Box = {
  centre: Vector3;
  axes: [Vector3, Vector3, Vector3];
  half: [number, number, number];
  colour: number;
};
export type GatePlan = {
  /** Distance up the ramp from its mouth (m). */
  d: number;
  /** The centre line's point on the road under the gantry, and the travel up the ramp. */
  at: Vector3;
  travel: Vector3;
  hw: number;
  /** The bar's hinge, and the way it points when down (across the lane, to the right of travel). */
  pivot: Vector3;
  across: Vector3;
  length: number;
};
export type EntrancePlan = {
  run: string;
  paving: Quad[];
  faces: Quad[];
  boxes: Box[];
  gate: GatePlan | null;
};

const PAVING_LIFT = 0.025;
const PAVING_YELLOW = 0xe0b83c;
const PAVING_WHITE = 0xdcd9ce;
const STEEL = 0xbac2bd;
const POST = 0x7d8582;
const BOARD_BACK = 0x55595c;
const CABINET = 0xcfd2ca;
const UP = new Vector3(0, 1, 0);

const leftOf = (travel: Vector3) => new Vector3(travel.z, 0, -travel.x);

/** The ramp's centre line `d` m up from the mouth, or null past the chunks known. */
export function rampPointAt(chain: readonly RampLink[], d: number, toLocal: ToLocal): RampPoint | null {
  const link = chain.findLast((l) => l.d0 <= d + 1e-6);
  if (!link) return null;
  const { chunk } = link;
  const s0 = chunk.st[ST.s];
  const s = s0 + (d - link.d0);
  if (s > lastS(chunk) + 1e-6) return null;
  const at = (ss: number) => {
    const clamped = Math.min(lastS(chunk), Math.max(s0, ss));
    const f = frameAt(chunk.st, clamped);
    return toLocal(f.lat, f.lon, f.z);
  };
  const pos = at(s);
  const a = at(s - 1.5);
  const b = at(s + 1.5);
  const travel = new Vector3(b.x - a.x, 0, b.z - a.z).normalize();
  const hw = carriagewayWidth({ ...chunk, median: 0 }) / 2;
  return { pos, travel, chunk, s, hw };
}

/** Whether the ramp shares a slab with another deck ("same") or runs under one ("below") within `margin` m of `p`. */
export function isCrowded(p: Pick<RampPoint, "chunk" | "s">, margin: number): boolean {
  return (p.chunk.decks ?? []).some(
    (k) => k.relation !== "above" && k.s0 <= p.s + margin && k.s1 >= p.s - margin,
  );
}

/** A point `u` m left of the centre line (right negative) at height `y` over the road. */
const offset = (p: RampPoint, u: number, y = 0) =>
  p.pos
    .clone()
    .addScaledVector(leftOf(p.travel), u)
    .add(new Vector3(0, y, 0));

function pavingOf(chain: readonly RampLink[], toLocal: ToLocal): Quad[] {
  const { fromM, toM, along, across } = ENTRANCE_PAVING.value;
  const out: Quad[] = [];
  const pt = (d: number) => rampPointAt(chain, d, toLocal);
  // A quad on the road between d0 and d1, from u0 to u1 (u0 > u1: left to right), its corners
  // counter-clockwise seen from above.
  const tile = (d0: number, d1: number, u0: number, u1: number, colour: number) => {
    const a = pt(d0);
    const b = pt(d1);
    if (!a || !b || isCrowded(a, 0) || isCrowded(b, 0)) return;
    out.push({
      corners: [
        offset(a, u0, PAVING_LIFT),
        offset(a, u1, PAVING_LIFT),
        offset(b, u1, PAVING_LIFT),
        offset(b, u0, PAVING_LIFT),
      ],
      facing: UP,
      colour,
    });
  };
  const first = pt(fromM);
  if (!first) return out;
  const hw = first.hw;
  const edge = hw - 0.1;
  // Along both edges.
  for (let d = fromM, i = 0; d < toM - 1e-6; d += along, i++) {
    const d1 = Math.min(toM, d + along);
    tile(d, d1, edge, edge - across, i % 2 === 0 ? PAVING_YELLOW : PAVING_WHITE);
    tile(d, d1, -edge + across, -edge, i % 2 === 0 ? PAVING_WHITE : PAVING_YELLOW);
  }
  // Across both ends, between the edge rows.
  const inner = edge - across;
  const n = Math.max(2, Math.round((2 * inner) / 0.8));
  const w = (2 * inner) / n;
  for (const [d0, k] of [
    [fromM, 1],
    [toM - across, 0],
  ] as const) {
    for (let j = 0; j < n; j++) {
      const u0 = inner - j * w;
      tile(d0, d0 + across, u0, u0 - w, (j + k) % 2 === 0 ? PAVING_YELLOW : PAVING_WHITE);
    }
  }
  return out;
}

/** A box from its centre and its axes (right, up, forward) with full sizes. */
function box(
  centre: Vector3,
  right: Vector3,
  forward: Vector3,
  size: [number, number, number],
  colour: number,
): Box {
  return {
    centre,
    axes: [right.clone(), UP.clone(), forward.clone()],
    half: [size[0] / 2, size[1] / 2, size[2] / 2],
    colour,
  };
}

/**
 * A board on a 壁高欄's inner face at the mouth: its face turned across the lane, its lower edge
 * just over the parapet's top, two posts behind it on the parapet.
 */
function parapetBoard(
  p: RampPoint,
  side: 1 | -1,
  size: { width: number; height: number },
  region: SheetRegion,
  faces: Quad[],
  boxes: Box[],
): void {
  const ph = PARAPET_HEIGHT.value;
  const lift = ENTRANCE_BOARDS.value.liftM;
  const u = side * (p.hw - 0.04);
  const centre = offset(p, u, ph + lift + size.height / 2);
  // The face looks into the lane: for the left board that is to the right of travel.
  const normal = leftOf(p.travel).multiplyScalar(-side);
  // Seen from the front, "right" along the board: for the left board (facing right of travel) that
  // is the travel; for the right one, against it.
  const along = p.travel.clone().multiplyScalar(side);
  const hx = size.width / 2;
  const hy = size.height / 2;
  const front = centre.clone().addScaledVector(normal, 0.016);
  const corner = (x: number, y: number) =>
    front
      .clone()
      .addScaledVector(along, x)
      .add(new Vector3(0, y, 0));
  faces.push({
    corners: [corner(-hx, -hy), corner(hx, -hy), corner(hx, hy), corner(-hx, hy)],
    facing: normal,
    region,
  });
  boxes.push(box(centre, along, normal, [size.width, size.height, 0.03], BOARD_BACK));
  const postFrom = ph;
  const postTo = ph + lift + size.height;
  for (const x of [-hx + 0.25, hx - 0.25]) {
    const c = centre
      .clone()
      .addScaledVector(along, x)
      .addScaledVector(normal, -0.05)
      .setY(p.pos.y + (postFrom + postTo) / 2);
    boxes.push(box(c, along, normal, [0.06, postTo - postFrom, 0.06], POST));
  }
}

/** The ETC gate at `p`: the 門型, its board, the cabinet, the painted 「ETC」 and the bar's hinge. */
function gateAt(
  chain: readonly RampLink[],
  p: RampPoint,
  toLocal: ToLocal,
  faces: Quad[],
  boxes: Box[],
  paving: Quad[],
): GatePlan {
  const g = ETC_GATE.value;
  const ph = PARAPET_HEIGHT.value;
  const pw = PARAPET_WIDTH.value;
  const left = leftOf(p.travel);
  const right = left.clone().negate();
  const back = p.travel.clone().negate();
  const legU = p.hw + pw / 2;
  const top = g.clearM + g.beamDepthM;
  for (const side of [1, -1]) {
    const c = offset(p, side * legU, (ph + top) / 2);
    boxes.push(box(c, right, p.travel, [g.legM, top - ph, g.legM], STEEL));
  }
  const beamCentre = offset(p, 0, g.clearM + g.beamDepthM / 2);
  boxes.push(box(beamCentre, right, p.travel, [2 * legU + g.legM, g.beamDepthM, 0.4], STEEL));
  // The board on the beam's face toward the cars coming up, over the lane's centre.
  const { width, height } = g.board;
  const c = p.chunk;
  const laneU = p.hw - c.shoulderL - (c.lanes * c.laneWidth) / 2;
  const boardCentre = offset(p, laneU, g.clearM + g.beamDepthM / 2).addScaledVector(back, 0.22);
  boxes.push(box(boardCentre, right, p.travel, [width, height, 0.04], BOARD_BACK));
  const front = boardCentre.clone().addScaledVector(back, 0.021);
  // Seen from the front (looking up the ramp), "right" is the right of travel.
  const corner = (x: number, y: number) =>
    front
      .clone()
      .addScaledVector(right, x)
      .add(new Vector3(0, y, 0));
  const hx = width / 2;
  const hy = height / 2;
  faces.push({
    corners: [corner(-hx, -hy), corner(hx, -hy), corner(hx, hy), corner(-hx, hy)],
    facing: back,
    region: "etcBoard",
  });
  // The cabinet on the left shoulder, the bar hinged on its side toward the lane.
  const cabU = p.hw - 0.3;
  const cab = offset(p, cabU, 0.55).addScaledVector(back, 0.3);
  boxes.push(box(cab, right, p.travel, [0.36, 1.1, 0.45], CABINET));
  const pivotU = cabU - 0.2;
  const pivot = offset(p, pivotU, g.bar.pivotM).addScaledVector(back, 0.3);
  const length = Math.min(g.bar.maxLengthM, pivotU - (-p.hw + 0.3));
  // 「ETC」 on the lane before the gate: its foot toward the cars coming up.
  const t = ETC_ROAD_TEXT.value;
  const d = chain.length > 0 ? dOf(chain, p) : 0;
  const a = rampPointAt(chain, d - t.beforeM - t.along, toLocal);
  const b = rampPointAt(chain, d - t.beforeM, toLocal);
  if (a && b && !isCrowded(a, 0) && !isCrowded(b, 0)) {
    const h = t.across / 2;
    paving.push({
      corners: [
        offset(a, laneU + h, PAVING_LIFT + 0.002),
        offset(a, laneU - h, PAVING_LIFT + 0.002),
        offset(b, laneU - h, PAVING_LIFT + 0.002),
        offset(b, laneU + h, PAVING_LIFT + 0.002),
      ],
      facing: UP,
      region: "roadText",
    });
  }
  return { d, at: p.pos.clone(), travel: p.travel.clone(), hw: p.hw, pivot, across: right, length };
}

/** The distance from the mouth of a point on the chain. */
function dOf(chain: readonly RampLink[], p: Pick<RampPoint, "chunk" | "s">): number {
  const link = chain.find((l) => l.chunk === p.chunk);
  return link ? link.d0 + (p.s - p.chunk.st[ST.s]) : 0;
}

/** Everything that stands for one entrance, from its ramp's chunks (mouth first). */
export function planEntranceMarks(run: string, chain: readonly RampLink[], toLocal: ToLocal): EntrancePlan {
  const plan: EntrancePlan = { run, paving: [], faces: [], boxes: [], gate: null };
  if (chain.length === 0) return plan;
  plan.paving = pavingOf(chain, toLocal);
  const b = ENTRANCE_BOARDS.value;
  for (const [spec, side, region] of [
    [b.banner, 1, "banner"],
    [b.keepOut, -1, "keepOut"],
  ] as const) {
    const p = rampPointAt(chain, spec.atM, toLocal);
    if (!p || isCrowded(p, spec.width / 2)) continue;
    parapetBoard(p, side, spec, region, plan.faces, plan.boxes);
  }
  const g = ETC_GATE.value;
  for (let d = g.fromM; d <= g.toM; d += g.stepM) {
    const p = rampPointAt(chain, d, toLocal);
    if (!p) break;
    if (p.chunk.structure === "tunnel" || isCrowded(p, 8)) continue;
    plan.gate = gateAt(chain, p, toLocal, plan.faces, plan.boxes, plan.paving);
    break;
  }
  return plan;
}

/** Whether a vehicle at `v` is at the gate: on its carriageway from BAR_TRIGGER before it to after it. */
export function isAtGate(gate: Pick<GatePlan, "at" | "travel" | "hw">, v: Vector3): boolean {
  const t = BAR_TRIGGER.value;
  const dx = v.x - gate.at.x;
  const dz = v.z - gate.at.z;
  const along = dx * gate.travel.x + dz * gate.travel.z;
  const across = Math.abs(dx * gate.travel.z - dz * gate.travel.x);
  return (
    along >= -t.beforeM &&
    along <= t.afterM &&
    across <= gate.hw + 0.5 &&
    Math.abs(v.y - gate.at.y) <= t.heightM
  );
}

/** UVs of a region's corners (bottom-left, bottom-right, top-right, top-left), the sheet loaded with flipY. */
function regionUv(region: SheetRegion): number[] {
  const [x, y, w, h] = ENTRANCE_SHEET.regions[region];
  const { width: W, height: H } = ENTRANCE_SHEET;
  const u0 = x / W;
  const u1 = (x + w) / W;
  const v0 = 1 - (y + h) / H;
  const v1 = 1 - y / H;
  return [u0, v0, u1, v0, u1, v1, u0, v1];
}

type Arrays = { position: number[]; normal: number[]; color: number[]; uv: number[] };
const arrays = (): Arrays => ({ position: [], normal: [], color: [], uv: [] });

function pushQuad(
  out: Arrays,
  corners: readonly Vector3[],
  facing: Vector3,
  colour: Color | null,
  uv: number[] | null,
): void {
  const [a, b, , d] = corners;
  const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(d, a)).normalize();
  // Counter-clockwise seen from where the face looks; the normal turned with it.
  const isFlipped = n.dot(facing) < 0;
  if (isFlipped) n.negate();
  for (const i of isFlipped ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) {
    const p = corners[i];
    out.position.push(p.x, p.y, p.z);
    out.normal.push(n.x, n.y, n.z);
    if (colour) out.color.push(colour.r, colour.g, colour.b);
    if (uv) out.uv.push(uv[i * 2], uv[i * 2 + 1]);
  }
}

function pushBox(out: Arrays, b: Box): void {
  const colour = new Color(b.colour);
  const [x, y, z] = b.axes;
  const [hx, hy, hz] = b.half;
  const at = (sx: number, sy: number, sz: number) =>
    b.centre
      .clone()
      .addScaledVector(x, sx * hx)
      .addScaledVector(y, sy * hy)
      .addScaledVector(z, sz * hz);
  const faces: Array<[number, number, number][]> = [
    [
      [1, -1, -1],
      [1, -1, 1],
      [1, 1, 1],
      [1, 1, -1],
    ],
    [
      [-1, -1, 1],
      [-1, -1, -1],
      [-1, 1, -1],
      [-1, 1, 1],
    ],
    [
      [-1, 1, -1],
      [1, 1, -1],
      [1, 1, 1],
      [-1, 1, 1],
    ],
    [
      [-1, -1, 1],
      [1, -1, 1],
      [1, -1, -1],
      [-1, -1, -1],
    ],
    [
      [1, -1, 1],
      [-1, -1, 1],
      [-1, 1, 1],
      [1, 1, 1],
    ],
    [
      [-1, -1, -1],
      [1, -1, -1],
      [1, 1, -1],
      [-1, 1, -1],
    ],
  ];
  for (const f of faces) {
    const corners = f.map(([sx, sy, sz]) => at(sx, sy, sz));
    const middle = corners.reduce((m, c) => m.add(c), new Vector3()).multiplyScalar(0.25);
    pushQuad(out, corners, middle.sub(b.centre), colour, null);
  }
}

function geometryOf(a: Arrays, withColour: boolean, withUv: boolean): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(a.position, 3));
  g.setAttribute("normal", new Float32BufferAttribute(a.normal, 3));
  if (withColour) g.setAttribute("color", new Float32BufferAttribute(a.color, 3));
  if (withUv) g.setAttribute("uv", new Float32BufferAttribute(a.uv, 2));
  g.computeBoundingSphere();
  return g;
}

/** The bar: a thin box from the hinge (origin) out along +x, its sides striped from the sheet. */
function barGeometry(length: number): BufferGeometry {
  const g = new BoxGeometry(length, 0.07, 0.05).translate(length / 2, 0, 0);
  const [u0, v0, u1, , , v1] = regionUv("barStripes");
  const uv = g.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
  return g;
}

/** Built from the plans: the meshes in the scene, the bars and their angles. */
type Built = {
  meshes: Mesh[];
  bars: Array<{ gate: GatePlan; hinge: Object3D; bar: Mesh; angle: number }>;
};

/** Re-plan after the player moved this far (or a tile came in, or the entrances changed). */
const MOVE_M = 150;
/** Entrances within this distance of the player stand. */
const REACH_M = 700;
/** The ramp is followed this far from its mouth. */
const RAMP_M = ETC_GATE.value.toM + 20;

export class EntranceMarks {
  private readonly structure = new MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.75,
    metalness: 0.1,
  });
  private faceMaterial: MeshStandardNodeMaterial | null = null;
  private built: Built = { meshes: [], bars: [] };
  private planned: { lat: number; lon: number; version: number; entrances: number } | null = null;

  constructor(private readonly scene: Scene) {
    new TextureLoader().loadAsync(sheetUrl).then(
      (t) => {
        t.colorSpace = SRGBColorSpace;
        t.anisotropy = 4;
        this.faceMaterial = new MeshStandardNodeMaterial({
          map: t,
          roughness: 0.55,
          metalness: 0,
          alphaTest: 0.5,
        });
        this.planned = null;
      },
      (error: unknown) => warn("entrance_marks_texture_failed", { error: String(error) }),
    );
  }

  /**
   * Every frame: re-plan when the player moved MOVE_M, a tile came in or the entrances changed;
   * lift or lower the bars for the vehicles at their gates.
   */
  update(
    entrances: readonly XwEntrance[],
    rampFrom: (run: string, maxM: number) => RampLink[],
    place: GeoToLocal,
    tileVersion: number,
    geo: { lat: number; lon: number },
    vehicles: readonly Vector3[],
    dt: number,
  ): void {
    const last = this.planned;
    const hasMoved =
      !last || Math.hypot((geo.lat - last.lat) * 111_000, (geo.lon - last.lon) * 90_000) > MOVE_M;
    const isNew = last !== null && (last.version !== tileVersion || last.entrances !== entrances.length);
    if (this.faceMaterial && (hasMoved || isNew)) {
      this.planned = { ...geo, version: tileVersion, entrances: entrances.length };
      this.rebuild(entrances, rampFrom, place, geo);
    }
    const g = ETC_GATE.value.bar;
    const open = (g.openDeg * Math.PI) / 180;
    const step = ((g.degPerS * Math.PI) / 180) * dt;
    for (const b of this.built.bars) {
      const isWanted = vehicles.some((v) => isAtGate(b.gate, v));
      const target = isWanted ? open : 0;
      const next = b.angle + Math.max(-step, Math.min(step, target - b.angle));
      if (next === b.angle) continue;
      b.angle = next;
      b.bar.rotation.z = next;
    }
  }

  /** The frame moved (floating origin): stand everything again in the new frame. */
  reanchor(): void {
    this.planned = null;
  }

  /** What stands now, for the review hooks and tests. */
  counts(): { entrances: number; gates: number; open: number } {
    return {
      entrances: this.built.meshes.length > 0 ? this.lastEntrances : 0,
      gates: this.built.bars.length,
      open: this.built.bars.filter((b) => b.angle > 0.1).length,
    };
  }

  private lastEntrances = 0;

  private rebuild(
    entrances: readonly XwEntrance[],
    rampFrom: (run: string, maxM: number) => RampLink[],
    place: GeoToLocal,
    geo: { lat: number; lon: number },
  ): void {
    // Rebuilt rarely (a move of MOVE_M, a tile): the old meshes go for good (retireObject, M1).
    for (const m of this.built.meshes) {
      m.geometry.dispose();
      retireObject(m);
    }
    for (const b of this.built.bars) {
      b.bar.geometry.dispose();
      retireObject(b.hinge);
    }
    this.built = { meshes: [], bars: [] };
    const toLocal: ToLocal = (lat, lon, z) => place.frame.toLocal(lat, lon, place.ellipsoidal(lat, lon, z));
    const solid = arrays();
    const faces = arrays();
    let n = 0;
    for (const e of entrances) {
      const isNear = Math.hypot((e.lat - geo.lat) * 111_000, (e.lon - geo.lon) * 90_000) <= REACH_M;
      if (!isNear) continue;
      const plan = planEntranceMarks(e.run, rampFrom(e.run, RAMP_M), toLocal);
      if (plan.paving.length === 0 && plan.faces.length === 0) continue;
      n++;
      for (const q of plan.paving) {
        if (q.region) pushQuad(faces, q.corners, q.facing, null, regionUv(q.region));
        else pushQuad(solid, q.corners, q.facing, new Color(q.colour ?? PAVING_WHITE), null);
      }
      for (const q of plan.faces) pushQuad(faces, q.corners, q.facing, null, regionUv(q.region ?? "banner"));
      for (const b of plan.boxes) pushBox(solid, b);
      if (plan.gate && this.faceMaterial) {
        const gate = plan.gate;
        const hinge = new Object3D();
        hinge.position.copy(gate.pivot);
        const z = new Vector3().crossVectors(gate.across, UP);
        hinge.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(gate.across, UP, z));
        const bar = new Mesh(barGeometry(gate.length), this.faceMaterial);
        bar.castShadow = true;
        hinge.add(bar);
        this.scene.add(hinge);
        this.built.bars.push({ gate, hinge, bar, angle: 0 });
      }
    }
    this.lastEntrances = n;
    if (solid.position.length > 0) {
      const mesh = new Mesh(geometryOf(solid, true, false), this.structure);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.built.meshes.push(mesh);
    }
    if (faces.position.length > 0 && this.faceMaterial) {
      const mesh = new Mesh(geometryOf(faces, false, true), this.faceMaterial);
      mesh.receiveShadow = true;
      this.built.meshes.push(mesh);
    }
    for (const m of this.built.meshes) this.scene.add(m);
  }
}
