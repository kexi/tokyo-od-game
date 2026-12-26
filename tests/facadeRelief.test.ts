import { describe, expect, it } from "vitest";
import { Matrix4, Scene, Vector3 } from "../src/gpu";
import { usageCode, zoneCode, type Usage } from "../src/world/districtRules";
import { FacadeRelief, planFronts } from "../src/world/facadeRelief";
import { firstByTrade, PRINT, trades } from "../src/world/shopPrint";
import { isOverRoof } from "../src/world/rooftopPlan";
import { sidingBehindUnits, WALL_AC } from "../src/world/wallAircon";

const origin = { x: 0, z: 0 };
const block = (usage: Usage, angle = 0) => {
  const edges = [0, 0, 16, 0, 16, 0, 16, 8, 16, 8, 0, 8, 0, 8, 0, 0];
  const c = Math.cos(angle),
    s = Math.sin(angle);
  for (let i = 0; i < edges.length; i += 2) {
    const x = edges[i],
      z = edges[i + 1];
    edges[i] = c * x - s * z;
    edges[i + 1] = s * x + c * z;
  }
  return {
    seed: 214,
    shape: { id: 2, edges, y: 22, base: -1, area: 128 },
    facts: { usage: usageCode(usage), zone: zoneCode("商業地域"), storeys: 6, tallM: 21 },
    x: 8,
    z: 4,
    reach: 9,
  };
};

const slopedGround = (_x: number, z: number) => (z < 0 ? 4 : 1);
const canopiesFor = (usage: Usage) =>
  planFronts(block(usage), origin)
    .flatMap((f) => f.parts)
    .filter((p) => p.kind === "awning");
const drawAt = (detail: FacadeRelief, ...view: Parameters<FacadeRelief["fill"]>) => detail.fill(...view);

describe("street-facing relief on measured PLATEAU edges", () => {
  it.each([0, 0.8, Math.PI / 2, 3.8])("projects the sill and balcony out of the wall at %f rad", (angle) => {
    const building = block("共同住宅", angle);
    const fronts = planFronts(building, origin);
    expect(fronts).toHaveLength(4);
    const parts = fronts.flatMap((f) => f.parts);
    for (const kind of ["rail", "slab", "screen", "cap"])
      expect(parts.some((p) => p.kind === kind)).toBe(true);
    for (const p of parts) {
      expect(Math.min(p.width, p.depth, p.height)).toBeGreaterThan(0);
      expect(isOverRoof(building.shape.edges, p.x, p.z)).toBe(false);
      expect(p.y + p.height / 2).toBeLessThanOrEqual(22.00001);
      expect(p.y - p.height / 2).toBeGreaterThanOrEqual(1);
    }
    for (const slab of parts.filter((p) => p.kind === "slab")) {
      expect((slab.y + 0.07 - 1) / 3.5).toBeCloseTo(Math.round((slab.y + 0.07 - 1) / 3.5));
    }
  });
  it("aligns office fins to the window grid in city coordinates", () => {
    const building = block("業務施設");
    const plans = planFronts(building, { x: 1.6, z: 0 });
    const fins = plans[0].parts.filter((p) => p.kind === "fin");
    expect(fins).toHaveLength(5);
    for (const [i, p] of fins.entries()) expect(p.x).toBeCloseTo(1.6 + 3.2 * i);
    expect(plans.flatMap((f) => f.parts).some((p) => p.kind === "rail")).toBe(false);
  });
  it.each([0, 0.77, 2.2])(
    "matches ground rail posts to the first storey's printed grid at %f radians",
    (angle) => {
      const flats = { ...block("共同住宅", angle), seed: 2 };
      const offset = { x: 0.52, z: -0.27 };
      const fronts = planFronts(flats, offset);
      expect(fronts).toHaveLength(4);
      for (const { side, guards } of fronts) {
        const { ax, az, dx, dz, length } = side;
        expect(guards!.length).toBeGreaterThan(0);
        for (const run of guards!) {
          const [cap, panel, foot, ...posts] = run;
          expect(cap.y + cap.height / 2).toBeCloseTo(1 + 3.5 * (56 / 140));
          expect(panel.height).toBeCloseTo(3.5 * (36 / 140));
          expect(foot.y - foot.height / 2).toBeCloseTo(1 + 3.5 * (4 / 140));
          for (const p of run) {
            const along = (p.x - ax) * dx + (p.z - az) * dz;
            const projection = (p.x - ax) * dz - (p.z - az) * dx;
            expect(Math.min(along, length - along)).toBeGreaterThan(p.width / 2);
            expect(projection + p.depth / 2).toBeLessThan(0.09);
          }
          expect(posts.length).toBeGreaterThan(0);
          for (const post of posts) {
            const x = post.x - dz * 0.052 + offset.x;
            const z = post.z + dx * 0.052 + offset.z;
            const pixel = (Math.abs(dz) > Math.abs(dx) ? z : x) * (128 / 3.2);
            const col = pixel - Math.floor(pixel / 128) * 128;
            expect((col - 7) / 8).toBeCloseTo(Math.round((col - 7) / 8));
          }
        }
      }
    },
  );
  it("keeps ground rails off shops and siding, and in the near trim batch only", () => {
    const flats = block("共同住宅");
    for (const seed of [1, 4]) {
      const fronts = planFronts({ ...flats, seed }, origin);
      expect(fronts.flatMap((f) => f.guards ?? [])).toHaveLength(0);
    }
    const detail = new FacadeRelief(new Scene());
    const roofs = [{ ...flats, seed: 2 }];
    const countAt = (z: number) => {
      const eye = new Vector3(8, 1.6, z);
      drawAt(detail, eye, roofs, () => false);
      return detail.mesh.count;
    };
    const near = countAt(-4);
    const far = countAt(-26);
    expect(far).toBeLessThan(near);
    expect(far).toBeGreaterThan(0);
    expect(countAt(4)).toBe(0);
  });
  it("fits shallow guards even when the overhanging balcony above would hit a neighbouring wall", () => {
    const flats = { ...block("共同住宅"), seed: 2 };
    const beside = { ...block("住宅"), seed: 65 };
    const visible = (gap: number) => {
      const other = {
        ...beside,
        z: -4 - gap,
        shape: { ...beside.shape, edges: beside.shape.edges.map((v, i) => (i % 2 ? v - 8 - gap : v)) },
      };
      const detail = new FacadeRelief(new Scene());
      drawAt(detail, new Vector3(8, 1.4, -0.03), [flats, other], (r) => r === other);
      return detail.mesh.count;
    };
    expect(visible(0.45)).toBeGreaterThan(visible(0.04));
  });
  it("carries a shop canopy on brackets but keeps them off a house", () => {
    expect(canopiesFor("店舗等併用住宅").length).toBeGreaterThan(3);
    expect(canopiesFor("住宅")).toHaveLength(0);
  });
  it("keeps both headroom and a sightline to the fascia from the pavement", () => {
    for (const height of [2.8, 3, 3.5, 4]) {
      const shop = block("店舗等併用住宅");
      shop.facts.tallM = height * 6;
      shop.shape.y = shop.facts.tallM + 1;
      const front = planFronts(shop, origin).find((f) => f.side.dx === 1)!;
      const canopy = front.parts.filter((p) => p.kind === "awning");
      if (height === 3.5) expect(canopy.length).toBeGreaterThan(0);
      for (const part of canopy) {
        const reach = -part.z + part.depth / 2;
        const ray = 1.6 + (height * 0.75 - 1.6) * (1 - reach / 3);
        expect(part.y - 1 - part.height / 2).toBeGreaterThanOrEqual(2.12);
        expect(part.y - 1 + part.height / 2).toBeLessThan(ray);
      }
    }
  });
  it("fits a full sign inside each street frontage even when a corner cuts a bay short", () => {
    const b = block("店舗等併用住宅", 0.37);
    const gridOrigin = { x: 1.02, z: 5.05 };
    const sum = planFronts(b, gridOrigin).map(({ side, panels }) => {
      expect(panels?.length).toBeGreaterThan(0);
      for (const panel of panels!) {
        expect(panel.at - panel.width / 2).toBeGreaterThan(0);
        expect(panel.at + panel.width / 2).toBeLessThan(side.length);
        expect(panel.width).toBeGreaterThan(2);
      }
      return panels!.length;
    });
    const detail = new FacadeRelief(new Scene());
    drawAt(detail, new Vector3(0, 2, -4), [b], () => false);
    expect(sum.length).toBe(4);
    expect(detail.panels.count).toBeGreaterThan(0);
    expect(detail.panels.geometry.getAttribute("shopId").itemSize).toBe(4);
    detail.reset();
    expect(detail.panels.count).toBe(0);
  });
  it("keeps entire brackets and balcony runs out of cloth awnings and adjacent buildings", () => {
    const b = block("店舗等併用住宅");
    const eye = new Vector3(8, 1.6, -4);
    const detail = new FacadeRelief(new Scene());
    const front = planFronts(b, origin).find((f) => f.side.az === 0 && f.side.dx === 1)!;
    const fixed = front.parts.filter((p) => p.kind === "awning").length;
    expect(fixed).toBeGreaterThan(0);
    drawAt(detail, eye, [b], () => false);
    const before = detail.mesh.count;
    drawAt(detail, eye, [b], () => false, [{ x: 8, y: 0, z: -0.6 }]);
    expect(detail.mesh.count).toBe(before - fixed);
    const mounted = Array.from({ length: detail.panels.count }, (_, index) => {
      const m = new Matrix4();
      detail.panels.getMatrixAt(index, m);
      return m.elements;
    }).filter((m) => m[14] < -0.9);
    expect(mounted).toHaveLength(1);
    expect(mounted[0][12]).toBeCloseTo(8);
    expect(mounted[0][13]).toBeCloseTo(2.71);
    expect(Math.abs(mounted[0][0])).toBeCloseTo(2.96);
    const neighbour = block("住宅");
    neighbour.z -= 8.5;
    neighbour.shape.edges = neighbour.shape.edges.map((v, i) => (i % 2 === 1 ? v - 8.5 : v));
    drawAt(detail, eye, [b, neighbour], (r) => r === neighbour);
    const projected = front.parts.filter((p) => ["awning", "slab", "rail", "screen"].includes(p.kind)).length;
    expect(detail.mesh.count).toBe(before - projected);
  });
  it("mounts names outside a closed shutter and a skewed awning and leaves the chain's own fascia clear", () => {
    const b = block("店舗等併用住宅");
    const eye = new Vector3(8, 1.6, -4);
    const detail = new FacadeRelief(new Scene());
    const mounted = () =>
      Array.from({ length: detail.panels.count }, (_, index) => {
        const m = new Matrix4();
        detail.panels.getMatrixAt(index, m);
        return m.elements;
      }).filter((m) => m[14] < 0);
    const shutter = { x: 8, y: 1, z: -0.085, wide: 3, kind: "shutter", yaw: Math.PI };
    drawAt(detail, eye, [b], () => false, [shutter]);
    const box = mounted().find((m) => m[14] < -0.17)!;
    expect(box[13]).toBeCloseTo(3.6);
    expect(box[5]).toBeCloseTo(0.3);
    expect(Math.abs(box[0])).toBeCloseTo(2.96);
    const awning = { ...shutter, kind: "awningGreen", z: -0.45, yaw: Math.PI - 0.14 };
    drawAt(detail, eye, [b], () => false, [awning]);
    const board = mounted().find((m) => m[14] < -0.8)!;
    expect(board[12]).toBeCloseTo(8 + Math.sin(0.14) * 0.472);
    expect(board[2]).toBeCloseTo(-Math.sin(0.14) * 2.96);
    const chain = { x: 8, z: -0.12, fx: 0, fz: -1, w: 6 };
    drawAt(detail, eye, [b], () => false, [], [chain]);
    for (const m of mounted()) expect(Math.abs(m[12] - 8)).toBeGreaterThan(3 + Math.abs(m[0]) / 2);
    const cut = mounted().length;
    drawAt(detail, eye, [b], () => false, [], [{ ...chain, fz: 1 }]);
    expect(mounted().length).toBeGreaterThan(cut);
  });
  it("gives every trade a distinct, addressable section of the printed sheet", () => {
    let n = 0;
    for (const [i, shops] of trades.entries()) {
      expect(firstByTrade[i]).toBe(n);
      expect(shops.length).toBeGreaterThanOrEqual(2);
      expect(new Set(shops.map((s) => s.name)).size).toBe(shops.length);
      n += shops.length;
    }
    expect(Math.ceil(n / 2) * PRINT.row).toBeLessThanOrEqual(PRINT.height);
    expect(PRINT.poster * trades.length).toBeLessThanOrEqual(PRINT.height);
    expect(2 * PRINT.sign + 128).toBe(PRINT.width);
  });
  it("preserves all rails when a short edge at the rear is reversed in a closed outline", () => {
    const flats = { ...block("共同住宅"), seed: 2 };
    const edges = flats.shape.edges;
    edges.splice(8, 8, 16, 8, 15, 8, 15, 8, 15, 7, 15, 7, 0, 7, 0, 7, 0, 0);
    const expected = planFronts(flats, origin);
    expect(expected.some((f) => f.side.az === 0 && f.guards?.length)).toBe(true);
    edges.splice(8, 4, 15, 8, 16, 8);
    const measured = edges.slice();
    const actual = planFronts(flats, origin);
    expect(actual).toHaveLength(expected.length);
    expect(actual).toEqual(expected);
    expect(edges).toEqual(measured);
  });
  it.each([
    { reason: "two separate reversals", reversed: [0, 8] },
    { reason: "inward-facing trim", reversed: [0, 8, 4] },
  ])("rejects a proposed repair with $reason", ({ reversed }) => {
    const flats = { ...block("共同住宅"), seed: 2 };
    const edges = flats.shape.edges;
    for (const index of reversed) {
      const [ax, az, bx, bz] = edges.slice(index, index + 4);
      edges.splice(index, 4, bx, bz, ax, az);
    }
    expect(planFronts(flats, origin)).toEqual([]);
  });
  it("leaves incomplete outlines and low structures bare", () => {
    const cut = block("共同住宅");
    cut.shape.edges.pop();
    cut.shape.edges.splice(12);
    expect(planFronts(cut, origin)).toEqual([]);
    const low = block("住宅");
    low.facts.tallM = 3;
    expect(planFronts(low, origin)).toEqual([]);
  });
  it("hides closed trim seen from within the one-sided shell but keeps it from above", () => {
    const detail = new FacadeRelief(new Scene());
    const roofs = [block("共同住宅")];
    drawAt(detail, new Vector3(8, 1.6, 4), roofs, () => false);
    expect(detail.mesh.visible).toBe(false);
    expect(detail.units.visible).toBe(false);
    drawAt(detail, new Vector3(8, 23, 4), roofs, () => false);
    expect(detail.mesh.visible).toBe(true);
  });
  it("keeps the upper fins above the sign and glass of an uphill shop", () => {
    const walls = planFronts(block("商業施設"), origin, slopedGround);
    const raised = walls.find((wall) => wall.raised)!;
    const fins = raised.parts.filter((part) => part.kind === "fin");
    expect(fins.length).toBeGreaterThan(0);
    const shopTop = raised.raised!.foot + raised.raised!.height;
    for (const fin of fins) expect(fin.y - fin.height / 2).toBeCloseTo(shopTop);
    const opposite = walls.find((wall) => wall.side.dx === -1)!;
    const lowerFin = opposite.parts.find((part) => part.kind === "fin")!;
    expect(lowerFin.y - lowerFin.height / 2).toBeCloseTo(4.5);
  });
  it("raises only a buried shop, with its cloth clear of the balcony on the higher street", () => {
    const item = block("店舗等併用住宅");
    const fronts = planFronts(item, origin, slopedGround);
    const uphill = fronts.filter((f) => f.raised);
    expect(uphill).toHaveLength(1);
    const front = uphill[0];
    expect(front.raised?.foot).toBe(4);
    expect(front.panels![0].y).toBeGreaterThan(6.5);
    const balconies = front.parts.filter((p) => p.kind === "slab");
    for (const slab of balconies) expect(slab.y).toBeGreaterThan(7);
    const detail = new FacadeRelief(new Scene(), slopedGround);
    drawAt(detail, new Vector3(8, 5.6, -4), [item], () => false);
    const { mesh } = detail.hillside;
    expect(mesh.geometry.drawRange.count).toBe(6);
    expect(mesh.geometry.getAttribute("normal").getZ(0)).toBeCloseTo(-1);
    expect(mesh.geometry.getAttribute("position").getY(0)).toBeCloseTo(3.64);
    expect(mesh.geometry.getAttribute("facade").getY(2)).toBeCloseTo(3.5);
    detail.reset();
    expect(mesh.visible).toBe(false);
    expect(planFronts(item, origin, () => null).some((f) => f.raised)).toBe(false);
  });
  it("uses a bounded shared draw and drops the detail for obstructions, distance and unloading", () => {
    const scene = new Scene();
    const detail = new FacadeRelief(scene);
    const eye = new Vector3(8, 1.6, -4);
    const item = block("共同住宅");
    drawAt(detail, eye, [item], () => false);
    const count = detail.mesh.count;
    expect(count).toBeGreaterThan(10);
    expect(scene.children.map((child) => child.name)).toEqual([
      "hillside-shops",
      "facade-relief",
      "facade-wall-units",
      "facade-lightboxes",
    ]);
    drawAt(detail, eye, [item], () => true);
    expect(detail.mesh.visible).toBe(false);
    drawAt(detail, new Vector3(500, 0, 500), [item], () => false);
    expect(detail.mesh.count).toBe(0);
    drawAt(
      detail,
      eye,
      Array.from({ length: 400 }, () => item),
      () => false,
    );
    expect(detail.mesh.count).toBeLessThanOrEqual(detail.mesh.instanceMatrix.count);
    detail.reset();
    expect(detail.mesh.count).toBe(0);
  });
});

const house = (angle: number) => {
  const b = block("住宅", angle);
  b.facts.tallM = 3.5;
  b.facts.storeys = 1;
  b.shape.y = 3.5;
  for (let seed = 1; seed < 100; seed++) {
    const candidate = { ...b, seed };
    const siding = planFronts(candidate, origin).some((f) => f.units?.length);
    if (siding) return candidate;
  }
  throw new Error("No small apartment in the sample");
};

describe("wall-mounted compressors", () => {
  it.each([0, 0.92, 2.8])("keeps the fan on the siding between the windows at %f rad", (angle) => {
    const offset = { x: 5.17, z: -2.4 };
    const b = house(angle);
    const fronts = planFronts(b, offset);
    expect(fronts).toHaveLength(4);
    for (const { side, units } of fronts) {
      expect(units!.length).toBeGreaterThan(0);
      for (const { x, y, z } of units!) {
        const along = Math.abs(side.dz) > Math.abs(side.dx) ? z + offset.z : x + offset.x;
        const cell = along / 3.2;
        expect(cell - Math.floor(cell)).toBeCloseTo(100 / 128);
        expect(y).toBeCloseTo(0.95);
        expect(y + WALL_AC.height).toBeLessThan(b.shape.y);
        const at = (x - side.ax) * side.dx + (z - side.az) * side.dz;
        expect(Math.min(at, side.length - at)).toBeGreaterThan(WALL_AC.width / 2);
      }
    }
    const detail = new FacadeRelief(new Scene());
    const eye = new Vector3(8, 1.6, -4);
    const refresh = (at: Vector3, blocked: boolean) => drawAt(detail, at, [b], () => blocked);
    refresh(eye, false);
    const { units } = detail;
    expect(units.count).toBeGreaterThan(0);
    expect(units.geometry.index!.count / 3).toBeLessThan(640);
    for (let i = 0; i < units.count; i++) {
      const m = new Matrix4();
      units.getMatrixAt(i, m);
      const fan = new Vector3(-0.101, 0.348, 0.4).applyMatrix4(m);
      expect(isOverRoof(b.shape.edges, fan.x, fan.z)).toBe(false);
    }
    refresh(new Vector3(1, 60, 1), false);
    expect(units.count).toBe(0);
    refresh(eye, true);
    expect(units.visible).toBe(false);
    refresh(eye, false);
    detail.reset();
    expect(units.count).toBe(0);
  });

  it("erases only the painted unit and pipe across each bay, retaining the vent and window", () => {
    const width = 1024;
    const rgb = new Uint8ClampedArray(width * 1120 * 4).fill(174);
    const pixel = (x: number, y: number) => 4 * (y * 2 * width + x * 2);
    for (let row = 0; row < 560; row += 140) {
      for (let x = 0; x < 512; x += 128) {
        rgb[pixel(x + 96, row + 84)] = 0;
        rgb[pixel(x + 114, row + 53)] = 0;
        rgb[pixel(x + 100, row + 26)] = 25;
        rgb[pixel(x + 62, row + 82)] = 35;
      }
    }
    sidingBehindUnits(rgb, width, 1120);
    for (let row = 0; row < 560; row += 140) {
      for (let x = 0; x < 512; x += 128) {
        expect(rgb[pixel(x + 96, row + 84)]).toBe(174);
        expect(rgb[pixel(x + 114, row + 53)]).toBe(174);
        expect(rgb[pixel(x + 100, row + 26)]).toBe(25);
        expect(rgb[pixel(x + 62, row + 82)]).toBe(35);
      }
    }
  });
});
