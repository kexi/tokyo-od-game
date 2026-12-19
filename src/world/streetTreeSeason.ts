import { Color } from "../gpu";
import type { LeafKind } from "./streetTreeKinds";

/**
 * The street trees through the year: how many of its leaves a tree has and their colour, by the date.
 *
 * The dates of 桜・いちょう・かえで are the normals (1991–2020) of 東京 in the 気象庁 生物季節観測:
 * いちょう and かえで are the observed day less the 平年差 of 2025 and of 2026, which agree
 * (https://www.data.jma.go.jp/sakura/data/phn_012.html … phn_015.html, read 2026-12-13); 桜 is printed
 * as such (https://www.data.jma.go.jp/tokyo/shosai/kanyoho/sakura/sakura.html). 黄葉日・紅葉日 is when
 * most of the leaves have turned, 落葉日 when about 80 % have fallen.
 * The other species' dates, and every colour, are assumptions (streetTreeAssumptions.ts SPECIES_TABLE).
 */
export const TOKYO_PHENOLOGY = {
  cherryOpens: [3, 24],
  cherryFull: [3, 31],
  ginkgoYellow: [11, 23],
  ginkgoFallen: [12, 3],
  mapleRed: [11, 28],
  mapleFallen: [12, 13],
} as const satisfies Record<string, readonly [number, number]>;

const MONTH_STARTS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const YEAR = 365;

/** Days since 1 January (0 …), of a year without 29 February (which counts as 1 March). */
export function dayOfYear(month: number, day: number): number {
  return MONTH_STARTS[month - 1] + day - 1;
}

/** At `on` [month, day]: the leaves' colour (several: a tree keeps one of them) and their share. */
type Key = { on: readonly [number, number]; colour: number | readonly number[]; leaves: number };
const at = (month: number, day: number, colour: Key["colour"], leaves: number): Key => ({
  on: [month, day],
  colour,
  leaves,
});
const P = TOKYO_PHENOLOGY;

/** In the order of the year; between two the colour and the share go over evenly, round the new year too. */
const SEASONS: Record<LeafKind, readonly Key[]> = {
  ginkgo: [
    at(4, 3, 0x9dbb4e, 0),
    at(4, 20, 0x86ab45, 0.7),
    at(5, 15, 0x587a42, 1),
    at(9, 20, 0x5b8038, 1),
    at(11, 5, 0x9aa23a, 1),
    { on: P.ginkgoYellow, colour: 0xe8b51e, leaves: 0.95 },
    { on: P.ginkgoFallen, colour: 0xdfa51a, leaves: 0.2 },
    at(12, 14, 0xd39a1c, 0),
  ],
  zelkova: [
    at(3, 28, 0x9cb656, 0),
    at(4, 15, 0x86a84a, 0.8),
    at(5, 10, 0x546f40, 1),
    at(10, 10, 0x5e7a35, 1),
    at(11, 5, 0x9b8436, 1),
    at(11, 20, 0xb06f2c, 0.85),
    at(12, 5, 0x9c5a2a, 0.2),
    at(12, 15, 0x8a5028, 0),
  ],
  plane: [
    at(4, 5, 0xa3b860, 0),
    at(4, 25, 0x84a44c, 0.8),
    at(5, 20, 0x5b7945, 1),
    at(10, 25, 0x6b8038, 1),
    at(11, 25, 0xa88c3c, 0.9),
    at(12, 15, 0x93703a, 0.45),
    at(1, 8, 0x805c34, 0),
  ],
  red: [
    at(4, 1, 0xa8b255, 0),
    at(4, 20, 0x86a648, 0.8),
    at(5, 15, 0x526e3d, 1),
    at(10, 20, 0x64783a, 1),
    at(11, 12, 0xb0702c, 1),
    { on: P.mapleRed, colour: [0xb02e1f, 0xc2481f, 0xc87a24], leaves: 0.9 },
    { on: P.mapleFallen, colour: [0x94291f, 0x9c3c20, 0xa06426], leaves: 0.2 },
    at(12, 24, 0x7c3022, 0),
  ],
  yellow: [
    at(4, 1, 0x9fb858, 0),
    at(4, 20, 0x84a548, 0.8),
    at(5, 15, 0x567542, 1),
    at(10, 20, 0x6c8238, 1),
    at(11, 18, 0xc59a31, 0.9),
    at(12, 3, 0xa8792c, 0.2),
    at(12, 13, 0x966828, 0),
  ],
  dogwood: [
    at(4, 8, 0xe9e6dc, 0),
    at(4, 16, [0xf3efe6, 0xeaa6b6, 0xf3efe6], 0.75),
    at(5, 1, [0xefebdf, 0xe59cae, 0xefebdf], 0.85),
    at(5, 12, 0x6f9748, 0.95),
    at(6, 5, 0x5b7a45, 1),
    at(9, 25, 0x6d7a3a, 1),
    at(10, 25, 0x9c4430, 0.95),
    at(11, 15, 0x84262a, 0.7),
    at(12, 1, 0x6e2426, 0),
  ],
  cherry: [
    at(3, 19, 0xe9b7c4, 0),
    { on: P.cherryOpens, colour: 0xf2ccd6, leaves: 0.2 },
    { on: P.cherryFull, colour: 0xf6dde3, leaves: 1 },
    at(4, 6, 0xf0cfd6, 0.7),
    at(4, 13, 0xa9a868, 0.55),
    at(4, 28, 0x65854a, 0.95),
    at(9, 15, 0x66793a, 1),
    at(10, 20, 0xa0622e, 0.8),
    at(11, 10, 0xae4a2a, 0.55),
    at(11, 28, 0x8c3c26, 0),
  ],
  magnolia: [
    at(3, 10, 0xf2efe4, 0),
    at(3, 20, 0xf6f3ea, 0.8),
    at(3, 31, 0xece6d4, 0.5),
    at(4, 8, 0xa5b765, 0.35),
    at(4, 28, 0x6b8a4d, 1),
    at(10, 15, 0x71803a, 1),
    at(11, 12, 0xb0963a, 0.85),
    at(11, 30, 0x8e6f30, 0),
  ],
  crape: [
    at(4, 18, 0x9aa850, 0),
    at(5, 10, 0x6a9142, 0.95),
    at(7, 10, 0x5b7a45, 1),
    at(7, 25, [0xc26384, 0xd9a9bd, 0xa8527c], 1),
    at(9, 15, [0xb65b7b, 0xcf9db2, 0x9c4c74], 1),
    at(10, 5, 0x66803a, 1),
    at(11, 5, 0xbd5c2c, 0.8),
    at(11, 28, 0x92462a, 0),
  ],
  willow: [
    at(3, 3, 0xb3c860, 0),
    at(3, 20, 0xa6c052, 0.75),
    at(4, 20, 0x80994f, 1),
    at(10, 30, 0x7e9845, 1),
    at(12, 1, 0xb2a441, 0.8),
    at(12, 28, 0x9c8a3c, 0),
  ],
  evergreen: [at(2, 1, 0x405437, 1), at(5, 1, 0x55753a, 1), at(7, 1, 0x435c38, 1)],
  camphor: [
    at(3, 20, 0x56703a, 1),
    at(4, 18, 0x8f9f48, 0.85),
    at(5, 15, 0x70964a, 1),
    at(7, 10, 0x526f42, 1),
  ],
  conifer: [at(2, 1, 0x35502f, 1), at(5, 10, 0x486637, 1)],
};

export type Leaves = {
  /** The share of the model's leaves it has, 0 bare … 1 in full leaf. */
  share: number;
  colour: Color;
};

/** A tree turns this many days before or after its kind's dates at most, by its own number. */
export const OWN_DAYS = 5;
/** What a tree's own number is multiplied by before its fraction gives its days (leavesOn). */
export const OWN_DAYS_STRIDE = 7.31;

const last = new Color();
const pick = (colour: Key["colour"], look: number) =>
  typeof colour === "number" ? colour : colour[Math.floor(look * colour.length) % colour.length];

/** The leaves of a tree on a day (dayOfYear). `look` in [0, 1) is the tree's own: its days, its blossom. */
export function leavesOn(kind: LeafKind, day: number, look: number, into?: Leaves): Leaves {
  const out = into ?? { share: 0, colour: new Color() };
  const keys = SEASONS[kind];
  // Why not the same number for the colour: the early ones would all be of one colour.
  const own = (((look * OWN_DAYS_STRIDE) % 1) - 0.5) * 2 * OWN_DAYS;
  const now = (((day + own) % YEAR) + YEAR) % YEAR;
  const dayOf = (key: Key) => dayOfYear(key.on[0], key.on[1]);
  // SEASONS begin in spring: the last of them may lie after the new year.
  const since = (from: number, to: number) => (to - from + YEAR) % YEAR;
  let from = keys.length - 1;
  for (let i = 0; i < keys.length; i++) {
    const a = dayOf(keys[i]);
    const b = dayOf(keys[(i + 1) % keys.length]);
    if (since(a, now) < since(a, b)) from = i;
  }
  const a = keys[from];
  const b = keys[(from + 1) % keys.length];
  const span = since(dayOf(a), dayOf(b)) || YEAR;
  const t = since(dayOf(a), now) / span;
  out.share = a.leaves + (b.leaves - a.leaves) * t;
  out.colour.setHex(pick(a.colour, look)).lerp(last.setHex(pick(b.colour, look)), t);
  return out;
}
