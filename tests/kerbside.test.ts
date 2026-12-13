import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import RAPIER from "@dimforge/rapier3d-compat";
import {
  BoxGeometry,
  Group,
  type InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Vector3,
  LinearFilter,
} from "../src/gpu";
import { beforeAll, describe, expect, it } from "vitest";
import { GRAPHICS } from "../src/device";
import { FrameWork } from "../src/game/frameWork";
import { LocalFrame } from "../src/geo/frame";
import { PARKING_STANDARDS, ROOM_ON_THE_RIGHT } from "../src/law/parkingStandards";
import { BUILDING_GROUPS } from "../src/physics/groups";
import { ALWAYS } from "../src/time/ruleTime";
import { packFacade } from "../src/world/facadeData";
import { S, USES } from "../src/world/districtRules";
import { Kerbside, frontOf, spotTexture, type KerbsideDeps } from "../src/world/kerbside";
import {
  FRONTAGE_REACH,
  FRONTAGE_SHARE,
  KERBSIDE_ASSUMPTIONS,
  KERB_CAR_BUS_STOP,
  KERB_CAR_CORNER,
  LANE_CLEAR,
  PAVEMENT_CLEAR,
  type Frontage,
} from "../src/world/kerbsideAssumptions";
import {
  beginsAt,
  distanceTo,
  fitFrontage,
  fitKerb,
  kindAt,
  outline,
  overlap,
  pavementWalk,
  planKerbside,
  roadsideEdge,
  sizeOf,
  type KerbItem,
  type KerbWorld,
  type KerbsidePlan,
} from "../src/world/kerbsidePlan";
import { KERBSIDE_SPEC, KERBSIDE_SPEC_PATH } from "../src/world/kerbsideSpec";
import { carriagewayWidth, laneCentreOffset } from "../src/world/laneChange";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { SidewalkNetwork } from "../src/world/sidewalks";
import { WallFacades } from "../src/world/wallFacades";
import { placeFrame, roadsOf, tileData } from "./roadFixtures";

const ROOT = join(import.meta.dirname, "..");
const LAT0 = 35.705;
const LON0 = 139.65;
const frame = new LocalFrame(LAT0, LON0, 40);
const M_LAT = 1 / 110_950;
const M_LON = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));
const street = (pts: Array<[number, number]>, width: number, more: Partial<RoadLine> = {}): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [LON0 + x * M_LON, LAT0 + y * M_LAT]),
  width,
  oneway: 0,
  kind: "local",
  ...more,
});
const ew = (width: number, length = 600, more: Partial<RoadLine> = {}) =>
  street(
    [
      [0, 0],
      [length, 0],
    ],
    width,
    more,
  );

type WorldOptions = { d?: number; front?: Frontage | null; paving?: (x: number, z: number) => boolean };
/** A town whose walls all stand `d` m behind the road's edge, along every street. */
const town = ({ d = 3, front = "house", paving = () => false }: WorldOptions = {}): KerbWorld => ({
  wall: (_x, _z, _dx, _dz, reach) => (d <= reach ? { d, front } : null),
  isPaving: paving,
  isRoad: () => false,
  isOpen: () => true,
  isByBusStop: () => false,
  pavementWalk: () => null,
});
/** The town with its walkers' lines read from its pavement, as kerbside.ts does. */
const walkedTown = (graph: RoadGraph, options: WorldOptions): KerbWorld => {
  const world = town(options);
  return { ...world, pavementWalk: (seg, side) => pavementWalk(graph, world.isPaving, seg, side) };
};
const standing = (graph: RoadGraph, plan: KerbsidePlan, world: KerbWorld): KerbItem[][] =>
  plan.frontage
    .map((slot) => fitFrontage(slot, world, graph, plan.furniture))
    .flatMap((fit) => ("items" in fit ? [fit.items] : []));
const kerbItems = (graph: RoadGraph, plan: KerbsidePlan, world: KerbWorld): KerbItem[] =>
  plan.kerb.flatMap((slot) => {
    const fit = fitKerb(slot, world, graph, plan.furniture);
    return "items" in fit ? fit.items : [];
  });
const FRONTS = Object.keys(FRONTAGE_SHARE.value) as Frontage[];
describe("the values", () => {
  it("says of every assumption that it is one, and why; of every statute value, its article", () => {
    for (const [name, a] of Object.entries(KERBSIDE_ASSUMPTIONS)) {
      expect(a.verified, name).toBe(false);
      expect(a.reason.length, name).toBeGreaterThan(20);
    }
    for (const [name, s] of Object.entries(PARKING_STANDARDS))
      expect(s.source, name).toMatch(/^道路交通法 第4[45]条/);
  });

  it("gives each front at most one kind of thing, so the chances of one add up to no more than 1", () => {
    // Beside a corner the machines' chance is three times as high before homes.
    for (const front of FRONTS) {
      const kinds = Array.from({ length: 4000 }, (_, i) =>
        kindAt({ seed: i * 7919, isByCorner: true, isTidy: false }, front),
      );
      expect(kinds.filter((k) => k === null).length, front).toBeGreaterThan(400);
    }
  });
});

describe("beside the road (自販機・自転車・家の前の車)", () => {
  // About 2 s alone, but over 5 s on the CI runner while the whole suite runs (main CI 27ce3d7, c1900b2).
  it("stands wholly between the road's edge and the wall, whatever the room, and none over another", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const plan = planKerbside(graph);
    const kinds = new Set<string>();
    for (const front of FRONTS)
      for (const d of [0.4, 0.9, 1.3, 1.9, 2.2, 3, 4, 5, 6.8]) {
        const rows = standing(graph, plan, town({ d, front }));
        const items = rows.flat();
        for (const item of items) {
          kinds.add(item.kind);
          for (const p of outline(item)) {
            expect(Math.abs(p.z), `${item.kind} at ${d}`).toBeGreaterThan(4.3 / 2);
            expect(Math.abs(p.z), `${item.kind} at ${d}`).toBeLessThanOrEqual(4.3 / 2 + d + 1e-6);
          }
        }
        for (const [i, a] of items.entries())
          for (const b of items.slice(i + 1)) {
            expect(overlap(a, b), `${a.kind} ${b.kind} at ${d}`).toBe(false);
          }
      }
    expect([...kinds].toSorted()).toEqual(["bike", "bin", "kei", "sedan", "vending"]);
  }, 30_000);

  it("turns the machines' windows to the street", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    for (const item of standing(graph, planKerbside(graph), town({ d: 1.2, front: "shop" })).flat()) {
      if (item.kind !== "vending") continue;
      // Towards the centreline (z = 0): its +Z is (sin yaw, cos yaw).
      expect(Math.sign(Math.cos(item.yaw))).toBe(-Math.sign(item.z));
    }
  });

  it("follows a wall at a slant, and goes into none that steps, whatever its shape", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const plan = planKerbside(graph);
    const teeth = (x: number) => 2 + 0.2 * (((x % 9) + 9) % 9); // walls at 11°, a step between
    const slant = (x: number) => 3 + 0.15 * (((x + 4000) % 40) - 20); // 8.5° over 40 m
    // Nearer by 0.2 m a metre off each place's middle and by 1.2 m beyond: the row that fits the middle
    // must be laid longer (the bicycles at 45°), where the wall comes nearer still.
    const slots = plan.frontage.map((slot) => slot.x);
    const steps = (x: number) => {
      const off = Math.min(...slots.map((sx) => Math.abs(sx - x)));
      return off <= 1 ? 2.2 : off <= 2.5 ? 2 : 1;
    };
    // A slanted wall with the neighbour's standing out beside each place: a car square to the slant
    // reaches over there with its street end.
    const beside = (x: number) => {
      const off = slots.map((sx) => x - sx).toSorted((p, q) => Math.abs(p) - Math.abs(q))[0];
      return off > 1.2 ? 1.3 : 5.6 + 0.29 * off;
    };
    const turned: Record<string, number> = {};
    for (const [name, wallAt] of Object.entries({ teeth, slant, steps, beside })) {
      let seen = 0;
      for (const front of FRONTS) {
        const world: KerbWorld = { ...town(), wall: (x) => ({ d: wallAt(x), front }) };
        for (const item of standing(graph, plan, world).flat()) {
          seen++;
          for (const p of outline(item)) {
            expect(Math.abs(p.z), name).toBeGreaterThan(4.3 / 2);
            // A step of the wall may come up to half a metre from where it was measured.
            const back = Math.max(...[-0.25, 0, 0.25].map((d) => wallAt(p.x + d)));
            expect(Math.abs(p.z) - 4.3 / 2, `${name}: ${item.kind}`).toBeLessThanOrEqual(back + 0.03);
          }
          const off = Math.abs(Math.sin(item.yaw)); // 0: square to the street
          if (item.kind === "vending") turned[name] = Math.max(turned[name] ?? 0, off);
        }
      }
      expect(seen, name).toBeGreaterThan(5);
    }
    expect(turned.slant).toBeCloseTo(Math.sin(Math.atan(0.15)), 2);
    expect(turned.steps ?? 0).toBeLessThan(1e-3);
  });

  it("leaves a place empty whose wall is too far, not known or a landmark's", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const plan = planKerbside(graph);
    expect(standing(graph, plan, town({ d: FRONTAGE_REACH.value + 0.5, front: "shop" }))).toHaveLength(0);
    expect(standing(graph, plan, { ...town(), wall: () => null })).toHaveLength(0);
    expect(standing(graph, plan, town({ d: 3, front: null }))).toHaveLength(0);
  });

  it("stands nowhere that is built over, nor on a post", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    expect(
      standing(graph, planKerbside(graph), { ...town({ front: "shop" }), isOpen: () => false }),
    ).toHaveLength(0);
    const free = standing(graph, planKerbside(graph), town({ front: "shop" }));
    const post = { x: free[0][0].x, z: free[0][0].z };
    const plan = planKerbside(graph, { furniture: [post] });
    for (const item of standing(graph, plan, town({ front: "shop" })).flat())
      expect(distanceTo(item, post.x, post.z)).toBeGreaterThan(0.3);
  });

  it("keeps off the walkers' line beside a wide street, and off the pavement but for bicycles", () => {
    const graph = new RoadGraph([ew(9)], frame);
    const plan = planKerbside(graph);
    const isPaved = (from: number, to: number) => (_x: number, z: number) =>
      Math.abs(z) >= from && Math.abs(z) < to;
    const cases: Array<[string, (x: number, z: number) => boolean]> = [
      ["no pavement mapped", () => false],
      ["a pavement inside the 幅員", isPaved(3, 6)],
      ["a wide pavement", isPaved(3.5, 9.5)],
      ["a pavement outside it", isPaved(4.6, 7)],
      // The kerb moves, the pavement ends and an island stands in the middle: the walkers of a street
      // keep one line all along it.
      ["a kerb that moves", (x, z) => Math.abs(z) >= (x < 320 ? 5 : 4) && Math.abs(z) < 7.5],
      ["a pavement that ends", (x, z) => x < 320 && Math.abs(z) >= 4.6 && Math.abs(z) < 7],
      ["an island in the road", (x, z) => Math.abs(z) < 0.8 || isPaved(4.6, 9)(x, z)],
    ];
    const stood: Record<string, number> = {};
    const onPavement: Record<string, number> = {};
    for (const [name, paving] of cases) {
      // The game's own walkers on this street, with nothing built beside it.
      const walkers = new SidewalkNetwork(
        graph,
        [],
        () => null,
        () => true,
        paving,
      );
      // Each side has its own line: the frame's axes lie 1 cm askew of the street over 300 m.
      const lineOf = (side: number) => {
        const at = new Vector3(300, 0, side * 6);
        const lines = Array.from({ length: 60 }, (_, id) => walkers.attach(at, id)!.lateral);
        return { low: Math.min(...lines), high: Math.max(...lines) };
      };
      const lines = new Map([1, -1].map((side) => [side, lineOf(side)]));
      for (const front of FRONTS)
        for (const d of [3, 4.5, 6.5])
          for (const item of standing(graph, plan, walkedTown(graph, { d, front, paving })).flat()) {
            stood[name] = (stood[name] ?? 0) + 1;
            const outs = outline(item).map((p) => Math.abs(p.z));
            const { low, high } = lines.get(Math.sign(item.z))!;
            const isOffLine = Math.min(...outs) > high + 0.25 || Math.max(...outs) < low - 0.25;
            expect(isOffLine, `${name}: ${item.kind} at ${d}`).toBe(true);
            if (item.kind !== "bike")
              for (const p of outline(item)) expect(paving(p.x, p.z), name).toBe(false);
            const isOnPavement = outline(item).some((p) => paving(p.x, p.z));
            if (!isOnPavement) continue;
            onPavement[name] = (onPavement[name] ?? 0) + 1;
            // From the road's side in: the first paved point beyond the carriageway.
            const kerb = Array.from({ length: 80 }, (_, i) => 3 + i * 0.1).find((l) =>
              paving(item.x, l * Math.sign(item.z)),
            )!;
            expect(Math.min(...outs) - kerb, name).toBeGreaterThanOrEqual(PAVEMENT_CLEAR.value - 0.01);
          }
    }
    // Bicycles do stand on the wide pavement by the wall, and things on the plots beyond the others.
    expect(Object.keys(stood).toSorted()).toEqual(cases.map(([n]) => n).toSorted());
    expect(onPavement["a wide pavement"]).toBeGreaterThan(10);
  });

  it("keeps off the road as PLATEAU has it, where that is wider than the GSI 幅員", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const plan = planKerbside(graph);
    const isRoad = (x: number, z: number) => Math.abs(z) < (x < 300 ? 3.4 : 4.6);
    // Its pavement takes bicycles still (LOD1's road has the pavements in it).
    const paving = (_x: number, z: number) => Math.abs(z) > 2.3 && Math.abs(z) < 5.5;
    let [beside, onPavement] = [0, 0];
    for (const front of FRONTS)
      for (const item of standing(graph, plan, { ...town({ d: 5, front }), isRoad }).flat()) {
        beside++;
        for (const p of outline(item)) expect(isRoad(p.x, p.z), item.kind).toBe(false);
      }
    const isWholeRoad = (_x: number, z: number) => Math.abs(z) < 5.5;
    const paved = { ...town({ d: 5, front: "shop", paving }), isRoad: isWholeRoad };
    for (const item of standing(graph, plan, paved).flat()) {
      const isOnRoad = outline(item).some((p) => isWholeRoad(p.x, p.z));
      if (isOnRoad) onPavement++;
      if (isOnRoad) expect(item.kind).toBe("bike");
    }
    expect(beside).toBeGreaterThan(20);
    expect(onPavement).toBeGreaterThan(0);
  });

  it("keeps clear of crosswalks and junctions, and puts nothing on any street of a real network", () => {
    const tile = "14549-6452"; // 渋谷
    const real = new RoadGraph(roadsOf(tileData(tile)), placeFrame(tile));
    const plan = planKerbside(real);
    expect(plan.frontage.length).toBeGreaterThan(200);
    const at = new Vector3();
    let seen = 0;
    // Every fifth place: the whole ward takes 8 s.
    plan.frontage = plan.frontage.filter((_, i) => i % 5 === 0);
    for (const front of ["shop", "house"] as const)
      for (const item of standing(real, plan, town({ d: 5, front })).flat()) {
        seen++;
        for (const p of outline(item)) expect(real.carriagewaysAt(at.set(p.x, 0, p.z), 0)).toHaveLength(0);
      }
    expect(seen).toBeGreaterThan(100);
    const graph = new RoadGraph([ew(4.3)], frame);
    const seg = graph.segments[0];
    for (const slot of planKerbside(graph, { crosswalks: [{ seg, s: 200 }] }).frontage)
      expect(Math.abs(slot.s - 200)).toBeGreaterThanOrEqual(5);
  });

  it("is the same from another origin and whatever order the streets come in", () => {
    const lines = [
      ew(4.3, 200),
      street([[0, 0], [0, 150]], 4.3),
      street([[200, 0], [260, 90]], 4.3),
    ]; // prettier-ignore
    const keys = (graph: RoadGraph) => {
      const plan = planKerbside(graph);
      return plan.frontage
        .map((slot) => {
          const fit = fitFrontage(slot, town({ front: "shop" }), graph, plan.furniture);
          return `${slot.key} ${"items" in fit ? fit.items.map((i) => `${i.kind}${i.look.toFixed(6)}`).join() : fit.none}`;
        })
        .toSorted();
    };
    const first = keys(new RoadGraph(lines, frame));
    expect(first.length).toBeGreaterThan(40);
    expect(keys(new RoadGraph(lines.toReversed(), frame))).toEqual(first);
    expect(keys(new RoadGraph(lines, new LocalFrame(LAT0 + 0.004, LON0 - 0.006, 40)))).toEqual(first);
  });
});

describe("on the carriageway (路肩の車)", () => {
  const plannedOn = (line: RoadLine, change: (graph: RoadGraph) => void = () => undefined, input = {}) => {
    const graph = new RoadGraph([line], frame);
    change(graph);
    return { graph, plan: planKerbside(graph, input) };
  };

  it("puts no car where 3.5 m would not be left on its right, as on every 4.3 m street", () => {
    expect(plannedOn(ew(4.3)).plan.kerb).toHaveLength(0);
    for (const width of [5.5, 7]) expect(plannedOn(ew(width)).plan.kerb).toHaveLength(0);
    for (const width of [9, 11, 12.5]) {
      const { graph, plan } = plannedOn(ew(width));
      expect(kerbItems(graph, plan, town()).length).toBeGreaterThan(3);
      for (const item of kerbItems(graph, plan, town())) {
        const right = Math.min(...outline(item).map((p) => Math.abs(p.z)));
        expect(right + carriagewayWidth(graph.segments[0]) / 2).toBeGreaterThanOrEqual(
          ROOM_ON_THE_RIGHT.value,
        );
      }
    }
  });

  it("stands at the left edge, with the traffic's way, clear of the widest vehicle in the lane", () => {
    for (const oneway of [0, 1, -1] as const)
      for (const width of [9, 11, 12.5]) {
        const { graph, plan } = plannedOn(ew(width, 600, { oneway }));
        const seg = graph.segments[0];
        const items = kerbItems(graph, plan, town());
        expect(items.length, `${width} ${oneway}`).toBeGreaterThan(3);
        const lane = laneCentreOffset(seg, 0) + LANE_CLEAR.value.halfWidth;
        for (const item of items) {
          const outs = outline(item).map((p) => Math.abs(p.z));
          expect(Math.min(...outs)).toBeGreaterThanOrEqual(lane);
          expect(Math.max(...outs)).toBeLessThanOrEqual(width / 2);
          expect(Math.max(...outs)).toBeGreaterThan(width / 2 - 0.1);
          // Left of the way it faces: forward (sin yaw, cos yaw), left (cos yaw, −sin yaw).
          expect(item.z * -Math.sin(item.yaw)).toBeGreaterThan(0);
          const along = Math.sin(item.yaw) * graph.sample(seg, 1).dir.x;
          if (oneway !== 0) expect(Math.sign(along)).toBe(oneway);
        }
      }
  });

  it("stops short of the pavement a wide street is taken to have, where none is mapped", () => {
    for (const [width, lanes] of [
      [13, 1],
      [16.25, 1],
      [25, 1],
    ] as const) {
      const { graph, plan } = plannedOn(ew(width));
      expect(graph.segments[0].lanes).toBe(lanes);
      // 3.5 m a side (構造令 第11条第3項, PAVED_FROM).
      expect(roadsideEdge(graph.segments[0])).toBeCloseTo(width / 2 - 3.5);
      for (const item of kerbItems(graph, plan, town()))
        for (const p of outline(item)) expect(Math.abs(p.z)).toBeLessThanOrEqual(width / 2 - 3.5);
    }
    const { graph, plan } = plannedOn(ew(25));
    expect(kerbItems(graph, plan, town()).length).toBeGreaterThan(3);
  });

  it("puts none under a ban, on a closed street, or where the one-way changes with the hour", () => {
    const rule = (code: number) => (graph: RoadGraph) =>
      void graph.segments[0].rules.push({ code, time: ALWAYS });
    expect(plannedOn(ew(9)).plan.kerb.length).toBeGreaterThan(3);
    for (const code of [65, 115]) expect(plannedOn(ew(9), rule(code)).plan.kerb).toHaveLength(0);
    // A ban of the morning only too: the car does not go when it begins.
    const morning = (graph: RoadGraph) =>
      void graph.segments[0].rules.push({ code: 115, time: { on: [[480, 540, 0]], off: [] } });
    expect(plannedOn(ew(9), morning).plan.kerb).toHaveLength(0);
    const closed = (graph: RoadGraph) => {
      graph.segments[0].closures = [{ kind: "pedestrian" as never, time: { on: [[480, 540, 0]], off: [] } }];
    };
    expect(plannedOn(ew(9), closed).plan.kerb).toHaveLength(0);
    const timed = (graph: RoadGraph) => {
      graph.segments[0].onewayRule = { dir: 1, time: { on: [[480, 540, 0]], off: [] } };
    };
    expect(plannedOn(ew(9), timed).plan.kerb).toHaveLength(0);
    expect(plannedOn(ew(9, 600, { bridge: true })).plan.kerb).toHaveLength(0);
    // More where parking is signed as allowed.
    expect(plannedOn(ew(9), rule(72)).plan.kerb.length).toBeGreaterThan(plannedOn(ew(9)).plan.kerb.length);
  });

  it("keeps 5 m from crosswalks and hydrants, and off a bus's way in to its stop", () => {
    const free = plannedOn(ew(9));
    const seg = (graph: RoadGraph) => graph.segments[0];
    const spot = kerbItems(free.graph, free.plan, town())[2];
    const graph = new RoadGraph([ew(9)], frame);
    const crossed = planKerbside(graph, { crosswalks: [{ seg: seg(graph), s: spot.x }] });
    const watered = planKerbside(graph, { hydrants: [{ x: spot.x, z: spot.z }] });
    const ends = (item: KerbItem, x: number) => Math.min(...outline(item).map((p) => Math.abs(p.x - x)));
    for (const item of kerbItems(graph, crossed, town()))
      expect(ends(item, spot.x)).toBeGreaterThanOrEqual(2 + 5);
    for (const item of kerbItems(graph, watered, town()))
      expect(Math.min(...outline(item).map((p) => Math.hypot(p.x - spot.x, p.z - spot.z)))).toBeGreaterThan(
        4.9,
      );
    expect(watered.kerb.length).toBeLessThan(free.plan.kerb.length);
    const stop = { x: 300, z: 5 };
    const post = planKerbside(graph, { furniture: [{ x: spot.x, z: spot.z }] });
    for (const item of kerbItems(graph, post, town()))
      expect(distanceTo(item, spot.x, spot.z)).toBeGreaterThan(0.15);
    const byStop: KerbWorld = { ...town(), isByBusStop: (x, z, r) => Math.hypot(stop.x - x, stop.z - z) < r };
    for (const item of kerbItems(free.graph, free.plan, byStop))
      if (item.z > 0) expect(ends(item, stop.x)).toBeGreaterThan(KERB_CAR_BUS_STOP.value - 3);
  });

  it("keeps off junctions and bends", () => {
    const lines = [
      street([[-300, 0], [0, 0]], 9),
      street([[0, 0], [300, 0]], 9),
      street([[0, -300], [0, 0]], 9),
    ]; // prettier-ignore
    const graph = new RoadGraph(lines, frame);
    const items = kerbItems(graph, planKerbside(graph), town());
    expect(items.length).toBeGreaterThan(5);
    for (const item of items)
      for (const p of outline(item))
        expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeGreaterThanOrEqual(
          4.5 + KERB_CAR_CORNER.value - 0.01,
        );
    // The same junction 12 m on over a joint of the data (two pieces of one street), and a crosswalk.
    const joined = new RoadGraph(
      [
        street([[-300, 0], [-12, 0]], 9),
        street([[-12, 0], [0, 0]], 9),
        street([[0, 0], [300, 0]], 9),
        street([[0, -300], [0, 0]], 9),
        street([[-600, 0], [-300, 0]], 9),
      ], // prettier-ignore
      frame,
    );
    const piece = joined.segments.find((seg) => Math.abs(seg.length - 12) < 0.1)!;
    const crossed = joined.segments.find((seg) => seg.pts[0].x < -590)!;
    const onward = planKerbside(joined, { crosswalks: [{ seg: crossed, s: crossed.length - 1 }] });
    const joinedItems = kerbItems(joined, onward, town());
    expect(piece).toBeDefined();
    expect(joinedItems.length).toBeGreaterThan(5);
    for (const item of joinedItems)
      for (const p of outline(item)) {
        expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeGreaterThanOrEqual(
          4.5 + KERB_CAR_CORNER.value - 0.01,
        );
        expect(Math.abs(p.x + 301)).toBeGreaterThanOrEqual(2 + 5);
      }
    // A bend of 20° over a joint: a long vehicle's inside would come out of its lane there.
    const elbow = new RoadGraph(
      [street([[-100, 0], [0, 0]], 9), street([[0, 0], [94, 34.2]], 9)], // prettier-ignore
      frame,
    );
    for (const item of kerbItems(elbow, planKerbside(elbow), town()))
      expect(Math.hypot(item.x, item.z)).toBeGreaterThan(8);
    // A jog of the centreline, 0.8 m aside within 1 m and straight on again: no car across it, wherever
    // along the street it falls.
    let byJog = 0;
    for (let k = 0; k < 24; k++) {
      const at = k * 0.35;
      const jogged = new RoadGraph(
        [street([[-100, 0], [at, 0], [at + 1, 0.8], [110, 0.8]], 9)], // prettier-ignore
        frame,
      );
      for (const item of kerbItems(jogged, planKerbside(jogged), town())) {
        byJog++;
        expect(Math.abs(item.x - at), `jog at ${at}`).toBeGreaterThan(8);
      }
    }
    expect(byJog).toBeGreaterThan(30);
    // A right angle between two streets is a まがりかど though no third street meets there.
    const bent = new RoadGraph(
      [street([[-100, 0], [0, 0]], 9), street([[0, 0], [0, 100]], 9)], // prettier-ignore
      frame,
    );
    for (const item of kerbItems(bent, planKerbside(bent), town()))
      for (const p of outline(item)) expect(Math.hypot(p.x, p.z)).toBeGreaterThan(5);
  });

  it("stands against the pavement's kerb, never on it, and leaves the edge to people who walk there", () => {
    const { graph, plan } = plannedOn(ew(12.5));
    const paving = (_x: number, z: number) => Math.abs(z) > 5;
    const items = kerbItems(graph, plan, town({ paving }));
    expect(items.length).toBeGreaterThan(3);
    for (const item of items) for (const p of outline(item)) expect(Math.abs(p.z)).toBeLessThanOrEqual(5);
    // A pavement up to the lane leaves no room.
    expect(kerbItems(graph, plan, town({ paving: (_x, z) => Math.abs(z) > 3.5 }))).toHaveLength(0);
    // Built up to the road's edge: the walkers keep to the carriageway's edge (SidewalkNetwork).
    const isOpen = (_x: number, z: number) => Math.abs(z) < 12.5 / 2 + 0.3;
    const walkers = new SidewalkNetwork(graph, [], () => null, isOpen);
    expect(walkers.attach(new Vector3(300, 0, 6), 1)!.lateral).toBeLessThan(12.5 / 2);
    expect(kerbItems(graph, plan, { ...town(), isOpen })).toHaveLength(0);
  });
});

describe("the walls (WallFacades, frontOf)", () => {
  beforeAll(() => RAPIER.init());

  /** A box building as a trimesh's points and triangles. */
  const box = (cx: number, cz: number, w: number, d: number, h: number) => {
    const geometry = new BoxGeometry(w, h, d).translate(cx, h / 2, cz);
    return { v: Array.from(geometry.getAttribute("position").array), i: Array.from(geometry.index!.array) };
  };

  it("finds whose wall a point is on, and reads a tile over several calls", () => {
    const a = box(0, 10, 8, 8, 6);
    const b = box(8.2, 10, 8, 8, 6);
    const n = a.v.length / 3;
    const walls = new WallFacades([...a.v, ...b.v], [...a.i, ...b.i.map((k) => k + n)], (k) =>
      k < n ? 1 : 2,
    );
    expect(walls.readOn()).toBe(true);
    expect(walls.at(1, 6.05)).toBe(1);
    expect(walls.at(9, 6.05)).toBe(2);
    expect(walls.at(1, 10)).toBeNull(); // inside, 4 m from any wall
    const many = Array.from({ length: 400 }, () => a.i).flat();
    const slow = new WallFacades(a.v, many, () => 1);
    expect(slow.readOn(0)).toBe(false);
    expect(slow.readOn()).toBe(true);
  });

  it("sees buildings alone: not the ground, a person, a parked car or a post before them", () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const { v, i } = box(0, 10, 20, 8, 12);
    const handle = world.createCollider(
      RAPIER.ColliderDesc.trimesh(new Float32Array(v), new Uint32Array(i)).setCollisionGroups(
        BUILDING_GROUPS,
      ),
    ).handle;
    // A wall of the default groups (the terrain's), a kinematic body and a dynamic one in the way.
    world.createCollider(RAPIER.ColliderDesc.cuboid(5, 5, 0.1).setTranslation(0, 1, 1));
    for (const [k, desc] of [
      RAPIER.RigidBodyDesc.kinematicPositionBased(),
      RAPIER.RigidBodyDesc.dynamic(),
    ].entries())
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(1, 2, 0.2),
        world.createRigidBody(desc.setTranslation(0, 1, 2 + k)),
      );
    world.step();
    const ask = (use: (typeof USES)[number], shop: boolean) =>
      frontOf(
        world,
        {
          isCollider: (h) => h === handle,
          facadeAt: () => packFacade(S.apartment_small, USES.indexOf(use), shop, 0.5),
        },
        0, 0, 0, 0, 1, 8,
      ); // prettier-ignore
    expect(ask("home", false)).toEqual({ d: expect.closeTo(6, 3), front: "flats" }); // 12 m tall
    expect(ask("home", true)).toMatchObject({ front: "shop" });
    expect(ask("office", false)).toMatchObject({ front: "office" });
    expect(ask("works", false)).toMatchObject({ front: "works" });
  });
});

describe("in the world (Kerbside)", () => {
  beforeAll(() => RAPIER.init());

  const models = () => {
    const kerbside = new Group();
    const part = (name: string, materials: string[]) => {
      const root = new Group();
      root.name = name;
      for (const m of materials) {
        const material = new MeshStandardMaterial();
        material.name = m;
        root.add(new Mesh(new BoxGeometry(1, 1, 1), material));
      }
      return root;
    };
    kerbside.add(
      part("Vending", ["TintVending", "VendingDark"]),
      part("RecycleBin", ["BinBody"]),
      part("ParkedBike", ["TintBike", "BikeMetal"]),
      part("KeiWagon", ["TintCar", "CarGlass"]),
    );
    for (const name of ["VendingDisplayA", "VendingDisplayB"]) {
      const mesh = new Mesh(new BoxGeometry(1, 1, 0.01), new MeshStandardMaterial());
      mesh.name = name;
      kerbside.add(mesh);
    }
    return Promise.resolve({ kerbside, lowCar: part("BodyLow", ["Paint", "Glass"]) });
  };
  const setUp = async (
    lines: RoadLine | RoadLine[],
    over: Partial<KerbsideDeps> = {},
    eye = new Vector3(100, 12, 0),
  ) => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const scene = new Scene();
    const stops: Array<{ x: number; z: number }> = [];
    const kerbside = new Kerbside(scene, world, {
      groundAt: () => 10,
      wall: () => ({ d: 5, front: "shop" }),
      isPaving: () => false,
      isRoad: () => false,
      pavingCount: () => 0,
      isOpen: () => true,
      isCut: () => false,
      busStops: () => stops,
      parked: () => [],
      vehicles: () => [],
      trees: () => [],
      night: () => 0,
      models,
      ...over,
    });
    await kerbside.ready();
    const graph = new RoadGraph([lines].flat(), frame);
    const rebuild = () => kerbside.rebuildAsync(graph, {}, new FrameWork());
    await rebuild();
    const camera = new PerspectiveCamera();
    camera.position.copy(eye);
    let now = 10_000;
    /** Frames until every place in reach is judged. */
    const run = (frames = 60) => {
      for (let i = 0; i < frames; i++) kerbside.update(camera, (now += 600));
    };
    run();
    return { world, scene, kerbside, graph, rebuild, run };
  };
  const as = (quality: "full" | "simple" | "off", body: () => Promise<void>) => async () => {
    const before = GRAPHICS.settings.kerbside;
    GRAPHICS.settings.kerbside = quality;
    try {
      await body();
    } finally {
      GRAPHICS.settings.kerbside = before;
    }
  };

  it(
    "keeps what stands, its collider and its key through a new network of the same streets",
    as("full", async () => {
      const { world, kerbside, rebuild, run } = await setUp(ew(9));
      const before = kerbside.things();
      const cars = kerbside.roadCars();
      const handles: number[] = [];
      world.forEachCollider((c) => handles.push(c.handle));
      expect(before.length).toBeGreaterThan(5);
      expect(cars.length).toBeGreaterThan(0);
      expect(handles).toHaveLength(before.length);
      await rebuild();
      expect(kerbside.things()).toHaveLength(before.length);
      run();
      const after: number[] = [];
      world.forEachCollider((c) => after.push(c.handle));
      expect(after.toSorted()).toEqual(handles.toSorted());
      const keys = new Set(kerbside.roadCars().map((c) => c.key));
      expect(keys.size).toBe(cars.length);
      expect(cars.every((c) => keys.has(c.key))).toBe(true);
    }),
  );

  it(
    "takes everything down, colliders too, when the setting is off, and puts it back",
    as("full", async () => {
      const { world, kerbside, run } = await setUp(ew(4.3));
      const n = kerbside.things().length;
      const count = () => {
        let k = 0;
        world.forEachCollider(() => k++);
        return k;
      };
      expect(count()).toBe(n);
      GRAPHICS.settings.kerbside = "off";
      run(3);
      expect([kerbside.things().length, count(), kerbside.stats().drawCalls]).toEqual([0, 0, 0]);
      GRAPHICS.settings.kerbside = "simple";
      run();
      expect([kerbside.things().length, count()]).toEqual([n, n]);
    }),
  );

  it(
    "moves with the origin: things, colliders and the cars' places",
    as("full", async () => {
      const { world, kerbside } = await setUp(ew(9));
      const before = kerbside.things();
      const cars = kerbside.roadCars().map((c) => ({ p: c.position.clone(), yaw: c.yaw }));
      expect(cars.length).toBeGreaterThan(0);
      const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.01);
      const matrix = new Matrix4().compose(new Vector3(300, -2, 50), turn, new Vector3(1, 1, 1));
      kerbside.reanchor(matrix, turn);
      const moved = kerbside.things();
      kerbside.roadCars().forEach((c, i) => {
        expect(c.position.distanceTo(cars[i].p.applyMatrix4(matrix))).toBeLessThan(1e-6);
        expect(c.yaw).toBeCloseTo(cars[i].yaw + 0.01, 6);
      });
      moved.forEach((t, i) => {
        const p = new Vector3(before[i].x, before[i].y, before[i].z).applyMatrix4(matrix);
        expect(Math.hypot(t.x - p.x, t.y - p.y, t.z - p.z)).toBeLessThan(1e-6);
        expect(t.yaw).toBeCloseTo(before[i].yaw + 0.01, 6);
      });
      world.forEachCollider((c) => {
        const { x, z } = c.translation();
        expect(Math.min(...moved.map((t) => Math.hypot(t.x - x, t.z - z)))).toBeLessThan(1e-3);
      });
    }),
  );

  it(
    "puts no two rows into each other behind a corner: the lower seed keeps the plot",
    as("full", async () => {
      // Two streets back to back: each one's walls stand beyond the middle of the plots between.
      const lines = [street([[0, 0], [300, 0]], 4.3), street([[0, 15], [300, 15]], 4.3)]; // prettier-ignore
      // The first street's side of the plots (z falls to the north), then its walls up to the road.
      let near = 6.9;
      const wall: KerbsideDeps["wall"] = (_x, _y, z) => ({ d: Math.abs(z) < 5 ? near : 6.9, front: "house" });
      const keys = (kerbside: Kerbside) =>
        kerbside
          .things()
          .map((t) => `${t.kind}${t.x.toFixed(2)},${t.z.toFixed(2)}`)
          .toSorted();
      const { kerbside, run } = await setUp(lines, { wall });
      const items = kerbside.things();
      for (const [i, a] of items.entries())
        for (const b of items.slice(i + 1)) expect(overlap(a, b), `${a.kind} ${b.kind}`).toBe(false);
      // The same whichever was judged first.
      const other = await setUp(lines, { wall }, new Vector3(90, 12, -40));
      expect(keys(other.kerbside)).toEqual(keys(kerbside));
      // The first street's things gone, the ones that had given way stand.
      near = 0.3;
      const before = new Set(keys(kerbside));
      // Walls that came by the first street's places alone (within FRONTAGE_REACH + 2 m of these points).
      for (let x = 0; x <= 300; x += 5) kerbside.wallsCame(new Vector3(x, 10, 5), 2);
      run();
      expect(keys(kerbside).some((key) => !before.has(key))).toBe(true);
      const anew = await setUp(lines, { wall });
      expect(keys(kerbside)).toEqual(keys(anew.kerbside));
    }),
  );

  it(
    "puts no car by a 路上駐車 with a body, and nothing round a car standing there",
    as("full", async () => {
      const free = await setUp(ew(9));
      const spot = free.kerbside.roadCars()[0].position;
      const byParked = await setUp(ew(9), { parked: () => [spot] });
      for (const t of byParked.kerbside.things())
        if (t.kind === "kei" || t.kind === "sedan")
          expect(Math.hypot(t.x - spot.x, t.z - spot.z)).toBeGreaterThan(6);
      const vehicles = [spot];
      const taken = await setUp(ew(9), { vehicles: () => vehicles });
      const isThere = () => taken.kerbside.things().some((t) => Math.hypot(t.x - spot.x, t.z - spot.z) < 1);
      expect(isThere()).toBe(false);
      vehicles.length = 0; // it drove off
      taken.run();
      expect(isThere()).toBe(true);
    }),
  );

  it(
    "makes way for the street trees, those planted later too, and stands again where one has gone",
    as("full", async () => {
      const free = await setUp(ew(9));
      const things = free.kerbside.things();
      expect(things.length).toBeGreaterThan(5);
      // A trunk by every other thing, at its box's edge: none of these may keep its place.
      const trees = things
        .filter((_, i) => i % 2 === 0)
        .map((t) => ({ x: t.x + Math.sin(t.yaw) * 0.6, z: t.z + Math.cos(t.yaw) * 0.6, radius: 0.15 }));
      let planted: typeof trees = [];
      const near = (x: number, z: number, reach: number) =>
        planted.filter((t) => Math.hypot(t.x - x, t.z - z) < reach);
      const { kerbside, run } = await setUp(ew(9), { trees: near });
      expect(kerbside.things()).toHaveLength(things.length);
      const told = () => kerbside.wallsCame(new Vector3(100, 10, 0), 400);
      planted = trees;
      told();
      run();
      const left = kerbside.things();
      expect(left.length).toBeGreaterThan(0);
      expect(left.length).toBeLessThan(things.length);
      for (const thing of left)
        for (const tree of trees) expect(distanceTo(thing, tree.x, tree.z)).toBeGreaterThanOrEqual(0.45);
      planted = [];
      told();
      run();
      expect(kerbside.things()).toHaveLength(things.length);
    }),
  );

  it(
    "judges again when the pavements are laid and when the bus stops come, and waits for walls being read",
    as("full", async () => {
      let paved = 0;
      let stops: Array<{ x: number; z: number }> = [];
      let isReading = true;
      const { kerbside, run } = await setUp(ew(9), {
        isPaving: (_x, z) => paved > 0 && Math.abs(z) > 3.5,
        pavingCount: () => paved,
        busStops: () => stops,
        wall: () => (isReading ? "reading" : { d: 5, front: "house" }),
      });
      const roadCars = () => kerbside.things().filter((t) => t.onRoad).length;
      const beside = () => kerbside.things().filter((t) => !t.onRoad).length;
      expect(roadCars()).toBeGreaterThan(0);
      expect(beside()).toBe(0);
      isReading = false;
      run();
      expect(beside()).toBeGreaterThan(3);
      stops = [{ x: 100, z: 5 }];
      const n = roadCars();
      run();
      expect(roadCars()).toBeLessThan(n);
      paved = 1; // up to the lane, and over the plots
      run();
      expect(kerbside.things().filter((t) => t.kind !== "bike")).toHaveLength(0);
    }),
  );

  it(
    "keeps what stands when its wall's tile lost its collider, the player gone far",
    as("full", async () => {
      let hasWalls = true;
      const { kerbside, run } = await setUp(ew(4.3), {
        wall: () => (hasWalls ? { d: 5, front: "shop" } : null),
      });
      const n = kerbside.things().length;
      expect(n).toBeGreaterThan(5);
      hasWalls = false;
      kerbside.wallsCame(new Vector3(100, 10, 0), 400);
      run();
      expect(kerbside.things()).toHaveLength(n);
    }),
  );

  it(
    "draws as many as stand, past the room its meshes began with, and nothing before its models or without them",
    as("full", async () => {
      const lines = Array.from({ length: 12 }, (_, i) => street([[0, i * 26 - 150], [220, i * 26 - 150]], 4.3)); // prettier-ignore
      const { kerbside } = await setUp(lines);
      const near = kerbside
        .things()
        .filter((t) => t.kind === "bike" && Math.hypot(t.x - 100, t.z) <= 110).length;
      expect(near).toBeGreaterThan(260);
      expect(kerbside.stats().instances.bike).toBe(near);
      const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
      const failed = await setUp(ew(4.3), { models: () => Promise.reject(new Error("no file")) });
      expect(failed.kerbside.things()).toHaveLength(0);
      world.free();
    }),
  );

  it(
    "has every part in the scene for precompile, underground, and takes them away at the first frame",
    as("off", async () => {
      const { scene, kerbside, run } = await setUp(ew(4.3));
      const shown = () =>
        scene.children.filter((o) => (o as InstancedMesh).isInstancedMesh && o.visible) as InstancedMesh[];
      expect(shown()).toHaveLength(0);
      await kerbside.prewarm();
      // Two groups (near with shadows, far) of 9 kinds' parts and 2 windows, and the light on the ground.
      expect(shown()).toHaveLength(2 * 11 + 1);
      const at = new Matrix4();
      for (const mesh of shown()) {
        mesh.getMatrixAt(0, at);
        expect(at.elements[13]).toBeLessThan(-50);
      }
      run(1);
      expect(shown()).toHaveLength(0);
    }),
  );

  it(
    "judges a place again when the walls by it come",
    as("full", async () => {
      let d: number | null = null;
      const { kerbside, run } = await setUp(ew(4.3), {
        wall: () => (d === null ? null : { d, front: "shop" }),
      });
      expect(kerbside.things()).toHaveLength(0);
      d = 5;
      kerbside.wallsCame(new Vector3(100, 10, 0), 60);
      run();
      const far = kerbside.things();
      expect(far.length).toBeGreaterThan(3);
      for (const t of far) expect(Math.abs(t.x - 100)).toBeLessThan(75);
      // A nearer building stood there all along, its tile later: nothing stays inside it.
      d = 0.3;
      kerbside.wallsCame(new Vector3(100, 10, 0), 60);
      run();
      expect(kerbside.things()).toHaveLength(0);
    }),
  );
});

describe("the light a vending machine throws on the ground", () => {
  it("is filtered: an unfiltered map drops the sampler from shaders three builds at the same time", () => {
    const t = spotTexture();
    expect([t.magFilter, t.minFilter]).toEqual([LinearFilter, LinearFilter]);
  });
});

describe("the models", () => {
  const glb = readFileSync(join(ROOT, "public/models/kerbside.glb"));
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8"));

  it("were built from the sizes the game places them by", () => {
    const bytes = readFileSync(join(ROOT, KERBSIDE_SPEC_PATH));
    expect(JSON.parse(bytes.toString("utf8"))).toEqual(KERBSIDE_SPEC);
    const root = json.nodes.find((n: { name: string }) => n.name === "Kerbside");
    expect(root.extras.specSha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    // 普通自転車 (施行規則第9条の2の2) and 軽自動車 (施行規則 別表第一) within their limits.
    expect(sizeOf("bike").length).toBeLessThanOrEqual(1.9);
    expect(sizeOf("bike").width).toBeLessThanOrEqual(0.6);
    expect(sizeOf("kei").length).toBeLessThanOrEqual(3.4);
    expect(sizeOf("kei").width).toBeLessThanOrEqual(1.48);
  });

  it("carry no words but common ones: no maker's name, no brand", () => {
    const script = readFileSync(join(ROOT, "scripts/textures/vending_textures.py"), "utf8");
    const code = script.slice(script.indexOf('"""', script.indexOf('"""') + 3) + 3).replace(/^\s*#.*$/gm, "");
    const words = [...code.matchAll(/"([^"]*[぀-ヿ一-鿿][^"]*)"/g)].map((m) => m[1]);
    expect([...new Set(words)].toSorted()).toEqual(["あたたかい", "つめたい", "ドリンク"]);
    // One image in the glb: the windows.
    expect(json.images).toHaveLength(1);
  });
});

it("reads beginsAt beyond the road's edge on a street without walkers beside it", () => {
  const graph = new RoadGraph([ew(4.3)], frame);
  const slot = planKerbside(graph).frontage[0];
  expect(beginsAt(slot, town(), false)).toBeCloseTo(4.3 / 2 + 0.1);
});
