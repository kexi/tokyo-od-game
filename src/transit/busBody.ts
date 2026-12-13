import type { MeshStandardMaterial, Object3D } from "../gpu";
import type { VehicleInstance } from "../game/vehicleModels";
import type { BusLook } from "./pilot";

/** An indicator lit, as the player's car lights its own (carModel.ts setLights). */
const LIT = 2.5;

type Leaf = { node: Object3D; angle: number; offsetZ: number; restY: number; restZ: number };

/**
 * A 都営バス's doors and indicators on its model (bus.glb, scripts/blender/bus.py): the front leaves
 * DoorFrontA/B fold about their hinges by extras.openAngle (±1.4 rad, about local Y), the middle leaf
 * DoorMiddle slides by extras.openOffset (z −1.12 m); IndicatorL/R are the per-copy lamp materials
 * createVehicle made. Transit applies the pilot's look each frame.
 *
 * The indicators are dark when not lit. Why: bus.glb gives them an emissive of strength 1, so every
 * bus.glb in the traffic glows amber at all times; a blink between 1 and 2.5 hardly shows. The
 * generic buses are left as they are (not this PR's).
 */
export class BusBody {
  private constructor(
    private readonly leaves: Leaf[],
    private readonly left: MeshStandardMaterial | null,
    private readonly right: MeshStandardMaterial | null,
  ) {}

  /** The doors and lamps of a bus's model (null: no model, or none of its parts found). */
  static bind(vehicle: VehicleInstance | null): BusBody | null {
    if (!vehicle) return null;
    const leaves: Leaf[] = [];
    vehicle.object.traverse((node) => {
      const isDoor = /^Door(FrontA|FrontB|Middle)$/.test(node.name);
      if (!isDoor) return;
      const extras = node.userData as { openAngle?: number; openOffset?: number[] };
      leaves.push({
        node,
        angle: extras.openAngle ?? 0,
        offsetZ: extras.openOffset?.[2] ?? 0,
        restY: node.rotation.y,
        restZ: node.position.z,
      });
    });
    const left = vehicle.lamps.get("IndicatorL") ?? null;
    const right = vehicle.lamps.get("IndicatorR") ?? null;
    const isEmpty = leaves.length === 0 && !left && !right;
    if (isEmpty) return null;
    return new BusBody(leaves, left, right);
  }

  apply(look: BusLook): void {
    for (const leaf of this.leaves) {
      leaf.node.rotation.y = leaf.restY + leaf.angle * look.doors;
      leaf.node.position.z = leaf.restZ + leaf.offsetZ * look.doors;
    }
    if (this.left) this.left.emissiveIntensity = look.left ? LIT : 0;
    if (this.right) this.right.emissiveIntensity = look.right ? LIT : 0;
  }
}
