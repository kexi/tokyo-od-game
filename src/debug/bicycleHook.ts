import type { Object3D, Vector3 } from "../gpu";
import type { LocalFrame } from "../geo/frame";
import { log } from "../log";
import { retireObject } from "../render/retire";
import {
  createBicycle,
  disposeBicycle,
  hasBicycleModel,
  holdFootDown,
  mountRider,
  setBicycleLamps,
  type BicycleModel,
  type BicycleVariant,
} from "../world/bicycleModel";
import { createHuman, disposeHuman, type HumanColors } from "../world/human";

/**
 * Bicycles put down by hand on the dev build, for the multi-view review (scripts/qa/views/
 * street-life.json) and for looking at the model in the city before anything rides one (PR M1:
 * nothing spawns them on the streets yet). A view's `{ bicycle: … }` target places one through
 * viewHooks' targets.find; `targets.clearBicycles()` takes them all away.
 *
 * How it stays put: each bike is kept by id at its geodetic point and placed again from it whenever
 * asked and every frame a view's camera is set (a floating-origin recentre moves the frame, not
 * objects added to the scene by hand). Placing the same id again moves and re-poses that bike
 * rather than adding one: the runner calls find more than once a shot.
 */

export type BicyclePlacement = {
  /** Which placed bike (placing the same id again moves it). Default: the variant. */
  id?: string;
  variant?: BicycleVariant;
  at: { lat: number; lon: number };
  /** Compass degrees the bike faces (0 = north, 90 = east). */
  headingDeg?: number;
  /** Crank angle (0 = right crank forward, + = pedalling forward). */
  crankDeg?: number;
  /** Steering (+ = left). */
  steerDeg?: number;
  /** Stopped with the left foot on the ground. */
  footDown?: boolean;
  /** Headlamp and reflectors lit. */
  lamps?: boolean;
  /** Frame colour, "#rrggbb" (default: the glb's). */
  paint?: string;
};

export type PlacedBicycle = { id: string; bike: BicycleModel; spec: BicyclePlacement; point: Vector3 };

/** The rider's clothes (one set: the review looks at the pose, not the crowd's variety). */
const RIDER: HumanColors = { shirt: 0x3e6fb5, pants: 0x23252e, skin: 0xe8c4a8, hair: 0x1c1410, umbrella: 0 };
const DEG = Math.PI / 180;

export type BicycleHookDeps = {
  scene: Object3D;
  frame: () => LocalFrame;
  /** Height of what the car would stand on at x, z (null while it is not loaded). */
  groundY: (x: number, z: number) => number | null;
};

export function createBicycleHook(deps: BicycleHookDeps) {
  const placed = new Map<string, PlacedBicycle>();

  /** Puts the bike at its point now; false while the ground there is not loaded. */
  const locate = (p: PlacedBicycle): boolean => {
    const f = deps.frame();
    const flat = f.toLocal(p.spec.at.lat, p.spec.at.lon, f.origin.h);
    const y = deps.groundY(flat.x, flat.z);
    if (y === null) return false;
    p.point.set(flat.x, y, flat.z);
    p.bike.object.position.copy(p.point);
    // The model faces +Z; compass θ faces (sin θ, 0, −cos θ) in the local frame (x east, z south).
    p.bike.object.rotation.set(0, Math.PI - (p.spec.headingDeg ?? 0) * DEG, 0);
    return true;
  };

  /** Places (or moves and re-poses) a bicycle with its rider; why not, if it cannot. */
  const place = (
    spec: BicyclePlacement,
  ): { ok: true; placed: PlacedBicycle } | { ok: false; reason: string } => {
    const variant = spec.variant ?? "city";
    if (!hasBicycleModel(variant)) return { ok: false, reason: "bicycle.glb has not loaded" };
    const id = spec.id ?? variant;
    let p = placed.get(id);
    const isOtherBike = p !== undefined && (p.bike.variant !== variant || p.spec.paint !== spec.paint);
    if (p && isOtherBike) {
      remove(p);
      p = undefined;
    }
    if (!p) {
      const color = spec.paint === undefined ? undefined : Number.parseInt(spec.paint.slice(1), 16);
      const bike = createBicycle(variant, color);
      if (!bike) return { ok: false, reason: "bicycle.glb has not loaded" };
      mountRider(bike, createHuman(RIDER, 1, 0));
      p = { id, bike, spec, point: bike.object.position.clone() };
      placed.set(id, p);
      deps.scene.add(bike.object);
    }
    p.spec = spec;
    const isLocated = locate(p);
    if (!isLocated) {
      // Not left standing at the origin: the next find places it afresh once the ground is in.
      remove(p);
      return { ok: false, reason: `no ground loaded at ${spec.at.lat}, ${spec.at.lon}` };
    }
    const bike = p.bike;
    bike.pose.crank = (spec.crankDeg ?? 0) * DEG;
    bike.pose.steer = (spec.steerDeg ?? 0) * DEG;
    // With a foot down the crank is turned level, as a rider stopping does (holdFootDown).
    holdFootDown(bike, spec.footDown ?? false);
    setBicycleLamps(bike, spec.lamps ?? false);
    log("debug_bicycle_placed", {
      bicycleId: id,
      variant,
      lat: spec.at.lat,
      lon: spec.at.lon,
      headingDeg: spec.headingDeg ?? 0,
      crankDeg: Math.round(bike.pose.crank / DEG),
      isFootDown: bike.pose.isFootDown,
      isLit: spec.lamps ?? false,
    });
    return { ok: true, placed: p };
  };

  const remove = (p: PlacedBicycle) => {
    if (p.bike.rider) disposeHuman(p.bike.rider);
    disposeBicycle(p.bike);
    retireObject(p.bike.object);
    placed.delete(p.id);
  };

  return {
    place,
    /** Every placed bike back at its geodetic point (each frame a view is placed). */
    relocate: () => {
      for (const p of placed.values()) locate(p);
    },
    list: () => [...placed.values()],
    clear: () => {
      // Deleting the entry being visited is safe in a Map's iteration.
      for (const p of placed.values()) remove(p);
      return true;
    },
  };
}
