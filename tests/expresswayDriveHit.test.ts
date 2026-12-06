import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  createExpresswayHooks,
  type ExpresswayDriveDeps,
  insideHit,
  rideHit,
  routeGaveUp,
} from "../src/debug/expresswayDrive";
import type { AutoDriver } from "../src/game/autoDriver";
import { LocalFrame } from "../src/geo/frame";
import type { DriveInput, Vehicle } from "../src/physics/vehicle";
import type { ExpresswayDecks } from "../src/world/expresswayDeck";
import { RoadGraph, type RoadLine } from "../src/world/roads";

// The drive hook's surface under the car (P2.7-5, 4.4's |dy|): a hit clamped to the end of one chunk
// while the car is already on the next one must be measured on the next one. Two chunks of one run
// at 5 % (posted 60 then 50, as 45021976:10 → :11), joined at a node.
const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const deck = (y0: number, y1: number, xid: string, limit: number, ids: [string, string]): RoadLine => ({
  coords: [139.76, 35.68 + y0 * LAT, 139.76, 35.68 + y1 * LAT],
  width: 9.25,
  oneway: 1,
  kind: "highway",
  source: "osm",
  cls: "expressway",
  structure: "viaduct",
  level: 1,
  xid,
  limit,
  nodeIds: ids,
});

describe("insideHit: the drive hook's surface past a seam", () => {
  const graph = new RoadGraph(
    [deck(-100, 0, "45021976:10", 60, ["a", "j"]), deck(0, 100, "45021976:11", 50, ["j", "b"])],
    frame,
  );
  const [first, next] = ["45021976:10", "45021976:11"].map((x) =>
    graph.segments.find((s) => s.line.xid === x)!,
  );
  // 5 % up the whole way, the joint at 10 m.
  first.elev = [5, 10];
  next.elev = [10, 15];

  it("measures 3 m past the seam on the next chunk (within 1 cm of its face), not at the first's clamped end", () => {
    const p = frame.toLocal(35.68 + 3 * LAT, 139.76, frame.origin.h).setY(10.15 + 0.5);
    const clamped = { seg: first, s: first.length };
    const hit = insideHit(graph, p, clamped);
    expect(hit.seg).toBe(next);
    const face = graph.surfaceY(next, hit.s)!;
    expect(Math.abs(face - 10.15)).toBeLessThan(0.01);
    // The clamped end would have read 10.00: the 0.15 m the drive took for a bump.
    expect(Math.abs(graph.surfaceY(first, first.length)! - 10)).toBeLessThan(0.01);
  });

  it("leaves a hit inside its segment as it is", () => {
    const p = frame.toLocal(35.68 - 50 * LAT, 139.76, frame.origin.h).setY(8);
    const inside = { seg: first, s: 50 };
    expect(insideHit(graph, p, inside)).toBe(inside);
  });
});

describe("insideHit across runs (S6 PR 7c1, F4: a viaduct seamed into a ground run)", () => {
  // 4853798 → 203873824 at −9 %: the viaduct's last chunk and the ground run's first, two runs
  // joined at the seam's node.
  const graph = new RoadGraph(
    [deck(-100, 0, "4853798:3", 40, ["a", "seam"]), deck(0, 100, "203873824:0", 40, ["seam", "b"])],
    frame,
  );
  const [viaduct, ground] = ["4853798:3", "203873824:0"].map((x) =>
    graph.segments.find((s) => s.line.xid === x)!,
  );
  viaduct.elev = [9, 0];
  ground.elev = [0, -9];

  it("measures 3 m before the seam on the viaduct (within 1 cm of its face), not at the ground run's clamped start", () => {
    const p = frame.toLocal(35.68 - 3 * LAT, 139.76, frame.origin.h).setY(0.27 + 0.5);
    const clamped = { seg: ground, s: 0 };
    const hit = insideHit(graph, p, clamped);
    expect(hit.seg).toBe(viaduct);
    expect(Math.abs(graph.surfaceY(viaduct, hit.s)! - 0.27)).toBeLessThan(0.01);
  });

  it("does not take a deck of another run that does not meet it at that end", () => {
    const apart = new RoadGraph(
      [deck(-100, 0, "4853798:3", 40, ["a", "x"]), deck(0, 100, "203873824:0", 40, ["y", "b"])],
      frame,
    );
    const g = apart.segments.find((s) => s.line.xid === "203873824:0")!;
    const p = frame.toLocal(35.68 - 3 * LAT, 139.76, frame.origin.h).setY(1);
    const clamped = { seg: g, s: 0 };
    expect(insideHit(apart, p, clamped)).toBe(clamped);
  });
});

describe("rideHit: the ride on the autopilot's route (review of 7c1, A)", () => {
  // A ramp 1.6 m over a main line along the same plan line (24402125:2 over 45068170:0): a car on
  // the ramp is within SURFACE_GATE of both, and locate answers the main line (deckRank).
  const main = deck(-100, 100, "45068170:0", 60, ["m0", "m1"]);
  const ramp: RoadLine = { ...deck(-50, 50, "24402125:2", 40, ["r0", "r1"]), cls: "ramp" };
  const graph = new RoadGraph([main, ramp], frame);
  const [m, r] = ["45068170:0", "24402125:2"].map((x) => graph.segments.find((s) => s.line.xid === x)!);
  m.elev = [0, 0];
  r.elev = [1.6, 1.6];
  const p = frame.toLocal(35.68, 139.76, frame.origin.h).setY(1.6 + 0.8);

  it("measures a car on the ramp of its route against the ramp (within 1 cm)", () => {
    const hit = rideHit(graph, p, [], new Set([r]));
    expect(hit?.seg).toBe(r);
    expect(Math.abs(graph.surfaceY(r, hit!.s)! - 1.6)).toBeLessThan(0.01);
  });

  it("falls back to the graph's locate off the route (the main line here, as before)", () => {
    expect(rideHit(graph, p, [], null)?.seg).toBe(m);
    expect(rideHit(graph, p, [], new Set())?.seg).toBe(m);
  });
});

describe("route → stop: why the autopilot gave up (fix/drive-gave-up)", () => {
  // control-two-way (riders off): the autopilot gave up stuck 7 m short of the place, and the street
  // drive's result said gaveUp null. main.ts drops the autopilot in the same update its driver gives
  // up, so the hook's deps.autopilot.driver() is null from then on, at its sampler and at stop.
  type FakeDriver = { route: null; gaveUp: AutoDriver["gaveUp"]; yieldingAtMerge: boolean };
  const drive = () => {
    // The place 7 m ahead of the car (within ARRIVED_M), no road graph (the sampler only brakes).
    const place = new Vector3(0, 0, 7);
    let driver: FakeDriver | null = null;
    let frame: ((dt: number) => DriveInput) | null = null;
    const deps: ExpresswayDriveDeps = {
      graph: () => null,
      vehicle: { position: () => new Vector3(), forwardSpeed: () => 0, yaw: () => 0 } as unknown as Vehicle,
      decks: { colliderCount: () => 0 } as unknown as ExpresswayDecks,
      setDrive: (fn) => {
        frame = fn;
      },
      snapCamera: () => {},
      blocker: () => null,
      autopilot: {
        start: () => {
          driver = { route: null, gaveUp: null, yieldingAtMerge: false };
          return true;
        },
        driver: () => driver as unknown as AutoDriver | null,
        input: () => null,
        violations: () => [],
        toLocal: () => place.clone(),
      },
    };
    const hooks = createExpresswayHooks(deps);
    expect(hooks.route({ lat: 35.666, lon: 139.75 })).toBe(true);
    const step = () => frame?.(1 / 60);
    // main.ts's frame where the driver gives up: AutoDriver.update sets its gaveUp, then
    // updateAutopilot logs autopilot_gave_up and stopAutopilot sets the autopilot to null.
    const giveUp = (why: "stuck" | "blocked") => {
      driver!.gaveUp = why;
      driver = null;
    };
    const switchOff = () => {
      driver = null;
    };
    return { hooks, step, giveUp, switchOff };
  };

  it.each(["stuck", "blocked"] as const)(
    "says %s when the driver gave up within ARRIVED_M, the autopilot already dropped",
    (why) => {
      const d = drive();
      for (let i = 0; i < 30; i++) d.step();
      d.giveUp(why);
      for (let i = 0; i < 30; i++) d.step();
      expect(d.hooks.stop("control-two-way")).toMatchObject({ arrived: true, gaveUp: why });
    },
  );

  it("says null when the autopilot was switched off at the place with nothing given up", () => {
    const d = drive();
    d.step();
    d.switchOff();
    d.step();
    expect(d.hooks.stop("arrived")).toMatchObject({ arrived: true, gaveUp: null });
  });
});

describe("routeGaveUp: what stop() writes as the autopilot's end", () => {
  const driver = (gaveUp: AutoDriver["gaveUp"]) => ({ gaveUp });
  it.each([
    {
      what: "stuck within ARRIVED_M, dropped",
      arrived: true,
      now: null,
      started: driver("stuck"),
      is: "stuck",
    },
    {
      what: "blocked within ARRIVED_M, dropped",
      arrived: true,
      now: null,
      started: driver("blocked"),
      is: "blocked",
    },
    {
      what: "stuck far short: its reason, not stopped",
      arrived: false,
      now: null,
      started: driver("stuck"),
      is: "stuck",
    },
    { what: "arrived with nothing given up", arrived: true, now: null, started: driver(null), is: null },
    {
      what: "still driving at stop (the 60 s cap)",
      arrived: false,
      now: driver(null),
      started: driver(null),
      is: null,
    },
    {
      what: "switched off short with nothing given up",
      arrived: false,
      now: null,
      started: driver(null),
      is: "stopped",
    },
  ])("$what → $is", ({ arrived, now, started, is }) => {
    expect(routeGaveUp(arrived, now, started)).toBe(is);
  });
});
