import { Group, Mesh, MeshStandardMaterial, type Material, type Object3D } from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import { warn } from "../log";
import { BodyPose, prepareBody, wearBody } from "./body";
import { detailClothing } from "./clothDetail";
import { createJoints, type HumanModel } from "./human";
import { sharedDraco } from "../render/draco";

/**
 * Uniformed officers on foot for the roadside stop and the 検問: the 制服警察官 of
 * scripts/blender/police.py (public/models/police.glb) and the standing 白バイ隊員 of
 * scripts/blender/police_bike.py (police_rider.glb). Both have the pedestrians' joints and bend by
 * them (body.ts), so they are built into the same HumanModel rig and animateHuman walks them. No real emblem or organisation name is on either model.
 *
 * police.glb carries its dress variants as separate nodes (glTF cannot hide one), listed in the
 * scene's extras: 地域 (patrol), 交通整理 (traffic: the reflective vest and the white cap cover)
 * and 夏服 (summer: short sleeves, the light blue shirt and navy trousers). Everything not listed
 * for the chosen variant stays out.
 *
 * Parts are found by their glTF node names. GLTFLoader turns a node whose mesh has several
 * primitives (several materials: the shirt, its gloves and patch) into a Group of that
 * name holding Meshes named `<name>_1`, `<name>_2`…; a single-primitive node is the Mesh itself.
 * Why not collect the Meshes by name: the multi-material parts (the bodies, the rider's head) would
 * be missed — the torso was, and the car showed through the officer.
 */
export type OfficerKind = "foot" | "rider";
export type OfficerDress = "patrol" | "traffic" | "summer";

/** The bodies: one skin each, bent by the joints. The rest sits still on the trunk or the head. */
const BODIES: ReadonlySet<string> = new Set(["Upper", "UpperSummer", "Lower"]);
/** Every node name the two models use. */
export const PART_NAMES: ReadonlySet<string> = new Set([
  ...BODIES,
  "Gear",
  "Head",
  "HairShort",
  "Cap",
  "CapCover",
  "Vest",
  "Tie",
  "OpenNeck",
]);

type Variants = Partial<Record<OfficerDress, string[]>>;
/** police.glb's extras: which nodes each dress shows, and the colours of the cloth. */
type PoliceExtras = {
  variants?: Record<string, { show?: string[] }>;
  colors?: Record<string, string>;
};
type Template = {
  parts: Map<string, Object3D>;
  variants: Variants;
  colors: Record<string, string>;
  /** Materials recoloured per dress (made once, shared by every officer in that dress). */
  dressed: Map<string, Material>;
};
const templates: Partial<Record<OfficerKind, Template>> = {};
const FILES: Record<OfficerKind, string> = { foot: "models/police.glb", rider: "models/police_rider.glb" };
/** Always shown on the foot officer whatever the dress (the rest are in the variants' lists). */
const BASE_FOOT = ["Lower", "Gear", "Head", "HairShort"];
const BASE_RIDER = ["Upper", "Lower", "Head"];

/** The parts of a loaded model by node name (the Group of a multi-material part, else the Mesh). */
export function collectParts(root: Object3D): Map<string, Object3D> {
  const parts = new Map<string, Object3D>();
  root.traverse((o) => {
    if (o instanceof Mesh) {
      o.castShadow = true;
      o.userData.shared = true; // template geometry: never dispose per officer
    }
    const isPart = PART_NAMES.has(o.name) && !parts.has(o.name);
    if (isPart) parts.set(o.name, o);
  });
  for (const [name, part] of parts) if (BODIES.has(name)) prepareBody(part);
  return parts;
}

/** The parts an officer of `kind` in `dress` shows. */
export function shownParts(kind: OfficerKind, dress: OfficerDress, variants: Variants): Set<string> {
  return new Set(kind === "rider" ? BASE_RIDER : [...BASE_FOOT, ...(variants[dress] ?? [])]);
}

/** Registers a loaded model (the loader, and tests with a stand-in scene). */
export function registerOfficer(kind: OfficerKind, root: Object3D, extras: PoliceExtras = {}): void {
  const variants: Variants = {};
  for (const [name, v] of Object.entries(extras.variants ?? {}))
    variants[name as OfficerDress] = v.show ?? [];
  templates[kind] = { parts: collectParts(root), variants, colors: extras.colors ?? {}, dressed: new Map() };
}

/** Loads both models once; createOfficer returns null for one that failed (the scene goes without). */
export async function loadOfficerModels(): Promise<void> {
  const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
  await Promise.all(
    (Object.keys(FILES) as OfficerKind[]).map(async (kind) => {
      try {
        const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}${FILES[kind]}`);
        detailClothing(gltf.scene);
        const extras = gltf.scene.userData as { police?: PoliceExtras };
        registerOfficer(kind, gltf.scene, extras.police ?? {});
      } catch (error) {
        warn("officer_model_failed", { kind, error: String(error) });
      }
    }),
  );
}

/** The months (1–12) of the 夏服 (警察官の服制に関する規則 第3条): June to September. */
const SUMMER_MONTHS = { from: 6, to: 9 } as const;

/** 夏服 from June to September, else the 合・冬 dress. */
export function dressFor(month: number, traffic: boolean): OfficerDress {
  const isSummer = month >= SUMMER_MONTHS.from && month <= SUMMER_MONTHS.to;
  if (isSummer) return "summer";
  return traffic ? "traffic" : "patrol";
}

/**
 * The cloth's colour for a dress, by material name (police.glb's extras `colors`): the summer shirt
 * light blue and trousers navy; bare hands in the 地域 dress (white gloves for 交通整理).
 */
function dressColour(t: Template, dress: OfficerDress, material: string): string | null {
  if (dress === "summer" && material === "Shirt") return t.colors.summerShirt ?? null;
  if (dress === "summer" && material === "Pants") return t.colors.summerTrousers ?? null;
  if (dress !== "traffic" && material === "Hands") return t.colors.skin ?? null;
  return null;
}

function dressed(t: Template, dress: OfficerDress, m: Material): Material {
  const colour = dressColour(t, dress, m.name);
  if (!colour || !(m instanceof MeshStandardMaterial)) return m;
  const key = `${dress}:${m.name}:${m.positionNode ? "bends" : "rigid"}`;
  let c = t.dressed.get(key);
  if (!c) {
    const copy = m.clone();
    copy.color.set(colour);
    c = copy;
    t.dressed.set(key, c);
  }
  return c;
}

/**
 * An officer (feet at y = 0, facing +Z) rigged like a pedestrian. `dress` only applies to the foot
 * officer; the rider wears the 乗車服.
 */
export function createOfficer(kind: OfficerKind, dress: OfficerDress = "patrol"): HumanModel | null {
  const t = templates[kind];
  if (!t) return null;
  const { body, arms, forearms, legs, shins, feet } = createJoints();
  const wear = (m: Material) => (kind === "foot" ? dressed(t, dress, m) : m);
  const pose = new BodyPose({ arms, forearms, legs, shins, feet });
  for (const name of shownParts(kind, dress, t.variants)) {
    const part = t.parts.get(name);
    if (!part) continue;
    if (BODIES.has(name)) {
      wearBody(part, body, pose, wear);
      continue;
    }
    const copy = part.clone(true);
    copy.traverse((o) => {
      if (o instanceof Mesh) o.material = wear(o.material as Material);
    });
    body.add(copy);
  }
  const root = new Group();
  root.add(body);
  const umbrella = new Group();
  umbrella.visible = false;
  root.add(umbrella);
  return { root, body, legs, shins, arms, forearms, feet, umbrella };
}
