// The single-file streets (#194, tests/trafficSingleFile.test.ts) with the cars outside the traffic: the
// player's car, by hand and under the autopilot. Before 2026-12 the traffic did not count it: a traffic
// car drove into a 4.3 m two-way street against it, and the two stood face to face for good (西新宿).
import RAPIER from "@dimforge/rapier3d-compat";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { Group, Scene, Vector3 } from "../src/gpu";
import { AutoDriver, type DriveWorld } from "../src/game/autoDriver";
import type { DriveObstacle } from "../src/game/autoTraffic";
import { LocalFrame } from "../src/geo/frame";
import { steerLimit, WHEELBASE } from "../src/physics/vehicle";
import { carriagewayWidth } from "../src/world/laneChange";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import {
  guestEntry,
  isSingleFile,
  singleFileRuns,
  waitLine,
  type SingleFileGuest,
} from "../src/world/singleFile";
import { TrafficAI } from "../src/world/traffic-ai";
import type { TrafficControl } from "../src/world/trafficControl";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
beforeAll(() => RAPIER.init());

const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
type XY = [number, number];
const line = (pts: XY[], oneway: 0 | 1, width: number): RoadLine => ({
  coords: pts.flatMap(([x, y]) => [139.76 + x * LON, 35.68 + y * LAT]),
  width,
  kind: "local",
  oneway,
});
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const EAST = Math.PI / 2;
const NARROW = 100;

/**
 * A 4.3 m two-way street of 100 m from x 0 to x 100; one-way 9 m roads into either end (from the west,
 * from the east) and 9 m two-way roads out of either end (south from the west end, north from the east).
 */
const streets = (): RoadLine[] => [
  line(
    [
      [-150, 0],
      [0, 0],
    ],
    1,
    9,
  ),
  line(
    [
      [NARROW + 150, 0],
      [NARROW, 0],
    ],
    1,
    9,
  ),
  line(
    [
      [0, 0],
      [NARROW, 0],
    ],
    0,
    4.3,
  ),
  line(
    [
      [NARROW, 0],
      [NARROW, 200],
    ],
    0,
    9,
  ),
  line(
    [
      [0, 0],
      [0, -200],
    ],
    0,
    9,
  ),
];

type Car = {
  id: number;
  seg: Segment;
  s: number;
  dir: 1 | -1;
  speed: number;
  yaw: number;
  stuck: boolean;
  backing: object | null;
  object: Group;
};
type Inside = { cars: Car[]; isOpposed?: () => boolean };

const DT = 1 / 60;
const FOCUS = at(NARROW / 2, 0);

function town() {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const graph = new RoadGraph(streets(), frame);
  for (const seg of graph.segments) seg.limit = 40;
  const ai = new TrafficAI(new Scene(), world, () => 0, null);
  // All in view: no car of the traffic's own appears, only the placed ones, and none leaves.
  ai.isSeen = () => true;
  ai.setGraph(graph, false);
  const [westIn, eastIn, narrow] = graph.segments;
  /** One frame of the traffic with the player's car where it is. */
  const step = (guest: SingleFileGuest | null) => {
    ai.singleFileGuests = guest ? [guest] : [];
    const far = new Vector3(5000, 0, 5000);
    ai.update(DT, FOCUS, guest?.position ?? far, guest?.forward ?? new Vector3(0, 0, 1), guest?.speed ?? 0);
  };
  /** A traffic car `m` short of the end of a road into the street, at 30 km/h. */
  const place = (seg: Segment, m: number, guest: SingleFileGuest | null = null) => {
    ai.placeCar(seg, seg.length - m, 30 / 3.6);
    step(guest);
    return inside.cars.at(-1)!;
  };
  const inside = ai as unknown as Inside;
  return { world, graph, ai, inside, westIn, eastIn, narrow, step, place };
}

/** Out on the road beyond the street: the 9 m two-way roads. */
const isThrough = (seg: Segment) => seg.line.width === 9 && seg.line.oneway === 0;
/** The distance between two bodies 1.84 m wide and 4.3 m long, by their middle lines (≤ 0: they touch). */
function bodyGap(a: { p: Vector3; yaw: number }, b: { p: Vector3; yaw: number }): number {
  let least = Infinity;
  for (let i = -1.23; i <= 1.24; i += 0.41)
    for (let j = -1.23; j <= 1.24; j += 0.41) {
      const x = a.p.x + Math.sin(a.yaw) * i - b.p.x - Math.sin(b.yaw) * j;
      const z = a.p.z + Math.cos(a.yaw) * i - b.p.z - Math.cos(b.yaw) * j;
      least = Math.min(least, Math.hypot(x, z));
    }
  return least - 1.84;
}

/** The player's car driven east along the street's middle by hand, `speedAt` m/s at each moment. */
function byHand(startX: number) {
  let x = startX;
  const guest: SingleFileGuest = {
    position: at(x, -0.9),
    forward: new Vector3(1, 0, 0),
    speed: 0,
    user: null,
  };
  return {
    guest,
    get x() {
      return x;
    },
    drive(v: number) {
      x += v * DT;
      guest.position.copy(at(x, -0.9));
      guest.speed = v;
    },
  };
}

describe("where a car outside the traffic counts in a single-file street (guestEntry)", () => {
  const graph = new RoadGraph(streets(), frame);
  const runs = singleFileRuns(graph);
  const run = runs.get(graph.segments.find(isSingleFile)!)!;
  const headingAt = (x: number, y: number, yaw: number, speed: number) => {
    const forward = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const k = guestEntry(runs, graph, { position: at(x, y), forward, speed });
    return k ? [k.run === run, k.heading] : null;
  };
  const toEast = headingAt(50, 0, EAST, 0)![1] as number;

  it("in it: by the way it faces, moving or not", () => {
    expect(headingAt(50, 0, EAST, 0)).toEqual([true, toEast]);
    expect(headingAt(50, 0, -EAST, 0)).toEqual([true, 1 - toEast]);
  });

  it("before its mouth: once lined up with it and too near or too fast to be counted on to stop", () => {
    expect(headingAt(-4, 0, EAST, 5)).toEqual([true, toEast]);
    expect(headingAt(-15, 0, EAST, 9)).toEqual([true, toEast]);
    expect(headingAt(-40, 0, EAST, 9)).toBeNull();
    expect(headingAt(-4, 0, EAST, 0)).toBeNull();
    expect(headingAt(-4, 0, 0, 5)).toBeNull();
  });

  it("on another road, driving away or past: not", () => {
    expect(headingAt(100, 30, Math.PI, 8)).toBeNull();
    expect(headingAt(-4, 0, -EAST, 5)).toBeNull();
  });
});

// A 40 m road north with a 4.3 m street off it to the west at y 0 and another at y `apart`.
const avenue = (apart: number) => {
  const lines: Array<[XY[], number]> = [
    [
      [
        [0, -200],
        [0, 0],
      ],
      40,
    ],
    [
      [
        [0, 0],
        [0, apart],
      ],
      40,
    ],
    [
      [
        [0, apart],
        [0, apart + 200],
      ],
      40,
    ],
    [
      [
        [0, 0],
        [-100, 0],
      ],
      4.3,
    ],
    [
      [
        [0, apart],
        [-100, apart],
      ],
      4.3,
    ],
  ];
  return new RoadGraph(
    lines.map(([pts, width]) => line(pts, 0, width)),
    frame,
  );
};
const lineShortOf = (graph: RoadGraph, from: number, way: number[], mouth: number) => {
  const seg = (i: number) => graph.segments[i];
  const steps = way.map((i) => ({ seg: seg(i), dir: 1 as const }));
  const toMouth = steps.slice(0, mouth).reduce((m, s) => m + s.seg.length, seg(from).length);
  return toMouth - waitLine(graph, seg(from), seg(from).length, steps, mouth, 5.5);
};

describe("where a car stands to wait at a mouth (waitLine)", () => {
  it("turning in off a road that goes on past the mouth: clear of the mouth, not half that road short of it", () => {
    expect(lineShortOf(avenue(60), 0, [3], 0)).toBeCloseTo(2.15 + 2.5, 1);
  });

  it("with its body in no other mouth before that one: short of it too when they lie close", () => {
    expect(lineShortOf(avenue(60), 0, [1, 4], 1)).toBeCloseTo(4.65, 1);
    // 10.6 m apart (西新宿): the line 4.65 m short would leave the car's rear before the first mouth.
    expect(lineShortOf(avenue(10.6), 0, [1, 4], 1)).toBeCloseTo(10.6 + 2.15, 1);
  });

  it("straight on across a wide road: short of all of it", () => {
    const graph = new RoadGraph(
      [
        line(
          [
            [-100, 0],
            [0, 0],
          ],
          0,
          4.3,
        ),
        line(
          [
            [0, 0],
            [100, 0],
          ],
          0,
          4.3,
        ),
        line(
          [
            [0, -100],
            [0, 0],
          ],
          0,
          16,
        ),
        line(
          [
            [0, 0],
            [0, 100],
          ],
          0,
          16,
        ),
      ],
      frame,
    );
    const half = carriagewayWidth(graph.segments[2]) / 2;
    expect(half).toBeGreaterThan(3);
    expect(lineShortOf(graph, 0, [1], 0)).toBeCloseTo(half, 1);
  });
});

describe("the traffic and the player's car driven by hand (4.3 m two-way)", () => {
  for (const [playerX, trafficM] of [
    [5, 40],
    [30, 30],
    [-3, 25],
  ] as XY[])
    it(`the player's car at x ${playerX} goes in first: the traffic car ${trafficM} m short of the other end waits there, then goes`, () => {
      const t = town();
      try {
        const player = byHand(playerX);
        player.drive(4);
        const car = t.place(t.eastIn, trafficM, player.guest);
        let isMet = false;
        let isOut = false;
        for (let i = 0; i < 60 * 60; i++) {
          // 4 m/s through and away to the north, off the street from x 100.
          const isOff = player.x > NARROW + 3;
          if (!isOff) player.drive(4);
          t.step(isOff ? null : player.guest);
          isMet ||= !isOff && car.seg === t.narrow;
          isOut ||= isThrough(car.seg);
        }
        expect(isMet).toBe(false);
        expect(isOut).toBe(true);
      } finally {
        t.world.free();
      }
    });

  for (const isFollowed of [false, true])
    it(`met inside all the same, and the player's car standing: the traffic car backs out the way it came${isFollowed ? ", the car that came up behind it making room," : ""} and goes once the street is clear`, () => {
      const t = town();
      try {
        const car = t.place(t.eastIn, 30);
        while (car.object.position.x > at(60, 0).x) t.step(null);
        const player = byHand(25);
        let stoodS = 0;
        let least = Infinity;
        let outAt: number | null = null;
        let isOut = false;
        let follower: Car | null = null;
        for (let i = 0; i < 60 * 150 && !isOut; i++) {
          const pose = { p: player.guest.position, yaw: EAST };
          // Turned out of the street's end (by hand there is no more to it here).
          const isOff = player.x > NARROW - 2;
          // The player drives on only while there are 8 m before the car, at a walking pace after it.
          const ahead = car.object.position.x - player.guest.position.x;
          const isFree = car.seg !== t.narrow || ahead > 8;
          if (!isOff) player.drive(isFree ? 2.5 : 0);
          if (!isOff && !isFree) stoodS += DT;
          // Another comes up to the mouth while the first is on its way back to it, and waits there.
          const isFollowerDue = isFollowed && !follower && car.backing !== null;
          if (isFollowerDue) follower = t.place(t.eastIn, 40, player.guest);
          t.step(isOff ? null : player.guest);
          if (!isOff) least = Math.min(least, bodyGap(pose, { p: car.object.position, yaw: car.yaw }));
          if (outAt === null && isOff) outAt = i * DT;
          isOut = isThrough(car.seg);
        }
        expect(outAt).not.toBeNull();
        expect(outAt!).toBeLessThan(100);
        expect(stoodS).toBeLessThan(65);
        expect(least).toBeGreaterThan(0.3);
        expect(isOut).toBe(true);
      } finally {
        t.world.free();
      }
    });
});

/** The traffic car from the east and the player's car head on in the street's east half, the car backing out and at x `toX`. */
function backingOut(toX: number) {
  const t = town();
  const car = t.place(t.eastIn, 30);
  while (car.object.position.x > at(85, 0).x) t.step(null);
  const player = byHand(55);
  for (let i = 0; i < 60 * 60 && !(car.backing && car.object.position.x > at(toX, 0).x); i++) {
    const isFree = car.object.position.x - player.guest.position.x > 8;
    player.drive(isFree && !car.backing ? 2.5 : 0);
    t.step(player.guest);
  }
  expect(car.backing).not.toBeNull();
  return { ...t, car, player };
}

describe("a car backing out", () => {
  it("pushed on its way: gives it up and goes on by roads that join the one it is on", () => {
    // Before: the route chosen in the street stayed, and from the end of the road it had backed to the
    // car went on into one that does not join it.
    const t = backingOut(NARROW + 2);
    try {
      const { car, graph } = t;
      const { mass } = car as unknown as { mass: { shoved: boolean; vx: number } };
      Object.assign(mass, { shoved: true, vx: 3 });
      t.step(t.player.guest);
      expect(car.backing).toBeNull();
      let before = car.seg;
      for (let i = 0; i < 60 * 40; i++) {
        t.step(null);
        const isJoined =
          car.seg === before ||
          [before.from, before.to].some((n) => graph.nodes.get(n)?.includes(car.seg.id));
        expect(isJoined).toBe(true);
        before = car.seg;
      }
      expect(isThrough(car.seg)).toBe(true);
    } finally {
      t.world.free();
    }
  });

  it("brushed by the car it backs away from: goes on, and is clear of it", () => {
    // Before: it stopped for the push, and the next push of the two touching bodies stopped it again.
    const t = backingOut(80);
    try {
      const { car, player } = t;
      const { mass } = car as unknown as { mass: { shoved: boolean; vx: number } };
      const from = car.object.position.x;
      for (let i = 0; i < 60 * 4; i++) {
        mass.vx += 0.1;
        mass.shoved = true;
        t.step(player.guest);
      }
      expect(car.object.position.x - from).toBeGreaterThan(4);
    } finally {
      t.world.free();
    }
  });

  it("lets the player's car, a taxi or a patrol coming along the road behind it go by first", () => {
    const t = backingOut(NARROW - 4);
    try {
      const { car, player } = t;
      const xNow = () => car.object.position.x;
      const user = { claims: [], wants: [], mouthWait: null };
      const patrol: SingleFileGuest = {
        position: at(NARROW + 40, 0),
        forward: new Vector3(-1, 0, 0),
        speed: 8,
        user,
      };
      const stepWith = (guests: SingleFileGuest[]) => {
        t.ai.singleFileGuests = guests;
        t.ai.update(DT, FOCUS, player.guest.position, player.guest.forward, 0);
      };
      const from = xNow();
      for (let i = 0; i < 30; i++) stepWith([player.guest, patrol]);
      expect(Math.abs(xNow() - from)).toBeLessThan(0.05);
      for (let i = 0; i < 90; i++) stepWith([player.guest]);
      expect(xNow() - from).toBeGreaterThan(0.8);
    } finally {
      t.world.free();
    }
  });

  it("stands still while the car it made way for goes by beside it", () => {
    const t = backingOut(NARROW - 20);
    try {
      const { car, player } = t;
      const beside = car.object.position.clone().add(new Vector3(-1, 0, 2.1));
      const by: SingleFileGuest = { ...player.guest, position: beside, speed: 4 };
      const from = car.object.position.x;
      for (let i = 0; i < 60; i++) t.step(by);
      expect(Math.abs(car.object.position.x - from)).toBeLessThan(0.05);
    } finally {
      t.world.free();
    }
  });

  it("stops for the player's car left standing behind it, nobody in it, and for the people the game names", () => {
    const t = backingOut(NARROW - 25);
    try {
      const { car, player, ai } = t;
      const behind = car.object.position.clone().add(new Vector3(4.6, 0, 0));
      const stepWith = (own: Vector3, people: Vector3[]) => {
        ai.singleFileGuests = [{ ...player.guest, user: { claims: [], wants: [], mouthWait: null } }];
        ai.people = () => people;
        ai.update(DT, FOCUS, own, new Vector3(0, 0, 1), 0);
      };
      const far = new Vector3(5000, 0, 5000);
      const movedOver = (own: Vector3, people: Vector3[]) => {
        const from = car.object.position.x;
        for (let i = 0; i < 120; i++) stepWith(own, people);
        return car.object.position.x - from;
      };
      expect(movedOver(behind, [])).toBeLessThan(0.1);
      expect(movedOver(far, [car.object.position.clone().add(new Vector3(2.6, 0, 0))])).toBeLessThan(0.1);
      expect(movedOver(far, [])).toBeGreaterThan(0.8);
    } finally {
      t.world.free();
    }
  });
});

describe("a traffic car and a self-driving one side by side, turning into one street from two", () => {
  it("each held by the other: the traffic car backs off a little and lets it go first", () => {
    const t = town();
    try {
      const car = t.place(t.eastIn, 30);
      while (car.object.position.x > at(70, 0).x) t.step(null);
      const user = { claims: [], wants: [], mouthWait: null };
      // The car stops behind it; then it is there as if come in from the side: 20° off the car's way.
      const yaw = -EAST + 0.35;
      const guest: SingleFileGuest = {
        position: car.object.position.clone().add(new Vector3(-25, 0, 0)),
        forward: new Vector3(Math.sin(yaw), 0, Math.cos(yaw)),
        speed: 0,
        user,
      };
      for (let i = 0; i < 60 * 10; i++) t.step(guest);
      guest.position.copy(car.object.position).add(new Vector3(-2.4, 0, 2));
      let farthest = 0;
      for (let i = 0; i < 60 * 14; i++) {
        t.step(guest);
        farthest = Math.max(farthest, car.object.position.distanceTo(guest.position));
      }
      expect(farthest).toBeGreaterThan(7);
      expect(car.seg).toBe(t.narrow);
    } finally {
      t.world.free();
    }
  });
});

describe("a traffic car the player's car has come to rest against", () => {
  it("stands out the blow, then drives on once its way is clear, for all that the two still press on each other", () => {
    // Before: every push of the two resting bodies began the time to stand anew, for good (西新宿).
    const t = town();
    try {
      const player = byHand(55);
      const car = t.place(t.eastIn, 30, player.guest);
      for (let i = 0; i < 60 * 12; i++) t.step(player.guest);
      const { mass } = car as unknown as {
        mass: { shoved: boolean; vx: number; impactStep: number; impact: { dvOther: number } };
      };
      Object.assign(mass, { shoved: true, vx: 0.8, impactStep: 7 });
      mass.impact.dvOther = 0.8;
      const pushOn = (seconds: number) => {
        const from = car.object.position.x;
        for (let i = 0; i < 60 * seconds; i++) {
          t.step(null);
          const isAtRest = Math.abs(car.speed) < 0.3;
          if (isAtRest) Object.assign(mass, { shoved: true, vx: mass.vx + 0.02 });
        }
        return from - car.object.position.x;
      };
      expect(Math.abs(pushOn(2))).toBeLessThan(0.3);
      expect(pushOn(10)).toBeGreaterThan(20);
    } finally {
      t.world.free();
    }
  });
});

describe("a car that has closed up behind a self-driving one working its way off a wall", () => {
  it("backs off to give it room, and stays off while it is at it; behind one that drives by hand it waits", () => {
    // Before: the self-driving car waited for the one behind to be gone, and that one for it (西新宿).
    const goneBack = (user: SingleFileGuest["user"]) => {
      const t = town();
      try {
        const car = t.place(t.eastIn, 30);
        const guest: SingleFileGuest = {
          position: at(60, 0.9),
          forward: new Vector3(-1, 0, 0),
          speed: 0,
          user,
        };
        // Up to it, 4 s, 5 m back; then for 8 s more.
        for (let i = 0; i < 60 * 20; i++) t.step(guest);
        expect(car.seg).toBe(t.narrow);
        for (let i = 0; i < 60 * 8; i++) t.step(guest);
        return car.object.position.x - guest.position.x;
      } finally {
        t.world.free();
      }
    };
    expect(goneBack({ claims: [], wants: [], mouthWait: null, isWorkingFree: true })).toBeGreaterThan(11);
    expect(goneBack(null)).toBeLessThan(8);
  });
});

describe("backing off from a car met where two such streets join, in neither's way on", () => {
  it("goes back 5 m and more even when clear of the junction already", () => {
    // Before: 0 m, then forward again, and the other never got to turn off (西新宿).
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const lines = [
        line(
          [
            [0, -160],
            [0, -60],
          ],
          1,
          9,
        ),
        line(
          [
            [0, -60],
            [0, 0],
          ],
          0,
          4.3,
        ),
        line(
          [
            [0, 0],
            [120, 0],
          ],
          0,
          4.3,
        ),
        line(
          [
            [0, 0],
            [-120, 0],
          ],
          0,
          4.3,
        ),
      ];
      const graph = new RoadGraph(lines, frame);
      const ai = new TrafficAI(new Scene(), world, () => 0, null);
      ai.isSeen = () => true;
      ai.setGraph(graph, false);
      const [feeder, south, east] = graph.segments;
      const step = () => ai.update(DT, at(0, 0), at(3000, 3000), new Vector3(0, 0, 1), 0);
      ai.placeCar(feeder, feeder.length - 10, 5);
      step();
      const inside = ai as unknown as Inside & {
        planBackOff(
          graph: RoadGraph,
          c: Car,
          leave: ReadonlySet<unknown>,
          met: null,
        ): { metres: number } | null;
      };
      const [car] = inside.cars;
      for (let i = 0; i < 60 * 60 && !(car.seg === south && car.s > south.length - 6); i++) step();
      expect(car.seg).toBe(south);
      const plan = inside.planBackOff(graph, car, new Set([singleFileRuns(graph).get(east)]), null);
      expect(plan!.metres).toBeGreaterThan(4.5);
    } finally {
      world.free();
    }
  });
});

describe("two traffic cars met head on in it all the same", () => {
  it("one backs out and lets the other by, in view, and both get through", () => {
    const t = town();
    try {
      // Both let in: nobody counts as coming the other way until they stand head on.
      t.inside.isOpposed = () => false;
      // Slow enough for both to stop short of each other (each looks for a car that stands).
      for (const seg of t.graph.segments) seg.limit = 20;
      const a = t.place(t.westIn, 20);
      const b = t.place(t.eastIn, 30);
      for (let i = 0; i < 60 * 20; i++) t.step(null);
      expect([a.seg, b.seg]).toEqual([t.narrow, t.narrow]);
      expect(a.speed + b.speed).toBeLessThan(0.1);
      delete t.inside.isOpposed;
      const gapNow = () =>
        bodyGap({ p: a.object.position, yaw: a.yaw }, { p: b.object.position, yaw: b.yaw });
      let least = gapNow();
      const out = { a: false, b: false };
      const backed = new Set<Car>();
      for (let i = 0; i < 60 * 120; i++) {
        t.step(null);
        for (const c of [a, b]) if (c.backing) backed.add(c);
        least = Math.min(least, gapNow());
        out.a ||= isThrough(a.seg);
        out.b ||= isThrough(b.seg);
      }
      expect(backed.size).toBe(1);
      expect(out).toEqual({ a: true, b: true });
      expect(least).toBeGreaterThan(0.3);
      expect(a.stuck || b.stuck).toBe(false);
    } finally {
      t.world.free();
    }
  });
});

describe("a traffic car and the self-driving car across its way at a crossroads of such streets", () => {
  it("each held by the other: the traffic car backs off the junction, stands while the other goes by, then goes on", () => {
    const arm = (x: number, y: number) =>
      line(
        [
          [0, 0],
          [x, y],
        ],
        0,
        4.3,
      );
    // A one-way 9 m road up into the south arm, for the traffic car to come in by.
    const feeder = line(
      [
        [0, -160],
        [0, -60],
      ],
      1,
      9,
    );
    const lines = [arm(0, -60), arm(100, 0), arm(0, 100), arm(-100, 0), feeder];
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const graph = new RoadGraph(lines, frame);
      for (const seg of graph.segments) seg.limit = 20;
      const ai = new TrafficAI(new Scene(), world, () => 0, null);
      ai.isSeen = () => true;
      ai.setGraph(graph, false);
      // The self-driving car stands 1 m short of the node's middle, on its way west to east.
      const user = { claims: [], wants: [], mouthWait: null };
      const guest: SingleFileGuest = { position: at(-1, 0.9), forward: new Vector3(1, 0, 0), speed: 0, user };
      let isGone = false;
      const step = () => {
        const p = isGone ? new Vector3(5000, 0, 5000) : guest.position;
        ai.singleFileGuests = isGone ? [] : [guest];
        ai.update(DT, at(0, 0), p, guest.forward, guest.speed);
      };
      const [south, , , , into] = graph.segments;
      ai.placeCar(into, into.length - 20, 5);
      step();
      const car = (ai as unknown as Inside).cars[0];
      let nearest = Infinity;
      let isBacked = false;
      for (let i = 0; i < 60 * 40 && !(isBacked && !car.backing); i++) {
        step();
        isBacked ||= car.backing !== null;
        if (!isBacked) nearest = car.object.position.distanceTo(at(0, 0));
      }
      const stoodAt = car.object.position.distanceTo(at(0, 0));
      expect(isBacked).toBe(true);
      expect(stoodAt).toBeGreaterThan(Math.max(nearest - 0.5, 2.15 + 2.25));
      expect(car.seg).toBe(south);
      isGone = true;
      for (let i = 0; i < 60 * 25; i++) step();
      expect(car.seg).not.toBe(south);
    } finally {
      world.free();
    }
  });
});

/** The autopilot from `x` on the road in from the west to the north road beyond, with one traffic car. */
function drive(x: number, trafficM: number, seconds = 75) {
  const t = town();
  try {
    const driver = new AutoDriver();
    const pos = at(x, 0);
    let yaw = EAST;
    let v = 0;
    let steer = 0;
    driver.place(pos, yaw);
    const control = { nextStop: () => null, state: () => "green" } as unknown as TrafficControl;
    const worldNow = (): DriveWorld => {
      const vehicles: DriveObstacle[] = [];
      t.ai.forEachCar((o, speed, _kind, halfWidth) =>
        vehicles.push({
          position: o.position,
          kind: "vehicle",
          speed,
          heading: o.rotation.y,
          halfLength: 2.25,
          halfWidth,
          key: o,
        }),
      );
      const clock = gameClock(2026, 10, 1, 600);
      const singleFile = t.ai.singleFileBook;
      return { graph: t.graph, control, turnRules: [], clock, obstacles: [], vehicles, singleFile };
    };
    const guest = (): SingleFileGuest => ({
      position: pos,
      forward: new Vector3(Math.sin(yaw), 0, Math.cos(yaw)),
      speed: v,
      user: driver.singleFile,
    });
    expect(driver.plan(worldNow(), at(NARROW - 2, 120))).toBe(true);
    const car = t.place(t.eastIn, trafficM, guest());
    const r = {
      metS: 0,
      isDone: false,
      isCarOut: false,
      least: Infinity,
      waitedS: 0,
      gaveUp: null as unknown,
    };
    for (let i = 0; i < 60 * seconds && !(r.isDone && r.isCarOut); i++) {
      t.step(guest());
      const out = driver.update(DT, worldNow(), { position: pos, yaw, speed: v });
      r.isDone ||= out.done;
      r.gaveUp ??= out.gaveUp;
      const { input } = out;
      steer += (input.steer * steerLimit(v) - steer) * Math.min(1, DT * 8);
      v = Math.max(0, v + (input.throttle * 4.16 - 0.12 * v - input.brake * 7) * DT);
      yaw += ((v * Math.tan(steer)) / WHEELBASE) * DT;
      pos.x += Math.sin(yaw) * v * DT;
      pos.z += Math.cos(yaw) * v * DT;
      const isIn = pos.x > at(2, 0).x && pos.x < at(NARROW - 5, 0).x && Math.abs(pos.z - at(0, 0).z) < 3;
      if (isIn && car.seg === t.narrow) r.metS += DT;
      if (driver.singleFile.mouthWait) r.waitedS += DT;
      r.isCarOut ||= isThrough(car.seg);
      r.least = Math.min(r.least, bodyGap({ p: pos, yaw }, { p: car.object.position, yaw: car.yaw }));
    }
    return r;
  } finally {
    t.world.free();
  }
}

describe("the autopilot at a single-file street (4.3 m two-way)", () => {
  it("a traffic car in the street first: it waits at the mouth, then drives through and arrives", () => {
    const r = drive(-70, 5);
    expect(r.metS, JSON.stringify(r)).toBe(0);
    expect(r.waitedS).toBeGreaterThan(1);
    expect(r).toMatchObject({ isDone: true, isCarOut: true, gaveUp: null });
    expect(r.least).toBeGreaterThan(0.3);
  });

  it("first at the street itself: the traffic car waits for it at the other mouth", () => {
    const r = drive(-25, 95);
    expect(r.metS, JSON.stringify(r)).toBe(0);
    expect(r).toMatchObject({ isDone: true, isCarOut: true, gaveUp: null });
    expect(r.least).toBeGreaterThan(0.3);
  });

  for (const [x, m] of [
    [-40, 40],
    [-50, 30],
    [-30, 60],
    [-20, 20],
  ] as XY[])
    it(`it ${-x} m and the traffic car ${m} m short of the two ends: never in it against each other, both through`, () => {
      const r = drive(x, m);
      expect(r.metS, JSON.stringify(r)).toBe(0);
      expect(r).toMatchObject({ isDone: true, isCarOut: true, gaveUp: null });
    });
});
