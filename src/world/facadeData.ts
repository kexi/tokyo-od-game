import type { BuildingRecords } from "./buildingRecords";
import { TEXTURE_STOREY_M, USES, facadeRule, signboardRule, type BuildingFacts } from "./districtRules";
import type { SignCandidate } from "./signWalls";

export { S, STYLES } from "./districtRules";

/**
 * The façade attribute's x packs what the district rules decided for the building, its integer part
 * in bits: the style (texture layer) in the low 3, the use behind its windows + 1 in the next 3
 * (0: the style's own use; 1–6, USES order, 6 a station building), and a shop front in bit 6. The fraction is the building's brightness
 * tint (0.05–0.95). y is the height above the building's base in texture storeys of 3.5 m (the
 * record's own storeys stretched to them; see districtRules.ts storeyHeight).
 * Why not a third component: the attribute's layout is in three's pipeline key, which the
 * stand-ins (facadeShaderLayouts.ts), the far skyline's compile and the QA scenes all match, and
 * the near town's memory budgets were set with a vec2 (plateau-buildings.md); float32 holds the
 * integers up to 127 with the tint's fraction to 1e-5.
 */
export const FACADE_USE_BITS = 8;
export const FACADE_SHOP_BIT = 64;

/** x of the façade attribute for a building: see FACADE_USE_BITS. */
export function packFacade(style: number, use: number, shopFront: boolean, tint: number): number {
  return style + FACADE_USE_BITS * (use + 1) + (shopFront ? FACADE_SHOP_BIT : 0) + 0.05 + 0.9 * tint;
}

/** What the shader reads back out of x (as facade.ts decodes it). */
export function unpackFacade(x: number): { style: number; use: number; shopFront: boolean; tint: number } {
  const code = Math.floor(x);
  const style = code % FACADE_USE_BITS;
  const useCode = Math.floor(code / FACADE_USE_BITS) % FACADE_USE_BITS;
  const shopFront = code >= FACADE_SHOP_BIT;
  return { style, use: useCode - 1, shopFront, tint: (x - code - 0.05) / 0.9 };
}

/** A number in [0, 1) from two integers (a building's seed and what it is asked for). */
export const hash = (a: number, b: number) => {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};

/**
 * The salts of a building's draws for its 袖看板 (districtRules.ts signboardRule's rSign and rSecond).
 * Named so the Mac edition reads the same numbers (native/SignboardRules.cmake).
 */
export const SIGNBOARD_DRAWS = { carried: 0x516e, second: 0x2c01 } as const;

/** No record for a building: the height rule decides. */
const NO_FACTS = { usage: 0, zone: 0, storeys: 0 } as const;

/**
 * Identical vertex order and Float32 rounding, shared by the worker and yielding fallback.
 * `records`: the tile's building records by feature id (buildingRecords.ts), or null (the height
 * rule for every building, as before the records were read). `signs`, when given, collects the
 * buildings that carry 袖看板 (districtRules.ts signboardRule), judged by the façade they get here.
 * `sunk`: how far each vertex was taken down after `ecef` was read (buildingFeet.ts, m; null: none).
 * Everything is decided from `ecef` as PLATEAU has it (the base, the height rule, the storeys, the
 * tile's seed), and a sunk vertex only reads that much lower: the skirt under a building is storeys
 * below its first (y < 0), and the building is not restyled.
 */
export function* facadeAttributeSteps(
  count: number,
  ecef: Float32Array,
  idAt: ((vertex: number) => number) | null,
  records: BuildingRecords | null = null,
  signs: SignCandidate[] | null = null,
  sunk: ArrayLike<number> | null = null,
): Generator<void, Float32Array> {
  // Local "up" for the tile: the radial direction at its centre (≤0.2° from the ellipsoid normal).
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < count; i++) {
    const isChunkStart = i % 4096 === 0;
    if (isChunkStart) yield;
    cx += ecef[i * 3];
    cy += ecef[i * 3 + 1];
    cz += ecef[i * 3 + 2];
  }
  const len = Math.hypot(cx, cy, cz) || 1;
  const [ux, uy, uz] = [cx / len, cy / len, cz / len];
  const heights = new Float32Array(count);
  const low = new Map<number, number>();
  const high = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const isChunkStart = i % 4096 === 0;
    if (isChunkStart) yield;
    const h = ecef[i * 3] * ux + ecef[i * 3 + 1] * uy + ecef[i * 3 + 2] * uz;
    heights[i] = h;
    const id = idAt ? Math.round(idAt(i)) : 0;
    low.set(id, Math.min(low.get(id) ?? Infinity, h));
    high.set(id, Math.max(high.get(id) ?? -Infinity, h));
  }
  // A tile-wide seed so the same batch id in different tiles gets an independent style, for a
  // building without an id of its own in its record.
  const tileSeed = Math.round(cx / count) ^ Math.round(cz / count);
  const packed = new Map<number, number>();
  const storeyScale = new Map<number, number>();
  let styled = 0;
  for (const [id, lo] of low) {
    const isStyleChunk = styled++ % 256 === 0;
    if (isStyleChunk) yield;
    const tallM = (high.get(id) ?? lo) - lo;
    const hasRecord = records !== null && id >= 0 && id < records.usage.length;
    const facts: BuildingFacts = hasRecord
      ? { usage: records.usage[id], zone: records.zone[id], storeys: records.storeys[id], tallM }
      : { ...NO_FACTS, tallM };
    // The building's own random numbers: from its gml:id when it has one (the same in every tile),
    // else from the tile and the batch id, as before.
    const buildingSeed = hasRecord ? records.seed[id] : 0;
    const hasOwnSeed = buildingSeed !== 0;
    const rStyle = hasOwnSeed ? hash(buildingSeed, 0x51) : hash(tileSeed, id);
    const rShop = hasOwnSeed ? hash(buildingSeed, 0x5a0) : hash(tileSeed ^ 0x5a0, id);
    const tint = hasOwnSeed ? hash(buildingSeed, 0x7171) : hash(id, tileSeed + 1);
    const rule = facadeRule(facts, rStyle, rShop);
    packed.set(id, packFacade(rule.style, rule.use, rule.shopFront, tint));
    storeyScale.set(id, TEXTURE_STOREY_M / rule.storeyM);
    // Only a building with a gml:id of its own: without one its signs could not be the same on every load.
    if (!signs || !hasOwnSeed) continue;
    const carried = signboardRule(
      facts,
      rule,
      hash(buildingSeed, SIGNBOARD_DRAWS.carried),
      hash(buildingSeed, SIGNBOARD_DRAWS.second),
    );
    const isBare = carried.columns === 0;
    if (isBare) continue;
    signs.push({ id, seed: buildingSeed, zone: facts.zone, storeyM: rule.storeyM, rule: carried });
  }
  const attr = new Float32Array(count * 2);
  // A building whose id the records do not know (and the far skyline's stand-in): style 0's own use.
  const fallback = packFacade(0, USES.indexOf("office"), false, 0.5);
  for (let i = 0; i < count; i++) {
    const isChunkStart = i % 4096 === 0;
    if (isChunkStart) yield;
    const id = idAt ? Math.round(idAt(i)) : 0;
    attr[i * 2] = packed.get(id) ?? fallback;
    const h = sunk ? heights[i] - sunk[i] : heights[i];
    attr[i * 2 + 1] = (h - (low.get(id) ?? heights[i])) * (storeyScale.get(id) ?? 1);
  }
  return attr;
}
