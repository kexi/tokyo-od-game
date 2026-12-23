import { Vector3 } from "../src/gpu";
import { describe, expect, it } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { JunctionTurns } from "../src/game/junctionTurn";
import { RuleEngine, streetRules, type RuleControl } from "../src/rules/engine";
import type { HornRule } from "../src/rules/street/horn";
import { LaneChangeRule } from "../src/rules/street/laneChange";
import { TURN_BIT } from "../src/rules/street/turnBan";
import type { Rule, RuleContext, RuleEvent, RuleVehicle } from "../src/rules/types";
import { CLOSURE } from "../src/world/closures";
import type { CrosswalkWalker } from "../src/world/crosswalkYield";
import type { AppliedRegulations, LaneUse, TurnRule } from "../src/world/regulations";
import { RoadGraph, speedLimit, type RoadLine, type Segment } from "../src/world/roads";
import { ALWAYS, gameClock } from "../src/world/ruleTime";
import type { Approach } from "../src/world/trafficControl";

// Local frame: x east, z south. These helpers take x east, y north metres.
const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const line = (pts: Array<[number, number]>, width: number): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width,
  oneway: 0,
  kind: "local",
});
const clock = gameClock(2026, 10, 1, 600);
const NORTH = at(0, 1).sub(at(0, 0)).normalize();
const EAST = at(1, 0).sub(at(0, 0)).normalize();
const SOUTH = NORTH.clone().negate();

/**
 * A 14 m two-way street running north on x = 0 from y = -300 to a junction at y = 0, where streets
 * go east and west and the main street goes on north.
 */
function town() {
  const graph = new RoadGraph(
    [
      line(
        [
          [0, -300],
          [0, 0],
        ],
        14,
      ),
      line(
        [
          [0, 0],
          [0, 200],
        ],
        14,
      ),
      line(
        [
          [0, 0],
          [200, 0],
        ],
        10,
      ),
      line(
        [
          [0, 0],
          [-200, 0],
        ],
        10,
      ),
    ],
    frame,
  );
  const on = (x: number, y: number): Segment => {
    const hit = graph.nearest(at(x, y), 3);
    if (!hit) throw new Error(`no street at ${x}, ${y}`);
    return hit.seg;
  };
  const south = on(0, -150);
  /** The direction (1: from → to) of travelling north on the south street. */
  const northDir: 1 | -1 = south.pts[south.pts.length - 1].z < south.pts[0].z ? 1 : -1;
  const junction = northDir === 1 ? south.to : south.from;
  return { graph, on, south, northDir, junction };
}

type Step = {
  x: number;
  y: number;
  kmh: number;
  forward?: Vector3;
  isTurning?: boolean;
  /** The other vehicles at this step. */
  others?: RuleVehicle[];
  walkers?: CrosswalkWalker[];
  onPavement?: boolean;
  /** Whether the horn sounds at this step. */
  horn?: boolean;
};

/**
 * Drive the engine as main.ts does: a step every 200 ms of game time, the road under the car within
 * its width + 1.5 m, a jump when the car moved 30 m or more.
 */
function drive(
  graph: RoadGraph,
  engine: RuleEngine,
  steps: Step[],
  opts: { applied?: Partial<AppliedRegulations>; start?: number } = {},
): RuleEvent[] {
  const events: RuleEvent[] = [];
  let prev: Vector3 | null = null;
  let now = opts.start ?? 10_000;
  let hornAt = -Infinity;
  const junctions = new JunctionTurns();
  for (const s of steps) {
    if (s.horn) hornAt = now;
    const car = at(s.x, s.y);
    const forward = (s.forward ?? NORTH).clone();
    const hit = graph.nearest(car, 30);
    const road = hit && Math.abs(hit.lateral) < hit.seg.line.width / 2 + 1.5 ? hit : null;
    if (prev === null || prev.distanceTo(car) >= 30) junctions.reset();
    junctions.step(graph, road, car, forward, now);
    const ctx: RuleContext = {
      now,
      clock,
      kmh: s.kmh,
      car,
      forward,
      prev,
      jumped: prev === null || prev.distanceTo(car) >= 30,
      onDeck: false,
      graph,
      applied: opts.applied ? ({ turnRules: [], laneUse: [], ...opts.applied } as AppliedRegulations) : null,
      road,
      align: road ? forward.dot(road.dir) : 0,
      limit: road ? speedLimit(road.seg) : null,
      limitKind: road ? road.seg.limitKind : null,
      isTurning: s.isTurning ?? false,
      movementFrom: (seg, dir) => junctions.movementFrom({ seg, dir }),
      route: null,
      routeAt: 0,
      others: s.others ?? [],
      walkers: s.walkers ?? [],
      onPavement: s.onPavement ?? false,
      hornAt,
    };
    events.push(...engine.step(ctx));
    prev = car;
    now += 200;
  }
  return events;
}

/** Steps north along x from y0 to y1 at `kmh`, as far as the car goes in 200 ms each. */
function north(x: number, y0: number, y1: number, kmh: number): Step[] {
  const out: Step[] = [];
  const stride = (kmh / 3.6) * 0.2;
  for (let y = y0; y <= y1; y += Math.max(stride, 0.01)) out.push({ x, y, kmh });
  return out;
}

const noSignals = {
  crossed: () => [],
  permits: () => "go",
  permitsBefore: () => "go",
  pedLight: () => null,
  nextStop: () => null,
} as unknown as RuleControl;
const engine = (control = noSignals) => new RuleEngine(streetRules(control));
/**
 * What was found, each kind once: a held condition is found at every step while it holds, and
 * law.commit's per-kind cool-down (the event's cooldownMs) is what keeps it to one record.
 */
const kinds = (events: RuleEvent[]) => [
  ...new Set(events.flatMap((e) => (e.type === "violation" ? [e.violation.kind] : [`praise:${e.what}`]))),
];

describe("RuleEngine", () => {
  it("refuses a rule listed twice", () => {
    expect(() => new RuleEngine([new LaneChangeRule(), new LaneChangeRule()])).toThrow(/twice/);
  });

  it("tells every rule of a jump before the step, and settles open rules on stop", () => {
    const calls: string[] = [];
    const probe: Rule = {
      id: "speed",
      kinds: [],
      step: () => calls.push("step"),
      jump: () => calls.push("jump"),
      stop: (_now, out) => out.push({ type: "praise", what: "fullStop" }),
    };
    const e = new RuleEngine([probe]);
    const { graph } = town();
    drive(graph, e, [
      { x: -3, y: -100, kmh: 30 },
      { x: -3, y: -99, kmh: 30 },
      { x: -3, y: 100, kmh: 30 },
    ]);
    expect(calls).toEqual(["jump", "step", "step", "jump", "step"]);
    expect(kinds(e.stop(0))).toEqual(["praise:fullStop"]);
  });

  it("books nothing for keeping left at the limit on a street without rules", () => {
    const { graph } = town();
    expect(drive(graph, engine(), north(-3.5, -280, -40, 40))).toEqual([]);
  });
});

describe("速度超過 (第22条)", () => {
  it("is booked after 3 s over the posted limit, with the limit and the speed in the record", () => {
    const { graph, south } = town();
    south.limit = 40;
    south.limitKind = "sign";
    const events = drive(graph, engine(), north(-3.5, -280, -40, 60));
    expect(kinds(events)).toEqual(["speed"]);
    const [e] = events;
    expect(e.type === "violation" && e.detail).toMatch(/40/);
    expect(e.type === "violation" && e.cooldownMs).toBe(20000);
  });

  it("is first found once the speed has been over for more than 3 s (16 steps of 200 ms)", () => {
    const { graph, south } = town();
    south.limit = 40;
    const steps = north(-3.5, -280, -40, 60);
    const firstAt = steps.findIndex((_, i) => drive(graph, engine(), steps.slice(0, i + 1)).length > 0);
    expect(firstAt).toBe(16);
  });

  it("is not booked 1 km/h over", () => {
    const { graph, south } = town();
    south.limit = 40;
    expect(drive(graph, engine(), north(-3.5, -280, -40, 41))).toEqual([]);
  });
});

describe("通行区分違反 (右側通行)", () => {
  it("is booked after 2 s right of the centre line of a two-way street", () => {
    const { graph } = town();
    expect(kinds(drive(graph, engine(), north(3.5, -280, -200, 30)))).toEqual(["keepLeft"]);
  });
});

describe("通行禁止違反 (一方通行)", () => {
  it("is booked driving against a one-way street for 1.5 s, and not with it", () => {
    const { graph, south, northDir } = town();
    south.oneway = -northDir as 1 | -1;
    expect(kinds(drive(graph, engine(), north(0, -280, -200, 30)))).toEqual(["noEntry"]);
    south.oneway = northDir;
    expect(drive(graph, engine(), north(0, -280, -200, 30))).toEqual([]);
  });
});

describe("通行禁止違反 (通行止め)", () => {
  it("names the closure in force in the record", () => {
    const { graph, south } = town();
    south.closed = true;
    south.closures = [{ kind: CLOSURE.vehicles, time: ALWAYS }];
    const events = drive(graph, engine(), north(-3.5, -280, -240, 20));
    expect(kinds(events)).toEqual(["closedRoad"]);
    expect(events[0].type === "violation" && events[0].detail).toBeTruthy();
  });
});

describe("徐行場所違反 (JARTIC 61)", () => {
  it("is booked above 10 km/h on a 徐行 section, and not at 10", () => {
    const { graph, south } = town();
    south.rules = [{ code: 61, time: ALWAYS }];
    expect(kinds(drive(graph, engine(), north(-3.5, -280, -240, 20)))).toEqual(["slow"]);
    expect(drive(graph, engine(), north(-3.5, -280, -260, 10))).toEqual([]);
  });
});

describe("転回禁止 (JARTIC 51)", () => {
  const uturn = (): Step[] => [
    ...north(-3.5, -200, -190, 20),
    { x: 0, y: -188, kmh: 10, forward: EAST },
    { x: 3.5, y: -190, kmh: 10, forward: SOUTH },
    { x: 3.5, y: -191, kmh: 10, forward: SOUTH },
  ];

  it("is booked for turning back along the same street where 転回禁止 is in force", () => {
    const { graph, south } = town();
    south.rules = [{ code: 51, time: ALWAYS }];
    expect(kinds(drive(graph, engine(), uturn()))).toEqual(["uturn"]);
  });

  it("is not booked without the rule", () => {
    const { graph } = town();
    expect(drive(graph, engine(), uturn())).toEqual([]);
  });
});

describe("通行禁止違反 (指定方向外進行禁止)", () => {
  const rule = (t: ReturnType<typeof town>, mask: number): TurnRule => ({
    node: t.junction,
    approach: t.south,
    dir: t.northDir,
    mask,
    time: ALWAYS,
  });
  const turnRight = (): Step[] => [
    ...north(-3.5, -60, -2, 20),
    { x: 4, y: -2, kmh: 15, forward: EAST },
    { x: 8, y: -3, kmh: 15, forward: EAST },
    { x: 14, y: -3, kmh: 15, forward: EAST },
  ];

  it("is booked for turning right where only straight on is allowed", () => {
    const t = town();
    const events = drive(t.graph, engine(), turnRight(), {
      applied: { turnRules: [rule(t, TURN_BIT.straight)] },
    });
    expect(kinds(events)).toEqual(["turnBan"]);
  });

  it("is not booked going straight on, or turning where the mask allows it", () => {
    const t = town();
    const straight = drive(t.graph, engine(), north(-3.5, -60, 30, 20), {
      applied: { turnRules: [rule(t, TURN_BIT.straight)] },
    });
    expect(straight).toEqual([]);
    const allowed = drive(t.graph, engine(), turnRight(), {
      applied: { turnRules: [rule(t, TURN_BIT.straight | TURN_BIT.right)] },
    });
    expect(allowed).toEqual([]);
  });
});

describe("指定通行区分違反 (第35条第1項)", () => {
  it("is booked 25 m past the junction for turning right from the left lane marked left and straight", () => {
    const t = town();
    t.south.lanes = 2;
    const use: LaneUse = {
      seg: t.south,
      dir: t.northDir,
      node: t.junction,
      lanes: [["left", "through"], ["right"]],
      source: "osm",
    };
    const steps: Step[] = [
      ...north(-5.25, -80, -3, 20),
      { x: 3, y: -2, kmh: 15, forward: EAST },
      { x: 12, y: -3, kmh: 15, forward: EAST },
      { x: 22, y: -3, kmh: 15, forward: EAST },
      { x: 30, y: -3, kmh: 15, forward: EAST },
    ];
    const events = drive(t.graph, engine(), steps, { applied: { laneUse: [use] } });
    expect(kinds(events)).toEqual(["laneDirection"]);
  });
});

describe("指定通行区分違反 and the street's own curve past the junction", () => {
  // North over a side street at y = 0; the main street then curves left by 60° 18 m further.
  const curved = () =>
    new RoadGraph(
      [
        line(
          [
            [0, -300],
            [0, 0],
          ],
          7,
        ),
        line(
          [
            [0, 0],
            [0, 18],
            [-69.3, 58],
          ],
          7,
        ),
        line(
          [
            [0, 0],
            [100, 0],
          ],
          4,
        ),
      ],
      frame,
    );
  const drivenBy = (lanes: LaneUse["lanes"]) => {
    const graph = curved();
    const seg = graph.nearest(at(0, -150), 3)!.seg;
    const dir = seg.pts[seg.pts.length - 1].z < seg.pts[0].z ? 1 : -1;
    const use: LaneUse = { seg, dir, node: dir === 1 ? seg.to : seg.from, lanes, source: "osm" };
    const onward = at(-0.866, 0.5).sub(at(0, 0)).normalize();
    const steps: Step[] = [...north(0, -60, 18, 25)];
    for (let d = 1; d < 30; d += 1.4)
      steps.push({ x: -d * 0.866, y: 18 + d * 0.5, kmh: 25, forward: onward });
    return kinds(drive(graph, engine(), steps, { applied: { laneUse: [use] } }));
  };

  it("is not booked for following the curve from a lane marked straight on", () => {
    expect(drivenBy([["through"]])).toEqual([]);
  });

  it("is booked for going straight over from a lane marked left only", () => {
    expect(drivenBy([["left"]])).toEqual(["laneDirection"]);
  });
});

describe("通行帯違反 (第20条第1項)", () => {
  it("is booked after 20 s in the right lane of a street with 2 lanes a side", () => {
    const t = town();
    t.south.lanes = 2;
    expect(kinds(drive(t.graph, engine(), north(-1.75, -290, -10, 40)))).toEqual(["laneUse"]);
  });

  it("is not booked behind a yellow lane line (第20条第3項)", () => {
    const t = town();
    t.south.lanes = 2;
    t.south.noLaneChange = true;
    expect(drive(t.graph, engine(), north(-1.75, -290, -10, 40))).toEqual([]);
  });
});

describe("進路変更禁止違反 (第26条の2第3項)", () => {
  const change = (): Step[] => [...north(-5.25, -250, -230, 30), ...north(-1.75, -229, -210, 30)];

  it("is booked for crossing a yellow lane line", () => {
    const t = town();
    t.south.lanes = 2;
    t.south.noLaneChange = true;
    expect(kinds(drive(t.graph, engine(), change()))).toEqual(["laneChange"]);
  });

  it("is not booked while the car is in a turn", () => {
    const t = town();
    t.south.lanes = 2;
    t.south.noLaneChange = true;
    const steps = change().map((s) => ({ ...s, isTurning: true }));
    expect(drive(t.graph, engine(), steps)).toEqual([]);
  });
});

describe("指定場所一時不停止等 (第43条)", () => {
  /** A 止まれ line across the north-bound half at y = -10. */
  const stopAt = (travel = NORTH): RuleControl => {
    const ap = { kind: "stop", a: at(-7, -10), b: at(0, -10), travel } as unknown as Approach;
    return {
      ...noSignals,
      crossed: (p: Vector3, c: Vector3) => {
        const lineZ = at(0, -10).z;
        const isAcross = (p.z - lineZ) * (c.z - lineZ) < 0 && c.z < p.z;
        return isAcross ? [ap] : [];
      },
    };
  };

  it("is booked for crossing the line without stopping", () => {
    const { graph } = town();
    expect(kinds(drive(graph, engine(stopAt()), north(-3.5, -40, -5, 20)))).toEqual(["stopSign"]);
  });

  it("is not booked on a wide road for the line of a side street that slants into it", () => {
    const { graph } = town();
    for (const deg of [35, 60]) {
      const rad = (deg * Math.PI) / 180;
      const slanted = NORTH.clone()
        .multiplyScalar(Math.cos(rad))
        .addScaledVector(at(1, 0).sub(at(0, 0)).normalize(), Math.sin(rad));
      expect(drive(graph, engine(stopAt(slanted)), north(-3.5, -40, -5, 20))).toEqual([]);
    }
  });

  it("praises a full stop just before the line", () => {
    const { graph } = town();
    const steps = [...north(-3.5, -40, -12, 20), { x: -3.5, y: -11.5, kmh: 0 }, ...north(-3.5, -11, -5, 10)];
    expect(kinds(drive(graph, engine(stopAt()), steps))).toEqual(["praise:fullStop"]);
  });
});

/**
 * The car (50 km/h) comes up behind a car (`otherKmh`) in the left lane at x = -3.5, pulls out to
 * `outX` once 10 m behind it, goes 10 m past it and back.
 */
function overtaking(
  opts: { outX?: number; otherKmh?: number; kind?: string | null; key?: object } = {},
): Step[] {
  const { outX = 1, otherKmh = 30, kind = null } = opts;
  const key = opts.key ?? {};
  const steps: Step[] = [];
  let carY = -260;
  let otherY = -230;
  let phase: "behind" | "out" | "back" = "behind";
  for (let i = 0; i < 200 && carY < -20; i++) {
    const gap = otherY - carY;
    if (phase === "behind" && gap < 10) phase = "out";
    if (phase === "out" && gap < -10) phase = "back";
    const other: RuleVehicle = {
      key,
      position: at(-3.5, otherY),
      forward: NORTH.clone(),
      speed: otherKmh / 3.6,
      kind,
    };
    steps.push({ x: phase === "out" ? outX : -3.5, y: carY, kmh: 50, others: [other] });
    carY += (50 / 3.6) * 0.2;
    otherY += (otherKmh / 3.6) * 0.2;
  }
  return steps;
}

describe("追越し違反 (JARTIC 53, 第30条)", () => {
  it("is booked for overtaking a moving car where 追越し禁止 is in force, on either half", () => {
    const t = town();
    t.south.rules = [{ code: 53, time: ALWAYS }];
    expect(kinds(drive(t.graph, engine(), overtaking({ outX: -1.75 })))).toEqual(["overtake"]);
    // Over the centre line for long: 右側通行 too (keepLeft.ts), as before the rule.
    expect(kinds(drive(t.graph, engine(), overtaking({ outX: 1 })))).toEqual(["overtake", "keepLeft"]);
  });

  it("is not booked for a 軽車両, a standing car, or with no rule", () => {
    const t = town();
    t.south.rules = [{ code: 53, time: ALWAYS }];
    expect(drive(t.graph, engine(), overtaking({ outX: 0, kind: "bicycle" }))).toEqual([]);
    expect(drive(t.graph, engine(), overtaking({ outX: 0, otherKmh: 0 }))).toEqual([]);
    t.south.rules = [];
    expect(drive(t.graph, engine(), overtaking({ outX: 0 }))).toEqual([]);
  });

  it("is not booked for drawing level with a car the player never followed (another lane all along)", () => {
    const t = town();
    t.south.rules = [{ code: 53, time: ALWAYS }];
    const steps = overtaking().map((s) => ({ ...s, x: -1.75 }));
    expect(drive(t.graph, engine(), steps)).toEqual([]);
  });
});

describe("通行区分違反 (はみ出し禁止, JARTIC 17)", () => {
  it("is booked for overtaking with part of the body over the yellow centre line", () => {
    const t = town();
    t.south.noOvertake = true;
    expect(kinds(drive(t.graph, engine(), overtaking({ outX: 0 })))).toEqual(["centreLine"]);
  });

  it("leaves a pass well over the line for long to 右側通行 (one 第17条第4項 record)", () => {
    const t = town();
    t.south.noOvertake = true;
    expect(kinds(drive(t.graph, engine(), overtaking({ outX: 1 })))).toEqual(["keepLeft"]);
  });

  it("is not booked for overtaking inside the left half, or without the yellow line", () => {
    const t = town();
    t.south.noOvertake = true;
    expect(drive(t.graph, engine(), overtaking({ outX: -1.75 }))).toEqual([]);
    t.south.noOvertake = false;
    expect(drive(t.graph, engine(), overtaking({ outX: 0 }))).toEqual([]);
  });
});

describe("通行帯違反 (路線バス等専用通行帯, JARTIC 1112)", () => {
  it("is booked after 3 s in the leftmost lane of the bus lane's side, and not on the other side", () => {
    const t = town();
    t.south.lanes = 2;
    t.south.rules = [{ code: 1112, time: ALWAYS, side: t.northDir }];
    expect(kinds(drive(t.graph, engine(), north(-5.25, -280, -100, 40)))).toEqual(["busLane"]);
    t.south.rules = [{ code: 1112, time: ALWAYS, side: -t.northDir as 1 | -1 }];
    expect(drive(t.graph, engine(), north(-5.25, -280, -100, 40))).toEqual([]);
  });

  it("is not booked in the second lane, or getting ready to turn left near the junction", () => {
    const t = town();
    t.south.lanes = 2;
    t.south.rules = [{ code: 1112, time: ALWAYS }];
    expect(drive(t.graph, engine(), north(-1.75, -280, -100, 40))).toEqual([]);
    expect(drive(t.graph, engine(), north(-5.25, -28, -2, 20))).toEqual([]);
  });
});

describe("路線バス等優先通行帯違反 (JARTIC 24)", () => {
  const withBus = (busX: number) => {
    const bus = {};
    return north(-5.25, -280, -100, 30).map((s) => ({
      ...s,
      others: [
        { key: bus, position: at(busX, s.y - 15), forward: NORTH.clone(), speed: 30 / 3.6, kind: "bus" },
      ],
    }));
  };

  it("is booked for staying ahead of a bus in the priority lane for 5 s", () => {
    const t = town();
    t.south.lanes = 2;
    t.south.rules = [{ code: 24, time: ALWAYS }];
    expect(kinds(drive(t.graph, engine(), withBus(-5.25)))).toEqual(["busPriority"]);
  });

  it("is not booked with the bus in the other lane, or with no bus", () => {
    const t = town();
    t.south.lanes = 2;
    t.south.rules = [{ code: 24, time: ALWAYS }];
    expect(drive(t.graph, engine(), withBus(-1.75))).toEqual([]);
    expect(drive(t.graph, engine(), north(-5.25, -280, -100, 30))).toEqual([]);
  });
});

describe("警音器吹鳴義務違反 (JARTIC 77, 第54条第1項)", () => {
  it("is booked for going 30 m into a 警笛鳴らせ segment without the horn, and not with it", () => {
    const t = town();
    t.south.rules = [{ code: 77, time: ALWAYS }];
    expect(kinds(drive(t.graph, engine(), north(-3.5, -280, -200, 30)))).toEqual(["hornRequired"]);
    const honked = north(-3.5, -280, -200, 30).map((s, i) => ({ ...s, horn: i === 0 }));
    expect(drive(t.graph, engine(), honked)).toEqual([]);
  });

  it("says the horn is required there, for 第54条第2項 (警音器使用制限違反 is not booked)", () => {
    const t = town();
    t.south.rules = [{ code: 77, time: ALWAYS }];
    const e = engine();
    const steps = north(-3.5, -280, -260, 30);
    drive(t.graph, e, steps);
    const horn = e.rule<HornRule>("horn");
    const last = 10_000 + (steps.length - 1) * 200;
    expect(horn?.isRequired(last)).toBe(true);
    expect(horn?.isRequired(last + 5000)).toBe(false);
  });

  it("says the horn is required on the way into a 警笛鳴らせ segment, where a sound already counts", () => {
    // Coming along the street west of the junction towards the 警笛鳴らせ street north of it.
    const t = town();
    t.on(0, 100).rules = [{ code: 77, time: ALWAYS }];
    const along = (x: number): Step[] => [
      { x, y: -3.5, kmh: 20, forward: EAST },
      { x: x + 1, y: -3.5, kmh: 20, forward: EAST },
    ];
    const far = engine();
    drive(t.graph, far, along(-60));
    expect(far.rule<HornRule>("horn")?.isRequired(10_200)).toBe(false);
    const near = engine();
    expect(drive(t.graph, near, along(-20))).toEqual([]);
    expect(near.rule<HornRule>("horn")?.isRequired(10_200)).toBe(true);
  });
});

describe("指定横断等禁止違反 (車両横断禁止, JARTIC 50)", () => {
  const crossRight = (y: number): Step[] => [
    ...north(-3.5, y - 20, y, 20),
    { x: -1, y: y + 2, kmh: 10, forward: EAST },
    { x: 3, y: y + 3, kmh: 10, forward: EAST },
    { x: 6.5, y: y + 3, kmh: 10, forward: EAST },
    { x: 9, y: y + 3, kmh: 10, forward: EAST },
  ];

  it("is booked for cutting across to the right and off the road", () => {
    const t = town();
    t.south.rules = [{ code: 50, time: ALWAYS }];
    expect(kinds(drive(t.graph, engine(), crossRight(-180)))).toEqual(["noCrossing"]);
  });

  it("is not booked at a junction, without the rule, or crossing back onto the left", () => {
    const t = town();
    t.south.rules = [{ code: 50, time: ALWAYS }];
    expect(drive(t.graph, engine(), crossRight(-12))).toEqual([]);
    const left = crossRight(-180).map((s) => ({ ...s, x: s.x > -3.5 ? -3.5 - (s.x + 3.5) : s.x }));
    expect(drive(t.graph, engine(), left)).toEqual([]);
    t.south.rules = [];
    expect(drive(t.graph, engine(), crossRight(-180))).toEqual([]);
  });
});
