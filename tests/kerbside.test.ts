import { texturedParts } from "../src/world/modelParts";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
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
import { beforeAll, describe, expect, it, vi } from "vitest";
import { GRAPHICS } from "../src/device";
import { decodeDraco, type DracoModule } from "../src/gpu/decodeDraco";
import { GLTFLoader } from "../src/gpu/gltf";
import { FrameWork } from "../src/game/frameWork";
import { LocalFrame } from "../src/geo/frame";
import { BICYCLE_PARKING_STANDARDS, BICYCLE_SPACE, PAVEMENT_LEFT } from "../src/law/bicycleParkingStandards";
import { CROSSING_FENCE_HEIGHT, GUARD_FENCE_STANDARDS } from "../src/law/guardFenceStandards";
import { PARKING_STANDARDS, ROOM_ON_THE_RIGHT } from "../src/law/parkingStandards";
import {
  AWNING_LOWEST,
  AWNING_OVER_ROAD,
  MAP_BOARD,
  OCCUPANCY_APART,
  ROAD_OCCUPANCY_STANDARDS,
  TAXI_SIGN,
} from "../src/law/roadOccupancyStandards";
import { BUILDING_GROUPS } from "../src/physics/groups";
import { CONE_HEIGHT, CONE_PITCH, ROADWORKS_STANDARDS, WORKS_SIGN } from "../src/law/roadworksStandards";
import { ALWAYS } from "../src/time/ruleTime";
import { packFacade } from "../src/world/facadeData";
import { S, USES } from "../src/world/districtRules";
import { Kerbside, SOLID, frontOf, spotTexture, type KerbsideDeps } from "../src/world/kerbside";
import { kerbsideDetail } from "../src/world/kerbsideDetail";
import {
  BIKE_RACK,
  FENCE,
  FRONTAGE_REACH,
  FRONTAGE_SHARE,
  GOODS_SHARE,
  KERBSIDE_ASSUMPTIONS,
  MIRROR_AIM,
  MIRROR_RULE,
  SMALL_SHARE,
  KERB_CAR_BUS_STOP,
  KERB_CAR_CORNER,
  LANE_CLEAR,
  MAP_BOARDS,
  PAVEMENT_CLEAR,
  ROADWORKS_CORNER,
  ROADWORKS_EVERY,
  STATION_NEAR,
  STORE_WIDTH,
  STOREFRONT_SHARE,
  TAXI_STAND,
  type Frontage,
} from "../src/world/kerbsideAssumptions";
import {
  beginsAt,
  distanceTo,
  fitFence,
  fitFrontage,
  fitKerb,
  fitMirror,
  fitRack,
  fitStation,
  fitStore,
  HUNG,
  kindAt,
  laneClearOf,
  mirrorAim,
  MIRROR_MIDDLE,
  outline,
  overlap,
  pavementWalk,
  planKerbside,
  roadsideEdge,
  seedOf,
  sizeOf,
  specOf,
  storefrontAt,
  type KerbItem,
  type KerbKind,
  type KerbWorld,
  type KerbsideInput,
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

type WorldOptions = {
  d?: number;
  front?: Frontage | null;
  paving?: (x: number, z: number) => boolean;
  /** How high the walls stand (m). */
  high?: number;
};
/** A town whose walls all stand `d` m behind the road's edge, along every street. */
const town = ({ d = 3, front = "house", paving = () => false, high = 12 }: WorldOptions = {}): KerbWorld => ({
  wall: (_x, _z, _dx, _dz, reach) => (d <= reach ? { d, front } : null),
  wallUp: (_x, _z, _dx, _dz, reach, up) => (d <= reach && up <= high ? d : null),
  isOtherFront: () => false,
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
/** What stands at the main places (a minor place's small things make way for these in kerbside.ts). */
const standing = (graph: RoadGraph, plan: KerbsidePlan, world: KerbWorld): KerbItem[][] =>
  plan.frontage
    .filter((slot) => !slot.minor)
    .map((slot) => fitFrontage(slot, world, graph, plan.furniture))
    .flatMap((fit) => ("items" in fit ? [fit.items] : []));
/** …and at the minor places alone. */
const smallStanding = (graph: RoadGraph, plan: KerbsidePlan, world: KerbWorld): KerbItem[][] =>
  plan.frontage
    .filter((slot) => slot.minor)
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
    for (const [name, s] of Object.entries(ROAD_OCCUPANCY_STANDARDS))
      expect(s.source, name).toMatch(/^東京都 道路占用許可基準（昭和52年告示第751号）/);
    for (const [name, s] of Object.entries(GUARD_FENCE_STANDARDS))
      expect(s.source, name).toMatch(/^防護柵の設置基準（平成16年3月31日 道路局長通達）/);
    for (const [name, s] of Object.entries(BICYCLE_PARKING_STANDARDS))
      expect(s.source, name).toMatch(/^路上自転車・自動二輪車等駐車場設置指針（平成18年 国道交安第28号）/);
    for (const [name, s] of Object.entries(ROADWORKS_STANDARDS))
      expect(s.source, name).toMatch(/^道路工事保安施設設置基準（案）（令和6年2月 道路局国道・技術課）/);
  });

  it("gives each front at most one kind of thing, so the chances of one add up to no more than 1", () => {
    // Beside a corner the machines' chance is three times as high before homes.
    for (const front of FRONTS) {
      const kinds = Array.from({ length: 4000 }, (_, i) =>
        kindAt({ seed: i * 7919, isByCorner: true, isTidy: false }, front),
      );
      expect(kinds.filter((k) => k === null).length, front).toBeGreaterThan(400);
      // The minor places: the small things alone, and never all of them.
      const small = Array.from({ length: 4000 }, (_, i) =>
        kindAt({ seed: i * 7919, isByCorner: true, isTidy: false, minor: true }, front),
      );
      expect(small.filter((k) => k === null).length, front).toBeGreaterThan(400);
      for (const kind of small) if (kind) expect(Object.keys(SMALL_SHARE.value[front])).toContain(kind);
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
    // (The minor places' small things: their own describe below.)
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

  // Alone about 2 s; 6 s and more beside other runs.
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
  }, 60_000);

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

describe("the small things before the buildings (鉢植え・室外機・ゴミ集積所・のぼり・立て看板・ポスト)", () => {
  const homes = ["pot", "planter", "aircon", "garbageNet", "garbageBox"];
  const shops = ["noboriA", "noboriB", "standBoard", "postbox", "pot", "planter"];

  it("stands between two main places, by what the building is, and leaves the main places as they were", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const plan = planKerbside(graph);
    const main = plan.frontage.filter((slot) => !slot.minor);
    const minor = plan.frontage.filter((slot) => slot.minor);
    expect(minor.length).toBeGreaterThan(main.length * 0.8);
    // Halfway between two main places of its street and side.
    for (const slot of minor) {
      const near = main.filter((m) => m.side === slot.side).map((m) => Math.abs(m.s - slot.s));
      expect(Math.min(...near)).toBeCloseTo(4.5, 3);
    }
    // The keys of the main places are those they had before the minor places came.
    for (const slot of main) expect(slot.key).toMatch(/:\d+:-?1$/);
    const before = smallStanding(graph, plan, town({ d: 3, front: "house" })).flat();
    const shop = smallStanding(graph, plan, town({ d: 3, front: "shop" })).flat();
    expect(new Set(before.map((i) => i.kind)).size).toBeGreaterThan(2);
    for (const item of before) expect(homes).toContain(item.kind);
    for (const item of shop) expect(shops).toContain(item.kind);
    expect(shop.some((i) => i.kind === "noboriA" || i.kind === "noboriB")).toBe(true);
  });

  it("stands wholly between the road's edge and the wall, the homes' things against the wall", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const plan = planKerbside(graph);
    // The street runs 2 cm off z = 0 by its far end (a parallel is no straight line on the plane).
    const [from, to] = [graph.segments[0].pts[0], graph.segments[0].pts.at(-1)!];
    const fromMiddle = ({ x, z }: KerbItem) =>
      Math.abs((to.x - from.x) * (z - from.z) - (to.z - from.z) * (x - from.x)) /
      Math.hypot(to.x - from.x, to.z - from.z);
    for (const front of FRONTS)
      for (const d of [0.3, 0.6, 1, 2, 4]) {
        const items = smallStanding(graph, plan, town({ d, front })).flat();
        for (const item of items) {
          for (const p of outline(item)) {
            expect(Math.abs(p.z), `${item.kind} at ${d}`).toBeGreaterThan(4.3 / 2);
            expect(Math.abs(p.z), `${item.kind} at ${d}`).toBeLessThanOrEqual(4.3 / 2 + d + 1e-6);
          }
          const isOnWall = homes.includes(item.kind);
          // Its back 0.1 m off the wall (FRONTAGE_GAP).
          const back = fromMiddle(item) + sizeOf(item.kind).length / 2;
          if (isOnWall) expect(back, `${item.kind} at ${d}`).toBeCloseTo(4.3 / 2 + d - 0.1, 3);
        }
        for (const [i, a] of items.entries())
          for (const b of items.slice(i + 1)) expect(overlap(a, b), `${a.kind} ${b.kind}`).toBe(false);
      }
  });

  it("turns the のぼり's cloth towards the street, both ways along it", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const flags = smallStanding(graph, planKerbside(graph), town({ d: 3, front: "shop" }))
      .flat()
      .filter((i) => i.kind === "noboriA" || i.kind === "noboriB");
    expect(flags.length).toBeGreaterThan(5);
    for (const flag of flags) {
      const towards = -Math.sign(flag.z) * Math.cos(flag.yaw);
      // About 55° from facing the street: seen from the road both ways.
      expect(towards).toBeGreaterThan(0.4);
      expect(towards).toBeLessThan(0.75);
    }
    const ways = new Set(flags.map((f) => Math.sign(Math.sin(f.yaw) * -Math.sign(f.z))));
    expect(ways.size).toBe(2);
  });
});

describe("the shops' fronts (日よけ・シャッター・商品)", () => {
  /** What every StoreSlot of the plan gives, by its place. */
  const fronts = (graph: RoadGraph, plan: KerbsidePlan, world: KerbWorld) =>
    plan.stores.flatMap((store) => {
      const fit = fitStore(store, world, graph, plan.furniture);
      return "items" in fit ? fit.items.map((item) => ({ store, item })) : [];
    });
  const isAwning = (item: KerbItem) => item.kind.startsWith("awning");
  const isGoods = (item: KerbItem) => item.kind.startsWith("goods");

  it("hangs a shutter or an awning before a share of the shops, more awnings on a shop street", () => {
    const shares = (width: number) => {
      const [seg] = new RoadGraph([ew(width)], frame).segments;
      const n = 20_000;
      const kinds = Array.from({ length: n }, (_, i) =>
        storefrontAt({ seed: (i * 7919) >>> 0, isTidy: false, seg }),
      );
      return {
        shutter: kinds.filter((k) => k === "shutter").length / n,
        awning: kinds.filter((k) => k === "awning").length / n,
      };
    };
    const { shutter, awning, streetFactor } = STOREFRONT_SHARE.value;
    const street = shares(4.3);
    const wide = shares(16);
    expect(street.shutter).toBeCloseTo(shutter, 1);
    expect(wide.shutter).toBeCloseTo(shutter, 1);
    expect(wide.awning).toBeGreaterThan(awning - 0.02);
    expect(wide.awning).toBeLessThan(awning + 0.02);
    expect(street.awning).toBeGreaterThan(awning * streetFactor - 0.02);
    expect(street.awning).toBeLessThan(awning * streetFactor + 0.02);
    // Before shops alone.
    const graph = new RoadGraph([ew(4.3)], frame);
    const plan = planKerbside(graph);
    expect(fronts(graph, plan, town({ front: "shop" })).length).toBeGreaterThan(30);
    for (const front of FRONTS.filter((f) => f !== "shop"))
      expect(fronts(graph, plan, town({ front }))).toHaveLength(0);
  });

  it("leaves the main places as they were, and only the のぼり and the boards of a closed shop away", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const plan = planKerbside(graph);
    const main = plan.frontage.filter((slot) => !slot.minor);
    for (const { at } of plan.stores) expect(main).toContain(at);
    const seg = graph.segments[0];
    let shut = 0;
    for (const slot of plan.frontage.filter((f) => f.minor)) {
      // The main place it follows along the street, on its side.
      const before = main.find((m) => m.side === slot.side && Math.abs(slot.s - m.s - 4.5) < 0.01);
      const isShut = before !== undefined && storefrontAt({ ...before, seg }) === "shutter";
      if (before) expect(slot.shut ?? false, slot.key).toBe(isShut);
      if (!slot.shut) continue;
      shut++;
      const open = kindAt({ ...slot, shut: false }, "shop");
      const isOut = open === "nobori" || open === "board";
      expect(kindAt(slot, "shop")).toBe(isOut ? null : open);
      // A house there keeps all of its own.
      expect(kindAt(slot, "house")).toBe(kindAt({ ...slot, shut: false }, "house"));
    }
    expect(shut).toBeGreaterThan(5);
  });

  it("stands out over the road no further than the 都's criteria let an awning, its hem high enough", () => {
    const { bottom, depth } = KERBSIDE_SPEC.awning;
    expect(bottom).toBeGreaterThanOrEqual(AWNING_LOWEST.value);
    const { pavement, narrow, wideFrom } = AWNING_OVER_ROAD.value;
    const isPaved = (from: number, to: number) => (_x: number, z: number) =>
      Math.abs(z) >= from && Math.abs(z) < to;
    const seen: Record<string, number> = {};
    const cases: Array<[string, number, number, WorldOptions["paving"]]> = [
      ["narrow", 4.3, narrow, undefined],
      ["wide, no pavement", wideFrom + 1, pavement, undefined],
      // 16 m with 3.5 m of pavement inside it.
      ["pavement", 16, pavement, isPaved(4.5, 8)],
    ];
    for (const [name, width, most, paving] of cases) {
      const graph = new RoadGraph([ew(width)], frame);
      const plan = planKerbside(graph);
      for (const d of [0.1, 0.35, 0.45, 1, 3]) {
        const items = fronts(graph, plan, walkedTown(graph, { d, front: "shop", paving }))
          .map(({ item }) => item)
          .filter(isAwning);
        // From the road's edge in, 2 cm for the frame's own skew.
        for (const item of items)
          for (const p of outline(item))
            expect(width / 2 - Math.abs(p.z), `${name} at ${d}`).toBeLessThan(most + 0.02);
        const hasRoom = depth - d <= most;
        expect(items.length > 0, `${name} at ${d}`).toBe(hasRoom);
        seen[name] = (seen[name] ?? 0) + items.length;
      }
    }
    for (const [name] of cases) expect(seen[name], name).toBeGreaterThan(30);
  });

  it("hangs on a straight wall high enough for it, off posts and the chains' fronts, as wide as a shop", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const plan = planKerbside(graph);
    const shops = town({ d: 1.5, front: "shop" });
    const hung = fronts(graph, plan, shops)
      .map(({ item }) => item)
      .filter((item) => HUNG.has(item.kind));
    const { least, most } = STORE_WIDTH.value;
    for (const item of hung) {
      expect(item.wide).toBeGreaterThanOrEqual(least);
      expect(item.wide).toBeLessThanOrEqual(most);
      // Its back on the wall, its face to the street.
      const back = Math.max(...outline(item).map((p) => Math.abs(p.z)));
      expect(back).toBeCloseTo(4.3 / 2 + 1.5, 1);
      expect(Math.sign(Math.cos(item.yaw))).toBe(-Math.sign(item.z));
    }
    const count = (world: KerbWorld) =>
      fronts(graph, plan, world).filter(({ item }) => HUNG.has(item.kind)).length;
    expect(count(town({ d: 1.5, front: "shop", high: 2.5 }))).toBe(0);
    expect(count({ ...shops, isOtherFront: () => true })).toBe(0);
    // A wall with a 10 cm step every metre.
    const stepped = (x: number) => 1.5 + (Math.abs(Math.floor(x)) % 2) * 0.1;
    expect(count({ ...shops, wall: (x) => ({ d: stepped(x), front: "shop" }), wallUp: stepped })).toBe(0);
    // A pole in an awning: that one is not hung; before a shutter it may stand.
    const awning = hung.find(isAwning)!;
    const shutter = hung.find((item) => item.kind === "shutter")!;
    const at = (item: KerbItem) => ({ x: item.x, z: item.z - Math.sign(item.z) * 0.2 });
    const posted = planKerbside(graph, { furniture: [at(awning), at(shutter)] });
    const left = fronts(graph, posted, shops).map(({ item }) => item);
    const hasOneAt = (item: KerbItem) => left.some((o) => Math.hypot(o.x - item.x, o.z - item.z) < 0.01);
    expect(hasOneAt(awning)).toBe(false);
    expect(hasOneAt(shutter)).toBe(true);
  });

  it("puts goods out under some of the awnings, off the road, beside what the main place has there", () => {
    const graph = new RoadGraph([ew(4.3)], frame);
    const plan = planKerbside(graph);
    const world = town({ d: 2.6, front: "shop" });
    const all = fronts(graph, plan, world);
    const goods = all.filter(({ item }) => isGoods(item));
    const awnings = all.filter(({ item }) => isAwning(item));
    expect(goods.length).toBeGreaterThan(5);
    expect(goods.length).toBeLessThan(awnings.length * GOODS_SHARE.value * 1.8);
    for (const { store, item } of goods) {
      const over = awnings.find((a) => a.store.at === store.at)!.item;
      for (const p of outline(item)) {
        expect(distanceTo(over, p.x, p.z)).toBeLessThan(0.01);
        expect(Math.abs(p.z)).toBeGreaterThan(4.3 / 2);
      }
      const main = fitFrontage(store.at, world, graph, plan.furniture);
      for (const other of "items" in main ? main.items : []) expect(overlap(item, other)).toBe(false);
    }
    // No room before the wall: none, the awnings there still.
    const tight = fronts(graph, plan, town({ d: 0.5, front: "shop" })).map(({ item }) => item);
    expect(tight.filter(isGoods)).toHaveLength(0);
    expect(tight.filter(isAwning).length).toBeGreaterThan(10);
  });
});

describe("the fences of wide roads (歩行者用の柵)", () => {
  const FENCED = { kind: "national" as const };
  /** A 16 m 国道 of two pieces meeting a 9 m street at x = 200, its pavements from 5 m to 8.5 m out. */
  const crossing = (pavement: [number, number] = [5, 8.5], cross = 9) => {
    const graph = new RoadGraph(
      [
        street([[0, 0], [200, 0]], 16, FENCED),
        street([[200, 0], [400, 0]], 16, FENCED),
        street([[200, 0], [200, 120]], cross),
        street([[200, 0], [200, -120]], cross),
      ],
      frame,
    ); // prettier-ignore
    const west = graph.segments.find((seg) => seg.line.width === 16 && seg.pts[0].x < 100)!;
    const signal = { seg: west, dir: 1 as const, kind: "signal" as const };
    const paving = (_x: number, z: number) => Math.abs(z) >= pavement[0] && Math.abs(z) < pavement[1];
    return { graph, west, signal, world: walkedTown(graph, { paving }) };
  };
  const panels = (graph: RoadGraph, plan: KerbsidePlan, world: KerbWorld) =>
    plan.fences.flatMap((slot) => {
      const fit = fitFence(slot, world, graph, plan.furniture);
      return "items" in fit ? fit.items : [];
    });

  it("lines the kerb up to 30 m back from a signal's junction, on both sides, its panels end to end", () => {
    const { graph, signal, world } = crossing();
    const plan = planKerbside(graph, { junctions: [signal] });
    const items = panels(graph, plan, world);
    const { height, width } = KERBSIDE_SPEC.fence;
    const { least, most } = CROSSING_FENCE_HEIGHT.value;
    expect(height).toBeGreaterThanOrEqual(least);
    expect(height).toBeLessThanOrEqual(most);
    const { inset, pitch, reach } = FENCE.value;
    expect(width).toBeLessThanOrEqual(pitch);
    for (const west of [true, false])
      for (const side of [1, -1]) {
        const row = items.filter((i) => i.x < 200 === west && Math.sign(i.z) === side);
        expect(row.length).toBeGreaterThan(10);
        for (const item of row) {
          // A quarter of a metre in from the kerb, its face to the road.
          expect(Math.abs(item.z)).toBeCloseTo(5 + inset, 1);
          expect(Math.sign(Math.cos(item.yaw))).toBe(-side);
          // The side edge is half the widest road there, 8 m from the junction's middle.
          const back = Math.abs(item.x - 200) - 8;
          expect(back).toBeLessThan(reach);
          expect(back - width / 2).toBeGreaterThan(1.2 + 1.2);
        }
        const xs = row.map((i) => i.x).toSorted((a, b) => a - b);
        for (const [i, x] of xs.slice(1).entries()) expect(x - xs[i]).toBeCloseTo(pitch, 1);
        for (const [i, a] of row.entries())
          for (const b of row.slice(i + 1)) expect(overlap(a, b)).toBe(false);
      }
    // The 9 m street is not wide, and a junction with neither a signal nor a crosswalk has none.
    for (const slot of plan.fences) expect(slot.seg.line.width).toBe(16);
    expect(planKerbside(graph).fences).toHaveLength(0);
  });

  it("leaves the crosswalks, the stops, the posts and what stands on the kerb open", () => {
    const { graph, west, signal, world } = crossing();
    const crossed = planKerbside(graph, {
      junctions: [signal],
      crosswalks: [{ seg: west, s: west.length - 20 }],
    });
    const open = panels(graph, planKerbside(graph, { junctions: [signal] }), world);
    const left = panels(graph, crossed, world);
    expect(left.length).toBeLessThan(open.length);
    const half = KERBSIDE_SPEC.fence.width / 2;
    for (const item of left.filter((i) => i.x < 200))
      expect(Math.abs(item.x - 180) - half).toBeGreaterThan(FENCE.value.crosswalk - 0.05);
    // A crosswalk alone brings the fence to its approach.
    expect(
      planKerbside(graph, { crosswalks: [{ seg: west, s: west.length - 12 }] }).fences.length,
    ).toBeGreaterThan(0);
    const post = { x: open[3].x + 0.4, z: open[3].z };
    const posted = panels(graph, planKerbside(graph, { junctions: [signal], furniture: [post] }), world);
    expect(posted).toHaveLength(open.length - 1);
    const stop = { x: 180, z: 5.5 };
    const stopped = panels(graph, planKerbside(graph, { junctions: [signal] }), {
      ...world,
      isByBusStop: (x, z, reach) => Math.hypot(x - stop.x, z - stop.z) < reach,
    });
    for (const item of stopped)
      expect(Math.hypot(item.x - stop.x, item.z - stop.z)).toBeGreaterThanOrEqual(FENCE.value.busStop);
    expect(stopped.length).toBeLessThan(open.length);
  });

  it("stands on pavements alone, clear of the line their walkers keep and of where they cross the street's mouth", () => {
    const { graph, signal, world } = crossing();
    const plan = planKerbside(graph, { junctions: [signal] });
    const items = panels(graph, plan, world);
    const walkers = new SidewalkNetwork(
      graph,
      [],
      () => null,
      () => true,
      world.isPaving,
    );
    // The game's own walkers, 5,000 steps about the junction from all of its corners.
    const car = { pos: new Vector3(1000, 0, 0), speed: 0, forward: new Vector3(1, 0, 0) };
    let nearest = Infinity;
    for (let id = 0; id < 40; id++) {
      const at = new Vector3(170 + (id % 2) * 60, 0, (id % 4 < 2 ? 1 : -1) * 6);
      const walk = walkers.attach(at, id)!;
      for (let step = 0; step < 1200; step++) {
        const { target } = walkers.advance(walk, 0.3, id, car, at);
        const way = target.clone().sub(at).setY(0);
        const isThere = way.length() < 0.3;
        at.copy(isThere ? target : at.clone().addScaledVector(way.normalize(), 0.3));
        for (const item of items) nearest = Math.min(nearest, distanceTo(item, at.x, at.z));
      }
    }
    // A body's half width, 0.25 m.
    expect(nearest).toBeGreaterThan(0.25);
    // No pavement, a narrow one, and the island between two carriageways.
    const noneOn = (paving: (x: number, z: number) => boolean) =>
      expect(panels(graph, plan, walkedTown(graph, { paving }))).toHaveLength(0);
    noneOn(() => false);
    noneOn((_x, z) => Math.abs(z) >= 5 && Math.abs(z) < 6.2);
    noneOn((_x, z) => Math.abs(z) < 8);
  });

  it("is the same from another origin and whatever order the streets come in", () => {
    const keys = (graph: RoadGraph) => {
      const seg = graph.segments.find((s) => s.line.width === 16)!;
      const isTo = (graph.nodes.get(seg.to)?.length ?? 0) >= 3;
      const signal = { seg, dir: (isTo ? 1 : -1) as 1 | -1, kind: "signal" as const };
      return planKerbside(graph, { junctions: [signal] })
        .fences.map((f) => `${f.key} ${f.panels.length}`)
        .toSorted();
    };
    const lines = crossing().graph.segments.map((seg) => seg.line);
    const first = keys(new RoadGraph(lines, frame));
    expect(first.length).toBeGreaterThan(8);
    expect(keys(new RoadGraph(lines.toReversed(), frame))).toEqual(first);
    expect(keys(new RoadGraph(lines, new LocalFrame(LAT0 + 0.004, LON0 - 0.006, 40)))).toEqual(first);
  });
});

describe("roadworks (工事用コーン)", () => {
  /** Twenty wide roads of 1.5 km each, 60 m apart: a roadworks is rare. */
  const roads = (width: number, more: Partial<RoadLine> = { kind: "national" }) =>
    Array.from({ length: 20 }, (_, i) =>
      street(
        [
          [0, i * 60 - 600],
          [1500, i * 60 - 600],
        ],
        width,
        more,
      ),
    );

  it("has the cones, the board and their spacing of the 保安施設 standard", () => {
    const { height, width, length, cones, pitch } = KERBSIDE_SPEC.roadworks;
    expect(pitch).toBeLessThanOrEqual(CONE_PITCH.value);
    expect((cones - 1) * pitch).toBeLessThan(length);
    expect(WORKS_SIGN.value.width).toBeLessThanOrEqual(width);
    expect(WORKS_SIGN.value.height).toBeLessThanOrEqual(height);
    const script = readFileSync(join(ROOT, "scripts/blender/kerbside_parts.py"), "utf8");
    expect(script).toContain(`CONE_H = rw["length"] / 2, ${CONE_HEIGHT.value}`);
  });

  it("stands about once in a few km of a wide road's kerb, bans or not, with the lane beside it clear", () => {
    const graph = new RoadGraph(roads(16), frame);
    // A parking ban keeps the cars away, not the road's own works.
    for (const seg of graph.segments) seg.rules = [{ code: 115, time: ALWAYS }];
    const plan = planKerbside(graph);
    expect(plan.kerb).toHaveLength(0);
    const km = (2 * graph.segments.reduce((sum, seg) => sum + seg.length, 0)) / 1000;
    const expected = km / ROADWORKS_EVERY.value;
    expect(plan.works.length).toBeGreaterThan(expected * 0.5);
    expect(plan.works.length).toBeLessThan(expected * 1.6);
    for (const slot of plan.works) {
      const fit = fitKerb(slot, town(), graph, plan.furniture);
      if (!("items" in fit)) throw new Error(fit.none);
      const [item] = fit.items;
      expect(item.kind).toBe("roadworks");
      const middle = graph.sample(slot.seg, slot.s).pos;
      const outs = outline(item).map((p) => Math.abs(p.z - middle.z));
      expect(Math.min(...outs)).toBeGreaterThanOrEqual(laneClearOf(slot.seg) - 0.02);
      expect(Math.max(...outs)).toBeLessThanOrEqual(roadsideEdge(slot.seg) + 0.02);
      // Its board (−Z) to the traffic that comes: it faces the way the near lane runs, east on the north side (−z).
      const side = Math.sign(item.z - middle.z);
      expect(Math.sign(Math.sin(item.yaw))).toBe(-side);
    }
    // None on a street that is not wide, nor where the lane reaches the kerb.
    expect(planKerbside(new RoadGraph(roads(9, { kind: "local" }), frame)).works).toHaveLength(0);
    expect(planKerbside(new RoadGraph(roads(4.3), frame)).works).toHaveLength(0);
  });

  it("keeps 30 m short of the junction its lane comes to, 5 m past the one it has left, and off crosswalks", () => {
    const graph = new RoadGraph(roads(16), frame);
    const free = planKerbside(graph).works;
    const crosswalks = free.map(({ seg, s }) => ({ seg, s: s + 10 }));
    expect(planKerbside(graph, { crosswalks }).works).toHaveLength(0);
    const first = free[0];
    const x = graph.sample(first.seg, first.s).pos.x + 20;
    const y = -graph.sample(first.seg, first.s).pos.z;
    const cut = roads(16).flatMap((line) => {
      const isIt = Math.abs((line.coords[1] - LAT0) / M_LAT - y) < 5;
      return isIt ? [street([[0, y], [x, y]], 16, { kind: "national" }), street([[x, y], [1500, y]], 16, { kind: "national" }), street([[x, y], [x, y + 25]], 4.3)] : [line];
    }); // prettier-ignore
    const joined = new RoadGraph(cut, frame);
    for (const slot of planKerbside(joined).works) {
      const { pos } = joined.sample(slot.seg, slot.s);
      const isIt = Math.abs(-pos.z - y) < 5;
      // Before it on the way its traffic runs (hx), or past it.
      const isAhead = Math.sign(x - pos.x) === Math.sign(slot.hx);
      const { ahead, behind } = ROADWORKS_CORNER.value;
      const half = KERBSIDE_SPEC.roadworks.length / 2;
      if (isIt) expect(Math.abs(pos.x - x)).toBeGreaterThan(7.9 + half + (isAhead ? ahead : behind));
    }
  });
});

describe("round the stations (駐輪ラック・タクシーのりば・周辺案内図)", () => {
  /** A 16 m 国道 with pavements `width` m wide from 5 m out (the walkers' line is found to half a metre), a 9 m street across it at x = 300, a station beside them. */
  const town16 = (width = 4, station = { x: 300, z: 60 }) => {
    const graph = new RoadGraph(
      [
        street([[0, 0], [300, 0]], 16, { kind: "national" }),
        street([[300, 0], [600, 0]], 16, { kind: "national" }),
        street([[300, 0], [300, 200]], 9),
      ],
      frame,
    ); // prettier-ignore
    const paving = (_x: number, z: number) => Math.abs(z) >= 5 && Math.abs(z) < 5 + width;
    const input = { stations: [{ ...station, name: "139.65,35.705" }] };
    return { graph, input, paving, world: walkedTown(graph, { paving }) };
  };
  const standingRacks = (graph: RoadGraph, plan: KerbsidePlan, world: KerbWorld) =>
    plan.racks.flatMap((slot) => {
      const fit = fitRack(slot, world, graph, plan);
      return "items" in fit ? [fit.items] : [];
    });

  it("has parts of the sizes the standards let them have", () => {
    const { bikeRack, taxiSign, mapBoard } = KERBSIDE_SPEC;
    const { length, width } = BICYCLE_SPACE.value;
    // Two bicycles side by side, `turn` off square to the kerb, are pitch · cos(turn) apart.
    expect(bikeRack.pitch * Math.cos(bikeRack.turn)).toBeGreaterThanOrEqual(width - 0.001);
    expect(sizeOf("bike").length).toBeLessThanOrEqual(length);
    expect(taxiSign.board).toBeLessThanOrEqual(TAXI_SIGN.value.side);
    expect(taxiSign.height).toBeLessThanOrEqual(TAXI_SIGN.value.top);
    expect(mapBoard.width).toBeLessThanOrEqual(MAP_BOARD.value.width);
    expect(mapBoard.face.height).toBeLessThanOrEqual(MAP_BOARD.value.height);
    expect(mapBoard.height).toBeLessThanOrEqual(MAP_BOARD.value.top);
    expect(mapBoard.face.bottom).toBeGreaterThanOrEqual(MAP_BOARD.value.foot);
  });

  it("puts racks on wide pavements 50–250 m from a station, 2 m left to walk on, bicycles in most of their places", () => {
    const { graph, input, world, paving } = town16();
    const plan = planKerbside(graph, input);
    const racks = standingRacks(graph, plan, world);
    expect(racks.length).toBeGreaterThan(10);
    const { from, to } = BIKE_RACK.value;
    const walkers = new SidewalkNetwork(
      graph,
      [],
      () => null,
      () => true,
      paving,
    );
    let bikes = 0;
    for (const [rack, ...parked] of racks) {
      expect(rack.kind).toBe("bikeRack");
      expect(new Set(parked.map((i) => i.kind))).toEqual(new Set(["bike"]));
      bikes += parked.length;
      const away = Math.hypot(rack.x - 300, rack.z - 60);
      expect(away).toBeGreaterThan(from - 10);
      expect(away).toBeLessThan(to + 10);
      const lines = Array.from(
        { length: 40 },
        (_, id) => walkers.attach(new Vector3(rack.x, 0, rack.z), id)!.lateral,
      );
      for (const item of [rack, ...parked]) {
        for (const p of outline(item)) {
          expect(paving(p.x, p.z), item.kind).toBe(true);
          expect(Math.abs(p.z) - 5, item.kind).toBeGreaterThanOrEqual(PAVEMENT_LEFT.value.other - 0.02);
          expect(Math.abs(p.z) - Math.max(...lines)).toBeGreaterThan(0.25);
          // The bicycles within the rack's own box.
          expect(distanceTo(rack, p.x, p.z)).toBeLessThan(0.02);
        }
      }
      for (const [i, a] of parked.entries())
        for (const b of parked.slice(i + 1)) expect(overlap(a, b)).toBe(false);
      // Their noses to the plots, as the model's hoops are turned.
      for (const bike of parked) expect(Math.sign(Math.cos(bike.yaw))).toBe(Math.sign(bike.z));
    }
    const { filled } = BIKE_RACK.value;
    const share = bikes / (racks.length * KERBSIDE_SPEC.bikeRack.bikes);
    expect(share).toBeGreaterThan(filled - 0.15);
    expect(share).toBeLessThan(Math.min(1, filled + 0.15));
    // A pavement under 3.5 m has none, nor a town without a station.
    const narrow = town16(3.4);
    expect(standingRacks(narrow.graph, planKerbside(narrow.graph, narrow.input), narrow.world)).toHaveLength(
      0,
    );
    expect(planKerbside(graph).racks).toHaveLength(0);
    // Nor where its walkers have no line on the pavement: they may walk anywhere on it.
    expect(standingRacks(graph, plan, { ...world, pavementWalk: () => null })).toHaveLength(0);
    expect(planKerbside(graph).stations).toHaveLength(0);
  });

  it("keeps the racks 5 m off corners and crosswalks, and 10 m off a bus stop", () => {
    const { graph, input, world } = town16();
    const { corner, busStop } = OCCUPANCY_APART.value;
    const half = KERBSIDE_SPEC.bikeRack.width / 2;
    const free = standingRacks(graph, planKerbside(graph, input), world).map(([rack]) => rack);
    // The junction's side edge is half the widest road there, 8 m from its middle.
    for (const rack of free) expect(Math.abs(rack.x - 300) - half).toBeGreaterThan(8 + corner - 0.1);
    const seg = graph.segments.find((s) => s.line.width === 16 && s.pts[0].x < 100)!;
    const s = free.filter((r) => r.x < 290)[0].x;
    const crossed = planKerbside(graph, { ...input, crosswalks: [{ seg, s }] });
    for (const [rack] of standingRacks(graph, crossed, world))
      expect(Math.abs(rack.x - s) - half).toBeGreaterThan(2 + corner - 0.2);
    const hydrant = { x: s, z: 5.6 };
    const watered = planKerbside(graph, { ...input, hydrants: [hydrant] });
    for (const [rack] of standingRacks(graph, watered, world))
      expect(distanceTo(rack, hydrant.x, hydrant.z)).toBeGreaterThanOrEqual(corner);
    const stopped = {
      ...world,
      isByBusStop: (x: number, _z: number, reach: number) => Math.abs(x - s) < reach,
    };
    for (const [rack] of standingRacks(graph, planKerbside(graph, input), stopped))
      expect(Math.abs(rack.x - s)).toBeGreaterThanOrEqual(busStop);
  });

  it("stands one タクシーのりば at the kerb of a wide road near the station, read both ways along the road", () => {
    const near = town16(3.6, { x: 260, z: 60 });
    const plan = planKerbside(near.graph, near.input);
    const taxis = plan.stations.filter((slot) => slot.kind === "taxiSign");
    expect(taxis).toHaveLength(1);
    const fit = fitStation(taxis[0], near.world, near.graph, plan);
    if (!("items" in fit)) throw new Error(fit.none);
    const [sign] = fit.items;
    expect(fit.items).toHaveLength(1);
    expect(Math.hypot(sign.x - 260, sign.z - 60)).toBeLessThan(TAXI_STAND.value.within + 4);
    // On the station's side of the road, between the kerb and the walkers (1.2 m in, less 0.3 m and a body).
    expect(sign.z).toBeGreaterThan(5);
    for (const p of outline(sign)) {
      expect(p.z).toBeGreaterThan(5);
      expect(p.z).toBeLessThan(5 + 1.2 - 0.3 - 0.25);
    }
    expect(Math.abs(Math.sin(sign.yaw))).toBeCloseTo(1, 2);
    // A post on the first spot: the next.
    const posted = planKerbside(near.graph, { ...near.input, furniture: [{ x: sign.x, z: sign.z }] });
    const moved = fitStation(posted.stations[0], near.world, near.graph, posted);
    if (!("items" in moved)) throw new Error(moved.none);
    expect(Math.hypot(moved.items[0].x - sign.x, moved.items[0].z - sign.z)).toBeGreaterThan(1);
    // Too far from a wide road: none.
    const far = town16(3.6, { x: 300, z: 180 });
    expect(planKerbside(far.graph, far.input).stations.some((slot) => slot.kind === "taxiSign")).toBe(false);
  });

  it("stands one 周辺案内図 or two near the station, apart, at the pavement's back and facing the walk", () => {
    const counts = new Set<number>();
    for (let k = 0; k < 12; k++) {
      const { graph, world, paving } = town16(3.6, { x: 240, z: 30 });
      const plan = planKerbside(graph, { stations: [{ x: 240, z: 30, name: `station ${k}` }] });
      const boards = plan.stations
        .filter((slot) => slot.kind === "mapBoard")
        .flatMap((slot) => {
          const fit = fitStation(slot, world, graph, plan);
          return "items" in fit ? fit.items : [];
        });
      counts.add(boards.length);
      for (const board of boards) {
        expect(Math.hypot(board.x - 240, board.z - 30)).toBeLessThan(MAP_BOARDS.value.within + 5);
        // Its face to the road, its back by the end of the paving.
        expect(Math.sign(Math.cos(board.yaw))).toBe(-Math.sign(board.z));
        const outs = outline(board).map((p) => Math.abs(p.z));
        expect(Math.max(...outs)).toBeGreaterThan(5 + 3.6 - 0.3);
        for (const p of outline(board)) expect(paving(p.x, p.z)).toBe(true);
        expect(Math.min(...outs) - 5).toBeGreaterThan(PAVEMENT_LEFT.value.other);
      }
      if (boards.length === 2)
        expect(Math.hypot(boards[0].x - boards[1].x, boards[0].z - boards[1].z)).toBeGreaterThan(20);
    }
    expect([...counts].toSorted()).toEqual([1, 2]);
  });

  it("makes the postboxes likelier there, and nothing else", () => {
    const count = (isByStation: boolean) => {
      const kinds = Array.from({ length: 30_000 }, (_, i) =>
        kindAt({ seed: seedOf(`p${i}`), isByCorner: false, isTidy: false, minor: true, isByStation }, "shop"),
      );
      return kinds;
    };
    const [away, near] = [count(false), count(true)];
    const boxes = (kinds: typeof near) => kinds.filter((k) => k === "postbox").length;
    const ratio = boxes(near) / boxes(away);
    expect(ratio).toBeGreaterThan(STATION_NEAR.value.postbox * 0.8);
    expect(ratio).toBeLessThan(STATION_NEAR.value.postbox * 1.2);
    for (const [i, kind] of away.entries()) if (kind) expect(near[i]).toBe(kind);
    const { graph, input } = town16();
    for (const slot of planKerbside(graph, input).frontage)
      expect(slot.isByStation).toBe(Math.hypot(slot.x - 300, slot.z - 60) < STATION_NEAR.value.within);
  });

  it("is the same from another origin and whatever order the streets come in", () => {
    const at = { lon: LON0 + 300 * M_LON, lat: LAT0 - 60 * M_LAT };
    const keys = (lines: RoadLine[], f: LocalFrame) => {
      const { x, z } = f.toLocal(at.lat, at.lon, f.origin.h);
      const plan = planKerbside(new RoadGraph(lines, f), { stations: [{ x, z, name: "s" }] });
      const earth = (seg: KerbsidePlan["racks"][number]["seg"], s: number) =>
        `${seg.line.coords[0]}:${s.toFixed(1)}`;
      return [
        ...plan.racks.map((r) => r.key),
        ...plan.stations.map((p) => `${p.key} ${p.spots.map((q) => `${earth(q.seg, q.s)}${q.side}`).join()}`),
      ].toSorted();
    };
    const lines = town16().graph.segments.map((seg) => seg.line);
    const first = keys(lines, frame);
    expect(first.length).toBeGreaterThan(10);
    expect(keys(lines.toReversed(), frame)).toEqual(first);
    for (const [dLat, dLon] of [
      [0.001, -0.001],
      [0.004, -0.006],
      [-0.007, 0.005],
    ])
      expect(keys(lines, new LocalFrame(LAT0 + dLat, LON0 + dLon, 40))).toEqual(first);
  });
});

describe("カーブミラー", () => {
  // A T: a 4.3 m street from the south ends at a 4.3 m street running east-west (z falls to the north).
  const tee = (stemWidth = 4.3, crossWidth = 4.3) => [
    street([[0, 0], [100, 0]], crossWidth),
    street([[100, 0], [200, 0]], crossWidth),
    street([[100, 0], [100, -120]], stemWidth),
  ]; // prettier-ignore
  const stemOf = (graph: RoadGraph) =>
    graph.segments.find((seg) => seg.line.coords[0] === seg.line.coords[2])!;
  const nodeOf = (graph: RoadGraph) => {
    const stem = stemOf(graph);
    return (graph.nodes.get(stem.from)?.length ?? 0) >= 3 ? stem.from : stem.to;
  };
  /** The junctions' approaches as TrafficControl gives them: arriving at the junction from the stem. */
  const arriving = (graph: RoadGraph, kind: "signal" | "stop") => {
    const stem = stemOf(graph);
    return [{ seg: stem, dir: (stem.to === nodeOf(graph) ? 1 : -1) as 1 | -1, kind }];
  };
  const mirrorsOf = (lines: RoadLine[], junctions: "none" | "signal" | "stop" = "stop", f = frame) => {
    const graph = new RoadGraph(lines, f);
    const input = junctions === "none" ? {} : { junctions: arriving(graph, junctions) };
    return { graph, plan: planKerbside(graph, input) };
  };

  it("stands across the crossed street from a narrow street's mouth, a mirror to each arm, turned to the driver", () => {
    // Whether one stands is drawn: over many places on the earth, most T's with a 一時停止 have one.
    let seen = 0;
    const faceCounts = new Set<number>();
    for (let k = 0; k < 40; k++) {
      const f = new LocalFrame(LAT0 + k * 0.01, LON0, 40);
      const lines = tee().map((l) => ({ ...l, coords: l.coords.map((c, i) => (i % 2 ? c + k * 0.01 : c)) }));
      const { graph, plan } = mirrorsOf(lines, "stop", f);
      if (plan.mirrors.length === 0) continue;
      seen++;
      expect(plan.mirrors).toHaveLength(1);
      const [m] = plan.mirrors;
      expect(m.why).toBe("stop");
      const stem = stemOf(graph);
      const node = stem.from === nodeOf(graph) ? stem.pts[0] : stem.pts[stem.pts.length - 1];
      // North of the crossed street (the stem comes from the south, z > 0), beyond its edge.
      expect(m.z - node.z).toBeCloseTo(-(4.3 / 2 + 0.35), 1);
      // One mirror or two. Each faces back south; one alone is turned east, to the arm on the right of a
      // driver coming north out of the stem; two are turned one east and one west.
      faceCounts.add(m.faces.length);
      for (const yaw of m.faces) expect(Math.cos(yaw)).toBeGreaterThan(0.3);
      if (m.faces.length === 1) expect(Math.sin(m.faces[0])).toBeGreaterThan(0);
      else expect(Math.sign(Math.sin(m.faces[0]))).toBe(-Math.sign(Math.sin(m.faces[1])));
    }
    expect(seen).toBeGreaterThan(40 * MIRROR_RULE.value.stop - 12);
    expect(seen).toBeLessThan(40);
    expect([...faceCounts].toSorted()).toEqual([1, 2]);
  });

  it("leans each mirror down so the driver in the mouth sees the cars coming along its arm, not the sky", () => {
    // A mirror 3 m up over the north edge, the driver's eye 6.5 m south of it, an arm running east.
    const p = new Vector3(0, 0, 0);
    const driver = new Vector3(0, 0, 6.5);
    const arm = new Vector3(25, 0, 2.5);
    const { yaw, tilt } = mirrorAim(p, driver, arm);
    // Face: (cos tilt · sin yaw, −sin tilt, cos tilt · cos yaw). Reflecting the ray from the eye to the
    // mirror's middle must send it along the arm, to what comes 1 m up.
    const n = new Vector3(Math.cos(tilt) * Math.sin(yaw), -Math.sin(tilt), Math.cos(tilt) * Math.cos(yaw));
    const { eye, target } = MIRROR_AIM.value;
    const inRay = new Vector3(p.x - driver.x, MIRROR_MIDDLE - eye, p.z - driver.z).normalize();
    const out = inRay.clone().sub(n.clone().multiplyScalar(2 * inRay.dot(n)));
    const want = new Vector3(arm.x - p.x, target - MIRROR_MIDDLE, arm.z - p.z).normalize();
    expect(out.distanceTo(want)).toBeLessThan(1e-9);
    // Down by some degrees (the eye is 1.8 m below, the arm's cars 2 m below at 25 m): not level, not steep.
    expect(tilt).toBeGreaterThan((4 * Math.PI) / 180);
    expect(tilt).toBeLessThan((20 * Math.PI) / 180);
    // Every planned mirror leans down so, one lean to each face.
    for (let k = 0; k < 20; k++) {
      const { plan } = mirrorsOf(tee(), "stop", new LocalFrame(LAT0, LON0 + k * 0.0005, 40));
      for (const m of plan.mirrors) {
        expect(m.tilts).toHaveLength(m.faces.length);
        for (const t of m.tilts) expect(t).toBeGreaterThan(0.05);
      }
    }
  });

  it("never leans a mirror so far that its glass meets the pole, however nearly ahead the arm opens", () => {
    const { leanMost } = MIRROR_AIM.value;
    const most = (leanMost * Math.PI) / 180;
    const driver = new Vector3(0, 0, 6.5);
    // Arms from square across the driver's way (0°) to nearly straight ahead (75°).
    const leans = [0, 30, 50, 65, 75].map((deg) => {
      const a = (deg * Math.PI) / 180;
      return mirrorAim(new Vector3(0, 0, 0), driver, new Vector3(25 * Math.cos(a), 0, -25 * Math.sin(a)))
        .tilt;
    });
    for (const lean of leans) expect(lean).toBeLessThanOrEqual(most);
    expect(leans.at(-1)).toBeCloseTo(most, 9);
    // One mirror alone hangs before the pole: the lower edge of its glass stays in front of it.
    const { diameter, out } = KERBSIDE_SPEC.mirrorFace.mirror;
    const POLE_RADIUS = 0.038;
    const lowerEdge = out * Math.cos(most) - (diameter / 2) * Math.sin(most);
    expect(lowerEdge).toBeGreaterThan(POLE_RADIUS);
  });

  it("stands at no signal's junction, and not where the stem or the crossed street is wide", () => {
    const count = (lines: RoadLine[], junctions: "none" | "signal" | "stop") => {
      let n = 0;
      for (let k = 0; k < 30; k++) {
        const moved = lines.map((l) => ({
          ...l,
          coords: l.coords.map((c, i) => (i % 2 ? c + k * 0.01 : c)),
        }));
        n += mirrorsOf(moved, junctions, new LocalFrame(LAT0 + k * 0.01, LON0, 40)).plan.mirrors.length;
      }
      return n;
    };
    expect(count(tee(), "stop")).toBeGreaterThan(10);
    expect(count(tee(), "none")).toBeGreaterThan(3);
    expect(count(tee(), "signal")).toBe(0);
    expect(count(tee(9), "stop")).toBe(0);
    expect(count(tee(4.3, 19.5), "stop")).toBe(0);
    // A street going straight on is not the stem: of a T, only the street ending at the other.
    for (let k = 0; k < 30; k++) {
      const { plan } = mirrorsOf(tee(), "none", new LocalFrame(LAT0, LON0 + k * 0.001, 40));
      expect(plan.mirrors.length).toBeLessThanOrEqual(1);
    }
  });

  it("is the same from another origin and whatever order the streets come in", () => {
    const xs = [0, 60, 100, 140, 180, 220, 260, 300, 400];
    const lines = [
      ...xs.slice(1).map((x, i) => street([[xs[i], 0], [x, 0]], 4.3)),
      ...[60, 140, 220, 300].map((x) => street([[x, 0], [x, -100]], 4.3)),
      ...[100, 180, 260].map((x) => street([[x, 0], [x, 100]], 4.3)),
    ]; // prettier-ignore
    const keys = (graph: RoadGraph) =>
      planKerbside(graph)
        .mirrors.map((m) => `${m.key} ${m.faces.length}`)
        .toSorted();
    const first = keys(new RoadGraph(lines, frame));
    expect(first.length).toBeGreaterThan(0);
    expect(keys(new RoadGraph(lines.toReversed(), frame))).toEqual(first);
    expect(keys(new RoadGraph(lines, new LocalFrame(LAT0 + 0.004, LON0 - 0.006, 40)))).toEqual(first);
  });

  it("slides along the edge off a post or a building, never onto a carriageway, and gives up where nothing is open", () => {
    let fitted = 0;
    for (let k = 0; k < 40; k++) {
      const { graph, plan } = mirrorsOf(tee(), "stop", new LocalFrame(LAT0, LON0 + k * 0.0005, 40));
      for (const slot of plan.mirrors) {
        const open = fitMirror(slot, town(), graph, plan.furniture);
        if (!("items" in open)) throw new Error("no mirror on open ground");
        fitted++;
        const [pole, ...faces] = open.items;
        expect(pole.kind).toBe("mirrorPole");
        expect(faces.map((f) => f.kind)).toEqual(slot.faces.map(() => "mirrorFace"));
        expect([pole.x, pole.z]).toEqual([slot.x, slot.z]);
        // Two side by side on the pole's bar, each turned outwards: the two discs do not meet. One alone
        // hangs before the pole.
        const { diameter, out } = KERBSIDE_SPEC.mirrorFace.mirror;
        const rim = diameter / 2 + 0.03;
        const along = (v: { x: number; z: number }) => v.x * Math.cos(pole.yaw) - v.z * Math.sin(pole.yaw);
        if (faces.length === 1) expect(Math.hypot(faces[0].hang!.x, faces[0].hang!.z)).toBe(0);
        for (const face of faces.length > 1 ? faces : []) {
          const turned = Math.sin(face.yaw - pole.yaw);
          const centre = along(face.hang!) + turned * out;
          expect(Math.sign(centre)).toBe(Math.sign(turned));
          expect(Math.abs(centre)).toBeGreaterThan(rim * Math.cos(face.yaw - pole.yaw));
        }
        // A building on the first site: the pole moves along the edge.
        const built = {
          ...town(),
          isOpen: (x: number, z: number) => Math.hypot(x - slot.x, z - slot.z) > 0.3,
        };
        const moved = fitMirror(slot, built, graph, plan.furniture);
        if (!("items" in moved)) throw new Error("no mirror beside the building");
        expect(Math.hypot(moved.items[0].x - slot.x, moved.items[0].z - slot.z)).toBeGreaterThan(0.3);
        expect(graph.carriagewaysAt(new Vector3(moved.items[0].x, 0, moved.items[0].z), 0.05)).toHaveLength(
          0,
        );
        expect(fitMirror(slot, { ...town(), isOpen: () => false }, graph, plan.furniture)).toEqual({
          none: "blocked",
        });
      }
    }
    expect(fitted).toBeGreaterThan(10);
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
      part("ParkedBikeFar", ["TintBike", "BikeMetal"]),
      part("KeiWagon", ["TintCar", "CarGlass"]),
      part("KeiWagonFar", ["TintCar", "CarGlass"]),
      part("PotPlant", ["TintPot", "Leaf"]),
      part("Planter", ["TintPot"]),
      part("AirCon", ["TintAircon"]),
      part("GarbageNet", ["TintNet"]),
      part("GarbageBox", ["TintNet", "NetFrame"]),
      part("NoboriPole", ["NoboriMetal"]),
      part("StandBoard", ["BoardFrame"]),
      part("PostBox", ["PostRed"]),
      part("MirrorPole", ["MirrorOrange"]),
      part("MirrorHead", ["MirrorOrange"]),
    );
    for (const name of [
      "VendingDisplayA",
      "VendingDisplayB",
      "NoboriFlagA",
      "NoboriFlagB",
      "StandBoardFace",
      "AwningRed",
      "AwningGreen",
      "AwningPlain",
      "Shutter",
      "GoodsFruit",
      "GoodsWagon",
      "Fence",
      "Roadworks",
      "BikeRack",
      "TaxiSign",
      "MapBoard",
      "MirrorGlass",
    ]) {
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
    inputOf: (graph: RoadGraph) => KerbsideInput = () => ({}),
  ) => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const scene = new Scene();
    const stops: Array<{ x: number; z: number }> = [];
    const kerbside = new Kerbside(scene, world, {
      groundAt: () => 10,
      wall: () => ({ d: 5, front: "shop" }),
      isPaving: () => false,
      isRoad: () => false,
      isOtherFront: () => false,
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
    const rebuild = () => kerbside.rebuildAsync(graph, inputOf(graph), new FrameWork());
    await rebuild();
    const camera = new PerspectiveCamera();
    camera.position.copy(eye);
    let now = 10_000;
    /**
     * Frames until every place in reach is judged. Judging takes JUDGE_MS of real time a frame, so a slow
     * runner (CI) judged fewer places in 60 frames and a later run() put up new things: the clock stands
     * still here, and each frame judges every place due, on any machine.
     */
    const run = (frames = 60) => {
      const clock = vi.spyOn(performance, "now").mockReturnValue(0);
      try {
        for (let i = 0; i < frames; i++) kerbside.update(camera, (now += 600));
      } finally {
        clock.mockRestore();
      }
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
      // The のぼり, the boards and the pots have none.
      expect(handles).toHaveLength(before.filter((t) => SOLID.has(t.kind)).length);
      expect(before.some((t) => !SOLID.has(t.kind))).toBe(true);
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
      const solid = kerbside.things().filter((t) => SOLID.has(t.kind)).length;
      const count = () => {
        let k = 0;
        world.forEachCollider(() => k++);
        return k;
      };
      expect(count()).toBe(solid);
      GRAPHICS.settings.kerbside = "off";
      run(3);
      expect([kerbside.things().length, count(), kerbside.stats().drawCalls]).toEqual([0, 0, 0]);
      GRAPHICS.settings.kerbside = "simple";
      run();
      expect([kerbside.things().length, count()]).toEqual([n, solid]);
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
    "merges the fittings into the shipped kerbside meshes, leaving the distant machines and lit windows alone",
    as("full", async () => {
      const draco: DracoModule = await createRequire(import.meta.url)("draco3dgltf").createDecoderModule({});
      const loader = new GLTFLoader().setDRACOLoader({ decode: async (data) => decodeDraco(draco, data) });
      vi.stubGlobal("createImageBitmap", async () => ({ width: 1, height: 1 }));
      try {
        const { scene: kerbside } = await loader.parseAsync(
          readFileSync(join(ROOT, "public/models/kerbside.glb")),
        );
        const standIns = await models();
        const { scene } = await setUp(ew(4.3), { models: async () => ({ ...standIns, kerbside }) });
        const parts = scene.children.filter(
          (m): m is InstancedMesh => m instanceof Mesh && "isInstancedMesh" in m,
        );
        const machine = texturedParts(kerbside.getObjectByName("Vending")!).find(
          ({ material }) => material.name === "StreetParts",
        )!;
        const detail = kerbsideDetail("vending", machine.material.name)!;
        const windows = parts.filter(
          ({ material }) => (material as MeshStandardMaterial).name === "VendingDisplay",
        );
        expect(windows).toHaveLength(4);
        expect(windows.every(({ geometry }) => geometry.index!.count === 6)).toBe(true);
        for (const near of [true, false]) {
          const count = machine.geometry.index!.count + (near ? detail.index!.count : 0);
          const matches = parts.filter(
            (m) =>
              m.castShadow === near && m.material === machine.material && m.geometry.index!.count === count,
          );
          expect(matches).toHaveLength(1);
        }
        for (const name of ["KeiWagon", "KeiWagonFar"]) {
          const wheel = texturedParts(kerbside.getObjectByName(name)!).find(
            ({ material }) => material.name === "StreetParts",
          )!;
          const close = name === "KeiWagon";
          const extra = close ? kerbsideDetail("kei", wheel.material.name)!.index!.count : 0;
          const matches = parts.filter(
            (m) =>
              m.material === machine.material &&
              m.geometry.index!.count === wheel.geometry.index!.count + extra,
          );
          expect(matches, name).toHaveLength(close ? 1 : 2);
        }
      } finally {
        vi.unstubAllGlobals();
      }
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
      // Two groups (near with shadows, far) of 37 kinds' parts and 2 windows, the finer bicycle and van (2 parts each), and the light
      // on the ground.
      expect(shown()).toHaveLength(2 * 39 + 4 + 1);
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
      // (A shutter still lies flat on it.)
      expect(kerbside.things().filter((t) => t.kind !== "shutter")).toHaveLength(0);
    }),
  );

  it(
    "judges the places by a tree that came again, and none further off",
    as("full", async () => {
      const asked: number[] = [];
      let trunks: Array<{ x: number; z: number; radius: number }> = [];
      const { kerbside, run } = await setUp(ew(9), {
        trees: (x, z, reach) => {
          asked.push(x);
          return trunks.filter((t) => Math.hypot(t.x - x, t.z - z) < reach);
        },
      });
      const first = kerbside.things();
      const one = first.find((t) => t.x > 60 && t.x < 140 && t.kind === "vending") ?? first[0];
      expect(new Set(asked).size).toBeGreaterThan(10);
      asked.length = 0;
      run();
      expect(asked).toHaveLength(0);
      trunks = [{ x: one.x, z: one.z, radius: 0.3 }];
      kerbside.treesChanged(trunks);
      run();
      // It made way, and so did nothing out of the trunk's reach.
      const by = (t: { x: number; z: number }) => Math.hypot(t.x - one.x, t.z - one.z);
      const after = kerbside.things();
      expect(after.some((t) => t.kind === one.kind && by(t) < 0.05)).toBe(false);
      expect(asked.length).toBeGreaterThan(0);
      for (const x of asked) expect(Math.abs(x - one.x)).toBeLessThan(40);
      expect(after.filter((t) => by(t) > 80)).toEqual(first.filter((t) => by(t) > 80));
    }),
  );

  it(
    "lets a minor place's small things make way for what stands at a main place where the two meet",
    as("full", async () => {
      const homes = ["pot", "planter", "aircon", "garbageNet", "garbageBox"];
      const { kerbside } = await setUp(ew(4.3), { wall: () => ({ d: 6.8, front: "house" }) });
      const things = kerbside.things();
      expect(things.some((t) => t.kind === "kei" || t.kind === "sedan")).toBe(true);
      expect(things.some((t) => homes.includes(t.kind))).toBe(true);
      for (const [i, a] of things.entries())
        for (const b of things.slice(i + 1)) expect(overlap(a, b), `${a.kind} ${b.kind}`).toBe(false);
    }),
  );

  it(
    "hangs the awnings over what stands before a shop, its hem at its height over the highest ground under it",
    as("full", async () => {
      // The ground falls 5 cm a metre to the north: its height at the awning's back is not that at its front.
      const groundAt = (_x: number, z: number) => 10 + z * 0.05;
      const { world, scene, kerbside } = await setUp(ew(4.3), { groundAt });
      const things = kerbside.things();
      const hung = things.filter((t) => HUNG.has(t.kind));
      const under = things.filter((t) => !HUNG.has(t.kind));
      expect(hung.length).toBeGreaterThan(10);
      expect(hung.some((a) => under.some((t) => overlap(a, t)))).toBe(true);
      for (const t of hung) expect(t.y).toBeGreaterThanOrEqual(groundAt(t.x, t.z));
      for (const [i, a] of under.entries())
        for (const b of under.slice(i + 1)) expect(overlap(a, b), `${a.kind} ${b.kind}`).toBe(false);
      let solid = 0;
      world.forEachCollider(() => solid++);
      expect(solid).toBe(things.filter((t) => SOLID.has(t.kind)).length);
      expect(hung.some((t) => SOLID.has(t.kind))).toBe(false);
      // One mesh holds all of a kind, however far they stand: one draw call.
      const isFar = hung.map((t) => Math.hypot(t.x - 100, t.z) > 60);
      expect(new Set(isFar).size).toBe(2);
      const meshes = scene.children.filter((o) => (o as InstancedMesh).isInstancedMesh && o.visible);
      const drawn = new Set(meshes.map((mesh) => (mesh as InstancedMesh).count));
      const { instances } = kerbside.stats();
      for (const kind of HUNG) if (instances[kind] > 0) expect(drawn).toContain(instances[kind]);
    }),
  );

  it(
    "runs a fence on past the trees at the kerb, and its panels stop a car",
    as("full", async () => {
      const lines = [
        street([[0, 0], [200, 0]], 16, { kind: "national" }),
        street([[200, 0], [400, 0]], 16, { kind: "national" }),
        street([[200, 0], [200, 120]], 9),
      ]; // prettier-ignore
      const isPaving = (_x: number, z: number) => Math.abs(z) >= 5 && Math.abs(z) < 8.5;
      const trunks = [170, 178, 186].map((x) => ({ x, z: 5.6, radius: 0.15 }));
      const trees = (x: number, z: number, reach: number) =>
        trunks.filter((t) => Math.hypot(t.x - x, t.z - z) < reach);
      const crosswalk = (graph: RoadGraph) => {
        const seg = graph.segments.find((s) => s.line.width === 16 && s.pts[0].x < 100)!;
        return { crosswalks: [{ seg, s: seg.length - 12 }] };
      };
      const eye = new Vector3(170, 12, 0);
      const free = await setUp(lines, { isPaving }, eye, crosswalk);
      const treed = await setUp(lines, { isPaving, trees }, eye, crosswalk);
      const fences = (k: Kerbside) => k.things().filter((t) => t.kind === "fence");
      const all = fences(free.kerbside);
      const left = fences(treed.kerbside);
      expect(all.length).toBeGreaterThan(10);
      // Each trunk takes the one or two panels beside it.
      expect(left.length).toBeGreaterThanOrEqual(all.length - 6);
      expect(left.length).toBeLessThan(all.length);
      for (const item of left)
        for (const t of trunks) expect(distanceTo(item, t.x, t.z)).toBeGreaterThan(0.3);
      let solid = 0;
      treed.world.forEachCollider(() => solid++);
      expect(solid).toBe(treed.kerbside.things().filter((t) => SOLID.has(t.kind)).length);
      expect(SOLID.has("fence") && SOLID.has("roadworks")).toBe(true);
    }),
  );

  it(
    "opens the fence round a タクシーのりば, whichever was judged first, and has the racks before the bicycles by the walls",
    as("full", async () => {
      const lines = [
        street([[0, 0], [200, 0]], 16, { kind: "national" }),
        street([[200, 0], [400, 0]], 16, { kind: "national" }),
        street([[200, 0], [200, 120]], 9),
      ]; // prettier-ignore
      const isPaving = (_x: number, z: number) => Math.abs(z) >= 5 && Math.abs(z) < 8.7;
      const wall: KerbsideDeps["wall"] = () => ({ d: 0.8, front: "shop" });
      const eye = new Vector3(170, 12, 0);
      const withStation = (graph: RoadGraph) => {
        const seg = graph.segments.find((s) => s.line.width === 16 && s.pts[0].x < 100)!;
        return {
          crosswalks: [{ seg, s: seg.length - 12 }],
          stations: [{ x: 172, z: 30, name: "139.65,35.705" }],
        };
      };
      const { kerbside } = await setUp(lines, { isPaving, wall }, eye, withStation);
      const things = kerbside.things();
      const signs = things.filter((t) => t.kind === "taxiSign");
      expect(signs).toHaveLength(1);
      const fences = things.filter((t) => t.kind === "fence");
      expect(fences.length).toBeGreaterThan(5);
      for (const f of fences)
        expect(Math.hypot(f.x - signs[0].x, f.z - signs[0].z)).toBeGreaterThanOrEqual(TAXI_STAND.value.fence);
      expect(things.some((t) => t.kind === "bikeRack")).toBe(true);
      expect(things.some((t) => t.kind === "mapBoard")).toBe(true);
      const onGround = things.filter((t) => !HUNG.has(t.kind));
      const racks = onGround.filter((t) => t.kind === "bikeRack");
      for (const rack of racks)
        for (const other of onGround)
          if (other.kind !== "bikeRack" && other.kind !== "bike") expect(overlap(rack, other)).toBe(false);
    }),
  );

  it(
    "has the riders and the self-driving cars take a roadworks for two parked cars, its right side theirs",
    as("full", async () => {
      const lines = Array.from({ length: 12 }, (_, i) =>
        street([[0, i * 30 - 180], [400, i * 30 - 180]], 16, { kind: "national" }),
      ); // prettier-ignore
      let seen = 0;
      for (let k = 0; k < 8 && seen === 0; k++) {
        const moved = lines.map((l) => ({
          ...l,
          coords: l.coords.map((c, i) => (i % 2 ? c + k * 0.0004 : c)),
        }));
        const ban = (graph: RoadGraph) => {
          for (const seg of graph.segments) seg.rules = [{ code: 115, time: ALWAYS }];
          return {};
        };
        // Uphill to the east, 4 %: the whole row stands on the road.
        const groundAt = (x: number) => 10 + x * 0.04;
        const { kerbside, scene, run } = await setUp(moved, { groundAt }, new Vector3(200, 12, -k * 44), ban);
        const works = kerbside.things().filter((t) => t.kind === "roadworks");
        const cars = kerbside.roadCars();
        expect(cars).toHaveLength(2 * works.length);
        seen = works.length;
        for (const item of works) {
          const own = cars.filter((c) => Math.hypot(c.position.x - item.x, c.position.z - item.z) < 4.6);
          expect(own).toHaveLength(2);
          const left = { x: Math.cos(item.yaw), z: -Math.sin(item.yaw) };
          for (const { position } of own) {
            const aside = (position.x - item.x) * left.x + (position.z - item.z) * left.z;
            expect(aside - 0.92).toBeCloseTo(-KERBSIDE_SPEC.roadworks.width / 2, 6);
          }
        }
        const at = new Matrix4();
        for (const mesh of scene.children as InstancedMesh[]) {
          const isWorks = mesh.isInstancedMesh && mesh.visible && mesh.count === works.length;
          if (!isWorks) continue;
          for (let i = 0; i < mesh.count; i++) {
            mesh.getMatrixAt(i, at);
            const end = new Vector3(0, 0, -KERBSIDE_SPEC.roadworks.length / 2).applyMatrix4(at);
            const isRow = works.some((w) => Math.hypot(w.x - end.x, w.z - end.z) < 4.5);
            if (isRow) expect(Math.abs(end.y - groundAt(end.x))).toBeLessThan(0.02);
          }
        }
        const keys = new Set(cars.map((c) => c.key));
        expect(keys.size).toBe(cars.length);
        run(3);
        // The same keys later on (more may have come: places are judged by the clock).
        const later = new Set(kerbside.roadCars().map((c) => c.key));
        for (const key of keys) expect(later.has(key)).toBe(true);
      }
      expect(seen).toBeGreaterThan(0);
    }),
  );

  it(
    "stands a カーブミラー at a narrow T, before anything else there, its pole alone solid",
    as("full", async () => {
      const lines = [street([[0, 0], [100, 0]], 4.3), street([[100, 0], [200, 0]], 4.3), street([[100, 0], [100, -120]], 4.3)]; // prettier-ignore
      let found = 0;
      for (let k = 0; k < 12 && found === 0; k++) {
        const moved = lines.map((l) => ({
          ...l,
          coords: l.coords.map((c, i) => (i % 2 ? c + k * 0.0003 : c)),
        }));
        const { world, kerbside } = await setUp(moved, {}, new Vector3(100, 12, -k * 33));
        const things = kerbside.things();
        const poles = things.filter((t) => t.kind === "mirrorPole");
        const faces = things.filter((t) => t.kind === "mirrorFace");
        found = poles.length;
        if (poles.length === 0) continue;
        // One or two mirrors to a pole.
        expect(faces.length).toBeGreaterThanOrEqual(poles.length);
        expect(faces.length).toBeLessThanOrEqual(2 * poles.length);
        let solid = 0;
        world.forEachCollider(() => solid++);
        expect(solid).toBe(things.filter((t) => SOLID.has(t.kind)).length);
      }
      expect(found).toBeGreaterThan(0);
    }),
  );
});

describe("a model's parts", () => {
  it("are one mesh for each material, with the picture's coordinates kept", async () => {
    const part = (...names: string[]) => {
      const root = new Group();
      for (const name of names) {
        const material = new MeshStandardMaterial();
        material.name = name;
        root.add(new Mesh(new BoxGeometry(1, 1, 1), material));
      }
      return root;
    };
    const parts = texturedParts(part("TintBike", "StreetParts", "TintBike"), 0.5);
    expect(parts.map((p) => p.material.name)).toEqual(["TintBike", "StreetParts"]);
    expect(parts[0].geometry.getAttribute("uv").count).toBe(48);
    parts[0].geometry.computeBoundingBox();
    expect(parts[0].geometry.boundingBox!.min.y).toBeCloseTo(0);
  });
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

  it("keeps all 26 sets of street fittings inside the collision envelopes and the existing texture sheets", () => {
    const nodes = {
      kei: "KeiWagon",
      vending: "Vending",
      bin: "RecycleBin",
      bike: "ParkedBike",
      pot: "PotPlant",
      planter: "Planter",
      aircon: "AirCon",
      garbageNet: "GarbageNet",
      garbageBox: "GarbageBox",
      noboriA: "NoboriPole",
      noboriB: "NoboriPole",
      standBoard: "StandBoard",
      postbox: "PostBox",
      awningRed: "AwningRed",
      awningGreen: "AwningGreen",
      awningPlain: "AwningPlain",
      shutter: "Shutter",
      goodsFruit: "GoodsFruit",
      goodsWagon: "GoodsWagon",
      fence: "Fence",
      roadworks: "Roadworks",
      bikeRack: "BikeRack",
      taxiSign: "TaxiSign",
      mapBoard: "MapBoard",
      mirrorPole: "MirrorPole",
      mirrorFace: "MirrorHead",
    } satisfies Record<Exclude<KerbKind, "sedan">, string>;
    for (const [kind, name] of Object.entries(nodes) as [KerbKind, string][]) {
      const node = json.nodes.find((n: { name: string }) => n.name === name);
      const materials: string[] = json.meshes[node.mesh].primitives.map(
        (p: { material: number }) => json.materials[p.material].name,
      );
      const fitted = materials.flatMap((material) => {
        const g = kerbsideDetail(kind, material);
        if (!g) return [];
        const faces = g.index!.count / 3;
        expect(faces, kind).toBeGreaterThan(0);
        expect(faces, kind).toBeLessThanOrEqual(material === "StreetsideSigns" ? 72 : 512);
        return [g];
      });
      expect(fitted, kind).toHaveLength(1);
      const [g] = fitted;
      const { width, height, ...size } = KERBSIDE_SPEC[specOf(kind)];
      const depth = "length" in size ? size.length : size.depth;
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      expect(Math.max(-min.x, max.x), kind).toBeLessThanOrEqual(width / 2 + 1e-6);
      expect(Math.max(-min.z, max.z), kind).toBeLessThanOrEqual(depth / 2 + 1e-6);
      expect(min.y, kind).toBeGreaterThanOrEqual(-1e-6);
      expect(max.y, kind).toBeLessThanOrEqual(height + 1e-6);
      expect(
        g.getAttribute("uv").array.every((v) => v > 0 && v < 1),
        kind,
      ).toBe(true);
      expect(g.getAttribute("normal").array.every(Number.isFinite), kind).toBe(true);
    }
  });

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
    const signs = readFileSync(join(ROOT, "scripts/textures/streetside_textures.py"), "utf8");
    const body = signs.replace(/"""[\s\S]*?"""/g, "").replace(/^\s*#.*$/gm, "");
    const printed = [...body.matchAll(/"([^"]*[぀-ヿ一-鿿][^"]*)"/g)].map((m) => m[1]);
    expect([...new Set(printed)].toSorted()).toEqual(
      [
        "100円",
        "400円",
        "800円",
        "900円",
        "コーヒー",
        "タクシーのりば",
        "ランチ",
        "営業中",
        "駅",
        "周辺案内図",
        "現在地",
        "大売出し",
        "日替わり定食",
        "本日のおすすめ",
        "定休日",
        "工事中",
        "特売",
      ].toSorted(),
    );
    // The glb's images: the windows, the one sheet of everything else printed, and three with no writing at all
    // (scripts/textures/street_wear.py): the samples of paint, steel and leaves, the van's skin, their roughness.
    expect(json.images.map((i: { name: string }) => i.name).toSorted()).toEqual([
      "kei_rough",
      "kei_skin",
      "street_parts",
      "street_parts_rough",
      "streetside_signs",
      "vending_display",
    ]);
  });
});

it("reads beginsAt beyond the road's edge on a street without walkers beside it", () => {
  const graph = new RoadGraph([ew(4.3)], frame);
  const slot = planKerbside(graph).frontage[0];
  expect(beginsAt(slot, town(), false)).toBeCloseTo(4.3 / 2 + 0.1);
});
