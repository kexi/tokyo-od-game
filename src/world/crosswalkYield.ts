import { Vector3 } from "../gpu/math";
import type { Crossing } from "./regulations";
import { leftOf, type RoadGraph } from "./roads";
import { CROSSWALK_DEPTH } from "./streetAssumptions";
import type { PedLight } from "./trafficControl";

/**
 * 横断歩道 as a car coming up to it sees it (道路交通法 第38条): how far its near edge is, and which
 * people on foot the car has to let across. One reading for the rule that books the player
 * (src/rules/street/crosswalk.ts) and the self-driving car that has to keep to it
 * (game/autoDriver.ts), so the autopilot never books what it was built to avoid.
 */

/** Someone on foot who is on, or about to step onto, a crossing. Those only walking by are not listed. */
export type CrosswalkWalker = {
  /** Stable while they live (the Pedestrian): what a rule remembers them by. */
  key: object;
  position: Vector3;
  /** Which way they face (level, unit length). */
  forward: Vector3;
  /** crossing: on a crossing leg of their walk; waiting: at the kerb for a gap (not for a red light). */
  state: "crossing" | "waiting";
};

/** Half a crosswalk's stripes along the street (m). */
export const CROSSWALK_HALF_M = CROSSWALK_DEPTH.value / 2;

/** Game thresholds, not the law's: 第38条 names no distance. */
export const CROSSWALK_YIELD = {
  /** The car runs along the street the crosswalk is across: |forward · street| above this. */
  ALIGN: 0.7,
  /** Beyond the carriageway's edge (m) the car is not on that street. */
  OFF_STREET_M: 1.5,
  /** Along the street from the stripes' middle (m): a walker this near is on this crosswalk. */
  ALONG_M: CROSSWALK_HALF_M + 1.5,
  /** Beyond the carriageway's edge (m): someone waiting there is at this crosswalk's kerb. */
  KERB_M: 3,
  /**
   * Across from the car's line (m): someone waiting further off is not 「横断しようとする」 for this car
   * yet (the far kerb of a wide street, where a driver cannot tell a waiting walker from a passer-by).
   */
  WAITER_ACROSS_M: 10,
  /** Someone moving away and further than this from the car's line (m) has gone past it. */
  PAST_M: 2.4,
} as const;

/** A crosswalk ahead of (or under) a car running along its street. */
export type CrosswalkAhead = {
  crossing: Crossing;
  /** From the car's centre to the stripes' middle, along its way (m, negative behind). */
  toMiddle: number;
  /** Unit direction the car travels along the street at the crosswalk, and left of it. */
  travel: Vector3;
  left: Vector3;
  /** The car's centre left of the street's centreline there (m). */
  carLeft: number;
  halfWidth: number;
};

/** `crossing` as a car at `car` heading `forward` comes to it, or null when it is not on its way. */
export function crosswalkAhead(
  graph: Pick<RoadGraph, "sample">,
  crossing: Crossing,
  car: Vector3,
  forward: Vector3,
): CrosswalkAhead | null {
  const travel = graph.sample(crossing.seg, crossing.s).dir.clone().setY(0).normalize();
  const align = forward.x * travel.x + forward.z * travel.z;
  if (Math.abs(align) <= CROSSWALK_YIELD.ALIGN) return null;
  if (align < 0) travel.negate();
  const left = leftOf(travel, 1);
  const dx = car.x - crossing.pos.x;
  const dz = car.z - crossing.pos.z;
  const carLeft = dx * left.x + dz * left.z;
  const halfWidth = crossing.seg.line.width / 2;
  if (Math.abs(carLeft) > halfWidth + CROSSWALK_YIELD.OFF_STREET_M) return null;
  return { crossing, toMiddle: -(dx * travel.x + dz * travel.z), travel, left, carLeft, halfWidth };
}

/**
 * The people at this crosswalk the car has to stop for and let by (第38条第1項「横断し、又は横断しようと
 * する歩行者等があるとき」): those crossing who have not gone past the car's line, and those waiting at
 * the kerb. None under a red walk light, nor those waiting while it flashes (they may not start).
 */
export function walkersToLetBy(
  at: CrosswalkAhead,
  walkers: readonly CrosswalkWalker[],
  light: PedLight | null,
): CrosswalkWalker[] {
  if (light === "stop") return [];
  return walkers.filter((w) => {
    const dx = w.position.x - at.crossing.pos.x;
    const dz = w.position.z - at.crossing.pos.z;
    const along = dx * at.travel.x + dz * at.travel.z;
    const across = dx * at.left.x + dz * at.left.z;
    const isAtCrosswalk =
      Math.abs(along) <= CROSSWALK_YIELD.ALONG_M && Math.abs(across) <= at.halfWidth + CROSSWALK_YIELD.KERB_M;
    if (!isAtCrosswalk) return false;
    const fromCar = across - at.carLeft;
    if (w.state === "waiting")
      return light !== "flash" && Math.abs(fromCar) <= CROSSWALK_YIELD.WAITER_ACROSS_M;
    const goingLeft = w.forward.x * at.left.x + w.forward.z * at.left.z;
    const isPast = fromCar * goingLeft > 0 && Math.abs(fromCar) > CROSSWALK_YIELD.PAST_M;
    return !isPast;
  });
}

/**
 * Whether people may cross here now, for 第38条第2項・第3項, which leave out a crosswalk where the
 * signals forbid it (「横断が禁止されているものを除く」): red and flashing walk lights do.
 */
export const isCrossingAllowed = (light: PedLight | null): boolean => light !== "stop" && light !== "flash";
