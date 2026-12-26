import { describe, expect, it } from "vitest";
import { Scene, Vector3 } from "../src/gpu";
import { FacadeRelief, planFronts } from "../src/world/facadeRelief";
import { usageCode } from "../src/world/districtRules";
import { isRectOnRoof } from "../src/world/rooftopPlan";

function canopy(height = 5.8) {
  const points = [
    [0, 0],
    [14, 0],
    [14, 4],
    [5, 4],
    [5, 12],
    [0, 12],
  ];
  const edges = points.flatMap((p, i) => [...p, ...points[(i + 1) % points.length]]);
  return {
    seed: 2,
    x: 7,
    z: 6,
    reach: 10,
    facts: { usage: usageCode("店舗等併用住宅"), zone: 10, storeys: 1, tallM: 0.38 },
    shape: { id: 9, area: 96, y: height, base: height - 0.38, canopyHeight: height, edges },
  };
}
const pavement = (x: number, z: number) => x * 0.004 + z * 0.003;
const origin = { x: 0, z: 0 };
const draw = (detail: FacadeRelief, ...args: Parameters<FacadeRelief["fill"]>) => detail.fill(...args);

describe("pedestrian canopy supports", () => {
  it.each([2.8, 5.8, 11, 22])(
    "supports a %fm high L-shaped roof on the local ground, inside its perimeter",
    (height) => {
      const b = canopy(height);
      const fronts = planFronts(b, origin, pavement);
      const parts = fronts.flatMap((f) => f.parts);
      const columns = parts.filter((p) => p.kind === "column");
      expect(columns.length).toBeGreaterThanOrEqual(6);
      expect(parts.filter((p) => p.kind === "columnHead")).toHaveLength(columns.length);
      expect(parts.filter((p) => p.kind === "columnFoot")).toHaveLength(columns.length);
      expect(parts.filter((p) => p.kind === "beam")).toHaveLength(12);
      expect(parts.every((p) => p.height > 0 && p.y + p.height / 2 <= height + 0.0001)).toBe(true);
      for (const { side, parts: trim } of fronts)
        for (const p of trim.filter((part) => part.kind === "columnFoot")) {
          expect(p.y - p.height / 2).toBeCloseTo(pavement(p.x, p.z) - 0.055);
          expect(
            isRectOnRoof(
              b.shape.edges,
              { x: p.x, z: p.z, ux: side.dx, uz: side.dz, hx: p.width / 2, hz: p.depth / 2 },
              0.01,
            ),
          ).toBe(true);
        }
      for (const a of columns)
        for (const bPost of columns)
          if (a !== bPost) expect(Math.hypot(a.x - bPost.x, a.z - bPost.z)).toBeGreaterThan(1);
    },
  );
  it("shows beams while walking under the canopy but no shop gear or compressors", () => {
    const detail = new FacadeRelief(new Scene(), pavement);
    const b = canopy();
    const eye = new Vector3(2, 1.6, 2);
    draw(detail, eye, [b], () => false);
    expect(detail.mesh.count).toBeGreaterThan(8);
    expect(detail.panels.visible).toBe(false);
    expect(detail.units.visible).toBe(false);
    draw(detail, eye, [b], () => true);
    expect(detail.mesh.visible).toBe(false);
    const overRoad = canopy();
    expect(
      planFronts({ ...overRoad, shape: { ...overRoad.shape, canopyHeight: undefined } }, origin),
    ).toEqual([]);
  });
});
