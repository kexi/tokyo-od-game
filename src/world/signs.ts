import { reanchorBody } from "../physics/reanchor";
import {
  Euler,
  type InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
  type Scene,
} from "../gpu";
import { RoadInstances } from "./roadInstances";
import { FrameWork } from "../game/frameWork";
import RAPIER from "@dimforge/rapier3d-compat";
import { GLTFLoader } from "../gpu/gltf";
import { PROP_GROUPS } from "../physics/groups";
import { SIGN, type AppliedRegulations, type LaneDirection } from "./regulations";
import gameTable from "../../assets/signs/game.json";
import { auxKey, type AuxPlate } from "../signs/auxPlates";
import {
  MEMBER_NODES,
  MEMBER_ROLES,
  resolveMount,
  withoutColumn,
  type MemberRole,
  type MountKind,
  type MountPlacement,
  type ResolvedMount,
} from "../signs/mount";
import { SIGNAL_SHARE_RADIUS, SIGN_KERB } from "../signs/mountAssumptions";
import { PLATES, plateBoxMm } from "../signs/plates";
import { auxDesignFor, designFor, type Design, type GameTable } from "../signs/game";
import { laneKey } from "../signs/lanes";
import { log, warn } from "../log";
import { leftOf, type RoadGraph, type Segment } from "./roads";
import { KerbLine } from "./kerbLine";
import type { Approach, SignalPole } from "./trafficControl";
import { type LookPart, postParts } from "./postLook";
import { sharedDraco } from "../render/draco";
import { FaceLayerPool } from "./signFaces";
import { attachFaceLayers, SignFaceMaterial } from "./signFaceMaterial";
import { BASE_GLOW } from "../signs/retroAssumptions";
import { clashesOf, collidersKey, hidesInBuilding, partOf, tagClashRole } from "./signClash/gather";
import { buildingProbe, deckSlabs } from "./signClash/probes";
import { DeckOverhead } from "./deckOverhead";
import { crosswalkMouthsOf } from "./crosswalkMouths";
import type { ClashPart, SignFamily } from "./signClash/rules";

// Sign artwork drawn by scripts/textures/sign_textures.py (道路標識、区画線及び道路標示に関する命令
// 別表第二); Vite bundles each PNG with a content hash.
const ARTWORK = import.meta.glob<string>("../../assets/signs/textures/*.png", {
  eager: true,
  // no-inline: Vite would otherwise put every PNG under assetsInlineLimit (4 KB) into the chunk as
  // a data URI, and the small 補助標識 faces (79 of them) would load with the game whether shown or not.
  query: "?url&no-inline",
  import: "default",
});
const artworkUrl = (name: string) => ARTWORK[`../../assets/signs/textures/${name}.png`];

// Plates are modelled at their real size (60 cm circles, 80 cm triangles); each is drawn at its
// definition's displayScale (Design.scale: 1.25× for 規制・指示, 1.3× for 警戒, inside 別表第二
// 備考一(二)) so they read at game camera distances. Where they hang: src/signs/mount.ts.

const GAME_TABLE = gameTable as GameTable;

/** Plate meshes are named in signs.glb (PlateCircle, PlateDiamond, PlateRect120x90 …). */
type Shape = string;

/**
 * The artwork and plate of a placed sign (exported for tests/signRegistry.test.ts). Which number
 * and face a type shows is declared on the sign definitions (src/signs/defs `game`) and comes in
 * as assets/signs/game.json. Why not import the definitions or catalog.json: their names, notes
 * and figures would all land in the bundle (review I9).
 */
export function design(type: number, value: number, lanes?: readonly LaneDirection[][]): Design | null {
  const d = designFor(GAME_TABLE, type, value, lanes);
  const isUnrenderedLanes = d === null && type === SIGN.laneArrows && lanes !== undefined;
  if (isUnrenderedLanes) reportUnrenderedLanes(lanes);
  return d;
}

const reportedLanes = new Set<string>();
const reportedAux = new Set<string>();

/** Logs a 補助標識 with no face drawn ahead of time, once per wording (it is placed on every rebuild). */
function reportUndrawnAux(plate: AuxPlate): void {
  const key = auxKey(plate);
  if (reportedAux.has(key)) return;
  reportedAux.add(key);
  warn("sign_aux_undrawn", { sign: plate.sign, lines: plate.lines });
}

/** Logs a lane pattern with no pre-rendered plate, once per pattern (it is placed on every rebuild). */
function reportUnrenderedLanes(lanes: readonly LaneDirection[][]): void {
  const key = laneKey(lanes);
  if (reportedLanes.has(key)) return;
  reportedLanes.add(key);
  warn("sign_lanes_unrendered", { lanes: key, count: lanes.length });
}

/** A plate of signs.glb. */
type Part = { face: BufferGeometry; back: BufferGeometry; backMaterial: Material };
/** The member roles drawn from signs.glb (src/signs/mount.ts MEMBER_NODES); the rest are guide_signs.glb's. */
const SIGN_ROLES = MEMBER_ROLES.filter((r) => MEMBER_NODES[r].glb === "signs");
type Kit = { plate: (shape: Shape) => Part | null; members: Partial<Record<MemberRole, LookPart>> };
let kit: Kit | null = null;

/** Loads signs.glb (plates and the unit members) once; TrafficSigns needs it to have resolved. */
export async function loadSignModels(): Promise<void> {
  const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
  const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/signs.glb`);
  const partsOf = (name: string): LookPart[] => {
    const o = gltf.scene.getObjectByName(name);
    if (!o) throw new Error(`signs.glb has no ${name}`);
    return postParts(o);
  };
  const part = (name: Shape): Part => {
    const parts = partsOf(name);
    const face = parts.find((p) => p.material.name === "SignFace");
    const back = parts.find((p) => p.material.name !== "SignFace");
    if (!face || !back) throw new Error(`signs.glb: ${name} lacks its face or back`);
    return { face: face.geometry, back: back.geometry, backMaterial: back.material };
  };
  const plates = new Map<Shape, Part | null>();
  kit = {
    // Any plate node in signs.glb, loaded on first use (a missing one draws nothing).
    plate: (shape) => {
      if (!plates.has(shape)) {
        try {
          plates.set(shape, part(shape));
        } catch {
          plates.set(shape, null);
        }
      }
      return plates.get(shape) ?? null;
    },
    members: Object.fromEntries(SIGN_ROLES.map((r) => [r, partsOf(MEMBER_NODES[r].node)[0]])),
  };
}

/**
 * The plates' faces: two FaceLayerPools (signFaces.ts) under one SignFaceMaterial. The artwork
 * (512–1024 px PNGs) is resampled into 256 px layers, and into 512 px layers for the 90 cm boards
 * (327 series, drawn at 1024 px): at 10 m a 75 cm plate is ~110 px high on a 720 px screen.
 * 104 + 17 layers (layer 0 of each is the stand-in) are 36.4 + 23.8 MB with mipmaps; with the
 * 案内標識's 28.8 MB, 89.0 MB of faces,
 * inside the design's 96 MB. A rebuild at 丸の内 wanted 37 plates and 16 boards (the 327の7 lane
 * patterns: 8 layers were short).
 * Why 256 and not the PNGs' 512: 128 layers of 512 would be 179 MB alone.
 */
/** Time a building check (update) may spend on X3・X4 before leaving the rest to the next one (ms). */
const BUILDING_BUDGET_MS = 3;
/** How soon a building check that ran out of budget is taken up again (ms; the round is 2 s). */
const CATCH_UP_MS = 250;
const SMALL_LAYERS = 104;
const LARGE_LAYERS = 17;
/** A plate this wide or high (mm) takes a large layer: the 90 cm boards. */
const LARGE_PLATE_MM = 900;
/** Faces uploaded per frame, per pool (the decodes run off the main thread). */
const UPLOADS_PER_FRAME = 2;

type Faces = { small: FaceLayerPool; large: FaceLayerPool; material: SignFaceMaterial };
let signFaces: Faces | null = null;
/** Made on first use: the pools need the renderer (bound by main.ts); tests never build faces. */
function faces(): Faces {
  if (signFaces) return signFaces;
  const transparent: [number, number, number, number] = [0, 0, 0, 0];
  const small = new FaceLayerPool({
    name: "plates",
    size: 256,
    layers: SMALL_LAYERS,
    anisotropy: 4,
    standIn: transparent,
  });
  const large = new FaceLayerPool({
    name: "boards",
    size: 512,
    layers: LARGE_LAYERS,
    anisotropy: 4,
    standIn: transparent,
  });
  const material = new SignFaceMaterial({
    small: small.texture,
    large: { texture: large.texture, base: SMALL_LAYERS },
    baseGlow: BASE_GLOW.value.plates,
    alphaTest: 0.5,
  });
  signFaces = { small, large, material };
  return signFaces;
}

const isLargePlate = (shape: Shape): boolean => {
  const plate = PLATES[shape as keyof typeof PLATES] as (typeof PLATES)[keyof typeof PLATES] | undefined;
  return plate !== undefined && Math.max(...plateBoxMm(plate)) >= LARGE_PLATE_MM;
};

/** The face geometry of each plate shape (its mesh's `faceLayer` is attachFaceLayers'). */
const faceGeometries = new Map<Shape, BufferGeometry>();
function faceGeometry(shape: Shape, face: BufferGeometry): BufferGeometry {
  let g = faceGeometries.get(shape);
  if (g) return g;
  // A clone: the attribute is this shape's alone, the glb's geometry stays as loaded.
  g = face.clone();
  faceGeometries.set(shape, g);
  return g;
}

/**
 * The face mesh of one plate shape: the artwork each instance shows, the item it draws (its post's
 * foot ranks the artwork by distance; a hidden column's faces do not count) and its pool.
 */
type FaceMesh = { mesh: InstancedMesh; files: string[]; items: Item[]; large: boolean };

/**
 * One column of a post as it stands: the instances drawing it and its colliders (to hide them
 * together), and where its feet stand (world, y = 0) for the building test.
 */
type ColumnState = {
  refs: Array<[InstancedMesh, number]>;
  colliders: RAPIER.Collider[];
  feet: Vector3[];
  hidden: boolean;
  /**
   * The building colliders (collidersKey) its parts were last found clear of: not looked at again
   * until they change. Null: not looked at yet.
   */
  buildingKey: string | null;
};
type Post = PostMount & {
  /** The plates as gathered (for debugPlates), before the mount split them into faces. */
  plates: Design[];
  auxOf: AuxPlate[][];
  /** By MountFace.column: a double post's columns are hidden one by one. */
  columns: ColumnState[];
  /** Every column hidden (inside buildings). */
  hidden: boolean;
};
/** One instance, the post it belongs to and the column it is drawn in (to hide it with that column). */
type Item = { post: Post; column: number; matrix: Matrix4 };

/**
 * A post as the review hooks read it (src/debug/privateViews.ts, through TrafficSigns.debugPlates):
 * where it stands, the plates gathered on it with their 補助標識, whether it is hidden, its mount
 * and the centre height of each plate above the ground (null: left off).
 */
export type PostDebug = {
  pos: Vector3;
  travel: Vector3;
  plates: Design[];
  auxOf: AuxPlate[][];
  hidden: boolean;
  kind: MountKind;
  plateHeights: Array<number | null>;
};

/**
 * The mount's frame in the world: origin at the foot on the ground, +x across toward the
 * carriageway (right of travel), +z toward the oncoming traffic (−travel). A turn about +Y by the
 * facing's yaw maps local +z onto the facing and local +x onto the right of travel, so the frame
 * is a plain rotation (no mirror).
 */
function mountFrame(post: Pick<PostMount, "pos" | "travel">, ground: number): Matrix4 {
  const facing = post.travel.clone().negate();
  const yaw = Math.atan2(facing.x, facing.z);
  return new Matrix4().compose(
    new Vector3(post.pos.x, ground, post.pos.z),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw),
    new Vector3(1, 1, 1),
  );
}

/**
 * A post with its mount resolved: `pos` is the foot of the mount's frame (the post, or the signal
 * pole it shares), the faces look at traffic travelling along `travel`, and `designs` gives the
 * artwork of each of `mount.faces` (same index).
 */
export type PostMount = {
  pos: Vector3;
  travel: Vector3;
  mount: ResolvedMount;
  designs: Design[];
  /**
   * A post on an expressway deck (G6): the height its frame stands at (the deck's road surface,
   * local y) instead of the ground under it, and the side it is on (−1: the right 壁高欄, the
   * mount's +x then points left of travel, toward the carriageway).
   */
  deck?: { baseY: number; side: 1 | -1 };
};

/** Size of a face as drawn, m: the plate's texture box (plates.ts) at the design's scale. */
function drawnSize(d: Design): { width: number; height: number } {
  const plate = PLATES[d.shape as keyof typeof PLATES] as (typeof PLATES)[keyof typeof PLATES] | undefined;
  const [w, h] = plate ? plateBoxMm(plate) : [0, 0];
  return { width: (w / 1000) * d.scale, height: (h / 1000) * d.scale };
}
/** A 326-A drawn back to back, parallel to the street. */
const isParallel = (d: Design) => d.parallel && d.back !== undefined;

/**
 * Resolves one gathered post: on the signal pole it is given when its plates fit there (one
 * column under the arm), otherwise on its own post or two (src/signs/mount.ts). The plates hang
 * over the pavement (site "pavement": every game sign stands SIGN_KERB behind the kerb). A
 * 補助標識 with no face drawn ahead of time is left off with a warning, the plate above standing.
 * `isInRoad` (a point of the mount's frame, world) drops a column whose feet would stand in a
 * carriageway (the second column stands further from the kerb, maybe across a narrow pavement).
 */
export function mountPost(
  plan: PostPlan,
  pole: SignalPole | null = null,
  isInRoad: (p: Vector3) => boolean = () => false,
): PostMount {
  const auxOf = plan.plates.map((d, level) =>
    (plan.auxOf[level] ?? []).flatMap((plate) => {
      const aux = auxDesignFor(GAME_TABLE, plate, d.scale);
      if (aux) return [aux];
      reportUndrawnAux(plate);
      return [];
    }),
  );
  const plates = plan.plates.map((d, level) => ({
    ...drawnSize(d),
    parallel: isParallel(d),
    twoSided: d.bothFaces === true || isParallel(d),
    kerbSide: d.kerbSide === true,
    aux: auxOf[level].map(drawnSize),
  }));
  const designsOf = (m: ResolvedMount) =>
    m.faces.map((f) => (f.aux === null ? plan.plates[f.plate] : auxOf[f.plate][f.aux]));
  if (pole) {
    const shared = resolveMount({
      kind: "signal-share",
      site: "pavement",
      kerbM: pole.kerbM,
      armY: pole.armY,
      minBottomM: pole.minBottomM,
      plates,
    });
    const isFit = shared.dropped === 0;
    if (isFit)
      return { pos: pole.pos.clone(), travel: plan.travel, mount: shared, designs: designsOf(shared) };
  }
  const placement: MountPlacement = { kind: "single-post", site: "pavement", kerbM: SIGN_KERB.value, plates };
  let mount = resolveMount(placement);
  const frame = mountFrame(plan, 0);
  const columns = new Set(mount.feet.map((f) => f.column));
  for (const column of columns) {
    const isBlocked = mount.feet.some(
      (f) => f.column === column && isInRoad(new Vector3(f.x, 0, f.z).applyMatrix4(frame)),
    );
    if (isBlocked) mount = withoutColumn(mount, column);
  }
  return { pos: plan.pos, travel: plan.travel, mount, designs: designsOf(mount) };
}

/**
 * The signal pole each post shares, if any: within SIGNAL_SHARE_RADIUS, heads facing the same
 * traffic, one post per pole, the nearest pairs first (so a nearer post wins a pole over one
 * gathered earlier). Plates whose place means something (game.fixedPlace: 一時停止, 横断歩道) never
 * move to a pole.
 */
export function sharedPoles(
  plans: readonly PostPlan[],
  poles: readonly SignalPole[],
): Array<SignalPole | null> {
  const pairs: Array<{ plan: number; pole: SignalPole; d: number }> = [];
  for (const [i, plan] of plans.entries()) {
    const isMovable = plan.plates.every((d) => d.fixedPlace !== true);
    if (!isMovable) continue;
    for (const pole of poles) {
      const d = Math.hypot(pole.pos.x - plan.pos.x, pole.pos.z - plan.pos.z);
      const isCandidate = d < SIGNAL_SHARE_RADIUS.value && pole.travel.dot(plan.travel) > 0.9;
      if (isCandidate) pairs.push({ plan: i, pole, d });
    }
  }
  const out: Array<SignalPole | null> = plans.map(() => null);
  const taken = new Set<SignalPole>();
  for (const pair of pairs.toSorted((a, b) => a.d - b.d)) {
    const isFree = out[pair.plan] === null && !taken.has(pair.pole);
    if (!isFree) continue;
    out[pair.plan] = pair.pole;
    taken.add(pair.pole);
  }
  return out;
}

/** The plates for one traffic stream at one spot, before their mount is resolved (top to bottom). */
export type PostPlan = {
  pos: Vector3;
  travel: Vector3;
  plates: Design[];
  /** The 補助標識 of each plate (same index), hung right under it. */
  auxOf: AuxPlate[][];
};

/**
 * How far round a post's spot is kept out of a crosswalk's mouth (m): the 60 cm plate's half width
 * over the post, so neither the post nor the plate's edge stands where walkers step off.
 */
const POST_FOOT_M = 0.35;

/**
 * The nearest a sign post stands to the kerb drawn on a narrow 歩道 (m): the 60 cm plate's half
 * width plus the 25 cm its face keeps from the carriageway's edge (SIGN_KERB's reason).
 */
const POST_KERB_LEAST = 0.55;

/** The nearest two sign posts stand to each other (m): a 60 cm plate's width. */
const POST_APART_M = 0.6;

/**
 * Gathers the plates of the placed signs into posts: 一時停止 first (the top plate where it shares
 * a post), then the regulation signs, then 横断歩道 at both kerb ends of crossings without signals.
 * Plates for the same traffic within 2 m share a post, three at most. One step per sign, so the
 * rebuild can spread it over frames.
 */
export function* gatherPostSteps(
  graph: RoadGraph,
  regs: AppliedRegulations,
  approaches: Approach[],
  posts: PostPlan[],
  kerb: KerbLine = KerbLine.none,
  poles: readonly SignalPole[] = [],
): Generator<void> {
  const mouths = crosswalkMouthsOf(graph, regs.crossings, kerb);
  /**
   * `at` placed SIGN_KERB behind the 幅員's edge of `seg` at `s`: SIGN_KERB behind the kerb drawn, on
   * a narrow 歩道 down to POST_KERB_LEAST.
   */
  const atKerb = (at: Vector3, seg: Segment, s: number) => {
    const moved = kerb.moveFoot(graph, seg, s, at, SIGN_KERB.value, POST_KERB_LEAST);
    return moved !== at && kerb.inRoad(graph, moved, 0.3) ? at : moved;
  };
  // Posts by POST_APART_M cell, so a new one is checked against its neighbours only (a scan over
  // every post cost ~27 ms more at 丸の内).
  const cells = new Map<string, PostPlan[]>();
  const file = (post: PostPlan) => {
    const key = `${Math.floor(post.pos.x / POST_APART_M)},${Math.floor(post.pos.z / POST_APART_M)}`;
    const cell = cells.get(key);
    if (cell) cell.push(post);
    else cells.set(key, [post]);
  };
  for (const post of posts) file(post);
  const isCrowded = (p: Vector3) => {
    const i = Math.floor(p.x / POST_APART_M);
    const j = Math.floor(p.z / POST_APART_M);
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++)
        for (const q of cells.get(`${i + di},${j + dj}`) ?? [])
          if (Math.hypot(q.pos.x - p.x, q.pos.z - p.z) < POST_APART_M) return true;
    return false;
  };
  /**
   * A new post `pos` kept POST_APART_M from every other: plates facing the other way (the far
   * side's traffic, a one-way exit) would otherwise stand on nearly the same spot once both were
   * moved to the kerb drawn (#320: 11 such pairs, most within 5 cm). Stepped along the street, to
   * a spot that is neither in a crosswalk's mouth nor in a carriageway; else left where it is.
   */
  const apart = (pos: Vector3, travel: Vector3): Vector3 => {
    if (!isCrowded(pos)) return pos;
    const along = travel.clone().setY(0).normalize();
    const steps = [1, -1, 2, -2].map((k) => pos.clone().addScaledVector(along, k * POST_APART_M));
    const free = steps.find(
      (p) => !isCrowded(p) && mouths.isClear(p.x, p.z, POST_FOOT_M) && !kerb.inRoad(graph, p, 0.3),
    );
    return free ?? pos;
  };
  const add = (at: Vector3, travel: Vector3, d: Design | null, aux: AuxPlate[] = []) => {
    if (!d) return;
    // Not in a crosswalk's mouth (横断歩道の渡り口, where walkers step off): along the street to
    // just past it, before the crosswalk for the traffic the plate faces when it is in the middle.
    // Never in another road's carriageway (junctions, the far side of a narrow crossing): then the
    // mouth's other side (7 of 15 posts moved off the 誘導用ブロック at 丸の内 were lost so, #316).
    const prefer = { x: -travel.x, z: -travel.z };
    const spots = [false, true].map((away) => mouths.stepOut(at.x, at.z, POST_FOOT_M, prefer, 0.05, away));
    const out = spots.find((o) => o !== null && !kerb.inRoad(graph, at.clone().set(o.x, at.y, o.z), 0.3));
    if (!out) return;
    const pos = at.clone().set(out.x, at.y, out.z);
    // Several plates for the same traffic at (nearly) the same spot share one post.
    const post = posts.find((p) => p.pos.distanceTo(pos) < 2 && p.travel.dot(travel) > 0.7);
    if (!post) {
      const placed: PostPlan = { pos: apart(pos, travel), travel, plates: [d], auxOf: [aux] };
      posts.push(placed);
      file(placed);
      return;
    }
    const isNewPlate = !post.plates.some((x) => x.file === d.file) && post.plates.length < 3;
    if (!isNewPlate) return;
    post.plates.push(d);
    post.auxOf.push(aux);
  };
  const kerbM = SIGN_KERB.value;
  for (const ap of approaches) {
    yield;
    if (ap.kind !== "stop") continue;
    const mid = ap.a.clone().add(ap.b).multiplyScalar(0.5);
    const s = graph.nearestOn(ap.seg, mid).s;
    const foot = mid.add(leftOf(ap.travel, ap.seg.line.width / 2 + kerbM));
    add(atKerb(foot, ap.seg, s), ap.travel, design(SIGN.stop, 0));
  }
  for (const s of regs.signs) {
    add(atKerb(s.pos, s.seg, s.s), s.travel, design(s.type, s.value, s.lanes), s.aux);
    yield;
  }
  const signalStops = approaches.filter((a) => a.kind === "signal");
  for (const c of regs.crossings) {
    yield;
    const isSignalled = signalStops.some(
      (a) => a.a.clone().add(a.b).multiplyScalar(0.5).distanceTo(c.pos) < 30,
    );
    if (isSignalled) continue;
    // One post at each kerb end of the crossing, facing the traffic that keeps to that side.
    const seg = c.seg;
    const { dir: along } = graph.sample(seg, c.s);
    for (const side of [1, -1]) {
      const travel = along.clone().multiplyScalar(seg.oneway === 0 ? side : seg.oneway);
      const offset = leftOf(along, side * (seg.line.width / 2 + kerbM));
      add(atKerb(c.pos.clone().add(offset), seg, c.s), travel, design(SIGN.crosswalk, 0));
    }
  }
  if (kerb === KerbLine.none) return;
  // Resolve after grouping, so moving a post to a nearby island cannot split a stack of signs.
  for (const post of posts) {
    yield;
    // A movable sign may already shift by SIGNAL_SHARE_RADIUS to use a signal pole.
    const fixed = post.plates.some((d) => d.fixedPlace);
    const paved = kerb.nearbyPaving(
      graph,
      post.pos,
      POST_KERB_LEAST,
      (p) => {
        // Keep a stop or crosswalk plate by its line, within the same two steps as apart().
        const along = (p.x - post.pos.x) * post.travel.x + (p.z - post.pos.z) * post.travel.z;
        const tooFar = fixed && Math.abs(along) > 2 * POST_APART_M;
        if (tooFar) return false;
        const free = mouths.isClear(p.x, p.z, POST_FOOT_M) && !isCrowded(p);
        return free && poles.every(({ pos }) => Math.hypot(p.x - pos.x, p.z - pos.z) >= POST_APART_M);
      },
      fixed ? undefined : SIGNAL_SHARE_RADIUS.value,
    );
    if (!paved) continue;
    post.pos = paved;
    file(post);
  }
}

/** gatherPostSteps all at once (tests). */
export function gatherPosts(
  graph: RoadGraph,
  regs: AppliedRegulations,
  approaches: Approach[],
  kerb: KerbLine = KerbLine.none,
  poles: readonly SignalPole[] = [],
): PostPlan[] {
  const posts: PostPlan[] = [];
  for (const _ of gatherPostSteps(graph, regs, approaches, posts, kerb, poles)) {
    /* run to the end */
  }
  return posts;
}

/** Columns hidden inside buildings since the last rebuild, by what they belonged to. */
type HiddenCounts = { single: number; doubleFirst: number; doubleSecond: number; doubleWhole: number };

/**
 * Once a frame (main.ts): the plate pools' decodes started and a few faces uploaded, for every
 * TrafficSigns at once. Nothing before the pools exist (the first instance with faces makes them).
 */
export function pumpSignFaces(): void {
  if (!signFaces) return;
  const { small, large } = signFaces;
  small.start();
  large.start();
  small.pump(UPLOADS_PER_FRAME);
  large.pump(UPLOADS_PER_FRAME);
}

type PlateWant = Map<string, { source: { url: string }; priority: number }>;
/**
 * Each TrafficSigns instance's wanted artworks (the streets' and the expressway decks'): the plate
 * pools are shared, so each asks for its own and the pools get the union (an artwork both want
 * takes the nearer priority). Why not a pool per instance: the layers are the memory budget.
 */
const plateWants = new Map<TrafficSigns, { small: PlateWant; large: PlateWant }>();
function mergedPlateWants(): { small: PlateWant; large: PlateWant } {
  const small: PlateWant = new Map();
  const large: PlateWant = new Map();
  for (const w of plateWants.values()) {
    for (const [target, from] of [
      [small, w.small],
      [large, w.large],
    ] as const)
      for (const [file, want] of from) {
        const known = target.get(file);
        if (!known || want.priority < known.priority) target.set(file, want);
      }
  }
  return { small, large };
}

/**
 * 道路標識 posts where JARTIC puts them (sections' starts and repeats, junction approaches,
 * one-way exits, 一時停止), plus 横断歩道 signs at crossings without signals. Plates, posts and
 * brackets come from scripts/blender/signs.py; artwork from scripts/textures/sign_textures.py.
 */
export class TrafficSigns {
  private meshes: InstancedMesh[] = [];
  private readonly instances = new RoadInstances();

  private posts: Post[] = [];
  private body: RAPIER.RigidBody | null = null;
  /** The old posts' collider while a rebuild that keeps them drawn puts up the new ones. */
  private leavingBody: RAPIER.RigidBody | null = null;
  private lastCheck = 0;
  /** The last building check ran out of its budget with columns left to judge. */
  private isBehind = false;
  /** The graph the decks' plates were last judged on (judgeDeckPosts). */
  private deckJudgedOn: RoadGraph | null = null;
  private hiddenCounts: HiddenCounts = { single: 0, doubleFirst: 0, doubleSecond: 0, doubleWhole: 0 };
  private readonly reportedRoles = new Set<MemberRole>();
  private faceMeshes: FaceMesh[] = [];
  /** The pools' versions the face layers were last written for. */
  private layerVersions: [number, number] = [-1, -1];
  private lastFocus: Vector3 | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly groundAt: (x: number, z: number) => number | null,
    private readonly world: RAPIER.World,
    private readonly isOpen: (x: number, z: number, groundY: number) => boolean,
    /** Whose plates these are: the street's, or the decks' (standDeckPosts), which X1・X2 leave alone. */
    private readonly family: "plate" | "deck" = "plate",
    /** The building tiles' colliders standing now (Buildings.tileColliders), for X3・X4. */
    private readonly buildingColliders: () => readonly RAPIER.Collider[] = () => [],
    /** The road graph now (the decks' plates are judged against its decks: judgeDeckPosts). */
    private readonly graphNow: () => RoadGraph | null = () => null,
  ) {}

  /**
   * `poles` are the 車両用 signal poles standing now (TrafficControl.signalPoles, built first):
   * posts near one hang their plates on it.
   */
  rebuild(
    graph: RoadGraph | null,
    regs: AppliedRegulations | null,
    approaches: Approach[],
    poles: readonly SignalPole[] = [],
  ): void {
    for (const _ of this.rebuildSteps(graph, regs, approaches, poles)) {
      /* synchronous compatibility path */
    }
  }

  /** `kerb`: the kerb drawn, the posts stand SIGN_KERB behind (kerbLine.ts). */
  rebuildAsync(
    graph: RoadGraph,
    regs: AppliedRegulations | null,
    approaches: Approach[],
    poles: readonly SignalPole[],
    work: FrameWork,
    kerb: KerbLine = KerbLine.none,
    isKeepingDrawn = false,
  ): Promise<void> {
    return work.run(this.rebuildSteps(graph, regs, approaches, poles, kerb, isKeepingDrawn));
  }

  private *rebuildSteps(
    graph: RoadGraph | null,
    regs: AppliedRegulations | null,
    approaches: Approach[],
    poles: readonly SignalPole[],
    kerb: KerbLine = KerbLine.none,
    isKeepingDrawn = false,
  ): Generator<void | boolean> {
    this.clear(true, isKeepingDrawn);
    if (!graph || !regs || !kit) {
      this.endBuild();
      return;
    }
    const plans: PostPlan[] = [];
    yield* gatherPostSteps(graph, regs, approaches, plans, kerb, poles);
    const shared = sharedPoles(plans, poles);
    const isInRoad = (p: Vector3) => kerb.inRoad(graph, p, 0.3);
    const posts: Post[] = [];
    for (const [i, plan] of plans.entries()) {
      const mounted = mountPost(plan, shared[i], isInRoad);
      const count = Math.max(1, ...mounted.mount.feet.map((f) => f.column + 1));
      const columns = Array.from({ length: count }, () => ({
        refs: [],
        colliders: [],
        feet: [],
        hidden: false,
        buildingKey: null,
      }));
      posts.push({ ...mounted, plates: plan.plates, auxOf: plan.auxOf, columns, hidden: false });
      const checkpoint = i % 64 === 0;
      if (checkpoint) yield;
    }
    yield* this.build(posts, kit);
    yield* this.hideIntoDecks(graph);
    this.endBuild();
  }

  count(): number {
    return this.meshes.reduce((n, m) => n + m.count, 0);
  }

  /** Feet of the posts standing now (the 案内標識 keep clear of them). */
  postPositions(): Vector3[] {
    return this.posts.filter((p) => !p.hidden).map((p) => p.pos.clone());
  }

  /** The posts standing now, read-only, for the review hooks (src/debug/viewHooks.ts). */
  debugPlates(): PostDebug[] {
    return this.posts.map((p) => ({
      pos: p.pos.clone(),
      travel: p.travel.clone(),
      plates: p.plates,
      auxOf: p.auxOf,
      hidden: p.hidden,
      kind: p.mount.kind,
      plateHeights: p.plates.map(
        (_, level) => p.mount.faces.find((f) => f.plate === level && f.aux === null)?.y ?? null,
      ),
    }));
  }

  /**
   * The parts standing now as the sign clash rules' boxes (src/world/signClash): each post's
   * columns not hidden, the post's index as the sign's name. `family` says whose plates these are
   * (the street's, or the decks' 323・325 through ExpresswaySigns).
   */
  debugClashParts(family: SignFamily): ClashPart[] {
    const out: ClashPart[] = [];
    for (const [n, post] of this.posts.entries())
      for (const column of post.columns) {
        if (column.hidden) continue;
        for (const [mesh, i] of column.refs) {
          const part = partOf(mesh, i, family, String(n));
          if (part) out.push(post.deck ? { ...part, standsOn: post.deck.baseY } : part);
        }
      }
    return out;
  }

  reanchor(matrix: Matrix4, rotation: Quaternion): void {
    this.instances.reanchor(matrix);
    // The focus the faces were last ranked from moves with the frame (the next rank reads it).
    this.lastFocus?.applyMatrix4(matrix);
    for (const post of this.posts) {
      post.pos.applyMatrix4(matrix);
      post.travel.applyQuaternion(rotation);
      for (const c of post.columns) for (const foot of c.feet) foot.applyMatrix4(matrix).setY(0);
    }
    if (this.body) reanchorBody(this.body, matrix, rotation);
  }

  /** `isKeepingDrawn`: the old posts stay drawn and solid until the new ones are up (endBuild). */
  clear(reuse = false, isKeepingDrawn = false): void {
    if (reuse) this.instances.begin(!isKeepingDrawn);
    else this.instances.clear();
    if (!isKeepingDrawn) for (const m of this.meshes) this.scene.remove(m);
    this.meshes = [];
    if (!isKeepingDrawn) this.dropLeavingBody();
    const isLeaving = isKeepingDrawn && this.leavingBody === null;
    if (this.body && isLeaving) this.leavingBody = this.body;
    else if (this.body) this.world.removeRigidBody(this.body);
    this.body = null;
    this.posts = [];
    // Kept drawn, their artworks stay wanted until build() names the new faces.
    if (!isKeepingDrawn) this.faceMeshes = [];
    this.hiddenCounts = { single: 0, doubleFirst: 0, doubleSecond: 0, doubleWhole: 0 };
  }

  /** A build is up: what was kept drawn and not taken again goes (retired by the pool). */
  private endBuild(): void {
    this.instances.end();
    this.dropLeavingBody();
  }

  private dropLeavingBody(): void {
    if (this.leavingBody) this.world.removeRigidBody(this.leavingBody);
    this.leavingBody = null;
  }

  /**
   * Building tiles stream in after the signs are placed, so posts near the player are re-tested
   * now and then; a column whose foot stands inside a building (the road is narrower than its GSI
   * 幅員) is hidden and loses its colliders, the other column of a double post still standing.
   * A post on a signal pole has no feet of its own and is not tested (the pole stays either way).
   *
   * Why per column and not the whole post: the second column stands 0.85–1.65 m further from the
   * kerb, and hiding the post with it took the first column (often 一時停止) away too (review W1).
   */
  update(focus: Vector3, now: number): void {
    this.pumpFaces();
    if (this.family === "deck") this.judgeDeckPosts();
    // Columns left unjudged by the last check's budget are taken up sooner than the 2 s round.
    const wait = this.isBehind ? CATCH_UP_MS : 2000;
    if (now - this.lastCheck < wait) return;
    this.lastCheck = now;
    this.lastFocus = focus.clone();
    this.wantFaces(focus);
    this.isBehind = false;
    const colliders = this.buildingColliders();
    const key = collidersKey(colliders);
    let probe: ((x: number, y: number, z: number) => boolean) | null = null;
    const started = performance.now();
    let changed = false;
    let clashing = 0;
    // Nearest first: the budget goes to what the player sees first.
    const near = this.posts
      .filter((post) => !post.hidden && post.pos.distanceTo(focus) <= 200)
      .toSorted((a, b) => a.pos.distanceTo(focus) - b.pos.distanceTo(focus));
    for (const post of near) {
      for (const [k, column] of post.columns.entries()) {
        if (column.hidden) continue;
        const isFootInside = column.feet.some((p) => {
          const ground = this.groundAt(p.x, p.z);
          return ground !== null && !this.isOpen(p.x, p.z, ground);
        });
        // X3・X4 (src/world/signClash): a plate in a wall, a post in a tower taller than the foot
        // test's ray, a plate on a signal pole (no feet of its own). A few ms each check at most;
        // the columns left over are looked at in the next one.
        const isUnjudged = !isFootInside && colliders.length > 0 && column.buildingKey !== key;
        const isToJudge = isUnjudged && performance.now() - started < BUILDING_BUDGET_MS;
        if (isUnjudged && !isToJudge) this.isBehind = true;
        let isClashing = false;
        if (isToJudge) {
          probe ??= buildingProbe(this.world, colliders);
          const clashes = clashesOf(column.refs, this.family, { isInBuilding: probe }, post.deck?.baseY);
          isClashing = hidesInBuilding(clashes);
          column.buildingKey = key;
        }
        if (!isFootInside && !isClashing) continue;
        this.hideColumn(post, k);
        changed = true;
        if (isClashing) clashing++;
        else this.countHidden(post, k);
      }
    }
    if (clashing > 0) log("sign_clashes_hidden", { family: this.family, deck: 0, building: clashing });
    if (changed) log("sign_columns_hidden", { ...this.hiddenCounts, posts: this.posts.length });
  }

  /**
   * The decks' plates (family "deck"): X1・X2 against the graph's other decks, once for each graph
   * (the plates stand with the expressway's tiles, the graph comes with the roads: either may be
   * first). A few posts: done at once.
   */
  private judgeDeckPosts(): void {
    const graph = this.graphNow();
    const isJudged = graph === null || graph === this.deckJudgedOn || this.posts.length === 0;
    if (isJudged) return;
    this.deckJudgedOn = graph;
    for (const _ of this.hideIntoDecks(graph)) {
      /* at once */
    }
  }

  /** Hides a column's instances and takes its colliders away; the post is hidden with its last column. */
  private hideColumn(post: Post, k: number): void {
    const column = post.columns[k];
    column.hidden = true;
    const hide = new Matrix4().makeScale(0, 0, 0);
    for (const [mesh, i] of column.refs) {
      mesh.setMatrixAt(i, hide);
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (const c of column.colliders) this.world.removeCollider(c, false);
    column.colliders = [];
    post.hidden = post.columns.every((c) => c.hidden);
  }

  /**
   * X1・X2 (src/world/signClash) once the posts stand: a column whose post or plates run into an
   * expressway deck over it (a ramp coming down near the ground, a viaduct low over the pavement) is
   * hidden. The graph has every deck at once, so this is done where they are built, for all of them.
   * The decks' own 323・325 are judged against the other decks (a ramp over their 壁高欄), once the
   * graph they are judged on is in (judgeDeckPosts).
   */
  private *hideIntoDecks(graph: RoadGraph): Generator<void> {
    const decks = new DeckOverhead(graph);
    if (decks.isEmpty) return;
    const world = { slabsAt: deckSlabs(decks) };
    let hidden = 0;
    for (const [n, post] of this.posts.entries()) {
      // A deck's plate is judged against the other decks alone (rules.ts standsOn).
      const isUnjudged = this.family === "deck" && post.deck === undefined;
      if (isUnjudged) continue;
      for (const [k, column] of post.columns.entries()) {
        if (column.hidden) continue;
        const isIntoDeck = clashesOf(column.refs, this.family, world, post.deck?.baseY).length > 0;
        if (!isIntoDeck) continue;
        this.hideColumn(post, k);
        hidden++;
      }
      const checkpoint = n % 32 === 0;
      if (checkpoint) yield;
    }
    if (hidden > 0) log("sign_clashes_hidden", { family: this.family, deck: hidden, building: 0 });
  }

  /**
   * Every frame: the layers re-read when a face moved in. The pools themselves are pumped once a
   * frame by pumpSignFaces (main.ts), not by each instance: the street's and the decks' TrafficSigns
   * share them, and two pumps a frame doubled the uploads (G6 review W3).
   */
  private pumpFaces(): void {
    if (this.faceMeshes.length === 0) return;
    const { small, large } = faces();
    const isChanged = small.version !== this.layerVersions[0] || large.version !== this.layerVersions[1];
    if (isChanged) this.applyLayers();
  }

  private countHidden(post: Post, column: number): void {
    const isDouble = post.columns.length > 1;
    if (!isDouble) {
      this.hiddenCounts.single++;
      return;
    }
    if (column === 0) this.hiddenCounts.doubleFirst++;
    else this.hiddenCounts.doubleSecond++;
    const isWhole = post.columns.every((c) => c.hidden);
    if (isWhole) this.hiddenCounts.doubleWhole++;
  }

  private *build(posts: Post[], k: Kit): Generator<void | boolean> {
    // Faces by plate shape (one mesh each, any artwork), backs by shape, members by role.
    const facesByShape = new Map<Shape, { items: Item[]; files: string[] }>();
    const byShape = new Map<Shape, Item[]>();
    const byRole = new Map<MemberRole, Item[]>();
    const push = <K>(map: Map<K, Item[]>, key: K, item: Item) => {
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    };
    const pushFace = (d: Design, item: Item) => {
      const entry = facesByShape.get(d.shape) ?? { items: [], files: [] };
      facesByShape.set(d.shape, entry);
      entry.items.push(item);
      entry.files.push(d.file);
    };
    // Posts are solid: one fixed body carries a thin cylinder per foot (60.5 mm steel pipe).
    this.body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    let dropped = 0;
    for (const [n, post] of posts.entries()) {
      const ground = post.deck?.baseY ?? this.groundAt(post.pos.x, post.pos.z) ?? 0;
      const frame = mountFrame(post, ground);
      const { mount } = post;
      // The right 壁高欄's mount is the left one mirrored across: positions only, the parts keep
      // their own winding (a mirrored matrix would turn the faces inside out).
      const xs = post.deck?.side ?? 1;
      dropped += mount.dropped;
      for (const [i, f] of mount.faces.entries()) {
        const d = post.designs[i];
        const local = (x: number, z: number, yaw: number) =>
          new Matrix4().compose(
            new Vector3(x, f.y, z),
            new Quaternion().setFromEuler(new Euler(f.pitch, yaw, 0, "YXZ")),
            new Vector3(d.scale, d.scale, d.scale),
          );
        const at = (m: Matrix4): Item => ({ post, column: f.column, matrix: frame.clone().multiply(m) });
        if (f.parallel && d.back) {
          // Face the carriageway (+x) and, back to back, the pavement.
          pushFace(d, at(local(f.x + f.standoff, f.z, Math.PI / 2)));
          pushFace({ ...d, file: d.back }, at(local(f.x - f.standoff, f.z, -Math.PI / 2)));
          continue;
        }
        const front = at(local(xs * f.x, f.z + f.standoff, 0));
        pushFace(d, front);
        if (d.bothFaces) {
          pushFace(d, at(local(f.x, f.z - f.standoff, Math.PI)));
          continue;
        }
        push(byShape, d.shape, front);
      }
      for (const m of mount.members) {
        const isLoaded = k.members[m.role] !== undefined;
        if (!isLoaded) {
          this.reportUnloadedRole(m.role);
          continue;
        }
        const local = new Matrix4().compose(
          new Vector3(xs * m.x, m.y, m.z),
          new Quaternion().setFromEuler(new Euler(m.pitch, 0, 0)),
          new Vector3(m.sx, m.sy, m.sz),
        );
        push(byRole, m.role, { post, column: m.column, matrix: frame.clone().multiply(local) });
      }
      for (const foot of mount.feet) {
        const p = new Vector3(foot.x, 0, foot.z).applyMatrix4(frame);
        const column = post.columns[foot.column];
        column.feet.push(p.clone().setY(0));
        const collider = RAPIER.ColliderDesc.cylinder(foot.height / 2, Math.max(foot.radius, 0.05))
          .setTranslation(p.x, p.y + foot.height / 2, p.z)
          .setCollisionGroups(PROP_GROUPS);
        column.colliders.push(this.world.createCollider(collider, this.body ?? undefined));
      }
      const checkpoint = n % 32 === 0;
      if (checkpoint) yield;
    }
    if (dropped > 0) warn("sign_faces_unmounted", { faces: dropped, posts: posts.length });
    log("sign_mounts_resolved", {
      posts: posts.length,
      double: posts.filter((p) => p.mount.kind === "double-post").length,
      shared: posts.filter((p) => p.mount.kind === "signal-share").length,
      faces: posts.reduce((n, p) => n + p.mount.faces.length, 0),
    });
    const { material } = faces();
    this.faceMeshes = [];
    for (const [shape, { items, files }] of facesByShape) {
      const plate = k.plate(shape);
      if (!plate) continue;
      // attachFaceLayers gives the mesh its `faceLayer` as it is taken, before it can be drawn.
      const mesh = this.instanced(faceGeometry(shape, plate.face), material, items, true, attachFaceLayers);
      tagClashRole(mesh, "plate");
      // The review hooks read which artwork each instance shows (src/debug/privateViews.ts).
      mesh.userData.faceKeys = files;
      const face = { mesh, files, items, large: isLargePlate(shape) };
      this.faceMeshes.push(face);
      this.writeLayers(face);
      yield true;
    }
    for (const [shape, items] of byShape) {
      const plate = k.plate(shape);
      if (plate) tagClashRole(this.instanced(plate.back, plate.backMaterial, items), "back");
      yield true;
    }
    for (const [role, items] of byRole) {
      const member = k.members[role];
      if (!member) continue;
      // Small fittings cast no shadow worth its cost; the posts do.
      const isPost = role === "post";
      tagClashRole(this.instanced(member.geometry, member.material, items, isPost), role);
      yield true;
    }
    this.posts = posts;
    this.wantFaces(this.lastFocus);
    this.applyLayers();
    log("sign_faces_built", {
      pool: "plates",
      artworks: new Set(this.faceMeshes.flatMap((f) => f.files)).size,
      meshes: this.faceMeshes.length,
      instances: this.faceMeshes.reduce((n, f) => n + f.files.length, 0),
    });
  }

  /**
   * Asks the pools for the artworks standing now, nearest to `focus` first (each artwork by its
   * nearest face). A face not yet in shows the transparent stand-in.
   */
  private wantFaces(focus: Vector3 | null): void {
    const { small, large } = faces();
    if (this.faceMeshes.length === 0) {
      // Nothing standing: this instance asks for nothing (its last request must not linger).
      const hadWants = plateWants.delete(this);
      if (!hadWants) return;
      const merged = mergedPlateWants();
      small.want(merged.small);
      large.want(merged.large);
      return;
    }
    const nearest = new Map<string, { d: number; large: boolean }>();
    for (const { files, items, large: isLarge } of this.faceMeshes) {
      for (const [i, file] of files.entries()) {
        // The post's foot, not the instance matrix: a hidden column's matrix is all zeros (its
        // position the origin, which would rank it nearest).
        const { post, column } = items[i];
        const isHidden = post.columns[column]?.hidden === true;
        if (isHidden) continue;
        const d = focus ? Math.hypot(post.pos.x - focus.x, post.pos.z - focus.z) : 0;
        const known = nearest.get(file);
        const isNearer = !known || d < known.d;
        if (isNearer) nearest.set(file, { d, large: isLarge });
      }
    }
    const want = (isLarge: boolean) =>
      new Map(
        [...nearest]
          .filter(([, n]) => n.large === isLarge)
          .map(([file, n]) => [file, { source: { url: artworkUrl(file) }, priority: n.d }]),
      );
    plateWants.set(this, { small: want(false), large: want(true) });
    const merged = mergedPlateWants();
    small.want(merged.small);
    large.want(merged.large);
  }

  /**
   * Plates on an expressway deck (G6: 323 最高速度・325 自動車専用 on the 壁高欄), already mounted
   * (src/world/expresswaySigns.ts resolves them): stood at their deck's height, in place of what
   * this instance stood before. The street instance keeps its own; the plate pools take both.
   */
  standDeckPosts(mounted: readonly PostMount[]): void {
    this.clear(true);
    if (!kit) {
      this.instances.end();
      return;
    }
    this.deckJudgedOn = null;
    const posts: Post[] = mounted.map((m) => ({
      ...m,
      plates: m.designs,
      auxOf: m.designs.map(() => []),
      columns: [{ refs: [], colliders: [], feet: [], hidden: false, buildingKey: null }],
      hidden: false,
    }));
    for (const _ of this.build(posts, kit)) {
      /* a few posts: built at once */
    }
    this.instances.end();
  }

  /** Writes each face instance's layer (its artwork's, or 0 until it is in). */
  private applyLayers(): void {
    const { small, large } = faces();
    for (const face of this.faceMeshes) this.writeLayers(face);
    this.layerVersions = [small.version, large.version];
  }

  private writeLayers({ mesh, files, large: isLarge }: FaceMesh): void {
    const { small, large } = faces();
    const attribute = attachFaceLayers(mesh);
    for (const [i, file] of files.entries()) {
      const layer = isLarge
        ? large.has(file)
          ? SMALL_LAYERS + large.layerOf(file)
          : 0
        : small.layerOf(file);
      attribute.setX(i, layer);
    }
    attribute.needsUpdate = true;
  }

  /** Logs a member role with no signs.glb part (a guide_signs.glb role on a sign post), once per role. */
  private reportUnloadedRole(role: MemberRole): void {
    if (this.reportedRoles.has(role)) return;
    this.reportedRoles.add(role);
    warn("sign_member_unloaded", { role, glb: MEMBER_NODES[role].glb, node: MEMBER_NODES[role].node });
  }

  /** One instance per item, at the item's matrix, remembered by its post's column. */
  private instanced(
    geometry: BufferGeometry,
    material: Material,
    items: Item[],
    castShadow = true,
    prepare?: (mesh: InstancedMesh) => void,
  ): InstancedMesh {
    const mesh = this.instances.take(geometry, material, items.length, prepare);
    items.forEach(({ post, column, matrix }, i) => {
      mesh.setMatrixAt(i, matrix);
      post.columns[column]?.refs.push([mesh, i]);
    });
    mesh.castShadow = castShadow;
    this.add(mesh);
    return mesh;
  }

  private add(mesh: InstancedMesh): void {
    mesh.frustumCulled = false; // instances span the whole area
    this.scene.add(mesh);
    this.meshes.push(mesh);
  }
}
