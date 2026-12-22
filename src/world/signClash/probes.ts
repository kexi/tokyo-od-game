import RAPIER from "@dimforge/rapier3d-compat";
import { GIRDER_DEPTH, PARAPET_WIDTH } from "../../expressway/assumptions";
import { Vector3 } from "../../gpu";
import type { DeckOverhead } from "../deckOverhead";
import type { KerbLine } from "../kerbLine";
import { carriagewayWidth } from "../laneChange";
import type { RoadGraph } from "../roads";
import type { DeckSlab } from "./rules";

/**
 * The game's probes for the sign clash rules (rules.ts ClashWorld): the decks from the road graph,
 * the buildings from their Rapier colliders.
 */

/**
 * The viaducts' slabs over a point: each viaduct (or embankment) deck whose carriageway and parapet
 * (PARAPET_WIDTH) cover it, from its road surface down GIRDER_DEPTH. Why GIRDER_DEPTH and not the
 * chunk's own girder: the graph's lines do not carry it, and a chunk thinned to GIRDER_MIN (P2.7-6)
 * is at most 0.5 m shallower, which the violation's value (how far into the slab) shows.
 */
export function deckSlabs(decks: DeckOverhead): (x: number, z: number) => DeckSlab[] {
  return (x, z) =>
    decks.viaductsOver(x, z, PARAPET_WIDTH.value).map((top) => ({ top, bottom: top - GIRDER_DEPTH.value }));
}

/** The edge of the carriageway drawn is looked for this far round (m), a step at a time, this many ways. */
const DRAWN_REACH_M = 10;
const DRAWN_STEP_M = 0.25;
const DRAWN_WAYS = 8;
/**
 * Past the 幅員, the carriageway drawn counts only this far (m) in from its edge. A street without a 歩道
 * is drawn to its walls, 路側帯 and all, where poles, lamps and signs rightly stand: counting from the
 * edge gave 582–1,777 a place, four in five of them under 2 m (Mac, 2026-12-22).
 */
const DRAWN_LEAST_M = 2;

/**
 * From a point to where `isAsphalt` changes, each way round (m; Infinity past the reach). On the
 * asphalt that is how far to its edge, off it how far to the asphalt.
 */
function changesRound(isAsphalt: (x: number, z: number) => boolean, x: number, z: number): number[] {
  const here = isAsphalt(x, z);
  return Array.from({ length: DRAWN_WAYS }, (_, i) => {
    const a = (i * 2 * Math.PI) / DRAWN_WAYS;
    for (let d = DRAWN_STEP_M; d <= DRAWN_REACH_M; d += DRAWN_STEP_M)
      if (isAsphalt(x + Math.cos(a) * d, z + Math.sin(a) * d) !== here) return d;
    return Infinity;
  });
}

/**
 * How far a point is inside a street's carriageway from its edge (m): its 幅員, but on the paving drawn
 * only its lanes, as the things are placed (KerbLine.inRoad), or PLATEAU's carriageway drawn, which can
 * reach past the 幅員 (12 of 35 poles moved off the 幅員 still stood on it, Mac 2026-12-22). Off the
 * carriageway drawn with it on two opposite sides is a 中央分離帯 or an island, no carriageway. Not a
 * street in a tunnel: what stands over it stands on the ground above.
 */
export function carriagewayDepth(
  graph: Pick<RoadGraph, "carriagewaysAt" | "nearestOn">,
  kerb: Pick<KerbLine, "isPaving" | "isOnAsphalt">,
): (x: number, z: number) => number {
  return (x, z) => {
    const p = new Vector3(x, 0, z);
    const isOnPaving = kerb.isPaving(x, z);
    const isOnAsphalt = kerb.isOnAsphalt(x, z);
    const isOnAsphaltAt = (px: number, pz: number) => kerb.isOnAsphalt(px, pz);
    const drawn = isOnAsphalt ? Math.min(DRAWN_REACH_M, ...changesRound(isOnAsphaltAt, x, z)) : 0;
    let deepest = drawn >= DRAWN_LEAST_M ? drawn : 0;
    for (const { seg } of graph.carriagewaysAt(p)) {
      if (seg.line.tunnel) continue;
      const half = (isOnPaving ? carriagewayWidth(seg) : seg.line.width) / 2;
      deepest = Math.max(deepest, half - graph.nearestOn(seg, p).dist);
    }
    if (deepest === 0 || isOnAsphalt) return deepest;
    const gaps = changesRound(isOnAsphaltAt, x, z);
    const half = DRAWN_WAYS / 2;
    const isIsland = gaps.slice(0, half).some((d, i) => d < Infinity && gaps[i + half] < Infinity);
    return isIsland ? 0 : deepest;
  };
}

/** Lowest and highest local y a column's ray covers (m): below every street, above every tower. */
const RAY_FROM_Y = -500;
const RAY_LENGTH = 1500;
/** A step past each crossing so the next cast does not hit the same face again (m). */
const PAST_M = 1e-3;
/** At most this many crossings a collider and column (a tile's buildings stacked on one spot are few). */
const MAX_CROSSINGS = 64;

/**
 * Whether a point is inside a building, by the parity of an upward ray's crossings with each
 * building collider: odd, inside. Why parity and not the hit's normal or Rapier's projectPoint: a
 * tile's trimesh is a surface (its triangles' winding is not promised), and a parent tile and its
 * children both carry colliders of the same building while they swap (buildings.ts: "Overlapping
 * parent/child walls are fine"), so the crossings are counted per collider and any odd one counts.
 * A point under an overhang (a pilotis, an arcade) crosses the overhang twice: outside, as it is.
 *
 * Each column (x, z to the centimetre) is cast once, from far below, and its crossings kept: a post's
 * points stand one over another. The probe is made for one check (the colliders it was given).
 */
export function buildingProbe(
  world: RAPIER.World,
  colliders: readonly RAPIER.Collider[],
): (x: number, y: number, z: number) => boolean {
  const handles = new Set(colliders.map((c) => c.handle));
  const columns = new Map<string, number[][]>();
  const up = { x: 0, y: 1, z: 0 };
  const crossingsAt = (x: number, z: number): number[][] => {
    const key = `${x.toFixed(2)},${z.toFixed(2)}`;
    const known = columns.get(key);
    if (known) return known;
    const hit: RAPIER.Collider[] = [];
    world.intersectionsWithRay(
      new RAPIER.Ray({ x, y: RAY_FROM_Y, z }, up),
      RAY_LENGTH,
      false,
      (h) => {
        hit.push(h.collider);
        return true;
      },
      undefined,
      undefined,
      undefined,
      undefined,
      (c) => handles.has(c.handle),
    );
    const out = hit.map((c) => {
      const ys: number[] = [];
      let from = RAY_FROM_Y;
      for (let i = 0; i < MAX_CROSSINGS; i++) {
        const left = RAY_FROM_Y + RAY_LENGTH - from;
        if (left <= 0) break;
        const toi = c.castRay(new RAPIER.Ray({ x, y: from, z }, up), left, false);
        if (toi < 0) break;
        ys.push(from + toi);
        from += toi + PAST_M;
      }
      return ys;
    });
    columns.set(key, out);
    return out;
  };
  return (x, y, z) => crossingsAt(x, z).some((ys) => ys.reduce((n, cy) => (cy > y ? n + 1 : n), 0) % 2 === 1);
}
