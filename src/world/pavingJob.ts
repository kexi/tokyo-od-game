// What the paving Worker does (pavingCompute.ts): the pieces of the polygons it is sent, built as on
// the page (pavements.ts pieceSteps), on the drawn ground of a copy of the DEM tiles (tileDem.ts).
// Its input crosses as plain numbers, so it comes out bit for bit as the page's.
import { Vector2 } from "../gpu";
import type { GeoidGrid } from "../data/schema";
import { LocalFrame } from "../geo/frame";
import { KerbCutDowns, type CutDownShape, type KerbCutDown } from "./kerbCutDowns";
import { onOutlines, pieceSteps, type PieceData } from "./pavements";
import { drawnGridOf, drawnGroundY } from "./terrainSurface";
import { TileDem } from "./tileDem";

/** A polygon's rings in the frame, each as x, z pairs. */
export type FlatOutline = Float64Array[];

export type PavingRequest = {
  id: number;
  /** The frame's origin (LocalFrame). */
  origin: { lat: number; lon: number; h: number };
  /** The polygons to build, densified (pavements.ts densify). */
  outlines: FlatOutline[];
  /** Every polygon laid with them: where paving lies past an edge (no kerb there). */
  around: FlatOutline[];
  cuts: KerbCutDown[];
  shape: CutDownShape;
  /** z15 DEM tiles by key (DemStore.tilesIn) and the geoid grid. */
  tiles: Map<string, Float32Array>;
  geoid: GeoidGrid | null;
};
export type PavingDone = { pieces: PieceData[]; computeMs: number };

export const flatOutline = (outline: readonly Vector2[][]): FlatOutline =>
  outline.map((ring) => {
    const out = new Float64Array(ring.length * 2);
    for (const [i, p] of ring.entries()) [out[2 * i], out[2 * i + 1]] = [p.x, p.y];
    return out;
  });

export const outlineOf = (flat: FlatOutline): Vector2[][] =>
  flat.map((ring) =>
    Array.from({ length: ring.length / 2 }, (_, i) => new Vector2(ring[2 * i], ring[2 * i + 1])),
  );

/** The buffers of `pieces`, to transfer back rather than copy. */
export const pieceBuffers = (pieces: readonly PieceData[]): ArrayBuffer[] =>
  pieces.flatMap((p) =>
    [p.top, p.kerb, p.kerbTop]
      .flatMap((b) => [b.pos.buffer, b.uv.buffer, b.idx.buffer])
      .concat(p.collider.pos.buffer, p.collider.idx.buffer, p.probes.buffer, p.open.buffer),
  ) as ArrayBuffer[];

/** Build the request's polygons in order. */
export function buildPaving(request: Omit<PavingRequest, "id">): PieceData[] {
  const frame = new LocalFrame(request.origin.lat, request.origin.lon, request.origin.h);
  const dem = new TileDem(request.tiles, request.geoid);
  const gridOf = drawnGridOf(frame);
  const cuts = new KerbCutDowns(request.cuts, request.shape);
  const isPavingAt = onOutlines(request.around.map(outlineOf));
  const groundAt = (x: number, z: number) => drawnGroundY(dem, frame, x, z);
  return request.outlines.map((flat) => {
    const steps = pieceSteps(outlineOf(flat), gridOf, cuts, isPavingAt, groundAt);
    for (;;) {
      const next = steps.next();
      if (next.done) return next.value;
    }
  });
}
