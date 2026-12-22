import { describe, expect, it } from "vitest";
import { Vector3 } from "../src/gpu";
import { LocalFrame } from "../src/geo/frame";
import { RuleEngine, streetRules, type RuleControl } from "../src/rules/engine";
import { brakeToClear } from "../src/rules/street/junctionYield";
import type { RuleContext, RuleEvent, RuleVehicle } from "../src/rules/types";
import type { CrosswalkWalker } from "../src/world/crosswalkYield";
import type { AppliedRegulations, Crossing } from "../src/world/regulations";
import { RoadGraph, speedLimit, type RoadLine, type Segment } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { PedLight } from "../src/world/trafficControl";

// The rules toward other road users that no sign says (第17条・第26条・第30条・第36条〜第38条・第50条).
// Local frame: x east, y north (m).
const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const line = (pts: Array<[number, number]>, width: number, extra: Partial<RoadLine> = {}): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width,
  oneway: 0,
  kind: "local",
  ...extra,
});
const NORTH = at(0, 1).sub(at(0, 0)).normalize();
const EAST = at(1, 0).sub(at(0, 0)).normalize();
const SOUTH = NORTH.clone().negate();
const WEST = EAST.clone().negate();
/** Between north (0°) and east (90°). */
const heading = (deg: number) =>
  NORTH.clone()
    .multiplyScalar(Math.cos((deg * Math.PI) / 180))
    .addScaledVector(EAST, Math.sin((deg * Math.PI) / 180));

/** A street running north on x = 0 to a junction at y = 0 with one going east and west, and on north. */
function town(main = 8, side = 8) {
  const graph = new RoadGraph(
    [
      line([[0, -300], [0, 0]], main), // prettier-ignore
      line([[0, 0], [0, 200]], main), // prettier-ignore
      line([[0, 0], [200, 0]], side), // prettier-ignore
      line([[0, 0], [-200, 0]], side), // prettier-ignore
    ],
    frame,
  );
  const on = (x: number, y: number): Segment => {
    const hit = graph.nearest(at(x, y), 3);
    if (!hit) throw new Error(`no street at ${x}, ${y}`);
    return hit.seg;
  };
  return { graph, on };
}

/** The 横断歩道 across the street at (0, y). */
function crosswalk(graph: RoadGraph, y: number): Crossing {
  const hit = graph.nearest(at(0, y), 3);
  if (!hit) throw new Error("no street");
  return { seg: hit.seg, s: hit.s, pos: at(0, y) };
}

const control = (over: Partial<Record<keyof RuleControl, unknown>> = {}) =>
  ({
    crossed: () => [],
    permits: () => "go",
    permitsBefore: () => "go",
    pedLight: () => null,
    nextStop: () => null,
    ...over,
  }) as unknown as RuleControl;
const light = (l: PedLight | null) => control({ pedLight: () => l });

type Step = {
  x: number;
  y: number;
  kmh: number;
  forward?: Vector3;
  others?: RuleVehicle[];
  walkers?: CrosswalkWalker[];
  onPavement?: boolean;
};

function drive(
  graph: RoadGraph,
  steps: Step[],
  opts: { crossings?: Crossing[]; control?: RuleControl } = {},
): RuleEvent[] {
  const engine = new RuleEngine(streetRules(opts.control ?? control()));
  const events: RuleEvent[] = [];
  let prev: Vector3 | null = null;
  let now = 10_000;
  for (const s of steps) {
    const car = at(s.x, s.y);
    const forward = (s.forward ?? NORTH).clone();
    const hit = graph.nearest(car, 30);
    const road = hit && Math.abs(hit.lateral) < hit.seg.line.width / 2 + 1.5 ? hit : null;
    const applied = { turnRules: [], laneUse: [], crossings: opts.crossings ?? [] };
    const ctx: RuleContext = {
      now,
      clock: gameClock(2026, 10, 1, 600),
      kmh: s.kmh,
      car,
      forward,
      prev,
      jumped: prev === null || prev.distanceTo(car) >= 30,
      onDeck: false,
      graph,
      applied: applied as unknown as AppliedRegulations,
      road,
      align: road ? forward.dot(road.dir) : 0,
      limit: road ? speedLimit(road.seg) : null,
      limitKind: road ? road.seg.limitKind : null,
      isTurning: false,
      route: null,
      routeAt: 0,
      others: s.others ?? [],
      walkers: s.walkers ?? [],
      onPavement: s.onPavement ?? false,
      hornAt: -Infinity,
    };
    events.push(...engine.step(ctx));
    prev = car;
    now += 200;
  }
  return events;
}

const kinds = (events: RuleEvent[]) => [
  ...new Set(events.flatMap((e) => (e.type === "violation" ? [e.violation.kind] : []))),
];
const details = (events: RuleEvent[]) => [
  ...new Set(events.flatMap((e) => (e.type === "violation" ? [e.detail] : []))),
];
/** Steps north on the left half from y0 to y1 at `kmh`, `more(t, y)` adding what is about at each. */
function north(
  y0: number,
  y1: number,
  kmh: number,
  more: (t: number, y: number) => Partial<Step> = () => ({}),
  x = -2,
): Step[] {
  const out: Step[] = [];
  const stride = (kmh / 3.6) * 0.2;
  for (let y = y0; y <= y1; y += stride) out.push({ x, y, kmh, ...more(out.length * 0.2, y) });
  return out;
}
const vehicle = (key: object, x: number, y: number, forward: Vector3, kmh: number): RuleVehicle => ({
  key,
  position: at(x, y),
  forward,
  speed: kmh / 3.6,
  kind: null,
});
const walker = (
  key: object,
  x: number,
  y: number,
  state: CrosswalkWalker["state"],
  forward = EAST,
): CrosswalkWalker => ({ key, position: at(x, y), forward, state });

describe("横断歩行者等妨害等 (第38条)", () => {
  const { graph } = town();
  const crossings = [crosswalk(graph, -150)];
  const who = {};

  it("is booked for going on over a crosswalk with someone waiting at its kerb", () => {
    const steps = north(-220, -140, 40, () => ({ walkers: [walker(who, -5, -150, "waiting")] }));
    const events = drive(graph, steps, { crossings });
    expect(kinds(events)).toEqual(["pedestrianCrossing"]);
    expect(details(events)[0]).toMatch(/渡ろうとしている/);
  });

  it("is booked for someone already crossing toward the car's line, not once they are past it", () => {
    const steps = (x: number) =>
      north(-220, -140, 40, () => ({ walkers: [walker(who, x, -150, "crossing", EAST)] }));
    expect(kinds(drive(graph, steps(-4), { crossings }))).toEqual(["pedestrianCrossing"]);
    expect(drive(graph, steps(2), { crossings })).toEqual([]);
  });

  it("is not booked when they come to the kerb too late to stop for", () => {
    const steps = north(-220, -140, 40, (_t, y) => ({
      walkers: y > -160 ? [walker(who, -5, -150, "waiting")] : [],
    }));
    expect(drive(graph, steps, { crossings })).toEqual([]);
  });

  it("is not booked after the car stood for them and they waited on", () => {
    const waiting = { walkers: [walker(who, -5, -150, "waiting")] };
    const steps: Step[] = [
      ...north(-200, -156, 20, () => waiting),
      ...Array.from({ length: 15 }, () => ({ x: -2, y: -155.5, kmh: 0, ...waiting })),
      ...north(-155, -140, 10, () => waiting),
    ];
    expect(drive(graph, steps, { crossings })).toEqual([]);
  });

  it("is not booked under a red walk light", () => {
    const steps = north(-220, -140, 40, () => ({ walkers: [walker(who, -5, -150, "waiting")] }));
    expect(drive(graph, steps, { crossings, control: light("stop") })).toEqual([]);
  });

  describe("第2項: past a vehicle standing at the crosswalk", () => {
    const wide = town(14);
    const at150 = [crosswalk(wide.graph, -150)];
    const other = {};
    const past = (y: number, forward = NORTH): Step[] =>
      north(-220, -140, 40, () => ({ others: [vehicle(other, -5.5, y, forward, 0)] }));

    it("is booked without the car's own stop first", () => {
      const events = drive(wide.graph, past(-156), { crossings: at150 });
      expect(details(events)).toEqual([expect.stringMatching(/止まっている車の横/)]);
    });

    it("is not booked after a stop, for one well before it or coming the other way, or under a red walk light", () => {
      const stopped: Step[] = [
        ...past(-156).filter((s) => s.y < -156),
        { x: -2, y: -155.5, kmh: 0, others: [vehicle(other, -5.5, -156, NORTH, 0)] },
        ...past(-156)
          .filter((s) => s.y > -155)
          .map((s) => ({ ...s, kmh: 15 })),
      ];
      expect(drive(wide.graph, stopped, { crossings: at150 })).toEqual([]);
      expect(drive(wide.graph, past(-170), { crossings: at150 })).toEqual([]);
      expect(drive(wide.graph, past(-156, SOUTH), { crossings: at150 })).toEqual([]);
      expect(drive(wide.graph, past(-156), { crossings: at150, control: light("stop") })).toEqual([]);
    });
  });

  it("is booked for passing a moving vehicle in the 30 m before it (第3項), not further back", () => {
    const wide = town(14);
    const at150 = [crosswalk(wide.graph, -150)];
    const other = {};
    // The car (40 km/h) draws level with the other (20 km/h) at `level`.
    const pass = (level: number) =>
      north(-260, -140, 40, (t, y) => ({
        others: [vehicle(other, -5.5, level + (y - level) / 2, NORTH, 20)],
        walkers: t < 0 ? [] : [],
      }));
    const near = drive(wide.graph, pass(-170), { crossings: at150 });
    expect(details(near)).toEqual([expect.stringMatching(/追い抜いた/)]);
    expect(drive(wide.graph, pass(-200), { crossings: at150 })).toEqual([]);
  });

  it("is booked at a junction without a crosswalk for cutting off someone crossing (第38条の2)", () => {
    const steps = (y: number) =>
      north(y - 40, y + 10, 30, () => ({ walkers: [walker(who, -4, y, "crossing", EAST)] }));
    const events = drive(graph, steps(-6));
    expect(details(events)).toEqual([expect.stringMatching(/横断歩道の無い交差点/)]);
    expect(drive(graph, steps(-100))).toEqual([]);
  });
});

describe("交差点等進入禁止違反 (第50条)", () => {
  const { graph } = town();
  const ahead = {};
  /** Up to `y` and stood there for `s` seconds behind a queue whose last car is at `tail`. */
  const intoQueue = (y: number, tail: number, s: number): Step[] => {
    const others = [vehicle(ahead, -2, tail, NORTH, 0)];
    return [
      ...north(-60, y, 20, () => ({ others })),
      ...Array.from({ length: s * 5 }, () => ({ x: -2, y, kmh: 0, others })),
    ];
  };

  it("is booked for standing in a junction behind a queue there was no room behind", () => {
    const events = drive(graph, intoQueue(1, 7, 5));
    expect(kinds(events)).toEqual(["boxBlocked"]);
    expect(events).toHaveLength(1);
  });

  it("is not booked where one street's lines only meet, cut or drawn twice (no 交差点)", () => {
    // A wide avenue, its next stretch drawn twice a little apart, as at 銀座.
    const avenue = new RoadGraph(
      [
        line([[0, -300], [0, 0]], 32), // prettier-ignore
        line([[0, 0], [0, 200]], 32), // prettier-ignore
        line([[0, 0], [8, 200]], 32), // prettier-ignore
      ],
      frame,
    );
    expect(drive(avenue, intoQueue(-14, 22, 5))).toEqual([]);
    expect(drive(avenue, intoQueue(1, 22, 5))).toEqual([]);
  });

  it("has a box as wide as the street that crosses, not as the car's own wide one drawn twice", () => {
    const crossed = new RoadGraph(
      [
        line([[0, -300], [0, 0]], 32), // prettier-ignore
        line([[0, 0], [0, 200]], 32), // prettier-ignore
        line([[0, 0], [8, 200]], 32), // prettier-ignore
        line([[0, 0], [200, 0]], 8), // prettier-ignore
      ],
      frame,
    );
    expect(drive(crossed, intoQueue(-10, 7, 5))).toEqual([]);
    expect(kinds(drive(crossed, intoQueue(1, 7, 5)))).toEqual(["boxBlocked"]);
  });

  it("is not booked for a nose a hand's breadth over the edge", () => {
    expect(drive(graph, intoQueue(-4 - 2.15 + 0.2, 7, 5))).toEqual([]);
  });

  it("is not booked when the queue moves off in time, or for waiting before the junction", () => {
    expect(drive(graph, intoQueue(1, 7, 2))).toEqual([]);
    expect(drive(graph, intoQueue(-8, 7, 5))).toEqual([]);
  });

  it("is not booked for standing in the junction with nobody ahead (waiting to turn right)", () => {
    const steps: Step[] = [
      ...north(-60, -1, 20),
      ...Array.from({ length: 30 }, () => ({ x: -2, y: -1, kmh: 0 })),
    ];
    expect(drive(graph, steps)).toEqual([]);
  });

  it("is booked on a crosswalk too (第2項)", () => {
    const crossings = [crosswalk(graph, -150)];
    const others = [vehicle(ahead, -2, -144, NORTH, 0)];
    const steps: Step[] = [
      ...north(-200, -150, 20, () => ({ others })),
      ...Array.from({ length: 25 }, () => ({ x: -2, y: -150, kmh: 0, others })),
    ];
    expect(details(drive(graph, steps, { crossings }))).toEqual([expect.stringMatching(/横断歩道に入り/)]);
  });
});

describe("車間距離不保持 (第26条)", () => {
  const { graph } = town();
  const ahead = {};
  /** 40 km/h behind a car as fast, `gap` m from bumper to bumper. */
  const behind = (gap: number, kmh = 40, s = 6): Step[] =>
    north(-280, -280 + (kmh / 3.6) * s, kmh, (_t, y) => ({
      others: [vehicle(ahead, -2, y + 2.25 + 2.15 + gap, NORTH, kmh)],
    }));

  it("is booked for staying 3 m behind at 40 km/h, with the gap in the record", () => {
    const events = drive(graph, behind(3));
    expect(kinds(events)).toEqual(["tailgating"]);
    expect(details(events)[0]).toMatch(/40 km\/h.*3\.\d m/);
  });

  it("is not booked with room, in slow traffic, or for a moment", () => {
    expect(drive(graph, behind(9))).toEqual([]);
    expect(drive(graph, behind(3, 20, 10))).toEqual([]);
    expect(drive(graph, behind(3, 40, 3))).toEqual([]);
  });
});

describe("交差点での進行妨害 (第36条・第37条・第43条後段)", () => {
  const other = {};
  /** From the south, turning right (east) at the junction at 15 km/h. */
  const turnRight = (others: (t: number) => RuleVehicle[]): Step[] => {
    const steps = north(-30, -4, 15);
    for (let deg = 10; deg <= 90; deg += 10) {
      const last = steps[steps.length - 1];
      const dir = heading(deg);
      const rad = (deg * Math.PI) / 180;
      steps.push({
        x: last.x + 0.83 * Math.sin(rad),
        y: last.y + 0.83 * Math.cos(rad),
        kmh: 15,
        forward: dir,
      });
    }
    for (let i = 0; i < 10; i++) {
      const last = steps[steps.length - 1];
      steps.push({ x: last.x + 0.83, y: last.y, kmh: 15, forward: EAST });
    }
    return steps.map((s, i) => ({ ...s, others: others(i * 0.2) }));
  };
  /** Straight on north at 30 km/h past a vehicle on the crossing street at `x0 + v·t`. */
  const across = (x0: number, kmh: number, forward: Vector3): Step[] =>
    north(-40, 20, 30, (t) => {
      const dir = forward === EAST ? 1 : -1;
      return { others: [vehicle(other, x0 + dir * (kmh / 3.6) * t, dir * 2, forward, kmh)] };
    });

  it("books turning right right in front of an oncoming car, not with it far off or gone by", () => {
    const { graph } = town();
    const oncoming = (y0: number) => (t: number) => [vehicle(other, 2, y0 - (40 / 3.6) * t, SOUTH, 40)];
    const events = drive(graph, turnRight(oncoming(95)));
    expect(kinds(events)).toEqual(["turnObstruct"]);
    expect(events).toHaveLength(1);
    expect(drive(graph, turnRight(oncoming(190)))).toEqual([]);
    expect(drive(graph, turnRight(oncoming(40)))).toEqual([]);
  });

  it("books a car from the left at equal roads without signals (第36条第1項), not one from the right", () => {
    const { graph } = town();
    expect(details(drive(graph, across(-62, 40, EAST)))).toEqual([expect.stringMatching(/左から来る車/)]);
    expect(drive(graph, across(54, 40, WEST))).toEqual([]);
  });

  it("books any car on a clearly wider road (第36条第2項), and none from a narrow one", () => {
    const narrow = town(4.5, 10);
    const steps = (x0: number, f: Vector3) => across(x0, 40, f).map((s) => ({ ...s, x: -1 }));
    expect(kinds(drive(narrow.graph, steps(54, WEST)))).toEqual(["priorityObstruct"]);
    const wide = town(10, 4.5);
    expect(drive(wide.graph, steps(-62, EAST))).toEqual([]);
  });

  it("books any car on the crossing road from a street with a 止まれ (第43条後段)", () => {
    const { graph, on } = town();
    const south = on(0, -150);
    const nextStop = (seg: Segment) => (seg === south ? { approach: { kind: "stop" }, dist: 5 } : null);
    const events = drive(graph, across(54, 40, WEST), { control: control({ nextStop }) });
    expect(kinds(events)).toEqual(["stopSign"]);
    expect(details(events)).toEqual([expect.stringMatching(/交差する道路の車/)]);
  });

  it("leaves a junction with signals to them, and a car that has to stop itself", () => {
    const { graph, on } = town();
    const only = (kind: string, where: Segment) =>
      control({ nextStop: (seg: Segment) => (seg === where ? { approach: { kind }, dist: 5 } : null) });
    const steps = across(-62, 40, EAST);
    expect(drive(graph, steps, { control: only("signal", on(0, -150)) })).toEqual([]);
    expect(drive(graph, steps, { control: only("stop", on(-100, 0)) })).toEqual([]);
  });

  it("asks a braking of the other only where it would reach the car first", () => {
    const car = at(0, 0);
    const me = { car, forward: NORTH, kmh: 10 };
    // The car clears the other's way in about 1.1 s.
    expect(brakeToClear(me, vehicle(other, -60, 0, EAST, 40))).toBe(0);
    expect(brakeToClear(me, vehicle(other, -10, 0, EAST, 40))).toBeGreaterThan(3);
    expect(brakeToClear(me, vehicle(other, -2, 0, EAST, 40))).toBe(Infinity);
    expect(brakeToClear(me, vehicle(other, 10, 0, EAST, 40))).toBe(0);
    expect(brakeToClear({ ...me, kmh: 0 }, vehicle(other, -10, 0, EAST, 40))).toBe(0);
  });
});

describe("通行区分違反 (歩道通行, 第17条第1項)", () => {
  const { graph } = town();
  it("is booked for driving along the pavement, not for crossing it or a wheel up on it", () => {
    const along = north(-200, -180, 15, () => ({ onPavement: true }), -5);
    expect(kinds(drive(graph, along))).toEqual(["sidewalkDriving"]);
    const across: Step[] = [-3, -4, -5, -6, -7].map((x) => ({
      x,
      y: -200,
      kmh: 10,
      forward: WEST,
      onPavement: x < -4,
    }));
    expect(drive(graph, across)).toEqual([]);
    expect(
      drive(
        graph,
        north(-200, -193, 15, () => ({ onPavement: true }), -5),
      ),
    ).toEqual([]);
    expect(
      drive(
        graph,
        north(-200, -180, 15, () => ({}), -5),
      ),
    ).toEqual([]);
  });
});

describe("法定の追越し禁止場所 (第30条第2号・第3号)", () => {
  const other = {};
  /** Behind a 20 km/h car, out to the right round it at 40 km/h, level with it at `level`. */
  const overtake = (level: number): Step[] =>
    north(level - 60, level + 15, 40, (_t, y) => ({
      others: [vehicle(other, -2, level + (y - level) / 2, NORTH, 20)],
    })).map((s) => ({ ...s, x: s.y > level - 14 ? 1.2 : -2 }));
  const overtakes = (events: RuleEvent[]) =>
    events.flatMap((e) => (e.type === "violation" && e.violation.kind === "overtake" ? [e.detail] : []));

  it("is booked within 30 m before a junction on a street of one lane a side", () => {
    const { graph } = town();
    expect(overtakes(drive(graph, overtake(-20)))).toEqual([expect.stringMatching(/交差点の手前/)]);
    expect(overtakes(drive(graph, overtake(-80)))).toEqual([]);
  });

  it("is not booked before a junction along the wider road (優先道路)", () => {
    const { graph } = town(8, 4);
    expect(overtakes(drive(graph, overtake(-20)))).toEqual([]);
  });

  it("is booked within 30 m before a crosswalk people may cross, and in a tunnel", () => {
    const { graph } = town();
    const crossings = [crosswalk(graph, -150)];
    expect(overtakes(drive(graph, overtake(-170), { crossings }))).toEqual([
      expect.stringMatching(/横断歩道の手前/),
    ]);
    expect(overtakes(drive(graph, overtake(-170), { crossings, control: light("stop") }))).toEqual([]);
    const tunnel = new RoadGraph(
      [line([[0, -300], [0, 200]], 8, { tunnel: true } as Partial<RoadLine>)], // prettier-ignore
      frame,
    );
    expect(overtakes(drive(tunnel, overtake(-150)))).toEqual([expect.stringMatching(/トンネル/)]);
  });
});
