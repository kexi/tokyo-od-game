import { describe, expect, it } from "vitest";
import { usageCode, zoneCode } from "../src/world/districtRules";
import { planFronts } from "../src/world/facadeRelief";
import { STATION_BANDS, STATION_COLUMN_BAYS, STATION_COLUMN_SHARE } from "../src/world/stationFacade";

const origin = { x: 1.35, z: 310.4 };
const base = 8;
const rectangle = [
  [0, 0],
  [38, 0],
  [38, 23],
  [0, 23],
];

function station(angle: number, tallM = 24, ring = rectangle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const points = ring.map(([x, z]) => [x * c - z * s, z * c + x * s]);
  const edges = points.flatMap((p, i) => [...p, ...points[(i + 1) % points.length]]);
  return {
    seed: 94,
    shape: { id: 2, edges, y: base + tallM, base, area: 800 },
    facts: { usage: usageCode("駅舎"), zone: zoneCode("商業地域"), tallM, storeys: 6 },
  };
}

describe("station wall relief", () => {
  it.each([0, 0.46, 1.2, Math.PI])(
    "matches the projected concourse and glazing on all four walls at %f rad",
    (angle) => {
      const fronts = planFronts(station(angle), origin);
      expect(fronts).toHaveLength(4);
      const { concourseTop, signTop, fasciaTop } = STATION_BANDS.value;
      const pitch = 3.2 * STATION_COLUMN_BAYS;
      for (const { side, parts } of fronts) {
        const { dx, dz, ax, az, length } = side;
        const alongZ = Math.abs(dz) > Math.abs(dx);
        const slope = alongZ ? dz : dx;
        for (const kind of ["canopy", "beam", "pilaster", "transom", "mullion", "flashing"]) {
          expect(parts.some((p) => p.kind === kind)).toBe(true);
        }
        for (const p of parts) {
          const start = p.y - p.height / 2 - base;
          const end = start + p.height;
          const along = (p.x - ax) * dx + (p.z - az) * dz;
          const out = (p.x - ax) * dz - (p.z - az) * dx;
          expect(start).toBeGreaterThanOrEqual(-1e-6);
          expect(end).toBeLessThanOrEqual(24 + 1e-6);
          expect(end <= fasciaTop + 1e-6 || start >= signTop).toBe(true);
          expect(along - p.width / 2).toBeGreaterThanOrEqual(-1e-6);
          expect(along + p.width / 2).toBeLessThanOrEqual(length + 1e-6);
          expect(out).toBeGreaterThan(0);
          expect(out + p.depth / 2).toBeLessThanOrEqual(1.27);
          const projected = alongZ ? az + along * dz + origin.z : ax + along * dx + origin.x;
          const isPost = p.kind === "pilaster" && p.height === concourseTop;
          if (isPost) {
            const grid = projected / pitch - STATION_COLUMN_SHARE / 2;
            expect(grid).toBeCloseTo(Math.round(grid));
            expect(p.width * Math.abs(slope)).toBeCloseTo(pitch * STATION_COLUMN_SHARE);
          }
          const isMullion = p.kind === "mullion";
          if (isMullion) expect(projected / 1.6).toBeCloseTo(Math.round(projected / 1.6));
        }
      }
    },
  );

  it("does not span a recess or extend an upper window beyond a low roof", () => {
    const shape = station(0, 8.2, [
      [0, 0],
      [38, 0],
      [38, 14],
      [20, 14],
      [20, 23],
      [0, 23],
    ]);
    const fronts = planFronts(shape, origin);
    const returns = fronts.filter(({ side }) => side.turnA < 0 || side.turnB < 0);
    expect(returns).toHaveLength(2);
    expect(returns.flatMap((f) => f.parts).some((p) => p.kind === "canopy")).toBe(false);
    const parts = fronts.flatMap((f) => f.parts);
    expect(parts.some((p) => p.kind === "canopy")).toBe(true);
    for (const p of parts) expect(p.y + p.height / 2).toBeLessThanOrEqual(shape.shape.y + 1e-6);
  });

  it("leaves platform roofs and ordinary offices out of the concourse rule", () => {
    const office = station(0);
    office.facts.usage = usageCode("業務施設");
    for (const block of [office, station(0, 7.9)]) {
      const parts = planFronts(block, origin).flatMap((f) => f.parts);
      expect(parts.some((p) => p.kind === "canopy" || p.kind === "pilaster")).toBe(false);
    }
  });
});
