import type RAPIER from "@dimforge/rapier3d-compat";
import { Box3, Matrix3, Matrix4, Vector3, type InstancedMesh } from "../../gpu";
import type { LocalFrame } from "../../geo/frame";
import type { CrosswalkMouths } from "../crosswalkMouths";
import type { DeckOverhead } from "../deckOverhead";
import type { KerbLine } from "../kerbLine";
import type { RoadGraph } from "../roads";
import { buildingProbe, carriagewayDepth, deckSlabs } from "./probes";
import {
  checkSignClashes,
  countByRule,
  partClass,
  SIGN_CLASH_RULES,
  SIGN_FAMILIES,
  type ClashPart,
  type ClashRuleId,
  type ClashWorld,
  type ClashViolation,
  type SignFamily,
} from "./rules";

/**
 * The signs as drawn, turned into the rules' boxes (rules.ts ClashPart), and the check over them
 * that the review hook runs (main.ts window.__game.debug.signClashes). Each sign class tags its
 * meshes with the role they draw (tagClashRole) and reads its instances back through partOf.
 */

const ROLE_KEY = "clashRole";

/** Marks a sign mesh with the role it draws (MEMBER_ROLES, "plate", "back" or "board"). */
export function tagClashRole<T extends InstancedMesh>(mesh: T, role: string): T {
  mesh.userData[ROLE_KEY] = role;
  return mesh;
}

const box = new Box3();
const instance = new Matrix4();
const world = new Matrix4();
const linear = new Matrix3();
const v = new Vector3();

/**
 * The box of instance `i` of a tagged mesh: its geometry's box through the mesh's and the instance's
 * matrices. Null for an untagged mesh and for a hidden instance (its matrix scaled to 0).
 */
export function partOf(mesh: InstancedMesh, i: number, family: SignFamily, sign: string): ClashPart | null {
  const role = mesh.userData[ROLE_KEY] as string | undefined;
  if (role === undefined) return null;
  const geometry = mesh.geometry;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  box.copy(geometry.boundingBox ?? box.makeEmpty());
  if (box.isEmpty()) return null;
  mesh.updateMatrixWorld();
  mesh.getMatrixAt(i, instance);
  world.multiplyMatrices(mesh.matrixWorld, instance);
  const isHidden = Math.abs(world.determinant()) < 1e-12;
  if (isHidden) return null;
  const centre = box.getCenter(new Vector3()).applyMatrix4(world);
  const size = box.getSize(v);
  linear.setFromMatrix4(world);
  const axis = (x: number, y: number, z: number) => {
    const a = new Vector3(x, y, z).applyMatrix3(linear);
    return { x: a.x, y: a.y, z: a.z };
  };
  return {
    sign,
    family,
    role,
    cls: partClass(role),
    centre: { x: centre.x, y: centre.y, z: centre.z },
    half: [axis(size.x / 2, 0, 0), axis(0, size.y / 2, 0), axis(0, 0, size.z / 2)],
  };
}

/** The rules over the parts some instances draw (a post's column, a guide sign): what they find. */
export function clashesOf(
  refs: ReadonlyArray<readonly [InstancedMesh, number]>,
  family: SignFamily,
  probes: ClashWorld,
  standsOn?: number,
): ClashViolation[] {
  const parts: ClashPart[] = [];
  for (const [mesh, i] of refs) {
    const part = partOf(mesh, i, family, "");
    if (part) parts.push(standsOn === undefined ? part : { ...part, standsOn });
  }
  return parts.length === 0 ? [] : checkSignClashes({ parts, world: probes });
}

/**
 * How much of a plate or board may stand in a wall before it is hidden (share of its points): below
 * it, the post outside and only the plate's edge in the wall, the sign stays (けいさん chose to keep
 * the signs where it can be done). Measured (8 places, 2026-12-13): 23 of the 29 signs hidden for a
 * building had only 12–40 % of a plate in a wall, among them 一時停止 and 横断歩道 that read whole.
 */
export const HIDE_PANEL_SHARE = 0.5;

/**
 * Whether the building rules' findings hide a sign: a post standing in a building (X3), or a plate
 * or board at least HIDE_PANEL_SHARE in one (X4).
 */
export const hidesInBuilding = (found: readonly ClashViolation[]): boolean =>
  found.some((f) => f.rule === "X3" || (f.rule === "X4" && f.value >= HIDE_PANEL_SHARE));

/**
 * A key that changes when the building colliders standing do (a tile's came or went): a column
 * already found clear of them is not looked at again until it changes.
 */
export function collidersKey(colliders: readonly RAPIER.Collider[]): string {
  let sum = 0;
  for (const c of colliders) sum = (sum + c.handle * 2654435761) % 4294967296;
  return `${colliders.length}:${sum}`;
}

export type SignClashOptions = {
  /** Every sign part standing now (each class's debugClashParts). */
  parts: readonly ClashPart[];
  /** The decks over the streets (from the road graph), null without one. */
  decks: DeckOverhead | null;
  /** The crosswalks' mouths (TrafficControl.crosswalkMouths), null without them: X5 finds nothing. */
  mouths: CrosswalkMouths | null;
  /** The streets and the kerb drawn along them, null without a network: X6 finds nothing. */
  streets: { graph: RoadGraph; kerb: KerbLine } | null;
  /** The railway viaducts' decks (RailViaducts.slabsAt). */
  railSlabsAt: NonNullable<ClashWorld["railSlabsAt"]>;
  world: RAPIER.World;
  /** The building tiles' colliders standing now (Buildings.tileColliders). */
  colliders: readonly RAPIER.Collider[];
  frame: LocalFrame;
  /** The player: the buildings are judged only within `radius` of it, where their colliders stand. */
  focus: Vector3;
  /** m; BUILDING_COLLIDER_RADIUS less a margin by default (the caller's). */
  radius: number;
};

export type SignClashReport = {
  rules: Array<{ id: ClashRuleId; title: string; unit: string; limit: number; count: number }>;
  /** Parts and signs looked at: all of them but for X3・X4, those within `radius` for X3・X4. */
  checked: {
    parts: number;
    signs: Record<SignFamily, number>;
    nearParts: number;
    nearSigns: Record<SignFamily, number>;
    radius: number;
    buildingColliders: number;
  };
  violations: Array<ClashViolation & { lat: number; lon: number }>;
};

const signsOf = (parts: readonly ClashPart[]): Record<SignFamily, number> => {
  const seen = new Map<SignFamily, Set<string>>(SIGN_FAMILIES.map((f) => [f, new Set()]));
  for (const p of parts) seen.get(p.family)?.add(p.sign);
  return Object.fromEntries(SIGN_FAMILIES.map((f) => [f, seen.get(f)?.size ?? 0])) as Record<
    SignFamily,
    number
  >;
};

/** An upright post's box (a pole, a trunk): its foot, its radius and height. */
export function postPart(
  family: SignFamily,
  sign: string,
  role: string,
  foot: { x: number; y: number; z: number },
  radius: number,
  height: number,
): ClashPart {
  return {
    sign,
    family,
    role,
    cls: partClass(role),
    centre: { x: foot.x, y: foot.y + height / 2, z: foot.z },
    half: [
      { x: radius, y: 0, z: 0 },
      { x: 0, y: height / 2, z: 0 },
      { x: 0, y: 0, z: radius },
    ],
  };
}

/**
 * The rules over the signs standing now: the decks, the crosswalks' mouths, the carriageways and the
 * railway's viaducts everywhere, the buildings near the player.
 */
export function signClashReport(o: SignClashOptions): SignClashReport {
  const near = o.parts.filter((p) => Math.hypot(p.centre.x - o.focus.x, p.centre.z - o.focus.z) <= o.radius);
  const onDecks =
    o.decks && !o.decks.isEmpty
      ? checkSignClashes({ parts: o.parts, world: { slabsAt: deckSlabs(o.decks) } })
      : [];
  const inBuildings = checkSignClashes({
    parts: near,
    world: { isInBuilding: buildingProbe(o.world, o.colliders) },
  });
  const mouths = o.mouths;
  const inMouths = mouths
    ? checkSignClashes({ parts: o.parts, world: { mouthDepth: (x, z) => mouths.into(x, z).depth } })
    : [];
  const inRoads = o.streets
    ? checkSignClashes({
        parts: o.parts,
        world: { roadDepth: carriagewayDepth(o.streets.graph, o.streets.kerb) },
      })
    : [];
  const inRail = checkSignClashes({ parts: o.parts, world: { railSlabsAt: o.railSlabsAt } });
  const violations = [...onDecks, ...inBuildings, ...inMouths, ...inRoads, ...inRail];
  const counts = countByRule(violations);
  return {
    rules: SIGN_CLASH_RULES.map((r) => ({
      id: r.id,
      title: r.title,
      unit: r.unit,
      limit: r.limit,
      count: counts[r.id],
    })),
    checked: {
      parts: o.parts.length,
      signs: signsOf(o.parts),
      nearParts: near.length,
      nearSigns: signsOf(near),
      radius: o.radius,
      buildingColliders: o.colliders.length,
    },
    violations: violations.map((x) => {
      const g = o.frame.toGeodetic(new Vector3(x.at.x, x.at.y, x.at.z));
      return { ...x, lat: Math.round(g.lat * 1e6) / 1e6, lon: Math.round(g.lon * 1e6) / 1e6 };
    }),
  };
}
