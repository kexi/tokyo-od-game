import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { AutoDriver, type DriveWorld } from "../src/game/autoDriver";
import { steerLimit, WHEELBASE } from "../src/physics/vehicle";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { TrafficControl } from "../src/world/trafficControl";

// 三原橋 (2026-12): along 晴海通り the paving's edge comes in from 1.5 m to 0.46 m off the autopilot's
// lane over 24 m. The line kept clear of the kerb (keepLeftOffset) was read only beside the car, so
// at 55 km/h it moved right only once the body was over the kerb, and the car rode up onto the
// pavement. It is now read on ahead as far as the look-ahead and 6 m more (AutoDriver.keptLeft).
// Places are east x, north y in metres.

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const en = (x: number, z: number) => {
  const g = frame.toGeodetic(at(0, 0).set(x, 0, z));
  return { x: (g.lon - 139.76) / LON, y: (g.lat - 35.68) / LAT };
};
/** A 12 m one-way street 600 m north (60 km/h). */
const street: RoadLine = {
  coords: [139.76, 35.68, 139.76, 35.68 + 600 * LAT],
  width: 12,
  oneway: 1,
  kind: "local",
};
const noSignals = { nextStop: () => null, state: () => "green" } as unknown as TrafficControl;
const DT = 1 / 30;
const OWN_HALF_WIDTH = 0.92;
/** The paving's edge west of the centreline (m): 6 m, coming in to 4.2 m from 200 to 224 m north. */
const kerbAt = (y: number) => (y < 200 ? 6 : y > 224 ? 4.2 : 6 - ((y - 200) / 24) * 1.8);

function drive() {
  const graph = new RoadGraph([street], frame);
  const driver = new AutoDriver();
  const world: DriveWorld = {
    graph,
    control: noSignals,
    turnRules: [],
    clock: gameClock(2026, 10, 1, 600),
    obstacles: [],
    vehicles: [],
    isPavement: (x, z) => {
      const p = en(x, z);
      return p.x < -kerbAt(p.y);
    },
  };
  const p0 = at(-4.5, 20);
  let yaw = Math.atan2(at(-4.5, 21).sub(p0).x, at(-4.5, 21).sub(p0).z);
  driver.place(p0, yaw);
  expect(driver.plan(world, at(-3, 590))).toBe(true);
  const pos = p0.clone();
  let v = 50 / 3.6;
  let steer = 0;
  let leastToKerb = Infinity;
  let westAt150 = Number.NaN;
  let westAt200 = Number.NaN;
  for (let t = 0; t < 25; t += DT) {
    const out = driver.update(DT, world, { position: pos, yaw, speed: v });
    steer += (out.input.steer * steerLimit(v) - steer) * Math.min(1, DT * 8);
    v = Math.max(0, v + (out.input.throttle * 4.16 - 0.12 * v - out.input.brake * 7) * DT);
    yaw += ((v * Math.tan(steer)) / WHEELBASE) * DT;
    pos.x += Math.sin(yaw) * v * DT;
    pos.z += Math.cos(yaw) * v * DT;
    const p = en(pos.x, pos.z);
    // The body's west side against the kerb beside its centre (the car runs nearly north).
    if (p.y > 100 && p.y < 300) leastToKerb = Math.min(leastToKerb, kerbAt(p.y) - (-p.x + OWN_HALF_WIDTH));
    if (Number.isNaN(westAt150) && p.y >= 150) westAt150 = -p.x;
    if (Number.isNaN(westAt200) && p.y >= 200) westAt200 = -p.x;
    if (out.done || p.y > 320) break;
  }
  return { leastToKerb, westAt150, westAt200 };
}

describe("the line kept clear of a kerb coming in ahead (三原橋)", () => {
  it("is already moving right as the car comes to where the kerb starts coming in, and its body keeps 0.3 m off it", () => {
    const r = drive();
    // Before: the line moved only once the kerb beside the car came in (from 200 m).
    expect(r.westAt150 - r.westAt200).toBeGreaterThan(0.3);
    expect(r.leastToKerb).toBeGreaterThan(0.3);
  });
});
