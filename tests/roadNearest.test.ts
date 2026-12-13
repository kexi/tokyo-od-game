import { describe, expect, it } from "vitest";
import { Vector3 } from "../src/gpu";
import { LocalFrame } from "../src/geo/frame";
import { isOnGround, usesGroundSurface } from "../src/world/roadClass";
import { computeRoadNetwork } from "../src/world/roadNetworkData";
import { RoadGraph, type RoadGraphSnapshot, type RoadLine, type Segment } from "../src/world/roads";

const frame = new LocalFrame(35.68, 139.76, 40);
const surface = (seg: Segment) => usesGroundSurface(seg.line);
const open = (seg: Segment) => !seg.closed && seg.oneway !== -1;
type Path = {
  points: Array<[number, number]>;
  kind?: RoadLine["kind"];
  width?: number;
  /** What the line is past its kind: a deck (viaduct, level 1) or a ground ramp. */
  shape?: Pick<RoadLine, "cls" | "structure" | "level">;
};
const viaduct = { cls: "expressway", structure: "viaduct", level: 1 } as const;
const tunnel = { cls: "street", structure: "tunnel", level: -1 } as const;
const groundRamp = { cls: "ramp", structure: "ground", level: 0 } as const;

function graphFrom(paths: Path[]): RoadGraph {
  const segments: RoadGraphSnapshot["segments"] = paths.map(
    ({ points, kind = "local", width = 6, shape = {} }, id) => {
      const cum = [0];
      for (let i = 1; i < points.length; i++) {
        cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
      }
      return {
        id,
        line: { coords: points.flat(), width, kind, oneway: 0, ...shape },
        pts: points.map(([x, z]) => [x, 0, z]),
        cum,
        length: cum.at(-1)!,
        from: id * 2,
        to: id * 2 + 1,
        oneway: 0,
        onewayRule: null,
        limit: null,
        limitKind: "statutory",
        noOvertake: false,
        noLaneChange: false,
        lanes: 1,
        rules: [],
        closures: [],
        closed: false,
      };
    },
  );
  return RoadGraph.restore({ segments, nodes: new Map(), pieces: null }, frame);
}

// The search nearest made before the candidate cells, frozen: every segment on the ground that the
// caller accepts, every piece, the strict radius and the first of equal distances.
function exhaustive(graph: RoadGraph, p: Vector3, maxDist: number, accept = (_seg: Segment) => true) {
  let best: ReturnType<RoadGraph["nearest"]> = null;
  let bestD = maxDist;
  const ab = new Vector3();
  const ap = new Vector3();
  for (const seg of graph.segments) {
    const isAccepted = isOnGround(seg.line) && accept(seg);
    if (!isAccepted) continue;
    for (let i = 1; i < seg.pts.length; i++) {
      const a = seg.pts[i - 1];
      ab.copy(seg.pts[i]).sub(a);
      const len2 = ab.x * ab.x + ab.z * ab.z;
      const isDegenerate = len2 < 1e-6;
      if (isDegenerate) continue;
      ap.set(p.x - a.x, 0, p.z - a.z);
      const t = Math.min(1, Math.max(0, (ap.x * ab.x + ap.z * ab.z) / len2));
      const d = Math.hypot(a.x + ab.x * t - p.x, a.z + ab.z * t - p.z);
      const isOutside = d >= bestD;
      if (isOutside) continue;
      bestD = d;
      const len = Math.sqrt(len2);
      const dir = new Vector3(ab.x / len, 0, ab.z / len);
      best = { seg, s: seg.cum[i - 1] + len * t, lateral: ap.x * dir.z - ap.z * dir.x, dir };
    }
  }
  return best;
}

// 300 bent lines on a 64 m grid round the origin (negative cells too): decks, tunnels and ground
// ramps among the streets.
const mixedLevels = () =>
  graphFrom(
    Array.from({ length: 300 }, (_, i): Path => {
      const x = (i % 20) * 64 - 640;
      const z = Math.floor(i / 20) * 64 - 480;
      const shape = i % 11 === 0 ? viaduct : i % 13 === 0 ? groundRamp : i % 17 === 0 ? tunnel : {};
      return {
        points: [
          [x - 33, z - 15],
          [x, z],
          [x + 25, z - 32],
        ],
        kind: i % 7 === 0 ? "highway" : "local",
        shape,
      };
    }),
  );

describe("nearest road spatial queries", () => {
  it("answers as the exhaustive search for negative cells, curves, radii, decks and source filters", () => {
    const graph = mixedLevels();
    const filters = [(_seg: Segment) => true, surface, (seg: Segment) => seg.id % 3 === 0];
    for (let i = 0; i < 180; i++) {
      const p = new Vector3(((i * 977) % 1600) - 800, i, ((i * 619) % 1200) - 600);
      for (const radius of [0, 0.1, 3, 15, 40, 200, 1e6, Infinity]) {
        for (const accept of filters)
          expect(graph.nearest(p, radius, accept)).toEqual(exhaustive(graph, p, radius, accept));
      }
    }
  });

  it("offers every segment within the radius, on any level, as a route projection candidate", () => {
    const graph = mixedLevels();
    for (let i = 0; i < 180; i++) {
      const p = new Vector3(((i * 977) % 1600) - 800, i, ((i * 619) % 1200) - 600);
      for (const radius of [0, 3, 15, 40, 200]) {
        const offered = new Set(graph.projectionCandidates(p, radius).map((seg) => seg.id));
        const within = graph.segments.filter((seg) => graph.nearestOn(seg, p).dist <= radius);
        expect(within.filter((seg) => !offered.has(seg.id)).map((seg) => seg.id)).toEqual([]);
      }
    }
    const decks = graph.segments.filter((seg) => !isOnGround(seg.line));
    expect(decks.length).toBeGreaterThan(0);
    expect(graph.projectionCandidates(new Vector3(0, 0, 0), Infinity)).toBe(graph.segments);
    expect(graph.projectionCandidates(new Vector3(0, 0, 0), 1e6)).toBe(graph.segments);
  });

  it("never puts p farther outside the streets than its nearest ground segment (planRoute's skip of the cells)", () => {
    const graph = mixedLevels();
    const ground = graph.segments.filter((seg) => isOnGround(seg.line));
    for (let i = 0; i < 240; i++) {
      // Inside the box, at its edges and up to 5 km past them.
      const p = new Vector3(((i * 977) % 12000) - 6000, i, ((i * 619) % 11000) - 5500);
      const nearest = Math.min(...ground.map((seg) => graph.nearestOn(seg, p).dist));
      expect(graph.distanceOutsideGround(p)).toBeLessThanOrEqual(nearest);
    }
    expect(graph.distanceOutsideGround(new Vector3(0, 0, 0))).toBe(0);
    expect(graph.distanceOutsideGround(new Vector3(2000, 0, 0))).toBeGreaterThan(1000);
    expect(graphFrom([]).distanceOutsideGround(new Vector3(0, 0, 0))).toBe(Infinity);
  });

  it("leaves a deck that runs past the streets out of their box, and lists exactly the segments off the ground", () => {
    // A street from (0, 0) to (100, 0) and a deck beside it on to (1,000, 10): (900, 0) lies 800 m
    // outside the streets, though 10 m from the deck.
    const graph = graphFrom([
      {
        points: [
          [0, 0],
          [100, 0],
        ],
      },
      {
        points: [
          [0, 10],
          [1000, 10],
        ],
        kind: "highway",
        shape: viaduct,
      },
      {
        points: [
          [0, -10],
          [50, -10],
        ],
        shape: tunnel,
      },
    ]);
    expect(graph.distanceOutsideGround(new Vector3(900, 0, 0))).toBe(800);
    expect(graph.offGroundSegments().map((seg) => seg.id)).toEqual([1, 2]);
    const offGround = graph.segments.filter((seg) => !isOnGround(seg.line));
    expect(graph.offGroundSegments()).toEqual(offGround);
  });

  it("keeps the strict radius and the first segment of equal distances", () => {
    const graph = graphFrom([
      {
        points: [
          [-100, -10],
          [100, -10],
        ],
      },
      {
        points: [
          [-100, 10],
          [100, 10],
        ],
      },
      {
        points: [
          [-1000, -1000],
          [1000, 1000],
        ],
        kind: "highway",
      },
    ]);
    const p = new Vector3(0, 50, 0);
    expect(graph.nearest(p, 10, surface)).toBeNull();
    expect(graph.nearest(p, 10.001, surface)!.seg).toBe(graph.segments[0]);
    expect(graph.nearest(p, 10.001, surface)).toEqual(exhaustive(graph, p, 10.001, surface));
  });

  it("finds long pieces crossing a query cell and skips zero-length pieces", () => {
    const graph = graphFrom([
      {
        points: [
          [-1000, 32],
          [-1000, 32],
          [1000, 32],
          [1000, 32.0005],
        ],
      },
      {
        points: [
          [-1000, -32],
          [1000, -32],
        ],
      },
    ]);
    for (const x of [-32.001, -32, -0.001, 0, 31.999, 32, 32.001]) {
      const p = new Vector3(x, 0, 31.9);
      expect(graph.nearest(p, 0.2)).toEqual(exhaustive(graph, p, 0.2));
      expect(graph.nearest(p, 0.2)?.seg).toBe(graph.segments[0]);
    }
  });

  it("finds ground expressways and ramps, which carriagewaysAt still does not answer for", () => {
    const graph = graphFrom([
      {
        points: [
          [-300, 0],
          [300, 0],
        ],
        kind: "highway",
        width: 12,
      },
      {
        points: [
          [-300, 20],
          [300, 20],
        ],
      },
      {
        points: [
          [-300, -20],
          [300, -20],
        ],
        width: 7,
        shape: groundRamp,
      },
    ]);
    const p = new Vector3(0, 0, 0);
    expect(graph.nearest(p, 40)!.seg).toBe(graph.segments[0]);
    expect(graph.nearest(p, 40, surface)!.seg).toBe(graph.segments[1]);
    expect(graph.nearest(new Vector3(0, 0, -18), 40)!.seg).toBe(graph.segments[2]);
    expect(graph.carriagewaysAt(p)).toEqual([]);
    expect(graph.carriagewaysAt(new Vector3(0, 0, -20))).toEqual([]);
    expect(graph.carriagewaysAt(new Vector3(0, 0, 20)).map((row) => row.seg)).toEqual([graph.segments[1]]);
  });

  it("never answers with a deck or a tunnel, even right under the point", () => {
    const graph = graphFrom([
      {
        points: [
          [-300, 0],
          [300, 0],
        ],
        width: 16,
        shape: viaduct,
      },
      {
        points: [
          [-300, 2],
          [300, 2],
        ],
        shape: tunnel,
      },
      {
        points: [
          [-300, 30],
          [300, 30],
        ],
      },
    ]);
    const p = new Vector3(0, 8, 1);
    expect(graph.nearest(p, 40)!.seg).toBe(graph.segments[2]);
    expect(graph.nearest(p, 40)).toEqual(exhaustive(graph, p, 40));
    expect(graph.nearest(p, 20)).toBeNull();
    expect(graph.carriagewaysAt(p)).toEqual([]);
  });

  it("reads changed closures and one-way filters at query time", () => {
    const graph = graphFrom([
      {
        points: [
          [-300, 0],
          [300, 0],
        ],
      },
      {
        points: [
          [-300, 5],
          [300, 5],
        ],
      },
    ]);
    const p = new Vector3();
    expect(graph.nearest(p, 15, open)!.seg).toBe(graph.segments[0]);
    graph.segments[0].closed = true;
    expect(graph.nearest(p, 15, open)!.seg).toBe(graph.segments[1]);
    graph.segments[1].oneway = -1;
    expect(graph.nearest(p, 15, open)).toBeNull();
    graph.segments[0].closed = false;
    expect(graph.nearest(p, 15, open)!.seg).toBe(graph.segments[0]);
  });

  it("snapshots the cells, keeps them across structured clone and still builds them for a snapshot without", () => {
    const graph = graphFrom([
      {
        points: [
          [-1000, 0],
          [1000, 0],
        ],
        kind: "highway",
      },
      {
        points: [
          [-1000, 33],
          [1000, 33],
        ],
      },
    ]);
    const data = structuredClone(graph.snapshot());
    expect(data.pieces?.size).toBeGreaterThan(0);
    const restored = RoadGraph.restore(data, frame);
    const legacy = RoadGraph.restore({ ...data, pieces: null }, frame);
    for (const p of [new Vector3(32, 0, -0.1), new Vector3(-32, 0, 33.1)]) {
      expect(restored.nearest(p, 3)?.seg.id).toBe(exhaustive(graph, p, 3)?.seg.id);
      expect(legacy.nearest(p, 3)?.seg.id).toBe(exhaustive(graph, p, 3)?.seg.id);
    }
    const dataBefore = data.pieces;
    restored.nearest(new Vector3(), 40);
    expect(restored.snapshot().pieces).toBe(dataBefore);
  });

  it("returns the cells from the road worker's computation even with no regulations to place", () => {
    const lines: RoadLine[] = [
      { coords: [139.76, 35.68, 139.761, 35.68], width: 12, oneway: 0, kind: "local" },
      { coords: [139.761, 35.679, 139.761, 35.681], width: 9, oneway: 0, kind: "highway" },
    ];
    const data = structuredClone(computeRoadNetwork({ lines, regs: null, origin: frame.origin }));
    expect(data.graph.pieces?.size).toBeGreaterThan(0);
  });

  it("keeps empty, unbounded, negative and extreme-coordinate query behavior", () => {
    const graph = graphFrom([
      {
        points: [
          [-100, 0],
          [100, 0],
        ],
      },
    ]);
    for (const p of [
      new Vector3(),
      new Vector3(Infinity, 0, 0),
      new Vector3(NaN, 0, 0),
      new Vector3(1e308, 0, -1e308),
    ]) {
      for (const radius of [-1, 0, 1, NaN, Infinity, 1e308]) {
        expect(graph.nearest(p, radius)).toEqual(exhaustive(graph, p, radius));
      }
    }
    expect(graphFrom([]).nearest(new Vector3(), 40)).toBeNull();
  });
});
