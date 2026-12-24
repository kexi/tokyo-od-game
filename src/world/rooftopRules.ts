import { PENTHOUSE_SHARE, ROOF_SIGN_RATIO, ROOF_SIGN_TOP } from "../law/rooftopStandards";
import { STOREY_BELIEVED_M, TEXTURE_STOREY_M, USAGES, ZONES, type BuildingFacts } from "./districtRules";
import {
  AC_BESIDE_COOLING,
  AC_FLOOR_M2,
  AC_MOST,
  BILLBOARD_ON,
  COOLING_FROM,
  MACHINE_ROOM_STOREYS,
  ROOFTOP_LOW_WIDE,
  ROOFTOP_MIN,
  ROOFTOP_NEEDS,
  ROOFTOP_SHARE,
  TWO_ROOMS_FROM,
  UNKNOWN_LOW,
} from "./rooftopAssumptions";
import { ROOFTOP_PARTS } from "./rooftopSpec";

/**
 * The district rules' column for the roofs: what stands on a building from the same facts as its façade
 * (districtRules.ts: 用途・用途地域・地上階数・高さ) and the size of its roof. Where each thing goes is
 * rooftopPlan.ts' matter. Why a file of its own and not a function in districtRules.ts: the façade
 * worker runs that file, and the roofs are read on the main thread (rooftops.ts). Pure.
 */
export type RooftopRule = {
  /** 塔屋: a stair's head, a lift machine room (one or two), or none. */
  room: "none" | "stair" | "machine";
  rooms: number;
  tank: boolean;
  cubicle: boolean;
  cooling: number;
  acLarge: number;
  acSmall: number;
  billboard: boolean;
  rail: boolean;
  parapet: boolean;
};

export const NO_ROOFTOP: RooftopRule = {
  room: "none",
  rooms: 0,
  tank: false,
  cubicle: false,
  cooling: 0,
  acLarge: 0,
  acSmall: 0,
  billboard: false,
  rail: false,
  parapet: false,
};

export type RooftopKind = keyof typeof ROOFTOP_SHARE.value;

const KINDS: Partial<Record<(typeof USAGES)[number], RooftopKind | "house">> = {
  業務施設: "office",
  官公庁施設: "office",
  文教厚生施設: "office",
  商業施設: "shops",
  商業系複合施設: "shops",
  宿泊施設: "hotel",
  住宅: "house",
  共同住宅: "flats",
  店舗等併用共同住宅: "flats",
  店舗等併用住宅: "shopHouse",
  作業所併用住宅: "shopHouse",
  運輸倉庫施設: "works",
  工場: "works",
  農林漁業用施設: "works",
  供給処理施設: "works",
};

/**
 * The kind of roof a usage has. A 住宅 (戸建て) is "house": nothing stands on it. A usage not told goes by
 * the height, as the façade's height rule (a 丸の内 tile has 53 % of them).
 */
export function rooftopKind(usage: number, tallM: number): RooftopKind | "house" {
  const known = KINDS[USAGES[usage] ?? ""];
  if (known) return known;
  const isLow = tallM < UNKNOWN_LOW.value;
  return isLow ? "shopHouse" : "office";
}

/** Whether a building of this usage (USAGES index) can have anything on its roof. */
export const hasRooftop = (usage: number): boolean => KINDS[USAGES[usage] ?? ""] !== "house";

/** 地上階数 as recorded when believable, else from the height. */
export function storeysOf(facts: BuildingFacts): number {
  const recorded = facts.storeys > 0 ? facts.tallM / facts.storeys : 0;
  const isBelievable = recorded >= STOREY_BELIEVED_M[0] && recorded <= STOREY_BELIEVED_M[1];
  return isBelievable ? facts.storeys : Math.max(1, Math.round(facts.tallM / TEXTURE_STOREY_M));
}

/** The zones 東京都屋外広告物条例施行規則 caps at 33 m (指定区域 are not known to the game). */
const CAPPED_ZONES = new Set<string>(["第1種住居地域", "第2種住居地域", "準住居地域"]);
/** The zones a 屋上広告 stands in (rooftopAssumptions.ts BILLBOARD_ON). */
const SIGN_ZONES = new Set<string>(["商業地域", "近隣商業地域"]);

/** Whether a 屋上広告 of the part's height may stand on a roof `tallM` up in `zone`. */
export function mayCarryRoofSign(tallM: number, zone: string): boolean {
  const height = ROOFTOP_PARTS.billboard.size[1];
  const top = CAPPED_ZONES.has(zone) ? ROOF_SIGN_TOP.value.residential : ROOF_SIGN_TOP.value.other;
  return height <= tallM * ROOF_SIGN_RATIO.value && tallM + height <= top;
}

/** `random(k)`: the building's own k-th number in [0, 1), the same on every load. */
export function rooftopRule(
  facts: BuildingFacts,
  roofM2: number,
  random: (k: number) => number,
): RooftopRule {
  const kind = rooftopKind(facts.usage, facts.tallM);
  if (kind === "house") return NO_ROOFTOP;
  const isTallEnough = facts.tallM >= ROOFTOP_MIN.value.height && roofM2 >= ROOFTOP_MIN.value.area;
  const isLowWide =
    (kind === "shops" || kind === "works") &&
    facts.tallM >= ROOFTOP_LOW_WIDE.value.height &&
    roofM2 >= ROOFTOP_LOW_WIDE.value.area;
  const isBare = !isTallEnough && !isLowWide;
  if (isBare) return NO_ROOFTOP;

  const share = ROOFTOP_SHARE.value[kind];
  const storeys = storeysOf(facts);
  const floorM2 = storeys * roofM2;
  const hasRoom = storeys >= ROOFTOP_NEEDS.value.room && random(1) < share.room;
  const [mx, , mz] = ROOFTOP_PARTS.machine.size;
  const isMachineFitting = mx * mz <= roofM2 * PENTHOUSE_SHARE.value;
  const isMachine = hasRoom && storeys >= MACHINE_ROOM_STOREYS.value && isMachineFitting;

  const isCooled = facts.tallM >= COOLING_FROM.value.height && floorM2 >= COOLING_FROM.value.floor;
  const hasCooling = isCooled && random(2) < share.cooling;
  const cooling = hasCooling
    ? Math.min(COOLING_FROM.value.most, Math.max(1, Math.round(floorM2 / COOLING_FROM.value.floor)))
    : 0;

  // A flat's 室外機 stands on its own balcony, not on the roof.
  const isAcOnRoof = kind !== "flats";
  const isLargeAc = isAcOnRoof && floorM2 >= AC_MOST.value.largeFrom && kind !== "shopHouse";
  const banks = (per: number, most: number) => Math.min(most, Math.max(1, Math.round(floorM2 / per)));
  // A central plant (冷却塔) leaves the 室外機 only some of the floors.
  const left = cooling > 0 ? AC_BESIDE_COOLING.value : 1;
  const acLarge = isLargeAc ? Math.ceil(banks(AC_FLOOR_M2.value.large, AC_MOST.value.large) * left) : 0;
  const acSmall = isAcOnRoof && !isLargeAc ? banks(AC_FLOOR_M2.value.small, AC_MOST.value.small) : 0;

  const zone = ZONES[facts.zone] ?? "";
  const isSignZone = SIGN_ZONES.has(zone);
  const isSignHeight = facts.tallM >= BILLBOARD_ON.value.from && facts.tallM <= BILLBOARD_ON.value.to;
  const billboard =
    isSignZone && isSignHeight && mayCarryRoofSign(facts.tallM, zone) && random(3) < share.billboard;

  return {
    room: hasRoom ? (isMachine ? "machine" : "stair") : "none",
    rooms: hasRoom ? (isMachine && roofM2 >= TWO_ROOMS_FROM.value ? 2 : 1) : 0,
    tank: storeys >= ROOFTOP_NEEDS.value.tank && random(4) < share.tank,
    cubicle: floorM2 >= ROOFTOP_NEEDS.value.cubicle && random(5) < share.cubicle,
    cooling,
    acLarge,
    acSmall,
    billboard,
    rail: random(6) < share.rail,
    parapet: true,
  };
}
