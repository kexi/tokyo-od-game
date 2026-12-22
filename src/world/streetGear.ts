import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  type Material,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  type Object3D,
} from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import {
  abs,
  materialColor,
  mix,
  positionGeometry,
  positionWorld,
  smoothstep,
  texture,
  uv,
  varying,
  vec3,
  vec4,
} from "../gpu/shader";
import ballastUrl from "../../assets/ground/textures/ground_ballast.jpg?url";
import { warn } from "../log";
import { sharedDraco } from "../render/draco";
import { cityOrigin } from "./cityOrigin";
import { groundTile } from "./groundWear";
import { type Handled, wearByHand } from "./handledWear";
import { type LookPart, postParts } from "./postLook";
import { weathered } from "./streetWear";

/**
 * 街灯・踏切・消火栓・傘・駐車監視員の帽子と端末: public/models/street_gear.glb (scripts/blender/street_gear.py),
 * loaded once before the world is built (main.ts). Whoever stands them up takes a node's meshes from `gearParts`.
 */

/**
 * The nodes, and the box (middle and size, m) that stands in for each where the file is not loaded: in the tests, and
 * in a game that could not fetch it, whose crossings and lamps must still be seen.
 */
const NODES = {
  Lamp: { middle: [0, 5, 0], size: [0.18, 10, 0.18] },
  LampLens: { middle: [0, 9.955, 2], size: [0.32, 0.04, 0.72] },
  CrossingPost: { middle: [0, 1.8, 0], size: [0.14, 3.6, 0.14] },
  CrossingPostShort: { middle: [0, 1.15, 0], size: [0.12, 2.3, 0.12] },
  CrossingBoard: { middle: [0, 0, 0], size: [1.2, 0.2, 0.03] },
  CrossingLamps: { middle: [0, 0, 0], size: [1.05, 0.42, 0.18] },
  CrossingLens: { middle: [0, 0, 0], size: [0.27, 0.27, 0.02] },
  CrossingGate: { middle: [0, 0.55, 0], size: [0.4, 1.1, 0.35] },
  CrossingArm: { middle: [0.5, 0, 0], size: [1, 0.08, 0.06] },
  CrossingTrack: { middle: [0, 0.1, 0], size: [2, 0.18, 0.22] },
  Hydrant: { middle: [0, 0.4, 0], size: [0.26, 0.8, 0.26] },
  Umbrella: { middle: [0, 2.05, 0], size: [0.8, 0.05, 0.8] },
  WardenCap: { middle: [0, 1.755, 0], size: [0.2, 0.1, 0.22] },
  WardenTerminal: { middle: [0, -0.26, 0.05], size: [0.075, 0.17, 0.022] },
} as const satisfies Record<
  string,
  { middle: readonly [number, number, number]; size: readonly [number, number, number] }
>;
export type GearName = keyof typeof NODES;
export const GEAR_NAMES = Object.keys(NODES) as GearName[];

/** What stands on the ground in the rain, so that mud splashes its foot. */
const STANDS: ReadonlySet<GearName> = new Set([
  "Lamp",
  "CrossingPost",
  "CrossingPostShort",
  "CrossingGate",
  "Hydrant",
]);

/** What people carry: rubbed by hands, not weathered by the place they walk through. */
export const GEAR_HANDLED: Readonly<Record<string, Handled>> = {
  Canopy: { dust: 0.25, scuff: 0.35, grease: 0 },
  CapCloth: { dust: 0.5, scuff: 0.5, grease: 0 },
  CapDark: { dust: 0.3, scuff: 0.6, grease: 0.5 },
  Plastic: { dust: 0.3, scuff: 0.9, grease: 0.8 },
  Keys: { dust: 0, scuff: 0.6, grease: 0.8 },
  Screen: { dust: 0.2, scuff: 0.3, grease: 1 },
};
/** What stays as the glb has it: lit, polished, or too small to be dirty. */
export const GEAR_CLEAN: ReadonlySet<string> = new Set(["Lens", "Chrome"]);

const loaded = new Map<GearName, LookPart[]>();
const standIns = new Map<GearName, LookPart[]>();

/** The nodes of the glb's scene, their materials worn; `loadStreetGear` for the game. */
export function setStreetGear(scene: Object3D): void {
  const worn = new Map<string, Material>();
  for (const name of GEAR_NAMES) {
    const node = scene.getObjectByName(name);
    if (!node) throw new Error(`street_gear.glb has no ${name}`);
    const parts = postParts(node, { stands: STANDS.has(name), swings: name === "CrossingArm" });
    loaded.set(
      name,
      parts.map(({ geometry, material }) => ({ geometry, material: wear(material, worn) })),
    );
  }
}

/** Each of the glb's own materials once, as use and weather leave it. */
function wear(m: Material, done: Map<string, Material>): Material {
  const known = done.get(m.name);
  if (known) return known;
  done.set(m.name, m);
  if (!(m instanceof MeshStandardMaterial)) return m;
  const handled = GEAR_HANDLED[m.name];
  if (handled) wearByHand(m, handled);
  else if (m.name === "Red") weathered(m, { dirt: 1, rust: 0.4 });
  else if (m.name === "Ballast") layBallast(m);
  else if (m.name === "Visor") weathered(m, { dirt: 0.9, rust: 0.1, splash: false });
  return m;
}

/** m the ballast's picture covers; goes into the origin's period (cityOrigin.ts, 576 m). */
const BALLAST_TILE = 1.5;
/** Rust ground off the wheels and the rails, in the light it is seen in (linear). */
const RAIL_DUST = [0.1, 0.05, 0.026] as const;

/** Laid by where the track lies, or every bay of it would have the same stones; brown along the rails. */
function layBallast(m: MeshStandardMaterial): void {
  const stones = texture(
    groundTile(ballastUrl, true),
    positionWorld.add(cityOrigin).xz.div(BALLAST_TILE),
  ).rgb;
  const fromRail = abs(abs(varying(positionGeometry).x).sub(0.5335));
  const dust = smoothstep(0.5, 0.05, fromRail).mul(0.45);
  m.colorNode = vec4(mix(stones, vec3(...RAIL_DUST).mul(stones.g.mul(3).add(0.3)), dust), materialColor.a);
  weathered(m, { dirt: 0.5, rust: 0, splash: false });
}

/** Said in the log where the file cannot be had: plain boxes stand in. */
export async function loadStreetGear(): Promise<void> {
  try {
    const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
    const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/street_gear.glb`);
    setStreetGear(gltf.scene);
  } catch (e) {
    warn("street_gear_model_failed", { error: String(e) });
  }
}

/** A node's meshes, in its own frame. The geometries are shared: nobody disposes of them. */
export function gearParts(name: GearName): readonly LookPart[] {
  const parts = loaded.get(name) ?? standIns.get(name);
  if (parts) return parts;
  const { middle, size } = NODES[name];
  const geometry: BufferGeometry = new BoxGeometry(...size).translate(middle[0], middle[1], middle[2]);
  const made = [{ geometry, material: new MeshStandardMaterial({ color: 0x8e9398, roughness: 0.6 }) }];
  standIns.set(name, made);
  return made;
}

/** The geometry of a node that is one part: a lens, whose material is the caller's. */
export const gearShape = (name: GearName): BufferGeometry => gearParts(name)[0].geometry;

const cloths = new Map<number, Material>();
/** An umbrella's cloth in one colour: darker along the ribs, where it is sewn double, and stained in its own places. */
export function canopyCloth(colour: number): Material {
  const known = cloths.get(colour);
  if (known) return known;
  const m = new MeshStandardNodeMaterial({ color: new Color(colour), roughness: 0.55 });
  m.name = "Canopy";
  const fromSeam = abs(uv().x.sub(0.5)).mul(2);
  const sewn = smoothstep(0.86, 0.97, fromSeam)
    .mul(0.3)
    .add(smoothstep(0.97, 1, uv().y.oneMinus()).mul(0.25));
  m.colorNode = vec4(materialColor.rgb.mul(sewn.oneMinus()), materialColor.a);
  wearByHand(m, GEAR_HANDLED.Canopy, { turn: cloths.size });
  cloths.set(colour, m);
  return m;
}
