import { z } from "zod";

/**
 * The 料金所 on the 23 wards' expressways (public/data/tollbooths/toll-booths.json, written by
 * scripts/expresswayTollBooths.ts from OpenStreetMap at the extract public/data/expressway is built
 * from). The game stands an entrance's ETC gate at the booth on its ramp (src/world/entranceMarks.ts).
 */

/** Served path under the base URL. */
export const TOLL_BOOTHS_PATH = "data/tollbooths/toll-booths.json";

/** West, south, east, north (degrees): the 23 wards with a margin. */
export const TOLL_BOOTHS_BOX: [number, number, number, number] = [139.56, 35.52, 139.92, 35.82];

const BoothSchema = z.object({
  id: z.number().int(),
  lon: z.number(),
  lat: z.number(),
  /** barrier=toll_booth (a booth or an ETC lane with a bar) or highway=toll_gantry (free-flow, no bar). */
  kind: z.enum(["booth", "gantry"]),
});

export const TollBoothFileSchema = z.object({
  source: z.string(),
  osmTimestamp: z.string(),
  box: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  booths: z.array(BoothSchema),
});

export type TollBooth = z.infer<typeof BoothSchema>;
export type TollBoothFile = z.infer<typeof TollBoothFileSchema>;
