import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Mesh,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3,
  type Matrix4,
  type Scene,
} from "../gpu";
import { dropCutSteps } from "./groundCuts";
import {
  abs,
  attribute,
  cameraViewMatrix,
  clamp,
  cross,
  dot,
  float,
  fract,
  materialColor,
  materialRoughness,
  max,
  mix,
  normalize,
  normalView,
  positionWorld,
  select,
  smoothstep,
  texture,
  vec3,
  vec4,
} from "../gpu/shader";
import type { Node } from "../gpu";
import asphaltAlbedoUrl from "../../assets/road/textures/asphalt_albedo.jpg?url";
import asphaltNormalUrl from "../../assets/road/textures/asphalt_normal.jpg?url";
import asphaltRoughnessUrl from "../../assets/road/textures/asphalt_roughness.png?url";
import markingWearUrl from "../../assets/road/textures/marking_wear.png?url";
import { valueNoise } from "../render/shaderMath";
import { QUALITY } from "../device";
import { FrameWork } from "../game/frameWork";
import { roadGeometrySteps } from "./roadGeometrySteps";
import { updateRoadGeometry } from "./roadGeometry";
import { KerbLine } from "./kerbLine";
import { laneCentreOffset, laneLeftEdge, laneWidth as laneWidthOf, sectionOf } from "./laneChange";
import { SIGN, type AppliedRegulations, type LaneDirection } from "./regulations";
import {
  crossingGaps,
  MARKING,
  planCrosswalk,
  planMarkings,
  planStopLine,
  type MarkingBar,
} from "./roadMarkings";
import { leftOf, type RoadGraph, type Segment } from "./roads";
import {
  lateralAt,
  PAINT_LIFT,
  ribbonRows,
  ROAD_AREA_RAISE,
  rowsOnCreases,
  lineBase,
  type RibbonRow,
} from "./ribbon";
import { groundWear, wornGround, type GroundWear } from "./groundWear";
import { streetsOfPlace } from "./streetWear";
import { StreetMaterial, type StreetBase } from "./streetLights";
import type { Approach } from "./trafficControl";
import { pointOn, type PlacedCrossing } from "./levelCrossingPlace";
import { usesGroundSurface } from "./roadClass";
import { drawnGridOf, STREET_LIFT_M, type GridOf } from "./terrainSurface";
import { pavingOnCreases } from "./meshCreases";
import { densify, liftedHeights, roadAreaLampWidth, toLocalRing, type RoadAreaPolygon } from "./pavements";
import type { LocalFrame } from "../geo/frame";
import { retireObject } from "../render/retire";

// Wide carriageways are also split across their width: a single quad spanning 30 m sits
// tens of centimetres off the terrain in the middle, burying markings and letting the ground
// photo show through.
const ACROSS = 2.5;
const LIFT = STREET_LIFT_M;
const PAINT = PAINT_LIFT; // markings above the asphalt
/** A 踏切's crossing panel across the track (m): the gauge and about 0.55 m outside each rail. */
const CROSSING_PANEL_M = 2.2;
/** A 踏切's panels and rails are draped in pieces this long (m) at most. */
const RAIL_PIECE_M = 1.5;

/**
 * `st`: per vertex the street cross-section for the wet shading (streetLights.ts): lateral offset
 * from the centreline (left +), half width, lane width, and where lanes are counted from.
 */
type SurfacePart = { geometry: BufferGeometry; material: StreetMaterial; order: number };

type Builder = { pos: number[]; idx: number[]; uv?: number[]; st: number[] };
type WhitePaint = Builder & { barsByApproach: Map<Segment, MarkingBar[]> };

// 密粒度アスファルト textures (scripts/textures/asphalt_textures.py; 1 tile = 4 m), laid in world
// XZ so every street shares one seamless surface without per-road UVs (the road geometry has none).
const ASPHALT_TILE = 4;
const asphaltMap = (url: string, isColour: boolean): Texture => {
  const t = new TextureLoader().load(url);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  if (isColour) t.colorSpace = SRGBColorSpace;
  return t;
};
const asphaltAlbedo = asphaltMap(asphaltAlbedoUrl, true);
const asphaltBumps = asphaltMap(asphaltNormalUrl, false);
const asphaltRough = asphaltMap(asphaltRoughnessUrl, false);
// marking_wear.png: on the asphalt's grid and stones; R wear, G grime (B, the glass beads, unused).
const markingWear = asphaltMap(markingWearUrl, false);
const worldUv = positionWorld.xz.div(ASPHALT_TILE);
/**
 * `aStreet` (streetLights.ts): lateral offset (left +), half width, lane width, lane origin. On
 * PLATEAU's road areas (no cross-section) y is minus half their street's width (roadAreaLampWidth).
 */
const aStreet = attribute<"vec4">("aStreet", "vec4");

/**
 * Where tyres run, 0–1: ±0.85 m from each lane's centre, the band the wet shading puts its ruts in
 * (streetLights.ts hollow). 0 off the cross-section (the ◇ stripes carry no lane).
 */
function wheelPaths(): Node<"float"> {
  const laneWidth = max(aStreet.z, 1);
  const fromCentre = abs(fract(aStreet.x.sub(aStreet.w).div(laneWidth)).sub(0.5)).mul(laneWidth);
  const band = smoothstep(0.15, 0.45, abs(fromCentre.sub(0.85))).oneMinus();
  return select(aStreet.y.greaterThan(0.5), band, float(0));
}

/** m a mended trench is wide, and how far its near edge lies from the kerb. */
const TRENCH = 0.9;
const TRENCH_FROM_KERB = 1.5;

/**
 * The trench of a gas or water pipe along the street, filled with newer asphalt: `fill` 1 on it, `seam` 1 on the
 * bitumen along its two cuts. It begins and ends every few tens of metres. On the left of the centreline alone, as
 * pipes lie on one side; not on narrow streets, nor where there is no cross-section, nor on phones (a texture read).
 */
function trench(): { fill: Node<"float">; seam: Node<"float"> } {
  if (QUALITY.isMobile) return { fill: float(0), seam: float(0) };
  const inward = aStreet.y.sub(aStreet.x).sub(TRENCH_FROM_KERB);
  const isMended = smoothstep(0.5, 0.515, streetsOfPlace()).mul(smoothstep(3, 3.2, aStreet.y));
  const fill = smoothstep(0, 0.015, inward).mul(smoothstep(TRENCH, TRENCH - 0.015, inward));
  const fromCut = abs(abs(inward.sub(TRENCH / 2)).sub(TRENCH / 2));
  return { fill: fill.mul(isMended), seam: smoothstep(0.045, 0.025, fromCut).mul(isMended) };
}

/** The line of oil that engines drip along the middle of each lane, between the wheel paths. */
function oilLine(): Node<"float"> {
  const laneWidth = max(aStreet.z, 1);
  const fromCentre = abs(fract(aStreet.x.sub(aStreet.w).div(laneWidth)).sub(0.5)).mul(laneWidth);
  return select(aStreet.y.greaterThan(0.5), smoothstep(0.5, 0.05, fromCentre), float(0));
}

/**
 * The asphalt's colour with what does not repeat every 4 m: a 30–250 m variation, the wheel paths
 * darker (rubber, polished stones), the last 0.6 m by the kerb (路肩) lighter with dust, as seen on
 * Tokyo's streets, and its cracks, oil and mended places (groundWear.ts). Shared by the asphalt and the
 * worn paint over it.
 */
function asphaltColour(wear: GroundWear): Node<"vec3"> {
  const macro = valueNoise(positionWorld.xz.mul(0.033))
    .mul(0.6)
    .add(valueNoise(positionWorld.xz.mul(0.0041).add(7)).mul(0.4))
    .sub(0.5)
    .mul(0.14)
    .add(1);
  const kerb = select(
    aStreet.y.greaterThan(0.5),
    smoothstep(aStreet.y.sub(0.6), aStreet.y.sub(0.1), abs(aStreet.x)),
    float(0),
  );
  const mended = trench();
  const oil = oilLine().mul(wear.age.mul(0.16).add(0.04));
  const shade = macro
    .mul(wheelPaths().mul(-0.07).add(1))
    .mul(kerb.mul(0.08).add(1))
    .mul(oil.oneMinus())
    .mul(mended.fill.mul(-0.3).add(1));
  const worn = wornGround(texture(asphaltAlbedo, worldUv).rgb.mul(shade), wear);
  return mix(worn, vec3(0.014), mended.seam.mul(0.75));
}

/**
 * The asphalt's maps in world XZ, as the WebGL version laid them (its vertex shader set the map
 * UVs to xz / 4). The normal map's tangent frame is the one three derived from those UVs: u along
 * world +x, v along +z; built here in view space from the geometry normal (the normal stage).
 */
function asphaltBase(): StreetBase {
  const n = normalView;
  const east = cameraViewMatrix.mul(vec4(1, 0, 0, 0)).xyz;
  const t = normalize(east.sub(n.mul(dot(n, east))));
  const b = cross(t, n);
  const bump = texture(asphaltBumps, worldUv).xyz.mul(2).sub(1);
  const wear = groundWear();
  return {
    // The colour (no map on this material, so a vec3) times the albedo map, as map_fragment did.
    color: vec4(materialColor.rgb, 1).mul(vec4(asphaltColour(wear), 1)),
    // Tyres polish the wheel paths a little; bitumen and oil are smooth.
    roughness: materialRoughness
      .mul(texture(asphaltRough, worldUv).g)
      .mul(wheelPaths().mul(-0.08).add(1))
      .mul(wear.tar.mul(-0.35).add(1)),
    normal: normalize(t.mul(bump.x).add(b.mul(bump.y)).add(n.mul(bump.z))),
  };
}

/**
 * Painted lines and bars worn to the asphalt under them: the mask's wear, three times as much in
 * the wheel paths (stop lines and crosswalk bars wear there first; lane lines lie between them),
 * and dust in the paint's texture. Why not a texture per marking: the lines are geometry from the
 * MarkingPlan (knowledge/road-redesign-plan.md 9), and one world-space mask serves them all.
 */
function paintBase(): StreetBase {
  const mask = texture(markingWear, worldUv);
  const ground = groundWear();
  // Lines painted long ago are half gone, lines painted last year are not; and paint breaks where its ground does.
  const rubbed = clamp(mask.r.mul(wheelPaths().mul(1.8).add(0.55)).mul(ground.age.mul(1.3).add(0.6)), 0, 0.9);
  const wear = max(rubbed, ground.crack);
  const grime = mask.g
    .mul(-0.12)
    .add(1.04)
    .mul(mix(1, ground.tone, 0.6))
    .mul(ground.tar.mul(-0.5).add(1));
  const paint = vec3(materialColor as unknown as Node<"vec3">).mul(grime);
  return {
    // The numerals and the arrows are cut out of a picture: their alpha stays.
    color: vec4(mix(paint, asphaltColour(ground), wear), materialColor.a),
    roughness: mix(materialRoughness, texture(asphaltRough, worldUv).g, wear),
  };
}
const asphalt = new StreetMaterial("asphalt", {
  hasStreet: true,
  base: asphaltBase(),
  color: 0xffffff,
  roughness: 1,
  metalness: 0,
});
// Paint gets wet and lies in the same puddles as the asphalt under it.
const white = new StreetMaterial("paint", {
  hasStreet: true,
  base: paintBase(),
  color: 0xf2f2ee,
  roughness: 0.7,
  emissive: 0x222222,
});
// 規制標示 (はみ出し禁止, 進路変更禁止, 最高速度) are yellow (命令 別表第六).
const YELLOW = 0xf2b705;
const yellow = new StreetMaterial("paint", {
  hasStreet: true,
  base: paintBase(),
  color: YELLOW,
  roughness: 0.7,
  emissive: 0x221800,
});
// A 踏切's street: the rubber (or concrete) crossing panels, the rails flush with them and the
// flangeways beside the rails (railCrossingSurface).
const rubber = new StreetMaterial("paint", { color: 0x3b3a38, roughness: 0.9 });
const steel = new StreetMaterial("paint", { color: 0xb4b2ae, roughness: 0.3, metalness: 0.6 });
const groove = new StreetMaterial("paint", { color: 0x121212, roughness: 1 });
/** The road's own street materials, for the WebGPU compile check (scripts/qa/webgpu.mjs). */
export const ROAD_MATERIALS: readonly StreetMaterial[] = [asphalt, white, yellow, rubber, steel, groove];
const digitMaterials = new Map<number, StreetMaterial>();

/** 規制標示「最高速度」(105): yellow numerals stretched along the lane so drivers can read them. */
function digitsMaterial(limit: number): StreetMaterial {
  let m = digitMaterials.get(limit);
  if (m) return m;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 1024;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "#f2b705";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = "bold 190px sans-serif";
    g.scale(1, 4.2);
    g.fillText(String(limit), 128, 1024 / 4.2 / 2);
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  m = new StreetMaterial("paint", {
    hasStreet: true,
    base: paintBase(),
    map,
    alphaTest: 0.5,
    roughness: 0.7,
    emissive: 0x221800,
  });
  digitMaterials.set(limit, m);
  return m;
}

const arrowMaterials = new Map<string, StreetMaterial>();

/**
 * 規制標示「進行方向別通行区分」(111 / 命令 別表第六): white arrows in each lane, 5 m long, stem from
 * the near end and a head for each direction the lane allows. The canvas is drawn as seen by the
 * approaching driver: up = farther along the lane.
 */
function arrowMaterial(set: readonly LaneDirection[]): StreetMaterial {
  const key = set.toSorted().join(",");
  let m = arrowMaterials.get(key);
  if (m) return m;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 1024;
  const g = canvas.getContext("2d");
  if (g) {
    g.fillStyle = "#f2f2ee";
    g.strokeStyle = "#f2f2ee";
    g.lineWidth = 34;
    g.lineCap = "butt";
    g.lineJoin = "miter";
    const head = (x: number, y: number, angle: number) => {
      g.save();
      g.translate(x, y);
      g.rotate(angle);
      g.beginPath();
      g.moveTo(0, -150);
      g.lineTo(62, 0);
      g.lineTo(-62, 0);
      g.closePath();
      g.fill();
      g.restore();
    };
    const cx = 128;
    const has = (d: LaneDirection) => set.includes(d);
    // Stem from the near end.
    const top = has("through") ? 190 : 520;
    g.beginPath();
    g.moveTo(cx, 1010);
    g.lineTo(cx, top);
    g.stroke();
    if (has("through")) head(cx, 190, 0);
    for (const [d, side, slant] of [
      ["left", -1, false],
      ["right", 1, false],
      ["slight_left", -1, true],
      ["slight_right", 1, true],
    ] as const) {
      if (!has(d)) continue;
      // A branch bending off the stem toward its side, the head pointing that way.
      const y = slant ? 470 : 560;
      const x = cx + side * (slant ? 70 : 80);
      g.beginPath();
      g.moveTo(cx, y + 120);
      g.quadraticCurveTo(cx, y, x, y - (slant ? 60 : 0));
      g.stroke();
      head(x, y - (slant ? 60 : 0), side * (slant ? Math.PI / 4 : Math.PI / 2));
    }
    if (has("reverse")) {
      g.beginPath();
      g.arc(cx - 50, 520, 50, 0, Math.PI, true);
      g.stroke();
      head(cx - 100, 560, Math.PI);
    }
  }
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  m = new StreetMaterial("paint", {
    hasStreet: true,
    base: paintBase(),
    map,
    alphaTest: 0.5,
    roughness: 0.7,
    emissive: 0x222222,
  });
  arrowMaterials.set(key, m);
  return m;
}

/**
 * Streets from GSI road centrelines, draped on the terrain, with the markings MarkingPlan
 * (roadMarkings.ts) decides: 車道外側線, 中央線, 車線境界線, 横断歩道 and 停止線 (at JARTIC positions,
 * or synthesised at junction ends where the area has no JARTIC data). Drawn here as well: ◇ ahead
 * of crossings without signals, yellow 最高速度 numerals by the speed signs and the 進行方向別通行区分
 * arrows (標示, not 区画線: not in the plan yet).
 */
export class RoadSurface {
  private readonly meshes = new Map<StreetMaterial, Mesh>();
  /**
   * Whether the ground at a local (x, z) is cut away for the expressway (P9, groundCuts.ts): a
   * triangle whose middle is there is left out, so a street drawn over a cut does not lid it.
   */
  cutAt: ((x: number, z: number) => boolean) | null = null;
  /** The 踏切 on the streets (levelCrossingPlace.ts): their panels and rails are laid with the street. */
  levelCrossings: readonly PlacedCrossing[] = [];
  /**
   * The drawn ground's grid at a local (x, z) (terrainSurface.ts drawnGridOf): the painted lines get
   * a vertex on each of its creases (ribbon.ts rowsOnCreases), so they bend with the ground and do
   * not sink under the asphalt over a ridge (shape rule L5). Null: on their rows only.
   */
  gridOf: GridOf | null = null;
  kerb: KerbLine = KerbLine.none;

  constructor(
    private readonly scene: Scene,
    /** Height of the rendered ground at (x, z), or null if not loaded yet. */
    private readonly surfaceAt: (x: number, z: number) => number | null,
  ) {}

  rebuild(
    graph: RoadGraph | null,
    regs: AppliedRegulations | null = null,
    approaches: Approach[] = [],
  ): void {
    if (!graph) {
      this.clear();
      return;
    }
    const steps = this.prepareSteps(graph, regs, approaches);
    let result = steps.next();
    while (!result.done) result = steps.next();
    for (const _ of this.installSteps(result.value)) {
      /* synchronous compatibility path */
    }
  }

  prepare(
    graph: RoadGraph,
    regs: AppliedRegulations | null,
    approaches: Approach[],
    work: FrameWork,
    surfaceAt = this.surfaceAt,
  ): Promise<SurfacePart[]> {
    const draft = new RoadSurface(this.scene, surfaceAt);
    draft.gridOf = this.gridOf;
    draft.kerb = this.kerb;
    // The holes too: without them the streets the game lays (main.ts, always through here) lidded
    // 麻布台's cut from end to end, the car hidden under the asphalt (2026-12-13).
    draft.cutAt = this.cutAt;
    draft.levelCrossings = this.levelCrossings;
    return work.run(draft.prepareSteps(graph, regs, approaches));
  }

  private *prepareSteps(
    graph: RoadGraph,
    regs: AppliedRegulations | null,
    approaches: Approach[],
  ): Generator<void, SurfacePart[]> {
    const isSurveyed = regs?.hasMarkings ?? false;
    const road: Builder = { pos: [], idx: [], st: [] };
    const whites: WhitePaint = {
      pos: [],
      idx: [],
      st: [],
      barsByApproach: new Map(regs?.laneUse.map(({ seg }) => [seg, []])),
    };
    const yellows: Builder = { pos: [], idx: [], st: [] };
    const digits = new Map<number, Builder>();
    const arrows = new Map<string, { set: LaneDirection[]; b: Builder }>();
    // Longitudinal lines stop at crosswalks and where the street runs through another road's
    // carriageway (roadMarkings.ts crossingGaps, which the shape rule L3 measures too).
    const gaps = new Map<Segment, Array<[number, number]>>();
    const crosswalks = regs?.crossings ?? [];
    for (const seg of graph.segments) {
      if (!usesGroundSurface(seg.line)) continue;
      const list = yield* crossingGaps(graph, seg, crosswalks);
      if (list.length) gaps.set(seg, list);
      yield;
    }

    for (const seg of graph.segments) {
      if (!usesGroundSurface(seg.line)) continue;
      // Asphalt to the GSI 幅員's edge: where it includes the pavement, PLATEAU's pavements sit on
      // top (pavements.ts); the lanes and their lines take the carriageway inside it.
      yield* this.ribbon(road, graph, seg, 0, seg.length, 0, seg.line.width, 0);
      const plan = planMarkings(graph, seg, regs, this.kerb);
      // The asphalt's rows just laid: the lines keep above it where it sags between them.
      const half = seg.line.width / 2;
      const street = ribbonRows(graph, seg, 0, seg.length, { left: half, right: half });
      const cut = gaps.get(seg) ?? [];
      for (const l of plan.lines) {
        const b = l.colour === "yellow" ? yellows : whites;
        yield* this.longitudinal(b, graph, seg, l.from, l.to, l.offset, l.width, l.dash, cut, street);
      }
      yield* this.bars(whites, graph, seg, plan.bars);
    }
    if (regs && isSurveyed) yield* this.surveyed(whites, digits, graph, regs, approaches);
    const panels: Builder = { pos: [], idx: [], st: [] };
    const rails: Builder = { pos: [], idx: [], st: [] };
    const grooves: Builder = { pos: [], idx: [], st: [] };
    yield* this.railCrossingSurface(panels, rails, grooves, graph);
    // The 踏切's stop lines where no survey paints them (surveyed: with the other approaches').
    const isRailPainted = regs !== null && isSurveyed;
    if (!isRailPainted)
      for (const ap of approaches) {
        if (ap.kind !== "rail") continue;
        const sAt = ap.dir === 1 ? ap.at : ap.seg.length - ap.at;
        yield* this.bars(whites, graph, ap.seg, [planStopLine(ap.seg, sAt, ap.dir)]);
      }
    if (regs) yield* this.laneArrows(arrows, graph, regs, approaches, whites.barsByApproach);
    const parts: Array<[Builder, StreetMaterial, number]> = [
      [road, asphalt, 1],
      [whites, white, 2],
      [yellows, yellow, 2],
      [panels, rubber, 2],
      [grooves, groove, 2],
      [rails, steel, 2],
    ];
    for (const [limit, b] of digits) parts.push([b, digitsMaterial(limit), 2]);
    for (const { set, b } of arrows.values()) parts.push([b, arrowMaterial(set), 2]);
    const prepared: SurfacePart[] = [];
    for (const [b, mat, order] of parts) {
      if (this.cutAt) b.idx = yield* dropCutSteps(b.pos, b.idx, this.cutAt);
      if (b.idx.length === 0) continue;
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array(b.pos), 3));
      if (b.uv) g.setAttribute("uv", new BufferAttribute(new Float32Array(b.uv), 2));
      g.setAttribute("aStreet", new BufferAttribute(new Float32Array(b.st), 4));
      g.setIndex(b.idx);
      yield* roadGeometrySteps(g);
      prepared.push({ geometry: g, material: mat, order });
      yield;
    }
    return prepared;
  }

  *installSteps(parts: SurfacePart[]): Generator<void> {
    const used = new Set<StreetMaterial>();
    for (const { geometry: g, material: mat, order } of parts) {
      const mesh = this.meshes.get(mat) ?? new Mesh(new BufferGeometry(), mat);
      // Named for a pick of the view shooter (scripts/qa/views.ts --pick) to tell it from the kerbs.
      mesh.name = "road-surface";
      mesh.geometry = updateRoadGeometry(mesh.geometry, g);
      mesh.position.set(0, 0, 0);
      mesh.quaternion.identity();
      mesh.scale.set(1, 1, 1);
      used.add(mat);
      mesh.receiveShadow = true;
      mesh.renderOrder = order;
      this.scene.add(mesh);
      this.meshes.set(mat, mesh);
      yield;
    }
    for (const [mat, mesh] of this.meshes) {
      const obsolete = !used.has(mat);
      if (!obsolete) continue;
      retireObject(mesh);
      mesh.geometry.dispose();
      this.meshes.delete(mat);
    }
  }

  clear(): void {
    for (const m of this.meshes.values()) {
      retireObject(m);
      m.geometry.dispose();
    }
    this.meshes.clear();
  }

  reanchor(matrix: Matrix4): void {
    for (const mesh of this.meshes.values()) mesh.applyMatrix4(matrix);
  }

  /** A line along the street from s0 to s1, solid or dashed, interrupted at crosswalks. */
  private *longitudinal(
    b: Builder,
    graph: RoadGraph,
    seg: Segment,
    s0: number,
    s1: number,
    offset: number,
    width: number,
    dash: { length: number; gap: number } | null,
    cut: Array<[number, number]>,
    street: readonly RibbonRow[],
  ): Generator<void> {
    const pieces: Array<[number, number]> = [];
    if (dash)
      for (let s = s0; s + 1 < s1; s += dash.length + dash.gap)
        pieces.push([s, Math.min(s + dash.length, s1)]);
    else pieces.push([s0, s1]);
    for (let [a, z] of pieces) {
      for (const [c0, c1] of cut) {
        const isInside = a >= c0 && z <= c1;
        if (isInside) a = z;
        else if (a < c0 && z > c1) {
          yield* this.ribbon(b, graph, seg, a, c0, offset, width, PAINT, undefined, street);
          a = c1;
        } else if (a < c1 && z > c1) a = c1;
        else if (a < c0 && z > c0) z = c0;
      }
      yield* this.ribbon(b, graph, seg, a, z, offset, width, PAINT, undefined, street);
    }
  }

  /** Painted strips across the street (停止線, 横断歩道 bars) from the plan. */
  private *bars(b: WhitePaint, graph: RoadGraph, seg: Segment, bars: readonly MarkingBar[]): Generator<void> {
    // The previous junction's zebra may be synthetic. The surveyed crossings alone
    // would leave the repeat arrow on its stripes on short blocks (千葉・妙見通り).
    b.barsByApproach.get(seg)?.push(...bars);
    for (const bar of bars) yield* this.ribbon(b, graph, seg, bar.from, bar.to, bar.offset, bar.width, PAINT);
  }

  /** A strip `width` wide, centred `offset` metres left of the centreline, from s0 to s1. */
  private *ribbon(
    b: Builder,
    graph: RoadGraph,
    seg: Segment,
    s0: number,
    s1: number,
    offset: number,
    width: number,
    extraLift: number,
    uv?: { u: [number, number]; flip: boolean },
    /** A longitudinal line's street asphalt rows: the line bends at the ground's creases over them. */
    street?: readonly RibbonRow[],
  ): Generator<void> {
    // 0.1, not more: 停止線 are 0.45 m deep and must not be dropped as degenerate.
    if (s1 - s0 < 0.1) return;
    const onRows = ribbonRows(graph, seg, s0, s1, {
      left: Math.max(0, offset + width / 2),
      right: Math.max(0, width / 2 - offset),
    });
    // A line bends at the ground's creases and the asphalt's rows, above both (lineBase).
    const gridOf = street ? this.gridOf : null;
    const rows =
      gridOf && street
        ? rowsOnCreases(
            graph,
            seg,
            onRows,
            offset,
            gridOf,
            street.map((r) => r.s),
          )
        : onRows;
    const n = rows.length - 1;
    const cols = Math.max(1, Math.ceil(width / ACROSS));
    const base = b.pos.length / 3;
    const left = new Vector3();
    for (let i = 0; i <= n; i++) {
      const checkpoint = i % 32 === 0;
      if (checkpoint) yield;
      const row = rows[i];
      const { pos, dir, s } = row;
      for (let k = 0; k <= cols; k++) {
        // From the left edge (offset + width/2) to the right edge.
        const edge = offset + width / 2 - (width * k) / cols;
        leftOf(dir, lateralAt(row, edge), left);
        const x = pos.x + left.x;
        const z = pos.z + left.z;
        const y = gridOf && street ? lineBase(row, edge, this.surfaceAt, street) : this.surfaceAt(x, z);
        b.pos.push(x, (y ?? 0) + LIFT + extraLift, z);
        if (uv && b.uv) {
          const along = (s - s0) / (s1 - s0);
          b.uv.push(uv.u[0] + ((uv.u[1] - uv.u[0]) * k) / cols, uv.flip ? 1 - along : along);
        }
      }
    }
    // Lanes of a two-way street are counted out from the centreline, of a one-way from its right
    // edge line; the gutter (puddles) runs along the asphalt's edge.
    const isTwoWay = seg.oneway === 0;
    const half = seg.line.width / 2;
    const laneWidth = sectionOf(seg).laneWidth;
    const laneOrigin = isTwoWay ? 0 : -laneLeftEdge(seg);
    for (let i = 0; i <= n; i++)
      for (let k = 0; k <= cols; k++)
        b.st.push(offset + width / 2 - (width * k) / cols, half, laneWidth, laneOrigin);
    const row = cols + 1;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < cols; k++) {
        const a = base + i * row + k;
        // Winding chosen so faces point up (+Y).
        b.idx.push(a, a + 1, a + row, a + 1, a + row + 1, a + row);
      }
    }
  }

  /** JARTIC 横断歩道 / 停止線 / speed numerals, plus stop lines at signals JARTIC lacks. */
  private *surveyed(
    b: WhitePaint,
    digits: Map<number, Builder>,
    graph: RoadGraph,
    regs: AppliedRegulations,
    approaches: Approach[],
  ): Generator<void> {
    const signalStops = approaches.filter((a) => a.kind === "signal");
    for (const c of regs.crossings) {
      yield;
      yield* this.bars(b, graph, c.seg, planCrosswalk(c.seg, c.s, { graph, kerb: this.kerb }));
      // 横断歩道又は自転車横断帯あり (210): ◇ about 30 m and 50 m ahead of crossings without signals.
      const isSignalled = signalStops.some(
        (a) => a.a.clone().add(a.b).multiplyScalar(0.5).distanceTo(c.pos) < 30,
      );
      if (isSignalled) continue;
      for (const dir of [1, -1] as const) {
        const oneway = c.seg.oneway;
        if (oneway !== 0 && oneway !== dir) continue;
        const lane = oneway === 0 ? dir * laneCentreOffset(c.seg, 0, 1) : 0;
        for (const back of [30, 50]) {
          const s = c.s - dir * back;
          if (s < 3 || s > c.seg.length - 3) continue;
          yield* this.diamond(b, graph, c.seg, s, lane);
        }
      }
    }
    const lines = regs.stopLines.map((l) => ({ seg: l.seg, dir: l.dir, at: l.at }));
    for (const ap of approaches) {
      const isPainted = lines.some(
        (l) => l.seg === ap.seg && l.dir === ap.dir && Math.abs(l.at - ap.at) < 1.5,
      );
      if (!isPainted) lines.push({ seg: ap.seg, dir: ap.dir, at: ap.at });
    }
    for (const l of lines) {
      const s = l.dir === 1 ? l.at : l.seg.length - l.at;
      yield* this.bars(b, graph, l.seg, [planStopLine(l.seg, s, l.dir)]);
    }
    // 最高速度 numerals in each lane a few metres past the speed sign.
    for (const sign of regs.signs) {
      yield;
      if (sign.type !== SIGN.speed) continue;
      const seg = sign.seg;
      const lanes = seg.lanes;
      const laneWidth = laneWidthOf(seg, lanes);
      if (laneWidth < 2.2) continue; // too narrow for numerals
      const s0 = sign.s + sign.dir * 6;
      const s1 = s0 + sign.dir * 5;
      const [a, z] = s0 < s1 ? [s0, s1] : [s1, s0];
      if (a < 1 || z > seg.length - 1) continue;
      const builder = digits.get(sign.value) ?? { pos: [], idx: [], uv: [], st: [] };
      digits.set(sign.value, builder);
      for (let k = 0; k < lanes; k++) {
        // Lane centres measured left of the travel direction from the kerb side inwards.
        const offset = sign.dir * laneCentreOffset(seg, k, lanes);
        const width = Math.min(laneWidth - 0.6, 1.8);
        // u runs from the driver's left to right; v from near to far along the travel direction.
        const u: [number, number] = sign.dir === 1 ? [0, 1] : [1, 0];
        yield* this.ribbon(builder, graph, seg, a, z, offset, width, PAINT, { u, flip: sign.dir === -1 });
      }
    }
  }

  /**
   * 進行方向別通行区分 arrows in each lane of the designated approaches: ending 8 m before the stop
   * line and repeated 30 m further back, as typically painted.
   */
  private *laneArrows(
    arrows: Map<string, { set: LaneDirection[]; b: Builder }>,
    graph: RoadGraph,
    regs: AppliedRegulations,
    approaches: Approach[],
    barsByApproach: ReadonlyMap<Segment, readonly MarkingBar[]>,
  ): Generator<void> {
    for (const use of regs.laneUse) {
      yield;
      const seg = use.seg;
      const n = use.lanes.length;
      const laneWidth = laneWidthOf(seg, n);
      if (laneWidth < 2.2) continue;
      const stop = approaches.find((a) => a.seg === seg && a.dir === use.dir);
      const bars = barsByApproach.get(seg) ?? [];
      // A generated crossing and its stop line can extend well beyond the fallback 6 m
      // cut at either end of this block. Do not slide a repeat into the previous junction.
      let stopAt = stop ? stop.at : seg.length - 6;
      let first = 2;
      if (!regs.hasMarkings) {
        for (const bar of bars) {
          const isStop = bar.kind === "stop";
          if (!isStop) continue;
          const s = (bar.from + bar.to) / 2;
          const at = use.dir === 1 ? s : seg.length - s;
          const isAhead = at > seg.length / 2;
          if (isAhead) stopAt = Math.min(stopAt, at);
          else first = Math.max(first, at);
        }
      }
      for (const back of [8, 38]) {
        const far = stopAt - back;
        const near = far - 5;
        const isBeforeBlock = near < first;
        if (isBeforeBlock) continue;
        // Segment coordinates (s grows from → to); travel −1 runs the other way.
        const [a, z] = use.dir === 1 ? [near, far] : [seg.length - far, seg.length - near];
        // Do not clip a direction off the symbol, or move the arrow into the preceding
        // junction. A stop line on the opposite half of the road does not cover this row.
        const overlaps = bars.some(
          (bar) => bar.from < z && bar.to > a && (bar.kind === "crosswalk" || use.dir * bar.offset >= 0),
        );
        if (overlaps) continue;
        for (let k = 0; k < n; k++) {
          const set = use.lanes[k];
          const key = set.toSorted().join(",");
          const entry = arrows.get(key) ?? { set, b: { pos: [], idx: [], uv: [], st: [] } };
          arrows.set(key, entry);
          const offset = use.dir * laneCentreOffset(seg, k, n);
          const width = Math.min(laneWidth - 0.8, 1.4);
          const u: [number, number] = use.dir === 1 ? [0, 1] : [1, 0];
          yield* this.ribbon(entry.b, graph, seg, a, z, offset, width, PAINT, { u, flip: use.dir === -1 });
        }
      }
    }
  }

  /**
   * ◇ (210) centred at s, `offset` left of the centreline: one outline MARKING.diamondWidth across
   * (outer edge). Why not the two outlines of 別表第六's figure: the inner line is most likely the
   * figure's own outline of the painted band, not a second band (review W8).
   */
  private *diamond(b: Builder, graph: RoadGraph, seg: Segment, s: number, offset: number): Generator<void> {
    const { pos, dir } = graph.sample(seg, s);
    const corner = (along: number, across: number) =>
      pos
        .clone()
        .addScaledVector(dir, along)
        .add(leftOf(dir, offset + across));
    const line = MARKING.diamondLine;
    const across = (MARKING.diamondWidth - line) / 2;
    const along = across * (MARKING.diamondLength / MARKING.diamondWidth);
    const pts = [corner(along, 0), corner(0, across), corner(-along, 0), corner(0, -across)];
    for (let i = 0; i < 4; i++) yield* this.stripe(b, pts[i], pts[(i + 1) % 4], line);
  }

  /**
   * A 踏切's street (as a rule, for every placed crossing): across the carriageway and 0.3 m past it,
   * along each track, the crossing panel (CROSSING_PANEL_M wide), the two rails on it flush with the
   * road (the track's gauge, 1,067 mm where OSM gives none) and the flangeway inside each rail.
   * Draped on the surface in pieces of at most RAIL_PIECE_M, a little above the paint in that order.
   */
  private *railCrossingSurface(
    panels: Builder,
    rails: Builder,
    grooves: Builder,
    graph: RoadGraph,
  ): Generator<void> {
    for (const c of this.levelCrossings) {
      yield;
      const half = c.seg.line.width / 2;
      for (const t of c.tracks) {
        const centre = pointOn(graph, c.seg, t.s, 0);
        const reach = half / t.sin + 0.3;
        const gauge = (c.row.tracks.find((r) => r.gauge !== null)?.gauge ?? 1067) / 1000;
        const across = leftOf(t.dir, 1);
        const p = centre.clone().addScaledVector(t.dir, -reach);
        const q = centre.clone().addScaledVector(t.dir, reach);
        yield* this.band(panels, p, q, CROSSING_PANEL_M, PAINT * 0.4);
        for (const side of [1, -1]) {
          const off = (side * gauge) / 2;
          const rp = p.clone().addScaledVector(across, off);
          const rq = q.clone().addScaledVector(across, off);
          yield* this.band(rails, rp, rq, 0.07, PAINT * 1.2);
          const gp = p.clone().addScaledVector(across, off - side * 0.07);
          const gq = q.clone().addScaledVector(across, off - side * 0.07);
          yield* this.band(grooves, gp, gq, 0.065, PAINT * 0.8);
        }
      }
    }
  }

  /** A straight band between two points, draped on the surface in pieces, `lift` over the asphalt. */
  private *band(b: Builder, p: Vector3, q: Vector3, width: number, lift: number): Generator<void> {
    const d = q.clone().sub(p).setY(0);
    const length = d.length();
    if (length < 1e-3) return;
    d.divideScalar(length);
    const side = leftOf(d, width / 2);
    const pieces = Math.max(1, Math.ceil(length / RAIL_PIECE_M));
    const base = b.pos.length / 3;
    for (let i = 0; i <= pieces; i++) {
      const c = p.clone().addScaledVector(d, (length * i) / pieces);
      for (const sgn of [1, -1]) {
        const x = c.x + side.x * sgn;
        const z = c.z + side.z * sgn;
        b.pos.push(x, (this.surfaceAt(x, z) ?? 0) + LIFT + lift, z);
        b.st.push(0, 0, 1, 0);
      }
    }
    for (let i = 0; i < pieces; i++) {
      const a = base + i * 2;
      b.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    yield;
  }

  /** Straight painted stripe between two points, draped on the surface. */
  private *stripe(b: Builder, p: Vector3, q: Vector3, width: number): Generator<void> {
    const d = q.clone().sub(p).setY(0).normalize();
    const side = leftOf(d, width / 2);
    const base = b.pos.length / 3;
    for (const c of [p, q]) {
      for (const sgn of [1, -1]) {
        const x = c.x + side.x * sgn;
        const z = c.z + side.z * sgn;
        b.pos.push(x, (this.surfaceAt(x, z) ?? 0) + LIFT + PAINT, z);
        b.st.push(0, 0, 1, 0); // no cross-section: the shading uses its noise alone
      }
    }
    b.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    yield;
  }
}

/**
 * PLATEAU 道路 LOD2's carriageway and junction boxes (車道部・車道交差部) drawn as asphalt, in the
 * wards that have them: the street's real outline, the junction's real shape. The GSI ribbons stay
 * under it (ROAD_AREA_RAISE lower), so where PLATEAU has a gap or a street it does not cover, the
 * asphalt is still there; where the ribbon reaches past PLATEAU's carriageway, PLATEAU's raised
 * sidewalks lie over it as before. Cut along the drawn ground's creases like the pavements
 * (meshCreases.ts), so it lies on the terrain. Laid with the paving, when PLATEAU's tiles come:
 * the street network does not wait for them.
 */
export class RoadAreaSurface {
  private mesh: Mesh | null = null;
  /** As RoadSurface.cutAt: a triangle whose middle is cut away for the expressway is left out. */
  cutAt: ((x: number, z: number) => boolean) | null = null;
  /**
   * The GSI width (m) of the street nearest (x, z), or null: what the street lamps' average light
   * goes by on an area (roadAreaLampWidth). Absent: the area's own shape.
   */
  widthAt: ((x: number, z: number) => number | null) | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly surfaceAt: (x: number, z: number) => number | null,
  ) {}

  /** Triangles of asphalt laid by the last rebuild. */
  triangles = 0;

  /** Lay `areas` a slice a frame; false if `isStale` turned true before they went in (the old stay). */
  rebuildAsync(
    areas: readonly RoadAreaPolygon[],
    frame: LocalFrame,
    work: FrameWork,
    isStale: () => boolean = () => false,
  ): Promise<boolean> {
    return work.run(this.rebuildSteps(areas, frame, isStale));
  }

  rebuild(areas: readonly RoadAreaPolygon[], frame: LocalFrame): void {
    for (const _ of this.rebuildSteps(areas, frame, () => false)) {
      /* synchronous path for tests */
    }
  }

  reanchor(matrix: Matrix4): void {
    this.mesh?.applyMatrix4(matrix);
  }

  clear(): void {
    if (!this.mesh) return;
    retireObject(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh = null;
  }

  private *rebuildSteps(
    areas: readonly RoadAreaPolygon[],
    frame: LocalFrame,
    isStale: () => boolean,
  ): Generator<void, boolean> {
    const b: Builder = { pos: [], idx: [], st: [] };
    const gridOf = drawnGridOf(frame);
    for (const area of areas) {
      // The carriageway and the junction boxes: not the 島 (raised paving) nor LOD1's whole roads.
      const isAsphalt = area.kind === "carriageway" || area.kind === "junction";
      if (!isAsphalt) continue;
      yield;
      if (isStale()) return false;
      const outline = area.rings.map((r) => densify(toLocalRing(r, frame)));
      if (outline[0].length < 3) continue;
      // No cross-section, only how wide its street is, as a negative half width: the ruts, the kerb
      // band and the gutter read aStreet.y > 0.5 and stay off; the lamps' average light reads |y|.
      const half = roadAreaLampWidth(outline, area.kind, this.widthAt) / 2;
      const { pts: flat, tris } = pavingOnCreases(outline, gridOf);
      yield;
      const heights = liftedHeights(
        flat,
        tris,
        (x, z) => (this.surfaceAt(x, z) ?? 0) + LIFT + ROAD_AREA_RAISE,
      );
      const base = b.pos.length / 3;
      flat.forEach((p, i) => {
        b.pos.push(p.x, heights[i], p.y);
        b.st.push(0, -half, 0, 0);
      });
      for (const [i, j, k] of tris) {
        const [pa, pb, pc] = [flat[i], flat[j], flat[k]];
        const isUp = (pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y) > 0;
        const [u, v] = isUp ? [j, k] : [k, j];
        b.idx.push(base + i, base + u, base + v);
      }
    }
    if (this.cutAt) b.idx = yield* dropCutSteps(b.pos, b.idx, this.cutAt);
    if (isStale()) return false;
    this.triangles = b.idx.length / 3;
    if (b.idx.length === 0) {
      this.clear();
      return true;
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(b.pos), 3));
    g.setAttribute("aStreet", new BufferAttribute(new Float32Array(b.st), 4));
    g.setIndex(b.idx);
    yield* roadGeometrySteps(g);
    if (isStale()) return false;
    const mesh = this.mesh ?? new Mesh(new BufferGeometry(), asphalt);
    mesh.name = "road-areas";
    mesh.geometry = updateRoadGeometry(mesh.geometry, g);
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.set(1, 1, 1);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    this.scene.add(mesh);
    this.mesh = mesh;
    return true;
  }
}
