/**
 * A car the game put on an expressway deck standing: by 移動 (`warp`), or put back there by R or a
 * respawn (`replace`, main.ts placeOnStreet's deck branch). It is held still (main.ts makes it the
 * parked car's kinematic body) until the player drives off; and only a 移動's car, only while held,
 * is excused from the expressway's 停止 check (expresswayLaw 第75条の8) and its stall log.
 *
 * Pure, so the rules are tested here (tests/deckHold.test.ts), not through the game loop.
 */
export type DeckHoldReason = "warp" | "replace";
export type DeckHold = { readonly reason: DeckHoldReason } | null;

/**
 * The accelerator past this lets the car go. Why not any value above 0: an analogue trigger rests
 * a little off 0, and the hold would come and go frame by frame (the same 0.08 as autoRecovery's
 * throttle).
 */
export const PEDAL_RELEASE = 0.08;

/**
 * How far under the car R (and a respawn) looks for the deck it puts the car back on (main.ts
 * placeOnStreet), in metres; farther off, the car goes to the street. Named and exported, not written
 * in place, so that the Mac edition reads the same reach (native/ExpresswayRules.cmake).
 */
export const DECK_REPLACE_REACH_M = 10;

export type DeckHoldInput = {
  throttle: number;
  /** Whether the engine runs (real mode: off until started). */
  engineOn: boolean;
  isInCar: boolean;
  /** The autopilot or a dev drive has the pedals: it drives, so nothing is held for it. */
  isAutoDriven: boolean;
};

/**
 * The hold after this frame's input. Let go by the accelerator only, with the engine on. Why not
 * the brake: at a standstill the brake is reverse for the player's keys (vehicle.ts isReversing),
 * so a brake that let it go would back the car along a main line; held, it stands as on the brake.
 * Why not the accelerator with the engine off: nothing drives the wheels, and let go on a grade the
 * car rolls back (the 11号台場線, 2026-11-28 QA).
 */
export function stepDeckHold(hold: DeckHold, x: DeckHoldInput): DeckHold {
  if (hold === null) return null;
  const isOutOfHands = !x.isInCar || x.isAutoDriven;
  if (isOutOfHands) return null;
  const isDrivingOff = x.engineOn && x.throttle > PEDAL_RELEASE;
  return isDrivingOff ? null : hold;
}

/**
 * Whether the 停止 check excuses the car: a 移動's car while it is held. Why not a car put back by
 * R or a respawn: that would let a player stop on a main line, press R and stand there for good
 * (review of PR #145); it is held, not excused. Why not a time limit for the 移動's: the car cannot
 * move while held, so the standing is the game's, and a limit would book a player for reading the
 * map after the warp; the excuse ends with the hold, at the first press of the accelerator.
 */
export function isStopExcused(hold: DeckHold): boolean {
  return hold?.reason === "warp";
}

/**
 * Whether the stall log (expressway_car_stalled) keeps quiet: as the excuse. A car put back by R
 * that stands is still logged, and once let go, a car that stops again is logged as any other.
 */
export function isStallMuted(hold: DeckHold): boolean {
  return isStopExcused(hold);
}

/** How long a warp to an expressway spot waits for the graph with its chunk and collider (ms). */
export const WARP_DECK_WAIT_MS = 30000;

/**
 * A spot warp's next step once the town and the decks are ready: land on the deck when the chunk is
 * there with its collider, else wait, and after WARP_DECK_WAIT_MS take a street. Why longer than the
 * town's 12 s: the graph that has the decks is the second built after the move (the first comes
 * before the tiles are read), and under load it came 25–40 s after the choice (2026-11-28, load
 * average 60); the car waits frozen until then.
 */
export function deckWarpStep(elapsedMs: number, hasLanding: boolean): "deck" | "wait" | "street" {
  if (hasLanding) return "deck";
  const isWaitOver = elapsedMs > WARP_DECK_WAIT_MS;
  return isWaitOver ? "street" : "wait";
}
