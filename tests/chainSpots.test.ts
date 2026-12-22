import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRows, chainOf, outlineOf } from "../scripts/chain-spots";
import { cellUv, GeometryWriter } from "../src/world/chainGeometry";
import {
  CHAIN_ART,
  CHAIN_ART_PATH,
  CHAIN_IDS,
  CHAINS,
  expandChainSpots,
  type ChainId,
} from "../src/world/chainSpotsData";
import {
  BAND,
  CANOPY,
  artGlow,
  CANOPY_UNDER_GLOW,
  canopyRect,
  planSpot,
  stationStreets,
  type BoxPart,
  type ChainProbe,
  type StreetNear,
  type WallHit,
} from "../src/world/chainSpotsPlan";
import { SIGNBOARD_SHOPS } from "../src/world/signboardShops";

const ROOT = join(import.meta.dirname, "..");

describe("sorting OSM places into the made-up chains", () => {
  it("reads the real chain from brand, name or operator", () => {
    expect(chainOf({ shop: "convenience", brand: "ファミリーマート" })).toBe("conv_green");
    expect(chainOf({ shop: "convenience", name: "ファミリーマート 新宿三丁目店" })).toBe("conv_green");
    expect(chainOf({ shop: "convenience", "brand:en": "FamilyMart" })).toBe("conv_green");
    expect(chainOf({ shop: "convenience", brand: "ローソン", name: "ナチュラルローソン" })).toBe("conv_blue");
    expect(chainOf({ shop: "convenience", brand: "セブン-イレブン" })).toBe("conv_stripe");
    expect(chainOf({ shop: "convenience", name: "セブンイレブン 銀座店" })).toBe("conv_stripe");
    expect(chainOf({ shop: "convenience", "name:en": "7-Eleven" })).toBe("conv_stripe");
    expect(chainOf({ shop: "convenience", brand: "ミニストップ" })).toBeNull();
    expect(chainOf({ shop: "supermarket", brand: "ローソン" })).toBeNull();
  });

  it("takes only the Times coin car parks open to all", () => {
    expect(chainOf({ amenity: "parking", operator: "タイムズ24" })).toBe("park_yellow");
    expect(chainOf({ amenity: "parking", name: "タイムズ新宿第5" })).toBe("park_yellow");
    expect(chainOf({ amenity: "parking", brand: "Times" })).toBe("park_yellow");
    expect(chainOf({ amenity: "parking", operator: "パーク24" })).toBe("park_yellow");
    expect(chainOf({ amenity: "parking", operator: "タイムズ24", access: "private" })).toBeNull();
    expect(chainOf({ amenity: "parking", operator: "タイムズ24", parking: "underground" })).toBeNull();
    expect(chainOf({ amenity: "parking", operator: "三井のリパーク" })).toBeNull();
    expect(chainOf({ amenity: "parking", name: "Times Car 駅前" })).toBeNull();
  });

  it("sorts the filling stations by brand, the rest into the plain chain", () => {
    expect(chainOf({ amenity: "fuel", brand: "ENEOS" })).toBe("fuel_red");
    expect(chainOf({ amenity: "fuel", brand: "エッソ" })).toBe("fuel_red");
    expect(chainOf({ amenity: "fuel", brand: "出光" })).toBe("fuel_blue");
    expect(chainOf({ amenity: "fuel", brand: "apollostation" })).toBe("fuel_blue");
    expect(chainOf({ amenity: "fuel", brand: "昭和シェル石油" })).toBe("fuel_blue");
    expect(chainOf({ amenity: "fuel", brand: "コスモ石油" })).toBe("fuel_navy");
    expect(chainOf({ amenity: "fuel", brand: "キグナス石油" })).toBe("fuel_plain");
    expect(chainOf({ amenity: "fuel" })).toBe("fuel_plain");
  });
});

describe("the rows of the file", () => {
  const M_LON = 110_950 * Math.cos((35.68 * Math.PI) / 180);

  it("keeps one row a shop mapped twice, the station's outline and the store's node", () => {
    const rows = buildRows([
      { chain: "fuel_red", at: [139.7, 35.68], outline: null, osm: "n1" },
      { chain: "fuel_red", at: [139.7 + 10 / M_LON, 35.68], outline: [0, 0, 100, 0, 100, 100], osm: "w2" },
      { chain: "conv_blue", at: [139.71, 35.68], outline: null, osm: "n3" },
      { chain: "conv_blue", at: [139.71 + 5 / M_LON, 35.68], outline: [0, 0, 50, 0, 50, 50], osm: "w4" },
      { chain: "conv_green", at: [139.71, 35.68], outline: null, osm: "n5" },
    ]);
    expect(rows.map((r) => r[0])).toEqual(["conv_blue", "conv_green", "fuel_red"]);
    const station = rows.find((r) => r[0] === "fuel_red");
    expect(station?.[3]).toEqual([0, 0, 100, 0, 100, 100]);
    expect(station?.[2]).toBeCloseTo(139.7 + 10 / M_LON, 6);
    // A store keeps its node and drops its building's outline (its front is found on the walls).
    const store = rows.find((r) => r[0] === "conv_blue");
    expect(store?.[2]).toBe(139.71);
    expect(store?.[3]).toBeNull();
  });

  it("keeps a lot's outline in decimetres round its centre, and not a whole block's", () => {
    const M_LAT = 110_950;
    const square = (m: number) => {
      const pts: Array<[number, number]> = [
        [0, 0],
        [m, 0],
        [m, m],
        [0, m],
        [0, 0],
      ];
      return pts.map(([x, y]): [number, number] => [139.7 + x / M_LON, 35.68 + y / M_LAT]);
    };
    const lot = outlineOf(
      { osm: "w1", tags: {}, parts: [{ pts: square(20), inner: false }] },
      [139.7, 35.68],
    );
    expect(lot).toEqual([0, 0, 200, 0, 200, 200, 0, 200]);
    expect(
      outlineOf({ osm: "w2", tags: {}, parts: [{ pts: square(100), inner: false }] }, [139.7, 35.68]),
    ).toBeNull();
    expect(
      outlineOf({ osm: "n3", tags: {}, parts: [{ pts: [[139.7, 35.68]], inner: false }] }, [139.7, 35.68]),
    ).toBeNull();
  });

  it("reads the outline back in metres", () => {
    const [spot] = expandChainSpots({
      source: "",
      generatedAt: "",
      items: [["park_yellow", 35.68, 139.7, [0, 0, 200, 0, 200, 150]]],
    });
    expect(spot.outline).toEqual([
      [0, 0],
      [20, 0],
      [20, 15],
    ]);
  });
});

describe("the made-up chains", () => {
  const plain = (s: string) =>
    s
      .normalize("NFKC")
      .toLowerCase()
      .replaceAll(/[\s・.-]/g, "");
  const { names } = JSON.parse(
    readFileSync(join(ROOT, "tests/fixtures/signboards/real-chains.json"), "utf8"),
  ) as {
    names: string[];
  };
  // The real chains the places come from, beside the signboards' list.
  const real = [
    ...names,
    "ファミマ",
    "FamilyMart",
    "LAWSON",
    "7-Eleven",
    "SevenEleven",
    "タイムズ",
    "Times",
    "パーク24",
    "Park24",
    "ENEOS",
    "エネオス",
    "出光",
    "Idemitsu",
    "apollostation",
    "アポロステーション",
    "コスモ",
    "Cosmo",
    "シェル",
    "Shell",
    "エッソ",
    "Esso",
    "モービル",
    "Mobil",
    "キグナス",
    "JOMO",
  ];

  it("names none after a real chain, in Japanese or Latin", () => {
    for (const id of CHAIN_IDS) {
      const { name, latin } = CHAINS[id];
      for (const r of real) {
        expect(plain(name), `${id} / ${r}`).not.toContain(plain(r));
        expect(plain(latin), `${id} / ${r}`).not.toContain(plain(r));
      }
    }
  });

  it("are not the 袖看板's shops either, and each name is used once", () => {
    const shops = new Set(SIGNBOARD_SHOPS.map((s) => plain(s.name)));
    for (const id of CHAIN_IDS) expect(shops.has(plain(CHAINS[id].name))).toBe(false);
    expect(new Set(CHAIN_IDS.map((id) => CHAINS[id].name)).size).toBe(CHAIN_IDS.length);
  });

  it("draws the sheet from the same list the game reads (just make-chain-spot-textures)", () => {
    const written = JSON.parse(readFileSync(join(ROOT, CHAIN_ART_PATH), "utf8")) as unknown;
    expect(written).toEqual(JSON.parse(JSON.stringify(CHAIN_ART)));
  });

  it("finds each cell inside its own row of the sheet", () => {
    for (let row = 0; row < CHAIN_IDS.length; row++)
      for (const cell of ["band", "strip", "pole", "panel"] as const) {
        const [u0, v0, u1, v1] = cellUv(cell, row);
        expect(u0).toBeLessThan(u1);
        expect(v0).toBeLessThan(v1);
        const top = 1 - row / CHAIN_IDS.length;
        const bottom = 1 - (row + 1) / CHAIN_IDS.length;
        expect(v1).toBeLessThanOrEqual(top);
        expect(v0).toBeGreaterThanOrEqual(bottom);
      }
  });
});

/** A street along x (centreline z = 0, 幅員 2·half), buildings as boxes, flat ground at 10. */
function world(
  half: number,
  boxes: Array<{ x0: number; x1: number; z0: number; z1: number; top: number }>,
  poles: Array<[number, number]> = [],
): ChainProbe {
  const inBox = (x: number, z: number) => boxes.find((b) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1);
  return {
    street: (x, z, reach): StreetNear | null => {
      const dist = Math.abs(z);
      if (dist > reach) return null;
      return { x, z: 0, tx: 1, tz: 0, nx: 0, nz: z >= 0 ? 1 : -1, half, dist };
    },
    isRoad: (_x, z) => Math.abs(z) < half,
    groundAt: () => 10,
    isCrowded: (x, z) => poles.some(([px, pz]) => Math.hypot(px - x, pz - z) < 1.6),
    wall: (x, y, z, dx, dz, reach): WallHit | null => {
      // March the ray: the first box it enters below the box's top.
      for (let d = 0; d <= reach; d += 0.02) {
        const b = inBox(x + dx * d, z + dz * d);
        if (b && y < 10 + b.top) {
          // The face it came through: square to the ray's main direction.
          const isAlongZ = Math.abs(dz) >= Math.abs(dx);
          return isAlongZ ? { d, nx: 0, nz: -Math.sign(dz) } : { d, nx: -Math.sign(dx), nz: 0 };
        }
      }
      return null;
    },
    roofOver: (x, z, above) => {
      const b = inBox(x, z);
      return b !== undefined && 10 + b.top > above;
    },
  };
}

const built = (plan: ReturnType<typeof planSpot>) => (plan === "wait" ? "wait" : plan.built);
const partsOf = (plan: ReturnType<typeof planSpot>): BoxPart[] =>
  plan !== "wait" && plan.built ? plan.parts : [];

describe("what stands at a place", () => {
  it("puts a store's band and window on the wall facing the street, in front of the point", () => {
    // Street 8 m wide; a 20 m shop front 2 m back from the kerb (z = 6), 8 m tall.
    const probe = world(4, [{ x0: -10, x1: 10, z0: 6, z1: 20, top: 8 }]);
    const plan = planSpot("conv_green", 1, 12, null, probe);
    expect(built(plan)).toBe("front");
    const [band, glass] = partsOf(plan);
    expect(band.front).toBe("band");
    expect(band.w).toBe(10);
    expect(band.y).toBeCloseTo(10 + BAND.bottom);
    // On the wall, facing the street (−z), its back against the wall.
    expect(band.fz).toBeCloseTo(-1);
    expect(band.z + band.d / 2).toBeCloseTo(6, 1);
    expect(band.x).toBeCloseTo(1, 1);
    expect(glass.front).toBe("strip");
    expect(glass.y + glass.h).toBeLessThan(band.y);
  });

  it("narrows the front to the wall, and stands a pole at the kerb where there is none", () => {
    const narrow = world(4, [{ x0: -2.8, x1: 2.8, z0: 6, z1: 20, top: 8 }]);
    const front = partsOf(planSpot("conv_blue", 0, 12, null, narrow));
    expect(front[0].w).toBe(5);
    // A one-storey hut too low for the band, then nothing at all: a pole just inside the kerb.
    for (const probe of [world(4, [{ x0: -10, x1: 10, z0: 6, z1: 20, top: 3 }]), world(4, [])]) {
      const plan = planSpot("conv_stripe", 0, 12, null, probe);
      expect(built(plan)).toBe("pole");
      const pole = partsOf(plan)[0];
      expect(pole.z).toBeGreaterThan(4);
      expect(pole.z).toBeLessThan(5);
      expect(pole.solid).toBe(true);
      // The faces look along the street.
      expect(Math.abs(partsOf(plan)[1].fx)).toBeCloseTo(1);
    }
  });

  it("leaves out a pole where a building stands flush with the kerb", () => {
    // A wall on the kerb line that is too low for a band (a garage), and the point behind it.
    const probe = world(4, [{ x0: -10, x1: 10, z0: 4.1, z1: 20, top: 2.5 }]);
    const plan = planSpot("conv_stripe", 0, 12, null, probe);
    expect(plan).toEqual({ built: null, reason: "no-room" });
  });

  it("stands a car park's sign and pay machine at the lot's edge nearest the street", () => {
    const probe = world(3, []);
    // A 12 × 10 m lot whose near edge is 1 m past the kerb, its point in its middle (x 0, z 9).
    const outline: Array<[number, number]> = [
      [-6, 5],
      [6, 5],
      [6, -5],
      [-6, -5],
    ];
    const plan = planSpot("park_yellow", 0, 9, outline, probe);
    expect(built(plan)).toBe("pole");
    const parts = partsOf(plan);
    expect(parts).toHaveLength(4);
    expect(parts[0].z).toBeGreaterThan(4);
    expect(parts[0].z).toBeLessThan(5);
    expect(parts[3].solid).toBe(true);
  });

  it("lays a station's canopy along the street inside its outline, the price sign at the kerb", () => {
    const probe = world(5, []);
    // A 30 × 24 m station, its near edge at the kerb.
    const outline: Array<[number, number]> = [
      [-15, 12],
      [15, 12],
      [15, -12],
      [-15, -12],
    ];
    const plan = planSpot("fuel_red", 0, 17, outline, probe);
    expect(built(plan)).toBe("canopy");
    const roof = partsOf(plan)[0];
    expect(roof.w).toBe(CANOPY.most[0]);
    expect(roof.d).toBe(CANOPY.most[1]);
    expect(roof.y).toBeCloseTo(10 + CANOPY.under);
    // A forecourt between the kerb and the canopy.
    expect(roof.z - roof.d / 2).toBeGreaterThanOrEqual(5 + 2.5 - 1e-9);
    expect(roof.underGlow).toBeGreaterThan(0);
    const solids = partsOf(plan).filter((p) => p.solid);
    expect(solids.length).toBeGreaterThanOrEqual(4 + 2 + 2 + 1);
    const sign = partsOf(plan).find((p) => p.front === "panel");
    expect(sign?.z).toBeGreaterThan(5);
    expect(sign?.z).toBeLessThan(6.5);
  });

  it("puts a station's band at the top of the low building PLATEAU already has there, its sign past an end", () => {
    // A 6.5 m block from 3 m behind the kerb, 16 m along the street.
    const probe = world(5, [{ x0: -8, x1: 8, z0: 8, z1: 30, top: 6.5 }]);
    const plan = planSpot("fuel_blue", 0, 15, null, probe);
    expect(built(plan)).toBe("front");
    const band = partsOf(plan).find((p) => p.front === "band");
    const bandTop = (band?.y ?? 0) + (band?.h ?? 0);
    expect(bandTop).toBeLessThanOrEqual(10 + 6.5);
    expect(bandTop).toBeGreaterThan(10 + 6.5 - 0.45);
    expect(band?.fz).toBeCloseTo(-1);
    expect((band?.z ?? 0) + (band?.d ?? 0) / 2).toBeCloseTo(8, 1);
    // Within the wall's ends.
    expect((band?.w ?? 0) / 2).toBeLessThanOrEqual(8);
    // The price sign past the band's end, not in front of the name.
    const sign = partsOf(plan).find((p) => p.front === "panel");
    expect(Math.abs(sign?.x ?? 0)).toBeGreaterThan((band?.w ?? 0) / 2);
  });

  it("gives no band to a station under an office block or a block too low to be its canopy", () => {
    for (const top of [30, 3.5]) {
      const plan = planSpot("fuel_blue", 0, 15, null, world(5, [{ x0: -20, x1: 20, z0: 8, z1: 30, top }]));
      expect(partsOf(plan).some((p) => p.front === "band")).toBe(false);
    }
  });

  it("stands no pole sign inside a building or with its face in a wall", () => {
    // A building right at the kerb (the kerb check starts inside it).
    const flush = world(4, [{ x0: -20, x1: 20, z0: 3.5, z1: 30, top: 8 }]);
    expect(partsOf(planSpot("conv_blue", 0, 12, null, flush)).some((p) => p.front === "pole")).toBe(false);
    // A station's building 0.6 m behind where its price sign would go: the 2.2 m face would reach into it.
    const close = world(5, [{ x0: -30, x1: 30, z0: 6.4, z1: 30, top: 8 }]);
    const plan = planSpot("fuel_red", 0, 15, null, close);
    expect(built(plan)).toBe("front");
    expect(partsOf(plan).some((p) => p.front === "panel")).toBe(false);
  });

  it("stands no pole sign where the street seen from afar is not there", () => {
    // The street ends at x = 0 (taken as straight, it would run on); the place is level with x = 20.
    const probe = world(4, []);
    const ended: ChainProbe = { ...probe, isRoad: (x, z) => x < 0 && probe.isRoad(x, z) };
    expect(built(planSpot("conv_blue", 20, 12, null, ended))).toBeNull();
  });

  it("fits a default canopy round a point and none in a lot too small", () => {
    const s: StreetNear = { x: 0, z: 0, tx: 1, tz: 0, nx: 0, nz: 1, half: 4, dist: 15 };
    const r = canopyRect(0, 15, null, s);
    expect(r?.length).toBe(CANOPY.length);
    expect(r?.depth).toBe(CANOPY.depth);
    const tiny: Array<[number, number]> = [
      [-4, 6],
      [4, 6],
      [4, 12],
      [-4, 12],
    ];
    expect(canopyRect(0, 9, tiny, s)).toBeNull();
  });

  it("does not lay a canopy into a neighbour's roof that stands between its corners", () => {
    // A 4 m wide two-storey house reaching into the middle of the canopy's back half, clear of every corner.
    const probe = world(5, [{ x0: -2, x1: 2, z0: 14, z1: 40, top: 7 }]);
    const outline: Array<[number, number]> = [
      [-15, 12],
      [15, 12],
      [15, -12],
      [-15, -12],
    ];
    const plan = partsOf(planSpot("fuel_red", 0, 17, outline, probe));
    const roof = plan.find((p) => p.underGlow);
    if (roof) expect(roof.z + roof.d / 2).toBeLessThan(14);
  });

  it("puts the price sign past the canopy's other end when the first end is taken", () => {
    // A wall flush with the kerb past the canopy's +x end.
    const probe = world(5, [{ x0: 10.5, x1: 30, z0: 5.2, z1: 30, top: 6 }]);
    const outline: Array<[number, number]> = [
      [-11, 12],
      [11, 12],
      [11, -12],
      [-11, -12],
    ];
    const plan = partsOf(planSpot("fuel_blue", 0, 17, outline, probe));
    const sign = plan.find((p) => p.front === "panel");
    expect(sign).toBeDefined();
    expect(sign?.x).toBeLessThan(0);
  });

  it("faces a station to the wide street at its side rather than the lane nearer it", () => {
    // A 16 m street along x (z = 0) and a 3 m lane along z at x = 20; the station between them.
    const lane = { x: 20, half: 1.5 };
    const main = 8;
    const probe: ChainProbe = {
      street: (x, z, reach) => {
        const dMain = Math.abs(z);
        const dLane = Math.abs(x - lane.x);
        if (Math.min(dMain, dLane) > reach) return null;
        return dLane < dMain
          ? { x: lane.x, z, tx: 0, tz: 1, nx: x >= lane.x ? 1 : -1, nz: 0, half: lane.half, dist: dLane }
          : { x, z: 0, tx: 1, tz: 0, nx: 0, nz: z >= 0 ? 1 : -1, half: main, dist: dMain };
      },
      isRoad: (x, z) => Math.abs(z) < main || Math.abs(x - lane.x) < lane.half,
      groundAt: () => 10,
      isCrowded: () => false,
      wall: () => null,
      roofOver: () => false,
    };
    const near = probe.street(10, 18, 45);
    expect(near?.half).toBe(lane.half);
    const [best] = stationStreets(10, 18, null, near as StreetNear, probe);
    expect(best.half).toBe(main);
    expect(best.nz).toBeCloseTo(1);
    const roof = partsOf(planSpot("fuel_red", 10, 18, null, probe)).find((p) => p.underGlow);
    // Laid along the wide street (x), its face to it.
    expect(roof?.fz).toBeCloseTo(-1);
  });

  it("moves a price sign off a street lamp standing at the kerb", () => {
    const outline: Array<[number, number]> = [
      [-11, 12],
      [11, 12],
      [11, -12],
      [-11, -12],
    ];
    // A lamp where the sign would go past the canopy's +x end (x 11, 0.8 m in from the kerb).
    const probe = world(5, [], [[11, 5.6]]);
    const sign = partsOf(planSpot("fuel_red", 0, 17, outline, probe)).find((p) => p.front === "panel");
    expect(sign).toBeDefined();
    expect(Math.hypot((sign?.x ?? 0) - 11, (sign?.z ?? 0) - 5.6)).toBeGreaterThan(1.6);
  });

  it("slides a store's kerb pole sign along the street past a lamp", () => {
    const probe = world(4, [], [[0, 4.8]]);
    const pole = partsOf(planSpot("conv_blue", 0, 12, null, probe)).find((p) => p.front === "pole");
    expect(pole).toBeDefined();
    expect(Math.abs(pole?.x ?? 0)).toBeCloseTo(2.5);
  });

  it("dims white faces and the canopy's under side at night", () => {
    expect(artGlow("conv_green")).toBeLessThan(artGlow("conv_blue"));
    expect(CANOPY_UNDER_GLOW).toBeLessThan(0.5);
  });

  it("skips a place with no street near", () => {
    expect(planSpot("fuel_plain", 0, 200, null, world(4, []))).toEqual({ built: null, reason: "no-street" });
  });
});

describe("the geometry", () => {
  it("winds every face of a box so its normal points out", () => {
    const out = new GeometryWriter();
    out.box({ x: 3, y: 1, z: -2, w: 2, h: 1, d: 0.5, fx: 0.6, fz: 0.8, colour: 0xff0000, front: "band" }, 0);
    const g = out.geometry();
    const pos = g.getAttribute("position");
    const nor = g.getAttribute("normal");
    const idx = g.getIndex();
    expect(pos.count).toBe(24);
    expect(idx?.count).toBe(36);
    for (let t = 0; t < 36; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => idx?.getX(t + k) ?? 0);
      const e1 = [pos.getX(b) - pos.getX(a), pos.getY(b) - pos.getY(a), pos.getZ(b) - pos.getZ(a)];
      const e2 = [pos.getX(c) - pos.getX(a), pos.getY(c) - pos.getY(a), pos.getZ(c) - pos.getZ(a)];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const dot = n[0] * nor.getX(a) + n[1] * nor.getY(a) + n[2] * nor.getZ(a);
      expect(dot).toBeGreaterThan(0);
      // Out from the box's middle.
      const cx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3 - 3;
      const cy = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3 - 1.5;
      const cz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3 + 2;
      expect(cx * nor.getX(a) + cy * nor.getY(a) + cz * nor.getZ(a)).toBeGreaterThan(0);
    }
  });

  it("maps the band so its lettering reads left to right from the front", () => {
    const out = new GeometryWriter();
    out.box({ x: 0, y: 0, z: 0, w: 2, h: 1, d: 0.5, fx: 0, fz: 1, colour: 0, front: "band" }, 2 as number);
    const g = out.geometry();
    const pos = g.getAttribute("position");
    const uvs = g.getAttribute("uv");
    // The first 4 vertices are the front (normal +z): seen from +z, +x is to the right.
    const [u0, u1] = [uvs.getX(0), uvs.getX(1)];
    expect(pos.getX(1)).toBeGreaterThan(pos.getX(0));
    expect(u1).toBeGreaterThan(u0);
    const id: ChainId = CHAIN_IDS[2];
    expect(id).toBe("conv_stripe");
  });
});
