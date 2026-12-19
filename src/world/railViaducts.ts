import RAPIER from "@dimforge/rapier3d-compat";
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type Scene,
} from "../gpu";
import type { FrameWork } from "../game/frameWork";
import type { LocalFrame } from "../geo/frame";
import { latToTileY, lonToTileX } from "../geo/tiles";
import { log, warn } from "../log";
import { reanchorBody } from "../physics/reanchor";
import { PROP_GROUPS } from "../physics/groups";
import { retireObject } from "../render/retire";
import { gsiVectorTile } from "./gsiVectorTiles";
import { COLUMN_SIDE, PARAPET_HEIGHT } from "./railViaductAssumptions";
import {
  coverIndex,
  coverKey,
  edges,
  inQuad,
  planSteps,
  railTileOf,
  type LocalLevel,
  type LocalLine,
  type PlanDeps,
  type Post,
  type RailTile,
  type TrackPlan,
  type ViaductPlan,
} from "./railViaductPlan";
import { ROAD_TILE_ZOOM } from "./roadTiles";

/**
 * The railway viaducts (鉄道の高架) round the car: GSI's 鉄道中心線 on a 橋・高架 drawn as decks on
 * columns, with 高欄 and 電化柱 on their outer edges, from the same 3×3 z16 tiles as the streets and
 * rebuilt with them. The plan (heights, widths, where columns stand, the rules) is railViaductPlan.ts;
 * this draws it and gives the columns and the solid ends colliders.
 *
 * Why: the game drew no viaducts, so the streets under them ran in the open, and the 無壁舎 on them
 * (station platform roofs) had to stand on the ground as solid boxes across those streets
 * (openStructures.ts, 南千住駅・秋葉原駅, 2026-12-13). With the viaducts drawn those roofs are slabs over
 * the decks.
 *
 * The deck is not driven on (no collider on the top): nothing in the game runs on the railway.
 */

/** Colours (linear-ish sRGB 0–1) of the parts: ballast on top, concrete, the shaded underside. */
const BALLAST = [0.34, 0.32, 0.3] as const;
const CONCRETE = [0.66, 0.65, 0.61] as const;
const SOFFIT = [0.5, 0.5, 0.5] as const;
const STEEL = [0.42, 0.43, 0.44] as const;
/** Side of a 電化柱's square. */
const POLE_SIDE = 0.35;
/** The 3×3 tiles round the load centre, as the streets'. */
const RING = 1;

export type RailViaductDeps = PlanDeps;

export class RailViaducts {
  private readonly tiles = new Map<string, Promise<RailTile>>();
  private current: RailTile[] = [];
  private mesh: Mesh | null = null;
  private body: RAPIER.RigidBody | null = null;
  private frame: LocalFrame | null = null;
  /** Build frame → current frame, and back (floating origin). */
  private readonly toCurrent = new Matrix4();
  private readonly fromCurrent = new Matrix4();
  /** Deck quads (8 numbers each: x, z of 4 corners) by 8 m cell, in the build frame. */
  private cover = new Map<string, number[][]>();
  private plan: ViaductPlan | null = null;
  private readonly material = new MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.92,
    side: DoubleSide,
  });
  private disposed = false;
  private serial = 0;

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly deps: RailViaductDeps,
  ) {}

  /** The railway lines of the 3×3 tiles round a point (the streets' tiles, through the shared cache). */
  async around(lat: number, lon: number): Promise<void> {
    const cx = Math.floor(lonToTileX(lon, ROAD_TILE_ZOOM));
    const cy = Math.floor(latToTileY(lat, ROAD_TILE_ZOOM));
    const keys: string[] = [];
    for (let dy = -RING; dy <= RING; dy++)
      for (let dx = -RING; dx <= RING; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const key = `${x}/${y}`;
        keys.push(key);
        if (!this.tiles.has(key)) this.tiles.set(key, this.fetchTile(x, y, key));
      }
    for (const key of this.tiles.keys()) if (!keys.includes(key)) this.tiles.delete(key);
    this.current = await Promise.all(keys.map((k) => this.tiles.get(k)!));
  }

  private async fetchTile(x: number, y: number, key: string): Promise<RailTile> {
    try {
      const tile = await gsiVectorTile(ROAD_TILE_ZOOM, x, y);
      return tile ? railTileOf(tile, x, y, ROAD_TILE_ZOOM) : { lines: [], levels: [] };
    } catch (error) {
      if (!this.disposed) warn("rail_tile_failed", { key, error: String(error) });
      this.tiles.delete(key);
      return { lines: [], levels: [] };
    }
  }

  /** Build the viaducts of the loaded lines in `frame` (the streets' install calls it after the water). */
  buildAsync(frame: LocalFrame, work: FrameWork): Promise<void> {
    return work.run(this.buildSteps(frame));
  }

  private *buildSteps(frame: LocalFrame): Generator<void> {
    const serial = ++this.serial;
    const started = performance.now();
    const p = new Vector3();
    const toLocal = (coords: number[]) => {
      const xz: number[] = [];
      for (let k = 0; k + 1 < coords.length; k += 2) {
        frame.toLocal(coords[k + 1], coords[k], frame.origin.h, p);
        xz.push(p.x, p.z);
      }
      return xz;
    };
    const lines: LocalLine[] = this.current.flatMap((t) =>
      t.lines.map((l) => ({ xz: toLocal(l.coords), state: l.state })),
    );
    const levels: LocalLevel[] = this.current.flatMap((t) =>
      t.levels.map((l) => ({ xz: toLocal(l.coords), level: l.level })),
    );
    yield;
    const plan: ViaductPlan = yield* planSteps(lines, levels, this.deps);
    if (serial !== this.serial || this.disposed) return;
    const geometry = buildGeometry(plan);
    yield;
    this.clear();
    this.plan = plan;
    this.frame = frame;
    this.toCurrent.identity();
    this.fromCurrent.identity();
    this.cover = coverIndex(plan.tracks);
    if (geometry) {
      this.mesh = new Mesh(geometry, this.material);
      this.mesh.name = "rail-viaducts";
      this.mesh.castShadow = true;
      this.mesh.receiveShadow = true;
      this.scene.add(this.mesh);
    }
    this.addColliders(plan);
    log("rail_viaducts_built", {
      tracks: plan.tracks.length,
      samples: plan.tracks.reduce((sum, t) => sum + t.n, 0),
      columns: plan.columns.length,
      poles: plan.poles.length,
      ms: Math.round(performance.now() - started),
      ...plan.rules,
    });
  }

  /** The columns and the solid parts as fixed colliders (the car hits them; the deck is out of reach). */
  private addColliders(plan: ViaductPlan): void {
    const columns = boxesMesh(plan.columns.map((c) => ({ ...c, half: COLUMN_SIDE.value / 2 })));
    const solid = solidMesh(plan.tracks);
    const isNone = columns.idx.length === 0 && solid.idx.length === 0;
    if (isNone) return;
    this.body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    if (columns.idx.length > 0)
      this.world.createCollider(
        RAPIER.ColliderDesc.trimesh(
          new Float32Array(columns.pos),
          new Uint32Array(columns.idx),
        ).setCollisionGroups(PROP_GROUPS),
        this.body,
      );
    if (solid.idx.length > 0)
      this.world.createCollider(
        RAPIER.ColliderDesc.trimesh(new Float32Array(solid.pos), new Uint32Array(solid.idx)),
        this.body,
      );
  }

  /** The local frame moved (floating origin). */
  setFrame(next: LocalFrame): void {
    if (!this.frame) return;
    const matrix = next.transformFrom(this.frame);
    const rotation = next.rotationFrom(this.frame);
    this.frame = next;
    this.toCurrent.premultiply(matrix);
    this.fromCurrent.copy(this.toCurrent).invert();
    this.mesh?.applyMatrix4(matrix);
    if (this.body) reanchorBody(this.body, matrix, rotation);
  }

  /**
   * Whether a viaduct's deck is over (x, z) (current frame): street lamps, 電柱 and street trees are not
   * put under it (they would stand through the deck).
   */
  isOver(x: number, z: number): boolean {
    if (this.cover.size === 0) return false;
    const p = new Vector3(x, 0, z).applyMatrix4(this.fromCurrent);
    for (const q of this.cover.get(coverKey(p.x, p.z)) ?? []) if (inQuad(q, p.x, p.z)) return true;
    return false;
  }

  /** What the last build found (tests, QA). */
  lastPlan(): ViaductPlan | null {
    return this.plan;
  }

  private clear(): void {
    if (this.mesh) {
      retireObject(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    if (this.body) this.world.removeRigidBody(this.body);
    this.body = null;
    this.cover = new Map();
    this.plan = null;
  }

  dispose(): void {
    this.disposed = true;
    this.clear();
    this.material.dispose();
  }
}

// ---------- geometry ----------

type Rgb = readonly [number, number, number];

class Builder {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];
  quad(a: number[], b: number[], c: number[], d: number[], rgb: Rgb): void {
    const k = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) this.col.push(rgb[0], rgb[1], rgb[2]);
    this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
}

/** One mesh for every deck, girder face, 高欄, end, column and 電化柱 (vertex colours). */
export function buildGeometry(plan: ViaductPlan): BufferGeometry | null {
  const b = new Builder();
  const parapet = PARAPET_HEIGHT.value;
  for (const t of plan.tracks) {
    for (let i = 0; i + 1 < t.n; i++) {
      const e0 = edges(t, i);
      const e1 = edges(t, i + 1);
      const [y0, y1] = [t.top[i], t.top[i + 1]];
      const [s0, s1] = [t.soffit[i], t.soffit[i + 1]];
      b.quad([e0.lx, y0, e0.lz], [e1.lx, y1, e1.lz], [e1.rx, y1, e1.rz], [e0.rx, y0, e0.rz], BALLAST);
      const isOpen = !t.solid[i] && !t.solid[i + 1];
      if (isOpen)
        b.quad([e0.rx, s0, e0.rz], [e1.rx, s1, e1.rz], [e1.lx, s1, e1.lz], [e0.lx, s0, e0.lz], SOFFIT);
      if (t.outerL[i] && t.outerL[i + 1])
        b.quad(
          [e0.lx, s0, e0.lz],
          [e1.lx, s1, e1.lz],
          [e1.lx, y1 + parapet, e1.lz],
          [e0.lx, y0 + parapet, e0.lz],
          CONCRETE,
        );
      if (t.outerR[i] && t.outerR[i + 1])
        b.quad(
          [e0.rx, y0 + parapet, e0.rz],
          [e1.rx, y1 + parapet, e1.rz],
          [e1.rx, s1, e1.rz],
          [e0.rx, s0, e0.rz],
          CONCRETE,
        );
    }
    for (const [isCap, isAbut, i] of [
      [t.capStart, t.abutStart, 0],
      [t.capEnd, t.abutEnd, t.n - 1],
    ] as const) {
      if (!isCap) continue;
      const e = edges(t, i);
      // An end on the ground goes down into it (an abutment); one at the loaded tiles' edge stops at the soffit.
      const bottom = isAbut ? t.ground[i] - 0.5 : t.soffit[i];
      b.quad(
        [e.lx, bottom, e.lz],
        [e.rx, bottom, e.rz],
        [e.rx, t.top[i], e.rz],
        [e.lx, t.top[i], e.lz],
        CONCRETE,
      );
    }
  }
  addBoxes(b, plan.columns, COLUMN_SIDE.value / 2, CONCRETE);
  addBoxes(b, plan.poles, POLE_SIDE / 2, STEEL);
  if (b.idx.length === 0) return null;
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(b.pos, 3));
  g.setAttribute("color", new Float32BufferAttribute(b.col, 3));
  g.setIndex(b.idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** The four corners (x, z) of a post's square, turned along its direction. */
function corners(p: Post, half: number): Array<[number, number]> {
  const ax = p.ux * half;
  const az = p.uz * half;
  const bx = -p.uz * half;
  const bz = p.ux * half;
  return [
    [p.x - ax - bx, p.z - az - bz],
    [p.x + ax - bx, p.z + az - bz],
    [p.x + ax + bx, p.z + az + bz],
    [p.x - ax + bx, p.z - az + bz],
  ];
}

function addBoxes(b: Builder, posts: readonly Post[], half: number, rgb: Rgb): void {
  for (const p of posts) {
    const c = corners(p, half);
    for (let k = 0; k < 4; k++) {
      const [ax, az] = c[k];
      const [bx, bz] = c[(k + 1) % 4];
      b.quad([ax, p.bottom, az], [bx, p.bottom, bz], [bx, p.top, bz], [ax, p.top, az], rgb);
    }
    b.quad(
      [c[0][0], p.top, c[0][1]],
      [c[1][0], p.top, c[1][1]],
      [c[2][0], p.top, c[2][1]],
      [c[3][0], p.top, c[3][1]],
      rgb,
    );
  }
}

/** Closed boxes for the posts' collider. */
function boxesMesh(posts: ReadonlyArray<Post & { half: number }>): { pos: number[]; idx: number[] } {
  const b = new Builder();
  for (const p of posts) addBoxes(b, [p], p.half, CONCRETE);
  return { pos: b.pos, idx: b.idx };
}

/** The girder faces, top and ends of the solid stretches (too low to pass under), for their collider. */
function solidMesh(tracks: readonly TrackPlan[]): { pos: number[]; idx: number[] } {
  const b = new Builder();
  for (const t of tracks) {
    for (let i = 0; i + 1 < t.n; i++) {
      const isSolid = t.solid[i] && t.solid[i + 1];
      if (!isSolid) continue;
      const e0 = edges(t, i);
      const e1 = edges(t, i + 1);
      const [y0, y1, s0, s1] = [t.top[i], t.top[i + 1], t.soffit[i], t.soffit[i + 1]];
      b.quad([e0.lx, y0, e0.lz], [e1.lx, y1, e1.lz], [e1.rx, y1, e1.rz], [e0.rx, y0, e0.rz], CONCRETE);
      b.quad([e0.lx, s0, e0.lz], [e1.lx, s1, e1.lz], [e1.lx, y1, e1.lz], [e0.lx, y0, e0.lz], CONCRETE);
      b.quad([e0.rx, y0, e0.rz], [e1.rx, y1, e1.rz], [e1.rx, s1, e1.rz], [e0.rx, s0, e0.rz], CONCRETE);
      const isStart = i === 0 || !t.solid[i - 1];
      const isEnd = i + 2 === t.n || !t.solid[i + 2];
      if (isStart)
        b.quad([e0.lx, s0, e0.lz], [e0.rx, s0, e0.rz], [e0.rx, y0, e0.rz], [e0.lx, y0, e0.lz], CONCRETE);
      if (isEnd)
        b.quad([e1.lx, s1, e1.lz], [e1.rx, s1, e1.rz], [e1.rx, y1, e1.rz], [e1.lx, y1, e1.lz], CONCRETE);
    }
    for (const [isAbut, i] of [
      [t.capStart && t.abutStart, 0],
      [t.capEnd && t.abutEnd, t.n - 1],
    ] as const) {
      if (!isAbut) continue;
      const e = edges(t, i);
      const bottom = t.ground[i] - 0.5;
      b.quad(
        [e.lx, bottom, e.lz],
        [e.rx, bottom, e.rz],
        [e.rx, t.top[i], e.rz],
        [e.lx, t.top[i], e.lz],
        CONCRETE,
      );
    }
  }
  return { pos: b.pos, idx: b.idx };
}
