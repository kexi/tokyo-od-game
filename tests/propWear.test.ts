import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CABIN_RUBS, CABIN_STUFFS, wearCabin } from "../src/game/cabinWear";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from "../src/gpu";
import {
  HELI_WEAR,
  ORBIS_WEAR,
  PORTABLE_WEAR,
  PROP_WEAR,
  wearFittings,
  wearPhone,
  wearStroller,
} from "../src/world/propWear";

/** The names of a glb's materials, read off its JSON. */
function materialNames(model: string): string[] {
  const file = readFileSync(new URL(`../public/models/${model}.glb`, import.meta.url));
  const json = JSON.parse(file.toString("utf8", 20, 20 + file.readUInt32LE(12)));
  return (json.materials as { name: string }[]).map((m) => m.name);
}

const named = (name: string): MeshStandardMaterial => new MeshStandardMaterial({ name });

describe("wear by the names of materials", () => {
  // A part renamed in its Blender script would quietly go back to looking new.
  it.each([
    ["cockpit", CABIN_STUFFS],
    ["orbis", ORBIS_WEAR],
    ["portable_orbis", PORTABLE_WEAR],
    ["checkpoint", PROP_WEAR],
    ["police_heli", HELI_WEAR],
  ])("names only what is in %s.glb", (model, table) => {
    const names = materialNames(model);
    for (const name of Object.keys(table)) expect(names).toContain(name);
  });

  it("puts every worn place of the cabin on a stuff that takes wear", () => {
    for (const rub of CABIN_RUBS) for (const on of rub.on) expect(CABIN_STUFFS).toHaveProperty(on);
  });

  it("keeps glass, lamps, dials and skin clean", () => {
    for (const table of [CABIN_STUFFS, ORBIS_WEAR, PORTABLE_WEAR, PROP_WEAR, HELI_WEAR])
      for (const name of Object.keys(table))
        expect(name).not.toMatch(/Glass|Lamp_|LampRed|Strobe|Lens|Gauge/);
    const skin = named("StrollerBabySkin");
    wearStroller(skin, 0);
    expect(skin.colorNode).toBeNull();
    const screen = named("PhoneScreen");
    wearPhone([screen]);
    expect(screen.colorNode).toBeNull();
  });

  it("wears a vehicle's plates once, and leaves its paint to the picture", () => {
    const plate = named("PlateFront");
    wearFittings(plate);
    const first = plate.colorNode;
    expect(first).not.toBeNull();
    wearFittings(plate);
    expect(plate.colorNode).toBe(first);
    const paint = named("Paint");
    wearFittings(paint);
    expect(paint.colorNode).toBeNull();
  });
});

describe("the worn cabin", () => {
  it("gives the wheel, the cabin and the moving parts each their own copy of a material, and one copy only", () => {
    const grip = named("Grip");
    const glass = named("Windshield");
    const part = (name: string, m: MeshStandardMaterial): Mesh => {
      const mesh = new Mesh(new BoxGeometry(1, 1, 1), m);
      mesh.name = name;
      return mesh;
    };
    const root = new Group();
    const wheel = part("SteeringWheel", grip);
    wheel.position.set(-0.37, 0.065, 0.3);
    const console1 = part("CenterConsole", grip);
    const console2 = part("Dashboard", grip);
    const stalk = part("Stalk_Wiper", grip);
    stalk.position.set(-0.31, 0.04, 0.4);
    const pane = part("Windshield", glass);
    root.add(wheel, console1, console2, stalk, pane);
    wearCabin(root);
    expect(new Set([grip, wheel.material, console1.material, stalk.material]).size).toBe(4);
    expect(console2.material).toBe(console1.material);
    expect(pane.material).toBe(glass);
  });
});
