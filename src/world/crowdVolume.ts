import { HOURLY_VOLUME } from "./trafficVolumeTable";
import { jstHourOfMs, volumeAtHour } from "./trafficVolume";

/**
 * How many people walk the streets round the player (Pedestrians.crowd) for the town they are in, the
 * game clock's hour and the rain. Pure functions only, so the tests can check them without a scene.
 *
 * The town's two densities are in public/data/areas.json: `d`, its residents per km² (e-Stat, 国勢調査
 * 令和2年), and `dd`, the people there in the daytime per km² (東京都「令和2年国勢調査による東京都の昼間人口」
 * 第11表, built by scripts/daytimePopulation.ts). Why: sized by residents alone, 丸の内一丁目 (26/km²)
 * had the thinnest crowd and 高円寺南 the thickest, the other way round from the street.
 * knowledge/crowd-by-hour.md has the numbers.
 *
 * Assumptions (written down there too):
 * - No public count of pedestrians by hour exists for the wards, so the road traffic census's hourly
 *   factor (trafficVolume.ts, cars on the 23 wards' general roads, 17時台 = 1, 3時台 0.26) stands in for
 *   how many of a town's people are out on the street. The same factor sets how far the day has gone
 *   from the residents' density to the daytime one (dayWeight).
 * - Rain thins the crowd to RAIN_SHARE; a guess, with no count behind it.
 */

/** The crowd before the clock was looked at (and still under ?traffic=full): 18–44 per crowdScale. */
export const LEGACY_MIN = 18;
export const LEGACY_MAX = 44;
/** The log scale's ends: at or below LOW_DENSITY the base is BASE_MIN, at LOW × SPAN and above BASE_MAX. */
export const LOW_DENSITY = 3000;
export const DENSITY_SPAN = 50;
export const BASE_MIN = 14;
export const BASE_MAX = 50;
/** The share of the crowd left out in the rain (assumed: no count behind it). */
export const RAIN_SHARE = 0.7;

const VOLUME_MIN = Math.min(...HOURLY_VOLUME);
const VOLUME_MAX = Math.max(...HOURLY_VOLUME);

/** The old crowd from the residents' density alone: (18 + min(26, d / 600)) × crowdScale. */
export function legacyCrowd(density: number, crowdScale: number): number {
  return Math.round((LEGACY_MIN + Math.min(LEGACY_MAX - LEGACY_MIN, density / 600)) * crowdScale);
}

/** The most people the crowd may hold at a crowdScale: the old formula's top (22 / 44 / 62). */
export function crowdCap(crowdScale: number): number {
  return Math.round(LEGACY_MAX * crowdScale);
}

/**
 * A density (people per km²) on the crowd's log scale, 0–1: 0 at 3,000/km² and below, 1 at 150,000
 * and above. Why a log scale: the towns run from a few hundred to 450,000 people per km² in the
 * daytime, and the old linear one (d / 600) was full from 15,600, where most of the centre is by day.
 */
export function densityScale(density: number): number {
  const s = Math.log10(Math.max(density, 1) / LOW_DENSITY) / Math.log10(DENSITY_SPAN);
  return Math.min(1, Math.max(0, s));
}

/** The crowd's base (people, before the hour, the rain and crowdScale) for a density: 14–50. */
export function crowdBase(density: number): number {
  return BASE_MIN + (BASE_MAX - BASE_MIN) * densityScale(density);
}

/**
 * How far the day has gone from the residents' density (0, the quietest hour) to the daytime one (1,
 * the busiest), at a clock hour (JST, 0–24 fractional): the traffic factor's place between its least
 * (0.26 at 3時台) and its most (1 at 17時台). Assumed: cars stand in for people (see the top).
 */
export function dayWeight(hour: number): number {
  return (volumeAtHour(hour) - VOLUME_MIN) / (VOLUME_MAX - VOLUME_MIN);
}

/**
 * The base at an hour: the night's base (from residents) and the day's (from the daytime density)
 * mixed by dayWeight. Why the bases are mixed and not the densities: a business district's daytime
 * density is thousands of times its residents' (丸の内一丁目 201,218 against 26), so even a small
 * weight of it swamps the night: mixed as densities, 高円寺南 is above 丸の内 only from 0:00 to 4:00
 * (in half-hour steps), and the game's night (21:30) would show the office districts busier than the
 * residential ones. Mixed on the log scale it is above from 20:00 to 5:00 (knowledge/crowd-by-hour.md
 * has both tables).
 */
export function blendedBase(nightDensity: number, dayDensity: number, hour: number): number {
  const w = dayWeight(hour);
  return (1 - w) * crowdBase(nightDensity) + w * crowdBase(dayDensity);
}

export type CrowdInput = {
  /** Residents per km² (areas.json `d`). */
  density: number;
  /** People in the daytime per km² (areas.json `dd`). */
  dayDensity: number;
  /** Clock hour, JST, 0–24 fractional. */
  hour: number;
  raining: boolean;
  /** QUALITY.crowdScale (0.5 / 1 / 1.4). */
  crowdScale: number;
};

/**
 * The crowd's target: round(base × the hour's activity × rain × crowdScale), never above the old top
 * for that crowdScale (crowdCap), so the people drawn never outnumber what the old formula could ask.
 */
export function crowdAt(input: CrowdInput): number {
  const base = blendedBase(input.density, input.dayDensity, input.hour);
  const activity = volumeAtHour(input.hour);
  const rain = input.raining ? RAIN_SHARE : 1;
  const crowd = Math.round(base * activity * rain * input.crowdScale);
  return Math.min(crowdCap(input.crowdScale), crowd);
}

/** What the crowd's target comes from in a town (an AreaHit of src/geo/areas.ts). */
export type CrowdTown = { ward: string; town: string; density: number; dayDensity: number };

/**
 * The crowd's target as the game runs (main.ts updateCrowd): worked out again only when the town, the
 * game clock's minute, the rain or crowdScale has changed since the last call. `isLegacy`
 * (?traffic=full) keeps the old resident-only formula at any hour and in any weather.
 */
export class CrowdPlanner {
  private key = "";
  constructor(private readonly isLegacy: boolean) {}

  /** The target now (ms: the game clock, Environment.nowMs), or null when nothing it uses changed. */
  next(town: CrowdTown, ms: number, raining: boolean, crowdScale: number): number | null {
    const key = `${town.ward}|${town.town}|${Math.floor(ms / 60_000)}|${raining}|${crowdScale}`;
    if (key === this.key) return null;
    this.key = key;
    if (this.isLegacy) return legacyCrowd(town.density, crowdScale);
    const hour = jstHourOfMs(ms);
    return crowdAt({ density: town.density, dayDensity: town.dayDensity, hour, raining, crowdScale });
  }
}

/** People of the street per eye beyond those drawn, for the witnesses of a violation (extraWitnesses). */
export const CROWD_PER_EXTRA_WITNESS = 12;

/**
 * Witnesses beyond the people and cars drawn within 80 m (main.ts witnessesAround): one per 12 of the
 * crowd's target, the drawn crowd standing for a busier street. Below 12 it adds none: on 「普通」
 * (crowdScale 1) 3,148 of the 3,149 towns at 3:00 and 73 % of them at 21:30 in the rain (the old
 * formula never went under 18, so always one), the way a deserted street has no one round the corner
 * either. Intended; tests/crowdVolume.test.ts pins the counts (knowledge/crowd-by-hour.md, assumptions).
 */
export function extraWitnesses(crowd: number): number {
  return Math.floor(crowd / CROWD_PER_EXTRA_WITNESS);
}
