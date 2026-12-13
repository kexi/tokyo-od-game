import type { Assumption } from "../expressway/assumptions";

/**
 * 左端の自転車の横を抜く: how a car behind a bicycle riding at the left edge of the carriageway
 * (第17条第4項・第18条第1項: 軽車両 keep to the 左側端) gets by it — as it is, moving right within
 * its own side, slower, or across the centre — or stays behind it. Pure functions shared by the
 * self-driving car (autoDriver.ts, PR A1), the traffic AI (traffic-ai.ts, PR T1) and the check on
 * the player's own passing (PR L1). The design is .qa/realism-design/bicycles-strollers.md §3.3,
 * §3.6 and §3.7; knowledge/autopilot-recovery.md「左端の自転車の横を抜く」keeps what was decided.
 *
 * 第18条第3項 (e-Gov, 2026-12-04; in force since 2026-04-01): 「車両（特定小型原動機付自転車等を
 * 除く。）は、当該車両と同一の方向に進行している特定小型原動機付自転車等（歩道又は自転車道を通行して
 * いるものを除く。）の右側を通過する場合（当該特定小型原動機付自転車等を追い越す場合を除く。）に
 * おいて、当該車両と当該特定小型原動機付自転車等との間に十分な間隔がないときは、当該特定小型原動機付
 * 自転車等との間隔に応じた安全な速度で進行しなければならない。」The article fixes no figure: the
 * 1 m and the 20–30 km/h below are the National Police Agency's guideline (「少なくとも１メートル程度
 * 間隔を空けることが安全」「１メートル程度の間隔を確保できない場合には、時速20キロメートルから30
 * キロメートル程度」, 「あくまで目安」), NOT values of the law; every such value here is an
 * Assumption (`verified: false`, with why). Why the rules still move the car right and not only
 * slow it: on a two-way 9 m street a saloon in its lane is 0.55 m from a rider at the edge, so
 * slowing alone would hold the traffic at 20 km/h beside every bicycle (design §1.4).
 */

/** Half a 普通自転車's width (m): 施行規則 第9条の2の2, 幅 60 cm 以下 (the model is 0.556–0.580 m). */
export const RIDER_HALF_WIDTH = 0.3;

/** Gap between the bodies (m) taken as 十分な間隔: passing with this much needs no slower speed. */
export const ENOUGH_GAP: Assumption<number> = {
  value: 1.0,
  verified: false,
  reason:
    "法令の値ではない。第18条第3項は「十分な間隔」とだけ書く。警察庁の目安「少なくとも１メートル程度間隔を空けることが安全です」（警察庁 bicycle/202603.pdf・FAQ、設計の調査担当が確認。注記は「あくまで目安」）",
};

/** The band of the slower speed (km/h) for gaps from SLOW_LEAST_GAP up to ENOUGH_GAP. */
export const SLOW_PASS_KMH: Assumption<readonly [number, number]> = {
  value: [20, 30],
  verified: false,
  reason:
    "法令の値ではない。警察庁の目安「１メートル程度の間隔を確保できない場合には、時速20キロメートルから30キロメートル程度で運転しましょう」。間隔 0.5 m で 20、1 m の手前で 30 へ直線に置いたのはゲームの仮定",
};

/** Narrowest gap (m) a car passes a moving rider at, at the band's slowest. */
export const SLOW_LEAST_GAP: Assumption<number> = {
  value: 0.5,
  verified: false,
  reason:
    "仮定。警察庁の目安は 1 m 未満の下限を言わない。0.5 m より狭いと 20 km/h でも抜かずに後ろに付く。幅 9 m の対面の道の大型車が自分の側の中で寄って 0.51 m（設計 §1.4）",
};

/** Hysteresis (m): a pass decided at ENOUGH_GAP / SLOW_LEAST_GAP holds down to this much less. */
export const GAP_HOLD: Assumption<number> = {
  value: 0.1,
  verified: false,
  reason: "仮定。自転車の横の揺れと地理院の幅員の粗さで、境の上で判断が毎フレーム替わらないための幅",
};

/** A rider stopped at the edge to let the car by (第27条第2項): least gap (m) and speed (km/h). */
export const YIELD_PASS: Assumption<{ gapM: number; kmh: number }> = {
  value: { gapM: 0.2, kmh: 10 },
  verified: false,
  reason:
    "仮定。第27条第2項で端に寄って止まった自転車の横は、0.2 m 空けば 10 km/h で通る。警察庁の目安の外（1 m も 20 km/h も取れない細い道の逃げ道）",
};

/** No pass when the car turns left within this many metres (the 巻き込み of a rider). */
export const LEFT_TURN_NO_PASS_M: Assumption<number> = {
  value: 30,
  verified: false,
  reason:
    "仮定。左折で自転車を巻き込まないよう、30 m 以内に左折するなら抜かずに後ろに付く（第34条第1項の左折の寄りの手前）",
};

/** How fast (m/s) the car moves right for a pass, and back. */
export const SHIFT_RATE: Assumption<number> = {
  value: 0.8,
  verified: false,
  reason: "仮定。車線の中の寄せ 0.45 m を約 0.6 s で。自動運転の車線の線の追従（0.8 m/s 以上）と同じ桁",
};

/** A decision taken beside the rider holds until the car's rear is this far past its front (m). */
export const LATCH_PAST_M: Assumption<number> = {
  value: 3,
  verified: false,
  reason: "仮定。並んでいる間に決め直すと横の自転車へ寄っていくので、後端が自転車の前端を 3 m 過ぎるまで保つ",
};

/** The self-driving car's top speed (km/h) beside a rider with less than ENOUGH_GAP. */
export const AUTOPILOT_SLOW_PASS_KMH: Assumption<number> = {
  value: 20,
  verified: false,
  reason:
    "法令の値ではない。警察庁の目安の帯（20〜30 km/h）の下の端。自車の違反の線（SIDE_PASS_OFFENCE の 30 km/h）に対して余裕を持たせた",
};

/**
 * How much faster (m/s) than the rider the self-driving car's capped speed must be for it to pass;
 * else it stays behind (a 21 km/h rider with a 20 km/h cap would have the car alongside for good).
 */
export const AUTOPILOT_OVERTAKE_MARGIN: Assumption<number> = {
  value: 1,
  verified: false,
  reason:
    "仮定。上限（20 km/h）が自転車より 1 m/s（3.6 km/h）以上速くなければ横に並ばず後ろに付く。14.6 km/h のママチャリなら約 5.4 km/h 速く、横を約 7 秒で過ぎる",
};

/**
 * What the self-driving car takes off the gap it measures before weighing it (m): its own allowance
 * for where pure pursuit puts the body, so a pass decided at ENOUGH_GAP is that wide when beside.
 */
export const AUTOPILOT_GAP_MARGIN: Assumption<number> = {
  value: 0.1,
  verified: false,
  reason:
    "仮定。車体の半幅は 0.92 m ちょうど（carBody.ts）で、線の追従の誤差がそのまま間隔の誤差になる。幅 9 m の対面の道で 1.1 m を狙っても寄せは 0.55 m（車線の右の線の 0.15 m 手前まで 0.56 m）に収まる",
};

/** How close (m) the self-driving car keeps its body to its own lane's right line when moving right. */
export const AUTOPILOT_LANE_LINE_KEEP: Assumption<number> = {
  value: 0.15,
  verified: false,
  reason: "仮定。自動運転は車線の中だけで寄る（進路変更にしない）。線の上に車体を載せない余り",
};

/**
 * The player's 歩行者等側方安全通過義務違反 (第18条第3項) in the game: passing a rider with the
 * bodies under `gapM` apart faster than `kmh`. The game's line, at the far ends of the police
 * guideline (1 m, 30 km/h) so that nothing inside the guideline counts.
 */
export const SIDE_PASS_OFFENCE: Assumption<{ gapM: number; kmh: number }> = {
  value: { gapM: 1.0, kmh: 30 },
  verified: false,
  reason:
    "法令の値ではない（ゲームの閾値）。第18条第3項に数値は無く、警察庁の目安（1 m 程度、取れなければ 20〜30 km/h 程度）の上の端を取った。目安の内側を違反にしないため",
};

/** All entries, for the test that each says it is unverified and why. */
export const KERB_PASS_ASSUMPTIONS: Readonly<Record<string, Assumption<unknown>>> = {
  ENOUGH_GAP,
  SLOW_PASS_KMH,
  SLOW_LEAST_GAP,
  GAP_HOLD,
  YIELD_PASS,
  LEFT_TURN_NO_PASS_M,
  SHIFT_RATE,
  LATCH_PAST_M,
  AUTOPILOT_SLOW_PASS_KMH,
  AUTOPILOT_OVERTAKE_MARGIN,
  AUTOPILOT_GAP_MARGIN,
  AUTOPILOT_LANE_LINE_KEEP,
  SIDE_PASS_OFFENCE,
};

/** How a rider was last let be, for the hysteresis (KerbPassInput.held, heldOf). */
export type Held = "full" | "capped" | null;

export type KerbPassInput = {
  /** Gap between the bodies (m, negative: overlapping) if the car stayed on its line beside the rider. */
  gapNow: number;
  /**
   * How far (m) the car may move right within its own side: two-way, to 0.1 m short of the centre
   * line; one-way, to 0.3 m short of the right edge; the self-driving car, to its lane's right line
   * (AUTOPILOT_LANE_LINE_KEEP).
   */
  roomOwn: number;
  /** How far (m) it may move right across the centre; roomOwn where it may not cross. */
  roomAcross: number;
  /**
   * May cross the centre (第17条第5項第4号): two-way, no はみ出し禁止, left side under 6 m, nothing
   * oncoming. Always false for the self-driving car (it keeps to its lane).
   */
  mayCross: boolean;
  /** Why it may not cross, for the follow's reason (null or absent: there is no room). */
  crossBlock?: "oncoming" | "noOvertake" | null;
  /** The rider has stopped at the edge to let the car by (第27条第2項). */
  isRiderYielding: boolean;
  /** The car turns left within LEFT_TURN_NO_PASS_M (it stays behind: no 巻き込み). */
  isTurningLeftSoon: boolean;
  /**
   * How the last decision on this rider let it be (heldOf): "full" (free, or a pass without a cap)
   * holds ENOUGH_GAP down GAP_HOLD; any pass ("full" or "capped") holds SLOW_LEAST_GAP down
   * GAP_HOLD. Why not hold ENOUGH_GAP after a capped pass: a 0.9 m gap with a 28 km/h cap would turn
   * into one without a cap the next look, and 0.9 m would be the real entry (review, 2026-12-04).
   */
  held?: Held;
};

export type KerbPass =
  | { action: "free" }
  /**
   * Move `shift` m right (from the line of gapNow) and pass at up to `capMps` (Infinity: no cap);
   * `isYield`: only because the rider yields (rule 6).
   */
  | { action: "pass"; shift: number; capMps: number; crossesCentre: boolean; gap: number; isYield?: true }
  /**
   * Stay behind it. kerbPass gives noRoom, oncoming, noOvertake or leftTurn; a caller adds
   * crosswalk for a rider standing just before a 横断歩道 (第38条第2項, AutoDriver.weighRider).
   */
  | { action: "follow"; reason: "noRoom" | "oncoming" | "noOvertake" | "leftTurn" | "crosswalk" };

/** Rounding of a shift that is exactly what the gap needs (need ≤ room, compared in floats). */
const EPS = 1e-9;

/**
 * The hysteresis a decision gives the next look on the same rider: "full" after free or a pass
 * without a cap, "capped" after a capped pass, null after a follow, a yield pass (rule 6) or none.
 */
export function heldOf(decision: KerbPass | null): Held {
  if (!decision || decision.action === "follow") return null;
  // A pass only because the rider yields holds nothing: 0.45 m at 10 km/h would become a 20 km/h
  // pass on the next look (held SLOW_LEAST_GAP 0.4), though the rider has not moved (review).
  const isYieldPass = decision.action === "pass" && decision.isYield === true;
  if (isYieldPass) return null;
  const isFull = decision.action === "free" || decision.capMps === Infinity;
  return isFull ? "full" : "capped";
}

/** Gap between the bodies (m) of a car and a rider whose centres are `apart` m across. */
export function sideGap(apart: number, ownHalfWidth: number, riderHalfWidth = RIDER_HALF_WIDTH): number {
  return Math.abs(apart) - ownHalfWidth - riderHalfWidth;
}

/**
 * The top speed (km/h) beside a rider at `gap` m: SLOW_PASS_KMH's band from SLOW_LEAST_GAP to
 * ENOUGH_GAP (20 at 0.5 m, 30 just short of 1 m), clamped to the band; Infinity from ENOUGH_GAP.
 */
export function slowPassKmh(gap: number): number {
  const enough = ENOUGH_GAP.value;
  if (gap >= enough - EPS) return Infinity;
  const least = SLOW_LEAST_GAP.value;
  const [low, high] = SLOW_PASS_KMH.value;
  const t = (gap - least) / (enough - least);
  return Math.min(high, Math.max(low, low + t * (high - low)));
}

/**
 * Whether passing a rider with `gapM` m between the bodies at `kmh` is the game's 歩行者等側方安全
 * 通過義務違反 (第18条第3項; SIDE_PASS_OFFENCE, not a value of the law). PR L1 calls it on the frame
 * the player's car's centre passes a rider's centre from behind; the self-driving car's tests call it
 * on every frame.
 */
export function isSidePassOffence(gapM: number, kmh: number): boolean {
  const { gapM: least, kmh: fastest } = SIDE_PASS_OFFENCE.value;
  // With a rounding allowance: (30 / 3.6) * 3.6 is 30.000000000000004, and a gap built up to
  // exactly 1 m in floats lands a hair under it; neither is an offence.
  return gapM < least - EPS && kmh > fastest + 1e-6;
}

/**
 * What to do about a rider at the left edge ahead (design §3.3), the first rule that applies:
 * 1. turning left within LEFT_TURN_NO_PASS_M → follow (leftTurn);
 * 2. gapNow ≥ ENOUGH_GAP → free (it is not the car in front);
 * 3. moving right within its own side makes ENOUGH_GAP → pass, no cap;
 * 4. may cross: moving right as far as it needs across the centre, ≥ SLOW_LEAST_GAP → pass
 *    (crossesCentre when it goes past roomOwn), capped below ENOUGH_GAP;
 * 5. within its own side ≥ SLOW_LEAST_GAP → pass at slowPassKmh;
 * 6. the rider yields (第27条第2項) and YIELD_PASS's gap is there → pass at its speed;
 * 7. else follow: oncoming / noOvertake when that is what stops the crossing, else noRoom.
 * The shift is always what makes ENOUGH_GAP, or as near as the room allows. With `held` the
 * thresholds hold GAP_HOLD lower as KerbPassInput.held says (the shift's aim does not).
 */
export function kerbPass(input: KerbPassInput): KerbPass {
  if (input.isTurningLeftSoon) return { action: "follow", reason: "leftTurn" };
  const hold = GAP_HOLD.value;
  const enough = ENOUGH_GAP.value;
  const isHeldFull = input.held === "full";
  const isHeldPass = input.held === "full" || input.held === "capped";
  const full = isHeldFull ? enough - hold : enough;
  const least = isHeldPass ? SLOW_LEAST_GAP.value - hold : SLOW_LEAST_GAP.value;
  const { gapNow } = input;
  if (gapNow >= full - EPS) return { action: "free" };
  const need = enough - gapNow;
  const roomOwn = Math.max(0, input.roomOwn);
  const shiftOwn = Math.min(need, roomOwn);
  // A shift of all it needs makes ENOUGH_GAP exactly (gapNow + need lands a bit under it in floats).
  const gapOwn = need <= roomOwn + EPS ? enough : gapNow + shiftOwn;
  // Rule 3: decided on the shift (need ≤ room), not on the gap it makes, which lands on 1.0 in floats.
  const isEnoughOwn = need <= roomOwn + EPS || gapOwn >= full - EPS;
  if (isEnoughOwn)
    return { action: "pass", shift: shiftOwn, capMps: Infinity, crossesCentre: false, gap: gapOwn };
  const roomAcross = Math.max(roomOwn, input.roomAcross);
  const shiftAcross = Math.min(need, roomAcross);
  const gapAcross = need <= roomAcross + EPS ? enough : gapNow + shiftAcross;
  if (input.mayCross && gapAcross >= least - EPS) {
    const isEnough = need <= roomAcross + EPS || gapAcross >= full - EPS;
    return {
      action: "pass",
      shift: shiftAcross,
      capMps: isEnough ? Infinity : capOf(gapAcross),
      crossesCentre: shiftAcross > roomOwn + EPS,
      gap: gapAcross,
    };
  }
  if (gapOwn >= least - EPS) {
    return { action: "pass", shift: shiftOwn, capMps: capOf(gapOwn), crossesCentre: false, gap: gapOwn };
  }
  if (input.isRiderYielding) {
    const isAcross = input.mayCross && gapAcross > gapOwn;
    const gap = isAcross ? gapAcross : gapOwn;
    const shift = isAcross ? shiftAcross : shiftOwn;
    const isRoomToCreep = gap >= YIELD_PASS.value.gapM - EPS;
    if (isRoomToCreep) {
      return {
        action: "pass",
        shift,
        capMps: YIELD_PASS.value.kmh / 3.6,
        crossesCentre: isAcross && shift > roomOwn + EPS,
        gap,
        isYield: true,
      };
    }
  }
  return { action: "follow", reason: input.crossBlock ?? "noRoom" };
}

const capOf = (gap: number) => slowPassKmh(gap) / 3.6;
