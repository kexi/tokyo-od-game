import { describe, expect, it } from "vitest";
import { haversineMeters } from "../src/geo/ellipsoid";
import { latToTileY, lonToTileX } from "../src/geo/tiles";
import {
  GroundVelocity,
  LEAD_MIN_SPEED_MS,
  leadPoint,
  needsRoadLoad,
  ROAD_LEAD_MAX_M,
  ROAD_LEAD_S,
  ROAD_RELOAD_M,
  type LatLon,
} from "../src/world/lookahead";
import { ROAD_TILE_ZOOM } from "../src/world/roadTiles";

const TOKYO: LatLon = { lat: 35.681, lon: 139.767 };
const M_PER_DEG_LAT = 111_195;

/** `at` moved `east`, `north` metres. */
function moved(at: LatLon, east: number, north: number): LatLon {
  return {
    lat: at.lat + north / M_PER_DEG_LAT,
    lon: at.lon + east / (M_PER_DEG_LAT * Math.cos((at.lat * Math.PI) / 180)),
  };
}

/** Drives `velocity` at `speed` (m/s) on bearing `east`, `north` (unit) for `seconds` at 60 fps. */
function drive(
  velocity: GroundVelocity,
  from: LatLon,
  east: number,
  north: number,
  speed: number,
  seconds: number,
) {
  const dt = 1 / 60;
  let at = from;
  for (let t = 0; t < seconds; t += dt) {
    at = moved(at, east * speed * dt, north * speed * dt);
    velocity.update(at, dt);
  }
  return at;
}

describe("ground velocity", () => {
  it("follows the car's speed and heading from its positions", () => {
    const v = new GroundVelocity();
    drive(v, TOKYO, 0.6, 0.8, 30, 4);
    expect(v.speed).toBeCloseTo(30, 0);
    expect(v.east / v.speed).toBeCloseTo(0.6, 2);
    expect(v.north / v.speed).toBeCloseTo(0.8, 2);
  });

  it("starts again from rest after a jump (a 移動, a respawn)", () => {
    const v = new GroundVelocity();
    const at = drive(v, TOKYO, 1, 0, 30, 3);
    v.update(moved(at, 2_000, 0), 1 / 60);
    expect(v.speed).toBe(0);
  });

  it("leads nothing below walking pace", () => {
    const v = new GroundVelocity();
    const at = drive(v, TOKYO, 1, 0, LEAD_MIN_SPEED_MS * 0.5, 4);
    expect(v.ahead(at, ROAD_LEAD_S, ROAD_LEAD_MAX_M)).toEqual(at);
  });
});

describe("the streets' lead", () => {
  it("is speed × ROAD_LEAD_S along the heading, capped at ROAD_LEAD_MAX_M", () => {
    const slow = leadPoint(TOKYO, 10, 0, ROAD_LEAD_S, ROAD_LEAD_MAX_M);
    expect(haversineMeters(TOKYO.lat, TOKYO.lon, slow.lat, slow.lon)).toBeCloseTo(10 * ROAD_LEAD_S, 0);
    const fast = leadPoint(TOKYO, 0, -50, ROAD_LEAD_S, ROAD_LEAD_MAX_M);
    expect(haversineMeters(TOKYO.lat, TOKYO.lon, fast.lat, fast.lon)).toBeCloseTo(ROAD_LEAD_MAX_M, 0);
    expect(fast.lat).toBeLessThan(TOKYO.lat);
  });

  it("keeps the car inside the 3×3 tiles of a load centred on its lead", () => {
    // Every bearing, and positions across a tile and across the 23 wards' latitudes.
    for (const lat of [35.53, 35.68, 35.82])
      for (let i = 0; i < 20; i++)
        for (let b = 0; b < 16; b++) {
          const car = moved({ lat, lon: 139.7 }, i * 37, i * 23);
          const a = (b / 16) * 2 * Math.PI;
          const lead = leadPoint(car, Math.cos(a) * 50, Math.sin(a) * 50, ROAD_LEAD_S, ROAD_LEAD_MAX_M);
          const tileX = (p: LatLon) => Math.floor(lonToTileX(p.lon, ROAD_TILE_ZOOM));
          const tileY = (p: LatLon) => Math.floor(latToTileY(p.lat, ROAD_TILE_ZOOM));
          const dx = tileX(car) - tileX(lead);
          const dy = tileY(car) - tileY(lead);
          expect(Math.max(Math.abs(dx), Math.abs(dy))).toBeLessThanOrEqual(1);
        }
  });

  it("asks for a load before the car itself is ROAD_RELOAD_M from the centre when moving", () => {
    const centre = TOKYO;
    const car = moved(TOKYO, 150, 0);
    expect(needsRoadLoad(car, centre)).toBe(false);
    const lead = leadPoint(car, 30, 0, ROAD_LEAD_S, ROAD_LEAD_MAX_M);
    expect(needsRoadLoad(lead, centre)).toBe(true);
    // At rest the lead is the car: as before the lead.
    const still = leadPoint(car, 0, 0, ROAD_LEAD_S, ROAD_LEAD_MAX_M);
    expect(needsRoadLoad(still, centre)).toBe(false);
    expect(needsRoadLoad(moved(TOKYO, ROAD_RELOAD_M + 1, 0), centre)).toBe(true);
  });
});

/**
 * The streets' load in a straight drive, as main.ts runs it: a load is asked for when the judged point
 * leaves ROAD_RELOAD_M of the centre (none while one is in flight) and is installed `loadS` later; the
 * streets laid are the 3×3 z16 tiles round the installed centre. Returns the least distance ahead of
 * the car to the edge of the streets laid (negative: the car beyond them).
 */
function leastAhead(kmh: number, loadS: number, led: boolean, bearing: number, start: LatLon): number {
  const speed = kmh / 3.6;
  const east = Math.cos(bearing);
  const north = Math.sin(bearing);
  const dt = 0.05;
  let car = start;
  let centre = start;
  let installed = start;
  let inFlight: { centre: LatLon; at: number } | null = null;
  let least = Infinity;
  for (let t = 0; t < 120; t += dt) {
    car = moved(car, east * speed * dt, north * speed * dt);
    const judged = led ? leadPoint(car, east * speed, north * speed, ROAD_LEAD_S, ROAD_LEAD_MAX_M) : car;
    if (!inFlight && needsRoadLoad(judged, centre)) {
      centre = judged;
      inFlight = { centre: judged, at: t + loadS };
    }
    if (inFlight && t >= inFlight.at) {
      installed = inFlight.centre;
      inFlight = null;
    }
    if (t < 15) continue;
    const tx = Math.floor(lonToTileX(installed.lon, ROAD_TILE_ZOOM));
    const ty = Math.floor(latToTileY(installed.lat, ROAD_TILE_ZOOM));
    const cx = lonToTileX(car.lon, ROAD_TILE_ZOOM);
    const cy = latToTileY(car.lat, ROAD_TILE_ZOOM);
    // Tile units → metres (a z16 tile is ~496 m square at Tokyo); y grows southwards.
    const tileM = (40_075_017 * Math.cos((car.lat * Math.PI) / 180)) / 2 ** ROAD_TILE_ZOOM;
    const toEdgeX = east > 1e-9 ? tx + 2 - cx : east < -1e-9 ? cx - (tx - 1) : Infinity;
    const toEdgeY = north > 1e-9 ? cy - (ty - 1) : north < -1e-9 ? ty + 2 - cy : Infinity;
    const ahead = Math.min((toEdgeX * tileM) / Math.abs(east || 1), (toEdgeY * tileM) / Math.abs(north || 1));
    least = Math.min(least, ahead);
  }
  return least;
}

describe("streets ahead in a straight drive", () => {
  const worst = (kmh: number, loadS: number, led: boolean) => {
    let least = Infinity;
    for (const bearing of [0, 0.3, Math.PI / 4, 1.2, Math.PI, -2])
      for (let i = 0; i < 8; i++)
        least = Math.min(least, leastAhead(kmh, loadS, led, bearing, moved(TOKYO, i * 62, i * 71)));
    return least;
  };

  it("keeps 100 m of streets ahead at 140 km/h with an 8 s load, where the car ran off them", () => {
    expect(worst(140, 8, false)).toBeLessThan(0);
    expect(worst(140, 8, true)).toBeGreaterThan(100);
  });

  it("keeps about 200 m ahead at 110 km/h with a 5 s load, where the car-centred load left ~50 m", () => {
    expect(worst(110, 5, false)).toBeLessThan(80);
    expect(worst(110, 5, true)).toBeGreaterThan(180);
  });
});
