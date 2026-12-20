import { describe, expect, it } from "vitest";
import { DECK_SHOULDER, EMBANKMENT, TRACK_HALF } from "../src/world/railViaductAssumptions";
import { planEmbankments, type EmbankmentDeps, type EmbankmentTrack } from "../src/world/railEmbankmentPlan";
import type { LocalLine } from "../src/world/railViaductPlan";

const e = EMBANKMENT.value;
const edge = TRACK_HALF.value + DECK_SHOULDER.value;

/** A line along x from x0 to x1 at z. */
const along = (x0: number, x1: number, z: number, state: LocalLine["state"] = "ground"): LocalLine => ({
  xz: [x0, z, x1, z],
  state,
});

/**
 * A hump along x, `height` m over the ground beside it: level across |z| ≤ core, falling straight to
 * 0 at |z| = core + ramp (the DEM's smoothed embankment).
 */
const hump =
  (height: number, core = 6, ramp = 14, zc = 0) =>
  (_x: number, z: number) => {
    const d = Math.abs(z - zc);
    return d <= core ? height : Math.max(0, height * (1 - (d - core) / ramp));
  };

/** Carriageways along x between z0 and z1 (both sides of the track if mirrored). */
const streetBand =
  (z0: number, z1: number, mirrored = true) =>
  (_x: number, z: number) =>
    (z >= z0 && z <= z1) || (mirrored && -z >= z0 && -z <= z1);

const deps = (
  groundAt: (x: number, z: number) => number,
  streetAt: (x: number, z: number) => boolean = () => false,
): EmbankmentDeps => ({ groundAt, streetAt, streetAlongAt: (x, z) => streetAt(x, z) });

/** Grounds of the cases below (local x, z → height). */
const cutting = (_x: number, z: number) => Math.min(4, Math.abs(z) / 3);
const cliff = (_x: number, z: number) => Math.min(18, Math.max(0, 6 + 0.6 * z));
const bank = (_x: number, z: number) => Math.min(6, Math.max(0, 6 + 0.6 * z));
const bump = (x: number, z: number) => (x > 90 && x < 100 ? hump(4)(x, z) : 0);
const atEnd = (x: number, z: number) => (x < 10 ? hump(4)(x, z) : 0);
const seam = (x: number, z: number) => (x < 210 ? hump(4)(x, z) : 0);
const ground = (_x: number, z: number) => Math.max(0, 4 - Math.max(0, Math.abs(z) - 4) * 0.25);
const deadEnd = (x: number, z: number) => x >= 95 && x <= 105 && z >= 12;
const crossing = (x: number) => x >= 95 && x <= 105;

const drawn = (t: EmbankmentTrack) => [...t.run].filter((v) => v === 1).length;

describe("E1: a ground track over the streets beside it is drawn on an embankment", () => {
  it("draws the formation on the hump's top and a wall each side where the ramp meets the street level", () => {
    const plan = planEmbankments([along(0, 200, 0)], deps(hump(4), streetBand(24, 32)));
    expect(plan.tracks).toHaveLength(1);
    const t = plan.tracks[0];
    expect(drawn(t)).toBe(t.n);
    const mid = Math.floor(t.n / 2);
    expect(t.top[mid]).toBeCloseTo(4 + e.lift, 3);
    // The wall stands where the ramp has come down to footTol over the street level, short of the street.
    for (const side of [t.left[mid], t.right[mid]]) {
      expect(side).toBeGreaterThan(18);
      expect(side).toBeLessThanOrEqual(24 - e.kerbGap + 1e-9);
    }
    expect(t.wallL[mid] && t.wallR[mid]).toBe(1);
    // The wall goes from the formation down under the street level.
    expect(t.bottomL[mid]).toBeLessThan(0);
    expect(plan.rules.embankmentSamples).toBe(t.n);
    expect(plan.rules.wallSamples).toBe(t.n);
    expect(plan.poles.length).toBeGreaterThan(0);
    // No end face where the line simply ends at the loaded tiles' edge? It does have one: no line goes on.
    expect(t.openStart || t.openEnd).toBe(false);
  });

  it("draws nothing on flat ground, in a cutting, or on a bump under `rise`", () => {
    expect(
      planEmbankments(
        [along(0, 200, 0)],
        deps(() => 3),
      ).tracks,
    ).toHaveLength(0);
    expect(planEmbankments([along(0, 200, 0)], deps(cutting)).tracks).toHaveLength(0);
    expect(planEmbankments([along(0, 200, 0)], deps(hump(e.rise - 0.4))).tracks).toHaveLength(0);
  });

  it("measures from the street beside the track, not from lower ground beyond it", () => {
    // A street 1.4 m up the ramp at |z| 12–18 (on the DEM's ramp), lower ground beyond it.
    const plan = planEmbankments([along(0, 200, 0)], deps(hump(2.2), streetBand(12, 18)));
    // The street's level (~1.4 m) is less than `rise` under the formation: no embankment.
    expect(plan.tracks).toHaveLength(0);
  });

  it("leaves out a track at a cliff's foot, whose ground the smoothing bled the slope onto", () => {
    // The ground falls from 6 m at the track to 0 on one side and climbs to 18 m on the other.
    const plan = planEmbankments([along(0, 200, 0)], deps(cliff));
    expect(plan.tracks).toHaveLength(0);
    expect(plan.rules.overtopped).toBeGreaterThan(0);
    // The same drop with no slope over the formation on the other side is an embankment.
    expect(planEmbankments([along(0, 200, 0)], deps(bank)).tracks).toHaveLength(1);
  });

  it("leaves out viaducts, tunnels and the monorail", () => {
    const lines: LocalLine[] = [
      along(0, 200, 0, "viaduct"),
      along(0, 200, 0, "tunnel"),
      { ...along(0, 200, 0), style: "monorail" },
    ];
    expect(planEmbankments(lines, deps(hump(4))).tracks).toHaveLength(0);
  });

  it("drops a short bump, and a short stretch at a line's end unless it goes on in the next line", () => {
    expect(planEmbankments([along(0, 200, 0)], deps(bump)).tracks).toHaveLength(0);
    // A sliver at the end of a line that nothing continues: no free-standing end wall.
    expect(planEmbankments([along(0, 200, 0)], deps(atEnd)).tracks).toHaveLength(0);
    // The same short piece at a tile seam, going on as the next line's long stretch, is kept.
    const plan = planEmbankments([along(0, 200, 0), along(200, 208, 0)], deps(seam));
    expect(plan.tracks).toHaveLength(2);
    expect(plan.tracks[1].openStart).toBe(true);
  });
});

describe("a bundle of tracks shares one formation", () => {
  it("is level across the tracks, with walls only on the outermost sides", () => {
    // Four tracks 4 m apart; the DEM's hump peaks under the first and falls off across the others.
    const lines = [0, 4, 8, 12].map((z) => along(0, 200, z));
    const plan = planEmbankments(lines, deps(ground));
    expect(plan.tracks).toHaveLength(4);
    const mid = Math.floor(plan.tracks[0].n / 2);
    const tops = plan.tracks.map((t) => t.top[mid]);
    for (const top of tops) expect(top).toBeCloseTo(tops[0], 1);
    const [south, , , north] = plan.tracks;
    // Left is +z for a line along +x: the north track's left and the south track's right are outside.
    expect(north.outerL[mid]).toBe(1);
    expect(north.outerR[mid]).toBe(0);
    expect(south.outerR[mid]).toBe(1);
    expect(south.outerL[mid]).toBe(0);
    for (const t of plan.tracks.slice(1, 3)) expect(t.outerL[mid] || t.outerR[mid]).toBe(0);
    // Inner tracks are drawn too (as high over the streets as the bundle).
    for (const t of plan.tracks) expect(drawn(t)).toBeGreaterThan(t.n / 2);
  });
});

describe("E2: the wall keeps off the street", () => {
  it("draws no wall where the street runs right beside the track, and counts it", () => {
    const plan = planEmbankments([along(0, 200, 0)], deps(hump(4, 3, 3), streetBand(4, 12)));
    const t = plan.tracks[0];
    const mid = Math.floor(t.n / 2);
    expect(t.wallL[mid]).toBe(0);
    expect(t.left[mid]).toBeCloseTo(edge, 6);
    expect(plan.rules.wallsOffStreets).toBeGreaterThan(0);
  });
});

describe("E2: the wall and the formation keep off any carriageway", () => {
  it("stops short of a dead-end street running at the embankment", () => {
    // A street along z (across the track's direction) from z = 12 out, at x 95–105: not a street
    // beside the track (no street level from it), but the wall must not stand over it.
    const plan = planEmbankments([along(0, 200, 0)], {
      groundAt: hump(4),
      streetAt: deadEnd,
      streetAlongAt: () => false,
    });
    const t = plan.tracks[0];
    for (let i = 0; i < t.n; i++) {
      const isAtStreet = t.x[i] >= 95 && t.x[i] <= 105;
      // Within the probe's 2 m step of the street's edge.
      if (isAtStreet && t.run[i]) expect(t.left[i]).toBeLessThanOrEqual(12 - e.kerbGap + 2);
    }
    // Away from it the wall stands at the ramp's foot.
    expect(t.left[2]).toBeGreaterThan(18);
  });
});

describe("E3: a street crossing the track breaks the embankment", () => {
  it("draws nothing over the crossing street and counts the break", () => {
    const plan = planEmbankments([along(0, 200, 0)], {
      groundAt: hump(4),
      streetAt: (x) => crossing(x),
      streetAlongAt: () => false,
    });
    const t = plan.tracks[0];
    for (let i = 0; i < t.n; i++) if (crossing(t.x[i])) expect(t.run[i]).toBe(0);
    expect(t.run[0]).toBe(1);
    expect(t.run[t.n - 1]).toBe(1);
    expect(plan.rules.streetGaps).toBe(2);
  });

  it("joins stretches across a tile seam (no end faces between the two lines)", () => {
    const plan = planEmbankments([along(0, 100, 0), along(100, 200, 0)], deps(hump(4)));
    expect(plan.tracks).toHaveLength(2);
    const [a, b] = plan.tracks;
    expect(a.openEnd).toBe(true);
    expect(b.openStart).toBe(true);
    expect(a.openStart || b.openEnd).toBe(false);
  });
});
