import { regionAt, type RegionId } from "../geo/playArea";
import { CLEARANCE_HEIGHT } from "../law/roadStandards";
import {
  CATENARY_POLE,
  COLUMN_SPACING,
  DECK_DEPTH,
  DECK_SHOULDER,
  LEVEL_STEP,
  MONORAIL_CAR,
  MONORAIL_GIRDER,
  MONORAIL_GRADE,
  MONORAIL_HANG,
  MONORAIL_LEVEL,
  MONORAIL_PAINT,
  MONORAIL_PIER,
  MONORAIL_PIER_SPACING,
  RAIL_GRADE,
  RAIL_LEVEL,
  SHARED_DECK_REACH,
  THIN_DECK_DEPTH,
  TRACK_HALF,
} from "./railViaductAssumptions";

/**
 * How a kind of elevated track is built: its cross-section, how high it runs, what has to clear under
 * it over a street, and what carries it. railViaductPlan.ts plans each style's tracks with its own
 * numbers and railViaducts.ts draws each by its style.
 *
 * - rail: the RC rigid-frame viaduct of a railway (#353): a deck with 高欄, square columns under the
 *   tracks, 電化柱. Its numbers are the ones the planner had before styles (railViaductAssumptions.ts).
 * - monorail: the 懸垂式 (SAFEGE) monorail of 千葉: one steel box girder per track, open at the bottom,
 *   the bogies run inside it and the car hangs under it. Carried by steel piers beside the tracks (a T
 *   between two tracks, a 門形 over a street), never under the girder, where the car is.
 */
export type StyleId = "rail" | "monorail";

export type ViaductStyle = {
  id: StyleId;
  /** Rail level (the top) over the smoothed ground where nothing holds it lower. */
  level: number;
  /** Half the width a track takes, and what the deck reaches past an outer track's half. */
  trackHalf: number;
  shoulder: number;
  /** Depth from the top to the underside, and the thinnest it may be made over a street. */
  depth: number;
  thinDepth: number;
  /** Open height that must stay over a street, under the underside (V2 / M2). */
  streetClearance: number;
  /**
   * How far from the track centre a street counts as under it (V2 / M2): the deck's outer edge for a
   * railway, the hanging car's half width for the monorail.
   */
  underReach: number;
  grade: number;
  /** Rail level to rail level where a track of this style crosses over another of its style (V4). */
  levelStep: number;
  /** Neighbouring tracks this close share one deck (0: never; the monorail's girders stay apart). */
  sharedReach: number;
  /** What carries it: square columns under the tracks, or piers beside them. */
  support: "columns" | "piers";
  /** Along-track distance between the columns or piers. */
  spacing: number;
  /** 電化柱 (spacing, height over rail level), or null for none. */
  catenary: { spacing: number; height: number } | null;
  /** 高欄 on the outer edges. */
  parapet: boolean;
  /**
   * Where two crossing tracks have the same 1:25,000 level, raise one anyway (M5). Why only the
   * monorail: its crossing at one height puts a girder through the other line's hanging car; a
   * railway's is counted as before (crossingsClash).
   */
  guessCrossings: boolean;
  /**
   * The paint of a style drawn in steel (its faces' tones, the grime toward a side's lower edge, the
   * span-to-span variation), or null for the railway's concrete, drawn in the flat colours it had.
   */
  finish: ViaductFinish | null;
};

export type ViaductFinish = (typeof MONORAIL_PAINT)["value"];

export const RAIL_STYLE: ViaductStyle = {
  id: "rail",
  level: RAIL_LEVEL.value,
  trackHalf: TRACK_HALF.value,
  shoulder: DECK_SHOULDER.value,
  depth: DECK_DEPTH.value,
  thinDepth: THIN_DECK_DEPTH.value,
  streetClearance: CLEARANCE_HEIGHT.value,
  underReach: TRACK_HALF.value + DECK_SHOULDER.value,
  grade: RAIL_GRADE.value,
  levelStep: LEVEL_STEP.value,
  sharedReach: SHARED_DECK_REACH.value,
  support: "columns",
  spacing: COLUMN_SPACING.value,
  catenary: CATENARY_POLE.value,
  parapet: true,
  guessCrossings: false,
  finish: null,
};

const girder = MONORAIL_GIRDER.value;
/** Half the widest car (公表値) and a little room: what of the street the hanging car is over. */
const CAR_HALF = MONORAIL_CAR.value.maxWidth / 2 + 0.1;

export const MONORAIL_STYLE: ViaductStyle = {
  id: "monorail",
  level: MONORAIL_LEVEL.value,
  trackHalf: girder.width / 2,
  shoulder: 0,
  depth: girder.depth,
  thinDepth: girder.depth,
  // 構造令 第12条 4.5 m under the car, which hangs MONORAIL_HANG under the girder.
  streetClearance: CLEARANCE_HEIGHT.value + MONORAIL_HANG.value,
  underReach: CAR_HALF,
  grade: MONORAIL_GRADE.value,
  // The upper car's lowest point over the lower girder's top, and 0.6 m between.
  levelStep: MONORAIL_HANG.value + girder.depth + 0.6,
  sharedReach: 0,
  support: "piers",
  spacing: MONORAIL_PIER_SPACING.value,
  catenary: null,
  parapet: false,
  guessCrossings: true,
  finish: MONORAIL_PAINT.value,
};

export const VIADUCT_STYLES: Readonly<Record<StyleId, ViaductStyle>> = {
  rail: RAIL_STYLE,
  monorail: MONORAIL_STYLE,
};

/** The pier of the monorail style (MONORAIL_PIER) and the car's half width, for the planner. */
export const MONORAIL_PIER_SHAPE = { ...MONORAIL_PIER.value, carHalf: CAR_HALF };

/**
 * The regions whose 特殊鉄道 (GSI ftCode 2811–2814) are all 懸垂式 monorails, drawn in the monorail
 * style: 千葉市中央区 has the 千葉都市モノレール and no other 特殊鉄道. Why not everywhere: Tokyo's 特殊鉄道
 * are 跨座式 monorails (東京モノレール, 多摩) and new transits on decks (ゆりかもめ, 日暮里・舎人ライナー),
 * which GSI does not tell apart; they are not drawn.
 */
const SUSPENDED_MONORAIL_REGIONS: ReadonlySet<RegionId> = new Set(["chiba-chuo"]);

/** Whether a 特殊鉄道 track at the point is drawn (as a 懸垂式 monorail). */
export function isSuspendedMonorailAt(lat: number, lon: number): boolean {
  const region = regionAt(lat, lon);
  return region !== null && SUSPENDED_MONORAIL_REGIONS.has(region.id);
}
