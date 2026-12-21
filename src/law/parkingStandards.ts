import type { Statute } from "./roadStandards";

/**
 * Where a vehicle may not be left at the side of a road (道路交通法), for the parked cars the kerbside
 * places (src/world/kerbsidePlan.ts). Only what the statute says; shares and sizes of this game are in
 * src/world/kerbsideAssumptions.ts. 第44条第1項 was read in full in two municipal extracts of the Act,
 * 第45条 in a police handout that lists it by article and paragraph (knowledge/kerbside.md names them).
 *
 * Why main.ts's parkingPlace keeps its own 5 m (src/game/parkingLaw.ts): that is the judgement of the player's violations,
 * being reworked elsewhere; the figures are the same (tests/kerbside.test.ts).
 */

/** 第44条第1項第2号・第3号: no stopping within this of a junction's side edge, a corner, a crosswalk. */
export const NO_STOPPING_NEAR: Statute<{ junction: number; crosswalk: number }> = {
  value: { junction: 5, crosswalk: 5 },
  source: "道路交通法 第44条第1項第2号・第3号",
};

/** 第44条第1項第6号: no stopping within this of either side of a 踏切 (from its edge, each way). */
export const NO_STOPPING_LEVEL_CROSSING: Statute<number> = {
  value: 10,
  source: "道路交通法 第44条第1項第6号",
};

/** 第44条第1項第5号: within this of a bus stop's post, while its buses run. */
export const NO_STOPPING_BUS_STOP: Statute<number> = {
  value: 10,
  source: "道路交通法 第44条第1項第5号",
};

/** 第45条第1項第4号: no parking within this of a 消火栓 or a 指定消防水利's sign. */
export const NO_PARKING_HYDRANT: Statute<number> = {
  value: 5,
  // The handout lists the places without their numbers: the 4th of its list.
  source: "道路交通法 第45条第1項（消火栓・指定消防水利。号は資料の並びから第4号）",
};

/** 第45条第2項: no parking where less than this would be left of the road on the vehicle's right. */
export const ROOM_ON_THE_RIGHT: Statute<number> = {
  value: 3.5,
  source: "道路交通法 第45条第2項",
};

/** JARTIC 共通規制種別コード of 駐停車禁止 and 駐車禁止 (第44条・第45条第1項: by signs). */
export const NO_PARKING_CODES: Statute<readonly number[]> = {
  value: [65, 115],
  source: "道路交通法 第44条第1項・第45条第1項（道路標識等による禁止）",
};

export const PARKING_STANDARDS: Readonly<Record<string, Statute<unknown>>> = {
  NO_STOPPING_NEAR,
  NO_STOPPING_LEVEL_CROSSING,
  NO_STOPPING_BUS_STOP,
  NO_PARKING_HYDRANT,
  ROOM_ON_THE_RIGHT,
  NO_PARKING_CODES,
};
