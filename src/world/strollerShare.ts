import { jstHourOfMs } from "./trafficVolume";
import {
  STROLLER_BASE_SHARE,
  STROLLER_BY_HOUR,
  STROLLER_MAX_PER_SCALE,
  STROLLER_MAX_SHARE,
  STROLLER_OFF_STREET,
  STROLLER_PLACE_LOW,
  STROLLER_PLACE_SPAN,
  STROLLER_RAIN,
} from "./streetLifeAssumptions";

/**
 * How likely a person spawned in the street crowd is to be pushing a stroller (Pedestrians.strollerShare),
 * from the town they are in, the game clock's hour and the rain. Pure functions only, so the tests can
 * check them without a scene. Every number is an assumption (streetLifeAssumptions.ts): no count of
 * strollers on the street exists. knowledge/bicycles-and-strollers.md has the table.
 *
 *   share = min(0.04, 0.015 × place × hour × rain)
 *   place = (0.5 + 1.5 × d / max(d, dd)) × (2 for people off the streets)
 *
 * Strollers are a share of the crowd (crowdVolume.ts), not people added to it.
 */

/** The place's factor, 0.5 (an office district by day) … 2 (residents only), from the town's densities. */
export function strollerPlace(density: number, dayDensity: number): number {
  const most = Math.max(density, dayDensity);
  const residents = most > 0 ? density / most : 0;
  return STROLLER_PLACE_LOW.value + STROLLER_PLACE_SPAN.value * residents;
}

/** The hour's factor at a clock hour (JST, 0–24 fractional): a step a clock hour. */
export function strollerHourFactor(hour: number): number {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  return STROLLER_BY_HOUR.value[h];
}

export type StrollerShareInput = {
  /** Residents per km² (areas.json `d`). */
  density: number;
  /** People in the daytime per km² (areas.json `dd`). */
  dayDensity: number;
  /** Clock hour, JST, 0–24 fractional. */
  hour: number;
  raining: boolean;
  /** Wandering a plaza or a park (no pavement network walk). */
  offStreet: boolean;
};

/** The share at a place, hour and weather (0 … STROLLER_MAX_SHARE). */
export function strollerShareAt(input: StrollerShareInput): number {
  const place =
    strollerPlace(input.density, input.dayDensity) * (input.offStreet ? STROLLER_OFF_STREET.value : 1);
  const rain = input.raining ? STROLLER_RAIN.value : 1;
  const share = STROLLER_BASE_SHARE.value * place * strollerHourFactor(input.hour) * rain;
  return Math.min(STROLLER_MAX_SHARE.value, share);
}

/** The most people pushing a stroller at once for a crowdScale: 1 / 2 / 3 at 0.5 / 1 / 1.4. */
export function strollerCap(crowdScale: number): number {
  return Math.max(1, Math.round(STROLLER_MAX_PER_SCALE.value * crowdScale));
}

/** The two shares the crowd draws from: on a pavement walk, and off the streets. */
export type StrollerShares = { onStreet: number; offStreet: number };

/** What the shares come from in a town (an AreaHit of src/geo/areas.ts). */
export type StrollerTown = { ward: string; town: string; density: number; dayDensity: number };

/**
 * The shares as the game runs (main.ts, beside updateCrowd): worked out again only when the town, the
 * game clock's minute or the rain has changed since the last call, as CrowdPlanner.
 */
export class StrollerPlanner {
  private key = "";

  /** The shares now (ms: the game clock, Environment.nowMs), or null when nothing they use changed. */
  next(town: StrollerTown, ms: number, raining: boolean): StrollerShares | null {
    const key = `${town.ward}|${town.town}|${Math.floor(ms / 60_000)}|${raining}`;
    if (key === this.key) return null;
    this.key = key;
    const hour = jstHourOfMs(ms);
    const at = (offStreet: boolean) =>
      strollerShareAt({ density: town.density, dayDensity: town.dayDensity, hour, raining, offStreet });
    return { onStreet: at(false), offStreet: at(true) };
  }
}
