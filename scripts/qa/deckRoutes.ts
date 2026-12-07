/**
 * The drives over the decks (P2.7-5 4.4): every route the earlier drives took (P3's cruise, P6's
 * autopilot, P7's Rainbow Bridge, P9's 麻布台 tunnel) plus 台場出口, written by run and run distance so
 * a rebuild that renumbers the chunks (v2 moves the decks) does not break them. scripts/qa/drive-deck.ts
 * drives one (`just check-deck-drive <label> <route>`); deckDriveVerdict.ts judges it. Pure: the
 * script resolves a place to a chunk with chunkAt over the data it serves.
 *
 * Why run distances and not chunk ids (as P7 did): P7's ends 45177681:15 and 45177678:17 no longer
 * existed by P2.7-4, so those drives ran to their time limit and "reached" nothing.
 */
import { ST, STATION_STRIDE, type XwChunk } from "../../src/expressway/format.ts";

/** A place on a run: its id and the run distance (m). */
export type RunPlace = { run: string; s: number };

export type CruiseRoute = {
  id: string;
  kind: "cruise";
  /** Where the car is put (on the deck, in `lane`); the game starts at that station's lon/lat. */
  from: RunPlace;
  /** The lane the car is put in and keeps (0 the left, the default). */
  lane?: number;
  /** The runs the cruise prefers at a fork, in that order. */
  prefer: string[];
  /** Reached on the chunk holding this place; `street`: once off the decks after its run. */
  to: RunPlace | { run: string; street: true };
  kmh: number;
  /** Game seconds the drive may take at most. */
  seconds: number;
  /** What the earlier drive was (knowledge/expressway-generation.md). */
  was: string;
};

export type AutoRoute = {
  id: string;
  kind: "auto";
  /** The game's start (lat,lon): the street near the entrance. */
  start: string;
  /** The entrance ramp: the car is put on the street connector at its foot (P6's drive). */
  entrance: string;
  /** Where the autopilot is sent (debug.expressway.route). */
  to: { lat: number; lon: number };
  seconds: number;
  was: string;
};

/**
 * How fast a wall-stop drive comes at the wall: the section's posted limit, 1.5 times it, or flat
 * out from the start (the speed reached is recorded, R1-1b 7.3).
 */
export type WallSpeed = "posted" | "over" | "full";

/**
 * A drive into the wall at a run's end with nothing going on (R1-1b 7.3): put the car on `from` in
 * `lane`, cruise towards the end at `speed`, and keep on 5 s after it stands. It passes when the car
 * neither falls, nor comes past the end (its centre), nor stands on the wall's top (deckDriveVerdict.ts
 * wallStopFailures). Only a run's far end (`end`): every wall the drives meet is one.
 */
export type WallRoute = {
  id: string;
  kind: "wall";
  from: RunPlace;
  lane: number;
  prefer: string[];
  /** The run whose end has the wall. */
  wall: string;
  speed: WallSpeed;
  seconds: number;
  /** Not the default data: the folder the dev server must serve for it (left out of `all`). */
  data?: RouteData;
  was: string;
};

/**
 * The data a route is driven over when not the default: "ship-g3" G3 (ship, pruned, cut, central),
 * "ship-g1" G1 (ship, pruned), as R1-1b's measuring folders.
 */
export type RouteData = "ship-g3" | "ship-g1";

export type DeckRoute = (CruiseRoute & { data?: RouteData }) | AutoRoute | WallRoute;

/** The ends the wall-stop drives come at (R1-1b 7.3, 7.4), each in both lanes at the three speeds. */
const WALL_ENDS: ReadonlyArray<{
  wall: string;
  from: RunPlace;
  prefer: string[];
  data?: RouteData;
  was: string;
}> = [
  {
    wall: "45068170",
    from: { run: "24402611", s: 4850 },
    prefer: ["24402611", "45068170"],
    was: "汐留の取付け 45068170:end（坑口、対向の組）へ、内回り 24402611 の s 4,850 から",
  },
  {
    wall: "24039751",
    from: { run: "895902565", s: 470 },
    prefer: ["895902565", "24039751"],
    was: "霞が関の掘割 24039751:end へ、895902565 の中ほど（seam で 24039751 へ続く）から",
  },
  {
    wall: "5213324",
    from: { run: "5213324", s: 990 },
    prefer: ["5213324"],
    was: "1 号羽田線の盛土の端 5213324:end へ、端の 400 m 手前から",
  },
  {
    wall: "4848762",
    from: { run: "4848762", s: 4490 },
    prefer: ["4848762"],
    was: "台場の坑口の端 4848762:end（cut）へ、端の 400 m 手前から",
  },
  {
    wall: "28368866",
    from: { run: "28368866", s: 8033 },
    prefer: ["28368866"],
    data: "ship-g3",
    was: "ship（G3、central）: 高井戸の高架の端 28368866:end（8.31 m）へ、端の 400 m 手前から",
  },
  {
    wall: "45661183",
    from: { run: "45661183", s: 1379 },
    prefer: ["45661183"],
    data: "ship-g3",
    was: "ship（G3、central）: 1｜K1 の高架の端 45661183:end（11.17 m）へ、端の 400 m 手前から",
  },
];

/** The wall-stop routes: every end above, lanes 0 and 1, the three speeds. */
export const WALL_ROUTES: readonly WallRoute[] = WALL_ENDS.flatMap((e) =>
  [0, 1].flatMap((lane) =>
    (["posted", "over", "full"] as const).map((speed) => ({
      id: `wall-${e.wall}-lane${lane}-${speed}`,
      kind: "wall" as const,
      from: e.from,
      lane,
      prefer: e.prefer,
      wall: e.wall,
      speed,
      seconds: 120,
      ...(e.data ? { data: e.data } : {}),
      was: `新設（R1-1b）: ${e.was}、車線 ${lane}、${speed}`,
    })),
  ),
);

/** The route check-deck-drive takes when none is named (P3's, as before). */
export const DEFAULT_ROUTE = "shibakoen-shiodome";

export const DECK_ROUTES: readonly DeckRoute[] = [
  {
    id: "shibakoen-shiodome",
    kind: "cruise",
    from: { run: "207111988", s: 2 },
    prefer: ["207111988", "24402125", "24402611"],
    to: { run: "24402125", street: true },
    kmh: 50,
    seconds: 400,
    was: "P3: 芝公園の入口 207111988 → 内回り 24402611 → 汐留出口 24402125 → 一般道（just check-deck-drive）",
  },
  {
    id: "auto-shibakoen-shiodome",
    kind: "auto",
    start: "35.6534,139.7497",
    entrance: "861095931",
    to: { lat: 35.66325, lon: 139.76275 },
    seconds: 300,
    was: "P6 の 1 本目: 一般道 → 芝公園入口 → 内回り → 汐留出口 → 一般道（scratchpad の p6/route.mjs）。S6 PR 7c: 入口の足が地平 run 861095931 になった（207111988 はその seam から）",
  },
  {
    id: "auto-shiodome-shibakoen",
    kind: "auto",
    start: "35.6631,139.7628",
    entrance: "23705286",
    to: { lat: 35.6529, lon: 139.7464 },
    seconds: 480,
    was: "P6 の 2 本目: 一般道 → 汐留入口 45068172 → 外回り 45021976 → 芝公園出口 4853798 → 一般道。S6 PR 7c: 入口の足が地平 run 23705286 になった（45068172 はその seam から）",
  },
  {
    id: "rainbow-upper-east",
    kind: "cruise",
    from: { run: "4848762", s: 1790 },
    prefer: ["4848762"],
    to: { run: "4848762", s: 2720 },
    kmh: 60,
    seconds: 240,
    was: "P7 upper-forward: 4848762:9 → :26 の橋の上と取付け",
  },
  {
    id: "rainbow-upper-west",
    kind: "cruise",
    from: { run: "45019020", s: 1995 },
    prefer: ["45019020"],
    to: { run: "45019020", s: 2925 },
    kmh: 60,
    seconds: 240,
    was: "P7 upper-backward: 45019020:9 → :24",
  },
  {
    id: "daiba-upper-east",
    kind: "cruise",
    from: { run: "4848762", s: 3600 },
    prefer: ["4848762"],
    to: { run: "4848762", s: 4200 },
    kmh: 60,
    seconds: 240,
    was: "PR 3（DEM の空白の埋め方）: 台場の取付け 4848762:38（s 3918〜3983）が下の海の地面とともに 4.8 m 上がった所",
  },
  {
    id: "daiba-upper-west",
    kind: "cruise",
    from: { run: "45019020", s: 550 },
    prefer: ["45019020"],
    to: { run: "45019020", s: 1150 },
    kmh: 60,
    seconds: 240,
    was: "PR 3（DEM の空白の埋め方）: 台場の取付け 45019020:4（s 751〜902）が下の海の地面とともに 4.8 m 上がった所",
  },
  {
    id: "rainbow-lower-east",
    kind: "cruise",
    from: { run: "45177681", s: 1160 },
    prefer: ["45177681"],
    to: { run: "45177681", s: 3400 },
    kmh: 40,
    seconds: 400,
    was: "P7 lower-forward: 45177681:4 → 下層の終わり（P7 の :15 は今のデータに無い）",
  },
  {
    id: "rainbow-lower-west",
    kind: "cruise",
    from: { run: "45177678", s: 880 },
    prefer: ["45177678"],
    to: { run: "45177678", s: 3290 },
    kmh: 40,
    seconds: 400,
    was: "P7 lower-backward: 45177678:3 → 下層の終わり（P7 の :17 は今のデータに無い）",
  },
  {
    id: "auto-shibaura-entrance",
    kind: "auto",
    start: "35.6333,139.7786",
    entrance: "4848755",
    to: { lat: 35.634836, lon: 139.768653 },
    seconds: 240,
    was: "新設（P2.7 R1-2b PR 1）: 芝浦入口 4848755 の足の接続路から、盛土（4848755:0、脇の街路の線 212 を外した所）を上って高架の終わりへ",
  },
  {
    id: "daiba-exit",
    kind: "cruise",
    from: { run: "4848762", s: 2300 },
    prefer: ["4848889", "45177681", "4848762"],
    to: { run: "45177681", s: 3390 },
    kmh: 50,
    seconds: 300,
    was: "新設（P2.7-5）: 4848762 → 台場出口 4848889 → 臨港道路 45177681（v2 で最も動く run）",
  },
  {
    id: "azabudai-tunnel",
    kind: "cruise",
    from: { run: "45021976", s: 3175 },
    prefer: ["45021976", "737538573", "895902565"],
    to: { run: "895902565", s: 60 },
    kmh: 50,
    seconds: 200,
    was: "P9: 外回り 45021976:19 → 掘割・トンネル 737538573 → 895902565",
  },
  {
    id: "haneda-up-seam",
    kind: "cruise",
    from: { run: "45554541", s: 1150 },
    prefer: ["45554541", "45554540"],
    to: { run: "45554540", s: 300 },
    kmh: 60,
    seconds: 120,
    was: "新設（S6 PR 7c）: 1 号羽田線の地平 run 45554541 → 高架 45554540 の seam を越える",
  },
  {
    id: "haneda-down-seam",
    kind: "cruise",
    from: { run: "45021972", s: 7900 },
    prefer: ["45021972", "5213324"],
    to: { run: "5213324", s: 300 },
    kmh: 60,
    seconds: 120,
    was: "新設（S6 PR 7c）: 1 号羽田線の高架 45021972 → 地平 run 5213324 の seam を越える",
  },
  {
    id: "shiodome-approach-in",
    kind: "cruise",
    from: { run: "45068169", s: 10 },
    prefer: ["45068169", "45021976"],
    to: { run: "45021976", s: 200 },
    kmh: 50,
    seconds: 120,
    was: "新設（S6 PR 7c）: 汐留の取付け 45068169（坑口の外の地平 run、盛土・掘割）→ 外回り 45021976 の seam",
  },
  {
    id: "shiodome-approach-out",
    kind: "cruise",
    from: { run: "24402611", s: 4850 },
    lane: 1,
    prefer: ["24402611", "45068170"],
    to: { run: "45068170", s: 160 },
    kmh: 50,
    seconds: 120,
    was: "新設（S6 PR 7c）: 内回り 24402611 → 汐留の取付け 45068170 を坑口の手前まで、車線 1。7c で車線 0 は 24402611:33 s 22.3 で汐留出口 24402125:0 の壁高欄に当たって止まった。A1 で出口の壁高欄は車線の縁の間の分離壁 1 本になり、車線 0 は shiodome-approach-out-lane0 で走る",
  },
  {
    id: "shiodome-approach-out-lane0",
    kind: "cruise",
    from: { run: "24402611", s: 4850 },
    lane: 0,
    prefer: ["24402611", "45068170"],
    // To s 100: from s 140 the exit ramp passes over 45068170 3.8 m or less above, 1.3–3 m to the side
    // (S7-2's, touchdown:24402125|45068170), not this PR's.
    to: { run: "45068170", s: 100 },
    kmh: 50,
    seconds: 120,
    was: "新設（A1）: 内回り 24402611 の車線 0 で、汐留出口 24402125 の分離壁の脇（手放しの点 run s 約 4951 から）を抜けて取付け 45068170 へ。7c で止まった 24402611:33 s 22.3 を止まらずに通る",
  },
  {
    id: "shiodome-exit-right",
    kind: "cruise",
    from: { run: "24402125", s: 20 },
    lane: 1,
    prefer: ["24402125"],
    // To 24402125:1 (s 197 on, one lane): past the 分離壁 (s 94–186), short of the street at its foot,
    // where the traffic there made every try an accident (invalid).
    to: { run: "24402125", s: 300 },
    kmh: 40,
    seconds: 120,
    was: "新設（A1）: 汐留出口 24402125 の右の車線（分離壁の側）を 1 車線になる 24402125:1 まで。shibakoen-shiodome は車線 0（左）を走る",
  },
  {
    id: "haneda-down-nose-step",
    kind: "cruise",
    from: { run: "45021972", s: 560 },
    lane: 0,
    prefer: ["45021972"],
    to: { run: "45021972", s: 700 },
    kmh: 60,
    seconds: 60,
    was: "新設（A1）: 45021972 の車線 0（下の床版）で、4848762 との並走と低い壁の段（nose-step、s 642〜650）の脇を通る",
  },
  {
    id: "haneda-up-thin-divider-lower",
    kind: "cruise",
    from: { run: "45554540", s: 7200 },
    lane: 0,
    prefer: ["45554540"],
    to: { run: "45554540", s: 7320 },
    kmh: 60,
    seconds: 60,
    was: "新設（A1）: 45554540 の車線 0（下の床版）で、45019020 の細い分離壁（thin-divider）と低い壁の段、手放しの点の脇を通る",
  },
  {
    id: "thin-divider-45019020-upper",
    kind: "cruise",
    from: { run: "45019020", s: 4020 },
    lane: 1,
    prefer: ["45019020"],
    to: { run: "45019020", s: 4110 },
    kmh: 60,
    seconds: 60,
    was: "新設（A1）: 45019020 の右の車線（上の床版、分離壁の側）で、45554540 との細い分離壁（s 4044〜4081）と低い壁の段を通る",
  },
  {
    id: "thin-divider-4848762-upper",
    kind: "cruise",
    from: { run: "4848762", s: 470 },
    lane: 1,
    prefer: ["4848762"],
    to: { run: "4848762", s: 780 },
    kmh: 60,
    seconds: 60,
    was: "新設（A1）: 4848762 の右の車線（上の床版、分離壁の側）で、45021972 との分離壁（細い所 s 504〜522）を通る",
  },
  {
    id: "onward-931759044-172358470",
    kind: "cruise",
    from: { run: "931759044", s: 20 },
    prefer: ["931759044", "172358470"],
    // Reached once on 172358470:0 (23 m long, its own end a wall): the turn at the node is the check.
    to: { run: "172358470", s: 5 },
    kmh: 40,
    seconds: 60,
    data: "ship-g3",
    was: "新設（R1-1b 3.3）: ship（G3、central）のランプ 931759044 の端の節点で 79° 折れて 172358470 へ（壁は立てず、面の脇を箱で塞ぐ所）。main（壁の無い版）でも同じに走らせて並べる",
  },
  {
    id: "onward-756785283-by-203832847",
    kind: "cruise",
    from: { run: "756785283", s: 2 },
    prefer: ["756785283"],
    to: { run: "756785283", s: 60 },
    kmh: 40,
    seconds: 60,
    data: "ship-g3",
    was: "新設（R1-1b 追記 4 D7）: G3 の 756785283 を、203832847:start の脇（壁が 0.25 m 譲った縁）で通り抜ける。main（壁の無い版）と並べる",
  },
  ...[0, 1].map((lane) => ({
    id: `onward-491625692-763353050-lane${lane}`,
    kind: "cruise" as const,
    from: { run: "491625692", s: 1380 },
    lane,
    prefer: ["491625692", "763353050"],
    to: { run: "763353050", s: 10 },
    kmh: 40,
    seconds: 60,
    data: "ship-g1" as const,
    was: `新設（R1-1b 追記 4 D7）: ship（G1）の 491625692 → 763353050 を、763353049:start の脇（壁が 1.2 m 譲った縁）で通り抜ける、車線 ${lane}。main と並べる`,
  })),
];

/** Every route by id: the table above and the wall-stop drives. */
const EVERY_ROUTE: readonly DeckRoute[] = [...DECK_ROUTES, ...WALL_ROUTES];

/** The routes `all` drives over the default data (a route on other data is driven by name only). */
export const DEFAULT_DATA_ROUTES: readonly DeckRoute[] = EVERY_ROUTE.filter(
  (r) => r.kind === "auto" || r.data === undefined,
);

export function routeOf(id: string): DeckRoute {
  const r = EVERY_ROUTE.find((x) => x.id === id);
  if (!r) throw new Error(`unknown route ${id} (${EVERY_ROUTE.map((x) => x.id).join(", ")})`);
  return r;
}

/** The runs a route names (its places and preferences): each must be in the data. */
export function runsOf(r: DeckRoute): string[] {
  if (r.kind === "auto") return [r.entrance];
  if (r.kind === "wall") return [...new Set([r.from.run, r.wall, ...r.prefer])];
  return [...new Set([r.from.run, r.to.run, ...r.prefer])];
}

/** The chunk of a run holding run distance s, the share of the chunk there and its station's lon/lat. */
export function chunkAt(
  byRun: ReadonlyMap<string, readonly XwChunk[]>,
  p: RunPlace,
): { xid: string; k: number; share: number; lon: number; lat: number } | null {
  const list = byRun.get(p.run) ?? [];
  for (const c of list) {
    const s0 = c.st[ST.s];
    const last = c.st.length - STATION_STRIDE;
    const s1 = c.st[last + ST.s];
    const isInside = p.s >= s0 && p.s <= s1;
    if (!isInside) continue;
    let i = 0;
    while (i + STATION_STRIDE < last && c.st[i + STATION_STRIDE + ST.s] <= p.s) i += STATION_STRIDE;
    return {
      xid: c.id,
      k: c.k,
      share: s1 > s0 ? (p.s - s0) / (s1 - s0) : 0,
      lon: c.st[i + ST.lon],
      lat: c.st[i + ST.lat],
    };
  }
  return null;
}
