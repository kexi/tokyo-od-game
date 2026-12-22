import { MeshStandardMaterial, type Material } from "../gpu";
import { type Handled, wearByHand } from "./handledWear";
import { type StreetWear, weathered } from "./streetWear";

/**
 * How the small things that have no picture of their own are worn, by the names of their materials in the glb
 * (scripts/blender). What is not named (lenses, lamps, glass, skin) stays clean.
 */

/** Out in the rain for ten years and more: zinc gone dull and rusting at the joints, paint run with soot. */
export const ORBIS_WEAR: Readonly<Record<string, StreetWear>> = {
  Galvanized: { dirt: 0.8, rust: 0.32 },
  Grating: { dirt: 1.1, rust: 0.5 },
  Housing: { dirt: 1, rust: 0.2 },
  HousingDark: { dirt: 0.5, rust: 0 },
  SignFace: { dirt: 0.4, rust: 0.05 },
  SignBack: { dirt: 1, rust: 0.25 },
};

/** The fixed speed cameras (orbis.glb). */
export function weatherOrbis(materials: readonly Material[]): void {
  for (const m of materials) {
    const wear = ORBIS_WEAR[m.name];
    // No splash: the beams, the lane units and the boards are modelled from their own y = 0, up in the air.
    if (wear && m instanceof MeshStandardMaterial) weathered(m, { ...wear, splash: false });
  }
}

/** Set up for a day and taken away again: knocked in the van and scraped on the asphalt, not weathered. */
export const PORTABLE_WEAR: Readonly<Record<string, Handled>> = {
  Housing: { dust: 0.5, scuff: 0.75, grease: 0.4 },
  HousingDark: { dust: 0.6, scuff: 0.4, grease: 0.4 },
  RadarFace: { dust: 0.3, scuff: 0.3, grease: 0.2 },
  TripodMetal: { dust: 0.5, scuff: 0.9, grease: 0.4 },
  CaseAlu: { dust: 0.6, scuff: 1, grease: 0.6 },
  Rubber: { dust: 0.9, scuff: 0.4, grease: 0 },
};

/** The camera on a tripod (portable_orbis.glb). */
export function wearPortable(materials: readonly Material[]): void {
  for (const m of materials) {
    const wear = PORTABLE_WEAR[m.name];
    if (wear && m instanceof MeshStandardMaterial) wearByHand(m, wear, { standing: true });
  }
}

/** The checkpoint's things lie loose in the patrol car's boot: scraped, trodden on, never washed. */
export const PROP_WEAR: Readonly<Record<string, Handled>> = {
  ConeRed: { dust: 0.6, scuff: 0.95, grease: 0 },
  ConeReflective: { dust: 0.5, scuff: 0.8, grease: 0 },
  ConeBase: { dust: 1, scuff: 0.8, grease: 0 },
  BarYellow: { dust: 0.4, scuff: 0.9, grease: 0.2 },
  BarBlack: { dust: 0.4, scuff: 0.8, grease: 0.2 },
  BatonGrip: { dust: 0, scuff: 0.5, grease: 0.8 },
  SignBack: { dust: 0.4, scuff: 0.7, grease: 0.2 },
  SignFrame: { dust: 0.5, scuff: 0.9, grease: 0.2 },
  LampStand: { dust: 0.7, scuff: 0.9, grease: 0.2 },
};

/** The helicopter's plain metals; its painted skin has a picture of its own (scripts/textures/heli_wear.py). */
export const HELI_WEAR: Readonly<Record<string, Handled>> = {
  Trim: { dust: 0.5, scuff: 0.4, grease: 0.5 },
  Rotor: { dust: 0.3, scuff: 0.8, grease: 0.3 },
  Skid: { dust: 0.4, scuff: 0.9, grease: 0.4 },
  Exhaust: { dust: 0.3, scuff: 0.6, grease: 0.8 },
  SearchBody: { dust: 0.3, scuff: 0.5, grease: 0.3 },
};

/** The checkpoint's cones, bar, board, lamp and baton (checkpoint.glb). */
export function wearCheckpoint(materials: readonly Material[]): void {
  for (const m of materials) {
    const wear = PROP_WEAR[m.name];
    // The baton is carried; the rest stands on the road, each piece scraped where it stands.
    if (wear && m instanceof MeshStandardMaterial) wearByHand(m, wear, { standing: m.name !== "BatonGrip" });
  }
}

/** The checkpoint's board, whose face the game draws. */
export function wearBoard(face: MeshStandardMaterial): void {
  wearByHand(face, { dust: 0, scuff: 0.45, grease: 0.2 }, { standing: true });
}

/** The police helicopter (police_heli.glb). */
export function wearHeli(materials: readonly Material[]): void {
  for (const m of materials) {
    const wear = HELI_WEAR[m.name];
    if (wear && m instanceof MeshStandardMaterial) wearByHand(m, wear);
  }
}

/** By the material's name in stroller.glb: how what a family uses every day is worn. */
function strollerStuff(name: string): Handled | null {
  if (/Skin/.test(name)) return null;
  if (/Wheel|Tyre|Tire/.test(name)) return { dust: 0.4, scuff: 0.9, grease: 0 };
  if (/Fabric|Cloth|Seat|Pad/.test(name)) return { dust: 0.35, scuff: 0.25, grease: 0 };
  if (/Plastic/.test(name)) return { dust: 0.1, scuff: 0.4, grease: 0.9 };
  return { dust: 0.3, scuff: 0.65, grease: 0.3 };
}

/** What is stuck or screwed onto a vehicle: plates, lettering, the destination box, badges. */
const FITTINGS = /^(Plate|Decal|Dest|Badge)/;

/**
 * The plates and the lettering of a vehicle, whose pictures are drawn clean (every plate of a kind is one
 * picture): knocked and wiped like the body they are on, which has its wear in its own picture.
 */
export function wearFittings(m: Material): void {
  if (FITTINGS.test(m.name) && m instanceof MeshStandardMaterial && !m.colorNode) {
    wearByHand(m, { dust: 0, scuff: 0.7, grease: 0.4 });
  }
}

/** The charm on the mirror: years of sun and dust on plush, cord and brocade. */
export function wearCharms(materials: readonly Material[]): void {
  for (const m of materials) {
    if (m instanceof MeshStandardMaterial)
      wearByHand(m, { dust: 0.6, scuff: 0.3, grease: 0.15 }, { turn: 2 });
  }
}

/** The phone in a hand: its case scraped from the pocket, its glass full of finger marks. */
export function wearPhone(materials: readonly Material[]): void {
  for (const m of materials) {
    const isBody = /^Phone(Case|Metal|Glass)$/.test(m.name);
    if (isBody && m instanceof MeshStandardMaterial)
      wearByHand(m, { dust: 0.1, scuff: 0.8, grease: 1 }, { turn: 3 });
  }
}

/** A stroller's material; `turn` = which of several looks it has. */
export function wearStroller(m: MeshStandardMaterial, turn: number): void {
  const stuff = strollerStuff(m.name);
  if (stuff) wearByHand(m, stuff, { turn });
}
