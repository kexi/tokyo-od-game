import { afterEach, describe, expect, it } from "vitest";
import { Vector3 } from "../src/gpu";
import { LocalFrame } from "../src/geo/frame";
import { RailCrossingRule } from "../src/rules/street/railCrossing";
import type { RuleContext, RuleEvent, RuleVehicle } from "../src/rules/types";
import { CROSSING_LAYOUT, CROSSING_PERIOD, CROSSING_TIMES } from "../src/world/levelCrossingAssumptions";
import {
  crossingState,
  crossingTiming,
  forceCrossingPhase,
  stateAtCycle,
} from "../src/world/levelCrossingCycle";
import type { LevelCrossingRow } from "../src/world/levelCrossingData";
import {
  isRoomBeyondBlocked,
  placeLevelCrossings,
  type PlacedCrossing,
} from "../src/world/levelCrossingPlace";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { Approach, TrafficControl } from "../src/world/trafficControl";

// Local frame: x east, z south. The helpers take x east, y north metres.
const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const ll = (x: number, y: number): [number, number] => [139.76 + x * LON, 35.68 + y * LAT];
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const line = (pts: Array<[number, number]>, width: number, oneway: 0 | 1 | -1 = 0): RoadLine => ({
  coords: pts.flatMap(([x, y]) => ll(x, y)),
  width,
  oneway,
  kind: "local",
});

/** A crossing at (x, 0): a road running north, tracks running east at y = each of `ys`. */
function row(id: string, x: number, ys: number[], extra: Partial<LevelCrossingRow> = {}): LevelCrossingRow {
  return {
    id,
    at: ll(x, 0),
    road: [...ll(x, -12), ...ll(x, 12)] as [number, number, number, number],
    highway: "tertiary",
    barrier: null,
    light: null,
    bell: null,
    supervision: null,
    tracks: ys.map((y) => ({
      line: [...ll(x - 15, y), ...ll(x + 15, y)] as [number, number, number, number],
      railway: "rail",
      count: 1,
      gauge: 1067,
      electrified: "contact_line",
    })),
    ...extra,
  };
}

/** A two-way 8 m street running north on x = 0 from y −200 to +200. */
const street = () =>
  new RoadGraph(
    [
      line(
        [
          [0, -200],
          [0, 200],
        ],
        8,
      ),
    ],
    frame,
  );

afterEach(() => forceCrossingPhase(null));

describe("the crossing's cycle (levelCrossingCycle.ts)", () => {
  const T = CROSSING_TIMES.value;

  it("goes alarm → arms going down → down with the train → arms going up → open", () => {
    const period = 200;
    expect(stateAtCycle(1, period)).toMatchObject({
      phase: "alarm",
      isAlarm: true,
      isBarred: true,
      armDown: 0,
    });
    const closing = stateAtCycle((T.armsStart + T.armsDown) / 2, period);
    expect(closing.phase).toBe("closing");
    expect(closing.armDown).toBeCloseTo(0.5, 5);
    const train = stateAtCycle((T.trainAt + T.trainPast) / 2, period);
    expect(train).toMatchObject({ phase: "closed", armDown: 1, isAlarm: true });
    expect(train.train).toBeCloseTo(0.5, 5);
    const opening = stateAtCycle((T.trainPast + T.armsUp) / 2, period);
    // The alarm stops when the arms start up; the crossing stays barred until they are up.
    expect(opening).toMatchObject({ phase: "opening", isAlarm: false, isBarred: true });
    expect(stateAtCycle(T.armsUp + 1, period)).toMatchObject({ phase: "open", isBarred: false, armDown: 0 });
    expect(stateAtCycle(period - 3, period).untilAlarm).toBeCloseTo(3, 5);
  });

  it("gives each crossing its own period and phase, the same on every run", () => {
    const a = crossingTiming("node/1");
    const b = crossingTiming("node/2");
    expect(crossingTiming("node/1")).toEqual(a);
    expect(a).not.toEqual(b);
    for (const t of [a, b]) {
      expect(t.period).toBeGreaterThanOrEqual(CROSSING_PERIOD.value.min);
      expect(t.period).toBeLessThanOrEqual(CROSSING_PERIOD.value.max);
      expect(t.offset).toBeLessThan(t.period);
    }
  });

  it("closes once a period at the game's clock, and never without an alarm (第4種)", () => {
    const gear = { hasArms: true, hasAlarm: true };
    const { period } = crossingTiming("node/7");
    let closed = 0;
    for (let s = 0; s < period; s += 1) if (crossingState("node/7", s, gear).phase === "closed") closed++;
    expect(closed).toBeGreaterThan(20);
    for (let s = 0; s < period; s += 5)
      expect(crossingState("node/7", s, { hasArms: false, hasAlarm: false }).phase).toBe("open");
    // 第3種: the alarm sounds, no arms come down.
    const lightsOnly = crossingState("node/7", 0, { hasArms: false, hasAlarm: true });
    expect(lightsOnly.armDown).toBe(0);
  });

  it("holds every crossing in the phase QA forces, then lets them run", () => {
    const gear = { hasArms: true, hasAlarm: true };
    forceCrossingPhase("closed");
    expect(crossingState("node/1", 0, gear).phase).toBe("closed");
    expect(crossingState("node/2", 123, gear).armDown).toBe(1);
    forceCrossingPhase(null);
    const { offset, period } = crossingTiming("node/1");
    expect(crossingState("node/1", period - offset + T.armsUp + 1, gear).phase).toBe("open");
  });
});

describe("placing a crossing on the streets (levelCrossingPlace.ts)", () => {
  const { barrierFromTrack, stopBeforeBarrier } = CROSSING_LAYOUT.value;

  it("puts a double track's crossing across the street, with barriers and a stop line each way", () => {
    const graph = street();
    const { crossings, counts } = placeLevelCrossings(graph, frame, [row("node/1", 0, [-2, 2])]);
    expect(counts).toMatchObject({ placed: 1, noStreet: 0, noTrack: 0, noStop: 0 });
    const [c] = crossings;
    expect(c.kind).toBe(1);
    expect(c.gear).toEqual({ hasArms: true, hasAlarm: true });
    expect(c.tracks).toHaveLength(2);
    // Square to the street: barrierFromTrack beyond each outer track.
    expect(c.barrierHi - c.barrierLo).toBeCloseTo(4 + 2 * barrierFromTrack, 1);
    expect(c.stops.map((st) => st.dir).sort()).toEqual([-1, 1]);
    const forward = c.stops.find((st) => st.dir === 1) as PlacedCrossing["stops"][number];
    expect(forward.at).toBeCloseTo(c.barrierLo - stopBeforeBarrier, 5);
  });

  it("sets a skew crossing's barriers further out", () => {
    const graph = street();
    const skew = row("node/2", 0, [0]);
    // The track at 45° to the street.
    skew.tracks[0].line = [...ll(-10, -10), ...ll(10, 10)] as [number, number, number, number];
    const [c] = placeLevelCrossings(graph, frame, [skew]).crossings;
    // barrierFromTrack / sin 45° + half width · cot 45°, either side.
    expect(c.barrierHi - c.barrierLo).toBeCloseTo(2 * (barrierFromTrack * Math.SQRT2 + 4), 1);
  });

  it("leaves out a track running along the street, and a crossing with no street near", () => {
    const graph = street();
    const along = row("node/3", 0, [0]);
    along.tracks[0].line = [...ll(2, -15), ...ll(2, 15)] as [number, number, number, number];
    expect(placeLevelCrossings(graph, frame, [along]).counts.noTrack).toBe(1);
    expect(placeLevelCrossings(graph, frame, [row("node/4", 40, [0])]).counts.noStreet).toBe(1);
  });

  it("carries a stop line that falls off its segment onto the street straight on before it", () => {
    // The street is split at y −4 (a lane joins from the west): the crossing's stop line northbound
    // would be at y −6, on the segment south of the split.
    const graph = new RoadGraph(
      [
        line(
          [
            [0, -200],
            [0, -4],
          ],
          8,
        ),
        line(
          [
            [0, -4],
            [0, 200],
          ],
          8,
        ),
        line(
          [
            [-100, -4],
            [0, -4],
          ],
          5,
        ),
      ],
      frame,
    );
    const { crossings, counts } = placeLevelCrossings(graph, frame, [row("node/5", 0, [0])]);
    expect(counts.noStop).toBe(0);
    const [c] = crossings;
    const carried = c.stops.find((st) => st.seg !== c.seg);
    expect(carried).toBeDefined();
  });

  it("places a crossing once where its street is split at a node inside it, or drawn twice (P6)", () => {
    const north: Array<[number, number]> = [
      [0, 1],
      [0, 200],
    ];
    const south: Array<[number, number]> = [
      [0, -200],
      [0, 1],
    ];
    const graph = new RoadGraph([line(south, 8), line(north, 8), line(south, 8)], frame);
    const { crossings } = placeLevelCrossings(graph, frame, [row("node/10", 0, [-2, 2])]);
    expect(crossings).toHaveLength(1);
    expect(crossings[0].tracks).toHaveLength(2);
    // A divided road's two carriageways 8 m apart keep a crossing each.
    const divided = new RoadGraph(
      [
        line(
          [
            [-4, -200],
            [-4, 200],
          ],
          6,
          1,
        ),
        line(
          [
            [4, 200],
            [4, -200],
          ],
          6,
          1,
        ),
      ],
      frame,
    );
    expect(placeLevelCrossings(divided, frame, [row("node/11", 0, [0])]).crossings).toHaveLength(2);
  });

  it("makes one crossing of two rows whose barriers overlap on one street", () => {
    const graph = street();
    const { crossings } = placeLevelCrossings(graph, frame, [
      row("node/8", 0, [-2]),
      row("node/9", 0.5, [2]),
    ]);
    expect(crossings).toHaveLength(1);
    expect(crossings[0].id).toBe("node/8");
    expect(crossings[0].tracks).toHaveLength(2);
  });

  it("reads tracks=2 as two tracks 4 m apart, and 第4種 with no gear", () => {
    const graph = street();
    const r = row("node/6", 0, [0], { barrier: "no", light: false });
    r.tracks[0].count = 2;
    const [c] = placeLevelCrossings(graph, frame, [r]).crossings;
    expect(c.tracks).toHaveLength(2);
    expect(c.tracks[1].s - c.tracks[0].s).toBeCloseTo(4, 1);
    expect(c.kind).toBe(4);
    expect(c.gear).toEqual({ hasArms: false, hasAlarm: false });
  });
});

/** The approach northbound before crossing `c` (as trafficControl.ts buildRailCrossings makes it). */
function approachOf(graph: RoadGraph, c: PlacedCrossing): Approach {
  const st = c.stops.find((s) => s.dir === 1) as PlacedCrossing["stops"][number];
  const along = st.dir === 1 ? st.at : st.seg.length - st.at;
  const { pos, dir } = graph.sample(st.seg, along);
  const travel = dir.clone().multiplyScalar(st.dir);
  const left = new Vector3(travel.z, 0, -travel.x);
  return {
    id: 1,
    seg: st.seg,
    dir: st.dir,
    at: st.at,
    kind: "rail",
    site: "rail",
    rail: c,
    controller: null,
    axis: 0,
    group: "a",
    node: c.centre.clone(),
    exitM: 30,
    toNodeM: 5,
    head: null,
    headBase: null,
    a: pos.clone().addScaledVector(left, 5),
    b: pos.clone().addScaledVector(left, -5),
    travel,
  };
}

/** Drive north along x −2 through the crossing as main.ts's law steps do (200 ms each). */
function drive(
  graph: RoadGraph,
  ap: Approach,
  steps: Array<{ y: number; kmh: number; others?: RuleVehicle[] }>,
): RuleEvent[] {
  const crossedLine = (p: Vector3, q: Vector3) => {
    const side = (v: Vector3) => (v.x - ap.a.x) * ap.travel.x + (v.z - ap.a.z) * ap.travel.z;
    return side(p) < 0 && side(q) >= 0;
  };
  const control = { crossed: (p: Vector3, q: Vector3) => (crossedLine(p, q) ? [ap] : []) };
  const rule = new RailCrossingRule(control as unknown as Pick<TrafficControl, "crossed">);
  const out: RuleEvent[] = [];
  let prev: Vector3 | null = null;
  let now = 10_000;
  for (const s of steps) {
    const car = at(-2, s.y);
    const ctx = {
      now,
      clock: gameClock(2026, 10, 1, 600),
      kmh: s.kmh,
      car,
      forward: ap.travel.clone(),
      prev,
      jumped: prev === null,
      onDeck: false,
      graph,
      applied: null,
      road: null,
      align: 1,
      limit: 30,
      limitKind: "statutory",
      isTurning: false,
      route: null,
      routeAt: 0,
      others: s.others ?? [],
      walkers: [],
      onPavement: false,
      hornAt: -Infinity,
    } satisfies RuleContext;
    rule.step(ctx, out);
    prev = car;
    now += 200;
  }
  return out;
}

const kinds = (events: RuleEvent[]) =>
  events.map((e) => (e.type === "violation" ? e.violation.kind : `praise:${e.what}`));

/** Steps north from y0 to y1 at `kmh`, with a stop of `stopSteps` at `stopAt` if given. */
function north(y0: number, y1: number, kmh: number, stopAt?: number, stopSteps = 0) {
  const out: Array<{ y: number; kmh: number }> = [];
  const stride = (kmh / 3.6) * 0.2;
  let hasStopped = false;
  for (let y = y0; y <= y1; y += stride) {
    if (stopAt !== undefined && !hasStopped && y >= stopAt) {
      hasStopped = true;
      for (let i = 0; i < stopSteps; i++) out.push({ y, kmh: 0 });
    }
    out.push({ y, kmh });
  }
  return out;
}

describe("踏切 (道路交通法第33条・第50条第2項)", () => {
  const setup = () => {
    const graph = street();
    const [c] = placeLevelCrossings(graph, frame, [row("node/1", 0, [-2, 2])]).crossings;
    const ap = approachOf(graph, c);
    const lineY = -(c.s - c.barrierLo + CROSSING_LAYOUT.value.stopBeforeBarrier);
    return { graph, c, ap, lineY };
  };

  it("praises the stop before the line and books nothing (第1項)", () => {
    const { graph, ap, lineY } = setup();
    forceCrossingPhase("open");
    expect(kinds(drive(graph, ap, north(-60, 20, 20, lineY - 2, 10)))).toEqual(["praise:fullStop"]);
  });

  it("books 踏切不停止等 driving over without a stop (第1項)", () => {
    const { graph, ap } = setup();
    forceCrossingPhase("open");
    expect(kinds(drive(graph, ap, north(-60, 20, 20)))).toEqual(["railStop"]);
  });

  it("books 遮断踏切立入り going in while the alarm sounds or the arms are down, stop or not (第2項)", () => {
    const { graph, ap, lineY } = setup();
    for (const phase of ["alarm", "closing", "closed"] as const) {
      forceCrossingPhase(phase);
      expect(kinds(drive(graph, ap, north(-60, 20, 20, lineY - 2, 10))), phase).toEqual(["railBarred"]);
    }
  });

  it("books no 第2項 while the arms rise with the alarm stopped, only the stop of 第1項", () => {
    const { graph, ap } = setup();
    forceCrossingPhase("opening");
    expect(kinds(drive(graph, ap, north(-60, 20, 20)))).toEqual(["railStop"]);
  });

  it("books 交差点等進入禁止違反 going on with a car standing just beyond (第50条第2項)", () => {
    const { graph, ap, lineY, c } = setup();
    forceCrossingPhase("open");
    const beyond = at(-2, c.barrierHi - c.s + 2);
    const standing: RuleVehicle = { key: {}, position: beyond, forward: ap.travel, speed: 0, kind: null };
    const steps = north(-60, 20, 20, lineY - 2, 10).map((s) => ({ ...s, others: [standing] }));
    expect(kinds(drive(graph, ap, steps))).toEqual(["praise:fullStop", "railNoRoom"]);
    // A car moving on there leaves room.
    const moving = { ...standing, speed: 8 };
    const steps2 = north(-60, 20, 20, lineY - 2, 10).map((s) => ({ ...s, others: [moving] }));
    expect(kinds(drive(graph, ap, steps2))).toEqual(["praise:fullStop"]);
  });

  it("finds the room beyond blocked only in the lane and within a car's length", () => {
    const { c, ap } = setup();
    const halfSpan = (c.barrierHi - c.barrierLo) / 2;
    const exit = c.centre.clone().addScaledVector(ap.travel, halfSpan);
    const left = new Vector3(ap.travel.z, 0, -ap.travel.x);
    const standingAt = (along: number, across: number) => [
      { position: exit.clone().addScaledVector(ap.travel, along).addScaledVector(left, across), speed: 0 },
    ];
    expect(isRoomBeyondBlocked(c, ap.travel, 4.5, standingAt(3, 0))).toBe(true);
    expect(isRoomBeyondBlocked(c, ap.travel, 4.5, standingAt(10, 0))).toBe(false);
    expect(isRoomBeyondBlocked(c, ap.travel, 4.5, standingAt(3, 2))).toBe(true);
    // On the other side of the centre line: the oncoming traffic's.
    expect(isRoomBeyondBlocked(c, ap.travel, 4.5, standingAt(3, -2))).toBe(false);
  });
});
