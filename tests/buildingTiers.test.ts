import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from "../src/gpu";
import { applyTiers, tierState, type TowerTier } from "../src/world/buildingTiers";
import { planFronts } from "../src/world/facadeRelief";
import { roofShapeSteps } from "../src/world/rooftopPlan";

const frame = new LocalFrame(35.67, 139.75, 30);
const seed = 314;
const ids = Uint32Array.of(seed, 82);
const bank = Int16Array.of(-300, 2200, -300, 300, 2200, -300, 300, 9100, -300);
const tier: TowerTier = {
  seed,
  frame: [35.67, 139.75, 30],
  box: [0, 2, 0, 16, 52, 12],
  podium: 24,
  top: 93,
  offset: 0,
  size: bank.length,
};
const records = new Map([[seed, tier]]);

function pair(attribute = "_batchid") {
  const geometry = new BufferGeometry();
  const points = [
    0, 2, 0, 16, 2, 0, 16, 2, 12, 0, 2, 12, 0, 52, 0, 16, 52, 0, 16, 52, 12, 0, 52, 12, 36, 2, 3, 39, 2, 3,
    36, 30, 3,
  ];
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(points.length), 3));
  geometry.setAttribute(attribute, new BufferAttribute(Uint16Array.of(0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1), 1));
  geometry.setIndex([
    0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0, 4, 7, 6, 4, 6, 5, 8, 9, 10,
  ]);
  return geometry;
}

describe("measured upper storeys", () => {
  it.each(["_batchid", "_feature_id_0"])(
    "keeps the street silhouette, triangle ids, and other buildings on %s",
    (attribute) => {
      const geometry = pair(attribute);
      const before = geometry.getAttribute("position");
      const triangles = geometry.getIndex()!.array;
      applyTiers(geometry, frame.localToEcef, ids, records, bank);
      expect(tierState(geometry)).toEqual({ vertices: 11, indices: 33, heights: new Map([[0, 91]]) });
      const after = geometry.getAttribute("position");
      expect(after.count).toBe(14);
      for (const i of [0, 1, 2, 3, 8, 9, 10])
        expect(
          new Vector3()
            .fromBufferAttribute(after, i)
            .distanceTo(new Vector3().fromBufferAttribute(before, i)),
        ).toBeLessThan(0.0001);
      for (const i of [4, 5, 6, 7]) expect(after.getY(i)).toBeCloseTo(24);
      expect(Array.from(geometry.getIndex()!.array)).toEqual([...triangles, 11, 12, 13]);
      expect(Array.from(geometry.getAttribute(attribute).array)).toEqual([
        0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0,
      ]);
      expect(Array.from(after.array.slice(-9))).toEqual([5, 24, 3, 11, 24, 3, 11, 93, 3]);
      expect(geometry.getAttribute("normal").getZ(12)).toBeCloseTo(1);
      applyTiers(geometry, frame.localToEcef, ids, records, bank);
      expect(geometry.getAttribute("position")).toBe(after);
    },
  );

  it("retains the complete podium as the source of the window grid instead of extruding an upper roof", () => {
    const geometry = pair();
    applyTiers(geometry, frame.localToEcef, ids, records, bank);
    const state = tierState(geometry)!;
    const positions = geometry.getAttribute("position");
    const gen = roofShapeSteps(
      {
        count: state.vertices,
        at: (i, v) => {
          new Vector3().fromBufferAttribute(positions, i).toArray(v);
        },
        idAt: (i) => geometry.getAttribute("_batchid").getX(i),
        index: geometry.getIndex()!.array.subarray(0, state.indices),
      },
      () => true,
    );
    let value = gen.next();
    while (!value.done) value = gen.next();
    expect(value.value).toHaveLength(1);
    const shape = value.value[0];
    shape.measuredHeight = state.heights.get(0);
    expect(shape.area).toBeCloseTo(192);
    const plans = planFronts(
      { shape, seed, facts: { usage: 1, zone: 1, storeys: 26, tallM: 22 } },
      { x: 0, z: 0 },
    );
    expect(plans).toHaveLength(4);
    for (const { parts } of plans) {
      expect(parts.filter((p) => p.kind === "sill")[0].y).toBeCloseTo(2 + 91 / 26 - 0.09 + 0.155 / 2);
      for (const p of parts) expect(p.y + p.height / 2).toBeLessThanOrEqual(24.0001);
    }
  });

  it("leaves an unmatched, moved, partially loaded or previously altered shell intact", () => {
    const shifted = frame.localToEcef.clone().multiply(new Matrix4().makeTranslation(0.8, 0, 0));
    for (const [transform, seeds, points] of [
      [shifted, ids, bank],
      [frame.localToEcef, Uint32Array.of(512, 82), bank],
      [frame.localToEcef, ids, bank.slice(0, 6)],
    ] as const) {
      const geometry = pair();
      const previous = geometry.getAttribute("position");
      applyTiers(geometry, transform, seeds, records, points);
      expect(tierState(geometry)).toBeUndefined();
      expect(geometry.getAttribute("position")).toBe(previous);
    }
    const changed = pair();
    changed.getAttribute("position").setY(5, 35);
    applyTiers(changed, frame.localToEcef, ids, records, bank);
    expect(tierState(changed)).toBeUndefined();
  });

  it("ships a complete triangle stream rooted at each measured setback, with no degenerate faces", () => {
    const assigned: TowerTier[] = JSON.parse(readFileSync("public/data/plateau/tiers.json", "utf8"));
    const data = new Int16Array(Uint8Array.from(readFileSync("public/data/plateau/tiers.bin")).buffer);
    expect(assigned.length).toBeGreaterThan(0);
    expect(new Set(assigned.map((r) => r.seed)).size).toEqual(assigned.length);
    const a = new Vector3(),
      b = new Vector3(),
      c = new Vector3();
    let cursor = 0;
    for (const r of assigned) {
      expect(r.offset).toEqual(cursor);
      expect(r.size % 9).toBe(0);
      expect(r.podium - r.box[1]).toBeGreaterThan(15);
      expect(r.top - r.podium).toBeGreaterThan(8);
      let bottom = Infinity,
        top = -Infinity,
        collapsed = 0;
      for (let i = cursor; i < cursor + r.size; i += 9) {
        a.fromArray(data, i);
        b.fromArray(data, i + 3);
        c.fromArray(data, i + 6);
        bottom = Math.min(bottom, a.y, b.y, c.y);
        top = Math.max(top, a.y, b.y, c.y);
        const degenerate = b.sub(a).cross(c.sub(a)).lengthSq() === 0;
        if (degenerate) collapsed++;
      }
      expect(collapsed).toBe(0);
      expect(bottom / 100 + r.box[1]).toBeCloseTo(r.podium, 4);
      expect(top / 100 + r.box[1]).toBeCloseTo(r.top, 2);
      cursor += r.size;
    }
    expect(cursor).toEqual(data.length);
  });
});
