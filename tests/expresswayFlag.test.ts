import { describe, expect, it } from "vitest";
import { expresswayMode } from "../src/game/expresswayFlag";

describe("expresswayMode", () => {
  it("draws the decks on a plain page, so 移動 lists the 都市高速's entrances without a flag", () => {
    expect(expresswayMode("")).toBe("flat");
    expect(expresswayMode("?start=35.6534,139.7500&seed=7")).toBe("flat");
  });

  it("keeps the old ?expressway links working", () => {
    expect(expresswayMode("?expressway")).toBe("flat");
    expect(expresswayMode("?expressway=1")).toBe("flat");
    expect(expresswayMode("?seed=7&expressway=&start=35.6,139.7")).toBe("flat");
    expect(expresswayMode("?expressway=bank")).toBe("bank");
  });

  it("turns them off with ?expressway=off, like the other =off switches", () => {
    expect(expresswayMode("?expressway=off")).toBeNull();
    expect(expresswayMode("?expressway=OFF")).toBeNull();
    expect(expresswayMode("?expressway=0")).toBeNull();
    expect(expresswayMode("?expressway=false")).toBeNull();
  });
});
