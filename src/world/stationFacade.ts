// The station building's façade (駅ビル): which PLATEAU buildings are stations, and the bands their
// walls are drawn in (facade.ts stationFront). Pure: no three.js, so the façade worker and the tests
// read it too.
//
// Everything here except the PLATEAU attribute names is an assumption of this game (what a Japanese
// station building looks like from its plaza), not a survey: see knowledge/station-facade.md.
import type { Assumption } from "../expressway/assumptions";

/**
 * Whether a PLATEAU building's gml:name names a station: it ends in 駅 (千葉駅, 新宿駅, 渋谷駅,
 * 京成千葉駅), optionally 駅舎 or 駅ビル. PLATEAU names a building from the 注記 of the base map
 * (数値地形図), so the big station buildings carry one; a name with 駅 inside it (渋谷警察署渋谷駅前交番,
 * 新宿駅南口郵便局) is something by the station, not the station.
 * Why the name and not bldg:usage: 千葉駅 is 業務施設 and 新宿駅's buildings are 商業施設, while 運輸倉庫施設
 * (渋谷駅) is every warehouse and depot too (tile survey 2026-12-20, knowledge/station-facade.md).
 */
export function isStationName(name: unknown): boolean {
  const isText = typeof name === "string";
  if (!isText) return false;
  const trimmed = name.trim();
  return trimmed.length >= 2 && /駅(舎|ビル)?$/.test(trimmed);
}

/**
 * Lowest height (m) drawn as a station building: below it a named feature is a platform roof, a
 * 地下鉄 entrance or a footbridge (新宿駅's 5.5–6.4 m roofs are 普通無壁舎 anyway, and 無壁舎 never
 * count), and the bands would not fit (the sign band ends at 9.5 m).
 */
export const STATION_MIN_HEIGHT_M = 8;

/**
 * The walls' bands from the building's foot (m). The station rule draws it in the texture's 3.5 m
 * storeys (districtRules.ts storeyHeight), so the façade's height is metres. **Assumed** from photos
 * of 千葉駅東口 (2010, 2024) and of 新宿・渋谷: a glazed concourse floor with its entrances and the
 * station mall's shop fronts (to 5 m), the canopy's dark fascia over it, a solid panel band that
 * carries the station's sign, and over that curtain-wall glass in bands between aluminium panels.
 */
export const STATION_BANDS: Assumption<{
  plinth: number;
  transom: number;
  concourseTop: number;
  fasciaTop: number;
  signTop: number;
  sign: readonly [number, number];
  signBar: readonly [number, number];
  module: number;
  glassFoot: number;
}> = {
  value: {
    plinth: 0.25,
    transom: 3.0,
    concourseTop: 5.0,
    fasciaTop: 6.0,
    signTop: 9.5,
    sign: [6.6, 8.9],
    signBar: [7.4, 8.1],
    module: 7.0,
    glassFoot: 0.5,
  },
  verified: false,
  reason:
    "仮定。千葉駅東口の写真（2010・2024、見比べ専用）と新宿・渋谷の駅ビルの見た目から: 1 階はガラスのコンコース（出入口・駅ナカの店）で 5 m、上に庇の鼻先の暗い帯 1 m、その上に看板を掲げる無地のパネルの帯（9.5 m まで）、上は 2 階分（7 m）ごとにガラスの帯とアルミパネルの帯。寸法は写真の階の数から読んだ目安で、測っていない",
};

/** Bays (3.2 m) from one sign to the next along a wall (64 m) and the sign's share of them (19.2 m). */
export const STATION_SIGN_BAYS = 20;
export const STATION_SIGN_SPAN = [0.35, 0.65] as const;
/** Bays between the concourse's columns (9.6 m) and a column's share of them (0.86 m). */
export const STATION_COLUMN_BAYS = 3;
export const STATION_COLUMN_SHARE = 0.09;

/**
 * Share of each module that is glass, by the building's own random number (0 ≤ r < 1): from mostly
 * panels with a glass band (千葉駅, 2024) to mostly glass (新宿・渋谷's newer buildings).
 */
export const STATION_GLASS_SHARE = [0.38, 0.78] as const;
export function stationGlassShare(r: number): number {
  return STATION_GLASS_SHARE[0] + (STATION_GLASS_SHARE[1] - STATION_GLASS_SHARE[0]) * r;
}

/**
 * When the concourse is open and lit (JST hours, `closes` past 24 is after midnight): from the first
 * train to the last, every day. **Assumed** (Tokyo's lines run about 4:30–0:45).
 */
export const STATION_HOURS: Assumption<{ opens: number; closes: number }> = {
  value: { opens: 4.5, closes: 24.75 },
  verified: false,
  reason:
    "仮定。首都圏の鉄道の始発（4 時半ごろ）から終電（0 時 45 分ごろ）まで、毎日。駅ごとの時刻は見ていない",
};

/** Whether the concourse is open at `hour` (JST, 0–24). The shader computes the same (facade.ts). */
export function isStationOpen(hour: number): boolean {
  const { opens, closes } = STATION_HOURS.value;
  const isBeforeOpening = hour < opens;
  const h = isBeforeOpening ? hour + 24 : hour;
  return h >= opens && h < closes;
}

/** Linear albedo of the panels (light aluminium), the curtain wall's glass, the canopy's fascia. */
export const STATION_PANEL = [0.48, 0.49, 0.5] as const;
export const STATION_GLASS = [0.1, 0.125, 0.16] as const;
export const STATION_FASCIA = [0.16, 0.165, 0.17] as const;
/**
 * The sign: a dark panel with a light bar where the name would be, no lettering or mark (no real
 * operator's name or logo, AGENTS.md); the bar is lit from behind at night.
 */
export const STATION_SIGN = [0.045, 0.07, 0.14] as const;
export const STATION_SIGN_BAR = [0.86, 0.85, 0.78] as const;
