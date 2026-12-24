import { beforeAll, describe, expect, it, vi } from "vitest";
import { Group, Mesh, MeshStandardMaterial, type Material } from "../src/gpu";
import { createVehicle, loadVehicleModels } from "../src/game/vehicleModels";

// The lorries' and the bus' looks (createVehicle's `look`): vehicles of different numbers differ in
// paint and dirt, vehicles of the same number share their materials (a material each would be a draw
// setup each in traffic), and the lamps stay every vehicle's own.

vi.mock("../src/render/draco", () => ({ sharedDraco: () => null }));
vi.mock("../src/gpu/gltf", () => ({
  GLTFLoader: class {
    setDRACOLoader(): this {
      return this;
    }
    // The same material names as the models of scripts/blender/{truck,bus,motorbike}.py.
    async loadAsync(): Promise<{ scene: Group }> {
      const scene = new Group();
      for (const name of ["Paint", "Box", "Chassis", "TailLamp", "RiderJacket", "Helmet", "Glass"]) {
        const m = new Mesh();
        const material = new MeshStandardMaterial();
        material.name = name;
        m.material = material;
        scene.add(m);
      }
      return { scene };
    }
  },
}));

function materials(
  kind: "truck10t" | "bus" | "unmarked" | "patrol" | "motorbike",
  look?: number,
): Map<string, Material> {
  const found = new Map<string, Material>();
  createVehicle(kind, look)?.object.traverse((o) => {
    if (o instanceof Mesh) found.set((o.material as Material).name, o.material as Material);
  });
  return found;
}

function hex(m: Material | undefined): number {
  return (m as MeshStandardMaterial).color.getHex();
}

describe("the looks of lorries and buses", () => {
  beforeAll(loadVehicleModels);

  it("shares the materials of vehicles with the same look, but for the lamps", () => {
    const a = materials("truck10t", 7);
    const b = materials("truck10t", 7);
    expect(a.size).toBe(7);
    expect(b.get("Paint")).toBe(a.get("Paint"));
    expect(b.get("Box")).toBe(a.get("Box"));
    expect(b.get("TailLamp")).not.toBe(a.get("TailLamp"));
  });

  it("keeps the street out of the reflections of bodies, not of windows", () => {
    // A look's own copy of the paint keeps it too.
    for (const kind of ["truck10t", "bus", "unmarked", "patrol"] as const) {
      const looks = materials(kind, 7);
      expect(looks.get("Paint")?.mirrorsStreet, kind).toBe(false);
      expect(looks.get("Glass")?.mirrorsStreet, kind).toBe(true);
    }
  });

  it("paints cabs differently, and ages the box as the years go", () => {
    const cabs = new Set(
      Array.from({ length: 6 }, (_, look) => hex(materials("truck10t", look).get("Paint"))),
    );
    expect(cabs.size).toBe(6);
    expect(hex(materials("truck10t", 0).get("Box"))).toBe(0xffffff);
    expect(hex(materials("truck10t", 12).get("Box"))).toBeLessThan(0xffffff);
  });

  it("ages a bus without repainting its livery, and leaves the chassis alone", () => {
    const clean = materials("bus", 0);
    const old = materials("bus", 2);
    expect(hex(old.get("Paint"))).not.toBe(hex(clean.get("Paint")));
    expect(old.get("Chassis")).toBe(clean.get("Chassis"));
  });

  it("paints unmarked cars in several colours, and never the black and white one", () => {
    const cars = new Set(
      Array.from({ length: 5 }, (_, look) => hex(materials("unmarked", look).get("Paint"))),
    );
    expect(cars.size).toBe(5);
    expect(materials("patrol", 1).get("Paint")).toBe(materials("patrol", 2).get("Paint"));
  });

  it("dresses motorcyclists differently, seldom twice in the same jacket and helmet", () => {
    const outfits = Array.from({ length: 12 }, (_, look) => {
      const m = materials("motorbike", look);
      return `${hex(m.get("RiderJacket"))}/${hex(m.get("Helmet"))}`;
    });
    expect(new Set(outfits).size).toBe(12);
    expect(materials("motorbike", 3).get("RiderJacket")).toBe(materials("motorbike", 3).get("RiderJacket"));
  });

  it("keeps the model's own materials when no look is asked for", () => {
    expect(materials("truck10t").get("Paint")).toBe(materials("truck10t").get("Paint"));
    expect(materials("truck10t").get("Paint")).not.toBe(materials("truck10t", 0).get("Paint"));
  });
});
