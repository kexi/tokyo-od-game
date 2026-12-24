// The district rules: what a PLATEAU building's façade looks like from what its record says (用途 =
// bldg:usage, 地上階数 = bldg:storeysAboveGround, 用途地域 = uro:districtsAndZonesType) and its
// height. One table, here, for the near town and the far skyline; the façade shader only reads the
// result (facadeData.ts packs it into the vertex attribute `facade`). Pure: no three.js, so the
// façade worker runs it too.
//
// Everything below the PLATEAU code lists is an assumption of this game (what a Tokyo street looks
// like), not a survey: see knowledge/district-rules.md.
import { STATION_MIN_HEIGHT_M } from "./stationFacade";
import {
  SECOND_COLUMN_SHARE,
  SIGNBOARD_MAX_HEIGHT,
  SIGNBOARD_MAX_PANELS,
  SIGNBOARD_MIN_STOREYS,
  SIGNBOARD_SHARE,
  SIGNBOARD_ZONE_FACTOR,
} from "./signboardAssumptions";

/** Texture-array layers of the façade textures, in this order (scripts/textures/building_textures.py). */
export const STYLES = [
  "office_glass",
  "office_concrete",
  "office_tile",
  "apartment_balcony",
  "apartment_small",
  "mixed_use",
  "metal_panel",
  "brick",
] as const;
export type Style = (typeof STYLES)[number];
export const S = Object.fromEntries(STYLES.map((name, i) => [name, i])) as Record<Style, number>;

/**
 * What goes on behind a window, which decides when it is lit and how. `station`: a station building
 * (駅ビル), whose walls the shader draws in its own bands (facade.ts stationFront, stationFacade.ts).
 */
export type WindowUse = "office" | "home" | "mixed" | "shop" | "works" | "station";
/** Index order of the uses in the shader (and in the lit-share uniform). */
export const USES: readonly WindowUse[] = ["office", "home", "mixed", "shop", "works", "station"];
/** Use behind each style's windows, in STYLES order (brick: low-rise flats): a building without a record. */
export const USE_OF_STYLE: readonly WindowUse[] = [
  "office",
  "office",
  "office",
  "home",
  "home",
  "mixed",
  "works",
  "home",
];

/**
 * bldg:usage as the tiles spell it (PLATEAU's code list Building_usage, decoded to its names in the
 * b3dm batch tables and the 3D Tiles 1.1 property tables alike). Index 0: no value. A label not in
 * the list reads as 0 too (usageCode), so a new label falls back to the height rule, not to a guess.
 * The last, 駅舎, is not PLATEAU's: buildingRecords.ts puts it in place of the usage when the
 * building's gml:name names a station (stationFacade.ts isStationName), as a station building's
 * usage is 業務施設 (千葉駅), 商業施設 (新宿駅) or 運輸倉庫施設 (渋谷駅) and none of them says "station".
 * Why in the usage byte and not a column of its own: the records cross to the façade worker by
 * their arrays (buildingFacadeCompute.ts), and the roofs, signs and kerbside read the same byte.
 */
export const USAGES = [
  "",
  "業務施設",
  "商業施設",
  "宿泊施設",
  "商業系複合施設",
  "住宅",
  "共同住宅",
  "店舗等併用住宅",
  "店舗等併用共同住宅",
  "作業所併用住宅",
  "官公庁施設",
  "文教厚生施設",
  "運輸倉庫施設",
  "工場",
  "農林漁業用施設",
  "供給処理施設",
  "防衛施設",
  "その他",
  "不明",
  "駅舎",
] as const;
export type Usage = (typeof USAGES)[number];
const USAGE_CODE = new Map<string, number>(USAGES.map((name, i) => [name, i]));

/** uro:districtsAndZonesType (用途地域, 都市計画法 9 条), index 0: no value or a label not listed. */
export const ZONES = [
  "",
  "第1種低層住居専用地域",
  "第2種低層住居専用地域",
  "田園住居地域",
  "第1種中高層住居専用地域",
  "第2種中高層住居専用地域",
  "第1種住居地域",
  "第2種住居地域",
  "準住居地域",
  "近隣商業地域",
  "商業地域",
  "準工業地域",
  "工業地域",
  "工業専用地域",
] as const;
export type Zone = (typeof ZONES)[number];
const ZONE_CODE = new Map<string, number>(ZONES.map((name, i) => [name, i]));

export function usageCode(label: unknown): number {
  const isText = typeof label === "string";
  if (!isText) return 0;
  return USAGE_CODE.get(label.trim()) ?? 0;
}

export function zoneCode(label: unknown): number {
  const isText = typeof label === "string";
  if (!isText) return 0;
  return ZONE_CODE.get(label.trim()) ?? 0;
}

/**
 * Zones where a street-level shop is the exception (建築基準法 別表第二 (い)(は)(ち): only small
 * shop-houses): 低層住居専用・田園住居・第1種中高層住居専用.
 */
const QUIET_ZONES = new Set<number>(
  ["第1種低層住居専用地域", "第2種低層住居専用地域", "田園住居地域", "第1種中高層住居専用地域"].map((name) =>
    ZONE_CODE.get(name)!,
  ),
);
const COMMERCIAL_ZONES = new Set<number>([ZONE_CODE.get("近隣商業地域")!, ZONE_CODE.get("商業地域")!]);

/**
 * A building without a usable record that the height rule draws as an office or 雑居ビル: its chance
 * of a shop front in a commercial zone (or with no zone known) and elsewhere, as 業務施設's.
 */
const UNKNOWN_SHOP_COMMERCIAL = 0.6;
const UNKNOWN_SHOP_ELSEWHERE = 0.25;

/** The storey the façade texture is drawn for (m): four 3.5 m storeys a 14 m tile. */
export const TEXTURE_STOREY_M = 3.5;
/**
 * Storey heights (m, height ÷ 地上階数) a record is believed between. Outside, the count is taken as
 * wrong (seen: 6 storeys at 205 m, 14 at 14.4 m on 2026-12-10) and the building drawn as unknown.
 * 2.4 m: a 居室's lowest ceiling (2.1 m, 建築基準法施行令 21 条) and its slab; 6 m: stations and halls,
 * counted as a few storeys of tall rooms.
 */
export const STOREY_BELIEVED_M = [2.4, 6] as const;
/** How far the texture's storeys are stretched to the record's (m): beyond, the windows look wrong. */
export const STOREY_DRAWN_M = [2.8, 4.6] as const;
/** Buildings lower than this (m) get no shop front (PLATEAU's 一律 3 m stand-ins, sheds, canopies). */
export const SHOP_MIN_HEIGHT_M = 5;

/** What one building's record and height say, as the rule reads it. */
export type BuildingFacts = {
  /** USAGES index (0: none). */
  usage: number;
  /** ZONES index (0: none). */
  zone: number;
  /** 地上階数 (0: none). */
  storeys: number;
  /** Height above the building's own base, from its geometry (m). */
  tallM: number;
};

/** The façade a building gets. */
export type FacadeRule = {
  /** STYLES index (texture layer). */
  style: number;
  /** USES index: when and how its windows are lit. */
  use: number;
  /** Whether its first storey is a row of shops (show windows, a sign band, shutters out of hours). */
  shopFront: boolean;
  /** Storey height the façade is drawn with (m). */
  storeyM: number;
};

type Choices = Array<[style: number, weight: number]>;
/** Weighted styles by height: the first band whose limit the height is within. */
type ByHeight = Array<[maxHeightM: number, choices: Choices]>;

/**
 * The rule for a building without a usable record (no usage, 不明, その他, 防衛施設): style by height
 * alone, as the game did before the records were read (Tokyo: towers are glass or concrete offices,
 * mid-rises mix offices and condominiums, low buildings are small apartments, 雑居ビル and warehouses).
 */
export const BY_HEIGHT: ByHeight = [
  [
    12,
    [
      [S.apartment_small, 4],
      [S.mixed_use, 3],
      [S.metal_panel, 2],
      [S.brick, 1],
    ],
  ],
  [
    30,
    [
      [S.apartment_balcony, 3],
      [S.mixed_use, 3],
      [S.office_tile, 2],
      [S.apartment_small, 2],
    ],
  ],
  [
    60,
    [
      [S.office_concrete, 3],
      [S.office_tile, 2.5],
      [S.apartment_balcony, 2.5],
      [S.office_glass, 2],
    ],
  ],
  [
    Infinity,
    [
      [S.office_glass, 6],
      [S.office_concrete, 4],
    ],
  ],
];

const OFFICE: ByHeight = [
  [
    12,
    [
      [S.office_tile, 3],
      [S.mixed_use, 2],
    ],
  ],
  [
    30,
    [
      [S.office_tile, 3],
      [S.office_concrete, 2],
      [S.mixed_use, 1],
    ],
  ],
  [
    60,
    [
      [S.office_concrete, 3],
      [S.office_tile, 2],
      [S.office_glass, 2],
    ],
  ],
  [
    Infinity,
    [
      [S.office_glass, 6],
      [S.office_concrete, 4],
    ],
  ],
];
/** Shops and 雑居ビル: tiled and mixed fronts low, department stores and malls in concrete and glass tall. */
const COMMERCIAL: ByHeight = [
  [
    30,
    [
      [S.mixed_use, 4],
      [S.office_tile, 1],
    ],
  ],
  [
    60,
    [
      [S.mixed_use, 2],
      [S.office_tile, 2],
      [S.office_concrete, 1],
    ],
  ],
  [
    Infinity,
    [
      [S.office_concrete, 3],
      [S.office_glass, 3],
    ],
  ],
];
const HOTEL: ByHeight = [
  [
    30,
    [
      [S.apartment_small, 2],
      [S.office_tile, 2],
    ],
  ],
  [
    Infinity,
    [
      [S.office_tile, 2],
      [S.office_concrete, 2],
      [S.office_glass, 1],
    ],
  ],
];
const HOUSE: ByHeight = [
  [
    Infinity,
    [
      [S.apartment_small, 3],
      [S.brick, 1],
    ],
  ],
];
const FLATS: ByHeight = [
  [
    12,
    [
      [S.apartment_small, 3],
      [S.brick, 1],
    ],
  ],
  [
    Infinity,
    [
      [S.apartment_balcony, 4],
      [S.apartment_small, 1],
    ],
  ],
];
/** 店舗等併用住宅: a shop under flats (下駄履き): 雑居 fronts when low, balconied blocks when tall. */
const SHOP_HOUSE: ByHeight = [
  [
    12,
    [
      [S.mixed_use, 2],
      [S.apartment_small, 2],
    ],
  ],
  [
    Infinity,
    [
      [S.apartment_balcony, 3],
      [S.mixed_use, 1],
    ],
  ],
];
const WORKSHOP_HOUSE: ByHeight = [
  [
    Infinity,
    [
      [S.apartment_small, 2],
      [S.metal_panel, 1],
    ],
  ],
];
const PUBLIC: ByHeight = [
  [
    Infinity,
    [
      [S.office_concrete, 2],
      [S.office_tile, 2],
    ],
  ],
];
const WORKS: ByHeight = [[Infinity, [[S.metal_panel, 1]]]];

/**
 * Per usage: its styles, the use behind its windows, and the chance of a shop front in a commercial
 * zone and elsewhere. null: no rule (the height rule decides). Assumptions, see the knowledge doc.
 */
type UsageRule = { styles: ByHeight; use: WindowUse; shopInCommercial: number; shopElsewhere: number };
const RULES: Partial<Record<Usage, UsageRule>> = {
  業務施設: { styles: OFFICE, use: "office", shopInCommercial: 0.6, shopElsewhere: 0.25 },
  商業施設: { styles: COMMERCIAL, use: "mixed", shopInCommercial: 0.95, shopElsewhere: 0.9 },
  宿泊施設: { styles: HOTEL, use: "home", shopInCommercial: 0.4, shopElsewhere: 0.15 },
  商業系複合施設: { styles: COMMERCIAL, use: "mixed", shopInCommercial: 0.95, shopElsewhere: 0.9 },
  住宅: { styles: HOUSE, use: "home", shopInCommercial: 0, shopElsewhere: 0 },
  共同住宅: { styles: FLATS, use: "home", shopInCommercial: 0.1, shopElsewhere: 0 },
  店舗等併用住宅: { styles: SHOP_HOUSE, use: "home", shopInCommercial: 1, shopElsewhere: 1 },
  店舗等併用共同住宅: { styles: SHOP_HOUSE, use: "home", shopInCommercial: 1, shopElsewhere: 1 },
  作業所併用住宅: { styles: WORKSHOP_HOUSE, use: "home", shopInCommercial: 0.3, shopElsewhere: 0.3 },
  官公庁施設: { styles: PUBLIC, use: "office", shopInCommercial: 0, shopElsewhere: 0 },
  文教厚生施設: { styles: PUBLIC, use: "office", shopInCommercial: 0.1, shopElsewhere: 0 },
  運輸倉庫施設: { styles: WORKS, use: "works", shopInCommercial: 0, shopElsewhere: 0 },
  工場: { styles: WORKS, use: "works", shopInCommercial: 0, shopElsewhere: 0 },
  農林漁業用施設: { styles: WORKS, use: "works", shopInCommercial: 0, shopElsewhere: 0 },
  供給処理施設: { styles: WORKS, use: "works", shopInCommercial: 0, shopElsewhere: 0 },
};

function pickStyle(table: ByHeight, tallM: number, r: number): number {
  const choices = (table.find(([limit]) => tallM <= limit) ?? table[table.length - 1])[1];
  const total = choices.reduce((n, [, w]) => n + w, 0);
  let left = r * total;
  for (const [style, weight] of choices) {
    const isPicked = left < weight;
    if (isPicked) return style;
    left -= weight;
  }
  return choices[choices.length - 1][0];
}

/** The storey height a record is drawn with: its own when believable, else the texture's. */
export function storeyHeight(tallM: number, storeys: number): number {
  const hasStoreys = storeys > 0 && tallM > 0;
  if (!hasStoreys) return TEXTURE_STOREY_M;
  const storeyM = tallM / storeys;
  const isBelievable = storeyM >= STOREY_BELIEVED_M[0] && storeyM <= STOREY_BELIEVED_M[1];
  if (!isBelievable) return TEXTURE_STOREY_M;
  return Math.min(Math.max(storeyM, STOREY_DRAWN_M[0]), STOREY_DRAWN_M[1]);
}

/**
 * The rule: a building's façade from its facts. `rStyle` and `rShop` are the building's own
 * deterministic random numbers (0 ≤ r < 1), so the same building looks the same in every tile.
 */
export function facadeRule(facts: BuildingFacts, rStyle: number, rShop: number): FacadeRule {
  // A station building: its own bands in metres (the texture's storeys), no shop front (its
  // concourse is the first storey), the curtain wall's layer for the far skyline's glass.
  // Why below STATION_MIN_HEIGHT_M by height: a low named feature is a roof or an entrance.
  const isStation = USAGES[facts.usage] === "駅舎" && facts.tallM >= STATION_MIN_HEIGHT_M;
  if (isStation)
    return {
      style: S.office_glass,
      use: USES.indexOf("station"),
      shopFront: false,
      storeyM: TEXTURE_STOREY_M,
    };
  const storeyM = storeyHeight(facts.tallM, facts.storeys);
  const isTallEnough = facts.tallM >= SHOP_MIN_HEIGHT_M;
  const isQuietZone = QUIET_ZONES.has(facts.zone);
  const rule = RULES[USAGES[facts.usage] ?? ""];
  if (!rule) {
    // No usable record: the height rule. Shops where the shader used to light a street-level shop
    // (offices, 雑居ビル, 4 in 10 balconied blocks = 下駄履き), at an office's chance: the shop band
    // replaces the whole first storey, where the old rule only lit its windows, so "every office
    // and 雑居 style" would have made unknown buildings shop rows more often than known offices.
    const style = pickStyle(BY_HEIGHT, facts.tallM, rStyle);
    const isShopStyle = style <= S.office_tile || style === S.mixed_use;
    const styleChance = isShopStyle ? 1 : style === S.apartment_balcony ? 0.4 : 0;
    const zoneChance =
      COMMERCIAL_ZONES.has(facts.zone) || facts.zone === 0 ? UNKNOWN_SHOP_COMMERCIAL : UNKNOWN_SHOP_ELSEWHERE;
    const shopFront = isTallEnough && !isQuietZone && rShop < styleChance * zoneChance;
    return { style, use: USES.indexOf(USE_OF_STYLE[style]), shopFront, storeyM };
  }
  const style = pickStyle(rule.styles, facts.tallM, rStyle);
  const isCommercial = COMMERCIAL_ZONES.has(facts.zone);
  const isShopHouse = rule.shopElsewhere >= 1;
  const chance = isCommercial ? rule.shopInCommercial : rule.shopElsewhere;
  // A shop-house is a shop wherever it is; anything else is not one in a quiet zone.
  const isAllowed = isShopHouse || !isQuietZone;
  const shopFront = isTallEnough && isAllowed && rShop < chance;
  return { style, use: USES.indexOf(rule.use), shopFront, storeyM };
}

/** The storeys of a building: its height over its storey's, rounded up from three quarters. */
export const STOREY_ROUND = 0.25;

/** The 袖看板 a building carries: columns of signs, each up to `panels` storeys from the second. */
export type SignboardRule = { columns: 0 | 1 | 2; panels: number };
const NO_SIGNBOARDS: SignboardRule = { columns: 0, panels: 0 };

/**
 * Whether a building carries 袖看板 (signs standing out from its wall over the street), from the same
 * facts as its façade and the façade it got: only with a shop on its first storey, three storeys or
 * more, not a tower, and not in the zones where a shop is the exception. `rSign` and `rSecond` are the
 * building's own random numbers, as facadeRule's. Where they hang is signboardPlan.ts' matter.
 */
export function signboardRule(
  facts: BuildingFacts,
  facade: FacadeRule,
  rSign: number,
  rSecond: number,
): SignboardRule {
  const isQuietZone = QUIET_ZONES.has(facts.zone);
  if (!facade.shopFront || isQuietZone) return NO_SIGNBOARDS;
  const usage = USAGES[facts.usage] ?? "";
  const storeys = Math.floor(facts.tallM / facade.storeyM + STOREY_ROUND);
  const isOffice = usage === "業務施設";
  const limit = isOffice ? SIGNBOARD_MAX_HEIGHT.value.office : SIGNBOARD_MAX_HEIGHT.value.any;
  const isOutOfRange = storeys < SIGNBOARD_MIN_STOREYS.value || facts.tallM > limit;
  if (isOutOfRange) return NO_SIGNBOARDS;
  const share = SIGNBOARD_SHARE.value[usage] ?? SIGNBOARD_SHARE.value.none;
  const zone = ZONES[facts.zone] ?? "";
  const { neighbourhood, other, unknown } = SIGNBOARD_ZONE_FACTOR.value;
  const byZone =
    zone === "商業地域" ? 1 : zone === "近隣商業地域" ? neighbourhood : zone === "" ? unknown : other;
  const isCarried = rSign < share * byZone;
  if (!isCarried) return NO_SIGNBOARDS;
  // A shop-house has the one shop of its first storey; the rest house a tenant a storey.
  const isShopHouse = usage === "店舗等併用住宅" || usage === "店舗等併用共同住宅" || usage === "共同住宅";
  const most = isShopHouse ? SIGNBOARD_MAX_PANELS.value.own : SIGNBOARD_MAX_PANELS.value.tenants;
  const hasSecond = !isShopHouse && rSecond < SECOND_COLUMN_SHARE.value;
  return { columns: hasSecond ? 2 : 1, panels: Math.min(storeys - 1, most) };
}

/**
 * The shops of a shop front, by kind: the share of shop units (6.4 m, two bays) of each kind and
 * when they are open (JST hours; `closes` past 24 is after midnight), the lamp colour behind the
 * glass (0 = 2700 K … 1 = 6500 K, facade.ts lampColour) and whether they close on Saturdays,
 * Sundays and 祝日. Each unit's hours shift by up to ±30 min. Assumptions (typical hours of Tokyo
 * street shops), not a survey: knowledge/district-rules.md.
 */
export const SHOP_KINDS = [
  { name: "convenience", share: 0.08, opens: 0, closes: 24, kelvin: 1, closedOnDaysOff: false },
  { name: "food", share: 0.22, opens: 11, closes: 23, kelvin: 0.15, closedOnDaysOff: false },
  { name: "bar", share: 0.08, opens: 17, closes: 25, kelvin: 0.05, closedOnDaysOff: false },
  { name: "retail", share: 0.3, opens: 10, closes: 20, kelvin: 0.7, closedOnDaysOff: false },
  { name: "cafe", share: 0.14, opens: 8, closes: 21, kelvin: 0.45, closedOnDaysOff: false },
  { name: "service", share: 0.18, opens: 9, closes: 18, kelvin: 0.8, closedOnDaysOff: true },
] as const;
/** Share of closed shops that pull a shutter down (the rest leave dark glass). */
export const SHUTTER_SHARE = 0.75;

/** A shop unit's kind (SHOP_KINDS index) from its random number (0 ≤ r < 1). */
export function shopKindOf(r: number): number {
  let left = r;
  for (const [i, kind] of SHOP_KINDS.entries()) {
    const isPicked = left < kind.share;
    if (isPicked) return i;
    left -= kind.share;
  }
  return SHOP_KINDS.length - 1;
}

/**
 * Share of shop units open at `hour` (JST), over the kinds' shares and their ±30 min (eleven steps):
 * the far skyline's first storeys light by it, so they match the near shop fronts.
 */
export function shopOpenShare(hour: number, isDayOff: boolean): number {
  const shifts = Array.from({ length: 11 }, (_, i) => -0.5 + i / 10);
  let open = 0;
  for (const [kind, k] of SHOP_KINDS.entries())
    for (const shift of shifts) if (isShopOpen(kind, hour, isDayOff, shift)) open += k.share / shifts.length;
  return open;
}

/**
 * Whether a shop of `kind` is open at `hour` (JST, 0–24), its hours shifted by `shift` (−0.5…0.5 h).
 * The shader computes the same (facade.ts shopFront).
 */
export function isShopOpen(kind: number, hour: number, isDayOff: boolean, shift: number): boolean {
  const k = SHOP_KINDS[kind];
  const isAlwaysOpen = k.closes - k.opens >= 24;
  if (isAlwaysOpen) return true;
  const isClosedToday = isDayOff && k.closedOnDaysOff;
  if (isClosedToday) return false;
  const opens = k.opens + shift;
  const closes = k.closes + shift;
  const isBeforeOpening = hour < opens;
  const h = isBeforeOpening ? hour + 24 : hour;
  return h >= opens && h < closes;
}
