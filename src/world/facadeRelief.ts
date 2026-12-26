import {
  BoxGeometry,
  BufferAttribute,
  InstancedBufferAttribute,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  type Scene,
  type Vector3,
} from "../gpu";
import { cityGrid } from "./cityOrigin";
import { canopySupports } from "./canopyRelief";
import { facadeRule, S, USES, USAGES, type BuildingFacts } from "./districtRules";
import { hash, packFacade } from "./facadeData";
import { lightboxMaterial, physicalPanels } from "./facade";
import { HillsideShops, streetLevel, type Frontage, type Pavement } from "./hillsideShops";
import { KERBSIDE_SPEC } from "./kerbsideSpec";
import type { BoxPart } from "./chainSpotsPlan";
import { officeProfile, officeRuns, type OfficeRun, type OfficeTrim } from "./officeRelief";
import { boundaryHitsRect, isOverRoof, roofSides, type RoofShape, type RoofSide } from "./rooftopPlan";
import { addStationRelief, type StationTrim } from "./stationRelief";
import { weathered } from "./streetWear";
import { WALL_AC, wallAircon } from "./wallAircon";

// Metres, measured in the same projected axes as the 4 × 4 texture in facade.ts.
// Depth and profile are design choices, not measured dimensions of the building.
const BAY = 3.2;
const RANGE = 108;
// The slab remains visible beyond the façade details. A 21 cm canopy pier still
// covers a pixel at 140 m (720 px high, 54° vertical field of view).
const CANOPY_RANGE = 140;
const LIMIT = 12288;
const UNIT_LIMIT = 112;
const SIGN_LIMIT = 700;
type Panel = {
  at: number;
  y: number;
  height: number;
  width: number;
  unit: number;
  face: number;
  tint: number;
  layer: number;
};
const UNIT_RANGE = 42;
const GUARD_RANGE = 20;
const GUARD_LIMIT = 1200;
const GUARD_DEPTH = 0.088;
const OFFICE_RANGE = 82;
const OFFICE_LIMIT = 1440;
const METAL = [0x485159, 0x64594e, 0x7d8585, 0x3c4246, 0x787468];
const STONE = [0xcac0b0, 0xb8b8b5, 0xc1baaf, 0x9b9994, 0xb0a28e];
const CANVAS = [0x294945, 0x8a4738, 0x30475d, 0x876342, 0x464847];

type Block = { shape: RoofShape; seed: number; facts: BuildingFacts };
type Nearby = Block & { x: number; z: number; reach: number };
type Trim = "cap" | "fin" | "sill" | "awning" | "slab" | "rail" | "screen" | "drain";
export type Part = {
  kind: Trim | StationTrim | OfficeTrim | "column" | "columnFoot" | "columnHead";
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  colour: number;
  pitch?: number;
};
type Mount = { x: number; y: number; z: number };
export type ShopShade = Mount & { wide?: number; kind?: string; yaw?: number };
export type ChainBand = Pick<BoxPart, "x" | "z" | "fx" | "fz" | "w">;
type Front = {
  raised?: Frontage;
  panels?: Panel[];
  side: RoofSide;
  parts: Part[];
  projection?: number;
  units?: Mount[];
  guards?: Part[][];
  office?: OfficeRun[];
};
type Axis = { x: number; z: number };
type Origin = { x: number; z: number; east?: Axis; south?: Axis };

function projectSide({ ax, az, dx, dz }: RoofSide, origin: Origin) {
  const { east, south } = origin;
  const alongEast = east ? dx * east.x + dz * east.z : dx;
  const alongSouth = south ? dx * south.x + dz * south.z : dz;
  const alongZ = Math.abs(alongSouth) > Math.abs(alongEast);
  const axis = alongZ ? south : east;
  const offset = axis ? ax * axis.x + az * axis.z : alongZ ? az : ax;
  return { alongZ, slope: alongZ ? alongSouth : alongEast, zero: offset + (alongZ ? origin.z : origin.x) };
}

/** Shared by the joins of the cladding, the panes and the shop fascia, even around a corner. */
function divisions(side: RoofSide, origin: Origin, step: number, margin: number, offset = 0): number[] {
  const { length } = side;
  const { slope, zero } = projectSide(side, origin);
  const start = zero * Math.sign(slope);
  const rate = Math.abs(slope);
  const shift = offset * Math.sign(slope);
  const first = Math.ceil((start + margin * rate - shift) / step) * step + shift;
  const values: number[] = [];
  for (let pos = first; pos < start + (length - margin) * rate; pos += step) {
    values.push((pos - start) / rate);
  }
  return values;
}

// A flipped triangle at a corner can leave two edges pointing out of one joint and
// two into the next. Only reverse their common edge. Never bridge a gap, move a
// surveyed corner or change the outline used by roof equipment and collisions.
function repairWinding(edges: readonly number[]) {
  const partial = edges.length % 4 !== 0;
  if (partial) return null;
  const joints = new Map<string, number[]>();
  const key = (i: number) => `${edges[i]},${edges[i + 1]}`;
  for (let i = 0; i < edges.length; i += 2) {
    const point = key(i);
    const joint = joints.get(point);
    if (joint) joint.push(i);
    else joints.set(point, [i]);
  }
  let reversed: number | undefined;
  for (const joint of joints.values()) {
    const ambiguous = joint.length !== 2;
    if (ambiguous) return null;
    const bothStart = joint.every((i) => i % 4 === 0);
    if (!bothStart) continue;
    const multiple = reversed !== undefined;
    if (multiple) return null;
    reversed = joint.find((i) => joints.get(key(i + 2))!.every((end) => end % 4 === 2));
    if (reversed === undefined) return null;
  }
  if (reversed === undefined) return null;
  const [ax, az, bx, bz] = edges.slice(reversed, reversed + 4);
  const x = (ax + bx) / 2;
  const z = (az + bz) / 2;
  const scale = 0.01 / Math.hypot(bx - ax, bz - az);
  const nx = (bz - az) * scale;
  const nz = (ax - bx) * scale;
  const pointsIn = isOverRoof(edges, x + nx, z + nz) && !isOverRoof(edges, x - nx, z - nz);
  if (!pointsIn) return null;
  const corrected = edges.slice();
  corrected.splice(reversed, 4, bx, bz, ax, az);
  return roofSides(corrected);
}

/** High roof edges come from the actual, already cut, LOD1 triangles. The +90° normal points in. */
export function planFronts({ shape, facts, seed }: Block, origin: Origin, pavement?: Pavement): Front[] {
  if (shape.canopyHeight) {
    const sides = roofSides(shape.edges) ?? repairWinding(shape.edges);
    return sides ? canopySupports(shape, shape.canopyHeight, sides, pavement) : [];
  }
  const { tallM } = facts;
  const survey = shape.measuredHeight ? { ...facts, tallM: shape.measuredHeight } : facts;
  const rule = facadeRule(survey, hash(seed, 0x51), hash(seed, 0x5a0));
  const siding = rule.style === S.apartment_small;
  const tooSmall = tallM < (siding ? 2.8 : 4.9) || shape.area < 18 || tallM > shape.y - shape.base + 0.1;
  if (tooSmall) return [];
  const sides = roofSides(shape.edges) ?? repairWinding(shape.edges);
  if (!sides) return [];
  const { storeyM, shopFront, style } = rule;
  const home = USES[rule.use] === "home";
  const house = USAGES[facts.usage] === "住宅";
  const station = USES[rule.use] === "station";
  const curtain = style === S.office_glass;
  const office = officeProfile(survey, rule, seed, shape.area);
  const base = shape.y - tallM;
  const metal = METAL[Math.floor(hash(seed, 712) * METAL.length)];
  const stone = STONE[Math.floor(hash(seed, 713) * STONE.length)];
  const lip = 0.14 + 0.11 * hash(seed, 714);
  const fronts: Front[] = [];
  // Limit work on sawtooth factories. The longest sides hold the most recognisable details.
  const walls = sides
    .filter((s) => s.length >= 3.1)
    .toSorted((a, b) => b.length - a.length)
    .slice(0, 10);
  for (const side of walls) {
    const { ax, az, dx, dz, length } = side;
    const parts: Part[] = [];
    const mid = length / 2;
    const width = length - 0.2;
    const add = (
      kind: Part["kind"],
      at: number,
      y: number,
      out: number,
      w: number,
      h: number,
      d: number,
      colour: number,
      into = parts,
      pitch?: number,
    ) => {
      into.push({
        kind,
        x: ax + dx * at + dz * out,
        z: az + dz * at - dx * out,
        y: base + y + h / 2,
        width: w,
        height: h,
        depth: d,
        colour,
        pitch,
      });
    };
    const top = tallM - 0.22;
    const deep = house ? 0.41 : lip;
    add("cap", mid, top, deep / 2 - 0.05, length, 0.16, deep + 0.1, stone);
    add("cap", mid, top + 0.16, deep / 2, length, 0.06, deep + 0.14, metal);
    if (station) {
      addStationRelief(side, top, BAY, (step, margin) => divisions(side, origin, step, margin), add);
      fronts.push({ side, parts });
      continue;
    }
    const inset = Math.min(1.1, length * 0.12);
    const balcony =
      home &&
      !house &&
      length > 5.5 &&
      side.turnA > 0 &&
      side.turnB > 0 &&
      (style === S.apartment_balcony || side === walls[0] || side === walls[1]);
    // On a slope the high side can have an entire storey below the entrance.
    // Starting the fins one floor above the survey base would cut through its sign.
    const raised = shopFront ? streetLevel(side, base, top, storeyM, pavement) : undefined;
    const height = raised?.height ?? storeyM;
    const lift = (raised?.foot ?? base) - base;
    const basement = shopFront ? lift + height : 0.24;
    const bays = divisions(side, origin, BAY, 0.36);
    const rhythm = length > 68 ? 2 : 1;
    const isFramed = (!home || tallM >= 75) && top > basement + 0.3;
    if (isFramed) {
      const finH = top - basement;
      const finW = office?.finWidth ?? (curtain ? 0.084 : 0.16);
      const span = office?.finDepth ?? (curtain ? 0.24 : 0.125);
      const finish = office ? (office.ribs ? office.facing : office.metal) : curtain ? metal : stone;
      for (let i = 0; i < bays.length; i += rhythm) {
        const at = bays[i];
        add("fin", at, basement, span / 2 - 0.028, finW, finH, span + 0.06, finish);
      }
    }
    const withDrain = !curtain && length > 4.6;
    if (withDrain) {
      add("drain", 0.16, 0.32, 0.07, 0.085, top - 0.32, 0.11, metal);
      for (let y = 0.62; y < Math.min(top - 0.1, 28); y += storeyM)
        add("drain", 0.16, y, 0.062, 0.135, 0.055, 0.17, 0x696462);
    }
    // Clearance is measured to the bottom of the valance. At the closest normal
    // pedestrian view (about 3 m), its leading edge must also clear the sightline
    // to the letters at 0.75 storeys. A low shop gets just the upper cornice.
    const edge = lift + height * 0.656;
    const canopyFits = shopFront && edge - lift - 0.08 >= 2.12;
    if (canopyFits) {
      const breaks = [0.24, ...divisions(side, origin, 2 * BAY, 1.25), length - 0.24];
      const depth = 0.37 + hash(seed, 715) * 0.145;
      for (let i = 1; i < breaks.length; i++) {
        const span = breaks[i] - breaks[i - 1] - 0.12;
        const centre = (breaks[i] + breaks[i - 1]) / 2;
        const canvas = CANVAS[Math.floor(hash(seed, 200 + i) * CANVAS.length)];
        add("awning", centre, edge, depth / 2 - 0.025, span, 0.095, depth + 0.05, metal);
        add("awning", centre, edge - 0.07, depth, span, 0.17, 0.04, canvas);
        for (const end of [-1, 1])
          add(
            "awning",
            centre + end * (span / 2 - 0.16),
            edge - 0.08,
            depth * 0.38,
            0.055,
            0.08,
            depth * 0.82,
            metal,
          );
      }
    }
    // No diminishing staircase of balconies at the top of a tower. On tall walls the full-height
    // mullions carry the silhouette and the cladding carries the thin upper storey lines.
    const fullBalconies = balcony && tallM < 75;
    for (let floor = 1; floor * storeyM < top - 0.32; floor++) {
      const y = floor * storeyM;
      const overShop = raised && y < lift + height - 0.01;
      if (overShop) continue;
      const hasRoom = fullBalconies && y + 1.35 < top;
      if (!hasRoom) {
        const drawLine = floor < 12 || floor % 4 === 0;
        if (drawLine) {
          const ledge = office?.ledge ?? lip;
          const finish = office ? (office.ribs ? office.metal : office.facing) : curtain ? metal : stone;
          add("sill", mid, y - 0.09, ledge * 0.5 - 0.04, width, 0.155, ledge + 0.09, finish);
        }
        continue;
      }
      const span = length - 2 * inset;
      const depth = 0.76 + hash(seed, 716) * 0.23;
      add("slab", mid, y - 0.16, depth / 2 - 0.045, span, 0.18, depth + 0.09, stone);
      add("rail", mid, y + 0.08, depth - 0.07, span, 0.72, 0.082, stone);
      add("rail", mid, y + 1.04, depth - 0.07, span, 0.058, 0.084, metal);
      const posts = Math.ceil(span / 2.2);
      for (let i = 0; i <= posts; i++) {
        const at = inset + 0.04 + ((span - 0.08) * i) / posts;
        add("rail", at, y, depth - 0.07, 0.047, 1.04, 0.106, metal);
        const divider = i === 0 || i === posts || i % 3 === 0;
        if (divider)
          add(
            "screen",
            at,
            y + 0.02,
            (depth - 0.08) / 2,
            0.055,
            i === 0 || i === posts ? 1.05 : 1.77,
            depth - 0.08,
            stone,
          );
      }
    }
    // The dominant axis and bay phase must agree with the wall shader even on reversed, oblique edges.
    // A divider or the first storey's shop canopy already occupies that space on some walls.
    const units: Mount[] = [];
    if (siding) {
      const mounts = divisions(side, origin, BAY, WALL_AC.width / 2 + 0.24, BAY * WALL_AC.centre);
      const floors = fullBalconies ? 1 : 5;
      for (let floor = shopFront ? 1 : 0; floor < floors; floor++) {
        const y = (floor + WALL_AC.foot) * storeyM;
        const tooHigh = y + WALL_AC.height > top;
        if (tooHigh) break;
        for (const [i, at] of mounts.entries()) {
          const omit = mounts.length > 2 && hash(seed + i, 382 + floor) < 0.28;
          if (omit) continue;
          units.push({ x: ax + dx * at, z: az + dz * at, y: base + y });
        }
      }
    }
    // The ground floor of apartment_balcony already shows railings in the texture. Match the
    // original 128 × 140 cell, even where a corner cuts through it. A shop replaces that cell.
    const guards: Part[][] = [];
    const guarded = style === S.apartment_balcony && !shopFront;
    if (guarded) {
      const { slope: along } = projectSide(side, origin);
      const px = BAY / (128 * Math.abs(along));
      const py = storeyM / 140;
      const half = 60 * px;
      for (const centre of divisions(side, origin, BAY, -half, BAY / 2)) {
        const left = Math.max(centre - half, withDrain ? 0.24 : 0.04);
        const right = Math.min(centre + half, length - 0.04);
        const span = right - left;
        const isSliver = span < 0.4;
        if (isSliver) continue;
        const run: Part[] = [];
        const at = (left + right) / 2;
        add("rail", at, 52 * py, 0.04, span, 4 * py, 0.096, 0x969996, run);
        add("rail", at, 8 * py, 0.017, span, 36 * py, 0.044, 0x637682, run);
        add("rail", at, 4 * py, 0.036, span, 4 * py, 0.082, metal, run);
        // The first bar is at column 7. On a wall running backwards the last (119) is first.
        const first = centre - (along > 0 ? 57 : 55) * px;
        for (let i = 0; i < 15; i++) {
          const x = first + i * 8 * px;
          const fits = x >= left + px && x <= right - px;
          if (fits) add("rail", x, 7 * py, 0.052, 2 * px, 46 * py, 0.036, 0x90928e, run);
        }
        guards.push(run);
      }
    }
    const panels: Panel[] = [];
    if (shopFront) {
      const { alongZ, slope, zero } = projectSide(side, origin);
      const face = alongZ ? (dz > 0 ? 1 : 2) : dx < 0 ? 3 : 4;
      const packed = Math.fround(packFacade(style, rule.use, true, hash(seed, 0x7171)));
      // Complete names on both sides of corners, even where the city grid cuts a shop short.
      const breaks = [0.04, ...divisions(side, origin, 2 * BAY, 2.25), length - 0.04];
      for (let i = 1; i < breaks.length; i++) {
        const at = (breaks[i] + breaks[i - 1]) / 2;
        const projected = zero + slope * at;
        panels.push({
          at,
          y: base + lift + height * 0.83,
          height: height * 0.192,
          width: breaks[i] - breaks[i - 1] - 0.024,
          unit: Math.floor(projected / (2 * BAY)),
          face,
          tint: packed - Math.floor(packed),
          layer: style,
        });
      }
    }
    const projection = Math.max(
      fullBalconies ? 1.02 : 0,
      canopyFits ? 0.54 : 0,
      units.length ? WALL_AC.depth : 0,
      guards.length ? GUARD_DEPTH : 0,
    );
    const mainWall = length >= Math.min(30, walls[0].length * 0.84);
    fronts.push({
      side,
      parts,
      projection: Math.max(projection, panels.length ? 0.12 : 0),
      units,
      guards,
      office:
        office && !raised ? officeRuns(office, shape, side, bays, base, mainWall, add, pavement) : undefined,
      panels,
      raised: raised && { ...raised, packed: packFacade(style, rule.use, true, hash(seed, 0x7171)) },
    });
  }
  return fronts;
}

function distance({ ax, az, dx, dz, length }: RoofSide, eye: Vector3) {
  const x = eye.x - ax,
    z = eye.z - az;
  const along = Math.min(length, Math.max(0, x * dx + z * dz));
  return Math.hypot(x - dx * along, z - dz * along);
}

// A closed party wall may be just inside the neighbouring polygon. The perimeter test
// alone misses that case. Only query the small set of overlapping building bounds.
function obstructed({ side, projection }: Front, neighbours: Nearby[]) {
  if (!projection) return false;
  const { ax, az, dx, dz, length } = side;
  const x = ax + (dx * length) / 2 + (dz * projection) / 2;
  const z = az + (dz * length) / 2 - (dx * projection) / 2;
  const strip = { x, z, ux: dx, uz: dz, hx: length / 2 - 0.22, hz: projection / 2 };
  return neighbours.some(
    ({ shape }) => boundaryHitsRect(shape.edges, strip) || isOverRoof(shape.edges, x, z),
  );
}

/** One shadow caster for all trim. Keep a whole wall together when the instance budget is tight. */
export class FacadeRelief {
  private cache = new WeakMap<RoofShape, Front[]>();
  readonly mesh: InstancedMesh;
  readonly units: InstancedMesh;
  readonly panels: InstancedMesh;
  private readonly shopIds = new InstancedBufferAttribute(new Float32Array(SIGN_LIMIT * 4), 4);
  readonly hillside = new HillsideShops();
  constructor(
    scene: Scene,
    private readonly pavement?: Pavement,
  ) {
    scene.add(this.hillside.mesh);
    const material = new MeshStandardNodeMaterial({ roughness: 0.57, metalness: 0.18 });
    weathered(material, { dirt: 0.66, rust: 0.16, splash: false });
    const mesh = new InstancedMesh(new BoxGeometry(), material, LIMIT);
    mesh.name = "facade-relief";
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.setColorAt(0, new Color(0xffffff));
    mesh.instanceColor!.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.visible = false;
    mesh.count = 0;
    this.mesh = mesh;
    scene.add(mesh);
    const enamel = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.23 });
    weathered(enamel, { dirt: 0.53, rust: 0.12, splash: false });
    const units = new InstancedMesh(wallAircon(), enamel, UNIT_LIMIT);
    units.name = "facade-wall-units";
    units.instanceMatrix.setUsage(DynamicDrawUsage);
    units.frustumCulled = false;
    units.castShadow = units.receiveShadow = true;
    units.visible = false;
    units.count = 0;
    this.units = units;
    scene.add(units);
    const box = new BoxGeometry();
    const normals = box.getAttribute("normal");
    const face = Float32Array.from({ length: normals.count }, (_, i) => (normals.getZ(i) > 0.99 ? 1 : 0));
    box.setAttribute("printFace", new BufferAttribute(face, 1));
    box.setAttribute("shopId", this.shopIds.setUsage(DynamicDrawUsage));
    const panels = new InstancedMesh(box, lightboxMaterial(), SIGN_LIMIT);
    panels.name = "facade-lightboxes";
    panels.instanceMatrix.setUsage(DynamicDrawUsage);
    panels.frustumCulled = false;
    panels.castShadow = panels.receiveShadow = true;
    panels.visible = false;
    panels.count = 0;
    this.panels = panels;
    scene.add(panels);
  }

  reset() {
    this.cache = new WeakMap();
    this.mesh.visible = false;
    this.mesh.count = 0;
    this.units.visible = false;
    this.units.count = 0;
    this.panels.visible = false;
    this.panels.count = 0;
    physicalPanels.value = 0;
    this.hillside.finish();
  }

  fill(
    eye: Vector3,
    roofs: readonly Nearby[],
    blocked: (roof: Nearby) => boolean,
    shades: readonly ShopShade[] = [],
    bands: readonly ChainBand[] = [],
  ) {
    const visible: Array<{ front: Front; d: number; blocked: boolean; neighbours?: Nearby[] }> = [];
    const near = roofs.filter(
      (roof) =>
        Math.hypot(eye.x - roof.x, eye.z - roof.z) <=
        (roof.shape.canopyHeight ? CANOPY_RANGE : RANGE) + roof.reach + 1.1,
    );
    for (const roof of near) {
      // A survey camera or a third-person chase camera can be on the inner side
      // of a one-sided PLATEAU shell. Its closed fittings would hang in empty air.
      const insideShell =
        eye.y < roof.shape.y &&
        eye.y >= roof.shape.base &&
        (eye.x - roof.x) ** 2 + (eye.z - roof.z) ** 2 <= roof.reach ** 2 &&
        isOverRoof(roof.shape.edges, eye.x, eye.z);
      if (insideShell || blocked(roof)) continue;
      const fronts =
        this.cache.get(roof.shape) ??
        planFronts(roof, cityGrid(roof.shape.y - roof.facts.tallM + 2.5), this.pavement);
      this.cache.set(roof.shape, fronts);
      let neighbours: Nearby[] | undefined;
      for (const front of fronts) {
        const d = distance(front.side, eye);
        const outOfRange = d >= (roof.shape.canopyHeight ? CANOPY_RANGE : RANGE);
        if (outOfRange) continue;
        const needsClearance = front.projection || front.office?.length;
        if (needsClearance)
          neighbours ??= near.filter(
            (r) =>
              r !== roof &&
              r.shape.y > roof.shape.y - roof.facts.tallM + 2.3 &&
              (r.x - roof.x) ** 2 + (r.z - roof.z) ** 2 < (r.reach + roof.reach + 1.1) ** 2,
          );
        visible.push({ front, d, neighbours, blocked: neighbours ? obstructed(front, neighbours) : false });
      }
    }
    visible.sort((a, b) => a.d - b.d);
    const m = new Matrix4();
    const colour = new Color();
    const mesh = this.mesh;
    let n = 0;
    let signs = 0;
    let compressors = 0;
    let guardCount = 0;
    let officeCount = 0;
    for (const { front, blocked: sharedWall, neighbours } of visible) {
      const exceeds = n + front.parts.length > LIMIT;
      if (exceeds) break;
      const { ax, az, dx, dz, length } = front.side;
      const mounts = front.units ?? [];
      const hasUnits = !sharedWall && mounts.length > 0 && compressors < UNIT_LIMIT;
      if (hasUnits) {
        for (const { x, y, z } of mounts) {
          const full = compressors >= UNIT_LIMIT;
          if (full) break;
          const far = (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2 > UNIT_RANGE ** 2;
          if (far) continue;
          this.units.setMatrixAt(compressors++, m.set(-dx, 0, dz, x, 0, 1, 0, y, -dz, 0, -dx, z, 0, 0, 0, 1));
        }
      }
      // A roller and its supports replace all of the fixed canopy on this run. Splitting
      // the brackets from their awning would leave loose fittings next to the cloth.
      const { awning, shutter } = KERBSIDE_SPEC;
      const chainSigns = bands.flatMap((b) => {
        const across = (b.x - ax) * dz - (b.z - az) * dx;
        const along = (b.x - ax) * dx + (b.z - az) * dz;
        const sameWall =
          b.fx * dz - b.fz * dx > 0.94 &&
          Math.abs(across) < 0.7 &&
          along > -b.w / 2 &&
          along < length + b.w / 2;
        return sameWall ? [{ along, half: b.w / 2 }] : [];
      });
      const cloths =
        (!sharedWall || front.office?.length) && (front.projection || front.office?.length) && shades.length
          ? shades.flatMap((s) => {
              const x = s.x - ax,
                z = s.z - az;
              const along = x * dx + z * dz;
              const across = x * dz - z * dx;
              const half = (s.wide ?? awning.width) / 2;
              const aligned = s.yaw === undefined || Math.sin(s.yaw) * dz - Math.cos(s.yaw) * dx > 0.94;
              const fits = aligned && across > -0.5 && across < 1.3 && along > -half && along < length + half;
              return fits ? [{ along, half, mount: s }] : [];
            })
          : [];
      const hasCloth = sharedWall || cloths.length > 0 || chainSigns.length > 0;
      const write = (part: Part) => {
        const { x, y, z, width, height, depth } = part;
        if (part.pitch) {
          const s = Math.sin(part.pitch),
            c = Math.cos(part.pitch);
          m.set(
            dx * width,
            -dz * height * s,
            -dz * depth * c,
            x,
            0,
            height * c,
            -depth * s,
            y,
            dz * width,
            dx * height * s,
            dx * depth * c,
            z,
            0,
            0,
            0,
            1,
          );
        } else {
          m.set(dx * width, 0, -dz * depth, x, 0, height, 0, y, dz * width, 0, dx * depth, z, 0, 0, 0, 1);
        }
        mesh.setMatrixAt(n, m);
        mesh.setColorAt(n++, colour.setHex(part.colour));
      };
      for (const part of front.parts) {
        const overlapsShade = hasCloth && part.kind === "awning";
        const throughWall =
          sharedWall && (part.kind === "slab" || part.kind === "screen" || part.kind === "rail");
        if (throughWall || overlapsShade) continue;
        write(part);
      }
      for (const { strip, parts, entrance } of front.office ?? []) {
        const tooMany = n + parts.length > LIMIT || officeCount + parts.length > OFFICE_LIMIT;
        if (tooMany) continue;
        const along = (strip.x - ax) * dx + (strip.z - az) * dz;
        const overlapsCloth =
          entrance &&
          (cloths.some((c) => Math.abs(c.along - along) <= c.half + strip.hx) ||
            chainSigns.some((c) => Math.abs(c.along - along) <= c.half + strip.hx));
        if (overlapsCloth) continue;
        const distant =
          distance(
            { ...front.side, ax: strip.x - dx * strip.hx, az: strip.z - dz * strip.hx, length: strip.hx * 2 },
            eye,
          ) > OFFICE_RANGE;
        if (distant) continue;
        const behindWall = neighbours?.some(
          ({ shape }) => boundaryHitsRect(shape.edges, strip) || isOverRoof(shape.edges, strip.x, strip.z),
        );
        if (behindWall) continue;
        for (const part of parts) write(part);
        officeCount += parts.length;
      }
      // A projecting balcony can hit the end of the house next door even when
      // most of the rails are clear. Check each shallow bay at its actual depth.
      for (const run of front.guards ?? []) {
        const exceedsBudget = n + run.length > LIMIT || guardCount + run.length > GUARD_LIMIT;
        if (exceedsBudget) break;
        const { x, y, z } = run[0];
        const beyondReach = (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2 > GUARD_RANGE ** 2;
        if (beyondReach) continue;
        if (sharedWall && neighbours) {
          const strip = { x, z, ux: dx, uz: dz, hx: run[0].width / 2, hz: run[0].depth / 2 };
          const throughWall = neighbours.some(
            ({ shape }) => boundaryHitsRect(shape.edges, strip) || isOverRoof(shape.edges, x, z),
          );
          if (throughWall) continue;
        }
        for (const part of run) write(part);
        guardCount += run.length;
      }
      if (sharedWall) continue;
      if (front.raised) this.hillside.write(front.side, front.raised);
      for (const p of front.panels ?? []) {
        if (signs >= SIGN_LIMIT) break;
        const branded = chainSigns.some((c) => Math.abs(c.along - p.at) < c.half + p.width / 2 + 0.04);
        if (branded) continue;
        // Fix the lightbox to the real roller or shutter box, not to its projection onto an
        // approximate roof edge. A small heading difference can bury the first or last letter.
        const cloth = cloths.find(
          (c) => c.along >= p.at - p.width / 2 - 0.012 && c.along < p.at + p.width / 2 + 0.012,
        );
        const covered = !cloth && cloths.some((c) => Math.abs(c.along - p.at) < c.half + p.width / 2);
        if (covered) continue;
        const mount = cloth?.mount;
        const closed = mount?.kind === "shutter";
        const fx = mount?.yaw === undefined ? dz : Math.sin(mount.yaw);
        const fz = mount?.yaw === undefined ? -dx : Math.cos(mount.yaw);
        const out = mount ? (closed ? shutter : awning).depth / 2 + 0.022 : 0.05;
        const width = cloth ? 2 * cloth.half - 0.04 : p.width;
        const height = closed ? shutter.height - shutter.curtain : mount ? 0.36 : p.height;
        const y = mount ? mount.y + (closed ? shutter.curtain : awning.bottom) + height / 2 : p.y;
        const x = (mount?.x ?? ax + dx * p.at) + fx * out;
        const z = (mount?.z ?? az + dz * p.at) + fz * out;
        this.panels.setMatrixAt(
          signs,
          m.set(fz * width, 0, fx * 0.14, x, 0, height, 0, y, -fx * width, 0, fz * 0.14, z, 0, 0, 0, 1),
        );
        this.shopIds.setXYZW(signs++, p.unit, p.face, p.tint, p.layer);
      }
    }
    this.hillside.finish();
    this.panels.count = signs;
    this.panels.visible = signs > 0;
    physicalPanels.value = signs > 0 ? 1 : 0;
    mesh.count = n;
    mesh.visible = n > 0;
    this.units.count = compressors;
    this.units.visible = compressors > 0;
    for (const [buffer, size, count] of [
      [this.panels.instanceMatrix, 16, signs] as const,
      [this.shopIds, 4, signs] as const,
      [mesh.instanceMatrix, 16, n] as const,
      [mesh.instanceColor!, 3, n] as const,
      [this.units.instanceMatrix, 16, compressors] as const,
    ]) {
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, count * size);
      buffer.needsUpdate = count > 0;
    }
  }
}
