import { type Node, RepeatWrapping, SRGBColorSpace, Texture, TextureLoader } from "../gpu";
import { clamp, float, max, mix, positionWorld, smoothstep, texture, vec2, vec3 } from "../gpu/shader";
import wearUrl from "../../assets/wear/textures/ground_wear.png?url";
import { QUALITY } from "../device";
import { cityOrigin } from "./cityOrigin";
import { placeAge } from "./streetWear";

/**
 * What the years leave on the ground: cracks, the bitumen poured into them, oil, damp, holes that were mended
 * (scripts/textures/ground_wear.py). The asphalt and paving tiles come back every 4 m, so none of it may be in
 * them. It is laid by where the ground is in the city, twice, at two sizes and turned, and an old place shows
 * more of it than a new one.
 */

/** m the tile covers, first and second reading. Both go into the origin's period (cityOrigin.ts, 576 m). */
const TILE = 14.4;
const TURNED_TILE = 19.2;
/** In the light they are seen in (linear). */
const CRACK = [0.012, 0.011, 0.01] as const;
const TAR = [0.014, 0.014, 0.015] as const;

/**
 * A tile that repeats. Why not load in Node: the tests build these materials without a DOM (or with a stub of
 * one), and TextureLoader needs one; an empty texture keeps the material's shape (and its program key) the same.
 */
export function groundTile(url: string, isColour: boolean): Texture {
  // Some tests stub a partial `document`; the loader needs createElementNS.
  const isBrowser = typeof document !== "undefined" && typeof document.createElementNS === "function";
  const t = isBrowser ? new TextureLoader().load(url) : new Texture();
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  if (isColour) t.colorSpace = SRGBColorSpace;
  return t;
}

let tile: Texture | null = null;

export type GroundWear = {
  /** 1 in an open crack. */
  crack: Node<"float">;
  /** 1 on bitumen and fresh oil: black, and smooth. */
  tar: Node<"float">;
  /** What the ground's colour is multiplied by: damp and mended places under 1, dusty ones over it. */
  tone: Node<"float">;
  /** How old the place is, 0 (new) … 1. */
  age: Node<"float">;
};

/** How: three texture reads (one on phones, which take every place for middle-aged). */
export function groundWear(): GroundWear {
  tile ??= groundTile(wearUrl, false);
  const at = positionWorld.add(cityOrigin).xz;
  const here = texture(tile, at.div(TILE)).rgb;
  const turned = QUALITY.isMobile
    ? null
    : texture(tile, vec2(at.y, at.x.negate()).div(TURNED_TILE).add(0.37)).rgb;
  const age = QUALITY.isMobile ? float(0.5) : placeAge();
  // An old place opens further down the tile's scale: the branches, then the net round a weak spot.
  const from = age.mul(-0.72).add(0.86);
  const broken = turned ? max(here.r, turned.r) : here.r;
  const tone = turned ? here.b.add(turned.b).mul(0.5) : here.b;
  return {
    crack: smoothstep(from, from.add(0.22), broken).mul(0.9),
    tar: turned ? max(here.g, turned.g) : here.g,
    tone: tone.sub(0.5).mul(1.1).add(1.02),
    age,
  };
}

/**
 * `own` (a linear colour) under that wear. `share`: how much of the cracks and the tar the ground takes, 1 for
 * asphalt; loose ground has no cracks, and shows only the tone.
 */
export function wornGround(
  own: Node<"vec3">,
  { crack, tar, tone }: GroundWear,
  share: number | Node<"float"> = 1,
): Node<"vec3"> {
  const black = mix(own.mul(tone), vec3(...TAR), clamp(tar.mul(0.72).mul(share), 0, 1));
  return mix(black, vec3(...CRACK), crack.mul(share));
}
