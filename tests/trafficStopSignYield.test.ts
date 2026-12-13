// 三原橋 (2026-12): a traffic car out of a 4.3 m street drove across 晴海通り (32.5 m, no signals) at
// 15 km/h in front of the autopilot: the traffic's cars kept no 第36条 (only the riders waited at a
// clearly wider road, entryWait), and after a 一時停止 sign's stop they went on at once whatever came
// (the look at crossing traffic was 赤の点滅's only, and left the player's car out). Now a car waits
// at a clearly wider road for what comes along it (第36条第2項), and after a 一時停止 sign's stop for
// what comes along the crossing road (第43条), the player's car included.
import RAPIER from "@dimforge/rapier3d-compat";
import { Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { TrafficAI } from "../src/world/traffic-ai";
import type { Approach, TrafficControl } from "../src/world/trafficControl";

beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const road = (x0: number, y0: number, x1: number, y1: number, width: number): RoadLine => ({
  coords: [139.76 + x0 * LON, 35.68 + y0 * LAT, 139.76 + x1 * LON, 35.68 + y1 * LAT],
  width,
  kind: "local",
  oneway: 0,
});
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
/** A 4.3 m street north, its 一時停止 line 200 m on, the junction node 3 m past it. */
const side: RoadLine = {
  coords: [139.76, 35.68, 139.76, 35.68 + 400 * LAT],
  width: 4.3,
  kind: "local",
  oneway: 0,
};

type Inside = {
  stopGap(graph: RoadGraph, car: unknown, dt: number): number;
  entryWait(graph: RoadGraph, car: unknown, player: Vector3, pf: Vector3, ps: number): number;
  cars: unknown[];
  lastPlayer: Vector3 | null;
  lastPlayerForward: Vector3 | null;
  lastPlayerSpeed: number;
};

function scene() {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph([side], frame);
  const seg: Segment = graph.segments[0];
  const node = graph.sample(seg, 203).pos.clone();
  const travel = graph.sample(seg, 203).dir.clone().setY(0).normalize();
  const approach = { id: 7, kind: "stop", seg, dir: 1, at: 200, node, travel } as unknown as Approach;
  const control = {
    nextStop: (s: Segment, dir: 1 | -1, along: number) => {
      const dist = 200 - along;
      return s === seg && dir === 1 && dist >= -0.5 ? { approach, dist } : null;
    },
    permits: () => "stop",
  } as unknown as TrafficControl;
  const ai = new TrafficAI(new Scene(), world, () => 0, control) as unknown as Inside;
  // Standing at the line (its front 0.25 m short).
  const car = { seg, dir: 1, s: 199, speed: 0, route: [], served: -1, half: 2.25, waited: 0, serial: 1 };
  /** Across the side street (its right of travel), the crossing road's way. */
  const across = new Vector3(-travel.z, 0, travel.x);
  return { world, graph, ai, car, node, across, travel };
}

describe("a traffic car after its stop at a 一時停止 sign (第43条)", () => {
  it("lets the player's car coming along the crossing road by first, then goes on", () => {
    const { world, graph, ai, car, node, across } = scene();
    try {
      // The player's car 20 m from the junction on the crossing road, driving toward it at 40 km/h.
      ai.lastPlayer = node.clone().addScaledVector(across, -20);
      ai.lastPlayerForward = across.clone();
      ai.lastPlayerSpeed = 40 / 3.6;
      for (let i = 0; i < 150; i++) ai.stopGap(graph, car, 1 / 60); // standing 2.5 s at the line
      expect(ai.stopGap(graph, car, 1 / 60)).toBeLessThan(10); // still held at the line
      // It has gone by (past the junction, driving away).
      ai.lastPlayer = node.clone().addScaledVector(across, 15);
      for (let i = 0; i < 90; i++) ai.stopGap(graph, car, 1 / 60);
      expect(ai.stopGap(graph, car, 1 / 60)).toBe(Infinity);
    } finally {
      world.free();
    }
  });

  it("does not wait for the player's car standing on the crossing road, or coming along the side street behind it", () => {
    for (const player of ["standing", "behind"] as const) {
      const { world, graph, ai, car, node, across, travel } = scene();
      try {
        const isStanding = player === "standing";
        ai.lastPlayer = node.clone().addScaledVector(isStanding ? across : travel, -20);
        ai.lastPlayerForward = (isStanding ? across : travel).clone();
        ai.lastPlayerSpeed = isStanding ? 0 : 8;
        let gap = 0;
        for (let i = 0; i < 150; i++) gap = ai.stopGap(graph, car, 1 / 60);
        expect(gap, player).toBe(Infinity);
      } finally {
        world.free();
      }
    }
  });
});

/**
 * As at 三原橋: a 4.3 m street north crossing a 32.5 m road (east–west) at (0, 100), no signals. A
 * traffic car 20 m short of the road on the street from the south, going `way` there. With `piece`,
 * the street's last `piece` m before the road is a road of its own (a 3 m alley off to the west
 * where it starts).
 */
function wideRoad(way: "through" | "left" | "right", piece = 0) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const cut = 100 - piece;
  const pieces = [road(0, -200, 0, cut, 4.3), road(0, cut, 0, 100, 4.3), road(-100, cut, 0, cut, 3)];
  const graph = new RoadGraph(
    [
      ...(piece > 0 ? pieces : [road(0, -200, 0, 100, 4.3)]),
      road(0, 100, 0, 300, 4.3),
      road(-300, 100, 0, 100, 32.5),
      road(0, 100, 300, 100, 32.5),
    ],
    frame,
  );
  const node = at(0, 100);
  const ends = (seg: Segment) => [seg.pts[0], seg.pts[seg.pts.length - 1]];
  const touches = (seg: Segment, x: number, y: number) => ends(seg).some((p) => p.distanceTo(at(x, y)) < 1);
  const south = graph.segments.find((g) => touches(g, 0, -200))!;
  const next = {
    through: graph.segments.find((g) => touches(g, 0, 300))!,
    left: graph.segments.find((g) => touches(g, -300, 100))!,
    right: graph.segments.find((g) => touches(g, 300, 100))!,
  }[way];
  const southDir: 1 | -1 = south.pts[0].distanceTo(at(0, cut)) > 1 ? 1 : -1;
  const nextDir: 1 | -1 = next.pts[0].distanceTo(node) < 1 ? 1 : -1;
  const short = graph.segments.find((g) => touches(g, 0, cut) && touches(g, 0, 100));
  const shortDir: 1 | -1 = short && short.pts[0].distanceTo(node) > 1 ? 1 : -1;
  const via = piece > 0 && short ? [{ seg: short, dir: shortDir }] : [];
  const ai = new TrafficAI(new Scene(), world, () => 0, null) as unknown as Inside;
  const car = {
    seg: south,
    dir: southDir,
    s: south.length - (20 - piece),
    speed: 8,
    half: 2.25,
    accel: 2,
    kerbRider: null,
    route: [...via, { seg: next, dir: nextDir }],
  };
  /** A traffic car on the wide road `from` m east of the junction (west when negative), toward it. */
  const comer = (from: number) => {
    const seg = graph.segments.find((g) => touches(g, from > 0 ? 300 : -300, 100))!;
    const dir: 1 | -1 = seg.pts[0].distanceTo(node) > 1 ? 1 : -1;
    const s = seg.length - Math.abs(from);
    return { alive: true, kerbRider: null, seg, dir, s, speed: 40 / 3.6, half: 2.25, route: [] };
  };
  return { world, graph, ai, car, node, comer };
}

describe("a traffic car coming out of a narrow street onto a clearly wider road (第36条第2項, 三原橋)", () => {
  // The player's car on the wide road, `from` m east of the junction (west when negative), and the
  // way toward the junction from there.
  const playerAt = (from: number) => at(from, from > 0 ? 104 : 96);
  const toward = (from: number) => (from > 0 ? at(-1, 0).sub(at(0, 0)) : at(1, 0).sub(at(0, 0))).normalize();

  it("going straight across or turning right, stops at the road's edge for the player's car coming either way", () => {
    for (const way of ["through", "right"] as const)
      for (const from of [-40, 40]) {
        const { world, graph, ai, car } = wideRoad(way);
        try {
          const gap = ai.entryWait(graph, car, playerAt(from), toward(from), 40 / 3.6);
          // Its front at the carriageway's edge (3.75 m short of the node, 16.25 m on from where it
          // is), plus STOP_LINE_GAP.
          expect(gap, `${way} from ${from}`).toBeCloseTo(20.75, 1);
        } finally {
          world.free();
        }
      }
  });

  it("going straight across or turning right, stops for a traffic car coming either way", () => {
    for (const way of ["through", "right"] as const)
      for (const from of [-40, 40]) {
        const { world, graph, ai, car, comer } = wideRoad(way);
        try {
          ai.cars.push(comer(from));
          const far = at(0, -500);
          const gap = ai.entryWait(graph, car, far, toward(from), 0);
          expect(gap, `${way} from ${from}`).toBeCloseTo(20.75, 1);
        } finally {
          world.free();
        }
      }
  });

  it("finds the road's edge past a last piece of its street shorter than the way to the edge", () => {
    // 三原橋: seg 1406, 10.2 m to a carriageway edge 11.31 m from the node; here 3 m to 3.75 m.
    for (const way of ["through", "right"] as const) {
      const { world, graph, ai, car } = wideRoad(way, 3);
      try {
        expect(car.route).toHaveLength(2);
        const gap = ai.entryWait(graph, car, playerAt(40), toward(40), 40 / 3.6);
        expect(gap, way).toBeCloseTo(20.75, 1);
      } finally {
        world.free();
      }
    }
  });

  it("turning left, only for the player's car coming its new way (from its right)", () => {
    const { world, graph, ai, car } = wideRoad("left");
    try {
      expect(ai.entryWait(graph, car, playerAt(40), toward(40), 40 / 3.6)).toBeCloseTo(20.75, 1);
      expect(ai.entryWait(graph, car, playerAt(-40), toward(-40), 40 / 3.6)).toBe(Infinity);
    } finally {
      world.free();
    }
  });

  it("not for the player's car standing, far off (150 m at 40 km/h), or driving away", () => {
    const { world, graph, ai, car } = wideRoad("through");
    try {
      expect(ai.entryWait(graph, car, playerAt(40), toward(40), 0)).toBe(Infinity);
      expect(ai.entryWait(graph, car, playerAt(150), toward(150), 40 / 3.6)).toBe(Infinity);
      expect(ai.entryWait(graph, car, playerAt(40), toward(-40), 40 / 3.6)).toBe(Infinity);
    } finally {
      world.free();
    }
  });
});
