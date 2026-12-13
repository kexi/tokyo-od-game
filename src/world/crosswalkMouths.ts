/**
 * 横断歩道の渡り口: the crosswalk across the carriageway and, at each end, the strip of pavement
 * behind the kerb where walkers wait and step off. Nothing that stands (a signal pole, a sign post)
 * belongs there: walkers would walk into it, and a car cutting the corner stops against it. The
 * placement (trafficControl.ts clearSpot, signs.ts gatherPostSteps) keeps poles out, and the sign
 * clash rule X5 (src/world/signClash/rules.ts) finds any that still stand there.
 *
 * A mouth is a rectangle on the ground: along the street, the crosswalk's depth (CROSSWALK_DEPTH)
 * plus MOUTH_SIDE_M each side; across it, the carriageway's half width plus MOUTH_REACH_M each side.
 */
import type { Assumption } from "../expressway/assumptions";
import type { KerbLine } from "./kerbLine";
import type { Crossing } from "./regulations";
import type { RoadGraph } from "./roads";
import { CROSSWALK_DEPTH } from "./streetAssumptions";

/** Past the crosswalk's painted edge (along the street) a pole still stands in the walkers' way, m. */
export const MOUTH_SIDE_M: Assumption<number> = {
  value: 0.3,
  verified: false,
  reason: "未確認。縞の端から柱の基礎まで、肩が当たらない程度のすき間として置いた",
};

/** How far behind the kerb the crosswalk's waiting strip reaches (across the street), m. */
export const MOUTH_REACH_M: Assumption<number> = {
  value: 3,
  verified: false,
  reason:
    "未確認。歩道の幅（2〜3.5 m）の目安。GSI の車道幅より PLATEAU の車道部が広い道でも、渡り口の歩道側を覆うように取った",
};

export type CrosswalkMouth = {
  /** The crosswalk's middle (local x, z). */
  x: number;
  z: number;
  /** The street's direction there (unit, x/z): the crosswalk's depth runs along it. */
  ax: number;
  az: number;
  /** Half the crosswalk's depth plus MOUTH_SIDE_M (along the street), m. */
  halfAlong: number;
  /** Half the carriageway plus MOUTH_REACH_M (across the street), m. */
  halfAcross: number;
};

/** The mouth of a crosswalk at (x, z) across a street of `width` running along (ax, az). */
export function mouthOf(x: number, z: number, ax: number, az: number, width: number): CrosswalkMouth {
  const len = Math.hypot(ax, az) || 1;
  return {
    x,
    z,
    ax: ax / len,
    az: az / len,
    halfAlong: CROSSWALK_DEPTH.value / 2 + MOUTH_SIDE_M.value,
    halfAcross: width / 2 + MOUTH_REACH_M.value,
  };
}

/**
 * The mouths of an area's crosswalks (AppliedRegulations.crossings, as roadMarkings.ts paints them).
 * With the kerb drawn (KerbLine), a mouth reaches MOUTH_REACH_M past it where it lies past the
 * 幅員's edge: a sign post moved to that kerb stood past the mouth on the 誘導用ブロック (Mac, #312:
 * 15 at 丸の内・銀座).
 */
export function crosswalkMouthsOf(
  graph: RoadGraph,
  crossings: readonly Crossing[],
  kerb: KerbLine | null = null,
): CrosswalkMouths {
  const mouths = crossings.map((c) => {
    const { pos, dir } = graph.sample(c.seg, c.s);
    const mouth = mouthOf(pos.x, pos.z, dir.x, dir.z, c.seg.line.width);
    if (!kerb) return mouth;
    const half = c.seg.line.width / 2;
    const drawn = Math.max(
      kerb.across(c.seg, pos, dir, 1, half, 0),
      kerb.across(c.seg, pos, dir, -1, half, 0),
    );
    return { ...mouth, halfAcross: Math.max(mouth.halfAcross, drawn + MOUTH_REACH_M.value) };
  });
  return new CrosswalkMouths(mouths);
}

/** Grid cell for looking mouths up (m): larger than any mouth's reach from its middle. */
const CELL_M = 32;

/** The crosswalk mouths of an area, looked up by a grid. */
export class CrosswalkMouths {
  private readonly cells = new Map<string, CrosswalkMouth[]>();
  readonly list: readonly CrosswalkMouth[];

  constructor(mouths: readonly CrosswalkMouth[]) {
    this.list = mouths;
    for (const m of mouths) {
      const reach = Math.hypot(m.halfAlong, m.halfAcross);
      const x0 = Math.floor((m.x - reach) / CELL_M);
      const x1 = Math.floor((m.x + reach) / CELL_M);
      const z0 = Math.floor((m.z - reach) / CELL_M);
      const z1 = Math.floor((m.z + reach) / CELL_M);
      for (let i = x0; i <= x1; i++)
        for (let j = z0; j <= z1; j++) {
          const key = `${i},${j}`;
          const cell = this.cells.get(key);
          if (cell) cell.push(m);
          else this.cells.set(key, [m]);
        }
    }
  }

  static readonly none = new CrosswalkMouths([]);

  /**
   * How far a round foot of `radius` at (x, z) reaches into a mouth (m, along the street, the
   * deepest mouth), and that mouth; 0 and null when it is clear of all of them.
   */
  into(x: number, z: number, radius = 0): { depth: number; mouth: CrosswalkMouth | null } {
    const cell = this.cells.get(`${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`);
    let depth = 0;
    let mouth: CrosswalkMouth | null = null;
    if (!cell) return { depth, mouth };
    for (const m of cell) {
      const dx = x - m.x;
      const dz = z - m.z;
      const along = Math.abs(dx * m.ax + dz * m.az);
      const across = Math.abs(dx * m.az - dz * m.ax);
      if (across >= m.halfAcross + radius) continue;
      const d = m.halfAlong + radius - along;
      if (d > depth) {
        depth = d;
        mouth = m;
      }
    }
    return { depth, mouth };
  }

  /** Whether a round foot of `radius` at (x, z) is clear of every mouth. */
  isClear(x: number, z: number, radius = 0): boolean {
    return this.into(x, z, radius).depth <= 0;
  }

  /**
   * (x, z) moved along its mouth's street until a foot of `radius` is just clear of it (by `gap`),
   * to the side `prefer` points to (x/z, e.g. against the traffic: before the crosswalk) when the
   * foot is right in the middle, else to the nearer side. Unchanged when it is clear already. A
   * spot moved into a second mouth is moved once more (at most 3 times); null when it stays in one.
   * `away`: first to the other side.
   */
  stepOut(
    x: number,
    z: number,
    radius: number,
    prefer: { x: number; z: number },
    gap = 0.05,
    away = false,
  ): { x: number; z: number } | null {
    let px = x;
    let pz = z;
    for (let k = 0; k < 3; k++) {
      const { mouth } = this.into(px, pz, radius);
      if (!mouth) return { x: px, z: pz };
      const along = (px - mouth.x) * mouth.ax + (pz - mouth.z) * mouth.az;
      const towards = prefer.x * mouth.ax + prefer.z * mouth.az;
      const near = Math.abs(along) > 0.25 ? Math.sign(along) : towards >= 0 ? 1 : -1;
      // `away`: the first step to the other side (the side chosen stood in another street).
      const sign = away && k === 0 ? -near : near;
      // To just past the mouth's edge on that side.
      const move = sign * (mouth.halfAlong + radius + gap) - along;
      px += mouth.ax * move;
      pz += mouth.az * move;
    }
    return this.isClear(px, pz, radius) ? { x: px, z: pz } : null;
  }
}
