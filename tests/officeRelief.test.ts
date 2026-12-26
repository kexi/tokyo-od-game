import { describe, expect, it } from "vitest";
import { Matrix4, Scene, Vector3 } from "../src/gpu";
import { FacadeRelief, planFronts } from "../src/world/facadeRelief";
import { usageCode, zoneCode, type Usage } from "../src/world/districtRules";
import { isOverRoof } from "../src/world/rooftopPlan";

const grid = { x: 0.55, z: 0.62 };
const block = (usage: Usage = "業務施設", seed = 3, angle = 0, shift = 0) => {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const edges = [0, 0, 32, 0, 32, 0, 32, 18, 32, 18, 0, 18, 0, 18, 0, 0];
  for (let i = 0; i < edges.length; i += 2) {
    const [x, z] = [edges[i], edges[i + 1] + shift];
    edges[i] = x * c - z * s;
    edges[i + 1] = x * s + z * c;
  }
  return {
    seed,
    shape: { id: 2, area: 576, y: 96, base: 0, edges },
    facts: { usage: usageCode(usage), zone: zoneCode("第1種低層住居専用地域"), storeys: 24, tallM: 96 },
    x: 16 * c - (9 + shift) * s,
    z: 16 * s + (9 + shift) * c,
    reach: 19,
  };
};
const frame = new Matrix4();
const stays = (detail: FacadeRelief) =>
  Array.from({ length: detail.mesh.count }, (_, i) => {
    detail.mesh.getMatrixAt(i, frame);
    return frame.elements.slice();
  }).filter((m) => Math.abs(m[9]) > 0.001);
const clear = () => false;
const draw = (detail: FacadeRelief, ...view: Parameters<FacadeRelief["fill"]>) => detail.fill(...view);

describe("office podium and doors", () => {
  it.each([0, 0.72, 1.9, 3.79])(
    "places a doorway in a complete bay and keeps the lobby on the wall at %f rad",
    (angle) => {
      const building = block("業務施設", 3, angle);
      const plans = planFronts(building, grid);
      const doors = plans.flatMap((f) => f.office?.filter((r) => r.entrance) ?? []);
      expect(doors).toHaveLength(2);
      for (const { side, office } of plans) {
        expect(office?.some((r) => !r.entrance)).toBe(true);
        const { ax, az, dx, dz, length } = side;
        for (const { parts, strip, entrance } of office!) {
          if (entrance) {
            expect(parts.filter((p) => p.kind === "handle")).toHaveLength(6);
            const x = strip.x - dz * strip.hz + grid.x;
            const z = strip.z + dx * strip.hz + grid.z;
            const col = (Math.abs(dx) > Math.abs(dz) ? x : z) / 3.2;
            expect(col - Math.floor(col)).toBeCloseTo(0.5);
          }
          for (const p of parts) {
            const along = (p.x - ax) * dx + (p.z - az) * dz;
            const across = (p.x - ax) * dz - (p.z - az) * dx;
            const high = p.y + (p.height * Math.cos(p.pitch ?? 0)) / 2;
            const low = p.y - (p.height * Math.cos(p.pitch ?? 0)) / 2;
            expect(Math.min(p.width, p.depth, p.height)).toBeGreaterThan(0);
            expect(Math.min(along, length - along)).toBeGreaterThan(p.width / 2);
            expect(isOverRoof(building.shape.edges, p.x, p.z)).toBe(false);
            expect(high).toBeLessThan(building.shape.y);
            expect(low).toBeGreaterThanOrEqual(-0.041);
            expect(across + p.depth / 2).toBeLessThanOrEqual(low < 2.3 ? 0.39 : 1.04);
          }
        }
      }
    },
  );
  it("keeps the shop fascia open, and omits the entrance on a buried or sloped pavement", () => {
    const building = block("商業施設", 1);
    building.facts.zone = zoneCode("商業地域");
    const retail = planFronts(building, grid);
    expect(retail[0].panels!.length).toBeGreaterThan(0);
    for (const { office } of retail) {
      expect(office?.length).toBe(1);
      expect(office![0].entrance).toBe(false);
      for (const p of office![0].parts) expect(p.y - p.height / 2).toBeGreaterThan(4);
    }
    for (const road of [() => null, () => 2, (x: number) => x / 6]) {
      const entrances = planFronts(block(), grid, road)
        .flatMap((f) => f.office ?? [])
        .filter((r) => r.entrance);
      expect(entrances).toHaveLength(0);
    }
  });
  it("does not put office lobbies or piers on a home, warehouse or station", () => {
    for (const usage of ["共同住宅", "運輸倉庫施設", "駅舎"] as const)
      expect(planFronts(block(usage), grid).flatMap((f) => f.office ?? [])).toHaveLength(0);
  });
  it("varies the depth and cadence of equal-height towers by building seed, independent of tile id", () => {
    const building = block();
    const original = planFronts(building, grid);
    expect(planFronts({ ...building, shape: { ...building.shape, id: 888 } }, grid)).toEqual(original);
    const sizes = new Set<number>(),
      counts = new Set<number>();
    for (let seed = 1; seed <= 12; seed++) {
      const front = planFronts({ ...building, seed }, grid)[0];
      sizes.add(front.parts.find((p) => p.kind === "fin")!.depth);
      counts.add(front.office!.flatMap((r) => r.parts).filter((p) => p.kind === "pier").length);
    }
    expect(sizes.size).toBe(12);
    expect(counts.size).toBeGreaterThan(1);
  });
  it("anchors the sloping stays and omits the entire canopy at a neighbouring wall, a roller or the LOD cutoff", () => {
    const detail = new FacadeRelief(new Scene());
    const eye = new Vector3(16, 1.6, -7);
    const building = block();
    draw(detail, eye, [building], clear);
    const before = stays(detail);
    expect(before).toHaveLength(4);
    for (const m of before) {
      const start = m[14] + m[6] / 2;
      expect(Math.min(Math.abs(start), Math.abs(start - 18))).toBeCloseTo(0.04);
    }
    const entrance = before.find((m) => m[14] < 0)!;
    draw(detail, eye, [building], clear, [{ x: entrance[12], y: 0, z: -0.6 }]);
    expect(stays(detail)).toHaveLength(2);
    const neighbour = block("住宅", 65, 0, -18.58);
    draw(detail, eye, [building, neighbour], (r) => r === neighbour);
    expect(stays(detail)).toHaveLength(2);
    draw(detail, new Vector3(16, 2, -96), [building], clear);
    expect(stays(detail)).toHaveLength(0);
    expect(detail.mesh.count).toBeGreaterThan(0);
  });
});
