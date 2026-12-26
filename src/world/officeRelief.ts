import { S, USAGES, USES, type BuildingFacts, type FacadeRule } from "./districtRules";
import { hash } from "./facadeData";
import type { Part } from "./facadeRelief";
import type { Pavement } from "./hillsideShops";
import { boundaryHitsRect, isOverRoof, type Rect, type RoofShape, type RoofSide } from "./rooftopPlan";

export type OfficeTrim = "pier" | "cornice" | "portal" | "leaf" | "handle" | "hood" | "stay";
export type OfficeRun = { strip: Rect; parts: Part[]; entrance: boolean };
type Attach = (
  kind: OfficeTrim,
  along: number,
  bottom: number,
  out: number,
  width: number,
  height: number,
  depth: number,
  colour: number,
  into: Part[],
  pitch?: number,
) => void;

// A finish belongs to the whole building. Projected depths are design assumptions
// in metres, never extra vertices in the measured shell or its collision volume.
export function officeProfile(facts: BuildingFacts, rule: FacadeRule, seed: number, area: number) {
  const use = USES[rule.use];
  const eligible = use === "office" || use === "mixed";
  if (!eligible || facts.tallM < rule.storeyM * 2 || area < 38) return;
  const { style, storeyM, shopFront } = rule;
  const glass = style === S.office_glass;
  const civic = USAGES[facts.usage] === "官公庁施設";
  const masonry = civic || style === S.office_tile;
  const broad = area >= 420;
  const tower = facts.tallM > 60;
  const draw = hash(seed, 0x419);
  const ribs = !civic && draw < (glass ? 0.68 : masonry ? 0.28 : 0.44);
  const warm = (masonry ? 0.72 : 0.28) > hash(seed, 0x41a);
  const metal = warm ? 0x706050 : 0x56656c;
  const facing = glass ? (warm ? 0x918270 : 0x97a4ab) : warm ? 0xb9a994 : 0xb6b9b7;
  const frame = warm ? 0x403631 : 0x343f46;
  const size = hash(seed, 0x41b);
  const podium = (tower && broad && !ribs ? 3 : broad || civic || shopFront ? 2 : 1) * storeyM;
  return {
    glass,
    masonry,
    metal,
    facing,
    frame,
    ribs,
    podium,
    storeyM,
    shopFront,
    pitch: civic ? 2 : ribs ? 1 : broad ? 3 : 2,
    finWidth: (glass ? 0.068 : masonry ? 0.17 : 0.11) + size * 0.05,
    finDepth: (ribs ? 0.198 : 0.09) + size * 0.058,
    ledge: (ribs ? 0.085 : 0.19) + 0.058 * size,
    pierWidth: (civic ? 0.46 : masonry ? 0.34 : glass ? 0.16 : 0.25) + 0.065 * size,
    doorway: 0.33 + hash(seed, 0x41c) * 0.34,
    overhang: (broad ? 0.82 : 0.62) + size * 0.18,
  };
}
type Profile = NonNullable<ReturnType<typeof officeProfile>>;

// Retain the wall's own window grid on diagonal or reversed sides. A doorway
// spans one complete bay so no structural fin can run through the leaves.
function entranceAt(side: RoofSide, bays: number[], position: number) {
  const target = position * side.length;
  let best: number | undefined;
  for (let i = 1; i < bays.length; i++) {
    const at = (bays[i - 1] + bays[i]) / 2;
    const nearReturn = Math.min(at, side.length - at) < 2.1;
    if (nearReturn) continue;
    const closer = best === undefined || Math.abs(at - target) < Math.abs(best - target);
    if (closer) best = at;
  }
  return best;
}

function threshold(side: RoofSide, at: number, base: number, pavement?: Pavement) {
  if (!pavement) return 0;
  const { ax, az, dx, dz } = side;
  let low = Infinity;
  let high = -Infinity;
  for (const offset of [-1.25, 0, 1.25]) {
    const y = pavement(ax + dx * (at + offset) + dz * 0.42, az + dz * (at + offset) - dx * 0.42);
    if (y === null) return;
    low = Math.min(low, y - base);
    high = Math.max(high, y - base);
  }
  // A stepped lobby or a ramp cannot be inferred from a single roof.
  const unsuitable = high - low > 0.16 || low < -0.6 || high > 1.2;
  return unsuitable ? undefined : low;
}

function addPortal(p: Profile, at: number, foot: number, into: Part[], add: Attach) {
  const { frame, facing, metal, masonry, overhang } = p;
  const head = foot + Math.max(2.52, Math.min(3.12, 0.79 * p.storeyM - foot));
  const jamb = masonry ? 0.25 : 0.15;
  const pane = p.glass ? 0x28404a : 0x353e40;
  const h = head - foot;
  // Recess the painted metal leaves between stone jambs. The return, transom,
  // push plates and paired pull bars read separately even from the pavement.
  add("portal", at, foot - 0.04, 0.035, 2.6, h + 0.06, 0.114, frame, into);
  add("portal", at, head - 0.19, 0.12, 2.56, 0.21, 0.094, metal, into);
  for (const sign of [-1, 1]) {
    const x = at + sign * 0.57;
    add("portal", at + sign * (1.155 + jamb / 2), foot - 0.04, 0.082, jamb, h + 0.09, 0.256, facing, into);
    add("leaf", x, foot - 0.03, 0.113, 1.09, h - 0.2, 0.061, pane, into);
    add("leaf", x, foot - 0.03, 0.153, 1.09, 0.19, 0.038, metal, into);
    add("leaf", x, foot + 1.04, 0.148, 1.09, 0.05, 0.034, facing, into);
    const pull = at + sign * 0.145;
    add("handle", pull, foot + 0.76, 0.208, 0.033, 0.67, 0.035, 0xc1bcae, into);
    for (const y of [0.82, 1.34]) add("handle", pull, foot + y, 0.174, 0.034, 0.038, 0.076, metal, into);
  }
  add("hood", at, head, overhang / 2 - 0.035, 2.84, 0.115, overhang + 0.07, frame, into);
  add("hood", at, head - 0.035, overhang - 0.046, 2.89, masonry ? 0.255 : 0.18, 0.11, facing, into);
  add("hood", at, head - 0.019, 0.51 * overhang, 2.36, 0.032, overhang * 0.49, metal, into);
  for (const sign of [-1, 1]) {
    const x = at + sign * 1.195;
    if (masonry) {
      add("hood", x, head - 0.13, overhang * 0.38, 0.145, 0.14, overhang * 0.81, facing, into);
      continue;
    }
    const run = overhang - 0.15;
    const rise = 0.64;
    const span = Math.hypot(run, rise);
    add(
      "stay",
      x,
      head + 0.1 + (rise - span) / 2,
      run / 2 + 0.04,
      0.041,
      span,
      0.042,
      metal,
      into,
      Math.atan2(run, rise),
    );
    add("stay", x, head + 0.66, 0.04, 0.124, 0.16, 0.12, frame, into);
  }
}

/** Each assembly is kept or omitted together. Even a long convex-looking
 * façade can face another wing of its own building across a narrow light well. */
export function officeRuns(
  p: Profile,
  shape: RoofShape,
  side: RoofSide,
  bays: number[],
  base: number,
  mainWall: boolean,
  add: Attach,
  pavement?: Pavement,
): OfficeRun[] {
  const { length, ax, az, dx, dz } = side;
  const runs: OfficeRun[] = [];
  const stripAt = (at: number, width: number, depth: number) => {
    // roofSides merges near-collinear pieces with up to 5 cm of bow.
    const out = (depth + 0.055) / 2;
    const strip = {
      x: ax + dx * at + dz * out,
      z: az + dz * at - dx * out,
      ux: dx,
      uz: dz,
      hx: width / 2,
      hz: depth - out,
    };
    const occupied = isOverRoof(shape.edges, strip.x, strip.z) || boundaryHitsRect(shape.edges, strip);
    if (occupied) return;
    // Test neighbours all the way back to the face of the wall.
    return { ...strip, x: strip.x - dz * 0.0275, z: strip.z + dx * 0.0275, hz: depth / 2 };
  };
  const mayEnter = mainWall && !p.shopFront && length >= 7.2;
  const at = mayEnter ? entranceAt(side, bays, p.doorway) : undefined;
  if (at !== undefined) {
    const strip = stripAt(at, 2.94, p.overhang + 0.03);
    const foot = strip && threshold(side, at, base, pavement);
    if (strip && foot !== undefined) {
      const parts: Part[] = [];
      addPortal(p, at, foot, parts, add);
      runs.push({ strip, parts, entrance: true });
    }
  }
  const bottom = p.shopFront ? p.storeyM + 0.04 : 0.025;
  const top = p.podium;
  const tooShort = length < 5.2 || top + 0.28 >= shape.y - base;
  if (tooShort) return runs;
  const strip = stripAt(length / 2, length - 0.56, 0.39);
  if (!strip) return runs;
  const parts: Part[] = [];
  const face = p.ribs ? p.metal : p.facing;
  add("cornice", length / 2, top - 0.31, 0.115, length - 0.6, 0.34, 0.31, face, parts);
  add("cornice", length / 2, top - 0.36, 0.112, length - 0.6, 0.057, 0.33, p.frame, parts);
  add("cornice", length / 2, top + 0.03, 0.165, length - 0.6, 0.073, 0.426, p.facing, parts);
  const stride = Math.max(p.pitch, Math.ceil(bays.length / 16));
  for (let i = 0; i < bays.length; i += stride) {
    const x = bays[i];
    const nearEnd = Math.min(x, length - x) < 0.4 + p.pierWidth / 2;
    if (nearEnd) continue;
    const w = p.pierWidth;
    add("pier", x, bottom, 0.117, w, top - bottom - 0.305, 0.319, face, parts);
    add("pier", x, bottom, 0.137, w + 0.067, 0.42, 0.367, p.frame, parts);
    if (p.ribs) {
      add("pier", x, bottom + 0.42, 0.299, w * 0.31, top - bottom - 0.78, 0.051, p.facing, parts);
    } else {
      add("pier", x, top - 0.57, 0.129, w + 0.13, 0.245, 0.382, p.facing, parts);
    }
  }
  runs.push({ strip, parts, entrance: false });
  return runs;
}
