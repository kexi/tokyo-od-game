import { Vector3 } from "../src/gpu/math";
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { classifyTurn, planRoute, progressOn } from "../src/game/navigation";
import type { TurnRule } from "../src/world/regulations";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";

const clockAt = (minutes: number) => gameClock(2026, 10, 1, minutes);

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950; // degrees per metre
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
// Streets on a 100 m grid: x = east metres, y = north metres from (35.68, 139.76).
const road = (x0: number, y0: number, x1: number, y1: number, oneway: RoadLine["oneway"] = 0): RoadLine => ({
  coords: [139.76 + x0 * LON, 35.68 + y0 * LAT, 139.76 + x1 * LON, 35.68 + y1 * LAT],
  width: 8,
  oneway,
  kind: "local",
});
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const startOn = (graph: RoadGraph, x: number, y: number, heading: Vector3) => {
  const hit = graph.nearest(at(x, y), 5);
  if (!hit) throw new Error("no street");
  return { seg: hit.seg, s: hit.s, dir: (hit.dir.dot(heading) >= 0 ? 1 : -1) as 1 | -1 };
};
const NORTH = new Vector3(0, 0, -1);

// A plus-shaped junction at (0, 100) with arms 100 m long, and a ring around it to reroute by.
const grid = () => [
  road(0, 0, 0, 100), // south arm
  road(0, 100, 0, 200), // north arm
  road(0, 100, 100, 100), // east arm
  road(0, 100, -100, 100), // west arm
  road(-100, 100, -100, 200),
  road(-100, 200, 0, 200),
  road(100, 100, 100, 200),
  road(100, 200, 0, 200),
];

// 64 unconnected streets 1–7 km away: enough cells that the goals' search stays near the target
// (a small graph has fewer cells than the first reach visits, so every street is projected).
const farStreets = () =>
  Array.from({ length: 64 }, (_, i) => road(1000 + i * 100, 1000, 1000 + i * 100, 2000));

// A deck (off the ground, so outside the streets' box) along y = deckY from x = deckX east, and the
// start's street from (0, 0) to (0, 100), which does not join it.
const deckBeyondStreet = (deckX: number, deckY: number) => {
  const deck: RoadLine = {
    ...road(deckX, deckY, 1000, deckY, 1),
    kind: "highway",
    source: "osm",
    cls: "expressway",
    structure: "viaduct",
    level: 1,
  };
  return new RoadGraph([road(0, 0, 0, 100), deck], frame);
};

describe("car navigation over the road graph", () => {
  it("keeps a cheaper goal within 30 m of the closest street beyond the first search ring", () => {
    const graph = new RoadGraph(
      [road(-110, 0, -110, 500), road(-110, 500, 86, 500), road(86, 500, 86, 0), ...farStreets()],
      frame,
    );
    const route = planRoute(graph, { seg: graph.segments[0], s: 10, dir: 1 }, at(0, 80), clockAt(600), []);
    expect(route?.steps.map((step) => step.seg.id)).toEqual([0]);
    expect(route?.reachesTarget).toBe(false);
  });

  it("keeps a goal within 30 m of the closest street that the first search reach leaves out", () => {
    // The target at (31, 80): the closest street 60 m west, inside the first 64 m reach; the start's
    // street 85 m east, past that reach's cells, but within 30 m of the closest and the cheaper goal.
    const graph = new RoadGraph(
      [road(116, 0, 116, 500), road(116, 500, -29, 500), road(-29, 500, -29, 0), ...farStreets()],
      frame,
    );
    const route = planRoute(graph, { seg: graph.segments[0], s: 10, dir: 1 }, at(31, 80), clockAt(600), []);
    expect(route?.steps.map((step) => step.seg.id)).toEqual([0]);
    expect(route?.length).toBeCloseTo(70, 0);
  });

  it("expands to all streets when the destination lies far outside the graph", () => {
    const graph = new RoadGraph([road(0, 0, 0, 100)], frame);
    const route = planRoute(graph, { seg: graph.segments[0], s: 10, dir: 1 }, at(2000, 80), clockAt(600), []);
    expect(route?.steps.map((step) => step.seg.id)).toEqual([0]);
    expect(route?.reachesTarget).toBe(false);
    expect(route?.length).toBeCloseTo(70, 0);
  });

  it("finds the closest street 400 m off the target, past every reach the road cells answer", () => {
    // The cells round (-400, 50) are empty out to 256 m; the street at x = 0 is 400 m east.
    const graph = new RoadGraph([road(0, 0, 0, 100), ...farStreets()], frame);
    const route = planRoute(graph, { seg: graph.segments[0], s: 10, dir: 1 }, at(-400, 50), clockAt(600), []);
    expect(route?.steps.map((step) => step.seg.id)).toEqual([0]);
    expect(route?.reachesTarget).toBe(false);
    expect(route?.length).toBeCloseTo(40, 0);
  });

  it.each(["car", "walk"] as const)("keeps the newest equal-cost goal for %s routes", (mode) => {
    const graph = new RoadGraph([], frame);
    const base = new RoadGraph([road(0, 0, 0, 100)], frame).segments[0];
    for (let id = 0; id < 3; id++) {
      const first = id === 0;
      graph.segments.push({
        ...base,
        id,
        pts: first
          ? [new Vector3(0, 0, 0), new Vector3(0, 0, -100)]
          : [new Vector3(0, 0, -100), new Vector3(0, 0, -200)],
        cum: [0, 100],
        length: 100,
        from: first ? 0 : 1,
        to: first ? 1 : 2,
      });
    }
    graph.nodes.set(0, [0]);
    graph.nodes.set(1, [0, 1, 2]);
    graph.nodes.set(2, [1, 2]);
    const route = planRoute(
      graph,
      { seg: graph.segments[0], s: 10, dir: 1 },
      new Vector3(0, 0, -180),
      clockAt(600),
      [],
      mode,
    );
    expect(route?.steps.map((step) => step.seg.id)).toEqual([0, 2]);
    expect(route?.length).toBe(170);
  });

  it("ends on the expressway deck nearest the target, though a street lies within 30 m of it", () => {
    // An OSM deck (off the ground) east along y = 0, a street 50 m north that it does not join.
    const deck: RoadLine = {
      ...road(0, 0, 500, 0, 1),
      kind: "highway",
      source: "osm",
      cls: "expressway",
      structure: "viaduct",
      level: 1,
    };
    const graph = new RoadGraph([deck, road(0, 50, 500, 50), ...farStreets()], frame);
    const route = planRoute(graph, { seg: graph.segments[0], s: 10, dir: 1 }, at(300, 10), clockAt(600), []);
    expect(route?.steps.map((step) => step.seg.id)).toEqual([0]);
    expect(route?.reachesTarget).toBe(true);
    expect(route?.length).toBeCloseTo(290, 0);
  });

  it("still aims at the street it can reach when the deck alone is near a target far past the streets (F2)", () => {
    // The target 600 m east of the street, 50 m from the deck: the deck and its band lie nearer
    // than any street can be, so the goal is the deck, which the start cannot reach.
    const graph = deckBeyondStreet(100, 50);
    const target = at(600, 100);
    expect(graph.distanceOutsideGround(target)).toBeGreaterThan(226);
    const route = planRoute(graph, { seg: graph.segments[0], s: 10, dir: 1 }, target, clockAt(600), []);
    expect(route?.steps.map((step) => step.seg.id)).toEqual([0]);
    expect(route?.reachesTarget).toBe(false);
    expect(route?.length).toBeCloseTo(90, 0);
  });

  it("keeps a street within 30 m of the closest deck as a goal when the target lies far past the streets", () => {
    // The target 300 m east of the street, 290 m from the deck: the street is within the deck's
    // band. No aim at reachable roads (aimInReach false), which would find the street anyway.
    const graph = deckBeyondStreet(200, 340);
    const target = at(300, 50);
    expect(graph.distanceOutsideGround(target)).toBeGreaterThan(226);
    const start = { seg: graph.segments[0], s: 10, dir: 1 } as const;
    const route = planRoute(graph, start, target, clockAt(600), [], "car", [], false);
    expect(route?.steps.map((step) => step.seg.id)).toEqual([0]);
    expect(route?.reachesTarget).toBe(false);
    expect(route?.length).toBeCloseTo(40, 0);
  });

  it("returns null when no street is usable, after widening the search to every street", () => {
    // Every street 2 m wide: too narrow for a car.
    const narrow = [road(0, 0, 0, 100), ...farStreets()].map((line) => ({ ...line, width: 2 }));
    const graph = new RoadGraph(narrow, frame);
    expect(
      planRoute(graph, { seg: graph.segments[0], s: 10, dir: 1 }, at(0, 50), clockAt(600), []),
    ).toBeNull();
  });

  it("classifies turns by the angle between the streets (left-hand traffic agnostic)", () => {
    const north = new Vector3(0, 0, -1);
    expect(classifyTurn(north, new Vector3(1, 0, 0))).toBe("right");
    expect(classifyTurn(north, new Vector3(-1, 0, 0))).toBe("left");
    expect(classifyTurn(north, new Vector3(0.3, 0, -1).normalize())).toBe("straight");
    expect(classifyTurn(north, new Vector3(0, 0, 1))).toBe("uturn");
  });

  it("announces the right turn at the junction 100 m ahead", () => {
    const graph = new RoadGraph(grid(), frame);
    const route = planRoute(graph, startOn(graph, 0, 10, NORTH), at(80, 100), clockAt(600), []);
    expect(route?.reachesTarget).toBe(true);
    expect(route?.maneuvers.map((m) => m.turn)).toEqual(["right"]);
    expect(route?.maneuvers[0].at).toBeCloseTo(90, 0);
    expect(route?.length).toBeCloseTo(170, -1);
  });

  it("goes around a one-way street instead of driving against it", () => {
    const lines = grid();
    lines[2] = road(100, 100, 0, 100, 1); // east arm: one way, westbound only
    const graph = new RoadGraph(lines, frame);
    const route = planRoute(graph, startOn(graph, 0, 10, NORTH), at(80, 100), clockAt(600), []);
    // North to the top junction and right along the ring (the corner after it is a bend, not a
    // junction, so it is not announced); never along the one-way street against its flow.
    expect(route?.maneuvers.map((m) => [m.turn, Math.round(m.at)])).toEqual([["right", 190]]);
    expect(route?.steps.every((st) => st.seg.oneway === 0 || st.seg.oneway === st.dir)).toBe(true);
  });

  // S6 PR 7c1, F2: north to (0, 100), east to (200, 100); a one-way into that end from (210, 0)
  // that no route can enter. The goal is the closest road and any within 30 m of it, and only
  // when no route reaches that, the closest road the start reaches.
  const f2 = () =>
    new RoadGraph([road(0, 0, 0, 100), road(0, 100, 200, 100), road(210, 0, 200, 100, 1)], frame);
  const lastOf = (route: NonNullable<ReturnType<typeof planRoute>>) =>
    route.steps[route.steps.length - 1].seg;

  it("aims at the closest road it can reach for a target off the road map (F2)", () => {
    // (290, 20): the one-way 82 m off, the reachable road's end 120 m (both 40 m or more).
    const graph = f2();
    const route = planRoute(graph, startOn(graph, 0, 10, NORTH), at(290, 20), clockAt(600), []);
    expect(route).not.toBeNull();
    expect(route!.steps.every((st) => st.seg.oneway === 0 || st.seg.oneway === st.dir)).toBe(true);
    expect(lastOf(route!).oneway).toBe(0);
    expect(route!.reachesTarget).toBe(false);
  });

  it("aims at a reachable road within 40 m of a target on the road map, and reaches it (F2)", () => {
    // (203, 65): the one-way 0.5 m off, the reachable road 35 m (past the 30 m band, within 40 m).
    const graph = f2();
    const route = planRoute(graph, startOn(graph, 0, 10, NORTH), at(203, 65), clockAt(600), []);
    expect(route).not.toBeNull();
    expect(lastOf(route!).oneway).toBe(0);
    expect(route!.reachesTarget).toBe(true);
  });

  it("aims at the closest road it can reach when it lies hundreds of metres past the goals (F2)", () => {
    // The start's street, and 500 m east an island it cannot reach, 60 m from the target.
    const graph = new RoadGraph([road(0, 0, 0, 100), road(500, 0, 500, 100), ...farStreets()], frame);
    const route = planRoute(graph, startOn(graph, 0, 10, NORTH), at(560, 50), clockAt(600), []);
    expect(route).not.toBeNull();
    expect(lastOf(route!).id).toBe(0);
    expect(route!.reachesTarget).toBe(false);
    expect(route!.length).toBeCloseTo(40, 0);
  });

  it("finds no route to a target on the road map when every road it reaches stops 40 m or more short (F2, as before 7c1)", () => {
    // (206, 45): the one-way 0.5 m off, the reachable road 55 m.
    const graph = f2();
    expect(planRoute(graph, startOn(graph, 0, 10, NORTH), at(206, 45), clockAt(600), [])).toBeNull();
  });

  it("still finds no route when nothing it can reach lies ahead (the target behind on a dead end)", () => {
    // One one-way street north to a dead end, the target south of the car on it.
    const graph = new RoadGraph([road(0, 0, 0, 100, 1), road(50, -200, 50, 200)], frame);
    const route = planRoute(graph, startOn(graph, 0, 60, NORTH), at(0, 20), clockAt(600), []);
    expect(route).toBeNull();
  });

  it("obeys 指定方向外進行禁止 that is in force, and only then", () => {
    const graph = new RoadGraph(grid(), frame);
    const south = graph.nearest(at(0, 50), 5)?.seg;
    if (!south) throw new Error("no south arm");
    const node = south.to;
    // From the south arm, only straight on and left are allowed (右折禁止), 7:00–19:00.
    const rule: TurnRule = {
      node,
      approach: south,
      dir: 1,
      mask: 3,
      time: { on: [[420, 1140, 0]], off: [] },
    };
    // Daytime: straight on through the banned junction, right at the next one.
    const daytime = planRoute(graph, startOn(graph, 0, 10, NORTH), at(80, 100), clockAt(600), [rule]);
    expect(daytime?.maneuvers.map((m) => [m.turn, Math.round(m.at)])).toEqual([["right", 190]]);
    const night = planRoute(graph, startOn(graph, 0, 10, NORTH), at(80, 100), clockAt(1300), [rule]);
    expect(night?.maneuvers.map((m) => [m.turn, Math.round(m.at)])).toEqual([["right", 90]]);
  });

  it("tracks progress along the route and how far the car strays from it", () => {
    const graph = new RoadGraph(grid(), frame);
    const route = planRoute(graph, startOn(graph, 0, 10, NORTH), at(80, 100), clockAt(600), []);
    if (!route) throw new Error("no route");
    // The car's path keeps to the left lane, 2 m west of this 8 m street's centreline.
    const p = progressOn(route, at(1, 60));
    expect(p.at).toBeCloseTo(50, 0);
    expect(p.off).toBeCloseTo(3, 0);
  });
});

describe("walking navigation", () => {
  it("walks straight down a one-way street the car has to drive round", () => {
    const lines = grid();
    lines[2] = road(100, 100, 0, 100, 1); // east arm: one way, westbound only
    const graph = new RoadGraph(lines, frame);
    const start = startOn(graph, 0, 10, NORTH);
    const byCar = planRoute(graph, start, at(80, 100), clockAt(600), [], "car");
    const onFoot = planRoute(graph, start, at(80, 100), clockAt(600), [], "walk");
    expect(onFoot?.maneuvers.map((m) => m.turn)).toEqual(["right"]);
    expect(onFoot?.maneuvers[0].at).toBeCloseTo(90, 0); // turns at the first junction
    expect((onFoot?.length ?? 0) < (byCar?.length ?? 0)).toBe(true);
  });
});
