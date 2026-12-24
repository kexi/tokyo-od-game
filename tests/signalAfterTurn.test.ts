import { Vector3 } from "../src/gpu/math";
import { describe, expect, it } from "vitest";
import { AutoDriver, type DriveWorld } from "../src/game/autoDriver";
import { isSignalOmitted, noteIndicators, TURN_JUDGED_M } from "../src/game/signalOmission";
import { LocalFrame } from "../src/geo/frame";
import { steerLimit, WHEELBASE } from "../src/physics/vehicle";
import { laneOfOffset } from "../src/world/laneChange";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { TrafficControl } from "../src/world/trafficControl";

// 丸の内二丁目 (2026-12): out of a right turn into the lane by the centre line of a road of 3 lanes each
// way, the autopilot's path eases back to the left lane at once; it crossed the lane lines without the
// 合図 for it (第53条), as the turn it had just made still lay in the window its planned lane changes were
// looked for in. Places are east x, north y in metres.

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
const noSignals = { nextStop: () => null, state: () => "green" } as unknown as TrafficControl;

describe("合図 for the lane changes the path makes after a turn (第53条)", () => {
  it("out of a right turn into the lane by the centre line and over to the left lane: 左の合図 at each lane line", () => {
    // The road turned into starts with a narrower piece of 15 m: the curve ends on it near the centre
    // line, and the path goes over to the left lane of the wide road from there.
    const lines = [
      road(0, -150, 0, 0, 25),
      road(0, 0, 15, 0, 12),
      road(15, 0, 400, 0, 35),
      road(0, 0, -200, 0, 35),
    ];
    const graph = new RoadGraph(lines, frame);
    for (const seg of graph.segments) if (seg.line.width > 12) seg.lanes = 3;
    const east = graph.segments[2];
    const clock = gameClock(2026, 10, 1, 600);
    const world: DriveWorld = { graph, control: noSignals, turnRules: [], clock, obstacles: [] };
    const driver = new AutoDriver();
    const pos = at(-1.6, -140);
    const north = at(0, 1).sub(at(0, 0));
    let yaw = Math.atan2(north.x, north.z);
    driver.place(pos, yaw);
    expect(driver.plan(world, at(380, 5))).toBe(true);
    const memory = { left: -Infinity, right: -Infinity };
    let v = 0;
    let steer = 0;
    let lane: number | null = null;
    const changes: Array<{ side: "left" | "right"; omitted: boolean }> = [];
    const DT = 1 / 30;
    for (let t = 0; t < 70; t += DT) {
      const out = driver.update(DT, world, { position: pos, yaw, speed: v });
      noteIndicators(memory, driver.signal === "left", driver.signal === "right", t * 1000);
      steer += (out.input.steer * steerLimit(v) - steer) * Math.min(1, DT * 8);
      v = Math.max(0, v + (out.input.throttle * 4.16 - 0.12 * v - out.input.brake * 7) * DT);
      yaw += ((v * Math.tan(steer)) / WHEELBASE) * DT;
      pos.x += Math.sin(yaw) * v * DT;
      pos.z += Math.cos(yaw) * v * DT;
      // Counted as main.ts counts them: on the new street, once the turn has been judged.
      const isJudged = pos.distanceTo(new Vector3(at(0, 0).x, pos.y, at(0, 0).z)) > TURN_JUDGED_M;
      const isOnEast = pos.x > at(2, 0).x && Math.abs(pos.z - at(0, 0).z) < 17;
      if (!isJudged || !isOnEast) continue;
      const now = laneOfOffset(east, graph.nearestOn(east, pos).lateral);
      if (lane !== null && now !== lane) {
        const side = now < lane ? "left" : "right";
        changes.push({ side, omitted: isSignalOmitted(side, t * 1000, memory) });
      }
      lane = now;
    }
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.filter((c) => c.omitted)).toEqual([]);
    expect(lane).toBe(0);
  });
});
