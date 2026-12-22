import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CROSSING_GEAR, CROSSING_LAYOUT } from "../src/world/levelCrossingAssumptions";
import { isWorn } from "../src/world/postLook";
import { GEAR_CLEAN, GEAR_HANDLED, GEAR_NAMES, gearParts } from "../src/world/streetGear";

type Json = {
  nodes: Array<{ name: string; mesh?: number }>;
  meshes: Array<{
    primitives: Array<{ attributes: Record<string, number>; indices: number; material: number }>;
  }>;
  materials: Array<{ name: string }>;
  accessors: Array<{ count: number; min?: number[]; max?: number[] }>;
  images?: unknown[];
};
const file = readFileSync(new URL("../public/models/street_gear.glb", import.meta.url));
const json = JSON.parse(file.toString("utf8", 20, 20 + file.readUInt32LE(12))) as Json;

const primitives = (name: string) =>
  json.meshes[json.nodes.find((n) => n.name === name)?.mesh ?? -1]?.primitives ?? [];
/** The box round a node (its own frame, as the game places it). */
function boxOf(name: string): { min: number[]; max: number[] } {
  const boxes = primitives(name).map((p) => json.accessors[p.attributes.POSITION]);
  const along = (pick: (...v: number[]) => number, side: "min" | "max") =>
    [0, 1, 2].map((axis) => pick(...boxes.map((b) => b[side]![axis])));
  return { min: along(Math.min, "min"), max: along(Math.max, "max") };
}
const triangles = (name: string) =>
  primitives(name).reduce((sum, p) => sum + json.accessors[p.indices].count / 3, 0);

describe("the street gear's models", () => {
  it("have every node the game asks for, and no picture of their own", () => {
    for (const name of GEAR_NAMES) expect(primitives(name).length, name).toBeGreaterThan(0);
    expect(json.images ?? []).toHaveLength(0);
  });

  it("are worn, every material of them but the lamps and the chrome", () => {
    const weatheredByPlace = ["Red", "Ballast", "Visor"];
    for (const { name } of json.materials) {
      const isKnown =
        isWorn(name) || name in GEAR_HANDLED || GEAR_CLEAN.has(name) || weatheredByPlace.includes(name);
      expect(isKnown, name).toBe(true);
    }
  });

  it("are as large as the crossing's rules say", () => {
    const g = CROSSING_GEAR.value;
    // The horn goes on over the post's top.
    expect(boxOf("CrossingPost").max[1]).toBeGreaterThan(g.crossbuckHeight);
    expect(boxOf("CrossingPost").max[1]).toBeLessThan(g.postHeight + 0.1);
    const board = boxOf("CrossingBoard");
    expect(board.max[0] - board.min[0]).toBeCloseTo(g.crossbuckArm, 2);
    const arm = boxOf("CrossingArm");
    expect([arm.min[0], arm.max[0]].map((x) => Math.round(x * 100) / 100)).toEqual([0, 1]);
    expect(boxOf("CrossingGate").max[1]).toBeGreaterThan(g.armHeight);
  });

  it("lay whole bays of track beyond the road, end to end", () => {
    const bay = boxOf("CrossingTrack");
    expect(bay.max[2] - bay.min[2]).toBeCloseTo(0.6, 2);
    const bays = CROSSING_LAYOUT.value.trackBeyondRoad / 0.6;
    expect(bays).toBeCloseTo(Math.round(bays), 5);
  });

  it("hold the lamp's lens where its light is", () => {
    const { min, max } = boxOf("LampLens");
    // streetLights.ts lights from 2.0 m out along +Z, 0.07 m under the arm's end at 10 m.
    expect((min[2] + max[2]) / 2).toBeCloseTo(2, 1);
    expect(min[1]).toBeGreaterThan(9.9);
    expect(max[1]).toBeLessThan(10);
    expect(min[1]).toBeLessThan(boxOf("Lamp").max[1]);
  });

  it("stay light where a street has many", () => {
    // A thousand lamps stand in a district, and twenty bays lie at each track.
    expect(triangles("Lamp")).toBeLessThan(700);
    expect(triangles("CrossingTrack")).toBeLessThan(500);
    expect(triangles("Umbrella")).toBeLessThan(1300);
  });

  it("are boxes until they are loaded", () => {
    const [stand] = gearParts("CrossingPost");
    stand.geometry.computeBoundingBox();
    expect(stand.geometry.boundingBox!.max.y).toBeCloseTo(CROSSING_GEAR.value.postHeight);
    expect(gearParts("CrossingPost")[0]).toBe(stand);
  });
});
