import { Vector3 } from "../gpu";
import { POI_VISIBLE_RADIUS } from "../config";
import type { Category, Poi } from "../data/schema";
import { haversineMeters } from "../geo/ellipsoid";
import type { LocalFrame } from "../geo/frame";

const CELL = 0.01; // degrees (~1 km) spatial hash cell
const MAX_VISIBLE = 1500;

/**
 * Spatial index of the open-data points of interest: the places a mission or the destination
 * picker sends the car to, and the dots on the minimap. Nothing is drawn in the world for them
 * any more (the light pillars and "discovering" a spot by driving into it were taken out in
 * 2026-12: the navi and the route arrows lead the way, and 60 m beams did not fit the streets).
 */
export class PoiField {
  private readonly grid = new Map<string, Poi[]>();
  private visible: Poi[] = [];
  private readonly local = new Map<number, Vector3>();
  private enabled: Set<string>;

  constructor(
    readonly pois: Poi[],
    readonly categories: Category[],
    /** The ground (local y) under a local (x, z), or null where not loaded: main.ts groundY. */
    private readonly groundAt: (x: number, z: number) => number | null,
    private frame: LocalFrame,
  ) {
    for (const p of pois) {
      const key = cellKey(p.lat, p.lon);
      const bucket = this.grid.get(key);
      if (bucket) bucket.push(p);
      else this.grid.set(key, [p]);
    }
    this.enabled = new Set(categories.map((c) => c.id));
  }

  setFrame(frame: LocalFrame): void {
    this.frame = frame;
    this.local.clear();
  }

  setEnabledCategories(ids: Iterable<string>): void {
    this.enabled = new Set(ids);
  }

  isEnabled(category: string): boolean {
    return this.enabled.has(category);
  }

  category(id: string): Category | undefined {
    return this.categories.find((c) => c.id === id);
  }

  near(lat: number, lon: number, radius: number): Poi[] {
    const span = Math.ceil(radius / 900);
    const cy = Math.floor(lat / CELL);
    const cx = Math.floor(lon / CELL);
    const out: Poi[] = [];
    for (let dy = -span; dy <= span; dy++) {
      for (let dx = -span; dx <= span; dx++) {
        const bucket = this.grid.get(`${cy + dy}/${cx + dx}`);
        if (!bucket) continue;
        for (const p of bucket) if (haversineMeters(lat, lon, p.lat, p.lon) <= radius) out.push(p);
      }
    }
    return out;
  }

  /**
   * Local position of a POI on the ground (cached until the frame moves): groundAt at its x and z,
   * at the frame's origin height until that ground is loaded. Why not the DEM's height at its
   * latitude and longitude as before: up to 4 m off the drawn ground, and the riverbed under a
   * bridge's deck.
   */
  localPosition(p: Poi): Vector3 {
    const known = this.local.get(p.id);
    if (known) return known;
    const v = this.frame.toLocal(p.lat, p.lon, this.frame.origin.h);
    const ground = this.groundAt(v.x, v.z);
    if (ground === null) return v;
    v.y = ground;
    this.local.set(p.id, v);
    return v;
  }

  /** Refresh which POIs are near (the minimap's dots); call a few times per second. */
  refresh(lat: number, lon: number): void {
    this.visible = this.near(lat, lon, POI_VISIBLE_RADIUS)
      .filter((p) => this.enabled.has(p.category))
      .slice(0, MAX_VISIBLE);
  }

  visibleList(): readonly Poi[] {
    return this.visible;
  }
}

function cellKey(lat: number, lon: number): string {
  return `${Math.floor(lat / CELL)}/${Math.floor(lon / CELL)}`;
}
