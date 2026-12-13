import { CROSSWALK_KERB_STEP, PAVEMENT_GRADE } from "../law/roadStandards";
import { CROSSWALK_DEPTH } from "./streetAssumptions";

/**
 * Kerb height the game draws its paving at (m above the street's ground): PLATEAU LOD2 has no
 * heights across the road, so every 歩道 and 島 is raised by this much (pavements.ts). 15 cm is the
 * least a kerb may stand over the carriageway (移動等円滑化基準 第7条, roadStandards.ts KERB_HEIGHT);
 * the paving itself at the kerb's top is the older マウントアップ form. Kept apart from pavements.ts
 * so the shape rules (shapeRules/sidewalkRules.ts) can read it without the renderer's imports.
 */
export const KERB = 0.15;

/** The step (m) a 歩道 keeps over the carriageway where a 横断歩道 meets it (移動等円滑化基準 第9条). */
export const CROSSWALK_STEP = CROSSWALK_KERB_STEP.value;

/** Half a cut-down's flat along the street (m): the 横断歩道's own half depth (CROSSWALK_DEPTH). */
export const CUT_DOWN_HALF = CROSSWALK_DEPTH.value / 2;

/**
 * How long (m) a cut-down's paving takes to rise from CROSSWALK_STEP back to KERB at the 歩道's
 * grade along (移動等円滑化基準 第6条, 5 %): 13 cm over 2.6 m.
 */
export const CUT_DOWN_RAMP = (KERB - CROSSWALK_STEP) / PAVEMENT_GRADE.value.along.standard;

/** How far (m) along the street from a 横断歩道's centre its cut-down lowers the kerb. */
export const CUT_DOWN_ALONG = CUT_DOWN_HALF + CUT_DOWN_RAMP;
