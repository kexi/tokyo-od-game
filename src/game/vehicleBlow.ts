import type { Impact } from "../physics/massContacts";
import { STANDING_KMH } from "./motion";

/** Threshold for a blow (km/h), evaluated in the step in which contact begins. */
export const ACCIDENT_KMH = 5;

/** How long after an accident is booked the same kind is not booked again (ms): 安全運転義務違反 and 付加点数. */
export const ACCIDENT_COOLDOWN_MS = 3000;

/** A fixed box whose thinner side is under this half width (m) is judged as a post, not as a wall. */
export const POST_HALF_M = 0.4;

export type VehicleBlowJudgement = {
  /** The driver's accident (安全運転義務違反 and what follows). */
  isAccident: boolean;
  /** A car stood and was hit hard enough to count before: logged as vehicle_bump, nothing booked. */
  isStandingBump: boolean;
  /** The speed the blow is judged by (km/h): what the accident is reported at. */
  blowKmh: number;
};

/**
 * The player's car's own speed on the ground going into a blow (km/h): the mass contact's record
 * of the blow (its carSpeed, before the exchange), else the speed before this physics step.
 * Vehicle.speedKmh() and impactAgainstMass's carSpeed already include the push from the blow.
 */
export function ownKmhIntoBlow(record: Pick<Impact, "carSpeed"> | null, kmhBeforeStep: number): number {
  return record ? record.carSpeed * 3.6 : kmhBeforeStep;
}

/**
 * Whether a blow between the player's car and something (`what`: hitKind's "ground", "vehicle", a
 * wall, a post…) is the driver's accident: as before, not the ground and above ACCIDENT_KMH by the
 * speed after this step (`kmhAfter`, against a post the higher of entry and exit speeds) and the car moving into the
 * blow (`ownKmhBefore` above STANDING_KMH, motion.ts), from wherever it was hit.
 *
 * Why the car's own speed: a car standing at a red light, run into from behind and pushed to
 * 11 km/h, was booked for 安全運転義務違反 (D3, 東京駅南口, 4 runs in 5) — the hole pedestrianBlow.ts
 * closed for people. Why not look at the direction it was hit from: a standing car caused nothing
 * whichever side it was hit on (the people's rule draws the same line). Why not change the 5 km/h:
 * a moving car's bumps below it stay bumps, as they were.
 */
export function judgeVehicleBlow(what: string, kmhAfter: number, ownKmhBefore: number): VehicleBlowJudgement {
  // Against a post the car's own speed going in is the blow: a car stopped dead by a 電柱 from
  // 51 km/h was left at 0 km/h after the steps, and no accident was booked. Why not walls too: the
  // autopilot brushing a building on a narrow street at 12 km/h then booked an accident (4 in 3
  // minutes in 高円寺, none with the old rule), and a wall stopping the car dead is left as it was.
  const isFixed = what === "pole";
  const blowKmh = isFixed ? Math.max(kmhAfter, ownKmhBefore) : kmhAfter;
  const isHard = what !== "ground" && blowKmh > ACCIDENT_KMH;
  const isOwnMotion = ownKmhBefore > STANDING_KMH;
  return {
    isAccident: isHard && isOwnMotion,
    isStandingBump: isHard && !isOwnMotion && what === "vehicle",
    blowKmh,
  };
}
