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
} from "../gpu";
import { attribute, texture, uv as uvNode, vec3 } from "../gpu/shader";
import { MeshStandardNodeMaterial } from "../gpu";
import sheetUrl from "../../assets/expressway/entrance/entrance.png?url";
import { PARAPET_HEIGHT, PARAPET_WIDTH } from "../expressway/assumptions";
import { ST, type XwChunk, type XwEntrance } from "../expressway/format";
import { TOLL_BOOTHS_PATH, TollBoothFileSchema, type TollBooth } from "../expressway/tollBooths";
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
import { facadeUniforms } from "./facade";
import { StreetMaterial } from "./streetLights";
import { weathered } from "./streetWear";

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
    keepOut: [0, 472, 1136, 379],
    etcBoard: [1152, 472, 896, 384],
    roadText: [0, 872, 736, 152],
    barStripes: [768, 880, 1280, 64],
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
  /** Radiance at night over the face's albedo (GLOW): 0 for paint, which the street lamps light. */
  glow?: number;
  /** UVs of the corners in the region, 0–1 each way (default the whole region). */
  uv?: [number, number, number, number];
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
  /** Where it was placed from: the OSM 料金所 on the ramp, or the assumed range (ETC_GATE.fromM…toM). */
  from: "osm" | "assumed";
};
export type EntrancePlan = {
  run: string;
  paving: Quad[];
  faces: Quad[];
  boxes: Box[];
  gate: GatePlan | null;
};

const PAVING_LIFT = 0.025;
/**
 * The sizes of what stands there that decide where it stands (m), one flat table of plain numbers.
 * Named so the Mac edition reads the same values (native/ExpresswayRules.cmake).
 */
export const MARKS_SHAPE = {
  // The travel at a point is taken from this far before it to this far after it.
  travelReach: 1.5,
  // The checks keep this far off the wall, and each edge row this much narrower than its shoulder
  // (never narrower than the least); the blocks across the ends are about this wide.
  pavingEdge: 0.1,
  rowMargin: 0.25,
  rowLeast: 0.15,
  endBlock: 0.8,
  textOverPaving: 0.002,
  // A mouth board: its near end off the wall's face, its far end off the shoulder's inner edge, its
  // thickness, its face before its middle, its posts' side, their distance from its ends and behind
  // it, and how far inside the wall's face a post still stands on the wall.
  boardWallGap: 0.04,
  boardShoulderGap: 0.1,
  boardThick: 0.03,
  boardFace: 0.016,
  postSide: 0.06,
  postEnd: 0.25,
  postBehind: 0.05,
  postOnWall: 0.02,
  // The gate: the room it needs clear of a shared slab, its beam along the ramp, the board before the
  // beam's middle, its thickness and its face before that.
  gateRoom: 8,
  beamAlong: 0.4,
  etcBoardBefore: 0.22,
  etcBoardThick: 0.04,
  etcBoardFace: 0.021,
  // The cabinet: off the wall, before the beam, its size (across, up, along), and the bar's hinge on
  // the lane's side of it. The bar's tip stays this far off the far wall.
  cabinetWallGap: 0.3,
  cabinetBefore: 0.3,
  cabinetAcross: 0.36,
  cabinetUp: 1.1,
  cabinetAlong: 0.45,
  hingeFromCabinet: 0.2,
  barTipGap: 0.3,
  // The bar's section (up, along the ramp), and how far past the carriageway's edge a vehicle is still
  // on the ramp for it.
  barUp: 0.07,
  barAlong: 0.05,
  barBeside: 0.5,
} as const;
/**
 * The faces' glow at night, over their albedo. The ETC board is lit from inside (as the 案内標識 of an
 * entrance are); the boards at the mouth are lit by the lamps there, which the game does not place,
 * so they glow a little. Without it all three were dark and unreadable at 20:00 (round 1 on the Mac).
 * The steel only a little, to read about as the 壁高欄 beside it (0.12 with the lamps' light was white,
 * round 3 on the Mac; 0.015 left it under the wall and the posts near black, round 4).
 */
const GLOW = { etc: 0.9, boards: 0.35, bar: 0.4, structure: 0.05 } as const;
const GLOW_ATTRIBUTE = "entranceGlow";
/** A bar turned up by more than this (rad) counts as open (EntranceMarks.counts). */
const BAR_OPEN_RAD = 0.1;
/** The painted 「ETC」 is cut into strips this long along the lane, so it bends with the ramp. */
const TEXT_STRIP_M = 0.5;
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
  const a = at(s - MARKS_SHAPE.travelReach);
  const b = at(s + MARKS_SHAPE.travelReach);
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
  const { pavingEdge, rowMargin, rowLeast, endBlock } = MARKS_SHAPE;
  const edge = hw - pavingEdge;
  // Each edge row stays on its shoulder, clear of the 車道外側線 (0.20 m wide at the shoulder's inner
  // edge): on a ramp's 0.5 m right shoulder the row is narrower (it covered the line, 汐留 round 1).
  const rowL = Math.max(rowLeast, Math.min(across, first.chunk.shoulderL - rowMargin));
  const rowR = Math.max(rowLeast, Math.min(across, first.chunk.shoulderR - rowMargin));
  // Along both edges.
  for (let d = fromM, i = 0; d < toM - 1e-6; d += along, i++) {
    const d1 = Math.min(toM, d + along);
    tile(d, d1, edge, edge - rowL, i % 2 === 0 ? PAVING_YELLOW : PAVING_WHITE);
    tile(d, d1, -edge + rowR, -edge, i % 2 === 0 ? PAVING_WHITE : PAVING_YELLOW);
  }
  // Across both ends, between the edge rows.
  const innerL = edge - rowL;
  const innerR = -edge + rowR;
  const n = Math.max(2, Math.round((innerL - innerR) / endBlock));
  const w = (innerL - innerR) / n;
  for (const [d0, k] of [
    [fromM, 1],
    [toM - across, 0],
  ] as const) {
    for (let j = 0; j < n; j++) {
      const u0 = innerL - j * w;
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

/** The far post of a mouth board keeps this far off the 外側線 (m). */
const POST_CLEAR_M = 0.35;
/** The two posts of a mouth board stand at least this far apart (m). */
const MIN_POST_GAP_M = 0.6;

/**
 * A board on a 壁高欄 at the mouth, turned toward the cars coming in: its near end on the parapet's
 * inner face, its far end swung out over the shoulder by ENTRANCE_BOARDS.turnDeg (never past the
 * shoulder's inner edge, so it stays out of the lane). Why turned: flat along the wall, both boards
 * were seen edge-on from the street (the 「はいっちゃだめ」 could not be read 8 m before the mouth,
 * round 1 on the Mac). Two posts behind it: on the parapet's top, or on the shoulder where the board
 * has left the wall.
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
  const m = MARKS_SHAPE;
  const { liftM, turnDeg } = ENTRANCE_BOARDS.value;
  const shoulder = side === 1 ? p.chunk.shoulderL : p.chunk.shoulderR;
  const maxTurn = Math.asin(Math.min(1, Math.max(0, shoulder - m.boardShoulderGap) / size.width));
  const turn = Math.min((turnDeg * Math.PI) / 180, maxTurn);
  const wallward = leftOf(p.travel).multiplyScalar(side);
  // From the near end to the far one, and the face's normal (into the lane and back toward the street).
  const dir = p.travel.clone().multiplyScalar(Math.cos(turn)).addScaledVector(wallward, -Math.sin(turn));
  const normal = wallward.clone().multiplyScalar(-Math.cos(turn)).addScaledVector(p.travel, -Math.sin(turn));
  const y = ph + liftM + size.height / 2;
  const near = offset(p, side * (p.hw - m.boardWallGap), y).addScaledVector(
    p.travel,
    (-size.width / 2) * Math.cos(turn),
  );
  const centre = near.clone().addScaledVector(dir, size.width / 2);
  // Seen from the front, "right" along the board: the far end for the left board, the near one for the right.
  const along = dir.clone().multiplyScalar(side);
  const hx = size.width / 2;
  const hy = size.height / 2;
  const front = centre.clone().addScaledVector(normal, m.boardFace);
  const corner = (x: number, yy: number) =>
    front
      .clone()
      .addScaledVector(along, x)
      .add(new Vector3(0, yy, 0));
  faces.push({
    corners: [corner(-hx, -hy), corner(hx, -hy), corner(hx, hy), corner(-hx, hy)],
    facing: normal,
    region,
    glow: GLOW.boards,
  });
  boxes.push(box(centre, along, normal, [size.width, size.height, m.boardThick], BOARD_BACK));
  const postTo = ph + liftM + size.height;
  // The posts, by distance from the near end. The far one keeps POST_CLEAR_M off the shoulder's
  // inner edge (the 外側線): at the full swing it stood right beside the line (round 2, 汐留).
  const sin = Math.sin(turn);
  const farMax = sin > 1e-6 ? (shoulder - m.boardWallGap - POST_CLEAR_M) / sin : size.width;
  const far = Math.min(size.width - m.postEnd, Math.max(m.postEnd + MIN_POST_GAP_M, farMax));
  for (const t of [m.postEnd, far]) {
    const foot = near.clone().addScaledVector(dir, t).addScaledVector(normal, -m.postBehind);
    // On the parapet's top while within its width, else down to the shoulder.
    const inward = foot.clone().sub(p.pos).dot(wallward);
    const postFrom = inward >= p.hw - m.postOnWall ? ph : 0;
    const c = foot.setY(p.pos.y + (postFrom + postTo) / 2);
    boxes.push(box(c, along, normal, [m.postSide, postTo - postFrom, m.postSide], POST));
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
): Omit<GatePlan, "from"> {
  const g = ETC_GATE.value;
  const m = MARKS_SHAPE;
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
  boxes.push(box(beamCentre, right, p.travel, [2 * legU + g.legM, g.beamDepthM, m.beamAlong], STEEL));
  // The board on the beam's face toward the cars coming up, over the lane's centre.
  const { width, height } = g.board;
  const c = p.chunk;
  const laneU = p.hw - c.shoulderL - (c.lanes * c.laneWidth) / 2;
  const boardCentre = offset(p, laneU, g.clearM + g.beamDepthM / 2).addScaledVector(back, m.etcBoardBefore);
  boxes.push(box(boardCentre, right, p.travel, [width, height, m.etcBoardThick], BOARD_BACK));
  const front = boardCentre.clone().addScaledVector(back, m.etcBoardFace);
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
    glow: GLOW.etc,
  });
  // The cabinet on the left shoulder, the bar hinged on its side toward the lane.
  const cabU = p.hw - m.cabinetWallGap;
  const cab = offset(p, cabU, m.cabinetUp / 2).addScaledVector(back, m.cabinetBefore);
  boxes.push(box(cab, right, p.travel, [m.cabinetAcross, m.cabinetUp, m.cabinetAlong], CABINET));
  const pivotU = cabU - m.hingeFromCabinet;
  const pivot = offset(p, pivotU, g.bar.pivotM).addScaledVector(back, m.cabinetBefore);
  const length = Math.min(g.bar.maxLengthM, pivotU - (-p.hw + m.barTipGap));
  // 「ETC」 on the lane before the gate: its foot toward the cars coming up.
  const t = ETC_ROAD_TEXT.value;
  const d = chain.length > 0 ? dOf(chain, p) : 0;
  const h = t.across / 2;
  const d0 = d - t.beforeM - t.along;
  const n = Math.max(1, Math.round(t.along / TEXT_STRIP_M));
  const strips: Quad[] = [];
  const lift = PAVING_LIFT + m.textOverPaving;
  for (let i = 0; i < n; i++) {
    const a = rampPointAt(chain, d0 + (t.along * i) / n, toLocal);
    const b = rampPointAt(chain, d0 + (t.along * (i + 1)) / n, toLocal);
    if (!a || !b || isCrowded(a, 0) || isCrowded(b, 0)) break;
    strips.push({
      corners: [
        offset(a, laneU + h, lift),
        offset(a, laneU - h, lift),
        offset(b, laneU - h, lift),
        offset(b, laneU + h, lift),
      ],
      facing: UP,
      region: "roadText",
      uv: [0, i / n, 1, (i + 1) / n],
    });
  }
  // All of it or none: half a word on the lane would be worse.
  if (strips.length === n) paving.push(...strips);
  return { d, at: p.pos.clone(), travel: p.travel.clone(), hw: p.hw, pivot, across: right, length };
}

/** The distance from the mouth of a point on the chain. */
function dOf(chain: readonly RampLink[], p: Pick<RampPoint, "chunk" | "s">): number {
  const link = chain.find((l) => l.chunk === p.chunk);
  return link ? link.d0 + (p.s - p.chunk.st[ST.s]) : 0;
}

/**
 * The ramp is followed this far from its mouth: past the farthest booth of the shipped entrances
 * (汐留, 202 m up its ramp in OSM) and the assumed range.
 */
const RAMP_LEAST_M = 260;
const RAMP_PAST_M = 20;
const RAMP_M = Math.max(ETC_GATE.value.toM + RAMP_PAST_M, RAMP_LEAST_M);
/** An OSM 料金所 counts as on the ramp within this far off its carriageway's edge (m): booths are points
 * on the centre line, or on a booth island beside it. */
const BOOTH_REACH_M = 3;
/** Where the booth's own spot cannot take the gantry, it moves at most this far along the ramp (m). */
const BOOTH_SHIFT_M = 24;

/** Everything that stands for one entrance, from its ramp's chunks (mouth first). */
export function planEntranceMarks(
  run: string,
  chain: readonly RampLink[],
  toLocal: ToLocal,
  booths: readonly Pick<TollBooth, "lat" | "lon">[] = [],
): EntrancePlan {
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
  const booth = boothAlong(chain, booths, toLocal);
  const tries: Array<{ d: number; from: GatePlan["from"] }> = [];
  if (booth !== null) {
    // At the booth, else the nearest open spot round it (a shared slab, a tunnel), nearer ones first.
    for (let k = 0; k * g.stepM <= BOOTH_SHIFT_M; k++) {
      for (const d of k === 0 ? [booth] : [booth + k * g.stepM, booth - k * g.stepM]) {
        if (d >= g.fromM) tries.push({ d, from: "osm" });
      }
    }
  }
  for (let d = g.fromM; d <= g.toM; d += g.stepM) tries.push({ d, from: "assumed" });
  for (const { d, from } of tries) {
    const p = rampPointAt(chain, d, toLocal);
    if (!p) continue;
    if (p.chunk.structure === "tunnel" || isCrowded(p, MARKS_SHAPE.gateRoom)) continue;
    const gate = gateAt(chain, p, toLocal, plan.faces, plan.boxes, plan.paving);
    plan.gate = { ...gate, from };
    break;
  }
  return plan;
}

/**
 * How far up the ramp (m from the mouth) an OSM 料金所 stands on it, or null where none is within
 * BOOTH_REACH_M of its centre line: the nearest booth to the ramp, sampled every metre.
 */
export function boothAlong(
  chain: readonly RampLink[],
  booths: readonly Pick<TollBooth, "lat" | "lon">[],
  toLocal: ToLocal,
): number | null {
  if (chain.length === 0 || booths.length === 0) return null;
  const mouth = rampPointAt(chain, 0, toLocal);
  if (!mouth) return null;
  // Only the booths within reach of the ramp at all (a ramp is short; the city has 150 booths).
  const near = booths
    .map((b) => toLocal(b.lat, b.lon, 0))
    .filter((v) => Math.hypot(v.x - mouth.pos.x, v.z - mouth.pos.z) <= RAMP_M + 50);
  if (near.length === 0) return null;
  let best: { d: number; gap: number } | null = null;
  for (let d = 0; d <= RAMP_M; d += 1) {
    const p = rampPointAt(chain, d, toLocal);
    if (!p) break;
    for (const v of near) {
      const gap = Math.hypot(v.x - p.pos.x, v.z - p.pos.z);
      if (gap <= p.hw + BOOTH_REACH_M && (!best || gap < best.gap)) best = { d, gap };
    }
  }
  return best ? best.d : null;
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
    across <= gate.hw + MARKS_SHAPE.barBeside &&
    Math.abs(v.y - gate.at.y) <= t.heightM
  );
}

/** UVs of a region's corners (bottom-left, bottom-right, top-right, top-left), the sheet loaded with flipY. */
function regionUv(region: SheetRegion, part: [number, number, number, number] = [0, 0, 1, 1]): number[] {
  const [x, y, w, h] = ENTRANCE_SHEET.regions[region];
  const { width: W, height: H } = ENTRANCE_SHEET;
  // A pixel and a half inside the region's edge: the filtering never reads past it.
  const inset = 1.5;
  const x0 = x + inset;
  const x1 = x + w - inset;
  const y0 = y + h - inset;
  const y1 = y + inset;
  const [p0, q0, p1, q1] = part;
  const u0 = (x0 + (x1 - x0) * p0) / W;
  const u1 = (x0 + (x1 - x0) * p1) / W;
  const v0 = 1 - (y0 + (y1 - y0) * q0) / H;
  const v1 = 1 - (y0 + (y1 - y0) * q1) / H;
  return [u0, v0, u1, v0, u1, v1, u0, v1];
}

type Arrays = { position: number[]; normal: number[]; color: number[]; uv: number[]; glow: number[] };
const arrays = (): Arrays => ({ position: [], normal: [], color: [], uv: [], glow: [] });

function pushQuad(
  out: Arrays,
  corners: readonly Vector3[],
  facing: Vector3,
  colour: Color | null,
  uv: number[] | null,
  glow: number | null = null,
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
    if (glow !== null) out.glow.push(glow);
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

function geometryOf(a: Arrays, withColour: boolean, withUv: boolean, withGlow = false): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(a.position, 3));
  g.setAttribute("normal", new Float32BufferAttribute(a.normal, 3));
  if (withColour) g.setAttribute("color", new Float32BufferAttribute(a.color, 3));
  if (withUv) g.setAttribute("uv", new Float32BufferAttribute(a.uv, 2));
  if (withGlow) g.setAttribute(GLOW_ATTRIBUTE, new Float32BufferAttribute(a.glow, 1));
  g.computeBoundingSphere();
  return g;
}

/** The bar: a thin box from the hinge (origin) out along +x, its sides striped from the sheet. */
function barGeometry(length: number): BufferGeometry {
  const { barUp, barAlong } = MARKS_SHAPE;
  const g = new BoxGeometry(length, barUp, barAlong).translate(length / 2, 0, 0);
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

export class EntranceMarks {
  /**
   * The 門型, cabinet, posts and board backs: a plain material, as the decks' 壁高欄 beside them, with
   * a faint glow at night (GLOW.structure). Round 2 on the Mac: near black at night (15 of 255).
   * Round 3: under StreetMaterial the beam stood up to the deck lamps' heads and went white (236 at
   * night, 195 by day; the walls beside it 36–68), so the lamps' light is not taken.
   */
  private readonly structure = new MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.75,
    metalness: 0.1,
  });
  /** The checks: paint on the road, lit by the street lamps and wet with it as the 区画線 are. */
  private readonly paving = new StreetMaterial("paint", {
    vertexColors: true,
    roughness: 0.7,
    emissive: 0x111111,
  });
  private faceMaterial: MeshStandardNodeMaterial | null = null;
  private barMaterial: StreetMaterial | null = null;
  private textMaterial: StreetMaterial | null = null;
  private built: Built = { meshes: [], bars: [] };
  private planned: { lat: number; lon: number; version: number; entrances: number } | null = null;
  /** The OSM 料金所 (empty until loaded, or if the file fails: the gates then stand at the assumed range). */
  private booths: readonly TollBooth[] = [];

  constructor(private readonly scene: Scene) {
    // The gate's own lights and the lamps at the mouth (which the game does not place) keep the
    // steel and posts from going black: all of it glows as the steel does, so the darker posts
    // (11 of 255 at night by their own colour, round 4) read as well as the beam.
    const steel = new Color(STEEL);
    weathered(this.structure, { dirt: 0.8, rust: 0.35, splash: false });
    this.structure.emissiveNode = vec3(steel.r, steel.g, steel.b)
      .mul(GLOW.structure)
      .mul(facadeUniforms.uNight);
    new TextureLoader().loadAsync(sheetUrl).then(
      (t) => {
        t.colorSpace = SRGBColorSpace;
        t.anisotropy = 4;
        // Rough, so the white boards do not wash out in the sun (汐留 by day, round 2).
        const faces = new MeshStandardNodeMaterial({ map: t, roughness: 0.85, metalness: 0, alphaTest: 0.5 });
        // Lit faces at night: the board's own colours, by its glow, once the sun is down.
        faces.emissiveNode = texture(t, uvNode())
          .rgb.mul(attribute<"float">(GLOW_ATTRIBUTE, "float"))
          .mul(facadeUniforms.uNight);
        this.faceMaterial = faces;
        // The bar's stripes are retroreflective: a little glow at night, or the closed bar is lost.
        const bar = new StreetMaterial("concrete", { map: t, roughness: 0.5, metalness: 0 });
        bar.emissiveNode = texture(t, uvNode()).rgb.mul(GLOW.bar).mul(facadeUniforms.uNight);
        this.barMaterial = bar;
        this.textMaterial = new StreetMaterial("paint", {
          map: t,
          alphaTest: 0.5,
          roughness: 0.7,
          emissive: 0x222222,
        });
        this.planned = null;
      },
      (error: unknown) => warn("entrance_marks_texture_failed", { error: String(error) }),
    );
    void this.loadBooths();
  }

  private async loadBooths(): Promise<void> {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}${TOLL_BOOTHS_PATH}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // A toll_gantry is a free-flow gantry with no bar: only the booths take the gate.
      this.booths = TollBoothFileSchema.parse(await res.json()).booths.filter((b) => b.kind === "booth");
      this.planned = null;
    } catch (error) {
      warn("toll_booths_failed", { error: String(error) });
    }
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
      open: this.built.bars.filter((b) => b.angle > BAR_OPEN_RAD).length,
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
    const paint = arrays();
    const faces = arrays();
    const text = arrays();
    let n = 0;
    for (const e of entrances) {
      const isNear = Math.hypot((e.lat - geo.lat) * 111_000, (e.lon - geo.lon) * 90_000) <= REACH_M;
      if (!isNear) continue;
      const plan = planEntranceMarks(e.run, rampFrom(e.run, RAMP_M), toLocal, this.booths);
      if (plan.paving.length === 0 && plan.faces.length === 0) continue;
      n++;
      for (const q of plan.paving) {
        if (q.region) pushQuad(text, q.corners, q.facing, null, regionUv(q.region, q.uv));
        else pushQuad(paint, q.corners, q.facing, new Color(q.colour ?? PAVING_WHITE), null);
      }
      for (const q of plan.faces)
        pushQuad(faces, q.corners, q.facing, null, regionUv(q.region ?? "banner", q.uv), q.glow ?? 0);
      for (const b of plan.boxes) pushBox(solid, b);
      if (plan.gate && this.barMaterial) {
        const gate = plan.gate;
        const hinge = new Object3D();
        hinge.position.copy(gate.pivot);
        const z = new Vector3().crossVectors(gate.across, UP);
        hinge.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(gate.across, UP, z));
        const bar = new Mesh(barGeometry(gate.length), this.barMaterial);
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
    if (paint.position.length > 0) {
      const mesh = new Mesh(geometryOf(paint, true, false), this.paving);
      mesh.receiveShadow = true;
      this.built.meshes.push(mesh);
    }
    if (faces.position.length > 0 && this.faceMaterial) {
      const mesh = new Mesh(geometryOf(faces, false, true, true), this.faceMaterial);
      mesh.receiveShadow = true;
      this.built.meshes.push(mesh);
    }
    if (text.position.length > 0 && this.textMaterial) {
      const mesh = new Mesh(geometryOf(text, false, true), this.textMaterial);
      mesh.receiveShadow = true;
      this.built.meshes.push(mesh);
    }
    for (const m of this.built.meshes) this.scene.add(m);
  }
}
