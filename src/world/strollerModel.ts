import { type Material, Mesh, MeshStandardMaterial, type Object3D } from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import { warn } from "../log";
import { sharedDraco } from "../render/draco";
import { wearStroller } from "./propWear";
import { detailStroller } from "./personalDetail";

/**
 * The stroller (A 形) pushed by some of the street crowd: public/models/stroller.glb from
 * scripts/blender/stroller.py (knowledge/street-characters-blender.md). Loaded once; each pusher gets
 * a clone that shares the template's geometry and materials (Pedestrians puts it in their hands).
 *
 * The push pose and the stroller's measures are kept here as numbers, so the game, the collider and
 * the tests use them without the glb; tests/strollers.test.ts checks them against the glb's
 * `userData.push` extras and the human skeleton (human.py).
 */

/** Arm angles of the push pose (rotation.x of UpperArm and Forearm; negative is forward). */
export const PUSH_UPPER_ARM = -0.3;
export const PUSH_FOREARM = -0.8;
/** The arms turned out at the shoulders (x 0.185) so the hands hold the handle at its ends (x 0.235). */
export const PUSH_ROLL = 0.105;
/** human.py: the shoulder's height, the elbow below it and the hand's centre below the elbow (m). */
export const SHOULDER_Y = 1.4;
export const UPPER_ARM = 0.27;
export const FOREARM_REACH = 0.315;
/** The handle's centre behind the stroller's origin (glb `push.handleCentre` z, sign turned). */
export const HANDLE_BACK = 0.44;
/** Wheel radii (glb `push.frontWheelRadius`, `push.rearWheelRadius`). */
export const FRONT_WHEEL_RADIUS = 0.075;
export const REAR_WHEEL_RADIUS = 0.09;
/**
 * The collider's box (half extents) and its centre from the stroller's origin, from the glb's
 * bounds: 0.532 m wide, 1.016 m high, z −0.456 … +0.375.
 */
export const STROLLER_BOX = { halfWidth: 0.27, halfHeight: 0.5, halfLength: 0.42, centreZ: -0.04 } as const;

/**
 * Where the hand's centre is, in the person's frame before the height scale, with the arms at
 * (upper, fore): y up from the feet, z forward. At the push pose, (0.9992, 0.3605), the glb's hands.
 */
export function pushHand(upper = PUSH_UPPER_ARM, fore = PUSH_FOREARM): { y: number; z: number } {
  // A hanging limb (0, −1, 0) turned by rotation.x = a points to (0, −cos a, −sin a).
  const elbowY = SHOULDER_Y - UPPER_ARM * Math.cos(upper);
  const elbowZ = -UPPER_ARM * Math.sin(upper);
  const a = upper + fore;
  return { y: elbowY - FOREARM_REACH * Math.cos(a), z: elbowZ - FOREARM_REACH * Math.sin(a) };
}

/** How far each hand is from the middle in the push pose (the arms PUSH_ROLL out from the shoulders). */
export const PUSH_HAND_X = 0.185 + (UPPER_ARM + FOREARM_REACH * Math.cos(PUSH_FOREARM)) * Math.sin(PUSH_ROLL);

/**
 * How far in front of a person's feet the stroller's origin is (m, world), for a height scale: the
 * hands reach pushHand().z × height, and the handle is HANDLE_BACK behind the origin. The handle's
 * height stays the glb's 0.9992 m while the hands are at 0.9992 × height (up to 8 cm off over
 * 0.92–1.07; left as it is, as the design says).
 */
export function strollerReach(height: number): number {
  return pushHand().z * height + HANDLE_BACK;
}

export type StrollerModel = {
  /** The whole stroller (feet at y = 0, facing +Z); origin between the wheels. */
  object: Object3D;
  /** [left, right] casters (rotation.y swivels) and the front wheels on them. */
  casters: [Object3D, Object3D];
  frontWheels: [Object3D, Object3D];
  rearWheels: [Object3D, Object3D];
};

/** Looks a stroller can have: one is scraped on this side, the next on that. */
const LOOKS = 5;
let looks: Object3D[] = [];
let made = 0;

/** The template with its own copies of the materials, worn in the places of look `turn`. */
function lookOf(template: Object3D, turn: number): Object3D {
  const look = template.clone(true);
  const own = new Map<Material, Material>();
  const worn = (m: Material): Material => {
    if (!(m instanceof MeshStandardMaterial)) return m;
    let copy = own.get(m);
    if (!copy) {
      const c = m.clone();
      wearStroller(c, turn);
      own.set(m, (copy = c));
    }
    return copy;
  };
  look.traverse((o) => {
    if (o instanceof Mesh) o.material = Array.isArray(o.material) ? o.material.map(worn) : worn(o.material);
  });
  return look;
}

/**
 * Loads stroller.glb once. A failure is logged and leaves strollers out (hasStrollerModel false): the
 * crowd walks on without them.
 */
export async function loadStrollerModel(): Promise<void> {
  try {
    const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
    const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/stroller.glb`);
    const stroller = gltf.scene.getObjectByName("Stroller");
    if (!stroller) throw new Error("stroller.glb has no Stroller");
    stroller.removeFromParent();
    detailStroller(stroller);
    stroller.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      // Template geometry: disposeHuman (which walks the person's root, the stroller included) and
      // the retiring of a stroller left standing must never dispose it.
      o.userData.shared = true;
    });
    looks = Array.from({ length: LOOKS }, (_, turn) => lookOf(stroller, turn));
  } catch (error) {
    warn("stroller_load_failed", { error: String(error) });
  }
}

/** Whether stroller.glb has loaded (createStroller works). */
export function hasStrollerModel(): boolean {
  return looks.length > 0;
}

/** A stroller of its own (sharing its look's geometry and materials). */
export function createStroller(): StrollerModel {
  if (looks.length === 0) throw new Error("loadStrollerModel() has not loaded stroller.glb");
  const object = looks[made++ % looks.length].clone(true);
  const part = (name: string) => {
    const o = object.getObjectByName(name);
    if (!o) throw new Error(`stroller.glb has no ${name}`);
    return o;
  };
  return {
    object,
    casters: [part("StrollerCasterL"), part("StrollerCasterR")],
    frontWheels: [part("StrollerFrontWheelL"), part("StrollerFrontWheelR")],
    rearWheels: [part("StrollerRearWheelL"), part("StrollerRearWheelR")],
  };
}
