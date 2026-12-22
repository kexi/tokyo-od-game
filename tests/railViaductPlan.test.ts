import { describe, expect, it } from "vitest";
import { CLEARANCE_HEIGHT } from "../src/law/roadStandards";
import {
  DECK_SHOULDER,
  LEVEL_STEP,
  OPEN_UNDER,
  RAIL_GRADE,
  RAIL_LEVEL,
  TRACK_HALF,
} from "../src/world/railViaductAssumptions";
import {
  clipPolyline,
  coverIndex,
  inQuad,
  planViaducts,
  slabsOver,
  type LocalLevel,
  type LocalLine,
  type PlanDeps,
  type TrackPlan,
} from "../src/world/railViaductPlan";

const flat = (h: number): PlanDeps => ({ groundAt: () => h, isWater: () => false, streetAt: () => false });
/** A line along x from x0 to x1 at z. */
const along = (x0: number, x1: number, z: number, state: LocalLine["state"]): LocalLine => ({
  xz: [x0, z, x1, z],
  state,
});
const all = (t: TrackPlan, key: "top" | "ground" | "soffit") => [...t[key]];

describe("heights (V3)", () => {
  it("a long viaduct climbs from its ground ends at RAIL_GRADE to RAIL_LEVEL and stays there", () => {
    const lines = [along(-300, 0, 0, "ground"), along(0, 1000, 0, "viaduct"), along(1000, 1300, 0, "ground")];
    const plan = planViaducts(lines, [], flat(3));
    expect(plan.tracks).toHaveLength(1);
    const t = plan.tracks[0];
    expect(t.top[0]).toBeCloseTo(3, 3);
    expect(t.top[t.n - 1]).toBeCloseTo(3, 3);
    const mid = Math.floor(t.n / 2);
    expect(t.top[mid]).toBeCloseTo(3 + RAIL_LEVEL.value, 3);
    // 25 m in, the deck is RAIL_GRADE × 25 m up.
    expect(t.top[5]).toBeCloseTo(3 + RAIL_GRADE.value * 25, 3);
    expect(plan.rules.steep).toBe(0);
    // Solid where too low to pass under, open further in; the ends are closed (they meet the ground).
    expect(t.solid[0]).toBe(1);
    expect(t.solid[mid]).toBe(0);
    expect(t.soffit[mid] - t.ground[mid]).toBeGreaterThanOrEqual(CLEARANCE_HEIGHT.value);
    expect(t.capStart && t.capEnd).toBe(true);
  });

  it("an end at no ground line (the edge of the loaded tiles) stays up", () => {
    const plan = planViaducts([along(0, 400, 0, "viaduct")], [], flat(2));
    for (const h of all(plan.tracks[0], "top")) expect(h).toBeCloseTo(2 + RAIL_LEVEL.value, 3);
  });

  it("a 0–1 m ground piece left by the tile clipping does not bring the deck down", () => {
    const lines = [along(-0.5, 0, 0, "ground"), along(0, 400, 0, "viaduct")];
    const plan = planViaducts(lines, [], flat(2));
    expect(plan.tracks[0].top[0]).toBeCloseTo(2 + RAIL_LEVEL.value, 3);
  });

  it("bridges a hollow instead of following it down", () => {
    // Ground 10 m, with a 60 m wide dip to 0 m in the middle.
    const deps: PlanDeps = { ...flat(0), groundAt: (x) => (Math.abs(x - 500) < 30 ? 0 : 10) };
    const plan = planViaducts([along(0, 1000, 0, "viaduct")], [], deps);
    const t = plan.tracks[0];
    const lowest = Math.min(...all(t, "top"));
    expect(lowest).toBeGreaterThan(10 + RAIL_LEVEL.value - 2);
    expect(plan.rules.steep).toBe(0);
  });

  it("a short bridge between embankments stays level on them (跨道橋), with a thin deck", () => {
    // Embankment 6 m high up to the bridge, the street under it at 0 m.
    const deps: PlanDeps = {
      groundAt: (x) => (x < 0 || x > 20 ? 6 : 0),
      isWater: () => false,
      streetAt: (x) => x > 5 && x < 15,
    };
    const lines = [along(-200, 0, 0, "ground"), along(0, 20, 0, "viaduct"), along(20, 220, 0, "ground")];
    const plan = planViaducts(lines, [], deps);
    const t = plan.tracks[0];
    const mid = Math.floor(t.n / 2);
    expect(t.top[mid]).toBeLessThan(6.5);
    expect(t.top[mid]).toBeGreaterThanOrEqual(6);
    // Open over the street (thin girder), not a wall across it.
    expect(t.solid[mid]).toBe(0);
    expect(t.soffit[mid]).toBeGreaterThan(OPEN_UNDER.value);
    expect(plan.rules.blockedStreet).toBe(0);
  });
});

describe("widths: tracks side by side share one deck", () => {
  it("two tracks 4 m apart: one deck, outer edges only on the far sides", () => {
    const lines = [along(0, 200, 0, "viaduct"), along(0, 200, 4, "viaduct")];
    const plan = planViaducts(lines, [], flat(0));
    const [a, b] = plan.tracks;
    const i = 10;
    // Left of a track along +x is the side of (−uz, ux) = (0, 1): towards +z.
    expect(a.outerL[i]).toBe(0);
    expect(a.outerR[i]).toBe(1);
    expect(b.outerL[i]).toBe(1);
    expect(b.outerR[i]).toBe(0);
    expect(a.left[i]).toBeGreaterThanOrEqual(2);
    expect(b.right[i]).toBeGreaterThanOrEqual(2);
    expect(a.right[i]).toBeCloseTo(TRACK_HALF.value + DECK_SHOULDER.value, 6);
  });

  it("a track alone is a single-track deck", () => {
    const t = planViaducts([along(0, 100, 0, "viaduct")], [], flat(0)).tracks[0];
    expect(t.left[3] + t.right[3]).toBeCloseTo(2 * (TRACK_HALF.value + DECK_SHOULDER.value), 6);
    expect(t.outerL[3] && t.outerR[3]).toBe(1);
  });

  it("a short その他 piece between viaduct tracks is viaduct (東京駅 north)", () => {
    const lines = [along(0, 100, 0, "viaduct"), along(100, 120, 0, "other"), along(120, 300, 0, "viaduct")];
    const plan = planViaducts(lines, [], flat(0));
    expect(plan.tracks).toHaveLength(3);
    expect(plan.tracks.every((t) => !t.capStart || t.x[0] === 0)).toBe(true);
  });
});

describe("columns (V1)", () => {
  it("stand every COLUMN_SPACING along a track, never on a street or in water", () => {
    const deps: PlanDeps = {
      groundAt: () => 0,
      isWater: (x) => x > 300 && x < 340,
      streetAt: (x) => x > 100 && x < 130,
    };
    const plan = planViaducts([along(0, 500, 0, "viaduct")], [], deps);
    expect(plan.columns.length).toBeGreaterThan(30);
    for (const c of plan.columns) {
      expect(c.x > 100 && c.x < 130).toBe(false);
      expect(c.x > 300 && c.x < 340).toBe(false);
      expect(c.top).toBeLessThan(RAIL_LEVEL.value);
    }
    expect(plan.rules.columnsOffStreets).toBeGreaterThan(0);
  });

  it("tracks side by side do not put two columns in one place", () => {
    const lines = [along(0, 200, 0, "viaduct"), along(0, 200, 1, "viaduct")];
    const plan = planViaducts(lines, [], flat(0));
    for (const a of plan.columns)
      for (const b of plan.columns) {
        if (a === b) continue;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(2.5);
      }
  });
});

describe("crossings (V4)", () => {
  // Track a along x, track b along z, crossing at (500, 0).
  const lines: LocalLine[] = [along(0, 1000, 0, "viaduct"), { xz: [500, -500, 500, 500], state: "viaduct" }];

  it("the track with the higher 1:25,000 階層 goes LEVEL_STEP over the other", () => {
    const levels: LocalLevel[] = [
      { xz: [0, 2, 1000, 2], level: 2 },
      { xz: [498, -500, 498, 500], level: 1 },
    ];
    const plan = planViaducts(lines, levels, flat(0));
    expect(plan.rules.crossings).toBe(1);
    expect(plan.rules.crossingsRaised).toBe(1);
    const [a, b] = plan.tracks;
    const at = (t: TrackPlan) => t.top[Math.floor(t.n / 2)];
    expect(at(a) - at(b)).toBeGreaterThanOrEqual(LEVEL_STEP.value - 0.01);
    expect(plan.rules.steep).toBe(0);
  });

  it("with no 階層 to tell, the clash is counted", () => {
    const plan = planViaducts(lines, [], flat(0));
    expect(plan.rules.crossingsClash).toBe(1);
  });
});

describe("pieces", () => {
  it("clips a line to the tile square (GSI's tiles carry a buffer round the tile)", () => {
    const pieces = clipPolyline(
      [
        [-100, 50],
        [50, 50],
        [50, 5000],
      ],
      0,
      4096,
    );
    expect(pieces).toEqual([
      [
        [0, 50],
        [50, 50],
        [50, 4096],
      ],
    ]);
    expect(
      clipPolyline(
        [
          [-5, -5],
          [-1, -9],
        ],
        0,
        4096,
      ),
    ).toEqual([]);
  });

  it("tells a point under the deck from one beside it", () => {
    const plan = planViaducts([along(0, 100, 0, "viaduct")], [], flat(0));
    const cover = coverIndex(plan.tracks);
    const hits = (x: number, z: number) =>
      [...cover.values()].some((list) => list.some((q) => inQuad(q, x, z)));
    expect(hits(50, 0)).toBe(true);
    expect(hits(50, 2.5)).toBe(true);
    expect(hits(50, 4)).toBe(false);
  });
});

describe("a street near a viaduct's ground end (V2)", () => {
  // The viaduct comes down to the ground at x = 0; a 12 m street crosses it 40 m in (南千住駅の西).
  const lines = [along(-200, 0, 0, "ground"), along(0, 600, 0, "viaduct")];
  const deps: PlanDeps = { groundAt: () => 2, isWater: () => false, streetAt: (x) => Math.abs(x - 40) < 6 };

  it("holds the deck up over the street instead of walling it off, and the end stands on an abutment", () => {
    const plan = planViaducts(lines, [], deps);
    const t = plan.tracks[0];
    expect(plan.rules.blockedStreet).toBe(0);
    expect(plan.rules.lowOverStreet).toBe(0);
    expect(plan.rules.steep).toBe(0);
    for (let i = 0; i < t.n; i++) {
      if (Math.abs(t.x[i] - 40) >= 6) continue;
      expect(t.solid[i]).toBe(0);
      expect(t.soffit[i] - t.ground[i]).toBeGreaterThanOrEqual(CLEARANCE_HEIGHT.value - 0.01);
    }
    expect(t.abutStart).toBe(true);
    // Held up by the street 34 m on, the end stays well over the ground (its cap goes down to it).
    expect(t.top[0] - t.ground[0]).toBeGreaterThan(3);
  });

  it("a street under the deck's edge counts, not only under the track", () => {
    const beside: PlanDeps = { ...deps, streetAt: (x, z) => Math.abs(x - 40) < 6 && z > 1.5 && z < 4 };
    const t = planViaducts(lines, [], beside).tracks[0];
    const i = t.x.findIndex((x) => Math.abs(x - 40) < 3);
    expect(t.soffit[i] - t.ground[i]).toBeGreaterThanOrEqual(CLEARANCE_HEIGHT.value - 0.01);
  });
});

describe("slabsOver (the clash rules X7 and X8)", () => {
  const lines = [along(-300, 0, 0, "ground"), along(0, 1000, 0, "viaduct"), along(1000, 1300, 0, "ground")];
  const { tracks } = planViaducts(lines, [], flat(3));

  it("gives the deck over a point, rail level to underside, and none beside it", () => {
    const [slab, ...rest] = slabsOver(tracks, 501, 0.5);
    expect(rest).toEqual([]);
    expect(slab.top).toBeCloseTo(3 + RAIL_LEVEL.value, 3);
    expect(slab.bottom).toBeLessThan(slab.top);
    expect(slab.bottom).toBeGreaterThan(3 + CLEARANCE_HEIGHT.value - 0.01);
    expect(slabsOver(tracks, 501, 30)).toEqual([]);
  });

  it("gives none where the deck is solid to the ground", () => {
    expect(slabsOver(tracks, 2, 0)).toEqual([]);
  });
});
