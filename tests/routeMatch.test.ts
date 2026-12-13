// The route matcher (src/transit/routeMatch.ts): which roads of the graph a 都営バス pattern's shape
// runs on, one junction at a time, as the bus's pilot will ask it (design §3.1, §3.6). Each graph is
// made of a few streets in metres (x east, y north) and a shape drawn beside their centrelines, as
// GTFS shapes lie a few metres off GSI's.
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import {
  attach,
  chooseExit,
  RouteMemo,
  routeLine,
  type ExitChoice,
  type RouteLine,
  type RouteStep,
} from "../src/transit/routeMatch";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";

const frame = new LocalFrame(35.68, 139.76, 0);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
type XY = [number, number];
/** A street through points in metres. */
const street = (pts: XY[], oneway: 0 | 1 | -1 = 0, width = 12): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width,
  kind: "local",
  oneway,
});
/** A shape through points in metres, in the graph's frame. */
const shape = (pts: XY[]): RouteLine =>
  routeLine(
    pts.map(([x, y]) => [35.68 + y * LAT, 139.76 + x * LON] as [number, number]),
    frame,
  );
/** Where a road's travel direction ends, in metres east and north (to 2 m: the frame is not flat). */
const endOf = (step: { seg: Segment; dir: 1 | -1 }): XY => {
  const p = step.dir === 1 ? step.seg.pts[step.seg.pts.length - 1] : step.seg.pts[0];
  return [Math.round(p.x / 2) * 2 || 0, Math.round(-p.z / 2) * 2 || 0];
};
const endNode = (step: { seg: Segment; dir: 1 | -1 }) => (step.dir === 1 ? step.seg.to : step.seg.from);

/** Drives the shape from `m` as a pilot would: attach, then chooseExit at each junction. */
function drive(graph: RoadGraph, line: RouteLine, m: number, max = 40) {
  const att = attach(graph, line, m);
  if (!att) return { steps: [] as RouteStep[], end: null as ExitChoice | null, bridged: 0 };
  const steps: RouteStep[] = [att];
  let bridged = 0;
  for (let k = 0; k < max; k++) {
    const last = steps[steps.length - 1];
    const node = endNode(last);
    const choice = chooseExit(graph, line, last.endM, node, graph.exits(node, last.seg.id), last);
    if (choice.kind === "end") return { steps, end: choice, bridged };
    if (choice.bridged) bridged++;
    steps.push(...choice.steps);
  }
  return { steps, end: null, bridged };
}

describe("routeMatch: following a shape over the graph", () => {
  it("keeps to a straight street through a crossing, with the shape distance at each junction", () => {
    const graph = new RoadGraph(
      [
        street([
          [0, 0],
          [200, 0],
          [400, 0],
        ]),
        street([
          [200, -150],
          [200, 0],
          [200, 150],
        ]),
      ],
      frame,
    );
    const line = shape([
      [0, 3],
      [400, 3],
    ]);
    const att = attach(graph, line, 50)!;
    expect(att).not.toBeNull();
    expect(endOf(att)).toEqual([200, 0]);
    expect(att.s).toBeCloseTo(50, 0);
    expect(att.endM).toBeCloseTo(200, -1);
    const choice = chooseExit(
      graph,
      line,
      att.endM,
      endNode(att),
      graph.exits(endNode(att), att.seg.id),
      att,
    );
    expect(choice.kind).toBe("leg");
    if (choice.kind !== "leg") return;
    expect(choice.bridged).toBe(false);
    expect(choice.steps.map(endOf)).toEqual([[400, 0]]);
    expect(choice.steps[0].endM).toBeGreaterThan(390);
  });

  it("turns at a T-junction the way the shape turns", () => {
    const graph = new RoadGraph(
      [
        street([
          [0, 0],
          [200, 0],
        ]),
        street([
          [200, -200],
          [200, 0],
          [200, 200],
        ]),
      ],
      frame,
    );
    const left = drive(
      graph,
      shape([
        [0, 2],
        [198, 2],
        [198, 200],
      ]),
      40,
    );
    expect(left.steps.map(endOf)).toEqual([
      [200, 0],
      [200, 200],
    ]);
    const right = drive(
      graph,
      shape([
        [0, -2],
        [202, -2],
        [202, -200],
      ]),
      40,
    );
    expect(right.steps.map(endOf)).toEqual([
      [200, 0],
      [200, -200],
    ]);
  });

  it("does not take a parallel street 30 m away, through junctions that lead to it", () => {
    // A ladder: the shape's street at y = 0, another at y = 30, rungs every 100 m.
    const graph = new RoadGraph(
      [
        street([
          [0, 0],
          [100, 0],
          [200, 0],
          [300, 0],
          [400, 0],
        ]),
        street([
          [0, 30],
          [100, 30],
          [200, 30],
          [300, 30],
          [400, 30],
        ]),
        street([
          [100, 0],
          [100, 30],
        ]),
        street([
          [200, 0],
          [200, 30],
        ]),
        street([
          [300, 0],
          [300, 30],
        ]),
      ],
      frame,
    );
    // Drawn 8 m off towards the other street (22 m from it, inside the attach radius).
    const { steps } = drive(
      graph,
      shape([
        [0, 8],
        [400, 8],
      ]),
      30,
    );
    expect(steps.map(endOf)).toEqual([
      [100, 0],
      [200, 0],
      [300, 0],
      [400, 0],
    ]);
  });

  it("goes out and back along one street, round the loop at the end, without jumping to the return pass", () => {
    const graph = new RoadGraph(
      [
        street([
          [0, 0],
          [300, 0],
        ]),
        street([
          [300, 0],
          [400, 0],
          [400, 80],
          [300, 80],
          [300, 0],
        ]),
      ],
      frame,
    );
    const line = shape([
      [0, 2],
      [398, 2],
      [398, 78],
      [302, 78],
      [302, 2],
      [0, 2],
    ]);
    const { steps, end } = drive(graph, line, 20);
    // Out to the loop, round it, and back west on the street it came by.
    expect(steps.map(endOf)).toEqual([
      [300, 0],
      [300, 0],
      [0, 0],
    ]);
    expect(steps[1].seg).not.toBe(steps[0].seg);
    expect(steps[2].seg).toBe(steps[0].seg);
    expect(steps[2].dir).toBe(-steps[0].dir);
    const ms = steps.map((s) => s.endM);
    expect(ms[0]).toBeLessThan(310);
    expect(ms[1]).toBeGreaterThan(600);
    expect(ms[2]).toBeGreaterThan(line.length - 20);
    expect(end).toEqual({ kind: "end", reason: "terminus" });
  });

  it("bridges a curve that the shape cuts with a chord, back onto the street beyond it", () => {
    // The street bulges 70 m south between x = 200 and 320; the shape goes straight across.
    const arc: XY[] = [];
    for (let k = 0; k <= 12; k++) {
      const a = (Math.PI * k) / 12;
      arc.push([Math.round(260 - 60 * Math.cos(a)), Math.round(-70 * Math.sin(a))]);
    }
    const graph = new RoadGraph(
      [
        street([
          [0, 0],
          [200, 0],
        ]),
        street(arc),
        street([
          [320, 0],
          [500, 0],
        ]),
      ],
      frame,
    );
    const { steps, bridged } = drive(
      graph,
      shape([
        [0, 2],
        [500, 2],
      ]),
      40,
    );
    expect(bridged).toBe(1);
    expect(steps.map(endOf)).toEqual([
      [200, 0],
      [320, 0],
      [500, 0],
    ]);
    expect(steps.at(-1)!.endM).toBeGreaterThan(490);
  });

  it("drives the carriageway of a divided road that runs its way, even when the other is nearer", () => {
    // Keep left: the eastbound carriageway is the north one. The shape runs east 2 m south of the
    // middle (4 m from the westbound line, 8 m from the eastbound).
    const graph = new RoadGraph(
      [
        street(
          [
            [0, 6],
            [200, 6],
            [400, 6],
          ],
          1,
          8,
        ),
        street(
          [
            [0, -6],
            [200, -6],
            [400, -6],
          ],
          -1,
          8,
        ),
        street([
          [200, -150],
          [200, -6],
          [200, 6],
          [200, 150],
        ]),
      ],
      frame,
    );
    const { steps } = drive(
      graph,
      shape([
        [0, -2],
        [400, -2],
      ]),
      30,
    );
    expect(steps.map(endOf)).toEqual([
      [200, 6],
      [400, 6],
    ]);
    for (const s of steps) expect(s.seg.oneway === 0 || s.seg.oneway === s.dir).toBe(true);
  });

  it("ends at the graph's edge without calling it lost, and calls a gap inside the graph lost", () => {
    // The street stops at the graph's outline (x = 400) and the shape goes on east out of it.
    const edge = new RoadGraph(
      [
        street([
          [0, 0],
          [200, 0],
          [400, 0],
        ]),
        street([
          [200, 0],
          [200, 200],
        ]),
      ],
      frame,
    );
    const outward = drive(
      edge,
      shape([
        [0, 2],
        [800, 2],
      ]),
      40,
    );
    expect(outward.end).toEqual({ kind: "end", reason: "edge" });
    // Inside the graph (it reaches 1 km east and south) the shape crosses 300 m with no road.
    const inside = new RoadGraph(
      [
        street([
          [0, 0],
          [200, 0],
          [400, 0],
        ]),
        street([
          [200, 0],
          [200, 200],
        ]),
        street([
          [1000, -1000],
          [1000, -900],
        ]),
        street([
          [-600, 600],
          [-600, 500],
        ]),
      ],
      frame,
    );
    const across = drive(
      inside,
      shape([
        [0, 2],
        [400, 2],
        [400, 300],
        [700, 300],
      ]),
      40,
    );
    expect(across.end).toEqual({ kind: "end", reason: "lost" });
    expect(
      attach(
        inside,
        shape([
          [600, 500],
          [700, 500],
        ]),
        50,
      ),
    ).toBeNull();
  });
});

describe("routeMatch: the rules the real graph needed", () => {
  it("does not step into a short dead end that lies on the shape where the shape goes on", () => {
    // Straight on at x = 200 there is only an 18 m stub; the shape goes on east where no road is.
    const graph = new RoadGraph(
      [
        street([
          [0, 0],
          [200, 0],
          [218, 0],
        ]),
        street([
          [200, -200],
          [200, 0],
          [200, 200],
        ]),
      ],
      frame,
    );
    const line = shape([
      [0, 2],
      [600, 2],
    ]);
    const att = attach(graph, line, 40)!;
    const node = endNode(att);
    const choice = chooseExit(graph, line, att.endM, node, graph.exits(node, att.seg.id), att);
    const intoStub = choice.kind === "leg" && choice.steps.some((s) => endOf(s)[0] === 218);
    expect(intoStub).toBe(false);
  });

  it("does not dip into a short stub beside the junction and back out (no U-turn in the look ahead)", () => {
    // The road on from J bends away from the shape; into the 3 m stub and back out first would put
    // the samples 6 m later on it, nearer the shape, as a 2 m GSI stub did on the real graph.
    const graph = new RoadGraph(
      [
        street([
          [-200, 0],
          [0, 0],
        ]),
        street([
          [0, 0],
          [300, 12],
        ]),
        street([
          [0, 0],
          [0, 3],
        ]),
      ],
      frame,
    );
    const line = shape([
      [-200, 0],
      [300, 0],
    ]);
    const att = attach(graph, line, 100)!;
    const node = endNode(att);
    const choice = chooseExit(graph, line, att.endM, node, graph.exits(node, att.seg.id), att);
    expect(choice.kind).toBe("leg");
    if (choice.kind !== "leg") return;
    expect(choice.steps.map((s) => endOf(s)[0])).toEqual([300]);
  });

  it("drives a road on the shape while a timed closure is in force (the bus is not barred by it)", () => {
    const graph = new RoadGraph(
      [
        street([
          [0, 0],
          [200, 0],
          [400, 0],
        ]),
        street([
          [200, -200],
          [200, 0],
          [200, 200],
        ]),
      ],
      frame,
    );
    const ahead = graph.segments.find((s) => endOf({ seg: s, dir: 1 })[0] === 400)!;
    ahead.closed = true;
    const line = shape([
      [0, 2],
      [400, 2],
    ]);
    const att = attach(graph, line, 50)!;
    const node = endNode(att);
    const choice = chooseExit(graph, line, att.endM, node, graph.exits(node, att.seg.id), att);
    expect(choice.kind).toBe("leg");
    if (choice.kind !== "leg") return;
    expect(choice.steps[0].seg).toBe(ahead);
  });

  it("does not take a road that winds back and forth across the shape without going on along it", () => {
    // At x = 100 the street straight on runs 5 m off the shape; a lane beside it zigzags across the
    // shape (within 5 m of it) but gains 1 m along it every 10 m: nearer on average, standing still.
    const zigzag: XY[] = [[100, -5]];
    for (let k = 0; k < 6; k++) zigzag.push([100 + k, k % 2 === 0 ? 5 : -4], [101 + k, k % 2 === 0 ? 5 : -4]);
    const graph = new RoadGraph(
      [
        street([
          [-200, -5],
          [100, -5],
        ]),
        street([
          [100, -5],
          [400, -5],
        ]),
        street(zigzag, 0, 3),
      ],
      frame,
    );
    const line = shape([
      [-200, 0],
      [400, 0],
    ]);
    const att = attach(graph, line, 100)!;
    const node = endNode(att);
    const choice = chooseExit(graph, line, att.endM, node, graph.exits(node, att.seg.id), att);
    expect(choice.kind).toBe("leg");
    if (choice.kind !== "leg") return;
    expect(choice.steps.map((s) => endOf(s)[0])).toEqual([400]);
  });

  it("does not go back and forth between two lines drawn over one road", () => {
    // GSI draws the 4 m from P to Q twice. Back over the other line and on again lands nearer the
    // shape than the road on from Q (it bends away), but goes nowhere along it.
    const graph = new RoadGraph(
      [
        street([
          [-200, 0],
          [0, 0],
        ]),
        street([
          [0, 0],
          [4, 0],
        ]),
        street([
          [0, 0],
          [4, 0],
        ]),
        street([
          [4, 0],
          [304, 6],
        ]),
      ],
      frame,
    );
    const line = shape([
      [-200, 0],
      [400, 0],
    ]);
    const { steps, end } = drive(graph, line, 100);
    expect(end).not.toBeNull();
    expect(steps.length).toBeLessThan(6);
    for (let k = 1; k < steps.length; k++) expect(steps[k].endM).toBeGreaterThan(steps[k - 1].endM);
  });

  it("does not start a bridge by turning round in the road it came by", () => {
    // No road on east of J; the shape's street begins again at x = 60. Back west 20 m and round to
    // the south is shorter than the road north, but a U-turn mid-street is not a bus's way.
    const graph = new RoadGraph(
      [
        street([
          [-200, 0],
          [-20, 0],
        ]),
        street([
          [-20, 0],
          [0, 0],
        ]),
        street([
          [-20, 0],
          [-20, -20],
          [60, -20],
          [60, 0],
        ]),
        street([
          [0, 0],
          [0, 60],
          [60, 60],
          [60, 0],
        ]),
        street([
          [60, 0],
          [300, 0],
        ]),
      ],
      frame,
    );
    const line = shape([
      [-200, 2],
      [300, 2],
    ]);
    // Arrived at J (x = 0) on the 20 m from K, 200 m along the shape (attach looks 60 m on, past J).
    const seg = graph.segments.find((s) => endOf({ seg: s, dir: 1 })[0] === 0 && s.length < 25)!;
    const att = { seg, dir: 1 as const, endM: 200 };
    const node = endNode(att);
    const choice = chooseExit(graph, line, att.endM, node, graph.exits(node, att.seg.id), att);
    expect(choice.kind).toBe("leg");
    if (choice.kind !== "leg") return;
    expect(choice.bridged).toBe(true);
    expect(choice.steps[0].seg).not.toBe(att.seg);
    expect(choice.steps.at(-1)!.endM).toBeGreaterThan(290);
  });

  it("never drives the expressway, even where it runs on along the shape", () => {
    const graph = new RoadGraph(
      [
        street([
          [-200, 0],
          [0, 0],
        ]),
        {
          ...street(
            [
              [0, 0],
              [300, 0],
            ],
            1,
          ),
          kind: "highway",
        },
        street([
          [0, 0],
          [0, 200],
        ]),
      ],
      frame,
    );
    const line = shape([
      [-200, 2],
      [300, 2],
    ]);
    const att = attach(graph, line, 100)!;
    const node = endNode(att);
    const choice = chooseExit(graph, line, att.endM, node, graph.exits(node, att.seg.id), att);
    const onExpressway = choice.kind === "leg" && choice.steps.some((s) => s.seg.line.kind === "highway");
    expect(onExpressway).toBe(false);
  });

  it("takes a turn the traffic calls a hairpin when the shape makes it", () => {
    const graph = new RoadGraph(
      [
        street([
          [-200, 0],
          [0, 0],
        ]),
        street([
          [0, 0],
          [-150, 40],
        ]),
        street([
          [0, 0],
          [200, 0],
        ]),
      ],
      frame,
    );
    const line = shape([
      [-200, -1],
      [0, -1],
      [-150, 39],
    ]);
    const att = attach(graph, line, 100)!;
    const node = endNode(att);
    // TrafficAI's options leave out turns of more than 120° (upcoming()).
    const options = graph.exits(node, att.seg.id).filter((seg) => endOf({ seg, dir: 1 })[0] > 0);
    const choice = chooseExit(graph, line, att.endM, node, options, att);
    expect(choice.kind).toBe("leg");
    if (choice.kind !== "leg") return;
    expect(choice.bridged).toBe(false);
    expect(choice.steps.map(endOf)).toEqual([[-150, 40]]);
  });

  it("calls a street that ends at the streets' outline the edge, whatever expressway lies beyond", () => {
    // The expressway's decks are joined from farther round than the street tiles.
    const graph = new RoadGraph(
      [
        street([
          [-200, 0],
          [0, 0],
          [400, 0],
        ]),
        street([
          [0, 0],
          [0, 200],
        ]),
        // A street 300 m south: the junction at x = 400 is not near the box's other sides.
        street([
          [-200, -300],
          [-200, -250],
        ]),
        {
          ...street(
            [
              [1000, 50],
              [1500, 50],
            ],
            1,
          ),
          kind: "highway",
        },
      ],
      frame,
    );
    const { end } = drive(
      graph,
      shape([
        [-200, 2],
        [800, 2],
      ]),
      100,
    );
    expect(end).toEqual({ kind: "end", reason: "edge" });
  });
});

describe("routeMatch: what the pilot keeps", () => {
  const lines = [
    street([
      [0, 0],
      [200, 0],
      [400, 0],
    ]),
    street([
      [200, 0],
      [200, 200],
    ]),
  ];

  it("remembers an answer per graph and per pattern, ends included", () => {
    const a = new RoadGraph(lines, frame);
    const b = new RoadGraph(lines, frame);
    const line = shape([
      [0, 2],
      [400, 2],
    ]);
    const other = shape([
      [0, 2],
      [400, 2],
    ]);
    const att = attach(a, line, 50)!;
    const memo = new RouteMemo();
    const end: ExitChoice = { kind: "end", reason: "lost" };
    memo.set(a, line, att, att.endM, end);
    expect(memo.get(a, line, att, att.endM)).toBe(end);
    // The same road and shape distance in another graph (setGraph): not known there.
    expect(memo.get(b, line, { seg: b.segments[att.seg.id], dir: att.dir }, att.endM)).toBeUndefined();
    // Another pattern's shape over the same road: its own answer.
    expect(memo.get(a, other, att, att.endM)).toBeUndefined();
    // The same road reached at another distance (a shape passing it twice): another answer.
    expect(memo.get(a, line, att, att.endM + 500)).toBeUndefined();
  });

  it("forgets a graph's answers when the clock turns a one-way rule on (setClock keeps the graph)", () => {
    const graph = new RoadGraph(lines, frame);
    const timed = graph.segments.find((s) => endOf({ seg: s, dir: 1 })[0] === 400)!;
    timed.onewayRule = { dir: -1, time: { on: [[420, 540, 0]], off: [] } };
    const clock = (minutes: number) => ({
      minutes,
      weekday: 3,
      holiday: false,
      prevWeekday: 2,
      prevHoliday: false,
    });
    graph.setClock(clock(600));
    const line = shape([
      [0, 2],
      [400, 2],
    ]);
    const att = attach(graph, line, 50)!;
    const memo = new RouteMemo();
    const node = endNode(att);
    const before = chooseExit(graph, line, att.endM, node, graph.exits(node, att.seg.id), att);
    memo.set(graph, line, att, att.endM, before);
    expect(memo.sync(graph)).toBe(false);
    expect(memo.get(graph, line, att, att.endM)).toBe(before);
    graph.setClock(clock(480));
    expect(memo.sync(graph)).toBe(true);
    expect(memo.get(graph, line, att, att.endM)).toBeUndefined();
    // And the answer now is not the road the rule closed to the bus's way.
    const after = chooseExit(graph, line, att.endM, node, graph.exits(node, att.seg.id), att);
    const intoTimed = after.kind === "leg" && after.steps.some((s) => s.seg === timed);
    expect(intoTimed).toBe(false);
  });
});
