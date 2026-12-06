import { Scene, Vector3 } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Poi } from "../src/data/schema";
import { LocalFrame } from "../src/geo/frame";
import { PoiField } from "../src/game/pois";
import { Transit } from "../src/world/transit";

const ORIGIN = { lat: 35.68075, lon: 139.76345, h: 40 };
const POI: Poi = {
  id: 7,
  category: "c",
  lat: 35.6812,
  lon: 139.7641,
  name: "x",
  ward: "千代田区",
  source: 0,
};
const CATEGORIES = [{ id: "c", label: "c", color: "#ffffff", points: 1 }];

/** A field over one POI whose ground is `groundAt`, with the (x, z) it was asked at recorded. */
function fieldOn(groundAt: (x: number, z: number) => number | null) {
  const frame = new LocalFrame(ORIGIN.lat, ORIGIN.lon, ORIGIN.h);
  const asked: Array<{ x: number; z: number }> = [];
  const field = new PoiField(
    new Scene(),
    [POI],
    CATEGORIES,
    (x, z) => {
      asked.push({ x, z });
      return groundAt(x, z);
    },
    frame,
  );
  return { field, frame, asked };
}

describe("a POI's place (PoiField.localPosition)", () => {
  it("stands on the ground it is given (main.ts groundY: the drawn ground, a bridge's deck) at its own x and z", () => {
    const { field, frame, asked } = fieldOn(() => 3.25);
    const v = field.localPosition(POI);
    const flat = frame.toLocal(POI.lat, POI.lon, ORIGIN.h);
    expect(v.y).toBe(3.25);
    expect(v.x).toBeCloseTo(flat.x, 6);
    expect(v.z).toBeCloseTo(flat.z, 6);
    expect(asked).toEqual([{ x: flat.x, z: flat.z }]);
  });

  it("keeps the place once the ground is known, and asks again while it is not", () => {
    let ground: number | null = null;
    const { field, frame, asked } = fieldOn(() => ground);
    // Not loaded: at the frame's origin height for now, not kept.
    const early = field.localPosition(POI);
    expect(early.y).toBeCloseTo(frame.toLocal(POI.lat, POI.lon, ORIGIN.h).y, 9);
    ground = 2;
    expect(field.localPosition(POI).y).toBe(2);
    ground = 9;
    expect(field.localPosition(POI).y).toBe(2);
    expect(asked).toHaveLength(2);
  });
});

describe("the 都営バス's view test point (Transit.liftedLocal)", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A Transit over `groundAt` whose data never comes (the view test needs none), and its view point. */
  function liftedOn(groundAt: (x: number, z: number) => number | null) {
    vi.stubGlobal("fetch", async () => ({ ok: false, status: 404 }));
    const frame = new LocalFrame(ORIGIN.lat, ORIGIN.lon, ORIGIN.h);
    const transit = new Transit(groundAt, frame) as unknown as { liftedLocal(p: Vector3): Vector3 };
    return { frame, lifted: (p: Vector3) => transit.liftedLocal(p) };
  }

  it("is 1.5 m over the ground it is given (main.ts groundY), at the point's own x and z", () => {
    const { lifted } = liftedOn((x, z) => (x === 120 && z === -40 ? 3.25 : null));
    const v = lifted(new Vector3(120, 0, -40));
    expect([v.x, v.y, v.z]).toEqual([120, 4.75, -40]);
  });

  it("is 1.5 m over the frame's origin height where the ground is not loaded", () => {
    const { frame, lifted } = liftedOn(() => null);
    const p = new Vector3(900, 0, -700);
    const g = frame.toGeodetic(p);
    expect(lifted(p).y).toBeCloseTo(frame.toLocal(g.lat, g.lon, ORIGIN.h + 1.5).y, 9);
  });
});
