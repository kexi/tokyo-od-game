import { describe, expect, it } from "vitest";
import {
  BY_HEIGHT,
  S,
  SHOP_KINDS,
  STOREY_DRAWN_M,
  TEXTURE_STOREY_M,
  USES,
  USE_OF_STYLE,
  ZONES,
  facadeRule,
  isShopOpen,
  shopKindOf,
  shopOpenShare,
  storeyHeight,
  usageCode,
  zoneCode,
  type BuildingFacts,
} from "../src/world/districtRules";

const use = (name: string) => USES.indexOf(name as never);
const facts = (over: Partial<BuildingFacts>): BuildingFacts => ({
  usage: 0,
  zone: zoneCode("商業地域"),
  storeys: 0,
  tallM: 20,
  ...over,
});
/** Every r on a fine grid, so a rule's whole range of choices is seen. */
const grid = Array.from({ length: 200 }, (_, i) => (i + 0.5) / 200);

/** Share of buildings of a usage in a zone that get a shop front, over the grid of random numbers. */
const shopShare = (label: string, zone: string) =>
  grid.filter((r) => facadeRule(facts({ usage: usageCode(label), zone: zoneCode(zone) }), 0.5, r).shopFront)
    .length / grid.length;

/** Share of shop units open at an hour, over the grid of kinds and three shifts. */
const openShare = (hour: number, isDayOff = false) => {
  let open = 0;
  for (const r of grid)
    for (const shift of [-0.5, 0, 0.49]) if (isShopOpen(shopKindOf(r), hour, isDayOff, shift)) open++;
  return open / (grid.length * 3);
};

describe("labels to codes", () => {
  it("reads PLATEAU's usage and zone labels and turns anything else into 0 (no data)", () => {
    expect(usageCode("業務施設")).toBeGreaterThan(0);
    expect(usageCode("店舗等併用住宅")).toBeGreaterThan(0);
    expect(usageCode("  共同住宅 ")).toBe(usageCode("共同住宅"));
    expect(usageCode("宇宙港")).toBe(0);
    expect(usageCode(null)).toBe(0);
    expect(usageCode(411)).toBe(0);
    expect(zoneCode("第1種低層住居専用地域")).toBe(ZONES.indexOf("第1種低層住居専用地域"));
    expect(zoneCode("市街化調整区域")).toBe(0);
  });
});

describe("storey height", () => {
  it("draws a believable record's own storey, clamped to what the texture stretches to", () => {
    expect(storeyHeight(12, 4)).toBeCloseTo(3);
    expect(storeyHeight(9, 3)).toBeCloseTo(3);
    expect(storeyHeight(20, 4)).toBeCloseTo(STOREY_DRAWN_M[1]); // 5 m storeys, drawn at 4.6
    expect(storeyHeight(5.6, 2)).toBeCloseTo(STOREY_DRAWN_M[0]); // 2.8 m
  });

  it("does not believe counts that do not fit the height (seen in the live tiles)", () => {
    expect(storeyHeight(205.2, 6)).toBe(TEXTURE_STOREY_M); // 34 m storeys
    expect(storeyHeight(14.4, 14)).toBe(TEXTURE_STOREY_M); // 1 m storeys
    expect(storeyHeight(30, 0)).toBe(TEXTURE_STOREY_M);
  });
});

describe("facadeRule", () => {
  it("without a usable record, keeps the old height-only styles and their uses", () => {
    for (const label of ["", "不明", "その他", "防衛施設"]) {
      for (const [limit, choices] of BY_HEIGHT) {
        const tallM = Number.isFinite(limit) ? limit - 1 : 150;
        const rules = grid.map((r) => facadeRule(facts({ usage: usageCode(label), tallM }), r, 0.5));
        const styles = [...new Set(rules.map((rule) => rule.style))];
        expect(styles.toSorted()).toEqual(choices.map(([s]) => s).toSorted());
        for (const rule of rules) expect(rule.use).toBe(use(USE_OF_STYLE[rule.style]));
      }
    }
  });

  it("puts offices in office styles with office windows, towers in glass and concrete", () => {
    const offices = grid.map((r) => facadeRule(facts({ usage: usageCode("業務施設"), tallM: 180 }), r, 0.9));
    expect(new Set(offices.map((o) => o.style))).toEqual(new Set([S.office_glass, S.office_concrete]));
    expect(offices.every((o) => o.use === use("office"))).toBe(true);
  });

  it("gives houses and flats home windows and no shop front, even in a commercial zone", () => {
    for (const label of ["住宅", "共同住宅"]) {
      for (const r of grid) {
        const rule = facadeRule(facts({ usage: usageCode(label), tallM: 9 }), r, 0.5);
        expect(rule.use).toBe(use("home"));
        expect([S.apartment_small, S.brick, S.apartment_balcony]).toContain(rule.style);
      }
    }
    expect(grid.some((r) => facadeRule(facts({ usage: usageCode("住宅") }), 0.5, r).shopFront)).toBe(false);
  });

  it("always gives a shop-house its shops, in any zone, if it stands taller than a shed", () => {
    for (const zone of ZONES) {
      for (const r of grid) {
        expect(
          facadeRule(facts({ usage: usageCode("店舗等併用住宅"), zone: zoneCode(zone) }), 0.3, r).shopFront,
        ).toBe(true);
      }
    }
    expect(facadeRule(facts({ usage: usageCode("店舗等併用住宅"), tallM: 3 }), 0.3, 0).shopFront).toBe(false);
  });

  it("keeps shops out of the low-rise residential zones unless the record says shop-house", () => {
    const quiet = zoneCode("第1種低層住居専用地域");
    for (const label of ["業務施設", "商業施設", "", "不明"]) {
      for (const r of grid) {
        expect(facadeRule(facts({ usage: usageCode(label), zone: quiet }), r, r).shopFront).toBe(false);
      }
    }
  });

  it("makes most commercial buildings and some offices shop fronts, as the table's chances say", () => {
    expect(shopShare("商業施設", "商業地域")).toBeCloseTo(0.95, 2);
    expect(shopShare("業務施設", "商業地域")).toBeCloseTo(0.6, 2);
    expect(shopShare("業務施設", "第1種住居地域")).toBeCloseTo(0.25, 2);
    expect(shopShare("運輸倉庫施設", "商業地域")).toBe(0);
  });

  it("without a record, gives the height rule's offices and 雑居 shops at an office's chance, not always", () => {
    const shareOf = (zone: string, tallM: number, isStyle: (style: number) => boolean) => {
      const rules = grid.flatMap((rStyle) =>
        grid.map((rShop) =>
          facadeRule(facts({ usage: usageCode("不明"), zone: zoneCode(zone), tallM }), rStyle, rShop),
        ),
      );
      const picked = rules.filter((rule) => isStyle(rule.style));
      return picked.filter((rule) => rule.shopFront).length / picked.length;
    };
    const isOfficeOrMixed = (style: number) => style <= S.office_tile || style === S.mixed_use;
    expect(shareOf("商業地域", 45, isOfficeOrMixed)).toBeCloseTo(0.6, 2);
    expect(shareOf("", 45, isOfficeOrMixed)).toBeCloseTo(0.6, 2);
    expect(shareOf("第1種住居地域", 45, isOfficeOrMixed)).toBeCloseTo(0.25, 2);
    expect(shareOf("商業地域", 25, (s) => s === S.apartment_balcony)).toBeCloseTo(0.24, 2);
    expect(shareOf("商業地域", 25, (s) => s === S.apartment_small)).toBe(0);
    expect(shareOf("第1種低層住居専用地域", 45, isOfficeOrMixed)).toBe(0);
    expect(shareOf("商業地域", 4, () => true)).toBe(0);
  });

  it("is deterministic: the same facts and random numbers give the same façade", () => {
    const f = facts({ usage: usageCode("商業施設"), storeys: 5, tallM: 18 });
    expect(facadeRule(f, 0.37, 0.61)).toEqual(facadeRule(f, 0.37, 0.61));
    expect(facadeRule(f, 0.37, 0.61).storeyM).toBeCloseTo(3.6);
  });
});

describe("shop hours", () => {
  it("shares add up to one and every r picks a kind", () => {
    expect(SHOP_KINDS.reduce((n, k) => n + k.share, 0)).toBeCloseTo(1, 9);
    const kinds = new Set(grid.map(shopKindOf));
    expect(kinds.size).toBe(SHOP_KINDS.length);
  });

  it("has most shops open at midday and only the all-night ones and bars at 01:30", () => {
    expect(openShare(13)).toBeGreaterThan(0.85);
    const late = openShare(1.5);
    const convenience = SHOP_KINDS[0].share;
    expect(late).toBeGreaterThanOrEqual(convenience - 0.01);
    expect(late).toBeLessThan(convenience + SHOP_KINDS[2].share);
    expect(openShare(4)).toBeCloseTo(convenience, 1);
  });

  it("gives the far skyline the same open share as the shop units' hours", () => {
    expect(shopOpenShare(4, false)).toBeCloseTo(SHOP_KINDS[0].share, 6);
    expect(shopOpenShare(13, false)).toBeCloseTo(openShare(13), 1);
    expect(shopOpenShare(13, true)).toBeLessThan(shopOpenShare(13, false));
  });

  it("opens bars after midnight and closes them by morning", () => {
    const bar = SHOP_KINDS.findIndex((k) => k.name === "bar");
    expect(isShopOpen(bar, 0.5, false, 0)).toBe(true);
    expect(isShopOpen(bar, 12, false, 0)).toBe(false);
    expect(isShopOpen(bar, 18, false, 0)).toBe(true);
  });

  it("closes services on days off and leaves convenience stores open always", () => {
    const service = SHOP_KINDS.findIndex((k) => k.name === "service");
    expect(isShopOpen(service, 11, false, 0)).toBe(true);
    expect(isShopOpen(service, 11, true, 0)).toBe(false);
    for (let h = 0; h < 24; h += 0.5) expect(isShopOpen(0, h, true, 0.3)).toBe(true);
  });
});

describe("station buildings (usage 駅舎, from gml:name)", () => {
  const station = usageCode("駅舎");

  it("draws a station building in its own bands: the station use, metres, no shop front", () => {
    for (const r of grid) {
      const rule = facadeRule(facts({ usage: station, tallM: 44.9, storeys: 0 }), r, r);
      expect(rule).toEqual({
        style: S.office_glass,
        use: use("station"),
        shopFront: false,
        storeyM: TEXTURE_STOREY_M,
      });
    }
  });

  it("ignores a station's 地上階数 (the bands are in metres)", () => {
    expect(facadeRule(facts({ usage: station, tallM: 41.9, storeys: 14 }), 0.5, 0.5).storeyM).toBe(
      TEXTURE_STOREY_M,
    );
  });

  it("leaves a low named feature (a roof, an entrance) to the height rule", () => {
    const low = facadeRule(facts({ usage: station, tallM: 6.4 }), 0.5, 0.5);
    expect(low.use).not.toBe(use("station"));
  });

  it("gives no other usage the station use", () => {
    for (let usage = 0; usage < station; usage++)
      for (const tallM of [6, 20, 45, 120])
        for (const r of [0.1, 0.5, 0.9])
          expect(facadeRule(facts({ usage, tallM }), r, r).use).not.toBe(use("station"));
  });
});
