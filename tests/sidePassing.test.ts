import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isSidePassOffence } from "../src/game/kerbPass";
import {
  recordedFigures,
  roadwayRiders,
  SIDE_PASS_ASSUMPTIONS,
  SidePassWatch,
  type SidePassCrossing,
} from "../src/game/sidePassing";
import type { RiderView } from "../src/world/bicycles";

/**
 * 自車の歩行者等側方安全通過義務違反（第18条第3項、PR L1、src/game/sidePassing.ts）。真っ直ぐな道（+z
 * へ進む、yaw 0。+x が左）で、自車（半幅 0.92 m）と車道の自転車（半幅 0.3 m）を 60 Hz で動かし、
 * 1 フレームずつ SidePassWatch に渡す。保証すること:
 * - 自車の中心が同じ向きの自転車の中心を後ろから越えたフレームで、間隔 1.0 m 未満・30 km/h 超なら違反。
 *   ちょうど 1.0 m・ちょうど 30 km/h は違反でない（警察庁の目安の端を取ったゲームの閾値、法令の値ではない）。
 * - 逆向きの自転車・自転車の左側の通過・高さの違う自転車・跳び（置き直し）・見ていない間は数えない。
 * - 同じ自転車は 30 s に 1 回。別の自転車はすぐ数える。
 * - 自転車の側が寄って詰まった通過（走っている自車へ・止まっている自車へ・譲った後の戻り）は数えない。
 *   寄りが無くても 1.0 m 未満だった通過と、窓より前に寄っていた自転車の通過は数える。
 */

const CAR_HALF_WIDTH = 0.92;
const RIDER_HALF = 0.3;
const HZ = 60;
/** The rider's x for a gap between the bodies (m), the car on x = 0 (the rider on its left). */
const xFor = (gap: number) => CAR_HALF_WIDTH + RIDER_HALF + gap;
const mps = (kmh: number) => kmh / 3.6;

type Frame = {
  carZ: number;
  carKmh: number;
  carX?: number;
  carY?: number;
  /** speed: m/s (15 km/h when absent). */
  riders: Array<{
    id?: number;
    x: number;
    z: number;
    y?: number;
    yaw?: number;
    speed?: number;
    kerbward?: number;
  }>;
};

/** Runs `seconds` at 60 Hz; `script` returns the frame at t (null: the watch is not called then). */
function run(script: (t: number) => Frame | null, seconds: number, watch = new SidePassWatch()) {
  const crossings: Array<SidePassCrossing & { t: number }> = [];
  for (let i = 0; i <= seconds * HZ; i++) {
    const t = i / HZ;
    const f = script(t);
    if (!f) continue;
    const car = {
      x: f.carX ?? 0,
      y: f.carY ?? 0,
      z: f.carZ,
      yaw: 0,
      kmh: f.carKmh,
      halfWidth: CAR_HALF_WIDTH,
    };
    const riders = f.riders.map((r, k) => ({
      id: r.id ?? k + 1,
      x: r.x,
      y: r.y ?? 0,
      z: r.z,
      yaw: r.yaw ?? 0,
      speed: r.speed ?? mps(15),
      halfWidth: RIDER_HALF,
      kerbward: r.kerbward ?? 0,
    }));
    for (const c of watch.update(t, car, riders)) crossings.push({ ...c, t });
  }
  return crossings;
}

/** A car at `kmh` from `carZ0`, past a rider at 15 km/h from 20 m ahead, `gap` m apart across. */
const steadyPass = (gap: number, kmh: number, over: Partial<Frame["riders"][number]> = {}) =>
  run(
    (t) => ({
      carZ: mps(kmh) * t,
      carKmh: kmh,
      riders: [{ x: xFor(gap), z: 20 + mps(15) * t, ...over }],
    }),
    20,
  );

describe("the moment and the line (design §3.6)", () => {
  it("counts a pass under 1.0 m above 30 km/h once, on the frame the car's centre goes past the rider's", () => {
    const crossings = steadyPass(0.5, 40);
    expect(crossings).toHaveLength(1);
    const [c] = crossings;
    expect(c.outcome).toBe("offence");
    expect(c.gapM).toBeCloseTo(0.5, 6);
    expect(c.kmh).toBe(40);
    // 20 m at 40 − 15 km/h closing: the car's centre reaches the rider's at 2.88 s.
    expect(c.t).toBeCloseTo(20 / mps(25), 1);
  });

  it("does not count exactly 1.0 m, nor exactly 30 km/h, nor a slow or a wide pass", () => {
    expect(steadyPass(1.0, 50).map((c) => c.outcome)).toEqual(["clear"]);
    expect(steadyPass(0.5, 30).map((c) => c.outcome)).toEqual(["clear"]);
    expect(steadyPass(0.2, 25).map((c) => c.outcome)).toEqual(["clear"]);
    expect(steadyPass(1.4, 60).map((c) => c.outcome)).toEqual(["clear"]);
    expect(steadyPass(0.999, 30.5).map((c) => c.outcome)).toEqual(["offence"]);
  });

  it("measures the gap across the car's heading, not the rider's (B1's review)", () => {
    // The rider turned 30° in toward the car: across its own heading the centres are 1.86 × cos 30°
    // ≈ 1.61 m apart (0.39 m gap); across the car's they are 1.86 m (0.64 m).
    const yaw = -Math.PI / 6;
    const crossings = steadyPass(0.64, 45, { yaw });
    expect(crossings).toHaveLength(1);
    expect(crossings[0].gapM).toBeCloseTo(0.64, 6);
  });

  it("leaves out a rider coming the other way, and one crossing the car's way", () => {
    const oncoming = run(
      (t) => ({
        carZ: mps(40) * t,
        carKmh: 40,
        riders: [{ x: xFor(0.3), z: 40 - mps(15) * t, yaw: Math.PI }],
      }),
      10,
    );
    expect(oncoming).toEqual([]);
    // 50° off the car's way: past SIDE_PASS_SAME_WAY (dot 0.64 < 0.7).
    const across = steadyPass(0.3, 45, { yaw: (50 * Math.PI) / 180 });
    expect(across).toEqual([]);
  });

  it("leaves out the car going by on the rider's left (第18条第3項 is the right side)", () => {
    const crossings = run(
      (t) => ({ carZ: mps(40) * t, carKmh: 40, riders: [{ x: -xFor(0.4), z: 20 + mps(15) * t }] }),
      10,
    );
    expect(crossings.map((c) => c.outcome)).toEqual(["leftSide"]);
  });

  it("leaves out a rider on another level (the street under a deck)", () => {
    const crossings = steadyPass(0.2, 50, { y: -6 });
    expect(crossings).toEqual([]);
  });

  it("does not take a teleport over a rider, nor a pass it did not see, for a crossing", () => {
    // The car put 12 m on in one frame, from 6 m behind the rider's centre to 6 m past it.
    const teleported = run(
      (t) => ({
        carZ: t < 1 ? 14 : 26,
        carKmh: 45,
        riders: [{ x: xFor(0.3), z: 20 }],
      }),
      2,
    );
    expect(teleported).toEqual([]);
    // The rider put back 12 m behind (the traffic re-anchoring it), from 6 m ahead of the car's centre.
    const putBack = run(
      (t) => ({
        carZ: 14 + mps(5) * t,
        carKmh: 45,
        riders: [{ x: xFor(0.3), z: t < 1 ? 26 : 14 }],
      }),
      2,
    );
    expect(putBack).toEqual([]);
    // Not called for 0.7 s (out of the car, frozen) while it went by: 8.75 m, no jump, but not seen.
    const unseen = run((t) => {
      const isOut = t > 1 && t < 1.7;
      if (isOut) return null;
      return { carZ: mps(45) * t, carKmh: 45, riders: [{ x: xFor(0.3), z: 15.5 - mps(15) + mps(15) * t }] };
    }, 4);
    expect(unseen).toEqual([]);
  });
});

describe("a rider standing is not 「進行している」 (the L1 review's decision, a change from design §3.6)", () => {
  /** A car at 45 km/h past a rider standing still at z 20 with `speed` reported, 0.4 m off. */
  const pastStanding = (speed: number) =>
    run((t) => ({ carZ: mps(45) * t, carKmh: 45, riders: [{ x: xFor(0.4), z: 20, speed }] }), 4);

  it("does not count a pass beside a rider under 0.3 m/s (at a light, or yielding at the edge, 第27条第2項)", () => {
    expect(pastStanding(0).map((c) => c.outcome)).toEqual(["standing"]);
    expect(pastStanding(0.29).map((c) => c.outcome)).toEqual(["standing"]);
  });

  it("counts the same pass beside a rider at 0.3 m/s or more", () => {
    expect(pastStanding(0.3).map((c) => c.outcome)).toEqual(["offence"]);
  });
});

describe("once a rider at most every 30 s", () => {
  /**
   * Past rider 1 at 40 km/h, stands (at least `standS`) until it is 15 m ahead again and goes past it
   * again, `laps` passes in all; returns the crossings.
   */
  const backAndForth = (laps: number, standS: number) => {
    let carZ = 0;
    let riderZ = 20;
    let isStanding = false;
    let standUntil = 0;
    let passes = 0;
    return run((t) => {
      riderZ += mps(15) / HZ;
      const ahead = riderZ - carZ;
      // Stands after each pass but the last, so `laps` passes in all.
      if (!isStanding && ahead < -3 && passes < laps - 1) {
        isStanding = true;
        standUntil = t + standS;
        passes++;
      }
      if (isStanding && t >= standUntil && ahead > 15) isStanding = false;
      const kmh = isStanding ? 0 : 40;
      carZ += mps(kmh) / HZ;
      return { carZ, carKmh: kmh, riders: [{ x: xFor(0.4), z: riderZ }] };
    }, 200);
  };

  it("books the first pass, not a second within 30 s, and again once 30 s have gone", () => {
    const quick = backAndForth(2, 0);
    expect(quick.map((c) => c.outcome)).toEqual(["offence", "repeat"]);
    expect(quick[1].t - quick[0].t).toBeLessThan(30);
    const slow = backAndForth(2, 35);
    expect(slow.map((c) => c.outcome)).toEqual(["offence", "offence"]);
    expect(slow[1].t - slow[0].t).toBeGreaterThanOrEqual(30);
  });

  it("books another rider passed within the 30 s", () => {
    const crossings = run(
      (t) => ({
        carZ: mps(45) * t,
        carKmh: 45,
        riders: [
          { id: 1, x: xFor(0.4), z: 20 + mps(15) * t },
          { id: 2, x: xFor(0.4), z: 60 + mps(15) * t },
        ],
      }),
      20,
    );
    expect(crossings.map((c) => [c.riderId, c.outcome])).toEqual([
      [1, "offence"],
      [2, "offence"],
    ]);
  });
});

describe("a pass the rider closed itself is not counted (A1 and B1 handovers)", () => {
  /**
   * A car at 45 km/h past a rider at 15 km/h from 30 m ahead (crossing at 3.6 s); the rider rides on
   * its line `lineGap` m from the car and moves `step` m right (toward the car) at 0.5 m/s from
   * `stepAt` s.
   */
  const closedBy = (lineGap: number, step: number, stepAt: number) =>
    run((t) => {
      const kerbward = -Math.min(step, Math.max(0, (t - stepAt) * 0.5));
      return {
        carZ: mps(45) * t,
        carKmh: 45,
        riders: [{ x: xFor(lineGap) + kerbward, z: 30 + mps(15) * t, kerbward }],
      };
    }, 10);

  it("does not count a rider that moved 0.8 m out toward the moving car in the last seconds", () => {
    const crossings = closedBy(1.2, 0.8, 1.5);
    expect(crossings).toHaveLength(1);
    const [c] = crossings;
    expect(c.gapM).toBeCloseTo(0.4, 6);
    expect(isSidePassOffence(c.gapM, c.kmh)).toBe(true);
    expect(c.shiftM).toBeCloseTo(0.8, 6);
    expect(c.outcome).toBe("excused");
  });

  it("counts the same gap with no move, and a move that still leaves it under 1.0 m", () => {
    expect(closedBy(0.4, 0, 0).map((c) => c.outcome)).toEqual(["offence"]);
    // 0.7 m on its line, 0.3 m out: 0.4 m, and 0.7 m had it kept its line: still an offence.
    expect(closedBy(0.7, 0.3, 2).map((c) => c.outcome)).toEqual(["offence"]);
  });

  it("does not count a rider that moved out in the last 3 s before a fast car, though it was 25 m or more back then", () => {
    // 60 km/h on a 15 km/h rider closes 25 m in 2 s; the rider moves 0.8 m out from 2.9 s to 1.3 s
    // before the crossing (4.8 s in, from 60 m behind).
    const crossing = 60 / mps(45);
    const crossings = run((t) => {
      const kerbward = -Math.min(0.8, Math.max(0, (t - (crossing - 2.9)) * 0.5));
      return {
        carZ: mps(60) * t,
        carKmh: 60,
        riders: [{ x: xFor(1.2) + kerbward, z: 60 + mps(15) * t, kerbward }],
      };
    }, 8);
    expect(crossings).toHaveLength(1);
    expect(crossings[0].t).toBeCloseTo(crossing, 1);
    expect(crossings[0].outcome).toBe("excused");
  });

  it("counts a rider that moved out beside the standing car more than 10 s before the car went by", () => {
    // Both stand at a light, the car 8 m behind; the rider is 0.8 m out by 1.6 s, rides on at 12 s,
    // and the car pulls away then and is past it at about 15 s (13 s after the move) above 30 km/h.
    const crossings = run((t) => {
      const kerbward = -Math.min(0.8, t * 0.5);
      const u = Math.max(0, t - 12);
      return {
        carZ: 1.5 * u * u,
        carKmh: 3 * u * 3.6,
        riders: [{ x: xFor(1.2) + kerbward, z: 8 + 2 * u, speed: u > 0 ? 2 : 0, kerbward }],
      };
    }, 20);
    expect(crossings).toHaveLength(1);
    expect(crossings[0].kmh).toBeGreaterThan(30);
    expect(crossings[0].outcome).toBe("offence");
  });

  it("keeps what the rider did before a pause: a standing car paused 1 s, then past it, is still excused", () => {
    // The standing-car case below with no look from 2.5 s to 3.5 s (a pause, a replay): the car's
    // last place goes, the rider's move at 0–1.6 s stays.
    const crossings = run((t) => {
      const isPaused = t > 2.5 && t < 3.5;
      if (isPaused) return null;
      const kerbward = -Math.min(0.8, t * 0.5);
      const u = Math.max(0, t - 4);
      return {
        carZ: 1.5 * u * u,
        carKmh: 3 * u * 3.6,
        riders: [{ x: xFor(1.2) + kerbward, z: 8 + 2 * t, speed: 2, kerbward }],
      };
    }, 10);
    expect(crossings).toHaveLength(1);
    expect(crossings[0].outcome).toBe("excused");
  });

  it("counts a rider that moved out while the car was still ahead of it (not toward a car coming by)", () => {
    // The car 6 m ahead at 2 m/s; the rider at 4 m/s moves 0.8 m out in its first 1.6 s, goes by the
    // car on its left at 3 s; the car pulls away at 4 s (5 m/s²) and is past it at 5.4 s above 30 km/h.
    const crossings = run((t) => {
      const kerbward = -Math.min(0.8, t * 0.5);
      const u = Math.max(0, t - 4);
      const carZ = 6 + 2 * Math.min(t, 4) + 2 * u + 2.5 * u * u;
      return {
        carZ,
        carKmh: (2 + 5 * u) * 3.6,
        riders: [{ x: xFor(1.2) + kerbward, z: 4 * t, speed: 4, kerbward }],
      };
    }, 8);
    expect(crossings).toHaveLength(1);
    expect(crossings[0].kmh).toBeGreaterThan(30);
    expect(crossings[0].outcome).toBe("offence");
  });

  it("counts a rider that moved out long before the car came near (the driver saw where it was)", () => {
    // Out 0.8 m by 1.6 s; the car 70 m behind then, at 45 km/h, passes at 10.1 s (8.5 s later).
    const crossings = run((t) => {
      const kerbward = -Math.min(0.8, t * 0.5);
      return {
        carZ: mps(45) * t,
        carKmh: 45,
        riders: [{ x: xFor(1.2) + kerbward, z: 84 + mps(15) * t, kerbward }],
      };
    }, 15);
    expect(crossings).toHaveLength(1);
    expect(crossings[0].t).toBeGreaterThan(8.5);
    expect(crossings[0].outcome).toBe("offence");
  });

  it("does not count a rider that moved out beside the standing car, the car then going by at speed", () => {
    // The car stands 8 m behind (centres) for 4 s; the rider, riding on at 2 m/s, moves 0.8 m out in
    // the first 1.6 s (B1 lets it: a standing car is not counted behind it). The car then pulls away
    // at 3 m/s² and is past it at 8 s at 43 km/h: 6.4 s after the move, beyond any few-second look.
    const crossings = run((t) => {
      const kerbward = -Math.min(0.8, t * 0.5);
      const u = Math.max(0, t - 4);
      return {
        carZ: 1.5 * u * u,
        carKmh: 3 * u * 3.6,
        riders: [{ x: xFor(1.2) + kerbward, z: 8 + 2 * t, speed: 2, kerbward }],
      };
    }, 10);
    expect(crossings).toHaveLength(1);
    const [c] = crossings;
    expect(c.kmh).toBeGreaterThan(30);
    expect(c.gapM).toBeCloseTo(0.4, 6);
    expect(c.windowS).toBeGreaterThan(6);
    expect(c.outcome).toBe("excused");
  });

  it("does not count a rider coming back out after yielding (in 0.6 m, out again) as the car goes by", () => {
    // The car stands 8 m behind; the rider pulls in 0.6 m (0–1.2 s), stands, comes back out (3–4.2 s)
    // and rides on at 2 m/s; the car pulls away at 4.5 s and is past it with 0.5 m, above 30 km/h.
    const crossings = run((t) => {
      const kerbward = Math.min(0.6, t * 0.5) - Math.min(0.6, Math.max(0, (t - 3) * 0.5));
      const u = Math.max(0, t - 4.5);
      return {
        carZ: 1.5 * u * u,
        carKmh: 3 * u * 3.6,
        riders: [
          { x: xFor(0.5) + kerbward, z: 8 + 2 * Math.max(0, t - 4.2), speed: t > 4.2 ? 2 : 0, kerbward },
        ],
      };
    }, 12);
    expect(crossings).toHaveLength(1);
    const [c] = crossings;
    expect(c.kmh).toBeGreaterThan(30);
    expect(c.gapM).toBeCloseTo(0.5, 6);
    expect(c.shiftM).toBeCloseTo(0.6, 6);
    expect(c.outcome).toBe("excused");
  });
});

describe("what the watch is fed (main.ts)", () => {
  it("reads only Bicycles.list(), the roadway riders: a pavement cyclist is a pedestrian (第18条第3項 leaves it out)", () => {
    // Bicycles holds only the riders it adopted into the traffic on the carriageway (bicycles.ts);
    // the pavement cyclists are pedestrians.ts's people (P1). main.ts gives the watch that list alone.
    const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
    expect(main.split("sidePass.update(").length - 1).toBe(1);
    expect(main).toContain("sidePass.update(now / 1000, car, roadwayRiders(riders.list()))");
    expect(main).toMatch(/const watchSidePassing = \(now: number, riders: Bicycles\)/);
    expect(main).toMatch(/if \(isDriving && bicycles\) watchSidePassing\(now, bicycles\);/);
  });

  it("maps a rider's view to the watch's: its place, heading and its own move off its line", () => {
    const view = { id: 7, x: 1, y: 2, z: 3, yaw: 0.5, speed: 4.1, extraLeft: -0.4 } as RiderView;
    expect(roadwayRiders([view])).toEqual([
      { id: 7, x: 1, y: 2, z: 3, yaw: 0.5, speed: 4.1, halfWidth: 0.3, kerbward: -0.4 },
    ]);
  });

  it("records the gap cut down to cm (never below 0) and the speed rounded up to 0.1 km/h: never on the line", () => {
    expect(recordedFigures({ gapM: 0.996, kmh: 30.04 })).toEqual({ gapM: 0.99, kmh: 30.1 });
    expect(recordedFigures({ gapM: -0.12, kmh: 44.66 })).toEqual({ gapM: 0, kmh: 44.7 });
    expect(recordedFigures({ gapM: 0.45, kmh: 45 })).toEqual({ gapM: 0.45, kmh: 45 });
    // Within isSidePassOffence's allowance (not an offence): not recorded as above the line.
    expect(isSidePassOffence(0.5, 30.0000005)).toBe(false);
    expect(recordedFigures({ gapM: 0.5, kmh: 30.0000005 })).toEqual({ gapM: 0.5, kmh: 30 });
  });

  it("says of every value it assumed that it is not a figure of the law, and why", () => {
    for (const [name, a] of Object.entries(SIDE_PASS_ASSUMPTIONS)) {
      expect(a.verified, name).toBe(false);
      expect(a.reason.length, name).toBeGreaterThan(20);
    }
  });
});
