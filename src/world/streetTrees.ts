import RAPIER from "@dimforge/rapier3d-compat";
import {
  BufferGeometry,
  type Camera,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  mergeGeometries,
  Mesh,
  type MeshStandardMaterial,
  type Object3D,
  type Quaternion,
  type Scene,
  type Texture,
  Vector2,
  Vector3,
} from "../gpu";
import { GLTFLoader } from "../gpu/gltf";
import {
  attribute,
  clamp,
  float,
  floor,
  fract,
  length as lengthOf,
  max,
  mix,
  normalViewGeometry,
  positionGeometry,
  positionLocal,
  select,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  varying,
  vec3,
  vec4,
} from "../gpu/shader";
import { MeshStandardNodeMaterial, type Node } from "../gpu";
import { GRAPHICS, QUALITY } from "../device";
import type { FrameWork } from "../game/frameWork";
import type { GraphicsSettings } from "../graphics";
import { log, warn } from "../log";
import { PROP_GROUPS } from "../physics/groups";
import { reanchorCollider } from "../physics/reanchor";
import { sharedDraco } from "../render/draco";
import { retireObject } from "../render/retire";
import type { RoadGraph, Segment } from "./roads";
import { postPart } from "./signClash/gather";
import type { ClashPart } from "./signClash/rules";
import { STREET_LIFT_M } from "./terrainSurface";
import { hedgeGround, planHedges, type PlazaBed, type Shrub } from "./plazaHedges";
import {
  BARK,
  CROWN_CLEAR,
  CYCLISTS_CLEAR,
  NIGHT_GLOW,
  SWAY,
  TREE_CLEARANCE,
  WALKERS_CLEAR,
} from "./streetTreeAssumptions";
import { TREE_FORMS, type LeafKind, type TreeForm } from "./streetTreeKinds";
import {
  heightUnderDecks,
  planStreetTreeSteps,
  treeScale,
  walkersLine,
  walkersWithoutPavement,
  type TreeInput,
  type TreePlan,
  type TreeSite,
} from "./streetTreePlan";
import { leavesOn, type Leaves } from "./streetTreeSeason";
import { PIT_NODE, TREE_MARKS, TREE_PIT, TREE_SPEC, treeNode } from "./streetTreeSpec";
import { relief } from "./streetWear";

/**
 * 街路樹 along the streets: the survey's own trees on the 都道 and added rows on the 国道 and the wide
 * 区道 (streetTreePlan.ts), six crown shapes at three levels of detail (public/models/street_trees.glb),
 * in the leaves of the day's season (streetTreeSeason.ts). knowledge/street-trees.md has the sources,
 * the assumptions and the measurements.
 *
 * How it is drawn: one InstancedMesh a form and level, all of one material. Each tree carries its
 * leaves' colour and share and its bark's as instance attributes; the model's second UV says what a vertex is
 * (wood, fine twigs, the planting pit, or a leaf card and its turn to fall), and the vertex shader folds a fallen
 * card into one point, so that a bare tree costs its wood alone. The cards are cut out by alpha test: they
 * write depth and are never blended or sorted. The same shader prunes each tree to its place: no leaf hangs
 * below `lift`, and over the lanes a tall tree's branches are folded up over CROWN_CLEAR's road, a low
 * one's drawn in to the kerb.
 */

export type StreetTreeQuality = GraphicsSettings["streetTrees"];

/** Per quality: how far each level of detail reaches and the shadows (m from the camera). */
export const TREE_LOD: Record<
  Exclude<StreetTreeQuality, "off">,
  { near: number; middle: number; far: number; pits: number; hasShadows: boolean }
> = {
  // Shadows of the near and the middle ones. The shadow map covers ±140 m round the car: the middle ones past
  // it cost the shadow pass their vertices (some 80 trees of 146 triangles) and nothing more.
  full: { near: 55, middle: 230, far: 900, pits: 120, hasShadows: true },
  simple: { near: 0, middle: 70, far: 260, pits: 40, hasShadows: false },
};
/** Trees within this of the camera are stood on the ground and asked whether a building is there (m). */
const SETTLE_RADIUS = 260;
const SETTLE_MS = 2000;
/** Main-thread time a frame for that (ms), and the trees it always gets through: 170 at once took 9 ms. */
const SETTLE_SLICE_MS = 0.8;
const SETTLE_LEAST = 4;
/** JARTIC's code of 普通自転車歩道通行可 (roads.ts Segment.rules). */
const PAVEMENT_CYCLING = 81;
/** Height of the trunk's collider (m): over the roof of every car. */
const TRUNK_SOLID = 3;
/**
 * Room for instances of a form at each level, and for the pits. Enough for every place measured
 * (knowledge/street-trees.md), for a mesh made anew builds its pipelines anew: it grows only as a
 * network is planted (`ensureRoom`), never while driving. The far level has room for the woods' trees
 * too (woodTrees.ts WOOD_REACH, most of them round evergreens): at 2,048 the woods round 日比谷 grew it
 * as the camera came, and the frame stood still while the new mesh was built.
 */
const CAPACITY: readonly [number, number, number] = [96, 512, 4096];
const PIT_CAPACITY = 1024;
const UNDERGROUND = new Matrix4().makeTranslation(0, -60, 0);
/** The fine twigs are drawn while a tree has less than this share of its leaves. */
const TWIGS_UNDER = 0.72;
/**
 * A leaf card's light: the model's shade (its second UV's y, 0 deep in the crown … 1 outside) from `least`
 * over `range`, and the leaves' colour gained by `gain` (linear).
 */
export const LEAF_LIGHT = { least: 0.2, range: 0.8, gain: 1.3 } as const;
/** What a tree's own number is multiplied by before its fraction gives its shade (BARK.spread). */
const OWN_SHADE_STRIDE = 13.7;
/** Where the cards of fallen leaves are folded to: one point, nothing to fill. */
const FOLDED = vec3(0, -60, 0);

export type StreetTreeDeps = {
  /** Where something stands at (x, z): the ground, a kerb up on a pavement. */
  groundAt: (x: number, z: number) => number | null;
  /** Open ground at (x, z) on `g`, not inside a building. */
  isOpen: (x: number, z: number, g: number) => boolean;
  isCut: (x: number, z: number) => boolean;
  /**
   * Whether an expressway deck stands over the trunk at (x, z) on `g`, or lies on the ground there (a ramp's
   * mouth). The plan leaves such trees out only once the decks are in the road graph; until then the
   * trunk stood in the ramp's lane while the city came in (round 3 on the Mac, 汐留). Absent: none.
   */
  isUnderDeck?: (x: number, z: number, g: number) => boolean;
  isPaving: (x: number, z: number) => boolean;
  /** How many pavement pieces are laid: the trees are set by the walkers' lines again when it changes. */
  pavingCount: () => number;
  /** Whether a bus stop's post stands within `reach` of (x, z); none until the bus network has loaded. */
  isByBusStop: (x: number, z: number, reach: number) => boolean;
  /** The day of the year shown (dayOfYear) with its part of the day. */
  day: () => number;
  /**
   * Whether a wood's tree may not stand at (x, z) though the ground is open there: a landmark's footprint
   * (its PLATEAU box is hidden, so nothing else says so), a street's carriageway. Absent: none.
   */
  isWoodBlocked?: (x: number, z: number) => boolean;
  /**
   * Trees were planted, moved, hidden or taken away at these places (the kerbside's things make way for
   * them): where each stood and where it stands. Why each, not the circle round the camera: some tree is
   * stood anew every 2 s of a drive, and the kerbside judged all its ~2,300 places there for it.
   */
  onChange?: (spots: readonly Spot[]) => void;
  /** The model's scene (the tests' stand-in; the game loads the glb). */
  model?: () => Promise<Object3D>;
};

/** A place on the ground (local x, z). */
type Spot = { x: number; z: number };
type Planting = TreeInput & { beds?: readonly PlazaBed[] };

type Tree = TreeSite & {
  /** Where the plan put it; x, z is where it stands, set aside from the walkers' line. */
  planned: Vector2;
  ground: number | null;
  isHidden: boolean;
  /** Its height by the decks round it, null where it cannot stand. */
  stands: number | null;
  collider: RAPIER.Collider | null;
};

/** Per instance: the leaves' colour and share; the bark's colour, with `lift` and the sway's phase; the kerb. */
const PER_TREE = ["treeLeaves", "treeWood", "treeKerb"] as const;
type Network = {
  graph: RoadGraph;
  /** The plan's answer to where a trunk may stand. */
  isFree: TreePlan["isFree"];
  /** walkersLine by street and side, until the pavements change. */
  walks: Map<string, number | null>;
};

type Level = { mesh: InstancedMesh; own: Record<(typeof PER_TREE)[number], InstancedBufferAttribute> };
type Levels = [Level, Level, Level];

/** Seconds, the wind, and the crown's and the leaves' sway (m), shared by every tree. */
const wind = { time: uniform(0), way: uniform(new Vector2(0.8, 0.6)), top: uniform(0), leaf: uniform(0) };
/**
 * The game's own camera. Why not TSL's cameraPosition: in the shadow pass that is the sun's, 600 m off, and
 * every leaf's shadow was drawn as fat as a far leaf.
 */
const eye = uniform(new Vector3());
/** The street's light on the crowns: 0 by day … NIGHT_GLOW. */
const glow = uniform(0);

/**
 * Lit diffusely only. Why: a crown's normals are those of one round body, not the cards' own, so many a
 * card faces away from the eye by its normal, where the Fresnel term is at its full: the sky's reflection
 * whitened the crowns' tops.
 */
class LeafMaterial extends MeshStandardNodeMaterial {
  override specularLit = false;

  override customProgramCacheKey(): string {
    return `${super.customProgramCacheKey()}:leaf`;
  }
}

// In trunk radii. A tree turns independently of its square pit, so any tip may face the nearest edge.
const ROOT_REACH = 1.75;

/** Low ridges running from inside the trunk into the soil. The near tree already rotates by its seed. */
function trunkRoots(radius: number): BufferGeometry {
  const pos: number[] = [];
  const barkUv: number[] = [];
  const marks: number[] = [];
  const faces: number[] = [];
  for (let k = 0; k < 5; k++) {
    const angle = k * ((Math.PI * 2) / 5) + Math.sin(4 * k) * 0.13;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const vertex = (along: number, across: number, height: number, u: number, v: number) => {
      pos.push(x * along - z * across, height, z * along + x * across);
      // Bark occupies cell (2, 2) of the four-by-four atlas. Keep the second UV's wood mark.
      barkUv.push(0.51 + 0.043 * (k + u), 0.51 + 0.23 * v);
      marks.push(0, 0.8);
    };
    const i = pos.length / 3;
    vertex(0.78, -0.6, -0.05, 0, 0.76);
    vertex(0.82, 0, radius * (2.4 + 0.45 * Math.cos(k)), 0.5, 0);
    vertex(1.39, Math.sin(k) * 0.1, radius * 0.77, 0.5, 0.64);
    vertex(0.78, 0.6, -0.05, 1, 0.76);
    const reach = ROOT_REACH - 0.1 * (1 - Math.cos(3 * k));
    const turn = Math.sin(2 * k) * 0.12;
    vertex(reach * Math.cos(turn), reach * Math.sin(turn), -0.05, 0.5, 1);
    faces.push(i, i + 1, i + 2, i, i + 2, i + 4, i + 2, i + 1, i + 3, i + 4, i + 2, i + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new Float32BufferAttribute(barkUv, 2));
  g.setAttribute("uv1", new Float32BufferAttribute(marks, 2));
  g.setIndex(faces);
  g.computeVertexNormals();
  return g;
}

/** The one material of every tree. */
function treeMaterial(atlas: Texture): MeshStandardNodeMaterial {
  const m = new LeafMaterial({ roughness: 0.88, metalness: 0, side: DoubleSide, alphaTest: 0.5 });
  const marks = uv(1);
  const order = marks.x;
  const shade = marks.y;
  const leaves = attribute<"vec4">("treeLeaves", "vec4");
  const wood = attribute<"vec4">("treeWood", "vec4");
  const kerb = attribute<"vec4">("treeKerb", "vec4");
  const isLeaf = step(TREE_MARKS.leafFrom / 2, order);
  const isPit = step(order, (TREE_MARKS.pit + TREE_MARKS.twig) / 2);

  // positionLocal has the instance's matrix in it by now: the world's frame, for the meshes stand at its origin.
  const isCrown = isLeaf.add(step(order, TREE_MARKS.twig / 2).sub(isPit));
  const over = positionLocal.y.sub(kerb.w);
  // Packed (packTree): whole, `lift` in tenths of a metre and TALL; after the point, the sway's phase.
  const whole = floor(wood.w);
  const isTall = step(TALL, whole);
  const lift = whole.sub(isTall.mul(TALL)).mul(0.1);
  const phase = fract(wood.w).mul(6.283);
  // How far past the kerb, over the lanes.
  const past = max(positionLocal.x.mul(kerb.x).add(positionLocal.z.mul(kerb.y)).sub(kerb.z), 0);
  const { road } = CROWN_CLEAR.value;
  // Nothing under `least`: what hung lower is folded up over it by an eighth, so that the cards do not all
  // lie in one plane.
  const cutAt = (least: Node<"float">) => max(over, least.add(least.sub(over).mul(0.12))).sub(over);
  // A tall tree is pruned up over the lanes, branches and all. The leaves alone keep to `lift` beside them:
  // bare twigs hide nothing, and their card's foot drawn up hung as a spike.
  const overLanes = smoothstep(0, 1, past).mul(isTall).mul(isPit.oneMinus());
  const raised = mix(cutAt(lift).mul(isLeaf), cutAt(float(road)), overLanes);
  // A low one, with nothing above to prune up to, is drawn in to the kerb. Why not the tall one too: a card
  // half under the cut and half over it was drawn out right across the street, 13 m of it on a ケヤキ 24 m wide.
  const low = smoothstep(road, road + 1.2, over).oneMinus();
  const drawnIn = past.mul(low).mul(isTall.oneMinus()).mul(isPit.oneMinus());
  const pruned = positionLocal.add(vec3(kerb.x.mul(drawnIn).negate(), raised, kerb.y.mul(drawnIn).negate()));

  const up = positionGeometry.y.mul(0.1);
  const bend = up.mul(up).mul(sin(wind.time.mul(1.1).add(phase)).mul(0.6).add(0.5));
  const flutter = sin(
    wind.time.mul(4.3).add(positionLocal.x.mul(2.1)).add(positionLocal.z.mul(1.7)).add(phase),
  );
  const push = bend.mul(wind.top).add(flutter.mul(wind.leaf).mul(isLeaf));
  const swayed = pruned.add(vec3(wind.way.x, 0, wind.way.y).mul(push));
  const isFallen = isLeaf.mul(step(leaves.w, order));
  // The fine twigs are for the bare crown: among the leaves they would only stick out of it.
  const isTwig = step(order, TREE_MARKS.twig / 2).sub(isPit);
  const isCovered = isTwig.mul(step(TWIGS_UNDER, leaves.w));
  const isFolded = isFallen.add(isCovered).greaterThan(0.5);
  m.positionNode = select(isFolded, FOLDED, swayed);
  // The shadows stand still: the map's texels are wider than the sway, and their edges only crawled.
  m.castShadowPositionNode = select(isFolded, FOLDED, pruned);

  const texel = texture(atlas, uv());
  // The cut-outs thin out in the mipmaps, where a leaf is averaged with the gap beside it: the farther, the
  // lower the cut. Why not in the texture: three builds the mipmaps of a glTF's image itself.
  const distance = varying(lengthOf(eye.sub(pruned)));
  const cover = texel.a.mul(clamp(distance.sub(12).div(90), 0, 1).mul(0.9).add(1));
  // No two boughs are alike: some are scorched by the asphalt's heat or eaten, and the green one beside them
  // is new; algae climb parts of the trunk's foot, and the road's dust greys it below the knee.
  // Slow waves over the crown, worked out at the corners: a texture read more would cost on every leaf.
  const at = positionGeometry.mul(vec3(1.9, 2.3, 2.1)).add(phase.mul(2.7));
  const waves = sin(at.x.add(sin(at.y).mul(1.3))).mul(sin(at.z.add(sin(at.x.mul(0.7)).mul(1.1))));
  const scorched = smoothstep(0.35, 0.95, waves).mul(0.5);
  const fresh = smoothstep(0.4, 0.95, waves.negate()).mul(0.22);
  const green = leaves.rgb.mul(shade.mul(LEAF_LIGHT.range).add(LEAF_LIGHT.least)).mul(LEAF_LIGHT.gain);
  const light = green.dot(vec3(0.3, 0.6, 0.1));
  const crown = mix(green.mul(fresh.add(1)), vec3(1.5, 1.05, 0.5).mul(light), scorched);
  const foot = clamp(over.mul(-0.8).add(1), 0, 1);
  const shaded = clamp(waves.mul(0.5).add(0.55), 0, 1);
  const bark = wood.rgb.mul(1.15).mul(waves.mul(0.16).add(0.96));
  const mossy = mix(bark, vec3(0.16, 0.2, 0.08), foot.mul(shaded).mul(0.55));
  const dusty = mix(mossy, vec3(0.24, 0.21, 0.17), clamp(over.mul(-2.2).add(1), 0, 1).mul(0.45));
  const tint = varying(mix(dusty, crown, isLeaf));
  const colour = texel.rgb.mul(select(isPit.greaterThan(0.5), vec3(0.72, 0.7, 0.66), tint));
  // The alpha in the colour: the shadow pass reads it from there (Renderer._getShadowNodes).
  // Trunks and pits are whole: near the tile's edge their mipmaps mix in the next tile's gaps.
  const isSolid = isCrown.add(isPit).lessThan(0.5).or(isPit.greaterThan(0.5));
  m.colorNode = vec4(colour, select(isSolid, float(1), cover));
  // Both sides of a card are lit as the crown's outside (the model's normals), not by their own facing.
  const barkHeight = texel.r.mul(0.012).mul(isCrown.add(isPit).oneMinus());
  m.normalNode = QUALITY.isMobile
    ? normalViewGeometry
    : relief(normalViewGeometry, barkHeight.mul(smoothstep(5, 26, distance).oneMinus()));
  // The street lights light the road alone (streetLights.ts): what of it reaches a crown, from below.
  m.emissiveNode = colour.mul(glow).mul(varying(clamp(float(1.15).sub(up.mul(0.9)), 0.12, 1)));
  return m;
}

/** Added to the packed lift of a tree tall enough to be pruned up over the lanes. */
const TALL = 1000;
/** The height from which it is (m): over CROWN_CLEAR's road there is a crown left. */
const TALL_FROM = 8;

/** A tree's prune and sway in one number, as treeMaterial unpacks them. */
export function packTree(tree: {
  lift: number;
  seed: number;
  height: number;
  stands: number | null;
}): number {
  const isTall = (tree.stands ?? tree.height) >= TALL_FROM;
  return (isTall ? TALL : 0) + Math.round(tree.lift * 10) + tree.seed * 0.99;
}

const BARK_OF: Partial<Record<LeafKind, keyof Omit<typeof BARK.value, "spread">>> = {
  plane: "plane",
  cherry: "cherry",
  magnolia: "pale",
  crape: "pale",
};

export class StreetTrees {
  /** Debug switch (window.__game.streetTrees.enabled): off hides the trees, the colliders stay. */
  enabled = true;
  private hiddenUntil = -Infinity;
  private hasFailed = false;
  private readonly loading: Promise<void>;
  private geometries: Record<TreeForm, [BufferGeometry, BufferGeometry, BufferGeometry]> | null = null;
  private material: MeshStandardNodeMaterial | null = null;
  private levels: Record<TreeForm, Levels> | null = null;
  private pits: Level | null = null;
  private pitShape: BufferGeometry | null = null;
  /** The network the trees were planned on, in its frame; null from a move of the origin to the next plan. */
  private network: Network | null = null;
  private trees: Tree[] = [];
  /**
   * The woods' trees round the camera (woodTrees.ts, setWoodsAsync): kept apart from the street trees,
   * for they are planned round the camera and not with a road network, and a new network must not drop them.
   */
  private woods: Tree[] = [];
  private shrubs: Shrub[] = [];
  private shrubQueue: Shrub[] = [];
  private readonly body: RAPIER.RigidBody;
  private pavingSeen = -1;
  private queue: Tree[] = [];
  /** Where something changed among the trees: told when the queue has run out (onChange). */
  private changed: Spot[] = [];
  private lastSettle = performance.now() - SETTLE_MS * 0.75;
  private isDirty = true;
  private isPrewarming = false;
  private lastFill = -Infinity;
  private filledDay = -Infinity;
  private readonly filledAt = new Vector3(Infinity, 0, Infinity);
  private quality: StreetTreeQuality = GRAPHICS.settings.streetTrees;

  constructor(
    private readonly scene: Scene,
    private readonly world: RAPIER.World,
    private readonly deps: StreetTreeDeps,
  ) {
    // At the origin for good: each collider is moved on its own (as the utility poles').
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.loading = this.load().catch((error: unknown) => {
      this.hasFailed = true;
      this.clear();
      warn("street_trees_model_failed", { error: String(error) });
    });
  }

  private async load(): Promise<void> {
    const root = await (this.deps.model ?? loadModel)();
    const meshOf = (name: string): Mesh => {
      const o = root.getObjectByName(name);
      if (!(o instanceof Mesh)) throw new Error(`street_trees.glb has no mesh ${name}`);
      return o;
    };
    const geometry = (form: TreeForm, lod: 0 | 1 | 2) => {
      const source = meshOf(treeNode(form, lod)).geometry as BufferGeometry;
      const near = lod === 0;
      return near ? mergeGeometries([source, trunkRoots(TREE_SPEC[form].trunk)]) : source;
    };
    this.geometries = Object.fromEntries(
      TREE_FORMS.map((form) => [form, [geometry(form, 0), geometry(form, 1), geometry(form, 2)]]),
    ) as Record<TreeForm, [BufferGeometry, BufferGeometry, BufferGeometry]>;
    const atlas = (meshOf(treeNode("cone", 0)).material as MeshStandardMaterial).map;
    if (!atlas) throw new Error("street_trees.glb has no texture");
    atlas.anisotropy = 4;
    this.material = treeMaterial(atlas);
    const geometries = this.geometries;
    this.levels = Object.fromEntries(
      TREE_FORMS.map((form) => [
        form,
        ([0, 1, 2] as const).map((lod) => this.level(geometries[form][lod], CAPACITY[lod])),
      ]),
    ) as Record<TreeForm, Levels>;
    this.pitShape = meshOf(PIT_NODE).geometry as BufferGeometry;
    this.pits = this.level(this.pitShape, PIT_CAPACITY);
    this.ensureRoom();
    for (const tree of this.all()) this.placeCollider(tree);
    this.isDirty = true;
  }

  /** The street trees and the woods' trees. */
  private all(): Tree[] {
    return this.woods.length > 0 ? [...this.trees, ...this.woods] : this.trees;
  }

  private level(shape: BufferGeometry, capacity: number): Level {
    // The shape's own buffers, with this mesh's instance attributes beside them.
    const geometry = new BufferGeometry();
    for (const name of ["position", "normal", "uv", "uv1"])
      geometry.setAttribute(name, shape.getAttribute(name));
    geometry.setIndex(shape.index);
    // Before anything draws it: a pipeline built without an attribute keeps zeros for it.
    const own = Object.fromEntries(
      PER_TREE.map((name) => [name, new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)]),
    ) as Level["own"];
    for (const name of PER_TREE) geometry.setAttribute(name, own[name]);
    const mesh = new InstancedMesh(geometry, this.material!, capacity);
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false; // instances stand all round the camera
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    return { mesh, own };
  }

  /** Larger meshes for the forms the network has more trees of than there is room for (none yet seen). */
  private ensureRoom(): void {
    const { levels, geometries } = this;
    if (!levels || !geometries) return;
    for (const form of TREE_FORMS) {
      const count = this.all().filter((t) => t.kind.form === form).length;
      const far = levels[form][2];
      if (count <= far.mesh.instanceMatrix.count) continue;
      levels[form][2] = this.level(geometries[form][2], 2 ** Math.ceil(Math.log2(count)));
      retireObject(far.mesh);
    }
  }

  ready(): Promise<void> {
    return this.loading;
  }

  /** Trees standing (not hidden), for the tests and the console. */
  get count(): number {
    return this.all().filter((t) => this.isStanding(t)).length;
  }

  /** The trunks' feet, for what must not stand on them. */
  feet(): Array<{ x: number; z: number }> {
    return this.all()
      .filter((t) => this.isStanding(t))
      .map(({ x, z }) => ({ x, z }));
  }

  /** The trunks within `reach` of (x, z); none while the trees are off. */
  trunksNear(x: number, z: number, reach: number): Array<{ x: number; z: number; radius: number }> {
    const isOff = this.quality === "off" || this.levels === null;
    if (isOff) return [];
    return this.all().filter((t) => Math.hypot(t.x - x, t.z - z) < reach && this.isStanding(t));
  }

  /** Everything planned, read-only, for the checks. */
  sites(): ReadonlyArray<Readonly<Tree>> {
    return this.all();
  }

  /**
   * The trunks standing near `at` as the clash rules' boxes (src/world/signClash, family "tree"), up to
   * where each tree is cut to: its crown over a street is where a crown hangs, so only the trunk is
   * judged. Not those further off: they stand where the plan has them until the camera comes near
   * (settleSome), which moves or hides them (580 of 585 in a carriageway were such, Mac 2026-12-22).
   */
  debugClashParts(at: { x: number; z: number }): ClashPart[] {
    const isSettled = (t: Tree) => Math.hypot(t.x - at.x, t.z - at.z) < SETTLE_RADIUS - 60;
    return this.all().flatMap((t, i) =>
      this.isStanding(t) && isSettled(t)
        ? [
            postPart(
              "tree",
              String(i),
              "trunk",
              { x: t.x, y: t.ground ?? 0, z: t.z },
              t.radius,
              t.stands ?? t.height,
            ),
          ]
        : [],
    );
  }

  /** Hide the trees for the next `ms` (the review views' hide, called every frame while a view is placed). */
  suppress(ms = 250): void {
    this.hiddenUntil = performance.now() + ms;
  }

  private get isShown(): boolean {
    const isOn = this.quality !== "off" || this.isPrewarming;
    return this.enabled && isOn && performance.now() > this.hiddenUntil;
  }

  private isStanding(tree: Tree): boolean {
    return !tree.isHidden && tree.ground !== null && tree.stands !== null;
  }

  /** `isCurrent`: asked once the plan is made; false (the origin moved, another network came) drops it. */
  rebuildAsync(
    graph: RoadGraph | null,
    input: Planting,
    work: FrameWork,
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    return work.run(this.rebuildSteps(graph, input, isCurrent));
  }

  /** The new plan is made while the trees of the last one stand; then they are swapped. */
  private *rebuildSteps(graph: RoadGraph | null, input: Planting, isCurrent: () => boolean): Generator<void> {
    if (!graph) {
      this.clear();
      return;
    }
    const t0 = performance.now();
    const plan = yield* planStreetTreeSteps(graph, input);
    const shrubs = yield* planHedges(input.beds ?? [], input.frame, graph, plan.isFree);
    const trees: Tree[] = [];
    for (const [i, site] of plan.trees.entries()) {
      if (i % 64 === 0) yield;
      const ground = this.footAt(site, site.x, site.z);
      trees.push({
        ...site,
        planned: new Vector2(site.x, site.z),
        ground,
        isHidden: this.deps.isCut(site.x, site.z),
        stands: ground === null ? site.height : heightUnderDecks(site, ground),
        collider: null,
      });
    }
    // Those by the camera as they will stand before they are shown: else each new network put them back for a
    // moment into the walkers' way and the buildings.
    const network: Network = { graph, isFree: plan.isFree, walks: new Map() };
    for (const tree of trees) {
      const isFar = Math.hypot(tree.x - this.filledAt.x, tree.z - this.filledAt.z) > SETTLE_RADIUS;
      if (isFar) continue;
      yield;
      if (!isCurrent()) return;
      this.settle(network, tree);
    }
    if (!isCurrent()) return;
    this.noteSwap(this.trees, trees);
    this.clear();
    this.network = network;
    this.trees = trees;
    this.shrubs = shrubs;
    this.shrubQueue = shrubs.slice();
    this.ensureRoom();
    for (const tree of trees) this.placeCollider(tree);
    this.pavingSeen = -1;
    log("street_trees_placed", {
      surveyed: plan.surveyed,
      added: plan.added,
      moved: plan.moved,
      pruned: plan.pruned,
      skipped: plan.skipped,
      underDeck: trees.filter((t) => t.stands === null).length,
      durationMs: Math.round(performance.now() - t0),
    });
  }

  /** Notes the trunks that only one of two plans has: most of a new plan's stand where the last one's did. */
  private noteSwap(before: readonly Tree[], after: readonly Tree[]): void {
    const keyOf = (t: Tree) => `${t.x.toFixed(2)},${t.z.toFixed(2)},${t.radius}`;
    const standing = (trees: readonly Tree[]) =>
      new Map(trees.filter((t) => this.isStanding(t)).map((t) => [keyOf(t), { x: t.x, z: t.z }]));
    const old = standing(before);
    const now = standing(after);
    for (const [key, spot] of old) if (!now.has(key)) this.changed.push(spot);
    for (const [key, spot] of now) if (!old.has(key)) this.changed.push(spot);
  }

  private clear(): void {
    for (const tree of this.trees) this.dropCollider(tree);
    this.trees = [];
    this.shrubs = [];
    this.shrubQueue = [];
    this.queue = [];
    this.network = null;
    this.isDirty = true;
    this.lastFill = -Infinity;
  }

  private dropCollider(tree: Tree): void {
    if (tree.collider) this.world.removeCollider(tree.collider, false);
    tree.collider = null;
  }

  /** The trunk alone is solid, a cylinder, which the accident judge reads as a post (main.ts hitKind). */
  private placeCollider(tree: Tree): void {
    this.dropCollider(tree);
    // Nothing solid may stand unseen.
    const isSeen = this.levels !== null && this.quality !== "off" && this.isStanding(tree);
    if (!isSeen || tree.ground === null) return;
    const height = Math.min(TRUNK_SOLID, tree.stands ?? 0);
    tree.collider = this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(height / 2, tree.radius)
        .setTranslation(tree.x, tree.ground + height / 2, tree.z)
        .setCollisionGroups(PROP_GROUPS),
      this.body,
    );
  }

  update(camera: Camera, now: number, windMps: number, night: number): void {
    eye.value.copy(camera.position);
    const quality = GRAPHICS.settings.streetTrees;
    if (quality !== this.quality) {
      const isTurned = (quality === "off") !== (this.quality === "off");
      this.quality = quality;
      this.isDirty = true;
      this.lastFill = -Infinity;
      if (isTurned)
        for (const tree of this.all()) {
          this.placeCollider(tree);
          this.changed.push({ x: tree.x, z: tree.z });
        }
    }
    if (this.hasFailed || !this.levels) return;
    const gust = Math.min(3, windMps / 5);
    wind.time.value = now / 1000;
    glow.value = NIGHT_GLOW.value * night;
    wind.top.value = SWAY.value.top * gust;
    wind.leaf.value = SWAY.value.leaf * Math.max(0.4, gust);
    const at = camera.position;
    const isSettleDue = quality !== "off" && now - this.lastSettle > SETTLE_MS;
    if (isSettleDue) {
      this.lastSettle = now;
      this.queueNear(at);
    }
    this.settleSome();
    const day = this.deps.day();
    const hasTurned = Math.abs(day - this.filledDay) > 0.25;
    const hasMoved = Math.hypot(at.x - this.filledAt.x, at.z - this.filledAt.z) > 5;
    const isFillDue = now - this.lastFill > 300 && (hasMoved || this.isDirty || hasTurned);
    if (isFillDue) {
      this.lastFill = now;
      this.fill(at, day);
    }
    const isShown = this.isShown;
    for (const { mesh } of this.every()) mesh.visible = isShown && mesh.count > 0;
  }

  private every(): Level[] {
    const { levels, pits } = this;
    if (!levels || !pits) return [];
    return [...TREE_FORMS.flatMap((form) => levels[form]), pits];
  }

  /** The height a trunk stands at: the pavement's, or the asphalt's where the street has no pavement mapped. */
  private footAt(site: TreeSite, x: number, z: number): number | null {
    const ground = this.deps.groundAt(x, z);
    if (ground === null) return null;
    const isOnAsphalt = site.isOnStreet && !this.deps.isPaving(x, z);
    return isOnAsphalt ? ground + STREET_LIFT_M : ground;
  }

  /** The trees near the camera, to be stood anew over the next frames. */
  private queueNear(at: Vector3): void {
    const paving = this.deps.pavingCount();
    if (paving !== this.pavingSeen) {
      this.pavingSeen = paving;
      this.network?.walks.clear();
    }
    // The woods' first: the queue is taken from its end, a slice of 0.8 ms a frame, and it is made anew every
    // SETTLE_MS. With the street trees first, a few thousand woods' trees by 明治神宮 would have used up every
    // slice before a street tree (by the walkers, a bus stop, a new pavement) was stood again.
    const isNear = (tree: Tree) => Math.hypot(tree.x - at.x, tree.z - at.z) < SETTLE_RADIUS;
    this.queue = [...this.woods.filter(isNear), ...this.trees.filter(isNear)];
    this.shrubQueue = this.shrubs.filter((p) => Math.hypot(p.x - at.x, p.z - at.z) < SETTLE_RADIUS);
  }

  private settleSome(): void {
    const { network, deps } = this;
    const hasNothing = !network && this.woods.length === 0;
    if (hasNothing) return;
    const t0 = performance.now();
    for (let n = 0; this.queue.length > 0; n++) {
      if (n >= SETTLE_LEAST && performance.now() - t0 > SETTLE_SLICE_MS) return;
      const tree = this.queue.pop()!;
      const before = { x: tree.x, z: tree.z };
      // A street tree waits for its network (the frame moved); a wood's needs none.
      const hasChanged = tree.isWood ? this.settleWood(tree) : network ? this.settle(network, tree) : false;
      if (!hasChanged) continue;
      this.placeCollider(tree);
      this.isDirty = true;
      this.changed.push(before);
      const hasMoved = tree.x !== before.x || tree.z !== before.z;
      if (hasMoved) this.changed.push({ x: tree.x, z: tree.z });
    }
    if (network) {
      while (this.shrubQueue.length > 0 && performance.now() - t0 < SETTLE_SLICE_MS) {
        const shrub = this.shrubQueue.pop()!;
        const g = hedgeGround(shrub, deps, (seg, side) => this.walkersOf(network, seg, side));
        const changed = shrub.ground !== g;
        if (changed) this.isDirty = true;
        shrub.ground = g;
      }
    }
    if (this.changed.length === 0) return;
    const spots = this.changed;
    this.changed = [];
    deps.onChange?.(spots);
  }

  /**
   * A tree on the ground as it has come in, clear of the walkers, out of the buildings. Whether anything
   * about it changed; its collider is the caller's.
   */
  private settle(network: Network, tree: Tree): boolean {
    const { deps } = this;
    const spot = this.besideWalkers(network, tree);
    const { x, z } = spot ?? { x: tree.planned.x, z: tree.planned.y };
    const hasMoved = Math.hypot(x - tree.x, z - tree.z) > 0.02;
    if (hasMoved) tree.isOnStreet = network.graph.carriagewaysAt(new Vector3(x, 0, z), 0).length > 0;
    const ground = this.footAt(tree, x, z);
    if (ground === null) return false;
    const isHidden =
      spot === null ||
      deps.isCut(x, z) ||
      (deps.isUnderDeck?.(x, z, ground) ?? false) ||
      deps.isByBusStop(x, z, TREE_CLEARANCE.value.busStop) ||
      !deps.isOpen(x, z, ground);
    const hasRisen = tree.ground === null || Math.abs(ground - tree.ground) > 0.03;
    const isSame = !hasMoved && !hasRisen && isHidden === tree.isHidden;
    if (isSame) return false;
    tree.x = x;
    tree.z = z;
    tree.ground = ground;
    tree.isHidden = isHidden;
    tree.stands = heightUnderDecks(tree, ground);
    return true;
  }

  /**
   * A wood's tree on the ground as it has come in, out of the buildings, the water and the streets. It is not
   * moved: the wood has room enough, and the grid's spot is where it is the same each time.
   */
  private settleWood(tree: Tree): boolean {
    const { deps } = this;
    const x = tree.planned.x;
    const z = tree.planned.y;
    const ground = this.footAt(tree, x, z);
    if (ground === null) return false;
    const isHidden =
      deps.isCut(x, z) ||
      (deps.isUnderDeck?.(x, z, ground) ?? false) ||
      (deps.isWoodBlocked?.(x, z) ?? false) ||
      !deps.isOpen(x, z, ground);
    const hasRisen = tree.ground === null || Math.abs(ground - tree.ground) > 0.03;
    const isSame = !hasRisen && isHidden === tree.isHidden;
    if (isSame) return false;
    tree.ground = ground;
    tree.isHidden = isHidden;
    tree.stands = heightUnderDecks(tree, ground);
    return true;
  }

  /**
   * The woods' trees round the camera, in place of the last ones (main.ts plants them as the camera moves).
   * Those near the camera are stood before they are shown, as a new network's street trees.
   */
  setWoodsAsync(
    sites: readonly TreeSite[],
    work: FrameWork,
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    return work.run(this.woodSteps(sites, isCurrent));
  }

  private *woodSteps(sites: readonly TreeSite[], isCurrent: () => boolean): Generator<void> {
    const woods: Tree[] = [];
    for (const [i, site] of sites.entries()) {
      if (i % 64 === 0) yield;
      const ground = this.footAt(site, site.x, site.z);
      woods.push({
        ...site,
        planned: new Vector2(site.x, site.z),
        ground,
        isHidden: this.deps.isCut(site.x, site.z) || (this.deps.isWoodBlocked?.(site.x, site.z) ?? false),
        stands: ground === null ? site.height : heightUnderDecks(site, ground),
        collider: null,
      });
    }
    for (const [i, tree] of woods.entries()) {
      const isFar = Math.hypot(tree.x - this.filledAt.x, tree.z - this.filledAt.z) > SETTLE_RADIUS;
      if (isFar) continue;
      if (i % 8 === 0) yield;
      if (!isCurrent()) return;
      this.settleWood(tree);
    }
    if (!isCurrent()) return;
    this.noteSwap(this.woods, woods);
    for (const tree of this.woods) this.dropCollider(tree);
    this.woods = woods;
    this.ensureRoom();
    for (const tree of woods) this.placeCollider(tree);
    this.isDirty = true;
  }

  /**
   * Where a tree stands so that the people on the pavement pass it: to the kerb's side of their line, else beyond
   * it; null where there is room for neither. Where PLATEAU maps no pavement they walk beyond the 幅員 or
   * just inside its edge (SidewalkNetwork.besideCarriageway), and the tree keeps to the lanes' side of that.
   */
  private besideWalkers(network: Network, tree: Tree): { x: number; z: number } | null {
    const { graph, isFree } = network;
    const planned = { x: tree.planned.x, z: tree.planned.y };
    const { seg, side, radius } = tree;
    if (!seg) return planned;
    const { isPaving } = this.deps;
    const on = graph.nearestOn(seg, new Vector3(planned.x, 0, planned.z));
    const { pos, dir } = graph.sample(seg, on.s);
    const at = (lateral: number) => ({
      x: pos.x + dir.z * side * lateral,
      z: pos.z - dir.x * side * lateral,
    });
    const lateral = on.lateral * side;
    const walkers = WALKERS_CLEAR.value + radius;
    const line = this.walkersOf(network, seg, side);
    if (line === null) {
      const { inside: edge, beyond } = walkersWithoutPavement(seg);
      const isClear = lateral <= edge - walkers || lateral >= beyond + walkers;
      if (isClear) return planned;
      const inside = at(edge - walkers);
      // No room inside: they are as likely to walk beyond it.
      return isFree(inside.x, inside.z, radius) ? inside : planned;
    }
    const hasCyclists = seg.rules.some(
      (rule) => rule.code === PAVEMENT_CYCLING && (rule.side === undefined || rule.side === side),
    );
    const kerbward = walkers + (hasCyclists ? CYCLISTS_CLEAR.value : 0);
    const isClear = lateral <= line - kerbward || lateral >= line + walkers;
    if (isClear) return planned;
    for (const to of [line - kerbward, line + walkers]) {
      const spot = at(to);
      const isPaved = [-0.2, 0.2].every((d) => {
        const p = at(to + d);
        return isPaving(p.x, p.z);
      });
      if (isPaved && isFree(spot.x, spot.z, radius)) return spot;
    }
    return null;
  }

  private walkersOf({ graph, walks }: Network, seg: Segment, side: 1 | -1): number | null {
    const key = `${seg.id}:${side}`;
    let line = walks.get(key);
    if (line === undefined) {
      line = walkersLine(graph, this.deps.isPaving, seg, side);
      walks.set(key, line);
    }
    return line;
  }

  /** Sort the trees near the camera into the levels of detail, in the leaves of `day`. */
  private fill(at: Vector3, day: number): void {
    const { levels, pits } = this;
    if (!levels || !pits) return;
    this.isDirty = false;
    this.filledAt.copy(at);
    this.filledDay = day;
    const lod = this.quality === "off" ? null : TREE_LOD[this.quality];
    const counts = new Map<Level, number>(this.every().map((level) => [level, 0]));
    const take = (level: Level): number | null => {
      const n = counts.get(level)!;
      if (n >= level.mesh.instanceMatrix.count) return null;
      counts.set(level, n + 1);
      return n;
    };
    const matrix = new Matrix4();
    const size = new Vector3();
    const leaves: Leaves = { share: 0, colour: new Color() };
    const bark = new Color();
    for (const tree of lod ? this.all() : []) {
      if (!lod || !this.isStanding(tree)) continue;
      const ground = tree.ground ?? 0;
      const d = Math.hypot(tree.x - at.x, tree.z - at.z);
      if (d > lod.far) continue;
      const wanted = d < lod.near ? 0 : d < lod.middle ? 1 : 2;
      // A level with no room left hands on to the coarser one.
      let level = levels[tree.kind.form][wanted];
      let i = take(level);
      for (let k = wanted + 1; i === null && k < 3; k++) {
        level = levels[tree.kind.form][k as 1 | 2];
        i = take(level);
      }
      if (i === null) continue;
      const scale = treeScale(tree.kind, tree.stands ?? tree.height, tree.spread);
      matrix.makeRotationY(tree.seed * Math.PI * 2).scale(size.set(scale.across, scale.up, scale.across));
      matrix.setPosition(tree.x, ground, tree.z);
      level.mesh.setMatrixAt(i, matrix);
      leavesOn(tree.kind.leaf, day, tree.seed, leaves);
      const own = 1 + (((tree.seed * OWN_SHADE_STRIDE) % 1) - 0.5) * 2 * BARK.value.spread;
      const { r, g, b } = leaves.colour;
      level.own.treeLeaves.setXYZW(i, r * own, g * own, b * own, leaves.share);
      bark.setHex(BARK.value[BARK_OF[tree.kind.leaf] ?? "plain"]);
      level.own.treeWood.setXYZW(i, bark.r * own, bark.g * own, bark.b * own, packTree(tree));
      const { kerb } = tree;
      if (kerb) {
        // From where it was planned: the kerb stays where it is when the tree is set aside of the walkers.
        const edge = tree.planned.x * kerb.x + tree.planned.y * kerb.z + kerb.d;
        level.own.treeKerb.setXYZW(i, kerb.x, kerb.z, edge, ground);
      } else level.own.treeKerb.setXYZW(i, 0, 0, 1, ground);
      // A wood's tree has no 植樹桝.
      const needsPit = d < lod.pits && !tree.isWood;
      if (!needsPit) continue;
      // The collider follows surveyed girth. The drawn trunk and its roots scale with the crown.
      // Keep the same opening at middle distance so the kerb doesn't jump with the near mesh.
      const trunk = TREE_SPEC[tree.kind.form].trunk * scale.across;
      const wide = Math.max(1, (ROOT_REACH * trunk + 0.02) / (TREE_PIT.side / 2 - TREE_PIT.kerb));
      const wideningByRoad = wide > 1 && kerb !== null;
      if (wideningByRoad) {
        const clearance = kerb.d + (tree.planned.x - tree.x) * kerb.x + (tree.planned.y - tree.z) * kerb.z;
        const reachesLane = (TREE_PIT.side / 2) * wide > clearance;
        if (reachesLane) continue;
      }
      const n = take(pits);
      if (n === null) continue;
      pits.mesh.setMatrixAt(
        n,
        matrix
          .makeRotationY(tree.yaw)
          .scale(size.set(wide, 1, wide))
          .setPosition(tree.x, ground, tree.z),
      );
      pits.own.treeKerb.setXYZW(n, 0, 0, 1, ground);
    }
    // A low clipped evergreen uses just the crown of the middle-distance Small model.
    // Fill spare slots last, so the beds displace no street tree and add no solid obstacle.
    const shrubLevel = levels.small[1];
    const shrubReach = Math.min(120, lod?.middle ?? 0);
    for (const { x, z, ground, seed } of lod ? this.shrubs : []) {
      const far = Math.hypot(x - at.x, z - at.z) > shrubReach;
      if (ground === null || far) continue;
      const i = take(shrubLevel);
      if (i === null) break;
      const scale = 0.26 + seed * 0.025;
      matrix.makeRotationY(seed * 2 * Math.PI).scale(size.set(scale, 0.19 + seed * 0.013, scale));
      shrubLevel.mesh.setMatrixAt(i, matrix.setPosition(x, ground - 0.37, z));
      leavesOn("evergreen", day, seed, leaves);
      const { r, g, b } = leaves.colour;
      shrubLevel.own.treeLeaves.setXYZW(i, r, g, b, leaves.share);
      shrubLevel.own.treeWood.setXYZW(i, 0.26, 0.18, 0.11, seed * 0.99);
      shrubLevel.own.treeKerb.setXYZW(i, 0, 0, 1, ground);
    }
    for (const form of TREE_FORMS)
      levels[form].forEach(({ mesh }, k) => {
        mesh.castShadow = k < 2 && (lod?.hasShadows ?? this.isPrewarming);
      });
    for (const [level, count] of counts) this.finish(level, count);
  }

  private finish({ mesh, own }: Level, count: number): void {
    const isStandIn = count === 0 && this.isPrewarming;
    if (isStandIn) mesh.setMatrixAt(0, UNDERGROUND);
    mesh.count = isStandIn ? 1 : count;
    mesh.visible = this.isShown && mesh.count > 0;
    for (const a of [mesh.instanceMatrix, ...PER_TREE.map((name) => own[name])]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, mesh.count * a.itemSize);
      a.needsUpdate = true;
    }
  }

  /** Around precompile (main.ts): while on, every level keeps a tree underground, so that its pipelines are built. */
  setPrewarm(on: boolean): void {
    this.isPrewarming = on;
    this.isDirty = true;
    this.lastFill = -Infinity;
    if (on) this.fill(this.filledAt, this.deps.day());
  }

  /** What is drawn now, for the performance notes. */
  stats(): { drawCalls: number; triangles: number; instances: [number, number, number]; pits: number } {
    const instances: [number, number, number] = [0, 0, 0];
    const shown = this.every().filter(({ mesh }) => mesh.visible && mesh.count > 0);
    const triangles = shown.reduce(
      (sum, { mesh }) => sum + ((mesh.geometry.index?.count ?? 0) / 3) * mesh.count,
      0,
    );
    for (const form of TREE_FORMS)
      this.levels?.[form].forEach(({ mesh }, k) => {
        if (mesh.visible) instances[k as 0 | 1 | 2] += mesh.count;
      });
    const pits = this.pits?.mesh.visible ? this.pits.mesh.count : 0;
    return { drawCalls: shown.length, triangles, instances, pits };
  }

  reanchor(matrix: Matrix4, rotation: Quaternion): void {
    const p = new Vector3();
    const way = new Vector3(0, 0, 1).applyQuaternion(rotation);
    const yaw = Math.atan2(way.x, way.z);
    for (const tree of this.all()) {
      p.set(tree.planned.x, 0, tree.planned.y).applyMatrix4(matrix);
      tree.planned.set(p.x, p.z);
      p.set(tree.x, tree.ground ?? 0, tree.z).applyMatrix4(matrix);
      const lifted = p.y - (tree.ground ?? 0);
      tree.x = p.x;
      tree.z = p.z;
      if (tree.ground !== null) tree.ground = p.y;
      tree.overhead = {
        foot: tree.overhead.foot.map((y) => y + lifted),
        crown: tree.overhead.crown.map((y) => y + lifted),
      };
      if (tree.kerb) {
        way.set(tree.kerb.x, 0, tree.kerb.z).applyQuaternion(rotation);
        tree.kerb = { x: way.x, z: way.z, d: tree.kerb.d };
      }
      tree.yaw += yaw;
      if (tree.collider) reanchorCollider(tree.collider, matrix, rotation);
    }
    // The graph and the walkers' lines are of the old frame until the new network comes.
    this.network = null;
    this.shrubs = [];
    this.shrubQueue = [];
    this.queue = [];
    this.isDirty = true;
    this.lastFill = -Infinity;
  }
}

async function loadModel(): Promise<Object3D> {
  const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
  const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/street_trees.glb`);
  return gltf.scene;
}

/** The sizes the trees are scaled from, for the tests. */
export { TREE_SPEC };
