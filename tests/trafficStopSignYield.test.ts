// 三原橋 (2026-12): a traffic car came out of a 4.3 m street's 一時停止 across 晴海通り in front
// of the autopilot: after its stop the sign's rule let it on at once, and the look at crossing traffic
// (赤の点滅's) saw only the traffic's own cars. After the stop at a 一時停止 sign it now lets by
// whatever comes along the crossing road, the player's car too (第43条).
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
/** A 4.3 m street north, its 一時停止 line 200 m on, the junction node 3 m past it. */
const side: RoadLine = {
  coords: [139.76, 35.68, 139.76, 35.68 + 400 * LAT],
  width: 4.3,
  kind: "local",
  oneway: 0,
};

type Inside = {
  stopGap(graph: RoadGraph, car: unknown, dt: number): number;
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
