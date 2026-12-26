import {
  Euler,
  Group,
  Mesh,
  MeshStandardMaterial,
  type Material,
  type Object3D,
  Quaternion,
  Vector3,
} from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import { sharedDraco } from "../render/draco";
import { BodyPose, prepareBody, wearBody } from "./body";
import { detailClothing } from "./clothDetail";
import { type Foot, footAt, HIP_HEIGHT, hipRise, type Leg, runShare, solveLeg, strideLength } from "./gait";
import { lookFor, PLAIN_LOOK, type HumanLook } from "./humanLook";
import { canopyCloth, gearParts } from "./streetGear";

export type HumanColors = { shirt: number; pants: number; skin: number; hair: number; umbrella: number };

export type HumanModel = {
  root: Group;
  /** Everything above the feet's ground contact; bobs while walking. */
  body: Group;
  /** [right, left]: thighs pivot at the hips, shins (their children) at the knees. */
  legs: [Group, Group];
  shins: [Group, Group];
  /** [right, left]: upper arms pivot at the shoulders, forearms (their children) at the elbows. */
  arms: [Group, Group];
  forearms: [Group, Group];
  /** [right, left]: the feet pivot at the ankles (children of the shins). A model may have none. */
  feet?: [Group, Group];
  umbrella: Group;
  /** A skirt, widened front and back with the step (its origin is the waist). */
  skirt?: Object3D;
  /** How far (rad) the arms hang out from the sides: the figure's shoulders are inside its hips' width. */
  splay?: number;
  /** How far into a walk they are (0 standing … 1 walking); animateHuman moves it on. */
  stepping?: number;
};

/**
 * Pedestrians modelled in Blender by scripts/blender/human.py (public/models/human.glb): three
 * tops and trousers in two cuts, each one skin from shoulder to hand and from waist to foot that
 * bends at the joints (body.ts), a skirt, two heads, five heads of hair and a backpack. humanLook.ts
 * says who wears what. Textures are white-based, so each person's colours are material tints.
 */
const BODIES = ["Upper", "UpperKnit", "UpperJacket", "Lower", "LowerSlim"] as const;
const PARTS = [
  ...BODIES,
  "Skirt",
  "Head",
  "HeadSoft",
  "HairShort",
  "HairCrop",
  "HairBob",
  "HairLong",
  "HairBun",
  "Backpack",
] as const;
type PartName = (typeof PARTS)[number];
let parts: Record<PartName, Object3D> | null = null;

/** Loads human.glb once; createHuman needs it to have resolved. */
export async function loadHumanModels(): Promise<void> {
  const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
  const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/human.glb`);
  detailClothing(gltf.scene);
  const found = {} as Record<PartName, Object3D>;
  for (const name of PARTS) {
    const o = gltf.scene.getObjectByName(name);
    if (!o) throw new Error(`human.glb has no ${name}`);
    o.removeFromParent();
    o.traverse((m) => {
      if (m instanceof Mesh) {
        m.castShadow = true;
        m.userData.shared = true; // template geometry: never dispose per person
      }
    });
    found[name] = o;
  }
  for (const name of BODIES) prepareBody(found[name]);
  parts = found;
}

// Tinted copies of the template materials, shared by everyone wearing the same colour.
const tinted = new Map<string, Material>();
function tint(m: Material, colors: HumanColors, look: Readonly<HumanLook>): Material {
  const color = {
    Skin: colors.skin,
    Shirt: colors.shirt,
    Knit: colors.shirt,
    Jacket: look.suit ?? colors.shirt,
    Pants: look.skirt ? look.tights : (look.suit ?? colors.pants),
    Skirt: colors.pants,
    Shoes: look.shoes,
    Hair: colors.hair,
    Bag: look.bag,
  }[m.name];
  if (color === undefined) return m; // the shirt and tie behind a jacket keep their own colours
  const key = `${m.name}:${color}:${m.positionNode ? "bends" : "rigid"}`;
  let t = tinted.get(key);
  if (!t) {
    const c = (m as MeshStandardMaterial).clone();
    c.color.setHex(color);
    t = c;
    tinted.set(key, t);
  }
  return t;
}

const ARM_SPLAY = 0.06;

/** The pivots of figure.py's figure, right (−X) first; body.py's ankles. */
const PIVOTS = {
  shoulder: [0.185, 1.4, 0],
  elbow: [0, -0.27, 0],
  hip: [0.095, 0.86, 0],
  knee: [0, -0.42, 0.012],
  ankle: [0, -0.355, -0.016],
} as const;

/**
 * How an umbrella is held: the right elbow by the ribs, the hand up in front of the shoulder, and the shaft
 * leaning back and in from there so that the canopy is over the head, not beside it. `at` puts the grip of
 * street_gear.glb's Umbrella (its shaft on x = z = 0) in the curl of the hand, which is 0.315 m below the elbow.
 */
export const UMBRELLA = (() => {
  const [arm, forearm] = [-0.2, -2.1];
  const lean = new Euler(-0.27, 0, -0.12);
  const turned = (x: number, y: number, z: number, by: Euler) =>
    new Vector3(x, y, z).applyQuaternion(new Quaternion().setFromEuler(by));
  const [x, y, z] = PIVOTS.shoulder;
  const hand = turned(0.028, -0.315, 0, new Euler(forearm, 0, 0)).add(new Vector3(...PIVOTS.elbow));
  const at = turned(hand.x, hand.y, hand.z, new Euler(arm, 0, -ARM_SPLAY))
    .add(new Vector3(-x, y, z))
    .sub(turned(0, 1.43, 0, lean));
  return { arm, forearm, lean, at };
})();

/** A person's joints, hanging from one another: what every pose turns, and what the body bends by. */
export function createJoints() {
  const body = new Group();
  const pair = (at: readonly [number, number, number], parents: readonly [Group, Group]): [Group, Group] => {
    const [right, left] = [new Group(), new Group()];
    right.position.set(-at[0], at[1], at[2]);
    left.position.set(at[0], at[1], at[2]);
    parents[0].add(right);
    parents[1].add(left);
    return [right, left];
  };
  const arms = pair(PIVOTS.shoulder, [body, body]);
  const forearms = pair(PIVOTS.elbow, arms);
  const legs = pair(PIVOTS.hip, [body, body]);
  const shins = pair(PIVOTS.knee, legs);
  const feet = pair(PIVOTS.ankle, shins);
  return { body, arms, forearms, legs, shins, feet };
}

/**
 * Person (~1.76 m × height) with pivoting limbs for a walk cycle. Feet at y = 0, facing +Z. `variant` is
 * whose look they have (humanLook.ts lookFor); without one, the plain figure in the given colours.
 */
export function createHuman(
  colors: HumanColors,
  height = 1,
  variant?: number,
  options: { rides?: boolean } = {},
): HumanModel {
  if (!parts) throw new Error("loadHumanModels() has not finished");
  const template = parts;
  const look = variant === undefined ? PLAIN_LOOK : lookFor(variant, options.rides);
  const root = new Group();
  const { arms, forearms, legs, shins, feet, body } = createJoints();
  root.add(body);
  const dye = (m: Material) => tint(m, colors, look);
  const clone = (name: PartName) => {
    const o = template[name].clone(true);
    o.traverse((m) => {
      if (m instanceof Mesh) m.material = dye(m.material as Material);
    });
    return o;
  };
  const pose = new BodyPose({ arms, forearms, legs, shins, feet });
  wearBody(template[`Upper${look.top}`], body, pose, dye);
  wearBody(template[`Lower${look.legs}`], body, pose, dye);
  body.add(clone(look.head), clone(look.hair));
  if (look.backpack) body.add(clone("Backpack"));
  const skirt = look.skirt ? clone("Skirt") : undefined;
  if (skirt) body.add(skirt);
  body.scale.x = look.width;

  const umbrella = new Group();
  for (const { geometry, material } of gearParts("Umbrella")) {
    const isCloth = material.name === "Canopy";
    const part = new Mesh(geometry, isCloth ? canopyCloth(colors.umbrella) : material);
    part.castShadow = isCloth;
    part.userData.shared = true;
    umbrella.add(part);
  }
  umbrella.position.copy(UMBRELLA.at);
  umbrella.rotation.copy(UMBRELLA.lean);
  umbrella.visible = false;
  body.add(umbrella); // the arm that holds it is the body's: they sway together

  root.scale.setScalar(height);
  return { root, body, legs, shins, arms, forearms, feet, umbrella, skirt, splay: ARM_SPLAY };
}

/** How much of a walk is taken up, or let go, per frame: from standing to a full stride in ten. */
const STEP_IN = 0.1;
/** How a person standing still holds the joints (rad): the knees and ankles all but straight, the elbows a little bent. */
const STANDING = { knee: 0.03, ankle: -0.03, elbow: -0.12 } as const;
const foot: Foot = { ahead: 0, up: 0, pitch: 0 };
const leg: Leg = { thigh: 0, shin: 0, foot: 0 };

/**
 * Walk (and run) cycle at `phase` (radians, one stride of both legs per 2π: gait.ts phasePerMetre says how far a
 * metre takes it); speed in m/s. The legs are gait.ts's: the foot stands still on the ground while the
 * body goes over it, and heel, knee and hip follow one another. The hips turn with the leading leg and
 * lean over the standing one; the arms swing against the legs, the elbows bending a moment after the
 * shoulders, more so when running. Starting and stopping go through the stance between.
 */
export function animateHuman(h: HumanModel, phase: number, speed: number, holdingUmbrella: boolean): void {
  const wanted = speed > 0.05 ? 1 : 0;
  const before = h.stepping ?? wanted;
  const going = before + Math.max(-STEP_IN, Math.min(STEP_IN, wanted - before));
  h.stepping = going;
  const run = runShare(speed);
  // The legs' lengths are the person's: a short one's steps are long for them.
  const stride = strideLength(speed) / (h.root.scale.y || 1);
  const sway = going * 0.016 * (1 - run) * Math.cos(phase);
  const lean = going * run * 0.13;
  const swing = going * Math.min(0.75, 0.2 + speed * 0.12);
  for (const k of [0, 1] as const) {
    const p = phase + k * Math.PI;
    // The right heel comes down at a quarter turn: both legs together at 0 and π, as it has been.
    const turns = p / (2 * Math.PI) - 0.25;
    const t = turns - Math.floor(turns);
    solveLeg(footAt(t, stride, run, foot), hipRise(t, run, stride), leg);
    // Positive rotation.x moves a hanging limb backward (toward −Z). The feet stay where the hips
    // have swayed from.
    h.legs[k].rotation.set(going * leg.thigh - lean, 0, -sway / 0.82);
    h.shins[k].rotation.x = STANDING.knee + going * (leg.shin - STANDING.knee);
    h.feet?.[k].rotation.set(STANDING.ankle + going * (leg.foot - STANDING.ankle), 0, 0);
    const forward = -Math.sin(p);
    const later = Math.max(0, 0.5 - 0.5 * Math.sin(p - 0.35));
    // Whole rotations, not just .x: poseFilming turns the arms about every axis.
    h.arms[k].rotation.set(
      -swing * (0.75 + run * 0.25) * forward + going * 0.06,
      0,
      (k === 0 ? -1 : 1) * (h.splay ?? 0),
    );
    // Forearms bend forward (negative); more on the forward swing and when running.
    h.forearms[k].rotation.set(STANDING.elbow - going * (0.1 + 0.32 * later ** 2 + run * 1.05), 0, 0);
  }
  if (h.skirt) {
    // As far out as the knee pushes it: the thigh is 0.42 m and 0.065 m thick, the hem's pleats 0.205 m deep.
    const widest = Math.max(Math.abs(h.legs[0].rotation.x), Math.abs(h.legs[1].rotation.x));
    const reach = 0.46 * Math.sin(widest) + 0.065;
    h.skirt.scale.z = Math.max(1, reach / 0.205);
  }
  if (holdingUmbrella) {
    h.arms[0].rotation.x = UMBRELLA.arm;
    h.forearms[0].rotation.x = UMBRELLA.forearm;
  }
  const turns = phase / (2 * Math.PI) - 0.25;
  // Leaning into a run about the hips, which stay over the feet.
  h.body.position.set(
    sway,
    going * hipRise(turns - Math.floor(turns), run, stride) + HIP_HEIGHT * (1 - Math.cos(lean)),
    -HIP_HEIGHT * Math.sin(lean),
  );
  h.body.rotation.set(lean, going * 0.06 * Math.sin(phase), 0);
  h.umbrella.visible = holdingUmbrella;
}

// ---------------------------------------------------------------- filming with a phone

/**
 * Where a phone held up to film sits, in the body's frame (before the height scale): in front of
 * the face, about 30 cm out, at the chin (1.527; the eyes are at 1.641), so the eyes look down onto it.
 */
export const FILM_GRIP = new Vector3(0, 1.52, 0.32);
// figure.py: the hand's centre is 0.585 below the shoulder and the elbow 0.27, so 0.315 from elbow.
const HAND_REACH = 0.315;
// Hand centres just beyond the phone's short ends (147 mm long in landscape), a little below and
// on the camera side: fingers wrap round the edges and the back, so the screen stays in view.
const GRIP_HAND = new Vector3(0.085, -0.025, 0.01);
// Where the phone comes from while it is being raised (taken out at chest height).
const PHONE_START = new Vector3(-0.1, 1.15, 0.22);
const DOWN = new Vector3(0, -1, 0);
// Phone axes (smartphone.glb: +Y top, +Z out of the screen) → body: screen toward the face (−Z),
// top to the person's left (+X), so it is held landscape with the camera toward +Z.
const LANDSCAPE = new Quaternion()
  .setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2)
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI));
const PORTRAIT = new Quaternion()
  .setFromAxisAngle(new Vector3(1, 0, 0), -0.5)
  .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI));
const tmp = {
  q: new Quaternion(),
  upper: new Quaternion(),
  fore: new Quaternion(),
  pitch: new Quaternion(),
  hand: new Vector3(),
  dir: new Vector3(),
  pole: new Vector3(),
  elbow: new Vector3(),
  v: new Vector3(),
};

/**
 * Filming pose: both forearms up, the hands on the ends of a phone held landscape in front of the
 * face, its camera toward the subject. `amount` (0…1) blends from whatever pose the arms are in
 * (raising and lowering it); `pitch` tilts the camera down (+) or up (−). The phone becomes a
 * child of the body. Each arm is a two-bone IK in the body's frame with the elbow dropping down
 * and out, the way people brace a phone.
 *
 * Why not baked poses from Blender: the phone follows the subject's height (pitch), and the arms
 * have to meet it wherever it is, so the pose is solved here each frame.
 */
export function poseFilming(h: HumanModel, phone: Object3D, amount: number, pitch: number): void {
  const t = Math.min(1, Math.max(0, amount));
  if (phone.parent !== h.body) h.body.add(phone);
  phone.visible = t > 0.15; // still in the pocket at first
  tmp.pitch.setFromAxisAngle(tmp.v.set(1, 0, 0), pitch);
  const held = tmp.q.copy(tmp.pitch).multiply(LANDSCAPE);
  phone.position.lerpVectors(PHONE_START, FILM_GRIP, t);
  phone.quaternion.slerpQuaternions(PORTRAIT, held, t);
  for (const k of [0, 1] as const) {
    const side = k === 0 ? -1 : 1; // [right (−X), left (+X)]
    const shoulder = h.arms[k].position;
    const a = h.forearms[k].position.length();
    const b = HAND_REACH;
    const hand = tmp.hand
      .set(side * GRIP_HAND.x, GRIP_HAND.y, GRIP_HAND.z)
      .applyQuaternion(tmp.pitch)
      .add(FILM_GRIP);
    const dir = tmp.dir.subVectors(hand, shoulder);
    const dist = Math.min(a + b - 1e-3, Math.max(Math.abs(a - b) + 1e-3, dir.length()));
    dir.normalize();
    // Law of cosines for the angle at the shoulder; the elbow goes toward the pole.
    const cosA = (a * a + dist * dist - b * b) / (2 * a * dist);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const pole = tmp.pole.set(side * 0.35, -1, 0.3);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const elbow = tmp.elbow
      .copy(shoulder)
      .addScaledVector(dir, a * cosA)
      .addScaledVector(pole, a * sinA);
    hand.copy(shoulder).addScaledVector(dir, dist);
    const upper = tmp.upper.setFromUnitVectors(DOWN, tmp.v.subVectors(elbow, shoulder).normalize());
    const fore = tmp.fore
      .setFromUnitVectors(DOWN, tmp.v.subVectors(hand, elbow).normalize())
      .premultiply(tmp.q.copy(upper).invert());
    h.arms[k].quaternion.slerp(upper, t);
    h.forearms[k].quaternion.slerp(fore, t);
  }
}

/** Frees what one person owns (the umbrella); body parts share the loaded templates. */
export function disposeHuman(h: HumanModel): void {
  h.root.traverse((o) => {
    if (o instanceof Mesh && !o.userData.shared) o.geometry.dispose();
  });
}
