import { z } from "zod";
import { VEHICLE_HEAD } from "./heads";

/**
 * How a signal head is held up (取付). The game uses `arm` (車両用, hung over the lane) and
 * `pole` (歩行者用, on its pole beside the crosswalk); 歩道橋添架 and 標識との共架 are declared so
 * later phases can add them without a new shape.
 *
 * The heights and the drawing scale are the game's values since 2026-10-04, not a standard's:
 * `verified: false` until the 道路交通法施行規則 (信号機の構造) is read from e-Gov.
 */
export const SignalMountSchema = z.strictObject({
  kind: z.enum(["arm", "pole", "footbridge", "signal-share"]),
  /** Height of the main housing's centre above the ground under it. */
  centreHeightM: z.number().positive(),
  /** How far the head stands out from its pole (pole mounts). */
  offsetM: z.number().nonnegative(),
  /** The game draws heads this much larger than life so they read at driving distance. */
  drawScale: z.number().positive(),
  verified: z.boolean(),
});
export type SignalMount = z.output<typeof SignalMountSchema>;

/** 車両用灯器 on its arm: 5.2 m to the housing's centre, drawn 1.3 times life size. */
export const ARM_MOUNT = SignalMountSchema.parse({
  kind: "arm",
  centreHeightM: 5.2,
  offsetM: 0,
  drawScale: 1.3,
  verified: false,
});

/** 歩行者用灯器 on its pole: 2.75 m above the pavement, 0.3 m out from the pole. */
export const PED_POLE_MOUNT = SignalMountSchema.parse({
  kind: "pole",
  centreHeightM: 2.75,
  offsetM: 0.3,
  drawScale: 1,
  verified: false,
});

/** The mounts by the name a head's `mount` gives (src/signals/heads.ts). */
export const SIGNAL_MOUNTS: Record<"arm" | "pole", SignalMount> = { arm: ARM_MOUNT, pole: PED_POLE_MOUNT };

/**
 * Fraction along the arm from the pole towards the head, or null to mount above it.
 * At a skew junction the visor can hide the end of the name even when the housing fits.
 * Reserve its projected depth out to 60° either side of the approach axis.
 */
export function namePlateFraction(acrossM: number, alongM: number, widthM: number): number | null {
  const slope = Math.tan(Math.PI / 3);
  const usable = Math.abs(acrossM) - Math.abs(alongM) * slope;
  const { housing, visor } = VEHICLE_HEAD;
  const depth = housing.dM / 2 + (visor?.depthM ?? 0);
  const clearance = (housing.wM / 2 + depth * slope) * ARM_MOUNT.drawScale + 0.3;
  const fits = usable > clearance + widthM + 0.4;
  return fits ? 1 - (clearance + widthM / 2) / usable : null;
}
