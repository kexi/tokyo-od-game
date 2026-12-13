/**
 * Land-use classes for the ground off the road (groundMaterials.ts): which OSM areas say what the
 * ground is, and how the photo's green is read inside them. The build (scripts/landuse.ts) keeps the
 * areas of these classes; the game paints one channel per class into a mask per terrain chunk.
 *
 * Why classes that read the photo, not one material each: a park is lawn, trees, paths and plazas;
 * OSM draws one polygon round all of it. Inside a park the photo's green is lawn and the rest is
 * earth (Tokyo's park paths are mostly 土系舗装), where outside any area the rest is concrete.
 */
export const LANDUSE_CLASSES = ["earth", "lawn", "gravel", "paved"] as const;
export type LanduseClass = (typeof LANDUSE_CLASSES)[number];
/**
 * The mask's channel (R, G, B, A) of each class. Where areas overlap, the smaller one is painted
 * last and wins (a pitch or a car park inside a park keeps its own class): the build sorts each
 * tile's areas largest first.
 */
export const LANDUSE_CHANNEL: Record<LanduseClass, number> = { earth: 0, lawn: 1, gravel: 2, paved: 3 };

const EARTH_SURFACES = new Set([
  "dirt",
  "earth",
  "ground",
  "sand",
  "clay",
  "unpaved",
  "compacted",
  "fine_gravel",
]);
const LAWN_SURFACES = new Set(["grass", "artificial_turf"]);
const PAVED_SURFACES = new Set(["asphalt", "concrete", "paved", "paving_stones", "acrylic", "tartan"]);
const LEISURE_EARTH = new Set(["park", "garden", "playground", "dog_park", "common", "nature_reserve"]);
const LANDUSE_EARTH = new Set([
  "recreation_ground",
  "farmland",
  "allotments",
  "orchard",
  "construction",
  "brownfield",
]);
const LAWN = new Set(["grass", "meadow", "village_green"]);
/** Parking that is not on the ground (a garage's deck or a basement) leaves the ground as it is. */
const PARKING_OFF_GROUND = new Set(["multi-storey", "underground", "rooftop"]);

/**
 * The class of an OSM area, or null when it says nothing about the ground (a school's whole
 * campus, a building, a residential block).
 * - paved: amenity=parking on the ground; pitches of asphalt, acrylic or tartan.
 * - lawn: landuse=grass・meadow・village_green, natural=grassland, golf courses, grass pitches.
 * - gravel: cemeteries (墓地 are gravel between the stones) and rail yards (ballast).
 * - earth: parks, gardens, playgrounds, recreation grounds, farms, construction sites, woods, and
 *   pitches and tracks of dirt or with no surface (most of Tokyo's 校庭 and park grounds).
 */
export function landuseClass(tags: Readonly<Record<string, string>>): LanduseClass | null {
  const surface = tags.surface ?? "";
  const isPitch = tags.leisure === "pitch" || tags.leisure === "track";
  if (isPitch) {
    if (LAWN_SURFACES.has(surface)) return "lawn";
    if (PAVED_SURFACES.has(surface)) return "paved";
    if (EARTH_SURFACES.has(surface) || surface === "") return "earth";
    return null;
  }
  const isGroundParking = tags.amenity === "parking" && !PARKING_OFF_GROUND.has(tags.parking ?? "");
  if (isGroundParking) return "paved";
  if (tags.landuse === "cemetery" || tags.amenity === "grave_yard" || tags.landuse === "railway")
    return "gravel";
  if (LAWN.has(tags.landuse ?? "") || tags.natural === "grassland" || tags.leisure === "golf_course")
    return "lawn";
  if (LEISURE_EARTH.has(tags.leisure ?? "") || LANDUSE_EARTH.has(tags.landuse ?? "")) return "earth";
  if (tags.landuse === "forest" || tags.natural === "wood" || tags.natural === "scrub") return "earth";
  return null;
}
