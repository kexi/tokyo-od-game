import { describe, expect, it } from "vitest";
import type { BuildingRecords } from "../src/world/buildingRecords";
import { BY_HEIGHT, S, USES, USE_OF_STYLE, usageCode, zoneCode } from "../src/world/districtRules";
import { facadeAttributeSteps, packFacade, unpackFacade } from "../src/world/facadeData";

const run = (count: number, ecef: Float32Array, ids: number[], records: BuildingRecords | null) => {
  const steps = facadeAttributeSteps(count, ecef, (i) => ids[i], records);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
};

/**
 * Buildings as vertical edges at Tokyo's ECEF position: building b has its foot at the first vertex
 * and its top `heights[b]` m up the radial direction at the second (float32 ECEF: ±0.5 m).
 */
function town(heights: number[], offset = 0): { ecef: Float32Array; ids: number[] } {
  const base = [-3959000 + offset, 3352000, 3697000];
  const len = Math.hypot(...base);
  const up = base.map((v) => v / len);
  const ecef = new Float32Array(heights.length * 2 * 3);
  const ids: number[] = [];
  for (const [b, h] of heights.entries()) {
    for (const [k, rise] of [0, h].entries()) {
      const i = b * 2 + k;
      for (let a = 0; a < 3; a++) ecef[i * 3 + a] = base[a] + up[a] * rise;
      ids.push(b);
    }
  }
  return { ecef, ids };
}

const records = (
  rows: Array<{ usage: string; zone?: string; storeys?: number; seed?: number }>,
): BuildingRecords => ({
  usage: Uint8Array.from(rows.map((r) => usageCode(r.usage))),
  zone: Uint8Array.from(rows.map((r) => zoneCode(r.zone ?? "商業地域"))),
  storeys: Uint8Array.from(rows.map((r) => r.storeys ?? 0)),
  seed: Uint32Array.from(rows.map((r, i) => r.seed ?? 1000 + i)),
});

describe("packFacade", () => {
  it("round-trips style, use, shop front and tint through float32", () => {
    for (let style = 0; style < 8; style++)
      for (let use = 0; use < USES.length; use++)
        for (const shopFront of [false, true])
          for (const tint of [0, 0.37, 0.999]) {
            const x = Math.fround(packFacade(style, use, shopFront, tint));
            const back = unpackFacade(x);
            expect([back.style, back.use, back.shopFront]).toEqual([style, use, shopFront]);
            expect(back.tint).toBeCloseTo(tint, 4);
          }
  });

  it("reads an old-style value (style + tint, no use bits) as the style's own use, no shops", () => {
    const back = unpackFacade(3.42);
    expect(back).toMatchObject({ style: 3, use: -1, shopFront: false });
  });
});

describe("facadeAttributeSteps with records", () => {
  it("draws a building with an id the same in every tile it is in (same style, use, shops, tint)", () => {
    const rows = [{ usage: "商業施設", storeys: 5, seed: 0xabc123 }];
    const a = town([18]);
    const b = town([18], 2500); // another tile, elsewhere: another tile seed
    const x1 = run(2, a.ecef, a.ids, records(rows))[0];
    const x2 = run(2, b.ecef, b.ids, records(rows))[0];
    expect(x1).toBe(x2);
  });

  it("decides style, use and shop front by the rule table: shop-houses get shops, houses not", () => {
    const rows = [{ usage: "店舗等併用住宅" }, { usage: "住宅" }, { usage: "業務施設" }];
    const { ecef, ids } = town([9, 7, 150]);
    const attr = run(6, ecef, ids, records(rows));
    const [shopHouse, house, tower] = [0, 2, 4].map((i) => unpackFacade(attr[i * 2]));
    expect(shopHouse.shopFront).toBe(true);
    expect(shopHouse.use).toBe(USES.indexOf("home"));
    expect(house.shopFront).toBe(false);
    expect([S.apartment_small, S.brick]).toContain(house.style);
    expect([S.office_glass, S.office_concrete]).toContain(tower.style);
    expect(tower.use).toBe(USES.indexOf("office"));
  });

  it("stretches heights to the record's storeys: the top of a 4-storey 12 m building is 4 texture storeys up", () => {
    const { ecef, ids } = town([12]);
    const attr = run(2, ecef, ids, records([{ usage: "共同住宅", storeys: 4 }]));
    expect(attr[1]).toBeCloseTo(0, 0);
    expect(attr[3]).toBeCloseTo(4 * 3.5, 0);
  });

  it("keeps the heights in metres where the storey count is unbelievable or missing", () => {
    const { ecef, ids } = town([14.4, 20]);
    const attr = run(4, ecef, ids, records([{ usage: "運輸倉庫施設", storeys: 14 }, { usage: "不明" }]));
    expect(attr[3]).toBeCloseTo(14.4, 0);
    expect(attr[7]).toBeCloseTo(20, 0);
  });

  it("without records, every building takes the height rule's styles and their uses", () => {
    const heights = [8, 25, 50, 150];
    const { ecef, ids } = town(heights);
    const attr = run(8, ecef, ids, null);
    for (const [b, h] of heights.entries()) {
      const back = unpackFacade(attr[b * 4]);
      const choices = BY_HEIGHT.find(([limit]) => h <= limit)![1].map(([s]) => s);
      expect(choices).toContain(back.style);
      expect(back.use).toBe(USES.indexOf(USE_OF_STYLE[back.style]));
      expect(attr[b * 4 + 3]).toBeCloseTo(h, 0);
    }
  });
});
