import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LandmarkFileSchema, hiddenFootprints, walledFootprints } from "../src/world/landmarkEntry";
import { lightMode } from "../src/world/landmarks";

// 千葉ポートタワー (scripts/blender/port_tower.py, knowledge/chiba-port-tower-blender.md): where it
// stands, what it hides and walls off, and when its observation floors are lit.

const raw: unknown = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "public", "data", "landmarks.json"), "utf8"),
);
const entry = LandmarkFileSchema.parse(raw).find((e) => e.id === "chiba_port_tower");

/** PLATEAU 千葉市 2024 LOD1 ring of the tower (bldg_16d00a9e…). */
const PLATEAU_RING: Array<[number, number]> = [
  [140.0977445, 35.6003374],
  [140.0979068, 35.6003614],
  [140.097963, 35.6004863],
  [140.0978011, 35.6004671],
];

const metres = (a: [number, number], b: [number, number]) =>
  Math.hypot((a[0] - b[0]) * 111_320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110_540);

describe("千葉ポートタワー in landmarks.json", () => {
  it("is listed at its published height", () => {
    expect(entry?.height).toBe(125.15);
  });

  it("hides PLATEAU's copy with a ring that lies on the tower's own (pushed out 0.5 m)", () => {
    const ring = entry?.footprint ?? [];
    expect(ring).toHaveLength(4);
    for (const p of ring) {
      const nearest = Math.min(...PLATEAU_RING.map((q) => metres(p as [number, number], q)));
      // A corner pushed out 0.5 m from both faces of a 60° corner moves 1 m; the model's corners
      // themselves land within 0.35 m of PLATEAU's (port_tower.py corner_check).
      expect(nearest).toBeLessThan(1.5);
    }
    expect(
      entry?.plateau?.some((p) => p.gmlId === "bldg_16d00a9e-65c2-41e7-8427-55f1947abf2c" && p.hide),
    ).toBe(true);
  });

  it("hides and walls off the podium as well as the tower", () => {
    if (!entry) throw new Error("no chiba_port_tower entry");
    expect(hiddenFootprints([entry])).toHaveLength(2);
    expect(walledFootprints([entry])).toHaveLength(2);
  });
});

/** The light mode on a December evening, weekday 0 = Sunday. */
const at = (weekday: number, hhmm: string, isDark = true) => {
  const [h, m] = hhmm.split(":").map(Number);
  if (!entry) throw new Error("no chiba_port_tower entry");
  return lightMode(entry, { y: 2026, m: 12, d: 19, weekday, minutes: h * 60 + m }, isDark);
};

describe("千葉ポートタワー's light schedule (city press release 2026-04-16: winter 9–19 weekdays, 9–20 weekends)", () => {
  it("keeps the day look while it is light", () => {
    expect(at(6, "12:00", false)).toBeNull();
  });

  it("lights the observation floors while open after dark, and only the aviation lamps after closing", () => {
    expect(at(6, "19:30")).toBe("observation"); // Saturday: open until 20:00
    expect(at(3, "18:30")).toBe("observation");
    expect(at(3, "19:30")).toBe("lightsOut"); // Wednesday: closed at 19:00
    expect(at(0, "20:30")).toBe("lightsOut");
  });
});
