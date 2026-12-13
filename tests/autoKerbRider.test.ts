import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Vector3 } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";

// The real physics car, without its glTF body (loaded by the browser): wheels and lamps only.
vi.mock("../src/game/carModel", () => ({
  WHEEL_RADIUS: 0.36,
  createCarModel: () => {
    const wheels = [0, 1, 2, 3].map(() => new Group().add(new Group()));
    return { root: new Group(), wheels, headlights: [], setLights: () => {} };
  },
}));

import { AutoDriver, type DriveObstacle, type DriveWorld } from "../src/game/autoDriver";
import { halfLengthOf } from "../src/game/autoTraffic";
import { isSidePassOffence, RIDER_HALF_WIDTH } from "../src/game/kerbPass";
import { SidePassWatch, type SidePassCrossing } from "../src/game/sidePassing";
import { CAR_HALF } from "../src/physics/carBody";
import { LocalFrame } from "../src/geo/frame";
import { Vehicle } from "../src/physics/vehicle";
import { carriagewayWidth } from "../src/world/laneChange";
import { RoadGraph, type RoadLine, type Segment } from "../src/world/roads";
import { gameClock } from "../src/world/ruleTime";
import type { TrafficControl } from "../src/world/trafficControl";

/**
 * 自動運転が左端の自転車を車線の中で抜く（設計 §3.7、PR A1）: 本物の物理の車（Rapier）を 60 Hz で
 * 動かし、AutoDriver が毎秒 30 回見る。自転車は交通の一覧に `kind: "rider"` で入るスタブ（一定の
 * 速さで北へ進むだけ、当たり判定なし）。車道の左端から 0.35 m、道路の端から 0.5 m より外へ出ない線
 * （設計 §3.1）に置く。保証すること: 1 m 空くなら減速せずに抜く、空かなければ車線の中で寄る、それでも
 * 足りなければ 20 km/h 以下、0.5 m も無ければ付いて行き諦めない、寄せが届く前に追い付かない、並んで
 * から寄せを戻さない、どのフレームでも isSidePassOffence が偽。
 */
const frame = new LocalFrame(35.68, 139.76, 40);
const LAT = 1 / 110_950;
const LON = 1 / (111_320 * Math.cos((35.68 * Math.PI) / 180));
const at = (x: number, y: number) => frame.toLocal(35.68 + y * LAT, 139.76 + x * LON, frame.origin.h).setY(0);
const en = (p: Vector3) => {
  const g = frame.toGeodetic(p);
  return { x: (g.lon - 139.76) / LON, y: (g.lat - 35.68) / LAT };
};
/** Compass heading (0 = north, clockwise) to the game's yaw (atan2 of forward x, z). */
const yawOf = (deg: number) => Math.PI - (deg * Math.PI) / 180;
const noSignals = { nextStop: () => null, state: () => "green" } as unknown as TrafficControl;

/** A street running north from y0 to y1 along x = 0. */
const northward = (width: number, oneway: 0 | 1 = 0, y0 = -50, y1 = 600): RoadLine => ({
  coords: [139.76, 35.68 + y0 * LAT, 139.76, 35.68 + y1 * LAT],
  width,
  oneway,
  kind: "local",
});

/** A street running east along y (100 m north unless given) from x0 to x1. */
const eastward = (width: number, x0: number, x1: number, y = 100): RoadLine => ({
  coords: [139.76 + x0 * LON, 35.68 + y * LAT, 139.76 + x1 * LON, 35.68 + y * LAT],
  width,
  oneway: 0,
  kind: "local",
});

/** The rider's line (m left of the centreline): 0.35 m in from the carriageway's left edge, never past 0.5 m from the road's. */
const riderLine = (seg: Segment) => Math.min(carriagewayWidth(seg) / 2 - 0.35, seg.line.width / 2 - 0.5);

/** A rider stub: where along (y), its speed, yielding, a step out from its line (dx, m right), its heading. */
type Rider = { y: number; speed: number; yielding?: boolean; dx?: number; heading?: number; x?: number };

type Scene = {
  lines: RoadLine[];
  /** Lanes each way, set by hand as applyRegulations would (a GSI width alone gives one). */
  lanes?: number;
  riders: Rider[];
  /** 横断歩道 across the first street at these metres north. */
  crosswalks?: number[];
  start: { x: number; y: number };
  target: { x: number; y: number };
};

type Frame = {
  t: number;
  y: number;
  speed: number;
  signal: "left" | "right" | null;
  /** Each rider: gap between the bodies across (m) and whether they overlap along the car. */
  beside: Array<{ gap: number; overlaps: boolean; ahead: number }>;
  lateral: number;
  /** Compass heading of the car (0 = north, clockwise). */
  heading: number;
  /** Each rider's place (m east, m north). */
  riderAt: Array<{ x: number; y: number }>;
};

function run(
  scene: Scene,
  seconds: number,
  onTick?: (t: number, riders: DriveObstacle[], driver: AutoDriver) => void,
) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 0.5, 2000).setTranslation(0, -0.5, 0));
  const graph = new RoadGraph(scene.lines, frame);
  if (scene.lanes) for (const seg of graph.segments) seg.lanes = scene.lanes;
  const seg = graph.segments[0];
  const line = riderLine(seg);
  const riders: DriveObstacle[] = scene.riders.map((r) => ({
    position: at(r.x ?? -(line - (r.dx ?? 0)), r.y).setY(0.8),
    kind: "rider",
    heading: yawOf(r.heading ?? 0),
    speed: r.speed,
    halfLength: halfLengthOf("bicycle"),
    halfWidth: RIDER_HALF_WIDTH,
    yielding: r.yielding,
    key: {},
  }));
  const drive: DriveWorld = {
    graph,
    control: noSignals,
    turnRules: [],
    clock: gameClock(2026, 10, 1, 600),
    obstacles: [],
    vehicles: [...riders],
    crossings: (scene.crosswalks ?? []).map((y) => ({
      seg,
      s: graph.nearestOn(seg, at(0, y)).s,
      pos: at(0, y),
    })),
  };
  const car = new Vehicle(world);
  car.teleport(at(scene.start.x, scene.start.y).setY(0.9), yawOf(0));
  const driver = new AutoDriver();
  driver.place(car.position(), car.yaw());
  world.step();
  const planned = driver.plan(drive, at(scene.target.x, scene.target.y));
  const frames: Frame[] = [];
  let gaveUp: string | null = null;
  for (let t = 0; t < seconds; t += 1 / 30) {
    onTick?.(t, riders, driver);
    for (const r of riders) {
      const yaw = r.heading ?? 0;
      r.position.x += (Math.sin(yaw) * (r.speed ?? 0)) / 30;
      r.position.z += (Math.cos(yaw) * (r.speed ?? 0)) / 30;
    }
    const pose = { position: car.position(), yaw: car.yaw(), speed: car.forwardSpeed() };
    const out = driver.update(1 / 30, drive, pose);
    gaveUp = out.gaveUp;
    const fwd = new Vector3(Math.sin(pose.yaw), 0, Math.cos(pose.yaw));
    const beside = riders.map((r) => {
      const dx = r.position.x - pose.position.x;
      const dz = r.position.z - pose.position.z;
      const ahead = dx * fwd.x + dz * fwd.z;
      const across = dx * fwd.z - dz * fwd.x;
      const overlaps = Math.abs(ahead) < CAR_HALF.z + (r.halfLength ?? 0.93);
      return { gap: Math.abs(across) - CAR_HALF.x - (r.halfWidth ?? RIDER_HALF_WIDTH), overlaps, ahead };
    });
    const p = en(pose.position);
    const heading = (((((Math.PI - pose.yaw) * 180) / Math.PI) % 360) + 360) % 360;
    const riderAt = riders.map((r) => en(r.position));
    frames.push({
      t,
      y: p.y,
      speed: pose.speed,
      signal: driver.signal,
      beside,
      lateral: p.x,
      heading,
      riderAt,
    });
    if (process.env.TRACE && frames.length % Number(process.env.EVERY ?? 15) === 1) {
      const b = beside[0];
      console.log(
        t.toFixed(1),
        p.x.toFixed(2),
        p.y.toFixed(1),
        kmh(pose.speed).toFixed(1),
        driver.signal,
        b ? `ahead ${b.ahead.toFixed(1)} gap ${b.gap.toFixed(2)}` : "",
        JSON.stringify(driver.riderPass),
        driver.activity,
      );
    }
    for (let k = 0; k < 2; k++) {
      car.update(1 / 60, out.input);
      world.step();
    }
  }
  return { planned, frames, gaveUp, driver, seg, line };
}

/** Frames where the car's body is alongside rider `i`. */
const alongside = (frames: Frame[], i = 0) => frames.filter((f) => f.beside[i].overlaps);
const kmh = (mps: number) => mps * 3.6;
const passedAll = (frames: Frame[]) => frames[frames.length - 1].beside.every((b) => b.ahead < -6);

beforeAll(async () => {
  await RAPIER.init();
});

describe("a rider at the left edge, passed within the lane (第18条第3項, kerbPass.ts)", () => {
  it("leftmost lane of a road with two lanes each way: passes it as it is, 1 m or more, without slowing", () => {
    const scene: Scene = {
      lines: [northward(22)],
      lanes: 2,
      riders: [{ y: 80, speed: 14.6 / 3.6 }],
      start: { x: -4, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { planned, frames, driver } = run(scene, 40);
    expect(planned).toBe(true);
    const beside = alongside(frames);
    expect(beside.length).toBeGreaterThan(0);
    expect(passedAll(frames)).toBe(true);
    expect(Math.min(...beside.map((f) => f.beside[0].gap))).toBeGreaterThanOrEqual(1.0);
    // Not slowed for it: as fast beside it as just before.
    const before = frames.filter((f) => f.beside[0].ahead > 10 && f.beside[0].ahead < 20);
    expect(Math.min(...beside.map((f) => f.speed))).toBeGreaterThan(
      Math.max(...before.map((f) => f.speed)) - 0.3,
    );
    expect(
      frames.every((f) => !isSidePassOffence(f.beside[0].gap, kmh(f.speed)) || !f.beside[0].overlaps),
    ).toBe(true);
    expect(driver.riderPassChanges).toBeGreaterThan(0);
  });

  it("two-way 9 m street: moves right within its own side to 1 m and passes, no 合図, never over the centre line", () => {
    const scene: Scene = {
      lines: [northward(9)],
      riders: [{ y: 80, speed: 14.6 / 3.6 }],
      start: { x: -1.6, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames, seg, line } = run(scene, 45);
    // Where it stands: the rider 1.77 m from the lane's line, 0.55 m between the bodies as it is.
    expect(carriagewayWidth(seg)).toBeCloseTo(7.5, 6);
    expect(line).toBeCloseTo(3.4, 6);
    const beside = alongside(frames);
    expect(beside.length).toBeGreaterThan(0);
    expect(passedAll(frames)).toBe(true);
    expect(Math.min(...beside.map((f) => f.beside[0].gap))).toBeGreaterThanOrEqual(1.0);
    // Moved out before the following distance (第26条) would have slowed it: no slower beside it
    // than at the street's limit before it came near (the first version, looking 40 m, braked).
    const cruising = frames.filter((f) => f.beside[0].ahead > 80 && f.beside[0].ahead < 120);
    expect(Math.min(...beside.map((f) => f.speed))).toBeGreaterThan(
      Math.max(...cruising.map((f) => f.speed)) - 0.5,
    );
    // Within its own side: the body's right edge stays left of the centre line (x = 0).
    expect(Math.max(...frames.map((f) => f.lateral + CAR_HALF.x))).toBeLessThan(0);
    // No 合図 for the move within the lane (the 発進 合図 at the start is the kerb's, 施行令 第21条).
    expect(frames.filter((f) => f.speed > 1).every((f) => f.signal === null)).toBe(true);
    expect(
      frames.every((f) => !(f.beside[0].overlaps && isSidePassOffence(f.beside[0].gap, kmh(f.speed)))),
    ).toBe(true);
  });

  it("one-way 4.3 m street: moves right and, short of 1 m, is at 20 km/h or under beside the rider", () => {
    const scene: Scene = {
      lines: [northward(4.3, 1)],
      riders: [{ y: 60, speed: 12 / 3.6 }],
      start: { x: 0, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames } = run(scene, 60);
    const beside = alongside(frames);
    expect(beside.length).toBeGreaterThan(0);
    expect(passedAll(frames)).toBe(true);
    const narrow = beside.filter((f) => f.beside[0].gap < 1.0);
    expect(Math.max(...narrow.map((f) => kmh(f.speed)))).toBeLessThanOrEqual(21); // the cap, plus the speed control's steady error (about 0.4 km/h)
    expect(Math.min(...beside.map((f) => f.beside[0].gap))).toBeGreaterThanOrEqual(0.5);
    expect(
      frames.every((f) => !(f.beside[0].overlaps && isSidePassOffence(f.beside[0].gap, kmh(f.speed)))),
    ).toBe(true);
  });

  it("does not come up beside it before it has moved out: the gap is there from the first frame alongside", () => {
    const scene: Scene = {
      lines: [northward(9)],
      // Close ahead from the start, slow: the car reaches its tail while still moving out.
      riders: [{ y: 18, speed: 8 / 3.6 }],
      start: { x: -1.6, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames } = run(scene, 40);
    const beside = alongside(frames);
    expect(beside.length).toBeGreaterThan(0);
    expect(beside[0].beside[0].gap).toBeGreaterThanOrEqual(1.0);
  });

  it("two-way 4.3 m street (no centre line, 0.43 m as it is): stays behind it at its speed and never gives up", () => {
    const scene: Scene = {
      lines: [northward(4.3)],
      riders: [{ y: 40, speed: 12 / 3.6 }],
      start: { x: -0.5, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames, gaveUp, driver } = run(scene, 90);
    expect(gaveUp).toBeNull();
    expect(alongside(frames).length).toBe(0);
    // Behind it at the rider's speed by the end, a following distance back.
    const last = frames[frames.length - 1];
    expect(last.beside[0].ahead).toBeGreaterThan(CAR_HALF.z + 0.93 + 2);
    expect(Math.abs(last.speed - 12 / 3.6)).toBeLessThan(0.5);
    expect(driver.riderPass).toMatchObject({ action: "follow", reason: "noRoom" });
  });

  it("passes a rider who has stopped at the edge to let it by (第27条第2項) at 10 km/h or under", () => {
    const scene: Scene = {
      lines: [northward(4.3)],
      riders: [{ y: 60, speed: 0, yielding: true }],
      start: { x: -0.5, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames, gaveUp } = run(scene, 60);
    expect(gaveUp).toBeNull();
    const beside = alongside(frames);
    expect(beside.length).toBeGreaterThan(0);
    expect(passedAll(frames)).toBe(true);
    expect(Math.max(...beside.map((f) => kmh(f.speed)))).toBeLessThanOrEqual(11);
    expect(Math.min(...beside.map((f) => f.beside[0].gap))).toBeGreaterThanOrEqual(0.2);
  });

  it("stays behind a rider its capped speed would not get by (a 19 km/h rider, 20 km/h beside it)", () => {
    const scene: Scene = {
      lines: [northward(4.3, 1)],
      riders: [{ y: 40, speed: 19.5 / 3.6 }],
      start: { x: 0, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames, gaveUp } = run(scene, 60);
    expect(gaveUp).toBeNull();
    expect(alongside(frames).length).toBe(0);
  });

  it("once beside it, keeps out where it moved to though a pass would no longer be decided (the latch)", () => {
    const scene: Scene = {
      lines: [northward(9)],
      riders: [{ y: 80, speed: 14.6 / 3.6 }],
      start: { x: -1.6, y: 5 },
      target: { x: 0, y: 560 },
    };
    // When the car comes alongside, the rider swerves 1 m out from the edge: weighed afresh that is
    // a follow (0.01 m with all the room), whose shift 0 would steer the car back into it. The
    // latch keeps the shift it had.
    let isMoved = false;
    const { frames } = run(scene, 45, (_t, riders, driver) => {
      const isBeside = driver.riderPass?.beside === true;
      if (!isBeside || isMoved) return;
      isMoved = true;
      riders[0].position.x += 1.0;
    });
    expect(isMoved).toBe(true);
    const beside = alongside(frames);
    // Keeps the lateral it had when alongside: no move back left (west, x down) toward the rider.
    const first = beside[0].lateral;
    expect(Math.min(...beside.map((f) => f.lateral))).toBeGreaterThan(first - 0.05);
    expect(passedAll(frames)).toBe(true);
  });
});

describe("a decision that turns to follow just before the car comes alongside (a hole in design §3.3)", () => {
  // Review repro: two-way 9 m street, a left turn 200 m on. As the car comes up to the rider the
  // turn comes within 30 m and the pass turns to a follow (leftTurn) a couple of metres short of
  // its tail, too late to stop behind it: moving back left then puts the car beside it at 0.76 m.
  // Swept over where the rider starts, so that one of them hits the switch at the worst moment.
  const lines = [
    northward(9, 0, -60, 200),
    northward(9, 0, 200, 400),
    eastward(9, -120, 0, 200),
    eastward(9, 0, 120, 200),
  ];
  const starts = Array.from({ length: 16 }, (_, i) => 96 + i * 4);

  it("drops back for the left turn: never a pass again once it turned to follow, never beside it in the turn", () => {
    // Re-review repro: the first fix kept the last pass while dropping back, so the moment the car
    // came alongside it held the pass again (pass → follow:leftTurn → pass), went by and turned left
    // across the rider (1 of 219 starts: the turning body over the rider for 24 frames).
    const bad: string[] = [];
    for (let i = 0; i < 48; i++) {
      const y = 96 + i * 1.25;
      const seq: string[] = [];
      const { frames } = run(
        { lines, riders: [{ y, speed: 14.6 / 3.6 }], start: { x: -1.6, y: 5 }, target: { x: -90, y: 200 } },
        40,
        (_t, _r, driver) => {
          const p = driver.riderPass;
          const tag = p ? (p.action === "follow" ? `f:${p.reason}` : p.action) : "-";
          if (seq.at(-1) !== tag) seq.push(tag);
        },
      );
      const afterLeftTurn = seq.slice(seq.indexOf("f:leftTurn") + 1);
      const isPassAgain = seq.includes("f:leftTurn") && afterLeftTurn.includes("pass");
      const inTurnBeside = frames.filter(
        (f) => Math.min(f.heading, 360 - f.heading) >= 5 && f.beside[0].overlaps,
      );
      const isOverRider = inTurnBeside.some((f) => f.beside[0].gap < 0.3);
      if (isPassAgain || isOverRider)
        bad.push(`start ${y}: ${seq.join(" → ")}, ${inTurnBeside.length} turning frames beside`);
    }
    expect(bad).toEqual([]);
    // 16 starts of a car round a corner: about 1.4 s alone, past 5 s with the other files at once.
  }, 30_000);

  it("never moves back left toward a rider alongside, nor passes it under 1 m above 30 km/h", () => {
    const worst: string[] = [];
    for (const y of starts) {
      const { frames } = run(
        { lines, riders: [{ y, speed: 14.6 / 3.6 }], start: { x: -1.6, y: 5 }, target: { x: -90, y: 200 } },
        40,
      );
      // Beside it on the straight (the left turn itself moves the car west, after the latch).
      const beside = alongside(frames).filter((f) => Math.min(f.heading, 360 - f.heading) < 5);
      const offences = frames.filter(
        (f) => f.beside[0].overlaps && isSidePassOffence(f.beside[0].gap, kmh(f.speed)),
      );
      const highest = beside.length ? Math.max(...beside.map((f) => f.lateral)) : 0;
      const backLeft = beside.filter(
        (f, i) => i > 0 && f.lateral < Math.max(...beside.slice(0, i).map((g) => g.lateral)) - 0.05,
      );
      if (offences.length || backLeft.length)
        worst.push(
          `start ${y}: ${offences.length} offence frames, ${backLeft.length} back-left frames (max x ${highest.toFixed(2)}, min gap ${Math.min(...beside.map((f) => f.beside[0].gap)).toFixed(2)}, y ${backLeft[0]?.y.toFixed(1)} t ${backLeft[0]?.t.toFixed(1)} kmh ${backLeft.length ? kmh(backLeft[0].speed).toFixed(1) : ""} ahead ${backLeft[0]?.beside[0].ahead.toFixed(1)})`,
        );
    }
    expect(worst).toEqual([]);
  });
});

describe("a pass that turns to a follow too late: keep the shift and drop back, never finish it", () => {
  // Re-review repro: at 56 km/h with the pass decided (moved out, 1.1 m), the rider steps 1 m out
  // from the edge (round a parked car, design §3.4) when its tail is 6–22 m ahead. The first fix
  // finished the pass and went by at 56 km/h 0.10 m from it.
  const stepOut = (tailAhead: number) => {
    let isStepped = false;
    const r = run(
      {
        lines: [northward(9)],
        riders: [{ y: 150, speed: 14.6 / 3.6 }],
        start: { x: -1.6, y: 5 },
        target: { x: 0, y: 560 },
      },
      40,
      (_t, riders, driver) => {
        const car = en(driver.position).y + CAR_HALF.z;
        const tail = en(riders[0].position).y - 0.93;
        const isTime = !isStepped && tail - car <= tailAhead && driver.riderPass?.action === "pass";
        if (!isTime) return;
        isStepped = true;
        riders[0].position.x += 1.0;
      },
    );
    return { ...r, isStepped };
  };

  for (const tailAhead of [6, 10, 14, 18, 22]) {
    it(`rider steps out with its tail ${tailAhead} m ahead: slows, does not go by it close at speed`, () => {
      const { frames, isStepped } = stepOut(tailAhead);
      expect(isStepped).toBe(true);
      const close = frames.filter((f) => f.beside[0].overlaps && f.beside[0].gap < 0.5);
      const fastest = close.length ? Math.max(...close.map((f) => kmh(f.speed))) : 0;
      if (process.env.TRACE)
        console.log(
          "step",
          tailAhead,
          close.length,
          fastest.toFixed(1),
          frames.at(-1)?.beside[0].ahead.toFixed(1),
        );
      // Never past it: the rider is still ahead at the end, the car behind it.
      expect(frames[frames.length - 1].beside[0].ahead).toBeGreaterThan(0);
      expect(fastest).toBeLessThan(40);
    });
  }
});

describe("the A1 handover to L1: a rider stepping out 2 m before the car is beside it (sidePassing.ts)", () => {
  // A1's third review: with the tail 2 m ahead when the rider steps 1 m out, the autopilot cannot drop
  // back and goes by it at about 39 km/h, 0.10 m off. That is the rider's doing: L1 must not book it.
  it("goes past it close at speed, and the watch excuses it as the rider's move, not the car's offence", () => {
    let steppedAt: number | null = null;
    const { frames } = run(
      {
        lines: [northward(9)],
        riders: [{ y: 150, speed: 14.6 / 3.6 }],
        start: { x: -1.6, y: 5 },
        target: { x: 0, y: 560 },
      },
      40,
      (t, riders, driver) => {
        const car = en(driver.position).y + CAR_HALF.z;
        const tail = en(riders[0].position).y - 0.93;
        const isTime = steppedAt === null && tail - car <= 2 && driver.riderPass?.action === "pass";
        if (!isTime) return;
        steppedAt = t;
        riders[0].position.x += 1.0;
      },
    );
    expect(steppedAt).not.toBeNull();
    // The frames again through the watch, in the game's frame: the stub's step is its own move off its
    // line (kerbward −1 m from then on), as Bicycles' extraLeft would say.
    const watch = new SidePassWatch();
    const crossings: SidePassCrossing[] = [];
    for (const f of frames) {
      const car = at(f.lateral, f.y);
      const rider = at(f.riderAt[0].x, f.riderAt[0].y);
      const kerbward = steppedAt !== null && f.t >= steppedAt ? -1 : 0;
      const pose = {
        x: car.x,
        y: 0,
        z: car.z,
        yaw: yawOf(f.heading),
        kmh: kmh(f.speed),
        halfWidth: CAR_HALF.x,
      };
      const r = {
        id: 1,
        x: rider.x,
        y: 0,
        z: rider.z,
        yaw: yawOf(0),
        speed: 14.6 / 3.6,
        halfWidth: RIDER_HALF_WIDTH,
        kerbward,
      };
      crossings.push(...watch.update(f.t, pose, [r]));
    }
    expect(crossings).toHaveLength(1);
    const [c] = crossings;
    if (process.env.TRACE) console.log("L1 2 m", JSON.stringify(c));
    // Not a pass that never happened (the 6 m and 4 m cases never reach the moment): close and fast.
    expect(isSidePassOffence(c.gapM, c.kmh), `${c.gapM.toFixed(2)} m at ${c.kmh.toFixed(1)} km/h`).toBe(true);
    expect(c.shiftM).toBeCloseTo(1, 6);
    expect(c.outcome).toBe("excused");
  });
});

describe("overshooting a rider that stops: it is behind, no car in front", () => {
  it("drives on after stopping past a rider that stopped just before a crosswalk (never held for good)", () => {
    // Re-review repro: two-way 9 m, 56 km/h, the rider stops 3 m before a crosswalk when its tail
    // is a few metres ahead. Too late to stay behind, the car came to a stop past it (on the
    // crosswalk) and went on following the rider now behind it: 120 s without moving.
    const stuck: string[] = [];
    let overshoots = 0;
    for (let i = 0; i < 25; i++) {
      const y0 = 118 + i * 0.25;
      const stop: { tail: number | null } = { tail: null };
      const { frames, gaveUp } = run(
        {
          lines: [northward(9)],
          riders: [{ y: y0, speed: 14.6 / 3.6 }],
          crosswalks: [200],
          start: { x: -1.6, y: 5 },
          target: { x: 0, y: 560 },
        },
        60,
        (_t, riders, driver) => {
          const r = riders[0];
          const isAtStop = stop.tail === null && en(r.position).y + 0.93 >= 200 - 2 - 3;
          if (!isAtStop) return;
          r.speed = 0;
          stop.tail = en(r.position).y - 0.93 - (en(driver.position).y + CAR_HALF.z);
        },
      );
      const last = frames[frames.length - 1];
      const isPastIt = frames.some((f) => f.beside[0].ahead < -CAR_HALF.z);
      if (isPastIt) overshoots++;
      // Stopped behind it is the crosswalk's wait (第38条第2項); stopped past it is the bug.
      const isHeld = isPastIt && (last.y < 215 || gaveUp !== null);
      if (isHeld)
        stuck.push(`start ${y0}: tail ${stop.tail?.toFixed(1)} m at the stop, car at ${last.y.toFixed(1)}`);
    }
    expect(overshoots).toBeGreaterThan(0);
    expect(stuck).toEqual([]);
    // 25 runs up to a crosswalk: about 1 s alone, past 5 s with the other files at once.
  }, 30_000);
});

describe("a rider it stays behind is the car in front for the junction and crosswalk rules", () => {
  it("does not enter a junction it could not leave behind a rider stopped just past it (第50条)", () => {
    // Review repro: two-way 4.3 m streets crossing at 100 m north; a rider stands 7 m past the
    // centre (its tail 3 m past the junction box, short of a car's length): the car must wait
    // before the box, as it does behind a car standing there.
    const scene: Scene = {
      lines: [
        northward(4.3, 0, -60, 100),
        northward(4.3, 0, 100, 300),
        eastward(4.3, -120, 0),
        eastward(4.3, 0, 120),
      ],
      riders: [{ y: 107, speed: 0 }],
      start: { x: -0.5, y: 5 },
      target: { x: 0, y: 280 },
    };
    const { frames, gaveUp } = run(scene, 60);
    expect(gaveUp).toBeNull();
    const last = frames[frames.length - 1];
    expect(last.speed).toBeLessThan(0.3);
    // The front bumper short of the junction box (centre 100 m, half 3 m).
    expect(last.y + CAR_HALF.z).toBeLessThan(97);
  });

  it("stays behind a rider standing just before a crosswalk (第38条第2項 has no exception for bicycles)", () => {
    const scene: Scene = {
      lines: [northward(9)],
      riders: [{ y: 91, speed: 0 }],
      crosswalks: [95],
      start: { x: -1.6, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames, gaveUp, driver } = run(scene, 60);
    expect(gaveUp).toBeNull();
    expect(alongside(frames).length).toBe(0);
    expect(driver.riderPass).toMatchObject({ action: "follow", reason: "crosswalk" });
  });
});

describe("a standing rider, and riders as traffic", () => {
  it("holds its pass beside a stopped rider it closes on at 56 km/h (more than 0.5 m a look)", () => {
    const scene: Scene = {
      lines: [northward(9)],
      riders: [{ y: 150, speed: 0 }],
      start: { x: -1.6, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames } = run(scene, 30);
    const beside = alongside(frames);
    expect(beside.length).toBeGreaterThan(0);
    expect(passedAll(frames)).toBe(true);
    expect(Math.min(...beside.map((f) => f.beside[0].gap))).toBeGreaterThanOrEqual(1.0);
    const first = beside[0].lateral;
    expect(Math.min(...beside.map((f) => f.lateral))).toBeGreaterThan(first - 0.05);
  });

  it("waits behind a stopped rider at the edge it cannot pass, and never gives up (90 s)", () => {
    const scene: Scene = {
      lines: [northward(4.3)],
      riders: [{ y: 60, speed: 0 }],
      start: { x: -0.5, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames, gaveUp } = run(scene, 90);
    expect(gaveUp).toBeNull();
    expect(alongside(frames).length).toBe(0);
    expect(frames[frames.length - 1].speed).toBeLessThan(0.3);
  });

  it("takes a stopped rider in the middle of its lane for a queue, not a stalled car (no pass, no giving up)", () => {
    const scene: Scene = {
      lines: [northward(9)],
      // On the car's line, a little right of it: no rider at the edge, the look's own car in front.
      riders: [{ y: 60, speed: 0, x: -1.4 }],
      start: { x: -1.6, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames, gaveUp, driver } = run(scene, 90);
    expect(gaveUp).toBeNull();
    expect(alongside(frames).length).toBe(0);
    expect(frames.every((f) => f.signal === null || f.speed < 1)).toBe(true);
    expect(driver.activity).toBe("drive");
  });

  it("turning right, lets an oncoming rider through first (第37条: a bicycle is a 車両)", () => {
    const scene: Scene = {
      // A crossroads of two 9 m two-way streets at 100 m north, no signals (as autoRecovery.test.ts).
      lines: [
        northward(9, 0, -60, 100),
        northward(9, 0, 100, 300),
        eastward(9, -120, 0),
        eastward(9, 0, 120),
      ],
      riders: [{ y: 165, speed: 5, heading: 180, x: 3.4 }],
      start: { x: -1.6, y: 5 },
      target: { x: 90, y: 100 },
    };
    const { frames } = run(scene, 40);
    const crossed = frames.findIndex((f) => f.riderAt[0].y < 100 - 4.5);
    expect(crossed).toBeGreaterThan(0);
    const then = frames[crossed];
    // Up at the junction by then (it had to wait), still facing north short of the centre and
    // slowed to let it by (without the rider counted as traffic: 15 km/h into the turn, 0.3 m right).
    expect(kmh(then.speed)).toBeLessThan(8);
    expect(then.lateral).toBeLessThan(-0.9);
    expect(then.y).toBeGreaterThan(80);
    expect(then.y).toBeLessThan(100);
    expect(Math.min(then.heading, 360 - then.heading)).toBeLessThan(20);
  });
});

describe("with no rider at the edge", () => {
  it("a rider coming the other way is not weighed as one at the edge (no decision, no change)", () => {
    const scene: Scene = {
      lines: [northward(9)],
      riders: [{ y: 200, speed: 14.6 / 3.6, heading: 180, x: 3.4 }],
      start: { x: -1.6, y: 5 },
      target: { x: 0, y: 560 },
    };
    const { frames, driver } = run(scene, 20);
    expect(driver.riderPass).toBeNull();
    expect(driver.riderPassChanges).toBe(0);
    expect(frames[frames.length - 1].y).toBeGreaterThan(100);
  });
});
