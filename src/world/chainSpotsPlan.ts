import { CHAINS, type ChainId } from "./chainSpotsData";

/**
 * Where the made-up chains' things stand at one OSM place, worked out from the streamed world round
 * it (pure: the world comes in through ChainProbe, so the tests give a stand-in). chainSpots.ts turns
 * the answer into geometry and colliders. Knowledge: knowledge/chain-spots.md.
 *
 * - A convenience store: its band and lit window on the building wall that faces the nearest street,
 *   straight in front of the OSM point; where no wall is found, a pole sign at the kerb.
 * - A coin car park: a yellow pole sign and a pay machine at the lot's edge nearest the street.
 * - A filling station: a canopy over pump islands, laid out along the street in the station's outline
 *   (a default size round the point when it has none), and a tall price sign at the kerb. Where
 *   PLATEAU already has a building over the canopy's place, only the sign.
 */

/** The street nearest a point, in plan. */
export type StreetNear = {
  /** The nearest point on the centreline. */
  x: number;
  z: number;
  /** Along the street (unit). */
  tx: number;
  tz: number;
  /** From the street towards the point (unit, square to t). */
  nx: number;
  nz: number;
  /** Half the GSI 幅員 (道路縁 to 道路縁, pavements in it). */
  half: number;
  /** From the centreline to the point. */
  dist: number;
};

export type ChainProbe = {
  street(x: number, z: number, reach: number): StreetNear | null;
  /** On a street's 幅員 (any street): nothing of ours stands there. */
  isRoad(x: number, z: number): boolean;
  groundAt(x: number, z: number): number | null;
  /** A pole already stands near (x, z): a street lamp, sign post, signal or utility pole. */
  isCrowded(x: number, z: number): boolean;
  /** The first building wall from (x, y, z) along (dx, dz) within reach; "reading" while its tile's colliders come. */
  wall(x: number, y: number, z: number, dx: number, dz: number, reach: number): WallHit | null | "reading";
  /** A building over (x, z) higher than `above` (local y). */
  roofOver(x: number, z: number, above: number): boolean;
};

export type WallHit = { d: number; nx: number; nz: number };

/** A box: centre of its foot, size (w across f's right, h up, d along f), facing f. */
export type BoxPart = {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  fx: number;
  fz: number;
  /** Plain colour (#rrggbb as a number). */
  colour: number;
  /** Artwork on the front (and the back) faces, lit at night by `glow`. */
  front?: SheetCell;
  back?: SheetCell;
  /** Artwork on the left and right faces. */
  sides?: SheetCell;
  /** Light at night of the art faces, and of the under side (a canopy's lamps). */
  glow?: number;
  underGlow?: number;
  /** Cars hit it. */
  solid?: boolean;
  /** What it is, for who draws it as a model and not as a box (chainParts.ts). */
  role?: PartRole;
};

/**
 * `sign*` is a whole pole sign, drawn from its pole's box; `inSign` its face and its panel, which are boxes
 * of their own only until the models are here.
 */
export type PartRole =
  | "band"
  | "window"
  | "skirt"
  | "signConv"
  | "signPark"
  | "signFuel"
  | "inSign"
  | "pay"
  | "roof"
  | "pillar"
  | "island"
  | "pump";

export type SheetCell = "band" | "strip" | "pole" | "panel";

export type SpotPlan =
  | { built: "front" | "pole" | "canopy"; parts: BoxPart[] }
  | { built: null; reason: SkipReason }
  | "wait";

export type SkipReason = "no-street" | "no-ground" | "far" | "no-room" | "covered";

/** How far a place may be from its street (m): beyond, it is not a roadside shop we can show. */
export const STREET_REACH = 45;
/** A pole sign: its height, its face's width (and height) and the panel's height under it (m). */
const POLE_SIZE = {
  park: { pole: 3.4, face: 1.1, panel: 0.75 },
  fuel: { pole: 7, face: 2.2, panel: 2.2 },
  conv: { pole: 5.5, face: 1.8, panel: 1.2 },
} as const;
/** Along the street from level with a station, where its price sign is tried when nothing else places it (m). */
const SIGN_SLIDE = [0, 2.5, -2.5, 5, -5, 8, -8] as const;
/** A pole sign's face keeps this far off a wall beside it (m). */
const FACE_CLEAR = 0.2;
/** Along the street from level with the place, where a kerb pole sign is tried (m). */
const KERB_SLIDE = [0, 2.5, -2.5] as const;
/** A store's wall is looked for this far past the kerb (m). */
const WALL_REACH = 30;
/** The store band: from this high above the ground, this tall, this far out from the wall (m). */
export const BAND = { bottom: 2.75, height: 0.85, depth: 0.32 } as const;
/** Widths tried for a store front, widest first (m). */
const FRONT_WIDTHS = [10, 8, 6.5, 5, 4] as const;
/** A front's ends are checked this far in from its ends (m): past a wall's corner it would stick out. */
const END_IN = 0.05;
/** A wall counts as one plane at the front's ends when within this of the middle's (m). */
const SAME_PLANE = 0.6;
/** The station canopy: underside height, roof depth, default size, room kept from the lot's edge (m). */
export const CANOPY = {
  under: 4.9,
  roof: 1.1,
  length: 14,
  depth: 9,
  most: [22, 14],
  least: [8, 6],
  margin: 1.5,
} as const;
/** From the kerb to the near edge of the canopy (m): the forecourt cars turn into. */
const FORECOURT = 2.5;
const PALE = 0xe8eaec;
const GREY = 0x8a8f94;
const DARK = 0x2b2e31;
/** A pump island's concrete. */
const ISLAND = 0xc9ccd0;
/** A shop or a station is ours only this far from the kerb of its street (m). */
const FAR_FROM_KERB = 35;
/** Two streets found round a station are one when this parallel (|cos|), this alike in half width and this near across (m). */
const SAME_STREET = { parallel: 0.98, half: 0.25, across: 1 } as const;
/** A street is seen from a point no nearer than this share of its half width, nor this (m). */
const SEEN_FROM = { halfShare: 0.5, least: 0.5 } as const;
/** Another street's 幅員 is looked for between a kerb and a point from this past the kerb to this short of the point, this apart (m). */
const OPEN_TO = { from: 1, short: 1, step: 2 } as const;
/** Directions looked round a station for its streets. */
const LOOK_DIRECTIONS = 8;
/**
 * A store's wall: looked for from this inside the kerb, this past the point, at this height over the
 * ground (m); a wall facing the street by more than `facing` (−cos); the ground read this in front of it
 * and, for a station's building, this far past the kerb (m).
 */
const STORE_PROBE = { inKerb: 1.5, past: 12, eye: 1.6, facing: 0.7, ground: 0.6, lot: 3 } as const;
/** sameWall looks back at a wall from this far in front of it (m). */
const PLANE_BACK = 3;
/**
 * The glass front: this far off the wall and over the ground, this much narrower than the band, its top
 * this under the band, this thick, lit this at night; the skirt under it from this deep in the ground,
 * this tall (m).
 */
export const GLASS = {
  out: 0.03,
  foot: 0.12,
  inset: 0.5,
  underBand: 0.22,
  depth: 0.04,
  glow: 0.85,
  sunk: 0.8,
  skirt: 0.92,
} as const;
/** A kerb pole sign stands this far in from the kerb, the place's own distance past the kerb between (m). */
const KERB_INSET = { least: 0.4, most: 0.8 } as const;
/**
 * A pole sign's checks: the kerb read this far in from the 幅員's edge; a wall between kerb and pole
 * looked for at this height, this past the pole; a roof over the pole above this (m).
 */
const POLE_CHECK = { inKerb: 1, wall: 1.2, past: 0.5, roof: 0.5 } as const;
/** A pole sign's pole (square), the face's and the panel's thickness and the gap over the panel (m). */
const POLE_PARTS = { pole: 0.22, face: 0.32, panel: 0.28, gap: 0.08 } as const;
/** The price or "空" panel's light at night. */
const PANEL_GLOW = 1;
/** A car park's pay machine: its size and how far along the street beside the pole (m). */
const PAY_MACHINE = { w: 0.55, h: 1.45, d: 0.45, aside: 1.2 } as const;
/** A lot's edge is read at this many steps an edge; the sign stands this far in from it towards the middle at most (m). */
const LOT_EDGE = { steps: 4, inward: 0.7 } as const;
/**
 * A station: a canopy that does not fit is tried once this much smaller; its roof must clear a
 * building's this over the ground (m); the price sign tried this and this past an end of the canopy
 * or band (m), this in from the kerb (m).
 */
const STATION = { shrink: 0.7, clear: 1.5, nearEnd: 1.5, farEnd: 4, inset: 0.8 } as const;
/** A station band's light at night, before artGlow. */
const BAND_GLOW = 0.9;
/**
 * The canopy's parts: two rows of pillars along it from this long, across from this deep (m), at these
 * shares of its length and depth; a pillar's side (m); islands at these shares of its length; an island's
 * and a pump's size (m).
 */
const CANOPY_PARTS = {
  long: 12,
  deep: 8,
  pillarAlong: 0.32,
  pillarAcross: 0.3,
  pillar: 0.45,
  islandAt: 0.18,
  islandW: 1.0,
  islandH: 0.2,
  islandD: 3.2,
  pumpW: 0.9,
  pumpH: 1.65,
  pumpD: 0.6,
} as const;
/** Rec. 709 luma of a ground colour. */
const LUMA = { r: 0.2126, g: 0.7152, b: 0.0722 } as const;
/** A ground of this luma and more is white: its art is lit at this share. */
const WHITE_ART = { luma: 0.85, glow: 0.45 } as const;

const hex = (s: string) => Number.parseInt(s.slice(1), 16);

/** A face's light at night: a white ground lit full drowns its lettering in bloom, so it gets less. */
export function artGlow(chain: ChainId): number {
  const v = hex(CHAINS[chain].ground);
  const luma = (LUMA.r * ((v >> 16) & 255) + LUMA.g * ((v >> 8) & 255) + LUMA.b * (v & 255)) / 255;
  return luma > WHITE_ART.luma ? WHITE_ART.glow : 1;
}
/** The canopy's under side at night: lamps, but not a white sheet brighter than the lit forecourt. */
export const CANOPY_UNDER_GLOW = 0.35;

/** The plan of one place. `ox, oz`: the OSM point in the frame; `outline` in metres (x east, y north) as the frame's x and −z. */
export function planSpot(
  chain: ChainId,
  ox: number,
  oz: number,
  outline: ReadonlyArray<readonly [number, number]> | null,
  probe: ChainProbe,
): SpotPlan {
  const street = probe.street(ox, oz, STREET_REACH);
  if (!street) return { built: null, reason: "no-street" };
  const kind = CHAINS[chain].kind;
  if (kind === "conv") return planStore(chain, ox, oz, street, probe);
  // Local x is east and −z north (frame.ts): the outline's y goes to −z.
  const ring = outline?.map(([x, y]) => [ox + x, oz - y] as const) ?? null;
  if (kind === "park") return planPark(chain, ring, street, probe);
  // A station faces the widest street it is on, not a back lane that happens to be nearer.
  // The best street's canopy; else the first street's that has room for one; else the best one's sign.
  const plans: SpotPlan[] = [];
  for (const s of stationStreets(ox, oz, ring, street, probe)) {
    const plan = planStation(chain, ox, oz, ring, s, probe);
    if (plan === "wait") return "wait";
    if (plan.built === "canopy") return plan;
    plans.push(plan);
  }
  return plans.find((p) => p !== "wait" && p.built !== null) ?? plans[0];
}

/** Looked round a station at these distances for the streets it may face (m): a 25 m avenue's centreline can be 20 m off. */
const STATION_LOOK = [12, 25] as const;
/** A farther street wins over a nearer one when it is this much wider per metre farther (m of 幅員 per m). */
const WIDTH_PER_GAP = 0.3;

/**
 * The streets a station may face, best first: the nearest one and those found round it (and round its
 * outline's corners), each as seen from the station's point, with no other street between. Wider first,
 * a metre of 幅員 worth WIDTH_PER_GAP⁻¹ m of distance.
 */
export function stationStreets(
  ox: number,
  oz: number,
  ring: Ring | null,
  nearest: StreetNear,
  probe: ChainProbe,
): StreetNear[] {
  const seeds: Array<readonly [number, number]> = [...(ring ?? [])];
  for (const r of STATION_LOOK)
    for (let k = 0; k < LOOK_DIRECTIONS; k++) {
      const a = (k * 2 * Math.PI) / LOOK_DIRECTIONS;
      seeds.push([ox + Math.cos(a) * r, oz + Math.sin(a) * r]);
    }
  const found: StreetNear[] = [nearest];
  for (const [x, z] of seeds) {
    const s = probe.street(x, z, STREET_REACH);
    if (!s) continue;
    const seen = seenFrom(ox, oz, s);
    if (!seen || seen.dist - seen.half > FAR_FROM_KERB) continue;
    const isSame = found.some(
      (f) =>
        Math.abs(f.tx * seen.tx + f.tz * seen.tz) > SAME_STREET.parallel &&
        Math.abs(f.half - seen.half) < SAME_STREET.half &&
        Math.abs((seen.x - f.x) * -f.tz + (seen.z - f.z) * f.tx) < SAME_STREET.across,
    );
    if (isSame || !isOpenTo(seen, probe)) continue;
    found.push(seen);
  }
  const score = (s: StreetNear) => s.half * 2 - WIDTH_PER_GAP * Math.max(0, s.dist - s.half);
  return found.toSorted((a, b) => score(b) - score(a));
}

/** The street through s's centreline point along its t, as seen from (ox, oz); null when the point is on it. */
function seenFrom(ox: number, oz: number, s: StreetNear): StreetNear | null {
  const a = (ox - s.x) * s.tx + (oz - s.z) * s.tz;
  const x = s.x + s.tx * a;
  const z = s.z + s.tz * a;
  const dist = Math.hypot(ox - x, oz - z);
  if (dist < s.half * SEEN_FROM.halfShare || dist < SEEN_FROM.least) return null;
  return { ...s, x, z, nx: (ox - x) / dist, nz: (oz - z) / dist, dist };
}

/** No other street's 幅員 between s's kerb and the point. */
function isOpenTo(s: StreetNear, probe: ChainProbe): boolean {
  for (let d = s.half + OPEN_TO.from; d < s.dist - OPEN_TO.short; d += OPEN_TO.step)
    if (probe.isRoad(s.x + s.nx * d, s.z + s.nz * d)) return false;
  return true;
}

function planStore(chain: ChainId, ox: number, oz: number, s: StreetNear, probe: ChainProbe): SpotPlan {
  const g0 = probe.groundAt(ox, oz);
  if (g0 === null) return { built: null, reason: "no-ground" };
  // From just inside the kerb, out towards the store.
  const start = Math.max(0, s.half - STORE_PROBE.inKerb);
  const sx = s.x + s.nx * start;
  const sz = s.z + s.nz * start;
  const reach = Math.max(WALL_REACH, s.dist - start + STORE_PROBE.past);
  const hit = probe.wall(sx, g0 + STORE_PROBE.eye, sz, s.nx, s.nz, reach);
  if (hit === "reading") return "wait";
  const front = hit && hit.nx * s.nx + hit.nz * s.nz < -STORE_PROBE.facing ? hit : null;
  if (front) {
    const wx = sx + s.nx * front.d;
    const wz = sz + s.nz * front.d;
    const g = probe.groundAt(wx + front.nx * STORE_PROBE.ground, wz + front.nz * STORE_PROBE.ground) ?? g0;
    const width = frontWidth(probe, wx, wz, g, front);
    const isTallEnough = sameWall(probe, wx, wz, g + BAND.bottom + BAND.height, front, 0);
    if (width !== null && isTallEnough)
      return { built: "front", parts: storeFront(chain, wx, wz, g, front.nx, front.nz, width) };
  }
  return poleAtKerb(chain, s, probe, "conv");
}

/** The widest front whose two ends are on the same wall plane as the middle, or null. */
function frontWidth(
  probe: ChainProbe,
  wx: number,
  wz: number,
  g: number,
  wall: { nx: number; nz: number },
  y = g + STORE_PROBE.eye,
): number | null {
  for (const w of FRONT_WIDTHS) {
    const isFlat = [-w / 2 + END_IN, w / 2 - END_IN].every((off) => sameWall(probe, wx, wz, y, wall, off));
    if (isFlat) return w;
  }
  return null;
}

/** Whether the wall through (wx, wz) with outward normal n is there `off` along it at height y. */
function sameWall(
  probe: ChainProbe,
  wx: number,
  wz: number,
  y: number,
  n: { nx: number; nz: number },
  off: number,
): boolean {
  // Along the wall: right of the outward normal.
  const rx = n.nz;
  const rz = -n.nx;
  const back = PLANE_BACK;
  const hit = probe.wall(
    wx + rx * off + n.nx * back,
    y,
    wz + rz * off + n.nz * back,
    -n.nx,
    -n.nz,
    back + SAME_PLANE,
  );
  return hit !== null && hit !== "reading" && Math.abs(hit.d - back) <= SAME_PLANE;
}

function storeFront(
  chain: ChainId,
  wx: number,
  wz: number,
  g: number,
  nx: number,
  nz: number,
  width: number,
): BoxPart[] {
  const c = CHAINS[chain];
  return [
    {
      x: wx + nx * (BAND.depth / 2),
      y: g + BAND.bottom,
      z: wz + nz * (BAND.depth / 2),
      w: width,
      h: BAND.height,
      d: BAND.depth,
      fx: nx,
      fz: nz,
      colour: hex(c.ground),
      front: "band",
      role: "band",
      glow: artGlow(chain),
    },
    // The glass front: the lit shop seen through it, a hand's breadth off the wall.
    {
      x: wx + nx * GLASS.out,
      y: g + GLASS.foot,
      z: wz + nz * GLASS.out,
      w: width - GLASS.inset,
      h: BAND.bottom - GLASS.underBand,
      d: GLASS.depth,
      fx: nx,
      fz: nz,
      colour: GREY,
      front: "strip",
      role: "window",
      glow: GLASS.glow,
    },
    // Under the glass, down into the ground: on a slope the ground falls away from the middle.
    {
      x: wx + nx * GLASS.out,
      y: g - GLASS.sunk,
      z: wz + nz * GLASS.out,
      w: width - GLASS.inset,
      h: GLASS.skirt,
      d: GLASS.depth,
      fx: nx,
      fz: nz,
      colour: DARK,
      role: "skirt",
    },
  ];
}

/**
 * A pole sign just inside the kerb, square to the street (seen by the traffic both ways), level with
 * the place along the street. Not where a building stands flush with the kerb, nor on another street.
 */
function poleAtKerb(
  chain: ChainId,
  s: StreetNear,
  probe: ChainProbe,
  kind: "conv" | "park" | "fuel",
): SpotPlan {
  if (s.dist - s.half > FAR_FROM_KERB && kind !== "park") return { built: null, reason: "far" };
  const inset = Math.min(KERB_INSET.most, Math.max(KERB_INSET.least, s.dist - s.half));
  // Level with the place, else a little along the street either way (a lamp or a post in the way).
  for (const along of KERB_SLIDE) {
    const px = s.x + s.tx * along + s.nx * (s.half + inset);
    const pz = s.z + s.tz * along + s.nz * (s.half + inset);
    const plan = poleAt(chain, px, pz, s, probe, kind);
    if (plan) return plan;
  }
  return { built: null, reason: "no-room" };
}

function poleAt(
  chain: ChainId,
  px: number,
  pz: number,
  s: StreetNear,
  probe: ChainProbe,
  kind: "conv" | "park" | "fuel",
): SpotPlan | null {
  const g = probe.groundAt(px, pz);
  if (g === null) return { built: null, reason: "no-ground" };
  if (probe.isRoad(px, pz) || probe.isCrowded(px, pz)) return null;
  // Nothing built between the kerb and the pole (a wall flush with the street), level with the pole.
  const out = (px - s.x) * s.nx + (pz - s.z) * s.nz - Math.max(0, s.half - POLE_CHECK.inKerb);
  const kx = px - s.nx * out;
  const kz = pz - s.nz * out;
  // The street really runs there (a street seen from afar is taken as straight: it may bend or end).
  if (!probe.isRoad(kx, kz)) return null;
  const toPole = Math.hypot(px - kx, pz - kz);
  const between = probe.wall(kx, g + POLE_CHECK.wall, kz, s.nx, s.nz, toPole + POLE_CHECK.past);
  if (between === "reading") return "wait";
  if (between) return null;
  // Not inside a building (a wall right at the kerb: the ray above starts inside it and sees no face).
  if (probe.roofOver(px, pz, g + POLE_CHECK.roof)) return null;
  // The face spans across the street (towards the building behind): clear of any wall there.
  const size = POLE_SIZE[kind];
  const faceY = g + size.pole - size.face / 2;
  const reach = size.face / 2 + FACE_CLEAR;
  const behind = probe.wall(px, faceY, pz, s.nx, s.nz, reach);
  if (behind === "reading") return "wait";
  if (behind || probe.roofOver(px + s.nx * reach, pz + s.nz * reach, g + size.pole - size.face - size.panel))
    return null;
  return { built: "pole", parts: poleParts(chain, px, g, pz, s.tx, s.tz, kind) };
}

const SIGN_ROLE = { conv: "signConv", park: "signPark", fuel: "signFuel" } as const;

/** A pole, its face on top and the panel under it, the faces square to the street (normal along it). */
export function poleParts(
  chain: ChainId,
  x: number,
  g: number,
  z: number,
  tx: number,
  tz: number,
  kind: "conv" | "park" | "fuel",
): BoxPart[] {
  const c = CHAINS[chain];
  const size = POLE_SIZE[kind];
  const top = size.pole;
  const parts: BoxPart[] = [
    {
      x,
      y: g,
      z,
      w: POLE_PARTS.pole,
      h: top - size.face / 2,
      d: POLE_PARTS.pole,
      fx: tx,
      fz: tz,
      colour: GREY,
      role: SIGN_ROLE[kind],
      solid: true,
    },
    {
      x,
      y: g + top - size.face,
      z,
      w: size.face,
      h: size.face,
      d: POLE_PARTS.face,
      fx: tx,
      fz: tz,
      colour: hex(c.ground),
      front: "pole",
      role: "inSign",
      back: "pole",
      glow: artGlow(chain),
    },
    {
      x,
      y: g + top - size.face - size.panel - POLE_PARTS.gap,
      z,
      w: size.face,
      h: size.panel,
      d: POLE_PARTS.panel,
      fx: tx,
      fz: tz,
      colour: DARK,
      front: "panel",
      role: "inSign",
      back: "panel",
      glow: PANEL_GLOW,
    },
  ];
  if (kind === "park") {
    // The pay machine beside the pole, its face to the street side.
    parts.push({
      x: x + tx * PAY_MACHINE.aside,
      y: g,
      z: z + tz * PAY_MACHINE.aside,
      w: PAY_MACHINE.w,
      h: PAY_MACHINE.h,
      d: PAY_MACHINE.d,
      fx: -tz,
      fz: tx,
      colour: hex(c.ground),
      role: "pay",
      solid: true,
    });
  }
  return parts;
}

type Ring = ReadonlyArray<readonly [number, number]>;

function planPark(chain: ChainId, ring: Ring | null, s: StreetNear, probe: ChainProbe): SpotPlan {
  if (!ring) return poleAtKerb(chain, s, probe, "park");
  // The lot's corner or edge point nearest the street, then a little in towards the lot's middle.
  let best: readonly [number, number] | null = null;
  let bestD = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    for (let k = 0; k <= LOT_EDGE.steps; k++) {
      const p = [
        a[0] + ((b[0] - a[0]) * k) / LOT_EDGE.steps,
        a[1] + ((b[1] - a[1]) * k) / LOT_EDGE.steps,
      ] as const;
      const near = probe.street(p[0], p[1], STREET_REACH);
      if (near && near.dist < bestD) [best, bestD] = [p, near.dist];
    }
  }
  if (!best) return { built: null, reason: "far" };
  const near = probe.street(best[0], best[1], STREET_REACH);
  if (!near) return { built: null, reason: "far" };
  const [cx, cz] = ringMiddle(ring);
  const len = Math.hypot(cx - best[0], cz - best[1]) || 1;
  const step = Math.min(LOT_EDGE.inward, len / 2);
  const px = best[0] + ((cx - best[0]) / len) * step;
  const pz = best[1] + ((cz - best[1]) / len) * step;
  return poleAt(chain, px, pz, near, probe, "park") ?? poleAtKerb(chain, s, probe, "park");
}

function ringMiddle(ring: Ring): [number, number] {
  let x = 0;
  let z = 0;
  for (const [a, b] of ring) [x, z] = [x + a, z + b];
  return [x / ring.length, z / ring.length];
}

/** The canopy's rectangle: middle, along-street unit t, length and depth (m). */
export type CanopyRect = { x: number; z: number; tx: number; tz: number; length: number; depth: number };

/**
 * The canopy laid along the street: in the outline (less the margin) when there is one, else the
 * default size round the point; its near edge a forecourt back from the kerb. Null when it does not fit.
 */
export function canopyRect(ox: number, oz: number, ring: Ring | null, s: StreetNear): CanopyRect | null {
  const { tx, tz, nx, nz } = s;
  // Coordinates along (a) and away from (n) the street, from its centreline point.
  const toA = (x: number, z: number) => (x - s.x) * tx + (z - s.z) * tz;
  const toN = (x: number, z: number) => (x - s.x) * nx + (z - s.z) * nz;
  const kerb = s.half + FORECOURT;
  let a0: number, a1: number, n0: number, n1: number;
  if (ring) {
    const as = ring.map(([x, z]) => toA(x, z));
    const ns = ring.map(([x, z]) => toN(x, z));
    a0 = Math.min(...as) + CANOPY.margin;
    a1 = Math.max(...as) - CANOPY.margin;
    n0 = Math.max(Math.min(...ns) + CANOPY.margin, kerb);
    n1 = Math.max(...ns) - CANOPY.margin;
  } else {
    const a = toA(ox, oz);
    a0 = a - CANOPY.length / 2;
    a1 = a + CANOPY.length / 2;
    n0 = Math.max(kerb, toN(ox, oz) - CANOPY.depth / 2);
    n1 = n0 + CANOPY.depth;
  }
  const length = Math.min(CANOPY.most[0], a1 - a0);
  const depth = Math.min(CANOPY.most[1], n1 - n0);
  if (length < CANOPY.least[0] || depth < CANOPY.least[1]) return null;
  const a = (a0 + a1) / 2;
  const n = n0 + depth / 2;
  return { x: s.x + tx * a + nx * n, z: s.z + tz * a + nz * n, tx, tz, length, depth };
}

/** Points over a canopy no more than CANOPY_STEP apart, its edges included (a neighbour's roof between corners counts). */
export function canopyPoints(r: CanopyRect): Array<[number, number]> {
  const nx = -r.tz;
  const nz = r.tx;
  const nA = Math.max(1, Math.ceil(r.length / CANOPY_STEP));
  const nN = Math.max(1, Math.ceil(r.depth / CANOPY_STEP));
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= nA; i++)
    for (let j = 0; j <= nN; j++) {
      const a = (i / nA - 0.5) * r.length;
      const n = (j / nN - 0.5) * r.depth;
      pts.push([r.x + r.tx * a + nx * n, r.z + r.tz * a + nz * n]);
    }
  return pts;
}

/** The roof check's spacing over a canopy (m). */
const CANOPY_STEP = 2.5;

function planStation(
  chain: ChainId,
  ox: number,
  oz: number,
  ring: Ring | null,
  s: StreetNear,
  probe: ChainProbe,
): SpotPlan {
  if (s.dist - s.half > FAR_FROM_KERB) return { built: null, reason: "far" };
  let rect = canopyRect(ox, oz, ring, s);
  const g = rect ? probe.groundAt(rect.x, rect.z) : null;
  if (rect && g !== null) {
    const isClear = (r: CanopyRect) =>
      canopyPoints(r).every(([x, z]) => !probe.isRoad(x, z) && !probe.roofOver(x, z, g + STATION.clear));
    if (!isClear(rect)) {
      // Once smaller, round the same middle.
      const smaller = { ...rect, length: rect.length * STATION.shrink, depth: rect.depth * STATION.shrink };
      rect =
        smaller.length >= CANOPY.least[0] && smaller.depth >= CANOPY.least[1] && isClear(smaller)
          ? smaller
          : null;
    }
  } else rect = null;
  // PLATEAU often has the station already (its canopy or shop as a block): its band on that.
  const front = rect && g !== null ? null : stationFront(chain, ox, oz, s, probe);
  if (front === "wait") return "wait";
  // The price sign at the kerb past the canopy's or the band's ends (not hiding the name), else round the point.
  const ends = (mid: number, half: number) => [
    mid + half + STATION.nearEnd,
    mid - half - STATION.nearEnd,
    mid + half + STATION.farEnd,
    mid - half - STATION.farEnd,
  ];
  const here = (ox - s.x) * s.tx + (oz - s.z) * s.tz;
  const alongs =
    rect && g !== null
      ? [...ends((rect.x - s.x) * s.tx + (rect.z - s.z) * s.tz, rect.length / 2), here]
      : front
        ? [...ends(front.along, front.width / 2), ...SIGN_SLIDE.map((d) => here + d)]
        : SIGN_SLIDE.map((d) => here + d);
  const inset = STATION.inset;
  let pole: SpotPlan | null = null;
  for (const along of alongs) {
    const px = s.x + s.tx * along + s.nx * (s.half + inset);
    const pz = s.z + s.tz * along + s.nz * (s.half + inset);
    pole = poleAt(chain, px, pz, s, probe, "fuel");
    if (pole === "wait") return "wait";
    if (pole?.built) break;
  }
  const sign = pole?.built ? pole.parts : [];
  if (!rect || g === null) {
    if (front) return { built: "front", parts: [...front.parts, ...sign] };
    if (sign.length > 0) return { built: "pole", parts: sign };
    return { built: null, reason: g === null && rect ? "no-ground" : "covered" };
  }
  return { built: "canopy", parts: [...canopyParts(chain, rect, g), ...sign] };
}

/** A station front's wall is looked for this far back from the kerb (m). */
const STATION_WALL_REACH = 25;

/** A station building's band sits at its wall's top when that is this high above the ground (m), checked every STEP_UP. */
const STATION_TOP = { least: 4.4, most: 10 } as const;
const STEP_UP = 0.4;

/**
 * The chain's band along the top of the building PLATEAU has at the station (its canopy or a
 * low shop), on its wall facing the street level with the place. Not on a tall building: a station
 * is not in an office block's ground floor here. Null when no such wall faces the street.
 */
function stationFront(
  chain: ChainId,
  ox: number,
  oz: number,
  s: StreetNear,
  probe: ChainProbe,
): { parts: BoxPart[]; along: number; width: number } | "wait" | null {
  const along = (ox - s.x) * s.tx + (oz - s.z) * s.tz;
  const start = Math.max(0, s.half - STORE_PROBE.inKerb);
  const sx = s.x + s.tx * along + s.nx * start;
  const sz = s.z + s.tz * along + s.nz * start;
  const g0 = probe.groundAt(sx + s.nx * STORE_PROBE.lot, sz + s.nz * STORE_PROBE.lot);
  if (g0 === null) return null;
  const hit = probe.wall(sx, g0 + STORE_PROBE.eye, sz, s.nx, s.nz, STATION_WALL_REACH);
  if (hit === "reading") return "wait";
  if (!hit || hit.nx * s.nx + hit.nz * s.nz > -STORE_PROBE.facing) return null;
  const wx = sx + s.nx * hit.d;
  const wz = sz + s.nz * hit.d;
  const g = probe.groundAt(wx + hit.nx * STORE_PROBE.ground, wz + hit.nz * STORE_PROBE.ground) ?? g0;
  // The wall's top: the last height the same plane is still there.
  let top = 0;
  for (let y = STATION_TOP.least - STEP_UP; y <= STATION_TOP.most + STEP_UP; y += STEP_UP) {
    if (!sameWall(probe, wx, wz, g + y, hit, 0)) break;
    top = y;
  }
  if (top < STATION_TOP.least || top > STATION_TOP.most) return null;
  const bottom = top - CANOPY.roof;
  const width = frontWidth(probe, wx, wz, g, hit, g + bottom + CANOPY.roof / 2);
  if (width === null) return null;
  const parts: BoxPart[] = [
    {
      x: wx + hit.nx * (BAND.depth / 2),
      y: g + bottom,
      z: wz + hit.nz * (BAND.depth / 2),
      w: width,
      h: CANOPY.roof,
      d: BAND.depth,
      fx: hit.nx,
      fz: hit.nz,
      colour: hex(CHAINS[chain].ground),
      front: "band",
      role: "band",
      glow: BAND_GLOW * artGlow(chain),
    },
  ];
  return { parts, along: (wx - s.x) * s.tx + (wz - s.z) * s.tz, width };
}

/** The roof with the band round it and lamps under it, its pillars, and the pump islands. */
export function canopyParts(chain: ChainId, r: CanopyRect, g: number): BoxPart[] {
  const c = CHAINS[chain];
  const nx = -r.tz;
  const nz = r.tx;
  // The roof faces the street: its front is the side towards it.
  const parts: BoxPart[] = [
    {
      x: r.x,
      y: g + CANOPY.under,
      z: r.z,
      w: r.length,
      h: CANOPY.roof,
      d: r.depth,
      fx: -nx,
      fz: -nz,
      colour: PALE,
      front: "band",
      role: "roof",
      back: "band",
      sides: "band",
      glow: BAND_GLOW * artGlow(chain),
      underGlow: CANOPY_UNDER_GLOW,
    },
  ];
  const pillarsA =
    r.length >= CANOPY_PARTS.long ? [-CANOPY_PARTS.pillarAlong, CANOPY_PARTS.pillarAlong] : [0];
  const pillarsN =
    r.depth >= CANOPY_PARTS.deep ? [-CANOPY_PARTS.pillarAcross, CANOPY_PARTS.pillarAcross] : [0];
  for (const fa of pillarsA)
    for (const fn of pillarsN)
      parts.push({
        x: r.x + r.tx * fa * r.length + nx * fn * r.depth,
        y: g,
        z: r.z + r.tz * fa * r.length + nz * fn * r.depth,
        w: CANOPY_PARTS.pillar,
        h: CANOPY.under,
        d: CANOPY_PARTS.pillar,
        fx: r.tx,
        fz: r.tz,
        colour: PALE,
        role: "pillar",
        solid: true,
      });
  // Islands along the street between the pillars' rows, a pump on each.
  const islands = r.length >= CANOPY_PARTS.long ? [-CANOPY_PARTS.islandAt, CANOPY_PARTS.islandAt] : [0];
  for (const fa of islands) {
    const ix = r.x + r.tx * fa * r.length;
    const iz = r.z + r.tz * fa * r.length;
    parts.push({
      x: ix,
      y: g,
      z: iz,
      w: CANOPY_PARTS.islandW,
      h: CANOPY_PARTS.islandH,
      d: CANOPY_PARTS.islandD,
      fx: r.tx,
      fz: r.tz,
      colour: ISLAND,
      role: "island",
      solid: true,
    });
    parts.push({
      x: ix,
      y: g + CANOPY_PARTS.islandH,
      z: iz,
      w: CANOPY_PARTS.pumpW,
      h: CANOPY_PARTS.pumpH,
      d: CANOPY_PARTS.pumpD,
      fx: nx,
      fz: nz,
      colour: hex(c.ground),
      role: "pump",
      solid: true,
    });
  }
  return parts;
}
