import { describe, expect, it } from "vitest";
import { STREET_SEARCH_CAP_MS, STREET_SEARCH_MS, streetSearchEnd } from "../src/game/streetSpawn";

describe("streetSearchEnd (the car put on a street after スタート or 移動)", () => {
  it("goes on looking while the place's streets are still coming, past the old 15 s", () => {
    // The old search gave up at 15 s whatever the roads did, and left the car on the plaza.
    expect(streetSearchEnd(STREET_SEARCH_MS + 1, false)).toBeNull();
    expect(streetSearchEnd(40_000, false)).toBeNull();
  });

  it("does not give up before 15 s even with the streets in (kerbs and ground can come late)", () => {
    expect(streetSearchEnd(0, true)).toBeNull();
    expect(streetSearchEnd(STREET_SEARCH_MS, true)).toBeNull();
  });

  it("gives up once the streets are in and none was found after 15 s", () => {
    expect(streetSearchEnd(STREET_SEARCH_MS + 1, true)).toBe("no_street");
  });

  it("gives up at the cap even with the streets not in, so a load that never ends cannot hold the car", () => {
    expect(streetSearchEnd(STREET_SEARCH_CAP_MS, false)).toBeNull();
    expect(streetSearchEnd(STREET_SEARCH_CAP_MS + 1, false)).toBe("cap");
    expect(streetSearchEnd(STREET_SEARCH_CAP_MS + 1, true)).toBe("cap");
  });
});
