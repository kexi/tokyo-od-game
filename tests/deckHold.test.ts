import { describe, expect, it } from "vitest";
import {
  type DeckHold,
  deckWarpStep,
  isStallMuted,
  isStopExcused,
  PEDAL_RELEASE,
  stepDeckHold,
  WARP_DECK_WAIT_MS,
} from "../src/game/deckHold";

const idle = { throttle: 0, engineOn: true, isInCar: true, isAutoDriven: false };
const warp: DeckHold = { reason: "warp" };
const replace: DeckHold = { reason: "replace" };

describe("deckHold: a car put on a deck standing is held until the accelerator lets it go", () => {
  it("keeps a 移動's car and an R / respawn car held while the pedals rest", () => {
    expect(stepDeckHold(warp, idle)).toEqual(warp);
    expect(stepDeckHold(replace, idle)).toEqual(replace);
  });

  it("lets it go on the accelerator past PEDAL_RELEASE, not on an analogue trigger's rest", () => {
    expect(stepDeckHold(warp, { ...idle, throttle: PEDAL_RELEASE / 2 })).toEqual(warp);
    expect(stepDeckHold(warp, { ...idle, throttle: 0.5 })).toBeNull();
    expect(stepDeckHold(replace, { ...idle, throttle: 0.5 })).toBeNull();
  });

  it("does not let it go on the accelerator with the engine off (it would roll back on a grade)", () => {
    expect(stepDeckHold(warp, { ...idle, throttle: 1, engineOn: false })).toEqual(warp);
  });

  it("forgets the hold out of the car or when the autopilot or a dev drive takes the pedals", () => {
    expect(stepDeckHold(warp, { ...idle, isInCar: false })).toBeNull();
    expect(stepDeckHold(warp, { ...idle, isAutoDriven: true })).toBeNull();
  });

  it("stays let go: a released car is not held again when the pedal is lifted", () => {
    const released = stepDeckHold(warp, { ...idle, throttle: 1 });
    expect(stepDeckHold(released, idle)).toBeNull();
  });
});

describe("deckHold: only a 移動's car, only while held, is excused from the 停止 check and the stall log", () => {
  it("excuses a 移動's car while it is held", () => {
    expect(isStopExcused(warp)).toBe(true);
    expect(isStallMuted(warp)).toBe(true);
  });

  it("does not excuse a car put back by R or a respawn, held or not", () => {
    expect(isStopExcused(replace)).toBe(false);
    expect(isStallMuted(replace)).toBe(false);
  });

  it("ends the excuse once the accelerator lets the 移動's car go, and the stall log speaks again", () => {
    const released = stepDeckHold(warp, { ...idle, throttle: 1 });
    expect(isStopExcused(released)).toBe(false);
    expect(isStallMuted(released)).toBe(false);
  });

  it("excuses nothing when nothing is held", () => {
    expect(isStopExcused(null)).toBe(false);
    expect(isStallMuted(null)).toBe(false);
  });
});

describe("deckWarpStep: a spot warp waits for its chunk, then takes a street after WARP_DECK_WAIT_MS", () => {
  it("lands on the deck as soon as the chunk is there with its collider", () => {
    expect(deckWarpStep(0, true)).toBe("deck");
    expect(deckWarpStep(WARP_DECK_WAIT_MS + 1, true)).toBe("deck");
  });

  it("waits up to 30 s, then gives up for a street", () => {
    expect(WARP_DECK_WAIT_MS).toBe(30000);
    expect(deckWarpStep(12001, false)).toBe("wait");
    expect(deckWarpStep(WARP_DECK_WAIT_MS, false)).toBe("wait");
    expect(deckWarpStep(WARP_DECK_WAIT_MS + 1, false)).toBe("street");
  });
});
