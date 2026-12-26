import type { Object3D } from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import { warn } from "../log";
import { sharedDraco } from "../render/draco";
import { cellUv, type Chunk, GeometryWriter, linear } from "./chainGeometry";
import { chainDetail } from "./chainDetail";
import { CHAIN_IDS, CHAIN_SHEET, CHAINS, type ChainSpot } from "./chainSpotsData";
import { artGlow, type BoxPart, GLASS, type PartRole } from "./chainSpotsPlan";
import { texturedParts } from "./modelParts";
import { isWorn, wornStuff } from "./postLook";

/**
 * The made-up chains' places from models (scripts/blender/chain_parts.py → public/models/chain_parts.glb):
 * the plan's boxes (chainSpotsPlan.ts) say where a thing stands and how large it is, and here each is built
 * of the parts that fit it. A store's front is as many panes as it is wide, a canopy's edge a run of its lit
 * box along each side. What is seen through the panes, where the door is and which notices hang there goes by
 * the place, so that two stores of one chain are not the same shop.
 */

type Vec3 = [number, number, number];
export type Face = {
  /** What it shows: a material's name in the glb. */
  mat: string;
  isWorn: boolean;
  colour: Vec3;
  pos: ArrayLike<number>;
  nor: ArrayLike<number>;
  uvs: ArrayLike<number>;
  idx: ArrayLike<number>;
};
/** The glb's nodes by name, each in its own frame. */
export type ChainParts = ReadonlyMap<string, readonly Face[]>;

/** The nodes the game asks for (tests/chainParts.test.ts holds the glb to them). */
export const PART_NODES = [
  "Fascia",
  "FasciaCapL",
  "FasciaCapR",
  "FasciaCorner",
  "Window",
  "Poster",
  "Door",
  "Bins",
  "SignConv",
  "SignPark",
  "SignFuel",
  "PayMachine",
  "Pillar",
  "Island",
  "Pump",
  "CanopyLamp",
  "Soffit",
  "Roof",
] as const;
type PartNode = (typeof PART_NODES)[number];

export function chainParts(scene: Object3D): ChainParts {
  const parts = new Map<string, Face[]>();
  for (const name of PART_NODES) {
    const node = scene.getObjectByName(name);
    if (!node) throw new Error(`chain_parts.glb has no ${name}`);
    const faces = texturedParts(node).map(({ geometry, material }): Face => {
      const { r, g, b } = material.color;
      return {
        mat: material.name,
        isWorn: isWorn(material.name),
        colour: [r, g, b],
        pos: geometry.getAttribute("position").array,
        nor: geometry.getAttribute("normal").array,
        uvs: geometry.getAttribute("uv").array,
        idx: geometry.index!.array,
      };
    });
    chainDetail(name, faces);
    parts.set(name, faces);
  }
  return parts;
}

/** Null, said in the log, when the glb cannot be had: the places stay boxes. */
export async function loadChainParts(): Promise<ChainParts | null> {
  try {
    const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
    const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/chain_parts.glb`);
    return chainParts(gltf.scene);
  } catch (e) {
    warn("chain_parts_model_failed", { error: String(e) });
    return null;
  }
}

type Uv = [number, number, number, number];
/** One part to be written: where, how large, and what its faces show. */
type Lay = {
  /** Its origin, from the box's foot: along the box's right, up, and along its facing (m). */
  at?: Vec3;
  scale?: Vec3;
  /** Quarter turns about the upright axis, from the box's facing. */
  turn?: 0 | 1 | 2 | 3;
  /** The cell (or a piece of it) its Band, Pole, Panel or Pane shows. */
  shows?: Uv;
  /** Light at night of what it shows, and of its Art. */
  glow?: number;
  artGlow?: number;
  /** A sign's second face. */
  panel?: Uv;
  panelGlow?: number;
  /** What its Pane and its Art show is behind glass. */
  isIndoors?: boolean;
};

/** A shop seen from the street by day: its lamps are far weaker than the sky. */
const INDOORS: Vec3 = [0.5, 0.5, 0.5];
const LAMP_GLOW = 2;
/** Panels under a canopy take its lamps' light. */
const SHEET_GLOW = 0.1;
const SHOWS = new Set(["Band", "Pole", "Panel", "Pane"]);
const GLASSY = new Set(["Pane", "Pole", "Panel", "Band"]);
const WHITE: Vec3 = [1, 1, 1];

class Place {
  readonly sheet = new GeometryWriter();
  readonly worn = new GeometryWriter();
  private readonly ground: Vec3;
  private readonly plain: readonly [number, number];
  readonly row: number;

  constructor(
    readonly spot: ChainSpot,
    private readonly models: ChainParts,
  ) {
    this.row = CHAIN_IDS.indexOf(spot.chain);
    this.ground = linear(Number.parseInt(CHAINS[spot.chain].ground.slice(1), 16));
    const [u0, v0, u1, v1] = cellUv("white", 0);
    this.plain = [(u0 + u1) / 2, (v0 + v1) / 2];
  }

  /** A part in a box's frame: its foot's middle, x to the right of who looks at its front. */
  lay(
    name: PartNode,
    box: BoxPart,
    { at = [0, 0, 0], scale = [1, 1, 1], turn = 0, ...what }: Lay = {},
  ): void {
    const long = Math.hypot(box.fx, box.fz) || 1;
    // Facing and right of the box, then of the part turned in it.
    const f = [box.fx / long, box.fz / long];
    const r = [f[1], -f[0]];
    const turned = [f, r, [-f[0], -f[1]], [-r[0], -r[1]]][turn];
    const right = [turned[1], -turned[0]];
    const ox = box.x + r[0] * at[0] + f[0] * at[2];
    const oy = box.y + at[1];
    const oz = box.z + r[1] * at[0] + f[1] * at[2];
    for (const face of this.models.get(name) ?? []) {
      const out = face.isWorn ? this.worn : this.sheet;
      const look = this.look(face, what);
      const first: number[] = [];
      for (let i = 0; i < face.pos.length / 3; i++) {
        const [x, y, z] = [
          face.pos[i * 3] * scale[0],
          face.pos[i * 3 + 1] * scale[1],
          face.pos[i * 3 + 2] * scale[2],
        ];
        const [nx, ny, nz] = [
          face.nor[i * 3] / scale[0],
          face.nor[i * 3 + 1] / scale[1],
          face.nor[i * 3 + 2] / scale[2],
        ];
        const n = Math.hypot(nx, ny, nz) || 1;
        const [u, v] = look.uv(face.uvs[i * 2], face.uvs[i * 2 + 1]);
        first.push(
          out.vertex(
            ox + right[0] * x + turned[0] * z,
            oy + y,
            oz + right[1] * x + turned[1] * z,
            [(right[0] * nx + turned[0] * nz) / n, ny / n, (right[1] * nx + turned[1] * nz) / n],
            u,
            v,
            look.colour,
            look.glow,
            look.gloss,
          ),
        );
      }
      for (let i = 0; i < face.idx.length; i += 3)
        out.triangle(first[face.idx[i]], first[face.idx[i + 1]], first[face.idx[i + 2]]);
    }
  }

  private look(
    { mat, isWorn: isStuff, colour }: Face,
    { shows: face, glow: ofFace = 0, artGlow: ofArt = 0, panel, panelGlow = 0, isIndoors }: Lay,
  ): { uv: (u: number, v: number) => [number, number]; colour: Vec3; glow: number; gloss: number } {
    // The picture of worn stuff is read as glTF has it; the last number but one is how readily it rusts.
    if (isStuff) return { uv: (u, v) => [u, v], colour: WHITE, glow: wornStuff.rustOf(mat), gloss: 0 };
    const gloss = GLASSY.has(mat) ? 1 : 0;
    const light = isIndoors ? INDOORS : WHITE;
    // The sheet is read from its foot (chainSpots.ts loads it so), a glb's v from its top.
    if (mat === "Art") return { uv: (u, v) => [u, 1 - v], colour: light, glow: ofArt, gloss: 0.6 };
    const [shows, glow] = mat === "Panel" ? [panel, panelGlow] : [face, ofFace];
    if (shows && SHOWS.has(mat)) {
      const [u0, v0, u1, v1] = shows;
      return { uv: (u, v) => [u0 + (u1 - u0) * u, v0 + (v1 - v0) * (1 - v)], colour: light, glow, gloss };
    }
    const lit = mat === "Lamp" ? LAMP_GLOW : mat === "Sheet" ? SHEET_GLOW : 0;
    return {
      uv: () => [...this.plain],
      colour: mat === "Ground" ? this.ground : colour,
      glow: lit,
      gloss: 0.2,
    };
  }
}

/** The cells of the sheet that every chain shares, as the material reads them. */
function artUv(name: keyof typeof CHAIN_SHEET.art): Uv {
  const c = CHAIN_SHEET.art[name];
  const tall = CHAIN_SHEET.row * CHAIN_IDS.length;
  const inset = 1.5;
  return [
    (c.x + inset) / CHAIN_SHEET.width,
    1 - (c.y + c.h - inset) / tall,
    (c.x + c.w - inset) / CHAIN_SHEET.width,
    1 - (c.y + inset) / tall,
  ];
}

/** Numbers 0–1 that go by the place: the same shop looks the same whenever it is built. */
export function dice(spot: { lat: number; lon: number }): () => number {
  let a = (Math.round(spot.lat * 1e6) * 73_856_093) ^ (Math.round(spot.lon * 1e6) * 19_349_663);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The band's picture is this many times as wide as it is tall. */
const BAND_ASPECT = CHAIN_SHEET.band.w / CHAIN_SHEET.band.h;
/** Shares of the band's picture: its stripes alone (nothing is written there), and the end of the name before the Latin line. */
const BARE = [0.004, 0.02] as const;
const NAME_END = 0.755;
/** A box this near the picture's shape shows the whole of it, pressed a little. */
const NEARLY = 0.9;

/**
 * How a lit box `wide` m long and `tall` high shows the band's picture without pulling it out of shape: the whole
 * of it in the middle and its bare stripes to either side, or only the name where there is no room for more. Each
 * run: from, to (m, from the middle) and the shares of the picture it shows.
 */
export function bandRuns(
  wide: number,
  tall: number,
): Array<{ from: number; to: number; u: [number, number] }> {
  const share = wide / (tall * BAND_ASPECT);
  const half = wide / 2;
  if (share < NAME_END) {
    const right = Math.min(NAME_END, 0.45 + share / 2);
    return [{ from: -half, to: half, u: [Math.max(0, right - share), right] }];
  }
  if (share >= NEARLY && share <= 1) return [{ from: -half, to: half, u: [0, 1] }];
  // The name with its Latin line, or the name alone where the line would be cut in two.
  const end = share < NEARLY ? NAME_END : 1;
  const art = (tall * BAND_ASPECT * end) / 2;
  return [
    { from: -half, to: -art, u: [...BARE] },
    { from: -art, to: art, u: [0, end] },
    { from: art, to: half, u: [...BARE] },
  ];
}

/** The lit box along one side: `wide` long, its front `front` m before the box's middle, turned by quarters. */
function fascia(
  place: Place,
  box: BoxPart,
  turn: 0 | 1 | 2 | 3,
  wide: number,
  front: number,
  deep: number,
): void {
  const [u0, v0, u1, v1] = cellUv("band", place.row);
  // Along and out of this side, in the box's own right and facing.
  const along = [
    [1, 0],
    [0, -1],
    [-1, 0],
    [0, 1],
  ][turn];
  const out = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
  ][turn];
  for (const run of bandRuns(wide, box.h)) {
    const mid = (run.from + run.to) / 2;
    const back = front - deep / 2;
    place.lay("Fascia", box, {
      at: [along[0] * mid + out[0] * back, 0, along[1] * mid + out[1] * back],
      scale: [run.to - run.from, box.h, deep],
      turn,
      shows: [u0 + (u1 - u0) * run.u[0], v0, u0 + (u1 - u0) * run.u[1], v1],
      glow: box.glow,
    });
  }
}

function band(place: Place, box: BoxPart): void {
  fascia(place, box, 0, box.w, box.d / 2, box.d);
  for (const [name, side] of [
    ["FasciaCapL", -1],
    ["FasciaCapR", 1],
  ] as const)
    place.lay(name, box, { at: [(side * box.w) / 2, 0, 0], scale: [1, box.h, box.d] });
}

/** As modelled (chain_parts.py): a pane's and the door's width, their height, a notice's reach from its middle. */
const WINDOW = { pane: 1.6, door: 2, height: 2.53, notice: 0.3 } as const;
const PANES = ["bay0", "bay1", "bay2", "bay3", "bay4", "bay5"] as const;
const NOTICES = ["posterA", "posterB"] as const;
const NOTICE_SHARE = 0.4;
/** Bins stand before a front at least this wide (m), this far in from its end, their middle this far off the wall. */
const BINS = { least: 7, in: 0.85, off: 0.36, share: 0.75 } as const;

/** A store's front: panes and one door, from the ground to a little under the band. */
function storeFront(place: Place, box: BoxPart): void {
  const roll = dice(place.spot);
  const count = Math.max(1, Math.round((box.w - WINDOW.door) / WINDOW.pane));
  const pane = (box.w - WINDOW.door) / count;
  const door = Math.floor(roll() * (count + 1));
  const tall = (box.h + GLASS.foot) / WINDOW.height;
  const back = -box.d / 2;
  const looks = [...PANES].map((name) => ({ name, key: roll() })).sort((a, b) => a.key - b.key);
  let x = -box.w / 2;
  for (let i = 0, shown = 0; i <= count; i++) {
    const wide = i === door ? WINDOW.door : pane;
    const at: Vec3 = [x + wide / 2, -GLASS.foot, back];
    x += wide;
    if (i === door) {
      place.lay("Door", box, { at, scale: [1, tall, 1], artGlow: GLASS.glow, isIndoors: true });
      continue;
    }
    const shows = artUv(looks[shown++ % looks.length].name);
    place.lay("Window", box, {
      at,
      scale: [pane / WINDOW.pane, tall, 1],
      shows,
      glow: GLASS.glow,
      isIndoors: true,
    });
    if (roll() > NOTICE_SHARE) continue;
    const aside = (roll() - 0.5) * Math.max(0, pane - WINDOW.notice * 2 - 0.2);
    place.lay("Poster", box, {
      at: [at[0] + aside, 0.75 + roll() * 0.35, back],
      shows: artUv(NOTICES[Math.floor(roll() * NOTICES.length)]),
      glow: GLASS.glow * 0.4,
    });
  }
  const hasBins = box.w >= BINS.least && roll() < BINS.share;
  // At the end farther from the door.
  const end = door > count / 2 ? -1 : 1;
  if (hasBins) place.lay("Bins", box, { at: [end * (box.w / 2 - BINS.in), -GLASS.foot, BINS.off] });
}

/** A canopy's edge is this deep, its corners round by as much (m); the roof lies this far under the edge's top. */
const EDGE = 0.12;
const ROOF_IN = 0.22;
/** Panels under it about this wide, a lamp to about this much of it each way (m). */
const PANEL = 1.5;
const LAMP_EACH = 3.6;

function canopy(place: Place, box: BoxPart): void {
  const [u0, v0, u1, v1] = cellUv("band", place.row);
  for (const turn of [0, 1, 2, 3] as const) {
    const isLong = turn % 2 === 0;
    const wide = (isLong ? box.w : box.d) - 2 * EDGE;
    fascia(place, box, turn, wide, (isLong ? box.d : box.w) / 2, EDGE);
    const corner: Vec3 = [
      [box.w / 2, 0, box.d / 2],
      [box.w / 2, 0, -box.d / 2],
      [-box.w / 2, 0, -box.d / 2],
      [-box.w / 2, 0, box.d / 2],
    ][turn] as Vec3;
    place.lay("FasciaCorner", box, {
      at: corner,
      scale: [1, box.h, 1],
      turn,
      shows: [u0, v0, u1, v1],
      glow: box.glow,
    });
  }
  const grid = (wide: number, step: number) => {
    const n = Math.max(1, Math.round(wide / step));
    return Array.from({ length: n }, (_, i) => ({ at: ((i + 0.5) / n - 0.5) * wide, size: wide / n }));
  };
  const [w, d] = [box.w - EDGE, box.d - EDGE];
  for (const a of grid(w, PANEL))
    for (const b of grid(d, PANEL))
      place.lay("Soffit", box, { at: [a.at, 0.03, b.at], scale: [a.size, 1, b.size] });
  for (const a of grid(w, LAMP_EACH))
    for (const b of grid(d, LAMP_EACH)) place.lay("CanopyLamp", box, { at: [a.at, 0.03, b.at] });
  for (const a of grid(w, 1))
    place.lay("Roof", box, { at: [a.at, box.h - ROOF_IN, 0], scale: [a.size, 1, d] });
}

/** A pole sign, whole: its face's and its panel's boxes are in it. */
function sign(place: Place, box: BoxPart, name: PartNode, parts: readonly BoxPart[]): void {
  const chain = place.spot.chain;
  const panelGlow = parts.find((p) => p.front === "panel")?.glow ?? 0;
  place.lay(name, box, {
    shows: cellUv("pole", place.row),
    glow: artGlow(chain),
    panel: cellUv("panel", place.row),
    panelGlow,
  });
}

const PAY_GLOW = 0.35;
const PUMP_GLOW = 0.3;

/** A place's parts, drawn from the models: what lies on the chains' sheet, and what on the picture of worn stuff. */
export function writePlace(
  parts: readonly BoxPart[],
  spot: ChainSpot,
  models: ChainParts,
): { sheet: Chunk; worn: Chunk } {
  const place = new Place(spot, models);
  const draw: Record<PartRole, (box: BoxPart) => void> = {
    band: (box) => band(place, box),
    window: (box) => storeFront(place, box),
    // Down into the ground only: the panes stand on it.
    skirt: (box) => place.sheet.box({ ...box, h: GLASS.sunk }, place.row),
    signConv: (box) => sign(place, box, "SignConv", parts),
    signPark: (box) => sign(place, box, "SignPark", parts),
    signFuel: (box) => sign(place, box, "SignFuel", parts),
    inSign: () => undefined,
    pay: (box) => place.lay("PayMachine", box, { artGlow: PAY_GLOW }),
    roof: (box) => canopy(place, box),
    pillar: (box) => place.lay("Pillar", box),
    island: (box) => place.lay("Island", box),
    pump: (box) => place.lay("Pump", box, { artGlow: PUMP_GLOW }),
  };
  for (const box of parts) {
    if (box.role) draw[box.role](box);
    else place.sheet.box(box, place.row);
  }
  return { sheet: place.sheet.chunk(), worn: place.worn.chunk() };
}
