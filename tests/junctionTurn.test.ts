import { Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { AutoDriver, type DriveWorld } from "../src/game/autoDriver";
import { bendsAlong, JunctionTurns, junctionTurns, type PathBend } from "../src/game/junctionTurn";
import { type Step, type Turn } from "../src/game/navigation";
import {
  type IndicatorMemory,
  isTurnSignalOmitted,
  noteIndicators,
  type SignalSide,
  turnSignalSide,
} from "../src/game/signalOmission";
import { steerLimit, WHEELBASE } from "../src/physics/vehicle";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";

// Local frame: x east, z south. These helpers take x east, y north metres.
const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
type Point = [number, number];
const at = ([x, y]: Point) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const line = (width: number, ...pts: Point[]): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width,
  oneway: 0,
  kind: "local",
});
/** The point `metres` from `from`, `degrees` to the left of north. */
const toward = ([x, y]: Point, degrees: number, metres: number): Point => {
  const rad = (degrees * Math.PI) / 180;
  return [x - Math.sin(rad) * metres, y + Math.cos(rad) * metres];
};
const O: Point = [0, 0];
const SOUTH: Point = [0, -150];

const bend = (metres: number, degrees: number, half = 2, isJunction = true): PathBend => ({
  at: metres,
  degrees,
  half,
  node: isJunction ? metres : null,
});
const read = (...bends: PathBend[]) =>
  junctionTurns(bends).map((t) => (t.isContinued ? `(${t.turn})` : t.turn));

describe("the turn at each junction along the streets (junctionTurns)", () => {
  it("is the streets' angle at the node, in classifyTurn's bands", () => {
    const turns: Array<[number, Turn]> = [
      [21, "straight"],
      [23, "slightLeft"],
      [90, "left"],
      [-23, "slightRight"],
      [-90, "right"],
      [-160, "uturn"],
    ];
    for (const [degrees, turn] of turns) expect(read(bend(0, degrees))).toEqual([turn]);
  });

  it("leaves out a curve of the street past the junction's reach, on either side of it", () => {
    expect(read(bend(0, 0), bend(18, 39, 2, false))).toEqual(["straight"]);
    expect(read(bend(-15, 39, 2, false), bend(0, 0))).toEqual(["straight"]);
    expect(read(bend(0, 149), bend(18, -49, 2, false))).toEqual(["left"]);
  });

  it("takes in a corner GSI cut into pieces within the junction's reach", () => {
    expect(read(bend(0, -43), bend(4.5, -47, 2, false))).toEqual(["right"]);
    expect(read(bend(0, -5), bend(5, -85, 2, false))).toEqual(["right"]);
  });

  it("keeps a turn that a curve the other way beside it makes less sharp", () => {
    expect(read(bend(-5, 30, 2, false), bend(0, -72))).toEqual(["right"]);
  });

  it("gives the turn past another junction to its own junction", () => {
    expect(read(bend(0, 0), bend(18, -90))).toEqual(["straight", "right"]);
    expect(read(bend(0, 90), bend(18, -90))).toEqual(["left", "right"]);
  });

  it("makes two bends the same way within 25 m one turn, judged at the first", () => {
    expect(read(bend(0, -45), bend(12, -45))).toEqual(["right", "(slightRight)"]);
    expect(read(bend(0, -45), bend(26, -45))).toEqual(["slightRight", "slightRight"]);
  });

  it("reads a wide street crossed at a slant between two side streets as straight on", () => {
    expect(read(bend(0, 90, 9), bend(6, -90, 9))).toEqual(["straight", "(straight)"]);
  });

  it("never makes a U-turn of a left turn, however sharp or in two", () => {
    expect(read(bend(0, 156))).toEqual(["left"]);
    expect(read(bend(0, 90), bend(20, 90))).toEqual(["left", "(left)"]);
    expect(read(bend(0, -90), bend(12, -90))).toEqual(["uturn", "(right)"]);
  });
});

/** The streets a car on `pts` runs along, and what the 合図 check books of it with `signal`. */
function drive(graph: RoadGraph, pts: Point[], signal: (p: Point) => SignalSide | null): string[] {
  const booked: string[] = [];
  const memory: IndicatorMemory = { left: -Infinity, right: -Infinity };
  const junctions = new JunctionTurns();
  let now = 0;
  for (let i = 1; i < pts.length; i++) {
    const legM = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const forward = at(pts[i])
      .sub(at(pts[i - 1]))
      .normalize();
    for (let d = 0; d < legM; d += 0.5) {
      const p: Point = [
        pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * d) / legM,
        pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * d) / legM,
      ];
      now += 100; // 18 km/h
      const side = signal(p);
      noteIndicators(memory, side === "left", side === "right", now);
      const pos = at(p);
      const hit = graph.nearest(pos, 30);
      const road = hit && Math.abs(hit.lateral) < hit.seg.line.width / 2 + 1.5 ? hit : null;
      for (const { turn, watch } of junctions.step(graph, road, pos, forward, now)) {
        const needed = turnSignalSide(turn);
        if (isTurnSignalOmitted(needed, now, memory, watch)) booked.push(`${needed}`);
      }
    }
  }
  return booked;
}
const none = () => null;
const crossroads = () =>
  new RoadGraph(
    [line(7, SOUTH, O), line(7, O, [0, 150]), line(7, O, [150, 0]), line(7, O, [-150, 0])],
    frame,
  );

// 山手通りの手前: a 4.2 m street goes straight over a side street, curves 39° left 18 m on, and
// meets the avenue 37 m from the side street, where the car turns right.
const curve = toward(O, 0, 18);
const avenue = toward(curve, 39, 19);
const yamate = () =>
  new RoadGraph(
    [
      line(4.2, SOUTH, O),
      line(4.2, O, curve, avenue),
      line(2.5, O, [-60, 5]),
      line(17.2, toward(avenue, -51, 120), avenue),
      line(17.2, avenue, toward(avenue, 129, 120)),
    ],
    frame,
  );

describe("the 合図 check over junctions (JunctionTurns)", () => {
  const yamatePath = [[0, -80] as Point, curve, avenue, toward(avenue, -51, 80)];

  it("books nothing for the right 合図 alone over a junction, a curve and the right turn", () => {
    const fromCurve = ([, y]: Point) => (y > 6 ? "right" : null);
    expect(drive(yamate(), yamatePath, fromCurve)).toEqual([]);
  });

  it("books the right turn after the curve once when nothing is signalled", () => {
    expect(drive(yamate(), yamatePath, none)).toEqual(["right"]);
  });

  it("books a plain left and right turn and a slight left with no 合図, and none straight on", () => {
    expect(drive(crossroads(), [[0, -80], O, [-80, 0]], none)).toEqual(["left"]);
    expect(drive(crossroads(), [[0, -80], O, [80, 0]], none)).toEqual(["right"]);
    expect(
      drive(
        crossroads(),
        [
          [0, -80],
          [0, 80],
        ],
        none,
      ),
    ).toEqual([]);
    const fork = new RoadGraph(
      [line(7, SOUTH, O), line(7, O, toward(O, 30, 150)), line(7, O, [100, 0])],
      frame,
    );
    expect(drive(fork, [[0, -80], O, toward(O, 30, 80)], none)).toEqual(["left"]);
  });

  it("books nothing for a turn with its own 合図", () => {
    expect(drive(crossroads(), [[0, -80], O, [-80, 0]], () => "left")).toEqual([]);
    expect(drive(crossroads(), [[0, -80], O, [80, 0]], () => "right")).toEqual([]);
  });

  it("books a turn 15 m past another junction once, and lets its 合図 begin after that junction", () => {
    const graph = new RoadGraph(
      [
        line(7, SOUTH, O),
        line(7, O, [0, 15]),
        line(7, O, [80, 0]),
        line(7, [0, 15], [0, 150]),
        line(7, [0, 15], [-150, 15]),
      ],
      frame,
    );
    const path: Point[] = [
      [0, -80],
      [0, 15],
      [-80, 15],
    ];
    expect(drive(graph, path, none)).toEqual(["left"]);
    expect(drive(graph, path, ([, y]) => (y > 1 ? "left" : null))).toEqual([]);
  });

  it("books a left and a right turn 18 m apart each for its own side", () => {
    const graph = new RoadGraph(
      [
        line(4, SOUTH, O),
        line(4, O, [100, 0]),
        line(4, O, [-18, 0]),
        line(4, [-18, 0], [-150, 0]),
        line(4, [-18, 0], [-18, 150]),
      ],
      frame,
    );
    const path: Point[] = [[0, -80], O, [-18, 0], [-18, 80]];
    expect(drive(graph, path, none)).toEqual(["left", "right"]);
    expect(drive(graph, path, () => "left")).toEqual(["right"]);
  });

  it("books a U-turn made in the junction with no 合図, back along the street it came by", () => {
    expect(
      drive(
        crossroads(),
        [
          [-1.7, -80],
          [-1.7, -6],
          [1.7, -6],
          [1.7, -80],
        ],
        none,
      ),
    ).toEqual(["right"]);
    expect(
      drive(
        crossroads(),
        [
          [-1.7, -80],
          [-1.7, -6],
          [1.7, -6],
          [1.7, -80],
        ],
        () => "right",
      ),
    ).toEqual([]);
  });

  it("takes the wide street the car runs along, not one parting from it whose middle is nearer", () => {
    const wide = new RoadGraph(
      [line(20, SOUTH, O), line(38, O, [0, 150]), line(20, O, toward(O, 37, 90))],
      frame,
    );
    expect(
      drive(
        wide,
        [
          [-8.5, -80],
          [-8.5, 80],
        ],
        none,
      ),
    ).toEqual([]);
  });

  it("judges by the heading a car that turns off at a junction onto no known street", () => {
    // Left off the junction across an open place, 40° off the street there.
    const open = new RoadGraph([line(7, SOUTH, O), line(7, O, [0, 150]), line(7, O, [150, 0])], frame);
    expect(
      drive(
        open,
        [
          [0, -80],
          [0, -2],
          [-80, -2],
        ],
        none,
      ),
    ).toEqual(["left"]);
  });

  it("tells a street folded back beside the approach, from the lane between the two", () => {
    const folded = new RoadGraph(
      [line(7, SOUTH, O), line(7, O, toward(O, 156, 150)), line(7, O, [150, 0])],
      frame,
    );
    const path: Point[] = [[-1.7, -80], [-1.7, -2], [-3, -2], toward([-3, -2], 156, 80)];
    expect(drive(folded, path, () => "left")).toEqual([]);
    expect(drive(folded, path, none)).toEqual(["left"]);
  });

  it("still tells the street when the road network is built again in the junction", () => {
    const [before, after] = [yamate(), yamate()];
    const junctions = new JunctionTurns();
    const turns: Turn[] = [];
    const north = new Vector3(0, 0, -1);
    const left = at(avenue).sub(at(curve)).normalize();
    for (let d = -60; d < 32; d += 0.5) {
      const p = d < 18 ? toward(O, 0, d) : toward(curve, 39, d - 18);
      const graph = d < 5 ? before : after;
      const pos = at(p);
      const road = graph.nearest(pos, 30);
      turns.push(...junctions.step(graph, road, pos, d < 18 ? north : left, d * 200).map((j) => j.turn));
    }
    expect(turns).toEqual(["straight"]);
  });
});

/** The autopilot from `from` (heading north) to `to`, through the check it is judged by. */
function pilot(graph: RoadGraph, from: Point, to: Point): { isDone: boolean; booked: string[] } {
  const world = {
    graph,
    control: { nextStop: () => null, state: () => "green" },
    turnRules: [],
    clock: gameClock(2026, 10, 1, 600),
    obstacles: [],
  } as unknown as DriveWorld;
  const driver = new AutoDriver();
  const pos = at(from);
  let yaw = Math.PI; // north: (sin, cos) on x, z
  driver.place(pos, yaw);
  if (!driver.plan(world, at(to))) throw new Error("no route");
  const memory: IndicatorMemory = { left: -Infinity, right: -Infinity };
  const junctions = new JunctionTurns();
  const booked: string[] = [];
  const dt = 1 / 60;
  let speed = 0;
  let steer = 0;
  for (let step = 0; step < 90 * 60; step++) {
    const out = driver.update(dt, world, { position: pos, yaw, speed });
    if (out.done) return { isDone: true, booked };
    steer += (out.input.steer * steerLimit(speed) - steer) * Math.min(1, dt * 8);
    speed = Math.max(0, speed + (out.input.throttle * 4 - 0.12 * speed - out.input.brake * 7) * dt);
    yaw += ((speed * Math.tan(steer)) / WHEELBASE) * dt;
    pos.x += Math.sin(yaw) * speed * dt;
    pos.z += Math.cos(yaw) * speed * dt;
    const now = step * dt * 1000;
    noteIndicators(memory, driver.signal === "left", driver.signal === "right", now);
    if (step % 12 !== 0) continue;
    const forward = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const hit = graph.nearest(pos, 30);
    const road = hit && Math.abs(hit.lateral) < hit.seg.line.width / 2 + 1.5 ? hit : null;
    for (const { turn, watch } of junctions.step(graph, road, pos, forward, now)) {
      const side = turnSignalSide(turn);
      if (isTurnSignalOmitted(side, now, memory, watch)) booked.push(`${side}`);
    }
  }
  return { isDone: false, booked };
}

describe("the autopilot under the check", () => {
  it("is booked nothing over a junction, a curve and a right turn (山手通りの手前)", () => {
    expect(pilot(yamate(), [0, -80], toward(avenue, -51, 80))).toEqual({ isDone: true, booked: [] });
  });

  it("signals a corner of the street 5 m past a junction it goes straight over", () => {
    const corner: Point = [0, 5];
    const graph = new RoadGraph(
      [line(7, SOUTH, O), line(7, O, corner, [120, 5]), line(4, O, [-80, 0])],
      frame,
    );
    expect(pilot(graph, [-1.7, -80], [90, 5])).toEqual({ isDone: true, booked: [] });
  });
});

describe("the bends along a route's steps (bendsAlong)", () => {
  it("measures each at its distance, a junction where three streets meet", () => {
    const graph = crossroads();
    const on = (p: Point): Step["seg"] => graph.nearest(at(p), 3)!.seg;
    const south = on([0, -50]);
    const west = on([-50, 0]);
    const step = (seg: Step["seg"], to: Point): Step => {
      const end = seg.pts[seg.pts.length - 1];
      return { seg, dir: end.distanceTo(at(to)) < 1 ? 1 : -1 };
    };
    const [turn] = bendsAlong(graph, [step(south, O), step(west, [-150, 0])]);
    expect(turn.at).toBeCloseTo(150, 0);
    expect(turn.degrees).toBeCloseTo(90, 0);
    expect(turn.node).not.toBeNull();
    const [back] = bendsAlong(graph, [step(south, O), step(south, SOUTH)]);
    expect(back.degrees).toBe(-180);
  });
});
