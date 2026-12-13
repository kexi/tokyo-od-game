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
};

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

const hex = (s: string) => Number.parseInt(s.slice(1), 16);

/** A face's light at night: a white ground lit full drowns its lettering in bloom, so it gets less. */
export function artGlow(chain: ChainId): number {
  const v = hex(CHAINS[chain].ground);
  const luma = (0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255;
  return luma > 0.85 ? 0.45 : 1;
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
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      seeds.push([ox + Math.cos(a) * r, oz + Math.sin(a) * r]);
    }
  const found: StreetNear[] = [nearest];
  for (const [x, z] of seeds) {
    const s = probe.street(x, z, STREET_REACH);
    if (!s) continue;
    const seen = seenFrom(ox, oz, s);
    if (!seen || seen.dist - seen.half > STREET_REACH - 10) continue;
    const isSame = found.some(
      (f) =>
        Math.abs(f.tx * seen.tx + f.tz * seen.tz) > 0.98 &&
        Math.abs(f.half - seen.half) < 0.25 &&
        Math.abs((seen.x - f.x) * -f.tz + (seen.z - f.z) * f.tx) < 1,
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
  if (dist < s.half * 0.5 || dist < 0.5) return null;
  return { ...s, x, z, nx: (ox - x) / dist, nz: (oz - z) / dist, dist };
}

/** No other street's 幅員 between s's kerb and the point. */
function isOpenTo(s: StreetNear, probe: ChainProbe): boolean {
  for (let d = s.half + 1; d < s.dist - 1; d += 2)
    if (probe.isRoad(s.x + s.nx * d, s.z + s.nz * d)) return false;
  return true;
}

function planStore(chain: ChainId, ox: number, oz: number, s: StreetNear, probe: ChainProbe): SpotPlan {
  const g0 = probe.groundAt(ox, oz);
  if (g0 === null) return { built: null, reason: "no-ground" };
  // From just inside the kerb, out towards the store.
  const start = Math.max(0, s.half - 1.5);
  const sx = s.x + s.nx * start;
  const sz = s.z + s.nz * start;
  const reach = Math.max(WALL_REACH, s.dist - start + 12);
  const hit = probe.wall(sx, g0 + 1.6, sz, s.nx, s.nz, reach);
  if (hit === "reading") return "wait";
  const front = hit && hit.nx * s.nx + hit.nz * s.nz < -0.7 ? hit : null;
  if (front) {
    const wx = sx + s.nx * front.d;
    const wz = sz + s.nz * front.d;
    const g = probe.groundAt(wx + front.nx * 0.6, wz + front.nz * 0.6) ?? g0;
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
  y = g + 1.6,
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
  const back = 3;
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
      glow: artGlow(chain),
    },
    // The glass front: the lit shop seen through it, a hand's breadth off the wall.
    {
      x: wx + nx * 0.03,
      y: g + 0.12,
      z: wz + nz * 0.03,
      w: width - 0.5,
      h: BAND.bottom - 0.22,
      d: 0.04,
      fx: nx,
      fz: nz,
      colour: GREY,
      front: "strip",
      glow: 0.85,
    },
    // Under the glass, down into the ground: on a slope the ground falls away from the middle.
    {
      x: wx + nx * 0.03,
      y: g - 0.8,
      z: wz + nz * 0.03,
      w: width - 0.5,
      h: 0.92,
      d: 0.04,
      fx: nx,
      fz: nz,
      colour: DARK,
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
  if (s.dist - s.half > STREET_REACH - 10 && kind !== "park") return { built: null, reason: "far" };
  const inset = Math.min(0.8, Math.max(0.4, s.dist - s.half));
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
  const out = (px - s.x) * s.nx + (pz - s.z) * s.nz - Math.max(0, s.half - 1);
  const kx = px - s.nx * out;
  const kz = pz - s.nz * out;
  // The street really runs there (a street seen from afar is taken as straight: it may bend or end).
  if (!probe.isRoad(kx, kz)) return null;
  const toPole = Math.hypot(px - kx, pz - kz);
  const between = probe.wall(kx, g + 1.2, kz, s.nx, s.nz, toPole + 0.5);
  if (between === "reading") return "wait";
  if (between) return null;
  // Not inside a building (a wall right at the kerb: the ray above starts inside it and sees no face).
  if (probe.roofOver(px, pz, g + 0.5)) return null;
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
    { x, y: g, z, w: 0.22, h: top - size.face / 2, d: 0.22, fx: tx, fz: tz, colour: GREY, solid: true },
    {
      x,
      y: g + top - size.face,
      z,
      w: size.face,
      h: size.face,
      d: 0.32,
      fx: tx,
      fz: tz,
      colour: hex(c.ground),
      front: "pole",
      back: "pole",
      glow: artGlow(chain),
    },
    {
      x,
      y: g + top - size.face - size.panel - 0.08,
      z,
      w: size.face,
      h: size.panel,
      d: 0.28,
      fx: tx,
      fz: tz,
      colour: DARK,
      front: "panel",
      back: "panel",
      glow: 1,
    },
  ];
  if (kind === "park") {
    // The pay machine beside the pole, its face to the street side.
    parts.push({
      x: x + tx * 1.2,
      y: g,
      z: z + tz * 1.2,
      w: 0.55,
      h: 1.45,
      d: 0.45,
      fx: -tz,
      fz: tx,
      colour: hex(c.ground),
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
    for (let k = 0; k <= 4; k++) {
      const p = [a[0] + ((b[0] - a[0]) * k) / 4, a[1] + ((b[1] - a[1]) * k) / 4] as const;
      const near = probe.street(p[0], p[1], STREET_REACH);
      if (near && near.dist < bestD) [best, bestD] = [p, near.dist];
    }
  }
  if (!best) return { built: null, reason: "far" };
  const near = probe.street(best[0], best[1], STREET_REACH);
  if (!near) return { built: null, reason: "far" };
  const [cx, cz] = ringMiddle(ring);
  const len = Math.hypot(cx - best[0], cz - best[1]) || 1;
  const step = Math.min(0.7, len / 2);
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
  if (s.dist - s.half > STREET_REACH - 10) return { built: null, reason: "far" };
  let rect = canopyRect(ox, oz, ring, s);
  const g = rect ? probe.groundAt(rect.x, rect.z) : null;
  if (rect && g !== null) {
    const isClear = (r: CanopyRect) =>
      canopyPoints(r).every(([x, z]) => !probe.isRoad(x, z) && !probe.roofOver(x, z, g + 1.5));
    if (!isClear(rect)) {
      // Once smaller, round the same middle.
      const smaller = { ...rect, length: rect.length * 0.7, depth: rect.depth * 0.7 };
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
    mid + half + 1.5,
    mid - half - 1.5,
    mid + half + 4,
    mid - half - 4,
  ];
  const here = (ox - s.x) * s.tx + (oz - s.z) * s.tz;
  const alongs =
    rect && g !== null
      ? [...ends((rect.x - s.x) * s.tx + (rect.z - s.z) * s.tz, rect.length / 2), here]
      : front
        ? [...ends(front.along, front.width / 2), ...SIGN_SLIDE.map((d) => here + d)]
        : SIGN_SLIDE.map((d) => here + d);
  const inset = 0.8;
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
  const start = Math.max(0, s.half - 1.5);
  const sx = s.x + s.tx * along + s.nx * start;
  const sz = s.z + s.tz * along + s.nz * start;
  const g0 = probe.groundAt(sx + s.nx * 3, sz + s.nz * 3);
  if (g0 === null) return null;
  const hit = probe.wall(sx, g0 + 1.6, sz, s.nx, s.nz, STATION_WALL_REACH);
  if (hit === "reading") return "wait";
  if (!hit || hit.nx * s.nx + hit.nz * s.nz > -0.7) return null;
  const wx = sx + s.nx * hit.d;
  const wz = sz + s.nz * hit.d;
  const g = probe.groundAt(wx + hit.nx * 0.6, wz + hit.nz * 0.6) ?? g0;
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
      glow: 0.9 * artGlow(chain),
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
      back: "band",
      sides: "band",
      glow: 0.9 * artGlow(chain),
      underGlow: CANOPY_UNDER_GLOW,
    },
  ];
  const pillarsA = r.length >= 12 ? [-0.32, 0.32] : [0];
  const pillarsN = r.depth >= 8 ? [-0.3, 0.3] : [0];
  for (const fa of pillarsA)
    for (const fn of pillarsN)
      parts.push({
        x: r.x + r.tx * fa * r.length + nx * fn * r.depth,
        y: g,
        z: r.z + r.tz * fa * r.length + nz * fn * r.depth,
        w: 0.45,
        h: CANOPY.under,
        d: 0.45,
        fx: r.tx,
        fz: r.tz,
        colour: PALE,
        solid: true,
      });
  // Islands along the street between the pillars' rows, a pump on each.
  const islands = r.length >= 12 ? [-0.18, 0.18] : [0];
  for (const fa of islands) {
    const ix = r.x + r.tx * fa * r.length;
    const iz = r.z + r.tz * fa * r.length;
    parts.push({
      x: ix,
      y: g,
      z: iz,
      w: 1.0,
      h: 0.2,
      d: 3.2,
      fx: r.tx,
      fz: r.tz,
      colour: 0xc9ccd0,
      solid: true,
    });
    parts.push({
      x: ix,
      y: g + 0.2,
      z: iz,
      w: 0.9,
      h: 1.65,
      d: 0.6,
      fx: nx,
      fz: nz,
      colour: hex(c.ground),
      solid: true,
    });
  }
  return parts;
}
