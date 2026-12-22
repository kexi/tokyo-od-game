import { type MeshStandardMaterial, type Node, type Texture } from "../gpu";
import {
  abs,
  materialColor,
  max,
  normalWorldGeometry,
  positionWorld,
  select,
  texture,
  vec2,
  vec3,
} from "../gpu/shader";
import concreteUrl from "../../assets/expressway/textures/concrete_albedo.jpg?url";
import { cityOrigin } from "./cityOrigin";
import { groundTile } from "./groundWear";
import { weatheredColour } from "./streetWear";

/**
 * Concrete for what is built from code and has no picture: rail viaducts, river walls, bridges. The formwork's
 * panels, tie holes and cracks are the expressway's (scripts/textures/expressway_textures.py, one tile = 3.6 m),
 * laid by where the wall stands, in the colour the wall has; rain, soot and mud lie over them (streetWear.ts).
 */
const TILE = 3.6;
/** The picture's mean (linear): divided out, it only shades the material's own colour. */
const MEAN = [0.2295, 0.2239, 0.2052] as const;

let tile: Texture | null = null;

/** `own` (a linear colour) as old concrete. `dirt` as in StreetWear. How: three texture reads. */
export function wornConcreteColour(own: Node<"vec3">, dirt: number): Node<"vec3"> {
  tile ??= groundTile(concreteUrl, true);
  const at = positionWorld.add(cityOrigin);
  const n = abs(normalWorldGeometry);
  const wall = vec2(select(n.x.greaterThan(n.z), at.z, at.x), at.y);
  const uv = select(n.y.greaterThan(max(n.x, n.z)), at.xz, wall).div(TILE);
  const cast = texture(tile, uv).rgb.div(vec3(...MEAN));
  return weatheredColour(own.mul(cast), { dirt, rust: 0, splash: false });
}

/** Turns a flat material into old concrete of the same colour. */
export function castInConcrete(m: MeshStandardMaterial, dirt = 1): void {
  m.colorNode = wornConcreteColour(materialColor.rgb, dirt);
}
