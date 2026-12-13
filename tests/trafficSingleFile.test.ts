// #194: narrow two-way streets run as one lane. Two traffic cars coming up to the two ends of a
// 4.3 m two-way street at once: one goes through, the other waits at its mouth, and neither stands
// face to face with the other (before, both drove in and stood for good, #186).
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { headingIn, isSingleFile, singleFileRuns } from "../src/world/singleFile";
import { TrafficAI } from "../src/world/traffic-ai";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
type XY = [number, number];
/** A line through points given in metres (x east, y north). */
const line = (pts: XY[], oneway: 0 | 1, width: number): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width,
  kind: "local",
  oneway,
});

type Car = {
  id: number;
  seg: Segment;
  s: number;
  dir: 1 | -1;
  speed: number;
  facing: number;
  stuck: boolean;
  object: Group;
};
type Inside = { cars: Car[] };

/**
 * A one-way 9 m road east into the narrow street's west end, a one-way 9 m road west into its east
 * end, and a 9 m two-way road leaving each end (north from the east end, south from the west end), so
 * that a car from either side has the narrow street as its only way on, and one way on past it.
 * `pieces`: the narrow street drawn as that many lines end to end (a run of pieces).
 */
function crossing(narrowWidth: number, pieces = 1, narrowLength = 100): RoadLine[] {
  const L = narrowLength;
  const narrow: RoadLine[] = [];
  for (let i = 0; i < pieces; i++) {
    narrow.push(
      line(
        [
          [(L * i) / pieces, 0],
          [(L * (i + 1)) / pieces, 0],
        ],
        0,
        narrowWidth,
      ),
    );
  }
  return [
    line(
      [
        [-150, 0],
        [0, 0],
      ],
      1,
      9,
    ),
    line(
      [
        [L + 150, 0],
        [L, 0],
      ],
      1,
      9,
    ),
    ...narrow,
    line(
      [
        [L, 0],
        [L, 200],
      ],
      0,
      9,
    ),
    line(
      [
        [0, 0],
        [0, -200],
      ],
      0,
      9,
    ),
  ];
}

function traffic(lines: RoadLine[]) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) seg.limit = 40;
  const ai = new TrafficAI(new Scene(), world, () => 0, null);
  // All in view: no car of the traffic's own appears, only the placed ones.
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  return { world, graph, ai, inside: ai as unknown as Inside };
}

/**
 * The two cars put `fromEnd` m short of either end, at `kmh`, driven `seconds`: whether both were in
 * the narrow street at once heading for its other ends, the longest either stood face to face
 * (facing), whether each came out on its way on, and the nearest their centres came.
 */
function meet(lines: RoadLine[], fromEnd: [number, number], pieces = 1, kmh = 30, seconds = 60) {
  const { world, graph, ai, inside } = traffic(lines);
  try {
    const westIn = graph.segments[0];
    const eastIn = graph.segments[1];
    ai.placeCar(westIn, westIn.length - fromEnd[0], kmh / 3.6);
    // The focus at the street (cars far from it leave), the player's car far away.
    const focus = new Vector3(0, 0, 0);
    const far = new Vector3(5000, 0, 5000);
    const fwd = new Vector3(0, 0, 1);
    ai.update(1 / 60, focus, far, fwd, 0);
    ai.placeCar(eastIn, eastIn.length - fromEnd[1], kmh / 3.6);
    ai.update(1 / 60, focus, far, fwd, 0);
    const [a, b] = inside.cars;
    // The narrow street's pieces (after the two roads in), and which way along x a car on one goes.
    const narrow = new Set(graph.segments.slice(2, 2 + pieces));
    const eastward = (c: Car) => Math.sign(c.seg.pts.at(-1)!.x - c.seg.pts[0].x) * c.dir;
    let bothInAgainst = 0;
    let facingS = 0;
    let nearest = Infinity;
    const out = { a: false, b: false };
    for (let i = 0; i < 60 * seconds; i++) {
      ai.update(1 / 60, focus, far, fwd, 0);
      const isBothIn = narrow.has(a.seg) && narrow.has(b.seg);
      if (isBothIn && eastward(a) !== eastward(b)) bothInAgainst++;
      facingS = Math.max(facingS, a.facing, b.facing);
      nearest = Math.min(nearest, a.object.position.distanceTo(b.object.position));
      // Out on the road beyond: the 9 m two-way roads (the last two lines).
      out.a ||= a.seg.line.width === 9 && a.seg.line.oneway === 0;
      out.b ||= b.seg.line.width === 9 && b.seg.line.oneway === 0;
    }
    return { bothInAgainst, facingS, nearest, out, stuck: a.stuck || b.stuck };
  } finally {
    world.free();
  }
}

describe("which streets are single file (#194)", () => {
  it("two-way streets of 2.5 and 4.3 m are; 5.5 m and wider, and one-way ones, are not", () => {
    const graph = new RoadGraph(
      [
        line(
          [
            [0, 0],
            [0, 50],
          ],
          0,
          2.5,
        ),
        line(
          [
            [100, 0],
            [100, 50],
          ],
          0,
          4.3,
        ),
        line(
          [
            [200, 0],
            [200, 50],
          ],
          0,
          5.5,
        ),
        line(
          [
            [300, 0],
            [300, 50],
          ],
          0,
          9,
        ),
        line(
          [
            [400, 0],
            [400, 50],
          ],
          1,
          4.3,
        ),
      ],
      frame,
    );
    expect(graph.segments.map(isSingleFile)).toEqual([true, true, false, false, false]);
  });

  it("pieces joined end to end with nothing else at the joint are one run; a junction ends it", () => {
    const graph = new RoadGraph(crossing(4.3, 3), frame);
    const runs = singleFileRuns(graph);
    const narrow = graph.segments.filter(isSingleFile);
    expect(narrow).toHaveLength(3);
    const run = runs.get(narrow[0])!;
    expect(narrow.every((seg) => runs.get(seg) === run)).toBe(true);
    expect(run.length).toBeCloseTo(100, 0);
    // Every piece driven east heads for the same end.
    const east = narrow.map((seg) => headingIn(run, seg, seg.pts[0].x < seg.pts.at(-1)!.x ? 1 : -1));
    expect(new Set(east).size).toBe(1);
    expect(runs.has(graph.segments[0])).toBe(false);
  });
});

describe("two traffic cars coming up to either end of a narrow two-way street (#194)", () => {
  for (const width of [4.3, 2.5])
    for (const pieces of [1, 3])
      for (const fromEnd of [
        [40, 40],
        [30, 45],
        [45, 30],
      ] as Array<[number, number]>)
        it(`${width} m, ${pieces} piece(s), ${fromEnd[0]} and ${fromEnd[1]} m short of its ends: never both in it against each other, never face to face, both through`, () => {
          const r = meet(crossing(width, pieces), fromEnd, pieces);
          expect(r.bothInAgainst, JSON.stringify(r)).toBe(0);
          expect(r.facingS).toBe(0);
          expect(r.stuck).toBe(false);
          expect(r.out).toEqual({ a: true, b: true });
          expect(r.nearest).toBeGreaterThan(3);
        });

  it("a 9 m two-way street between them is no single file: both drive in at once and by each other", () => {
    const r = meet(crossing(9), [40, 40]);
    expect(r.bothInAgainst).toBeGreaterThan(0);
    expect(r.out).toEqual({ a: true, b: true });
  });
});

/**
 * `crossing` with a 120 m narrow street cut in two at its middle by a 9 m two-way stub north to a dead
 * end (no way on, so neither car turns into it): two 60 m runs joined end to end at that junction.
 */
function chain(narrowWidth: number): RoadLine[] {
  const lines = crossing(narrowWidth, 2, 120);
  lines.push(
    line(
      [
        [60, 0],
        [60, 40],
      ],
      0,
      9,
    ),
  );
  return lines;
}

describe("two traffic cars coming up to either end of two narrow streets joined end to end (#194)", () => {
  it("the stub ends the run: two runs", () => {
    const graph = new RoadGraph(chain(4.3), frame);
    const runs = singleFileRuns(graph);
    const narrow = graph.segments.filter(isSingleFile);
    expect(narrow).toHaveLength(2);
    expect(runs.get(narrow[0])).not.toBe(runs.get(narrow[1]));
  });

  for (const fromEnd of [
    [40, 40],
    [30, 45],
    [45, 30],
  ] as Array<[number, number]>)
    it(`${fromEnd[0]} and ${fromEnd[1]} m short of the ends: the first claims both runs, the other waits; never face to face`, () => {
      const r = meet(chain(4.3), fromEnd, 2, 30, 60);
      expect(r.bothInAgainst, JSON.stringify(r)).toBe(0);
      expect(r.facingS).toBe(0);
      expect(r.stuck).toBe(false);
      expect(r.out).toEqual({ a: true, b: true });
      expect(r.nearest).toBeGreaterThan(3);
    });
});

describe("a car waiting at one mouth while cars keep coming to the other (#194)", () => {
  it("cars come to the other mouth after it waits there: they wait for it, and it goes through", () => {
    const { world, graph, ai, inside } = traffic(crossing(4.3));
    try {
      const westIn = graph.segments[0];
      const eastIn = graph.segments[1];
      const focus = new Vector3(0, 0, 0);
      const far = new Vector3(5000, 0, 5000);
      const fwd = new Vector3(0, 0, 1);
      // One car from the west already at the mouth (in first), then the one from the east.
      ai.placeCar(westIn, westIn.length - 6, 30 / 3.6);
      ai.update(1 / 60, focus, far, fwd, 0);
      ai.placeCar(eastIn, eastIn.length - 40, 30 / 3.6);
      ai.update(1 / 60, focus, far, fwd, 0);
      const east = inside.cars[1];
      let throughS: number | null = null;
      for (let i = 0; i < 60 * 60 && throughS === null; i++) {
        // Another car from the west every 6 s for 30 s, each 40 m short of the mouth.
        const isNewWest = i > 0 && i % (60 * 6) === 0 && i <= 60 * 30;
        if (isNewWest) ai.placeCar(westIn, westIn.length - 40, 30 / 3.6);
        ai.update(1 / 60, focus, far, fwd, 0);
        // Out on the road beyond its west end: the 9 m two-way road south.
        const isOut = east.seg.line.width === 9 && east.seg.line.oneway === 0;
        if (isOut) throughS = i / 60;
      }
      expect(throughS).not.toBeNull();
      expect(throughS!).toBeLessThan(30);
      expect(inside.cars.every((c) => !c.stuck)).toBe(true);
    } finally {
      world.free();
    }
  });
});
