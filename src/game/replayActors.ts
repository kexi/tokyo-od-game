import type { Object3D } from "../gpu";
import { createBicycle, mountRider } from "../world/bicycleModel";
import { createHuman } from "../world/human";
import { createLowCar } from "./carModel";
import type { ActorDesc } from "./replayClip";
import { createVehicle } from "./vehicleModels";

/**
 * A model like the one recorded (vehicle kind, car colour, person's looks), for a saved clip's replay
 * (main.ts playClip); null while its model is not loaded. A person with a `bicycle` (a roadway rider,
 * PR B1, or one with a pavement bike, P1) is put on the bike riding.
 * Why here and not in main.ts: the tests build the riders' and the casualties' descriptions with it.
 */
export function buildActor(d: ActorDesc): Object3D | null {
  if (d.type === "vehicle") return createVehicle(d.kind, d.look)?.object ?? null;
  if (d.type === "lowCar") return createLowCar({ color: d.color, taxi: d.taxi, dirt: d.dirt });
  const person = createHuman(d.colors, d.height, d.variant, { rides: d.bicycle !== undefined });
  const bike = d.bicycle ? createBicycle(d.bicycle) : null;
  if (!bike) return person.root;
  mountRider(bike, person);
  return bike.object;
}
