import { type Node, RepeatWrapping, type MeshStandardMaterial, TextureLoader } from "../gpu";
import { QUALITY } from "../device";
import {
  abs,
  attribute,
  clamp,
  dFdx,
  dFdy,
  exp,
  float,
  max,
  mix,
  materialColor,
  materialMetalness,
  materialRoughness,
  normalView,
  normalWorldGeometry,
  positionGeometry,
  positionView,
  positionWorld,
  select,
  sign,
  smoothstep,
  step,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import wearUrl from "../../assets/wear/textures/wear_tile.png?url";
import { cityOrigin } from "./cityOrigin";

/** m the tile covers, and how much wider it is laid to say how old a place looks, and how it differs from street to street. All go into the origin's period (cityOrigin.ts, 576 m). */
const TILE = 4.8;
const AGE_TILE = 57.6;
const STREETS_TILE = 288;
/** In the light they are seen in (linear). */
const DUST = [0.2, 0.175, 0.14] as const;
const SOOT = [0.045, 0.042, 0.038] as const;
const RUST = [0.2, 0.068, 0.022] as const;

const tile = new TextureLoader().load(wearUrl);
tile.wrapS = tile.wrapT = RepeatWrapping;
tile.anisotropy = 4;

export type StreetWear = {
  /** How much dirt settles and runs on it: 1 for what nobody washes. */
  dirt: number | Node<"float">;
  /** How much of it rusts: 0 for what is no iron, 1 for bare or badly painted iron. A node, where one mesh holds both. */
  rust: number | Node<"float">;
  /**
   * Whether mud splashes up its foot (yes, unless said): not on what hangs, nor where the mesh is stretched. Or
   * the height over the ground (m), where the mesh's own y is not it.
   */
  splash?: boolean | Node<"float">;
  /** For what moves: a place on the thing itself (m), or the city's dirt would run over it as it goes. */
  on?: Node<"vec3">;
};

/** A hard change of projection would cut a seam down every round post and give the seam a raised lip. */
function around(at: Node<"vec3">, n: Node<"vec3">): Node<"vec3"> {
  const sample = texture(tile);
  const p = at.div(TILE);
  const square = n.mul(n);
  const weight = square.mul(square);
  return sample
    .sample(p.zy)
    .rgb.mul(weight.x)
    .add(sample.sample(p.xz).rgb.mul(weight.y))
    .add(sample.sample(p.xy).rgb.mul(weight.z))
    .div(max(weight.x.add(weight.y).add(weight.z), 0.001));
}

function coating(own: Node<"vec3">, { dirt, rust, splash = true, on }: StreetWear, model: boolean) {
  const at = on ?? positionWorld.add(cityOrigin);
  const facing = on ? varying(attribute<"vec3">("normal", "vec3")) : normalWorldGeometry;
  const n = abs(facing);
  const isFlat = n.y.greaterThan(0.7);
  const wall = vec2(select(n.x.greaterThan(n.z), at.z, at.x), at.y);
  const here =
    model && !QUALITY.isMobile ? around(at, n) : texture(tile, select(isFlat, at.xz, wall).div(TILE)).rgb;
  const age = on ? float(0.9) : ageOfPlace();

  // The underside of a box catches little dust. A separate colour-only pass is used on roads and walls.
  let dust = here.r.mul(model ? facing.y.mul(0.23).add(0.26) : select(isFlat, 0.5, 0.26));
  let foot = float(0);
  if (splash) {
    // The splash is ragged: it takes the dust's patches with it.
    const height = splash === true ? varying(positionGeometry).y : splash;
    const mud = exp(max(height, 0).mul(-5));
    dust = dust.add(mud.mul(here.r.mul(0.5).add(0.22)));
    foot = mud.mul(mud);
  }
  const runs = model ? here.g.mul(float(1).sub(n.y)).mul(0.5) : select(isFlat, 0, here.g.mul(0.5));
  const soot = clamp(runs.mul(age).mul(dirt), 0, 0.7);
  const film = clamp(dust.mul(age).mul(dirt), 0, 0.75);
  const dirty = mix(mix(own, vec3(...SOOT), soot), vec3(...DUST), film);
  const soil = max(film, soot);
  const hasNoIron = rust === 0;
  if (hasNoIron) return { colour: dirty, soil, eaten: float(0), foot };
  // An old place rusts further down the tile's scale: its patches are wider, not only darker.
  const share = float(rust);
  const from = max(age.mul(share).mul(-0.5).add(1.02), 0.2);
  const eaten = smoothstep(from, from.add(0.16), here.b).mul(step(0.01, share));
  const colour = mix(dirty, vec3(...RUST).mul(here.r.mul(0.6).add(0.7)), eaten.mul(0.85));
  return { colour, soil, eaten, foot };
}

/** `own` (a linear colour) as the city's weather leaves it where the fragment stands: see `weathered`. */
export function weatheredColour(own: Node<"vec3">, wear: StreetWear): Node<"vec3"> {
  return coating(own, wear, false).colour;
}

/** Surface gradient in view space. A UV tangent would turn at every join of the materials atlas. */
export function relief(normal: Node, height: Node<"float">) {
  const dx = dFdx(positionView);
  const dy = dFdy(positionView);
  const x = dy.cross(normal);
  const y = normal.cross(dx);
  const area = dx.dot(x);
  const slope = x.mul(dFdx(height)).add(y.mul(dFdy(height)));
  // Limit the tilt to ~14° even on a crease or a nearly edge-on triangle.
  const divisor = max(max(abs(area), slope.length().mul(4)), 1e-8);
  return normal.sub(slope.mul(sign(area).div(divisor))).normalize();
}

/**
 * Print and paint after summers in the sun: the colour drains toward a pale grey of its own lightness, more
 * where the place is old. `share` = how much of it an old place loses (0 … 1).
 */
export function bleached(own: Node<"vec3">, share: number): Node<"vec3"> {
  const light = own.dot(vec3(0.21, 0.72, 0.07));
  const pale = vec3(light.mul(0.8).add(0.09));
  return mix(own, pale, clamp(placeAge().mul(1.5).sub(0.35), 0, 1).mul(share));
}

/** How old the place is, 0 (new) … 1, the same over a few metres. */
export function placeAge(): Node<"float"> {
  return texture(tile, positionWorld.add(cityOrigin).xz.div(AGE_TILE)).r;
}

/** The wear tile laid `metres` wide over walls and floors by where they stand: r dust and soot, g runs, b rust. */
export function stainsOfPlace(metres: number): Node<"vec3"> {
  const at = positionWorld.add(cityOrigin);
  const n = abs(normalWorldGeometry);
  const wall = vec2(select(n.x.greaterThan(n.z), at.z, at.x), at.y);
  return texture(tile, select(n.y.greaterThan(0.7), at.xz, wall).div(metres)).rgb;
}

/** 0 … 1, the same over a few tens of metres of street: which of them were dug up. */
export function streetsOfPlace(): Node<"float"> {
  return texture(tile, positionWorld.add(cityOrigin).xz.div(STREETS_TILE)).r;
}

/** How old things look where the fragment stands: 0.45 (new) … 1.35. */
export function ageOfPlace(): Node<"float"> {
  return placeAge().mul(0.9).add(0.45);
}

/**
 * Lets the city's weather lie over a material: patches of dust, runs of rain, rust, and mud splashed up
 * from the ground. They are laid by where the thing stands, so that each copy of a model is dirty in its
 * own places: a model's picture alone gives a street of machines with one and the same rust spot.
 * For things that stand still, and whose mesh begins at the ground (y = 0) if it is splashed. Keeps the
 * material's own colour node, if it has one.
 */
export function weathered(m: MeshStandardMaterial, wear: StreetWear): void {
  const own = m.colorNode ? vec3(m.colorNode) : materialColor.rgb;
  const { colour, soil, eaten, foot } = coating(own, wear, true);
  m.colorNode = vec4(colour.mul(float(1).sub(foot.mul(0.32))), materialColor.a);
  // The renderer multiplies these factors by the glTF roughness and metalness maps afterwards.
  const cover = max(soil, eaten);
  m.roughnessNode = mix(m.roughnessNode ?? materialRoughness, m.roughnessMap ? 1.45 : 0.94, cover);
  m.metalnessNode = (m.metalnessNode ?? materialMetalness).mul(float(1).sub(cover));
  if (QUALITY.isMobile) return;
  // Metres of scale and dried dirt. The same filtered samples drive the colour and the glints.
  m.normalNode = relief(m.normalNode ?? normalView, eaten.mul(0.0015).add(soil.mul(0.0007)));
}
