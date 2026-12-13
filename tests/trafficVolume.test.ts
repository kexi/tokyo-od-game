import RAPIER from "@dimforge/rapier3d-compat";
import { Group, Scene, Vector3, type Object3D } from "../src/gpu";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalFrame } from "../src/geo/frame";
import { jstHour } from "../src/geo/sun";
import { RoadGraph, type RoadLine } from "../src/world/roads";
import { nextSpawnSerial, TrafficAI } from "../src/world/traffic-ai";
import {
  BUS_FIRST_HOUR,
  heavyPctAt,
  hourlyAt,
  jstHourOfMs,
  kindRoll,
  LEGACY_MIX,
  pickKind,
  targetCars,
  volumeAt,
  wideMixAt,
  type TrafficKind,
} from "../src/world/trafficVolume";
import { HOURLY_HEAVY_PCT, HOURLY_VOLUME } from "../src/world/trafficVolumeTable";

vi.mock("../src/game/carModel", () => ({ createLowCar: () => new Group() }));
beforeAll(() => RAPIER.init());

/** A game time at a JST clock reading on 2026-12-03 (or the next day). */
const jst = (hh: number, mm = 0, day = 3) =>
  new Date(
    `2026-12-${String(day).padStart(2, "0")}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+09:00`,
  );

describe("the hourly tables", () => {
  it("hold the census profile: a share of the busiest hour in 0–1 (17時台 = 1) and a heavy share in 0–100 %", () => {
    expect(HOURLY_VOLUME).toHaveLength(24);
    expect(HOURLY_HEAVY_PCT).toHaveLength(24);
    for (const v of HOURLY_VOLUME) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    for (const p of HOURLY_HEAVY_PCT) {
      expect(p).toBeGreaterThan(0);
      expect(p).toBeLessThan(100);
    }
    expect(HOURLY_VOLUME.indexOf(Math.max(...HOURLY_VOLUME))).toBe(17);
  });

  it("stays within 0–1 at every minute of the day, so the target never passes the cap", () => {
    for (let m = 0; m < 24 * 60; m++) {
      const v = volumeAt(jst(Math.floor(m / 60), m % 60));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });
});

describe("interpolation by the minute", () => {
  it("reads each hour's value at h:00 and goes linearly to the next: 2:30 is halfway between 2時台 and 3時台", () => {
    expect(volumeAt(jst(2))).toBeCloseTo(HOURLY_VOLUME[2], 10);
    expect(volumeAt(jst(2, 30))).toBeCloseTo((HOURLY_VOLUME[2] + HOURLY_VOLUME[3]) / 2, 10);
    expect(heavyPctAt(jst(2, 30))).toBeCloseTo((HOURLY_HEAVY_PCT[2] + HOURLY_HEAVY_PCT[3]) / 2, 10);
    expect(volumeAt(jst(14, 15))).toBeCloseTo(HOURLY_VOLUME[14] * 0.75 + HOURLY_VOLUME[15] * 0.25, 10);
  });

  it("reads the JST clock from ms to the whole minute as jstHour does from a Date", () => {
    for (const d of [
      jst(0),
      jst(2, 30),
      jst(23, 59),
      new Date("2026-12-03T15:00:59Z"),
      new Date("2026-06-30T20:07:31Z"),
    ]) {
      expect(jstHourOfMs(d.getTime())).toBeCloseTo(jstHour(d), 10);
    }
  });

  it("goes across midnight to the next day's 0時台, with the time read in JST whatever the Date's zone", () => {
    expect(volumeAt(jst(23, 30))).toBeCloseTo((HOURLY_VOLUME[23] + HOURLY_VOLUME[0]) / 2, 10);
    expect(volumeAt(jst(0, 0, 4))).toBeCloseTo(HOURLY_VOLUME[0], 10);
    // 15:00 UTC is 0:00 JST of the next day.
    expect(volumeAt(new Date("2026-12-03T15:00:00Z"))).toBeCloseTo(HOURLY_VOLUME[0], 10);
    expect(hourlyAt(HOURLY_VOLUME, 24.5)).toBeCloseTo(hourlyAt(HOURLY_VOLUME, 0.5), 10);
    expect(hourlyAt(HOURLY_VOLUME, -0.5)).toBeCloseTo(hourlyAt(HOURLY_VOLUME, 23.5), 10);
  });
});

describe("the number of cars", () => {
  it("is about 3 in 10 of the cap late at night (0–4時台) and the whole cap at 17:00, at every graphics setting", () => {
    for (const cap of [10, 22, 34]) {
      for (let h = 0; h <= 4; h++) {
        const share = targetCars(cap, volumeAt(jst(h))) / cap;
        expect(share).toBeGreaterThanOrEqual(0.2);
        expect(share).toBeLessThanOrEqual(0.35);
      }
      expect(targetCars(cap, volumeAt(jst(17)))).toBe(cap);
    }
    expect(targetCars(34, volumeAt(jst(3)))).toBe(Math.round(34 * HOURLY_VOLUME[3]));
  });

  it("never goes past the cap or below 0 whatever volume it is given", () => {
    expect(targetCars(34, 1.4)).toBe(34);
    expect(targetCars(34, -0.2)).toBe(0);
  });
});

/** The kind the spawn drew before the clock (traffic-ai.ts as it was): whole-percent thresholds. */
function legacyKind(serial: number, isWide: boolean): TrafficKind | null {
  const roll = (serial >>> 4) % 100;
  if (isWide && roll < 6) return "bus";
  if (isWide && roll < 10) return "truck10t";
  if (isWide && roll < 14) return "truck8t";
  return roll < 22 ? "motorbike" : null;
}

/** Shares (%) of each kind over `n` spawn serials in a row, as spawn() steps them. */
function drawShares(n: number, isWide: boolean, mix = LEGACY_MIX): Record<TrafficKind | "car", number> {
  const counts = { bus: 0, truck10t: 0, truck8t: 0, motorbike: 0, car: 0 };
  let serial = 1;
  for (let i = 0; i < n; i++) {
    serial = nextSpawnSerial(serial);
    counts[pickKind(kindRoll(serial), isWide, mix) ?? "car"]++;
  }
  const pct = (k: number) => (100 * k) / n;
  return {
    bus: pct(counts.bus),
    truck10t: pct(counts.truck10t),
    truck8t: pct(counts.truck8t),
    motorbike: pct(counts.motorbike),
    car: pct(counts.car),
  };
}

describe("the vehicle mix", () => {
  it("draws, without a clock, exactly the kind each spawn serial always drew (replays and tests keep their cars)", () => {
    let serial = 1;
    for (let i = 0; i < 50_000; i++) {
      serial = nextSpawnSerial(serial);
      for (const isWide of [true, false]) {
        expect(pickKind(kindRoll(serial), isWide, LEGACY_MIX)).toBe(legacyKind(serial, isWide));
      }
    }
  });

  it("keeps the bus at its 6 % from 6:00 on (never above the heavy share), the trucks taking the rest 4 : 4, and 8 % motorbikes", () => {
    for (let m = BUS_FIRST_HOUR * 60; m < 24 * 60; m += 7) {
      const hour = m / 60;
      const mix = wideMixAt(hour);
      const heavy = hourlyAt(HOURLY_HEAVY_PCT, hour);
      expect(mix.bus + mix.truck10t + mix.truck8t).toBeCloseTo(heavy, 10);
      expect(mix.bus).toBeCloseTo(Math.min(6, heavy), 10);
      expect(mix.truck10t).toBeCloseTo((heavy - mix.bus) / 2, 10);
      expect(mix.truck10t).toBeCloseTo(mix.truck8t, 10);
      expect(mix.motorbike).toBe(8);
    }
  });

  it("does not tie the bus to the trucks' curve: the same 6 % at 10:00, 12:00 and 17:00 (the timetable runs more at 17時台 than 12時台)", () => {
    for (const h of [10, 12, 17]) expect(wideMixAt(h).bus).toBe(6);
    expect(wideMixAt(4).truck10t).toBeCloseTo(HOURLY_HEAVY_PCT[4] / 2, 10);
    expect(wideMixAt(17).truck10t).toBeCloseTo((HOURLY_HEAVY_PCT[17] - 6) / 2, 10);
  });

  it("has no route bus from 0:00 to 5:59, the trucks taking its share so the heavy total still follows the table", () => {
    for (let m = 0; m < BUS_FIRST_HOUR * 60; m++) {
      const hour = m / 60;
      const mix = wideMixAt(hour);
      expect(mix.bus).toBe(0);
      expect(mix.truck10t + mix.truck8t).toBeCloseTo(hourlyAt(HOURLY_HEAVY_PCT, hour), 10);
    }
    for (const h of [0, 3, 5.99]) expect(drawShares(20_000, true, wideMixAt(h)).bus).toBe(0);
    expect(wideMixAt(6).bus).toBeGreaterThan(0);
  });

  it("makes the spawn's random draws follow the table: the heavy share within half a point at 3:00, 8:00 and 18:00", () => {
    for (const h of [3, 8, 18]) {
      const shares = drawShares(200_000, true, wideMixAt(h));
      const heavy = shares.bus + shares.truck10t + shares.truck8t;
      expect(Math.abs(heavy - HOURLY_HEAVY_PCT[h])).toBeLessThan(0.5);
      expect(Math.abs(shares.motorbike - 8)).toBeLessThan(0.5);
    }
  });

  it("keeps the roads under 9 m free of heavy vehicles at any hour, with 22 % motorbikes", () => {
    for (const h of [3, 12, 17]) {
      const shares = drawShares(100_000, false, wideMixAt(h));
      expect(shares.bus + shares.truck10t + shares.truck8t).toBe(0);
      expect(Math.abs(shares.motorbike - 22)).toBeLessThan(0.5);
    }
  });
});

describe("TrafficAI and the hour's target", () => {
  const frame = new LocalFrame(35.68, 139.76, 40);
  // Nine streets 720 m long, about 111 m apart north to south of the focus (the frame's origin), so
  // cars stand both within and beyond 200 m of it.
  const lines: RoadLine[] = Array.from({ length: 9 }, (_, i) => ({
    coords: [139.756, 35.68 + (i - 4) * 0.001, 139.764, 35.68 + (i - 4) * 0.001],
    width: 6,
    kind: "local",
    oneway: 0,
  }));
  const focus = new Vector3();
  const forward = new Vector3(0, 0, 1);

  const run = (traffic: TrafficAI, frames: number) => {
    for (let i = 0; i < frames; i++) traffic.update(1 / 60, focus, focus, forward, 0);
  };

  /** A traffic filled to its cap with no clock (as before the clock), cars out of view. */
  const filled = (scene: Scene, world: RAPIER.World, graph = new RoadGraph(lines, frame)) => {
    const traffic = new TrafficAI(scene, world, () => 0);
    traffic.setGraph(graph, false);
    traffic.isSeen = () => false;
    run(traffic, 120);
    return traffic;
  };

  it("fills to the graphics cap without a clock, as it always did", () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const traffic = filled(new Scene(), world);
      expect(traffic.count()).toBe(traffic.targetCount());
      expect(traffic.count()).toBeGreaterThan(0);
    } finally {
      world.free();
    }
  });

  it("takes off no car while every car is in view, even far over the night's target", () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const traffic = filled(new Scene(), world);
      const cap = traffic.count();
      traffic.clock = () => jst(3).getTime();
      traffic.isSeen = () => true;
      run(traffic, 60);
      expect(traffic.targetCount()).toBe(Math.round(cap * HOURLY_VOLUME[3]));
      expect(traffic.count()).toBe(cap);
    } finally {
      world.free();
    }
  });

  it("out of view, takes cars off down to the target, keeping every car within 150 m", () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const traffic = filled(new Scene(), world);
      const near = new Set<Object3D>(traffic.objects().filter((o) => o.position.distanceTo(focus) < 150));
      traffic.clock = () => jst(3).getTime();
      run(traffic, 60);
      const left = traffic.objects();
      for (const o of near) expect(left).toContain(o);
      expect(left.length).toBe(traffic.targetCount());
    } finally {
      world.free();
    }
  });

  it("never takes off a car out of view within 200 m, however far over the target", () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const traffic = filled(new Scene(), world);
      const cap = traffic.count();
      const away = (p: Vector3) => p.distanceTo(focus);
      // The test means something only with cars out of view between 100 and 200 m to be wrongly taken.
      expect(
        traffic.objects().filter((o) => away(o.position) > 100 && away(o.position) < 195).length,
      ).toBeGreaterThan(0);
      // Out of view only within 200 m: the cars beyond it are seen, so no car is beyond 200 m and unseen.
      traffic.isSeen = (p) => away(p) > 200;
      traffic.clock = () => jst(3).getTime();
      run(traffic, 60);
      expect(traffic.targetCount()).toBeLessThan(cap);
      expect(traffic.count()).toBe(cap);
    } finally {
      world.free();
    }
  });

  it("never takes off a car put by placeCar, even when it is the only one out of view beyond 200 m", () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const graph = new RoadGraph(lines, frame);
      const traffic = filled(new Scene(), world, graph);
      const before = new Set(traffic.objects());
      // The street about 333 m south of the focus, at its middle: beyond 200 m, within the 450 m where
      // cars out of view leave by themselves.
      const seg = graph.segments.reduce((a, b) =>
        Math.abs(graph.sample(a, a.length / 2).pos.z - 333) <
        Math.abs(graph.sample(b, b.length / 2).pos.z - 333)
          ? a
          : b,
      );
      traffic.placeCar(seg, seg.length / 2, 0);
      run(traffic, 1);
      const placed = traffic.objects().find((o) => !before.has(o));
      expect(placed).toBeDefined();
      expect(placed!.position.distanceTo(focus)).toBeGreaterThan(200);
      // Only the placed car is out of view: it is the one car the trimming could take.
      traffic.isSeen = (p) => p.distanceTo(placed!.position) > 1;
      traffic.clock = () => jst(3).getTime();
      run(traffic, 60);
      expect(traffic.objects()).toContain(placed);
      expect(traffic.count()).toBeGreaterThan(traffic.targetCount());
    } finally {
      world.free();
    }
  });

  it("fills back up to the cap when the clock comes to the busiest hour", () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    try {
      const traffic = filled(new Scene(), world);
      const cap = traffic.count();
      let now = jst(3);
      traffic.clock = () => now.getTime();
      run(traffic, 60);
      expect(traffic.count()).toBeLessThan(cap);
      now = jst(17);
      run(traffic, 120);
      expect(traffic.targetCount()).toBe(cap);
      expect(traffic.count()).toBe(cap);
    } finally {
      world.free();
    }
  });
});
