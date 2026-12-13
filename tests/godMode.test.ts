import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, loadPrefs } from "../src/game/controlsHelp";
import { GodMode } from "../src/game/godMode";

describe("ゴッドモード", () => {
  it("is off unless chosen", () => {
    expect(DEFAULT_PREFS.godMode).toBe(false);
    expect(new GodMode().on).toBe(false);
    // Without storage the default applies.
    expect(loadPrefs().godMode).toBe(false);
  });

  it("notices a waived offence once, for as long as the check's cooldown", () => {
    const god = new GodMode();
    expect(god.waive("signal", 0, 15000)).toBe(true);
    // The same offence held frame after frame: one line.
    expect(god.waive("signal", 16, 15000)).toBe(false);
    expect(god.waive("signal", 14999, 15000)).toBe(false);
    // Another kind is its own offence.
    expect(god.waive("seatBelt", 20)).toBe(true);
    // Past the cooldown it is a new offence.
    expect(god.waive("signal", 15000, 15000)).toBe(true);
  });

  it("uses TrafficLaw.commit's 8 s when the check gives no cooldown", () => {
    const god = new GodMode();
    expect(god.waive("phone", 1000)).toBe(true);
    expect(god.waive("phone", 8999)).toBe(false);
    expect(god.waive("phone", 9000)).toBe(true);
  });
});
