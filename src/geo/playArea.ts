/**
 * Where the game can be played: the regions whose data the pipelines build and the game loads.
 * One table for the game (start, warp, the maps' pan) and the build scripts (what each pipeline
 * keeps), so the box is not copied into every file.
 *
 * Each region's `box` is its wards' e-Stat 町丁 polygons (public/data/areas.json) with a margin,
 * not the play area itself: whether a place can be started at or warped to is decided by the towns
 * (AreaIndex.lookup), the box only drops far rows early and bounds the data pipelines.
 *
 * - tokyo23: 東京 23 区, the box the pipelines used from the start (35.48–35.84, 139.55–139.93).
 * - chiba-chuo: 千葉市中央区 (千葉駅). Its towns span 35.5425–35.6290, 140.0816–140.1752 (e-Stat 2020,
 *   CITY 101 of 千葉県, land only); the box adds about 1 km on each side.
 *
 * Why named regions and not one box around both: a box from 139.55 to 140.19 would take in 浦安・
 * 市川・船橋・習志野, whose data no pipeline builds, and every pipeline would read three times the area.
 */
export type Box = { minLat: number; maxLat: number; minLon: number; maxLon: number };

export type PlayRegion = {
  id: "tokyo23" | "chiba-chuo";
  /** 都道府県 of the region's wards (for "東京都千代田区" or "千葉県千葉市中央区"). */
  prefecture: string;
  /** The 都道府県 as the other languages say it: i18n `place.pref.<prefKey>`. */
  prefKey: "tokyo" | "chiba";
  /** The wards' names as areas.json keeps them. */
  wards: readonly string[];
  box: Box;
};

export const TOKYO23_BOX: Box = { minLat: 35.48, maxLat: 35.84, minLon: 139.55, maxLon: 139.93 };
export const CHIBA_CHUO_BOX: Box = { minLat: 35.53, maxLat: 35.64, minLon: 140.07, maxLon: 140.19 };

/** 千葉市中央区, named with its city: plain 中央区 is Tokyo's (pavements.ts, wards.ts key by name). */
export const CHIBA_CHUO_WARD = "千葉市中央区";

export const PLAY_REGIONS: readonly PlayRegion[] = [
  { id: "tokyo23", prefecture: "東京都", prefKey: "tokyo", wards: [], box: TOKYO23_BOX },
  { id: "chiba-chuo", prefecture: "千葉県", prefKey: "chiba", wards: [CHIBA_CHUO_WARD], box: CHIBA_CHUO_BOX },
];

export type RegionId = PlayRegion["id"];

export const inBox = (box: Box, lat: number, lon: number): boolean =>
  lat >= box.minLat && lat <= box.maxLat && lon >= box.minLon && lon <= box.maxLon;

/** The region whose box holds the point, or null. */
export function regionAt(lat: number, lon: number): PlayRegion | null {
  return PLAY_REGIONS.find((r) => inBox(r.box, lat, lon)) ?? null;
}

/** Whether the point is in any region's box (the data's extent, before areas.json is loaded). */
export const inPlayRegions = (lat: number, lon: number): boolean => regionAt(lat, lon) !== null;

export function playRegion(id: RegionId): PlayRegion {
  const region = PLAY_REGIONS.find((r) => r.id === id);
  if (!region) throw new Error(`no play region ${id}`);
  return region;
}

/** The box around every region, grown by the margins in degrees (the maps' pan limit). */
export function boxAround(latMargin: number, lonMargin: number): Box {
  return {
    minLat: Math.min(...PLAY_REGIONS.map((r) => r.box.minLat)) - latMargin,
    maxLat: Math.max(...PLAY_REGIONS.map((r) => r.box.maxLat)) + latMargin,
    minLon: Math.min(...PLAY_REGIONS.map((r) => r.box.minLon)) - lonMargin,
    maxLon: Math.max(...PLAY_REGIONS.map((r) => r.box.maxLon)) + lonMargin,
  };
}

/**
 * The 都道府県 a ward of areas.json is in: 千葉県 for a ward listed by a region, else 東京都 (the 23
 * wards are not listed: they are areas.json's first 23, and csv.ts WARD_NAMES holds them).
 */
export function prefectureOf(ward: string): string {
  return regionOfWard(ward).prefecture;
}

const regionOfWard = (ward: string): PlayRegion =>
  PLAY_REGIONS.find((r) => r.wards.includes(ward)) ?? PLAY_REGIONS[0];

/** Whether a ward of areas.json is one of another region than the 23 wards (千葉市中央区). */
export const isOtherRegionWard = (ward: string): boolean => regionOfWard(ward).id !== "tokyo23";

/**
 * The region of a place named ward first ("千葉市中央区富士見二丁目", "千代田区丸の内一丁目", as main.ts
 * names the car's place): the one with a ward the name starts with, else the 23 wards' (an unknown
 * place, as "不明", is said in 東京都 as before 千葉市中央区).
 */
export function regionOfPlace(place: string): PlayRegion {
  return PLAY_REGIONS.find((r) => r.wards.some((w) => place.startsWith(w))) ?? PLAY_REGIONS[0];
}
