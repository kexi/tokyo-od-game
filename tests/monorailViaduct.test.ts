import type { VectorTile } from "@mapbox/vector-tile";
import { describe, expect, it } from "vitest";
import { CLEARANCE_HEIGHT } from "../src/law/roadStandards";
import {
  MONORAIL_GIRDER,
  MONORAIL_HANG,
  MONORAIL_LEVEL,
  MONORAIL_PAINT,
  RAIL_LEVEL,
  RAIL_OVERHEAD,
  STATION_ROOF_GAP,
} from "../src/world/railViaductAssumptions";
import {
  planViaducts,
  railTileOf,
  type LocalLine,
  type PlanDeps,
  type Pier,
} from "../src/world/railViaductPlan";
import { MONORAIL_PIER_SHAPE, MONORAIL_STYLE, RAIL_STYLE } from "../src/world/railViaductStyles";
import { buildGeometry } from "../src/world/railViaducts";

// The 懸垂式 monorail style (railViaductStyles.ts) and its rules M1–M5 (railViaductPlan.ts RAIL_RULES).

const flat = (h: number, extra: Partial<PlanDeps> = {}): PlanDeps => ({
  groundAt: () => h,
  isWater: () => false,
  streetAt: () => false,
  ...extra,
});
/** A monorail track along x from x0 to x1 at z. */
const mono = (x0: number, x1: number, z: number): LocalLine => ({
  xz: [x0, z, x1, z],
  state: "viaduct",
  style: "monorail",
});
/** Distance from (x, z) to the segment a → b. */
const toSegment = (x: number, z: number, ax: number, az: number, bx: number, bz: number) => {
  const dx = bx - ax;
  const dz = bz - az;
  const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - ax - dx * u, z - az - dz * u);
};
/** The pair of tracks of a double-track line 5 m apart (as GSI's 2813 lines round 千葉駅). */
const pair = [mono(0, 400, 0), mono(0, 400, 5)];
const legClear = MONORAIL_PIER_SHAPE.carHalf + MONORAIL_PIER_SHAPE.column / 2;
/** Every leg stays clear of every track's hanging car. */
const expectLegsClear = (piers: readonly Pier[], lines: readonly LocalLine[]) => {
  for (const p of piers)
    for (const leg of p.legs)
      for (const line of lines) {
        const [ax, az, bx, bz] = line.xz;
        expect(toSegment(leg.x, leg.z, ax, az, bx, bz)).toBeGreaterThanOrEqual(legClear);
      }
};

describe("the monorail style", () => {
  it("keeps the street under the hanging car clear: 構造令 4.5 m + the car's hang (M2)", () => {
    expect(MONORAIL_STYLE.streetClearance).toBeCloseTo(CLEARANCE_HEIGHT.value + MONORAIL_HANG.value, 6);
    // The rail style's numbers are the ones the planner had before styles.
    expect(RAIL_STYLE.streetClearance).toBe(CLEARANCE_HEIGHT.value);
    expect(RAIL_STYLE.level).toBe(RAIL_LEVEL.value);
  });

  it("holds the girder up where a street on raised ground runs under the car's width (M2)", () => {
    // A 6 m rise under a street the smoothing would average away.
    const isStreet = (x: number) => x > 190 && x < 210;
    const deps = flat(0, {
      groundAt: (x) => (isStreet(x) ? 6 : 0),
      // The street is beside the track, under the car's half width but not under the girder's.
      streetAt: (x, z) => isStreet(x) && Math.abs(z - 1.3) < 0.2,
    });
    const plan = planViaducts([mono(0, 400, 0)], [], deps);
    const t = plan.tracks[0];
    expect(t.style).toBe("monorail");
    let over = 0;
    for (let i = 0; i < t.n; i++) {
      if (!isStreet(t.x[i])) continue;
      over++;
      expect(t.soffit[i] - t.ground[i]).toBeGreaterThanOrEqual(MONORAIL_STYLE.streetClearance - 1e-6);
    }
    expect(over).toBeGreaterThan(0);
    expect(plan.rules.lowOverStreet + plan.rules.blockedStreet).toBe(0);
    // Away from it, the girder runs at MONORAIL_LEVEL, its depth the girder's.
    expect(t.top[0]).toBeCloseTo(MONORAIL_LEVEL.value, 3);
    expect(t.top[0] - t.soffit[0]).toBeCloseTo(MONORAIL_GIRDER.value.depth, 6);
  });

  it("draws one narrow girder per track, never a shared deck, with no columns or 電化柱", () => {
    const plan = planViaducts(pair, [], flat(0));
    expect(plan.tracks).toHaveLength(2);
    for (const t of plan.tracks) {
      expect([...t.outerL].every((v) => v === 1)).toBe(true);
      expect([...t.outerR].every((v) => v === 1)).toBe(true);
      expect(t.left[3] + t.right[3]).toBeCloseTo(MONORAIL_GIRDER.value.width, 6);
    }
    expect(plan.columns).toHaveLength(0);
    expect(plan.poles).toHaveLength(0);
    expect(plan.piers.length).toBeGreaterThan(0);
  });
});

describe("the monorail's piers (M1)", () => {
  it("stands a T between the two tracks, one per pier place, under no car", () => {
    const plan = planViaducts(pair, [], flat(0));
    // 400 m at 30 m: 13 places; the second track's places fall by the first's piers.
    expect(plan.piers).toHaveLength(
      Math.floor((400 - MONORAIL_STYLE.spacing / 2) / MONORAIL_STYLE.spacing) + 1,
    );
    for (const p of plan.piers) {
      expect(p.kind).toBe("tee");
      expect(p.legs).toHaveLength(1);
      expect(p.legs[0].z).toBeCloseTo(2.5, 1);
      expect(p.hangers).toHaveLength(2);
      // The arm is over the girders.
      for (const h of p.hangers) expect(p.armBottom).toBeGreaterThan(h.top);
    }
    expectLegsClear(plan.piers, pair);
  });

  it("puts a 門形 over a street that runs under and between the tracks, its legs off the street", () => {
    // 20 m of street across: too wide for a leg just past a car (SIDE_REACH), within a 門形's reach.
    const streetAt = (_x: number, z: number) => Math.abs(z - 2.5) < 10;
    const plan = planViaducts(pair, [], flat(0, { streetAt }));
    expect(plan.piers.length).toBeGreaterThan(0);
    for (const p of plan.piers) {
      expect(p.kind).toBe("portal");
      expect(p.legs).toHaveLength(2);
      for (const leg of p.legs) expect(streetAt(leg.x, leg.z)).toBe(false);
    }
    expect(plan.rules.portals).toBe(plan.piers.length);
    expectLegsClear(plan.piers, pair);
  });

  it("leaves a pier out, and counts it, where every leg place is on a street", () => {
    const plan = planViaducts(pair, [], flat(0, { streetAt: () => true }));
    expect(plan.piers).toHaveLength(0);
    expect(plan.rules.piersOffStreets).toBeGreaterThan(0);
  });

  it("stands a single track's pier beside it, past the car", () => {
    const line = [mono(0, 200, 0)];
    const plan = planViaducts(line, [], flat(0));
    expect(plan.piers.length).toBeGreaterThan(0);
    for (const p of plan.piers) expect(p.kind).toBe("side");
    expectLegsClear(plan.piers, line);
  });
});

describe("the monorail over railways, at stations and at crossings (M3–M5)", () => {
  it("keeps the car over a railway viaduct's overhead line (M3)", () => {
    const rail: LocalLine = { xz: [-200, 0, 200, 0], state: "viaduct" };
    const plan = planViaducts([rail, { ...mono(-200, 200, 0), xz: [0, -200, 0, 200] }], [], flat(0));
    const railTrack = plan.tracks.find((t) => t.style === "rail")!;
    const monoTrack = plan.tracks.find((t) => t.style === "monorail")!;
    const railTop = Math.max(...railTrack.top);
    const k = monoTrack.z.findIndex((z) => Math.abs(z) < 2.6);
    const carBottom = monoTrack.soffit[k] - MONORAIL_HANG.value;
    expect(carBottom).toBeGreaterThanOrEqual(railTop + RAIL_OVERHEAD.value - 1e-6);
    expect(plan.rules.overRail).toBeGreaterThan(0);
  });

  it("hangs the girder from a station roof and stands no pier under it (M4)", () => {
    const roofTop = 18;
    const isUnder = (x: number) => x > 150 && x < 250;
    const stationRoofAt = (x: number) => (isUnder(x) ? roofTop : null);
    const plan = planViaducts(pair, [], flat(0, { stationRoofAt }));
    for (const t of plan.tracks)
      for (let i = 0; i < t.n; i++) if (isUnder(t.x[i])) expect(t.top[i]).toBeCloseTo(roofTop, 6);
    for (const p of plan.piers) for (const h of p.hangers) expect(isUnder(h.x)).toBe(false);
    expect(plan.rules.underRoof).toBeGreaterThan(0);
    expect(STATION_ROOF_GAP.value).toBeGreaterThan(0);
  });

  it("keeps the girder at each roof where two station roofs of different heights meet (M4)", () => {
    const stationRoofAt = (x: number) => (x > 100 && x < 200 ? 18 : x >= 200 && x < 300 ? 19 : null);
    const plan = planViaducts([mono(0, 400, 0)], [], flat(0, { stationRoofAt }));
    const t = plan.tracks[0];
    for (let i = 0; i < t.n; i++) {
      const roof = stationRoofAt(t.x[i]);
      if (roof !== null) expect(t.top[i]).toBeCloseTo(roof, 6);
    }
  });

  it("does not take a 無壁舎 under the girder's level for its station: the piers stand there (M4)", () => {
    const isUnder = (x: number) => x > 150 && x < 250;
    const low = MONORAIL_LEVEL.value - 4;
    const plan = planViaducts(pair, [], flat(0, { stationRoofAt: (x) => (isUnder(x) ? low : null) }));
    expect(plan.rules.underRoof).toBe(0);
    expect(plan.piers.some((p) => p.hangers.some((h) => isUnder(h.x)))).toBe(true);
    for (const t of plan.tracks) expect(t.top[Math.floor(t.n / 2)]).toBeCloseTo(MONORAIL_LEVEL.value, 3);
  });

  it("raises one of two crossing monorail tracks when no level tells which goes over (M5)", () => {
    const lines = [mono(-200, 200, 0), { ...mono(0, 0, 0), xz: [-150, -150, 150, 150] }];
    const plan = planViaducts(lines, [], flat(0));
    expect(plan.rules.crossings).toBe(1);
    expect(plan.rules.crossingsGuessed).toBe(1);
    expect(plan.rules.crossingsRaised).toBe(1);
    expect(plan.rules.crossingsClash).toBe(0);
    // A track across both tracks of a pair: every crossing ends LEVEL_STEP apart (栄町).
    const across = [...pair, { ...mono(0, 0, 0), xz: [100, -100, 300, 105] }];
    const two = planViaducts(across, [], flat(0)).rules;
    expect(two.crossingsGuessed).toBe(2);
    expect(two.crossingsClash).toBe(0);
    // A railway's tie is left counted, as before the styles.
    const rails = lines.map((l) => ({ ...l, style: undefined }));
    expect(planViaducts(rails, [], flat(0)).rules.crossingsClash).toBe(1);
  });
});

describe("reading the 特殊鉄道 (railTileOf)", () => {
  /** A decoded tile with one railway line of `code` across it. */
  const tileWith = (code: number): VectorTile =>
    ({
      layers: {
        railway: {
          length: 1,
          extent: 4096,
          feature: () => ({
            type: 2,
            properties: { ftCode: code, railState: "橋・高架" },
            loadGeometry: () => [
              [
                { x: 100, y: 2000 },
                { x: 4000, y: 2100 },
              ],
            ],
          }),
        },
      },
    }) as unknown as VectorTile;

  it("reads 2813 as the monorail in 千葉市中央区 (千葉駅 z16 58274/25821)", () => {
    const { lines } = railTileOf(tileWith(2813), 58274, 25821, 16);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ state: "viaduct", style: "monorail" });
  });

  it("leaves out Tokyo's 特殊鉄道 (not 懸垂式) and reads 2803 as a railway", () => {
    expect(railTileOf(tileWith(2813), 58212, 25802, 16).lines).toHaveLength(0);
    expect(railTileOf(tileWith(2803), 58212, 25802, 16).lines[0]).toMatchObject({ style: "rail" });
  });
});

describe("the monorail's paint (MONORAIL_STYLE.finish)", () => {
  it("keeps stiffeners and bolted joints on both outer walls, clear of the hanger slot and the car", () => {
    const plan = planViaducts([mono(0, 100, 0)], [], flat(0));
    // Inspect the drawn girder alone. A pier extends both below and above it.
    const { position, normal } = buildGeometry({ ...plan, piers: [] })!.attributes;
    const half = MONORAIL_GIRDER.value.width / 2;
    const track = plan.tracks[0];
    const sides = new Set<number>();
    const joints = new Set<number>();
    const guards = new Set<number>();
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i),
        y = position.getY(i),
        z = position.getZ(i);
      if (y > track.top[0] + 1) {
        expect(Math.abs(z)).toBeLessThan(half);
        expect(Math.abs(z)).toBeGreaterThan(half - 0.12);
        guards.add(Math.sign(z));
      }
      const beyondFace = Math.abs(z) > half + 0.001;
      if (!beyondFace) continue;
      const within = y < track.top[0] && y > track.soffit[0] && Math.abs(z) < half + 0.1;
      const unit = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) > 0.99;
      if (!within || !unit) throw new Error("Fitting outside girder wall or degenerate");
      const stiffener = Math.abs(z) > half + 0.09;
      if (stiffener) sides.add(Math.sign(z));
      const fastener = Math.abs(Math.abs(z) - half - 0.067) < 0.0001;
      if (fastener) joints.add(Math.round(x));
    }
    expect([...guards].toSorted()).toEqual([-1, 1]);
    expect([...sides].toSorted()).toEqual([-1, 1]);
    expect([...joints]).toEqual([30, 60, 90]);
    expect(position.count).toBeLessThan(4000);
  });

  /** The vertex colours of the drawn plan, as luminance-ish means (r + g + b) / 3. */
  const tones = (lines: LocalLine[]) => {
    const geometry = buildGeometry(planViaducts(lines, [], flat(0)))!;
    const col = geometry.getAttribute("color");
    return Array.from({ length: col.count }, (_, i) => ({
      v: (col.getX(i) + col.getY(i) + col.getZ(i)) / 3,
    }));
  };

  it("paints only the steel style: the railway's concrete keeps its flat colours", () => {
    expect(RAIL_STYLE.finish).toBeNull();
    expect(MONORAIL_STYLE.finish).toBe(MONORAIL_PAINT.value);
  });

  it("is never white, shades the underside darker than the sides, and grades each side down", () => {
    const paint = MONORAIL_PAINT.value;
    const mean = (rgb: readonly number[]) => (rgb[0] + rgb[1] + rgb[2]) / 3;
    expect(mean(paint.soffit)).toBeLessThan(mean(paint.side));
    expect(mean(paint.pierBase)).toBeLessThan(mean(paint.pier));
    expect(paint.grime).toBeGreaterThan(0);
    const all = tones([mono(0, 400, 0)]);
    // The brightest vertex (a sunlit side's upper edge on its lightest span) stays off white.
    expect(Math.max(...all.map((t) => t.v))).toBeLessThan(0.7);
    // Several shades along one girder: the spans differ.
    const sides = new Set(all.map((t) => t.v.toFixed(3)));
    expect(sides.size).toBeGreaterThan(8);
  });

  it("keys each span's shade on the distance along the track, not on where the frame's origin is", () => {
    const at = (dx: number) => tones([mono(dx, dx + 400, 0)]).map((t) => t.v);
    expect(at(1234.5)).toEqual(at(0));
  });
});
