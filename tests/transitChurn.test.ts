// The 都営バス fleet (src/world/transit.ts) does not put a trip's bus on the road again and again: a bus
// that left out of view near its terminus or at the edge of the loaded roads is not followed by a new
// one for the same trip each tick (the review measured 23 and 46 in 110 s before the fix), and a
// bus whose route ends ahead drives there before it leaves. Transit runs whole here, on a small
// network served through a stubbed fetch, over a straight road due north, out of the camera's view.
import RAPIER from "@dimforge/rapier3d-compat";
import { readFileSync } from "node:fs";
import { Group, Scene, Vector3 } from "three";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { VehicleKind } from "../src/game/vehicleModels";
import { onLogLine } from "../src/log";
import type { ToeiBusNetwork, ToeiBusTimetable } from "../src/transit/data";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { TrafficAI } from "../src/world/traffic-ai";
import { Transit } from "../src/world/transit";
import { jstMs, linePoles, pattern } from "./transitFixture";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
vi.mock("../src/game/vehicleModels", async (original) => ({
  ...(await original<typeof import("../src/game/vehicleModels")>()),
  hasVehicleModel: () => true,
  createVehicle: (kind: VehicleKind) => {
    const [length, width, height] = kind === "bus" ? [10.5, 2.49, 3.1] : [4.6, 1.8, 1.5];
    return { object: new Group(), kind, length, width, height, wheels: [], beacons: [], lamps: new Map() };
  },
}));
beforeAll(() => RAPIER.init());
afterEach(() => vi.unstubAllGlobals());

const LAT0 = 35.68;
const LON0 = 139.7;
const frame = new LocalFrame(LAT0, LON0, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((LAT0 * Math.PI) / 180));

/** Roads due north along lon 139.7 from y = 0, cut at `cuts` (m). */
const roads = (cuts: number[]): RoadLine[] =>
  cuts.slice(1).map((y, i) => ({
    coords: [LON0, LAT0 + cuts[i] * LAT, LON0, LAT0 + y * LAT],
    width: 12,
    kind: "local",
    oneway: 0,
  }));

/** A pattern through `stops` poles 333.6 m apart (transitFixture), one trip at 08:00, a minute a stop. */
function data(stops: number): { network: ToeiBusNetwork; timetable: ToeiBusTimetable } {
  const poles = linePoles(stops);
  const path = poles.map((_, i) => i);
  return {
    network: { poles, routes: ["都０２"], patterns: [pattern(poles, "00009-1", "00009-1", path, path)] },
    timetable: {
      services: ["D"],
      calendar: [[0, 127, 20261201, 20271231]],
      exceptions: {},
      profiles: [[0, path.slice(1).map(() => 1)]],
      trips: [[0, 480]],
    },
  };
}

type Line = Record<string, unknown>;

/** Runs Transit for `seconds` from 08:01:40 with the focus 800 m up the line and 30 m to the east. */
async function run(stops: number, cuts: number[], seconds: number): Promise<Line[]> {
  const d = data(stops);
  const meta = JSON.parse(readFileSync("public/data/toei-bus/meta.json", "utf8")) as Line;
  vi.stubGlobal("fetch", async (url: string) => {
    const u = String(url);
    const body = u.endsWith("meta.json")
      ? meta
      : u.endsWith("network.json")
        ? d.network
        : u.endsWith("timetable.json")
          ? d.timetable
          : null;
    return { ok: body !== null, status: body ? 200 : 503, json: async () => body };
  });
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const scene = new Scene();
  const graph = new RoadGraph(roads(cuts), frame);
  for (const seg of graph.segments) seg.limit = 40;
  const ai = new TrafficAI(scene, world, () => 0, null);
  // In view for the traffic (no car of its own appears); out of view for the buses.
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  const transit = new Transit(scene, world, { heightAt: () => 40 } as never, {}, frame);
  const startMs = jstMs(2026, 12, 7, 8, 1, 40);
  let wall = 0;
  transit.attach({
    traffic: ai,
    clock: () => startMs + wall,
    isRealTime: () => true,
    graph: () => graph,
    isSeen: () => false,
  });
  const lines: Line[] = [];
  const off = onLogLine((_line, entry) => {
    if (String(entry.event).startsWith("transit_bus_")) lines.push(entry);
  });
  // The stubbed fetch answers at once: let the loading finish.
  await new Promise((r) => setTimeout(r, 20));
  // Off the road, so its car standing at the focus does not block the bus.
  const lat = LAT0 + 800 * LAT;
  const lon = LON0 + 30 * LON;
  const focus = frame.toLocal(lat, lon, 40).setY(0);
  try {
    for (let i = 0; i < seconds * 60; i++) {
      wall += 1000 / 60;
      transit.update({ wall, now: wall, lat, lon, focus });
      ai.update(1 / 60, focus, focus, new Vector3(0, 0, 1), 0);
    }
  } finally {
    off();
    world.free();
  }
  return lines;
}

const appeared = (lines: Line[]) => lines.filter((l) => l.event === "transit_bus_appeared").length;
const leftFor = (lines: Line[], reason: string) =>
  lines.filter((l) => l.event === "transit_bus_left" && l.reason === reason).length;

describe("the 都営バス fleet's churn", () => {
  it("puts the trip on the road once when its shape ends (1,000 m) before the road does (1,300 m)", async () => {
    const lines = await run(4, [0, 250, 500, 750, 1040, 1300], 110);
    expect(appeared(lines)).toBe(1);
    expect(leftFor(lines, "route_end")).toBe(0);
    // It drove to its last stop and called there before it left.
    const stops = lines.filter((l) => l.event === "transit_bus_stop").map((l) => l.stopIndex);
    expect(stops).toContain(3);
  });

  it("puts the trip on the road once when the loaded roads end (1,040 m) before its shape (2,335 m)", async () => {
    const lines = await run(8, [0, 250, 500, 750, 1040], 110);
    expect(appeared(lines)).toBe(1);
    expect(leftFor(lines, "route_end")).toBeLessThanOrEqual(1);
  });
});
