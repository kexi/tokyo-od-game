// What this guarantees (第34条, knowledge/transit-buses.md「左折の後の振れ」): a traffic vehicle turning
// at a junction drives a turning arc, not the lane to the node and a jump to the next lane. On a
// synthetic corner (7.5, 14 and 20.5 m carriageways; 60°, 90° and 119° — 120° and more is a U-turn the
// traffic does not pick; left and right; one vehicle at a time, no signal) a bus, a 10t truck and a
// passenger car keep their centre on their own side of the centre line (a left turn: of both roads
// all the way; a right turn: outside the other road's carriageway), keep their body on the
// carriageway, turn right just inside the junction centre and at 15 km/h on an arc — except where no
// arc can keep both, or a bus or a truck turning right off a narrow road has none, within the bounds
// LIMITS gives (no worse than before the arcs). A turning vehicle unseen is never put back on its
// lane, and the car behind a bus standing half way round stops short of it. No arc is drawn where the
// road bends where its path would lie, and a kerb pass on an arc adds no shift beyond the arc's own.
import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import type { VehicleKind } from "../src/game/vehicleModels";
import { onLogLine } from "../src/log";
import { carriagewayWidth, laneCentreOffset } from "../src/world/laneChange";
import { leftOf, RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { TrafficAI, type AdoptedCar, type CarPilot } from "../src/world/traffic-ai";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
// The models as their glb files have them (knowledge/large-vehicles-blender.md), without loading them;
// `unmarked` stands for the traffic's generic passenger car (createLowCar's 4.4 m × 1.84 m).
const SIZES: Partial<Record<VehicleKind, [number, number, number]>> = {
  bus: [10.5, 2.49, 3.1],
  truck10t: [11.98, 2.49, 3.79],
  unmarked: [4.4, 1.84, 1.5],
};
vi.mock("../src/game/vehicleModels", async (original) => ({
  ...(await original<typeof import("../src/game/vehicleModels")>()),
  hasVehicleModel: () => true,
  createVehicle: (kind: VehicleKind) => {
    const [length, width, height] = SIZES[kind] ?? [4.6, 1.8, 1.5];
    return { object: new Group(), kind, length, width, height, wheels: [], beacons: [], lamps: new Map() };
  },
}));
beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
type XY = [number, number];
const line = (pts: XY[]): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width: 24,
  kind: "local",
  oneway: 0,
});

/** Lanes each way → carriageway: 1 → 7.5 m, 2 → 14 m, 3 → 20.5 m (laneChange.ts resolveSection). */
const CARRIAGEWAY_LANES: Record<number, number> = { 7.5: 1, 14: 2, 20.5: 3 };

/** A pilot that cruises at the limit and takes the only road on. */
const pilot: CarPilot = {
  next: (_g, _last, endNode, options) => {
    const seg = options[0];
    return seg ? { seg, dir: seg.from === endNode ? 1 : -1 } : null;
  },
  cruise: (limit) => limit,
  haltAhead: () => Infinity,
  shiftAt: () => 0,
};

type Drive = {
  /** How far the centre got across the centre line, outside the junction for a right turn (m; 0: never). */
  centreOver: number;
  /** How far the body (its outline every 0.5 m) got off the carriageway (m; 0: never). */
  bodyOff: number;
  /** Its speed as its centre came nearest the node (m/s). */
  speedAtNode: number;
  /** Nearest its centre came to the node (m), and whether the node was on its left then. */
  nodeDist: number;
  nodeOnLeft: boolean;
  /** How many times it was put back on its lane (traffic_car_put_back). */
  putBacks: number;
  /** Where along the exit it ended (m; −1: not on it), to see it got round. */
  exitS: number;
};

/**
 * One vehicle of `kind` north up a two-way street to a node at (0, 200), on into a two-way street
 * turning `deg` (left +), both of `carriageway` m. Measured in the node's frame: `a` the approach's
 * way in, `b` the exit's way out; each carriageway a strip run on through the junction to the other's
 * far kerb, with a sharp kerb corner where they meet (as the game draws the streets).
 */
function driveCorner(kind: VehicleKind, carriageway: number, deg: number, seen = true): Drive {
  const r = (deg * Math.PI) / 180;
  const node: XY = [0, 200];
  const lines = [line([[0, 0], node]), line([node, [-150 * Math.sin(r), 200 + 150 * Math.cos(r)]])];
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  try {
    const graph = new RoadGraph(lines, frame);
    for (const seg of graph.segments) {
      seg.limit = 40;
      seg.lanes = CARRIAGEWAY_LANES[carriageway];
    }
    // The approach is the road with an end at the start (0, 0); the exit the other.
    const start = frame.toLocal(35.68, 139.76, frame.origin.h).setY(0);
    const isAtStart = (s: Segment) =>
      [0, s.length].some((d) => graph.sample(s, d).pos.clone().setY(0).distanceTo(start) < 1);
    const approach = graph.segments.find(isAtStart) as Segment;
    const exit = graph.segments.find((s) => s !== approach) as Segment;
    expect(carriagewayWidth(approach)).toBeCloseTo(carriageway, 6);
    const ai = new TrafficAI(new Scene(), world, () => 0, null);
    // Unseen: put back on its lane whenever it is 8 m off it. No car of the traffic's own appears.
    ai.isSeen = () => seen;
    (ai as unknown as { target: number }).target = 0;
    ai.setGraph(graph, false);
    const dirIn = approach.from === exit.from || approach.from === exit.to ? -1 : 1;
    const car = ai.adopt({
      kind,
      seg: approach,
      dir: dirIn,
      s: 80,
      speed: 11,
      pilot,
      loadSeed: 1,
      ...(kind === "unmarked" ? { wheelbase: 4.4 * 0.58 } : {}),
    }) as AdoptedCar;
    let putBacks = 0;
    const off = onLogLine((_, entry) => {
      const isMine = entry.event === "traffic_car_put_back" && entry.carId === car.id;
      if (isMine) putBacks++;
    });
    const end = graph.sample(approach, dirIn === 1 ? approach.length : 0);
    const o = end.pos.clone().setY(0);
    const a = end.dir.clone().multiplyScalar(dirIn);
    const exitStartsAtNode = exit.from === (dirIn === 1 ? approach.to : approach.from);
    const b = graph
      .sample(exit, exitStartsAtNode ? 0 : exit.length)
      .dir.clone()
      .multiplyScalar(exitStartsAtNode ? 1 : -1);
    const half = carriageway / 2;
    const isLeft = deg > 0;
    const focus = o.clone();
    // The player's car far away: not the car in front of anyone.
    const player = o.clone().add(new Vector3(400, 0, 400));
    const L = car.vehicle?.length ?? 4.4;
    const W = car.vehicle?.width ?? 1.84;
    // How far a point is off one strip: `d` its way, `isIn` the approach (ends past the node) or not.
    const offStrip = (p: Vector3, d: Vector3, isIn: boolean) => {
      const rel = p.clone().sub(o).setY(0);
      const along = rel.dot(d);
      const lateral = Math.max(0, Math.abs(rel.dot(leftOf(d, 1))) - half);
      const beyond = isIn ? Math.max(0, along - half) : Math.max(0, -half - along);
      return Math.hypot(lateral, beyond);
    };
    const offRoad = (p: Vector3) => Math.min(offStrip(p, a, true), offStrip(p, b, false));
    // The body's outline every 0.5 m (the inner side between the axles comes nearest the kerb corner).
    const outline: Array<[number, number]> = [];
    for (let f = -L / 2; f <= L / 2 + 1e-6; f += 0.5) outline.push([f, W / 2], [f, -W / 2]);
    for (let s = -W / 2; s <= W / 2 + 1e-6; s += 0.5) outline.push([L / 2, s], [-L / 2, s]);
    let centreOver = 0;
    let bodyOff = 0;
    let nodeDist = Number.POSITIVE_INFINITY;
    let nodeOnLeft = false;
    let speedAtNode = Number.NaN;
    for (let i = 0; i < 60 * 40; i++) {
      ai.update(1 / 60, focus, player, new Vector3(0, 0, 1), 0);
      const p = car.object.position.clone().setY(0);
      const rel = p.clone().sub(o);
      // A left turn keeps left of both centrelines all the way. A right turn crosses the oncoming
      // lanes in the junction: only where the centre is off the other road's carriageway counts.
      const isOnA = offStrip(p, a, true) === 0;
      const isOnB = offStrip(p, b, false) === 0;
      const countsA = rel.dot(a) <= 0 && (isLeft ? car.seg === approach : !isOnB);
      const countsB = rel.dot(b) >= 0 && (isLeft ? car.seg === exit : !isOnA);
      if (countsA) centreOver = Math.max(centreOver, -rel.dot(leftOf(a, 1)));
      if (countsB) centreOver = Math.max(centreOver, -rel.dot(leftOf(b, 1)));
      const fwd = new Vector3(Math.sin(car.yaw), 0, Math.cos(car.yaw));
      const side = leftOf(fwd, 1);
      for (const [f, s] of outline) {
        const q = p.clone().addScaledVector(fwd, f).addScaledVector(side, s);
        bodyOff = Math.max(bodyOff, offRoad(q));
      }
      const dist = rel.length();
      if (dist < nodeDist) {
        nodeDist = dist;
        // The node on its left: the node lies on the left of its heading (rel points from the node).
        nodeOnLeft = side.dot(rel) < 0;
        speedAtNode = car.speed;
      }
      if (car.seg === exit && car.s > 70) break;
    }
    off();
    return {
      centreOver,
      bodyOff,
      speedAtNode,
      nodeDist,
      nodeOnLeft,
      putBacks,
      exitS: car.seg === exit ? car.s : -1,
    };
  } finally {
    world.free();
  }
}

const KINDS: VehicleKind[] = ["bus", "truck10t", "unmarked"];
const r2 = (v: number) => Math.round(v * 100) / 100;
/** 第34条: 徐行 through the turn, the traffic's 15 km/h. */
const TURN_MPS = 15 / 3.6;

/**
 * Where no arc can keep both: the centre line comes first, the sharp kerb corner (the game draws none
 * of the 隅切り real corners have) second. Each bound is the lower of the value measured with the fix
 * plus a little and the value before it, so none pins a regression.
 * - A 10.5 m bus or a 12 m truck turning left between 7.5 m streets: its tightest arc (rear axle about
 *   10.5 / 11.9 m) cannot clear the corner from a line left of the centre line, so its inner side cuts
 *   the corner (0.79 / 1.27 m; before the fix the centre was 2.6 / 3.1 m over, the body 2.1 / 2.9 m off).
 * - A 12 m truck turning by 119°: left, its body 0.16 m off (10.9 m before); right, its arc starts 20 m
 *   back and crosses the oncoming lane before the exit's carriageway begins (1.0 m; 21 m before).
 * - A bus or a truck turning right between 7.5 m streets has no arc (LARGE_RIGHT_MIN_CARRIAGEWAY) and
 *   drives as before the fix, at the speed it did (`speed`): the values are those before the fix.
 */
const LIMITS: Record<string, { centre: number; body: number; speed?: number }> = {
  "left 90 7.5 bus": { centre: 0, body: 1.0 },
  "left 90 7.5 truck10t": { centre: 0, body: 1.5 },
  "left 119 14 truck10t": { centre: 0, body: 0.3 },
  "right 90 7.5 bus": { centre: 0, body: 2.04, speed: 4.38 },
  "right 90 7.5 truck10t": { centre: 0.02, body: 2.37, speed: 4.38 },
  "right 119 14 truck10t": { centre: 1.2, body: 0 },
};

describe("a traffic vehicle turning at a junction drives a turning arc (第34条)", () => {
  const cases: Array<[number, number]> = [
    [14, 90],
    [7.5, 90],
    [20.5, 90],
    [14, 60],
    [14, 119],
    [14, -90],
    [7.5, -90],
    [20.5, -90],
    [14, -60],
    [14, -119],
  ];
  for (const [carriageway, deg] of cases) {
    const turn = deg > 0 ? "left" : "right";
    it(`keeps its centre on its side and its body on the carriageway, at 15 km/h on an arc (no faster than before without one): ${turn} ${Math.abs(deg)}°, ${carriageway} m`, () => {
      const failed: string[] = [];
      for (const kind of KINDS) {
        const d = driveCorner(kind, carriageway, deg);
        const limit = LIMITS[`${turn} ${Math.abs(deg)} ${carriageway} ${kind}`] ?? { centre: 0, body: 0 };
        // 第34条第2項: a right turn passes just inside the junction centre (the centre on its left).
        const isInside = turn === "left" || (d.nodeOnLeft && d.nodeDist < (Math.abs(deg) > 90 ? 8 : 3));
        const isClear =
          d.centreOver <= limit.centre &&
          d.bodyOff <= limit.body &&
          d.exitS > 60 &&
          d.speedAtNode <= (limit.speed ?? TURN_MPS) + 0.01 &&
          isInside;
        if (!isClear)
          failed.push(
            `${kind}: centre ${r2(d.centreOver)} m over, body ${r2(d.bodyOff)} m off, ${r2(d.speedAtNode)} m/s at the node, node ${r2(d.nodeDist)} m ${d.nodeOnLeft ? "left" : "right"}`,
          );
      }
      expect(failed).toEqual([]);
    });
  }
});

describe("turning unseen and behind another (the put-back and the look)", () => {
  it("never puts a turning vehicle back on its lane unseen (8 m off the path it follows)", () => {
    const failed: string[] = [];
    for (const [carriageway, deg] of [
      [14, 90],
      [7.5, 90],
      [20.5, 90],
      [14, 119],
      [14, -90],
      [7.5, -90],
      [20.5, -90],
      [14, -119],
    ]) {
      for (const kind of KINDS) {
        const d = driveCorner(kind, carriageway, deg, false);
        if (d.putBacks > 0 || d.exitS < 60)
          failed.push(`${deg}° ${carriageway} m ${kind}: ${d.putBacks} put-backs`);
      }
    }
    expect(failed).toEqual([]);
  });

  for (const deg of [90, -90]) {
    it(`stops a car behind a bus standing half way round a ${deg > 0 ? "left" : "right"} turn, short of it`, () => {
      const r = (deg * Math.PI) / 180;
      const node: XY = [0, 200];
      const lines = [line([[0, 0], node]), line([node, [-150 * Math.sin(r), 200 + 150 * Math.cos(r)]])];
      const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
      try {
        const graph = new RoadGraph(lines, frame);
        for (const seg of graph.segments) {
          seg.limit = 40;
          seg.lanes = 2;
        }
        const start = frame.toLocal(35.68, 139.76, frame.origin.h).setY(0);
        const isAtStart = (s: Segment) =>
          [0, s.length].some((d) => graph.sample(s, d).pos.clone().setY(0).distanceTo(start) < 1);
        const approach = graph.segments.find(isAtStart) as Segment;
        const exit = graph.segments.find((s) => s !== approach) as Segment;
        const dirIn = approach.from === exit.from || approach.from === exit.to ? -1 : 1;
        const ai = new TrafficAI(new Scene(), world, () => 0, null);
        ai.isSeen = () => true;
        ai.setGraph(graph, false);
        // The bus halts (its front's stop point at its front) once it has turned 45°.
        let yaw0: number | null = null;
        let isHalted = false;
        const busPilot: CarPilot = {
          ...pilot,
          haltAhead: (car) => {
            yaw0 ??= car.yaw;
            const turned = Math.abs(Math.atan2(Math.sin(car.yaw - yaw0), Math.cos(car.yaw - yaw0)));
            isHalted ||= turned > Math.PI / 4;
            return isHalted ? car.half - 4.5 : Infinity;
          },
        };
        const bus = ai.adopt({
          kind: "bus",
          seg: approach,
          dir: dirIn,
          s: 120,
          speed: 8,
          pilot: busPilot,
          loadSeed: 1,
        });
        const follower = ai.adopt({
          kind: "unmarked",
          seg: approach,
          dir: dirIn,
          s: 95,
          speed: 8,
          pilot,
          loadSeed: 2,
          wheelbase: 4.4 * 0.58,
        });
        if (!bus || !follower) throw new Error("not adopted");
        const far = start.clone().add(new Vector3(400, 0, 400));
        let nearest = Number.POSITIVE_INFINITY;
        for (let i = 0; i < 60 * 40; i++) {
          ai.update(1 / 60, start, far, new Vector3(0, 0, 1), 0);
          // How far the follower's front corners are from the bus's outline (− inside it).
          const fwdB = new Vector3(Math.sin(bus.yaw), 0, Math.cos(bus.yaw));
          const sideB = leftOf(fwdB, 1);
          const fwdF = new Vector3(Math.sin(follower.yaw), 0, Math.cos(follower.yaw));
          const sideF = leftOf(fwdF, 1);
          for (const s of [-0.92, 0, 0.92]) {
            const q = follower.object.position.clone().addScaledVector(fwdF, 2.2).addScaledVector(sideF, s);
            const rel = q.sub(bus.object.position).setY(0);
            const dx = Math.abs(rel.dot(fwdB)) - bus.half;
            const dz = Math.abs(rel.dot(sideB)) - 1.245;
            const outside = Math.hypot(Math.max(0, dx), Math.max(0, dz));
            nearest = Math.min(nearest, outside > 0 ? outside : Math.max(dx, dz));
          }
        }
        expect(isHalted).toBe(true);
        expect(bus.speed).toBeLessThan(0.05);
        expect(follower.speed).toBeLessThan(0.05);
        expect(nearest).toBeGreaterThan(1);
      } finally {
        world.free();
      }
    });
  }
});

/** The roads of `lines` (lanes each way, 40 km/h), an AI with every car in view, and the road at `start`. */
function setUp(lines: RoadLine[], lanes: number, start: XY) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph(lines, frame);
  for (const seg of graph.segments) {
    seg.limit = 40;
    seg.lanes = lanes;
  }
  const from = frame.toLocal(35.68 + start[1] * LAT, 139.76 + start[0] * LON, frame.origin.h).setY(0);
  const isAt = (s: Segment) =>
    [0, s.length].some((d) => graph.sample(s, d).pos.clone().setY(0).distanceTo(from) < 1);
  const approach = graph.segments.find(isAt) as Segment;
  const exit = graph.segments.find((s) => s !== approach) as Segment;
  const isFromStart = graph.sample(approach, 0).pos.clone().setY(0).distanceTo(from) < 1;
  const dirIn: 1 | -1 = isFromStart ? 1 : -1;
  const ai = new TrafficAI(new Scene(), world, () => 0, null);
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  return { world, graph, ai, approach, exit, dirIn, from };
}

type Inner = { cars: Array<{ object: Group; turn?: { path: unknown } | null }> };

describe("where the arc is not driven", () => {
  /**
   * How far a bus's or a truck's centre gets off the 7.5 m carriageways on these doubled-back corners
   * with no arc (the lanes meeting at the node, as before the arcs; measured 6.28 / 9.16 m left, 3.94 /
   * 6.34 m right): the bound, a little above. The corner is tighter than they turn either way. With
   * an arc on the bent lane (no bend check) the left one went to 6.54 / 9.45 m. The right one gets no
   * arc for them anyway (LARGE_RIGHT_MIN_CARRIAGEWAY); a car's arc there starts after the bend.
   */
  const BENT_OFF: Record<string, number> = {
    "left bus": 6.4,
    "left truck10t": 9.3,
    "right bus": 4.1,
    "right truck10t": 6.5,
  };
  for (const deg of [90, -90]) {
    const turn = deg > 0 ? "left" : "right";
    it(`drives no arc where the approach bends 90° 14 m before the node, as before (${turn})`, () => {
      // East along y = 200 ∓ 14, then 14 m to the node at (0, 200) — a bend by 90° —, then a turn of
      // `deg` back west: as 銀座's road 1595 (an 88° vertex 13.7 m before the node, then 92°).
      const y0 = deg > 0 ? 186 : 214;
      const lines: RoadLine[] = [
        line([
          [-150, y0],
          [0, y0],
          [0, 200],
        ]),
        line([
          [0, 200],
          [-150, 200],
        ]),
      ];
      const failed: string[] = [];
      for (const kind of KINDS) {
        const { world, graph, ai, approach, exit, dirIn, from } = setUp(lines, 1, [-150, y0]);
        try {
          let putBacks = 0;
          const car = ai.adopt({
            kind,
            seg: approach,
            dir: dirIn,
            s: 60,
            speed: 8,
            pilot,
            loadSeed: 1,
            ...(kind === "unmarked" ? { wheelbase: 4.4 * 0.58 } : {}),
          }) as AdoptedCar;
          const off = onLogLine((_, entry) => {
            const isMine = entry.event === "traffic_car_put_back" && entry.carId === car.id;
            if (isMine) putBacks++;
          });
          const far = from.clone().add(new Vector3(400, 0, 400));
          let offRoad = 0;
          let hasArc = false;
          for (let i = 0; i < 60 * 40; i++) {
            ai.update(1 / 60, from, far, new Vector3(0, 0, 1), 0);
            const inner = (ai as unknown as Inner).cars.find((c) => c.object === car.object);
            hasArc ||= Boolean(inner?.turn?.path);
            const p = car.object.position.clone().setY(0);
            const offA = graph.nearestOn(approach, p).dist - carriagewayWidth(approach) / 2;
            const offB = graph.nearestOn(exit, p).dist - carriagewayWidth(exit) / 2;
            offRoad = Math.max(offRoad, Math.min(offA, offB));
            const isDone = car.seg === exit && car.s > 70;
            if (isDone) break;
          }
          off();
          const bound = BENT_OFF[`${turn} ${kind}`] ?? 0;
          // A car's arc (radius 6 m) starts after the bend and keeps it.
          const isArcOk = kind === "unmarked" || !hasArc;
          const isClear = isArcOk && offRoad <= bound && putBacks === 0 && car.seg === exit;
          if (!isClear)
            failed.push(
              `${kind}: arc ${hasArc}, centre ${r2(offRoad)} m off the carriageway, ${putBacks} put-backs`,
            );
        } finally {
          world.free();
        }
      }
      expect(failed).toEqual([]);
    });
  }

  it("turns a bus or a lorry right on an arc only between carriageways of 14 m or more; a car on any", () => {
    const seen: string[] = [];
    for (const [lanes, width] of [
      [1, 7.5],
      [2, 14],
    ]) {
      for (const kind of KINDS) {
        const lines: RoadLine[] = [
          line([
            [0, 0],
            [0, 200],
          ]),
          line([
            [0, 200],
            [150, 200],
          ]),
        ];
        const { world, ai, approach, dirIn, from } = setUp(lines, lanes, [0, 0]);
        try {
          const car = ai.adopt({
            kind,
            seg: approach,
            dir: dirIn,
            s: 160,
            speed: 8,
            pilot,
            loadSeed: 1,
          }) as AdoptedCar;
          let hasArc = false;
          const far = from.clone().add(new Vector3(400, 0, 400));
          for (let i = 0; i < 60 * 3; i++) {
            ai.update(1 / 60, from, far, new Vector3(0, 0, 1), 0);
            const inner = (ai as unknown as Inner).cars.find((c) => c.object === car.object);
            hasArc ||= Boolean(inner?.turn?.path);
          }
          seen.push(`${width} ${kind} ${hasArc}`);
        } finally {
          world.free();
        }
      }
    }
    expect(seen).toEqual([
      "7.5 bus false",
      "7.5 truck10t false",
      "7.5 unmarked true",
      "14 bus true",
      "14 truck10t true",
      "14 unmarked true",
    ]);
  });
});

describe("a rider at the left edge before a right turn (PR T1's pass on the arc)", () => {
  it("moves right for the rider only by what the arc has not moved it already: its centre stays off the centre line", () => {
    // Up a 14 m street to a right turn at (0, 200); a rider 3 m in from the left edge ahead.
    const lines: RoadLine[] = [
      line([
        [0, 0],
        [0, 200],
      ]),
      line([
        [0, 200],
        [150, 200],
      ]),
    ];
    const failed: string[] = [];
    for (const riderAt of [150, 160, 170, 180]) {
      const { world, graph, ai, approach, dirIn, from } = setUp(lines, 2, [0, 0]);
      try {
        const edge = 3;
        const lane = laneCentreOffset(approach, 0, 1);
        const riderPilot: CarPilot = {
          ...pilot,
          cruise: () => 8 / 3.6,
          shiftAt: (car) => carriagewayWidth(car.seg) / 2 - edge - laneCentreOffset(car.seg, 0, 1),
        };
        const rider = ai.adopt({
          kind: "bicycle",
          seg: approach,
          dir: dirIn,
          s: riderAt,
          speed: 8 / 3.6,
          pilot: riderPilot,
          loadSeed: 2,
          vehicle: {
            object: new Group(),
            kind: "bicycle",
            length: 1.85,
            width: 0.6,
            height: 1.85,
            wheels: [],
            beacons: [],
            lamps: new Map(),
          } as unknown as NonNullable<AdoptedCar["vehicle"]>,
          kerbRider: { halfWidth: 0.3 },
          accel: 0.8,
          decel: 2,
          wheelbase: 1.1,
        });
        const bus = ai.adopt({
          kind: "bus",
          seg: approach,
          dir: dirIn,
          s: 100,
          speed: 10,
          pilot,
          loadSeed: 1,
        });
        if (!rider || !bus) throw new Error("not adopted");
        expect(lane).toBeGreaterThan(0);
        const end = graph.sample(approach, dirIn === 1 ? approach.length : 0);
        const o = end.pos.clone().setY(0);
        const a = end.dir.clone().multiplyScalar(dirIn);
        const far = from.clone().add(new Vector3(400, 0, 400));
        let over = 0;
        for (let i = 0; i < 60 * 30; i++) {
          ai.update(1 / 60, from, far, new Vector3(0, 0, 1), 0);
          const rel = bus.object.position.clone().setY(0).sub(o);
          const isBeforeJunction = bus.seg === approach && rel.dot(a) < -carriagewayWidth(approach) / 2;
          if (isBeforeJunction) over = Math.max(over, -rel.dot(leftOf(a, 1)));
          const isDone = bus.seg !== approach && bus.s > 40;
          if (isDone) break;
        }
        if (over > 0)
          failed.push(`rider at ${riderAt} m: the bus's centre ${r2(over)} m over the centre line`);
      } finally {
        world.free();
      }
    }
    expect(failed).toEqual([]);
  });
});

describe("an exit that bends just past the turn (the exit-side bend check)", () => {
  /**
   * A car turns left between 7.5 m streets into an exit that bends by 90° 13 m past the node: on
   * further left (round the way it turns), or back right. Measured with the check: 0.73 m over the
   * exit's centre line on the left bend (1.87 m without it: the car aims past its path's end into the
   * folded lane, as at 銀座 (415, 17), 0.11 → 1.05 m), 0 on the right bend (the arc is kept there:
   * an exit bending away from the turn does not fold the path, and without its arc the car crossed
   * 2.07 m).
   */
  for (const [bend, bound] of [
    [90, 0.8],
    [-90, 0],
  ]) {
    it(`keeps a car within ${bound} m of its side of the exit's centre line (exit bending ${bend > 0 ? "left" : "right"})`, () => {
      const r = (bend * Math.PI) / 180;
      const knee: XY = [-13, 200];
      const lines: RoadLine[] = [
        line([
          [0, 0],
          [0, 200],
        ]),
        line([[0, 200], knee, [knee[0] - 150 * Math.cos(r), knee[1] - 150 * Math.sin(r)]]),
      ];
      const { world, graph, ai, approach, exit, dirIn, from } = setUp(lines, 1, [0, 0]);
      try {
        const car = ai.adopt({
          kind: "unmarked",
          seg: approach,
          dir: dirIn,
          s: 100,
          speed: 8,
          pilot,
          loadSeed: 1,
          wheelbase: 4.4 * 0.58,
        }) as AdoptedCar;
        const exitDir = exit.from === (dirIn === 1 ? approach.to : approach.from) ? 1 : -1;
        const far = from.clone().add(new Vector3(400, 0, 400));
        let over = 0;
        for (let i = 0; i < 60 * 30; i++) {
          ai.update(1 / 60, from, far, new Vector3(0, 0, 1), 0);
          const isOnExit = car.seg === exit;
          if (!isOnExit) continue;
          const on = graph.nearestOn(exit, car.object.position.clone().setY(0));
          const along = exitDir === 1 ? on.s : exit.length - on.s;
          const left = exitDir === 1 ? on.lateral : -on.lateral;
          const isPastJunction = along > carriagewayWidth(approach) / 2;
          if (isPastJunction) over = Math.max(over, -left);
          if (along > 60) break;
        }
        expect(r2(over)).toBeLessThanOrEqual(bound);
      } finally {
        world.free();
      }
    });
  }
});

/** The gap between two vehicles' outlines (m; − overlapping): the largest along their sides' normals. */
function bodyGap(a: AdoptedCar, b: AdoptedCar): number {
  const boxes = [a, b].map((c) => {
    const forward = new Vector3(Math.sin(c.yaw), 0, Math.cos(c.yaw));
    return {
      at: c.object.position.clone().setY(0),
      forward,
      side: leftOf(forward, 1),
      hw: (c.vehicle?.width ?? 1.84) / 2,
    };
  });
  const reach = (o: (typeof boxes)[number], c: AdoptedCar, axis: Vector3) =>
    o.hw * Math.abs(o.side.dot(axis)) + c.half * Math.abs(o.forward.dot(axis));
  let gap = Number.NEGATIVE_INFINITY;
  for (const o of boxes) {
    for (const axis of [o.forward, o.side]) {
      const apart = Math.abs(boxes[1].at.clone().sub(boxes[0].at).dot(axis));
      gap = Math.max(gap, apart - reach(boxes[0], a, axis) - reach(boxes[1], b, axis));
    }
  }
  return gap;
}

/** How long the car on the road turned into stands at its stop line (s). */
const STANDING_S = 30;

/**
 * `kind` north up a two-way street to a node at (0, 200), turning `deg` into a two-way street (both
 * 7.5 m carriageways) where a passenger car stands facing the node, its front `back` m short of it,
 * until STANDING_S. When `kind` got by the standing car (its rear past the car's rear, s; null: not in
 * 40 s), and how near their outlines came (m).
 */
function turnByStanding(
  kind: VehicleKind,
  deg: number,
  back: number,
): { byAtS: number | null; least: number } {
  const r = (deg * Math.PI) / 180;
  const node: XY = [0, 200];
  const lines = [line([[0, 0], node]), line([node, [-150 * Math.sin(r), 200 + 150 * Math.cos(r)]])];
  const { world, ai, approach, exit, dirIn, from } = setUp(lines, 1, [0, 0]);
  try {
    let time = 0;
    const exitStartsAtNode = exit.from === (dirIn === 1 ? approach.to : approach.from);
    // Its travel runs toward the node, the end of its travel: its front `back` m short of it.
    const standS = exit.length - back - SIZES.unmarked![0] / 2;
    const standing = ai.adopt({
      kind: "unmarked",
      seg: exit,
      dir: exitStartsAtNode ? -1 : 1,
      s: standS,
      speed: 0,
      pilot: { ...pilot, haltAhead: (car) => (time < STANDING_S ? Math.max(0, standS - car.s) : Infinity) },
      loadSeed: 3,
      wheelbase: 4.4 * 0.58,
    }) as AdoptedCar;
    const turning = ai.adopt({
      kind,
      seg: approach,
      dir: dirIn,
      s: 80,
      speed: 9,
      pilot,
      loadSeed: 1,
    }) as AdoptedCar;
    const far = from.clone().add(new Vector3(400, 0, 400));
    let least = Number.POSITIVE_INFINITY;
    let byAtS: number | null = null;
    for (let i = 0; i < 60 * 40 && byAtS === null; i++) {
      time = i / 60;
      ai.update(1 / 60, from, far, new Vector3(0, 0, 1), 0);
      least = Math.min(least, bodyGap(turning, standing));
      const standingRear = exit.length - standing.s + standing.half;
      const isBy = turning.seg === exit && turning.s - turning.half > standingRear;
      if (isBy) byAtS = time;
    }
    return { byAtS, least };
  } finally {
    world.free();
  }
}

describe("an oncoming car standing at the stop line of the road turned into", () => {
  /**
   * A bus or a 10t truck turning right between 7.5 m carriageways (no arc for them) runs with its
   * centre inside its way round, over 1 m right of its lane. Each gets by a passenger car standing at
   * the stop line of the road it turns into (8 or 10 m short of the node, 90° and 119°) while that car
   * still stands, their outlines more than 0.5 m apart, as on main (1.1–4.6 m in the probe of
   * 2026-12-06). With the look reaching right as far as any street car's body was out (the fourth
   * review's fix), each took the standing car for the car in front and the car's look took its body:
   * all 8 stood for good.
   */
  for (const kind of ["truck10t", "bus"] as const) {
    it(`a ${kind} turning right gets by it before it moves`, () => {
      const failed: string[] = [];
      for (const deg of [-90, -119]) {
        for (const back of [8, 10]) {
          const d = turnByStanding(kind, deg, back);
          const isBy = d.byAtS !== null && d.byAtS < STANDING_S && d.least > 0.5;
          if (!isBy) failed.push(`${deg}° ${back} m: by at ${d.byAtS} s, ${r2(d.least)} m apart`);
        }
      }
      expect(failed).toEqual([]);
    });
  }
});
