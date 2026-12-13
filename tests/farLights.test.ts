import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type InterleavedBufferAttribute, Scene, StaticDrawUsage, Vector3 } from "../src/gpu";
import type { XwTile } from "../src/expressway/format";
import { LocalFrame } from "../src/geo/frame";
import { recentLogs } from "../src/log";
import { parseGraphics, PRESETS } from "../src/graphics";
import { CARPET } from "../src/world/farGround";
import { FarLights, MAX_SLOTS, REBUILD_M } from "../src/world/farLights";
import * as assumptions from "../src/world/farLightsAssumptions";
import { decodeFarRoad, encodeFarRoad, readFarRoads, type FarRoad } from "../src/world/farLightsData";
import {
  CAR_CYCLE,
  carHash,
  carNumber,
  deckPaths,
  ENDS,
  EXPRESSWAY_KIND,
  facing,
  FLOW,
  flowAt,
  laneLeft,
  type LightPath,
  onRoad,
  pointSize,
  SLOT_FLOATS,
  SLOT_INFO,
  type SlotCount,
  slotSteps,
  streamAt,
  streetPaths,
} from "../src/world/farLightsPlan";
import { buildFarRoads, lineMetres } from "../src/world/farLightsRoads";
import type { RouteTile } from "../src/world/guidePlan";

const DATA = join(import.meta.dirname, "..", "public", "data");
const json = <T>(...path: string[]): T => JSON.parse(readFileSync(join(DATA, ...path), "utf8")) as T;
const tiles = <T>(dir: string): T[] =>
  readdirSync(join(DATA, dir))
    .filter((n) => /^\d+-\d+\.json$/.test(n))
    .toSorted()
    .map((n) => json<T>(dir, n));

const ROADS = readFarRoads(json("farlights", "roads.json")) as FarRoad[];
const DECKS = tiles<XwTile>("expressway");

const { SLOT_M, REACH_M, NEAR_FADE, LANE_M, LAMP_HEIGHT, LAYER_HEIGHT, JITTER } = assumptions;
const ORIGIN = { lat: 35.65, lon: 139.75 };
const FRAME = new LocalFrame(ORIGIN.lat, ORIGIN.lon, 0);
const EAST_M = 111_320 * Math.cos((ORIGIN.lat * Math.PI) / 180);
/** A point `east`, `north` metres from ORIGIN. */
const at = (east: number, north: number): [number, number] => [
  ORIGIN.lon + east / EAST_M,
  ORIGIN.lat + north / 110_950,
];

const road = (over: Partial<FarRoad>): FarRoad => ({
  cls: 0,
  oneway: true,
  coords: [...at(0, 1000), ...at(1000, 1000)],
  sections: [{ at: 0, forward: 2, backward: 0, layer: 0 }],
  ...over,
});

type Slot = { p: Vector3[]; seed: number; slot: number; ends: number; kind: number };
function lay(
  paths: LightPath[],
  over: Partial<Parameters<typeof slotSteps>[0]> = {},
): { slots: Slot[]; count: SlotCount } {
  const out = over.out ?? new Float32Array(MAX_SLOTS.full * SLOT_FLOATS);
  const steps = slotSteps({
    paths,
    frame: FRAME,
    centre: ORIGIN,
    reach: 8000,
    ground: () => ({ height: 0, isFar: false }),
    ellipsoidal: (_lat, _lon, h) => h,
    out,
    ...over,
  });
  let step = steps.next();
  while (!step.done) step = steps.next();
  const slots = Array.from({ length: step.value.slots }, (_, i) => {
    const o = i * SLOT_FLOATS;
    return {
      p: [0, 3, 6].map((k) => new Vector3(out[o + k], out[o + k + 1], out[o + k + 2])),
      seed: out[o + SLOT_INFO.seed],
      slot: out[o + SLOT_INFO.slot],
      ends: out[o + SLOT_INFO.ends],
      kind: out[o + SLOT_INFO.kind],
    };
  });
  return { slots, count: step.value };
}

describe("遠くの車の光: 光を置く道路", () => {
  it("is what scripts/far-roads.ts makes of the route and lane tiles now in public/data", () => {
    const built = buildFarRoads(tiles<RouteTile>("routes"), tiles<number[][]>("roadlanes"));
    const stored = json<{ roads: unknown }>("farlights", "roads.json").roads;
    expect(JSON.parse(JSON.stringify(built.roads.map(encodeFarRoad)))).toEqual(stored);
  });

  it("is the 幹線: 国道 and 主要地方道, and the 都道 of two lanes or more each way", () => {
    expect(new Set(ROADS.map((r) => r.cls))).toEqual(new Set([0, 1, 2]));
    const small = ROADS.filter((r) => r.cls === 2).flatMap((r) =>
      r.sections.filter((s) => Math.max(s.forward, s.backward) < 2),
    );
    expect(small).toEqual([]);
    const km = ROADS.reduce((sum, r) => sum + lineMetres(r.coords), 0) / 1000;
    expect(km).toBeGreaterThan(1500);
  });

  const route = (cls: number, coords: number[], name = "大通り"): RouteTile["roads"][number] => [
    cls,
    "1",
    name,
    "",
    ...coords,
  ];
  const build = (roads: RouteTile["roads"], lanes: number[][]) =>
    buildFarRoads([{ roads, dests: [], names: [] }], [lanes]).roads;

  it("joins one-way ways only the way they are driven", () => {
    const a = [139.7, 35.6, 139.702, 35.6];
    const b = [139.702, 35.6, 139.704, 35.6];
    const laned = (c: number[]) => [2, 0, 1, 0, 0, ...c];
    const joined = build([route(0, b), route(0, a)], [laned(a), laned(b)]);
    expect(joined).toHaveLength(1);
    expect(joined[0].coords.slice(0, 2)).toEqual([139.7, 35.6]);
    expect(joined[0].coords.slice(-2)).toEqual([139.704, 35.6]);
    // Two that meet head on are two roads.
    const against = [139.704, 35.6, 139.702, 35.6];
    expect(build([route(0, a), route(0, against)], [laned(a), laned(against)])).toHaveLength(2);
  });

  it("turns a two-way way round with its lanes to join the one before it", () => {
    const a = [139.7, 35.6, 139.703, 35.6];
    const b = [139.705, 35.6, 139.703, 35.6];
    const [joined, ...rest] = build(
      [route(1, a), route(1, b)],
      [
        [2, 1, 0, 0, 0, ...a],
        [1, 2, 0, 0, 0, ...b],
      ],
    );
    expect(rest).toEqual([]);
    expect(joined.sections).toEqual([{ at: 0, forward: 2, backward: 1, layer: 0 }]);
  });

  it("leaves out a long way without lanes (it may be a tunnel) and bridges a short one between two", () => {
    const a = [139.7, 35.6, 139.703, 35.6];
    const gap = [139.703, 35.6, 139.704, 35.6];
    const b = [139.704, 35.6, 139.707, 35.6];
    const far = [139.707, 35.6, 139.72, 35.6];
    const laned = (c: number[]) => [2, 0, 1, 0, 0, ...c];
    const roads = build([route(0, a), route(0, gap), route(0, b), route(0, far)], [laned(a), laned(b)]);
    expect(roads).toHaveLength(1);
    expect(roads[0].coords.slice(-2)).toEqual([139.707, 35.6]);
  });

  it("keeps a road through the file's deltas", () => {
    for (const r of ROADS.slice(0, 50)) expect(decodeFarRoad(encodeFarRoad(r))).toEqual(r);
  });

  it("takes the decks' 本線 in the open: no ramp, no tunnel, no cut, each at its own height", () => {
    const paths = deckPaths(DECKS, 1000);
    const chunks = DECKS.flatMap((t) => t.chunks);
    const lit = chunks.filter((c) => c.cls !== "ramp" && !["tunnel", "cut"].includes(c.structure));
    const metres = (c: (typeof chunks)[number]) => c.st[c.st.length - 7] - c.st[0];
    const km = paths.reduce((sum, p) => sum + p.cum[p.cum.length - 1], 0) / 1000;
    expect(km).toBeCloseTo(lit.reduce((sum, c) => sum + metres(c), 0) / 1000, 0);
    expect(paths.every((p) => p.oneway && p.heights?.length === p.cum.length)).toBe(true);
    expect(new Set(paths.map((p) => p.id)).size).toBe(paths.length);
    // The same numbers whatever order the tiles come in.
    expect(deckPaths(DECKS.toReversed(), 1000)).toEqual(paths);
  });
});

describe("遠くの車の光: 車線と向き", () => {
  it("runs a one-way road's lanes side by side along its line, the way it is driven", () => {
    const { slots } = lay(streetPaths([road({})]));
    expect(slots.length).toBeGreaterThan(60);
    for (const s of slots) expect(s.p[1].x - s.p[0].x).toBeCloseTo(SLOT_M.value, 0);
    const lanes = new Set(slots.map((s) => Math.round((s.p[0].z + 1000) * 100) / 100));
    expect(lanes.size).toBeGreaterThan(1);
    expect(laneLeft(true, 2, 0) - laneLeft(true, 2, 1)).toBeCloseTo(LANE_M.value);
  });

  it("keeps left on a two-way road (第17条): eastbound on the north side, westbound on the south", () => {
    const twoWay = road({ oneway: false, sections: [{ at: 0, forward: 1, backward: 1, layer: 0 }] });
    const { slots } = lay(streetPaths([twoWay]));
    const middle = -FRAME.toLocal(ORIGIN.lat + 1000 / 110_950, ORIGIN.lon, 0).z;
    const east = slots.filter((s) => s.p[1].x > s.p[0].x);
    const west = slots.filter((s) => s.p[1].x < s.p[0].x);
    expect(east.length).toBeGreaterThan(30);
    expect(west.length).toBe(east.length);
    for (const s of east) expect(-s.p[0].z - middle).toBeCloseTo(LANE_M.value / 2, 0);
    for (const s of west) expect(middle + s.p[0].z).toBeCloseTo(LANE_M.value / 2, 0);
  });

  it("shows white to an eye the car drives towards, red to one it leaves, neither broadside", () => {
    expect(facing(1)).toEqual({ head: 1, tail: 0 });
    expect(facing(-1)).toEqual({ head: 0, tail: 1 });
    expect(facing(0)).toEqual({ head: 0, tail: 0 });
  });

  it("from the south of a two-way road running north, the nearer stream (its left half) goes away red", () => {
    // Looking north from the middle of the road: the left half drives north, away from the eye.
    const north = road({
      oneway: false,
      coords: [...at(0, 1000), ...at(0, 2000)],
      sections: [{ at: 0, forward: 1, backward: 1, layer: 0 }],
    });
    const { slots } = lay(streetPaths([north]));
    for (const s of slots) {
      const way = s.p[1].clone().sub(s.p[0]).normalize();
      const { head, tail } = facing(way.dot(s.p[0].clone().negate().normalize()));
      const isLeftHalf = s.p[0].x < 0;
      expect(tail > head).toBe(isLeftHalf);
    }
  });

  it("stands on the ground drawn, a bridge over it, a deck at its own height", () => {
    const ground = () => ({ height: 12, isFar: true });
    const bridge = road({ sections: [{ at: 0, forward: 1, backward: 0, layer: 1 }] });
    const yOf = (paths: LightPath[]) => {
      const s = lay(paths, { ground }).slots[0];
      return FRAME.toGeodetic(s.p[0]).h;
    };
    expect(yOf(streetPaths([road({})]))).toBeCloseTo(12 + LAMP_HEIGHT.value, 2);
    expect(yOf(streetPaths([bridge]))).toBeCloseTo(12 + LAYER_HEIGHT.value + LAMP_HEIGHT.value, 2);
    expect(lay(streetPaths([road({})]), { ground }).slots[0].kind).toBe(CARPET);
    const deck = lay(deckPaths(DECKS, 0), { ground }).slots;
    expect(deck.length).toBeGreaterThan(500);
    expect(deck.every((s) => s.kind >= EXPRESSWAY_KIND || s.kind <= CARPET)).toBe(true);
  });
});

describe("遠くの車の光: 持ち上げた遠い地面の上", () => {
  const [path] = deckPaths(DECKS, 0);
  const deckAt = (groundUnder: number, isFar: boolean) => {
    const level = { ...path, heights: path.cum.map(() => 10) };
    const { slots } = lay([level], { ground: () => ({ height: 10 - groundUnder, isFar }) });
    return slots[0].kind % EXPRESSWAY_KIND;
  };

  it("lifts a low deck over it, a high one not at all, and none where the near ground is drawn", () => {
    // 8 m over its ground: the ground raised by CARPET would stand CARPET − 8 over the deck.
    expect(deckAt(8, true)).toBeCloseTo(CARPET - 8, 3);
    expect(deckAt(40, true)).toBe(0);
    expect(deckAt(8, false)).toBe(0);
  });
});

describe("遠くの車の光: 近景の外", () => {
  it("starts beyond where the traffic AI's cars end, seen or not (traffic-ai.ts FAR, 600 m)", () => {
    const source = readFileSync(join(import.meta.dirname, "..", "src", "world", "traffic-ai.ts"), "utf8");
    const far = Number(/^const FAR = (\d+);/m.exec(source)?.[1]);
    expect(far).toBeGreaterThan(0);
    expect(NEAR_FADE.value.from).toBeGreaterThanOrEqual(far);
    expect(NEAR_FADE.value.to).toBeGreaterThan(NEAR_FADE.value.from);
  });

  it("lays nothing beyond the reach and says what had no ground yet", () => {
    const long = road({ coords: [...at(-20_000, 500), ...at(20_000, 500)] });
    const { slots } = lay(streetPaths([long]), { reach: 3000 });
    expect(Math.max(...slots.map((s) => Math.hypot(s.p[0].x, s.p[0].z)))).toBeLessThanOrEqual(3010);
    const { slots: none, count } = lay(streetPaths([long]), { reach: 3000, ground: () => null });
    expect(none).toEqual([]);
    expect(count.unplaced).toBeGreaterThan(200);
  });

  it("fits its buffer wherever the player is in the wards", () => {
    const paths = [...streetPaths(ROADS), ...deckPaths(DECKS, ROADS.length)];
    const out = new Float32Array(MAX_SLOTS.full * 2 * SLOT_FLOATS);
    const most = { full: 0, simple: 0 };
    for (let lat = 35.56; lat <= 35.8; lat += 0.04)
      for (let lon = 139.6; lon <= 139.88; lon += 0.04)
        for (const size of ["full", "simple"] as const) {
          const centre = { lat, lon };
          const steps = slotSteps({
            paths,
            frame: FRAME,
            centre,
            reach: REACH_M.value[size] + REBUILD_M,
            ground: () => ({ height: 0, isFar: false }),
            ellipsoidal: (_lat, _lon, h) => h,
            out,
          });
          let step = steps.next();
          while (!step.done) step = steps.next();
          most[size] = Math.max(most[size], step.value.slots);
        }
    expect(most.full).toBeLessThan(MAX_SLOTS.full);
    expect(most.simple).toBeLessThan(MAX_SLOTS.simple);
    expect(most.full).toBeGreaterThan(MAX_SLOTS.full / 2);
  }, 60_000);

  it("counts what does not fit instead of writing past the end", () => {
    const { count } = lay(streetPaths([road({})]), { out: new Float32Array(10 * SLOT_FLOATS) });
    expect(count.slots).toBe(10);
    expect(count.dropped).toBeGreaterThan(0);
  });
});

describe("遠くの車の光: 流れ", () => {
  /** Where a car stands on its lane (slots from the start). */
  const standing = (seed: number, slot: number, gone: number) => {
    const car = carNumber(slot, Math.floor(gone) % CAR_CYCLE);
    return { car, at: slot + (gone % 1) + carHash(seed, car, 0) * JITTER.value };
  };

  it("hands a car on from slot to slot without a jump", () => {
    for (const gone of [0.999999, 17.999999, 4095.999999]) {
      const before = standing(48, 100, gone);
      const after = standing(48, 101, gone + 0.000002);
      expect(after.car).toBe(before.car);
      expect(after.at).toBeCloseTo(before.at, 4);
    }
  });

  it("keeps every car within its slot's two pieces, and the cars of a lane in order", () => {
    for (let slot = 0; slot < 400; slot++) {
      const a = standing(7, slot, 3.4).at - slot;
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(2);
      expect(standing(7, slot + 1, 3.4).at).toBeGreaterThan(standing(7, slot, 3.4).at);
    }
  });

  it("fills the road as the hour does: 19:30 more than midnight, the busiest hour most", () => {
    for (const kind of [FLOW.street, FLOW.expressway]) {
      const evening = streamAt(kind, 19.5);
      const midnight = streamAt(kind, 0.5);
      const peak = streamAt(kind, 17);
      expect(evening.fill).toBeGreaterThan(midnight.fill * 2);
      expect(peak.fill).toBeGreaterThan(evening.fill);
      expect(peak.fill).toBeLessThanOrEqual(1);
      // Jammed: closer and slower.
      expect(peak.mps).toBeLessThan(evening.mps);
      expect(evening.mps).toBeLessThan(midnight.mps);
    }
    expect(flowAt(FLOW.street, 0).perKm).toBe(0);
  });

  it("has about that share of the cars on the road, the same ones as the hour goes on", () => {
    const fill = streamAt(FLOW.expressway, 19.5).fill;
    let sum = 0;
    for (let car = 0; car < CAR_CYCLE; car++) sum += onRoad(fill, carHash(3, car, 1));
    expect(sum / CAR_CYCLE).toBeGreaterThan(fill - 0.05);
    expect(sum / CAR_CYCLE).toBeLessThan(fill + 0.05);
    const h = carHash(3, 12, 1);
    expect(onRoad(0.9, h)).toBeGreaterThanOrEqual(onRoad(0.5, h));
    expect(onRoad(0, h)).toBe(0);
  });

  it("lays the same cars in the same places from another centre", () => {
    const paths = streetPaths(ROADS);
    const key = (s: Slot) => `${s.seed}/${s.slot}`;
    const here = lay(paths, { reach: 4000 }).slots;
    const there = new Map(
      lay(paths, { reach: 4000, centre: { lat: ORIGIN.lat + 0.005, lon: ORIGIN.lon } }).slots.map((s) => [
        key(s),
        s,
      ]),
    );
    const shared = here.filter((s) => there.has(key(s)));
    expect(shared.length).toBeGreaterThan(here.length / 2);
    for (const s of shared.slice(0, 2000))
      expect(there.get(key(s))?.p[0].distanceTo(s.p[0])).toBeLessThan(0.01);
    expect(lay(paths, { reach: 4000 }).slots).toEqual(here);
  });

  it("marks where a lane starts and ends, for the lights to come and go there", () => {
    const narrowing = road({
      coords: [...at(0, 1000), ...at(500, 1000), ...at(1000, 1000)],
      sections: [
        { at: 0, forward: 2, backward: 0, layer: 0 },
        { at: 1, forward: 1, backward: 0, layer: 0 },
      ],
    });
    const { slots } = lay(streetPaths([narrowing]));
    for (const seed of new Set(slots.map((s) => s.seed))) {
      const lane = slots.filter((s) => s.seed === seed).toSorted((a, b) => a.slot - b.slot);
      expect(lane[0].ends & ENDS.first).toBe(ENDS.first);
      expect(lane[lane.length - 1].ends & ENDS.last).toBe(ENDS.last);
      expect(lane.slice(1, -1).every((s) => s.ends === 0)).toBe(true);
    }
  });
});

describe("遠くの車の光: 見え方", () => {
  it("never draws a light smaller than a pixel or so, nor puts it out for being small", () => {
    const { minPx, leastDim } = assumptions.POINT.value;
    expect(pointSize(4)).toEqual({ px: 4, dim: 1 });
    expect(pointSize(0.05).px).toBe(minPx);
    expect(pointSize(0.05).dim).toBe(leastDim);
    expect(pointSize(minPx / 2).dim).toBeCloseTo(0.5);
  });

  it("says of every value no source gives that it is a guess, and why", () => {
    for (const a of Object.values(assumptions)) {
      expect(a.verified).toBe(false);
      expect(a.reason.length).toBeGreaterThan(20);
    }
  });
});

describe("遠くの車の光: 描き方", () => {
  const night = {
    nightFactor: 1,
    isRaining: () => false,
    shownNow: () => new Date("2026-12-13T19:30:00+09:00"),
  };
  const make = async (over: { isOff?: boolean; ground?: () => { height: number; isFar: boolean } } = {}) => {
    const scene = new Scene();
    const roads = readFileSync(join(DATA, "farlights", "roads.json"), "utf8");
    vi.stubGlobal("fetch", async () => new Response(roads));
    const lights = new FarLights(scene, {
      frame: FRAME,
      ground: over.ground ?? (() => ({ height: 0, isFar: false })),
      groundStamp: () => "still",
      ellipsoidal: (_lat, _lon, h) => h,
      base: "/",
      decks: null,
      isOff: over.isOff ?? false,
    });
    const step = (env = night, dt = 0.1) => lights.update(dt, { x: 0, z: 0 }, ORIGIN.lat, ORIGIN.lon, env);
    const settle = () =>
      vi.waitFor(
        () => {
          step();
          expect(lights.stats.slots).toBeGreaterThan(1000);
        },
        { timeout: 10_000, interval: 5 },
      );
    return { scene, lights, step, settle };
  };
  afterEach(() => vi.unstubAllGlobals());

  it("is one mesh, and no frame writes its slots again (3 MB a frame otherwise)", async () => {
    const { scene, lights, step, settle } = await make();
    await settle();
    expect(scene.children).toEqual([lights.mesh]);
    const { data } = lights.mesh.geometry.getAttribute("slotInfo") as InterleavedBufferAttribute;
    // three's renderer sends a buffer of DynamicDrawUsage every frame, changed or not.
    expect(data.usage).toBe(StaticDrawUsage);
    const version = data.version;
    for (let i = 0; i < 100; i++) step();
    expect(data.version).toBe(version);
    expect(lights.mesh.visible).toBe(true);
  });

  it("is dark by day and lit at night, at dusk in between, and by rain sooner", async () => {
    const { lights, step, settle } = await make();
    await settle();
    const litAt = (nightFactor: number, isRaining = false) => {
      step({ ...night, nightFactor, isRaining: () => isRaining });
      return lights.stats.lit;
    };
    expect(litAt(0)).toBe(0);
    expect(lights.mesh.visible).toBe(false);
    expect(litAt(0.2)).toBeGreaterThan(0);
    expect(litAt(0.2)).toBeLessThan(1);
    expect(litAt(0.2, true)).toBeGreaterThan(litAt(0.2));
    expect(litAt(1)).toBe(1);
    // A rainy noon is not dark enough: nothing is drawn (nor, before the first dusk, loaded).
    expect(litAt(0, true)).toBe(0);
    expect(lights.mesh.visible).toBe(false);
  });

  it("stays where it was in the world when the frame is anchored again", async () => {
    const { lights, settle } = await make();
    await settle();
    const { data } = lights.mesh.geometry.getAttribute("slotP0") as InterleavedBufferAttribute;
    const first = new Vector3().fromArray(data.array);
    const before = FRAME.toGeodetic(first.clone().applyMatrix4(lights.mesh.matrix));
    const next = new LocalFrame(ORIGIN.lat + 0.02, ORIGIN.lon - 0.01, 5);
    lights.setFrame(next);
    const after = next.toGeodetic(first.clone().applyMatrix4(lights.mesh.matrix));
    expect(after.lat).toBeCloseTo(before.lat, 9);
    expect(after.lon).toBeCloseTo(before.lon, 9);
    expect(after.h).toBeCloseTo(before.h, 3);
  });

  it("gives up once, with a line in the log, when the ground cannot be read", async () => {
    const failures = () => recentLogs.query({ event: "far_lights_failed" }).length;
    const before = failures();
    let asked = 0;
    const { step } = await make({
      ground: () => {
        asked++;
        throw new Error("no ground");
      },
    });
    await vi.waitFor(
      () => {
        step();
        expect(asked).toBe(1);
      },
      { timeout: 10_000, interval: 5 },
    );
    for (let i = 0; i < 20; i++) {
      step();
      await new Promise((r) => setTimeout(r, 1));
    }
    expect(asked).toBe(1);
    expect(failures() - before).toBe(1);
  });

  it("gives settings stored before it their own preset's value, and keeps the preset", () => {
    const { farLights: _new, ...stored } = PRESETS.low;
    const parsed = parseGraphics({ preset: "low", ...stored }, false);
    expect(parsed.farLights).toBe("simple");
    expect(parsed.preset).toBe("low");
  });

  it("draws and loads nothing with ?farlights=off", async () => {
    const { lights, step } = await make({ isOff: true });
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    for (let i = 0; i < 50; i++) step();
    lights.setPrewarm(true);
    expect(lights.mesh.visible).toBe(false);
    expect(fetched).not.toHaveBeenCalled();
  });
});
