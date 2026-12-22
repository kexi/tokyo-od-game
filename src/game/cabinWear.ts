import { Mesh, MeshStandardMaterial, type Material, type Node, type Object3D } from "../gpu";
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
  positionGeometry,
  select,
  smoothstep,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import wearUrl from "../../assets/cockpit/textures/cabin_wear.png?url";
import { groundTile } from "../world/groundWear";

/**
 * What the driver has done to the cabin. The pictures in cockpit.glb say what a stuff is like after some
 * years, all over; here is what use does to a place: the rim shines where the hands lie, the bolster on the
 * door side is rubbed by getting in, the carpet is trodden flat under the heels, shoes scrape the foot of the
 * doors, dust lies where nobody wipes. By the part's own coordinates (the car's frame), so it stays put when
 * the car moves.
 */

/** m the wear tile covers (scripts/textures/cockpit_textures.py, cabin_wear). */
const TILE = 0.7;
/** In the light they are seen in (linear). */
const DUST = [0.2, 0.185, 0.16] as const;
const SCUFF = [0.13, 0.125, 0.115] as const;
const MUD = [0.075, 0.058, 0.04] as const;

type Stuff = {
  /** How much dust lies on what faces up: 1 for what is never wiped. */
  dust: number;
  /** How much a scrape shows on it. */
  scuff: number;
  /** How much hand grease shows on it, as a change of its gloss. */
  grease: number;
};

/** By the material's name in cockpit.glb. What is not here (glass, dials, lamps, mirrors, seals) stays clean. */
const STUFFS: Readonly<Record<string, Stuff>> = {
  Dash: { dust: 0.55, scuff: 0.35, grease: 0.25 },
  DashTrim: { dust: 0.5, scuff: 0.6, grease: 0.35 },
  DoorTrim: { dust: 0.35, scuff: 0.7, grease: 0.3 },
  DoorFabric: { dust: 0.15, scuff: 0.15, grease: 0 },
  Seat: { dust: 0.12, scuff: 0.1, grease: 0 },
  SeatSide: { dust: 0.12, scuff: 0.45, grease: 0.3 },
  SeatTrim: { dust: 0.4, scuff: 0.6, grease: 0.2 },
  Carpet: { dust: 0.45, scuff: 0, grease: 0 },
  Gloss: { dust: 0.35, scuff: 0.35, grease: 1 },
  Satin: { dust: 0.2, scuff: 0.5, grease: 0.6 },
  Chrome: { dust: 0.15, scuff: 0.4, grease: 0.8 },
  Grip: { dust: 0.3, scuff: 0.4, grease: 0.4 },
  RimLeather: { dust: 0, scuff: 0.3, grease: 0.5 },
  Vent: { dust: 0.8, scuff: 0, grease: 0 },
  Pillar: { dust: 0.1, scuff: 0.25, grease: 0.15 },
  HVACPanel: { dust: 0.35, scuff: 0.3, grease: 0.6 },
  ShiftGate: { dust: 0.6, scuff: 0.4, grease: 0.3 },
};

/** shine: polished by skin; fade: rubbed pale; mud: brought in under the shoes; scrape: knocked by shoes and nails. */
type Use = "shine" | "fade" | "mud" | "scrape";
type Rub = {
  on: readonly string[];
  use: Use;
  /** The middle of the place, and how far it reaches each way (m): a soft ellipsoid. */
  at: readonly [number, number, number];
  reach: readonly [number, number, number];
  much: number;
};

/** The car's left is +X, so the driver sits at −X (cockpit.py, DRIVER_X). */
const RUBS: readonly Rub[] = [
  // Getting in and out: over the bolsters on the door side, the driver's far more than the other.
  { on: ["SeatSide"], use: "fade", at: [-0.6, -0.36, 0.0], reach: [0.07, 0.09, 0.17], much: 0.9 },
  { on: ["SeatSide"], use: "fade", at: [-0.59, -0.1, -0.2], reach: [0.07, 0.16, 0.12], much: 0.7 },
  { on: ["SeatSide"], use: "fade", at: [0.6, -0.36, 0.0], reach: [0.06, 0.08, 0.14], much: 0.35 },
  { on: ["Seat"], use: "fade", at: [-0.37, -0.38, 0.05], reach: [0.17, 0.12, 0.18], much: 0.4 },
  { on: ["Seat"], use: "fade", at: [-0.37, -0.02, -0.25], reach: [0.15, 0.2, 0.14], much: 0.35 },
  // Elbows on the armrests, hands on the pulls, the switches and the lever.
  {
    on: ["SeatSide", "DoorTrim"],
    use: "shine",
    at: [-0.72, -0.09, 0.08],
    reach: [0.12, 0.05, 0.14],
    much: 0.9,
  },
  {
    on: ["SeatSide", "DoorTrim"],
    use: "shine",
    at: [0.72, -0.09, 0.14],
    reach: [0.12, 0.05, 0.12],
    much: 0.4,
  },
  {
    on: ["DoorTrim", "Gloss"],
    use: "scrape",
    at: [-0.78, 0.035, 0.56],
    reach: [0.12, 0.07, 0.13],
    much: 0.8,
  },
  { on: ["DoorTrim", "Gloss"], use: "scrape", at: [0.78, 0.035, 0.56], reach: [0.12, 0.07, 0.13], much: 0.4 },
  { on: ["Grip"], use: "shine", at: [0, -0.09, 0.355], reach: [0.05, 0.06, 0.05], much: 1 },
  { on: ["DashTrim", "Gloss"], use: "scrape", at: [0, -0.23, 0.12], reach: [0.13, 0.06, 0.17], much: 0.6 },
  // Shoes: the heel by the accelerator, the feet of the others, the lower doors and the console's flank.
  { on: ["Carpet"], use: "mud", at: [-0.42, -0.575, 0.7], reach: [0.17, 0.12, 0.2], much: 1 },
  { on: ["Carpet"], use: "fade", at: [-0.43, -0.575, 0.76], reach: [0.05, 0.08, 0.06], much: 0.9 },
  { on: ["Carpet"], use: "mud", at: [0.38, -0.575, 0.6], reach: [0.2, 0.12, 0.22], much: 0.7 },
  { on: ["Carpet"], use: "mud", at: [0.0, -0.575, -0.45], reach: [0.7, 0.12, 0.12], much: 0.5 },
  { on: ["DoorTrim", "SeatTrim"], use: "scrape", at: [-0.8, -0.52, 0.3], reach: [0.3, 0.15, 0.5], much: 1 },
  { on: ["DoorTrim", "SeatTrim"], use: "scrape", at: [0.8, -0.52, 0.2], reach: [0.3, 0.15, 0.6], much: 0.7 },
  { on: ["DashTrim"], use: "scrape", at: [-0.13, -0.42, 0.42], reach: [0.05, 0.16, 0.22], much: 0.8 },
  { on: ["Gloss", "Satin"], use: "scrape", at: [-0.4, -0.45, 0.81], reach: [0.2, 0.12, 0.1], much: 1 },
  // The belt runs over the pillar's edge; hands pull at it.
  { on: ["Pillar"], use: "mud", at: [-0.7, 0.25, -0.36], reach: [0.15, 0.2, 0.06], much: 0.35 },
];

/** On the wheel's own frame (its middle, +X the car's left, +Y up): the hands at 10 and 2, a palm at the bottom. */
const WHEEL_RUBS: readonly Rub[] = [
  { on: ["RimLeather"], use: "shine", at: [0.155, 0.1, 0], reach: [0.055, 0.075, 0.03], much: 1 },
  { on: ["RimLeather"], use: "shine", at: [-0.155, 0.1, 0], reach: [0.055, 0.075, 0.03], much: 1 },
  { on: ["RimLeather"], use: "fade", at: [-0.165, 0.085, 0], reach: [0.03, 0.04, 0.03], much: 0.6 },
  { on: ["RimLeather"], use: "fade", at: [0.06, -0.175, 0], reach: [0.06, 0.03, 0.03], much: 0.45 },
  { on: ["Grip"], use: "shine", at: [0, -0.03, -0.06], reach: [0.05, 0.03, 0.03], much: 0.5 },
];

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

/** Lays a cabin material's wear on it. `rubs` are those of the part's own frame. */
function wear(m: MeshStandardMaterial, stuff: Stuff, rubs: readonly Rub[]): void {
  const at = varying(positionGeometry);
  const normal = varying(attribute<"vec3">("normal", "vec3"));
  const n = abs(normal);
  const side = select(n.x.greaterThan(n.z), at.zy, at.xy);
  const tile = texture(
    cabinTile(),
    select(n.y.greaterThan(0.7), at.xz, side).div(TILE).add(vec2(0.31, 0.17)),
  ).rgb;
  const mine = rubs.filter((rub) => rub.on.includes(m.name));
  const [shine, fade, mud, scrape] = (["shine", "fade", "mud", "scrape"] as const).map((use) =>
    share(mine, use, at),
  );

  let colour: Node<"vec3"> = materialColor.rgb;
  let rough: Node<"float"> = materialRoughness;
  if (fade) {
    // Threads and hide go pale unevenly: along the scuffs first.
    const pale = clamp(fade.mul(tile.b.mul(0.8).add(0.45)), 0, 1);
    colour = mix(colour, colour.mul(1.7).add(0.012), pale);
  }
  if (shine) {
    const worn = clamp(shine.mul(tile.g.mul(0.5).add(0.65)), 0, 1);
    colour = mix(colour, colour.mul(0.72), worn);
    rough = mix(rough, 0.24, worn);
  }
  const scuffs = tile.b.mul(scrape ? scrape.mul(0.9).add(0.22) : 0.22).mul(stuff.scuff);
  colour = mix(colour, vec3(...SCUFF), clamp(scuffs, 0, 0.8));
  if (mud) colour = mix(colour, vec3(...MUD), clamp(mud.mul(tile.r.mul(0.9).add(0.25)), 0, 0.8));
  if (stuff.grease > 0) rough = rough.add(tile.g.sub(0.3).mul(0.4 * stuff.grease));
  if (stuff.dust > 0) {
    // What faces up holds it; hands and sleeves keep the shiny places clean.
    const lies = smoothstep(0.35, 0.9, normal.y)
      .mul(tile.r)
      .mul(shine ? float(1).sub(clamp(shine, 0, 1)) : 1);
    colour = mix(colour, vec3(...DUST), clamp(lies.mul(stuff.dust * 0.42), 0, 0.6));
    rough = mix(rough, 0.95, clamp(lies.mul(stuff.dust), 0, 1));
  }
  m.colorNode = vec4(colour, materialColor.a);
  m.roughnessNode = clamp(rough, 0.05, 1);
}

let tile: ReturnType<typeof groundTile> | null = null;
const cabinTile = () => (tile ??= groundTile(wearUrl, false));

/** Materials that take wear, by the frame their part stands in: the wheel turns, the rest is the cabin. */
export function wearCabin(root: Object3D): void {
  const wheel = root.getObjectByName("SteeringWheel");
  const isOnWheel = (o: Object3D | null): boolean => !!o && (o === wheel || isOnWheel(o.parent));
  const done = {
    wheel: new Map<Material, Material>(),
    cabin: new Map<Material, Material>(),
    part: new Map<Material, Material>(),
  };
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const onWheel = isOnWheel(o);
    // Parts with a frame of their own (stalks, mirrors, cluster) get the stuff's wear but none of the places.
    const isStill = !onWheel && isIdentity(o, root);
    const frame = onWheel ? "wheel" : isStill ? "cabin" : "part";
    const worn = (m: Material): Material => {
      const stuff = STUFFS[m.name];
      if (!stuff || !(m instanceof MeshStandardMaterial)) return m;
      // One glb material lies on several frames, and what it looks like depends on the frame.
      let own = done[frame].get(m);
      if (!own) {
        const c = m.clone();
        wear(c, stuff, onWheel ? WHEEL_RUBS : isStill ? RUBS : []);
        done[frame].set(m, (own = c));
      }
      return own;
    };
    o.material = Array.isArray(o.material) ? o.material.map(worn) : worn(o.material);
  });
}

function isIdentity(o: Object3D, root: Object3D): boolean {
  for (let p: Object3D | null = o; p && p !== root; p = p.parent) {
    if (p.position.lengthSq() > 1e-10 || Math.abs(p.quaternion.w) < 1 - 1e-6) return false;
  }
  return true;
}
