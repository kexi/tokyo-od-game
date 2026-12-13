import { describe, expect, it } from "vitest";
import { LANDUSE_CHANNEL, LANDUSE_CLASSES, landuseClass } from "../src/world/landuseClasses";
import { landuseMask, type LanduseRow } from "../src/world/landuseData";

describe("landuseClass", () => {
  it("reads parks, lawns, pitches, car parks, cemeteries and rail yards", () => {
    expect(landuseClass({ leisure: "park" })).toBe("earth");
    expect(landuseClass({ leisure: "playground" })).toBe("earth");
    expect(landuseClass({ landuse: "farmland" })).toBe("earth");
    expect(landuseClass({ landuse: "grass" })).toBe("lawn");
    expect(landuseClass({ leisure: "golf_course" })).toBe("lawn");
    expect(landuseClass({ landuse: "cemetery" })).toBe("gravel");
    expect(landuseClass({ landuse: "railway" })).toBe("gravel");
    expect(landuseClass({ amenity: "parking" })).toBe("paved");
    expect(landuseClass({ amenity: "parking", parking: "surface" })).toBe("paved");
  });

  it("reads a pitch by its surface, a bare pitch as earth (most 校庭 are dust)", () => {
    expect(landuseClass({ leisure: "pitch" })).toBe("earth");
    expect(landuseClass({ leisure: "pitch", surface: "dirt" })).toBe("earth");
    expect(landuseClass({ leisure: "pitch", surface: "grass" })).toBe("lawn");
    expect(landuseClass({ leisure: "pitch", surface: "artificial_turf" })).toBe("lawn");
    expect(landuseClass({ leisure: "pitch", surface: "asphalt" })).toBe("paved");
    expect(landuseClass({ leisure: "track", surface: "tartan" })).toBe("paved");
    expect(landuseClass({ leisure: "pitch", surface: "wood" })).toBeNull();
  });

  it("leaves areas that say nothing about the ground alone", () => {
    expect(landuseClass({ amenity: "school" })).toBeNull();
    expect(landuseClass({ landuse: "residential" })).toBeNull();
    expect(landuseClass({ building: "yes" })).toBeNull();
    expect(landuseClass({ amenity: "parking", parking: "multi-storey" })).toBeNull();
    expect(landuseClass({ amenity: "parking", parking: "underground" })).toBeNull();
  });

  it("has one mask channel per class", () => {
    expect(new Set(LANDUSE_CLASSES.map((c) => LANDUSE_CHANNEL[c]))).toEqual(new Set([0, 1, 2, 3]));
  });
});

// A z15 chunk near 丸の内 and lon/lat squares inside it, made from its tile corners.
const X = 29105;
const Y = 12902;
const lonOf = (x: number) => (x / 2 ** 15) * 360 - 180;
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** 15))) * 180) / Math.PI;
/** A square of the chunk from (a, b) to (c, d) in chunk units (0–1, y south), as a lon/lat ring. */
const square = (a: number, b: number, c: number, d: number): number[] => [
  lonOf(X + a),
  latOf(Y + b),
  lonOf(X + c),
  latOf(Y + b),
  lonOf(X + c),
  latOf(Y + d),
  lonOf(X + a),
  latOf(Y + d),
];
const SIZE = 64;
const at = (mask: Uint8Array, u: number, v: number) => {
  const p = (Math.floor(v * SIZE) * SIZE + Math.floor(u * SIZE)) * 4;
  return [mask[p], mask[p + 1], mask[p + 2], mask[p + 3]];
};
const idx = (c: (typeof LANDUSE_CLASSES)[number]) => LANDUSE_CLASSES.indexOf(c);

describe("landuseMask", () => {
  it("paints each class in its channel, rows north first, and smaller areas over larger ones", () => {
    const rows: LanduseRow[] = [
      [idx("earth"), [square(0.1, 0.1, 0.6, 0.6)]],
      [idx("paved"), [square(0.3, 0.3, 0.4, 0.4)]],
    ];
    const mask = landuseMask(rows, X, Y, SIZE);
    expect(mask).not.toBeNull();
    expect(at(mask!, 0.15, 0.15)).toEqual([255, 0, 0, 0]);
    expect(at(mask!, 0.35, 0.35)).toEqual([0, 0, 0, 255]);
    expect(at(mask!, 0.8, 0.8)).toEqual([0, 0, 0, 0]);
  });

  it("leaves holes empty and skips areas off the chunk", () => {
    const rows: LanduseRow[] = [
      [idx("lawn"), [square(0.1, 0.1, 0.9, 0.9), square(0.4, 0.4, 0.6, 0.6)]],
      [idx("gravel"), [square(1.2, 1.2, 1.5, 1.5)]],
    ];
    const mask = landuseMask(rows, X, Y, SIZE)!;
    expect(at(mask, 0.2, 0.2)).toEqual([0, 255, 0, 0]);
    expect(at(mask, 0.5, 0.5)).toEqual([0, 0, 0, 0]);
    expect(landuseMask([[idx("gravel"), [square(1.2, 1.2, 1.5, 1.5)]]], X, Y, SIZE)).toBeNull();
  });
});
