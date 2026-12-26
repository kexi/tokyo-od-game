import {
  Euler,
  Group,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Material,
  type Object3D,
} from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import { z } from "zod";
import { warn } from "../log";
import { sharedDraco } from "../render/draco";
import { detailVehicle } from "../game/vehicleDetail";
import type { HumanModel } from "./human";
import {
  BICYCLE_CRANK_PARK_RATE,
  BICYCLE_FOOT_DOWN_AHEAD,
  BICYCLE_FOOT_DOWN_LEAN,
  BICYCLE_FOOT_DOWN_REACH,
  BICYCLE_FOOT_DOWN_S,
  BICYCLE_FOOT_DOWN_SLIDE,
} from "./streetLifeAssumptions";

/**
 * The bicycles of the street (ママチャリ and クロスバイク): public/models/bicycle.glb from
 * scripts/blender/bicycle.py (knowledge/street-characters-blender.md). One glb holds both variants
 * as node trees, `CityBike` and `SportBike`, whose origins are the pivots (steering axis, axles,
 * bottom bracket, pedal spindles). Each root's extras (`userData.bicycle`) carry the wheel radius,
 * the gear ratio and the rider's pose for the jointed human of human.glb, solved in Blender:
 * where the person's root goes, the body's lean, the arm angles, and the thigh and shin angles at
 * 24 points of one pedal turn.
 *
 * How a bicycle is built: the variant's node tree is cloned (geometry and the template materials
 * shared), inside two groups: `object`, which the owner moves and turns (TrafficAI writes its
 * rotation every frame), and `tilt` inside it, which leans the bike when the rider puts a foot down.
 * The rider is a HumanModel from createHuman (height 1: the pose was solved for that skeleton) put
 * under `tilt` at the extras' root offset.
 *
 * How it moves: rideBicycle turns the wheels by distance / radius and the crank by the wheel's
 * angle / gear ratio (not while freewheeling), keeps the pedals level (−crank), steers the Steer
 * node about its tilted axis (rotation.y) and reads the legs off the 24-point table. With a foot
 * down the rider slides forward off the saddle, the bike leans left, and the limbs are solved with
 * the same two-link IK as bicycle.py (left sole on the ground, right on its pedal, hands on the
 * grips).
 *
 * Why not one createVehicle-style clone of the whole glb: the file holds two bikes standing on the
 * same spot. Why not bake the pedalling into a glTF animation: the human is a separate model, and
 * the crank must stop while the rider freewheels.
 */

export const BICYCLE_VARIANTS = ["city", "sport"] as const;
export type BicycleVariant = (typeof BICYCLE_VARIANTS)[number];
/** The node-name prefix of each variant in bicycle.glb. */
const PREFIX: Record<BicycleVariant, string> = { city: "City", sport: "Sport" };

/**
 * The bicycle with its rider as a box (m), for a body and for TrafficAI's spacing: the ママチャリ is
 * 1.845 × 0.556 m (bicycle.py's bounds), within 普通自転車's 1.9 × 0.6 m (施行規則第9条の2の2).
 * The height covers the rider's hair: the corners of human.glb's head and hair bounds (y up to
 * 1.795 m in the body frame) under the ママチャリ's lean come to 1.85 m at most
 * (tests/bicycleModel.test.ts works it out from the glb).
 */
export const BICYCLE_BOX = { length: 1.85, width: 0.6, height: 1.85 } as const;

// The foot-down pose's numbers have no source: src/world/streetLifeAssumptions.ts says why.
const FOOT_DOWN_LEAN = BICYCLE_FOOT_DOWN_LEAN.value;
const FOOT_DOWN_SLIDE = BICYCLE_FOOT_DOWN_SLIDE.value;
const FOOT_DOWN_AHEAD = BICYCLE_FOOT_DOWN_AHEAD.value;
const FOOT_DOWN_REACH = BICYCLE_FOOT_DOWN_REACH.value;
const FOOT_DOWN_S = BICYCLE_FOOT_DOWN_S.value;
const CRANK_PARK_RATE = BICYCLE_CRANK_PARK_RATE.value;

/**
 * human.py's limbs in the body frame, as (dy, dz) from each joint to the next (they only turn about
 * X): bicycle.py solves the pose with the same numbers. The hip pivot is 0.86 above the root and
 * the shoulder 1.40; the shin runs to the sole under the ball of the foot.
 */
export const RIDER_LIMBS = {
  hipY: 0.86,
  shoulderX: 0.185,
  shoulderY: 1.4,
  thigh: [-0.42, 0.012],
  shin: [-0.44, 0.043],
  upperArm: [-0.27, 0],
  forearm: [-0.315, 0],
} as const;

const num = z.number();
const vec3 = z.tuple([num, num, num]);
const cycle = z.array(num).length(24);

/** The extras bicycle.py writes on each `<V>Bike` node (`userData.bicycle`). */
const SpecSchema = z.object({
  wheelRadius: num.positive(),
  wheelbase: num.positive(),
  crankLength: num.positive(),
  ratio: num.positive(),
  steerAxisTilt: num,
  rider: z.object({
    rootOffset: vec3,
    bodyLean: num,
    UpperArm: num,
    Forearm: num,
    grip: vec3,
    hip: vec3,
    pedalTreadAboveSpindle: num,
    pedalCycle: z.object({ crank: cycle, ThighL: cycle, ShinL: cycle, ThighR: cycle, ShinR: cycle }),
  }),
});
export type BicycleSpec = z.infer<typeof SpecSchema>;
export type PedalCycle = BicycleSpec["rider"]["pedalCycle"];

/** A variant's extras, checked (throws, naming what is missing). */
export function parseBicycleSpec(raw: unknown): BicycleSpec {
  return SpecSchema.parse(raw);
}

type Template = { root: Object3D; spec: BicycleSpec };
const templates = new Map<BicycleVariant, Template>();

/**
 * Registers both variants from a loaded bicycle.glb scene (the loader, and tests with a stand-in
 * scene). The variant roots stay in the loaded scene, which is never drawn: each bike is a clone.
 */
export function registerBicycleModels(scene: Object3D): void {
  for (const variant of BICYCLE_VARIANTS) {
    const root = scene.getObjectByName(`${PREFIX[variant]}Bike`);
    if (!root) throw new Error(`bicycle.glb has no ${PREFIX[variant]}Bike`);
    const spec = parseBicycleSpec((root.userData as { bicycle?: unknown }).bicycle);
    root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      o.userData.shared = true; // template geometry: never dispose per bike
    });
    templates.set(variant, { root, spec });
  }
}

/** Loads bicycle.glb once. A failure is logged and leaves the bicycles out (hasBicycleModel false). */
export async function loadBicycleModels(): Promise<void> {
  try {
    const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
    const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/bicycle.glb`);
    detailVehicle(gltf.scene, "bicycle");
    registerBicycleModels(gltf.scene);
  } catch (error) {
    templates.clear();
    warn("bicycle_model_failed", { error: String(error) });
  }
}

export function hasBicycleModel(variant: BicycleVariant = "city"): boolean {
  return templates.has(variant);
}

/** A variant's numbers from the glb (null before it has loaded). */
export function bicycleSpec(variant: BicycleVariant): BicycleSpec | null {
  return templates.get(variant)?.spec ?? null;
}

/** Where the bike's moving parts are (radians), set by rideBicycle or by hand before poseBicycle. */
export type BicyclePose = {
  /** Both wheels' rotation.x: + rolls forward. */
  wheelAngle: number;
  /** The crank's rotation.x: 0 = right crank forward, + = pedalling forward. */
  crank: number;
  /** Front wheel's steering angle about the steering axis (rotation.y of Steer; + = left). */
  steer: number;
  /** Wanted: stopped with the left foot on the ground (rideBicycle eases footDownShare to it). */
  isFootDown: boolean;
  /** 0 riding … 1 the left foot on the ground: the pose in between is a blend of the two. */
  footDownShare: number;
};

export type BicycleModel = {
  /** Moved and turned by the owner; feet and wheels at y = 0, facing +Z. */
  object: Group;
  /** Inside `object`: leans the bike and the rider (rotation.z) with a foot down. */
  tilt: Group;
  variant: BicycleVariant;
  spec: BicycleSpec;
  steer: Object3D;
  frontWheel: Object3D;
  rearWheel: Object3D;
  crank: Object3D;
  /** [right, left], like HumanModel's limbs. */
  pedals: [Object3D, Object3D];
  /** Lamp materials of this bike alone (HeadLamp, Reflector, PedalReflector), lit at night. */
  lamps: Map<string, MeshStandardMaterial>;
  rider: HumanModel | null;
  pose: BicyclePose;
};

const LAMP_NAMES = new Set(["HeadLamp", "Reflector", "PedalReflector"]);
/** Frame paint by colour, shared by every bike painted the same (like the people's tints). */
const painted = new Map<string, Material>();

function paint(m: Material, color: number): Material {
  const key = `${m.name}:${color}`;
  let p = painted.get(key);
  if (!p) {
    const c = (m as MeshStandardMaterial).clone();
    c.color.setHex(color);
    p = c;
    painted.set(key, p);
  }
  return p;
}

/**
 * A bicycle of its own (null before bicycle.glb has loaded). `color`: the frame paint (CityPaint /
 * SportPaint), else the glb's. Its lamps start dark.
 */
export function createBicycle(variant: BicycleVariant, color?: number): BicycleModel | null {
  const t = templates.get(variant);
  if (!t) return null;
  const prefix = PREFIX[variant];
  const frame = t.root.clone(true);
  const lamps = new Map<string, MeshStandardMaterial>();
  frame.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const mats = [o.material].flat() as Material[];
    const mapped = mats.map((m) => {
      const isPaint = color !== undefined && m.name === `${prefix}Paint`;
      if (isPaint) return paint(m, color);
      const isLamp = LAMP_NAMES.has(m.name) && m instanceof MeshStandardMaterial;
      if (!isLamp) return m;
      let own = lamps.get(m.name);
      if (!own) {
        own = m.clone();
        lamps.set(m.name, own);
      }
      return own;
    });
    o.material = Array.isArray(o.material) ? mapped : mapped[0];
  });
  const part = (name: string) => {
    const o = frame.getObjectByName(`${prefix}${name}`);
    if (!o) throw new Error(`bicycle.glb has no ${prefix}${name}`);
    return o;
  };
  const object = new Group();
  const tilt = new Group();
  object.add(tilt);
  tilt.add(frame);
  const bike: BicycleModel = {
    object,
    tilt,
    variant,
    spec: t.spec,
    steer: part("Steer"),
    frontWheel: part("FrontWheel"),
    rearWheel: part("RearWheel"),
    crank: part("Crank"),
    pedals: [part("PedalR"), part("PedalL")],
    lamps,
    rider: null,
    pose: { wheelAngle: 0, crank: 0, steer: 0, isFootDown: false, footDownShare: 0 },
  };
  setBicycleLamps(bike, false);
  return bike;
}

/** Headlamp and reflectors lit (night: 法第52条・第63条の9第2項) or dark. */
export function setBicycleLamps(bike: BicycleModel, isLit: boolean): void {
  for (const [name, m] of bike.lamps) {
    // The reflectors glow in their own colour: there is no light of the other cars to bounce.
    const isHeadLamp = name === "HeadLamp";
    if (!isHeadLamp) m.emissive.copy(m.color);
    const litIntensity = isHeadLamp ? 1.5 : 0.5;
    m.emissiveIntensity = isLit ? litIntensity : 0;
  }
}

/** Frees what one bike owns (its lamp materials). The rider is the caller's (disposeHuman). */
export function disposeBicycle(bike: BicycleModel): void {
  for (const m of bike.lamps.values()) m.dispose();
}

// ---------------------------------------------------------------- the rider

const TAU = 2 * Math.PI;
/** An angle in (−π, π]. */
const wrapPi = (a: number) => a - TAU * Math.round(a / TAU);

/** Crank angle for a wheel angle: the wheel turns `ratio` (chainring / sprocket) times per crank turn. */
export function crankFor(wheelAngle: number, ratio: number): number {
  return wheelAngle / ratio;
}

/** The thigh and shin angles at `crank`, between the table's 24 points (it closes on itself). */
export function legAngles(
  table: PedalCycle,
  crank: number,
): { thighL: number; shinL: number; thighR: number; shinR: number } {
  const step = TAU / table.crank.length;
  const u = (((crank % TAU) + TAU) % TAU) / step;
  const k = Math.floor(u) % table.crank.length;
  const next = (k + 1) % table.crank.length;
  const f = u - Math.floor(u);
  const at = (a: number[]) => a[k] + wrapPi(a[next] - a[k]) * f;
  return {
    thighL: at(table.ThighL),
    shinL: at(table.ShinL),
    thighR: at(table.ThighR),
    shinR: at(table.ShinR),
  };
}

type YZ = readonly [number, number];

/**
 * Joint angles (rotation.x of the upper and the lower part) putting the end of `b0` on `target`;
 * bicycle.py's ik2. root and target are (y, z) in the body frame, a0 and b0 the rest vectors,
 * bend +1 for a knee, −1 for an elbow. Out of reach, the limb points straight at the target.
 */
export function solveLimb(root: YZ, target: YZ, a0: YZ, b0: YZ, bend: 1 | -1): [number, number] {
  const l1 = Math.hypot(a0[0], a0[1]);
  const l2 = Math.hypot(b0[0], b0[1]);
  const dy = target[0] - root[0];
  const dz = target[1] - root[1];
  const d = Math.hypot(dy, dz);
  const c = Math.max(-1, Math.min(1, (d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2)));
  const gamma = bend * Math.acos(c);
  const t2 = gamma - (Math.atan2(b0[1], b0[0]) - Math.atan2(a0[1], a0[0]));
  const wy = a0[0] + b0[0] * Math.cos(t2) - b0[1] * Math.sin(t2);
  const wz = a0[1] + b0[0] * Math.sin(t2) + b0[1] * Math.cos(t2);
  return [wrapPi(Math.atan2(dz, dy) - Math.atan2(wz, wy)), wrapPi(t2)];
}

/** A bike-frame (y, z) point in the body frame of a root at `root` leaned by `lean`. */
function toBody(p: YZ, root: YZ, lean: number): YZ {
  const dy = p[0] - root[0];
  const dz = p[1] - root[1];
  const c = Math.cos(-lean);
  const s = Math.sin(-lean);
  return [dy * c - dz * s, dy * s + dz * c];
}

/**
 * Puts a person on the bike: their root at the extras' offset under `tilt`, the body leaned, the
 * hands on the grips and the feet on the pedals at the bike's crank. The person must have height
 * 1 (createHuman's default): the pose was solved for that skeleton.
 */
export function mountRider(bike: BicycleModel, human: HumanModel): void {
  bike.rider = human;
  human.umbrella.visible = false; // 傘差し運転はしない（東京都道路交通規則 第8条第3号）
  human.body.position.set(0, 0, 0);
  human.body.rotation.set(bike.spec.rider.bodyLean, 0, 0);
  // The pose was solved with the sole square to the shin; the next walk starts from standing.
  for (const f of human.feet ?? []) f.rotation.set(0, 0, 0);
  human.stepping = 0;
  bike.tilt.add(human.root);
  poseBicycle(bike);
}

/** The horizontal crank nearer to `crank`: 0 (right pedal forward) or π (left pedal forward). */
export function parkedCrank(crank: number): number {
  return Math.abs(wrapPi(crank)) <= Math.PI / 2 ? 0 : Math.PI;
}

/**
 * Moves the bike on by one frame: `distanceM` rolled in `dtS` seconds, steering, pedalling or
 * freewheeling, and whether the rider wants a foot down. Stopping, the rider first turns the crank
 * level (backpedalling to the nearer horizontal at CRANK_PARK_RATE) and only then lowers the left
 * foot over FOOT_DOWN_S; riding off, the foot comes up over the same time.
 * Why level the crank first: with it near vertical the left pedal sits in the line of the lowered
 * left leg (about 75–105° and 265–295° on the ママチャリ), and the leg went through it.
 */
export function rideBicycle(
  bike: BicycleModel,
  step: { distanceM: number; dtS: number; steer: number; isPedalling: boolean; isFootDown: boolean },
): void {
  const pose = bike.pose;
  const turn = step.distanceM / bike.spec.wheelRadius;
  pose.wheelAngle = wrapPi(pose.wheelAngle + turn);
  pose.steer = step.steer;
  pose.isFootDown = step.isFootDown;
  const ease = step.dtS / FOOT_DOWN_S;
  if (!step.isFootDown) {
    if (step.isPedalling) pose.crank = wrapPi(pose.crank + crankFor(turn, bike.spec.ratio));
    pose.footDownShare = Math.max(0, pose.footDownShare - ease);
    poseBicycle(bike);
    return;
  }
  const gap = wrapPi(parkedCrank(pose.crank) - pose.crank);
  const most = CRANK_PARK_RATE * step.dtS;
  pose.crank = wrapPi(pose.crank + Math.max(-most, Math.min(most, gap)));
  const isLevel = Math.abs(gap) <= most;
  if (isLevel) pose.footDownShare = Math.min(1, pose.footDownShare + ease);
  poseBicycle(bike);
}

/**
 * Holds a still pose at once (a placed bike, a test): riding, or stopped with the crank level and
 * the left foot on the ground. rideBicycle is the eased way for a moving bike.
 */
export function holdFootDown(bike: BicycleModel, isFootDown: boolean): void {
  bike.pose.isFootDown = isFootDown;
  bike.pose.footDownShare = isFootDown ? 1 : 0;
  if (isFootDown) bike.pose.crank = parkedCrank(bike.pose.crank);
  poseBicycle(bike);
}

/** An arm's angles: the upper arm's rotation.x (pitch) and .z (roll), the forearm's rotation.x. */
type ArmAngles = { pitch: number; roll: number; elbow: number };
/** A rider's pose: the root's (y, z), the arms and each leg's two joint angles, [right, left]. */
type LimbPose = { root: YZ; arms: [ArmAngles, ArmAngles]; legs: [YZ, YZ] };

/** Sets every node and the rider's limbs from `bike.pose`. */
export function poseBicycle(bike: BicycleModel): void {
  const { wheelAngle, crank, steer, footDownShare } = bike.pose;
  bike.frontWheel.rotation.x = wheelAngle;
  bike.rearWheel.rotation.x = wheelAngle;
  bike.crank.rotation.x = crank;
  for (const pedal of bike.pedals) pedal.rotation.x = -crank;
  // The Steer node's fixed rotation.x tilts its +Y onto the steering axis; three's Euler XYZ is
  // Rx·Ry·Rz, so rotation.y turns it about that axis.
  bike.steer.rotation.y = steer;
  bike.tilt.rotation.z = -FOOT_DOWN_LEAN * footDownShare; // the bike's left is +X
  const human = bike.rider;
  if (!human) return;
  const riding = ridingPose(bike);
  const hasFootDown = footDownShare > 0;
  const pose = hasFootDown ? blendPose(riding, footDownPose(bike, human), footDownShare) : riding;
  human.root.position.set(bike.spec.rider.rootOffset[0], pose.root[0], pose.root[1]);
  for (const k of [0, 1] as const) {
    human.arms[k].rotation.set(pose.arms[k].pitch, 0, pose.arms[k].roll);
    human.forearms[k].rotation.set(pose.arms[k].elbow, 0, 0);
    human.legs[k].rotation.set(pose.legs[k][0], 0, 0);
    human.shins[k].rotation.set(pose.legs[k][1], 0, 0);
  }
}

/** The pose `t` of the way from `a` to `b` (positions straight, angles the short way round). */
function blendPose(a: LimbPose, b: LimbPose, t: number): LimbPose {
  const mix = (p: number, q: number) => p + (q - p) * t;
  const turn = (p: number, q: number) => p + wrapPi(q - p) * t;
  const angles = (p: YZ, q: YZ): YZ => [turn(p[0], q[0]), turn(p[1], q[1])];
  const arm = (p: ArmAngles, q: ArmAngles): ArmAngles => ({
    pitch: turn(p.pitch, q.pitch),
    roll: turn(p.roll, q.roll),
    elbow: turn(p.elbow, q.elbow),
  });
  return {
    root: [mix(a.root[0], b.root[0]), mix(a.root[1], b.root[1])],
    arms: [arm(a.arms[0], b.arms[0]), arm(a.arms[1], b.arms[1])],
    legs: [angles(a.legs[0], b.legs[0]), angles(a.legs[1], b.legs[1])],
  };
}

const tmp = { rest: new Quaternion(), turned: new Quaternion(), euler: new Euler() };

/**
 * Where the grip on `side` (+1 left, −1 right) is with the handlebar turned by the bike's steer, in
 * the bike's frame: the extras' grip carried about the steering axis with the Steer node.
 */
export function steeredGrip(bike: BicycleModel, side: 1 | -1): Vector3 {
  const g = bike.spec.rider.grip;
  const pivot = bike.steer.position;
  const tilt = bike.steer.rotation.x;
  tmp.rest.setFromEuler(tmp.euler.set(tilt, 0, 0));
  tmp.turned.setFromEuler(tmp.euler.set(tilt, bike.pose.steer, 0));
  return new Vector3(side * g[0], g[1], g[2])
    .sub(pivot)
    .applyQuaternion(tmp.rest.invert())
    .applyQuaternion(tmp.turned)
    .add(pivot);
}

/**
 * The arm reaching a hand to `target` (x, y, z from the shoulder, in the body frame): the elbow
 * bends the forearm in the upper arm's own plane (rotation.x, as everywhere else), the upper arm
 * rolls that plane sideways (rotation.z) and pitches it forward (rotation.x). three's Euler XYZ
 * puts the hand at Rx(pitch)·Rz(roll)·q, q being the bent arm in its plane: the roll sets the
 * hand's x (Rx keeps x) and the pitch turns the rest onto the target's (y, z).
 * Why the roll: turning the handlebar moves a grip sideways as well as fore and aft (7 cm at
 * 0.45 rad on the ママチャリ), and an arm kept upright left the hand off it.
 */
export function solveArm(target: Vector3): ArmAngles {
  const l1 = -RIDER_LIMBS.upperArm[0];
  const l2 = -RIDER_LIMBS.forearm[0];
  const d = Math.min(l1 + l2 - 1e-6, target.length());
  const c = Math.max(-1, Math.min(1, (d * d - l1 * l1 - l2 * l2) / (2 * l1 * l2)));
  const elbow = -Math.acos(c); // the forearm bends forward (negative rotation.x)
  const qy = -l1 - l2 * Math.cos(elbow);
  const qz = -l2 * Math.sin(elbow);
  const roll = Math.asin(Math.max(-1, Math.min(1, target.x / -qy)));
  const pitch = Math.atan2(target.z, target.y) - Math.atan2(qz, qy * Math.cos(roll));
  return { pitch: wrapPi(pitch), roll, elbow };
}

const held = { at: new Vector3(), turn: new Quaternion() };

/**
 * Puts hand `k` (0 right, 1 left) at `target`, in the frame of the person's root: what they push stays
 * in the hand while the body sways, turns and rises with the walk (animateHuman).
 */
export function reachFor(human: HumanModel, k: 0 | 1, target: Vector3): void {
  const { position, quaternion, scale } = human.body;
  const at = held.at.copy(target).sub(position).applyQuaternion(held.turn.copy(quaternion).invert());
  at.x = at.x / scale.x - (k === 0 ? -1 : 1) * RIDER_LIMBS.shoulderX;
  at.y -= RIDER_LIMBS.shoulderY;
  const arm = solveArm(at);
  human.arms[k].rotation.set(arm.pitch, 0, arm.roll);
  human.forearms[k].rotation.set(arm.elbow, 0, 0);
}

/** Each arm onto its own grip as the handlebar turns (solveArm in the leaned body's frame). */
function armsOnGrips(bike: BicycleModel, root: YZ): [ArmAngles, ArmAngles] {
  const lean = bike.spec.rider.bodyLean;
  const shoulderX = RIDER_LIMBS.shoulderX;
  const arm = (side: 1 | -1): ArmAngles => {
    const g = steeredGrip(bike, side);
    const [bodyY, bodyZ] = toBody([g.y, g.z], root, lean);
    return solveArm(new Vector3(g.x - side * shoulderX, bodyY - RIDER_LIMBS.shoulderY, bodyZ));
  };
  return [arm(-1), arm(1)];
}

/** Seated and pedalling: the legs off the 24-point table at the crank, the hands on the grips. */
function ridingPose(bike: BicycleModel): LimbPose {
  const r = bike.spec.rider;
  const root: YZ = [r.rootOffset[1], r.rootOffset[2]];
  const legs = legAngles(r.pedalCycle, bike.pose.crank);
  return {
    root,
    arms: armsOnGrips(bike, root),
    legs: [
      [legs.thighR, legs.shinR],
      [legs.thighL, legs.shinL],
    ],
  };
}

/**
 * Stopped with the left foot down: the rider slides forward and as low as the leg needs to reach
 * the ground under the leaned bike, the right sole stays on its pedal and the hands on the grips.
 * Why slide off the saddle: from it the sole hangs 3–6 cm above the ground (the saddle is set for
 * a bent knee at the bottom of the stroke, bicycle.py), and leaning the bike far enough to reach
 * would take 20–35°.
 */
function footDownPose(bike: BicycleModel, human: HumanModel): LimbPose {
  const r = bike.spec.rider;
  const lean = r.bodyLean;
  const hipX = Math.abs(human.legs[1].position.x);
  // Under the bike's left lean, y = hipX·tan(lean) in the tilted frame is the ground at the foot.
  const groundY = hipX * Math.tan(FOOT_DOWN_LEAN);
  const legReach =
    Math.hypot(RIDER_LIMBS.thigh[0], RIDER_LIMBS.thigh[1]) +
    Math.hypot(RIDER_LIMBS.shin[0], RIDER_LIMBS.shin[1]);
  const reach = legReach * FOOT_DOWN_REACH;
  const hipZ = r.hip[2] + FOOT_DOWN_SLIDE;
  const highestHip = groundY + Math.sqrt(reach * reach - FOOT_DOWN_AHEAD * FOOT_DOWN_AHEAD);
  const drop = Math.min(0, highestHip - r.hip[1]);
  const root: YZ = [r.rootOffset[1] + drop, r.rootOffset[2] + FOOT_DOWN_SLIDE];
  const hip: YZ = [RIDER_LIMBS.hipY, 0];
  const left = solveLimb(
    hip,
    toBody([groundY, hipZ + FOOT_DOWN_AHEAD], root, lean),
    RIDER_LIMBS.thigh,
    RIDER_LIMBS.shin,
    1,
  );
  // The right pedal's tread: the spindle on the crank circle, the tread above it (pedals stay level).
  const crankY = bike.crank.position.y;
  const crankZ = bike.crank.position.z;
  const lc = bike.spec.crankLength;
  const tread: YZ = [
    crankY - lc * Math.sin(bike.pose.crank) + r.pedalTreadAboveSpindle,
    crankZ + lc * Math.cos(bike.pose.crank),
  ];
  const right = solveLimb(hip, toBody(tread, root, lean), RIDER_LIMBS.thigh, RIDER_LIMBS.shin, 1);
  return { root, arms: armsOnGrips(bike, root), legs: [right, left] };
}
