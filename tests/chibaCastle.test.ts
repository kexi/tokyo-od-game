import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LandmarkFileSchema, hiddenFootprints, walledFootprints } from "../src/world/landmarkEntry";
import { lightMode } from "../src/world/landmarks";

// 千葉城（千葉市立郷土博物館）(scripts/blender/chiba_castle.py, knowledge/chiba-castle-blender.md):
// where it stands, that it hides PLATEAU's box of it and not its neighbours, and its night look.

const raw: unknown = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "public", "data", "landmarks.json"), "utf8"),
);
const entry = LandmarkFileSchema.parse(raw).find((e) => e.id === "chiba_castle");

type LonLat = [number, number];
/** PLATEAU 千葉市 2024 LOD1 outline of the museum at its base (bldg_6e6b8b68…): rectangle, then the wing. */
const PLATEAU_RING: LonLat[] = [
  [140.1271031, 35.6046899],
  [140.1274239, 35.6046233],
  [140.1273577, 35.6044124],
  [140.1270464, 35.6044777],
  [140.1270637, 35.6045311],
  [140.1270096, 35.6045426],
  [140.1269612, 35.6045529],
  [140.126969, 35.6045828],
  [140.1269887, 35.6046461],
  [140.1270834, 35.6046266],
  [140.1270908, 35.604651],
];
/** Middles of the neighbouring PLATEAU buildings' outlines (bldg_61087e6c 3.9 m, bldg_4af30360 5 m). */
const NEIGHBOURS: LonLat[] = [
  [140.1269312, 35.6045344],
  [140.1269671, 35.6047229],
];

const metres = (a: LonLat, b: LonLat) =>
  Math.hypot((a[0] - b[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110_540);

const inside = (ring: readonly LonLat[], [x, y]: LonLat) => {
  let isIn = false;
  for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
    const [xi, yi] = ring[i];
    const [xk, yk] = ring[k];
    if (yi > y !== yk > y && x < ((xk - xi) * (y - yi)) / (yk - yi) + xi) isIn = !isIn;
  }
  return isIn;
};

/** Points along PLATEAU's outline, every metre or so: where its walls' triangles have their centres. */
const along = (ring: readonly LonLat[]): LonLat[] =>
  ring.flatMap((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.round(metres(a, b)));
    return Array.from({ length: n }, (_, k): LonLat => [
      a[0] + ((b[0] - a[0]) * k) / n,
      a[1] + ((b[1] - a[1]) * k) / n,
    ]);
  });

describe("千葉城 in landmarks.json", () => {
  it("stands at PLATEAU's height of it and is drawn to it", () => {
    expect(entry?.height).toBe(30.6);
    expect(entry?.baseHeight).toBeCloseTo(19.1, 1);
  });

  it("hides PLATEAU's box with rings that hold every point of its walls", () => {
    if (!entry) throw new Error("no chiba_castle entry");
    const rings = hiddenFootprints([entry]) as LonLat[][];
    expect(rings).toHaveLength(2);
    expect(
      entry.plateau?.some((p) => p.gmlId === "bldg_6e6b8b68-673c-4174-832f-44b55d1b8763" && p.hide),
    ).toBe(true);
    // A wall left a hair outside stood through the model's roofs (the first shot of the keep).
    const outside = along(PLATEAU_RING).filter((p) => !rings.some((r) => inside(r, p)));
    expect(outside).toEqual([]);
  });

  it("leaves the museum's low neighbours to PLATEAU", () => {
    if (!entry) throw new Error("no chiba_castle entry");
    const rings = hiddenFootprints([entry]) as LonLat[][];
    for (const p of NEIGHBOURS) expect(rings.some((r) => inside(r, p))).toBe(false);
  });

  it("walls off what it hides", () => {
    if (!entry) throw new Error("no chiba_castle entry");
    expect(walledFootprints([entry])).toHaveLength(2);
  });
});

describe("千葉城's night (no published light-up: the park's lamps' glow)", () => {
  const at = (hhmm: string, isDark: boolean) => {
    const [h, m] = hhmm.split(":").map(Number);
    if (!entry) throw new Error("no chiba_castle entry");
    return lightMode(entry, { y: 2026, m: 12, d: 19, weekday: 6, minutes: h * 60 + m }, isDark);
  };

  it("keeps the day look by day and glows faintly after dark", () => {
    expect(at("12:00", false)).toBeNull();
    expect(at("19:00", true)).toBe("nightGlow");
  });
});
