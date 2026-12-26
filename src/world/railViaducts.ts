import RAPIER from "@dimforge/rapier3d-compat";
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Vector3,
  type Scene,
} from "../gpu";
import { float } from "../gpu/shader";
import type { FrameWork } from "../game/frameWork";
import type { LocalFrame } from "../geo/frame";
import { latToTileY, lonToTileX } from "../geo/tiles";
import { log, warn } from "../log";
import { reanchorBody } from "../physics/reanchor";
import { PROP_GROUPS } from "../physics/groups";
import { retireObject } from "../render/retire";
import { gsiVectorTile } from "./gsiVectorTiles";
import { monorailStationRoofs, type StationRoof, type StationRoofs } from "./monorailStations";
import { MonorailTrains } from "./monorailTrains";
import { groundNightLuxNode, lampSpill } from "./nightSpill";
import { castInConcrete } from "./wornConcrete";
import {
  COLUMN_SIDE,
  EMBANKMENT,
  MONORAIL_GIRDER,
  MONORAIL_PIER,
  PARAPET_HEIGHT,
  STATION_ROOF_GAP,
} from "./railViaductAssumptions";
import {
  coverIndex,
  coverKey,
  edges,
  inQuad,
  planSteps,
  railTileOf,
  slabsOver,
  type LocalLevel,
  type LocalLine,
  type Pier,
  type PlanDeps,
  type Post,
  type RailTile,
  type TrackPlan,
  type ViaductPlan,
} from "./railViaductPlan";
import type { DeckSlab } from "./signClash/rules";
import {
  bankEdges,
  embankmentSteps,
  type EmbankmentDeps,
  type EmbankmentPlan,
  type EmbankmentTrack,
} from "./railEmbankmentPlan";
import { ROAD_TILE_ZOOM } from "./roadTiles";
import { VIADUCT_STYLES, type StyleId, type ViaductFinish, type ViaductStyle } from "./railViaductStyles";

/**
 * The railway viaducts (鉄道の高架) round the car: GSI's 鉄道中心線 on a 橋・高架 drawn as decks on
 * columns, with 高欄 and 電化柱 on their outer edges, from the same 3×3 z16 tiles as the streets and
 * rebuilt with them. 千葉's 懸垂式 monorail (GSI 特殊鉄道 2813) is drawn in its own style
 * (railViaductStyles.ts): a box girder per track hung from steel T 形・門形 piers. The plan (heights, widths, where columns stand, the rules) is railViaductPlan.ts;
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
/**
 * The dark inside of the monorail's girder seen up its slot. The paint of its girders and piers is the
 * style's finish (railViaductStyles.ts, MONORAIL_PAINT).
 */
const GIRDER_INSIDE = [0.1, 0.1, 0.11] as const;
/**
 * An embankment's parts (railEmbankmentPlan.ts): the sleepers' band under the rails, the rails, the
 * formation beside the ballast (gravel and weeds), and the retaining wall (weathered concrete).
 */
const SLEEPERS = [0.12, 0.11, 0.1] as const;
const RAIL = [0.22, 0.2, 0.18] as const;
const FORMATION = [0.17, 0.16, 0.14] as const;
/**
 * The retaining wall: weathered concrete, darker toward its foot (splashes, moss), with a dark joint
 * every WALL_PANEL m. Why not the viaducts' CONCRETE: a 4–5 m plain face read as a white board in the sun
 * (千葉駅東口, 2026-12-20: the tone mapping's shoulder keeps a sunlit face bright, 0.58 → 228, 0.32 →
 * 204 in the JPG, against 166 for the drawn ground there), and the formation read as a pale plaza
 * from above at 0.4.
 */
const RETAINING = [0.24, 0.23, 0.21] as const;
const RETAINING_FOOT = [0.15, 0.15, 0.13] as const;
const WALL_JOINT = [0.1, 0.1, 0.09] as const;
/** Along-track length of a wall panel (between expansion joints), the joint's width, the grime's height. */
const WALL_PANEL = 10;
const JOINT_HALF = 0.08;
const GRIME_HEIGHT = 2.5;
/** Half the gauge (狭軌 1,067 mm) to the rail's middle, the rail's half width and height. */
const RAIL_AT = 0.57;
const RAIL_HALF = 0.04;
const RAIL_HEIGHT = 0.15;
/** Half the ballast's top and of the sleepers' band. */
const BALLAST_HALF = 1.5;
const SLEEPER_HALF = 1.05;
/** Side of a 電化柱's square. */
const POLE_SIDE = 0.35;
/** The 3×3 tiles round the load centre, as the streets'. */
const RING = 1;

export type RailViaductDeps = PlanDeps &
  Pick<EmbankmentDeps, "streetAlongAt"> & {
    /** The game clock (epoch ms): the monorail's timetable runs on it. */
    clock?: () => number;
    /** false: no embankments (?embankments=off, the before/after of railEmbankmentPlan.ts). */
    embankments?: boolean;
  };

/**
 * The share of the ground's lamp light that the viaducts' concrete gets. **Assumed**: the walls'
 * falloff (nightSpill.ts WALL_FALLOFF_M 12 m) at ~8 m, the middle of a 0–15 m structure; with the
 * full share a pale girder 12 m up shone like the lit pavement (r6 night shots, monorail-under).
 */
const VIADUCT_LAMP_SHARE = 0.5;

/**
 * The concrete of the viaducts, girders and embankment walls. How at night: the street lamps' light
 * of built-up ground (nightSpill.ts, ~6 lx, topped up round station plazas) on every face, at
 * VIADUCT_LAMP_SHARE of what the ground beside it gets, so a retaining wall or a pier is not a black void between lit pavements.
 * Why not the wall's foot-to-top falloff (wallNightLuxNode): it needs the height above the street,
 * which the mesh does not carry, and a pier stands in the lamps' light from both sides anyway.
 */
function viaductMaterial(): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.92,
    side: DoubleSide,
  });
  castInConcrete(m);
  m.emissiveNode = lampSpill(groundNightLuxNode(float(1)).mul(VIADUCT_LAMP_SHARE));
  return m;
}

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
  private banks: EmbankmentPlan | null = null;
  private readonly material = viaductMaterial();
  private disposed = false;
  private serial = 0;
  /** The last build's work queue, for building again when a station roof arrives (M4). */
  private work: FrameWork | null = null;
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly unsubscribe: () => void;
  /** The monorail's trains under its girders (monorailTrains.ts), placed on each build's tracks. */
  readonly trains: MonorailTrains;
  /** Where a train is held still for a QA shot (?monorailAt=lat,lon). */
  private hold: { lat: number; lon: number } | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly deps: RailViaductDeps,
    private readonly roofs: StationRoofs = monorailStationRoofs,
  ) {
    this.unsubscribe = roofs.onAdd((roof) => this.roofArrived(roof));
    this.trains = new MonorailTrains(scene);
  }

  /** Hold a monorail set still at the line nearest a point, from the next build on (a QA shot). */
  holdTrainNear(lat: number, lon: number): void {
    this.hold = { lat, lon };
  }

  /**
   * A monorail station roof came with the building tiles (after the streets and this build): build
   * again if a loaded monorail track runs under it, so its girders hang from it (M4). Why debounced:
   * a station's roof comes as several features, often in one tile.
   */
  private roofArrived(roof: StationRoof): void {
    const isUnderTrack = this.current.some((t) =>
      t.lines.some((l) => l.style === "monorail" && overlapsBox(l.coords, roof.hull)),
    );
    if (!isUnderTrack || this.disposed) return;
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = null;
      const isReady = this.frame !== null && this.work !== null && !this.disposed;
      if (isReady) void this.buildAsync(this.frame!, this.work!);
    }, ROOF_REBUILD_DELAY_MS);
  }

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
    this.work = work;
    return work.run(this.buildSteps(frame));
  }

  /** The station roofs (M4) in `frame`: the girder top under each, or null outside them. */
  private roofsIn(frame: LocalFrame): ((x: number, z: number) => number | null) | undefined {
    const roofs = this.roofs.all();
    if (roofs.length === 0) return undefined;
    const p = new Vector3();
    const gap = STATION_ROOF_GAP.value;
    const local = roofs.map((roof) => {
      const ring = roof.hull.map(([lon, lat]) => {
        frame.toLocal(lat, lon, frame.origin.h, p);
        return [p.x, p.z] as [number, number];
      });
      // The slab is flat: its underside's local height at the outline's middle.
      const lon = roof.hull.reduce((sum, q) => sum + q[0], 0) / roof.hull.length;
      const lat = roof.hull.reduce((sum, q) => sum + q[1], 0) / roof.hull.length;
      frame.toLocal(lat, lon, roof.underside, p);
      return { ring, top: p.y - gap };
    });
    return (x, z) => {
      let best: number | null = null;
      for (const roof of local) {
        if (!inRing(roof.ring, x, z)) continue;
        if (best === null || roof.top > best) best = roof.top;
      }
      return best;
    };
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
      t.lines.map((l) => ({ xz: toLocal(l.coords), state: l.state, style: l.style })),
    );
    const levels: LocalLevel[] = this.current.flatMap((t) =>
      t.levels.map((l) => ({ xz: toLocal(l.coords), level: l.level })),
    );
    yield;
    const stationRoofAt = this.roofsIn(frame);
    const plan: ViaductPlan = yield* planSteps(lines, levels, { ...this.deps, stationRoofAt });
    if (serial !== this.serial || this.disposed) return;
    const bankStarted = performance.now();
    const banks = this.deps.embankments === false ? null : yield* embankmentSteps(lines, this.deps);
    const bankMs = Math.round(performance.now() - bankStarted);
    if (serial !== this.serial || this.disposed) return;
    const geometry = buildGeometry(plan, VIADUCT_STYLES, banks);
    yield;
    this.clear();
    this.plan = plan;
    this.banks = banks;
    this.frame = frame;
    this.toCurrent.identity();
    this.fromCurrent.identity();
    this.cover = coverIndex(plan.tracks);
    if (banks) addBankCover(this.cover, banks.tracks);
    if (geometry) {
      this.mesh = new Mesh(geometry, this.material);
      this.mesh.name = "rail-viaducts";
      this.mesh.castShadow = true;
      this.mesh.receiveShadow = true;
      this.scene.add(this.mesh);
    }
    this.addColliders(plan, banks);
    const hold = this.hold
      ? frame.toLocal(this.hold.lat, this.hold.lon, frame.origin.h, new Vector3())
      : null;
    this.trains.setTracks(
      plan.tracks.filter((t) => t.style === "monorail"),
      (x, z) => (stationRoofAt?.(x, z) ?? null) !== null,
      this.deps.clock?.() ?? Date.now(),
      hold ? { x: hold.x, z: hold.z } : null,
    );
    log("rail_viaducts_built", {
      tracks: plan.tracks.length,
      samples: plan.tracks.reduce((sum, t) => sum + t.n, 0),
      columns: plan.columns.length,
      poles: plan.poles.length,
      monorailTracks: plan.tracks.filter((t) => t.style === "monorail").length,
      ms: Math.round(performance.now() - started),
      ...plan.rules,
      ...banks?.rules,
      embankmentMs: bankMs,
    });
  }

  /** The columns and the solid parts as fixed colliders (the car hits them; the deck is out of reach). */
  private addColliders(plan: ViaductPlan, banks: EmbankmentPlan | null): void {
    const legs = plan.piers.flatMap((p) => p.legs.map((leg) => legPost(p, leg)));
    const columns = boxesMesh([
      ...plan.columns.map((c) => ({ ...c, half: COLUMN_SIDE.value / 2 })),
      ...legs.map((c) => ({ ...c, half: MONORAIL_PIER.value.column / 2 })),
    ]);
    const solid = solidMesh(plan.tracks);
    if (banks) {
      const walls = bankWallMesh(banks.tracks, solid.pos.length / 3);
      solid.pos.push(...walls.pos);
      solid.idx.push(...walls.idx);
    }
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
    this.trains.setFrame(matrix);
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

  /**
   * The viaducts' decks over (x, z) (current frame), rail level to underside, for the clash rules
   * X7・X8 (src/world/signClash). Not where the deck lies on the ground (`solid`).
   */
  slabsAt(x: number, z: number): DeckSlab[] {
    if (!this.plan || !this.isOver(x, z)) return [];
    const p = new Vector3(x, 0, z).applyMatrix4(this.fromCurrent);
    const lift = new Vector3(p.x, 0, p.z).applyMatrix4(this.toCurrent).y;
    return slabsOver(this.plan.tracks, p.x, p.z).map((s) => ({ top: s.top + lift, bottom: s.bottom + lift }));
  }

  /** What the last build found (tests, QA). */
  lastPlan(): ViaductPlan | null {
    return this.plan;
  }

  /** The last build's embankments (railEmbankmentPlan.ts), for QA. */
  lastEmbankments(): EmbankmentPlan | null {
    return this.banks;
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
    this.banks = null;
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribe();
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.clear();
    this.material.dispose();
    this.trains.dispose();
  }
}

/** How long after the last station roof arrives the viaducts are built again. */
const ROOF_REBUILD_DELAY_MS = 800;

/** Whether a line's box (lon, lat pairs) overlaps a ring's box. */
function overlapsBox(coords: readonly number[], ring: ReadonlyArray<[number, number]>): boolean {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let k = 0; k + 1 < coords.length; k += 2) {
    x0 = Math.min(x0, coords[k]);
    x1 = Math.max(x1, coords[k]);
    y0 = Math.min(y0, coords[k + 1]);
    y1 = Math.max(y1, coords[k + 1]);
  }
  const rx = ring.map((p) => p[0]);
  const ry = ring.map((p) => p[1]);
  return Math.max(...rx) >= x0 && Math.min(...rx) <= x1 && Math.max(...ry) >= y0 && Math.min(...ry) <= y1;
}

/** Even-odd test of (x, z) in a ring. */
function inRing(ring: ReadonlyArray<[number, number]>, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    const crosses = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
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
  /** A quad with a colour at each corner (the monorail's graded paint). */
  quad4(a: number[], b: number[], c: number[], d: number[], ca: Rgb, cb: Rgb, cc: Rgb, cd: Rgb): void {
    const k = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c, ...d);
    this.col.push(...ca, ...cb, ...cc, ...cd);
    this.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  /**
   * Normals given per vertex (vertex index, x, y, z), put over the computed flat ones: a round column's
   * sides face out from its axis, so its few flat sides shade as a cylinder.
   */
  readonly normals: number[] = [];
  /** The last quad's four corners face out from the vertical axis through (x, z). */
  radial(x: number, z: number): void {
    const k = this.pos.length / 3 - 4;
    for (let i = k; i < k + 4; i++) {
      const dx = this.pos[i * 3] - x;
      const dz = this.pos[i * 3 + 2] - z;
      const len = Math.hypot(dx, dz) || 1;
      this.normals.push(i, dx / len, 0, dz / len);
    }
  }
}

/** `rgb` times `k`. */
const shade = (rgb: Rgb, k: number): Rgb => [rgb[0] * k, rgb[1] * k, rgb[2] * k];

/** A number in [0, 1) from an integer (a span's index): the same span always gets the same. */
function hash01(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Each sample's tone along a girder (1 ± finish.variation, one value a span). Why by the distance
 * along the track and not by x, z: the build frame's origin moves with the car (floating origin) and
 * the girders are built again when a station roof arrives; a tone keyed on x, z would change each time.
 * The seed is the track's sample count, so neighbouring girders of one line do not share the pattern.
 */
function spanTones(t: TrackPlan, finish: ViaductFinish) {
  const tones = new Float64Array(t.n);
  const joints = new Set<number>();
  let along = 0;
  let previous = 0;
  for (let i = 0; i < t.n; i++) {
    if (i > 0) along += Math.hypot(t.x[i] - t.x[i - 1], t.z[i] - t.z[i - 1]);
    const span = Math.floor(along / finish.spanLength);
    const interiorJoint = span !== previous && i + 1 < t.n;
    if (interiorJoint) joints.add(i);
    previous = span;
    tones[i] = 1 + finish.variation * (hash01(span * 7919 + t.n) * 2 - 1);
  }
  return { tones, joints };
}

/**
 * One mesh for every deck, girder face, 高欄, end, column and 電化柱, and the monorail's girders and
 * piers (vertex colours). Each track is drawn by its style (`styles`, by the track's style id).
 */
export function buildGeometry(
  plan: ViaductPlan,
  styles: Readonly<Record<StyleId, ViaductStyle>> = VIADUCT_STYLES,
  banks: EmbankmentPlan | null = null,
): BufferGeometry | null {
  const b = new Builder();
  if (banks) {
    for (const t of banks.tracks) addEmbankment(b, t);
    addBoxes(b, banks.poles, POLE_SIDE / 2, STEEL);
  }
  const parapet = PARAPET_HEIGHT.value;
  for (const t of plan.tracks) {
    const style = styles[t.style];
    if (style.support === "piers") {
      addBoxGirder(b, t, style.finish ?? NO_FINISH);
      continue;
    }
    const wall = style.parapet ? parapet : 0;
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
          [e1.lx, y1 + wall, e1.lz],
          [e0.lx, y0 + wall, e0.lz],
          CONCRETE,
        );
      if (t.outerR[i] && t.outerR[i + 1])
        b.quad(
          [e0.rx, y0 + wall, e0.rz],
          [e1.rx, y1 + wall, e1.rz],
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
  const pierFinish = styles.monorail.finish ?? NO_FINISH;
  for (const pier of plan.piers) addPier(b, pier, pierFinish);
  if (b.idx.length === 0) return null;
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(b.pos, 3));
  g.setAttribute("color", new Float32BufferAttribute(b.col, 3));
  g.setIndex(b.idx);
  g.computeVertexNormals();
  const normal = g.getAttribute("normal");
  for (let k = 0; k < b.normals.length; k += 4)
    normal.setXYZ(b.normals[k], b.normals[k + 1], b.normals[k + 2], b.normals[k + 3]);
  g.computeBoundingSphere();
  return g;
}

/** A steel style without a finish: flat light grey, no grading. */
const NO_FINISH: ViaductFinish = {
  side: [0.6, 0.6, 0.6],
  top: [0.6, 0.6, 0.6],
  soffit: [0.6, 0.6, 0.6],
  pier: [0.6, 0.6, 0.6],
  pierBase: [0.6, 0.6, 0.6],
  baseBand: 0,
  grime: 0,
  variation: 0,
  spanLength: 30,
};

/**
 * A monorail track's girder: a box from its top down to its underside, with a slot along the middle of
 * the underside (the hangers of the car's bogies come through it) showing the dark inside. Painted by
 * the finish: the sides grade darker toward their lower edge, the top and the underside have their own
 * tones, and each span its own shade.
 */
function addBoxGirder(b: Builder, t: TrackPlan, finish: ViaductFinish): void {
  const slot = MONORAIL_GIRDER.value.slot / 2;
  const { tones, joints } = spanTones(t, finish);
  /** Points across the girder at sample i: the edges, and the slot's sides. */
  const across = (i: number) => {
    const e = edges(t, i);
    const nx = -t.uz[i];
    const nz = t.ux[i];
    return {
      ...e,
      slx: t.x[i] + nx * slot,
      slz: t.z[i] + nz * slot,
      srx: t.x[i] - nx * slot,
      srz: t.z[i] - nz * slot,
    };
  };
  const low = 1 - finish.grime;
  for (let i = 0; i + 1 < t.n; i++) {
    const a = across(i);
    const c = across(i + 1);
    const [y0, y1, s0, s1] = [t.top[i], t.top[i + 1], t.soffit[i], t.soffit[i + 1]];
    const [k0, k1] = [tones[i], tones[i + 1]];
    const top0 = shade(finish.top, k0);
    const top1 = shade(finish.top, k1);
    const up0 = shade(finish.side, k0);
    const up1 = shade(finish.side, k1);
    const lo0 = shade(finish.side, k0 * low);
    const lo1 = shade(finish.side, k1 * low);
    const under0 = shade(finish.soffit, k0);
    const under1 = shade(finish.soffit, k1);
    const inside0 = s0 + 0.35;
    const inside1 = s1 + 0.35;
    b.quad4([a.lx, y0, a.lz], [c.lx, y1, c.lz], [c.rx, y1, c.rz], [a.rx, y0, a.rz], top0, top1, top1, top0);
    b.quad4([a.lx, s0, a.lz], [c.lx, s1, c.lz], [c.lx, y1, c.lz], [a.lx, y0, a.lz], lo0, lo1, up1, up0);
    b.quad4([a.rx, y0, a.rz], [c.rx, y1, c.rz], [c.rx, s1, c.rz], [a.rx, s0, a.rz], up0, up1, lo1, lo0);
    b.quad4(
      [a.lx, s0, a.lz],
      [a.slx, s0, a.slz],
      [c.slx, s1, c.slz],
      [c.lx, s1, c.lz],
      under0,
      under0,
      under1,
      under1,
    );
    b.quad4(
      [a.srx, s0, a.srz],
      [a.rx, s0, a.rz],
      [c.rx, s1, c.rz],
      [c.srx, s1, c.srz],
      under0,
      under0,
      under1,
      under1,
    );
    b.quad(
      [a.slx, s0, a.slz],
      [a.slx, inside0, a.slz],
      [c.slx, inside1, c.slz],
      [c.slx, s1, c.slz],
      GIRDER_INSIDE,
    );
    b.quad(
      [a.srx, inside0, a.srz],
      [a.srx, s0, a.srz],
      [c.srx, s1, c.srz],
      [c.srx, inside1, c.srz],
      GIRDER_INSIDE,
    );
    b.quad(
      [a.slx, inside0, a.slz],
      [a.srx, inside0, a.srz],
      [c.srx, inside1, c.srz],
      [c.slx, inside1, c.slz],
      GIRDER_INSIDE,
    );
    for (const side of [-1, 1]) addWebDetail(b, t, i, side, finish, tones, joints.has(i));
  }
  for (const [isCap, i] of [
    [t.capStart, 0],
    [t.capEnd, t.n - 1],
  ] as const) {
    if (!isCap) continue;
    const e = edges(t, i);
    const up = shade(finish.side, tones[i]);
    const lo = shade(finish.side, tones[i] * low);
    b.quad4(
      [e.lx, t.soffit[i], e.lz],
      [e.rx, t.soffit[i], e.rz],
      [e.rx, t.top[i], e.rz],
      [e.lx, t.top[i], e.lz],
      lo,
      lo,
      up,
      up,
    );
  }
}

/** Folded flanges and transverse stiffeners on the outside of the steel box only.
 * The existing samples (about 5 m apart) keep the flanges joined around bends.
 * At each change of span a pair of bolted splice plates replaces a stiffener.
 * These are visual assumptions. The soffit, slot, track level and pier colliders stay put. */
function addWebDetail(
  b: Builder,
  t: TrackPlan,
  i: number,
  side: number,
  finish: ViaductFinish,
  tones: Float64Array,
  joint: boolean,
) {
  const edge = (k: number, height: number, out: number, along = 0) => {
    const w = side * ((side === 1 ? t.left[k] : t.right[k]) + out);
    return [
      t.x[k] - t.uz[k] * w + t.ux[k] * along,
      t.soffit[k] + height * (t.top[k] - t.soffit[k]),
      t.z[k] + t.ux[k] * w + t.uz[k] * along,
    ];
  };
  const start = side === 1 ? i : i + 1;
  const end = side === 1 ? i + 1 : i;
  for (const h of [0.025, 0.925]) {
    const tint = 1 - finish.grime * (1 - h);
    const a = shade(finish.side, tint * tones[start]);
    const c = shade(finish.side, tint * tones[end]);
    const lip = (k: number) => [
      edge(k, h, 0),
      edge(k, h + 0.007, 0.055),
      edge(k, h + 0.042, 0.055),
      edge(k, h + 0.05, 0),
    ];
    const p = lip(start),
      q = lip(end);
    const shadow = shade(finish.soffit, 0.8);
    b.quad(p[0], q[0], q[1], p[1], shadow);
    b.quad4(p[1], q[1], q[2], p[2], a, c, c, a);
    b.quad(p[2], q[2], q[3], p[3], finish.top);
    const capped = (k: number) => (k === 0 && t.capStart) || (k === t.n - 1 && t.capEnd);
    const closeStart = capped(start),
      closeEnd = capped(end);
    if (closeStart) b.quad(p[0], p[1], p[2], p[3], a);
    if (closeEnd) b.quad(q[3], q[2], q[1], q[0], c);
  }
  // The inspection path is on the girder itself. Strips folded at right angles keep
  // the rails visible from below and down the line, following the grade on both tracks.
  const rim = (k: number, rise: number, inset: number) => {
    const [x, , z] = edge(k, 1, -inset);
    return [x, t.top[k] + rise, z];
  };
  const guard = shade(finish.side, 0.94);
  for (const rise of [0.51, 1.01]) {
    b.quad(
      rim(start, rise, 0.048),
      rim(end, rise, 0.048),
      rim(end, rise + 0.046, 0.048),
      rim(start, rise + 0.046, 0.048),
      guard,
    );
    b.quad(
      rim(start, rise, 0.048),
      rim(start, rise, 0.092),
      rim(end, rise, 0.092),
      rim(end, rise, 0.048),
      finish.soffit,
    );
  }
  const posts = Math.max(1, Math.ceil(Math.hypot(t.x[i + 1] - t.x[i], t.z[i + 1] - t.z[i]) / 2.6));
  const last = i + 2 === t.n;
  for (let p = 0; p < posts + Number(last); p++) {
    const along = p / posts;
    const foot = (inset: number, shift: number, h: number) => {
      const a = rim(i, h, inset);
      const c = rim(i + 1, h, inset);
      return [
        a[0] + (c[0] - a[0]) * along + shift * t.ux[i],
        a[1] + (c[1] - a[1]) * along,
        a[2] + (c[2] - a[2]) * along + shift * t.uz[i],
      ];
    };
    b.quad(
      foot(0.067, -0.03, 0),
      foot(0.067, 0.03, 0),
      foot(0.067, 0.03, 1.055),
      foot(0.067, -0.03, 1.055),
      guard,
    );
    b.quad(foot(0.052, 0, 0), foot(0.11, 0, 0), foot(0.11, 0, 1.055), foot(0.052, 0, 1.055), guard);
  }
  const first = i === 0;
  if (first) return;
  const paint = {
    side: shade(finish.side, tones[i] * (joint ? 0.78 : 0.93)),
  };
  const plate = (along: number, half: number, depth: number) => {
    // Flanges close both ends, and the back is buried in the web.
    const strip = (h: number) => [
      edge(i, h, -0.018, along - half),
      edge(i, h, depth, along - half),
      edge(i, h, depth, along + half),
      edge(i, h, -0.018, along + half),
    ];
    const base = strip(0.075),
      head = strip(0.925);
    for (let j = 0; j < 3; j++) b.quad(base[j], base[j + 1], head[j + 1], head[j], paint.side);
  };
  if (!joint) {
    plate(0, 0.035, 0.094);
    return;
  }
  b.quad(
    edge(i, 0.08, 0.012, -0.04),
    edge(i, 0.08, 0.012, 0.04),
    edge(i, 0.92, 0.012, 0.04),
    edge(i, 0.92, 0.012, -0.04),
    GIRDER_INSIDE,
  );
  for (const offset of [-0.12, 0.12]) {
    plate(offset, 0.099, 0.052);
    for (const h of [0.15, 0.38, 0.62, 0.85]) {
      // A rivet has one continuous rounded normal field, not six flat faces.
      // Share the two rings across the cap and its four bevels.
      const k = b.pos.length / 3;
      for (const front of [false, true]) {
        const r = front ? 0.016 : 0.024;
        const d = front ? 0.067 : 0.05;
        const color = front ? finish.side : finish.soffit;
        for (const [a, v] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          b.pos.push(...edge(i, h + (v * r) / (t.top[i] - t.soffit[i]), d, offset + a * r));
          b.col.push(...color);
        }
      }
      for (let j = 0; j < 4; j++) {
        const p = k + j,
          q = k + ((j + 1) % 4);
        b.idx.push(p, q, q + 4, p, q + 4, p + 4);
      }
      b.idx.push(k + 4, k + 5, k + 6, k + 4, k + 6, k + 7);
    }
  }
}

/** How far a pier's round column rises over its arm (the cap the photos show). */
const PIER_CAP = 0.6;
/** Along-track thickness of a pier's arm and of the hangers under it. */
const ARM_WIDTH = 1.3;
const HANGER_LENGTH = 1.0;
/** Sides of the polygon a round column is drawn with. */
const COLUMN_SIDES = 14;

/** A pier leg as a post along the pier's arm (the collider's box, and the drawn column's place). */
function legPost(p: Pier, leg: Pier["legs"][number]): Post {
  const len = Math.hypot(p.bx - p.ax, p.bz - p.az) || 1;
  // The post's ux, uz is along the track: across the arm.
  return {
    x: leg.x,
    z: leg.z,
    bottom: leg.bottom,
    top: p.armTop + PIER_CAP,
    ux: -(p.bz - p.az) / len,
    uz: (p.bx - p.ax) / len,
    side: 0,
  };
}

/**
 * A monorail pier: round columns (a darker band at the foot), the arm (or 門形 beam) across the tracks
 * with its shaded underside, a hanger over each girder.
 */
function addPier(b: Builder, p: Pier, finish: ViaductFinish): void {
  const r = MONORAIL_PIER.value.column / 2;
  for (const leg of p.legs) {
    const top = p.armTop + PIER_CAP;
    const band = Math.min(leg.bottom + finish.baseBand, top);
    for (let k = 0; k < COLUMN_SIDES; k++) {
      const a0 = (k / COLUMN_SIDES) * Math.PI * 2;
      const a1 = ((k + 1) / COLUMN_SIDES) * Math.PI * 2;
      const [x0, z0] = [leg.x + Math.cos(a0) * r, leg.z + Math.sin(a0) * r];
      const [x1, z1] = [leg.x + Math.cos(a1) * r, leg.z + Math.sin(a1) * r];
      if (band > leg.bottom) {
        b.quad([x0, leg.bottom, z0], [x0, band, z0], [x1, band, z1], [x1, leg.bottom, z1], finish.pierBase);
        b.radial(leg.x, leg.z);
      }
      // Wound to face out (the material is two-sided and turns a back face's normal round).
      b.quad([x0, band, z0], [x0, top, z0], [x1, top, z1], [x1, band, z1], finish.pier);
      b.radial(leg.x, leg.z);
      // The cap: a low cone to the column's axis.
      b.quad(
        [x0, top, z0],
        [x1, top, z1],
        [leg.x, top + r * 0.6, leg.z],
        [leg.x, top + r * 0.6, leg.z],
        finish.top,
      );
    }
  }
  const post = legPost(p, { x: (p.ax + p.bx) / 2, z: (p.az + p.bz) / 2, bottom: p.armBottom });
  const len = Math.hypot(p.bx - p.ax, p.bz - p.az);
  const arm = { side: finish.pier, top: finish.top, bottom: finish.soffit };
  addBeam(b, p.ax, p.az, p.bx, p.bz, post.ux, post.uz, ARM_WIDTH / 2, p.armBottom, p.armTop, arm);
  if (len === 0) return;
  const hanger = { side: finish.pier, top: finish.pier, bottom: finish.soffit };
  for (const h of p.hangers) {
    const girder = MONORAIL_GIRDER.value.width / 2 - 0.15;
    const ax = h.x - h.ux * (HANGER_LENGTH / 2);
    const az = h.z - h.uz * (HANGER_LENGTH / 2);
    const bx = h.x + h.ux * (HANGER_LENGTH / 2);
    const bz = h.z + h.uz * (HANGER_LENGTH / 2);
    addBeam(b, ax, az, bx, bz, -h.uz, h.ux, girder, h.top - 0.05, p.armBottom + 0.05, hanger);
  }
}

/** A box along a → b, `half` to each side of it across (sx, sz), from `bottom` to `top`, by face. */
function addBeam(
  b: Builder,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  sx: number,
  sz: number,
  half: number,
  bottom: number,
  top: number,
  paint: { side: Rgb; top: Rgb; bottom: Rgb },
): void {
  const c = [
    [ax - sx * half, az - sz * half],
    [bx - sx * half, bz - sz * half],
    [bx + sx * half, bz + sz * half],
    [ax + sx * half, az + sz * half],
  ];
  for (let k = 0; k < 4; k++) {
    const [px, pz] = c[k];
    const [qx, qz] = c[(k + 1) % 4];
    b.quad([px, bottom, pz], [qx, bottom, qz], [qx, top, qz], [px, top, pz], paint.side);
  }
  b.quad(
    [c[0][0], top, c[0][1]],
    [c[1][0], top, c[1][1]],
    [c[2][0], top, c[2][1]],
    [c[3][0], top, c[3][1]],
    paint.top,
  );
  b.quad(
    [c[3][0], bottom, c[3][1]],
    [c[2][0], bottom, c[2][1]],
    [c[1][0], bottom, c[1][1]],
    [c[0][0], bottom, c[0][1]],
    paint.bottom,
  );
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

// ---------- embankments (railEmbankmentPlan.ts) ----------

/** A point `off` m to the left of an embankment track's sample i, at height y. */
function bankPoint(t: EmbankmentTrack, i: number, off: number, y: number): number[] {
  return [t.x[i] - t.uz[i] * off, y, t.z[i] + t.ux[i] * off];
}

/** Whether sample i starts (or ends) a drawn stretch that needs an end face. */
function bankCaps(t: EmbankmentTrack, i: number): { isStart: boolean; isEnd: boolean } {
  if (!t.run[i]) return { isStart: false, isEnd: false };
  const isStart = i === 0 ? !t.openStart : !t.run[i - 1];
  const isEnd = i === t.n - 1 ? !t.openEnd : !t.run[i + 1];
  return { isStart, isEnd };
}

/** How low an end face goes at sample i: the outer sides' feet, else into the ground under the track. */
function capBottom(t: EmbankmentTrack, i: number): number {
  let bottom = t.ground[i] - 0.5;
  if (t.outerL[i]) bottom = Math.min(bottom, t.bottomL[i]);
  if (t.outerR[i]) bottom = Math.min(bottom, t.bottomR[i]);
  return bottom;
}

/**
 * One embankment track: the formation (gravel beside the ballast, the sleepers' band, two rails) from
 * edge to edge, a retaining wall with its coping down to the street on a walled outer side, an edge
 * face into the ground on any other outer side, and end faces where a stretch stops.
 */
function addEmbankment(b: Builder, t: EmbankmentTrack): void {
  const coping = EMBANKMENT.value.coping;
  const bands: Array<[number, number, Rgb]> = [
    [-Infinity, -BALLAST_HALF, FORMATION],
    [-BALLAST_HALF, -SLEEPER_HALF, BALLAST],
    [-SLEEPER_HALF, SLEEPER_HALF, SLEEPERS],
    [SLEEPER_HALF, BALLAST_HALF, BALLAST],
    [BALLAST_HALF, Infinity, FORMATION],
  ];
  const along = new Float64Array(t.n);
  for (let i = 1; i < t.n; i++)
    along[i] = along[i - 1] + Math.hypot(t.x[i] - t.x[i - 1], t.z[i] - t.z[i - 1]);
  for (let i = 0; i + 1 < t.n; i++) {
    const j = i + 1;
    if (!t.run[i] || !t.run[j]) continue;
    const [y0, y1] = [t.top[i], t.top[j]];
    for (const [lo, hi, rgb] of bands) {
      const [a0, b0] = [Math.max(lo, -t.right[i]), Math.min(hi, t.left[i])];
      const [a1, b1] = [Math.max(lo, -t.right[j]), Math.min(hi, t.left[j])];
      if (b0 <= a0 || b1 <= a1) continue;
      b.quad(
        bankPoint(t, i, a0, y0),
        bankPoint(t, j, a1, y1),
        bankPoint(t, j, b1, y1),
        bankPoint(t, i, b0, y0),
        rgb,
      );
    }
    for (const at of [RAIL_AT, -RAIL_AT]) {
      const [l, r] = [at + RAIL_HALF, at - RAIL_HALF];
      const [h0, h1] = [y0 + RAIL_HEIGHT, y1 + RAIL_HEIGHT];
      b.quad(
        bankPoint(t, i, r, h0),
        bankPoint(t, j, r, h1),
        bankPoint(t, j, l, h1),
        bankPoint(t, i, l, h0),
        RAIL,
      );
      b.quad(
        bankPoint(t, i, l, y0),
        bankPoint(t, j, l, y1),
        bankPoint(t, j, l, h1),
        bankPoint(t, i, l, h0),
        RAIL,
      );
      b.quad(
        bankPoint(t, i, r, h0),
        bankPoint(t, j, r, h1),
        bankPoint(t, j, r, y1),
        bankPoint(t, i, r, y0),
        RAIL,
      );
    }
    for (const sign of [1, -1] as const) {
      const outer = sign === 1 ? t.outerL : t.outerR;
      if (!outer[i] || !outer[j]) continue;
      const half = sign === 1 ? t.left : t.right;
      const wall = sign === 1 ? t.wallL : t.wallR;
      const bottom = sign === 1 ? t.bottomL : t.bottomR;
      const [o0, o1] = [half[i] * sign, half[j] * sign];
      const [c0, c1] = [y0 + (wall[i] ? coping : 0), y1 + (wall[j] ? coping : 0)];
      const isWall = wall[i] || wall[j];
      if (!isWall) {
        b.quad(
          bankPoint(t, i, o0, bottom[i]),
          bankPoint(t, j, o1, bottom[j]),
          bankPoint(t, j, o1, c1),
          bankPoint(t, i, o0, c0),
          FORMATION,
        );
        continue;
      }
      // Graded by height over the foot: the street level is the bottom + FOOT_DEPTH.
      const tone = (y: number, foot: number): Rgb => {
        const k = Math.min(1, Math.max(0, (y - foot) / GRIME_HEIGHT));
        return [0, 1, 2].map(
          (c) => RETAINING_FOOT[c] + (RETAINING[c] - RETAINING_FOOT[c]) * k,
        ) as unknown as Rgb;
      };
      const [f0, f1] = [bottom[i] + 0.5, bottom[j] + 0.5];
      b.quad4(
        bankPoint(t, i, o0, bottom[i]),
        bankPoint(t, j, o1, bottom[j]),
        bankPoint(t, j, o1, c1),
        bankPoint(t, i, o0, c0),
        RETAINING_FOOT,
        RETAINING_FOOT,
        tone(c1, f1),
        tone(c0, f0),
      );
      // Expansion joints: a dark strip a hair out from the face where a panel ends.
      const [s0, s1] = [along[i], along[j]];
      for (let at = Math.ceil(s0 / WALL_PANEL) * WALL_PANEL; at < s1; at += WALL_PANEL) {
        const u = (at - s0) / (s1 - s0 || 1);
        const p = (k: number, d: number, y: number) => {
          const ix = t.x[i] + (t.x[j] - t.x[i]) * k;
          const iz = t.z[i] + (t.z[j] - t.z[i]) * k;
          const nx = -(t.uz[i] + (t.uz[j] - t.uz[i]) * k);
          const nz = t.ux[i] + (t.ux[j] - t.ux[i]) * k;
          const off = o0 + (o1 - o0) * k + 0.03 * sign;
          const ax = t.ux[i] * d;
          const az = t.uz[i] * d;
          return [ix + nx * off + ax, y, iz + nz * off + az];
        };
        const yb = bottom[i] + (bottom[j] - bottom[i]) * u;
        const yt = c0 + (c1 - c0) * u - 0.05;
        b.quad(
          p(u, -JOINT_HALF, yb),
          p(u, JOINT_HALF, yb),
          p(u, JOINT_HALF, yt),
          p(u, -JOINT_HALF, yt),
          WALL_JOINT,
        );
      }
      if (!wall[i] || !wall[j]) continue;
      // The coping: its top and its inner face down to the formation.
      const [n0, n1] = [o0 - 0.3 * sign, o1 - 0.3 * sign];
      b.quad(
        bankPoint(t, i, o0, c0),
        bankPoint(t, j, o1, c1),
        bankPoint(t, j, n1, c1),
        bankPoint(t, i, n0, c0),
        CONCRETE,
      );
      b.quad(
        bankPoint(t, i, n0, c0),
        bankPoint(t, j, n1, c1),
        bankPoint(t, j, n1, y1),
        bankPoint(t, i, n0, y0),
        RETAINING,
      );
    }
  }
  for (let i = 0; i < t.n; i++) {
    const { isStart, isEnd } = bankCaps(t, i);
    if (!isStart && !isEnd) continue;
    const bottom = capBottom(t, i);
    const [l, r] = [t.left[i], -t.right[i]];
    b.quad(
      bankPoint(t, i, r, bottom),
      bankPoint(t, i, l, bottom),
      bankPoint(t, i, l, t.top[i]),
      bankPoint(t, i, r, t.top[i]),
      RETAINING,
    );
  }
}

/** The embankments' formation quads in the cover index: lamps, 電柱 and trees keep off the track bed. */
function addBankCover(grid: Map<string, number[][]>, tracks: readonly EmbankmentTrack[]): void {
  for (const t of tracks) {
    for (let i = 0; i + 1 < t.n; i++) {
      if (!t.run[i] || !t.run[i + 1]) continue;
      const e0 = bankEdges(t, i);
      const e1 = bankEdges(t, i + 1);
      const q = [e0.lx, e0.lz, e1.lx, e1.lz, e1.rx, e1.rz, e0.rx, e0.rz];
      const xs = [q[0], q[2], q[4], q[6]];
      const zs = [q[1], q[3], q[5], q[7]];
      for (let cx = Math.floor(Math.min(...xs) / 8); cx <= Math.floor(Math.max(...xs) / 8); cx++)
        for (let cz = Math.floor(Math.min(...zs) / 8); cz <= Math.floor(Math.max(...zs) / 8); cz++) {
          const key = coverKey(cx * 8, cz * 8);
          const list = grid.get(key);
          if (list) list.push(q);
          else grid.set(key, [q]);
        }
    }
  }
}

/** The retaining walls and end faces, for their collider (indices from `base`). */
function bankWallMesh(tracks: readonly EmbankmentTrack[], base: number): { pos: number[]; idx: number[] } {
  const b = new Builder();
  const coping = EMBANKMENT.value.coping;
  for (const t of tracks) {
    for (let i = 0; i + 1 < t.n; i++) {
      const j = i + 1;
      if (!t.run[i] || !t.run[j]) continue;
      for (const sign of [1, -1] as const) {
        const wall = sign === 1 ? t.wallL : t.wallR;
        if (!wall[i] || !wall[j]) continue;
        const half = sign === 1 ? t.left : t.right;
        const bottom = sign === 1 ? t.bottomL : t.bottomR;
        const [o0, o1] = [half[i] * sign, half[j] * sign];
        b.quad(
          bankPoint(t, i, o0, bottom[i]),
          bankPoint(t, j, o1, bottom[j]),
          bankPoint(t, j, o1, t.top[j] + coping),
          bankPoint(t, i, o0, t.top[i] + coping),
          RETAINING,
        );
      }
    }
    for (let i = 0; i < t.n; i++) {
      const { isStart, isEnd } = bankCaps(t, i);
      if (!isStart && !isEnd) continue;
      const bottom = capBottom(t, i);
      const [l, r] = [t.left[i], -t.right[i]];
      b.quad(
        bankPoint(t, i, r, bottom),
        bankPoint(t, i, l, bottom),
        bankPoint(t, i, l, t.top[i]),
        bankPoint(t, i, r, t.top[i]),
        RETAINING,
      );
    }
  }
  return { pos: b.pos, idx: b.idx.map((k) => k + base) };
}
