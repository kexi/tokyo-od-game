import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isFemaleId, lookFor, PLAIN_LOOK, type HumanLook } from "../src/world/humanLook";
import { profileFor } from "../src/world/pedestrians";

/** The node names of a .glb. */
function nodesOf(file: string): Set<string> {
  const bytes = readFileSync(join(import.meta.dirname, "..", file));
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8")) as {
    nodes: Array<{ name?: string }>;
  };
  return new Set(json.nodes.map((n) => n.name ?? ""));
}

/** The nodes createHuman takes for a look. */
const nodesFor = (look: HumanLook) => [
  `Torso${look.top}`,
  ...["UpperArm", "Forearm"].flatMap((part) => ["L", "R"].map((side) => `${part}${look.top}${side}`)),
  ...["Thigh", "Shin"].flatMap((part) => ["L", "R"].map((side) => `${part}${look.legs}${side}`)),
  look.head,
  look.hair,
  ...(look.skirt ? ["Skirt"] : []),
  ...(look.backpack ? ["Backpack"] : []),
];

const IDS = Array.from({ length: 600 }, (_, i) => i + 1);

describe("what people wear (world/humanLook.ts)", () => {
  it("only asks for parts human.glb has", () => {
    const nodes = nodesOf("public/models/human.glb");
    for (const look of [PLAIN_LOOK, ...IDS.map((id) => lookFor(id))])
      for (const name of nodesFor(look)) expect(nodes, name).toContain(name);
  });

  it("gives the same person the same clothes, and people different ones", () => {
    expect(lookFor(42)).toEqual(lookFor(42));
    const kinds = new Set(IDS.map((id) => nodesFor(lookFor(id)).join()));
    expect(kinds.size).toBeGreaterThan(20);
  });

  it("dresses by the given name the profile shows", () => {
    const girls = new Set(["さくら", "美咲", "陽菜", "結衣", "葵", "花子", "真由美", "千尋", "あおい"]);
    for (const id of IDS)
      expect(isFemaleId(id), profileFor(id).name).toBe(girls.has(profileFor(id).name.split(" ")[1]));
  });

  it("puts nobody on a bicycle in the long skirt", () => {
    expect(IDS.some((id) => lookFor(id).skirt)).toBe(true);
    expect(IDS.some((id) => lookFor(id, true).skirt)).toBe(false);
  });
});
