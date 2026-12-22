/**
 * What a person wears, from their id alone: the crowd, the replays, the social app's portraits and the
 * bicycles' riders all build the same person from the same number (human.ts createHuman's `variant`).
 * The names are human.glb's nodes (scripts/blender/human.py): "" is the plain set, a shirt and trousers.
 */
export type HumanTop = "" | "Knit" | "Jacket";
export type HumanLegs = "" | "Slim";
export type HumanHair = "HairShort" | "HairCrop" | "HairBob" | "HairLong" | "HairBun";

export type HumanLook = {
  top: HumanTop;
  legs: HumanLegs;
  hair: HumanHair;
  head: "Head" | "HeadSoft";
  skirt: boolean;
  backpack: boolean;
  /** Across the shoulders and hips, against the plain figure. */
  width: number;
  shoes: number;
  bag: number;
  /** The jacket and its trousers are one cloth, whatever colours the person was given. */
  suit: number | null;
  /** What the legs wear under a skirt. */
  tights: number;
};

/** The plain figure: a uniform's wearer, the player on foot. */
export const PLAIN_LOOK: Readonly<HumanLook> = {
  top: "",
  legs: "",
  hair: "HairShort",
  head: "Head",
  skirt: false,
  backpack: false,
  width: 1,
  shoes: 0x2a2320,
  bag: 0x22252b,
  suit: null,
  tights: 0x2c2628,
};

const SUITS = [0x23283a, 0x2f3238, 0x1c1d22, 0x4a4d52, 0x3a332c];
const LEATHER = [0x1b1715, 0x3b2519, 0x5a3a26];
const TRAINERS = [0xe6e4de, 0xe6e4de, 0x2a2c30, 0x8c9096, 0x3a4a63];
const BAGS = [0x22252b, 0x22252b, 0x2f3b4c, 0x4b4a3c, 0x6a4a3a, 0x8b8f94];
const TIGHTS = [0x1d1a1c, 0x2c2628, 0x4a3b36];

/**
 * 0…1 from an id and a salt. Why not one multiplication: for small ids neighbouring salts then give
 * nearly the same number, and hair, shoes and bag would all follow the top (11 sets of clothes in all).
 */
function hashed(id: number, salt: number): number {
  let x = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return ((x ^ (x >>> 15)) >>> 0) / 2 ** 32;
}

/**
 * Whether the person with this id has a girl's given name: pedestrians.ts's list alternates girls'
 * and boys' and is even in length, so the draw's parity says which (tests/humanLook.test.ts).
 */
export function isFemaleId(id: number): boolean {
  return Math.abs(Math.imul(id + 1, 2654435761 + 2 * 97) >>> 0) % 2 === 0;
}

/**
 * The look of the person with this id. `rides`: on a bicycle, where the thighs come up level and a
 * skirt cut as a bell would stand through them, so trousers instead (everything else the same).
 */
export function lookFor(id: number, rides = false): HumanLook {
  const pick = <T>(list: readonly T[], salt: number) => list[Math.floor(hashed(id, salt) * list.length)];
  const isFemale = isFemaleId(id);
  const top: HumanTop = pick(
    isFemale ? ["", "Knit", "Knit", "Jacket"] : ["", "Knit", "Jacket", "Jacket"],
    11,
  );
  const isSuit = top === "Jacket";
  const skirt = isFemale && !isSuit && !rides && hashed(id, 12) < 0.45;
  // A skirt's waist goes over a tucked-in shirt; a sweatshirt would hang over it.
  const worn: HumanTop = skirt ? "" : top;
  return {
    top: worn,
    legs: skirt || hashed(id, 13) < (isFemale ? 0.65 : 0.25) ? "Slim" : "",
    hair: pick(
      isFemale
        ? (["HairBob", "HairLong", "HairLong", "HairBun"] as const)
        : (["HairShort", "HairShort", "HairCrop"] as const),
      14,
    ),
    head: isFemale ? "HeadSoft" : "Head",
    skirt,
    backpack: hashed(id, 15) < (isSuit ? 0.2 : 0.35),
    width: isFemale ? 0.92 : 0.98 + 0.06 * hashed(id, 16),
    shoes: isSuit || (skirt && hashed(id, 17) < 0.6) ? pick(LEATHER, 18) : pick(TRAINERS, 18),
    bag: pick(BAGS, 19),
    suit: isSuit ? pick(SUITS, 20) : null,
    tights: pick(TIGHTS, 21),
  };
}
