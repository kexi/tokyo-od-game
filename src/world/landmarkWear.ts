import { MeshStandardMaterial, type Material, type Node } from "../gpu";
import { clamp, materialColor, mix, vec3, vec4 } from "../gpu/shader";
import { stainsOfPlace, weatheredColour } from "./streetWear";
import { castColour } from "./wornConcrete";

/**
 * The years on the landmarks. Their own pictures (scripts/textures/landmark_textures.py and the others) are
 * window grids, lattices and tiles that come back every few metres, and most of their parts are one flat colour;
 * here each part takes the weather its stuff would, by where it stands. By the material's name, so that a day
 * material and its lit twins (Light_<mode>_<part>) wear alike: switching the lights must not clean the wall.
 */
export type LandmarkStuff = {
  dirt: number;
  rust: number;
  /** Flat colour that is concrete or stone: the cast face's panels, pores and cracks (wornConcrete.ts). */
  isCast?: boolean;
};

/** First match wins. What none matches (glass, lamps, seats, the pitch) stays clean. */
const STUFFS: readonly (readonly [RegExp, LandmarkStuff | null])[] = [
  // Too far to see it on, washed, or lit from behind.
  [/Far|Glass|Lamp|Strobe|Lobby|Opening|Recess|Field|Seats|ClockFace|Fixture|Galleria|_Obs$/, null],
  // Roofs hold what falls on them. Those with a picture of tiles or sheets keep it, and are steep enough to shed most.
  [/SlateRoof|CopperRoof|RoofEdge|Ridge|Shachi|(ZJ|CC)_Roof$/, { dirt: 0.3, rust: 0 }],
  [/RoofUnder|Soffit/, { dirt: 0.5, rust: 0 }],
  [/Roof|RB_Floor|PT_Deck|CC_Deck/, { dirt: 1.5, rust: 0, isCast: true }],
  // Painted steel by the sea or high in the wind: chalked, streaked, rust at the seams.
  [/Tower$|Truss|Cable|Hanger|Rail|Fence|Mast/, { dirt: 0.8, rust: 0.3 }],
  [/TT_(Orange|White|Tiara|Core)|Ironwork|CanopySteel/, { dirt: 1, rust: 0.3 }],
  [/SK_/, { dirt: 0.35, rust: 0 }],
  [/TT_(Deck|DeckWall|FootTown)$|Frame/, { dirt: 0.55, rust: 0.1 }],
  // Timber and lacquer: no rust, soot under the eaves.
  [/Vermilion|ZJ_Lattice|Bracket|Door/, { dirt: 1, rust: 0 }],
  [/Gold|Titanium|Louver|Crown|CopperTrim/, { dirt: 0.5, rust: 0 }],
  // Cast or cut: the flat ones get a face, the pictures keep theirs.
  [/Pier|Anchorage|Concrete|ST_Base|ZJ_Stone|Podium|Pilotis/, { dirt: 1.2, rust: 0, isCast: true }],
  [/Stone|Plaster|Wall|Coping|Panel|Cornice|Column|Pyramid|HS_White/, { dirt: 1, rust: 0 }],
  [/Facade|Wing|Brick|Granite/, { dirt: 0.7, rust: 0 }],
];

/** The stuff of a landmark's material by its name in the glb, or null for what stays clean. */
export function landmarkStuff(name: string): LandmarkStuff | null {
  const part = name.replace(/^(Day|Light_[A-Za-z]+?)_(?=[A-Z]{2}_)/, "");
  return STUFFS.find(([pattern]) => pattern.test(part))?.[1] ?? null;
}

/** m over which a wall this tall changes: the street's 4.8 m tile reads as an even grey on 200 m of tower. */
const BROAD = 57.6;

function wornLandmark({ dirt, rust, isCast }: LandmarkStuff): Node<"vec4"> {
  const own = isCast ? castColour(materialColor.rgb) : materialColor.rgb;
  const broad = stainsOfPlace(BROAD);
  const share = clamp(broad.g.mul(0.42).add(broad.r.mul(0.34)).mul(dirt), 0, 0.55);
  const streaked = mix(own, own.mul(vec3(0.42, 0.4, 0.36)), share);
  // The lattices are pictures with holes: their alpha stays.
  return vec4(weatheredColour(streaked, { dirt: dirt * 0.8, rust, splash: false }), materialColor.a);
}

/** Lays the weather on a landmark's material, once. */
export function wearLandmark(m: Material): void {
  const stuff = landmarkStuff(m.name);
  if (!stuff || !(m instanceof MeshStandardMaterial)) return;
  m.colorNode = wornLandmark(stuff);
}
