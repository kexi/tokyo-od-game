// People on foot at the end of a street that meets a wide road at a slant (sidewalks.ts lineEnd): their
// line ends at the wide road's kerb, and nobody stands at a kerb for good. Before 2026-12 the line's end
// was reckoned as if every junction were square; at 西新宿 it ran onto a 40 m road, whoever walked it
// stopped at that kerb and took the same line again, and the cars waited for them for ever.
import RAPIER from "@dimforge/rapier3d-compat";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { Scene, Vector3 } from "../src/gpu";

// People built in code (no glb loader in Node), as tests/strollers.test.ts.
vi.mock("../src/world/human", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/world/human")>();
  const { Group: G } = await import("../src/gpu");
  return {
    ...actual,
    createHuman: (_colors: unknown, height = 1) => {
      const root = new G();
      const body = new G();
      root.add(body);
      const limb = () => {
        const upper = new G();
        const lower = new G();
        upper.add(lower);
        body.add(upper);
        return [upper, lower] as const;
      };
      const [armR, foreR] = limb();
      const [armL, foreL] = limb();
      const [legR, shinR] = limb();
      const [legL, shinL] = limb();
      const umbrella = new G();
      root.add(umbrella);
      root.scale.setScalar(height);
      return {
        root,
        body,
        legs: [legR, legL],
        shins: [shinR, shinL],
        arms: [armR, armL],
        forearms: [foreR, foreL],
        umbrella,
      };
    },
  };
});

import { LocalFrame } from "../src/geo/frame";
import { type Pedestrian, Pedestrians } from "../src/world/pedestrians";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { SidewalkNetwork, type Walk } from "../src/world/sidewalks";

beforeAll(async () => {
  await RAPIER.init();
});

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const road = (x0: number, y0: number, x1: number, y1: number, width: number): RoadLine => ({
  coords: [139.76 + x0 * LON, 35.68 + y0 * LAT, 139.76 + x1 * LON, 35.68 + y1 * LAT],
  width,
  oneway: 0,
  kind: "local",
});
/** A 4.3 m street 90 m long up to a 40 m road that crosses its end `deg` off square. */
const slanted = (deg: number) => {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  return new RoadGraph(
    [
      road(0, -90, 0, 0, 4.3),
      road(0, 0, 200 * c, 200 * s, 40),
      road(0, 0, -200 * c, -200 * s, 40),
      // A cross street at its other end, to walk on along.
      road(0, -90, 120, -90, 4.3),
      road(0, -90, -120, -90, 4.3),
    ],
    frame,
  );
};
const networkOf = (graph: RoadGraph) =>
  new SidewalkNetwork(
    graph,
    [],
    () => null,
    () => true,
  );
const noCar = { pos: new Vector3(0, 0, 1e6), speed: 0, forward: new Vector3(0, 0, 1) };

describe("where a walking line ends at a slanted junction", () => {
  for (const deg of [0, 15, 30, 40])
    it(`${deg}° off square: off the wide road on both sides of the street, and no one steps onto it but on a crossing`, () => {
      const graph = slanted(deg);
      for (let id = 1; id <= 40; id++) {
        const net = networkOf(graph);
        const w = net.attach(at(id % 2 ? 1.5 : -1.5, -60), id) as Walk;
        w.dir = 1;
        const pos = net.point(w.seg, w.s, w.side, w.lateral);
        for (let i = 0; i < 120; i++) {
          const step = net.advance(w, 0.5, id, noCar, pos);
          const isOnto = net.isRoadway(step.target.x, step.target.z) && !net.isRoadway(pos.x, pos.z);
          const isOnTheStreet = w.leg === null;
          expect(isOnto && isOnTheStreet && !step.crossing, `${id} ${i} s ${w.s.toFixed(1)}`).toBe(false);
          pos.copy(step.target);
        }
      }
    });
});

describe("the crowd on a street that ends at a slanted junction", () => {
  it("nobody stands at the kerb for more than 10 s, walking on for four minutes", () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const graph = slanted(35);
    const peds = new Pedestrians(
      new Scene(),
      world,
      () => 0,
      () => true,
    );
    peds.crowd = 0;
    peds.trimsToCrowd = false;
    const net = networkOf(graph);
    peds.setNetwork(net);
    const inside = peds as unknown as {
      list: Pedestrian[];
      nextId: number;
      spawn(at: Vector3, heading: number, isOffStreet?: boolean, walk?: Walk | null): Pedestrian;
    };
    const people: Pedestrian[] = [];
    for (let i = 0; i < 24; i++) {
      const walk = net.attach(at(i % 2 ? 1.5 : -1.5, -20 - 2.5 * i), inside.nextId) as Walk;
      const start = net.point(walk.seg, walk.s, walk.side, walk.lateral);
      const p = inside.spawn(start, 0, false, walk);
      p.walk = walk;
      people.push(p);
    }
    let longest = 0;
    let where = "";
    for (let i = 0; i < 30 * 240; i++) {
      peds.update(1 / 30, at(0, -40), noCar.pos, 0, noCar.forward);
      for (const p of people) {
        const isWaiting = p.isWaitingForLight || p.isWaitingToCross;
        const still = p.stillS ?? 0;
        if (p.state !== "walk" || isWaiting || still <= longest) continue;
        longest = still;
        where = `${p.walk?.seg.id} s ${p.walk?.s.toFixed(1)} side ${p.walk?.side} leg ${p.walk?.leg?.i}`;
      }
    }
    expect(longest, where).toBeLessThan(10);
    world.free();
  });
});
