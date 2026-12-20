/**
 * The roofs of the drawn monorail's stations: the PLATEAU 無壁舎 a drawn monorail track runs through
 * (千葉駅's monorail station), as openStructures.ts lifted them into slabs. The building tiles find them
 * (buildingFacadePlugin.ts) and railViaducts.ts hangs the girders from them (rule M4): a 懸垂式
 * monorail's station is a frame its girders hang from, and the slab is that frame's roof.
 *
 * Why a shared list and not an argument: the building tiles stream in after the streets (and the
 * viaducts built with them), so the viaducts are planned again when a roof over their track arrives.
 */
export type LonLat = [number, number];

/**
 * A station roof: its outline (lon, lat) and its slab's underside as a height over the ellipsoid (m),
 * the height the local frame takes (LocalFrame.toLocal). Why not over the ground: the 無壁舎's LOD1
 * base and the drawn ground differ by up to a metre round 千葉駅, and the girder ran into the slab.
 */
export type StationRoof = { hull: LonLat[]; underside: number };

type Listener = (roof: StationRoof) => void;

export class StationRoofs {
  private readonly roofs = new Map<string, StationRoof>();
  private readonly listeners = new Set<Listener>();

  /** Add (or replace) the roof of one feature of one tile; tells the listeners of a new one. */
  add(key: string, roof: StationRoof): void {
    const isNew = !this.roofs.has(key);
    this.roofs.set(key, roof);
    if (!isNew) return;
    for (const listener of this.listeners) listener(roof);
  }

  all(): StationRoof[] {
    return [...this.roofs.values()];
  }

  /** Call `listener` for each new roof; returns the unsubscribe. */
  onAdd(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const monorailStationRoofs = new StationRoofs();
