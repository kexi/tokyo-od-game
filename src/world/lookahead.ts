// Where the car is going: its ground velocity, taken from where it was over the last frames, and the
// point it will reach some seconds ahead. The streets' loads (main.ts refreshRoads) and the town's
// full detail (buildings.ts) are laid round that point rather than round the car, so what lies ahead
// is in before the car gets there (knowledge/lookahead-loading.md).
//
// Why from the positions and not the car's body: the same point is followed on foot, in a taxi, in
// the car and in a replay, and the geodetic position does not jump when the local frame recentres
// (a step of up to RECENTER_DISTANCE in local XZ every 1.5 km).

import { haversineMeters, MEAN_EARTH_M } from "../geo/ellipsoid";

export type LatLon = { lat: number; lon: number };

const DEG = Math.PI / 180;

/** How quickly the velocity follows a change (s): a turn shows within about a second. */
export const VELOCITY_SMOOTHING_S = 0.5;
/**
 * A step faster than this (m/s, 432 km/h) is a 移動, a respawn or a replay's jump, not driving: the
 * velocity starts again from rest.
 */
export const TELEPORT_SPEED_MS = 120;
/** Below this (m/s, 7.2 km/h: walking, creeping in a queue) nothing is led: the loads stay on the car. */
export const LEAD_MIN_SPEED_MS = 2;

/**
 * The streets' lead: how far ahead (s of travel) their load is centred and judged. A load takes
 * 3.7–5.7 s from its request to its install (knowledge/road-streaming-performance.md), and the car
 * goes on meanwhile.
 */
export const ROAD_LEAD_S = 6;
/**
 * The streets' lead's cap (m): half a z16 tile at Tokyo (~496 m), so the car stays in the 3×3 tiles
 * of a load centred ahead of it (the tile of the centre ±1) with a tile's half or more behind it.
 */
export const ROAD_LEAD_MAX_M = 250;
/**
 * How far ahead the streets' tiles are fetched before they are wanted (s, m): about where the next
 * load will be centred (the present centre's 300 m plus the lead), so its download is in the cache
 * when the load is asked for, and only its build is waited for.
 */
export const ROAD_PREFETCH_S = 20;
export const ROAD_PREFETCH_MAX_M = 550;

/**
 * The town's ahead region: its centre ahead (s, m) and its radius (m). The full detail round the car
 * (DETAIL_RADIUS, 250 m) is extended by a sphere ahead, so the buildings the car is heading for are at
 * full detail, and get their colliders (BUILDING_COLLIDER_RADIUS, 260 m), before it reaches them.
 */
export const TOWN_LEAD_S = 6;
export const TOWN_LEAD_MAX_M = 200;
export const TOWN_AHEAD_RADIUS_M = 200;

/** The ground velocity (m/s, east and north) of one point followed from frame to frame. */
export class GroundVelocity {
  east = 0;
  north = 0;
  private last: LatLon | null = null;

  /** The point's position this frame; `dtS` the frame's time since the last (s). */
  update(at: LatLon, dtS: number): void {
    const last = this.last;
    this.last = { lat: at.lat, lon: at.lon };
    const isFirst = last === null;
    if (isFirst || !(dtS > 0)) return;
    const east = (at.lon - last.lon) * DEG * MEAN_EARTH_M * Math.cos(at.lat * DEG);
    const north = (at.lat - last.lat) * DEG * MEAN_EARTH_M;
    const isTeleport = Math.hypot(east, north) / dtS > TELEPORT_SPEED_MS;
    if (isTeleport) {
      this.reset();
      return;
    }
    const k = 1 - Math.exp(-dtS / VELOCITY_SMOOTHING_S);
    this.east += (east / dtS - this.east) * k;
    this.north += (north / dtS - this.north) * k;
  }

  /** Forget the motion (a 移動, the car held for its street): what is led is the point itself. */
  reset(): void {
    this.east = 0;
    this.north = 0;
  }

  get speed(): number {
    return Math.hypot(this.east, this.north);
  }

  /**
   * The point `seconds` of travel ahead of `at`, no further than `maxM`; `at` itself below
   * LEAD_MIN_SPEED_MS.
   */
  ahead(at: LatLon, seconds: number, maxM: number): LatLon {
    return leadPoint(at, this.east, this.north, seconds, maxM);
  }
}

/** `at` moved by the velocity (m/s, east and north) for `seconds`, capped at `maxM`. */
export function leadPoint(at: LatLon, east: number, north: number, seconds: number, maxM: number): LatLon {
  const speed = Math.hypot(east, north);
  if (speed < LEAD_MIN_SPEED_MS) return { lat: at.lat, lon: at.lon };
  const distance = Math.min(speed * seconds, maxM);
  const dEast = (east / speed) * distance;
  const dNorth = (north / speed) * distance;
  return {
    lat: at.lat + dNorth / (MEAN_EARTH_M * DEG),
    lon: at.lon + dEast / (MEAN_EARTH_M * DEG * Math.cos(at.lat * DEG)),
  };
}

/** How far from the streets' load centre the point judged may go before a new load (m). */
export const ROAD_RELOAD_M = 300;

/**
 * Whether the streets want a new load, judged at `lead` (the car ROAD_LEAD_S ahead): it is more than
 * ROAD_RELOAD_M from the load's centre. At rest the lead is the car, as before the lead was added.
 */
export function needsRoadLoad(lead: LatLon, centre: LatLon): boolean {
  return haversineMeters(lead.lat, lead.lon, centre.lat, centre.lon) > ROAD_RELOAD_M;
}
