import type { Statute } from "./roadStandards";

/**
 * 東京都「道路占用許可基準」（昭和52年9月1日 告示第751号、東京都道路占用規則 第4条）: what may stand on or
 * over a 都道, for the things of the kerbside (src/world/kerbsidePlan.ts). Read on 2026-12-13 from the 建設局's
 * copy (https://www.kensetsu.metro.tokyo.lg.jp/content/000061300.pdf). Only what the text says; shares,
 * sizes and the rest of what the game had to choose are in src/world/kerbsideAssumptions.ts.
 *
 * 区道 have their 区's own criteria, which were not read: the game takes the 都's for every street.
 */

const TEXT = "東京都 道路占用許可基準（昭和52年告示第751号）第二 細則";

/**
 * 日よけ, the kind rolled up by hand (巻き上げ式): its lowest edge over the road's surface (m), at least. One fixed in
 * place needs 4.5 m over a 車道, which no shop's has: the game's are the rolled-up kind, let down.
 */
export const AWNING_LOWEST: Statute<number> = { value: 2.5, source: `${TEXT} 十三 1(一)` };

/**
 * …and how far it may stand out over the road (m), at most: over the 歩道, or over a road without one from
 * `wideFrom` m; and over a narrower road without one.
 */
export const AWNING_OVER_ROAD: Statute<{ pavement: number; narrow: number; wideFrom: number }> = {
  value: { pavement: 1.0, narrow: 0.5, wideFrom: 8 },
  source: `${TEXT} 十三 1(三)`,
};

/** タクシー乗り場標識 on a 歩道: a side of its board, and its top over the road's surface (m), at most. */
export const TAXI_SIGN: Statute<{ side: number; top: number }> = {
  value: { side: 0.6, top: 2.5 },
  source: `${TEXT} 二十九 1(三)`,
};

/** 地理案内板: its board's width and height, its top and its foot over the road's surface (m), and its posts' thickness. */
export const MAP_BOARD: Statute<{ width: number; height: number; top: number; foot: number; post: number }> =
  {
    value: { width: 2.5, height: 2, top: 3, foot: 0.5, post: 0.2 },
    source: `${TEXT} 二十七の二`,
  };

/**
 * What stands on a road keeps this far (m), in principle, from a 横断歩道・消火栓・街角・交通信号機・道路標識・消火栓標識
 * (`corner`), and from a bus stop, a bridge, a tunnel and a 踏切道 (`busStop`). What the game keeps of it: the
 * crosswalks, the corners, the hydrants and the bus stops; a signal's or a sign's post only has to be clear of
 * the thing itself (kerbsidePlan.ts isOffPosts).
 */
export const OCCUPANCY_APART: Statute<{ corner: number; busStop: number }> = {
  value: { corner: 5, busStop: 10 },
  source: "東京都 道路占用許可基準（昭和52年告示第751号）第一 一(三)(1)・(3)",
};

export const ROAD_OCCUPANCY_STANDARDS: Readonly<Record<string, Statute<unknown>>> = {
  AWNING_LOWEST,
  AWNING_OVER_ROAD,
  TAXI_SIGN,
  MAP_BOARD,
  OCCUPANCY_APART,
};
