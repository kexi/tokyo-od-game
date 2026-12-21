import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TERRAIN_ZOOM } from "../src/config";
import { latToTileY, lonToTileX, tileXToLon, tileYToLat } from "../src/geo/tiles";
import { GROUND_OVERRIDES, overrideGround, type GroundOverride } from "../src/world/groundOverrides";

const X = 29105;
const Y = 12902;
/** Lon / lat of a global pixel point of tile (X, Y). */
const at = (px: number, py: number): [number, number] => [
  tileXToLon(X + px / 256, TERRAIN_ZOOM),
  tileYToLat(Y + py / 256, TERRAIN_ZOOM),
];
const pit: GroundOverride = {
  id: "test",
  ring: [at(10.5, 20.5), at(30.5, 20.5), at(30.5, 25.5), at(10.5, 25.5)],
  level: 3,
  reason: "test",
  decidedBy: "test",
  decidedAt: "2026-12-10",
};

describe("ground overrides (groundOverrides.ts)", () => {
  it("sets the pixels inside an outline to its level and leaves the rest", () => {
    const data = new Float32Array(256 * 256).fill(-5);
    const out = overrideGround(data, X, Y, [pit]);
    expect(out).not.toBe(data);
    expect(data[22 * 256 + 20]).toBe(-5);
    let inside = 0;
    for (let py = 0; py < 256; py++)
      for (let px = 0; px < 256; px++) {
        const isIn = px >= 11 && px <= 30 && py >= 21 && py <= 25;
        expect(out[py * 256 + px]).toBe(isIn ? 3 : -5);
        if (isIn) inside++;
      }
    expect(inside).toBe(20 * 5);
  });

  it("gives the tile itself back where no outline reaches it", () => {
    const data = new Float32Array(256 * 256);
    expect(overrideGround(data, X + 1, Y, [pit])).toBe(data);
  });

  it("is applied before smoothing by both the game's DemStore and the build's BuildDem", () => {
    const root = join(import.meta.dirname, "..");
    expect(readFileSync(join(root, "src/world/dem.ts"), "utf8")).toContain(
      "this.compute.smooth(overrideGround(await this.fetchRaw(x, y), x, y))",
    );
    expect(readFileSync(join(root, "scripts/demTiles.ts"), "utf8")).toContain(
      "smoothGround(overrideGround(data, x, y))",
    );
  });

  it("levels 千葉駅東口's plaza under the box held over the rotary at its north-west corner, not the 台地", () => {
    const row = GROUND_OVERRIDES.find((r) => r.id === "chiba-station-east-plaza")!;
    /** The DEM after the row at the pixel point nearest lon, lat, on a tile of 10 m. */
    const after = (lon: number, lat: number) => {
      const gx = Math.round(lonToTileX(lon, TERRAIN_ZOOM) * 256);
      const gy = Math.round(latToTileY(lat, TERRAIN_ZOOM) * 256);
      const [tx, ty] = [Math.floor(gx / 256), Math.floor(gy / 256)];
      const out = overrideGround(new Float32Array(256 * 256).fill(10), tx, ty, [row]);
      return out[(gy - ty * 256) * 256 + (gx - tx * 256)];
    };
    // The box the feet rule holds over the rotary's lane (base 9.00 m): the ground under it is the plaza.
    expect(after(140.11465, 35.61266)).toBeCloseTo(row.level, 5);
    // The 台地 north-west of the station stays as surveyed.
    expect(after(140.115, 35.6141)).toBe(10);
  });

  it("every row says why, who decided and when", () => {
    for (const row of GROUND_OVERRIDES) {
      expect(row.ring.length).toBeGreaterThanOrEqual(3);
      expect(row.reason.length).toBeGreaterThan(20);
      expect(row.decidedBy).not.toBe("");
      expect(row.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
