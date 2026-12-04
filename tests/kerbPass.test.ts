import { describe, expect, it } from "vitest";
import {
  ENOUGH_GAP,
  heldOf,
  isSidePassOffence,
  KERB_PASS_ASSUMPTIONS,
  kerbPass,
  sideGap,
  slowPassKmh,
  type KerbPassInput,
} from "../src/game/kerbPass";

/**
 * 左端の自転車の横を抜く判断（kerbPass.ts、設計 §3.3・§3.6）: 規則 1〜7 の順と境、境の揺れの幅、
 * 自車の違反の線（警察庁の目安の端で、法令の値ではない）が、値として保証されること。
 */
const base: KerbPassInput = {
  gapNow: 0.55,
  roomOwn: 0.56,
  roomAcross: 0.56,
  mayCross: false,
  isRiderYielding: false,
  isTurningLeftSoon: false,
};
const decide = (over: Partial<KerbPassInput>) => kerbPass({ ...base, ...over });
const kmhOf = (d: ReturnType<typeof kerbPass>) => (d.action === "pass" ? d.capMps * 3.6 : NaN);

describe("kerbPass: the rules in order", () => {
  it("1. stays behind a rider when it turns left within 30 m, whatever the room", () => {
    expect(decide({ isTurningLeftSoon: true, gapNow: 2 })).toEqual({ action: "follow", reason: "leftTurn" });
  });

  it("2. lets a rider 1 m or more from its line be (not the car in front)", () => {
    expect(decide({ gapNow: 1.0 })).toEqual({ action: "free" });
    expect(decide({ gapNow: 1.8 })).toEqual({ action: "free" });
    expect(decide({ gapNow: 0.99 }).action).toBe("pass");
  });

  it("3. moves right within its own side to 1 m and passes without a cap (対面 9 m のセダン)", () => {
    const d = decide({});
    expect(d.action).toBe("pass");
    if (d.action !== "pass") return;
    expect(d.shift).toBeCloseTo(0.45, 9);
    expect(d.capMps).toBe(Infinity);
    expect(d.crossesCentre).toBe(false);
    expect(d.gap).toBeGreaterThanOrEqual(ENOUGH_GAP.value - 1e-9);
  });

  it("3. decides on the shift: the room exactly what the gap needs is a full pass, in floats too", () => {
    for (const gapNow of [0.1, 0.3, 0.55, 0.7, 0.93]) {
      const d = decide({ gapNow, roomOwn: 1.0 - gapNow });
      expect(d.action === "pass" && d.capMps === Infinity, `gapNow ${gapNow}`).toBe(true);
    }
  });

  it("4. crosses the centre when it may and its own side is not enough (大型、対向なし)", () => {
    const d = decide({ gapNow: 0.2, roomOwn: 0.31, roomAcross: 1.2, mayCross: true });
    expect(d).toMatchObject({ action: "pass", capMps: Infinity, crossesCentre: true });
    if (d.action === "pass") expect(d.shift).toBeCloseTo(0.8, 9);
  });

  it("4. across but short of 1 m: passes across with the slower speed", () => {
    const d = decide({ gapNow: 0.1, roomOwn: 0.2, roomAcross: 0.6, mayCross: true });
    expect(d).toMatchObject({ action: "pass", crossesCentre: true });
    expect(kmhOf(d)).toBeCloseTo(24, 6);
  });

  it("4. does not cross for a full pass when its own side already makes 1 m", () => {
    const d = decide({ roomAcross: 2, mayCross: true });
    expect(d).toMatchObject({ action: "pass", crossesCentre: false, capMps: Infinity });
  });

  it("5. within its own side at 0.5–1 m: passes at 20–30 km/h (警察庁の目安の帯)", () => {
    expect(kmhOf(decide({ gapNow: 0.2, roomOwn: 0.3 }))).toBeCloseTo(20, 6);
    expect(kmhOf(decide({ gapNow: 0.25, roomOwn: 0.5 }))).toBeCloseTo(25, 6);
    expect(kmhOf(decide({ gapNow: 0.49, roomOwn: 0.5 }))).toBeCloseTo(29.8, 6);
    expect(decide({ gapNow: 0.2, roomOwn: 0.29 })).toEqual({ action: "follow", reason: "noRoom" });
  });

  it("5. the bus on a two-way 9 m street with the oncoming lane taken: 0.51 m at 20 km/h", () => {
    const d = decide({
      gapNow: 0.2,
      roomOwn: 0.31,
      roomAcross: 0.31,
      mayCross: false,
      crossBlock: "oncoming",
    });
    expect(d).toMatchObject({ action: "pass", crossesCentre: false });
    expect(kmhOf(d)).toBeCloseTo(20.2, 6);
  });

  it("6. passes a rider who has stopped at the edge to let it by at 10 km/h with 0.2 m", () => {
    const d = decide({ gapNow: 0.25, roomOwn: 0, isRiderYielding: true });
    expect(d).toMatchObject({ action: "pass", shift: 0 });
    expect(kmhOf(d)).toBeCloseTo(10, 9);
    expect(decide({ gapNow: 0.15, roomOwn: 0, isRiderYielding: true }).action).toBe("follow");
  });

  it("7. stays behind, and says why: oncoming, no はみ出し, or no room", () => {
    const narrow = { gapNow: -0.25, roomOwn: 0, roomAcross: 0 };
    expect(decide({ ...narrow, crossBlock: "oncoming" })).toEqual({ action: "follow", reason: "oncoming" });
    expect(decide({ ...narrow, crossBlock: "noOvertake" })).toEqual({
      action: "follow",
      reason: "noOvertake",
    });
    expect(decide(narrow)).toEqual({ action: "follow", reason: "noRoom" });
  });
});

describe("kerbPass: the hysteresis while a pass is held", () => {
  it("after free or an uncapped pass, holds the uncapped pass down to 0.9 m", () => {
    expect(decide({ gapNow: 0.95, roomOwn: 0 }).action).toBe("pass");
    expect(decide({ gapNow: 0.95, roomOwn: 0, held: "full" })).toEqual({ action: "free" });
    const d = decide({ gapNow: 0.6, roomOwn: 0.32, held: "full" });
    expect(d).toMatchObject({ action: "pass", capMps: Infinity });
    expect(decide({ gapNow: 0.6, roomOwn: 0.28, held: "full" })).toMatchObject({ action: "pass" });
    expect(kmhOf(decide({ gapNow: 0.6, roomOwn: 0.28, held: "full" }))).toBeCloseTo(27.6, 6);
  });

  it("never holds a capped pass up to an uncapped one: 0.9 m with a cap stays capped (review)", () => {
    const first = decide({ gapNow: 0.46, roomOwn: 0.44 });
    expect(kmhOf(first)).toBeCloseTo(28, 6);
    const again = decide({ gapNow: 0.46, roomOwn: 0.44, held: heldOf(first) });
    expect(heldOf(first)).toBe("capped");
    expect(kmhOf(again)).toBeCloseTo(28, 6);
  });

  it("after any pass, holds the slower pass down to 0.4 m, and not after a follow", () => {
    expect(decide({ gapNow: 0.45, roomOwn: 0 }).action).toBe("follow");
    expect(kmhOf(decide({ gapNow: 0.45, roomOwn: 0, held: "capped" }))).toBeCloseTo(20, 6);
    expect(kmhOf(decide({ gapNow: 0.45, roomOwn: 0, held: "full" }))).toBeCloseTo(20, 6);
    expect(decide({ gapNow: 0.45, roomOwn: 0, held: null }).action).toBe("follow");
    expect(decide({ gapNow: 0.39, roomOwn: 0, held: "capped" }).action).toBe("follow");
  });

  it("says how a decision holds the next: full, capped or none", () => {
    expect(heldOf({ action: "free" })).toBe("full");
    expect(heldOf(decide({}))).toBe("full");
    expect(heldOf(decide({ gapNow: 0.2, roomOwn: 0.3 }))).toBe("capped");
    expect(heldOf({ action: "follow", reason: "noRoom" })).toBeNull();
    // A yield pass (rule 6, 10 km/h at 0.45 m) holds nothing: else the next look makes it 20 km/h.
    const yieldPass = decide({ gapNow: 0.45, roomOwn: 0, isRiderYielding: true });
    expect(yieldPass).toMatchObject({ action: "pass", isYield: true });
    expect(heldOf(yieldPass)).toBeNull();
    expect(
      kmhOf(decide({ gapNow: 0.45, roomOwn: 0, isRiderYielding: true, held: heldOf(yieldPass) })),
    ).toBeCloseTo(10, 6);
    expect(heldOf(null)).toBeNull();
  });

  it("still aims the shift at 1 m when held", () => {
    const d = decide({ gapNow: 0.6, roomOwn: 1, held: "full" });
    expect(d).toMatchObject({ action: "pass", capMps: Infinity });
    if (d.action === "pass") expect(d.shift).toBeCloseTo(0.4, 9);
  });
});

describe("the gap and the speed band", () => {
  it("measures the gap between the bodies from the centres' distance across", () => {
    expect(sideGap(1.77, 0.92)).toBeCloseTo(0.55, 9);
    expect(sideGap(-1.77, 0.92, 0.3)).toBeCloseTo(0.55, 9);
  });

  it("is 20 km/h at 0.5 m, 30 just short of 1 m, none from 1 m, and never under 20", () => {
    expect(slowPassKmh(0.5)).toBeCloseTo(20, 9);
    expect(slowPassKmh(0.999)).toBeCloseTo(29.98, 9);
    expect(slowPassKmh(1.0)).toBe(Infinity);
    expect(slowPassKmh(0.3)).toBe(20);
  });
});

describe("isSidePassOffence (第18条第3項 in the game, PR L1)", () => {
  it("is passing with under 1 m between the bodies faster than 30 km/h (警察庁の目安の端)", () => {
    expect(isSidePassOffence(0.99, 30.01)).toBe(true);
    expect(isSidePassOffence(0.2, 50)).toBe(true);
    expect(isSidePassOffence(0.99, 30)).toBe(false);
    expect(isSidePassOffence(1.0, 60)).toBe(false);
    expect(isSidePassOffence(0.5, 20)).toBe(false);
  });

  it("draws the line exactly at 1 m and 30 km/h, through the rounding of units", () => {
    expect(isSidePassOffence(1.0, 50)).toBe(false);
    expect(isSidePassOffence(0.4 + 0.6, 50)).toBe(false);
    expect(isSidePassOffence(0.5, 30)).toBe(false);
    expect(isSidePassOffence(0.5, (30 / 3.6) * 3.6)).toBe(false);
    expect(isSidePassOffence(0.999, 30.01)).toBe(true);
  });

  it("never calls a pass the rules allow an offence", () => {
    for (let gapNow = -0.5; gapNow <= 1.2; gapNow += 0.05) {
      for (const roomOwn of [0, 0.2, 0.45, 0.6]) {
        const d = decide({ gapNow, roomOwn });
        if (d.action !== "pass") continue;
        expect(isSidePassOffence(d.gap, d.capMps * 3.6 - 1e-9), `gap ${gapNow} room ${roomOwn}`).toBe(false);
      }
    }
  });
});

describe("the values that are no law", () => {
  it("say of every one that it is unverified, and why", () => {
    for (const [name, entry] of Object.entries(KERB_PASS_ASSUMPTIONS)) {
      expect(entry.verified, name).toBe(false);
      expect(entry.reason.length, name).toBeGreaterThan(10);
    }
  });

  it("say of the police guideline's figures that they are not the law's", () => {
    for (const name of ["ENOUGH_GAP", "SLOW_PASS_KMH", "SIDE_PASS_OFFENCE", "AUTOPILOT_SLOW_PASS_KMH"]) {
      expect(KERB_PASS_ASSUMPTIONS[name].reason, name).toContain("法令の値ではない");
    }
  });
});
