// No generic route bus where a 都営バス route runs (design toei-bus-gtfs §3.3, src/transit/routeCover.ts,
// knowledge/transit-buses.md). What these guarantee: a street counts as on a route only when its 1/4,
// 1/2 and 3/4 points all lie within 12 m of a shape (a parallel street, a cross street and the
// expressway do not; a shape's long sparse edge does); and with Transit wired to the traffic as
// main.ts wires it, no generic bus appears on a route's street, generic buses still appear on the
// others, and the traffic's spawn draws are the same as without it (each bus drawn there comes as a
// car from the same draws).
import RAPIER from "@dimforge/rapier3d-compat";
import { readFileSync } from "node:fs";
import { Group, Scene, Vector3 } from "three";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { VehicleKind } from "../src/game/vehicleModels";
import type { ToeiBusNetwork, ToeiBusTimetable } from "../src/transit/data";
import { COVER_NEAR_M, coverShape, routeCover } from "../src/transit/routeCover";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { TrafficAI } from "../src/world/traffic-ai";
import { WIDE_ROAD_M } from "../src/world/trafficVolume";
import { Transit } from "../src/world/transit";
import { jstMs, pattern } from "./transitFixture";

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
type XY = [number, number];
/** [lat, lon] of a point x m east and y m north of the frame's origin. */
const geo = ([x, y]: XY): [number, number] => [LAT0 + y * LAT, LON0 + x * LON];
const street = (a: XY, b: XY, width = 12, more: Partial<RoadLine> = {}): RoadLine => {
  const [latA, lonA] = geo(a);
  const [latB, lonB] = geo(b);
  return { coords: [lonA, latA, lonB, latB], width, kind: "local", oneway: 0, ...more };
};

/** The shape due east along y = 0 from x = −400 to 400 m, as [lat, lon] points `step` m apart. */
const eastward = (step: number) =>
  coverShape(Array.from({ length: Math.round(800 / step) + 1 }, (_, i) => geo([-400 + i * step, 0])));

/** Whether each street, in a graph of its own, is wholly on the route. */
const onRoute = (lines: RoadLine[], step = 50) =>
  lines.map((line) => {
    const graph = new RoadGraph([line], frame);
    const cover = routeCover(graph.segments, [eastward(step)], frame);
    return graph.segments.length > 0 && graph.segments.every((s) => cover.roads.has(s));
  });

describe("which streets a route runs on", () => {
  it("takes a street along the shape, and one 8 m off it, but not a parallel street 30 m away", () => {
    expect(
      onRoute([street([-300, 0], [-100, 0]), street([0, 8], [200, 8]), street([0, 30], [200, 30])]),
    ).toEqual([true, true, false]);
  });

  it("does not take a cross street that meets the shape at its end or crosses it", () => {
    expect(onRoute([street([0, 0], [0, 120]), street([100, -60], [100, 60])])).toEqual([false, false]);
  });

  it("takes a street under a shape's long edge whose ends both lie outside the graph (sparse points)", () => {
    // One edge of 1,600 m: its points are 600 m beyond the street's ends on both sides.
    const graph = new RoadGraph([street([-100, 4], [100, 4])], frame);
    const long = coverShape([geo([-800, 0]), geo([800, 0])]);
    const cover = routeCover(graph.segments, [long], frame);
    expect(cover.roads.size).toBe(graph.segments.length);
    expect(cover.shapes).toBe(1);
  });

  it("never takes the expressway, even right on the shape", () => {
    expect(onRoute([street([-200, 0], [200, 0], 12, { cls: "expressway" })])).toEqual([false]);
  });

  it(`takes a street only when all three probes are within ${COVER_NEAR_M} m: one that leaves the shape is not`, () => {
    // From the shape at x = 0 to 60 m north at x = 200: its 3/4 point is 45 m off.
    expect(onRoute([street([0, 0], [200, 60])])).toEqual([false]);
  });
});

describe("generic buses and the 都営バス routes, wired as main.ts wires them", () => {
  /** Nine wide streets due east, 111 m apart; the route runs along the middle one (y = 0). */
  const streets: RoadLine[] = Array.from({ length: 9 }, (_, i) =>
    street([-360, (i - 4) * 111], [360, (i - 4) * 111], WIDE_ROAD_M + 3),
  );
  const poles: ToeiBusNetwork["poles"] = [
    ["0001-01", ...geo([-350, 0])],
    ["0002-01", ...geo([350, 0])],
  ];
  const network: ToeiBusNetwork = {
    poles,
    routes: ["都０３"],
    patterns: [pattern(poles, "00003-1", "00003-1", [0, 1], [0, 1])],
  };
  /** One trip at 08:00: none runs at 03:00, when the traffic fills, so no 都営バス is on the road. */
  const timetable: ToeiBusTimetable = {
    services: ["D"],
    calendar: [[0, 127, 20261201, 20271231]],
    exceptions: {},
    profiles: [[0, [3]]],
    trips: [[0, 480]],
  };

  type Inside = { serial: number; cars: Array<{ seg: Segment; vehicle: { kind: string } | null }> };

  /** The cars that appeared filling from spawn serial `seed`, each with whether its street is the route's. */
  async function fill(seed: number, wired: boolean) {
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
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const graph = new RoadGraph(streets, frame);
      const ai = new TrafficAI(new Scene(), world, () => 0);
      ai.setGraph(graph, false);
      ai.isSeen = () => false;
      const transit = new Transit({ heightAt: () => 40 } as never, frame);
      const startMs = jstMs(2026, 12, 7, 3, 0, 0);
      let wall = 0;
      transit.attach({
        traffic: ai,
        clock: () => startMs + wall,
        isRealTime: () => false,
        graph: () => graph,
        isSeen: () => false,
      });
      if (wired) ai.noGenericBus = (seg) => transit.carriesRoute(seg);
      // The stubbed fetch answers at once: let the loading finish.
      await new Promise((r) => setTimeout(r, 20));
      const inside = ai as unknown as Inside;
      inside.serial = seed;
      const focus = new Vector3();
      for (let i = 0; i < 60; i++) {
        wall += 1000 / 60;
        transit.update({ wall, now: wall, lat: LAT0, lon: LON0, focus });
        ai.update(1 / 60, focus, focus, new Vector3(0, 0, 1), 0);
      }
      const routeSegs = graph.segments.filter((s) => Math.abs(s.pts[0].z) < 1);
      const cars = inside.cars.map((c) => ({
        kind: c.vehicle?.kind ?? "car",
        onRoute: Math.abs(c.seg.pts[0].z) < 1,
      }));
      return {
        cars,
        serial: inside.serial,
        covered: graph.segments.filter((s) => transit.carriesRoute(s)),
        routeSegs,
        shown: transit.shown(),
      };
    } finally {
      world.free();
    }
  }

  it("lets no generic bus appear on the route's street, and still lets them appear on the others", async () => {
    let barredStreetBuses = 0;
    let freeStreetBuses = 0;
    let routeBusesUnwired = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const wired = await fill(seed, true);
      const unwired = await fill(seed, false);
      expect(wired.shown).toBe(0);
      expect(wired.covered).toEqual(wired.routeSegs);
      barredStreetBuses += wired.cars.filter((c) => c.kind === "bus" && c.onRoute).length;
      freeStreetBuses += wired.cars.filter((c) => c.kind === "bus" && !c.onRoute).length;
      routeBusesUnwired += unwired.cars.filter((c) => c.kind === "bus" && c.onRoute).length;
    }
    expect(barredStreetBuses).toBe(0);
    expect(freeStreetBuses).toBeGreaterThan(0);
    // The check means something only if buses appear on that street without the wiring.
    expect(routeBusesUnwired).toBeGreaterThan(0);
  });

  it("keeps the traffic's spawn draws: the same cars in the same order, a bus on the route's street coming as a car", async () => {
    for (let seed = 1; seed <= 20; seed++) {
      const wired = await fill(seed, true);
      const unwired = await fill(seed, false);
      expect(wired.serial).toBe(unwired.serial);
      expect(wired.cars).toEqual(
        unwired.cars.map((c) => (c.kind === "bus" && c.onRoute ? { ...c, kind: "car" } : c)),
      );
    }
  });
});
