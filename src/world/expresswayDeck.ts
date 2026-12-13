import RAPIER from "@dimforge/rapier3d-compat";
import {
  BufferGeometry,
  Float32BufferAttribute,
  DoubleSide,
  type Material,
  type Matrix4,
  Mesh,
  MeshBasicMaterial,
  type Quaternion,
  type Scene,
  Vector3,
} from "../gpu";
import { CUT_WALL, PARAPET_HEIGHT, PARAPET_WIDTH, TUNNEL_WALKWAY, ZEBRA } from "../expressway/assumptions";
import { cutWallHeight, TUNNEL_INNER_HEIGHT_M } from "../expressway/below";
import {
  isSupportedMeta,
  PIER_STRIDE,
  STATION_STRIDE,
  XW_VERSION,
  type XwChunk,
  type XwEntrance,
  type XwMeta,
  type XwSign,
  type XwTile,
  type XwTileRun,
} from "../expressway/format";
import { haversine, tileKey } from "../expressway/geo";
import { deckLevelAt, nearestOnChunk } from "../expressway/deckLevel";
import { frameAt, ST, surfaceAt } from "../expressway/profile";
import { carriagewayWidth } from "../expressway/section";
import { rampChain, type RampLink } from "./entranceRamp";
import { FrameWork } from "../game/frameWork";
import { SerialWork } from "../game/serialWork";
import type { LocalFrame } from "../geo/frame";
import { error, log, warn } from "../log";
import { CAR_HALF } from "../physics/carBody";
import { reanchorBody } from "../physics/reanchor";
import { type DeckCutGeodetic, deckCutPoints } from "./deckCuts";
import { createDeckMaterial, DECK_COLOURS, deckSurfaceAttribute } from "./deckSurface";
import {
  dashWindows,
  DeckIndex,
  type DeckSide,
  planDeckMarkings,
  type RingSides,
  type XwMarkingPlan,
  zebraStripes,
} from "./expresswayMarkings";
import {
  type ChunkRings,
  chunkRings,
  type DeckRing,
  DeckMerge,
  type EdgeStep,
  type Divider,
  type DividerJog,
  dividerJogs,
  type NoseStep,
  type GeoToLocal,
  type BoreOpeningRecord,
  liftAt,
  MERGE_MAX_DZ,
  MERGE_RAMP,
  MERGE_SKIRT,
  MERGE_TUCK,
  openSide,
  type MergeSkip,
  ringBetween,
  ringPoint,
} from "./expresswayMerge";
import { type Ellipsoidal, expresswayRoadInput, type XwRoadInput } from "./expresswayRoads";
import {
  BORE_FACES,
  BORE_DIVIDER_FACES,
  BORE_OPEN_FACES,
  type BoreOpen,
  boreLoop,
  CUT_WALL_GROUND_REACH,
  cutsGround,
  DECK_SLAB_M,
  EMBANKMENT_APRON_M,
  EMBANKMENT_FOOT_M,
  EMBANKMENT_SAMPLE_M,
  EMBANKMENT_SIDE_REACH,
  embankmentBounds,
  type DeckBeside,
  otherDecksAt,
  headwallQuads,
  lampQuads,
  BORE_COLOURS,
  NEIGHBOUR_REACH_DEG,
  stationBox,
} from "./expresswayBore";
import { type DeadEnd, deadEndPoints, END_NODE_EPS_M, endAhead, rangeOfChunks } from "./expresswayEnds";
import { retireObject } from "../render/retire";

/**
 * Expressway decks from public/data/expressway (knowledge/road-redesign-plan.md 4.5). Each ≤ 300 m
 * chunk is extruded once along its rings (profile.ts surfaceSamples) — deck slab, 壁高欄, the box
 * girder's webs and soffit, its painted lines (expresswayMarkings.ts) — with its piers baked into
 * the same mesh, and kept until the player is far away: the road network's 300 m rebuilds never
 * touch it.
 *
 * Near the player (COLLIDER_RADIUS_M) a chunk also has a fixed body: a trimesh of the slab's top
 * and the 壁高欄 (the same vertices the mesh draws, so the collider is the drawn surface and the
 * graph's surfaceY: knowledge/road-redesign-plan.md 4.4 T11) and a cuboid per pier. A chunk without
 * one is not offered to the car (isSolid, isReadyNear).
 *
 * Positions come from lon/lat and the T.P. elevation plus the geoid through the local frame, like
 * the terrain, so a deck stands at the height the compiler gave it over the same DEM. On a change
 * of origin the meshes and bodies are moved by the frame's rigid transform (as water.ts moves its
 * decks); a body made later from a mesh built in an older frame starts from that frame's transform.
 */

export type { GeoToLocal };

const Z = 14;
const RENDER_RADIUS_M = 1500;
const DROP_RADIUS_M = 1900;
/** Colliders within this of the player (設計書 4.5: about 400 m), dropped beyond the second. */
export const COLLIDER_RADIUS_M = 400;
const COLLIDER_DROP_M = 550;
/** A car this close to a chunk without a body is held (main.ts freezes it, as over the terrain). */
const HOLD_RADIUS_M = 60;
/** The longest a car is held for a missing collider before it is let go (with a warning). */
export const HOLD_MAX_MS = 5000;
/** A refresh hands the frame back once a slice has used this much (FrameWork's own budget). */
const SLICE_BUDGET_MS = 4;
const MOVE_BEFORE_UPDATE_M = 120;
/** Road-graph lines for the chunks this close to the network's centre (its tiles are ~1.8 km). */
export const GRAPH_RADIUS_M = 1300;
/** Thickness of the deck slab (exported for the structure fit test: it rests on a bridge's floor beams). */
export const SLAB = DECK_SLAB_M;
/** The box girder's bottom flange as a share of the deck width. */
export const GIRDER_BOTTOM_SHARE = 0.55;
const PIER_ALONG = 2.2;
const PIER_ACROSS_SHARE = 0.4;
const PIER_FOOT = 0.6;
/** Paint stands this far over the slab (no z-fighting at a few hundred metres). */
const PAINT_LIFT = 0.012;

// The flat colours say which surface a face is; deckSurface.ts textures each from them.
const {
  asphalt: ASPHALT,
  concrete: CONCRETE,
  soffit: SOFFIT,
  pier: PIER,
  paintWhite: PAINT_WHITE,
  paintYellow: PAINT_YELLOW,
} = DECK_COLOURS;
/**
 * A structure deck's apron (guideway, walkway): paler than the asphalt, darker than the parapet.
 * Not in DECK_COLOURS: deckSurface.ts textures it as its nearest entry, the soffit's concrete.
 */
const APRON = [0.42, 0.42, 0.41];

export type DeckArrays = { position: Float32Array; color: Float32Array };
/** Triangles of the slab's top and the 壁高欄 (local frame of the build), for the trimesh. */
export type ColliderArrays = { position: Float32Array; index: Uint32Array };
/** A pier's box: centre, half extents (along, up, across) and the yaw of `along` (local frame). */
export type PierBox = { centre: Vector3; half: Vector3; yaw: number };

/** What the deck builder knows of the other decks (rails, merges and markings where they meet). */
export type DeckContext = { index: DeckIndex };

/** A cross-section's corners in the local frame, in loop order (see SECTION_FACES). */
type Corners = number[][];

/**
 * The faces between consecutive corners of a cross-section, drawn left → right over the top:
 * 0–1 the road (split at the centre so a cut deck's road meets the master's face at the seam and
 * still lies on its own surface at the centre), 2 the strip from the road's end to a 壁高欄 that
 * stands back from it (hidden under the master), 3–5 the left 壁高欄's inner face, top and outer
 * face, 6 the slab's bottom out to its edge, 7 the girder's web, 8 the soffit, 9–14 the right side
 * mirrored. A face with nothing to show (no wall, no cut) has zero area and is left out.
 */
const ROAD_FACES = new Set([0, 1]);
/** The faces a car meets: the road and both 壁高欄 (a car on a deck alongside meets the outer face). */
const SOLID_FACES = new Set([0, 1, 3, 4, 5, 11, 12, 13]);
const SOFFIT_FACE = 8;
/**
 * An embankment's (P2.7-6) faces a car meets: the deck's and both walls from the slab down to the
 * ground (7 and 9, a viaduct's girder webs), as a cut's retaining walls are (R6 b). Its end faces
 * under the slab are solid too (embankmentCap: a car under the viaduct it meets runs into one).
 * Why not the soffit: with the walls and the ends solid nothing reaches inside.
 */
const EMBANKMENT_SOLID_FACES = new Set([...SOLID_FACES, 7, 9]);
export { EMBANKMENT_APRON_M };
const faceColour = (k: number) => (ROAD_FACES.has(k) ? ASPHALT : k === SOFFIT_FACE ? SOFFIT : CONCRETE);

/**
 * The extruded deck of one chunk as non-indexed triangles (flat-shaded concrete, painted lines on
 * top), in local coordinates, with its collider's triangles and pier boxes. `bank` tilts the slab
 * by the compiled superelevation (off by default, knowledge/road-redesign-plan.md 4.3 の 4). With a
 * context, the decks it shares one surface with are made one slab with it (expresswayMerge.ts).
 */
export function* deckArraySteps(
  chunk: XwChunk,
  place: GeoToLocal,
  bank = false,
  context: DeckContext | null = null,
): Generator<
  void,
  {
    arrays: DeckArrays;
    stations: Vector3[];
    tangents: Vector3[];
    collider: ColliderArrays;
    piers: PierBox[];
    marks: XwMarkingPlan;
    rings: DeckRing[];
    sides: RingSides[];
    /** Stretches of a "same" pair left apart (expressway_merge_skipped). */
    skipped: MergeSkip[];
    /** The 分離壁 this chunk builds against a same-direction deck below it (expressway_divider_built). */
    walls: Divider[];
    /** Its nose steps over that deck: walls lower than a 壁高欄 between the lanes' edges (expressway_nose_step_built). */
    steps: NoseStep[];
    /** Where its 分離壁 start and end, and how far the face beside its lanes moves across there. */
    jogs: DividerJog[];
    /** A tunnel's ceiling lamps (P9): positions of unlit triangles drawn bright, empty elsewhere. */
    lamps: Float32Array;
    /** The walls closing its run's ends with nothing going on (R1-1b, expressway_end_wall_built). */
    endWalls: EndWall[];
    /** Such ends left without a wall, and why (expressway_end_wall_skipped). */
    endSkips: EndSkip[];
    /** A tunnel or cut's openings (S7-4a, expressway_bore_opening): null for any other chunk or without a context. */
    openings: BoreOpeningRecord | null;
  }
> {
  const n = chunk.st.length / STATION_STRIDE;
  const centre: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const o = i * STATION_STRIDE;
    const lon = chunk.st[o + ST.lon];
    const lat = chunk.st[o + ST.lat];
    centre.push(place.frame.toLocal(lat, lon, place.ellipsoidal(lat, lon, chunk.st[o + ST.z])));
  }
  // Rings where profile.ts samples the surface; the graph's segments (expresswayRoads.ts) have a
  // point at every one of them, so surfaceY is the face too.
  const own = chunkRings(chunk, place, bank);
  yield;
  const merge = context ? new DeckMerge(context.index, place, bank) : null;
  const baseSides: RingSides[] = [];
  for (const r of own.rings) {
    baseSides.push(merge ? merge.sides(own, r) : { left: openSide(own), right: openSide(own) });
    // Every 8 rings: a ring whose master is itself checked (masterShortfall) costs two sides.
    const checkpoint = baseSides.length % 8 === 0;
    if (checkpoint) yield;
  }
  const { rings, sides, closing } = merge
    ? yield* refineRings(own, baseSides, merge)
    : { rings: own.rings, sides: baseSides, closing: new Set<number>() };
  yield;
  const m = rings.length;
  // An embankment (P2.7-6, a height build) is walled from the slab's edges down to the ground: the
  // girder's bottom as wide as the deck. Why not a box of its own: the same loop of faces then keeps
  // its colours, the merging and the markings as a viaduct's.
  const isEmbankment = chunk.structure === "embankment";
  // An embankment's walls meet the drawn terrain (the mesh, terrainAt), a cut's the DEM it reads
  // (groundAt, P2.7-5, kept as it was). Why not the DEM for both: the mesh's 15.5 m triangles stand
  // up to 1.6 m off it, over a retaining wall's top or under a wall's foot (review of PR 7b, W3).
  const terrainAt = place.terrainAt ?? place.groundAt;
  const gw = isEmbankment ? own.edge : own.edge * GIRDER_BOTTOM_SHARE;
  const ph = PARAPET_HEIGHT.value;
  // Below the ground (P9) the section is a tunnel's box or a cut's walls (expresswayBore.ts) along
  // the same rings, no girder. Of the merge it takes only the sides its openings open (S7-4a,
  // DeckSide.opening): elsewhere its walls are its own, as before.
  const bore = chunk.structure === "tunnel" || chunk.structure === "cut" ? chunk.structure : null;
  /** The terrain's highest point over a cut wall's reach on one side (+1 left), relative to the ring's centre. */
  const sideGround = (r: (typeof rings)[number], side: 1 | -1): number | null => {
    const groundAt = place.groundAt;
    if (!groundAt) return null;
    let best = -Infinity;
    for (const d of CUT_WALL_GROUND_REACH) {
      const p = ringPoint(r, side * (own.hw + d), 0);
      const g = place.frame.toGeodetic(p);
      const h = groundAt(g.lat, g.lon);
      const isUnknown = h === null;
      if (isUnknown) continue;
      best = Math.max(best, place.frame.toLocal(g.lat, g.lon, h).y - r.c.y);
    }
    return Number.isFinite(best) ? best : null;
  };
  const boreCorners = (i: number): Corners => {
    const r = rings[i];
    const isCut = bore === "cut";
    const left = isCut ? sideGround(r, 1) : null;
    const right = isCut ? sideGround(r, -1) : null;
    const ground = left === null || right === null ? null : { left, right };
    const open = { left: boreOpenOf(sides[i].left), right: boreOpenOf(sides[i].right) };
    // Covered all across (both sides opened, its road closed under the other's): the section shrinks
    // to one point just under the road's middle, as a cut deck's road does (MERGE_TUCK).
    const isClosedBore =
      open.left !== null && open.right !== null && open.left.reach + open.right.reach <= 1e-3;
    if (isClosedBore) {
      const u = (open.left!.reach - open.right!.reach) / 2;
      const point = ringPoint(r, u, liftAt(r, u, bank) - MERGE_TUCK).toArray();
      open.left = { reach: u, seam: point };
      open.right = { reach: -u, seam: point };
    }
    return boreLoop(
      bore!,
      own.hw,
      (u, v) => ringPoint(r, u, v).toArray(),
      (u) => liftAt(r, u, bank),
      r.groundY - r.c.y,
      ground,
      open,
    );
  };
  /** Whether a bore's side is open at ring i (+1 left). */
  const isBoreOpen = (i: number, key: "left" | "right") => bore !== null && Boolean(sides[i][key].opening);
  /** Whether a bore's side has a 分離壁 at its reach at ring i. */
  const isBoreDivider = (i: number, key: "left" | "right") =>
    bore !== null && Boolean(sides[i][key].opening?.isDivider);
  /** The drawn terrain at a local point, relative to a road height (local y), or null where unknown. */
  const readAt = (point: Vector3, roadY: number): number | null => {
    if (!terrainAt) return null;
    const g = place.frame.toGeodetic(point);
    const h = terrainAt(g.lat, g.lon);
    return h === null ? null : place.frame.toLocal(g.lat, g.lon, h).y - roadY;
  };
  /**
   * The terrain an embankment's wall meets on each side (+1 left), per ring, relative to the ring's
   * centre (embankmentBounds): read at EMBANKMENT_SIDE_REACH past the slab's edge at the ring and
   * every EMBANKMENT_SAMPLE_M to the next ring. Without a terrain (or where it is not loaded) the
   * station's own ground. Null for any other structure.
   */
  const bankOf = (side: 1 | -1): Array<{ low: number; high: number }> | null => {
    if (!isEmbankment) return null;
    const atRing = rings.map((r) => {
      const ys = readsKnown(
        EMBANKMENT_SIDE_REACH.map((d) => readAt(ringPoint(r, side * (own.edge + d), 0), r.c.y)),
      );
      return ys.length > 0 ? ys : [r.groundY - r.c.y];
    });
    const between = rings.slice(0, -1).map((a, i) => {
      const b = rings[i + 1];
      const count = Math.ceil(a.c.distanceTo(b.c) / EMBANKMENT_SAMPLE_M) - 1;
      const ys: Array<number | null> = [];
      for (let k = 1; k <= count; k++) {
        const t = k / (count + 1);
        for (const d of EMBANKMENT_SIDE_REACH) {
          const u = side * (own.edge + d);
          const point = ringPoint(a, u, 0).lerp(ringPoint(b, u, 0), t);
          ys.push(readAt(point, a.c.y + (b.c.y - a.c.y) * t));
        }
      }
      return readsKnown(ys);
    });
    return embankmentBounds(atRing, between);
  };
  // An embankment's sides each read the terrain at every ring and between (and the decks beside,
  // below): a slice after each. Nothing else reads them, so nothing else yields here.
  const bankLeft = bankOf(1);
  if (isEmbankment) yield;
  const banks = { left: bankLeft, right: bankOf(-1) };
  if (isEmbankment) yield;
  /** The decks of other runs over a local point (expresswayBore.ts otherDecksAt). */
  const decksAt = otherDeckTest(chunk, place, context);
  // A cut's ground beside its walls and an at-grade chunk's ground past its run's ground end lose
  // their terrain collider to the hole as an embankment's does (S6 PR 7c1, F3): strips of their own.
  const isAtGrade = isEmbankment || bore === "cut";
  /** The outer face of the walls: an embankment's slab edge, a cut's retaining wall. */
  const wallFace = bore === "cut" ? own.hw + CUT_WALL.value.thickness : own.edge;
  /** Whether a local point has the ground taken away by another deck (nothing drawn there to meet). */
  const isTakenAway = (p: Vector3) => decksAt(p).some((d) => d.cutsGround);
  /**
   * Whether an apron may lie at a local point: no other deck takes the ground away there, nor has its
   * road within APRON_ROAD_CLEAR_M over the drawn ground (the apron would stand in its carriageway:
   * review of PR 7b re-review W-A, 24039751:0 | 24402609:0). A viaduct over it or a tunnel under its
   * cover leaves room.
   */
  const isApronFree = (p: Vector3) => {
    const decks = decksAt(p);
    if (decks.length === 0) return true;
    if (decks.some((d) => d.cutsGround) || !terrainAt) return false;
    const g = place.frame.toGeodetic(p);
    const ground = terrainAt(g.lat, g.lon);
    if (ground === null) return false;
    return decks.every((d) => place.ellipsoidal(g.lat, g.lon, d.road) - ground >= APRON_ROAD_CLEAR_M);
  };
  /**
   * Per ring and side, whether the embankment's wall there stands at its own slab's edge and the
   * ground beside it (at `reach`, any or all of it) passes `isFree`: the wall rises to the terrain
   * where some of that ground is left (else the parapet: re-review S-1, there is none to meet), the apron lies
   * where `isApronFree` holds out to its far edge (7b2: two rules, where one level test before
   * closed 4848757:0 beside 4854085's covered tunnel and let aprons into decks near the ground).
   */
  const openOf = (
    sign: 1 | -1,
    reach: readonly number[],
    isFree: (p: Vector3) => boolean,
    isAll: boolean,
  ): boolean[] =>
    rings.map((r, i) => {
      if (!isAtGrade) return false;
      const wall = sides[i][sign > 0 ? "left" : "right"].wall;
      const isOwnEdge = wall !== null && Math.abs(wall.outer - own.edge) < 1e-3;
      if (!isOwnEdge) return false;
      const free = (d: number) => isFree(ringPoint(r, sign * (wallFace + d), 0));
      return isAll ? reach.every(free) : reach.some(free);
    });
  const isGroundThere = (p: Vector3) => !isTakenAway(p);
  const apronReach = [...EMBANKMENT_SIDE_REACH, EMBANKMENT_APRON_M];
  // The wall rises where any of the ground it reads is drawn (a deck alongside whose hole's margin
  // reaches the slab's edge leaves the ground half a metre out: 4848757:0 s 38〜42); the apron lies
  // where all of its width is free.
  const wallLeft = openOf(1, EMBANKMENT_SIDE_REACH, isGroundThere, false);
  const apronLeft = openOf(1, apronReach, isApronFree, true);
  if (isAtGrade) yield;
  const open = { left: wallLeft, right: openOf(-1, EMBANKMENT_SIDE_REACH, isGroundThere, false) };
  const apronOpen = { left: apronLeft, right: openOf(-1, apronReach, isApronFree, true) };
  if (isAtGrade) yield;
  /** The drawn terrain's height (local y) at offset u of a ring, or null where it is not known. */
  const terrainY = (r: (typeof rings)[number], u: number): number | null => {
    if (!terrainAt) return null;
    const g = place.frame.toGeodetic(ringPoint(r, u, 0));
    const h = terrainAt(g.lat, g.lon);
    return h === null ? null : place.frame.toLocal(g.lat, g.lon, h).y;
  };
  const solidFaces = isEmbankment ? EMBANKMENT_SOLID_FACES : SOLID_FACES;
  const faceOf = (k: number) =>
    bore ? BORE_FACES[bore][k] : { colour: faceColour(k), solid: solidFaces.has(k) };
  const deckCorners = (i: number): Corners => {
    const r = rings[i];
    const sd = sides[i];
    const lift = (u: number) => liftAt(r, u, bank);
    const at = (u: number, v: number) => ringPoint(r, u, v).toArray();
    // The girder never reaches below the ground: near a ground end it shortens into a wall. (An
    // embankment's walls take their feet from the terrain at each side instead: bankOf.)
    const clear = r.c.y - r.groundY;
    const depth = Math.max(SLAB, Math.min(chunk.girder, clear + 0.3));
    let lo = -sd.right.reach;
    let hi = sd.left.reach;
    const seamL = sd.left.seam ? [sd.left.seam.x, sd.left.seam.y, sd.left.seam.z] : null;
    const seamR = sd.right.seam ? [sd.right.seam.x, sd.right.seam.y, sd.right.seam.z] : null;
    const isClosed = closing.has(i) || hi - lo <= 1e-3;
    let road: Corners;
    if (isClosed) {
      // Nothing of the road shows: its corners meet at the cut. On the ring where the road closes
      // that is the master's edge itself; elsewhere a little under the master's face, so the
      // triangles towards the next ring never lie level with it (no flickering slivers).
      const seam = seamL ?? seamR;
      const u = Math.min(own.edge, Math.max(-own.edge, (lo + hi) / 2));
      const seamV = seam ? seam[1] - r.c.y : lift(u);
      const point = closing.has(i) && seam ? seam : at(u, Math.min(lift(u), seamV) - MERGE_TUCK);
      lo = u;
      hi = u;
      road = [point, point, point];
    } else {
      let right = seamR ?? at(lo, lift(lo));
      let left = seamL ?? at(hi, lift(hi));
      // From a seam the road climbs (or drops) to its own surface over MERGE_RAMP, then runs on it.
      // Without one the middle corner is the right end: one face across, as before P3.5. Why not a
      // corner at the centre always: a ray exactly along that edge may slip between its triangles
      // (Rapier's trimesh), and on an ordinary deck every car and test drives along the centre.
      // Where less than MERGE_RAMP of the road shows (a sliver by the 壁高欄 as the cut deck goes
      // under the master, or closes) the climb keeps a full ramp's slope and the road ends short of
      // its own surface, its end under the wall's skirt. Why not climb across the sliver: the whole
      // miss then stood within centimetres of the seam, a kerb by the master's edge (up to 50 mm off
      // its face 2 mm past it, 4854234:29 s 6385–6388 under 44803854; 2 mm along 438474207:0).
      // Short by the road's width, not by the share (u − from) / MERGE_RAMP, which rounds to
      // 0.9999… at a full metre (review of PR 5, C1: the rest of the road then became the strip face,
      // no collider). Only where a 壁高欄 stands at that end to hide the road's end under its skirt.
      const isNarrow = hi - lo < MERGE_RAMP - 1e-9;
      const climb = (seam: number[], u: number, from: number) => {
        const share = Math.min(1, Math.abs(u - from) / MERGE_RAMP);
        const p = at(u, lift(u));
        p[1] = seam[1] + (p[1] - seam[1]) * share;
        return p;
      };
      let middle = right;
      if (seamR && !seamL) {
        const u = Math.min(hi, lo + MERGE_RAMP);
        const isShort = isNarrow && sd.left.wall !== null;
        middle = isShort ? climb(seamR, u, lo) : at(u, lift(u));
        if (isShort) left = middle;
      } else if (seamL && !seamR) {
        const u = Math.max(lo, hi - MERGE_RAMP);
        const isShort = isNarrow && sd.right.wall !== null;
        middle = isShort ? climb(seamL, u, hi) : at(u, lift(u));
        if (isShort) right = middle;
      } else if (seamL && seamR) {
        middle = right.map((v, k) => (v + left[k]) / 2);
      }
      road = [right, middle, left];
    }
    const side = (sign: 1 | -1, s: DeckSide, end: number[], endU: number): Corners => {
      const w = s.wall;
      // Beside a 分離壁 (A1) the slab, the girder and an embankment's wall stop at the wall's outer
      // face: past it lies the lower deck's road. Why not keep them out to this deck's own edge: they
      // hung over the lower deck's lane 0 (汐留, up to 2.3 m in). They stop a slab's thickness inside
      // that face: the slab's bottom then runs up from the wall's foot behind the face. Why not at
      // the face itself: from the foot up to the slab it lay in the face's plane, two concrete faces
      // one over the other, a dark wedge on the tall wall (汐留 s 5020–5040, review round 1).
      const divider = s.divider;
      const slabU = divider ? Math.min(own.edge, (w ? w.outer : s.reach) - SLAB) : own.edge;
      const slabBottom = at(sign * slabU, lift(sign * slabU) - SLAB);
      // An embankment's wall stands on the terrain at its own side (review W4: from the centre line's
      // ground it floated 3.0 m on the low side and was buried 3.17 m on the high one), its foot
      // EMBANKMENT_FOOT_M under the lowest of it.
      const terrain = (sign > 0 ? banks.left : banks.right)?.[i] ?? null;
      const foot = terrain ? Math.min(-SLAB, terrain.low - EMBANKMENT_FOOT_M) : -depth;
      const girder = at(sign * Math.min(gw, slabU), foot);
      // A side with a 分離壁 always has its wall (dividerOf gives the higher deck both, the lower
      // neither, and refineRings drops both together), so a side with no wall ends a slab deep.
      if (!w) return [end, end, end, at(endU, lift(endU) - SLAB), slabBottom, girder];
      // A wall whose road does not run up to it stands partly on the master's slab: its inner face
      // starts below the road, so the master's face (up to MERGE_MAX_DZ lower) meets it.
      // So does one whose road ends short of its own surface there (a sliver's climb, above).
      const isOnOwn = Math.abs(end[1] - at(endU, lift(endU))[1]) < 1e-6;
      const isAtWall = !isClosed && Math.abs(sign * endU - w.inner) < 1e-6 && isOnOwn;
      const inner = sign * w.inner;
      const outer = sign * w.outer;
      // Where the terrain beside an embankment stands over its road (R1, W4's high side, W5: an
      // embankment under the ground), its 壁高欄 rises into a cut's retaining wall, to the ground
      // and CUT_WALL.above over it (cutWallHeight); the parapet's height where the ground is lower.
      // Why not switch the side to a cut's section: the loop's faces (merging, markings, colliders)
      // are the deck's, and a parapet is that wall at its lowest.
      const isOpenBeside = (sign > 0 ? open.left : open.right)[i];
      const rise =
        divider?.rise != null
          ? divider.rise
          : terrain && isOpenBeside
            ? cutWallHeight(lift(inner), terrain.high, ph)
            : ph;
      // A 分離壁's outer face reaches down past the lower deck's face (its drop), so no slit opens
      // between the wall and the lower road.
      const outerFoot = divider ? Math.max(SLAB, divider.drop) : SLAB;
      return [
        at(inner, lift(inner) - (isAtWall ? 0 : MERGE_SKIRT)),
        at(inner, lift(inner) + rise),
        at(outer, lift(outer) + rise),
        at(outer, lift(outer) - outerFoot),
        slabBottom,
        girder,
      ];
    };
    const left = side(1, sd.left, road[2], hi);
    const right = side(-1, sd.right, road[0], lo).toReversed();
    const loop = [...road, ...left, ...right];
    loop.push(loop[0]);
    return loop;
  };
  const corners = bore ? boreCorners : deckCorners;
  const pos: number[] = [];
  const col: number[] = [];
  const solid: number[] = [];
  const sections = [corners(0)];
  for (let i = 1; i < m; i++) {
    const prev = sections[i - 1];
    const cur = corners(i);
    sections.push(cur);
    // Two rings at one place where a 分離壁 starts or ends (A1): the faces between them are its end
    // face, drawn and solid from both sides. Why not one winding as elsewhere: an end faces back
    // along travel, and from there it was missing (24402125:0 s 186.3, a ray back met nothing).
    const isDividerEnd =
      rings[i] === rings[i - 1] &&
      [sides[i], sides[i - 1]].some((sd) => sd.left.clearTo !== null || sd.right.clearTo !== null);
    // So where a bore's opening starts or ends (S7-4a): the faces between the walled ring and the
    // opened one at one place are the walls' end face (refineRings puts two rings where `wall` flips).
    const isOpeningEnd =
      rings[i] === rings[i - 1] &&
      (["left", "right"] as const).some(
        (key) =>
          isBoreOpen(i, key) !== isBoreOpen(i - 1, key) ||
          isBoreDivider(i, key) !== isBoreDivider(i - 1, key),
      );
    /**
     * The faces left out here: those across a side opened at both rings (BORE_OPEN_FACES), or under a
     * 分離壁's own face where both have one (BORE_DIVIDER_FACES); and the 分離壁's faces, both sides.
     */
    const across: number[] = [];
    const walled: number[] = [];
    for (const key of ["left", "right"] as const) {
      if (!bore) break;
      const isOpenBoth = isBoreOpen(i, key) && isBoreOpen(i - 1, key);
      if (!isOpenBoth) continue;
      const isDividerBoth = isBoreDivider(i, key) && isBoreDivider(i - 1, key);
      if (isDividerBoth) {
        across.push(...BORE_DIVIDER_FACES[bore][key].skip);
        walled.push(...BORE_DIVIDER_FACES[bore][key].draw);
        continue;
      }
      across.push(...BORE_OPEN_FACES[bore][key]);
    }
    for (let k = 0; k + 1 < cur.length; k++) {
      const isAcross = across.includes(k);
      if (isAcross) continue;
      const a = prev[k];
      const b = prev[k + 1];
      const c = cur[k + 1];
      const d = cur[k];
      const face = faceOf(k);
      const colour = face.colour;
      const isWalled = walled.includes(k);
      const isSolid = face.solid || isOpeningEnd || isWalled;
      // Faces wind so their front is outward for a loop drawn left → right over the top.
      const tris = [
        [a, d, c],
        [a, c, b],
      ];
      if (isDividerEnd || isOpeningEnd || isWalled) tris.push([a, c, d], [a, b, c]);
      for (const tri of tris) {
        const isDegenerate = triangleArea2(tri[0], tri[1], tri[2]) < 1e-8;
        if (isDegenerate) continue;
        for (const p of tri) pos.push(p[0], p[1], p[2]);
        for (let v = 0; v < 3; v++) col.push(...colour);
        if (isSolid) for (const p of tri) solid.push(p[0], p[1], p[2]);
      }
    }
    const checkpoint = i % 16 === 0;
    if (checkpoint) yield;
  }
  apronTriangles(chunk, own.edge, rings, bank, pos, col);
  // An embankment's ends are closed (review W9): a viaduct's girder shows its box, an embankment
  // would show its hollow inside where it meets a viaduct or the ground. Both windings, solid.
  if (isEmbankment)
    for (const loop of [sections[0], sections[sections.length - 1]]) embankmentCap(loop, pos, col, solid);
  if (isAtGrade) embankmentAprons(rings, apronOpen, wallFace, terrainY, solid);
  if (isAtGrade) {
    const drawnAt = (p: Vector3): number | null => {
      if (!terrainAt) return null;
      const g = place.frame.toGeodetic(p);
      const h = terrainAt(g.lat, g.lon);
      return h === null ? null : place.frame.toLocal(g.lat, g.lon, h).y;
    };
    for (const end of groundEndsOf(chunk, context))
      endApron(end === "start" ? rings[0] : rings[m - 1], end, wallFace, drawnAt, isApronFree, solid);
  }
  // A step in the slab's width to the next chunk of the run (2 → 1 lanes in one station: 24402125
  // :0 → :1) left the wider deck's 壁高欄 ending in the air past the narrower one's (S6 PR 7c1, A1).
  if (!bore)
    for (const step of widthSteps(chunk, own.edge, context, (other, end) =>
      openBeyond(rings[end === "start" ? 0 : m - 1], chunkRings(other, place, bank), end, own.edge),
    )) {
      const k = step.end === "start" ? 0 : m - 1;
      closeWidthStep(step, rings[k], sides[k], own.edge, bank, pos, col, solid);
    }
  // R1-1b: the run's ends with nothing written going on (expresswayEnds.ts), closed by a wall. Asked of
  // the run's end chunks alone (a chunk with no prev or no next): the answer reads every loaded run.
  const endWalls: EndWall[] = [];
  const endSkips: EndSkip[] = [];
  for (const { end, parentAt } of deadEndsOf(chunk, context)) {
    const k = end === "start" ? 0 : m - 1;
    if (bore === "tunnel") {
      endSkips.push({ end, reason: "tunnel" });
      continue;
    }
    const sd = sides[k];
    const left = bore ? own.hw : sd.left.wall ? sd.left.wall.inner : sd.left.reach;
    const right = bore ? own.hw : sd.right.wall ? sd.right.wall.inner : sd.right.reach;
    // R1-1b 3.3: a child ending where its parent ends, the parent's end a wall too: the child's wall
    // only where its road lies outside the parent's (the parent's wall closes the rest).
    const parent = parentAt ? chunkRings(parentAt.chunk, place, bank) : null;
    const outside =
      parent && parentAt ? outsideOf(rings[k], -right, left, parent, end) : [{ lo: -right, hi: left }];
    // R1-1b 追記 4 D3: none of the box over the road of a run going on past this end.
    const onward = context && merge ? onwardRoadsAt(chunk, end, rings[k], context, merge, place, bank) : [];
    const yielded = yieldOf(rings[k], end, outside, onward, bank);
    const spans = yielded.spans;
    // Nothing of the road shows at the end ring (its deck goes under another's, or lies on its parent's
    // road there): the other deck's wall closes it, nothing to build here.
    const isHidden = closing.has(k) || left + right <= 1e-3 || spans.length === 0;
    if (isHidden) {
      endSkips.push({ end, reason: "hidden" });
      continue;
    }
    const colour = bore ? BORE_COLOURS.retaining : CONCRETE;
    let widthM = 0;
    let heightM = 0;
    let loweredM = 0;
    let noneM = 0;
    const boxes: EndWall["boxes"] = [];
    // R1-1b A2: under another run's deck passing over the end lower than the wall's top, the wall
    // stops at that deck's underside, stretch by stretch across (none where it is below this road).
    const over = context ? decksOver(chunk, end, context, place, bank) : [];
    for (const { lo, hi } of spans) {
      const top = endWallTop(rings[k], sections[k], lo, hi, bank);
      for (const col_ of capsOf(rings[k], end, lo, hi, top, bank, over)) {
        const isNone = col_.top === null;
        if (isNone) {
          noneM += col_.hi - col_.lo;
          continue;
        }
        if (col_.top! < top) loweredM += col_.hi - col_.lo;
        const built = closeEnd(
          end,
          rings[k],
          sections[k],
          col_.lo,
          col_.hi,
          bank,
          colour,
          pos,
          col,
          solid,
          col_.top!,
        );
        closureStripes(end, rings[k], col_.lo, col_.hi, bank, col_.top!, pos, col);
        boxes.push({ lo: col_.lo, hi: col_.hi, top: col_.top! });
        widthM += built.widthM;
        heightM = Math.max(heightM, built.heightM);
      }
    }
    const isGone = boxes.length === 0;
    if (isGone) {
      endSkips.push({ end, reason: "covered" });
      continue;
    }
    // A viaduct's girder under the slab is hollow: its end face is closed as an embankment's is.
    const isViaduct = !bore && !isEmbankment;
    if (isViaduct) embankmentCap(sections[k], pos, col, solid, CONCRETE);
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    endWalls.push({
      end,
      widthM: r3(widthM),
      heightM,
      loweredM: r3(loweredM),
      noneM: r3(noneM),
      boxes,
      yieldedM: r3(yielded.widthM),
      yieldTo: yielded.runs,
      yieldPastDzM: r3(yielded.pastDzM),
      yieldFootDzM: r3(yielded.footDzM),
    });
  }
  const lamps: number[] = [];
  const isTunnel = bore === "tunnel";
  if (isTunnel) tunnelExtras(chunk, own.hw, rings, bank, pos, col, solid, lamps, isBoreOpen);
  const marks = planDeckMarkings(
    chunk,
    rings.map((r, i) => ({ s: r.frame.s, sides: sides[i] })),
  );
  yield* paintTriangles(marks, rings, sections, pos, col);
  const stationTangents = rings.flatMap((r) => (r.isStation ? [r.t] : []));
  const piers = pierTriangles(chunk, place, stationTangents, pos, col);
  const index = new Uint32Array(solid.length / 3);
  for (let i = 0; i < index.length; i++) index[i] = i;
  return {
    arrays: { position: new Float32Array(pos), color: new Float32Array(col) },
    stations: centre,
    tangents: stationTangents,
    collider: { position: new Float32Array(solid), index },
    piers,
    marks,
    rings,
    sides,
    skipped: merge?.skipped.get(chunk.id) ?? [],
    ...(merge?.dividersOf(chunk.id) ?? { walls: [], steps: [] }),
    jogs: merge ? dividerJogs(rings, sides) : [],
    lamps: new Float32Array(lamps),
    endWalls,
    endSkips,
    openings: bore && merge ? (merge.boreOpenings.get(chunk.id) ?? null) : null,
  };
}

/** An opened side of a ring (DeckSide.opening), as boreLoop takes it; null where it is not opened. */
const boreOpenOf = (sd: DeckSide): BoreOpen | null =>
  sd.opening
    ? {
        reach: sd.reach,
        seam: sd.seam ? [sd.seam.x, sd.seam.y, sd.seam.z] : null,
        ...(sd.opening.isDivider ? { isDivider: true } : {}),
      }
    : null;

/** Metres to the decimetre (the log's s ranges). */
const toDecimetre = (x: number) => Math.round(x * 10) / 10;

/** The reads that came back (a terrain not loaded there gives null). */
const readsKnown = (ys: Array<number | null>) => ys.filter((y): y is number => y !== null);

/** Headwall concrete (the 坑門), as BORE_COLOURS.retaining. */
const HEADWALL = [0.6, 0.59, 0.55];

/**
 * An embankment's end face (P2.7-6): the section under its slab, from the slab's underside at each
 * edge down to the walls' feet (loop corners 6–11, SECTION_FACES), as a fan from their centre, both
 * windings, drawn and solid. Why not the whole loop as before: its centre was pulled up by a
 * retaining wall's top, and the fan stood over the road at the chunk's end (review of PR 7b, W1:
 * 24039751:0 s 118, 0.40 m by the wall); the road, the parapets' and the walls' ends are a
 * viaduct's, open.
 */
function embankmentCap(
  loop: Corners,
  pos: number[],
  col: number[],
  solid: number[],
  colour: readonly number[] = HEADWALL,
): void {
  const under = loop.slice(6, 12);
  const c = [0, 1, 2].map((k) => under.reduce((sum, p) => sum + p[k], 0) / under.length);
  for (let i = 0; i < under.length; i++) {
    const a = under[i];
    const b = under[(i + 1) % under.length];
    const isDegenerate = triangleArea2(c, a, b) < 1e-8;
    if (isDegenerate) continue;
    for (const tri of [
      [c, a, b],
      [c, b, a],
    ]) {
      for (const p of tri) pos.push(p[0], p[1], p[2]);
      for (let v = 0; v < 3; v++) col.push(...colour);
      for (const p of tri) solid.push(p[0], p[1], p[2]);
    }
  }
}

/**
 * Collider-only strips on the drawn terrain beside an embankment's walls (EMBANKMENT_APRON_M from
 * the slab's edge), between consecutive rings where that side is open (`open`: its wall at its own
 * edge, no other deck beside), the terrain read every EMBANKMENT_SAMPLE_M between them as the walls
 * read it (a strip straight from ring to ring stood up to 3.37 m off the drawn terrain: re-review
 * W-A). Why not lift the terrain's own collider back: it is clipped to the hole by pieces of ~1 m
 * (terrainCut.ts), and the embankment knows where its wall stands.
 */
function embankmentAprons(
  rings: DeckRing[],
  open: { left: boolean[]; right: boolean[] },
  edge: number,
  terrainY: (r: DeckRing, u: number) => number | null,
  solid: number[],
): void {
  for (const sign of [1, -1] as const) {
    const isOpen = sign > 0 ? open.left : open.right;
    const u0 = sign * edge;
    const u1 = sign * (edge + EMBANKMENT_APRON_M);
    for (let i = 0; i + 1 < rings.length; i++) {
      const isBothOpen = isOpen[i] && isOpen[i + 1];
      if (!isBothOpen) continue;
      const a = rings[i];
      const b = rings[i + 1];
      const count = Math.ceil(a.c.distanceTo(b.c) / EMBANKMENT_SAMPLE_M);
      let prev: number[][] | null = null;
      for (let k = 0; k <= count; k++) {
        const t = k / count;
        const inner = ringPoint(a, u0, 0).lerp(ringPoint(b, u0, 0), t);
        const outer = ringPoint(a, u1, 0).lerp(ringPoint(b, u1, 0), t);
        const y0 = terrainAtPoint(a, b, t, u0, terrainY);
        const y1 = terrainAtPoint(a, b, t, u1, terrainY);
        const isKnown = y0 !== null && y1 !== null;
        if (!isKnown) {
          prev = null;
          continue;
        }
        const cur = [
          [inner.x, y0, inner.z],
          [outer.x, y1, outer.z],
        ];
        if (prev)
          for (const tri of [
            [prev[0], prev[1], cur[1]],
            [prev[0], cur[1], cur[0]],
          ])
            for (const p of tri) solid.push(p[0], p[1], p[2]);
        prev = cur;
      }
    }
  }
}

/** The drawn terrain (local y) at share t from ring a to b at offset u, through a ring between them. */
function terrainAtPoint(
  a: DeckRing,
  b: DeckRing,
  t: number,
  u: number,
  terrainY: (r: DeckRing, u: number) => number | null,
): number | null {
  const isAtRing = t === 0 || t === 1;
  if (isAtRing) return terrainY(t === 0 ? a : b, u);
  return terrainY(ringBetween(a, b, t, false), u);
}

/** The ends of a chunk where its run meets the ground (its run's `ground` ends it holds), from the context's runs. */
function groundEndsOf(chunk: XwChunk, context: DeckContext | null): Array<"start" | "end"> {
  const run = context?.index.runs.get(chunk.run);
  if (!run) return [];
  const out: Array<"start" | "end"> = [];
  const isStartOnGround = chunk.prev === null && run.start.kind === "ground";
  const isEndOnGround = chunk.next === null && run.end.kind === "ground";
  if (isStartOnGround) out.push("start");
  if (isEndOnGround) out.push("end");
  return out;
}

/** The step along travel of an end apron's grid (m): finer than the side strips', it is 1.5 m long. */
const END_APRON_STEP_M = 0.5;

/**
 * A collider-only strip on the drawn terrain past an at-grade chunk's end face where its run meets
 * the ground (S6 PR 7c1, F3): EMBANKMENT_APRON_M on from the end ring, across the walls' outer faces,
 * the terrain read on a grid of EMBANKMENT_SAMPLE_M across and END_APRON_STEP_M along, a cell left
 * out where `isFree` fails at a corner (another deck's road or hole there). Why: the terrain's own
 * collider is clipped to the hole by pieces of ~1 m (terrainCut.ts), and at the foot the front
 * wheels left the end face onto nothing for up to that (45068171:1, dy −0.163 m).
 */
function endApron(
  ring: DeckRing,
  end: "start" | "end",
  outer: number,
  terrainAt: (p: Vector3) => number | null,
  isFree: (p: Vector3) => boolean,
  solid: number[],
): void {
  const out = end === "start" ? -1 : 1;
  const across = Math.ceil((2 * outer) / EMBANKMENT_SAMPLE_M);
  const ahead = Math.ceil(EMBANKMENT_APRON_M / END_APRON_STEP_M);
  const grid: Array<Array<number[] | null>> = [];
  for (let j = 0; j <= ahead; j++) {
    const d = (EMBANKMENT_APRON_M * j) / ahead;
    const row: Array<number[] | null> = [];
    for (let k = 0; k <= across; k++) {
      const u = -outer + (2 * outer * k) / across;
      const p = ringPoint(ring, u, 0).addScaledVector(ring.t, out * d);
      const y = isFree(p) ? terrainAt(p) : null;
      row.push(y === null ? null : [p.x, y, p.z]);
    }
    grid.push(row);
  }
  for (let j = 0; j < ahead; j++)
    for (let k = 0; k < across; k++) {
      const [a, b, c, d] = [grid[j][k], grid[j][k + 1], grid[j + 1][k + 1], grid[j + 1][k]];
      const isKnown = a !== null && b !== null && c !== null && d !== null;
      if (!isKnown) continue;
      for (const tri of [
        [a, b, c],
        [a, c, d],
      ])
        for (const p of tri) solid.push(p[0], p[1], p[2]);
    }
}

/** An end of a chunk whose neighbour in the run has a narrower slab (A1), and that slab's edge. */
/**
 * The walls a width step stands at an end (A1): each across from `inner` to `outer`, metres left of
 * the centre (signed: below zero the right side), `outer` at this slab's edge where the box closes
 * the slab's side.
 */
export type WidthStep = { end: "start" | "end"; boxes: Array<{ inner: number; outer: number }> };

/** Across an end face, the step of the samples that find where another run's slab lies beyond it (m). */
const OPEN_SAMPLE_M = 0.05;

/**
 * Where across this deck's end face nothing of the run going on beyond it lies just past the face
 * (R1-1b 3.3, expresswayEnds.ts (c)): the other run's slab is the strip between its rings' edges,
 * and the road goes on there where the points OPEN_SAMPLE_M and a wall's width past the face are both
 * on it (a sliver of its end ring's corner past the face carries no car on). Each stretch of the face
 * where it does not is a box, those at this slab's edges from the edge in. Why not the other's end ring's edges taken
 * across this ring: a ramp leaving the node turns off at up to 80°, its end ring then lies along
 * this one's road, and the face beside where it crosses would be read as covered.
 */
function openBeyond(
  ring: DeckRing,
  other: ChunkRings,
  end: "start" | "end",
  edge: number,
): Array<{ inner: number; outer: number }> {
  const out = end === "end" ? 1 : -1;
  const strip = other.rings.map((r) => [ringPoint(r, other.edge, 0), ringPoint(r, -other.edge, 0)]);
  const isOn = (p: Vector3) => {
    for (let i = 0; i + 1 < strip.length; i++) {
      const quad = [strip[i][0], strip[i + 1][0], strip[i + 1][1], strip[i][1]];
      if (isInsideXZ(quad, p)) return true;
    }
    return false;
  };
  const open: Array<{ from: number; to: number }> = [];
  const n = Math.ceil((2 * edge) / OPEN_SAMPLE_M);
  for (let i = 0; i < n; i++) {
    const from = -edge + i * OPEN_SAMPLE_M;
    const to = Math.min(edge, from + OPEN_SAMPLE_M);
    const at = ringPoint(ring, (from + to) / 2, 0);
    const isRoadOn = [OPEN_SAMPLE_M, PARAPET_WIDTH.value].every((d) =>
      isOn(at.clone().addScaledVector(ring.t, out * d)),
    );
    if (isRoadOn) continue;
    const last = open[open.length - 1];
    const isJoined = last !== undefined && Math.abs(last.to - from) < 1e-9;
    if (isJoined) last.to = to;
    else open.push({ from, to });
  }
  return open.map(({ from, to }) =>
    to >= edge - 1e-9 ? { inner: from, outer: to } : { inner: to, outer: from },
  );
}

/** Whether a point lies inside a convex or concave quad, in plan (x/z), by the crossings of a ray. */
function isInsideXZ(quad: Vector3[], p: Vector3): boolean {
  let inside = false;
  for (let i = 0, j = quad.length - 1; i < quad.length; j = i++) {
    const a = quad[i];
    const b = quad[j];
    const isCrossing = a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x;
    if (isCrossing) inside = !inside;
  }
  return inside;
}

/**
 * The ends of a chunk where the next (or previous) chunk of its run is loaded and its slab's edge
 * stands more than PARAPET_WIDTH inside this one's (a tunnel is another section, left out); at a
 * run's end, the run going on beyond it (`spanOf` places its slab, which need not be centred).
 */
function widthSteps(
  chunk: XwChunk,
  edge: number,
  context: DeckContext | null,
  openOf: (other: XwChunk, end: "start" | "end") => Array<{ inner: number; outer: number }>,
): WidthStep[] {
  if (!context) return [];
  const list = context.index.chunksOf(chunk.run);
  const out: WidthStep[] = [];
  for (const [end, id] of [
    ["start", chunk.prev],
    ["end", chunk.next],
  ] as const) {
    // R1-1b 3.3: at a run's end where the road goes on as another run (a junction child leaving the
    // end node beyond it, expresswayEnds.ts (c)), that run's chunk at the node is the neighbour.
    const onward = id === null ? onwardChunkAt(chunk, end, context) : undefined;
    const other = onward ?? (id === null ? undefined : list.find((c) => c.id === id));
    const isOtherSection = !other || other.structure === "tunnel";
    if (isOtherSection) continue;
    if (onward) {
      // Why not ±its half width as the run's own next chunk: a ramp leaving the end node stands to
      // one side of the main line's centre, and the face beside it would be left open.
      const boxes = openOf(onward, end);
      if (boxes.length > 0) out.push({ end, boxes });
      continue;
    }
    const narrowEdge = carriagewayWidth(other) / 2 + PARAPET_WIDTH.value;
    const isStep = edge - narrowEdge > PARAPET_WIDTH.value + 1e-6;
    const boxes = [
      { inner: narrowEdge, outer: edge },
      { inner: -narrowEdge, outer: -edge },
    ];
    if (isStep) out.push({ end, boxes });
  }
  return out;
}

/** A box's six faces as quads of its corners (0–3 the bottom, 4–7 the top above them). */
const BOX_FACES = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
];

/**
 * The wider deck's 壁高欄 turned in square at a width step (A1): on each side whose wall stands at
 * the slab's own edge at the end ring (no deck sharing its surface goes on beside it there), a
 * wall PARAPET_WIDTH thick back from the end face, from the narrower slab's edge (its 壁高欄's outer
 * face) out to this slab's, from the slab's bottom to the 壁高欄's top. Drawn and solid, both
 * windings. Why not taper the slab to the narrower width: that changes the data and needs the
 * markings' ゼブラ (A2, R1).
 */
export function closeWidthStep(
  step: WidthStep,
  ring: DeckRing,
  sides: RingSides,
  edge: number,
  bank: boolean,
  pos: number[],
  col: number[],
  solid: number[],
): void {
  const back = step.end === "start" ? 1 : -1;
  const ph = PARAPET_HEIGHT.value;
  const w = PARAPET_WIDTH.value;
  for (const { inner, outer } of step.boxes) {
    // A box closing the slab's side stands only where this deck's wall is at its own edge (no deck
    // sharing its surface goes on beside it there).
    const isAtEdge = Math.abs(Math.abs(outer) - edge) < 1e-3;
    const wall = sides[outer > 0 ? "left" : "right"].wall;
    const isOwnEdge = wall !== null && Math.abs(wall.outer - edge) < 1e-3;
    if (isAtEdge && !isOwnEdge) continue;
    const corner = (u: number, d: number, isTop: boolean) => {
      const lift = liftAt(ring, u, bank);
      const p = ringPoint(ring, u, isTop ? lift + ph : lift - SLAB);
      return p.addScaledVector(ring.t, back * d).toArray();
    };
    const box = [
      corner(inner, 0, false),
      corner(outer, 0, false),
      corner(outer, w, false),
      corner(inner, w, false),
      corner(inner, 0, true),
      corner(outer, 0, true),
      corner(outer, w, true),
      corner(inner, w, true),
    ];
    for (const [a, b, c, d] of BOX_FACES)
      for (const tri of [
        [box[a], box[b], box[c]],
        [box[a], box[c], box[d]],
        [box[a], box[c], box[b]],
        [box[a], box[d], box[c]],
      ]) {
        for (const p of tri) pos.push(p[0], p[1], p[2]);
        for (let v = 0; v < 3; v++) col.push(...CONCRETE);
        for (const p of tri) solid.push(p[0], p[1], p[2]);
      }
  }
}

/**
 * A wall closing a run's end (R1-1b): which end, its width across and its highest top over the slab's
 * bottom, the width whose top another run's deck over it lowered and the width it left without a box
 * (A2), and its boxes: each across from `lo` to `hi` (metres left of the centre) with its top (the
 * frame's y).
 */
export type EndWall = {
  end: "start" | "end";
  widthM: number;
  heightM: number;
  loweredM: number;
  noneM: number;
  boxes: Array<{ lo: number; hi: number; top: number }>;
  /**
   * R1-1b 追記 4 D3, 追記 5 E3: the width left without a box over the road of a run going on past the
   * end, those runs, and the largest height between that road and this one past the face and under
   * the box's foot.
   */
  yieldedM: number;
  yieldTo: string[];
  yieldPastDzM: number;
  yieldFootDzM: number;
};

/**
 * A run's end with nothing going on left without a wall: in a tunnel (none in the data), hidden
 * under another deck, or covered (every stretch of its face under another run's deck lower than
 * SLAB over the road, R1-1b A2).
 */
export type EndSkip = { end: "start" | "end"; reason: "tunnel" | "hidden" | "covered" };

/** The loaded run ranges a context knows (expresswayEnds.ts RunRange), from its chunks. */
function rangeOfRun(context: DeckContext) {
  return (run: string) => rangeOfChunks(context.index.chunksOf(run), STATION_STRIDE);
}

/**
 * The ends of `chunk`'s run it holds (no prev: the start, no next: the end) with nothing written going
 * on beyond them (expresswayEnds.ts endAhead). Why only there: the answer reads every loaded run's
 * ends, and a chunk inside its run has no end of the run to ask about.
 */
function deadEndsOf(
  chunk: XwChunk,
  context: DeckContext | null,
): Array<{ end: "start" | "end"; parentAt: { chunk: XwChunk; end: "start" | "end" } | null }> {
  if (!context) return [];
  const out: Array<{ end: "start" | "end"; parentAt: { chunk: XwChunk; end: "start" | "end" } | null }> = [];
  const rangeOf = rangeOfRun(context);
  for (const end of ["start", "end"] as const) {
    const isRunEnd = end === "start" ? chunk.prev === null : chunk.next === null;
    if (!isRunEnd) continue;
    const answer = endAhead(context.index.runs, rangeOf, chunk.run, end);
    if (answer.ahead) continue;
    const isOnParentEnd = answer.why === "parent-dead" && answer.via !== undefined;
    out.push({ end, parentAt: isOnParentEnd ? parentEndAt(context, chunk.run, end, answer.via!) : null });
  }
  return out;
}

/** The end chunk of `parent` at the node a run's end hangs on (its first chunk or its last), when loaded. */
function parentEndAt(
  context: DeckContext,
  run: string,
  end: "start" | "end",
  parent: string,
): { chunk: XwChunk; end: "start" | "end" } | null {
  const s = context.index.runs.get(run)?.[end].parentS;
  if (s === undefined) return null;
  const list = context.index.chunksOf(parent);
  const first = list.find((c) => c.prev === null);
  const last = list.find((c) => c.next === null);
  const isNear = (c: XwChunk | undefined, at: number) =>
    c !== undefined && Math.abs(c.st[at] - s) <= END_NODE_EPS_M;
  if (isNear(first, 0)) return { chunk: first!, end: "start" };
  if (last && isNear(last, last.st.length - STATION_STRIDE)) return { chunk: last, end: "end" };
  return null;
}

/**
 * The stretches of this deck's end ring from `lo` to `hi` (metres left of its centre) that lie outside
 * the parent's road (the strip between its rings' carriageway edges, up to its end face). Why not let a
 * sliver past the parent's end face go without (a child meeting the end at a few degrees, 28127318:start
 * at 2.8°, sticks out by 0.22 m): a car on it at the face's 0.25 m has the parent's wall behind it and
 * nothing ahead, and the rays of R1-1b 5.4 miss there.
 */
function outsideOf(
  ring: DeckRing,
  lo: number,
  hi: number,
  parent: ChunkRings,
  end: "start" | "end",
): Array<{ lo: number; hi: number }> {
  const back = end === "start" ? 1 : -1;
  const strip = parent.rings.map((r) => [ringPoint(r, parent.hw, 0), ringPoint(r, -parent.hw, 0)]);
  const isOn = (p: Vector3) => {
    for (let i = 0; i + 1 < strip.length; i++) {
      const quad = [strip[i][0], strip[i + 1][0], strip[i + 1][1], strip[i][1]];
      if (isInsideXZ(quad, p)) return true;
    }
    return false;
  };
  const spans: Array<{ lo: number; hi: number }> = [];
  const n = Math.ceil((hi - lo) / OPEN_SAMPLE_M);
  for (let i = 0; i < n; i++) {
    const from = lo + i * OPEN_SAMPLE_M;
    const to = Math.min(hi, from + OPEN_SAMPLE_M);
    // OPEN_SAMPLE_M inside its own face: where the two ends lie on one line, the face itself is the
    // parent strip's edge, on it or not by a rounding.
    if (isOn(ringPoint(ring, (from + to) / 2, 0).addScaledVector(ring.t, back * OPEN_SAMPLE_M))) continue;
    const prev = spans[spans.length - 1];
    const isJoined = prev !== undefined && Math.abs(prev.hi - from) < 1e-9;
    if (isJoined) prev.hi = to;
    else spans.push({ lo: from, hi: to });
  }
  return spans;
}

/** The chunk of the run going on beyond `chunk`'s run end (expresswayEnds.ts (c)) at that node, when loaded. */
function onwardChunkAt(chunk: XwChunk, end: "start" | "end", context: DeckContext): XwChunk | undefined {
  const answer = endAhead(context.index.runs, rangeOfRun(context), chunk.run, end);
  const isOnward = answer.ahead && answer.why === "onward" && answer.via !== undefined;
  if (!isOnward) return undefined;
  const list = context.index.chunksOf(answer.via!);
  // The child leaves this run's end with its start, or comes into this run's start with its end.
  return end === "end" ? list.find((c) => c.prev === null) : list.find((c) => c.next === null);
}

/** One car's length (m): a run whose dead end lies within it of an end face ends there (R1-1b 追記 4 D3). */
const CAR_LENGTH_M = 2 * CAR_HALF.z;

/**
 * Whether a run ends at an end face (R1-1b 追記 4 D3): one of its dead ends (endAhead: not ahead) has
 * its ring's centre within one car's length of the face along its normal, either way. Why not the
 * side the other run's end lies on (outward of the face): a run coming in from outside and ending at
 * the face (224864773 at 224864769:end) has its other end 100 m out, going on. Why not endAhead
 * alone: a run ending 300 m on would count as ending here, and a wall would stand on its road; past
 * one car's length a car fits on its road beyond the wall, and its own end wall closes it.
 */
function endsAtFace(
  run: string,
  ring: DeckRing,
  context: DeckContext,
  place: GeoToLocal,
  bank: boolean,
): boolean {
  const rangeOf = rangeOfRun(context);
  for (const e of ["start", "end"] as const) {
    const answer = endAhead(context.index.runs, rangeOf, run, e);
    if (answer.ahead) continue;
    const list = context.index.chunksOf(run);
    const last = e === "start" ? list.find((c) => c.prev === null) : list.find((c) => c.next === null);
    if (!last) continue;
    const rs = chunkRings(last, place, bank).rings;
    const at = rs[e === "start" ? 0 : rs.length - 1].c;
    const along = (at.x - ring.c.x) * ring.t.x + (at.z - ring.c.z) * ring.t.z;
    const isWithin = Math.abs(along) <= CAR_LENGTH_M;
    if (isWithin) return true;
  }
  return false;
}

/**
 * Another run's chunk near a run's end, of a run going on past it (R1-1b 追記 4 D3): its rings and
 * the reach of its road at each, as its own build makes them.
 */
type OnwardRoad = { run: string; rings: DeckRing[]; reach: Array<{ lo: number; hi: number }> };

/**
 * The chunks near a run's end (station boxes within NEIGHBOUR_REACH_DEG of the end node, as decksOver)
 * of the runs going on past it: not this run, and not ending at its face (endsAtFace). Any run, the
 * ones this end shares one surface with or not: whether its road is this one's is asked by height
 * (yieldOf), as `same` is a relation of stretches and does not say the roads meet at the face.
 */
function onwardRoadsAt(
  chunk: XwChunk,
  end: "start" | "end",
  ring: DeckRing,
  context: DeckContext,
  merge: DeckMerge,
  place: GeoToLocal,
  bank: boolean,
): OnwardRoad[] {
  const o = end === "start" ? 0 : chunk.st.length - STATION_STRIDE;
  const lon = chunk.st[o + ST.lon];
  const lat = chunk.st[o + ST.lat];
  const r = NEIGHBOUR_REACH_DEG;
  const out: OnwardRoad[] = [];
  for (const run of context.index.runs.keys()) {
    if (run === chunk.run) continue;
    const near = context.index.chunksOf(run).filter((c) => {
      const [x0, y0, x1, y1] = stationBox(c);
      return x1 >= lon - r && x0 <= lon + r && y1 >= lat - r && y0 <= lat + r;
    });
    if (near.length === 0 || endsAtFace(run, ring, context, place, bank)) continue;
    for (const c of near) {
      // Its rings and sides as its own build makes them (refineRings after the base sides): where it
      // meets this deck at a seam its road runs on to the seam over rings of the refinement. Why not
      // the base rings' sides: at 203832847:start, 756785283's base reach stopped 0.1 m short of the
      // seam and its road there read 0.38 m off the built one.
      const deck = chunkRings(c, place, bank);
      const steps = refineRings(
        deck,
        deck.rings.map((x) => merge.sides(deck, x)),
        merge,
      );
      let built = steps.next();
      while (!built.done) built = steps.next();
      const face = (d: DeckSide) => (d.wall ? Math.min(d.wall.inner, d.reach) : d.reach);
      const reach = built.value.sides.map((sd) => ({ lo: -face(sd.right), hi: face(sd.left) }));
      out.push({ run, rings: built.value.rings, reach });
    }
  }
  return out;
}

/**
 * The road height of an onward chunk at a point in plan where its road reaches (between two of its
 * rings, from its right road end to its left, both rings' ends and heights in proportion), or null.
 */
function onwardRoadY(road: OnwardRoad, p: Vector3, bank: boolean): number | null {
  const rs = road.rings;
  for (let i = 0; i + 1 < rs.length; i++) {
    const a = rs[i];
    const b = rs[i + 1];
    const lx = b.c.x - a.c.x;
    const lz = b.c.z - a.c.z;
    const len2 = lx * lx + lz * lz;
    // A seam's ring kept twice has no length to be between.
    const isSeam = len2 < 1e-8;
    if (isSeam) continue;
    const tau = ((p.x - a.c.x) * lx + (p.z - a.c.z) * lz) / len2;
    const isBetween = tau >= 0 && tau <= 1;
    if (!isBetween) continue;
    const tx = a.t.x + (b.t.x - a.t.x) * tau;
    const tz = a.t.z + (b.t.z - a.t.z) * tau;
    const tl = Math.hypot(tx, tz) || 1;
    // Left of travel is (t.z, −t.x), as ringPoint.
    const u = ((p.x - (a.c.x + lx * tau)) * tz - (p.z - (a.c.z + lz * tau)) * tx) / tl;
    const ea = road.reach[i];
    const eb = road.reach[i + 1];
    const lo = ea.lo + (eb.lo - ea.lo) * tau;
    const hi = ea.hi + (eb.hi - ea.hi) * tau;
    const isOn = u >= lo && u <= hi;
    if (!isOn) continue;
    const ya = ringPoint(a, u, liftAt(a, u, bank)).y;
    const yb = ringPoint(b, u, liftAt(b, u, bank)).y;
    return ya + (yb - ya) * tau;
  }
  return null;
}

/** What an end wall gave way (yieldOf): the width, to which runs, and the largest height between the roads past the face and under the box. */
type Yield = {
  spans: Array<{ lo: number; hi: number }>;
  widthM: number;
  runs: string[];
  pastDzM: number;
  footDzM: number;
};

/**
 * The stretches of an end wall left once it gives way to the roads going on past the end (R1-1b
 * 追記 4 D3, 追記 5 E3). Cut every OPEN_SAMPLE_M across and looked at at each cut's ends and middle:
 * - a run going on is this end's road going on where its road is level with this one (within
 *   MERGE_MAX_DZ) at every point it is read at: past the face (both OPEN_SAMPLE_M and PARAPET_WIDTH
 *   out, as openBeyond) at the cuts where it lies at both, and only where it lies past the face at no
 *   cut, under the box's foot (at the face and PARAPET_WIDTH in).
 * - a cut has no box where such a run's road lies under the box's foot, or past the face at both.
 * Where nothing gives way the stretches are the same objects, so the wall is as before to the vertex.
 * Why not give way to the runs it shares one surface with at any height (追記 4 D3's first wording):
 * `same` is a relation of stretches, and a viaduct climbing away 12.3 m over 45392984:2's end is one;
 * the end opened 0.8 m under it. Why not read the height under the foot where the road lies past the
 * face: the foot lies within this deck's slab, no car crosses there, and at 203832847:start the road
 * going on reads −0.152 m under the box's back but −0.118 and −0.134 m past the face. Why not past
 * the face alone for the cuts: an onward road's edge moves across within the box's depth (203832847:
 * start: on both points past the face from u 4.65, under the box's back from 4.55), and a corner of
 * the box stood on it. Why not the runs ending here too: a car on a road ending within a car's length
 * goes nowhere past the wall, and giving way there opened the face beside the end of that road.
 */
function yieldOf(
  ring: DeckRing,
  end: "start" | "end",
  spans: Array<{ lo: number; hi: number }>,
  onward: readonly OnwardRoad[],
  bank: boolean,
): Yield {
  const plain: Yield = { spans, widthM: 0, runs: [], pastDzM: 0, footDzM: 0 };
  if (onward.length === 0) return plain;
  const back = end === "start" ? 1 : -1;
  const byRun = new Map<string, OnwardRoad[]>();
  for (const w of onward) byRun.set(w.run, [...(byRun.get(w.run) ?? []), w]);
  /** A run's road over this road at (u, d) — d back from the face, outward below 0 — or null where it has none. */
  const dzAt = (roads: readonly OnwardRoad[], u: number, d: number): number | null => {
    const p = ringPoint(ring, u, 0).addScaledVector(ring.t, back * d);
    const road = ringPoint(ring, u, liftAt(ring, u, bank)).y;
    for (const w of roads) {
      const y = onwardRoadY(w, p, bank);
      if (y !== null) return y - road;
    }
    return null;
  };
  const cutsOf = (span: { lo: number; hi: number }) => {
    const n = Math.ceil((span.hi - span.lo) / OPEN_SAMPLE_M - 1e-9);
    return Array.from({ length: n }, (_, i) => {
      const from = span.lo + i * OPEN_SAMPLE_M;
      return { from, to: Math.min(span.hi, from + OPEN_SAMPLE_M) };
    });
  };
  /** At a cut's ends and middle: the run's road past the face at both points, and under the foot. */
  const readsOf = (roads: readonly OnwardRoad[], cut: { from: number; to: number }) =>
    [cut.from, (cut.from + cut.to) / 2, cut.to].map((u) => {
      const near = dzAt(roads, u, -OPEN_SAMPLE_M);
      const far = dzAt(roads, u, -PARAPET_WIDTH.value);
      const past = near !== null && far !== null ? [near, far] : null;
      const foot = [dzAt(roads, u, 0), dzAt(roads, u, PARAPET_WIDTH.value)].filter(
        (x): x is number => x !== null,
      );
      return { past, foot };
    });
  // Which runs are this road going on: level at every point they are read at.
  const takers = new Map<string, { pastDzM: number; footDzM: number }>();
  for (const [run, roads] of byRun) {
    const reads = spans.flatMap(cutsOf).flatMap((cut) => readsOf(roads, cut));
    const pasts = reads.flatMap((x) => x.past ?? []);
    const foots = reads.flatMap((x) => x.foot);
    const isReadPast = pasts.length > 0;
    const heights = isReadPast ? pasts : foots;
    const isLevel = heights.length > 0 && heights.every((dz) => Math.abs(dz) <= MERGE_MAX_DZ);
    if (!isLevel) continue;
    const most = (xs: number[]) => xs.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    takers.set(run, { pastDzM: most(pasts), footDzM: most(foots) });
  }
  if (takers.size === 0) return plain;
  const out: Array<{ lo: number; hi: number }> = [];
  const runs = new Set<string>();
  let widthM = 0;
  for (const span of spans) {
    let isChanged = false;
    const kept: Array<{ lo: number; hi: number }> = [];
    for (const cut of cutsOf(span)) {
      let taker: string | null = null;
      for (const [run] of takers) {
        const isUnder = readsOf(byRun.get(run)!, cut).some((x) => x.past !== null || x.foot.length > 0);
        if (isUnder) {
          taker = run;
          break;
        }
      }
      if (taker) {
        isChanged = true;
        widthM += cut.to - cut.from;
        runs.add(taker);
        continue;
      }
      const last = kept[kept.length - 1];
      const isJoined = last !== undefined && Math.abs(last.hi - cut.from) < 1e-9;
      if (isJoined) last.hi = cut.to;
      else kept.push({ lo: cut.from, hi: cut.to });
    }
    // Untouched, the stretch stays the object it was (the wall's vertices as before).
    out.push(...(isChanged ? kept : [span]));
  }
  const given = [...runs].map((run) => takers.get(run)!);
  return {
    spans: out,
    widthM,
    runs: [...runs].toSorted(),
    pastDzM: given.reduce((m, x) => Math.max(m, x.pastDzM), 0),
    footDzM: given.reduce((m, x) => Math.max(m, x.footDzM), 0),
  };
}

/**
 * The wall closing a run's end (R1-1b 3.2): one box PARAPET_WIDTH thick back from the end face, across
 * the road from `lo` to `hi` (metres left of the centre: each side's 壁高欄's inner face, or the road's
 * edge where none stands), from the slab's bottom up to the highest of PARAPET_HEIGHT over the road
 * and the section's walls (an embankment's or a cut's retaining wall, a 分離壁's rise: the end loop's
 * highest corner), so it is never lower than the walls beside it. On the bank, as closeWidthStep's box.
 * Drawn and solid, both windings. Why one box and not a face: the face alone has no thickness for a
 * car's collider to meet head on at speed, and the box is closeWidthStep's, the same material and make.
 */
function closeEnd(
  end: "start" | "end",
  ring: DeckRing,
  loop: Corners,
  lo: number,
  hi: number,
  bank: boolean,
  colour: readonly number[],
  pos: number[],
  col: number[],
  solid: number[],
  topAt?: number,
): { widthM: number; heightM: number } {
  const back = end === "start" ? 1 : -1;
  const w = PARAPET_WIDTH.value;
  const top = topAt ?? endWallTop(ring, loop, lo, hi, bank);
  const corner = (u: number, d: number, isTop: boolean) => {
    const p = ringPoint(ring, u, liftAt(ring, u, bank) - SLAB);
    if (isTop) p.y = top;
    return p.addScaledVector(ring.t, back * d).toArray();
  };
  const box = [
    corner(lo, 0, false),
    corner(hi, 0, false),
    corner(hi, w, false),
    corner(lo, w, false),
    corner(lo, 0, true),
    corner(hi, 0, true),
    corner(hi, w, true),
    corner(lo, w, true),
  ];
  for (const [a, b, c, d] of BOX_FACES)
    for (const tri of [
      [box[a], box[b], box[c]],
      [box[a], box[c], box[d]],
      [box[a], box[c], box[b]],
      [box[a], box[d], box[c]],
    ]) {
      for (const p of tri) pos.push(p[0], p[1], p[2]);
      for (let v = 0; v < 3; v++) col.push(...colour);
      for (const p of tri) solid.push(p[0], p[1], p[2]);
    }
  const bottom = Math.min(box[0][1], box[1][1]);
  return { widthM: Math.round((hi - lo) * 1000) / 1000, heightM: Math.round((top - bottom) * 1000) / 1000 };
}

/** The closure's yellow and black bands on an end wall's face (m): from, to over the road, and each band's width. */
const CLOSURE_BAND = { from: 0.15, to: 1.0, stripe: 0.3 } as const;

/**
 * Yellow and black stripes at 45° across the road side of an end wall over `lo..hi` (paint only, no
 * collider), CLOSURE_BAND over the road and never above the wall's `top`: the 工事用 closure's
 * colours, so the wall reads as a closed road (R1-1b's plain wall read as one standing in the road,
 * 霞が関 2026-12-13). Each band is the strip between two 45° lines clipped to the rectangle.
 */
function closureStripes(
  end: "start" | "end",
  ring: DeckRing,
  lo: number,
  hi: number,
  bank: boolean,
  top: number,
  pos: number[],
  col: number[],
): void {
  const back = end === "start" ? 1 : -1;
  const d = PARAPET_WIDTH.value + PAINT_LIFT;
  const roadY = (u: number) => ringPoint(ring, u, liftAt(ring, u, bank)).y;
  const h1 = Math.min(CLOSURE_BAND.to, top - Math.max(roadY(lo), roadY(hi)) - 0.05);
  const h0 = CLOSURE_BAND.from;
  const width = hi - lo;
  if (h1 - h0 < 0.2 || width < 0.2) return;
  const at = (x: number, h: number) =>
    ringPoint(ring, lo + x, liftAt(ring, lo + x, bank) + h).addScaledVector(ring.t, back * d);
  const w = CLOSURE_BAND.stripe;
  const bands = Math.ceil((width + h1) / w);
  for (let k = 0; k < bands; k++) {
    // The band k·w ≤ x + h < (k+1)·w within 0 ≤ x ≤ width, h0 ≤ h ≤ h1.
    let poly: Array<[number, number]> = [
      [0, h0],
      [width, h0],
      [width, h1],
      [0, h1],
    ];
    poly = clipHalf(poly, (x, h) => x + h - k * w);
    poly = clipHalf(poly, (x, h) => (k + 1) * w - (x + h));
    if (poly.length < 3) continue;
    const colour = k % 2 === 0 ? PAINT_YELLOW : ASPHALT;
    const pts = poly.map(([x, h]) => at(x, h));
    for (let i = 1; i + 1 < pts.length; i++)
      for (const tri of [
        [pts[0], pts[i], pts[i + 1]],
        [pts[0], pts[i + 1], pts[i]],
      ])
        for (const p of tri) {
          pos.push(p.x, p.y, p.z);
          col.push(...colour);
        }
  }
}

/** A convex polygon cut to where `f` ≥ 0 (f linear: one Sutherland–Hodgman pass). */
function clipHalf(
  poly: ReadonlyArray<[number, number]>,
  f: (x: number, h: number) => number,
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const fa = f(a[0], a[1]);
    const fb = f(b[0], b[1]);
    if (fa >= 0) out.push(a);
    const crosses = fa >= 0 !== fb >= 0;
    if (crosses) {
      const t = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/**
 * An end wall's top over `lo..hi` (the frame's y): the highest of PARAPET_HEIGHT over the road at
 * either end and the section's corners (its retaining walls, a 分離壁's rise).
 */
function endWallTop(ring: DeckRing, loop: Corners, lo: number, hi: number, bank: boolean): number {
  const ph = PARAPET_HEIGHT.value;
  return Math.max(
    ...loop.map((p) => p[1]),
    ringPoint(ring, lo, liftAt(ring, lo, bank) + ph).y,
    ringPoint(ring, hi, liftAt(ring, hi, bank) + ph).y,
  );
}

/**
 * Another run's deck near a run's end: per ring interval, its slab in plan (`plan`, slab edge to
 * slab edge) and its road's four corners at the carriageway's half width (`road`: right and left at
 * the ring, then at the next), split into triangles as the deck's own road is.
 */
type DeckOver = { run: string; quads: Array<{ plan: Vector3[]; road: Vector3[] }> };

/**
 * The other runs' decks that may pass over a run's end (R1-1b A2): the loaded chunks of other runs
 * whose stations come within NEIGHBOUR_REACH_DEG of the end node (as otherDecksAt), as the strip
 * between their rings' slab edges at their road's height (on the bank, as the rings give it). The
 * runs this deck shares one surface with at the end (DeckIndex.partnersAt: its `same` decks, as the
 * merge asks) are left out: their road is cut at the seam or the 分離壁, and their strip over this
 * road is not drawn (45068170 over 45068169's start, 0.22 m up, took 1.4 m of its wall). Why not
 * otherDecksAt (expresswayBore.ts): it answers for embankments and cuts only, in T.P. heights on the
 * centre line, and widens the deck by HOLE_NEIGHBOUR_M; outsideOf and openBeyond read the other's
 * chunkRings in this frame, as here.
 */
function decksOver(
  chunk: XwChunk,
  end: "start" | "end",
  context: DeckContext,
  place: GeoToLocal,
  bank: boolean,
): DeckOver[] {
  const o = end === "start" ? 0 : chunk.st.length - STATION_STRIDE;
  const lon = chunk.st[o + ST.lon];
  const lat = chunk.st[o + ST.lat];
  // The neighbours as otherDecksAt finds them (expresswayBore.ts): a station box within
  // NEIGHBOUR_REACH_DEG of the end node.
  const r = NEIGHBOUR_REACH_DEG;
  const out: DeckOver[] = [];
  // The runs it shares one surface with that end at its face (追記 5 E3): a same partner going on
  // that passes over the end is a deck over it like any other (27155730 over 23704469:start).
  const ring = chunkRings(chunk, place, bank).rings;
  const faceRing = ring[end === "start" ? 0 : ring.length - 1];
  const merged = new Set(
    context.index
      .partnersAt(chunk, chunk.st[o + ST.s])
      .filter((run) => endsAtFace(run, faceRing, context, place, bank)),
  );
  for (const run of context.index.runs.keys()) {
    const isOwnOrMerged = run === chunk.run || merged.has(run);
    if (isOwnOrMerged) continue;
    for (const c of context.index.chunksOf(run)) {
      const [x0, y0, x1, y1] = stationBox(c);
      const isNear = x1 >= lon - r && x0 <= lon + r && y1 >= lat - r && y0 <= lat + r;
      if (!isNear) continue;
      const other = chunkRings(c, place, bank);
      const at = (r: DeckRing, u: number) => ringPoint(r, u, liftAt(r, u, bank));
      const quads: DeckOver["quads"] = [];
      for (let i = 0; i + 1 < other.rings.length; i++) {
        const [a, b] = [other.rings[i], other.rings[i + 1]];
        quads.push({
          plan: [at(a, other.edge), at(b, other.edge), at(b, -other.edge), at(a, -other.edge)],
          road: [at(a, -other.hw), at(b, -other.hw), at(b, other.hw), at(a, other.hw)],
        });
      }
      out.push({ run, quads });
    }
  }
  return out;
}

/**
 * The road's height of a deck at a point in plan (the frame's y), or null where its slab is not: on
 * the triangle of its road the point lies by, split as the deck builds its road between two rings
 * (deckArraySteps' road face: [right, next right, next left] and [right, next left, left], the
 * diagonal from this ring's right to the next ring's left), its plane carried out to the slab edge.
 * Why not the slab edge's quad split along the other diagonal (the first version): where the two
 * rings' cross-falls differ the quad is twisted, and the two splits part by up to 5.5 mm across a
 * 5 m interval (45068170:end under 24402125:2, the wall's top 4 mm into that slab).
 */
function surfaceOver(deck: DeckOver, p: Vector3): number | null {
  for (const q of deck.quads) {
    if (!isInsideXZ(q.plan, p)) continue;
    const [r0, r1, l1, l0] = q.road;
    // Left of the diagonal r0 → l1 (towards l0) is the triangle [r0, l1, l0]; right, [r0, r1, l1].
    const side = (l1.x - r0.x) * (p.z - r0.z) - (l1.z - r0.z) * (p.x - r0.x);
    const sideOfL0 = (l1.x - r0.x) * (l0.z - r0.z) - (l1.z - r0.z) * (l0.x - r0.x);
    const isByLeft = side * sideOfL0 >= 0;
    const y = isByLeft ? heightOnPlane(r0, l1, l0, p) : heightOnPlane(r0, r1, l1, p);
    if (y !== null) return y;
  }
  return null;
}

/** A point's height on the plane through a triangle (x/z in plan), or null for a triangle with no area in plan. */
function heightOnPlane(a: Vector3, b: Vector3, c: Vector3, p: Vector3): number | null {
  const d = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
  if (Math.abs(d) < 1e-12) return null;
  const l1 = ((b.z - c.z) * (p.x - c.x) + (c.x - b.x) * (p.z - c.z)) / d;
  const l2 = ((c.z - a.z) * (p.x - c.x) + (a.x - c.x) * (p.z - c.z)) / d;
  return l1 * a.y + l2 * b.y + (1 - l1 - l2) * c.y;
}

/**
 * The stretches of an end wall across `lo..hi` and each one's top (R1-1b A2): cut every
 * OPEN_SAMPLE_M, the top at each cut is the lower of `top` and the underside (road − SLAB) of the
 * lowest other deck over the wall's foot there (the cut's ends and middle), both at the end face and
 * PARAPET_WIDTH in, of the decks
 * whose road is over this one's (more than MERGE_MAX_DZ: within it a deck is this one's surface, the
 * merge's). A cut whose top comes to this road or under has no box (`top` null). Cuts with the same
 * top are one stretch, and with nothing over the end the one stretch lo..hi is the wall as before.
 * Why not smooth the tops from cut to cut: where the underside slopes, a gap would open under it.
 */
function capsOf(
  ring: DeckRing,
  end: "start" | "end",
  lo: number,
  hi: number,
  top: number,
  bank: boolean,
  over: readonly DeckOver[],
): Array<{ lo: number; hi: number; top: number | null }> {
  const plain = [{ lo, hi, top }];
  if (over.length === 0) return plain;
  const back = end === "start" ? 1 : -1;
  const cuts: Array<{ lo: number; hi: number; top: number | null }> = [];
  const n = Math.ceil((hi - lo) / OPEN_SAMPLE_M - 1e-9);
  for (let i = 0; i < n; i++) {
    const from = lo + i * OPEN_SAMPLE_M;
    const to = Math.min(hi, from + OPEN_SAMPLE_M);
    const u = (from + to) / 2;
    const road = ringPoint(ring, u, liftAt(ring, u, bank)).y;
    let cap = top;
    // At the box's four corners and the cut's middle, at the face and PARAPET_WIDTH in: the lowest
    // underside over the box. Why not the middle alone (the first version): the underside slopes
    // within a cut, and the top stood up to 0.2 mm into it at a corner (45068170:end, 24402125:2).
    for (const [cu, d] of [from, u, to].flatMap((x) => [0, PARAPET_WIDTH.value].map((d) => [x, d]))) {
      const p = ringPoint(ring, cu, 0).addScaledVector(ring.t, back * d);
      for (const deck of over) {
        const y = surfaceOver(deck, p);
        const isOver = y !== null && y > road + MERGE_MAX_DZ;
        if (isOver) cap = Math.min(cap, y! - SLAB);
      }
    }
    const isNone = cap <= road;
    const cut = { lo: from, hi: to, top: isNone ? null : cap };
    const last = cuts[cuts.length - 1];
    const isSame = last !== undefined && last.top === cut.top;
    if (isSame) last.hi = to;
    else cuts.push(cut);
  }
  const isUnchanged = cuts.every((c) => c.top === top);
  return isUnchanged ? plain : cuts;
}

/**
 * The decks of other runs over a local point (expresswayBore.ts otherDecksAt, in the frame's x/z);
 * none without a context (no other decks known) and for anything but an embankment or a cut
 * (nothing else asks).
 */
function otherDeckTest(
  chunk: XwChunk,
  place: GeoToLocal,
  context: DeckContext | null,
): (p: Vector3) => DeckBeside[] {
  const isAtGrade = chunk.structure === "embankment" || chunk.structure === "cut";
  if (!context || !isAtGrade) return () => [];
  const candidates = [...context.index.runs.keys()].flatMap((run) => context.index.chunksOf(run));
  const at = otherDecksAt(chunk, candidates, (lon, lat) => {
    const p = place.frame.toLocal(lat, lon, 0);
    return [p.x, p.z];
  });
  return (p) => at(p.x, p.z);
}

/** An apron lies only where another deck's road beside it stands this far over the drawn ground (m). */
const APRON_ROAD_CLEAR_M = 1;

/**
 * The parts of a tunnel chunk beyond its extruded section (P9): each portal's 坑門 (drawn and solid)
 * and the ceiling lamps (`lamps`, drawn by the caller unlit). The ground beside a cut keeps its own
 * collider up to the hole (terrainCut.ts clips the terrain's triangles); an apron of our own at the
 * ring's ground (the first version) stepped against the DEM's plane and is gone.
 */
function tunnelExtras(
  chunk: XwChunk,
  hw: number,
  rings: DeckRing[],
  bank: boolean,
  pos: number[],
  col: number[],
  solid: number[],
  lamps: number[],
  isOpen: (i: number, key: "left" | "right") => boolean = () => false,
): void {
  const pushQuad = (q: number[][], colour: number[] | null, into: number[] | null) => {
    for (const tri of [
      [q[0], q[1], q[2]],
      [q[0], q[2], q[3]],
    ]) {
      if (colour) {
        for (const p of tri) pos.push(p[0], p[1], p[2]);
        for (let v = 0; v < 3; v++) col.push(...colour);
      }
      if (into) for (const p of tri) into.push(p[0], p[1], p[2]);
    }
  };
  const ss = rings.map((r) => r.frame.s);
  /** The ring interval holding s (bisection) and the share of it. */
  const ringAt = (s: number) => {
    let lo = 0;
    let hi = ss.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      const isBefore = ss[mid] <= s;
      if (isBefore) lo = mid;
      else hi = mid;
    }
    const i = Math.min(lo, ss.length - 2);
    const t = Math.min(1, Math.max(0, (s - ss[i]) / (ss[i + 1] - ss[i] || 1)));
    return { i, t };
  };
  const pointAt = (s: number, u: number, v: number) => {
    const { i, t } = ringAt(s);
    const a = ringPoint(rings[i], u, liftAt(rings[i], u, bank) + v);
    const b = ringPoint(rings[i + 1], u, liftAt(rings[i + 1], u, bank) + v);
    return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t];
  };
  for (const portal of chunk.portals ?? []) {
    const isMouth = (portal.from === "tunnel") !== (portal.to === "tunnel");
    if (!isMouth) continue;
    const atEnd = Math.abs(portal.s - ss[ss.length - 1]) < Math.abs(portal.s - ss[0]);
    const k = atEnd ? rings.length - 1 : 0;
    const r = rings[k];
    const at = (u: number, v: number) => ringPoint(r, u, v).toArray();
    // No post on a side whose wall the portal ring has taken away (headwallQuads).
    const open = { left: isOpen(k, "left"), right: isOpen(k, "right") };
    for (const q of headwallQuads(hw, at, r.groundY - r.c.y, open)) pushQuad(q, HEADWALL, solid);
  }
  // No lamp hangs over an opened side (S7-4a): the ceiling there runs on over the other run's road.
  // Why not lamps of their own there: the wall they light is gone. Read at the ring interval holding
  // the lamp's start, open if either of its rings is.
  const isLit = (s: number, sign: 1 | -1) => {
    const { i } = ringAt(s);
    const key = sign > 0 ? "left" : "right";
    return !isOpen(i, key) && !isOpen(i + 1, key);
  };
  for (const q of lampQuads(hw, ss[0], ss[ss.length - 1], pointAt, isLit)) pushQuad(q, null, lamps);
}

/**
 * A structure deck's aprons (format.ts XwOver): the slab going on beyond each 壁高欄's outer face
 * over what a car may not use (the guideway between the two roads, the walkways outside), at the
 * road's level, with its outer edge and underside. Drawn only: nothing of it goes into the
 * collider, so a car is kept on its carriageway by the 壁高欄 (the fence strips of the levels).
 * Why not a section with more corners: the 15-corner loop numbers its faces (SOLID_FACES), and an
 * apron is not a face any car meets.
 */
function apronTriangles(
  chunk: XwChunk,
  edge: number,
  rings: DeckRing[],
  bank: boolean,
  pos: number[],
  col: number[],
): void {
  const over = chunk.over;
  if (!over) return;
  for (const [sign, width] of [
    [1, over.apronL],
    [-1, over.apronR],
  ] as const) {
    const hasApron = width > 1e-3;
    if (!hasApron) continue;
    const u0 = sign * edge;
    const u1 = sign * (edge + width);
    // Top (u0 → u1), outer edge, underside (u1 → u0): a loop like the section's, left to right.
    const loop = (r: DeckRing): number[][] => {
      const top = (u: number) => liftAt(r, u, bank);
      const pts = [
        ringPoint(r, u0, top(u0)),
        ringPoint(r, u1, top(u1)),
        ringPoint(r, u1, top(u1) - SLAB),
        ringPoint(r, u0, top(u0) - SLAB),
      ].map((v) => v.toArray());
      return sign > 0 ? pts : pts.toReversed();
    };
    let prev = loop(rings[0]);
    for (let i = 1; i < rings.length; i++) {
      const cur = loop(rings[i]);
      for (let k = 0; k < 3; k++) {
        const colour = k === 0 ? APRON : CONCRETE;
        for (const tri of [
          [prev[k], cur[k], cur[k + 1]],
          [prev[k], cur[k + 1], prev[k + 1]],
        ]) {
          const isDegenerate = triangleArea2(tri[0], tri[1], tri[2]) < 1e-8;
          if (isDegenerate) continue;
          for (const p of tri) pos.push(p[0], p[1], p[2]);
          for (let v = 0; v < 3; v++) col.push(...colour);
        }
      }
      prev = cur;
    }
  }
}

/** Twice the area of a triangle (the length of its edges' cross product). */
function triangleArea2(a: number[], b: number[], c: number[]): number {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
}

/**
 * Where a ring interval with a sliding seam is checked for the master's face (refineRings), m: the
 * pair may pass through one level inside it. Why not finer: each is a sides() (the feet on every
 * partner); 1 m finds a stretch at the face a metre long.
 */
const SLIDE_PROBE_M = 1;
/**
 * Beside a let-go point, rings at these distances on the side where the seam slides, m. The seam
 * is linear between rings and seamWeight is not: with the next ring metres away the seam left the
 * cut deck's own height at the chord's slope, and 0.3 m onto its road the 4 cm along travel past
 * the let-go climbed up to 2.5 mm (LET_GO_MAX_STEP_M 1 mm; ship: 205725085:0 1.7 mm, 633246083:0
 * 2.3 mm). Closer near the point, so a ring interval ending a few centimetres past it still has
 * some (the rings stop at the interval's end; its end ring is one). Why only there: rings every
 * 0.1 m wherever a seam slides made the merged build of the default data 2.9 times as long
 * (208 → 604 ms in Node), for nothing the probes see.
 */
const LET_GO_RINGS_M = [0.02, 0.05, 0.1, 0.2, 0.3, 0.5];

/** Whether some of a ring's road shows (its two ends do not meet). */
const isOpen = (sd: RingSides) => sd.left.reach + sd.right.reach > 1e-3;
const hasSeam = (sd: RingSides) => sd.left.seam !== null || sd.right.seam !== null;
/** Whether a seam of a ring stands off the master's face (sliding to the cut deck's own height). */
const isSliding = (sd: RingSides) => [sd.left, sd.right].some((s) => s.seam !== null && s.seamWeight < 1);

/**
 * More rings where decks are made one (expresswayMerge.ts), between two rings of the chunk:
 * - one through each of the master's edge vertices where this deck is cut at its edge, so the cut
 *   follows the master's edge polyline vertex for vertex (a straight cut between the rings' own seam
 *   points left gaps and overlaps of up to ~6 cm on curves: the sagitta of the two decks' different
 *   ring spacings);
 * - where the road closes (its visible width passes zero), one ring whose road ends on the master's
 *   edge, so the triangles beside it end there;
 * - where a 壁高欄 starts or stops, two rings at one place, the wall's state before and after, so it
 *   ends square instead of sloping down over the whole interval (the ramp of two walls crossing at a
 *   nose; and a 0.36 m step against the master's road beside it).
 * Events are found by bisection to 1/4096 of the interval (≤ 5 mm).
 *
 * The new rings lie on the straight pieces between the old ones: the slab's face, and so the
 * graph's surfaceY along the centre (expresswayRoads.ts has a point at the old rings only), does
 * not change.
 */
function* refineRings(
  own: ChunkRings,
  baseSides: RingSides[],
  merge: DeckMerge,
): Generator<void, { rings: DeckRing[]; sides: RingSides[]; closing: Set<number> }> {
  const base = own.rings;
  const isOpenedBore = isBore(own.chunk) && merge.hasOpenings(own.chunk.run);
  const rings: DeckRing[] = [base[0]];
  const sides: RingSides[] = [baseSides[0]];
  const closing = new Set<number>();
  const edgeCache = new Map<string, Vector3[][]>();
  const edgesOf = (run: string, edge: 1 | -1) => {
    const key = `${run}|${edge}`;
    let lines = edgeCache.get(key);
    if (!lines) {
      lines = merge.edgeLines(run, edge, own);
      edgeCache.set(key, lines);
    }
    return lines;
  };
  const stepCache = new Map<string, EdgeStep[]>();
  const stepsOf = (run: string) => {
    let steps = stepCache.get(run);
    if (!steps) {
      steps = merge.edgeSteps(run, own);
      stepCache.set(run, steps);
    }
    return steps;
  };
  for (let i = 0; i + 1 < base.length; i++) {
    // A slice per few intervals: a 浜崎橋-sized JCT bisects many events in one chunk.
    const checkpoint = i % 6 === 5;
    if (checkpoint) yield;
    const a = base[i];
    const b = base[i + 1];
    const sa = baseSides[i];
    const sb = baseSides[i + 1];
    /** isDivider: one of the two rings where a side starts or stops standing by a 分離壁 (kept whole). */
    type Extra = { tau: number; ring: DeckRing; sides: RingSides; isClosing: boolean; isDivider?: boolean };
    const extra: Extra[] = [];
    const sidesAt = (tau: number) => merge.sides(own, ringBetween(a, b, tau, false));
    /** The last τ where `holds` is as at `from` and the first where it is as at `to` (a and b by default). */
    const bisect = (
      holds: (sd: RingSides) => boolean,
      from: { tau: number; sides: RingSides } = { tau: 0, sides: sa },
      to: { tau: number; sides: RingSides } = { tau: 1, sides: sb },
    ) => {
      let lo = from.tau;
      let hi = to.tau;
      let atLo = from.sides;
      let atHi = to.sides;
      const want = holds(from.sides);
      for (let k = 0; k < 12; k++) {
        const mid = (lo + hi) / 2;
        const sd = sidesAt(mid);
        if (holds(sd) === want) [lo, atLo] = [mid, sd];
        else [hi, atHi] = [mid, sd];
      }
      return { lo, hi, atLo, atHi };
    };
    const masters = new Map<string, { run: string; edge: 1 | -1 }>();
    for (const sd of [sa, sb])
      for (const s of [sd.left, sd.right])
        if (s.seamOf) masters.set(`${s.seamOf.run}|${s.seamOf.edge}`, s.seamOf);
    const ex = b.c.x - a.c.x;
    const ez = b.c.z - a.c.z;
    const len2 = ex * ex + ez * ez;
    /** τ of a point projected on the interval's chord, or null outside it (within 1 cm of a or b). */
    const tauOf = (e: Vector3) => {
      const isAfterA = (e.x - a.c.x) * a.t.x + (e.z - a.c.z) * a.t.z > 0.01;
      const isBeforeB = (e.x - b.c.x) * b.t.x + (e.z - b.c.z) * b.t.z < -0.01;
      if (!isAfterA || !isBeforeB || len2 < 1e-9) return null;
      const tau = ((e.x - a.c.x) * ex + (e.z - a.c.z) * ez) / len2;
      const isInside = tau > 1e-3 && tau < 1 - 1e-3;
      return isInside ? tau : null;
    };
    for (const { run, edge } of masters.values()) {
      const lines = edgesOf(run, edge);
      const steps = stepsOf(run);
      lines.forEach((line, li) =>
        line.forEach((e, k) => {
          const stepHere = steps.find((x) => x.line === li && x.k === k);
          const stepBefore = steps.find((x) => x.line === li && x.k + 1 === k);
          const tau = tauOf(e);
          // Where the master's section changes (its edge vertex twice, the edge before and after),
          // two rings at one place, through whichever vertex comes first along this deck: its seam
          // on the edge before, then on the edge after (each read through its own vertex where that
          // one comes later, so both seams lie on the vertices). Why not one ring through each
          // vertex as elsewhere: the two lie within millimetres along this deck, either may come
          // first, and each ring's line meets both edges; the nearer to this deck's centre was taken
          // on both, and the seam ran slanted from the last ring on the edge before to the step
          // (157249373:0 under 44804029, s 211.6–212.7, up to 0.25 m uncovered). Why not at the
          // vertex before always: where the vertex after comes 0.15 m earlier (a nose, 32898373:0
          // under 44351599) the seam went back from the edge after to the vertex before.
          const after = stepHere ? tauOf(line[k + 1]) : null;
          const isPair = stepHere !== undefined && tau !== null && after !== null;
          if (isPair) {
            const tauFirst = Math.min(tau, after);
            const ring = ringBetween(a, b, tauFirst, true);
            const isBeforeFirst = tau <= after;
            const beyond = isBeforeFirst ? ringBetween(a, b, after, true) : ring;
            const before = merge.sides(own, ring, 0, { step: stepHere, side: -1 });
            const past = merge.sides(own, beyond, 0, { step: stepHere, side: 1 });
            extra.push({ tau: tauFirst - 1e-9, ring, sides: before, isClosing: false });
            extra.push({ tau: tauFirst + 1e-9, ring, sides: past, isClosing: false });
            return;
          }
          const isPairsSecond = stepBefore !== undefined && tauOf(line[k - 1]) !== null && tau !== null;
          if (isPairsSecond || tau === null) return;
          const ring = ringBetween(a, b, tau, true);
          extra.push({ tau, ring, sides: merge.sides(own, ring), isClosing: false });
        }),
      );
    }
    const closes = isOpen(sa) !== isOpen(sb) && (hasSeam(sa) || hasSeam(sb));
    if (closes) {
      const { hi, atHi, lo, atLo } = bisect(isOpen);
      // The open one of the two: its road is a sliver whose corners meet at the seam.
      const [tau, sd] = isOpen(atHi) ? [hi, atHi] : [lo, atLo];
      extra.push({ tau, ring: ringBetween(a, b, tau, false), sides: sd, isClosing: true });
    }
    for (const key of ["left", "right"] as const) {
      // A bore whose run has openings (S7-4a, DeckSide.opening) has them for its walls' state: where
      // one starts or stops, two rings at one place, so the walls end square there. Why not by `wall`
      // as elsewhere: the bore draws its own walls wherever it is not opened, and the merge lets its
      // rail go where the slabs overlap, often metres from the opening's end. A bore with none keeps
      // `wall` (its rings as before S7-4a).
      // Four states there: walled, open on the stretch, an open tip, a 分離壁 at the reach (S7-4
      // review 1, addenda 2 and 3). The stretch's end is one too: the floor's end moves there (the
      // seam to the other carriageway's edge, rule C), and over a whole interval it slanted past the
      // seam on the stretch.
      const openingState = (o: NonNullable<DeckSide["opening"]>) => (o.isDivider ? 3 : o.isTip ? 2 : 1);
      const stateOf = (sd: RingSides) =>
        isOpenedBore ? (sd[key].opening ? openingState(sd[key].opening) : 0) : sd[key].wall !== null ? 1 : 0;
      // A bore's states may change more than once in an interval (the stretch's end, then the tip's):
      // bisected on from each change found to the interval's end, a few times at most.
      let from = { tau: 0, sides: sa };
      for (let n = 0; n < 4; n++) {
        const switches = stateOf(from.sides) !== stateOf(sb);
        if (!switches) break;
        const was = stateOf(from.sides);
        const { lo, hi, atLo, atHi } = bisect((sd) => stateOf(sd) === was, from);
        const tau = (lo + hi) / 2;
        const ring = ringBetween(a, b, tau, false);
        // Both at one place: the faces between them are the wall's square end.
        extra.push({ tau: tau - 1e-9, ring, sides: atLo, isClosing: false });
        extra.push({ tau: tau + 1e-9, ring, sides: atHi, isClosing: false });
        if (!isOpenedBore) break;
        from = { tau: hi, sides: atHi };
      }
    }
    // Where a side starts or stops standing by a 分離壁 (A1) between two rings so far: two rings at
    // one place, as at a wall's end. The lower deck has no wall either side of it, but its road's
    // end jumps there between the one slab's edge (or its seam) and under the wall. Why not leave it
    // to the interval: the road's end then slanted over metres either side of the let-go point,
    // under the other deck's seam (45554540:34 s 7986: the let-go step along travel 0.04 → 1.06 mm).
    // So where a 分離壁 starts or stops at the nose (g crosses DIVIDER_MIN: a wall, then a step), and,
    // in an interval with a 分離壁, wherever a wall starts or stops at all (a deck's own rail coming
    // back between the nose and the seam: 45019020:40 s 4082.8, its rail slanted down over 1.5 m
    // onto the master's edge). Why not every wall's end between the rings so far: the intervals with
    // no 分離壁 are left as they were (their seams and let-go points are the ledger's measures).
    // Run before the let-go rings and the bisection to the master's face, and again over their
    // points: those passes then see these rings. Why not only after them: where a 分離壁's pair was
    // the interval's only flip, no let-go ring nor face ring was put beside it, and the seam ran
    // straight from the ring before, up to 70 mm off the face where the pair is within 5 cm (ship
    // 28188173:1 s 285–287 on 44351599, review of A1 after A0).
    const dividerPass = (from: ReadonlyArray<{ tau: number; sides: RingSides }>) => {
      const isDividerHere = [sa, sb, ...from.map((x) => x.sides)].some(
        (sd) => sd.left.clearTo !== null || sd.right.clearTo !== null,
      );
      for (const key of isDividerHere ? (["left", "right"] as const) : []) {
        // A wall lower than a 壁高欄 (a nose's) and a full one are two states: where it reaches the
        // full height (g crosses DIVIDER_MIN), two rings, so the higher one's end is closed. So where a
        // deck joined on that side comes or goes: the master's road out to that deck's seam ends there,
        // not over the interval (44804029:3 s 487–492 under 157249373's seam).
        const stateOf = (sd: RingSides) =>
          (sd[key].clearTo === null ? 0 : 2) +
          (sd[key].wall === null ? 0 : 1) +
          (sd[key].divider?.rise != null ? 4 : 0) +
          (sd[key].joined !== null ? 8 : 0);
        const points = from.map((x) => ({ tau: x.tau, sides: x.sides }));
        for (let j = 0; j + 1 < points.length; j++) {
          const was = stateOf(points[j].sides);
          const flips = was !== stateOf(points[j + 1].sides);
          const isApart = points[j + 1].tau - points[j].tau > 1e-6;
          if (!flips || !isApart) continue;
          const isAsFrom = (sd: RingSides) => stateOf(sd) === was;
          const { lo, atLo, hi, atHi } = bisect(isAsFrom, points[j], points[j + 1]);
          const tau = (lo + hi) / 2;
          const ring = ringBetween(a, b, tau, false);
          extra.push({ tau: tau - 1e-9, ring, sides: atLo, isClosing: false, isDivider: true });
          extra.push({ tau: tau + 1e-9, ring, sides: atHi, isClosing: false, isDivider: true });
          // Scan on from the pair: the state may flip again before the next point.
          points.splice(j + 1, 0, { tau: tau - 1e-9, sides: atLo }, { tau: tau + 1e-9, sides: atHi });
          j += 1;
        }
      }
      return isDividerHere;
    };
    const byTau = (xs: ReadonlyArray<{ tau: number; sides: RingSides }>) => [
      { tau: 0, sides: sa },
      ...xs.toSorted((p, q) => p.tau - q.tau),
      { tau: 1, sides: sb },
    ];
    dividerPass(byTau(extra));
    // Where the seam starts sliding off the master's face (seamWeight leaves 1): one ring there,
    // so the stretch at the face is exact and only the sliding stretch is linear. Looked for between
    // every two rings of the interval so far, not only a and b. Why not a and b alone: where a seam
    // starts inside the interval (a pair coming within MERGE_MAX_DZ at a wall's end) both ends were
    // exact, no ring was put where it reaches the face, and the seam stood 2–4 mm off it for metres
    // (45019020:40 s 4083–4084). Where the seam is sliding at either end, the interval is also
    // sampled every SLIDE_PROBE_M: the pair may pass through one level inside it (the cut deck
    // crossing the master's height), at the face in the middle and sliding at both ends, with no
    // flip between a and b to find (205725085:0 s 87.6–90.1 under 44179919, 21 mm off the face).
    const slidesHere = [sa, sb, ...extra.map((x) => x.sides)].some(isSliding);
    const len = Math.sqrt(len2);
    const count = slidesHere ? Math.ceil(len / SLIDE_PROBE_M) - 1 : 0;
    const samples: Extra[] = [];
    for (let j = 1; j <= count; j++) {
      const tau = j / (count + 1);
      samples.push({ tau, ring: ringBetween(a, b, tau, false), sides: sidesAt(tau), isClosing: false });
    }
    // A slice after the samples: an interval of a 浜崎橋-sized JCT costs ~10 sides() (review of PR 5).
    if (count > 0) yield;
    // Beside each let-go point (a wall's end where the seam on one side starts or stops), rings
    // where that side's seam slides. Per side: a deck with seams on both sides may let go of one.
    for (const key of ["left", "right"] as const) {
      const hasIt = (sd: RingSides) => sd[key].seam !== null;
      const pairs = extra.filter((x, k) => {
        const next = extra[k + 1];
        const isPair = next !== undefined && next.ring === x.ring;
        return isPair && hasIt(x.sides) !== hasIt(next.sides);
      });
      for (const x of pairs) {
        const k = extra.indexOf(x);
        const [from, dir] = hasIt(x.sides) ? [x, -1] : [extra[k + 1], 1];
        for (const d of LET_GO_RINGS_M) {
          const tau = from.tau + (dir * d) / Math.max(len, 1e-6);
          const isInside = tau > 1e-4 && tau < 1 - 1e-4;
          if (!isInside) break;
          const ring = ringBetween(a, b, tau, false);
          const sd = merge.sides(own, ring);
          const isSlidingHere = sd[key].seam !== null && sd[key].seamWeight < 1;
          if (!isSlidingHere) break;
          extra.push({ tau, ring, sides: sd, isClosing: false });
        }
      }
    }
    const marks = [
      { tau: 0, sides: sa },
      ...[...extra, ...samples].toSorted((p, q) => p.tau - q.tau),
      { tau: 1, sides: sb },
    ];
    for (const key of ["left", "right"] as const) {
      const isExact = (sd: RingSides) => sd[key].seam === null || sd[key].seamWeight >= 1;
      for (let j = 0; j + 1 < marks.length; j++) {
        const slides = isExact(marks[j].sides) !== isExact(marks[j + 1].sides);
        const isApart = marks[j + 1].tau - marks[j].tau > 1e-6;
        if (!slides || !isApart) continue;
        const { lo, atLo, hi, atHi } = bisect(isExact, marks[j], marks[j + 1]);
        const [tau, sd] = isExact(atLo) ? [lo, atLo] : [hi, atHi];
        extra.push({ tau, ring: ringBetween(a, b, tau, false), sides: sd, isClosing: false });
      }
    }
    const hasDividerHere = dividerPass(byTau([...extra, ...samples]));
    // Where a wall starts or stops at two rings at one place and the road's end moves there too
    // (a seam on the other deck's edge on one side, the road out to the wall on the other), a third
    // ring between them: the wall's side with no wall and the road still out to it. Its square end is
    // then closed at the wall, and the road's end moves at road height. Why not the two rings alone:
    // the faces between them ran from the wall's top to the seam, a slanted face across the lane
    // (4848762:2 s 522.4, a car in its right lane stopped on it). Only in an interval with a 分離壁:
    // the others are left as they were.
    if (hasDividerHere) {
      const pairs = extra.flatMap((x, k) => (extra[k + 1]?.ring === x.ring ? [k] : []));
      for (const k of pairs.toReversed())
        for (const key of ["left", "right"] as const) {
          const [lo, hi] = [extra[k], extra[k + 1]];
          const flips = (lo.sides[key].wall === null) !== (hi.sides[key].wall === null);
          if (!flips) continue;
          const walled = lo.sides[key].wall ? lo : hi;
          const open = walled === lo ? hi : lo;
          const isMoving = Math.abs(walled.sides[key].reach - open.sides[key].reach) > 0.05;
          if (!isMoving) continue;
          const side = { ...walled.sides[key], wall: null, divider: null };
          const sides = { ...walled.sides, [key]: side };
          const tau = (lo.tau + hi.tau) / 2;
          extra.splice(k + 1, 0, { tau, ring: lo.ring, sides, isClosing: false, isDivider: true });
          lo.isDivider = true;
          hi.isDivider = true;
          break;
        }
    }
    // A 分離壁's two rings are kept whole; another ring within 1e-4 of them gives way. Why not the
    // first come as for the rest: where the let-go point fell on one of the master's edge vertices
    // that ring came first and both of the pair were dropped (45554540:34 s 7985.98).
    const dividerTaus = extra.filter((x) => x.isDivider).map((x) => x.tau);
    const isByDivider = (x: Extra) => !x.isDivider && dividerTaus.some((t) => Math.abs(x.tau - t) < 1e-4);
    let last = -1;
    for (const x of extra.toSorted((p, q) => p.tau - q.tau)) {
      const isRepeat =
        !x.isDivider &&
        (isByDivider(x) || (x.tau - last < 1e-4 && !x.isClosing && x.ring !== rings[rings.length - 1]));
      if (isRepeat) continue;
      last = x.tau;
      if (x.isClosing) closing.add(rings.length);
      rings.push(x.ring);
      sides.push(x.sides);
    }
    rings.push(b);
    sides.push(sb);
  }
  return { rings, sides, closing };
}

/**
 * The plan's lines and 導流帯 as thin white quads PAINT_LIFT over the road, between the rings they
 * span (positions linear between two rings, as the slab's faces are). The road's top at offset u on
 * a ring is the polyline of its three road corners; past a cut deck's road end the master's face
 * continues level with the seam, which a 導流帯 crosses. A step per line or 導流帯 (the FrameWork
 * splits there), and the rings are found by bisection: the linear scans made a chunk's paint one
 * 5–12 ms slice (review of P3).
 */
function* paintTriangles(
  marks: XwMarkingPlan,
  rings: DeckRing[],
  sections: Corners[],
  pos: number[],
  col: number[],
): Generator<void> {
  const ss = rings.map((r) => r.frame.s);
  /** Index of the last ring at or before s (0 … n − 2). */
  const below = (s: number) => {
    let lo = 0;
    let hi = ss.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      const isBefore = ss[mid] <= s;
      if (isBefore) lo = mid;
      else hi = mid;
    }
    return Math.min(lo, ss.length - 2);
  };
  // Each ring's road corners as (offset, height over the centre): offsets along its own line.
  const profile = sections.map((corners, i) => {
    const r = rings[i];
    return corners.slice(0, 3).map((p) => ({
      u: (p[0] - r.c.x) * r.t.z - (p[2] - r.c.z) * r.t.x,
      v: p[1] - r.c.y,
    }));
  });
  const heightAt = (i: number, u: number) => {
    const [a, b, c] = profile[i];
    if (u <= a.u) return a.v;
    if (u >= c.u) return c.v;
    const [p, q] = u <= b.u ? [a, b] : [b, c];
    return p.v + ((q.v - p.v) * (u - p.u)) / (q.u - p.u || 1);
  };
  const at = (s: number, u: number) => {
    const i = below(s);
    const t = Math.min(1, Math.max(0, (s - ss[i]) / (ss[i + 1] - ss[i] || 1)));
    const a = ringPoint(rings[i], u, heightAt(i, u) + PAINT_LIFT);
    const b = ringPoint(rings[i + 1], u, heightAt(i + 1, u) + PAINT_LIFT);
    return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t];
  };
  /**
   * The quad p0 p1 p2 p3 (in order round it) as two triangles facing up, whichever way round the
   * caller went: the way its diagonals cross says it ((p2 − p0) × (p3 − p1) points up when the
   * order is counter-clockwise from above). Why: the faces' normals (computeVertexNormals) are the
   * lit side, and a line's strip (left, right, on) went clockwise from above, so 93 % of the paint
   * faced down and the street lamps and headlights (NoL ≤ 0) left it black at night.
   */
  const quad = (p: number[][], colour: number[]) => {
    const [a, b, c, d] = p;
    const upness = (c[2] - a[2]) * (d[0] - b[0]) - (c[0] - a[0]) * (d[2] - b[2]);
    const isUp = upness >= 0;
    if (isUp) pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    else pos.push(...a, ...c, ...b, ...a, ...d, ...c);
    for (let v = 0; v < 6; v++) col.push(...colour);
  };
  // A strip along s from a to b at offset u, cut at the rings so it lies on the faces.
  const strip = (a: number, b: number, u: number, width: number, colour: number[]) => {
    const cuts = [a];
    for (let k = below(a) + 1; k < ss.length && ss[k] < b; k++) if (ss[k] > a) cuts.push(ss[k]);
    cuts.push(b);
    for (let k = 1; k < cuts.length; k++) {
      const s0 = cuts[k - 1];
      const s1 = cuts[k];
      quad(
        [at(s0, u + width / 2), at(s0, u - width / 2), at(s1, u - width / 2), at(s1, u + width / 2)],
        colour,
      );
    }
  };
  for (const line of marks.lines) {
    const colour = line.colour === "yellow" ? PAINT_YELLOW : PAINT_WHITE;
    for (const [a, b] of dashWindows(line)) strip(a, b, line.offset, line.width, colour);
    yield;
  }
  const outline = ZEBRA.value.outline;
  for (const zebra of marks.zebras) {
    for (let k = 1; k < zebra.s.length; k++) {
      for (const border of [zebra.inner, zebra.outer]) {
        const s0 = zebra.s[k - 1];
        const s1 = zebra.s[k];
        quad(
          [
            at(s0, border[k - 1] + outline / 2),
            at(s0, border[k - 1] - outline / 2),
            at(s1, border[k] - outline / 2),
            at(s1, border[k] + outline / 2),
          ],
          PAINT_WHITE,
        );
      }
    }
    for (const q of zebraStripes(zebra))
      quad(
        q.map(([s, u]) => at(s, u)),
        PAINT_WHITE,
      );
    yield;
  }
}

/**
 * Piers at the compiled distances (they never move between builds), as boxes from 0.6 m into the
 * ground to the girder's soffit, in the chunk's own triangles. Why not an InstancedMesh per chunk
 * (knowledge/road-redesign-plan.md 4.5): with ~40 chunks drawn that doubled the draw calls (and the
 * shadow pass's), which showed up as slower ordinary frames in the A/B; a box is 36 vertices, so
 * baking costs nothing. The same boxes are the piers' cuboid colliders.
 */
function pierTriangles(
  chunk: XwChunk,
  place: GeoToLocal,
  tangents: Vector3[],
  pos: number[],
  col: number[],
): PierBox[] {
  const across =
    (carriagewayWidth(chunk) + 2 * PARAPET_WIDTH.value) * GIRDER_BOTTOM_SHARE * 2 * PIER_ACROSS_SHARE;
  const count = chunk.piers.length / PIER_STRIDE;
  const boxes: PierBox[] = [];
  for (let p = 0; p < count; p++) {
    const s = chunk.piers[p * PIER_STRIDE];
    const groundTp = chunk.piers[p * PIER_STRIDE + 1];
    const i = stationIndexAt(chunk, s);
    const s0 = chunk.st[i * STATION_STRIDE];
    const s1 = chunk.st[(i + 1) * STATION_STRIDE];
    const t = Math.min(1, Math.max(0, (s - s0) / (s1 - s0 || 1)));
    const lon = chunk.st[i * STATION_STRIDE + 1] * (1 - t) + chunk.st[(i + 1) * STATION_STRIDE + 1] * t;
    const lat = chunk.st[i * STATION_STRIDE + 2] * (1 - t) + chunk.st[(i + 1) * STATION_STRIDE + 2] * t;
    // On the plan line between the stations, at the height of the Hermite surface there.
    const c = place.frame.toLocal(lat, lon, place.ellipsoidal(lat, lon, surfaceAt(chunk.st, s).z));
    const bottom = place.frame.toLocal(lat, lon, place.ellipsoidal(lat, lon, groundTp)).y - PIER_FOOT;
    const top = c.y - chunk.girder + 0.05;
    const isTooShort = top - bottom < 0.5;
    if (isTooShort) continue;
    const f = tangents[i]
      .clone()
      .lerp(tangents[i + 1], t)
      .normalize();
    const l = new Vector3(f.z, 0, -f.x);
    const corner = (a: number, b: number, y: number) => [
      c.x + f.x * a * (PIER_ALONG / 2) + l.x * b * (across / 2),
      y,
      c.z + f.z * a * (PIER_ALONG / 2) + l.z * b * (across / 2),
    ];
    const ring: Array<[number, number]> = [
      [1, 1],
      [1, -1],
      [-1, -1],
      [-1, 1],
    ];
    for (let k = 0; k < 4; k++) {
      const [a1, b1] = ring[k];
      const [a2, b2] = ring[(k + 1) % 4];
      const p1 = corner(a1, b1, bottom);
      const p2 = corner(a2, b2, bottom);
      const p3 = corner(a2, b2, top);
      const p4 = corner(a1, b1, top);
      pos.push(...p1, ...p2, ...p3, ...p1, ...p3, ...p4);
      for (let v = 0; v < 6; v++) col.push(...PIER);
    }
    boxes.push({
      centre: new Vector3(c.x, (top + bottom) / 2, c.z),
      half: new Vector3(PIER_ALONG / 2, (top - bottom) / 2, across / 2),
      yaw: Math.atan2(f.x, f.z),
    });
  }
  return boxes;
}

/** How far before an end wall its 301 通行止め stands (m along the run; assumed, not measured). */
const CLOSURE_SIGN_BEFORE_M = 3;

/**
 * The 301 通行止め CLOSURE_SIGN_BEFORE_M before a run's dead end (the end of its last chunk `c`), on
 * the left: the data stops there, and a sign says the road is closed (R1-1b's wall alone read as a
 * wall standing in the road, 霞が関 2026-12-13). expresswaySigns.ts stands it on a post of its own on
 * the 路肩 (closurePost), whatever `mount` says. Never before the chunk's first station.
 */
export function closureSign(c: XwChunk): XwSign {
  const last = c.st.length - STATION_STRIDE;
  const s = Math.max(c.st[0], c.st[last] - CLOSURE_SIGN_BEFORE_M);
  return {
    id: "301",
    s,
    z: frameAt(c.st, s).z,
    level: 1,
    side: "left",
    mount: "barrier-mount",
    plate: { id: "301", value: null },
    ref: { kind: "run", node: null, beforeM: CLOSURE_SIGN_BEFORE_M },
  };
}

type Built = {
  chunk: XwChunk;
  mesh: Mesh;
  lon: number;
  lat: number;
  /** The frame the mesh's and the collider's vertices were made in. */
  frame: LocalFrame;
  collider: ColliderArrays;
  piers: PierBox[];
  body: RAPIER.RigidBody | null;
  /** The run's ends this chunk closed with an end wall (R1-1b), for deadEnds. */
  walls: ReadonlyArray<"start" | "end">;
};

/**
 * Whether a chunk is below the ground (P9's tunnel or cut, or a height build's cut in a viaduct-tagged
 * run): the bore's section, the terrain's hole and the cut-outs. Why not `structure !== "viaduct"` as
 * before: an embankment (P2.7-6) is neither, and is drawn as a deck.
 */
export function isBore(c: Pick<XwChunk, "structure">): boolean {
  return c.structure === "tunnel" || c.structure === "cut";
}

// In format.ts (pure: the 移動's spot list reads it without the decks' three.js and Rapier).
export { isSupportedMeta };

/** The fixed body of a chunk: its trimesh and pier cuboids, placed in the current frame. */
export function createDeckBody(
  world: RAPIER.World,
  collider: ColliderArrays,
  piers: readonly PierBox[],
  toCurrent: { matrix: Matrix4; rotation: Quaternion } | null,
): { body: RAPIER.RigidBody; colliders: RAPIER.Collider[] } {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const colliders: RAPIER.Collider[] = [];
  const hasTriangles = collider.index.length >= 3;
  if (hasTriangles)
    colliders.push(
      world.createCollider(
        RAPIER.ColliderDesc.trimesh(collider.position, collider.index).setFriction(1.0),
        body,
      ),
    );
  for (const p of piers) {
    const half = Math.sin(p.yaw / 2);
    const desc = RAPIER.ColliderDesc.cuboid(p.half.z, p.half.y, p.half.x)
      .setTranslation(p.centre.x, p.centre.y, p.centre.z)
      .setRotation({ x: 0, y: half, z: 0, w: Math.cos(p.yaw / 2) });
    colliders.push(world.createCollider(desc, body));
  }
  // Made from vertices of an older frame: carried over like every body on a change of origin.
  if (toCurrent) reanchorBody(body, toCurrent.matrix, toCurrent.rotation);
  return { body, colliders };
}

export class ExpresswayDecks {
  private meta: Promise<XwMeta | null> | null = null;
  /** The run summaries of the tiles read so far (v6: each tile carries those of its chunks' runs). */
  private readonly runs = new Map<string, XwTileRun>();
  /** The entrances of the tiles read so far, by run (v6: each in the tile of its ground end). */
  private readonly entranceByRun = new Map<string, XwEntrance>();
  private readonly entranceListeners: Array<(entrances: XwEntrance[]) => void> = [];
  private readonly tiles = new Map<string, Promise<XwTile | null>>();
  /** Chunks of the tiles read so far, by id (what the graph and the neighbour tests see). */
  private readonly known = new Map<string, XwChunk>();
  /** Tunnel mouths per run (tunnelAt), dropped when a tile adds chunks. */
  private readonly mouths = new Map<string, number[]>();
  /** Told of every chunk read that cuts the ground: tunnel, cut, embankment (groundCuts.ts cuts the terrain over it). */
  private readonly boreListeners: Array<(chunk: XwChunk) => void> = [];
  private readonly index: DeckIndex = new DeckIndex(this.runs);
  private readonly built = new Map<string, Built>();
  private readonly colliderHandles = new Set<number>();
  /** Chunks whose deck failed to build: not tried again, and they hold no car. */
  private readonly failed = new Set<string>();
  /** Since when each chunk near the car has had no collider (isReadyNear's time limit). */
  private readonly heldSince = new Map<string, number>();
  private holdExpired = false;
  /** meta.json answered with nothing usable: no decks will come. */
  private hasNoData = false;
  private readonly work = new SerialWork();
  /** Shared by every chunk's mesh, made at the first one (the textures load only with decks). */
  private material: Material | null = null;
  /** Tunnel lamps (P9): warm white, unlit, double-sided (seen from below). */
  private readonly lampMaterial = new MeshBasicMaterial({ color: 0xfff1d6, side: DoubleSide });
  private centre: { lat: number; lon: number } | null = null;
  /** The centre of the last refresh that finished (every collider in reach of it built). */
  private settled: { lat: number; lon: number } | null = null;
  private frame: LocalFrame;

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World | null,
    private readonly ellipsoidal: Ellipsoidal,
    frame: LocalFrame,
    private readonly base: string,
    private readonly bank = false,
    /** The terrain's ellipsoidal height (DemStore.heightAt): a cut's walls reach it at their sides. */
    private readonly groundAt?: (lat: number, lon: number) => number | null,
    /**
     * The drawn ground's ellipsoidal height (terrainSurface.ts drawnEllipsoidalAt): an embankment's
     * walls meet it (PR 7b). Absent: groundAt.
     */
    private readonly terrainAt?: (lat: number, lon: number) => number | null,
  ) {
    this.frame = frame;
  }

  /** Bring the decks around a point in (and drop far ones); cheap to call every frame. */
  update(lat: number, lon: number): void {
    const last = this.centre;
    const hasMoved = !last || haversine(lon, lat, last.lon, last.lat) > MOVE_BEFORE_UPDATE_M;
    if (!hasMoved) return;
    this.centre = { lat, lon };
    void this.work
      .run(() => this.refresh(lat, lon))
      .catch((error: unknown) => warn("expressway_tile_failed", { key: "update", error: String(error) }));
  }

  /** The local frame moved (floating origin): carry every deck and body by the same rigid transform. */
  setFrame(frame: LocalFrame): void {
    const m = frame.transformFrom(this.frame);
    const q = frame.rotationFrom(this.frame);
    this.frame = frame;
    for (const b of this.built.values()) {
      b.mesh.applyMatrix4(m);
      if (b.body) reanchorBody(b.body, m, q);
    }
  }

  /**
   * Bumped whenever a tile's chunks come in (src/world/expresswaySigns.ts re-plans its signs on a
   * change).
   */
  tileVersion = 0;

  /**
   * The chunks read so far within `radius` m of a point that carry signs (G6). A run's end chunk
   * whose end is dead (an end wall, R1-1b) comes as a copy with a 301 通行止め before the wall
   * (closureSign), so the wall reads as a closed road and not as a wall standing in it.
   */
  signChunksNear(lat: number, lon: number, radius: number): XwChunk[] {
    const closing = new Set(this.deadEndsRead().flatMap((d) => (d.end === "end" ? [d.run] : [])));
    const out: XwChunk[] = [];
    for (const c of this.known.values()) {
      const closure = c.next === null && closing.has(c.run) ? closureSign(c) : null;
      const hasSigns = (c.signs?.length ?? 0) > 0 || closure !== null;
      if (!hasSigns || distanceTo(c, lon, lat) > radius) continue;
      out.push(closure ? { ...c, signs: [...(c.signs ?? []), closure] } : c);
    }
    return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /**
   * An entrance ramp's chunks read so far, from its ground end up to `maxM` m (entranceMarks.ts):
   * the run's chunks through `next`, then the run seamed onto its end (a ramp is often cut into runs
   * at a bridge's or a level's edge), and so on. Each with its distance from the mouth at its first
   * station. Stops at the first chunk not read yet.
   */
  rampFrom(run: string, maxM: number): RampLink[] {
    return rampChain(this.known, this.runs.values(), run, maxM);
  }

  /**
   * The deck level (deckLevel.ts) of a chunk read so far at a point near it, for the car on it; 0
   * when the chunk is not known (the streets).
   */
  levelAt(xid: string, lat: number, lon: number): number {
    const chunk = this.known.get(xid);
    if (!chunk) return 0;
    const at = nearestOnChunk(chunk, lon, lat);
    return deckLevelAt(chunk, at?.s ?? chunk.st[0]);
  }

  /** Where a deck's lon/lat/T.P. height is in the current frame (the decks' own transform). */
  place(): GeoToLocal {
    return {
      frame: this.frame,
      ellipsoidal: this.ellipsoidal,
      groundAt: this.groundAt,
      terrainAt: this.terrainAt,
    };
  }

  /**
   * The dead ends of the runs read so far whose end wall stands (expresswayEnds.ts deadEndPoints),
   * for the car that drives into one (main.ts puts it on a street). The points are worked out again
   * only when a tile came in.
   */
  deadEnds(): readonly DeadEnd[] {
    // Only the ends whose wall stands now (a built chunk closed it): the answer from the tiles alone
    // can read an end as dead before the tile of the run going on beyond it is in.
    const walled = new Set<string>();
    for (const b of this.built.values()) for (const end of b.walls) walled.add(`${b.chunk.run}:${end}`);
    return this.deadEndsRead().filter((d) => walled.has(`${d.run}:${d.end}`));
  }

  /** The dead ends as the tiles read so far give them (deadEndPoints), worked out again when a tile came in. */
  private deadEndsRead(): DeadEnd[] {
    const isStale = this.deadEndCache?.version !== this.tileVersion;
    if (isStale)
      this.deadEndCache = {
        version: this.tileVersion,
        ends: deadEndPoints(this.index.runs, (run) => this.index.chunksOf(run)),
      };
    return this.deadEndCache!.ends;
  }

  private deadEndCache: { version: number; ends: DeadEnd[] } | null = null;

  /** The entrances of the tiles read so far (for the 103・104 on the streets), by run. */
  entrances(): XwEntrance[] {
    return [...this.entranceByRun.values()].sort((a, b) => (a.run < b.run ? -1 : a.run > b.run ? 1 : 0));
  }

  /**
   * Call `fn` with the entrances now and again whenever a tile read adds some (v6: they come with
   * the tiles, not with meta.json at start-up). Why not once at start: the tiles of a far entrance
   * are read only when the car nears it.
   */
  onEntrances(fn: (entrances: XwEntrance[]) => void): void {
    this.entranceListeners.push(fn);
    fn(this.entrances());
  }

  /**
   * Call `fn` with every chunk read that cuts the ground (expresswayBore.ts cutsGround: tunnel and
   * cut, P9, and embankment, P2.7-6 PR 7b), those read already first. The name is P9's: the
   * listeners (terrain, buildings, streets, lamps) treat an embankment's hole as a cut's.
   */
  onBore(fn: (chunk: XwChunk) => void): void {
    this.boreListeners.push(fn);
    for (const c of this.known.values()) if (cutsGround(c)) fn(c);
  }

  /**
   * The tunnel a point is inside (under its roof, between its walls: lon/lat and the ellipsoidal
   * height), or null: the chunk and how far the point is along the road from the run's nearest
   * tunnel mouth (m). The environment shuts out the sky by it (main.ts). From the stations, not the
   * mesh: a chunk's geometry is in the frame it was built in.
   */
  tunnelAt(lat: number, lon: number, height: number): { chunk: string; depthM: number } | null {
    for (const b of this.built.values()) {
      const c = b.chunk;
      if (c.structure !== "tunnel") continue;
      const isFar = haversine(lon, lat, b.lon, b.lat) > 400;
      if (isFar) continue;
      const hit = tunnelPoint(c, lat, lon, height, this.ellipsoidal);
      if (hit === null) continue;
      let depthM = Infinity;
      for (const m of this.mouthsOf(c.run)) depthM = Math.min(depthM, Math.abs(hit - m));
      return { chunk: c.id, depthM };
    }
    return null;
  }

  /** The run distances of a run's tunnel mouths (from the chunks read), kept per run. */
  private mouthsOf(run: string): number[] {
    const cached = this.mouths.get(run);
    if (cached) return cached;
    const out: number[] = [];
    for (const k of this.known.values()) {
      if (k.run !== run) continue;
      for (const p of k.portals ?? []) {
        const isMouth = (p.from === "tunnel") !== (p.to === "tunnel");
        if (isMouth) out.push(p.s);
      }
    }
    this.mouths.set(run, out);
    return out;
  }

  /** How many chunks are drawn (for checks). */
  chunkCount(): number {
    return this.built.size;
  }

  /** How many chunks have a collider (for checks). */
  colliderCount(): number {
    let n = 0;
    for (const b of this.built.values()) if (b.body) n++;
    return n;
  }

  /** Whether the chunk has its collider: a car may be put on it, the graph may offer it. */
  isSolid(xid: string): boolean {
    return this.built.get(xid)?.body != null;
  }

  /**
   * Whether every deck within HOLD_RADIUS_M of a point has its collider (a car there may run).
   * Chunks of tiles not read yet do not hold anything: there is nothing to fall through yet.
   */
  isReadyNear(lat: number, lon: number, now = performance.now()): boolean {
    const waiting: string[] = [];
    for (const c of this.known.values()) {
      const isNear = distanceTo(c, lon, lat) < HOLD_RADIUS_M;
      const isWaiting = isNear && !this.isSolid(c.id) && !this.failed.has(c.id);
      if (isWaiting) waiting.push(c.id);
    }
    for (const id of this.heldSince.keys()) if (!waiting.includes(id)) this.heldSince.delete(id);
    if (waiting.length === 0) {
      this.holdExpired = false;
      return true;
    }
    for (const id of waiting) if (!this.heldSince.has(id)) this.heldSince.set(id, now);
    const heldMs = now - Math.min(...waiting.map((id) => this.heldSince.get(id)!));
    // Not forever (a refresh that never comes must not freeze the game): let go after HOLD_MAX_MS.
    const isExpired = heldMs > HOLD_MAX_MS;
    if (!isExpired) return false;
    if (!this.holdExpired) warn("expressway_hold_expired", { chunks: waiting, heldMs: Math.round(heldMs) });
    this.holdExpired = true;
    return true;
  }

  /**
   * Whether the decks around a point are complete: the last refresh that finished was there (a
   * warp lands only then, knowledge/road-redesign-plan.md 4.5). True when there is no data at all.
   */
  isSettledAt(lat: number, lon: number): boolean {
    // No data at all (meta.json missing or of another version): nothing to wait for. Not before the
    // first answer: right after update() the meta is still on its way.
    const isOff = this.hasNoData;
    if (isOff) return true;
    const s = this.settled;
    return s !== null && haversine(lon, lat, s.lon, s.lat) <= MOVE_BEFORE_UPDATE_M;
  }

  /**
   * The deck surface under (x, y, z) in the current frame: the highest deck collider hit by a ray
   * down from y, or null where there is none. For groundY(x, z, nearY) in main.ts.
   */
  surfaceBelow(x: number, y: number, z: number): number | null {
    const world = this.world;
    const hasColliders = world !== null && this.colliderHandles.size > 0;
    if (!hasColliders) return null;
    const hit = world.castRay(
      new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 }),
      60,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider) => this.colliderHandles.has(collider.handle),
    );
    return hit ? y - hit.timeOfImpact : null;
  }

  /**
   * The road-graph input for the chunks around a point (expresswayRoads.ts): every chunk of the
   * tiles there within GRAPH_RADIUS_M, frame-free. Null without data.
   */
  async roadInput(lat: number, lon: number): Promise<XwRoadInput | null> {
    const meta = await this.loadMeta();
    if (!meta) return null;
    const chunks = (await this.chunksAround(meta, lat, lon)).filter(
      (c) => distanceTo(c, lon, lat) <= GRAPH_RADIUS_M,
    );
    return expresswayRoadInput(chunks, [...this.runs.values()], this.ellipsoidal);
  }

  private loadMeta(): Promise<XwMeta | null> {
    this.meta ??= fetch(`${this.base}data/expressway/meta.json`)
      .then((r) => (r.ok ? (r.json() as Promise<XwMeta>) : null))
      .catch((error: unknown) => {
        warn("expressway_tile_failed", { key: "meta", error: String(error) });
        return null;
      })
      .then((meta) => {
        if (meta === null) {
          this.meta = null;
          this.hasNoData = true;
          return null;
        }
        // Another format (old tiles in a cache, a half-deployed build) would be read wrongly:
        // no decks, and not asked again (a version never changes under a running page).
        if (!isSupportedMeta(meta)) {
          warn("expressway_tile_failed", {
            key: "meta",
            error: `version ${String(meta.version)} ≠ ${XW_VERSION} or features ${JSON.stringify(meta.features ?? [])}`,
          });
          this.hasNoData = true;
          return null;
        }
        this.hasNoData = false;
        return meta;
      });
    return this.meta;
  }

  private loadTile(key: string): Promise<XwTile | null> {
    let p = this.tiles.get(key);
    if (!p) {
      p = fetch(`${this.base}data/expressway/${key}.json`)
        .then((r) => (r.ok ? (r.json() as Promise<XwTile>) : null))
        .then((tile) => {
          // Format 6 promises the runs in every tile: a tile without them (an older file in a
          // cache) would leave its chunks without ends, so it is a failed read.
          const isBroken = tile !== null && !Array.isArray(tile.runs);
          if (isBroken) throw new Error("tile without runs (format 6)");
          return tile;
        })
        .catch((error: unknown) => {
          warn("expressway_tile_failed", { key, error: String(error) });
          return null;
        })
        .then((tile) => {
          // A failure is not remembered: the next refresh asks again (a dropped connection is not
          // a missing tile; meta.json says which tiles exist).
          if (tile === null) this.tiles.delete(key);
          // Runs before chunks: the index answers roleOf from them as soon as a chunk is in.
          if (tile) this.addRuns(key, tile);
          const fresh: XwChunk[] = [];
          for (const c of tile?.chunks ?? []) {
            if (!this.known.has(c.id)) fresh.push(c);
            this.known.set(c.id, c);
            this.index.add(c);
            if (cutsGround(c)) for (const fn of this.boreListeners) fn(c);
          }
          this.mouths.clear();
          if (tile) this.tileVersion++;
          this.announceCuts(fresh);
          return tile;
        });
      this.tiles.set(key, p);
    }
    return p;
  }

  /**
   * A tile's run summaries and entrances into what is known. A run already known from another tile
   * keeps its first summary (a differing one is a broken build: warned, not used). The entrance
   * listeners hear of new entrances.
   */
  private addRuns(key: string, tile: XwTile): void {
    for (const r of tile.runs) {
      const known = this.runs.get(r.id);
      if (!known) {
        this.runs.set(r.id, r);
        continue;
      }
      const isSame = JSON.stringify(known) === JSON.stringify(r);
      if (!isSame) warn("expressway_tile_run_mismatch", { key, run: r.id });
    }
    let added = 0;
    for (const e of tile.entrances ?? []) {
      if (this.entranceByRun.has(e.run)) continue;
      this.entranceByRun.set(e.run, e);
      added++;
    }
    if (added === 0) return;
    const list = this.entrances();
    for (const fn of this.entranceListeners) fn(list);
  }

  /**
   * Called with the cut points (deckCuts.ts, ellipsoidal heights) of every chunk as its tile is
   * read: main.ts hands them to the buildings, which cut what stands into the decks (P4).
   */
  onCutPoints: ((points: DeckCutGeodetic[]) => void) | null = null;
  // Set it before the first update(): the tiles read before it is set are not announced again.

  private announceCuts(chunks: readonly XwChunk[]): void {
    const listener = this.onCutPoints;
    if (!listener || chunks.length === 0) return;
    // Isolated: this runs inside loadTile's promise, and a throw here would leave a rejected
    // promise in this.tiles, so the tile's decks would never be built.
    try {
      // Over a tunnel or cut (P9) nothing is cut down: the buildings above a tunnel stand on the
      // ground, and those in its holes are left out by groundCuts.ts (main.ts).
      const decks = chunks.filter((c) => c.structure === "viaduct" || c.structure === "embankment");
      const points = decks.flatMap((c) =>
        deckCutPoints(c).map((p) => ({
          lat: p.lat,
          lon: p.lon,
          h: this.ellipsoidal(p.lat, p.lon, p.soffitTp),
          top: this.ellipsoidal(p.lat, p.lon, p.roadTp),
        })),
      );
      listener(points);
    } catch (failure) {
      error("expressway_cuts_failed", { chunks: chunks.length, error: String(failure) });
    }
  }

  /** The listed tiles of the 3 × 3 around a point (z14, ~2 km: every deck near it is in one). */
  private tilesNear(meta: XwMeta, lat: number, lon: number): Promise<Array<XwTile | null>> {
    const listed = new Set(meta.tiles);
    const [cx, cy] = tileKey(lon, lat, Z).split("-").map(Number);
    const keys: string[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) keys.push(`${cx + dx}-${cy + dy}`);
    return Promise.all(keys.filter((k) => listed.has(k)).map((k) => this.loadTile(k)));
  }

  /**
   * The tiles round a chunk (scripts/expressway.ts files a chunk under its middle station, at most
   * 150 m from any part of it, so every chunk it shares a surface with is in one of them).
   */
  private async tilesAround(meta: XwMeta, c: XwChunk): Promise<boolean> {
    const mid = Math.floor(c.st.length / (2 * STATION_STRIDE)) * STATION_STRIDE;
    const tiles = await this.tilesNear(meta, c.st[mid + ST.lat], c.st[mid + ST.lon]);
    return tiles.every((t) => t !== null);
  }

  private async chunksAround(meta: XwMeta, lat: number, lon: number): Promise<XwChunk[]> {
    const tiles = await this.tilesNear(meta, lat, lon);
    // A chunk is in one tile only; by id all the same, so a repeat could never be built twice.
    const byId = new Map<string, XwChunk>();
    for (const c of tiles.flatMap((t) => t?.chunks ?? [])) if (!byId.has(c.id)) byId.set(c.id, c);
    return [...byId.values()];
  }

  private async refresh(lat: number, lon: number): Promise<void> {
    const started = performance.now();
    const meta = await this.loadMeta();
    if (!meta) return;
    const chunks = await this.chunksAround(meta, lat, lon);
    const wanted = chunks
      .map((c) => ({ c, d: distanceTo(c, lon, lat) }))
      .filter(({ c, d }) => d <= RENDER_RADIUS_M && !this.built.has(c.id) && !this.failed.has(c.id))
      .sort((a, b) => a.d - b.d);
    const work = new FrameWork();
    let bodyMsMax = 0;
    const yieldFrame = () => work.yield();
    const yieldIfSpent = async () => {
      const isSpent = work.spentMs() >= SLICE_BUDGET_MS;
      if (isSpent) await yieldFrame();
    };
    const addBodyMeasured = (b: Built) => {
      const t0 = performance.now();
      work.measure(() => this.addBody(b));
      bodyMsMax = Math.max(bodyMsMax, performance.now() - t0);
    };
    let dropped = 0;
    let builtCount = 0;
    let bodies = 0;
    let bodiesDropped = 0;
    for (const [id, b] of this.built) {
      const d = haversine(lon, lat, b.lon, b.lat);
      const isFar = d > DROP_RADIUS_M;
      const isOutOfReach = distanceTo(b.chunk, lon, lat) > COLLIDER_DROP_M;
      if (isOutOfReach && b.body) {
        this.removeBody(b);
        bodiesDropped++;
      }
      if (!isFar) continue;
      this.dispose(b);
      this.built.delete(id);
      dropped++;
    }
    const isSuperseded = () => this.centre?.lat !== lat || this.centre?.lon !== lon;
    // Colliders first for decks already drawn that the player now nears.
    for (const b of this.built.values()) {
      if (isSuperseded()) break;
      const isInReach = !b.body && distanceTo(b.chunk, lon, lat) <= COLLIDER_RADIUS_M;
      if (!isInReach) continue;
      await yieldIfSpent();
      addBodyMeasured(b);
      bodies++;
    }
    for (const { c, d } of wanted) {
      // The player has moved on and a newer refresh is queued: stop here, it builds what is near now.
      if (isSuperseded()) break;
      const frame = this.frame;
      const place = {
        frame,
        ellipsoidal: this.ellipsoidal,
        groundAt: this.groundAt,
        terrainAt: this.terrainAt,
      };
      // One chunk that fails (bad data, a bug) must not stop the others nor hold the car: it is
      // left out from then on, with one warning.
      try {
        // The decks it is made one with must be known first, or its slab would depend on which
        // tiles happened to be read (and its master's rails on whether it had been built).
        // A tile that failed to load may hold the deck it is one slab with: built now, its slab
        // would differ from the one built later. It waits for the next refresh (the tile is asked
        // again, loadTile forgets a failure).
        const hasNeighbours = await this.tilesAround(meta, c);
        if (!hasNeighbours) continue;
        const result = await work.run(deckArraySteps(c, place, this.bank, { index: this.index }));
        for (const x of result.skipped)
          log("expressway_merge_skipped", {
            chunk: c.id,
            with: x.with,
            reason: x.reason,
            s0: Math.round(x.s0 * 10) / 10,
            s1: Math.round(x.s1 * 10) / 10,
            maxDzM: Math.round(x.maxDzM * 1000) / 1000,
          });
        const bore = result.openings;
        const hasBoreNews =
          bore !== null && bore.opened.length + bore.noPartner.length + bore.sideMismatch.length > 0;
        if (hasBoreNews) {
          log("expressway_bore_opening", {
            chunk: c.id,
            opened: bore.opened.map((x) => ({
              with: x.with,
              side: x.side,
              s0: toDecimetre(x.s0),
              s1: toDecimetre(x.s1),
              tipM: toDecimetre(x.tipM),
            })),
            noPartner: bore.noPartner,
            sideMismatch: bore.sideMismatch.map((x) => ({
              with: x.with,
              side: x.side,
              s0: toDecimetre(x.s0),
              s1: toDecimetre(x.s1),
            })),
          });
        }
        for (const x of result.steps)
          log("expressway_nose_step_built", {
            chunk: c.id,
            with: x.with,
            s0: Math.round(x.s0 * 10) / 10,
            s1: Math.round(x.s1 * 10) / 10,
            maxDzM: Math.round(x.maxDzM * 1000) / 1000,
            minGapM: Math.round(x.minGapM * 1000) / 1000,
          });
        for (const x of result.endWalls)
          log("expressway_end_wall_built", {
            chunk: c.id,
            end: x.end,
            widthM: x.widthM,
            heightM: x.heightM,
            loweredM: x.loweredM,
            noneM: x.noneM,
            boxes: x.boxes.length,
            yieldedM: x.yieldedM,
            yieldTo: x.yieldTo,
            yieldPastDzM: x.yieldPastDzM,
            yieldFootDzM: x.yieldFootDzM,
          });
        for (const x of result.endSkips)
          log("expressway_end_wall_skipped", { chunk: c.id, end: x.end, reason: x.reason });
        for (const x of result.walls)
          log("expressway_divider_built", {
            chunk: c.id,
            with: x.with,
            s0: Math.round(x.s0 * 10) / 10,
            s1: Math.round(x.s1 * 10) / 10,
            minWidthM: Math.round(x.minWidthM * 1000) / 1000,
            maxDropM: Math.round(x.maxDropM * 1000) / 1000,
          });
        await yieldIfSpent();
        const built = work.measure(() => this.publish(c, result, frame));
        // Built in the frame of its start: carry it over if the origin moved meanwhile.
        const hasMoved = frame !== this.frame;
        if (hasMoved) built.mesh.applyMatrix4(this.frame.transformFrom(frame));
        this.built.set(c.id, built);
        builtCount++;
        const isInReach = d <= COLLIDER_RADIUS_M;
        if (isInReach) {
          await yieldIfSpent();
          addBodyMeasured(built);
          bodies++;
        }
      } catch (error) {
        this.failed.add(c.id);
        warn("expressway_chunk_failed", { chunk: c.id, error: String(error) });
      }
      // A new mesh's first draw costs the GPU too: give rendering its own frame.
      await yieldFrame();
    }
    if (!isSuperseded()) this.settled = { lat, lon };
    const hasChanged = builtCount > 0 || dropped > 0 || bodies > 0 || bodiesDropped > 0;
    if (!hasChanged) return;
    log("expressway_decks_built", {
      chunks: this.built.size,
      built: builtCount,
      dropped,
      colliders: this.colliderCount(),
      collidersBuilt: bodies,
      collidersDropped: bodiesDropped,
      cpuMs: Math.round(work.cpuMs * 10) / 10,
      maxSliceMs: Math.round(work.maxSliceMs * 10) / 10,
      sliceP50Ms: quantile([...work.slices, work.spentMs()], 0.5),
      sliceP90Ms: quantile([...work.slices, work.spentMs()], 0.9),
      bodyMsMax: Math.round(bodyMsMax * 10) / 10,
      durationMs: Math.round(performance.now() - started),
    });
  }

  private publish(
    chunk: XwChunk,
    result: {
      arrays: DeckArrays;
      collider: ColliderArrays;
      piers: PierBox[];
      lamps?: Float32Array;
      endWalls?: ReadonlyArray<{ end: "start" | "end" }>;
    },
    frame: LocalFrame,
  ): Built {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(result.arrays.position, 3));
    g.setAttribute("color", new Float32BufferAttribute(result.arrays.color, 3));
    g.setAttribute(
      "aDeck",
      new Float32BufferAttribute(deckSurfaceAttribute(result.arrays.position, result.arrays.color), 3),
    );
    g.computeVertexNormals();
    g.computeBoundingSphere();
    this.material ??= createDeckMaterial();
    const mesh = new Mesh(g, this.material);
    mesh.name = `expressway-${chunk.id}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // A tunnel's lamps: unlit, so they glow by day and by night alike; a child of the deck, so they
    // move with it on a change of origin.
    const hasLamps = (result.lamps?.length ?? 0) > 0;
    if (hasLamps) {
      const lg = new BufferGeometry();
      lg.setAttribute("position", new Float32BufferAttribute(result.lamps!, 3));
      lg.computeBoundingSphere();
      const lamps = new Mesh(lg, this.lampMaterial);
      lamps.name = `expressway-lamps-${chunk.id}`;
      mesh.add(lamps);
    }
    this.scene.add(mesh);
    const mid = Math.floor(chunk.st.length / (2 * STATION_STRIDE)) * STATION_STRIDE;
    return {
      chunk,
      mesh,
      lon: chunk.st[mid + 1],
      lat: chunk.st[mid + 2],
      frame,
      collider: result.collider,
      piers: result.piers,
      body: null,
      walls: (result.endWalls ?? []).map((w) => w.end),
    };
  }

  private addBody(b: Built): void {
    const world = this.world;
    if (!world || b.body) return;
    const isSameFrame = b.frame === this.frame;
    const toCurrent = isSameFrame
      ? null
      : { matrix: this.frame.transformFrom(b.frame), rotation: this.frame.rotationFrom(b.frame) };
    const { body, colliders } = createDeckBody(world, b.collider, b.piers, toCurrent);
    b.body = body;
    for (const c of colliders) this.colliderHandles.add(c.handle);
  }

  private removeBody(b: Built): void {
    const body = b.body;
    if (!body || !this.world) return;
    for (let i = 0; i < body.numColliders(); i++) this.colliderHandles.delete(body.collider(i).handle);
    this.world.removeRigidBody(body);
    b.body = null;
  }

  private dispose(b: Built): void {
    this.removeBody(b);
    retireObject(b.mesh);
    b.mesh.geometry.dispose();
    for (const child of b.mesh.children) if (child instanceof Mesh) child.geometry.dispose();
  }
}

/**
 * Run distance of a point inside a tunnel chunk (within its walls and under its roof), or null when
 * the point is outside it: projected onto the centre line between stations, the road's height there
 * the Hermite surface (profile.ts). Why not the nearest station: stations lie up to ~21 m apart in a
 * straight tunnel, and the shelter (main.ts) stepped from one to the next (8 → 45 % of the sun at
 * s = 563 m, review of P9).
 */
export function tunnelPoint(
  c: XwChunk,
  lat: number,
  lon: number,
  height: number,
  ellipsoidal: Ellipsoidal,
): number | null {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110574;
  const n = c.st.length / STATION_STRIDE;
  let best: { d: number; s: number } | null = null;
  for (let k = 0; k + 1 < n; k++) {
    const a = k * STATION_STRIDE;
    const b = a + STATION_STRIDE;
    const ax = (c.st[a + ST.lon] - lon) * kx;
    const ay = (c.st[a + ST.lat] - lat) * ky;
    const ex = (c.st[b + ST.lon] - c.st[a + ST.lon]) * kx;
    const ey = (c.st[b + ST.lat] - c.st[a + ST.lat]) * ky;
    const t = Math.min(1, Math.max(0, -(ax * ex + ay * ey) / (ex * ex + ey * ey || 1)));
    const d = Math.hypot(ax + ex * t, ay + ey * t);
    const isCloser = best === null || d < best.d;
    if (isCloser) best = { d, s: c.st[a + ST.s] + (c.st[b + ST.s] - c.st[a + ST.s]) * t };
  }
  const half = carriagewayWidth(c) / 2 + TUNNEL_WALKWAY.value.width;
  const isBetweenWalls = best !== null && best.d <= half;
  if (!isBetweenWalls) return null;
  const f = frameAt(c.st, best!.s);
  const road = ellipsoidal(f.lat, f.lon, f.z);
  const isUnderRoof = height > road - 1 && height < road + TUNNEL_INNER_HEIGHT_M;
  return isUnderRoof ? best!.s : null;
}

/** The q-quantile of slice lengths (ms, one decimal), 0 without any. */
function quantile(xs: number[], q: number): number {
  if (xs.length === 0) return 0;
  const sorted = xs.toSorted((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 10) / 10;
}

function stationIndexAt(chunk: XwChunk, s: number): number {
  const n = chunk.st.length / STATION_STRIDE;
  let i = 0;
  while (i < n - 2 && chunk.st[(i + 1) * STATION_STRIDE] < s) i++;
  return i;
}

/** Nearest distance from a point to a chunk's stations (every fourth, and the last), metres. */
export function distanceTo(c: XwChunk, lon: number, lat: number): number {
  let best = Infinity;
  for (let i = 0; i < c.st.length; i += STATION_STRIDE * 4)
    best = Math.min(best, haversine(lon, lat, c.st[i + 1], c.st[i + 2]));
  const last = c.st.length - STATION_STRIDE;
  return Math.min(best, haversine(lon, lat, c.st[last + 1], c.st[last + 2]));
}
