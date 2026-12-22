import { describe, expect, it } from "vitest";
import { Vector3 } from "../src/gpu";
import { AutoDriver, type DriveObstacle, type DriveWorld } from "../src/game/autoDriver";
import { LocalFrame } from "../src/geo/frame";
import { steerLimit, WHEELBASE } from "../src/physics/vehicle";
import { RuleEngine, streetRules, type RuleControl } from "../src/rules/engine";
import type { RuleEvent } from "../src/rules/types";
import type { CrosswalkWalker } from "../src/world/crosswalkYield";
import type { AppliedRegulations } from "../src/world/regulations";
import { RoadGraph, speedLimit } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { PedLight, TrafficControl } from "../src/world/trafficControl";

// The self-driving car at a 横断歩道 (第38条) and the rule that books the player there, on one drive:
// whatever the autopilot does, the rule finds nothing. Metres east (x) and north (y).
const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const eastOf = (p: Vector3) => (frame.toGeodetic(p).lon - 139.76) / LON;
const northOf = (p: Vector3) => (frame.toGeodetic(p).lat - 35.68) / LAT;
const NORTH_YAW = Math.PI;
/** The crosswalk's middle, and the front bumper from the car's centre. */
const STRIPES_Y = 100;
const NOSE = 2.15;

type Moment = { y: number; speed: number; t: number };
type Scene = {
  width?: number;
  light?: PedLight | null;
  /** The people and vehicles about at each step, moved by the test. */
  walkers?: (now: Moment) => CrosswalkWalker[];
  vehicles?: DriveObstacle[];
  /** The car's brakes: the hardest braking (m/s²) and how late it follows the pedal (s). */
  brakes?: { most: number; lag: number };
};

/** A two-way street north with a crosswalk at y = 100, driven 180 m by the autopilot (kinematic car). */
function run(scene: Scene, seconds = 60) {
  const graph = new RoadGraph(
    [
      {
        coords: [139.76, 35.68, 139.76, 35.68 + 300 * LAT],
        width: scene.width ?? 8,
        oneway: 0,
        kind: "local",
      },
    ],
    frame,
  );
  graph.segments[0].lanes = (scene.width ?? 8) > 12 ? 2 : 1;
  const hit = graph.nearest(at(0, STRIPES_Y), 3)!;
  const crossings = [{ seg: hit.seg, s: hit.s, pos: at(0, STRIPES_Y) }];
  const control = {
    nextStop: () => null,
    state: () => "green",
    pedLight: () => scene.light ?? null,
    crossed: () => [],
    permits: () => "go",
    permitsBefore: () => "go",
  } as unknown as TrafficControl;
  // With two lanes a side, the autopilot keeps to the left one (x −4.9).
  const pos = at((scene.width ?? 8) > 12 ? -4.9 : -2, 10);
  const now: Moment = { y: 10, speed: 0, t: 0 };
  let walkers: CrosswalkWalker[] = [];
  const world: DriveWorld = {
    graph,
    control,
    turnRules: [],
    clock: gameClock(2026, 10, 1, 600),
    obstacles: [],
    vehicles: scene.vehicles ?? [],
    crossings,
    walkersNear: () => walkers,
  };
  const driver = new AutoDriver();
  driver.place(pos, NORTH_YAW);
  expect(driver.plan(world, at(0, 190))).toBe(true);
  const rules = new RuleEngine(streetRules(control as unknown as RuleControl));
  const events: RuleEvent[] = [];
  const frames: Moment[] = [];
  let v = 0;
  let yaw = NORTH_YAW;
  let steer = 0;
  let braking = 0;
  const brakes = scene.brakes ?? { most: 7, lag: 0 };
  let prev: Vector3 | null = null;
  const dt = 1 / 30;
  for (let i = 0; i * dt < seconds; i++) {
    walkers = scene.walkers?.(now) ?? [];
    const out = driver.update(dt, world, { position: pos, yaw, speed: v });
    if (out.done) break;
    steer += (out.input.steer * steerLimit(v) - steer) * Math.min(1, dt * 8);
    braking +=
      (out.input.brake * brakes.most - braking) * (brakes.lag > 0 ? Math.min(1, dt / brakes.lag) : 1);
    v = Math.max(0, v + (out.input.throttle * 4.16 - 0.12 * v - braking) * dt);
    yaw += ((v * Math.tan(steer)) / WHEELBASE) * dt;
    pos.x += Math.sin(yaw) * v * dt;
    pos.z += Math.cos(yaw) * v * dt;
    for (const o of scene.vehicles ?? []) {
      o.position.x += Math.sin(o.heading!) * o.speed! * dt;
      o.position.z += Math.cos(o.heading!) * o.speed! * dt;
    }
    Object.assign(now, { y: northOf(pos), speed: v, t: i * dt });
    frames.push({ ...now });
    if (i % 6 !== 0) continue;
    const road = graph.nearest(pos, 30);
    const forward = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    events.push(
      ...rules.step({
        now: 10_000 + i * dt * 1000,
        clock: world.clock,
        kmh: v * 3.6,
        car: pos.clone(),
        forward,
        prev,
        jumped: prev === null,
        onDeck: false,
        graph,
        applied: { turnRules: [], laneUse: [], crossings } as unknown as AppliedRegulations,
        road,
        align: road ? forward.dot(road.dir) : 0,
        limit: road ? speedLimit(road.seg) : null,
        limitKind: null,
        isTurning: false,
        route: null,
        routeAt: 0,
        others: (scene.vehicles ?? []).map((o) => ({
          key: o,
          position: o.position,
          forward: new Vector3(Math.sin(o.heading!), 0, Math.cos(o.heading!)),
          speed: o.speed!,
          kind: null,
        })),
        walkers,
        onPavement: false,
        hornAt: -Infinity,
      }),
    );
    prev = pos.clone();
  }
  const found = events.flatMap((e) => (e.type === "violation" ? [e.detail ?? e.violation.kind] : []));
  /** When the nose came onto the stripes, and the longest stand short of them (s). */
  const onStripes = frames.find((f) => f.y + NOSE > STRIPES_Y - 2);
  const stoodFor = frames.filter((f) => f.speed < 0.25 && f.y > 60 && f.y + NOSE < STRIPES_Y - 2).length * dt;
  /** How far short of the stripes the nose was when the car first stood (m). */
  const stop = frames.find((f) => f.speed < 0.05 && f.y > 60);
  const shortBy = stop ? STRIPES_Y - 2 - (stop.y + NOSE) : null;
  return { found, onStripes, stoodFor, shortBy, last: frames.at(-1)! };
}

const EAST = new Vector3(1, 0, 0);
const isNear = (now: Moment, m: number) => now.y > STRIPES_Y - m;

describe("the self-driving car at a crosswalk (第38条)", () => {
  it("drives on over an empty one", () => {
    const r = run({});
    expect(r.found).toEqual([]);
    expect(r.stoodFor).toBe(0);
    expect(r.last.y).toBeGreaterThan(170);
  });

  it("stops for someone waiting, lets them over, and goes on", () => {
    // As the game's people do: they wait while the car comes, and set off once it is nearly stopped.
    const person = { key: {}, position: at(-5, STRIPES_Y), forward: EAST };
    let isOver = false;
    const r = run({
      walkers: (now) => {
        const { position } = person;
        const isSettingOff = isNear(now, 25) && now.speed < 2;
        isOver ||= isSettingOff;
        if (isOver) position.x += 1.3 / 30;
        if (eastOf(position) > 5) return [];
        return [{ ...person, state: isOver ? "crossing" : "waiting" }];
      },
    });
    expect(r.found).toEqual([]);
    expect(r.stoodFor).toBeGreaterThan(1);
    expect(eastOf(person.position)).toBeGreaterThan(0);
    expect(r.last.y).toBeGreaterThan(170);
  });

  it("goes on after a while past someone who waits on", () => {
    const person: CrosswalkWalker = {
      key: {},
      position: at(-5, STRIPES_Y),
      forward: EAST,
      state: "waiting",
    };
    const r = run({ walkers: () => [person] });
    expect(r.found).toEqual([]);
    expect(r.stoodFor).toBeGreaterThan(3);
    expect(r.stoodFor).toBeLessThan(8);
    expect(r.last.y).toBeGreaterThan(170);
  });

  it.each([
    { most: 7, lag: 0 },
    { most: 5, lag: 0.3 },
    { most: 4, lag: 0.4 },
  ])("stands short of the stripes with brakes of $most m/s² that follow in $lag s", (brakes) => {
    const person: CrosswalkWalker = {
      key: {},
      position: at(-1, STRIPES_Y),
      forward: EAST,
      state: "crossing",
    };
    const r = run({ brakes, walkers: (now) => (now.t < 25 ? [person] : []) });
    expect(r.shortBy).toBeGreaterThan(0.3);
    expect(r.shortBy).toBeLessThan(3);
    expect(r.found).toEqual([]);
    expect(r.last.y).toBeGreaterThan(170);
  });

  it("does not stop for them under a red walk light", () => {
    const person: CrosswalkWalker = {
      key: {},
      position: at(-5, STRIPES_Y),
      forward: EAST,
      state: "waiting",
    };
    const r = run({ light: "stop", walkers: () => [person] });
    expect(r.found).toEqual([]);
    expect(r.stoodFor).toBe(0);
  });

  const beside = (y: number, speed: number): DriveObstacle => ({
    position: at(-1.6, y),
    heading: NORTH_YAW,
    speed,
    kind: "vehicle",
    key: {},
  });

  it("stops once before going past a car standing at it in the next lane (第2項)", () => {
    const r = run({ width: 14, vehicles: [beside(STRIPES_Y - 5, 0)] });
    expect(r.found).toEqual([]);
    expect(r.stoodFor).toBeGreaterThan(0);
    expect(r.last.y).toBeGreaterThan(170);
  });

  it("does not draw level with a slower car in the 30 m before it (第3項)", () => {
    const r = run({ width: 14, vehicles: [beside(45, 4)] });
    expect(r.found).toEqual([]);
    expect(r.last.y).toBeGreaterThan(170);
  });

  it("keeps a distance behind a moving car that the 車間距離 rule finds enough (第26条)", () => {
    const ahead = { ...beside(30, 8), position: at(-2, 30) };
    const r = run({ vehicles: [ahead] });
    expect(r.found).toEqual([]);
    expect(r.last.y).toBeGreaterThan(170);
  });
});
