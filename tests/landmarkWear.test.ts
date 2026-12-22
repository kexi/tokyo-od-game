import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { landmarkStuff } from "../src/world/landmarkWear";

const MODELS = new URL("../public/models/", import.meta.url);
const MODEL_SCRIPT_PREFIX = /^(Day|Light_[A-Za-z]+?)_[A-Z]{2}_/;

/** Every landmark material's name, read off the glb files' JSON. */
function landmarkMaterials(): string[] {
  const names = readdirSync(MODELS)
    .filter((f) => f.endsWith(".glb"))
    .flatMap((f) => {
      const file = readFileSync(new URL(f, MODELS));
      const json = JSON.parse(file.toString("utf8", 20, 20 + file.readUInt32LE(12)));
      return ((json.materials ?? []) as { name: string }[]).map((m) => m.name);
    });
  return [...new Set(names)].filter((n) => MODEL_SCRIPT_PREFIX.test(n));
}

describe("landmark wear", () => {
  const names = landmarkMaterials();

  it("wears a lit material as its day twin, so that switching the lights does not clean the wall", () => {
    const lit = names.filter((n) => n.startsWith("Light_"));
    expect(lit.length).toBeGreaterThan(50);
    for (const n of lit)
      expect(landmarkStuff(n)).toBe(landmarkStuff(n.replace(/^Light_[A-Za-z]+?_(?=[A-Z]{2}_)/, "Day_")));
  });

  it("keeps glass, lamps and clock faces clean", () => {
    for (const n of names.filter((x) => /Glass|Lamp|ClockFace/.test(x))) expect(landmarkStuff(n)).toBeNull();
  });

  it("rusts only what is iron", () => {
    for (const n of [
      "Day_ZJ_Vermilion",
      "Day_TS_GraniteWhite",
      "Day_HS_White",
      "Day_RB_Pier",
      "Day_TS_CopperRoof",
    ])
      expect(landmarkStuff(n)?.rust).toBe(0);
    for (const n of ["Day_TT_OrangeLeg", "Day_RB_Truss", "Day_TS_Ironwork"])
      expect(landmarkStuff(n)?.rust).toBeGreaterThan(0);
  });
});
