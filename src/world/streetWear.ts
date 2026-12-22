import { RepeatWrapping, type MeshStandardMaterial, TextureLoader } from "../gpu";
import {
  abs,
  clamp,
  exp,
  max,
  mix,
  materialColor,
  normalWorldGeometry,
  positionGeometry,
  positionWorld,
  select,
  smoothstep,
  texture,
  varying,
  vec2,
  vec3,
} from "../gpu/shader";
import wearUrl from "../../assets/wear/textures/wear_tile.png?url";
import { facadeUniforms } from "./facade";

/** m the tile covers, and how much wider it is laid to say how old a place looks. Both go into the origin's period (facade.ts, 576 m). */
const TILE = 4.8;
const AGE_TILE = 57.6;
/** In the light they are seen in (linear). */
const DUST = [0.2, 0.175, 0.14] as const;
const SOOT = [0.045, 0.042, 0.038] as const;
const RUST = [0.2, 0.068, 0.022] as const;

const tile = new TextureLoader().load(wearUrl);
tile.wrapS = tile.wrapT = RepeatWrapping;
tile.anisotropy = 4;

export type StreetWear = {
  /** How much dirt settles and runs on it: 1 for what nobody washes. */
  dirt: number;
  /** How much of it rusts: 0 for what is no iron, 1 for bare or badly painted iron. */
  rust: number;
};

/**
 * Lets the city's weather lie over a material: patches of dust, runs of rain, rust, and mud splashed up
 * from the ground. They are laid by where the thing stands, so that each copy of a model is dirty in its
 * own places: a model's picture alone gives a street of machines with one and the same rust spot.
 * For things that stand still, and whose mesh begins at the ground (y = 0). Keeps the material's own
 * colour node, if it has one.
 */
export function weathered(m: MeshStandardMaterial, { dirt, rust }: StreetWear): void {
  const at = positionWorld.add(facadeUniforms.uOrigin);
  const n = abs(normalWorldGeometry);
  const isFlat = n.y.greaterThan(0.7);
  const wall = vec2(select(n.x.greaterThan(n.z), at.z, at.x), at.y);
  const here = texture(tile, select(isFlat, at.xz, wall).div(TILE)).rgb;
  const age = texture(tile, at.xz.div(AGE_TILE)).r.mul(0.9).add(0.45);

  const own = m.colorNode ? vec3(m.colorNode) : materialColor.rgb;
  const splash = exp(varying(positionGeometry).y.mul(-5));
  // The splash is ragged: it takes the dust's patches with it.
  const dust = here.r.mul(select(isFlat, 0.5, 0.26)).add(splash.mul(here.r.mul(0.5).add(0.22)));
  const runs = select(isFlat, 0, here.g.mul(0.5));
  let colour = mix(own, vec3(...SOOT), clamp(runs.mul(age).mul(dirt), 0, 0.7));
  colour = mix(colour, vec3(...DUST), clamp(dust.mul(age).mul(dirt), 0, 0.75));
  if (rust > 0) {
    // An old place rusts further down the tile's scale: its patches are wider, not only darker.
    const from = max(age.mul(-0.5 * rust).add(1.02), 0.2);
    const eaten = smoothstep(from, from.add(0.16), here.b);
    colour = mix(colour, vec3(...RUST).mul(here.r.mul(0.6).add(0.7)), eaten.mul(0.85));
  }
  m.colorNode = colour;
}
