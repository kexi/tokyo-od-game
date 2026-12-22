import {
  BufferAttribute,
  type BufferGeometry,
  type Material,
  mergeGeometries,
  MeshStandardNodeMaterial,
  type Object3D,
  SRGBColorSpace,
  TextureLoader,
} from "../gpu";
import { attribute, varying } from "../gpu/shader";
import colourUrl from "../../assets/posts/textures/post_parts.jpg?url";
import roughUrl from "../../assets/posts/textures/post_parts_rough.jpg?url";
import { texturedParts } from "./modelParts";
import { weathered } from "./streetWear";

/**
 * The look of what is built of the same worn stuff: 電柱, 信号機, the posts and backs of 標識 and 案内標識, and
 * the 屋上の設備. Their models lay each part on one picture of worn samples (scripts/textures/post_wear.py) and
 * name its material `Worn<Stuff>`; here those get the picture, and the city's weather over it by where the
 * thing stands (streetWear.ts).
 *
 * All of a model's worn parts are one geometry on one material: one draw call, whatever they are made of.
 * How much rusts is therefore a number at each vertex.
 */

/** How readily each stuff rusts (0: not at all). By the material's name in the glb. */
const RUSTS: Record<string, number> = {
  WornPost: 0.4,
  WornSteel: 0.45,
  WornIron: 0.75,
  WornFrame: 0.65,
  WornTank: 0.5,
  WornUnit: 0.45,
  WornDoor: 0.5,
  WornSheet: 0.15,
  WornFin: 0.2,
};
const RUST = "rusts";
const DIRT = 0.8;

const textures = new TextureLoader();
const load = (url: string) => {
  const t = textures.load(url);
  t.flipY = false; // glTF UVs
  t.anisotropy = 4;
  return t;
};

/** `stands`: the mesh's y is metres over what it stands on, so that mud splashes its foot. */
function wornMaterial(stands: boolean): MeshStandardNodeMaterial {
  const map = load(colourUrl);
  map.colorSpace = SRGBColorSpace;
  const rough = load(roughUrl);
  const m = new MeshStandardNodeMaterial({ map, roughness: 1, metalness: 1 });
  m.roughnessMap = m.metalnessMap = rough;
  m.name = stands ? "WornStanding" : "WornHung";
  weathered(m, { dirt: DIRT, rust: varying(attribute(RUST, "float")), splash: stands });
  return m;
}
const materials = new Map<boolean, MeshStandardNodeMaterial>();
/** Made on first use, and once: every model shares it. */
function sharedMaterial(stands: boolean): MeshStandardNodeMaterial {
  const known = materials.get(stands);
  if (known) return known;
  const made = wornMaterial(stands);
  materials.set(stands, made);
  return made;
}

const isWorn = (name: string) => name.startsWith("Worn");

export type LookPart = { geometry: BufferGeometry; material: Material };

/**
 * The meshes of a node of one of these models, in the node's own frame: its worn stuff as one part, first,
 * and each other material (a sign's face, a lens) as a part of its own, as the glb has it.
 */
export function postParts(root: Object3D, { stands = false } = {}): LookPart[] {
  const parts = texturedParts(root);
  const worn = parts.filter(({ material }) => isWorn(material.name));
  if (worn.length === 0) return parts;
  for (const { geometry, material } of worn) {
    const { count } = geometry.getAttribute("position");
    const rusts = new Float32Array(count).fill(RUSTS[material.name] ?? 0);
    geometry.setAttribute(RUST, new BufferAttribute(rusts, 1));
  }
  const geometry = worn.length > 1 ? mergeGeometries(worn.map((p) => p.geometry))! : worn[0].geometry;
  return [
    { geometry, material: sharedMaterial(stands) },
    ...parts.filter(({ material }) => !isWorn(material.name)),
  ];
}
