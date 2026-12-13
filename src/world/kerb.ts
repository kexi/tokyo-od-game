/**
 * Kerb height the game draws its paving at (m above the street's ground): PLATEAU LOD2 has no
 * heights across the road, so every 歩道 and 島 is raised by this much (pavements.ts). 15 cm is the
 * least a kerb may stand over the carriageway (移動等円滑化基準 第7条, roadStandards.ts KERB_HEIGHT);
 * the paving itself at the kerb's top is the older マウントアップ form. Kept apart from pavements.ts
 * so the shape rules (shapeRules/sidewalkRules.ts) can read it without the renderer's imports.
 */
export const KERB = 0.15;
