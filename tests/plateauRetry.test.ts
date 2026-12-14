import { describe, expect, it } from "vitest";
import { PLATEAU_RETRY_MS, plateauRetryIn } from "../src/world/pavements";

describe("reloading the streets after PLATEAU's tiles failed", () => {
  it("waits longer each try and gives up after the last", () => {
    const waits = PLATEAU_RETRY_MS.map((_, k) => plateauRetryIn(k));
    expect(waits).toEqual([5_000, 20_000, 60_000]);
    for (let k = 1; k < waits.length; k++) expect(waits[k]).toBeGreaterThan(waits[k - 1] ?? 0);
    expect(plateauRetryIn(PLATEAU_RETRY_MS.length)).toBeNull();
  });
});
