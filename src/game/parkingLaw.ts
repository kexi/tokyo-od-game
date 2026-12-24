/**
 * The numbers of the 放置駐車 checks (main.ts): where stopping or parking is prohibited (道路交通法
 * 第44条・第45条) and when a car counts as left (第51条の4). Named here, not written in main.ts, so
 * native/LawRules.cmake reads the same values for the Mac build.
 */

/** The street the car stands on is looked for within this (m). */
export const PARKED_ROAD_M = 15;
/** The driver is farther from the car than this: it cannot be moved at once (m). */
export const LEFT_CAR_M = 5;
/** 駐停車禁止 reaches this far from a junction's side edge or a crosswalk's edges (m). */
export const NO_STOPPING_M = 5;
/** A crosswalk is 4 m wide: its edges are this far either side of its centre (m). */
export const CROSSWALK_HALF_M = 2;
