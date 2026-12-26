import RAPIER from "@dimforge/rapier3d-compat";
import { Scene, Vector3 } from "../src/gpu";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { DemStore } from "../src/world/dem";
import { RoadGraph, type Segment } from "../src/world/roads";
import type { Tide } from "../src/world/tide";
import { WaterLayer } from "../src/world/water";

beforeAll(() => RAPIER.init());
afterEach(() => vi.unstubAllGlobals());

type Span = { seg: Segment; s0: number; s1: number; heights: number[] };

/**
 * Streets along a polyline (x, z), one segment between each two points, joined at nodes 0, 1, …
 * (local y is the ground). The water and the ground are functions of the position; the water's
 * level is 0.
 */
function streetsThrough(
  points: Array<[number, number]>,
  isWet: (x: number, z: number) => boolean,
  ground: (x: number, z: number) => number,
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false })),
  );
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const dem = { ellipsoidal: (_lat: number, _lon: number, h: number) => h } as DemStore;
  const tide = { meanLevel: 0, amplitude: 0 } as unknown as Tide;
  const frame = new LocalFrame(35.68, 139.76, 0);
  const water = new WaterLayer(new Scene(), world, dem, tide, frame);
  const segments = points.slice(1).map(([x1, z1], i) => {
    const [x0, z0] = points[i];
    const length = Math.hypot(x1 - x0, z1 - z0);
    return {
      id: i,
      from: i,
      to: i + 1,
      length,
      cum: [0, length],
      x0,
      pts: [new Vector3(x0, 0, z0), new Vector3(x1, 0, z1)],
      line: { kind: "local", width: 8, bridge: true },
    } as unknown as Segment & { x0: number };
  });
  const graph = new RoadGraph([], frame);
  const nodes = graph.nodes;
  for (const seg of segments) {
    graph.segments.push(seg);
    nodes.set(seg.from, [...(nodes.get(seg.from) ?? []), seg.id]);
    nodes.set(seg.to, [...(nodes.get(seg.to) ?? []), seg.id]);
  }
  const internal = water as unknown as {
    spansOf(graph: RoadGraph, seg: Segment): Span[];
    groundLocal(x: number, z: number): number | null;
    levelLocal(x: number, z: number): { y: number; tide: number };
    isWaterLocal(x: number, z: number): boolean;
  };
  internal.isWaterLocal = (x, z) => isWet(x, z);
  internal.groundLocal = (x, z) => ground(x, z);
  internal.levelLocal = () => ({ y: 0, tide: 0 });
  const spansOf = (i: number) => internal.spansOf(graph, segments[i]);
  return { water, world, graph, segments, spansOf };
}

/** Streets in a straight line along +x, one segment per [x0, x1]; water and ground by x. */
const riverAcross = (cuts: number[], isWet: (x: number) => boolean, ground: (x: number) => number) =>
  streetsThrough(
    cuts.map((x) => [x, 0]),
    (x) => isWet(x),
    (x) => ground(x),
  );

/** Where a span's end is (x) and how high its deck stands there. */
const endOf = (span: Span & { seg: { x0?: number } }, end: "s0" | "s1") => ({
  x: (span.seg as unknown as { x0: number }).x0 + span[end],
  deck: end === "s0" ? span.heights[0] : span.heights.at(-1)!,
});

describe("a bridge's deck lands on the ground at its end (water.ts bankFrom)", () => {
  // The bank past the river climbs from 3 m at the water's edge (x = 29) to 5 m 14.5 m on, as the
  // shore's mesh cell does down to a surveyed water surface (0 under the water); the land before the
  // river is level.
  const ground = (x: number) => (x <= 2 ? 5 : x < 29 ? 0 : Math.min(5, 3 + (x - 29) * (2 / 14.5)));

  it("stops at the node when the land starts before it: the deck's end stands on the street there", () => {
    const { water, world, spansOf } = riverAcross([-50, 0, 30.5, 80], (x) => x > 2 && x < 29, ground);
    try {
      const spans = spansOf(1);
      expect(spans).toHaveLength(1);
      const end = endOf(spans[0], "s1");
      // Its last point is at the node (x = 30.5, to the profile's 2 m steps), where the street goes on
      // as ground, and stands on it to what those steps leave on this slope (0.15 m). Before: the bank
      // was the top of the climb 12 m past the edge, across the node, and the deck's end stood over the
      // street at the node (1.6 m here).
      expect(Math.abs(end.x - 30.5)).toBeLessThanOrEqual(1);
      expect(Math.abs(end.deck - ground(end.x))).toBeLessThan(0.2);
    } finally {
      water.dispose();
      world.free();
    }
  });

  it("lands where the ground first comes within BANK_TOL of the embankment's top, not at a node a few cm higher", () => {
    // Past the river (x = 29) the bank rises 1 cm a metre to the node at x = 37: the top is the node's
    // 3.08 m, and the ground at the edge is within 0.1 m of it.
    const gentle = (x: number) => (x <= 2 ? 3 : x < 29 ? 0 : 3 + Math.min(x, 37) * 0.01 - 0.29);
    const { water, world, spansOf } = riverAcross([-50, 0, 37, 80], (x) => x > 2 && x < 29, gentle);
    try {
      const end = endOf(spansOf(1)[0], "s1");
      // Before: the deck ran on to the node (x = 37), its half-width over the streets meeting there.
      expect(end.x).toBeLessThan(33);
      expect(Math.abs(end.deck - gentle(end.x))).toBeLessThan(0.05);
    } finally {
      water.dispose();
      world.free();
    }
  });

  it("gives every piece of a bridge split at a node over the water the same banks: the pieces meet", () => {
    // Wet from x = 2 to 35 across the node at x = 20; the climb starts at x = 35 on the second piece.
    const climb = (x: number) => (x <= 2 ? 5 : x < 35 ? 0 : Math.min(5, 3 + (x - 35) * (2 / 14.5)));
    const { water, world, spansOf } = riverAcross([-50, 0, 20, 70], (x) => x > 2 && x < 35, climb);
    try {
      const [first] = spansOf(1);
      const [second] = spansOf(2);
      const joint = { a: endOf(first, "s1"), b: endOf(second, "s0") };
      expect(joint.a.x).toBeCloseTo(20, 6);
      expect(joint.b.x).toBeCloseTo(20, 6);
      expect(joint.a.deck).toBeCloseTo(joint.b.deck, 6);
      // Both walked on over the water past the node to the banks: the deck there is between them (5 m
      // before the river, 4.66 m on the climb), not down at the node's water.
      expect(joint.a.deck).toBeGreaterThan(4.5);
      // The second piece lands within the climb, on the ground (the reach is 12 m from the edge).
      const end = endOf(second, "s1");
      expect(end.x).toBeLessThan(70);
      expect(Math.abs(end.deck - climb(end.x))).toBeLessThan(0.2);
      // And the first piece's start on the level bank before the river.
      const start = endOf(first, "s0");
      expect(start.deck).toBeCloseTo(5, 2);
    } finally {
      water.dispose();
      world.free();
    }
  });
});

describe("deckAt answers past a span's end only where another span goes on (water.ts deckHit)", () => {
  it("opens a rail where a bank road meets the deck, keeping the opposite rail solid", () => {
    const { water, world, graph } = streetsThrough(
      [
        [0, 20],
        [0, 0],
        [60, 0],
      ],
      (x) => x > 1.5 && x < 40,
      () => 4,
    );
    try {
      water.setRoads(graph);
      world.step();
      const hit = (x: number, z: number) =>
        world.castRay(new RAPIER.Ray({ x, y: 4.5, z: 0 }, { x: 0, y: 0, z }), 8, true);
      expect(hit(1, 1)).toBeNull();
      expect(hit(1, -1)).not.toBeNull();
      expect(hit(9, 1)).not.toBeNull();
    } finally {
      water.dispose();
      world.free();
    }
  });

  it("is the street past a deck's end at a node no other span reaches, the deck just after it", () => {
    // The land ends 1.5 m past the node at x = 0, so the deck starts at the node exactly (s0 = 0).
    const { water, world, graph, spansOf } = riverAcross(
      [-50, 0, 60, 120],
      (x) => x > 1.5 && x < 40,
      (x) => (x <= 1.5 ? 4 : x < 40 ? 0 : 5),
    );
    try {
      expect(spansOf(1)[0].s0).toBe(0);
      water.setRoads(graph);
      // 1 m after the node, on the deck; 5 m before it (past the deck's end, within its half width
      // of the node) and 3 m aside of that, the street. Before, deckAt clamped to the node there.
      expect(water.deckAt(1, 0)).not.toBeNull();
      expect(water.deckAt(-5, 0)).toBeNull();
      expect(water.deckAt(-3, 3)).toBeNull();
    } finally {
      water.dispose();
      world.free();
    }
  });

  it("still covers the wedge outside an angled joint over the water, which neither slab covers", () => {
    // Along +x to the node at (20, 0), then 30° to +z; wet until well past the joint.
    const turn: Array<[number, number]> = [
      [-50, 0],
      [0, 0],
      [20, 0],
      [20 + 60 * Math.cos(Math.PI / 6), 60 * Math.sin(Math.PI / 6)],
    ];
    const along = (x: number, z: number) => (x <= 20 ? x : 20 + Math.hypot(x - 20, z));
    const { water, world, graph } = streetsThrough(
      turn,
      (x, z) => along(x, z) > 2 && along(x, z) < 50,
      (x, z) => (along(x, z) <= 2 ? 5 : along(x, z) < 50 ? 0 : 5),
    );
    try {
      water.setRoads(graph);
      // Outside the turn, past the first piece's end and before the second's start.
      expect(water.deckAt(21, -6)).not.toBeNull();
    } finally {
      water.dispose();
      world.free();
    }
  });
});

describe("hasDeckIn (where paving may be kept: pavements.ts isGroundSteady)", () => {
  it("is true for a box a deck reaches, after an origin change too, and false away from it", () => {
    const { water, world, graph } = riverAcross(
      [-50, 0, 60, 120],
      (x) => x > 1.5 && x < 40,
      (x) => (x <= 1.5 ? 4 : x < 40 ? 0 : 5),
    );
    try {
      expect(water.hasDeckIn(10, -2, 12, 2)).toBe(false);
      water.setRoads(graph);
      // Every point deckAt answers for lies in a box it says may have a deck.
      for (const [x, z] of [
        [1, 0],
        [20, 3],
        [38, -3],
      ]) {
        expect(water.deckAt(x, z)).not.toBeNull();
        expect(water.hasDeckIn(x - 0.5, z - 0.5, x + 0.5, z + 0.5)).toBe(true);
      }
      expect(water.hasDeckIn(10, 100, 30, 120)).toBe(false);
      expect(water.hasDeckIn(-200, -20, -150, 20)).toBe(false);
      // A frame 500 m east (a recentre): the deck is where it went.
      const next = new LocalFrame(35.68, 139.76 + 500 / 90_400, 0);
      water.setFrame(next);
      const at = new Vector3(20, 0, 0).applyMatrix4(next.transformFrom(new LocalFrame(35.68, 139.76, 0)));
      expect(water.deckAt(at.x, at.z)).not.toBeNull();
      expect(water.hasDeckIn(at.x - 0.5, at.z - 0.5, at.x + 0.5, at.z + 0.5)).toBe(true);
      expect(water.hasDeckIn(19.5, -0.5, 20.5, 0.5)).toBe(false);
    } finally {
      water.dispose();
      world.free();
    }
  });
});
