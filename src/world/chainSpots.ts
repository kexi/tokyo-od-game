import RAPIER from "@dimforge/rapier3d-compat";
import {
  BufferAttribute,
  BufferGeometry,
  type Camera,
  type Matrix4,
  Mesh,
  type Quaternion,
  type Scene,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector3,
  MeshStandardNodeMaterial,
} from "../gpu";
import { bleached, weatheredColour } from "./streetWear";
import { attribute, texture, uv } from "../gpu/shader";
import sheetUrl from "../../assets/chainspots/textures/chainspots.png?url";
import { QUALITY } from "../device";
import type { LocalFrame } from "../geo/frame";
import { log, warn } from "../log";
import { PROP_GROUPS } from "../physics/groups";
import { reanchorCollider } from "../physics/reanchor";
import { CHAIN_IDS, CHAIN_SHEET, type ChainSpot } from "./chainSpotsData";
import { planSpot, type BoxPart, type ChainProbe, type SheetCell, type SkipReason } from "./chainSpotsPlan";
import { facadeUniforms } from "./facade";
import type { RoadGraph } from "./roads";

/**
 * The made-up chains' convenience store fronts, coin car park signs and filling station canopies at
 * the real places of the big chains (public/data/chainspots.json from OpenStreetMap). chainSpotsPlan.ts
 * decides what stands where from the walls, streets and ground near the camera; here the places are
 * judged a few a frame and everything judged is drawn as one mesh (a single draw call, one sheet of
 * artwork). The art faces and the canopies' lamps light up at night (24-hour shops). Knowledge:
 * knowledge/chain-spots.md.
 */

/** The road network reaches about this far from the origin (m): places beyond it wait for the next one. */
const NETWORK_REACH = 1300;
/** Places are judged within this of the camera (m): inside the buildings' colliders (config.ts, 260 m). */
const JUDGE_RADIUS = 220;
/** Main-thread time a frame for judging (ms). */
const JUDGE_MS = 0.8;
/** A place that could not be judged yet is asked again after this (ms). */
const RETRY_MS = 3000;
/** Things are drawn within this of the camera (m); phones nearer. */
const DRAW_REACH = { phone: 350, pc: 700 } as const;
const DRAW_RADIUS = QUALITY.isMobile ? DRAW_REACH.phone : DRAW_REACH.pc;
/** A shop front lies within this of its place (m): the point is the shop's, somewhere in the building. */
const FRONT_REACH = 25;
/** The mesh is filled again when the camera has moved this far (m). */
const REFILL_STEP = 60;
/** isRoad looks for the nearest street within this (m). */
const ROAD_REACH = 30;
/** A point nearer than this to a street's centreline is on it: it is taken as the left side (m). */
const ON_CENTRELINE = 0.01;

type Built = "front" | "pole" | "canopy";
type Place = {
  spot: ChainSpot;
  x: number;
  z: number;
  /** Not judged before this (performance.now ms); Infinity once settled. */
  waitUntil: number;
  built: Built | null;
  skip: SkipReason | null;
  parts: BoxPart[];
  colliders: RAPIER.Collider[];
};

export type ChainSpotsDeps = {
  groundAt: (x: number, z: number) => number | null;
  /** A collider of the PLATEAU buildings (Buildings.isCollider). */
  isBuilding: (handle: number) => boolean;
  /** A shop front was built or taken down within `radius` of `centre`: what others hung there is to be judged again. */
  onFront?: (centre: Vector3, radius: number) => void;
  /** ?chainspots=off: nothing is loaded or placed. */
  isOff?: boolean;
};

export class ChainSpots {
  private spots: ChainSpot[] = [];
  private places: Place[] = [];
  private graph: RoadGraph | null = null;
  private frame: LocalFrame | null = null;
  /** The poles at the kerb (street lamps, sign posts, signals, utility poles), by 4 m cell. */
  private furniture = new Map<string, Array<[number, number]>>();
  private readonly body: RAPIER.RigidBody;
  private readonly mesh: Mesh<BufferGeometry, MeshStandardNodeMaterial>;
  private isDirty = false;
  private lastFill = new Vector3(Infinity, 0, Infinity);
  private judgedMs = 0;
  private hasLogged = false;

  constructor(
    scene: Scene,
    private readonly world: RAPIER.World,
    private readonly deps: ChainSpotsDeps,
  ) {
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.mesh = new Mesh(new BufferGeometry(), chainMaterial(deps.isOff === true));
    this.mesh.frustumCulled = false; // one mesh for the places all round the camera
    this.mesh.castShadow = !QUALITY.isMobile;
    this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.name = "chain-spots";
    this.mesh.visible = false; // nothing to draw yet (an empty geometry lacks the glow attribute's data)
    scene.add(this.mesh);
  }

  /** The places from the file (null: none). */
  setSpots(spots: ChainSpot[] | null): void {
    if (this.deps.isOff) return;
    this.spots = spots ?? [];
    // The file came after the road network: lay them out in it now.
    if (this.frame)
      this.rebuild(
        this.graph,
        this.frame,
        this.furnitureList().map(([x, z]) => ({ x, z })),
      );
  }

  /** A new road network (and frame): the places in its reach, to be judged again. */
  rebuild(
    graph: RoadGraph | null,
    frame: LocalFrame,
    furniture: ReadonlyArray<{ x: number; z: number }> = [],
  ): void {
    this.clear();
    this.graph = graph;
    this.frame = frame;
    this.furniture = new Map();
    for (const { x, z } of furniture) {
      const key = cellKey(x, z);
      const list = this.furniture.get(key);
      if (list) list.push([x, z]);
      else this.furniture.set(key, [[x, z]]);
    }
    if (!graph || this.deps.isOff) return;
    const p = new Vector3();
    for (const spot of this.spots) {
      frame.toLocal(spot.lat, spot.lon, frame.origin.h, p);
      const isInReach = Math.hypot(p.x, p.z) < NETWORK_REACH;
      if (!isInReach) continue;
      this.places.push({
        spot,
        x: p.x,
        z: p.z,
        waitUntil: 0,
        built: null,
        skip: null,
        parts: [],
        colliders: [],
      });
    }
    this.hasLogged = false;
    this.judgedMs = 0;
  }

  /** The walls round `centre` came in (Buildings.onWalls): places there not on a wall are judged again. */
  wallsCame(centre: Vector3, radius: number): void {
    for (const place of this.places) {
      const isNear = Math.hypot(place.x - centre.x, place.z - centre.z) < radius + 30;
      if (!isNear || place.built === "front") continue;
      place.waitUntil = 0;
    }
  }

  update(camera: Camera): void {
    if (this.deps.isOff || !this.graph) return;
    const eye = camera.position;
    const t0 = performance.now();
    const probe = this.probe();
    for (const place of this.places) {
      if (performance.now() - t0 > JUDGE_MS) break;
      const isDue = place.waitUntil <= t0;
      if (!isDue) continue;
      const isNear = Math.hypot(place.x - eye.x, place.z - eye.z) < JUDGE_RADIUS;
      if (!isNear) continue;
      this.judge(place, probe, t0);
    }
    this.judgedMs += performance.now() - t0;
    const hasMoved = Math.hypot(eye.x - this.lastFill.x, eye.z - this.lastFill.z) > REFILL_STEP;
    if (this.isDirty || hasMoved) this.fill(eye);
    this.logOnce(eye);
  }

  private judge(place: Place, probe: ChainProbe, now: number): void {
    const plan = planSpot(place.spot.chain, place.x, place.z, place.spot.outline, probe);
    if (plan === "wait") {
      place.waitUntil = now + RETRY_MS;
      return;
    }
    const wasBuilt = place.built;
    this.unsolid(place);
    place.waitUntil = Infinity;
    if (plan.built === null) {
      // No ground yet is asked again; the rest waits for walls to come (wallsCame).
      if (plan.reason === "no-ground") place.waitUntil = now + RETRY_MS;
      place.built = null;
      place.skip = plan.reason;
      place.parts = [];
    } else {
      place.built = plan.built;
      place.skip = null;
      place.parts = plan.parts;
      place.colliders = plan.parts.filter((p) => p.solid).map((p) => this.solid(p));
    }
    if (wasBuilt !== null || place.built !== null) this.isDirty = true;
    const isFrontChanged = (wasBuilt === "front") !== (place.built === "front");
    if (isFrontChanged) this.deps.onFront?.(new Vector3(place.x, 0, place.z), FRONT_REACH);
  }

  /** Whether a built shop front's box comes within `reach` of (x, z). */
  hasFrontNear(x: number, z: number, reach: number): boolean {
    return this.places.some(
      (place) =>
        place.built === "front" &&
        place.parts.some((p) => Math.hypot(p.x - x, p.z - z) < reach + Math.max(p.w, p.d) / 2),
    );
  }

  private solid(p: BoxPart): RAPIER.Collider {
    const yaw = Math.atan2(p.fx, p.fz);
    const q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    return this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(p.w / 2, p.h / 2, p.d / 2)
        .setTranslation(p.x, p.y + p.h / 2, p.z)
        .setRotation(q)
        .setCollisionGroups(PROP_GROUPS),
      this.body,
    );
  }

  private unsolid(place: Place): void {
    for (const c of place.colliders) this.world.removeCollider(c, false);
    place.colliders = [];
  }

  /** The streets, walls and ground the plan reads, from the road network and the colliders. */
  private probe(): ChainProbe {
    const graph = this.graph as RoadGraph;
    const p = new Vector3();
    const pos = new Vector3();
    const isBuilding = (collider: RAPIER.Collider) => this.deps.isBuilding(collider.handle);
    const flags = RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC;
    return {
      street: (x, z, reach) => {
        const hit = graph.nearest(p.set(x, 0, z), reach);
        if (!hit) return null;
        graph.sample(hit.seg, hit.s, pos);
        const dx = x - pos.x;
        const dz = z - pos.z;
        const dist = Math.hypot(dx, dz);
        const tx = hit.dir.x;
        const tz = hit.dir.z;
        const tl = Math.hypot(tx, tz) || 1;
        // Towards the point; on the centreline itself, the left side.
        const side = hit.lateral >= 0 ? 1 : -1;
        const [nx, nz] =
          dist > ON_CENTRELINE ? [dx / dist, dz / dist] : [(tz / tl) * side, (-tx / tl) * side];
        return { x: pos.x, z: pos.z, tx: tx / tl, tz: tz / tl, nx, nz, half: hit.seg.line.width / 2, dist };
      },
      isRoad: (x, z) => {
        const hit = graph.nearest(p.set(x, 0, z), ROAD_REACH);
        return hit !== null && Math.abs(hit.lateral) < hit.seg.line.width / 2;
      },
      groundAt: (x, z) => this.deps.groundAt(x, z),
      isCrowded: (x, z) => {
        const [cx, cz] = [Math.floor(x / FURNITURE_CELL), Math.floor(z / FURNITURE_CELL)];
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++)
            for (const [fx, fz] of this.furniture.get(`${cx + i},${cz + j}`) ?? [])
              if (Math.hypot(fx - x, fz - z) < FURNITURE_CLEAR) return true;
        return false;
      },
      wall: (x, y, z, dx, dz, reach) => {
        const hit = this.world.castRayAndGetNormal(
          new RAPIER.Ray({ x, y, z }, { x: dx, y: 0, z: dz }),
          reach,
          true,
          flags,
          undefined,
          undefined,
          undefined,
          isBuilding,
        );
        if (!hit) return null;
        return { d: hit.timeOfImpact, nx: hit.normal.x, nz: hit.normal.z };
      },
      roofOver: (x, z, above) => {
        const top = above + 60;
        const hit = this.world.castRay(
          new RAPIER.Ray({ x, y: top, z }, { x: 0, y: -1, z: 0 }),
          top - above,
          true,
          flags,
          undefined,
          undefined,
          undefined,
          isBuilding,
        );
        return hit !== null;
      },
    };
  }

  /** Everything built within DRAW_RADIUS of the camera, as one geometry. */
  private fill(eye: Vector3): void {
    this.isDirty = false;
    this.lastFill.copy(eye);
    const out = new GeometryWriter();
    for (const place of this.places) {
      const isNear = Math.hypot(place.x - eye.x, place.z - eye.z) < DRAW_RADIUS;
      if (!isNear || place.built === null) continue;
      const row = CHAIN_IDS.indexOf(place.spot.chain);
      for (const part of place.parts) out.box(part, row);
    }
    const old = this.mesh.geometry;
    this.mesh.visible = !out.isEmpty;
    this.mesh.geometry = out.geometry();
    old.dispose();
  }

  private logOnce(eye: Vector3): void {
    if (this.hasLogged) return;
    const inSight = this.places.filter((p) => Math.hypot(p.x - eye.x, p.z - eye.z) < JUDGE_RADIUS);
    const isSettled = inSight.length > 0 && inSight.every((p) => p.waitUntil === Infinity);
    if (!isSettled) return;
    this.hasLogged = true;
    log("chain_spots_placed", this.stats());
  }

  /** What was built and skipped so far (the log line; the QA probes read it). */
  stats(): {
    spots: number;
    judged: number;
    built: Record<string, number>;
    skipped: Record<string, number>;
    durationMs: number;
  } {
    const built: Record<string, number> = {};
    const skipped: Record<string, number> = {};
    let judged = 0;
    for (const p of this.places) {
      if (p.built) built[p.built] = (built[p.built] ?? 0) + 1;
      if (p.skip) skipped[p.skip] = (skipped[p.skip] ?? 0) + 1;
      if (p.built || p.skip) judged++;
    }
    return {
      spots: this.places.length,
      judged,
      built,
      skipped,
      durationMs: Math.round(this.judgedMs * 10) / 10,
    };
  }

  /** The places with what stands there, for the debug hooks and the QA shots. */
  list(): ReadonlyArray<{
    chain: string;
    x: number;
    z: number;
    built: Built | null;
    skip: SkipReason | null;
  }> {
    return this.places.map((p) => ({ chain: p.spot.chain, x: p.x, z: p.z, built: p.built, skip: p.skip }));
  }

  reanchor(matrix: Matrix4, rotation: Quaternion): void {
    const point = new Vector3();
    for (const place of this.places) {
      point.set(place.x, 0, place.z).applyMatrix4(matrix);
      place.x = point.x;
      place.z = point.z;
      for (const part of place.parts) {
        point.set(part.x, part.y, part.z).applyMatrix4(matrix);
        [part.x, part.y, part.z] = [point.x, point.y, point.z];
        // The facing turns with the frame (a yaw about the up axis).
        point.set(part.fx, 0, part.fz).applyQuaternion(rotation);
        [part.fx, part.fz] = [point.x, point.z];
      }
      for (const collider of place.colliders) reanchorCollider(collider, matrix, rotation);
    }
    const furniture = this.furnitureList().map(([x, z]) => point.set(x, 0, z).applyMatrix4(matrix).clone());
    this.furniture = new Map();
    for (const f of furniture) {
      const key = cellKey(f.x, f.z);
      const list = this.furniture.get(key);
      if (list) list.push([f.x, f.z]);
      else this.furniture.set(key, [[f.x, f.z]]);
    }
    this.isDirty = true;
  }

  private furnitureList(): Array<[number, number]> {
    return [...this.furniture.values()].flat();
  }

  private clear(): void {
    for (const place of this.places) this.unsolid(place);
    this.places = [];
    this.isDirty = true;
  }
}

/** The sheet's texture coordinates of a cell in a chain's row: u0, v0, u1, v1 (v up), a texel and a half in. */
export function cellUv(cell: SheetCell | "white", row: number): [number, number, number, number] {
  const r = cell === "white" ? CHAIN_SHEET.white : CHAIN_SHEET[cell];
  const y = cell === "white" ? r.y : row * CHAIN_SHEET.row + r.y;
  const W = CHAIN_SHEET.width;
  const H = CHAIN_SHEET.row * CHAIN_IDS.length;
  const inset = UV_INSET;
  return [(r.x + inset) / W, 1 - (y + r.h - inset) / H, (r.x + r.w - inset) / W, 1 - (y + inset) / H];
}

/** A cell's texture coordinates keep this far in from its edges (texels): mip levels do not bring in the next cell. */
const UV_INSET = 1.5;

/** Boxes into one indexed geometry: position, normal, uv, colour and glow (night light) per vertex. */
export class GeometryWriter {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uvs: number[] = [];
  private readonly col: number[] = [];
  private readonly glow: number[] = [];
  private readonly idx: number[] = [];

  get isEmpty(): boolean {
    return this.idx.length === 0;
  }

  /** One face: centre c, normal n, its right a (unit, square to n), half sizes along a and along b = n × a. */
  quad(
    c: readonly [number, number, number],
    n: readonly [number, number, number],
    a: readonly [number, number, number],
    ha: number,
    hb: number,
    uvRect: [number, number, number, number],
    colour: number,
    glow: number,
  ): void {
    const b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
    const base = this.pos.length / 3;
    const corners: Array<[number, number, number, number]> = [
      [-1, -1, uvRect[0], uvRect[1]],
      [1, -1, uvRect[2], uvRect[1]],
      [1, 1, uvRect[2], uvRect[3]],
      [-1, 1, uvRect[0], uvRect[3]],
    ];
    const r = ((colour >> 16) & 255) / 255;
    const g = ((colour >> 8) & 255) / 255;
    const bl = (colour & 255) / 255;
    for (const [sa, sb, u, v] of corners) {
      this.pos.push(
        c[0] + a[0] * sa * ha + b[0] * sb * hb,
        c[1] + a[1] * sa * ha + b[1] * sb * hb,
        c[2] + a[2] * sa * ha + b[2] * sb * hb,
      );
      this.nor.push(n[0], n[1], n[2]);
      this.uvs.push(u, v);
      this.col.push(r, g, bl);
      this.glow.push(glow);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** A part: its faces, the art ones white-tinted with the chain's cell, the rest its plain colour. */
  box(p: BoxPart, row: number): void {
    const fl = Math.hypot(p.fx, p.fz) || 1;
    const f = [p.fx / fl, 0, p.fz / fl] as const;
    // Right of a face looking at it: up × n.
    const r = [f[2], 0, -f[0]] as const;
    const up = [0, 1, 0] as const;
    const cy = p.y + p.h / 2;
    const at = (along: number, side: number, h: number) =>
      [p.x + f[0] * along + r[0] * side, cy + h, p.z + f[2] * along + r[2] * side] as const;
    const white = cellUv("white", row);
    const face = (cell: SheetCell | undefined): [[number, number, number, number], number, number] =>
      cell ? [cellUv(cell, row), 0xffffff, p.glow ?? 0] : [white, p.colour, 0];
    // Front and back (the back's right is the front's left).
    this.quad(at(p.d / 2, 0, 0), f, r, p.w / 2, p.h / 2, ...face(p.front));
    this.quad(at(-p.d / 2, 0, 0), neg(f), neg(r), p.w / 2, p.h / 2, ...face(p.back));
    // Right and left sides.
    this.quad(at(0, p.w / 2, 0), r, neg(f), p.d / 2, p.h / 2, ...face(p.sides));
    this.quad(at(0, -p.w / 2, 0), neg(r), f, p.d / 2, p.h / 2, ...face(p.sides));
    // Top, and the under side (a canopy's lamps).
    this.quad(at(0, 0, p.h / 2), up, r, p.w / 2, p.d / 2, white, p.colour, 0);
    this.quad(
      at(0, 0, -p.h / 2),
      neg(up),
      r,
      p.w / 2,
      p.d / 2,
      white,
      p.underGlow ? 0xffffff : p.colour,
      p.underGlow ?? 0,
    );
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute("uv", new BufferAttribute(new Float32Array(this.uvs), 2));
    g.setAttribute("color", new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute(GLOW, new BufferAttribute(new Float32Array(this.glow), 1));
    const vertices = this.pos.length / 3;
    g.setIndex(
      new BufferAttribute(vertices > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1),
    );
    g.computeBoundingSphere();
    return g;
  }
}

const neg = (v: readonly [number, number, number]) => [-v[0], -v[1], -v[2]] as const;
const GLOW = "chainGlow";
/** A pole sign keeps this far from a pole already at the kerb (m): past a lamp's or sign post's foot and a sign face's half width. */
const FURNITURE_CLEAR = 1.6;
const FURNITURE_CELL = 4;
const cellKey = (x: number, z: number) =>
  `${Math.floor(x / FURNITURE_CELL)},${Math.floor(z / FURNITURE_CELL)}`;
/** The art's light at night: under the 1.5 of a lit shop band, so a white face keeps its lettering (signboards.ts). */
const NIGHT_LIGHT = 1.1;

/** The sheet times the vertex colour; the art faces and the lamps lit by the façades' night factor. */
function chainMaterial(isOff: boolean): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0 });
  const hasDom = typeof document !== "undefined";
  const sheet =
    hasDom && !isOff
      ? new TextureLoader().load(sheetUrl, undefined, undefined, (error) =>
          warn("chain_spots_texture_failed", { error: String(error) }),
        )
      : new Texture();
  sheet.colorSpace = SRGBColorSpace;
  sheet.anisotropy = QUALITY.isMobile ? 2 : 8;
  const art = texture(sheet, uv()).rgb;
  const tint = attribute<"vec3">("color", "vec3");
  const glow = attribute<"float">(GLOW, "float");
  // A chain washes its fronts: less than the street's, but the roofs and posts take their share.
  m.colorNode = weatheredColour(bleached(art.mul(tint), 0.25), { dirt: 0.7, rust: 0.12, splash: false });
  m.emissiveNode = art.mul(glow).mul(facadeUniforms.uNight).mul(NIGHT_LIGHT);
  return m;
}
