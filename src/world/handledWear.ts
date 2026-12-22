import { type MeshStandardMaterial, type Node } from "../gpu";
import {
  abs,
  attribute,
  clamp,
  exp,
  float,
  materialColor,
  materialRoughness,
  max,
  mix,
  normalWorldGeometry,
  positionGeometry,
  positionWorld,
  select,
  smoothstep,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import wearUrl from "../../assets/cockpit/textures/cabin_wear.png?url";
import { cityOrigin } from "./cityOrigin";
import { groundTile } from "./groundWear";

/**
 * The wear of what people handle: dust where nobody wipes, scuffs, hand grease that changes the gloss, and the
 * places that hands and shoes come back to. For the cabin of the car (game/cabinWear.ts) and for what the
 * police carry about (cones, tripods). What stands in the rain all year takes streetWear.ts instead.
 */

/** m the wear tile covers (scripts/textures/cockpit_textures.py, cabin_wear); it goes into the origin's period (cityOrigin.ts, 576 m). */
const TILE = 0.72;
/** In the light they are seen in (linear). */
const DUST = [0.2, 0.185, 0.16] as const;
const SCUFF = [0.13, 0.125, 0.115] as const;
const MUD = [0.075, 0.058, 0.04] as const;

export type Handled = {
  /** How much dust lies on what faces up: 1 for what is never wiped. */
  dust: number;
  /** How much a scrape shows on it. */
  scuff: number;
  /** How much hand grease shows on it, as a change of its gloss. */
  grease: number;
};

/** shine: polished by skin; fade: rubbed pale; mud: brought in under the shoes; scrape: knocked by shoes and nails. */
type Use = "shine" | "fade" | "mud" | "scrape";
export type Rub = {
  /** The names of the materials it is on. */
  on: readonly string[];
  use: Use;
  /** The middle of the place, and how far it reaches each way (m): a soft ellipsoid. */
  at: readonly [number, number, number];
  reach: readonly [number, number, number];
  much: number;
};

export type HandledPlace = {
  /** Places of heavy use, in the part's own coordinates. */
  rubs?: readonly Rub[];
  /**
   * Laid by where the thing stands in the city, so that two copies of a cone are scraped in different places;
   * only for what does not move. Otherwise by the part's own coordinates, moved on by `turn`.
   */
  standing?: boolean;
  /** Which of several looks a moving copy takes: another corner of the tile. */
  turn?: number;
};

function share(rubs: readonly Rub[], use: Use, at: Node<"vec3">): Node<"float"> | null {
  let sum: Node<"float"> | null = null;
  for (const rub of rubs) {
    if (rub.use !== use) continue;
    const d = at.sub(vec3(...rub.at)).div(vec3(...rub.reach));
    const here = exp(d.dot(d).negate()).mul(rub.much);
    sum = sum ? max(sum, here) : here;
  }
  return sum;
}

/** Lays the wear on a material. */
export function wearByHand(
  m: MeshStandardMaterial,
  stuff: Handled,
  { rubs = [], standing = false, turn = 0 }: HandledPlace = {},
): void {
  const own = varying(positionGeometry);
  const at = standing ? positionWorld.add(cityOrigin) : own;
  const normal = standing ? normalWorldGeometry : varying(attribute<"vec3">("normal", "vec3"));
  const n = abs(normal);
  const side = select(n.x.greaterThan(n.z), at.zy, at.xy);
  const corner = vec2(0.31 + turn * 0.37, 0.17 + turn * 0.59);
  const here = texture(wearTile(), select(n.y.greaterThan(0.7), at.xz, side).div(TILE).add(corner)).rgb;
  const mine = rubs.filter((rub) => rub.on.includes(m.name));
  const [shine, fade, mud, scrape] = (["shine", "fade", "mud", "scrape"] as const).map((use) =>
    share(mine, use, own),
  );

  let colour: Node<"vec3"> = m.colorNode ? vec3(m.colorNode) : materialColor.rgb;
  let rough: Node<"float"> = materialRoughness;
  if (fade) {
    // Threads and hide go pale unevenly: along the scuffs first.
    const pale = clamp(fade.mul(here.b.mul(0.8).add(0.45)), 0, 1);
    colour = mix(colour, colour.mul(1.7).add(0.012), pale);
  }
  if (shine) {
    const worn = clamp(shine.mul(here.g.mul(0.5).add(0.65)), 0, 1);
    colour = mix(colour, colour.mul(0.72), worn);
    rough = mix(rough, 0.24, worn);
  }
  // What is set down on the road and thrown into a van is scraped all over, not only where it is held.
  const all = standing ? 0.5 : 0.22;
  const scuffs = here.b.mul(scrape ? scrape.mul(0.9).add(all) : all).mul(stuff.scuff);
  colour = mix(colour, vec3(...SCUFF), clamp(scuffs, 0, 0.8));
  if (mud) colour = mix(colour, vec3(...MUD), clamp(mud.mul(here.r.mul(0.9).add(0.25)), 0, 0.8));
  if (stuff.grease > 0) rough = rough.add(here.g.sub(0.3).mul(0.4 * stuff.grease));
  if (stuff.dust > 0) {
    // What faces up holds it; hands and sleeves keep the shiny places clean.
    const lies = smoothstep(0.35, 0.9, normal.y)
      .mul(here.r)
      .mul(shine ? float(1).sub(clamp(shine, 0, 1)) : 1);
    colour = mix(colour, vec3(...DUST), clamp(lies.mul(stuff.dust * 0.42), 0, 0.6));
    rough = mix(rough, 0.95, clamp(lies.mul(stuff.dust), 0, 1));
  }
  m.colorNode = vec4(colour, materialColor.a);
  m.roughnessNode = clamp(rough, 0.05, 1);
}

let tile: ReturnType<typeof groundTile> | null = null;
const wearTile = () => (tile ??= groundTile(wearUrl, false));
