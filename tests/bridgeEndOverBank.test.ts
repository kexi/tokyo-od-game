import { describe, expect, it } from "vitest";
import { isBridgeEndOverBank, tilePointKey, type TilePoint } from "../src/world/roadTiles";

// Shaped like 駒形橋's west end (GSI z16 tile 58216/25801), in tile units: 江戸通り meets the lvOrder 1
// piece at A, the lvOrder 0 span starts at B, and the river's west shore runs between them.
const A: TilePoint = [1000, 2000];
const B: TilePoint = [1400, 2200];
const river: TilePoint[][] = [
  [
    [1200, 1000],
    [4096, 1000],
    [4096, 4096],
    [1200, 4096],
    [1200, 1000],
  ],
];
const bridge = { ftCode: 2703, rdCtg: 1, motorway: 9, lvOrder: 1 };
const spanEnds = new Set([tilePointKey(B), tilePointKey([3000, 3000])]);

describe("isBridgeEndOverBank", () => {
  it("keeps the raised end of a ground bridge that reaches over the water", () => {
    expect(isBridgeEndOverBank(bridge, [A, B], spanEnds, river)).toBe(true);
  });

  it("finds the water between vertices", () => {
    const shoreBetween: TilePoint[][] = [
      [
        [1150, 1000],
        [1250, 1000],
        [1250, 4096],
        [1150, 4096],
        [1150, 1000],
      ],
    ];
    const farEnd: TilePoint = [1400, 2200];
    expect(isBridgeEndOverBank(bridge, [A, farEnd], spanEnds, shoreBetween)).toBe(true);
  });

  it("drops a raised bridge that continues no ground bridge (船堀橋, 平井大橋)", () => {
    expect(isBridgeEndOverBank(bridge, [A, B], new Set([tilePointKey([3000, 3000])]), river)).toBe(false);
  });

  it("drops a raised end that stays on land (跨線橋 next to a bridge)", () => {
    const land: TilePoint[] = [
      [200, 2000],
      [1000, 2000],
    ];
    const ends = new Set([tilePointKey([1000, 2000])]);
    expect(isBridgeEndOverBank(bridge, land, ends, river)).toBe(false);
  });

  it("drops lines that are not street bridges", () => {
    expect(isBridgeEndOverBank({ ...bridge, ftCode: 2701 }, [A, B], spanEnds, river)).toBe(false);
    expect(isBridgeEndOverBank({ ...bridge, rdCtg: 3 }, [A, B], spanEnds, river)).toBe(false);
    expect(isBridgeEndOverBank({ ...bridge, motorway: 1 }, [A, B], spanEnds, river)).toBe(false);
  });
});
