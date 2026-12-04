// A 都営バス coming down the road the camera looks along comes into view: Transit (src/world/transit.ts)
// puts buses beyond the 400 m the game's view test sees (main.ts isSeen), so a trip approaching from
// straight ahead has a place to appear. The second version put them within 350 m and such a bus
// never came into view (Fable's review: 0 of 16,200 frames); and each trip still appears once (no
// churn). Transit runs whole on a straight 3.8 km bus street with a trip every 2 minutes, through a
// stubbed fetch; the camera is a 35° half cone out to 400 m, as main.ts's isSeen without occlusion.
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

/**
 * The camera at the focus moving from `fromY` to `toY` (m up the line, 30 m east of it) over
 * `seconds`, looking that way: the share of frames with a bus in its view, and the buses put on the
 * road by trip.
 */
async function drive(fromY: number, toY: number, seconds: number) {
  // Twelve poles 333.6 m apart due north (3,670 m), a trip every 2 minutes from 07:00 (667 m apart).
  const poles = linePoles(12);
  const path = poles.map((_, i) => i);
  const network: ToeiBusNetwork = {
    poles,
    routes: ["都０２"],
    patterns: [pattern(poles, "00009-1", "00009-1", path, path)],
  };
  const trips: number[] = [];
  for (let start = 420; start <= 600; start += 2) trips.push(0, start);
  const timetable: ToeiBusTimetable = {
    services: ["D"],
    calendar: [[0, 127, 20261201, 20271231]],
    exceptions: {},
    profiles: [[0, path.slice(1).map(() => 1)]],
    trips: [trips],
  };
  const meta = JSON.parse(readFileSync("public/data/toei-bus/meta.json", "utf8")) as unknown;
  vi.stubGlobal("fetch", async (url: string) => {
    const u = String(url);
    const body = u.endsWith("meta.json")
      ? meta
      : u.endsWith("network.json")
        ? network
        : u.endsWith("timetable.json")
          ? timetable
          : null;
    return { ok: body !== null, status: body ? 200 : 503, json: async () => body };
  });
  const cuts: number[] = [];
  for (let y = 0; y <= 3800; y += 200) cuts.push(y);
  const lines: RoadLine[] = cuts.slice(1).map((y, i) => ({
    coords: [LON0, LAT0 + cuts[i] * LAT, LON0, LAT0 + y * LAT],
    width: 12,
    kind: "local",
    oneway: 0,
  }));
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const scene = new Scene();
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) seg.limit = 40;
  const ai = new TrafficAI(scene, world, () => 0, null);
  // In view for the traffic (no car of its own appears).
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  const transit = new Transit(scene, world, { heightAt: () => 40 } as never, {}, frame);
  const startMs = jstMs(2026, 12, 7, 8, 0, 0);
  let wall = 0;
  const cam = new Vector3();
  const fwd = new Vector3();
  const isSeen = (p: Vector3) => {
    const dx = p.x - cam.x;
    const dz = p.z - cam.z;
    const d = Math.hypot(dx, dz);
    return d < 400 && d > 0 && (dx * fwd.x + dz * fwd.z) / d > Math.cos((35 * Math.PI) / 180);
  };
  transit.attach({
    traffic: ai,
    clock: () => startMs + wall,
    isRealTime: () => true,
    graph: () => graph,
    isSeen,
  });
  const byTrip = new Map<string, number>();
  const off = onLogLine((_line, e) => {
    if (e.event === "transit_bus_appeared")
      byTrip.set(String(e.tripId), (byTrip.get(String(e.tripId)) ?? 0) + 1);
  });
  await new Promise((r) => setTimeout(r, 20));
  const at = (y: number) => frame.toLocal(LAT0 + y * LAT, LON0 + 30 * LON, 40).setY(0);
  fwd.copy(at(toY)).sub(at(fromY)).normalize();
  let seenFrames = 0;
  const n = seconds * 60;
  try {
    for (let i = 0; i < n; i++) {
      wall += 1000 / 60;
      const y = fromY + ((toY - fromY) * i) / n;
      const focus = at(y);
      cam.copy(focus);
      transit.update({ wall, now: wall, lat: LAT0 + y * LAT, lon: LON0 + 30 * LON, focus });
      ai.update(1 / 60, focus, focus, fwd, Math.abs(toY - fromY) / seconds);
      const isBusSeen = transit.snapshot().some((b) => isSeen(new Vector3(b.x, 0, b.z)));
      if (isBusSeen) seenFrames++;
    }
  } finally {
    off();
    world.free();
  }
  return { seenShare: seenFrames / n, mostPerTrip: Math.max(0, ...byTrip.values()), trips: byTrip.size };
}

describe("a 都営バス coming down the road the camera looks along", () => {
  it("comes into view when the player drives towards the buses at 40 km/h, each trip put on the road once", async () => {
    const r = await drive(3300, 1300, 180);
    expect(r.trips).toBeGreaterThan(0);
    expect(r.seenShare).toBeGreaterThan(0.2);
    expect(r.mostPerTrip).toBe(1);
  });

  it("comes into view for a player standing and looking down the line the buses come up", async () => {
    const r = await drive(1800, 1799, 180);
    expect(r.trips).toBeGreaterThan(0);
    expect(r.seenShare).toBeGreaterThan(0.2);
    expect(r.mostPerTrip).toBe(1);
  });
});
