import { Vector3 } from "../gpu";
import { carriagewayWidth } from "./laneChange";
import type { RoadGraph, Segment } from "./roads";
import { sidewalkEdge } from "./shapeRules/sidewalkRules";

/**
 * 路上施設 behind the kerb drawn (knowledge/sidewalk-rules.md, W7): what stands on a 歩道 — street
 * lamps, sign posts — stands in a band along its carriageway side (構造令 第11条第3項: the 歩道's
 * width takes 0.5 m more where 路上施設 stand), so walkers keep the rest. Each placer names how far
 * behind the kerb its things stand (SIGN_KERB, the lamps' SETBACK); this is where that kerb is.
 *
 * Why not the GSI 幅員's edge (`line.width / 2`), as the placers measured from before: the 幅員 often
 * takes the 歩道 in, so things stood 2–3 m into the 歩道 drawn (the Mac's 3×3 tiles at 丸の内, 銀座 and
 * 中野: 79 % of lamps and 77 % of sign posts more than 1 m behind the kerb). The kerb is where the
 * paving drawn begins (PLATEAU's 歩道 and the sidewalk plan's), found on the line across the street
 * as the 横断歩道's cut-downs find it (kerbCutDowns.ts). Where no paving begins near the spot (a street
 * with no 歩道), the spot is kept.
 */
export class KerbLine {
  /** No paving known: every spot is kept. */
  static readonly none = new KerbLine(() => false);

  /**
   * @param isPaving whether (x, z) (local) is on paving drawn.
   * @param isAsphalt whether (x, z) is on PLATEAU's carriageway drawn (車道部・車道交差部), which can
   * reach past the street's 幅員 (signal poles step off it onto the paving beyond: isOffAsphalt).
   */
  constructor(
    readonly isPaving: (x: number, z: number) => boolean,
    readonly isAsphalt: (x: number, z: number) => boolean = () => false,
  ) {}

  /**
   * A nearby foot on known paving when the perpendicular misses the tip of an island or an
   * angled corner. Unknown land may be an unloaded building. Even at a wide junction never
   * move a post across a lane to reach the opposite kerb.
   */
  nearbyPaving(
    graph: Pick<RoadGraph, "carriagewaysAt" | "nearestOn">,
    foot: Vector3,
    setback: number,
    fits: (p: Vector3) => boolean,
    reach = ASPHALT_REACH,
  ): Vector3 | null {
    const onRoad = this.isOnAsphalt(foot.x, foot.z);
    if (!onRoad) return null;
    for (const [dx, dz] of pavingSteps(reach)) {
      const x = foot.x + dx;
      const z = foot.z + dz;
      const paved =
        this.isPaving(x, z) &&
        this.isPaving(x - setback, z) &&
        this.isPaving(x + setback, z) &&
        this.isPaving(x, z - setback) &&
        this.isPaving(x, z + setback);
      if (!paved) continue;
      const p = new Vector3(x, foot.y, z);
      const canStand = fits(p) && !this.inRoad(graph, p, LANE_CLEAR);
      if (!canStand) continue;
      // Test the actual lanes all the way to the kerb. The 幅員 alone can include the
      // island itself and the shoulder between the kerb and the original spot.
      const crossesRoad = [0.25, 0.5, 0.75].some((t) => {
        const q = foot.clone().lerp(p, t);
        return graph
          .carriagewaysAt(q, LANE_CLEAR)
          .some(({ seg }) => graph.nearestOn(seg, q).dist < carriagewayWidth(seg) / 2 + LANE_CLEAR);
      });
      if (!crossesRoad) return p;
    }
    return null;
  }

  /** The same kerb with no asphalt known: things placed by the paving drawn alone. */
  withoutAsphalt(): KerbLine {
    return this === KerbLine.none ? this : new KerbLine(this.isPaving);
  }

  /** Whether (x, z) is on PLATEAU's carriageway drawn, with no paving drawn over it. */
  isOnAsphalt(x: number, z: number): boolean {
    return !this.isPaving(x, z) && this.isAsphalt(x, z);
  }

  /**
   * How far across the street (m from the centreline at `pos`, on the `side` leftOf `dir` points to)
   * a thing meant to stand `kerbM` behind the kerb stands, when placed at `wanted` m across by the
   * 幅員: `kerbM` past where the paving begins on that line, searched from SCAN_INSIDE inside the
   * street's 歩道 edge to REACH_OUT past the kerb the 幅員 gives. Kept at `wanted` where no paving
   * begins there, or where the spot found is not on paving (a 歩道 narrower than `kerbM`). On a 歩道
   * too narrow to leave WALK_CLEAR behind it, nearer the kerb, down to `least`. Never nearer than
   * LANE_CLEAR to the lanes the cars drive (a street whose line runs off PLATEAU's). `isOffAsphalt`
   * (signal poles): where it would stand on PLATEAU's carriageway drawn, onto the paving past it.
   */
  across(
    seg: Segment,
    pos: Vector3,
    dir: Vector3,
    side: 1 | -1,
    wanted: number,
    kerbM: number,
    least = kerbM,
    isOffAsphalt = false,
  ): number {
    const len = Math.hypot(dir.x, dir.z) || 1;
    const ux = (side * dir.z) / len;
    const uz = (-side * dir.x) / len;
    const on = (d: number) => this.isPaving(pos.x + ux * d, pos.z + uz * d);
    const from = Math.max(0, sidewalkEdge(seg) - SCAN_INSIDE);
    const to = wanted - kerbM + REACH_OUT;
    // Starting on paving (a street drawn on its 歩道) is not a kerb: one begins after a gap.
    let wasOn = true;
    for (let d = from; d <= to; d += SCAN_STEP) {
      const isOn = on(d);
      if (isOn && !wasOn) {
        const begins = edgeBetween(on, d - SCAN_STEP, d);
        // A narrow 歩道: nearer the kerb, down to `least`, so walkers keep WALK_CLEAR behind it.
        let ends = begins + kerbM + WALK_CLEAR + FOOT;
        const look = ends;
        for (let e = begins + SCAN_STEP; e < look + SCAN_STEP; e += SCAN_STEP)
          if (!on(e)) {
            // To a couple of centimetres too: a 2.1 m 歩道 read as 2.25 m kept the thing 0.65 m out.
            ends = edgeBetween((distance) => !on(distance), e - SCAN_STEP, e);
            break;
          }
        const set = Math.min(kerbM, Math.max(least, ends - begins - WALK_CLEAR - FOOT));
        const at = Math.max(begins + set, carriagewayWidth(seg) / 2 + LANE_CLEAR);
        return on(at) ? at : wanted;
      }
      wasOn = isOn;
    }
    return isOffAsphalt ? this.pavingPastAsphalt(pos, ux, uz, wanted, least) : wanted;
  }

  /**
   * `wanted` on PLATEAU's carriageway drawn, with no 歩道 begun before it: moved `least` onto the
   * paving drawn that begins past the asphalt within ASPHALT_REACH, else kept. Only onto paving:
   * past the asphalt with none drawn lies land the game does not know yet (the buildings come
   * later), and stepping off the asphalt alone put signal poles into buildings (12 → 15, Mac #324).
   */
  private pavingPastAsphalt(pos: Vector3, ux: number, uz: number, wanted: number, least: number): number {
    const at = (d: number) => [pos.x + ux * d, pos.z + uz * d] as const;
    if (!this.isOnAsphalt(...at(wanted))) return wanted;
    const on = (d: number) => this.isPaving(...at(d));
    for (let d = wanted + SCAN_STEP; d < wanted + ASPHALT_REACH + SCAN_STEP; d += SCAN_STEP) {
      if (!on(d)) continue;
      const spot = edgeBetween(on, d - SCAN_STEP, d) + least;
      return on(spot) ? spot : wanted;
    }
    return wanted;
  }

  /**
   * Whether `p` stands in a street within `margin` (m): in its 幅員 (carriagewaysAt), but on paving
   * drawn only in its lanes (carriagewayWidth): the 幅員 takes the 歩道 in where its edge lies past
   * the kerb, and a thing moved to the kerb drawn stands inside it.
   */
  inRoad(graph: Pick<RoadGraph, "carriagewaysAt" | "nearestOn">, p: Vector3, margin: number): boolean {
    const streets = graph.carriagewaysAt(p, margin);
    if (streets.length === 0 || !this.isPaving(p.x, p.z)) return streets.length > 0;
    return streets.some(({ seg }) => graph.nearestOn(seg, p).dist < carriagewayWidth(seg) / 2 + margin);
  }

  /**
   * A foot already placed beside `seg` at `s` (`foot`, `kerbM` behind the 幅員's kerb), moved across
   * the street to stand `kerbM` (down to `least`) behind the kerb drawn (across); along the street it stays. The same
   * Vector3 when it stays.
   */
  moveFoot(
    graph: Pick<RoadGraph, "sample">,
    seg: Segment,
    s: number,
    foot: Vector3,
    kerbM: number,
    least = kerbM,
  ): Vector3 {
    if (this === KerbLine.none) return foot;
    const { pos, dir } = graph.sample(seg, Math.min(seg.length, Math.max(0, s)));
    const len = Math.hypot(dir.x, dir.z) || 1;
    const lx = dir.z / len;
    const lz = -dir.x / len;
    const signed = (foot.x - pos.x) * lx + (foot.z - pos.z) * lz;
    const side: 1 | -1 = signed >= 0 ? 1 : -1;
    const wanted = Math.abs(signed);
    const at = this.across(seg, pos, dir, side, wanted, kerbM, least);
    if (at === wanted) return foot;
    const shift = side * (at - wanted);
    return foot.clone().set(foot.x + lx * shift, foot.y, foot.z + lz * shift);
  }
}

/** Where the search for the kerb starts, inside the street's 歩道 edge (m): kerbCutDowns.ts's. */
const SCAN_INSIDE = 2;
/**
 * How far past the 幅員's kerb (m) the search goes: a thing standing on the asphalt drawn before a
 * 歩道 (PLATEAU's carriageway wider than the street's 幅員) moves out onto it; farther paving is
 * another's (a plaza, a 歩道 across a side street).
 */
const REACH_OUT = 3;
const SCAN_STEP = 0.25;
/**
 * How far past its spot a signal pole on the asphalt drawn looks for paving (m): the Mac found room
 * for 45 of 91 such poles within 4 m, the arm growing with the step (median 4.1 m → 7.2 m when
 * moved anywhere).
 */
const ASPHALT_REACH = 4;
// Cached per equipment type. Only unresolved feet need a search, nearest first.
const walks = new Map<number, [number, number][]>();
function pavingSteps(reach: number): [number, number][] {
  const known = walks.get(reach);
  if (known) return known;
  const steps: [number, number][] = [];
  for (let x = -reach; x <= reach; x += 0.5)
    for (let z = -reach; z <= reach; z += 0.5) {
      const near = Math.hypot(x, z) <= reach && (x !== 0 || z !== 0);
      if (near) steps.push([x, z]);
    }
  steps.sort(([x, z], [u, v]) => x * x + z * z - u * u - v * v);
  walks.set(reach, steps);
  return steps;
}
/**
 * The walkway a thing on a 歩道 leaves behind it (m): 1.5 m, the 有効幅員 構造令 第11条第3項 asks
 * at the least (移動等円滑化基準 第4条's 2 m with its 経過措置). On a 歩道 narrower than kerbM plus
 * this, the thing stands nearer the kerb, down to the placer's least (W7).
 */
export const WALK_CLEAR = 1.5;
/** Half a post's or pole's foot (m), from the walkway left beside it: a street lamp's pole, the widest. */
const FOOT = 0.12;
/** The least room (m) between the lanes' edge and a thing moved in. */
const LANE_CLEAR = 0.3;

/** Where paving begins between `a` (off) and `b` (on), to a couple of centimetres. */
function edgeBetween(on: (d: number) => boolean, a: number, b: number): number {
  let lo = a;
  let hi = b;
  for (let k = 0; k < 4; k++) {
    const mid = (lo + hi) / 2;
    if (on(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}
