/**
 * The numbers of the 道路交通法 checks in the driver's seat (main.ts books them): 無灯火 (第52条),
 * 座席ベルト (第71条の3), 警音器 (第54条第2項) and 携帯電話 (第71条第5号の5). Named here, not written in
 * main.ts, so native/LawRules.cmake reads the same values for the Mac build.
 */

/** 無灯火 is judged while it is darker than this (Environment.nightFactor, 0 day ... 1 night). */
export const NO_LIGHTS_NIGHT = 0.5;
export const NO_LIGHTS_KMH = 5;
export const NO_LIGHTS_COOLDOWN_MS = 300_000;

export const SEAT_BELT_KMH = 10;
export const SEAT_BELT_COOLDOWN_MS = 600_000;

/** A tap of the horn shorter than this is not judged (s). */
export const HORN_HELD_S = 0.4;
/** The dangers a horn may prevent: someone on foot ahead within this, another vehicle all round (m). */
export const HORN_PEOPLE_M = 20;
export const HORN_VEHICLES_M = 12;
export const HORN_COOLDOWN_MS = 30_000;

export const PHONE_KMH = 5;
export const PHONE_COOLDOWN_MS = 30_000;
